import {
  ageLabel, fetchCiStatus, fetchOpenWork, filterItems, groupByRepo, isFailingCi, isStale, parseNames, summarize,
  TrackerError,
} from "./core.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
const LAST_NAMES_KEY = "repo-tracker:last-names";
const AUTO_COLLAPSE_AFTER_REPOS = 6;
const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_PATHS = {
  pr: "M5 3.25a1.75 1.75 0 1 0-2.5 1.58v6.34a1.75 1.75 0 1 0 1.5 0V4.83A1.75 1.75 0 0 0 5 3.25Zm8 8a1.75 1.75 0 1 0-2.5 1.58V6.5A2.5 2.5 0 0 0 8 4H7.5V2.5L5 5l2.5 2.5V6H8a1 1 0 0 1 1 1v5.83a1.75 1.75 0 1 0 2 0Z",
  issue: "M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z",
};

const el = {
  form: document.getElementById("search-form"),
  names: document.getElementById("names"),
  trackButton: document.getElementById("track-button"),
  status: document.getElementById("status"),
  results: document.getElementById("results"),
  tiles: document.getElementById("tiles"),
  repos: document.getElementById("repos"),
  filter: document.getElementById("filter"),
  hideBots: document.getElementById("hide-bots"),
  failingOnly: document.getElementById("failing-only"),
  ciNote: document.getElementById("ci-note"),
  updated: document.getElementById("updated"),
  truncated: document.getElementById("truncated"),
  toggleAll: document.getElementById("toggle-all"),
  refresh: document.getElementById("refresh"),
  kindButtons: [...document.querySelectorAll("[data-kind]")],
};

const state = { names: [], data: null, trackId: 0, kind: "all", allCollapsed: false };

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

function icon(kind) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", `kind ${kind}`);
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-label", kind === "pr" ? "Pull request" : "Issue");
  svg.setAttribute("role", "img");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICON_PATHS[kind]);
  path.setAttribute("fill-rule", "evenodd");
  svg.append(path);
  return svg;
}

function showStatus(message, isError = false) {
  el.status.hidden = !message;
  el.status.textContent = message;
  el.status.className = isError ? "error" : "";
}

function cacheKey(names) {
  return `repo-tracker:${[...names].sort().join(",").toLowerCase()}`;
}

function readCache(names) {
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey(names)));
    return cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS ? cached : null;
  } catch {
    return null;
  }
}

function writeCache(names, data) {
  try {
    localStorage.setItem(cacheKey(names), JSON.stringify(data));
  } catch {
    // storage full or unavailable: the cache is optional
  }
}

function readLastNames() {
  try {
    return localStorage.getItem(LAST_NAMES_KEY);
  } catch {
    return null;
  }
}

function writeLastNames(names) {
  try {
    localStorage.setItem(LAST_NAMES_KEY, names.join(","));
  } catch {
    // storage unavailable: remembering the last name is optional
  }
}

function updateUrl(names) {
  const url = new URL(location.href);
  if (names.length) url.searchParams.set("user", names.join(","));
  else url.searchParams.delete("user");
  history.replaceState(null, "", url);
}

async function track(names, { force = false } = {}) {
  state.names = names;
  updateUrl(names);
  el.names.value = names.join(", ");
  const trackId = ++state.trackId;
  const cached = force ? null : readCache(names);
  if (cached) {
    state.data = cached;
    writeLastNames(names);
    showStatus("");
    render();
    if (!cached.ciChecked) loadCi(trackId);
    return;
  }
  el.trackButton.disabled = true;
  el.refresh.disabled = true;
  showStatus(`Loading open work for ${names.join(", ")}...`);
  try {
    const data = await fetchOpenWork(names, {
      onWait: async (seconds) => showStatus(`GitHub rate limit reached. Resuming in ${seconds}s...`),
    });
    writeCache(names, data);
    writeLastNames(names);
    state.data = data;
    showStatus("");
    render();
    loadCi(trackId);
  } catch (error) {
    state.data = null;
    el.results.hidden = true;
    showStatus(error instanceof TrackerError ? error.message : "Something went wrong. Please try again.", true);
  } finally {
    el.trackButton.disabled = false;
    el.refresh.disabled = false;
  }
}

async function loadCi(trackId) {
  const { data } = state;
  const repos = groupByRepo(data.items).map((group) => group.repo);
  el.updated.textContent = "Checking CI status...";
  const result = await fetchCiStatus(repos);
  if (trackId !== state.trackId) return;
  data.ci = result.ci;
  data.ciChecked = result.checked;
  data.ciTotal = result.total;
  writeCache(state.names, data);
  render();
}

function ciBadge(repo, ci) {
  if (!isFailingCi(ci, repo)) return null;
  const failed = ci[repo].failed;
  return h("a", {
    class: "ci-badge",
    href: `https://github.com/${repo}/actions`,
    target: "_blank",
    rel: "noopener",
    title: `Failing on the latest commit: ${failed.join(", ")}`,
    "aria-label": `CI failing on ${repo}: ${failed.join(", ")}`,
  }, "CI failing");
}

function labelNode(label) {
  const color = /^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : "#64748b";
  return h("span", { class: "label" }, h("i", { style: `background:${color}` }), label.name);
}

