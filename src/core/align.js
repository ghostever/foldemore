/**
 * Face alignment solver.
 *
 * A selected face is identified by `{ partId, face: 'a' | 'b' }`. Face A is
 * the front/base cap at local z=0 with outward normal +Z; face B is the back
 * cap at local z=-thickness with outward normal -Z. The face center is the
 * outer-ring centroid on that cap.
 *
 * All operations transform the root `freeMatrix` of the selected part's
 * assembly tree. Fold steps, hierarchy and relative poses are untouched.
 */

import { computeMatrices } from './fold.js';
import {
  centroid,
  clamp,
  matrixFromTranslation,
  matrixIdentity,
  matrixMultiply,
  matrixTransformDir,
  matrixTransformPoint,
} from './geom.js';
import { normalizeFreeMatrix, normalizeWorldOffset } from './model.js';

const EPS = 1e-9;

function unit3(v) {
  const x = Number(v && v[0]);
  const y = Number(v && v[1]);
  const z = Number(v && v[2]);
  const len = Math.hypot(x, y, z);
  if (!Number.isFinite(len) || len <= EPS) return null;
  return [x / len, y / len, z / len];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function neg3(v) {
  return [-v[0], -v[1], -v[2]];
}

/** Full 3D rotation matrix about an arbitrary unit axis (column-major). */
function matrixFromAxisAngle3D(axis, angle) {
  const k = unit3(axis);
  if (!k) return matrixIdentity();
  const x = k[0];
  const y = k[1];
  const z = k[2];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ic = 1 - c;
  return [
    x * x * ic + c, y * x * ic + z * s, z * x * ic - y * s, 0,
    x * y * ic - z * s, y * y * ic + c, z * y * ic + x * s, 0,
    x * z * ic + y * s, y * z * ic - x * s, z * z * ic + c, 0,
    0, 0, 0, 1,
  ];
}

function rootIdOf(parts, partId) {
  let id = partId;
  const seen = new Set();
  while (id && parts[id] && !seen.has(id)) {
    seen.add(id);
    const parent = parts[id].parentId;
    if (typeof parent !== 'string' || !parent || !parts[parent]) return id;
    id = parent;
  }
  return id;
}

/** 把项目级世界偏移加到 raw 矩阵上（与 scene.applyWorldOffset 一致）。 */
function withWorldOffset(matrices, state) {
  const offset = normalizeWorldOffset(state && state.worldOffset);
  if (offset[0] === 0 && offset[1] === 0 && offset[2] === 0) return matrices;
  const t = matrixFromTranslation(offset[0], offset[1], offset[2]);
  for (const id of Object.keys(matrices || {})) {
    const raw = matrices[id];
    if (!Array.isArray(raw) || raw.length !== 16) continue;
    matrices[id] = matrixMultiply(t, raw);
  }
  return matrices;
}

/** 世界变换 → 模型变换：T(-offset) × W × T(offset)。 */
function modelTransformFromWorld(worldTransform, state) {
  const offset = normalizeWorldOffset(state && state.worldOffset);
  if (offset[0] === 0 && offset[1] === 0 && offset[2] === 0) return worldTransform;
  const t = matrixFromTranslation(offset[0], offset[1], offset[2]);
  const inv = matrixFromTranslation(-offset[0], -offset[1], -offset[2]);
  return matrixMultiply(inv, matrixMultiply(worldTransform, t));
}

/** Shortest rotation from `from` to `to`; handles opposite normals. */
function shortestRotation(from, to) {
  const cos = clamp(dot3(from, to), -1, 1);
  const angle = Math.acos(cos);
  let axis = cross3(from, to);
  if (length3(axis) <= EPS) {
    if (cos > 0) return { angle: 0, rotation: matrixIdentity() };
    const helper = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    axis = unit3(cross3(from, helper));
    return { angle: Math.PI, rotation: matrixFromAxisAngle3D(axis, Math.PI) };
  }
  axis = unit3(axis);
  return { angle, rotation: matrixFromAxisAngle3D(axis, angle) };
}

/**
 * World-space face description for one part.
 * @returns {{
 *   ok: true,
 *   partId: string,
 *   face: 'a'|'b',
 *   rootId: string,
 *   matrix: number[],
 *   normal: number[],
 *   center: number[],
 * } | { ok: false, error: string }}
 */
export function faceWorldInfo(state, partId, face = 'a') {
  const parts = state && state.parts;
  if (!parts || typeof parts !== 'object') return { ok: false, error: 'no-parts' };
  const part = parts[partId];
  if (!part) return { ok: false, error: 'no-part' };
  const thickness = Math.max(0, Number(state.globalThickness) || 0);
  let matrices;
  try {
    matrices = computeMatrices(state, thickness).matrices || {};
    withWorldOffset(matrices, state);
  } catch {
    return { ok: false, error: 'matrix-error' };
  }
  const matrix = matrices[partId];
  if (!Array.isArray(matrix) || matrix.length !== 16) return { ok: false, error: 'matrix-error' };

  let faceKey = 'a';
  let localNormal = [0, 0, 1];
  let centerLocal = null;
  if (typeof face === 'string' && face.startsWith('s:')) {
    const match = /^s:(\d+):(\d+)$/.exec(face);
    if (!match) return { ok: false, error: 'bad-face' };
    const ringIndex = Number(match[1]);
    const edgeIndex = Number(match[2]);
    const ring = Array.isArray(part.rings) ? part.rings[ringIndex] : null;
    if (!Array.isArray(ring) || ring.length < 3 || !(thickness > 0)) {
      return { ok: false, error: 'bad-side-face' };
    }
    const a = ring[edgeIndex % ring.length];
    const b = ring[(edgeIndex + 1) % ring.length];
    if (!Array.isArray(a) || !Array.isArray(b)) return { ok: false, error: 'bad-side-face' };
    const dx = Number(b[0]) - Number(a[0]);
    const dy = Number(b[1]) - Number(a[1]);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) <= EPS) {
      return { ok: false, error: 'bad-side-face' };
    }
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      area += Number(p[0]) * Number(q[1]) - Number(q[0]) * Number(p[1]);
    }
    // 外环 CCW、孔洞 CW；沿边的右侧是实体外侧。
    const nx = area >= -EPS ? dy : -dy;
    const ny = area >= -EPS ? -dx : dx;
    const len = Math.hypot(nx, ny);
    localNormal = [nx / len, ny / len, 0];
    centerLocal = [
      (Number(a[0]) + Number(b[0])) / 2,
      (Number(a[1]) + Number(b[1])) / 2,
      -thickness / 2,
    ];
    faceKey = `s:${ringIndex}:${edgeIndex}`;
  } else {
    const which = face === 'b' ? 'b' : 'a';
    localNormal = [0, 0, which === 'b' ? -1 : 1];
    const outer = Array.isArray(part.rings) && Array.isArray(part.rings[0]) ? part.rings[0] : [];
    const center2 = centroid(outer);
    centerLocal = [center2[0], center2[1], which === 'b' ? -thickness : 0];
    faceKey = which;
  }

  const normal = unit3(matrixTransformDir(matrix, localNormal));
  if (!normal) return { ok: false, error: 'matrix-error' };
  const center = matrixTransformPoint(matrix, centerLocal);

  return {
    ok: true,
    partId,
    face: faceKey,
    rootId: rootIdOf(parts, partId),
    matrix,
    normal,
    center,
  };

}

