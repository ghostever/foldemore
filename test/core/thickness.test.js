import test from 'node:test';
import assert from 'node:assert/strict';

import { pointInRing } from '../../src/core/geom.js';
import {
  COLOR_A,
  COLOR_B,
  COLOR_SIDE,
  SHEET_OFFSET,
  buildEdgeGeometry,
  buildHingeCutRings,
  buildSheetGeometry,
  buildThicknessGeometry,
} from '../../src/core/thickness.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

const square = (x0, y0, size) => [
  [x0, y0],
  [x0 + size, y0],
  [x0 + size, y0 + size],
  [x0, y0 + size],
];
const withHole = () => [square(0, 0, 100), square(25, 25, 50)];

function zRange(positions) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 2; i < positions.length; i += 3) {
    if (positions[i] < min) min = positions[i];
    if (positions[i] > max) max = positions[i];
  }
  return { min, max };
}

function colorOf(colors, vertexIndex) {
  return [colors[vertexIndex * 3], colors[vertexIndex * 3 + 1], colors[vertexIndex * 3 + 2]];
}

function assertIndicesValid(positions, indices) {
  const vertexCount = positions.length / 3;
  for (const idx of indices) {
    assert.ok(Number.isInteger(idx) && idx >= 0 && idx < vertexCount, `index ${idx} out of range`);
  }
  assert.equal(indices.length % 3, 0);
}

/** Count how many triangles share each geometric (position-keyed) edge. */
function edgeUseCounts(positions, indices) {
  const key = (i) =>
    `${positions[i * 3].toFixed(6)},${positions[i * 3 + 1].toFixed(6)},${positions[i * 3 + 2].toFixed(6)}`;
  const counts = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    for (let k = 0; k < 3; k++) {
      const a = key(tri[k]);
      const b = key(tri[(k + 1) % 3]);
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      counts.set(edge, (counts.get(edge) || 0) + 1);
    }
  }
  return counts;
}

test('buildSheetGeometry emits paired offsets and vertex colors', () => {
  const result = buildSheetGeometry([square(0, 0, 10)]);
  assert.equal(SHEET_OFFSET, 0.0004);
  // 4 triangulation vertices, duplicated into A/B blocks.
  assert.equal(result.positions.length, 8 * 3);
  assert.equal(result.colors.length, result.positions.length);
  assert.equal(result.indices.length, 12, '2 triangles * 2 faces * 3 indices');
  assertIndicesValid(result.positions, result.indices);
  for (let i = 0; i < 4; i++) {
    // A copy is the front (+Z) side, B copy is the back (-Z) side.
    near(result.positions[i * 3 + 2], SHEET_OFFSET);
    near(result.positions[(4 + i) * 3 + 2], -SHEET_OFFSET);
  }
  const range = zRange(result.positions);
  near(range.max, SHEET_OFFSET);
  near(range.min, -SHEET_OFFSET);
});

test('buildSheetGeometry binds A = #FFDD00 (front) and B = #7D9AC9 (back)', () => {
  const result = buildSheetGeometry([square(0, 0, 10)]);
  for (let i = 0; i < 4; i++) {
    const a = colorOf(result.colors, i);
    near(a[0], 1);
    near(a[1], 221 / 255);
    near(a[2], 0);
    const b = colorOf(result.colors, 4 + i);
    near(b[0], 125 / 255);
    near(b[1], 154 / 255);
    near(b[2], 201 / 255);
  }
  assert.deepEqual(COLOR_A, [1, 221 / 255, 0]);
  assert.deepEqual(COLOR_B, [125 / 255, 154 / 255, 201 / 255]);
  assert.deepEqual(COLOR_SIDE, [0, 170 / 255, 85 / 255]);

  // Semantic mapping: +Z copy carries A, -Z copy carries B.
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(colorOf(result.colors, i), COLOR_A);
    assert.equal(result.positions[i * 3 + 2], SHEET_OFFSET);
    assert.deepEqual(colorOf(result.colors, 4 + i), COLOR_B);
    assert.equal(result.positions[(4 + i) * 3 + 2], -SHEET_OFFSET);
  }
});

