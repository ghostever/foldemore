import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../../src/core/model.js';
import { createStore } from '../../src/client/store.js';

function storeWithRoot() {
  const state = createState();
  state.workspace = 'free';
  state.view = '3d';
  state.parts = { p1: { id: 'p1', foldStep: 0, parentId: null, freeMatrix: null } };
  state.partOrder = ['p1'];
  return createStore({ initialState: state });
}

test('addTimelineKeyAll records root pose/position/rotation and camera', () => {
  const store = storeWithRoot();
  const camera = { theta: 0.4, phi: 0.8, radius: 10, target: [0, 0, 0] };
  const result = store.actions.addTimelineKeyAll(1.5, camera);
  assert.equal(result.ok, true);
  const timeline = store.get().timeline;
  const root = timeline.tracks.find((track) => track.id === 'root:p1');
  const cam = timeline.tracks.find((track) => track.id === 'camera');
  assert.ok(root && cam);
  assert.equal(root.channels.position.keys.length, 1);
  assert.equal(root.channels.rotation.keys.length, 1);
  assert.equal(cam.channels.camera.keys.length, 1);
});

test('deleteTimelineTrack removes root track but only clears camera track', () => {
  const store = storeWithRoot();
  store.actions.addTimelineKeyAll(1, { theta: 0.4, phi: 0.8, radius: 10, target: [0, 0, 0] });
  assert.equal(store.actions.deleteTimelineTrack('camera').ok, true);
  const cam = store.get().timeline.tracks.find((track) => track.id === 'camera');
  assert.ok(cam);
  assert.equal(cam.channels.camera.keys.length, 0);
  assert.equal(store.actions.deleteTimelineTrack('root:p1').ok, true);
  assert.equal(store.get().timeline.tracks.some((track) => track.id === 'root:p1'), false);
});

test('deleteTimelineKeys removes only the selected keys', () => {
  const store = storeWithRoot();
  store.actions.addTimelineKeyAll(1, { theta: 0.4, phi: 0.8, radius: 10, target: [0, 0, 0] });
  const track = store.get().timeline.tracks.find((item) => item.id === 'root:p1');
  const positionKey = track.channels.position.keys[0];
  const before = track.channels.rotation.keys.length;
  const result = store.actions.deleteTimelineKeys([
    { trackId: 'root:p1', channel: 'position', keyId: positionKey.id },
  ]);
  assert.equal(result.ok, true);
  const after = store.get().timeline.tracks.find((item) => item.id === 'root:p1');
  assert.equal(after.channels.position.keys.length, 0);
  assert.equal(after.channels.rotation.keys.length, before);
});

test('applySnapshotPose updates only an existing active keyframe', () => {
  const state = createState();
  state.workspace = 'animation';
  state.view = '3d';
  state.parts = { p1: { id: 'p1', foldStep: 3, parentId: null, freeMatrix: null } };
  state.partOrder = ['p1'];
  state.timeline = {
    duration: 5,
    tracks: [{
      id: 'root:p1', type: 'root', rootPartId: 'p1',
      channels: {
        pose: { keys: [{ id: 'pose-0', time: 0, value: { p1: 5 } }] },
        position: { keys: [] }, rotation: { keys: [] },
      },
    }],
  };
  const store = createStore({ initialState: state });
  const saved = store.actions.saveSnapshot(null);
  assert.equal(saved.ok, true);
  store.actions.setFoldStep('p1', 7);
  const applied = store.actions.applySnapshotPose(saved.snapshot.id, {
    trackId: 'root:p1', channel: 'pose', time: 0,
  });
  assert.equal(applied.ok, true);
  assert.equal(store.get().parts.p1.foldStep, 3);
  const track = store.get().timeline.tracks.find((item) => item.id === 'root:p1');
  assert.equal(track.channels.pose.keys.length, 1);
  assert.equal(track.channels.pose.keys[0].value.p1, 3);
});

test('moveTimelineKeys moves a selected group in one edit', () => {
  const store = storeWithRoot();
  store.actions.addTimelineKeyAll(1, { theta: 0.4, phi: 0.8, radius: 10, target: [0, 0, 0] });
  store.actions.addTimelineKeyAll(2, { theta: 0.5, phi: 0.7, radius: 9, target: [1, 0, 0] });
  const track = store.get().timeline.tracks.find((item) => item.id === 'root:p1');
  const positionKeys = track.channels.position.keys.slice(0, 2);
  const result = store.actions.moveTimelineKeys(
    positionKeys.map((key) => ({ trackId: 'root:p1', channel: 'position', keyId: key.id, time: key.time + 0.5 })),
  );
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  const moved = store.get().timeline.tracks.find((item) => item.id === 'root:p1');
  const times = moved.channels.position.keys.map((key) => key.time).sort((a, b) => a - b);
  assert.deepEqual(times, [1.5, 2.5]);
});

test('selectParts selects a visible hinge pair together', () => {
  const state = createState();
  state.workspace = 'free';
  state.view = '3d';
  state.parts = {
    p1: { id: 'p1', foldStep: 0, parentId: null, visible: true, freeMatrix: null },
    p2: { id: 'p2', foldStep: 0, parentId: 'p1', visible: true, freeMatrix: null },
  };
  state.partOrder = ['p1', 'p2'];
  const store = createStore({ initialState: state });
  store.actions.selectParts(['p1', 'p2'], 'p2');
  assert.deepEqual(store.get().selectedPartIds.sort(), ['p1', 'p2']);
  assert.equal(store.get().selectedPartId, 'p2');
  assert.equal(store.get().multiSelect, true);
});

test('addWorldOffset accumulates a project-level 3D translation', () => {
  const store = storeWithRoot();
  store.actions.addWorldOffset([1, 2, 3]);
  store.actions.addWorldOffset([-4, 5, -6]);
  assert.deepEqual(store.get().worldOffset, [-3, 7, -3]);
  store.actions.undo();
  assert.deepEqual(store.get().worldOffset, [1, 2, 3]);
});
