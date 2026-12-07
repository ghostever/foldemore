import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_COLORS,
  DEFAULT_GLOBAL_STEP,
  DEFAULT_GLOBAL_THICKNESS,
  STORAGE_VERSION,
  bakeWorldOffsetState,
  clampFoldStep,
  createState,
  deserializeState,
  foldAngle,
  foldStepLimit,
  normalizeGlobalStep,
  normalizeEdgeSmoothAngle,
  normalizeHexColor,
  resolveColors,
  serializeState,
  withCounters,
} from '../../src/core/model.js';
import { matrixIdentity, matrixFromTranslation } from '../../src/core/geom.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function sampleState() {
  const state = createState();
  state.vertices = {
    v1: { id: 'v1', pos: [0, 0] },
    v2: { id: 'v2', pos: [10, 0] },
  };
  state.lineSegs = { s1: { id: 's1', a: 'v1', b: 'v2' } };
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      edgeIds: ['s1'],
      hingeEdgeId: 's1',
      parentId: null,
      childrenIds: [],
      baseMatrix: matrixIdentity(),
      foldStep: 2,
    },
  };
  state.partOrder = ['p1'];
  state.counters = { vertex: 2, seg: 1, part: 1 };
  state.globalStep = 8;
  state.globalThickness = 2;
  return state;
}

test('createState exposes contract defaults', () => {
  const state = createState();
  assert.equal(DEFAULT_GLOBAL_STEP, 360);
  assert.equal(DEFAULT_GLOBAL_THICKNESS, 1);
  assert.equal(STORAGE_VERSION, 1);
  assert.equal(state.globalStep, 360);
  assert.equal(state.globalThickness, 1);
  assert.equal(state.view, '2d');
  assert.equal(state.mode, 'select');
  assert.deepEqual(state.vertices, {});
  assert.deepEqual(state.lineSegs, {});
  assert.deepEqual(state.parts, {});
  assert.deepEqual(state.partOrder, []);
  assert.deepEqual(state.counters, { vertex: 1, seg: 1, part: 1 });
  assert.equal(state.status, '');
  assert.deepEqual(state.colors, DEFAULT_COLORS);
  assert.notEqual(state.colors, DEFAULT_COLORS, 'createState copies the palette');
  // V2 display fields (§10.2).
  assert.equal(state.showGrid, true);
  assert.equal(state.edgeColor, '#1B254B');
  assert.equal(state.edgeWidth, 2);
  assert.equal(state.edgeOccludedOpacity, 0);
});

test('normalizeGlobalStep rounds to any integer >= 2', () => {
  assert.equal(normalizeGlobalStep(8), 8);
  assert.equal(normalizeGlobalStep(7), 7);
  assert.equal(normalizeGlobalStep(10), 10);
  assert.equal(normalizeGlobalStep(9), 9);
  assert.equal(normalizeGlobalStep(6), 6);
  assert.equal(normalizeGlobalStep(5), 5);
  assert.equal(normalizeGlobalStep(3), 3);
  assert.equal(normalizeGlobalStep(2), 2);
  assert.equal(normalizeGlobalStep(1), 2);
  assert.equal(normalizeGlobalStep(0), 2);
  assert.equal(normalizeGlobalStep(-5), 2);
  assert.equal(normalizeGlobalStep(-8), 2);
  assert.equal(normalizeGlobalStep(13), 13);
  // Non-integers round to the nearest integer.
  assert.equal(normalizeGlobalStep(2.4), 2);
  assert.equal(normalizeGlobalStep(2.6), 3);
  assert.equal(normalizeGlobalStep(9.4), 9);
  assert.equal(normalizeGlobalStep(NaN), DEFAULT_GLOBAL_STEP);
  assert.equal(normalizeGlobalStep(undefined), DEFAULT_GLOBAL_STEP);
  // The default is 360 divisions = 1° per step.
  assert.equal(DEFAULT_GLOBAL_STEP, 360);
  assert.equal(normalizeGlobalStep(NaN), 360);
  assert.equal(normalizeGlobalStep(undefined), 360);
  assert.equal(normalizeGlobalStep(361), 361, 'any integer >= 2 is legal');
});

