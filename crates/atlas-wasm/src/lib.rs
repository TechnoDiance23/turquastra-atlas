// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! WebAssembly bindings for Turquastra Atlas.
//!
//! The module exposes a plain C ABI (no `wasm-bindgen` glue) built for `wasm32-unknown-unknown`.
//! Whole buffers move across the JavaScript/WebAssembly boundary through linear memory:
//! callers allocate with `wasm_alloc`, copy input in, call a kernel, read the outputs through the
//! pointer/length getters and release them. The TypeScript bridge lives in
//! `packages/workers/src/wasm-bridge.ts`.
//!
//! Exports: `wasm_alloc`, `wasm_free`, `wasm_build_mesh_packed`, `wasm_build_globe_mesh_packed`,
//! `wasm_mesh_*` getters and `wasm_mesh_release`, `wasm_shade_terrarium`, `wasm_feather_depth`,
//! `wasm_init_spatial_index`, `wasm_spatial_pick`, `wasm_spatial_bounds_ptr`/`_len`,
//! `wasm_bounds_of_path` with `wasm_last_bounds_*`, and `wasm_simplify_path` with
//! `wasm_last_string_ptr`.

use atlas_core::{bounds_of_path, parse_rings, polygons_of, simplify_path, Bbox, SpatialMapIndex};
use atlas_mesh::{build_mesh, postprocess_globe_mesh, BuiltMesh};
use atlas_terrain::shade_terrarium_into;
use std::cell::RefCell;
use std::slice;

const INVALID_GLOBE_MESH: u32 = u32::MAX;

thread_local! {
    static LAST_MESH_POSITIONS: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
    static LAST_MESH_REGIONS: RefCell<Vec<u16>> = const { RefCell::new(Vec::new()) };
    static LAST_MESH_INDICES: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static LAST_MESH_STATS: RefCell<[u32; 3]> = const { RefCell::new([0; 3]) };
    static LAST_STRING_OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static CACHED_SPATIAL_INDEX: RefCell<Option<SpatialMapIndex>> = const { RefCell::new(None) };
    static CACHED_SPATIAL_BOUNDS: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static LAST_BOUNDS: RefCell<Bbox> = const { RefCell::new([0.0, 0.0, 1000.0, 520.0]) };
}

/// Allocate `len` bytes in WASM linear memory for batch transfer from JS/Worker.
#[no_mangle]
pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer previously allocated with `wasm_alloc`.
///
/// # Safety
/// `ptr` and `len` must match a previous `wasm_alloc(len)` call.
#[no_mangle]
pub unsafe extern "C" fn wasm_free(ptr: *mut u8, len: usize) {
    unsafe {
        if !ptr.is_null() && len > 0 {
            drop(Vec::from_raw_parts(ptr, 0, len));
        }
    }
}

/// Build triangulated WebGL buffers from a newline-delimited `<regionIndex>\t<svgPath>` UTF-8 buffer.
///
/// Returns vertex count (`>= 0`). Output buffers remain pinned in WASM linear memory
/// and can be read via `wasm_mesh_positions_ptr`, `wasm_mesh_regions_ptr`,
/// `wasm_mesh_indices_ptr` and their respective length getters.
///
/// # Safety
/// `ptr` must point to `len` valid bytes in WASM linear memory.
#[no_mangle]
pub unsafe extern "C" fn wasm_build_mesh_packed(ptr: *const u8, len: usize) -> u32 {
    unsafe {
        if ptr.is_null() || len == 0 {
            return 0;
        }
        // Drop the previous mesh before building the next one, so two meshes never coexist in linear memory.
        wasm_mesh_release();
        let bytes = slice::from_raw_parts(ptr, len);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => return 0,
        };

        store_mesh(build_mesh(parse_mesh_pairs(text))).unwrap_or(0)
    }
}

