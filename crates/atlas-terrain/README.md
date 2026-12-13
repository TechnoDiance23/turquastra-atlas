<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# turquastra-atlas-terrain

Decodes [Terrarium](https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium)-encoded elevation pixels
(`R × 256 + G + B / 256 − 32768` metres) and computes a multi-light hillshade (four light directions, north-west
strongest, plus slope darkening). No elevation data is included; callers supply tiles from a source whose licence they
have checked.

Licence: AGPL-3.0-only.
