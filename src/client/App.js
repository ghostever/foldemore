/**
 * Paper-fold designer main panel for the standalone web UI.
 *
 * `createApp` returns the component mounted in the root container. The
 * component owns the three.js scene (`scene.js`) and the 2D pointer/keyboard
 * interaction layer (`interact2d.js`) for its lifetime, and renders the whole
 * panel from immutable store snapshots.
 *
 * Rules honoured here:
 *  - React is the host-provided module, imported and externalised at build
 *    time; this file uses React.createElement only (no JSX, no UI libraries).
 *  - no side effects during render: the scene/interaction layer is created in a
 *    useEffect and disposed in its cleanup;
 *  - all visible copy goes through the injected `t()` translator;
 *  - no keyboard shortcuts are bound here -- interact2d.js owns them.
 */

import React from 'react';
import { avoidanceAxisOffset, isAvoidanceActive } from '../core/fold.js';
import { applyWorldTransformToRoots, computeFaceMating, computeFaceToGround, computePartAlignment } from '../core/align.js';
import { collectSubtreeIds, decomposeFreeMatrix } from '../core/timeline.js';
import { DEFAULT_COLORS, DEFAULT_UI_COLORS, bakeWorldOffsetState, deserializeState, foldStepLimit, isFreePart, isPartVisibleInTree, isRootPart, normalizeHexColor, serializeState } from '../core/model.js';
import { createScene } from './scene.js';
import { createInteract2D } from './interact2d.js';
import { ChannelIcon, ChevronIcon, KeyframeIcon, KeyframeStepIcon, DrawIcon, CalibrateIcon, MeasureIcon, FitIcon } from './icons.js';
import { PROJECT_ID_KEY, activateStoredProject, createImportedProject, listStorageProjects } from './storage.js';
import { exportFdm, importFdm } from './fdm.js';
import { importTextureAsset, loadTextureAssetMeta, textureAssetObjectUrl } from './texture-assets.js';
import { buildFaceCompositeUrl } from './texture-composite.js';
import { fitTextureTransform, imageUVToFace, facePointToImageUV, solveTexturePins, facePointToImagePixel } from '../core/texture.js';

const h = React.createElement;
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.13.0-texture.119';
const STATIC_STORAGE_NOTICE_KEY = 'paper-fold-designer:static-storage-notice';

function defaultProjectName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `未命名-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

// Foldemore / FDM 品牌字标（源文件 foldemore.svg 的内联版本，避免单页版丢失外部资源）。
const FOLDEMORE_LOGO_SHAPES = [
  ['polygon', { points: '211.62 598.75 123.33 598.75 123.33 160.48 383.5 160.48 383.5 248.77 211.62 248.77 211.62 598.75' }],
  ['rect', { x: '167.47', y: '346.55', width: '216.03', height: '88.29' }],
  ['rect', { x: '429.03', y: '204.63', width: '88.29', height: '372.13' }],
  ['rect', { x: '809.23', y: '157.12', width: '88.29', height: '441.63' }],
  ['rect', { x: '987.15', y: '157.12', width: '88.29', height: '441.63' }],
  ['rect', { x: '1165.06', y: '157.12', width: '88.29', height: '441.63' }],
  ['path', { d: 'M542.58,620.91v-88.29c78.25,0,141.92-63.67,141.92-141.92s-63.67-141.92-141.92-141.92v-88.29c126.92,0,230.21,103.27,230.21,230.21s-103.29,230.21-230.21,230.21Z' }],
  ['rect', { x: '831.8', y: '226.07', width: '221.05', height: '88.29', transform: 'translate(23.63 612.28) rotate(-36.42)' }],
  ['rect', { x: '1009.72', y: '226.07', width: '221.05', height: '88.29', transform: 'translate(58.39 717.91) rotate(-36.42)' }],
];

// 每个项目独立的本地 UI 偏好：刷新后恢复装配视角、贴图模式和 A/B 面。
const UI_PREF_PREFIX = 'paper-fold-designer:ui:';
function projectPrefKey(projectId) {
  return (projectId || 'local').replace(/[^a-zA-Z0-9:_-]/g, '_');
}
function readUiPref(projectId, key) {
  try {
    return globalThis.sessionStorage?.getItem(`${UI_PREF_PREFIX}${projectPrefKey(projectId)}:${key}`) || null;
  } catch {
    return null;
  }
}
function writeUiPref(projectId, key, value) {
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return;
    const fullKey = `${UI_PREF_PREFIX}${projectPrefKey(projectId)}:${key}`;
    if (value === null || value === undefined) storage.removeItem(fullKey);
    else storage.setItem(fullKey, String(value));
  } catch {
    /* 本地偏好失败不影响项目数据 */
  }
}
function readUiJson(projectId, key) {
  const raw = readUiPref(projectId, key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function activeProjectIdForPrefs() {
  try { return globalThis.sessionStorage?.getItem(PROJECT_ID_KEY) || 'local'; } catch { return 'local'; }
}

function rootPartIdOf(parts, partId) {
  let id = partId;
  const seen = new Set();
  while (id && parts && parts[id] && !seen.has(id)) {
    seen.add(id);
    const parent = parts[id].parentId;
    if (typeof parent !== 'string' || !parent || !parts[parent]) return id;
    id = parent;
  }
  return id;
}

function groupPartIds(parts, rootId) {
  const out = [];
  const stack = [rootId];
  const seen = new Set();
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const part = parts && parts[id];
    if (!part) continue;
    out.push(id);
    const children = Array.isArray(part.childrenIds) ? part.childrenIds : [];
    for (const childId of children) stack.push(childId);
  }
  return out;
}

function textureContentBounds(parts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const part of Object.values(parts || {})) {
    const rings = part && Array.isArray(part.rings) ? part.rings : [];
    for (const ring of rings) {
      for (const point of Array.isArray(ring) ? ring : []) {
        const x = Number(point && point[0]);
        const y = Number(point && point[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!(maxX > minX) || !(maxY > minY)) return null;
  return { minX, minY, maxX, maxY };
}


const MAX_TREE_DEPTH = 64;

const ALIGN_DIRECTIONS = [
  { key: '+x', vector: [1, 0, 0], label: '+X' },
  { key: '-x', vector: [-1, 0, 0], label: '−X' },
  { key: '+y', vector: [0, 1, 0], label: '+Y' },
  { key: '-y', vector: [0, -1, 0], label: '−Y' },
  { key: '+z', vector: [0, 0, 1], label: '+Z' },
  { key: '-z', vector: [0, 0, -1], label: '−Z' },
];

const MODE_LABEL_KEYS = {
  select: 'tool.select',
  draw: 'tool.draw',
  edit: 'tool.edit',
  selectPoints: 'tool.selectPoints',
  assignHinge: 'tool.hinge',
  bindParent: 'tool.bind',
  fold: 'tool.fold',
  calibrate: 'tool.calibrate',
  measure: 'tool.measure',
};

function messageOf(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

function safeCall(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** Read a File as a data URL (browser only; called from the file input handler). */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result) resolve(reader.result);
      else reject(new Error('参考图读取失败'));
    };
    reader.onerror = () => reject(reader.error || new Error('参考图读取失败'));
    reader.readAsDataURL(file);
  });
}

/** Decode a data URL just far enough to read the image's natural pixel size. */
function readImageSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const width = Number(image.naturalWidth || image.width);
      const height = Number(image.naturalHeight || image.height);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        reject(new Error('参考图尺寸无效'));
        return;
      }
      resolve({ width, height });
    };
    image.onerror = () => reject(new Error('参考图解码失败'));
    image.src = dataUrl;
  });
}

/** Raster reference-image detection (PNG/JPEG): prefer MIME type, fall back to extension. */
function isRasterReferenceFile(file) {
  if (!file) return false;
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg') return true;
  const name = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  return name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg');
}

/** Run a store action, surfacing a synchronous failure in the status bar. */
function runAction(store, fn) {
  try {
    return fn();
  } catch (error) {
    const message = messageOf(error) || '操作失败';
    try {
      if (store && store.actions && typeof store.actions.setStatus === 'function') {
        store.actions.setStatus(message);
      }
    } catch {
      /* ignore secondary failure */
    }
    return undefined;
  }
}

/** Best-effort read of the renderer backend for the status bar (optional). */
function detectBackend(scene) {
  if (!scene) return '';
  return safeCall(() => {
    if (typeof scene.getBackend === 'function') {
      const value = scene.getBackend();
      // scene.js initialises its renderer asynchronously and reports 'unknown'
      // until then; do not surface that placeholder in the status bar.
      if (typeof value === 'string' && value && value !== 'unknown') return value;
    }
    const candidates = [scene.backendName, scene.backend];
    for (const value of candidates) {
      if (typeof value === 'string' && value) return value;
      if (value && typeof value === 'object') {
        if (typeof value.type === 'string' && value.type) return value.type;
        if (typeof value.name === 'string' && value.name) return value.name;
      }
    }
    return '';
  }, '');
}

/** 快照矩阵比较：null 与单位矩阵视为等价。 */
function snapshotMatrixLike(value) {
  if (!Array.isArray(value) || value.length !== 16) return null;
  const out = value.map((v) => Number(v));
  return out.every((v) => Number.isFinite(v)) ? out : null;
}

function snapshotMatricesEqual(a, b) {
  const ma = snapshotMatrixLike(a);
  const mb = snapshotMatrixLike(b);
  const ida = ma || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const idb = mb || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (let i = 0; i < 16; i += 1) {
    if (Math.abs(ida[i] - idb[i]) > 1e-9) return false;
  }
  return true;
}

/** 当前全部零件姿态是否与快照一致（含零件增删）。 */
function snapshotMatchesCurrentPose(snapshot, parts, partOrder) {
  if (!snapshot || !snapshot.poses) return false;
  const poses = snapshot.poses;
  const currentIds = Array.isArray(partOrder) ? partOrder : Object.keys(parts || {}) ;
  const snapshotIds = Object.keys(poses);
  if (currentIds.length !== snapshotIds.length) return false;
  for (const id of currentIds) {
    const part = parts ? parts[id] : null;
    const pose = poses[id];
    if (!part || !pose) return false;
    if ((Number(part.foldStep) || 0) !== (Number(pose.foldStep) || 0)) return false;
    if (!snapshotMatricesEqual(part.freeMatrix, pose.freeMatrix)) return false;
  }
  return true;
}

function foldAngleLabel(foldStep, globalStep) {
  const total = Number(globalStep) > 0 ? Number(globalStep) : 360;
  const step = Number(foldStep) || 0;
  return ((step * 360) / total).toFixed(1) + '\u00b0';
}

/* ------------------------------------------------------------------------- */
/* Small presentational helpers (pure: no state, no DOM reads)               */
/* ------------------------------------------------------------------------- */

function ToolButton(props) {
  const active = props.active;
  const className =
    'pfd-btn' +
    (active ? ' pfd-btn--active' : '') +
    (props.danger ? ' pfd-btn--danger' : '') +
    (props.className ? ' ' + props.className : '');
  return h(
    'button',
    {
      type: 'button',
      className,
      onClick: props.onClick,
      disabled: props.disabled === true,
      title: props.title || props.label,
      'aria-label': props.title || props.label,
      'aria-pressed': active === undefined ? undefined : active === true ? 'true' : 'false',
    },
    props.icon ? props.icon : props.label,
  );
}

/**
 * Sidebar/toolbar icon: a sheet of paper with a folded corner and crease
 * lines. Pure function -- renders an inline SVG using `currentColor` so the
 * host (or the `.pfd-icon--active` rule) controls the colour.
 */
export function SidebarIcon({ size = 24, active = false } = {}) {
  const numericSize = Number(size);
  const pixelSize = Number.isFinite(numericSize) && numericSize > 0 ? numericSize : 24;
  return h(
    'svg',
    {
      className: 'pfd-icon' + (active ? ' pfd-icon--active' : ''),
      width: pixelSize,
      height: pixelSize,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('path', { key: 'sheet', d: 'M5 3.5h9.5L19 8v12.5H5z' }),
    h('path', { key: 'fold', d: 'M14.5 3.5V8H19' }),
    h('path', { key: 'crease-a', d: 'M8.5 12.5h7' }),
    h('path', { key: 'crease-b', d: 'M8.5 15.5h4.5' }),
  );
}

function iconSize(size, fallback) {
  const numericSize = Number(size);
  return Number.isFinite(numericSize) && numericSize > 0 ? numericSize : fallback;
}

/** z=0 reference-grid icon for the floating canvas toggle. */
function GridIcon({ size = 14 } = {}) {
  const pixelSize = iconSize(size, 14);
  return h(
    'svg',
    {
      className: 'pfd-icon',
      width: pixelSize,
      height: pixelSize,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('rect', { key: 'frame', x: 2, y: 2, width: 12, height: 12, rx: 1.5 }),
    h('path', { key: 'v', d: 'M6 2v12M10 2v12' }),
    h('path', { key: 'h', d: 'M2 6h12M2 10h12' }),
  );
}

/** Cinema viewfinder icon for the floating canvas toggle. */
function ViewfinderIcon({ size = 14 } = {}) {
  const pixelSize = iconSize(size, 14);
  return h(
    'svg',
    {
      className: 'pfd-icon',
      width: pixelSize,
      height: pixelSize,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('path', { key: 'corners', d: 'M2 5V2h3M14 5V2h-3M2 11v3h3M14 11v3h-3' }),
    h('rect', { key: 'inner', x: 4.8, y: 4.8, width: 6.4, height: 6.4, rx: 0.8 }),
  );
}

/** Eye icon for the per-part visibility toggle (open = visible, closed = hidden). */
function EyeIcon({ open = true, size = 14 } = {}) {
  const pixelSize = iconSize(size, 14);
  return h(
    'svg',
    {
      className: 'pfd-icon',
      width: pixelSize,
      height: pixelSize,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.3,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('path', {
      key: 'outline',
      d: 'M1.7 8S4.3 4.2 8 4.2 14.3 8 14.3 8 11.7 11.8 8 11.8 1.7 8 1.7 8z',
    }),
    open ? h('circle', { key: 'pupil', cx: 8, cy: 8, r: 2.1 }) : h('path', { key: 'slash', d: 'M2.6 2.6l10.8 10.8' }),
  );
}

/** Reference-image (picture frame) icon for the canvas edit toggle. */
function ReferenceIcon({ size = 14 } = {}) {
  const pixelSize = iconSize(size, 14);
  return h(
    'svg',
    {
      className: 'pfd-icon',
      width: pixelSize,
      height: pixelSize,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    h('rect', { key: 'frame', x: 2, y: 3, width: 12, height: 10, rx: 1.5 }),
    h('circle', { key: 'sun', cx: 5.2, cy: 6.4, r: 1.1 }),
    h('path', { key: 'hills', d: 'M3.4 11.6l3-3 2.3 2.3 2.2-2.2 2.7 2.9' }),
  );
}

const VIEWFINDER_RATIOS = [
  { key: '16:9', value: 16 / 9 },
  { key: '1:1', value: 1 },
  { key: '9:16', value: 9 / 16 },
  { key: '4:3', value: 4 / 3 },
];
const VIEWFINDER_DEFAULT_RATIO = '16:9';
const VIEWFINDER_DEFAULT_SCALE = 80;
const TIMELINE_BLEED = 16;
const TIMELINE_ZOOM_MIN = 10;
const TIMELINE_ZOOM_MAX = 5000;
const FOLD_STEP_PRESETS = [5, 10, 30, 45, 90];
const ROTATION_SNAP_STEPS = [0, 5, 10, 30, 45, 90];

const EDITABLE_HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Normalise user-entered hex (#RGB/#RRGGBB, optional #) to uppercase #RRGGBB. */
function normalizeEditableHex(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!EDITABLE_HEX_RE.test(text)) return null;
  let hex = text.charAt(0) === '#' ? text.slice(1) : text;
  if (hex.length === 3) hex = hex.split('').map((char) => char + char).join('');
  return '#' + hex.toUpperCase();
}

function hexToRgb(value) {
  const normalized = normalizeEditableHex(value);
  if (!normalized) return { r: 0, g: 0, b: 0 };
  const numeric = parseInt(normalized.slice(1), 16);
  return { r: (numeric >> 16) & 255, g: (numeric >> 8) & 255, b: numeric & 255 };
}

function rgbToHex(r, g, b) {
  const channel = (value) => {
    const n = Number(value);
    return Math.min(255, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));
  };
  return (
    '#' +
    [channel(r), channel(g), channel(b)]
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-9) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToRgb(h, s, v) {
  const hue = ((Number(h) % 360) + 360) % 360;
  const sat = Math.min(1, Math.max(0, Number(s) || 0));
  const val = Math.min(1, Math.max(0, Number(v) || 0));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 60) { rp = c; gp = x; }
  else if (hue < 120) { rp = x; gp = c; }
  else if (hue < 180) { gp = c; bp = x; }
  else if (hue < 240) { gp = x; bp = c; }
  else if (hue < 300) { rp = x; bp = c; }
  else { rp = c; bp = x; }
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

/**
 * Small editable colour editor: colour swatch + R/G/B sliders + hex text input.
 * Pure UI component; every change is reported through `onChange(hex)` so the
 * store remains the single source of truth.
 */
function ColorEditor({ face, label, value, onChange, t }) {
  const current = normalizeEditableHex(value) || '#000000';
  const [hexText, setHexText] = React.useState(current);
  const [open, setOpen] = React.useState(false);
  const [popoverPos, setPopoverPos] = React.useState({ left: 0, top: 0 });
  const buttonRef = React.useRef(null);
  const popoverRef = React.useRef(null);
  const canvasRef = React.useRef(null);
  const [hue, setHue] = React.useState(rgbToHsv(hexToRgb(current).r, hexToRgb(current).g, hexToRgb(current).b).h);

  React.useEffect(() => {
    setHexText(current);
    const next = hexToRgb(current);
    setHue(rgbToHsv(next.r, next.g, next.b).h);
  }, [current]);

  React.useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const hgt = canvas.height;
    ctx.clearRect(0, 0, w, hgt);
    const hueRgb = hsvToRgb(hue, 1, 1);
    ctx.fillStyle = rgbToHex(hueRgb.r, hueRgb.g, hueRgb.b);
    ctx.fillRect(0, 0, w, hgt);
    const white = ctx.createLinearGradient(0, 0, w, 0);
    white.addColorStop(0, 'rgba(255,255,255,1)');
    white.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = white;
    ctx.fillRect(0, 0, w, hgt);
    const black = ctx.createLinearGradient(0, 0, 0, hgt);
    black.addColorStop(0, 'rgba(0,0,0,0)');
    black.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = black;
    ctx.fillRect(0, 0, w, hgt);
    const sv = rgbToHsv(hexToRgb(current).r, hexToRgb(current).g, hexToRgb(current).b);
    const x = sv.s * w;
    const y = (1 - sv.v) * hgt;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 7.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }, [open, hue, current]);

  React.useEffect(() => {
    if (!open) return undefined;
    const updatePosition = () => {
      const button = buttonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const width = 264;
      const height = 460;
      const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.right - width));
      const below = rect.bottom + 8;
      const top = below + height <= window.innerHeight - 12 ? below : Math.max(12, rect.top - height - 8);
      setPopoverPos({ left, top });
    };
    const onPointerDown = (event) => {
      const target = event.target;
      if (!target) return;
      if (popoverRef.current && popoverRef.current.contains(target)) return;
      if (buttonRef.current && buttonRef.current.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    updatePosition();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const rgb = hexToRgb(current);
  const channels = [
    { key: 'r', label: t('color.channelR') },
    { key: 'g', label: t('color.channelG') },
    { key: 'b', label: t('color.channelB') },
  ];

  const applyHex = (nextHex) => {
    const normalized = normalizeEditableHex(nextHex);
    if (!normalized) return false;
    setHexText(normalized);
    onChange(normalized);
    return true;
  };

  const handleChannel = (channel, nextValue) => {
    const numeric = Math.min(255, Math.max(0, Math.round(Number(nextValue) || 0)));
    const next = { ...rgb, [channel]: numeric };
    const hex = rgbToHex(next.r, next.g, next.b);
    setHexText(hex);
    onChange(hex);
  };

  const handleHexChange = (event) => {
    const text = event.target.value;
    setHexText(text);
    const normalized = normalizeEditableHex(text);
    if (normalized) onChange(normalized);
  };

  const handleHexBlur = () => {
    const normalized = normalizeEditableHex(hexText);
    if (normalized) {
      setHexText(normalized);
      onChange(normalized);
    } else {
      setHexText(current);
    }
  };

  const handleHexKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.currentTarget && typeof event.currentTarget.blur === 'function') {
        event.currentTarget.blur();
      }
    } else if (event.key === 'Escape') {
      setHexText(current);
    }
  };

  const applySv = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const s = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const v = Math.min(1, Math.max(0, 1 - (event.clientY - rect.top) / rect.height));
    const next = hsvToRgb(hue, s, v);
    applyHex(rgbToHex(next.r, next.g, next.b));
  };

  const handleHue = (nextValue) => {
    const nextHue = Math.min(359, Math.max(0, Number(nextValue) || 0));
    setHue(nextHue);
    const source = rgbToHsv(hexToRgb(current).r, hexToRgb(current).g, hexToRgb(current).b);
    const next = hsvToRgb(nextHue, source.s > 0.001 ? source.s : 1, source.v > 0.001 ? source.v : 1);
    applyHex(rgbToHex(next.r, next.g, next.b));
  };

  const handleEyeDropper = async () => {
    if (typeof window === 'undefined' || typeof window.EyeDropper !== 'function') return;
    try {
      const result = await new window.EyeDropper().open();
      if (result && result.sRGBHex) applyHex(result.sRGBHex);
    } catch {
      /* 用户取消吸管 */
    }
  };

  const canEyeDrop = typeof window !== 'undefined' && typeof window.EyeDropper === 'function';

  const row = h(
    'div',
    { className: 'pfd-color-row pfd-color-row--compact', 'data-face': face },
    h('span', { className: 'pfd-color-label' }, label),
    h('button', {
      ref: buttonRef,
      type: 'button',
      className: 'pfd-color-swatch',
      style: { background: current },
      onClick: () => setOpen((prev) => !prev),
      title: t('color.hex') + ': ' + current.toUpperCase(),
      'aria-label': label,
      'aria-expanded': open ? 'true' : 'false',
    }),
  );

  const popover = open
    ? h(
        'div',
        {
          ref: popoverRef,
          className: 'pfd-color-popover',
          style: { position: 'fixed', left: popoverPos.left + 'px', top: popoverPos.top + 'px' },
          role: 'dialog',
          'aria-label': label,
        },
        h(
          'div',
          { className: 'pfd-color-popover-head' },
          h('span', { className: 'pfd-color-popover-title' }, label),
          h(
            'button',
            {
              type: 'button',
              className: 'pfd-color-popover-close',
              onClick: () => setOpen(false),
              'aria-label': t('common.close'),
            },
            '×',
          ),
        ),
        h(
          'div',
          { className: 'pfd-color-picker-block' },
          h('canvas', {
            ref: canvasRef,
            className: 'pfd-color-canvas',
            width: 232,
            height: 108,
            onPointerDown: (event) => {
              event.preventDefault();
              if (typeof event.currentTarget.setPointerCapture === 'function') {
                event.currentTarget.setPointerCapture(event.pointerId);
              }
              applySv(event);
            },
            onPointerMove: (event) => {
              if (event.buttons !== 1) return;
              applySv(event);
            },
            'aria-label': label,
          }),
          h(
            'div',
            { className: 'pfd-color-hue-row' },
            h('span', { className: 'pfd-hue-label' }, t('color.hue')),
            h('input', {
              className: 'pfd-hue-range',
              type: 'range',
              min: 0,
              max: 359,
              step: 1,
              value: Math.round(hue),
              onChange: (event) => handleHue(event.target.value),
              'aria-label': label + ' ' + t('color.hue'),
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-eyedropper',
                onClick: handleEyeDropper,
                disabled: !canEyeDrop,
                title: canEyeDrop ? t('color.eyedropper') : t('color.eyedropperUnsupported'),
              },
              t('color.eyedropper'),
            ),
          ),
        ),
        h(
          'div',
          { className: 'pfd-channel-list' },
          channels.map((channel) =>
            h(
              'div',
              { key: channel.key, className: 'pfd-channel-row' },
              h('span', { className: 'pfd-channel-label' }, channel.label),
              h('input', {
                className: 'pfd-range pfd-channel-range',
                type: 'range',
                min: 0,
                max: 255,
                step: 1,
                value: rgb[channel.key],
                onChange: (event) => handleChannel(channel.key, event.target.value),
                'aria-label': label + ' ' + channel.label,
              }),
              h('span', { className: 'pfd-channel-value' }, String(rgb[channel.key])),
            ),
          ),
        ),
        h(
          'label',
          { className: 'pfd-hex-row' },
          h('span', { className: 'pfd-hex-label' }, t('color.hex')),
          h('input', {
            className: 'pfd-hex-input',
            type: 'text',
            maxLength: 7,
            value: hexText,
            onChange: handleHexChange,
            onBlur: handleHexBlur,
            onKeyDown: handleHexKeyDown,
            spellCheck: false,
            autoComplete: 'off',
            'aria-label': label + ' ' + t('color.hex'),
          }),
        ),
      )
    : null;

  return h(React.Fragment, null, row, popover);
}

/* ------------------------------------------------------------------------- */
/* Factory                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * @param {{ ctx?: any, store: any, t?: (key: string, vars?: any) => string }} deps
 *   `ctx` is accepted for main-slot compatibility; the UI is Chinese-only (V2),
 *   so the host locale is intentionally ignored.
 * @returns {React.ComponentType}
 */
function escapeXmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSelectedGuideSvg(state, selectedIds, selectedEdgeIds, status) {
  const vertices = (state && state.vertices) || {};
  const segments = (state && state.lineSegs) || {};
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  const effectiveEdgeIds = new Set(Array.isArray(selectedEdgeIds) ? selectedEdgeIds : []);
  if (status && Array.isArray(status.edgeIds)) {
    for (const id of status.edgeIds) effectiveEdgeIds.add(id);
  }
  const points = [];
  for (const [id, vertex] of Object.entries(vertices)) {
    if (!selected.has(id) || !vertex || vertex.guide !== true) continue;
    const x = Number(vertex.pos && vertex.pos[0]);
    const y = Number(vertex.pos && vertex.pos[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ id, x, y });
  }
  const edges = [];
  const pointIds = new Set(selected);
  for (const [id, seg] of Object.entries(segments)) {
    if (!seg || seg.guide !== true || !effectiveEdgeIds.has(id)) continue;
    pointIds.add(seg.a);
    pointIds.add(seg.b);
    const va = vertices[seg.a];
    const vb = vertices[seg.b];
    if (!va || !vb) continue;
    edges.push({ id, a: seg.a, b: seg.b });
  }
  for (const id of pointIds) {
    if (points.some((p) => p.id === id)) continue;
    const vertex = vertices[id];
    if (!vertex || vertex.guide !== true) continue;
    const x = Number(vertex.pos && vertex.pos[0]);
    const y = Number(vertex.pos && vertex.pos[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) points.push({ id, x, y });
  }
  if (points.length === 0) return '';
  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxY = Math.max(...points.map((p) => p.y));
  const pad = Math.max(2, Math.max(maxX - minX, maxY - minY) * 0.02);
  const w = Math.max(1, maxX - minX + pad * 2);
  const h = Math.max(1, maxY - minY + pad * 2);
  const sx = (x) => Number((x - minX + pad).toFixed(3));
  const sy = (y) => Number((maxY - y + pad).toFixed(3));
  const lines = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w.toFixed(2) + '" height="' + h.toFixed(2) + '" viewBox="0 0 ' + w.toFixed(2) + ' ' + h.toFixed(2) + '">',
    '  <desc>' + escapeXmlText(JSON.stringify({ selectedCount: selected.size, edgeCount: edges.length, status })) + '</desc>',
    '  <g id="selected-reference" fill="none" stroke="#FF8800" stroke-width="1">',
  ];
  for (const edge of edges) {
    const va = vertices[edge.a];
    const vb = vertices[edge.b];
    lines.push('    <line data-edge-id="' + escapeXmlText(edge.id) + '" data-a="' + escapeXmlText(edge.a) + '" data-b="' + escapeXmlText(edge.b) + '" x1="' + sx(va.pos[0]) + '" y1="' + sy(va.pos[1]) + '" x2="' + sx(vb.pos[0]) + '" y2="' + sy(vb.pos[1]) + '" />');
  }
  lines.push('  </g>');
  lines.push('  <g id="selected-vertices" fill="#FF8800" stroke="#FDFBF7" stroke-width="1">');
  for (const p of points) {
    lines.push('    <circle data-vertex-id="' + escapeXmlText(p.id) + '" cx="' + sx(p.x) + '" cy="' + sy(p.y) + '" r="2.2" />');
  }
  lines.push('  </g>');
  lines.push('</svg>');
  return lines.join('\n');
}

async function writeClipboardText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return !!ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Inspector section stack (replaces the old exclusive panel tabs)           */
/* ------------------------------------------------------------------------- */

/** 旧 setPanel(key) 调用点 → 新检查器区块 id（兼容层，避免改满仓调用点）。 */
const PANEL_SECTION_ALIAS = {
  parts: 'parts',
  draw: 'draw',
  reference: 'reference',
  texture: 'material',
  material: 'material',
  snapshots: 'snapshots',
  global: 'parts',
};

/** 绘图工具组的三个子工具（呈现层合并，内部仍是 draw / selectPoints / edit）。 */

/** 首次进入某个 workspace:view 时，只展开「零件」，其余收起。 */
const DEFAULT_COLLAPSED_SECTIONS = {
  parts: false,
  'left-parts': false,
  'left-hinges': true,
  draw: true,
  material: true,
  reference: true,
  snapshots: true,
};

/**
 * One collapsible inspector block: a full-width title button (whole row
 * toggles), an optional right-aligned accessory, and the body.
 */
function InspectorSection({ id, title, hint, accessory, collapsed, onToggle, children }) {
  const contentId = 'pfd-section-body-' + id;
  return h(
    'section',
    { className: 'pfd-stack-section' + (collapsed ? ' pfd-stack-section--collapsed' : ''), 'data-section': id },
    h(
      'div',
      { className: 'pfd-stack-head-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'pfd-stack-head',
          'aria-expanded': collapsed ? 'false' : 'true',
          'aria-controls': contentId,
          onClick: onToggle,
          title,
        },
        h(ChevronIcon, { size: 11, direction: collapsed ? 'right' : 'down' }),
        h('span', { className: 'pfd-stack-title' }, title),
        hint ? h('span', { className: 'pfd-stack-hint' }, hint) : null,
      ),
      accessory ? h('span', { className: 'pfd-stack-accessory' }, accessory) : null,
    ),
    collapsed
      ? null
      : h('div', { className: 'pfd-stack-body', id: contentId }, children),
  );
}

/** Standard switch: one geometry everywhere (settings, multi-select, timeline). */
function Switch({ checked, onChange, label, title, hint, className, disabled = false }) {
  return h(
    'label',
    { className: 'pfd-switch' + (className ? ' ' + className : ''), title: title || label },
    h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: checked === true,
      disabled: disabled === true,
      onChange: (event) => onChange(event.target.checked),
      'aria-label': label,
    }),
    h('span', { className: 'pfd-switch-track', 'aria-hidden': 'true' },
      h('span', { className: 'pfd-switch-thumb' })),
    label ? h('span', { className: 'pfd-switch-label' }, label) : null,
    hint ? h('span', { className: 'pfd-switch-hint' }, hint) : null,
  );
}

/** Standard two-state face switch: small outlined circles, A yellow / B blue. */
function FaceToggle({ face, onChange, t }) {
  const item = (key, label) =>
    h(
      'button',
      {
        key,
        type: 'button',
        className: 'pfd-segment pfd-segment--face-' + key + (face === key ? ' pfd-segment--active' : ''),
        'aria-pressed': face === key ? 'true' : 'false',
        title: t('faceBadge.toggle'),
        'aria-label': key === 'a' ? t('faceBadge.a') : t('faceBadge.b'),
        onClick: (event) => {
          event.stopPropagation();
          onChange(key);
        },
      },
      label,
    );
  return h('span', { className: 'pfd-segmented', role: 'group', 'aria-label': t('faceBadge.toggle') }, item('a', 'A'), item('b', 'B'));
}

function formatProjectWhen(project) {
  const raw = project && (project.lastOpenedAt || project.updatedAt);
  const time = raw ? Date.parse(raw) : NaN;
  if (!Number.isFinite(time)) return '';
  const diff = Date.now() - time;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return Math.floor(diff / (60 * 1000)) + ' 分钟前';
  if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / (60 * 60 * 1000)) + ' 小时前';
  if (diff < 7 * 24 * 60 * 60 * 1000) return Math.floor(diff / (24 * 60 * 60 * 1000)) + ' 天前';
  return new Date(time).toLocaleDateString('zh-CN');
}

export function createApp({ ctx, store, t, storageMode = null, initialProjectId = null, initialProjectName = null } = {}) {

  const translate = typeof t === 'function' ? t : (key) => key;
  const storageKind =
    storageMode ||
    (store && store.actions && typeof store.actions.getStorageKind === 'function'
      ? store.actions.getStorageKind()
      : '');
  const singleProjectMode = storageKind !== 'http';

  if (!store || typeof store.get !== 'function' || !store.actions) {
    const StoreUnavailable = () =>
      h(
        'div',
        { className: 'pfd-app' },
        h(
          'div',
          { className: 'pfd-overlay pfd-overlay--error', style: { position: 'relative', flex: '1 1 auto' } },
          '状态存储不可用',
        ),
      );
    StoreUnavailable.displayName = 'PaperFoldStoreUnavailable';
    return StoreUnavailable;
  }

  function App() {
    const [state, setState] = React.useState(() => safeCall(() => store.get(), null) || {});
    const [sceneError, setSceneError] = React.useState('');
    const [bindToast, setBindToast] = React.useState('');
    const bindToastTimerRef = React.useRef(null);
    const [collapsedTreeIds, setCollapsedTreeIds] = React.useState(() => new Set());
    const [backend, setBackend] = React.useState('');
    // 右栏面板：零件 / 参考图 / 全局设置（无页签，按交互自动切换）
    // 右栏检查器：`panel` 现在是「当前聚焦的区块 id」，用于画布联动与滚动定位。
    // 折叠状态按 `workspace:view` 分开记忆；对齐模式改为显式开关。
    const [panel, setPanelState] = React.useState('parts');
    const [collapsedSections, setCollapsedSections] = React.useState(() => {
      const saved = readUiJson(activeProjectIdForPrefs(), 'sections');
      return saved && typeof saved === 'object' ? saved : {};
    });
    const [alignActive, setAlignActive] = React.useState(false);
    const sectionContextRef = React.useRef('drawing:2d');
    const pendingSectionFocusRef = React.useRef(null);
    const panelBodyRef = React.useRef(null);
    // 删除确认条：纯 UI 状态，非阻塞确认
    const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
    // 零件右键菜单（画布 / 左栏共用）：{ x, y, partId }
    const [partMenu, setPartMenu] = React.useState(null);
    const partMenuRef = React.useRef(null);
    const [calibrationDistance, setCalibrationDistance] = React.useState('');
    // 校准缩放对象：model=仅图纸 / reference=仅参考图 / both=两者都有
    const [calibrationTarget, setCalibrationTarget] = React.useState('model');
    const [calibrationUnit, setCalibrationUnit] = React.useState('cm');
    const [calibrationError, setCalibrationError] = React.useState('');
    const [aboutOpen, setAboutOpen] = React.useState(false);
    const [activeSnapshotId, setActiveSnapshotId] = React.useState(null);
    const [snapshotAnimating, setSnapshotAnimating] = React.useState(false);
    const [snapshotSequencePlaying, setSnapshotSequencePlaying] = React.useState(false);
    const [draggedSnapshotId, setDraggedSnapshotId] = React.useState(null);
    const [snapshotDragOver, setSnapshotDragOver] = React.useState(null);
    const [fileMenuOpen, setFileMenuOpen] = React.useState(false);
    const [globalMenuOpen, setGlobalMenuOpen] = React.useState(false);
    const [newProjectConfirmOpen, setNewProjectConfirmOpen] = React.useState(false);
    // 同一个命名弹窗复用两种用途：新建项目 / 另存为新项目（副本）。
    const [projectDialogKind, setProjectDialogKind] = React.useState('new');
    const [newProjectName, setNewProjectName] = React.useState('');
    const [newProjectPlaceholder, setNewProjectPlaceholder] = React.useState('');
    const [newProjectBusy, setNewProjectBusy] = React.useState(false);
    const [invertConfirmOpen, setInvertConfirmOpen] = React.useState(false);
    const [copyFreePoseConfirmOpen, setCopyFreePoseConfirmOpen] = React.useState(false);
    const [worldCenterMode, setWorldCenterMode] = React.useState(false);
    const [alignFirstFace, setAlignFirstFace] = React.useState(null);
    const [alignSecondFace, setAlignSecondFace] = React.useState(null);
    const [alignAnimating, setAlignAnimating] = React.useState(false);
    const alignAnimatingRef = React.useRef(false);
    const alignFirstFaceRef = React.useRef(null);
    const alignFacePickRef = React.useRef(null);
    const [fileMenuPos, setFileMenuPos] = React.useState({ left: 0, top: 0 });
    const [fdmBusy, setFdmBusy] = React.useState(null);
    const [storageNoticeOpen, setStorageNoticeOpen] = React.useState(() => {
      if (!singleProjectMode) return false;
      try {
        return globalThis.localStorage?.getItem(STATIC_STORAGE_NOTICE_KEY) !== '1';
      } catch {
        return true;
      }
    });
    const [fdmImportConfirmOpen, setFdmImportConfirmOpen] = React.useState(false);
    const [projectsModalOpen, setProjectsModalOpen] = React.useState(false);
    const [projectsQuery, setProjectsQuery] = React.useState('');
    const [textureMode, setTextureMode] = React.useState(() => readUiPref(activeProjectIdForPrefs(), 'textureMode') === '1');
    const [textureFace, setTextureFace] = React.useState(() => (readUiPref(activeProjectIdForPrefs(), 'face') === 'b' ? 'b' : 'a'));
    // 绘图加点吸附：默认开；Alt 临时关闭。只影响画/调整，不影响取。
    const [drawSnap, setDrawSnap] = React.useState(() => readUiPref(activeProjectIdForPrefs(), 'drawSnap') !== '0');
    const [sketchMode, setSketchMode] = React.useState('draw');
    const drawSnapRef = React.useRef(drawSnap);
    drawSnapRef.current = drawSnap;
    // 右栏可拖宽：220–460px，按项目记忆。
    const [rightPanelWidth, setRightPanelWidth] = React.useState(() => {
      const saved = Number(readUiPref(activeProjectIdForPrefs(), 'rightWidth'));
      return Number.isFinite(saved) && saved >= 220 && saved <= 460 ? saved : 264;
    });
    const [leftPanelWidth, setLeftPanelWidth] = React.useState(() => {
      const saved = Number(readUiPref(activeProjectIdForPrefs(), 'leftWidth'));
      return Number.isFinite(saved) && saved >= 200 && saved <= 420 ? saved : 264;
    });
    const [uiColors, setUiColorsState] = React.useState(() => {
      try {
        const raw = readUiPref(activeProjectIdForPrefs(), 'uiColors');
        const parsed = raw ? JSON.parse(raw) : null;
        return { ...DEFAULT_UI_COLORS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
      } catch {
        return { ...DEFAULT_UI_COLORS };
      }
    });
    const [texturePinsLocked, setTexturePinsLocked] = React.useState(false);
    const [textureBusy, setTextureBusy] = React.useState(false);
    const [textureError, setTextureError] = React.useState('');
    const textureCompositeUrlsRef = React.useRef({ a: null, b: null });
    const textureDragRef = React.useRef(null);
    const textureDragRafRef = React.useRef(0);
    const textureDragPendingRef = React.useRef(null);
    const texturePanRef = React.useRef(null);
    const textureLayerRef = React.useRef(null);
    const [textureOverlayTick, setTextureOverlayTick] = React.useState(0);
    const [textureFullPreviewUrl, setTextureFullPreviewUrl] = React.useState(null);
    const [textureFrame, setTextureFrame] = React.useState(null);
    const textureFrameAssetKeyRef = React.useRef('');
    const [textureTransformBusy, setTextureTransformBusy] = React.useState(false);
    const texturePanelBusyTimerRef = React.useRef(null);
    const [storageProjects, setStorageProjects] = React.useState([]);
    const recentProjects = React.useMemo(() => {
      const at = (project) => Date.parse(project.lastOpenedAt || project.updatedAt || '') || 0;
      return [...storageProjects].sort((a, b) => at(b) - at(a)).slice(0, 5);
    }, [storageProjects]);
    const [currentProjectId, setCurrentProjectId] = React.useState(() => {
      if (initialProjectId) return initialProjectId;
      try { return globalThis.sessionStorage?.getItem(PROJECT_ID_KEY) || null; } catch { return null; }
    });
    const [projectName, setProjectName] = React.useState(() => {
      if (initialProjectName) return initialProjectName;
      try { return store.actions.getProjectName?.() || '未命名项目'; } catch { return '未命名项目'; }
    });
    const [projectNameEditing, setProjectNameEditing] = React.useState(false);
    const [projectNameDraft, setProjectNameDraft] = React.useState('');
    const projectNameSavingRef = React.useRef(false);
    const [leftPanelCollapsed, setLeftPanelCollapsed] = React.useState(false);
    const [rightPanelCollapsed, setRightPanelCollapsed] = React.useState(false);
    const [timelineCollapsed, setTimelineCollapsed] = React.useState(false);
    const [timelineTime, setTimelineTime] = React.useState(0);
    const [timelinePlaying, setTimelinePlaying] = React.useState(false);
    const [timelineZoom, setTimelineZoom] = React.useState(100);
    const [timelineHeight, setTimelineHeight] = React.useState(258);
    const [timelineSnap, setTimelineSnap] = React.useState(true);
    const [timelineLoop, setTimelineLoop] = React.useState(false);
    // 3D 变换局部参考系：临时模式，不写入项目；null = 世界参考系
    const [gizmoReferenceFace, setGizmoReferenceFace] = React.useState(null);
    const [pickingReference, setPickingReference] = React.useState(false);
    const pickingReferenceRef = React.useRef(false);
    const [historyStatus, setHistoryStatus] = React.useState(() => ({
      canUndo: false,
      canRedo: false,
    }));
    const [timelineCoverHeight, setTimelineCoverHeight] = React.useState(0);
    const [cameraRevision, setCameraRevision] = React.useState(0);
    const [timelineLaneWidth, setTimelineLaneWidth] = React.useState(0);
    const [timelineSelectedKey, setTimelineSelectedKey] = React.useState(null);
    const [timelineActiveTrackId, setTimelineActiveTrackId] = React.useState(null);
    const [timelineCollapsedGroups, setTimelineCollapsedGroups] = React.useState(() => new Set());
    const [timelineKeyDrag, setTimelineKeyDrag] = React.useState(null);
    const [timelineGroupDrag, setTimelineGroupDrag] = React.useState(null);
    const [timelineRange, setTimelineRange] = React.useState(null);
    const [timelineRangeKeys, setTimelineRangeKeys] = React.useState([]);
    const [includeCameraPose, setIncludeCameraPose] = React.useState(false);
    const [viewfinderOn, setViewfinderOn] = React.useState(false);
    const [viewfinderRatio, setViewfinderRatio] = React.useState(VIEWFINDER_DEFAULT_RATIO);
    const [viewfinderScale, setViewfinderScale] = React.useState(VIEWFINDER_DEFAULT_SCALE);
    const [viewfinderViewport, setViewfinderViewport] = React.useState({ width: 0, height: 0 });
    const snapshotPlaybackRef = React.useRef(0);
    const timelineLaneRef = React.useRef(null);
    const timelineOverlayRef = React.useRef(null);
    const timelineContentRef = React.useRef(null);
    const timelinePlaybackRef = React.useRef(null);
    const timelineLoopRef = React.useRef(false);
    const timelineTimeRef = React.useRef(0);
    const timelineScrubRef = React.useRef(null);
    const timelineKeyDragRef = React.useRef(null);
    const timelineGroupDragRef = React.useRef(null);
    const timelineRangeRef = React.useRef(null);
    const workspaceCamerasRef = React.useRef({ free: null, animation: null });
    const fileMenuRef = React.useRef(null);
    const fdmInputRef = React.useRef(null);
    const globalMenuRef = React.useRef(null);

    const containerRef = React.useRef(null);
    const fileInputRef = React.useRef(null);
    const sceneRef = React.useRef(null);
    const cameraRestoredProjectRef = React.useRef(null);
    const referenceDragRef = React.useRef(null);
    // 参考图编辑层是全屏覆盖层：右键/中键拖动与滚轮要显式转发给 scene，否则平移/缩放被吞掉。
    const referenceLayerRef = React.useRef(null);
    const referencePanRef = React.useRef(null);

    /* ---- scene + interaction lifecycle ---- */
    React.useEffect(() => {
      const container = containerRef.current;
      if (!container) return undefined;

      let scene = null;
      let interact = null;
      let unsubscribe = null;
      let backendTimers = [];
      let disposed = false;
      let syncedView = null;

      const reportSceneError = (error) => {
        if (disposed) return;
        const message = messageOf(error) || translate('common.unknown');
        setSceneError(message);
      };

      try {
        scene = createScene({
          container,
          getState: store.get,
          onHoverPart: (partId) => {
            store.actions.setHover({
              partId: typeof partId === 'string' ? partId : null,
              edgeId: null,
              vertexId: null,
            });
          },
          onPick: (pick) => {
            const partId = pick && typeof pick.partId === 'string' ? pick.partId : null;
            const snapshot = store.get() || {};
            if (snapshot.mode === 'bindParent') {
              // 3D 绑定：空白取消；合法候选直接完成绑定
              if (!partId) {
                runAction(store, () => store.actions.cancelBind());
              } else if (Array.isArray(snapshot.bindCandidateIds) && snapshot.bindCandidateIds.includes(partId)) {
                runAction(store, () => store.actions.bindSelectionTo(partId));
              }
              setPanel('parts');
              return;
            }
            runAction(store, () => store.actions.selectPart(partId));
            if (partId) setPanel('parts');
          },
          onTransform2D: (transform) => {
            const snapshot = store.get() || {};
            if (!snapshot.selectedPartId) return;
            runAction(store, () => store.actions.transformPart2D(snapshot.selectedPartId, transform));
          },
          onFoldDelta: (delta) => {
            const step = Math.trunc(Number(delta));
            if (!Number.isFinite(step) || step === 0) return;
            runAction(store, () => store.actions.bumpSelectedFold(step));
          },
          onHingeFold: (partId, step) => {
            if (!partId) return;
            const next = Math.round(Number(step));
            if (!Number.isFinite(next)) return;
            runAction(store, () => store.actions.setFoldStep(partId, next));
          },
          onWorldCenterCommit: (point) => {
            setWorldCenterMode(false);
            if (Array.isArray(point) && point.length === 3) {
              runAction(store, () => store.actions.addWorldOffset([
                -Number(point[0]) || 0,
                -Number(point[1]) || 0,
                -Number(point[2]) || 0,
              ]));
            }
            setStatus(translate('canvas.resetCenterDone'));
          },
          onFacePick: (face) => {
            if (pickingReferenceRef.current) {
              pickingReferenceRef.current = false;
              setPickingReference(false);
              const sceneApi = sceneRef.current;
              if (sceneApi && typeof sceneApi.setReferencePickMode === 'function') sceneApi.setReferencePickMode(false);
              if (face && face.partId) {
                setGizmoReferenceFace({ partId: face.partId, face: face.face });
                if (sceneApi && typeof sceneApi.setGizmoReference === 'function') {
                  sceneApi.setGizmoReference({ partId: face.partId, face: face.face });
                }
                const snapshot2 = store.get() || {};
                const pname = snapshot2.parts && snapshot2.parts[face.partId] && snapshot2.parts[face.partId].name;
                setStatus(translate('freeMove.referenceSet', {
                  name: (pname || face.partId) + ' · ' + alignFaceLabel(face.face),
                }));
              } else {
                setStatus(translate('freeMove.referencePickCancelled'));
              }
              return;
            }
            const handler = alignFacePickRef.current;
            if (handler) handler(face);
          },
          onFreeTransform: (partId, matrix) => {
            if (!partId) return;
            runAction(store, () => store.actions.setPartFreeMatrix(partId, matrix));
          },
          onFreeTransforms: (entries) => {
            if (!Array.isArray(entries) || entries.length === 0) return;
            runAction(store, () => store.actions.setPartsFreeMatrices(entries));
          },
        });
      } catch (error) {
        reportSceneError(error);
      }

      if (scene) {
        sceneRef.current = scene;

        // Initial mount: view first, then state sync (per interface contract).
        try {
          const initial = store.get() || {};
          syncedView = initial.view === '3d' ? '3d' : '2d';
          scene.setView(syncedView);
          scene.sync(initial);
        } catch (error) {
          reportSceneError(error);
        }

        try {
          interact = createInteract2D({ scene, store, getDrawSnap: () => drawSnapRef.current });
        } catch (error) {
          try {
            store.actions.setStatus(messageOf(error));
          } catch {
            /* ignore */
          }
        }

        try {
          unsubscribe = store.subscribe(() => {
            if (disposed) return;
            const next = safeCall(() => store.get(), null) || {};
            setState(next);
            if (typeof store.getHistoryStatus === 'function') {
              setHistoryStatus(store.getHistoryStatus());
            }
            try {
              scene.sync(next);
              const nextView = next.view === '3d' ? '3d' : '2d';
              if (nextView !== syncedView) {
                syncedView = nextView;
                scene.setView(nextView);
              }
            } catch (error) {
              console.warn('[paper-fold] scene sync failed', error);
              // 同步失败时仍请求一帧，避免画面停在旧帧、看起来像视图卡死
              try {
                if (scene && typeof scene.requestRender === 'function') scene.requestRender();
              } catch {
                /* ignore */
              }
            }
            const detected = detectBackend(scene);
            if (detected) {
              setBackend((previous) => (previous === detected ? previous : detected));
            }
          });
        } catch (error) {
          reportSceneError(error);
        }

        const initialBackend = detectBackend(scene);
        if (initialBackend) setBackend(initialBackend);

        // Renderer init is async; poll the optional backend label a couple of
        // times so the status bar can show webgpu/webgl2 once it settles.
        backendTimers = [600, 1800].map((delay) =>
          setTimeout(() => {
            if (disposed) return;
            const detected = detectBackend(scene);
            if (detected) setBackend((previous) => (previous === detected ? previous : detected));
          }, delay),
        );
      }

      return () => {
        disposed = true;
        sceneRef.current = null;
        for (const timer of backendTimers) clearTimeout(timer);
        backendTimers = [];
        if (typeof unsubscribe === 'function') {
          try {
            unsubscribe();
          } catch {
            /* ignore */
          }
        }
        if (interact && typeof interact.destroy === 'function') {
          try {
            interact.destroy();
          } catch {
            /* ignore */
          }
        }
        if (scene && typeof scene.dispose === 'function') {
          try {
            scene.dispose();
          } catch {
            /* ignore */
          }
        }
      };
    }, []);



    /* ---- 项目级 UI 偏好：贴图模式 / A-B 面 / 装配镜头 ---- */
    React.useEffect(() => {
      const id = currentProjectId || 'local';
      setTextureMode(readUiPref(id, 'textureMode') === '1');
      setTextureFace(readUiPref(id, 'face') === 'b' ? 'b' : 'a');
      const savedSections = readUiJson(id, 'sections');
      setCollapsedSections(savedSections && typeof savedSections === 'object' ? savedSections : {});
      setDrawSnap(readUiPref(id, 'drawSnap') !== '0');
      const savedWidth = Number(readUiPref(id, 'rightWidth'));
      setRightPanelWidth(Number.isFinite(savedWidth) && savedWidth >= 220 && savedWidth <= 460 ? savedWidth : 264);
    }, [currentProjectId]);
    React.useEffect(() => {
      writeUiPref(currentProjectId, 'rightWidth', String(Math.round(rightPanelWidth)));
    }, [rightPanelWidth, currentProjectId]);
    React.useEffect(() => {
      if (!currentProjectId) return;
      writeUiPref(currentProjectId, 'leftWidth', String(Math.round(leftPanelWidth)));
    }, [leftPanelWidth, currentProjectId]);
    React.useEffect(() => {
      if (store.actions && typeof store.actions.setUiColors === 'function') {
        store.actions.setUiColors(uiColors);
      }
      writeUiPref(activeProjectIdForPrefs(), 'uiColors', JSON.stringify(uiColors));
    }, [uiColors]);
    React.useEffect(() => {
      writeUiPref(currentProjectId, 'drawSnap', drawSnap ? '1' : '0');
    }, [drawSnap, currentProjectId]);

    React.useEffect(() => {
      writeUiPref(currentProjectId, 'textureMode', textureMode ? '1' : '0');
    }, [textureMode, currentProjectId]);

    React.useEffect(() => {
      writeUiPref(currentProjectId, 'face', textureFace);
    }, [textureFace, currentProjectId]);

    /* ---- snapshot derivation (read-only) ---- */
    // 取景框只是覆盖在画布上的 UI 辅助线，不参与 3D 相机/导出。
    React.useEffect(() => {
      if (!viewfinderOn) return undefined;
      const el = containerRef.current;
      if (!el) return undefined;
      const measure = () => {
        const rect = el.getBoundingClientRect();
        setViewfinderViewport({ width: Math.max(0, rect.width), height: Math.max(0, rect.height) });
      };
      measure();
      let observer = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(el);
      }
      window.addEventListener('resize', measure);
      return () => {
        if (observer) observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [viewfinderOn]);

    const snapshot = state || {};
    const toast = snapshot.toast || '';
    const parts = snapshot.parts && typeof snapshot.parts === 'object' ? snapshot.parts : {};
    const partOrder = Array.isArray(snapshot.partOrder)
      ? snapshot.partOrder.filter((id) => typeof id === 'string')
      : [];
    const vertices = snapshot.vertices && typeof snapshot.vertices === 'object' ? snapshot.vertices : {};
    const lineSegs = snapshot.lineSegs && typeof snapshot.lineSegs === 'object' ? snapshot.lineSegs : {};
    const drawPoints = Array.isArray(snapshot.drawPoints) ? snapshot.drawPoints : [];
    const drawContours = Array.isArray(snapshot.drawContours) ? snapshot.drawContours : [];
    const draftOpenChains = Array.isArray(snapshot.draftOpenChains) ? snapshot.draftOpenChains : [];
    const draftOpenChainCount = draftOpenChains.length;

    const rawStep = Number(snapshot.globalStep);
    const globalStep = Number.isFinite(rawStep)
      ? Math.min(3600, Math.max(360, Math.round(rawStep)))
      : 360;
    const rawFoldStepIncrement = Number(snapshot.foldStepIncrement);
    const foldStepIncrement = Number.isFinite(rawFoldStepIncrement)
      ? Math.min(90, Math.max(1, Math.round(rawFoldStepIncrement)))
      : 1;
    const rawRotationSnapStep = Number(snapshot.rotationSnapStep);
    const rotationSnapStep = ROTATION_SNAP_STEPS.includes(rawRotationSnapStep)
      ? rawRotationSnapStep
      : 0;
    const rotationSnapIndex = Math.max(0, ROTATION_SNAP_STEPS.indexOf(rotationSnapStep));
    const rawThickness = Number(snapshot.globalThickness);
    const globalThickness = Number.isFinite(rawThickness) && rawThickness >= 0.1 ? Math.min(10, rawThickness) : 1;
    const colors = {
      a: (snapshot.colors && snapshot.colors.a) || DEFAULT_COLORS.a,
      b: (snapshot.colors && snapshot.colors.b) || DEFAULT_COLORS.b,
      side: (snapshot.colors && snapshot.colors.side) || DEFAULT_COLORS.side,
    };
    // V2 display state (store normalises these; fallbacks keep the UI robust
    // against older snapshots without the new fields).
    const showGrid = snapshot.showGrid !== false;
    const showGuides = snapshot.showGuides !== false;
    const viewfinderRatioInfo =
      VIEWFINDER_RATIOS.find((item) => item.key === viewfinderRatio) || VIEWFINDER_RATIOS[0];
    const viewfinderScaleValue = Math.min(100, Math.max(30, Number(viewfinderScale) || VIEWFINDER_DEFAULT_SCALE));
    const viewfinderScalePct = Math.round(viewfinderScaleValue * 10) / 10;
    const viewfinderScaleLabel =
      Number.isInteger(viewfinderScalePct) ? viewfinderScalePct + '%' : viewfinderScalePct.toFixed(1) + '%';
    let viewfinderFrameW = 0;
    let viewfinderFrameH = 0;
    if (viewfinderOn && viewfinderViewport.width > 0 && viewfinderViewport.height > 0) {
      const boundsW = Math.max(40, viewfinderViewport.width - 48);
      const boundsH = Math.max(40, viewfinderViewport.height - 48);
      const ratio = viewfinderRatioInfo.value;
      let baseW;
      let baseH;
      if (ratio >= 1) {
        baseW = Math.min(boundsW, boundsH * ratio);
        baseH = baseW / ratio;
      } else {
        baseH = Math.min(boundsH, boundsW / ratio);
        baseW = baseH * ratio;
      }
      const scale = viewfinderScaleValue / 100;
      viewfinderFrameW = Math.max(1, baseW * scale);
      viewfinderFrameH = Math.max(1, baseH * scale);
    }
    const rawCurveSegments = Number(snapshot.svgCurveSegments);
    const svgCurveSegments = Number.isFinite(rawCurveSegments)
      ? Math.min(128, Math.max(8, Math.round(rawCurveSegments)))
      : 32;
    const edgeColor = normalizeHexColor(snapshot.edgeColor, '#FFFFFF');
    const rawEdgeWidth = Number(snapshot.edgeWidth);
    const edgeWidth = Number.isFinite(rawEdgeWidth)
      ? Math.min(8, Math.max(1, Math.round(rawEdgeWidth)))
      : 2;
    const rawEdgeOccluded = Number(snapshot.edgeOccludedOpacity);
    const edgeOccludedOpacity = Number.isFinite(rawEdgeOccluded)
      ? Math.min(1, Math.max(0, rawEdgeOccluded))
      : 0;
    const rawEdgeSmooth = Number(snapshot.edgeSmoothAngle);
    const edgeSmoothAngle = Number.isFinite(rawEdgeSmooth)
      ? Math.min(45, Math.max(0, Math.round(rawEdgeSmooth)))
      : 10;
    const foldLimit = foldStepLimit(globalStep);
    const stepAngle = (360 / globalStep).toFixed(1);
    const maxFoldAngle = ((foldLimit * 360) / globalStep).toFixed(1);

    const thicknessMax = 10; // 厚度范围 0.1–10mm

    // 厚度避让状态（与 core computeMatrices 使用同一个判定函数，保证一致）
    const avoidedParts = Object.create(null);
    for (const id of partOrder) {
      const part = parts[id];
      if (part && isAvoidanceActive(parts, part, globalThickness, globalStep)) avoidedParts[id] = true;
    }
    const avoidedCount = Object.keys(avoidedParts).length;

    const view = snapshot.view === '3d' ? '3d' : '2d';

    React.useEffect(() => {
      if (view !== '3d') return undefined;
      const projectId = currentProjectId || 'local';
      const needsRestore = cameraRestoredProjectRef.current !== projectId;
      let cancelled = false;
      let retryTimer = null;
      let saveTimer = null;
      let scene = null;
      let restoreTries = 0;

      const saveCamera = () => {
        if (!scene || typeof scene.getCameraPose !== 'function') return;
        try {
          const pose = scene.getCameraPose();
          if (pose) writeUiPref(projectId, 'camera', JSON.stringify(pose));
        } catch { /* 忽略 */ }
      };

      const start = () => {
        if (cancelled) return;
        scene = sceneRef.current;
        if (!scene) {
          retryTimer = setTimeout(start, 120);
          return;
        }
        if (needsRestore && cameraRestoredProjectRef.current !== projectId) {
          const pose = readUiJson(projectId, 'camera');
          if (pose) {
            let restored = false;
            try { restored = scene.setCameraPose(pose) === true; } catch { restored = false; }
            if (!restored && restoreTries < 20) {
              restoreTries += 1;
              retryTimer = setTimeout(start, 120);
              return;
            }
          }
          cameraRestoredProjectRef.current = projectId;
        }
        saveCamera();
        saveTimer = setInterval(saveCamera, 600);
        if (typeof window !== 'undefined') window.addEventListener('beforeunload', saveCamera);
      };

      start();
      return () => {
        cancelled = true;
        if (retryTimer) clearTimeout(retryTimer);
        if (saveTimer) clearInterval(saveTimer);
        if (typeof window !== 'undefined') window.removeEventListener('beforeunload', saveCamera);
        saveCamera();
      };
    }, [view, currentProjectId]);

    const workspace =
      snapshot.workspace === 'animation'
        ? 'animation'
        : snapshot.workspace === 'free' || snapshot.workspace === 'assembly'
          ? 'free'
          : 'drawing';
    const isAnimationMode = workspace === 'animation';
    const isFreeMode = workspace === 'free';
    const mode = typeof snapshot.mode === 'string' ? snapshot.mode : 'select';

    /* ---- inspector sections: focus + collapse (per workspace:view) ---- */
    const sectionContext = workspace + ':' + view;
    sectionContextRef.current = sectionContext;
    const sectionCollapsedMap =
      (collapsedSections && collapsedSections[sectionContext]) || DEFAULT_COLLAPSED_SECTIONS;
    const isSectionCollapsed = (id, context = sectionContext) => {
      const map = (collapsedSections && collapsedSections[context]) || DEFAULT_COLLAPSED_SECTIONS;
      if (map[id] !== undefined) return map[id] === true;
      const fallback = DEFAULT_COLLAPSED_SECTIONS[id];
      // 「零件」默认展开；其余（含动态提升的零件卡片）默认收起。
      return fallback === undefined ? id !== 'parts' : fallback === true;
    };
    const setPanel = React.useCallback((key) => {
      const id = PANEL_SECTION_ALIAS[key] || key;
      setPanelState(id);
      const ctxKey = sectionContextRef.current;
      setCollapsedSections((prev) => {
        const map = prev[ctxKey] || DEFAULT_COLLAPSED_SECTIONS;
        if (map[id] !== true) return prev;
        return { ...prev, [ctxKey]: { ...map, [id]: false } };
      });
      pendingSectionFocusRef.current = id;
    }, []);
    const toggleSection = (id, context = sectionContext) => {
      const next = !isSectionCollapsed(id, context);
      setCollapsedSections((prev) => {
        const map = prev[context] || DEFAULT_COLLAPSED_SECTIONS;
        return { ...prev, [context]: { ...map, [id]: next } };
      });
      if (context === sectionContext) setPanelState(id);
    };
    React.useEffect(() => {
      writeUiPref(currentProjectId, 'sections', JSON.stringify(collapsedSections));
    }, [collapsedSections, currentProjectId]);
    React.useEffect(() => {
      const id = pendingSectionFocusRef.current;
      if (!id) return;
      pendingSectionFocusRef.current = null;
      const root = panelBodyRef.current;
      const el = root && typeof root.querySelector === 'function'
        ? root.querySelector('[data-section="' + id + '"]')
        : null;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    }, [panel, workspace, view, collapsedSections]);
    const calibrated = snapshot.calibrated === true && snapshot.unit === 'mm';
    const calibrationPoints = Array.isArray(snapshot.calibrationPoints) ? snapshot.calibrationPoints : [];
    const calibrationMeasured =
      calibrationPoints.length === 2
        ? Math.hypot(
            calibrationPoints[1][0] - calibrationPoints[0][0],
            calibrationPoints[1][1] - calibrationPoints[0][1],
          )
        : 0;
    const snapshots = Array.isArray(snapshot.snapshots) ? snapshot.snapshots : [];
    const timeline =
      snapshot.timeline && Array.isArray(snapshot.timeline.tracks)
        ? snapshot.timeline
        : { duration: 5, tracks: [] };
    const rawTimelineDuration = Number(timeline.duration);
    const freePoseMap = snapshot.freePose && typeof snapshot.freePose === 'object' ? snapshot.freePose : {};
    const hasFreePose = Object.keys(freePoseMap).some((id) => !!parts[id]);
    const timelineDuration = Number.isFinite(rawTimelineDuration)
      ? Math.min(3600, Math.max(0.1, rawTimelineDuration))
      : 5;
    const timelineRoots = partOrder.filter((id) => parts[id] && !parts[id].parentId);
    const timelineTrackMap = new Map(
      (timeline.tracks || [])
        .filter((track) => track && track.type === 'root')
        .map((track) => [track.rootPartId, track]),
    );
    const timelineCameraTrack = (timeline.tracks || []).find((track) => track && track.type === 'camera') || null;
    const timelineHasAnyKeys = (timeline.tracks || []).some((track) =>
      Object.values(track.channels || {}).some((channel) => channel && channel.keys && channel.keys.length > 0),
    );
    const timelineKeyTimes = Array.from(
      new Set(
        (timeline.tracks || []).flatMap((track) =>
          Object.values(track.channels || {}).flatMap((channel) =>
            channel && Array.isArray(channel.keys) ? channel.keys.map((key) => Number(key.time)) : [],
          ),
        ),
      ),
    )
      .filter((time) => Number.isFinite(time))
      .sort((a, b) => a - b);

    React.useEffect(() => {
      if (timelineCollapsed || view !== '3d') return undefined;
      const el = timelineLaneRef.current;
      if (!el) return undefined;
      const measure = () => setTimelineLaneWidth(Math.max(0, el.clientWidth));
      measure();
      let observer = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(el);
      }
      window.addEventListener('resize', measure);
      return () => {
        if (observer) observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [timelineCollapsed, view, workspace]);

    React.useEffect(() => {
      const el = timelineOverlayRef.current;
      if (!el) {
        setTimelineCoverHeight(0);
        return undefined;
      }
      const measure = () => {
        const height = Math.max(0, Math.round(el.getBoundingClientRect().height));
        setTimelineCoverHeight((previous) => (previous === height ? previous : height));
      };
      measure();
      let observer = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(el);
      }
      window.addEventListener('resize', measure);
      return () => {
        if (observer) observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [workspace, timelineCollapsed, timelineHeight]);

    React.useEffect(() => {
      timelineLoopRef.current = timelineLoop;
    }, [timelineLoop]);

    React.useEffect(() => {
      if (timelineTime > timelineDuration) {
        const next = timelineDuration;
        timelineTimeRef.current = next;
        setTimelineTime(next);
      }
    }, [timelineDuration, timelineTime]);

    React.useEffect(() => {
      if (!timelineSelectedKey) return undefined;
      const onKeyDown = (event) => {
        const tag = event.target && event.target.tagName ? event.target.tagName.toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (event.key !== 'Delete' && event.key !== 'Backspace') return;
        event.preventDefault();
        runAction(store, () =>
          store.actions.deleteTimelineKey(
            timelineSelectedKey.trackId,
            timelineSelectedKey.channel,
            timelineSelectedKey.keyId,
          ),
        );
        setTimelineSelectedKey(null);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [timelineSelectedKey]);

    React.useEffect(
      () => () => {
        if (timelinePlaybackRef.current) {
          cancelAnimationFrame(timelinePlaybackRef.current);
          timelinePlaybackRef.current = null;
        }
      },
      [],
    );

    const selectedTimelineKeyData = (() => {
      if (!timelineSelectedKey) return null;
      const track = (timeline.tracks || []).find((item) => item.id === timelineSelectedKey.trackId);
      const channel = track && track.channels ? track.channels[timelineSelectedKey.channel] : null;
      const key = channel && Array.isArray(channel.keys)
        ? channel.keys.find((item) => item.id === timelineSelectedKey.keyId)
        : null;
      return key ? { ...timelineSelectedKey, time: key.time } : null;
    })();
    const selectedTimelineTrack = selectedTimelineKeyData
      ? (timeline.tracks || []).find((item) => item.id === selectedTimelineKeyData.trackId) || null
      : null;
    const selectedTimelineRootId =
      selectedTimelineTrack && selectedTimelineTrack.type === 'root'
        ? selectedTimelineTrack.rootPartId
        : null;
    const selectedTimelineIsCamera = !!(
      selectedTimelineTrack && selectedTimelineTrack.type === 'camera'
    );
    const copyFreePoseActiveKey =
      selectedTimelineKeyData && Math.abs(selectedTimelineKeyData.time - timelineTime) < 1e-3
        ? selectedTimelineKeyData
        : null;
    const copyFreePoseCanOverwrite = !!(
      copyFreePoseActiveKey && selectedTimelineTrack && selectedTimelineTrack.type === 'root'
    );
    const showKeyframeHighlight = !!(
      selectedTimelineKeyData && isAnimationMode && !timelinePlaying
    );

    React.useEffect(() => {
      if (!isAnimationMode || timelinePlaying || !selectedTimelineIsCamera) return undefined;
      const timer = setInterval(() => setCameraRevision((value) => value + 1), 180);
      return () => clearInterval(timer);
    }, [isAnimationMode, timelinePlaying, selectedTimelineIsCamera]);

    // 仅当播放头停在被选中的关键帧时刻时，3D 修改才自动更新该单通道关键帧。
    React.useEffect(() => {
      if (!isAnimationMode || timelinePlaying || !selectedTimelineKeyData) return undefined;
      if (Math.abs(selectedTimelineKeyData.time - timelineTime) > 1e-3) return undefined;
      const close = (a, b) => Math.abs(Number(a) - Number(b)) <= 1e-6;
      const arrayClose = (a, b) =>
        Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => close(v, b[i]));
      const quatClose = (a, b) =>
        arrayClose(a, b) || arrayClose(a, Array.isArray(b) ? b.map((value) => -value) : b);
      const timer = setTimeout(() => {
        const current = store.get();
        const currentTimeline = current.timeline;
        if (!currentTimeline || !Array.isArray(currentTimeline.tracks)) return;
        const track = currentTimeline.tracks.find((item) => item.id === selectedTimelineKeyData.trackId);
        const channelData = track && track.channels ? track.channels[selectedTimelineKeyData.channel] : null;
        const key = channelData && Array.isArray(channelData.keys)
          ? channelData.keys.find((item) => item.id === selectedTimelineKeyData.keyId)
          : null;
        if (!track || !key) return;
        const at = key.time;
        let changed = false;
        if (track.type === 'camera' && selectedTimelineKeyData.channel === 'camera') {
          const camera = captureTimelineCamera();
          const value = key.value || {};
          if (
            camera &&
            (!close(value.theta, camera.theta) ||
              !close(value.phi, camera.phi) ||
              !close(value.radius, camera.radius) ||
              !arrayClose(value.target, camera.target))
          ) {
            changed = true;
            runAction(store, () => store.actions.recordTimelineCameraKey(at, camera));
          }
        } else if (track.type === 'root') {
          const rootId = track.rootPartId;
          const rootPart = current.parts ? current.parts[rootId] : null;
          if (!rootPart) return;
          if (selectedTimelineKeyData.channel === 'pose') {
            const currentPose = {};
            for (const id of collectSubtreeIds(current, rootId)) {
              const part = current.parts[id];
              if (part && part.hingeEdgeId) currentPose[id] = Number(part.foldStep) || 0;
            }
            const ids = new Set([...Object.keys(key.value || {}), ...Object.keys(currentPose)]);
            for (const id of ids) {
              if (!close(key.value?.[id] ?? 0, currentPose[id] ?? 0)) { changed = true; break; }
            }
            if (changed) {
              runAction(store, () => store.actions.recordTimelineChannel(rootId, 'pose', at));
            }
          } else if (selectedTimelineKeyData.channel === 'position') {
            const decomposed = decomposeFreeMatrix(rootPart.freeMatrix);
            if (!arrayClose(key.value, decomposed.position)) {
              changed = true;
              runAction(store, () => store.actions.recordTimelineChannel(rootId, 'position', at));
            }
          } else if (selectedTimelineKeyData.channel === 'rotation') {
            const decomposed = decomposeFreeMatrix(rootPart.freeMatrix);
            if (!quatClose(key.value, decomposed.rotation)) {
              changed = true;
              runAction(store, () => store.actions.recordTimelineChannel(rootId, 'rotation', at));
            }
          }
        }
        if (changed) {
          runAction(store, () =>
            store.actions.setStatus(`已自动更新关键帧 @ ${at.toFixed(2)}s`),
          );
        }
      }, 120);
      return () => clearTimeout(timer);
    }, [
      isAnimationMode,
      timelinePlaying,
      selectedTimelineKeyData,
      timelineTime,
      snapshot.parts,
      snapshot.timeline,
      cameraRevision,
    ]);

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setTimelineHighlightRoot !== 'function') return;
      scene.setTimelineHighlightRoot(showKeyframeHighlight ? selectedTimelineRootId : null);
    }, [showKeyframeHighlight, selectedTimelineRootId, workspace]);
    const rawSnapshotDuration = Number(snapshot.snapshotDuration);
    const snapshotDuration = Number.isFinite(rawSnapshotDuration)
      ? Math.min(60, Math.max(0.1, rawSnapshotDuration))
      : 1;
    const activeSnapshot = snapshots.find((item) => item.id === activeSnapshotId) || null;
    const snapshotPoseDiffers = !!activeSnapshot && !snapshotMatchesCurrentPose(activeSnapshot, parts, partOrder);
    React.useEffect(() => {
      if (!isAnimationMode && viewfinderOn) setViewfinderOn(false);
    }, [isAnimationMode, viewfinderOn]);

    const calibrationPreviewFactor = (() => {
      const value = Number(calibrationDistance);
      const unitFactor = calibrationUnit === 'mm' ? 1 : calibrationUnit === 'cm' ? 10 : calibrationUnit === 'm' ? 1000 : 0;
      if (!(calibrationMeasured > 1e-9) || !Number.isFinite(value) || value <= 0 || !unitFactor) return null;
      return (value * unitFactor) / calibrationMeasured;
    })();
    React.useEffect(() => {
      if (mode !== 'calibrate' || calibrationPoints.length < 2) {
        setCalibrationDistance('');
        setCalibrationError('');
      }
    }, [mode, calibrationPoints.length]);
    const selectedPartId =
      typeof snapshot.selectedPartId === 'string' ? snapshot.selectedPartId : null;
    const selectedPart = selectedPartId ? parts[selectedPartId] || null : null;

    React.useEffect(() => {
      if (!isAnimationMode) return;
      if (!selectedPartId || !parts[selectedPartId]) {
        // 动画里没有选中零件时，轨道也不应有选中态。
        setTimelineActiveTrackId(null);
        setTimelineSelectedKey(null);
        return;
      }
      let rootId = selectedPartId;
      const seen = new Set();
      while (parts[rootId] && parts[rootId].parentId && !seen.has(rootId)) {
        seen.add(rootId);
        rootId = parts[rootId].parentId;
      }
      if (parts[rootId] && !parts[rootId].parentId) {
        const trackId = `root:${rootId}`;
        if (timelineActiveTrackId !== trackId) setTimelineActiveTrackId(trackId);
        setTimelineSelectedKey((previous) =>
          previous && previous.trackId !== trackId ? null : previous,
        );
      }
    }, [isAnimationMode, selectedPartId]);


    const rawPartOpacity = selectedPart ? Number(selectedPart.opacity) : NaN;
    const selectedPartOpacity = Number.isFinite(rawPartOpacity)
      ? Math.min(1, Math.max(0, rawPartOpacity))
      : 1;
    const isolatePartId =
      typeof snapshot.isolatePartId === 'string' ? snapshot.isolatePartId : null;
    const hoverPartId =
      typeof snapshot.hoverPartId === 'string' ? snapshot.hoverPartId : null;
    const editSelection =
      snapshot.editSelection && typeof snapshot.editSelection === 'object' ? snapshot.editSelection : null;
    const selectedGuideVertexIds = Array.isArray(snapshot.selectedGuideVertexIds)
      ? snapshot.selectedGuideVertexIds.filter((id) => vertices[id] && vertices[id].guide === true)
      : [];
    const selectedGuideEdgeIds = Array.isArray(snapshot.selectedGuideEdgeIds)
      ? snapshot.selectedGuideEdgeIds.filter((id) => lineSegs[id] && lineSegs[id].guide === true)
      : [];
    const hasGuideSelection = selectedGuideVertexIds.length > 0 || selectedGuideEdgeIds.length > 0;
    const freeGizmoPartId =
      typeof snapshot.freeGizmoPartId === 'string' ? snapshot.freeGizmoPartId : null;

    // 参考图（PNG）状态：图片 dataURL 仅当前会话持有；刷新后只剩 meta，
    // 因此需要“缺位”提示引导重新导入（store 会保留变换参数）。
    const referenceMetaRaw = snapshot.referenceMeta;
    const referenceMeta =
      referenceMetaRaw &&
      typeof referenceMetaRaw === 'object' &&
      Number(referenceMetaRaw.width) > 0 &&
      Number(referenceMetaRaw.height) > 0
        ? {
            name:
              typeof referenceMetaRaw.name === 'string' && referenceMetaRaw.name
                ? referenceMetaRaw.name
                : (referenceMetaRaw.kind === 'svg' ? 'reference.svg' : 'reference.png'),
            width: Number(referenceMetaRaw.width),
            height: Number(referenceMetaRaw.height),
            kind: referenceMetaRaw.kind === 'svg' ? 'svg' : 'raster',
          }
        : null;
    const referenceImage =
      snapshot.referenceImage && typeof snapshot.referenceImage === 'object'
        ? snapshot.referenceImage
        : null;
    const hasReferenceImage = Boolean(
      referenceImage && typeof referenceImage.dataUrl === 'string' && referenceImage.dataUrl,
    );
    const referenceOnTop = snapshot.referenceOnTop === true;
    const referenceEdit = snapshot.referenceEdit === true;
    const referenceEditActive = view === '2d' && referenceEdit;
    const referenceMissing = view === '2d' && Boolean(referenceMeta) && referenceMeta.kind !== 'svg' && !hasReferenceImage;
    // 兼容旧项目：SVG 导入可能只留下 guide 顶点/线段而没有 referenceMeta。
    const hasReferenceGuides =
      Object.values(snapshot.lineSegs || {}).some((seg) => seg && seg.guide === true) ||
      Object.values(snapshot.vertices || {}).some((vertex) => vertex && vertex.guide === true);
    // 校准弹窗里「仅参考图 / 两者都有」需要存在参考层。
    const hasReferenceLayerForCalibration =
      hasReferenceImage || Boolean(referenceMeta) || hasReferenceGuides;
    const referenceOpacity = (() => {
      const n = Number(snapshot.referenceOpacity);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
    })();
    const referenceScale = (() => {
      const n = Number(snapshot.referenceScale);
      return Number.isFinite(n) ? Math.min(10, Math.max(0.1, n)) : 1;
    })();
    const referenceRotation = (() => {
      const n = Number(snapshot.referenceRotation);
      if (!Number.isFinite(n)) return 0;
      return ((n % 360) + 360) % 360;
    })();
    const referenceTraceEnabled = snapshot.referenceTraceEnabled === true;
    const referenceTraceOpacity = (() => {
      const n = Number(snapshot.referenceTraceOpacity);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
    })();
    const referenceVisible = showGuides;

    // 多选 / 绑定候选 / 孤立集合 / 右栏面板
    const multiSelect = snapshot.multiSelect === true;
    const selectedPartIds = (Array.isArray(snapshot.selectedPartIds)
      ? snapshot.selectedPartIds
      : typeof snapshot.selectedPartId === 'string' && snapshot.selectedPartId
        ? [snapshot.selectedPartId]
        : []
    ).filter((id) => parts[id] && isPartVisibleInTree(parts, id));
    const selectedIdSet = new Set(selectedPartIds);
    const selectedCount = selectedPartIds.length;
    const selectionKey = selectedPartIds.join('|');
    const bindCandidateIds =
      mode === 'bindParent' && Array.isArray(snapshot.bindCandidateIds)
        ? snapshot.bindCandidateIds.filter((id) => parts[id] && isPartVisibleInTree(parts, id))
        : [];
    const bindCandidateSet = new Set(bindCandidateIds);
    const isolatePartIds = Array.isArray(snapshot.isolatePartIds)
      ? snapshot.isolatePartIds.filter((id) => parts[id])
      : isolatePartId
        ? [isolatePartId]
        : [];
    const isolateIdSet = new Set(isolatePartIds);
    const textureState =
      snapshot.texture && typeof snapshot.texture === 'object'
        ? snapshot.texture
        : { mirrorAxisX: null, faces: { a: null, b: null } };
    const textureBounds = textureContentBounds(parts);
    const textureBoundsKey = textureBounds
      ? [textureBounds.minX, textureBounds.maxX, textureBounds.minY, textureBounds.maxY].join(',')
      : '';
    const hasAnyTexture = !!(textureState.faces &&
      ((textureState.faces.a && textureState.faces.a.assetId) ||
        (textureState.faces.b && textureState.faces.b.assetId)));
    const textureAssetKey = [
      textureState.faces && textureState.faces.a ? textureState.faces.a.assetId || '' : '',
      textureState.faces && textureState.faces.b ? textureState.faces.b.assetId || '' : '',
    ].join('|');
    const textureFrameBounds = textureFrame || textureBounds;
    const textureFrameKey = textureFrameBounds
      ? [textureFrameBounds.minX, textureFrameBounds.maxX, textureFrameBounds.minY, textureFrameBounds.maxY].join(',')
      : '';

    // 贴图坐标框只在贴图资产变化时建立；编辑零件轮廓时保持原坐标框，
    // 避免内容包围盒变化导致所有 UV 重采样后出现视觉错位。
    // 例外：内容扩展到框外（例如后画的零件）时必须扩展框，否则该零件 UV>1
    // 会被夹取成边缘像素（看起来像没有贴图，只有刷新重建坐标框才恢复）。
    React.useEffect(() => {
      if (!hasAnyTexture || !textureBounds || !textureAssetKey) {
        textureFrameAssetKeyRef.current = '';
        setTextureFrame(null);
        return;
      }
      if (textureFrameAssetKeyRef.current !== textureAssetKey) {
        textureFrameAssetKeyRef.current = textureAssetKey;
        setTextureFrame(textureBounds);
        return;
      }
      if (!textureFrame) return;
      const grow =
        textureBounds.minX < textureFrame.minX - 1e-6 ||
        textureBounds.maxX > textureFrame.maxX + 1e-6 ||
        textureBounds.minY < textureFrame.minY - 1e-6 ||
        textureBounds.maxY > textureFrame.maxY + 1e-6;
      if (!grow) return;
      setTextureFrame({
        minX: Math.min(textureFrame.minX, textureBounds.minX),
        maxX: Math.max(textureFrame.maxX, textureBounds.maxX),
        minY: Math.min(textureFrame.minY, textureBounds.minY),
        maxY: Math.max(textureFrame.maxY, textureBounds.maxY),
      });
    }, [hasAnyTexture, textureBoundsKey, textureAssetKey, textureFrame]);

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setTextureDisplay !== 'function') return undefined;
      // 拖动贴图/图钉时先隐藏零件内合成贴图，避免异步重建造成滞后；
      // 完整贴图预览仍由 DOM 覆盖层实时跟随。松手后再恢复。
      if (textureTransformBusy) {
        scene.setTextureDisplay({ enabled: false });
        return undefined;
      }
      const enabled = view === '2d' || textureMode;
      if (!enabled || !textureFrameBounds) {
        scene.setTextureDisplay({ enabled: false });
        return undefined;
      }
      let cancelled = false;
      const faces = textureState.faces || {};
      const buildOne = (key) => {
        const face = faces[key];
        if (!face || !face.assetId) return Promise.resolve(null);
        return buildFaceCompositeUrl({
          face,
          faceKey: key,
          bounds: textureFrameBounds,
          colors,
          maxEdge: 2048,
        }).catch((err) => {
          console.error('[paper-fold] 贴图合成失败', err);
          return null;
        });
      };
      Promise.all([buildOne('a'), buildOne('b')]).then(([a, b]) => {
        if (cancelled) {
          if (a) a.revoke();
          if (b) b.revoke();
          return;
        }
        const old = textureCompositeUrlsRef.current;
        textureCompositeUrlsRef.current = { a, b };
        scene.setTextureDisplay({
          enabled: true,
          aUrl: a ? a.url : null,
          bUrl: b ? b.url : null,
          bounds: textureFrameBounds,
        });
        if (old && old.a) old.a.revoke();
        if (old && old.b) old.b.revoke();
      });
      return () => {
        cancelled = true;
      };
    }, [view, textureMode, textureFrameKey, textureState, colors.a, colors.b, backend, textureTransformBusy]);


    const selectionIsIsolated =
      selectedCount > 0 &&
      selectedCount === isolatePartIds.length &&
      selectedPartIds.every((id) => isolateIdSet.has(id));
    // 参考图面板只存在 2D；3D 下自动回到零件面板
    const alignAvailable = view === '3d' && (workspace === 'free' || workspace === 'animation');
    const snapshotsAvailable = view === '3d' && (workspace === 'free' || workspace === 'animation');
    // 右栏区块的可见性由 workspace/view/mode 决定（见 render 段），不再有单一
    // activePanel；这里只保留「聚焦区块」与对齐开关两个派生值。
    const focusedSection = panel;
    const faceAlignActive = alignActive && alignAvailable && !rightPanelCollapsed;
    // 贴图在画布上的拖动/图钉编辑：材质区块聚焦且展开时生效（等价于旧的材质页签）。
    const textureEditingActive =
      view === '2d' && !rightPanelCollapsed && focusedSection === 'material' && !isSectionCollapsed('material');

    // 贴图位置/缩放编辑时，额外显示未裁剪的完整贴图，便于找对齐点。
    const textureFaceKey = textureFace === 'b' ? 'b' : 'a';
    const textureFaceAssetId = textureState.faces && textureState.faces[textureFaceKey]
      ? textureState.faces[textureFaceKey].assetId || null
      : null;
    React.useEffect(() => {
      const face = textureFaceKey;
      const assetId = textureFaceAssetId;
      if (view !== '2d' || !textureEditingActive || !assetId) {
        setTextureFullPreviewUrl(null);
        return undefined;
      }
      let cancelled = false;
      let record = null;
      textureAssetObjectUrl(assetId, 'master').then((result) => {
        if (cancelled) {
          if (result) result.revoke();
          return;
        }
        record = result;
        setTextureFullPreviewUrl(result ? result.url : null);
      }).catch(() => {
        if (!cancelled) setTextureFullPreviewUrl(null);
      });
      return () => {
        cancelled = true;
        if (record) record.revoke();
        setTextureFullPreviewUrl(null);
      };
    }, [view, textureEditingActive, textureFaceKey, textureFaceAssetId]);

    React.useEffect(() => {
      if (!textureEditingActive) return undefined;
      let raf = 0;
      let lastKey = null;
      const tick = () => {
        const scene = sceneRef.current;
        let key = 'none';
        if (scene) {
          let origin = null;
          let unit = null;
          try {
            origin = scene.project2D ? scene.project2D([0, 0]) : null;
            unit = scene.project2D ? scene.project2D([1, 0]) : null;
          } catch { origin = null; unit = null; }
          const el = containerRef.current;
          key = JSON.stringify({
            origin,
            unit,
            w: el ? el.clientWidth : 0,
            h: el ? el.clientHeight : 0,
            ppw: typeof scene.pixelsPerUnit === 'number' ? scene.pixelsPerUnit : null,
          });
        }
        if (key !== lastKey) {
          lastKey = key;
          setTextureOverlayTick((value) => (value + 1) % 1000000);
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }, [textureEditingActive]);

    // 进入不存在的上下文时退出对齐模式（区块可见性由渲染层决定，不再抢焦点）。
    React.useEffect(() => {
      if (!alignAvailable && alignActive) setAlignActive(false);
    }, [alignAvailable, alignActive]);

    React.useEffect(() => {
      alignFirstFaceRef.current = alignFirstFace;
    }, [alignFirstFace]);

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setAlignMode !== 'function') return undefined;
      scene.setAlignMode(faceAlignActive);
      if (!faceAlignActive) {
        const hadFace = !!alignFirstFaceRef.current;
        alignFirstFaceRef.current = null;
        setAlignFirstFace((prev) => (prev ? null : prev));
        setAlignSecondFace((prev) => (prev ? null : prev));
        if (typeof scene.setAlignFaces === 'function') scene.setAlignFaces(null, null);
        if (hadFace) setStatus(translate('status.ready'));
      }
      return () => {
        if (sceneRef.current === scene && typeof scene.setAlignMode === 'function') {
          scene.setAlignMode(false);
        }
      };
    }, [faceAlignActive, backend]);

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setAlignFaces !== 'function') return;
      scene.setAlignFaces(alignFirstFace, alignSecondFace);
    }, [alignFirstFace, alignSecondFace, backend]);

    React.useEffect(() => {
      if (!worldCenterMode) return;
      if (view !== '3d' || faceAlignActive) {
        const scene = sceneRef.current;
        if (scene && typeof scene.setWorldCenterMode === 'function') scene.setWorldCenterMode(false);
        setWorldCenterMode(false);
      }
    }, [worldCenterMode, view, workspace, faceAlignActive, backend]);

    React.useEffect(() => {
      setDeleteConfirmOpen(false);
    }, [selectionKey, focusedSection]);

    React.useEffect(() => {
      if (!projectsModalOpen) return undefined;
      const onKeyDown = (event) => {
        if (event.key === 'Escape') setProjectsModalOpen(false);
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [projectsModalOpen]);

    React.useEffect(() => {
      if (!fileMenuOpen) return undefined;
      let cancelled = false;
      try {
        setCurrentProjectId(globalThis.sessionStorage?.getItem(PROJECT_ID_KEY) || null);
      } catch {
        setCurrentProjectId(null);
      }
      listStorageProjects()
        .then((items) => {
          if (!cancelled) setStorageProjects(Array.isArray(items) ? items : []);
        })
        .catch(() => {
          if (!cancelled) setStorageProjects([]);
        });
      const onPointerDown = (event) => {
        if (fileMenuRef.current && !fileMenuRef.current.contains(event.target)) {
          setFileMenuOpen(false);
        }
      };
      const onKeyDown = (event) => {
        if (event.key === 'Escape') setFileMenuOpen(false);
      };
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        cancelled = true;
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [fileMenuOpen]);

    React.useEffect(() => {
      if (!aboutOpen) return;
      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setAboutOpen(false);
        }
      };
      document.addEventListener('keydown', onKeyDown);
      return () => document.removeEventListener('keydown', onKeyDown);
    }, [aboutOpen]);

    React.useEffect(() => {
      if (!globalMenuOpen) return undefined;
      const onPointerDown = (event) => {
        if (globalMenuRef.current && !globalMenuRef.current.contains(event.target)) {
          setGlobalMenuOpen(false);
        }
      };
      const onKeyDown = (event) => {
        if (event.key === 'Escape') setGlobalMenuOpen(false);
      };
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [globalMenuOpen]);

    React.useEffect(() => {
      if (activeSnapshotId && !snapshots.some((item) => item.id === activeSnapshotId)) {
        setActiveSnapshotId(null);
      }
    }, [activeSnapshotId, snapshots]);

    // 3D 中多选整组手柄：只有所有选中对象都是各自装配组根零件时才显示；
    // 根+子/纯子不显示手柄，但对齐仍可把相关根组临时视为一个组合。
    const selectedAllRootsForGizmo =
      view === '3d' &&
      selectedCount > 0 &&
      selectedPartIds.every((id) => !!parts[id] && !parts[id].parentId);
    React.useEffect(() => {
      if (snapshotAnimating || timelinePlaying) return;
      if (selectedAllRootsForGizmo && selectedPartId) {
        if (freeGizmoPartId !== selectedPartId) {
          runAction(store, () => store.actions.setFreeGizmo(selectedPartId, selectedCount));
        }
      } else if (freeGizmoPartId) {
        runAction(store, () => store.actions.setFreeGizmo(null));
      }
    }, [view, selectedCount, selectionKey, selectedPartId, selectedAllRootsForGizmo, freeGizmoPartId, snapshotAnimating, timelinePlaying]);

    /* ---- 绑定成功提示（覆盖画布/列表两种入口） ----
     * 注意：不要在状态文本变化时 clearTimeout。绑定完成后 store 会紧接着写一条
     * 状态（如自动关闭自由移动手柄），cleanup 若把隐藏定时器清掉，提示就永远留在屏幕上。 */
    React.useEffect(() => {
      const text = typeof snapshot.status === 'string' ? snapshot.status : '';
      if (!text.includes('子零件绑定到父零件')) return undefined;
      setBindToast(text);
      if (bindToastTimerRef.current) clearTimeout(bindToastTimerRef.current);
      bindToastTimerRef.current = setTimeout(() => {
        bindToastTimerRef.current = null;
        setBindToast('');
      }, 3200);
      return undefined;
    }, [snapshot.status]);
    React.useEffect(
      () => () => {
        if (bindToastTimerRef.current) clearTimeout(bindToastTimerRef.current);
      },
      [],
    );

    /* ---- 参考图编辑：Esc 退出（校准时让 Esc 先取消校准） ---- */
    React.useEffect(() => {
      if (!referenceEditActive || mode === 'calibrate') return undefined;
      const onKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        referenceDragRef.current = null;
        referencePanRef.current = null;
        runAction(store, () => store.actions.setReferenceEdit(false));
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [referenceEditActive, mode]);

    // 生成零件的编辑只允许选中且可见的零件；取消选择/隐藏后退出编辑。
    React.useEffect(() => {
      if (mode !== 'edit') return;
      if (!editSelection || editSelection.kind !== 'vertex') return;
      const part = editSelection.partId && parts[editSelection.partId]
        ? parts[editSelection.partId]
        : (selectedPartId ? parts[selectedPartId] : null);
      if (!part || !isPartVisibleInTree(parts, part.id) || selectedPartId !== part.id) {
        runAction(store, () => store.actions.setMode('select'));
      }
    }, [mode, editSelection, parts, selectedPartId]);

    const partCount = partOrder.length;
    const isEmpty = partCount === 0;
    // 导入了参考图 / SVG 参考线后，画布已经有内容可看，不再显示「导入 SVG…」空提示。
    const canvasEmptyHint = isEmpty && !referenceMeta && !hasReferenceGuides;
    const isDrawing = mode === 'draw';
    const drawToolActive = mode === 'draw' || mode === 'selectPoints' || mode === 'erase' || mode === 'edit';
    const activeDrawSubTool = mode === 'edit' ? 'partEdit' : mode === 'erase' ? 'erase' : mode === 'selectPoints' ? 'pick' : 'free';
    const verticalCount = Object.keys(vertices).length;
    const segmentCount = Object.keys(lineSegs).length;
    const statusText =
      typeof snapshot.status === 'string' && snapshot.status
        ? snapshot.status
        : translate('status.ready');

    const indexById = Object.create(null);
    partOrder.forEach((id, index) => {
      indexById[id] = index;
    });
    const nameOf = (id) => {
      if (!id) return '';
      const index = indexById[id];
      return typeof index === 'number' ? 'P' + (index + 1) : String(id);
    };

    const toggleTreeCollapse = (id) => {
      setCollapsedTreeIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    };

    /* ---- tree structure ---- */
    const fallbackChildren = Object.create(null);
    partOrder.forEach((id) => {
      const part = parts[id];
      const parentId = part && typeof part.parentId === 'string' ? part.parentId : null;
      if (!parentId || !parts[parentId]) return;
      if (!fallbackChildren[parentId]) fallbackChildren[parentId] = [];
      fallbackChildren[parentId].push(id);
    });

    const childrenOf = (id) => {
      const part = parts[id];
      if (part && Array.isArray(part.childrenIds)) {
        const explicit = part.childrenIds.filter((childId) => parts[childId]);
        if (explicit.length > 0) return explicit;
      }
      return fallbackChildren[id] || [];
    };

    const treeRows = [];
    const visited = new Set();
    const walkTree = (id, depth) => {
      if (!parts[id] || visited.has(id) || depth > MAX_TREE_DEPTH) return;
      visited.add(id);
      const hasChildren = childrenOf(id).length > 0;
      const collapsed = hasChildren && collapsedTreeIds.has(id);
      treeRows.push({ id, depth, hasChildren, collapsed });
      if (collapsed) {
        // 收起时把整棵子树标记为 visited，避免后面“环兜底”循环把它当根重新显示。
        const hideSubtree = (childId) => {
          if (!parts[childId] || visited.has(childId)) return;
          visited.add(childId);
          childrenOf(childId).forEach(hideSubtree);
        };
        childrenOf(id).forEach(hideSubtree);
        return;
      }
      childrenOf(id).forEach((childId) => walkTree(childId, depth + 1));
    };
    partOrder.forEach((id) => {
      const part = parts[id];
      if (!part) return;
      const parentId = typeof part.parentId === 'string' ? part.parentId : null;
      if (!parentId || !parts[parentId]) walkTree(id, 0);
    });
    partOrder.forEach((id) => {
      if (!visited.has(id)) walkTree(id, 0);
    });

    /* ---- hinge list（按零件父子关系分层） ---- */
    const hingeRows = [];
    const hingeVisited = new Set();
    const walkHinges = (id, depth) => {
      if (!parts[id] || hingeVisited.has(id) || depth > MAX_TREE_DEPTH) return;
      hingeVisited.add(id);
      const part = parts[id] || {};
      const parentId = typeof part.parentId === 'string' && parts[part.parentId] ? part.parentId : null;
      const edgeId = typeof part.hingeEdgeId === 'string' && part.hingeEdgeId ? part.hingeEdgeId : null;
      if (edgeId) {
        hingeRows.push({
          id: edgeId,
          edgeId,
          parentId,
          childId: id,
          depth,
          visible: isPartVisibleInTree(parts, id),
          selected: selectedIdSet.has(id) && (!parentId || selectedIdSet.has(parentId)),
        });
      }
      childrenOf(id).forEach((childId) => walkHinges(childId, depth + 1));
    };
    partOrder.forEach((id) => {
      const part = parts[id];
      const parentId = part && typeof part.parentId === 'string' ? part.parentId : null;
      if (!parentId || !parts[parentId]) walkHinges(id, 0);
    });
    partOrder.forEach((id) => {
      if (!hingeVisited.has(id)) walkHinges(id, 0);
    });

    const handleSelectHinge = (parentId, childId) => {
      const ids = [parentId, childId]
        .filter((id) => typeof id === 'string' && parts[id] && isPartVisibleInTree(parts, id));
      if (ids.length === 0) return;
      runAction(store, () => store.actions.selectParts(ids, childId));
      setPanel('parts');
    };

    /* ---- actions ---- */
    const setMode = (nextMode) => runAction(store, () => store.actions.setMode(nextMode));
    const setView = (nextView) => runAction(store, () => store.actions.setView(nextView));
    const setStatus = (text) => runAction(store, () => store.actions.setStatus(text));

    React.useEffect(() => {
      let raw = null;
      try { raw = sessionStorage.getItem('paper-fold-fdm-import'); } catch { raw = null; }
      if (!raw) return;
      try { sessionStorage.removeItem('paper-fold-fdm-import'); } catch { /* ignore */ }
      try {
        const info = JSON.parse(raw);
        const text = translate('fdm.importDone', {
          name: String(info && info.name ? info.name : ''),
          count: String(info && Number.isFinite(info.count) ? info.count : 0),
        });
        setStatus(text);
        runAction(store, () => store.actions.setToast(text));
      } catch { /* ignore */ }
    }, []);
    // 「另存为新项目」会刷新页面切到副本：用 sessionStorage 把新名字带过来提示一次。
    React.useEffect(() => {
      let name = null;
      try { name = sessionStorage.getItem('paper-fold-project-saveas'); } catch { name = null; }
      if (!name) return;
      try { sessionStorage.removeItem('paper-fold-project-saveas'); } catch { /* ignore */ }
      const text = translate('file.saveAsDone', { name });
      setStatus(text);
      runAction(store, () => store.actions.setToast(text));
    }, []);
    const selectPart = (partId) => runAction(store, () => store.actions.selectPart(partId));

    /** 时间轴轨道聚焦：根轨道选根零件，镜头轨道清空零件选择。 */
    const focusTimelineTrack = (trackId) => {
      if (typeof trackId !== 'string') return;
      if (trackId === 'camera') {
        runAction(store, () => store.actions.selectPartExclusive(null));
        return;
      }
      if (trackId.startsWith('root:')) {
        const rootId = trackId.slice(5);
        if (parts[rootId]) {
          runAction(store, () => store.actions.selectPartExclusive(rootId));
        }
      }
    };

    /** 激活轨道并同步零件树/3D 选中，避免时间轴选中与画布对不上。 */
    const activateTimelineTrack = (trackId) => {
      setTimelineActiveTrackId(trackId);
      focusTimelineTrack(trackId);
    };

    /**
     * Switching to the 3D view leaves drawing/hinge/binding tools behind: those
     * are 2D-canvas picking tools and would otherwise keep swallowing clicks in
     * the orbit view. Switching back to the drawing view keeps the current tool.
     */
    const switchView = (nextView) => {
      if (nextView === '3d' && (selectedGuideVertexIds.length > 0 || selectedGuideEdgeIds.length > 0)) {
        runAction(store, () => store.actions.clearGuideSelection());
      }
      if (
        nextView === '3d' &&
        (mode === 'draw' || mode === 'edit' || mode === 'selectPoints' || mode === 'assignHinge' || mode === 'bindParent')
      ) {
        setMode('select');
      }
      // 参考图编辑/参考图面板只存在 2D：进入 3D 自动关闭并切回零件面板。
      if (nextView !== '3d' && timelinePlaying) {
        stopTimelinePlayback(true);
      }
      if (nextView !== '3d' && snapshotAnimating) {
        const scene = sceneRef.current;
        if (scene && typeof scene.cancelSnapshotAnimation === 'function') {
          try { scene.cancelSnapshotAnimation(); } catch { /* 忽略 */ }
        }
        snapshotPlaybackRef.current += 1;
        setSnapshotAnimating(false);
        setSnapshotSequencePlaying(false);
      }
      if (nextView === '3d' && mode === 'calibrate') {
        runAction(store, () => store.actions.cancelCalibration());
      }
      if (nextView === '3d' && referenceEdit) {
        referenceDragRef.current = null;
        referencePanRef.current = null;
        runAction(store, () => store.actions.setReferenceEdit(false));
      }
      if (nextView === '3d' && panel === 'reference') setPanel('parts');
      setView(nextView);
      // 兜底：不依赖 store 订阅链，按钮点击时直接驱动一次场景视图切换，
      // 避免任何一次 sync 异常导致“标签切了但画布没切”的情况。
      const scene = sceneRef.current;
      if (scene && typeof scene.setView === 'function') {
        try {
          scene.setView(nextView);
        } catch (error) {
          console.warn('[paper-fold] scene.setView failed', error);
        }
      }
    };

    /** 三工作模式：图纸 / 自由 / 动画；姿态与镜头互相独立。 */
    const switchWorkspace = (nextWorkspace) => {
      if (!['drawing', 'free', 'animation'].includes(nextWorkspace)) return;
      if (nextWorkspace === workspace) return;
      const scene = sceneRef.current;
      if (view === '3d' && scene && typeof scene.getCameraPose === 'function') {
        try {
          workspaceCamerasRef.current[workspace] = scene.getCameraPose();
        } catch { /* 忽略 */ }
      }
      if (workspace === 'animation' && timelinePlaying) stopTimelinePlayback(true);
      if (nextWorkspace !== 'drawing' && (selectedGuideVertexIds.length > 0 || selectedGuideEdgeIds.length > 0)) {
        runAction(store, () => store.actions.clearGuideSelection());
      }
      if (nextWorkspace !== 'drawing' && (mode === 'draw' || mode === 'edit' || mode === 'selectPoints' || mode === 'assignHinge' || mode === 'bindParent')) {
        setMode('select');
      }
      setTimelineSelectedKey(null);
      if (nextWorkspace !== 'drawing' && referenceEdit) {
        referenceDragRef.current = null;
        referencePanRef.current = null;
        runAction(store, () => store.actions.setReferenceEdit(false));
      }
      if (nextWorkspace === 'drawing' && mode === 'calibrate') {
        runAction(store, () => store.actions.cancelCalibration());
      }
      if (nextWorkspace !== 'drawing' && panel === 'reference') setPanel('parts');
      runAction(store, () => store.actions.setWorkspace(nextWorkspace));
      const afterSwitch = () => {
        const activeScene = sceneRef.current;
        if (!activeScene) return;
        try {
          activeScene.setView(nextWorkspace === 'drawing' ? '2d' : '3d');
        } catch { /* 忽略 */ }
        if (nextWorkspace === 'drawing') return;
        const saved = workspaceCamerasRef.current[nextWorkspace];
        if (saved && typeof activeScene.setCameraPose === 'function') {
          activeScene.setCameraPose(saved);
        } else if (typeof activeScene.resetViewDirection === 'function') {
          activeScene.resetViewDirection();
        }
        if (nextWorkspace === 'animation') {
          const time = timelineTimeRef.current;
          if (typeof activeScene.showTimelineFrame === 'function') {
            try { activeScene.showTimelineFrame(timeline, time); } catch { /* 忽略 */ }
          }
          runAction(store, () => store.actions.applyTimelineTime(time));
        }
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(afterSwitch);
      else setTimeout(afterSwitch, 0);
    };

    const handleFinishContour = () => runAction(store, () => store.actions.finishContour());
    // 统一生成：手绘与参考选取都走同一份草稿推断（C5）。
    const handleCommitParts = () => runAction(store, () => store.actions.commitDrawParts());

    const handleHingeTool = () => {
      if (!selectedPartId) {
        setStatus(translate('props.selectFirst'));
        return;
      }
      setStatus(translate('props.hingeHint'));
      setMode('assignHinge');
    };

    const handleClearHinge = () => {
      if (!selectedPartId) return;
      runAction(store, () => store.actions.clearHinge(selectedPartId));
    };

    const handleBindTool = () => {
      if (selectedCount === 0) {
        setStatus(translate('props.selectFirst'));
        return;
      }
      runAction(store, () => store.actions.setMode('bindParent'));
      const candidates = (store.get() || {}).bindCandidateIds;
      if (!Array.isArray(candidates) || candidates.length === 0) {
        runAction(store, () => store.actions.setMode('select'));
        setStatus(translate('bind.noCandidate'));
        return;
      }
      setStatus(translate('bind.pickParentHint'));
    };

    const handleIsolate = () => {
      if (selectionIsIsolated) {
        runAction(store, () => store.actions.setIsolate(null));
        setStatus(translate('status.isolateOff'));
        return;
      }
      if (selectedCount === 0) {
        setStatus(translate('props.selectFirst'));
        return;
      }
      runAction(store, () => store.actions.setIsolate(selectedPartIds));
      setStatus(
        translate('status.isolateSelection', { count: String(selectedCount) }),
      );
    };

    const handleResetFreeRotation = () => {
      if (!selectedPartId) return;
      runAction(store, () => store.actions.resetFreeRotation(selectedPartId));
    };

    const handleResetFreeZ = () => {
      if (!selectedPartId) return;
      runAction(store, () => store.actions.resetFreeZ(selectedPartId));
    };

    const handleRequestDeleteSelected = () => {
      if (selectedCount === 0) {
        setStatus(translate('props.selectFirst'));
        return;
      }
      setDeleteConfirmOpen(true);
    };

    const handleCancelDeleteSelected = () => {
      setDeleteConfirmOpen(false);
    };

    const handleConfirmDeleteSelected = () => {
      setDeleteConfirmOpen(false);
      runAction(store, () => store.actions.deleteSelectedParts());
    };

    /* ---- 零件右键菜单：画布与左栏共用 ---- */
    const closePartMenu = () => setPartMenu((prev) => (prev ? null : prev));
    const openPartMenuAt = (event, partId) => {
      if (!partId || !parts[partId] || isAnimationMode) return false;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      const width = 208;
      const height = 96;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const x = Math.max(8, Math.min(event.clientX, vw - width - 8));
      const y = Math.max(8, Math.min(event.clientY, vh - height - 8));
      setPartMenu({ x, y, partId });
      return true;
    };
    const handleCanvasContextMenu = (event) => {
      const scene = sceneRef.current;
      const snapshot = store.get() || {};
      // 绘图/编辑/选点等工具下右键另有含义（删点、取消），不抢这些手势。
      if (snapshot.mode && snapshot.mode !== 'select') return;
      if (!scene || typeof scene.pick !== 'function') return;
      // 只认画布本身：右键浮层按钮/提示时不要弹出零件菜单。
      if (scene.canvas && event.target && event.target !== scene.canvas) return;
      const hit = scene.pick(event);
      const partId = hit && typeof hit.partId === 'string' ? hit.partId : null;
      if (!partId) return;
      openPartMenuAt(event, partId);
    };
    const handleTreeRowContextMenu = (event, partId) => {
      if (!parts[partId] || !isPartVisibleInTree(parts, partId)) return;
      openPartMenuAt(event, partId);
    };
    const handlePartMenuDelete = () => {
      const partId = partMenu ? partMenu.partId : null;
      setPartMenu(null);
      if (!partId || !parts[partId]) return;
      runAction(store, () => store.actions.selectPart(partId));
      runAction(store, () => store.actions.deleteSelectedParts());
    };
    React.useEffect(() => {
      if (!partMenu) return undefined;
      const onPointerDown = (event) => {
        if (partMenuRef.current && partMenuRef.current.contains(event.target)) return;
        setPartMenu(null);
      };
      const onKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        setPartMenu(null);
      };
      const onScroll = () => setPartMenu(null);
      window.addEventListener('pointerdown', onPointerDown, true);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
      return () => {
        window.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onScroll);
      };
    }, [partMenu]);

    /** 打散：零件删除、多边形转回草图，并进入画草图流程（新零件需重新绑定）。 */
    const handleExplodeSelected = () => {
      const ids = selectedPartIds.slice();
      if (ids.length === 0) return;
      const result = runAction(store, () => store.actions.explodeParts(ids));
      if (!result || result.ok === false) return;
      if (view !== '2d') {
        runAction(store, () => store.actions.setView('2d'));
        const scene = sceneRef.current;
        if (scene && typeof scene.setView === 'function') scene.setView('2d');
      }
      setMode('draw');
      setPanel('draw');
      setStatus(translate('props.exploded', { count: String(result.exploded || 0) }));
    };

    React.useEffect(() => {
      if (!toast) return undefined;
      const timer = setTimeout(() => {
        runAction(store, () => store.actions.setToast(null));
      }, 2800);
      return () => clearTimeout(timer);
    }, [toast]);

    // 记录上一次的草图子模式（自由/拾取/擦除），零件编辑退出后恢复。
    React.useEffect(() => {
      if (mode === 'draw' || mode === 'selectPoints' || mode === 'erase') setSketchMode(mode);
    }, [mode]);

    // 绘图上下文跟随选中数量：1 个零件=零件编辑；多选=绘图不可用；取消选中回到草图。
    React.useEffect(() => {
      if (selectedPartIds.length > 1 && (mode === 'draw' || mode === 'selectPoints' || mode === 'edit')) {
        runAction(store, () => store.actions.setMode('select'));
        setStatus(translate('draw.multiDisabled'));
        return;
      }
      if (selectedPartIds.length === 1 && (mode === 'draw' || mode === 'selectPoints')) {
        runAction(store, () => store.actions.setMode('edit'));
        return;
      }
      if (mode === 'edit' && selectedPartIds.length !== 1) {
        runAction(store, () => store.actions.setMode(sketchMode));
      }
    }, [mode, selectedPartIds.length, sketchMode]);

    const handleUndo = () => {
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineSelectedKey(null);
      const result = runAction(store, () => store.actions.undo());
      if (!result || !result.ok) setStatus(translate('history.empty'));
    };

    const handleRedo = () => {
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineSelectedKey(null);
      const result = runAction(store, () => store.actions.redo());
      if (!result || !result.ok) setStatus(translate('history.empty'));
    };

    const handleResetPose = () => {
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineSelectedKey(null);
      runAction(store, () => store.actions.reset());
      setStatus(translate('status.resetDone'));
    };

    const handleInvertHinges = (partIds = null) => {
      const result = runAction(store, () => store.actions.invertHinges(partIds));
      setStatus(translate('status.invertHingesDone') + (result && result.count ? ' · ' + result.count : ''));
    };

    const handleRequestInvertHinges = () => {
      const scope = new Set();
      for (const id of selectedPartIds) {
        for (const childId of groupPartIds(parts, id)) scope.add(childId);
      }
      if (scope.size > 0) {
        handleInvertHinges([...scope]);
      } else {
        setInvertConfirmOpen(true);
      }
    };

    const handleConfirmInvertAll = () => {
      setInvertConfirmOpen(false);
      handleInvertHinges(null);
    };

    React.useEffect(() => {
      const onKeyDown = (event) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        const target = event.target;
        const tag = target && target.tagName ? String(target.tagName).toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) {
          return;
        }
        const key = String(event.key || '').toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) handleRedo();
          else handleUndo();
        } else if (key === 'y') {
          event.preventDefault();
          handleRedo();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [timelinePlaying]);

    const handleCopyGuideSelectionSvg = async () => {
      const text = buildSelectedGuideSvg(snapshot, selectedGuideVertexIds, selectedGuideEdgeIds, snapshot.guideSelectionStatus || null);
      if (!text) {
        setStatus(translate('status.copySvgFailed'));
        return;
      }
      const ok = await writeClipboardText(text);
      setStatus(ok ? translate('status.copiedSvg') : translate('status.copySvgFailed'));
    };

    const handleSave = () => {
      runAction(store, () => store.actions.saveNow());
      setStatus(translate('status.saved'));
    };

    const handleClear = () => {
      runAction(store, () => store.actions.clearAll());
      setStatus(translate('status.clearDone'));
    };

    const describeFdmError = (error) => {
      const code = error && error.code ? error.code : 'generic';
      const hashes = error && error.details && Array.isArray(error.details.hashes) ? error.details.hashes : [];
      const detail = hashes.length > 0 ? hashes.map((hash) => String(hash).slice(0, 8)).join(', ') : '';
      const key = 'fdm.error.' + code;
      const text = translate(key, { detail });
      return text === key ? translate('fdm.error.generic') : text;
    };

    const handleExportFdm = async () => {
      if (fdmBusy) return;
      setFileMenuOpen(false);
      setFdmBusy('export');
      setStatus(translate('fdm.exporting'));
      try {
        const result = await exportFdm({
          state: snapshot,
          name: projectName,
          appVersion: APP_VERSION,
          onProgress: (stage, value) => {
            if (stage === 'assets' && Number.isFinite(value)) {
              setStatus(translate('fdm.exportProgress', { percent: String(Math.round(value * 100)) }));
            }
          },
        });
        const blob = new Blob([result.bytes], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result.filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        const done = translate('fdm.exportDone', { count: String(result.assetCount) });
        setStatus(done);
        runAction(store, () => store.actions.setToast(done));
      } catch (error) {
        const text = describeFdmError(error);
        setStatus(translate('fdm.exportFailed', { message: text }));
        runAction(store, () => store.actions.setToast(translate('fdm.exportFailed', { message: text })));
      } finally {
        setFdmBusy(null);
      }
    };

    const handleImportFdmPick = () => {
      if (fdmBusy) return;
      setFileMenuOpen(false);
      setFdmImportConfirmOpen(true);
    };

    const handleConfirmFdmImport = () => {
      setFdmImportConfirmOpen(false);
      if (fdmInputRef.current) {
        fdmInputRef.current.value = '';
        fdmInputRef.current.click();
      }
    };

    const dismissStorageNotice = () => {
      setStorageNoticeOpen(false);
      try {
        globalThis.localStorage?.setItem(STATIC_STORAGE_NOTICE_KEY, '1');
      } catch { /* localStorage 不可用时下次继续显示 */ }
    };

    const handleImportFdmFile = async (event) => {
      const file = event && event.target && event.target.files ? event.target.files[0] : null;
      if (event && event.target) event.target.value = '';
      if (!file || fdmBusy) return;
      setFdmBusy('import');
      setStatus(translate('fdm.importing'));
      try {
        const result = await importFdm({
          file,
          createProject: createImportedProject,
          onProgress: (stage, value) => {
            if (stage === 'assets' && Number.isFinite(value)) {
              setStatus(translate('fdm.importProgress', { percent: String(Math.round(value * 100)) }));
            }
          },
        });
        try {
          sessionStorage.setItem('paper-fold-fdm-import', JSON.stringify({
            name: result.name,
            count: result.assetCount,
          }));
        } catch { /* ignore */ }
        setStatus(translate('fdm.importDone', {
          name: result.name,
          count: String(result.assetCount),
        }));
        window.location.reload();
      } catch (error) {
        const text = describeFdmError(error);
        setStatus(translate('fdm.importFailed', { message: text }));
        runAction(store, () => store.actions.setToast(translate('fdm.importFailed', { message: text })));
        setFdmBusy(null);
      }
    };

    const handleRequestNewProject = () => {
      setFileMenuOpen(false);
      setProjectDialogKind('new');
      setNewProjectName('');
      setNewProjectPlaceholder(singleProjectMode ? (projectName || defaultProjectName()) : defaultProjectName());
      setNewProjectConfirmOpen(true);
    };

    /** 后端版：复制当前项目并另存为新项目，成功后刷新切到副本。 */
    const handleRequestSaveAsProject = () => {
      if (singleProjectMode) return;
      setFileMenuOpen(false);
      const base = projectName || defaultProjectName();
      setProjectDialogKind('saveAs');
      setNewProjectName(base + ' 副本');
      setNewProjectPlaceholder(base + ' 副本');
      setNewProjectConfirmOpen(true);
    };

    const uniqueProjectCopyName = async (base) => {
      const wanted = String(base || '').trim() || defaultProjectName() + ' 副本';
      let names = new Set();
      try {
        const list = await listStorageProjects();
        names = new Set(list.map((item) => String(item.name || '')));
      } catch {
        names = new Set();
      }
      if (!names.has(wanted)) return wanted;
      let candidate = wanted + ' (副本)';
      for (let i = 2; names.has(candidate); i += 1) candidate = wanted + ' (副本 ' + i + ')';
      return candidate;
    };

    const handleCancelNewProject = () => {
      setNewProjectConfirmOpen(false);
      setProjectDialogKind('new');
    };

    const handleStartRenameProject = () => {
      setProjectNameDraft(projectName || '未命名项目');
      setProjectNameEditing(true);
    };

    const handleCancelRenameProject = () => {
      setProjectNameEditing(false);
      setProjectNameDraft('');
    };

    const handleCommitRenameProject = async () => {
      if (projectNameSavingRef.current) return;
      const next = projectNameDraft.trim();
      if (!next || next === projectName) {
        handleCancelRenameProject();
        return;
      }
      projectNameSavingRef.current = true;
      try {
        const result = await store.actions.renameProject(next);
        if (result && result.ok) {
          setProjectName(result.name || next);
          setStatus('项目已重命名为：' + (result.name || next));
        } else {
          setStatus('重命名失败：' + ((result && result.error) || '未知错误'));
        }
      } finally {
        projectNameSavingRef.current = false;
        setProjectNameEditing(false);
        setProjectNameDraft('');
      }
    };

    const handleConfirmNewProject = async () => {
      if (newProjectBusy) return;
      if (!singleProjectMode && projectDialogKind === 'saveAs') {
        setNewProjectBusy(true);
        try {
          const raw = newProjectName.trim() || newProjectPlaceholder || (projectName || defaultProjectName()) + ' 副本';
          const name = await uniqueProjectCopyName(raw);
          const result = await store.actions.duplicateProjectAs(name);
          if (!result || result.ok !== true) {
            setStatus(translate('file.saveAsFailed', { error: (result && result.error) || '未知错误' }));
            return;
          }
          setNewProjectConfirmOpen(false);
          setProjectDialogKind('new');
          try { sessionStorage.setItem('paper-fold-project-saveas', name); } catch { /* ignore */ }
          setStatus(translate('file.saveAsDone', { name }));
          // 新建的副本已是活动项目，刷新后 bootstrap 会加载它。
          window.location.reload();
        } finally {
          setNewProjectBusy(false);
        }
        return;
      }
      const name = newProjectName.trim() || newProjectPlaceholder || defaultProjectName();
      if (singleProjectMode) {
        // 静态版只有一个项目：新建=重置当前项目，不创建第二个项目。
        setNewProjectBusy(true);
        try {
          runAction(store, () => store.actions.clearAll());
          // 静态版只有一个 IndexedDB 项目：重置后立即落盘，避免刷新又回到旧内容。
          await store.actions.saveNow();
          setNewProjectConfirmOpen(false);
          setStatus('已重置当前项目（静态版只有一个项目）');
        } finally {
          setNewProjectBusy(false);
        }
        return;
      }
      setNewProjectBusy(true);
      try {
        const result = await store.actions.newProject(name);
        if (!result || result.ok !== true) {
          setStatus('新建项目失败：' + ((result && result.error) || '未知错误'));
          return;
        }
        setNewProjectConfirmOpen(false);
        if (result.project && result.project.id) setCurrentProjectId(result.project.id);
        setProjectName(name);
        if (timelinePlaying) stopTimelinePlayback(true);
        setTimelineSelectedKey(null);
        setTimelineActiveTrackId(null);
        setTimelineCollapsedGroups(new Set());
        setTimelineTime(0);
        timelineTimeRef.current = 0;
        setTimelineZoom(100);
        setTimelineHeight(258);
        setTimelineCollapsed(false);
        setTimelineSnap(true);
        setViewfinderOn(false);
        setPanel('parts');
        workspaceCamerasRef.current = { free: null, animation: null };
        const activeScene = sceneRef.current;
        if (activeScene) {
          if (typeof activeScene.resetCameraPose === 'function') activeScene.resetCameraPose();
          if (typeof activeScene.setView === 'function') activeScene.setView('2d');
        }
        setStatus('已新建项目：' + name);
      } finally {
        setNewProjectBusy(false);
      }
    };

    const handleFileMenuAction = (action) => {
      setFileMenuOpen(false);
      action();
    };

    const handleImportClick = () => {
      if (fileInputRef.current && typeof fileInputRef.current.click === 'function') {
        fileInputRef.current.click();
      }
    };

    const fitSceneView = () => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.fitView !== 'function') return;
      try {
        scene.fitView();
      } catch {
        /* 视图适配失败不影响导入 */
      }
    };

    const reportImportFailure = (error) => {
      setStatus(
        translate('status.importFailed', {
          error: (typeof error === 'string' ? error : messageOf(error)) || translate('common.unknown'),
        }),
      );
    };

    const handleFileChange = async (event) => {
      const input = event.target;
      const file = input && input.files && input.files[0];
      try {
        if (input) input.value = '';
      } catch {
        /* ignore */
      }
      if (!file) return;
      try {
        if (isRasterReferenceFile(file)) {
          // PNG/JPEG → 参考图：FileReader 读 dataURL，Image 取自然尺寸，store 记录
          // meta/变换；成功后适配一次视图。
          const dataUrl = await readFileAsDataUrl(file);
          const size = await readImageSize(dataUrl);
          const result = await store.actions.importReferenceImage(
            dataUrl,
            size.width,
            size.height,
            file.name,
          );
          if (result && result.ok === false) {
            reportImportFailure(result.error);
            return;
          }
          fitSceneView();
          setPanel('reference');
          // 参考图也属于项目文档；导入完成立即落盘，不依赖后续是否还有绘图操作。
          try { await store.actions.saveNow(); } catch { /* 自动保存错误由 store 记录 */ }
          return;
        }
        // SVG → 仍走 importSvgText，保持既有行为。
        const text = await file.text();
        const result = await store.actions.importSvgText(text, file.name);
        if (result && result.ok === true) {
          fitSceneView();
          setPanel('reference');
          try { await store.actions.saveNow(); } catch { /* 自动保存错误由 store 记录 */ }
        }
        if (result && result.ok === false) {
          // The store also writes a detailed status; replace it with the
          // translated one while keeping the error code for debugging.
          reportImportFailure(result.error);
        }
      } catch (error) {
        reportImportFailure(error);
      }
    };

    const handleGlobalStep = (value) => {
      const next = Math.round(Number(value));
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setGlobalStep(next));
    };

    const handleFaceColor = (face, value) => {
      runAction(store, () => store.actions.setFaceColor(face, value));
    };

    const handleToggleGrid = () => {
      runAction(store, () => store.actions.setShowGrid(!showGrid));
    };

    const handleSvgCurveSegments = (value) => {
      const next = Math.round(Number(value));
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setSvgCurveSegments(next));
    };

    const handleTogglePartVisible = (partId) => {
      if (!partId) return;
      runAction(store, () => store.actions.togglePartVisible(partId));
    };

    const handleToggleTimelineGroupVisible = (rootId) => {
      if (!rootId || !parts[rootId]) return;
      // 组眼睛只切根零件本身；子孙可见性由「祖先隐藏 → 子树不可见」继承。
      const rootVisible = parts[rootId].visible !== false;
      runAction(store, () => store.actions.setGroupVisible(rootId, !rootVisible));
    };

    const handleToggleWorldCenter = () => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setWorldCenterMode !== 'function') return;
      if (worldCenterMode) {
        if (typeof scene.commitWorldCenterMode === 'function') {
          scene.commitWorldCenterMode();
        } else {
          scene.setWorldCenterMode(false);
        }
        setWorldCenterMode(false);
        setStatus(translate('canvas.resetCenterDone'));
        return;
      }
      if (isAnimationMode && timelinePlaying) stopTimelinePlayback(true);
      const ok = scene.setWorldCenterMode(true);
      if (ok) {
        setWorldCenterMode(true);
        setStatus(translate('canvas.resetCenterHint'));
      }
    };

    const handleTextureMode = () => {
      if (view !== '3d') return;
      const has = !!(snapshot.texture && snapshot.texture.faces &&
        ((snapshot.texture.faces.a && snapshot.texture.faces.a.assetId) ||
          (snapshot.texture.faces.b && snapshot.texture.faces.b.assetId)));
      if (!has) return;
      setTextureMode((value) => !value);
    };

    const handleTextureImport = (face) => {
      if (textureBusy) return;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/webp';
      input.className = 'pfd-texture-file-input';
      input.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;';
      input.onchange = async () => {
        const file = input.files && input.files[0];
        if (!file) {
          input.remove();
          return;
        }
        if (!textureBounds) {
          setTextureError(translate('texture.needParts'));
          return;
        }
        setTextureBusy(true);
        setTextureError('');
        try {
          const asset = await importTextureAsset(file);
          const transform = fitTextureTransform(asset.width, asset.height, textureBounds);
          const mirrorAxisX = textureState.mirrorAxisX ?? (textureBounds.minX + textureBounds.maxX) / 2;
          runAction(store, () => {
            if (face === 'b' && !(textureState.faces && textureState.faces.b && textureState.faces.b.assetId)) {
              store.actions.setTextureMirrorAxisX(mirrorAxisX);
            }
            return store.actions.setTextureFaceAsset(face, asset.hash, asset.width, asset.height, transform);
          });
          setTextureFace(face);
          setPanel('texture');
          setStatus(translate('texture.imported', { face: face.toUpperCase() }));
        } catch (err) {
          setTextureError(messageOf(err));
        } finally {
          setTextureBusy(false);
        }
        input.remove();
      };
      document.body.appendChild(input);
      input.click();
    };

    const handleTextureClear = (face) => {
      runAction(store, () => store.actions.clearTextureFace(face));
      setTextureError('');
    };

    const markTexturePanelBusy = () => {
      setTextureTransformBusy(true);
      if (texturePanelBusyTimerRef.current) clearTimeout(texturePanelBusyTimerRef.current);
      texturePanelBusyTimerRef.current = setTimeout(() => {
        texturePanelBusyTimerRef.current = null;
        setTextureTransformBusy(false);
      }, 220);
    };

    const handleTextureTransform = (face, patch) => {
      if (texturePinsLocked) return;
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !current.assetId) return;
      markTexturePanelBusy();
      const transform = { ...(current.transform || {}), ...patch };
      runAction(store, () => store.actions.setTextureTransform(face, transform));
    };

    const handleTextureFit = (face) => {
      if (texturePinsLocked) return;
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !current.assetId || !textureBounds) return;
      markTexturePanelBusy();
      const transform = fitTextureTransform(current.imageWidth, current.imageHeight, textureBounds);
      runAction(store, () => store.actions.setTextureTransform(face, transform));
    };

    const handleAddTexturePins = (face) => {
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !current.assetId) return;
      setTexturePinsLocked(false);
      const pins = [
        { image: [0.25, 0.25], target: imageUVToFace(current, 0.25, 0.25) || [0, 0] },
        { image: [0.75, 0.75], target: imageUVToFace(current, 0.75, 0.75) || [1, 1] },
      ];
      runAction(store, () => store.actions.setTexturePins(face, pins));
    };

    const handleRemoveTexturePins = (face) => {
      setTexturePinsLocked(false);
      runAction(store, () => store.actions.setTexturePins(face, []));
    };

    const handleToggleTexturePinsLock = (face) => {
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !Array.isArray(current.pins) || current.pins.length !== 2) return;
      if (texturePinsLocked) {
        setTexturePinsLocked(false);
        setTextureError('');
        return;
      }
      // 锁定本身不写 store、不求解、不改 transform，避免任何视觉跳变。
      setTextureError('');
      setTexturePinsLocked(true);
    };

    const handleTexturePinTarget = (face, index, axis, value) => {
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !current.assetId || !Array.isArray(current.pins) || current.pins.length !== 2) return;
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      const pins = current.pins.map((pin, i) => {
        if (i !== index) return pin;
        const target = [Number(pin.target[0]), Number(pin.target[1])];
        target[axis === 'y' ? 1 : 0] = next;
        return { ...pin, target };
      });
      if (!texturePinsLocked) {
        const pin = pins[index];
        const uv = facePointToImageUV(current, pin.target[0], pin.target[1]);
        if (!uv) return;
        const [u, v] = clampTextureUv(uv);
        const source = imageUVToFace(current, u, v);
        const nextPins = pins.map((item, i) => (i === index ? { ...item, image: [u, v], target: source || item.target } : item));
        runAction(store, () => store.actions.setTexturePins(face, nextPins));
        return;
      }
      const solved = solveTexturePins({ ...current, pins });
      if (!solved.ok) {
        setTextureError(translate('texture.pinError.' + solved.error) || solved.error);
        return;
      }
      setTextureError('');
      runAction(store, () => {
        store.actions.setTexturePins(face, pins);
        return store.actions.setTextureTransform(face, solved.transform);
      });
    };

    const rawTextureAxisX = textureState.mirrorAxisX;
    const textureAxisX = rawTextureAxisX !== null && rawTextureAxisX !== undefined && Number.isFinite(Number(rawTextureAxisX))
      ? Number(rawTextureAxisX)
      : textureBounds
        ? (textureBounds.minX + textureBounds.maxX) / 2
        : 0;
    // B 的 transform/target 在镜像面坐标 Q 中；画布相机渲染的是图纸坐标 W。
    // Q -> 屏幕需要先换回 W，再由镜像相机投影，否则 overlay 会和贴图错开。
    const textureFaceDisplayPoint = (face, point) => {
      if (!point) return null;
      return face === 'b' ? [2 * textureAxisX - point[0], point[1]] : [point[0], point[1]];
    };

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.setTextViewMirror !== 'function') return undefined;
      const active = view === '2d' && textureFace === 'b';
      scene.setTextViewMirror(active, textureAxisX);
      return () => {
        if (sceneRef.current === scene && typeof scene.setTextViewMirror === 'function') {
          scene.setTextViewMirror(false, textureAxisX);
        }
      };
    }, [view, textureFace, textureAxisX, backend]);

    React.useEffect(() => () => {
      if (texturePanelBusyTimerRef.current) clearTimeout(texturePanelBusyTimerRef.current);
    }, []);

    React.useEffect(() => {
      setTexturePinsLocked(false);
    }, [textureFace]);

    React.useEffect(() => {
      const scene = sceneRef.current;
      if (scene && typeof scene.setTexturePreviewFace === 'function') {
        scene.setTexturePreviewFace(textureFace);
      }
    }, [textureFace, backend]);
    const textureFacePointFromEvent = (event, face) => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.planePoint !== 'function') return null;
      const point = scene.planePoint(event);
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
      // planePoint 返回图纸坐标 W；B 的 transform 在镜像面坐标 Q 中。
      // Q = 2A - W，否则 B 面左右拖动会反向，pin 也会和贴图错开。
      return face === 'b' ? [2 * textureAxisX - point[0], point[1]] : [point[0], point[1]];
    };
    const clampTextureUv = (uv) => [
      Math.min(1, Math.max(0, Number(uv[0]))),
      Math.min(1, Math.max(0, Number(uv[1]))),
    ];
    const snapTextureSourceCorner = (current, point) => {
      const scene = sceneRef.current;
      if (!scene || !current || !point) return null;
      let ppw = 0;
      try {
        ppw = Number(scene.pixelsPerUnit);
        if (!(ppw > 0) && typeof scene.getPixelsPerUnit === 'function') ppw = Number(scene.getPixelsPerUnit());
      } catch {
        ppw = 0;
      }
      if (!(ppw > 0)) return null;
      const maxDist = 10 / ppw;
      let best = null;
      let bestDist = maxDist;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const face = imageUVToFace(current, u, v);
        if (!face) continue;
        const d = Math.hypot(face[0] - point[0], face[1] - point[1]);
        if (d <= bestDist) {
          bestDist = d;
          best = { uv: [u, v], target: face };
        }
      }
      return best;
    };
    const applyTextureMove = (face, start, point) => {
      const dx = point[0] - start.point[0];
      const dy = point[1] - start.point[1];
      const transform = { ...start.transform, cx: start.transform.cx + dx, cy: start.transform.cy + dy };
      runAction(store, () => store.actions.setTextureTransform(face, transform));
    };
    const applyTextureScale = (face, start, point) => {
      const distance = Math.hypot(point[0] - start.transform.cx, point[1] - start.transform.cy);
      if (!(start.distance > 1e-9)) return;
      const scale = start.transform.scale * (distance / start.distance);
      if (!(scale > 1e-9)) return;
      runAction(store, () => store.actions.setTextureTransform(face, { ...start.transform, scale }));
    };
    const snapTextureFacePoint = (face, point) => {
      const scene = sceneRef.current;
      if (!scene || !point) return point;
      let ppw = 0;
      try {
        ppw = Number(scene.pixelsPerUnit);
        if (!(ppw > 0) && typeof scene.getPixelsPerUnit === 'function') ppw = Number(scene.getPixelsPerUnit());
      } catch {
        ppw = 0;
      }
      if (!(ppw > 0)) return point;
      const maxDist = 10 / ppw;
      const toFace = (p) => (face === 'b' ? [2 * textureAxisX - p[0], p[1]] : [p[0], p[1]]);
      let bestVertex = null;
      let bestVertexDist = maxDist;
      const seen = new Set();
      for (const part of Object.values(parts || {})) {
        if (!part || !isPartVisibleInTree(parts, part.id)) continue;
        for (const edgeId of Array.isArray(part.edgeIds) ? part.edgeIds : []) {
          const seg = lineSegs[edgeId];
          if (!seg) continue;
          for (const vid of [seg.a, seg.b]) {
            if (seen.has(vid)) continue;
            seen.add(vid);
            const v = vertices[vid];
            if (!v || !Array.isArray(v.pos)) continue;
            const fp = toFace(v.pos);
            const d = Math.hypot(fp[0] - point[0], fp[1] - point[1]);
            if (d <= bestVertexDist) {
              bestVertexDist = d;
              bestVertex = fp;
            }
          }
        }
      }
      const guideVisible = snapshot.showGuides !== false;
      if (guideVisible) {
        for (const [vid, v] of Object.entries(vertices || {})) {
          if (!v || v.guide !== true || !Array.isArray(v.pos) || seen.has(vid)) continue;
          const fp = toFace(v.pos);
          const d = Math.hypot(fp[0] - point[0], fp[1] - point[1]);
          if (d <= bestVertexDist) {
            bestVertexDist = d;
            bestVertex = fp;
          }
        }
      }
      if (bestVertex) return bestVertex;
      let bestEdge = null;
      let bestEdgeDist = maxDist;
      for (const part of Object.values(parts || {})) {
        if (!part || !isPartVisibleInTree(parts, part.id)) continue;
        for (const edgeId of Array.isArray(part.edgeIds) ? part.edgeIds : []) {
          const seg = lineSegs[edgeId];
          const va = seg && vertices[seg.a];
          const vb = seg && vertices[seg.b];
          if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
          const a = toFace(va.pos);
          const b = toFace(vb.pos);
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len2 = dx * dx + dy * dy;
          if (len2 <= 1e-12) continue;
          const t = Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2));
          const p = [a[0] + dx * t, a[1] + dy * t];
          const d = Math.hypot(p[0] - point[0], p[1] - point[1]);
          if (d <= bestEdgeDist) {
            bestEdgeDist = d;
            bestEdge = p;
          }
        }
      }
      if (guideVisible) {
        for (const [edgeId, seg] of Object.entries(lineSegs || {})) {
          if (!seg || seg.guide !== true) continue;
          const va = vertices[seg.a];
          const vb = vertices[seg.b];
          if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
          const a = toFace(va.pos);
          const b = toFace(vb.pos);
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len2 = dx * dx + dy * dy;
          if (len2 <= 1e-12) continue;
          const t = Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2));
          const p = [a[0] + dx * t, a[1] + dy * t];
          const d = Math.hypot(p[0] - point[0], p[1] - point[1]);
          if (d <= bestEdgeDist) {
            bestEdgeDist = d;
            bestEdge = p;
          }
        }
      }
      return bestEdge || point;
    };

    const applyTexturePinDrag = (face, index, point) => {
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[face] : null;
      if (!current || !Array.isArray(current.pins) || current.pins.length !== 2) return;
      if (!texturePinsLocked) {
        const corner = snapTextureSourceCorner(current, point);
        const uv = corner ? corner.uv : facePointToImageUV(current, point[0], point[1]);
        if (!uv) return;
        const [u, v] = clampTextureUv(uv);
        const source = imageUVToFace(current, u, v) || point;
        const pins = current.pins.map((pin, i) => (i === index ? { ...pin, image: [u, v], target: [source[0], source[1]] } : pin));
        runAction(store, () => store.actions.setTexturePins(face, pins));
        return;
      }
      const targetPoint = snapTextureFacePoint(face, point);
      const pins = current.pins.map((pin, i) => (i === index ? { ...pin, target: [targetPoint[0], targetPoint[1]] } : pin));
      const solved = solveTexturePins({ ...current, pins });
      if (!solved.ok) {
        setTextureError(translate('texture.pinError.' + solved.error) || solved.error);
        return;
      }
      setTextureError('');
      runAction(store, () => {
        store.actions.setTexturePins(face, pins);
        return store.actions.setTextureTransform(face, solved.transform);
      });
    };
    const beginTextureDrag = (event, drag) => {
      textureDragRef.current = drag;
      setTextureTransformBusy(true);
      const layer = textureLayerRef.current;
      try {
        if (layer && typeof layer.setPointerCapture === 'function' && event.pointerId !== undefined) {
          layer.setPointerCapture(event.pointerId);
        }
      } catch {
        /* ignore */
      }
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
    };
    const handleTextureOverlayPointerDown = (event) => {
      if (event.button === 2) {
        texturePanRef.current = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
        const layer = textureLayerRef.current;
        try {
          if (layer && typeof layer.setPointerCapture === 'function' && event.pointerId !== undefined) {
            layer.setPointerCapture(event.pointerId);
          }
        } catch {
          /* ignore */
        }
        if (event.preventDefault) event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        return;
      }
      if (event.button !== undefined && event.button !== 0) return;
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[textureFace] : null;
      if (!current || !current.assetId || texturePinsLocked) return;
      const point = textureFacePointFromEvent(event, textureFace);
      if (!point) return;
      const local = facePointToImagePixel(current.transform, point[0], point[1]);
      if (!local) return;
      if (Math.abs(local[0]) > current.imageWidth / 2 || Math.abs(local[1]) > current.imageHeight / 2) return;
      beginTextureDrag(event, {
        kind: 'move',
        face: textureFace,
        point,
        transform: { ...(current.transform || {}) },
      });
    };
    const applyPendingTextureDrag = () => {
      const pending = textureDragPendingRef.current;
      textureDragPendingRef.current = null;
      if (!pending) return;
      const { drag, point } = pending;
      if (drag.kind === 'move') applyTextureMove(drag.face, drag, point);
      else if (drag.kind === 'scale') applyTextureScale(drag.face, drag, point);
      else if (drag.kind === 'pin') applyTexturePinDrag(drag.face, drag.index, point);
    };
    const handleTextureOverlayPointerMove = (event) => {
      const pan = texturePanRef.current;
      if (pan) {
        const dx = event.clientX - pan.lastX;
        const dy = event.clientY - pan.lastY;
        pan.lastX = event.clientX;
        pan.lastY = event.clientY;
        const scene = sceneRef.current;
        if (scene && typeof scene.panViewByPixels === 'function') scene.panViewByPixels(dx, dy);
        if (event.preventDefault) event.preventDefault();
        return;
      }
      const drag = textureDragRef.current;
      if (!drag || drag.face !== textureFace) return;
      const point = textureFacePointFromEvent(event, drag.face);
      if (!point) return;
      textureDragPendingRef.current = { drag, point };
      if (textureDragRafRef.current) return;
      textureDragRafRef.current = requestAnimationFrame(() => {
        textureDragRafRef.current = 0;
        applyPendingTextureDrag();
      });
    };
    const handleTextureOverlayPointerUp = (event) => {
      if (textureDragRafRef.current) {
        cancelAnimationFrame(textureDragRafRef.current);
        textureDragRafRef.current = 0;
      }
      applyPendingTextureDrag();
      const pan = texturePanRef.current;
      texturePanRef.current = null;
      const drag = textureDragRef.current;
      textureDragRef.current = null;
      if (drag) setTextureTransformBusy(false);
      if (!drag && !pan) return;
      try {
        const layer = textureLayerRef.current;
        if (layer && typeof layer.releasePointerCapture === 'function' && event.pointerId !== undefined) {
          layer.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* ignore */
      }
    };
    const handleTextureScalePointerDown = (event, corner) => {
      if (event.button !== undefined && event.button !== 0) return;
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[textureFace] : null;
      if (!current || !current.assetId || texturePinsLocked) return;
      const point = textureFacePointFromEvent(event, textureFace);
      if (!point) return;
      const distance = Math.hypot(point[0] - current.transform.cx, point[1] - current.transform.cy);
      if (!(distance > 1e-9)) return;
      beginTextureDrag(event, {
        kind: 'scale',
        face: textureFace,
        corner,
        point,
        distance,
        transform: { ...(current.transform || {}) },
      });
    };
    const handleTexturePinPointerDown = (event, index) => {
      if (event.button !== undefined && event.button !== 0) return;
      const current = snapshot.texture && snapshot.texture.faces ? snapshot.texture.faces[textureFace] : null;
      if (!current || !Array.isArray(current.pins) || current.pins.length !== 2) return;
      beginTextureDrag(event, { kind: 'pin', face: textureFace, index });
    };

    const handleEdgeColor = (value) => {
      runAction(store, () => store.actions.setEdgeColor(value));
    };

    const handleEdgeWidth = (value) => {
      runAction(store, () => store.actions.setEdgeWidth(value));
    };

    const handleEdgeOccludedOpacity = (value) => {
      runAction(store, () => store.actions.setEdgeOccludedOpacity(value));
    };

    const handleEdgeSmoothAngle = (value) => {
      runAction(store, () => store.actions.setEdgeSmoothAngle(value));
    };

    const handleThickness = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setThickness(next));
    };

    const handleMeasureTool = () => {
      if (mode === 'measure') {
        runAction(store, () => store.actions.cancelMeasure());
        return;
      }
      if (view !== '2d') return;
      runAction(store, () => store.actions.startMeasure());
    };

    const handleCalibrationTool = () => {
      if (mode === 'calibrate') {
        runAction(store, () => store.actions.cancelCalibration());
        return;
      }
      if (view !== '2d') return;
      // 默认「两者都有」；没有参考层时退回「仅图纸」。
      setCalibrationTarget(hasReferenceLayerForCalibration ? 'both' : 'model');
      runAction(store, () => store.actions.startCalibration());
    };

    // 单键工具快捷键：V 静息、D 绘图、M 测量、C 尺寸校准（仅图纸 2D）。
    React.useEffect(() => {
      const onKeyDown = (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const target = event.target;
        const tag = target && target.tagName ? String(target.tagName).toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) {
          return;
        }
        const key = String(event.key || '').toLowerCase();
        if (key === 'v') {
          event.preventDefault();
          setMode('select');
          return;
        }
        if (view !== '2d' || workspace !== 'drawing') return;
        if (key === 'd') {
          event.preventDefault();
          if (selectedPartIds.length > 1) {
            setStatus(translate('draw.multiDisabled'));
            return;
          }
          if (drawToolActive) {
            setMode('select');
            return;
          }
          setMode(selectedPartIds.length === 1 ? 'edit' : sketchMode);
          setPanel('draw');
          return;
        }
        if (key === 'm') {
          event.preventDefault();
          if (mode === 'measure') runAction(store, () => store.actions.cancelMeasure());
          else runAction(store, () => store.actions.startMeasure());
          return;
        }
        if (key === 'c') {
          event.preventDefault();
          if (mode === 'calibrate') runAction(store, () => store.actions.cancelCalibration());
          else {
            setCalibrationTarget(hasReferenceLayerForCalibration ? 'both' : 'model');
            runAction(store, () => store.actions.startCalibration());
          }
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [view, workspace, mode, hasReferenceLayerForCalibration]);

    const handleCalibrationConfirm = () => {
      const value = Number(calibrationDistance);
      if (!Number.isFinite(value) || value <= 0) {
        setCalibrationError(translate('calibration.invalid'));
        return;
      }
      const result = runAction(store, () =>
        store.actions.applyCalibration(value, calibrationUnit, calibrationTarget),
      );
      if (!result || !result.ok) {
        const code = result && result.error ? result.error : 'bad-distance';
        setCalibrationError(translate('calibration.error.' + code) || translate('calibration.invalid'));
        return;
      }
      setCalibrationDistance('');
      setCalibrationError('');
      if (result.target === 'reference') {
        // 只缩放参考图层：贴图坐标框和模型取景都不该动。
        setStatus(translate('calibration.referenceDone', { value: Number(result.factor).toFixed(4) }));
        return;
      }
      // 贴图坐标框也按同一比例缩放（锚点 = 世界原点），否则贴图 UV 会与缩放后的
      // 零件错位；贴图自身的 transform 已由 store 的 scaleModel 同步缩放。
      const factor = Number(result.factor);
      if (Number.isFinite(factor) && factor > 0) {
        setTextureFrame((prev) =>
          prev
            ? {
                minX: factor * prev.minX,
                maxX: factor * prev.maxX,
                minY: factor * prev.minY,
                maxY: factor * prev.maxY,
              }
            : prev,
        );
      }
      // 缩放后模型坐标跨度变化很大，下一帧按新包围盒重新取景。
      setTimeout(fitSceneView, 0);
    };

    const handleCalibrationCancel = () => {
      runAction(store, () => store.actions.cancelCalibration());
      setCalibrationDistance('');
      setCalibrationError('');
    };

    const captureCameraPose = () => {
      if (!includeCameraPose || view !== '3d') return undefined;
      const scene = sceneRef.current;
      if (!scene || typeof scene.getCameraPose !== 'function') return null;
      try {
        return scene.getCameraPose();
      } catch {
        return null;
      }
    };

    const captureSceneCamera = () => {
      if (view !== '3d') return null;
      const scene = sceneRef.current;
      if (!scene || typeof scene.getCameraPose !== 'function') return null;
      try {
        return scene.getCameraPose();
      } catch {
        return null;
      }
    };

    const handleSnapshotSave = () => {
      if (snapshotAnimating) return;
      const result = runAction(store, () => store.actions.saveSnapshot(null));
      if (result && result.ok && result.snapshot) {
        setActiveSnapshotId(result.snapshot.id);
      }
    };

    const handleSnapshotUpdate = () => {
      if (!activeSnapshotId || snapshotAnimating) return;
      runAction(store, () => store.actions.updateSnapshot(activeSnapshotId, captureCameraPose()));
    };

    const handleSnapshotDuration = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setSnapshotDuration(next));
    };

    const runSnapshotTransition = (snap) => {
      if (!snap) return Promise.resolve(false);
      const scene = sceneRef.current;
      runAction(store, () => store.actions.setFreeGizmo(null));
      setActiveSnapshotId(snap.id);
      if (!scene || typeof scene.playSnapshotPose !== 'function') {
        runAction(store, () => store.actions.applySnapshotPose(snap.id));
        return Promise.resolve(true);
      }
      let promise;
      try {
        promise = scene.playSnapshotPose(snap.poses, Math.round(snapshotDuration * 1000), snap.camera || null);
      } catch {
        promise = Promise.resolve(false);
      }
      return Promise.resolve(promise)
        .then((ok) => {
          if (ok) {
            runAction(store, () => store.actions.applySnapshotPose(snap.id));
            setStatus(translate('snapshots.switched', { name: snap.name }));
          }
          return !!ok;
        })
        .catch(() => false);
    };

    const handleSnapshotPlay = (snap) => {
      if (!snap || view !== '3d' || snapshotAnimating) return;
      snapshotPlaybackRef.current += 1;
      setSnapshotAnimating(true);
      runSnapshotTransition(snap)
        .then(() => setSnapshotAnimating(false))
        .catch(() => setSnapshotAnimating(false));
    };

    const stopSnapshotSequence = () => {
      snapshotPlaybackRef.current += 1;
      const scene = sceneRef.current;
      if (scene && typeof scene.cancelSnapshotAnimation === 'function') {
        try { scene.cancelSnapshotAnimation(); } catch { /* 忽略 */ }
      }
      setSnapshotAnimating(false);
      setSnapshotSequencePlaying(false);
    };

    const handleSnapshotSequence = () => {
      if (snapshotAnimating) {
        if (snapshotSequencePlaying) stopSnapshotSequence();
        return;
      }
      if (view !== '3d' || snapshots.length < 2) return;
      const token = snapshotPlaybackRef.current + 1;
      snapshotPlaybackRef.current = token;
      setSnapshotAnimating(true);
      setSnapshotSequencePlaying(true);
      (async () => {
        for (const snap of snapshots) {
          if (snapshotPlaybackRef.current !== token) return;
          const ok = await runSnapshotTransition(snap);
          if (!ok) break;
        }
        if (snapshotPlaybackRef.current === token) {
          setSnapshotAnimating(false);
          setSnapshotSequencePlaying(false);
        }
      })().catch(() => {
        if (snapshotPlaybackRef.current === token) {
          setSnapshotAnimating(false);
          setSnapshotSequencePlaying(false);
        }
      });
    };

    const handleSnapshotDelete = (snap) => {
      if (!snap || snapshotAnimating) return;
      runAction(store, () => store.actions.deleteSnapshot(snap.id));
      if (activeSnapshotId === snap.id) setActiveSnapshotId(null);
    };

    const handleApplySnapshot = (snap) => {
      if (!snap) return;
      if (timelinePlaying) stopTimelinePlayback(true);
      const activeKey =
        selectedTimelineKeyData &&
        Math.abs(selectedTimelineKeyData.time - timelineTimeRef.current) < 1e-3
          ? selectedTimelineKeyData
          : null;
      runAction(store, () => store.actions.applySnapshotPose(snap.id, isAnimationMode ? activeKey : null));
      setActiveSnapshotId(snap.id);
      setStatus(translate('snapshots.switched', { name: snap.name }));
    };

    const handleSnapshotDragStart = (event, snap) => {
      if (snapshotAnimating) {
        event.preventDefault();
        return;
      }
      setDraggedSnapshotId(snap.id);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', snap.id); } catch { /* 忽略 */ }
      }
    };

    const handleSnapshotDrop = (event, targetIndex) => {
      event.preventDefault();
      const snapshotId = draggedSnapshotId || (event.dataTransfer ? event.dataTransfer.getData('text/plain') : null);
      setDraggedSnapshotId(null);
      setSnapshotDragOver(null);
      if (!snapshotId || snapshotAnimating) return;
      runAction(store, () => store.actions.reorderSnapshot(snapshotId, targetIndex));
    };

    /* ---- 时间轴 ---- */
    const timelineContentWidth = Math.max(120, (timelineLaneWidth || 720) * (timelineZoom / 100));
    const timelinePlotWidth = Math.max(1, timelineContentWidth - TIMELINE_BLEED * 2);
    const timelineVisibleSpan =
      timelineContentWidth <= (timelineLaneWidth || 720)
        ? timelineDuration
        : timelineDuration * ((timelineLaneWidth || 720) / timelineContentWidth);
    const timelineZoomSliderValue = Math.round(
      (Math.log(timelineZoom / TIMELINE_ZOOM_MIN) / Math.log(TIMELINE_ZOOM_MAX / TIMELINE_ZOOM_MIN)) * 100,
    );
    const timelineTimeToLeft = (time) =>
      TIMELINE_BLEED + (Math.min(timelineDuration, Math.max(0, Number(time) || 0)) / Math.max(timelineDuration, 1e-9)) * timelinePlotWidth;

    const timelineTimeFromClientX = (clientX) => {
      const content = timelineContentRef.current;
      if (!content) return timelineTimeRef.current;
      const rect = content.getBoundingClientRect();
      if (rect.width <= 0) return timelineTimeRef.current;
      const x = clientX - rect.left - TIMELINE_BLEED;
      const ratio = Math.min(1, Math.max(0, x / Math.max(1, rect.width - TIMELINE_BLEED * 2)));
      return ratio * timelineDuration;
    };

    const snapTimelineTime = (time) => {
      if (!timelineSnap || timelineKeyTimes.length === 0) return time;
      const plotWidth = Math.max(1, timelineContentWidth - TIMELINE_BLEED * 2);
      const threshold = (8 / plotWidth) * timelineDuration;
      let best = null;
      let bestDistance = Infinity;
      for (const keyTime of timelineKeyTimes) {
        const distance = Math.abs(keyTime - time);
        if (distance <= threshold && distance < bestDistance) {
          best = keyTime;
          bestDistance = distance;
        }
      }
      return best === null ? time : best;
    };

    const collectTimelineKeysInRange = (from, to) => {
      const lo = Math.min(Number(from) || 0, Number(to) || 0);
      const hi = Math.max(Number(from) || 0, Number(to) || 0);
      const out = [];
      for (const track of timeline.tracks || []) {
        for (const channel of Object.keys(track.channels || {})) {
          const keys = track.channels[channel] && Array.isArray(track.channels[channel].keys)
            ? track.channels[channel].keys
            : [];
          for (const key of keys) {
            if (key.time >= lo - 1e-9 && key.time <= hi + 1e-9) {
              out.push({ trackId: track.id, channel, keyId: key.id, time: key.time });
            }
          }
        }
      }
      return out;
    };

    const previewTimelineAt = (time) => {
      const next = Math.min(timelineDuration, Math.max(0, Number(time) || 0));
      timelineTimeRef.current = next;
      setTimelineTime(next);
      const scene = sceneRef.current;
      if (scene && typeof scene.showTimelineFrame === 'function') {
        try {
          scene.showTimelineFrame(timeline, next);
        } catch {
          /* 忽略预览失败 */
        }
      }
      return next;
    };

    const commitTimelineAt = (time) => {
      const next = Math.min(timelineDuration, Math.max(0, Number(time) || 0));
      const scene = sceneRef.current;
      if (scene && typeof scene.showTimelineFrame === 'function') {
        try {
          scene.showTimelineFrame(timeline, next);
        } catch {
          /* 忽略预览失败 */
        }
      }
      runAction(store, () => store.actions.applyTimelineTime(next));
    };

    const stopTimelinePlayback = (commit = true) => {
      if (timelinePlaybackRef.current) {
        cancelAnimationFrame(timelinePlaybackRef.current);
        timelinePlaybackRef.current = null;
      }
      setTimelinePlaying(false);
      if (commit) commitTimelineAt(timelineTimeRef.current);
    };

    const handleTimelinePlay = () => {
      if (timelinePlaying) {
        stopTimelinePlayback(true);
        return;
      }
      if (timelineTimeRef.current >= timelineDuration - 1e-6) previewTimelineAt(0);
      if (freeGizmoPartId) {
        runAction(store, () => store.actions.setFreeGizmo(null));
      }
      setTimelineSelectedKey(null);
      setTimelinePlaying(true);
      const from = timelineTimeRef.current;
      const started = performance.now();
      const tick = (now) => {
        let next = from + (now - started) / 1000;
        if (next >= timelineDuration - 1e-6) {
          if (timelineLoopRef.current) {
            next = timelineDuration > 0 ? next % timelineDuration : 0;
          } else {
            timelinePlaybackRef.current = null;
            setTimelinePlaying(false);
            commitTimelineAt(timelineDuration);
            return;
          }
        }
        next = Math.max(0, Math.min(timelineDuration, next));
        previewTimelineAt(next);
        timelinePlaybackRef.current = requestAnimationFrame(tick);
      };
      timelinePlaybackRef.current = requestAnimationFrame(tick);
    };

    const handleTimelineTogglePlay = () => {
      if (timelinePlaying) {
        stopTimelinePlayback(true);
        return;
      }
      handleTimelinePlay();
    };

    const setTimelineInteractionLayers = (active) => {
      const scene = sceneRef.current;
      if (scene && typeof scene.setIntersectionSuppressed === 'function') {
        try { scene.setIntersectionSuppressed(active); } catch { /* 忽略 */ }
      }
    };

    const handleTimelineScrubStart = (event) => {
      if (event.button !== 0) return;
      if (event.target && event.target.closest && event.target.closest('.pfd-tl-key')) return;
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineInteractionLayers(true);
      const inRuler = !!(event.target && event.target.closest && event.target.closest('.pfd-tl-ruler'));
      if (!inRuler) {
        // 轨道区拖拽做时间范围框选，不移动播放头。
        setTimelineSelectedKey(null);
        setTimelineRangeKeys([]);
        const startTime = timelineTimeFromClientX(event.clientX);
        timelineRangeRef.current = {
          pointerId: event.pointerId,
          startTime,
          startX: event.clientX,
        };
        setTimelineRange({ startTime, endTime: startTime });
        if (typeof event.currentTarget.setPointerCapture === 'function') {
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
        }
        return;
      }
      setTimelineSelectedKey(null);
      setTimelineRange(null);
      setTimelineRangeKeys([]);
      timelineScrubRef.current = { pointerId: event.pointerId };
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
      }
      previewTimelineAt(snapTimelineTime(timelineTimeFromClientX(event.clientX)));
    };

    const handleTimelineScrubMove = (event) => {
      const rangeDrag = timelineRangeRef.current;
      if (rangeDrag) {
        if (rangeDrag.pointerId !== event.pointerId) return;
        const time = timelineTimeFromClientX(event.clientX);
        setTimelineRange({ startTime: rangeDrag.startTime, endTime: time });
        setTimelineRangeKeys(collectTimelineKeysInRange(rangeDrag.startTime, time));
        return;
      }
      if (!timelineScrubRef.current || timelineScrubRef.current.pointerId !== event.pointerId) return;
      previewTimelineAt(snapTimelineTime(timelineTimeFromClientX(event.clientX)));
    };

    const handleTimelineScrubEnd = (event) => {
      const rangeDrag = timelineRangeRef.current;
      if (rangeDrag) {
        if (rangeDrag.pointerId !== event.pointerId) return;
        timelineRangeRef.current = null;
        // 松开后保留命中的关键帧选择，但选择框本身立即消失。
        setTimelineRange(null);
        setTimelineInteractionLayers(false);
        try {
          if (event.currentTarget.releasePointerCapture) event.currentTarget.releasePointerCapture(event.pointerId);
        } catch { /* 忽略 */ }
        return;
      }
      if (!timelineScrubRef.current || timelineScrubRef.current.pointerId !== event.pointerId) return;
      timelineScrubRef.current = null;
      setTimelineInteractionLayers(false);
      commitTimelineAt(timelineTimeRef.current);
    };

    const handleTimelineKeyDown = (event, trackId, channel, key) => {
      event.stopPropagation();
      event.preventDefault();
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineInteractionLayers(true);
      const selectedRangeKey = timelineRangeKeys.find(
        (item) => item.trackId === trackId && item.channel === channel && item.keyId === key.id,
      );
      if (selectedRangeKey) {
        // 拖动框选中的任意一个关键帧：整组一起移动。
        setTimelineSelectedKey(null);
        const groupDrag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startTime: key.time,
          keys: timelineRangeKeys.map((item) => ({ ...item })),
          delta: 0,
          moved: false,
        };
        timelineGroupDragRef.current = groupDrag;
        setTimelineGroupDrag(groupDrag);
        if (typeof event.currentTarget.setPointerCapture === 'function') {
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
        }
        return;
      }
      setTimelineRange(null);
      setTimelineRangeKeys([]);
      const playhead = timelineTimeRef.current;
      const previousKey = timelineSelectedKey;
      const currentTrackId = previousKey ? previousKey.trackId : trackId;
      const sameTrack = !!currentTrackId && currentTrackId === trackId;
      const previousAtPlayhead = !!(
        sameTrack &&
        previousKey &&
        Math.abs(previousKey.time - playhead) < 1e-3
      );
      const targetTrack = (timeline.tracks || []).find((track) => track.id === trackId) || null;
      const trackHasKeyAtPlayhead = !!(
        targetTrack &&
        targetTrack.channels &&
        Object.values(targetTrack.channels).some((channelData) =>
          channelData &&
          Array.isArray(channelData.keys) &&
          channelData.keys.some((item) => Math.abs(item.time - playhead) < 1e-3),
        )
      );
      const selectOnly = () => {
        setTimelineSelectedKey({ trackId, channel, keyId: key.id, time: key.time });
        activateTimelineTrack(trackId);
      };
      const jumpToKey = () => {
        selectOnly();
        if (Math.abs(playhead - key.time) >= 1e-3) {
          previewTimelineAt(key.time);
          commitTimelineAt(key.time);
        }
      };
      if (!sameTrack) {
        // 跨装配组/镜头：直接切换目标关键帧并跳过去，不复制到当前，原组数据不动。
        jumpToKey();
      } else if (previousAtPlayhead) {
        // 同组内，播放头就在当前激活键上：点击其他键只切换选择并跳到目标键。
        jumpToKey();
      } else if (!trackHasKeyAtPlayhead) {
        // 同组内播放头为空：只复制被点击通道的数据到当前，播放头不动、不新增键。
        selectOnly();
        const copied = runAction(store, () =>
          store.actions.applyTimelineChannelToCurrent(trackId, channel, key.time),
        );
        if (copied && copied.ok && copied.camera) {
          const activeScene = sceneRef.current;
          if (activeScene && typeof activeScene.setCameraPose === 'function') {
            try { activeScene.setCameraPose(copied.camera); } catch { /* 忽略 */ }
          }
        }
      } else {
        // 同组内播放头已有别的键：切换目标并跳转，不复制。
        jumpToKey();
      }
      const drag = {
        trackId,
        channel,
        keyId: key.id,
        startX: event.clientX,
        startTime: key.time,
        time: key.time,
        pointerId: event.pointerId,
        moved: false,
      };
      timelineKeyDragRef.current = drag;
      setTimelineKeyDrag(drag);
      if (typeof event.currentTarget.setPointerCapture === 'function') {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
      }
    };

    const handleTimelineKeyMove = (event) => {
      const groupDrag = timelineGroupDragRef.current;
      if (groupDrag && groupDrag.pointerId === event.pointerId) {
        const content = timelineContentRef.current;
        if (!content) return;
        const rect = content.getBoundingClientRect();
        if (rect.width <= 0) return;
        const dx = event.clientX - groupDrag.startX;
        if (!groupDrag.moved && Math.abs(dx) < 3) return;
        const plotWidth = Math.max(1, rect.width - TIMELINE_BLEED * 2);
        let delta = (dx / plotWidth) * timelineDuration;
        const minTime = Math.min(...groupDrag.keys.map((item) => item.time));
        const maxTime = Math.max(...groupDrag.keys.map((item) => item.time));
        delta = Math.max(-minTime, Math.min(timelineDuration - maxTime, delta));
        const playhead = timelineTimeRef.current;
        const snapThreshold = (8 / plotWidth) * timelineDuration;
        const primaryTime = groupDrag.startTime + delta;
        if (Math.abs(primaryTime - playhead) <= snapThreshold) {
          delta = playhead - groupDrag.startTime;
          delta = Math.max(-minTime, Math.min(timelineDuration - maxTime, delta));
        }
        const next = { ...groupDrag, delta, moved: true };
        timelineGroupDragRef.current = next;
        setTimelineGroupDrag(next);
        return;
      }
      const drag = timelineKeyDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const content = timelineContentRef.current;
      if (!content) return;
      const rect = content.getBoundingClientRect();
      if (rect.width <= 0) return;
      const dx = event.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < 3) return;
      const plotWidth = Math.max(1, rect.width - TIMELINE_BLEED * 2);
      let time = Math.min(
        timelineDuration,
        Math.max(0, drag.startTime + (dx / plotWidth) * timelineDuration),
      );
      // 播放头停在某处时，从其他时间拖过来的关键帧自动吸附到播放头。
      const playhead = timelineTimeRef.current;
      const snapThreshold = (8 / plotWidth) * timelineDuration;
      if (Math.abs(time - playhead) <= snapThreshold) time = playhead;
      const next = { ...drag, time, moved: true };
      timelineKeyDragRef.current = next;
      setTimelineKeyDrag(next);
    };

    const handleTimelineKeyUp = (event) => {
      const groupDrag = timelineGroupDragRef.current;
      if (groupDrag && groupDrag.pointerId === event.pointerId) {
        timelineGroupDragRef.current = null;
        setTimelineGroupDrag(null);
        setTimelineInteractionLayers(false);
        if (groupDrag.moved && Math.abs(groupDrag.delta) > 1e-9) {
          const moves = groupDrag.keys.map((item) => ({
            ...item,
            time: Math.max(0, Math.min(timelineDuration, item.time + groupDrag.delta)),
          }));
          runAction(store, () => store.actions.moveTimelineKeys(moves));
          setTimelineRangeKeys(moves);
          setTimelineSelectedKey(null);
          previewTimelineAt(timelineTimeRef.current);
        }
        return;
      }
      const drag = timelineKeyDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      timelineKeyDragRef.current = null;
      setTimelineKeyDrag(null);
      setTimelineInteractionLayers(false);
      if (drag.moved) {
        runAction(store, () =>
          store.actions.moveTimelineKey(drag.trackId, drag.channel, drag.keyId, drag.time),
        );
        setTimelineSelectedKey((previous) =>
          previous ? { ...previous, time: drag.time } : previous,
        );
        previewTimelineAt(timelineTimeRef.current);
      }
    };

    const timelineActiveRootId = (() => {
      if (selectedCount === 1 && selectedPartId && parts[selectedPartId]) {
        let rootId = selectedPartId;
        const seen = new Set();
        while (parts[rootId] && parts[rootId].parentId && !seen.has(rootId)) {
          seen.add(rootId);
          rootId = parts[rootId].parentId;
        }
        if (parts[rootId] && !parts[rootId].parentId) return rootId;
      }
      return null;
    })();

    const captureTimelineCamera = () => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.getCameraPose !== 'function') return null;
      try { return scene.getCameraPose(); } catch { return null; }
    };

    const handleTimelineRecord = () => {
      const time = timelineTimeRef.current;
      const activeTrack = timelineActiveTrackId
        ? (timeline.tracks || []).find((track) => track.id === timelineActiveTrackId) || null
        : null;
      // 已选轨道优先：镜头只更新镜头，装配组只更新自己，绝不跨组写入。
      if (timelineActiveTrackId === 'camera' || (activeTrack && activeTrack.type === 'camera')) {
        handleTimelineRecordCamera();
        return;
      }
      const rootId =
        activeTrack && activeTrack.type === 'root' ? activeTrack.rootPartId : timelineActiveRootId;
      if (rootId) {
        runAction(store, () => store.actions.recordTimelineKey(time, rootId, null));
        activateTimelineTrack(`root:${rootId}`);
        return;
      }
      const camera = captureTimelineCamera();
      if (camera) {
        runAction(store, () => store.actions.recordTimelineCameraKey(time, camera));
        activateTimelineTrack('camera');
      }
    };

    const selectTimelineTrack = (trackId) => {
      activateTimelineTrack(trackId);
      setTimelineSelectedKey(null);
    };

    const setTimelineGroupCollapsed = (trackId, collapsed) => {
      setTimelineCollapsedGroups((prev) => {
        const has = prev.has(trackId);
        if (collapsed === has) return prev;
        const next = new Set(prev);
        if (collapsed) next.add(trackId);
        else next.delete(trackId);
        return next;
      });
      if (collapsed) {
        setTimelineSelectedKey((prev) => (prev && prev.trackId === trackId ? null : prev));
      }
    };

    const toggleTimelineGroup = (trackId) => {
      setTimelineGroupCollapsed(trackId, !timelineCollapsedGroups.has(trackId));
    };

    const activateTimelineGroup = (trackId) => {
      selectTimelineTrack(trackId);
      setTimelineGroupCollapsed(trackId, false);
    };

    const handleTimelineRecordChannel = (rootPartId, channel) => {
      runAction(store, () =>
        store.actions.recordTimelineChannel(rootPartId, channel, timelineTimeRef.current),
      );
    };

    const handleTimelineRecordCamera = () => {
      const camera = captureTimelineCamera();
      if (camera) {
        runAction(store, () => store.actions.recordTimelineCameraKey(timelineTimeRef.current, camera));
      }
    };

    const handleRequestCopyFreePose = () => {
      if (!hasFreePose) return;
      setCopyFreePoseConfirmOpen(true);
    };

    const handleCancelCopyFreePose = () => {
      setCopyFreePoseConfirmOpen(false);
    };

    const handleConfirmCopyFreePose = () => {
      setCopyFreePoseConfirmOpen(false);
      if (timelinePlaying) stopTimelinePlayback(true);
      const activeKey =
        selectedTimelineKeyData &&
        Math.abs(selectedTimelineKeyData.time - timelineTimeRef.current) < 1e-3
          ? selectedTimelineKeyData
          : null;
      const activeTrack = activeKey
        ? (timeline.tracks || []).find((item) => item.id === activeKey.trackId) || null
        : null;
      const overwrite = !!(activeKey && activeTrack && activeTrack.type === 'root');
      runAction(store, () =>
        store.actions.copyFreePoseToCurrent({
          trackId: activeKey ? activeKey.trackId : null,
          time: activeKey ? activeKey.time : timelineTimeRef.current,
          overwrite,
        }),
      );
    };

    const handleAddTimelineKeyAll = () => {
      if (timelinePlaying) stopTimelinePlayback(true);
      const camera = captureSceneCamera();
      const result = runAction(store, () =>
        store.actions.addTimelineKeyAll(timelineTimeRef.current, camera),
      );
      if (result && result.ok) {
        setStatus(translate('timeline.addKeyAll') + ' @ ' + result.time.toFixed(2) + 's');
      }
    };

    const handleDeleteTimelineTrack = () => {
      if (!timelineActiveTrackId) return;
      const result = runAction(store, () => store.actions.deleteTimelineTrack(timelineActiveTrackId));
      if (result && result.ok) {
        setTimelineSelectedKey(null);
        setTimelineActiveTrackId(null);
      }
    };

    const handleDeleteTimelineRange = () => {
      if (timelineRangeKeys.length === 0) return;
      runAction(store, () => store.actions.deleteTimelineKeys(timelineRangeKeys));
      setTimelineRange(null);
      setTimelineRangeKeys([]);
      setTimelineSelectedKey(null);
    };

    const clearAlignFaces = () => {
      alignFirstFaceRef.current = null;
      setAlignFirstFace((prev) => (prev ? null : prev));
      setAlignSecondFace((prev) => (prev ? null : prev));
      const scene = sceneRef.current;
      if (scene && typeof scene.setAlignFaces === 'function') scene.setAlignFaces(null, null);
    };

    const alignFaceLabel = (face) => {
      if (face === 'b') return translate('align.faceB');
      if (typeof face === 'string' && face.startsWith('s:')) return translate('align.faceSide');
      return translate('align.faceA');
    };
    const alignFaceText = (face) => nameOf(face.partId) + ' · ' + alignFaceLabel(face.face);

    /** 对齐的移动集合：所有选中零件所在根组 + 基准面组；去重。 */
    const collectMovingRootIds = (snapshot, first, targetRootId = null) => {
      const parts = snapshot.parts || {};
      const ids = [];
      const add = (partId) => {
        const rootId = rootPartIdOf(parts, partId);
        if (rootId && parts[rootId] && !ids.includes(rootId)) ids.push(rootId);
      };
      for (const id of Array.isArray(snapshot.selectedPartIds) ? snapshot.selectedPartIds : []) add(id);
      if (first && first.partId) add(first.partId);
      if (targetRootId && ids.includes(targetRootId)) return { ok: false, error: 'target-selected' };
      if (ids.length === 0) return { ok: false, error: 'no-roots' };
      return { ok: true, rootIds: ids };
    };

    const withMovingRoots = (snapshot, base, moving) => {
      if (!base || !base.ok) return base;
      const applied = applyWorldTransformToRoots(snapshot, moving.rootIds, base.worldTransform);
      if (!applied.ok) return applied;
      return { ...base, freeMatrices: applied.freeMatrices, rootIds: moving.rootIds };
    };

    const startAlignAnimation = (result, message, after) => {
      if (!result || !result.ok) {
        setStatus(translate('align.error'));
        return;
      }
      const snapshotNow = store.get() || {};
      const freeMatrices =
        result.freeMatrices ||
        (result.rootId && Array.isArray(result.freeMatrix)
          ? { [result.rootId]: result.freeMatrix }
          : null);
      if (!freeMatrices || Object.keys(freeMatrices).length === 0) {
        setStatus(translate('align.error'));
        return;
      }
      const targetPose = {};
      for (const [rootId, freeMatrix] of Object.entries(freeMatrices)) {
        const part = snapshotNow.parts ? snapshotNow.parts[rootId] : null;
        if (!part) {
          setStatus(translate('align.error'));
          return;
        }
        targetPose[rootId] = {
          foldStep: Number(part.foldStep) || 0,
          freeMatrix,
        };
      }
      alignAnimatingRef.current = true;
      setAlignAnimating(true);
      const commit = () => {
        const entries = Object.entries(freeMatrices).map(([partId, matrix]) => ({ partId, matrix }));
        runAction(store, () => store.actions.setPartsFreeMatrices(entries));
        setStatus(message);
        alignAnimatingRef.current = false;
        setAlignAnimating(false);
        if (typeof after === 'function') after();
      };
      const activeScene = sceneRef.current;
      let animation = null;
      if (activeScene && typeof activeScene.playSnapshotPose === 'function') {
        try {
          if (typeof activeScene.cancelSnapshotAnimation === 'function') activeScene.cancelSnapshotAnimation();
          animation = activeScene.playSnapshotPose(targetPose, 360);
        } catch {
          animation = null;
        }
      }
      if (animation && typeof animation.then === 'function') {
        animation.then(commit).catch(commit);
      } else {
        commit();
      }
    };

    const exitAlign = () => {
      setAlignActive(false);
      if (alignAnimatingRef.current) return;
      clearAlignFaces();
    };

    const handleFacePick = (face) => {
      if (!faceAlignActive || alignAnimatingRef.current) return;
      if (!face || typeof face.partId !== 'string') {
        // 对齐模式下点空白：无论是否已选第一个面，都直接退出对齐模式。
        exitAlign();
        setStatus(translate('status.ready'));
        return;
      }
      const first = alignFirstFaceRef.current;
      if (!first) {
        alignFirstFaceRef.current = face;
        setAlignFirstFace(face);
        setAlignSecondFace((prev) => (prev ? null : prev));
        setStatus(translate('align.firstPicked', { face: alignFaceText(face) }));
        return;
      }
      if (first.partId === face.partId && first.face === face.face) {
        clearAlignFaces();
        setStatus(translate('status.ready'));
        return;
      }
      if (timelinePlaying) stopTimelinePlayback(true);
      const snapshotNow = store.get() || {};
      const firstRoot = rootPartIdOf(snapshotNow.parts || {}, first.partId);
      const secondRoot = rootPartIdOf(snapshotNow.parts || {}, face.partId);
      if (firstRoot === secondRoot) {
        setStatus(translate('align.sameGroup'));
        return;
      }
      const moving = collectMovingRootIds(snapshotNow, first, secondRoot);
      if (!moving.ok) {
        setStatus(translate(moving.error === 'target-selected' ? 'align.targetSelected' : 'align.error'));
        return;
      }
      const base = computeFaceMating(snapshotNow, first, face);
      if (!base || !base.ok) {
        setStatus(translate('align.error'));
        return;
      }
      const result = withMovingRoots(snapshotNow, base, moving);
      if (!result || !result.ok) {
        setStatus(translate('align.error'));
        return;
      }
      setAlignSecondFace(face);
      startAlignAnimation(
        result,
        translate('align.mating', { first: alignFaceText(first), second: alignFaceText(face) }),
        clearAlignFaces,
      );
    };
    alignFacePickRef.current = handleFacePick;

    const handleAlignDirection = (vector, label) => {
      const first = alignFirstFaceRef.current;
      if (!first || alignAnimatingRef.current) return;
      if (timelinePlaying) stopTimelinePlayback(true);
      const snapshotNow = store.get() || {};
      const moving = collectMovingRootIds(snapshotNow, first);
      if (!moving.ok) {
        setStatus(translate('align.error'));
        return;
      }
      const base = computePartAlignment(snapshotNow, first.partId, first.face, vector);
      if (!base || !base.ok) {
        setStatus(translate('align.error'));
        return;
      }
      if (base.angle < 1e-5) {
        setStatus(translate('align.already', { face: alignFaceLabel(first.face), direction: label }));
        return;
      }
      const result = withMovingRoots(snapshotNow, base, moving);
      if (!result || !result.ok) {
        setStatus(translate('align.error'));
        return;
      }
      startAlignAnimation(
        result,
        translate('align.done', { face: alignFaceLabel(first.face), direction: label }),
        clearAlignFaces,
      );
    };

    const handleAlignGround = () => {
      const first = alignFirstFaceRef.current;
      if (!first || alignAnimatingRef.current) return;
      if (timelinePlaying) stopTimelinePlayback(true);
      const snapshotNow = store.get() || {};
      const moving = collectMovingRootIds(snapshotNow, first);
      if (!moving.ok) {
        setStatus(translate('align.error'));
        return;
      }
      const base = computeFaceToGround(snapshotNow, first.partId, first.face);
      if (!base || !base.ok) {
        setStatus(translate('align.error'));
        return;
      }
      const result = withMovingRoots(snapshotNow, base, moving);
      if (!result || !result.ok) {
        setStatus(translate('align.error'));
        return;
      }
      startAlignAnimation(
        result,
        translate('align.groundDone', { face: alignFaceLabel(first.face) }),
        clearAlignFaces,
      );
    };

    const handleTimelineDuration = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setTimelineDuration(next));
    };

    const clampTimelineZoom = (value) =>
      Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, Number(value) || 100));

    const handleTimelineZoomSlider = (value) => {
      const t = Math.min(1, Math.max(0, Number(value) / 100));
      setTimelineZoom(
        clampTimelineZoom(
          TIMELINE_ZOOM_MIN * Math.pow(TIMELINE_ZOOM_MAX / TIMELINE_ZOOM_MIN, t),
        ),
      );
    };

    const handleTimelineZoomStep = (factor) => {
      setTimelineZoom((value) => clampTimelineZoom(value * factor));
    };

    const handleTimelineFit = () => {
      setTimelineZoom(100);
    };

    // 时间轴轨道区 Ctrl/⌘+滚轮缩放：同样不能依赖 React 的 passive onWheel
    React.useEffect(() => {
      const lanes = timelineLaneRef.current;
      if (!lanes) return undefined;
      const onWheel = (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        handleTimelineZoomStep(event.deltaY > 0 ? 1 / 1.25 : 1.25);
      };
      lanes.addEventListener('wheel', onWheel, { passive: false });
      return () => lanes.removeEventListener('wheel', onWheel);
    }, [timelineCollapsed, workspace, isAnimationMode]);

    const jumpTimelineKey = (direction) => {
      const current = timelineTimeRef.current;
      let target = null;
      if (direction < 0) {
        for (let i = timelineKeyTimes.length - 1; i >= 0; i -= 1) {
          if (timelineKeyTimes[i] < current - 1e-3) { target = timelineKeyTimes[i]; break; }
        }
      } else {
        for (const time of timelineKeyTimes) {
          if (time > current + 1e-3) { target = time; break; }
        }
      }
      if (target === null) return;
      if (timelinePlaying) stopTimelinePlayback(true);
      setTimelineSelectedKey(null);
      previewTimelineAt(target);
      commitTimelineAt(target);
    };

    /** 3D 折叠面板：刻度步长（角度，1..90°）。 */
    const handleFoldStepIncrement = (value) => {
      const next = Math.min(90, Math.max(1, Math.round(Number(value))));
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setFoldStepIncrement(next));
    };

    /** 3D 自由旋转吸附步长：0=自由，5/10/30/45/90。 */
    const handleRotationSnapStep = (value) => {
      const next = Number(value);
      if (!ROTATION_SNAP_STEPS.includes(next)) return;
      runAction(store, () => store.actions.setRotationSnapStep(next));
    };
    const handlePickReferenceToggle = () => {
      const next = !pickingReferenceRef.current;
      pickingReferenceRef.current = next;
      setPickingReference(next);
      const scene = sceneRef.current;
      if (scene && typeof scene.setReferencePickMode === 'function') scene.setReferencePickMode(next);
      if (next) setStatus(translate('freeMove.referencePickHint'));
    };

    const handleClearGizmoReference = () => {
      pickingReferenceRef.current = false;
      setPickingReference(false);
      setGizmoReferenceFace(null);
      const scene = sceneRef.current;
      if (scene && typeof scene.setReferencePickMode === 'function') scene.setReferencePickMode(false);
      if (scene && typeof scene.setGizmoReference === 'function') scene.setGizmoReference(null);
      setStatus(translate('freeMove.referenceCleared'));
    };

    // 拾取参考系时 Esc 取消
    React.useEffect(() => {
      if (!pickingReference) return undefined;
      const onKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        pickingReferenceRef.current = false;
        setPickingReference(false);
        const scene = sceneRef.current;
        if (scene && typeof scene.setReferencePickMode === 'function') scene.setReferencePickMode(false);
        setStatus('');
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [pickingReference]);

    // 局部参考系是一次性的：选中集合变化即清空，回到世界参考系
    const gizmoSelectionKey = selectedPartIds.join('|');
    React.useEffect(() => {
      if (!gizmoReferenceFace) return;
      setGizmoReferenceFace(null);
      const scene = sceneRef.current;
      if (scene && typeof scene.setGizmoReference === 'function') scene.setGizmoReference(null);
    }, [gizmoSelectionKey]);

    // 参考零件被删除时自动清空
    React.useEffect(() => {
      if (!gizmoReferenceFace) return;
      if (parts && parts[gizmoReferenceFace.partId]) return;
      setGizmoReferenceFace(null);
      const scene = sceneRef.current;
      if (scene && typeof scene.setGizmoReference === 'function') scene.setGizmoReference(null);
    }, [gizmoReferenceFace, parts]);

    const handleUnbind = (partId) => {
      if (!partId) return;
      runAction(store, () => store.actions.unbind(partId));
    };

    const handleUnbindSelected = () => {
      runAction(store, () => store.actions.unbindSelected());
    };

    /* ---- 多选 / 面板 / 批量选择操作 ---- */
    const handleToggleMultiSelect = () => {
      runAction(store, () => store.actions.setMultiSelect(!multiSelect));
      setPanel('parts');
    };

    const handleSelectedOpacity = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setSelectedOpacity(next));
    };

    const handleSelectedFoldStep = (value) => {
      const next = Math.round(Number(value));
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setSelectedFoldStep(next));
    };

    const handleBumpSelectedFold = (delta) => {
      runAction(store, () => store.actions.bumpSelectedFold(delta));
    };

    /** 左栏行点击：多选/单选、绑定候选（合法父件直接绑定）、隐藏零件不可点。 */
    const handleTreeRowActivate = (partId) => {
      const part = parts[partId];
      if (!part || !isPartVisibleInTree(parts, partId)) return;
      if (mode === 'bindParent') {
        if (!bindCandidateSet.has(partId)) return;
        runAction(store, () => store.actions.bindSelectionTo(partId));
        setPanel('parts');
        return;
      }
      selectPart(partId);
      setPanel('parts');
    };

    /* ---- 参考图面板（panel='reference'） ---- */
    const handleReferenceOnTop = (next) => {
      runAction(store, () => store.actions.setReferenceOnTop(next));
    };

    const handleToggleReferenceVisible = () => {
      runAction(store, () => store.actions.setReferenceVisible(!referenceVisible));
    };

    const handleReferenceOpacity = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setReferenceOpacity(next));
    };

    const handleReferenceScale = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setReferenceScale(next));
    };

    const handleReferenceScalePercent = (value) => {
      const percent = Math.min(1000, Math.max(10, Number(value)));
      if (!Number.isFinite(percent)) return;
      runAction(store, () => store.actions.setReferenceScale(percent / 100));
    };

    const handleReferenceRotation = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setReferenceRotation(next));
    };

    const handleToggleReferenceTrace = () => {
      runAction(store, () => store.actions.setReferenceTraceEnabled(!referenceTraceEnabled));
    };

    const handleReferenceTraceOpacity = (value) => {
      const next = Number(value);
      if (!Number.isFinite(next)) return;
      runAction(store, () => store.actions.setReferenceTraceOpacity(next));
    };

    const handleReferenceReset = () => {
      handleReferenceTransform({ type: 'reset' });
    };

    const handleReferenceUpload = () => {
      handleImportClick();
    };

    /* ---- reference image (PNG/JPEG) editing ---- */
    const referencePlanePoint = (event) => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.planePoint !== 'function') return null;
      const point = safeCall(() => scene.planePoint(event), null);
      return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])
        ? [point[0], point[1]]
        : null;
    };

    const handleToggleReferenceEdit = () => {
      if (view !== '2d') {
        setStatus(translate('reference.only2d'));
        return;
      }
      if (referenceEditActive) {
        referenceDragRef.current = null;
        referencePanRef.current = null;
        runAction(store, () => store.actions.setReferenceEdit(false));
        setPanel('parts');
        return;
      }
      // 参考图编辑期间退出所有 2D 拾取工具，避免透明拖动层与绘制/绑定工具混淆。
      if (mode !== 'select') runAction(store, () => store.actions.setMode('select'));
      runAction(store, () => store.actions.setReferenceEdit(true));
      setPanel('reference');
      setStatus(translate('reference.editHint'));
    };

    const handleOptimizeGuides = () => {
      runAction(store, () => store.actions.optimizeGuideLayer());
    };

    const handleReferenceTransform = (transform) => {
      runAction(store, () => store.actions.transformReference(transform));
    };

    const handleClearReference = () => {
      runAction(store, () => store.actions.clearReference());
      runAction(store, () => store.actions.setReferenceEdit(false));
    };

    const handleReferencePointerDown = (event) => {
      const button = event.button === undefined ? 0 : event.button;
      // 右键 / 中键：不拖参考图，改为平移画布（覆盖层会挡住 scene 的 canvas 事件）。
      if (button === 2 || button === 1) {
        referencePanRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        try {
          if (event.currentTarget && typeof event.currentTarget.setPointerCapture === 'function') {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } catch {
          /* pointer capture is an optimisation only */
        }
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        return;
      }
      if (button !== 0) return;
      const point = referencePlanePoint(event);
      if (!point) return;
      referenceDragRef.current = { pointerId: event.pointerId, last: point };
      try {
        if (event.currentTarget && typeof event.currentTarget.setPointerCapture === 'function') {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      } catch {
        /* pointer capture is an optimisation only */
      }
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
    };

    const handleReferencePointerMove = (event) => {
      const pan = referencePanRef.current;
      if (pan) {
        if (pan.pointerId !== undefined && event.pointerId !== pan.pointerId) return;
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        pan.x = event.clientX;
        pan.y = event.clientY;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
        if (dx === 0 && dy === 0) return;
        const scene = sceneRef.current;
        if (scene && typeof scene.panViewByPixels === 'function') scene.panViewByPixels(dx, dy);
        if (typeof event.preventDefault === 'function') event.preventDefault();
        return;
      }
      const drag = referenceDragRef.current;
      if (!drag) return;
      if (drag.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
      const point = referencePlanePoint(event);
      if (!point) return;
      const dx = point[0] - drag.last[0];
      const dy = point[1] - drag.last[1];
      drag.last = point;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return;
      runAction(store, () => store.actions.transformReference({ type: 'translate', dx, dy }));
    };

    const handleReferencePointerEnd = (event) => {
      const pan = referencePanRef.current;
      const drag = referenceDragRef.current;
      referencePanRef.current = null;
      referenceDragRef.current = null;
      const pointerId = pan ? pan.pointerId : drag ? drag.pointerId : undefined;
      if (!pan && !drag) return;
      try {
        if (event.currentTarget && typeof event.currentTarget.releasePointerCapture === 'function' && pointerId !== undefined) {
          event.currentTarget.releasePointerCapture(pointerId);
        }
      } catch {
        /* already released */
      }
    };

    /* ---- toolbar ---- */
    const toolButton = (key, labelKey, onClick, options = {}) =>
      h(ToolButton, {
        key,
        label: translate(labelKey),
        title: options.title || translate(labelKey),
        onClick,
        active: options.active,
        disabled: options.disabled,
        danger: options.danger,
      });


    const fileMenuButton = h(
      'div',
      { className: 'pfd-file-menu-wrap', ref: fileMenuRef },
      h(
        'button',
        {
          type: 'button',
          className: 'pfd-btn pfd-file-menu-trigger' + (fileMenuOpen ? ' pfd-btn--active' : ''),
          onClick: () => {
            setFileMenuOpen((prev) => {
              if (!prev && fileMenuRef.current) {
                const rect = fileMenuRef.current.getBoundingClientRect();
                const menuWidth = 236;
                const menuMaxHeight = Math.min(Math.round(window.innerHeight * 0.7), 520);
                const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
                let top = rect.bottom + 7;
                if (top + menuMaxHeight > window.innerHeight - 8) {
                  top = Math.max(8, rect.top - menuMaxHeight - 7);
                }
                setFileMenuPos({ left, top });
              }
              return !prev;
            });
          },
          'aria-haspopup': 'menu',
          'aria-expanded': fileMenuOpen ? 'true' : 'false',
        },
        translate('menu.file'),
        h('span', { className: 'pfd-file-menu-caret', 'aria-hidden': 'true' }, h(ChevronIcon, { size: 12 })),
      ),
      fileMenuOpen
        ? h(
            'div',
            {
              className: 'pfd-file-menu',
              role: 'menu',
              style: { left: fileMenuPos.left, top: fileMenuPos.top },
            },
            h(
              'button',
              { type: 'button', role: 'menuitem', onClick: () => handleFileMenuAction(handleRequestNewProject) },
              translate(singleProjectMode ? 'file.resetCurrent' : 'tool.new'),
            ),
            !singleProjectMode
              ? h(
                  'button',
                  { type: 'button', role: 'menuitem', onClick: () => handleFileMenuAction(handleRequestSaveAsProject) },
                  translate('file.saveAs'),
                )
              : null,
            h(
              'button',
              { type: 'button', role: 'menuitem', onClick: () => handleFileMenuAction(handleSave) },
              translate('tool.save'),
            ),
            singleProjectMode
              ? h('div', { className: 'pfd-file-menu-sep', 'aria-hidden': 'true' })
              : null,
            singleProjectMode
              ? h('div', { className: 'pfd-file-menu-label' }, translate('file.currentProjectLabel'))
              : null,
            singleProjectMode
              ? h('div', { className: 'pfd-file-menu-current' }, projectName || translate('file.currentProjectLabel'))
              : null,
            !singleProjectMode && storageProjects.length > 0
              ? h('div', { className: 'pfd-file-menu-sep', 'aria-hidden': 'true' })
              : null,
            !singleProjectMode && storageProjects.length > 0
              ? h('div', { className: 'pfd-file-menu-label' }, translate('file.projects'))
              : null,
            ...(singleProjectMode ? [] : recentProjects.map((project) =>
              h(
                'button',
                {
                  key: 'project-' + project.id,
                  type: 'button',
                  role: 'menuitem',
                  className:
                    'pfd-file-menu-project' +
                    (project.id === currentProjectId ? ' pfd-file-menu-project--active' : ''),
                  style: { color: 'inherit' },
                  onClick: () => {
                    if (project.id === currentProjectId) {
                      setFileMenuOpen(false);
                      return;
                    }
                    Promise.resolve(activateStoredProject(project.id)).then((ok) => {
                      if (!ok) return;
                      setFileMenuOpen(false);
                      window.location.reload();
                    });
                  },
                },
                h('span', { className: 'pfd-file-menu-project-name' }, project.name || '本地项目'),
                h('span', { className: 'pfd-file-menu-project-meta' }, 'r' + project.revision + ' · ' + formatProjectWhen(project)),
              ),
            )),
            !singleProjectMode && storageProjects.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    role: 'menuitem',
                    className: 'pfd-file-menu-more',
                    onClick: () => {
                      setProjectsQuery('');
                      setProjectsModalOpen(true);
                      setFileMenuOpen(false);
                    },
                  },
                  translate('file.moreProjects'),
                )
              : null,
            h('div', { className: 'pfd-file-menu-sep', 'aria-hidden': 'true' }),
            h('div', { className: 'pfd-file-menu-label' }, translate('fdm.group')),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                disabled: fdmBusy !== null,
                onClick: handleExportFdm,
              },
              translate(fdmBusy === 'export' ? 'fdm.exporting' : 'fdm.export'),
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                disabled: fdmBusy !== null,
                onClick: handleImportFdmPick,
              },
              translate(fdmBusy === 'import' ? 'fdm.importing' : 'fdm.import'),
            ),
            h('div', { className: 'pfd-file-menu-sep', 'aria-hidden': 'true' }),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                onClick: () => {
                  setFileMenuOpen(false);
                  setGlobalMenuOpen(true);
                },
              },
              translate('global.settings'),
            ),
          )
        : null,
    );

    const toolbar = h(
      'header',
      { className: 'pfd-toolbar', role: 'toolbar', 'aria-label': translate('app.title') },
      h(
        'div',
        { className: 'pfd-brand', title: translate('app.fullName'), 'aria-label': translate('app.fullName') },
        h(
          'button',
          {
            type: 'button',
            className: 'pfd-brand-logo pfd-brand-logo--button',
            title: translate('about.open'),
            'aria-label': translate('about.open'),
            onClick: () => setAboutOpen(true),
          },
          h(
            'svg',
            { className: 'pfd-logo', viewBox: '110 140 1160 500', role: 'img', focusable: 'false' },
            FOLDEMORE_LOGO_SHAPES.map(([tag, attrs], index) => h(tag, { key: index, ...attrs })),
          ),
        ),
        h(
          'span',
          { className: 'pfd-brand-copy' },
          h('span', { className: 'pfd-slogan' }, translate('app.slogan')),
          h(
            'span',
            { className: 'pfd-version' },
            'v' + APP_VERSION,
            ' · ',
            h(
              'span',
              {
                className: 'pfd-version-mode ' + (singleProjectMode
                  ? 'pfd-version-mode--static'
                  : 'pfd-version-mode--backend'),
              },
              translate(singleProjectMode ? 'app.mode.static' : 'app.mode.backend'),
            ),
          ),
        ),
      ),
      h(
        'div',
        { className: 'pfd-tabs', role: 'tablist', 'aria-label': translate('view.switch') },
        h(
          'button',
          {
            key: 'tab-drawing',
            type: 'button',
            role: 'tab',
            className: 'pfd-tab' + (workspace === 'drawing' ? ' pfd-tab--active' : ''),
            'aria-selected': workspace === 'drawing' ? 'true' : 'false',
            onClick: () => switchWorkspace('drawing'),
          },
          translate('workspace.drawing'),
        ),
        h(
          'button',
          {
            key: 'tab-free',
            type: 'button',
            role: 'tab',
            className: 'pfd-tab' + (workspace === 'free' ? ' pfd-tab--active' : ''),
            'aria-selected': workspace === 'free' ? 'true' : 'false',
            onClick: () => switchWorkspace('free'),
          },
          translate('workspace.free'),
        ),
        h(
          'button',
          {
            key: 'tab-animation',
            type: 'button',
            role: 'tab',
            className: 'pfd-tab' + (workspace === 'animation' ? ' pfd-tab--active' : ''),
            'aria-selected': workspace === 'animation' ? 'true' : 'false',
            onClick: () => switchWorkspace('animation'),
          },
          translate('workspace.animation'),
        ),
      ),
      h(
        'div',
        { className: 'pfd-right-cluster' },
      h(
        'div',
        { className: 'pfd-project-title', title: projectName },
        h(
          'button',
          {
            type: 'button',
            className: 'pfd-project-title-btn',
            title: translate('file.renameHint'),
            'aria-label': translate('file.renameHint'),
            onClick: handleStartRenameProject,
          },
          translate('file.currentProject', { name: projectName || '未命名项目' }),
        ),
      ),
      h(
        'div',
        { className: 'pfd-group pfd-history-group', role: 'group', 'aria-label': translate('history.group') },
        toolButton('history-undo', 'history.undo', handleUndo, {
          disabled: !historyStatus.canUndo,
          title: translate('history.undoHint'),
        }),
        toolButton('history-redo', 'history.redo', handleRedo, {
          disabled: !historyStatus.canRedo,
          title: translate('history.redoHint'),
        }),
      ),
      h(
        'div',
        { className: 'pfd-group pfd-file-group', role: 'group' },
        fileMenuButton,
      ),
      ),
      h('input', {
        key: 'file-input',
        ref: fileInputRef,
        className: 'pfd-file-input',
        type: 'file',
        accept: '.svg,image/svg+xml,.png,image/png,.jpg,.jpeg,image/jpeg',
        tabIndex: -1,
        'aria-hidden': 'true',
        onChange: handleFileChange,
      }),
    );

    /* ---- left part tree ---- */
    const treeNodes = treeRows.map(({ id, depth, hasChildren, collapsed }) => {
      const part = parts[id] || {};
      // 眼睛仍表示「自己的开关」；inheritedHidden = 自己被关掉之外，祖先也被关掉。
      const ownVisible = part.visible !== false;
      const visible = isPartVisibleInTree(parts, id);
      const inheritedHidden = ownVisible && !visible;
      const selected = selectedIdSet.has(id);
      const isolated = isolateIdSet.has(id);
      const dimmed = isolatePartIds.length > 0 && !isolated;
      const bindDisabled = mode === 'bindParent' && !bindCandidateSet.has(id);
      const hingeOn = typeof part.hingeEdgeId === 'string' && part.hingeEdgeId !== '';
      const parentId =
        typeof part.parentId === 'string' && parts[part.parentId] ? part.parentId : null;
      const partFold = Number(part.foldStep);
      const angle = Number.isFinite(partFold) && partFold !== 0 ? foldAngleLabel(partFold, globalStep) : '';
      const rowTitle =
        nameOf(id) +
        ' \u00b7 ' +
        (hingeOn ? translate('tree.hingeOn') : translate('tree.hingeOff')) +
        (ownVisible ? '' : ' \u00b7 ' + translate('tree.hidden')) +
        (inheritedHidden ? ' \u00b7 ' + translate('tree.inheritedHidden') : '') +
        (bindDisabled ? ' \u00b7 ' + translate('bind.disabledRow') : '');

      return h(
        'div',
        {
          key: id,
          role: 'treeitem',
          tabIndex: visible ? 0 : -1,
          'aria-level': depth + 1,
          'aria-selected': selected ? 'true' : 'false',
          'aria-disabled': !visible || bindDisabled ? 'true' : undefined,
          className:
            'pfd-tree-item' +
            (selected ? ' pfd-tree-item--active' : '') +
            (dimmed ? ' pfd-tree-item--dim' : '') +
            (ownVisible ? '' : ' pfd-tree-item--hidden') +
            (inheritedHidden ? ' pfd-tree-item--inherited-hidden' : '') +
            (bindDisabled ? ' pfd-tree-item--bind-disabled' : '') +
            (hasChildren ? ' pfd-tree-item--root' : ''),
          style: { paddingLeft: 4 + depth * 14 },
          title: rowTitle,
          onClick: visible ? () => handleTreeRowActivate(id) : undefined,
          onContextMenu: visible ? (event) => handleTreeRowContextMenu(event, id) : undefined,
          onKeyDown: (event) => {
            if (event.target !== event.currentTarget) return;
            if (!visible) return;
            if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
              event.preventDefault();
              handleTreeRowActivate(id);
            }
          },
        },
        hasChildren
          ? h(
              'button',
              {
                key: 'collapse',
                type: 'button',
                className: 'pfd-tree-toggle' + (collapsed ? ' pfd-tree-toggle--collapsed' : ''),
                title: collapsed ? translate('tree.expand') : translate('tree.collapse'),
                'aria-label': collapsed ? translate('tree.expand') : translate('tree.collapse'),
                'aria-expanded': collapsed ? 'false' : 'true',
                onClick: (event) => {
                  event.stopPropagation();
                  toggleTreeCollapse(id);
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
                    event.stopPropagation();
                    event.preventDefault();
                    toggleTreeCollapse(id);
                  }
                },
              },
              h(ChevronIcon, { size: 11, direction: collapsed ? 'right' : 'down' }),
            )
          : h('span', { key: 'collapse-spacer', className: 'pfd-tree-toggle-spacer', 'aria-hidden': 'true' }),
        h(
          'button',
          {
            key: 'eye',
            type: 'button',
            className: 'pfd-eye-btn' + (ownVisible ? '' : ' pfd-eye-btn--off'),
            title: (ownVisible ? translate('tree.hide') : translate('tree.show')) +
              (inheritedHidden ? ' · ' + translate('tree.inheritedHidden') : ''),
            'aria-label': ownVisible ? translate('tree.hide') : translate('tree.show'),
            'aria-pressed': ownVisible ? 'true' : 'false',
            onClick: (event) => {
              event.stopPropagation();
              handleTogglePartVisible(id);
            },
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
                event.stopPropagation();
              }
            },
          },
          h(EyeIcon, { open: ownVisible }),
        ),
        h('span', { className: 'pfd-tree-name' }, nameOf(id)),
        hasChildren
          ? h('span', { className: 'pfd-badge pfd-badge--group' }, translate('tree.rootBadge'))
          : null,
        h('span', {
          className: 'pfd-dot' + (hingeOn ? ' pfd-dot--on' : ''),
          'aria-hidden': 'true',
          title: hingeOn ? translate('tree.hingeOn') : translate('tree.hingeOff'),
        }),
        parentId
          ? h(
              'span',
              { className: 'pfd-tree-parent', title: translate('tree.parent', { name: nameOf(parentId) }) },
              '\u21b3 ' + nameOf(parentId),
            )
          : null,
        isolated
          ? h('span', { className: 'pfd-badge pfd-badge--isolate' }, translate('tree.isolated'))
          : null,
        avoidedParts[id]
          ? h('span', { className: 'pfd-badge pfd-badge--avoid' }, translate('tree.avoided'))
          : null,
        angle ? h('span', { className: 'pfd-tree-angle' }, angle) : null,
      );
    });

    const hingeListNode = h(
      'div',
      { className: 'pfd-hinge-list pfd-hinge-list--panel', role: 'list', 'aria-label': translate('hinges.title') },
      hingeRows.length === 0
        ? h('div', { className: 'pfd-empty-panel pfd-empty-panel--small' }, translate('hinges.empty'))
        : hingeRows.map((row) =>
            h(
              'button',
              {
                key: row.id,
                type: 'button',
                role: 'listitem',
                className:
                  'pfd-hinge-row' +
                  (row.selected ? ' pfd-hinge-row--active' : '') +
                  (row.visible ? '' : ' pfd-hinge-row--hidden'),
                style: { paddingLeft: 7 + row.depth * 12 },
                title: row.edgeId + ' · ' + nameOf(row.parentId) + '-' + nameOf(row.childId),
                disabled: !row.visible,
                onClick: () => handleSelectHinge(row.parentId, row.childId),
              },
              h('span', { className: 'pfd-hinge-id' }, row.edgeId),
              h(
                'span',
                { className: 'pfd-hinge-pair' },
                row.parentId ? nameOf(row.parentId) + '-' + nameOf(row.childId) : '— ' + nameOf(row.childId),
              ),
            ),
          ),
    );

    const multiSelectToggle = h(Switch, {
      checked: multiSelect,
      onChange: () => handleToggleMultiSelect(),
      label: translate('selection.multi'),
      title: multiSelect ? translate('selection.multiOn') : translate('selection.multiOff'),
    });

    const leftSidebar = h(
      'aside',
      { className: 'pfd-sidebar pfd-sidebar--left', style: { '--pfd-left-width': leftPanelWidth + 'px' } },
      h(
        'div',
        { className: 'pfd-panel-body pfd-panel-body--stack' },
        h(
          InspectorSection,
          {
            id: 'left-parts',
            title: translate('sidebar.parts'),
            hint: String(partCount),
            accessory: multiSelectToggle,
            collapsed: isSectionCollapsed('left-parts', 'left'),
            onToggle: () => toggleSection('left-parts', 'left'),
          },
          isEmpty
            ? h('div', { className: 'pfd-empty-panel' }, translate('sidebar.empty'))
            : h('div', { className: 'pfd-tree', role: 'tree' }, treeNodes),
        ),
        h(
          InspectorSection,
          {
            id: 'left-hinges',
            title: translate('hinges.title'),
            hint: hingeRows.length > 0 ? String(hingeRows.length) : null,
            collapsed: isSectionCollapsed('left-hinges', 'left'),
            onToggle: () => toggleSection('left-hinges', 'left'),
          },
          hingeListNode,
        ),
      ),
      h(
        'div',
        {
          className: 'pfd-side-handle pfd-side-handle--left',
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': translate('layout.resizeLeft'),
          title: translate('layout.collapseLeft'),
          tabIndex: 0,
          onPointerDown: (event) => handlePanelHandleStart('left', event),
          onKeyDown: (event) => handlePanelHandleKey('left', event),
        },
        h('span', { className: 'pfd-side-handle-grip', 'aria-hidden': 'true' }),
      ),
    );
    const textureOverlay = (() => {
      const scene = sceneRef.current;
      if (!scene || typeof scene.project2D !== 'function' || !textureEditingActive) {
        return null;
      }
      const face = textureFace === 'b' ? 'b' : 'a';
      const data = textureState.faces ? textureState.faces[face] : null;
      if (!data || !data.assetId || !textureBounds) return null;
      const project = (point) => {
        const display = textureFaceDisplayPoint(face, point);
        return display ? scene.project2D(display) : null;
      };
      const t = data.transform || { cx: 0, cy: 0, scale: 1, angle: 0 };
      const w = Math.max(1, Number(data.imageWidth) * Number(t.scale));
      const hgt = Math.max(1, Number(data.imageHeight) * Number(t.scale));
      const c = Math.cos(Number(t.angle) || 0);
      const sn = Math.sin(Number(t.angle) || 0);
      const local = [
        [-w / 2, -hgt / 2],
        [w / 2, -hgt / 2],
        [w / 2, hgt / 2],
        [-w / 2, hgt / 2],
      ];
      const corners = local.map(([x, y]) => {
        const facePoint = [t.cx + c * x - sn * y, t.cy + sn * x + c * y];
        const screen = project(facePoint);
        return screen ? { x: screen.x, y: screen.y, facePoint } : null;
      }).filter(Boolean);
      if (corners.length !== 4) return null;
      const pins = Array.isArray(data.pins) ? data.pins : [];
      let image = null;
      if (textureFullPreviewUrl) {
        // 屏幕 Y 向下，而面坐标 Y 向上；完整预览必须把图片顶部映射到投影四边形的上边。
        // 同时应用左右/上下镜像，保证预览与实际合成贴图方向一致。
        const p0 = corners[0];
        const p1 = corners[1];
        const p2 = corners[2];
        const p3 = corners[3];
        const flipX = t.flipX === true;
        const flipY = t.flipY === true;
        const tl = flipX && flipY ? p1 : flipX ? p2 : flipY ? p0 : p3;
        const tr = flipX && flipY ? p0 : flipX ? p3 : flipY ? p1 : p2;
        const bl = flipX && flipY ? p2 : flipX ? p1 : flipY ? p3 : p0;
        const a = (tr.x - tl.x) / w;
        const b = (tr.y - tl.y) / w;
        const c = (bl.x - tl.x) / hgt;
        const d = (bl.y - tl.y) / hgt;
        image = {
          href: textureFullPreviewUrl,
          width: w,
          height: hgt,
          matrix: `matrix(${a.toFixed(6)},${b.toFixed(6)},${c.toFixed(6)},${d.toFixed(6)},${tl.x.toFixed(3)},${tl.y.toFixed(3)})`,
        };
      }
      return {
        face,
        corners,
        image,
        pins: pins.map((pin, index) => {
          const pinFace = pin.target;
          const screen = project(pinFace);
          return screen ? { index, x: screen.x, y: screen.y } : null;
        }).filter(Boolean),
      };
    })();

    // 贴图编辑层的滚轮缩放：React 的 onWheel 在根节点上被注册为 passive，
    // 在里面调 preventDefault 会报 "Unable to preventDefault inside passive event listener"。
    // 这里改用原生非 passive 监听。
    const textureLayerActive = !!textureOverlay;
    React.useEffect(() => {
      const layer = textureLayerRef.current;
      if (!layer) return undefined;
      const onWheel = (event) => {
        const scene = sceneRef.current;
        if (!scene || typeof scene.zoomAt !== 'function') return;
        const changed = scene.zoomAt(event.clientX, event.clientY, event.deltaY, event.deltaMode);
        if (changed) event.preventDefault();
      };
      layer.addEventListener('wheel', onWheel, { passive: false });
      return () => layer.removeEventListener('wheel', onWheel);
    }, [textureLayerActive]);

    // 参考图编辑层的滚轮缩放：覆盖层挡住 canvas，同样改用非 passive 原生监听。
    React.useEffect(() => {
      const layer = referenceLayerRef.current;
      if (!layer) return undefined;
      const onWheel = (event) => {
        const scene = sceneRef.current;
        if (!scene || typeof scene.zoomAt !== 'function') return;
        const changed = scene.zoomAt(event.clientX, event.clientY, event.deltaY, event.deltaMode);
        if (changed) event.preventDefault();
      };
      layer.addEventListener('wheel', onWheel, { passive: false });
      return () => layer.removeEventListener('wheel', onWheel);
    }, [referenceEditActive]);

    /* ---- 2D vertical tool rail ---- */
    const toolRail = workspace === 'drawing'
      ? h(
          'div',
          { className: 'pfd-tool-rail', role: 'toolbar', 'aria-label': translate('tool.group') },
          h(ToolButton, {
            key: 'rail-draw',
            className: 'pfd-rail-btn',
            icon: h(DrawIcon, { size: 18 }),
            label: translate('tool.draw'),
            title: selectedPartIds.length > 1
              ? translate('draw.multiDisabled')
              : translate('tool.draw') + ' · ' + translate('draw.sub.' + activeDrawSubTool),
            active: drawToolActive,
            disabled: selectedPartIds.length > 1,
            onClick: () => {
              if (selectedPartIds.length > 1) {
                setStatus(translate('draw.multiDisabled'));
                return;
              }
              if (drawToolActive) {
                setMode('select');
                return;
              }
              setMode(selectedPartIds.length === 1 ? 'edit' : sketchMode);
              setPanel('draw');
            },
          }),
          h('div', { key: 'rail-sep', className: 'pfd-tool-rail-divider', 'aria-hidden': 'true' }),
          h(ToolButton, {
            key: 'rail-calibrate',
            className: 'pfd-rail-btn',
            icon: h(CalibrateIcon, { size: 18 }),
            label: translate('tool.calibrate'),
            title: translate('calibration.hint'),
            active: mode === 'calibrate',
            onClick: handleCalibrationTool,
          }),
          h(ToolButton, {
            key: 'rail-measure',
            className: 'pfd-rail-btn',
            icon: h(MeasureIcon, { size: 18 }),
            label: translate('tool.measure'),
            title: translate('tool.measureHint'),
            active: mode === 'measure',
            onClick: handleMeasureTool,
          }),
          h(ToolButton, {
            key: 'rail-fit',
            className: 'pfd-rail-btn',
            icon: h(FitIcon, { size: 18 }),
            label: translate('tool.autoCanvas'),
            title: translate('tool.autoCanvasHint'),
            onClick: fitSceneView,
          }),
        )
      : null;

    /* ---- canvas ---- */
    const canvas = h(
      'div',
      {
        className: 'pfd-canvas' + (faceAlignActive ? ' pfd-canvas--face-align' : ''),
        ref: containerRef,
        onContextMenu: handleCanvasContextMenu,
      },
      toolRail,
      leftPanelCollapsed
        ? h(
            'button',
            {
              type: 'button',
              className: 'pfd-canvas-edge pfd-canvas-edge--left pfd-canvas-edge--grip',
              title: translate('layout.expandLeft'),
              'aria-label': translate('layout.expandLeft'),
              onClick: () => setLeftPanelCollapsed(false),
            },
            h('span', { className: 'pfd-canvas-edge-grip', 'aria-hidden': 'true' }),
          )
        : null,
      rightPanelCollapsed
        ? h(
            'button',
            {
              type: 'button',
              className: 'pfd-canvas-edge pfd-canvas-edge--right pfd-canvas-edge--grip',
              title: translate('layout.expandRight'),
              'aria-label': translate('layout.expandRight'),
              onClick: () => setRightPanelCollapsed(false),
            },
            h('span', { className: 'pfd-canvas-edge-grip', 'aria-hidden': 'true' }),
          )
        : null,
      h(
        'div',
        { className: 'pfd-canvas-tools' },
        h(
          'button',
          {
            key: 'grid',
            type: 'button',
            className: 'pfd-btn pfd-canvas-toggle' + (showGrid ? ' pfd-btn--active' : ''),
            onClick: handleToggleGrid,
            title: translate('canvas.grid'),
            'aria-label': translate('canvas.grid'),
            'aria-pressed': showGrid ? 'true' : 'false',
          },
          h('span', { className: 'pfd-canvas-toggle-icon' }, h(GridIcon, { size: 14 })),
          h('span', { className: 'pfd-canvas-toggle-label' }, translate('canvas.grid')),
        ),
        view === '3d'
          ? h(
              'button',
              {
                key: 'texture-mode',
                type: 'button',
                className: 'pfd-btn pfd-canvas-toggle' + (textureMode ? ' pfd-btn--active' : ''),
                onClick: handleTextureMode,
                disabled: !hasAnyTexture,
                title: hasAnyTexture ? translate('texture.modeHint') : translate('texture.noTexture'),
                'aria-label': translate('texture.mode'),
                'aria-pressed': textureMode ? 'true' : 'false',
              },
              h('span', { className: 'pfd-canvas-toggle-label' }, translate('texture.mode')),
            )
          : null,
        isAnimationMode
          ? h(
          'button',
          {
            key: 'viewfinder',
            type: 'button',
            className: 'pfd-btn pfd-canvas-toggle' + (viewfinderOn ? ' pfd-btn--active' : ''),
            onClick: () => setViewfinderOn((value) => !value),
            title: translate('canvas.viewfinder'),
            'aria-label': translate('canvas.viewfinder'),
            'aria-pressed': viewfinderOn ? 'true' : 'false',
          },
          h('span', { className: 'pfd-canvas-toggle-icon' }, h(ViewfinderIcon, { size: 14 })),
          h('span', { className: 'pfd-canvas-toggle-label' }, translate('canvas.viewfinder')),
        )
          : null,
        isAnimationMode
          ? null
          : h(
          'button',
          {
            key: 'isolate-canvas',
            type: 'button',
            className: 'pfd-btn pfd-canvas-toggle' + (selectionIsIsolated ? ' pfd-btn--active' : ''),
            onClick: handleIsolate,
            disabled: selectedCount === 0,
            title: selectionIsIsolated ? translate('props.unisolate') : translate('props.isolate'),
            'aria-label': selectionIsIsolated ? translate('props.unisolate') : translate('props.isolate'),
            'aria-pressed': selectionIsIsolated ? 'true' : 'false',
          },
          h(
            'span',
            { className: 'pfd-canvas-toggle-label' },
            selectionIsIsolated ? translate('props.unisolate') : translate('props.isolate'),
          ),
        ),
        (workspace === 'free' || workspace === 'animation') && view === '3d'
          ? h(
              'button',
              {
                key: 'world-center',
                type: 'button',
                className: 'pfd-btn pfd-canvas-toggle' + (worldCenterMode ? ' pfd-btn--active' : ''),
                onClick: handleToggleWorldCenter,
                title: translate('canvas.resetCenterHint'),
                'aria-label': translate('canvas.resetCenter'),
                'aria-pressed': worldCenterMode ? 'true' : 'false',
              },
              h('span', { className: 'pfd-canvas-toggle-label' }, translate('canvas.resetCenter')),
            )
          : null,
        view === '2d'
          ? h(
              'button',
              {
                key: 'reference-edit',
                type: 'button',
                className: 'pfd-btn pfd-canvas-toggle' + (referenceEditActive ? ' pfd-btn--active' : ''),
                onClick: handleToggleReferenceEdit,
                title: translate('canvas.referenceEdit'),
                'aria-label': translate('canvas.referenceEdit'),
                'aria-pressed': referenceEditActive ? 'true' : 'false',
              },
              h('span', { className: 'pfd-canvas-toggle-icon' }, h(ReferenceIcon, { size: 14 })),
              h(
                'span',
                { className: 'pfd-canvas-toggle-label' },
                translate('canvas.referenceEdit'),
              ),
            )
          : null,
      ),
      view === '2d'
        ? h(
            'button',
            {
              type: 'button',
              className: 'pfd-face-badge pfd-face-badge--' + textureFace,
              title: translate(textureFace === 'b' ? 'faceBadge.bHint' : 'faceBadge.aHint'),
              'aria-label': translate('faceBadge.toggle'),
              onClick: (event) => {
                event.stopPropagation();
                setTextureFace((previous) => (previous === 'b' ? 'a' : 'b'));
              },
            },
            h('span', { className: 'pfd-face-badge-label' }, textureFace === 'b' ? 'B' : 'A'),
          )
        : null,
      isAnimationMode && viewfinderOn
        ? h(
            'div',
            { className: 'pfd-viewfinder-settings', role: 'group', 'aria-label': translate('canvas.viewfinder') },
            h('div', { className: 'pfd-viewfinder-settings-title' }, translate('canvas.viewfinder')),
            h('div', { className: 'pfd-viewfinder-settings-row' },
              h('span', null, translate('viewfinder.ratio')),
              h('div', { className: 'pfd-viewfinder-ratios' },
                VIEWFINDER_RATIOS.map((item) =>
                  h(
                    'button',
                    {
                      key: item.key,
                      type: 'button',
                      className: 'pfd-viewfinder-ratio' + (viewfinderRatio === item.key ? ' pfd-viewfinder-ratio--active' : ''),
                      onClick: () => setViewfinderRatio(item.key),
                      'aria-pressed': viewfinderRatio === item.key ? 'true' : 'false',
                    },
                    item.key,
                  ),
                ),
              ),
            ),
            h('label', { className: 'pfd-viewfinder-settings-row pfd-viewfinder-scale' },
              h('span', null, translate('viewfinder.size')),
              h('input', {
                type: 'range',
                min: 30,
                max: 100,
                step: 0.5,
                value: viewfinderScaleValue,
                onChange: (event) => setViewfinderScale(Number(event.target.value)),
                'aria-label': translate('viewfinder.size'),
              }),
              h('span', { className: 'pfd-viewfinder-scale-value' }, viewfinderScaleLabel),
            ),
            h('div', { className: 'pfd-viewfinder-hint' }, translate('viewfinder.hint')),
          )
        : null,
      isAnimationMode && viewfinderOn && viewfinderFrameW > 0 && viewfinderFrameH > 0
        ? h(
            'div',
            { className: 'pfd-viewfinder', 'aria-hidden': 'true' },
            h('div', {
              className: 'pfd-viewfinder-frame',
              style: { width: viewfinderFrameW, height: viewfinderFrameH },
            }),
          )
        : null,
      textureOverlay
        ? h(
            'div',
            {
              className: 'pfd-texture-edit-layer',
              ref: textureLayerRef,
              'data-tick': textureOverlayTick,
              onPointerDown: handleTextureOverlayPointerDown,
              onPointerMove: handleTextureOverlayPointerMove,
              onContextMenu: (event) => event.preventDefault(),
              onPointerUp: handleTextureOverlayPointerUp,
              onPointerCancel: handleTextureOverlayPointerUp,
              onLostPointerCapture: handleTextureOverlayPointerUp,
            },
            h(
              'svg',
              { className: 'pfd-texture-edit-outline', 'aria-hidden': 'true' },
              textureOverlay.image
                ? h('image', {
                    href: textureOverlay.image.href,
                    x: 0,
                    y: 0,
                    width: textureOverlay.image.width,
                    height: textureOverlay.image.height,
                    transform: textureOverlay.image.matrix,
                    preserveAspectRatio: 'none',
                    opacity: '0.32',
                  })
                : null,
              h('polygon', {
                points: textureOverlay.corners.map((corner) => `${corner.x.toFixed(2)},${corner.y.toFixed(2)}`).join(' '),
              }),
            ),
            textureOverlay.pins.length < 2 ? textureOverlay.corners.map((corner, index) =>
              h('button', {
                key: 'texture-scale-' + index,
                type: 'button',
                className: 'pfd-texture-scale-handle',
                style: { left: corner.x + 'px', top: corner.y + 'px' },
                title: translate('texture.scaleHandle'),
                'aria-label': translate('texture.scaleHandle'),
                onPointerDown: (event) => handleTextureScalePointerDown(event, index),
              }),
            ) : null,
            textureOverlay.pins.map((pin) =>
              h(
                'button',
                {
                  key: 'texture-pin-target-' + pin.index,
                  type: 'button',
                  className: 'pfd-texture-pin-target' + (texturePinsLocked ? ' pfd-texture-pin-target--locked' : ''),
                  style: { left: pin.x + 'px', top: pin.y + 'px' },
                  title: translate('texture.dragPin'),
                  'aria-label': translate('texture.dragPin') + ' ' + (pin.index + 1),
                  onPointerDown: (event) => handleTexturePinPointerDown(event, pin.index),
                },
                h('span', { className: 'pfd-texture-pin-cross', 'aria-hidden': 'true' }),
              ),
            ),
          )
        : null,
      referenceEditActive
        ? h(
            'div',
            {
              ref: referenceLayerRef,
              // 校准时让点击穿过覆盖层落到画布上取两点（此时不拖动参考图）。
              className: 'pfd-reference-layer' + (mode === 'calibrate' ? ' pfd-reference-layer--passive' : ''),
              'aria-label': translate('reference.dragHint'),
              onContextMenu: (event) => event.preventDefault(),
              onPointerDown: handleReferencePointerDown,
              onPointerMove: handleReferencePointerMove,
              onPointerUp: handleReferencePointerEnd,
              onPointerCancel: handleReferencePointerEnd,
              onLostPointerCapture: handleReferencePointerEnd,
            },
            h('div', { className: 'pfd-reference-hint' }, translate('reference.dragHint')),
          )
        : null,
      referenceMissing
        ? h(
            'div',
            { className: 'pfd-reference-missing', role: 'status' },
            translate('reference.missing', { name: referenceMeta.name }),
          )
        : null,
      (hoverPartId || selectedPartId)
        ? h(
            'div',
            { className: 'pfd-hover-name', 'aria-hidden': 'true' },
            translate('canvas.hoverPart', { name: nameOf(hoverPartId || selectedPartId) }),
          )
        : null,
      h(
        'div',
        { className: 'pfd-legend', 'aria-hidden': 'true' },
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', { className: 'pfd-swatch pfd-swatch--a', style: { background: colors.a } }),
          translate('legend.a'),
        ),
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', { className: 'pfd-swatch pfd-swatch--b', style: { background: colors.b } }),
          translate('legend.b'),
        ),
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', { className: 'pfd-swatch pfd-swatch--side', style: { background: colors.side } }),
          translate('legend.side'),
        ),
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', { className: 'pfd-swatch pfd-swatch--hinge' }),
          translate('legend.hinge'),
        ),
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', { className: 'pfd-swatch pfd-swatch--normal' }),
          translate('legend.normal'),
        ),
        h(
          'span',
          { className: 'pfd-legend-item' },
          h('span', {
            className: 'pfd-swatch pfd-swatch--outline',
            style: { background: uiColors.selection },
          }),
          translate('legend.outline'),
        ),
      ),
      isDrawing && !referenceEditActive
        ? h('div', { className: 'pfd-hint' }, translate('draw.hint'))
        : null,
      canvasEmptyHint && !sceneError
        ? h(
            'div',
            { className: 'pfd-overlay' },
            h(
              'div',
              { className: 'pfd-empty' },
              h('span', { className: 'pfd-empty-icon' }, h(SidebarIcon, { size: 40 })),
              h('span', { className: 'pfd-empty-text' }, translate('canvas.empty')),
            ),
          )
        : null,
      sceneError
        ? h(
            'div',
            { className: 'pfd-overlay pfd-overlay--error' },
            h(
              'div',
              { className: 'pfd-empty' },
              h('span', { className: 'pfd-empty-icon' }, h(SidebarIcon, { size: 40 })),
              h(
                'span',
                { className: 'pfd-empty-text' },
                translate('canvas.error', { error: sceneError }),
              ),
            ),
          )
        : null,
    );

    /* ---- right properties panel: parts / reference / global ---- */
    const renderKv = (key, label, value, valueClass) =>
      h(
        'div',
        { key, className: 'pfd-kv' },
        h('span', null, label),
        h('span', { className: 'pfd-kv-value' + (valueClass ? ' ' + valueClass : '') }, value),
      );

    const renderSliderBlock = (key, label, valueText, inputProps) =>
      h(
        'div',
        { key, className: 'pfd-slider-block' },
        h(
          'div',
          { className: 'pfd-slider-head' },
          h('span', { className: 'pfd-slider-label' }, label),
          h('span', { className: 'pfd-slider-value' }, valueText),
        ),
        h('input', { className: 'pfd-range pfd-range--wide', type: 'range', ...inputProps }),
      );

    const renderPartsPanel = () => {
      const selParts = selectedPartIds.map((id) => parts[id]).filter(Boolean);
      const actionButtons = [
        alignAvailable
          ? h(ToolButton, {
              key: 'parts-align',
              label: alignActive ? translate('align.exit') : translate('props.align'),
              active: alignActive,
              onClick: () => {
                if (alignActive) {
                  exitAlign();
                  return;
                }
                // 对齐选项就地展开在「操作」区块内，不再跳到单独的「对齐」区块。
                setAlignActive(true);
                setPanel('parts');
              },
            })
          : null,
        workspace === 'free'
          ? h(ToolButton, {
              key: 'parts-invert-hinges',
              label: translate('props.invertHinges'),
              title: translate('props.invertScope'),
              onClick: handleRequestInvertHinges,
            })
          : null,
        (workspace === 'free' || isAnimationMode)
          ? h(ToolButton, {
              key: 'parts-reset-pose',
              label: translate('props.resetPose'),
              onClick: handleResetPose,
            })
          : null,
      ].filter(Boolean);
      const deleteControl = !isAnimationMode && selParts.length > 0
        ? h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'pfd-actions pfd-actions--separate pfd-actions--end' },
              h(ToolButton, {
                key: 'delete-selected',
                className: 'pfd-btn--delete',
                label: selParts.length > 1
                  ? translate('props.deleteSelected', { count: String(selParts.length) })
                  : translate('props.deletePart'),
                onClick: handleRequestDeleteSelected,
              }),
            ),
            deleteConfirmOpen
              ? h(
                  'div',
                  { className: 'pfd-confirm-bar', role: 'group', 'aria-label': translate('props.delete') },
                  h(
                    'div',
                    { className: 'pfd-confirm-text' },
                    translate('props.deleteMultiConfirm', { count: String(selParts.length) }),
                  ),
                  h(
                    'div',
                    { className: 'pfd-confirm-actions' },
                    h(ToolButton, {
                      key: 'cancel-delete',
                      label: translate('common.cancel'),
                      onClick: handleCancelDeleteSelected,
                    }),
                    h(ToolButton, {
                      key: 'confirm-delete',
                      label: translate('common.confirm'),
                      onClick: handleConfirmDeleteSelected,
                      danger: true,
                    }),
                  ),
                )
              : null,
            h('div', { className: 'pfd-note' }, translate('props.deleteHint')),
          )
        : null;
      // 对齐选项跟着「操作」区块走：点「对齐」后按钮变「退出对齐」，选项就在它下面。
      const alignInline = alignActive && alignAvailable
        ? h('div', { className: 'pfd-align-inline' }, renderAlignInline())
        : null;
      const actionSection = (actionButtons.length > 0 || deleteControl)
        ? h(
            'div',
            { className: 'pfd-section pfd-part-actions' },
            h('div', { className: 'pfd-section-title' }, translate('props.actions')),
            actionButtons.length > 0 ? h('div', { className: 'pfd-actions' }, actionButtons) : null,
            deleteControl,
            workspace === 'free'
              ? h(
                  'div',
                  { className: 'pfd-note' },
                  selectedPartIds.length > 0
                    ? translate('props.invertScope')
                    : translate('props.invertAllHint'),
                )
              : null,
            alignInline,
          )
        : null;
      if (selParts.length === 0) {
        return h(
          'div',
          { className: 'pfd-props pfd-parts-panel' },
          h('div', { className: 'pfd-empty-panel' }, translate('props.empty')),
          actionSection,
        );
      }

      const multi = selParts.length > 1;
      const singlePart = multi ? null : selParts[0];
      const parentId =
        !multi && singlePart && typeof singlePart.parentId === 'string' && parts[singlePart.parentId]
          ? singlePart.parentId
          : null;
      const childIds =
        !multi && singlePart && Array.isArray(singlePart.childrenIds)
          ? singlePart.childrenIds.filter((childId) => parts[childId])
          : [];
      const rings = !multi && singlePart && Array.isArray(singlePart.rings) ? singlePart.rings : [];
      const foldSteps = selParts.map((part) => {
        const raw = Number(part.foldStep);
        return Number.isFinite(raw) ? Math.trunc(raw) : 0;
      });
      const opacityValues = selParts.map((part) => {
        const raw = Number(part.opacity);
        return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
      });
      const sameOpacity = opacityValues.every((value) => value === opacityValues[0]);
      const meanOpacity =
        opacityValues.reduce((sum, value) => sum + value, 0) / Math.max(1, opacityValues.length);

      const incrementSteps = Math.max(1, Math.round((foldStepIncrement * globalStep) / 360));
      const foldTicks = Math.max(1, Math.floor(foldLimit / incrementSteps));
      const tickValues = foldSteps.map((step) =>
        Math.min(foldTicks, Math.max(-foldTicks, Math.round(step / incrementSteps))),
      );
      const sameTick = tickValues.every((value) => value === tickValues[0]);
      const commonTick = sameTick ? tickValues[0] : 0;
      const angles = foldSteps.map((step) => foldAngleLabel(step, globalStep));
      const sameAngle = angles.every((value) => value === angles[0]);
      const currentAngleText = sameAngle ? angles[0].replace('\u00b0', '') : '';
      const commitFoldAngle = (raw) => {
        const text = String(raw).replace(',', '.').replace('\u00b0', '').trim();
        if (!text) return false;
        const numeric = Number(text);
        if (!Number.isFinite(numeric)) return false;
        const min = -Number(maxFoldAngle);
        const max = Number(maxFoldAngle);
        const clamped = Math.min(max, Math.max(min, numeric));
        const step = Math.round((clamped * globalStep) / 360);
        if (sameAngle && foldSteps.every((value) => value === step)) return true;
        handleSelectedFoldStep(step);
        return true;
      };

      // 多选汇总：顶点 / 线段 / 避让数量（按选中集合的轮廓边统计）
      const summaryVertexIds = new Set();
      const summarySegIds = new Set();
      let selectionAvoidedCount = 0;
      for (const id of selectedPartIds) {
        const part = parts[id];
        if (!part) continue;
        if (avoidedParts[id]) selectionAvoidedCount += 1;
        for (const edgeId of Array.isArray(part.edgeIds) ? part.edgeIds : []) {
          summarySegIds.add(edgeId);
          const seg = lineSegs[edgeId];
          if (seg) {
            summaryVertexIds.add(seg.a);
            summaryVertexIds.add(seg.b);
          }
        }
      }

      return h(
        'div',
        { className: 'pfd-props pfd-parts-panel' },
        h(
          'div',
          { className: 'pfd-props-title' },
          h(
            'span',
            null,
            multi
              ? translate('selection.count', { count: String(selParts.length) })
              : nameOf(selectedPartIds[0]),
          ),
          selectionIsIsolated
            ? h('span', { className: 'pfd-badge pfd-badge--isolate' }, translate('tree.isolated'))
            : null,
        ),
        multi
          ? h('div', { className: 'pfd-selection-hint' }, translate('selection.multiHint'))
          : null,
        actionSection,
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('props.summary')),
          isAnimationMode
            ? null
            : renderSliderBlock(
                'parts-opacity',
                translate('props.opacityValue'),
                sameOpacity ? Math.round(opacityValues[0] * 100) + '%' : translate('common.multiValue'),
                {
                  min: 0,
                  max: 1,
                  step: 0.01,
                  value: sameOpacity ? opacityValues[0] : meanOpacity,
                  onChange: (event) => handleSelectedOpacity(event.target.value),
                  'aria-label': translate('props.opacity'),
                },
              ),
          isAnimationMode ? null : h('div', { className: 'pfd-note' }, translate('props.opacityHint')),
          // 顶点/边/子件/父件/避让是初期调试信息，默认折叠，需要时再展开。
          h(
            'details',
            { className: 'pfd-detail' },
            h('summary', { className: 'pfd-detail-summary' }, translate('props.summaryDetail')),
            h(
              'div',
              { className: 'pfd-detail-body' },
              multi
                ? [
                    renderKv('summary-vertices', translate('props.vertexCount'), String(summaryVertexIds.size)),
                    renderKv('summary-segments', translate('props.edgeCount'), String(summarySegIds.size)),
                    renderKv('summary-avoided', translate('props.avoidedCount'), String(selectionAvoidedCount)),
                  ]
                : [
                    renderKv('summary-rings', translate('props.rings'), String(rings.length)),
                    renderKv(
                      'summary-edges',
                      translate('props.edges'),
                      String(Array.isArray(singlePart.edgeIds) ? singlePart.edgeIds.length : 0),
                    ),
                    renderKv(
                      'summary-children',
                      translate('props.children'),
                      childIds.length > 0 ? childIds.map(nameOf).join(', ') : translate('common.none'),
                    ),
                    renderKv(
                      'summary-parent',
                      translate('props.parent'),
                      parentId ? nameOf(parentId) : translate('common.none'),
                    ),
                    renderKv(
                      'summary-avoided',
                      translate('props.avoidance'),
                      avoidedParts[selectedPartIds[0]]
                        ? translate('props.avoided', { value: avoidanceAxisOffset(singlePart, globalThickness, globalStep).toFixed(2) })
                        : translate('props.notAvoided'),
                      avoidedParts[selectedPartIds[0]] ? 'pfd-avoided-on' : 'pfd-avoided-off',
                    ),
                  ],
            ),
          ),
        ),
        view === '3d' && selectedPartIds.some((id) => parts[id] && !isFreePart(parts[id]))
          ? h(
              'div',
              { className: 'pfd-section' },
              h('div', { className: 'pfd-section-title' }, translate('props.fold')),
          h(
            'div',
            { className: 'pfd-fold-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-btn pfd-btn--step',
                title: translate('props.decrease'),
                'aria-label': translate('props.decrease'),
                onClick: () => handleBumpSelectedFold(-1),
              },
              '\u22121',
            ),
            h('input', {
              className: 'pfd-range',
              type: 'range',
              min: -foldTicks,
              max: foldTicks,
              step: 1,
              value: commonTick,
              onChange: (event) =>
                handleSelectedFoldStep(Number(event.target.value) * incrementSteps),
              'aria-label': translate('props.fold'),
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-btn pfd-btn--step',
                title: translate('props.increase'),
                'aria-label': translate('props.increase'),
                onClick: () => handleBumpSelectedFold(1),
              },
              '+1',
            ),
          ),
          h(
            'div',
            { className: 'pfd-scalemark' },
            h('span', null, String(-foldTicks)),
            h('span', null, sameTick ? String(commonTick) : translate('common.multiValue')),
            h('span', null, '+' + String(foldTicks)),
          ),
          h(
            'div',
            { className: 'pfd-angle' },
            h('span', null, translate('props.angle')),
            h(
              'span',
              { className: 'pfd-angle-input-wrap' },
              h('input', {
                key: `fold-angle-${selectedPartIds.join('|')}-${globalStep}-${sameAngle ? angles[0] : 'mixed'}`,
                className: 'pfd-number pfd-angle-input',
                type: 'number',
                min: -Number(maxFoldAngle),
                max: Number(maxFoldAngle),
                step: Math.max(0.1, 360 / globalStep),
                inputMode: 'decimal',
                defaultValue: currentAngleText,
                placeholder: sameAngle ? undefined : translate('common.multiValue'),
                title: translate('props.angleInputHint'),
                'aria-label': translate('props.angle'),
                onBlur: (event) => {
                  const cancelled = event.currentTarget.dataset.cancel === 'true';
                  event.currentTarget.dataset.cancel = '';
                  if (cancelled) {
                    event.currentTarget.value = currentAngleText;
                    return;
                  }
                  if (!commitFoldAngle(event.currentTarget.value)) {
                    event.currentTarget.value = currentAngleText;
                  }
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.blur();
                  } else if (event.key === 'Escape') {
                    event.stopPropagation();
                    event.currentTarget.dataset.cancel = 'true';
                    event.currentTarget.value = currentAngleText;
                    event.currentTarget.blur();
                  }
                },
              }),
              h('span', { className: 'pfd-step-unit' }, '\u00b0'),
            ),
          ),
          h(
            'div',
            { className: 'pfd-note' },
            translate('props.foldSnapInfo', {
              deg: String(foldStepIncrement),
              steps: String(incrementSteps),
            }),
          ),
          h(
            'div',
            { className: 'pfd-fold-increment' },
            h(
              'div',
              { className: 'pfd-step-slider' },
              h(
                'div',
                { className: 'pfd-slider-head' },
                h('span', { className: 'pfd-slider-label' }, translate('props.foldStepIncrement')),
                h('span', { className: 'pfd-slider-value' }, foldStepIncrement + '\u00b0'),
              ),
              h(
                'div',
                { className: 'pfd-step-track' },
                h('input', {
                  className: 'pfd-range pfd-range--wide pfd-step-range',
                  type: 'range',
                  min: 1,
                  max: 90,
                  step: 1,
                  value: foldStepIncrement,
                  onChange: (event) => handleFoldStepIncrement(event.target.value),
                  'aria-label': translate('props.foldStepIncrement'),
                }),
                h(
                  'div',
                  { className: 'pfd-step-ticks', role: 'group', 'aria-label': translate('props.foldStepIncrement') },
                  FOLD_STEP_PRESETS.map((deg) => {
                    const t = (deg - 1) / 89;
                    const pct = Math.round(t * 10000) / 100;
                    // Native range thumb center travels 7px in from each end
                    // (12px thumb + 1px track border); match that, not the raw track %.
                    const shift = Math.round(7 * (1 - 2 * t) * 100) / 100;
                    return h('button', {
                      key: 'fold-step-tick-' + deg,
                      type: 'button',
                      className:
                        'pfd-step-tick' +
                        (foldStepIncrement === deg ? ' pfd-step-tick--active' : '') +
                        (deg === 90 ? ' pfd-step-tick--end' : ''),
                      style: { left: `calc(${pct}% + ${shift}px)` },
                      onClick: () => handleFoldStepIncrement(deg),
                      'aria-pressed': foldStepIncrement === deg ? 'true' : 'false',
                      'aria-label': translate('props.foldPresetHint', { deg: String(deg) }),
                      title: translate('props.foldPresetHint', { deg: String(deg) }),
                    });
                  }),
                ),
              ),
            ),
            h('div', { className: 'pfd-note' }, translate('props.foldStepIncrementHint')),
          ),
          h('div', { className: 'pfd-note' }, translate('props.clampHint')),
            )
          : null,
        !isAnimationMode
          ? h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('props.hingeAndParent')),
          h('div', { className: 'pfd-subsection-label' }, translate('props.hingeGroup')),
          !multi && view === '2d'
            ? h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'pfd-actions' },
                  singlePart && singlePart.hingeEdgeId
                    ? h(ToolButton, {
                        key: 'clear-hinge',
                        label: translate('props.clearHinge'),
                        onClick: handleClearHinge,
                      })
                    : h(ToolButton, {
                        key: 'hinge',
                        label: translate('tool.hinge'),
                        onClick: handleHingeTool,
                        active: mode === 'assignHinge',
                      }),
                ),
                h(
                  'div',
                  { className: 'pfd-note' },
                  singlePart && singlePart.hingeEdgeId
                    ? translate('props.hingeSet', { name: singlePart.hingeEdgeId })
                    : translate('props.hingeHint'),
                ),
              )
            : null,
          !multi && view === '3d'
            ? h('div', { className: 'pfd-note' }, translate('props.hinge3DNotice'))
            : null,
          h('div', { className: 'pfd-subsection-label' }, translate('props.bindGroup')),
          h(
            'div',
            { className: 'pfd-actions' },
            multi
              ? h(ToolButton, {
                  key: 'unbind-selected',
                  label: translate('props.unbindSelected', { count: String(selectedPartIds.length) }),
                  onClick: handleUnbindSelected,
                  disabled: !selParts.some((p) => p && typeof p.parentId === 'string' && p.parentId),
                })
              : parentId
                ? h(ToolButton, {
                    key: 'unbind',
                    label: translate('props.unbind'),
                    onClick: () => handleUnbind(selectedPartIds[0]),
                  })
                : null,
            h(ToolButton, {
              key: 'bind',
              label: translate('props.bind'),
              onClick: handleBindTool,
              active: mode === 'bindParent',
            }),
          ),
          mode === 'bindParent'
            ? h('div', { className: 'pfd-note' }, translate('bind.pickParentHint'))
            : null,
          multi && mode === 'bindParent' && bindCandidateIds.length === 0
            ? h('div', { className: 'pfd-note pfd-note--warn' }, translate('bind.noCandidate'))
            : null,
          )
        : null,
        view === '3d' && selectedAllRootsForGizmo
          ? h(
              'div',
              { className: 'pfd-section' },
              h('div', { className: 'pfd-section-title' }, translate('freeMove.title')),
              h('div', { className: 'pfd-subsection-label' }, translate('freeMove.reference')),
              h(
                'div',
                { className: 'pfd-align-selected' },
                h(
                  'span',
                  { className: 'pfd-align-selected-face' },
                  gizmoReferenceFace ? translate('freeMove.referenceLocal') : translate('freeMove.referenceWorld'),
                ),
                h(
                  'span',
                  { className: 'pfd-align-selected-name' },
                  gizmoReferenceFace
                    ? nameOf(gizmoReferenceFace.partId) + ' · ' + alignFaceLabel(gizmoReferenceFace.face)
                    : translate('freeMove.referenceDefault'),
                ),
              ),
              h(
                'div',
                { className: 'pfd-actions' },
                h(ToolButton, {
                  key: 'pick-gizmo-reference',
                  label: pickingReference ? translate('freeMove.referencePicking') : translate('freeMove.pickReference'),
                  onClick: handlePickReferenceToggle,
                  active: pickingReference,
                }),
                h(ToolButton, {
                  key: 'clear-gizmo-reference',
                  label: translate('freeMove.clearReference'),
                  onClick: handleClearGizmoReference,
                  disabled: !gizmoReferenceFace,
                }),
              ),
              h('div', { className: 'pfd-note' }, translate('freeMove.referenceHint')),
              !multi && singlePart && isRootPart(singlePart)
                ? h(
                    'div',
                    { className: 'pfd-actions' },
                    h(ToolButton, {
                      key: 'free-reset-rotation',
                      label: translate('freeMove.resetRotation'),
                      onClick: handleResetFreeRotation,
                      disabled: !singlePart || !singlePart.freeMatrix,
                    }),
                    h(ToolButton, {
                      key: 'free-reset-z',
                      label: translate('freeMove.resetZ'),
                      onClick: handleResetFreeZ,
                      disabled: !singlePart || !singlePart.freeMatrix,
                    }),
                  )
                : null,
              h(
                'div',
                { className: 'pfd-fold-increment pfd-rotation-snap' },
                h(
                  'div',
                  { className: 'pfd-step-slider' },
                  h(
                    'div',
                    { className: 'pfd-slider-head' },
                    h('span', { className: 'pfd-slider-label' }, translate('freeMove.rotationStep')),
                    h(
                      'span',
                      { className: 'pfd-slider-value' },
                      rotationSnapStep === 0
                        ? translate('freeMove.rotationFree')
                        : rotationSnapStep + '°',
                    ),
                  ),
                  h(
                    'div',
                    { className: 'pfd-step-track pfd-step-track--rotation' },
                    h('input', {
                      className: 'pfd-range pfd-range--wide pfd-step-range',
                      type: 'range',
                      min: 0,
                      max: ROTATION_SNAP_STEPS.length - 1,
                      step: 1,
                      value: rotationSnapIndex,
                      onChange: (event) =>
                        handleRotationSnapStep(ROTATION_SNAP_STEPS[Number(event.target.value)] || 0),
                      'aria-label': translate('freeMove.rotationStep'),
                    }),
                    h(
                      'div',
                      { className: 'pfd-step-ticks', role: 'group', 'aria-label': translate('freeMove.rotationStep') },
                      ROTATION_SNAP_STEPS.map((deg, index) => {
                        const t = index / (ROTATION_SNAP_STEPS.length - 1);
                        const pct = Math.round(t * 10000) / 100;
                        const shift = Math.round(7 * (1 - 2 * t) * 100) / 100;
                        const label = deg === 0
                          ? translate('freeMove.rotationFree')
                          : deg + '°';
                        return h('button', {
                          key: 'rotation-step-tick-' + deg,
                          type: 'button',
                          className:
                            'pfd-step-tick' +
                            (rotationSnapStep === deg ? ' pfd-step-tick--active' : ''),
                          style: { left: `calc(${pct}% + ${shift}px)` },
                          onClick: () => handleRotationSnapStep(deg),
                          'aria-pressed': rotationSnapStep === deg ? 'true' : 'false',
                          'aria-label': label,
                          title: label,
                        });
                      }),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'pfd-rotation-step-labels' },
                    ROTATION_SNAP_STEPS.map((deg) => {
                      const label = deg === 0
                        ? translate('freeMove.rotationFree')
                        : deg + '°';
                      return h(
                        'button',
                        {
                          key: 'rotation-step-label-' + deg,
                          type: 'button',
                          className:
                            'pfd-rotation-step-label' +
                            (rotationSnapStep === deg ? ' pfd-rotation-step-label--active' : ''),
                          onClick: () => handleRotationSnapStep(deg),
                          'aria-pressed': rotationSnapStep === deg ? 'true' : 'false',
                        },
                        label,
                      );
                    }),
                  ),
                ),
                h('div', { className: 'pfd-note' }, translate('freeMove.rotationHint')),
              ),
              h('div', { className: 'pfd-note' }, translate('freeMove.hint')),
            )
          : null,
      );
    };

    const handleUiColor = (key, hex) => {
      const next = normalizeHexColor(hex);
      if (!next) return;
      setUiColorsState((previous) => ({ ...previous, [key]: next }));
    };

    const renderGlobalPanel = () =>
      h(
        'div',
        { className: 'pfd-props pfd-global-settings' },
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('color.workspace')),
          h(
            'div',
            { className: 'pfd-color-list' },
            [
              ['draft', 'color.workspaceDraft'],
              ['interaction', 'color.workspaceInteraction'],
              ['open', 'color.workspaceOpen'],
              ['branch', 'color.workspaceBranch'],
            ].map(([key, labelKey]) =>
              h(ColorEditor, {
                key,
                face: key,
                label: translate(labelKey),
                value: uiColors[key],
                onChange: (hex) => handleUiColor(key, hex),
                t: translate,
              }),
            ),
          ),
          h('div', { className: 'pfd-note' }, translate('color.workspaceHint')),
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('color.selection')),
          h(
            'div',
            { className: 'pfd-color-list' },
            h(ColorEditor, {
              key: 'selection',
              face: 'selection',
              label: translate('color.selectionLabel'),
              value: uiColors.selection,
              onChange: (hex) => handleUiColor('selection', hex),
              t: translate,
            }),
          ),
          h('div', { className: 'pfd-note' }, translate('color.selectionHint')),
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('props.fold')),
          renderSliderBlock(
            'global-step',
            translate('global.step'),
            translate('global.stepValue', { divisions: String(globalStep), deg: stepAngle }),
            {
              min: 360,
              max: 3600,
              step: 30,
              value: globalStep,
              onChange: (event) => handleGlobalStep(event.target.value),
              'aria-label': translate('global.step'),
            },
          ),
          h(
            'div',
            { className: 'pfd-note' },
            translate('global.stepInfo', {
              deg: stepAngle,
              limit: String(foldLimit),
              max: maxFoldAngle,
            }),
          ),
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h(
            'div',
            { className: 'pfd-kv pfd-step-row' },
            h('span', null, translate('global.svgCurve')),
            h(
              'span',
              { className: 'pfd-step-input-wrap' },
              h('input', {
                className: 'pfd-number',
                type: 'number',
                min: 8,
                max: 128,
                step: 1,
                value: svgCurveSegments,
                onChange: (event) => handleSvgCurveSegments(event.target.value),
                'aria-label': translate('global.svgCurve'),
              }),
              h('span', { className: 'pfd-step-unit' }, translate('global.svgCurveUnit')),
            ),
          ),
          h('div', { className: 'pfd-note' }, translate('global.svgCurveInfo')),
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('global.appearance')),
          h(
            'div',
            { className: 'pfd-color-list' },
            ['a', 'b', 'side'].map((face) =>
              h(ColorEditor, {
                key: face,
                face,
                label: translate('color.' + face),
                value: colors[face],
                onChange: (hex) => handleFaceColor(face, hex),
                t: translate,
              }),
            ),
          ),
          h('div', { className: 'pfd-note' }, translate('global.colorHint')),
          h(
            'div',
            { className: 'pfd-edge-list' },
            h(
              'label',
              { key: 'edge-color', className: 'pfd-color-row' },
              h('span', { className: 'pfd-color-label' }, translate('edge.color')),
              h('input', {
                className: 'pfd-color-input',
                type: 'color',
                value: edgeColor,
                onChange: (event) => handleEdgeColor(event.target.value),
                'aria-label': translate('edge.color'),
              }),
              h('span', { className: 'pfd-color-hex' }, edgeColor.toUpperCase()),
            ),
            renderSliderBlock(
              'edge-width',
              translate('edge.width'),
              edgeWidth + ' px',
              {
                min: 1,
                max: 8,
                step: 1,
                value: edgeWidth,
                onChange: (event) => handleEdgeWidth(event.target.value),
                'aria-label': translate('edge.width'),
              },
            ),
            renderSliderBlock(
              'edge-occluded',
              translate('edge.occluded'),
              edgeOccludedOpacity.toFixed(2),
              {
                min: 0,
                max: 1,
                step: 0.05,
                value: edgeOccludedOpacity,
                onChange: (event) => handleEdgeOccludedOpacity(event.target.value),
                'aria-label': translate('edge.occluded'),
              },
            ),
            renderSliderBlock(
              'edge-smooth',
              translate('edge.smooth'),
              edgeSmoothAngle > 0 ? edgeSmoothAngle + '°' : translate('edge.smoothOff'),
              {
                min: 0,
                max: 30,
                step: 1,
                value: edgeSmoothAngle,
                onChange: (event) => handleEdgeSmoothAngle(event.target.value),
                'aria-label': translate('edge.smooth'),
              },
            ),
          ),
          h('div', { className: 'pfd-note' }, translate('edge.hint')),
        ),
      );

    const globalSettingsPopover = globalMenuOpen
      ? h(
          'div',
          {
            className: 'pfd-modal-backdrop',
            role: 'presentation',
            onPointerDown: (event) => {
              if (event.target === event.currentTarget) setGlobalMenuOpen(false);
            },
          },
          h(
            'div',
            {
              className: 'pfd-settings-modal',
              ref: globalMenuRef,
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': translate('global.settings'),
            },
            h(
              'div',
              { className: 'pfd-settings-head' },
              h('span', { className: 'pfd-settings-title' }, translate('global.settings')),
              h(
                'button',
                {
                  type: 'button',
                  className: 'pfd-projects-close',
                  title: translate('projects.close'),
                  'aria-label': translate('projects.close'),
                  onClick: () => setGlobalMenuOpen(false),
                },
                '×',
              ),
            ),
            h('div', { className: 'pfd-settings-body' }, renderGlobalPanel()),
          ),
        )
      : null;

    const renderReferencePanel = () => {
      // SVG 导入后没有位图 dataURL，但会留下可吸附的参考线；仍要显示管理入口。
      const svgReference = Boolean((referenceMeta && referenceMeta.kind === 'svg') || hasReferenceGuides);
      if (!hasReferenceImage) {
        return h(
          'div',
          { className: 'pfd-props pfd-reference-panel' },
          referenceMeta
            ? [
                renderKv('ref-name', translate('reference.file'), referenceMeta.name),
                renderKv(
                  'ref-size',
                  translate('reference.size'),
                  Math.round(referenceMeta.width) + ' × ' + Math.round(referenceMeta.height),
                ),
              ]
            : hasReferenceGuides
              ? renderKv('ref-type', translate('reference.file'), translate('reference.svgType'))
              : null,
          svgReference
            ? null
            : h(
                'div',
                { className: 'pfd-empty-panel' },
                referenceMeta
                  ? translate('reference.missing', { name: referenceMeta.name })
                  : translate('reference.empty'),
              ),
          referenceMeta || hasReferenceGuides
            ? h(
                'div',
                { className: 'pfd-reference-switches' },
                h(Switch, {
                  checked: !referenceVisible,
                  onChange: () => handleToggleReferenceVisible(),
                  label: translate('reference.hideToggle'),
                }),
                h(Switch, {
                  checked: referenceOnTop,
                  onChange: handleReferenceOnTop,
                  label: translate('reference.onTop'),
                  title: translate('reference.onTopHint'),
                }),
              )
            : null,
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'upload-reference',
              label: referenceMeta || hasReferenceGuides
                ? translate('reference.upload')
                : translate('reference.uploadFirst'),
              onClick: handleReferenceUpload,
            }),
            hasReferenceGuides
              ? h(ToolButton, {
                  key: 'optimize-reference',
                  label: translate('reference.optimize'),
                  title: translate('reference.optimizeHint'),
                  onClick: handleOptimizeGuides,
                })
              : null,
            referenceMeta || hasReferenceGuides
              ? h(ToolButton, {
                  key: 'clear-reference',
                  label: svgReference ? translate('reference.clearSvg') : translate('reference.clearAll'),
                  onClick: handleClearReference,
                  danger: true,
                })
              : null,
          ),
          h(
            'div',
            { className: 'pfd-note' },
            svgReference ? translate('reference.svgHint') : translate('reference.panelHint'),
          ),
        );
      }
      return h(
        'div',
        { className: 'pfd-props pfd-reference-panel' },
        referenceMeta
          ? [
              renderKv('ref-name', translate('reference.file'), referenceMeta.name),
              renderKv(
                'ref-size',
                translate('reference.size'),
                Math.round(referenceMeta.width) + ' × ' + Math.round(referenceMeta.height),
              ),
            ]
          : null,
        h(
          'div',
          { className: 'pfd-reference-switches' },
          h(Switch, {
            checked: !referenceVisible,
            onChange: () => handleToggleReferenceVisible(),
            label: translate('reference.hideToggle'),
          }),
          h(Switch, {
            checked: referenceOnTop,
            onChange: handleReferenceOnTop,
            label: translate('reference.onTop'),
            title: translate('reference.onTopHint'),
          }),
        ),
        renderSliderBlock(
          'ref-opacity',
          translate('reference.opacity'),
          Math.round(referenceOpacity * 100) + '%',
          {
            min: 0,
            max: 1,
            step: 0.01,
            value: referenceOpacity,
            onChange: (event) => handleReferenceOpacity(event.target.value),
            'aria-label': translate('reference.opacity'),
          },
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('reference.transform')),
          renderSliderBlock(
            'ref-scale',
            translate('reference.scale'),
            Math.round(referenceScale * 100) + '%',
            {
              min: 0.1,
              max: 10,
              step: 0.1,
              value: referenceScale,
              onChange: (event) => handleReferenceScale(event.target.value),
              'aria-label': translate('reference.scale'),
            },
          ),
          h(
            'div',
            { className: 'pfd-inline-number' },
            h('span', { className: 'pfd-note' }, translate('reference.scalePercent')),
            h('input', {
              className: 'pfd-number',
              type: 'number',
              min: 10,
              max: 1000,
              step: 1,
              value: Math.round(referenceScale * 100),
              onChange: (event) => handleReferenceScalePercent(event.target.value),
              'aria-label': translate('reference.scalePercent'),
            }),
            h('span', { className: 'pfd-step-unit' }, '%'),
          ),
          renderSliderBlock(
            'ref-rotation',
            translate('reference.rotation'),
            referenceRotation.toFixed(0) + '\u00b0',
            {
              min: 0,
              max: 360,
              step: 1,
              value: referenceRotation,
              onChange: (event) => handleReferenceRotation(event.target.value),
              'aria-label': translate('reference.rotation'),
            },
          ),
          h(
            'div',
            { className: 'pfd-inline-number' },
            h('span', { className: 'pfd-note' }, translate('reference.rotationValue')),
            h('input', {
              className: 'pfd-number',
              type: 'number',
              min: 0,
              max: 360,
              step: 1,
              value: Math.round(referenceRotation),
              onChange: (event) => handleReferenceRotation(event.target.value),
              'aria-label': translate('reference.rotationValue'),
            }),
            h('span', { className: 'pfd-step-unit' }, '\u00b0'),
          ),
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'ref-flip-x',
              label: translate('reference.flipX'),
              onClick: () => handleReferenceTransform({ type: 'flipX' }),
            }),
            h(ToolButton, {
              key: 'ref-flip-y',
              label: translate('reference.flipY'),
              onClick: () => handleReferenceTransform({ type: 'flipY' }),
            }),
            h(ToolButton, {
              key: 'ref-reset',
              label: translate('reference.reset'),
              onClick: handleReferenceReset,
            }),
          ),
        ),
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('reference.trace')),
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'ref-trace',
              label: referenceTraceEnabled ? translate('reference.traceOn') : translate('reference.traceOff'),
              onClick: handleToggleReferenceTrace,
              active: referenceTraceEnabled,
            }),
          ),
          renderSliderBlock(
            'ref-trace-opacity',
            translate('reference.traceOpacity'),
            Math.round(referenceTraceOpacity * 100) + '%',
            {
              min: 0,
              max: 1,
              step: 0.01,
              value: referenceTraceOpacity,
              onChange: (event) => handleReferenceTraceOpacity(event.target.value),
              'aria-label': translate('reference.traceOpacity'),
            },
          ),
          h('div', { className: 'pfd-note' }, translate('reference.traceHint')),
        ),
        h(
          'div',
          { className: 'pfd-actions' },
          h(ToolButton, {
            key: 'ref-upload',
            label: translate('reference.upload'),
            onClick: handleReferenceUpload,
          }),
          h(ToolButton, {
            key: 'ref-clear',
            label: translate('reference.clearAll'),
            onClick: handleClearReference,
            danger: true,
          }),
        ),
        h('div', { className: 'pfd-note' }, translate('reference.panelHint')),
      );
    };

    const timelineTickCandidates = [
      0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005,
      0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
      1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
    ];
    const timelinePixelsPerSecond = timelineContentWidth / Math.max(timelineDuration, 1e-6);
    const timelineTickStep =
      timelineTickCandidates.find((step) => step * timelinePixelsPerSecond >= 140) ||
      timelineTickCandidates[timelineTickCandidates.length - 1];
    const timelineMinorStep =
      [...timelineTickCandidates]
        .reverse()
        .find((step) => step < timelineTickStep && step * timelinePixelsPerSecond >= 10) || null;
    const makeTimelineTicks = (step) => {
      if (!step || step <= 0) return [];
      const out = [];
      const count = Math.min(5000, Math.floor(timelineDuration / step + 1e-9));
      for (let i = 0; i <= count; i += 1) out.push(i * step);
      return out;
    };
    const timelineTicks = makeTimelineTicks(timelineTickStep);
    const timelineMinorTicks = makeTimelineTicks(timelineMinorStep);
    const formatTimelineTick = (time, step) => {
      if (step >= 60) {
        const minutes = time / 60;
        return (Number.isInteger(minutes) ? minutes.toFixed(0) : minutes.toFixed(1)) + 'm';
      }
      if (step >= 1) return time.toFixed(0) + 's';
      if (step >= 0.1) return time.toFixed(1) + 's';
      if (step >= 0.01) return time.toFixed(2) + 's';
      return time.toFixed(3) + 's';
    };

    const timelineChannelLabel = (channel) => translate('timeline.channel.' + channel);

    const handleTimelineResizeStart = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = timelineHeight;
      const maxHeight = Math.max(240, Math.min(540, window.innerHeight * 0.7));
      const onMove = (moveEvent) => {
        const next = Math.min(maxHeight, Math.max(180, startHeight + (startY - moveEvent.clientY)));
        setTimelineHeight(next);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };

    const renderTimelineKeys = (trackId, channel, keys) =>
      (Array.isArray(keys) ? keys : []).map((key) => {
        const dragging =
          timelineKeyDrag &&
          timelineKeyDrag.trackId === trackId &&
          timelineKeyDrag.channel === channel &&
          timelineKeyDrag.keyId === key.id;
        const selected = !!(
          timelineSelectedKey &&
          timelineSelectedKey.trackId === trackId &&
          timelineSelectedKey.channel === channel &&
          timelineSelectedKey.keyId === key.id
        );
        const rangeSelected = timelineRangeKeys.some(
          (item) => item.trackId === trackId && item.channel === channel && item.keyId === key.id,
        );
        const groupDragging = !!(
          timelineGroupDrag &&
          timelineGroupDrag.moved &&
          rangeSelected
        );
        const time = dragging
          ? timelineKeyDrag.time
          : groupDragging
            ? key.time + timelineGroupDrag.delta
            : key.time;
        return h('button', {
          key: key.id,
          type: 'button',
          className:
            'pfd-tl-key' +
            (selected ? ' pfd-tl-key--selected' : '') +
            (rangeSelected ? ' pfd-tl-key--range-selected' : '') +
            (dragging ? ' pfd-tl-key--dragging' : '') +
            (groupDragging ? ' pfd-tl-key--group-dragging' : ''),
          style: { left: timelineTimeToLeft(time) + 'px' },
          title:
            timelineChannelLabel(channel) +
            ' @ ' +
            time.toFixed(2) +
            's（拖动调整时间）',
          'aria-label': translate('timeline.keyAt', { channel: timelineChannelLabel(channel), time: time.toFixed(2) }),
          onPointerDown: (event) => handleTimelineKeyDown(event, trackId, channel, { ...key, time }),
          onPointerMove: handleTimelineKeyMove,
          onPointerUp: handleTimelineKeyUp,
          onPointerCancel: handleTimelineKeyUp,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              setTimelineSelectedKey({ trackId, channel, keyId: key.id });
            }
          },
          onClick: (event) => event.stopPropagation(),
        });
      });

    const renderTimelineChannelRow = (rootPartId, track, channel) => {
      const trackId = track ? track.id : `root:${rootPartId}`;
      const keys = track && track.channels && track.channels[channel]
        ? track.channels[channel].keys
        : [];
      const keyAtPlayhead = keys.find((key) => Math.abs(key.time - timelineTime) < 1e-3) || null;
      const hasSelectedGroupKey = !!(
        selectedTimelineKeyData &&
        selectedTimelineKeyData.trackId === trackId &&
        selectedTimelineKeyData.channel === channel
      );
      const toggleChannelKey = () => {
        activateTimelineTrack(trackId);
        setTimelineSelectedKey(null);
        if (keyAtPlayhead) {
          runAction(store, () => store.actions.deleteTimelineKey(trackId, channel, keyAtPlayhead.id));
        } else {
          handleTimelineRecordChannel(rootPartId, channel);
        }
      };
      return h(
        'div',
        {
          className:
            'pfd-tl-channel-row' +
            (showKeyframeHighlight && hasSelectedGroupKey
              ? ' pfd-tl-channel-row--keyframe-selected'
              : '') +
            (timelineActiveTrackId === trackId ? ' pfd-tl-channel-row--active' : ''),
          key: `${trackId}:${channel}`,
          onClick: () => selectTimelineTrack(trackId),
        },
        h('span', { className: 'pfd-tl-channel-icon', 'aria-hidden': 'true' }, h(ChannelIcon, { channel, size: 12 })),
        h('span', { className: 'pfd-tl-channel-name' }, timelineChannelLabel(channel)),
        h(
          'button',
          {
            type: 'button',
            className: 'pfd-tl-keybtn' + (keyAtPlayhead ? ' pfd-tl-keybtn--filled' : ''),
            title: keyAtPlayhead
              ? translate('timeline.removeChannelKey', { channel: timelineChannelLabel(channel) })
              : translate('timeline.recordChannel', { channel: timelineChannelLabel(channel) }),
            'aria-label': keyAtPlayhead
              ? translate('timeline.removeChannelKey', { channel: timelineChannelLabel(channel) })
              : translate('timeline.recordChannel', { channel: timelineChannelLabel(channel) }),
            'aria-pressed': keyAtPlayhead ? 'true' : 'false',
            onClick: (event) => {
              event.stopPropagation();
              toggleChannelKey();
            },
          },
          h(KeyframeIcon, { size: 12, filled: !!keyAtPlayhead }),
        ),
      );
    };

    const renderTimelineLane = (trackId, channel, keys, extraClass, onRecord) =>
      h(
        'div',
        {
          className: 'pfd-tl-lane-row' + (extraClass ? ' ' + extraClass : ''),
          key: `${trackId}:${channel}`,
          onDoubleClick: (event) => {
            event.stopPropagation();
            if (onRecord) onRecord();
          },
        },
        renderTimelineKeys(trackId, channel, keys),
      );

    const collectTrackKeyTimes = (track) => {
      const times = [];
      const channels = track && track.channels ? track.channels : {};
      for (const channel of Object.keys(channels)) {
        const keys = channels[channel] && Array.isArray(channels[channel].keys)
          ? channels[channel].keys
          : [];
        for (const key of keys) {
          if (!times.some((time) => Math.abs(time - key.time) < 1e-3)) times.push(key.time);
        }
      }
      return times.sort((a, b) => a - b);
    };

    /** 收起态：把组内所有通道的关键帧时间合并成一排只读菱形。 */
    const renderCollapsedGroupKeys = (trackId, track) =>
      collectTrackKeyTimes(track).map((time, index) =>
        h('span', {
          key: `collapsed:${trackId}:${index}`,
          className: 'pfd-tl-key pfd-tl-key--readonly',
          style: { left: timelineTimeToLeft(time) + 'px' },
          'aria-hidden': 'true',
        }),
      );

    const renderSnapshotTimeline = () => {
      const rootTrackRows = timelineRoots.map((rootId) => ({
        rootId,
        track: timelineTrackMap.get(rootId) || null,
      }));
      const cameraCollapsed = timelineCollapsedGroups.has('camera');
      if (timelineCollapsed) {
        return h(
          'section',
          { className: 'pfd-timeline pfd-timeline--collapsed', 'aria-label': translate('timeline.title') },
          h('div', { className: 'pfd-timeline-controls pfd-timeline-controls--collapsed' },
            h('span', { className: 'pfd-timeline-title' }, translate('timeline.title')),
            h('span', { className: 'pfd-timeline-hint' }, timelineHasAnyKeys ? translate('timeline.collapsedHint') : translate('timeline.empty')),
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-panel-collapse pfd-panel-collapse--timeline',
                title: translate('layout.expandTimeline'),
                'aria-label': translate('layout.expandTimeline'),
                onClick: () => setTimelineCollapsed(false),
              },
              h(ChevronIcon, { size: 12, direction: 'up' }),
            ),
          ),
        );
      }
      const selectedKeyInfo = timelineSelectedKey;
      return h(
        'section',
        {
          className: 'pfd-timeline pfd-timeline--expanded',
          style: { height: timelineHeight + 'px', flexBasis: timelineHeight + 'px' },
          'aria-label': translate('timeline.title'),
        },
        h('div', {
          className: 'pfd-timeline-resize',
          role: 'separator',
          'aria-orientation': 'horizontal',
          'aria-label': translate('timeline.resize'),
          title: translate('timeline.resizeHint'),
          onPointerDown: handleTimelineResizeStart,
          onDoubleClick: () => setTimelineHeight(258),
        }),
        h(
          'div',
          { className: 'pfd-timeline-controls' },
          h('div', { className: 'pfd-timeline-title' }, translate('timeline.title')),
          h(ToolButton, {
            key: 'timeline-add-key',
            className: 'pfd-tl-add-key',
            label: translate('timeline.addKeyAll'),
            title: translate('timeline.addKeyAllHint'),
            onClick: handleAddTimelineKeyAll,
          }),
          h(ToolButton, {
            key: 'timeline-delete-track',
            className: 'pfd-tl-delete-track',
            label: translate('timeline.deleteTrack'),
            title: translate('timeline.deleteTrackHint'),
            onClick: handleDeleteTimelineTrack,
            disabled: !timelineActiveTrackId,
          }),
          h(ToolButton, {
            key: 'timeline-delete-keys',
            className: 'pfd-tl-delete-keys',
            label: translate('timeline.deleteKeys'),
            title: translate('timeline.deleteKeysHint'),
            onClick: handleDeleteTimelineRange,
            disabled: timelineRangeKeys.length === 0,
          }),
          h('div', { className: 'pfd-tl-spacer', 'aria-hidden': 'true' }),
          h('span', { className: 'pfd-tl-clock' },
            h('strong', null, timelineTime.toFixed(2)),
            h('span', null, 's / ' + timelineDuration.toFixed(2) + 's'),
          ),
          h(ToolButton, {
            key: 'timeline-play',
            className: 'pfd-tl-play',
            label: timelinePlaying ? translate('timeline.stop') : translate('timeline.play'),
            title: timelinePlaying ? translate('timeline.stop') : translate('timeline.play'),
            onClick: handleTimelineTogglePlay,
            disabled: !timelineHasAnyKeys,
          }),
          h(Switch, {
            checked: timelineLoop,
            onChange: setTimelineLoop,
            label: translate('timeline.loop'),
            className: 'pfd-tl-loop',
          }),
          h(ToolButton, {
            key: 'timeline-prev-key',
            className: 'pfd-tl-prev',
            label: translate('timeline.prevKey'),
            icon: h(KeyframeStepIcon, { size: 12, direction: 'prev' }),
            title: translate('timeline.prevKey'),
            onClick: () => jumpTimelineKey(-1),
            disabled: !timelineKeyTimes.some((time) => time < timelineTime - 1e-3),
          }),
          h(ToolButton, {
            key: 'timeline-next-key',
            className: 'pfd-tl-next',
            label: translate('timeline.nextKey'),
            icon: h(KeyframeStepIcon, { size: 12, direction: 'next' }),
            title: translate('timeline.nextKey'),
            onClick: () => jumpTimelineKey(1),
            disabled: !timelineKeyTimes.some((time) => time > timelineTime + 1e-3),
          }),
          h(
            'div',
            { className: 'pfd-tl-zoom' },
            h('span', null, translate('timeline.zoom')),
            h('button', { type: 'button', className: 'pfd-tl-zoom-btn', onClick: () => handleTimelineZoomStep(1 / 1.6), 'aria-label': translate('timeline.zoomOut'), title: translate('timeline.zoomOut') }, '−'),
            h('input', {
              type: 'range',
              className: 'pfd-range pfd-tl-zoom-range',
              min: 0,
              max: 100,
              step: 1,
              value: timelineZoomSliderValue,
              onChange: (event) => handleTimelineZoomSlider(event.target.value),
              'aria-label': translate('timeline.zoom'),
            }),
            h('button', { type: 'button', className: 'pfd-tl-zoom-btn', onClick: () => handleTimelineZoomStep(1.6), 'aria-label': translate('timeline.zoomIn'), title: translate('timeline.zoomIn') }, '+'),
            h('span', { className: 'pfd-tl-zoom-value' }, '可见 ' + timelineVisibleSpan.toFixed(timelineVisibleSpan < 10 ? 1 : 0) + 's'),
            h('button', { type: 'button', className: 'pfd-tl-fit', onClick: handleTimelineFit, title: translate('timeline.fit') }, translate('timeline.fit')),
          ),
          h(
            'label',
            { className: 'pfd-timeline-duration' },
            h('span', null, translate('timeline.duration')),
            h('input', {
              className: 'pfd-number',
              type: 'number',
              min: 0.1,
              max: 3600,
              step: 0.1,
              value: timelineDuration,
              onChange: (event) => handleTimelineDuration(event.target.value),
              'aria-label': translate('timeline.duration'),
            }),
            h('span', null, 's'),
          ),
          h(Switch, {
            checked: timelineSnap,
            onChange: setTimelineSnap,
            label: translate('timeline.snap'),
            className: 'pfd-tl-snap',
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'pfd-panel-collapse pfd-panel-collapse--timeline',
              title: translate('layout.collapseTimeline'),
              'aria-label': translate('layout.collapseTimeline'),
              onClick: () => {
                if (timelinePlaying) stopTimelinePlayback(true);
                setTimelineCollapsed(true);
              },
            },
            h(ChevronIcon, { size: 12, direction: 'down' }),
          ),
        ),
        h(
          'div',
          { className: 'pfd-timeline-body' },
          h(
            'div',
            { className: 'pfd-tl-tracks' },
            h('div', { className: 'pfd-tl-tracks-head' }, translate('timeline.tracksHead')),
            rootTrackRows.length === 0
              ? h('div', { className: 'pfd-tl-empty' }, translate('timeline.noRoots'))
              : rootTrackRows.flatMap((row) => {
                  const track = row.track;
                  const trackId = track ? track.id : `root:${row.rootId}`;
                  const collapsed = timelineCollapsedGroups.has(trackId);
                  const groupVisible = !!parts[row.rootId] && parts[row.rootId].visible !== false;
                  const groupRow = h(
                    'div',
                    {
                      className:
                        'pfd-tl-group-row' +
                        (timelineActiveTrackId === trackId ? ' pfd-tl-group-row--active' : ''),
                      key: trackId,
                      onClick: () => activateTimelineGroup(trackId),
                      title: collapsed ? translate('timeline.groupCollapsedHint') : undefined,
                    },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pfd-tl-group-toggle',
                        title: collapsed ? translate('timeline.expandGroup') : translate('timeline.collapseGroup'),
                        'aria-label': collapsed ? translate('timeline.expandGroup') : translate('timeline.collapseGroup'),
                        'aria-expanded': collapsed ? 'false' : 'true',
                        onClick: (event) => {
                          event.stopPropagation();
                          toggleTimelineGroup(trackId);
                        },
                      },
                      h(ChevronIcon, { size: 11, direction: collapsed ? 'right' : 'down' }),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pfd-tl-group-name',
                        onClick: (event) => {
                          event.stopPropagation();
                          activateTimelineGroup(trackId);
                          setPanel('parts');
                        },
                      },
                      nameOf(row.rootId),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pfd-tl-group-eye' + (groupVisible ? '' : ' pfd-tl-group-eye--off'),
                        title:
                          (groupVisible ? translate('timeline.hideGroup') : translate('timeline.showGroup')) +
                          ' ' +
                          nameOf(row.rootId),
                        'aria-label':
                          (groupVisible ? translate('timeline.hideGroup') : translate('timeline.showGroup')) +
                          ' ' +
                          nameOf(row.rootId),
                        'aria-pressed': groupVisible ? 'true' : 'false',
                        onClick: (event) => {
                          event.stopPropagation();
                          handleToggleTimelineGroupVisible(row.rootId);
                        },
                      },
                      h(EyeIcon, { open: groupVisible, size: 12 }),
                    ),
                    h('span', { className: 'pfd-tl-group-badge' }, translate('timeline.rootBadge')),
                  );
                  if (collapsed) return [groupRow];
                  return [
                    groupRow,
                    renderTimelineChannelRow(row.rootId, row.track, 'pose'),
                    renderTimelineChannelRow(row.rootId, row.track, 'position'),
                    renderTimelineChannelRow(row.rootId, row.track, 'rotation'),
                  ];
                }),
            h(
              'div',
              {
                className:
                  'pfd-tl-group-row pfd-tl-camera-group' +
                  (timelineActiveTrackId === 'camera' ? ' pfd-tl-group-row--active' : ''),
                onClick: () => activateTimelineGroup('camera'),
                title: cameraCollapsed ? translate('timeline.groupCollapsedHint') : undefined,
              },
              h(
                'button',
                {
                  type: 'button',
                  className: 'pfd-tl-group-toggle',
                  title: cameraCollapsed ? translate('timeline.expandGroup') : translate('timeline.collapseGroup'),
                  'aria-label': cameraCollapsed ? translate('timeline.expandGroup') : translate('timeline.collapseGroup'),
                  'aria-expanded': cameraCollapsed ? 'false' : 'true',
                  onClick: (event) => {
                    event.stopPropagation();
                    toggleTimelineGroup('camera');
                  },
                },
                h(ChevronIcon, { size: 11, direction: cameraCollapsed ? 'right' : 'down' }),
              ),
              h('span', { className: 'pfd-tl-group-name' }, translate('timeline.camera')),
              h('span', { className: 'pfd-tl-group-badge' }, '3D'),
            ),
            cameraCollapsed ? null : (() => {
              const cameraKeys = timelineCameraTrack && timelineCameraTrack.channels && timelineCameraTrack.channels.camera
                ? timelineCameraTrack.channels.camera.keys
                : [];
              const cameraKeyAtPlayhead = cameraKeys.find((key) => Math.abs(key.time - timelineTime) < 1e-3) || null;
              return h(
                'div',
                {
                  className:
                    'pfd-tl-channel-row pfd-tl-camera-channel' +
                    (showKeyframeHighlight &&
                    selectedTimelineKeyData &&
                    selectedTimelineKeyData.trackId === 'camera' &&
                    selectedTimelineKeyData.channel === 'camera'
                      ? ' pfd-tl-channel-row--keyframe-selected'
                      : '') +
                    (timelineActiveTrackId === 'camera' ? ' pfd-tl-channel-row--active' : ''),
                  onClick: () => selectTimelineTrack('camera'),
                },
                h('span', { className: 'pfd-tl-channel-icon', 'aria-hidden': 'true' }, h(ChannelIcon, { channel: 'camera', size: 12 })),
                h('span', { className: 'pfd-tl-channel-name' }, translate('timeline.cameraChannel')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pfd-tl-keybtn' + (cameraKeyAtPlayhead ? ' pfd-tl-keybtn--filled' : ''),
                    title: cameraKeyAtPlayhead
                      ? translate('timeline.removeChannelKey', { channel: translate('timeline.cameraChannel') })
                      : translate('timeline.recordChannel', { channel: translate('timeline.cameraChannel') }),
                    'aria-label': cameraKeyAtPlayhead
                      ? translate('timeline.removeChannelKey', { channel: translate('timeline.cameraChannel') })
                      : translate('timeline.recordChannel', { channel: translate('timeline.cameraChannel') }),
                    'aria-pressed': cameraKeyAtPlayhead ? 'true' : 'false',
                    onClick: (event) => {
                      event.stopPropagation();
                      activateTimelineTrack('camera');
                      setTimelineSelectedKey(null);
                      if (cameraKeyAtPlayhead) {
                        runAction(store, () =>
                          store.actions.deleteTimelineKey('camera', 'camera', cameraKeyAtPlayhead.id),
                        );
                      } else {
                        handleTimelineRecordCamera();
                      }
                    },
                  },
                  h(KeyframeIcon, { size: 12, filled: !!cameraKeyAtPlayhead }),
                ),
              );
            })(),
          ),
          h(
            'div',
            { className: 'pfd-tl-lanes', ref: timelineLaneRef },
            h(
              'div',
              { className: 'pfd-tl-scroll' },
              h(
                'div',
                {
                  className: 'pfd-tl-content',
                  ref: timelineContentRef,
                  style: { width: timelineContentWidth + 'px' },
                  onPointerDown: handleTimelineScrubStart,
                  onPointerMove: handleTimelineScrubMove,
                  onPointerUp: handleTimelineScrubEnd,
                  onPointerCancel: handleTimelineScrubEnd,
                },
                timelineRange
                  ? h('div', {
                      className: 'pfd-tl-range',
                      style: (() => {
                        const a = timelineTimeToLeft(timelineRange.startTime);
                        const b = timelineTimeToLeft(timelineRange.endTime);
                        return {
                          left: Math.min(a, b) + 'px',
                          width: Math.max(2, Math.abs(b - a)) + 'px',
                        };
                      })(),
                      'aria-hidden': 'true',
                    })
                  : null,
                h(
                  'div',
                  { className: 'pfd-tl-ruler' },
                  timelineMinorTicks.map((tick, index) =>
                    h('span', {
                      key: 'minor-' + index,
                      className: 'pfd-tl-tick pfd-tl-tick--minor',
                      style: { left: timelineTimeToLeft(tick) + 'px' },
                      'aria-hidden': 'true',
                    }),
                  ),
                  timelineTicks.map((tick, index) =>
                    h(
                      'span',
                      {
                        key: 'tick-' + index,
                        className: 'pfd-tl-tick pfd-tl-tick--major',
                        style: { left: timelineTimeToLeft(tick) + 'px' },
                      },
                      h('i', null),
                      h('b', null, formatTimelineTick(tick, timelineTickStep)),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'pfd-tl-rows' },
                  rootTrackRows.length === 0
                    ? h('div', { className: 'pfd-tl-empty-lane' }, translate('timeline.noRoots'))
                    : rootTrackRows.flatMap((row) => {
                        const track = row.track;
                        const trackId = track ? track.id : `root:${row.rootId}`;
                        const collapsed = timelineCollapsedGroups.has(trackId);
                        const groupLane = h(
                          'div',
                          {
                            className:
                              'pfd-tl-lane-row pfd-tl-group-lane' +
                              (collapsed ? ' pfd-tl-group-lane--collapsed' : ''),
                            key: `lane-root:${row.rootId}`,
                          },
                          collapsed ? renderCollapsedGroupKeys(trackId, track) : null,
                        );
                        if (collapsed) return [groupLane];
                        return [
                          groupLane,
                          renderTimelineLane(trackId, 'pose', track && track.channels && track.channels.pose ? track.channels.pose.keys : [], '', () => handleTimelineRecordChannel(row.rootId, 'pose')),
                          renderTimelineLane(trackId, 'position', track && track.channels && track.channels.position ? track.channels.position.keys : [], '', () => handleTimelineRecordChannel(row.rootId, 'position')),
                          renderTimelineLane(trackId, 'rotation', track && track.channels && track.channels.rotation ? track.channels.rotation.keys : [], '', () => handleTimelineRecordChannel(row.rootId, 'rotation')),
                        ];
                      }),
                  h(
                    'div',
                    {
                      className:
                        'pfd-tl-lane-row pfd-tl-group-lane pfd-tl-camera-lane' +
                        (cameraCollapsed ? ' pfd-tl-group-lane--collapsed' : ''),
                      key: 'lane-camera',
                    },
                    cameraCollapsed ? renderCollapsedGroupKeys('camera', timelineCameraTrack) : null,
                  ),
                  cameraCollapsed
                    ? null
                    : renderTimelineLane(
                        'camera',
                        'camera',
                        timelineCameraTrack && timelineCameraTrack.channels && timelineCameraTrack.channels.camera
                          ? timelineCameraTrack.channels.camera.keys
                          : [],
                        'pfd-tl-camera-lane',
                        handleTimelineRecordCamera,
                      ),
                ),
                h('span', {
                  className: 'pfd-tl-playhead',
                  style: { left: timelineTimeToLeft(timelineTime) + 'px' },
                  'aria-hidden': 'true',
                }),
                h('span', {
                  className: 'pfd-tl-readout',
                  style: { left: timelineTimeToLeft(timelineTime) + 'px' },
                }, timelineTime.toFixed(2)),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'pfd-timeline-footer' },
          h('span', null, translate('timeline.help')),
          h('span', { className: 'pfd-timeline-footer-sep' }, '·'),
          h('span', null, translate('timeline.helpZoom')),
        ),
      );
    };
    const renderAlignAxisWidget = () => {
      const disabled = alignAnimating;
      const center = { x: 95, y: 76 };
      const axisColors = { x: '#D94A3D', y: '#4F9A63', z: '#3F6FB5' };
      const layout = {
        '+x': { x: 158, y: 108, lx: 164, ly: 121, anchor: 'start' },
        '-x': { x: 32, y: 44, lx: 26, ly: 35, anchor: 'end' },
        '+y': { x: 158, y: 44, lx: 164, ly: 35, anchor: 'start' },
        '-y': { x: 32, y: 108, lx: 26, ly: 121, anchor: 'end' },
        '+z': { x: 95, y: 14, lx: 95, ly: 8, anchor: 'middle' },
        '-z': { x: 95, y: 138, lx: 95, ly: 150, anchor: 'middle' },
      };
      const markers = ['x', 'y', 'z'].map((axis) =>
        h(
          'marker',
          {
            key: 'axis-marker-' + axis,
            id: 'pfd-axis-arrow-' + axis,
            viewBox: '0 0 10 10',
            refX: '9',
            refY: '5',
            markerWidth: '5',
            markerHeight: '5',
            orient: 'auto-start-reverse',
          },
          h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: axisColors[axis] }),
        ),
      );
      return h(
        'div',
        { className: 'pfd-align-axis-wrap' },
        h(
          'svg',
          {
            className: 'pfd-align-axis',
            viewBox: '0 0 190 152',
            role: 'group',
            'aria-label': translate('align.direction'),
          },
          h('defs', null, markers),
          h('circle', { cx: center.x, cy: center.y, r: 3.2, className: 'pfd-align-axis-center' }),
          ALIGN_DIRECTIONS.map((dir) => {
            const p = layout[dir.key];
            const axis = dir.key[1];
            const color = axisColors[axis];
            const disabledAttr = disabled ? 'true' : undefined;
            return h(
              'g',
              {
                key: 'axis-' + dir.key,
                className: 'pfd-align-axis-dir' + (disabled ? ' pfd-align-axis-dir--disabled' : ''),
                role: 'button',
                tabIndex: disabled ? -1 : 0,
                focusable: disabled ? 'false' : 'true',
                'aria-label': translate('align.to', { direction: dir.label }),
                'aria-disabled': disabledAttr,
                onClick: disabled ? undefined : () => handleAlignDirection(dir.vector, dir.label),
                onKeyDown: disabled
                  ? undefined
                  : (event) => {
                      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
                        event.preventDefault();
                        handleAlignDirection(dir.vector, dir.label);
                      }
                    },
              },
              h('title', null, translate('align.to', { direction: dir.label })),
              h('line', {
                x1: center.x,
                y1: center.y,
                x2: p.x,
                y2: p.y,
                stroke: color,
                strokeWidth: 1.6,
                strokeLinecap: 'round',
                strokeDasharray: dir.key[0] === '-' ? '4 3' : undefined,
                markerEnd: 'url(#pfd-axis-arrow-' + axis + ')',
                opacity: dir.key[0] === '-' ? 0.58 : 0.95,
              }),
              h('circle', {
                cx: p.x,
                cy: p.y,
                r: 4.5,
                fill: color,
                className: 'pfd-align-axis-endpoint',
                opacity: dir.key[0] === '-' ? 0.58 : 0.95,
              }),
              h('circle', {
                cx: p.x,
                cy: p.y,
                r: 14,
                fill: 'transparent',
                className: 'pfd-align-axis-hit',
              }),
              h(
                'text',
                {
                  x: p.lx,
                  y: p.ly,
                  textAnchor: p.anchor,
                  className: 'pfd-align-axis-label',
                },
                dir.label,
              ),
            );
          }),
        ),
      );
    };

    // 对齐选项紧跟「操作」区块里的「退出对齐」按钮：对齐是一个动作状态，
    // 不单独占一个区块，避免「操作里退出对齐」和「对齐区块里再退一次」的重复入口。
    const renderAlignInline = () => {
      const first = alignFirstFace;
      const second = alignSecondFace;
      const movingRootCount = first
        ? new Set([
            ...selectedPartIds.map((id) => rootPartIdOf(parts, id)),
            rootPartIdOf(parts, first.partId),
          ]).size
        : 0;
      const hasChildSelected = selectedPartIds.some((id) => !!(parts[id] && parts[id].parentId));
      const head = h(
        'div',
        { key: 'align-head', className: 'pfd-subsection-label' },
        translate('align.title'),
      );
      if (!first) {
        return [
          head,
          h('div', { key: 'align-pick-hint', className: 'pfd-note' }, translate('align.pickFirstHint')),
          h('div', { key: 'align-pick-scope', className: 'pfd-note' }, translate('align.hint')),
        ];
      }
      return [
        head,
        h(
          'div',
          { key: 'align-selected', className: 'pfd-align-selected' },
          h('span', { className: 'pfd-align-selected-face' }, alignFaceLabel(first.face)),
          h('span', { className: 'pfd-align-selected-name' }, nameOf(first.partId)),
        ),
        h('div', { key: 'align-pick-second', className: 'pfd-note' }, translate('align.pickSecond')),
        second
          ? h(
              'div',
              { key: 'align-second', className: 'pfd-note' },
              translate('align.secondFace') + '：' + nameOf(second.partId) + ' · ' + alignFaceLabel(second.face),
            )
          : null,
        movingRootCount > 1
          ? h('div', { key: 'align-combo', className: 'pfd-note' }, translate('align.combo', { count: movingRootCount }))
          : null,
        hasChildSelected
          ? h('div', { key: 'align-child', className: 'pfd-note' }, translate('align.childSelected'))
          : null,
        h('button', {
          key: 'align-ground',
          type: 'button',
          className: 'pfd-align-ground',
          disabled: alignAnimating,
          onClick: handleAlignGround,
        }, translate('align.ground')),
        h('div', { key: 'align-direction', className: 'pfd-subsection-label' }, translate('align.direction')),
        h(React.Fragment, { key: 'align-axis' }, renderAlignAxisWidget()),
        h('div', { key: 'align-axis-hint', className: 'pfd-note' }, translate('align.axisHint')),
        h('div', { key: 'align-ground-hint', className: 'pfd-note' }, translate('align.groundHint')),
        h('div', { key: 'align-scope-hint', className: 'pfd-note' }, translate('align.hint')),
        isAnimationMode ? h('div', { key: 'align-anim-hint', className: 'pfd-note' }, translate('align.animationHint')) : null,
        alignAnimating ? h('div', { key: 'align-animating', className: 'pfd-note pfd-note--warn' }, translate('align.animating')) : null,
      ];
    };

    const renderSnapshotsPanel = () => {
      const list = snapshots.slice();
      return h(
        'div',
        { className: 'pfd-props pfd-snapshots-panel' },
        h(
          'div',
          { className: 'pfd-section' },
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'snapshot-save-current',
              label: translate('snapshots.save'),
              onClick: handleSnapshotSave,
            }),
          ),
          h('div', { className: 'pfd-note' }, translate('snapshots.shared')),
          isAnimationMode ? h('div', { className: 'pfd-note' }, translate('snapshots.animationHint')) : null,
        ),
        h(
          'div',
          { className: 'pfd-section' },
          list.length === 0
            ? h('div', { className: 'pfd-snapshot-empty' }, translate('snapshots.empty'))
            : h(
                'div',
                { className: 'pfd-snapshot-list' },
                list.map((snap) =>
                  h(
                    'div',
                    {
                      key: snap.id,
                      className:
                        'pfd-snapshot-item' +
                        (snap.scope === 'node' ? ' pfd-snapshot-item--node' : '') +
                        (snap.scope === 'root' ? ' pfd-snapshot-item--root' : '') +
                        (activeSnapshotId === snap.id ? ' pfd-snapshot-item--active' : ''),
                    },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pfd-snapshot-main',
                        onClick: () => handleApplySnapshot(snap),
                        title: translate('snapshots.apply'),
                      },
                      h('span', { className: 'pfd-snapshot-index' }, String(snapshots.indexOf(snap) + 1)),
                      h(
                        'span',
                        { className: 'pfd-snapshot-name' },
                        snap.name + ' · ' + Object.keys(snap.poses || {}).length,
                      ),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pfd-snapshot-btn pfd-snapshot-btn--danger',
                        title: translate('snapshots.delete'),
                        'aria-label': translate('snapshots.delete'),
                        onClick: () => handleSnapshotDelete(snap),
                      },
                      '×',
                    ),
                  ),
                ),
              ),
        ),
      );
    };

    const renderThicknessPanel = () => {
      const thicknessEditable = workspace !== 'animation';
      const thicknessSection = h(
        'div',
        { className: 'pfd-section pfd-material-thickness' },
        h('div', { className: 'pfd-section-title' }, translate('material.thickness')),
        h(
          'div',
          { className: 'pfd-operation-thickness' },
          h(
            'div',
            { className: 'pfd-operation-thickness-head' },
            h('span', { className: 'pfd-field-label' }, translate('global.thicknessMm')),
            h('span', { className: 'pfd-value' }, globalThickness.toFixed(2) + ' mm'),
          ),
          h(
            'div',
            { className: 'pfd-operation-thickness-controls' },
            h('input', {
              className: 'pfd-range',
              type: 'range',
              min: 0.1,
              max: thicknessMax,
              step: 0.05,
              value: globalThickness,
              disabled: !thicknessEditable,
              onChange: (event) => handleThickness(event.target.value),
              'aria-label': translate('global.thicknessMm'),
            }),
            h('input', {
              className: 'pfd-number pfd-thickness-number',
              type: 'number',
              min: 0.1,
              max: thicknessMax,
              step: 0.1,
              value: Number(globalThickness.toFixed(2)),
              disabled: !thicknessEditable,
              onChange: (event) => handleThickness(event.target.value),
              'aria-label': translate('global.thicknessMm'),
              title: thicknessEditable
                ? (calibrated ? translate('global.calibrated') : translate('global.thicknessUncalibrated'))
                : translate('material.thicknessLocked'),
            }),
          ),
        ),
      );
      return h(
        'div',
        { className: 'pfd-props pfd-material-panel' },
        thicknessSection,
      );
    };

    const renderTexturePanel = () => {
      const face = textureFace === 'b' ? 'b' : 'a';
      const faceData = textureState.faces ? textureState.faces[face] : null;
      const hasFace = !!(faceData && faceData.assetId);
      const angleDeg = faceData && faceData.transform
        ? Math.round((Number(faceData.transform.angle) || 0) * 1800 / Math.PI) / 10
        : 0;
      const angleSlider = ((angleDeg % 360) + 360) % 360;
      const pins = faceData && Array.isArray(faceData.pins) ? faceData.pins : [];
      return h(
        'div',
        { className: 'pfd-props pfd-texture-panel' },
        h(
          'div',
          { className: 'pfd-section' },
          h('div', { className: 'pfd-section-title' }, translate('texture.settings')),
          h(
            'div',
            { className: 'pfd-control-row' },
            h('span', { className: 'pfd-control-label' }, translate('texture.face')),
            h(FaceToggle, { face: textureFace, onChange: setTextureFace, t: translate }),
          ),
          hasFace
            ? h(
                'div',
                null,
                renderKv('texture-size', translate('texture.size'), Math.round(faceData.imageWidth) + ' × ' + Math.round(faceData.imageHeight)),
                h('div', { className: 'pfd-note' }, translate('texture.faceHint.' + face)),
              )
            : h('div', { className: 'pfd-empty-panel' }, translate('texture.empty')),
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'texture-import',
              label: hasFace ? translate('texture.replace') : translate('texture.import'),
              onClick: () => handleTextureImport(face),
              disabled: textureBusy,
            }),
            hasFace
              ? h(ToolButton, {
                  key: 'texture-clear',
                  label: translate('texture.clear'),
                  onClick: () => handleTextureClear(face),
                  danger: true,
                })
              : null,
          ),
          textureBusy ? h('div', { className: 'pfd-note' }, translate('texture.busy')) : null,
          textureError ? h('div', { className: 'pfd-note pfd-note--warn', role: 'alert' }, textureError) : null,
          h('div', { className: 'pfd-note' }, translate('texture.importHint')),
          hasFace
            ? h(
                React.Fragment,
                null,
                h('div', { className: 'pfd-subsection-label' }, translate('texture.transform')),
                h(
                  'div',
                  { className: 'pfd-texture-angle-block' },
                  h(
                    'div',
                    { className: 'pfd-kv' },
                    h('span', null, translate('texture.angle')),
                    h('span', { className: 'pfd-value' }, angleSlider.toFixed(1) + '°'),
                  ),
                  h('input', {
                    className: 'pfd-range pfd-texture-angle-range',
                    type: 'range',
                    min: 0,
                    max: 360,
                    step: 0.5,
                    value: angleSlider,
                    disabled: texturePinsLocked,
                    onChange: (event) => {
                      const n = Number(event.target.value);
                      if (Number.isFinite(n)) handleTextureTransform(face, { angle: (n * Math.PI) / 180 });
                    },
                    'aria-label': translate('texture.angle'),
                  }),
                ),
                h(
                  'div',
                  { className: 'pfd-actions' },
                  h(ToolButton, {
                    key: 'texture-fit',
                    label: translate('texture.resetSize'),
                    onClick: () => handleTextureFit(face),
                    disabled: texturePinsLocked,
                  }),
                  h(ToolButton, {
                    key: 'texture-flip-x',
                    label: translate('texture.flipX'),
                    onClick: () => handleTextureTransform(face, { flipX: faceData.transform.flipX !== true }),
                    active: faceData.transform.flipX === true,
                    disabled: texturePinsLocked,
                  }),
                  h(ToolButton, {
                    key: 'texture-flip-y',
                    label: translate('texture.flipY'),
                    onClick: () => handleTextureTransform(face, { flipY: faceData.transform.flipY !== true }),
                    active: faceData.transform.flipY === true,
                    disabled: texturePinsLocked,
                  }),
                ),
                h(
                  'div',
                  { className: 'pfd-actions' },
                  pins.length === 2
                    ? h(ToolButton, {
                        key: 'texture-remove-pins',
                        label: translate('texture.removePins'),
                        onClick: () => handleRemoveTexturePins(face),
                        danger: true,
                      })
                    : h(ToolButton, {
                        key: 'texture-add-pins',
                        label: translate('texture.usePins'),
                        onClick: () => handleAddTexturePins(face),
                      }),
                  pins.length === 2
                    ? h(ToolButton, {
                        key: 'texture-lock-pins',
                        label: texturePinsLocked ? translate('texture.unlockPins') : translate('texture.lockPins'),
                        onClick: () => handleToggleTexturePinsLock(face),
                        active: texturePinsLocked,
                      })
                    : null,
                ),
                h(
                  'div',
                  { className: 'pfd-note' },
                  translate(
                    pins.length === 2
                      ? texturePinsLocked
                        ? 'texture.pinsLockedHint'
                        : 'texture.pinsUnlockedHint'
                      : 'texture.dragHint',
                  ),
                ),
                pins.length === 2
                  ? h('div', { className: 'pfd-note' }, translate('texture.pinsTransformHint'))
                  : null,
              )
            : null,
        ),
      );
    };

    const renderDrawPanel = () => {
      // 零件编辑：只显示零件相关操作，不出现画/取/草图按钮。
      if (mode === 'edit') {
        const partName = (selectedPartId && parts[selectedPartId] && parts[selectedPartId].name)
          || translate('draw.partEditFallback');
        return h(
          'div',
          { className: 'pfd-draw-panel' },
          h('div', { className: 'pfd-note' }, translate('draw.partEditBanner', { name: partName })),
          h(
            'div',
            { className: 'pfd-actions' },
            h(ToolButton, {
              key: 'draw-explode',
              label: translate('props.explode'),
              title: translate('props.explodeHint'),
              onClick: handleExplodeSelected,
            }),
          ),
          h('div', { className: 'pfd-note' }, translate('draw.partEditHint')),
        );
      }
      const modeSwitch = h(
        'div',
        { className: 'pfd-segmented', role: 'group', 'aria-label': translate('draw.modeGroup') },
        [
          { id: 'draw', label: 'draw.mode.free' },
          { id: 'selectPoints', label: 'draw.mode.pick' },
          { id: 'erase', label: 'draw.mode.erase' },
        ].map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'pfd-segment' + (mode === item.id ? ' pfd-segment--active' : ''),
              'aria-pressed': mode === item.id ? 'true' : 'false',
              onClick: () => {
                setMode(item.id);
                setSketchMode(item.id);
                setPanel('draw');
              },
            },
            translate(item.label),
          ),
        ),
      );
      const modeRow = h(
        'div',
        { className: 'pfd-control-row' },
        h('span', { className: 'pfd-control-label' }, translate('draw.modeGroup')),
        modeSwitch,
      );
      const contourCount = drawContours.length;
      const inferredRings = Array.isArray(snapshot.inferredRings) ? snapshot.inferredRings : [];
      const pointCount = drawPoints.length;
      const hasDraft = contourCount > 0 || inferredRings.length > 0 || pointCount > 0 || draftOpenChainCount > 0;
      const draftInfo = snapshot.draftInfo || {};
      const rings = Array.isArray(draftInfo.rings) ? draftInfo.rings : [];
      const pendingRings = Array.isArray(snapshot.pendingRings) ? snapshot.pendingRings : [];
      const expectedPartCount = Array.isArray(snapshot.pendingPartGroups) ? snapshot.pendingPartGroups.length : 0;
      const openCount = Array.isArray(draftInfo.openPoints) ? draftInfo.openPoints.length : 0;
      const branchCount = Array.isArray(draftInfo.branchPoints) ? draftInfo.branchPoints.length : 0;
      const ignoredCount = Number(draftInfo.ignoredEdgeCount) || 0;
      const canGenerate = pendingRings.length > 0 && expectedPartCount > 0;
      const issues = openCount + branchCount + (ignoredCount > 0 ? 1 : 0);
      const statusLine = inferredRings.length > 0
        ? translate('draw.statusInferred', {
            rings: String(pendingRings.length),
            parts: String(expectedPartCount),
          })
        : rings.length > 0
          ? translate(issues > 0 ? 'draw.statusPartial' : 'draw.statusReady', {
              rings: String(rings.length),
              issues: String(issues),
            })
          : branchCount > 0
            ? translate('draw.statusBranch', { count: String(branchCount) })
            : openCount > 0
              ? translate('draw.statusOpen', { count: String(openCount) })
              : hasDraft || hasGuideSelection
                ? translate('draw.statusNone')
                : translate('draw.empty');
      const clearDrawingsNow = () => {
        // 有撤销兜底，不再二次确认。
        runAction(store, () => store.actions.clearDrawings());
        if (hasGuideSelection) runAction(store, () => store.actions.clearGuideSelection());
      };
      return h(
        'div',
        { className: 'pfd-draw-panel' },
        modeRow,
        h(
          'div',
          { className: 'pfd-draw-status' + (canGenerate ? ' pfd-draw-status--ok' : '') },
          statusLine,
        ),
        h(
          'div',
          { className: 'pfd-draw-actions pfd-draw-actions--primary' },
          h(ToolButton, {
            key: 'draw-commit',
            className: 'pfd-btn--primary',
            label: canGenerate
              ? translate('draw.generateWithCount', { count: String(expectedPartCount) })
              : translate('tool.commit'),
            onClick: handleCommitParts,
            disabled: !canGenerate,
          }),
        ),
        h(
          'div',
          { className: 'pfd-actions pfd-actions--separate' },
          h(ToolButton, {
            key: 'draw-clear',
            label: translate('draw.clear'),
            onClick: clearDrawingsNow,
            danger: true,
            disabled: !hasDraft && !hasGuideSelection,
            title: translate('draw.clearHint'),
          }),
        ),
        h(Switch, {
          checked: drawSnap,
          onChange: setDrawSnap,
          label: translate('draw.snap'),
          hint: translate('draw.snapHint'),
          className: 'pfd-draw-snap',
        }),
        h(
          'div',
          { className: 'pfd-note' },
          mode === 'erase'
            ? translate('draw.opsHintErase')
            : mode === 'selectPoints'
              ? translate('draw.opsHintPick')
              : hasDraft || hasGuideSelection
                ? translate('draw.opsHint')
                : translate('draw.empty'),
        ),
      );
    };

    /* ---- right panel resize (drag the left edge) ---- */
    const handlePanelHandleStart = (side, event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = side === 'left' ? leftPanelWidth : rightPanelWidth;
      let moved = false;
      const onMove = (moveEvent) => {
        if (Math.abs(moveEvent.clientX - startX) <= 3) return;
        moved = true;
        document.body.classList.add('pfd-resizing');
        const delta = side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
        const min = side === 'left' ? 200 : 220;
        const max = side === 'left' ? 420 : 460;
        const next = Math.round(Math.min(max, Math.max(min, startWidth + delta)));
        if (side === 'left') setLeftPanelWidth(next);
        else setRightPanelWidth(next);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.classList.remove('pfd-resizing');
        if (!moved) {
          if (side === 'left') setLeftPanelCollapsed((value) => !value);
          else setRightPanelCollapsed((value) => !value);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
    const handlePanelHandleKey = (side, event) => {
      const step = event.shiftKey ? 24 : 8;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (side === 'left') setLeftPanelCollapsed((value) => !value);
        else setRightPanelCollapsed((value) => !value);
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const grow = (side === 'left' && event.key === 'ArrowRight') || (side === 'right' && event.key === 'ArrowLeft');
      if (side === 'left') {
        setLeftPanelWidth((value) => Math.min(420, Math.max(200, value + (grow ? step : -step))));
      } else {
        setRightPanelWidth((value) => Math.min(460, Math.max(220, value + (grow ? step : -step))));
      }
    };

    /* ---- inspector section stack ---- */
    const hasDrawDraft =
      drawContours.length > 0 || drawPoints.length > 0 || draftOpenChainCount > 0 || hasGuideSelection;
    const showDrawSection = workspace === 'drawing' && view === '2d' &&
      (drawToolActive || (hasDrawDraft && selectedPartIds.length === 0));
    const showMaterialSection = view === '2d' || workspace === 'free';
    const showReferenceSection = view === '2d';
    const showSnapshotsSection = snapshotsAvailable;

    const partsHint =
      selectedPartIds.length > 1
        ? translate('section.parts.selected', { count: String(selectedPartIds.length) })
        : selectedPartIds.length === 1
          ? nameOf(selectedPartIds[0])
          : translate('section.parts.none');
    const drawHint = mode === 'edit'
      ? (nameOf(selectedPartId) || translate('draw.sub.partEdit'))
      : hasDrawDraft
        ? translate('section.draw.counts', { rings: String(drawContours.length), points: String(drawPoints.length) })
        : null;
    const materialHint = null; // A/B 已由区块头的小圆切换器表达，不再重复文字
    const referenceHint = referenceMeta ? referenceMeta.name : null;
    const snapshotsHint = snapshots.length > 0
      ? translate('section.snapshots.count', { count: String(snapshots.length) })
      : null;

    // 把「零件」面板内部的 5 张卡片提升成同级区块：纯呈现层拆分，业务函数不动。
    const partsView = (() => {
      const element = renderPartsPanel();
      const children = React.Children.toArray(element && element.props ? element.props.children : []);
      const cards = [];
      const extras = [];
      for (const child of children) {
        if (!child || !child.props) {
          if (child !== null && child !== undefined) extras.push(child);
          continue;
        }
        const cls = typeof child.props.className === 'string' ? child.props.className : '';
        if (cls.includes('pfd-props-title')) continue;
        if (!cls.includes('pfd-section')) {
          extras.push(child);
          continue;
        }
        const kids = React.Children.toArray(child.props.children);
        const titleNode = kids[0];
        const titleCls = titleNode && titleNode.props && typeof titleNode.props.className === 'string'
          ? titleNode.props.className
          : '';
        const titled = titleCls.includes('pfd-section-title');
        const title = titled ? titleNode.props.children : null;
        cards.push({
          id: 'parts-card-' + String(title || cards.length),
          title: title || translate('props.title'),
          body: titled ? kids.slice(1) : kids,
          action: cls.includes('pfd-part-actions'),
        });
      }
      return { cards, extras };
    })();
    const partsSummaryCard = partsView.cards.find((card) => !card.action) || null;
    const partsActionCard = partsView.cards.find((card) => card.action) || null;
    const partsExtraCards = partsView.cards.filter((card) => !card.action && card !== partsSummaryCard);
    const block = (children) => h('div', { className: 'pfd-stack-block' }, children);
    // 两张卡片的正文都来自 React.Children.toArray（自带 .0/.1/… 前缀 key），
    // 合并到同一个 block 前必须重新编 key，否则 key 冲突会让 React 复制/遗漏节点。
    const withUniqueKeys = (nodes, prefix) =>
      nodes.map((node, index) =>
        React.isValidElement(node) ? React.cloneElement(node, { key: prefix + '-' + index }) : node,
      );
    // 「操作」不再单独成区块：动作按钮接在「零件」区块末尾，用一条分隔线隔开。
    const partsCardBody = () =>
      block([
        ...withUniqueKeys(partsView.extras, 'parts-extra'),
        ...(partsSummaryCard ? withUniqueKeys(partsSummaryCard.body, 'parts-summary') : []),
        partsActionCard && partsSummaryCard
          ? h('div', { key: 'parts-actions-divider', className: 'pfd-stack-divider' })
          : null,
        ...(partsActionCard ? withUniqueKeys(partsActionCard.body, 'parts-actions') : []),
      ]);
    const partsCardDescriptors = [
      {
        id: 'parts',
        title: translate('props.title'),
        hint: partsHint,
        visible: true,
        accessory: null,
        body: partsCardBody,
      },
      ...partsExtraCards.map((card) => ({
        id: card.id,
        title: card.title,
        hint: null,
        visible: true,
        accessory: null,
        body: () => block(card.body),
      })),
    ];

    const sectionDescriptors = [
      ...partsCardDescriptors,
      {
        id: 'draw',
        title: translate('draw.title'),
        hint: drawHint,
        visible: showDrawSection,
        body: renderDrawPanel,
      },
      {
        id: 'material',
        title: translate('material.title'),
        hint: materialHint,
        visible: showMaterialSection,
        body: view === '3d' ? renderThicknessPanel : renderTexturePanel,
      },
      {
        id: 'reference',
        title: translate('reference.title'),
        hint: referenceHint,
        visible: showReferenceSection,
        accessory: null,
        body: renderReferencePanel,
      },
      {
        id: 'snapshots',
        title: translate('snapshots.title'),
        hint: snapshotsHint,
        visible: showSnapshotsSection,
        accessory: null,
        body: renderSnapshotsPanel,
      },
    ];

    // 区块内部的渲染错误只影响该区块，避免一次性把整个面板渲染成白屏。
    const renderPanelBodySafely = (render) => {
      try {
        return render();
      } catch (error) {
        console.error('[paper-fold] inspector section failed', error);
        return h('div', { className: 'pfd-note pfd-note--warn' }, translate('panel.sectionError'));
      }
    };

    const sectionNodes = sectionDescriptors
      .filter((descriptor) => descriptor.visible)
      .map((descriptor) => {
        const collapsed = isSectionCollapsed(descriptor.id);
        const content = renderPanelBodySafely(descriptor.body);
        return h(
          InspectorSection,
          {
            key: descriptor.id,
            id: descriptor.id,
            title: descriptor.title,
            hint: descriptor.hint,
            accessory: descriptor.accessory,
            collapsed,
            onToggle: () => toggleSection(descriptor.id),
          },
          content,
        );
      });

    const rightSidebar = h(
      'aside',
      {
        className: 'pfd-sidebar pfd-sidebar--right',
        style: { '--pfd-right-width': rightPanelWidth + 'px' },
      },
      h(
        'div',
        {
          className: 'pfd-side-handle pfd-side-handle--right',
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': translate('layout.resizeRight'),
          title: translate('layout.collapseRight'),
          tabIndex: 0,
          onPointerDown: (event) => handlePanelHandleStart('right', event),
          onKeyDown: (event) => handlePanelHandleKey('right', event),
        },
        h('span', { className: 'pfd-side-handle-grip', 'aria-hidden': 'true' }),
      ),
      h(
        'div',
        { className: 'pfd-panel-body pfd-panel-body--stack', ref: panelBodyRef },
        sectionNodes,
      ),
    );

    /* ---- bottom status bar ---- */
    const statusBar = h(
      'footer',
      { className: 'pfd-statusbar' },
      h('span', { className: 'pfd-status-text', title: statusText }, statusText),
      hasGuideSelection
        ? h(
            'button',
            {
              type: 'button',
              className: 'pfd-status-copy',
              title: translate('footer.copySvgHint'),
              'aria-label': translate('footer.copySvgHint'),
              onClick: handleCopyGuideSelectionSvg,
            },
            translate('footer.copySvg'),
          )
        : null,
      h(
        'span',
        { className: 'pfd-status-meta' },
        h(
          'span',
          { key: 'counts', className: 'pfd-status-item' },
          translate('footer.counts', {
            parts: partCount,
            vertices: verticalCount,
            segs: segmentCount,
          }),
        ),
        h(
          'span',
          { key: 'view', className: 'pfd-status-item' },
          translate('footer.view', {
            view: view === '3d' ? translate('view.3d') : translate('view.2d'),
          }),
        ),
        h(
          'span',
          { key: 'tool', className: 'pfd-status-item' },
          translate('footer.tool', {
            tool: translate(MODE_LABEL_KEYS[mode] || 'tool.select'),
          }),
        ),
        avoidedCount > 0
          ? h(
              'span',
              { key: 'avoided', className: 'pfd-status-item pfd-status-item--avoid' },
              translate('footer.avoided', { count: String(avoidedCount) }),
            )
          : null,
        storageKind
          ? h(
              singleProjectMode ? 'button' : 'span',
              {
                key: 'storage',
                className: 'pfd-status-item' + (singleProjectMode ? ' pfd-status-storage-button' : ''),
                ...(singleProjectMode
                  ? {
                      type: 'button',
                      title: translate('storage.notice.reopen'),
                      'aria-label': translate('storage.notice.reopen'),
                      onClick: () => setStorageNoticeOpen(true),
                    }
                  : {}),
              },
              translate('footer.storage', {
                storage: translate(
                  storageKind === 'http'
                    ? 'footer.storage.disk'
                    : storageKind === 'indexeddb'
                      ? 'footer.storage.indexeddb'
                      : storageKind === 'local-migrated'
                        ? 'footer.storage.migrated'
                        : storageKind === 'local'
                          ? 'footer.storage.local'
                          : 'footer.storage.unknown',
                ),
              }),
            )
          : null,
        backend
          ? h(
              'span',
              { key: 'backend', className: 'pfd-status-item' },
              translate('footer.backend', { backend }),
            )
          : null,
      ),
    );

    const snapshotTimeline = workspace === 'animation' ? renderSnapshotTimeline() : null;
    const storageNotice = singleProjectMode && storageNoticeOpen
      ? h(
          'div',
          {
            className: 'pfd-storage-notice',
            role: 'region',
            'aria-label': translate('storage.notice.title'),
          },
          h(
            'div',
            { className: 'pfd-storage-notice-copy' },
            h('strong', { className: 'pfd-storage-notice-title' }, translate('storage.notice.title')),
            h('span', null, translate('storage.notice.body')),
          ),
          h(
            'div',
            { className: 'pfd-storage-notice-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-btn pfd-storage-notice-btn pfd-storage-notice-btn--primary',
                disabled: fdmBusy !== null,
                onClick: handleExportFdm,
              },
              translate(fdmBusy === 'export' ? 'fdm.exporting' : 'storage.notice.export'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'pfd-btn pfd-storage-notice-btn',
                onClick: dismissStorageNotice,
              },
              translate('storage.notice.dismiss'),
            ),
          ),
        )
      : null;

    return h(
      'div',
      { className: 'pfd-app' + (isAnimationMode ? ' pfd-app--animation' : '') },
      toolbar,
      storageNotice,
      h('input', {
        type: 'file',
        ref: fdmInputRef,
        accept: '.fdm,application/zip',
        style: { display: 'none' },
        'aria-hidden': 'true',
        onChange: handleImportFdmFile,
      }),
      globalSettingsPopover,
      h(
        'div',
        {
          className: 'pfd-main',
          style: { '--pfd-sidebar-cover': timelineCoverHeight + 'px' },
        },
        leftPanelCollapsed ? null : leftSidebar,
        h(
          'div',
          { className: 'pfd-workspace' },
          canvas,
        ),
        rightPanelCollapsed ? null : rightSidebar,
        snapshotTimeline
          ? h('div', { className: 'pfd-timeline-overlay', ref: timelineOverlayRef }, snapshotTimeline)
          : null,
      ),
      projectsModalOpen
        ? h(
            'div',
            {
              className: 'pfd-modal-backdrop',
              role: 'presentation',
              onPointerDown: (event) => {
                if (event.target === event.currentTarget) setProjectsModalOpen(false);
              },
            },
            h(
              'div',
              {
                className: 'pfd-projects-modal',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('projects.title'),
                onPointerDown: (event) => event.stopPropagation(),
              },
              h(
                'div',
                { className: 'pfd-projects-head' },
                h('span', { className: 'pfd-projects-title' }, translate('projects.title')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pfd-projects-close',
                    title: translate('projects.close'),
                    'aria-label': translate('projects.close'),
                    onClick: () => setProjectsModalOpen(false),
                  },
                  '×',
                ),
              ),
              h('input', {
                className: 'pfd-projects-search',
                type: 'search',
                value: projectsQuery,
                placeholder: translate('projects.search'),
                onChange: (event) => setProjectsQuery(event.target.value),
                autoFocus: true,
              }),
              h(
                'div',
                { className: 'pfd-projects-list' },
                (() => {
                  const query = projectsQuery.trim().toLowerCase();
                  const at = (project) => Date.parse(project.lastOpenedAt || project.updatedAt || '') || 0;
                  const list = [...storageProjects]
                    .sort((a, b) => at(b) - at(a))
                    .filter((project) => !query || String(project.name || '本地项目').toLowerCase().includes(query));
                  if (list.length === 0) return h('div', { className: 'pfd-empty-panel' }, translate('projects.empty'));
                  return list.map((project) =>
                    h(
                      'button',
                      {
                        key: 'modal-project-' + project.id,
                        type: 'button',
                        className: 'pfd-project-row' + (project.id === currentProjectId ? ' pfd-project-row--active' : ''),
                        onClick: () => {
                          if (project.id === currentProjectId) {
                            setProjectsModalOpen(false);
                            return;
                          }
                          Promise.resolve(activateStoredProject(project.id)).then((ok) => {
                            if (!ok) return;
                            window.location.reload();
                          });
                        },
                      },
                      h(
                        'span',
                        { className: 'pfd-project-row-main' },
                        h('span', { className: 'pfd-project-row-name' }, project.name || '本地项目'),
                        h(
                          'span',
                          { className: 'pfd-project-row-meta' },
                          'r' + project.revision + ' · ' + (formatProjectWhen(project) || translate('projects.timeUnknown')),
                        ),
                      ),
                      project.id === currentProjectId
                        ? h('span', { className: 'pfd-project-row-current' }, translate('projects.current'))
                        : h('span', { className: 'pfd-project-row-open' }, translate('projects.open')),
                    ),
                  );
                })(),
              ),
            ),
          )
        : null,
      partMenu
        ? h(
            'div',
            {
              ref: partMenuRef,
              className: 'pfd-context-menu',
              role: 'menu',
              'aria-label': nameOf(partMenu.partId),
              style: { left: partMenu.x + 'px', top: partMenu.y + 'px' },
            },
            h('div', { className: 'pfd-context-menu-title' }, nameOf(partMenu.partId)),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                className: 'pfd-context-menu-item pfd-context-menu-item--danger',
                onClick: handlePartMenuDelete,
              },
              translate('props.deletePart'),
            ),
          )
        : null,
      (toast || bindToast) ? h('div', { className: 'pfd-toast', role: 'status' }, toast || bindToast) : null,
      invertConfirmOpen
        ? h(
            'div',
            { className: 'pfd-migration-backdrop', role: 'presentation' },
            h(
              'div',
              {
                className: 'pfd-migration-dialog pfd-invert-confirm',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('props.invertHinges'),
              },
              h('div', { className: 'pfd-migration-title' }, translate('props.invertHinges')),
              h('div', { className: 'pfd-note' }, translate('props.invertConfirm')),
              h(
                'div',
                { className: 'pfd-migration-actions' },
                h(ToolButton, {
                  key: 'invert-cancel',
                  label: translate('common.cancel'),
                  onClick: () => setInvertConfirmOpen(false),
                }),
                h(ToolButton, {
                  key: 'invert-all',
                  label: translate('props.invertHinges'),
                  onClick: handleConfirmInvertAll,
                  danger: true,
                }),
              ),
            ),
          )
        : null,
      aboutOpen
        ? h(
            'div',
            {
              className: 'pfd-calibration-backdrop',
              role: 'presentation',
              onClick: () => setAboutOpen(false),
            },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog pfd-about-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('about.title'),
                onClick: (event) => event.stopPropagation(),
              },
              h('div', { className: 'pfd-calibration-title' }, translate('about.title')),
              h('div', { className: 'pfd-about-version' }, translate('about.version') + ' v' + APP_VERSION),
              h('p', { className: 'pfd-about-description' }, translate('about.description')),
              h(
                'div',
                { className: 'pfd-about-meta' },
                h('span', null, translate('about.author') + '：' + translate('about.authorName')),
              ),
              h(
                'div',
                { className: 'pfd-calibration-actions' },
                h(
                  'button',
                  { type: 'button', className: 'pfd-btn pfd-btn--active', onClick: () => setAboutOpen(false) },
                  translate('about.close'),
                ),
              ),
            ),
          )
        : null,
      mode === 'calibrate' && calibrationPoints.length === 2
        ? h(
            'div',
            {
              className: 'pfd-calibration-backdrop',
              role: 'presentation',
              onKeyDown: (event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  handleCalibrationCancel();
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  handleCalibrationConfirm();
                }
              },
            },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('calibration.title'),
              },
              h('div', { className: 'pfd-calibration-title' }, translate('calibration.title')),
              h('div', { className: 'pfd-note' }, translate('calibration.hint')),
              h(
                'div',
                { className: 'pfd-segmented pfd-calibration-target', role: 'group', 'aria-label': translate('calibration.target') },
                [
                  ['model', 'calibration.target.model'],
                  ['reference', 'calibration.target.reference'],
                  ['both', 'calibration.target.both'],
                ].map(([key, labelKey]) =>
                  h(
                    'button',
                    {
                      key,
                      type: 'button',
                      className: 'pfd-segment' + (calibrationTarget === key ? ' pfd-segment--active' : ''),
                      'aria-pressed': calibrationTarget === key ? 'true' : 'false',
                      disabled: key !== 'model' && !hasReferenceLayerForCalibration,
                      title: key !== 'model' && !hasReferenceLayerForCalibration
                        ? translate('calibration.targetNoReference')
                        : translate(labelKey),
                      onClick: () => setCalibrationTarget(key),
                    },
                    translate(labelKey),
                  ),
                ),
              ),
              h('div', { className: 'pfd-note' }, translate('calibration.targetHint')),
              h(
                'div',
                { className: 'pfd-calibration-measure' },
                translate('calibration.measured', { value: calibrationMeasured.toFixed(4) }),
                calibrationPreviewFactor !== null
                  ? ' · ' +
                    translate('calibration.factor', {
                      value: calibrationPreviewFactor.toFixed(4),
                    })
                  : '',
              ),
              h(
                'div',
                { className: 'pfd-calibration-row' },
                h('span', { className: 'pfd-field-label' }, translate('calibration.distance')),
                h('input', {
                  className: 'pfd-number',
                  type: 'number',
                  min: 0,
                  step: 'any',
                  value: calibrationDistance,
                  autoFocus: true,
                  onChange: (event) => {
                    setCalibrationDistance(event.target.value);
                    setCalibrationError('');
                  },
                  'aria-label': translate('calibration.distance'),
                }),
                h(
                  'select',
                  {
                    className: 'pfd-select',
                    value: calibrationUnit,
                    onChange: (event) => setCalibrationUnit(event.target.value),
                    'aria-label': translate('calibration.unit'),
                  },
                  h('option', { value: 'mm' }, 'mm'),
                  h('option', { value: 'cm' }, 'cm'),
                  h('option', { value: 'm' }, 'm'),
                ),
              ),
              calibrationError
                ? h('div', { className: 'pfd-calibration-error', role: 'alert' }, calibrationError)
                : null,
              h(
                'div',
                { className: 'pfd-calibration-actions' },
                h(
                  'button',
                  { type: 'button', className: 'pfd-btn', onClick: handleCalibrationCancel },
                  translate('calibration.cancel'),
                ),
                h(
                  'button',
                  { type: 'button', className: 'pfd-btn pfd-btn--active', onClick: handleCalibrationConfirm },
                  translate('calibration.confirm'),
                ),
              ),
            ),
          )
        : null,
      projectNameEditing
        ? h(
            'div',
            {
              className: 'pfd-calibration-backdrop',
              role: 'presentation',
              onClick: handleCancelRenameProject,
            },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('file.renameTitle'),
                onClick: (event) => event.stopPropagation(),
              },
              h('div', { className: 'pfd-calibration-title' }, translate('file.renameTitle')),
              h(
                'label',
                { className: 'pfd-project-name-field' },
                h('span', { className: 'pfd-field-label' }, translate('file.projectName')),
                h('input', {
                  className: 'pfd-number pfd-project-name-input',
                  type: 'text',
                  value: projectNameDraft,
                  autoFocus: true,
                  maxLength: 120,
                  onChange: (event) => setProjectNameDraft(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleCommitRenameProject();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      handleCancelRenameProject();
                    }
                  },
                  'aria-label': translate('file.projectName'),
                }),
              ),
              h(
                'div',
                { className: 'pfd-confirm-actions' },
                h(ToolButton, {
                  key: 'rename-cancel',
                  label: translate('common.cancel'),
                  onClick: handleCancelRenameProject,
                  disabled: projectNameSavingRef.current,
                }),
                h(ToolButton, {
                  key: 'rename-confirm',
                  label: translate('common.confirm'),
                  onClick: handleCommitRenameProject,
                  disabled: projectNameSavingRef.current,
                }),
              ),
            ),
          )
        : null,
      fdmImportConfirmOpen
        ? h(
            'div',
            { className: 'pfd-calibration-backdrop', role: 'presentation' },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('fdm.import'),
              },
              h('div', { className: 'pfd-calibration-title' }, translate('fdm.import')),
              h(
                'div',
                { className: 'pfd-note' },
                translate(singleProjectMode ? 'fdm.importConfirmStatic' : 'fdm.importConfirm'),
              ),
              h(
                'div',
                { className: 'pfd-confirm-actions' },
                h(ToolButton, {
                  key: 'fdm-import-cancel',
                  label: translate('common.cancel'),
                  onClick: () => setFdmImportConfirmOpen(false),
                }),
                h(ToolButton, {
                  key: 'fdm-import-confirm',
                  label: translate('common.confirm'),
                  onClick: handleConfirmFdmImport,
                  danger: singleProjectMode,
                }),
              ),
            ),
          )
        : null,
      newProjectConfirmOpen
        ? h(
            'div',
            { className: 'pfd-calibration-backdrop', role: 'presentation' },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate(
                  projectDialogKind === 'saveAs'
                    ? 'file.saveAsTitle'
                    : singleProjectMode ? 'file.resetTitle' : 'file.newTitle',
                ),
              },
              h(
                'div',
                { className: 'pfd-calibration-title' },
                translate(
                  projectDialogKind === 'saveAs'
                    ? 'file.saveAsTitle'
                    : singleProjectMode ? 'file.resetTitle' : 'file.newTitle',
                ),
              ),
              h(
                'div',
                { className: 'pfd-note' },
                translate(
                  projectDialogKind === 'saveAs'
                    ? 'file.saveAsConfirm'
                    : singleProjectMode ? 'file.resetConfirm' : 'file.newConfirm',
                ),
              ),
              singleProjectMode
                ? h('div', { className: 'pfd-file-menu-current' }, projectName || translate('file.currentProjectLabel'))
                : null,
              h(
                'label',
                {
                  className: 'pfd-project-name-field',
                  style: singleProjectMode ? { display: 'none' } : undefined,
                },
                h('span', { className: 'pfd-field-label' }, translate('file.projectName')),
                h('input', {
                  className: 'pfd-number pfd-project-name-input',
                  type: 'text',
                  value: newProjectName,
                  placeholder: newProjectPlaceholder,
                  autoFocus: !singleProjectMode,
                  maxLength: 120,
                  onChange: (event) => setNewProjectName(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleConfirmNewProject();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      handleCancelNewProject();
                    }
                  },
                  'aria-label': translate('file.projectName'),
                }),
                h('span', { className: 'pfd-note' }, translate('file.projectNameHint')),
              ),
              h(
                'div',
                { className: 'pfd-confirm-actions' },
                h(ToolButton, {
                  key: 'cancel-new',
                  label: translate('common.cancel'),
                  onClick: handleCancelNewProject,
                  disabled: newProjectBusy,
                }),
                h(ToolButton, {
                  key: 'confirm-new',
                  label: projectDialogKind === 'saveAs'
                    ? (newProjectBusy ? translate('file.savingAs') : translate('file.saveAs'))
                    : (newProjectBusy ? translate('file.creating') : translate(singleProjectMode ? 'file.resetCurrent' : 'tool.new')),
                  onClick: handleConfirmNewProject,
                  danger: true,
                  disabled: newProjectBusy,
                }),
              ),
            ),
          )
        : null,
      copyFreePoseConfirmOpen
        ? h(
            'div',
            { className: 'pfd-calibration-backdrop', role: 'presentation' },
            h(
              'div',
              {
                className: 'pfd-calibration-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': translate('timeline.copyFreePoseTitle'),
              },
              h('div', { className: 'pfd-calibration-title' }, translate('timeline.copyFreePoseTitle')),
              h('div', { className: 'pfd-note' }, translate('timeline.copyFreePoseConfirm')),
              h(
                'div',
                { className: 'pfd-note' },
                copyFreePoseCanOverwrite
                  ? translate('timeline.copyFreePoseActive')
                  : translate('timeline.copyFreePoseInactive'),
              ),
              h(
                'div',
                { className: 'pfd-confirm-actions' },
                h(ToolButton, {
                  key: 'cancel-copy-pose',
                  label: translate('common.cancel'),
                  onClick: handleCancelCopyFreePose,
                }),
                h(ToolButton, {
                  key: 'confirm-copy-pose',
                  label: translate('timeline.copyFreePoseAction'),
                  onClick: handleConfirmCopyFreePose,
                  active: true,
                }),
              ),
            ),
          )
        : null,
      statusBar,
    );
  }

  App.displayName = 'FoldlemeApp';
  return App;
}
