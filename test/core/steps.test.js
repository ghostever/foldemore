import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, serializeState, deserializeState } from '../../src/core/model.js';
import { sampleTimeline } from '../../src/core/timeline.js';
import {
  buildStepTimeline,
  captureStepFrame,
  normalizeStepAnimation,
  compactStepAnimation,
  expandStepAnimation,
  stepNumberLabels,
  removeStepGroup,
  stepCardIntervals,
  stepFramePosesEqual,
  stepFrameTimes,
  stepStageAtTime,
} from '../../src/core/steps.js';

function makeState() {
  const state = createState();
  const ring = [[[0, 0], [10, 0], [10, 10], [0, 10]]];
  state.parts = {
    p1: { id: 'p1', rings: ring, edgeIds: [], parentId: null, childrenIds: [], foldStep: 2, freeMatrix: null, visible: true },
    p2: { id: 'p2', rings: ring, edgeIds: [], parentId: null, childrenIds: [], foldStep: 5, freeMatrix: null, visible: true },
    c1: { id: 'c1', rings: ring, edgeIds: [], parentId: 'p1', childrenIds: [], foldStep: 7, freeMatrix: null, visible: true },
  };
  state.parts.p1.childrenIds = ['c1'];
  state.partOrder = ['p1', 'p2', 'c1'];
  return state;
}

test('step frames use the global hold (default 0.3s)', () => {
  const timing = stepFrameTimes({
    duration: 1,
    hold: 0.5,
    frames: [
      { stageRootIds: ['p1'] },
      { stageRootIds: ['p1', 'p2'] },
    ],
  });
  assert.deepEqual(timing.times, [1, 2.5]);
  assert.equal(timing.total, 3);
});

test('global hold updates every step and defaults to 0.3s', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    frames: [
      { stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null } },
      { stageRootIds: ['p1'], poses: { p1: 2 }, roots: { p1: null } },
    ],
    cameraKeys: [],
  }, state);
  assert.equal(animation.hold, 0.3);
  const timing = stepFrameTimes(animation);
  assert.deepEqual(timing.times, [1, 2.3]);
  assert.ok(Math.abs(timing.total - 2.6) < 1e-9);
  const changed = normalizeStepAnimation({ ...animation, hold: 1 }, state);
  assert.deepEqual(stepFrameTimes(changed).times, [1, 3]);
  assert.equal(stepFrameTimes(changed).total, 4);
});

test('step kind and part binding survive normalization', () => {
  const state = makeState();
  const frame = captureStepFrame(state, ['p1'], {
    id: 'add-p2', kind: 'stage-add', rootId: 'p2', partId: 'c1', hold: 0.2,
  });
  assert.equal(frame.kind, 'stage-add');
  assert.equal(frame.rootId, 'p2');
  assert.equal(frame.partId, 'c1');
  const animation = normalizeStepAnimation({ duration: 1, frames: [frame], cameraKeys: [] }, state);
  assert.equal(animation.frames[0].kind, 'stage-add');
  assert.equal(animation.frames[0].rootId, 'p2');
  assert.equal(animation.frames[0].partId, 'c1');
});

test('step card intervals are contiguous and include transition + hold', () => {
  const animation = {
    duration: 1,
    hold: 0.5,
    frames: [
      { stageRootIds: ['p1'] },
      { stageRootIds: ['p1', 'p2'] },
    ],
  };
  const intervals = stepCardIntervals(animation);
  assert.equal(intervals.length, 2);
  assert.equal(intervals[0].start, 0);
  assert.equal(intervals[0].end, 1);
  assert.equal(intervals[0].holdEnd, 1.5);
  assert.equal(intervals[1].start, 1.5);
  assert.equal(intervals[1].end, 2.5);
  assert.equal(intervals[1].holdEnd, 3);
});

