<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Data

Atlas is an engine; it ships **no** map, elevation or weather data. You decide what data to load and you are
responsible for following its licence.

## Demo data

The demo uses Natural Earth 1:110m Cultural Vectors, Admin 0 – Countries, release v5.1.2, which is in the public
domain. `demos/data-sources.json` pins the download URL and SHA-256; `demos/scripts/fetch-natural-earth.mjs` refuses a
file with a different checksum. The converted geometry and a `sources.json` record (input checksum, conversion
summary) are written into the built demo. Natural Earth boundaries follow Natural Earth's own editorial choices; the
demo states that they do not imply any opinion on disputed territories.

## Formats Atlas reads

- **Atlas geometry JSON** (produced by `atlas-cartographer convert` from GeoJSON Polygon/MultiPolygon features).
- **Terrarium elevation pixels** (RGBA; height = R × 256 + G + B / 256 − 32768 m) for hillshading.
- **Thematic values** supplied by the application as a map from region id to a number or a category.

## Larger datasets

Detailed boundaries, coastlines and elevation tiles belong in the separate `turquastra-world-data` project, which
records the source, version, licence and attribution for each dataset. Datasets such as OpenStreetMap-derived
geometry (ODbL), geoBoundaries (CC BY 4.0 and per-country terms) or terrain tiles with per-source attribution keep
their own licences; nothing in Atlas relicenses them.

## Procedural storms

`atlas-weather` and `storms.ts` generate synthetic storm tracks from a hash. They are a visual effect, not
observations or forecasts, and must not be presented as real weather.
