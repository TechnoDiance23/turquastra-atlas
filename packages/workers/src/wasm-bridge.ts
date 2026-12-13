// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Browser, Web Worker and Node.js bridge for the Atlas WebAssembly module (crates/atlas-wasm, `atlas_wasm.wasm`).
//
// 1. Batch linear-memory ABI: whole buffers cross the JavaScript/WebAssembly boundary through `wasm_alloc`/`wasm_free`,
//    and outputs are read as typed-array views of linear memory (no per-vertex or per-pixel calls).
// 2. Fallback: if the module cannot be fetched or compiled, its bytes do not match an expected SHA-256 (when one is
//    given), or WASM is disabled, every helper returns null and callers use the TypeScript implementation, which gives
//    the same output.
// 3. Metrics: compile/initialisation time and per-operation timings are recorded.

import type { MapShape, MeshData } from './mesh.ts';
import { encodeAxisLines, NO_AXIS_LINES, type AxisLines } from './axis-lines.ts';
import { sha256Hex } from './sha256.ts';

export interface MapWasmExports {
  memory: WebAssembly.Memory;
  wasm_alloc(len: number): number;
  wasm_free(ptr: number, len: number): void;
  wasm_build_mesh_packed(ptr: number, len: number): number;
  /** Optional fused mesh build for binaries with Rust globe postprocessing. */
  wasm_build_globe_mesh_packed?(shapesPtr: number, shapesLen: number, axisPtr: number, axisLen: number): number;
  wasm_mesh_positions_ptr(): number;
  wasm_mesh_positions_len(): number;
  wasm_mesh_regions_ptr(): number;
  wasm_mesh_regions_len(): number;
  wasm_mesh_indices_ptr(): number;
  wasm_mesh_indices_len(): number;
  /** Frees the last mesh's output buffers. */
  wasm_mesh_release?(): void;
  wasm_shade_terrarium(
    srcPtr: number,
    dstPtr: number,
    width: number,
    height: number,
    y0: number,
    n: number,
  ): number;
  /** Fills one byte per pixel with the wrapped land-distance depth mask. */
  wasm_feather_depth?(
    srcPtr: number,
    srcLen: number,
    width: number,
    height: number,
    dstPtr: number,
    dstLen: number,
  ): number;
  wasm_init_spatial_index(ptr: number, len: number, width: number, height: number, top: number): number;
  wasm_spatial_pick(wx: number, wy: number): number;
  wasm_spatial_bounds_ptr?(): number;
  wasm_spatial_bounds_len?(): number;
  wasm_bounds_of_path(ptr: number, len: number): number;
  wasm_last_bounds_min_x(): number;
  wasm_last_bounds_min_y(): number;
  wasm_last_bounds_max_x(): number;
  wasm_last_bounds_max_y(): number;
  wasm_simplify_path(ptr: number, len: number, tol: number): number;
  wasm_last_string_ptr(): number;
}

export interface MapWasmMetrics {
  enabled: boolean;
  ready: boolean;
  initMs: number;
  lastMeshBuildMs: number;
  lastDemShadeMs: number;
  lastDepthFeatherMs: number;
  lastSpatialIndexInitMs: number;
  fallbackCount: number;
  lastError: string | null;
}

const metrics: MapWasmMetrics = {
  enabled: true,
  ready: false,
  initMs: 0,
  lastMeshBuildMs: 0,
  lastDemShadeMs: 0,
  lastDepthFeatherMs: 0,
  lastSpatialIndexInitMs: 0,
  fallbackCount: 0,
  lastError: null,
};

let wasmExports: MapWasmExports | null = null;
let initPromise: Promise<MapWasmExports | null> | null = null;
/** Set once a binary failed its SHA-256 check: the same bytes would fail again, so no refetch until reset. */
let integrityRejected = false;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function isMapWasmEnabled(): boolean {
  if (!metrics.enabled) return false;
  try {
    const g = globalThis as Record<string, unknown>;
    if (g.__ATLAS_DISABLE_WASM__ === true) return false;
    if (typeof window !== 'undefined' && window.localStorage?.getItem('atlas_wasm') === '0') {
      return false;
    }
  } catch {
    // Ignore storage access errors in sandboxed workers
  }
  return true;
}

