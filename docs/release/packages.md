<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Package names and publishing

Nothing has been published. This page records the intended names, their availability when checked, and how publishing
is prepared.

## Availability (checked 2026-12-13)

| Registry | Name | Result |
|---|---|---|
| crates.io | `turquastra-atlas-core` | not taken (`GET /api/v1/crates/…` returned 404) |
| crates.io | `turquastra-atlas-mesh` | not taken (404) |
| crates.io | `turquastra-atlas-tiles` | not taken (404) |
| crates.io | `turquastra-atlas-terrain` | not taken (404) |
| crates.io | `turquastra-atlas-weather` | not taken (404) |
| crates.io | `turquastra-atlas-wasm` | not taken (404) |
| crates.io | `atlas-core` | taken by an unrelated project (version 0.7.1) |
| npm | `@turquastra/atlas-workers`, `@turquastra/atlas-sdk`, `@turquastra/atlas-renderer`, `@turquastra/atlas-cartographer` | not found (`npm view` returned E404) |
| npm | scope `@turquastra` | the npm organisation does not exist yet ("Scope not found"); it must be created before publishing |

Names can be taken by others at any time until they are published.

## Before the first release

- Create the `turquastra` organisation on npm, or choose another scope.
- Add `CARGO_REGISTRY_TOKEN` and `NPM_TOKEN` as repository secrets.
- Publish crates in dependency order: core, terrain, mesh, tiles, weather, wasm.
- `@turquastra/atlas-cartographer` is marked private and is not intended for npm in 0.1.0.

## How publishing is gated

`.github/workflows/release.yml` creates a GitHub Release with notes from `CHANGELOG.md` when a `v*` tag is pushed.
The crates.io and npm jobs run only on manual `workflow_dispatch` with `publish: true`, and only when the secrets
exist; otherwise they perform dry runs (`cargo publish --dry-run`, `npm publish --dry-run`).
Each registry token is exposed only to the one step that publishes, no checkout keeps Git credentials, the npm job
installs with `npm ci --ignore-scripts`, and the WebAssembly modules for a GitHub Release are built in a job without
write permission; the job that creates the release runs no project code. Every action is pinned to a full commit SHA.
