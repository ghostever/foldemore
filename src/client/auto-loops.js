/**
 * 框选/取边后自动推断：只使用**当前草稿里存在的参考边**作为候选，
 * 从每条边出发在候选集合内找最短闭环，命中后把该环的边移出候选队列，
 * 继续下一条，直到队列排空——因此框选/擦除改变草稿后，预览会自动重算。
 *
 * 与双击的区别：双击是用户主动从**完整参考图**补一条边所在的闭环；
 * 这里的候选集合绝不包含草稿之外的参考边。
 *
 * 纯函数，输入 state（vertices/lineSegs/drawContours/draftOpenChains/drawPoints）。
 */

function isFinitePoint(point) {
  return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

/** 收集草稿里的线段（已完成环 + 开放链 + 当前链）。 */
export function collectDraftSegments(state) {
  const segments = [];
  const push = (a, b) => {
    if (isFinitePoint(a) && isFinitePoint(b)) segments.push({ a: [a[0], a[1]], b: [b[0], b[1]] });
  };
  for (const ring of Array.isArray(state.drawContours) ? state.drawContours : []) {
    if (!Array.isArray(ring) || ring.length < 3) continue;
    for (let i = 0; i < ring.length; i += 1) push(ring[i], ring[(i + 1) % ring.length]);
  }
  for (const chain of Array.isArray(state.draftOpenChains) ? state.draftOpenChains : []) {
    if (!Array.isArray(chain)) continue;
    for (let i = 0; i + 1 < chain.length; i += 1) push(chain[i], chain[i + 1]);
  }
  const points = Array.isArray(state.drawPoints) ? state.drawPoints : [];
  for (let i = 0; i + 1 < points.length; i += 1) push(points[i], points[i + 1]);
  return segments;
}

/** 草稿坐标 → 参考线边 id（框选/取边时草稿坐标就是参考顶点坐标）。 */
export function matchDraftGuideEdges(state, segments) {
  const vertexKey = new Map();
  for (const [id, vertex] of Object.entries(state.vertices || {})) {
    if (!vertex || vertex.guide !== true || !isFinitePoint(vertex.pos)) continue;
    vertexKey.set(vertex.pos[0].toFixed(6) + ',' + vertex.pos[1].toFixed(6), id);
  }
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const edgeByPair = new Map();
  for (const [id, seg] of Object.entries(state.lineSegs || {})) {
    if (!seg || seg.guide !== true) continue;
    edgeByPair.set(pairKey(seg.a, seg.b), id);
  }
  const ordered = [];
  const seen = new Set();
  for (const segment of segments) {
    const a = vertexKey.get(segment.a[0].toFixed(6) + ',' + segment.a[1].toFixed(6));
    const b = vertexKey.get(segment.b[0].toFixed(6) + ',' + segment.b[1].toFixed(6));
    if (!a || !b || a === b) continue;
    const id = edgeByPair.get(pairKey(a, b));
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  return ordered;
}

/** 在 allowed 边集合内找包含 edgeId 的最短闭环（BFS）。 */
function findCycleInSet(state, edgeId, allowed) {
  const startSeg = state.lineSegs[edgeId];
  if (!startSeg) return null;
  const start = startSeg.a;
  const goal = startSeg.b;
  const adjacency = new Map();
  for (const id of allowed) {
    const seg = state.lineSegs[id];
    if (!seg) continue;
    if (!adjacency.has(seg.a)) adjacency.set(seg.a, []);
    if (!adjacency.has(seg.b)) adjacency.set(seg.b, []);
    adjacency.get(seg.a).push(id);
    adjacency.get(seg.b).push(id);
  }
  const parent = new Map();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const vertexId = queue.shift();
    for (const id of adjacency.get(vertexId) || []) {
      if (id === edgeId) continue;
      const seg = state.lineSegs[id];
      if (!seg) continue;
      const next = seg.a === vertexId ? seg.b : seg.a;
      if (seen.has(next)) continue;
      seen.add(next);
      parent.set(next, { vertexId, edgeId: id });
      if (next === goal) {
        const edgeIds = [edgeId];
        let cursor = goal;
        while (cursor !== start) {
          const step = parent.get(cursor);
          if (!step) return null;
          edgeIds.push(step.edgeId);
          cursor = step.vertexId;
        }
        return edgeIds.length >= 3 ? edgeIds : null;
      }
      queue.push(next);
    }
  }
  return null;
}

function orderedRing(state, edgeIds, startEdgeId) {
  const set = new Set(edgeIds);
  const incident = new Map();
  for (const id of edgeIds) {
    const seg = state.lineSegs[id];
    if (!seg) continue;
    if (!incident.has(seg.a)) incident.set(seg.a, []);
    if (!incident.has(seg.b)) incident.set(seg.b, []);
    incident.get(seg.a).push(id);
    incident.get(seg.b).push(id);
  }
  const startSeg = state.lineSegs[startEdgeId];
  if (!startSeg) return null;
  const first = startSeg.a;
  let current = startSeg.b;
  let previousEdge = startEdgeId;
  const ring = [first, current];
  let guard = 0;
  while (current !== first && guard < edgeIds.length + 2) {
    guard += 1;
    const nextId = (incident.get(current) || []).find((id) => id !== previousEdge && set.has(id));
    if (!nextId) return null;
    const seg = state.lineSegs[nextId];
    previousEdge = nextId;
    current = seg.a === current ? seg.b : seg.a;
    if (current !== first) ring.push(current);
  }
  if (ring.length < 3) return null;
  const positions = ring.map((vid) => {
    const vertex = state.vertices[vid];
    return vertex && isFinitePoint(vertex.pos) ? [vertex.pos[0], vertex.pos[1]] : null;
  });
  return positions.some((pos) => !pos) ? null : positions;
}

/**
 * 从草稿里的参考边推断所有最小闭环（候选 = 草稿中存在的边）。
 * @returns {{rings: number[][][], edgeIds: string[], candidateCount: number}}
 */
export function buildDraftAutoLoops(state) {
  const segments = collectDraftSegments(state || {});
  if (segments.length === 0) return { rings: [], edgeIds: [], candidateCount: 0 };
  const candidates = matchDraftGuideEdges(state, segments);
  if (candidates.length < 3) return { rings: [], edgeIds: [], candidateCount: candidates.length };
  const allowed = new Set(candidates);
  const queue = candidates.slice();
  const rings = [];
  const usedEdgeIds = new Set();
  const seenCycles = new Set();
  while (queue.length > 0) {
    const edgeId = queue.shift();
    const cycle = findCycleInSet(state, edgeId, allowed);
    if (!cycle) continue;
    const key = cycle.slice().sort().join('|');
    if (seenCycles.has(key)) continue;
    const ring = orderedRing(state, cycle, edgeId);
    if (!ring) continue;
    seenCycles.add(key);
    rings.push(ring);
    for (const id of cycle) usedEdgeIds.add(id);
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      if (cycle.includes(queue[i])) queue.splice(i, 1);
    }
  }
  return { rings, edgeIds: [...usedEdgeIds], candidateCount: candidates.length };
}

