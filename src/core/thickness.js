/**
 * Sheet / solid geometry builders for the 3D view.
 *
 * Colors are bound to topological sides — A = base/front face (z=0, +Z side),
 * B = extruded/back face (z=-thickness, -Z side), side = rim — so that they do
 * not flicker while folding; every builder emits vertex colors (`rgb` in 0..1,
 * sRGB semantics) paired 1:1 with positions.
 *
 * The A/B/side colors are configurable: pass a `{ a, b, side }` object of hex
 * strings (as stored in `state.colors`). Missing / invalid entries fall back to
 * `DEFAULT_COLORS`, so omitting the argument preserves the original look.
 * `scene` is responsible for converting the emitted sRGB values to the
 * renderer's linear working space.
 */

import { DEFAULT_COLORS, normalizeHexColor } from './model.js';
import { normalizeRings, triangulate } from './topology.js';

/** Offset used to lift the two faces of the zero-thickness sheet apart. */
export const SHEET_OFFSET = 0.0004;

/** Convert a hex string (#RGB / #RRGGBB) to sRGB 0..1 components. */
function hexToRgb01(value, fallback) {
  const hex = normalizeHexColor(value, fallback);
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

/**
 * Resolve a (possibly partial / invalid) colors object into sRGB triplets.
 * @returns {{ a: number[], b: number[], side: number[] }}
 */
function resolvePalette(colors) {
  const source = colors && typeof colors === 'object' ? colors : {};
  return {
    a: hexToRgb01(source.a, DEFAULT_COLORS.a),
    b: hexToRgb01(source.b, DEFAULT_COLORS.b),
    side: hexToRgb01(source.side, DEFAULT_COLORS.side),
  };
}

/** #FFDD00 — A side, the front/base face (normal +Z, default palette). */
export const COLOR_A = hexToRgb01(DEFAULT_COLORS.a, DEFAULT_COLORS.a);
/** #7D9AC9 — B side, the extruded/back face (normal -Z, default palette). */
export const COLOR_B = hexToRgb01(DEFAULT_COLORS.b, DEFAULT_COLORS.b);
/** #00AA55 — rim / side wall (default palette). */
export const COLOR_SIDE = hexToRgb01(DEFAULT_COLORS.side, DEFAULT_COLORS.side);

/**
 * Zero-thickness double-sided sheet.
 *
 * Each triangle is emitted twice: the A copy (front face) at z = +SHEET_OFFSET
 * and the B copy (back face) at z = -SHEET_OFFSET. Vertices are
 * stored as two blocks (all A then all B) and indices reference both blocks.
 *
 * @param {import('./geom.js').Vec2[][]} rings `[outer, ...holes]`
 * @param {{a?: string, b?: string, side?: string}} [colors]
 * @returns {{ positions: number[], indices: number[], colors: number[] }}
 */
export function buildSheetGeometry(rings, colors = DEFAULT_COLORS) {
  const tri = triangulate(rings);
  if (tri.indices.length === 0) return { positions: [], indices: [], colors: [] };
  const palette = resolvePalette(colors);

  const n = tri.positions.length / 3;
  const positions = new Array(n * 6);
  const colorData = new Array(n * 6);
  for (let i = 0; i < n; i++) {
    const x = tri.positions[i * 3];
    const y = tri.positions[i * 3 + 1];

    // A block (front face, +Z side).
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = SHEET_OFFSET;
    colorData[i * 3] = palette.a[0];
    colorData[i * 3 + 1] = palette.a[1];
    colorData[i * 3 + 2] = palette.a[2];

    // B block (back face, -Z side).
    const j = (n + i) * 3;
    positions[j] = x;
    positions[j + 1] = y;
    positions[j + 2] = -SHEET_OFFSET;
    colorData[j] = palette.b[0];
    colorData[j + 1] = palette.b[1];
    colorData[j + 2] = palette.b[2];
  }

  const indices = tri.indices.slice();
  for (const idx of tri.indices) indices.push(idx + n);
  return { positions, indices, colors: colorData };
}

/** Point equality tolerance for hinge segments that coincide with ring vertices. */
const CUT_POINT_EPS = 1e-7;
/** Parameter tolerance for cut span ends sitting on a ring vertex. */
const CUT_U_EPS = 1e-6;
/** 内移量最多取局部可用距离的这个比例，避免切环自交。 */
const CLAMP_TRAVEL_RATIO = 0.5;

function xyPoint(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function pointsEqual(a, b, eps = CUT_POINT_EPS) {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

function lerpXY(a, b, u) {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

/** 从 origin 沿 dir 出发，与所有环边（跳过过 origin 的边）的最近交点距离；无交点返回 Infinity。 */
function rayHitDistance(rings, origin, dir) {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (pointsEqual(a, origin) || pointsEqual(b, origin)) continue;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const denom = dir[0] * ey - dir[1] * ex;
      if (Math.abs(denom) < 1e-12) continue;
      const t = ((a[0] - origin[0]) * ey - (a[1] - origin[1]) * ex) / denom;
      if (!(t > 1e-6) || t >= best) continue;
      const px = origin[0] + dir[0] * t;
      const py = origin[1] + dir[1] * t;
      const len2 = ex * ex + ey * ey;
      const s = ((px - a[0]) * ex + (py - a[1]) * ey) / Math.max(1e-12, len2);
      if (s < -1e-9 || s > 1 + 1e-9) continue;
      best = t;
    }
  }
  return best;
}

/** 两条平面线段的最短距离；相交时为 0（用于薄壁上的铰链倒角防穿透）。 */
function segmentDistance2D(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  const intersects = ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  if (intersects) return 0;
  const pointSegment = (p, q, r) => {
    const dx = r[0] - q[0];
    const dy = r[1] - q[1];
    const len2 = dx * dx + dy * dy;
    let t = len2 > 1e-18 ? ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (q[0] + dx * t), p[1] - (q[1] + dy * t));
  };
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

/** 切口跨度到其它环的最近距离；防止分别从外环/孔环两侧内缩时穿过薄壁把孔填住。 */
function crossRingClearance(rings, ringIndex, a, b) {
  let best = Infinity;
  for (let ri = 0; ri < rings.length; ri += 1) {
    if (ri === ringIndex) continue;
    const ring = rings[ri];
    for (let i = 0; i < ring.length; i += 1) {
      const d = segmentDistance2D(a, b, ring[i], ring[(i + 1) % ring.length]);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * 环边指向**材料内部**的单位法线。
 *
 * `normalizeRings` 保证外环 CCW、孔洞环 CW，因此“材料恒在行进方向左侧”对两种环都成立：
 * 外环的内侧是材料，孔洞环的外侧是材料，左法线 `(-dy, dx)` 一律指向材料。
 *
 * 不能用“环心方向”判断：凹多边形（U 形、带缺口的板）的环心可能落在缺口里，
 * 孔洞环的环心更是空的，都会把方向判反。
 */
function ringMaterialNormal(ring, index) {
  const n = ring.length;
  const a = ring[index];
  const b = ring[(index + 1) % n];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  return [-dy / len, dx / len];
}

/** Normalize one `bevelRimSegments` entry into a plain cut segment. */
function cutSegmentSpec(seg, fallbackAngle) {
  const raw0 = Array.isArray(seg) ? seg[0] : seg && (seg.a || seg.start);
  const raw1 = Array.isArray(seg) ? seg[1] : seg && (seg.b || seg.end);
  const a = xyPoint(raw0);
  const b = xyPoint(raw1);
  if (!a || !b) return null;
  if (!(Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9)) return null;
  const side = !Array.isArray(seg) && seg && seg.side === 'b' ? 'b' : 'a';
  const angle = Number.isFinite(Number(seg && seg.angle)) ? Number(seg.angle) : fallbackAngle;
  return { a, b, side, angle: Math.max(0, Math.min(80, angle)) };
}

/**
 * Find the ring edge a hinge segment covers. Exact endpoint matches win; a
 * segment may also lie on (part of) an edge, which is the "任意重叠段" case:
 * the returned u0/u1 are the covered span along that edge.
 */
function matchCutToRing(ring, spec, lineTol) {
  const n = ring.length;
  if (n < 3) return null;
  let best = null;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-9)) continue;
    if ((pointsEqual(p, spec.a) && pointsEqual(q, spec.b)) ||
        (pointsEqual(p, spec.b) && pointsEqual(q, spec.a))) {
      return { edge: i, u0: 0, u1: 1, dist: 0 };
    }
    const ux = dx / len;
    const uy = dy / len;
    const project = (pt) => (((pt[0] - p[0]) * ux + (pt[1] - p[1]) * uy) / len);
    const distance = (pt) => Math.abs((pt[0] - p[0]) * uy - (pt[1] - p[1]) * ux);
    const dist = Math.max(distance(spec.a), distance(spec.b));
    if (dist > lineTol) continue;
    let lo = Math.min(project(spec.a), project(spec.b));
    let hi = Math.max(project(spec.a), project(spec.b));
    if (lo < 0) lo = 0;
    if (hi > 1) hi = 1;
    if (hi - lo <= 1e-4) continue;
    const candidate = { edge: i, u0: lo, u1: hi, dist };
    if (!best || candidate.dist < best.dist - 1e-9 ||
        (Math.abs(candidate.dist - best.dist) <= 1e-9 &&
         candidate.u1 - candidate.u0 > best.u1 - best.u0)) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Build one cap ring (not just copies): cuts move vertices inward on whole
 * edges and insert two break points for partial spans, so the cap becomes a
 * notched polygon. Returns the ring plus the placed cuts and the mapping from
 * original vertex index to the new ring index.
 */
function buildCutRing(points, ringCuts, breakCuts = []) {
  const n = points.length;
  const byEdge = new Map();
  for (const cut of ringCuts) {
    if (cut.edge < 0 || cut.edge >= n) continue;
    const list = byEdge.get(cut.edge) || [];
    list.push(cut);
    byEdge.set(cut.edge, list);
  }
  for (const list of byEdge.values()) list.sort((a, b) => a.u0 - b.u0);
  // 切口在另一面上也打断了这条边：这一面不内移，但要在同样位置补顶点，
  // 否则 cap 仍是整条边、侧壁却已分成两段，会留下 T 形缝。
  const breakerByEdge = new Map();
  for (const cut of breakCuts) {
    if (cut.edge < 0 || cut.edge >= n) continue;
    const list = breakerByEdge.get(cut.edge) || [];
    list.push(cut);
    breakerByEdge.set(cut.edge, list);
  }
  for (const list of breakerByEdge.values()) list.sort((a, b) => a.u0 - b.u0);
  const vertices = points.map((p) => [p[0], p[1]]);
  for (const [edge, list] of byEdge) {
    const p = points[edge];
    const q = points[(edge + 1) % n];
    for (const cut of list) {
      if (cut.u0 <= CUT_U_EPS) {
        const base = lerpXY(p, q, cut.u0);
        vertices[edge] = [base[0] + cut.offset0[0], base[1] + cut.offset0[1]];
      }
      if (cut.u1 >= 1 - CUT_U_EPS) {
        const base = lerpXY(p, q, cut.u1);
        vertices[(edge + 1) % n] = [base[0] + cut.offset1[0], base[1] + cut.offset1[1]];
      }
    }
  }
  const out = [];
  const indexMap = new Array(n);
  const cuts = [];
  for (let i = 0; i < n; i++) {
    indexMap[i] = out.length;
    out.push(vertices[i]);
    const p = points[i];
    const q = points[(i + 1) % n];
    const own = byEdge.get(i) || [];
    const breaks = breakerByEdge.get(i) || [];
    if (own.length === 0 && breaks.length === 0) continue;
    for (const cut of own) {
      const outer0 = lerpXY(p, q, cut.u0);
      const outer1 = lerpXY(p, q, cut.u1);
      const inner0 = [outer0[0] + cut.offset0[0], outer0[1] + cut.offset0[1]];
      const inner1 = [outer1[0] + cut.offset1[0], outer1[1] + cut.offset1[1]];
      if (cut.u0 > CUT_U_EPS) out.push(outer0, inner0);
      if (cut.u1 < 1 - CUT_U_EPS) out.push(inner1, outer1);
      cuts.push({
        edge: i,
        u0: cut.u0,
        u1: cut.u1,
        inset: cut.inset,
        notchFace: cut.notchFace,
        outer0,
        outer1,
        inner0,
        inner1,
      });
    }
    for (const cut of breaks) {
      if (cut.u0 > CUT_U_EPS) out.push(lerpXY(p, q, cut.u0));
      if (cut.u1 < 1 - CUT_U_EPS) out.push(lerpXY(p, q, cut.u1));
    }
  }
  return { points: out, indexMap, cuts };
}

/**
 * Build A/B cap rings with hinge-side cut. A working hinge keeps that cap's
 * edge; the opposite cap is inset by `t * tan(angle)`. Exact ring-edge matches
 * stay one-to-one (full edge cut); a hinge that only partly overlaps a ring
 * edge inserts the two break points instead, so the cap is notched over the
 * overlapping span only.
 *
 * The returned `cuts` describe the placed hinges (span, inset, break points,
 * which cap is notched) so the side wall builder can stitch the bevel and its
 * two end wedges without assuming matching vertex counts.
 */
export function buildHingeCutRings(rings, thickness, options = {}) {
  const t = Number.isFinite(thickness) ? Math.max(0, thickness) : 0;
  const prepared = normalizeRings(rings) || [];
  const bevelRimSegments = Array.isArray(options.bevelRimSegments) ? options.bevelRimSegments : [];
  const bevelAngleDeg = Number.isFinite(Number(options.bevelAngleDeg))
    ? Math.max(0, Math.min(80, Number(options.bevelAngleDeg)))
    : 10;
  // 重叠段只要求“大致贴着这条 ring 边”，容差按厚度取，避免相邻平行边误判。
  const lineTol = Math.max(0.05, t * 0.05);
  const cutsByRing = prepared.map(() => []);
  for (const raw of bevelRimSegments) {
    const spec = cutSegmentSpec(raw, bevelAngleDeg);
    if (!spec) continue;
    let best = null;
    for (let ri = 0; ri < prepared.length; ri++) {
      const found = matchCutToRing(prepared[ri], spec, lineTol);
      if (!found) continue;
      if (!best || found.dist < best.dist - 1e-9 ||
          (Math.abs(found.dist - best.dist) <= 1e-9 &&
           found.u1 - found.u0 > best.u1 - best.u0)) {
        best = { ...found, ring: ri };
      }
    }
    if (!best) continue;
    const inset = t * Math.tan((spec.angle * Math.PI) / 180);
    if (!(inset > 1e-9)) continue;
    const ring = prepared[best.ring];
    const [nx, ny] = ringMaterialNormal(ring, best.edge);
    const n = ring.length;
    const edgeIndex = best.edge;
    const p = ring[edgeIndex];
    const q = ring[(edgeIndex + 1) % n];
    const outer0 = lerpXY(p, q, best.u0);
    const outer1 = lerpXY(p, q, best.u1);
    // 内移量钳制：切角超过局部特征宽度时切环会自交（薄壁被穿透、角点被折过去）。
    // 两个约束取小：沿材料法线的最近交点（薄壁），到相邻环顶点的距离（折角）。
    const limitFor = (point, atVertexStart, atVertexEnd) => {
      let limit = inset;
      const ray = rayHitDistance(prepared, point, [nx, ny]);
      if (Number.isFinite(ray)) limit = Math.min(limit, ray * CLAMP_TRAVEL_RATIO);
      if (atVertexStart) {
        const prev = ring[(edgeIndex - 1 + n) % n];
        limit = Math.min(limit,
          Math.hypot(point[0] - prev[0], point[1] - prev[1]) * CLAMP_TRAVEL_RATIO,
          Math.hypot(point[0] - q[0], point[1] - q[1]) * CLAMP_TRAVEL_RATIO);
      } else if (atVertexEnd) {
        const after = ring[(edgeIndex + 2) % n];
        limit = Math.min(limit,
          Math.hypot(point[0] - p[0], point[1] - p[1]) * CLAMP_TRAVEL_RATIO,
          Math.hypot(point[0] - after[0], point[1] - after[1]) * CLAMP_TRAVEL_RATIO);
      }
      return limit;
    };
    const clearance = crossRingClearance(prepared, best.ring, outer0, outer1);
    // 从两侧同时倒角的薄壁，如果各自只按本环的 1/2 距离钳制，仍可能在中线相交；
    // 用 0.45 留一条缝，避免孔环越过外环后被 earcut 当成独立外轮廓，把孔填住。
    const crossLimit = Number.isFinite(clearance) ? Math.max(0, clearance * 0.45) : Infinity;
    const inset0 = Math.min(limitFor(outer0, best.u0 <= CUT_U_EPS, false), crossLimit);
    const inset1 = Math.min(limitFor(outer1, false, best.u1 >= 1 - CUT_U_EPS), crossLimit);
    cutsByRing[best.ring].push({
      edge: best.edge,
      u0: best.u0,
      u1: best.u1,
      inset,
      notchFace: spec.side === 'a' ? 'b' : 'a',
      offset0: [nx * inset0, ny * inset0],
      offset1: [nx * inset1, ny * inset1],
    });
  }
  // 同一零件边上的相邻铰链可能给出互相重叠的区间：保留先到的那个。
  const aRings = [];
  const bRings = [];
  const indexMapA = [];
  const indexMapB = [];
  const cuts = [];
  for (let ri = 0; ri < prepared.length; ri++) {
    const kept = [];
    for (const cut of cutsByRing[ri].slice().sort((a, b) => a.u0 - b.u0)) {
      const clash = kept.some((other) => other.edge === cut.edge && cut.u0 < other.u1 - 1e-6);
      if (!clash) kept.push(cut);
    }
    const ownedByB = kept.filter((c) => c.notchFace === 'b');
    const ownedByA = kept.filter((c) => c.notchFace === 'a');
    const builtB = buildCutRing(prepared[ri], ownedByB, ownedByA);
    const builtA = buildCutRing(prepared[ri], ownedByA, ownedByB);
    aRings.push(builtA.points);
    bRings.push(builtB.points);
    indexMapA.push(builtA.indexMap);
    indexMapB.push(builtB.indexMap);
    for (const cut of builtA.cuts) cuts.push({ ring: ri, ...cut });
    for (const cut of builtB.cuts) cuts.push({ ring: ri, ...cut });
  }
  return { aRings, bRings, prepared, cuts, indexMapA, indexMapB };
}

/**
 * Closed solid: A face at z=0, B face at z=-t, rim walls in side color.
 * Caps and rims both use `buildHingeCutRings`, so a hinge bevel is a real cut
 * and all surfaces share the same boundary.
 */
export function buildThicknessGeometry(rings, thickness, colors = DEFAULT_COLORS, options = {}) {
  const t = Number.isFinite(thickness) ? Math.max(0, thickness) : 0;
  const cut = buildHingeCutRings(rings, t, options);
  const { aRings, bRings, prepared } = cut;
  if (prepared.length === 0) return { positions: [], indices: [], colors: [] };
  const triA = triangulate(aRings);
  const triB = triangulate(bRings);
  if (triA.indices.length === 0 || triB.indices.length === 0) {
    return { positions: [], indices: [], colors: [] };
  }
  const palette = resolvePalette(colors);
  const omitRimSegments = Array.isArray(options.omitRimSegments) ? options.omitRimSegments : [];
  const distXY = (a, b) => Math.hypot(Number(a[0]) - Number(b[0]), Number(a[1]) - Number(b[1]));
  const omitsRim = (a, b) => {
    for (const seg of omitRimSegments) {
      if (!Array.isArray(seg) || !Array.isArray(seg[0]) || !Array.isArray(seg[1])) continue;
      const [s0, s1] = seg;
      if ((distXY(a, s0) <= 1e-7 && distXY(b, s1) <= 1e-7) ||
          (distXY(a, s1) <= 1e-7 && distXY(b, s0) <= 1e-7)) return true;
    }
    return false;
  };
  const nA = triA.positions.length / 3;
  const nB = triB.positions.length / 3;
  const positions = [];
  const colorData = [];
  const indices = [];
  for (let i = 0; i < nA; i++) {
    positions.push(triA.positions[i * 3], triA.positions[i * 3 + 1], 0);
    colorData.push(palette.a[0], palette.a[1], palette.a[2]);
  }
  const bOffset = positions.length / 3;
  for (let i = 0; i < nB; i++) {
    positions.push(triB.positions[i * 3], triB.positions[i * 3 + 1], -t);
    colorData.push(palette.b[0], palette.b[1], palette.b[2]);
  }
  for (let i = 0; i < triA.indices.length; i += 3) {
    indices.push(triA.indices[i], triA.indices[i + 1], triA.indices[i + 2]);
  }
  for (let i = 0; i < triB.indices.length; i += 3) {
    indices.push(
      bOffset + triB.indices[i],
      bOffset + triB.indices[i + 2],
      bOffset + triB.indices[i + 1],
    );
  }
  // Side walls: every original ring edge emits its own wall strip. Whole-edge
  // cuts keep the classic one-to-one slant; a partial overlap adds the vertical
  // run, the bevel over the covered span and the two end wedges that close it.
  const { cuts, indexMapA, indexMapB } = cut;
  const cutsByRingEdge = new Map();
  for (const c of cuts) {
    const key = `${c.ring}|${c.edge}`;
    const list = cutsByRingEdge.get(key) || [];
    list.push(c);
    cutsByRingEdge.set(key, list);
  }
  for (const list of cutsByRingEdge.values()) list.sort((a, b) => a.u0 - b.u0);

  const sideColor = palette.side;
  const pushWallPoint = (p, z) => {
    positions.push(p[0], p[1], z);
    colorData.push(sideColor[0], sideColor[1], sideColor[2]);
  };
  const pushWallStrip = (points) => {
    const base = positions.length / 3;
    for (const [p, z] of points) pushWallPoint(p, z);
    for (let i = 1; i + 1 < points.length; i += 1) indices.push(base, base + i, base + i + 1);
  };
  const pointAt = (p, q, u) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];

  for (let ri = 0; ri < prepared.length; ri++) {
    const ring = prepared[ri];
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (omitsRim(ring[i], ring[j])) continue;
      const p = ring[i];
      const q = ring[j];
      const list = cutsByRingEdge.get(`${ri}|${i}`);
      if (!list || list.length === 0) {
        const a0 = aRings[ri][indexMapA[ri][i]];
        const a1 = aRings[ri][indexMapA[ri][j]];
        const b0 = bRings[ri][indexMapB[ri][i]];
        const b1 = bRings[ri][indexMapB[ri][j]];
        pushWallStrip([[b0, -t], [b1, -t], [a1, 0], [a0, 0]]);
        continue;
      }
      // 端点可能同时被相邻边的整边切角内移（多个子零件各切一条边时），
      // 这里统一取 A/B 环上的实际位置，避免侧壁端点与 cap 顶点错位开缝。
      const aStart = aRings[ri][indexMapA[ri][i]];
      const aEnd = aRings[ri][indexMapA[ri][j]];
      const bStart = bRings[ri][indexMapB[ri][i]];
      const bEnd = bRings[ri][indexMapB[ri][j]];
      let cursor = 0;
      for (const c of list) {
        const notchBottom = c.notchFace === 'b';
        const atStart = c.u0 <= CUT_U_EPS;
        const atEnd = c.u1 >= 1 - CUT_U_EPS;
        // 被切进去的那一面在 span 内移到 inner，另一面留在 outer；
        // 端点处直接用环上的实际顶点（可能同时被相邻边的整边切角内移）。
        const top0 = atStart ? aStart : (notchBottom ? c.outer0 : c.inner0);
        const top1 = atEnd ? aEnd : (notchBottom ? c.outer1 : c.inner1);
        const bot0 = atStart ? bStart : (notchBottom ? c.inner0 : c.outer0);
        const bot1 = atEnd ? bEnd : (notchBottom ? c.inner1 : c.outer1);
        if (c.u0 > cursor + CUT_U_EPS) {
          const fromTop = cursor <= CUT_U_EPS ? aStart : pointAt(p, q, cursor);
          const fromBot = cursor <= CUT_U_EPS ? bStart : pointAt(p, q, cursor);
          pushWallStrip([[fromBot, -t], [c.outer0, -t], [c.outer0, 0], [fromTop, 0]]);
        }
        // 斜面：从切口外侧边移向内移边；notchFace 决定哪一面是切进去的那面。
        pushWallStrip([[bot0, -t], [bot1, -t], [top1, 0], [top0, 0]]);
        if (c.u0 > CUT_U_EPS) {
          if (notchBottom) pushWallStrip([[c.outer0, 0], [c.outer0, -t], [c.inner0, -t]]);
          else pushWallStrip([[c.outer0, -t], [c.inner0, 0], [c.outer0, 0]]);
        }
        if (c.u1 < 1 - CUT_U_EPS) {
          if (notchBottom) pushWallStrip([[c.outer1, -t], [c.inner1, -t], [c.outer1, 0]]);
          else pushWallStrip([[c.inner1, 0], [c.outer1, -t], [c.outer1, 0]]);
        }
        cursor = c.u1;
      }
      if (cursor < 1 - CUT_U_EPS) {
        const from = pointAt(p, q, cursor);
        pushWallStrip([[from, -t], [bEnd, -t], [aEnd, 0], [from, 0]]);
      }
    }
  }
  return { positions, indices, colors: colorData };

  /** 竖直侧壁段：上下两条边 XY 相同，只在 z 上分开。 */
  function pushVerticalWall(from, to) {
    pushWallStrip([[from, -t], [to, -t], [to, 0], [from, 0]]);
  }
}

/**
 * Line-segment geometry for all ring edges (for `LineSegments`).
 * Two vertices per edge, indices in pairs.
 *
 * @param {import('./geom.js').Vec2[][]} rings
 * @returns {{ positions: number[], indices: number[] }}
 */
export function buildEdgeGeometry(rings) {
  const prepared = normalizeRings(rings);
  if (!prepared) return { positions: [], indices: [] };

  const positions = [];
  const indices = [];
  for (const ring of prepared) {
    const base = positions.length / 3;
    for (const p of ring) positions.push(p[0], p[1], 0);
    for (let j = 0; j < ring.length; j++) {
      indices.push(base + j, base + ((j + 1) % ring.length));
    }
  }
  return { positions, indices };
}
