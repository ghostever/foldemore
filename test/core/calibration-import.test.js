import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, serializeState, deserializeState } from '../../src/core/model.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function calibratedStore(factor, unit = 'mm') {
  const store = createStore({ initialState: createState() });
  store.actions.startCalibration();
  store.actions.addCalibrationPoint([0, 0]);
  store.actions.addCalibrationPoint([100, 0]);
  // 校准基准 100 单位 = 100 × factor mm
  const result = store.actions.applyCalibration(100 * factor, unit);
  assert.equal(result.ok, true);
  assert.equal(Math.abs(store.get().calibrationScale - factor) < 1e-9, true);
  return store;
}

test('尺寸校准会累计 calibrationScale 并随项目序列化', () => {
  const store = calibratedStore(0.635);
  assert.equal(store.get().calibrated, true);
  assert.equal(store.get().calibrationScaleUnknown, false);
  const round = deserializeState(JSON.parse(JSON.stringify(serializeState(store.get()))));
  assert.ok(Math.abs(round.calibrationScale - 0.635) < 1e-9);
  assert.equal(round.calibrationScaleUnknown, false);
});

test('老项目（校准过但没有比例字段）标记 calibrationScaleUnknown', () => {
  const store = calibratedStore(0.5);
  const legacy = JSON.parse(JSON.stringify(serializeState(store.get())));
  delete legacy.calibrationScale;
  const restored = deserializeState(legacy);
  assert.equal(restored.calibrated, true);
  assert.equal(restored.calibrationScale, 1);
  assert.equal(restored.calibrationScaleUnknown, true);
});

test('老项目的比例未知标记会保存并重新加载保留', () => {
  const store = calibratedStore(0.5);
  const legacy = JSON.parse(JSON.stringify(serializeState(store.get())));
  delete legacy.calibrationScale;
  const old = createStore({ initialState: deserializeState(legacy) });
  assert.equal(old.get().calibrationScaleUnknown, true);
  const saved = JSON.parse(JSON.stringify(serializeState(old.get())));
  assert.equal(saved.calibrationScaleUnknown, true, '保存时应写入未知标记');
  const round = deserializeState(saved);
  assert.equal(round.calibrationScaleUnknown, true, '重新加载后未知标记应保留');
  assert.equal(round.calibrationScale, 1);
});

test('老项目另存后仍保留比例未知标记', async () => {
  const store = calibratedStore(0.5);
  const legacy = JSON.parse(JSON.stringify(serializeState(store.get())));
  delete legacy.calibrationScale;
  const old = createStore({ initialState: deserializeState(legacy) });
  const created = [];
  const persistence = {
    kind: 'http',
    getProjectId: () => 'old',
    getProjectName: () => '旧项目',
    getRevision: () => 1,
    save: async () => ({ project: { id: 'old' } }),
    createProject: async (data, name) => {
      created.push({ data, name });
      return { id: 'copy-unknown', name, revision: 1 };
    },
  };
  const source = createStore({ initialState: old.get(), persistence });
  const result = await source.actions.duplicateProjectAs('旧项目副本');
  assert.equal(result.ok, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].data.calibrationScaleUnknown, true, '另存文件不能丢失未知标记');
  assert.equal(created[0].data.calibrationScale, 1);
});

test('老项目重新校准后仍标记比例未知（历史比例无法反推）', () => {
  const store = calibratedStore(0.5);
  const legacy = JSON.parse(JSON.stringify(serializeState(store.get())));
  delete legacy.calibrationScale;
  const old = createStore({ initialState: deserializeState(legacy) });
  assert.equal(old.get().calibrationScaleUnknown, true);
  old.actions.startCalibration();
  old.actions.addCalibrationPoint([0, 0]);
  old.actions.addCalibrationPoint([10, 0]);
  const result = old.actions.applyCalibration(20, 'mm');
  assert.equal(result.ok, true);
  assert.equal(old.get().calibrated, true);
  assert.equal(old.get().calibrationScaleUnknown, true, '历史比例未知不应被新校准洗掉');
});

