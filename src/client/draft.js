/**
 * 草稿推断：把「手绘链 + 已完成草稿环 + 参考选取」合成一张图，找出可生成的闭环，
 * 并给每条边标注 ring / loose，供画布做「橘红实线 / 橘红虚线」两态预览。
 *
 * 纯函数：只读 state，不写 store、不碰 DOM。输出同时兼容旧
 * `buildGuideSelectionInfo` 的字段（guideOnly 模式）。
 */

const MERGE_TOLERANCE = 0.005; // 近重合顶点合并（与旧选点逻辑一致）
const MAX_GAP = 0.3;
const MIN_GAP = 0.02;

function isVec2(v) {
  return Array.isArray(v) && v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);
}

function samePoint(a, b, tolerance = 1e-9) {
  return isVec2(a) && isVec2(b) && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;
}

/** 去掉闭环末尾重复的首点，返回可循环使用的顶点序列。 */
export function openRing(ring) {
  if (!Array.isArray(ring)) return [];
  const base = ring.filter(isVec2).map((p) => [Number(p[0]), Number(p[1])]);
  if (base.length > 1 && samePoint(base[0], base[base.length - 1])) base.pop();
  return base;
}

function ringOf(points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const out = points.filter(isVec2).map((p) => [Number(p[0]), Number(p[1])]);
  if (out.length < 3) return null;
  out.push([out[0][0], out[0][1]]);
  return out;
}

/**
 * @param {object} state
 * @param {{ guideOnly?: boolean }} [options]
 */
