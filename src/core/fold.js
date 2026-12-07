/**
 * Fold transform solver.
 *
 * For every part the world matrix is
 *
 *   final = parentFinal * baseMatrix * R(hingeAxis, foldAngle)
 *
 * where the hinge axis is the hinge segment's two vertex positions (local
 * space; `baseMatrix` is identity today but is still multiplied in).
 *
 * Sign convention (§3.6): after orienting the hinge direction so that
 * `cross(d, centroid - a) <= 0`, a positive foldStep rotates the part toward
 * -Z (toward B / the parent's thickness side); a negative foldStep folds it
 * toward +Z (toward A / the front side).
 *
 * Thickness axis switching ("avoidance"): when `globalThickness > 0`, the part
 * has a direct parent and the fold angle is strictly beyond +90°
 * (clampFoldStep * 4 > globalStep, i.e. from +91° up to the +180° clamp),
 * the child no longer rotates about the base hinge line but about its own
 * B-face secondary axis (the base hinge line translated to local z = -t).
 * The switch is expressed as a local pre/post translation around the base
 * rotation:
 *
 *   local = baseMatrix * T(0,0,-t) * R(hingeAxisBase, foldAngle) * T(0,0,+t)
 *
 * with t = globalThickness. At +180° this leaves the child's base face
 * 2 * t away from the parent's base face instead of letting the two thickness
 * bodies interpenetrate. Folds at exactly +90°, shallower folds, negative
 * negative folds beyond -90° switch symmetrically to the A-face secondary axis
 * (local z=+t). Shallow folds, parentless parts and zero thickness keep the
 * plain base-axis rotation. Children inherit the already-switched matrix.
 *
 * Hierarchy cycles / missing hinges are reported in `errors`; nothing throws.
 */

import {
  EPS,
  centroid,
  cross,
  dist,
  matrixFromAxisAngle,
  matrixFromArray,
  matrixFromTranslation,
  matrixIdentity,
  matrixMultiply,
  normalize,
  sub,
} from './geom.js';
import { clampFoldStep, foldAngle, normalizeFreeMatrix, normalizeGlobalStep } from './model.js';

/**
 * Base-face separation factor (in units of globalThickness) after a full
 * +180° axis switch.
 *
 * The switch now happens around the child's own B-face secondary axis
 * (local z = -t), so a full flip leaves the child's base face 2 x
 * globalThickness away from the parent's base face. This constant is kept as
 * the shared display value (UI badges / indicators); `computeMatrices` no
 * longer applies it as a post-translation.
 */
export const AVOIDANCE_OFFSET_FACTOR = 2;

/** Vertex-average centroid of a part's outer ring. */
function partCentroid(part) {
  const rings = part && Array.isArray(part.rings) ? part.rings : [];
  const outer = Array.isArray(rings[0]) ? rings[0] : [];
  if (outer.length === 0) return [0, 0];
  // Ignore an explicit closing vertex so the average is not biased.
  if (outer.length > 2 && dist(outer[0], outer[outer.length - 1]) <= EPS) {
    return centroid(outer.slice(0, -1));
  }
  return centroid(outer);
}

/** Rotation about the line through `a` with in-plane direction `dir`. */
function rotationAboutLine(a, dir, angle) {
  const rot = matrixFromAxisAngle(dir, angle);
  const toOrigin = matrixFromTranslation(-a[0], -a[1], 0);
  const back = matrixFromTranslation(a[0], a[1], 0);
  return matrixMultiply(back, matrixMultiply(rot, toOrigin));
}

/** Children lookup derived from `parentId` (the single source of truth). */
function childrenMap(parts) {
  const map = new Map();
  for (const id of Object.keys(parts)) {
    const parentId = parts[id] && parts[id].parentId;
    if (typeof parentId === 'string' && parentId !== id && parts[parentId]) {
      const list = map.get(parentId);
      if (list) list.push(id);
      else map.set(parentId, [id]);
    }
  }
  return map;
}

/**
 * Whether thickness avoidance applies to one part.
 *
 * Condition (development doc §3.7, re-based on the ±180° fold range):
 *   globalThickness > 0
 *   && the part has a direct (existing) parent
 *   && the fold angle is strictly beyond +90° (axis switch starts at +91°),
 *      i.e. clampFoldStep(part.foldStep) * 4 > globalStep
 *      (equivalently step > ceil(globalStep / 4); the range continues up to
 *      the +180° clamp).
 *
 * Exactly +90°, shallower folds, negative folds, parentless parts and zero
 * thickness never switch. A switched part rotates about its own B-face
 * secondary axis (see computeMatrices). This helper is the single source of
 * truth used by computeMatrices and by the UI (avoidance badge).
 *
 * @param {Record<string, object>} parts
 * @param {object} part
 * @param {number} globalThickness
 * @param {number} globalStep
 * @returns {boolean}
 */
