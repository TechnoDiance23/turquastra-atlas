<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Quick start

## Rust: triangulate regions

```rust
use atlas_core::{project_mercator, SpatialMapIndex};
use atlas_mesh::build_mesh;

// Two regions as delta paths in world units; the first has a lake.
let shapes = [
    ("M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0z", 0u16),
    ("M200 0l50 0 0 50 -50 0z", 1u16),
];
let mesh = build_mesh(shapes);
assert_eq!(mesh.indices.len() % 3, 0);

// Point-in-region lookup.
let index = SpatialMapIndex::build(1000.0, 1000.0, 0.0, [
    ("a".to_string(), shapes[0].0.to_string(), 50.0, 50.0),
]);
assert_eq!(index.pick(10.0, 10.0).map(|(_, id)| id), Some("a"));
assert_eq!(index.pick(50.0, 50.0), None); // inside the lake

let [x, y] = project_mercator(28.97, 41.01, 65536.0, 0.0);
```

## TypeScript: mesh, thematic colours and rendering

```ts
import {validateGeometry, initMapWasm, buildMeshWasm, buildMesh} from '@turquastra/atlas-workers';
import {applyThematicLayer, createRegionIndex} from '@turquastra/atlas-sdk';
import {createGlMap, wrapShifts, screenToWorld} from '@turquastra/atlas-renderer';

const geometry = validateGeometry(await (await fetch('world.json')).json());
const wasm = await initMapWasm('atlas_wasm.wasm');           // null if unavailable: TypeScript fallback
const shapes = geometry.shapes.map(([, d], index) => ({d, index}));
const mesh = buildMeshWasm(shapes, wasm) ?? await buildMesh(shapes);

const canvas = document.querySelector('canvas')!;
const map = createGlMap(canvas, mesh, {
  worldWidth: geometry.width, worldHeight: geometry.height, worldTop: geometry.top, regionCount: shapes.length,
});
if (!map) throw new Error('WebGL2 is not available');

// Developer-supplied values per region id; group id = region index + 1 by default.
const ids = geometry.shapes.map(s => s[0]);
const {colours} = applyThematicLayer(ids, {kind: 'numeric', values: new Map([['FRA', 67], ['DEU', 83]])});
map.setGroupColours([null, ...colours]);

const view = {scale: canvas.clientWidth / geometry.width, x: 0, y: 0};
map.render(view, devicePixelRatio, wrapShifts(view, canvas.clientWidth, geometry.width));

// Hit testing at a CSS pixel.
const picker = createRegionIndex(geometry, wasm);
const world = screenToWorld(view, 120, 80, canvas.clientWidth, canvas.clientHeight, false, geometry.width, geometry.top);
const regionIndex = world ? picker.pick(world[0], world[1]) : -1;
```

Set `map.setGlobe(true)` for the orthographic globe; the same view drives both.

## Preparing geometry

```sh
node --conditions=atlas-source tools/cartographer/src/cli.ts convert countries.geojson \
  --out world.json --id ADM0_A3 --properties NAME
```

See [tools/cartographer/README.md](../tools/cartographer/README.md). The complete demo source is in
[demos/src/main.ts](../demos/src/main.ts).