export function setMapWasmEnabled(enabled: boolean): void {
  metrics.enabled = Boolean(enabled);
}

export function getMapWasmMetrics(): Readonly<MapWasmMetrics> {
  return { ...metrics };
}

export function recordMapWasmFallback(reason: unknown): void {
  metrics.fallbackCount += 1;
  metrics.lastError = reason instanceof Error ? reason.message : String(reason || 'wasm_fallback');
}

export class MapWasmIntegrityError extends Error {
  readonly expected: string;
  readonly actual: string;
  constructor(expected: string, actual: string) {
    super(`atlas_wasm.wasm SHA-256 mismatch: expected ${expected}, got ${actual}`);
    this.name = 'MapWasmIntegrityError';
    this.expected = expected;
    this.actual = actual;
  }
}

/** Default module URL: `atlas_wasm.wasm` next to the module that imports this bridge. */
export function defaultMapWasmUrl(moduleUrl: string = import.meta.url): string {
  return new URL('./atlas_wasm.wasm', moduleUrl).toString();
}

/**
 * Initialises the module from its bytes or a URL (default: `defaultMapWasmUrl()`). When `expectedSha256` is given, the
 * bytes are hashed before they are compiled and any other binary is refused, so callers stay on TypeScript. Resolves to
 * null on any failure.
 */
export async function initMapWasm(
  source?: BufferSource | URL | string,
  expectedSha256?: string,
): Promise<MapWasmExports | null> {
  if (!isMapWasmEnabled()) return null;
  if (wasmExports) return wasmExports;
  if (integrityRejected) return null;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const start = nowMs();
    try {
      // The module is built without wasm-bindgen and imports nothing.
      const imports: WebAssembly.Imports = {};

      let bytes: Uint8Array;
      if (source instanceof ArrayBuffer) {
        bytes = new Uint8Array(source);
      } else if (source && ArrayBuffer.isView(source)) {
        bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
      } else if (source && typeof source === 'object' && !(source instanceof URL)) {
        // A precompiled WebAssembly.Module (or any other object) cannot be hashed, so it is not accepted.
        throw new Error('atlas_wasm source must be bytes or a URL so its SHA-256 can be verified');
      } else {
        const url = source ? String(source) : defaultMapWasmUrl();
        const response = await fetch(url, { credentials: 'same-origin' });
        if (!response.ok) {
          throw new Error(`WASM HTTP ${response.status}`);
        }
        // Not instantiateStreaming: the whole binary has to be hashed before any of it is compiled.
        bytes = new Uint8Array(await response.arrayBuffer());
      }

      if (expectedSha256) {
        const actual = await sha256Hex(bytes);
        if (actual !== expectedSha256.toLowerCase()) {
          integrityRejected = true;
          throw new MapWasmIntegrityError(expectedSha256, actual);
        }
      }
      const res = await WebAssembly.instantiate(bytes as Uint8Array<ArrayBuffer>, imports);
      const instance = res.instance;
      wasmExports = instance.exports as unknown as MapWasmExports;
      metrics.ready = true;
      metrics.initMs = Number((nowMs() - start).toFixed(3));
      return wasmExports;
    } catch (error) {
      metrics.ready = false;
      recordMapWasmFallback(error);
      initPromise = null;
      return null;
    }
  })();

  return initPromise;
}

/** Test hook: forget the loaded module and any integrity refusal so the next initMapWasm() loads again. */
export function resetMapWasm(): void {
  wasmExports = null;
  initPromise = null;
  integrityRejected = false;
  metrics.ready = false;
  metrics.lastError = null;
}

