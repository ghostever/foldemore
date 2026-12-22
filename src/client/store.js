/**
 * 应用状态仓库（折的猫）
 *
 * - State 为可 JSON 序列化的纯数据快照，UI 只读；所有修改经 actions 走这里。
 * - 订阅者只收到 `get()` 返回的稳定快照引用（未变化时同一个引用）。
 * - 拓扑/参数类修改会防抖写入 localStorage（键见 STORAGE_KEY）。
 * - 瞬态字段（hover / status / drawPreview / bindParentId 等）不持久化。
 */
import {
  createState,
  serializeState,
  deserializeState,
  normalizeGlobalStep,
  foldStepLimit,
  clampFoldStep,
  foldAngle,
  normalizeHexColor,
  DEFAULT_COLORS,
  normalizeSvgCurveSegments,
  normalizeReferenceMeta,
  normalizeReferenceTransform,
  normalizePartOpacity,
  normalizeFoldStepIncrement,
  normalizeRotationSnapStep,
  normalizeFreeMatrix,
  normalizeWorldOffset,
  isFreePart,
  isRootPart,
  normalizeReferenceOpacity,
  normalizeReferenceTraceEnabled,
  normalizeReferenceTraceOpacity,
  normalizeReferenceScale,
  normalizeReferenceRotation,
  normalizeSnapshotDuration,
  normalizeSnapshotCamera,
  normalizeWorkspace,
  normalizePoseMap,
  IDENTITY_REFERENCE_TRANSFORM,
  STORAGE_VERSION,
  DEFAULT_UI_COLORS,
  isPartVisibleInTree,
  normalizeCalibrationScale,
  normalizeGridSnap,
  normalizeGridStep,
} from '../core/model.js';
import { parseSvg, splitAndMerge } from '../core/svg.js';
import { normalizeGuideGraph } from '../core/guide-clean.js';
import { buildDraftAutoLoops, uniqueRings } from './auto-loops.js';
import { evenOddRings, closeRing } from '../core/topology.js';
import { buildDraftInfo, trimCommittedDraft } from './draft.js';
import { avoidanceAxisOffset, descendants, isAvoidanceActive } from '../core/fold.js';
import {
  TIMELINE_KEY_TIME_EPS,
  collectSubtreeIds,
  decomposeFreeMatrix,
  migrateSnapshotsToTimeline,
  normalizeTimeline,
  normalizeTimelineCamera,
  sampleTimeline,
  composeFreeMatrix,
} from '../core/timeline.js';
import { normalizeStepAnimation } from '../core/steps.js';
import { canBind, attachChild, detachChild } from '../core/hierarchy.js';
import { inferAssemblyHinge } from '../core/assemble.js';
import { EPS, matrixIdentity, nearestVertex } from '../core/geom.js';
import { tr } from './messages.js';

export const STORAGE_KEY = 'paper-fold-designer:v1';
export const PART_ID = 'paper-fold';

/** 顶点去重容差（手绘闭合/吸附后写入全局顶点池时使用）。 */
const POOL_MERGE_EPS = 1e-4;

/** 校准输入单位 → mm；内部模型校准后统一为 mm。 */
export const CALIBRATION_UNIT_TO_MM = { mm: 1, cm: 10, m: 1000 };
export const CALIBRATION_MIN_FACTOR = 1e-6;
export const CALIBRATION_MAX_FACTOR = 1e6;

/** 去掉闭环末尾重复的首点，得到可编辑的顶点序列。 */
function openRing(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return [];
  const base = ring.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : p));
  if (base.length > 1) {
    const first = base[0];
    const last = base[base.length - 1];
    if (Array.isArray(first) && Array.isArray(last) &&
        Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) {
      base.pop();
    }
  }
  return base;
}

/** 取 = 快速画：把参考几何落成草稿。落点吸附/连线合并的容差（mm）。 */
const PICK_MERGE = 0.1;

/** 零件多边形有效性：环不自交、孔在外环内且互不相交、面积不为 0。 */
const RING_EPS = 1e-6;

function ringPoints(ring) {
  if (!Array.isArray(ring)) return [];
  const pts = ring.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.abs(first[0] - last[0]) <= RING_EPS && Math.abs(first[1] - last[1]) <= RING_EPS) {
      return pts.slice(0, -1);
    }
  }
  return pts;
}

function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, p) {
  return p[0] >= Math.min(a[0], b[0]) - RING_EPS && p[0] <= Math.max(a[0], b[0]) + RING_EPS &&
    p[1] >= Math.min(a[1], b[1]) - RING_EPS && p[1] <= Math.max(a[1], b[1]) + RING_EPS;
}

function segmentsCross(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  const opposite = (x, y) => (x > RING_EPS && y < -RING_EPS) || (x < -RING_EPS && y > RING_EPS);
  if (opposite(o1, o2) && opposite(o3, o4)) return true;
  if (Math.abs(o1) <= RING_EPS && onSegment(a, b, c)) return true;
  if (Math.abs(o2) <= RING_EPS && onSegment(a, b, d)) return true;
  if (Math.abs(o3) <= RING_EPS && onSegment(c, d, a)) return true;
  if (Math.abs(o4) <= RING_EPS && onSegment(c, d, b)) return true;
  return false;
}

function ringArea(ring) {
  const pts = ringPoints(ring);
  let area = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(area) / 2;
}

function ringSelfIntersects(ring) {
  const pts = ringPoints(ring);
  if (pts.length < 3) return true;
  if (ringArea(pts) <= RING_EPS) return true;
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= RING_EPS) return true;
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue; // 相邻边（首尾共用端点）
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (segmentsCross(a, b, c, d)) return true;
    }
  }
  return false;
}

function pointInRing(point, ring) {
  const pts = ringPoints(ring);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (((a[1] > point[1]) !== (b[1] > point[1])) &&
      (point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0])) {
      inside = !inside;
    }
  }
  return inside;
}

function partRingsValid(rings) {
  if (!Array.isArray(rings) || rings.length === 0) return false;
  for (const ring of rings) {
    if (ringSelfIntersects(ring)) return false;
  }
  if (rings.length <= 1) return true;
  const outer = ringPoints(rings[0]);
  for (let hi = 1; hi < rings.length; hi += 1) {
    const hole = ringPoints(rings[hi]);
    if (hole.length < 3) return false;
    if (!hole.every((p) => pointInRing(p, outer))) return false;
    for (let i = 0; i < hole.length; i += 1) {
      const a = hole[i];
      const b = hole[(i + 1) % hole.length];
      for (let j = 0; j < outer.length; j += 1) {
        if (segmentsCross(a, b, outer[j], outer[(j + 1) % outer.length])) return false;
      }
    }
    for (let hj = 1; hj < hi; hj += 1) {
      const other = ringPoints(rings[hj]);
      for (let i = 0; i < hole.length; i += 1) {
        const a = hole[i];
        const b = hole[(i + 1) % hole.length];
        for (let j = 0; j < other.length; j += 1) {
          if (segmentsCross(a, b, other[j], other[(j + 1) % other.length])) return false;
        }
      }
    }
  }
  return true;
}

function nearPoint(a, b, tol = PICK_MERGE) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  return Math.abs(Number(a[0]) - Number(b[0])) <= tol && Math.abs(Number(a[1]) - Number(b[1])) <= tol;
}

/** 把落点吸附到最近的草稿点（含闭合环顶点），保证共享拐角是同一坐标。 */
function snapToDraftPoint(s, pos) {
  let best = null;
  let bestDist = PICK_MERGE;
  const consider = (p) => {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
    const d = Math.max(Math.abs(p[0] - pos[0]), Math.abs(p[1] - pos[1]));
    if (d <= bestDist) {
      bestDist = d;
      best = [p[0], p[1]];
    }
  };
  (s.drawPoints || []).forEach(consider);
  (s.draftOpenChains || []).forEach((chain) => (chain || []).forEach(consider));
  (s.drawContours || []).forEach((ring) => (ring || []).forEach(consider));
  return best || [pos[0], pos[1]];
}

/** 在草稿里找一条与 a-b 重合的线段（任一端点顺序），用于“再点一次移除”。 */
function findDraftSegment(s, a, b, tol = 1e-3) {
  const same = (p, q) => nearPoint(p, q, tol);
  const points = s.drawPoints || [];
  for (let i = 0; i < points.length - 1; i += 1) {
    if ((same(points[i], a) && same(points[i + 1], b)) ||
        (same(points[i], b) && same(points[i + 1], a))) {
      return { kind: 'chain', index: i };
    }
  }
  const opens = s.draftOpenChains || [];
  for (let ci = 0; ci < opens.length; ci += 1) {
    const chain = opens[ci] || [];
    for (let i = 0; i < chain.length - 1; i += 1) {
      if ((same(chain[i], a) && same(chain[i + 1], b)) ||
          (same(chain[i], b) && same(chain[i + 1], a))) {
        return { kind: 'open', chainIndex: ci, pointIndex: i };
      }
    }
  }
  const rings = s.drawContours || [];
  for (let ci = 0; ci < rings.length; ci += 1) {
    const base = openRing(rings[ci]);
    for (let i = 0; i < base.length; i += 1) {
      const p = base[i];
      const q = base[(i + 1) % base.length];
      if ((same(p, a) && same(q, b)) || (same(p, b) && same(q, a))) {
        return { kind: 'contour', contourIndex: ci, pointIndex: i };
      }
    }
  }
  return null;
}

/** 在草稿状态里删除一条线段（链断两截 / 闭环打开成链）。无 history。 */
function removeDraftSegmentInState(s, target) {
  if (!target) return { ok: false, error: 'bad-target' };
  if (target.kind === 'chain') {
    const index = Number(target.index);
    if (!(index >= 0 && index < (s.drawPoints || []).length - 1)) return { ok: false, error: 'bad-index' };
    const points = s.drawPoints;
    const head = points.slice(0, index + 1);
    const tail = points.slice(index + 1);
    s.drawPoints = tail.length >= 2 ? tail : [];
    if (head.length >= 2) s.draftOpenChains = [...(s.draftOpenChains || []), head];
    return { ok: true };
  }
  if (target.kind === 'open') {
    const ci = Number(target.chainIndex);
    const chain = (s.draftOpenChains || [])[ci];
    const index = Number(target.pointIndex);
    if (!Array.isArray(chain) || !(index >= 0 && index < chain.length - 1)) return { ok: false, error: 'bad-index' };
    const head = chain.slice(0, index + 1);
    const tail = chain.slice(index + 1);
    const next = (s.draftOpenChains || []).slice();
    next.splice(ci, 1, ...[head, tail].filter((run) => run.length >= 2));
    s.draftOpenChains = next;
    return { ok: true };
  }
  if (target.kind === 'contour') {
    const ci = Number(target.contourIndex);
    const ring = (s.drawContours || [])[ci];
    const base = openRing(ring);
    const index = Number(target.pointIndex);
    if (base.length < 3 || !(index >= 0 && index < base.length)) return { ok: false, error: 'bad-index' };
    const opened = [...base.slice(index + 1), ...base.slice(0, index + 1)];
    s.drawContours = (s.drawContours || []).filter((_, i) => i !== ci);
    if (opened.length >= 2) s.draftOpenChains = [...(s.draftOpenChains || []), opened];
    return { ok: true };
  }
  return { ok: false, error: 'bad-target' };
}

function draftPointOf(s, target) {
  if (!target) return null;
  if (target.kind === 'chain') return (s.drawPoints || [])[target.index] || null;
  if (target.kind === 'open') {
    const chain = (s.draftOpenChains || [])[target.chainIndex];
    return chain ? chain[target.pointIndex] || null : null;
  }
  if (target.kind === 'contour') {
    const ring = (s.drawContours || [])[target.contourIndex];
    return ring ? ring[target.pointIndex] || null : null;
  }
  return null;
}

function samePointList(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!nearPoint(a[i], b[i], 1e-6)) return false;
  }
  return true;
}

function chainEndMatch(chain, pos) {
  if (!Array.isArray(chain) || chain.length === 0) return null;
  if (nearPoint(chain[chain.length - 1], pos)) return 'tail';
  if (nearPoint(chain[0], pos)) return 'head';
  return null;
}

function orientToTail(points, end) {
  return end === 'tail' ? points.slice() : points.slice().reverse();
}

function orientToHead(points, end) {
  return end === 'head' ? points.slice() : points.slice().reverse();
}

function closeChainInState(s, kind, index, points) {
  if (!Array.isArray(points) || points.length < 3) return false;
  const ring = closeRing(points.map((p) => [p[0], p[1]]));
  if (kind === 'chain') s.drawPoints = [];
  else s.draftOpenChains = (s.draftOpenChains || []).filter((_, i) => i !== index);
  s.drawContours = [...(s.drawContours || []), ring];
  return true;
}

/**
 * 把一条参考边落成草稿线段：优先接在当前链，其次接/合并开放链，最后另起一条。
 * toggle=true 时，若草稿里已有该线段则移除（取边的再点一次切换）。
 */
function addDraftSegmentInState(s, aPos, bPos, options = {}) {
  const toggle = options.toggle !== false;
  const a = snapToDraftPoint(s, aPos);
  const b = snapToDraftPoint(s, bPos);
  if (nearPoint(a, b, 1e-9)) return { ok: false, reason: 'same-point' };
  const existing = findDraftSegment(s, a, b);
  if (existing) {
    if (!toggle) return { ok: true, existed: true };
    removeDraftSegmentInState(s, existing);
    return { ok: true, removed: true };
  }
  // 1) 当前链优先
  const active = s.drawPoints || [];
  if (active.length > 0) {
    const endA = chainEndMatch(active, a);
    const endB = chainEndMatch(active, b);
    if (endA && endB && endA !== endB && active.length >= 3) {
      closeChainInState(s, 'chain', -1, active);
      return { ok: true, closed: true };
    }
    if (endA === 'tail') { s.drawPoints = [...active, b]; return { ok: true, extended: 'active' }; }
    if (endA === 'head') { s.drawPoints = [b, ...active]; return { ok: true, extended: 'active' }; }
    if (endB === 'tail') { s.drawPoints = [...active, a]; return { ok: true, extended: 'active' }; }
    if (endB === 'head') { s.drawPoints = [a, ...active]; return { ok: true, extended: 'active' }; }
  }
  // 2) 开放链：同链闭合 / 两链合并 / 单链延长
  const chains = s.draftOpenChains || [];
  const matchesA = [];
  const matchesB = [];
  chains.forEach((chain, index) => {
    const endA = chainEndMatch(chain, a);
    const endB = chainEndMatch(chain, b);
    if (endA) matchesA.push({ index, end: endA });
    if (endB) matchesB.push({ index, end: endB });
  });
  const shared = matchesA.find((m) => matchesB.some((n) => n.index === m.index));
  if (shared) {
    const other = matchesB.find((n) => n.index === shared.index);
    if (other && other.end !== shared.end && chains[shared.index].length >= 3) {
      closeChainInState(s, 'open', shared.index, chains[shared.index]);
      return { ok: true, closed: true };
    }
  }
  const matchA = matchesA[0];
  const matchB = matchesB.find((n) => !matchA || n.index !== matchA.index);
  if (matchA && matchB) {
    const chainA = orientToTail(chains[matchA.index], matchA.end);
    const chainB = orientToHead(chains[matchB.index], matchB.end);
    const merged = [...chainA, ...chainB];
    const next = chains.filter((_, i) => i !== matchA.index && i !== matchB.index);
    next.push(merged);
    s.draftOpenChains = next;
    return { ok: true, merged: true };
  }
  if (matchA) {
    const chain = chains[matchA.index];
    const next = matchA.end === 'tail' ? [...chain, b] : [b, ...chain];
    s.draftOpenChains = chains.map((item, i) => (i === matchA.index ? next : item));
    return { ok: true, extended: 'open' };
  }
  if (matchB) {
    const chain = chains[matchB.index];
    const next = matchB.end === 'tail' ? [...chain, a] : [a, ...chain];
    s.draftOpenChains = chains.map((item, i) => (i === matchB.index ? next : item));
    return { ok: true, extended: 'open' };
  }
  s.draftOpenChains = [...chains, [a, b]];
  return { ok: true, added: true };
}

function isFinitePoint(point) {
  return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

/** 以 anchor 为中心等比缩放一个二维点：p' = anchor + f*(p-anchor)。 */
function scalePointAround(point, factor, anchor) {
  return [
    anchor[0] + factor * (point[0] - anchor[0]),
    anchor[1] + factor * (point[1] - anchor[1]),
  ];
}

/** 只缩放矩阵的平移部分（旋转/线性部分不变）。 */
function scaleMatrixTranslation(matrix, factor, anchor) {
  if (!Array.isArray(matrix) || matrix.length !== 16) return matrix;
  const out = matrix.slice();
  out[12] = anchor[0] + factor * (out[12] - anchor[0]);
  out[13] = anchor[1] + factor * (out[13] - anchor[1]);
  out[14] = anchor[2] + factor * (out[14] - anchor[2]);
  return out;
}

/**
 * 把整张图纸/模型从任意比例换算到真实比例。
 * 所有坐标以 anchor 为基准点缩放；厚度按同一比例缩放。
 */
function scaleModel(state, factor, anchor, options = {}) {
  const a = Array.isArray(anchor) ? anchor : [0, 0];
  // 「仅图纸」模式跳过参考层：guide 顶点不缩放、referenceTransform 不换算。
  const skipReference = options.skipReference === true;
  for (const id of Object.keys(state.vertices || {})) {
    const v = state.vertices[id];
    if (!v || !isFinitePoint(v.pos)) continue;
    if (skipReference && v.guide === true) continue;
    v.pos = scalePointAround(v.pos, factor, a);
  }
  for (const id of Object.keys(state.parts || {})) {
    const part = state.parts[id];
    if (!part) continue;
    if (Array.isArray(part.rings)) {
      part.rings = part.rings.map((ring) =>
        Array.isArray(ring) ? ring.map((p) => (isFinitePoint(p) ? scalePointAround(p, factor, a) : p)) : ring,
      );
    }
    if (Array.isArray(part.baseMatrix)) {
      part.baseMatrix = scaleMatrixTranslation(part.baseMatrix, factor, [a[0], a[1], 0]);
    }
    if (Array.isArray(part.freeMatrix)) {
      part.freeMatrix = scaleMatrixTranslation(part.freeMatrix, factor, [a[0], a[1], 0]);
    }
  }
  // 时间轴中的根零件位置与镜头也是模型世界坐标，跟着校准一起缩放。
  if (state.timeline && Array.isArray(state.timeline.tracks)) {
    for (const track of state.timeline.tracks) {
      if (!track || !track.channels) continue;
      if (track.type === 'root' && track.channels.position && Array.isArray(track.channels.position.keys)) {
        for (const key of track.channels.position.keys) {
          if (!key || !Array.isArray(key.value) || key.value.length < 3) continue;
          key.value = [
            a[0] + factor * (key.value[0] - a[0]),
            a[1] + factor * (key.value[1] - a[1]),
            factor * key.value[2],
          ];
        }
      }
      if (track.type === 'camera' && track.channels.camera && Array.isArray(track.channels.camera.keys)) {
        for (const key of track.channels.camera.keys) {
          if (!key || !key.value) continue;
          if (Array.isArray(key.value.target) && key.value.target.length >= 3) {
            key.value.target = [
              a[0] + factor * (key.value.target[0] - a[0]),
              a[1] + factor * (key.value.target[1] - a[1]),
              factor * key.value.target[2],
            ];
          }
          key.value.radius = Math.max(1e-4, Number(key.value.radius) * factor);
        }
      }
    }
  }
  // 已保存快照中的自由变换也属于模型坐标，跟着校准一起缩放。
  if (Array.isArray(state.snapshots)) {
    for (const snapshot of state.snapshots) {
      if (!snapshot || !snapshot.poses) continue;
      for (const pose of Object.values(snapshot.poses)) {
        if (pose && Array.isArray(pose.freeMatrix)) {
          pose.freeMatrix = scaleMatrixTranslation(pose.freeMatrix, factor, [a[0], a[1], 0]);
        }
      }
    }
  }
  if (Array.isArray(state.drawContours)) {
    state.drawContours = state.drawContours.map((contour) =>
      Array.isArray(contour) ? contour.map((p) => (isFinitePoint(p) ? scalePointAround(p, factor, a) : p)) : contour,
    );
  }
  if (Array.isArray(state.drawPoints)) {
    state.drawPoints = state.drawPoints.map((p) => (isFinitePoint(p) ? scalePointAround(p, factor, a) : p));
  }
  if (Array.isArray(state.draftOpenChains)) {
    state.draftOpenChains = state.draftOpenChains.map((points) =>
      Array.isArray(points)
        ? points.map((p) => (isFinitePoint(p) ? scalePointAround(p, factor, a) : p))
        : points,
    );
  }
  if (isFinitePoint(state.drawPreview)) {
    state.drawPreview = scalePointAround(state.drawPreview, factor, a);
  }
  // 参考图层也一起缩放，保持与模型对齐；「仅图纸」时跳过。
  if (!skipReference) {
    const rt = normalizeReferenceTransform(state.referenceTransform);
    state.referenceTransform = [
      rt[0] * factor,
      rt[1] * factor,
      rt[2] * factor,
      rt[3] * factor,
      a[0] + factor * (rt[4] - a[0]),
      a[1] + factor * (rt[5] - a[1]),
    ];
  }
  // 贴图同样挂在图纸坐标上：校准缩放时同步缩放贴图的 transform / 镜像轴 / 图钉锚点，
  // 否则零件被缩放了、贴图还停在旧位置和旧尺寸上，合成后必然错位。
  const texture = state.texture;
  if (texture && texture.faces) {
    for (const faceKey of ['a', 'b']) {
      const face = texture.faces[faceKey];
      if (!face) continue;
      const transform = face.transform;
      if (transform && typeof transform === 'object') {
        transform.cx = a[0] + factor * (Number(transform.cx) - a[0]);
        transform.cy = a[1] + factor * (Number(transform.cy) - a[1]);
        transform.scale = Math.max(1e-6, Number(transform.scale) * factor);
      }
      if (Array.isArray(face.pins)) {
        face.pins = face.pins.map((pin) => {
          if (!pin || !Array.isArray(pin.target)) return pin;
          return {
            ...pin,
            target: [
              a[0] + factor * (Number(pin.target[0]) - a[0]),
              a[1] + factor * (Number(pin.target[1]) - a[1]),
            ],
          };
        });
      }
    }
    if (Number.isFinite(Number(texture.mirrorAxisX))) {
      texture.mirrorAxisX = a[0] + factor * (Number(texture.mirrorAxisX) - a[0]);
    } else {
      texture.mirrorAxisX = null;
    }
  }
  const t = Math.max(0, Number(state.globalThickness) || 0);
  state.globalThickness = Math.min(10, Math.max(0.1, t * factor));
  state.unit = 'mm';
  state.calibrated = true;
  // 记住累计比例：之后重新导入 SVG / PNG 参考层时按它换算，才能和已校准模型对齐。
  // 老项目的历史比例永远无法反推：即使重新校准也保持「未知」，不让导入误用半截比例。
  state.calibrationScale = normalizeCalibrationScale(normalizeCalibrationScale(state.calibrationScale) * factor);
}


/**
 * 只缩放参考图层（参考图编辑状态下用校准工具）：参考线顶点 / PNG 参考图仿射 / UI 比例。
 * 零件、贴图、时间轴、模型单位都不动，用来把参考图对齐到已校准的模型。
 */
function scaleReferenceLayer(state, factor, anchor) {
  const a = Array.isArray(anchor) ? anchor : [0, 0];
  for (const id of guideVertexIds(state)) {
    const v = state.vertices ? state.vertices[id] : null;
    if (v && isFinitePoint(v.pos)) v.pos = scalePointAround(v.pos, factor, a);
  }
  const rt = normalizeReferenceTransform(state.referenceTransform);
  state.referenceTransform = [
    rt[0] * factor,
    rt[1] * factor,
    rt[2] * factor,
    rt[3] * factor,
    a[0] + factor * (rt[4] - a[0]),
    a[1] + factor * (rt[5] - a[1]),
  ];
  state.referenceScale = normalizeReferenceScale(normalizeReferenceScale(state.referenceScale) * factor);
}

/** 当前是否有可缩放的参考层（SVG 参考线或 PNG 参考图）。 */
function hasReferenceLayer(state) {
  if (!state) return false;
  if (state.referenceImage && typeof state.referenceImage.dataUrl === 'string') return true;
  return guideVertexIds(state).size > 0;
}

/** 清理游离几何：删除端点缺失的线段、以及不再被任何线段引用的孤点。 */
function pruneOrphanGeometry(state) {
  let removedSegs = 0;
  let removedVerts = 0;
  for (const [id, seg] of Object.entries(state.lineSegs || {})) {
    if (!seg || !state.vertices[seg.a] || !state.vertices[seg.b]) {
      delete state.lineSegs[id];
      removedSegs += 1;
    }
  }
  const used = new Set();
  for (const seg of Object.values(state.lineSegs || {})) {
    used.add(seg.a);
    used.add(seg.b);
  }
  for (const id of Object.keys(state.vertices || {})) {
    if (!used.has(id)) {
      delete state.vertices[id];
      removedVerts += 1;
    }
  }
  return { removedSegs, removedVerts };
}

/** 数值夹取，非法回落 fallback。 */
function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cloneState(state) {
  return {
    ...state,
    vertices: { ...state.vertices },
    lineSegs: { ...state.lineSegs },
    parts: { ...state.parts },
    partOrder: state.partOrder.slice(),
    selectedEdgeIds: state.selectedEdgeIds.slice(),
    drawContours: state.drawContours.map((c) => c.map((p) => [p[0], p[1]])),
    drawPoints: state.drawPoints.map((p) => [p[0], p[1]]),
    draftOpenChains: (state.draftOpenChains || []).map((points) =>
      Array.isArray(points) ? points.map((p) => [p[0], p[1]]) : points,
    ),
    counters: { ...state.counters },
  };
}

function nextId(state, kind) {
  const n = state.counters[kind] || 1;
  return { id: `${kind === 'vertex' ? 'v' : kind === 'seg' ? 's' : 'p'}${n}`, n: n + 1 };
}

function loadPersisted() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    const state = deserializeState(obj);
    if (state) state.showNormals = obj.showNormals !== false;
    return state;
  } catch {
    return null;
  }
}

/**
 * 旧存档迁移：不属于任何零件的线段/顶点视为 SVG 导入参考线并打上 guide 标记。
 * 参考线是独立图层，后续生成零件时不得复用它们。
 */
function migrateLooseGuides(state) {
  if (!state || !state.lineSegs || !state.vertices) return state;
  const ownedSeg = new Set();
  const ownedVert = new Set();
  for (const part of Object.values(state.parts || {})) {
    for (const edgeId of (part && part.edgeIds) || []) {
      ownedSeg.add(edgeId);
      const seg = state.lineSegs[edgeId];
      if (seg) {
        ownedVert.add(seg.a);
        ownedVert.add(seg.b);
      }
    }
  }
  const guideVerts = new Set();
  for (const [id, seg] of Object.entries(state.lineSegs)) {
    if (ownedSeg.has(id)) continue;
    seg.guide = true;
    guideVerts.add(seg.a);
    guideVerts.add(seg.b);
  }
  for (const [id, v] of Object.entries(state.vertices)) {
    if (!ownedVert.has(id) && guideVerts.has(id)) v.guide = true;
  }
  return state;
}

const IDENTITY_2D = IDENTITY_REFERENCE_TRANSFORM.slice();

