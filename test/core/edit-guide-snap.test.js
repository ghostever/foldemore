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

/** 假画布：世界坐标 = 屏幕坐标（1 世界单位 = 1px），只实现交互层需要的能力。 */
function makeHarness({ svg = null, getDrawSnap = () => true, extraParts = [] } = {}) {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [100, 0], [100, 100], [0, 100]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.commitDrawParts();
  for (const [x, y] of extraParts) {
    for (const p of [[x, y], [x + 100, y], [x + 100, y + 100], [x, y + 100]]) store.actions.addDrawPoint(p);
    store.actions.finishContour();
    store.actions.commitDrawParts();
  }
  const partId = store.get().partOrder[0];
  if (svg) store.actions.importSvgText(svg, 'ref.svg');
  store.actions.selectPart(partId);
  store.actions.setMode('edit');

  const canvas = new EventTarget();
  canvas.clientWidth = 800;
  canvas.clientHeight = 600;
  canvas.width = 800;
  canvas.height = 600;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  canvas.hasPointerCapture = () => true;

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
  const interact = createInteract2D({ scene, store, getDrawSnap });
  return { store, canvas, interact, partId };
}

function pointerEvent(type, x, y, extra = {}) {
  const e = new Event(type);
  e.button = 0;
  e.buttons = 1;
  e.pointerId = 1;
  e.clientX = x;
  e.clientY = y;
  Object.assign(e, extra);
  return e;
}

/** 找到零件某个坐标的顶点 id。 */
function vertexAt(store, partId, test) {
  const part = store.get().parts[partId];
  for (const edgeId of part.edgeIds) {
    const seg = store.get().lineSegs[edgeId];
    for (const id of [seg.a, seg.b]) {
      const v = store.get().vertices[id];
      if (v && test(v.pos)) return id;
    }
  }
  return null;
}

test('编辑零件形状：拖动顶点会吸附到参考图顶点', () => {
  const { store, canvas, interact, partId } = makeHarness({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><line x1="110" y1="0" x2="150" y2="0"/></svg>',
  });
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  assert.ok(movingId, '缺少被测顶点');
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let x = 101; x <= 108; x += 1) {
    canvas.dispatchEvent(pointerEvent('pointermove', x, 0));
  }
  canvas.dispatchEvent(pointerEvent('pointerup', 108, 0));
  const pos = store.get().vertices[movingId].pos;
  assert.equal(Math.round(pos[0] * 1000) / 1000, 110, '应吸附到参考顶点 x=110');
  assert.equal(Math.round(pos[1] * 1000) / 1000, 0);
  interact.destroy();
});

test('编辑零件形状：拖动顶点会吸附到参考图线段', () => {
  const { store, canvas, interact, partId } = makeHarness({
    // SVG y 轴向下，导入时翻转：y=-60 → 世界 y=60
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="-60" x2="200" y2="-60"/></svg>',
  });
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  assert.ok(movingId, '缺少被测顶点');
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let y = 5; y <= 58; y += 5) {
    canvas.dispatchEvent(pointerEvent('pointermove', 100, y));
  }
  canvas.dispatchEvent(pointerEvent('pointermove', 100, 58));
  canvas.dispatchEvent(pointerEvent('pointerup', 100, 58));
  const pos = store.get().vertices[movingId].pos;
  assert.equal(Math.round(pos[1] * 1000) / 1000, 60, '应吸附到参考线 y=60');
  assert.equal(Math.round(pos[0] * 1000) / 1000, 100);
  interact.destroy();
});

test('关闭「吸附」时编辑不再吸附参考线', () => {
  const { store, canvas, interact, partId } = makeHarness({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><line x1="110" y1="0" x2="150" y2="0"/></svg>',
    getDrawSnap: () => false,
  });
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let x = 101; x <= 108; x += 1) {
    canvas.dispatchEvent(pointerEvent('pointermove', x, 0));
  }
  canvas.dispatchEvent(pointerEvent('pointerup', 108, 0));
  const pos = store.get().vertices[movingId].pos;
  assert.equal(Math.round(pos[0] * 1000) / 1000, 108, '关掉吸附后应停在指针位置');
  interact.destroy();
});

