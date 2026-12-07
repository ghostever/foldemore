import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function guideIds(store) {
  return Object.values(store.get().vertices).filter((v) => v && v.guide === true).map((v) => v.id);
}

test('selected SVG guide vertices form a closed polygon and generate a part', () => {
  const store = createStore({ initialState: createState() });
  const ok = store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="100" height="80"/></svg>', 'square.svg');
  assert.equal(ok.ok, true);
  const ids = guideIds(store);
  assert.ok(ids.length >= 4);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
});

test('open guide chain is rejected', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="50" y2="0"/><line x1="50" y1="0" x2="100" y2="0"/></svg>', 'line.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, false);
  assert.equal(info.error, 'open-chain');
  assert.ok(Array.isArray(info.open) && info.open.length >= 2);
  assert.ok(info.ignoredEdges.length >= 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, false);
});

test('two SVG loops are composed like hand-drawn multiple contours', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/><rect x="60" y="0" width="40" height="40"/></svg>', 'two.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 2);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 2);
});

test('second marquee toggle removes selected guide vertices', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10"/></svg>', 'r.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids.slice(0, 2));
  assert.equal(store.get().selectedGuideVertexIds.length, 2);
  store.actions.toggleGuideVertexSelection(ids.slice(0, 2));
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
});

test('Q shape: dangling tail is pruned, closed loop generates, SVG guides stay', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="100" height="80"/><line x1="100" y1="80" x2="150" y2="130"/></svg>', 'q.svg');
  const guidesBefore = Object.values(store.get().lineSegs).filter((s) => s.guide === true).length;
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 1);
  assert.ok(info.ignoredEdgeCount >= 1);
  assert.ok(info.ignoredEdges.length >= 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  const guidesAfter = Object.values(store.get().lineSegs).filter((s) => s.guide === true).length;
  assert.equal(guidesAfter, guidesBefore);
});

test('bridge between two loops is ignored, both loops generate', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="30" height="30"/><rect x="70" y="0" width="30" height="30"/><line x1="30" y1="15" x2="70" y2="15"/></svg>', 'bridge.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 2);
  assert.ok(info.ignoredEdgeCount >= 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 2);
});

test('chord still branches and is rejected after bridge pruning', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="50" height="50"/><line x1="0" y1="0" x2="50" y2="50"/></svg>', 'chord.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, false);
  assert.equal(info.error, 'branch');
  assert.equal(store.actions.commitGuideSelection().ok, false);
});

test('tiny two-endpoint gap is auto-closed for generation without touching guides', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/><line x1="100" y1="0.01" x2="100" y2="100"/><line x1="100" y1="100" x2="0" y2="100"/><line x1="0" y1="100" x2="0" y2="0"/></svg>', 'gap.svg');
  const guideCount = Object.values(store.get().lineSegs).filter((s) => s.guide === true).length;
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  // 小缺口可以由端点合并或自动闭合消化，两种方式都行，但不能改动 SVG 参考线
  assert.ok(info.autoClosed.length + info.mergedVertexCount >= 1);
  assert.equal(info.cycles.length, 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  assert.equal(Object.values(store.get().lineSegs).filter((s) => s.guide === true).length, guideCount);
});

test('large open gap is not auto-closed', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/><line x1="101" y1="0" x2="100" y2="100"/><line x1="100" y1="100" x2="0" y2="100"/><line x1="0" y1="100" x2="0" y2="0"/></svg>', 'large-gap.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, false);
  assert.equal(info.error, 'open-chain');
  assert.equal(info.autoClosed.length, 0);
});

