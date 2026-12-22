/**
 * State model helpers: defaults, fold-step normalization, serialization.
 *
 * The State shape is defined in docs/INTERFACES.md §1. This module owns the
 * canonical defaults and the JSON (de)serialization used by the store.
 */

import { clamp, matrixFromArray } from './geom.js';
import { createTimeline, normalizeTimeline } from './timeline.js';
import { createStepAnimation, normalizeStepAnimation, compactStepAnimation, expandStepAnimation, STEP_PROTOCOL_VERSION } from './steps.js';
import { facePointToImageUV, imageUVToFace } from './texture.js';

export const DEFAULT_GLOBAL_STEP = 360; // 1° per step at the default 360 divisions
/** Default global sheet thickness (world units); 0 = zero-thickness sheet mode. */
export const DEFAULT_GLOBAL_THICKNESS = 1;

/** SVG 曲线/圆弧采样精度：每整圆分段数，默认 32，钳位 8–128。 */
export const DEFAULT_SVG_CURVE_SEGMENTS = 32;
export const MIN_SVG_CURVE_SEGMENTS = 8;
export const MAX_SVG_CURVE_SEGMENTS = 128;
export function normalizeSvgCurveSegments(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_SVG_CURVE_SEGMENTS;
  return Math.min(MAX_SVG_CURVE_SEGMENTS, Math.max(MIN_SVG_CURVE_SEGMENTS, n));
}

/** 参考图（PNG）缺位提示所需元数据；不存在时为 null。 */
export function normalizeReferenceMeta(value) {
  if (!value || typeof value !== 'object') return null;
  const width = Number(value.width);
  const height = Number(value.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const kind = value.kind === 'svg' ? 'svg' : 'raster';
  return {
    name: typeof value.name === 'string' && value.name
      ? value.name
      : (kind === 'svg' ? 'reference.svg' : 'reference.png'),
    width,
    height,
    kind,
  };
}

export function normalizeReferenceImage(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.dataUrl !== 'string' || !value.dataUrl.startsWith('data:image/')) return null;
  const width = Number(value.width);
  const height = Number(value.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return {
    dataUrl: value.dataUrl,
    width,
    height,
    name: typeof value.name === 'string' && value.name ? value.name : 'reference.png',
  };
}

export const IDENTITY_REFERENCE_TRANSFORM = [1, 0, 0, 1, 0, 0];

/** 参考图层 2D 仿射 [a,b,c,d,e,f]：x'=ax+cy+e, y'=bx+dy+f。 */
export function normalizeReferenceTransform(value) {
  if (!Array.isArray(value) || value.length !== 6) return IDENTITY_REFERENCE_TRANSFORM.slice();
  const out = value.map((n) => Number(n));
  if (!out.every(Number.isFinite)) return IDENTITY_REFERENCE_TRANSFORM.slice();
  return out;
}

/** `state.showGuides`: 参考图/参考层整体可见性，默认 true（历史字段名沿用）。 */
export function normalizeShowGuides(value) {
  return normalizeBoolean(value, true);
}

export const STORAGE_VERSION = 1;

/** Default A/B/side face colors (sRGB hex, #RRGGBB uppercase). */
export const DEFAULT_COLORS = Object.freeze({
  a: '#FFDD00',
  b: '#7D9AC9',
  side: '#00AA55',
});

/** Workspace overlay colors (not serialized; UI preference). */
export const DEFAULT_UI_COLORS = Object.freeze({
  draft: '#FF8800',
  interaction: '#0057FF',
  open: '#D94A3D',
  branch: '#B63B58',
  // 选中零件高亮（外轮廓 + 选中顶点）：默认纸感粉红，避免与 A 面黄 #FFDD00 混淆。
  selection: '#D8516B',
});

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Normalize a user color to uppercase `#RRGGBB` (accepts `#RGB` and
 * `#RRGGBB`, case-insensitive). A missing/extra `#` or any non-hex input is
 * invalid and falls back to (a normalized) `fallback`.
 *
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeHexColor(value, fallback = DEFAULT_COLORS.a) {
  const norm = normalizeHexString(value);
  if (norm) return norm;
  return normalizeHexString(fallback) || DEFAULT_COLORS.a;
}

function normalizeHexString(value) {
  if (typeof value !== 'string') return null;
  const match = HEX_COLOR_RE.exec(value.trim());
  if (!match) return null;
  let hex = match[1].toUpperCase();
  if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  return `#${hex}`;
}

/** Resolve a (possibly partial / invalid) colors object to normalized hex. */
export function resolveColors(colors) {
  const source = colors && typeof colors === 'object' ? colors : {};
  return {
    a: normalizeHexColor(source.a, DEFAULT_COLORS.a),
    b: normalizeHexColor(source.b, DEFAULT_COLORS.b),
    side: normalizeHexColor(source.side, DEFAULT_COLORS.side),
  };
}

/* ------------------------------------------------------------------ */
/* V2 display defaults / normalizers (§10.2)                          */
/* ------------------------------------------------------------------ */

/** Default edge line color. */
export const DEFAULT_EDGE_COLOR = '#1B254B';
/** Default edge line width in screen pixels (clamped to 1..8). */
export const DEFAULT_EDGE_WIDTH = 2;
/** Default opacity of occluded edges (clamped to 0..1, 0 = invisible). */
export const DEFAULT_EDGE_OCCLUDED_OPACITY = 0;
/** 小于该转角（度）的边线视为“平缓过渡”可隐藏；0 = 不隐藏。 */
export const DEFAULT_EDGE_SMOOTH_ANGLE = 10;

/** `true` unless explicitly set to a boolean; invalid values fall back. */
function normalizeBoolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

/** Normalize an edge width in screen pixels, clamped to 1..8. */
export function normalizeEdgeWidth(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_EDGE_WIDTH;
  return clamp(n, 1, 8);
}

/** Normalize the occluded-edge opacity, clamped to 0..1. */
export function normalizeEdgeOccludedOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_EDGE_OCCLUDED_OPACITY;
  return clamp(n, 0, 1);
}