test('captureStepFrame stores only stage roots and their subtrees', () => {
  const state = makeState();
  const frame = captureStepFrame(state, ['p2', 'p1', 'missing'], { id: 'f1' });
  assert.deepEqual(frame.stageRootIds, ['p1', 'p2']);
  assert.deepEqual(Object.keys(frame.poses).sort(), ['c1', 'p1', 'p2']);
  assert.equal(frame.poses.p1, 2);
  assert.equal(frame.poses.c1, 7);
  assert.equal(frame.roots.p1, null);
});

test('compiled step timeline samples folds, stage visibility, and camera', () => {
  const state = makeState();
  state.parts.p1.foldStep = 0;
  state.framesPlaceholder = null;
  const animation = normalizeStepAnimation({
    duration: 1,
    hold: 0,
    frames: [
      { id: 'f1', stageRootIds: ['p1'], poses: { p1: 0, c1: 0 }, roots: { p1: null } },
      { id: 'f2', stageRootIds: ['p1', 'p2'], poses: { p1: 10, c1: 10, p2: 3 }, roots: { p1: null, p2: null } },
      { id: 'f3', stageRootIds: ['p2'], poses: { p2: 6 }, roots: { p2: null } },
    ],
    cameraKeys: [{ id: 'cam', time: 1.5, value: { theta: 1, phi: 1, radius: 10, target: [0, 0, 0] } }],
  }, state);
  const timeline = buildStepTimeline(animation, state);
  assert.equal(timeline.duration, 3);
  const at0 = sampleTimeline(timeline, 0, state);
  assert.equal(at0.visibility.p1, true);
  assert.equal(at0.opacity.p1, 0);
  assert.equal(at0.visibility.p2, false);
  const midFade = sampleTimeline(timeline, 0.5, state);
  assert.equal(midFade.opacity.p1, 0.5);
  const at1 = sampleTimeline(timeline, 1, state);
  assert.equal(at1.visibility.p1, true);
  assert.equal(at1.opacity.p1, 1);
  assert.equal(at1.visibility.p2, true);
  assert.equal(at1.opacity.p2, 0);
  assert.equal(at1.parts.p1.foldStep, 0);
  const mid = sampleTimeline(timeline, 2, state);
  assert.equal(mid.parts.p1.foldStep, 10);
  assert.equal(mid.visibility.p2, true);
  assert.equal(mid.opacity.p2, 1);
  const at3 = sampleTimeline(timeline, 3, state);
  assert.equal(at3.visibility.p1, false);
  assert.equal(at3.parts.p2.foldStep, 6);
  const cam = sampleTimeline(timeline, 1.5, state).camera;
  assert.equal(cam.radius, 10);
  assert.deepEqual(stepStageAtTime(animation, 0.5), ['p1']);
  assert.deepEqual(stepStageAtTime(animation, 2), ['p1', 'p2']);
  assert.deepEqual(stepStageAtTime(animation, 3), ['p2']);
});

test('stepFramePosesEqual compares stage membership, fold values and root matrices', () => {
  const a = { stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null } };
  assert.equal(stepFramePosesEqual(a, { ...a, poses: { p1: 1 + 1e-12 } }), true);
  assert.equal(stepFramePosesEqual(a, { ...a, poses: { p1: 2 } }), false);
  assert.equal(stepFramePosesEqual(a, { ...a, stageRootIds: ['p1', 'p2'] }), false);
  assert.equal(stepFramePosesEqual(a, { ...a, roots: { p1: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1] } }), false);
});

test('normalizeStepAnimation drops unknown roots and clamps camera keys to total duration', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 2,
    hold: 0,
    frames: [{ stageRootIds: ['p1', 'missing'], roots: { p1: null, p2: null }, poses: { p1: 1 } }],
    cameraKeys: [
      { time: 99, value: { theta: 0, phi: 1, radius: 5, target: [0, 0, 0] } },
      { time: 0.2, value: { theta: 0, phi: 1, radius: 5, target: [0, 0, 0] } },
    ],
  }, state);
  assert.deepEqual(animation.frames[0].stageRootIds, ['p1']);
  assert.equal(Object.prototype.hasOwnProperty.call(animation.frames[0].roots, 'p2'), false);
  assert.equal(animation.cameraKeys.length, 2);
  assert.equal(animation.cameraKeys[1].time, 2);
});

