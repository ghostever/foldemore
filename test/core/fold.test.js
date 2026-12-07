import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AVOIDANCE_OFFSET_FACTOR,
  computeMatrices,
  descendants,
  isAvoidanceActive,
  wouldCycle,
} from '../../src/core/fold.js';
import { createState, foldAngle, foldStepLimit } from '../../src/core/model.js';
import { matrixFromTranslation, matrixIdentity, matrixTransformPoint } from '../../src/core/geom.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const nearVec = (actual, expected, eps = 1e-9) => {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) near(actual[i], expected[i], eps);
};

/**
 * Expected position of the p1 fixture point (x,y,0) after a B-face secondary
 * axis switch (thickness avoidance): local = T(0,0,+t) R(-x hinge) T(0,0,-t).
 */
function axisSwitchPoint(x, y, foldStep, globalStep, thickness) {
  const phi = -foldAngle(foldStep, globalStep); // = -theta (hinge direction flips)
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const offset = thickness;
  return [x, y * c - offset * s, y * s + offset * c - offset];
}

function makePart(id, rings, extra = {}) {
  return {
    id,
    rings,
    edgeIds: [],
    hingeEdgeId: null,
    parentId: null,
    childrenIds: [],
    baseMatrix: matrixIdentity(),
    foldStep: 0,
    ...extra,
  };
}

/**
 * p1: square on the +Y side of its hinge (the X axis), so a positive step
 * folds it toward -Z. p2: square on the -X side, hinge is the Y axis; its
 * matrix must be p1's matrix times its own rotation.
 */
function twoPartState({ p1Step = 2, p2Step = 2, globalStep = 8, thickness = 0 } = {}) {
  const state = createState();
  state.globalStep = globalStep;
  state.globalThickness = thickness;
  state.vertices = {
    v1: { id: 'v1', pos: [0, 0] },
    v2: { id: 'v2', pos: [10, 0] },
    v3: { id: 'v3', pos: [0, 0] },
    v4: { id: 'v4', pos: [0, 10] },
  };
  state.lineSegs = {
    s1: { id: 's1', a: 'v1', b: 'v2' },
    s2: { id: 's2', a: 'v3', b: 'v4' },
  };
  state.parts = {
    p1: makePart('p1', [[[0, 0], [10, 0], [10, 10], [0, 10]]], {
      edgeIds: ['s1'],
      hingeEdgeId: 's1',
      foldStep: p1Step,
    }),
    p2: makePart('p2', [[[-10, 0], [0, 0], [0, 10], [-10, 10]]], {
      edgeIds: ['s2'],
      hingeEdgeId: 's2',
      parentId: 'p1',
      foldStep: p2Step,
    }),
  };
  state.partOrder = ['p1', 'p2'];
  state.parts.p1.childrenIds = ['p2'];
  return state;
}

/** p0 (root, no hinge) -> p1 -> p2, used for the avoidance tests. */
function avoidanceState({ p1Step, thickness } = {}) {
  const state = twoPartState({ p1Step, p2Step: 0, thickness });
  state.parts.p0 = makePart('p0', [[[100, 0], [110, 0], [110, 10], [100, 10]]]);
  state.parts.p1.parentId = 'p0';
  state.parts.p0.childrenIds = ['p1'];
  state.partOrder = ['p0', 'p1', 'p2'];
  return state;
}

