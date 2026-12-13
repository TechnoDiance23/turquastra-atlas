// SPDX-FileCopyrightText: 2016 Mapbox
// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: ISC

//! Polygon triangulation by ear clipping.
//!
//! This module is a Rust port of the `earcut` algorithm by Mapbox (<https://github.com/mapbox/earcut>,
//! version 2.2.4 structure), distributed under the ISC licence reproduced in `LICENSES/ISC.txt`:
//! the outer ring and holes become one doubly linked list, holes are bridged into the outer ring,
//! and ears are cut off, using a z-order curve to find nearby points quickly on large rings.
//! Nodes live in an index arena instead of separately allocated objects.

use std::cmp::Ordering;

const NULL: usize = usize::MAX;

#[derive(Debug, Clone)]
struct Node {
    i: usize,
    x: f64,
    y: f64,
    prev: usize,
    next: usize,
    z: i32,
    prev_z: usize,
    next_z: usize,
    steiner: bool,
}

#[derive(Default)]
struct Arena {
    nodes: Vec<Node>,
}

impl Arena {
    fn with_capacity(cap: usize) -> Self {
        Self {
            nodes: Vec::with_capacity(cap),
        }
    }

    fn insert_node(&mut self, i: usize, x: f64, y: f64, last: usize) -> usize {
        let idx = self.nodes.len();
        let mut node = Node {
            i,
            x,
            y,
            prev: idx,
            next: idx,
            z: 0,
            prev_z: NULL,
            next_z: NULL,
            steiner: false,
        };
        if last == NULL {
            self.nodes.push(node);
        } else {
            let last_next = self.nodes[last].next;
            node.next = last_next;
            node.prev = last;
            self.nodes.push(node);
            self.nodes[last_next].prev = idx;
            self.nodes[last].next = idx;
        }
        idx
    }

    fn create_node(&mut self, i: usize, x: f64, y: f64) -> usize {
        let idx = self.nodes.len();
        self.nodes.push(Node {
            i,
            x,
            y,
            prev: idx,
            next: idx,
            z: 0,
            prev_z: NULL,
            next_z: NULL,
            steiner: false,
        });
        idx
    }

    fn remove_node(&mut self, p: usize) {
        let next = self.nodes[p].next;
        let prev = self.nodes[p].prev;
        let prev_z = self.nodes[p].prev_z;
        let next_z = self.nodes[p].next_z;
        self.nodes[next].prev = prev;
        self.nodes[prev].next = next;
        if prev_z != NULL {
            self.nodes[prev_z].next_z = next_z;
        }
        if next_z != NULL {
            self.nodes[next_z].prev_z = prev_z;
        }
    }

    fn equals(&self, p1: usize, p2: usize) -> bool {
        self.nodes[p1].x == self.nodes[p2].x && self.nodes[p1].y == self.nodes[p2].y
    }

    fn area(&self, p: usize, q: usize, r: usize) -> f64 {
        let np = &self.nodes[p];
        let nq = &self.nodes[q];
        let nr = &self.nodes[r];
        (nq.y - np.y) * (nr.x - nq.x) - (nq.x - np.x) * (nr.y - nq.y)
    }
}

