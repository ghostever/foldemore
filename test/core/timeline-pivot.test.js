import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../../src/core/model.js';
import { sampleTimeline } from '../../src/core/timeline.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function rootCenterFromMatrix(m, center) {
  return [
    m[0] * center[0] + m[4] * center[1] + m[8] * center[2] + m[12],
    m[1] * center[0] + m[5] * center[1] + m[9] * center[2] + m[13],
    m[2] * center[0] + m[6] * center[1] + m[10] * center[2] + m[14],
  ];
}

test('root rotation interpolates around the root part center, not world origin', () => {
  const state = createState();
  state.workspace = 'animation';
  state.view = '3d';
  state.globalThickness = 2;
  const ring = [[100, 0], [200, 0], [200, 100], [100, 100]];
  state.parts = {
    p1: {
      id: 'p1',
      rings: [ring],
      edgeIds: [],
      hingeEdgeId: null,
      parentId: null,
      childrenIds: [],
      baseMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      foldStep: 0,
      freeMatrix: null,
    },
  };
  state.partOrder = ['p1'];
  // Center = (150, 50, -1). A 180° Z rotation about the center needs T=(300,100,0).
  state.timeline = {
    duration: 2,
    tracks: [{
      id: 'root:p1',
      type: 'root',
      rootPartId: 'p1',
      channels: {
        pose: { keys: [] },
        position: {
          keys: [
            { id: 'p0', time: 0, value: [0, 0, 0] },
            { id: 'p1', time: 2, value: [300, 100, 0] },
          ],
        },
        rotation: {
          keys: [
            { id: 'r0', time: 0, value: [0, 0, 0, 1] },
            { id: 'r1', time: 2, value: [0, 0, 1, 0] },
          ],
        },
      },
    }],
  };
  const center = [150, 50, -1];
  const mid = sampleTimeline(state.timeline, 1, state).parts.p1.freeMatrix;
  const c = rootCenterFromMatrix(mid, center);
  near(c[0], 150, 1e-3);
  near(c[1], 50, 1e-3);
  near(c[2], -1, 1e-3);
});