export function getLoadedMapWasm(): MapWasmExports | null {
  return isMapWasmEnabled() ? wasmExports : null;
}

function encodePackedShapes(shapes: readonly MapShape[]): Uint8Array {
  const lines = new Array<string>(shapes.length);
  for (let i = 0; i < shapes.length; i += 1) {
    const item = shapes[i]!;
    lines[i] = `${Number(item.index) || 0}\t${String(item.d || '')}`;
  }
  return textEncoder.encode(lines.join('\n'));
}

function copyMeshOutput(
  wasm: MapWasmExports,
  vertexValue: number,
  validateContents = false,
): MeshData {
  if (!Number.isInteger(vertexValue) || vertexValue < 0 || vertexValue > 0xffff_ffff) {
    throw new Error('WASM returned an invalid mesh vertex count');
  }
  const vertices = vertexValue >>> 0;
  const posPtr = wasm.wasm_mesh_positions_ptr() >>> 0;
  const posLen = wasm.wasm_mesh_positions_len() >>> 0;
  const regPtr = wasm.wasm_mesh_regions_ptr() >>> 0;
  const regLen = wasm.wasm_mesh_regions_len() >>> 0;
  const indPtr = wasm.wasm_mesh_indices_ptr() >>> 0;
  const indLen = wasm.wasm_mesh_indices_len() >>> 0;
  if (posLen !== vertices * 2 || regLen !== vertices || indLen % 3 !== 0) {
    throw new Error('WASM returned inconsistent mesh buffer lengths');
  }

  const buffer = wasm.memory.buffer;
  const checkRange = (ptr: number, length: number, elementBytes: number): void => {
    if (length === 0) return;
    const byteLength = length * elementBytes;
    if (
      ptr === 0 || ptr % elementBytes !== 0 || !Number.isSafeInteger(byteLength) ||
      ptr + byteLength > buffer.byteLength
    ) {
      throw new Error('WASM returned a mesh buffer outside linear memory');
    }
  };
  checkRange(posPtr, posLen, Float32Array.BYTES_PER_ELEMENT);
  checkRange(regPtr, regLen, Uint16Array.BYTES_PER_ELEMENT);
  checkRange(indPtr, indLen, Uint32Array.BYTES_PER_ELEMENT);

  const positions = posLen ? new Float32Array(buffer, posPtr, posLen).slice() : new Float32Array(0);
  const regions = regLen ? new Uint16Array(buffer, regPtr, regLen).slice() : new Uint16Array(0);
  const rawIndices = indLen ? new Uint32Array(buffer, indPtr, indLen) : new Uint32Array(0);
  if (validateContents) {
    for (const value of positions) {
      if (!Number.isFinite(value)) throw new Error('WASM returned a non-finite mesh position');
    }
    for (const index of rawIndices) {
      if (index >= vertices) throw new Error('WASM returned a mesh index outside the vertex range');
    }
  }
  if (vertices > 65535) {
    return { positions, regions, indices: rawIndices.slice(), vertices };
  }
  const indices = new Uint16Array(rawIndices);
  return { positions, regions, indices, vertices };
}

/**
 * Build triangulated WebGL buffers in WASM using a single packed UTF-8 transfer.
 */
export function buildMeshWasm(shapes: readonly MapShape[], wasm = getLoadedMapWasm()): MeshData | null {
  if (!wasm) return null;
  const start = nowMs();
  let ptr = 0;
  let byteLen = 0;
  try {
    const encoded = encodePackedShapes(shapes);
    byteLen = encoded.byteLength;
    if (byteLen === 0) {
      return {
        positions: new Float32Array(0),
        regions: new Uint16Array(0),
        indices: new Uint16Array(0),
        vertices: 0,
      };
    }

    ptr = wasm.wasm_alloc(byteLen);
    if (!ptr) throw new Error('wasm_alloc returned null');
    new Uint8Array(wasm.memory.buffer, ptr, byteLen).set(encoded);

    const vertices = wasm.wasm_build_mesh_packed(ptr, byteLen) >>> 0;
    const mesh = copyMeshOutput(wasm, vertices);

    metrics.lastMeshBuildMs = Number((nowMs() - start).toFixed(3));
    return mesh;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (ptr && byteLen > 0) {
      wasm.wasm_free(ptr, byteLen);
    }
    // The outputs were copied out above (slice / Uint16Array): release them so linear memory stays flat across runs.
    wasm.wasm_mesh_release?.();
  }
}