test('buildSheetGeometry supports rings with holes and returns empty for bad input', () => {
  const result = buildSheetGeometry(withHole());
  assert.equal(result.positions.length, 16 * 3);
  assert.equal(result.colors.length, result.positions.length);
  assert.ok(result.indices.length >= 8 * 3 * 2);
  assertIndicesValid(result.positions, result.indices);

  assert.deepEqual(buildSheetGeometry([]), { positions: [], indices: [], colors: [] });
});

test('buildThicknessGeometry creates the A cap at z=0 and the B cap at z=-thickness', () => {
  const thickness = 5;
  const result = buildThicknessGeometry([square(0, 0, 10)], thickness);
  assert.equal(result.colors.length, result.positions.length);
  assertIndicesValid(result.positions, result.indices);
  const range = zRange(result.positions);
  near(range.min, -thickness);
  near(range.max, 0);

  // First block: A (front/base) cap at z=0, yellow; second block: B (back)
  // cap at z=-thickness, low-saturation blue.
  for (let i = 0; i < 4; i++) {
    near(result.positions[i * 3 + 2], 0);
    const a = colorOf(result.colors, i);
    near(a[1], 221 / 255);
    near(result.positions[(4 + i) * 3 + 2], -thickness);
    const b = colorOf(result.colors, 4 + i);
    near(b[0], 125 / 255);
    near(b[1], 154 / 255);
    near(b[2], 201 / 255);
  }
  // Remaining vertices are the green rim.
  const total = result.positions.length / 3;
  for (let i = 8; i < total; i++) {
    const c = colorOf(result.colors, i);
    near(c[0], 0);
    near(c[1], 170 / 255);
    near(c[2], 85 / 255);
  }
});

test('buildThicknessGeometry is a closed surface (every geometric edge shared twice)', () => {
  const result = buildThicknessGeometry(withHole(), 3);
  const counts = edgeUseCounts(result.positions, result.indices);
  assert.ok(counts.size > 0);
  let bad = 0;
  for (const [edge, count] of counts) {
    if (count !== 2) {
      bad += 1;
      assert.fail(`edge ${edge} is shared by ${count} triangles`);
    }
  }
  assert.equal(bad, 0);
});

test('buildThicknessGeometry with thickness 0 collapses to the sheet plane', () => {
  const result = buildThicknessGeometry([square(0, 0, 10)], 0);
  const range = zRange(result.positions);
  assert.equal(range.min, 0);
  assert.equal(range.max, 0);
  assert.ok(result.positions.length > 0);
  assert.equal(result.colors.length, result.positions.length);
  assertIndicesValid(result.positions, result.indices);

  assert.deepEqual(buildThicknessGeometry([], 5), { positions: [], indices: [], colors: [] });
});

test('buildThicknessGeometry uses the right number of vertices per ring', () => {
  const squareResult = buildThicknessGeometry([square(0, 0, 10)], 2);
  // 4 + 4 cap vertices + 4 edges x 4 rim vertices (each wall strip is emitted
  // on its own so partial hinge cuts can add wedges).
  assert.equal(squareResult.positions.length, (8 + 16) * 3);

  const holeResult = buildThicknessGeometry(withHole(), 2);
  // (4 + 4) outer triangulation vertices x2 caps + 8 rim edges x 4.
  assert.equal(holeResult.positions.length, (8 + 8 + 32) * 3);
});

