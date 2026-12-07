import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseSvg, splitAndMerge } from '../../src/core/svg.js';
import { dist, pointOnSeg } from '../../src/core/geom.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function edgeCount(result) {
  return Object.keys(result.lineSegs).length;
}
function vertexCount(result) {
  return Object.keys(result.vertices).length;
}
function positions(result) {
  return Object.values(result.vertices).map((v) => v.pos);
}
function hasVertexAt(result, x, y, eps = 1e-9) {
  return positions(result).some((p) => Math.abs(p[0] - x) <= eps && Math.abs(p[1] - y) <= eps);
}
function connected(result, x1, y1, x2, y2, eps = 1e-9) {
  const find = (x, y) => {
    for (const [id, v] of Object.entries(result.vertices)) {
      if (Math.abs(v.pos[0] - x) <= eps && Math.abs(v.pos[1] - y) <= eps) return id;
    }
    return null;
  };
  const a = find(x1, y1);
  const b = find(x2, y2);
  if (!a || !b) return false;
  return Object.values(result.lineSegs).some(
    (s) => (s.a === a && s.b === b) || (s.a === b && s.b === a),
  );
}

/* ------------------------------- parseSvg ------------------------------- */

test('parseSvg parses <line> elements', () => {
  const result = parseSvg('<svg><line x1="0" y1="0" x2="10" y2="0" /></svg>');
  assert.equal(result.ok, true);
  assert.equal(result.segments.length, 1);
  assert.deepEqual(result.segments[0].a, [0, 0]);
  assert.deepEqual(result.segments[0].b, [10, 0]);
});

test('parseSvg parses polyline and polygon points', () => {
  const polyline = parseSvg('<svg><polyline points="0,0 10,0 10,10" /></svg>');
  assert.equal(polyline.ok, true);
  assert.equal(polyline.segments.length, 2);

  const polygon = parseSvg('<svg><polygon points="0 0 10 0 10 10" /></svg>');
  assert.equal(polygon.ok, true);
  assert.equal(polygon.segments.length, 3);
  assert.deepEqual(polygon.segments[2].a, [10, 10]);
  assert.deepEqual(polygon.segments[2].b, [0, 0]);
});

test('parseSvg parses absolute path commands M L H V Z', () => {
  const result = parseSvg('<svg><path d="M0 0 H10 V10 L0 10 Z" /></svg>');
  assert.equal(result.ok, true);
  // H -> 1, V -> 1, L -> 1, Z closes the last edge.
  assert.equal(result.segments.length, 4);
  assert.deepEqual(result.segments[0].b, [10, 0]);
  assert.deepEqual(result.segments[1].b, [10, 10]);
  assert.deepEqual(result.segments[2].b, [0, 10]);
  assert.deepEqual(result.segments[3].b, [0, 0]);
});

test('parseSvg handles relative commands and multiple subpaths', () => {
  const result = parseSvg('<svg><path d="m10 10 l5 0 l0 5 z M20 20 L30 20" /></svg>');
  assert.equal(result.ok, true);
  assert.equal(result.segments.length, 4);
  assert.deepEqual(result.segments[0].a, [10, 10]);
  assert.deepEqual(result.segments[0].b, [15, 10]);
  assert.deepEqual(result.segments[1].b, [15, 15]);
  assert.deepEqual(result.segments[2].b, [10, 10]); // Z
  assert.deepEqual(result.segments[3].a, [20, 20]);
  assert.deepEqual(result.segments[3].b, [30, 20]);
});

test('parseSvg implicit repeated coordinates after M become line segments', () => {
  const result = parseSvg('<svg><path d="M0 0 10 0 10 10" /></svg>');
  assert.equal(result.ok, true);
  assert.equal(result.segments.length, 2);
});

test('parseSvg samples cubic/quadratic curves into segments', () => {
  const result = parseSvg('<svg><path d="M0 0 L10 0 C 10 5 5 10 0 10 L0 20" /></svg>');
  assert.equal(result.ok, true);
  // One line + 16 cubic samples (max(6, ceil(32/2))) + one line.
  assert.equal(result.segments.length, 18);
  assert.equal(result.stats.shapes, 1);
  assert.deepEqual(result.segments[0].a, [0, 0]);
  assert.deepEqual(result.segments[0].b, [10, 0]);
  const last = result.segments[result.segments.length - 1];
  assert.deepEqual(last.a, [0, 10], 'current point tracks the curve endpoint');
  assert.deepEqual(last.b, [0, 20]);
  // The sampled curve stays inside the Bézier hull.
  for (const seg of result.segments.slice(1, -1)) {
    assert.ok(seg.a[0] >= -1e-9 && seg.a[0] <= 10 + 1e-9);
    assert.ok(seg.a[1] >= -1e-9 && seg.a[1] <= 10 + 1e-9);
  }
});