export function normalizeEdgeSmoothAngle(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_EDGE_SMOOTH_ANGLE;
  return clamp(Math.round(n), 0, 45);
}

/** `part.visible`: boolean, default true. */
export function normalizePartVisible(value) {
  return normalizeBoolean(value, true);
}

/** 折叠刻度滑块步长（角度，1..90°），默认 1°。 */
export function normalizeFoldStepIncrement(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(90, Math.max(1, n));
}

/** 贴图面：A/B 独立；transform 以图片像素尺度映射到面坐标。 */
export const TEXTURE_FACE_KEYS = ['a', 'b'];

export function createTextureFace() {
  return {
    assetId: null,
    imageWidth: null,
    imageHeight: null,
    transform: { cx: 0, cy: 0, scale: 1, angle: 0, flipX: false, flipY: false },
    pins: [],
  };
}

export function createTextureState() {
  return {
    mirrorAxisX: null,
    faces: {
      a: createTextureFace(),
      b: createTextureFace(),
    },
  };
}

function normalizeTexturePin(value) {
  if (!value || typeof value !== 'object') return null;
  const image = value.image;
  const target = value.target;
  if (!Array.isArray(image) || !Array.isArray(target)) return null;
  if (![image[0], image[1], target[0], target[1]].every((n) => Number.isFinite(Number(n)))) return null;
  return {
    image: [Number(image[0]), Number(image[1])],
    target: [Number(target[0]), Number(target[1])],
  };
}

function normalizeTextureFace(value) {
  const fallback = createTextureFace();
  if (!value || typeof value !== 'object') return fallback;
  const assetId = typeof value.assetId === 'string' && value.assetId ? value.assetId : null;
  const imageWidth = Number(value.imageWidth);
  const imageHeight = Number(value.imageHeight);
  if (!assetId || !(imageWidth > 0) || !(imageHeight > 0)) return fallback;
  const rawT = value.transform && typeof value.transform === 'object' ? value.transform : {};
  const cx = Number(rawT.cx);
  const cy = Number(rawT.cy);
  const scale = Number(rawT.scale);
  const angle = Number(rawT.angle);
  const pins = Array.isArray(value.pins)
    ? value.pins.map(normalizeTexturePin).filter(Boolean).slice(0, 2)
    : [];
  const transform = {
    cx: Number.isFinite(cx) ? cx : 0,
    cy: Number.isFinite(cy) ? cy : 0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    angle: Number.isFinite(angle) ? angle : 0,
    flipX: rawT.flipX === true,
    flipY: rawT.flipY === true,
  };
  // 旧版 pin 的 target 可以独立拖动；新版把 target 作为当前锚点位置。
  // 读取旧数据时，把锚点迁到 target 在图片上的 UV，避免载入后 pin 跳位。
  if (pins.length === 2) {
    const face = { imageWidth, imageHeight, transform };
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      const source = imageUVToFace(face, pin.image[0], pin.image[1]);
      if (!source) continue;
      if (Math.hypot(source[0] - pin.target[0], source[1] - pin.target[1]) <= 1e-6) continue;
      const uv = facePointToImageUV(face, pin.target[0], pin.target[1]);
      if (!uv) continue;
      pins[i] = {
        image: [Math.min(1, Math.max(0, uv[0])), Math.min(1, Math.max(0, uv[1]))],
        target: [pin.target[0], pin.target[1]],
      };
    }
  }
  return {
    assetId,
    imageWidth,
    imageHeight,
    transform,
    pins: pins.length === 2 ? pins : [],
  };
}

/** 贴图配置：空面/旧项目缺失都归一到空配置。 */
export function normalizeTextureState(value) {
  const fallback = createTextureState();
  if (!value || typeof value !== 'object') return fallback;
  const rawAxis = value.mirrorAxisX;
  const mirrorAxisX = rawAxis === null || rawAxis === undefined ? null : Number(rawAxis);
  return {
    mirrorAxisX: mirrorAxisX !== null && Number.isFinite(mirrorAxisX) ? mirrorAxisX : null,
    faces: {
      a: normalizeTextureFace(value.faces && value.faces.a),
      b: normalizeTextureFace(value.faces && value.faces.b),
    },
  };
}

/** 3D 自由旋转吸附步长：0=自由，其余为 5/10/30/45/90。 */
export const ROTATION_SNAP_STEPS = [0, 5, 10, 30, 45, 90];
export function normalizeRotationSnapStep(value) {
  const n = Number(value);
  return ROTATION_SNAP_STEPS.includes(n) ? n : 0;
}

/** 参考图整体可见性（默认 true；同时用作 SVG 参考线可见性）。 */
export function normalizeReferenceVisible(value) {
  return typeof value === 'boolean' ? value : true;
}
/** 参考图整体不透明度 0..1。 */
export function normalizeReferenceOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1, Math.max(0, n));
}
/** 描图时覆盖全部零件面透明度：开关与值。 */
export function normalizeReferenceTraceEnabled(value) {
  return value === true;
}
export function normalizeReferenceTraceOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}
/** 参考图绝对缩放（0.1..10）与旋转角度（0..360）。 */
export function normalizeReferenceScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(10, Math.max(0.1, n));
}
export function normalizeReferenceRotation(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  let angle = n % 360;
  if (angle < 0) angle += 360;
  return angle;
}

/** 自由零件的 3D 世界变换矩阵（列主序 16 元素）；null/无效 = 单位矩阵。 */
export function normalizeFreeMatrix(value) {
  if (!Array.isArray(value) || value.length !== 16) return null;
  const out = value.map((v) => Number(v));
  if (!out.every((v) => Number.isFinite(v))) return null;
  return out;
}

/** 项目级 3D 模型平移；[0,0,0] 表示未重设坐标原点。 */
export function normalizeWorldOffset(value) {
  if (!Array.isArray(value) || value.length < 3) return [0, 0, 0];
  const out = value.slice(0, 3).map((v) => Number(v));
  return out.every((v) => Number.isFinite(v)) ? out : [0, 0, 0];
}

