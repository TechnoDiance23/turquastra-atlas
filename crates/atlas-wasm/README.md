<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# turquastra-atlas-wasm

Plain C-ABI WebAssembly bindings (no `wasm-bindgen`) for the Atlas geometry, mesh and terrain kernels. Build with:

```sh
cargo build --release --target wasm32-unknown-unknown -p turquastra-atlas-wasm
```

The resulting `atlas_wasm.wasm` imports nothing. Use it from JavaScript through `@turquastra/atlas-workers`
(`initMapWasm`, `buildMeshWasm`, `buildGlobeMeshWasm`, `shadeTerrariumWasm`, …), which falls back to the TypeScript
implementations when the module is unavailable.

Licence: AGPL-3.0-only AND ISC (the linked mesh crate contains the ISC-licensed earcut port).
