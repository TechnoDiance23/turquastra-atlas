<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Roadmap

This is a list of intended work, not a promise of dates. Items move as priorities change.

## Near term (0.2)

- Publish the Rust crates and npm packages once names, metadata and API docs are reviewed (preparation is in
  `docs/release/packages.md`; nothing is published yet).
- Compressed PNG output in `atlas-tiles` (the current encoder writes uncompressed DEFLATE blocks).
- A CPU-side pixel test for the renderer's shaders, or a CI job with a software WebGL2 implementation.
- Bundled ESM builds with type declarations for the npm packages, tested from a separate consumer project.

## Later

- Optional loading of Terrarium tiles and a terrain layer in the renderer (the shading kernel exists; tile fetching
  and texture management were removed with the game-specific code).
- Vector label rendering helpers built on the existing label placement functions.
- A documented integration with `turquastra-world-data` releases.
- More projections for the flat view (currently Web Mercator only).

## Not planned

- Bundling large datasets in this repository.
- Game mechanics or game-specific layers.
