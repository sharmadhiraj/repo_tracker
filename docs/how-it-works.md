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
- **Repos with open work**: repositories with at least one open item after the current filters.

## Tests

`npm test` covers name parsing, query building, grouping, filtering, paging, rate-limit retry and error mapping with a
mocked `fetch`. The UI was checked in a real browser against the live API, including an organization with more than
1,000 open items.
