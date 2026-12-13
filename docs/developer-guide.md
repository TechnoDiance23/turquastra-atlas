<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Developer guide

## Layout

```
crates/        Rust workspace: atlas-core, atlas-mesh, atlas-tiles, atlas-terrain, atlas-weather, atlas-wasm
packages/      TypeScript: workers (kernels, WASM bridges, worker entries), sdk, renderer
tools/         cartographer CLI
tests/         parity tests (Rust/WASM vs TypeScript) and the synthetic test world
benchmarks/    kernels.bench.ts (TypeScript vs WebAssembly); tile benchmark in crates/atlas-tiles/examples
demos/         static demo: sources, static files, build and smoke-test scripts
scripts/       build-wasm, sbom, dependency-graph
docs/          documentation, SBOMs, brand assets, images
```

TypeScript is run directly from source: Node.js 22.18+ strips types, and every package exports its `src/index.ts`
under the custom `atlas-source` condition. Use `node --conditions=atlas-source …`; `tsconfig.base.json` sets the
same condition for the type checker. Code must stay within TypeScript's erasable syntax (`erasableSyntaxOnly`).

## The checks CI runs

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps
cargo deny check
cargo audit
npm ci
npm run typecheck
npm run build:wasm
npm test
npm run test:parity
node scripts/dependency-graph.mjs --check
reuse lint
gitleaks dir . && gitleaks git .
```

`npm audit` currently reports one known, development-only finding: `typedoc` (API reference generator, not shipped in
any package) depends on `minimatch` 10.x, which is affected by GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. The fixed
releases are `minimatch` 11.0.8 and later, which `typedoc` 0.28.20 cannot use (it calls the removed
`Minimatch#matchOne`), so an `overrides` entry would break `npx typedoc`. typedoc only matches the glob patterns in this
repository's own `typedoc.json`, never untrusted input. Dependabot's `dev-tools` group picks up a typedoc release that
moves to a fixed `minimatch`.

## Parity rule

The TypeScript kernels are the reference. When you change a kernel, change its Rust twin and run
`npm run build:wasm && npm run test:parity`. Mesh buffers, bounds, simplification, spatial picks, depth masks and
storms must be identical; hillshading may differ by at most one grey level in a few pixels.

## Demo

```sh
npm run build:demo                 # fetches Natural Earth (checks SHA-256), converts, builds WASM, bundles
python3 -m http.server -d demos/dist 8000
CHROMIUM_PATH=/path/to/chromium node demos/scripts/smoke.mjs --out docs/images   # headless smoke test + screenshots
```

The smoke test needs a Chromium build; Playwright's own (`npx playwright install chromium`) or any other via
`CHROMIUM_PATH`. WebGL2 runs on the software rasteriser (SwiftShader) in headless mode.

## Commit conventions

Conventional Commits with a `Signed-off-by` line (DCO). See `CONTRIBUTING.md`.
