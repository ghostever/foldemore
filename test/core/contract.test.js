import test from 'node:test';
import assert from 'node:assert/strict';

// Contract guard: every export promised by docs/INTERFACES.md §3 must exist
// with the right kind of value. This catches accidental rename/removal before
// the client modules integrate against core.

import * as geom from '../../src/core/geom.js';
import * as model from '../../src/core/model.js';
import * as svg from '../../src/core/svg.js';
import * as topology from '../../src/core/topology.js';
import * as thickness from '../../src/core/thickness.js';
import * as fold from '../../src/core/fold.js';
import * as hierarchy from '../../src/core/hierarchy.js';

const FUNCTIONS = {
  geom: {
    module: geom,
    names: [
      'vec2', 'add', 'sub', 'scale', 'dot', 'cross', 'len', 'dist', 'normalize', 'lerp',
      'centroid', 'pointSegDistance', 'pointOnSeg', 'segSegIntersection', 'nearestVertex',
      'nearestEdge', 'signedArea', 'pointInRing', 'bbox', 'ringContainsRing', 'dedupeVertices',
      'clamp', 'matrixIdentity', 'matrixMultiply', 'matrixFromTranslation', 'matrixFromAxisAngle',
      'matrixTransformPoint', 'matrixTransformDir', 'matrixToArray', 'matrixFromArray',
    ],
  },
  model: {
    module: model,
    names: [
      'createState', 'normalizeGlobalStep', 'foldStepLimit', 'clampFoldStep', 'foldAngle',
      'normalizeHexColor', 'resolveColors', 'serializeState', 'deserializeState', 'withCounters',
      'normalizeEdgeWidth', 'normalizeEdgeOccludedOpacity', 'normalizePartVisible', 'normalizeShowGrid',
    ],
  },
  svg: { module: svg, names: ['parseSvg', 'splitAndMerge'] },
  topology: { module: topology, names: ['closeRing', 'evenOddRings', 'triangulate', 'ringArea'] },
  thickness: {
    module: thickness,
    names: ['buildSheetGeometry', 'buildThicknessGeometry', 'buildEdgeGeometry'],
  },
  fold: {
    module: fold,
    names: ['computeMatrices', 'descendants', 'wouldCycle', 'isAvoidanceActive'],
  },
  hierarchy: { module: hierarchy, names: ['canBind', 'attachChild', 'detachChild'] },
};

test('core modules export every contract function', () => {
  for (const [name, spec] of Object.entries(FUNCTIONS)) {
    for (const fn of spec.names) {
      assert.equal(typeof spec.module[fn], 'function', `${name}.${fn} must be a function`);
    }
  }
});

test('core modules export contract constants', () => {
  assert.equal(typeof geom.EPS, 'number');
  assert.equal(typeof thickness.SHEET_OFFSET, 'number');
  assert.equal(typeof model.DEFAULT_GLOBAL_STEP, 'number');
  assert.equal(typeof model.STORAGE_VERSION, 'number');
  assert.equal(thickness.SHEET_OFFSET, 0.0004);
  assert.equal(model.DEFAULT_GLOBAL_STEP, 360);
  assert.equal(model.DEFAULT_GLOBAL_THICKNESS, 1);
  assert.deepEqual(model.DEFAULT_COLORS, { a: '#FFDD00', b: '#7D9AC9', side: '#00AA55' });
  assert.equal(model.STORAGE_VERSION, 1);
  assert.equal(fold.AVOIDANCE_OFFSET_FACTOR, 2);
  assert.deepEqual(thickness.COLOR_A, [1, 221 / 255, 0]);
  assert.deepEqual(thickness.COLOR_B, [125 / 255, 154 / 255, 201 / 255]);
  assert.deepEqual(thickness.COLOR_SIDE, [0, 170 / 255, 85 / 255]);
  assert.equal(model.DEFAULT_EDGE_COLOR, '#1B254B');
  assert.equal(model.DEFAULT_EDGE_WIDTH, 2);
  assert.equal(model.DEFAULT_EDGE_OCCLUDED_OPACITY, 0);
});