test('校准后重新导入同尺寸 SVG：参考线按校准比例缩放', () => {
  const store = calibratedStore(0.635);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>';
  const result = store.actions.importSvgText(svg, 'same.svg');
  assert.equal(result.ok, true);
  const state = store.get();
  const guideMaxX = Math.max(
    ...Object.values(state.vertices).filter((v) => v && v.guide === true).map((v) => v.pos[0]),
  );
  assert.ok(Math.abs(guideMaxX - 63.5) < 1e-6, '参考线应被缩放为 63.5');
  assert.ok(Math.abs(state.referenceMeta.width - 63.5) < 1e-6);
  assert.match(state.status, /校准比例/);
});

test('老项目重新导入参考线：按原始尺寸导入并提示比例未知', () => {
  const store = calibratedStore(0.5);
  const legacy = JSON.parse(JSON.stringify(serializeState(store.get())));
  delete legacy.calibrationScale;
  // 用 deserialize 后的状态重建 store，模拟打开老项目
  const old = createStore({ initialState: deserializeState(legacy) });
  const result = old.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>', 'old.svg');
  assert.equal(result.ok, true);
  const state = old.get();
  const guideMaxX = Math.max(
    ...Object.values(state.vertices).filter((v) => v && v.guide === true).map((v) => v.pos[0]),
  );
  assert.ok(Math.abs(guideMaxX - 100) < 1e-6, '比例未知时按原始尺寸导入');
  assert.match(state.status, /历史比例未知/);
});

test('校准后的 PNG 参考图按比例放置', () => {
  const store = calibratedStore(0.5);
  const result = store.actions.importReferenceImage(PNG, 100, 80, 'ref.png');
  assert.equal(result.ok, true);
  const state = store.get();
  assert.deepEqual(state.referenceTransform.slice(0, 4), [0.5, 0, 0, 0.5]);
  assert.ok(Math.abs(state.referenceScale - 0.5) < 1e-9);
});

test('未校准项目导入参考层保持 1:1', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>', 'raw.svg');
  const state = store.get();
  assert.equal(state.calibrationScale, 1);
  const guideMaxX = Math.max(
    ...Object.values(state.vertices).filter((v) => v && v.guide === true).map((v) => v.pos[0]),
  );
  assert.ok(Math.abs(guideMaxX - 100) < 1e-6);
});

test('duplicateProjectAs 复制当前数据到新项目（后端模式）', async () => {
  const created = [];
  const persistence = {
    kind: 'http',
    getProjectId: () => 'src',
    getProjectName: () => '源项目',
    getRevision: () => 1,
    save: async () => ({ project: { id: 'src' } }),
    createProject: async (data, name) => {
      created.push({ data, name });
      return { id: 'copy-1', name, revision: 1 };
    },
  };
  const state = createState();
  state.projectName = '源项目';
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      edgeIds: [],
      hingeEdgeId: null,
      parentId: null,
      childrenIds: [],
      baseMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      foldStep: 0,
      visible: true,
      opacity: 1,
      freeMatrix: null,
    },
  };
  state.partOrder = ['p1'];
  const store = createStore({ initialState: state, persistence });
  const result = await store.actions.duplicateProjectAs('源项目 副本');
  assert.equal(result.ok, true);
  assert.equal(result.project.id, 'copy-1');
  assert.equal(created.length, 1);
  assert.equal(created[0].name, '源项目 副本');
  assert.equal(Object.keys(created[0].data.parts).length, 1, '副本带上了当前项目数据');
  assert.equal(store.get().parts.p1.id, 'p1', '内存里的源项目不被清空');
});

test('duplicateProjectAs 在静态单项目模式返回 no-backend', async () => {
  const store = createStore({ initialState: createState() });
  const result = await store.actions.duplicateProjectAs('副本');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-backend');
});

// ---- 校准缩放对象三档：仅图纸 / 仅参考图 / 两者都有 ----

function modelWithSvgReference() {
  const store = calibratedStore(0.5);
  // 校准 ×0.5 的项目里，100 宽 SVG 导入后参考线跨度 50
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>', 'ref.svg');
  return store;
}

const guideSpan = (state) => {
  const xs = Object.values(state.vertices).filter((v) => v && v.guide === true).map((v) => v.pos[0]);
  return xs.length >= 2 ? Math.max(...xs) - Math.min(...xs) : 0;
};

const calibrateBetween = (store, a, b, real, unit = 'mm', target = 'model') => {
  store.actions.startCalibration();
  store.actions.addCalibrationPoint(a);
  store.actions.addCalibrationPoint(b);
  return store.actions.applyCalibration(real, unit, target);
};