export function buildDraftInfo(state, options = {}) {
  const guideOnly = options.guideOnly === true;
  const s = state || {};
  const guideVertices = s.vertices && typeof s.vertices === 'object' ? s.vertices : {};
  const guideSegs = s.lineSegs && typeof s.lineSegs === 'object' ? s.lineSegs : {};

  const selectedSet = new Set(
    (Array.isArray(s.selectedGuideVertexIds) ? s.selectedGuideVertexIds : [])
      .filter((id) => guideVertices[id] && guideVertices[id].guide === true),
  );
  const explicitEdges = new Set(
    (Array.isArray(s.selectedGuideEdgeIds) ? s.selectedGuideEdgeIds : [])
      .filter((id) => guideSegs[id] && guideSegs[id].guide === true),
  );
  const excludedEdges = new Set(
    Array.isArray(s.excludedGuideEdgeIds) ? s.excludedGuideEdgeIds : [],
  );

  /* ---------------- nodes ---------------- */
  const nodes = new Map(); // id -> { id, pos, guide }
  const cell = Math.max(MERGE_TOLERANCE, 1e-9);
  const buckets = new Map();
  const gridKey = (pos, dx = 0, dy = 0) =>
    `${Math.floor(pos[0] / cell) + dx}:${Math.floor(pos[1] / cell) + dy}`;
  let synthetic = 0;
  let mergedVertexCount = 0;

  function findNear(pos) {
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = buckets.get(gridKey(pos, dx, dy));
        if (!list) continue;
        for (const id of list) {
          const node = nodes.get(id);
          if (!node) continue;
          if (Math.hypot(node.pos[0] - pos[0], node.pos[1] - pos[1]) <= MERGE_TOLERANCE) return node;
        }
      }
    }
    return null;
  }

  function registerNode(id, pos, isGuide) {
    const node = { id, pos: [pos[0], pos[1]], guide: isGuide === true };
    nodes.set(id, node);
    const key = gridKey(pos);
    const list = buckets.get(key) || [];
    list.push(id);
    buckets.set(key, list);
    return node;
  }

  const guideNodeOf = new Map();
  function guideNode(vertexId) {
    if (guideNodeOf.has(vertexId)) return guideNodeOf.get(vertexId);
    const vertex = guideVertices[vertexId];
    if (!vertex || !isVec2(vertex.pos)) return null;
    const near = findNear(vertex.pos);
    let id;
    if (near) {
      if (!near.guide) {
        near.guide = true;
        mergedVertexCount += 1;
      }
      id = near.id;
    } else {
      id = `gv_${vertexId}`;
      registerNode(id, vertex.pos, true);
    }
    guideNodeOf.set(vertexId, id);
    return id;
  }

  function sketchNode(pos) {
    if (!isVec2(pos)) return null;
    const near = findNear(pos);
    if (near) {
      mergedVertexCount += 1;
      return near.id;
    }
    const id = `sk_${(synthetic += 1)}`;
    registerNode(id, pos, false);
    return id;
  }

  /* ---------------- edges ---------------- */
  const edges = []; // { a, b, sources: [{kind, ...}] }
  const edgeByKey = new Map();
  let droppedEdgeCount = 0;

  function addEdge(a, b, source) {
    if (!a || !b || a === b) {
      droppedEdgeCount += 1;
      return null;
    }
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    const existing = edgeByKey.get(key);
    if (existing) {
      existing.sources.push(source);
      return existing;
    }
    const edge = { a, b, sources: [source] };
    edgeByKey.set(key, edge);
    edges.push(edge);
    return edge;
  }

  // 参考边：显式选中的边 + 两端都被选中的推导边
  const guideEdgeCount = (() => {
    if (guideOnly) {
      for (const [id, seg] of Object.entries(guideSegs)) {
        if (!seg || seg.guide !== true) continue;
        if (excludedEdges.has(id)) continue;
        const derived = selectedSet.has(seg.a) && selectedSet.has(seg.b);
        if (!explicitEdges.has(id) && !derived) continue;
        const a = guideNode(seg.a);
        const b = guideNode(seg.b);
        addEdge(a, b, { kind: 'guide', id });
      }
    }
    return edges.length;
  })();

  // 草稿：已完成环 + 当前链 + 额外开放链
  const contourSrc = [];
  if (!guideOnly) {
    const contours = Array.isArray(s.drawContours) ? s.drawContours : [];
    contours.forEach((ring, contourIndex) => {
      const base = openRing(ring);
      if (base.length < 3) return;
      const ids = base.map(sketchNode);
      for (let i = 0; i < ids.length; i += 1) {
        const index = i;
        addEdge(ids[i], ids[(i + 1) % ids.length], { kind: 'contour', contourIndex, edgeIndex: index });
      }
      contourSrc.push({ contourIndex, ids });
    });
    const chain = Array.isArray(s.drawPoints) ? s.drawPoints : [];
    if (chain.length >= 2) {
      const ids = chain.map(sketchNode);
      for (let i = 0; i < ids.length - 1; i += 1) {
        addEdge(ids[i], ids[i + 1], { kind: 'chain', edgeIndex: i });
      }
    }
    const opens = Array.isArray(s.draftOpenChains) ? s.draftOpenChains : [];
    opens.forEach((points, chainIndex) => {
      if (!Array.isArray(points) || points.length < 2) return;
      const ids = points.map(sketchNode);
      for (let i = 0; i < ids.length - 1; i += 1) {
        addEdge(ids[i], ids[i + 1], { kind: 'open', chainIndex, edgeIndex: i });
      }
    });
  }

  // 参考边在混合模式下也要加入（否则选点和手绘无法拼合）
  if (!guideOnly) {
    for (const [id, seg] of Object.entries(guideSegs)) {
      if (!seg || seg.guide !== true) continue;
      if (excludedEdges.has(id)) continue;
      const derived = selectedSet.has(seg.a) && selectedSet.has(seg.b);
      if (!explicitEdges.has(id) && !derived) continue;
      const a = guideNode(seg.a);
      const b = guideNode(seg.b);
      addEdge(a, b, { kind: 'guide', id });
    }
  }

  const guideEdgeIds = edges
    .flatMap((edge) => edge.sources)
    .filter((source) => source.kind === 'guide')
    .map((source) => source.id);

  /* ---------------- auto-close (只认参考端点) ---------------- */
  function degreeMap(liveEdges) {
    const adjacent = new Map();
    for (const edge of liveEdges) {
      for (const id of [edge.a, edge.b]) {
        if (!adjacent.has(id)) adjacent.set(id, []);
        adjacent.get(id).push(edge);
      }
    }
    return adjacent;
  }

  let autoClosed = [];
  {
    const adjacent = degreeMap(edges);
    const openNodes = [];
    for (const [id, list] of adjacent) {
      const node = nodes.get(id);
      if (list.length === 1 && node) openNodes.push(node);
    }
    if (openNodes.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes.values()) {
        minX = Math.min(minX, node.pos[0]);
        maxX = Math.max(maxX, node.pos[0]);
        minY = Math.min(minY, node.pos[1]);
        maxY = Math.max(maxY, node.pos[1]);
      }
      const diag = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY) : 0;
      const gapTolerance = Math.min(MAX_GAP, Math.max(MIN_GAP, diag * 5e-3));
      const pairs = [];
      for (let i = 0; i < openNodes.length; i += 1) {
        for (let j = i + 1; j < openNodes.length; j += 1) {
          const gap = Math.hypot(
            openNodes[i].pos[0] - openNodes[j].pos[0],
            openNodes[i].pos[1] - openNodes[j].pos[1],
          );
          if (gap <= gapTolerance) pairs.push({ a: openNodes[i].id, b: openNodes[j].id, gap });
        }
      }
      pairs.sort((left, right) => left.gap - right.gap);
      const used = new Set();
      for (const pair of pairs) {
        if (used.has(pair.a) || used.has(pair.b)) continue;
        used.add(pair.a);
        used.add(pair.b);
        addEdge(pair.a, pair.b, { kind: 'auto' });
        autoClosed.push([pair.a, pair.b]);
      }
    }
  }

  /* ---------------- bridges ---------------- */
  const adjacency = degreeMap(edges);
  const tin = new Map();
  const low = new Map();
  const bridges = new Set();
  let timer = 0;
  const dfs = (vertexId, parentEdge) => {
    timer += 1;
    tin.set(vertexId, timer);
    low.set(vertexId, timer);
    for (const edge of adjacency.get(vertexId) || []) {
      if (parentEdge && edge === parentEdge) continue;
      const next = edge.a === vertexId ? edge.b : edge.a;
      if (!tin.has(next)) {
        dfs(next, edge);
        low.set(vertexId, Math.min(low.get(vertexId), low.get(next)));
        if (low.get(next) > tin.get(vertexId)) bridges.add(edge);
      } else {
        low.set(vertexId, Math.min(low.get(vertexId), tin.get(next)));
      }
    }
  };
  for (const id of adjacency.keys()) {
    if (!tin.has(id)) dfs(id, null);
  }

  const liveEdges = edges.filter((edge) => !bridges.has(edge));
  const bridgeEdges = edges.filter((edge) => bridges.has(edge));

  /* ---------------- components → cycles ---------------- */
  const liveAdjacency = degreeMap(liveEdges);
  const visitedEdges = new Set();
  const rings = [];
  const ringSources = [];
  const openNodes = new Set();
  const branchNodes = new Set();


  for (const startEdge of liveEdges) {
    if (visitedEdges.has(startEdge)) continue;
    // 收集这个连通分量
    const componentEdges = [];
    const componentNodes = new Set();
    const queue = [startEdge];
    visitedEdges.add(startEdge);
    while (queue.length > 0) {
      const edge = queue.pop();
      componentEdges.push(edge);
      componentNodes.add(edge.a);
      componentNodes.add(edge.b);
      for (const id of [edge.a, edge.b]) {
        for (const nextEdge of liveAdjacency.get(id) || []) {
          if (!visitedEdges.has(nextEdge)) {
            visitedEdges.add(nextEdge);
            queue.push(nextEdge);
          }
        }
      }
    }
    const allDegreeTwo = [...componentNodes].every(
      (id) => (liveAdjacency.get(id) || []).length === 2,
    );
    if (!allDegreeTwo) {
      for (const id of componentNodes) {
        const degree = (liveAdjacency.get(id) || []).length;
        if (degree === 1) openNodes.add(id);
        else if (degree > 2) branchNodes.add(id);
      }
      continue;
    }
    // 沿环走一圈（分量内所有节点度数都为 2）
    const start = componentEdges[0].a;
    const ordered = [start];
    const seenNodes = new Set([start]);
    let current = start;
    let previousEdge = null;
    const guardLimit = componentNodes.size + 2;
    for (let guard = 0; guard < guardLimit; guard += 1) {
      const candidates = (liveAdjacency.get(current) || []).filter((edge) => edge !== previousEdge);
      const nextEdge = candidates.find((edge) => {
        const other = edge.a === current ? edge.b : edge.a;
        return other === start || !seenNodes.has(other);
      });
      if (!nextEdge) break;
      const next = nextEdge.a === current ? nextEdge.b : nextEdge.a;
      previousEdge = nextEdge;
      ordered.push(next);
      if (next === start) break;
      seenNodes.add(next);
      current = next;
    }
    if (ordered[ordered.length - 1] !== start) continue;
    const unique = ordered.slice(0, -1);
    if (unique.length < 3) continue;
    const coords = unique.map((id) => {
      const node = nodes.get(id);
      return node ? [node.pos[0], node.pos[1]] : null;
    });
    if (coords.some((point) => !point)) continue;
    rings.push(ringOf(coords));
    ringSources.push(componentEdges.flatMap((edge) => edge.sources));
  }

  // 只由桥构成的开放链没有 live 分量：按全图度数补记开放端点。
  for (const [id, list] of adjacency) {
    if ((liveAdjacency.get(id) || []).length > 0) continue;
    if (list.length === 1) openNodes.add(id);
    else if (list.length > 2) branchNodes.add(id);
  }

  /* ---------------- output ---------------- */
  const ringGuideIds = new Set();
  const ringSourceList = [];
  for (const sources of ringSources) {
    for (const source of sources) {
      if (source.kind === 'guide') ringGuideIds.add(source.id);
      else if (source.kind !== 'auto') ringSourceList.push(source);
    }
  }
  const looseGuideIds = guideEdgeIds.filter((id) => !ringGuideIds.has(id));
  const ignoredGuideIds = bridgeEdges
    .flatMap((edge) => edge.sources)
    .filter((source) => source.kind === 'guide')
    .map((source) => source.id);

  const openPoints = [...openNodes].map((id) => nodes.get(id)).filter(Boolean).map((node) => node.pos.slice());
  const branchPoints = [...branchNodes].map((id) => nodes.get(id)).filter(Boolean).map((node) => node.pos.slice());

  let error = null;
  if (rings.length === 0) {
    if (guideEdgeIds.length === 0 && !hasSketchGeometry(s, guideOnly)) error = 'no-edges';
    else if (branchNodes.size > 0) error = 'branch';
    else if (openNodes.size > 0 || liveEdges.length === 0) error = 'open-chain';
    else error = 'not-closed';
  }

  return {
    ok: rings.length > 0,
    error,
    rings,
    cycles: rings,
    ringSources: ringSourceList,
    ringGuideIds: [...ringGuideIds],
    looseGuideIds,
    ignoredGuideIds,
    open: [...openNodes],
    branch: [...branchNodes],
    openPoints,
    branchPoints,
    autoClosed,
    mergedVertexCount,
    droppedEdgeCount,
    edgeCount: guideEdgeIds.length,
    selectedCount: selectedSet.size,
    selectedEdgeCount: explicitEdges.size,
    guideEdgeIds,
    edgeIds: guideEdgeIds,
    looseEdgeIds: looseGuideIds,
    ignoredEdges: ignoredGuideIds,
    ignoredEdgeCount: ignoredGuideIds.length,
    // 兼容旧字段：guideOnly 下 open/branch 即诊断
    ringsCount: rings.length,
  };
}

