// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Server-side raster tiles for Turquastra Atlas.
//!
//! [`MapGeometry`] holds region outlines (the Atlas geometry JSON format); a [`MapSnapshot`] pairs
//! a subset of regions with fill colours and renders 512x512 Web Mercator tiles (plus a two-pixel
//! bleed on each side) at zoom levels 0 to 6: scanline polygon fills, one-pixel borders, wrapping
//! across the antimeridian, and a dependency-free PNG encoder (stored DEFLATE blocks). Optional
//! overlays draw a day/night terminator and a procedural cloud layer. [`TileCache`] is a bounded
//! LRU keyed by a caller-chosen revision string.

#![forbid(unsafe_code)]

use atlas_core::parse_rings;
use serde::Deserialize;
use std::collections::{BTreeSet, HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const TILE_SIZE: u32 = 512;
const TILE_BLEED: u32 = 2;
const TILE_OUTPUT_SIZE: u32 = TILE_SIZE + TILE_BLEED * 2;
const MAX_CACHE_ENTRIES: usize = 256;
const MAX_CACHE_BYTES: usize = 64 * 1024 * 1024;
const SEA: [u8; 4] = [6, 65, 95, 255];
const OPEN_LAND: [u8; 3] = [245, 244, 237];
const BORDER: [u8; 4] = [38, 48, 47, 255];

#[derive(Debug, Clone)]
/// One region to draw: its id in the geometry and an optional `#rrggbb` fill colour.
/// Regions without a colour use the default land colour.
pub struct RegionFill {
    pub id: String,
    pub color: Option<String>,
}

#[derive(Debug)]
pub enum TileError {
    InvalidZoom,
    InvalidCoordinates,
    InvalidPixels,
}

impl std::fmt::Display for TileError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidZoom => formatter.write_str("map tile zoom is outside 0..=6"),
            Self::InvalidCoordinates => formatter.write_str("map tile coordinates are invalid"),
            Self::InvalidPixels => formatter.write_str("map tile pixel buffer is invalid"),
        }
    }
}

impl std::error::Error for TileError {}

#[derive(Debug)]
pub struct MapGeometry {
    version: u32,
    width: f64,
    height: f64,
    top: f64,
    sources: HashMap<String, String>,
    parsed: Mutex<HashMap<String, Arc<ParsedShape>>>,
}

#[derive(Debug)]
struct ParsedShape {
    bounds: [f64; 4],
    rings: Vec<Vec<f64>>,
}

#[derive(Debug)]
struct TileShape {
    id: String,
    geometry: Arc<ParsedShape>,
    color: [u8; 4],
}

#[derive(Debug)]
pub struct MapSnapshot {
    version: u32,
    width: f64,
    top: f64,
    shapes: Vec<TileShape>,
}

#[derive(Debug, Clone, Hash, PartialEq, Eq)]
struct TileKey {
    revision: String,
    z: u8,
    x: u32,
    y: u32,
}

#[derive(Debug, Clone)]
pub struct CachedTile {
    pub bytes: Arc<Vec<u8>>,
    pub etag: String,
    pub media_type: &'static str,
    pub render_ms: u64,
}

pub struct TileImage {
    pub bytes: Vec<u8>,
    pub media_type: &'static str,
    pub render_ms: u64,
}

#[derive(Default)]
pub struct TileCache {
    entries: HashMap<TileKey, CachedTile>,
    order: VecDeque<TileKey>,
    renders: usize,
    bytes: usize,
}

impl TileCache {
    pub fn get_or_render(
        &mut self,
        revision: &str,
        map: &MapSnapshot,
        z: u8,
        x: u32,
        y: u32,
    ) -> Result<CachedTile, TileError> {
        if let Some(tile) = self.get(revision, z, x, y) {
            return Ok(tile);
        }
        let started = Instant::now();
        let bytes = map.render_png(z, x, y)?;
        self.renders += 1;
        let render_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
        let tile = self.insert_with_render_ms(
            revision,
            z,
            x,
            y,
            TileImage {
                bytes,
                media_type: "image/png",
                render_ms,
            },
        );
        Ok(tile)
    }

    pub fn get(&mut self, revision: &str, z: u8, x: u32, y: u32) -> Option<CachedTile> {
        let key = TileKey {
            revision: revision.to_owned(),
            z,
            x,
            y,
        };
        let tile = self.entries.get(&key).cloned()?;
        self.order.retain(|entry| entry != &key);
        self.order.push_back(key);
        Some(tile)
    }

    pub fn insert(
        &mut self,
        revision: &str,
        z: u8,
        x: u32,
        y: u32,
        bytes: Vec<u8>,
        media_type: &'static str,
    ) -> CachedTile {
        self.insert_with_render_ms(
            revision,
            z,
            x,
            y,
            TileImage {
                bytes,
                media_type,
                render_ms: 0,
            },
        )
    }

    pub fn insert_with_render_ms(
        &mut self,
        revision: &str,
        z: u8,
        x: u32,
        y: u32,
        image: TileImage,
    ) -> CachedTile {
        let key = TileKey {
            revision: revision.to_owned(),
            z,
            x,
            y,
        };
        if let Some(previous) = self.entries.remove(&key) {
            self.bytes = self.bytes.saturating_sub(previous.bytes.len());
            self.order.retain(|entry| entry != &key);
        }
        let bytes = Arc::new(image.bytes);
        let etag = format!("\"{revision}-{z}-{x}-{y}\"");
        let tile = CachedTile {
            bytes: bytes.clone(),
            etag,
            media_type: image.media_type,
            render_ms: image.render_ms,
        };
        self.bytes = self.bytes.saturating_add(bytes.len());
        self.entries.insert(key.clone(), tile.clone());
        self.order.push_back(key);
        while self.entries.len() > MAX_CACHE_ENTRIES || self.bytes > MAX_CACHE_BYTES {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(evicted) = self.entries.remove(&oldest) {
                self.bytes = self.bytes.saturating_sub(evicted.bytes.len());
            }
        }
        tile
    }

    pub fn render_count(&self) -> usize {
        self.renders
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }
}

#[derive(Deserialize)]
struct WorldDocument {
    version: u32,
    width: f64,
    height: f64,
    top: f64,
    shapes: Vec<(String, String, f64, f64)>,
}

impl MapGeometry {
    pub fn from_json(json: &str) -> Result<Self, serde_json::Error> {
        let document: WorldDocument = serde_json::from_str(json)?;
        Ok(Self {
            version: document.version,
            width: document.width,
            height: document.height,
            top: document.top,
            sources: document
                .shapes
                .into_iter()
                .map(|(id, path, _, _)| (id, path))
                .collect(),
            parsed: Mutex::new(HashMap::new()),
        })
    }

