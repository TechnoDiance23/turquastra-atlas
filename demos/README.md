<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Demo

A static page that uses the real Atlas renderer, WebAssembly module and workers.

```sh
npm ci
npm run build:demo                                  # writes demos/dist
python3 -m http.server -d demos/dist 8000           # open http://localhost:8000
```

`build:demo` downloads Natural Earth 1:110m Admin 0 – Countries (v5.1.2, public domain) from the URL in
`data-sources.json`, refuses it if the SHA-256 differs, converts it with the cartographer, builds the WebAssembly
modules and bundles `src/main.ts` and the mesh worker with esbuild. The downloaded file (`data/raw/`) and the build
output (`dist/`) are not committed.

URL parameters: `?layer=pop|gdp|continent|income`, `&view=globe`, `&storms=1`.

`scripts/smoke.mjs` opens the built demo in headless Chromium, clicks a country, checks that it was selected and
saves `demo.png` and `demo-globe.png` (see the developer guide for the Chromium requirement).
