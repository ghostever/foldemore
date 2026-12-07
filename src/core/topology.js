/**
 * Polygon topology: ring normalization, even-odd contour grouping, earcut
 * triangulation. Pure JS (earcut is a plain algorithm library, no DOM).
 */

import earcut from 'earcut';
import { EPS, bbox, dist, pointInRing, ringContainsRing, signedArea } from './geom.js';

/**
 * Drop invalid points, consecutive duplicates and the explicit closing vertex.
 * Returns null for degenerate rings (< 3 points).
 * @param {Array} points
 * @returns {import('./geom.js').Vec2[] | null}
 */
function canonicalRing(points, eps = EPS) {
  if (!Array.isArray(points)) return null;
  const out = [];
  for (const p of points) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (out.length > 0 && Math.abs(out[out.length - 1][0] - x) <= eps && Math.abs(out[out.length - 1][1] - y) <= eps) {
      continue;
    }
    out.push([x, y]);
  }
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= eps) out.pop();
  if (out.length < 3) return null;
  // Reject zero-area (collinear) rings.
  if (Math.abs(signedArea(out)) <= eps) return null;
  return out;
}

/** Orient a ring copy: CCW when `ccw` is true, CW otherwise. */
function orientRing(ring, ccw) {
  const copy = ring.map((p) => [p[0], p[1]]);
  const area = signedArea(copy);
  if (ccw ? area < 0 : area > 0) copy.reverse();
  return copy;
}

/**
 * Canonicalize `rings` ([outer, ...holes]): drop degenerate rings, make the
 * outer ring CCW and holes CW. Returns null when the outer ring is invalid.
 * @returns {import('./geom.js').Vec2[][] | null}
 */
export function normalizeRings(rings) {
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const outer = canonicalRing(rings[0]);
  if (!outer) return null;
  const out = [orientRing(outer, true)];
  for (let i = 1; i < rings.length; i++) {
    const hole = canonicalRing(rings[i]);
    if (!hole) continue;
    out.push(orientRing(hole, false));
  }
  return out;
}

/** Explicitly close a ring (append a copy of the first point). */
export function closeRing(points) {
  if (!Array.isArray(points)) return [];
  const pts = [];
  for (const p of points) {
    if (!Array.isArray(p) || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) {
      continue;
    }
    pts.push([Number(p[0]), Number(p[1])]);
  }
  if (pts.length === 0) return [];
  if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) <= EPS) return pts;
  pts.push([pts[0][0], pts[0][1]]);
  return pts;
}

/** Unsigned ring area. */
export function ringArea(ring) {
  return Math.abs(signedArea(ring));
}

/**
 * Group arbitrary contours into parts using the even-odd rule.
 *
 * Each ring's containment depth is derived from its smallest containing ring.
 * Even-depth rings are solid outers (an island inside a hole starts a new
 * part); odd-depth rings become holes of their immediate container.
 *
 * @param {import('./geom.js').Vec2[][]} contours
 * @returns {import('./geom.js').Vec2[][][]} array of `[outer, ...holes]`
 */
export function evenOddRings(contours) {
  const rings = [];
  for (const contour of Array.isArray(contours) ? contours : []) {
    const ring = canonicalRing(contour);
    if (ring) rings.push(ring);
  }
  if (rings.length === 0) return [];

  const info = rings.map((ring, index) => {
    const area = Math.abs(signedArea(ring));
    return { ring, index, area, parent: -1, depth: 0 };
  });

  // Smallest containing ring = direct parent in the containment tree.
  for (const child of info) {
    if (child.area <= EPS) continue;
    const childBox = bbox(child.ring);
    for (const candidate of info) {
      if (candidate === child) continue;
      if (candidate.area <= child.area + EPS) continue;
      const box = bbox(candidate.ring);
      if (
        childBox.min[0] < box.min[0] - EPS ||
        childBox.min[1] < box.min[1] - EPS ||
        childBox.max[0] > box.max[0] + EPS ||
        childBox.max[1] > box.max[1] + EPS
      ) {
        continue;
      }
      if (!ringContainsRing(candidate.ring, child.ring)) continue;
      if (child.parent === -1 || info[child.parent].area > candidate.area) {
        child.parent = candidate.index;
      }
    }
  }

  for (const item of info) {
    let depth = 0;
    let cur = item.parent;
    const seen = new Set();
    while (cur !== -1 && !seen.has(cur)) {
      seen.add(cur);
      depth += 1;
      cur = info[cur].parent;
    }
    item.depth = depth;
  }

  const groups = [];
  const groupOf = new Map();
  for (const item of info) {
    if (item.depth % 2 !== 0) continue;
    const group = { outer: item.index, holes: [] };
    groups.push(group);
    groupOf.set(item.index, group);
  }
  for (const item of info) {
    if (item.depth % 2 === 0) continue;
    const group = groupOf.get(item.parent);
    if (group) group.holes.push(item.index);
  }

  groups.sort((a, b) => a.outer - b.outer);
  return groups.map((group) => {
    const outer = orientRing(rings[group.outer], true);
    const holes = group.holes.map((h) => orientRing(rings[h], false));
    return [outer, ...holes];
  });
}

/**
 * Earcut triangulation of `[outer, ...holes]`.
 * Returns flat xyz positions (z = 0), triangle indices, and triangle count.
 */
export function triangulate(rings) {
  const prepared = normalizeRings(rings);
  const empty = { positions: [], indices: [], triangles: 0 };
  if (!prepared) return empty;

  const data = [];
  const holeIndices = [];
  for (let i = 0; i < prepared.length; i++) {
    if (i > 0) holeIndices.push(data.length / 2);
    for (const p of prepared[i]) data.push(p[0], p[1]);
  }

  let indices;
  try {
    indices = earcut(data, holeIndices, 2);
  } catch {
    return empty;
  }
  if (!Array.isArray(indices) || indices.length === 0) return empty;

  const positions = new Array((data.length / 2) * 3);
  for (let i = 0; i < data.length / 2; i++) {
    positions[i * 3] = data[i * 2];
    positions[i * 3 + 1] = data[i * 2 + 1];
    positions[i * 3 + 2] = 0;
  }

  return { positions, indices: Array.from(indices), triangles: indices.length / 3 };
}
