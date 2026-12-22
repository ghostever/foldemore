/**
 * Geometry primitives for the paper-fold core.
 *
 * Pure JS only: no DOM, no three.js. All matrices are column-major
 * `number[16]`, layout-compatible with `THREE.Matrix4.elements`:
 *
 *   [ n11, n21, n31, n41,   // column 0
 *     n12, n22, n32, n42,   // column 1
 *     n13, n23, n33, n43,   // column 2
 *     n14, n24, n34, n44 ]  // column 3 (n14..n34 = translation)
 *
 * A point is transformed as `x' = n11*x + n12*y + n13*z + n14`, etc.
 */

/** World-space tolerance used for vertex merging / containment. */
export const EPS = 1e-6;

/* ------------------------------------------------------------------ */
/* 2D vectors                                                         */
/* ------------------------------------------------------------------ */

/** @typedef {[number, number]} Vec2 */

/** @returns {Vec2} */
export function vec2(x, y) {
  return [x, y];
}

/** @returns {Vec2} */
export function add(a, b) {
  return [a[0] + b[0], a[1] + b[1]];
}

/** @returns {Vec2} */
export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

/** @returns {Vec2} */
export function scale(a, k) {
  return [a[0] * k, a[1] * k];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1];
}

/** Scalar z component of the 3D cross product (a x b). */
export function cross(a, b) {
  return a[0] * b[1] - a[1] * b[0];
}

export function len(a) {
  return Math.hypot(a[0], a[1]);
}

export function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** @returns {Vec2} */
export function normalize(a) {
  const l = len(a);
  if (!(l > EPS)) return [0, 0];
  return [a[0] / l, a[1] / l];
}

/** @returns {Vec2} */
export function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Vertex-average centroid of a ring (cheap, sufficient for orientation tests).
 * @returns {Vec2}
 */
export function centroid(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return [0, 0];
  let sx = 0;
  let sy = 0;
  for (const p of ring) {
    sx += p[0];
    sy += p[1];
  }
  return [sx / ring.length, sy / ring.length];
}

/* ------------------------------------------------------------------ */
/* Closest point / segment helpers                                    */
/* ------------------------------------------------------------------ */

