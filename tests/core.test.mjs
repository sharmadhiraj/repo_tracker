import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ageLabel, buildQuery, ciStateFromCheckRuns, fetchCiStatus, fetchOpenWork, filterItems, groupByRepo, normalizeItem, parseNames, summarize, TrackerError,
} from "../src/core.js";

const NOW = Date.parse("2026-12-11T00:00:00Z");

function rawItem(overrides = {}) {
  return {
    id: 1, number: 7, title: "Fix it", html_url: "https://github.com/o/r/pull/7",
    repository_url: "https://api.github.com/repos/o/r", pull_request: {}, draft: false,
    user: { login: "alice", type: "User" }, labels: [{ name: "bug", color: "ff0000" }],
    comments: 2, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-10T00:00:00Z", ...overrides,
  };
}

function response(body, { status = 200, headers = {} } = {}) {
  return { ok: status < 300, status, json: async () => body, headers: new Headers(headers) };
}

test("parseNames splits, dedupes, strips @ and reports invalid names", () => {
  assert.deepEqual(parseNames("@a, b  a"), { names: ["a", "b"], invalid: [] });
  assert.deepEqual(parseNames("ok bad_name").invalid, ["bad_name"]);
});

test("buildQuery ORs owners and filters open, kind, non archived", () => {
  assert.equal(buildQuery(["a", "b"], "pr"), "user:a user:b is:open is:pr archived:false");
});

test("ageLabel", () => {
  assert.equal(ageLabel("2026-12-11T00:00:00Z", NOW), "today");
  assert.equal(ageLabel("2026-12-01T00:00:00Z", NOW), "10d ago");
  assert.equal(ageLabel("2026-08-01T00:00:00Z", NOW), "4mo ago");
  assert.equal(ageLabel("2024-12-01T00:00:00Z", NOW), "2y ago");
});

test("normalizeItem detects kind, bots and repo", () => {
  const pr = normalizeItem(rawItem({ user: { login: "dependabot[bot]", type: "Bot" } }));
  assert.equal(pr.kind, "pr");
  assert.equal(pr.isBot, true);
  assert.equal(pr.repo, "o/r");
  assert.equal(normalizeItem(rawItem({ pull_request: undefined })).kind, "issue");
});

test("groupByRepo sorts by count then name and counts kinds", () => {
  const items = [
    rawItem({ id: 1, repository_url: "https://api.github.com/repos/o/b" }),
    rawItem({ id: 2, repository_url: "https://api.github.com/repos/o/a" }),
    rawItem({ id: 3, repository_url: "https://api.github.com/repos/o/a", pull_request: undefined }),
  ].map(normalizeItem);
  const groups = groupByRepo(items);
  assert.deepEqual(groups.map((group) => group.repo), ["o/a", "o/b"]);
  assert.equal(groups[0].prCount, 1);
  assert.equal(groups[0].issueCount, 1);
});

test("filterItems and summarize", () => {
  const items = [
    rawItem({ id: 1 }),
    rawItem({ id: 2, pull_request: undefined, title: "Crash", user: { login: "x[bot]", type: "Bot" } }),
  ].map(normalizeItem);
  assert.equal(filterItems(items, { kind: "issue", text: "", hideBots: false }).length, 1);
  assert.equal(filterItems(items, { kind: "all", text: "", hideBots: true }).length, 1);
  assert.equal(filterItems(items, { kind: "all", text: "BUG", hideBots: false }).length, 2);
  assert.deepEqual(summarize(items, NOW), { failingCi: 0, prs: 1, issues: 1, repos: 1, stale: 0 });
});

test("fetchOpenWork pages through results and flags truncation", async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const page = Number(new URL(url).searchParams.get("page"));
    const isPr = decodeURIComponent(url).includes("is:pr");
    const total = isPr ? 150 : 0;
    const count = isPr ? (page === 1 ? 100 : 50) : 0;
    return response({ total_count: total, items: Array.from({ length: count }, (_, index) => rawItem({ id: page * 1000 + index })) });
  };
  const result = await fetchOpenWork(["o"], { fetchFn });
  assert.equal(result.items.length, 150);
  assert.equal(result.truncated, false);
  assert.equal(calls.length, 3);
});

