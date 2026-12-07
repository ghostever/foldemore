import test from 'node:test';
import assert from 'node:assert/strict';

import {
  closeRing,
  evenOddRings,
  normalizeRings,
  ringArea,
  triangulate,
} from '../../src/core/topology.js';
import { pointInRing, signedArea } from '../../src/core/geom.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

const square = (x0, y0, size) => [
  [x0, y0],
  [x0 + size, y0],
  [x0 + size, y0 + size],
  [x0, y0 + size],
];

test('closeRing appends the first point and is idempotent', () => {
  const open = [[0, 0], [10, 0], [10, 10]];
  const closed = closeRing(open);
  assert.equal(closed.length, 4);
  assert.deepEqual(closed[3], [0, 0]);
  assert.equal(closeRing(closed).length, 4, 'already closed rings are unchanged');
  assert.deepEqual(closeRing([]), []);
  assert.equal(closeRing(open).length, 4);
  assert.equal(open.length, 3, 'input is not mutated');
});

test('ringArea returns the unsigned area', () => {
  near(ringArea(square(0, 0, 10)), 100);
  near(ringArea(square(0, 0, 10).reverse()), 100);
  near(ringArea([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]), 100);
});

test('evenOddRings groups an outer ring with its hole', () => {
  const outer = square(0, 0, 100);
  const hole = square(25, 25, 50);
  const groups = evenOddRings([outer, hole]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 2);
  assert.ok(signedArea(groups[0][0]) > 0, 'outer ring is CCW');
  assert.ok(signedArea(groups[0][1]) < 0, 'hole ring is CW');
  near(ringArea(groups[0][0]), 10000);
  near(ringArea(groups[0][1]), 2500);
  assert.equal(pointInRing([10, 10], groups[0][0]), true);
  assert.equal(pointInRing([50, 50], groups[0][1]), true);
});

test('evenOddRings keeps disjoint contours as separate parts', () => {
  const groups = evenOddRings([square(0, 0, 10), square(20, 0, 10), square(0, 20, 10)]);
  assert.equal(groups.length, 3);
  for (const group of groups) assert.equal(group.length, 1);
});

test('evenOddRings applies the even-odd rule to nested contours', () => {
  // solid -> hole -> island: the island starts a new part.
  const groups = evenOddRings([square(0, 0, 100), square(20, 20, 60), square(40, 40, 20)]);
  assert.equal(groups.length, 2);

  const big = groups.find((g) => g.length === 2);
  assert.ok(big, 'outer part has a hole');
  near(ringArea(big[0]), 10000);
  near(ringArea(big[1]), 3600);

  const island = groups.find((g) => g[0].length === 4 && ringArea(g[0]) === 400);
  assert.ok(island);
  assert.equal(island.length, 1, 'island has no holes');
});

test('evenOddRings ignores degenerate contours', () => {
  const groups = evenOddRings([
    [[0, 0], [10, 0]], // too few points
    [[0, 0], [5, 0], [10, 0]], // collinear / zero area
    square(0, 0, 10),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 1);
  assert.deepEqual(evenOddRings([]), []);
});

test('normalizeRings orients the outer ring CCW and holes CW', () => {
  const rings = normalizeRings([square(0, 0, 10).reverse(), square(2, 2, 2)]);
  assert.ok(rings);
  assert.ok(signedArea(rings[0]) > 0);
  assert.ok(signedArea(rings[1]) < 0);
  assert.equal(normalizeRings([]), null);
  assert.equal(normalizeRings([[[0, 0], [1, 0]]]), null);
});

test('triangulate produces two triangles for a square', () => {
  const result = triangulate([square(0, 0, 10)]);
  assert.equal(result.triangles, 2);
  assert.equal(result.indices.length, 6);
  assert.equal(result.positions.length, 12); // 4 vertices * xyz
  for (let i = 0; i < result.indices.length; i++) {
    assert.ok(result.indices[i] >= 0 && result.indices[i] < 4);
  }
  for (let i = 2; i < result.positions.length; i += 3) {
    assert.equal(result.positions[i], 0, 'all triangulated vertices lie on z=0');
  }
});

test('triangulate includes hole vertices and fills the ring with holes', () => {
  const outer = square(0, 0, 100);
  const hole = square(25, 25, 50);
  const result = triangulate([outer, hole]);
  assert.equal(result.positions.length, 8 * 3, '4 outer + 4 hole vertices');
  assert.ok(result.triangles >= 8);
  assert.equal(result.indices.length, result.triangles * 3);
  for (const idx of result.indices) assert.ok(idx >= 0 && idx < 8);

  // Every triangle centroid lies in the solid region (inside outer, outside hole).
  for (let i = 0; i < result.indices.length; i += 3) {
    let cx = 0;
    let cy = 0;
    for (let k = 0; k < 3; k++) {
      cx += result.positions[result.indices[i + k] * 3];
      cy += result.positions[result.indices[i + k] * 3 + 1];
    }
    cx /= 3;
    cy /= 3;
    assert.ok(pointInRing([cx, cy], outer), `triangle centroid ${cx},${cy} outside outer`);
    assert.ok(!pointInRing([cx, cy], hole), `triangle centroid ${cx},${cy} inside hole`);
  }
});

test('triangulate returns empty geometry for invalid rings', () => {
  assert.deepEqual(triangulate([]), { positions: [], indices: [], triangles: 0 });
  assert.deepEqual(triangulate(null), { positions: [], indices: [], triangles: 0 });
  assert.deepEqual(triangulate([[[0, 0], [1, 1]]]), {
    positions: [],
    indices: [],
    triangles: 0,
  });
});

test('triangulate normalizes winding of the input rings', () => {
  const ccw = triangulate([square(0, 0, 10)]);
  const cw = triangulate([square(0, 0, 10).reverse()]);
  assert.equal(ccw.triangles, 2);
  assert.equal(cw.triangles, 2);
  // All CCW triangles have a positive projected area.
  for (const result of [ccw, cw]) {
    for (let i = 0; i < result.indices.length; i += 3) {
      const ax = result.positions[result.indices[i] * 3];
      const ay = result.positions[result.indices[i] * 3 + 1];
      const bx = result.positions[result.indices[i + 1] * 3];
      const by = result.positions[result.indices[i + 1] * 3 + 1];
      const cx = result.positions[result.indices[i + 2] * 3];
      const cy = result.positions[result.indices[i + 2] * 3 + 1];
      const area = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
      assert.ok(area > 0, `triangle ${i / 3} is CW`);
    }
  }
});
