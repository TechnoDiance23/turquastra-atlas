<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Licensing

| What | Licence | Where |
|---|---|---|
| Original code, documentation, scripts | AGPL-3.0-only | `LICENSE`, `LICENSES/AGPL-3.0-only.txt` |
| earcut ports (`crates/atlas-mesh/src/earcut.rs`, `packages/workers/src/earcut.ts`) | ISC, © 2016 Mapbox | `LICENSES/ISC.txt` |
| `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1) | CC BY 4.0 | `LICENSES/CC-BY-4.0.txt` |
| Names, logos, brand images (`docs/brand/`, demo favicon) | All rights reserved, limited use | `LICENSES/LicenseRef-Turquastra-Brand.txt` |
| Natural Earth data (downloaded by the demo build, not stored here) | Public domain | `demos/data-sources.json` |

Every file carries SPDX headers or is covered by `REUSE.toml`; `reuse lint` checks this in CI.

`LICENSE` is the GNU AGPL v3 text. It was taken from a GitHub-hosted copy because gnu.org could not be reached from
the build environment; its SHA-256 is `8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef`, which can
be compared with `curl -s https://www.gnu.org/licenses/agpl-3.0.txt | sha256sum`.

## What the AGPL means for you (summary, not legal advice)

- You may use, modify and distribute Atlas, including commercially.
- If you distribute it, or let users interact with a modified version over a network, you must offer them the
  corresponding source code under the AGPL.
- Combining Atlas with other code generally makes the combination subject to the AGPL.

## Commercial licence

The copyright holder offers a separate licence for the code he owns; see `COMMERCIAL-LICENSE.md`. It cannot cover the
ISC-licensed earcut ports' original notice requirements, third-party data, or contributions accepted only under the DCO.

## Crate and package licence expressions

`turquastra-atlas-mesh` and `turquastra-atlas-wasm` contain the earcut port and declare `AGPL-3.0-only AND ISC`;
`@turquastra/atlas-workers` likewise. The other crates and packages declare `AGPL-3.0-only`.