test('positive foldStep folds the part toward -Z (90° at step 2, S=8)', () => {
  const state = twoPartState({ p1Step: 2, p2Step: 2 });
  const { matrices, avoided, errors } = computeMatrices(state, 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(avoided, {});

  // p1 rotated +90° around its hinge: centroid (5,5) -> (5,0,-5).
  nearVec(matrixTransformPoint(matrices.p1, [5, 5, 0]), [5, 0, -5]);
  nearVec(matrixTransformPoint(matrices.p1, [0, 0, 0]), [0, 0, 0]);
  // p2 is folded inside p1's frame; its vertex (0,10) lands on (0,0,-10).
  nearVec(matrixTransformPoint(matrices.p2, [0, 10, 0]), [0, 0, -10], 1e-9);
  // p2's own rotation then p1's rotation: (0,0) stays at the hinge.
  nearVec(matrixTransformPoint(matrices.p2, [0, 0, 0]), [0, 0, 0]);
});

test('negative foldStep folds the part toward +Z (parent thickness side)', () => {
  const state = twoPartState({ p1Step: -2, p2Step: 0, thickness: 0 });
  const { matrices, avoided } = computeMatrices(state, 0);
  assert.deepEqual(avoided, {});
  nearVec(matrixTransformPoint(matrices.p1, [5, 5, 0]), [5, 0, 5]);
});

test('foldStep 0 restores the flat pose (rotation undo)', () => {
  const folded = twoPartState({ p1Step: 2, p2Step: 2 });
  const foldedResult = computeMatrices(folded, 0);
  assert.ok(Math.abs(matrixTransformPoint(foldedResult.matrices.p1, [5, 5, 0])[2]) > 1);

  const flat = twoPartState({ p1Step: 0, p2Step: 0 });
  const flatResult = computeMatrices(flat, 0);
  assert.deepEqual(flatResult.matrices.p1, matrixIdentity());
  assert.deepEqual(flatResult.matrices.p2, matrixIdentity());
  nearVec(matrixTransformPoint(flatResult.matrices.p1, [5, 5, 0]), [5, 5, 0]);
  assert.deepEqual(flatResult.avoided, {});
});

test('fold angle follows globalStep (60° for step 2 at S=12)', () => {
  const state = twoPartState({ p1Step: 2, p2Step: 0, globalStep: 12 });
  const { matrices } = computeMatrices(state, 0);
  const point = matrixTransformPoint(matrices.p1, [5, 5, 0]);
  near(point[0], 5);
  near(point[1], 2.5);
  near(point[2], -5 * Math.sin(Math.PI / 3));
});

test('hinge direction is flipped so positive steps always go to -Z', () => {
  const state = createState();
  state.globalStep = 8; // explicit: 2 steps = 90°
  state.vertices = {
    v1: { id: 'v1', pos: [0, 0] },
    v2: { id: 'v2', pos: [10, 0] },
  };
  state.lineSegs = { s1: { id: 's1', a: 'v1', b: 'v2' } };
  // Part lies below the hinge (negative Y).
  state.parts = {
    q: makePart('q', [[[0, -10], [10, -10], [10, 0], [0, 0]]], {
      hingeEdgeId: 's1',
      foldStep: 2,
    }),
  };
  const { matrices } = computeMatrices(state, 0);
  nearVec(matrixTransformPoint(matrices.q, [5, -5, 0]), [5, 0, -5]);
});

test('baseMatrix is multiplied in', () => {
  const state = createState();
  state.parts = {
    p1: makePart('p1', [[[0, 0], [10, 0], [10, 10], [0, 10]]], {
      baseMatrix: matrixFromTranslation(100, 0, 0),
    }),
  };
  const { matrices } = computeMatrices(state, 0);
  nearVec(matrixTransformPoint(matrices.p1, [1, 2, 0]), [101, 2, 0]);
});

test('positive folds use the A-face hinge; beyond 90° shift outward', () => {
  const at45 = computeMatrices(avoidanceState({ p1Step: 1, thickness: 4 }), 4);
  assert.deepEqual(at45.avoided, {});
  const at90 = computeMatrices(avoidanceState({ p1Step: 2, thickness: 4 }), 4);
  assert.deepEqual(at90.avoided, {});
  nearVec(matrixTransformPoint(at90.matrices.p1, [5, 5, 0]), [5, 0, -5]);
  const at135 = computeMatrices(avoidanceState({ p1Step: 3, thickness: 4 }), 4);
  assert.deepEqual(at135.avoided, { p1: true });
  nearVec(matrixTransformPoint(at135.matrices.p1, [5, 5, 0]), [5, -3.5355339059327373, -7.535533905932738]);
  const at180 = computeMatrices(avoidanceState({ p1Step: 4, thickness: 4 }), 4);
  nearVec(matrixTransformPoint(at180.matrices.p1, [0, 0, 0]), [0, 0, -8]);
  nearVec(matrixTransformPoint(at180.matrices.p1, [5, 5, 0]), [5, -5, -8]);
});

test('negative folds use the B-face hinge; beyond -90° shift outward', () => {
  const atNeg45 = computeMatrices(avoidanceState({ p1Step: -1, thickness: 4 }), 4);
  assert.deepEqual(atNeg45.avoided, {});
  const atNeg90 = computeMatrices(avoidanceState({ p1Step: -2, thickness: 4 }), 4);
  assert.deepEqual(atNeg90.avoided, {});
  nearVec(matrixTransformPoint(atNeg90.matrices.p1, [5, 5, 0]), [5, -4, 1]);
  const atNeg135 = computeMatrices(avoidanceState({ p1Step: -3, thickness: 4 }), 4);
  assert.deepEqual(atNeg135.avoided, { p1: true });
  nearVec(matrixTransformPoint(atNeg135.matrices.p1, [5, 5, 0]), [5, -6.363961030678928, 0.7071067811865479]);
  const atNeg180 = computeMatrices(avoidanceState({ p1Step: -4, thickness: 4 }), 4);
  nearVec(matrixTransformPoint(atNeg180.matrices.p1, [0, 0, 0]), [0, 0, 0]);
  nearVec(matrixTransformPoint(atNeg180.matrices.p1, [5, 5, 0]), [5, -5, 0]);
});

test('zero thickness and root parts keep the base axis', () => {
  const flat = computeMatrices(avoidanceState({ p1Step: -2, thickness: 0 }), 0);
  assert.deepEqual(flat.avoided, {});
  nearVec(matrixTransformPoint(flat.matrices.p1, [5, 5, 0]), [5, 0, 5]);

  const rootState = twoPartState({ p1Step: -2, p2Step: 0, thickness: 4 });
  const root = computeMatrices(rootState, 4);
  assert.deepEqual(root.avoided, {});
  nearVec(matrixTransformPoint(root.matrices.p1, [5, 5, 0]), [5, 0, 5]);
});

test('isAvoidanceActive switches strictly beyond ±90°', () => {
  const parts = avoidanceState({ p1Step: 0, thickness: 4 }).parts;
  const p1 = { ...parts.p1 };
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: 1 }, 4, 8), false);
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: 2 }, 4, 8), false);
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: 3 }, 4, 8), true);
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: -2 }, 4, 8), false);
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: -3 }, 4, 8), true);
  assert.equal(isAvoidanceActive(parts, { ...p1, foldStep: -3 }, 0, 8), false);
});