/// Build, globe-refine, and boundary-align a packed mesh in one WASM call.
///
/// `axis_ptr..axis_ptr + axis_len` contains a u32 little-endian horizontal count,
/// followed by that many sorted unique horizontal coordinates, then the remaining
/// sorted unique vertical coordinates. The returned mesh uses the same output getters
/// and release function as `wasm_build_mesh_packed`. Returns `u32::MAX` for invalid
/// input or output lengths; otherwise returns the vertex count (including zero).
///
/// # Safety
/// Both pointers must point to their declared valid WASM linear-memory byte ranges.
#[no_mangle]
pub unsafe extern "C" fn wasm_build_globe_mesh_packed(
    shapes_ptr: *const u8,
    shapes_len: usize,
    axis_ptr: *const u8,
    axis_len: usize,
) -> u32 {
    unsafe {
        // Prevent a failed call from leaving an older mesh visible through the output getters.
        wasm_mesh_release();
        if shapes_ptr.is_null() || shapes_len == 0 {
            return INVALID_GLOBE_MESH;
        }

        let shape_bytes = slice::from_raw_parts(shapes_ptr, shapes_len);
        let text = match std::str::from_utf8(shape_bytes) {
            Ok(s) => s,
            Err(_) => return INVALID_GLOBE_MESH,
        };
        let Some((horizontal, vertical)) = parse_axis_lines(axis_ptr, axis_len) else {
            return INVALID_GLOBE_MESH;
        };

        let mesh = build_mesh(parse_mesh_pairs(text));
        store_mesh(postprocess_globe_mesh(mesh, &horizontal, &vertical))
            .unwrap_or(INVALID_GLOBE_MESH)
    }
}

fn parse_mesh_pairs(text: &str) -> Vec<(&str, u16)> {
    let mut pairs: Vec<(&str, u16)> = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some((idx_str, path)) = line.split_once('\t') {
            let region_index = idx_str.parse::<u16>().unwrap_or(idx as u16);
            pairs.push((path, region_index));
        } else {
            pairs.push((line, idx as u16));
        }
    }
    pairs
}

unsafe fn parse_axis_lines(ptr: *const u8, len: usize) -> Option<(Vec<u32>, Vec<u32>)> {
    unsafe {
        if ptr.is_null() || len < 4 || !(len - 4).is_multiple_of(4) {
            return None;
        }
        let bytes = slice::from_raw_parts(ptr, len);
        let horizontal_count = u32::from_le_bytes(bytes[0..4].try_into().ok()?) as usize;
        let value_count = (len - 4) / 4;
        if horizontal_count > value_count {
            return None;
        }

        let mut horizontal = Vec::with_capacity(horizontal_count);
        let mut vertical = Vec::with_capacity(value_count - horizontal_count);
        for (index, bytes) in bytes[4..].as_chunks::<4>().0.iter().enumerate() {
            let value = u32::from_le_bytes(*bytes);
            let target = if index < horizontal_count {
                &mut horizontal
            } else {
                &mut vertical
            };
            if target.last().is_some_and(|previous| *previous >= value) {
                return None;
            }
            target.push(value);
        }
        Some((horizontal, vertical))
    }
}

fn store_mesh(out: BuiltMesh) -> Option<u32> {
    let (Ok(pos_len), Ok(reg_len), Ok(ind_len)) = (
        u32::try_from(out.positions.len()),
        u32::try_from(out.regions.len()),
        u32::try_from(out.indices.len()),
    ) else {
        return None;
    };
    let vertices = out.vertices;
    LAST_MESH_POSITIONS.with(|p| *p.borrow_mut() = out.positions);
    LAST_MESH_REGIONS.with(|r| *r.borrow_mut() = out.regions);
    LAST_MESH_INDICES.with(|i| *i.borrow_mut() = out.indices);
    LAST_MESH_STATS.with(|s| *s.borrow_mut() = [pos_len, reg_len, ind_len]);
    Some(vertices)
}

/// Free the output buffers of the last `wasm_build_mesh_packed` call (after JS has copied them out).
/// Without this the last mesh (tens of megabytes for a detailed world) stays pinned, and the next build allocates beside it,
/// growing linear memory on every run.
#[no_mangle]
pub extern "C" fn wasm_mesh_release() {
    LAST_MESH_POSITIONS.with(|p| *p.borrow_mut() = Vec::new());
    LAST_MESH_REGIONS.with(|r| *r.borrow_mut() = Vec::new());
    LAST_MESH_INDICES.with(|i| *i.borrow_mut() = Vec::new());
    LAST_MESH_STATS.with(|s| *s.borrow_mut() = [0; 3]);
}