test('仅参考图：只缩放参考层，零件/单位/厚度/校准比例不变', () => {
  const store = modelWithSvgReference();
  const before = serializeState(store.get());
  const result = calibrateBetween(store, [0, 0], [50, 0], 30, 'mm', 'reference');
  assert.equal(result.ok, true);
  assert.equal(result.target, 'reference');
  const after = store.get();
  assert.ok(Math.abs(guideSpan(after) - 30) < 1e-6, '参考线跨度应变为真实距离 30');
  assert.deepEqual(after.parts, before.parts, '零件不变');
  assert.equal(after.unit, before.unit);
  assert.equal(after.calibrated, before.calibrated);
  assert.ok(Math.abs(after.globalThickness - before.globalThickness) < 1e-12);
  assert.ok(Math.abs(after.calibrationScale - before.calibrationScale) < 1e-12);
});

test('仅参考图：PNG 参考图变换被缩放', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importReferenceImage(PNG, 100, 80, 'ref.png');
  const result = calibrateBetween(store, [0, 0], [100, 0], 50, 'mm', 'reference');
  assert.equal(result.target, 'reference');
  const state = store.get();
  assert.deepEqual(state.referenceTransform.slice(0, 4).map((v) => Number(v.toFixed(6))), [0.5, 0, 0, 0.5]);
  assert.equal(state.calibrated, false, '模型未被校准');
});

test('仅图纸：零件缩放，参考层保持原尺寸', () => {
  const store = modelWithSvgReference();
  const spanBefore = guideSpan(store.get());
  const result = calibrateBetween(store, [0, 0], [50, 0], 30, 'mm', 'model');
  assert.equal(result.target, 'model');
  const after = store.get();
  assert.ok(Math.abs(guideSpan(after) - spanBefore) < 1e-6, '参考线不跟着缩放');
  assert.equal(after.calibrated, true, '模型完成校准');
});

test('两者都有：图纸与参考层同步缩放', () => {
  const store = modelWithSvgReference();
  const spanBefore = guideSpan(store.get());
  const result = calibrateBetween(store, [0, 0], [50, 0], 25, 'mm', 'both');
  assert.equal(result.target, 'both');
  const after = store.get();
  // 50 → 25（factor 0.5），参考线跨度同步 ×0.5
  assert.ok(Math.abs(guideSpan(after) - spanBefore * 0.5) < 1e-6);
  assert.equal(after.calibrated, true);
});

test('没有参考层时选择仅参考图/两者都有会报错', () => {
  const store = createStore({ initialState: createState() });
  const result = calibrateBetween(store, [0, 0], [100, 0], 50, 'mm', 'reference');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-reference');
});

test('duplicateProjectAs 复制当前数据到新项目（后端模式）', async () => {
  const created = [];
  const persistence = {
    kind: 'http',
    getProjectId: () => 'src',
    getProjectName: () => '源项目',
    getRevision: () => 1,
    save: async () => ({ project: { id: 'src' } }),
    createProject: async (data, name) => {
      created.push({ data, name });
      return { id: 'copy-1', name, revision: 1 };
    },
  };
  const state = createState();
  state.projectName = '源项目';
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      edgeIds: [],
      hingeEdgeId: null,
      parentId: null,
      childrenIds: [],
      baseMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      foldStep: 0,
      visible: true,
      opacity: 1,
      freeMatrix: null,
    },
  };
  state.partOrder = ['p1'];
  const store = createStore({ initialState: state, persistence });
  const result = await store.actions.duplicateProjectAs('源项目 副本');
  assert.equal(result.ok, true);
  assert.equal(result.project.id, 'copy-1');
  assert.equal(created.length, 1);
  assert.equal(created[0].name, '源项目 副本');
  assert.equal(Object.keys(created[0].data.parts).length, 1, '副本带上了当前项目数据');
  assert.equal(store.get().parts.p1.id, 'p1', '内存里的源项目不被清空');
});

test('duplicateProjectAs 在静态单项目模式返回 no-backend', async () => {
  const store = createStore({ initialState: createState() });
  const result = await store.actions.duplicateProjectAs('副本');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-backend');
});

// ---- 参考图编辑状态下：校准只缩放参考图层 ----

function calibratedModelWithReference() {
  const store = calibratedStore(0.5);
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>', 'ref.svg');
  return store;
}