test('parseSvg supports S/T reflection and A elliptical arcs', () => {
  const s = parseSvg('<svg><path d="M0 0 C 5 0 5 10 10 10 S 15 20 20 20" /></svg>');
  assert.equal(s.ok, true);
  assert.equal(s.segments.length, 32, 'two cubic runs * 16 samples');
  assert.deepEqual(s.segments[s.segments.length - 1].b, [20, 20]);

  const t = parseSvg('<svg><path d="M0 0 Q 5 0 10 10 T 20 20" /></svg>');
  assert.equal(t.ok, true);
  assert.equal(t.segments.length, 32, 'two quadratic runs * 16 samples');
  assert.deepEqual(t.segments[t.segments.length - 1].b, [20, 20]);

  // Upper half circle from (0,0) to (20,0): radius 10, sweep=1.
  const arc = parseSvg('<svg><path d="M0 0 A 10 10 0 0 1 20 0" /></svg>');
  assert.equal(arc.ok, true);
  assert.ok(arc.segments.length >= 8);
  const points = [arc.segments[0].a, ...arc.segments.map((seg) => seg.b)];
  assert.deepEqual(points[points.length - 1], [20, 0]);
  // Half-way sample of a 180° sweep is the arc apex (10, -10) for sweep=1
  // (SVG positive-angle direction) and (10, 10) for sweep=0.
  const mid = points[arc.segments.length / 2];
  near(mid[0], 10, 1e-6);
  near(mid[1], -10, 1e-6);
  const arcOther = parseSvg('<svg><path d="M0 0 A 10 10 0 0 0 20 0" /></svg>');
  const otherPoints = [arcOther.segments[0].a, ...arcOther.segments.map((seg) => seg.b)];
  near(otherPoints[arcOther.segments.length / 2][0], 10, 1e-6);
  near(otherPoints[arcOther.segments.length / 2][1], 10, 1e-6);

  // Too-small radii are scaled up to reach the endpoint (no throw).
  const fixed = parseSvg('<svg><path d="M0 0 A 1 1 0 0 1 20 0" /></svg>');
  assert.equal(fixed.ok, true);
  near(fixed.segments[fixed.segments.length - 1].b[0], 20);
});

test('parseSvg parses rect and rounded rects', () => {
  const plain = parseSvg('<svg><rect x="10" y="20" width="30" height="40" /></svg>');
  assert.equal(plain.ok, true);
  assert.equal(plain.segments.length, 4);
  assert.deepEqual(plain.segments[0].a, [10, 20]);
  assert.deepEqual(plain.segments[0].b, [40, 20]);

  const rounded = parseSvg('<svg><rect x="0" y="0" width="100" height="60" rx="10" ry="20" /></svg>');
  assert.equal(rounded.ok, true);
  // Default 32 samples: 8 per corner (curveSegments/4) + 4 straight edges.
  assert.equal(rounded.segments.length, 36);
  for (const seg of rounded.segments) {
    for (const pt of [seg.a, seg.b]) {
      assert.ok(pt[0] >= -1e-9 && pt[0] <= 100 + 1e-9);
      assert.ok(pt[1] >= -1e-9 && pt[1] <= 60 + 1e-9);
    }
  }
  // Straight top edge starts at (rx, 0).
  assert.deepEqual(rounded.segments[0].a, [10, 0]);

  // Single rx value is used for ry as well.
  const single = parseSvg('<svg><rect x="0" y="0" width="100" height="60" rx="10" /></svg>');
  assert.equal(single.segments.length, 36);

  // rx/ry are clamped to half width / half height.
  const clamped = parseSvg('<svg><rect x="0" y="0" width="20" height="10" rx="999" ry="999" /></svg>');
  assert.equal(clamped.ok, true);
  for (const seg of clamped.segments) {
    for (const pt of [seg.a, seg.b]) {
      assert.ok(pt[0] >= -1e-9 && pt[0] <= 20 + 1e-9);
      assert.ok(pt[1] >= -1e-9 && pt[1] <= 10 + 1e-9);
    }
  }

  // curveSegments/4 controls corner sampling (min 2 steps per corner).
  const coarse = parseSvg('<svg><rect x="0" y="0" width="100" height="60" rx="10" /></svg>', {
    curveSegments: 8,
  });
  assert.equal(coarse.segments.length, 12);
});