test('positive folds switch child hinge again beyond 170°', () => {
  const at170 = computeMatrices(avoidanceState({ p1Step: 3, thickness: 4 }), 4);
  const at180 = computeMatrices(avoidanceState({ p1Step: 4, thickness: 4 }), 4);
  assert.notDeepEqual(at170.matrices.p1, at180.matrices.p1);
  nearVec(matrixTransformPoint(at180.matrices.p1, [0, 0, 0]), [0, 0, -8]);
});

test('foldStep clamping still works', () => {
  const state = avoidanceState({ p1Step: 99, thickness: 4 });
  const { avoided, matrices } = computeMatrices(state, 4);
  assert.deepEqual(avoided, { p1: true });
  nearVec(matrixTransformPoint(matrices.p1, [0, 0, 0]), [0, 0, -8]);
});

/* ------------------------- hierarchy utilities ------------------------- */

function hierarchyParts() {
  return {
    a: makePart('a', []),
    b: makePart('b', [], { parentId: 'a' }),
    c: makePart('c', [], { parentId: 'b' }),
    d: makePart('d', []),
  };
}

test('descendants walks the whole subtree', () => {
  const parts = hierarchyParts();
  assert.deepEqual(descendants(parts, 'a'), ['b', 'c']);
  assert.deepEqual(descendants(parts, 'b'), ['c']);
  assert.deepEqual(descendants(parts, 'c'), []);
  assert.deepEqual(descendants(parts, 'd'), []);
  assert.deepEqual(descendants(parts, 'missing'), []);
  // Cycle-safe.
  const cyclic = {
    x: makePart('x', [], { parentId: 'y' }),
    y: makePart('y', [], { parentId: 'x' }),
  };
  assert.deepEqual(descendants(cyclic, 'x'), ['y']);
});

test('wouldCycle detects self-binding and ancestor cycles', () => {
  const parts = hierarchyParts();
  assert.equal(wouldCycle(parts, 'a', 'a'), true);
  assert.equal(wouldCycle(parts, 'c', 'a'), true, 'a is an ancestor of c');
  assert.equal(wouldCycle(parts, 'b', 'a'), true, 'a is the parent of b');
  assert.equal(wouldCycle(parts, 'a', 'd'), false);
  assert.equal(wouldCycle(parts, 'missing', 'a'), false);
});

test('a part listed as its own parent is reported as an error', () => {
  const state = createState();
  state.parts = {
    p1: makePart('p1', [[[0, 0], [10, 0], [10, 10]]], { parentId: 'p1' }),
  };
  const { matrices, errors } = computeMatrices(state, 0);
  assert.ok(errors.some((e) => e.includes('own parent')));
  assert.deepEqual(matrices.p1, matrixIdentity());
});