function hasSketchGeometry(state, guideOnly) {
  if (guideOnly) return false;
  const contours = Array.isArray(state.drawContours) ? state.drawContours : [];
  const chain = Array.isArray(state.drawPoints) ? state.drawPoints : [];
  const opens = Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
  return contours.some((ring) => Array.isArray(ring) && ring.length >= 3) ||
    chain.length >= 2 ||
    opens.some((points) => Array.isArray(points) && points.length >= 2);
}

/**
 * 从草稿里剔除「已经成为闭环」的几何，返回生成零件后应保留的草稿。
 * 手绘链按边拆分：被闭环消耗的边移除，剩余边按连续段保留。
 */
export function trimCommittedDraft(state, info) {
  const consumed = new Set();
  for (const source of info.ringSources || []) {
    if (source.kind === 'contour') consumed.add(`c:${source.contourIndex}:${source.edgeIndex}`);
    else if (source.kind === 'chain') consumed.add(`a:${source.edgeIndex}`);
    else if (source.kind === 'open') consumed.add(`o:${source.chainIndex}:${source.edgeIndex}`);
  }

  const nextContours = [];
  const nextOpenChains = [];
  const nextChainPoints = [];

  const contours = Array.isArray(state.drawContours) ? state.drawContours : [];
  contours.forEach((ring, contourIndex) => {
    const base = openRing(ring);
    if (base.length < 3) return;
    const kept = [];
    for (let i = 0; i < base.length; i += 1) {
      if (!consumed.has(`c:${contourIndex}:${i}`)) kept.push(i);
    }
    if (kept.length === base.length) {
      nextContours.push(ring);
      return;
    }
    // 去掉被消耗的边后，剩余顶点按连续段拆成开放链
    nextOpenChains.push(...runsFromRing(base, kept));
  });

  const chain = Array.isArray(state.drawPoints) ? state.drawPoints : [];
  if (chain.length >= 2) {
    const keep = [];
    for (let i = 0; i < chain.length - 1; i += 1) {
      if (!consumed.has(`a:${i}`)) keep.push(i);
    }
    const runs = runsFromEdges(chain, keep);
    if (runs.length > 0) {
      nextChainPoints.push(...runs[runs.length - 1]);
      nextOpenChains.push(...runs.slice(0, -1));
    }
  } else if (chain.length === 1) {
    nextChainPoints.push(...chain);
  }

  const opens = Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
  opens.forEach((points, chainIndex) => {
    if (!Array.isArray(points) || points.length < 2) return;
    const keep = [];
    for (let i = 0; i < points.length - 1; i += 1) {
      if (!consumed.has(`o:${chainIndex}:${i}`)) keep.push(i);
    }
    nextOpenChains.push(...runsFromEdges(points, keep));
  });

  return {
    drawContours: nextContours,
    drawPoints: nextChainPoints,
    draftOpenChains: nextOpenChains.filter((points) => Array.isArray(points) && points.length > 0),
    // v1：生成后清空参考选取（否则推导边会让下一次生成重复同一批零件）；
    // 未闭合的手绘草稿会精确保留。
    selectedGuideVertexIds: [],
    selectedGuideEdgeIds: [],
    excludedGuideEdgeIds: [],
    guideSelectionStatus: null,
  };
}

