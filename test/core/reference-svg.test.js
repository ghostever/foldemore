import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, deserializeState, serializeState } from '../../src/core/model.js';

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">
  <line x1="0" y1="0" x2="100" y2="0"/>
  <line x1="0" y1="0" x2="0" y2="80"/>
</svg>`;

test('SVG reference keeps metadata and can be cleared', () => {
  const store = createStore({ initialState: createState() });
  const result = store.actions.importSvgText(SVG, 'plan.svg');
  assert.equal(result.ok, true);
  const state = store.get();
  assert.equal(state.referenceMeta.kind, 'svg');
  assert.equal(state.referenceMeta.name, 'plan.svg');
  assert.equal(state.referenceMeta.width, 100);
  assert.equal(state.referenceMeta.height, 80);
  assert.ok(Object.values(state.vertices).some((v) => v.guide === true));
  assert.ok(Object.values(state.lineSegs).some((s) => s.guide === true));

  const cleared = store.actions.clearReference();
  assert.equal(cleared.ok, true);
  const after = store.get();
  assert.equal(after.referenceMeta, null);
  assert.equal(Object.values(after.vertices).some((v) => v.guide === true), false);
  assert.equal(Object.values(after.lineSegs).some((s) => s.guide === true), false);
});

test('replacing SVG reference removes previous guide layer', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(SVG, 'first.svg');
  const firstSegs = Object.keys(store.get().lineSegs).length;
  const again = store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="30" y2="30"/></svg>', 'second.svg');
  assert.equal(again.ok, true);
  assert.equal(store.get().referenceMeta.name, 'second.svg');
  assert.ok(Object.keys(store.get().lineSegs).length <= firstSegs);
  assert.equal(store.get().referenceImage, null);
});

test('SVG reference metadata round-trips through serialization', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(SVG, 'plan.svg');
  const restored = deserializeState(serializeState(store.get()));
  assert.ok(restored);
  assert.equal(restored.referenceMeta.kind, 'svg');
  assert.equal(restored.referenceMeta.name, 'plan.svg');
});