test('foldStepLimit is floor(S/2): ±180° for even S, largest reachable step for odd S', () => {
  assert.equal(foldStepLimit(8), 4);
  assert.equal(foldStepLimit(9), 4, 'S=9 -> ±4 steps = ±160°');
  assert.equal(foldStepLimit(7), 3);
  assert.equal(foldStepLimit(12), 6);
  assert.equal(foldStepLimit(2), 1);
  assert.equal(foldStepLimit(3), 1);
  assert.equal(foldStepLimit(4), 2);
  assert.equal(foldStepLimit(10), 5);
  assert.equal(foldStepLimit(1), 1, 'normalized to 2 first');
  assert.equal(foldStepLimit(0), 1);
  assert.equal(foldStepLimit(NaN), 180, 'normalized to the default 360 first');
  assert.equal(foldStepLimit(360), 180, 'default 360 -> ±180 steps = ±180°');
});

test('clampFoldStep is integer and clamped to ±foldStepLimit(S)', () => {
  // S = 8 -> ±4 steps (±180°).
  assert.equal(clampFoldStep(5, 8), 4);
  assert.equal(clampFoldStep(-5, 8), -4);
  assert.equal(clampFoldStep(4, 8), 4);
  assert.equal(clampFoldStep(-4, 8), -4);
  assert.equal(clampFoldStep(1.4, 8), 1);
  assert.equal(clampFoldStep(1.6, 8), 2);
  // S = 9 -> ±4 steps (odd step count; -4 = -160°).
  assert.equal(clampFoldStep(5, 9), 4);
  assert.equal(clampFoldStep(-5, 9), -4);
  assert.equal(clampFoldStep(4, 9), 4);
  assert.equal(clampFoldStep(-4, 9), -4);
  // S = 7 -> ±3 steps.
  assert.equal(clampFoldStep(4, 7), 3);
  assert.equal(clampFoldStep(-4, 7), -3);
  // S = 4 -> ±2 steps.
  assert.equal(clampFoldStep(3, 4), 2);
  assert.equal(clampFoldStep(-3, 4), -2);
  // S = 12 -> ±6 steps.
  assert.equal(clampFoldStep(7, 12), 6);
  assert.equal(clampFoldStep(-7, 12), -6);
  // S = 2 -> ±1 step (a single step is already 180°).
  assert.equal(clampFoldStep(1, 2), 1);
  assert.equal(clampFoldStep(-1, 2), -1);
  assert.equal(clampFoldStep(2, 2), 1);
  assert.equal(clampFoldStep(-2, 2), -1);
  assert.equal(clampFoldStep(0, 2), 0);
  // S = 10 -> ±5 steps.
  assert.equal(clampFoldStep(8, 10), 5);
  assert.equal(clampFoldStep(-8, 10), -5);
  // Default S = 360 -> ±180 steps (= ±180°).
  assert.equal(clampFoldStep(999, 360), 180);
  assert.equal(clampFoldStep(-999, 360), -180);
  assert.equal(clampFoldStep(180, 360), 180);
  assert.equal(clampFoldStep(-180, 360), -180);
  assert.equal(clampFoldStep(181, 360), 180);
  assert.equal(clampFoldStep(NaN, 8), 0);
  // Invalid globalStep is normalized first (0 -> S=2 -> ±1).
  assert.equal(clampFoldStep(9, 0), 1);
});

