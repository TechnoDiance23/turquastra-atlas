// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

import type {MeshData} from './mesh.ts';
import {NO_AXIS_LINES,type AxisLines} from './axis-lines.ts';

// Splits long triangle edges so the mesh bends smoothly when projected onto a sphere. With the default 65536-unit world
// width, 256 units is about 1.4° of longitude. Edges on axis lines are left alone (see globe-boundaries.ts).
// Split shared edges together so adjacent projected triangles remain watertight.
export function refineGlobeMesh(mesh: MeshData, axis: AxisLines = NO_AXIS_LINES, maxEdge = 256, passes = 5): MeshData {
 const {horizontal: horizontalAxisLines, vertical: verticalAxisLines} = axis;
 if (passes <= 0) return mesh;
 let hasLongEdge = false;
 for (let i = 0; i < mesh.indices.length && !hasLongEdge; i += 3) {
  for (let j = 0; j < 3; j++) {
   const a = mesh.indices[i + j] * 2, b = mesh.indices[i + (j + 1) % 3] * 2;
   if (Math.max(Math.abs(mesh.positions[a] - mesh.positions[b]), Math.abs(mesh.positions[a + 1] - mesh.positions[b + 1])) > maxEdge) {
    hasLongEdge = true;
    break;
   }
  }
 }
 if (!hasLongEdge) return mesh;
 const positions = Array.from(mesh.positions);
 const regions = Array.from(mesh.regions);
 let indices = Array.from(mesh.indices);
 let refined = false;

 for (let pass = 0; pass < passes; pass++) {
  const midpoints = new Map<string, number>();
  const nextIndices: number[] = [];
  let changed = false;
  const midpoint = (a: number, b: number): number => {
   const ax = positions[a * 2], ay = positions[a * 2 + 1];
   const bx = positions[b * 2], by = positions[b * 2 + 1];
   if ((ay === by && horizontalAxisLines.has(ay)) || (ax === bx && verticalAxisLines.has(ax))) return -1;
   if (Math.max(Math.abs(ax - bx), Math.abs(ay - by)) <= maxEdge) return -1;
   const key = a < b ? `${a}:${b}` : `${b}:${a}`;
   const existing = midpoints.get(key);
   if (existing !== undefined) return existing;
   const id = regions.length;
   positions.push((ax + bx) / 2, (ay + by) / 2);
   regions.push(regions[a]);
   midpoints.set(key, id);
   return id;
  };

  for (let i = 0; i < indices.length; i += 3) {
   const a = indices[i], b = indices[i + 1], c = indices[i + 2];
   const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
   if (ab < 0 && bc < 0 && ca < 0) {
    nextIndices.push(a, b, c);
    continue;
   }
   changed = true;
   // Split a triangle along its marked edges without introducing a centroid. This keeps
   // both sides of shared edges identical and avoids refining new, unnecessary spokes.
   if (ab >= 0 && bc >= 0 && ca >= 0) {
    nextIndices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
   } else if (ab >= 0 && bc >= 0) {
    nextIndices.push(ab, b, bc, a, ab, c, ab, bc, c);
   } else if (bc >= 0 && ca >= 0) {
    nextIndices.push(bc, c, ca, b, bc, a, bc, ca, a);
   } else if (ca >= 0 && ab >= 0) {
    nextIndices.push(ca, a, ab, c, ca, b, ca, ab, b);
   } else if (ab >= 0) {
    nextIndices.push(a, ab, c, ab, b, c);
   } else if (bc >= 0) {
    nextIndices.push(b, bc, a, bc, c, a);
   } else {
    nextIndices.push(c, ca, b, ca, a, b);
   }
  }
  if (!changed) break;
  refined = true;
  indices = nextIndices;
 }
 if (!refined) return mesh;
 const vertices = regions.length;
 return {
  positions: new Float32Array(positions),
  regions: new Uint16Array(regions),
  indices: vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
  vertices,
 };
}
