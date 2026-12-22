import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, serializeState, deserializeState, normalizeGridStep, normalizeGridSnap } from '../../src/core/model.js';

test('网格：默认固定间距 10，默认吸附开启', () => {
  const state = createState();
  assert.equal(state.gridStep, 10);
  assert.equal(state.gridSnap, true);
});

test('网格：间距与吸附状态随项目序列化/反序列化', () => {
  const state = createState();
  state.gridStep = 2.5;
  state.gridSnap = false;
  const restored = deserializeState(JSON.parse(JSON.stringify(serializeState(state))));
  assert.equal(restored.gridStep, 2.5);
  assert.equal(restored.gridSnap, false);
});

test('网格：非法/非正间距回落默认值', () => {
  assert.equal(normalizeGridStep(0), 10);
  assert.equal(normalizeGridStep(-3), 10);
  assert.equal(normalizeGridStep('bad'), 10);
  assert.equal(normalizeGridStep(0.0001), 0.001);
  assert.equal(normalizeGridSnap(undefined), true);
  assert.equal(normalizeGridSnap(false), false);
});
