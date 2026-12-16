<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<p align="center"><img src="docs/brand/logo-horizontal.svg" alt="Turquastra Atlas" width="360"></p>

# Turquastra Atlas

Turquastra Atlas is a geospatial engine for drawing region maps in the browser and on the server. It turns region
outlines into GPU triangle meshes, draws them with WebGL2 as a flat map or an orthographic globe, answers
point-in-region queries, colours regions from developer-supplied thematic data, shades Terrarium elevation tiles and
renders raster tiles on a server. The performance-sensitive kernels are written in Rust and compiled both natively and
to WebAssembly; each kernel also has a TypeScript implementation with matching output, used as a fallback.

Status: **0.1.0, early release.** The APIs are not yet stable and may change in any 0.x release.

![Demo: Natural Earth countries coloured by population estimate, with one country selected](docs/images/demo.png)

## Why it is open

Turquastra projects are published in the open so that anyone can use, study, change and build on them, whether they are
people doing the work by hand or AI agents working on their behalf. The aim is useful software and data that helps both
people and AI systems do good work.

Atlas makes the map engine of a game reusable for anyone who needs to draw and query regions: researchers, educators,
game and tool developers, and AI agents that need deterministic geometry they can call and test. The AGPL-3.0 licence
keeps improvements open for everyone; a commercial licence is available for uses the AGPL does not fit (see
[Licence](#licence)).

## Origin

Atlas was extracted from the map engine of the game Hegomonica, developed by the same author. The game itself is
proprietary and is not part of this repository; game-specific layers were removed or turned into generic,
developer-supplied thematic layers. `PROVENANCE.json` records which source module each part came from.

Developed by Mehmet Timur AKGÜL with AI-assisted tooling, including Claude (Anthropic) and OpenAI Codex.

## What is included

| Part | Language | Purpose |
|---|---|---|
| `crates/atlas-core` | Rust | Path parsing, even-odd polygon nesting, Web Mercator projection, simplification, spatial index, distance-to-land mask |
| `crates/atlas-mesh` | Rust | Triangulation (port of Mapbox earcut, ISC) and mesh building, globe refinement and boundary alignment |
| `crates/atlas-tiles` | Rust | Server-side raster tiles with a PNG encoder and an LRU cache |
| `crates/atlas-terrain` | Rust | Terrarium elevation decoding and hillshading |
| `crates/atlas-weather` | Rust | Procedural (synthetic) storm tracks for visual effects; not real weather |
| `crates/atlas-wasm` | Rust | Plain C-ABI WebAssembly module for the browser |
| `packages/workers` | TypeScript | The same kernels in TypeScript, the WebAssembly bridges and Web Worker entry points |
| `packages/sdk` | TypeScript | Thematic layers, region lookup, parallel mesh building |
| `packages/renderer` | TypeScript | WebGL2 renderer (flat map and globe) |
| `tools/cartographer` | TypeScript | CLI for reproducible GeoJSON → Atlas geometry → mesh pipelines |
| `demos/` | TypeScript | Static interactive demo (GitHub Pages) |

No map data is stored in this repository. The demo downloads Natural Earth 1:110m country outlines (public domain) at
build time and checks their SHA-256. Larger datasets belong in the separate `turquastra-world-data` project.

## Quick start

Requirements: Rust (stable, 1.88 or later) with the `wasm32-unknown-unknown` target, and Node.js 22.18 or later.

```sh
npm ci
cargo test --workspace          # Rust unit and integration tests
npm run build:wasm              # builds build/wasm/atlas_wasm.wasm and atlas_weather.wasm
npm test                        # TypeScript unit tests
npm run test:parity             # Rust/WebAssembly versus TypeScript output
npm run build:demo              # downloads Natural Earth, builds demos/dist
python3 -m http.server -d demos/dist 8000   # then open http://localhost:8000
```

See [docs/quick-start.md](docs/quick-start.md) for using the packages in your own code, and
[docs/README.md](docs/README.md) for the rest of the documentation.

## Demo

`demos/` builds a static page that uses the real renderer and WebAssembly module: flat map and globe, drag to pan,
scroll to zoom, click to select a country, thematic layers from Natural Earth attributes, synthetic storm tracks and a
terrain-shading panel on generated elevation. It needs no server, account or API key. A GitHub Pages workflow is
included (`.github/workflows/pages.yml`).

## Licence

- Original code: **GNU Affero General Public License v3.0 only** (`LICENSE`).
- The earcut ports (`crates/atlas-mesh/src/earcut.rs`, `packages/workers/src/earcut.ts`) keep Mapbox's **ISC** licence.
- The Turquastra names, logos and brand images in `docs/brand/` are not licensed for reuse beyond referring to the
  project (`LICENSES/LicenseRef-Turquastra-Brand.txt`).
- A separate commercial licence for the code the author owns is available on request; see `COMMERCIAL-LICENSE.md`.

The repository follows the [REUSE](https://reuse.software) specification. See `NOTICE`, `THIRD_PARTY_NOTICES.md` and
[docs/licensing.md](docs/licensing.md).

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) (contributions are accepted under the Developer Certificate of Origin) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
