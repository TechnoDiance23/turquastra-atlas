<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# atlas-cartographer

A small command-line tool for reproducible Atlas geometry pipelines. Each command takes explicit paths and prints a
JSON summary including SHA-256 checksums, so a run can be recorded and repeated. There are no built-in data sources or
absolute paths.

```sh
# from the repository root (Node.js 22.18 or later)
node --conditions=atlas-source tools/cartographer/src/cli.ts convert countries.geojson \
  --out world.json --id ADM0_A3 --properties NAME,POP_EST --attribution "Made with Natural Earth."
node --conditions=atlas-source tools/cartographer/src/cli.ts bounds world.json
node --conditions=atlas-source tools/cartographer/src/cli.ts mesh world.json --out-dir build/mesh --globe
node --conditions=atlas-source tools/cartographer/src/cli.ts verify countries.geojson --sha256 <hex>
```

`convert` accepts GeoJSON FeatureCollections with Polygon and MultiPolygon geometries in WGS 84 longitude/latitude.
Coordinates are projected to Web Mercator, rounded to whole world units (default world width 65 536) and written as
delta paths; latitude is limited to 80° S – 84° N. Properties listed with `--properties` go to a sidecar
`*.properties.json` file.

You are responsible for the licence of the data you convert. Large or third-party datasets belong in a separate data
repository (for the Turquastra projects: `turquastra-world-data`), not in this one.

Licence: AGPL-3.0-only.