test('编辑零件形状：吸附到其它零件的顶点', () => {
  const { store, canvas, interact, partId } = makeHarness({ extraParts: [[200, 0]] });
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let x = 120; x <= 196; x += 8) {
    canvas.dispatchEvent(pointerEvent('pointermove', x, 0));
  }
  canvas.dispatchEvent(pointerEvent('pointerup', 196, 0));
  const pos = store.get().vertices[movingId].pos;
  assert.equal(Math.round(pos[0] * 1000) / 1000, 200, '应吸附到另一个零件的顶点 x=200');
  assert.equal(Math.round(pos[1] * 1000) / 1000, 0);
  interact.destroy();
});

test('编辑零件形状：吸附到其它零件的边线', () => {
  const { store, canvas, interact, partId } = makeHarness({ extraParts: [[200, 0]] });
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let i = 1; i <= 10; i += 1) {
    canvas.dispatchEvent(pointerEvent('pointermove', 180 + i, 50));
  }
  canvas.dispatchEvent(pointerEvent('pointermove', 196, 50));
  canvas.dispatchEvent(pointerEvent('pointerup', 196, 50));
  const pos = store.get().vertices[movingId].pos;
  assert.equal(Math.round(pos[0] * 1000) / 1000, 200, '应吸附到另一个零件的边 x=200');
  assert.ok(Math.abs(pos[1] - 50) < 1e-6, 'y 保持指针位置');
  interact.destroy();
});

test('编辑零件形状：不吸附自己零件的其它点', () => {
  const { store, canvas, interact, partId } = makeHarness();
  // 该测试验证“自己零件不参与吸附”，关闭网格吸附避免 95 被吸到 90/100 网格。
  store.actions.setGridSnap(false);
  const movingId = vertexAt(store, partId, (pos) => pos[0] === 100 && pos[1] === 0);
  canvas.dispatchEvent(pointerEvent('pointerdown', 100, 0));
  for (let y = 10; y <= 90; y += 10) {
    canvas.dispatchEvent(pointerEvent('pointermove', 100, y));
  }
  canvas.dispatchEvent(pointerEvent('pointermove', 100, 95));
  canvas.dispatchEvent(pointerEvent('pointerup', 100, 95));
  const pos = store.get().vertices[movingId].pos;
  assert.ok(Math.abs(pos[1] - 95) < 0.001, '自己的相邻顶点不应吸附（应停在 95）');
  interact.destroy();
});

test('绘制：吸附到固定间距的网格交点', () => {
  const { store, canvas, interact } = makeHarness();
  store.actions.setGridStep(10);
  store.actions.setGridSnap(true);
  store.actions.setMode('draw');
  canvas.dispatchEvent(pointerEvent('pointermove', 93, 47));
  const state = store.get();
  assert.equal(state.drawSnapType, 'grid');
  assert.deepEqual(state.drawPreview, [90, 50]);
  interact.destroy();
});

test('绘制：按住 Alt 跳过网格吸附', () => {
  const { store, canvas, interact } = makeHarness();
  store.actions.setGridStep(10);
  store.actions.setGridSnap(true);
  store.actions.setMode('draw');
  canvas.dispatchEvent(pointerEvent('pointermove', 93, 47, { altKey: true }));
  const state = store.get();
  assert.equal(state.drawSnapType, null);
  assert.deepEqual(state.drawPreview, [93, 47]);
  interact.destroy();
});

test('绘制：网格隐藏时不吸附', () => {
  const { store, canvas, interact } = makeHarness();
  store.actions.setGridStep(10);
  store.actions.setGridSnap(true);
  store.actions.setShowGrid(false);
  store.actions.setMode('draw');
  canvas.dispatchEvent(pointerEvent('pointermove', 93, 47));
  const state = store.get();
  assert.equal(state.drawSnapType, null);
  assert.deepEqual(state.drawPreview, [93, 47]);
  interact.destroy();
});