/** 2D 仿射 [a,b,c,d,e,f] 作用到点。 */
function applyAffine2D(m, p) {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/** 先应用 b，再应用 a（a∘b）。 */
function multiplyAffine2D(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function invertAffine2D(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return IDENTITY_2D.slice();
  const inv = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, 0, 0];
  inv[4] = -(inv[0] * m[4] + inv[2] * m[5]);
  inv[5] = -(inv[1] * m[4] + inv[3] * m[5]);
  return inv;
}

function affineAroundCenter(center, base) {
  return multiplyAffine2D(
    [1, 0, 0, 1, center[0], center[1]],
    multiplyAffine2D(base, [1, 0, 0, 1, -center[0], -center[1]]),
  );
}

function isIdentity2D(m) {
  return m.every((v, i) => Math.abs(v - IDENTITY_2D[i]) <= 1e-9);
}

/** 参考图层中的可变换顶点（guide 顶点）。 */
function guideVertexIds(state) {
  const ids = new Set();
  for (const [id, v] of Object.entries(state.vertices || {})) {
    if (v && v.guide === true) ids.add(id);
  }
  for (const seg of Object.values(state.lineSegs || {})) {
    if (seg && seg.guide === true) {
      ids.add(seg.a);
      ids.add(seg.b);
    }
  }
  return ids;
}

/** 删除当前参考层（guide 线段/顶点 + PNG 图与变换），保留零件。 */
/**
 * 导入参考层时使用的比例：项目校准过就按累计比例换算，让新参考层和已校准模型同单位。
 * 老项目没存过比例（calibrationScaleUnknown）时只能按 1 导入并提示用户手动对齐。
 */
function referenceImportScale(state) {
  if (!state || state.calibrated !== true) return 1;
  if (state.calibrationScaleUnknown === true) return 1;
  return normalizeCalibrationScale(state.calibrationScale);
}

function referenceImportNote(state, scale) {
  if (!state || state.calibrated !== true) return '';
  if (state.calibrationScaleUnknown === true) {
    return tr('；项目已校准但历史比例未知，参考层按原始尺寸导入，可用参考图缩放对齐');
  }
  return tr`；参考层已按校准比例 ×${scale.toFixed(4)} 导入`;
}

function guideCleanSummary(stats) {
  if (!stats) return tr('无需整理');
  const parts = [];
  if (stats.mergedVertices) parts.push(tr`合并 ${stats.mergedVertices} 个共线点`);
  if (stats.weldedVertices) parts.push(tr`焊接 ${stats.weldedVertices} 个近重合点`);
  if (stats.splitCuts) parts.push(tr`拆分 ${stats.splitCuts} 处贴合点`);
  return parts.length > 0 ? parts.join('、') : tr('无需整理');
}

function guideCleanNote(stats) {
  if (!stats) return '';
  if (!stats.mergedVertices && !stats.splitCuts) return '';
  return tr`；参考线整理：${guideCleanSummary(stats)}`;
}

function removeGuideLayer(state) {
  const guideSegs = new Set();
  for (const [id, seg] of Object.entries(state.lineSegs || {})) {
    if (seg && seg.guide === true) {
      guideSegs.add(id);
      delete state.lineSegs[id];
    }
  }
  for (const [id, v] of Object.entries(state.vertices || {})) {
    if (v && v.guide === true) delete state.vertices[id];
  }
  return guideSegs.size;
}

/** 参考图层整体包围盒中心（guide 顶点 + 当前 PNG 四角）。 */
function referencePivot(state) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of guideVertexIds(state)) {
    const v = state.vertices[id];
    if (!v) continue;
    minX = Math.min(minX, v.pos[0]); maxX = Math.max(maxX, v.pos[0]);
    minY = Math.min(minY, v.pos[1]); maxY = Math.max(maxY, v.pos[1]);
  }
  const img = state.referenceImage;
  const meta = state.referenceMeta;
  if (img || meta) {
    const w = Number((img || meta).width);
    const h = Number((img || meta).height);
    const m = normalizeReferenceTransform(state.referenceTransform);
    if (w > 0 && h > 0) {
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = applyAffine2D(m, [(sx * w) / 2, (sy * h) / 2]);
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      }
    }
  }
  if (!Number.isFinite(minX)) return [0, 0];
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

/** 以参考图中心为基准，把一个线性变换叠加到当前参考图变换并烘焙 guide。 */
function applyReferenceBaseToState(state, base) {
  const center = referencePivot(state);
  const matrix = affineAroundCenter(center, base);
  applyAffineToGuides(state, matrix);
  state.referenceTransform = multiplyAffine2D(matrix, normalizeReferenceTransform(state.referenceTransform));
}

/** 绑定候选：返回当前选中子件集合可选择的父件 id。 */
function computeBindCandidates(state) {
  const ids = Array.isArray(state.selectedPartIds) ? state.selectedPartIds : [];
  if (ids.length === 0) return [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      if (descendants(state.parts, ids[i]).includes(ids[j]) || descendants(state.parts, ids[j]).includes(ids[i])) {
        return [];
      }
    }
  }
  const out = [];
  for (const id of state.partOrder || []) {
    const part = state.parts[id];
    if (!part || !isPartVisibleInTree(state.parts, id)) continue;
    if (ids.includes(id)) continue;
    // 候选父件不能是任一选中子零件的后代（防止循环）
    if (ids.some((childId) => descendants(state.parts, childId).includes(id))) continue;
    // 允许重新指定父件：候选不再因“子件已有父件”被排除，绑定动作会先解除旧父件
    out.push(id);
  }
  return out;
}

function refreshBindCandidates(state) {
  state.bindCandidateIds = state.mode === 'bindParent' ? computeBindCandidates(state) : [];
  return state.bindCandidateIds;
}

function applyAffineToGuides(state, matrix) {
  for (const id of guideVertexIds(state)) {
    const v = state.vertices[id];
    if (!v) continue;
    v.pos = applyAffine2D(matrix, v.pos);
  }
}

/** 旧数据/非法数据：把 globalStep 收敛到产品区间 360..3600，并等比缩放 foldStep 保持折叠角。 */
function migrateGlobalStep(state) {
  const raw = Number(state && state.globalStep);
  if (!Number.isFinite(raw)) return state;
  const target = Math.min(3600, Math.max(360, Math.round(raw)));
  if (target === raw) return state;
  const old = raw > 0 ? raw : 360;
  const scale = target / old;
  const limit = Math.floor(target / 2);
  const parts = {};
  for (const [id, part] of Object.entries(state.parts || {})) {
    const nextFold = Math.round((Number(part.foldStep) || 0) * scale);
    parts[id] = { ...part, foldStep: Math.min(limit, Math.max(-limit, nextFold)) };
  }
  return { ...state, globalStep: target, parts };
}

const PLAN_EPS = 1e-6;

/** 2D 点变换：平移或绕 center 旋转。 */
function applyPlanarTransform(point, transform) {
  if (!transform) return [point[0], point[1]];
  if (transform.type === 'translate') {
    return [point[0] + (Number(transform.dx) || 0), point[1] + (Number(transform.dy) || 0)];
  }
  if (transform.type === 'rotate') {
    const center = Array.isArray(transform.center) ? transform.center : [0, 0];
    const angle = Number(transform.angle) || 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = point[0] - center[0];
    const y = point[1] - center[1];
    return [center[0] + x * cos - y * sin, center[1] + x * sin + y * cos];
  }
  return [point[0], point[1]];
}

function samePoint(a, b) {
  return Math.abs(a[0] - b[0]) <= PLAN_EPS && Math.abs(a[1] - b[1]) <= PLAN_EPS;
}

/** 在零件的线段里找端点坐标匹配 a-b 的线段 id。 */
function findSegByPoints(state, a, b) {
  for (const id of Object.keys(state.lineSegs)) {
    const seg = state.lineSegs[id];
    const va = state.vertices[seg.a];
    const vb = state.vertices[seg.b];
    if (!va || !vb) continue;
    if ((samePoint(va.pos, a) && samePoint(vb.pos, b)) || (samePoint(va.pos, b) && samePoint(vb.pos, a))) {
      return id;
    }
  }
  return null;
}

/**
 * 对一个零件的平面轮廓做刚性 2D 变换（平移/绕点旋转），并把变化烘焙进
 * rings + 全局顶点/线段池；共享边不修改（改为给该零件生成新的线段/顶点），
 * 铰链边按环序号映射到新边；清理该零件独占的旧线段与孤立顶点。
 */
function transformPartGeometry2D(state, partId, transform) {
  const part = state.parts[partId];
  if (!part) return;
  const rings = Array.isArray(part.rings) ? part.rings : [];
  const oldEdges = Array.isArray(part.edgeIds) ? part.edgeIds.slice() : [];
  const oldHinge = typeof part.hingeEdgeId === 'string' ? part.hingeEdgeId : null;
  const oldPairEdges = rings.map((ring) =>
    ring.map((point, index) => findSegByPoints(state, point, ring[(index + 1) % ring.length])),
  );
  const newRings = rings.map((ring) => ring.map((point) => applyPlanarTransform(point, transform)));

  const vertexKey = (point) => `${Math.round(point[0] / PLAN_EPS)}|${Math.round(point[1] / PLAN_EPS)}`;
  const localVertices = new Map();
  const newEdgeIds = [];
  let newHinge = null;

  for (let ringIndex = 0; ringIndex < newRings.length; ringIndex += 1) {
    const ring = newRings[ringIndex];
    const ids = ring.map((point) => {
      const key = vertexKey(point);
      if (localVertices.has(key)) return localVertices.get(key);
      const id = `v${state.counters.vertex || 1}`;
      state.counters.vertex = (state.counters.vertex || 1) + 1;
      state.vertices[id] = { id, pos: [point[0], point[1]] };
      localVertices.set(key, id);
      return id;
    });
    const ringEdges = [];
    for (let i = 0; i < ids.length; i += 1) {
      const a = ids[i];
      const b = ids[(i + 1) % ids.length];
      if (a === b) continue;
      let edgeId = ringEdges.find((id) => {
        const seg = state.lineSegs[id];
        return seg && ((seg.a === a && seg.b === b) || (seg.a === b && seg.b === a));
      });
      if (!edgeId) {
        edgeId = `s${state.counters.seg || 1}`;
        state.counters.seg = (state.counters.seg || 1) + 1;
        state.lineSegs[edgeId] = { id: edgeId, a, b };
      }
      if (!ringEdges.includes(edgeId)) ringEdges.push(edgeId);
      if (oldHinge && oldPairEdges[ringIndex] && oldPairEdges[ringIndex][i] === oldHinge) {
        newHinge = edgeId;
      }
    }
    for (const edgeId of ringEdges) if (!newEdgeIds.includes(edgeId)) newEdgeIds.push(edgeId);
  }

  for (const edgeId of oldEdges) {
    if (newEdgeIds.includes(edgeId)) continue;
    const usedByOther = Object.values(state.parts).some(
      (other) => other && other.id !== partId && Array.isArray(other.edgeIds) && other.edgeIds.includes(edgeId),
    );
    if (!usedByOther) delete state.lineSegs[edgeId];
  }

  state.parts[partId] = {
    ...state.parts[partId],
    rings: newRings,
    edgeIds: newEdgeIds,
    hingeEdgeId: newHinge,
  };
  state.selectedEdgeIds = [];
  pruneOrphanGeometry(state);
}

/** 当前姿态：铰链零件只取 foldStep，无铰链零件取 freeMatrix。 */
function capturePartPose(part) {
  return {
    foldStep: Number.isFinite(Number(part && part.foldStep)) ? Math.round(Number(part.foldStep)) : 0,
    freeMatrix: normalizeFreeMatrix(part && part.freeMatrix),
  };
}

function partDisplayName(state, partId) {
  const index = Array.isArray(state && state.partOrder) ? state.partOrder.indexOf(partId) : -1;
  return index >= 0 ? `P${index + 1}` : String(partId || '');
}

