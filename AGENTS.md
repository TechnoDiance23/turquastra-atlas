<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Notes for automated coding agents

This file tells AI coding assistants (and people) how to work in this repository. Instructions from the person you are
working for take precedence.

## Layout

- `crates/` — Rust workspace (`cargo` commands run from the root). `crates/atlas-wasm` builds the browser module.
- `packages/` — TypeScript packages, run directly from source with Node.js type stripping and the `atlas-source`
  export condition (`node --conditions=atlas-source …`).
- `tools/cartographer` — data pipeline CLI. `demos/` — static demo. `tests/parity` — Rust/WASM versus TypeScript.

## Checks to run before proposing a change

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm run typecheck
npm run build:wasm && npm test && npm run test:parity
reuse lint
node scripts/dependency-graph.mjs --check
```

## Rules

- A kernel implemented in both Rust and TypeScript must stay in parity; update both and the parity tests.
- Every new source file starts with SPDX headers for `Mehmet Timur AKGÜL` and `AGPL-3.0-only` (or the licence of
  third-party code you are allowed to include, with its notice kept).
- Do not add datasets, generated build output, secrets, absolute local paths or personal data.
- Write comments and documentation in plain English. Do not claim results you did not measure or features that do not
  work.
- Use Conventional Commit messages and sign off commits (`git commit -s`); see `CONTRIBUTING.md`.