test('buildEdgeGeometry emits one index pair per ring edge', () => {
  const single = buildEdgeGeometry([square(0, 0, 10)]);
  assert.equal(single.positions.length, 4 * 3);
  assert.equal(single.indices.length, 8);
  for (let i = 0; i < single.indices.length; i += 2) {
    const a = single.indices[i];
    const b = single.indices[i + 1];
    assert.ok(a >= 0 && a < 4);
    assert.ok(b >= 0 && b < 4);
    assert.notEqual(a, b);
  }
  // Closing edge connects the last vertex back to the first.
  assert.deepEqual(single.indices.slice(6), [3, 0]);

  const withHoles = buildEdgeGeometry(withHole());
  assert.equal(withHoles.positions.length, 8 * 3);
  assert.equal(withHoles.indices.length, 16);

  assert.deepEqual(buildEdgeGeometry([]), { positions: [], indices: [] });
});

/* --------------------------- configurable colors --------------------------- */

const CUSTOM = { a: '#00FF00', b: '#0000FF', side: '#FFFFFF' };

test('buildSheetGeometry accepts custom A/B hex colors', () => {
  const custom = buildSheetGeometry([square(0, 0, 10)], CUSTOM);
  assert.equal(custom.colors.length, custom.positions.length);
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(colorOf(custom.colors, i), [0, 1, 0], 'A block is the custom A color');
    assert.deepEqual(colorOf(custom.colors, 4 + i), [0, 0, 1], 'B block is the custom B color');
  }
  // Default output is unchanged when no palette is passed.
  const byDefault = buildSheetGeometry([square(0, 0, 10)]);
  assert.deepEqual(byDefault, buildSheetGeometry([square(0, 0, 10)], { a: '#FFDD00', b: '#7D9AC9', side: '#00AA55' }));
  assert.deepEqual(colorOf(byDefault.colors, 0), COLOR_A);
  assert.deepEqual(colorOf(byDefault.colors, 4), COLOR_B);
});

test('buildThicknessGeometry accepts custom A/B/side hex colors', () => {
  const custom = buildThicknessGeometry([square(0, 0, 10)], 5, CUSTOM);
  assert.equal(custom.colors.length, custom.positions.length);
  assertIndicesValid(custom.positions, custom.indices);
  const total = custom.positions.length / 3;
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(colorOf(custom.colors, i), [0, 1, 0], 'A cap uses the custom A color');
    assert.deepEqual(colorOf(custom.colors, 4 + i), [0, 0, 1], 'B cap uses the custom B color');
  }
  for (let i = 8; i < total; i++) {
    assert.deepEqual(colorOf(custom.colors, i), [1, 1, 1], 'rim uses the custom side color');
  }

  const byDefault = buildThicknessGeometry([square(0, 0, 10)], 5);
  assert.deepEqual(colorOf(byDefault.colors, 0), COLOR_A);
  assert.deepEqual(colorOf(byDefault.colors, 4), COLOR_B);
  assert.deepEqual(colorOf(byDefault.colors, 8), COLOR_SIDE);
});

test('thickness builders normalize hex and fall back per missing/invalid key', () => {
  // #RGB shorthand and lowercase are accepted.
  const shorthand = buildSheetGeometry([square(0, 0, 10)], { a: '#0f0', b: '#00f' });
  assert.deepEqual(colorOf(shorthand.colors, 0), [0, 1, 0]);
  assert.deepEqual(colorOf(shorthand.colors, 4), [0, 0, 1]);

  // Invalid / missing keys fall back to the defaults.
  const partial = buildSheetGeometry([square(0, 0, 10)], { a: 'not-a-color' });
  assert.deepEqual(colorOf(partial.colors, 0), COLOR_A);
  assert.deepEqual(colorOf(partial.colors, 4), COLOR_B);

  // Unknown extra keys are ignored; null palette behaves like the default.
  const extra = buildThicknessGeometry([square(0, 0, 10)], 2, { side: '#f00', what: 'x' });
  assert.deepEqual(colorOf(extra.colors, 0), COLOR_A);
  assert.deepEqual(colorOf(extra.colors, 4), COLOR_B);
  assert.deepEqual(colorOf(extra.colors, 8), [1, 0, 0]);
  assert.deepEqual(buildSheetGeometry([square(0, 0, 10)], null), buildSheetGeometry([square(0, 0, 10)]));
});

