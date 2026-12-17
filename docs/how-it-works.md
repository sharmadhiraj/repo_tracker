# How it works

## Data source

One query per kind (pull requests and issues) against `GET https://api.github.com/search/issues`:

```
user:<name> [user:<name2> ...] is:open is:pr    archived:false
user:<name> [user:<name2> ...] is:open is:issue archived:false
```

- `user:` matches both users and organizations, and several `user:` qualifiers are combined with OR, so any number of
  names still costs two queries.
- Each page returns up to 100 items sorted by most recently updated. The app follows pages up to GitHub's cap of
  1,000 results per query and shows a notice when the cap cuts results off.
- Search results include the repository, title, author, labels, comment count, draft flag and timestamps, so no
  per-repo calls are needed.
- GitHub's API allows cross-origin requests from any site, which is why no server is needed.

## Failing builds

After the open work is shown, the app asks for the latest commit's check runs on each repo's default branch, one
request per repo, most open work first, up to 25 repos:

```
GET https://api.github.com/repos/<owner>/<repo>/commits/HEAD/check-runs?per_page=100
```

- A repo is **failing** when any check run concluded `failure`, `timed_out` or `startup_failure`. Cancelled, skipped and
  neutral runs do not count. Check runs cover GitHub Actions and third-party CI that reports through the Checks API.
- Repos with no checks, or where the request fails (for example an empty repo), show nothing.
- These calls use the core API limit (60 requests per hour per IP), separate from the search limit below. If it runs
  out, the app keeps the results it already has and does not retry. Repos beyond the 25 cap are skipped, with a notice.
- Repos with failing CI are listed first, ahead of the usual order (most open items, then name).
- Results are cached with the rest of the data for 5 minutes. Only repos with open issues or pull requests are checked.

## Rate limits

Unauthenticated search is limited to 10 requests per minute per IP address (a separate bucket from the 60 per hour
core limit, which this app never uses). When the API answers with a rate-limit response (HTTP 403 with
`x-ratelimit-remaining: 0`, or HTTP 429):

- If the wait is 90 seconds or less, the app shows a countdown and retries by itself.
- If it is longer, the app shows how long to wait.

Results are cached in `localStorage` for 5 minutes per set of names. "Refresh" bypasses the cache.

## Errors shown to the user

| Situation | Message |
|---|---|
| Name has invalid characters | The name is listed as not valid |
| Unknown user or organization (HTTP 422) | User or organization not found, or it has no public repositories |
| Offline or blocked request | Could not reach GitHub |
| Long rate limit | Try again in N min |

If one of several names does not exist, GitHub rejects the whole query, so remove the bad name and retry.

## Definitions

- **Stale**: not updated for 30 days or more (`STALE_DAYS` in `src/core.js`).
- **Bot**: the author's account type is Bot or the login ends with `[bot]`.
- **Failing CI**: see Failing builds above. The tile counts repos matching the current filters.
- **Repos with open work**: repositories with at least one open item after the current filters.

## Tests

`npm test` covers name parsing, query building, grouping, filtering, paging, rate-limit retry and error mapping with a
mocked `fetch`, plus CI state detection, the repo cap and quiet stop at the rate limit. The UI was checked in a real browser against the live API, including an organization with more than
1,000 open items.
