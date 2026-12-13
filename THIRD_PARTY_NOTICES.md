<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Third-party notices

## Code included in this repository

### earcut (Mapbox) — ISC License

- Files: `crates/atlas-mesh/src/earcut.rs` (Rust port), `packages/workers/src/earcut.ts` (TypeScript port).
- Upstream: <https://github.com/mapbox/earcut>. The ports follow the structure of earcut 2.2.4 (function by function:
  `linkedList`, `filterPoints`, `earcutLinked`, `isEar`, `isEarHashed`, `cureLocalIntersections`, `splitEarcut`,
  `eliminateHoles`, `findHoleBridge`, `indexCurve`, `sortLinked`, `zOrder`, …, and `deviation`).
- In the source project the TypeScript file described itself as "written for this project". Because its structure
  follows earcut closely, Atlas treats both ports as derivative works of earcut and keeps Mapbox's copyright and
  licence notice. Changes: TypeScript types; in Rust, an index arena instead of linked objects.

```
ISC License

Copyright (c) 2016, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### Contributor Covenant — CC BY 4.0

`CODE_OF_CONDUCT.md` is the Contributor Covenant, version 2.1 (<https://www.contributor-covenant.org>), licensed
under CC BY 4.0 (`LICENSES/CC-BY-4.0.txt`). The contact method was filled in.

## Published algorithms implemented from their descriptions

No code was copied for these; they are listed for transparency.

| Algorithm | Where |
|---|---|
| Web Mercator projection | `atlas-core`, `projection.ts` |
| Even-odd ray casting point-in-polygon test | `atlas-core`, `mesh.ts`, `atlas-tiles` |
| Chamfer (3-4) distance transform (Borgefors) | `atlas-core::depth`, `depth.ts` |
| Terrarium elevation encoding (Mapzen/Tilezen format description) | `atlas-terrain`, `dem-shade.ts` |
| FNV-1a hash with a MurmurHash2-style avalanche constant; SplitMix64 mixing constants | `atlas-weather`, `storms.ts`, `atlas-tiles` cloud noise |
| Low-precision solar position (Astronomical Almanac approximation) | `atlas-tiles` night overlay |
| CRC-32 (IEEE), Adler-32, PNG and zlib stored blocks | `atlas-tiles`, `mesh-binary.ts` |
| Liang–Barsky line clipping, Bresenham line drawing | `atlas-tiles` |
| mulberry32 pseudo-random generator (test fixture only) | `tests/fixtures/synthetic-world.ts` |

## Dependencies

Rust (runtime): `serde`, `serde_json` and their transitive dependencies (MIT or Apache-2.0; `unicode-ident` also
Unicode-3.0). The WebAssembly modules use no third-party crates beyond `serde` (via `atlas-core`). The full list is in
the CycloneDX SBOMs in `docs/sbom/` and is checked by `cargo deny check` (`deny.toml`).

TypeScript packages have no runtime dependencies other than each other. Development tools (TypeScript, esbuild,
TypeDoc, Playwright core, `@types/node`) are not shipped in the packages.

## Data

No map, elevation or weather data is distributed with this repository.

- The demo build downloads **Natural Earth** 1:110m Admin 0 – Countries, v5.1.2 (public domain,
  <https://www.naturalearthdata.com/about/terms-of-use/>). The URL and SHA-256 are pinned in `demos/data-sources.json`.
  "Made with Natural Earth." Boundaries are shown as published and do not imply any opinion on the legal status of
  any territory.
- The source game used OpenStreetMap-derived geometry (ODbL 1.0), geoBoundaries (CC BY 4.0 and per-country licences),
  Mapzen/AWS Terrain Tiles (per-source attribution) and NASA/NOAA products. **None of that data is included here**, and
  none of it is relicensed under the AGPL. Users who load such data must follow its own licence.