test('core API shapes match the contract', () => {
  const state = model.createState();
  assert.equal(typeof state.globalStep, 'number');
  assert.equal(state.globalStep, 360, 'default 360 divisions = 1° per step');
  assert.equal(model.foldStepLimit(state.globalStep), 180);
  assert.equal(typeof state.globalThickness, 'number');
  assert.equal(state.globalThickness, 1, 'default sheet thickness is 1');
  assert.equal(typeof state.parts, 'object');
  assert.equal(typeof state.vertices, 'object');
  assert.equal(typeof state.lineSegs, 'object');
  assert.equal(typeof state.partOrder, 'object');
  assert.deepEqual(state.counters, { vertex: 1, seg: 1, part: 1 });
  assert.deepEqual(state.colors, { a: '#FFDD00', b: '#7D9AC9', side: '#00AA55' });
  // V2 display fields.
  assert.equal(state.showGrid, true);
  assert.equal(state.edgeColor, '#1B254B');
  assert.equal(state.edgeWidth, 2);
  assert.equal(state.edgeOccludedOpacity, 0);
  const serialized = model.serializeState(state);
  for (const key of ['showGrid', 'edgeColor', 'edgeWidth', 'edgeOccludedOpacity', 'colors']) {
    assert.ok(key in serialized, `serializeState must persist ${key}`);
  }

  // Configurable palette is threaded through the geometry builders.
  const palette = { a: '#112233', b: '#445566', side: '#778899' };
  const customSheet = thickness.buildSheetGeometry(
    [[[0, 0], [10, 0], [10, 10], [0, 10]]],
    palette,
  );
  assert.equal(customSheet.colors[0], 0x11 / 255);
  const customSolid = thickness.buildThicknessGeometry(
    [[[0, 0], [10, 0], [10, 10], [0, 10]]],
    2,
    palette,
  );
  assert.equal(customSolid.colors.length, customSolid.positions.length);

  // steps: any integer >= 2; ±180° limit is floor(S/2).
  assert.equal(model.normalizeGlobalStep(9), 9);
  assert.equal(model.foldStepLimit(9), 4);
  assert.equal(model.normalizeHexColor('#0f0'), '#00FF00');

  const matrices = fold.computeMatrices(state, 0);
  assert.deepEqual(matrices, { matrices: {}, avoided: {}, errors: [] });
  assert.equal(matrices.matrices && typeof matrices.matrices, 'object');
  assert.equal(typeof matrices.avoided && typeof matrices.avoided, 'object');
  assert.ok(Array.isArray(matrices.errors));

  const parsed = svg.parseSvg('<svg><line x1="0" y1="0" x2="1" y2="0" /></svg>');
  assert.equal(parsed.ok, true);
  assert.ok(Array.isArray(parsed.segments));
  assert.deepEqual(parsed.stats, { shapes: 1, ignored: 0, curveSegments: 32 });
  // Curved / solid shapes are expanded to vector guide segments.
  const rect = svg.parseSvg('<svg><rect x="0" y="0" width="10" height="10" rx="2" /></svg>');
  assert.equal(rect.ok, true);
  assert.ok(rect.segments.length > 4, 'rounded rect corners are sampled');
  const circle = svg.parseSvg('<svg><circle cx="0" cy="0" r="5" /></svg>', { curveSegments: 16 });
  assert.equal(circle.ok, true);
  assert.equal(circle.segments.length, 16);
  assert.equal(circle.stats.curveSegments, 16);

  const split = svg.splitAndMerge(parsed.segments);
  assert.equal(split.nextIds.vertex, 3);
  assert.equal(split.nextIds.seg, 2);
  assert.equal(typeof split.vertices, 'object');
  assert.equal(typeof split.lineSegs, 'object');

  const groups = topology.evenOddRings([[[0, 0], [10, 0], [10, 10], [0, 10]]]);
  assert.equal(groups.length, 1);
  assert.ok(Array.isArray(groups[0]));

  const tri = topology.triangulate(groups[0]);
  assert.ok(Array.isArray(tri.positions));
  assert.ok(Array.isArray(tri.indices));
  assert.equal(typeof tri.triangles, 'number');

  const sheet = thickness.buildSheetGeometry(groups[0]);
  assert.equal(sheet.colors.length, sheet.positions.length);
  assert.equal(sheet.indices.length % 3, 0);
  // §10.1: +Z copy is A (front), -Z copy is B (back).
  assert.equal(sheet.positions[2], thickness.SHEET_OFFSET);
  assert.deepEqual(
    [sheet.colors[0], sheet.colors[1], sheet.colors[2]],
    [1, 221 / 255, 0],
  );
  assert.equal(sheet.positions[4 * 3 + 2], -thickness.SHEET_OFFSET); // B block starts at vertex n=4

  const solid = thickness.buildThicknessGeometry(groups[0], 2);
  assert.equal(solid.colors.length, solid.positions.length);
  // §10.1: z=0 cap is A/front (yellow), z=-thickness cap is B/back (blue).
  assert.equal(solid.positions[2], 0);
  assert.deepEqual([solid.colors[0], solid.colors[1], solid.colors[2]], [1, 221 / 255, 0]);
  assert.equal(solid.positions[3 * 4 + 2], -2);
  assert.deepEqual(
    [solid.colors[12], solid.colors[13], solid.colors[14]],
    [125 / 255, 154 / 255, 201 / 255],
  );
  const edges = thickness.buildEdgeGeometry(groups[0]);
  assert.equal(edges.indices.length % 2, 0);

  assert.equal(hierarchy.canBind({ a: { id: 'a' }, b: { id: 'b' } }, 'a', 'b').ok, true);

});