test('steps is an independent workspace with its own pose map', async () => {
  const { createStore } = await import('../../src/client/store.js');
  const state = makeState();
  const store = createStore({ initialState: state });
  assert.equal(store.actions.setWorkspace('steps').ok, true);
  assert.equal(store.get().workspace, 'steps');
  assert.equal(store.get().view, '3d');
  assert.ok(store.get().stepsPose && typeof store.get().stepsPose === 'object');
  assert.equal(store.actions.setWorkspace('free').ok, true);
});

test('store applyTimelineTime applies visibility keys and stepAnimation round-trips', async () => {
  const { createStore } = await import('../../src/client/store.js');
  const { serializeState, deserializeState } = await import('../../src/core/model.js');
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    hold: 0,
    frames: [
      { id: 'f1', stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null } },
      { id: 'f2', stageRootIds: ['p1', 'p2'], poses: { p1: 2, p2: 3 }, roots: { p1: null, p2: null } },
    ],
    cameraKeys: [],
  }, state);
  state.stepAnimation = animation;
  const store = createStore({ initialState: state });
  const compiled = buildStepTimeline(animation, state);
  store.actions.replaceTimeline(compiled);
  store.actions.applyTimelineTime(1);
  assert.equal(store.get().parts.p1.visible, true);
  assert.equal(store.get().parts.p2.visible, true); // 步骤 2 从 1 秒开始淡入
  store.actions.applyTimelineTime(2);
  assert.equal(store.get().parts.p2.visible, true);
  const round = deserializeState(serializeState(store.get()));
  assert.equal(round.stepAnimation.frames.length, 2);
  assert.deepEqual(round.stepAnimation.frames[1].stageRootIds, ['p1', 'p2']);
});

test('updateStepAnimationLive does not add history', async () => {
  const { createStore } = await import('../../src/client/store.js');
  const state = makeState();
  const store = createStore({ initialState: state });
  const base = normalizeStepAnimation({
    duration: 1,
    frames: [{ id: 'f1', stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null }, hold: 0 }],
    cameraKeys: [],
  }, state);
  store.actions.setStepAnimation(base);
  store.actions.setFoldStep('p1', 2);
  const count = store.getHistoryStatus().undoCount;
  const edited = normalizeStepAnimation({
    duration: 1,
    frames: [{ id: 'f1', stageRootIds: ['p1'], poses: { p1: 9 }, roots: { p1: null }, hold: 0 }],
    cameraKeys: [],
  }, state);
  store.actions.updateStepAnimationLive(edited);
  assert.equal(store.getHistoryStatus().undoCount, count);
  assert.equal(store.get().stepAnimation.frames[0].poses.p1, 9);
});

test('step camera keys can sit at arbitrary times and dedupe by time', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    frames: [
      { id: 'f1', stageRootIds: ['p1'], poses: { p1: 0 }, roots: { p1: null }, hold: 0 },
      { id: 'f2', stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null }, hold: 0 },
    ],
    cameraKeys: [
      { id: 'a', time: 1.37, value: { theta: 0, phi: 1, radius: 5, target: [0, 0, 0] } },
      { id: 'b', time: 1.37, value: { theta: 1, phi: 1, radius: 5, target: [0, 0, 0] } },
      { id: 'c', time: 0, value: { theta: 2, phi: 1, radius: 5, target: [0, 0, 0] } },
    ],
  }, state);
  assert.equal(animation.cameraKeys.length, 2);
  assert.deepEqual(animation.cameraKeys.map((key) => key.time), [0, 1.37]);
  assert.equal(animation.cameraKeys[1].value.theta, 1);
});