test('parseSvg parses circle/ellipse as closed curveSegments-gons', () => {
  const circle = parseSvg('<svg><circle cx="50" cy="60" r="10" /></svg>');
  assert.equal(circle.ok, true);
  assert.equal(circle.stats.curveSegments, 32);
  assert.equal(circle.segments.length, 32);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const seg of circle.segments) {
    for (const pt of [seg.a, seg.b]) {
      minX = Math.min(minX, pt[0]);
      maxX = Math.max(maxX, pt[0]);
      minY = Math.min(minY, pt[1]);
      maxY = Math.max(maxY, pt[1]);
    }
  }
  near(minX, 40);
  near(maxX, 60);
  near(minY, 50);
  near(maxY, 70);

  const custom = parseSvg('<svg><circle cx="0" cy="0" r="5" /></svg>', { curveSegments: 24 });
  assert.equal(custom.stats.curveSegments, 24);
  assert.equal(custom.segments.length, 24);

  const ellipse = parseSvg('<svg><ellipse cx="0" cy="0" rx="20" ry="10" /></svg>');
  assert.equal(ellipse.ok, true);
  assert.equal(ellipse.segments.length, 32);
  let exMax = -Infinity;
  let eyMax = -Infinity;
  for (const seg of ellipse.segments) {
    for (const pt of [seg.a, seg.b]) {
      exMax = Math.max(exMax, pt[0]);
      eyMax = Math.max(eyMax, pt[1]);
    }
  }
  near(exMax, 20);
  near(eyMax, 10);

  // Options are clamped to 8..128; non-finite falls back to 32.
  const clampedLow = parseSvg('<svg><circle cx="0" cy="0" r="5" /></svg>', { curveSegments: 1 });
  assert.equal(clampedLow.stats.curveSegments, 8);
  const clampedHigh = parseSvg('<svg><circle cx="0" cy="0" r="5" /></svg>', { curveSegments: 1000 });
  assert.equal(clampedHigh.stats.curveSegments, 128);
  const fallback = parseSvg('<svg><circle cx="0" cy="0" r="5" /></svg>', { curveSegments: NaN });
  assert.equal(fallback.stats.curveSegments, 32);
});

test('parseSvg applies common transforms and nested groups', () => {
  const translated = parseSvg(
    '<svg><g transform="translate(10, 20)"><line x1="0" y1="0" x2="1" y2="0" /></g></svg>',
  );
  assert.deepEqual(translated.segments[0].a, [10, 20]);
  assert.deepEqual(translated.segments[0].b, [11, 20]);

  // Nested group transforms compose (child first, then parent).
  const nested = parseSvg(
    '<svg><g transform="translate(10,0)"><g transform="scale(2)"><rect x="0" y="0" width="1" height="1" /></g></g></svg>',
  );
  assert.equal(nested.segments.length, 4);
  assert.deepEqual(nested.segments[0].a, [10, 0]);
  assert.deepEqual(nested.segments[0].b, [12, 0]);

  const rotated = parseSvg('<svg><line x1="0" y1="0" x2="2" y2="0" transform="rotate(90)" /></svg>');
  near(rotated.segments[0].b[0], 0, 1e-9);
  near(rotated.segments[0].b[1], 2);
  const about = parseSvg(
    '<svg><line x1="10" y1="0" x2="20" y2="0" transform="rotate(90 10 0)" /></svg>',
  );
  assert.deepEqual(about.segments[0].a, [10, 0]);
  near(about.segments[0].b[0], 10);
  near(about.segments[0].b[1], 10);

  const matrix = parseSvg(
    '<svg><line x1="0" y1="0" x2="2" y2="0" transform="matrix(1,0,0,1,3,4)" /></svg>',
  );
  assert.deepEqual(matrix.segments[0].a, [3, 4]);
  const skew = parseSvg(
    '<svg><line x1="0" y1="1" x2="0" y2="2" transform="skewX(45)" /></svg>',
  );
  near(skew.segments[0].a[0], 1);
  near(skew.segments[0].a[1], 1);

  // Transform lists apply right-to-left (scale first, then translate).
  const list = parseSvg(
    '<svg><line x1="0" y1="0" x2="1" y2="0" transform="translate(5,0) scale(2)" /></svg>',
  );
  assert.deepEqual(list.segments[0].a, [5, 0]);
  assert.deepEqual(list.segments[0].b, [7, 0]);

  // Shape transform is applied before the group transform.
  const both = parseSvg(
    '<svg><g transform="translate(100,0)"><line x1="0" y1="0" x2="1" y2="0" transform="translate(5,0)" /></g></svg>',
  );
  assert.deepEqual(both.segments[0].a, [105, 0]);
});