/**
 * Build and globe-postprocess a mesh in one optional WASM call. The axis buffer is
 * `u32le(horizontalCount), horizontal u32le values, vertical u32le values`.
 * Returns null for old binaries, invalid inputs, or invalid output so callers can
 * use the existing WASM-plus-TypeScript or full TypeScript path.
 */
export function buildGlobeMeshWasm(
  shapes: readonly MapShape[],
  wasm = getLoadedMapWasm(),
  axis: AxisLines = NO_AXIS_LINES,
): MeshData | null {
  const globeAxisData = encodeAxisLines(axis);
  if (!wasm || typeof wasm.wasm_build_globe_mesh_packed !== 'function' || !globeAxisData) return null;
  const start = nowMs();
  let shapesPtr = 0;
  let shapesLen = 0;
  let axisPtr = 0;
  let axisLen = 0;
  try {
    const encodedShapes = encodePackedShapes(shapes);
    shapesLen = encodedShapes.byteLength;
    axisLen = globeAxisData.byteLength;
    if (shapesLen === 0) {
      return {
        positions: new Float32Array(0),
        regions: new Uint16Array(0),
        indices: new Uint16Array(0),
        vertices: 0,
      };
    }

    shapesPtr = wasm.wasm_alloc(shapesLen) >>> 0;
    axisPtr = wasm.wasm_alloc(axisLen) >>> 0;
    if (!shapesPtr || !axisPtr) throw new Error('wasm_alloc failed for globe mesh inputs');
    const memory = wasm.memory.buffer;
    new Uint8Array(memory, shapesPtr, shapesLen).set(encodedShapes);
    new Uint8Array(memory, axisPtr, axisLen).set(globeAxisData);

    const vertices = wasm.wasm_build_globe_mesh_packed(shapesPtr, shapesLen, axisPtr, axisLen) >>> 0;
    if (vertices === 0xffff_ffff) throw new Error('WASM rejected packed globe mesh input');
    const mesh = copyMeshOutput(wasm, vertices, true);
    metrics.lastMeshBuildMs = Number((nowMs() - start).toFixed(3));
    return mesh;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (shapesPtr && shapesLen > 0) wasm.wasm_free(shapesPtr, shapesLen);
    if (axisPtr && axisLen > 0) wasm.wasm_free(axisPtr, axisLen);
    wasm.wasm_mesh_release?.();
  }
}

/**
 * Shade Terrarium elevation RGBA bytes in WASM linear memory (`shadeTerrarium(px, W, H, Y0, n)`).
 */
export function shadeTerrariumWasm(
  px: Uint8Array | Uint8ClampedArray,
  W: number,
  H: number,
  Y0: number,
  n: number,
  wasm = getLoadedMapWasm(),
): Uint8ClampedArray<ArrayBuffer> | null {
  if (!wasm) return null;
  const start = nowMs();
  const width = Math.max(1, Math.floor(Number(W) || 1));
  const height = Math.max(1, Math.floor(Number(H) || 1));
  const byteLen = width * height * 4;
  if (px.byteLength < byteLen) return null;

  let srcPtr = 0;
  let dstPtr = 0;
  try {
    srcPtr = wasm.wasm_alloc(byteLen);
    dstPtr = wasm.wasm_alloc(byteLen);
    if (!srcPtr || !dstPtr) throw new Error('wasm_alloc failed for DEM buffer');

    new Uint8Array(wasm.memory.buffer, srcPtr, byteLen).set(
      px.byteLength === byteLen ? px : px.subarray(0, byteLen),
    );

    const written = wasm.wasm_shade_terrarium(
      srcPtr,
      dstPtr,
      width,
      height,
      Number(Y0),
      Number(n),
    ) >>> 0;

    if (written !== byteLen) {
      throw new Error(`wasm_shade_terrarium returned ${written}, expected ${byteLen}`);
    }

    const out = new Uint8ClampedArray(byteLen);
    out.set(new Uint8Array(wasm.memory.buffer, dstPtr, byteLen));
    metrics.lastDemShadeMs = Number((nowMs() - start).toFixed(3));
    return out;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (srcPtr) wasm.wasm_free(srcPtr, byteLen);
    if (dstPtr) wasm.wasm_free(dstPtr, byteLen);
  }
}