test('normalizeHexColor canonicalizes #RGB / #RRGGBB to uppercase', () => {
  assert.deepEqual(DEFAULT_COLORS, { a: '#FFDD00', b: '#7D9AC9', side: '#00AA55' });
  assert.equal(normalizeHexColor('#ffdd00'), '#FFDD00');
  assert.equal(normalizeHexColor('#2266ff'), '#2266FF');
  assert.equal(normalizeHexColor('#f00'), '#FF0000');
  assert.equal(normalizeHexColor('#abc'), '#AABBCC');
  assert.equal(normalizeHexColor(' #0a0 '), '#00AA00');
  // Invalid values (including a missing '#') fall back; default is A-yellow.
  assert.equal(normalizeHexColor('abc'), '#FFDD00');
  assert.equal(normalizeHexColor('FFDD00'), '#FFDD00', 'missing # is invalid -> fallback');
  assert.equal(normalizeHexColor('red'), '#FFDD00');
  assert.equal(normalizeHexColor('#12345'), '#FFDD00');
  assert.equal(normalizeHexColor(null), '#FFDD00');
  assert.equal(normalizeHexColor(undefined), '#FFDD00');
  assert.equal(normalizeHexColor(42), '#FFDD00');
  assert.equal(normalizeHexColor('', '#123456'), '#123456');
  assert.equal(normalizeHexColor('nope', '#abc'), '#AABBCC');
  // Invalid fallback itself falls back to the default A color.
  assert.equal(normalizeHexColor('nope', 'also-bad'), '#FFDD00');
});

test('resolveColors fills partial/invalid palettes from DEFAULT_COLORS', () => {
  assert.deepEqual(resolveColors(undefined), DEFAULT_COLORS);
  assert.deepEqual(resolveColors(null), DEFAULT_COLORS);
  assert.deepEqual(resolveColors({}), DEFAULT_COLORS);
  assert.deepEqual(resolveColors('garbage'), DEFAULT_COLORS);
  assert.deepEqual(resolveColors({ a: '#00ff00', b: 'bad', side: '#f0f' }), {
    a: '#00FF00',
    b: '#7D9AC9',
    side: '#FF00FF',
  });
});

test('foldAngle converts steps to radians', () => {
  near(foldAngle(2, 8), Math.PI / 2);
  near(foldAngle(1, 8), Math.PI / 4);
  near(foldAngle(-2, 8), -Math.PI / 2);
  near(foldAngle(3, 12), Math.PI / 2);
  near(foldAngle(4, 8), Math.PI, 1e-9);
  near(foldAngle(-4, 8), -Math.PI, 1e-9);
  near(foldAngle(1, 2), Math.PI, 1e-9);
  near(foldAngle(0, 8), 0);
});

test('serializeState drops transient fields and round-trips', () => {
  const state = sampleState();
  state.hoverPartId = 'p1';
  state.hoverEdgeId = 's1';
  state.hoverVertexId = 'v1';
  state.bindParentId = 'p1';
  state.status = 'hello';
  state.drawContours = [[[0, 0], [1, 0], [1, 1]]];
  state.drawPoints = [[0, 0], [5, 0]];
  state.drawPreview = [9, 9];
  state.snapVertexId = 'v1';
  state.selectedPartId = 'p1';
  state.selectedEdgeIds = ['s1'];
  state.view = '3d';
  state.mode = 'fold';

  const serialized = serializeState(state);
  assert.equal(serialized.version, STORAGE_VERSION);
  for (const key of [
    'hoverPartId',
    'hoverEdgeId',
    'hoverVertexId',
    'bindParentId',
    'status',
    'drawPreview',
    'snapVertexId',
  ]) {
    assert.ok(!(key in serialized), `${key} must not be serialized`);
  }
  assert.equal(serialized.view, '3d');
  assert.equal(serialized.mode, 'fold');
  assert.equal(serialized.globalStep, 8);
  assert.equal(serialized.globalThickness, 2);
  assert.deepEqual(serialized.partOrder, ['p1']);

  const restored = deserializeState(JSON.parse(JSON.stringify(serialized)));
  assert.ok(restored);
  assert.deepEqual(restored.vertices, state.vertices);
  assert.deepEqual(restored.lineSegs, state.lineSegs);
  assert.deepEqual(restored.partOrder, ['p1']);
  assert.deepEqual(restored.parts.p1.rings, state.parts.p1.rings);
  assert.equal(restored.parts.p1.hingeEdgeId, 's1');
  assert.equal(restored.parts.p1.parentId, null);
  assert.deepEqual(restored.parts.p1.baseMatrix, matrixIdentity());
  assert.equal(restored.parts.p1.foldStep, 2);
  assert.equal(restored.selectedPartId, 'p1');
  assert.deepEqual(restored.selectedEdgeIds, ['s1']);
  assert.equal(restored.globalStep, 8);
  assert.equal(restored.globalThickness, 2);
  assert.equal(restored.status, '');
  // 草稿几何现在随项目持久化；预览/吸附等瞬态字段仍不落盘
  assert.deepEqual(restored.drawPoints, [[0, 0], [5, 0]]);
  assert.deepEqual(restored.drawContours, [[[0, 0], [1, 0], [1, 1]]]);
  assert.deepEqual(serialized.colors, DEFAULT_COLORS);
  assert.deepEqual(restored.colors, DEFAULT_COLORS);
});

