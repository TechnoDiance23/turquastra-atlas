<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.1.0] - 2026-12-13

First public version, extracted from the map engine of the game Hegomonica (see `PROVENANCE.json`).

### Added

- Rust crates `turquastra-atlas-core`, `-mesh`, `-tiles`, `-terrain`, `-weather` and `-wasm`.
- TypeScript packages `@turquastra/atlas-workers`, `@turquastra/atlas-sdk` and `@turquastra/atlas-renderer`.
- `atlas-cartographer` CLI: GeoJSON to Atlas geometry, bounds, prebuilt meshes, checksum verification.
- Rust/WebAssembly versus TypeScript parity tests; Rust integration tests for triangulation, projection, the spatial
  index and Terrarium decoding.
- Static interactive demo using Natural Earth 1:110m country outlines fetched at build time.
- `axis_lines` / `deriveAxisLines` to find the straight borders kept aligned on the globe (the source project used
  fixed, dataset-specific tables).
- Thematic layers, colour utilities, a TypeScript region index and parallel mesh building in the SDK.

### Changed (compared with the source project)

- The mesh binary format uses the magic `ATMESH\r\n` and algorithm version 1.
- The WebAssembly module no longer contains code tied to security, anti-abuse and server components (not published) and imports nothing; the SHA-256 check is optional.
- The renderer draws generic per-group colours instead of game state; game and live-data effects were removed.

[Unreleased]: https://github.com/TechnoDiance23/turquastra-atlas/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/TechnoDiance23/turquastra-atlas/releases/tag/v0.1.0