test('parseSvg skips non-rendered containers and handles self-closing tags', () => {
  const svg = `<svg><defs><rect x="0" y="0" width="5" height="5" /></defs>
    <style>.a { fill: red; }</style>
    <g><g><polyline points="0,0 10,0" /></g></g>
    <line x1="0" y1="0" x2="0" y2="5" /></svg>`;
  const result = parseSvg(svg);
  assert.equal(result.ok, true);
  assert.equal(result.segments.length, 2);
  assert.equal(result.stats.shapes, 2);
  assert.equal(result.stats.ignored, 1, 'geometry inside defs is ignored');
});

test('parseSvg expands the ptest.svg fixture into vector guide segments', () => {
  const text = readFileSync(new URL('../fixtures/ptest.svg', import.meta.url), 'utf8');
  const result = parseSvg(text);
  assert.equal(result.ok, true);
  assert.equal(result.stats.shapes, 5, 'rounded rect, 2 paths, plain rect, circle');
  assert.equal(result.stats.ignored, 0);
  assert.equal(result.stats.curveSegments, 32);
  assert.ok(result.segments.length > 80, `expected >80 segments, got ${result.segments.length}`);
  assert.equal(result.segments.length, 112);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const seg of result.segments) {
    assert.ok(dist(seg.a, seg.b) > 1e-9, 'no zero-length segments');
    for (const pt of [seg.a, seg.b]) {
      assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
      minX = Math.min(minX, pt[0]);
      minY = Math.min(minY, pt[1]);
      maxX = Math.max(maxX, pt[0]);
      maxY = Math.max(maxY, pt[1]);
    }
  }
  near(minX, 211.58, 0.01);
  near(minY, 223.18, 0.01);
  near(maxX, 932, 0.01);
  near(maxY, 633.74, 0.01);

  // The vector guides feed straight into the splitter.
  const merged = splitAndMerge(result.segments);
  assert.ok(Object.keys(merged.lineSegs).length >= result.segments.length);
  assert.equal(merged.nextIds.vertex, Object.keys(merged.vertices).length + 1);
});

test('parseSvg rejects unusable input', () => {
  assert.equal(parseSvg('').ok, false);
  assert.equal(parseSvg('   ').ok, false);
  assert.equal(parseSvg(null).ok, false);
  assert.equal(parseSvg(42).ok, false);
  assert.equal(parseSvg('not an svg').ok, false);
  assert.equal(parseSvg('<svg></svg>').ok, false);
  assert.equal(parseSvg('<svg><text x="0" y="0">hi</text></svg>').ok, false);
  // Supported tags with invalid geometry are ignored (and counted).
  assert.equal(parseSvg('<svg><rect x="0" y="0" width="0" height="10" /></svg>').ok, false);
  assert.equal(parseSvg('<svg><path d="" /></svg>').ok, false);
  assert.equal(parseSvg('<svg><circle r="-5" /></svg>').ok, false);
  // Curves-only paths now produce sampled segments instead of failing.
  const curves = parseSvg('<svg><path d="M0 0 C 1 1 2 2 3 3" /></svg>');
  assert.equal(curves.ok, true);
  assert.equal(curves.segments.length, 16);
});

/* ---------------------------- splitAndMerge ---------------------------- */

test('splitAndMerge keeps a single segment with sequential ids', () => {
  const result = splitAndMerge([{ a: [0, 0], b: [10, 0] }]);
  assert.equal(vertexCount(result), 2);
  assert.equal(edgeCount(result), 1);
  assert.deepEqual(Object.keys(result.vertices), ['v1', 'v2']);
  assert.deepEqual(Object.keys(result.lineSegs), ['s1']);
  assert.deepEqual(result.lineSegs.s1, { id: 's1', a: 'v1', b: 'v2' });
  assert.deepEqual(result.nextIds, { vertex: 3, seg: 2 });
});

test('splitAndMerge cuts crossing segments at their intersection', () => {
  const result = splitAndMerge([
    { a: [0, 0], b: [10, 10] },
    { a: [0, 10], b: [10, 0] },
  ]);
  assert.equal(vertexCount(result), 5);
  assert.equal(edgeCount(result), 4);
  assert.equal(hasVertexAt(result, 5, 5), true);
  assert.equal(connected(result, 0, 0, 5, 5), true);
  assert.equal(connected(result, 5, 5, 10, 10), true);
  assert.equal(connected(result, 0, 10, 5, 5), true);
  assert.equal(connected(result, 5, 5, 10, 0), true);

  // The center vertex joins four edges.
  const centerId = Object.keys(result.vertices).find((id) => {
    const p = result.vertices[id].pos;
    return p[0] === 5 && p[1] === 5;
  });
  const incident = Object.values(result.lineSegs).filter(
    (s) => s.a === centerId || s.b === centerId,
  );
  assert.equal(incident.length, 4);
});

