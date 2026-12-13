<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Installation

Atlas 0.1.0 is not yet published to crates.io or npm (see [release/packages.md](release/packages.md)). Use it from a
clone of the repository.

## Requirements

| Tool | Version | Used for |
|---|---|---|
| Rust | stable, 1.88 or later (tested with 1.97.0) | crates, WebAssembly module |
| `wasm32-unknown-unknown` target | — | `rustup target add wasm32-unknown-unknown` |
| Node.js | 22.18 or later (tested with 22.23.5) | TypeScript packages run from source via type stripping, tests, demo build |
| A browser with WebGL2 | — | renderer and demo |

## Steps

```sh
git clone https://github.com/TechnoDiance23/turquastra-atlas.git
cd turquastra-atlas
rustup target add wasm32-unknown-unknown
npm ci
cargo build --workspace
npm run build:wasm        # writes build/wasm/atlas_wasm.wasm, atlas_weather.wasm and SHA256SUMS.json
npm run build:packages    # optional: compiles packages/*/dist with type declarations
```

## Using the crates from another Rust project

Until the crates are published, depend on them by path or git:

```toml
[dependencies]
atlas-mesh = { package = "turquastra-atlas-mesh", git = "https://github.com/TechnoDiance23/turquastra-atlas" }
```

## Using the TypeScript packages from another project

Build the packages (`npm run build:packages`) and install them from the local folders, or bundle the sources directly
with a bundler that supports the `atlas-source` export condition (as the demo build does with esbuild).