function uniqueSnapshotName(snapshots, base) {
  const used = new Set((Array.isArray(snapshots) ? snapshots : []).map((snap) => snap && snap.name));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

function nextAllSnapshotName(snapshots) {
  let max = 0;
  for (const snap of Array.isArray(snapshots) ? snapshots : []) {
    const m = /^A_(\d+)$/.exec(snap && snap.name ? snap.name : '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `A_${max + 1}`;
}

/** 根据当前选择决定快照范围：无/多选=全员，单个根=装配组，单个非根=子树。 */
function snapshotScopeForState(state) {
  const selected = Array.isArray(state.selectedPartIds) && state.selectedPartIds.length > 0
    ? state.selectedPartIds.filter((id) => state.parts && state.parts[id])
    : (state.selectedPartId && state.parts && state.parts[state.selectedPartId] ? [state.selectedPartId] : []);
  if (selected.length !== 1) return { scope: 'all', partId: null };
  const partId = selected[0];
  const part = state.parts[partId];
  if (!part) return { scope: 'all', partId: null };
  return { scope: part.parentId ? 'node' : 'root', partId };
}

function snapshotIdsForScope(state, scope, partId) {
  if (scope === 'all' || !partId || !state.parts[partId]) return (state.partOrder || []).slice();
  const ids = [partId, ...descendants(state.parts, partId)];
  return ids.filter((id) => state.parts[id]);
}

function captureSnapshotPoses(state, scope, partId) {
  const ids = snapshotIdsForScope(state, scope, partId);
  const poses = {};
  for (const id of ids) {
    const part = state.parts[id];
    if (!part) continue;
    const pose = capturePartPose(part);
    if (scope === 'node') pose.freeMatrix = null;
    poses[id] = pose;
  }
  return poses;
}

function snapshotBaseName(state, scope, partId) {
  if (scope === 'all') return '';
  const prefix = scope === 'root' ? 'R_' : 'N_';
  return prefix + partDisplayName(state, partId);
}

/** 切换工作模式：保存当前姿态，加载目标模式的独立姿态映射。 */
function switchWorkspaceInDraft(s, target) {
  const normalized = normalizeWorkspace(target, s.view);
  if (s.workspace === normalized) {
    s.view = normalized === 'drawing' ? '2d' : '3d';
    return false;
  }
  const saveCurrent = (key) => {
    const map = normalizePoseMap(s[key], s.parts, s.globalStep, 'reset');
    for (const id of Object.keys(s.parts || {})) {
      const part = s.parts[id];
      if (!part) continue;
      map[id] = {
        foldStep: clampFoldStep(part.foldStep, s.globalStep),
        freeMatrix: normalizeFreeMatrix(part.freeMatrix),
      };
    }
    s[key] = map;
  };
  if (s.workspace === 'free') saveCurrent('freePose');
  else if (s.workspace === 'animation') saveCurrent('animationPose');
  else if (s.workspace === 'steps') saveCurrent('stepsPose');

  s.workspace = normalized;
  s.view = normalized === 'drawing' ? '2d' : '3d';
  if (normalized !== 'drawing') {
    const key = normalized === 'animation' ? 'animationPose' : normalized === 'steps' ? 'stepsPose' : 'freePose';
    const map = normalizePoseMap(s[key], s.parts, s.globalStep, 'reset');
    s[key] = map;
    for (const id of Object.keys(s.parts || {})) {
      const part = s.parts[id];
      const pose = map[id];
      if (!part || !pose) continue;
      part.foldStep = clampFoldStep(pose.foldStep, s.globalStep);
      part.freeMatrix = normalizeFreeMatrix(pose.freeMatrix);
    }
  }
  s.mode = 'select';
  s.drawContours = [];
  s.drawPoints = [];
  s.drawPreview = null;
  s.calibrationPoints = [];
  s.calibrationHover = null;
  s.measurePoints = [];
  s.measurePointSnaps = [];
  s.measureHover = null;
  s.measureHoverSnap = null;
  s.measureHoverEdgeId = null;
  s.bindParentId = null;
  s.bindCandidateIds = [];
  s.selectedEdgeIds = [];
  s.freeGizmoPartId = null;
  s.isolatePartId = null;
  s.isolatePartIds = [];
  s.status =
    normalized === 'drawing'
      ? tr('已切换到图纸模式')
      : normalized === 'free'
        ? tr('已切换到装配模式')
        : normalized === 'steps'
          ? tr('已切换到步骤模式')
          : tr('已切换到动画模式');
  return true;
}

/** 时间轴：确保根装配轨道存在。 *//** 时间轴：确保根装配轨道存在。 */
function ensureRootTimelineTrack(timeline, rootPartId) {
  let track = timeline.tracks.find((item) => item.type === 'root' && item.rootPartId === rootPartId);
  if (track) return track;
  track = {
    id: `root:${rootPartId}`,
    type: 'root',
    rootPartId,
    channels: {
      pose: { keys: [] },
      position: { keys: [] },
      rotation: { keys: [] },
    },
  };
  timeline.tracks.push(track);
  return track;
}

function ensureCameraTimelineTrack(timeline) {
  let track = timeline.tracks.find((item) => item.type === 'camera');
  if (track) return track;
  track = { id: 'camera', type: 'camera', channels: { camera: { keys: [] } } };
  timeline.tracks.push(track);
  return track;
}

function upsertTimelineKey(channel, time, value, prefix) {
  const keys = channel.keys;
  const at = Math.max(0, Number(time) || 0);
  const existing = keys.find((key) => Math.abs(key.time - at) < TIMELINE_KEY_TIME_EPS);
  if (existing) {
    existing.time = at;
    existing.value = value;
    keys.sort((a, b) => a.time - b.time);
    return existing;
  }
  const key = {
    id: `${prefix}-${Math.round(at * 1000)}-${Date.now().toString(36)}`,
    time: at,
    value,
  };
  keys.push(key);
  keys.sort((a, b) => a.time - b.time);
  return key;
}

function captureRootTimelineValues(state, rootPartId) {
  const root = state.parts ? state.parts[rootPartId] : null;
  if (!root) return null;
  const pose = {};
  for (const id of collectSubtreeIds(state, rootPartId)) {
    const part = state.parts[id];
    if (part && part.hingeEdgeId) pose[id] = Number(part.foldStep) || 0;
  }
  const decomposed = decomposeFreeMatrix(root.freeMatrix);
  return { pose, position: decomposed.position, rotation: decomposed.rotation };
}

/** 旧版旋转四元数由错误的矩阵分解得到，存的是实际旋转的逆；首次加载时纠正一次。 */
function migrateLegacyTimelineRotations(timeline) {
  if (!timeline || timeline.rotationConvention === 2) return null;
  const next = normalizeTimeline(timeline);
  for (const track of next.tracks || []) {
    if (!track || track.type !== 'root' || !track.channels || !track.channels.rotation) continue;
    for (const key of track.channels.rotation.keys || []) {
      const value = key && Array.isArray(key.value) ? key.value : null;
      if (!value || value.length !== 4) continue;
      key.value = [-value[0], -value[1], -value[2], value[3]];
    }
  }
  next.rotationConvention = 2;
  return next;
}

function normalizeEditPoint(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.kind === 'draw') {
    const index = Number(value.index);
    return Number.isInteger(index) && index >= 0 ? { kind: 'draw', index } : null;
  }
  if (value.kind === 'contour') {
    const contourIndex = Number(value.contourIndex);
    const pointIndex = Number(value.pointIndex);
    return Number.isInteger(contourIndex) && contourIndex >= 0 && Number.isInteger(pointIndex) && pointIndex >= 0
      ? { kind: 'contour', contourIndex, pointIndex }
      : null;
  }
  if (value.kind === 'open') {
    const chainIndex = Number(value.chainIndex);
    const pointIndex = Number(value.pointIndex);
    return Number.isInteger(chainIndex) && chainIndex >= 0 && Number.isInteger(pointIndex) && pointIndex >= 0
      ? { kind: 'open', chainIndex, pointIndex }
      : null;
  }
  if (value.kind === 'vertex' && typeof value.vertexId === 'string' && value.vertexId) {
    return { kind: 'vertex', vertexId: value.vertexId, partId: typeof value.partId === 'string' ? value.partId : null };
  }
  return null;
}

function sameEditPoint(a, b) {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.index === b.index && a.contourIndex === b.contourIndex &&
    a.chainIndex === b.chainIndex && a.pointIndex === b.pointIndex && a.vertexId === b.vertexId;
}

function moveMatchingOpenChains(chains, oldPoint, nextPoint) {
  if (!Array.isArray(chains)) return false;
  let changed = false;
  for (const chain of chains) {
    if (!Array.isArray(chain)) continue;
    for (const point of chain) {
      if (Array.isArray(point) && samePoint(point, oldPoint)) {
        point[0] = nextPoint[0];
        point[1] = nextPoint[1];
        changed = true;
      }
    }
  }
  return changed;
}

function moveMatchingRingPoints(rings, oldPoint, nextPoint) {
  if (!Array.isArray(rings)) return false;
  let changed = false;
  for (const ring of rings) {
    if (!Array.isArray(ring)) continue;
    for (const point of ring) {
      if (Array.isArray(point) && samePoint(point, oldPoint)) {
        point[0] = nextPoint[0];
        point[1] = nextPoint[1];
        changed = true;
      }
    }
  }
  return changed;
}

function moveEditPointInState(s, descriptor, nextPoint) {
  if (!descriptor) return false;
  if (descriptor.kind === 'draw') {
    const point = Array.isArray(s.drawPoints) ? s.drawPoints[descriptor.index] : null;
    if (!Array.isArray(point)) return false;
    point[0] = nextPoint[0];
    point[1] = nextPoint[1];
    return true;
  }
  if (descriptor.kind === 'contour') {
    const ring = s.drawContours && s.drawContours[descriptor.contourIndex];
    const point = ring && ring[descriptor.pointIndex];
    if (!Array.isArray(point)) return false;
    const oldPoint = [point[0], point[1]];
    // 同一个闭环里的重合点（首尾重复点）是同一个逻辑点，一起移动。
    for (const candidate of ring) {
      if (Array.isArray(candidate) && samePoint(candidate, oldPoint)) {
        candidate[0] = nextPoint[0];
        candidate[1] = nextPoint[1];
      }
    }
    return true;
  }
  if (descriptor.kind === 'open') {
    const chain = Array.isArray(s.draftOpenChains) ? s.draftOpenChains[descriptor.chainIndex] : null;
    const point = chain && chain[descriptor.pointIndex];
    if (!Array.isArray(point)) return false;
    const oldPoint = [point[0], point[1]];
    point[0] = nextPoint[0];
    point[1] = nextPoint[1];
    return true;
  }
  if (descriptor.kind === 'vertex') {
    const vertex = s.vertices && s.vertices[descriptor.vertexId];
    if (!vertex || !Array.isArray(vertex.pos)) return false;
    const oldPoint = [vertex.pos[0], vertex.pos[1]];
    vertex.pos = [nextPoint[0], nextPoint[1]];
    // 只移动“真正共享同一个 vertexId”的零件环；坐标碰巧重合的其它点不动。
    for (const part of Object.values(s.parts || {})) {
      if (!part || !Array.isArray(part.rings)) continue;
      const sharesVertex = part.id === descriptor.partId || (part.edgeIds || []).some((id) => {
        const seg = s.lineSegs && s.lineSegs[id];
        return !!(seg && (seg.a === descriptor.vertexId || seg.b === descriptor.vertexId));
      });
      if (sharesVertex) moveMatchingRingPoints(part.rings, oldPoint, nextPoint);
    }
    return true;
  }
  return false;
}

/** 由 SVG guide 顶点/线段构建闭环；只接受每个顶点度数为 2 的简单闭环。 */
/** 由 SVG guide 顶点/线段构建闭环；先合并近重合顶点并剔除退化边，再要求每个节点度数为 2。 */
/** 旧选点入口：只分析参考选取（guideOnly），保持既有 API 与测试。 */
function buildGuideSelectionInfo(state) {
  return buildDraftInfo(state, { guideOnly: true });
}

function appendPartsFromGroups(state, groups) {
  let created = 0;
  for (const rings of groups) {
    if (!rings || !rings.length) continue;
    const partId = nextId(state, 'part').id;
    state.counters.part = (state.counters.part || 1) + 1;
    const edgeIds = [];
    for (const ring of rings) {
      // 把环顶点写入全局顶点池（近邻去重）；SVG 参考线是独立图层，不能被零件复用
      const guideFree = Object.create(null);
      for (const [vid, v] of Object.entries(state.vertices)) {
        if (v && v.guide !== true) guideFree[vid] = v;
      }
      const ids = ring.map((pt) => {
        const existing = nearestVertex(pt, guideFree, POOL_MERGE_EPS);
        if (existing) return existing;
        const id = nextId(state, 'vertex').id;
        state.counters.vertex = (state.counters.vertex || 1) + 1;
        state.vertices[id] = { id, pos: [pt[0], pt[1]] };
        guideFree[id] = state.vertices[id];
        return id;
      });
      for (let i = 0; i < ids.length; i++) {
        const a = ids[i];
        const b = ids[(i + 1) % ids.length];
        if (a === b) continue;
        let segId = Object.keys(state.lineSegs).find((sid) => {
          const seg = state.lineSegs[sid];
          if (seg.guide === true) return false;
          return (seg.a === a && seg.b === b) || (seg.a === b && seg.b === a);
        });
        if (!segId) {
          segId = nextId(state, 'seg').id;
          state.counters.seg = (state.counters.seg || 1) + 1;
          state.lineSegs[segId] = { id: segId, a, b };
        }
        if (!edgeIds.includes(segId)) edgeIds.push(segId);
      }
    }
    state.parts[partId] = {
      id: partId,
      rings: rings.map((r) => r.map((p) => [p[0], p[1]])),
      edgeIds,
      hingeEdgeId: null,
      parentId: null,
      linkKind: 'fold',
      childrenIds: [],
      baseMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      foldStep: 0,
      visible: true,
      opacity: 1,
      freeMatrix: null,
    };
    state.partOrder = [...state.partOrder, partId];
    // 生成零件后不自动选中：绘图工具保持激活，方便连续画下一组草图。
    created += 1;
  }
  return created;
}

/** 在完整 guide 图中找包含指定边的最短简单闭环（按边数）。 */
function findGuideCycleEdges(state, edgeId) {
  const segs = state.lineSegs || {};
  const startSeg = segs[edgeId];
  if (!startSeg || startSeg.guide !== true) return { ok: false, error: 'not-guide-edge' };
  const start = startSeg.a;
  const goal = startSeg.b;
  const adjacent = new Map();
  for (const [id, seg] of Object.entries(segs)) {
    if (!seg || seg.guide !== true) continue;
    for (const vertexId of [seg.a, seg.b]) {
      if (!adjacent.has(vertexId)) adjacent.set(vertexId, []);
      adjacent.get(vertexId).push(id);
    }
  }
  const parent = new Map();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const vertexId = queue.shift();
    for (const id of adjacent.get(vertexId) || []) {
      if (id === edgeId) continue;
      const seg = segs[id];
      if (!seg) continue;
      const next = seg.a === vertexId ? seg.b : seg.a;
      if (seen.has(next)) continue;
      seen.add(next);
      parent.set(next, { vertexId, edgeId: id });
      if (next === goal) {
        const edgeIds = [edgeId];
        let cursor = goal;
        while (cursor !== start) {
          const step = parent.get(cursor);
          if (!step) return { ok: false, error: 'no-cycle' };
          edgeIds.push(step.edgeId);
          cursor = step.vertexId;
        }
        if (edgeIds.length < 3) return { ok: false, error: 'too-short' };
        return { ok: true, edgeIds };
      }
      queue.push(next);
    }
  }
  return { ok: false, error: 'no-cycle' };
}

function compactGuideSelectionStatus(info) {
  return {
    ok: !!info.ok,
    error: info.error || null,
    selectedCount: info.selectedCount || 0,
    selectedEdgeCount: info.selectedEdgeCount || 0,
    edgeCount: info.edgeCount || 0,
    edgeIds: Array.isArray(info.edgeIds) ? info.edgeIds.slice() : [],
    cycleCount: Array.isArray(info.cycles) ? info.cycles.length : 0,
    open: Array.isArray(info.open) ? info.open.slice() : [],
    branch: Array.isArray(info.branch) ? info.branch.slice() : [],
    ignoredEdges: Array.isArray(info.ignoredEdges) ? info.ignoredEdges.slice() : [],
    ignoredEdgeCount: info.ignoredEdgeCount || 0,
    autoClosed: info.autoClosed || null,
    mergedVertexCount: info.mergedVertexCount || 0,
    droppedEdgeCount: info.droppedEdgeCount || 0,
  };
}

function guideSelectionStatusText(status) {
  if (!status || (status.selectedCount === 0 && status.selectedEdgeCount === 0)) {
    return tr('选择点：框选/点选 SVG，拖拽框选顶点，单击点或边');
  }
  const parts = [];
  if (status.selectedCount > 0) parts.push(tr`已选 ${status.selectedCount} 个顶点`);
  if (status.selectedEdgeCount > 0) parts.push(tr`已选 ${status.selectedEdgeCount} 条边`);
  if (status.selectedCount === 0 && status.selectedEdgeCount === 0) parts.push(tr('未选中'));
  parts.push(tr`${status.edgeCount} 条有效边`);
  if (status.mergedVertexCount > 0) parts.push(tr`合并 ${status.mergedVertexCount} 个重合点`);
  if (status.ok) parts.push(tr`${status.cycleCount} 个闭环`);
  else if (status.error === 'branch') parts.push(tr`分叉点 ${status.branch.length}`);
  else if (status.error === 'open-chain') parts.push(tr`开放端点 ${status.open.length}`);
  else if (status.error === 'no-edges') parts.push(tr('没有有效边'));
  if (status.ignoredEdgeCount > 0) parts.push(tr`忽略 ${status.ignoredEdgeCount} 条悬边/桥`);
  if (Array.isArray(status.autoClosed) && status.autoClosed.length > 0) {
    parts.push(tr`自动闭合 ${status.autoClosed.length} 个缺口`);
  }
  return parts.join(' · ');
}

export function createStore(options = {}) {
  const persistence = options.persistence || null;
  let state = options.initialState || (persistence && persistence.kind === 'http' ? null : loadPersisted()) || createState();
  // whyme 浅色纸感主题：旧版纯白边线在纸色画布上不可见，迁移为墨蓝。
  if (String(state.edgeColor || '').toUpperCase() === '#FFFFFF') {
    state = { ...state, edgeColor: '#1B254B' };
  }
  if (state.mode === 'calibrate' || state.mode === 'measure') {
    state = {
      ...state,
      mode: 'select',
      calibrationPoints: [],
      calibrationHover: null,
      measurePoints: [],
      measurePointSnaps: [],
      measureHover: null,
      measureHoverSnap: null,
      measureHoverEdgeId: null,
    };
  }
  state = migrateGlobalStep(state);
  migrateLooseGuides(state);
  state = { ...state, timeline: migrateSnapshotsToTimeline(state) };
  const migratedRotationTimeline = migrateLegacyTimelineRotations(state.timeline);
  if (migratedRotationTimeline) state = { ...state, timeline: migratedRotationTimeline };
  // 旧快照/单快照没有多选/孤立集合：从单选字段补一份。
  // 注意 deserializeState 会带出空数组，因此空数组也要从 selectedPartId 补，
  // 否则刷新后 3D 有选中高亮但右栏显示空面板。
  if (!Array.isArray(state.selectedPartIds) || state.selectedPartIds.length === 0) {
    state.selectedPartIds =
      state.selectedPartId && state.parts?.[state.selectedPartId] ? [state.selectedPartId] : [];
  }
  if (!Array.isArray(state.isolatePartIds) || state.isolatePartIds.length === 0) {
    state.isolatePartIds =
      state.isolatePartId && state.parts?.[state.isolatePartId] ? [state.isolatePartId] : [];
  }
  state.multiSelect = false;
  state.bindCandidateIds = [];

  // 旧版本默认配色迁移：a=#FFDD00 / b=#2266FF / side=#00AA55 视为未自定义，
  // 将 B 面升级为本版新的低饱和蓝；用户自定义过的颜色保持不变。
  const rawColors = state.colors && typeof state.colors === 'object' ? state.colors : null;
  const legacyPalette =
    rawColors &&
    String(rawColors.a || '').toUpperCase() === '#FFDD00' &&
    String(rawColors.b || '').toUpperCase() === '#2266FF' &&
    String(rawColors.side || '').toUpperCase() === '#00AA55';
  if (legacyPalette) {
    state = { ...state, colors: { ...rawColors, b: '#7D9AC9' } };
  }
  if (state.parts && typeof state.parts === 'object') {
    const normalizedParts = {};
    for (const [id, part] of Object.entries(state.parts)) {
      normalizedParts[id] = part && typeof part === 'object' ? { ...part, visible: part.visible !== false } : part;
    }
    state = { ...state, parts: normalizedParts };
  }
  pruneOrphanGeometry(state);
  const storedThickness = Number(state.globalThickness);
  if (!Number.isFinite(storedThickness) || storedThickness < 0.1) {
    state = { ...state, globalThickness: 1 };
  } else if (storedThickness > 10) {
    state = { ...state, globalThickness: 10 };
  }
  state = {
    ...state,
    showNormals: state.showNormals !== false,
    showGrid: state.showGrid !== false,
    edgeColor: normalizeHexColor(state.edgeColor, '#1B254B'),
    edgeWidth: clampNumber(state.edgeWidth, 1, 8, 2),
    edgeOccludedOpacity: clampNumber(state.edgeOccludedOpacity, 0, 1, 0),
    edgeSmoothAngle: Math.round(clampNumber(state.edgeSmoothAngle, 0, 45, 10)),
    colors: {
      a: normalizeHexColor(state.colors && state.colors.a, DEFAULT_COLORS.a),
      b: normalizeHexColor(state.colors && state.colors.b, DEFAULT_COLORS.b),
      side: normalizeHexColor(state.colors && state.colors.side, DEFAULT_COLORS.side),
    },
  };
  if (!Array.isArray(state.draftOpenChains)) {
    state = { ...state, draftOpenChains: [] };
  }
  ensureDraftInfo(state);

  let listeners = new Set();
  let saveTimer = null;

  // —— 撤销 / 重做：仅记录文档状态，最多 20 步；连续拖动 400ms 内合并为一步 ——
  const history = {
    past: [],
    future: [],
    lastAt: 0,
    lastGroup: null,
    limit: 20,
  };

  function cloneForHistory(value) {
    try {
      if (typeof structuredClone === 'function') return structuredClone(value);
    } catch {
      /* fall through */
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return cloneState(value);
    }
  }

  function historyStatus() {
    return {
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      undoCount: history.past.length,
      redoCount: history.future.length,
    };
  }

  let historySeq = 0;
/** 保证每次调用都独立成一步撤销（不受 450ms 合并窗口影响）。 */
function nextHistoryGroup(prefix) {
  historySeq += 1;
  return prefix + '-' + Date.now() + '-' + historySeq;
}

function recordHistory(options = {}) {
    if (options.history === false) return;
    const now = Date.now();
    const group = typeof options.historyGroup === 'string' ? options.historyGroup : null;
    // 只有“同一组”操作才在 450ms 内合并；唯一组（nextHistoryGroup）永不与
    // 前后其它操作合并，否则撤销会吞掉上一步。
    const merged = history.lastAt > 0 && now - history.lastAt < 450 && group === history.lastGroup;
    if (!merged) {
      history.past.push(cloneForHistory(state));
      if (history.past.length > history.limit) history.past.shift();
    }
    history.future.length = 0;
    history.lastAt = now;
    history.lastGroup = group;
  }

  function clearHistory() {
    history.past.length = 0;
    history.future.length = 0;
    history.lastAt = 0;
    history.lastGroup = null;
  }

  function resetDocumentState(statusText) {
    clearHistory();
    try {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    const fresh = createState();
    fresh.showNormals = true;
    fresh.showGrid = fresh.showGrid !== false;
    fresh.colors = { ...DEFAULT_COLORS, ...(fresh.colors || {}) };
    fresh.status = statusText;
    emit(fresh);
  }

  function emit(next) {
    state = next;
    for (const fn of listeners) {
      try {
        fn(state);
      } catch (err) {
        console.error('[paper-fold] store subscriber failed', err);
      }
    }
  }

  /** 草稿几何签名：只有它变化时才重算推断（hover/橡皮筋不重算）。 */
  function draftSignature(s) {
    return JSON.stringify([
      s.drawPoints || [],
      s.drawContours || [],
      s.draftOpenChains || [],
      s.selectedGuideVertexIds || [],
      s.selectedGuideEdgeIds || [],
      s.excludedGuideEdgeIds || [],
    ]);
  }

  function computePendingDerived(draft) {
    const auto = buildDraftAutoLoops(draft);
    draft.inferredRings = auto.rings;
    draft.inferredEdgeIds = auto.edgeIds;
    // 「即将生成」的统一口径：预览环 + 草稿环去重后按 even-odd 分组。
    // 面板零件数、画面编号、commit 分组都用这一份。
    const pendingRings = uniqueRings(auto.rings, draft.draftInfo && Array.isArray(draft.draftInfo.rings) ? draft.draftInfo.rings : []);
    draft.pendingRings = pendingRings;
    try {
      draft.pendingPartGroups = evenOddRings(pendingRings);
    } catch {
      draft.pendingPartGroups = [];
    }
  }

  function ensureDraftInfo(draft) {
    const signature = draftSignature(draft);
    if (draft.draftInfo && draft.draftInfoSig === signature) {
      if (!Array.isArray(draft.pendingPartGroups)) computePendingDerived(draft);
      return;
    }
    draft.draftInfo = buildDraftInfo(draft);
    // 框选/取边后自动推断：候选只来自当前草稿里的参考边（擦除/删除后自动重算）。
    // 预览字段是派生状态，不持久化。
    computePendingDerived(draft);
    draft.draftInfoSig = signature;
  }

  function update(mutator) {
    const draft = cloneState(state);
    mutator(draft);
    ensureDraftInfo(draft);
    emit(draft);
  }

  function scheduleSave() {
    if (saveTimer != null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow();
    }, 250);
  }

  function saveNow() {
    if (saveTimer != null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      const data = serializeState(state);
      data.storageVersion = STORAGE_VERSION;
      data.showNormals = state.showNormals !== false;
      // 磁盘后端是唯一权威存储；有 http 持久化时绝不写浏览器项目副本。
      if (!persistence || persistence.kind !== 'http') {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(data));
      }
      if (persistence && typeof persistence.save === 'function') {
        return persistence.save(data).catch((err) => {
          console.error(tr('[paper-fold] 磁盘保存失败'), err);
        });
      }
    } catch (err) {
      console.error(tr('[paper-fold] 保存失败'), err);
    }
    return Promise.resolve();
  }
  if (migratedRotationTimeline) saveNow();

  /** 修改拓扑/参数并触发保存。history:false 用于播放头/关键帧预览等非文档编辑。 */
  function edit(mutator, options = {}) {
    recordHistory(options);
    update(mutator);
    scheduleSave();
  }

  function status(text) {
    update((s) => {
      s.status = text;
    });
  }

  function selectedPart(s) {
    return s.selectedPartId ? s.parts[s.selectedPartId] || null : null;
  }

  /** 可见零件才允许选择：自身或任一祖先隐藏都不可选、不可操作。 */
  function selectablePart(s, id) {
    const part = s && s.parts ? s.parts[id] : null;
    if (!part) return false;
    // 步骤工作区由舞台集合控制可见性，交给 scene 的 stage override 决定拾取。
    if (s.workspace === 'steps') return true;
    return isPartVisibleInTree(s.parts, id);
  }

  /**
   * 隐藏某零件后：把它和整棵子树从选择 / 孤立 / 编辑范围 / 自由手柄里清掉。
   * 只动瞬态引用，不改任何子件的 `visible`，所以「显示回去」时子件保持各自原状态。
   */
  function clearHiddenSubtreeRefs(s, rootId) {
    const subtree = new Set([rootId, ...descendants(s.parts, rootId)]);
    if (s.mode === 'edit' && s.editScopePartId && subtree.has(s.editScopePartId)) {
      s.mode = 'select';
      s.editSelection = null;
      s.editHover = null;
      s.editScopePartId = null;
    }
    s.selectedPartIds = (s.selectedPartIds || []).filter((id) => !subtree.has(id));
    if (s.selectedPartId && subtree.has(s.selectedPartId)) {
      s.selectedPartId = s.selectedPartIds.length > 0 ? s.selectedPartIds[s.selectedPartIds.length - 1] : null;
    }
    s.isolatePartIds = (s.isolatePartIds || []).filter((id) => !subtree.has(id));
    if (s.isolatePartId && subtree.has(s.isolatePartId)) {
      s.isolatePartId = s.isolatePartIds.length === 1 ? s.isolatePartIds[0] : null;
    }
    if (s.freeGizmoPartId && subtree.has(s.freeGizmoPartId)) s.freeGizmoPartId = null;
    if (s.mode === 'bindParent') refreshBindCandidates(s);
  }

  function selectionList(s) {
    const ids = Array.isArray(s.selectedPartIds) ? s.selectedPartIds : [];
    const out = [];
    for (const id of ids) {
      if (selectablePart(s, id) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  function syncSelection(s, preferred) {
    const ids = selectionList(s);
    s.selectedPartIds = ids;
    if (preferred && ids.includes(preferred)) s.selectedPartId = preferred;
    else if (s.selectedPartId && ids.includes(s.selectedPartId)) s.selectedPartId = s.selectedPartId;
    else s.selectedPartId = ids.length > 0 ? ids[ids.length - 1] : null;
    if (!s.selectedPartId) s.selectedEdgeIds = [];
    return s.selectedPartIds;
  }

  function selectionIds() {
    return selectionList(state);
  }

  function setSelectionInternal(s, ids) {
    const next = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      if (selectablePart(s, id) && !next.includes(id)) next.push(id);
    }
    s.selectedPartIds = next;
    s.selectedPartId = next.length > 0 ? next[next.length - 1] : null;
    s.selectedEdgeIds = [];
    if (s.freeGizmoPartId && !next.includes(s.freeGizmoPartId)) s.freeGizmoPartId = null;
    if (s.mode === 'bindParent') refreshBindCandidates(s);
    // 孤立集合随选择变化：选择多个时保留为多选孤立，单选沿用原语义
    return next;
  }

  function setFoldStepInternal(s, partId, step) {
    const part = s.parts[partId];
    if (!part) return false;
    const next = clampFoldStep(step, s.globalStep);
    if (next === part.foldStep) return false;
    s.parts[partId] = { ...part, foldStep: next };
    return true;
  }

  function bindErrorText(code, t) {
    return t || code;
  }

  const actions = {
    // —— 视图 / 工具 ——
    setView(view) {
      if (view !== '2d' && view !== '3d') return;
      // 兼容旧调用：3D 默认进入自由模式，动画模式通过 setWorkspace 进入。
      edit((s) => {
        switchWorkspaceInDraft(s, view === '2d' ? 'drawing' : 'free');
      }, { history: false });
    },
    setWorkspace(workspace) {
      if (!['drawing', 'free', 'animation', 'steps'].includes(workspace)) {
        return { ok: false, error: 'bad-workspace' };
      }
      edit((s) => {
        switchWorkspaceInDraft(s, workspace);
      }, { history: false });
      return { ok: true, workspace };
    },
    setMode(mode) {
      const allowed = ['select', 'draw', 'edit', 'selectPoints', 'erase', 'assignHinge', 'bindParent', 'assemble', 'followTarget', 'fold', 'calibrate', 'measure'];
      if (!allowed.includes(mode)) return;
      edit((s) => {
        if (mode !== 'draw' && s.drawResume) {
          s.drawPoints = [];
          s.drawResume = null;
          s.drawPreview = null;
        }
        s.mode = mode;
        if (mode === 'edit') {
          s.editScopePartId = s.selectedPartId || null;
        } else {
          s.editHover = null;
          s.editSelection = null;
          s.editScopePartId = null;
        }
        s.editInsertPreview = null;
        s.editEdgeHover = null;
        s.editEdgeSelection = null;
        if (mode !== 'bindParent') s.bindParentId = null;
        if (mode !== 'assemble') s.assembleRebindPrompt = null;
        if (mode !== 'followTarget') s.followFollowerIds = [];
        if (mode === 'bindParent') {
          s.bindParentId = null;
          refreshBindCandidates(s);
        }
        // 切换工具时清理上一模式的吸附/悬停标记，避免残留橘点
        s.snapVertexId = null;
        s.drawSnapType = null;
        s.drawPreview = null;
        s.hoverVertexId = null;
        s.hoverEdgeId = null;
        s.hoverPartId = null;
        if (mode !== 'calibrate') {
          s.calibrationPoints = [];
          s.calibrationHover = null;
        }
        if (mode !== 'measure') {
          s.measurePoints = [];
          s.measurePointSnaps = [];
          s.measureHover = null;
          s.measureHoverSnap = null;
          s.measureHoverEdgeId = null;
        }
        s.status = modeHint(mode) || s.status;
      }, { history: false });
    },
    /** 进入尺寸校准：图纸视图选两点并输入真实距离。 */
    startCalibration() {
      if (state.view !== '2d') return { ok: false, error: 'need-2d' };
      edit((s) => {
        s.mode = 'calibrate';
        s.calibrationPoints = [];
        s.calibrationHover = null;
        s.snapVertexId = null;
        s.drawPreview = null;
        s.hoverVertexId = null;
        s.hoverEdgeId = null;
        s.hoverPartId = null;
        s.status = tr('尺寸校准：点击第一个点（可吸附顶点/线段）');
      });
      return { ok: true };
    },
    /** 进入测量：图纸视图点击两点，自动吸附零件端点/边线。 */
    startMeasure() {
      if (state.view !== '2d') return { ok: false, error: 'need-2d' };
      update((s) => {
        s.mode = 'measure';
        s.measurePoints = [];
        s.measurePointSnaps = [];
        s.measureHover = null;
        s.measureHoverSnap = null;
        s.measureHoverEdgeId = null;
        s.snapVertexId = null;
        s.drawPreview = null;
        s.hoverVertexId = null;
        s.hoverEdgeId = null;
        s.hoverPartId = null;
        s.status = tr('测量：点击第一个点（自动吸附零件端点/边线）');
      });
      return { ok: true };
    },
    addMeasurePoint(point, snapType = null, snapId = null) {
      if (state.mode !== 'measure') return { ok: false, error: 'not-measuring' };
      if (!isFinitePoint(point)) return { ok: false, error: 'bad-point' };
      const points = Array.isArray(state.measurePoints) ? state.measurePoints : [];
      const snaps = Array.isArray(state.measurePointSnaps) ? state.measurePointSnaps : [];
      const next = points.length >= 2
        ? [[point[0], point[1]]]
        : points.concat([[point[0], point[1]]]);
      const nextSnaps = points.length >= 2
        ? [snapType || null]
        : snaps.concat([snapType || null]);
      update((s) => {
        s.measurePoints = next;
        s.measurePointSnaps = nextSnaps;
        s.measureHover = null;
        s.measureHoverSnap = null;
        s.measureHoverEdgeId = null;
        s.snapVertexId = snapType === 'vertex' ? (snapId || null) : null;
        if (next.length === 1) {
          s.status = tr('测量：点击第二个点');
        } else {
          const len = Math.hypot(next[1][0] - next[0][0], next[1][1] - next[0][1]);
          const real = s.calibrated === true && s.unit === 'mm';
          s.status = tr`测量：${len.toFixed(2)} ${real ? 'mm' : '模型单位（未校准）'}`;
        }
      });
      return { ok: true, points: next };
    },
    setMeasureHover(point, snapType = null, edgeId = null) {
      if (state.mode !== 'measure') return;
      const p = isFinitePoint(point) ? [point[0], point[1]] : null;
      const nextSnap = p && (snapType === 'vertex' || snapType === 'edge') ? snapType : null;
      const nextEdge = nextSnap === 'edge' ? (edgeId || null) : null;
      const prev = state.measureHover;
      if (
        (p === null && prev === null) ||
        (p && prev && p[0] === prev[0] && p[1] === prev[1] &&
          nextSnap === (state.measureHoverSnap || null) &&
          nextEdge === (state.measureHoverEdgeId || null))
      ) return;
      update((s) => {
        s.measureHover = p;
        s.measureHoverSnap = nextSnap;
        s.measureHoverEdgeId = nextEdge;
      });
    },
    cancelMeasure() {
      if (state.mode !== 'measure' && !(state.measurePoints || []).length) return { ok: true };
      update((s) => {
        s.mode = 'select';
        s.measurePoints = [];
        s.measurePointSnaps = [];
        s.measureHover = null;
        s.measureHoverSnap = null;
        s.measureHoverEdgeId = null;
        s.snapVertexId = null;
        s.status = tr('已取消测量');
      });
      return { ok: true };
    },

    /** 校准取点：最多两点；第二点后由 UI 弹窗输入真实距离。 */
    addCalibrationPoint(point, snapVertexId = null) {
      if (state.mode !== 'calibrate') return { ok: false, error: 'not-calibrating' };
      if (!isFinitePoint(point)) return { ok: false, error: 'bad-point' };
      const points = Array.isArray(state.calibrationPoints) ? state.calibrationPoints : [];
      if (points.length >= 2) return { ok: false, error: 'already-two' };
      const next = points.concat([[point[0], point[1]]]);
      edit((s) => {
        s.calibrationPoints = next;
        s.calibrationHover = null;
        s.snapVertexId = snapVertexId || null;
        s.status =
          next.length === 1
            ? tr('尺寸校准：点击第二个点')
            : tr('尺寸校准：请输入这两点的真实距离');
      });
      return { ok: true, points: next };
    },
    setCalibrationHover(point) {
      if (state.mode !== 'calibrate') return;
      const p = isFinitePoint(point) ? [point[0], point[1]] : null;
      const prev = state.calibrationHover;
      if ((p === null && prev === null) || (p && prev && p[0] === prev[0] && p[1] === prev[1])) return;
      update((s) => {
        s.calibrationHover = p;
      });
    },
    cancelCalibration() {
      if (state.mode !== 'calibrate' && !(state.calibrationPoints || []).length) return { ok: true };
      update((s) => {
        s.mode = 'select';
        s.calibrationPoints = [];
        s.calibrationHover = null;
        s.snapVertexId = null;
        s.status = tr('已取消尺寸校准');
      });
      return { ok: true };
    },
    /** 输入真实距离后整体缩放；以世界原点为 anchor，厚度同比缩放。 */
    applyCalibration(realDistance, unit = 'cm', target = 'model') {
      if (state.mode !== 'calibrate') return { ok: false, error: 'not-calibrating' };
      const points = Array.isArray(state.calibrationPoints) ? state.calibrationPoints : [];
      if (points.length !== 2 || !isFinitePoint(points[0]) || !isFinitePoint(points[1])) {
        return { ok: false, error: 'need-two-points' };
      }
      const measured = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
      if (!(measured > 1e-9)) return { ok: false, error: 'zero-distance' };
      const unitFactor = CALIBRATION_UNIT_TO_MM[unit];
      if (!unitFactor) return { ok: false, error: 'bad-unit' };
      const realMm = Number(realDistance) * unitFactor;
      if (!Number.isFinite(realMm) || !(realMm > 0)) return { ok: false, error: 'bad-distance' };
      const factor = realMm / measured;
      if (!(factor >= CALIBRATION_MIN_FACTOR && factor <= CALIBRATION_MAX_FACTOR)) {
        return { ok: false, error: 'factor-out-of-range' };
      }
      // 缩放对象由界面显式选择：
      //  - model：只缩图纸/零件，参考层保持原样；
      //  - reference：只缩参考层（参考线/PNG），零件与单位不动；
      //  - both：图纸 + 参考层一起换算（保持两者相对关系）。
      const scaleTarget = target === 'reference' ? 'reference' : target === 'both' ? 'both' : 'model';
      if (scaleTarget !== 'model' && !hasReferenceLayer(state)) {
        return { ok: false, error: 'no-reference' };
      }
      // 世界原点固定：保证缩放前后相机绕世界原点旋转的视觉中心不变。
      const anchor = [0, 0];
      // 只缩参考层时围绕参考层自身中心缩放，视觉上更稳定。
      const referenceAnchor = scaleTarget === 'reference' ? referencePivot(state) : anchor;
      edit((s) => {
        if (scaleTarget === 'reference') {
          scaleReferenceLayer(s, factor, referenceAnchor);
          s.status = tr`参考图校准完成：参考图缩放 ×${factor.toFixed(4)}（${realMm.toFixed(2)} mm），零件与模型单位未改动`;
        } else {
          scaleModel(s, factor, anchor, { skipReference: scaleTarget === 'model' });
          s.status = scaleTarget === 'both'
            ? tr`尺寸校准完成：图纸与参考层一起缩放 ×${factor.toFixed(4)}（${realMm.toFixed(2)} mm），厚度同步换算`
            : tr`尺寸校准完成：${realMm.toFixed(2)} mm，缩放 ×${factor.toFixed(4)}（参考层未改动）；厚度已按比例换算`;
        }
        s.mode = 'select';
        s.calibrationPoints = [];
        s.calibrationHover = null;
        s.snapVertexId = null;
      });
      return { ok: true, factor, realMm, measured, target: scaleTarget };
    },

    // —— 时间轴 ——
    /** 在指定时间记录根装配组三通道 + 当前镜头。 */
    recordTimelineKey(time, rootPartId, camera = null) {
      if (!rootPartId || !state.parts || !state.parts[rootPartId]) {
        return { ok: false, error: 'no-root' };
      }
      const root = state.parts[rootPartId];
      if (root.parentId) return { ok: false, error: 'not-root' };
      const at = Math.max(0, Math.min(state.timeline.duration, Number(time) || 0));
      const captured = captureRootTimelineValues(state, rootPartId);
      if (!captured) return { ok: false, error: 'no-root' };
      edit((s) => {
        const timeline = normalizeTimeline(s.timeline);
        const track = ensureRootTimelineTrack(timeline, rootPartId);
        if (Object.keys(captured.pose).length > 0) {
          upsertTimelineKey(track.channels.pose, at, captured.pose, 'pose');
        }
        upsertTimelineKey(track.channels.position, at, captured.position, 'position');
        upsertTimelineKey(track.channels.rotation, at, captured.rotation, 'rotation');
        const cam = normalizeTimelineCamera(camera);
        if (cam) {
          const cameraTrack = ensureCameraTimelineTrack(timeline);
          upsertTimelineKey(cameraTrack.channels.camera, at, cam, 'camera');
        }
        s.timeline = normalizeTimeline(timeline);
        s.status = tr`已记录关键帧 @ ${at.toFixed(2)}s`;
      });
      return { ok: true, time: at };
    },

    /** 在指定时间给所有根装配组记录姿态/位置/旋转，并记录当前镜头。 */
    addTimelineKeyAll(time, camera = null) {
      const at = Math.max(0, Math.min(state.timeline.duration, Number(time) || 0));
      let count = 0;
      let rootCount = 0;
      edit((s) => {
        const timeline = normalizeTimeline(s.timeline);
        const rootIds = Object.keys(s.parts || {}).filter((id) => {
          const part = s.parts[id];
          return part && !part.parentId;
        });
        for (const rootId of rootIds) {
          const captured = captureRootTimelineValues(s, rootId);
          if (!captured) continue;
          const track = ensureRootTimelineTrack(timeline, rootId);
          if (Object.keys(captured.pose).length > 0) {
            upsertTimelineKey(track.channels.pose, at, captured.pose, 'pose');
            count += 1;
          }
          upsertTimelineKey(track.channels.position, at, captured.position, 'position');
          upsertTimelineKey(track.channels.rotation, at, captured.rotation, 'rotation');
          count += 2;
          rootCount += 1;
        }
        const cam = normalizeTimelineCamera(camera);
        if (cam) {
          const cameraTrack = ensureCameraTimelineTrack(timeline);
          upsertTimelineKey(cameraTrack.channels.camera, at, cam, 'camera');
          count += 1;
        }
        s.timeline = normalizeTimeline(timeline);
        s.status = tr`已添加关键帧 @ ${at.toFixed(2)}s（${rootCount} 个装配组${cam ? ' + 镜头' : ''}）`;
      });
      return { ok: true, time: at, count, roots: rootCount };
    },

    /** 单通道记录（轨道头部的小菱形按钮）。 */
    recordTimelineChannel(rootPartId, channel, time) {
      if (!['pose', 'position', 'rotation'].includes(channel)) return { ok: false, error: 'bad-channel' };
      if (!rootPartId || !state.parts || !state.parts[rootPartId]) return { ok: false, error: 'no-root' };
      const root = state.parts[rootPartId];
      if (root.parentId) return { ok: false, error: 'not-root' };
      const captured = captureRootTimelineValues(state, rootPartId);
      if (!captured) return { ok: false, error: 'no-root' };
      if (channel === 'pose' && Object.keys(captured.pose).length === 0) {
        return { ok: false, error: 'no-hinges' };
      }
      const at = Math.max(0, Math.min(state.timeline.duration, Number(time) || 0));
      edit((s) => {
        const timeline = normalizeTimeline(s.timeline);
        const track = ensureRootTimelineTrack(timeline, rootPartId);
        upsertTimelineKey(track.channels[channel], at, captured[channel], channel);
        s.timeline = normalizeTimeline(timeline);
        s.status = tr`已记录${channel}关键帧 @ ${at.toFixed(2)}s`;
      });
      return { ok: true, time: at };
    },

    /** 单独记录镜头关键帧。 */
    recordTimelineCameraKey(time, camera) {
      const cam = normalizeTimelineCamera(camera);
      if (!cam) return { ok: false, error: 'bad-camera' };
      const at = Math.max(0, Math.min(state.timeline.duration, Number(time) || 0));
      edit((s) => {
        const timeline = normalizeTimeline(s.timeline);
        const track = ensureCameraTimelineTrack(timeline);
        upsertTimelineKey(track.channels.camera, at, cam, 'camera');
        s.timeline = normalizeTimeline(timeline);
        s.status = tr`已记录镜头关键帧 @ ${at.toFixed(2)}s`;
      });
      return { ok: true, time: at };
    },

    /** 把某轨道某时间点的关键帧组复制到当前工作姿态（不写入时间轴）。 */
    applyTimelineGroupToCurrent(trackId, time) {
      const timeline = normalizeTimeline(state.timeline);
      const track = timeline.tracks.find((item) => item.id === trackId);
      if (!track || !track.channels) return { ok: false, error: 'not-found' };
      const at = Number(time) || 0;
      const keysAt = {};
      for (const channel of Object.keys(track.channels)) {
        const channelData = track.channels[channel];
        const key = channelData && Array.isArray(channelData.keys)
          ? channelData.keys.find((item) => Math.abs(item.time - at) < TIMELINE_KEY_TIME_EPS)
          : null;
        if (key) keysAt[channel] = key.value;
      }
      if (Object.keys(keysAt).length === 0) return { ok: false, error: 'no-keys' };
      if (track.type === 'camera') {
        return { ok: true, camera: keysAt.camera || null };
      }
      const rootId = track.rootPartId;
      const rootPart = state.parts ? state.parts[rootId] : null;
      if (!rootPart) return { ok: false, error: 'no-root' };
      edit((s) => {
        const root = s.parts[rootId];
        if (!root) return;
        if (keysAt.pose) {
          for (const id of Object.keys(keysAt.pose)) {
            const part = s.parts[id];
            if (!part) continue;
            s.parts[id] = {
              ...part,
              foldStep: clampFoldStep(keysAt.pose[id], s.globalStep),
            };
          }
        }
        const current = decomposeFreeMatrix(root.freeMatrix);
        const position = keysAt.position || current.position;
        const rotation = keysAt.rotation || current.rotation;
        s.parts[rootId] = {
          ...s.parts[rootId],
          freeMatrix: normalizeFreeMatrix(composeFreeMatrix(position, rotation)),
        };
        s.status = tr`已载入关键帧到当前姿态 @ ${at.toFixed(2)}s`;
      }, { history: false });
      return { ok: true };
    },

    /** 只把某轨道某通道的关键帧数据复制到当前姿态（不写入时间轴）。 */
    applyTimelineChannelToCurrent(trackId, channel, time) {
      const timeline = normalizeTimeline(state.timeline);
      const track = timeline.tracks.find((item) => item.id === trackId);
      const channelData = track && track.channels ? track.channels[channel] : null;
      if (!channelData) return { ok: false, error: 'not-found' };
      const at = Number(time) || 0;
      const key = Array.isArray(channelData.keys)
        ? channelData.keys.find((item) => Math.abs(item.time - at) < TIMELINE_KEY_TIME_EPS)
        : null;
      if (!key) return { ok: false, error: 'no-key' };
      if (track.type === 'camera') {
        return { ok: true, camera: channel === 'camera' ? key.value : null };
      }
      const rootId = track.rootPartId;
      const rootPart = state.parts ? state.parts[rootId] : null;
      if (!rootPart) return { ok: false, error: 'no-root' };
      edit((s) => {
        const root = s.parts[rootId];
        if (!root) return;
        if (channel === 'pose' && key.value && typeof key.value === 'object') {
          for (const id of Object.keys(key.value)) {
            const part = s.parts[id];
            if (!part) continue;
            s.parts[id] = {
              ...part,
              foldStep: clampFoldStep(key.value[id], s.globalStep),
            };
          }
        } else if (channel === 'position' || channel === 'rotation') {
          const current = decomposeFreeMatrix(root.freeMatrix);
          const position = channel === 'position' ? key.value : current.position;
          const rotation = channel === 'rotation' ? key.value : current.rotation;
          s.parts[rootId] = {
            ...s.parts[rootId],
            freeMatrix: normalizeFreeMatrix(composeFreeMatrix(position, rotation)),
          };
        }
        s.status = tr`已套用${channel === 'pose' ? '铰链' : channel === 'position' ? '位置' : channel === 'rotation' ? '旋转' : '镜头'}关键帧到当前姿态 @ ${at.toFixed(2)}s`;
      }, { history: false });
      return { ok: true };
    },

    deleteTimelineKey(trackId, channel, keyId) {
      const timeline = normalizeTimeline(state.timeline);
      const track = timeline.tracks.find((item) => item.id === trackId);
      const channelData = track && track.channels ? track.channels[channel] : null;
      if (!channelData) return { ok: false, error: 'not-found' };
      const index = channelData.keys.findIndex((key) => key.id === keyId);
      if (index < 0) return { ok: false, error: 'not-found' };
      edit((s) => {
        const next = normalizeTimeline(s.timeline);
        const target = next.tracks.find((item) => item.id === trackId);
        const targetChannel = target && target.channels ? target.channels[channel] : null;
        if (targetChannel) targetChannel.keys = targetChannel.keys.filter((key) => key.id !== keyId);
        s.timeline = next;
        s.status = tr('已删除关键帧');
      });
      return { ok: true };
    },

    deleteTimelineTrack(trackId) {
      const timeline = normalizeTimeline(state.timeline);
      const track = (timeline.tracks || []).find((item) => item.id === trackId);
      if (!track) return { ok: false, error: 'not-found' };
      edit((s) => {
        const next = normalizeTimeline(s.timeline);
        if (track.type === 'camera') {
          // 镜头轨道是固定轨道：删除只清空它的关键帧，不删除轨道本身。
          const cameraTrack = next.tracks.find((item) => item.id === trackId);
          if (cameraTrack && cameraTrack.channels) {
            for (const channel of Object.keys(cameraTrack.channels)) {
              cameraTrack.channels[channel].keys = [];
            }
          }
          s.timeline = normalizeTimeline(next);
          s.status = tr('已清空镜头轨道关键帧');
          return;
        }
        next.tracks = next.tracks.filter((item) => item.id !== trackId);
        s.timeline = next;
        s.status = tr('已删除轨道');
      });
      return { ok: true };
    },

    deleteTimelineKeys(items) {
      const list = Array.isArray(items) ? items.filter((item) => item && item.trackId && item.channel && item.keyId) : [];
      if (list.length === 0) return { ok: true, count: 0 };
      let count = 0;
      edit((s) => {
        const next = normalizeTimeline(s.timeline);
        const groups = new Map();
        for (const item of list) {
          const key = item.trackId + '\u0000' + item.channel;
          if (!groups.has(key)) groups.set(key, new Set());
          groups.get(key).add(item.keyId);
        }
        for (const [groupKey, ids] of groups) {
          const [trackId, channel] = groupKey.split('\u0000');
          const track = next.tracks.find((item) => item.id === trackId);
          const channelData = track && track.channels ? track.channels[channel] : null;
          if (!channelData || !Array.isArray(channelData.keys)) continue;
          const before = channelData.keys.length;
          channelData.keys = channelData.keys.filter((key) => !ids.has(key.id));
          count += before - channelData.keys.length;
        }
        s.timeline = normalizeTimeline(next);
        s.status = tr`已删除 ${count} 个关键帧`;
      });
      return { ok: true, count };
    },

    moveTimelineKey(trackId, channel, keyId, time) {
      const at = Math.max(0, Math.min(state.timeline.duration, Number(time) || 0));
      edit((s) => {
        const next = normalizeTimeline(s.timeline);
        const track = next.tracks.find((item) => item.id === trackId);
        const channelData = track && track.channels ? track.channels[channel] : null;
        const key = channelData && channelData.keys.find((item) => item.id === keyId);
        if (!key) return;
        key.time = at;
        s.timeline = normalizeTimeline(next);
        s.status = tr`已移动关键帧至 ${at.toFixed(2)}s`;
      });
      return { ok: true, time: at };
    },

    /** 批量移动关键帧（时间轴框选后整组拖动），一次进入历史。 */
    moveTimelineKeys(items) {
      const list = Array.isArray(items) ? items : [];
      if (list.length === 0) return { ok: true, count: 0 };
      let count = 0;
      edit((s) => {
        const next = normalizeTimeline(s.timeline);
        for (const item of list) {
          if (!item || !item.trackId || !item.channel || !item.keyId) continue;
          const track = next.tracks.find((entry) => entry.id === item.trackId);
          const channelData = track && track.channels ? track.channels[item.channel] : null;
          const key = channelData && Array.isArray(channelData.keys)
            ? channelData.keys.find((entry) => entry.id === item.keyId)
            : null;
          if (!key) continue;
          key.time = Math.max(0, Math.min(next.duration, Number(item.time) || 0));
          count += 1;
        }
        s.timeline = normalizeTimeline(next);
        s.status = tr`已移动 ${count} 个关键帧`;
      });
      return { ok: true, count };
    },

    setTimelineDuration(seconds) {
      const nextDuration = Math.min(3600, Math.max(0.1, Number(seconds) || 5));
      edit((s) => {
        s.timeline = normalizeTimeline({ ...s.timeline, duration: nextDuration });
        s.status = tr`时间轴时长 ${nextDuration.toFixed(1)}s`;
      });
      return { ok: true, duration: nextDuration };
    },

    /**
     * 把某个时间点的时间轴采样写回零件；镜头由 scene/UI 单独处理。
     * sourceTimeline 可传入步骤层编译的只读时间轴；options.visibility=false 时
     * 不把可见性写回文档（步骤预览用场景舞台覆盖恢复）。
     */
    applyTimelineTime(time, sourceTimeline = null, options = {}) {
      const timelineSource = sourceTimeline || state.timeline;
      const frame = sampleTimeline(timelineSource, time, state);
      edit((s) => {
        for (const id of Object.keys(frame.parts)) {
          const part = s.parts[id];
          if (!part) continue;
          const override = frame.parts[id];
          const next = { ...part };
          if (override.foldStep !== undefined) {
            next.foldStep = clampFoldStep(override.foldStep, s.globalStep);
          }
          if (override.freeMatrix) next.freeMatrix = normalizeFreeMatrix(override.freeMatrix);
          s.parts[id] = next;
        }
        if (frame.visibility && options.visibility !== false) {
          for (const rootId of Object.keys(frame.visibility)) {
            const root = s.parts[rootId];
            if (!root) continue;
            s.parts[rootId] = { ...root, visible: frame.visibility[rootId] !== false };
          }
        }
      }, { history: false });
      return { ok: true, frame };
    },

    /** 步骤层整体替换（增删改步骤由 UI 用纯函数算出新对象）。 */
    setStepAnimation(next, statusText = '') {
      edit((s) => {
        s.stepAnimation = normalizeStepAnimation(next, s);
        if (statusText) s.status = statusText;
      });
      return { ok: true, stepAnimation: state.stepAnimation };
    },

    /** 编辑选中步骤时的自动回写：不新增撤销步，由原姿态编辑的历史步负责恢复。 */
    updateStepAnimationLive(next) {
      edit((s) => {
        s.stepAnimation = normalizeStepAnimation(next, s);
      }, { history: false });
      return { ok: true };
    },

    /** 覆盖式导出：把完整时间轴一次性替换为编译结果，可撤销。 */
    replaceTimeline(nextTimeline) {
      edit((s) => {
        s.timeline = normalizeTimeline(nextTimeline);
        s.status = tr`已导出步骤到动画时间轴`;
      });
      return { ok: true, timeline: state.timeline };
    },

    /**
     * 把装配模式保存的 freePose 复制到当前动画姿态。
     * 默认只改当前姿态，不新增关键帧；显式 overwrite 且 trackId 有效时，
     * 只覆盖该轨道在 time 处已经存在的 pose/position/rotation 关键帧。
     */
    copyFreePoseToCurrent({ trackId = null, time = 0, overwrite = false } = {}) {
      if (state.workspace !== 'animation') return { ok: false, error: 'not-animation' };
      const freePose = state.freePose && typeof state.freePose === 'object' ? state.freePose : {};
      const entries = [];
      for (const id of state.partOrder || []) {
        const part = state.parts ? state.parts[id] : null;
        const pose = freePose[id];
        if (!part || !pose || typeof pose !== 'object') continue;
        entries.push({
          id,
          foldStep: clampFoldStep(pose.foldStep, state.globalStep),
          freeMatrix: normalizeFreeMatrix(pose.freeMatrix),
        });
      }
      if (entries.length === 0) return { ok: false, error: 'no-free-pose' };
      const duration = Number(state.timeline && state.timeline.duration);
      const at = Math.max(0, Math.min(Number.isFinite(duration) ? duration : 5, Number(time) || 0));
      const targetTrackId = typeof trackId === 'string' ? trackId : null;
      const overwritten = [];
      edit((s) => {
        for (const entry of entries) {
          const part = s.parts[entry.id];
          if (!part) continue;
          s.parts[entry.id] = {
            ...part,
            foldStep: entry.foldStep,
            freeMatrix: entry.freeMatrix,
          };
        }
        if (overwrite && targetTrackId) {
          const timeline = normalizeTimeline(s.timeline);
          const track = timeline.tracks.find((item) => item.id === targetTrackId);
          if (track && track.type === 'root') {
            const captured = captureRootTimelineValues(s, track.rootPartId);
            if (captured) {
              for (const channel of ['pose', 'position', 'rotation']) {
                const data = track.channels[channel];
                if (!data || !Array.isArray(data.keys)) continue;
                const key = data.keys.find((item) => Math.abs(item.time - at) < TIMELINE_KEY_TIME_EPS);
                if (!key) continue;
                key.value = channel === 'pose' ? captured.pose : captured[channel];
                overwritten.push(channel);
              }
              if (overwritten.length > 0) s.timeline = normalizeTimeline(timeline);
            }
          }
        }
        const label = (channel) => channel === 'pose' ? tr('铰链') : channel === 'position' ? tr('位置') : tr('旋转');
        s.status = overwritten.length > 0
          ? tr`已从装配复制姿态；覆盖 @ ${at.toFixed(2)}s 的 ${overwritten.map(label).join(' / ')} 关键帧`
          : tr('已从装配复制姿态；未新增关键帧');
      });
      return { ok: true, count: entries.length, overwritten, time: at };
    },

    // —— 快照（旧数据，仅供旧版本迁移/兼容） ——
    /** 保存当前所有零件的姿态快照；camera 为当前 3D 镜头姿态。 */
    saveSnapshot(camera = null) {
      const { scope, partId } = snapshotScopeForState(state);
      const poses = captureSnapshotPoses(state, scope, partId);
      if (Object.keys(poses).length === 0) return { ok: false, error: 'no-parts' };
      const baseName = snapshotBaseName(state, scope, partId);
      const name = scope === 'all'
        ? nextAllSnapshotName(state.snapshots)
        : uniqueSnapshotName(state.snapshots, baseName);
      const cameraPose = normalizeSnapshotCamera(camera);
      const snapshot = {
        id: `snap-${Date.now().toString(36)}-${(state.snapshots || []).length + 1}`,
        name,
        createdAt: Date.now(),
        scope,
        ...(scope !== 'all' && partId ? { partId } : {}),
        poses,
        ...(cameraPose ? { camera: cameraPose } : {}),
      };
      edit((s) => {
        s.snapshots = [...(s.snapshots || []), snapshot];
        s.status = tr`已保存${name}（${Object.keys(poses).length} 个零件）`;
      });
      return { ok: true, snapshot };
    },
    /** 用当前姿态覆盖已有快照；camera 省略时保留原镜头姿态。 */
    updateSnapshot(snapshotId, camera = undefined) {
      const snap = (state.snapshots || []).find((item) => item.id === snapshotId);
      if (!snap) return { ok: false, error: 'not-found' };
      const scope = snap.scope === 'node' || snap.scope === 'root' ? snap.scope : 'all';
      const poses = captureSnapshotPoses(state, scope, snap.partId);
      if (Object.keys(poses).length === 0) return { ok: false, error: 'no-parts' };
      const cameraPose = normalizeSnapshotCamera(camera);
      edit((s) => {
        s.snapshots = (s.snapshots || []).map((item) => {
          if (item.id !== snapshotId) return item;
          const next = { ...item, poses };
          if (camera !== undefined) {
            if (cameraPose) next.camera = cameraPose;
            else delete next.camera;
          }
          return next;
        });
        s.status = tr`已更新${snap.name}`;
      });
      return { ok: true };
    },
    /** 拖拽排序：把 snapshotId 移到 targetIndex。 */
    reorderSnapshot(snapshotId, targetIndex) {
      const list = [...(state.snapshots || [])];
      const index = list.findIndex((item) => item.id === snapshotId);
      if (index < 0) return { ok: false, error: 'not-found' };
      const target = Math.max(0, Math.min(list.length - 1, Math.round(Number(targetIndex) || 0)));
      if (target === index) return { ok: true, unchanged: true };
      const [item] = list.splice(index, 1);
      list.splice(target, 0, item);
      edit((s) => {
        s.snapshots = list;
        s.status = tr`已调整${item.name}顺序`;
      });
      return { ok: true, index: target };
    },
    setSnapshotDuration(seconds) {
      const next = normalizeSnapshotDuration(seconds);
      if (state.snapshotDuration === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.snapshotDuration = next;
        s.status = tr`快照切换时长 ${next.toFixed(2)}s`;
      });
      return { ok: true, value: next };
    },
    deleteSnapshot(snapshotId) {
      const snap = (state.snapshots || []).find((item) => item.id === snapshotId);
      if (!snap) return { ok: false, error: 'not-found' };
      edit((s) => {
        s.snapshots = (s.snapshots || []).filter((item) => item.id !== snapshotId);
        s.status = tr`已删除${snap.name}`;
      });
      return { ok: true };
    },
    /** 快照顺序调整：delta=-1 上移，+1 下移。 */
    moveSnapshot(snapshotId, delta) {
      const list = [...(state.snapshots || [])];
      const index = list.findIndex((item) => item.id === snapshotId);
      if (index < 0) return { ok: false, error: 'not-found' };
      const target = Math.max(0, Math.min(list.length - 1, index + Math.sign(Number(delta) || 0)));
      if (target === index) return { ok: true, unchanged: true };
      const [item] = list.splice(index, 1);
      list.splice(target, 0, item);
      edit((s) => {
        s.snapshots = list;
        s.status = tr`已调整${item.name}顺序`;
      });
      return { ok: true, index: target };
    },
    /** 把快照姿态精确写回 store（动画结束后由 UI 调用）。 */
    applySnapshotPose(snapshotId, activeKey = null) {
      const snap = (state.snapshots || []).find((item) => item.id === snapshotId);
      if (!snap) return { ok: false, error: 'not-found' };
      edit((s) => {
        for (const id of Object.keys(snap.poses || {})) {
          const part = s.parts ? s.parts[id] : null;
          const pose = snap.poses[id];
          if (!part || !pose) continue;
          s.parts[id] = {
            ...part,
            foldStep: clampFoldStep(pose.foldStep, s.globalStep),
            freeMatrix: normalizeFreeMatrix(pose.freeMatrix),
          };
        }
        // 动画模式：仅当该时间确实存在选中的“激活关键帧”时更新它；
        // 不创建缺失通道/关键帧。
        if (snap.scope !== 'node' && activeKey && activeKey.trackId && activeKey.channel) {
          const timeline = normalizeTimeline(s.timeline);
          const track = (timeline.tracks || []).find((item) => item.id === activeKey.trackId);
          const channel = track && track.channels ? track.channels[activeKey.channel] : null;
          const key = channel && Array.isArray(channel.keys)
            ? channel.keys.find((item) => Math.abs(item.time - Number(activeKey.time)) < TIMELINE_KEY_TIME_EPS)
            : null;
          if (key && track.type === 'root' && track.rootPartId) {
            const rootPose = snap.poses ? snap.poses[track.rootPartId] : null;
            if (activeKey.channel === 'pose') {
              const pose = {};
              for (const id of Object.keys(snap.poses || {})) {
                const part = s.parts[id];
                if (part) pose[id] = clampFoldStep(snap.poses[id].foldStep, s.globalStep);
              }
              key.value = pose;
            } else if ((activeKey.channel === 'position' || activeKey.channel === 'rotation') && rootPose) {
              const decomposed = decomposeFreeMatrix(rootPose.freeMatrix);
              key.value = activeKey.channel === 'position' ? decomposed.position : decomposed.rotation;
            }
            s.timeline = normalizeTimeline(timeline);
          }
        }
        s.status = tr`已切换到${snap.name}`;
      });
      return { ok: true };
    },

    /** 清除指定零件的铰链轴（不影响父子关系）。 */
    clearHinge(partId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      if (!part.hingeEdgeId) return { ok: true, unchanged: true };
      edit((s) => {
        s.parts[partId] = { ...s.parts[partId], hingeEdgeId: null };
        s.selectedEdgeIds = [];
        s.status = tr`已清除零件 ${partId} 的铰链轴`;
      });
      return { ok: true };
    },

    /** 绑定模式：记录第一个被点选的零件作为父零件（第二次点选即绑定）。 */
    setBindParent(partId) {
      update((s) => {
        const next = partId && s.parts[partId] ? partId : null;
        if (s.bindParentId === next) return;
        s.bindParentId = next;
        if (next) {
          const index = s.partOrder.indexOf(next);
          const name = index >= 0 ? `P${index + 1}` : next;
          s.status = tr`已选父零件 ${name}，点击画布或列表中的合法零件直接绑定`;
        } else {
          s.status = modeHint('bindParent');
        }
      });
    },
    /** 绘制模式：更新鼠标预览点与吸附顶点（null 清除）。 */
    setDrawPreview(point, snapVertexId = null, snapType = null) {
      const p = point && Number.isFinite(point[0]) && Number.isFinite(point[1]) ? [point[0], point[1]] : null;
      const snap = snapVertexId || null;
      const type = p && (snapType === 'vertex' || snapType === 'edge' || snapType === 'grid') ? snapType : null;
      const prev = state.drawPreview;
      if (
        (prev === null && p === null) ||
        (prev && p && prev[0] === p[0] && prev[1] === p[1] &&
          state.snapVertexId === snap && state.drawSnapType === type)
      ) {
        return;
      }
      update((s) => {
        s.drawPreview = p;
        s.snapVertexId = snap;
        s.drawSnapType = type;
      });
    },

    // —— 选择 / 悬停 ——
    selectPart(partId) {
      update((s) => {
        if (s.mode === 'edit' && s.editScopePartId && partId !== s.editScopePartId) {
          s.mode = 'select';
          s.editSelection = null;
          s.editHover = null;
          s.editScopePartId = null;
        }
        if (partId && !selectablePart(s, partId)) return;
        if (partId) {
          // 选中零件后草图隐藏，草稿的编辑高亮/选中也一并清掉。
          s.editSelection = null;
          s.editSelectionList = [];
          s.editHover = null;
          s.editInsertPreview = null;
          s.editEdgeHover = null;
          s.editEdgeSelection = null;
        }
        if (!partId) {
          // 多选模式下画布空白不清空；单选模式清空
          if (s.multiSelect) return;
          s.selectedPartIds = [];
          s.selectedPartId = null;
          s.selectedEdgeIds = [];
          return;
        }
        if (s.multiSelect) {
          const ids = selectionList(s);
          const index = ids.indexOf(partId);
          let next;
          if (index >= 0) {
            next = ids.filter((id) => id !== partId);
            setSelectionInternal(s, next);
          } else {
            next = ids.concat(partId);
            setSelectionInternal(s, next);
          }
          s.status = next.length > 0
            ? tr`已选择 ${next.length} 个零件`
            : tr('未选择零件');
          return;
        }
        if (s.selectedPartId === partId && s.selectedPartIds.length === 1) return;
        setSelectionInternal(s, [partId]);
        // 原有孤立跟随行为：选中其它零件时把孤立切换到该零件
        if (s.isolatePartIds.length > 0 && !s.isolatePartIds.includes(partId)) {
          s.isolatePartIds = [partId];
          s.isolatePartId = partId;
          s.selectedPartIds = [partId];
          s.selectedPartId = partId;
        }
      });
    },

    /** 外部选择一组零件（铰链列表等）：去重、只保留可见件。 */
    selectParts(ids, preferredId = null) {
      update((s) => {
        if (s.mode === 'edit' && s.editScopePartId && !(Array.isArray(ids) && ids.includes(s.editScopePartId))) {
          s.mode = 'select';
          s.editSelection = null;
          s.editHover = null;
          s.editScopePartId = null;
        }
        const next = [];
        for (const id of Array.isArray(ids) ? ids : []) {
          if (selectablePart(s, id) && !next.includes(id)) next.push(id);
        }
        if (next.length === 0) return;
        setSelectionInternal(s, next);
        if (preferredId && next.includes(preferredId)) s.selectedPartId = preferredId;
        if (next.length > 1) s.multiSelect = true;
        s.status = tr`已选择 ${next.length} 个绑定零件`;
      });
      return { ok: true };
    },

    /** 项目级 3D 模型整体平移；每次原点操作用一次历史记录。 */
    addWorldOffset(delta) {
      const d = normalizeWorldOffset(delta);
      if (d[0] === 0 && d[1] === 0 && d[2] === 0) return { ok: true, unchanged: true };
      edit((s) => {
        const current = normalizeWorldOffset(s.worldOffset);
        s.worldOffset = [
          current[0] + d[0],
          current[1] + d[1],
          current[2] + d[2],
        ];
        s.status = tr`已整体平移模型 (${d[0].toFixed(2)}, ${d[1].toFixed(2)}, ${d[2].toFixed(2)})`;
      }, { historyGroup: `world-offset-${Date.now()}-${Math.random()}` });
      return { ok: true, worldOffset: normalizeWorldOffset(state.worldOffset) };
    },

    /** 时间轴聚焦：无论多选模式都切成单个根零件；null 清空选择。 */
    selectPartExclusive(partId) {
      update((s) => {
        if (!partId) {
          s.selectedPartIds = [];
          s.selectedPartId = null;
          s.selectedEdgeIds = [];
          return;
        }
        if (!selectablePart(s, partId)) return;
        setSelectionInternal(s, [partId]);
        if (s.isolatePartIds.length > 0 && !s.isolatePartIds.includes(partId)) {
          s.isolatePartIds = [partId];
          s.isolatePartId = partId;
        }
      });
    },

    /** 多选模式开关；关闭多选时清空选择（产品确认）。 */
    setMultiSelect(on) {
      const enabled = on === true;
      if (state.multiSelect === enabled) return { ok: true, unchanged: true };
      edit((s) => {
        s.multiSelect = enabled;
        if (!enabled) {
          s.selectedPartIds = [];
          s.selectedPartId = null;
          s.selectedEdgeIds = [];
          s.status = tr('已切换到单选模式（选择已清空）');
        } else {
          s.selectedPartIds = s.selectedPartId && selectablePart(s, s.selectedPartId) ? [s.selectedPartId] : [];
          s.selectedPartIds = selectionList(s);
          s.status = tr('已切换到多选模式：点击零件切换选中');
        }
      }, { history: false });
      return { ok: true, value: enabled };
    },

    /** 显式清空选择（绑定成功等场景）。 */
    clearSelection() {
      if (state.selectedPartIds.length === 0 && !state.selectedPartId) return { ok: true, unchanged: true };
      edit((s) => {
        s.selectedPartIds = [];
        s.selectedPartId = null;
        s.selectedEdgeIds = [];
        s.status = tr('已清空选择');
      });
      return { ok: true };
    },

    setHover(next) {
      const partId = next?.partId ?? null;
      const edgeId = next?.edgeId ?? null;
      const vertexId = next?.vertexId ?? null;
      if (state.hoverPartId === partId && state.hoverEdgeId === edgeId && state.hoverVertexId === vertexId) return;
      update((s) => {
        s.hoverPartId = partId;
        s.hoverEdgeId = edgeId;
        s.hoverVertexId = vertexId;
      });
    },
    setStatus(text) {
      status(String(text ?? ''));
    },

    // —— 孤立（支持多选集合） ——
    setIsolate(partIds) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const input = Array.isArray(partIds) ? partIds : partIds ? [partIds] : [];
      update((s) => {
        const ids = [];
        for (const id of input) {
          if (selectablePart(s, id) && !ids.includes(id)) ids.push(id);
        }
        s.isolatePartIds = ids;
        s.isolatePartId = ids.length === 1 ? ids[0] : null;
        if (ids.length > 0) {
          setSelectionInternal(s, ids);
        }
        // 取消孤立时保留当前选择（产品确认）
        s.status = ids.length > 0
          ? tr`已孤立 ${ids.length} 个零件：仅显示选中集合`
          : tr('已解除孤立：恢复全场景显示');
      });
    },

    // —— 铰链轴 ——
    assignHinge(partId, edgeId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part) {
        status(tr('请先选中一个零件'));
        return { ok: false, error: 'no-part' };
      }
      if (!part.edgeIds.includes(edgeId)) {
        status(tr('铰链轴必须选自该零件自身的轮廓线段'));
        return { ok: false, error: 'not-own-edge' };
      }
      const seg = state.lineSegs[edgeId];
      if (!seg) {
        status(tr('线段不存在'));
        return { ok: false, error: 'no-seg' };
      }
      // 再次点击已指定的铰链边 → 取消指定
      if (part.hingeEdgeId === edgeId) {
        edit((s) => {
          s.parts[partId] = { ...s.parts[partId], hingeEdgeId: null };
          s.selectedEdgeIds = [];
          s.status = tr`已取消零件 ${partId} 的铰链轴指定`;
        });
        return { ok: true, cleared: true };
      }
      edit((s) => {
        const current = s.parts[partId];
        const keepFree = !!current && !current.parentId;
        const wasFollow = !!current && current.linkKind === 'follow';
        s.parts[partId] = {
          ...current,
          hingeEdgeId: edgeId,
          // 跟随 → 装配：按初始（图纸平铺）关系重置，而不是保留跟随时的 3D 相对姿态。
          linkKind: 'fold',
          baseMatrix: wasFollow ? matrixIdentity() : current.baseMatrix,
          foldStep: wasFollow ? 0 : current.foldStep,
          freeMatrix: keepFree ? normalizeFreeMatrix(current.freeMatrix) : null,
        };
        if (!keepFree && s.freeGizmoPartId === partId) s.freeGizmoPartId = null;
        s.selectedEdgeIds = [edgeId];
        // 指定完成即回静息态：选择不再占按钮，工具完成自动回到可点选状态。
        s.mode = 'select';
        s.status = tr`已指定铰链轴：${edgeId}（再点「指定铰链」可修改或取消）`;
      });
      return { ok: true };
    },

    // —— 父子绑定 ——
    bind(parentId, childId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const parts = state.parts;
      if (!parts[parentId] || !parts[childId]) {
        status(tr('绑定失败：零件不存在'));
        return { ok: false, error: 'no-part' };
      }
      if (parentId === childId) {
        status(tr('绑定失败：不能把零件绑定到自身'));
        return { ok: false, error: 'self' };
      }
      const check = canBind(parts, parentId, childId);
      if (!check.ok) {
        status(tr`绑定失败：${bindErrorText(check.error)}`);
        return check;
      }
      edit((s) => {
        const nextParts = attachChild(s.parts, parentId, childId);
        // 图纸模式绑定：子零件以“相对父零件摊平”作为初始姿态，归零自身折叠刻度
        s.parts = {
          ...nextParts,
          [childId]: { ...nextParts[childId], linkKind: 'fold', foldStep: 0, freeMatrix: null },
        };
        if (s.freeGizmoPartId === childId) s.freeGizmoPartId = null;
        s.bindParentId = null;
        s.selectedPartIds = [childId];
        s.selectedPartId = childId;
        s.status = tr`已绑定：${parentId} 是 ${childId} 的父零件（子零件折叠刻度已归零）`;
      });
      return { ok: true };
    },
    unbind(partId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part || !part.parentId) {
        status(tr('该零件没有父零件'));
        return { ok: false, error: 'no-parent' };
      }
      edit((s) => {
        s.parts = detachChild(s.parts, partId);
        s.status = tr`已解除 ${partId} 的父子绑定`;
      });
      return { ok: true };
    },

    /** 删除零件：自动解除父子关系（子零件成为根，父零件的 childrenIds 移除该项）。 */
    deletePart(partId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      const removedChildren = Object.values(state.parts)
        .filter((p) => p && p.parentId === partId)
        .map((p) => p.id);
      edit((s) => {
        for (const [id, p] of Object.entries(s.parts)) {
          if (!p || id === partId) continue;
          const next = { ...p };
          if (next.parentId === partId) next.parentId = null;
          if (Array.isArray(next.childrenIds) && next.childrenIds.includes(partId)) {
            next.childrenIds = next.childrenIds.filter((cid) => cid !== partId);
          }
          s.parts[id] = next;
        }
        delete s.parts[partId];
        // 删除该零件独占的线段（其他零件仍引用的共享边保留）
        let removedEdges = 0;
        for (const edgeId of part.edgeIds || []) {
          const usedByOther = Object.values(s.parts).some(
            (p) => p && Array.isArray(p.edgeIds) && p.edgeIds.includes(edgeId),
          );
          if (!usedByOther) {
            delete s.lineSegs[edgeId];
            removedEdges += 1;
          }
        }
        const pruned = pruneOrphanGeometry(s);
        s.partOrder = s.partOrder.filter((id) => id !== partId);
        s.selectedPartIds = (s.selectedPartIds || []).filter((id) => id !== partId);
        if (s.selectedPartId === partId || !s.selectedPartIds.includes(s.selectedPartId)) {
          s.selectedPartId = s.selectedPartIds.length > 0 ? s.selectedPartIds[s.selectedPartIds.length - 1] : null;
        }
        s.isolatePartIds = (s.isolatePartIds || []).filter((id) => id !== partId);
        if (s.isolatePartId === partId) s.isolatePartId = s.isolatePartIds.length === 1 ? s.isolatePartIds[0] : null;
        if (s.bindParentId === partId) s.bindParentId = null;
        if (s.freeGizmoPartId === partId) s.freeGizmoPartId = null;
        s.bindCandidateIds = (s.bindCandidateIds || []).filter((id) => id !== partId);
        s.selectedEdgeIds = [];
        if (s.hoverPartId === partId) {
          s.hoverPartId = null;
          s.hoverEdgeId = null;
          s.hoverVertexId = null;
        }
        const removedSegsTotal = removedEdges + pruned.removedSegs;
        const cleanup =
          removedSegsTotal + pruned.removedVerts > 0
            ? tr`；已清理 ${pruned.removedVerts} 个游离顶点、${removedSegsTotal} 条失效线段`
            : '';
        s.status =
          tr`已删除零件 ${partId}` +
          (removedChildren.length > 0
            ? tr`；其 ${removedChildren.length} 个子零件已解除父子关系`
            : '') +
          cleanup;
      });
      return { ok: true, removedChildren };
    },

    // —— 折叠刻度 ——
    setFoldStep(partId, step) {
      const part = state.parts[partId];
      if (!part) return;
      const clamped = clampFoldStep(step, state.globalStep);
      if (clamped === part.foldStep) {
        if (Math.round(step) !== clamped) {
          const limit = foldStepLimit(state.globalStep);
          const maxAngle = ((limit * 360) / state.globalStep).toFixed(1);
          status(tr`旋转刻度已钳位在 ±${limit}（对应 ±${maxAngle}°）`);
        }
        return;
      }
      const wasAvoided = isAvoidanceActive(state.parts, part, state.globalThickness, state.globalStep);
      edit((s) => {
        setFoldStepInternal(s, partId, clamped);
        const angle = (foldAngle(clamped, s.globalStep) * 180) / Math.PI;
        const current = s.parts[partId];
        const nowAvoided = isAvoidanceActive(s.parts, current, s.globalThickness, s.globalStep);
        const base = tr`折叠刻度 ${clamped}（${angle.toFixed(1)}°）`;
        if (nowAvoided) {
          const offset = avoidanceAxisOffset(current, s.globalThickness, s.globalStep);
          s.status = tr`${base}：厚度避让，向外偏移 ${offset.toFixed(2)}（±180° 时基准面间距 ${(2 * s.globalThickness).toFixed(2)}）`;
        } else if (wasAvoided) {
          s.status = tr`${base}：已恢复原 base 铰链轴`;
        } else {
          s.status = base;
        }
      });
    },
    bumpFold(partId, delta) {
      const part = state.parts[partId];
      if (!part) return;
      const step = Math.round(part.foldStep + Number(delta || 0));
      actions.setFoldStep(partId, step);
    },

    // —— 全局参数 ——
    /** 单零件透明度（0..1，默认 1）；不透明时使用共享材质。 */
    setPartOpacity(partId, value) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      const next = normalizePartOpacity(value);
      if ((part.opacity ?? 1) === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.parts[partId] = { ...s.parts[partId], opacity: next };
        s.status = tr`零件 ${partId} 透明度已设为 ${Math.round(next * 100)}%`;
      });
      return { ok: true, value: next };
    },


    /** 批量设置选中零件透明度。 */
    setSelectedOpacity(value) {
      const ids = selectionIds();
      if (ids.length === 0) return { ok: false, error: 'no-selection' };
      const next = normalizePartOpacity(value);
      edit((s) => {
        for (const id of ids) s.parts[id] = { ...s.parts[id], opacity: next };
        s.status = tr`已设置 ${ids.length} 个零件透明度 ${Math.round(next * 100)}%`;
      });
      return { ok: true, value: next, count: ids.length };
    },

    /** 批量把选中零件折叠到同一绝对角度（刻度）。 */
    setSelectedFoldStep(value) {
      const ids = selectionIds();
      if (ids.length === 0) return { ok: false, error: 'no-selection' };
      const step = Math.round(Number(value));
      if (!Number.isFinite(step)) return { ok: false, error: 'bad-step' };
      edit((s) => {
        for (const id of ids) setFoldStepInternal(s, id, step);
        const clamped = clampFoldStep(step, s.globalStep);
        s.status = tr`已将 ${ids.length} 个零件折叠到刻度 ${clamped}（${((foldAngle(clamped, s.globalStep) * 180) / Math.PI).toFixed(1)}°）`;
      });
      return { ok: true, step };
    },

    /** 批量折叠：对每个选中零件施加相同增量（多选拖拽/±按钮）。 */
    bumpSelectedFold(delta) {
      const ids = selectionIds();
      if (ids.length === 0) return { ok: false, error: 'no-selection' };
      const d = Math.trunc(Number(delta));
      if (!Number.isFinite(d) || d === 0) return { ok: true, unchanged: true };
      edit((s) => {
        for (const id of ids) {
          const part = s.parts[id];
          if (part) setFoldStepInternal(s, id, (Number(part.foldStep) || 0) + d);
        }
        s.status = tr`已将 ${ids.length} 个零件折叠刻度 ${d > 0 ? '+' : ''}${d}`;
      });
      return { ok: true, delta: d };
    },

    /** 删除当前选中集合。 */
    deleteSelectedParts() {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const ids = selectionIds();
      if (ids.length === 0) return { ok: false, error: 'no-selection' };
      for (const id of ids) actions.deletePart(id);
      return { ok: true, count: ids.length };
    },

    /** 零件编辑：在一条零件边上插入顶点（该边不能与其他零件共享）。 */
    insertPartVertexOnEdge(partId, edgeId, point) {
      const part = state.parts && state.parts[partId];
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!part || !seg || seg.guide === true) return { ok: false, error: 'bad-edge' };
      if (!Array.isArray(point)) return { ok: false, error: 'bad-point' };
      if (!Array.isArray(part.edgeIds) || !part.edgeIds.includes(edgeId)) {
        return { ok: false, error: 'edge-not-in-part' };
      }
      const shared = Object.values(state.parts).some(
        (p) => p && p.id !== partId && Array.isArray(p.edgeIds) && p.edgeIds.includes(edgeId),
      );
      if (shared) {
        status(tr('该边被多个零件共享，暂不支持插点'));
        return { ok: false, error: 'shared-edge' };
      }
      const va = state.vertices && state.vertices[seg.a];
      const vb = state.vertices && state.vertices[seg.b];
      if (!va || !vb || !isFinitePoint(va.pos) || !isFinitePoint(vb.pos)) {
        return { ok: false, error: 'bad-vertices' };
      }
      const near = (a, b) => nearPoint(a, b, 1e-6);
      let ringIndex = -1;
      let pointIndex = -1;
      let reversed = false;
      for (let ri = 0; ri < (part.rings || []).length && ringIndex < 0; ri += 1) {
        const ring = part.rings[ri];
        if (!Array.isArray(ring)) continue;
        for (let i = 0; i < ring.length; i += 1) {
          const p = ring[i];
          const q = ring[(i + 1) % ring.length];
          if (near(p, va.pos) && near(q, vb.pos)) {
            ringIndex = ri;
            pointIndex = i;
            reversed = false;
            break;
          }
          if (near(p, vb.pos) && near(q, va.pos)) {
            ringIndex = ri;
            pointIndex = i;
            reversed = true;
            break;
          }
        }
      }
      if (ringIndex < 0) {
        status(tr('找不到该边所属的环'));
        return { ok: false, error: 'ring-not-found' };
      }
      if (near(point, va.pos) || near(point, vb.pos)) return { ok: false, error: 'too-close' };
      let result = null;
      edit((s) => {
        const nextPart = s.parts[partId];
        const nextSeg = s.lineSegs[edgeId];
        if (!nextPart || !nextSeg) return;
        const vertexId = nextId(s, 'vertex').id;
        s.counters.vertex = (s.counters.vertex || 1) + 1;
        s.vertices[vertexId] = { id: vertexId, pos: [point[0], point[1]] };
        const segA = nextId(s, 'seg').id;
        s.counters.seg = (s.counters.seg || 1) + 1;
        s.lineSegs[segA] = { id: segA, a: nextSeg.a, b: vertexId };
        const segB = nextId(s, 'seg').id;
        s.counters.seg = (s.counters.seg || 1) + 1;
        s.lineSegs[segB] = { id: segB, a: vertexId, b: nextSeg.b };
        nextPart.edgeIds = nextPart.edgeIds.flatMap((id) => (id === edgeId ? [segA, segB] : [id]));
        nextPart.rings[ringIndex].splice(pointIndex + 1, 0, [point[0], point[1]]);
        if (nextPart.hingeEdgeId === edgeId) nextPart.hingeEdgeId = null;
        delete s.lineSegs[edgeId];
        s.selectedEdgeIds = (s.selectedEdgeIds || []).filter((id) => id !== edgeId);
        s.status = reversed ? tr('已在零件边上插入点') : tr('已在零件边上插入点');
        result = { ok: true, vertexId, edgeIds: [segA, segB] };
      }, { historyGroup: nextHistoryGroup('part-insert-vertex') });
      return result || { ok: false, error: 'insert-failed' };
    },
    /** 零件编辑：删除一个零件顶点，合并两侧边（共享顶点/边时拒绝）。 */
    deletePartVertex(partId, vertexId) {
      const part = state.parts && state.parts[partId];
      const vertex = state.vertices && state.vertices[vertexId];
      if (!part || !vertex || !isFinitePoint(vertex.pos)) return { ok: false, error: 'bad-vertex' };
      const near = (a, b) => nearPoint(a, b, 1e-6);
      // 共享顶点：其它零件也在用 → 拒绝
      const sharedVertex = Object.values(state.parts).some((p) => {
        if (!p || p.id === partId) return false;
        return (p.edgeIds || []).some((id) => {
          const seg = state.lineSegs[id];
          return seg && (seg.a === vertexId || seg.b === vertexId);
        });
      });
      if (sharedVertex) {
        status(tr('该顶点被多个零件共享，暂不支持删除'));
        return { ok: false, error: 'shared-vertex' };
      }
      let ringIndex = -1;
      let pointIndex = -1;
      for (let ri = 0; ri < (part.rings || []).length && ringIndex < 0; ri += 1) {
        const ring = part.rings[ri];
        if (!Array.isArray(ring)) continue;
        for (let i = 0; i < ring.length; i += 1) {
          if (near(ring[i], vertex.pos)) {
            ringIndex = ri;
            pointIndex = i;
            break;
          }
        }
      }
      if (ringIndex < 0) return { ok: false, error: 'vertex-not-in-ring' };
      const ring = part.rings[ringIndex];
      if (ring.length <= 3) {
        status(tr('零件至少需要 3 个顶点'));
        return { ok: false, error: 'too-few-points' };
      }
      const prev = ring[(pointIndex - 1 + ring.length) % ring.length];
      const next = ring[(pointIndex + 1) % ring.length];
      // 找相邻两条边
      const edgeFor = (a, b) => (part.edgeIds || []).find((id) => {
        const seg = state.lineSegs[id];
        return seg && ((near(state.vertices[seg.a] && state.vertices[seg.a].pos, a) && near(state.vertices[seg.b] && state.vertices[seg.b].pos, b)) ||
          (near(state.vertices[seg.a] && state.vertices[seg.a].pos, b) && near(state.vertices[seg.b] && state.vertices[seg.b].pos, a)));
      });
      const edge1 = edgeFor(prev, vertex.pos);
      const edge2 = edgeFor(vertex.pos, next);
      if (!edge1 || !edge2) return { ok: false, error: 'edge-not-found' };
      const sharedEdge = [edge1, edge2].some((id) => Object.values(state.parts).some(
        (p) => p && p.id !== partId && Array.isArray(p.edgeIds) && p.edgeIds.includes(id),
      ));
      if (sharedEdge) {
        status(tr('相邻边被其它零件共享，暂不支持删除'));
        return { ok: false, error: 'shared-edge' };
      }
      const candidateRings = part.rings.map((item, ri) =>
        (ri === ringIndex ? item.filter((_, i) => i !== pointIndex) : item));
      if (!partRingsValid(candidateRings)) {
        const text = tr('删除后多边形会自交/无效，已取消');
        status(text);
        update((s) => { s.toast = text; });
        return { ok: false, error: 'self-intersect' };
      }
      let result = null;
      edit((s) => {
        const nextPart = s.parts[partId];
        if (!nextPart) return;
        const seg1 = s.lineSegs[edge1];
        const seg2 = s.lineSegs[edge2];
        if (!seg1 || !seg2) return;
        const a = seg1.a === vertexId ? seg1.b : seg1.a;
        const b = seg2.a === vertexId ? seg2.b : seg2.a;
        const merged = nextId(s, 'seg').id;
        s.counters.seg = (s.counters.seg || 1) + 1;
        s.lineSegs[merged] = { id: merged, a, b };
        nextPart.edgeIds = nextPart.edgeIds.flatMap((id) => {
          if (id === edge1) return [merged];
          if (id === edge2) return [];
          return [id];
        });
        nextPart.rings[ringIndex].splice(pointIndex, 1);
        if (nextPart.hingeEdgeId === edge1 || nextPart.hingeEdgeId === edge2) nextPart.hingeEdgeId = null;
        delete s.lineSegs[edge1];
        delete s.lineSegs[edge2];
        pruneOrphanGeometry(s);
        s.status = tr('已删除零件顶点');
        result = { ok: true, edgeId: merged };
      }, { historyGroup: nextHistoryGroup('part-delete-vertex') });
      return result || { ok: false, error: 'delete-failed' };
    },
    /** 轻提示（App 渲染成 toast，几秒后自动消失）。 */
    setUiColors(colors) {
      if (!colors || typeof colors !== 'object') return;
      const next = { ...DEFAULT_UI_COLORS, ...(state.uiColors || {}), ...colors };
      update((s) => { s.uiColors = next; });
    },
    setToast(text) {
      const next = typeof text === 'string' && text ? text : null;
      if (state.toast === next) return;
      update((s) => { s.toast = next; });
    },
    /** 零件编辑后校验：自交/无效重叠 → 撤销这一步并提示。 */
    validatePartEdit(partId) {
      const part = partId && state.parts ? state.parts[partId] : null;
      if (!part) return { ok: true };
      if (partRingsValid(part.rings)) return { ok: true };
      const undone = actions.undo();
      const text = tr('多边形出现自交/无效重叠，已恢复上一步');
      update((s) => {
        s.toast = text;
        s.status = text;
      });
      return { ok: false, reverted: !!(undone && undone.ok) };
    },
    /** 打散：删除零件并把它的多边形复制回草图；子零件解绑成根，新零件需重新绑定。 */
    explodeParts(ids) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };
      const list = (Array.isArray(ids) ? ids : selectionIds()).filter((id) => state.parts && state.parts[id]);
      if (list.length === 0) return { ok: false, error: 'no-selection' };
      let exploded = 0;
      edit((s) => {
        const explodedRings = [];
        for (const partId of list) {
          const part = s.parts[partId];
          if (!part) continue;
          // 多边形复制回草稿（外环 + 孔洞）
          for (const ring of part.rings || []) {
            if (Array.isArray(ring) && ring.length >= 3) {
              explodedRings.push(closeRing(ring.map((p) => [p[0], p[1]])));
            }
          }
          // 子零件解绑成根
          for (const [id, p] of Object.entries(s.parts)) {
            if (!p || id === partId) continue;
            const next = { ...p };
            if (next.parentId === partId) next.parentId = null;
            if (Array.isArray(next.childrenIds) && next.childrenIds.includes(partId)) {
              next.childrenIds = next.childrenIds.filter((cid) => cid !== partId);
            }
            s.parts[id] = next;
          }
          delete s.parts[partId];
          for (const edgeId of part.edgeIds || []) {
            const usedByOther = Object.values(s.parts).some(
              (p) => p && Array.isArray(p.edgeIds) && p.edgeIds.includes(edgeId),
            );
            if (!usedByOther) delete s.lineSegs[edgeId];
          }
          s.partOrder = s.partOrder.filter((id) => id !== partId);
          s.selectedPartIds = (s.selectedPartIds || []).filter((id) => id !== partId);
          s.isolatePartIds = (s.isolatePartIds || []).filter((id) => id !== partId);
          if (s.bindParentId === partId) s.bindParentId = null;
          if (s.freeGizmoPartId === partId) s.freeGizmoPartId = null;
          s.bindCandidateIds = (s.bindCandidateIds || []).filter((id) => id !== partId);
          exploded += 1;
        }
        pruneOrphanGeometry(s);
        s.selectedPartIds = [];
        s.selectedPartId = null;
        s.selectedEdgeIds = [];
        // 打散 = 用该零件的多边形替换当前草图（旧草图隐藏中，替换避免拼进不可见内容；可撤销）。
        s.drawContours = explodedRings;
        s.drawPoints = [];
        s.draftOpenChains = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.status = tr`已打散 ${exploded} 个零件并替换当前草图；新零件是全新的，绑定需重做（可撤销）`;
      }, { historyGroup: nextHistoryGroup('explode-parts') });
      return { ok: true, exploded };
    },

    /** 绑定模式下当前零件是否是合法父候选。 */
    isBindCandidate(partId) {
      return Array.isArray(state.bindCandidateIds) && state.bindCandidateIds.includes(partId);
    },

    /** 把当前选中子件全部绑定到同一个父件（直接点击父件即完成）。 */
    bindSelectionTo(parentId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const ids = selectionIds();
      if (ids.length === 0) return { ok: false, error: 'no-selection' };
      if (!state.parts[parentId] || !isPartVisibleInTree(state.parts, parentId)) {
        status(tr('绑定失败：目标零件不可用'));
        return { ok: false, error: 'bad-parent' };
      }
      const candidate = (state.bindCandidateIds || []).includes(parentId);
      if (!candidate) {
        status(tr('绑定失败：该零件不可作为父零件（已选零件及其后代、隐藏零件均不可选）'));
        return { ok: false, error: 'bad-candidate' };
      }
      // 允许重新指定父件：先解除选中子件的旧父件，再统一挂到新父件。
      edit((s) => {
        let nextParts = s.parts;
        for (const childId of ids) {
          if (nextParts[childId] && nextParts[childId].parentId) {
            nextParts = detachChild(nextParts, childId);
          }
        }
        // 解除旧父件后再用 canBind 做最终循环校验，失败则整批回滚（不写回）
        for (const childId of ids) {
          const check = canBind(nextParts, parentId, childId);
          if (!check.ok) return;
        }
        for (const childId of ids) nextParts = attachChild(nextParts, parentId, childId);
        s.parts = {
          ...nextParts,
          ...Object.fromEntries(ids.map((childId) => [childId, { ...nextParts[childId], linkKind: 'fold', foldStep: 0, freeMatrix: null }])),
        };
        if (ids.includes(s.freeGizmoPartId)) s.freeGizmoPartId = null;
        s.selectedPartIds = [];
        s.selectedPartId = null;
        s.selectedEdgeIds = [];
        s.bindParentId = null;
        s.bindCandidateIds = [];
        s.mode = 'select';
        s.status = tr`已将 ${ids.length} 个子零件绑定到父零件 ${parentId}（子零件折叠刻度已归零）`;
      });
      return { ok: true, count: ids.length };
    },

    /** 批量解绑选中零件的父件（保留选择）。 */
    unbindSelected() {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const ids = selectionIds().filter((id) => state.parts[id] && state.parts[id].parentId);
      if (ids.length === 0) {
        status(tr('选中的零件没有可解绑的父件'));
        return { ok: false, error: 'no-parent' };
      }
      edit((s) => {
        for (const id of ids) s.parts = detachChild(s.parts, id);
        s.status = tr`已解除 ${ids.length} 个零件的父子绑定`;
      });
      return { ok: true, count: ids.length };
    },

    // —— 智能装配（父件优先；2D 推定铰链，3D 点选复用同一套 2D 数据） ——
    /**
     * 装配模式点击：
     * - 没有选中件：第一次点击选父件 P；
     * - 已有父件 P：点击的每个其它零件都作为子件绑定到 P（推定铰链），P 保持选中；
     * - 点击空白：结束装配，保留 P 选中；
     * - 已属于 P 的子件：跳过；已有其它父件：弹确认框后改绑。
     */
    assembleClick(partId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };
      if (state.mode !== 'assemble') return { ok: false, error: 'not-assemble' };
      const selectedIds = Array.isArray(state.selectedPartIds) ? state.selectedPartIds : [];
      if (selectedIds.length > 1) {
        edit((s) => {
          s.mode = 'select';
          s.status = tr('装配不可用于多选；请只选一个父零件，或使用「绑定父零件」');
        }, { history: false });
        return { ok: false, error: 'multi-selection' };
      }
      const parentId = state.selectedPartId;
      if (!parentId) {
        if (!partId) {
          edit((s) => {
            s.mode = 'select';
            s.status = tr('装配：请先点选一个父零件');
          }, { history: false });
          return { ok: false, error: 'no-parent' };
        }
        if (!selectablePart(state, partId)) {
          status(tr('该零件不可选（隐藏或不存在）'));
          return { ok: false, error: 'bad-part' };
        }
        edit((s) => {
          s.selectedPartIds = [partId];
          s.selectedPartId = partId;
          s.selectedEdgeIds = [];
          s.mode = 'assemble';
          s.status = tr`已选父零件 ${partId}：继续点要加入的子零件（空白结束）`;
        }, { history: false });
        return { ok: true, pickedParent: partId };
      }
      if (!partId) {
        edit((s) => {
          s.mode = 'select';
          s.assembleRebindPrompt = null;
          s.status = tr`装配结束：父零件 ${parentId} 保持选中`;
        }, { history: false });
        return { ok: true, ended: true };
      }
      if (partId === parentId) {
        status(tr`装配：父零件 ${parentId} 已选中，请点击要加入的子零件（空白结束）`);
        return { ok: false, error: 'self' };
      }
      const child = state.parts[partId];
      if (!child || !selectablePart(state, partId)) {
        status(tr('装配：该零件不可选（隐藏或不存在）'));
        return { ok: false, error: 'bad-part' };
      }
      if (child.parentId === parentId) {
        status(tr`装配：${partId} 已经是 ${parentId} 的子零件，已跳过`);
        return { ok: true, skipped: true };
      }
      if (child.parentId && child.parentId !== parentId) {
        edit((s) => {
          s.assembleRebindPrompt = { childId: partId, parentId, oldParentId: child.parentId };
          s.status = tr`装配：${partId} 已有父零件 ${child.parentId}，请选择是否改绑到 ${parentId}`;
        }, { history: false });
        return { ok: true, prompt: 'rebind' };
      }
      return actions.assembleTo(partId, parentId);
    },

    /** 推定铰链并绑定：childId 作为子件挂到 parentId，一次编辑、一步撤销。 */
    assembleTo(childId, parentId) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };
      const child = state.parts[childId];
      const parent = state.parts[parentId];
      if (!child || !parent) {
        status(tr('装配失败：零件不存在'));
        return { ok: false, error: 'no-part' };
      }
      if (!isPartVisibleInTree(state.parts, childId) || !isPartVisibleInTree(state.parts, parentId)) {
        status(tr('装配失败：零件不可见'));
        return { ok: false, error: 'hidden' };
      }
      // 允许重新装配：先临时解除旧父件，再做最终的环/自身校验。
      let prospective = state.parts;
      if (child.parentId) prospective = detachChild(prospective, childId);
      const check = canBind(prospective, parentId, childId);
      if (!check.ok) {
        status(tr`装配失败：${bindErrorText(check.error)}（父零件 ${parentId} 保持选中，可继续点其它零件）`);
        return check;
      }
      const inference = inferAssemblyHinge(child, parent, state.vertices, state.lineSegs);
      if (!inference.ok) {
        const message = inference.reason === 'not-adjacent'
          ? tr`装配失败：${childId} 与 ${parentId} 没有相邻边（父零件保持选中，可继续点下一个）`
          : inference.reason === 'child-no-edges'
            ? tr`装配失败：${childId} 没有可用的轮廓边（父零件保持选中）`
            : tr`装配失败：${parentId} 没有可用的轮廓边（父零件保持选中）`;
        status(message);
        return { ok: false, error: inference.reason || 'no-hinge' };
      }
      const movedFrom = child.parentId || null;
      edit((s) => {
        let nextParts = s.parts;
        if (nextParts[childId] && nextParts[childId].parentId) {
          nextParts = detachChild(nextParts, childId);
        }
        nextParts = attachChild(nextParts, parentId, childId);
        s.parts = {
          ...nextParts,
          [childId]: {
            ...nextParts[childId],
            hingeEdgeId: inference.edgeId,
            // 跟随 → 装配：按初始（图纸平铺）关系重置。
            linkKind: 'fold',
            baseMatrix: matrixIdentity(),
            foldStep: 0,
            freeMatrix: null,
          },
        };
        if (s.freeGizmoPartId === childId) s.freeGizmoPartId = null;
        // 父件始终保持选中；不退出装配，方便连续绑定并实时观察骨架。
        s.selectedPartIds = [parentId];
        s.selectedPartId = parentId;
        s.selectedEdgeIds = [];
        s.assembleRebindPrompt = null;
        s.mode = 'assemble';
        const how = inference.mode === 'shared' ? tr('共边') : tr('最近边');
        s.status = tr`已绑定 ${childId} → 父零件 ${parentId}（${how}推定铰链 ${inference.edgeId}）${
          movedFrom && movedFrom !== parentId ? tr`；已从旧父件 ${movedFrom} 移走` : ''
        }；继续点子零件或点空白结束`;
      }, { historyGroup: nextHistoryGroup('assemble') });
      return { ok: true, hingeEdgeId: inference.edgeId, mode: inference.mode };
    },

    /** 点击已有其它父件的零件：确认改绑 / 取消。 */
    resolveAssembleRebind(choice) {
      const prompt = state.assembleRebindPrompt;
      if (!prompt) return { ok: false, error: 'no-prompt' };
      if (choice === 'confirm') {
        const { childId, parentId } = prompt;
        edit((s) => {
          s.assembleRebindPrompt = null;
        }, { history: false });
        return actions.assembleTo(childId, parentId);
      }
      edit((s) => {
        s.assembleRebindPrompt = null;
        s.mode = 'assemble';
        s.status = tr`已取消改绑；父零件保持选中，继续点其它子零件`;
      }, { history: false });
      return { ok: true, cancelled: true };
    },

    // —— 跟随（仅 3D：无铰链的刚性变换关系） ——
    /** 选中若干跟随件后进入「跟随」模式，再点目标零件。 */
    startFollowTool() {
      if (state.view !== '2d') {
        status(tr('跟随绑定需要在图纸 2D 阶段完成'));
        return { ok: false, error: 'need-2d' };
      }
      const ids = selectionIds().filter((id) => state.parts[id] && isPartVisibleInTree(state.parts, id));
      if (ids.length === 0) {
        status(tr('请先选择要跟随的零件'));
        return { ok: false, error: 'no-selection' };
      }
      edit((s) => {
        s.followFollowerIds = ids;
        s.mode = 'followTarget';
        s.status = tr`跟随：点击目标零件（${ids.length} 个跟随件保持当前相对位置）`;
      }, { history: false });
      return { ok: true, followerIds: ids };
    },

    cancelFollowTool() {
      if (state.mode !== 'followTarget') return { ok: true, unchanged: true };
      update((s) => {
        s.mode = 'select';
        s.followFollowerIds = [];
        s.status = tr('已退出跟随');
      });
      return { ok: true };
    },

    /**
     * 建立跟随：选中件（可多个）挂到目标零件，保存当前世界相对矩阵；
     * 不写铰链、不参与折叠。后续指定铰链时按图纸初始关系重置为装配。
     */
    followSelectionTo(targetId) {
      if (state.view !== '2d') {
        status(tr('跟随绑定需要在图纸 2D 阶段完成'));
        return { ok: false, error: 'need-2d' };
      }
      const ids = (state.followFollowerIds && state.followFollowerIds.length
        ? state.followFollowerIds
        : selectionIds()).filter((id) => state.parts[id]);
      if (ids.length === 0) {
        status(tr('请先选择要跟随的零件'));
        return { ok: false, error: 'no-selection' };
      }
      if (!targetId) {
        actions.cancelFollowTool();
        return { ok: true, cancelled: true };
      }
      const target = state.parts[targetId];
      if (!target || !isPartVisibleInTree(state.parts, targetId)) {
        status(tr('跟随失败：目标零件不可用'));
        return { ok: false, error: 'bad-target' };
      }
      if (ids.includes(targetId)) {
        status(tr('跟随失败：目标不能是跟随件自己'));
        return { ok: false, error: 'self' };
      }
      for (const id of ids) {
        const part = state.parts[id];
        if (!part) continue;
        if (!isPartVisibleInTree(state.parts, id)) {
          status(tr('跟随失败：有跟随件不可见'));
          return { ok: false, error: 'hidden' };
        }
        if (part.parentId && part.linkKind !== 'follow') {
          status(tr`跟随失败：${id} 已是装配子件，请先解绑父件`);
          return { ok: false, error: 'has-fold-parent' };
        }
      }

      let prospective = state.parts;
      for (const id of ids) {
        if (prospective[id] && prospective[id].parentId) prospective = detachChild(prospective, id);
      }
      for (const id of ids) {
        const check = canBind(prospective, targetId, id);
        if (!check.ok) {
          status(tr`跟随失败：${bindErrorText(check.error)}`);
          return check;
        }
        prospective = attachChild(prospective, targetId, id);
      }
      // 校验通过后正式写回。
      edit((s) => {
        let nextParts = s.parts;
        for (const id of ids) {
          if (nextParts[id] && nextParts[id].parentId) nextParts = detachChild(nextParts, id);
        }
        for (const id of ids) {
          nextParts = attachChild(nextParts, targetId, id);
          nextParts[id] = {
            ...nextParts[id],
            linkKind: 'follow',
            // 图纸阶段建立跟随：平面相对位置由零件坐标本身表达，矩阵保持单位阵。
            baseMatrix: matrixIdentity(),
            hingeEdgeId: null,
            foldStep: 0,
            freeMatrix: null,
          };
        }
        s.parts = nextParts;
        for (const id of ids) {
          if (s.freeGizmoPartId === id) s.freeGizmoPartId = null;
        }
        s.followFollowerIds = [];
        s.mode = 'select';
        s.selectedPartIds = [targetId];
        s.selectedPartId = targetId;
        s.selectedEdgeIds = [];
        s.status = tr`已跟随：${ids.length} 个零件 → ${targetId}（图纸相对位置）`;
      }, { historyGroup: nextHistoryGroup('follow') });
      return { ok: true, count: ids.length, targetId };
    },

    cancelAssemble() {
      if (state.mode !== 'assemble') return { ok: true, unchanged: true };
      edit((s) => {
        s.assembleRebindPrompt = null;
        s.mode = 'select';
        s.status = tr('已退出装配（父零件仍选中）');
      }, { history: false });
      return { ok: true };
    },

    /** Esc：只弹出当前最上面一层临时状态；没有子状态时才退出工具。 */
    escapeActiveTool() {
      const st = state;
      if (st.referenceEdit) {
        update((s) => {
          s.referenceEdit = false;
          s.status = tr('已退出参考图编辑');
        });
        return { handled: true, level: 'reference-edit' };
      }
      const mode = st.mode;
      if (mode === 'measure') {
        if ((st.measurePoints || []).length > 0) {
          update((s) => {
            s.measurePoints = [];
            s.measurePointSnaps = [];
            s.measureHover = null;
            s.measureHoverSnap = null;
            s.measureHoverEdgeId = null;
            s.snapVertexId = null;
            s.status = tr('已清除测量点（仍在测量模式）');
          });
          return { handled: true, level: 'measure-points' };
        }
        actions.cancelMeasure();
        return { handled: true, level: 'tool' };
      }
      if (mode === 'calibrate') {
        if ((st.calibrationPoints || []).length > 0) {
          update((s) => {
            s.calibrationPoints = [];
            s.calibrationHover = null;
            s.snapVertexId = null;
            s.status = tr('已清除校准点（仍在校准模式）');
          });
          return { handled: true, level: 'calibration-points' };
        }
        actions.cancelCalibration();
        return { handled: true, level: 'tool' };
      }
      if (mode === 'edit') {
        const hasEditSelection = !!st.editSelection || (st.editSelectionList || []).length > 0 ||
          !!st.editHover || !!st.editInsertPreview || !!st.editEdgeSelection;
        if (hasEditSelection) {
          update((s) => {
            s.editSelection = null;
            s.editSelectionList = [];
            s.editHover = null;
            s.editInsertPreview = null;
            s.editEdgeHover = null;
            s.editEdgeSelection = null;
            s.status = tr('已清除零件编辑选中（仍在编辑模式）');
          });
          return { handled: true, level: 'edit-selection' };
        }
        update((s) => {
          s.mode = 'select';
          s.status = tr('已退出零件编辑');
        });
        return { handled: true, level: 'tool' };
      }
      if (mode === 'followTarget') {
        actions.cancelFollowTool();
        return { handled: true, level: 'tool' };
      }
      if (mode === 'assemble') {
        if (st.assembleRebindPrompt) {
          update((s) => {
            s.assembleRebindPrompt = null;
            s.status = tr('已取消改绑，继续点其它子零件');
          });
          return { handled: true, level: 'rebind-prompt' };
        }
        actions.cancelAssemble();
        return { handled: true, level: 'tool' };
      }
      if (mode === 'bindParent') {
        actions.cancelBind();
        return { handled: true, level: 'tool' };
      }
      if (mode === 'assignHinge' || mode === 'erase' || mode === 'fold') {
        update((s) => {
          s.mode = 'select';
          if (mode === 'assignHinge') s.selectedEdgeIds = [];
          s.status = mode === 'assignHinge' ? tr('已退出指定铰链') : mode === 'erase' ? tr('已退出擦除工具') : tr('已回到选择');
        });
        return { handled: true, level: 'tool' };
      }
      if (mode === 'draw' || mode === 'selectPoints') {
        if ((st.drawPoints || []).length > 0) {
          actions.endDrawChain();
          return { handled: true, level: 'draw-chain' };
        }
        const hasGuide =
          (st.selectedGuideVertexIds || []).length > 0 ||
          (st.selectedGuideEdgeIds || []).length > 0 ||
          (st.excludedGuideEdgeIds || []).length > 0 ||
          !!st.guideSelectionStatus;
        if (hasGuide) {
          update((s) => {
            s.selectedGuideVertexIds = [];
            s.selectedGuideEdgeIds = [];
            s.excludedGuideEdgeIds = [];
            s.guideSelectionStatus = null;
            s.status = tr('已清除参考选择（仍在绘图模式）');
          });
          return { handled: true, level: 'guide-selection' };
        }
        if (st.drawPreview || st.snapVertexId || st.drawSnapType) {
          update((s) => {
            s.drawPreview = null;
            s.drawSnapType = null;
            s.snapVertexId = null;
            s.status = tr('已清除橡皮筋（仍在绘图模式）');
          });
          return { handled: true, level: 'draw-preview' };
        }
        update((s) => {
          s.mode = 'select';
          s.status = tr('已退出绘图工具');
        });
        return { handled: true, level: 'tool' };
      }
      return { handled: false };
    },

    /** 「选择」箭头 / V：一次性退出所有工具与子状态，保留零件选中。 */
    exitToolToSelect() {
      if (state.drawPoints && state.drawPoints.length > 0) {
        actions.endDrawChain();
      }
      update((s) => {
        s.mode = 'select';
        s.referenceEdit = false;
        s.drawPoints = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.drawSnapType = null;
        s.snapVertexId = null;
        s.editSelection = null;
        s.editSelectionList = [];
        s.editHover = null;
        s.editInsertPreview = null;
        s.editEdgeHover = null;
        s.editEdgeSelection = null;
        s.editScopePartId = null;
        s.hoverVertexId = null;
        s.hoverEdgeId = null;
        s.hoverPartId = null;
        s.selectedEdgeIds = [];
        s.bindParentId = null;
        s.bindCandidateIds = [];
        s.followFollowerIds = [];
        s.assembleRebindPrompt = null;
        s.calibrationPoints = [];
        s.calibrationHover = null;
        s.measurePoints = [];
        s.measurePointSnaps = [];
        s.measureHover = null;
        s.measureHoverSnap = null;
        s.measureHoverEdgeId = null;
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.status = tr('已切换到选择工具');
      });
      return { ok: true };
    },

    /** 取消绑定父件选择，回到选择工具。 */
    cancelBind() {
      if (state.mode !== 'bindParent') return { ok: true, unchanged: true };
      update((s) => {
        s.bindParentId = null;
        s.bindCandidateIds = [];
        s.mode = 'select';
        s.status = tr('已取消绑定父件');
      });
      return { ok: true };
    },

    /** 参考图整层可见（同时控制 SVG 参考线与位图）。 */
    setReferenceVisible(on) {
      const next = on !== false;
      if (state.showGuides === next) return { ok: true, unchanged: true };
      edit((s) => {
        s.showGuides = next;
        s.status = next ? tr('已显示参考图') : tr('已隐藏参考图');
      });
      return { ok: true, value: next };
    },
    setReferenceOpacity(value) {
      const next = normalizeReferenceOpacity(value);
      if (state.referenceOpacity === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.referenceOpacity = next;
        s.status = tr`参考图透明度 ${Math.round(next * 100)}%`;
      });
      return { ok: true, value: next };
    },
    setReferenceTraceEnabled(on) {
      const next = on === true;
      if (state.referenceTraceEnabled === next) return { ok: true, unchanged: true };
      edit((s) => {
        s.referenceTraceEnabled = next;
        s.status = next ? tr('描图模式：已覆盖全部零件面透明度') : tr('描图模式：已恢复各零件透明度');
      });
      return { ok: true, value: next };
    },
    setReferenceTraceOpacity(value) {
      const next = normalizeReferenceTraceOpacity(value);
      if (state.referenceTraceOpacity === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.referenceTraceOpacity = next;
        s.status = tr`描图零件透明度 ${Math.round(next * 100)}%`;
      });
      return { ok: true, value: next };
    },
    /** 绝对缩放（0.1..10 倍）。 */
    setReferenceScale(value) {
      const next = normalizeReferenceScale(value);
      const old = normalizeReferenceScale(state.referenceScale);
      if (next === old) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        applyReferenceBaseToState(s, [next / old, 0, 0, next / old, 0, 0]);
        s.referenceScale = next;
        s.status = tr`参考图缩放 ${Math.round(next * 100)}%`;
      });
      return { ok: true, value: next };
    },
    /** 绝对旋转（0..360 度）。 */
    setReferenceRotation(value) {
      const next = normalizeReferenceRotation(value);
      const old = normalizeReferenceRotation(state.referenceRotation);
      if (next === old) return { ok: true, unchanged: true, value: next };
      const angle = ((next - old) * Math.PI) / 180;
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      edit((s) => {
        applyReferenceBaseToState(s, [c, sn, -sn, c, 0, 0]);
        s.referenceRotation = next;
        s.status = tr`参考图旋转 ${next.toFixed(1)}°`;
      });
      return { ok: true, value: next };
    },

    /** 自由零件 3D 自由变换手柄开关；partId=null 关闭。 */
    setFreeGizmo(partId, count = 1) {
      if (!partId) {
        if (state.freeGizmoPartId === null) return { ok: true, unchanged: true };
        update((s) => { s.freeGizmoPartId = null; s.status = tr('已关闭自由移动'); });
        return { ok: true };
      }
      const part = state.parts[partId];
      if (!part || !isRootPart(part)) {
        status(tr('自由移动仅适用于没有父零件、没有指定铰链的零件'));
        return { ok: false, error: 'not-free' };
      }
      edit((s) => {
        s.freeGizmoPartId = partId;
        s.status =
          Number(count) > 1
            ? tr`已显示 ${Number(count)} 个装配组的自由移动手柄（3D）`
            : tr`已显示零件 ${partId} 的自由移动手柄（3D）`;
      }, { history: false });
      return { ok: true };
    },

    /** 更新自由零件的 3D 世界自由变换矩阵（仅 free 零件）。 */
    setPartFreeMatrix(partId, matrix) {
      const part = state.parts[partId];
      if (!part || !isRootPart(part)) return { ok: false, error: 'not-root' };
      const next = normalizeFreeMatrix(matrix);
      const prev = normalizeFreeMatrix(part.freeMatrix);
      const same = !next && !prev ? true : !!(next && prev && next.every((v, i) => Math.abs(v - prev[i]) < 1e-12));
      if (same) return { ok: true, unchanged: true };
      edit((s) => {
        s.parts[partId] = { ...s.parts[partId], freeMatrix: next };
      });
      return { ok: true };
    },

    /** 批量更新多个根零件的自由矩阵；options.history=false 时只更新预览/实时切换，不记撤销。 */
    setPartsFreeMatrices(entries, options = {}) {
      if (!Array.isArray(entries) || entries.length === 0) return { ok: true, unchanged: true };
      const changes = [];
      for (const entry of entries) {
        const partId = entry && entry.partId;
        const part = partId ? state.parts[partId] : null;
        if (!part || !isRootPart(part)) return { ok: false, error: 'not-root' };
        const next = normalizeFreeMatrix(entry.matrix);
        const prev = normalizeFreeMatrix(part.freeMatrix);
        const same = !next && !prev ? true : !!(next && prev && next.every((v, i) => Math.abs(v - prev[i]) < 1e-12));
        if (!same) changes.push([partId, next]);
      }
      if (changes.length === 0) return { ok: true, unchanged: true };
      if (options && options.history === false) {
        update((s) => {
          for (const [partId, next] of changes) {
            s.parts[partId] = { ...s.parts[partId], freeMatrix: next };
          }
        });
      } else {
        edit((s) => {
          for (const [partId, next] of changes) {
            s.parts[partId] = { ...s.parts[partId], freeMatrix: next };
          }
        });
      }
      return { ok: true };
    },

    /** 复位自由零件的旋转：保留当前世界中心，只清掉自由矩阵的旋转分量。 */
    resetFreeRotation(partId) {
      const part = state.parts[partId];
      if (!part || !isRootPart(part)) return { ok: false, error: 'not-root' };
      const free = normalizeFreeMatrix(part.freeMatrix);
      if (!free) return { ok: true, unchanged: true };
      const rings = Array.isArray(part.rings) ? part.rings : [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const ring of rings) {
        if (!Array.isArray(ring)) continue;
        for (const p of ring) {
          const x = Number(p && p[0]);
          const y = Number(p && p[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (!Number.isFinite(minX)) return { ok: false, error: 'bad-rings' };
      const t = Math.max(0, Number(state.globalThickness) || 0);
      const local = [(minX + maxX) / 2, (minY + maxY) / 2, t / 2];
      const base = normalizeFreeMatrix(part.baseMatrix) || [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
      const tx = (m, p) => [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
      ];
      const cBase = tx(base, local);
      const cWorld = tx(free, cBase);
      const dx = cWorld[0] - cBase[0];
      const dy = cWorld[1] - cBase[1];
      const dz = cWorld[2] - cBase[2];
      const next = [1,0,0,0, 0,1,0,0, 0,0,1,0, dx,dy,dz,1];
      edit((s) => {
        s.parts[partId] = { ...s.parts[partId], freeMatrix: next };
        s.status = tr`已复位零件 ${partId} 的自由旋转（保留当前位置）`;
      });
      return { ok: true, value: next };
    },

    /** 复位自由零件的 Z 高度：保留 X/Y 平移与旋转，把零件中心的世界 Z 恢复到初始值。 */
    resetFreeZ(partId) {
      const part = state.parts[partId];
      if (!part || !isRootPart(part)) return { ok: false, error: 'not-root' };
      const free = normalizeFreeMatrix(part.freeMatrix);
      if (!free) return { ok: true, unchanged: true };
      const rings = Array.isArray(part.rings) ? part.rings : [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const ring of rings) {
        if (!Array.isArray(ring)) continue;
        for (const p of ring) {
          const x = Number(p && p[0]);
          const y = Number(p && p[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (!Number.isFinite(minX)) return { ok: false, error: 'bad-rings' };
      const t = Math.max(0, Number(state.globalThickness) || 0);
      const local = [(minX + maxX) / 2, (minY + maxY) / 2, t / 2];
      const base = normalizeFreeMatrix(part.baseMatrix) || [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
      const tx = (m, p) => [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
      ];
      const cBase = tx(base, local);
      const cWorld = tx(free, cBase);
      const dz = cBase[2] - cWorld[2];
      const next = free.slice();
      next[14] += dz;
      edit((s) => {
        s.parts[partId] = { ...s.parts[partId], freeMatrix: next };
        s.status = tr`已复位零件 ${partId} 的 Z 高度`;
      });
      return { ok: true, value: next };
    },

    setThickness(t) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      // 应用层最低厚度 0.1：0 会导致实体拼装时穿模，故不允许滑杆到 0
      const value = Math.min(10, Math.max(0.1, Number(t) || 0.1));
      edit((s) => {
        s.globalThickness = value;
        s.status = value > 0 ? tr`全局厚度 ${value.toFixed(2)}（沿法线正方向单向挤出）` : tr('零厚度面片模式');
      });
    },
    setGlobalStep(step) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const current = normalizeGlobalStep(state.globalStep);
      const value = Math.min(3600, Math.max(360, Math.round(Number(step) || 0)));
      if (value === current) return { ok: true, unchanged: true, value };
      const scale = value / current;
      edit((s) => {
        // 改变全局精度时按比例换算所有 foldStep，保持折叠角度不变
        for (const id of Object.keys(s.parts)) {
          const nextFold = Math.round((Number(s.parts[id].foldStep) || 0) * scale);
          s.parts[id] = { ...s.parts[id], foldStep: clampFoldStep(nextFold, value) };
        }
        s.globalStep = value;
        s.status = tr`步进分度 ${value}：每步 ${(360 / value).toFixed(2)}°，范围 ±${foldStepLimit(value)} 步（±180°）；折叠角保持不变`;
      });
      return { ok: true, value };
    },

    /** 贴图：给 A/B 面设置资产与初始变换。 */
    setTextureFaceAsset(face, assetId, imageWidth, imageHeight, transform = null) {
      const key = face === 'b' ? 'b' : 'a';
      if (typeof assetId !== 'string' || !assetId) return { ok: false, error: 'bad-asset' };
      const w = Number(imageWidth);
      const h = Number(imageHeight);
      if (!(w > 0) || !(h > 0)) return { ok: false, error: 'bad-size' };
      const t = transform && typeof transform === 'object' ? transform : {};
      const cx = Number(t.cx);
      const cy = Number(t.cy);
      const scale = Number(t.scale);
      const angle = Number(t.angle);
      edit((s) => {
        const texture = s.texture && typeof s.texture === 'object' ? s.texture : { mirrorAxisX: null, faces: {} };
        const faces = texture.faces && typeof texture.faces === 'object' ? texture.faces : {};
        faces[key] = {
          assetId,
          imageWidth: w,
          imageHeight: h,
          transform: {
            cx: Number.isFinite(cx) ? cx : 0,
            cy: Number.isFinite(cy) ? cy : 0,
            scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
            angle: Number.isFinite(angle) ? angle : 0,
            flipX: t.flipX === true,
            flipY: t.flipY === true,
          },
          pins: [],
        };
        s.texture = { mirrorAxisX: texture.mirrorAxisX ?? null, faces };
        s.status = tr`已导入 ${key.toUpperCase()} 面贴图`;
      });
      return { ok: true };
    },
    setTextureTransform(face, transform) {
      const key = face === 'b' ? 'b' : 'a';
      const current = state.texture && state.texture.faces ? state.texture.faces[key] : null;
      if (!current || !current.assetId || !transform || typeof transform !== 'object') {
        return { ok: false, error: 'no-texture' };
      }
      const cx = Number(transform.cx);
      const cy = Number(transform.cy);
      const scale = Number(transform.scale);
      const angle = Number(transform.angle);
      const flipX = transform.flipX === true;
      const flipY = transform.flipY === true;
      if (![cx, cy, scale, angle].every((n) => Number.isFinite(n)) || !(scale > 0)) {
        return { ok: false, error: 'bad-transform' };
      }
      edit((s) => {
        const faces = s.texture && s.texture.faces ? s.texture.faces : {};
        faces[key] = { ...faces[key], transform: { cx, cy, scale, angle, flipX, flipY } };
        s.texture = { ...s.texture, faces };
      });
      return { ok: true };
    },
    setTexturePins(face, pins) {
      const key = face === 'b' ? 'b' : 'a';
      const current = state.texture && state.texture.faces ? state.texture.faces[key] : null;
      if (!current || !current.assetId) return { ok: false, error: 'no-texture' };
      const normalized = Array.isArray(pins)
        ? pins.filter((pin) => pin && Array.isArray(pin.image) && Array.isArray(pin.target)).slice(0, 2)
        : [];
      edit((s) => {
        const faces = s.texture && s.texture.faces ? s.texture.faces : {};
        faces[key] = { ...faces[key], pins: normalized.length === 2 ? normalized : [] };
        s.texture = { ...s.texture, faces };
        s.status = normalized.length === 2 ? tr('贴图对齐钉已更新') : tr('已清除贴图对齐钉');
      });
      return { ok: true };
    },
    setTextureMirrorAxisX(x) {
      const value = Number(x);
      if (!Number.isFinite(value)) return { ok: false, error: 'bad-axis' };
      edit((s) => {
        s.texture = { ...(s.texture || {}), mirrorAxisX: value };
      });
      return { ok: true };
    },
    clearTextureFace(face) {
      const key = face === 'b' ? 'b' : 'a';
      edit((s) => {
        if (!s.texture || !s.texture.faces) return;
        s.texture.faces[key] = {
          assetId: null,
          imageWidth: null,
          imageHeight: null,
          transform: { cx: 0, cy: 0, scale: 1, angle: 0 },
          pins: [],
        };
        s.status = tr`已清除 ${key.toUpperCase()} 面贴图`;
      });
      return { ok: true };
    },

    /** 3D 自由旋转吸附步长：0=自由，5/10/30/45/90。 */
    setRotationSnapStep(value) {
      const next = normalizeRotationSnapStep(value);
      if (state.rotationSnapStep === next) return { ok: true, unchanged: true, value: next };
      update((s) => {
        s.rotationSnapStep = next;
        s.status = next
          ? tr`旋转步长 ${next}°（拖动旋转环按此吸附；Shift 临时 90°，Alt 自由）`
          : tr('旋转步长：自由（Shift 临时 90°）');
      });
      return { ok: true, value: next };
    },

    /** 折叠刻度滑块的刻度步长（角度，1..90°）。 */
    setFoldStepIncrement(value) {
      const next = normalizeFoldStepIncrement(value);
      if (state.foldStepIncrement === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.foldStepIncrement = next;
        s.status = tr`折叠刻度步长 ${next}°（拖动折叠刻度时按该角度吸附）`;
      });
      return { ok: true, value: next };
    },
    /** 显示/隐藏 z=0 参考网格。 */
    setShowGrid(value) {
      const on = value !== false;
      if (state.showGrid === on) return;
      update((s) => {
        s.showGrid = on;
        s.status = on ? tr('已显示 z=0 参考网格') : tr('已隐藏 z=0 参考网格');
      });    },

    setGridStep(value) {
      const next = normalizeGridStep(value);
      if (state.gridStep === next) return { ok: true, unchanged: true };
      update((s) => {
        s.gridStep = next;
        s.status = tr`网格间距 ${next}`;
      });
      return { ok: true, gridStep: next };
    },

    setGridSnap(value) {
      const next = normalizeGridSnap(value);
      if (state.gridSnap === next) return { ok: true, unchanged: true };
      update((s) => {
        s.gridSnap = next;
        s.status = next ? tr('已开启网格吸附（图纸）') : tr('已关闭网格吸附（图纸）');
      });
      return { ok: true, gridSnap: next };
    },

    /** 是否显示 SVG 导入参考线。 */
    setShowGuides(on) {
      const next = on !== false;
      if (state.showGuides === next) return { ok: true, unchanged: true };
      edit((s) => {
        s.showGuides = next;
        s.status = next ? tr('已显示 SVG 参考线') : tr('已隐藏 SVG 参考线');
      });
      return { ok: true, showGuides: next };
    },

    toggleShowGuides() {
      return actions.setShowGuides(!state.showGuides);
    },

    /** 参考层 2D 置顶/置底（视图设置，持久化；不改零件可见性）。 */
    setReferenceOnTop(on) {
      const next = on === true;
      if (state.referenceOnTop === next) return { ok: true, unchanged: true };
      edit((s) => {
        s.referenceOnTop = next;
        s.status = next ? tr('参考图已置顶（仅 2D，可用参考图透明度透看零件）') : tr('参考图已置底');
      }, { history: false });
      return { ok: true, referenceOnTop: next };
    },

    /** SVG 曲线/圆弧采样精度（每整圆分段数，8–128）。 */
    setSvgCurveSegments(value) {
      const next = normalizeSvgCurveSegments(value);
      if (state.svgCurveSegments === next) return { ok: true, unchanged: true, value: next };
      edit((s) => {
        s.svgCurveSegments = next;
        s.status = tr`SVG 曲线精度已设为 ${next} 段/整圆（下次导入生效）`;
      });
      return { ok: true, value: next };
    },

    /** 清除所有不属于任何零件的参考线（导入产生），保留零件与图纸。 */
    clearGuides() {
      const owned = new Set();
      for (const part of Object.values(state.parts || {})) {
        for (const id of (part && part.edgeIds) || []) owned.add(id);
      }
      const loose = Object.keys(state.lineSegs || {}).filter((id) => !owned.has(id));
      if (loose.length === 0) {
        status(tr('没有可清除的参考线'));
        return { ok: true, removedSegments: 0, removedVertices: 0 };
      }
      let removedVertices = 0;
      edit((s) => {
        for (const id of loose) delete s.lineSegs[id];
        const used = new Set();
        for (const seg of Object.values(s.lineSegs || {})) {
          used.add(seg.a);
          used.add(seg.b);
        }
        for (const id of Object.keys(s.vertices || {})) {
          if (!used.has(id)) {
            delete s.vertices[id];
            removedVertices += 1;
          }
        }
        s.selectedEdgeIds = [];
        s.status = tr`已清除 ${loose.length} 条参考线、${removedVertices} 个孤立顶点`;
      });
      return { ok: true, removedSegments: loose.length, removedVertices };
    },
    /** 设置单个零件可见性。 */
    setPartVisible(partId, visible) {
      if (state.workspace === 'animation') return { ok: false, error: 'animation-locked' };

      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      const on = visible !== false;
      if (part.visible === on) return { ok: true, unchanged: true };
      edit((s) => {
        // 只改自己的开关：子孙的 visible 保持原值，靠「祖先隐藏 → 整棵子树不可见」推导。
        s.parts[partId] = { ...s.parts[partId], visible: on };
        if (!on) clearHiddenSubtreeRefs(s, partId);
        s.status = `${on ? tr('已显示零件') : tr('已隐藏零件')} ${partId}`;
      });
      return { ok: true, visible: on };
    },
    togglePartVisible(partId) {
      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      return actions.setPartVisible(partId, part.visible === false);
    },

    /**
     * 整组可见性：只写根零件自己的 `visible`，子孙靠继承隐藏（不遍历改写子件状态）。
     * 这样「显示回去」时，子件里本来就单独隐藏的仍然隐藏，用户不需要重新勾一遍。
     * 动画模式也允许（时间轴轨道眼睛），一次 edit 进入历史。
     */
    setGroupVisible(rootId, visible) {
      const root = rootId ? state.parts[rootId] : null;
      if (!root) return { ok: false, error: 'no-part' };
      const on = visible !== false;
      if (root.visible === on) return { ok: true, unchanged: true };
      const group = [rootId, ...descendants(state.parts, rootId)];
      edit((s) => {
        s.parts[rootId] = { ...s.parts[rootId], visible: on };
        if (!on) clearHiddenSubtreeRefs(s, rootId);
        s.status = tr`${on ? '已显示' : '已隐藏'}装配组 ${rootId}（${group.length} 个零件，子孙继承跟随）`;
      });
      return { ok: true, visible: on, count: group.length };
    },

    /** 零件边线外观：颜色 / 屏幕像素粗细 / 被遮挡线条不透明度。 */
    setEdgeColor(hex) {
      const normalized = normalizeHexColor(hex, state.edgeColor || '#FFFFFF');
      if (normalized === state.edgeColor) return { ok: true, unchanged: true };
      edit((s) => {
        s.edgeColor = normalized;
        s.status = tr`边线颜色已设为 ${normalized}`;
      });
      return { ok: true };
    },
    setEdgeWidth(value) {
      const next = Math.round(clampNumber(value, 1, 8, state.edgeWidth || 2));
      if (next === state.edgeWidth) return { ok: true, unchanged: true };
      edit((s) => {
        s.edgeWidth = next;
        s.status = tr`边线粗细已设为 ${next}px`;
      });
      return { ok: true };
    },
    setEdgeOccludedOpacity(value) {
      const next = Math.round(clampNumber(value, 0, 1, state.edgeOccludedOpacity || 0) * 100) / 100;
      if (next === state.edgeOccludedOpacity) return { ok: true, unchanged: true };
      edit((s) => {
        s.edgeOccludedOpacity = next;
        s.status = tr`被遮挡边线不透明度已设为 ${next}`;
      });
      return { ok: true };
    },
    setEdgeSmoothAngle(value) {
      const next = Math.round(clampNumber(value, 0, 45, state.edgeSmoothAngle || 0));
      if (next === state.edgeSmoothAngle) return { ok: true, unchanged: true };
      edit((s) => {
        s.edgeSmoothAngle = next;
        s.status = next > 0 ? tr`平缓边线已设为忽略 ${next}° 以下` : tr('已关闭平缓边线过滤');
      });
      return { ok: true };
    },

    /** 图纸模式 2D 变换：对选中零件及其子孙做平移/旋转（烘焙进 rings 与线段池）。 */
    transformPart2D(partId, transform) {
      const part = state.parts[partId];
      if (!part) return { ok: false, error: 'no-part' };
      if (!transform || (transform.type !== 'translate' && transform.type !== 'rotate')) {
        return { ok: false, error: 'bad-transform' };
      }
      const subtree = [partId, ...descendants(state.parts, partId)];
      edit((s) => {
        for (const id of subtree) transformPartGeometry2D(s, id, transform);
        const label = transform.type === 'translate' ? tr('移动') : tr('旋转');
        s.status = tr`已${label}零件 ${partId}${subtree.length > 1 ? tr` 及其 ${subtree.length - 1} 个子零件` : ''}`;
      });
      return { ok: true, affected: subtree };
    },

    /** 设置 A 面 / B 面 / 侧面颜色（hex）。 */
    setFaceColor(face, hex) {
      if (!['a', 'b', 'side'].includes(face)) return { ok: false, error: 'bad-face' };
      const current = state.colors || DEFAULT_COLORS;
      const normalized = normalizeHexColor(hex, current[face] || DEFAULT_COLORS[face]);
      if (current[face] === normalized) return { ok: true, unchanged: true };
      edit((s) => {
        s.colors = { ...DEFAULT_COLORS, ...(s.colors || {}), [face]: normalized };
        s.status = tr`${face === 'a' ? 'A 面' : face === 'b' ? 'B 面' : '侧面'}颜色已设为 ${normalized}`;
      });
      return { ok: true, colors: state.colors };
    },

    /** 显示/隐藏所有零件的法线箭头（+A 面正方向）。 */
    setShowNormals(value) {
      const on = value !== false;
      if (state.showNormals === on) return;
      update((s) => {
        s.showNormals = on;
        s.status = on ? tr('已显示所有零件法线（箭头指向 A 面 +Z）') : tr('已隐藏法线箭头');
      });
    },
    undo() {
      if (history.past.length === 0) return { ok: false, error: 'empty-history' };
      const previous = history.past.pop();
      history.future.push(cloneForHistory(state));
      if (history.future.length > history.limit) history.future.shift();
      history.lastAt = 0;
      history.lastGroup = null;
      previous.status = tr('已撤销上一步');
      emit(previous);
      scheduleSave();
      return { ok: true };
    },

    redo() {
      if (history.future.length === 0) return { ok: false, error: 'empty-history' };
      const next = history.future.pop();
      history.past.push(cloneForHistory(state));
      if (history.past.length > history.limit) history.past.shift();
      history.lastAt = 0;
      history.lastGroup = null;
      next.status = tr('已重做上一步');
      emit(next);
      scheduleSave();
      return { ok: true };
    },

    reset() {
      edit((s) => {
        for (const id of Object.keys(s.parts)) {
          s.parts[id] = {
            ...s.parts[id],
            foldStep: 0,
            freeMatrix: null,
          };
        }
        s.hoverPartId = null;
        s.hoverEdgeId = null;
        s.status = tr('已复位到出厂姿态：折叠、位置与旋转归零（关键帧不变）');
      });
    },

    // —— 绘制 ——
    /** 从任意草稿点起笔：端点会挂起源链（drawResume），第一个新点落下时合并成一条。 */
    startDrawFromPoint(target) {
      const point = draftPointOf(state, target);
      if (!Array.isArray(point)) return { ok: false, error: 'bad-target' };
      edit((s) => {
        const p = [point[0], point[1]];
        s.drawPoints = [p];
        s.drawResume = null;
        s.drawPreview = null;
        s.drawSnapType = null;
        s.snapVertexId = null;
        if (target.kind === 'open') {
          const chain = (s.draftOpenChains || [])[target.chainIndex];
          if (Array.isArray(chain) && chain.length >= 2) {
            const atTail = nearPoint(chain[chain.length - 1], p, 1e-6);
            const atHead = nearPoint(chain[0], p, 1e-6);
            if (atTail || atHead) {
              // 统一把“被点的端点”转到链尾，之后新点永远追加在最后，
              // 橡皮筋也始终从最后落点开始（从 head 起笔时不再跳回另一端）。
              s.drawResume = {
                points: chain.map((q) => [q[0], q[1]]),
                reverse: !atTail,
              };
              s.status = tr('已从该点起笔；下一个落点会接上这条草稿链');
              return;
            }
          }
        }
        s.status = tr('已从该点起笔');
      }, { historyGroup: nextHistoryGroup('draw-start-point') });
      return { ok: true };
    },
    addDrawPoint(point, snappedVertexId = null) {
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return;
      const p = [point[0], point[1]];
      // 每个点单独进历史队列；否则撤销会跳回上一项其它操作。
      edit((s) => {
        if (s.drawResume) {
          const resume = s.drawResume;
          s.drawResume = null;
          const chains = s.draftOpenChains || [];
          const index = chains.findIndex((chain) => samePointList(chain, resume.points));
          if (index >= 0) {
            const base = chains[index];
            const oriented = resume.reverse ? base.slice().reverse() : base;
            s.draftOpenChains = chains.filter((_, i) => i !== index);
            s.drawPoints = [...oriented, p];
          } else {
            s.drawPoints = [...(s.drawPoints || []), p];
          }
        } else {
          s.drawPoints = [...(s.drawPoints || []), p];
        }
        // 点击后不保留吸附标记：标记只应由当前 hover 的参考点驱动，
        // 否则会固定在上一个点，hover 其他参考点时出现“第二个橘点”
        s.snapVertexId = null;
        s.drawSnapType = null;
        s.drawPreview = p;
      }, { historyGroup: 'draw-point-' + Date.now() + '-' + state.drawPoints.length });
    },
    setEditEdgeHover(edge) {
      const normalize = (value) => (value && Array.isArray(value.a) && Array.isArray(value.b)
        ? { a: [value.a[0], value.a[1]], b: [value.b[0], value.b[1]] }
        : null);
      const next = normalize(edge);
      const prev = state.editEdgeHover;
      if (!prev && !next) return;
      if (prev && next &&
        Math.abs(prev.a[0] - next.a[0]) < 1e-9 && Math.abs(prev.a[1] - next.a[1]) < 1e-9 &&
        Math.abs(prev.b[0] - next.b[0]) < 1e-9 && Math.abs(prev.b[1] - next.b[1]) < 1e-9) return;
      update((s) => { s.editEdgeHover = next; });
    },
    setEditEdgeSelection(edge) {
      const normalize = (value) => (value && Array.isArray(value.a) && Array.isArray(value.b)
        ? { a: [value.a[0], value.a[1]], b: [value.b[0], value.b[1]] }
        : null);
      const next = normalize(edge);
      update((s) => { s.editEdgeSelection = next; });
    },
    /** 编辑悬停：线上的插入投影点（只用于渲染）。 */
    setEditInsertPreview(point) {
      const next = Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])
        ? [point[0], point[1]]
        : null;
      const prev = state.editInsertPreview;
      if (!prev && !next) return;
      if (prev && next && Math.abs(prev[0] - next[0]) < 1e-9 && Math.abs(prev[1] - next[1]) < 1e-9) return;
      update((s) => { s.editInsertPreview = next; });
    },
    /** 编辑模式：悬停/选中的点（只用于渲染，不写入文档）。 */
    setEditHover(point) {
      const next = normalizeEditPoint(point);
      if (sameEditPoint(state.editHover, next)) return;
      update((s) => { s.editHover = next; });
    },
    setEditSelection(point) {
      const next = normalizeEditPoint(point);
      if (sameEditPoint(state.editSelection, next) &&
        (state.editSelectionList || []).length === (next ? 1 : 0)) return { ok: true };
      update((s) => {
        s.editSelection = next;
        s.editSelectionList = next ? [next] : [];
      });
      return { ok: true };
    },
    setEditSelectionList(points) {
      const list = [];
      for (const point of Array.isArray(points) ? points : []) {
        const next = normalizeEditPoint(point);
        if (next && !list.some((item) => sameEditPoint(item, next))) list.push(next);
      }
      update((s) => {
        s.editSelectionList = list;
        s.editSelection = list[0] || null;
      });
      return { ok: true, count: list.length };
    },
    clearEditSelection() {
      if (!state.editSelection && !state.editHover && (state.editSelectionList || []).length === 0) return;
      update((s) => { s.editSelection = null; s.editSelectionList = []; s.editHover = null; });
    },
    /** 移动编辑点；拖拽首帧记录历史，后续帧 history:false。 */
    moveEditPoint(target, options = {}) {
      const descriptor = normalizeEditPoint(options.point || state.editSelection);
      if (!descriptor || !Array.isArray(target) || !Number.isFinite(target[0]) || !Number.isFinite(target[1])) {
        return { ok: false, error: 'bad-point' };
      }
      const p = [target[0], target[1]];
      let moved = false;
      edit((s) => {
        moved = moveEditPointInState(s, descriptor, p);
        if (moved) s.status = tr('已移动编辑点');
      }, {
        history: options.history !== false,
        historyGroup: options.historyGroup || ('edit-point-' + Date.now() + '-' + state.editSelection?.vertexId + '-' + state.editSelection?.index),
      });
      return { ok: moved };
    },
    /** 一次 edit 移动多个编辑点（整线拖动用，避免两次状态更新之间的竞态）。 */
    moveEditPoints(entries, options = {}) {
      if (!Array.isArray(entries) || entries.length === 0) return { ok: false, error: 'no-entries' };
      let moved = 0;
      edit((s) => {
        for (const entry of entries) {
          const descriptor = normalizeEditPoint(entry && entry.point);
          if (!descriptor || !Array.isArray(entry.target)) continue;
          if (moveEditPointInState(s, descriptor, entry.target)) moved += 1;
        }
        if (moved > 0) s.status = tr('已移动编辑点');
      }, {
        history: options.history !== false,
        historyGroup: options.historyGroup || ('edit-points-' + Date.now()),
      });
      return { ok: moved > 0, moved };
    },
    finishContour() {
      if (state.drawPoints.length < 3) {
        status(tr('轮廓至少需要 3 个顶点'));
        return { ok: false, error: 'too-few-points' };
      }
      let ring;
      try {
        ring = closeRing(state.drawPoints);
      } catch {
        ring = state.drawPoints.map((p) => [p[0], p[1]]);
      }
      if (!ring || ring.length < 3) {
        status(tr('轮廓无效：顶点不足或重合'));
        return { ok: false, error: 'invalid-ring' };
      }
      edit((s) => {
        s.drawContours = [...s.drawContours, ring];
        s.drawPoints = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.snapVertexId = null;
        s.status = tr`已完成轮廓 ${s.drawContours.length}；点击「生成零件」按奇偶规则合并`;
      }, { historyGroup: 'finish-contour-' + Date.now() });
      return { ok: true };
    },
    /** 在草稿链或已完成轮廓的指定线段后插入一个点（左键点线段 = 切一刀）。 */
    insertDraftPoint(target, point) {
      if (!target || !isFinitePoint(point)) return { ok: false, error: 'bad-point' };
      const p = [point[0], point[1]];
      if (target.kind === 'chain') {
        const index = Number(target.index);
        if (!(index >= 0 && index < state.drawPoints.length)) return { ok: false, error: 'bad-index' };
        edit((s) => {
          s.drawPoints = [...s.drawPoints];
          s.drawPoints.splice(index + 1, 0, p);
          s.status = tr('已在当前轮廓插入一点');
        }, { historyGroup: nextHistoryGroup('draw-insert') });
        return { ok: true };
      }
      if (target.kind === 'open') {
        const ci = Number(target.chainIndex);
        const chain = state.draftOpenChains[ci];
        if (!Array.isArray(chain)) return { ok: false, error: 'bad-chain' };
        const pi = Number(target.pointIndex);
        if (!(pi >= 0 && pi < chain.length)) return { ok: false, error: 'bad-index' };
        edit((s) => {
          s.draftOpenChains = s.draftOpenChains.map((points, index) => {
            if (index !== ci) return points;
            const next = points.slice();
            next.splice(pi + 1, 0, p);
            return next;
          });
          s.status = tr('已在草稿链插入一点');
        }, { historyGroup: nextHistoryGroup('open-insert') });
        return { ok: true };
      }
      if (target.kind === 'contour') {
        const ci = Number(target.contourIndex);
        const ring = state.drawContours[ci];
        if (!Array.isArray(ring) || ring.length < 3) return { ok: false, error: 'bad-contour' };
        const base = openRing(ring);
        const pi = Number(target.pointIndex) % base.length;
        if (!(pi >= 0 && pi < base.length)) return { ok: false, error: 'bad-index' };
        const next = base.slice();
        next.splice(pi + 1, 0, p);
        edit((s) => {
          s.drawContours = s.drawContours.map((item, index) => (index === ci ? closeRing(next) : item));
          s.status = tr('已在已完成轮廓插入一点');
        }, { historyGroup: nextHistoryGroup('contour-insert') });
        return { ok: true };
      }
      return { ok: false, error: 'bad-target' };
    },
    /** 删除草稿点：当前链按 index，已完成轮廓按 contourIndex+pointIndex。 */
    removeDraftPoint(target) {
      if (!target) return { ok: false, error: 'bad-target' };
      if (target.kind === 'chain') {
        const index = Number(target.index);
        if (!(index >= 0 && index < state.drawPoints.length)) return { ok: false, error: 'bad-index' };
        edit((s) => {
          s.drawPoints = s.drawPoints.filter((_, i) => i !== index);
          if (s.drawPoints.length === 0) s.drawPreview = null;
          s.status = tr('已删除草稿点');
        }, { historyGroup: nextHistoryGroup('draw-remove') });
        return { ok: true };
      }
      if (target.kind === 'open') {
        const ci = Number(target.chainIndex);
        const chain = state.draftOpenChains[ci];
        if (!Array.isArray(chain)) return { ok: false, error: 'bad-chain' };
        const pi = Number(target.pointIndex);
        if (!(pi >= 0 && pi < chain.length)) return { ok: false, error: 'bad-index' };
        edit((s) => {
          s.draftOpenChains = s.draftOpenChains
            .map((points, index) => (index === ci ? points.filter((_, i) => i !== pi) : points))
            .filter((points) => points.length > 0);
          s.status = tr('已删除草稿点');
        }, { historyGroup: nextHistoryGroup('open-remove') });
        return { ok: true };
      }
      if (target.kind === 'contour') {
        const ci = Number(target.contourIndex);
        const ring = state.drawContours[ci];
        if (!Array.isArray(ring)) return { ok: false, error: 'bad-contour' };
        const base = openRing(ring);
        if (base.length <= 3) {
          status(tr('轮廓至少保留 3 个顶点；要删除请先「清除绘图」'));
          return { ok: false, error: 'too-few-points' };
        }
        const pi = Number(target.pointIndex) % base.length;
        const next = base.filter((_, index) => index !== pi);
        edit((s) => {
          s.drawContours = s.drawContours.map((item, index) => (index === ci ? closeRing(next) : item));
          s.status = tr('已删除轮廓顶点');
        }, { historyGroup: nextHistoryGroup('contour-remove') });
        return { ok: true };
      }
      return { ok: false, error: 'bad-target' };
    },
    /** 撤销最近添加的一个草稿点（独立于全局 undo，按钮/Backspace 用）。 */
    undoLastDrawPoint() {
      if (!state.drawPoints.length) return { ok: false, error: 'empty' };
      edit((s) => {
        s.drawPoints = s.drawPoints.slice(0, -1);
        s.drawPreview = null;
        s.status = s.drawPoints.length ? tr('已撤销上一点') : tr('已清空当前轮廓');
      }, { historyGroup: nextHistoryGroup('draw-undo-point') });
      return { ok: true };
    },
    /** 结束当前草稿链：保留已落点（转成开放草稿链），下一次点击从新链开始。 */
    endDrawChain() {
      if (!state.drawPoints.length) return { ok: false, error: 'empty' };
      const count = state.drawPoints.length;
      const resumed = !!state.drawResume;
      if (resumed || count < 2) {
        edit((s) => {
          s.drawPoints = [];
          s.drawResume = null;
          s.drawPreview = null;
          s.drawSnapType = null;
          s.snapVertexId = null;
          s.status = resumed ? tr('已取消橡皮筋（源草稿链保持原样）') : tr('已取消橡皮筋');
        }, { historyGroup: nextHistoryGroup('draw-cancel-chain') });
        return { ok: true, count, canceled: true };
      }
      edit((s) => {
        const chain = s.drawPoints.map((p) => [p[0], p[1]]);
        s.draftOpenChains = [...s.draftOpenChains, chain];
        s.drawPoints = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.drawSnapType = null;
        s.snapVertexId = null;
        s.status = tr`已结束当前草稿链（保留 ${Math.max(0, count - 1)} 段线），可从别处继续落点`;
      }, { historyGroup: nextHistoryGroup('draw-end-chain') });
      return { ok: true, count };
    },
    /**
     * 画的时候落点接回一条开放链的端点：把当前链和目标开放链合成一条并结束绘制。
     * 起笔挂起的源链会一起合并；首尾相接时直接闭合成草稿环。
     */
    endDrawAtOpenEndpoint(target) {
      if (!target || target.kind !== 'open') return { ok: false, error: 'bad-target' };
      const chain = state.draftOpenChains[target.chainIndex];
      if (!Array.isArray(chain) || chain.length < 2) return { ok: false, error: 'bad-chain' };
      const atHead = target.pointIndex === 0;
      const atTail = target.pointIndex === chain.length - 1;
      if (!atHead && !atTail) return { ok: false, error: 'not-endpoint' };
      const resume = state.drawResume;
      const chains = state.draftOpenChains || [];
      const sourceIndex = resume ? chains.findIndex((item) => samePointList(item, resume.points)) : -1;
      // 起笔的源链本身就是目标链：点它的另一端 = 直接闭合（>=3 点）
      if (resume && sourceIndex === target.chainIndex) {
        if (chain.length < 3) {
          status(tr('至少 3 个点才能闭合成环'));
          return { ok: false, error: 'too-few-points' };
        }
        edit((s) => {
          closeChainInState(s, 'open', sourceIndex, chain);
          s.drawPoints = [];
          s.drawResume = null;
          s.drawPreview = null;
          s.drawSnapType = null;
          s.status = tr('已闭合草稿环');
        }, { historyGroup: nextHistoryGroup('draw-close-ring') });
        return { ok: true, closed: true };
      }
      let active = (state.drawPoints || []).map((p) => [p[0], p[1]]);
      if (resume && sourceIndex >= 0) {
        const source = resume.reverse ? chains[sourceIndex].slice().reverse() : chains[sourceIndex].slice();
        active = [...source, ...active.slice(1)];
      }
      const orientedTarget = atHead ? chain.slice() : chain.slice().reverse();
      const merged = [...active];
      if (merged.length > 0 && nearPoint(merged[merged.length - 1], orientedTarget[0], 1e-6)) {
        merged.push(...orientedTarget.slice(1));
      } else {
        merged.push(...orientedTarget);
      }
      const closes = merged.length >= 4 && nearPoint(merged[0], merged[merged.length - 1], 1e-6);
      edit((s) => {
        s.draftOpenChains = (s.draftOpenChains || []).filter(
          (_, index) => index !== target.chainIndex && index !== sourceIndex,
        );
        if (closes) {
          s.drawContours = [...(s.drawContours || []), closeRing(merged.slice(0, -1))];
        } else {
          s.draftOpenChains = [...s.draftOpenChains, merged];
        }
        s.drawPoints = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.drawSnapType = null;
        s.snapVertexId = null;
        s.status = closes
          ? tr('已连回已有开放点并闭合，本次绘制结束')
          : tr('已连回已有开放点，本次绘制结束');
      }, { historyGroup: nextHistoryGroup('draw-join-open') });
      return { ok: true };
    },
    /** 删除草稿线段：链断成两截，闭环打开成一条草稿链。 */
    /** 取：右键框选擦除——删掉框内（任一点落入）的整条草稿链/闭环。 */
    eraseDraftInBox(rect) {
      if (!rect || !rect.a || !rect.b) return { ok: false, error: 'bad-rect' };
      const minX = Math.min(rect.a[0], rect.b[0]);
      const maxX = Math.max(rect.a[0], rect.b[0]);
      const minY = Math.min(rect.a[1], rect.b[1]);
      const maxY = Math.max(rect.a[1], rect.b[1]);
      const inside = (p) =>
        Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
        p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY;
      let removed = 0;
      edit((s) => {
        // 只擦除框内的草稿点；被删点把线断开，保留框外的连续段。
        // 不要把“框内碰到一个点”升级成删除整条链/整个环。
        const splitRuns = (points) => {
          const runs = [];
          let run = [];
          for (const p of points) {
            if (inside(p)) {
              removed += 1;
              if (run.length >= 2) runs.push(run);
              run = [];
            } else {
              run.push([p[0], p[1]]);
            }
          }
          if (run.length >= 2) runs.push(run);
          return runs;
        };
        const nextChains = [];
        for (const chain of s.draftOpenChains || []) {
          if (!Array.isArray(chain) || !chain.some(inside)) {
            if (Array.isArray(chain)) nextChains.push(chain);
            continue;
          }
          nextChains.push(...splitRuns(chain));
        }
        const active = Array.isArray(s.drawPoints) ? s.drawPoints : [];
        if (active.some(inside)) {
          nextChains.push(...splitRuns(active));
          s.drawPoints = [];
          s.drawResume = null;
        }
        const nextContours = [];
        for (const ring of s.drawContours || []) {
          const base = openRing(ring);
          if (!base.some(inside)) {
            nextContours.push(ring);
            continue;
          }
          // 闭环被擦掉一段后打开成一条或多条开放链（不再自动闭合）。
          const outside = base.map((p) => !inside(p));
          removed += outside.filter((v) => !v).length;
          let startIdx = outside.findIndex(Boolean);
          if (startIdx < 0) continue;
          let run = [];
          for (let k = 0; k < base.length; k += 1) {
            const p = base[(startIdx + k) % base.length];
            if (inside(p)) {
              if (run.length >= 2) nextChains.push(run);
              run = [];
            } else {
              run.push([p[0], p[1]]);
            }
          }
          if (run.length >= 2) nextChains.push(run);
        }
        s.drawContours = nextContours;
        s.draftOpenChains = nextChains;
        if (removed > 0) {
          s.drawResume = null;
          s.drawPreview = null;
          s.drawSnapType = null;
          s.snapVertexId = null;
        }
        s.status = removed > 0 ? tr`已擦除框内 ${removed} 个草稿点` : tr('框内没有草稿点');
      }, { historyGroup: nextHistoryGroup('draft-erase-box') });
      return { ok: true, removed };
    },
    removeDraftSegment(target) {
      if (!target) return { ok: false, error: 'bad-target' };
      if (target.kind === 'chain' && !(target.index >= 0 && target.index < state.drawPoints.length - 1)) {
        return { ok: false, error: 'bad-index' };
      }
      if (target.kind === 'open') {
        const chain = state.draftOpenChains[target.chainIndex];
        if (!Array.isArray(chain) || !(target.pointIndex >= 0 && target.pointIndex < chain.length - 1)) {
          return { ok: false, error: 'bad-index' };
        }
      }
      if (target.kind === 'contour' && !Array.isArray(state.drawContours[target.contourIndex])) {
        return { ok: false, error: 'bad-contour' };
      }
      let ok = false;
      edit((s) => {
        ok = removeDraftSegmentInState(s, target).ok;
        if (ok) s.status = tr('已删除草稿线段');
      }, { historyGroup: nextHistoryGroup('draft-segment') });
      return ok ? { ok: true } : { ok: false, error: 'bad-target' };
    },
    // 说明：旧的“参考选中”路径（toggleGuideVertexSelection / toggleGuideEdgeSelection /
    // commitGuideSelection / guideSelectionInfo）已从 UI 移除，仅保留给旧 API 与回归测试；
    // 新的「取」把参考几何直接落成草稿，和手绘共用同一套数据与推断。
    /** 取：把一条参考边落成草稿线段；同一条边再点一次则移除。 */
    addGuideEdgeToDraft(edgeId) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg || seg.guide !== true) return { ok: false, error: 'not-guide-edge' };
      const va = state.vertices[seg.a];
      const vb = state.vertices[seg.b];
      if (!va || !vb || !isFinitePoint(va.pos) || !isFinitePoint(vb.pos)) {
        return { ok: false, error: 'bad-guide' };
      }
      let result = null;
      edit((s) => {
        result = addDraftSegmentInState(s, va.pos, vb.pos, { toggle: false });
        if (result.removed) s.status = tr('已从草稿移除该参考边');
        else if (result.closed) s.status = tr('已用参考边闭合一条草稿环');
        else s.status = tr('已把参考边加入草稿');
      }, { historyGroup: nextHistoryGroup('pick-edge') });
      return result || { ok: false };
    },
    /** 取：把一个参考顶点追加到当前草稿链（等价“画”的顶点吸附点击）。 */
    addGuideVertexToDraft(vertexId) {
      const vertex = state.vertices && state.vertices[vertexId];
      if (!vertex || vertex.guide !== true || !isFinitePoint(vertex.pos)) {
        return { ok: false, error: 'bad-vertex' };
      }
      edit((s) => {
        const p = snapToDraftPoint(s, vertex.pos);
        const active = s.drawPoints || [];
        if (active.length > 0) {
          if (nearPoint(active[active.length - 1], p, 1e-6)) {
            s.status = tr('该顶点已在当前链末尾');
            return;
          }
          if (nearPoint(active[0], p, 1e-6)) {
            if (active.length >= 3) {
              closeChainInState(s, 'chain', -1, active);
              s.status = tr('已闭合草稿环');
            } else {
              s.status = tr('至少 3 个点才能闭合成环');
            }
            return;
          }
          if (active.slice(1, -1).some((candidate) => nearPoint(candidate, p, 1e-6))) {
            s.status = tr('该顶点已在当前链上');
            return;
          }
          s.drawPoints = [...active, p];
          s.status = tr('已加入参考顶点到当前链');
          return;
        }
        // 没有当前链：优先从一条端点匹配的开放链接着画
        const chains = s.draftOpenChains || [];
        for (let i = chains.length - 1; i >= 0; i -= 1) {
          const end = chainEndMatch(chains[i], p);
          if (!end) continue;
          s.drawPoints = end === 'tail' ? chains[i].slice() : chains[i].slice().reverse();
          s.draftOpenChains = chains.filter((_, index) => index !== i);
          s.status = tr('已从该参考顶点继续');
          return;
        }
        s.drawPoints = [p];
        s.status = tr('已从参考顶点开始新链');
      }, { historyGroup: nextHistoryGroup('pick-vertex') });
      return { ok: true };
    },
    /** 取：框选一批参考顶点，把由它们围出的边整批加入草稿。 */
    addGuideVerticesToDraft(ids) {
      const selected = new Set(
        (Array.isArray(ids) ? ids : []).filter(
          (id) => state.vertices && state.vertices[id] && state.vertices[id].guide === true,
        ),
      );
      if (selected.size === 0) return { ok: true, changed: 0 };
      const edges = [];
      for (const seg of Object.values(state.lineSegs || {})) {
        if (!seg || seg.guide !== true) continue;
        if (!selected.has(seg.a) || !selected.has(seg.b)) continue;
        const va = state.vertices[seg.a];
        const vb = state.vertices[seg.b];
        if (va && vb && isFinitePoint(va.pos) && isFinitePoint(vb.pos)) edges.push([va.pos, vb.pos]);
      }
      if (edges.length === 0) {
        status(tr('框选内没有可加入的参考边'));
        return { ok: true, changed: 0 };
      }
      edit((s) => {
        for (const [a, b] of edges) addDraftSegmentInState(s, a, b, { toggle: false });
        s.status = tr`已把 ${edges.length} 条参考边加入草稿`;
      }, { historyGroup: nextHistoryGroup('pick-marquee') });
      return { ok: true, edges: edges.length };
    },
    /** 双击前的预检：该参考边是否有闭环（不写文档）。 */
    previewGuideCycle(edgeId) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg || seg.guide !== true) return { ok: false, error: 'not-guide-edge' };
      return findGuideCycleEdges(state, edgeId);
    },
    /** 取：双击参考边，把它所在的最短闭环整条落成草稿环。 */
    addGuideCycleToDraft(edgeId) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg || seg.guide !== true) return { ok: false, error: 'not-guide-edge' };
      const cycle = findGuideCycleEdges(state, edgeId);
      if (!cycle.ok) {
        status(tr('该边不在任何闭环中'));
        return cycle;
      }
      edit((s) => {
        for (const id of cycle.edgeIds) {
          const item = s.lineSegs[id];
          const va = item && s.vertices[item.a];
          const vb = item && s.vertices[item.b];
          if (!va || !vb || !isFinitePoint(va.pos) || !isFinitePoint(vb.pos)) continue;
          addDraftSegmentInState(s, va.pos, vb.pos, { toggle: false });
        }
        s.status = tr`已把闭环 ${cycle.edgeIds.length} 条边加入草稿`;
      }, { historyGroup: nextHistoryGroup('pick-cycle') });
      return { ok: true, edgeIds: cycle.edgeIds };
    },
    /** 生成零件：提交全部合法闭环（手绘 + 参考选取），保留未闭合草稿。 */
    commitDrawParts() {
      const info = buildDraftInfo(state);
      const pendingInferred = Array.isArray(state.inferredRings) ? state.inferredRings : [];
      if (!info.rings.length && pendingInferred.length === 0) {
        const reason = info.error === 'branch'
          ? tr('生成零件：草稿有分叉点，请先删除多余线段')
          : info.error === 'open-chain'
            ? tr('生成零件：草稿还没有形成闭环')
            : tr('没有可生成的轮廓：请先在图纸模式绘制并完成轮廓');
        status(reason);
        return { ok: false, error: info.error || 'no-rings', info };
      }
      const inferredRings = Array.isArray(state.inferredRings) ? state.inferredRings : [];
      // 自动预览环与草稿环可能重复（同一批参考边），按坐标签名去重后再 even-odd 分组。
      const allRings = uniqueRings(inferredRings, info.rings);
      if (!allRings.length) {
        const reason = info.error === 'branch'
          ? tr('生成零件：草稿有分叉点，请先删除多余线段')
          : info.error === 'open-chain'
            ? tr('生成零件：草稿还没有形成闭环')
            : tr('没有可生成的轮廓：请先在图纸模式绘制并完成轮廓');
        status(reason);
        return { ok: false, error: info.error || 'no-rings', info };
      }
      let groups;
      try {
        groups = evenOddRings(allRings);
      } catch (err) {
        status(tr`轮廓合并失败：${err?.message || err}`);
        return { ok: false, error: 'merge-failed' };
      }
      if (!groups || !groups.length) {
        status(tr('轮廓合并失败：未生成有效零件'));
        return { ok: false, error: 'merge-failed' };
      }
      let created = 0;
      edit((s) => {
        created = appendPartsFromGroups(s, groups);
        // 不选中新零件，也不退出绘图：保持「绘图」激活，可继续连续绘草图。
        s.selectedPartIds = [];
        s.selectedPartId = null;
        s.selectedEdgeIds = [];
        // 生成 = 本次绘制任务结束：草图整体清空（未闭合部分也清），可用撤销恢复。
        s.inferredRings = [];
        s.inferredEdgeIds = [];
        s.drawContours = [];
        s.drawPoints = [];
        s.draftOpenChains = [];
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.drawResume = null;
        s.drawPreview = null;
        s.drawSnapType = null;
        s.snapVertexId = null;
        s.status = tr`已生成 ${created} 个零件，草图已清空（可撤销）`;
      });
      return { ok: true, count: created, rings: info.rings.length };
    },
    /** 选点模式：框选 SVG guide 顶点，按顶点切换选中集合。 */
    toggleGuideVertexSelection(ids) {
      const incoming = (Array.isArray(ids) ? ids : [])
        .filter((id) => state.vertices && state.vertices[id] && state.vertices[id].guide === true);
      if (incoming.length === 0) return { ok: true, changed: 0 };
      const next = new Set(Array.isArray(state.selectedGuideVertexIds) ? state.selectedGuideVertexIds : []);
      let changed = 0;
      for (const id of incoming) {
        if (next.has(id)) {
          next.delete(id);
          changed += 1;
        } else {
          next.add(id);
          changed += 1;
        }
      }
      edit((s) => {
        s.selectedGuideVertexIds = Array.from(next);
        // 框选/点选顶点后，旧的单边排除不再保留，便于重新按端点推导边。
        s.excludedGuideEdgeIds = [];
        const info = buildGuideSelectionInfo(s);
        s.guideSelectionStatus = compactGuideSelectionStatus(info);
        s.status = guideSelectionStatusText(s.guideSelectionStatus);
      }, { historyGroup: nextHistoryGroup('guide-vertex') });
      return { ok: true, changed };
    },
    /** 单击边：切换显式边；若该边由顶点推导而来，则用排除边关掉。 */
    toggleGuideEdgeSelection(edgeId) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg || seg.guide !== true) return { ok: false, error: 'not-guide-edge' };
      const before = buildGuideSelectionInfo(state);
      const wasEffective = before.edgeIds.includes(edgeId);
      edit((s) => {
        const explicit = new Set(Array.isArray(s.selectedGuideEdgeIds) ? s.selectedGuideEdgeIds : []);
        const excluded = new Set(Array.isArray(s.excludedGuideEdgeIds) ? s.excludedGuideEdgeIds : []);
        if (wasEffective) {
          explicit.delete(edgeId);
          excluded.add(edgeId);
        } else {
          explicit.add(edgeId);
          excluded.delete(edgeId);
        }
        s.selectedGuideEdgeIds = Array.from(explicit);
        s.excludedGuideEdgeIds = Array.from(excluded);
        const info = buildGuideSelectionInfo(s);
        s.guideSelectionStatus = compactGuideSelectionStatus(info);
        s.status = guideSelectionStatusText(s.guideSelectionStatus);
      }, { historyGroup: nextHistoryGroup('guide-edge') });
      return { ok: true, selected: !wasEffective };
    },
    /** 双击边：在完整 guide 图中找包含该边的最短闭环，加入当前选择。 */
    selectGuideEdgeCycle(edgeId) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg || seg.guide !== true) return { ok: false, error: 'not-guide-edge' };
      const cycle = findGuideCycleEdges(state, edgeId);
      if (!cycle.ok) {
        status(tr('该边不在任何闭环中'));
        return cycle;
      }
      edit((s) => {
        const explicit = new Set(Array.isArray(s.selectedGuideEdgeIds) ? s.selectedGuideEdgeIds : []);
        const excluded = new Set(Array.isArray(s.excludedGuideEdgeIds) ? s.excludedGuideEdgeIds : []);
        for (const id of cycle.edgeIds) {
          explicit.add(id);
          excluded.delete(id);
        }
        s.selectedGuideEdgeIds = Array.from(explicit);
        s.excludedGuideEdgeIds = Array.from(excluded);
        const info = buildGuideSelectionInfo(s);
        s.guideSelectionStatus = compactGuideSelectionStatus(info);
        s.status = tr`已选中闭环 ${cycle.edgeIds.length} 条边`;
      }, { historyGroup: nextHistoryGroup('guide-cycle') });
      return { ok: true, edgeIds: cycle.edgeIds };
    },
    clearGuideSelection() {
      const hasVertices = Array.isArray(state.selectedGuideVertexIds) && state.selectedGuideVertexIds.length > 0;
      const hasEdges = Array.isArray(state.selectedGuideEdgeIds) && state.selectedGuideEdgeIds.length > 0;
      const hasExcluded = Array.isArray(state.excludedGuideEdgeIds) && state.excludedGuideEdgeIds.length > 0;
      if (!hasVertices && !hasEdges && !hasExcluded && !state.guideSelectionStatus) return;
      edit((s) => {
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.status = tr('已清空 SVG 选点');
      }, { historyGroup: nextHistoryGroup('guide-clear') });
    },
    guideSelectionInfo() {
      return buildGuideSelectionInfo(state);
    },
    /** 把选中的 SVG guide 边按闭环加入当前手绘轮廓并生成零件。 */
    commitGuideSelection() {
      const info = buildGuideSelectionInfo(state);
      if (!info.ok) {
        const message = info.error === 'open-chain'
          ? tr`SVG 选边没有闭合环（已忽略 ${info.ignoredEdgeCount || 0} 条悬边/桥）`
          : info.error === 'branch'
            ? tr`删除悬边后仍有分叉：有 ${info.branch.length} 个顶点度数大于 2`
            : info.error === 'no-edges'
              ? tr('SVG 选边没有有效边：至少需要直线上两个顶点都被选中')
              : info.error === 'too-few-vertices'
                ? tr('SVG 选边形成的闭环顶点不足 3 个')
                : tr('SVG 选边没有形成完整闭环');
        status(message);
        return { ok: false, error: info.error, info };
      }
      const contours = [...(state.drawContours || []), ...info.cycles];
      let groups;
      try {
        groups = evenOddRings(contours);
      } catch (err) {
        status(tr`SVG 选边合并失败：${err?.message || err}`);
        return { ok: false, error: 'merge-failed' };
      }
      if (!groups || !groups.length) {
        status(tr('SVG 选边合并失败：未生成有效零件'));
        return { ok: false, error: 'merge-failed' };
      }
      let created = 0;
      edit((s) => {
        created = appendPartsFromGroups(s, groups);
        // 与手绘生成一致：不自动选中新零件，绘图工具保持激活。
        s.selectedPartIds = [];
        s.selectedPartId = null;
        s.selectedEdgeIds = [];
        s.drawContours = [];
        s.drawPoints = [];
        s.drawPreview = null;
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.status = tr`已从 SVG 选边生成 ${created} 个零件（${info.cycles.length} 个闭环` +
          (Array.isArray(info.autoClosed) && info.autoClosed.length > 0 ? tr`，自动闭合 ${info.autoClosed.length} 个缺口` : '') +
          (info.ignoredEdgeCount ? tr`，忽略 ${info.ignoredEdgeCount} 条悬边/桥` : '') + '）';
      });
      return { ok: true, count: created, cycles: info.cycles.length, ignoredEdgeCount: info.ignoredEdgeCount };
    },
    /** 清除所有已完成的绘图轮廓和当前草稿；不删除零件/SVG 参考线。 */
    clearDrawings() {
      const contourCount = Array.isArray(state.drawContours) ? state.drawContours.length : 0;
      const inferredCount = Array.isArray(state.inferredRings) ? state.inferredRings.length : 0;
      const pointCount = Array.isArray(state.drawPoints) ? state.drawPoints.length : 0;
      const openCount = Array.isArray(state.draftOpenChains) ? state.draftOpenChains.length : 0;
      if (contourCount === 0 && inferredCount === 0 && pointCount === 0 && openCount === 0) {
        status(tr('没有可清除的绘图'));
        return { ok: false, error: 'empty' };
      }
      edit((s) => {
        s.drawContours = [];
        s.inferredRings = [];
        s.inferredEdgeIds = [];
        s.drawPoints = [];
        s.draftOpenChains = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.snapVertexId = null;
        s.status = tr`已清除 ${contourCount} 个已完成轮廓${pointCount > 0 ? '和当前草稿' : ''}`;
      }, { historyGroup: 'clear-drawings-' + Date.now() });
      return { ok: true, contourCount, pointCount, openCount };
    },
    cancelDraw() {
      edit((s) => {
        s.drawPoints = [];
        s.drawResume = null;
        s.drawPreview = null;
        s.snapVertexId = null;
        s.status = s.drawContours.length ? tr('已取消当前轮廓（已完成轮廓仍保留）') : tr('已取消绘制');
      }, { historyGroup: 'cancel-draw-' + Date.now() });
    },

    // —— 数据 ——
    importSvgText(text, name = 'reference.svg', options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      const curveSegments = normalizeSvgCurveSegments(
        opts.curveSegments !== undefined ? opts.curveSegments : state.svgCurveSegments,
      );
      const autoOptimize = opts.autoOptimize !== false;
      const clearGuides = opts.clearGuides !== false;
      if (typeof text !== 'string' || !text.trim()) {
        status(tr('SVG 内容为空'));
        return { ok: false, error: 'empty' };
      }
      let parsed;
      try {
        parsed = parseSvg(text, { curveSegments });
      } catch (err) {
        status(tr`SVG 解析失败：${err?.message || err}`);
        return { ok: false, error: 'parse-failed' };
      }
      if (!parsed || !parsed.ok) {
        status(tr`SVG 解析失败：${parsed?.error || '不是有效的 SVG 直线图'}`);
        return { ok: false, error: parsed?.error || 'parse-failed' };
      }
      if (!parsed.segments || !parsed.segments.length) {
        status(tr('SVG 中没有可用的直线段（仅支持 <line> 与直线 <path>）'));
        return { ok: false, error: 'no-segments' };
      }
      let merged;
      let guideCleanStats = null;
      // 项目已校准过就乘累计比例，否则参考线会和模型差一个校准系数。
      const importScale = referenceImportScale(state);
      try {
        // SVG 的 y 轴向下，画布世界坐标 y 轴向上：导入时统一翻转 Y。
        // 新参考文件替换旧参考层，因此不再叠加旧 referenceTransform。
        const worldSegments = parsed.segments.map((seg) => ({
          a: [seg.a[0] * importScale, -seg.a[1] * importScale],
          b: [seg.b[0] * importScale, -seg.b[1] * importScale],
        }));
        merged = splitAndMerge(worldSegments);
        // 自动优化（旧「一键优化」的升级入口）：贴合拆分 + 共线合并。
        // 基础 splitAndMerge 始终执行；关闭自动优化时保留更多节点/线头。
        if (autoOptimize) {
          const normalized = normalizeGuideGraph(merged);
          merged = normalized.graph;
          guideCleanStats = normalized.stats;
        }
      } catch (err) {
        status(tr`SVG 线段求交失败：${err?.message || err}`);
        return { ok: false, error: 'split-failed' };
      }
      const idMap = {};
      edit((s) => {
        // 替换旧参考层；参考线按“同时清空”开关决定是否删除，PNG 图始终替换。
        if (clearGuides) removeGuideLayer(s);
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.referenceImage = null;
        const vertexList = Object.values(merged.vertices || {});
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const v of vertexList) {
          const x = Number(v.pos[0]);
          const y = Number(v.pos[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
        const svgWidth = Number.isFinite(minX) ? Math.max(1, maxX - minX) : 1;
        const svgHeight = Number.isFinite(minY) ? Math.max(1, maxY - minY) : 1;
        s.referenceMeta = normalizeReferenceMeta({
          name,
          width: svgWidth,
          height: svgHeight,
          kind: 'svg',
        });
        s.referenceTransform = IDENTITY_2D.slice();
        s.referenceScale = 1;
        s.referenceRotation = 0;
        s.referenceEdit = false;
        s.showGuides = true;
        s.svgCurveSegments = curveSegments;
        for (const v of Object.values(merged.vertices || {})) {
          const id = nextId(s, 'vertex').id;
          s.counters.vertex = (s.counters.vertex || 1) + 1;
          idMap[v.id] = id;
          s.vertices[id] = { id, pos: [v.pos[0], v.pos[1]], guide: true };
        }
        for (const seg of Object.values(merged.lineSegs || {})) {
          const a = idMap[seg.a];
          const b = idMap[seg.b];
          if (!a || !b) continue;
          const id = nextId(s, 'seg').id;
          s.counters.seg = (s.counters.seg || 1) + 1;
          s.lineSegs[id] = { id, a, b, guide: true };
        }
        const stats = parsed.stats || {};
        const shapeCount = Number.isFinite(stats.shapes) ? stats.shapes : null;
        s.status = tr`SVG 导入完成：${shapeCount !== null ? tr`${shapeCount} 个形状，` : ''}新增 ${
          Object.keys(merged.vertices || {}).length
        } 个可吸附顶点、${Object.keys(merged.lineSegs || {}).length} 条参考线（曲线精度 ${
          curveSegments
        } 段/整圆）` + guideCleanNote(guideCleanStats) + referenceImportNote(state, importScale);
      });
      return {
        ok: true,
        vertices: Object.keys(merged.vertices || {}).length,
        segments: Object.keys(merged.lineSegs || {}).length,
        cleaned: guideCleanStats,
      };
    },
    /** 整理现有 SVG 参考线：贴合拆分 + 共线合并（一次 edit，可撤销）。 */
    optimizeGuideLayer() {
      const guideSegIds = Object.keys(state.lineSegs || {}).filter(
        (id) => state.lineSegs[id] && state.lineSegs[id].guide === true,
      );
      if (guideSegIds.length === 0) {
        status(tr('没有可整理的 SVG 参考线'));
        return { ok: false, error: 'no-guides' };
      }
      const graph = { vertices: {}, lineSegs: {} };
      const usedVertexIds = new Set();
      for (const id of guideSegIds) {
        const seg = state.lineSegs[id];
        graph.lineSegs[id] = { id, a: seg.a, b: seg.b };
        usedVertexIds.add(seg.a);
        usedVertexIds.add(seg.b);
      }
      for (const vid of usedVertexIds) {
        const vertex = state.vertices[vid];
        if (!vertex || !isFinitePoint(vertex.pos)) continue;
        graph.vertices[vid] = { id: vid, pos: vertex.pos };
      }
      const normalized = normalizeGuideGraph(graph);
      const stats = normalized.stats;
      if (!stats.mergedVertices && !stats.splitCuts) {
        status(tr('参考线已经是最简形式，无需整理'));
        return { ok: true, unchanged: true, stats };
      }
      edit((s) => {
        for (const id of Object.keys(s.lineSegs)) {
          if (s.lineSegs[id] && s.lineSegs[id].guide === true) delete s.lineSegs[id];
        }
        for (const id of Object.keys(s.vertices)) {
          if (s.vertices[id] && s.vertices[id].guide === true) delete s.vertices[id];
        }
        const vertexMap = {};
        for (const vertex of Object.values(normalized.graph.vertices)) {
          const id = nextId(s, 'vertex').id;
          s.counters.vertex = (s.counters.vertex || 1) + 1;
          vertexMap[vertex.id] = id;
          s.vertices[id] = { id, pos: [vertex.pos[0], vertex.pos[1]], guide: true };
        }
        for (const seg of Object.values(normalized.graph.lineSegs)) {
          const a = vertexMap[seg.a];
          const b = vertexMap[seg.b];
          if (!a || !b) continue;
          const id = nextId(s, 'seg').id;
          s.counters.seg = (s.counters.seg || 1) + 1;
          s.lineSegs[id] = { id, a, b, guide: true };
        }
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.status = tr`参考线已整理：${guideCleanSummary(stats)}`;
      });
      return { ok: true, stats };
    },
    /** 导入 PNG/JPEG 参考图（dataURL 仅当前会话；尺寸/变换写入持久化元数据）。 */
    importReferenceImage(dataUrl, width, height, name, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      const clearGuides = opts.clearGuides !== false;
      const w = Number(width);
      const h = Number(height);
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        status(tr('参考图导入失败：不是有效的图片 dataURL'));
        return { ok: false, error: 'bad-image' };
      }
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        status(tr('参考图导入失败：图片尺寸无效'));
        return { ok: false, error: 'bad-size' };
      }
      const meta = normalizeReferenceMeta({ name, width: w, height: h });
      const prevMeta = normalizeReferenceMeta(state.referenceMeta);
      const sameSize = !!prevMeta && Math.abs(prevMeta.width - w) < 1e-6 && Math.abs(prevMeta.height - h) < 1e-6;
      // 已校准项目：新图片按累计比例放置（1 图像像素 = 1 原始单位 × 比例）。
      const importScale = referenceImportScale(state);
      edit((s) => {
        // 新参考图替换旧位图；参考线按“同时清空”开关决定是否删除。
        if (clearGuides) removeGuideLayer(s);
        if (!sameSize) {
          s.referenceTransform = [importScale, 0, 0, importScale, 0, 0];
          s.referenceScale = normalizeReferenceScale(importScale);
          s.referenceRotation = 0;
        }
        s.referenceImage = { dataUrl, width: w, height: h, name: meta.name };
        s.referenceMeta = meta;
        s.referenceEdit = false;
        s.showGuides = true;
        s.status = tr`参考图已导入：${meta.name}（${Math.round(w)}×${Math.round(h)}，仅当前会话保留）` +
          referenceImportNote(state, importScale);
      });
      return { ok: true, meta, sameSize };
    },

    /** 进入/退出参考图编辑模式（仅 2D）。 */
    setReferenceEdit(on) {
      const next = on !== false;
      edit((s) => {
        s.referenceEdit = next;
        s.status = next ? tr('调整参考图：拖动可整体移动，使用工具按钮缩放/翻转/旋转') : tr('已退出参考图调整');
      }, { history: false });
      return { ok: true, referenceEdit: next };
    },

    /** 参考图层整体变换（guide 顶点烘焙 + PNG 仿射矩阵）。 */
    transformReference(op) {
      const type = op && op.type;
      if (!type) return { ok: false, error: 'bad-op' };
      if (!state.referenceImage && guideVertexIds(state).size === 0) {
        status(tr('没有可变换的参考图或参考线'));
        return { ok: false, error: 'no-reference' };
      }
      const current = normalizeReferenceTransform(state.referenceTransform);
      let base = null;
      if (type === 'translate') {
        const dx = Number(op.dx) || 0;
        const dy = Number(op.dy) || 0;
        if (dx === 0 && dy === 0) return { ok: true, unchanged: true };
        base = [1, 0, 0, 1, dx, dy];
      } else if (type === 'scale') {
        const f = Number(op.factor);
        if (!Number.isFinite(f) || f <= 0) return { ok: false, error: 'bad-factor' };
        base = [f, 0, 0, f, 0, 0];
      } else if (type === 'rotate') {
        const angle = Number(op.angle) || 0;
        const c = Math.cos(angle);
        const sn = Math.sin(angle);
        base = [c, sn, -sn, c, 0, 0];
      } else if (type === 'flipX') {
        base = [-1, 0, 0, 1, 0, 0];
      } else if (type === 'flipY') {
        base = [1, 0, 0, -1, 0, 0];
      } else if (type === 'reset') {
        if (isIdentity2D(current)) return { ok: true, unchanged: true };
        edit((s) => {
          applyAffineToGuides(s, invertAffine2D(current));
          s.referenceTransform = IDENTITY_2D.slice();
          s.referenceScale = 1;
          s.referenceRotation = 0;
          s.status = tr('参考图变换已重置');
        });
        return { ok: true };
      } else {
        return { ok: false, error: 'bad-op' };
      }
      const center = referencePivot(state);
      const matrix = type === 'translate' ? base : affineAroundCenter(center, base);
      edit((s) => {
        applyAffineToGuides(s, matrix);
        s.referenceTransform = multiplyAffine2D(matrix, current);
        if (type === 'scale') {
          s.referenceScale = normalizeReferenceScale(normalizeReferenceScale(s.referenceScale) * Number(op.factor));
        } else if (type === 'rotate') {
          s.referenceRotation = normalizeReferenceRotation(
            normalizeReferenceRotation(s.referenceRotation) + (Number(op.angle) * 180) / Math.PI,
          );
        }
        const label =
          type === 'translate' ? tr('移动') :
          type === 'scale' ? tr('缩放') :
          type === 'rotate' ? tr('旋转') :
          type === 'flipX' ? tr('水平翻转') : tr('垂直翻转');
        s.status = tr`参考图已${label}`;
      });
      return { ok: true };
    },

    /** 清除参考图与参考线（保留零件）。 */
    clearReference() {
      const guideIds = guideVertexIds(state);
      let removedSegments = 0;
      edit((s) => {
        for (const [id, seg] of Object.entries(s.lineSegs || {})) {
          if (seg && seg.guide === true) {
            delete s.lineSegs[id];
            removedSegments += 1;
          }
        }
        for (const id of Object.keys(s.vertices || {})) {
          if (guideIds.has(id)) delete s.vertices[id];
        }
        s.referenceImage = null;
        s.referenceMeta = null;
        s.selectedGuideVertexIds = [];
        s.selectedGuideEdgeIds = [];
        s.excludedGuideEdgeIds = [];
        s.guideSelectionStatus = null;
        s.referenceTransform = IDENTITY_2D.slice();
        s.referenceScale = 1;
        s.referenceRotation = 0;
        s.referenceEdit = false;
        s.status = tr`已清除参考图（${removedSegments} 条参考线）`;
      });
      return { ok: true, removedSegments };
    },

    clearAll() {
      resetDocumentState(tr('已清空全部数据'));
      return { ok: true };
    },

    /** 实验：所有零件的折叠刻度取反（360°-θ 归一化等价于 -θ）；不改时间轴。 */
    invertHinges(partIds = null) {
      let count = 0;
      const allowed = Array.isArray(partIds) ? new Set(partIds.filter((id) => typeof id === 'string')) : null;
      edit((s) => {
        for (const id of Object.keys(s.parts || {})) {
          if (allowed && !allowed.has(id)) continue;
          const part = s.parts[id];
          if (!part) continue;
          const step = Number(part.foldStep) || 0;
          if (!step) continue;
          s.parts[id] = { ...part, foldStep: -step };
          count += 1;
        }
        s.status = tr`铰链取反：${count} 个零件（实验）`;
      });
      return { ok: true, count };
    },

    /** 文件 → 新建：先落盘新项目，成功后再清空文档/历史。 */
    /**
     * 后端版「另存为新项目」：把当前项目数据复制成一个新项目，原项目保持不变。
     * 不重置内存文档——调用方通常在成功后刷新页面切到副本。
     */
    async duplicateProjectAs(name = tr('未命名项目')) {
      const projectName = typeof name === 'string' && name.trim() ? name.trim() : tr('未命名项目');
      if (!persistence || typeof persistence.createProject !== 'function' || persistence.kind !== 'http') {
        return { ok: false, error: 'no-backend' };
      }
      try {
        // 先确保源项目最新内容已落盘，再复制。
        await saveNow();
        const data = serializeState(state);
        data.storageVersion = STORAGE_VERSION;
        data.showNormals = state.showNormals !== false;
        const project = await persistence.createProject(data, projectName);
        return { ok: true, project };
      } catch (err) {
        console.error(tr('[paper-fold] 另存为新项目失败'), err);
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    },
    async newProject(name = tr('未命名项目')) {
      const projectName = typeof name === 'string' && name.trim() ? name.trim() : tr('未命名项目');
      if (persistence && typeof persistence.createProject === 'function') {
        const fresh = createState();
        const data = serializeState(fresh);
        data.storageVersion = STORAGE_VERSION;
        data.showNormals = fresh.showNormals !== false;
        try {
          const project = await persistence.createProject(data, projectName);
          resetDocumentState(tr('已新建项目：图纸模式'));
          return { ok: true, project };
        } catch (err) {
          console.error(tr('[paper-fold] 新建磁盘项目失败'), err);
          return { ok: false, error: err && err.message ? err.message : String(err) };
        }
      }
      resetDocumentState(tr('已新建项目：图纸模式'));
      return { ok: true, project: null };
    },
    getStorageKind() {
      return persistence && persistence.kind ? persistence.kind : 'local';
    },
    getProjectName() {
      return persistence && typeof persistence.getProjectName === 'function'
        ? persistence.getProjectName()
        : null;
    },
    async renameProject(name) {
      const clean = String(name || '').trim();
      if (!clean) return { ok: false, error: 'bad-name' };
      if (!persistence || typeof persistence.rename !== 'function') {
        update((s) => { s.status = tr('当前存储不支持重命名'); });
        return { ok: false, error: 'no-persistence' };
      }
      try {
        await persistence.rename(clean);
        update((s) => { s.status = tr`项目已重命名：${clean}`; });
        return { ok: true, name: clean };
      } catch (err) {
        update((s) => { s.status = tr('重命名失败：') + (err && err.message ? err.message : String(err)); });
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    },
    saveNow() {
      const pending = saveNow();
      const next = cloneState(state);
      next.status = persistence && persistence.kind === 'http' ? tr('已保存到磁盘') : tr('已保存到本地');
      emit(next);
      return pending;
    },
  };

  const MODE_HINT_SOURCES = {
    select: '选择模式：点击零件进行选中',
    draw: '绘制模式：点击加点，点首点/Enter 完成轮廓，Ctrl+Enter 生成零件，Esc 取消',
    edit: '编辑模式：选中可见零件后拖动其轮廓点；未选中零件时编辑草稿点',
    selectPoints: '选择点：框选 SVG 参考顶点，两端都选中的边会参与闭环；再次框选切换选中',
    assignHinge: '指定铰链：先选中零件，再点击该零件自身的一条轮廓线段',
    bindParent: '绑定模式：点击画布或列表中的合法父零件直接完成绑定，点击空白取消',
    assemble: '装配：先选子零件，再点要装配到的父零件（自动推定铰链）',
    followTarget: '跟随：点击目标零件，选中的跟随件会保持图纸相对位置',
    fold: '折叠模式：拖拽选中的零件或使用右侧刻度控件',
    calibrate: '尺寸校准：在图纸上点击两个点，再输入真实距离',
    measure: '测量：在图纸上点击两个点；自动吸附零件端点/边线',
  };
  const modeHint = (mode) => (MODE_HINT_SOURCES[mode] ? tr(MODE_HINT_SOURCES[mode]) : '');


  return {
    get() {
      return state;
    },
    getHistoryStatus() {
      return historyStatus();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    actions,
    PART_ID,
  };
}
