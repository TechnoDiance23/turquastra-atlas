<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Contributing to Turquastra Atlas

Thank you for considering a contribution. Bug reports, tests, documentation and code are all welcome.

## Before you start

- Search the existing issues. For larger changes, open an issue first so the approach can be agreed before you invest
  time.
- Be kind and constructive; the [Code of Conduct](CODE_OF_CONDUCT.md) applies everywhere in the project.
- Report security problems privately (see [SECURITY.md](SECURITY.md)), not in public issues.

## Development set-up

```sh
rustup target add wasm32-unknown-unknown
npm ci
cargo test --workspace
npm run build:wasm && npm test && npm run test:parity
```

The [developer guide](docs/developer-guide.md) explains the layout, the parity rule between Rust and TypeScript, and
how to run every check that CI runs.

## Rules for changes

- **Keep Rust and TypeScript in step.** A kernel that exists in both languages must give the same output (or, for
  hillshading, stay within one grey level). Change both, and extend `tests/parity` when you add a kernel.
- **Tests first-class.** New behaviour needs tests; bug fixes need a test that fails without the fix.
- **No data in the repository.** Do not commit map, elevation or other datasets. Small generated fixtures are fine.
- **Licensing.** New source files carry SPDX headers (`SPDX-FileCopyrightText` and `SPDX-License-Identifier`).
  Do not copy code from other projects unless its licence is compatible with AGPL-3.0-only; if you do, keep the
  original notices, add the licence to `LICENSES/`, and list it in `THIRD_PARTY_NOTICES.md`. `reuse lint` must pass.
- **Plain English.** Comments, messages and documentation are written in plain English. Avoid unverified performance
  claims; if you quote numbers, say how they were measured.
- **Commits.** Use [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`, …) and sign
  off every commit (see below).

## Developer Certificate of Origin (DCO)

Contributions are accepted under the [Developer Certificate of Origin 1.1](https://developercertificate.org/). By
adding a `Signed-off-by` line to each commit (`git commit -s`), you certify that you wrote the change or otherwise have
the right to submit it under the project's licence:

```
Signed-off-by: Your Name <your.email@example.org>
```

### Why a DCO and not a CLA

The project is published under AGPL-3.0-only, and its author also offers a separate commercial licence for code he owns
(`COMMERCIAL-LICENSE.md`). A Contributor Licence Agreement (CLA) that grants relicensing rights would let outside
contributions be included in commercial licences too. We evaluated this and decided **not to require a CLA for now**:

- a CLA is a barrier for occasional contributors and needs legal review that the project cannot provide today;
- the DCO keeps each contribution clearly under the AGPL, which protects contributors.

Consequence: contributions accepted under the DCO alone stay AGPL-only and **cannot** be included in a commercial
licence. If you are willing to allow that, say so in your pull request; the maintainer may then ask you to sign a
separate, explicit agreement before merging. This decision may be revisited; any change will be announced and will
not apply retroactively.

## Pull requests

1. Fork, create a branch, make focused commits.
2. Run the checks listed in the developer guide (formatting, Clippy, tests, parity tests, type checking, `reuse lint`).
3. Fill in the pull request template, including how you tested the change.
4. A maintainer reviews the change; CI must pass before it is merged.
