import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EPS,
  add,
  bbox,
  turnAngleDeg,
  clamp,
  cross,
  dedupeVertices,
  dist,
  dot,
  len,
  lerp,
  matrixFromAxisAngle,
  matrixFromTranslation,
  matrixIdentity,
  matrixMultiply,
  matrixTransformDir,
  matrixTransformPoint,
  nearestEdge,
  nearestVertex,
  normalize,
  pointInRing,
  pointOnSeg,
  pointSegDistance,
  ringContainsRing,
  scale,
  segSegIntersection,
  signedArea,
  sub,
  vec2,
} from '../../src/core/geom.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('vector arithmetic', () => {
  assert.deepEqual(vec2(1, 2), [1, 2]);
  assert.deepEqual(add([1, 2], [3, 4]), [4, 6]);
  assert.deepEqual(sub([3, 4], [1, 2]), [2, 2]);
  assert.deepEqual(scale([2, -3], 2), [4, -6]);
  assert.equal(dot([1, 2], [3, 4]), 11);
  assert.equal(cross([1, 0], [0, 1]), 1);
  near(len([3, 4]), 5);
  near(dist([0, 0], [3, 4]), 5);
  assert.deepEqual(normalize([3, 4]), [0.6, 0.8]);
  assert.deepEqual(normalize([0, 0]), [0, 0]);
  assert.deepEqual(lerp([0, 0], [10, 20], 0.5), [5, 10]);
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-5, 0, 3), 0);
  assert.equal(EPS, 1e-6);
});

test('point/segment distance and containment on segment', () => {
  near(pointSegDistance([5, 5], [0, 0], [10, 0]), 5);
  near(pointSegDistance([-3, 4], [0, 0], [10, 0]), 5);
  near(pointSegDistance([15, 0], [0, 0], [10, 0]), 5);
  assert.equal(pointOnSeg([5, 0], [0, 0], [10, 0]), true);
  assert.equal(pointOnSeg([5, 0.1], [0, 0], [10, 0]), false);
  assert.equal(pointOnSeg([10 + 1e-7, 0], [0, 0], [10, 0]), true);
});

test('segSegIntersection: proper crossing, endpoints, T junction, misses', () => {
  const crossing = segSegIntersection([0, 0], [10, 10], [0, 10], [10, 0]);
  assert.ok(crossing);
  near(crossing.point[0], 5);
  near(crossing.point[1], 5);
  near(crossing.t, 0.5);
  near(crossing.u, 0.5);

  // T-junction: endpoint of the second segment lies on the first.
  const tJunction = segSegIntersection([0, 0], [10, 0], [5, 0], [5, 10]);
  assert.ok(tJunction);
  near(tJunction.point[0], 5);
  near(tJunction.point[1], 0);
  near(tJunction.u, 0);

  // Shared endpoint.
  const shared = segSegIntersection([0, 0], [10, 0], [10, 0], [10, 10]);
  assert.ok(shared);
  near(shared.t, 1);
  near(shared.u, 0);

  // Parallel / non-intersecting.
  assert.equal(segSegIntersection([0, 0], [10, 0], [0, 5], [10, 5]), null);
  assert.equal(segSegIntersection([0, 0], [1, 1], [5, 5], [6, 6]), null);
  assert.equal(segSegIntersection([0, 0], [0, 0], [0, 0], [10, 10]), null);
});

test('nearestVertex / nearestEdge respect the eps threshold', () => {
  const vertices = {
    v1: { id: 'v1', pos: [0, 0] },
    v2: { id: 'v2', pos: [10, 10] },
  };
  const lineSegs = { s1: { id: 's1', a: 'v1', b: 'v2' } };
  assert.equal(nearestVertex([10.2, 10.1], vertices, 1), 'v2');
  assert.equal(nearestVertex([10.2, 10.1], vertices, 0.05), null);
  assert.equal(nearestEdge([5, 5.05], lineSegs, vertices, 0.2), 's1');
  assert.equal(nearestEdge([5, 5.5], lineSegs, vertices, 0.2), null);
  assert.equal(nearestEdge([9.9, 10], lineSegs, vertices, 0.01), null, 'closest endpoint is farther than eps');
});