#[no_mangle]
pub extern "C" fn wasm_mesh_positions_ptr() -> *const f32 {
    LAST_MESH_POSITIONS.with(|p| p.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wasm_mesh_positions_len() -> u32 {
    LAST_MESH_STATS.with(|s| s.borrow()[0])
}

#[no_mangle]
pub extern "C" fn wasm_mesh_regions_ptr() -> *const u16 {
    LAST_MESH_REGIONS.with(|r| r.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wasm_mesh_regions_len() -> u32 {
    LAST_MESH_STATS.with(|s| s.borrow()[1])
}

#[no_mangle]
pub extern "C" fn wasm_mesh_indices_ptr() -> *const u32 {
    LAST_MESH_INDICES.with(|i| i.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wasm_mesh_indices_len() -> u32 {
    LAST_MESH_STATS.with(|s| s.borrow()[2])
}

/// Shade a Terrarium RGBA buffer directly inside WASM linear memory (`shadeTerrarium(px, W, H, Y0, n)`).
///
/// # Safety
/// `src_ptr` and `dst_ptr` must each point to at least `width * height * 4` valid bytes.
#[no_mangle]
pub unsafe extern "C" fn wasm_shade_terrarium(
    src_ptr: *const u8,
    dst_ptr: *mut u8,
    width: usize,
    height: usize,
    y0: f64,
    n: f64,
) -> u32 {
    unsafe {
        let byte_len = width.saturating_mul(height).saturating_mul(4);
        if src_ptr.is_null() || dst_ptr.is_null() || byte_len == 0 {
            return 0;
        }
        let src = slice::from_raw_parts(src_ptr, byte_len);
        let dst = slice::from_raw_parts_mut(dst_ptr, byte_len);
        shade_terrarium_into(src, width, height, y0, n, dst);
        byte_len as u32
    }
}

/// Build the wrapped map-depth mask from an RGBA land mask.
/// Returns the number of output pixels, or zero for invalid dimensions/buffers.
///
/// # Safety
/// Source and destination pointers must refer to valid WASM linear-memory buffers
/// of at least the declared lengths. Their required ranges must not overlap.
#[no_mangle]
pub unsafe extern "C" fn wasm_feather_depth(
    src_ptr: *const u8,
    src_len: usize,
    width: usize,
    height: usize,
    dst_ptr: *mut u8,
    dst_len: usize,
) -> u32 {
    unsafe {
        let Some(pixel_count) = width.checked_mul(height) else {
            return 0;
        };
        let Some(rgba_len) = pixel_count.checked_mul(4) else {
            return 0;
        };
        if width == 0
            || height == 0
            || pixel_count > u32::MAX as usize
            || src_ptr.is_null()
            || dst_ptr.is_null()
            || src_len < rgba_len
            || dst_len < pixel_count
        {
            return 0;
        }

        let src_start = src_ptr as usize;
        let dst_start = dst_ptr as usize;
        let Some(src_end) = src_start.checked_add(rgba_len) else {
            return 0;
        };
        let Some(dst_end) = dst_start.checked_add(pixel_count) else {
            return 0;
        };
        if src_start < dst_end && dst_start < src_end {
            return 0;
        }

        let rgba = slice::from_raw_parts(src_ptr, rgba_len);
        let out = slice::from_raw_parts_mut(dst_ptr, pixel_count);
        if atlas_core::depth::feather_depth_rgba_into(rgba, width, height, out) {
            pixel_count as u32
        } else {
            0
        }
    }
}

/// Build and cache the 32x32 spatial index for a newline-delimited list of `<id>\t<svgPath>\t<lx>\t<ly>`.
/// Returns the number of indexed regions.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn wasm_init_spatial_index(
    ptr: *const u8,
    len: usize,
    width: f64,
    height: f64,
    top: f64,
) -> u32 {
    unsafe {
        if ptr.is_null() || len == 0 {
            return 0;
        }
        let bytes = slice::from_raw_parts(ptr, len);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => return 0,
        };

        let mut items: Vec<(String, String, f64, f64)> = Vec::new();
        for (idx, line) in text.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let mut parts = line.splitn(4, '\t');
            let id = parts
                .next()
                .map(ToString::to_string)
                .unwrap_or_else(|| idx.to_string());
            let d = parts.next().unwrap_or("").to_string();
            let lx = parts
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let ly = parts
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            items.push((id, d, lx, ly));
        }

        let count = items.len() as u32;
        let index = SpatialMapIndex::build(width, height, top, items);
        let bounds = index.shapes.iter().flat_map(|shape| shape.bbox).collect();
        CACHED_SPATIAL_BOUNDS.with(|slot| *slot.borrow_mut() = bounds);
        CACHED_SPATIAL_INDEX.with(|slot| *slot.borrow_mut() = Some(index));
        count
    }
}

/// Return a pointer to the flattened `[minX, minY, maxX, maxY]` bounds for the cached index.
/// The pointer stays valid until the next call to `wasm_init_spatial_index`.
#[no_mangle]
pub extern "C" fn wasm_spatial_bounds_ptr() -> *const f64 {
    CACHED_SPATIAL_BOUNDS.with(|slot| slot.borrow().as_ptr())
}

/// Return the number of `f64` values available at `wasm_spatial_bounds_ptr`.
#[no_mangle]
pub extern "C" fn wasm_spatial_bounds_len() -> usize {
    CACHED_SPATIAL_BOUNDS.with(|slot| slot.borrow().len())
}

/// Query the cached spatial index at `(wx, wy)` in world coordinates.
/// Returns `u32::MAX` if no region is hit, otherwise the matching shape index (`0..shapes.len()`).
#[no_mangle]
pub extern "C" fn wasm_spatial_pick(wx: f64, wy: f64) -> u32 {
    CACHED_SPATIAL_INDEX.with(|slot| {
        if let Some(ref index) = *slot.borrow() {
            index
                .pick(wx, wy)
                .map(|(idx, _)| idx as u32)
                .unwrap_or(u32::MAX)
        } else {
            u32::MAX
        }
    })
}

/// Compute `bounds_of_path` on a UTF-8 path string and store in `LAST_BOUNDS`.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn wasm_bounds_of_path(ptr: *const u8, len: usize) -> u32 {
    unsafe {
        if ptr.is_null() || len == 0 {
            return 0;
        }
        let bytes = slice::from_raw_parts(ptr, len);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => return 0,
        };
        let b = bounds_of_path(text);
        LAST_BOUNDS.with(|slot| *slot.borrow_mut() = b);
        1
    }
}

#[no_mangle]
pub extern "C" fn wasm_last_bounds_min_x() -> f64 {
    LAST_BOUNDS.with(|b| b.borrow()[0])
}

#[no_mangle]
pub extern "C" fn wasm_last_bounds_min_y() -> f64 {
    LAST_BOUNDS.with(|b| b.borrow()[1])
}

#[no_mangle]
pub extern "C" fn wasm_last_bounds_max_x() -> f64 {
    LAST_BOUNDS.with(|b| b.borrow()[2])
}

#[no_mangle]
pub extern "C" fn wasm_last_bounds_max_y() -> f64 {
    LAST_BOUNDS.with(|b| b.borrow()[3])
}

/// Simplify an SVG path in WASM linear memory and store the resulting UTF-8 bytes in `LAST_STRING_OUTPUT`.
/// Returns the byte length of the simplified string.
///
/// # Safety
/// `ptr` must point to `len` valid UTF-8 bytes.
#[no_mangle]
pub unsafe extern "C" fn wasm_simplify_path(ptr: *const u8, len: usize, tol: f64) -> u32 {
    unsafe {
        if ptr.is_null() || len == 0 {
            return 0;
        }
        let bytes = slice::from_raw_parts(ptr, len);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => return 0,
        };
        let simplified = simplify_path(text, tol);
        let out_bytes = simplified.into_bytes();
        let out_len = out_bytes.len() as u32;
        LAST_STRING_OUTPUT.with(|slot| *slot.borrow_mut() = out_bytes);
        out_len
    }
}

#[no_mangle]
pub extern "C" fn wasm_last_string_ptr() -> *const u8 {
    LAST_STRING_OUTPUT.with(|slot| slot.borrow().as_ptr())
}

/// Number of polygons (outer rings with their holes) in a path, as the mesh builder would see them.
pub fn polygon_count(path: &str) -> usize {
    polygons_of(&parse_rings(path)).len()
}