/**
 * Rotate the selected face normal to a world direction around its centre.
 * The face centre does not move. Used by the ±X/±Y/±Z shortcuts.
 */
export function computePartAlignment(state, partId, face = 'a', direction = [0, 0, -1]) {
  const info = faceWorldInfo(state, partId, face);
  if (!info.ok) return info;
  const target = unit3(direction);
  if (!target) return { ok: false, error: 'bad-direction' };
  const { angle, rotation } = shortestRotation(info.normal, target);
  const center = info.center;
  const worldRotation = matrixMultiply(
    matrixFromTranslation(center[0], center[1], center[2]),
    matrixMultiply(rotation, matrixFromTranslation(-center[0], -center[1], -center[2])),
  );
  const root = state.parts[info.rootId];
  const rootFree = normalizeFreeMatrix(root && root.freeMatrix) || matrixIdentity();
  const freeMatrix = matrixMultiply(modelTransformFromWorld(worldRotation, state), rootFree);
  return {
    ok: true,
    rootId: info.rootId,
    freeMatrix,
    normal: info.normal,
    target,
    angle,
    face: info.face,
    center,
    worldTransform: worldRotation,
  };
}

/**
 * Face-to-face alignment: move the FIRST face's assembly tree.
 *
 * options.center (default true):
 *   - true:  the first face centre moves to the second face centre;
 *   - false: the first face centre is projected onto the second face plane
 *            (coplanar, preserving its in-plane offset; no lateral snap).
 * options.normal (default 'opposite'):
 *   - 'opposite': first face normal becomes the opposite of the second (mate);
 *   - 'same':     first face normal becomes the same direction as the second.
 * The second assembly tree always stays fixed.
 */
