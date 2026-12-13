// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

import {buildMesh,type MapShape,type MeshData} from './mesh.ts';
import {refineGlobeMesh} from './globe-mesh.ts';
import {alignGlobeBoundaries} from './globe-boundaries.ts';
import {NO_AXIS_LINES,type AxisLines} from './axis-lines.ts';
import {buildGlobeMeshWasm,buildMeshWasm,type MapWasmExports} from './wasm-bridge.ts';

/**
 * Builds a globe-ready mesh: triangulation, long-edge refinement and boundary alignment. Uses the fused WASM call when a
 * module is given, then the WASM planar build plus TypeScript post-processing, then pure TypeScript. All three paths
 * give the same buffers (see tests/parity).
 */
export async function buildWorkerMesh(shapes:readonly MapShape[],wasm:MapWasmExports|null=null,axis:AxisLines=NO_AXIS_LINES):Promise<MeshData>{
 const fused=wasm?buildGlobeMeshWasm(shapes,wasm,axis):null;
 const planar=fused??(wasm?buildMeshWasm(shapes,wasm):null)??await buildMesh(shapes);
 return fused??alignGlobeBoundaries(refineGlobeMesh(planar,axis),axis);
}