test('multiple open holes are paired independently; tiny stubs are still pruned', () => {
  const store = createStore({ initialState: createState() });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="400" height="400"/>
    <rect x="50" y="50" width="50" height="50"/>
    <line x1="100" y1="50" x2="100.01" y2="50"/>
    <line x1="150" y1="50" x2="200" y2="50"/>
    <line x1="200.01" y1="50" x2="200" y2="100"/>
    <line x1="200" y1="100" x2="150" y2="100"/>
    <line x1="150" y1="100" x2="150" y2="50"/>
    <line x1="250" y1="250" x2="300" y2="250"/>
    <line x1="300.01" y1="250" x2="300" y2="300"/>
    <line x1="300" y1="300" x2="250" y2="300"/>
    <line x1="250" y1="300" x2="250" y2="250"/>
  </svg>`;
  assert.equal(store.actions.importSvgText(svg, 'multi.svg').ok, true);
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true);
  assert.equal(info.cycles.length, 4);
  // 缺口由自动闭合处理、微边被当作悬边剔除；只关心结果（4 个环）不变
  assert.ok(info.mergedVertexCount + info.autoClosed.length >= 1);
  assert.ok(info.ignoredEdgeCount + info.droppedEdgeCount >= 1);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  assert.equal(Object.values(store.get().parts)[0].rings.length, 4);
});

test('guide selection survives switching to draw and back', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10"/></svg>', 'r.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  assert.equal(store.get().selectedGuideVertexIds.length, ids.length);
  store.actions.setMode('draw');
  assert.equal(store.get().mode, 'draw');
  assert.equal(store.get().selectedGuideVertexIds.length, ids.length);
  store.actions.setMode('selectPoints');
  assert.equal(store.get().selectedGuideVertexIds.length, ids.length);
  store.actions.clearGuideSelection();
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
});

test('replacing SVG reference clears stale guide selection', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10"/></svg>', 'a.svg');
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  assert.ok(store.get().selectedGuideVertexIds.length > 0);
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="20" y="20" width="10" height="10"/></svg>', 'b.svg');
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
  assert.equal(store.get().guideSelectionStatus, null);
});

test('click edge toggles explicit edge and can exclude a vertex-derived edge', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="50" height="50"/></svg>', 'edge.svg');
  const ids = guideIds(store);
  const edgeId = Object.values(store.get().lineSegs).find((s) => s.guide === true).id;
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideEdgeSelection(edgeId);
  assert.deepEqual(store.get().selectedGuideEdgeIds, [edgeId]);
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
  assert.equal(store.actions.guideSelectionInfo().edgeCount, 1);
  store.actions.toggleGuideEdgeSelection(edgeId);
  assert.equal(store.actions.guideSelectionInfo().edgeCount, 0);

  store.actions.toggleGuideVertexSelection(ids);
  assert.equal(store.actions.guideSelectionInfo().edgeCount, 4);
  store.actions.toggleGuideEdgeSelection(edgeId);
  assert.equal(store.actions.guideSelectionInfo().edgeCount, 3);
  store.actions.toggleGuideEdgeSelection(edgeId);
  assert.equal(store.actions.guideSelectionInfo().edgeCount, 4);
});

test('cycle selection adds all edges and generates a part', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="50" height="50"/></svg>', 'cycle.svg');
  const edgeId = Object.values(store.get().lineSegs).find((s) => s.guide === true).id;
  store.actions.setMode('selectPoints');
  const result = store.actions.selectGuideEdgeCycle(edgeId);
  assert.equal(result.ok, true);
  assert.equal(store.get().selectedGuideEdgeIds.length, 4);
  assert.equal(store.actions.guideSelectionInfo().cycles.length, 1);
  assert.equal(store.actions.commitGuideSelection().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
});

test('clearGuideSelection clears edge-only selection', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10"/></svg>', 'clear-edge.svg');
  const edgeId = Object.values(store.get().lineSegs).find((s) => s.guide === true).id;
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideEdgeSelection(edgeId);
  assert.ok(store.get().selectedGuideEdgeIds.length > 0);
  store.actions.clearGuideSelection();
  assert.equal(store.get().selectedGuideEdgeIds.length, 0);
  assert.equal(store.get().guideSelectionStatus, null);
});