test('hinge bevel cuts only the non-working cap', () => {
  const rings = [square(0, 0, 10)];
  const plain = buildThicknessGeometry(rings, 2);
  const beveled = buildThicknessGeometry(rings, 2, undefined, {
    bevelRimSegments: [{ a: [0, 0], b: [10, 0], side: 'a' }],
  });
  assert.equal(beveled.colors.length, beveled.positions.length);
  // A cap is the working side and stays unchanged; B cap is cut inward.
  assert.deepEqual(beveled.positions.slice(0, 12), plain.positions.slice(0, 12));
  assert.notDeepEqual(beveled.positions, plain.positions);
});

test('hinge segment may cover only part of a ring edge (任意重叠段)', () => {
  const rings = [square(0, 0, 10)];
  // 45°: inset === thickness, so the notch depth is exactly 2.
  const cut = buildHingeCutRings(rings, 2, {
    bevelRimSegments: [{ a: [2.5, 0], b: [7.5, 0], side: 'a', angle: 45 }],
  });
  // A face keeps the full edge, B face is notched between the two break points.
  assert.equal(cut.aRings[0].length, 6);
  assert.equal(cut.bRings[0].length, 8);
  const rounded = (ring) => ring.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6));
  assert.deepEqual(rounded(cut.aRings[0]), [[0, 0], [2.5, 0], [7.5, 0], [10, 0], [10, 10], [0, 10]]);
  assert.deepEqual(rounded(cut.bRings[0]), [
    [0, 0], [2.5, 0], [2.5, 2], [7.5, 2], [7.5, 0], [10, 0], [10, 10], [0, 10],
  ]);
  const only = cut.cuts[0];
  assert.equal(only.edge, 0);
  near(only.u0, 0.25);
  near(only.u1, 0.75);
  near(only.inset, 2);
  assert.equal(only.notchFace, 'b');
});

test('adjacent cuts sharing a corner keep the wall attached to both caps', () => {
  // 多个子零件各切一条边、两条边的切角共用同一个角点：该角点会被内移，
  // 相邻边的侧壁端点必须跟随，否则角上会开一条缝。
  const rings = [square(0, 0, 10)];
  const result = buildThicknessGeometry(rings, 2, undefined, {
    bevelRimSegments: [
      { a: [0, 0], b: [10, 0], side: 'a', angle: 45 },
      { a: [10, 10], b: [10, 0], side: 'b', angle: 30 },
    ],
  });
  assertIndicesValid(result.positions, result.indices);
  const counts = edgeUseCounts(result.positions, result.indices);
  for (const [edge, count] of counts) {
    if (count !== 2) assert.fail(`edge ${edge} is shared by ${count} triangles`);
  }
});

test('hole ring chamfer moves into the material, away from the hole', () => {
  // 内挖空父件：外环 0..100，孔 30..70。孔边 x=30 上切角时，
  // 内移方向必须是“离开孔中心”（x 变小），而不是切进空洞。
  const rings = [square(0, 0, 100), square(30, 30, 40)];
  const thickness = 2;
  const cut = buildHingeCutRings(rings, thickness, {
    bevelRimSegments: [{ a: [30, 30], b: [30, 70], side: 'a', angle: 45 }],
  });
  const holeRing = cut.bRings[1];
  const moved = holeRing.filter((p) => Math.abs(p[0] - (30 - thickness)) <= 1e-6);
  assert.equal(moved.length, 2, '孔边两个端点应内移到 x = 30 - t（材料侧）');
  // 不应有任何顶点被推进孔内（孔的 x 范围是 30..70，内移只允许往 x < 30 走）
  assert.ok(!holeRing.some((p) => p[0] > 30 && p[0] < 70 - 1e-6));

  const solid = buildThicknessGeometry(rings, thickness, undefined, {
    bevelRimSegments: [{ a: [30, 30], b: [30, 70], side: 'a', angle: 45 }],
  });
  const counts = edgeUseCounts(solid.positions, solid.indices);
  for (const [edge, count] of counts) {
    if (count !== 2) assert.fail(`edge ${edge} is shared by ${count} triangles`);
  }
});