export function isAvoidanceActive(parts, part, globalThickness, globalStep) {
  if (!part || typeof part !== 'object') return false;
  const t = Number(globalThickness);
  if (!Number.isFinite(t) || t <= 0) return false;
  const parentId = part.parentId;
  if (typeof parentId !== 'string' || !parentId) return false;
  if (!parts || typeof parts !== 'object' || !parts[parentId]) return false;
  const gs = normalizeGlobalStep(globalStep);
  const step = clampFoldStep(part.foldStep, gs);
  // 超过 ±90° 后需要向外平移 1×厚度（厚度避让）。
  return Math.abs(step) * 4 > gs;
}

/**
 * 当前折叠角对应的副轴偏移量（0 到 thickness）。
 * ±90° 为 0，±180° 为 thickness。
 */
export function avoidanceAxisOffset(part, globalThickness, globalStep) {
  const t = Math.max(0, Number(globalThickness) || 0);
  if (!part || typeof part !== 'object' || t <= 0) return 0;
  if (typeof part.parentId !== 'string' || !part.parentId) return 0;
  const gs = normalizeGlobalStep(globalStep);
  const step = clampFoldStep(part.foldStep, gs);
  return Math.abs(step) * 4 > gs ? t : 0;
}

/**
 * Compute world matrices for all parts.
 *
 * @param {object} state
 * @param {number} globalThickness
 * @returns {{
 *   matrices: Record<string, number[]>,
 *   avoided: Record<string, boolean>,
 *   errors: string[],
 * }}
 */