/** 快照中的 3D 镜头姿态：方向 theta/phi、缩放 radius、观察目标 target。 */
export function normalizeSnapshotCamera(value) {
  if (!value || typeof value !== 'object') return null;
  const theta = Number(value.theta);
  const phi = Number(value.phi);
  const radius = Number(value.radius);
  const targetRaw = Array.isArray(value.target) ? value.target : null;
  const target = targetRaw ? targetRaw.map((v) => Number(v)) : null;
  if (!Number.isFinite(theta) || !Number.isFinite(phi) || !Number.isFinite(radius)) return null;
  if (!target || target.length !== 3 || !target.every((v) => Number.isFinite(v))) return null;
  if (radius <= 0) return null;
  return {
    theta,
    phi: Math.min(Math.PI, Math.max(0, phi)),
    radius: Math.max(1e-4, radius),
    target,
  };
}

/** 快照中的单零件姿态：同时记录 foldStep 与根零件的 freeMatrix。 */
export function normalizeSnapshotPoses(value) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  for (const id of Object.keys(value)) {
    const raw = value[id];
    if (!raw || typeof raw !== 'object') continue;
    const step = Number(raw.foldStep);
    out[id] = {
      foldStep: Number.isFinite(step) ? Math.round(step) : 0,
      freeMatrix: normalizeFreeMatrix(raw.freeMatrix),
    };
  }
  return out;
}

/** 快照列表：保留顺序，过滤无效项，并保证 id 唯一。 */
/** 快照切换时长（秒）：默认 1s，最小 0.1s，最大 60s。 */
export const DEFAULT_SNAPSHOT_DURATION = 1;
export function normalizeSnapshotDuration(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SNAPSHOT_DURATION;
  return Math.min(60, Math.max(0.1, n));
}

export function normalizeSnapshots(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
    if (!id || seen.has(id)) continue;
    const name = typeof raw.name === 'string' && raw.name ? raw.name : '快照';
    const createdAt = Number(raw.createdAt);
    const poses = normalizeSnapshotPoses(raw.poses);
    if (Object.keys(poses).length === 0) continue;
    const camera = normalizeSnapshotCamera(raw.camera);
    const requestedScope = raw.scope === 'node' || raw.scope === 'root' ? raw.scope : 'all';
    const partId = typeof raw.partId === 'string' && raw.partId ? raw.partId : null;
    const scope = requestedScope !== 'all' && partId ? requestedScope : 'all';
    seen.add(id);
    out.push({
      id,
      name,
      createdAt: Number.isFinite(createdAt) ? createdAt : 0,
      scope,
      ...(partId && scope !== 'all' ? { partId } : {}),
      poses,
      ...(camera ? { camera } : {}),
    });
  }
  return out;
}

/** 根零件：没有父零件。根零件允许 3D 自由变换（即使指定了铰链）。 */
export function isRootPart(part) {
  if (!part || typeof part !== 'object') return false;
  return !(typeof part.parentId === 'string' && part.parentId.length > 0);
}

/** 祖先链深度上限：脏数据（互为父子）时不死循环。 */
const MAX_VISIBILITY_DEPTH = 512;

/**
 * 有效可见性：自身 `visible !== false` 且所有祖先都可见。
 *
 * 语义要点：隐藏一个装配组只写根零件的 `visible`，子孙的 `visible` 保持原值；
 * 渲染/拾取/选择都用这个推导值，所以「恢复显示」不需要回写任何子件状态。
 */
export function isPartVisibleInTree(parts, partId) {
  if (!parts || typeof partId !== 'string' || !partId) return false;
  let id = partId;
  for (let depth = 0; depth < MAX_VISIBILITY_DEPTH; depth += 1) {
    const part = parts[id];
    if (!part || typeof part !== 'object') return false;
    if (part.visible === false) return false;
    const parentId = typeof part.parentId === 'string' ? part.parentId : '';
    if (!parentId || !parts[parentId]) return true;
    id = parentId;
  }
  return true;
}

/** @deprecated 旧语义（无父且无铰链）；3D 变换请使用 isRootPart。 */
export function isFreePart(part) {
  if (!part || typeof part !== 'object') return false;
  const hasParent = typeof part.parentId === 'string' && part.parentId.length > 0;
  const hasHinge = typeof part.hingeEdgeId === 'string' && part.hingeEdgeId.length > 0;
  return !hasParent && !hasHinge;
}

/** 单零件透明度：0..1，默认 1（不透明）；缺失/非法值回落 1。 */
export const DEFAULT_PART_OPACITY = 1;
export function normalizePartOpacity(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_PART_OPACITY;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PART_OPACITY;
  return Math.min(1, Math.max(0, n));
}

/** `state.showGrid`: boolean, default true. */
export function normalizeShowGrid(value) {
  return normalizeBoolean(value, true);
}

export const DEFAULT_GRID_STEP = 10;
/** 图纸网格吸附间距：正数，单位与模型一致；默认 10。 */
export function normalizeGridStep(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_GRID_STEP;
  return Math.min(100000, Math.max(0.001, n));
}

/** `state.gridSnap`: 是否吸附到图纸网格；默认 true。 */
export function normalizeGridSnap(value) {
  return normalizeBoolean(value, true);
}

/**
 * Normalize the global thickness: a finite non-negative number is kept
 * (including explicit 0 = zero-thickness sheet mode); missing / invalid values
 * fall back to DEFAULT_GLOBAL_THICKNESS (1).
 */
export function normalizeGlobalThickness(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_GLOBAL_THICKNESS;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_GLOBAL_THICKNESS;
  return n;
}

/** 模型单位：未校准为 unitless；校准后为 mm（1 内部单位 = 1mm）。 */
export function normalizeModelUnit(value) {
  return value === 'mm' ? 'mm' : 'unitless';
}

/**
 * 累计尺寸校准比例（原始图纸/SVG 单位 → 当前模型单位）。
 *
 * 每次校准把几何原地缩放 ×factor，并把该 factor 累乘到这里；之后重新导入
 * SVG / PNG 参考层时用它换算，保证参考层与已校准模型同一单位制。
 * 老项目没有该字段时回落 1，并标记 `calibrationScaleUnknown` 供导入提示。
 */