test('serializeState normalizes globalStep and clamps foldStep', () => {
  const state = sampleState();
  state.globalStep = 7;
  state.parts.p1.foldStep = 99;
  const serialized = serializeState(state);
  assert.equal(serialized.globalStep, 7);
  assert.equal(serialized.parts.p1.foldStep, 3, 'S=7 -> limit 3');
  // Colors are normalized and always emitted, even for partial input.
  state.colors = { a: '#0f0', b: 'bad' };
  assert.deepEqual(serializeState(state).colors, {
    a: '#00FF00',
    b: '#7D9AC9',
    side: '#00AA55',
  });
});

test('deserializeState rejects bad data', () => {
  assert.equal(deserializeState(null), null);
  assert.equal(deserializeState(undefined), null);
  assert.equal(deserializeState([]), null);
  assert.equal(deserializeState('nope'), null);
  assert.equal(deserializeState({}), null);
  assert.equal(deserializeState({ version: 2, vertices: {}, lineSegs: {}, parts: {} }), null);
  assert.equal(deserializeState({ version: 1 }), null);
  assert.equal(
    deserializeState({ version: 1, vertices: [], lineSegs: {}, parts: {} }),
    null,
  );
  assert.equal(
    deserializeState({ version: 1, vertices: { v1: { id: 'v1', pos: [NaN, 0] } }, lineSegs: {}, parts: {} }),
    null,
  );
  assert.equal(
    deserializeState({ version: 1, vertices: { v1: { id: 'v1', pos: 'bad' } }, lineSegs: {}, parts: {} }),
    null,
  );
  assert.equal(
    deserializeState({ version: 1, vertices: {}, lineSegs: { s1: { id: 's1' } }, parts: {} }),
    null,
  );
});

test('deserializeState repairs optional / dangling data', () => {
  const restored = deserializeState({
    version: 1,
    vertices: { v1: { pos: [0, 0] }, v2: { pos: [10, 0] } },
    lineSegs: {
      s1: { a: 'v1', b: 'v2' },
      s2: { a: 'v1', b: 'missing' }, // dangling -> dropped
    },
    parts: {
      p1: { rings: [[[0, 0], [10, 0], [10, 10]]], parentId: 'missing' }, // dangling parent -> root
    },
    globalStep: 7,
    globalThickness: -3,
  });
  assert.ok(restored);
  assert.deepEqual(Object.keys(restored.lineSegs), ['s1']);
  assert.equal(restored.parts.p1.parentId, null);
  assert.deepEqual(restored.parts.p1.childrenIds, []);
  assert.equal(restored.parts.p1.foldStep, 0);
  assert.equal(restored.parts.p1.hingeEdgeId, null);
  assert.deepEqual(restored.parts.p1.baseMatrix, matrixIdentity());
  assert.equal(restored.globalStep, 7);
  assert.equal(restored.globalThickness, 1, 'invalid thickness falls back to the default');
  assert.deepEqual(restored.colors, DEFAULT_COLORS, 'missing colors fall back to defaults');
  assert.deepEqual(restored.partOrder, ['p1']);
  assert.deepEqual(restored.counters, { vertex: 3, seg: 2, part: 2 });
});

