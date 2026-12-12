/**
 * 参考线图整理（SVG 导入时 / 「优化参考线」按钮）：
 *
 * 1. **贴合拆分**：线段 AC 中间恰好有另一个线段的端点 B（目测共线、但导出坐标可能差一点点），
 *    在 B 处把 AC 拆成 AB + BC，让图拓扑和视觉一致（环查找能接上）。
 * 2. **共线合并**：一根线上多余的中间点（度恰好为 2，且两条相邻边共线/直通）合并掉，
 *    段数/顶点数下降；度 ≥ 3 的 T 形/分叉点即使共线也保留。
 *
 * 顺序必须是「先拆后并」：先拆不会丢接点；若先合并，一个同时也被别的线穿过的
 * 共线度 2 点会被并掉，导致那条线失去可拆的接点。
 *
 * 纯函数：输入/输出均为 `{ vertices: {id:{id,pos:[x,y]}}, lineSegs: {id:{id,a,b}} }`，
 * 不依赖 store，方便单测。
 */

/** 共线合并：允许偏离直线的最大角度（度）。0.5° 只会吃到“真直通”的点。 */
export const GUIDE_MERGE_ANGLE_DEG = 0.5;
/** 贴合拆分：容差相对整张图的包围盒对角线比例。 */
export const GUIDE_SPLIT_REL_TOL = 1.5e-4;
export const GUIDE_SPLIT_MIN_TOL = 0.005;
export const GUIDE_SPLIT_MAX_TOL = 5;
/** 近重合顶点焊接：容差更小（相对 bbox 对角线），避免把曲线上的相邻采样点焊掉。 */
export const GUIDE_WELD_REL_TOL = 2e-5;
export const GUIDE_WELD_MIN_TOL = 1e-4;
export const GUIDE_WELD_MAX_TOL = 1;

function edgeKey(a, b) {
  return a < b ? a + '\n' + b : b + '\n' + a;
}

function bboxDiagonal(positions) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pos of positions.values()) {
    if (!pos) continue;
    if (pos[0] < minX) minX = pos[0];
    if (pos[0] > maxX) maxX = pos[0];
    if (pos[1] < minY) minY = pos[1];
    if (pos[1] > maxY) maxY = pos[1];
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return 0;
  return Math.hypot(maxX - minX, maxY - minY);
}

/**
 * @param {{vertices: Record<string, {id?: string, pos: number[]}>, lineSegs: Record<string, {id?: string, a: string, b: string}>}} graph
 * @param {{tolerance?: number, mergeAngleDeg?: number}} [options]
 * @returns {{graph: {vertices: Record<string, {id: string, pos: number[]}>, lineSegs: Record<string, {id: string, a: string, b: string}>}, stats: object}}
 */