export function normalizeCalibrationScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(1e6, Math.max(1e-6, n));
}

const VIEWS = ['2d', '3d'];
const MODES = ['select', 'draw', 'assignHinge', 'bindParent', 'fold', 'calibrate', 'measure'];

/* ------------------------------------------------------------------ */
/* Workspace / independent pose maps                                  */
/* ------------------------------------------------------------------ */

export const WORKSPACES = ['drawing', 'free', 'animation', 'steps'];

/** 工作模式：图纸 / 自由 / 动画；旧数据从 view 推断，assembly 迁移为 free。 */
export function normalizeWorkspace(value, view) {
  if (value === 'assembly') return 'free';
  if (WORKSPACES.includes(value)) return value;
  return view === '3d' ? 'free' : 'drawing';
}

function capturePoseEntry(part, globalStep) {
  if (!part) return null;
  return {
    foldStep: clampFoldStep(part.foldStep, globalStep),
    freeMatrix: normalizeFreeMatrix(part.freeMatrix),
  };
}

function resetPoseEntry() {
  return { foldStep: 0, freeMatrix: null };
}

/** 归一化自由/动画姿态映射，只保留仍存在的零件。 */
export function normalizePoseMap(value, parts, globalStep, fallback = 'reset') {
  const out = {};
  const raw = value && typeof value === 'object' ? value : {};
  for (const id of Object.keys(parts || {})) {
    const entry = raw[id];
    if (entry && typeof entry === 'object') {
      out[id] = {
        foldStep: clampFoldStep(entry.foldStep, globalStep),
        freeMatrix: normalizeFreeMatrix(entry.freeMatrix),
      };
    } else if (fallback === 'current') {
      out[id] = capturePoseEntry(parts[id], globalStep);
    } else {
      out[id] = resetPoseEntry();
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Defaults                                                           */
/* ------------------------------------------------------------------ */

/** Empty, UI-ready state (§1). */
export function createState() {
  return {
    view: '2d',
    workspace: 'drawing',
    uiColors: { ...DEFAULT_UI_COLORS },
    mode: 'select',
    vertices: {},
    lineSegs: {},
    parts: {},
    partOrder: [],
    counters: { vertex: 1, seg: 1, part: 1 },
    selectedPartId: null,
    selectedPartIds: [],
    multiSelect: false,
    selectedEdgeIds: [],
    isolatePartId: null,
    isolatePartIds: [],
    bindCandidateIds: [],
    freeGizmoPartId: null,
    hoverPartId: null,
    hoverEdgeId: null,
    hoverVertexId: null,
    bindParentId: null,
    followFollowerIds: [],
    assembleRebindPrompt: null, // 装配时点已有其它父件的零件：提示改绑确认
    drawContours: [],
    inferredRings: [], // 自动推测的闭环（实线预览，未生成前可检查；不持久化）
    inferredEdgeIds: [], // 推测闭环对应的参考线边（用于实线高亮，不持久化）
    drawPoints: [],
    draftOpenChains: [],
    drawPreview: null,
    drawSnapType: null,
    drawResume: null,
    editInsertPreview: null,
    editSelectionList: [],
    editEdgeHover: null,
    editEdgeSelection: null,
    toast: null,
    snapVertexId: null,
    calibrationPoints: [],
    calibrationHover: null,
    measurePoints: [],
    measurePointSnaps: [],
    measureHover: null,
    measureHoverSnap: null,
    measureHoverEdgeId: null,
    unit: 'unitless',
    calibrated: false,
    // 累计校准比例；calibrationScaleUnknown 只在内存中表示「老项目，比例未知」。
    calibrationScale: 1,
    calibrationScaleUnknown: false,
    snapshots: [],
    snapshotDuration: DEFAULT_SNAPSHOT_DURATION,
    timeline: createTimeline(),
    stepAnimation: createStepAnimation(),
    freePose: {},
    animationPose: {},
    stepsPose: {},
    worldOffset: [0, 0, 0],
    globalThickness: DEFAULT_GLOBAL_THICKNESS,
    globalStep: DEFAULT_GLOBAL_STEP,
    foldStepIncrement: 1,
    rotationSnapStep: 0,
    texture: createTextureState(),
    colors: { ...DEFAULT_COLORS },
    showGrid: true,
    gridStep: DEFAULT_GRID_STEP,
    gridSnap: true,
    showGuides: true,
    svgCurveSegments: DEFAULT_SVG_CURVE_SEGMENTS,
    referenceMeta: null,
    referenceTransform: IDENTITY_REFERENCE_TRANSFORM.slice(),
    referenceOpacity: 1,
    referenceTraceEnabled: false,
    referenceTraceOpacity: 0.5,
    referenceScale: 1,
    referenceRotation: 0,
    referenceOnTop: false, // 参考层 2D 置顶（零件/边线之上，铰链/手柄之下）
    referenceImage: null, // 项目内 dataURL；序列化后跨刷新恢复
    referenceEdit: false,
    editHover: null,
    editSelection: null,
    editScopePartId: null,
    selectedGuideVertexIds: [],
    selectedGuideEdgeIds: [],
    excludedGuideEdgeIds: [],
    guideSelectionStatus: null,
    edgeColor: DEFAULT_EDGE_COLOR,
    edgeWidth: DEFAULT_EDGE_WIDTH,
    edgeOccludedOpacity: DEFAULT_EDGE_OCCLUDED_OPACITY,
    edgeSmoothAngle: DEFAULT_EDGE_SMOOTH_ANGLE,
    status: '',
  };
}

/**
 * 把项目级 3D 平移烘焙进序列化数据（导出用，不修改运行时状态）。
 * 只处理 3D 根装配 freeMatrix / pose / 快照 / 时间轴 position；
 * 图纸 vertices/rings、贴图、参考图和相机关键帧保持不变。
 */
export function bakeWorldOffsetState(value) {
  const out = JSON.parse(JSON.stringify(value && typeof value === 'object' ? value : {}));
  const offset = normalizeWorldOffset(out.worldOffset);
  if (offset[0] === 0 && offset[1] === 0 && offset[2] === 0) return out;
  const addToMatrix = (matrix) => {
    if (!Array.isArray(matrix) || matrix.length !== 16) {
      return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, offset[0], offset[1], offset[2], 1];
    }
    const next = matrix.slice();
    next[12] = Number(next[12] || 0) + offset[0];
    next[13] = Number(next[13] || 0) + offset[1];
    next[14] = Number(next[14] || 0) + offset[2];
    return next;
  };
  const addToPoseMap = (map) => {
    if (!map || typeof map !== 'object') return;
    for (const id of Object.keys(map)) {
      const entry = map[id];
      if (!entry || typeof entry !== 'object') continue;
      const part = out.parts && out.parts[id];
      if (!part || part.parentId) continue;
      entry.freeMatrix = addToMatrix(entry.freeMatrix);
    }
  };

  if (out.parts && typeof out.parts === 'object') {
    for (const id of Object.keys(out.parts)) {
      const part = out.parts[id];
      if (!part || part.parentId) continue;
      part.freeMatrix = addToMatrix(part.freeMatrix);
    }
  }
  addToPoseMap(out.freePose);
  addToPoseMap(out.animationPose);
  addToPoseMap(out.stepsPose);
  if (Array.isArray(out.snapshots)) {
    for (const snap of out.snapshots) {
      const poses = snap && snap.poses;
      if (!poses || typeof poses !== 'object') continue;
      for (const id of Object.keys(poses)) {
        const entry = poses[id];
        const part = out.parts && out.parts[id];
        if (!entry || !part || part.parentId) continue;
        entry.freeMatrix = addToMatrix(entry.freeMatrix);
      }
    }
  }
  const tracks = out.timeline && Array.isArray(out.timeline.tracks) ? out.timeline.tracks : [];
  for (const track of tracks) {
    if (!track || track.type !== 'root' || !track.channels) continue;
    const keys = track.channels.position && track.channels.position.keys;
    if (!Array.isArray(keys)) continue;
    for (const key of keys) {
      if (!key || !Array.isArray(key.value)) continue;
      key.value = [
        Number(key.value[0] || 0) + offset[0],
        Number(key.value[1] || 0) + offset[1],
        Number(key.value[2] || 0) + offset[2],
      ];
    }
  }
  out.worldOffset = [0, 0, 0];
  return out;
}

/* ------------------------------------------------------------------ */
/* Fold-step arithmetic                                               */
/* ------------------------------------------------------------------ */

/**
 * Global step is any integer >= 2 (each step is 360°/S; the default 360 gives
 * 1° per step). Non-finite input falls back to DEFAULT_GLOBAL_STEP (360).
 */
export function normalizeGlobalStep(step) {
  const n = Number(step);
  if (!Number.isFinite(n)) return DEFAULT_GLOBAL_STEP;
  const rounded = Math.round(n);
  return rounded < 2 ? 2 : rounded;
}

/**
 * Largest integer |foldStep| reachable within ±180°: floor(S/2).
 *
 * For even S this is exactly S/2 = ±180°. For odd S, ±180° cannot be
 * represented by an integer step, so the limit is the largest step that does
 * not exceed 180° (e.g. S=9 -> ±4 steps = ±160°).
 */
export function foldStepLimit(globalStep) {
  return Math.floor(normalizeGlobalStep(globalStep) / 2);
}

/** Integer fold step clamped to `[-foldStepLimit, +foldStepLimit]`. */
export function clampFoldStep(step, globalStep) {
  const limit = foldStepLimit(globalStep);
  const n = Number(step);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n);
  return rounded < -limit ? -limit : rounded > limit ? limit : rounded;
}

/** Fold angle in radians: foldStep * 2π / globalStep. */
export function foldAngle(foldStep, globalStep) {
  const gs = normalizeGlobalStep(globalStep);
  const n = Number.isFinite(Number(foldStep)) ? Number(foldStep) : 0;
  return (n * 2 * Math.PI) / gs;
}

/* ------------------------------------------------------------------ */
/* Counters                                                           */
/* ------------------------------------------------------------------ */

function maxSuffix(record, prefix) {
  let max = 0;
  if (!record || typeof record !== 'object') return max;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const key of Object.keys(record)) {
    const m = re.exec(key);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  return max;
}

/**
 * Return a state whose counters are at least the highest numeric id suffix in
 * vertices / lineSegs / parts (so generated ids never collide).
 */
export function withCounters(state) {
  const s = state && typeof state === 'object' ? state : createState();
  // Counters hold the *next* id number (store.nextId() uses them verbatim).
  const counters = { vertex: 1, seg: 1, part: 1 };
  const old = s.counters && typeof s.counters === 'object' ? s.counters : {};
  for (const key of Object.keys(counters)) {
    const n = Number(old[key]);
    if (Number.isFinite(n) && n > 0) counters[key] = Math.floor(n);
  }
  counters.vertex = Math.max(counters.vertex, maxSuffix(s.vertices, 'v') + 1);
  counters.seg = Math.max(counters.seg, maxSuffix(s.lineSegs, 's') + 1);
  counters.part = Math.max(counters.part, maxSuffix(s.parts, 'p') + 1);
  return { ...s, counters };
}

/* ------------------------------------------------------------------ */
/* Serialization                                                      */
/* ------------------------------------------------------------------ */

function isVec2(v) {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    Number.isFinite(Number(v[0])) &&
    Number.isFinite(Number(v[1]))
  );
}