/** 去掉闭合重复点/连续重复点，得到规范环。 */
function cleanRing(ring) {
  if (!Array.isArray(ring)) return null;
  const points = [];
  for (const point of ring) {
    if (!isFinitePoint(point)) continue;
    const next = [point[0], point[1]];
    const last = points[points.length - 1];
    if (last && Math.hypot(last[0] - next[0], last[1] - next[1]) < 1e-9) continue;
    points.push(next);
  }
  if (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) points.pop();
  }
  return points.length >= 3 ? points : null;
}

/** 环的规范签名，用于把预览环与草稿环去重。 */
export function ringSignature(ring) {
  const points = cleanRing(ring);
  if (!points) return '';
  return points
    .map((point) => `${Number(point[0]).toFixed(6)},${Number(point[1]).toFixed(6)}`)
    .sort()
    .join('|');
}

/** 合并多组环并按坐标签名去重（保持首次出现顺序）。 */
export function uniqueRings(...groups) {
  const seen = new Set();
  const result = [];
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const ring of group) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const cleaned = cleanRing(ring);
      if (!cleaned) continue;
      const key = ringSignature(cleaned);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

function pointInPolygon(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = ((yi > point[1]) !== (yj > point[1])) &&
      (point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 环的标注锚点：优先多边形质心，质心落在环外时回退包围盒中心。 */
export function ringAnchor(ring) {
  const points = cleanRing(ring);
  if (!points) return null;
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a[0] * b[1] - b[0] * a[1];
    area += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  if (Math.abs(area) > 1e-12) {
    cx /= 3 * area;
    cy /= 3 * area;
    if (pointInPolygon([cx, cy], points)) return [cx, cy];
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  const center = [(minX + maxX) / 2, (minY + maxY) / 2];
  if (pointInPolygon(center, points)) return center;
  // 凹形：质心和包围盒中心都可能在形外，按网格采样找一个内点。
  for (const steps of [6, 12, 24]) {
    for (let ix = 1; ix < steps; ix += 1) {
      for (let iy = 1; iy < steps; iy += 1) {
        const sample = [minX + ((maxX - minX) * ix) / steps, minY + ((maxY - minY) * iy) / steps];
        if (pointInPolygon(sample, points)) return sample;
      }
    }
  }
  return [points[0][0], points[0][1]];
}

/** 每个待生成零件（even-odd 分组）取外环锚点，返回 1 基编号。 */
export function partLabelAnchors(groups) {
  if (!Array.isArray(groups)) return [];
  const anchors = [];
  groups.forEach((group, index) => {
    const outer = Array.isArray(group) ? group[0] : null;
    if (!Array.isArray(outer) || outer.length < 3) return;
    const anchor = ringAnchor(outer);
    if (!anchor) return;
    anchors.push({ x: anchor[0], y: anchor[1], index: index + 1 });
  });
  return anchors;
}