/** Build the map's one-byte wrapped chamfer-distance mask in WASM. */
export function featherDepthWasm(
  rgba: Uint8Array | Uint8ClampedArray,
  W: number,
  H: number,
  wasm = getLoadedMapWasm(),
): Uint8Array<ArrayBuffer> | null {
  if (!wasm || typeof wasm.wasm_feather_depth !== 'function') return null;
  if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W <= 0 || H <= 0) return null;
  const pixelCount = W * H;
  if (!Number.isSafeInteger(pixelCount) || pixelCount > 0xffff_ffff) return null;
  const rgbaLen = pixelCount * 4;
  if (!Number.isSafeInteger(rgbaLen) || rgba.byteLength < rgbaLen) return null;

  const start = nowMs();
  let srcPtr = 0;
  let dstPtr = 0;
  try {
    srcPtr = wasm.wasm_alloc(rgbaLen);
    dstPtr = wasm.wasm_alloc(pixelCount);
    if (!srcPtr || !dstPtr) throw new Error('wasm_alloc failed for map depth mask');

    new Uint8Array(wasm.memory.buffer, srcPtr, rgbaLen).set(rgba.subarray(0, rgbaLen));
    const written = wasm.wasm_feather_depth(srcPtr, rgbaLen, W, H, dstPtr, pixelCount) >>> 0;
    if (written !== pixelCount) {
      throw new Error(`wasm_feather_depth returned ${written}, expected ${pixelCount}`);
    }

    const out = new Uint8Array(wasm.memory.buffer, dstPtr, pixelCount).slice();
    metrics.lastDepthFeatherMs = Number((nowMs() - start).toFixed(3));
    return out;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (srcPtr) wasm.wasm_free(srcPtr, rgbaLen);
    if (dstPtr) wasm.wasm_free(dstPtr, pixelCount);
  }
}

/**
 * Build and cache the 32x32 spatial index inside WASM linear memory for fast CPU hit-testing.
 */
export function initSpatialIndexWasm(
  width: number,
  height: number,
  top: number,
  shapes: ReadonlyArray<readonly [string, string, number, number]>,
  wasm = getLoadedMapWasm(),
): number | null {
  if (!wasm) return null;
  const start = nowMs();
  let ptr = 0;
  let byteLen = 0;
  try {
    const records = shapes.map(([id, d, lx, ly]) => [id, d, String(lx), String(ly)] as const);
    const utf8Length = (value: string): number => {
      let length = 0;
      for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code < 0x80) length += 1;
        else if (code < 0x800) length += 2;
        else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
          const next = value.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) {
            length += 4;
            i += 1;
          } else length += 3;
        } else length += 3;
      }
      return length;
    };
    for (const [id, d, lx, ly] of records) {
      byteLen += utf8Length(id) + 1 + utf8Length(d) + 1 + utf8Length(lx) + 1 + utf8Length(ly) + 1;
    }
    if (byteLen === 0) return 0;

    ptr = wasm.wasm_alloc(byteLen);
    if (!ptr) throw new Error('wasm_alloc failed for spatial index');
    const target = new Uint8Array(wasm.memory.buffer, ptr, byteLen);
    let offset = 0;
    const write = (value: string): void => {
      const { written } = textEncoder.encodeInto(value, target.subarray(offset));
      offset += written;
    };
    for (const [id, d, lx, ly] of records) {
      write(id);
      write('\t');
      write(d);
      write('\t');
      write(lx);
      write('\t');
      write(ly);
      write('\n');
    }
    if (offset !== byteLen) throw new Error(`spatial index UTF-8 length mismatch (${offset}/${byteLen})`);

    const count = wasm.wasm_init_spatial_index(ptr, byteLen, width, height, top) >>> 0;
    metrics.lastSpatialIndexInitMs = Number((nowMs() - start).toFixed(3));
    return count;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (ptr && byteLen > 0) wasm.wasm_free(ptr, byteLen);
  }
}

