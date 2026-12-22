/**
 * 装配推定：在子件 A 的轮廓边里，找与父件 B 相邻的边作为铰链。
 *
 * 优先级：
 * 1. 共边/共线重叠：取重叠最长的 A 边（并列时取离 B 中心更近的）；
 * 2. 最近边：无共边时，取 A 边到 B 边界距离最小者；
 * 3. 距离超过容差 → 推定失败（不自动绑定）。
 *
 * 纯函数，只依赖 2D 模型数据（vertices/lineSegs/parts）。
 */
import { pointSegDistance, segSegIntersection, centroid } from './geom.js';

function segmentsOfPart(part, vertices, lineSegs) {
  const segments = [];
  const seen = new Set();
  for (const edgeId of Array.isArray(part && part.edgeIds) ? part.edgeIds : []) {
    const seg = lineSegs && lineSegs[edgeId];
    if (!seg || seen.has(edgeId)) continue;
    const va = vertices && vertices[seg.a];
    const vb = vertices && vertices[seg.b];
    if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
    seen.add(edgeId);
    segments.push({ edgeId, a: [va.pos[0], va.pos[1]], b: [vb.pos[0], vb.pos[1]] });
  }
  return segments;
}

function segmentDistance(a, b, c, d) {
  if (segSegIntersection(a, b, c, d)) return 0;
  return Math.min(
    pointSegDistance(a, c, d),
    pointSegDistance(b, c, d),
    pointSegDistance(c, a, b),
    pointSegDistance(d, a, b),
  );
}

function collinearOverlap(a, b, c, d, tolerance) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const length = Math.hypot(abx, aby);
  if (!(length > 1e-12)) return 0;
  const d1 = Math.abs((c[0] - a[0]) * aby - (c[1] - a[1]) * abx) / length;
  const d2 = Math.abs((d[0] - a[0]) * aby - (d[1] - a[1]) * abx) / length;
  if (d1 > tolerance || d2 > tolerance) return 0;
  const project = (p) => ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / (length * length);
  const tc = project(c);
  const td = project(d);
  const lo = Math.max(0, Math.min(tc, td));
  const hi = Math.min(1, Math.max(tc, td));
  return Math.max(0, (hi - lo) * length);
}

function partCenter(part, vertices) {
  const points = [];
  for (const ring of Array.isArray(part && part.rings) ? part.rings : []) {
    for (const point of ring || []) {
      if (Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
        points.push([point[0], point[1]]);
      }
    }
  }
  return points.length ? centroid(points) : [0, 0];
}

/**
 * @param {object} childPart
 * @param {object} parentPart
 * @param {Record<string, {pos:number[]}>} vertices
 * @param {Record<string, {a:string,b:string}>} lineSegs
 * @param {{maxNearestRatio?: number}} [options]
 * @returns {{ok:boolean, edgeId?:string, mode?:'shared'|'nearest', overlap?:number, distance?:number, reason?:string}}
 */
export function inferAssemblyHinge(childPart, parentPart, vertices, lineSegs, options = {}) {
  const childEdges = segmentsOfPart(childPart, vertices, lineSegs);
  const parentEdges = segmentsOfPart(parentPart, vertices, lineSegs);
  if (childEdges.length === 0) return { ok: false, reason: 'child-no-edges' };
  if (parentEdges.length === 0) return { ok: false, reason: 'parent-no-edges' };

  const parentCenter = partCenter(parentPart, vertices);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const edge of parentEdges) {
    minX = Math.min(minX, edge.a[0], edge.b[0]);
    minY = Math.min(minY, edge.a[1], edge.b[1]);
    maxX = Math.max(maxX, edge.a[0], edge.b[0]);
    maxY = Math.max(maxY, edge.a[1], edge.b[1]);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  const collinearTolerance = Math.max(1e-6, diagonal * 1e-4);
  const overlapTolerance = Math.max(1e-6, diagonal * 1e-4);
  const maxNearestRatio = Number.isFinite(options.maxNearestRatio) && options.maxNearestRatio > 0
    ? options.maxNearestRatio
    : 0.02;
  const nearestTolerance = Math.max(1e-6, diagonal * maxNearestRatio);

  let bestShared = null;
  for (const childEdge of childEdges) {
    for (const parentEdge of parentEdges) {
      const overlap = collinearOverlap(childEdge.a, childEdge.b, parentEdge.a, parentEdge.b, collinearTolerance);
      if (overlap <= overlapTolerance) continue;
      const mid = [
        (childEdge.a[0] + childEdge.b[0]) / 2,
        (childEdge.a[1] + childEdge.b[1]) / 2,
      ];
      const centerDistance = Math.hypot(mid[0] - parentCenter[0], mid[1] - parentCenter[1]);
      if (
        !bestShared ||
        overlap > bestShared.overlap + 1e-9 ||
        (Math.abs(overlap - bestShared.overlap) <= 1e-9 && centerDistance < bestShared.centerDistance)
      ) {
        bestShared = { edgeId: childEdge.edgeId, overlap, centerDistance };
      }
    }
  }
  if (bestShared) {
    return { ok: true, edgeId: bestShared.edgeId, mode: 'shared', overlap: bestShared.overlap };
  }

  let bestNearest = null;
  for (const childEdge of childEdges) {
    let distance = Infinity;
    for (const parentEdge of parentEdges) {
      distance = Math.min(distance, segmentDistance(childEdge.a, childEdge.b, parentEdge.a, parentEdge.b));
    }
    const mid = [(childEdge.a[0] + childEdge.b[0]) / 2, (childEdge.a[1] + childEdge.b[1]) / 2];
    const centerDistance = Math.hypot(mid[0] - parentCenter[0], mid[1] - parentCenter[1]);
    if (
      !bestNearest ||
      distance < bestNearest.distance - 1e-9 ||
      (Math.abs(distance - bestNearest.distance) <= 1e-9 && centerDistance < bestNearest.centerDistance)
    ) {
      bestNearest = { edgeId: childEdge.edgeId, distance, centerDistance };
    }
  }
  if (bestNearest && bestNearest.distance <= nearestTolerance) {
    return { ok: true, edgeId: bestNearest.edgeId, mode: 'nearest', distance: bestNearest.distance };
  }
  return { ok: false, reason: 'not-adjacent' };
}
