<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# turquastra-atlas-tiles

Server-side raster tiles for Turquastra Atlas geometry: 512×512 Web Mercator tiles (plus a two-pixel bleed) at zoom
levels 0–6, with scanline fills, one-pixel borders, antimeridian wrapping, optional day/night and procedural cloud
overlays, a dependency-free PNG encoder and a bounded LRU tile cache.

The PNG encoder writes uncompressed (stored) DEFLATE blocks; tiles with many colours are therefore large. Put a
compressing encoder or an HTTP compression layer in front of it if size matters.

Licence: AGPL-3.0-only.