test('signedArea / ringArea orientation and pointInRing', () => {
  const ccw = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const cw = ccw.slice().reverse();
  near(signedArea(ccw), 100);
  near(signedArea(cw), -100);
  // Explicit closing vertex must not change the area.
  near(signedArea([...ccw, [0, 0]]), 100);

  assert.equal(pointInRing([5, 5], ccw), true);
  assert.equal(pointInRing([15, 5], ccw), false);
  assert.equal(pointInRing([0, 0], ccw), true, 'boundary counts as inside');
  assert.equal(pointInRing([10, 5], ccw), true, 'boundary counts as inside');

  // Concave ring: the notch must be outside.
  const concave = [[0, 0], [10, 0], [10, 10], [5, 5], [0, 10]];
  assert.equal(pointInRing([2, 8], concave), true);
  assert.equal(pointInRing([5, 8], concave), false);

  const box = bbox(ccw);
  assert.deepEqual(box.min, [0, 0]);
  assert.deepEqual(box.max, [10, 10]);
});

test('ringContainsRing handles nesting, disjoint and touching rings', () => {
  const outer = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const inner = [[25, 25], [75, 25], [75, 75], [25, 75]];
  const disjoint = [[200, 200], [250, 200], [250, 250], [200, 250]];
  const outside = [[90, 90], [110, 90], [110, 110], [90, 110]];
  assert.equal(ringContainsRing(outer, inner), true);
  assert.equal(ringContainsRing(outer, disjoint), false);
  assert.equal(ringContainsRing(outer, outside), false);
  assert.equal(ringContainsRing(inner, outer), false);
});

test('dedupeVertices merges near neighbours and reports the mapping', () => {
  const points = [[0, 0], [10, 0], [10 + 1e-7, 0], [0, 10]];
  const { points: merged, map } = dedupeVertices(points);
  assert.deepEqual(merged, [[0, 0], [10, 0], [0, 10]]);
  assert.deepEqual(map, [0, 1, 1, 2]);
});

test('matrix API is column-major and composed as a*b (b applied first)', () => {
  const identity = matrixIdentity();
  assert.equal(identity.length, 16);
  assert.deepEqual(matrixTransformPoint(identity, [3, 4, 5]), [3, 4, 5]);
  assert.deepEqual(matrixTransformDir(identity, [3, 4, 5]), [3, 4, 5]);

  const tx = matrixFromTranslation(1, 0, 0);
  assert.equal(tx[12], 1);
  assert.deepEqual(matrixTransformPoint(tx, [0, 0, 0]), [1, 0, 0]);

  const ty = matrixFromTranslation(0, 2, 0);
  const composed = matrixMultiply(tx, ty);
  assert.deepEqual(matrixTransformPoint(composed, [0, 0, 0]), [1, 2, 0]);

  // a*b applied to p must equal a(b(p)).
  const p = [3, 4, 0];
  const direct = matrixTransformPoint(composed, p);
  const viaB = matrixTransformPoint(tx, matrixTransformPoint(ty, p));
  near(direct[0], viaB[0]);
  near(direct[1], viaB[1]);
});

test('matrixFromAxisAngle rotates around the in-plane hinge line', () => {
  // +90° around the +X axis maps +Y to +Z.
  const aroundX = matrixFromAxisAngle([1, 0], Math.PI / 2);
  const yAxis = matrixTransformDir(aroundX, [0, 1, 0]);
  near(yAxis[0], 0);
  near(yAxis[1], 0);
  near(yAxis[2], 1);

  // +90° around the +Y axis maps +X to -Z.
  const aroundY = matrixFromAxisAngle([0, 1], Math.PI / 2);
  const xAxis = matrixTransformDir(aroundY, [1, 0, 0]);
  near(xAxis[0], 0);
  near(xAxis[1], 0);
  near(xAxis[2], -1);

  // Zero angle is the identity.
  const zero = matrixFromAxisAngle([1, 0], 0);
  for (let i = 0; i < 16; i++) near(zero[i], matrixIdentity()[i]);
  // Direction is normalized internally.
  const scaledAxis = matrixFromAxisAngle([5, 0], Math.PI / 2);
  near(matrixTransformDir(scaledAxis, [0, 1, 0])[2], 1);
});

test('turnAngleDeg measures the corner turn, not the interior angle', () => {
  // 直行
  assert.equal(turnAngleDeg([0, 0], [1, 0], [2, 0]), 0);
  // 90° 拐角
  assert.ok(Math.abs(turnAngleDeg([0, 0], [1, 0], [1, 1]) - 90) < 1e-9);
  // 平缓圆弧：每点约 2°
  const deg = 2;
  const r = 100;
  const p0 = [r, 0];
  const p1 = [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
  const p2 = [r * Math.cos((2 * deg * Math.PI) / 180), r * Math.sin((2 * deg * Math.PI) / 180)];
  assert.ok(Math.abs(turnAngleDeg(p0, p1, p2) - deg) < 1e-6);
  // 退化输入
  assert.equal(turnAngleDeg([1, 1], [1, 1], [2, 2]), 0);
});