export function computeMatrices(state, globalThickness) {
  const safeState = state && typeof state === 'object' ? state : {};
  const parts = safeState.parts && typeof safeState.parts === 'object' ? safeState.parts : {};
  const vertices = safeState.vertices && typeof safeState.vertices === 'object' ? safeState.vertices : {};
  const lineSegs = safeState.lineSegs && typeof safeState.lineSegs === 'object' ? safeState.lineSegs : {};
  const globalStep = normalizeGlobalStep(safeState.globalStep);
  const thickness = Number.isFinite(globalThickness) ? Math.max(0, globalThickness) : 0;

  const matrices = {};
  const avoided = {};
  const errors = [];
  const children = childrenMap(parts);
  const visited = new Set();

  const stepOf = (part) => clampFoldStep(part ? part.foldStep : 0, globalStep);

  /**
   * Local (pre-parent) matrix for one part.
   * Returns `{ matrix, switched }`; `switched` is true when the part rotates
   * about its B-face secondary axis (thickness axis switch), in which case the
   * matrix is `base * T(0,0,-t) * R(base hinge) * T(0,0,+t)`.
   */
  const buildLocalMatrix = (part, id) => {
    const base = matrixFromArray(part.baseMatrix);
    const step = stepOf(part);
    const angle = foldAngle(step, globalStep);
    const hingeId = typeof part.hingeEdgeId === 'string' ? part.hingeEdgeId : null;
    if (!hingeId) return { matrix: base, switched: false };

    const seg = lineSegs[hingeId];
    if (!seg) {
      errors.push(`hinge segment "${hingeId}" not found for part "${id}"`);
      return { matrix: base, switched: false };
    }
    const va = vertices[seg.a];
    const vb = vertices[seg.b];
    if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) {
      errors.push(`hinge segment "${hingeId}" has missing vertices for part "${id}"`);
      return { matrix: base, switched: false };
    }
    const a = [va.pos[0], va.pos[1]];
    const b = [vb.pos[0], vb.pos[1]];
    if (dist(a, b) <= EPS) {
      errors.push(`hinge segment "${hingeId}" is degenerate for part "${id}"`);
      return { matrix: base, switched: false };
    }

    // Orient the hinge so that the part's centroid sits on the "negative"
    // side; then a positive angle folds the part toward -Z.
    let dir = normalize(sub(b, a));
    const moment = sub(partCentroid(part), a);
    if (cross(dir, moment) > 0) dir = [-dir[0], -dir[1]];

    const rot = rotationAboutLine(a, dir, angle);
    const deg = (angle * 180) / Math.PI;
    const adeg = Math.abs(deg);
    const hasParent = !!(part.parentId && parts[part.parentId]);
    const canPair = thickness > 0 && hasParent;
    let local = rot;
    if (canPair) {
      if (step > 0) {
        // 顺时针：A-A → B-A → B-B
        if (adeg > 170) {
          local = matrixMultiply(
            matrixFromTranslation(0, 0, -thickness),
            matrixMultiply(rot, matrixFromTranslation(0, 0, thickness)),
          );
        } else if (adeg > 90) {
          local = matrixMultiply(matrixFromTranslation(0, 0, -thickness), rot);
        }
      } else if (step < 0) {
        // 逆时针：B-B → A-B → A-A
        if (adeg > 170) {
          local = rot;
        } else if (adeg > 90) {
          local = matrixMultiply(rot, matrixFromTranslation(0, 0, thickness));
        } else {
          local = matrixMultiply(
            matrixFromTranslation(0, 0, -thickness),
            matrixMultiply(rot, matrixFromTranslation(0, 0, thickness)),
          );
        }
      }
    }
    const switched = canPair && adeg > 90;
    return { matrix: matrixMultiply(base, local), switched };

  };

  const walk = (id, parentMatrix, stack) => {
    if (visited.has(id)) return;
    visited.add(id);
    const part = parts[id];
    const local = buildLocalMatrix(part, id);
    if (local.switched) avoided[id] = true;
    let matrix = matrixMultiply(parentMatrix, local.matrix);
    // 自由零件的 3D 世界变换：只在 3D 矩阵层前置，2D 渲染仍只读 baseMatrix。
    // 放在父链之后，子孙通过父矩阵继承。
    const free = normalizeFreeMatrix(part && part.freeMatrix);
    const freeAllowed = !!part && !part.parentId; // 根零件（含指定铰链）允许 3D 自由变换
    if (free && freeAllowed) matrix = matrixMultiply(matrixFromArray(free), matrix);
    matrices[id] = matrix;

    stack.push(id);
    for (const childId of children.get(id) || []) {
      if (stack.includes(childId)) {
        errors.push(`hierarchy cycle detected: ${[...stack, childId].join(' -> ')}`);
        continue;
      }
      walk(childId, matrix, stack);
    }
    stack.pop();
  };

  // Roots: no parent, or a dangling parent reference (reported as an error).
  for (const id of Object.keys(parts)) {
    const part = parts[id] || {};
    const parentId = part.parentId;
    if (typeof parentId === 'string' && parentId !== id && parts[parentId]) continue;
    if (typeof parentId === 'string' && parentId === id) {
      errors.push(`part "${id}" is its own parent`);
    } else if (typeof parentId === 'string' && parentId && !parts[parentId]) {
      errors.push(`part "${id}" references missing parent "${parentId}"`);
    }
    walk(id, matrixIdentity(), []);
  }

  // Anything left unvisited sits on a parent cycle. Give it a usable matrix.
  for (const id of Object.keys(parts)) {
    if (matrices[id]) continue;
    errors.push(`hierarchy cycle involves part "${id}"`);
    const local = buildLocalMatrix(parts[id] || {}, id);
    if (local.switched) avoided[id] = true;
    const matrix = matrixMultiply(matrixIdentity(), local.matrix);
    matrices[id] = matrix;
    visited.add(id);
    for (const childId of children.get(id) || []) {
      if (!matrices[childId] && !visited.has(childId)) {
        walk(childId, matrix, [id]);
      }
    }
  }

  return { matrices, avoided, errors };
}

/** All descendant part ids of `partId` (breadth-first, excludes itself). */
export function descendants(parts, partId) {
  const out = [];
  if (!parts || typeof parts !== 'object' || typeof partId !== 'string') return out;
  const children = childrenMap(parts);
  const seen = new Set([partId]);
  const queue = [partId];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const childId of children.get(current) || []) {
      if (seen.has(childId)) continue;
      seen.add(childId);
      out.push(childId);
      queue.push(childId);
    }
  }
  return out;
}

/**
 * True when binding `childId` under `parentId` would create a cycle
 * (self-binding, or `childId` is an ancestor of `parentId`).
 */
export function wouldCycle(parts, parentId, childId) {
  if (!parts || typeof parts !== 'object') return false;
  if (typeof parentId !== 'string' || typeof childId !== 'string') return false;
  if (!parts[parentId] || !parts[childId]) return false;
  if (parentId === childId) return true;

  const seen = new Set([parentId]);
  let cur = parts[parentId] ? parts[parentId].parentId : null;
  while (typeof cur === 'string' && cur) {
    if (cur === childId) return true;
    if (seen.has(cur)) return false;
    seen.add(cur);
    cur = parts[cur] ? parts[cur].parentId : null;
  }
  return false;
}