function itemNode(item) {
  const meta = h(
    "div", { class: "item-meta" },
    h("span", {}, `#${item.number}`),
    h("span", {}, `by ${item.author}`),
    h("span", {}, `updated ${ageLabel(item.updatedAt)}`),
    item.comments ? h("span", {}, `${item.comments} ${item.comments === 1 ? "comment" : "comments"}`) : null,
    item.isDraft ? h("span", { class: "badge" }, "Draft") : null,
    item.isBot ? h("span", { class: "badge" }, "Bot") : null,
    isStale(item) ? h("span", { class: "badge stale" }, "Stale") : null,
    ...item.labels.map(labelNode),
  );
  return h(
    "li", { class: "item" },
    icon(item.kind),
    h("div", { class: "item-body" },
      h("a", { class: "item-title", href: item.url, target: "_blank", rel: "noopener" }, item.title),
      meta),
  );
}

function repoNode(group, open, ci) {
  const details = h("details", { class: "repo" });
  details.open = open;
  const [owner, repoName] = group.repo.split("/");
  const name = h("span", { class: "repo-name" },
    h("a", { href: `https://github.com/${group.repo}`, target: "_blank", rel: "noopener" },
      `${owner}/`, document.createElement("wbr"), repoName));
  details.append(
    h("summary", {},
      name,
      ciBadge(group.repo, ci),
      group.prCount ? h("span", { class: "count pr" }, `${group.prCount} PR${group.prCount === 1 ? "" : "s"}`) : null,
      group.issueCount ? h("span", { class: "count issue" }, `${group.issueCount} issue${group.issueCount === 1 ? "" : "s"}`) : null),
    h("ul", { class: "items" }, ...group.items.map(itemNode)),
  );
  return details;
}

function tileNode(value, label, kindClass = "") {
  return h("div", { class: `tile ${kindClass}` }, h("strong", {}, String(value)), h("span", {}, label));
}

function render() {
  const { data } = state;
  const items = filterItems(data.items, {
    kind: state.kind, text: el.filter.value, hideBots: el.hideBots.checked,
    onlyFailingCi: el.failingOnly.checked, ci: data.ci,
  });
  const summary = summarize(items, Date.now(), data.ci);
  const groups = groupByRepo(items, data.ci);

  el.results.hidden = false;
  el.tiles.replaceChildren(...[
    tileNode(summary.prs, "Open pull requests", "pr"),
    tileNode(summary.issues, "Open issues", "issue"),
    tileNode(summary.repos, "Repos with open work"),
    tileNode(summary.stale, "Stale (30+ days)"),
    data.ciChecked ? tileNode(summary.failingCi, "Repos with failing CI", "fail") : null,
  ].filter(Boolean));
  const open = groups.length <= AUTO_COLLAPSE_AFTER_REPOS && !state.allCollapsed;
  el.repos.replaceChildren(
    ...(groups.length
      ? groups.map((group) => repoNode(group, open, data.ci))
      : [h("p", { class: "empty" }, data.items.length ? "Nothing matches your filters." : "No open issues or pull requests. Nice and tidy.")]),
  );
  el.truncated.hidden = !data.truncated;
  el.ciNote.hidden = !data.ciChecked || data.ciChecked >= data.ciTotal;
  el.ciNote.textContent = `CI status was checked for the ${data.ciChecked} repos with the most open work, out of ${data.ciTotal}. GitHub allows 60 unauthenticated requests per hour.`;
  el.updated.textContent = `Updated ${ageLabel(new Date(data.fetchedAt).toISOString())}`;
  el.toggleAll.textContent = open ? "Collapse all" : "Expand all";
  el.toggleAll.hidden = groups.length === 0;
}

function setKind(kind) {
  state.kind = kind;
  for (const button of el.kindButtons) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
  if (state.data) render();
}

function submitNames(text) {
  const { names, invalid } = parseNames(text);
  if (invalid.length || !names.length) {
    showStatus(invalid.length ? `Not a valid GitHub name: ${invalid.join(", ")}` : "Enter a GitHub username or organization.", true);
    return;
  }
  state.allCollapsed = false;
  track(names);
}

el.form.addEventListener("submit", (event) => {
  event.preventDefault();
  submitNames(el.names.value);
});
for (const link of document.querySelectorAll("[data-example]")) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    submitNames(link.dataset.example);
  });
}
for (const button of el.kindButtons) button.addEventListener("click", () => setKind(button.dataset.kind));
el.filter.addEventListener("input", () => state.data && render());
el.hideBots.addEventListener("change", () => state.data && render());
el.failingOnly.addEventListener("change", () => state.data && render());
el.refresh.addEventListener("click", () => track(state.names, { force: true }));
el.toggleAll.addEventListener("click", () => {
  const anyOpen = [...el.repos.querySelectorAll("details")].some((details) => details.open);
  state.allCollapsed = anyOpen;
  for (const details of el.repos.querySelectorAll("details")) details.open = !anyOpen;
  el.toggleAll.textContent = anyOpen ? "Expand all" : "Collapse all";
});

const initial = new URLSearchParams(location.search).get("user") ?? readLastNames();
if (initial) submitNames(initial);
