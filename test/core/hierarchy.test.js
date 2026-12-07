import test from 'node:test';
import assert from 'node:assert/strict';

import { attachChild, canBind, detachChild } from '../../src/core/hierarchy.js';
import { matrixIdentity } from '../../src/core/geom.js';

function part(id, parentId = null, childrenIds = []) {
  return {
    id,
    rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
    edgeIds: [],
    hingeEdgeId: null,
    parentId,
    childrenIds,
    baseMatrix: matrixIdentity(),
    foldStep: 0,
  };
}

function makeParts() {
  return {
    a: part('a', null, ['b']),
    b: part('b', 'a'),
    c: part('c'),
  };
}

test('canBind accepts a valid binding', () => {
  const parts = makeParts();
  assert.deepEqual(canBind(parts, 'a', 'c'), { ok: true });
  assert.deepEqual(canBind(parts, 'b', 'c'), { ok: true });
});

test('canBind rejects self-binding, duplicate parents, cycles and missing parts', () => {
  const parts = makeParts();
  const self = canBind(parts, 'a', 'a');
  assert.equal(self.ok, false);
  assert.match(self.error, /itself/);

  const duplicate = canBind(parts, 'c', 'b');
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already/);

  const cycle = canBind(parts, 'b', 'a');
  assert.equal(cycle.ok, false);
  assert.match(cycle.error, /cycle/);

  assert.equal(canBind(parts, 'ghost', 'a').ok, false);
  assert.equal(canBind(parts, 'a', 'ghost').ok, false);
  assert.equal(canBind(null, 'a', 'b').ok, false);
  assert.equal(canBind(parts, '', 'c').ok, false);
});

test('attachChild is pure and updates both sides of the link', () => {
  const parts = makeParts();
  const next = attachChild(parts, 'a', 'c');

  assert.notEqual(next, parts);
  assert.equal(next.c.parentId, 'a');
  assert.deepEqual(next.a.childrenIds, ['b', 'c']);
  // Input untouched.
  assert.equal(parts.c.parentId, null);
  assert.deepEqual(parts.a.childrenIds, ['b']);
  // Unrelated entries are shared (shallow copy semantics).
  assert.equal(next.b, parts.b);
});

test('attachChild leaves the record untouched when the binding is invalid', () => {
  const parts = makeParts();
  const before = JSON.parse(JSON.stringify(parts));
  const next = attachChild(parts, 'b', 'a'); // would create a cycle
  assert.equal(next, parts);
  assert.equal(next.a.parentId, null);
  assert.deepEqual(JSON.parse(JSON.stringify(parts)), before);

  const self = attachChild(parts, 'a', 'a');
  assert.equal(self, parts);
});

test('detachChild removes the link and is pure', () => {
  const parts = makeParts();
  const next = detachChild(parts, 'b');
  assert.notEqual(next, parts);
  assert.equal(next.b.parentId, null);
  assert.deepEqual(next.a.childrenIds, []);
  assert.equal(parts.b.parentId, 'a');
  assert.deepEqual(parts.a.childrenIds, ['b']);
});

test('detachChild is a no-op for roots and missing parts', () => {
  const parts = makeParts();
  assert.equal(detachChild(parts, 'a'), parts);
  assert.equal(detachChild(parts, 'ghost'), parts);
  assert.equal(detachChild(null, 'b'), null);
});

test('attach then detach round-trips a hierarchy', () => {
  const original = makeParts();
  const attached = attachChild(original, 'b', 'c');
  assert.equal(attached.c.parentId, 'b');
  assert.deepEqual(attached.b.childrenIds, ['c']);

  const detached = detachChild(attached, 'c');
  assert.equal(detached.c.parentId, null);
  assert.deepEqual(detached.b.childrenIds, []);
  assert.deepEqual(detached.a.childrenIds, ['b']);
  // The original is still pristine.
  assert.equal(original.c.parentId, null);
  assert.deepEqual(original.b.childrenIds, []);
});
