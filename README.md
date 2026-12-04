# Xpeng P7+ Manual Viewer

A lightweight web app for browsing the Xpeng P7+ user manual. It uses the provided `data.json` as its data source and renders a fast, searchable navigation tree with deep links and in-content routing.

## Features
- Sidebar tree navigation with accordion behavior
- Search by title/number/version
- Deep-linkable pages via `?page=<id>`
- In-content links resolve to the correct manual page
- Clean reading pane with child-page shortcuts

## Getting Started
```bash
npm install
npm run dev
```

## Data Source
The manual JSON lives at `public/data.json`. Update that file to refresh content.

### Automatic update checks

Automatic checks are currently paused. The **Check manual updates** GitHub Actions
workflow checks manual ID `33` only when started with **Run workflow** in the
Actions tab. To resume daily checks, restore a `schedule` trigger with cron
`17 5 * * *` (05:17 UTC / 09:17 in Yerevan) on the default branch.

The checker calls XPeng's `getJsonp` API, downloads the returned `data.url`, and
parses the `search_results(...)` wrapper as JSON without executing it. It validates
the manual identity, pages, unique IDs/document numbers, and parent tree before
updating `public/data.json`. Formatting differences alone do not create updates.
Changes open or refresh one PR on `automation/update-manual`, including a summary
that separates text/image updates from asset URL and internal-link changes.
The workflow builds the app before opening the PR. Merging the PR triggers the
existing GitHub Pages deployment.

To enable this after the workflow is merged into the default branch:

1. In **Settings → Actions → General → Workflow permissions**, enable
   **Allow GitHub Actions to create and approve pull requests**. This workflow
   creates PRs; it does not approve or merge them.
2. If the API requires the app's authenticated headers, add a repository Actions
   secret named `XPENG_API_HEADERS`. Its value must be a JSON object mapping
   header names to their exact string values from a current working request, e.g.
   `{"XP-Uid":"YOUR_UID","XP-Authorization":"...","XP-Signature":"...","XP-Nonce":"...","XP-Client":"..."}`.
   Include any other app headers/cookies required by that request. Do not commit
   real credentials to the repository. The `uid` body field is taken from `XP-Uid`,
   or from the optional `XPENG_UID` repository secret. Keep these values consistent
   with the signed request. `engineeringCode` is empty, as in the captured request.
3. Run **Actions → Check manual updates → Run workflow** to verify access.

The script attempts the API without account headers when no secret is configured.
Captured authorization/signature/nonce values may expire or be tied to a particular
request; the checker cannot generate fresh signatures. Authentication failures fail
the workflow and leave the repo data unchanged. Refresh the secret from a working
request when necessary. Fully unattended operation requires the API to accept
unauthenticated calls or a supported way to renew/sign requests. API credentials
are sent only to `xservice.xiaopeng.com`, never to the public JSONP download host.

Run locally with Node.js 24:

```bash
npm run update:manual
# Import a downloaded file, or check a public JSONP URL without API credentials:
npm run update:manual -- --source /path/to/data.jsonp
npm run test:manual-updates
```

Use `--target /tmp/manual.json` with an existing copy to try an update without
changing the repository data. `--summary /tmp/manual-summary.md` writes a PR-style
change summary. Live API authentication must be verified separately from local
file imports.

## Tech Stack
- React
- Vite

## License
MIT