/** Copy bounds produced while the Rust spatial index was built, avoiding one WASM call per shape. */
export function spatialIndexBoundsWasm(
  expectedShapeCount: number,
  wasm = getLoadedMapWasm(),
): Float64Array | null {
  if (!wasm?.wasm_spatial_bounds_ptr || !wasm.wasm_spatial_bounds_len) return null;
  try {
    const length = wasm.wasm_spatial_bounds_len() >>> 0;
    if (length !== expectedShapeCount * 4) return null;
    const ptr = wasm.wasm_spatial_bounds_ptr() >>> 0;
    if (length > 0 && ptr === 0) return null;
    return new Float64Array(wasm.memory.buffer, ptr, length).slice();
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  }
}

export function pickRegionIndexWasm(wx: number, wy: number, wasm = getLoadedMapWasm()): number | null {
  if (!wasm) return null;
  try {
    const idx = wasm.wasm_spatial_pick(wx, wy) >>> 0;
    return idx === 0xffffffff ? -1 : idx;
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  }
}

export function boundsOfPathWasm(path: string, wasm = getLoadedMapWasm()): [number, number, number, number] | null {
  if (!wasm) return null;
  let ptr = 0;
  let byteLen = 0;
  try {
    const encoded = textEncoder.encode(String(path || ''));
    byteLen = encoded.byteLength;
    if (byteLen === 0) return [Infinity, Infinity, -Infinity, -Infinity];
    ptr = wasm.wasm_alloc(byteLen);
    if (!ptr) return null;
    new Uint8Array(wasm.memory.buffer, ptr, byteLen).set(encoded);
    const ok = wasm.wasm_bounds_of_path(ptr, byteLen) >>> 0;
    if (!ok) return null;
    return [
      wasm.wasm_last_bounds_min_x(),
      wasm.wasm_last_bounds_min_y(),
      wasm.wasm_last_bounds_max_x(),
      wasm.wasm_last_bounds_max_y(),
    ];
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (ptr && byteLen > 0) wasm.wasm_free(ptr, byteLen);
  }
}

export function simplifyPathWasm(path: string, tol: number, wasm = getLoadedMapWasm()): string | null {
  if (!wasm) return null;
  let ptr = 0;
  let byteLen = 0;
  try {
    const encoded = textEncoder.encode(String(path || ''));
    byteLen = encoded.byteLength;
    if (byteLen === 0) return '';
    ptr = wasm.wasm_alloc(byteLen);
    if (!ptr) return null;
    new Uint8Array(wasm.memory.buffer, ptr, byteLen).set(encoded);
    const outLen = wasm.wasm_simplify_path(ptr, byteLen, tol) >>> 0;
    if (outLen === 0) return '';
    const outPtr = wasm.wasm_last_string_ptr() >>> 0;
    return textDecoder.decode(new Uint8Array(wasm.memory.buffer, outPtr, outLen));
  } catch (error) {
    recordMapWasmFallback(error);
    return null;
  } finally {
    if (ptr && byteLen > 0) wasm.wasm_free(ptr, byteLen);
  }
}