    pub fn version(&self) -> u32 {
        self.version
    }

    /// Returns every tile touched by the named regions at zoom levels 0 through 6.
    pub fn tiles_for_regions(&self, ids: &[String]) -> Vec<(u8, u32, u32)> {
        let mut parsed = self
            .parsed
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let mut tiles = BTreeSet::new();
        for id in ids {
            let Some(path) = self.sources.get(id) else {
                continue;
            };
            let shape = parsed
                .entry(id.clone())
                .or_insert_with(|| Arc::new(parse_shape(path)));
            if shape.rings.is_empty() {
                continue;
            }
            for z in 0..=6 {
                let count = 1_u32 << z;
                let span = self.width / f64::from(count);
                let bounds = shape.bounds;
                let x0 = (bounds[0] / span).floor().max(0.0) as u32;
                let x1 = (bounds[2] / span).floor().min(f64::from(count - 1)) as u32;
                let y0 = ((bounds[1] + self.top) / span).floor().max(0.0) as u32;
                let y1 = ((bounds[3] + self.top) / span)
                    .floor()
                    .min(f64::from(count - 1)) as u32;
                for y in y0..=y1 {
                    for x in x0..=x1 {
                        tiles.insert((z, x, y));
                    }
                }
            }
        }
        tiles.into_iter().collect()
    }

    pub fn dimensions(&self) -> (f64, f64, f64) {
        (self.width, self.height, self.top)
    }

    /// Builds a render snapshot from the listed regions only; regions not listed are not drawn.
    pub fn snapshot(&self, regions: &[RegionFill]) -> MapSnapshot {
        self.snapshot_with_land(regions, OPEN_LAND)
    }

    pub fn snapshot_with_land(&self, regions: &[RegionFill], land: [u8; 3]) -> MapSnapshot {
        let mut parsed = self
            .parsed
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let mut shapes = Vec::with_capacity(regions.len());
        for region in regions {
            let Some(path) = self.sources.get(&region.id) else {
                continue;
            };
            let geometry = parsed
                .entry(region.id.clone())
                .or_insert_with(|| Arc::new(parse_shape(path)))
                .clone();
            if geometry.rings.is_empty() {
                continue;
            }
            shapes.push(TileShape {
                id: region.id.clone(),
                geometry,
                color: region_fill(region.color.as_deref(), land),
            });
        }
        MapSnapshot {
            version: self.version,
            width: self.width,
            top: self.top,
            shapes,
        }
    }
}

impl MapSnapshot {
    pub fn version(&self) -> u32 {
        self.version
    }