test("fetchOpenWork waits out a short rate limit and retries", async () => {
  let attempts = 0;
  const waits = [];
  const fetchFn = async () => {
    attempts += 1;
    if (attempts === 1) return response({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "retry-after": "5" } });
    return response({ total_count: 0, items: [] });
  };
  const result = await fetchOpenWork(["o"], { fetchFn, sleep: async () => {}, onWait: async (seconds) => waits.push(seconds) });
  assert.deepEqual(waits, [5]);
  assert.equal(result.items.length, 0);
});

test("fetchOpenWork reports long rate limits, unknown users and network errors", async () => {
  const kindOf = (fetchFn) => fetchOpenWork(["o"], { fetchFn, sleep: async () => {} })
    .then(() => null, (error) => (error instanceof TrackerError ? error.kind : "other"));
  const reset = String(Math.floor(Date.now() / 1000) + 3000);
  assert.equal(await kindOf(async () => response({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset } })), "rate");
  assert.equal(await kindOf(async () => response({}, { status: 422 })), "not-found");
  assert.equal(await kindOf(async () => { throw new TypeError("offline"); }), "network");
});

test("ciStateFromCheckRuns flags failures and ignores cancelled or skipped runs", () => {
  assert.deepEqual(ciStateFromCheckRuns([]), { state: "none", failed: [] });
  assert.equal(ciStateFromCheckRuns([{ name: "test", conclusion: "success" }, { name: "x", conclusion: "cancelled" }]).state, "passing");
  const failing = ciStateFromCheckRuns([{ name: "test", conclusion: "failure" }, { name: "test", conclusion: "timed_out" }]);
  assert.deepEqual(failing, { state: "failing", failed: ["test"] });
});

test("fetchCiStatus respects the repo limit and treats missing checks as none", async () => {
  const fetchFn = async (url) => {
    if (url.includes("/o/bad/")) return response({ check_runs: [{ name: "build", conclusion: "failure" }] });
    if (url.includes("/o/empty/")) return response({}, { status: 409 });
    return response({ check_runs: [{ name: "build", conclusion: "success" }] });
  };
  const result = await fetchCiStatus(["o/bad", "o/empty", "o/ok", "o/extra"], { fetchFn, limit: 3 });
  assert.equal(result.ci["o/bad"].state, "failing");
  assert.equal(result.ci["o/empty"].state, "none");
  assert.equal(result.ci["o/ok"].state, "passing");
  assert.equal(result.ci["o/extra"], undefined);
  assert.deepEqual([result.checked, result.total, result.stoppedEarly], [3, 4, false]);
});

test("fetchCiStatus stops quietly at the rate limit and keeps what it has", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    if (calls === 2) return response({}, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
    return response({ check_runs: [{ name: "build", conclusion: "failure" }] });
  };
  const result = await fetchCiStatus(["o/a", "o/b", "o/c"], { fetchFn });
  assert.deepEqual(Object.keys(result.ci), ["o/a"]);
  assert.equal(result.stoppedEarly, true);
});

test("failing CI filter and summary count repos", () => {
  const items = [
    rawItem({ id: 1 }),
    rawItem({ id: 2, repository_url: "https://api.github.com/repos/o/b" }),
  ].map(normalizeItem);
  const ci = { "o/r": { state: "failing", failed: ["test"] }, "o/b": { state: "passing", failed: [] } };
  assert.deepEqual(filterItems(items, { kind: "all", text: "", hideBots: false, onlyFailingCi: true, ci }).map((item) => item.repo), ["o/r"]);
  assert.equal(summarize(items, NOW, ci).failingCi, 1);
});

test("groupByRepo lists repos with failing CI first", () => {
  const items = [
    rawItem({ id: 1, repository_url: "https://api.github.com/repos/o/a" }),
    rawItem({ id: 2, repository_url: "https://api.github.com/repos/o/a" }),
    rawItem({ id: 3, repository_url: "https://api.github.com/repos/o/b" }),
  ].map(normalizeItem);
  const ci = { "o/b": { state: "failing", failed: ["build"] } };
  assert.deepEqual(groupByRepo(items, ci).map((group) => group.repo), ["o/b", "o/a"]);
});