/** 环上保留的边索引 → 连续顶点段。 */
function runsFromRing(base, keptEdges) {
  const n = base.length;
  const kept = new Set(keptEdges);
  if (kept.size === 0) return [];
  let start = -1;
  for (let i = 0; i < n; i += 1) {
    if (!kept.has(i)) {
      start = i;
      break;
    }
  }
  if (start === -1) return []; // 全部被消耗：轮廓整体转成零件
  const runs = [];
  let current = null;
  let edge = (start + 1) % n;
  for (let step = 0; step < n; step += 1) {
    if (!kept.has(edge)) {
      if (current) runs.push(current);
      current = null;
    } else {
      if (!current) current = [base[edge]];
      current.push(base[(edge + 1) % n]);
    }
    edge = (edge + 1) % n;
  }
  if (current) runs.push(current);
  return runs;
}

/** 折线上保留的边索引 → 连续顶点段。 */
function runsFromEdges(points, keptEdges) {
  const runs = [];
  if (!Array.isArray(points) || points.length < 2) return runs;
  const kept = new Set(keptEdges);
  let current = null;
  for (let i = 0; i < points.length - 1; i += 1) {
    if (!kept.has(i)) {
      if (current) runs.push(current);
      current = null;
      continue;
    }
    if (!current) current = [points[i]];
    current.push(points[i + 1]);
  }
  if (current) runs.push(current);
  return runs;
}
