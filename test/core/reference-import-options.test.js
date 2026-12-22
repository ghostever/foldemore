import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const LINE_SVG = `<svg xmlns="http://www.w3.org/2000/svg">
  <line x1="0" y1="0" x2="50" y2="0"/>
  <line x1="50" y1="0" x2="100" y2="0"/>
  <line x1="50" y1="0" x2="50" y2="50"/>
</svg>`;

const COLLINEAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg">
  <line x1="0" y1="0" x2="50" y2="0"/>
  <line x1="50" y1="0" x2="100" y2="0"/>
</svg>`;

test('参考导入：曲线精度在确认时写入项目', () => {
  const store = createStore({ initialState: createState() });
  const before = store.get().svgCurveSegments;
  const result = store.actions.importSvgText(LINE_SVG, 'a.svg', { curveSegments: 8, autoOptimize: true, clearGuides: true });
  assert.equal(result.ok, true);
  assert.equal(store.get().svgCurveSegments, 8);
  assert.notEqual(before, 8);
});

test('参考导入：关闭自动优化时保留共线中间点', () => {
  const raw = createStore({ initialState: createState() });
  const optimized = createStore({ initialState: createState() });
  const a = raw.actions.importSvgText(COLLINEAR_SVG, 'a.svg', { curveSegments: 32, autoOptimize: false, clearGuides: true });
  const b = optimized.actions.importSvgText(COLLINEAR_SVG, 'a.svg', { curveSegments: 32, autoOptimize: true, clearGuides: true });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  const guideVertices = (state) => Object.values(state.vertices).filter((v) => v.guide === true).length;
  assert.ok(guideVertices(raw.get()) > guideVertices(optimized.get()), '关闭自动优化应保留更多参考线顶点');
});

test('参考导入：clearGuides=false 保留已有参考线，true 清空', () => {
  const keep = createStore({ initialState: createState() });
  keep.actions.importSvgText(LINE_SVG, 'a.svg', { autoOptimize: true, clearGuides: true });
  const firstCount = Object.values(keep.get().vertices).filter((v) => v.guide).length;
  const result = keep.actions.importSvgText(LINE_SVG, 'b.svg', { autoOptimize: true, clearGuides: false });
  assert.equal(result.ok, true);
  const keptCount = Object.values(keep.get().vertices).filter((v) => v.guide).length;
  assert.ok(keptCount > firstCount, '保留旧参考线时应叠加新旧顶点');

  const clear = createStore({ initialState: createState() });
  clear.actions.importSvgText(LINE_SVG, 'a.svg', { autoOptimize: true, clearGuides: true });
  clear.actions.importSvgText(LINE_SVG, 'b.svg', { autoOptimize: true, clearGuides: true });
  const clearedCount = Object.values(clear.get().vertices).filter((v) => v.guide).length;
  assert.equal(clearedCount, firstCount, '清空后应只保留新导入的参考线');
});

test('参考图导入：clearGuides=false 时保留已有 SVG 参考线', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(LINE_SVG, 'a.svg', { autoOptimize: true, clearGuides: true });
  const before = Object.values(store.get().vertices).filter((v) => v.guide).length;
  const result = store.actions.importReferenceImage(
    'data:image/png;base64,iVBORw0KGgo=',
    1,
    1,
    'a.png',
    { clearGuides: false },
  );
  assert.equal(result.ok, true);
  const after = Object.values(store.get().vertices).filter((v) => v.guide).length;
  assert.equal(after, before);
  assert.equal(store.get().referenceImage.name, 'a.png');
});