function cloneVec2(p) {
  return [Number(p[0]), Number(p[1])];
}

function sanitizeRings(rings) {
  if (!Array.isArray(rings)) return [];
  const out = [];
  for (const ring of rings) {
    if (!Array.isArray(ring)) continue;
    const pts = [];
    for (const p of ring) {
      if (!isVec2(p)) continue;
      pts.push(cloneVec2(p));
    }
    if (pts.length >= 3) out.push(pts);
  }
  return out;
}

function normalizeLinkKind(value) {
  return value === 'follow' ? 'follow' : 'fold';
}

function serializePart(part, globalStep) {
  const p = part && typeof part === 'object' ? part : {};
  return {
    id: typeof p.id === 'string' ? p.id : String(p.id ?? ''),
    rings: sanitizeRings(p.rings),
    edgeIds: Array.isArray(p.edgeIds) ? p.edgeIds.map(String) : [],
    hingeEdgeId: typeof p.hingeEdgeId === 'string' ? p.hingeEdgeId : null,
    parentId: typeof p.parentId === 'string' ? p.parentId : null,
    linkKind: normalizeLinkKind(p.linkKind),
    childrenIds: Array.isArray(p.childrenIds) ? p.childrenIds.map(String) : [],
    baseMatrix: matrixFromArray(p.baseMatrix),
    foldStep: clampFoldStep(p.foldStep, globalStep),
    visible: normalizePartVisible(p.visible),
    opacity: normalizePartOpacity(p.opacity),
    freeMatrix: normalizeFreeMatrix(p.freeMatrix),
  };
}

