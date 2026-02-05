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

## Tech Stack
- React
- Vite

## License
MIT
