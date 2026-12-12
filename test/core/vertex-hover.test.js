import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { createInteract2D } from '../../src/client/interact2d.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

function makeStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [100, 0], [100, 100], [0, 100]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.commitDrawParts();
  const partId = store.get().partOrder[0];
  store.actions.selectPart(partId);
  // 静息选择模式 + 已选中零件（历史上这里会完全禁用 hover）
  store.actions.setMode('select');
  return { store, partId };
}

function makeInteract(store) {
  const canvas = new EventTarget();
  canvas.clientWidth = 800;
  canvas.clientHeight = 600;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  const scene = {
    canvas,
    pixelsPerUnit: 1,
    get camera() {
      return null;
    },
    planePoint: (ev) => [ev.clientX, ev.clientY],
    pick: (ev) => {
      const state = store.get();
      let best = null;
      let bestD = 8;
      for (const v of Object.values(state.vertices)) {
        if (!v || !Array.isArray(v.pos)) continue;
        const d = Math.hypot(v.pos[0] - ev.clientX, v.pos[1] - ev.clientY);
        if (d <= bestD) {
          bestD = d;
          best = v;
        }
      }
      return best ? { kind: 'vertex', vertexId: best.id } : null;
    },
  };
  return { canvas, interact: createInteract2D({ scene, store, getDrawSnap: () => true }) };
}

function pointerEvent(type, x, y) {
  const e = new Event(type);
  e.button = 0;
  e.buttons = 0;
  e.pointerId = 1;
  e.clientX = x;
  e.clientY = y;
  return e;
}

test('静息选择且已有选中零件：hover 到顶点仍会出现顶点标记', () => {
  const { store, partId } = makeStore();
  const { canvas, interact } = makeInteract(store);
  const part = store.get().parts[partId];
  const seg = store.get().lineSegs[part.edgeIds[0]];
  const vertex = store.get().vertices[seg.a];
  canvas.dispatchEvent(pointerEvent('pointermove', vertex.pos[0], vertex.pos[1]));
  assert.equal(store.get().hoverVertexId, vertex.id, '应设置 hoverVertexId 以显示 DOM 顶点标记');
  assert.equal(store.get().hoverPartId, null, '选中态下不显示零件整体 hover');
  interact.destroy();
});

test('静息选择且已有选中零件：hover 空白不产生任何 hover', () => {
  const { store } = makeStore();
  const { canvas, interact } = makeInteract(store);
  canvas.dispatchEvent(pointerEvent('pointermove', 500, 500));
  assert.equal(store.get().hoverVertexId, null);
  assert.equal(store.get().hoverPartId, null);
  interact.destroy();
});
