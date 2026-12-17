export const STALE_DAYS = 30;
export const PAGE_SIZE = 100;
export const MAX_PAGES = 10;
export const CI_MAX_REPOS = 25;
const MAX_AUTO_WAIT_SECONDS = 90;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);
const SEARCH_URL = "https://api.github.com/search/issues";
const REPOS_URL = "https://api.github.com/repos";
const NAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export class TrackerError extends Error {
  constructor(kind, message, waitSeconds = 0) {
    super(message);
    this.kind = kind;
    this.waitSeconds = waitSeconds;
  }
}

export function parseNames(text) {
  const words = text.split(/[\s,]+/).map((word) => word.replace(/^@/, "")).filter(Boolean);
  const invalid = words.filter((word) => !NAME_PATTERN.test(word));
  return { names: [...new Set(words.filter((word) => NAME_PATTERN.test(word)))], invalid };
}

export function buildQuery(names, kind) {
  const owners = names.map((name) => `user:${name}`).join(" ");
  return `${owners} is:open is:${kind} archived:false`;
}

export function daysSince(isoDate, now = Date.now()) {
  return Math.floor((now - new Date(isoDate).getTime()) / 86_400_000);
}

export function ageLabel(isoDate, now = Date.now()) {
  const days = daysSince(isoDate, now);
  if (days < 1) return "today";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function isStale(item, now = Date.now()) {
  return daysSince(item.updatedAt, now) >= STALE_DAYS;
}

export function normalizeItem(raw) {
  return {
    id: raw.id,
    number: raw.number,
    title: raw.title,
    url: raw.html_url,
    repo: raw.repository_url.split("/repos/")[1],
    kind: raw.pull_request ? "pr" : "issue",
    author: raw.user?.login ?? "ghost",
    isBot: raw.user?.type === "Bot" || (raw.user?.login ?? "").endsWith("[bot]"),
    isDraft: Boolean(raw.draft),
    labels: raw.labels.map((label) => ({ name: label.name, color: label.color })),
    comments: raw.comments,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

export function groupByRepo(items, ci = {}) {
  const repos = new Map();
  for (const item of items) {
    if (!repos.has(item.repo)) repos.set(item.repo, { repo: item.repo, items: [] });
    repos.get(item.repo).items.push(item);
  }
  const groups = [...repos.values()];
  for (const group of groups) {
    group.items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    group.prCount = group.items.filter((item) => item.kind === "pr").length;
    group.issueCount = group.items.length - group.prCount;
  }
  const failingFirst = (group) => (isFailingCi(ci, group.repo) ? 0 : 1);
  return groups.sort((a, b) => failingFirst(a) - failingFirst(b)
    || b.items.length - a.items.length || a.repo.localeCompare(b.repo));
}

export function filterItems(items, { kind, text, hideBots, onlyFailingCi = false, ci = {} }) {
  const needle = text.trim().toLowerCase();
  return items.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (hideBots && item.isBot) return false;
    if (onlyFailingCi && !isFailingCi(ci, item.repo)) return false;
    if (!needle) return true;
    const haystack = [item.title, item.repo, item.author, ...item.labels.map((label) => label.name)];
    return haystack.some((part) => part.toLowerCase().includes(needle));
  });
}

export function ciStateFromCheckRuns(checkRuns) {
  const failed = checkRuns.filter((run) => FAILED_CONCLUSIONS.has(run.conclusion)).map((run) => run.name);
  if (failed.length) return { state: "failing", failed: [...new Set(failed)] };
  return { state: checkRuns.length ? "passing" : "none", failed: [] };
}

export function isFailingCi(ci, repo) {
  return ci?.[repo]?.state === "failing";
}

export async function fetchCiStatus(repos, { fetchFn = (...args) => fetch(...args), limit = CI_MAX_REPOS } = {}) {
  const wanted = repos.slice(0, limit);
  const ci = {};
  let stoppedEarly = false;
  for (const repo of wanted) {
    let response;
    try {
      response = await fetchFn(`${REPOS_URL}/${repo}/commits/HEAD/check-runs?per_page=100`, {
        headers: { Accept: "application/vnd.github+json" },
      });
    } catch {
      stoppedEarly = true;
      break;
    }
    if (response.ok) {
      ci[repo] = ciStateFromCheckRuns((await response.json()).check_runs ?? []);
    } else if (isRateLimited(response)) {
      stoppedEarly = true;
      break;
    } else {
      ci[repo] = { state: "none", failed: [] };
    }
  }
  return { ci, checked: Object.keys(ci).length, total: repos.length, stoppedEarly };
}

export function summarize(items, now = Date.now(), ci = {}) {
  const repos = new Set(items.map((item) => item.repo));
  return {
    failingCi: [...repos].filter((repo) => isFailingCi(ci, repo)).length,
    prs: items.filter((item) => item.kind === "pr").length,
    issues: items.filter((item) => item.kind === "issue").length,
    repos: repos.size,
    stale: items.filter((item) => isStale(item, now)).length,
  };
}

function rateLimitWait(response) {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (retryAfter) return retryAfter;
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  return Math.max(1, reset - Math.floor(Date.now() / 1000));
}

function isRateLimited(response) {
  if (response.status === 429) return true;
  return response.status === 403
    && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"));
}

async function requestPage({ fetchFn, query, page, sleep, onWait }) {
  const url = `${SEARCH_URL}?q=${encodeURIComponent(query)}&per_page=${PAGE_SIZE}&page=${page}&sort=updated&order=desc`;
  for (;;) {
    let response;
    try {
      response = await fetchFn(url, { headers: { Accept: "application/vnd.github+json" } });
    } catch {
      throw new TrackerError("network", "Could not reach GitHub. Check your connection and try again.");
    }
    if (response.ok) return response.json();
    if (isRateLimited(response)) {
      const waitSeconds = rateLimitWait(response);
      if (waitSeconds > MAX_AUTO_WAIT_SECONDS) {
        throw new TrackerError("rate", `GitHub rate limit reached. Try again in ${Math.ceil(waitSeconds / 60)} min.`, waitSeconds);
      }
      await onWait(waitSeconds, sleep);
      continue;
    }
    if (response.status === 422) {
      throw new TrackerError("not-found", "User or organization not found, or it has no public repositories.");
    }
    const body = await response.json().catch(() => ({}));
    throw new TrackerError("http", body.message || `GitHub returned status ${response.status}.`);
  }
}

async function fetchKind({ fetchFn, names, kind, sleep, onWait }) {
  const query = buildQuery(names, kind);
  const first = await requestPage({ fetchFn, query, page: 1, sleep, onWait });
  const items = [...first.items];
  const pages = Math.min(MAX_PAGES, Math.ceil(first.total_count / PAGE_SIZE));
  for (let page = 2; page <= pages; page += 1) {
    const next = await requestPage({ fetchFn, query, page, sleep, onWait });
    items.push(...next.items);
  }
  return { items, total: first.total_count };
}

export async function fetchOpenWork(names, {
  fetchFn = (...args) => fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onWait = async () => {},
} = {}) {
  const waitThenSleep = async (seconds) => {
    await onWait(seconds);
    await sleep(seconds * 1000);
  };
  const options = { fetchFn, names, sleep, onWait: waitThenSleep };
  const [prs, issues] = await Promise.all([
    fetchKind({ ...options, kind: "pr" }),
    fetchKind({ ...options, kind: "issue" }),
  ]);
  const items = [...prs.items, ...issues.items].map(normalizeItem);
  const truncated = prs.total > prs.items.length || issues.total > issues.items.length;
  return { items, truncated, totals: { prs: prs.total, issues: issues.total }, fetchedAt: Date.now() };
}