test('splitAndMerge cuts T-junctions where an endpoint lands on another segment', () => {
  const result = splitAndMerge([
    { a: [0, 0], b: [10, 0] },
    { a: [5, 0], b: [5, 10] },
  ]);
  assert.equal(vertexCount(result), 4);
  assert.equal(edgeCount(result), 3);
  assert.equal(hasVertexAt(result, 5, 0), true);
  assert.equal(connected(result, 0, 0, 5, 0), true);
  assert.equal(connected(result, 5, 0, 10, 0), true);
  assert.equal(connected(result, 5, 0, 5, 10), true);
});

test('splitAndMerge merges near-coincident endpoints within eps', () => {
  const result = splitAndMerge([
    { a: [0, 0], b: [10, 0] },
    { a: [10 + 5e-7, 0], b: [10, 10] },
  ]);
  assert.equal(vertexCount(result), 3);
  assert.equal(edgeCount(result), 2);
  assert.deepEqual(result.nextIds, { vertex: 4, seg: 3 });
});

test('splitAndMerge honors a custom eps', () => {
  const result = splitAndMerge(
    [
      { a: [0, 0], b: [10, 0] },
      { a: [10.2, 0], b: [10.2, 10] },
    ],
    { eps: 0.5 },
  );
  assert.equal(vertexCount(result), 3);
  assert.equal(edgeCount(result), 2);
  assert.equal(hasVertexAt(result, 10, 0), true);
});

test('splitAndMerge drops zero-length and duplicate segments', () => {
  const empties = splitAndMerge([{ a: [3, 3], b: [3, 3] }]);
  assert.deepEqual(empties.vertices, {});
  assert.deepEqual(empties.lineSegs, {});
  assert.deepEqual(empties.nextIds, { vertex: 1, seg: 1 });

  const duplicates = splitAndMerge([
    { a: [0, 0], b: [10, 0] },
    { a: [0, 0], b: [10, 0] },
  ]);
  assert.equal(vertexCount(duplicates), 2);
  assert.equal(edgeCount(duplicates), 1);

  const reversed = splitAndMerge([
    { a: [0, 0], b: [10, 0] },
    { a: [10, 0], b: [0, 0] },
  ]);
  assert.equal(vertexCount(reversed), 2);
  assert.equal(edgeCount(reversed), 1, 'duplicate undirected edge is removed');

  const invalid = splitAndMerge([{ a: [NaN, 0], b: [1, 1] }, null, {}]);
  assert.deepEqual(invalid.lineSegs, {});
});

test('splitAndMerge cuts collinear overlapping segments', () => {
  const result = splitAndMerge([
    { a: [0, 0], b: [10, 0] },
    { a: [5, 0], b: [15, 0] },
  ]);
  assert.equal(vertexCount(result), 4);
  assert.equal(edgeCount(result), 3);
  for (const x of [0, 5, 10, 15]) assert.equal(hasVertexAt(result, x, 0), true);
});

test('splitAndMerge handles an svg-imported contour end to end', () => {
  const parsed = parseSvg(
    '<svg><path d="M0 0 L20 0 L20 20 L0 20 Z" /><line x1="0" y1="10" x2="20" y2="10" /></svg>',
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.segments.length, 5);
  const result = splitAndMerge(parsed.segments);
  // Rectangle split by a horizontal line: 6 vertices, 7 edges.
  assert.equal(vertexCount(result), 6);
  assert.equal(edgeCount(result), 7);
  // Every vertex is connected into the network.
  for (const [id, v] of Object.entries(result.vertices)) {
    const incident = Object.values(result.lineSegs).filter((s) => s.a === id || s.b === id);
    assert.ok(incident.length >= 2, `vertex ${id} at ${v.pos} is dangling`);
  }
  // No zero-length edges.
  for (const seg of Object.values(result.lineSegs)) {
    const a = result.vertices[seg.a].pos;
    const b = result.vertices[seg.b].pos;
    assert.ok(dist(a, b) > 1e-9);
  }
  assert.ok(pointOnSeg([10, 10], [0, 10], [20, 10]));
});