/// Triangulates a polygon given as flat coordinates `data` (`dim` numbers per vertex) with optional
/// hole start indices (in vertices). Returns vertex indices, three per triangle.
///
/// The output is deterministic and identical to `earcut` in `packages/workers/src/earcut.ts`.
pub fn earcut(data: &[f64], hole_indices: &[usize], dim: usize) -> Vec<usize> {
    if dim == 0 || data.len() < 3 * dim {
        return Vec::new();
    }
    let has_holes = !hole_indices.is_empty();
    let outer_len = if has_holes {
        (hole_indices[0] * dim).min(data.len())
    } else {
        data.len()
    };

    let mut arena = Arena::with_capacity(data.len() / dim + 16);
    let mut outer = linked_list(&mut arena, data, 0, outer_len, dim, true);
    let mut triangles = Vec::new();
    if outer == NULL || arena.nodes[outer].next == arena.nodes[outer].prev {
        return triangles;
    }

    let mut min_x = 0.0_f64;
    let mut min_y = 0.0_f64;
    let mut inv_size = 0.0_f64;

    if has_holes {
        outer = eliminate_holes(&mut arena, data, hole_indices, outer, dim);
    }

    if data.len() > 80 * dim {
        min_x = data[0];
        let mut max_x = data[0];
        min_y = data[1];
        let mut max_y = data[1];
        let mut i = dim;
        while i + 1 < outer_len {
            let x = data[i];
            let y = data[i + 1];
            if x < min_x {
                min_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if x > max_x {
                max_x = x;
            }
            if y > max_y {
                max_y = y;
            }
            i += dim;
        }
        inv_size = (max_x - min_x).max(max_y - min_y);
        inv_size = if inv_size != 0.0 {
            32767.0 / inv_size
        } else {
            0.0
        };
    }

    earcut_linked(
        &mut arena,
        outer,
        &mut triangles,
        dim,
        min_x,
        min_y,
        inv_size,
        0,
    );
    triangles
}

fn linked_list(
    arena: &mut Arena,
    data: &[f64],
    start: usize,
    end: usize,
    dim: usize,
    clockwise: bool,
) -> usize {
    if end <= start || end > data.len() {
        return NULL;
    }
    let mut last = NULL;
    if clockwise == (signed_area(data, start, end, dim) > 0.0) {
        let mut i = start;
        while i + 1 < end {
            last = arena.insert_node(i, data[i], data[i + 1], last);
            i += dim;
        }
    } else {
        let mut i = end;
        while i >= start + dim {
            i -= dim;
            last = arena.insert_node(i, data[i], data[i + 1], last);
        }
    }
    if last != NULL {
        let next = arena.nodes[last].next;
        if arena.equals(last, next) {
            arena.remove_node(last);
            last = next;
        }
    }
    last
}

fn filter_points(arena: &mut Arena, start: usize, end_opt: usize) -> usize {
    if start == NULL {
        return NULL;
    }
    let mut end = if end_opt == NULL { start } else { end_opt };
    let mut p = start;
    loop {
        let mut again = false;
        let next = arena.nodes[p].next;
        let prev = arena.nodes[p].prev;
        if !arena.nodes[p].steiner && (arena.equals(p, next) || arena.area(prev, p, next) == 0.0) {
            arena.remove_node(p);
            p = prev;
            end = prev;
            if p == arena.nodes[p].next {
                break;
            }
            again = true;
        } else {
            p = next;
        }
        if !again && p == end {
            break;
        }
    }
    end
}

#[allow(clippy::too_many_arguments)]
fn earcut_linked(
    arena: &mut Arena,
    mut ear: usize,
    triangles: &mut Vec<usize>,
    dim: usize,
    min_x: f64,
    min_y: f64,
    inv_size: f64,
    pass: u8,
) {
    if ear == NULL {
        return;
    }
    if pass == 0 && inv_size != 0.0 {
        index_curve(arena, ear, min_x, min_y, inv_size);
    }
    let mut stop = ear;
    while arena.nodes[ear].prev != arena.nodes[ear].next {
        let prev = arena.nodes[ear].prev;
        let next = arena.nodes[ear].next;
        let ok = if inv_size != 0.0 {
            is_ear_hashed(arena, ear, min_x, min_y, inv_size)
        } else {
            is_ear(arena, ear)
        };
        if ok {
            triangles.push(arena.nodes[prev].i / dim);
            triangles.push(arena.nodes[ear].i / dim);
            triangles.push(arena.nodes[next].i / dim);
            arena.remove_node(ear);
            let next_next = arena.nodes[next].next;
            ear = next_next;
            stop = next_next;
            continue;
        }
        ear = next;
        if ear == stop {
            if pass == 0 {
                let filtered = filter_points(arena, ear, NULL);
                earcut_linked(arena, filtered, triangles, dim, min_x, min_y, inv_size, 1);
            } else if pass == 1 {
                let filtered = filter_points(arena, ear, NULL);
                let cured = cure_local_intersections(arena, filtered, triangles, dim);
                earcut_linked(arena, cured, triangles, dim, min_x, min_y, inv_size, 2);
            } else if pass == 2 {
                split_earcut(arena, ear, triangles, dim, min_x, min_y, inv_size);
            }
            break;
        }
    }
}

fn is_ear(arena: &Arena, ear: usize) -> bool {
    let a = arena.nodes[ear].prev;
    let b = ear;
    let c = arena.nodes[ear].next;
    if arena.area(a, b, c) >= 0.0 {
        return false;
    }
    let (ax, ay) = (arena.nodes[a].x, arena.nodes[a].y);
    let (bx, by) = (arena.nodes[b].x, arena.nodes[b].y);
    let (cx, cy) = (arena.nodes[c].x, arena.nodes[c].y);
    let x0 = ax.min(bx).min(cx);
    let y0 = ay.min(by).min(cy);
    let x1 = ax.max(bx).max(cx);
    let y1 = ay.max(by).max(cy);

    let mut p = arena.nodes[c].next;
    while p != a {
        let np = &arena.nodes[p];
        if np.x >= x0
            && np.x <= x1
            && np.y >= y0
            && np.y <= y1
            && point_in_triangle(ax, ay, bx, by, cx, cy, np.x, np.y)
            && arena.area(np.prev, p, np.next) >= 0.0
        {
            return false;
        }
        p = np.next;
    }
    true
}

fn is_ear_hashed(arena: &Arena, ear: usize, min_x: f64, min_y: f64, inv_size: f64) -> bool {
    let a = arena.nodes[ear].prev;
    let b = ear;
    let c = arena.nodes[ear].next;
    if arena.area(a, b, c) >= 0.0 {
        return false;
    }
    let (ax, ay) = (arena.nodes[a].x, arena.nodes[a].y);
    let (bx, by) = (arena.nodes[b].x, arena.nodes[b].y);
    let (cx, cy) = (arena.nodes[c].x, arena.nodes[c].y);
    let x0 = ax.min(bx).min(cx);
    let y0 = ay.min(by).min(cy);
    let x1 = ax.max(bx).max(cx);
    let y1 = ay.max(by).max(cy);

    let min_z = z_order(x0, y0, min_x, min_y, inv_size);
    let max_z = z_order(x1, y1, min_x, min_y, inv_size);
    let mut p = arena.nodes[ear].prev_z;
    let mut n = arena.nodes[ear].next_z;

    while p != NULL && arena.nodes[p].z >= min_z && n != NULL && arena.nodes[n].z <= max_z {
        let np = &arena.nodes[p];
        if np.x >= x0
            && np.x <= x1
            && np.y >= y0
            && np.y <= y1
            && p != a
            && p != c
            && point_in_triangle(ax, ay, bx, by, cx, cy, np.x, np.y)
            && arena.area(np.prev, p, np.next) >= 0.0
        {
            return false;
        }
        p = np.prev_z;

        let nn = &arena.nodes[n];
        if nn.x >= x0
            && nn.x <= x1
            && nn.y >= y0
            && nn.y <= y1
            && n != a
            && n != c
            && point_in_triangle(ax, ay, bx, by, cx, cy, nn.x, nn.y)
            && arena.area(nn.prev, n, nn.next) >= 0.0
        {
            return false;
        }
        n = nn.next_z;
    }

    while p != NULL && arena.nodes[p].z >= min_z {
        let np = &arena.nodes[p];
        if np.x >= x0
            && np.x <= x1
            && np.y >= y0
            && np.y <= y1
            && p != a
            && p != c
            && point_in_triangle(ax, ay, bx, by, cx, cy, np.x, np.y)
            && arena.area(np.prev, p, np.next) >= 0.0
        {
            return false;
        }
        p = np.prev_z;
    }

    while n != NULL && arena.nodes[n].z <= max_z {
        let nn = &arena.nodes[n];
        if nn.x >= x0
            && nn.x <= x1
            && nn.y >= y0
            && nn.y <= y1
            && n != a
            && n != c
            && point_in_triangle(ax, ay, bx, by, cx, cy, nn.x, nn.y)
            && arena.area(nn.prev, n, nn.next) >= 0.0
        {
            return false;
        }
        n = nn.next_z;
    }

    true
}

fn cure_local_intersections(
    arena: &mut Arena,
    mut start: usize,
    triangles: &mut Vec<usize>,
    dim: usize,
) -> usize {
    if start == NULL {
        return NULL;
    }
    let mut p = start;
    loop {
        let a = arena.nodes[p].prev;
        let next = arena.nodes[p].next;
        let b = arena.nodes[next].next;
        if !arena.equals(a, b)
            && intersects(arena, a, p, next, b)
            && locally_inside(arena, a, b)
            && locally_inside(arena, b, a)
        {
            triangles.push(arena.nodes[a].i / dim);
            triangles.push(arena.nodes[p].i / dim);
            triangles.push(arena.nodes[b].i / dim);
            arena.remove_node(p);
            arena.remove_node(next);
            p = b;
            start = b;
        }
        p = arena.nodes[p].next;
        if p == start {
            break;
        }
    }
    filter_points(arena, p, NULL)
}

fn split_earcut(
    arena: &mut Arena,
    start: usize,
    triangles: &mut Vec<usize>,
    dim: usize,
    min_x: f64,
    min_y: f64,
    inv_size: f64,
) {
    if start == NULL {
        return;
    }
    let mut a = start;
    loop {
        let mut b = arena.nodes[arena.nodes[a].next].next;
        while b != arena.nodes[a].prev {
            if arena.nodes[a].i != arena.nodes[b].i && is_valid_diagonal(arena, a, b) {
                let mut c = split_polygon(arena, a, b);
                let a_next = arena.nodes[a].next;
                a = filter_points(arena, a, a_next);
                let c_next = arena.nodes[c].next;
                c = filter_points(arena, c, c_next);
                earcut_linked(arena, a, triangles, dim, min_x, min_y, inv_size, 0);
                earcut_linked(arena, c, triangles, dim, min_x, min_y, inv_size, 0);
                return;
            }
            b = arena.nodes[b].next;
        }
        a = arena.nodes[a].next;
        if a == start {
            break;
        }
    }
}

fn eliminate_holes(
    arena: &mut Arena,
    data: &[f64],
    hole_indices: &[usize],
    mut outer: usize,
    dim: usize,
) -> usize {
    let mut queue = Vec::with_capacity(hole_indices.len());
    let len = hole_indices.len();
    for i in 0..len {
        let start = hole_indices[i] * dim;
        let end = if i < len - 1 {
            hole_indices[i + 1] * dim
        } else {
            data.len()
        };
        let list = linked_list(arena, data, start, end, dim, false);
        if list == NULL {
            continue;
        }
        if list == arena.nodes[list].next {
            arena.nodes[list].steiner = true;
        }
        queue.push(get_leftmost(arena, list));
    }
    queue.sort_by(|&a, &b| {
        arena.nodes[a]
            .x
            .partial_cmp(&arena.nodes[b].x)
            .unwrap_or(Ordering::Equal)
    });
    for hole in queue {
        outer = eliminate_hole(arena, hole, outer);
    }
    outer
}

fn eliminate_hole(arena: &mut Arena, hole: usize, outer: usize) -> usize {
    let bridge = find_hole_bridge(arena, hole, outer);
    if bridge == NULL {
        return outer;
    }
    let bridge_reverse = split_polygon(arena, bridge, hole);
    let br_next = arena.nodes[bridge_reverse].next;
    filter_points(arena, bridge_reverse, br_next);
    let b_next = arena.nodes[bridge].next;
    filter_points(arena, bridge, b_next)
}

fn find_hole_bridge(arena: &Arena, hole: usize, outer: usize) -> usize {
    let mut p = outer;
    let hx = arena.nodes[hole].x;
    let hy = arena.nodes[hole].y;
    let mut qx = f64::NEG_INFINITY;
    let mut m = NULL;

    loop {
        let np = &arena.nodes[p];
        let next = np.next;
        let nnext = &arena.nodes[next];
        if hy <= np.y && hy >= nnext.y && nnext.y != np.y {
            let x = np.x + (hy - np.y) * (nnext.x - np.x) / (nnext.y - np.y);
            if x <= hx && x > qx {
                qx = x;
                m = if np.x < nnext.x { p } else { next };
                if x == hx {
                    return m;
                }
            }
        }
        p = next;
        if p == outer {
            break;
        }
    }
    if m == NULL {
        return NULL;
    }
    let stop = m;
    let mx = arena.nodes[m].x;
    let my = arena.nodes[m].y;
    let mut tan_min = f64::INFINITY;
    p = m;

    loop {
        let np = &arena.nodes[p];
        if hx >= np.x
            && np.x >= mx
            && hx != np.x
            && point_in_triangle(
                if hy < my { hx } else { qx },
                hy,
                mx,
                my,
                if hy < my { qx } else { hx },
                hy,
                np.x,
                np.y,
            )
        {
            let tan = (hy - np.y).abs() / (hx - np.x);
            if locally_inside(arena, p, hole)
                && (tan < tan_min
                    || (tan == tan_min
                        && (np.x > arena.nodes[m].x
                            || (np.x == arena.nodes[m].x && sector_contains_sector(arena, m, p)))))
            {
                m = p;
                tan_min = tan;
            }
        }
        p = np.next;
        if p == stop {
            break;
        }
    }
    m
}

fn sector_contains_sector(arena: &Arena, m: usize, p: usize) -> bool {
    arena.area(arena.nodes[m].prev, m, arena.nodes[p].prev) < 0.0
        && arena.area(arena.nodes[p].next, m, arena.nodes[m].next) < 0.0
}

fn index_curve(arena: &mut Arena, start: usize, min_x: f64, min_y: f64, inv_size: f64) {
    let mut p = start;
    loop {
        if arena.nodes[p].z == 0 {
            let (px, py) = (arena.nodes[p].x, arena.nodes[p].y);
            arena.nodes[p].z = z_order(px, py, min_x, min_y, inv_size);
        }
        arena.nodes[p].prev_z = arena.nodes[p].prev;
        arena.nodes[p].next_z = arena.nodes[p].next;
        p = arena.nodes[p].next;
        if p == start {
            break;
        }
    }
    let prev_z = arena.nodes[p].prev_z;
    if prev_z != NULL {
        arena.nodes[prev_z].next_z = NULL;
    }
    arena.nodes[p].prev_z = NULL;
    sort_linked(arena, p);
}

fn sort_linked(arena: &mut Arena, mut list: usize) -> usize {
    let mut in_size = 1usize;
    loop {
        let mut p = list;
        let mut tail = NULL;
        list = NULL;
        let mut num_merges = 0usize;

        while p != NULL {
            num_merges += 1;
            let mut q = p;
            let mut p_size = 0usize;
            for _ in 0..in_size {
                p_size += 1;
                q = arena.nodes[q].next_z;
                if q == NULL {
                    break;
                }
            }
            let mut q_size = in_size;
            while p_size > 0 || (q_size > 0 && q != NULL) {
                let e = if p_size != 0
                    && (q_size == 0 || q == NULL || arena.nodes[p].z <= arena.nodes[q].z)
                {
                    let chosen = p;
                    p = arena.nodes[p].next_z;
                    p_size -= 1;
                    chosen
                } else {
                    let chosen = q;
                    q = arena.nodes[q].next_z;
                    q_size -= 1;
                    chosen
                };
                if tail != NULL {
                    arena.nodes[tail].next_z = e;
                } else {
                    list = e;
                }
                arena.nodes[e].prev_z = tail;
                tail = e;
            }
            p = q;
        }
        if tail != NULL {
            arena.nodes[tail].next_z = NULL;
        }
        in_size *= 2;
        if num_merges <= 1 {
            break;
        }
    }
    list
}

fn z_order(x: f64, y: f64, min_x: f64, min_y: f64, inv_size: f64) -> i32 {
    let mut ix = ((x - min_x) * inv_size) as i32;
    let mut iy = ((y - min_y) * inv_size) as i32;
    ix = (ix | (ix << 8)) & 0x00FF00FF;
    ix = (ix | (ix << 4)) & 0x0F0F0F0F;
    ix = (ix | (ix << 2)) & 0x33333333;
    ix = (ix | (ix << 1)) & 0x55555555;

    iy = (iy | (iy << 8)) & 0x00FF00FF;
    iy = (iy | (iy << 4)) & 0x0F0F0F0F;
    iy = (iy | (iy << 2)) & 0x33333333;
    iy = (iy | (iy << 1)) & 0x55555555;

    ix | (iy << 1)
}

fn get_leftmost(arena: &Arena, start: usize) -> usize {
    let mut p = start;
    let mut leftmost = start;
    loop {
        let np = &arena.nodes[p];
        let nl = &arena.nodes[leftmost];
        if np.x < nl.x || (np.x == nl.x && np.y < nl.y) {
            leftmost = p;
        }
        p = np.next;
        if p == start {
            break;
        }
    }
    leftmost
}

#[allow(clippy::too_many_arguments)]
fn point_in_triangle(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    cx: f64,
    cy: f64,
    px: f64,
    py: f64,
) -> bool {
    (cx - px) * (ay - py) >= (ax - px) * (cy - py)
        && (ax - px) * (by - py) >= (bx - px) * (ay - py)
        && (bx - px) * (cy - py) >= (cx - px) * (by - py)
}

fn is_valid_diagonal(arena: &Arena, a: usize, b: usize) -> bool {
    let na = &arena.nodes[a];
    let nb = &arena.nodes[b];
    arena.nodes[na.next].i != nb.i
        && arena.nodes[na.prev].i != nb.i
        && !intersects_polygon(arena, a, b)
        && ((locally_inside(arena, a, b)
            && locally_inside(arena, b, a)
            && middle_inside(arena, a, b)
            && (arena.area(na.prev, a, nb.prev) != 0.0 || arena.area(a, nb.prev, b) != 0.0))
            || (arena.equals(a, b)
                && arena.area(na.prev, a, na.next) > 0.0
                && arena.area(nb.prev, b, nb.next) > 0.0))
}

fn sign(n: f64) -> i32 {
    if n > 0.0 {
        1
    } else if n < 0.0 {
        -1
    } else {
        0
    }
}

fn on_segment(arena: &Arena, p: usize, q: usize, r: usize) -> bool {
    let np = &arena.nodes[p];
    let nq = &arena.nodes[q];
    let nr = &arena.nodes[r];
    nq.x <= np.x.max(nr.x)
        && nq.x >= np.x.min(nr.x)
        && nq.y <= np.y.max(nr.y)
        && nq.y >= np.y.min(nr.y)
}

fn intersects(arena: &Arena, p1: usize, q1: usize, p2: usize, q2: usize) -> bool {
    let o1 = sign(arena.area(p1, q1, p2));
    let o2 = sign(arena.area(p1, q1, q2));
    let o3 = sign(arena.area(p2, q2, p1));
    let o4 = sign(arena.area(p2, q2, q1));
    if o1 != o2 && o3 != o4 {
        return true;
    }
    if o1 == 0 && on_segment(arena, p1, p2, q1) {
        return true;
    }
    if o2 == 0 && on_segment(arena, p1, q2, q1) {
        return true;
    }
    if o3 == 0 && on_segment(arena, p2, p1, q2) {
        return true;
    }
    if o4 == 0 && on_segment(arena, p2, q1, q2) {
        return true;
    }
    false
}

fn intersects_polygon(arena: &Arena, a: usize, b: usize) -> bool {
    let mut p = a;
    let ai = arena.nodes[a].i;
    let bi = arena.nodes[b].i;
    loop {
        let next = arena.nodes[p].next;
        let pi = arena.nodes[p].i;
        let next_i = arena.nodes[next].i;
        if pi != ai && next_i != ai && pi != bi && next_i != bi && intersects(arena, p, next, a, b)
        {
            return true;
        }
        p = next;
        if p == a {
            break;
        }
    }
    false
}

fn locally_inside(arena: &Arena, a: usize, b: usize) -> bool {
    let prev = arena.nodes[a].prev;
    let next = arena.nodes[a].next;
    if arena.area(prev, a, next) < 0.0 {
        arena.area(a, b, next) >= 0.0 && arena.area(a, prev, b) >= 0.0
    } else {
        arena.area(a, b, prev) < 0.0 || arena.area(a, next, b) < 0.0
    }
}

fn middle_inside(arena: &Arena, a: usize, b: usize) -> bool {
    let mut p = a;
    let mut inside = false;
    let px = (arena.nodes[a].x + arena.nodes[b].x) / 2.0;
    let py = (arena.nodes[a].y + arena.nodes[b].y) / 2.0;
    loop {
        let np = &arena.nodes[p];
        let next = np.next;
        let nnext = &arena.nodes[next];
        if ((np.y > py) != (nnext.y > py))
            && nnext.y != np.y
            && (px < (nnext.x - np.x) * (py - np.y) / (nnext.y - np.y) + np.x)
        {
            inside = !inside;
        }
        p = next;
        if p == a {
            break;
        }
    }
    inside
}

fn split_polygon(arena: &mut Arena, a: usize, b: usize) -> usize {
    let (ai, ax, ay, an) = {
        let na = &arena.nodes[a];
        (na.i, na.x, na.y, na.next)
    };
    let (bi, bx, by, bp) = {
        let nb = &arena.nodes[b];
        (nb.i, nb.x, nb.y, nb.prev)
    };
    let a2 = arena.create_node(ai, ax, ay);
    let b2 = arena.create_node(bi, bx, by);

    arena.nodes[a].next = b;
    arena.nodes[b].prev = a;
    arena.nodes[a2].next = an;
    arena.nodes[an].prev = a2;
    arena.nodes[b2].next = a2;
    arena.nodes[a2].prev = b2;
    arena.nodes[bp].next = b2;
    arena.nodes[b2].prev = bp;

    b2
}

fn signed_area(data: &[f64], start: usize, end: usize, dim: usize) -> f64 {
    let mut sum = 0.0_f64;
    let mut i = start;
    let mut j = end - dim;
    while i < end {
        sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
        j = i;
        i += dim;
    }
    sum
}

/// Relative difference between the polygon area and the summed triangle area (0 means exact),
/// matching `deviation` in `packages/workers/src/earcut.ts`.
pub fn deviation(data: &[f64], hole_indices: &[usize], dim: usize, triangles: &[usize]) -> f64 {
    let has_holes = !hole_indices.is_empty();
    let outer_len = if has_holes {
        hole_indices[0] * dim
    } else {
        data.len()
    };
    let mut polygon_area = signed_area(data, 0, outer_len, dim).abs();
    if has_holes {
        let len = hole_indices.len();
        for i in 0..len {
            let start = hole_indices[i] * dim;
            let end = if i < len - 1 {
                hole_indices[i + 1] * dim
            } else {
                data.len()
            };
            polygon_area -= signed_area(data, start, end, dim).abs();
        }
    }
    let mut triangles_area = 0.0_f64;
    for &[i0, i1, i2] in triangles.as_chunks::<3>().0 {
        let a = i0 * dim;
        let b = i1 * dim;
        let c = i2 * dim;
        triangles_area += ((data[a] - data[c]) * (data[b + 1] - data[a + 1])
            - (data[a] - data[b]) * (data[c + 1] - data[a + 1]))
            .abs();
    }
    if polygon_area == 0.0 && triangles_area == 0.0 {
        0.0
    } else {
        ((triangles_area - polygon_area) / polygon_area).abs()
    }
}
