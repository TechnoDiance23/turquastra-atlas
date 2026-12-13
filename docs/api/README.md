<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# API reference

The API reference is generated, not written by hand, so it always matches the code.

```sh
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps   # Rust: target/doc/atlas_core/index.html, …
npx typedoc                                                    # TypeScript: docs/api/generated/typescript/index.html
```

Generated output is not committed (`docs/api/generated/` is ignored). The Pages workflow publishes both under
`/api/rust/` and `/api/typescript/` next to the demo.

Entry points:

- Rust: `atlas_core`, `atlas_mesh`, `atlas_tiles`, `atlas_terrain`, `atlas_weather`, `atlas_wasm` (C ABI exports).
- TypeScript: `@turquastra/atlas-workers`, `@turquastra/atlas-sdk`, `@turquastra/atlas-renderer`.
