import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { normalizeGuideGraph } from '../../src/core/guide-clean.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const store = () => createStore({ initialState: createState() });

/** 用命名点构造一个 guide 图，方便断言。 */
function makeGraph(points, segments) {
  const vertices = {};
  for (const [name, x, y] of points) vertices[name] = { id: name, pos: [x, y] };
  const lineSegs = {};
  segments.forEach(([a, b], index) => {
    lineSegs['s' + index] = { id: 's' + index, a, b };
  });
  return { vertices, lineSegs };
}

const segPairs = (graph) =>
  Object.values(graph.lineSegs)
    .map((seg) => [seg.a, seg.b].sort().join('-'))
    .sort();

test('共线合并：同一直线上度 2 的多余点被移除，拐角保留', () => {
  const graph = makeGraph(
    [
      ['A', 0, 0],
      ['M', 20, 0],
      ['N', 40, 0],
      ['B', 60, 0],
      ['C', 60, 60],
    ],
    [
      ['A', 'M'],
      ['M', 'N'],
      ['N', 'B'],
      ['B', 'C'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph);
  assert.equal(stats.mergedVertices, 2, 'M、N 应被合并');
  assert.deepEqual(segPairs(out), ['A-B', 'B-C']);
  assert.ok(out.vertices.B, '拐角 B 必须保留');
  assert.ok(!out.vertices.M && !out.vertices.N);
});

test('共线合并：T 形/分叉点即使共线也保留', () => {
  const graph = makeGraph(
    [
      ['A', 0, 0],
      ['M', 30, 0],
      ['B', 60, 0],
      ['C', 30, 40],
    ],
    [
      ['A', 'M'],
      ['M', 'B'],
      ['M', 'C'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph);
  assert.equal(stats.mergedVertices, 0);
  assert.ok(out.vertices.M, '度 3 的 T 点必须保留');
  assert.equal(Object.keys(out.lineSegs).length, 3);
});

test('近重合顶点焊接：不同线段的端点只差一点点会并成一个', () => {
  const graph = makeGraph(
    [
      ['A', 0, 0],
      ['B', 100, 0],
      ['B2', 100.01, 0.01],
      ['C', 100, 100],
    ],
    [
      ['A', 'B'],
      ['B2', 'C'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph, { tolerance: 0.05, weldTolerance: 0.05 });
  assert.equal(stats.weldedVertices, 1, 'B 与 B2 应焊成一个点');
  assert.equal(Object.keys(out.lineSegs).length, 2, '仍然是两条边');
  const ids = Object.keys(out.vertices);
  assert.equal(ids.length, 3, '只剩 A、B(或B2)、C 三个点');
});

test('近重合焊接：已经有边相连的相邻点不焊（保护曲线采样）', () => {
  const graph = makeGraph(
    [
      ['A', 0, 0],
      ['B', 0.01, 0.01],
      ['C', 0.02, 0],
    ],
    [
      ['A', 'B'],
      ['B', 'C'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph, {
    tolerance: 0.05,
    weldTolerance: 0.05,
    mergeAngleDeg: 0,
  });
  assert.equal(stats.weldedVertices, 0, '同一折线上的相邻点不能焊');
  assert.equal(Object.keys(out.vertices).length, 3);
});

test('贴合拆分：长边中间搭着别的端点（略偏离直线）会被拆开', () => {
  const graph = makeGraph(
    [
      ['A', -100, 0],
      ['C', 100, 0],
      ['B', 0, 0.01],
      ['E', 0, 100],
    ],
    [
      ['A', 'C'],
      ['E', 'B'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph, { tolerance: 0.05 });
  assert.equal(stats.splitCuts, 1);
  assert.deepEqual(segPairs(out), ['A-B', 'B-C', 'B-E']);
  assert.equal(out.vertices.B.pos[1], 0.01, '拆点用原顶点坐标，不强行拉回直线');
});

test('贴合拆分：超出容差不拆', () => {
  const graph = makeGraph(
    [
      ['A', -100, 0],
      ['C', 100, 0],
      ['B', 0, 5],
      ['E', 0, 100],
    ],
    [
      ['A', 'C'],
      ['E', 'B'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph, { tolerance: 0.05 });
  assert.equal(stats.splitCuts, 0);
  assert.deepEqual(segPairs(out), ['A-C', 'B-E']);
});

test('先拆后并：自身度 2 共线、但被另一条线穿过的点会保留', () => {
  const graph = makeGraph(
    [
      ['P', -50, 0],
      ['B', 0, 0],
      ['Q', 50, 0],
      ['R', 0, -50],
      ['S', 0, 50],
    ],
    [
      ['P', 'B'],
      ['B', 'Q'],
      ['R', 'S'],
    ],
  );
  const { graph: out, stats } = normalizeGuideGraph(graph, { tolerance: 0.05 });
  assert.equal(stats.splitCuts, 1, 'R-S 应在 B 处拆开');
  assert.equal(stats.mergedVertices, 0, 'B 变成度 4 交叉点，不能合并');
  assert.deepEqual(segPairs(out), ['B-P', 'B-Q', 'B-R', 'B-S']);
});

function importSvg(text) {
  const st = store();
  const result = st.actions.importSvgText(text, 'test.svg');
  assert.equal(result.ok, true);
  return st;
}

test('导入 SVG：近重合的角点会被焊上，矩形能成环', () => {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 150 150">',
    '<line x1="0" y1="0" x2="100" y2="0"/>',
    '<line x1="100.01" y1="0.01" x2="100" y2="100"/>',
    '<line x1="100" y1="100.01" x2="0" y2="100"/>',
    '<line x1="-0.01" y1="100" x2="0" y2="0"/>',
    '</svg>',
  ].join('');
  const st = importSvg(svg);
  const ids = Object.keys(st.get().lineSegs);
  for (const id of ids) st.actions.toggleGuideEdgeSelection(id);
  const info = st.actions.guideSelectionInfo();
  assert.equal(info.ok, true, '近重合角点焊上后应能成环');
  assert.equal(info.cycles.length, 1);
});

test('导入 SVG：矩形长边被中间点打断后，选线推测能成环', () => {
  // 视觉矩形 B-C-D-E；A-C 是一条长线，B 落在 A-C 中间（略偏离 0.01）
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -150 400 400">',
    '<line x1="-100" y1="0" x2="100" y2="0"/>', // A -> C
    '<line x1="100" y1="0" x2="100" y2="100"/>', // C -> D
    '<line x1="100" y1="100" x2="0" y2="100"/>', // D -> E
    '<line x1="0" y1="100" x2="0" y2="0.01"/>', // E -> B（B 在世界坐标里比长边低 0.01）
    '</svg>',
  ].join('');
  const st = importSvg(svg);
  const state = st.get();
  assert.equal(state.lineSegs && Object.values(state.lineSegs).filter((s) => s.guide).length, 5, '长边应被拆成两段');
  const ids = Object.keys(state.lineSegs).filter((id) => state.lineSegs[id].guide);
  for (const id of ids) st.actions.toggleGuideEdgeSelection(id);
  const info = st.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 1, '应得到一个闭环');
  assert.ok(info.ignoredEdgeCount >= 1, '长边剩余的一截作为悬边被忽略');
});

test('导入 SVG：端点离得太远时仍不闭合（容差边界）', () => {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -150 400 400">',
    '<line x1="-100" y1="0" x2="100" y2="0"/>',
    '<line x1="100" y1="0" x2="100" y2="100"/>',
    '<line x1="100" y1="100" x2="0" y2="100"/>',
    '<line x1="0" y1="100" x2="0" y2="20"/>', // 世界坐标里与长边相距 20，超过容差
    '</svg>',
  ].join('');
  const st = importSvg(svg);
  const ids = Object.keys(st.get().lineSegs);
  for (const id of ids) st.actions.toggleGuideEdgeSelection(id);
  const info = st.actions.guideSelectionInfo();
  assert.equal(info.ok, false);
  assert.equal(info.error, 'open-chain');
});

test('导入 SVG：同一根线多余的点会被合并（拾取整条边）', () => {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 400 400">',
    '<polyline points="0,0 50,0 100,0 150,0 200,0 200,100"/>',
    '</svg>',
  ].join('');
  const st = importSvg(svg);
  const state = st.get();
  const guides = Object.values(state.lineSegs).filter((s) => s.guide);
  assert.equal(guides.length, 2, '5 段直线 + 拐角应合并成 2 段');
  assert.equal(Object.values(state.vertices).filter((v) => v.guide).length, 3, '只剩起点/拐点/终点');
});

test('optimizeGuideLayer：整理已有参考线（可撤销）', () => {
  // 直接构造“带多余共线点”的 guide 图，模拟老项目
  const state = createState();
  state.vertices = {
    A: { id: 'A', pos: [0, 0], guide: true },
    M: { id: 'M', pos: [50, 0], guide: true },
    B: { id: 'B', pos: [100, 0], guide: true },
    C: { id: 'C', pos: [100, 100], guide: true },
  };
  state.lineSegs = {
    s1: { id: 's1', a: 'A', b: 'M', guide: true },
    s2: { id: 's2', a: 'M', b: 'B', guide: true },
    s3: { id: 's3', a: 'B', b: 'C', guide: true },
  };
  const st = createStore({ initialState: state });
  const result = st.actions.optimizeGuideLayer();
  assert.equal(result.ok, true);
  assert.equal(result.stats.mergedVertices, 1);
  const after = st.get();
  assert.equal(Object.values(after.lineSegs).filter((s) => s.guide).length, 2);
  assert.equal(Object.values(after.vertices).filter((v) => v.guide).length, 3);
  assert.match(after.status, /参考线已整理/);
  // 撤销回到整理前
  st.actions.undo();
  assert.equal(Object.values(st.get().lineSegs).filter((s) => s.guide).length, 3);
});

test('optimizeGuideLayer：没有参考线时报错', () => {
  const st = store();
  const result = st.actions.optimizeGuideLayer();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-guides');
});

test('normalizeGuideGraph 为空图时安全返回', () => {
  const { graph, stats } = normalizeGuideGraph({ vertices: {}, lineSegs: {} });
  assert.equal(stats.outputSegments, 0);
  assert.deepEqual(graph, { vertices: {}, lineSegs: {} });
});