/** 折线在顶点 p 处的转角（度，0 = 直行）。用于判断边线是否“过渡平缓”。 */
export function turnAngleDeg(prev, p, next) {
  const ax = Number(p[0]) - Number(prev[0]);
  const ay = Number(p[1]) - Number(prev[1]);
  const bx = Number(next[0]) - Number(p[0]);
  const by = Number(next[1]) - Number(p[1]);
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (!(la > EPS) || !(lb > EPS)) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export function clamp(n, lo, hi) {
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

/** Distance from `p` to the segment `a`-`b`. */
export function pointSegDistance(p, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const den = abx * abx + aby * aby;
  const t = den <= EPS * EPS ? 0 : clamp((apx * abx + apy * aby) / den, 0, 1);
  return Math.hypot(apx - abx * t, apy - aby * t);
}

/** True when `p` lies on segment `a`-`b` within `eps`. */
export function pointOnSeg(p, a, b, eps = EPS) {
  return pointSegDistance(p, a, b) <= eps;
}

/**
 * Intersection of segments `a`-`b` and `c`-`d`.
 * Returns the first intersection point and the normalized parameters
 * (`t` along a-b, `u` along c-d). Parallel segments return `null`
 * (collinear overlap is handled by the SVG splitter explicitly).
 *
 * @returns {null | { point: Vec2, t: number, u: number }}
 */
export function segSegIntersection(a, b, c, d, eps = EPS) {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const rlen = Math.hypot(rx, ry);
  const slen = Math.hypot(sx, sy);
  if (rlen <= eps || slen <= eps) return null;

  const rxs = rx * sy - ry * sx;
  const qpx = c[0] - a[0];
  const qpy = c[1] - a[1];
  // Parallel (or numerically indistinguishable): no isolated intersection.
  if (Math.abs(rxs) <= eps * rlen * slen) return null;

  const qpxs = qpx * sy - qpy * sx;
  const qpxr = qpx * ry - qpy * rx;
  const t = qpxs / rxs;
  const u = qpxr / rxs;
  const epsT = eps / rlen;
  const epsU = eps / slen;
  if (t < -epsT || t > 1 + epsT || u < -epsU || u > 1 + epsU) return null;

  const tc = clamp(t, 0, 1);
  return {
    point: [a[0] + rx * tc, a[1] + ry * tc],
    t: tc,
    u: clamp(u, 0, 1),
  };
}

/**
 * Nearest vertex id within `eps`, or null.
 * @param {Vec2} p
 * @param {Record<string, {pos: Vec2}>} vertices
 */
export function nearestVertex(p, vertices, eps = EPS) {
  let bestId = null;
  let bestDist = Infinity;
  if (!vertices || typeof vertices !== 'object') return null;
  for (const id of Object.keys(vertices)) {
    const v = vertices[id];
    if (!v || !Array.isArray(v.pos)) continue;
    const d = dist(p, v.pos);
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId !== null && bestDist <= eps ? bestId : null;
}

/**
 * Nearest line segment id within `eps`, or null.
 * @param {Vec2} p
 * @param {Record<string, {a: string, b: string}>} lineSegs
 * @param {Record<string, {pos: Vec2}>} vertices
 */
export function nearestEdge(p, lineSegs, vertices, eps = EPS) {
  if (!lineSegs || typeof lineSegs !== 'object') return null;
  let bestId = null;
  let bestDist = Infinity;
  for (const id of Object.keys(lineSegs)) {
    const s = lineSegs[id];
    if (!s) continue;
    const va = vertices && vertices[s.a];
    const vb = vertices && vertices[s.b];
    if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
    const d = pointSegDistance(p, va.pos, vb.pos);
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId !== null && bestDist <= eps ? bestId : null;
}

/* ------------------------------------------------------------------ */
/* Polygon helpers                                                    */
/* ------------------------------------------------------------------ */

/**
 * Shoelace signed area. Counter-clockwise is positive.
 * Accepts rings with or without an explicit closing vertex.
 */
export function signedArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum / 2;
}

/**
 * Even-odd point-in-polygon test. Points exactly on the boundary count as
 * inside (makes hole/outer nesting checks robust for touching contours).
 */
export function pointInRing(p, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    if (pointOnSeg(p, ring[i], ring[(i + 1) % n])) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi === yj) continue;
    if (yi > p[1] !== yj > p[1]) {
      const x = ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi;
      if (p[0] < x) inside = !inside;
    }
  }
  return inside;
}

/** Axis-aligned bounding box of a point list. */
export function bbox(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return { min: [0, 0], max: [0, 0] };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (!p) continue;
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  if (!Number.isFinite(minX)) return { min: [0, 0], max: [0, 0] };
  return { min: [minX, minY], max: [maxX, maxY] };
}

/** True when every vertex of `inner` lies inside (or on) `outer`. */
export function ringContainsRing(outer, inner) {
  if (!Array.isArray(outer) || !Array.isArray(inner)) return false;
  if (outer.length < 3 || inner.length < 3) return false;
  const bo = bbox(outer);
  const bi = bbox(inner);
  if (
    bi.min[0] < bo.min[0] - EPS ||
    bi.min[1] < bo.min[1] - EPS ||
    bi.max[0] > bo.max[0] + EPS ||
    bi.max[1] > bo.max[1] + EPS
  ) {
    return false;
  }
  for (const p of inner) {
    if (!pointInRing(p, outer)) return false;
  }
  return true;
}

/**
 * Collapse points closer than `eps`. `map[i]` is the index in `points`
 * of the surviving vertex for input point `i`.
 * @returns {{ points: Vec2[], map: number[] }}
 */
export function dedupeVertices(points, eps = EPS) {
  const out = [];
  const map = [];
  const list = Array.isArray(points) ? points : [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    let found = -1;
    if (p && Array.isArray(p)) {
      for (let j = 0; j < out.length; j++) {
        if (dist(out[j], p) <= eps) {
          found = j;
          break;
        }
      }
    }
    if (found >= 0) {
      map.push(found);
    } else if (p && Array.isArray(p)) {
      out.push([p[0], p[1]]);
      map.push(out.length - 1);
    } else {
      map.push(-1);
    }
  }
  return { points: out, map };
}

/* ------------------------------------------------------------------ */
/* 3D affine matrices (column-major number[16])                       */
/* ------------------------------------------------------------------ */

/** @returns {number[]} */
export function matrixIdentity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/**
 * `a * b` in column-major order: the result applies `b` first, then `a`.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number[]}
 */
export function matrixMultiply(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

/** @returns {number[]} */
export function matrixFromTranslation(x = 0, y = 0, z = 0) {
  const m = matrixIdentity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

/**
 * 4×4 列主序矩阵求逆；不可逆（行列式为 0）时返回 null。
 * 仅用于装配/跟随的局部矩阵烘焙，数值规模很小。
 * @returns {number[] | null}
 */
export function matrixInvert(m) {
  const src = Array.isArray(m) ? m : Array.from(m || []);
  if (src.length !== 16 || src.some((value) => !Number.isFinite(value))) return null;
  // 行主序增广矩阵：左边原矩阵，右边单位阵。
  const a = [];
  for (let r = 0; r < 4; r += 1) {
    a.push([
      src[r], src[4 + r], src[8 + r], src[12 + r],
      r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0,
    ]);
  }
  for (let col = 0; col < 4; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < 4; r += 1) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    if (pivot !== col) [a[pivot], a[col]] = [a[col], a[pivot]];
    const div = a[col][col];
    for (let c = 0; c < 8; c += 1) a[col][c] /= div;
    for (let r = 0; r < 4; r += 1) {
      if (r === col) continue;
      const factor = a[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = 0; c < 8; c += 1) a[r][c] -= factor * a[col][c];
    }
  }
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) out[c * 4 + r] = a[r][4 + c];
  }
  return out;
}