    /// Finds a listed region containing a point in the source map's projected coordinates.
    pub fn hit_region(&self, x: f64, y: f64) -> Option<&str> {
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        self.shapes
            .iter()
            .filter(|shape| {
                let bounds = shape.geometry.bounds;
                x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3]
            })
            .find(|shape| contains_point(&shape.geometry.rings, x, y))
            .map(|shape| shape.geometry_id())
    }

    pub fn tile_coords_for_zoom(&self, z: u8) -> Result<Vec<(u32, u32)>, TileError> {
        if z > 6 {
            return Err(TileError::InvalidZoom);
        }
        let count = 1_u32 << z;
        let span = self.width / f64::from(count);
        let mut tiles = BTreeSet::new();
        for shape in &self.shapes {
            let bounds = shape.geometry.bounds;
            let x0 = (bounds[0] / span).floor().max(0.0) as u32;
            let x1 = (bounds[2] / span).floor().min(f64::from(count - 1)) as u32;
            let y0 = ((bounds[1] + self.top) / span).floor().max(0.0) as u32;
            let y1 = ((bounds[3] + self.top) / span)
                .floor()
                .min(f64::from(count - 1)) as u32;
            for y in y0..=y1 {
                for x in x0..=x1 {
                    tiles.insert((x, y));
                }
            }
        }
        Ok(tiles.into_iter().collect())
    }

    pub fn render_rgba(&self, z: u8, x: u32, y: u32) -> Result<Vec<u8>, TileError> {
        self.render_rgba_with_sea(z, x, y, SEA)
    }

    pub fn render_rgba_with_sea(
        &self,
        z: u8,
        x: u32,
        y: u32,
        sea: [u8; 4],
    ) -> Result<Vec<u8>, TileError> {
        if z > 6 {
            return Err(TileError::InvalidZoom);
        }
        let count = 1_u32 << z;
        if x >= count || y >= count || self.width <= 0.0 || !self.width.is_finite() {
            return Err(TileError::InvalidCoordinates);
        }
        let span = self.width / f64::from(count);
        let scale = f64::from(TILE_SIZE) / span;
        let tile_x = f64::from(x) * span;
        let tile_y = f64::from(y) * span;
        let transform = TileTransform {
            tile_x,
            tile_y,
            top: self.top,
            scale,
        };
        let bleed = span * 2.0 / f64::from(TILE_SIZE);
        let tile_bounds = [
            tile_x - bleed,
            tile_y - bleed,
            tile_x + span + bleed,
            tile_y + span + bleed,
        ];
        let mut rgba = vec![0_u8; (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize];
        for pixel in rgba.as_chunks_mut::<4>().0 {
            pixel.copy_from_slice(&sea);
        }
        let mut visible: Vec<(&TileShape, f64)> = Vec::new();
        for shape in &self.shapes {
            let bounds = shape.geometry.bounds;
            if bounds[3] + self.top < tile_bounds[1] || bounds[1] + self.top > tile_bounds[3] {
                continue;
            }
            let mut offsets = vec![0.0];
            if x == 0 {
                offsets.push(-self.width);
            }
            if x + 1 == count {
                offsets.push(self.width);
            }
            for offset_x in offsets {
                if bounds[2] + offset_x >= tile_bounds[0] && bounds[0] + offset_x <= tile_bounds[2]
                {
                    visible.push((shape, offset_x));
                }
            }
        }
        for (shape, offset_x) in &visible {
            fill_shape(
                &mut rgba,
                &shape.geometry.rings,
                shape.color,
                transform,
                *offset_x,
            );
        }
        for (shape, offset_x) in visible {
            stroke_shape(&mut rgba, &shape.geometry.rings, transform, offset_x);
        }
        Ok(rgba)
    }

    pub fn render_png(&self, z: u8, x: u32, y: u32) -> Result<Vec<u8>, TileError> {
        encode_png(&self.render_rgba(z, x, y)?)
    }

    pub fn render_png_with_sea(
        &self,
        z: u8,
        x: u32,
        y: u32,
        sea: [u8; 4],
    ) -> Result<Vec<u8>, TileError> {
        encode_png(&self.render_rgba_with_sea(z, x, y, sea)?)
    }

    pub fn render_night_rgba(
        &self,
        z: u8,
        x: u32,
        y: u32,
        unix_seconds: u64,
    ) -> Result<Vec<u8>, TileError> {
        let (span, tile_x, tile_y) = self.tile_extent(z, x, y)?;
        let (sun_x, sun_y, sun_z) = solar_direction(unix_seconds);
        let mut rgba = vec![0_u8; (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize];
        for py in 0..TILE_OUTPUT_SIZE {
            let world_y = tile_y
                + (f64::from(py) + 0.5 - f64::from(TILE_BLEED)) * span / f64::from(TILE_SIZE);
            let mercator = 1.0 - 2.0 * world_y / self.width;
            let latitude =
                2.0 * (std::f64::consts::PI * mercator).exp().atan() - std::f64::consts::FRAC_PI_2;
            let (sin_latitude, cos_latitude) = latitude.sin_cos();
            for px in 0..TILE_OUTPUT_SIZE {
                let world_x = tile_x
                    + (f64::from(px) + 0.5 - f64::from(TILE_BLEED)) * span / f64::from(TILE_SIZE);
                let longitude = (world_x / self.width - 0.5) * std::f64::consts::TAU;
                let (sin_longitude, cos_longitude) = longitude.sin_cos();
                let dot = cos_latitude * cos_longitude * sun_x
                    + cos_latitude * sin_longitude * sun_y
                    + sin_latitude * sun_z;
                let day = smoothstep(-0.24, 0.18, dot);
                let alpha = ((1.0 - day) * 0.48 * 255.0).round() as u8;
                let offset = ((py * TILE_OUTPUT_SIZE + px) * 4) as usize;
                rgba[offset..offset + 4].copy_from_slice(&[9, 18, 38, alpha]);
            }
        }
        Ok(rgba)
    }

    pub fn render_night_png(
        &self,
        z: u8,
        x: u32,
        y: u32,
        unix_seconds: u64,
    ) -> Result<Vec<u8>, TileError> {
        encode_png_alpha(&self.render_night_rgba(z, x, y, unix_seconds)?)
    }

    pub fn render_clouds_rgba(
        &self,
        z: u8,
        x: u32,
        y: u32,
        frame: u8,
    ) -> Result<Vec<u8>, TileError> {
        let (span, tile_x, tile_y) = self.tile_extent(z, x, y)?;
        let frame = i64::from(frame % 4);
        let land_mask = self.render_rgba_with_sea(z, x, y, [0, 0, 0, 0])?;
        let mut rgba = vec![0_u8; (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize];
        for py in 0..TILE_OUTPUT_SIZE {
            let world_y = tile_y
                + (f64::from(py) + 0.5 - f64::from(TILE_BLEED)) * span / f64::from(TILE_SIZE);
            let v = world_y / self.width;
            for px in 0..TILE_OUTPUT_SIZE {
                let world_x = tile_x
                    + (f64::from(px) + 0.5 - f64::from(TILE_BLEED)) * span / f64::from(TILE_SIZE);
                let density = cloud_density(world_x / self.width, v, frame);
                let offset = ((py * TILE_OUTPUT_SIZE + px) * 4) as usize;
                let land_alpha = f64::from(land_mask[offset + 3]) / 255.0;
                let alpha = (density * 92.0 * land_alpha).round().clamp(0.0, 92.0) as u8;
                rgba[offset..offset + 4].copy_from_slice(&[216, 229, 238, alpha]);
            }
        }
        Ok(rgba)
    }

    pub fn render_clouds_png(
        &self,
        z: u8,
        x: u32,
        y: u32,
        frame: u8,
    ) -> Result<Vec<u8>, TileError> {
        encode_png_alpha(&self.render_clouds_rgba(z, x, y, frame)?)
    }

    fn tile_extent(&self, z: u8, x: u32, y: u32) -> Result<(f64, f64, f64), TileError> {
        if z > 6 {
            return Err(TileError::InvalidZoom);
        }
        let count = 1_u32 << z;
        if x >= count || y >= count || self.width <= 0.0 || !self.width.is_finite() {
            return Err(TileError::InvalidCoordinates);
        }
        let span = self.width / f64::from(count);
        Ok((span, f64::from(x) * span, f64::from(y) * span))
    }
}

fn smoothstep(edge0: f64, edge1: f64, value: f64) -> f64 {
    let t = ((value - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn solar_direction(unix_seconds: u64) -> (f64, f64, f64) {
    let days = unix_seconds as f64 / 86_400.0 - 10_957.5;
    let radians = std::f64::consts::PI / 180.0;
    let mean_anomaly = (357.529 + 0.985_600_28 * days) * radians;
    let mean_longitude = 280.459 + 0.985_647_36 * days;
    let longitude =
        (mean_longitude + 1.915 * mean_anomaly.sin() + 0.02 * (2.0 * mean_anomaly).sin()) * radians;
    let obliquity = (23.439 - 0.000_000_36 * days) * radians;
    let right_ascension = (obliquity.cos() * longitude.sin()).atan2(longitude.cos());
    let declination = (obliquity.sin() * longitude.sin()).asin();
    let sidereal_hours = (18.697_374_558 + 24.065_709_824_419_08 * days).rem_euclid(24.0);
    let sun_longitude = right_ascension - sidereal_hours * 15.0 * radians;
    (
        declination.cos() * sun_longitude.cos(),
        declination.cos() * sun_longitude.sin(),
        declination.sin(),
    )
}

fn cloud_density(u: f64, v: f64, frame: i64) -> f64 {
    let drift = frame as f64;
    let x = u * 16.0 + drift * 0.1;
    let y = v * 8.0 + drift * 0.042;
    let warp_x = value_noise(x * 0.5 + 17.0, y * 0.5 + 9.0, 8, frame);
    let warp_y = value_noise(x * 0.5 + 5.0, y * 0.5 + 27.0, 8, frame);
    let qx = x + (warp_x - 0.5) * 2.3;
    let qy = y + (warp_y - 0.5) * 2.3;
    let shape = value_noise(qx, qy, 16, frame) * 0.72
        + value_noise(qx * 2.0 + 11.7, qy * 2.0 + 11.7, 32, frame) * 0.21
        + value_noise(qx * 4.0 + 37.1, qy * 4.0 + 37.1, 64, frame) * 0.07;
    smoothstep(0.48, 0.68, shape)
}

fn value_noise(x: f64, y: f64, period_x: i64, frame: i64) -> f64 {
    let x0 = x.floor() as i64;
    let y0 = y.floor() as i64;
    let fx = x - x.floor();
    let fy = y - y.floor();
    let sx = fx * fx * (3.0 - 2.0 * fx);
    let sy = fy * fy * (3.0 - 2.0 * fy);
    let x0 = x0.rem_euclid(period_x);
    let x1 = (x0 + 1).rem_euclid(period_x);
    let a = cloud_hash(x0, y0, frame);
    let b = cloud_hash(x1, y0, frame);
    let c = cloud_hash(x0, y0 + 1, frame);
    let d = cloud_hash(x1, y0 + 1, frame);
    let top = a + (b - a) * sx;
    let bottom = c + (d - c) * sx;
    top + (bottom - top) * sy
}

fn cloud_hash(x: i64, y: i64, frame: i64) -> f64 {
    let mut value = (x as u64)
        .wrapping_mul(0x9e37_79b9_7f4a_7c15)
        .wrapping_add((y as u64).wrapping_mul(0xbf58_476d_1ce4_e5b9))
        .wrapping_add((frame as u64).wrapping_mul(0x94d0_49bb_1331_11eb));
    value = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    value = (value ^ (value >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    ((value ^ (value >> 31)) & 0x00ff_ffff) as f64 / 0x00ff_ffff as f64
}

impl TileShape {
    fn geometry_id(&self) -> &str {
        // The parsed shape is shared by id in the geometry cache; the id is kept on the tile
        // shape so point hits return the caller's region id.
        &self.id
    }
}

fn parse_shape(path: &str) -> ParsedShape {
    let rings = parse_rings(path);
    let mut bounds = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for point in rings.iter().flat_map(|ring| ring.as_chunks::<2>().0) {
        bounds[0] = bounds[0].min(point[0]);
        bounds[1] = bounds[1].min(point[1]);
        bounds[2] = bounds[2].max(point[0]);
        bounds[3] = bounds[3].max(point[1]);
    }
    ParsedShape { bounds, rings }
}

fn contains_point(rings: &[Vec<f64>], x: f64, y: f64) -> bool {
    let mut inside = false;
    for ring in rings {
        if ring.len() < 6 {
            continue;
        }
        let mut previous = ring.len() - 2;
        for next in (0..ring.len()).step_by(2) {
            let (x0, y0, x1, y1) = (
                ring[previous],
                ring[previous + 1],
                ring[next],
                ring[next + 1],
            );
            let cross = (x - x0) * (y1 - y0) - (y - y0) * (x1 - x0);
            if cross.abs() <= 1e-8
                && x >= x0.min(x1) - 1e-8
                && x <= x0.max(x1) + 1e-8
                && y >= y0.min(y1) - 1e-8
                && y <= y0.max(y1) + 1e-8
            {
                return true;
            }
            if (y0 > y) != (y1 > y) && x < (x1 - x0) * (y - y0) / (y1 - y0) + x0 {
                inside = !inside;
            }
            previous = next;
        }
    }
    inside
}

fn region_fill(color: Option<&str>, _land: [u8; 3]) -> [u8; 4] {
    let Some(color) = color.and_then(parse_hex) else {
        return [OPEN_LAND[0], OPEN_LAND[1], OPEN_LAND[2], 255];
    };
    [color[0], color[1], color[2], 255]
}

fn parse_hex(value: &str) -> Option<[u8; 3]> {
    let digits = value.strip_prefix('#')?;
    if digits.len() != 6 || !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    Some([
        u8::from_str_radix(&digits[0..2], 16).ok()?,
        u8::from_str_radix(&digits[2..4], 16).ok()?,
        u8::from_str_radix(&digits[4..6], 16).ok()?,
    ])
}

#[derive(Clone, Copy)]
struct TileTransform {
    tile_x: f64,
    tile_y: f64,
    top: f64,
    scale: f64,
}

impl TileTransform {
    fn project(self, x: f64, y: f64, offset_x: f64) -> (f64, f64) {
        (
            f64::from(TILE_BLEED) + (x + offset_x - self.tile_x) * self.scale,
            f64::from(TILE_BLEED) + (y + self.top - self.tile_y) * self.scale,
        )
    }
}

fn fill_shape(
    pixels: &mut [u8],
    rings: &[Vec<f64>],
    color: [u8; 4],
    transform: TileTransform,
    offset_x: f64,
) {
    let mut crossings: Vec<Vec<f64>> = std::iter::repeat_with(Vec::new)
        .take(TILE_OUTPUT_SIZE as usize)
        .collect();
    for ring in rings {
        if ring.len() < 6 {
            continue;
        }
        for i in (0..ring.len()).step_by(2) {
            let next = if i + 2 < ring.len() { i + 2 } else { 0 };
            let (x0, y0) = transform.project(ring[i], ring[i + 1], offset_x);
            let (x1, y1) = transform.project(ring[next], ring[next + 1], offset_x);
            if y0 == y1 {
                continue;
            }
            let first = ((y0.min(y1) - 0.5).ceil() as i32).clamp(0, TILE_OUTPUT_SIZE as i32);
            let end = ((y0.max(y1) - 0.5).ceil() as i32).clamp(0, TILE_OUTPUT_SIZE as i32);
            for py in first..end {
                let scan_y = f64::from(py) + 0.5;
                crossings[py as usize].push(x0 + (scan_y - y0) * (x1 - x0) / (y1 - y0));
            }
        }
    }
    for (py, mut crossings) in crossings.into_iter().enumerate() {
        crossings.sort_by(|a, b| a.total_cmp(b));
        for pair in crossings.as_chunks::<2>().0 {
            let start = (pair[0] - 0.5).ceil() as i32;
            let end = (pair[1] - 0.5).ceil() as i32;
            let start = start.clamp(0, TILE_OUTPUT_SIZE as i32);
            let end = end.clamp(0, TILE_OUTPUT_SIZE as i32);
            for px in start..end {
                set_pixel(pixels, px as u32, py as u32, color);
            }
        }
    }
}

fn stroke_shape(pixels: &mut [u8], rings: &[Vec<f64>], transform: TileTransform, offset_x: f64) {
    for ring in rings {
        if ring.len() < 6 {
            continue;
        }
        let mut previous = ring.len() - 2;
        for next in (0..ring.len()).step_by(2) {
            let (x0, y0) = transform.project(ring[previous], ring[previous + 1], offset_x);
            let (x1, y1) = transform.project(ring[next], ring[next + 1], offset_x);
            draw_line(pixels, x0, y0, x1, y1);
            previous = next;
        }
    }
}

fn draw_line(pixels: &mut [u8], mut x0: f64, mut y0: f64, mut x1: f64, mut y1: f64) {
    if !clip_line(&mut x0, &mut y0, &mut x1, &mut y1) {
        return;
    }
    let (mut x, mut y) = (x0.round() as i32, y0.round() as i32);
    let (end_x, end_y) = (x1.round() as i32, y1.round() as i32);
    let (dx, sx) = ((end_x - x).abs(), if x < end_x { 1 } else { -1 });
    let (dy, sy) = (-(end_y - y).abs(), if y < end_y { 1 } else { -1 });
    let mut error = dx + dy;
    loop {
        if x >= 0 && y >= 0 && x < TILE_OUTPUT_SIZE as i32 && y < TILE_OUTPUT_SIZE as i32 {
            set_pixel(pixels, x as u32, y as u32, BORDER);
        }
        if x == end_x && y == end_y {
            break;
        }
        let twice_error = 2 * error;
        if twice_error >= dy {
            error += dy;
            x += sx;
        }
        if twice_error <= dx {
            error += dx;
            y += sy;
        }
    }
}

fn clip_line(x0: &mut f64, y0: &mut f64, x1: &mut f64, y1: &mut f64) -> bool {
    let (dx, dy) = (*x1 - *x0, *y1 - *y0);
    let p = [-dx, dx, -dy, dy];
    let q = [
        *x0 + 1.0,
        TILE_OUTPUT_SIZE as f64 + 1.0 - *x0,
        *y0 + 1.0,
        TILE_OUTPUT_SIZE as f64 + 1.0 - *y0,
    ];
    let (mut low, mut high): (f64, f64) = (0.0, 1.0);
    for i in 0..4 {
        if p[i] == 0.0 {
            if q[i] < 0.0 {
                return false;
            }
        } else {
            let ratio = q[i] / p[i];
            if p[i] < 0.0 {
                low = low.max(ratio);
            } else {
                high = high.min(ratio);
            }
            if low > high {
                return false;
            }
        }
    }
    let (old_x, old_y) = (*x0, *y0);
    (*x0, *y0) = (old_x + low * dx, old_y + low * dy);
    (*x1, *y1) = (old_x + high * dx, old_y + high * dy);
    true
}

fn set_pixel(pixels: &mut [u8], x: u32, y: u32, color: [u8; 4]) {
    let offset = ((y * TILE_OUTPUT_SIZE + x) * 4) as usize;
    pixels[offset..offset + 4].copy_from_slice(&color);
}

fn raster_size(rgba: &[u8]) -> Result<u32, TileError> {
    match rgba.len() {
        value if value == (TILE_SIZE * TILE_SIZE * 4) as usize => Ok(TILE_SIZE),
        value if value == (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize => {
            Ok(TILE_OUTPUT_SIZE)
        }
        _ => Err(TileError::InvalidPixels),
    }
}

pub fn encode_png(rgba: &[u8]) -> Result<Vec<u8>, TileError> {
    let size = raster_size(rgba)?;
    let mut palette = Vec::<[u8; 3]>::new();
    let mut indices = HashMap::<[u8; 3], u8>::new();
    let mut pixels = Vec::with_capacity((size * size) as usize);
    let mut indexed = true;
    for pixel in rgba.as_chunks::<4>().0 {
        let rgb = [pixel[0], pixel[1], pixel[2]];
        if let Some(index) = indices.get(&rgb) {
            pixels.push(*index);
        } else if palette.len() < 256 {
            let index = palette.len() as u8;
            palette.push(rgb);
            indices.insert(rgb, index);
            pixels.push(index);
        } else {
            indexed = false;
            break;
        }
    }
    let bit_depth = if palette.len() <= 16 { 4 } else { 8 };
    let color_type = if indexed { 3 } else { 2 };
    let row_bytes = match (indexed, bit_depth) {
        (true, 4) => (size / 2) as usize,
        (true, _) => size as usize,
        (false, _) => size as usize * 3,
    };
    let mut scanlines = Vec::with_capacity((row_bytes + 1) * size as usize);
    for y in 0..size as usize {
        scanlines.push(0);
        let start = y * size as usize;
        if indexed && bit_depth == 4 {
            for pair in pixels[start..start + size as usize].as_chunks::<2>().0 {
                scanlines.push((pair[0] << 4) | pair[1]);
            }
        } else if indexed {
            scanlines.extend_from_slice(&pixels[start..start + size as usize]);
        } else {
            for pixel in rgba[start * 4..(start + size as usize) * 4]
                .as_chunks::<4>()
                .0
            {
                scanlines.extend_from_slice(&pixel[..3]);
            }
        }
    }
    let compressed = zlib_store(&scanlines);
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&size.to_be_bytes());
    ihdr.extend_from_slice(&size.to_be_bytes());
    ihdr.extend_from_slice(&[bit_depth, color_type, 0, 0, 0]);
    append_chunk(&mut png, *b"IHDR", &ihdr);
    if indexed {
        let mut plte = Vec::with_capacity(palette.len() * 3);
        for color in palette {
            plte.extend_from_slice(&color);
        }
        append_chunk(&mut png, *b"PLTE", &plte);
    }
    append_chunk(&mut png, *b"IDAT", &compressed);
    append_chunk(&mut png, *b"IEND", &[]);
    Ok(png)
}

/// Encodes WebGL's bottom-up pixel rows as a PNG, retaining overlay alpha when requested.
pub fn encode_png_from_bottom_up_rgba(
    rgba: &[u8],
    preserve_alpha: bool,
) -> Result<Vec<u8>, TileError> {
    let size = raster_size(rgba)?;
    let expected = (size * size * 4) as usize;
    let row_bytes = size as usize * 4;
    let mut top_down = vec![0; expected];
    for y in 0..size as usize {
        let source = (size as usize - 1 - y) * row_bytes;
        let target = y * row_bytes;
        top_down[target..target + row_bytes].copy_from_slice(&rgba[source..source + row_bytes]);
    }
    if preserve_alpha {
        encode_png_alpha(&top_down)
    } else {
        encode_png(&top_down)
    }
}

fn encode_png_alpha(rgba: &[u8]) -> Result<Vec<u8>, TileError> {
    let size = raster_size(rgba)?;
    let mut palette = Vec::<[u8; 4]>::new();
    let mut indices = HashMap::<[u8; 4], u8>::new();
    let mut pixels = Vec::with_capacity((size * size) as usize);
    let mut indexed = true;
    for pixel in rgba.as_chunks::<4>().0 {
        if let Some(index) = indices.get(pixel) {
            pixels.push(*index);
        } else if palette.len() < 256 {
            let index = palette.len() as u8;
            let color = *pixel;
            palette.push(color);
            indices.insert(color, index);
            pixels.push(index);
        } else {
            indexed = false;
            break;
        }
    }
    let mut scanlines = Vec::with_capacity((size as usize * 4 + 1) * size as usize);
    for y in 0..size as usize {
        scanlines.push(0);
        if indexed {
            let start = y * size as usize;
            scanlines.extend_from_slice(&pixels[start..start + size as usize]);
        } else {
            let start = y * size as usize * 4;
            scanlines.extend_from_slice(&rgba[start..start + size as usize * 4]);
        }
    }
    let compressed = zlib_store(&scanlines);
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&size.to_be_bytes());
    ihdr.extend_from_slice(&size.to_be_bytes());
    ihdr.extend_from_slice(&[8, if indexed { 3 } else { 6 }, 0, 0, 0]);
    append_chunk(&mut png, *b"IHDR", &ihdr);
    if indexed {
        let mut plte = Vec::with_capacity(palette.len() * 3);
        let mut alpha = Vec::with_capacity(palette.len());
        for color in palette {
            plte.extend_from_slice(&color[..3]);
            alpha.push(color[3]);
        }
        append_chunk(&mut png, *b"PLTE", &plte);
        if alpha.iter().any(|value| *value != 255) {
            while alpha.last() == Some(&255) {
                alpha.pop();
            }
            append_chunk(&mut png, *b"tRNS", &alpha);
        }
    }
    append_chunk(&mut png, *b"IDAT", &compressed);
    append_chunk(&mut png, *b"IEND", &[]);
    Ok(png)
}

fn zlib_store(data: &[u8]) -> Vec<u8> {
    let mut output = vec![0x78, 0x01];
    let chunks: Vec<&[u8]> = data.chunks(u16::MAX as usize).collect();
    for (index, chunk) in chunks.iter().enumerate() {
        output.push(u8::from(index + 1 == chunks.len()));
        let len = chunk.len() as u16;
        output.extend_from_slice(&len.to_le_bytes());
        output.extend_from_slice(&(!len).to_le_bytes());
        output.extend_from_slice(chunk);
    }
    output.extend_from_slice(&adler32(data).to_be_bytes());
    output
}

fn append_chunk(output: &mut Vec<u8>, kind: [u8; 4], data: &[u8]) {
    output.extend_from_slice(&(data.len() as u32).to_be_bytes());
    output.extend_from_slice(&kind);
    output.extend_from_slice(data);
    output.extend_from_slice(&crc32(&[&kind, data]).to_be_bytes());
}

fn crc32(parts: &[&[u8]]) -> u32 {
    let mut crc = 0xffff_ffff_u32;
    for byte in parts.iter().flat_map(|part| part.iter().copied()) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xedb8_8320 & (0_u32.wrapping_sub(crc & 1)));
        }
    }
    !crc
}

fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1_u32, 0_u32);
    for byte in data {
        a = (a + u32::from(*byte)) % 65_521;
        b = (b + a) % 65_521;
    }
    (b << 16) | a
}

#[cfg(test)]
mod tests {
    use super::{
        cloud_density, encode_png, encode_png_from_bottom_up_rgba, MapGeometry, RegionFill,
        TileCache, TILE_BLEED, TILE_OUTPUT_SIZE, TILE_SIZE,
    };

    const FIXTURE: &str = r#"{"version":1,"width":8192,"height":8192,"top":0,"shapes":[["square","M 1024 1024 l 2048 0 0 2048 -2048 0 z",0,0]]}"#;
    const CLOUD_FIXTURE: &str = r#"{"version":1,"width":8192,"height":8192,"top":0,"shapes":[["land","M 0 0 L 6144 0 L 6144 6144 L 0 6144 Z",0,0]]}"#;
    const WRAP_FIXTURE: &str = r#"{"version":1,"width":8192,"height":8192,"top":0,"shapes":[["east-edge","M 8184 1024 l 16 0 0 1024 -16 0 z",0,0],["west-edge","M -8 3072 l 16 0 0 1024 -16 0 z",0,0]]}"#;

    #[test]
    fn paints_open_region_fill_and_dark_boundary_pixels() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[RegionFill {
            id: "square".to_owned(),
            color: Some("#ff0000".to_owned()),
        }]);
        let rgba = snapshot.render_rgba(0, 0, 0).unwrap();
        let pixel = |x: u32, y: u32| {
            let offset = ((y * TILE_OUTPUT_SIZE + x) * 4) as usize;
            &rgba[offset..offset + 4]
        };
        assert!(
            pixel(100, 100)[0] > 220,
            "inside uses the region's red colour"
        );
        assert!(pixel(100, 100)[1] < 40);
        assert_eq!(
            pixel(20, 20),
            [6, 65, 95, 255],
            "sea uses the default dark sea colour"
        );
        assert!(
            (60..=68).any(|x| pixel(x, 128)[0] < 70),
            "the region edge is dark"
        );
    }

    #[test]
    fn region_fill_preserves_the_exact_colour() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let rgba = map
            .snapshot_with_land(
                &[RegionFill {
                    id: "square".to_owned(),
                    color: Some("#ff0000".to_owned()),
                }],
                [0, 255, 0],
            )
            .render_rgba(0, 0, 0)
            .unwrap();
        let offset = ((100 * TILE_OUTPUT_SIZE + 100) * 4) as usize;
        assert_eq!(&rgba[offset..offset + 4], &[255, 0, 0, 255]);
    }

    #[test]
    fn coloured_and_uncoloured_regions_use_their_fills() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let offset = |x: u32, y: u32| ((y * TILE_OUTPUT_SIZE + x) * 4) as usize;
        let owned = map
            .snapshot_with_land(
                &[RegionFill {
                    id: "square".to_owned(),
                    color: Some("#ff0000".to_owned()),
                }],
                [54, 61, 58],
            )
            .render_rgba(0, 0, 0)
            .unwrap();
        let unowned = map
            .snapshot(&[RegionFill {
                id: "square".to_owned(),
                color: None,
            }])
            .render_rgba(0, 0, 0)
            .unwrap();
        assert_eq!(
            &owned[offset(100, 100)..offset(100, 100) + 4],
            &[255, 0, 0, 255]
        );
        assert_eq!(
            &unowned[offset(100, 100)..offset(100, 100) + 4],
            &[245, 244, 237, 255]
        );
    }

    #[test]
    fn overlay_layers_render_transparent_night_and_moving_cloud_pngs() {
        let map = MapGeometry::from_json(CLOUD_FIXTURE).unwrap();
        let snapshot = map.snapshot(&[RegionFill {
            id: "land".to_owned(),
            color: None,
        }]);
        let night = snapshot.render_night_rgba(0, 0, 0, 1_767_000_000).unwrap();
        assert_eq!(
            night.len(),
            (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize
        );
        assert!(night.as_chunks::<4>().0.iter().any(|pixel| pixel[3] > 0));
        assert!(night.as_chunks::<4>().0.iter().any(|pixel| pixel[3] == 0));

        let weather_a = snapshot.render_clouds_rgba(0, 0, 0, 0).unwrap();
        let weather_b = snapshot.render_clouds_rgba(0, 0, 0, 2).unwrap();
        assert_eq!(
            weather_a.len(),
            (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize
        );
        let weather_weight = |rgba: &[u8]| {
            rgba.as_chunks::<4>()
                .0
                .iter()
                .enumerate()
                .map(|(index, pixel)| (index as u64 + 1) * u64::from(pixel[3]))
                .sum::<u64>()
        };
        assert_ne!(
            weather_weight(&weather_a),
            weather_weight(&weather_b),
            "clouds drift between cached server frames"
        );
        assert!(weather_a
            .as_chunks::<4>()
            .0
            .iter()
            .any(|pixel| pixel[3] > 0));
        let transparent_sea = snapshot
            .render_rgba_with_sea(0, 0, 0, [0, 0, 0, 0])
            .unwrap();
        let sea_clouds = weather_a
            .as_chunks::<4>()
            .0
            .iter()
            .zip(transparent_sea.as_chunks::<4>().0)
            .filter(|(weather, land)| land[3] == 0 && weather[3] > 0)
            .count();
        assert_eq!(sea_clouds, 0, "clouds must stay off the sea");
    }

    #[test]
    fn cloud_noise_repeats_at_the_horizontal_world_wrap() {
        let left = cloud_density(0.0, 0.42, 2);
        let right = cloud_density(1.0, 0.42, 2);
        assert!(
            (left - right).abs() < 1e-12,
            "the first and last world columns must produce the same cloud value"
        );
    }

    #[test]
    fn unlisted_regions_are_not_drawn_into_the_snapshot() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let rgba = map.snapshot(&[]).render_rgba(0, 0, 0).unwrap();
        let offset = ((64 * TILE_OUTPUT_SIZE + 64) * 4) as usize;
        assert_eq!(&rgba[offset..offset + 4], &[6, 65, 95, 255]);
    }

    #[test]
    fn emits_a_png_with_consistent_chunk_crc() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let rgba = map
            .snapshot(&[RegionFill {
                id: "square".to_owned(),
                color: None,
            }])
            .render_rgba(0, 0, 0)
            .unwrap();
        let png = encode_png(&rgba).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        let mut cursor = 8;
        while cursor < png.len() {
            let size = u32::from_be_bytes(png[cursor..cursor + 4].try_into().unwrap()) as usize;
            let kind = &png[cursor + 4..cursor + 8];
            let data = &png[cursor + 8..cursor + 8 + size];
            let crc = u32::from_be_bytes(
                png[cursor + 8 + size..cursor + 12 + size]
                    .try_into()
                    .unwrap(),
            );
            assert_eq!(crc, super::crc32(&[kind, data]));
            cursor += 12 + size;
        }
        assert_eq!(cursor, png.len());
    }

    #[test]
    fn encodes_bottom_up_webgl_pixels_as_top_down_png_with_alpha() {
        let row_bytes = TILE_SIZE as usize * 4;
        let mut pixels = vec![0_u8; row_bytes * TILE_SIZE as usize];
        for pixel in pixels.as_chunks_mut::<4>().0 {
            *pixel = [12, 24, 36, 255];
        }
        pixels[..row_bytes].fill(0);
        for pixel in pixels[..row_bytes].as_chunks_mut::<4>().0 {
            *pixel = [255, 0, 0, 255];
        }
        let top = (TILE_SIZE as usize - 1) * row_bytes;
        for pixel in pixels[top..top + row_bytes].as_chunks_mut::<4>().0 {
            *pixel = [0, 0, 255, 128];
        }
        let varied = row_bytes;
        for (x, pixel) in pixels[varied..varied + row_bytes]
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .enumerate()
        {
            *pixel = [x as u8, (x * 7) as u8, (x * 13) as u8, 200];
        }
        let png = encode_png_from_bottom_up_rgba(&pixels, true).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(png[24], 8);
        assert_eq!(png[25], 6, "many transparent colors use RGBA mode");

        let raw = inflate_store_idat(&png);
        assert_eq!(
            raw[0], 0,
            "PNG uses the supported no-filter scanline format"
        );
        assert_eq!(
            &raw[1..5],
            &[0, 0, 255, 128],
            "top row comes from the WebGL top edge"
        );
        let last = (row_bytes + 1) * (TILE_SIZE as usize - 1);
        assert_eq!(&raw[last + 1..last + 5], &[255, 0, 0, 255]);
    }

    #[test]
    fn transparent_overlay_palette_writes_png_transparency_chunk() {
        let mut pixels = vec![0_u8; (TILE_SIZE * TILE_SIZE * 4) as usize];
        for pixel in pixels.as_chunks_mut::<4>().0 {
            *pixel = [90, 140, 180, 0];
        }
        let png = encode_png_from_bottom_up_rgba(&pixels, true).unwrap();
        assert_eq!(png[25], 3, "small overlays use indexed color");
        assert!(png.windows(4).any(|chunk| chunk == b"tRNS"));
    }

    #[test]
    fn night_and_cloud_overlay_pngs_keep_their_alpha_channel() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[]);
        for png in [
            snapshot.render_night_png(0, 0, 0, 1_798_000_000).unwrap(),
            snapshot.render_clouds_png(0, 0, 0, 1).unwrap(),
        ] {
            assert!(
                png[25] == 6 || png.windows(4).any(|chunk| chunk == b"tRNS"),
                "the PNG overlay must retain transparency"
            );
        }
    }

    fn inflate_store_idat(png: &[u8]) -> Vec<u8> {
        let mut cursor = 8;
        let mut zlib = Vec::new();
        while cursor < png.len() {
            let size = u32::from_be_bytes(png[cursor..cursor + 4].try_into().unwrap()) as usize;
            let kind = &png[cursor + 4..cursor + 8];
            if kind == b"IDAT" {
                zlib.extend_from_slice(&png[cursor + 8..cursor + 8 + size]);
            }
            cursor += 12 + size;
        }
        let mut cursor = 2;
        let mut output = Vec::new();
        loop {
            let header = zlib[cursor];
            cursor += 1;
            assert_eq!(
                header & 0b110,
                0,
                "test PNG uses uncompressed DEFLATE blocks"
            );
            let length = u16::from_le_bytes([zlib[cursor], zlib[cursor + 1]]) as usize;
            cursor += 4;
            output.extend_from_slice(&zlib[cursor..cursor + length]);
            cursor += length;
            if header & 1 == 1 {
                break;
            }
        }
        output
    }

    #[test]
    fn rejects_tiles_outside_zoom_bounds() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[]);
        assert!(snapshot.render_rgba(7, 0, 0).is_err());
        assert!(snapshot.render_rgba(2, 4, 0).is_err());
    }

    #[test]
    fn sea_colour_defaults_and_overrides() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[]);
        let rgba = snapshot.render_rgba(0, 0, 0).unwrap();
        assert_eq!(&rgba[..4], &[6, 65, 95, 255]);
        let light = snapshot
            .render_rgba_with_sea(0, 0, 0, [102, 132, 148, 255])
            .unwrap();
        assert_eq!(&light[..4], &[102, 132, 148, 255]);
    }

    #[test]
    fn tiles_use_flat_sea_and_512_pixel_rasters() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[]);
        let rgba = snapshot.render_rgba(0, 0, 0).unwrap();
        let double_size = 512;
        assert_eq!(TILE_SIZE, double_size);
        assert_eq!(
            rgba.len(),
            (TILE_OUTPUT_SIZE * TILE_OUTPUT_SIZE * 4) as usize
        );
        let offset = ((14 * TILE_OUTPUT_SIZE + 16) * 4) as usize;
        assert_eq!(&rgba[offset..offset + 4], &[6, 65, 95, 255]);
        let png = snapshot.render_png(0, 0, 0).unwrap();
        assert_eq!(
            u32::from_be_bytes(png[16..20].try_into().unwrap()),
            double_size + 4
        );
        assert_eq!(
            u32::from_be_bytes(png[20..24].try_into().unwrap()),
            double_size + 4
        );
    }

    #[test]
    fn base_and_overlay_tiles_include_two_pixel_bleed() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[]);
        let expected = TILE_SIZE + 4;
        for png in [
            snapshot.render_png(0, 0, 0).unwrap(),
            snapshot.render_night_png(0, 0, 0, 1_767_000_000).unwrap(),
            snapshot.render_clouds_png(0, 0, 0, 0).unwrap(),
        ] {
            assert_eq!(
                u32::from_be_bytes(png[16..20].try_into().unwrap()),
                expected,
                "the PNG width includes two raster bleed pixels on each side"
            );
            assert_eq!(
                u32::from_be_bytes(png[20..24].try_into().unwrap()),
                expected,
                "the PNG height includes two raster bleed pixels on each side"
            );
        }
    }

    #[test]
    fn tiles_repeat_land_across_the_wrapped_world_edges() {
        let map = MapGeometry::from_json(WRAP_FIXTURE).unwrap();
        let snapshot = map.snapshot(&[
            RegionFill {
                id: "east-edge".to_owned(),
                color: Some("#ff0000".to_owned()),
            },
            RegionFill {
                id: "west-edge".to_owned(),
                color: Some("#ff0000".to_owned()),
            },
        ]);
        let pixel = |rgba: &[u8], x: u32, y: u32| {
            let offset = ((y * TILE_OUTPUT_SIZE + x) * 4) as usize;
            <[u8; 4]>::try_from(&rgba[offset..offset + 4]).unwrap()
        };
        let left = snapshot.render_rgba(2, 0, 0).unwrap();
        let right = snapshot.render_rgba(2, 3, 1).unwrap();
        let east = pixel(&left, 1, 300);
        let west = pixel(&right, TILE_SIZE + TILE_BLEED, 300);
        assert!(
            east[0] > 220,
            "east-edge land wraps into the first tile: {east:?}"
        );
        assert!(
            west[0] > 220,
            "west-edge land wraps into the last tile: {west:?}"
        );
    }

    #[test]
    fn changed_region_invalidates_only_intersecting_tiles_at_every_zoom() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let tiles = map.tiles_for_regions(&["square".to_owned()]);
        assert!(tiles.contains(&(0, 0, 0)));
        assert!(tiles.contains(&(1, 0, 0)));
        assert!(!tiles.contains(&(1, 1, 0)));
        assert!(!tiles.contains(&(1, 0, 1)));
        assert!(tiles.contains(&(6, 8, 8)));
        assert!(!tiles.contains(&(6, 40, 40)));
    }

    #[test]
    fn point_lookup_returns_only_a_listed_region_containing_the_projected_point() {
        let map = MapGeometry::from_json(FIXTURE).unwrap();
        let snapshot = map.snapshot(&[RegionFill {
            id: "square".to_owned(),
            color: None,
        }]);
        assert_eq!(snapshot.hit_region(2048.0, 2048.0), Some("square"));
        assert_eq!(snapshot.hit_region(4096.0, 4096.0), None);
        assert_eq!(map.snapshot(&[]).hit_region(2048.0, 2048.0), None);
    }

    #[test]
    fn tile_cache_keeps_a_bounded_lru_and_accounts_for_encoded_bytes() {
        let mut cache = TileCache::default();
        for x in 0..300 {
            cache.insert("style-1", 6, x, 0, vec![x as u8; 1024], "image/webp");
        }
        assert_eq!(cache.len(), super::MAX_CACHE_ENTRIES);
        assert_eq!(cache.bytes(), super::MAX_CACHE_ENTRIES * 1024);
        assert!(cache.get("style-1", 6, 0, 0).is_none());
        assert!(cache.get("style-1", 6, 299, 0).is_some());
    }
}