export function normalizeGuideGraph(graph, options = {}) {
  const stats = {
    inputVertices: 0,
    inputSegments: 0,
    splitCuts: 0,
    weldedVertices: 0,
    mergedVertices: 0,
    removedDuplicates: 0,
    removedDegenerate: 0,
    outputVertices: 0,
    outputSegments: 0,
  };

  const verts = new Map();
  for (const [id, vertex] of Object.entries((graph && graph.vertices) || {})) {
    const pos = vertex && Array.isArray(vertex.pos) ? vertex.pos : null;
    if (!pos) continue;
    const x = Number(pos[0]);
    const y = Number(pos[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    verts.set(String(id), [x, y]);
  }
  let serial = 0;
  let edges = [];
  for (const seg of Object.values((graph && graph.lineSegs) || {})) {
    if (!seg) continue;
    const a = String(seg.a);
    const b = String(seg.b);
    if (!verts.has(a) || !verts.has(b) || a === b) {
      stats.removedDegenerate += 1;
      continue;
    }
    edges.push({ id: 'e' + (serial++), a, b });
  }
  stats.inputVertices = verts.size;
  stats.inputSegments = edges.length;

  const diagonal = bboxDiagonal(verts);
  const tolerance =
    Number.isFinite(options.tolerance) && options.tolerance > 0
      ? options.tolerance
      : Math.min(GUIDE_SPLIT_MAX_TOL, Math.max(GUIDE_SPLIT_MIN_TOL, diagonal * GUIDE_SPLIT_REL_TOL));
  const mergeAngleDeg = Number.isFinite(options.mergeAngleDeg) && options.mergeAngleDeg >= 0
    ? options.mergeAngleDeg
    : GUIDE_MERGE_ANGLE_DEG;
  const mergeAngleRad = (mergeAngleDeg * Math.PI) / 180;
  const weldTolerance =
    Number.isFinite(options.weldTolerance) && options.weldTolerance > 0
      ? options.weldTolerance
      : Math.min(GUIDE_WELD_MAX_TOL, Math.max(GUIDE_WELD_MIN_TOL, diagonal * GUIDE_WELD_REL_TOL));

  /* ---------------- 0) 近重合顶点焊接：端点只差一点点（不同线段）直接并成一个 ---------------- */
  // 只合并「本来没有边相连」的顶点：同一段曲线上的相邻采样点已有边，不会被焊接。
  {
    const ids = [...verts.keys()];
    const parent = new Map(ids.map((id) => [id, id]));
    const find = (id) => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root);
      while (parent.get(id) !== root) {
        const next = parent.get(id);
        parent.set(id, root);
        id = next;
      }
      return root;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return false;
      parent.set(rb, ra);
      return true;
    };
    const connected = new Set(edges.map((edge) => edgeKey(edge.a, edge.b)));
    // 相邻/隔一个点的折线点（曲线采样链）不焊接：它们属于同一段曲线，只是很密。
    const neighborSet = new Map();
    for (const edge of edges) {
      if (!neighborSet.has(edge.a)) neighborSet.set(edge.a, new Set());
      if (!neighborSet.has(edge.b)) neighborSet.set(edge.b, new Set());
      neighborSet.get(edge.a).add(edge.b);
      neighborSet.get(edge.b).add(edge.a);
    }
    const sharesNeighbor = (a, b) => {
      const sa = neighborSet.get(a);
      const sb = neighborSet.get(b);
      if (!sa || !sb) return false;
      const small = sa.size <= sb.size ? sa : sb;
      const large = small === sa ? sb : sa;
      for (const id of small) if (large.has(id)) return true;
      return false;
    };
    const cell = Math.max(weldTolerance, 1e-9);
    const grid = new Map();
    const cellKey = (x, y) => Math.floor(x / cell) + ':' + Math.floor(y / cell);
    for (const id of ids) {
      const pos = verts.get(id);
      const key = cellKey(pos[0], pos[1]);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(id);
    }
    for (const id of ids) {
      const pos = verts.get(id);
      const ix = Math.floor(pos[0] / cell);
      const iy = Math.floor(pos[1] / cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const list = grid.get((ix + dx) + ':' + (iy + dy));
          if (!list) continue;
          for (const other of list) {
            if (other === id) continue;
            if (connected.has(edgeKey(id, other))) continue; // 已经有边相连，不焊
            if (sharesNeighbor(id, other)) continue; // 隔一个点的同链采样，不焊
            const otherPos = verts.get(other);
            if (!otherPos) continue;
            if (Math.hypot(pos[0] - otherPos[0], pos[1] - otherPos[1]) > weldTolerance) continue;
            if (union(id, other)) stats.weldedVertices += 1;
          }
        }
      }
    }
    if (stats.weldedVertices > 0) {
      const remapped = [];
      for (const edge of edges) {
        const a = find(edge.a);
        const b = find(edge.b);
        if (a === b) {
          stats.removedDegenerate += 1;
          continue;
        }
        remapped.push({ id: edge.id, a, b });
      }
      edges = remapped;
      for (const id of [...verts.keys()]) {
        const root = find(id);
        if (root !== id) verts.delete(id);
      }
    }
  }

  /* ---------------- 1) 贴合拆分：在线段内部的其它顶点处切开 ---------------- */
  // 顶点摊平成数组（避免在 O(段×点) 的循环里走 Map/对象，纯 JS 数字循环快很多）。
  const vertexIds = [...verts.keys()];
  const vertexCount = vertexIds.length;
  const vertexX = new Float64Array(vertexCount);
  const vertexY = new Float64Array(vertexCount);
  const vertexIndex = new Map();
  for (let i = 0; i < vertexCount; i += 1) {
    const id = vertexIds[i];
    const pos = verts.get(id);
    vertexX[i] = pos[0];
    vertexY[i] = pos[1];
    vertexIndex.set(id, i);
  }
  const cutsByEdge = new Map();
  for (const edge of edges) {
    const A = verts.get(edge.a);
    const B = verts.get(edge.b);
    if (!A || !B) continue;
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy;
    if (!(len2 > 1e-18)) continue;
    const len = Math.sqrt(len2);
    const minX = Math.min(A[0], B[0]) - tolerance;
    const maxX = Math.max(A[0], B[0]) + tolerance;
    const minY = Math.min(A[1], B[1]) - tolerance;
    const maxY = Math.max(A[1], B[1]) + tolerance;
    const skipA = vertexIndex.get(edge.a);
    const skipB = vertexIndex.get(edge.b);
    const cuts = [];
    for (let i = 0; i < vertexCount; i += 1) {
      if (i === skipA || i === skipB) continue;
      const x = vertexX[i];
      const y = vertexY[i];
      if (x < minX || x > maxX || y < minY || y > maxY) continue;
      const px = x - A[0];
      const py = y - A[1];
      const t = (px * dx + py * dy) / len2;
      if (!(t > 0) || !(t < 1)) continue;
      const along = t * len;
      if (along <= tolerance || len - along <= tolerance) continue;
      const perpendicular = Math.abs(px * dy - py * dx) / len;
      if (perpendicular > tolerance) continue;
      cuts.push({ t, vid: vertexIds[i] });
    }
    if (cuts.length > 0) {
      cuts.sort((left, right) => left.t - right.t);
      cutsByEdge.set(edge, cuts);
    }
  }

  const seen = new Set();
  const rebuilt = [];
  const pushEdge = (a, b) => {
    if (!a || !b || a === b) return;
    const key = edgeKey(a, b);
    if (seen.has(key)) {
      stats.removedDuplicates += 1;
      return;
    }
    seen.add(key);
    rebuilt.push({ id: 'e' + (serial++), a, b });
  };
  for (const edge of edges) {
    const cuts = cutsByEdge.get(edge);
    if (!cuts) {
      pushEdge(edge.a, edge.b);
      continue;
    }
    stats.splitCuts += cuts.length;
    let previous = edge.a;
    for (const cut of cuts) {
      pushEdge(previous, cut.vid);
      previous = cut.vid;
    }
    pushEdge(previous, edge.b);
  }
  edges = rebuilt;

  /* ---------------- 2) 共线合并：度 2 且直通的点并掉 ---------------- */
  // 维护邻接表 + 边 key 集合，只把受影响的邻居重新入队（避免每次合并全表重建）。
  const adjacency = new Map();
  const edgeKeys = new Set();
  const addToAdjacency = (edge) => {
    if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
    if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
    adjacency.get(edge.a).push(edge);
    adjacency.get(edge.b).push(edge);
  };
  const removeFromAdjacency = (edge) => {
    for (const vid of [edge.a, edge.b]) {
      const list = adjacency.get(vid);
      if (!list) continue;
      const index = list.indexOf(edge);
      if (index >= 0) list.splice(index, 1);
    }
  };
  for (const edge of edges) {
    addToAdjacency(edge);
    edgeKeys.add(edgeKey(edge.a, edge.b));
  }
  const queue = [];
  const queued = new Set();
  const enqueue = (vid) => {
    if (!vid || queued.has(vid)) return;
    queued.add(vid);
    queue.push(vid);
  };
  for (const [vid, list] of adjacency) {
    if (list.length === 2) enqueue(vid);
  }
  while (queue.length > 0) {
    const vid = queue.pop();
    queued.delete(vid);
    const list = adjacency.get(vid);
    if (!list || list.length !== 2) continue;
    const [edgeA, edgeB] = list;
    const nextA = edgeA.a === vid ? edgeA.b : edgeA.a;
    const nextB = edgeB.a === vid ? edgeB.b : edgeB.a;
    if (!nextA || !nextB || nextA === nextB) continue;
    const P = verts.get(nextA);
    const V = verts.get(vid);
    const Q = verts.get(nextB);
    if (!P || !V || !Q) continue;
    const ax = P[0] - V[0];
    const ay = P[1] - V[1];
    const bx = Q[0] - V[0];
    const by = Q[1] - V[1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (!(la > 1e-12) || !(lb > 1e-12)) continue;
    const dot = ax * bx + ay * by;
    if (dot >= 0) continue; // 同向/折返，不是直通
    const deviation = Math.atan2(Math.abs(ax * by - ay * bx), -dot);
    if (deviation > mergeAngleRad) continue;
    const key = edgeKey(nextA, nextB);
    if (edgeKeys.has(key)) continue; // 已有一条 A-B，合并会制造重边
    removeFromAdjacency(edgeA);
    removeFromAdjacency(edgeB);
    edgeKeys.delete(edgeKey(edgeA.a, edgeA.b));
    edgeKeys.delete(edgeKey(edgeB.a, edgeB.b));
    adjacency.delete(vid);
    const merged = { id: 'e' + (serial++), a: nextA, b: nextB };
    addToAdjacency(merged);
    edgeKeys.add(key);
    verts.delete(vid);
    stats.mergedVertices += 1;
    enqueue(nextA);
    enqueue(nextB);
  }
  {
    const seen = new Set();
    const mergedEdges = [];
    for (const list of adjacency.values()) {
      for (const edge of list) {
        if (seen.has(edge.id)) continue;
        seen.add(edge.id);
        mergedEdges.push(edge);
      }
    }
    edges = mergedEdges;
  }

  /* ---------------- 输出 ---------------- */
  const used = new Set();
  for (const edge of edges) {
    used.add(edge.a);
    used.add(edge.b);
  }
  for (const vid of [...verts.keys()]) {
    if (!used.has(vid)) verts.delete(vid);
  }

  const outVertices = {};
  for (const [vid, pos] of verts) {
    outVertices[vid] = { id: vid, pos: [pos[0], pos[1]] };
  }
  const outSegs = {};
  for (const edge of edges) {
    outSegs[edge.id] = { id: edge.id, a: edge.a, b: edge.b };
  }
  stats.outputVertices = verts.size;
  stats.outputSegments = edges.length;
  return { graph: { vertices: outVertices, lineSegs: outSegs }, stats };
}
