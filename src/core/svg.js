/**
 * SVG import for the paper-fold core.
 *
 * `parseSvg` extracts vector geometry as line segments from `line`,
 * `polyline`, `polygon`, `rect` (including rounded corners), `circle`,
 * `ellipse` and `path`. Path curves (C/S/Q/T cubic & quadratic Béziers and
 * A/a elliptical arcs) are sampled into line segments; common `transform`
 * attributes (matrix/translate/scale/rotate/skewX/skewY, composable) and
 * nested `<g>` groups are honoured. `style`/`script` blocks and non-rendered
 * containers (`defs`, `clipPath`, ...) are skipped.
 *
 * Parsing is pure regex based: core must stay DOM-free so it can be unit
 * tested directly under Node.
 *
 * `splitAndMerge` cuts all segments at their mutual intersections (including
 * T-junctions where an endpoint lands on another segment), merges vertices
 * closer than `eps`, removes zero-length / duplicate segments and assigns
 * stable ids `v1..`, `s1..`.
 */

import {
  EPS,
  cross,
  dist,
  dot,
  len,
  segSegIntersection,
  sub,
} from './geom.js';

const CMD_ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const PATH_CMD_RE = /([MmZzLlHhVvCcSsQqTtAa])([^MmZzLlHhVvCcSsQqTtAa]*)/g;
const NUMBER_RE = /-?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;

/** Default / min / max sampling density for curved geometry. */
const DEFAULT_CURVE_SEGMENTS = 32;
const MIN_CURVE_SEGMENTS = 8;
const MAX_CURVE_SEGMENTS = 128;

const GEOMETRY_TAGS = new Set([
  'line',
  'polyline',
  'polygon',
  'path',
  'rect',
  'circle',
  'ellipse',
]);
/** Non-rendered containers: their geometry must not be imported. */
const SKIP_CONTAINERS = new Set([
  'defs',
  'clippath',
  'mask',
  'symbol',
  'pattern',
  'marker',
  'style',
  'script',
]);
/** Elements whose children share the element's coordinate system. */
const GROUP_TAGS = new Set(['g', 'svg', 'a', 'switch']);

/* ------------------------------------------------------------------ */
/* Attribute / number parsing                                         */
/* ------------------------------------------------------------------ */

