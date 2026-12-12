import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function rectStore() {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/></svg>',
    'rect.svg',
  );
  const edgeId = Object.entries(store.get().lineSegs).find(([, seg]) => seg.guide === true)[0];
  store.actions.addGuideEdgeToDraft(edgeId);
  return store;
}

test('starting from the tail of a picked chain continues it', () => {
  const store = rectStore();
  const chain = store.get().draftOpenChains[0];
  const tailIndex = chain.length - 1;
  store.actions.startDrawFromPoint({ kind: 'open', chainIndex: 0, pointIndex: tailIndex });
  assert.deepEqual(store.get().drawPoints, [chain[tailIndex]]);
  assert.ok(store.get().drawResume);
  store.actions.addDrawPoint([80, 80]);
  assert.deepEqual(store.get().drawPoints, [...chain, [80, 80]]);
  assert.equal(store.get().draftOpenChains.length, 0);
  assert.equal(store.get().drawResume, null);
});

test('starting from the head reverses the chain so the new point stays last', () => {
  const store = rectStore();
  const chain = store.get().draftOpenChains[0];
  store.actions.startDrawFromPoint({ kind: 'open', chainIndex: 0, pointIndex: 0 });
  store.actions.addDrawPoint([-20, -20]);
  // 反向后再追加，保证最后一个点就是新落点（橡皮筋从这里继续）
  assert.deepEqual(store.get().drawPoints, [...chain.slice().reverse(), [-20, -20]]);
  assert.deepEqual(store.get().drawPoints[store.get().drawPoints.length - 1], [-20, -20]);
  assert.equal(store.get().draftOpenChains.length, 0);
});

test('Esc cancels an armed start without touching the source chain', () => {
  const store = rectStore();
  const before = store.get().draftOpenChains.map((points) => points.map((p) => [p[0], p[1]]));
  store.actions.startDrawFromPoint({ kind: 'open', chainIndex: 0, pointIndex: 1 });
  assert.equal(store.actions.endDrawChain().canceled, true);
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().drawResume, null);
  assert.deepEqual(store.get().draftOpenChains, before);
});

test('a single freehand point is cancelled rather than parked', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  store.actions.addDrawPoint([10, 10]);
  store.actions.endDrawChain();
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().draftOpenChains.length, 0);
});

test('starting from a contour vertex begins a new branch chain', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.startDrawFromPoint({ kind: 'contour', contourIndex: 0, pointIndex: 1 });
  assert.equal(store.get().drawResume, null);
  assert.equal(store.get().drawPoints.length, 1);
  store.actions.addDrawPoint([60, 60]);
  assert.deepEqual(store.get().drawPoints, [[40, 0], [60, 60]]);
});

test('landing on another open endpoint joins the chains and ends the drawing', () => {
  const store = rectStore();
  const chain = store.get().draftOpenChains[0];
  store.actions.setMode('draw');
  store.actions.addDrawPoint([-30, -30]);
  const result = store.actions.endDrawAtOpenEndpoint({ kind: 'open', chainIndex: 0, pointIndex: chain.length - 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().drawResume, null);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.deepEqual(store.get().draftOpenChains[0], [[-30, -30], ...chain.slice().reverse()]);
});

test('resumed chain joining another open endpoint merges all three pieces', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/></svg>',
    'rect.svg',
  );
  const guideSegs = Object.entries(store.get().lineSegs)
    .filter(([, seg]) => seg.guide === true)
    .map(([id, seg]) => ({ id, ...seg }));
  // 取两条不相邻的边（参考线顺序会被导入整理重排，不能假设下标）
  const firstEdge = guideSegs[0];
  const secondEdge = guideSegs.find((seg) =>
    seg.a !== firstEdge.a && seg.a !== firstEdge.b && seg.b !== firstEdge.a && seg.b !== firstEdge.b,
  );
  store.actions.addGuideEdgeToDraft(firstEdge.id);
  store.actions.addGuideEdgeToDraft(secondEdge.id);
  assert.equal(store.get().draftOpenChains.length, 2);
  const [first, second] = store.get().draftOpenChains;
  store.actions.startDrawFromPoint({ kind: 'open', chainIndex: 0, pointIndex: first.length - 1 });
  assert.equal(store.actions.endDrawAtOpenEndpoint({ kind: 'open', chainIndex: 1, pointIndex: 0 }).ok, true);
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.equal(store.get().draftOpenChains[0].length, 4);
  assert.deepEqual(store.get().draftOpenChains[0], [...first, ...second]);
});

test('starting from one end of an open chain and landing on the other closes it', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  assert.equal(store.get().draftOpenChains.length, 1);
  store.actions.startDrawFromPoint({ kind: 'open', chainIndex: 0, pointIndex: 0 });
  assert.equal(store.actions.endDrawAtOpenEndpoint({ kind: 'open', chainIndex: 0, pointIndex: 2 }).closed, true);
  assert.equal(store.get().drawPoints.length, 0);
  assert.equal(store.get().drawContours.length, 1);
});

test('a mid-chain point is not an open endpoint', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  const result = store.actions.endDrawAtOpenEndpoint({ kind: 'open', chainIndex: 0, pointIndex: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'not-endpoint');
});