test('deserializeState keeps hierarchy consistent and clamps steps', () => {
  const restored = deserializeState({
    version: 1,
    vertices: {
      v1: { pos: [0, 0] },
      v2: { pos: [10, 0] },
    },
    lineSegs: { s1: { a: 'v1', b: 'v2' } },
    parts: {
      p1: { rings: [[[0, 0], [10, 0], [10, 10]]], hingeEdgeId: 's1', foldStep: 9 },
      p2: { rings: [[[0, 0], [-10, 0], [-10, 10]]], parentId: 'p1', foldStep: -2 },
    },
    partOrder: ['p2'],
    globalStep: 8,
  });
  assert.ok(restored);
  assert.deepEqual(restored.parts.p1.childrenIds, ['p2']);
  assert.deepEqual(restored.partOrder, ['p2', 'p1']);
  assert.equal(restored.parts.p1.foldStep, 4);
  assert.equal(restored.parts.p2.foldStep, -2);
  assert.deepEqual(restored.colors, DEFAULT_COLORS);
  assert.equal(restored.parts.p1.baseMatrix.length, 16);
});

test('withCounters advances counters past the highest id suffix', () => {
  const state = createState();
  state.vertices = { v1: {}, v2: {}, v7: {} };
  state.lineSegs = { s1: {}, s3: {} };
  state.parts = { p1: {}, p5: {} };
  const result = withCounters(state);
  // Counters are next-id numbers, so they must be >= maxSuffix + 1.
  assert.deepEqual(result.counters, { vertex: 8, seg: 4, part: 6 });
  assert.notEqual(result, state, 'returns a new state object');

  const keep = withCounters({
    ...createState(),
    counters: { vertex: 12, seg: 4, part: 9 },
  });
  assert.deepEqual(keep.counters, { vertex: 12, seg: 4, part: 9 });
  assert.deepEqual(createState().counters, { vertex: 1, seg: 1, part: 1 });
});

test('configurable colors persist and invalid persisted colors fall back', () => {
  const state = sampleState();
  state.colors = { a: '#0f0', b: '#2266ff', side: '#ABC' };
  const serialized = serializeState(state);
  assert.deepEqual(serialized.colors, { a: '#00FF00', b: '#2266FF', side: '#AABBCC' });
  assert.equal(serialized.version, 1, 'colors do not bump the storage version');

  const restored = deserializeState(JSON.parse(JSON.stringify(serialized)));
  assert.deepEqual(restored.colors, serialized.colors);

  // Partial / invalid persisted colors fall back per key.
  const partial = deserializeState({
    version: 1,
    vertices: {},
    lineSegs: {},
    parts: {},
    colors: { a: 'nope', b: '#112233' },
  });
  assert.deepEqual(partial.colors, { a: '#FFDD00', b: '#112233', side: '#00AA55' });

  // Legacy version-1 data without a colors field still loads with defaults.
  const legacy = deserializeState({ version: 1, vertices: {}, lineSegs: {}, parts: {} });
  assert.deepEqual(legacy.colors, DEFAULT_COLORS);
});

test('V2 display fields serialize, round-trip and normalize', () => {
  const state = sampleState();
  state.showGrid = false;
  state.edgeColor = '#0f0';
  state.edgeWidth = 3.5;
  state.edgeOccludedOpacity = 0.25;

  const serialized = serializeState(state);
  assert.equal(serialized.showGrid, false);
  assert.equal(serialized.edgeColor, '#00FF00');
  assert.equal(serialized.edgeWidth, 3.5);
  assert.equal(serialized.edgeOccludedOpacity, 0.25);

  const restored = deserializeState(JSON.parse(JSON.stringify(serialized)));
  assert.equal(restored.showGrid, false);
  assert.equal(restored.edgeColor, '#00FF00');
  assert.equal(restored.edgeWidth, 3.5);
  assert.equal(restored.edgeOccludedOpacity, 0.25);
});

