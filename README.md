# Repo Tracker

See every open issue, pull request and failing build across all public repositories of any GitHub user or organization, in one page.
No sign-in, no API key, no setup.

**Live: https://sharmadhiraj.github.io/repo_tracker/**

![Repo Tracker demo](docs/demo.gif)

## Features

- Enter one or more usernames or organizations (comma separated) and get totals plus a per-repo breakdown.
- Summary tiles: open pull requests, open issues, repos with open work, stale items (no update for 30+ days).
- Failing builds: repos whose latest commit has a failing CI check (GitHub Actions or any other checks provider) get a red "CI failing" badge linking to their Actions page and move to the top of the list, plus a summary tile and a "Failing CI only" filter.
- Filter by pull requests or issues, search by title, repo, author or label, and hide bot PRs such as Dependabot.
- Shareable links: `?user=sharmadhiraj` or `?user=name1,name2`. Without a link, it reopens with the last names you looked up successfully (stored only in your browser).
- Handles GitHub's rate limit for you: it waits and resumes automatically, and caches results for 5 minutes.
- Light and dark theme (follows your system), works on phones.

| Light | Dark |
|---|---|
| ![Light theme](docs/screenshot-light.png) | ![Dark theme](docs/screenshot-dark.png) |

## How it works

The page is static HTML, CSS and JavaScript with no build step and no dependencies. For the names you enter, it makes
two calls to the [GitHub search API](https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests)
from your browser (one for open pull requests, one for open issues), following pagination, and groups the results by
repository. It then reads the [check runs](https://docs.github.com/en/rest/checks/runs) of each repo's default branch
head to flag failing builds. Details and limits are in [docs/how-it-works.md](docs/how-it-works.md).

## Limits

- Public repositories only. Private repos need authentication, which this tool deliberately avoids.
- GitHub allows 10 unauthenticated search requests per minute per IP address. A user with fewer than 100 open pull
  requests and 100 open issues costs 2 requests.
- GitHub search returns at most 1,000 results per query, so very large organizations show their 1,000 most recently
  updated issues and pull requests, with a notice.
- Archived repositories are excluded.
- CI status is checked only for repos that have open issues or pull requests, and for at most the 25 with the most open
  work (one request each, from GitHub's 60 per hour unauthenticated limit). A notice appears when repos were skipped.
  Cancelled and skipped checks do not count as failing.

## Run locally

```sh
npm start      # serves http://localhost:8080
npm test       # unit tests (Node 18 or newer)
```

Any static file server works, since the app uses ES modules (opening `index.html` from disk will not work).

## Deploy

Pushing to `main` runs tests and deploys to GitHub Pages through `.github/workflows/pages.yml`. To host your own copy,
fork the repo and set Settings, Pages, Source to "GitHub Actions".

## License

[MIT](LICENSE)

---

Made by [Dhiraj Sharma](https://github.com/sharmadhiraj). If it saves you a few tabs, a star on the repo is appreciated.

## Project layout

```
index.html, style.css   page and styles
src/core.js             search, paging, rate-limit handling, grouping and filtering (pure, tested)
src/app.js              DOM rendering and events
tests/core.test.mjs     unit tests
docs/                   documentation, demo and screenshots
```