function parseNumbers(str) {
  const out = [];
  if (typeof str !== 'string') return out;
  const matches = str.match(NUMBER_RE);
  if (!matches) return out;
  for (const m of matches) {
    const n = Number(m);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function chunk(list, size) {
  if (!(size > 0)) return [];
  const out = [];
  for (let i = 0; i + size <= list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

function parseAttributes(attrText) {
  const attrs = {};
  const re = /([A-Za-z_:][-\w:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[4];
  }
  return attrs;
}

function parsePoints(value) {
  const nums = parseNumbers(value);
  const points = [];
  for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i], nums[i + 1]]);
  return points;
}

/** Parse a single SVG numeric attribute (tolerates trailing units like "10mm"). */
function parseCoord(value) {
  if (value === undefined || value === null) return NaN;
  const n = Number.parseFloat(String(value));
  return Number.isFinite(n) ? n : NaN;
}

/** Coordinate with an SVG default (missing values are 0 for x/y-like attrs). */
function coordOr(value, fallback = 0) {
  const n = parseCoord(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeCurveSegments(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_CURVE_SEGMENTS;
  const rounded = Math.round(n);
  return Math.min(MAX_CURVE_SEGMENTS, Math.max(MIN_CURVE_SEGMENTS, rounded));
}

/* ------------------------------------------------------------------ */
/* 2D affine transforms (SVG matrix convention [a,b,c,d,e,f])         */
/* ------------------------------------------------------------------ */

const IDENTITY2 = [1, 0, 0, 1, 0, 0];

/** `p * l` (column vectors: `l` is applied first, then `p`). */
function multiply2(p, l) {
  return [
    p[0] * l[0] + p[2] * l[1],
    p[1] * l[0] + p[3] * l[1],
    p[0] * l[2] + p[2] * l[3],
    p[1] * l[2] + p[3] * l[3],
    p[0] * l[4] + p[2] * l[5] + p[4],
    p[1] * l[4] + p[3] * l[5] + p[5],
  ];
}

function apply2(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(value) {
  let matrix = IDENTITY2;
  if (typeof value !== 'string') return matrix;
  const re = /([A-Za-z]+)\s*\(([^)]*)\)/g;
  let match;
  while ((match = re.exec(value)) !== null) {
    const name = match[1].toLowerCase();
    const args = parseNumbers(match[2]);
    let t = IDENTITY2;
    if (name === 'matrix') {
      if (args.length < 6) continue;
      t = [args[0], args[1], args[2], args[3], args[4], args[5]];
    } else if (name === 'translate') {
      if (args.length < 1) continue;
      t = [1, 0, 0, 1, args[0], args.length > 1 ? args[1] : 0];
    } else if (name === 'scale') {
      if (args.length < 1) continue;
      const sy = args.length > 1 ? args[1] : args[0];
      t = [args[0], 0, 0, sy, 0, 0];
    } else if (name === 'rotate') {
      if (args.length < 1) continue;
      const angle = (args[0] * Math.PI) / 180;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const rot = [c, s, -s, c, 0, 0];
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        t = multiply2(multiply2([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
      } else {
        t = rot;
      }
    } else if (name === 'skewx') {
      if (args.length < 1) continue;
      t = [1, 0, Math.tan((args[0] * Math.PI) / 180), 1, 0, 0];
    } else if (name === 'skewy') {
      if (args.length < 1) continue;
      t = [1, Math.tan((args[0] * Math.PI) / 180), 0, 1, 0, 0];
    } else {
      continue;
    }
    matrix = multiply2(matrix, t);
  }
  return matrix;
}

/* ------------------------------------------------------------------ */
/* Curve sampling                                                     */
/* ------------------------------------------------------------------ */

function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function quadraticAt(p0, p1, p2, t) {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

function bezierSteps(curveSegments) {
  return Math.max(6, Math.ceil(curveSegments / 2));
}

/**
 * Sample an SVG elliptical arc (endpoint -> center parameterization, SVG
 * F.6.5/F.6.6 with radius correction). Returns the sampled points *after* the
 * start point, ending exactly on (x2,y2); returns null for a degenerate arc
 * (zero radii or coincident endpoints).
 */
function sampleArc(x1, y1, rxIn, ryIn, rotationDeg, largeArc, sweepFlag, x2, y2, curveSegments) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (!(rx > EPS) || !(ry > EPS)) return null;
  if (Math.abs(x2 - x1) <= EPS && Math.abs(y2 - y1) <= EPS) return null;

  const phi = (rotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const lambda = (x1p * x1p) / rx2 + (y1p * y1p) / ry2;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
    rx2 = rx * rx;
    ry2 = ry * ry;
  }

  const numerator = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const denominator = rx2 * y1p * y1p + ry2 * x1p * x1p;
  let coefficient = Math.sqrt(Math.max(0, numerator / denominator));
  if (largeArc === sweepFlag) coefficient = -coefficient;

  const cxp = (coefficient * (rx * y1p)) / ry;
  const cyp = (coefficient * (-ry * x1p)) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const startAngle = Math.atan2(uy, ux);
  let delta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (!sweepFlag && delta > 0) delta -= 2 * Math.PI;
  if (sweepFlag && delta < 0) delta += 2 * Math.PI;

  const steps = Math.max(2, Math.ceil((curveSegments * Math.abs(delta)) / (2 * Math.PI)));
  const points = [];
  for (let i = 1; i <= steps; i++) {
    const theta = startAngle + (delta * i) / steps;
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);
    points.push([
      cx + cosPhi * rx * cosTheta - sinPhi * ry * sinTheta,
      cy + sinPhi * rx * cosTheta + cosPhi * ry * sinTheta,
    ]);
  }
  // Force the final sample to the exact endpoint to avoid drift.
  points[points.length - 1] = [x2, y2];
  return points;
}

/** Append `steps` points along an ellipse arc (used for rounded rect corners). */
function appendArcPoints(out, cx, cy, rx, ry, a0, a1, steps, includeEnd = true) {
  const count = includeEnd ? steps : steps - 1;
  for (let i = 1; i <= count; i++) {
    const t = i / steps;
    const angle = a0 + (a1 - a0) * t;
    out.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
  }
}

/* ------------------------------------------------------------------ */
/* Path data                                                          */
/* ------------------------------------------------------------------ */

/**
 * Parse path data, calling `emitLine(a, b)` for every straight piece.
 * Curves are sampled into line segments. Handles absolute/relative commands,
 * implicit repeated coordinates, multiple subpaths and S/T reflection.
 */
function parsePathData(d, curveSegments, emitLine) {
  if (typeof d !== 'string' || d.trim() === '') return;
  PATH_CMD_RE.lastIndex = 0;

  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let hasStart = false;
  let prevCubicCtrl = null;
  let prevQuadCtrl = null;
  let prevCmd = '';
  const cubicSteps = bezierSteps(curveSegments);

  const lineTo = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (Math.hypot(x - cx, y - cy) > EPS) emitLine([cx, cy], [x, y]);
    cx = x;
    cy = y;
  };

  const resetControls = () => {
    prevCubicCtrl = null;
    prevQuadCtrl = null;
  };

  let match;
  while ((match = PATH_CMD_RE.exec(d)) !== null) {
    const cmd = match[1];
    const upper = cmd.toUpperCase();
    const relative = cmd !== upper;
    const args = parseNumbers(match[2]);
    if (!(upper in CMD_ARGS)) continue;

    if (upper === 'Z') {
      if (hasStart) lineTo(sx, sy);
      cx = sx;
      cy = sy;
      resetControls();
      prevCmd = 'Z';
      continue;
    }

    const size = CMD_ARGS[upper];
    const groups = chunk(args, size);
    if (groups.length === 0) continue;

    if (upper === 'M') {
      let first = true;
      for (const g of groups) {
        const x = relative ? cx + g[0] : g[0];
        const y = relative ? cy + g[1] : g[1];
        if (first) {
          cx = x;
          cy = y;
          sx = x;
          sy = y;
          hasStart = true;
          first = false;
          resetControls();
          prevCmd = 'M';
        } else {
          lineTo(x, y);
          prevCmd = 'L';
        }
      }
    } else if (upper === 'L') {
      for (const g of groups) {
        lineTo(relative ? cx + g[0] : g[0], relative ? cy + g[1] : g[1]);
      }
      resetControls();
      prevCmd = 'L';
    } else if (upper === 'H') {
      for (const g of groups) lineTo(relative ? cx + g[0] : g[0], cy);
      resetControls();
      prevCmd = 'H';
    } else if (upper === 'V') {
      for (const g of groups) lineTo(cx, relative ? cy + g[0] : g[0]);
      resetControls();
      prevCmd = 'V';
    } else if (upper === 'C') {
      for (const g of groups) {
        const p0 = [cx, cy];
        const p1 = [relative ? cx + g[0] : g[0], relative ? cy + g[1] : g[1]];
        const p2 = [relative ? cx + g[2] : g[2], relative ? cy + g[3] : g[3]];
        const p3 = [relative ? cx + g[4] : g[4], relative ? cy + g[5] : g[5]];
        for (let i = 1; i <= cubicSteps; i++) {
          const t = i / cubicSteps;
          lineTo(
            cubicAt(p0[0], p1[0], p2[0], p3[0], t),
            cubicAt(p0[1], p1[1], p2[1], p3[1], t),
          );
        }
        lineTo(p3[0], p3[1]);
        prevCubicCtrl = p2;
        prevQuadCtrl = null;
      }
      prevCmd = 'C';
    } else if (upper === 'S') {
      for (const g of groups) {
        const p0 = [cx, cy];
        const p1 =
          prevCubicCtrl && (prevCmd === 'C' || prevCmd === 'S')
            ? [2 * cx - prevCubicCtrl[0], 2 * cy - prevCubicCtrl[1]]
            : [cx, cy];
        const p2 = [relative ? cx + g[0] : g[0], relative ? cy + g[1] : g[1]];
        const p3 = [relative ? cx + g[2] : g[2], relative ? cy + g[3] : g[3]];
        for (let i = 1; i <= cubicSteps; i++) {
          const t = i / cubicSteps;
          lineTo(
            cubicAt(p0[0], p1[0], p2[0], p3[0], t),
            cubicAt(p0[1], p1[1], p2[1], p3[1], t),
          );
        }
        lineTo(p3[0], p3[1]);
        prevCubicCtrl = p2;
        prevQuadCtrl = null;
      }
      prevCmd = 'S';
    } else if (upper === 'Q') {
      for (const g of groups) {
        const p0 = [cx, cy];
        const p1 = [relative ? cx + g[0] : g[0], relative ? cy + g[1] : g[1]];
        const p2 = [relative ? cx + g[2] : g[2], relative ? cy + g[3] : g[3]];
        for (let i = 1; i <= cubicSteps; i++) {
          const t = i / cubicSteps;
          lineTo(
            quadraticAt(p0[0], p1[0], p2[0], t),
            quadraticAt(p0[1], p1[1], p2[1], t),
          );
        }
        lineTo(p2[0], p2[1]);
        prevQuadCtrl = p1;
        prevCubicCtrl = null;
      }
      prevCmd = 'Q';
    } else if (upper === 'T') {
      for (const g of groups) {
        const p0 = [cx, cy];
        const p1 =
          prevQuadCtrl && (prevCmd === 'Q' || prevCmd === 'T')
            ? [2 * cx - prevQuadCtrl[0], 2 * cy - prevQuadCtrl[1]]
            : [cx, cy];
        const p2 = [relative ? cx + g[0] : g[0], relative ? cy + g[1] : g[1]];
        for (let i = 1; i <= cubicSteps; i++) {
          const t = i / cubicSteps;
          lineTo(
            quadraticAt(p0[0], p1[0], p2[0], t),
            quadraticAt(p0[1], p1[1], p2[1], t),
          );
        }
        lineTo(p2[0], p2[1]);
        prevQuadCtrl = p1;
        prevCubicCtrl = null;
      }
      prevCmd = 'T';
    } else if (upper === 'A') {
      for (const g of groups) {
        const rx = g[0];
        const ry = g[1];
        const rotation = g[2];
        const largeArc = g[3] !== 0;
        const sweep = g[4] !== 0;
        const x = relative ? cx + g[5] : g[5];
        const y = relative ? cy + g[6] : g[6];
        const points = sampleArc(cx, cy, rx, ry, rotation, largeArc, sweep, x, y, curveSegments);
        if (points) {
          for (const p of points) lineTo(p[0], p[1]);
        } else {
          lineTo(x, y);
        }
        resetControls();
      }
      prevCmd = 'A';
    }
  }
}

/* ------------------------------------------------------------------ */
/* Shape helpers                                                      */
/* ------------------------------------------------------------------ */

function emitLineSegments(attrs, emit) {
  const x1 = coordOr(attrs.x1);
  const y1 = coordOr(attrs.y1);
  const x2 = coordOr(attrs.x2);
  const y2 = coordOr(attrs.y2);
  emit([x1, y1], [x2, y2]);
}

function emitPolySegments(attrs, close, emit) {
  const points = parsePoints(attrs.points);
  if (points.length < 2) return;
  for (let i = 0; i + 1 < points.length; i++) emit(points[i], points[i + 1]);
  if (close && points.length >= 3) emit(points[points.length - 1], points[0]);
}

function emitRectSegments(attrs, curveSegments, emit) {
  const x = coordOr(attrs.x);
  const y = coordOr(attrs.y);
  const w = parseCoord(attrs.width);
  const h = parseCoord(attrs.height);
  if (!(w > 0) || !(h > 0)) return;

  let rx = parseCoord(attrs.rx);
  let ry = parseCoord(attrs.ry);
  if (!Number.isFinite(rx) && !Number.isFinite(ry)) {
    rx = 0;
    ry = 0;
  } else if (!Number.isFinite(rx)) {
    rx = ry;
  } else if (!Number.isFinite(ry)) {
    ry = rx;
  }
  rx = Math.max(0, Math.min(rx, w / 2));
  ry = Math.max(0, Math.min(ry, h / 2));

  if (rx <= EPS || ry <= EPS) {
    const corners = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    for (let i = 0; i < 4; i++) emit(corners[i], corners[(i + 1) % 4]);
    return;
  }

  const steps = Math.max(2, Math.floor(curveSegments / 4));
  const pts = [];
  pts.push([x + rx, y]);
  pts.push([x + w - rx, y]);
  appendArcPoints(pts, x + w - rx, y + ry, rx, ry, -Math.PI / 2, 0, steps);
  pts.push([x + w, y + h - ry]);
  appendArcPoints(pts, x + w - rx, y + h - ry, rx, ry, 0, Math.PI / 2, steps);
  pts.push([x + rx, y + h]);
  appendArcPoints(pts, x + rx, y + h - ry, rx, ry, Math.PI / 2, Math.PI, steps);
  pts.push([x, y + ry]);
  appendArcPoints(pts, x + rx, y + ry, rx, ry, Math.PI, (3 * Math.PI) / 2, steps, false);

  for (let i = 0; i < pts.length; i++) emit(pts[i], pts[(i + 1) % pts.length]);
}

function emitEllipseSegments(name, attrs, curveSegments, emit) {
  const cx = coordOr(attrs.cx);
  const cy = coordOr(attrs.cy);
  let rx;
  let ry;
  if (name === 'circle') {
    const r = parseCoord(attrs.r);
    rx = r;
    ry = r;
  } else {
    rx = parseCoord(attrs.rx);
    ry = parseCoord(attrs.ry);
    if (!Number.isFinite(rx) && !Number.isFinite(ry)) return;
    if (!Number.isFinite(rx)) rx = ry;
    if (!Number.isFinite(ry)) ry = rx;
  }
  if (!(rx > 0) || !(ry > 0)) return;

  const steps = curveSegments;
  const points = [];
  for (let i = 0; i < steps; i++) {
    const angle = (2 * Math.PI * i) / steps;
    points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
  }
  for (let i = 0; i < steps; i++) emit(points[i], points[(i + 1) % steps]);
}

function emitPathSegments(attrs, curveSegments, emit) {
  parsePathData(attrs.d, curveSegments, emit);
}

/* ------------------------------------------------------------------ */
/* SVG document parsing                                               */
/* ------------------------------------------------------------------ */

/**
 * Parse an SVG document (or fragment) into straight segments (vector guides
 * for the 2D drawing view).
 *
 * @param {string} text
 * @param {{ curveSegments?: number }} [options]
 *   `curveSegments` controls curved-shape sampling (default 32, clamped 8..128).
 * @returns {{
 *   ok: boolean,
 *   error?: string,
 *   segments: Array<{a: import('./geom.js').Vec2, b: import('./geom.js').Vec2}>,
 *   stats: { shapes: number, ignored: number, curveSegments: number },
 * }}
 */
export function parseSvg(text, options = {}) {
  const curveSegments = normalizeCurveSegments(options && options.curveSegments);
  const segments = [];
  const stats = { shapes: 0, ignored: 0, curveSegments };
  const fail = (error) => ({ ok: false, error, segments: [], stats });

  if (typeof text !== 'string' || text.trim() === '') return fail('empty SVG input');

  const cleaned = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ');

  const emit = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b)) return;
    if (![a[0], a[1], b[0], b[1]].every(Number.isFinite)) return;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= EPS) return;
    segments.push({ a: [a[0], a[1]], b: [b[0], b[1]] });
  };

  const stack = [];
  let currentMatrix = IDENTITY2;
  let supportedTags = 0;

  const tagRe = /<\s*(\/?)\s*([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)\s*>/g;
  let match;
  while ((match = tagRe.exec(cleaned)) !== null) {
    const closing = match[1] === '/';
    const name = match[2].toLowerCase().split(':').pop();
    const attrText = match[3];
    const selfClosing = match[4] === '/';

    if (closing) {
      while (stack.length > 0) {
        const top = stack.pop();
        if (top.name === name) break;
      }
      currentMatrix = stack.length > 0 ? stack[stack.length - 1].matrix : IDENTITY2;
      continue;
    }

    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const skip = parent ? parent.skip : false;
    const attrs = parseAttributes(attrText);
    const localMatrix = attrs.transform ? parseTransform(attrs.transform) : IDENTITY2;
    const matrix = multiply2(currentMatrix, localMatrix);

    if (SKIP_CONTAINERS.has(name)) {
      if (!selfClosing) stack.push({ name, matrix, skip: true });
      continue;
    }

    if (GROUP_TAGS.has(name)) {
      if (!selfClosing) {
        stack.push({ name, matrix, skip });
        currentMatrix = matrix;
      }
      continue;
    }

    if (GEOMETRY_TAGS.has(name)) {
      supportedTags += 1;
      if (skip) {
        stats.ignored += 1;
        continue;
      }
      const emitLocal = (a, b) =>
        emit(apply2(matrix, a[0], a[1]), apply2(matrix, b[0], b[1]));
      const before = segments.length;
      if (name === 'line') emitLineSegments(attrs, emitLocal);
      else if (name === 'polyline') emitPolySegments(attrs, false, emitLocal);
      else if (name === 'polygon') emitPolySegments(attrs, true, emitLocal);
      else if (name === 'rect') emitRectSegments(attrs, curveSegments, emitLocal);
      else if (name === 'circle' || name === 'ellipse') {
        emitEllipseSegments(name, attrs, curveSegments, emitLocal);
      } else if (name === 'path') emitPathSegments(attrs, curveSegments, emitLocal);

      if (segments.length > before) stats.shapes += 1;
      else stats.ignored += 1;
      continue;
    }

    // Unknown elements: keep the container stack balanced.
    if (!selfClosing) stack.push({ name, matrix: currentMatrix, skip });
  }

  if (supportedTags === 0) return fail('no supported SVG shapes found');
  if (segments.length === 0) return fail('no straight line segments found');
  return { ok: true, segments, stats };
}

/* ------------------------------------------------------------------ */
/* Splitting / merging                                                */
/* ------------------------------------------------------------------ */

/**
 * For collinear overlapping segments, add the parameters at which one
 * segment's endpoints fall inside the other. Collinear touching endpoints
 * (t=0 or 1) need no cut because the shared vertex merge handles them.
 */
function addCollinearCuts(segA, segB, cutsA, cutsB, eps) {
  const r = sub(segA.b, segA.a);
  const s = sub(segB.b, segB.a);
  const rlen = len(r);
  const slen = len(s);
  if (rlen <= eps || slen <= eps) return;

  const rxs = cross(r, s);
  if (Math.abs(rxs) > eps * rlen * slen) return;
  // Distance from B.a to the infinite line A.
  if (Math.abs(cross(r, sub(segB.a, segA.a))) > eps * rlen) return;

  const r2 = dot(r, r);
  const s2 = dot(s, s);
  const tA = eps / rlen;
  const tB = eps / slen;

  const b1 = dot(sub(segB.a, segA.a), r) / r2;
  const b2 = dot(sub(segB.b, segA.a), r) / r2;
  for (const t of [b1, b2]) {
    if (t > tA && t < 1 - tA) cutsA.push(t);
  }
  const a1 = dot(sub(segA.a, segB.a), s) / s2;
  const a2 = dot(sub(segA.b, segB.a), s) / s2;
  for (const u of [a1, a2]) {
    if (u > tB && u < 1 - tB) cutsB.push(u);
  }
}

/**
 * Cut every segment at mutual intersections / T-junctions, merge vertices
 * closer than `eps`, drop zero-length and duplicate segments.
 *
 * @param {Array<{a: import('./geom.js').Vec2, b: import('./geom.js').Vec2}>} segments
 * @param {{eps?: number}} [opts]
 * @returns {{
 *   vertices: Record<string, {id: string, pos: import('./geom.js').Vec2}>,
 *   lineSegs: Record<string, {id: string, a: string, b: string}>,
 *   nextIds: {vertex: number, seg: number},
 * }}
 */
export function splitAndMerge(segments, opts = {}) {
  const eps = Number.isFinite(opts.eps) && opts.eps > 0 ? opts.eps : EPS;
  const segs = [];
  for (const input of Array.isArray(segments) ? segments : []) {
    if (!input || !Array.isArray(input.a) || !Array.isArray(input.b)) continue;
    const a = [Number(input.a[0]), Number(input.a[1])];
    const b = [Number(input.b[0]), Number(input.b[1])];
    if (!Number.isFinite(a[0]) || !Number.isFinite(a[1])) continue;
    if (!Number.isFinite(b[0]) || !Number.isFinite(b[1])) continue;
    if (dist(a, b) <= eps) continue;
    segs.push({ a, b });
  }

  const count = segs.length;
  const cuts = segs.map(() => [0, 1]);

  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const hit = segSegIntersection(segs[i].a, segs[i].b, segs[j].a, segs[j].b, eps);
      if (hit) {
        cuts[i].push(hit.t);
        cuts[j].push(hit.u);
        continue;
      }
      addCollinearCuts(segs[i], segs[j], cuts[i], cuts[j], eps);
    }
  }

  // Sorted, de-duplicated split parameters per segment.
  const params = segs.map((seg, i) => {
    const length = dist(seg.a, seg.b);
    const tol = eps / length;
    const list = cuts[i].slice().sort((x, y) => x - y);
    const out = [];
    for (const t of list) {
      const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
      if (out.length === 0) {
        out.push(clamped);
      } else if (clamped - out[out.length - 1] > tol) {
        out.push(clamped);
      }
    }
    if (out[out.length - 1] < 1) out.push(1);
    return out;
  });

  // Spatial hash vertex merge (cell size = eps, check 3x3 neighbourhood).
  const positions = [];
  const grid = new Map();
  const inv = 1 / eps;
  const cellKey = (ix, iy) => `${ix},${iy}`;
  const findOrAdd = (x, y) => {
    const ix = Math.floor(x * inv);
    const iy = Math.floor(y * inv);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(cellKey(ix + dx, iy + dy));
        if (!bucket) continue;
        for (const idx of bucket) {
          const p = positions[idx];
          if (Math.hypot(p[0] - x, p[1] - y) <= eps) return idx;
        }
      }
    }
    const idx = positions.length;
    positions.push([x, y]);
    const key = cellKey(ix, iy);
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(idx);
    return idx;
  };

  const edgeKeys = new Set();
  const edges = [];
  for (let i = 0; i < count; i++) {
    const { a, b } = segs[i];
    const ts = params[i];
    let prev = -1;
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      const idx = findOrAdd(x, y);
      if (k > 0 && prev !== idx) {
        const lo = Math.min(prev, idx);
        const hi = Math.max(prev, idx);
        const key = `${lo}:${hi}`;
        if (!edgeKeys.has(key)) {
          edgeKeys.add(key);
          edges.push([prev, idx]);
        }
      }
      prev = idx;
    }
  }

  const vertices = {};
  for (let i = 0; i < positions.length; i++) {
    const id = `v${i + 1}`;
    vertices[id] = { id, pos: positions[i] };
  }
  const lineSegs = {};
  for (let i = 0; i < edges.length; i++) {
    const id = `s${i + 1}`;
    lineSegs[id] = { id, a: `v${edges[i][0] + 1}`, b: `v${edges[i][1] + 1}` };
  }

  return {
    vertices,
    lineSegs,
    nextIds: { vertex: positions.length + 1, seg: edges.length + 1 },
  };
}
