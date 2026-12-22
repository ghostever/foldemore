import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../../src/core/model.js';
import { computePartAlignment } from '../../src/core/align.js';
import { matrixTransformDir, matrixTransformPoint } from '../../src/core/geom.js';

function makeState() {
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  state.globalThickness = 1;
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [100, 0], [100, 80], [0, 80]]],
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
  state.selectedPartId = 'p1';
  return state;
}

function closeVec(a, b, eps = 1e-6) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= eps, `${a[i]} vs ${b[i]}`);
}

test('A face normal is +Z and can align to -Z without moving its centre', () => {
  const state = makeState();
  const result = computePartAlignment(state, 'p1', 'a', [0, 0, -1]);
  assert.equal(result.ok, true);
  assert.ok(Math.abs(result.angle - Math.PI) < 1e-9);
  closeVec(result.normal, [0, 0, 1]);
  closeVec(result.target, [0, 0, -1]);
  closeVec(result.center, [50, 40, 0]);
  const moved = matrixTransformPoint(result.freeMatrix, [50, 40, 0]);
  closeVec(moved, [50, 40, 0]);
});

test('A face normal aligns to +X, B face normal flips to -Z', () => {
  const state = makeState();
  const toX = computePartAlignment(state, 'p1', 'a', [1, 0, 0]);
  assert.equal(toX.ok, true);
  closeVec(matrixTransformDir(toX.freeMatrix, [0, 0, 1]), [1, 0, 0]);
  closeVec(matrixTransformPoint(toX.freeMatrix, toX.center), toX.center);

  const toDownB = computePartAlignment(state, 'p1', 'b', [0, 0, -1]);
  assert.equal(toDownB.ok, true);
  closeVec(toDownB.normal, [0, 0, -1]);
  closeVec(matrixTransformDir(toDownB.freeMatrix, [0, 0, -1]), [0, 0, -1]);
  closeVec(matrixTransformPoint(toDownB.freeMatrix, toDownB.center), toDownB.center);
});

test('alignment rotates the root transform, not the selected child fold', () => {
  const state = makeState();
  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    parentId: 'p1',
    rings: [[[30, 0], [80, 0], [80, 50], [30, 50]]],
    hingeEdgeId: null,
  };
  state.parts.p1.childrenIds = ['p2'];
  state.partOrder = ['p1', 'p2'];
  state.selectedPartId = 'p2';
  const result = computePartAlignment(state, 'p2', 'a', [0, 0, 1]);
  assert.equal(result.ok, true);
  assert.equal(result.rootId, 'p1');
  assert.equal(state.parts.p2.foldStep, 0);
  assert.equal(state.parts.p2.freeMatrix, null);
  closeVec(matrixTransformDir(result.freeMatrix, [0, 0, 1]), [0, 0, 1]);
});

test('face-to-face moves the first group: normals opposite and centres coincide', async () => {
  const { computeFaceMating } = await import('../../src/core/align.js');
  const state = makeState();
  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    parentId: null,
    rings: [[[200, 0], [300, 0], [300, 60], [200, 60]]],
  };
  state.partOrder = ['p1', 'p2'];
  state.selectedPartId = 'p1';
  const result = computeFaceMating(
    state,
    { partId: 'p1', face: 'a' },
    { partId: 'p2', face: 'b' },
  );
  assert.equal(result.ok, true);
  assert.equal(result.rootId, 'p1');
  assert.equal(result.fixedRootId, 'p2');
  const moved = {
    ...state,
    parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: result.freeMatrix } },
  };
  const p1 = computePartAlignment(moved, 'p1', 'a', [0, 0, -1]);
  assert.equal(p1.ok, true);
  const info = (await import('../../src/core/align.js')).faceWorldInfo(moved, 'p1', 'a');
  const fixed = (await import('../../src/core/align.js')).faceWorldInfo(state, 'p2', 'b');
  assert.equal(info.ok, true);
  assert.equal(fixed.ok, true);
  closeVec(info.normal, [-fixed.normal[0], -fixed.normal[1], -fixed.normal[2]]);
  closeVec(info.center, fixed.center);
});

test('ground alignment drops the first face plane to z=0', async () => {
  const { computeFaceToGround, faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  const result = computeFaceToGround(state, 'p1', 'a');
  assert.equal(result.ok, true);
  const moved = {
    ...state,
    parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: result.freeMatrix } },
  };
  const info = faceWorldInfo(moved, 'p1', 'a');
  assert.equal(info.ok, true);
  closeVec(info.normal, [0, 0, -1]);
  assert.ok(Math.abs(info.center[2]) < 1e-9);
});

test('face mating rejects two faces in the same assembly group', async () => {
  const { computeFaceMating } = await import('../../src/core/align.js');
  const state = makeState();
  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    parentId: 'p1',
    rings: [[[200, 0], [250, 0], [250, 50], [200, 50]]],
  };
  state.parts.p1.childrenIds = ['p2'];
  state.partOrder = ['p1', 'p2'];
  const result = computeFaceMating(
    state,
    { partId: 'p1', face: 'a' },
    { partId: 'p2', face: 'b' },
  );
  assert.equal(result.ok, false);
  assert.equal(result.error, 'same-group');
});

