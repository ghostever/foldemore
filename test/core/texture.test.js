import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createState,
  createTextureState,
  serializeState,
  deserializeState,
  normalizeTextureState,
  normalizeRotationSnapStep,
} from '../../src/core/model.js';
import { createStore } from '../../src/client/store.js';
import { imageUVToFace } from '../../src/core/texture.js';

test('texture state defaults empty for both faces', () => {
  const state = createState();
  assert.equal(state.texture.faces.a.assetId, null);
  assert.equal(state.texture.faces.b.assetId, null);
  assert.deepEqual(state.texture.faces.a.pins, []);
});

test('texture normalizes A/B independently and keeps valid pins', () => {
  const normalized = normalizeTextureState({
    mirrorAxisX: 12,
    faces: {
      a: {
        assetId: 'a'.repeat(64),
        imageWidth: 100,
        imageHeight: 50,
        transform: { cx: 3, cy: 4, scale: 0.5, angle: 0.2 },
        pins: [
          { image: [0.1, 0.2], target: [1, 2] },
          { image: [0.8, 0.9], target: [7, 8] },
        ],
      },
      b: {
        assetId: 'b'.repeat(64),
        imageWidth: 20,
        imageHeight: 40,
        transform: { cx: -1, cy: 2, scale: 2, angle: -0.1 },
        pins: [],
      },
    },
  });
  assert.equal(normalized.mirrorAxisX, 12);
  assert.equal(normalized.faces.a.imageWidth, 100);
  assert.equal(normalized.faces.b.imageHeight, 40);
  assert.equal(normalized.faces.a.pins.length, 2);
  assert.equal(normalized.faces.a.pins[1].target[0], 7);
});

test('texture survives serialize/deserialize without binary payload', () => {
  const state = createState();
  state.texture.mirrorAxisX = 10;
  state.texture.faces.a = {
    assetId: 'c'.repeat(64),
    imageWidth: 300,
    imageHeight: 200,
    transform: { cx: 10, cy: 20, scale: 0.8, angle: 0.3 },
    pins: [
      { image: [0.2, 0.3], target: [4, 5] },
      { image: [0.7, 0.8], target: [9, 10] },
    ],
  };
  const serialized = serializeState(state);
  assert.equal(serialized.texture.faces.a.assetId, 'c'.repeat(64));
  assert.equal(serialized.texture.faces.a.pins.length, 2);
  assert.equal(JSON.stringify(serialized.texture).includes('data:image'), false);
  const restored = deserializeState(serialized);
  assert.equal(restored.texture.faces.a.imageWidth, 300);
  assert.equal(restored.texture.faces.b.assetId, null);
  assert.equal(restored.texture.mirrorAxisX, 10);
});

test('rotation snap stays in the six allowed steps', () => {
  assert.equal(normalizeRotationSnapStep(5), 5);
  assert.equal(normalizeRotationSnapStep(15), 0);
  assert.equal(normalizeRotationSnapStep(90), 90);
  assert.equal(normalizeRotationSnapStep('x'), 0);
});

test('null mirror axis stays null instead of coercing to 0', () => {
  const normalized = normalizeTextureState({ mirrorAxisX: null, faces: { a: null, b: null } });
  assert.equal(normalized.mirrorAxisX, null);
  const empty = normalizeTextureState({ faces: { a: null, b: null } });
  assert.equal(empty.mirrorAxisX, null);
});

test('legacy pins migrate their image anchor to the current target position', () => {
  const face = {
    imageWidth: 100,
    imageHeight: 100,
    transform: { cx: 0, cy: 0, scale: 1, angle: 0 },
    pins: [
      { image: [0.25, 0.25], target: [30, 30] },
      { image: [0.75, 0.75], target: [10, 10] },
    ],
  };
  const normalized = normalizeTextureState({ faces: { a: { assetId: 'd'.repeat(64), ...face } } });
  const pins = normalized.faces.a.pins;
  assert.equal(pins[0].target[0], 30);
  const p0 = imageUVToFace(normalized.faces.a, pins[0].image[0], pins[0].image[1]);
  const p1 = imageUVToFace(normalized.faces.a, pins[1].image[0], pins[1].image[1]);
  assert.ok(Math.hypot(p0[0] - 30, p0[1] - 30) < 1e-9);
  assert.ok(Math.hypot(p1[0] - 10, p1[1] - 10) < 1e-9);
});

test('尺寸校准同步缩放贴图坐标（transform / 镜像轴 / 图钉）', () => {
  const state = createState();
  state.parts = {
    p1: { id: 'p1', parentId: null, rings: [[[0, 0], [100, 0], [100, 100], [0, 100]]], edgeIds: [] },
  };
  state.texture = createTextureState();
  state.texture.faces.a = {
    assetId: 'asset-a',
    imageWidth: 100,
    imageHeight: 100,
    transform: { cx: 10, cy: 20, scale: 2, angle: 0, flipX: false, flipY: false },
    pins: [{ image: [0.5, 0.5], target: [10, 20] }],
  };
  state.texture.mirrorAxisX = 50;
  const store = createStore({ initialState: state });
  store.actions.startCalibration();
  store.actions.addCalibrationPoint([0, 0]);
  store.actions.addCalibrationPoint([100, 0]);
  const result = store.actions.applyCalibration(200, 'mm'); // 100 单位 -> 200mm，缩放 ×2
  assert.equal(result.ok, true);
  assert.equal(result.factor, 2);
  const next = store.get();
  const t = next.texture.faces.a.transform;
  assert.equal(t.cx, 20);
  assert.equal(t.cy, 40);
  assert.equal(t.scale, 4);
  assert.equal(next.texture.faces.a.pins[0].target[0], 20);
  assert.equal(next.texture.faces.a.pins[0].target[1], 40);
  assert.equal(next.texture.mirrorAxisX, 100);
  // 零件同步缩放（回归保护）
  assert.equal(next.parts.p1.rings[0][2][0], 200);
});