test('薄壁上的双面铰链切角不会把孔环推出外环而填孔', () => {
  // 外环右边 x=100，孔右边 x=95，只有 5 宽的薄壁；厚度 3、45° 切角时
  // 两侧若各内缩 3，孔环会越过外环，earcut 会把孔当成新的外轮廓并把原孔填住。
  const outer = square(0, 0, 100);
  const hole = [[20, 30], [95, 30], [95, 70], [20, 70]];
  const rings = [outer, hole];
  const options = {
    bevelAngleDeg: 45,
    bevelRimSegments: [
      { a: [95, 70], b: [95, 30], side: 'a', angle: 45 },
      { a: [100, 0], b: [100, 100], side: 'a', angle: 45 },
    ],
  };
  const cut = buildHingeCutRings(rings, 3, options);
  for (const p of cut.bRings[1]) {
    assert.equal(pointInRing(p, cut.bRings[0]), true, `孔环点 ${p} 不应越过外环`);
  }
  const solid = buildThicknessGeometry(rings, 3, undefined, options);
  assertIndicesValid(solid.positions, solid.indices);
  const counts = edgeUseCounts(solid.positions, solid.indices);
  for (const [edge, count] of counts) {
    if (count !== 2) assert.fail(`edge ${edge} is shared by ${count} triangles`);
  }
});

test('凹多边形（U 形）切角内移到材料里，不会切进缺口', () => {
  // 凹口两侧是 x=40 / x=60 的竖壁，材料在缺口外侧。
  // 旧实现用“远离环心”判断方向，而 U 形的环心落在缺口里，会把方向判反。
  const u = [[0, 0], [100, 0], [100, 100], [60, 100], [60, 40], [40, 40], [40, 100], [0, 100]];
  const t = 2;
  const cut = buildHingeCutRings([u], t, {
    bevelRimSegments: [{ a: [60, 100], b: [60, 40], side: 'a', angle: 10 }],
  });
  const b = cut.bRings[0];
  const isOriginal = (p) => u.some((q) => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9);
  const moved = b.filter((p) => !isOriginal(p));
  assert.equal(moved.length, 2, '缺口右壁两个端点应内移');
  for (const p of moved) assert.ok(p[0] > 60, `内移点 x=${p[0]} 应在材料侧 x>60`);
  const mid = [(moved[0][0] + moved[1][0]) / 2, (moved[0][1] + moved[1][1]) / 2];
  assert.ok(pointInRing(mid, u), '内移后的边应落在材料内部');
  // 整体仍闭合
  const solid = buildThicknessGeometry([u], t, undefined, {
    bevelRimSegments: [{ a: [60, 100], b: [60, 40], side: 'a', angle: 10 }],
  });
  const counts = edgeUseCounts(solid.positions, solid.indices);
  for (const [edge, count] of counts) if (count !== 2) assert.fail(`edge ${edge} is shared by ${count} triangles`);
});

test('partial hinge overlap is closed and leaves both ends capped', () => {
  const rings = [square(0, 0, 10)];
  const result = buildThicknessGeometry(rings, 3, undefined, {
    bevelRimSegments: [{ a: [2.5, 0], b: [7.5, 0], side: 'a', angle: 30 }],
  });
  assertIndicesValid(result.positions, result.indices);
  const counts = edgeUseCounts(result.positions, result.indices);
  assert.ok(counts.size > 0);
  for (const [edge, count] of counts) {
    if (count !== 2) assert.fail(`edge ${edge} is shared by ${count} triangles`);
  }
});