test('big/small step numbering follows new entries into the stage', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    hold: 0,
    frames: [
      { stageRootIds: ['p1'], poses: { p1: 1, c1: 1 } },
      { stageRootIds: ['p1'], poses: { p1: 2, c1: 2 } },
      { stageRootIds: ['p1', 'p2'], poses: { p1: 3, c1: 3, p2: 1 } },
      { stageRootIds: ['p1', 'p2'], poses: { p2: 2 } },
    ],
    cameraKeys: [],
  }, state);
  assert.deepEqual(stepNumberLabels(animation), ['1', '1.1', '2', '2.1']);
});

test('removing a group cleans it from shared steps and deletes only its own steps', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    hold: 0,
    frames: [
      { id: 'a', stageRootIds: ['p1'], poses: { p1: 1, c1: 1 }, roots: { p1: null } },
      { id: 'b', stageRootIds: ['p1'], poses: { p1: 2, c1: 2 }, roots: { p1: null } },
      { id: 'c', stageRootIds: ['p1', 'p2'], poses: { p1: 3, c1: 3, p2: 1 }, roots: { p1: null, p2: null } },
      { id: 'd', stageRootIds: ['p1', 'p2'], poses: { p1: 4, p2: 2 }, roots: { p1: null, p2: null } },
    ],
    cameraKeys: [],
  }, state);
  const next = removeStepGroup(animation, 'p1', state);
  assert.deepEqual(next.frames.map((f) => f.id), ['c', 'd']);
  assert.deepEqual(next.frames[0].stageRootIds, ['p2']);
  assert.deepEqual(next.frames[0].poses, { p2: 1 });
  assert.deepEqual(Object.keys(next.frames[0].roots), ['p2']);
  assert.deepEqual(stepNumberLabels(next), ['1', '1.1']);
});

test('v2 增量持久化压缩/展开等价，并丢弃旧步骤协议', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1,
    hold: 0,
    frames: [
      { id: 'a', stageRootIds: ['p1'], poses: { p1: 1, c1: 1 }, roots: { p1: null } },
      { id: 'b', stageRootIds: ['p1', 'p2'], poses: { p1: 2, p2: 2 }, roots: { p1: null, p2: null } },
    ],
    cameraKeys: [],
  }, state);
  state.stepAnimation = animation;
  const compact = compactStepAnimation(animation, state);
  assert.equal(compact.version, 2);
  assert.deepEqual(compact.frames[0].addRootIds, ['p1']);
  assert.deepEqual(compact.frames[1].addRootIds, ['p2']);
  const expanded = expandStepAnimation(compact, state);
  assert.deepEqual(expanded.frames.map((f) => f.stageRootIds), [['p1'], ['p1', 'p2']]);
  const saved = serializeState(state);
  assert.equal(saved.stepAnimation.version, 2);
  assert.equal(saved.stepAnimation.frames[1].stageRootIds, undefined);
  assert.equal(deserializeState(saved).stepAnimation.frames.length, 2);
  saved.stepAnimation.version = 1;
  assert.equal(deserializeState(saved).stepAnimation.frames.length, 0);
});

test('增量步骤重排大步骤后后续自动继承新装配组', () => {
  const state = makeState();
  const animation = normalizeStepAnimation({
    duration: 1, hold: 0,
    frames: [
      { id: 'a', stageRootIds: ['p1'], poses: { p1: 1 }, roots: { p1: null } },
      { id: 'b', stageRootIds: ['p1', 'p2'], poses: { p1: 2, p2: 2 }, roots: { p1: null, p2: null } },
    ],
    cameraKeys: [],
  }, state);
  const compact = compactStepAnimation(animation, state);
  // 把 P2 入场步骤提前到 P1 之前：后续 P1 步骤应继承 P2。
  const frames = [compact.frames[1], compact.frames[0]];
  const expanded = expandStepAnimation({ ...compact, frames }, state);
  assert.deepEqual(expanded.frames[0].stageRootIds, ['p2']);
  assert.deepEqual(expanded.frames[1].stageRootIds, ['p1', 'p2']);
});
