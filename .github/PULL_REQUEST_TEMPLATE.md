<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

## Summary

<!-- What does this change and why? Link related issues. -->

## Testing

<!-- Which checks did you run? Paste the relevant output or describe manual testing. -->

- [ ] `cargo fmt --all --check` and `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `npm run typecheck`, `npm test`, and `npm run test:parity` after `npm run build:wasm`
- [ ] `reuse lint`

## Checklist

- [ ] Rust and TypeScript kernels kept in parity (if a kernel changed)
- [ ] New files carry SPDX headers; no datasets, secrets or local paths added
- [ ] `CHANGELOG.md` updated for user-visible changes
- [ ] Commits are signed off (DCO, `git commit -s`)
- [ ] I am / am not willing for this contribution to be included in commercial licences (see CONTRIBUTING.md)