test('V2 display fields clamp to their ranges and fall back on bad values', () => {
  const clamp = (patch) => serializeState({ ...createState(), ...patch });

  assert.equal(clamp({ edgeWidth: 0 }).edgeWidth, 1);
  assert.equal(clamp({ edgeWidth: -5 }).edgeWidth, 1);
  assert.equal(clamp({ edgeWidth: 99 }).edgeWidth, 8);
  assert.equal(clamp({ edgeWidth: NaN }).edgeWidth, 2);
  assert.equal(clamp({ edgeWidth: '7' }).edgeWidth, 7, 'numeric strings are accepted');

  assert.equal(clamp({ edgeOccludedOpacity: -1 }).edgeOccludedOpacity, 0);
  assert.equal(clamp({ edgeOccludedOpacity: 5 }).edgeOccludedOpacity, 1);
  assert.equal(clamp({ edgeOccludedOpacity: NaN }).edgeOccludedOpacity, 0);

  assert.equal(clamp({ edgeColor: 'nope' }).edgeColor, '#1B254B');
  assert.equal(clamp({ edgeColor: '#abc' }).edgeColor, '#AABBCC');
  assert.equal(clamp({ edgeColor: undefined }).edgeColor, '#1B254B');

  assert.equal(clamp({ showGrid: 'yes' }).showGrid, true);
  assert.equal(clamp({ showGrid: false }).showGrid, false);
  assert.equal(clamp({ showGrid: true }).showGrid, true);

  // Deserialization applies the same normalization to persisted values.
  const restored = deserializeState({
    version: 1,
    vertices: {},
    lineSegs: {},
    parts: {},
    edgeWidth: 42,
    edgeOccludedOpacity: -2,
    edgeColor: 'red',
    showGrid: false,
  });
  assert.equal(restored.edgeWidth, 8);
  assert.equal(restored.edgeOccludedOpacity, 0);
  assert.equal(restored.edgeColor, '#1B254B');
  assert.equal(restored.showGrid, false);
});

test('legacy version-1 data without V2 fields falls back to defaults', () => {
  const restored = deserializeState({ version: 1, vertices: {}, lineSegs: {}, parts: {} });
  assert.equal(restored.showGrid, true);
  assert.equal(restored.edgeColor, '#1B254B');
  assert.equal(restored.edgeWidth, 2);
  assert.equal(restored.edgeOccludedOpacity, 0);
});

test('part.visible defaults to true, persists false, and normalizes bad values', () => {
  const state = sampleState();
  // Missing visible -> serialized as true.
  assert.equal(serializeState(state).parts.p1.visible, true);

  state.parts.p1.visible = false;
  const serialized = serializeState(state);
  assert.equal(serialized.parts.p1.visible, false);
  const restored = deserializeState(JSON.parse(JSON.stringify(serialized)));
  assert.equal(restored.parts.p1.visible, false);

  // Invalid values normalize to the default (visible).
  state.parts.p1.visible = 'no';
  assert.equal(serializeState(state).parts.p1.visible, true);

  // Old version-1 data without part.visible.
  const legacy = deserializeState({
    version: 1,
    vertices: { v1: { pos: [0, 0] }, v2: { pos: [10, 0] }, v3: { pos: [10, 10] } },
    lineSegs: { s1: { a: 'v1', b: 'v2' } },
    parts: { p1: { rings: [[[0, 0], [10, 0], [10, 10]]] } },
  });
  assert.equal(legacy.parts.p1.visible, true);
});