/**
 * JSON-safe snapshot: drops transient UI fields (hover, status, draw state,
 * bindParentId, ...) as required by §3.2.
 */
export function serializeState(state) {
  const s = withCounters(state && typeof state === 'object' ? state : createState());
  const gs = normalizeGlobalStep(s.globalStep);

  const vertices = {};
  if (s.vertices && typeof s.vertices === 'object') {
    for (const key of Object.keys(s.vertices)) {
      const v = s.vertices[key];
      if (!v || !isVec2(v.pos)) continue;
      vertices[key] = { id: key, pos: cloneVec2(v.pos), ...(v.guide === true ? { guide: true } : {}) };
    }
  }

  const lineSegs = {};
  if (s.lineSegs && typeof s.lineSegs === 'object') {
    for (const key of Object.keys(s.lineSegs)) {
      const seg = s.lineSegs[key];
      if (!seg || typeof seg.a !== 'string' || typeof seg.b !== 'string') continue;
      if (!vertices[seg.a] || !vertices[seg.b]) continue;
      lineSegs[key] = { id: key, a: seg.a, b: seg.b, ...(seg.guide === true ? { guide: true } : {}) };
    }
  }

  const parts = {};
  if (s.parts && typeof s.parts === 'object') {
    for (const key of Object.keys(s.parts)) {
      const serialized = serializePart(s.parts[key], gs);
      serialized.id = key;
      parts[key] = serialized;
    }
  }

  const partOrder = Array.isArray(s.partOrder)
    ? s.partOrder.filter((id) => typeof id === 'string' && parts[id])
    : [];
  for (const id of Object.keys(parts)) {
    if (!partOrder.includes(id)) partOrder.push(id);
  }

  const selectedPartId =
    typeof s.selectedPartId === 'string' && parts[s.selectedPartId] ? s.selectedPartId : null;

  let workspace = normalizeWorkspace(s.workspace, s.view);
  // 兼容直接改 view 的旧调用：view=3d 但 workspace 仍为默认 drawing 时按自由模式处理。
  if (s.view === '3d' && workspace === 'drawing') workspace = 'free';
  const freePose = normalizePoseMap(s.freePose, parts, gs);
  const animationPose = normalizePoseMap(s.animationPose, parts, gs);
  const stepsPose = normalizePoseMap(s.stepsPose, parts, gs);
  // 当前工作模式的实时姿态写入对应映射，避免未切换模式时保存丢姿态。
  const activePose = workspace === 'free' ? freePose : workspace === 'animation' ? animationPose : workspace === 'steps' ? stepsPose : null;
  if (activePose) {
    for (const id of Object.keys(parts)) {
      activePose[id] = capturePoseEntry(parts[id], gs);
    }
  }

  return {
    version: STORAGE_VERSION,
    view: workspace === 'drawing' ? '2d' : '3d',
    workspace,
    freePose,
    animationPose,
    stepsPose,
    worldOffset: normalizeWorldOffset(s.worldOffset),
    mode: MODES.includes(s.mode) ? s.mode : 'select',
    drawContours: Array.isArray(s.drawContours)
      ? s.drawContours
        .filter((ring) => Array.isArray(ring) && ring.length >= 3)
        .map((ring) => ring.filter(isVec2).map((p) => cloneVec2(p)))
        .filter((ring) => ring.length >= 3)
      : [],
    drawPoints: Array.isArray(s.drawPoints) ? s.drawPoints.filter(isVec2).map((p) => cloneVec2(p)) : [],
    draftOpenChains: Array.isArray(s.draftOpenChains)
      ? s.draftOpenChains
        .filter((chain) => Array.isArray(chain) && chain.length >= 2)
        .map((chain) => chain.filter(isVec2).map((p) => cloneVec2(p)))
        .filter((chain) => chain.length >= 2)
      : [],
    vertices,
    lineSegs,
    parts,
    partOrder,
    counters: withCounters({ ...s, vertices, lineSegs, parts }).counters,
    selectedPartId,
    selectedEdgeIds: Array.isArray(s.selectedEdgeIds)
      ? s.selectedEdgeIds.filter((id) => typeof id === 'string' && lineSegs[id])
      : [],
    isolatePartId:
      typeof s.isolatePartId === 'string' && parts[s.isolatePartId] ? s.isolatePartId : null,
    unit: normalizeModelUnit(s.unit),
    calibrated: s.calibrated === true,
    calibrationScale: normalizeCalibrationScale(s.calibrationScale),
    // 老项目的「历史比例未知」必须随项目保存/另存一起保留，否则回退值 1 会被误当成已知比例。
    calibrationScaleUnknown: s.calibrated === true && s.calibrationScaleUnknown === true,
    snapshots: normalizeSnapshots(s.snapshots),
    snapshotDuration: normalizeSnapshotDuration(s.snapshotDuration),
    timeline: normalizeTimeline(s.timeline),
    stepAnimation: compactStepAnimation(s.stepAnimation, { ...s, parts }),
    globalThickness: normalizeGlobalThickness(s.globalThickness),
    globalStep: gs,
    foldStepIncrement: normalizeFoldStepIncrement(s.foldStepIncrement),
    rotationSnapStep: normalizeRotationSnapStep(s.rotationSnapStep),
    texture: normalizeTextureState(s.texture),
    colors: resolveColors(s.colors),
    showGrid: normalizeShowGrid(s.showGrid),
    gridStep: normalizeGridStep(s.gridStep),
    gridSnap: normalizeGridSnap(s.gridSnap),
    svgCurveSegments: normalizeSvgCurveSegments(s.svgCurveSegments),
    referenceMeta: normalizeReferenceMeta(s.referenceMeta),
    referenceImage: normalizeReferenceImage(s.referenceImage),
    referenceTransform: normalizeReferenceTransform(s.referenceTransform),
    referenceOpacity: normalizeReferenceOpacity(s.referenceOpacity),
    referenceTraceEnabled: normalizeReferenceTraceEnabled(s.referenceTraceEnabled),
    referenceTraceOpacity: normalizeReferenceTraceOpacity(s.referenceTraceOpacity),
    referenceScale: normalizeReferenceScale(s.referenceScale),
    referenceRotation: normalizeReferenceRotation(s.referenceRotation),
    referenceOnTop: s.referenceOnTop === true,
    showGuides: normalizeReferenceVisible(s.showGuides),
    edgeColor: normalizeHexColor(s.edgeColor, DEFAULT_EDGE_COLOR),
    edgeWidth: normalizeEdgeWidth(s.edgeWidth),
    edgeOccludedOpacity: normalizeEdgeOccludedOpacity(s.edgeOccludedOpacity),
    edgeSmoothAngle: normalizeEdgeSmoothAngle(s.edgeSmoothAngle),
  };
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validate and rebuild a State from `serializeState` output (or localStorage).
 * Wrong version / structurally bad data returns `null`; recoverable issues
 * (dangling ids, missing optional fields) are repaired.
 */
export function deserializeState(obj) {
  if (!isPlainObject(obj)) return null;
  if (obj.version !== STORAGE_VERSION) return null;
  if (!isPlainObject(obj.vertices) || !isPlainObject(obj.lineSegs) || !isPlainObject(obj.parts)) {
    return null;
  }

  const state = createState();
  const vertices = {};
  for (const key of Object.keys(obj.vertices)) {
    const v = obj.vertices[key];
    if (!isPlainObject(v) || !isVec2(v.pos)) return null;
    vertices[key] = { id: key, pos: cloneVec2(v.pos), ...(v.guide === true ? { guide: true } : {}) };
  }

  const lineSegs = {};
  for (const key of Object.keys(obj.lineSegs)) {
    const seg = obj.lineSegs[key];
    if (!isPlainObject(seg) || typeof seg.a !== 'string' || typeof seg.b !== 'string') {
      return null;
    }
    // Dangling references are dropped rather than rejecting the whole file.
    if (!vertices[seg.a] || !vertices[seg.b] || seg.a === seg.b) continue;
    lineSegs[key] = { id: key, a: seg.a, b: seg.b, ...(seg.guide === true ? { guide: true } : {}) };
  }

  const parts = {};
  for (const key of Object.keys(obj.parts)) {
    const p = obj.parts[key];
    if (!isPlainObject(p)) return null;
    if (!Array.isArray(p.rings)) return null;
    const rings = sanitizeRings(p.rings);
    if (rings.length === 0) continue;
    parts[key] = {
      id: key,
      rings,
      edgeIds: Array.isArray(p.edgeIds)
        ? p.edgeIds.map(String).filter((id) => lineSegs[id])
        : [],
      hingeEdgeId: typeof p.hingeEdgeId === 'string' && lineSegs[p.hingeEdgeId]
        ? p.hingeEdgeId
        : null,
      parentId: typeof p.parentId === 'string' ? p.parentId : null,
      linkKind: normalizeLinkKind(p.linkKind),
      childrenIds: Array.isArray(p.childrenIds) ? p.childrenIds.map(String) : [],
      baseMatrix: matrixFromArray(p.baseMatrix),
      foldStep: 0,
      visible: normalizePartVisible(p.visible),
      opacity: normalizePartOpacity(p.opacity),
      freeMatrix: normalizeFreeMatrix(p.freeMatrix),
    };
  }

  // Repair parent links: drop dangling parents, rebuild childrenIds.
  for (const id of Object.keys(parts)) {
    const p = parts[id];
    if (p.parentId && (!parts[p.parentId] || p.parentId === id)) p.parentId = null;
    p.childrenIds = [];
  }
  for (const id of Object.keys(parts)) {
    const p = parts[id];
    if (p.parentId) parts[p.parentId].childrenIds.push(id);
  }

  const globalStep = normalizeGlobalStep(obj.globalStep);
  const referenceTransform = normalizeReferenceTransform(obj.referenceTransform);
  for (const id of Object.keys(parts)) {
    parts[id].foldStep = clampFoldStep(obj.parts[id].foldStep, globalStep);
  }

  const partOrder = Array.isArray(obj.partOrder)
    ? obj.partOrder.filter((id) => typeof id === 'string' && parts[id])
    : [];
  for (const id of Object.keys(parts)) {
    if (!partOrder.includes(id)) partOrder.push(id);
  }

  const workspace = normalizeWorkspace(obj.workspace, obj.view);
  const freeRaw = obj.freePose && typeof obj.freePose === 'object' ? obj.freePose : obj.assemblyPose;
  const freeFallback = freeRaw && typeof freeRaw === 'object' ? 'reset' : 'current';
  const freePose = normalizePoseMap(freeRaw, parts, globalStep, freeFallback);
  const animationPose = normalizePoseMap(obj.animationPose, parts, globalStep, 'reset');
  const stepsPose = normalizePoseMap(obj.stepsPose, parts, globalStep, 'reset');
  if (workspace === 'free') {
    for (const id of Object.keys(parts)) {
      const pose = freePose[id];
      if (!pose) continue;
      parts[id].foldStep = clampFoldStep(pose.foldStep, globalStep);
      parts[id].freeMatrix = normalizeFreeMatrix(pose.freeMatrix);
    }
  } else if (workspace === 'animation') {
    for (const id of Object.keys(parts)) {
      const pose = animationPose[id];
      if (!pose) continue;
      parts[id].foldStep = clampFoldStep(pose.foldStep, globalStep);
      parts[id].freeMatrix = normalizeFreeMatrix(pose.freeMatrix);
    }
  } else if (workspace === 'steps') {
    for (const id of Object.keys(parts)) {
      const pose = stepsPose[id];
      if (!pose) continue;
      parts[id].foldStep = clampFoldStep(pose.foldStep, globalStep);
      parts[id].freeMatrix = normalizeFreeMatrix(pose.freeMatrix);
    }
  }

  const counters = withCounters({
    ...state,
    counters: obj.counters,
    vertices,
    lineSegs,
    parts,
  }).counters;

  return {
    ...state,
    view: workspace === 'drawing' ? '2d' : '3d',
    workspace,
    freePose,
    animationPose,
    stepsPose,
    worldOffset: normalizeWorldOffset(obj.worldOffset),
    mode: MODES.includes(obj.mode) ? obj.mode : 'select',
    inferredRings: [], // 推测预览不持久化，载入项目时清空
    inferredEdgeIds: [],
    drawContours: Array.isArray(obj.drawContours)
      ? obj.drawContours
        .filter((ring) => Array.isArray(ring))
        .map((ring) => ring.filter(isVec2).map((p) => [p[0], p[1]]))
        .filter((ring) => ring.length >= 3)
      : [],
    drawPoints: Array.isArray(obj.drawPoints)
      ? obj.drawPoints.filter(isVec2).map((p) => [p[0], p[1]])
      : [],
    draftOpenChains: Array.isArray(obj.draftOpenChains)
      ? obj.draftOpenChains
        .filter((chain) => Array.isArray(chain))
        .map((chain) => chain.filter(isVec2).map((p) => [p[0], p[1]]))
        .filter((chain) => chain.length >= 2)
      : [],
    vertices,
    lineSegs,
    parts,
    partOrder,
    counters,
    selectedPartId:
      typeof obj.selectedPartId === 'string' && parts[obj.selectedPartId]
        ? obj.selectedPartId
        : null,
    selectedEdgeIds: Array.isArray(obj.selectedEdgeIds)
      ? obj.selectedEdgeIds.filter((id) => typeof id === 'string' && lineSegs[id])
      : [],
    isolatePartId:
      typeof obj.isolatePartId === 'string' && parts[obj.isolatePartId]
        ? obj.isolatePartId
        : null,
    unit: normalizeModelUnit(obj.unit),
    calibrated: obj.calibrated === true,
    // 老项目（2026-12 之前校准的）没有存过比例：按 1 处理并标记未知，导入参考层时提示。
    calibrationScale: normalizeCalibrationScale(obj.calibrationScale),
    calibrationScaleUnknown:
      obj.calibrated === true &&
      (obj.calibrationScaleUnknown === true ||
        !(Number.isFinite(Number(obj.calibrationScale)) && Number(obj.calibrationScale) > 0)),
    snapshots: normalizeSnapshots(obj.snapshots),
    snapshotDuration: normalizeSnapshotDuration(obj.snapshotDuration),
    timeline: normalizeTimeline(obj.timeline),
    stepAnimation: obj.stepAnimation && obj.stepAnimation.version === STEP_PROTOCOL_VERSION
      ? expandStepAnimation(obj.stepAnimation, { parts })
      : createStepAnimation(),
    globalThickness: normalizeGlobalThickness(obj.globalThickness),
    globalStep,
    foldStepIncrement: normalizeFoldStepIncrement(obj.foldStepIncrement),
    rotationSnapStep: normalizeRotationSnapStep(obj.rotationSnapStep),
    texture: normalizeTextureState(obj.texture),
    colors: resolveColors(obj.colors),
    showGrid: normalizeShowGrid(obj.showGrid),
    gridStep: normalizeGridStep(obj.gridStep),
    gridSnap: normalizeGridSnap(obj.gridSnap),
    svgCurveSegments: normalizeSvgCurveSegments(obj.svgCurveSegments),
    referenceMeta: normalizeReferenceMeta(obj.referenceMeta),
    referenceImage: normalizeReferenceImage(obj.referenceImage),
    referenceTransform: referenceTransform,
    referenceOpacity: normalizeReferenceOpacity(obj.referenceOpacity),
    referenceTraceEnabled: normalizeReferenceTraceEnabled(obj.referenceTraceEnabled),
    referenceTraceOpacity: normalizeReferenceTraceOpacity(obj.referenceTraceOpacity),
    referenceScale: normalizeReferenceScale(
      obj.referenceScale === undefined || obj.referenceScale === null
        ? Math.hypot(referenceTransform[0], referenceTransform[1]) || 1
        : obj.referenceScale,
    ),
    referenceRotation: normalizeReferenceRotation(
      obj.referenceRotation === undefined || obj.referenceRotation === null
        ? (Math.atan2(referenceTransform[1], referenceTransform[0]) * 180) / Math.PI
        : obj.referenceRotation,
    ),
    referenceOnTop: obj.referenceOnTop === true,
    showGuides: normalizeReferenceVisible(obj.showGuides),
    referenceEdit: false,
    edgeColor: normalizeHexColor(obj.edgeColor, DEFAULT_EDGE_COLOR),
    edgeWidth: normalizeEdgeWidth(obj.edgeWidth),
    edgeOccludedOpacity: normalizeEdgeOccludedOpacity(obj.edgeOccludedOpacity),
    edgeSmoothAngle: normalizeEdgeSmoothAngle(obj.edgeSmoothAngle),
  };
}