/**
 * Rotation about the line through the origin with in-plane direction
 * `axis = [ax, ay]` (i.e. the 3D axis `(ax, ay, 0)`), right-hand rule.
 * @param {Vec2} axis
 * @param {number} angle radians
 * @returns {number[]}
 */
export function matrixFromAxisAngle(axis, angle) {
  const k = normalize(axis);
  const kx = k[0];
  const ky = k[1];
  // kz is always 0 for a hinge line lying in the z=0 sheet plane.
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ic = 1 - c;
  const n11 = c + kx * kx * ic;
  const n12 = kx * ky * ic;
  const n13 = ky * s;
  const n21 = ky * kx * ic;
  const n22 = c + ky * ky * ic;
  const n23 = -kx * s;
  const n31 = -ky * s;
  const n32 = kx * s;
  const n33 = c;
  return [
    n11, n21, n31, 0,
    n12, n22, n32, 0,
    n13, n23, n33, 0,
    0, 0, 0, 1,
  ];
}

/** Transform a 3D point (implicit w=1). @returns {[number, number, number]} */
export function matrixTransformPoint(m, p) {
  const x = p[0];
  const y = p[1];
  const z = p.length > 2 ? p[2] : 0;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/** Transform a direction (ignore translation). @returns {[number, number, number]} */
export function matrixTransformDir(m, d) {
  const x = d[0];
  const y = d[1];
  const z = d.length > 2 ? d[2] : 0;
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
}

/** Defensive copy of a matrix array. */
export function matrixToArray(m) {
  if (!Array.isArray(m) || m.length !== 16) return matrixIdentity();
  return m.slice();
}

/** Defensive copy of a matrix array; invalid input yields identity. */
export function matrixFromArray(arr) {
  return matrixToArray(arr);
}