test('default thickness is 1, explicit 0 is kept and invalid values fall back', () => {
  assert.equal(DEFAULT_GLOBAL_THICKNESS, 1);
  assert.equal(createState().globalThickness, 1);

  // Explicit 0 means zero-thickness sheet mode and must be preserved.
  const zero = serializeState({ ...createState(), globalThickness: 0 });
  assert.equal(zero.globalThickness, 0);

  // Positive values round-trip unchanged.
  const custom = { ...createState(), globalThickness: 2.5 };
  const restored = deserializeState(JSON.parse(JSON.stringify(serializeState(custom))));
  assert.equal(restored.globalThickness, 2.5);

  // Missing / invalid values fall back to the default instead of 0.
  for (const bad of [undefined, null, NaN, -3, 'abc', '']) {
    assert.equal(
      serializeState({ ...createState(), globalThickness: bad }).globalThickness,
      1,
      `serialize fallback for ${String(bad)}`,
    );
  }
  const legacyMissing = deserializeState({ version: 1, vertices: {}, lineSegs: {}, parts: {} });
  assert.equal(legacyMissing.globalThickness, 1);
  const legacyInvalid = deserializeState({
    version: 1,
    vertices: {},
    lineSegs: {},
    parts: {},
    globalThickness: -5,
  });
  assert.equal(legacyInvalid.globalThickness, 1);
});

test('serializeState is stable across a JSON round trip', () => {
  const state = sampleState();
  state.parts.p1.baseMatrix = matrixFromTranslation(5, 0, 0);
  const once = serializeState(state);
  const twice = serializeState(deserializeState(JSON.parse(JSON.stringify(once))));
  assert.deepEqual(twice, once);
});


test('bakeWorldOffsetState shifts only 3D root poses and timeline positions', () => {
  const state = createState();
  state.workspace = 'animation';
  state.view = '3d';
  state.worldOffset = [10, 20, 30];
  state.vertices = { v1: { id: 'v1', pos: [1, 2] } };
  state.lineSegs = {};
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      edgeIds: [],
      hingeEdgeId: null,
      parentId: null,
      childrenIds: [],
      baseMatrix: matrixIdentity(),
      foldStep: 0,
      freeMatrix: matrixFromTranslation(1, 2, 3),
    },
  };
  state.partOrder = ['p1'];
  state.animationPose = { p1: { foldStep: 0, freeMatrix: matrixFromTranslation(1, 2, 3) } };
  state.timeline = {
    duration: 5,
    tracks: [{
      id: 'root:p1', type: 'root', rootPartId: 'p1',
      channels: {
        pose: { keys: [] },
        position: { keys: [{ id: 'k1', time: 1, value: [1, 2, 3] }] },
        rotation: { keys: [] },
      },
    }],
  };
  const baked = bakeWorldOffsetState(serializeState(state));
  assert.equal(baked.parts.p1.freeMatrix[12], 11);
  assert.equal(baked.parts.p1.freeMatrix[13], 22);
  assert.equal(baked.parts.p1.freeMatrix[14], 33);
  assert.equal(baked.animationPose.p1.freeMatrix[12], 11);
  assert.deepEqual(baked.timeline.tracks[0].channels.position.keys[0].value, [11, 22, 33]);
  assert.deepEqual(baked.worldOffset, [0, 0, 0]);
  // 2D geometry and texture-independent data are untouched.
  assert.deepEqual(baked.vertices.v1.pos, [1, 2]);
  assert.deepEqual(baked.parts.p1.rings[0][0], [0, 0]);
});

test('edge smooth angle defaults to 10 and clamps to 0–45', () => {
  assert.equal(normalizeEdgeSmoothAngle(undefined), 10);
  assert.equal(normalizeEdgeSmoothAngle('abc'), 10);
  assert.equal(normalizeEdgeSmoothAngle(0), 0);
  assert.equal(normalizeEdgeSmoothAngle('12'), 12);
  assert.equal(normalizeEdgeSmoothAngle(-5), 0);
  assert.equal(normalizeEdgeSmoothAngle(99), 45);
  // 迁移：旧项目没有该字段时回落到默认值
  const state = createState();
  assert.equal(state.edgeSmoothAngle, 10);
  const roundTrip = deserializeState(serializeState(state));
  assert.equal(roundTrip.edgeSmoothAngle, 10);
});