export function computeFaceMating(state, first, second, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const coincideCenters = opts.center !== false;
  const normalMode = opts.normal === 'same' ? 'same' : 'opposite';
  const a = faceWorldInfo(state, first && first.partId, first && first.face);
  if (!a.ok) return a;
  const b = faceWorldInfo(state, second && second.partId, second && second.face);
  if (!b.ok) return b;
  if (a.rootId === b.rootId) return { ok: false, error: 'same-group' };
  const targetNormal = normalMode === 'same' ? b.normal : neg3(b.normal);
  const { angle, rotation } = shortestRotation(a.normal, targetNormal);
  const from = a.center;
  const to = b.center;
  // 开启面心重合：旋转后平移到目标面心。
  // 关闭：绕基准面心旋转后，只沿目标面法线移动到目标平面（共面，保留横向偏移）。
  const planeDistance = dot3(
    [from[0] - to[0], from[1] - to[1], from[2] - to[2]],
    b.normal,
  );
  const projectedCenter = coincideCenters
    ? to
    : [
        from[0] - planeDistance * b.normal[0],
        from[1] - planeDistance * b.normal[1],
        from[2] - planeDistance * b.normal[2],
      ];
  const anchor = projectedCenter;
  const worldTransform = matrixMultiply(
    matrixFromTranslation(anchor[0], anchor[1], anchor[2]),
    matrixMultiply(rotation, matrixFromTranslation(-from[0], -from[1], -from[2])),
  );
  const root = state.parts[a.rootId];
  const rootFree = normalizeFreeMatrix(root && root.freeMatrix) || matrixIdentity();
  const freeMatrix = matrixMultiply(modelTransformFromWorld(worldTransform, state), rootFree);
  return {
    ok: true,
    rootId: a.rootId,
    fixedRootId: b.rootId,
    freeMatrix,
    targetNormal,
    angle,
    firstCenter: from,
    secondCenter: to,
    projectedCenter,
    center: coincideCenters,
    normal: normalMode,
    firstFace: a.face,
    secondFace: b.face,
    worldTransform,
  };
}

/**
 * Align the selected face to the ground: normal -Z and face plane z=0.
 * The face centre's x/y stay unchanged; the first assembly tree is moved.
 */
export function computeFaceToGround(state, partId, face = 'a') {
  const info = faceWorldInfo(state, partId, face);
  if (!info.ok) return info;
  const target = [0, 0, -1];
  const { angle, rotation } = shortestRotation(info.normal, target);
  const center = info.center;
  const rotateAboutCenter = matrixMultiply(
    matrixFromTranslation(center[0], center[1], center[2]),
    matrixMultiply(rotation, matrixFromTranslation(-center[0], -center[1], -center[2])),
  );
  const drop = matrixFromTranslation(0, 0, -center[2]);
  const worldTransform = matrixMultiply(drop, rotateAboutCenter);
  const root = state.parts[info.rootId];
  const rootFree = normalizeFreeMatrix(root && root.freeMatrix) || matrixIdentity();
  const freeMatrix = matrixMultiply(modelTransformFromWorld(worldTransform, state), rootFree);
  return {
    ok: true,
    rootId: info.rootId,
    freeMatrix,
    normal: info.normal,
    target,
    angle,
    face: info.face,
    center: [center[0], center[1], 0],
    worldTransform,
  };
}

/**
 * Apply one world-space rigid transform to several assembly roots. Each root
 * keeps its internal folds/hierarchy; the roots keep their relative poses.
 * @returns {{ok:true, freeMatrices: Record<string, number[]>} | {ok:false,error:string}}
 */
export function applyWorldTransformToRoots(state, rootIds, worldTransform) {
  const parts = state && state.parts;
  if (!parts || typeof parts !== 'object') return { ok: false, error: 'no-parts' };
  if (!Array.isArray(worldTransform) || worldTransform.length !== 16) {
    return { ok: false, error: 'bad-transform' };
  }
  const ids = [];
  for (const id of Array.isArray(rootIds) ? rootIds : []) {
    if (typeof id === 'string' && parts[id] && !ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) return { ok: false, error: 'no-roots' };
  const freeMatrices = {};
  for (const id of ids) {
    const part = parts[id];
    if (part.parentId) return { ok: false, error: 'not-root' };
    const rootFree = normalizeFreeMatrix(part.freeMatrix) || matrixIdentity();
    freeMatrices[id] = matrixMultiply(modelTransformFromWorld(worldTransform, state), rootFree);
  }
  return { ok: true, freeMatrices };
}