test('one world transform moves several roots together and keeps their relative pose', async () => {
  const { computeFaceMating, applyWorldTransformToRoots, faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    rings: [[[200, 0], [300, 0], [300, 60], [200, 60]]],
    parentId: null,
  };
  state.parts.p3 = {
    ...state.parts.p1,
    id: 'p3',
    rings: [[[400, 0], [500, 0], [500, 60], [400, 60]]],
    parentId: null,
  };
  state.partOrder = ['p1', 'p2', 'p3'];
  const base = computeFaceMating(
    state,
    { partId: 'p1', face: 'a' },
    { partId: 'p2', face: 'b' },
  );
  assert.equal(base.ok, true);
  const beforeP3 = faceWorldInfo(state, 'p3', 'a');
  const expectedP3 = matrixTransformPoint(base.worldTransform, beforeP3.center);
  const applied = applyWorldTransformToRoots(state, ['p1', 'p3'], base.worldTransform);
  assert.equal(applied.ok, true);
  assert.equal(Object.keys(applied.freeMatrices).length, 2);
  const moved = {
    ...state,
    parts: {
      ...state.parts,
      p1: { ...state.parts.p1, freeMatrix: applied.freeMatrices.p1 },
      p3: { ...state.parts.p3, freeMatrix: applied.freeMatrices.p3 },
    },
  };
  const p1 = faceWorldInfo(moved, 'p1', 'a');
  const p2 = faceWorldInfo(state, 'p2', 'b');
  closeVec(p1.center, p2.center);
  closeVec(p1.normal, [-p2.normal[0], -p2.normal[1], -p2.normal[2]]);
  closeVec(faceWorldInfo(moved, 'p3', 'a').center, expectedP3);
});

test('side face has horizontal outward normal and mid-thickness centre', async () => {
  const { faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  const info = faceWorldInfo(state, 'p1', 's:0:0');
  assert.equal(info.ok, true);
  assert.equal(info.face, 's:0:0');
  closeVec(info.normal, [0, -1, 0]);
  closeVec(info.center, [50, 0, -0.5]);
});

test('ground alignment respects worldOffset', async () => {
  const { computeFaceToGround, faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  state.worldOffset = [0, 0, 100];
  const result = computeFaceToGround(state, 'p1', 'a');
  assert.equal(result.ok, true);
  const moved = {
    ...state,
    parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: result.freeMatrix } },
  };
  const info = faceWorldInfo(moved, 'p1', 'a');
  assert.equal(info.ok, true);
  assert.ok(Math.abs(info.center[2]) < 1e-6);
});

test('direction and face mating also respect worldOffset', async () => {
  const { computePartAlignment, computeFaceMating, faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  state.worldOffset = [25, -40, 100];
  const dir = computePartAlignment(state, 'p1', 'a', [1, 0, 0]);
  assert.equal(dir.ok, true);
  const moved = {
    ...state,
    parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: dir.freeMatrix } },
  };
  closeVec(faceWorldInfo(moved, 'p1', 'a').normal, [1, 0, 0]);

  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    parentId: null,
    rings: [[[200, 0], [300, 0], [300, 60], [200, 60]]],
  };
  state.partOrder = ['p1', 'p2'];
  const mate = computeFaceMating(state, { partId: 'p1', face: 'a' }, { partId: 'p2', face: 'b' });
  assert.equal(mate.ok, true);
  const mated = {
    ...state,
    parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: mate.freeMatrix } },
  };
  const a = faceWorldInfo(mated, 'p1', 'a');
  const b = faceWorldInfo(state, 'p2', 'b');
  closeVec(a.center, b.center);
  closeVec(a.normal, [-b.normal[0], -b.normal[1], -b.normal[2]]);
});

test('face-to-face options: center coincide and normal same/opposite', async () => {
  const { computeFaceMating, faceWorldInfo } = await import('../../src/core/align.js');
  const state = makeState();
  state.parts.p2 = {
    ...state.parts.p1,
    id: 'p2',
    parentId: null,
    rings: [[[200, 0], [300, 0], [300, 60], [200, 60]]],
  };
  state.partOrder = ['p1', 'p2'];
  state.selectedPartId = 'p1';
  const before = faceWorldInfo(state, 'p1', 'a');
  const target = faceWorldInfo(state, 'p2', 'b');
  const cases = [
    { center: true, normal: 'opposite', sameCenter: true, sameNormal: -1 },
    { center: true, normal: 'same', sameCenter: true, sameNormal: 1 },
    { center: false, normal: 'opposite', sameCenter: false, sameNormal: -1 },
    { center: false, normal: 'same', sameCenter: false, sameNormal: 1 },
  ];
  for (const item of cases) {
    const result = computeFaceMating(
      state,
      { partId: 'p1', face: 'a' },
      { partId: 'p2', face: 'b' },
      { center: item.center, normal: item.normal },
    );
    assert.equal(result.ok, true, JSON.stringify(item));
    assert.equal(result.center, item.center);
    assert.equal(result.normal, item.normal);
    const moved = {
      ...state,
      parts: { ...state.parts, p1: { ...state.parts.p1, freeMatrix: result.freeMatrix } },
    };
    const info = faceWorldInfo(moved, 'p1', 'a');
    assert.equal(info.ok, true);
    if (item.sameCenter) closeVec(info.center, target.center);
    else {
      // 面心不重合：A 面心落在 B 面平面上，保留平面内横向偏移。
      const distance = (before.center[0] - target.center[0]) * target.normal[0]
        + (before.center[1] - target.center[1]) * target.normal[1]
        + (before.center[2] - target.center[2]) * target.normal[2];
      const projected = [
        before.center[0] - distance * target.normal[0],
        before.center[1] - distance * target.normal[1],
        before.center[2] - distance * target.normal[2],
      ];
      closeVec(info.center, projected);
    }
    const expected = item.sameNormal === 1 ? target.normal : [-target.normal[0], -target.normal[1], -target.normal[2]];
    closeVec(info.normal, expected);
  }
});
