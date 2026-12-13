// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

import {NO_AXIS_LINES,type AxisLines} from './axis-lines.ts';
import type {MeshData} from './mesh.ts';

// Boundary segments on long axis-aligned lines share every integer point, even when the
// adjoining regions' original vertices differ. Internal edges remain untouched.
export function alignGlobeBoundaries(mesh: MeshData, axis: AxisLines = NO_AXIS_LINES): MeshData {
 const {horizontal: horizontalAxisLines, vertical: verticalAxisLines} = axis;
 const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
 const counts = new Map<string, number>();
 const eligible = (a: number, b: number): boolean => {
  const x1 = mesh.positions[a * 2], y1 = mesh.positions[a * 2 + 1];
  const x2 = mesh.positions[b * 2], y2 = mesh.positions[b * 2 + 1];
  return (y1 === y2 && horizontalAxisLines.has(y1) && x1 !== x2)
   || (x1 === x2 && verticalAxisLines.has(x1) && y1 !== y2);
 };
 for (let i = 0; i < mesh.indices.length; i += 3) {
  for (let j = 0; j < 3; j++) {
   const a = mesh.indices[i + j], b = mesh.indices[i + (j + 1) % 3];
   if (eligible(a, b)) {
    const key = edgeKey(a, b);
    counts.set(key, (counts.get(key) ?? 0) + 1);
   }
  }
 }
 if (![...counts.values()].some(count => count === 1)) return mesh;
 const positions = Array.from(mesh.positions), regions = Array.from(mesh.regions), indices: number[] = [];
 const intermediate = (a: number, b: number): number[] => {
  if (counts.get(edgeKey(a, b)) !== 1) return [];
  const ax = positions[a * 2], ay = positions[a * 2 + 1], bx = positions[b * 2], by = positions[b * 2 + 1];
  const horizontal = ay === by, start = horizontal ? ax : ay, end = horizontal ? bx : by;
  const direction = end > start ? 1 : -1, points: number[] = [];
  for (let coordinate = direction > 0 ? Math.floor(start) + 1 : Math.ceil(start) - 1;
   direction > 0 ? coordinate < end : coordinate > end; coordinate += direction) {
   points.push(regions.length);
   positions.push(horizontal ? coordinate : ax, horizontal ? ay : coordinate);
   regions.push(regions[a]);
  }
  return points;
 };
 for (let i = 0; i < mesh.indices.length; i += 3) {
  const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
  const ab = intermediate(a, b), bc = intermediate(b, c), ca = intermediate(c, a);
  if (!ab.length && !bc.length && !ca.length) { indices.push(a, b, c); continue; }
  const centre = regions.length;
  positions.push((positions[a * 2] + positions[b * 2] + positions[c * 2]) / 3,
   (positions[a * 2 + 1] + positions[b * 2 + 1] + positions[c * 2 + 1]) / 3);
  regions.push(regions[a]);
  const boundary = [a, ...ab, b, ...bc, c, ...ca];
  for (let j = 0; j < boundary.length; j++) indices.push(centre, boundary[j], boundary[(j + 1) % boundary.length]);
 }
 const vertices = regions.length;
 return {positions: new Float32Array(positions), regions: new Uint16Array(regions),
  indices: vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), vertices};
}
