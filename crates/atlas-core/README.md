<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# turquastra-atlas-core

Core geometry for [Turquastra Atlas](https://github.com/TechnoDiance23/turquastra-atlas):

- parsing of compact delta paths (`"M x y l dx dy … z"`) into rings, and their bounding boxes;
- even-odd grouping of rings into polygons with holes (lakes, enclaves, islands in lakes);
- Web Mercator projection (`project_mercator`, `unproject_mercator`) into a square world;
- radial-distance path simplification for lower levels of detail;
- `SpatialMapIndex`, a 32×32 uniform grid for point-in-region queries with east-west wrapping;
- `depth::feather_depth_rgba_into`, a wrapped chamfer distance-to-land mask.

Every function has a TypeScript counterpart in `@turquastra/atlas-workers`; the two are tested for identical output.

Licence: AGPL-3.0-only. See the repository's `LICENSE`, `NOTICE` and `COMMERCIAL-LICENSE.md`.
