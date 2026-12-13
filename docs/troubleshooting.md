<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Troubleshooting

**`initMapWasm` returns null.** Check `getMapWasmMetrics().lastError`. Common causes: the file is not served (404),
the server sends a different MIME type to a strict client, or the SHA-256 you passed does not match the file (rebuild
with `npm run build:wasm` and use the new `SHA256SUMS.json`). Everything still works through the TypeScript fallback.

**The map is blank.** The renderer needs WebGL2: `createGlMap` returns null without it. Check that the canvas has a
non-zero size in device pixels and that you call `render` after resizing. With a thematic layer, colours of `null`
fall back to the palette's land colour.

**Cracks appear along straight borders on the globe.** Build the globe mesh with axis lines derived from the planar
mesh (`deriveAxisLines(planar, 256)`) and pass them to `buildWorkerMesh` / `buildGlobeMeshWasm`.

**The globe mesh is large.** Globe refinement splits edges longer than 256 world units up to five times. Use a smaller
`width` in the cartographer, or render the planar mesh when only the flat map is needed.

**`node` cannot resolve `@turquastra/atlas-*`.** Run `npm ci` at the repository root and start Node.js with
`--conditions=atlas-source`, or build the packages first (`npm run build:packages`).

**`reuse lint` reports build output.** Run it on a clean checkout; build directories (`target/`, `build/`,
`demos/dist/`, `demos/data/raw/`) are ignored by Git but may be reported locally.

**Headless smoke test fails to start Chromium.** Set `CHROMIUM_PATH` to a Chromium executable or install Playwright's
browser (`npx playwright install chromium`).
