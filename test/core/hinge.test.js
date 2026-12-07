import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hingeAngleDeg,
  hingeBevelSegments,
  hingeOmitSegments,
  hingeStage,
  parentHasHingeEdge,
} from '../../src/core/hinge.js';

const THICKNESS = 2;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

/** 父件 p1：10×10 方块；子件 c1 贴在右边（整边重合）；子件 c2 只占右边一段。 */
function makeState({ fold = 60, globalStep = 360 } = {}) {
  return {
    globalStep,
    globalThickness: THICKNESS,
    vertices: {
      v0: { id: 'v0', pos: [0, 0] },
      v1: { id: 'v1', pos: [10, 0] },
      v2: { id: 'v2', pos: [10, 10] },
      v3: { id: 'v3', pos: [0, 10] },
      v4: { id: 'v4', pos: [20, 0] },
      v5: { id: 'v5', pos: [20, 10] },
      v6: { id: 'v6', pos: [20, 3] },
      v7: { id: 'v7', pos: [20, 7] },
    },
    lineSegs: {
      s1: { id: 's1', a: 'v1', b: 'v2' }, // 父件右边（整边）
      s2: { id: 's2', a: 'v6', b: 'v7' }, // 只覆盖父件右边中段
    },
    parts: {
      p1: {
        id: 'p1',
        rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
        parentId: null,
        hingeEdgeId: null,
        foldStep: 0,
      },
      c1: {
        id: 'c1',
        rings: [[[10, 0], [20, 0], [20, 10], [10, 10]]],
        parentId: 'p1',
        hingeEdgeId: 's1',
        foldStep: fold,
      },
      c2: {
        id: 'c2',
        rings: [[[10, 3], [20, 3], [20, 7], [10, 7]]],
        parentId: 'p1',
        hingeEdgeId: 's2',
        foldStep: fold,
      },
    },
  };
}

test('hingeAngleDeg / hingeStage follow the 90 / 170 boundaries', () => {
  const state = makeState();
  near(hingeAngleDeg(60, 360), 60);
  near(hingeAngleDeg(-60, 360), 60);

  const stageOf = (fold) => hingeStage({ ...state.parts.c1, foldStep: fold }, state);
  assert.equal(stageOf(0), 1);
  assert.equal(stageOf(90), 1);
  assert.equal(stageOf(90.5), 2);
  assert.equal(stageOf(170), 2);
  assert.equal(stageOf(170.5), 3);
  assert.equal(stageOf(-180), 3);
});

test('parentHasHingeEdge only accepts an exact ring edge', () => {
  const state = makeState();
  assert.equal(parentHasHingeEdge(state.parts.p1, state.parts.c1, state), true);
  assert.equal(parentHasHingeEdge(state.parts.p1, state.parts.c2, state), false);
});

test('阶段1父子各切 a/2，正折叠切 B 面、负折叠切 A 面', () => {
  const state = makeState({ fold: 60 });
  const parent = hingeBevelSegments(state, state.parts.p1, THICKNESS);
  assert.equal(parent.length, 2, '两个子件都在阶段1，父件各留一条切角');
  const fromC1 = parent.find((seg) => seg.a[1] === 0 && seg.b[1] === 10 && seg.a[0] === 10);
  assert.ok(fromC1, '来自整边子件的切角');
  assert.equal(fromC1.side, 'a');
  near(fromC1.angle, 30);

  const child = hingeBevelSegments(state, state.parts.c1, THICKNESS);
  assert.equal(child.length, 1);
  assert.equal(child[0].side, 'a');
  near(child[0].angle, 30);

  const negative = makeState({ fold: -60 });
  assert.equal(hingeBevelSegments(negative, negative.parts.p1, THICKNESS)[0].side, 'b');
});

test('阶段2只切子件（a-90），父件不再切', () => {
  const state = makeState({ fold: 120 });
  const parent = hingeBevelSegments(state, state.parts.p1, THICKNESS);
  assert.equal(parent.length, 0, '阶段2父件不该有切角');
  const child = hingeBevelSegments(state, state.parts.c1, THICKNESS);
  assert.equal(child.length, 1);
  near(child[0].angle, 30);
});

test('阶段3不切角', () => {
  const state = makeState({ fold: 180 });
  assert.equal(hingeBevelSegments(state, state.parts.p1, THICKNESS).length, 0);
  assert.equal(hingeBevelSegments(state, state.parts.c1, THICKNESS).length, 0);
});

test('侧壁隐藏只发生在阶段1且父件确有该铰链边时', () => {
  const stage1 = makeState({ fold: 60 });
  assert.equal(hingeOmitSegments(stage1, stage1.parts.p1, THICKNESS).length, 0, '父件不隐藏自己的侧壁');
  assert.equal(hingeOmitSegments(stage1, stage1.parts.c1, THICKNESS).length, 1, '整边子件隐藏自己那份');
  assert.equal(hingeOmitSegments(stage1, stage1.parts.c2, THICKNESS).length, 0, '部分重叠子件保留侧壁');

  const stage2 = makeState({ fold: 120 });
  assert.equal(hingeOmitSegments(stage2, stage2.parts.p1, THICKNESS).length, 0);
  assert.equal(hingeOmitSegments(stage2, stage2.parts.c1, THICKNESS).length, 0);

  const stage3 = makeState({ fold: 180 });
  assert.equal(hingeOmitSegments(stage3, stage3.parts.c1, THICKNESS).length, 0, '180° 隐藏会开口');
});

test('厚度为 0 时不产生任何切角或隐藏', () => {
  const state = makeState();
  assert.deepEqual(hingeBevelSegments(state, state.parts.p1, 0), []);
  assert.deepEqual(hingeOmitSegments(state, state.parts.c1, 0), []);
});
