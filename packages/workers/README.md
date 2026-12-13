<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# @turquastra/atlas-workers

Geometry kernels for Turquastra Atlas that run on the page or in Web Workers: path parsing and polygon nesting, earcut
triangulation (ISC-licensed port of Mapbox earcut), mesh building and globe post-processing, a versioned mesh binary
format, Web Mercator and globe projections, label placement, Terrarium hillshading, a distance-to-land mask,
procedural storm tracks, and the bridges to the Atlas WebAssembly modules.

Worker entry points: `@turquastra/atlas-workers/mesh-worker` and `@turquastra/atlas-workers/dem-worker`.

Licence: AGPL-3.0-only AND ISC (`src/earcut.ts` is ISC).
