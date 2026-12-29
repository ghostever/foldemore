/**
 * 折的猫 — Three.js 场景层（WebGPU 优先，自动降级 WebGL2）
 *
 * 契约：docs/INTERFACES.md §4。职责：
 *  - 单 Scene + 双相机（2D 正交俯视 / 3D 透视斜视）；
 *  - 每个零件一个 Group，矩阵来自 core `computeMatrices(state, state.globalThickness)`；
 *  - 2D/3D 相机操作、拾取（pick / planePoint）、3D 折叠拖拽；
 *  - 脏标记渲染循环、ResizeObserver、幂等 sync、完整 dispose。
 *
 * V2 增量（docs/INTERFACES.md §10.4）：
 *  - z=0 半透明自适应参考网格（state.showGrid）；
 *  - 容器右上角 SVG XYZ 轴指示（随相机朝向更新，不新增渲染 pass）；
 *  - part.visible 可见性、法线箭头只显示选中零件 + 直接父零件；
 *  - 屏幕空间 ribbon 边线（真实像素宽度、可配置颜色、遮挡 x-ray pass）；
 *  - 铰链加粗红线 + 选中零件红色圆柱；
 *  - assignHinge 模式半透明其余零件且 pick 只针对选中零件。
 *
 * V3 修正：
 *  - 3D 透视相机改为 Z-up（up=(0,0,1)，球坐标绕世界 Z 轴，φ 自 +Z 起算），
 *    网格呈水平面、+Z 朝上；2D 正交相机保持不变；
 *  - z=0 网格固定绑定世界原点，尺寸只由 state.vertices 平面包围盒推导，
 *    折叠刻度 / 拖拽 / 复位时网格不移动、不缩放；
 *  - 边线绘制挤出实体轮廓：thickness>0 时包含底面环、顶面环与每个环顶点的竖向棱边
 *    （带 epsilon 偏移避免 z-fighting），thickness=0 仍为平面环线。
 *
 * V4 修正：
 *  - 铰链（红线 ribbon / 选中零件圆柱 / 3D 拾取线）统一贴在零件局部 z=0 基准面，
 *    厚度>0 时也不上挤出顶面，红色仍置顶（depthTest=false / 高 renderOrder）；
 *  - 边线宽度分级：环线（平面环、底环、顶环）用 edgeWidth，挤出竖向棱边用 50%，
 *    可见 pass 与遮挡 x-ray pass 共用同一份几何；
 *  - 2D 图纸模式强制摊平顶视：矩阵只取 baseMatrix（忽略 foldStep/父子旋转/避让偏移，
 *    数据不改），切回 3D 恢复真实折叠矩阵；视图切换会强制重算矩阵并重建边线等。
 *
 * V8 修正：
 *  - 法线箭头不再读取 showNormals 字段：仅 3D 显示「选中零件 + 其直接父零件」，
 *    选中件高亮红 #FF3B30、父件青 #00E5FF（颜色缓存，仅变化时 setColor）；
 *  - 选中零件整体 silhouette 外轮廓：基于当前渲染几何（thickMesh / sheetMesh）
 *    的正/背面与边邻接计算 silhouette，屏幕空间 ribbon 只画外侧半宽，
 *    默认粉红 #D8516B（全局设置「选中高亮」可改，默认避开 A 面黄）、宽度 edgeWidth*2+1（≥3px）、
 *    depthTest=true、renderOrder 25；选中零件的顶点圆点也用同一高亮色。
 *
 * V9 增量：
 * V15 增量（自由零件手柄）：
 *  - 3D Blender 风格自由变换手柄：世界轴三箭头平移 + 三圆环旋转，屏幕尺寸近似恒定、
 *    depthTest=false 置顶；指针命中优先于 orbit/fold；构造世界增量后通过
 *    onFreeTransform(partId, matrix16) 交给 App 写 part.freeMatrix（缺失时仅内部预览）。
 *  - 平移拖动时额外显示贯穿视口的轴辅助虚线（颜色跟随轴，depthTest=false 置顶）。
 *
 * V14 增量（sky 分支）：
 *  - 3D 不同零件实体表面相交线：仅 visible 零件、thickness>0、按世界 AABB 配对，
 *    三角形边-平面交点求交；屏幕空间 ribbon（真实像素宽度 = edgeWidth*0.5、颜色
 *    edgeColor、opacity 0.5、depthTest），带签名缓存/线段上限/折叠拖拽节流。
 *
 * V13 增量（task-21）：
 *  - 父子箭头范围收敛为「选中零件 + 其直接父件」单条；选中无父件的父件不显示；
 *  - PNG 参考图层：state.referenceImage/referenceTransform，仿射 mesh（z=-0.02、
 *    opacity 0.65、depthTest、renderOrder -16），异步贴图，参与 computeBounds。
 *
 * V12 增量（task-20）：
 *  - 绘制草稿改为明亮黄 #FFE23D，renderOrder 40/41/42 盖在顶点/吸附点之上；
 *  - hover 顶点标记优先于 snap（避免切换工具后橘点串位）；
 *  - 参考线判定 guide 标记优先，showGuides=false 时同时隐藏 guide 顶点；
 *  - 2D 父子关系箭头 SVG 覆盖层（洋红折线：parent center → hinge mid → child center，
 *    两端箭头；无 hinge 退化为直线），z-index 3、pointer-events:none、随相机/状态更新。
 *
 * V11 增量（task-19）：
 *  - SVG 导入参考线：state.lineSegs 中不被任何 part.edgeIds 拥有的 loose 线段，
 *    用 scene root 的青色 LineSegments（#4FD8FF、opacity 0.55、z=-0.01、
 *    renderOrder 低于零件边线）绘制；仅 2D 且 state.showGuides !== false 时可见。
 *
 *  - 2D 图纸模式（view=2d + mode=select + 选中件可见）显示 DOM/SVG 变换手柄：
 *    中心 pivot（拖动只移动手柄原点）、旋转圆环（回调 rotate center/angle 增量）、
 *    L 形 X/Y 轴箭头（轴向锁定 translate dx/dy）；像素尺寸恒定、随相机实时投影，
 *    通过 onTransform2D 回调交给 App/store，scene 内只读 state。
 *
 * 说明：
 *  - 颜色只来自 core 几何的 `colors` 顶点属性（MeshBasicMaterial vertexColors），
 *    不使用灯光 / ShaderMaterial / NodeMaterial / addons。仅导入 'three/webgpu'。
 *  - core 的 `colors` 是按文档美术色（#FFDD00 等，sRGB 语义）给出的 0..1 数值，
 *    而 three 的顶点色属性处于线性工作空间，这里统一做一次 sRGB→线性转换，
 *    否则 WebGPU/WebGL 输出会整体偏亮。
 *  - 2D 顶点圆点：Points 在 WebGPU 后端只支持 1px 点，故 WebGPU 下改用
 *    `MeshBasicMaterial` 的屏幕尺寸小四边形绘制，WebGL2 下仍用 Points（均为契约允许材质）。
 */

import { partLabelAnchors } from './auto-loops.js';
import * as THREE from 'three/webgpu';
import { computeMatrices } from '../core/fold.js';
import {
  DEFAULT_EDGE_SMOOTH_ANGLE,
  DEFAULT_UI_COLORS,
  foldAngle,
  normalizeWorldOffset,
  isPartVisibleInTree,
} from '../core/model.js';
import { hingeBevelSegments, hingeOmitSegments, hingeStage } from '../core/hinge.js';
import { turnAngleDeg } from '../core/geom.js';
import { buildHingeCutRings, buildSheetGeometry, buildThicknessGeometry, SHEET_OFFSET } from '../core/thickness.js';
import { nearestVertex, nearestEdge, pointInRing } from '../core/geom.js';
import { sampleTimeline } from '../core/timeline.js';
import { tr } from './messages.js';

/* ============================== 常量 ============================== */

const COLORS = {
  edge: 0x1b254b, // 普通轮廓线（墨蓝）
  select: 0xd8516b, // 选中 / 悬停（纸感粉红）
  hinge: 0xd8516b, // 铰链轴
  vertex: 0x1b254b, // 顶点
  snap: 0xd8516b, // 吸附点标记
  normal: 0x6fb9eb, // 法线箭头（正方向 / A 面）
  avoid: 0xe6a15c, // 避让偏移指示箭头
};

const NORMAL_HEAD_RATIO = 0.3; // 箭头头部长度占比
const NORMAL_WIDTH_RATIO = 0.12; // 箭头头部宽度占比
const NORMAL_RENDER_ORDER = 30;
const NORMAL_COLOR_SELECTED = 0xd8516b; // 选中零件的法线箭头（纸感粉红）
// 选中零件 silhouette 外轮廓 / 选中顶点圆点的默认色；全局设置里可改（uiColors.selection）。
const OUTLINE_COLOR = DEFAULT_UI_COLORS.selection;
let lastOutlineHex = '';
const OUTLINE_MIN_PX = 3; // 外轮廓最小屏幕宽度
const OUTLINE_RENDER_ORDER = 25; // 高于普通边线（14/15/16），低于铰链
const OUTLINE_INNER_OVERLAP_PX = 0.5; // 内侧重叠，防缝隙
// 顶点数超过该值的零件：逐边 silhouette/顶点圆点会糊成一坨且拖慢渲染，
// 选中时改用包围盒外框表示，顶点圆点不再绘制。
const DENSE_PART_VERTEX_LIMIT = 300;

const VERTEX_PX = 7; // 顶点圆点屏幕像素
const GUIDE_VERTEX_COLOR = 0x245a66; // 导入参考点（深青，米白背景可辨）
const GUIDE_VERTEX_RENDER_ORDER = 2; // 参考点层（低于所有前景覆盖层）
const SNAP_PX = 11; // 吸附点标记屏幕像素
const VERTEX_HIT_PX = 8; // 顶点拾取阈值（像素）
const EDGE_HIT_PX = 6; // 线段拾取阈值（像素）
const LINE_HIT_PX_3D = 6; // 3D 铰链线拾取阈值（像素）
const FOLD_STEP_PX = 14; // 折叠拖拽：每刻度最多 14px（按分度自适应，见 foldPixelsPerStep）
const HINGE_DIAL_RADIUS_PX = 56; // 2D 铰链表盘半径
const HINGE_DIAL_HIT_PX = 72; // 表盘 hover/拖拽热区半径
const HINGE_DIAL_HINGE_HIT_PX = 14; // hover 铰链线的阈值
const HINGE_DIAL_BASE_ANGLE = (-140 * Math.PI) / 180; // 表盘 0° 基准线
const FACE_PICK_RENDER_ORDER = 12; // 面选择高亮，低于边线 ribbon，保住结构轮廓
const FACE_PICK_HOVER = 0xd8516b;
const FACE_PICK_FIRST = 0xffd400;
const FACE_PICK_SECOND = 0x00e5ff;
const FACE_PICK_INVALID = 0xb63b58;
const FACE_PICK_SIDE = 0x2fbf71;
const FACE_PICK_REFERENCE = 0xffb300; // 局部参考面高亮
const FREE_MARKER_RED = 0xd8516b; // 手柄中心参考系标记（世界=圆，局部=方）
const FREE_MARKER_RADIUS = 0.16;
const HINGE_RENDER_ORDER = 999; // 红线永远最后画
const ORBIT_SPEED = 0.008; // 弧度 / 像素
const ZOOM_SPEED = 0.0015; // exp 缩放系数
const CLICK_MOVE_PX = 4; // 小于该位移视为“点击”
const DEFAULT_HALF_HEIGHT = 200; // 空场景 2D 视野半高
const DEFAULT_RADIUS_3D = 400; // 空场景 3D 相机距离
const DEFAULT_CAMERA_FOV = 50;
const MIN_CAMERA_FOV = 10;
const MAX_CAMERA_FOV = 120;

const EDGE_WIDTH_DEFAULT = 2; // 边线屏幕像素宽度默认值
const EDGE_WIDTH_MIN = 1;
const EDGE_WIDTH_MAX = 8;
const HINGE_PX = 3; // 铰链红线屏幕像素宽度
const HINGE_CYLINDER_PX = 2.4; // 红色铰链圆柱半径（屏幕像素，近景不会变粗）
const DIM_OPACITY = 0.25; // assignHinge 模式下非选中零件的不透明度

// z=0 参考网格
const GRID_MINOR_COLOR = 0x76839c;
const GRID_MAJOR_COLOR = 0x53617d;
const GRID_MINOR_OPACITY = 0.20;
const GRID_MAJOR_OPACITY = 0.34;
// 图纸模式专用：主格线 + 小格点，和 3D 地面网格完全分开。
const GRID_2D_MINOR_COLOR = 0xc2cbd7;
const GRID_2D_MAJOR_COLOR = 0xa3aebf;
const GRID_2D_MINOR_OPACITY = 0.22;
const GRID_2D_MAJOR_OPACITY = 0.42;
const GRID_MAX_LINES = 120; // 单方向最大格数，避免极端缩放时炸几何
const GRID_AXIS_X_COLOR = 0xd9534f;
const GRID_AXIS_Y_COLOR = 0x3fae6a;

// 右上角 XYZ 轴指示（SVG 覆盖层，不新增渲染 pass）
const AXIS_GIZMO_PX = 112;
const AXIS_GIZMO_RADIUS = 36;
const AXIS_COLORS = { x: '#d8516b', y: '#6b9e4f', z: '#4f8bd6' };
const AXIS_LIGHT_COLORS = { x: '#F4D3D9', y: '#DDEBD4', z: '#D7E5F5' };
const SVG_NS = 'http://www.w3.org/2000/svg';

// 2D 图纸模式变换手柄（像素尺寸恒定）
const GIZMO_ARM_PX = 70; // X/Y 臂长
const GIZMO_RING_RADIUS = 20; // 旋转圆环半径
const GIZMO_PIVOT_RADIUS = 5; // 中心 pivot 圆点半径
const GIZMO_HIT_STROKE = 14; // 线/环的透明加宽命中区
const GIZMO_X_COLOR = '#ff5d5d';
const GIZMO_Y_COLOR = '#5ddc7a';

// SVG 导入参考线（不属于任何零件的 loose 线段）
const GUIDE_COLOR = 0x2f6f7e; // SVG 参考线：深青，替代米白上发虚的亮青
const GUIDE_OPACITY = 0.85;
const GUIDE_Z = -0.01; // 世界平铺坐标 z，放在零件/网格下方
const GUIDE_RENDER_ORDER = -12; // 低于零件边线（14/15/16），高于网格（-21/-20）
/** 参考层置顶时的 renderOrder：高于选中外轮廓（25），低于铰链（999）与 DOM 手柄/草图层。 */
const REFERENCE_TOP_RENDER_ORDER = 40;
let referenceLayerOnTop = null; // 当前实际应用的置顶状态（避免每帧改材质）

// PNG 参考图（透明贴图，位于参考线/参考点下方）
const REFERENCE_IMG_Z = -0.02;
const REFERENCE_IMG_OPACITY = 0.65;
const REFERENCE_IMG_RENDER_ORDER = -16; // 低于参考线 -12

// 不同零件实体之间的 3D 相交线（屏幕空间 ribbon）
const INTERSECTION_OPACITY = 0.9;
const ENABLE_PART_INTERSECTIONS = true;
const ENABLE_COPLANAR_INTERSECTIONS = false; // 贴合/共面接触不画线，避免盖住铰链红线
const INTERSECTION_WIDTH_PX = 1.2; // 细白色线，屏幕像素宽，不随缩放变粗
const INTERSECTION_RENDER_ORDER = 22;
const INTERSECTION_MAX_SEGMENTS = 3000; // 线段上限保护
const INTERSECTION_MAX_TRIANGLE_TESTS = 400000; // 三角形对测试上限保护

// 3D 自由零件 Blender 风格手柄
const FREE_GIZMO_PX = 92; // 手柄屏幕近似尺寸
const WORLD_CENTER_PX = 92; // 重设世界中心手柄屏幕近似尺寸
const WORLD_CENTER_RED = 0xe23b3b;
const FREE_GIZMO_RENDER_ORDER = 200; // 置顶
const FREE_GIZMO_AXIS_COLORS = { x: 0xff5d5d, y: 0x5ddc7a, z: 0x5da8ff };
const FREE_GIZMO_AXIS_VECTORS = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};
const FREE_GUIDE_DASH_PX = 10; // 轴辅助虚线 dash 屏幕像素
const FREE_GUIDE_GAP_PX = 7;
const FREE_GUIDE_OPACITY = 0.7;

// 绘制草稿（明亮黄，盖在顶点/吸附点之上）
const DRAFT_COLOR = 0x0057ff; // 描线草稿：高对比亮蓝，并配合 3.5px SVG 描边
const DRAFT_RENDER_ORDER = 40;

// 装配骨骼图示（选中件的局部骨架）：父链蓝灰虚线 + 子骨蓝色锥形 + 红色关节
const PARENT_LINK_COLOR = '#7C8FA6';
const PARENT_LINK_WIDTH = 1.5;
const BONE_COLOR = '#1E88E5';
const BONE_STROKE = '#FDFBF7';
const JOINT_COLOR = '#FF2222';
const FOLLOW_COLOR = '#0097A7';
const PARENT_LINK_RENDER_ORDER = 3; // 覆盖层 z-index（transform gizmo 为 4）

/* ============================== 文件内工具 ============================== */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 归一化 3 维向量；长度过小返回 null */
function normalizeVec3(x, y, z) {
  const len = Math.hypot(x, y, z);
  if (!(len > 1e-12)) return null;
  return [x / len, y / len, z / len];
}

/** hex 颜色（#RRGGBB）→ [r,g,b] 0..1（sRGB 语义，与 core 厚度几何的颜色一致） */
function hexToRgb01(hex) {
  const value = typeof hex === 'string' ? hex.trim() : '';
  const match = /^#([0-9a-fA-F]{6})$/.exec(value);
  if (!match) return [0, 0.6667, 0.3333];
  const n = parseInt(match[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** 从 rings 里安全读取点坐标（防御坏数据） */
function pointXY(p) {
  if (!p) return null;
  const x = Array.isArray(p) ? p[0] : p.x;
  const y = Array.isArray(p) ? p[1] : p.y;
  return isNum(x) && isNum(y) ? [x, y] : null;
}

/** 释放 Object3D 树上的 geometry / material */
function disposeObjectTree(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((obj) => {
    const geom = obj.geometry;
    if (geom && typeof geom.dispose === 'function') {
      try {
        geom.dispose();
      } catch {
        /* 忽略 */
      }
    }
    const mat = obj.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m && typeof m.dispose === 'function') {
          try {
            m.dispose();
          } catch {
            /* 忽略 */
          }
        }
      }
    } else if (mat && typeof mat.dispose === 'function') {
      try {
        mat.dispose();
      } catch {
        /* 忽略 */
      }
    }
  });
}

/* ============================== 工厂 ============================== */

/**
 * 创建 3D 场景。
 * @param {{
 *   container: HTMLElement,
 *   getState?: () => object,
 *   onPick?: (pick: object|null) => void,
 *   onHoverPart?: (partId: string|null) => void,
 *   onFoldDelta?: (deltaInt: number) => void,
 *   onHingeFold?: (partId: string, step: number) => void,
 *   onWorldCenterCommit?: (point: [number, number, number]) => void,
 *   onFacePick?: (face: { partId: string, face: 'a'|'b' }) => void,
 *   onTransform2D?: (transform: {type:'translate',dx:number,dy:number}
 *                    | {type:'rotate',center:[number,number],angle:number}) => void,
 *   onFreeTransform?: (partId: string, matrix16: number[]) => void,
 * }} options
 */
export function createScene({
  container,
  getState,
  onPick,
  onHoverPart,
  onFoldDelta,
  onHingeFold,
  onWorldCenterCommit,
  onFacePick,
  onFreeTransforms,
  onTransform2D,
  onFreeTransform,
} = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new Error('createScene: 需要可挂载的 container 元素');
  }

  /* ---------------------------- 基础状态 ---------------------------- */

  let disposed = false;
  let ready = false; // renderer.init() 是否完成
  let rafId = 0;
  let needsRender = true;
  let backendName = 'unknown'; // 'webgpu' | 'webgl2' | 'unknown'
  let isWebGPUBackend = false;
  let initPromiseRef = null; // renderer.init() 的 Promise（dispose 时据此安全释放）

  let currentState = null; // 最近一次 sync 的快照（只读）
  let stageRootIdsOverride = null; // 步骤编辑：仅显示这些根装配组（null = 不限制）
  let timelineVisibilityOverride = null; // 时间轴/步骤预览的根组可见性映射（null = 使用 state）
  let timelineOpacityOverride = null; // 时间轴/步骤预览的根组透明度映射
  let backdropColor = '#E7E5E1'; // 3D 实时背景色；渲染器内部不透明 clear，避免透明 canvas 二次预乘提亮
  let alignMode = false; // 对齐面板的选面模式
  let alignHover = null; // { partId, face }
  let alignFirstFace = null;
  let alignSecondFace = null;
  let lastSyncedState = null; // 用于幂等判断
  let currentView = null; // '2d' | '3d'，首次 sync/setView 时确定
  // 3D 变换手柄的局部参考面 { partId, face }；null = 世界参考系。临时状态，不写项目。
  let gizmoReferenceFace = null;
  // 正在拾取参考零件：拦截铰链/手柄命中，点击画布只用来选零件
  let referencePickMode = false;
  let needInitialFit = true; // 首次拿到内容后是否还要自动 fitView
  let cam2Initialized = false; // 2D 相机是否已初始化/被用户调整过，切回图纸时保持原视角
  let ribbonGeomDirty = true; // 屏幕空间 ribbon 几何需要重建（相机/宽度/轮廓变化）
  let ribbonRebuildCount = 0; // 诊断：ribbon 重建次数
  let lastOutlineSelection = null; // 上一次绘制 outline 的选中零件（变化时置脏重建）
  let camSig = ''; // 相机矩阵签名，用变化判断是否需要重建 ribbon / 轴指示

  const size = { w: 0, h: 0 };

  const warned = new Set();
  function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    try {
      console.warn('[paper-fold scene] ' + message);
    } catch {
      /* 忽略 */
    }
  }

  /* ---------------------------- canvas ---------------------------- */

  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-paper-fold-scene', '1');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  canvas.style.outline = 'none';
  container.appendChild(canvas);

  // 2D 网格用独立的 HTML canvas 画（屏幕空间、像素对齐），避免 WebGL 1px
  // 线段在亚像素平移/缩放下明暗不一和闪烁；放在 WebGL canvas 下面。
  const gridCanvas = document.createElement('canvas');
  gridCanvas.className = 'pfd-grid-canvas';
  gridCanvas.setAttribute('aria-hidden', 'true');
  gridCanvas.style.cssText =
    'position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none;';
  container.insertBefore(gridCanvas, canvas);
  const gridCtx = gridCanvas.getContext ? gridCanvas.getContext('2d') : null;
  let gridCanvasW = 0;
  let gridCanvasH = 0;

  let errorEl = null;

  /* ---------------------------- renderer ---------------------------- */

  let dpr = 1;
  let renderer = null;
  try {
    renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true });
  } catch (err) {
    renderer = null;
    showInitError(err);
  }

  try {
    dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
  } catch {
    dpr = 1;
  }
  if (renderer) {
    try {
      renderer.setPixelRatio(dpr);
    } catch {
      /* 忽略 */
    }
  }

  /* ---------------------------- 场景 / 材质 ---------------------------- */

  const scene = new THREE.Scene();

  // 共享材质：颜色固定，靠“切换材质引用”表达选中/悬停，避免频繁改 uniform。
  const MAT = {
    // 零厚度 sheet 与厚度实体共用：颜色全部来自几何顶点色
    mesh: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    // assignHinge 模式：非选中零件整体半透明
    meshDim: new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: DIM_OPACITY,
      depthWrite: false,
    }),
    // 选中零件的铰链实体圆柱
    hingeCylinder: new THREE.MeshBasicMaterial({
      color: COLORS.hinge,
      depthTest: false,
      depthWrite: false,
    }),
    // 选中零件的整体 silhouette 外轮廓（明黄、加粗）
    outline: new THREE.MeshBasicMaterial({
      color: OUTLINE_COLOR,
      side: THREE.DoubleSide,
      transparent: true, // 进透明队列，renderOrder 保证画在普通边线之后
      opacity: 1,
      depthTest: true,
      depthWrite: false,
    }),
    // 不可见的铰链拾取线（只用于 3D Raycaster；显示交给 ribbon）
    hingePick: new THREE.LineBasicMaterial({
      color: COLORS.hinge,
      depthTest: false,
      depthWrite: false,
    }),
    // 绘制草稿（明亮黄；全部进透明队列以便 renderOrder 生效）
    draftContour: new THREE.LineBasicMaterial({
      color: DRAFT_COLOR,
      linewidth: 3,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.95,
    }),
    draftPoint: new THREE.LineBasicMaterial({
      color: DRAFT_COLOR,
      linewidth: 3,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 1,
    }),
    draftPreview: new THREE.LineBasicMaterial({
      color: DRAFT_COLOR,
      linewidth: 3,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.65,
    }),
  };

  // 2D 预览 B 面时的底色材质：覆盖 A/B 顶点色，让图纸视图看到 B 的蓝面。
  const previewFaceMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  /**
   * 屏幕空间 ribbon 材质缓存：边线颜色/不透明度会随 state 与选中态变化，
   * 用缓存复用材质，避免每次 sync 新建 GPU 资源。
   */
  const ribbonMatCache = new Map();
  function getRibbonMaterial(color, opacity, depthTest) {
    const alpha = clamp(Number(opacity) || 0, 0, 1);
    const key = String(color) + '|' + alpha.toFixed(3) + '|' + (depthTest ? '1' : '0');
    let mat = ribbonMatCache.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: alpha,
        depthTest: !!depthTest,
        depthWrite: false,
      });
      ribbonMatCache.set(key, mat);
    }
    return mat;
  }

  /** 把当前渲染器背景设为 3D 页面背景或指定的导出背景；null 保留透明 alpha。 */
  function applyRendererBackground(background = undefined) {
    if (!renderer) return;
    try {
      if (background === null || background === 'transparent') {
        renderer.setClearColor(new THREE.Color(0x000000), 0);
        return;
      }
      const color = typeof background === 'string' && background.trim() ? background.trim() : backdropColor;
      renderer.setClearColor(new THREE.Color(color), 1);
    } catch { /* 忽略无效颜色 */ }
  }

  function applyLiveBackground() {
    if (currentView === '3d') applyRendererBackground(backdropColor);
    else applyRendererBackground(null);
  }

  /* ---------------------------- 相机 ---------------------------- */

  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 1000);
  ortho.position.set(0, 0, 10);

  const persp = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV, 1, 0.1, 100000);
  persp.position.set(0, 0, 1000);
  persp.up.set(0, 0, 1); // Z-up：3D 视图 +Z 为空间中“上”
  // 轴正视角使用的 3D 正交相机；与 2D 图纸正交相机分开。
  const ortho3d = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100000);
  ortho3d.position.set(0, 0, 1000);
  ortho3d.up.set(0, 0, 1);

  const cam2 = { cx: 0, cy: 0, halfH: DEFAULT_HALF_HEIGHT };
  const textureViewMirror = { active: false, axisX: 0 };
  const cam3 = {
    target: new THREE.Vector3(0, 0, 0),
    radius: DEFAULT_RADIUS_3D,
    theta: -0.75,
    phi: 1.05,
    initialized: false,
    ortho: false,
  };

  let contentSize = DEFAULT_HALF_HEIGHT * 2; // 世界尺寸估计，用于缩放钳制
  let bounds = {
    minX: -1,
    maxX: 1,
    minY: -1,
    maxY: 1,
    minZ: -0.001,
    maxZ: 0.001,
    empty: true,
    hasParts: false,
  };

  /* ---------------------------- 零件记录 ---------------------------- */

  /** @type {Map<string, any>} */
  const partRecords = new Map();
  let timelineHighlightRootId = null;
  let captureClean = false;
  let captureRendering = false;
  let captureRenderTarget = null;
  let captureRenderTargetW = 0;
  let captureRenderTargetH = 0;
  let timelineHighlightHelper = null;
  let partOrder = []; // 当前 partOrder（已过滤掉不存在的零件）

  /* ---------------------------- 点阵图层（2D 顶点 / 吸附点） ---------------------------- */

  /**
   * 一个点阵图层：WebGL2 下用 Points（像素大小生效），WebGPU 下用屏幕尺寸四边形
   * （WebGPU 的 point-list 只能是 1px，PointsMaterial.size 无效）。
   */
  /** 生成圆形点贴图（透明外部）；优先 CanvasTexture，无 2D 上下文时退化为 DataTexture 圆 */
  function createRoundDotTexture(size) {
    const px = Math.max(32, Math.min(128, Math.round(size)));
    let canvas = null;
    try {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
      }
    } catch {
      canvas = null;
    }
    const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx && typeof ctx.beginPath === 'function') {
      try {
        ctx.clearRect(0, 0, px, px);
        const c = px / 2;
        const r = px / 2 - 0.5;
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2, false);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
      } catch {
        /* 退化 */
      }
    }
    // 退化：RGBA DataTexture 圆（抗锯齿边缘）
    const data = new Uint8Array(px * px * 4);
    const c = (px - 1) / 2;
    const r = px / 2 - 1;
    for (let y = 0; y < px; y++) {
      for (let x = 0; x < px; x++) {
        const d = Math.hypot(x - c, y - c);
        let a = 0;
        if (d <= r - 0.5) a = 255;
        else if (d < r + 0.5) a = Math.round((r + 0.5 - d) * 255);
        const i = (y * px + x) * 4;
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = a;
      }
    }
    const tex = new THREE.DataTexture(data, px, px, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  function createDotLayer(colorHex, pixelSize, renderOrder, options = {}) {
    const depthTest = options.depthTest === true;
    const zOffset = isNum(options.zOffset) ? options.zOffset : 0;
    const round = options.round === true;
    const roundTexture = round ? createRoundDotTexture(pixelSize * dpr * 6) : null;
    const pointsGeom = new THREE.BufferGeometry();
    const quadGeom = new THREE.BufferGeometry();
    const pointsMat = new THREE.PointsMaterial({
      color: colorHex,
      size: Math.max(1, pixelSize * dpr),
      sizeAttenuation: false,
      depthTest,
      depthWrite: false,
      transparent: true,
      ...(roundTexture ? { map: roundTexture, alphaTest: 0.05 } : {}),
    });
    const quadMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      depthTest,
      depthWrite: false,
      transparent: true,
      ...(roundTexture ? { map: roundTexture, alphaTest: 0.05 } : {}),
    });
    const points = new THREE.Points(pointsGeom, pointsMat);
    const quads = new THREE.Mesh(quadGeom, quadMat);
    points.renderOrder = renderOrder;
    quads.renderOrder = renderOrder + 1;
    points.frustumCulled = false;
    quads.frustumCulled = false;

    let list = []; // Vec2[]
    let worldPerPx = 0.5;
    let wantedVisible = true;
    let showQuads = false;

    function applyVisibility() {
      const has = list.length > 0;
      points.visible = wantedVisible && !showQuads && has;
      quads.visible = wantedVisible && showQuads && has;
    }

    function writePoints() {
      const n = list.length;
      const arr = new Float32Array(n * 3);
      const uvs = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = list[i][0];
        arr[i * 3 + 1] = list[i][1];
        arr[i * 3 + 2] = zOffset;
        uvs[i * 2] = 0.5;
        uvs[i * 2 + 1] = 0.5;
      }
      pointsGeom.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      if (roundTexture) pointsGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      if (n > 0) pointsGeom.computeBoundingSphere();
      applyVisibility();
    }

    function writeQuads() {
      const n = list.length;
      const arr = new Float32Array(n * 18);
      const uvs = new Float32Array(n * 12);
      const r = Math.max((pixelSize * 0.5 * worldPerPx), 1e-9);
      let o = 0;
      const push = (x, y) => {
        arr[o++] = x;
        arr[o++] = y;
        arr[o++] = zOffset;
      };
      const quadUv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
      for (let i = 0; i < n; i++) {
        const x = list[i][0];
        const y = list[i][1];
        push(x - r, y - r);
        push(x + r, y - r);
        push(x + r, y + r);
        push(x - r, y - r);
        push(x + r, y + r);
        push(x - r, y + r);
        uvs.set(quadUv, i * 12);
      }
      quadGeom.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      if (roundTexture) quadGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      if (n > 0) quadGeom.computeBoundingSphere();
      applyVisibility();
    }

    return {
      points,
      quads,
      setPositions(next) {
        list = Array.isArray(next) ? next : [];
        writePoints();
        writeQuads();
      },
      setWorldPerPx(next) {
        if (!isNum(next) || next <= 0) return;
        if (Math.abs(next - worldPerPx) <= worldPerPx * 1e-4) return;
        worldPerPx = next;
        writeQuads();
      },
      setPixelRatio(next) {
        if (!isNum(next) || next <= 0) return;
        pointsMat.size = Math.max(1, pixelSize * next);
      },
      setBackendWebGPU(flag) {
        showQuads = !!flag;
        applyVisibility();
      },
      setVisible(flag) {
        wantedVisible = !!flag;
        applyVisibility();
      },
      setOpacity(value) {
        const v = Math.min(1, Math.max(0, isNum(value) ? value : 1));
        pointsMat.opacity = v;
        quadMat.opacity = v;
        pointsMat.needsUpdate = true;
        quadMat.needsUpdate = true;
      },
      setColor(hex) {
        try {
          pointsMat.color.set(hex);
          quadMat.color.set(hex);
        } catch {
          /* 非法颜色保持原样 */
        }
      },
      setDepthTest(flag) {
        const next = !!flag;
        if (pointsMat.depthTest === next && quadMat.depthTest === next) return;
        pointsMat.depthTest = next;
        quadMat.depthTest = next;
        pointsMat.needsUpdate = true;
        quadMat.needsUpdate = true;
      },
      setRenderOrder(order) {
        if (!isNum(order)) return;
        points.renderOrder = order;
        quads.renderOrder = order + 1;
      },
      getCount() {
        return list.length;
      },
      isVisible() {
        return !!(points.visible || quads.visible);
      },
      dispose() {
        if (roundTexture) {
          if (pointsMat.map === roundTexture) pointsMat.map = null;
          if (quadMat.map === roundTexture) quadMat.map = null;
          pointsMat.needsUpdate = true;
          quadMat.needsUpdate = true;
          try {
            roundTexture.dispose();
          } catch {
            /* 忽略 */
          }
        }
      },
    };
  }

  // 吸附/悬停标记（橙色，保持最上）
  const snapDots = createDotLayer(COLORS.snap, SNAP_PX, 32);
  // 底层：导入参考点（灰色，depthTest 让它被零件遮挡），z 与参考线一致
  const guideVertexDots = createDotLayer(GUIDE_VERTEX_COLOR, VERTEX_PX, GUIDE_VERTEX_RENDER_ORDER, {
    depthTest: true,
    zOffset: GUIDE_Z,
  });

  /* ---------------------------- 2D 覆盖层（顶点/草稿） ---------------------------- */

  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'overlay-2d';
  scene.add(overlayGroup);

  const draft = {
    contours: new THREE.LineSegments(new THREE.BufferGeometry(), MAT.draftContour),
    points: new THREE.Line(new THREE.BufferGeometry(), MAT.draftPoint),
    preview: new THREE.Line(new THREE.BufferGeometry(), MAT.draftPreview),
  };
  // 尺寸校准：两点连线 + 端点圆点（暖黄色，和绘制草稿区分）
  const calibrationLineMat = new THREE.LineBasicMaterial({
    color: 0xff9f43,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
  });
  const calibrationLine = new THREE.Line(new THREE.BufferGeometry(), calibrationLineMat);
  const calibrationDots = createDotLayer(0xff9f43, 8, DRAFT_RENDER_ORDER + 3, { round: true, zOffset: 0.03 });
  calibrationLine.renderOrder = DRAFT_RENDER_ORDER + 3;
  calibrationLine.frustumCulled = false;
  calibrationLine.visible = false;
  // 高于灰色顶点层（30/31）与吸附点层（32/33），确保新画的线盖住参考点
  draft.contours.renderOrder = DRAFT_RENDER_ORDER;
  draft.points.renderOrder = DRAFT_RENDER_ORDER + 1;
  draft.preview.renderOrder = DRAFT_RENDER_ORDER + 2;
  for (const obj of Object.values(draft)) {
    obj.frustumCulled = false;
    obj.visible = false;
  }
  overlayGroup.add(
    guideVertexDots.points,
    guideVertexDots.quads,
    snapDots.points,
    snapDots.quads,
    draft.contours,
    draft.points,
    draft.preview,
    calibrationLine,
    calibrationDots.points,
    calibrationDots.quads,
  );
  overlayGroup.visible = false;

  /* ============================== z=0 参考网格 ============================== */

  const gridGroup = new THREE.Group();
  gridGroup.name = 'grid-z0';
  const gridMinorMat = new THREE.LineBasicMaterial({
    color: GRID_MINOR_COLOR,
    transparent: true,
    opacity: GRID_MINOR_OPACITY,
    depthTest: true,
    depthWrite: false,
  });
  const gridMajorMat = new THREE.LineBasicMaterial({
    color: GRID_MAJOR_COLOR,
    transparent: true,
    opacity: GRID_MAJOR_OPACITY,
    depthTest: true,
    depthWrite: false,
  });
  const gridMinor = new THREE.LineSegments(new THREE.BufferGeometry(), gridMinorMat);
  const gridMajor = new THREE.LineSegments(new THREE.BufferGeometry(), gridMajorMat);
  gridMinor.renderOrder = -21;
  gridMajor.renderOrder = -20;
  gridMinor.frustumCulled = false;
  gridMajor.frustumCulled = false;

  const grid2DMinorMat = new THREE.LineBasicMaterial({
    color: GRID_2D_MINOR_COLOR,
    transparent: true,
    opacity: GRID_2D_MINOR_OPACITY,
    depthTest: true,
    depthWrite: false,
  });
  const grid2DMajorMat = new THREE.LineBasicMaterial({
    color: GRID_2D_MAJOR_COLOR,
    transparent: true,
    opacity: GRID_2D_MAJOR_OPACITY,
    depthTest: true,
    depthWrite: false,
  });
  const gridMinor2D = new THREE.LineSegments(new THREE.BufferGeometry(), grid2DMinorMat);
  const gridMajor2D = new THREE.LineSegments(new THREE.BufferGeometry(), grid2DMajorMat);
  gridMinor2D.renderOrder = -21;
  gridMajor2D.renderOrder = -20;
  gridMinor2D.frustumCulled = false;
  gridMajor2D.frustumCulled = false;

  // 地板中心 + X/Y 轴：只跟随网格显示，且只在 3D 装配/动画中显示。
  const gridAxes = new THREE.Group();
  gridAxes.name = 'grid-axes';
  const gridXAxisMat = new THREE.LineBasicMaterial({
    color: GRID_AXIS_X_COLOR,
    transparent: true,
    opacity: 0.9,
    depthTest: true,
    depthWrite: false,
  });
  const gridYAxisMat = new THREE.LineBasicMaterial({
    color: GRID_AXIS_Y_COLOR,
    transparent: true,
    opacity: 0.9,
    depthTest: true,
    depthWrite: false,
  });
  const gridCenterMat = new THREE.LineBasicMaterial({
    color: 0x1b254b,
    transparent: true,
    opacity: 0.75,
    depthTest: false,
    depthWrite: false,
  });
  const gridXAxis = new THREE.LineSegments(new THREE.BufferGeometry(), gridXAxisMat);
  const gridYAxis = new THREE.LineSegments(new THREE.BufferGeometry(), gridYAxisMat);
  const gridCenter = new THREE.LineSegments(new THREE.BufferGeometry(), gridCenterMat);
  const gridCenterDot = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: 0x1b254b, size: 6, sizeAttenuation: false, depthTest: false, depthWrite: false }),
  );
  gridCenterDot.frustumCulled = false;
  gridCenterDot.renderOrder = 3;
  for (const obj of [gridXAxis, gridYAxis, gridCenter]) {
    obj.frustumCulled = false;
    obj.renderOrder = -19;
  }
  gridCenter.renderOrder = 2;
  gridAxes.add(gridXAxis, gridYAxis, gridCenter, gridCenterDot);
  gridAxes.visible = false;
  gridGroup.add(gridMinor, gridMajor, gridMinor2D, gridMajor2D, gridAxes);
  gridGroup.visible = false;
  scene.add(gridGroup);

  /* ============================== SVG 导入参考线（loose 线段） ============================== */

  const guideMaterial = new THREE.LineBasicMaterial({
    color: GUIDE_COLOR,
    transparent: true,
    opacity: GUIDE_OPACITY,
    depthTest: true,
    depthWrite: false,
  });
  const guideLines = new THREE.LineSegments(new THREE.BufferGeometry(), guideMaterial);
  guideLines.name = 'import-guides';
  guideLines.renderOrder = GUIDE_RENDER_ORDER;
  guideLines.frustumCulled = false;
  guideLines.visible = false;
  scene.add(guideLines);

  let guideCount = 0; // 当前 loose 线段数（诊断/可见性）
  let lastMarkId = null; // 当前吸附/悬停标记（诊断）
  let lastMarkWorld = null;
  const guideCache = {
    edgeVertexRefs: null, // Map<edgeId, [vertexObjA, vertexObjB]>，用于缓存判断
  };

  /** 参考层整体不透明度（绝对 0..1，默认 1；同时作用于参考图/参考线/参考点） */
  function referenceLayerOpacity(state) {
    const raw = state && isNum(state.referenceOpacity) ? state.referenceOpacity : 1;
    return Math.min(1, Math.max(0, raw));
  }

  /** 仅更新可见性（视图/开关变化，不重建几何） */
  function updateGuideVisibility() {
    const showGuides = !currentState || currentState.showGuides !== false;
    guideLines.visible = !!(
      guideCount > 0 &&
      currentView !== '3d' &&
      showGuides
    );
  }

  /**
   * 更新 loose 线段几何：state.lineSegs 中不属于任何 part.edgeIds 的线段。
   * 每根线放在世界平铺坐标 z=GUIDE_Z；用「边 id + 端点顶点对象引用」做缓存，
   * 避免每次 sync（含 hover）重建几何。
   */
  function updateGuideLines(state) {
    if (disposed) return;
    applyReferenceLayerOrder(state);
    const segs = (state && state.lineSegs) || {};
    const verts = (state && state.vertices) || {};
    const parts = (state && state.parts) || {};

    const owned = new Set();
    for (const id of Object.keys(parts)) {
      const part = parts[id];
      if (!part) continue;
      const edgeIds = Array.isArray(part.edgeIds) ? part.edgeIds : [];
      for (const eid of edgeIds) owned.add(eid);
    }

    const loose = [];
    for (const id of Object.keys(segs)) {
      const seg = segs[id];
      // guide 标记优先；未打标的按“不被任何零件拥有”判定
      if (!seg || (seg.guide !== true && owned.has(id))) continue;
      if (!seg) continue;
      const va = verts[seg.a];
      const vb = verts[seg.b];
      if (!va || !vb) continue;
      const pa = pointXY(va.pos);
      const pb = pointXY(vb.pos);
      if (!pa || !pb) continue;
      loose.push({ id, va, vb, pa, pb });
    }

    // 缓存判断：边集合与端点顶点对象引用均未变 → 不重建
    const prev = guideCache.edgeVertexRefs;
    let changed = !prev || prev.size !== loose.length;
    if (!changed) {
      for (const item of loose) {
        const refs = prev.get(item.id);
        if (
          !refs ||
          refs[0] !== item.va ||
          refs[1] !== item.vb ||
          refs[2] !== item.pa[0] ||
          refs[3] !== item.pa[1] ||
          refs[4] !== item.pb[0] ||
          refs[5] !== item.pb[1]
        ) {
          changed = true;
          break;
        }
      }
    }

    if (changed) {
      const nextRefs = new Map();
      const positions = [];
      for (const item of loose) {
        // 同时记录端点坐标：transformReference 原地改 pos（引用不变）时也能重建
        nextRefs.set(item.id, [
          item.va,
          item.vb,
          item.pa[0],
          item.pa[1],
          item.pb[0],
          item.pb[1],
        ]);
        positions.push(
          item.pa[0],
          item.pa[1],
          GUIDE_Z,
          item.pb[0],
          item.pb[1],
          GUIDE_Z,
        );
      }
      guideCache.edgeVertexRefs = nextRefs;
      const geom = new THREE.BufferGeometry();
      if (positions.length > 0) {
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.computeBoundingSphere();
      }
      setGeometry(guideLines, geom);
    }
    guideCount = loose.length;
    // 参考层透明度：同时作用于参考线 / 参考点（无 alpha 的点层用 material opacity）
    const refOpacity = referenceLayerOpacity(state);
    guideMaterial.opacity = refOpacity;
    guideVertexDots.setOpacity(refOpacity);
    updateGuideVisibility();
  }

  /* ============================== PNG 参考图层 ============================== */

  const referenceMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: REFERENCE_IMG_OPACITY,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const referenceMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), referenceMaterial);
  referenceMesh.name = 'reference-image';
  referenceMesh.matrixAutoUpdate = false;
  referenceMesh.frustumCulled = false;
  referenceMesh.renderOrder = REFERENCE_IMG_RENDER_ORDER;
  referenceMesh.visible = false;
  scene.add(referenceMesh);

  const referenceState = {
    dataUrl: null,
    geometryW: 0,
    geometryH: 0,
    texture: null,
    transform: [1, 0, 0, 1, 0, 0],
    pending: false,
    generation: 0,
  };

  function normalizeReferenceTransform(raw) {
    if (!Array.isArray(raw) || raw.length !== 6) return [1, 0, 0, 1, 0, 0];
    const out = [];
    for (const v of raw) {
      if (!isNum(v)) return [1, 0, 0, 1, 0, 0];
      out.push(v);
    }
    return out;
  }

  function referenceImageSize(state) {
    const img = state && state.referenceImage;
    if (!img || !img.dataUrl) return null;
    const w = Number(img.width);
    const h = Number(img.height);
    if (!(w > 0) || !(h > 0)) return null;
    return { w, h };
  }

  function disposeReferenceTexture() {
    const tex = referenceState.texture;
    referenceState.texture = null;
    if (referenceMaterial.map) referenceMaterial.map = null;
    referenceMaterial.needsUpdate = true;
    if (tex && typeof tex.dispose === 'function') {
      try {
        tex.dispose();
      } catch {
        /* 忽略 */
      }
    }
  }

  function ensureReferenceGeometry(w, h) {
    if (referenceState.geometryW === w && referenceState.geometryH === h) return;
    const old = referenceMesh.geometry;
    const geom = new THREE.PlaneGeometry(w, h);
    geom.translate(0, 0, REFERENCE_IMG_Z); // 固定在参考线/零件下方
    referenceMesh.geometry = geom;
    referenceState.geometryW = w;
    referenceState.geometryH = h;
    if (old && old !== geom && typeof old.dispose === 'function') {
      try {
        old.dispose();
      } catch {
        /* 忽略 */
      }
    }
  }

  function applyReferenceMatrix(state) {
    const t = normalizeReferenceTransform(state && state.referenceTransform);
    referenceState.transform = t;
    // 列主序仿射：x' = a*x + c*y + e，y' = b*x + d*y + f（z 由几何固定 -0.02）
    referenceMesh.matrix.fromArray([
      t[0], t[1], 0, 0,
      t[2], t[3], 0, 0,
      0, 0, 1, 0,
      t[4], t[5], 0, 1,
    ]);
    referenceMesh.matrixWorldNeedsUpdate = true;
  }

  function updateReferenceVisibility() {
    const state = currentState;
    const img = state && state.referenceImage;
    const hasTexture = !!referenceState.texture && !referenceState.pending;
    const showGuides = !state || state.showGuides !== false;
    referenceMesh.visible = !!(
      img &&
      img.dataUrl &&
      hasTexture &&
      currentView !== '3d' &&
      showGuides
    );
  }

  function setReferenceTexture(tex, generation) {
    if (disposed || generation !== referenceState.generation) {
      if (tex && typeof tex.dispose === 'function') {
        try {
          tex.dispose();
        } catch {
          /* 忽略 */
        }
      }
      return;
    }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const old = referenceState.texture;
    referenceState.texture = tex;
    referenceMaterial.map = tex;
    referenceMaterial.needsUpdate = true;
    if (old && old !== tex && typeof old.dispose === 'function') {
      try {
        old.dispose();
      } catch {
        /* 忽略 */
      }
    }
    referenceState.pending = false;
    updateReferenceVisibility();
    requestRender();
  }

  function loadReferenceTexture(dataUrl, generation) {
    // 优先用 Image（WebGPU/WebGL 均可；dataUrl 无需跨域）
    if (typeof Image !== 'undefined') {
      try {
        const img = new Image();
        img.onload = () => {
          if (disposed || generation !== referenceState.generation) return;
          try {
            setReferenceTexture(new THREE.Texture(img), generation);
          } catch {
            referenceState.pending = false;
            updateReferenceVisibility();
          }
        };
        img.onerror = () => {
          if (disposed || generation !== referenceState.generation) return;
          referenceState.pending = false;
          updateReferenceVisibility();
        };
        img.src = dataUrl;
        return;
      } catch {
        /* 退化到 TextureLoader */
      }
    }
    try {
      const loader = new THREE.TextureLoader();
      loader.load(
        dataUrl,
        (tex) => {
          if (disposed || generation !== referenceState.generation) {
            if (tex && typeof tex.dispose === 'function') tex.dispose();
            return;
          }
          setReferenceTexture(tex, generation);
        },
        undefined,
        () => {
          if (disposed || generation !== referenceState.generation) return;
          referenceState.pending = false;
          updateReferenceVisibility();
        },
      );
    } catch {
      referenceState.pending = false;
      updateReferenceVisibility();
    }
  }

  /**
   * 参考层 2D 置顶/置底：
   * - 置底（默认）：z<0 + depthTest，零件正常遮挡；
   * - 置顶：关闭深度测试并抬高 renderOrder，画在零件/边线/选中外轮廓之上，
   *   但仍低于铰链线（999）与 DOM 手柄/草图层，保证编辑提示不被吞掉。
   */
  function applyReferenceLayerOrder(state) {
    // 参考图编辑/调整期间临时置顶，不改 referenceOnTop 持久值。
    const onTop = currentView !== '3d' && !!state && (state.referenceOnTop === true || state.referenceEdit === true);
    if (referenceLayerOnTop === onTop) return;
    referenceLayerOnTop = onTop;
    referenceMesh.renderOrder = onTop ? REFERENCE_TOP_RENDER_ORDER : REFERENCE_IMG_RENDER_ORDER;
    referenceMaterial.depthTest = !onTop;
    referenceMaterial.needsUpdate = true;
    guideLines.renderOrder = onTop ? REFERENCE_TOP_RENDER_ORDER + 1 : GUIDE_RENDER_ORDER;
    guideMaterial.depthTest = !onTop;
    guideMaterial.needsUpdate = true;
    guideVertexDots.setRenderOrder(onTop ? REFERENCE_TOP_RENDER_ORDER + 2 : GUIDE_VERTEX_RENDER_ORDER);
    guideVertexDots.setDepthTest(!onTop);
    requestRender();
  }

  /** 同步参考图：尺寸/贴图/仿射矩阵/可见性（贴图异步加载完成前隐藏旧图） */
  function updateReferenceImage(state) {
    if (disposed) return;
    applyReferenceLayerOrder(state);
    referenceMaterial.opacity = referenceLayerOpacity(state);
    applyReferenceMatrix(state);
    const size = referenceImageSize(state);
    if (!size) {
      if (referenceState.dataUrl !== null) {
        referenceState.generation += 1;
        referenceState.dataUrl = null;
        referenceState.pending = false;
        disposeReferenceTexture();
      }
      updateReferenceVisibility();
      return;
    }
    ensureReferenceGeometry(size.w, size.h);
    const dataUrl = state.referenceImage.dataUrl;
    if (referenceState.dataUrl !== dataUrl) {
      referenceState.generation += 1;
      referenceState.dataUrl = dataUrl;
      referenceState.pending = true; // 新图加载前不显示旧图
      const generation = referenceState.generation;
      updateReferenceVisibility();
      loadReferenceTexture(dataUrl, generation);
      return;
    }
    updateReferenceVisibility();
  }

  /** 参考图当前变换后的四角（仅 2D 且 showGuides 时参与 bounds） */
  function referenceImageCorners(state) {
    if (currentView === '3d') return null;
    if (!state || state.showGuides === false) return null;
    const size = referenceImageSize(state);
    if (!size) return null;
    const t = normalizeReferenceTransform(state.referenceTransform);
    const hw = size.w / 2;
    const hh = size.h / 2;
    const local = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    return local.map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
  }

  function disposeReferenceImage() {
    scene.remove(referenceMesh);
    referenceMesh.visible = false;
    disposeReferenceTexture();
    const geom = referenceMesh.geometry;
    referenceMesh.geometry = new THREE.BufferGeometry();
    if (geom && typeof geom.dispose === 'function') {
      try {
        geom.dispose();
      } catch {
        /* 忽略 */
      }
    }
    try {
      referenceMaterial.dispose();
    } catch {
      /* 忽略 */
    }
    referenceState.geometryW = 0;
    referenceState.geometryH = 0;
    referenceState.dataUrl = null;
    referenceState.pending = false;
  }

  /* ============================== 零件实体相交线（仅 3D） ============================== */

  const intersectionMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: INTERSECTION_OPACITY,
    depthTest: true, // 只显示当前可见面的交界线
    depthWrite: false,
  });
  const intersectionMesh = new THREE.Mesh(new THREE.BufferGeometry(), intersectionMaterial);
  intersectionMesh.name = 'part-intersections';
  intersectionMesh.renderOrder = INTERSECTION_RENDER_ORDER;
  intersectionMesh.frustumCulled = false;
  intersectionMesh.visible = false;
  scene.add(intersectionMesh);
  const intersectionPseudoRec = { matrix: new THREE.Matrix4() };
  const _isV = new THREE.Vector3();
  function applyIntersectionColor() {
    intersectionMaterial.color.set(0xffffff);
    intersectionMaterial.opacity = INTERSECTION_OPACITY;
  }

  let intersectionSegmentsWorld = [];
  let intersectionSegmentsCount = 0;
  let intersectionPairsCount = 0;
  let intersectionVisible = false;
  let intersectionSuppressed = false;
  let intersectionCapped = false;
  let intersectionCoplanarCount = 0;
  let intersectionRebuilds = 0;
  let intersectionSig = null;
  let intersectionPending = false;

  function isFoldDragging() {
    return !!(drag && drag.mode === 'fold');
  }

  /** 交点/线段去重量化单位（随场景尺度自适应） */
  function intersectionTolerance(state) {
    const scale = Math.max(cam3.radius || 0, cam2.halfH * 2 || 0, 1);
    return Math.max(1e-4, scale * 1e-6);
  }

  /** 相交线缓存签名：可见零件 + 世界矩阵 + 实际 thickMesh 几何 + 厚度 */
  function intersectionSignature(state) {
    if (!state) return 'none';
    const thickness = Math.max(0, isNum(state.globalThickness) ? state.globalThickness : 0);
    if (!(thickness > 0)) return 'flat';
    const entries = [];
    for (const rec of partRecords.values()) {
      if (!rec.group.visible) continue;
      const geom = rec.thickMesh && rec.thickMesh.geometry;
      if (!geom || !geom.attributes || !geom.attributes.position) continue;
      const e = rec.matrix.elements;
      entries.push(rec.id + ':' + e.join(',') + ':' + geom.uuid);
    }
    entries.sort();
    return currentView + '|' + thickness.toFixed(6) + '|' + entries.join(';');
  }

  /** 把零件当前 thickMesh 几何转成世界坐标三角形 + AABB（仅 visible 零件） */
  function buildWorldTriangleSoup(rec) {
    const geom = rec.thickMesh && rec.thickMesh.geometry;
    const attr = geom && geom.attributes ? geom.attributes.position : null;
    if (!attr) return null;
    const pos = attr.array;
    const index = geom.index ? geom.index.array : null;
    const triCount = index ? Math.floor(index.length / 3) : Math.floor(attr.count / 3);
    if (!(triCount > 0)) return null;
    const e = rec.matrix.elements;
    const out = new Float64Array(triCount * 9);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let o = 0;
    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = index ? index[t * 3 + k] : t * 3 + k;
        const x = pos[vi * 3];
        const y = pos[vi * 3 + 1];
        const z = pos[vi * 3 + 2];
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
        const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
        const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        out[o++] = wx;
        out[o++] = wy;
        out[o++] = wz;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
    // 预计算归一化法线（共面轮廓裁剪用）
    const normals = new Float64Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      const o9 = t * 9;
      const abx = out[o9 + 3] - out[o9];
      const aby = out[o9 + 4] - out[o9 + 1];
      const abz = out[o9 + 5] - out[o9 + 2];
      const acx = out[o9 + 6] - out[o9];
      const acy = out[o9 + 7] - out[o9 + 1];
      const acz = out[o9 + 8] - out[o9 + 2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        normals[t * 3] = nx / len;
        normals[t * 3 + 1] = ny / len;
        normals[t * 3 + 2] = nz / len;
      }
    }
    return {
      tris: out,
      normals,
      count: triCount,
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    };
  }

  /** 零件世界的边缘线段：每环相邻边在 z=0/t 各一份 + 每顶点一条竖边（含 holes） */
  function buildWorldRingEdges(rec, thickness, tol) {
    const rings = rec.ringsRef;
    if (!Array.isArray(rings) || rings.length === 0) return [];
    const e = rec.matrix.elements;
    const edges = [];
    const zs = [-thickness, 0];
    const tx = (x, y, z) => [
      e[0] * x + e[4] * y + e[8] * z + e[12],
      e[1] * x + e[5] * y + e[9] * z + e[13],
      e[2] * x + e[6] * y + e[10] * z + e[14],
    ];
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      const pts = [];
      for (const raw of ring) {
        const p = pointXY(raw);
        if (p) pts.push(p);
      }
      const n = pts.length;
      if (n < 2) continue;
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % n];
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= tol) continue;
        for (const z of zs) {
          edges.push([...tx(p[0], p[1], z), ...tx(q[0], q[1], z)]);
        }
      }
      for (const p of pts) {
        edges.push([...tx(p[0], p[1], zs[0]), ...tx(p[0], p[1], zs[1])]);
      }
    }
    return edges;
  }

  /**
   * 共面重叠轮廓：把世界边裁剪到与它共面的三角形内（2D 半平面裁剪）。
   * 返回 [p0, p1] 或 null；只画落进对方表面的边段，不产生三角内部对角线。
   */
  function clipCoplanarEdgeAgainstTriangle(edge, soup, triIndex, tol) {
    const o9 = triIndex * 9;
    const tris = soup.tris;
    const ax = tris[o9], ay = tris[o9 + 1], az = tris[o9 + 2];
    const bx = tris[o9 + 3], by = tris[o9 + 4], bz = tris[o9 + 5];
    const cx = tris[o9 + 6], cy = tris[o9 + 7], cz = tris[o9 + 8];
    const nx = soup.normals[triIndex * 3];
    const ny = soup.normals[triIndex * 3 + 1];
    const nz = soup.normals[triIndex * 3 + 2];
    if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz) || (nx === 0 && ny === 0 && nz === 0)) {
      return null;
    }
    // 边两端到三角形平面距离必须 < tol（共面）
    const d0 = nx * (edge[0] - ax) + ny * (edge[1] - ay) + nz * (edge[2] - az);
    const d1 = nx * (edge[3] - ax) + ny * (edge[4] - ay) + nz * (edge[5] - az);
    if (Math.abs(d0) > tol || Math.abs(d1) > tol) return null;
    // 平面内 2D 基底：u 沿 a→b，v = n × u
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const abLen = Math.hypot(abx, aby, abz);
    if (!(abLen > tol)) return null;
    const ux = abx / abLen, uy = aby / abLen, uz = abz / abLen;
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;
    const to2 = (x, y, z) => [
      (x - ax) * ux + (y - ay) * uy + (z - az) * uz,
      (x - ax) * vx + (y - ay) * vy + (z - az) * vz,
    ];
    const A2 = [0, 0];
    const B2 = [abLen, 0];
    const C2 = to2(cx, cy, cz);
    if (!(C2[1] > tol)) return null;
    const E0 = [edge[0], edge[1], edge[2]];
    const E1 = [edge[3], edge[4], edge[5]];
    const P2 = to2(E0[0], E0[1], E0[2]);
    const Q2 = to2(E1[0], E1[1], E1[2]);
    let t0 = 0;
    let t1 = 1;
    const cross2 = (ax2, ay2, bx2, by2) => ax2 * by2 - ay2 * bx2;
    const clipHalf = (sx, sy, ex, ey) => {
      const dx = ex - sx;
      const dy = ey - sy;
      const f0 = cross2(dx, dy, P2[0] - sx, P2[1] - sy);
      const f1 = cross2(dx, dy, Q2[0] - sx, Q2[1] - sy);
      const eps = -tol;
      if (f0 < eps && f1 < eps) return false;
      if (f0 < eps || f1 < eps) {
        const denom = f0 - f1;
        if (Math.abs(denom) < 1e-14) return false;
        const t = f0 / denom;
        if (f0 < eps) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return false;
      }
      return true;
    };
    if (!clipHalf(A2[0], A2[1], B2[0], B2[1])) return null;
    if (!clipHalf(B2[0], B2[1], C2[0], C2[1])) return null;
    if (!clipHalf(C2[0], C2[1], A2[0], A2[1])) return null;
    if (!(t1 - t0 > 1e-9)) return null;
    const out0 = [
      E0[0] + (E1[0] - E0[0]) * t0,
      E0[1] + (E1[1] - E0[1]) * t0,
      E0[2] + (E1[2] - E0[2]) * t0,
    ];
    const out1 = [
      E0[0] + (E1[0] - E0[0]) * t1,
      E0[1] + (E1[1] - E0[1]) * t1,
      E0[2] + (E1[2] - E0[2]) * t1,
    ];
    if (Math.hypot(out1[0] - out0[0], out1[1] - out0[1], out1[2] - out0[2]) <= tol * 4) {
      return null;
    }
    return [out0, out1];
  }

  function aabbOverlap(a, b, eps) {
    return (
      a.min[0] <= b.max[0] + eps &&
      a.max[0] >= b.min[0] - eps &&
      a.min[1] <= b.max[1] + eps &&
      a.max[1] >= b.min[1] - eps &&
      a.min[2] <= b.max[2] + eps &&
      a.max[2] >= b.min[2] - eps
    );
  }

  function pointInTriangle3D(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
    const v0x = bx - ax, v0y = by - ay, v0z = bz - az;
    const v1x = cx - ax, v1y = cy - ay, v1z = cz - az;
    const v2x = px - ax, v2y = py - ay, v2z = pz - az;
    const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
    const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
    const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
    const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
    const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-14) return false;
    const v = (d11 * d20 - d01 * d21) / denom;
    const w = (d00 * d21 - d01 * d20) / denom;
    const u = 1 - v - w;
    const eps = -1e-5;
    return u >= eps && v >= eps && w >= eps;
  }

  /**
   * 两个三角形的交线（边-对方平面交点 + 点在三角形内校验）。
   * 返回 [[x,y,z],[x,y,z]] 或 null；共面/退化跳过。
   */
  function triangleTriangleSegment(a, b, tol) {
    const ax = a[0], ay = a[1], az = a[2];
    const bx = a[3], by = a[4], bz = a[5];
    const cx = a[6], cy = a[7], cz = a[8];
    const dx = b[0], dy = b[1], dz = b[2];
    const ex = b[3], ey = b[4], ez = b[5];
    const fx = b[6], fy = b[7], fz = b[8];
    // 平面法线
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx1 = aby * acz - abz * acy;
    const ny1 = abz * acx - abx * acz;
    const nz1 = abx * acy - aby * acx;
    const len1 = Math.hypot(nx1, ny1, nz1);
    if (!(len1 > 1e-12)) return null;
    const ux = nx1 / len1, uy = ny1 / len1, uz = nz1 / len1;
    const dex = ex - dx, dey = ey - dy, dez = ez - dz;
    const dfx = fx - dx, dfy = fy - dy, dfz = fz - dz;
    const nx2 = dey * dfz - dez * dfy;
    const ny2 = dez * dfx - dex * dfz;
    const nz2 = dex * dfy - dey * dfx;
    const len2 = Math.hypot(nx2, ny2, nz2);
    if (!(len2 > 1e-12)) return null;
    const vx = nx2 / len2, vy = ny2 / len2, vz = nz2 / len2;
    const dots = ux * vx + uy * vy + uz * vz;
    if (Math.abs(dots) > 0.99999) {
      // 近平行：若共面则属于面片重叠，跳过；否则无交线
      const distA = Math.abs(ux * (dx - ax) + uy * (dy - ay) + uz * (dz - az));
      const distB = Math.abs(ux * (ex - ax) + uy * (ey - ay) + uz * (ez - az));
      const distC = Math.abs(ux * (fx - ax) + uy * (fy - ay) + uz * (fz - az));
      if (distA < tol * 10 && distB < tol * 10 && distC < tol * 10) return null;
    }
    const pts = [];
    const push = (px, py, pz) => {
      for (const q of pts) {
        if (Math.hypot(q[0] - px, q[1] - py, q[2] - pz) <= tol * 4) return;
      }
      pts.push([px, py, pz]);
    };
    // A 的边 vs B 平面
    const edgePlane = (x0, y0, z0, x1, y1, z1) => {
      const d0 = vx * (x0 - dx) + vy * (y0 - dy) + vz * (z0 - dz);
      const d1 = vx * (x1 - dx) + vy * (y1 - dy) + vz * (z1 - dz);
      if (d0 * d1 > 0) return null;
      const denom = d0 - d1;
      if (Math.abs(denom) < 1e-14) return null;
      const t = d0 / denom;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const pz = z0 + (z1 - z0) * t;
      if (!pointInTriangle3D(px, py, pz, dx, dy, dz, ex, ey, ez, fx, fy, fz)) return null;
      return [px, py, pz];
    };
    let p = edgePlane(ax, ay, az, bx, by, bz);
    if (p) push(p[0], p[1], p[2]);
    p = edgePlane(bx, by, bz, cx, cy, cz);
    if (p) push(p[0], p[1], p[2]);
    p = edgePlane(cx, cy, cz, ax, ay, az);
    if (p) push(p[0], p[1], p[2]);
    // B 的边 vs A 平面
    const edgePlaneA = (x0, y0, z0, x1, y1, z1) => {
      const d0 = ux * (x0 - ax) + uy * (y0 - ay) + uz * (z0 - az);
      const d1 = ux * (x1 - ax) + uy * (y1 - ay) + uz * (z1 - az);
      if (d0 * d1 > 0) return null;
      const denom = d0 - d1;
      if (Math.abs(denom) < 1e-14) return null;
      const t = d0 / denom;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const pz = z0 + (z1 - z0) * t;
      if (!pointInTriangle3D(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz)) return null;
      return [px, py, pz];
    };
    p = edgePlaneA(dx, dy, dz, ex, ey, ez);
    if (p) push(p[0], p[1], p[2]);
    p = edgePlaneA(ex, ey, ez, fx, fy, fz);
    if (p) push(p[0], p[1], p[2]);
    p = edgePlaneA(fx, fy, fz, dx, dy, dz);
    if (p) push(p[0], p[1], p[2]);
    if (pts.length < 2) return null;
    // 凸多边形交线取最远点对
    let best = null;
    let bestD = -1;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]);
        if (d > bestD) {
          bestD = d;
          best = [pts[i], pts[j]];
        }
      }
    }
    return bestD > tol * 4 ? best : null;
  }

  /** 计算所有可见零件两两之间的实体表面交线 + 共面重叠轮廓（世界坐标） */
  function computeIntersectionSegments(state, thickness) {
    const result = { segments: [], pairs: 0, capped: false, coplanarSegments: 0 };
    if (!state || currentView !== '3d' || !(thickness > 0)) return result;
    const soups = [];
    const tol = intersectionTolerance(state);
    for (const rec of partRecords.values()) {
      if (!rec.group.visible) continue;
      const soup = buildWorldTriangleSoup(rec);
      if (!soup) continue;
      soups.push({ rec, part: state.parts ? state.parts[rec.id] : null, soup, edges: buildWorldRingEdges(rec, thickness, tol) });
    }
    if (soups.length < 2) return result;
    const q = 1 / Math.max(tol * 4, 1e-6);
    const seen = new Set();
    let triangleTests = 0;
    const addSegment = (seg) => {
      if (result.segments.length >= INTERSECTION_MAX_SEGMENTS) {
        result.capped = true;
        return false;
      }
      const k0 = Math.round(seg[0][0] * q) + ',' + Math.round(seg[0][1] * q) + ',' + Math.round(seg[0][2] * q);
      const k1 = Math.round(seg[1][0] * q) + ',' + Math.round(seg[1][1] * q) + ',' + Math.round(seg[1][2] * q);
      const key = k0 + '|' + k1;
      const rev = k1 + '|' + k0;
      if (seen.has(key) || seen.has(rev)) return false;
      seen.add(key);
      result.segments.push(seg);
      return true;
    };
    const tolCoplanar = tol * 10;
    for (let i = 0; i < soups.length && !result.capped; i++) {
      for (let j = i + 1; j < soups.length && !result.capped; j++) {
        const A = soups[i];
        const B = soups[j];
        if (!aabbOverlap(A.soup, B.soup, tol * 4)) continue;
        // 直接铰链连接的父子零件是设计上的贴边，不画交界点线，避免盖住铰链红线
        const hingedPair =
          (A.part && B.part && A.part.parentId === B.part.id && A.part.hingeEdgeId) ||
          (A.part && B.part && B.part.parentId === A.part.id && B.part.hingeEdgeId);
        if (hingedPair) continue;
        let pairSegments = 0;
        // 1) 横向交线：三角形两两求交
        for (let ta = 0; ta < A.soup.count && !result.capped; ta++) {
          const aOff = ta * 9;
          const triA = [
            A.soup.tris[aOff], A.soup.tris[aOff + 1], A.soup.tris[aOff + 2],
            A.soup.tris[aOff + 3], A.soup.tris[aOff + 4], A.soup.tris[aOff + 5],
            A.soup.tris[aOff + 6], A.soup.tris[aOff + 7], A.soup.tris[aOff + 8],
          ];
          for (let tb = 0; tb < B.soup.count; tb++) {
            triangleTests += 1;
            if (triangleTests > INTERSECTION_MAX_TRIANGLE_TESTS) {
              result.capped = true;
              break;
            }
            const bOff = tb * 9;
            const triB = [
              B.soup.tris[bOff], B.soup.tris[bOff + 1], B.soup.tris[bOff + 2],
              B.soup.tris[bOff + 3], B.soup.tris[bOff + 4], B.soup.tris[bOff + 5],
              B.soup.tris[bOff + 6], B.soup.tris[bOff + 7], B.soup.tris[bOff + 8],
            ];
            const seg = triangleTriangleSegment(triA, triB, tol);
            if (!seg) continue;
            if (addSegment(seg)) pairSegments += 1;
            if (result.capped) break;
          }
        }
        // 2) 共面重叠轮廓：A 的环边裁剪到 B 的共面三角形内，再反向
        if (ENABLE_COPLANAR_INTERSECTIONS && !result.capped) {
          for (const edge of A.edges) {
            for (let tb = 0; tb < B.soup.count; tb++) {
              triangleTests += 1;
              if (triangleTests > INTERSECTION_MAX_TRIANGLE_TESTS) {
                result.capped = true;
                break;
              }
              const seg = clipCoplanarEdgeAgainstTriangle(edge, B.soup, tb, tolCoplanar);
              if (seg) {
                result.coplanarSegments += 1;
                if (addSegment(seg)) pairSegments += 1;
              }
            }
            if (result.capped) break;
          }
        }
        if (ENABLE_COPLANAR_INTERSECTIONS && !result.capped) {
          for (const edge of B.edges) {
            for (let ta = 0; ta < A.soup.count; ta++) {
              triangleTests += 1;
              if (triangleTests > INTERSECTION_MAX_TRIANGLE_TESTS) {
                result.capped = true;
                break;
              }
              const seg = clipCoplanarEdgeAgainstTriangle(edge, A.soup, ta, tolCoplanar);
              if (seg) {
                result.coplanarSegments += 1;
                if (addSegment(seg)) pairSegments += 1;
              }
            }
            if (result.capped) break;
          }
        }
        if (pairSegments > 0) result.pairs += 1;
      }
    }
    return result;
  }

  function buildIntersectionGeometry(segments) {
    if (!Array.isArray(segments) || segments.length === 0) return null;
    const camera = activeCamera();
    const forward = new THREE.Vector3();
    if (camera && typeof camera.getWorldDirection === 'function') {
      camera.getWorldDirection(forward);
    }
    const scale = currentView === '3d' ? Math.max(cam3.radius * 2, 1e-4) : Math.max(cam2.halfH * 2, 1e-4);
    // 朝相机方向轻微偏移，缓解与实体表面的 z-fighting
    const eps = Math.max(1e-4, scale * 0.0008);
    const ox = -forward.x * eps;
    const oy = -forward.y * eps;
    const oz = -forward.z * eps;
    const segs = segments.map((seg) => [
      [seg[0][0] + ox, seg[0][1] + oy, seg[0][2] + oz],
      [seg[1][0] + ox, seg[1][1] + oy, seg[1][2] + oz],
    ]);
    return buildRibbonGeometry(intersectionPseudoRec, segs, INTERSECTION_WIDTH_PX, 0);
  }

  function refreshIntersectionLayer(force) {
    if (disposed) return;
    if (!ENABLE_PART_INTERSECTIONS) {
      intersectionMesh.visible = false;
      intersectionVisible = false;
      intersectionSegmentsWorld = [];
      intersectionSegmentsCount = 0;
      intersectionPairsCount = 0;
      intersectionSig = null;
      return;
    }
    const state = currentState;
    const thickness = Math.max(0, isNum(state && state.globalThickness) ? state.globalThickness : 0);
    if (state) {
      applyIntersectionColor();
    }
    if (intersectionSuppressed) {
      intersectionMesh.visible = false;
      intersectionVisible = false;
      intersectionPending = true;
      return;
    }
    if (!state || currentView !== '3d' || !(thickness > 0)) {
      intersectionMesh.visible = false;
      intersectionVisible = false;
      // 2D / 零厚度：清空缓存，避免返回 3D 或加厚后短暂显示旧交线
      intersectionSegmentsWorld = [];
      intersectionSegmentsCount = 0;
      intersectionPairsCount = 0;
      intersectionCoplanarCount = 0;
      intersectionSig = null;
      return;
    }
    const sig = intersectionSignature(state);
    if (sig !== intersectionSig) {
      if (!force && isFoldDragging()) {
        // 折叠拖拽中：避免每帧全量三角形求交，隐藏旧线，结束后再刷新
        intersectionPending = true;
        intersectionMesh.visible = false;
        intersectionVisible = false;
        return;
      }
      const result = computeIntersectionSegments(state, thickness);
      intersectionSegmentsWorld = result.segments;
      intersectionSegmentsCount = result.segments.length;
      intersectionPairsCount = result.pairs;
      intersectionCapped = result.capped;
      intersectionCoplanarCount = result.coplanarSegments;
      intersectionSig = sig;
      intersectionPending = false;
      intersectionRebuilds += 1;
    }
    const geom = buildIntersectionGeometry(intersectionSegmentsWorld);
    setGeometry(intersectionMesh, geom || new THREE.BufferGeometry());
    intersectionMesh.visible = intersectionSegmentsWorld.length > 0;
    intersectionVisible = intersectionMesh.visible;
  }

  /** 拖动时间轴/关键帧时临时隐藏交线，释放后由 refreshIntersectionLayer 补齐。 */
  function setIntersectionSuppressed(on) {
    const next = on === true;
    if (intersectionSuppressed === next) return true;
    intersectionSuppressed = next;
    if (next) {
      intersectionMesh.visible = false;
      intersectionVisible = false;
      requestRender();
    } else {
      intersectionSig = null;
      refreshIntersectionLayer(true);
      requestRender();
    }
    return true;
  }

  function disposeIntersectionLayer() {
    scene.remove(intersectionMesh);
    intersectionMesh.visible = false;
    const geom = intersectionMesh.geometry;
    intersectionMesh.geometry = new THREE.BufferGeometry();
    if (geom && typeof geom.dispose === 'function') {
      try {
        geom.dispose();
      } catch {
        /* 忽略 */
      }
    }
    try {
      intersectionMaterial.dispose();
    } catch {
      /* 忽略 */
    }
    intersectionSegmentsWorld = [];
    intersectionSegmentsCount = 0;
    intersectionPairsCount = 0;
    intersectionCoplanarCount = 0;
    intersectionVisible = false;
    intersectionSig = null;
    intersectionPending = false;
  }

  let gridKey = null; // 网格尺寸签名：只随顶点集合变化，不随折叠/厚度/相机变化
  let gridRebuildCount = 0; // 诊断：网格几何重建次数

  /** 把任意正数取整到 1/2/5×10^n 的“好看”刻度 */
  function niceStep(raw) {
    const value = Number.isFinite(raw) && raw > 0 ? raw : 10;
    const pow = Math.pow(10, Math.floor(Math.log10(value)));
    const n = value / pow;
    const mult = n <= 1.5 ? 1 : n <= 3.5 ? 2 : n <= 7.5 ? 5 : 10;
    return mult * pow;
  }

  /**
   * 网格尺寸只由 state.vertices 的平面包围盒推导：
   * 中心固定在世界原点 (0,0)，与 foldStep / globalThickness / 相机完全无关，
   * 因此折叠刻度、拖拽、复位时网格不会移动或缩放。
   */
  function gridLayout(state) {
    const verts = (state && state.vertices) || {};
    let maxAbs = 0;
    let hasVertex = false;
    for (const id of Object.keys(verts)) {
      const p = verts[id] ? pointXY(verts[id].pos) : null;
      if (!p) continue;
      hasVertex = true;
      const ax = Math.abs(p[0]);
      const ay = Math.abs(p[1]);
      if (ax > maxAbs) maxAbs = ax;
      if (ay > maxAbs) maxAbs = ay;
    }
    const radius = hasVertex && maxAbs > 1e-9 ? maxAbs : DEFAULT_HALF_HEIGHT;
    const step = niceStep((radius * 2) / 8);
    let count = Math.ceil((radius * 1.25) / step) + 1;
    count = Math.max(1, Math.min(count, GRID_MAX_LINES));
    return { step, count, radius, hasVertex };
  }

  function lineGeometryFromArray(arr) {
    const geom = new THREE.BufferGeometry();
    if (arr.length > 0) {
      geom.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      geom.computeBoundingSphere();
    }
    return geom;
  }

  function hideGridCanvas() {
    if (!gridCanvas) return;
    gridCanvas.style.display = 'none';
    if (gridCtx) {
      try {
        gridCtx.setTransform(1, 0, 0, 1, 0, 0);
        gridCtx.clearRect(0, 0, gridCanvas.width, gridCanvas.height);
      } catch {
        /* 忽略 */
      }
    }
  }

  /**
   * 图纸网格：HTML canvas 屏幕空间绘制。线条按像素取整，保证平移/缩放时
   * 同一层级的线颜色一致，不会出现 WebGL 1px 线的深浅闪烁。
   */
  function draw2DGridCanvas(state) {
    if (!gridCanvas || !gridCtx) return;
    if (currentView !== '2d' || !state || state.showGrid === false) {
      hideGridCanvas();
      return;
    }
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;
    const halfH = Math.max(1e-4, cam2.halfH);
    const halfW = halfH * aspect;
    const ppu = size.h / (halfH * 2);
    const step = Number.isFinite(Number(state.gridStep)) && Number(state.gridStep) > 0
      ? Number(state.gridStep)
      : 10;
    let displayStep = step;
    for (let i = 0; i < 12 && displayStep * ppu < 7; i += 1) displayStep *= 5;
    const x0 = Math.floor((cam2.cx - halfW) / displayStep) * displayStep;
    const x1 = Math.ceil((cam2.cx + halfW) / displayStep) * displayStep;
    const y0 = Math.floor((cam2.cy - halfH) / displayStep) * displayStep;
    const y1 = Math.ceil((cam2.cy + halfH) / displayStep) * displayStep;

    const pixelW = Math.max(1, Math.round(size.w * dpr));
    const pixelH = Math.max(1, Math.round(size.h * dpr));
    if (gridCanvasW !== pixelW || gridCanvasH !== pixelH) {
      gridCanvas.width = pixelW;
      gridCanvas.height = pixelH;
      gridCanvasW = pixelW;
      gridCanvasH = pixelH;
    }
    gridCanvas.style.display = 'block';
    gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gridCtx.clearRect(0, 0, size.w, size.h);
    gridCtx.lineWidth = 1;
    gridCtx.imageSmoothingEnabled = false;

    const toScreenX = (wx) => size.w / 2 + (wx - cam2.cx) * ppu;
    const toScreenY = (wy) => size.h / 2 - (wy - cam2.cy) * ppu;
    const crisp = (value) => Math.round(value) + 0.5;
    const isMajor = (value) => Math.round(value / displayStep) % 5 === 0;

    gridCtx.strokeStyle = '#c2cbd7';
    gridCtx.globalAlpha = 0.22;
    gridCtx.beginPath();
    for (let x = x0; x <= x1 + 1e-9; x += displayStep) {
      if (isMajor(x)) continue;
      const sx = crisp(toScreenX(x));
      if (sx < -1 || sx > size.w + 1) continue;
      gridCtx.moveTo(sx, 0);
      gridCtx.lineTo(sx, size.h);
    }
    for (let y = y0; y <= y1 + 1e-9; y += displayStep) {
      if (isMajor(y)) continue;
      const sy = crisp(toScreenY(y));
      if (sy < -1 || sy > size.h + 1) continue;
      gridCtx.moveTo(0, sy);
      gridCtx.lineTo(size.w, sy);
    }
    gridCtx.stroke();

    gridCtx.strokeStyle = '#a3aebf';
    gridCtx.globalAlpha = 0.42;
    const majorStep = displayStep * 5;
    const mx0 = Math.ceil(x0 / majorStep) * majorStep;
    const my0 = Math.ceil(y0 / majorStep) * majorStep;
    gridCtx.beginPath();
    for (let x = mx0; x <= x1 + 1e-9; x += majorStep) {
      const sx = crisp(toScreenX(x));
      if (sx < -1 || sx > size.w + 1) continue;
      gridCtx.moveTo(sx, 0);
      gridCtx.lineTo(sx, size.h);
    }
    for (let y = my0; y <= y1 + 1e-9; y += majorStep) {
      const sy = crisp(toScreenY(y));
      if (sy < -1 || sy > size.h + 1) continue;
      gridCtx.moveTo(0, sy);
      gridCtx.lineTo(size.w, sy);
    }
    gridCtx.stroke();
    gridCtx.globalAlpha = 1;
  }

  /**
   * 图纸网格：固定吸附间距 + 相机感知的无限延伸。
   * 显示用步长可以为了避免过密而按 5 倍合并，但吸附间距始终是 state.gridStep。
   */
  function update2DGrid(state) {
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;
    const halfH = Math.max(1e-4, cam2.halfH);
    const halfW = halfH * aspect;
    const step = Number.isFinite(Number(state && state.gridStep)) && Number(state.gridStep) > 0
      ? Number(state.gridStep)
      : 10;
    const ppu = size.h > 0 ? size.h / (halfH * 2) : 1;
    let displayStep = step;
    for (let i = 0; i < 12 && displayStep * ppu < 7; i += 1) displayStep *= 5;
    let x0 = 0;
    let x1 = 0;
    let y0 = 0;
    let y1 = 0;
    let cols = 0;
    let rows = 0;
    for (let i = 0; i < 12; i += 1) {
      x0 = Math.floor((cam2.cx - halfW) / displayStep) * displayStep;
      x1 = Math.ceil((cam2.cx + halfW) / displayStep) * displayStep;
      y0 = Math.floor((cam2.cy - halfH) / displayStep) * displayStep;
      y1 = Math.ceil((cam2.cy + halfH) / displayStep) * displayStep;
      cols = Math.round((x1 - x0) / displayStep) + 1;
      rows = Math.round((y1 - y0) / displayStep) + 1;
      if (cols * rows <= 60000) break;
      displayStep *= 5;
    }
    const key = [
      '2d',
      size.w,
      size.h,
      cam2.cx.toFixed(5),
      cam2.cy.toFixed(5),
      halfH.toFixed(5),
      step,
      displayStep,
    ].join('|');
    if (key === gridKey) return;
    gridKey = key;
    gridRebuildCount += 1;

    const z = -0.001;
    const minor = [];
    // 主格线单独画，不能再进 minor：两批半透明线完全重叠会叠色，
    // 且在拖动/缩放时 line 光栅对齐变化会表现为闪烁、深浅不定。
    const isMajorGridLine = (value) => Math.round(value / displayStep) % 5 === 0;
    for (let x = x0; x <= x1 + 1e-9; x += displayStep) {
      if (!isMajorGridLine(x)) minor.push(x, y0, z, x, y1, z);
    }
    for (let y = y0; y <= y1 + 1e-9; y += displayStep) {
      if (!isMajorGridLine(y)) minor.push(x0, y, z, x1, y, z);
    }
    setGeometry(gridMinor2D, lineGeometryFromArray(minor));

    const majorStep = displayStep * 5;
    const major = [];
    const mx0 = Math.ceil(x0 / majorStep) * majorStep;
    const my0 = Math.ceil(y0 / majorStep) * majorStep;
    for (let x = mx0; x <= x1 + 1e-9; x += majorStep) {
      major.push(x, y0, z, x, y1, z);
    }
    for (let y = my0; y <= y1 + 1e-9; y += majorStep) {
      major.push(x0, y, z, x1, y, z);
    }
    setGeometry(gridMajor2D, lineGeometryFromArray(major));

    gridMinor.visible = false;
    gridMajor.visible = false;
    gridMinor2D.visible = true;
    gridMajor2D.visible = true;
  }

  /** sync 时更新网格显隐与自适应尺寸（不参与拾取，位于 z=0 平面、零件下方） */
  function updateGrid(state) {
    const show = !state || state.showGrid !== false;
    if (currentView === '2d') {
      gridGroup.visible = false;
      draw2DGridCanvas(show ? (state || {}) : null);
      return;
    }
    hideGridCanvas();
    gridGroup.visible = !!show;
    if (!show) return;
    gridAxes.visible = true;
    gridMinor2D.visible = false;
    gridMajor2D.visible = false;
    gridMinor.visible = true;
    gridMajor.visible = true;
    const { step, count, radius, hasVertex } = gridLayout(state);
    // key 只包含顶点包围盒派生的量：折叠/厚度/相机变化不会改变 key
    const key = [
      '3d',
      step,
      count,
      hasVertex ? Math.round(radius * 1e4) / 1e4 : 'default',
    ].join('|');
    if (key === gridKey) return;
    gridKey = key;
    gridRebuildCount += 1;
    const half = count * step;
    const minor = [];
    const major = [];
    for (let i = -count; i <= count; i++) {
      const x = i * step;
      const y = i * step;
      const arr = i % 5 === 0 ? major : minor;
      // 竖线 / 横线（z=0 平面；-0.001 微偏移避免与厚度实体基准面共面 z-fighting）
      arr.push(x, -half, -0.001, x, half, -0.001);
      arr.push(-half, y, -0.001, half, y, -0.001);
    }
    setGeometry(gridMinor, lineGeometryFromArray(minor));
    setGeometry(gridMajor, lineGeometryFromArray(major));

    // 地板中心、X/Y 轴线与端点字母；z 略微抬高避免和网格/零件共面。
    const axisZ = 0.002;
    const centerSize = Math.max(step * 0.5, radius * 0.012, 1e-4);
    setGeometry(gridXAxis, lineGeometryFromArray([
      -half, 0, axisZ, half, 0, axisZ,
    ]));
    setGeometry(gridYAxis, lineGeometryFromArray([
      0, -half, axisZ, 0, half, axisZ,
    ]));
    setGeometry(gridCenter, lineGeometryFromArray([
      -centerSize, 0, axisZ, centerSize, 0, axisZ,
      0, -centerSize, axisZ, 0, centerSize, axisZ,
    ]));
    setGeometry(gridCenterDot, lineGeometryFromArray([0, 0, axisZ + 0.002]));
  }

  /* ============================== 右上角 XYZ 旋转轴导航 ============================== */

  let axisOverlay = null;
  let axisSvg = null;
  let axisObserver = null;
  let draftSvg = null;
  let draftSvgSig = '';
  let measureSvg = null;
  let measureSvgSig = '';
  const axisParts = { x: null, y: null, z: null };
  const _axisM4 = new THREE.Matrix4();
  const _axisV = new THREE.Vector3();

  let viewTween = null;
  let viewAxisTarget = null;

  function cancelViewTween() {
    if (!viewTween) return;
    if (viewTween.rafId) {
      try { cancelAnimationFrame(viewTween.rafId); } catch { /* 忽略 */ }
    }
    viewTween = null;
  }

  /** 平滑改变球坐标；theta 走最短弧，phi 直接插值。 */
  function animateViewAngles(toTheta, toPhi, duration = 320) {
    cancelViewTween();
    const fromTheta = cam3.theta;
    const fromPhi = cam3.phi;
    let deltaTheta = toTheta - fromTheta;
    while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
    while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const total = Math.max(1, Number(duration) || 320);
    const step = (now) => {
      if (!viewTween) return;
      const raw = Math.min(1, Math.max(0, (now - started) / total));
      const t = raw * raw * (3 - 2 * raw);
      cam3.theta = fromTheta + deltaTheta * t;
      cam3.phi = fromPhi + (toPhi - fromPhi) * t;
      updateCamera();
      requestRender();
      if (raw >= 1) {
        viewTween = null;
        return;
      }
      viewTween.rafId = requestAnimationFrame(step);
    };
    viewTween = { rafId: requestAnimationFrame(step), started };
  }

  /** 点击轴端圆圈：平滑移动到该轴正方向正对模型。 */
  /** 当前相机是否正对某根轴，以及看到的是正方向还是反方向。 */
  function currentAxisAlignment() {
    if (viewTween && viewAxisTarget) return viewAxisTarget;
    const theta = Math.atan2(Math.sin(cam3.theta), Math.cos(cam3.theta));
    const phi = Number(cam3.phi) || 0;
    const near = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.03;
    if (near(phi, Math.PI / 2)) {
      if (near(theta, 0)) return { axis: 'x', sign: 1 };
      if (near(theta, Math.PI)) return { axis: 'x', sign: -1 };
      if (near(theta, Math.PI / 2)) return { axis: 'y', sign: 1 };
      if (near(theta, -Math.PI / 2)) return { axis: 'y', sign: -1 };
    } else if (near(theta, 0)) {
      if (near(phi, 0)) return { axis: 'z', sign: 1 };
      if (near(phi, Math.PI)) return { axis: 'z', sign: -1 };
    }
    return null;
  }

  /** 同轴再次点击时在正/反方向间切换；否则切换到该轴正方向。 */
  function toggleViewAxis(axis) {
    const current = currentAxisAlignment();
    const sign = current && current.axis === axis ? -current.sign : 1;
    setViewAxis(axis, sign);
  }

  function setViewAxis(axis, sign = 1) {
    if (disposed || currentView !== '3d') return;
    cam3.ortho = true;
    const sgn = Number(sign) < 0 ? -1 : 1;
    viewAxisTarget = { axis, sign: sgn };
    let toTheta = cam3.theta;
    let toPhi = cam3.phi;
    if (axis === 'x') {
      toTheta = sgn > 0 ? 0 : Math.PI;
      toPhi = Math.PI / 2;
    } else if (axis === 'y') {
      toTheta = sgn > 0 ? Math.PI / 2 : -Math.PI / 2;
      toPhi = Math.PI / 2;
    } else if (axis === 'z') {
      toTheta = 0;
      toPhi = sgn > 0 ? 0 : Math.PI;
    } else {
      return;
    }
    cam3.initialized = true;
    animateViewAngles(toTheta, toPhi, 340);
  }

  function resetViewDirection() {
    if (disposed || currentView !== '3d') return;
    cam3.theta = -0.75;
    cam3.phi = 1.05;
    cam3.initialized = true;
    fitViewInternal();
    requestRender();
  }

  /** 重置 3D 相机到默认方向/距离；新项目时使用，不影响 2D 视图。 */
  function resetCameraPose() {
    if (disposed) return;
    cam3.target.set(0, 0, 0);
    cam3.radius = DEFAULT_RADIUS_3D;
    cam3.theta = -0.75;
    cam3.phi = 1.05;
    cam3.initialized = false;
    cam3.ortho = false;
    needInitialFit = true;
    if (currentView === '3d') fitViewInternal();
    requestRender();
  }

  function createAxisGizmo() {
    if (axisOverlay || typeof document === 'undefined') return;
    try {
      if (typeof document.createElementNS !== 'function') return;
      const wrap = document.createElement('div');
      wrap.className = 'pfd-axis-gizmo';
      wrap.setAttribute('role', 'group');
      wrap.setAttribute('aria-label', tr('轴向视图导航'));
      wrap.style.cssText =
        'position:absolute;top:8px;right:8px;z-index:30;width:' +
        AXIS_GIZMO_PX +
        'px;height:' +
        AXIS_GIZMO_PX +
        'px;pointer-events:auto;';
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', String(AXIS_GIZMO_PX));
      svg.setAttribute('height', String(AXIS_GIZMO_PX));
      svg.setAttribute('viewBox', '0 0 ' + AXIS_GIZMO_PX + ' ' + AXIS_GIZMO_PX);
      svg.style.display = 'block';
      svg.style.pointerEvents = 'none';
      wrap.appendChild(svg);

      const center = AXIS_GIZMO_PX / 2;
      for (const axis of ['x', 'y', 'z']) {
        const color = AXIS_COLORS[axis];
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(center));
        line.setAttribute('y1', String(center));
        line.setAttribute('stroke', color);
        line.setAttribute('stroke-width', '1.5');
        line.setAttribute('stroke-linecap', 'round');
        const arrow = document.createElementNS(SVG_NS, 'polygon');
        arrow.setAttribute('fill', color);
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('fill', color);
        dot.setAttribute('cx', String(center));
        dot.setAttribute('cy', String(center));
        dot.setAttribute('r', '2.5');
        dot.setAttribute('visibility', 'hidden');
        // 轴端圆圈 + 文字：跟随相机方向移动，点击切换到该轴正视角。
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('r', '8');
        circle.setAttribute('fill', color);
        circle.setAttribute('stroke', '#1B254B');
        circle.setAttribute('stroke-width', '1.2');
        circle.setAttribute('style', 'cursor:pointer;pointer-events:auto;');
        circle.setAttribute('tabindex', '0');
        circle.setAttribute('role', 'button');
        circle.setAttribute('aria-label', tr`切换到 ${axis.toUpperCase()} 轴正视角`);
        circle.addEventListener('click', (event) => {
          event.stopPropagation();
          toggleViewAxis(axis);
          // 鼠标点击后移除 SVG 的默认焦点框；键盘回车仍保留可访问焦点。
          if (event.detail > 0 && typeof event.currentTarget.blur === 'function') {
            event.currentTarget.blur();
          }
        });
        circle.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleViewAxis(axis);
          }
        });
        const text = document.createElementNS(SVG_NS, 'text');
        text.textContent = axis.toUpperCase();
        text.setAttribute('fill', '#1B254B');
        text.setAttribute('font-size', '8');
        text.setAttribute('font-weight', '800');
        text.setAttribute('font-family', 'system-ui,-apple-system,sans-serif');
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'central');
        text.setAttribute('pointer-events', 'none');
        const axisGroup = document.createElementNS(SVG_NS, 'g');
        axisGroup.appendChild(line);
        axisGroup.appendChild(arrow);
        axisGroup.appendChild(dot);
        axisGroup.appendChild(circle);
        axisGroup.appendChild(text);
        axisParts[axis] = { line, arrow, dot, circle, text, group: axisGroup };
        svg.appendChild(axisGroup);
      }
      container.appendChild(wrap);
      axisOverlay = wrap;
      axisSvg = svg;
      updateAxisGizmo();
      // React 重渲染有时会移除场景追加的 DOM 节点；观察容器并自动补挂。
      if (typeof MutationObserver === 'function') {
        if (axisObserver) axisObserver.disconnect();
        axisObserver = new MutationObserver(() => {
          if (!axisOverlay || !container) return;
          if (axisOverlay.parentNode !== container) container.appendChild(axisOverlay);
        });
        axisObserver.observe(container, { childList: true });
      }
    } catch {
      axisOverlay = null;
      axisSvg = null;
    }
  }

  /** 随当前相机朝向更新轴指示（世界坐标轴 → 视图空间 → 屏幕 2D） */
  function updateAxisGizmo() {
    if (!axisSvg) return;
    try {
      const cam = activeCamera();
      const P = AXIS_GIZMO_PX;
      const C = P / 2;
      const R = AXIS_GIZMO_RADIUS;
      _axisM4.copy(cam.matrixWorld).invert();
      const items = [];
      for (const axis of ['x', 'y', 'z']) {
        _axisV.set(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
        _axisV.transformDirection(_axisM4);
        items.push({ axis, vx: _axisV.x, vy: _axisV.y, vz: _axisV.z });
      }
      items.sort((a, b) => a.vz - b.vz);
      const aligned = currentAxisAlignment();
      // 用实际相机投影计算轴线在屏幕上的方向与透视缩短；箭头沿用该端点，
      // 但轴端圆圈只跟随箭头终点，半径保持屏幕像素不变（不参与透视缩放）。
      const axisOrigin = new THREE.Vector3(0, 0, 0);
      const originNdc = axisOrigin.clone().project(cam);
      const axisWorldLength = Math.max(1e-4, (Number(cam3.radius) || 1) * 0.35);
      const screenPx = { x: Math.max(1, size.w) / 2, y: Math.max(1, size.h) / 2 };
      const screens = {};
      let maxScreenLen = 0;
      for (const axis of ['x', 'y', 'z']) {
        const tip = new THREE.Vector3(
          axis === 'x' ? axisWorldLength : 0,
          axis === 'y' ? axisWorldLength : 0,
          axis === 'z' ? axisWorldLength : 0,
        ).project(cam);
        const sx = (tip.x - originNdc.x) * screenPx.x;
        const sy = -(tip.y - originNdc.y) * screenPx.y;
        const len = Number.isFinite(sx) && Number.isFinite(sy) ? Math.hypot(sx, sy) : 0;
        screens[axis] = { sx, sy, len };
        if (len > maxScreenLen) maxScreenLen = len;
      }
      for (const item of items) {
        const parts = axisParts[item.axis];
        if (!parts) continue;
        // 反方向视角：文字不变，只把轴端圆圈背景变浅。
        parts.circle.setAttribute(
          'fill',
          aligned && aligned.axis === item.axis && aligned.sign < 0
            ? AXIS_LIGHT_COLORS[item.axis]
            : AXIS_COLORS[item.axis],
        );
        const proj = Math.hypot(item.vx, item.vy);
        const screen = screens[item.axis];
        const screenLen = screen && maxScreenLen > 1e-6
          ? (screen.len / maxScreenLen) * R
          : 0;
        const opacity = item.vz >= 0 ? 1 : 0.55;
        for (const node of [parts.line, parts.arrow, parts.circle, parts.text, parts.dot]) {
          node.setAttribute('opacity', String(opacity));
        }
        if (proj < 0.08 || screenLen < 1e-3) {
          // 轴几乎正对/背对相机：方向退化，圆点与标签落在中心，不做偏移。
          parts.line.setAttribute('visibility', 'hidden');
          parts.arrow.setAttribute('visibility', 'hidden');
          parts.dot.setAttribute('visibility', 'visible');
          parts.dot.setAttribute('cx', String(C));
          parts.dot.setAttribute('cy', String(C));
          parts.circle.setAttribute('cx', String(C));
          parts.circle.setAttribute('cy', String(C));
          parts.text.setAttribute('x', String(C));
          parts.text.setAttribute('y', String(C));
        } else {
          const dirX = screen.sx / screen.len;
          const dirY = screen.sy / screen.len;
          const labelRadius = Math.max(10, screenLen);
          const tipRadius = Math.max(0, labelRadius - 9);
          const tipX = C + dirX * tipRadius;
          const tipY = C + dirY * tipRadius;
          const labelX = C + dirX * labelRadius;
          const labelY = C + dirY * labelRadius;
          const head = 4.5;
          const halfBase = 2.5;
          const baseX = tipX - dirX * head;
          const baseY = tipY - dirY * head;
          const perpX = -dirY;
          const perpY = dirX;
          parts.line.setAttribute('visibility', 'visible');
          parts.line.setAttribute('x2', String(tipX));
          parts.line.setAttribute('y2', String(tipY));
          parts.arrow.setAttribute('visibility', 'visible');
          parts.arrow.setAttribute(
            'points',
            tipX.toFixed(2) +
              ',' +
              tipY.toFixed(2) +
              ' ' +
              (baseX + perpX * halfBase).toFixed(2) +
              ',' +
              (baseY + perpY * halfBase).toFixed(2) +
              ' ' +
              (baseX - perpX * halfBase).toFixed(2) +
              ',' +
              (baseY - perpY * halfBase).toFixed(2),
          );
          parts.dot.setAttribute('visibility', 'hidden');
          parts.circle.setAttribute('cx', String(labelX));
          parts.circle.setAttribute('cy', String(labelY));
          parts.text.setAttribute('x', String(labelX));
          parts.text.setAttribute('y', String(labelY));
        }
      }
      // 按视图深度重排：靠前的轴后绘制，重叠时自然遮挡。
      for (const item of items) {
        const parts = axisParts[item.axis];
        if (parts && parts.group && parts.group.parentNode === axisSvg) {
          axisSvg.appendChild(parts.group);
        }
      }
    } catch {
      /* DOM 不可用或环境异常时忽略 */
    }
  }

  /* ============================== 2D 图纸模式变换手柄 ============================== */

  const gizmo = {
    overlay: null,
    svg: null,
    els: null,
    visible: false,
    pivot: null, // 世界坐标 {x,y}
    selectedId: null,
    view: null,
    mode: null,
    drag: null, // { mode, pointerId, lastWorld, lastAngle, captureEl }
  };

  function createTransformGizmo() {
    if (gizmo.overlay || typeof document === 'undefined') return;
    if (typeof document.createElementNS !== 'function') return;
    try {
      const wrap = document.createElement('div');
      wrap.className = 'pfd-transform-gizmo';
      wrap.setAttribute('aria-hidden', 'true');
      wrap.style.cssText =
        'position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden;touch-action:none;';
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', '100');
      svg.setAttribute('height', '100');
      svg.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:visible;';
      wrap.appendChild(svg);

      const mk = (tag, attrs, text) => {
        const el = document.createElementNS(SVG_NS, tag);
        if (attrs) {
          for (const key of Object.keys(attrs)) el.setAttribute(key, String(attrs[key]));
        }
        if (text !== undefined) el.textContent = text;
        return el;
      };

      // 旋转圆环（可见环 + 加宽透明命中环）
      const ringVisible = mk('circle', {
        fill: 'none',
        stroke: 'rgba(255,255,255,0.72)',
        'stroke-width': 1.5,
        'pointer-events': 'none',
      });
      const ringHit = mk('circle', {
        fill: 'none',
        stroke: 'rgba(0,0,0,0)',
        'stroke-width': GIZMO_HIT_STROKE,
        'pointer-events': 'stroke',
        cursor: 'grab',
      });
      // X / Y 轴（可见线 + 透明命中线 + 箭头 + 字母）
      const xLine = mk('line', {
        stroke: GIZMO_X_COLOR,
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'pointer-events': 'none',
      });
      const yLine = mk('line', {
        stroke: GIZMO_Y_COLOR,
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'pointer-events': 'none',
      });
      const xHit = mk('line', {
        stroke: 'rgba(0,0,0,0)',
        'stroke-width': GIZMO_HIT_STROKE,
        'pointer-events': 'stroke',
        cursor: 'ew-resize',
      });
      const yHit = mk('line', {
        stroke: 'rgba(0,0,0,0)',
        'stroke-width': GIZMO_HIT_STROKE,
        'pointer-events': 'stroke',
        cursor: 'ns-resize',
      });
      const xArrow = mk('polygon', { fill: GIZMO_X_COLOR, 'pointer-events': 'none' });
      const yArrow = mk('polygon', { fill: GIZMO_Y_COLOR, 'pointer-events': 'none' });
      const xText = mk(
        'text',
        {
          fill: GIZMO_X_COLOR,
          'font-size': 12,
          'font-weight': 700,
          'font-family': 'system-ui,-apple-system,sans-serif',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'pointer-events': 'none',
        },
        'X',
      );
      const yText = mk(
        'text',
        {
          fill: GIZMO_Y_COLOR,
          'font-size': 12,
          'font-weight': 700,
          'font-family': 'system-ui,-apple-system,sans-serif',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'pointer-events': 'none',
        },
        'Y',
      );
      // 中心 pivot（可见点 + 命中圆）
      const pivotVisible = mk('circle', {
        r: GIZMO_PIVOT_RADIUS,
        fill: '#ffffff',
        stroke: 'rgba(0,0,0,0.55)',
        'stroke-width': 1.5,
        'pointer-events': 'none',
      });
      const pivotHit = mk('circle', {
        r: GIZMO_PIVOT_RADIUS + 5,
        fill: 'rgba(0,0,0,0)',
        'pointer-events': 'all',
        cursor: 'move',
      });

      const order = [
        ringVisible,
        xLine,
        yLine,
        xArrow,
        yArrow,
        xText,
        yText,
        pivotVisible,
        ringHit,
        xHit,
        yHit,
        pivotHit,
      ];
      for (const el of order) svg.appendChild(el);

      const onMove = (ev) => moveGizmoDrag(ev);
      const onUp = (ev) => endGizmoDrag(ev);
      const onCancel = (ev) => endGizmoDrag(ev);
      const onLost = () => endGizmoDrag(null);
      wrap.addEventListener('pointermove', onMove);
      wrap.addEventListener('pointerup', onUp);
      wrap.addEventListener('pointercancel', onCancel);
      wrap.addEventListener('lostpointercapture', onLost);
      ringHit.addEventListener('pointerdown', (ev) => beginGizmoDrag(ev, 'rotate', ringHit));
      xHit.addEventListener('pointerdown', (ev) => beginGizmoDrag(ev, 'translateX', xHit));
      yHit.addEventListener('pointerdown', (ev) => beginGizmoDrag(ev, 'translateY', yHit));
      pivotHit.addEventListener('pointerdown', (ev) => beginGizmoDrag(ev, 'pivot', pivotHit));

      container.appendChild(wrap);
      wrap.style.display = 'none';
      gizmo.overlay = wrap;
      gizmo.svg = svg;
      gizmo.els = {
        ringVisible,
        ringHit,
        xLine,
        yLine,
        xHit,
        yHit,
        xArrow,
        yArrow,
        xText,
        yText,
        pivotVisible,
        pivotHit,
      };
      gizmo.removeListeners = () => {
        wrap.removeEventListener('pointermove', onMove);
        wrap.removeEventListener('pointerup', onUp);
        wrap.removeEventListener('pointercancel', onCancel);
        wrap.removeEventListener('lostpointercapture', onLost);
      };
      updateTransformGizmo();
    } catch {
      gizmo.overlay = null;
      gizmo.svg = null;
      gizmo.els = null;
    }
  }

  function disposeTransformGizmo() {
    const wrap = gizmo.overlay;
    if (gizmo.removeListeners) {
      try {
        gizmo.removeListeners();
      } catch {
        /* 忽略 */
      }
    }
    gizmo.removeListeners = null;
    if (wrap && wrap.parentNode) {
      try {
        wrap.parentNode.removeChild(wrap);
      } catch {
        /* 忽略 */
      }
    }
    gizmo.overlay = null;
    gizmo.svg = null;
    gizmo.els = null;
    gizmo.visible = false;
    gizmo.drag = null;
    gizmo.pivot = null;
    gizmo.selectedId = null;
    gizmo.view = null;
    gizmo.mode = null;
  }

  /** 选中零件的平面质心（世界坐标，取外环面积加权质心，失败则顶点平均） */
  function partPlanarCentroid(rec) {
    const rings = rec && rec.ringsRef;
    if (!Array.isArray(rings) || rings.length === 0) return null;
    const outer = rings[0];
    if (!Array.isArray(outer) || outer.length === 0) return null;
    const m = rec.matrix.elements;
    const pts = [];
    for (const raw of outer) {
      const p = pointXY(raw);
      if (!p) continue;
      pts.push([m[0] * p[0] + m[4] * p[1] + m[12], m[1] * p[0] + m[5] * p[1] + m[13]]);
    }
    if (pts.length === 0) return null;
    let twiceArea = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const cross = a[0] * b[1] - b[0] * a[1];
      twiceArea += cross;
      cx += (a[0] + b[0]) * cross;
      cy += (a[1] + b[1]) * cross;
    }
    if (Math.abs(twiceArea) < 1e-12) {
      let sx = 0;
      let sy = 0;
      for (const p of pts) {
        sx += p[0];
        sy += p[1];
      }
      return { x: sx / pts.length, y: sy / pts.length };
    }
    return { x: cx / (3 * twiceArea), y: cy / (3 * twiceArea) };
  }

  function gizmoWorldToScreen(wx, wy) {
    const ppu = size.h > 0 && cam2.halfH > 0 ? size.h / (cam2.halfH * 2) : 1;
    const screenX = textureViewMirror.active
      ? size.w / 2 - (wx - (2 * textureViewMirror.axisX - cam2.cx)) * ppu
      : size.w / 2 + (wx - cam2.cx) * ppu;
    return {
      x: screenX,
      y: size.h / 2 - (wy - cam2.cy) * ppu,
    };
  }

  function gizmoScreenToWorld(clientX, clientY) {
    const rect = container.getBoundingClientRect
      ? container.getBoundingClientRect()
      : { left: 0, top: 0, width: size.w, height: size.h };
    const ppu = size.h > 0 && cam2.halfH > 0 ? size.h / (cam2.halfH * 2) : 1;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const worldX = textureViewMirror.active
      ? 2 * textureViewMirror.axisX - cam2.cx - (lx - size.w / 2) / ppu
      : cam2.cx + (lx - size.w / 2) / ppu;
    return {
      x: worldX,
      y: cam2.cy - (ly - size.h / 2) / ppu,
    };
  }

  function emitTransform2D(transform) {
    if (typeof onTransform2D !== 'function') return;
    try {
      onTransform2D(transform);
    } catch (err) {
      warnOnce('onTransform2D', 'onTransform2D 回调异常：' + (err && err.message ? err.message : String(err)));
    }
  }

  /** 当前是否应显示 2D 变换手柄；返回选中零件记录或 null */
  function transformGizmoTarget() {
    const state = currentState;
    if (!state || currentView !== '2d' || state.mode !== 'select') return null;
    const selectedId = state.selectedPartId || null;
    if (!selectedId) return null;
    const rec = partRecords.get(selectedId);
    if (!rec || !rec.group.visible) return null;
    if (!Array.isArray(rec.ringsRef) || rec.ringsRef.length === 0) return null;
    return rec;
  }

  /** 刷新手柄：可见性、pivot（选中/视图/模式变化时重置到质心）与屏幕位置 */
  function updateTransformGizmo() {
    if (disposed) return;
    const els = gizmo.els;
    if (!els) return;
    const rec = transformGizmoTarget();
    const state = currentState;
    const selectedId = state ? state.selectedPartId || null : null;
    const mode = state ? state.mode || null : null;

    if (selectedId !== gizmo.selectedId || currentView !== gizmo.view || mode !== gizmo.mode) {
      gizmo.selectedId = selectedId;
      gizmo.view = currentView;
      gizmo.mode = mode;
      gizmo.pivot = rec ? partPlanarCentroid(rec) : null;
    }
    if (rec && !gizmo.pivot) gizmo.pivot = partPlanarCentroid(rec);

    if (!rec || !gizmo.pivot) {
      gizmo.visible = false;
      if (gizmo.overlay) gizmo.overlay.style.display = 'none';
      return;
    }

    gizmo.visible = true;
    if (gizmo.overlay) gizmo.overlay.style.display = 'block';
    if (gizmo.svg) {
      gizmo.svg.setAttribute('width', String(Math.max(1, size.w)));
      gizmo.svg.setAttribute('height', String(Math.max(1, size.h)));
    }

    const ps = gizmoWorldToScreen(gizmo.pivot.x, gizmo.pivot.y);
    const ringR = GIZMO_RING_RADIUS;
    const arm = GIZMO_ARM_PX;
    const setCircle = (el, cx, cy, r) => {
      el.setAttribute('cx', String(cx));
      el.setAttribute('cy', String(cy));
      el.setAttribute('r', String(r));
    };
    setCircle(els.ringVisible, ps.x, ps.y, ringR);
    setCircle(els.ringHit, ps.x, ps.y, ringR);
    setCircle(els.pivotVisible, ps.x, ps.y, GIZMO_PIVOT_RADIUS);
    setCircle(els.pivotHit, ps.x, ps.y, GIZMO_PIVOT_RADIUS + 5);

    const xTip = { x: ps.x + arm, y: ps.y };
    const yTip = { x: ps.x, y: ps.y - arm };
    const setLine = (el, from, tip) => {
      el.setAttribute('x1', String(from.x));
      el.setAttribute('y1', String(from.y));
      el.setAttribute('x2', String(tip.x));
      el.setAttribute('y2', String(tip.y));
    };
    // 可见轴从 pivot 画出；命中线从旋转圆环外侧开始，避免抢走圆环的旋转拖拽
    const hitStart = ringR + 6;
    setLine(els.xLine, ps, xTip);
    setLine(els.xHit, { x: ps.x + hitStart, y: ps.y }, xTip);
    setLine(els.yLine, ps, yTip);
    setLine(els.yHit, { x: ps.x, y: ps.y - hitStart }, yTip);

    const head = 9;
    const halfBase = 4;
    els.xArrow.setAttribute(
      'points',
      xTip.x +
        ',' +
        xTip.y +
        ' ' +
        (xTip.x - head) +
        ',' +
        (xTip.y - halfBase) +
        ' ' +
        (xTip.x - head) +
        ',' +
        (xTip.y + halfBase),
    );
    els.yArrow.setAttribute(
      'points',
      yTip.x +
        ',' +
        yTip.y +
        ' ' +
        (yTip.x - halfBase) +
        ',' +
        (yTip.y + head) +
        ' ' +
        (yTip.x + halfBase) +
        ',' +
        (yTip.y + head),
    );
    els.xText.setAttribute('x', String(xTip.x + 10));
    els.xText.setAttribute('y', String(xTip.y));
    els.yText.setAttribute('x', String(yTip.x));
    els.yText.setAttribute('y', String(yTip.y - 12));
  }

  function beginGizmoDrag(ev, mode, el) {
    if (disposed || !gizmo.visible || !gizmo.pivot) return;
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    const world = gizmoScreenToWorld(ev.clientX, ev.clientY);
    const dragState = {
      mode,
      pointerId: ev.pointerId,
      lastWorld: world,
      lastAngle: null,
      captureEl: el,
    };
    if (mode === 'rotate') {
      const ps = gizmoWorldToScreen(gizmo.pivot.x, gizmo.pivot.y);
      const rect = container.getBoundingClientRect
        ? container.getBoundingClientRect()
        : { left: 0, top: 0 };
      dragState.lastAngle = Math.atan2(ev.clientY - rect.top - ps.y, ev.clientX - rect.left - ps.x);
    }
    gizmo.drag = dragState;
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      /* 忽略 */
    }
  }

  function moveGizmoDrag(ev) {
    if (disposed || !gizmo.drag || !gizmo.pivot) return;
    if (ev.pointerId !== undefined && gizmo.drag.pointerId !== undefined && ev.pointerId !== gizmo.drag.pointerId) {
      return;
    }
    if (ev.preventDefault) ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    const dragState = gizmo.drag;
    const world = gizmoScreenToWorld(ev.clientX, ev.clientY);

    if (dragState.mode === 'pivot') {
      // 只移动手柄原点，不修改零件
      gizmo.pivot = { x: world.x, y: world.y };
      updateTransformGizmo();
      return;
    }

    if (dragState.mode === 'translateX' || dragState.mode === 'translateY') {
      const dx = dragState.mode === 'translateX' ? world.x - dragState.lastWorld.x : 0;
      const dy = dragState.mode === 'translateY' ? world.y - dragState.lastWorld.y : 0;
      dragState.lastWorld = world;
      if (dx === 0 && dy === 0) return;
      // 平移时 pivot 跟随同一位移
      gizmo.pivot = { x: gizmo.pivot.x + dx, y: gizmo.pivot.y + dy };
      emitTransform2D({ type: 'translate', dx, dy });
      updateTransformGizmo();
      return;
    }

    if (dragState.mode === 'rotate') {
      const ps = gizmoWorldToScreen(gizmo.pivot.x, gizmo.pivot.y);
      const rect = container.getBoundingClientRect
        ? container.getBoundingClientRect()
        : { left: 0, top: 0 };
      const angle = Math.atan2(ev.clientY - rect.top - ps.y, ev.clientX - rect.left - ps.x);
      let delta = angle - dragState.lastAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      dragState.lastAngle = angle;
      if (Math.abs(delta) > 1e-9) {
        // 旋转时 pivot 保持不动
        emitTransform2D({ type: 'rotate', center: [gizmo.pivot.x, gizmo.pivot.y], angle: delta });
        updateTransformGizmo();
      }
    }
  }

  function endGizmoDrag(ev) {
    if (!gizmo.drag) return;
    const dragState = gizmo.drag;
    gizmo.drag = null;
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    try {
      if (dragState.captureEl && ev && ev.pointerId !== undefined) {
        dragState.captureEl.releasePointerCapture(ev.pointerId);
      }
    } catch {
      /* 忽略 */
    }
    updateTransformGizmo();
  }

  function getGizmoStats() {
    const screen = gizmo.visible && gizmo.pivot ? gizmoWorldToScreen(gizmo.pivot.x, gizmo.pivot.y) : null;
    return {
      visible: !!gizmo.visible,
      drag: gizmo.drag ? gizmo.drag.mode : null,
      selectedId: gizmo.selectedId,
      pivot: gizmo.pivot ? [gizmo.pivot.x, gizmo.pivot.y] : null,
      screen: screen ? [screen.x, screen.y] : null,
      armPx: GIZMO_ARM_PX,
      ringRadiusPx: GIZMO_RING_RADIUS,
      pivotRadiusPx: GIZMO_PIVOT_RADIUS,
      overlayMounted: !!(gizmo.overlay && gizmo.overlay.parentNode),
    };
  }

  /* ============================== 父子关系箭头（仅 2D SVG 覆盖层） ============================== */

  const parentLinkOverlay = {
    wrap: null,
    svg: null,
    visible: false,
    count: 0,
    segments: 0,
  };
  let parentLinkCache = null; // { parts, vertices, lineSegs, selectedId, links }
  let followLinkCache = null; // { parts, selectedId, links }

  function createParentChildOverlay() {
    if (parentLinkOverlay.wrap) return;
    if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    try {
      const wrap = document.createElement('div');
      wrap.className = 'pfd-parent-links';
      wrap.setAttribute('aria-hidden', 'true');
      wrap.style.cssText =
        'position:absolute;inset:0;pointer-events:none;z-index:' +
        PARENT_LINK_RENDER_ORDER +
        ';overflow:hidden;';
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', '100');
      svg.setAttribute('height', '100');
      svg.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:visible;';
      wrap.appendChild(svg);
      wrap.style.display = 'none';
      container.appendChild(wrap);
      parentLinkOverlay.wrap = wrap;
      parentLinkOverlay.svg = svg;
      updateParentChildOverlay();
    } catch {
      parentLinkOverlay.wrap = null;
      parentLinkOverlay.svg = null;
    }
  }

  function disposeParentChildOverlay() {
    const wrap = parentLinkOverlay.wrap;
    if (wrap && wrap.parentNode) {
      try {
        wrap.parentNode.removeChild(wrap);
      } catch {
        /* 忽略 */
      }
    }
    parentLinkOverlay.wrap = null;
    parentLinkOverlay.svg = null;
    parentLinkOverlay.visible = false;
    parentLinkOverlay.count = 0;
    parentLinkOverlay.segments = 0;
    parentLinkCache = null;
  }

  /** 零件 2D 平铺中心：外环顶点平均值 */
  function partOuterCenterFlat(part) {
    const rings = part && part.rings;
    if (!Array.isArray(rings) || rings.length === 0) return null;
    const outer = rings[0];
    if (!Array.isArray(outer) || outer.length === 0) return null;
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const raw of outer) {
      const p = pointXY(raw);
      if (!p) continue;
      sx += p[0];
      sy += p[1];
      n += 1;
    }
    if (n === 0) return null;
    return [sx / n, sy / n];
  }

  /** 子零件铰链边中点（平铺坐标），无铰链返回 null */
  function hingeMidFlat(part, state) {
    const edgeId = part && typeof part.hingeEdgeId === 'string' ? part.hingeEdgeId : null;
    if (!edgeId) return null;
    const segs = (state && state.lineSegs) || {};
    const verts = (state && state.vertices) || {};
    const seg = segs[edgeId];
    if (!seg) return null;
    const va = verts[seg.a];
    const vb = verts[seg.b];
    const pa = va ? pointXY(va.pos) : null;
    const pb = vb ? pointXY(vb.pos) : null;
    if (!pa || !pb) return null;
    return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
  }

  /** 当前局部骨架涉及的铰链零件：选中件自身的铰链 + 直接子件的铰链 */
  function localHingePartIds(state) {
    const out = new Set();
    if (!state || !state.parts) return out;
    const selectedId = state.selectedPartId || null;
    const selected = selectedId ? state.parts[selectedId] : null;
    if (!selected) return out;
    if (selected.parentId && selected.hingeEdgeId) out.add(selected.id);
    for (const part of Object.values(state.parts)) {
      if (part && part.parentId === selected.id && part.hingeEdgeId) out.add(part.id);
    }
    return out;
  }

  /**
   * 局部骨骼链接：
   * - 选中件有父件：父件 → 选中件的关节（父链）+ 关节 → 选中件中心（子骨）；
   * - 选中件是父件：选中件 → 每个直接子件的关节 + 每个子件的骨。
   */
  function collectBoneLinks(state) {
    const out = [];
    if (!state || !state.parts) return out;
    const parts = state.parts;
    const selectedId = state.selectedPartId || null;
    const selected = selectedId ? parts[selectedId] : null;
    if (!selected) return out;
    const push = (parentId, childId) => {
      const parent = parts[parentId];
      const child = parts[childId];
      if (!parent || !child || !child.hingeEdgeId) return;
      if (!partEffectiveVisible(state, parentId) || !partEffectiveVisible(state, childId)) return;
      const parentCenter = partOuterCenterFlat(parent);
      const childCenter = partOuterCenterFlat(child);
      const joint = hingeMidFlat(child, state);
      if (!parentCenter || !childCenter || !joint) return;
      out.push({ parentId, childId, parentCenter, childCenter, joint });
    };
    if (selected.parentId) push(selected.parentId, selectedId);
    for (const child of Object.values(parts)) {
      if (child && child.parentId === selectedId) push(selectedId, child.id);
    }
    return out;
  }

  function getParentChildLinks(state) {
    const parts = state ? state.parts : null;
    const vertices = state ? state.vertices : null;
    const lineSegs = state ? state.lineSegs : null;
    const selectedId = state ? state.selectedPartId || null : null;
    if (
      !parentLinkCache ||
      parentLinkCache.parts !== parts ||
      parentLinkCache.vertices !== vertices ||
      parentLinkCache.lineSegs !== lineSegs ||
      parentLinkCache.selectedId !== selectedId
    ) {
      parentLinkCache = {
        parts,
        vertices,
        lineSegs,
        selectedId,
        links: collectBoneLinks(state),
      };
    }
    return parentLinkCache.links;
  }

  /** 跟随关系：选中跟随件显示其目标；选中目标显示所有直接跟随件（仅 3D 有意义）。 */
  function collectFollowLinks(state) {
    const out = [];
    if (!state || !state.parts) return out;
    const parts = state.parts;
    const selectedId = state.selectedPartId || null;
    const selected = selectedId ? parts[selectedId] : null;
    if (!selected) return out;
    const push = (followerId, targetId) => {
      const follower = parts[followerId];
      const target = parts[targetId];
      if (!follower || !target || follower.linkKind !== 'follow' || follower.parentId !== targetId) return;
      if (!partEffectiveVisible(state, followerId) || !partEffectiveVisible(state, targetId)) return;
      const followerCenter = partOuterCenterFlat(follower);
      const targetCenter = partOuterCenterFlat(target);
      if (!followerCenter || !targetCenter) return;
      out.push({ followerId, targetId, followerCenter, targetCenter });
    };
    if (selected.linkKind === 'follow' && selected.parentId) push(selectedId, selected.parentId);
    for (const part of Object.values(parts)) {
      if (part && part.linkKind === 'follow' && part.parentId === selectedId) push(part.id, selectedId);
    }
    return out;
  }

  function getFollowLinks(state) {
    const parts = state ? state.parts : null;
    const selectedId = state ? state.selectedPartId || null : null;
    if (!followLinkCache || followLinkCache.parts !== parts || followLinkCache.selectedId !== selectedId) {
      followLinkCache = { parts, selectedId, links: collectFollowLinks(state) };
    }
    return followLinkCache.links;
  }

  function flatCenterWorld(partId, flat) {
    const rec = partRecords.get(partId);
    if (!rec || !Array.isArray(flat)) return null;
    return new THREE.Vector3(flat[0], flat[1], 0).applyMatrix4(rec.matrix);
  }

  function project3DWorld(world) {
    if (!world) return null;
    const projected = world.clone().project(activeCamera());
    if (!(projected.z < 1)) return null;
    const rect = canvas && typeof canvas.getBoundingClientRect === 'function'
      ? canvas.getBoundingClientRect()
      : null;
    const w = rect && rect.width > 0 ? rect.width : size.w;
    const h = rect && rect.height > 0 ? rect.height : size.h;
    return { x: (projected.x * 0.5 + 0.5) * w, y: (-projected.y * 0.5 + 0.5) * h };
  }

  function projectBonePoints(link) {
    if (currentView === '3d') {
      const parentWorld = flatCenterWorld(link.parentId, link.parentCenter);
      const childWorld = flatCenterWorld(link.childId, link.childCenter);
      const childRec = partRecords.get(link.childId);
      const hingeWorld = childRec ? hingeWorldSegment(childRec) : null;
      const jointWorld = hingeWorld
        ? hingeWorld.a.clone().add(hingeWorld.b).multiplyScalar(0.5)
        : null;
      if (!parentWorld || !childWorld || !jointWorld) return null;
      return {
        parent: project3DWorld(parentWorld),
        child: project3DWorld(childWorld),
        joint: project3DWorld(jointWorld),
      };
    }
    const parent = gizmoWorldToScreen(link.parentCenter[0], link.parentCenter[1]);
    const child = gizmoWorldToScreen(link.childCenter[0], link.childCenter[1]);
    const joint = gizmoWorldToScreen(link.joint[0], link.joint[1]);
    return { parent, child, joint };
  }

  function projectFollowPoints(link) {
    if (currentView === '3d') {
      const followerWorld = flatCenterWorld(link.followerId, link.followerCenter);
      const targetWorld = flatCenterWorld(link.targetId, link.targetCenter);
      if (!followerWorld || !targetWorld) return null;
      return {
        follower: project3DWorld(followerWorld),
        target: project3DWorld(targetWorld),
      };
    }
    return {
      follower: gizmoWorldToScreen(link.followerCenter[0], link.followerCenter[1]),
      target: gizmoWorldToScreen(link.targetCenter[0], link.targetCenter[1]),
    };
  }

  function svgLine(svg, a, b, stroke, width, dash, opacity) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(a.x));
    line.setAttribute('y1', String(a.y));
    line.setAttribute('x2', String(b.x));
    line.setAttribute('y2', String(b.y));
    line.setAttribute('stroke', stroke);
    line.setAttribute('stroke-width', String(width));
    line.setAttribute('stroke-linecap', 'round');
    if (dash) line.setAttribute('stroke-dasharray', dash);
    if (opacity !== undefined) line.setAttribute('stroke-opacity', String(opacity));
    svg.appendChild(line);
  }

  function svgCircle(svg, p, radius, fill, stroke, width) {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', String(p.x));
    circle.setAttribute('cy', String(p.y));
    circle.setAttribute('r', String(radius));
    circle.setAttribute('fill', fill);
    if (stroke) {
      circle.setAttribute('stroke', stroke);
      circle.setAttribute('stroke-width', String(width || 1));
    }
    svg.appendChild(circle);
  }

  /**
   * 局部骨架绘制（2D/3D 共用屏幕空间）：
   * 父链蓝灰虚线 + 父端空心圆；子骨蓝色锥形 + 白描边；关节白芯红环。
   * 3D 默认 X-ray 置顶，跟随折叠后的世界坐标投影。
   */
  function updateParentChildOverlay() {
    if (disposed) return;
    const overlay = parentLinkOverlay;
    if (!overlay.wrap || !overlay.svg) return;
    const links = getParentChildLinks(currentState);
    const followLinks = getFollowLinks(currentState);
    overlay.count = links.length + followLinks.length;
    const shouldShow = (links.length > 0 || followLinks.length > 0) && !alignMode;
    overlay.visible = shouldShow;
    overlay.wrap.style.display = shouldShow ? 'block' : 'none';
    if (!shouldShow) {
      overlay.segments = 0;
      while (overlay.svg.firstChild) overlay.svg.removeChild(overlay.svg.firstChild);
      return;
    }

    const w = Math.max(1, size.w);
    const h = Math.max(1, size.h);
    overlay.svg.setAttribute('width', String(w));
    overlay.svg.setAttribute('height', String(h));
    while (overlay.svg.firstChild) overlay.svg.removeChild(overlay.svg.firstChild);

    const drawn = [];
    for (const link of links) {
      const points = projectBonePoints(link);
      if (!points || !points.parent || !points.child || !points.joint) continue;
      drawn.push(points);
    }
    const drawnFollow = [];
    for (const link of followLinks) {
      const points = projectFollowPoints(link);
      if (!points || !points.follower || !points.target) continue;
      drawnFollow.push(points);
    }
    overlay.segments = drawn.length * 3 + drawnFollow.length;
    for (const points of drawnFollow) {
      const { follower, target } = points;
      // 跟随：青色点线 + 两端空心圆 + 目标端小箭头；不画骨/关节，避免误认为可折叠。
      svgLine(overlay.svg, follower, target, FOLLOW_COLOR, 1.6, '2 5', 0.95);
      svgCircle(overlay.svg, follower, 3.6, '#FDFBF7', FOLLOW_COLOR, 1.5);
      svgCircle(overlay.svg, target, 3.6, '#FDFBF7', FOLLOW_COLOR, 1.5);
      const dx = target.x - follower.x;
      const dy = target.y - follower.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-3) {
        const ux = dx / len;
        const uy = dy / len;
        const tipX = target.x - ux * 5;
        const tipY = target.y - uy * 5;
        const size = 7;
        const half = 2.6;
        const arrow = document.createElementNS(SVG_NS, 'polygon');
        arrow.setAttribute(
          'points',
          `${tipX + ux * size},${tipY + uy * size} ` +
            `${tipX - ux * size + -uy * half},${tipY - uy * size + ux * half} ` +
            `${tipX - ux * size - -uy * half},${tipY - uy * size - ux * half}`,
        );
        arrow.setAttribute('fill', FOLLOW_COLOR);
        overlay.svg.appendChild(arrow);
      }
    }
    for (const points of drawn) {
      const { parent, joint, child } = points;
      // 父链：父中心 → 关节，虚线，不抢视觉
      svgLine(overlay.svg, parent, joint, PARENT_LINK_COLOR, PARENT_LINK_WIDTH, '5 4', 0.95);
      svgCircle(overlay.svg, parent, 3.2, '#FDFBF7', PARENT_LINK_COLOR, 1.4);

      // 子骨：关节 → 子件中心，近关节宽、靠子件窄的锥形
      const dx = child.x - joint.x;
      const dy = child.y - joint.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-3) {
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;
        const head = 6;
        const tail = 1.6;
        const polygon = document.createElementNS(SVG_NS, 'polygon');
        polygon.setAttribute(
          'points',
          [
            `${joint.x + nx * head},${joint.y + ny * head}`,
            `${child.x + nx * tail},${child.y + ny * tail}`,
            `${child.x - nx * tail},${child.y - ny * tail}`,
            `${joint.x - nx * head},${joint.y - ny * head}`,
          ].join(' '),
        );
        polygon.setAttribute('fill', BONE_COLOR);
        polygon.setAttribute('fill-opacity', '0.9');
        polygon.setAttribute('stroke', BONE_STROKE);
        polygon.setAttribute('stroke-width', '2');
        polygon.setAttribute('stroke-linejoin', 'round');
        overlay.svg.appendChild(polygon);
      }

      // 关节：白芯红环
      svgCircle(overlay.svg, joint, 5.2, '#FDFBF7', JOINT_COLOR, 2);
    }
  }

  /** 只读：父子关系箭头诊断 */
  function getParentLinkStats() {
    return {
      parentChildLinkCount: parentLinkOverlay.count,
      parentChildVisible: !!parentLinkOverlay.visible,
      parentChildSegments: parentLinkOverlay.segments,
    };
  }

  /* ============================== 3D 自由零件变换手柄（Blender 风格） ============================== */

  const freeGizmo = {
    group: null,
    proxies: [],
    center: new THREE.Vector3(),
    visible: false,
    partId: null,
    rootIds: [],
    drag: null,
    axes: 0,
    rings: 0,
    // 当前参考系下的三条世界轴向（world = 单位轴；local = 根零件自身轴）
    axisDirs: {
      x: new THREE.Vector3(1, 0, 0),
      y: new THREE.Vector3(0, 1, 0),
      z: new THREE.Vector3(0, 0, 1),
    },
  };
  const freeGuideLine = {
    mesh: null,
    material: null,
    visible: false,
    axis: null,
  };
  let freeAngleHudEl = null;
  function createPersistentTexture() {
    const tex = new THREE.Texture();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = true;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  let renderFailureRecovered = false;

  const textureDisplay = {
    enabled: false,
    bounds: null,
    urls: { a: null, b: null },
    // map 对象在场景生命周期内保持不变，只换 image；避免 renderer texture cache
    // 因 map 被替换/释放而拿到失效 key。
    maps: { a: createPersistentTexture(), b: createPersistentTexture() },
    ready: { a: false, b: false },
    previewFace: 'a',
    generation: 0,
    loaders: { a: 0, b: 0 },
  };


  const worldCenterGizmo = {
    group: null,
    ring: null,
    dot: null,
    proxies: [],
    center: new THREE.Vector3(),
    active: false,
    drag: null,
  };
  const _fgRay = new THREE.Ray();
  const _fgV1 = new THREE.Vector3();
  const _fgV2 = new THREE.Vector3();
  const _fgV3 = new THREE.Vector3();
  const _fgM1 = new THREE.Matrix4();
  const _fgRot = new THREE.Matrix4();
  const _fgQuat = new THREE.Quaternion();
  const _fgM2 = new THREE.Matrix4();
  const _fgM3 = new THREE.Matrix4();
  const _fgPlane = new THREE.Plane();

  function isFreePartRecord(part) {
    return !!part && !part.parentId; // 根零件均可使用 3D 变换手柄
  }

  /** 零件当前世界包围盒中心（几何属性 × rec.matrix） */
  function computeFreeGizmoCenter(rec) {
    const geoms = [rec.thickMesh, rec.sheetMesh];
    let best = null;
    for (const mesh of geoms) {
      const geom = mesh && mesh.geometry;
      const attr = geom && geom.attributes ? geom.attributes.position : null;
      if (!attr || attr.count === 0) continue;
      best = attr;
      if (mesh.visible) break;
    }
    const m = rec.matrix.elements;
    if (best) {
      const arr = best.array;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < best.count; i++) {
        const x = arr[i * 3];
        const y = arr[i * 3 + 1];
        const z = arr[i * 3 + 2];
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
      if (minX !== Infinity) {
        return new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      }
    }
    // 回退：rings 包围盒中心
    const rings = rec.ringsRef || [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      for (const raw of ring) {
        const p = pointXY(raw);
        if (!p) continue;
        const wx = m[0] * p[0] + m[4] * p[1] + m[12];
        const wy = m[1] * p[0] + m[5] * p[1] + m[13];
        const wz = m[2] * p[0] + m[6] * p[1] + m[14];
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
    if (minX !== Infinity) {
      return new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    }
    return new THREE.Vector3(0, 0, 0);
  }

  function makeFreeGizmoMaterial(color, opacity) {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  function createFreeGuideLine() {
    if (freeGuideLine.mesh) return;
    const material = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: FREE_GUIDE_OPACITY,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.LineSegments(new THREE.BufferGeometry(), material);
    mesh.name = 'free-guide-axis';
    mesh.renderOrder = FREE_GIZMO_RENDER_ORDER - 1;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    freeGuideLine.mesh = mesh;
    freeGuideLine.material = material;
  }

  function hideFreeGuideLine() {
    freeGuideLine.visible = false;
    freeGuideLine.axis = null;
    if (freeGuideLine.mesh) freeGuideLine.mesh.visible = false;
  }

  /** 平移拖动时显示贯穿视口的轴辅助虚线（世界轴、随相机/尺寸更新长度与 dash） */
  function updateFreeGuideLine() {
    if (!freeGuideLine.mesh) return;
    const dragState = freeGizmo.drag;
    const show = !!(
      currentView === '3d' &&
      freeGizmo.visible &&
      dragState &&
      dragState.kind === 'translate' &&
      size.w > 0 &&
      size.h > 0
    );
    if (!show) {
      hideFreeGuideLine();
      return;
    }
    const axis = dragState.axis;
    const color = FREE_GIZMO_AXIS_COLORS[axis];
    if (isNum(color)) freeGuideLine.material.color.setHex(color);
    const dir = dragState.axisDir;
    const center = freeGizmo.center;
    const scale = freeGizmo.group ? Math.max(1e-6, freeGizmo.group.scale.x) : 1;
    const wpp = Math.max(1e-6, scale / FREE_GIZMO_PX);
    const halfLen = Math.max(scale * 20, wpp * Math.hypot(size.w, size.h) * 1.6);
    const dash = Math.max(wpp * FREE_GUIDE_DASH_PX, 1e-6);
    const gap = Math.max(wpp * FREE_GUIDE_GAP_PX, 1e-6);
    const positions = [];
    for (let t = -halfLen; t < halfLen; t += dash + gap) {
      const t0 = Math.max(-halfLen, t);
      const t1 = Math.min(halfLen, t + dash);
      if (!(t1 > t0)) continue;
      positions.push(
        center.x + dir.x * t0,
        center.y + dir.y * t0,
        center.z + dir.z * t0,
        center.x + dir.x * t1,
        center.y + dir.y * t1,
        center.z + dir.z * t1,
      );
    }
    if (positions.length === 0) {
      hideFreeGuideLine();
      return;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.computeBoundingSphere();
    setGeometry(freeGuideLine.mesh, geom);
    freeGuideLine.mesh.visible = true;
    freeGuideLine.visible = true;
    freeGuideLine.axis = axis;
  }

  function disposeFreeGuideLine() {
    const mesh = freeGuideLine.mesh;
    if (mesh) {
      scene.remove(mesh);
      const geom = mesh.geometry;
      mesh.geometry = new THREE.BufferGeometry();
      if (geom && typeof geom.dispose === 'function') {
        try {
          geom.dispose();
        } catch {
          /* 忽略 */
        }
      }
    }
    if (freeGuideLine.material) {
      try {
        freeGuideLine.material.dispose();
      } catch {
        /* 忽略 */
      }
    }
    freeGuideLine.mesh = null;
    freeGuideLine.material = null;
    hideFreeGuideLine();
  }

  function createFreeGizmo() {
    if (freeGizmo.group) return;
    const group = new THREE.Group();
    group.name = 'free-gizmo';
    group.visible = false;
    group.matrixAutoUpdate = true;
    const shaftGeom = new THREE.CylinderGeometry(0.012, 0.012, 1.2, 10, 1, false);
    const coneGeom = new THREE.ConeGeometry(0.05, 0.18, 14);
    const ringGeom = new THREE.TorusGeometry(1, 0.012, 8, 64);
    const proxyShaftGeom = new THREE.CylinderGeometry(0.075, 0.075, 1.28, 8, 1, false);
    const proxyConeGeom = new THREE.ConeGeometry(0.11, 0.3, 12);
    const proxyRingGeom = new THREE.TorusGeometry(1, 0.07, 8, 64);
    const proxies = [];
    const axes = [
      { key: 'x', color: FREE_GIZMO_AXIS_COLORS.x, pos: new THREE.Vector3(0.6, 0, 0), rotZ: -Math.PI / 2, rotX: 0 },
      { key: 'y', color: FREE_GIZMO_AXIS_COLORS.y, pos: new THREE.Vector3(0, 0.6, 0), rotZ: 0, rotX: 0 },
      { key: 'z', color: FREE_GIZMO_AXIS_COLORS.z, pos: new THREE.Vector3(0, 0, 0.6), rotZ: 0, rotX: Math.PI / 2 },
    ];
    for (const axis of axes) {
      const mat = makeFreeGizmoMaterial(axis.color, 0.95);
      const shaft = new THREE.Mesh(shaftGeom, mat);
      shaft.position.copy(axis.pos);
      shaft.rotation.set(axis.rotX, 0, axis.rotZ);
      shaft.renderOrder = FREE_GIZMO_RENDER_ORDER;
      shaft.frustumCulled = false;
      shaft.userData = { freeGizmoKind: 'translate', freeGizmoAxis: axis.key };
      group.add(shaft);
      freeGizmo.axes += 1;
      const headPos = new THREE.Vector3(axis.pos.x, axis.pos.y, axis.pos.z);
      if (axis.key === 'x') headPos.set(1.36, 0, 0);
      else if (axis.key === 'y') headPos.set(0, 1.36, 0);
      else headPos.set(0, 0, 1.36);
      const cone = new THREE.Mesh(coneGeom, mat);
      cone.position.copy(headPos);
      cone.rotation.set(axis.rotX, 0, axis.rotZ);
      cone.renderOrder = FREE_GIZMO_RENDER_ORDER;
      cone.frustumCulled = false;
      cone.userData = { freeGizmoKind: 'translate', freeGizmoAxis: axis.key };
      group.add(cone);
      // 拾取代理（透明、加粗）
      const proxyMat = makeFreeGizmoMaterial(axis.color, 0);
      const proxy = new THREE.Mesh(proxyShaftGeom, proxyMat);
      proxy.position.set(axis.pos.x * 1.1, axis.pos.y * 1.1, axis.pos.z * 1.1);
      proxy.rotation.set(axis.rotX, 0, axis.rotZ);
      proxy.renderOrder = FREE_GIZMO_RENDER_ORDER - 1;
      proxy.frustumCulled = false;
      proxy.userData = { freeGizmoKind: 'translate', freeGizmoAxis: axis.key };
      group.add(proxy);
      proxies.push(proxy);
      const headProxy = new THREE.Mesh(proxyConeGeom, proxyMat);
      headProxy.position.copy(headPos);
      headProxy.rotation.set(axis.rotX, 0, axis.rotZ);
      headProxy.renderOrder = FREE_GIZMO_RENDER_ORDER - 1;
      headProxy.frustumCulled = false;
      headProxy.userData = { freeGizmoKind: 'translate', freeGizmoAxis: axis.key };
      group.add(headProxy);
      proxies.push(headProxy);

      const ringMat = makeFreeGizmoMaterial(axis.color, 0.9);
      const ring = new THREE.Mesh(ringGeom, ringMat);
      // Torus 默认在 XY 平面（法线 Z）：X 环绕 Y 轴转 90°，Y 环绕 X 轴转 90°，Z 环保持默认。
      if (axis.key === 'x') ring.rotation.set(0, Math.PI / 2, 0);
      else if (axis.key === 'y') ring.rotation.set(Math.PI / 2, 0, 0);
      ring.renderOrder = FREE_GIZMO_RENDER_ORDER;
      ring.frustumCulled = false;
      ring.userData = { freeGizmoKind: 'rotate', freeGizmoAxis: axis.key };
      group.add(ring);
      freeGizmo.rings += 1;
      const proxyRing = new THREE.Mesh(proxyRingGeom, proxyMat);
      if (axis.key === 'x') proxyRing.rotation.set(0, Math.PI / 2, 0);
      else if (axis.key === 'y') proxyRing.rotation.set(Math.PI / 2, 0, 0);
      proxyRing.renderOrder = FREE_GIZMO_RENDER_ORDER - 1;
      proxyRing.frustumCulled = false;
      proxyRing.userData = { freeGizmoKind: 'rotate', freeGizmoAxis: axis.key };
      group.add(proxyRing);
      proxies.push(proxyRing);
    }
    // 参考系中心标记：世界=圆形红框，局部=方形红框；始终面向摄像机。
    // 用网格（环/带孔方框）而不是 LineLoop：线宽在部分 WebGL 后端不可靠。
    const markerMat = new THREE.MeshBasicMaterial({
      color: FREE_MARKER_RED,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const worldMarker = new THREE.Mesh(
      new THREE.RingGeometry(FREE_MARKER_RADIUS * 0.78, FREE_MARKER_RADIUS, 40),
      markerMat,
    );
    worldMarker.renderOrder = FREE_GIZMO_RENDER_ORDER + 2;
    worldMarker.frustumCulled = false;
    worldMarker.userData = { freeGizmoMarker: 'world' };
    group.add(worldMarker);
    const outer = FREE_MARKER_RADIUS;
    const inner = FREE_MARKER_RADIUS * 0.78;
    const squareShape = new THREE.Shape();
    squareShape.moveTo(-outer, -outer);
    squareShape.lineTo(outer, -outer);
    squareShape.lineTo(outer, outer);
    squareShape.lineTo(-outer, outer);
    squareShape.closePath();
    const squareHole = new THREE.Path();
    squareHole.moveTo(-inner, -inner);
    squareHole.lineTo(-inner, inner);
    squareHole.lineTo(inner, inner);
    squareHole.lineTo(inner, -inner);
    squareHole.closePath();
    squareShape.holes.push(squareHole);
    const localMarker = new THREE.Mesh(new THREE.ShapeGeometry(squareShape), markerMat);
    localMarker.renderOrder = FREE_GIZMO_RENDER_ORDER + 2;
    localMarker.frustumCulled = false;
    localMarker.userData = { freeGizmoMarker: 'local' };
    group.add(localMarker);
    freeGizmo.markerWorld = worldMarker;
    freeGizmo.markerLocal = localMarker;


    scene.add(group);
    freeGizmo.group = group;
    freeGizmo.proxies = proxies;
  }

  /** 多选整组手柄：仅当所有选中对象都是各自装配组根零件时返回多个 rec。 */
  function freeGizmoTargets(state) {
    if (!state || currentView !== '3d' || !state.freeGizmoPartId) return null;
    const selected = selectedPartIdSet(state);
    if (selected.size === 0 || !selected.has(state.freeGizmoPartId)) return null;
    const out = [];
    for (const partId of selected) {
      const part = state.parts ? state.parts[partId] : null;
      if (!part || !isFreePartRecord(part)) return null; // 根+子/纯子 → 不显示手柄
      if (!isPartPickable(state, partId)) return null;
      const rec = partRecords.get(partId);
      if (!rec || !rec.group.visible) return null;
      out.push(rec);
    }
    return out.length > 0 ? out : null;
  }

  function computeFreeGizmoCenterForRecords(recs) {
    if (!recs || recs.length === 0) return new THREE.Vector3();
    const center = new THREE.Vector3();
    let count = 0;
    for (const rec of recs) {
      const c = computeFreeGizmoCenter(rec);
      if (!c) continue;
      center.add(c);
      count += 1;
    }
    if (count === 0) return new THREE.Vector3();
    center.multiplyScalar(1 / count);
    return center;
  }

  /**
   * 按当前参考系摆放手柄：
   *  - world：轴向 = 世界 X/Y/Z；
   *  - local：轴向 = 根零件自身坐标（取 freeGizmoPartId 对应根件的世界矩阵旋转部分）。
   * 多选时以手柄所属根零件为参考。
   */
  function ringSignedArea(ring) {
    let sum = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      sum += Number(a[0]) * Number(b[1]) - Number(b[0]) * Number(a[1]);
    }
    return sum / 2;
  }

  /**
   * 面参考系的三个世界轴：
   *  - A 面：零件自身 X/Y/Z；
   *  - B 面：Z 取反、Y 取反（绕 X 转 180°，保持右手系）；
   *  - 侧面（s:环序:边序）：X = 边方向，Z = 墙外侧法线，Y = Z×X。
   */
  function faceFrameOf(spec) {
    if (!spec || typeof spec.partId !== 'string') return null;
    const rec = partRecords.get(spec.partId);
    if (!rec || !rec.matrix) return null;
    _fgRot.extractRotation(rec.matrix);
    const x = new THREE.Vector3(1, 0, 0).applyMatrix4(_fgRot).normalize();
    const y = new THREE.Vector3(0, 1, 0).applyMatrix4(_fgRot).normalize();
    const z = new THREE.Vector3(0, 0, 1).applyMatrix4(_fgRot).normalize();
    const face = typeof spec.face === 'string' ? spec.face : 'a';
    if (face === 'b') return { x, y: y.clone().negate(), z: z.clone().negate() };
    if (!face.startsWith('s:')) return { x, y, z };
    const parts = face.split(':');
    const ringIndex = Number(parts[1]);
    const edgeIndex = Number(parts[2]);
    const rings = rec.ringsRef;
    const ring = Array.isArray(rings) ? rings[ringIndex] : null;
    if (!Array.isArray(ring) || ring.length < 2 || !Number.isFinite(edgeIndex)) return { x, y, z };
    const n = ring.length;
    const a = ring[((edgeIndex % n) + n) % n];
    const b = ring[(((edgeIndex + 1) % n) + n) % n];
    const dx = Number(b[0]) - Number(a[0]);
    const dy = Number(b[1]) - Number(a[1]);
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-9)) return { x, y, z };
    // 归一化约定：外环 CCW、孔环 CW，材料恒在左侧 → 右法线指向墙外侧
    const area = ringSignedArea(ring);
    const flip = ringIndex === 0 ? area < 0 : area > 0;
    const nx = (flip ? -dy : dy) / len;
    const ny = (flip ? dx : -dx) / len;
    const ex = new THREE.Vector3(dx / len, dy / len, 0).applyMatrix4(_fgRot).normalize();
    const ez = new THREE.Vector3(nx, ny, 0).applyMatrix4(_fgRot).normalize();
    const ey = new THREE.Vector3().crossVectors(ez, ex).normalize();
    return { x: ex, y: ey, z: ez };
  }

  function applyFreeGizmoSpace() {
    const localRef = !!gizmoReferenceFace;
    if (freeGizmo.markerWorld) freeGizmo.markerWorld.visible = !localRef;
    if (freeGizmo.markerLocal) freeGizmo.markerLocal.visible = localRef;
    const frame = gizmoReferenceFace ? faceFrameOf(gizmoReferenceFace) : null;
    if (!frame) {
      freeGizmo.axisDirs.x.copy(FREE_GIZMO_AXIS_VECTORS.x);
      freeGizmo.axisDirs.y.copy(FREE_GIZMO_AXIS_VECTORS.y);
      freeGizmo.axisDirs.z.copy(FREE_GIZMO_AXIS_VECTORS.z);
      freeGizmo.group.quaternion.identity();
      return;
    }
    _fgRot.makeBasis(frame.x, frame.y, frame.z);
    freeGizmo.group.quaternion.setFromRotationMatrix(_fgRot);
    freeGizmo.axisDirs.x.copy(frame.x);
    freeGizmo.axisDirs.y.copy(frame.y);
    freeGizmo.axisDirs.z.copy(frame.z);
  }

  function updateFreeGizmo() {
    if (!freeGizmo.group) return;
    if (captureClean) {
      freeGizmo.group.visible = false;
      if (freeGuideLine) {
        freeGuideLine.visible = false;
        if (freeGuideLine.mesh) freeGuideLine.mesh.visible = false;
      }
      return;
    }
    if (!freeGizmo.drag || freeGizmo.drag.kind !== 'rotate') hideFreeAngleHud();
    if (alignMode || worldCenterGizmo.active) {
      if (freeGizmo.drag) {
        freeGizmo.drag = null;
        if (drag && drag.mode === 'free') drag = null;
      }
      freeGizmo.visible = false;
      freeGizmo.partId = null;
      freeGizmo.group.visible = false;
      updateFreeGuideLine();
      return;
    }
    const recs = freeGizmoTargets(currentState);
    if (!recs || recs.length === 0) {
      if (freeGizmo.drag) {
        freeGizmo.drag = null;
        if (drag && drag.mode === 'free') drag = null;
      }
      freeGizmo.visible = false;
      freeGizmo.partId = null;
      freeGizmo.group.visible = false;
      updateFreeGuideLine();
      return;
    }
    freeGizmo.visible = true;
    freeGizmo.partId = currentState.freeGizmoPartId;
    freeGizmo.rootIds = recs.map((rec) => rec.id);
    freeGizmo.group.visible = true;
    const center =
      freeGizmo.drag && freeGizmo.drag.kind !== 'translate'
        ? freeGizmo.drag.center
        : computeFreeGizmoCenterForRecords(recs);
    freeGizmo.center.copy(center);
    freeGizmo.group.position.copy(center);
    // 屏幕尺寸近似恒定
    const camera = activeCamera();
    let wpp = 0.1;
    if (camera && camera.isPerspectiveCamera) {
      _fgV1.copy(center).applyMatrix4(camera.matrixWorldInverse);
      const viewZ = _fgV1.z;
      const tanHalfFov = Math.tan(((camera.fov * Math.PI) / 180) / 2);
      if (Math.abs(viewZ) > 1e-6) wpp = (2 * Math.abs(viewZ) * tanHalfFov) / Math.max(1, size.h);
    } else if (camera && camera.isOrthographicCamera) {
      wpp = (camera.top - camera.bottom) / Math.max(1, size.h);
    }
    const scale = Math.max(1e-4, wpp * FREE_GIZMO_PX);
    freeGizmo.group.scale.setScalar(scale);
    applyFreeGizmoSpace(recs);
    // 中心标记始终面向摄像机：本地朝向 = 手柄旋转的逆 × 摄像机朝向
    if (camera) {
      _fgQuat.copy(freeGizmo.group.quaternion).invert().multiply(camera.quaternion);
      if (freeGizmo.markerWorld) freeGizmo.markerWorld.quaternion.copy(_fgQuat);
      if (freeGizmo.markerLocal) freeGizmo.markerLocal.quaternion.copy(_fgQuat);
    }
    freeGizmo.group.updateMatrixWorld(true);
    updateFreeGuideLine();
  }

  function disposeFreeGizmo() {
    if (freeAngleHudEl && freeAngleHudEl.parentNode) freeAngleHudEl.parentNode.removeChild(freeAngleHudEl);
    freeAngleHudEl = null;
    const group = freeGizmo.group;
    if (!group) return;
    scene.remove(group);
    disposeObjectTree(group);
    freeGizmo.group = null;
    freeGizmo.proxies = [];
    freeGizmo.visible = false;
    freeGizmo.partId = null;
    freeGizmo.rootIds = [];
    freeGizmo.drag = null;
    freeGizmo.axes = 0;
    freeGizmo.rings = 0;
    freeGizmo.markerWorld = null;
    freeGizmo.markerLocal = null;
  }

  function hitFreeGizmo(ev) {
    if (!freeGizmo.visible || !freeGizmo.group || freeGizmo.proxies.length === 0) return null;
    if (!updateRaycasterFromEvent(ev)) return null;
    const hits = raycaster.intersectObjects(freeGizmo.proxies, false);
    if (hits.length === 0) return null;
    const obj = hits[0].object;
    const data = obj.userData || {};
    if (!data.freeGizmoKind || !data.freeGizmoAxis) return null;
    return { kind: data.freeGizmoKind, axis: data.freeGizmoAxis, distance: hits[0].distance };
  }

  /** 射线到世界轴线的最近参数 s（axis: origin + s*dir） */
  function closestAxisParam(ray, origin, dir) {
    _fgV1.copy(ray.origin).sub(origin); // w0
    const d1 = ray.direction;
    const a = 1;
    const b = d1.dot(dir);
    const c = 1;
    const d = d1.dot(_fgV1);
    const e = dir.dot(_fgV1);
    const denom = a * c - b * b;
    if (Math.abs(denom) < 1e-8) return null;
    return (a * e - b * d) / denom;
  }

  function freeMatrixStartOf(part) {
    const raw = part && part.freeMatrix;
    if (Array.isArray(raw) && raw.length === 16 && raw.every((v) => isNum(v))) {
      return new THREE.Matrix4().fromArray(raw);
    }
    return new THREE.Matrix4();
  }

  function startFreeDrag(ev, hit) {
    const state = currentState;
    const recs = freeGizmoTargets(state);
    if (!recs || recs.length === 0) return;
    if (!updateRaycasterFromEvent(ev)) return;
    const axis = hit.axis;
    const axisDir = (freeGizmo.axisDirs[axis] || FREE_GIZMO_AXIS_VECTORS[axis]).clone();
    const center = freeGizmo.center.clone();
    const rootIds = recs.map((rec) => rec.id);
    const dragState = {
      kind: hit.kind,
      axis,
      axisDir,
      center,
      rootIds,
      recs,
      startFreeMatrices: rootIds.map((id) => freeMatrixStartOf(state.parts[id])),
      startWorldMatrices: recs.map((rec) => rec.matrix.clone()),
      startParam: 0,
      lastAngle: 0,
      accumAngle: 0,
      u: new THREE.Vector3(),
      v: new THREE.Vector3(),
    };
    if (hit.kind === 'translate') {
      const s = closestAxisParam(raycaster.ray, center, axisDir);
      if (s === null) return;
      dragState.startParam = s;
    } else {
      // 垂直于旋转轴的平面基底
      const helper = Math.abs(axisDir.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      dragState.u.copy(axisDir).cross(helper).normalize();
      dragState.v.copy(axisDir).cross(dragState.u).normalize();
      _fgPlane.setFromNormalAndCoplanarPoint(axisDir, center);
      const hitPoint = raycaster.ray.intersectPlane(_fgPlane, _fgV2);
      if (!hitPoint) return;
      _fgV2.sub(center);
      dragState.lastAngle = Math.atan2(_fgV2.dot(dragState.v), _fgV2.dot(dragState.u));
      dragState.startAngle = dragState.lastAngle;
    }
    freeGizmo.drag = dragState;
    drag = { mode: 'free', pointerId: ev.pointerId, lastX: ev.clientX, lastY: ev.clientY, startX: ev.clientX, startY: ev.clientY, moved: 0, accum: 0 };
    capturePointer(ev.pointerId);
    updateFreeGuideLine();
  }

  function ensureFreeAngleHud() {
    if (freeAngleHudEl || typeof document === 'undefined') return freeAngleHudEl;
    const el = document.createElement('div');
    el.className = 'pfd-free-angle-hud';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:absolute;left:0;top:0;transform:translate(-50%,-100%);' +
      'display:none;pointer-events:none;z-index:6;padding:4px 9px;' +
      'border:1px solid rgb(27 37 75 / 28%);border-radius:5px;' +
      'background:#FFFDF8;color:#1B254B;font-size:12px;font-weight:800;' +
      'font-variant-numeric:tabular-nums;white-space:nowrap;' +
      'box-shadow:0 2px 0 rgb(27 37 75 / 10%);';
    container.appendChild(el);
    freeAngleHudEl = el;
    return el;
  }

  function hideFreeAngleHud() {
    if (freeAngleHudEl) freeAngleHudEl.style.display = 'none';
  }

  function updateFreeAngleHud() {
    const dragState = freeGizmo.drag;
    if (!dragState || dragState.kind !== 'rotate' || !freeGizmo.visible) {
      hideFreeAngleHud();
      return;
    }
    const el = ensureFreeAngleHud();
    if (!el) return;
    const camera = activeCamera();
    if (!camera) return;
    _fgV1.copy(dragState.center).project(camera);
    const x = (_fgV1.x * 0.5 + 0.5) * size.w;
    const y = (-_fgV1.y * 0.5 + 0.5) * size.h;
    const deg = ((dragState.appliedAngle || 0) * 180) / Math.PI;
    const rounded = Math.abs(deg - Math.round(deg)) < 0.05 ? Math.round(deg) : Math.round(deg * 10) / 10;
    el.textContent = `${rounded}°`;
    el.classList.toggle('pfd-free-angle-hud--snapped', (dragState.stepDeg || 0) > 0);
    el.style.left = Math.min(size.w - 46, Math.max(46, x)) + 'px';
    el.style.top = Math.min(size.h - 22, Math.max(42, y - 46)) + 'px';
    el.style.display = 'block';
  }

  function emitFreeTransforms(entries, recs) {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const rec = recs[i];
      if (!rec) continue;
      rec.matrix.copy(entry.world);
      rec.group.matrix.copy(entry.world);
      rec.group.matrixWorldNeedsUpdate = true;
      rec.group.updateMatrixWorld(true);
    }
    // 矩阵变化需要重建 ribbon/outline/相交线；不要提前写 matrixSig，
    // 否则随后 App sync 时 updatePartMatrix 会认为矩阵没变而跳过重建。
    ribbonGeomDirty = true;
    requestRender();
    if (typeof onFreeTransforms === 'function') {
      try {
        onFreeTransforms(entries.map((entry) => ({ partId: entry.partId, matrix: entry.matrix })));
      } catch (err) {
        warnOnce('onFreeTransforms', 'onFreeTransforms 回调异常：' + (err && err.message ? err.message : String(err)));
      }
      return;
    }
    if (typeof onFreeTransform !== 'function') return;
    for (const entry of entries) {
      try {
        onFreeTransform(entry.partId, entry.matrix);
      } catch (err) {
        warnOnce('onFreeTransform', 'onFreeTransform 回调异常：' + (err && err.message ? err.message : String(err)));
      }
    }
  }

  function updateFreeDrag(ev) {
    const dragState = freeGizmo.drag;
    if (!dragState || !currentState) return;
    if (!updateRaycasterFromEvent(ev)) return;
    const recs = dragState.recs || [];
    if (recs.length === 0) return;
    let pre;
    let preFree = null;
    if (dragState.kind === 'translate') {
      const s = closestAxisParam(raycaster.ray, dragState.center, dragState.axisDir);
      if (s === null) return;
      const delta = dragState.axisDir.clone().multiplyScalar(s - dragState.startParam);
      pre = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z);
    } else {
      // 旋转：绕临时组合中心的世界轴
      _fgPlane.setFromNormalAndCoplanarPoint(dragState.axisDir, dragState.center);
      const hitPoint = raycaster.ray.intersectPlane(_fgPlane, _fgV2);
      if (!hitPoint) return;
      _fgV2.sub(dragState.center);
      const angle = Math.atan2(_fgV2.dot(dragState.v), _fgV2.dot(dragState.u));
      let diff = angle - dragState.lastAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      dragState.lastAngle = angle;
      dragState.accumAngle += diff;
      const selectedStep = Number(currentState.rotationSnapStep) || 0;
      const activeStep = ev.altKey ? 0 : ev.shiftKey ? 90 : selectedStep;
      const stepRad = (activeStep * Math.PI) / 180;
      const appliedAngle = stepRad > 0
        ? Math.round(dragState.accumAngle / stepRad) * stepRad
        : dragState.accumAngle;
      dragState.appliedAngle = appliedAngle;
      dragState.stepDeg = activeStep;
      _fgM1.makeRotationAxis(dragState.axisDir, appliedAngle);
      _fgM2.makeTranslation(-dragState.center.x, -dragState.center.y, -dragState.center.z);
      _fgM3.makeTranslation(dragState.center.x, dragState.center.y, dragState.center.z);
      pre = new THREE.Matrix4().multiplyMatrices(_fgM3, _fgM1).multiply(_fgM2);
      // 手柄中心在“世界矩阵”里（已叠加 worldOffset），而 freeMatrix 存储的是叠加前的自由矩阵。
      // 旋转 freeMatrix 必须把 pre 共轭到同一坐标系，否则非零 worldOffset 会让根节点绕错点转动。
      const offset = normalizeWorldOffset(currentState && currentState.worldOffset);
      if (offset[0] || offset[1] || offset[2]) {
        preFree = new THREE.Matrix4()
          .makeTranslation(-offset[0], -offset[1], -offset[2])
          .multiply(pre)
          .multiply(new THREE.Matrix4().makeTranslation(offset[0], offset[1], offset[2]));
      }
    }
    const entries = [];
    for (let i = 0; i < recs.length; i += 1) {
      const rec = recs[i];
      const partId = dragState.rootIds[i];
      const newFree = new THREE.Matrix4().multiplyMatrices(preFree || pre, dragState.startFreeMatrices[i]);
      const newWorld = new THREE.Matrix4().multiplyMatrices(pre, dragState.startWorldMatrices[i]);
      entries.push({ partId, matrix: newFree.toArray(), world: newWorld });
    }
    emitFreeTransforms(entries, recs);
    if (dragState.kind === 'translate') {
      const center = computeFreeGizmoCenterForRecords(recs);
      if (center) {
        freeGizmo.center.copy(center);
        freeGizmo.group.position.copy(center);
        freeGizmo.group.updateMatrixWorld(true);
        updateFreeGuideLine();
      }
    } else {
      updateFreeAngleHud();
    }
  }

  function endFreeDrag() {
    freeGizmo.drag = null;
    hideFreeAngleHud();
    updateFreeGizmo();
  }

  /* ============================== 重设世界中心（3D orbit pivot） ============================== */

  const _wcV = new THREE.Vector3();

  function createWorldCenterGizmo() {
    if (worldCenterGizmo.group) return;
    const group = new THREE.Group();
    group.name = 'world-center-gizmo';
    group.visible = false;
    scene.add(group);
    const makeMat = (color, opacity = 1) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    const red = makeMat(WORLD_CENTER_RED, 0.92);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.43, 0.48, 48), red);
    ring.renderOrder = 262;
    ring.frustumCulled = false;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 8), red);
    dot.renderOrder = 263;
    dot.frustumCulled = false;
    group.add(ring, dot);
    const axes = [
      { key: 'x', dir: new THREE.Vector3(1, 0, 0), color: 0xd94a3d },
      { key: 'y', dir: new THREE.Vector3(0, 1, 0), color: 0x4f9a63 },
      { key: 'z', dir: new THREE.Vector3(0, 0, 1), color: 0x3f6fb5 },
    ];
    for (const axis of axes) {
      const axisGroup = new THREE.Group();
      axisGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.dir);
      const mat = makeMat(axis.color, 0.95);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.78, 8), mat);
      shaft.position.y = 0.39;
      shaft.renderOrder = 260;
      shaft.frustumCulled = false;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.18, 12), mat);
      cone.position.y = 0.87;
      cone.renderOrder = 260;
      cone.frustumCulled = false;
      const proxy = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.0, 8), makeMat(axis.color, 0));
      proxy.position.y = 0.5;
      proxy.renderOrder = 259;
      proxy.frustumCulled = false;
      proxy.userData = { kind: 'world-center-axis', axis: axis.key };
      axisGroup.add(shaft, cone, proxy);
      group.add(axisGroup);
      worldCenterGizmo.proxies.push(proxy);
    }
    worldCenterGizmo.group = group;
    worldCenterGizmo.ring = ring;
    worldCenterGizmo.dot = dot;
  }

  function updateWorldCenterGizmo() {
    const group = worldCenterGizmo.group;
    if (!group) return;
    if (captureClean) {
      group.visible = false;
      return;
    }
    group.visible = worldCenterGizmo.active;
    if (!worldCenterGizmo.active) return;
    const center = worldCenterGizmo.center;
    group.position.copy(center);
    const camera = activeCamera();
    if (!camera) return;
    let wpp = 1;
    if (camera.isPerspectiveCamera) {
      _wcV.copy(center).applyMatrix4(camera.matrixWorldInverse);
      if (_wcV.z < -1e-6) {
        const tanHalfFov = Math.tan(((camera.fov * Math.PI) / 180) / 2);
        wpp = (2 * Math.abs(_wcV.z) * tanHalfFov) / Math.max(1, size.h);
      }
    } else if (camera.isOrthographicCamera) {
      wpp = (camera.top - camera.bottom) / Math.max(1, size.h);
    }
    const scale = Math.max(1e-4, wpp * WORLD_CENTER_PX);
    group.scale.setScalar(scale);
    if (worldCenterGizmo.ring) worldCenterGizmo.ring.quaternion.copy(camera.quaternion);
    group.updateMatrixWorld(true);
  }

  function setWorldCenterMode(active) {
    const next = active === true;
    if (next) {
      if (currentView !== '3d' || alignMode) return false;
      createWorldCenterGizmo();
      worldCenterGizmo.active = true;
      // 原点工具始终从世界地板中心出现；模型偏移后仍然如此。
      worldCenterGizmo.center.set(0, 0, 0);
      worldCenterGizmo.drag = null;
      hideHingeDial();
      updateFreeGizmo();
      updateWorldCenterGizmo();
      canvas.style.cursor = 'default';
      requestRender();
      return true;
    }
    if (!worldCenterGizmo.active) return false;
    worldCenterGizmo.active = false;
    worldCenterGizmo.drag = null;
    if (worldCenterGizmo.group) worldCenterGizmo.group.visible = false;
    canvas.style.cursor = '';
    updateFreeGizmo();
    requestRender();
    return true;
  }

  function hitWorldCenterAxis(ev) {
    if (!worldCenterGizmo.active || !worldCenterGizmo.group) return null;
    if (!updateRaycasterFromEvent(ev)) return null;
    const hits = raycaster.intersectObjects(worldCenterGizmo.proxies, false);
    for (const hit of hits) {
      const data = hit.object && hit.object.userData;
      if (data && data.kind === 'world-center-axis' && data.axis) return data.axis;
    }
    return null;
  }

  function updateWorldCenterHover(ev) {
    if (!worldCenterGizmo.active) return;
    const axis = hitWorldCenterAxis(ev);
    canvas.style.cursor = axis ? 'grab' : 'default';
  }

  function startWorldCenterAxisDrag(ev, axisKey) {
    if (!worldCenterGizmo.active) return false;
    if (!updateRaycasterFromEvent(ev)) return false;
    const axisDir = axisKey === 'x'
      ? new THREE.Vector3(1, 0, 0)
      : axisKey === 'y'
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(0, 0, 1);
    const origin = worldCenterGizmo.center.clone();
    const s = closestAxisParam(raycaster.ray, origin, axisDir);
    if (s === null) return false;
    startDrag(ev, 'worldCenter');
    worldCenterGizmo.drag = {
      axis: axisKey,
      axisDir,
      startCenter: origin,
      startParam: s,
    };
    canvas.style.cursor = 'grabbing';
    return true;
  }

  function updateWorldCenterDrag(ev) {
    const state = worldCenterGizmo.drag;
    if (!state || !updateRaycasterFromEvent(ev)) return;
    const s = closestAxisParam(raycaster.ray, state.startCenter, state.axisDir);
    if (s === null) return;
    const delta = s - state.startParam;
    worldCenterGizmo.center.copy(state.startCenter).addScaledVector(state.axisDir, delta);
    updateWorldCenterGizmo();
    requestRender();
  }

  /** 关闭原点模式并应用最后一次拖动的位置。 */
  function commitWorldCenterMode() {
    if (!worldCenterGizmo.active) return false;
    const point = worldCenterGizmo.center.clone();
    worldCenterGizmo.active = false;
    worldCenterGizmo.drag = null;
    if (worldCenterGizmo.group) worldCenterGizmo.group.visible = false;
    canvas.style.cursor = '';
    updateFreeGizmo();
    requestRender();
    if (typeof onWorldCenterCommit === 'function') {
      try {
        onWorldCenterCommit(point.toArray());
      } catch (err) {
        warnOnce('onWorldCenterCommit', 'onWorldCenterCommit 回调异常：' + (err && err.message ? err.message : String(err)));
      }
    }
    return true;
  }

  function disposeWorldCenterGizmo() {
    const group = worldCenterGizmo.group;
    if (!group) return;
    scene.remove(group);
    disposeObjectTree(group);
    worldCenterGizmo.group = null;
    worldCenterGizmo.ring = null;
    worldCenterGizmo.dot = null;
    worldCenterGizmo.proxies = [];
    worldCenterGizmo.active = false;
    worldCenterGizmo.drag = null;
  }

  /* ============================== 几何构建 ============================== */

  const _tmpColor = new THREE.Color();

  /** core 给的 colors 是 sRGB 语义的 0..1，需转为线性工作空间 */
  function toWorkingColors(src, fallbackRgb) {
    const out = new Float32Array(src.length);
    for (let i = 0; i + 2 < src.length; i += 3) {
      _tmpColor.setRGB(src[i], src[i + 1], src[i + 2], THREE.SRGBColorSpace);
      out[i] = _tmpColor.r;
      out[i + 1] = _tmpColor.g;
      out[i + 2] = _tmpColor.b;
    }
    // 长度不是 3 的倍数时（坏数据）补默认色，避免 vertexColors 采样错位
    if (src.length % 3 !== 0) {
      for (let i = (src.length - (src.length % 3)); i < src.length; i++) out[i] = fallbackRgb || 0;
    }
    return out;
  }

  function safeBuild(key, fn) {
    try {
      return fn();
    } catch (err) {
      warnOnce('build:' + key, '几何构建失败：' + (err && err.message ? err.message : String(err)));
      return null;
    }
  }

  function geometryFromSheet(rings, palette) {
    const data = buildSheetGeometry(rings, palette);
    if (!data || !Array.isArray(data.positions) || data.positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
    // 颜色属性必须存在（MeshBasicMaterial vertexColors:true）
    let colors = Array.isArray(data.colors) && data.colors.length === data.positions.length ? data.colors : null;
    if (!colors) {
      colors = new Array(data.positions.length).fill(0);
      // 缺色时回退为 A 面黄的线性值，保证能看清
      for (let i = 0; i < colors.length; i += 3) {
        colors[i] = 1;
        colors[i + 1] = 0.867;
        colors[i + 2] = 0;
      }
    }
    geom.setAttribute('color', new THREE.Float32BufferAttribute(toWorkingColors(colors, 0), 3));
    if (data.indices && data.indices.length) geom.setIndex(data.indices);
    geom.computeBoundingSphere();
    return geom;
  }

  /** core 几何 data → 可裁剪的三角形 soup（positions/indices/colors，颜色为 sRGB 0..1） */
  function buildTriangleSoup(data) {
    if (!data || !Array.isArray(data.positions) || data.positions.length === 0) return null;
    let colors =
      Array.isArray(data.colors) && data.colors.length === data.positions.length
        ? data.colors
        : null;
    if (!colors) colors = new Array(data.positions.length).fill(0.2);
    return {
      positions: Array.prototype.slice.call(data.positions),
      indices: Array.isArray(data.indices) ? Array.prototype.slice.call(data.indices) : [],
      colors: Array.prototype.slice.call(colors),
    };
  }

  /** 三角形 soup → THREE.BufferGeometry（顶点色转线性工作空间） */
  function geometryFromTriangleSoup(soup) {
    if (!soup || !Array.isArray(soup.positions) || soup.positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(soup.positions, 3));
    const colors =
      Array.isArray(soup.colors) && soup.colors.length === soup.positions.length
        ? soup.colors
        : new Array(soup.positions.length).fill(0.2);
    geom.setAttribute('color', new THREE.Float32BufferAttribute(toWorkingColors(colors, 0.2), 3));
    if (Array.isArray(soup.indices) && soup.indices.length) geom.setIndex(soup.indices);
    geom.computeBoundingSphere();
    return geom;
  }

  /** 诊断：统计几何三角形数并检查“每条边恰好被两个三角形共享”（闭合） */
  function analyzeTriangleGeometry(geom) {
    const empty = { triangles: 0, edges: 0, boundaryEdges: 0, closed: false };
    const attr = geom && geom.attributes ? geom.attributes.position : null;
    if (!attr || attr.count < 3) return empty;
    const index = geom.index;
    const arr = attr.array;
    const count = index ? index.count : attr.count;
    const vKey = (i) => {
      const base = i * 3;
      return (
        Math.round(arr[base] * 1e6) +
        ',' +
        Math.round(arr[base + 1] * 1e6) +
        ',' +
        Math.round(arr[base + 2] * 1e6)
      );
    };
    const edgeCount = new Map();
    const triangles = Math.floor(count / 3);
    for (let t = 0; t < triangles; t++) {
      const ia = index ? index.getX(t * 3) : t * 3;
      const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      const ks = [vKey(ia), vKey(ib), vKey(ic)];
      for (let e = 0; e < 3; e++) {
        const a = ks[e];
        const b = ks[(e + 1) % 3];
        if (a === b) continue;
        const key = a < b ? a + '|' + b : b + '|' + a;
        edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
      }
    }
    // 边界边 = 只被 1 个三角形使用（真正的孔洞/开缝）；>2 属于并集重叠产生的非流形重复面
    let boundaryEdges = 0;
    let nonManifoldEdges = 0;
    for (const n of edgeCount.values()) {
      if (n === 1) boundaryEdges += 1;
      else if (n > 2) nonManifoldEdges += 1;
    }
    return {
      triangles,
      edges: edgeCount.size,
      boundaryEdges,
      nonManifoldEdges,
      closed: edgeCount.size > 0 && boundaryEdges === 0,
    };
  }

  /** 诊断：三角形 soup 的有符号体积（外向绕序为正） */
  function triangleGeometrySignedVolume(geom) {
    const attr = geom && geom.attributes ? geom.attributes.position : null;
    if (!attr || !geom.index) return 0;
    const arr = attr.array;
    const index = geom.index;
    let sum = 0;
    for (let t = 0; t < index.count; t += 3) {
      const ia = index.getX(t) * 3;
      const ib = index.getX(t + 1) * 3;
      const ic = index.getX(t + 2) * 3;
      const ax = arr[ia];
      const ay = arr[ia + 1];
      const az = arr[ia + 2];
      const bx = arr[ib];
      const by = arr[ib + 1];
      const bz = arr[ib + 2];
      const cx = arr[ic];
      const cy = arr[ic + 1];
      const cz = arr[ic + 2];
      sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    return sum / 6;
  }

  function buildThicknessSoup(rings, thickness, palette, options = {}) {
    const data = safeBuild('thick', () => buildThicknessGeometry(rings, thickness, palette, options));
    return buildTriangleSoup(data);
  }

  function setGeometry(obj, geom) {
    if (!obj) return;
    const next = geom || new THREE.BufferGeometry();
    const old = obj.geometry;
    obj.geometry = next;
    if (old && old !== next && typeof old.dispose === 'function') {
      try {
        old.dispose();
      } catch {
        /* 忽略 */
      }
    }
  }

  /** 几何是否真的可绘制（避免空 BufferGeometry 进入渲染列表） */
  function hasPosition(obj) {
    const geom = obj && obj.geometry;
    const attr = geom && geom.attributes ? geom.attributes.position : null;
    return !!(attr && attr.count > 0);
  }

  /* ============================== 屏幕空间 ribbon（真实像素宽度） ============================== */

  const _rbWorld = new THREE.Vector3();
  const _viewLocal = new THREE.Vector3();
  const _viewInv = new THREE.Matrix4();
  const _rbView = new THREE.Vector3();
  const _rbNdc = new THREE.Vector3();
  const _rbInv = new THREE.Matrix4();

  function edgeWidthOf(state) {
    const raw = Number(state && state.edgeWidth);
    return isNum(raw) ? clamp(Math.round(raw), EDGE_WIDTH_MIN, EDGE_WIDTH_MAX) : EDGE_WIDTH_DEFAULT;
  }

  function edgeSmoothAngleOf(state) {
    const raw = Number(state && state.edgeSmoothAngle);
    return Number.isFinite(raw)
      ? Math.max(0, Math.min(45, Math.round(raw)))
      : DEFAULT_EDGE_SMOOTH_ANGLE;
  }

  function edgeOccludedOpacityOf(state) {
    const raw = Number(state && state.edgeOccludedOpacity);
    return isNum(raw) ? clamp(raw, 0, 1) : 0;
  }

  /** 边线沿零件局部 +Z 抬升一点，可见 pass（depthTest=true）才能压过自身 sheet */
  function ribbonZOffset(thickness) {
    const scale =
      currentView === '3d'
        ? Math.max(cam3.radius * 2, 1e-4)
        : Math.max(cam2.halfH * 2, 1e-4);
    const offset = Math.min(
      Math.max(1e-4, scale * 0.0005),
      Math.max(1e-4, contentSize * 0.002),
    );
    return offset;
  }

  /** rings → 局部坐标线段列表（含孔洞；自动补闭合段） */
  function ringSegmentsLocal(rings) {
    const out = [];
    if (!Array.isArray(rings)) return out;
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 2) continue;
      let prev = pointXY(ring[0]);
      for (let i = 1; i < ring.length; i++) {
        const cur = pointXY(ring[i]);
        if (prev && cur) out.push([prev, cur]);
        prev = cur;
      }
      const first = pointXY(ring[0]);
      if (prev && first && (prev[0] !== first[0] || prev[1] !== first[1])) {
        out.push([prev, first]);
      }
    }
    return out;
  }

  /** 挤出实体边线用的微小 epsilon：足够超过深度精度，又不至于视觉上明显偏移 */
  function edgeEpsilon(thickness) {
    const t = Math.max(0, Number(thickness) || 0);
    const base = Math.max(1e-4, contentSize * 0.0005);
    return Math.max(1e-5, Math.min(base, Math.max(t * 0.25, 1e-4)));
  }

  /**
   * 边线线段（局部坐标，端点可带独立 z）：
   *  - thickness <= 0：平面环线（z 交给 ribbon 的 zOff 抬升）；
   *  - thickness > 0：挤出实体轮廓 = 背面环(z=-t-eps) + 正面环(z=+eps)
   *    + 每个环顶点一条竖向棱边(z=-t→0，沿环外法线方向偏移 eps 避免与侧壁共面)。
   * 因此段数 = 2×环段数 + 环顶点数。
   * 传入 `cut`（buildHingeCutRings 结果）时，A/B 环可能被切口插入了断点，
   * 顶/底环线按实际环走，并补出切口两端的竖向棱边与斜面折痕。
   */
  function edgeSegmentsLocal(rings, thickness, flatZ, eps, omitSegments = [], cut = null, smoothAngleDeg = 0, viewXY = null) {
    const omitted = (a, b) => {
      for (const seg of Array.isArray(omitSegments) ? omitSegments : []) {
        if (!Array.isArray(seg) || !Array.isArray(seg[0]) || !Array.isArray(seg[1])) continue;
        const [s0, s1] = seg;
        if ((Math.hypot(a[0] - s0[0], a[1] - s0[1]) < 1e-7 && Math.hypot(b[0] - s1[0], b[1] - s1[1]) < 1e-7) ||
            (Math.hypot(a[0] - s1[0], a[1] - s1[1]) < 1e-7 && Math.hypot(b[0] - s0[0], b[1] - s0[1]) < 1e-7)) return true;
      }
      return false;
    };
    const t = Math.max(0, Number(thickness) || 0);
    if (!(t > 0)) return ringSegmentsLocal(rings);
    const out = [];
    if (!Array.isArray(rings)) return out;
    const epsValue = Math.max(1e-6, Number(eps) || 1e-4);
    const cutA = cut && Array.isArray(cut.aRings) ? cut.aRings : null;
    const cutB = cut && Array.isArray(cut.bRings) ? cut.bRings : null;
    const prepared = cut && Array.isArray(cut.prepared) ? cut.prepared : null;
    const mapA = cut && Array.isArray(cut.indexMapA) ? cut.indexMapA : null;
    const mapB = cut && Array.isArray(cut.indexMapB) ? cut.indexMapB : null;
    const cutsByRing = new Map();
    if (cut && Array.isArray(cut.cuts)) {
      for (const c of cut.cuts) {
        const list = cutsByRing.get(c.ring) || [];
        list.push(c);
        cutsByRing.set(c.ring, list);
      }
    }
    /** 顶点两侧的墙面是否朝向相机一正一反（= 轮廓剪影）。 */
    const isSilhouetteVertex = (normalPrev, normalNext, point, view) => {
      const vx = view[0] - point[0];
      const vy = view[1] - point[1];
      if (!(Math.hypot(vx, vy) > 1e-9)) return false;
      const a = normalPrev[0] * vx + normalPrev[1] * vy;
      const b = normalNext[0] * vx + normalNext[1] * vy;
      return (a >= 0) !== (b >= 0);
    };
    /** 环上 from→to（含端点）的折线；from 与 to 相同则只取一个点。 */
    const ringPath = (list, from, to) => {
      const path = [list[from]];
      let idx = from;
      for (let guard = 0; guard < list.length && idx !== to; guard += 1) {
        idx = (idx + 1) % list.length;
        path.push(list[idx]);
      }
      return path;
    };
    for (let ri = 0; ri < rings.length; ri++) {
      const baseRing = prepared && Array.isArray(prepared[ri]) ? prepared[ri] : rings[ri];
      if (!Array.isArray(baseRing) || baseRing.length < 2) continue;
      const pts = [];
      for (const raw of baseRing) {
        const p = pointXY(raw);
        if (p) pts.push(p);
      }
      if (pts.length > 2) {
        const a = pts[0];
        const b = pts[pts.length - 1];
        if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) pts.pop();
      }
      const n = pts.length;
      if (n < 2) continue;
      const hasCut = Array.isArray(cutA) && Array.isArray(cutA[ri]) && Array.isArray(cutB) && Array.isArray(cutB[ri]);
      const ptsA = hasCut ? cutA[ri] : pts;
      const ptsB = hasCut ? cutB[ri] : pts;
      const idxA = hasCut && Array.isArray(mapA) && Array.isArray(mapA[ri]) ? mapA[ri] : null;
      const idxB = hasCut && Array.isArray(mapB) && Array.isArray(mapB[ri]) ? mapB[ri] : null;
      const aOf = (i) => (idxA ? ptsA[idxA[i]] || pts[i] : ptsA[i] || pts[i]);
      const bOf = (i) => (idxB ? ptsB[idxB[i]] || pts[i] : ptsB[i] || pts[i]);
      // 有向面积判断绕向：外环 CCW、孔洞 CW，外法线统一朝材料外侧
      let area = 0;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        area += a[0] * b[1] - b[0] * a[1];
      }
      const orientation = area >= 0 ? 1 : -1;
      // 每条边的外法线（单位）
      const normals = [];
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 1e-12) {
          normals.push([0, 0]);
        } else {
          normals.push([(dy / len) * orientation, (-dx / len) * orientation]);
        }
      }
      // 底面环 / 顶面环：按实际环走（切口会在环上插入断点）
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        if (omitted(a, b)) continue;
        const bottom = idxB ? ringPath(ptsB, idxB[i], idxB[(i + 1) % n]) : [bOf(i), bOf((i + 1) % n)];
        for (let k = 0; k + 1 < bottom.length; k += 1) {
          out.push([
            [bottom[k][0], bottom[k][1], -t - epsValue],
            [bottom[k + 1][0], bottom[k + 1][1], -t - epsValue],
          ]);
        }
        const top = idxA ? ringPath(ptsA, idxA[i], idxA[(i + 1) % n]) : [aOf(i), aOf((i + 1) % n)];
        for (let k = 0; k + 1 < top.length; k += 1) {
          out.push([
            [top[k][0], top[k][1], epsValue],
            [top[k + 1][0], top[k + 1][1], epsValue],
          ]);
        }
      }
      // 竖向棱边（z=-t→0），沿相邻两条边外法线的平均方向偏移
      for (let i = 0; i < n; i++) {
        const prev = normals[(i - 1 + n) % n];
        const next = normals[i];
        let nx = prev[0] + next[0];
        let ny = prev[1] + next[1];
        const nl = Math.hypot(nx, ny);
        if (nl < 1e-9) {
          nx = next[0];
          ny = next[1];
        } else {
          nx /= nl;
          ny /= nl;
        }
        const p = pts[i];
        const prevA = pts[(i - 1 + n) % n];
        const nextB = pts[(i + 1) % n];
        const prevOmitted = omitted(prevA, p);
        const nextOmitted = omitted(p, nextB);
        if (prevOmitted || nextOmitted) continue;
        // 竖向棱边属于非轮廓线：宽度取 edgeWidth 的 50%。
        // 端点要用 A 环上的实际位置：切口让端点内移时这里会变成斜切折痕，
        // 仍用原始 ring 顶点会画出一根离开表面的悬浮线。
        const pa = aOf(i);
        const pb = bOf(i);
        // 过渡平缓的顶点（用很多点模拟的圆弧）不画竖向棱；但两种情况必须保留：
        //  - 被切口内移过的端点：那是真实的斜切折痕；
        //  - 轮廓剪影：两侧面朝向相机一正一反，这条线就是零件的外轮廓。
        if (smoothAngleDeg > 0) {
          const moved = Math.abs(pa[0] - p[0]) > 1e-7 || Math.abs(pa[1] - p[1]) > 1e-7 ||
            Math.abs(pb[0] - p[0]) > 1e-7 || Math.abs(pb[1] - p[1]) > 1e-7;
          if (!moved && turnAngleDeg(prevA, p, nextB) < smoothAngleDeg) {
            const silhouette = viewXY ? isSilhouetteVertex(prev, next, p, viewXY) : false;
            if (!silhouette) continue;
          }
        }
        out.push([
          [pb[0], pb[1], -t],
          [pa[0], pa[1], 0],
          0.5,
        ]);
      }
      // 切口折痕：断点处的竖向棱 + 楔形三角面的斜边，否则斜面看起来是“糊”上去的
      const ringCuts = cutsByRing.get(ri) || [];
      for (const c of ringCuts) {
        const notchBottom = c.notchFace === 'b';
        if (c.u0 > 1e-6) {
          out.push([[c.outer0[0], c.outer0[1], -t], [c.outer0[0], c.outer0[1], 0], 0.5]);
          if (notchBottom) out.push([[c.outer0[0], c.outer0[1], 0], [c.inner0[0], c.inner0[1], -t], 0.5]);
          else out.push([[c.inner0[0], c.inner0[1], 0], [c.outer0[0], c.outer0[1], -t], 0.5]);
        }
        if (c.u1 < 1 - 1e-6) {
          out.push([[c.outer1[0], c.outer1[1], -t], [c.outer1[0], c.outer1[1], 0], 0.5]);
          if (notchBottom) out.push([[c.outer1[0], c.outer1[1], 0], [c.inner1[0], c.inner1[1], -t], 0.5]);
          else out.push([[c.inner1[0], c.inner1[1], 0], [c.outer1[0], c.outer1[1], -t], 0.5]);
        }
      }
    }
    return out;
  }

  /**
   * 把若干条局部坐标线段构建成屏幕空间 ribbon（每段 2 个三角形）。
   * 宽度按“当前相机下的屏幕像素”换算，透视下逐端点按深度缩放。
   * 线段端点可以是 [x,y]（z 取 zOff）或 [x,y,z]（独立 z，用于挤出实体的底/顶环线与竖向棱边）；
   * 线段第三项可选为宽度倍率（缺省 1），用于“轮廓线 vs 非轮廓线”的线宽分级；
   * 第四项可选为屏幕像素位移 {x,y}（y 向下），外轮廓只画外侧半宽时使用。
   */
  function buildRibbonGeometry(rec, segments, widthPx, zOff) {
    const w = size.w;
    const h = size.h;
    if (!Array.isArray(segments) || segments.length === 0) return null;
    if (!(w > 0) || !(h > 0) || !(widthPx > 0)) return null;
    const camera = activeCamera();
    const is2D = currentView !== '3d';
    if (is2D) hideHingeDial();
    const tanHalfFov = Math.tan(((persp.fov * Math.PI) / 180) / 2);
    const camE = camera.matrixWorld.elements;
    const rx = camE[0];
    const ry = camE[1];
    const rz = camE[2];
    const ux = camE[4];
    const uy = camE[5];
    const uz = camE[6];
    const partM = rec.matrix;
    const inv = _rbInv.copy(partM).invert();
    const viewInv = camera.matrixWorldInverse;
    const proj = camera.projectionMatrix;

    const A = { px: 0, py: 0, wx: 0, wy: 0, wz: 0, wpp: 0 };
    const B = { px: 0, py: 0, wx: 0, wy: 0, wz: 0, wpp: 0 };

    function fill(info, lx, ly, lz) {
      const z = isNum(lz) ? lz : zOff;
      _rbWorld.set(lx, ly, z).applyMatrix4(partM);
      info.wx = _rbWorld.x;
      info.wy = _rbWorld.y;
      info.wz = _rbWorld.z;
      _rbView.copy(_rbWorld).applyMatrix4(viewInv);
      _rbNdc.copy(_rbView).applyMatrix4(proj);
      info.px = (_rbNdc.x * 0.5 + 0.5) * w;
      info.py = (-_rbNdc.y * 0.5 + 0.5) * h;
      if (is2D) {
        info.wpp = (cam2.halfH * 2) / h;
      } else if (cam3.ortho) {
        info.wpp = worldPerPixel3D();
      } else if (_rbView.z >= -1e-6) {
        // 端点位于相机后方：跳过该段，避免透视除法产生垃圾几何
        info.wpp = 0;
      } else {
        info.wpp = (2 * Math.abs(_rbView.z) * tanHalfFov) / h;
      }
      if (!isNum(info.px) || !isNum(info.py) || !isNum(info.wpp) || info.wpp <= 0) {
        info.wpp = 0;
      }
    }

    // 折痕/棱边与相邻面严格共面时会被深度测试吃掉（斜面收口的斜边最明显）：
    // 整段沿视线方向朝相机微移，保证贴面边线稳定可见；位移按距离取比例，
    // 远小于零件厚度，不会让被其它零件挡住的边线穿透出来。
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;
    const lift = (p) => {
      const dx = camX - p[0];
      const dy = camY - p[1];
      const dz = camZ - p[2];
      const d = Math.hypot(dx, dy, dz) || 1;
      const k = d * 3e-4;
      return [p[0] + (dx / d) * k, p[1] + (dy / d) * k, p[2] + (dz / d) * k];
    };
    const positions = [];
    for (const seg of segments) {
      if (!seg) continue;
      const pa = seg[0];
      const pb = seg[1];
      if (!pa || !pb) continue;
      fill(A, pa[0], pa[1], pa.length >= 3 ? pa[2] : undefined);
      fill(B, pb[0], pb[1], pb.length >= 3 ? pb[2] : undefined);
      if (A.wpp <= 0 || B.wpp <= 0) continue;
      let dx = B.px - A.px;
      let dy = B.py - A.py;
      let len = Math.hypot(dx, dy);
      if (!isFinite(len)) continue;
      if (len < 1e-9) {
        // 端点在屏幕上重合（例如 2D 俯视下的竖向棱边）：仍生成退化 quad，
        // 保持“段数 = 2×环段数 + 环顶点数”的几何契约，像素上不可见。
        dx = 1;
        dy = 0;
        len = 1;
      }
      const nx = -dy / len;
      const ny = dx / len;
      // 每段可带宽度倍率（seg[2]）：轮廓环线=1、挤出竖向棱边=0.5
      const segScale = isNum(seg[2]) ? Math.max(0, seg[2]) : 1;
      const halfW = widthPx * 0.5 * segScale;
      // 屏幕 y 向下，相机 up 对应 -screenY
      const ax = nx * halfW;
      const ay = ny * halfW;
      let oAx = rx * ax * A.wpp - ux * ay * A.wpp;
      let oAy = ry * ax * A.wpp - uy * ay * A.wpp;
      let oAz = rz * ax * A.wpp - uz * ay * A.wpp;
      let oBx = rx * ax * B.wpp - ux * ay * B.wpp;
      let oBy = ry * ax * B.wpp - uy * ay * B.wpp;
      let oBz = rz * ax * B.wpp - uz * ay * B.wpp;
      // 可选：整段中心沿屏幕像素方向平移（外轮廓只画外侧半宽时使用）
      const shiftSpec = seg[3] && typeof seg[3] === 'object' ? seg[3] : null;
      if (shiftSpec) {
        const sx = isNum(shiftSpec.x) ? shiftSpec.x : 0;
        const sy = isNum(shiftSpec.y) ? shiftSpec.y : 0;
        const sAx = (rx * sx - ux * sy) * A.wpp;
        const sAy = (ry * sx - uy * sy) * A.wpp;
        const sAz = (rz * sx - uz * sy) * A.wpp;
        const sBx = (rx * sx - ux * sy) * B.wpp;
        const sBy = (ry * sx - uy * sy) * B.wpp;
        const sBz = (rz * sx - uz * sy) * B.wpp;
        oAx += sAx;
        oAy += sAy;
        oAz += sAz;
        oBx += sBx;
        oBy += sBy;
        oBz += sBz;
      }

      // 角点（世界坐标）→ 零件局部坐标
      const pushLocal = (wx, wy, wz) => {
        _rbWorld.set(wx, wy, wz).applyMatrix4(inv);
        positions.push(_rbWorld.x, _rbWorld.y, _rbWorld.z);
      };
      // A1,A2 / B1,B2
      const A1 = lift([A.wx + oAx, A.wy + oAy, A.wz + oAz]);
      const A2 = lift([A.wx - oAx, A.wy - oAy, A.wz - oAz]);
      const B1 = lift([B.wx + oBx, B.wy + oBy, B.wz + oBz]);
      const B2 = lift([B.wx - oBx, B.wy - oBy, B.wz - oBz]);
      pushLocal(A1[0], A1[1], A1[2]);
      pushLocal(A2[0], A2[1], A2[2]);
      pushLocal(B1[0], B1[1], B1[2]);
      pushLocal(A2[0], A2[1], A2[2]);
      pushLocal(B2[0], B2[1], B2[2]);
      pushLocal(B1[0], B1[1], B1[2]);
    }
    if (positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geom;
  }

  /** edgeVisible / edgeXray 共享同一份 ribbon 几何 */
  function setSharedRibbonGeometry(rec, geom) {
    const next = geom || new THREE.BufferGeometry();
    const prev = rec.ribbonGeometry;
    rec.ribbonGeometry = next;
    rec.edgeVisible.geometry = next;
    rec.edgeXray.geometry = next;
    if (prev && prev !== next && typeof prev.dispose === 'function') {
      try {
        prev.dispose();
      } catch {
        /* 忽略 */
      }
    }
  }

  /** selectedEdgeIds / hoverEdgeId 对应的局部线段 */
  function highlightSegmentsLocal(rec) {
    const ids = Array.isArray(rec.highlightIds) ? rec.highlightIds : [];
    const state = currentState || {};
    const segs = state.lineSegs || {};
    const verts = state.vertices || {};
    const out = [];
    for (const id of ids) {
      const seg = segs[id];
      if (!seg) continue;
      const va = verts[seg.a];
      const vb = verts[seg.b];
      const pa = va ? pointXY(va.pos) : null;
      const pb = vb ? pointXY(vb.pos) : null;
      if (pa && pb) out.push([pa, pb]);
    }
    return out;
  }

  /**
   * 选中零件的铰链实体圆柱（沿铰链边）。
   * 轴心放在零件局部 z=0（基准面）上：与铰链红线、拾取线保持一致，
   * 厚度>0 时也不抬到挤出顶面。
   */
  function rebuildHingeCylinder(rec) {
    const pts = rec.hingePoints;
    if (!Array.isArray(pts) || pts.length !== 2) {
      setGeometry(rec.hingeCylinder, new THREE.BufferGeometry());
      return;
    }
    const a = pts[0];
    const b = pts[1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-9)) {
      setGeometry(rec.hingeCylinder, new THREE.BufferGeometry());
      return;
    }
    const radius = Math.max(worldPerPixel3D() * HINGE_CYLINDER_PX, 1e-4);
    const geom = new THREE.CylinderGeometry(radius, radius, len, 10, 1, false);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(dx / len, dy / len, 0),
    );
    geom.applyQuaternion(quat);
    geom.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
    geom.computeBoundingSphere();
    setGeometry(rec.hingeCylinder, geom);
  }

  /**
   * 收敛 ribbon 状态：相机/宽度/高亮变化后重建几何，并重新套用可见性标志
   * （几何是否为空会影响 visible，所以 appearance 需要在重建后再跑一遍）。
   */
  function settleRibbons() {
    let guard = 0;
    while (ribbonGeomDirty && guard < 3) {
      guard += 1;
      rebuildAllRibbons();
      if (currentState) updatePartAppearance(currentState);
    }
  }

  /* ============================== 选中零件外轮廓（silhouette） ============================== */

  const _olWa = new THREE.Vector3();
  const _olWb = new THREE.Vector3();
  const _olWc = new THREE.Vector3();
  const _olE1 = new THREE.Vector3();
  const _olE2 = new THREE.Vector3();
  const _olN = new THREE.Vector3();
  const _olMid = new THREE.Vector3();
  const _olCentroid = new THREE.Vector3();
  const _olToCam = new THREE.Vector3();
  const _olFwd = new THREE.Vector3();
  const _olInv = new THREE.Matrix4();
  const _olLA = new THREE.Vector3();
  const _olLB = new THREE.Vector3();
  const _olPv = new THREE.Vector3();
  const _olPn = new THREE.Vector3();
  const _olPxMid = { x: 0, y: 0 };
  const _olPxThird = { x: 0, y: 0 };
  const _olPxA = { x: 0, y: 0 };
  const _olPxB = { x: 0, y: 0 };
  const _olTmpLocal = new THREE.Vector3();

  /** 当前实际渲染的几何：厚度>0 用 thickMesh，否则 sheetMesh */
  function outlineSourceGeometry(rec) {
    if (hasPosition(rec.thickMesh) && rec.thickMesh.visible) return rec.thickMesh.geometry;
    if (hasPosition(rec.sheetMesh)) return rec.sheetMesh.geometry;
    return null;
  }

  /**
   * 计算选中零件的整体 silhouette（屏幕空间外轮廓）：
   *  - 三角形世界法线与“指向相机”方向判断正/背面；
   *  - 按世界位置合并边邻接：只被一个三角形使用，或相邻两三角形正/背朝向相反的边即 silhouette；
   *  - 用相邻（优先正面）三角形的第三顶点投影方向判断屏幕内侧，向外侧偏移，
   *    只画外侧半宽（带 0.5px 内侧重叠防缝），宽度 = edgeWidth*2+1（至少 3px）。
   */
  function buildOutlineGeometry(rec, edgeWidthPx) {
    const source = outlineSourceGeometry(rec);
    if (!source || !source.attributes) return null;
    const posAttr = source.attributes.position;
    if (!posAttr) return null;
    const indexAttr = source.index;
    const triCount = indexAttr ? indexAttr.count : posAttr.count;
    if (triCount < 3) return null;
    const w = size.w;
    const h = size.h;
    if (!(w > 0) || !(h > 0)) return null;
    const camera = activeCamera();
    const partM = rec.matrix;
    const inv = _olInv.copy(partM).invert();
    const viewInv = camera.matrixWorldInverse;
    const proj = camera.projectionMatrix;
    const is3D = currentView === '3d';
    const camPos = camera.position;
    camera.getWorldDirection(_olFwd);
    _olFwd.negate(); // 正交相机下“由零件指向相机”的常量方向
    const arr = posAttr.array;
    const stride = posAttr.itemSize || 3;
    const localAt = (i, out) => {
      const vi = indexAttr ? indexAttr.getX(i) : i;
      const base = vi * stride;
      out.set(arr[base], arr[base + 1], arr[base + 2]);
      return out;
    };
    const vKey = (v) => v.x.toFixed(5) + ',' + v.y.toFixed(5) + ',' + v.z.toFixed(5);
    const edgeMap = new Map();

    for (let i = 0; i + 2 < triCount; i += 3) {
      localAt(i, _olTmpLocal).applyMatrix4(partM);
      _olWa.copy(_olTmpLocal);
      localAt(i + 1, _olTmpLocal).applyMatrix4(partM);
      _olWb.copy(_olTmpLocal);
      localAt(i + 2, _olTmpLocal).applyMatrix4(partM);
      _olWc.copy(_olTmpLocal);
      _olE1.subVectors(_olWb, _olWa);
      _olE2.subVectors(_olWc, _olWa);
      _olN.crossVectors(_olE1, _olE2);
      if (_olN.lengthSq() < 1e-20) continue;
      _olN.normalize();
      let facing;
      if (is3D) {
        _olCentroid.copy(_olWa).add(_olWb).add(_olWc).multiplyScalar(1 / 3);
        _olToCam.subVectors(camPos, _olCentroid).normalize();
        facing = _olN.dot(_olToCam) > 0;
      } else {
        facing = _olN.dot(_olFwd) > 0;
      }
      const verts = [_olWa, _olWb, _olWc];
      for (let k = 0; k < 3; k++) {
        const va = verts[k];
        const vb = verts[(k + 1) % 3];
        const third = verts[(k + 2) % 3];
        const ka = vKey(va);
        const kb = vKey(vb);
        const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        let edge = edgeMap.get(key);
        if (!edge) {
          edge = { a: va.clone(), b: vb.clone(), count: 0, front: 0, third: null, frontThird: null };
          edgeMap.set(key, edge);
        }
        edge.count += 1;
        if (facing) {
          edge.front += 1;
          if (!edge.frontThird) edge.frontThird = third.clone();
        }
        if (!edge.third) edge.third = third.clone();
      }
    }

    const outlineWidth = Math.max(OUTLINE_MIN_PX, edgeWidthPx * 2 + 1);
    const halfMain = outlineWidth * 0.5;
    // 对称 ribbon 的宽度与中心平移，使最终覆盖 [-overlap, +halfMain]（沿外法线）
    const builderWidth = halfMain + OUTLINE_INNER_OVERLAP_PX;
    const shiftLen = Math.max(0, (halfMain - OUTLINE_INNER_OVERLAP_PX) / 2);
    const projectPx = (v, out) => {
      _olPv.copy(v).applyMatrix4(viewInv);
      _olPn.copy(_olPv).applyMatrix4(proj);
      out.x = (_olPn.x * 0.5 + 0.5) * w;
      out.y = (-_olPn.y * 0.5 + 0.5) * h;
    };

    const quads = [];
    for (const edge of edgeMap.values()) {
      const silhouette = edge.count === 1 || (edge.count === 2 && edge.front === 1);
      // 优先用相邻“正面”三角形的第三顶点判断屏幕内侧方向
      const thirdPoint = edge.frontThird || edge.third;
      if (!silhouette || !thirdPoint) continue;
      // 亚像素短边（SVG 曲线展开出的密集点）叠出来只会糊成一坨，直接跳过。
      projectPx(edge.a, _olPxA);
      projectPx(edge.b, _olPxB);
      if (!isNum(_olPxA.x) || !isNum(_olPxB.x)) continue;
      if (Math.hypot(_olPxB.x - _olPxA.x, _olPxB.y - _olPxA.y) < 1.5) continue;
      _olMid.copy(edge.a).add(edge.b).multiplyScalar(0.5);
      projectPx(_olMid, _olPxMid);
      projectPx(thirdPoint, _olPxThird);
      if (!isNum(_olPxMid.x) || !isNum(_olPxMid.y) || !isNum(_olPxThird.x)) continue;
      const dx = _olPxThird.x - _olPxMid.x;
      const dy = _olPxThird.y - _olPxMid.y;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-6)) continue; // 投影退化，无法判断内外侧
      // 内侧 = 屏幕空间中指向相邻三角形第三顶点的方向；外轮廓朝其反向偏移
      const ox = -dx / len;
      const oy = -dy / len;
      _olLA.copy(edge.a).applyMatrix4(inv);
      _olLB.copy(edge.b).applyMatrix4(inv);
      quads.push([
        [_olLA.x, _olLA.y, _olLA.z],
        [_olLB.x, _olLB.y, _olLB.z],
        1,
        { x: ox * shiftLen, y: oy * shiftLen },
      ]);
    }
    if (quads.length === 0) return null;
    return buildRibbonGeometry(rec, quads, builderWidth, 0);
  }

  /** 零件环上的点数合计（含孔），用于判断“密集多边形”。 */
  function ringPointCount(rings) {
    if (!Array.isArray(rings)) return 0;
    let count = 0;
    for (const ring of rings) {
      if (Array.isArray(ring)) count += ring.length;
    }
    return count;
  }

  /** 密集零件的选中外框：用包围盒 4 条边代替逐边 silhouette，避免糊成一坨。 */
  function buildBboxOutlineGeometry(rec, edgeWidthPx) {
    const rings = rec.ringsRef;
    if (!Array.isArray(rings) || rings.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      for (const point of ring) {
        const p = pointXY(point);
        if (!p) continue;
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    const corners = [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ];
    const segments = corners.map((corner, index) => {
      const next = corners[(index + 1) % corners.length];
      return [
        [corner[0], corner[1], 0],
        [next[0], next[1], 0],
      ];
    });
    return buildRibbonGeometry(rec, segments, Math.max(OUTLINE_MIN_PX, edgeWidthPx * 2 + 1), 0);
  }

  /** 重建所有零件的 ribbon 几何（相机/宽度/轮廓变化时调用） */
  function rebuildAllRibbons() {
    ribbonGeomDirty = false;
    ribbonRebuildCount += 1;
    if (disposed) return;
    const state = currentState || {};
    const camera = activeCamera();
    const thickness = Math.max(0, Number(state.globalThickness) || 0);
    const zOff = ribbonZOffset(thickness); // 高亮/铰链等“贴面”元素的抬升量
    const flatZ = ribbonZOffset(0); // 平面环线（thickness=0）的抬升量
    const eps = edgeEpsilon(thickness);
    const width = edgeWidthOf(state);
    for (const rec of partRecords.values()) {
      const rings = rec.ringsRef || [];
      const cut = thickness > 0
        ? buildHingeCutRings(rings, thickness, { bevelRimSegments: rec.hingeBevelSegments || [] })
        : null;
      // 轮廓剪影需要零件局部坐标下的相机位置（只看 XY：侧壁竖直，cap 水平）
      _viewLocal.copy(camera.position).applyMatrix4(_viewInv.copy(rec.matrix).invert());
      const edgeSegs = edgeSegmentsLocal(
        rings,
        thickness,
        flatZ,
        eps,
        rec.hingeOmitSegments || [],
        cut,
        edgeSmoothAngleOf(state),
        currentView === '3d' ? [_viewLocal.x, _viewLocal.y] : null,
      );
      setSharedRibbonGeometry(rec, buildRibbonGeometry(rec, edgeSegs, width, flatZ));
      // 斜切交界本身就是折痕，不再叠加独立折痕线。
      rec.creaseRibbon.visible = false;
      const part = state.parts ? state.parts[rec.id] : null;
      // 父零件重叠斜切覆盖暂关闭：它会错误地盖住子零件 A 面。
      rec.hingeMiter.visible = false;
      setGeometry(
        rec.highlightRibbon,
        buildRibbonGeometry(rec, highlightSegmentsLocal(rec), width, zOff) ||
          new THREE.BufferGeometry(),
      );
      // 铰链红线始终贴在零件局部 z=0（base 面），厚度>0 也不上顶面
      const hingeSegs = rec.hingePoints
        ? [
            [
              [rec.hingePoints[0][0], rec.hingePoints[0][1], 0],
              [rec.hingePoints[1][0], rec.hingePoints[1][1], 0],
            ],
          ]
        : [];
      setGeometry(
        rec.hingeRibbon,
        buildRibbonGeometry(rec, hingeSegs, HINGE_PX, 0) || new THREE.BufferGeometry(),
      );
      rebuildHingeCylinder(rec);

      // 所有选中零件的整体 silhouette 外轮廓（明黄、加粗）；其它零件清空
      const selectedSet = selectedPartIdSet(state);
      if (selectedSet.has(rec.id)) {
        const width = edgeWidthOf(state);
        rec.outlineWidthPx = Math.max(OUTLINE_MIN_PX, width * 2 + 1);
        const denseOutline = ringPointCount(rec.ringsRef) > DENSE_PART_VERTEX_LIMIT;
        const outlineGeometry = denseOutline
          ? buildBboxOutlineGeometry(rec, width)
          : buildOutlineGeometry(rec, width);
        setGeometry(rec.outlineMesh, outlineGeometry || new THREE.BufferGeometry());
      } else {
        rec.outlineWidthPx = 0;
        setGeometry(rec.outlineMesh, new THREE.BufferGeometry());
      }
    }
    // 相机/宽度/姿态变化后重建相交线屏幕空间 ribbon（线段本身有签名缓存）
    refreshIntersectionLayer(false);
  }

  /* ============================== 零件管理 ============================== */

  function makeFacePickMaterial() {
    return new THREE.MeshBasicMaterial({
      color: FACE_PICK_HOVER,
      transparent: true,
      opacity: 0,
      side: THREE.FrontSide,
      depthTest: false,
      depthWrite: false,
    });
  }

  function createPartRecord(partId) {
    const group = new THREE.Group();
    group.name = 'part:' + partId;
    group.matrixAutoUpdate = false;
    group.userData = { kind: 'part', partId };

    const sheetMesh = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    sheetMesh.userData = { kind: 'sheet', partId };
    sheetMesh.name = 'sheet:' + partId;

    const thickMesh = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    thickMesh.userData = { kind: 'thick', partId };
    thickMesh.name = 'thick:' + partId;
    thickMesh.visible = false;

    // 屏幕像素宽度的边线 ribbon：可见 pass（depthTest=true）+ 遮挡 x-ray pass（depthTest=false）
    const edgeVisible = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    edgeVisible.userData = { kind: 'edge', partId };
    edgeVisible.name = 'edges:' + partId;
    edgeVisible.renderOrder = 15;
    edgeVisible.frustumCulled = false;
    edgeVisible.visible = false;

    const edgeXray = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    edgeXray.userData = { kind: 'edge', partId };
    edgeXray.name = 'edges-xray:' + partId;
    edgeXray.renderOrder = 14;
    edgeXray.frustumCulled = false;
    edgeXray.visible = false;

    // selectedEdgeIds / hoverEdgeId 的单条线段强调（与普通边线同宽）
    const highlightRibbon = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    highlightRibbon.userData = { kind: 'edge', partId };
    highlightRibbon.name = 'highlight:' + partId;
    highlightRibbon.renderOrder = 16;
    highlightRibbon.frustumCulled = false;
    highlightRibbon.visible = false;

    // 铰链红线（所有已指定铰链的零件，约 3px 屏幕宽度）
    const hingeRibbon = new THREE.Mesh(new THREE.BufferGeometry(), MAT.mesh);
    hingeRibbon.userData = { kind: 'hinge', partId, edgeId: null };
    hingeRibbon.name = 'hinge-ribbon:' + partId;
    hingeRibbon.renderOrder = 90;
    hingeRibbon.frustumCulled = false;
    hingeRibbon.visible = false;

    // 不可见铰链拾取线（3D Raycaster 用；显示由 hingeRibbon 负责）
    const hingeLine = new THREE.LineSegments(new THREE.BufferGeometry(), MAT.hingePick);
    hingeLine.userData = { kind: 'hinge', partId, edgeId: null };
    hingeLine.name = 'hinge-pick:' + partId;
    hingeLine.renderOrder = HINGE_RENDER_ORDER;
    hingeLine.visible = false;

    // 选中零件的铰链实体圆柱（沿铰链边的红色 3D 实体，2D 俯视也可见）
    const hingeCylinder = new THREE.Mesh(new THREE.BufferGeometry(), MAT.hingeCylinder);
    hingeCylinder.userData = { kind: 'hinge', partId };
    hingeCylinder.name = 'hinge-cyl:' + partId;
    hingeCylinder.renderOrder = 91;
    hingeCylinder.visible = false;

    // 选中零件的整体 silhouette 外轮廓（屏幕空间 ribbon，明黄加粗）
    const outlineMesh = new THREE.Mesh(new THREE.BufferGeometry(), MAT.outline);
    outlineMesh.userData = { kind: 'outline', partId };
    outlineMesh.name = 'outline:' + partId;
    outlineMesh.renderOrder = OUTLINE_RENDER_ORDER;
    outlineMesh.frustumCulled = false;
    outlineMesh.visible = false;

    // 法线箭头：沿零件局部 +Z（A 面正方向），随零件矩阵一起折叠。
    const normalArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, 0),
      1,
      COLORS.normal,
      NORMAL_HEAD_RATIO,
      NORMAL_WIDTH_RATIO,
    );
    normalArrow.name = 'normal:' + partId;
    normalArrow.visible = false;
    normalArrow.traverse((child) => {
      child.userData = { kind: 'normal', partId };
      child.renderOrder = NORMAL_RENDER_ORDER;
    });

    // 对齐模式的面选择代理：A/B 各一个面片，只在对齐面板激活时可见/可拾取。
    const faceA = new THREE.Mesh(new THREE.BufferGeometry(), makeFacePickMaterial());
    faceA.userData = { kind: 'face', partId, face: 'a' };
    faceA.name = 'face-a:' + partId;
    faceA.renderOrder = FACE_PICK_RENDER_ORDER;
    faceA.frustumCulled = false;
    faceA.visible = false;
    const faceB = new THREE.Mesh(new THREE.BufferGeometry(), makeFacePickMaterial());
    faceB.userData = { kind: 'face', partId, face: 'b' };
    faceB.name = 'face-b:' + partId;
    faceB.renderOrder = FACE_PICK_RENDER_ORDER;
    faceB.frustumCulled = false;
    faceB.visible = false;
    const faceSide = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    );
    faceSide.userData = { kind: 'faceSide', partId, sideFaceKeys: [] };
    faceSide.name = 'face-side:' + partId;
    faceSide.renderOrder = FACE_PICK_RENDER_ORDER;
    faceSide.frustumCulled = false;
    faceSide.visible = false;

    // 铰链 90° 倒角：仅在铰链侧壁被隐藏时显示。
    const hingeBevel = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthTest: true, depthWrite: false }),
    );
    hingeBevel.name = 'hinge-bevel:' + partId;
    hingeBevel.frustumCulled = false;
    hingeBevel.renderOrder = FACE_PICK_RENDER_ORDER + 1;
    hingeBevel.visible = false;

    // 内部铰链折痕线：不画侧壁，但保留 A/B 两侧各一条折痕线。
    const creaseRibbon = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: COLORS.edge,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -4,
      }),
    );
    creaseRibbon.name = 'crease-ribbon:' + partId;
    creaseRibbon.frustumCulled = false;
    creaseRibbon.renderOrder = 25;
    creaseRibbon.visible = false;

    const hingeMiter = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthTest: true, depthWrite: true }),
    );
    hingeMiter.name = 'hinge-miter:' + partId;
    hingeMiter.frustumCulled = false;
    hingeMiter.renderOrder = 23;
    hingeMiter.visible = false;

    // 避让偏移指示：从“未偏移位置”指向当前偏移位置，仅在厚度避让生效时显示。
    const avoidArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0, 0),
      1,
      COLORS.avoid,
      0.3,
      0.14,
    );
    avoidArrow.name = 'avoid:' + partId;
    avoidArrow.visible = false;
    avoidArrow.traverse((child) => {
      child.userData = { kind: 'avoid', partId };
      child.renderOrder = NORMAL_RENDER_ORDER + 1;
      if (child.material) {
        child.material.depthTest = false;
        child.material.depthWrite = false;
      }
    });

    const makeTextureMat = () =>
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 1,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: false,
        map: null,
      });
    const textureA = new THREE.Mesh(new THREE.BufferGeometry(), makeTextureMat());
    textureA.name = 'texture-a:' + partId;
    textureA.frustumCulled = false;
    textureA.visible = false;
    textureA.renderOrder = 5;
    const textureB = new THREE.Mesh(new THREE.BufferGeometry(), makeTextureMat());
    textureB.name = 'texture-b:' + partId;
    textureB.frustumCulled = false;
    textureB.visible = false;
    textureB.renderOrder = 5;

    group.add(
      sheetMesh,
      thickMesh,
      edgeVisible,
      edgeXray,
      highlightRibbon,
      hingeRibbon,
      hingeLine,
      hingeCylinder,
      outlineMesh,
      normalArrow,
      avoidArrow,
      faceA,
      faceB,
      faceSide,
      hingeBevel,
      creaseRibbon,
      hingeMiter,
      textureA,
      textureB,
    );
    scene.add(group);

    const rec = {
      id: partId,
      group,
      sheetMesh,
      thickMesh,
      edgeVisible,
      edgeXray,
      highlightRibbon,
      hingeRibbon,
      hingeLine,
      hingeCylinder,
      outlineMesh,
      outlineWidthPx: 0,
      normalArrowColor: COLORS.normal,
      ringsRef: null,
      edgeIdsRef: null,
      edgeIdSet: null,
      thickThickness: -1,
      thickOmitRimKey: '',
      thickBaseSoup: null, // 原始厚度几何 soup
      hingeEdgeId: null,
      hingeAxisZ: 0,
      hingeSegRef: null,
      hingePoints: null,
      highlightIds: [],
      ribbonGeometry: null, // edgeVisible / edgeXray 共享同一份几何
      highlightGeometry: null,
      normalArrow,
      avoidArrow,
      faceA,
      faceB,
      faceSide,
      textureA,
      textureB,
      textureRingsRef: null,
      textureBoundsKey: '',
      textureMirrorAxis: null,
      textureThickness: -1,
      faceRingsRef: null,
      faceThickness: -1,
      hingeBevel,
      creaseRibbon,
      hingeMiter,
      hingeBevelKey: '',
      faceSideRingsRef: null,
      faceSideThickness: -1,
      colorsKey: null,
      normalRingsRef: null,
      normalThickness: -1,
      highlightKey: null,
      highlightSegsRef: null,
      highlightVertsRef: null,
      matrix: new THREE.Matrix4(),
      inverse: new THREE.Matrix4(),
    };
    partRecords.set(partId, rec);
    return rec;
  }

  function textureBoundsRange(bounds) {
    if (!bounds || !(bounds.maxX > bounds.minX) || !(bounds.maxY > bounds.minY)) return null;
    return {
      minX: bounds.minX,
      maxX: bounds.maxX,
      minY: bounds.minY,
      maxY: bounds.maxY,
      rangeX: bounds.maxX - bounds.minX,
      rangeY: bounds.maxY - bounds.minY,
    };
  }

  function buildTextureCapGeometry(rec, state, faceKey, bounds) {
    if (!rec.ringsRef || !Array.isArray(rec.ringsRef) || rec.ringsRef.length === 0) return null;
    const range = textureBoundsRange(bounds);
    if (!range) return null;
    const tCut = Math.max(0, Number(state.globalThickness) || 0);
    const cut = tCut > 0
      ? buildHingeCutRings(rec.ringsRef, tCut, {
        bevelRimSegments: rec.hingeBevelSegments || [],
        bevelAngleDeg: 10,
      })
      : null;
    const capRings = cut ? (faceKey === 'b' ? cut.bRings : cut.aRings) : rec.ringsRef;
    let sheet = null;
    try {
      sheet = buildSheetGeometry(capRings, state.colors || {});
    } catch {
      return null;
    }
    if (!sheet || !Array.isArray(sheet.positions) || !Array.isArray(sheet.indices)) return null;
    const n = sheet.positions.length / 6;
    if (!(n > 0)) return null;
    const t = Math.max(0, Number(state.globalThickness) || 0);
    const eps = Math.max(1e-4, contentSize * 1e-4);
    const previewTop = currentView !== '3d' && faceKey === textureDisplay.previewFace;
    const z = previewTop
      ? (t > 0 ? eps * 5 : SHEET_OFFSET + eps * 5)
      : faceKey === 'b'
        ? (t > 0 ? -t - eps : -SHEET_OFFSET - eps)
        : (t > 0 ? eps : SHEET_OFFSET + eps);
    const rawAxis = state.texture ? state.texture.mirrorAxisX : null;
    const axis = rawAxis !== null && rawAxis !== undefined && Number.isFinite(Number(rawAxis))
      ? Number(rawAxis)
      : (range.minX + range.maxX) / 2;
    const block = faceKey === 'b' ? n : 0;
    const positions = [];
    const uvs = [];
    for (let i = 0; i < n; i += 1) {
      const src = (block + i) * 3;
      const x = sheet.positions[src];
      const y = sheet.positions[src + 1];
      positions.push(x, y, z);
      const px = faceKey === 'b' ? 2 * axis - x : x;
      uvs.push((px - range.minX) / range.rangeX, (y - range.minY) / range.rangeY);
    }
    const half = sheet.indices.length / 2;
    const start = faceKey === 'b' ? half : 0;
    const end = faceKey === 'b' ? sheet.indices.length : half;
    const indices = [];
    for (let i = start; i < end; i += 1) {
      const idx = sheet.indices[i] - (faceKey === 'b' ? n : 0);
      if (idx >= 0 && idx < n) indices.push(idx);
    }
    if (indices.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeBoundingSphere();
    return geom;
  }

  function updateTextureOverlayGeometry(rec, state, bounds) {
    if (!rec.textureA || !rec.textureB) return;
    const range = textureBoundsRange(bounds);
    if (!range) {
      setGeometry(rec.textureA, new THREE.BufferGeometry());
      setGeometry(rec.textureB, new THREE.BufferGeometry());
      rec.textureA.visible = false;
      rec.textureB.visible = false;
      return;
    }
    const t = Math.max(0, Number(state.globalThickness) || 0);
    const rawAxis = state.texture ? state.texture.mirrorAxisX : null;
    const axis = rawAxis !== null && rawAxis !== undefined && Number.isFinite(Number(rawAxis))
      ? Number(rawAxis)
      : (range.minX + range.maxX) / 2;
    const key = [
      range.minX, range.maxX, range.minY, range.maxY, t, axis,
      currentView, textureDisplay.previewFace,
    ].join('|');
    const ringSignature = ringPositionsSignature(rec.ringsRef);
    const bevelKey = rec.thickBevelRimKey || '';
    if (
      rec.textureRingsRef === rec.ringsRef &&
      rec.textureBevelKey === bevelKey &&
      rec.textureRingSignature === ringSignature &&
      rec.textureBoundsKey === key &&
      rec.textureThickness === t
    ) {
      return;
    }
    rec.textureRingsRef = rec.ringsRef;
    rec.textureRingSignature = ringSignature;
    rec.textureBevelKey = bevelKey;
    rec.textureBoundsKey = key;
    rec.textureThickness = t;
    const a = buildTextureCapGeometry(rec, state, 'a', range);
    const b = buildTextureCapGeometry(rec, state, 'b', range);
    setGeometry(rec.textureA, a || new THREE.BufferGeometry());
    setGeometry(rec.textureB, b || new THREE.BufferGeometry());
    if (!a) rec.textureA.visible = false;
    if (!b) rec.textureB.visible = false;
  }

  function updateTextureOverlays(state) {
    const active = !!textureDisplay.enabled;
    const textureBounds = textureDisplay.bounds || bounds;
    const faces = state && state.texture && state.texture.faces ? state.texture.faces : null;
    const previewB = currentView !== '3d' && active && textureDisplay.previewFace === 'b';
    if (previewB) {
      const color = state && state.colors && state.colors.b ? state.colors.b : '#7D9AC9';
      previewFaceMat.color.set(color);
    }
    for (const rec of partRecords.values()) {
      if (previewB) {
        if (!rec.previewBaseMaterial) {
          rec.previewBaseMaterial = {
            sheet: rec.sheetMesh ? rec.sheetMesh.material : MAT.mesh,
            thick: rec.thickMesh ? rec.thickMesh.material : MAT.mesh,
          };
        }
        if (rec.sheetMesh) rec.sheetMesh.material = previewFaceMat;
        if (rec.thickMesh) rec.thickMesh.material = previewFaceMat;
      } else if (rec.previewBaseMaterial) {
        if (rec.sheetMesh) rec.sheetMesh.material = rec.previewBaseMaterial.sheet;
        if (rec.thickMesh) rec.thickMesh.material = rec.previewBaseMaterial.thick;
        rec.previewBaseMaterial = null;
      }
      if (!rec.textureA || !rec.textureB) continue;
      if (!active || !textureBounds || !rec.group.visible || !faces) {
        rec.textureA.visible = false;
        rec.textureB.visible = false;
        continue;
      }
      updateTextureOverlayGeometry(rec, state, textureBounds);
      const opacityBase = partEffectiveOpacity(state, state.parts ? state.parts[rec.id] : null);
      const opacity = rec.dimmed ? opacityBase * DIM_OPACITY : opacityBase;
      const fadeFactor = timelineOpacityFactor(state, rec.id);
      const fading = fadeFactor > 0.001 && fadeFactor < 0.999;
      const aMap = textureDisplay.ready.a ? textureDisplay.maps.a : null;
      const bMap = textureDisplay.ready.b ? textureDisplay.maps.b : null;
      const aHasUV = !!(rec.textureA.geometry && rec.textureA.geometry.getAttribute('uv') && rec.textureA.geometry.getAttribute('uv').count > 0);
      const bHasUV = !!(rec.textureB.geometry && rec.textureB.geometry.getAttribute('uv') && rec.textureB.geometry.getAttribute('uv').count > 0);
      // 只有贴图真正加载完成（ready）才把 map 交给材质：否则 three 会拿到
      // image 为 null 的纹理去建绑定，WebGPU 下会触发无效绑定/弱引用键错误。
      const nextAMap = aHasUV && textureDisplay.ready.a ? textureDisplay.maps.a : null;
      const nextBMap = bHasUV && textureDisplay.ready.b ? textureDisplay.maps.b : null;
      if (rec.textureA.material.map !== nextAMap) {
        rec.textureA.material.map = nextAMap;
        rec.textureA.material.needsUpdate = true;
      }
      if (rec.textureB.material.map !== nextBMap) {
        rec.textureB.material.map = nextBMap;
        rec.textureB.material.needsUpdate = true;
      }
      rec.textureA.material.opacity = opacity;
      rec.textureB.material.opacity = opacity;
      // 淡入时贴图覆盖层也参与深度遮挡，否则背面贴图和边线会透出来。
      rec.textureA.material.depthWrite = fading;
      rec.textureB.material.depthWrite = fading;
      const previewOnly = currentView !== '3d';
      rec.textureA.visible = !!(aHasUV && aMap && faces.a && faces.a.assetId && opacity > 0.001 && (!previewOnly || textureDisplay.previewFace === 'a'));
      rec.textureB.visible = !!(bHasUV && bMap && faces.b && faces.b.assetId && opacity > 0.001 && (!previewOnly || textureDisplay.previewFace === 'b'));
    }
  }

  function disposeTextureMap(face) {
    const tex = textureDisplay.maps[face];
    textureDisplay.ready[face] = false;
    if (tex && typeof tex.dispose === 'function') {
      try { tex.dispose(); } catch { /* ignore */ }
    }
  }

  function loadTextureMap(face, url) {
    const generation = ++textureDisplay.generation;
    textureDisplay.loaders[face] = generation;
    textureDisplay.ready[face] = false;
    updateTextureOverlays(currentState);
    if (!url) {
      requestRender();
      return;
    }
    const loader = new THREE.ImageLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      url,
      (image) => {
        if (textureDisplay.loaders[face] !== generation) return;
        if (!(image && image.width > 0 && image.height > 0)) {
          warnOnce('texture-map-size', '贴图纹理尺寸无效，已跳过上传');
          return;
        }
        const tex = textureDisplay.maps[face];
        const prev = tex.image;
        // WebGPU 后端在纹理首次上传时就把 GPU 纹理尺寸固定下来；之后只换 image
        // 会按旧尺寸做 copyExternalImageToTexture，图变小就报
        // "Copy rect is out of bounds of external image"。尺寸变化时必须销毁重建。
        if (prev && prev.width && prev.height && (prev.width !== image.width || prev.height !== image.height)) {
          try {
            tex.dispose();
          } catch {
            /* ignore */
          }
        }
        tex.image = image;
        tex.needsUpdate = true;
        textureDisplay.ready[face] = true;
        updateTextureOverlays(currentState);
        requestRender();
      },
      undefined,
      (err) => warnOnce('texture-map', '贴图纹理加载失败：' + (err && err.message ? err.message : String(err))),
    );
  }

  /** App 在 composite URL / 显示模式变化时调用。 */
  /** 2D 世界坐标 → 画布内像素坐标（纹理编辑 overlay 用）。 */
  function project2D(point) {
    if (!Array.isArray(point) || !Number.isFinite(Number(point[0])) || !Number.isFinite(Number(point[1]))) {
      return null;
    }
    if (currentView === '3d') return null;
    return gizmoWorldToScreen(Number(point[0]), Number(point[1]));
  }

  /** B 编辑视图：以 axisX 为轴水平翻转整个 2D 画布。 */
  function setTextViewMirror(active, axisX) {
    const nextActive = active === true;
    const nextAxis = Number(axisX);
    textureViewMirror.active = nextActive;
    textureViewMirror.axisX = Number.isFinite(nextAxis) ? nextAxis : 0;
    updateCamera();
    requestRender();
    return true;
  }

  function setTexturePreviewFace(face) {
    const next = face === 'b' ? 'b' : 'a';
    if (textureDisplay.previewFace === next) return;
    textureDisplay.previewFace = next;
    updateTextureOverlays(currentState);
    requestRender();
  }

  function setTextureDisplay(next = {}) {
    const enabled = next.enabled === true;
    const urlA = typeof next.aUrl === 'string' && next.aUrl ? next.aUrl : null;
    const urlB = typeof next.bUrl === 'string' && next.bUrl ? next.bUrl : null;
    const bounds = next.bounds && typeof next.bounds === 'object' ? next.bounds : null;
    const enabledChanged = textureDisplay.enabled !== enabled;
    const prevBounds = textureDisplay.bounds;
    const boundsChanged = !!(bounds && prevBounds)
      && (bounds.minX !== prevBounds.minX || bounds.maxX !== prevBounds.maxX ||
        bounds.minY !== prevBounds.minY || bounds.maxY !== prevBounds.maxY);
    textureDisplay.enabled = enabled;
    textureDisplay.bounds = bounds;
    if (textureDisplay.urls.a !== urlA) {
      textureDisplay.urls.a = urlA;
      loadTextureMap('a', urlA);
    }
    if (textureDisplay.urls.b !== urlB) {
      textureDisplay.urls.b = urlB;
      loadTextureMap('b', urlB);
    }
    if (enabledChanged || boundsChanged) updateTextureOverlays(currentState);
    requestRender();
  }

  function disposePartRecord(rec) {
    scene.remove(rec.group);
    // 只释放几何：材质是全局共享的（MAT / ribbonMatCache），删除单个零件时不能 dispose 它们
    rec.group.traverse((obj) => {
      const geom = obj.geometry;
      if (geom && typeof geom.dispose === 'function') {
        try {
          geom.dispose();
        } catch {
          /* 忽略 */
        }
      }
    });
    // 法线/避让箭头使用 ArrowHelper 自带的独立材质，需要单独释放
    for (const helper of [rec.normalArrow, rec.avoidArrow]) {
      if (!helper) continue;
      helper.traverse((obj) => {
        const mat = obj.material;
        if (mat && typeof mat.dispose === 'function') {
          try {
            mat.dispose();
          } catch {
            /* 忽略 */
          }
        }
      });
    }
    for (const face of [rec.faceA, rec.faceB]) {
      if (face && face.material && typeof face.material.dispose === 'function') {
        try { face.material.dispose(); } catch { /* 忽略 */ }
      }
    }
    if (rec.transparentMat && typeof rec.transparentMat.dispose === 'function') {
      try {
        rec.transparentMat.dispose();
      } catch {
        /* 忽略 */
      }
    }
    if (rec.fadeMat && typeof rec.fadeMat.dispose === 'function') {
      try {
        rec.fadeMat.dispose();
      } catch {
        /* 忽略 */
      }
    }
    rec.transparentMat = null;
    rec.fadeMat = null;
    partRecords.delete(rec.id);
  }

  /** 计算 partOrder（过滤坏 id，并补上 parts 里漏掉的 id） */
  function computePartOrder(state) {
    const parts = (state && state.parts) || {};
    const order = [];
    const seen = new Set();
    if (Array.isArray(state && state.partOrder)) {
      for (const id of state.partOrder) {
        if (typeof id === 'string' && parts[id] && !seen.has(id)) {
          order.push(id);
          seen.add(id);
        }
      }
    }
    for (const id of Object.keys(parts)) {
      if (!seen.has(id)) {
        order.push(id);
        seen.add(id);
      }
    }
    return order;
  }

  /**
   * 法线箭头：起点 = 轮廓质心（厚度>0 时抬到 A 面之上），方向 = 零件局部 +Z
   * （即法线正方向 / A 面），长度随零件尺寸与厚度自适应。
   * 箭头挂在零件 Group 上，所以折叠、父子联动、孤立都自动跟随。
   */
  function updateNormalArrow(rec, part, thickness) {
    if (!rec || !rec.normalArrow) return;
    const rings = Array.isArray(part && part.rings) ? part.rings : [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      for (const point of ring) {
        const xy = pointXY(point);
        if (!xy) continue;
        minX = Math.min(minX, xy[0]);
        minY = Math.min(minY, xy[1]);
        maxX = Math.max(maxX, xy[0]);
        maxY = Math.max(maxY, xy[1]);
        sx += xy[0];
        sy += xy[1];
        count += 1;
      }
    }
    if (count === 0) {
      rec.normalArrow.visible = false;
      return;
    }
    const cx = sx / count;
    const cy = sy / count;
    const diag = Math.max(Math.hypot(maxX - minX, maxY - minY), 1e-6);
    const t = Number.isFinite(thickness) && thickness > 0 ? thickness : 0;
    const length = Math.max(diag * 0.22, t * 2, 1e-3);
    const headLength = length * NORMAL_HEAD_RATIO;
    const headWidth = Math.max(length * NORMAL_WIDTH_RATIO, diag * 0.015);
    rec.normalArrow.position.set(cx, cy, Math.max(diag * 0.01, 1e-4));
    rec.normalArrow.setDirection(new THREE.Vector3(0, 0, 1));
    rec.normalArrow.setLength(length, headLength, headWidth);

    // 避让指示：从 A 面 z=0 指向 B 面副轴 z=-t；只在该零件确实避让时可见。
    if (rec.avoidArrow) {
      // 副轴避让：原 base 轴 → 子零件 B 面副轴，沿子零件本地 -Z 偏移 1×厚度
      const offset = t;
      if (offset > 0) {
        rec.avoidArrow.position.set(cx, cy, 0);
        rec.avoidArrow.setDirection(new THREE.Vector3(0, 0, -1));
        rec.avoidArrow.setLength(offset, offset * 0.34, offset * 0.18);
      }
    }
  }

  /** 内部铰链的 A/B 两侧折痕线（子零件局部坐标）。 */
  function hingeAngleNearNinety(child, state) {
    if (!child || !state) return false;
    const angle = Math.abs(foldAngle(child.foldStep, state.globalStep));
    return Math.abs(angle - Math.PI / 2) <= Math.PI / 90; // ±2°
  }

  function allChildHingesNearNinety(part, state) {
    if (!part || !state) return false;
    let count = 0;
    for (const child of Object.values(state.parts || {})) {
      if (!child || child.parentId !== part.id || !child.hingeEdgeId) continue;
      count += 1;
      if (!hingeAngleNearNinety(child, state)) return false;
    }
    return count > 0;
  }

  function ringCentroid2(part) {
    const ring = part && Array.isArray(part.rings) && Array.isArray(part.rings[0]) ? part.rings[0] : [];
    if (ring.length === 0) return [0, 0];
    let sx = 0;
    let sy = 0;
    for (const raw of ring) {
      const p = pointXY(raw);
      if (p) { sx += p[0]; sy += p[1]; }
    }
    return [sx / ring.length, sy / ring.length];
  }

  function convexHull2D(points) {
    const pts = points
      .map((p) => [Number(p[0]), Number(p[1])])
      .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
    if (pts.length <= 2) return pts;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i -= 1) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  /** 铰链截面凸包：用实际父子矩阵（含厚度避让）生成小的过渡体。 */
  function buildHingeMiterGeometry(rec, part, state, thickness) {
    if (!rec || !part || !(thickness > 0) || !state) return null;
    const positions = [];
    const indices = [];
    const parentInv = rec.inverse.copy(rec.matrix).invert();
    for (const child of Object.values(state.parts || {})) {
      if (!child || child.parentId !== part.id || !child.hingeEdgeId) continue;
      const childRec = partRecords.get(child.id);
      const seg = state.lineSegs && state.lineSegs[child.hingeEdgeId];
      const va = seg && state.vertices && state.vertices[seg.a];
      const vb = seg && state.vertices && state.vertices[seg.b];
      if (!childRec || !va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
      const a = new THREE.Vector3(va.pos[0], va.pos[1], 0);
      const b = new THREE.Vector3(vb.pos[0], vb.pos[1], 0);
      const u = b.clone().sub(a);
      if (u.lengthSq() < 1e-12) continue;
      u.normalize();
      const w = new THREE.Vector3(-u.y, u.x, 0);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const width = Math.max(1e-4, Math.min(thickness * 1.2, a.distanceTo(b) * 0.35));
      const section = [];

      const addSection = (localA, localB, localCentroid, matrix) => {
        const dir = new THREE.Vector3(localCentroid[0], localCentroid[1], 0).sub(mid.clone().setZ(0));
        if (dir.lengthSq() < 1e-12) dir.set(0, 1, 0);
        dir.normalize();
        for (const endpoint of [localA, localB]) {
          for (const z of [0, -thickness]) {
            const base = endpoint.clone().setZ(z);
            const far = base.clone().addScaledVector(dir, width);
            const p0 = matrix ? base.clone().applyMatrix4(matrix) : base;
            const p1 = matrix ? far.clone().applyMatrix4(matrix) : far;
            section.push([p0.clone().sub(a).dot(w), p0.z], [p1.clone().sub(a).dot(w), p1.z]);
          }
        }
      };

      addSection(a, b, ringCentroid2(part), null);
      const relative = new THREE.Matrix4().multiplyMatrices(parentInv, childRec.matrix);
      addSection(a.clone(), b.clone(), ringCentroid2(child), relative);
      const hull = convexHull2D(section);
      if (hull.length < 3) continue;
      const endAt = (pt, endpoint) => new THREE.Vector3(
        endpoint.x + w.x * pt[0],
        endpoint.y + w.y * pt[0],
        pt[1],
      );
      const base = positions.length / 3;
      for (const pt of hull) positions.push(...endAt(pt, a).toArray());
      for (const pt of hull) positions.push(...endAt(pt, b).toArray());
      const n = hull.length;
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        indices.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i);
      }
    }
    if (positions.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.computeBoundingSphere();
    return geom;
  }

  function hingeCreaseSegments(rec, part, state, thickness) {
    if (!rec || !part || !(thickness > 0) || !state) return [];
    const out = [];
    const parentRec = rec;
    const parentInv = parentRec.inverse.copy(parentRec.matrix).invert();
    const eps = Math.max(1e-5, contentSize * 1e-5);
    for (const child of Object.values(state.parts || {})) {
      if (!child || child.parentId !== part.id || !child.hingeEdgeId) continue;
      const childRec = partRecords.get(child.id);
      const seg = state.lineSegs && state.lineSegs[child.hingeEdgeId];
      const va = seg && state.vertices && state.vertices[seg.a];
      const vb = seg && state.vertices && state.vertices[seg.b];
      if (!childRec || !va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) continue;
      const ax = va.pos[0];
      const ay = va.pos[1];
      const bx = vb.pos[0];
      const by = vb.pos[1];
      const nearNinety = hingeAngleNearNinety(child, state);
      const hingeMid = new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, 0).applyMatrix4(childRec.matrix);
      const hingeA = new THREE.Vector3(ax, ay, 0).applyMatrix4(childRec.matrix);
      const hingeB = new THREE.Vector3(bx, by, 0).applyMatrix4(childRec.matrix);
      const u = hingeB.clone().sub(hingeA);
      const half = u.length() / 2;
      if (!(half > 1e-9)) continue;
      u.normalize();
      const sides = [
        { z: 0, sign: 1 },
        { z: -thickness, sign: -1 },
      ];
      for (const side of sides) {
        // 世界法线 = 矩阵的局部 +Z/-Z 轴
        const p1 = new THREE.Vector3(ax, ay, side.z).applyMatrix4(parentRec.matrix);
        const p2 = new THREE.Vector3(ax, ay, side.z).applyMatrix4(childRec.matrix);
        const nParent = new THREE.Vector3(parentRec.matrix.elements[8], parentRec.matrix.elements[9], parentRec.matrix.elements[10]).multiplyScalar(side.sign).normalize();
        const nChild = new THREE.Vector3(childRec.matrix.elements[8], childRec.matrix.elements[9], childRec.matrix.elements[10]).multiplyScalar(side.sign).normalize();
        const dn = new THREE.Vector3().crossVectors(nParent, nChild);
        let startWorld = null;
        let endWorld = null;
        if (dn.lengthSq() > 1e-12) {
          const d1 = nParent.dot(p1);
          const d2 = nChild.dot(p2);
          const term1 = new THREE.Vector3().crossVectors(nChild, dn).multiplyScalar(d1);
          const term2 = new THREE.Vector3().crossVectors(dn, nParent).multiplyScalar(d2);
          const linePoint = term1.add(term2).divideScalar(dn.lengthSq());
          startWorld = linePoint.clone().add(u.clone().multiplyScalar(hingeA.clone().sub(linePoint).dot(u)));
          endWorld = linePoint.clone().add(u.clone().multiplyScalar(hingeB.clone().sub(linePoint).dot(u)));
        } else {
          startWorld = p1.clone().applyMatrix4(parentInv);
          endWorld = new THREE.Vector3(bx, by, side.z).applyMatrix4(parentRec.matrix).applyMatrix4(parentInv);
        }
        const aLocal = startWorld.applyMatrix4(parentInv);
        const bLocal = endWorld.applyMatrix4(parentInv);
        const sideOffset = side.z === 0 ? eps : -eps;
        out.push([
          [aLocal.x, aLocal.y, aLocal.z + sideOffset],
          [bLocal.x, bLocal.y, bLocal.z + sideOffset],
        ]);
      }
    }
    return out;
  }

  function hingeAllSegments(state, part) {
    if (!part || !state) return [];
    const out = [];
    const add = (child) => {
      if (!child || !child.hingeEdgeId) return;
      const seg = state.lineSegs && state.lineSegs[child.hingeEdgeId];
      const va = seg && state.vertices && state.vertices[seg.a];
      const vb = seg && state.vertices && state.vertices[seg.b];
      if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) return;
      out.push([[va.pos[0], va.pos[1]], [vb.pos[0], vb.pos[1]]]);
    };
    add(part);
    for (const child of Object.values(state.parts || {})) {
      if (child && child.parentId === part.id) add(child);
    }
    return out;
  }

  function hingeControlZ(part, state, thickness) {

    if (!part || !state || !(thickness > 0) || !part.parentId) return 0;
    const stage = hingeStage(part, state);
    if (stage === 3) return Number(part.foldStep) < 0 ? 0 : -thickness;
    if (Number(part.foldStep) < 0) return -thickness;
    return 0;
  }

  /** 铰链 90° 的 45° 倒角条；仅在侧壁被隐藏时显示。 */
  function updateHingeBevel(rec, part, state, thickness) {
    const mesh = rec.hingeBevel;
    if (!mesh) return;
    // 整体壳阶段：铰链作为内部折痕处理，不再生成临时倒角三角面。
    mesh.visible = false;
    rec.hingeBevelKey = '';
    return;
    const omit = hingeBevelSegments(state, part, thickness);
    if (!omit.length) {
      mesh.visible = false;
      rec.hingeBevelKey = '';
      return;
    }
    const seg = state.lineSegs && state.lineSegs[part.hingeEdgeId];
    const va = seg && state.vertices && state.vertices[seg.a];
    const vb = seg && state.vertices && state.vertices[seg.b];
    if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) {
      mesh.visible = false;
      return;
    }
    let ring = null;
    let edgeIndex = -1;
    for (const candidate of part.rings || []) {
      if (!Array.isArray(candidate)) continue;
      for (let i = 0; i < candidate.length; i += 1) {
        const p = candidate[i];
        const q = candidate[(i + 1) % candidate.length];
        if (!Array.isArray(p) || !Array.isArray(q)) continue;
        const same =
          (Math.hypot(p[0] - va.pos[0], p[1] - va.pos[1]) < 1e-7 && Math.hypot(q[0] - vb.pos[0], q[1] - vb.pos[1]) < 1e-7) ||
          (Math.hypot(p[0] - vb.pos[0], p[1] - vb.pos[1]) < 1e-7 && Math.hypot(q[0] - va.pos[0], q[1] - va.pos[1]) < 1e-7);
        if (same) { ring = candidate; edgeIndex = i; break; }
      }
      if (ring) break;
    }
    if (!ring || edgeIndex < 0) { mesh.visible = false; return; }
    const p = [va.pos[0], va.pos[1]];
    const q = [vb.pos[0], vb.pos[1]];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-9)) { mesh.visible = false; return; }
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      area += Number(a[0]) * Number(b[1]) - Number(b[0]) * Number(a[1]);
    }
    const nx = (area >= 0 ? dy : -dy) / len;
    const ny = (area >= 0 ? -dx : dx) / len;
    const t = Math.max(0, Number(thickness) || 0);
    const q0 = [p[0] + nx * t, p[1] + ny * t, -t];
    const q1 = [q[0] + nx * t, q[1] + ny * t, -t];
    const a0 = [p[0], p[1], 0];
    const a1 = [q[0], q[1], 0];
    const b0 = [p[0], p[1], -t];
    const b1 = [q[0], q[1], -t];
    const positions = [
      ...a0, ...a1, ...q1, ...q0,
      ...b0, ...b1, ...q1, ...q0,
    ];
    const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
    const key = [p[0], p[1], q[0], q[1], t, nx, ny].join('|');
    if (rec.hingeBevelKey !== key) {
      rec.hingeBevelKey = key;
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setIndex(indices);
      geom.computeBoundingSphere();
      const old = mesh.geometry;
      mesh.geometry = geom;
      if (old && typeof old.dispose === 'function') {
        try { old.dispose(); } catch { /* ignore */ }
      }
    }
    const sideColor = state.colors && state.colors.side ? state.colors.side : '#00AA55';
    if (mesh.material && mesh.material.color) mesh.material.color.set(sideColor);
    mesh.visible = true;
  }

  function updatePartGeometry(rec, part, thickness, colors, state) {
    const rings = Array.isArray(part.rings) ? part.rings : [];
    const safeColors = colors && typeof colors === 'object' ? colors : {};
    const colorsKey = `${safeColors.a || ''}|${safeColors.b || ''}|${safeColors.side || ''}`;
    const ringSignature = ringPositionsSignature(rings);
    const ringsChanged = rec.ringsRef !== rings || rec.ringSignature !== ringSignature;
    const colorsChanged = rec.colorsKey !== colorsKey;
    // 图纸模式所有零件展平，不产生厚度避让斜切；只有 3D（装配/动画）才切角。
    const hingeCut3d = currentView === '3d';
    const bevelRimSegments = hingeCut3d ? hingeBevelSegments(state, part, thickness) : [];
    const ownedOmitSegments = hingeCut3d ? hingeOmitSegments(state, part, thickness) : [];
    const bevelRimKey = JSON.stringify({ bevelRimSegments, ownedOmitSegments });
    rec.hingeBevelSegments = bevelRimSegments;
    rec.hingeOmitSegments = ownedOmitSegments;
    if (ringsChanged || colorsChanged) {
      rec.ringsRef = rings;
      rec.ringSignature = ringSignature;
      rec.colorsKey = colorsKey;
      const sheetGeom = safeBuild('sheet', () => geometryFromSheet(rings, safeColors));
      if (sheetGeom) setGeometry(rec.sheetMesh, sheetGeom);
      if (ringsChanged) {
        rec.edgeIdSet = null;
        rec.highlightKey = null;
        ribbonGeomDirty = true; // ribbon 依赖 rings
      }
    }

    // 厚度会影响 ribbon 的 z 抬升量
    if (rec.ribbonThickness !== thickness) {
      rec.ribbonThickness = thickness;
      ribbonGeomDirty = true;
    }

    // 厚度实体：globalThickness > 0 时显示并隐藏 sheet
    if (thickness > 0) {
      if (ringsChanged || colorsChanged || rec.thickThickness !== thickness || rec.thickBevelRimKey !== bevelRimKey) {
        rec.thickThickness = thickness;
        rec.thickBevelRimKey = bevelRimKey;
        rec.thickBaseSoup = buildThicknessSoup(rings, thickness, safeColors, {
          bevelRimSegments,
          omitRimSegments: ownedOmitSegments,
          bevelAngleDeg: 10,
        });
        const thickGeom = rec.thickBaseSoup
          ? geometryFromTriangleSoup(rec.thickBaseSoup)
          : null;
        if (thickGeom) setGeometry(rec.thickMesh, thickGeom);
        ribbonGeomDirty = true; // outline 依赖 thickMesh 几何
      }
      rec.thickMesh.visible = hasPosition(rec.thickMesh);
      rec.sheetMesh.visible = false;
    } else {
      rec.thickThickness = -1;
      rec.thickBaseSoup = null;
      rec.thickMesh.visible = false;
      rec.sheetMesh.visible = hasPosition(rec.sheetMesh);
    }

    // edgeIds 缓存（用于单条线强调 / 拾取归属）
    const edgeIds = Array.isArray(part.edgeIds) ? part.edgeIds : [];
    if (rec.edgeIdsRef !== edgeIds) {
      rec.edgeIdsRef = edgeIds;
      rec.edgeIdSet = new Set(edgeIds);
    } else if (!rec.edgeIdSet) {
      rec.edgeIdSet = new Set(edgeIds);
    }

    // 法线箭头随轮廓/厚度变化重建（与几何重建同节奏）
    if (rec.normalRingsRef !== rings || rec.normalRingSignature !== ringSignature || rec.normalThickness !== thickness) {
      rec.normalRingsRef = rings;
      rec.normalRingSignature = ringSignature;
      rec.normalThickness = thickness;
      updateNormalArrow(rec, part, thickness);
    }
  }

  /* ---------------------------- 快照姿态动画 ---------------------------- */

  const SNAPSHOT_IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  let snapshotAnim = null;

  /** 用四元数插值自由零件的世界矩阵；null 视为单位矩阵。 */
  function interpolateSnapshotFreeMatrix(startValue, endValue, t) {
    const a = Array.isArray(startValue) && startValue.length === 16 ? startValue : SNAPSHOT_IDENTITY;
    const b = Array.isArray(endValue) && endValue.length === 16 ? endValue : SNAPSHOT_IDENTITY;
    const ma = new THREE.Matrix4().fromArray(a);
    const mb = new THREE.Matrix4().fromArray(b);
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    const sa = new THREE.Vector3();
    const sb = new THREE.Vector3();
    ma.decompose(pa, qa, sa);
    mb.decompose(pb, qb, sb);
    const p = pa.clone().lerp(pb, t);
    const q = qa.clone().slerp(qb, t);
    const s = sa.clone().lerp(sb, t);
    return new THREE.Matrix4().compose(p, q, s).toArray();
  }

  function restoreSnapshotMatrices() {
    if (!currentState) return;
    const thickness = Math.max(0, Number(currentState.globalThickness) || 0);
    refreshMatrices(currentState, thickness);
    for (const rec of partRecords.values()) {
      updatePartMatrix(rec, matricesCache[rec.id]);
      if (currentState.parts && currentState.parts[rec.id]) updateHingeAxisOffset(rec, currentState);
    }
    ribbonGeomDirty = true;
    requestRender();
  }

  function cancelSnapshotAnimation() {
    if (!snapshotAnim) return;
    if (snapshotAnim.rafId) {
      try { cancelAnimationFrame(snapshotAnim.rafId); } catch { /* 忽略 */ }
    }
    const resolve = snapshotAnim.resolve;
    snapshotAnim = null;
    restoreSnapshotMatrices();
    if (typeof resolve === 'function') resolve(false);
  }

  /**
   * 1s 姿态过渡：targetPoses = { partId: { foldStep, freeMatrix } }。
   * 只做渲染层矩阵插值，结束后由 UI 调 store.applySnapshotPose 写入最终姿态。
   */
  function ensureTimelineHighlight() {
    if (timelineHighlightHelper) return timelineHighlightHelper;
    try {
      timelineHighlightHelper = new THREE.Box3Helper(new THREE.Box3(), 0xFF6B00);
      const material = timelineHighlightHelper.material;
      material.transparent = true;
      material.opacity = 0.96;
      material.linewidth = 2;
      material.depthTest = false;
      timelineHighlightHelper.renderOrder = 60;
      timelineHighlightHelper.visible = false;
      scene.add(timelineHighlightHelper);
    } catch {
      timelineHighlightHelper = null;
    }
    return timelineHighlightHelper;
  }

  function updateTimelineHighlight() {
    const helper = ensureTimelineHighlight();
    if (!helper) return;
    if (captureClean || alignMode || !timelineHighlightRootId || currentView !== '3d' || !currentState) {
      helper.visible = false;
      return;
    }
    const parts = currentState.parts || {};
    const ids = [];
    const walk = (id) => {
      const part = parts[id];
      if (!part) return;
      ids.push(id);
      for (const child of Array.isArray(part.childrenIds) ? part.childrenIds : []) walk(child);
    };
    walk(timelineHighlightRootId);
    const box = new THREE.Box3();
    for (const id of ids) {
      const rec = partRecords.get(id);
      if (!rec || !rec.group || !rec.group.visible) continue;
      box.expandByObject(rec.group);
    }
    if (box.isEmpty()) {
      helper.visible = false;
      return;
    }
    helper.box.copy(box);
    helper.updateMatrixWorld(true);
    helper.visible = true;
  }

  function setTimelineHighlightRoot(rootId) {
    const next = typeof rootId === 'string' && rootId ? rootId : null;
    if (timelineHighlightRootId === next) return;
    timelineHighlightRootId = next;
    updateTimelineHighlight();
    requestRender();
  }

  /** 步骤编辑用：限制舞台上的根装配组；传 null 取消限制。 */
  function setStageRootIds(rootIds) {
    stageRootIdsOverride = Array.isArray(rootIds) ? new Set(rootIds) : null;
    if (!currentState) return false;
    lastSyncedState = null;
    sync(currentState);
    requestRender();
    return true;
  }

  /**
   * 预览时间轴某一时刻：只更新场景矩阵/相机，不写 store。
   * 用于播放和拖动播放头；松手/暂停后由 UI 调 store.applyTimelineTime 写回。
   */
  function showTimelineFrame(timeline, time) {
    if (disposed || currentView !== '3d' || !currentState) return null;
    const frame = sampleTimeline(timeline, time, currentState);
    if (!frame) return null;
    const parts = { ...currentState.parts };
    for (const id of Object.keys(frame.parts)) {
      if (!parts[id]) continue;
      parts[id] = { ...parts[id], ...frame.parts[id] };
    }
    const frameState = { ...currentState, parts };
    const thickness = Math.max(0, Number(frameState.globalThickness) || 0);
    let matrices = null;
    let avoided = null;
    try {
      const result = computeMatrices(frameState, thickness);
      matrices = applyWorldOffset(result.matrices || {}, frameState);
      avoided = result.avoided || {};
    } catch {
      return null;
    }
    matricesCache = matrices;
    avoidedCache = avoided;
    for (const rec of partRecords.values()) {
      updatePartMatrix(rec, matrices[rec.id]);
      if (frameState.parts[rec.id]) updateHingeAxisOffset(rec, frameState);
    }
    ribbonGeomDirty = true;
    updateTimelineHighlight();
    timelineVisibilityOverride = frame.visibility && typeof frame.visibility === 'object'
      ? frame.visibility
      : null;
    timelineOpacityOverride = frame.opacity && typeof frame.opacity === 'object'
      ? frame.opacity
      : null;
    if (frame.visibility) {
      for (const rec of partRecords.values()) {
        const rootId = partRootIdFor(frameState.parts, rec.id);
        if (Object.prototype.hasOwnProperty.call(frame.visibility, rootId)) {
          rec.group.visible = frame.visibility[rootId] !== false;
        }
      }
    }
    // 可见性与淡入淡出改动会影响选中手柄与父/子骨架等独立 overlay，必须在预览后立即重算。
    updatePartAppearance(currentState);
    // 姿态/可见性变化后立即重建边线 ribbon，避免快速拖动时部分边线仍停在上一帧。
    settleRibbons();
    // 贴图覆盖层是独立材质/几何：也必须跟随当前时间点的可见性、透明度与排版状态，
    // 否则贴图模式的步骤预览/导出仍停留在上次 applyState 的画面（不淡入、错面）。
    updateTextureOverlays(currentState);
    updateFreeGizmo();
    updateParentChildOverlay();
    updateHingeDialState();
    if (frame.camera) {
      cam3.theta = frame.camera.theta;
      cam3.phi = frame.camera.phi;
      cam3.radius = cameraActualRadius(frame.camera.radius);
      cam3.target.set(frame.camera.target[0], frame.camera.target[1], frame.camera.target[2]);
      cam3.initialized = true;
      updateCamera();
    }
    requestRender();
    return frame;
  }

  /** 立即恢复 3D 镜头姿态（模式切换用，不做缓动）。 */
  function setCameraPose(pose) {
    if (disposed || currentView !== '3d' || !pose) return false;
    const theta = Number(pose.theta);
    const phi = Number(pose.phi);
    const radius = Number(pose.radius);
    const target = Array.isArray(pose.target) ? pose.target.map(Number) : null;
    if (!Number.isFinite(theta) || !Number.isFinite(phi) || !Number.isFinite(radius)) return false;
    if (!(radius > 0) || !target || target.length !== 3 || !target.every((v) => Number.isFinite(v))) return false;
    cancelViewTween();
    cam3.theta = theta;
    cam3.phi = Math.min(Math.PI, Math.max(0, phi));
    cam3.radius = cameraActualRadius(radius);
    cam3.target.set(target[0], target[1], target[2]);
    if (typeof pose.ortho === 'boolean') cam3.ortho = pose.ortho;
    cam3.initialized = true;
    updateCamera();
    requestRender();
    return true;
  }

  /** 把镜头半径统一按 50° 参考 FOV 归一化保存；显示/拾取时换算回当前 FOV 的实际距离。 */
  function cameraDollyFactor(fovValue = persp.fov) {
    const fov = clamp(Number(fovValue) || persp.fov, MIN_CAMERA_FOV, MAX_CAMERA_FOV);
    return Math.tan((DEFAULT_CAMERA_FOV * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
  }

  function cameraActualRadius(storedRadius) {
    return Math.max(1e-5, Number(storedRadius) || 0) * cameraDollyFactor(persp.fov);
  }

  function cameraStoredRadius(actualRadius = cam3.radius) {
    return Math.max(1e-5, Number(actualRadius) || 0) / cameraDollyFactor(persp.fov);
  }

  /** 3D 透视相机视野（垂直 FOV，度）；项目级静态相机参数，不写入镜头关键帧。 */
  function getCameraFov() {
    return persp.fov;
  }

  function setCameraFov(value) {
    if (disposed) return null;
    const fov = clamp(Number(value), MIN_CAMERA_FOV, MAX_CAMERA_FOV);
    if (!Number.isFinite(fov)) return persp.fov;
    if (Math.abs(persp.fov - fov) < 1e-6) return persp.fov;
    const previousFactor = cameraDollyFactor(persp.fov);
    persp.fov = fov;
    persp.updateProjectionMatrix();
    // 改变镜头视野时保持归一化半径不变：等效于按 tan(old/2)/tan(new/2) 同步 dolly。
    if (Number.isFinite(cam3.radius) && cam3.radius > 0) {
      cam3.radius = Math.max(1e-5, cam3.radius * (cameraDollyFactor(fov) / previousFactor));
    }
    if (currentView === '3d') updateCamera();
    requestRender();
    return fov;
  }

  /** 当前 3D 镜头姿态：方向、缩放和观察目标。 */
  function getCameraPose() {
    if (disposed) return null;
    return {
      theta: cam3.theta,
      phi: cam3.phi,
      radius: cameraStoredRadius(),
      target: [cam3.target.x, cam3.target.y, cam3.target.z],
      ortho: !!cam3.ortho,
    };
  }

  function normalizeSnapshotCameraPose(value) {
    if (!value || typeof value !== 'object') return null;
    const theta = Number(value.theta);
    const phi = Number(value.phi);
    const radius = Number(value.radius);
    const rawTarget = Array.isArray(value.target) ? value.target : null;
    const target = rawTarget ? rawTarget.map((v) => Number(v)) : null;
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

  function playSnapshotPose(targetPoses, duration = 1000, cameraPose = null) {
    if (disposed || currentView !== '3d' || !currentState || !targetPoses) return Promise.resolve(false);
    cancelSnapshotAnimation();
    cancelViewTween();
    const state = currentState;
    const thickness = Math.max(0, Number(state.globalThickness) || 0);
    const endCamera = normalizeSnapshotCameraPose(cameraPose);
    if (endCamera) endCamera.radius = cameraActualRadius(endCamera.radius);
    const startCamera = endCamera
      ? {
          theta: cam3.theta,
          phi: cam3.phi,
          radius: cam3.radius,
          target: [cam3.target.x, cam3.target.y, cam3.target.z],
        }
      : null;
    let cameraDeltaTheta = 0;
    if (endCamera) {
      cameraDeltaTheta = endCamera.theta - startCamera.theta;
      while (cameraDeltaTheta > Math.PI) cameraDeltaTheta -= Math.PI * 2;
      while (cameraDeltaTheta < -Math.PI) cameraDeltaTheta += Math.PI * 2;
    }
    const targets = {};
    for (const id of Object.keys(targetPoses)) {
      const part = state.parts ? state.parts[id] : null;
      const pose = targetPoses[id];
      if (!part || !pose) continue;
      targets[id] = {
        startFold: Number(part.foldStep) || 0,
        endFold: Number(pose.foldStep) || 0,
        startFree: Array.isArray(part.freeMatrix) ? part.freeMatrix : null,
        endFree: Array.isArray(pose.freeMatrix) ? pose.freeMatrix : null,
      };
    }
    const ids = Object.keys(targets);
    if (ids.length === 0) return Promise.resolve(false);
    const startTime = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const total = Math.max(0, Number(duration) || 0);
    return new Promise((resolve) => {
      const finish = (ok) => {
        if (snapshotAnim && snapshotAnim.resolve === resolve) snapshotAnim = null;
        if (ok) requestRender();
        resolve(ok);
      };
      const drawFrame = (now) => {
        if (!snapshotAnim || snapshotAnim.resolve !== resolve) return;
        if (currentView !== '3d') {
          finish(false);
          restoreSnapshotMatrices();
          return;
        }
        const elapsed = Math.max(0, now - startTime);
        const rawT = total > 0 ? Math.min(1, elapsed / total) : 1;
        const t = rawT * rawT * (3 - 2 * rawT);
        const parts = { ...state.parts };
        for (const id of ids) {
          const part = parts[id];
          if (!part) continue;
          const target = targets[id];
          const fold = target.startFold + (target.endFold - target.startFold) * t;
          const free = interpolateSnapshotFreeMatrix(target.startFree, target.endFree, t);
          parts[id] = { ...part, foldStep: fold, freeMatrix: free };
        }
        const frameState = { ...state, parts };
        try {
          const result = computeMatrices(frameState, thickness);
          if (result) {
            matricesCache = applyWorldOffset(result.matrices || {}, frameState);
            avoidedCache = result.avoided || {};
          }
        } catch {
          /* 插值帧出错时保持上一帧，不让整条动画崩掉 */
        }
        for (const rec of partRecords.values()) {
          updatePartMatrix(rec, matricesCache[rec.id]);
          if (frameState.parts[rec.id]) updateHingeAxisOffset(rec, frameState);
        }
        if (endCamera && startCamera) {
          cam3.theta = startCamera.theta + cameraDeltaTheta * t;
          cam3.phi = startCamera.phi + (endCamera.phi - startCamera.phi) * t;
          cam3.radius = startCamera.radius + (endCamera.radius - startCamera.radius) * t;
          cam3.target.set(
            startCamera.target[0] + (endCamera.target[0] - startCamera.target[0]) * t,
            startCamera.target[1] + (endCamera.target[1] - startCamera.target[1]) * t,
            startCamera.target[2] + (endCamera.target[2] - startCamera.target[2]) * t,
          );
          cam3.initialized = true;
          updateCamera();
        }
        ribbonGeomDirty = true;
        requestRender();
        if (rawT >= 1) {
          finish(true);
          return;
        }
        snapshotAnim.rafId = requestAnimationFrame(drawFrame);
      };
      snapshotAnim = { rafId: requestAnimationFrame(drawFrame), resolve };
    });
  }

  function updatePartMatrix(rec, matrixArray) {
    let nextSig = 'identity';
    if (Array.isArray(matrixArray) && matrixArray.length === 16) {
      nextSig = matrixArray.join(',');
      rec.matrix.fromArray(matrixArray);
    } else if (matrixArray && matrixArray.length === 16) {
      const arr = Array.from(matrixArray);
      nextSig = arr.join(',');
      rec.matrix.fromArray(arr);
    } else {
      rec.matrix.identity();
    }
    // 矩阵变化（折叠/绑定/避让）会让屏幕空间 ribbon 需要按新姿态重建
    if (rec.matrixSig !== nextSig) {
      rec.matrixSig = nextSig;
      ribbonGeomDirty = true;
    }
    rec.group.matrix.copy(rec.matrix);
    rec.group.matrixWorldNeedsUpdate = true;
  }

  function updateHingeLine(rec, part, state) {
    const lineSegs = (state && state.lineSegs) || {};
    const verts = (state && state.vertices) || {};
    const edgeId = typeof part.hingeEdgeId === 'string' ? part.hingeEdgeId : null;
    const seg = edgeId ? lineSegs[edgeId] : null;
    const va = seg ? verts[seg.a] : null;
    const vb = seg ? verts[seg.b] : null;
    const pa = va ? pointXY(va.pos) : null;
    const pb = vb ? pointXY(vb.pos) : null;

    if (!edgeId || !pa || !pb) {
      const had = rec.hingeEdgeId !== null;
      rec.hingeEdgeId = null;
      rec.hingeSegRef = null;
      rec.hingePoints = null;
      rec.hingeLine.userData.edgeId = null;
      rec.hingeRibbon.userData.edgeId = null;
      rec.hingeLine.visible = false;
      rec.hingeRibbon.visible = false;
      rec.hingeCylinder.visible = false;
      setGeometry(rec.hingeLine, new THREE.BufferGeometry());
      if (had) ribbonGeomDirty = true;
      return;
    }

    const samePoint = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
    const pointsChanged =
      !Array.isArray(rec.hingePoints) ||
      !samePoint(rec.hingePoints[0], pa) ||
      !samePoint(rec.hingePoints[1], pb);
    if (rec.hingeEdgeId !== edgeId || rec.hingeSegRef !== seg || pointsChanged) {
      rec.hingeEdgeId = edgeId;
      rec.hingeSegRef = seg;
      rec.hingePoints = [pa, pb];
      // 铰链端点坐标即零件局部坐标（baseMatrix 目前为 identity，见 §3.6）
      const geom = new THREE.BufferGeometry();
      geom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([pa[0], pa[1], 0, pb[0], pb[1], 0], 3),
      );
      geom.computeBoundingSphere();
      setGeometry(rec.hingeLine, geom);
      rec.hingeLine.userData.edgeId = edgeId;
      rec.hingeRibbon.userData.edgeId = edgeId;
      ribbonGeomDirty = true;
      // 铰链边被编辑（拖整线/插点/删点）后，表盘中心不能停留在旧位置。
      if (hingeDial.visible && hingeDial.partId === rec.id && !hingeDial.dragging) {
        const midLocal = new THREE.Vector3((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2,
          Number.isFinite(rec.hingeAxisZ) ? rec.hingeAxisZ : 0);
        hingeDial.centerWorld.copy(midLocal.applyMatrix4(rec.matrix));
        layoutHingeDial();
      }
    }
    rec.hingeLine.visible = false; // 仅用于 Raycaster
  }

  /**
   * B 面副轴：avoidance 生效时子零件内部绕 z=-t 折叠，
   * 红色铰链 ribbon/拾取线/圆柱统一移到本地 z=-t，避免看起来脱轴。
   */
  function updateHingeAxisOffset(rec, state) {
    const t = Math.max(0, isNum(state && state.globalThickness) ? state.globalThickness : 0);
    const part = state && state.parts ? state.parts[rec.id] : null;
    const z = hingeControlZ(part, state, t);
    for (const obj of [rec.hingeRibbon, rec.hingeLine, rec.hingeCylinder]) {
      if (obj && obj.position && Math.abs(obj.position.z - z) > 1e-12) {
        obj.position.z = z;
        // 立即刷新矩阵，保证同帧 Raycaster 拾取也跟随显示轴
        obj.updateMatrix();
        obj.updateMatrixWorld(true);
      }
    }
    rec.hingeAxisZ = z;
  }

  /** 单条线段强调（selectedEdgeIds / hoverEdgeId 中属于该零件的边；几何由 ribbon 重建） */
  function updateHighlightLines(rec, state) {
    if (!rec.edgeIdSet) rec.edgeIdSet = new Set(rec.edgeIdsRef || []);
    const ids = [];
    const selected = Array.isArray(state && state.selectedEdgeIds) ? state.selectedEdgeIds : [];
    for (const id of selected) {
      if (rec.edgeIdSet.has(id) && ids.indexOf(id) < 0) ids.push(id);
    }
    const hoverEdge = state && state.hoverEdgeId;
    if (hoverEdge && rec.edgeIdSet.has(hoverEdge) && ids.indexOf(hoverEdge) < 0) ids.push(hoverEdge);
    const key = ids.join('|');
    if (key !== rec.highlightKey) {
      rec.highlightKey = key;
      rec.highlightIds = ids;
      ribbonGeomDirty = true;
    }
  }

  /** 2D 拾取时被隐藏零件的边/顶点（part.visible=false 或被孤立排除） */
  let hiddenEdgeIds = new Set();
  let hiddenVertexIds = new Set();
  let lastAppliedEdgeWidth = -1;
  let lastAppliedEdgeSmoothAngle = -1;

  function partEffectiveOpacity(state, part) {
    const own = part ? Number(part.opacity) : NaN;
    const base = Number.isFinite(own) ? Math.min(1, Math.max(0, own)) : 1;
    if (!part || !timelineOpacityOverride || !state || !state.parts) return base;
    const rootId = partRootIdFor(state.parts, part.id);
    const value = timelineOpacityOverride[rootId];
    if (typeof value !== 'number' || !Number.isFinite(value)) return base;
    return base * Math.min(1, Math.max(0, value));
  }

  /** 时间轴预览时当前根组的透明度系数（1 = 不覆盖）。 */
  function timelineOpacityFactor(state, partId) {
    if (!timelineOpacityOverride || !state || !state.parts) return 1;
    const value = timelineOpacityOverride[partRootIdFor(state.parts, partId)];
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : 1;
  }

  /** 透明零件的专用材质：仅正面 + 不写深度，避免 A/B 背面混色并允许看穿到后方零件。 */
  function ensurePartTransparentMaterial(rec) {
    if (rec.transparentMat) return rec.transparentMat;
    rec.transparentMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 1,
      depthTest: true,
      depthWrite: false,
    });
    return rec.transparentMat;
  }

  /** 时间轴/步骤淡入专用材质：透明但保留深度写入，避免背面边线穿透。 */
  function ensurePartFadeMaterial(rec) {
    if (rec.fadeMat) return rec.fadeMat;
    rec.fadeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 1,
      depthTest: true,
      depthWrite: true,
    });
    return rec.fadeMat;
  }

  /**
   * 统一刷新零件外观：
   *  - part.visible / isolate → group.visible
   *  - assignHinge 模式 → 非选中零件整体半透明
   *  - 边线颜色/宽度（ribbon 材质）、遮挡 x-ray 透明度
   *  - 铰链红线 / 选中零件的铰链圆柱
   *  - 法线箭头只显示「选中零件 + 直接父零件」
   *  - 拾取过滤集合（隐藏零件不参与 2D 拾取）
   */
  /** 对齐模式：生成侧面拾取代理；每个边生成一个四边形，颜色按面对应。 */
  function rebuildFaceSides(rec, part, state) {
    const faceProxyActive = alignMode || referencePickMode || !!gizmoReferenceFace;
    if (!faceProxyActive || !rec.faceSide || !part || !rec.ringsRef || !Array.isArray(rec.ringsRef)) return;
    const thickness = Math.max(0, Number(state.globalThickness) || 0);
    if (rec.faceSideRingsRef === rec.ringsRef && rec.faceSideThickness === thickness) return;
    rec.faceSideRingsRef = rec.ringsRef;
    rec.faceSideThickness = thickness;
    const positions = [];
    const colors = [];
    const indices = [];
    const triKeys = [];
    const ranges = new Map();
    const sideColor = new THREE.Color(FACE_PICK_SIDE);
    if (thickness > 0) {
      for (let ringIndex = 0; ringIndex < rec.ringsRef.length; ringIndex += 1) {
        const ring = rec.ringsRef[ringIndex];
        if (!Array.isArray(ring) || ring.length < 2) continue;
        for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
          const a = pointXY(ring[edgeIndex]);
          const b = pointXY(ring[(edgeIndex + 1) % ring.length]);
          if (!a || !b) continue;
          const key = `s:${ringIndex}:${edgeIndex}`;
          const base = positions.length / 3;
          const coords = [
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], -thickness],
            [a[0], a[1], -thickness],
          ];
          for (const p of coords) positions.push(p[0], p[1], p[2]);
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          triKeys.push(key, key);
          ranges.set(key, { start: base * 3, count: coords.length * 3 });
          for (let i = 0; i < coords.length; i += 1) colors.push(sideColor.r, sideColor.g, sideColor.b);
        }
      }
    }
    const oldGeom = rec.faceSide.geometry;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geom.setIndex(indices);
    geom.computeBoundingSphere();
    rec.faceSide.geometry = geom;
    rec.faceSide.visible = (alignMode || referencePickMode || !!gizmoReferenceFace) && rec.group.visible && indices.length > 0;
    rec.faceSide.userData = { kind: 'faceSide', partId: rec.id, sideFaceKeys: triKeys };
    rec.faceSideSideRanges = ranges;
    if (oldGeom && typeof oldGeom.dispose === 'function') {
      try { oldGeom.dispose(); } catch { /* ignore */ }
    }
  }

  /** 对齐模式：从零件环生成 A/B 面代理（只取两张面片，供选面/高亮）。 */
  function rebuildFaceProxies(rec, part, state) {
    const faceProxyActive = alignMode || referencePickMode || !!gizmoReferenceFace;
    if (!faceProxyActive || !part || !rec.ringsRef || !Array.isArray(rec.ringsRef)) return;
    rebuildFaceSides(rec, part, state);
    const thickness = Math.max(0, Number(state.globalThickness) || 0);
    if (rec.faceRingsRef === rec.ringsRef && rec.faceThickness === thickness) return;
    rec.faceRingsRef = rec.ringsRef;
    rec.faceThickness = thickness;
    let sheet = null;
    try {
      sheet = buildSheetGeometry(rec.ringsRef, state.colors || {});
    } catch {
      sheet = null;
    }
    if (!sheet || !Array.isArray(sheet.positions) || sheet.positions.length === 0 || !Array.isArray(sheet.indices)) {
      setGeometry(rec.faceA, new THREE.BufferGeometry());
      setGeometry(rec.faceB, new THREE.BufferGeometry());
      return;
    }
    const count = sheet.positions.length / 6;
    const half = sheet.indices.length / 2;
    if (!(count > 0) || half < 3) {
      setGeometry(rec.faceA, new THREE.BufferGeometry());
      setGeometry(rec.faceB, new THREE.BufferGeometry());
      return;
    }
    const eps = Math.max(1e-5, contentSize * 1e-5);
    const zA = thickness > 0 ? 0 : eps;
    const zB = thickness > 0 ? -thickness : -eps;
    const aPos = [];
    const bPos = [];
    for (let i = 0; i < count; i += 1) {
      aPos.push(sheet.positions[i * 3], sheet.positions[i * 3 + 1], zA);
      const j = (count + i) * 3;
      bPos.push(sheet.positions[j], sheet.positions[j + 1], zB);
    }
    // sheet A cap faces +Z, B cap faces -Z
    const aIdx = [];
    for (let i = 0; i < half; i += 1) aIdx.push(sheet.indices[i]);
    const bIdx = [];
    for (let i = half; i < sheet.indices.length; i += 3) {
      bIdx.push(sheet.indices[i] - count, sheet.indices[i + 2] - count, sheet.indices[i + 1] - count);
    }
    const aGeom = new THREE.BufferGeometry();
    aGeom.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3));
    aGeom.setIndex(aIdx);
    aGeom.computeBoundingSphere();
    const bGeom = new THREE.BufferGeometry();
    bGeom.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
    bGeom.setIndex(bIdx);
    bGeom.computeBoundingSphere();
    setGeometry(rec.faceA, aGeom);
    setGeometry(rec.faceB, bGeom);
    rebuildFaceSides(rec, part, state);
  }

  function partRootId(partId) {
    if (!currentState || !currentState.parts) return partId;
    let id = partId;
    const seen = new Set();
    while (id && currentState.parts[id] && !seen.has(id)) {
      seen.add(id);
      const parent = currentState.parts[id].parentId;
      if (typeof parent !== 'string' || !parent || !currentState.parts[parent]) return id;
      id = parent;
    }
    return id;
  }

  function faceMatches(face, partId, kind) {
    return !!(face && face.partId === partId && face.face === kind);
  }

  function updateFaceAppearance(rec) {
    const faceOverlay = alignMode || referencePickMode || !!gizmoReferenceFace;
    if (!faceOverlay || !rec.faceA || !rec.faceB) {
      if (rec.faceA) rec.faceA.visible = false;
      if (rec.faceB) rec.faceB.visible = false;
      if (rec.faceSide) rec.faceSide.visible = false;
      return;
    }
    const visible = rec.group.visible;
    rec.faceA.visible = visible;
    rec.faceB.visible = visible;
    if (rec.faceSide) rec.faceSide.visible = visible && rec.faceSide.geometry && rec.faceSide.geometry.index;
    const apply = (mesh, kind) => {
      if (!mesh) return;
      let color = FACE_PICK_HOVER;
      let opacity = 0;
      if (faceMatches(alignFirstFace, rec.id, kind)) {
        color = FACE_PICK_FIRST;
        opacity = 0.55;
      } else if (faceMatches(alignSecondFace, rec.id, kind)) {
        color = FACE_PICK_SECOND;
        opacity = 0.5;
      } else if (faceMatches(alignHover, rec.id, kind)) {
        const invalid = !!(alignMode && alignFirstFace && partRootId(alignFirstFace.partId) === partRootId(rec.id));
        color = invalid ? FACE_PICK_INVALID : FACE_PICK_HOVER;
        opacity = invalid ? 0.22 : 0.28;
      } else if (faceMatches(gizmoReferenceFace, rec.id, kind)) {
        color = FACE_PICK_REFERENCE;
        opacity = 0.5;
      }
      if (mesh.material) {
        mesh.material.color.setHex(color);
        mesh.material.opacity = opacity;
      }
    };
    apply(rec.faceA, 'a');
    apply(rec.faceB, 'b');
    if (rec.faceSide && rec.faceSideSideRanges && rec.faceSideSideRanges.size > 0) {
      const geom = rec.faceSide.geometry;
      const attr = geom && geom.attributes ? geom.attributes.color : null;
      if (attr && attr.array) {
        const rgb = new THREE.Color(FACE_PICK_SIDE);
        for (const [key, range] of rec.faceSideSideRanges) {
          let color = FACE_PICK_SIDE;
          if (faceMatches(alignFirstFace, rec.id, key)) color = FACE_PICK_FIRST;
          else if (faceMatches(alignSecondFace, rec.id, key)) color = FACE_PICK_SECOND;
          else if (faceMatches(alignHover, rec.id, key)) {
            const invalid = !!(alignMode && alignFirstFace && partRootId(alignFirstFace.partId) === partRootId(rec.id));
            color = invalid ? FACE_PICK_INVALID : FACE_PICK_HOVER;
          } else if (faceMatches(gizmoReferenceFace, rec.id, key)) {
            color = FACE_PICK_REFERENCE;
          }
          rgb.setHex(color);
          for (let i = 0; i < range.count; i += 3) {
            const at = range.start + i;
            if (at + 2 < attr.array.length) {
              attr.array[at] = rgb.r;
              attr.array[at + 1] = rgb.g;
              attr.array[at + 2] = rgb.b;
            }
          }
        }
        attr.needsUpdate = true;
      }
    }
  }

  function updateAllFaceAppearances() {
    for (const rec of partRecords.values()) updateFaceAppearance(rec);
  }

  /** 进入/退出对齐面板的选面模式。 */
  function setAlignMode(active) {
    const next = active === true;
    if (alignMode === next) return;
    alignMode = next;
    alignHover = null;
    if (!next) {
      alignFirstFace = null;
      alignSecondFace = null;
    }
    if (freeGizmo.group) {
      freeGizmo.visible = false;
      freeGizmo.partId = null;
      freeGizmo.group.visible = false;
      updateFreeGuideLine();
    }
    hideHingeDial();
    canvas.style.cursor = next ? 'default' : '';
    if (currentState) updatePartAppearance(currentState);
    updateFreeGizmo();
    updateParentChildOverlay();
    updateTimelineHighlight();
    requestRender();
  }

  /** 由 App 同步基准面/目标面高亮（选面模式内部只负责 hover）。 */
  function setAlignFaces(first, second) {
    alignFirstFace = first && typeof first.partId === 'string'
      ? { partId: first.partId, face: typeof first.face === 'string' ? first.face : 'a' }
      : null;
    alignSecondFace = second && typeof second.partId === 'string'
      ? { partId: second.partId, face: typeof second.face === 'string' ? second.face : 'a' }
      : null;
    updateAllFaceAppearances();
    requestRender();
  }

  function alignFaceTargets() {
    const targets = [];
    for (const rec of partRecords.values()) {
      if (!rec.group.visible) continue;
      if (rec.faceA && rec.faceA.visible) targets.push(rec.faceA);
      if (rec.faceB && rec.faceB.visible) targets.push(rec.faceB);
      if (rec.faceSide && rec.faceSide.visible) targets.push(rec.faceSide);
    }
    return targets;
  }

  function pickAlignFace(ev) {
    if (!(alignMode || referencePickMode) || !updateRaycasterFromEvent(ev)) return null;
    const targets = alignFaceTargets();
    if (targets.length === 0) return null;
    // 同时拾取零件本体，避免隔着前面的零件选中被遮挡的背面。
    const occluders = [];
    for (const rec of partRecords.values()) {
      if (!rec.group.visible) continue;
      if (rec.sheetMesh && rec.sheetMesh.visible && hasPosition(rec.sheetMesh)) occluders.push(rec.sheetMesh);
      if (rec.thickMesh && rec.thickMesh.visible && hasPosition(rec.thickMesh)) occluders.push(rec.thickMesh);
    }
    const hits = raycaster.intersectObjects(targets.concat(occluders), false);
    let faceHit = null;
    for (const hit of hits) {
      const data = hit.object && hit.object.userData;
      if (!data || !data.partId) continue;
      if (data.kind === 'face' || data.kind === 'faceSide') {
        faceHit = hit;
        break;
      }
    }
    if (!faceHit) return null;
    const tolerance = Math.max(0.05, contentSize * 1e-3);
    const occluded = hits.some(
      (hit) =>
        hit.distance < faceHit.distance - tolerance &&
        !(hit.object && hit.object.userData && (hit.object.userData.kind === 'face' || hit.object.userData.kind === 'faceSide')),
    );
    if (occluded) return null;
    const data = faceHit.object.userData;
    let face = data.face === 'b' ? 'b' : 'a';
    if (data.kind === 'faceSide') {
      const keys = Array.isArray(data.sideFaceKeys) ? data.sideFaceKeys : [];
      face = keys[faceHit.faceIndex] || null;
      if (!face) return null;
    }
    return { partId: data.partId, face };
  }

  function updateAlignHover(ev) {
    if (!(alignMode || referencePickMode)) return;
    const face = pickAlignFace(ev);
    const next = face ? { partId: face.partId, face: face.face } : null;
    const same = !!(
      (alignHover && next && alignHover.partId === next.partId && alignHover.face === next.face) ||
      (!alignHover && !next)
    );
    const invalid = !!(alignMode && next && alignFirstFace && partRootId(alignFirstFace.partId) === partRootId(next.partId));
    canvas.style.cursor = next ? (invalid ? 'not-allowed' : 'pointer') : 'default';
    if (same) return;
    alignHover = next;
    updateAllFaceAppearances();
    requestRender();
  }

  function clearAlignHover() {
    if (!(alignMode || referencePickMode) || !alignHover) return;
    alignHover = null;
    canvas.style.cursor = 'default';
    updateAllFaceAppearances();
    requestRender();
  }

  function updatePartAppearance(state) {
    if (!state) return;
    // 选中高亮色由全局设置提供：变一次就刷新共享 silhouette 材质。
    const outlineHex = (state.uiColors && state.uiColors.selection) || DEFAULT_UI_COLORS.selection;
    if (outlineHex !== lastOutlineHex) {
      lastOutlineHex = outlineHex;
      MAT.outline.color.set(outlineHex);
    }
    const selectedPartId = captureClean ? null : state.selectedPartId || null;
    const selectedIds = captureClean ? new Set() : selectedPartIdSet(state);
    const hoverPartId = captureClean ? null : state.hoverPartId || null;
    const bindParentId = captureClean ? null : state.bindParentId || null;
    const isolateIds = isolatePartIdSet(state);
    const assignMode = !captureClean && state.mode === 'assignHinge';
    const bindMode = !captureClean && isBindParentMode(state);
    const bindCandidates = bindCandidateIdSet(state);
    // 2D 临时描图：所有零件面统一使用 referenceTraceOpacity（覆盖独立 opacity）
    const traceEnabled = currentView !== '3d' && state.referenceTraceEnabled === true;
    const traceOpacity = traceEnabled
      ? Math.min(1, Math.max(0, isNum(state.referenceTraceOpacity) ? state.referenceTraceOpacity : 0.5))
      : null;
    const parts = state.parts || {};
    const segs = state.lineSegs || {};
    const edgeColor = typeof state.edgeColor === 'string' && state.edgeColor ? state.edgeColor : '#FFFFFF';
    const edgeWidth = edgeWidthOf(state);
    const occludedOpacity = edgeOccludedOpacityOf(state);
    if (edgeWidth !== lastAppliedEdgeWidth) {
      lastAppliedEdgeWidth = edgeWidth;
      ribbonGeomDirty = true;
    }
    if (edgeSmoothAngleOf(state) !== lastAppliedEdgeSmoothAngle) {
      lastAppliedEdgeSmoothAngle = edgeSmoothAngleOf(state);
      ribbonGeomDirty = true;
    }

    // 法线箭头：仅选中零件 + 选中零件的直接父零件
    const selectedPart = selectedPartId ? parts[selectedPartId] : null;
    const parentId = selectedPart && selectedPart.parentId ? selectedPart.parentId : null;
    const localHingeIds = localHingePartIds(state);

    // 选中集合变化（含多选）→ silhouette 外轮廓需要重建
    const outlineSig = Array.from(selectedIds).sort().join('|');
    if (lastOutlineSelection !== outlineSig) {
      lastOutlineSelection = outlineSig;
      ribbonGeomDirty = true;
    }

    const nextHiddenEdges = new Set();
    const nextHiddenVerts = new Set();
    const ownedVerts = new Set();
    const visibleVerts = new Set();

    for (const rec of partRecords.values()) {
      const part = parts[rec.id];
      // 有效可见性：自己可见且所有祖先可见（隐藏装配组只写根，子孙继承隐藏）。
      let partVisible = !part || isPartVisibleInTree(parts, rec.id);
      const rootIdForVisibility = partRootIdFor(parts, rec.id);
      if (timelineVisibilityOverride && Object.prototype.hasOwnProperty.call(timelineVisibilityOverride, rootIdForVisibility)) {
        partVisible = timelineVisibilityOverride[rootIdForVisibility] !== false;
      } else if (stageRootIdsOverride) {
        // 步骤编辑：舞台集合决定可见性（步骤照片不继承编辑前的 part.visible）。
        partVisible = stageRootIdsOverride.has(rootIdForVisibility);
      }
      const isolatedOut = isolateIds.size > 0 && !isolateIds.has(rec.id);
      rec.group.visible = partVisible && !isolatedOut;
      // bindParent 模式：非候选零件半透明（选中子件也 dim），合法候选正常
      const bindBlocked = bindMode && !bindCandidates.has(rec.id);
      const dimmed = bindMode ? bindBlocked : assignMode && rec.id !== selectedPartId;
      rec.dimmed = dimmed;
      rec.bindBlocked = bindBlocked;

      const selected = selectedIds.has(rec.id);
      const hovered = !selected && (rec.id === hoverPartId || rec.id === bindParentId);

      // 面片材质：透明度 < 1 时使用正面透明材质（背面剔除，避免 A/B 混色）；
      // 2D 描图模式统一用 traceOpacity；assign/bind dim 继续乘 DIM_OPACITY。
      const fadeFactor = timelineOpacityFactor(state, rec.id);
      const fading = fadeFactor > 0.001 && fadeFactor < 0.999;
      const baseOpaque = traceOpacity !== null ? traceOpacity : partEffectiveOpacity(state, parts[rec.id]);
      const opaque = dimmed ? baseOpaque * DIM_OPACITY : baseOpaque;
      let meshMat;
      if (fading && opaque > 0.001) {
        // 步骤/时间轴淡入：保留深度写入，让透明面仍能遮挡背面边线；贴图/边线共用同一个 fade 因子。
        const fadeMat = ensurePartFadeMaterial(rec);
        fadeMat.opacity = opaque;
        fadeMat.depthWrite = true;
        meshMat = fadeMat;
      } else if (opaque < 0.999) {
        // 用户静态设置的零件透明度保持原有“可看穿内部”的透明材质，不走淡入深度策略。
        const transparentMat = ensurePartTransparentMaterial(rec);
        transparentMat.opacity = opaque;
        transparentMat.depthWrite = false;
        meshMat = transparentMat;
      } else {
        meshMat = dimmed ? MAT.meshDim : MAT.mesh;
      }
      rec.sheetMesh.material = meshMat;
      rec.thickMesh.material = meshMat;
      rebuildFaceProxies(rec, parts[rec.id], state);
      updateFaceAppearance(rec);

      // 边线 ribbon：颜色来自 state.edgeColor；选中/悬停橙色高亮，宽度跟随配置
      const color = selected || hovered ? '#FF8800' : edgeColor;
      const alpha = (dimmed ? DIM_OPACITY : hovered ? 0.8 : 1) * fadeFactor;
      // 淡入时关闭 XRay，否则 xray 通道会主动把背面边线画出来。
      const xrayAlpha = fading ? 0 : (dimmed ? occludedOpacity * DIM_OPACITY : occludedOpacity) * fadeFactor;
      rec.edgeVisible.material = getRibbonMaterial(color, alpha, true);
      rec.edgeXray.material = getRibbonMaterial(color, xrayAlpha, false);
      const edgeDrawable = hasPosition(rec.edgeVisible) && rec.group.visible;
      rec.edgeVisible.visible = edgeDrawable && alpha > 0.001;
      rec.edgeXray.visible = edgeDrawable && xrayAlpha > 0.001;
      rec.highlightRibbon.material = getRibbonMaterial('#FF8800', (dimmed ? DIM_OPACITY : 1) * fadeFactor, fading);

      updateHighlightLines(rec, state);
      rec.highlightRibbon.visible =
        edgeDrawable && rec.highlightIds.length > 0 && hasPosition(rec.highlightRibbon);

      // 铰链：图纸模式所有已指定铰链的零件显示红线；3D 仅当前选中集合显示红线，
      // 选中主零件额外显示红色圆柱。
      updateHingeAxisOffset(rec, state);
      const hasHinge = !!rec.hingeEdgeId && Array.isArray(rec.hingePoints);
      rec.hingeRibbon.material = getRibbonMaterial('#FF2222', (dimmed ? DIM_OPACITY : 1) * fadeFactor, fading);
      const isHingeVisible = localHingeIds.has(rec.id);
      const showHingeLine = isHingeVisible;
      rec.hingeRibbon.visible =
        hasHinge && showHingeLine && rec.group.visible && hasPosition(rec.hingeRibbon) && !alignMode;
      rec.hingeRibbon.userData.edgeId = rec.hingeEdgeId || null;
      rec.hingeCylinder.visible =
        hasHinge &&
        rec.id === selectedPartId &&
        rec.group.visible &&
        hasPosition(rec.hingeCylinder) &&
        (currentView !== '3d' || isHingeVisible) &&
        !alignMode;

      // 法线箭头：仅选中零件 + 直接父零件（始终显示，不再有开关门控）
      const isSelectedNormal = rec.id === selectedPartId;
      const isParentNormal = !!parentId && rec.id === parentId;
      // V5：图纸模式不显示法线箭头（仅 3D）
      rec.normalArrow.visible =
        currentView === '3d' && rec.group.visible && (isSelectedNormal || isParentNormal) && !alignMode;
      if (rec.normalArrow.visible) {
        const wantColor = isSelectedNormal ? NORMAL_COLOR_SELECTED : COLORS.normal;
        if (rec.normalArrowColor !== wantColor) {
          rec.normalArrowColor = wantColor;
          rec.normalArrow.setColor(wantColor);
        }
      }

      // 选中零件的整体 silhouette 外轮廓（隐藏/孤立/半透明时隐藏）
      rec.outlineMesh.visible =
        selected &&
        rec.group.visible &&
        !dimmed &&
        hasPosition(rec.outlineMesh) &&
        !alignMode;

      // 避让箭头
      rec.avoidArrow.visible = currentView === '3d' && !!avoidedCache[rec.id] && rec.group.visible && !alignMode && !captureClean;

      // 2D 拾取过滤：隐藏零件 / bind 非候选的边与顶点不参与拾取
      const pickable = rec.group.visible && !bindBlocked;
      const edgeIds = Array.isArray(rec.edgeIdsRef) ? rec.edgeIdsRef : [];
      for (const eid of edgeIds) {
        const seg = segs[eid];
        if (seg && !nextHiddenEdges.has(eid)) {
          ownedVerts.add(seg.a);
          ownedVerts.add(seg.b);
        }
        if (!pickable) {
          nextHiddenEdges.add(eid);
        } else if (seg) {
          visibleVerts.add(seg.a);
          visibleVerts.add(seg.b);
        }
      }
    }

    for (const vid of ownedVerts) {
      if (!visibleVerts.has(vid)) nextHiddenVerts.add(vid);
    }
    hiddenEdgeIds = nextHiddenEdges;
    hiddenVertexIds = nextHiddenVerts;

    // 零件实体相交线：颜色/透明度即时更新；几何变化用签名置脏，交给 settle 重建
    if (state) {
      applyIntersectionColor();
      const interThickness = Math.max(0, isNum(state.globalThickness) ? state.globalThickness : 0);
      if (currentView === '3d' && interThickness > 0) {
        if (intersectionSignature(state) !== intersectionSig) ribbonGeomDirty = true;
      } else {
        intersectionMesh.visible = false;
        intersectionVisible = false;
      }
    }
  }

  /** 顶点位置内容签名（防止 transformReference 原地改 pos、对象引用不变导致点层不更新） */
  function ringPositionsSignature(rings) {
    if (!Array.isArray(rings)) return '0|0|0|0';
    let count = 0;
    let h1 = 0;
    let h2 = 0;
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      for (const point of ring) {
        const p = pointXY(point);
        if (!p) continue;
        count += 1;
        h1 += p[0] * 1000003 + p[1] * 1000033;
        h2 += p[0] * p[0] * 97 + p[1] * p[1] * 89;
      }
    }
    return count + '|' + h1.toFixed(6) + '|' + h2.toFixed(6) + '|' + h1 * h2;
  }

  function vertexPositionsSignature(vertices) {
    if (!vertices) return '0|0|0';
    let count = 0;
    let h1 = 0;
    let h2 = 0;
    for (const id of Object.keys(vertices)) {
      const p = vertices[id] ? pointXY(vertices[id].pos) : null;
      if (!p) continue;
      count += 1;
      h1 += p[0] * 1000003 + p[1] * 1000033;
      h2 += p[0] * p[0] * 97 + p[1] * p[1] * 89;
    }
    return count + '|' + h1.toFixed(6) + '|' + h2.toFixed(6) + '|' + h1 * h2;
  }

  /* ============================== 覆盖层同步 ============================== */

  const overlayCache = {
    vertices: null,
    parts: null,
    showGuides: null,
    selection: null,
    markId: null,
    contours: null,
    drawPoints: null,
    drawPreview: null,
    calibrationPoints: null,
    calibrationHover: null,
    calibrationMode: null,
  };

  function setLineGeometry(obj, posArray) {
    if (!obj) return;
    if (!posArray || posArray.length === 0) {
      setGeometry(obj, new THREE.BufferGeometry());
      obj.visible = false;
      return;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(posArray, 3));
    geom.computeBoundingSphere();
    setGeometry(obj, geom);
    obj.visible = true;
  }

  /**
   * 2D 顶点圆点：只画参考点（导入参考线/游离顶点）。
   * 零件顶点不再常驻画点——密集多边形会糊成一坨且拖慢渲染；
   * 可吸顶点改为「hover/吸附时才出现」的提示（DOM 橙点 / 编辑橙色圈）。
   */
  function rebuildVertexDots(state) {
    const verts = (state && state.vertices) || {};
    const segs = (state && state.lineSegs) || {};
    const owned = new Set();
    for (const part of Object.values((state && state.parts) || {})) {
      for (const edgeId of (part && part.edgeIds) || []) {
        const seg = segs[edgeId];
        if (seg) {
          owned.add(seg.a);
          owned.add(seg.b);
        }
      }
    }
    const guideList = [];
    for (const id of Object.keys(verts)) {
      if (hiddenVertexIds.has(id)) continue;
      const v = verts[id];
      const p = v ? pointXY(v.pos) : null;
      if (!p) continue;
      // 参考点判定：guide 标记优先，其次是不被任何零件引用的 loose 顶点
      const isGuide = v.guide === true || !owned.has(id);
      if (isGuide) guideList.push(p);
    }
    guideVertexDots.setPositions(guideList);
  }

  let domMarkEl = null; // 2D hover/snap 标记（DOM，避免 WebGPU/WebGL 点层位置滞后）

  function ensureDomMarkEl() {
    if (domMarkEl || typeof document === 'undefined') return domMarkEl;
    const el = document.createElement('div');
    el.className = 'pfd-mark-dot';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:absolute;left:0;top:0;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;' +
      'background:#ff8800;border:1px solid rgba(0,0,0,0.45);border-radius:50%;box-sizing:border-box;' +
      'box-shadow:0 0 0 2px rgba(255,136,0,0.28);' +
      'pointer-events:none;z-index:5;display:none;';
    container.appendChild(el);
    domMarkEl = el;
    return el;
  }

  function ensureDraftSvg() {
    if (draftSvg || typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
      return draftSvg;
    }
    try {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'pfd-draft-layer');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;overflow:hidden;display:none;';
      container.appendChild(svg);
      draftSvg = svg;
      return svg;
    } catch {
      return null;
    }
  }

  /** 2D 草稿用固定像素 SVG 描边，避免 WebGL 细线在米白背景上发虚。 */
  function updateDraftSvg() {
    const svg = ensureDraftSvg();
    if (!svg) return;
    const state = currentState;
    const active = currentView !== '3d' && state;
    const contours = active && Array.isArray(state.drawContours) ? state.drawContours : [];
    const points = active && Array.isArray(state.drawPoints) ? state.drawPoints : [];
    const openChains = active && Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
    const preview = active && Array.isArray(state.drawPreview) ? state.drawPreview : null;
    const editing = !!(state && (state.mode === 'edit' || state.mode === 'select' || state.mode === 'draw' ||
      state.mode === 'selectPoints' || state.mode === 'erase'));
    const editHover = editing && state ? state.editHover : null;
    const editSelection = editing && state ? state.editSelection : null;
    const editInsertPreview = editing && state && Array.isArray(state.editInsertPreview) ? state.editInsertPreview : null;
    const editSelectionList = editing && state && Array.isArray(state.editSelectionList) ? state.editSelectionList : [];
    const editEdgeHover = editing && state && state.editEdgeHover ? state.editEdgeHover : null;
    const editEdgeSelection = editing && state && state.editEdgeSelection ? state.editEdgeSelection : null;
    const hasPartSelection = !!(active && state && ((Array.isArray(state.selectedPartIds) && state.selectedPartIds.length > 0) ||
      (typeof state.selectedPartId === 'string' && state.selectedPartId)));
    // 选中零件时完全隐藏草图（只保留零件编辑手柄），取消选中后恢复。
    const showSketch = !hasPartSelection;
    const showEditOverlay = !hasPartSelection || (state && state.mode === 'edit');
    const guideSelected = active && state && state.showGuides !== false && Array.isArray(state.selectedGuideVertexIds)
      ? state.selectedGuideVertexIds
      : [];
    const draftInfo = active && state ? state.draftInfo : null;
    const rings = draftInfo && Array.isArray(draftInfo.rings) ? draftInfo.rings : [];
    const openPoints = draftInfo && Array.isArray(draftInfo.openPoints) ? draftInfo.openPoints : [];
    const branchPoints = draftInfo && Array.isArray(draftInfo.branchPoints) ? draftInfo.branchPoints : [];
    const ringGuideIds = new Set(draftInfo && Array.isArray(draftInfo.ringGuideIds) ? draftInfo.ringGuideIds : []);
    const ignoredGuideIds = new Set(draftInfo && Array.isArray(draftInfo.ignoredGuideIds) ? draftInfo.ignoredGuideIds : []);
    // 自动推测的闭环：让对应参考边进入“闭环实线”高亮，和单条双击结果同款样式。
    const inferredEdgeIds = active && state && Array.isArray(state.inferredEdgeIds) ? state.inferredEdgeIds : [];
    for (const id of inferredEdgeIds) ringGuideIds.add(id);
    const baseGuideEdgeIds = draftInfo && Array.isArray(draftInfo.guideEdgeIds)
      ? draftInfo.guideEdgeIds
      : (state && state.guideSelectionStatus && Array.isArray(state.guideSelectionStatus.edgeIds)
        ? state.guideSelectionStatus.edgeIds
        : []);
    const guideEdgeIds = inferredEdgeIds.length > 0
      ? [...new Set([...baseGuideEdgeIds, ...inferredEdgeIds])]
      : baseGuideEdgeIds;
    const hasSketch = showSketch && (contours.length > 0 || points.length > 0 || openChains.length > 0);
    const hasGuideSelection = showSketch && (guideSelected.length > 0 || guideEdgeIds.length > 0);
    const hasEditOverlay = showEditOverlay && (!!editHover || !!editSelection || editSelectionList.length > 0 ||
      !!editInsertPreview || !!editEdgeHover || !!editEdgeSelection);
    if (!active || (!hasSketch && !(showSketch && preview) && !hasEditOverlay && !hasGuideSelection &&
        !(showSketch && (rings.length > 0 || openPoints.length > 0 || branchPoints.length > 0)))) {
      svg.style.display = 'none';
      draftSvgSig = '';
      return;
    }
    const camSig = `${size.w}x${size.h}:${cam2.cx.toFixed(4)},${cam2.cy.toFixed(4)},${cam2.halfH.toFixed(4)}`;
    const editPointPosition = (descriptor) => {
      if (!descriptor || !state) return null;
      if (descriptor.kind === 'draw') return (state.drawPoints || [])[descriptor.index] || null;
      if (descriptor.kind === 'contour') {
        const ring = (state.drawContours || [])[descriptor.contourIndex];
        return ring ? ring[descriptor.pointIndex] || null : null;
      }
      if (descriptor.kind === 'open') {
        const chain = (state.draftOpenChains || [])[descriptor.chainIndex];
        return chain ? chain[descriptor.pointIndex] || null : null;
      }
      if (descriptor.kind === 'vertex') {
        const vertex = state.vertices && state.vertices[descriptor.vertexId];
        return vertex && Array.isArray(vertex.pos) ? vertex.pos : null;
      }
      return null;
    };
    const uiColors = (state && state.uiColors) || DEFAULT_UI_COLORS;
    const interactionColor = uiColors.interaction || DEFAULT_UI_COLORS.interaction;
    const draftColor = uiColors.draft || DEFAULT_UI_COLORS.draft;
    const openColor = uiColors.open || DEFAULT_UI_COLORS.open;
    const branchColor = uiColors.branch || DEFAULT_UI_COLORS.branch;
    // 预览中的待生成零件编号：每个零件外环中心一个小编号（洞环不标）。
    const showPartLabels = showSketch && !!state && Array.isArray(state.inferredRings) && state.inferredRings.length > 0;
    const pendingGroups = showPartLabels && Array.isArray(state.pendingPartGroups) ? state.pendingPartGroups : [];
    const partLabels = [];
    if (pendingGroups.length > 0) {
      for (const anchor of partLabelAnchors(pendingGroups)) {
        const group = pendingGroups[anchor.index - 1];
        const outer = group && group[0];
        if (!Array.isArray(outer)) continue;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const point of outer) {
          const projected = pointXY(point);
          if (!projected) continue;
          const sp = gizmoWorldToScreen(projected[0], projected[1]);
          minX = Math.min(minX, sp.x);
          maxX = Math.max(maxX, sp.x);
          minY = Math.min(minY, sp.y);
          maxY = Math.max(maxY, sp.y);
        }
        if (!(maxX - minX >= 18 && maxY - minY >= 14)) continue;
        const screen = gizmoWorldToScreen(anchor.x, anchor.y);
        partLabels.push({ x: screen.x, y: screen.y, index: anchor.index });
      }
    }

    const dataSig = JSON.stringify([
      contours, points, openChains, preview, editHover, editSelection,
      editPointPosition(editHover), editPointPosition(editSelection),
      editInsertPreview, editSelectionList, editEdgeHover, editEdgeSelection,
      showSketch, showEditOverlay, uiColors.draft, uiColors.interaction, uiColors.open, uiColors.branch,
      editing, guideSelected, state && state.drawSnapType,
      rings, openPoints, branchPoints, [...ringGuideIds], [...ignoredGuideIds], guideEdgeIds,
      partLabels,
    ]);
    const sig = camSig + '|' + dataSig;
    if (sig === draftSvgSig) {
      svg.style.display = 'block';
      return;
    }
    draftSvgSig = sig;
    svg.style.display = 'block';
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, size.w)} ${Math.max(1, size.h)}`);
    while (svg.firstChild) svg.removeChild(svg.firstChild);


    const mkPolyline = (pts, closed, dashed, color, opacity = 1) => {
      const projected = pts
        .map((p) => pointXY(p))
        .filter(Boolean)
        .map((p) => gizmoWorldToScreen(p[0], p[1]));
      if (projected.length < 2) return;
      if (closed && projected.length > 2) projected.push(projected[0]);
      const text = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const halo = document.createElementNS(SVG_NS, 'polyline');
      halo.setAttribute('points', text);
      halo.setAttribute('fill', 'none');
      halo.setAttribute('stroke', '#FDFBF7');
      halo.setAttribute('stroke-opacity', '0.82');
      halo.setAttribute('stroke-width', '6');
      halo.setAttribute('stroke-linecap', 'round');
      halo.setAttribute('stroke-linejoin', 'round');
      if (dashed) halo.setAttribute('stroke-dasharray', '7 5');
      svg.appendChild(halo);
      const line = document.createElementNS(SVG_NS, 'polyline');
      line.setAttribute('points', text);
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', color);
      line.setAttribute('stroke-opacity', String(opacity));
      line.setAttribute('stroke-width', '3.5');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('stroke-linejoin', 'round');
      if (dashed) line.setAttribute('stroke-dasharray', '7 5');
      svg.appendChild(line);
    };

        // 边线投影/插入点统一用橙色菱形 + 白描边（区别于顶点吸附的橙色圆点）。
    const addSnapDiamond = (pos) => {
      const p = pointXY(pos);
      if (!p) return;
      const sp = gizmoWorldToScreen(p[0], p[1]);
      const diamond = document.createElementNS(SVG_NS, 'rect');
      diamond.setAttribute('x', String(sp.x - 4.2));
      diamond.setAttribute('y', String(sp.y - 4.2));
      diamond.setAttribute('width', '8.4');
      diamond.setAttribute('height', '8.4');
      diamond.setAttribute('transform', `rotate(45 ${sp.x} ${sp.y})`);
      diamond.setAttribute('fill', draftColor);
      diamond.setAttribute('stroke', '#FDFBF7');
      diamond.setAttribute('stroke-width', '1.6');
      svg.appendChild(diamond);
    };

    if (showSketch) {

    // 1) 草稿：先全部画成橘红虚线；闭环在下一层用实线覆盖。
    for (const contour of contours) mkPolyline(contour, true, true, draftColor);
    for (const chain of openChains) mkPolyline(chain, false, true, draftColor);
    mkPolyline(points, false, true, draftColor);

    // 2) 可生成的闭环：橘红实线（覆盖上面的虚线）。
    for (const ring of rings) mkPolyline(ring, true, false, draftColor);

    // 3) 橡皮筋：中性蓝虚线（交互层）。
    if (preview && points.length > 0) {
      const last = points[points.length - 1];
      mkPolyline([last, preview], false, true, interactionColor);
    }

    // 4) 草稿点：中性蓝。
    const drawDot = (pos, radius, fill, stroke, strokeWidth) => {
      const p = pointXY(pos);
      if (!p) return;
      const sp = gizmoWorldToScreen(p[0], p[1]);
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(sp.x));
      dot.setAttribute('cy', String(sp.y));
      dot.setAttribute('r', String(radius));
      dot.setAttribute('fill', fill);
      if (stroke) {
        dot.setAttribute('stroke', stroke);
        dot.setAttribute('stroke-width', String(strokeWidth || 1.5));
      }
      svg.appendChild(dot);
    };
    for (const p of points) drawDot(p, 3.6, interactionColor, '#FDFBF7', 1.5);
    for (const chain of openChains) for (const p of chain) drawDot(p, 3.6, interactionColor, '#FDFBF7', 1.5);
    for (const contour of contours) for (const p of contour) drawDot(p, 3, interactionColor, '#FDFBF7', 1.2);

    // 4.5) 参考边投影吸附：橙色菱形（与顶点吸附的橙色圆点区分）
    if (state && state.drawSnapType === 'edge' && preview) addSnapDiamond(preview);
    // 4.6) 网格吸附：空心方框，明确提示落点被网格接住
    if (state && state.drawSnapType === 'grid' && preview) {
      const sp = gizmoWorldToScreen(preview[0], preview[1]);
      const box = document.createElementNS(SVG_NS, 'rect');
      box.setAttribute('x', String(sp.x - 4));
      box.setAttribute('y', String(sp.y - 4));
      box.setAttribute('width', '8');
      box.setAttribute('height', '8');
      box.setAttribute('fill', 'none');
      box.setAttribute('stroke', draftColor);
      box.setAttribute('stroke-width', '1.6');
      svg.appendChild(box);
    }

    // 5) 参考边：进闭环实线，否则虚线；被剪掉的悬边降透明度。
    const verts = (state && state.vertices) || {};
    const segs = (state && state.lineSegs) || {};
    for (const edgeId of guideEdgeIds) {
      const seg = segs[edgeId];
      if (!seg) continue;
      const va = verts[seg.a];
      const vb = verts[seg.b];
      const a = va && pointXY(va.pos);
      const b = vb && pointXY(vb.pos);
      if (!a || !b) continue;
      const sa = gizmoWorldToScreen(a[0], a[1]);
      const sb = gizmoWorldToScreen(b[0], b[1]);
      const inRing = ringGuideIds.has(edgeId);
      const ignored = ignoredGuideIds.has(edgeId);
      const halo = document.createElementNS(SVG_NS, 'line');
      halo.setAttribute('x1', String(sa.x)); halo.setAttribute('y1', String(sa.y));
      halo.setAttribute('x2', String(sb.x)); halo.setAttribute('y2', String(sb.y));
      halo.setAttribute('stroke', '#FDFBF7'); halo.setAttribute('stroke-width', '6');
      halo.setAttribute('stroke-linecap', 'round');
      svg.appendChild(halo);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(sa.x)); line.setAttribute('y1', String(sa.y));
      line.setAttribute('x2', String(sb.x)); line.setAttribute('y2', String(sb.y));
      line.setAttribute('stroke', draftColor);
      line.setAttribute('stroke-width', inRing ? '3' : '2.6');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('stroke-opacity', ignored ? '0.5' : '1');
      if (!inRing) line.setAttribute('stroke-dasharray', '6 4');
      svg.appendChild(line);
    }

    // 6) 参考端点：选中的橙色、其余小橙点；缺陷点最后画。
    for (const id of guideSelected) {
      const vertex = verts[id];
      if (vertex && Array.isArray(vertex.pos)) drawDot(vertex.pos, 5.2, draftColor, '#FDFBF7', 2);
    }
    for (const edgeId of guideEdgeIds) {
      const seg = segs[edgeId];
      if (!seg) continue;
      for (const id of [seg.a, seg.b]) {
        if (guideSelected.includes(id)) continue;
        const vertex = verts[id];
        if (vertex && Array.isArray(vertex.pos)) drawDot(vertex.pos, 3.2, draftColor, '#FDFBF7', 1.6);
      }
    }
    // 7) 缺陷点：开放端点红色、分叉深红（画布与面板文案同源）。
    for (const p of openPoints) drawDot(p, 6.5, openColor, '#FDFBF7', 2.6);
    for (const p of branchPoints) drawDot(p, 6.5, branchColor, '#FDFBF7', 2.6);

    }

    if (showEditOverlay) {
    // 8) 编辑手柄
    const resolveEditPoint = (descriptor) => {
      if (!descriptor || !state) return null;
      if (descriptor.kind === 'draw') {
        const point = (state.drawPoints || [])[descriptor.index];
        return Array.isArray(point) ? point : null;
      }
      if (descriptor.kind === 'contour') {
        const ring = (state.drawContours || [])[descriptor.contourIndex];
        const point = ring && ring[descriptor.pointIndex];
        return Array.isArray(point) ? point : null;
      }
      if (descriptor.kind === 'open') {
        const chain = (state.draftOpenChains || [])[descriptor.chainIndex];
        const point = chain && chain[descriptor.pointIndex];
        return Array.isArray(point) ? point : null;
      }
      if (descriptor.kind === 'vertex') {
        const vertex = state.vertices && state.vertices[descriptor.vertexId];
        return vertex && Array.isArray(vertex.pos) ? vertex.pos : null;
      }
      return null;
    };
    const addEditPoint = (descriptor, radius, fill, stroke, fillOpacity = 0.32, strokeWidth = 2.2) => {
      const point = resolveEditPoint(descriptor);
      if (!point) return;
      const sp = gizmoWorldToScreen(point[0], point[1]);
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(sp.x));
      circle.setAttribute('cy', String(sp.y));
      circle.setAttribute('r', String(radius));
      circle.setAttribute('fill', fill);
      circle.setAttribute('fill-opacity', String(fillOpacity));
      circle.setAttribute('stroke', stroke);
      circle.setAttribute('stroke-width', String(strokeWidth));
      svg.appendChild(circle);
    };
    const addEdgeLine = (edge, width, opacity) => {
      if (!edge || !Array.isArray(edge.a) || !Array.isArray(edge.b)) return;
      const a = gizmoWorldToScreen(edge.a[0], edge.a[1]);
      const b = gizmoWorldToScreen(edge.b[0], edge.b[1]);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(a.x));
      line.setAttribute('y1', String(a.y));
      line.setAttribute('x2', String(b.x));
      line.setAttribute('y2', String(b.y));
      line.setAttribute('stroke', '#0057FF');
      line.setAttribute('stroke-width', String(width));
      line.setAttribute('stroke-opacity', String(opacity));
      line.setAttribute('stroke-linecap', 'round');
      svg.appendChild(line);
    };
    // 整条边的 hover / 拖动选中：让用户明确焦点是“边”而不是端点。
    addEdgeLine(editEdgeHover, 6, 0.25);
    addEdgeLine(editEdgeSelection, 7, 0.55);
    // .35 皮肤：选中点大蓝圆；hover 点是橙色圆环；插点是橙色环+中心点。
    for (const item of editSelectionList) addEditPoint(item, 11, '#0057FF', '#0057FF');
    if (editSelection && editSelectionList.length === 0) addEditPoint(editSelection, 11, '#0057FF', '#0057FF');
    if (editHover) addEditPoint(editHover, 9.5, '#FF8800', '#B86300');
    if (editInsertPreview) {
      const sp = gizmoWorldToScreen(editInsertPreview[0], editInsertPreview[1]);
      const ring = document.createElementNS(SVG_NS, 'circle');
      ring.setAttribute('cx', String(sp.x));
      ring.setAttribute('cy', String(sp.y));
      ring.setAttribute('r', '5');
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', '#FF8800');
      ring.setAttribute('stroke-width', '2');
      svg.appendChild(ring);
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(sp.x));
      dot.setAttribute('cy', String(sp.y));
      dot.setAttribute('r', '1.8');
      dot.setAttribute('fill', '#FF8800');
      svg.appendChild(dot);
    }
    }
    // 预览零件编号：放在最后，压在手柄/标注之上，便于一眼对应“会生成几个零件”。
    for (const label of partLabels) {
      const badge = document.createElementNS(SVG_NS, 'g');
      badge.setAttribute('class', 'pfd-part-order-label');
      // 白色光晕：外层柔光 + 白环，让蓝底编号在任意底色上都清楚。
      const glow = document.createElementNS(SVG_NS, 'circle');
      glow.setAttribute('cx', String(label.x));
      glow.setAttribute('cy', String(label.y));
      glow.setAttribute('r', '11.5');
      glow.setAttribute('fill', '#FDFBF7');
      glow.setAttribute('fill-opacity', '0.35');
      badge.appendChild(glow);
      const halo = document.createElementNS(SVG_NS, 'circle');
      halo.setAttribute('cx', String(label.x));
      halo.setAttribute('cy', String(label.y));
      halo.setAttribute('r', '9.8');
      halo.setAttribute('fill', '#FDFBF7');
      halo.setAttribute('fill-opacity', '0.95');
      badge.appendChild(halo);
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(label.x));
      circle.setAttribute('cy', String(label.y));
      circle.setAttribute('r', '8.2');
      circle.setAttribute('fill', interactionColor);
      badge.appendChild(circle);
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', String(label.x));
      text.setAttribute('y', String(label.y));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.setAttribute('font-size', '11');
      text.setAttribute('font-weight', '700');
      text.setAttribute('fill', '#FFFFFF');
      text.textContent = String(label.index);
      badge.appendChild(text);
      svg.appendChild(badge);
    }
  }

  function ensureMeasureSvg() {
    if (measureSvg || typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
      return measureSvg;
    }
    try {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'pfd-measure-layer');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;overflow:hidden;display:none;';
      container.appendChild(svg);
      measureSvg = svg;
      return svg;
    } catch {
      return null;
    }
  }

  /** 测量覆盖层：两点实线 + 实时长度；只显示在 2D 测量模式。 */
  function updateMeasureSvg() {
    const svg = ensureMeasureSvg();
    if (!svg) return;
    const state = currentState;
    const calibrating = !!state && state.mode === 'calibrate';
    const active = !!state && currentView !== '3d' && (state.mode === 'measure' || calibrating);
    const pointSource = calibrating ? state.calibrationPoints : state.measurePoints;
    const hoverSource = calibrating ? state.calibrationHover : state.measureHover;
    const points = active && Array.isArray(pointSource)
      ? pointSource.map((p) => pointXY(p)).filter(Boolean)
      : [];
    const hover = active && Array.isArray(hoverSource) ? pointXY(hoverSource) : null;
    if (!active || (points.length === 0 && !hover)) {
      svg.style.display = 'none';
      measureSvgSig = '';
      return;
    }
    const camSig = `${size.w}x${size.h}:${cam2.cx.toFixed(4)},${cam2.cy.toFixed(4)},${cam2.halfH.toFixed(4)}`;
    const pointSnaps = active && !calibrating && Array.isArray(state.measurePointSnaps) ? state.measurePointSnaps : [];
    const hoverSnap = active && !calibrating ? (state.measureHoverSnap || null) : null;
    const hoverEdgeId = active && !calibrating ? (state.measureHoverEdgeId || null) : null;
    const dataSig = JSON.stringify([
      state.mode,
      points,
      hover,
      pointSnaps,
      hoverSnap,
      hoverEdgeId,
      state.calibrated === true,
      state.unit || '',
    ]);
    const sig = camSig + '|' + dataSig;
    if (sig === measureSvgSig) {
      svg.style.display = 'block';
      return;
    }
    measureSvgSig = sig;
    svg.style.display = 'block';
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, size.w)} ${Math.max(1, size.h)}`);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const add = (name, attrs) => {
      const el = document.createElementNS(SVG_NS, name);
      for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null) continue;
        el.setAttribute(key, String(value));
      }
      svg.appendChild(el);
      return el;
    };
    const hoverScreen = hover ? gizmoWorldToScreen(hover[0], hover[1]) : null;
    // 边线吸附：把整条零件边线高亮成橙色，明确告诉用户吸附到了哪条边。
    if (hoverSnap === 'edge' && hoverEdgeId && hoverScreen) {
      const seg = state.lineSegs && state.lineSegs[hoverEdgeId];
      const va = seg && state.vertices ? state.vertices[seg.a] : null;
      const vb = seg && state.vertices ? state.vertices[seg.b] : null;
      const ea = va && pointXY(va.pos);
      const eb = vb && pointXY(vb.pos);
      if (ea && eb) {
        const s1 = gizmoWorldToScreen(ea[0], ea[1]);
        const s2 = gizmoWorldToScreen(eb[0], eb[1]);
        add('line', {
          x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y,
          stroke: '#FDFBF7', 'stroke-opacity': '0.95', 'stroke-width': 7, 'stroke-linecap': 'round',
        });
        add('line', {
          x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y,
          stroke: '#FF8800', 'stroke-opacity': '0.92', 'stroke-width': 3.4, 'stroke-linecap': 'round',
        });
      }
    }
    const a = points[0] || null;
    const b = points.length >= 2 ? points[1] : hover;
    const screenA = a ? gizmoWorldToScreen(a[0], a[1]) : null;
    const screenB = b ? gizmoWorldToScreen(b[0], b[1]) : null;
    if (screenA && screenB) {
      const text = `${screenA.x.toFixed(1)},${screenA.y.toFixed(1)} ${screenB.x.toFixed(1)},${screenB.y.toFixed(1)}`;
      const preview = points.length < 2;
      add('line', {
        x1: screenA.x, y1: screenA.y, x2: screenB.x, y2: screenB.y,
        stroke: '#FDFBF7', 'stroke-opacity': '0.95', 'stroke-width': 6, 'stroke-linecap': 'round',
        'stroke-dasharray': preview ? '7 5' : undefined,
      });
      add('line', {
        x1: screenA.x, y1: screenA.y, x2: screenB.x, y2: screenB.y,
        stroke: '#D8516B', 'stroke-width': 2.2, 'stroke-linecap': 'round',
        'stroke-dasharray': preview ? '7 5' : undefined,
      });
      const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const real = state.calibrated === true && state.unit === 'mm';
      const label = `${dist.toFixed(2)}${real ? ' mm' : ' u'}`;
      const dx = screenB.x - screenA.x;
      const dy = screenB.y - screenA.y;
      const len = Math.max(1e-6, Math.hypot(dx, dy));
      const midX = (screenA.x + screenB.x) / 2;
      const midY = (screenA.y + screenB.y) / 2;
      const labelX = Math.min(size.w - 34, Math.max(34, midX + (-dy / len) * 16));
      const labelY = Math.min(size.h - 14, Math.max(18, midY + (dx / len) * 16));
      add('text', {
        x: labelX, y: labelY, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        fill: '#1B254B', stroke: '#FDFBF7', 'stroke-width': 3.2,
        'paint-order': 'stroke', 'font-size': 12, 'font-weight': 700,
        'font-family': 'inherit',
      }).textContent = label;
    }
    for (const [index, sp] of [screenA, screenB].entries()) {
      if (!sp) continue;
      const snapKind = index < points.length ? pointSnaps[index] : null;
      const snapped = snapKind === 'vertex' || snapKind === 'edge' || snapKind === 'grid';
      add('circle', {
        cx: sp.x, cy: sp.y, r: 4.2,
        fill: snapped ? '#FF8800' : '#D8516B',
        stroke: '#FDFBF7',
        'stroke-width': 1.6,
      });
      if (snapKind === 'grid') {
        add('rect', {
          x: sp.x - 6, y: sp.y - 6, width: 12, height: 12,
          fill: 'none', stroke: '#FF8800', 'stroke-width': 1.6,
        });
      }
    }
    // 吸附反馈：橙色环 + 端点/边线标签；与粉色测量线区分。
    if (hover && hoverScreen) {
      if (hoverSnap === 'grid') {
        add('rect', {
          x: hoverScreen.x - 7, y: hoverScreen.y - 7, width: 14, height: 14,
          fill: 'none', stroke: '#FF8800', 'stroke-width': 2,
        });
        add('rect', {
          x: hoverScreen.x - 2, y: hoverScreen.y - 2, width: 4, height: 4,
          fill: '#FF8800',
        });
      }
      if (hoverSnap === 'vertex' || hoverSnap === 'edge' || hoverSnap === 'grid') {
        if (hoverSnap !== 'grid') {
          add('circle', {
            cx: hoverScreen.x, cy: hoverScreen.y, r: 7,
            fill: 'none', stroke: '#FF8800', 'stroke-width': 2.2,
          });
          add('circle', {
            cx: hoverScreen.x, cy: hoverScreen.y, r: 2.2, fill: '#FF8800',
          });
        }
        const snapLabel = hoverSnap === 'vertex' ? tr('端点') : hoverSnap === 'edge' ? tr('边线') : tr('网格');
        const labelX = Math.min(size.w - 20, Math.max(20, hoverScreen.x + 14));
        const labelY = Math.min(size.h - 10, Math.max(14, hoverScreen.y - 14));
        add('text', {
          x: labelX, y: labelY, 'text-anchor': 'start', 'dominant-baseline': 'middle',
          fill: '#B86300', stroke: '#FDFBF7', 'stroke-width': 3,
          'paint-order': 'stroke', 'font-size': 11, 'font-weight': 700,
          'font-family': 'inherit',
        }).textContent = snapLabel;
      }
    }
  }

  function updateDomMark() {
    const el = domMarkEl || ensureDomMarkEl();
    if (!el) return;
    if (currentView !== '2d' || !lastMarkWorld) {
      el.style.display = 'none';
      return;
    }
    const p = gizmoWorldToScreen(lastMarkWorld[0], lastMarkWorld[1]);
    el.style.display = 'block';
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
  }

  function rebuildMarkDot(state) {
    const verts = (state && state.vertices) || {};
    // hover 优先于 snap：切换工具后 snapVertexId 可能残留，不能盖住当前 hover
    const id = (state && (state.hoverVertexId || state.snapVertexId)) || null;
    const p = id && verts[id] ? pointXY(verts[id].pos) : null;
    snapDots.setPositions(p ? [p] : []);
    lastMarkId = id;
    lastMarkWorld = p ? [p[0], p[1]] : null;
    overlayCache.markId = id;
    updateDomMark();
  }

  function rebuildContourLines(contours) {
    const pos = [];
    if (Array.isArray(contours)) {
      for (const contour of contours) {
        if (!Array.isArray(contour)) continue;
        const pts = contour.map(pointXY).filter(Boolean);
        for (let i = 1; i < pts.length; i++) {
          pos.push(pts[i - 1][0], pts[i - 1][1], 0, pts[i][0], pts[i][1], 0);
        }
        // 已完成的轮廓视觉闭合
        if (pts.length > 2) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          pos.push(last[0], last[1], 0, first[0], first[1], 0);
        }
      }
    }
    setLineGeometry(draft.contours, pos);
  }

  function rebuildDraftPolyline(points) {
    const pos = [];
    if (Array.isArray(points)) {
      const pts = points.map(pointXY).filter(Boolean);
      for (let i = 1; i < pts.length; i++) {
        pos.push(pts[i - 1][0], pts[i - 1][1], 0, pts[i][0], pts[i][1], 0);
      }
    }
    setLineGeometry(draft.points, pos);
  }

  function rebuildDraftPreview(state) {
    const points = Array.isArray(state && state.drawPoints) ? state.drawPoints : [];
    const preview = state && Array.isArray(state.drawPreview) ? pointXY(state.drawPreview) : null;
    const pos = [];
    if (preview && points.length > 0) {
      const last = pointXY(points[points.length - 1]);
      if (last) {
        // 末点 → 鼠标位置的“虚线”预览：用 LineBasicMaterial + 手工分段实现，
        // 避免引入契约之外的材质类型（LineDashedMaterial）。
        const dx = preview[0] - last[0];
        const dy = preview[1] - last[1];
        const len = Math.hypot(dx, dy);
        const wpp = worldPerPixel2D();
        const dash = 6 * wpp; // 6px 实线
        const step = dash + 4 * wpp; // + 4px 间隔
        if (len > 1e-9 && dash > 0) {
          for (let t = 0; t < len; t += step) {
            const t2 = Math.min(t + dash, len);
            pos.push(
              last[0] + (dx * t) / len,
              last[1] + (dy * t) / len,
              0,
              last[0] + (dx * t2) / len,
              last[1] + (dy * t2) / len,
              0,
            );
          }
        }
        if (pos.length === 0) pos.push(last[0], last[1], 0, preview[0], preview[1], 0);
      }
    }
    setLineGeometry(draft.preview, pos);
  }

  function rebuildCalibrationOverlay(state) {
    const active = currentView !== '3d' && state && state.mode === 'calibrate';
    const points = active && Array.isArray(state.calibrationPoints)
      ? state.calibrationPoints.map(pointXY).filter(Boolean)
      : [];
    const hover = active && state && Array.isArray(state.calibrationHover)
      ? pointXY(state.calibrationHover)
      : null;
    const linePoints =
      points.length >= 2 ? [points[0], points[1]] : points.length === 1 && hover ? [points[0], hover] : [];
    const pos = [];
    if (linePoints.length === 2) {
      pos.push(linePoints[0][0], linePoints[0][1], 0.03, linePoints[1][0], linePoints[1][1], 0.03);
    }
    setLineGeometry(calibrationLine, pos);
    const dots = points.slice();
    if (hover && points.length < 2) dots.push(hover);
    calibrationDots.setPositions(dots);
    // 校准预览统一由 measure SVG 绘制（白描边 + 粉色实线 + 长度），
    // 3D 覆盖层保留但隐藏，避免出现两条风格不同的预览线。
    calibrationDots.setVisible(false);
    calibrationLine.visible = false;
  }

  function syncOverlay(state) {
    if (!state) return;
    const showGuides = state.showGuides !== false;
    const vertexSig = vertexPositionsSignature(state.vertices);
    // 选中集合/选中色变化时也要重算顶点层（选中零件顶点用高亮色）。
    const selectionSig =
      Array.from(selectedPartIdSet(state)).sort().join('|') +
      '|' +
      ((state.uiColors && state.uiColors.selection) || DEFAULT_UI_COLORS.selection);
    if (
      overlayCache.vertices !== state.vertices ||
      overlayCache.parts !== state.parts ||
      overlayCache.showGuides !== showGuides ||
      overlayCache.vertexSig !== vertexSig ||
      overlayCache.selection !== selectionSig
    ) {
      overlayCache.vertices = state.vertices;
      overlayCache.parts = state.parts;
      overlayCache.showGuides = showGuides;
      overlayCache.vertexSig = vertexSig;
      overlayCache.selection = selectionSig;
      rebuildVertexDots(state);
      overlayCache.markId = undefined; // 顶点/参考线可见性变化时强制重算标记点
    }
    const markId = state.hoverVertexId || state.snapVertexId || null;
    if (overlayCache.markId !== markId) {
      rebuildMarkDot(state);
    }
    const inferredRings = Array.isArray(state.inferredRings) ? state.inferredRings : null;
    if (overlayCache.contours !== state.drawContours || overlayCache.inferredRings !== inferredRings) {
      overlayCache.contours = state.drawContours;
      overlayCache.inferredRings = inferredRings;
      // 推测出的闭环以实线预览（和已完成草图轮廓同样渲染），确认后再生成零件。
      rebuildContourLines([...(state.drawContours || []), ...(inferredRings || [])]);
    }
    if (overlayCache.drawPoints !== state.drawPoints) {
      overlayCache.drawPoints = state.drawPoints;
      rebuildDraftPolyline(state.drawPoints || []);
      rebuildDraftPreview(state);
      overlayCache.drawPreview = state.drawPreview;
    } else if (overlayCache.drawPreview !== state.drawPreview) {
      rebuildDraftPreview(state);
      overlayCache.drawPreview = state.drawPreview;
    }
    if (
      overlayCache.calibrationPoints !== state.calibrationPoints ||
      overlayCache.calibrationHover !== state.calibrationHover ||
      overlayCache.calibrationMode !== state.mode
    ) {
      overlayCache.calibrationPoints = state.calibrationPoints;
      overlayCache.calibrationHover = state.calibrationHover;
      overlayCache.calibrationMode = state.mode;
      rebuildCalibrationOverlay(state);
    }
  }

  /* ============================== 包围盒 / 相机 ============================== */

  /**
   * 计算世界包围盒（含折叠后的 z），用于相机裁剪面与 fitView。
   * 优先使用零件几何；没有零件时退回顶点（导入 SVG 尚未生成零件的场景）。
   */
  function computeBounds(state, thickness) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let hasParts = false;

    for (const rec of partRecords.values()) {
      const rings = rec.ringsRef;
      if (!Array.isArray(rings) || rings.length === 0) continue;
      let touched = false;
      const e = rec.matrix.elements;
      for (const ring of rings) {
        if (!Array.isArray(ring)) continue;
        for (const raw of ring) {
          const p = pointXY(raw);
          if (!p) continue;
          touched = true;
          const wx = e[0] * p[0] + e[4] * p[1] + e[12];
          const wy = e[1] * p[0] + e[5] * p[1] + e[13];
          const wz = e[2] * p[0] + e[6] * p[1] + e[14];
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz;
          if (wz > maxZ) maxZ = wz;
        }
      }
      if (touched) hasParts = true;
    }

    if (!hasParts) {
      const verts = (state && state.vertices) || {};
      for (const id of Object.keys(verts)) {
        const p = verts[id] ? pointXY(verts[id].pos) : null;
        if (!p) continue;
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
        if (minZ > 0) minZ = 0;
        if (maxZ < 0) maxZ = 0;
      }
    }

    // PNG 参考图：把当前仿射变换后的四角纳入 bounds（2D 且 showGuides 时）
    const refCorners = referenceImageCorners(state);
    if (refCorners) {
      for (const corner of refCorners) {
        if (corner[0] < minX) minX = corner[0];
        if (corner[0] > maxX) maxX = corner[0];
        if (corner[1] < minY) minY = corner[1];
        if (corner[1] > maxY) maxY = corner[1];
      }
      if (REFERENCE_IMG_Z < minZ) minZ = REFERENCE_IMG_Z;
      if (REFERENCE_IMG_Z > maxZ) maxZ = REFERENCE_IMG_Z;
    }

    if (minX === Infinity) {
      bounds = {
        minX: -1,
        maxX: 1,
        minY: -1,
        maxY: 1,
        minZ: -0.001,
        maxZ: 0.001,
        empty: true,
        hasParts: false,
      };
      contentSize = DEFAULT_HALF_HEIGHT * 2;
      return;
    }

    if (minZ === Infinity) {
      minZ = 0;
      maxZ = 0;
    }
    // 厚度沿局部 +Z 延伸，给 z 边界留出余量（粗略但足够相机裁剪用）
    const t = Math.max(0, thickness || 0);
    if (t > 0) {
      minZ -= t;
      maxZ += t;
    }

    bounds = {
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      empty: false,
      // 只有参考图时也视为有内容，保证导入后首次 fitView 能框住图片
      hasParts: hasParts || !!refCorners,
    };
    contentSize = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-3);
  }

  function worldPerPixel2D() {
    const h = size.h > 0 ? size.h : 1;
    return (cam2.halfH * 2) / h;
  }

  function worldPerPixel3D() {
    const h = size.h > 0 ? size.h : 1;
    if (cam3.ortho) return (ortho3d.top - ortho3d.bottom) / h;
    const fovRad = (persp.fov * Math.PI) / 180;
    return (2 * cam3.radius * Math.tan(fovRad / 2)) / h;
  }

  function clampHalfHeight(v) {
    // 只保留很小的绝对下限，避免校准到小尺寸后无法继续放大查看细节；
    // 上限仍随内容尺寸放宽，便于整体查看。
    const min = 1e-5;
    const max = Math.max(1000, contentSize * 2000);
    return clamp(v, min, max);
  }

  function clampRadius(v) {
    // 3D 同样允许远距离近距离观察；下限不再按 contentSize 的固定百分比抬高。
    const min = 1e-5;
    const max = Math.max(1000, contentSize * 2000);
    return clamp(v, min, max);
  }

  function activeCamera() {
    if (currentView !== '3d') return ortho;
    return cam3.ortho ? ortho3d : persp;
  }

  function updateCamera() {
    if (disposed) return;
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;

    if (currentView === '3d') {
      const zRange = Math.max(0.001, bounds.maxZ - bounds.minZ);
      const contentDiag = Math.hypot(
        Math.max(1e-6, bounds.maxX - bounds.minX),
        Math.max(1e-6, bounds.maxY - bounds.minY),
        zRange,
      );
      const radius = Math.max(1e-4, cam3.radius);
      const near = Math.max(radius * 0.04, 1e-6);
      const far = radius * 3 + contentDiag * 3 + 1000;

      // 球坐标绕世界 +Z 轴（Z-up）：φ 自 +Z 起算，φ=0 即在正上方俯视，
      // 因此网格（XY 平面）在 3D 中始终呈水平面、+Z 朝上。
      const sp = Math.sin(cam3.phi);
      const camPos = new THREE.Vector3(
        cam3.target.x + radius * sp * Math.cos(cam3.theta),
        cam3.target.y + radius * sp * Math.sin(cam3.theta),
        cam3.target.z + radius * Math.cos(cam3.phi),
      );
      // 接近正上方/正下方时，up 从世界 Z 平滑过渡到 ±Y，避免轴视角在
      // phi=0/π 的最后一帧突然滚转，也让随后左键拖动不会“闪一下”。
      const poleBlend = Math.min(1, Math.abs(sp) / 0.08);
      const verticalSign = Math.cos(cam3.phi) >= 0 ? 1 : -1;
      const up = new THREE.Vector3(
        0,
        poleBlend < 1 ? (1 - poleBlend) * verticalSign : 0,
        poleBlend,
      ).normalize();

      if (cam3.ortho) {
        const halfH = Math.max(1e-4, radius * Math.tan(((persp.fov * Math.PI) / 180) / 2));
        ortho3d.left = -halfH * aspect;
        ortho3d.right = halfH * aspect;
        ortho3d.top = halfH;
        ortho3d.bottom = -halfH;
        ortho3d.near = 0.01;
        ortho3d.far = Math.max(ortho3d.near + 0.5, radius * 3 + contentDiag * 3 + 1000);
        ortho3d.position.copy(camPos);
        ortho3d.up.copy(up);
        ortho3d.lookAt(cam3.target);
        ortho3d.updateProjectionMatrix();
        ortho3d.updateMatrixWorld(true);
      } else {
        persp.aspect = aspect;
        if (persp.near !== near) persp.near = near;
        if (persp.far !== far) persp.far = far;
        persp.position.copy(camPos);
        persp.up.copy(up);
        persp.lookAt(cam3.target);
        persp.updateProjectionMatrix();
        persp.updateMatrixWorld(true);
      }
    } else {
      const halfH = Math.max(1e-4, cam2.halfH);
      // 2D 用俯视正交相机；为兼顾折叠后 z 方向的范围，按内容 z 范围收紧
      // near/far，保证 ±SHEET_OFFSET 的深度精度（避免 A/B 面 z-fighting）。
      const zRange = Math.max(0.001, bounds.maxZ - bounds.minZ);
      // 法线箭头沿 +Z 伸出，2D 俯视时预留深度余量以免箭头/高亮被 near 裁掉
      const normalThickness = currentState && Number.isFinite(currentState.globalThickness)
        ? Math.max(0, currentState.globalThickness)
        : 0;
      // V5：图纸模式不显示法线箭头，故 2D 不再需要为箭头预留深度余量
      const normalPad = 0;
      const zPad = zRange * 1.5 + 0.5 + normalPad;
      const camZ = bounds.maxZ + zPad;
      const mirrored = textureViewMirror.active;
      ortho.left = mirrored ? halfH * aspect : -halfH * aspect;
      ortho.right = mirrored ? -halfH * aspect : halfH * aspect;
      ortho.top = halfH;
      ortho.bottom = -halfH;
      ortho.near = 0.05;
      ortho.far = Math.max(ortho.near + 0.5, camZ - bounds.minZ + zPad);
      const cameraX = mirrored ? 2 * textureViewMirror.axisX - cam2.cx : cam2.cx;
      ortho.position.set(cameraX, cam2.cy, camZ);
      ortho.up.set(0, 1, 0);
      ortho.lookAt(cameraX, cam2.cy, 0);
      ortho.updateProjectionMatrix();
      ortho.updateMatrixWorld(true);

      // 2D 顶点圆点的屏幕像素→世界尺寸换算
      const wpp = worldPerPixel2D();
      snapDots.setWorldPerPx(wpp);
      guideVertexDots.setWorldPerPx(wpp);
      calibrationDots.setWorldPerPx(wpp);
    }

    // 相机变化时：更新右上角轴指示，并标记屏幕空间 ribbon 需要重建
    const cam = activeCamera();
    const sig =
      currentView +
      '|' +
      size.w +
      'x' +
      size.h +
      '|' +
      cam.matrixWorld.elements.join(',') +
      '|' +
      cam.projectionMatrix.elements.join(',');
    if (sig !== camSig) {
      camSig = sig;
      ribbonGeomDirty = true;
      updateAxisGizmo();
      updateTransformGizmo();
      updateParentChildOverlay();
      updateFreeGizmo();
    }
    updateTimelineHighlight();
    settleRibbons();
    updateWorldCenterGizmo();
    if (hingeDial.visible) layoutHingeDial();
    if (currentView === '2d' && currentState) updateGrid(currentState);
  }

  function boundsSize() {
    return {
      sx: Math.max(bounds.maxX - bounds.minX, 0),
      sy: Math.max(bounds.maxY - bounds.minY, 0),
      sz: Math.max(bounds.maxZ - bounds.minZ, 0),
    };
  }

  function fitViewInternal() {
    if (currentView !== '3d') cam2Initialized = true;
    const { sx, sy, sz } = boundsSize();
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;
    const cx = bounds.empty ? 0 : (bounds.minX + bounds.maxX) / 2;
    const cy = bounds.empty ? 0 : (bounds.minY + bounds.maxY) / 2;
    const cz = bounds.empty ? 0 : (bounds.minZ + bounds.maxZ) / 2;

    if (bounds.empty) {
      if (currentView === '3d') {
        cam3.target.set(0, 0, 0);
        cam3.radius = DEFAULT_RADIUS_3D;
        if (!cam3.initialized) {
          cam3.theta = -0.75;
          cam3.phi = 1.05;
          cam3.initialized = true;
        }
      } else {
        cam2.cx = 0;
        cam2.cy = 0;
        cam2.halfH = DEFAULT_HALF_HEIGHT;
      }
      updateCamera();
      requestRender();
      return;
    }

    // 内容退化成单点时不动相机，避免极端缩放
    if (sx < 1e-6 && sy < 1e-6) return;

    if (currentView === '3d') {
      cam3.target.set(cx, cy, cz);
      cam3.radius = clampRadius(Math.max(sx, sy, sz, 1e-3) * 1.6 + Math.max(1e-3, sx * 0.15));
      if (!cam3.initialized) {
        cam3.theta = -0.75;
        cam3.phi = 1.05;
        cam3.initialized = true;
      }
    } else {
      cam2.cx = cx;
      cam2.cy = cy;
      const halfH = Math.max(sy * 0.5, sx * 0.5 / aspect, 1e-3) * 1.2;
      cam2.halfH = clampHalfHeight(halfH);
    }
    updateCamera();
    requestRender();
  }

  function fitView() {
    if (disposed) return;
    fitViewInternal();
    needInitialFit = false;
  }

  function partBounds(rec) {
    const rings = rec.ringsRef;
    if (!Array.isArray(rings) || rings.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const e = rec.matrix.elements;
    for (const ring of rings) {
      if (!Array.isArray(ring)) continue;
      for (const raw of ring) {
        const p = pointXY(raw);
        if (!p) continue;
        const wx = e[0] * p[0] + e[4] * p[1] + e[12];
        const wy = e[1] * p[0] + e[5] * p[1] + e[13];
        const wz = e[2] * p[0] + e[6] * p[1] + e[14];
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
    if (minX === Infinity) return null;
    return { minX, minY, minZ, maxX, maxY, maxZ };
  }

  function focusPart(partId) {
    if (disposed) return;
    const rec = partRecords.get(partId);
    if (!rec) {
      requestRender();
      return;
    }
    const b = partBounds(rec);
    if (!b) {
      requestRender();
      return;
    }
    const sx = Math.max(b.maxX - b.minX, 1e-3);
    const sy = Math.max(b.maxY - b.minY, 1e-3);
    const sz = Math.max(b.maxZ - b.minZ, 1e-3);
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const cz = (b.minZ + b.maxZ) / 2;

    if (currentView === '3d') {
      cam3.target.set(cx, cy, cz);
      cam3.radius = clampRadius(Math.max(sx, sy, sz, 1e-3) * 2.0 + 1);
    } else {
      cam2.cx = cx;
      cam2.cy = cy;
      cam2.halfH = clampHalfHeight(Math.max(sy * 0.5, sx * 0.5 / aspect, 1e-3) * 1.6);
    }
    updateCamera();
    needInitialFit = false;
    requestRender();
  }

  /* ============================== sync ============================== */

  let matricesCache = {};
  let avoidedCache = {};

  function identityMatrixArray() {
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }

  /**
   * 2D 图纸模式：强制「摊平顶视」——每个零件只应用 baseMatrix，
   * 忽略 foldStep、父子旋转与厚度避让偏移（数据里的 foldStep 不变）。
   */
  function flattenMatrices(state) {
    const out = {};
    const parts = (state && state.parts) || {};
    for (const id of Object.keys(parts)) {
      const part = parts[id];
      const base =
        part && Array.isArray(part.baseMatrix) && part.baseMatrix.length === 16
          ? part.baseMatrix
          : null;
      out[id] = base ? base.slice() : identityMatrixArray();
    }
    return out;
  }

  /** 项目级 3D 平移只作用于 3D 最终零件矩阵；2D flatten 不加。 */
  function applyWorldOffset(matrices, state) {
    const offset = normalizeWorldOffset(state && state.worldOffset);
    if (offset[0] === 0 && offset[1] === 0 && offset[2] === 0) return matrices;
    const t = new THREE.Matrix4().makeTranslation(offset[0], offset[1], offset[2]);
    for (const id of Object.keys(matrices)) {
      const raw = matrices[id];
      if (!Array.isArray(raw) || raw.length !== 16) continue;
      const m = new THREE.Matrix4().fromArray(raw).premultiply(t);
      matrices[id] = m.toArray();
    }
    return matrices;
  }

  function refreshMatrices(state, thickness) {
    matricesCache = {};
    avoidedCache = {};
    if (currentView === '2d') {
      // 图纸模式：摊平到基准面（不影响 3D 的真实折叠矩阵）
      matricesCache = flattenMatrices(state);
      return;
    }
    try {
      const result = computeMatrices(state, thickness);
      if (result) {
        matricesCache = applyWorldOffset(result.matrices || {}, state);
        avoidedCache = result.avoided || {};
        if (Array.isArray(result.errors) && result.errors.length > 0) {
          warnOnce('fold-errors', '折叠矩阵计算告警：' + result.errors.join('; '));
        }
      }
    } catch (err) {
      warnOnce(
        'compute-matrices',
        'computeMatrices 失败：' + (err && err.message ? err.message : String(err)),
      );
      matricesCache = {};
      avoidedCache = {};
    }
  }

  function syncParts(state, thickness) {
    const parts = (state && state.parts) || {};
    const alive = new Set();

    for (const id of partOrder) {
      const part = parts[id];
      if (!part) continue;
      alive.add(id);
      const rec = partRecords.get(id) || createPartRecord(id);
      updatePartGeometry(rec, part, thickness, state.colors, state);
      updateHingeBevel(rec, part, state, thickness);
      updatePartMatrix(rec, matricesCache[id]);
      updateHingeLine(rec, part, state);
    }

    // 清掉已删除的零件
    for (const rec of Array.from(partRecords.values())) {
      if (!alive.has(rec.id)) disposePartRecord(rec);
    }
  }

  /** 多选集合：selectedPartIds ∪ selectedPartId（去重） */
  function selectedPartIdSet(state) {
    const set = new Set();
    if (!state) return set;
    if (Array.isArray(state.selectedPartIds)) {
      for (const id of state.selectedPartIds) if (typeof id === 'string') set.add(id);
    }
    if (typeof state.selectedPartId === 'string' && state.selectedPartId) set.add(state.selectedPartId);
    return set;
  }

  /** 孤立集合：isolatePartIds ∪ isolatePartId（兼容单选字段） */
  function isolatePartIdSet(state) {
    const set = new Set();
    if (!state) return set;
    if (Array.isArray(state.isolatePartIds)) {
      for (const id of state.isolatePartIds) if (typeof id === 'string') set.add(id);
    }
    if (typeof state.isolatePartId === 'string' && state.isolatePartId) set.add(state.isolatePartId);
    return set;
  }

  function bindCandidateIdSet(state) {
    const set = new Set();
    if (state && Array.isArray(state.bindCandidateIds)) {
      for (const id of state.bindCandidateIds) if (typeof id === 'string') set.add(id);
    }
    return set;
  }

  function isBindParentMode(state) {
    return !!(state && state.mode === 'bindParent');
  }

  /** 拾取/折叠拖拽可用性：可见、未被孤立排除、bindParent 模式下必须是合法候选 */
  function isPartPickable(state, partId) {
    if (!state) return true;
    const part = state.parts ? state.parts[partId] : null;
    if (!part || !partEffectiveVisible(state, partId)) return false;
    const isolateIds = isolatePartIdSet(state);
    if (isolateIds.size > 0 && !isolateIds.has(partId)) return false;
    if (isBindParentMode(state) && !bindCandidateIdSet(state).has(partId)) return false;
    return true;
  }

  function partRootIdFor(parts, partId) {
    let id = partId;
    const seen = new Set();
    while (parts && parts[id] && parts[id].parentId && !seen.has(id)) {
      seen.add(id);
      id = parts[id].parentId;
    }
    return id;
  }

  function partEffectiveVisible(state, partId) {
    const part = state.parts ? state.parts[partId] : null;
    if (!part) return false;
    const rootId = partRootIdFor(state.parts, partId);
    if (timelineVisibilityOverride && Object.prototype.hasOwnProperty.call(timelineVisibilityOverride, rootId)) {
      if (!timelineVisibilityOverride[rootId]) return false;
    } else if (stageRootIdsOverride) {
      if (!stageRootIdsOverride.has(rootId)) return false;
    } else if (!isPartVisibleInTree(state.parts, partId)) return false;
    const isolateIds = isolatePartIdSet(state);
    if (isolateIds.size > 0 && !isolateIds.has(partId)) return false;
    return true;
  }

  /** 把一份状态整体应用到场景（2D/3D 的区别只在 refreshMatrices 的矩阵来源） */
  function applyState(state, viewChanged) {
    timelineVisibilityOverride = null;
    const thickness = Math.max(0, isNum(state.globalThickness) ? state.globalThickness : 0);
    refreshMatrices(state, thickness);
    partOrder = computePartOrder(state);

    syncParts(state, thickness);
    updateReferenceImage(state); // PNG 参考图（贴图/矩阵/可见性）
    scene.updateMatrixWorld(true); // pick 的 Raycaster 依赖 matrixWorld，不等下一帧
    syncOverlay(state);
    computeBounds(state, thickness);

    // 视图切换后的首次取景（bounds 已是最新）
    let fitted = false;
    if (viewChanged) {
      if (currentView === '3d' && !cam3.initialized) {
        fitViewInternal();
        fitted = true;
      } else if (currentView === '2d' && !cam2Initialized) {
        fitViewInternal();
        fitted = true;
      }
      if (!bounds.empty) needInitialFit = false;
    }

    // 用户一旦开始绘制，就不再自动 fitView；生成第一批零件时保持当前镜头，避免突然放大。
    if (
      state.mode === 'draw' ||
      (Array.isArray(state.drawContours) && state.drawContours.length > 0) ||
      (Array.isArray(state.drawPoints) && state.drawPoints.length > 0)
    ) {
      needInitialFit = false;
    }

    // 首次拿到内容后自动适配一次（绘制过程中不打断用户）
    if (
      !fitted &&
      needInitialFit &&
      !bounds.empty &&
      (bounds.hasParts || state.mode !== 'draw')
    ) {
      needInitialFit = false;
      fitViewInternal();
    }

    updateCamera();
    updateViewVisibility();
    updateTextureOverlays(state);
    updateGrid(state);
    updateGuideLines(state);
    settleRibbons();
    updateTransformGizmo();
    updateParentChildOverlay();
    updateFreeGizmo();
    updateHingeDialState();
    requestRender();
  }

  function applyViewState(nextView) {
    const view = nextView === '3d' ? '3d' : '2d';
    const changed = view !== currentView;
    if (!changed) {
      updateCamera();
      updateViewVisibility();
      settleRibbons();
      requestRender();
      return;
    }
    currentView = view;
    if (currentState) {
      // 视图切换必须重算矩阵并重建边线/铰链/法线，不能依赖 state 引用变化
      applyState(currentState, true);
      return;
    }
    if ((view === '2d' && !cam2Initialized) || (view === '3d' && !cam3.initialized)) fitViewInternal();
    updateCamera();
    updateViewVisibility();
    settleRibbons();
    updateTransformGizmo();
    updateParentChildOverlay();
    updateFreeGizmo();
    requestRender();
  }

  /** 设置 3D 变换手柄的局部参考面 { partId, face }；null = 世界参考系（临时模式，不写项目）。 */
  function setGizmoReference(spec) {
    const next = spec && typeof spec.partId === 'string'
      ? { partId: spec.partId, face: typeof spec.face === 'string' ? spec.face : 'a' }
      : null;
    const same = (!next && !gizmoReferenceFace) ||
      !!(next && gizmoReferenceFace &&
        next.partId === gizmoReferenceFace.partId &&
        next.face === gizmoReferenceFace.face);
    if (same) return;
    if (next && !faceFrameOf(next)) {
      gizmoReferenceFace = null;
    } else {
      gizmoReferenceFace = next;
    }
    if (currentState) updatePartAppearance(currentState);
    updateFreeGizmo();
    requestRender();
  }

  /** 进入/退出「拾取参考零件」模式：拦截图柄与铰链命中，点击只选零件。 */
  function setReferencePickMode(on) {
    const next = !!on;
    if (next === referencePickMode) return;
    referencePickMode = next;
    if (!next) {
      alignHover = null;
      canvas.style.cursor = '';
    }
    if (currentState) updatePartAppearance(currentState);
    updateFreeGizmo();
    requestRender();
  }

  function setView(view) {
    if (disposed) return;
    const next = view === '3d' ? '3d' : '2d';
    if (currentView === next) return; // 页面状态刷新不应打断正在播放的快照动画
    if (snapshotAnim) cancelSnapshotAnimation();
    cancelViewTween();
    applyViewState(next);
  }

  function updateViewVisibility() {
    const is2D = currentView !== '3d';
    if (currentState) applyReferenceLayerOrder(currentState);
    if (is2D) hideHingeDial();
    const showGuides = !currentState || currentState.showGuides !== false;
    if (axisOverlay && container && axisOverlay.parentNode !== container) container.appendChild(axisOverlay);
    if (axisOverlay) axisOverlay.style.display = is2D ? 'none' : 'block';
    gridAxes.visible = !is2D && gridGroup.visible;
    overlayGroup.visible = is2D;
    guideVertexDots.setVisible(is2D && showGuides);
    snapDots.setVisible(false); // 2D hover/snap 标记改由 DOM 层绘制
    if (currentState) rebuildCalibrationOverlay(currentState);
    updateGuideVisibility();
    updateReferenceVisibility();
    if (currentState) updatePartAppearance(currentState);
    updateParentChildOverlay();
    updateFreeGizmo();
  }

  function sync(rawState) {
    if (disposed) return;
    const state = rawState || (typeof getState === 'function' ? getState() : null);
    if (!state) return;
    const nextView = state.view === '3d' ? '3d' : '2d';
    const viewChanged = nextView !== currentView;
    currentView = nextView;
    if (state === lastSyncedState && !viewChanged) return; // 幂等：同快照且视图未变
    lastSyncedState = state;
    currentState = state;
    timelineVisibilityOverride = null;
    timelineOpacityOverride = null;
    applyState(state, viewChanged);
  }

  /* ============================== 拾取 ============================== */

  function eventNdc(ev) {
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const w = rect ? rect.width : 0;
    const h = rect ? rect.height : 0;
    if (!(w > 0) || !(h > 0)) return null;
    return {
      x: ((ev.clientX - rect.left) / w) * 2 - 1,
      y: -(((ev.clientY - rect.top) / h) * 2 - 1),
    };
  }

  function planePointFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const w = rect ? rect.width : 0;
    const h = rect ? rect.height : 0;
    if (!(w > 0) || !(h > 0)) return null;
    const ndcX = ((clientX - rect.left) / w) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / h) * 2 - 1);
    const aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 1;
    return {
      x: textureViewMirror.active
        ? 2 * textureViewMirror.axisX - cam2.cx - ndcX * cam2.halfH * aspect
        : cam2.cx + ndcX * cam2.halfH * aspect,
      y: cam2.cy + ndcY * cam2.halfH,
    };
  }

  function planePoint2D(ev) {
    return planePointFromClient(ev.clientX, ev.clientY);
  }

  const zPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _vec3 = new THREE.Vector3();

  function updateRaycasterFromEvent(ev) {
    const ndc = eventNdc(ev);
    if (!ndc) return false;
    _ndc.set(ndc.x, ndc.y);
    raycaster.setFromCamera(_ndc, activeCamera());
    return true;
  }

  function findPartForEdge(edgeId) {
    for (const rec of partRecords.values()) {
      if (!rec.edgeIdSet) rec.edgeIdSet = new Set(rec.edgeIdsRef || []);
      if (rec.edgeIdSet.has(edgeId)) return rec.id;
    }
    return undefined;
  }

  function pointInPartRings(x, y, rings) {
    if (typeof pointInRing !== 'function' || !Array.isArray(rings) || rings.length === 0) return false;
    const p = [x, y];
    if (!pointInRing(p, rings[0])) return false;
    for (let i = 1; i < rings.length; i++) {
      if (Array.isArray(rings[i]) && pointInRing(p, rings[i])) return false;
    }
    return true;
  }

  function pick2D(ev) {
    const p = planePoint2D(ev);
    if (!p) return null;
    const verts = (currentState && currentState.vertices) || {};
    const segs = (currentState && currentState.lineSegs) || {};
    const wpp = worldPerPixel2D();

    // 1) 顶点（8px）；被隐藏零件独占的顶点跳过
    if (typeof nearestVertex === 'function') {
      const vertexId = nearestVertex([p.x, p.y], verts, VERTEX_HIT_PX * wpp);
      if (vertexId && !hiddenVertexIds.has(vertexId)) return { kind: 'vertex', vertexId };
    }

    // 2) 线段（6px）；隐藏零件的边跳过
    if (typeof nearestEdge === 'function') {
      const edgeId = nearestEdge([p.x, p.y], segs, verts, EDGE_HIT_PX * wpp);
      if (edgeId && !hiddenEdgeIds.has(edgeId)) {
        const partId = findPartForEdge(edgeId);
        return partId ? { kind: 'edge', edgeId, partId } : { kind: 'edge', edgeId };
      }
    }

    // 3) 零件内部（反变换到零件局部坐标；仅折平姿态可靠，折起零件忽略）
    for (let i = partOrder.length - 1; i >= 0; i--) {
      const rec = partRecords.get(partOrder[i]);
      if (!rec || !rec.group.visible) continue;
      if (!isPartPickable(currentState, rec.id)) continue;
      const rings = rec.ringsRef;
      if (!Array.isArray(rings) || rings.length === 0) continue;
      rec.inverse.copy(rec.matrix).invert();
      _vec3.set(p.x, p.y, 0).applyMatrix4(rec.inverse);
      if (pointInPartRings(_vec3.x, _vec3.y, rings)) {
        return { kind: 'part', partId: rec.id };
      }
    }
    return null;
  }

  function visibleMeshTargets(onlyRec) {
    const targets = [];
    const list = onlyRec ? [onlyRec] : Array.from(partRecords.values());
    const bindMode = isBindParentMode(currentState);
    const bindCandidates = bindMode ? bindCandidateIdSet(currentState) : null;
    for (const rec of list) {
      if (!rec.group.visible) continue;
      // bindParent 模式：只有合法父候选可被拾取（选中子件也排除）
      if (bindMode && !bindCandidates.has(rec.id)) continue;
      const sheet = rec.sheetMesh;
      if (sheet.visible && sheet.geometry && sheet.geometry.attributes && sheet.geometry.attributes.position) {
        targets.push(sheet);
      }
      const thick = rec.thickMesh;
      if (thick.visible && thick.geometry && thick.geometry.attributes && thick.geometry.attributes.position) {
        targets.push(thick);
      }
    }
    return targets;
  }

  function pick3D(ev) {
    if (!updateRaycasterFromEvent(ev)) return null;
    const state = currentState || {};
    const selectedId = state.selectedPartId || null;

    // 命中“选中零件”的铰链线 → edge（阈值按屏幕像素换算）
    raycaster.params.Line.threshold = Math.max(worldPerPixel3D() * LINE_HIT_PX_3D, 1e-9);
    if (selectedId && !isBindParentMode(state)) {
      const rec = partRecords.get(selectedId);
      if (rec && rec.group.visible && rec.hingeEdgeId && rec.hingeLine.userData.edgeId) {
        const hingeHits = raycaster.intersectObject(rec.hingeLine, false);
        if (hingeHits.length > 0) {
          return { kind: 'edge', edgeId: rec.hingeLine.userData.edgeId, partId: selectedId };
        }
      }
    }

    // 零件网格
    const targets = visibleMeshTargets(null);
    if (targets.length > 0) {
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const partId = hits[0].object.userData.partId;
        if (partId) return { kind: 'part', partId };
      }
    }
    return null;
  }

  /** assignHinge 模式：只对选中零件做碰撞检测（忽略其他所有零件） */
  function pick2DAssignHinge(ev, state) {
    const selectedId = state.selectedPartId;
    const rec = selectedId ? partRecords.get(selectedId) : null;
    if (!rec || !rec.group.visible) return null;
    const p = planePoint2D(ev);
    if (!p) return null;
    const verts = state.vertices || {};
    const segs = state.lineSegs || {};
    const part = (state.parts || {})[selectedId];
    const edgeIds = part && Array.isArray(part.edgeIds) ? part.edgeIds : [];
    const wpp = worldPerPixel2D();

    const localVerts = {};
    const localSegs = {};
    for (const eid of edgeIds) {
      const seg = segs[eid];
      if (!seg) continue;
      localSegs[eid] = seg;
      if (verts[seg.a]) localVerts[seg.a] = verts[seg.a];
      if (verts[seg.b]) localVerts[seg.b] = verts[seg.b];
    }
    if (typeof nearestVertex === 'function') {
      const vid = nearestVertex([p.x, p.y], localVerts, VERTEX_HIT_PX * wpp);
      if (vid) return { kind: 'vertex', vertexId: vid, partId: selectedId };
    }
    if (typeof nearestEdge === 'function') {
      const eid = nearestEdge([p.x, p.y], localSegs, verts, EDGE_HIT_PX * wpp);
      if (eid) return { kind: 'edge', edgeId: eid, partId: selectedId };
    }
    const rings = rec.ringsRef;
    if (Array.isArray(rings) && rings.length > 0) {
      rec.inverse.copy(rec.matrix).invert();
      _vec3.set(p.x, p.y, 0).applyMatrix4(rec.inverse);
      if (pointInPartRings(_vec3.x, _vec3.y, rings)) {
        return { kind: 'part', partId: selectedId };
      }
    }
    return null;
  }

  function pick3DAssignHinge(ev, selectedId) {
    const rec = selectedId ? partRecords.get(selectedId) : null;
    if (!rec || !rec.group.visible) return null;
    if (!updateRaycasterFromEvent(ev)) return null;
    raycaster.params.Line.threshold = Math.max(worldPerPixel3D() * LINE_HIT_PX_3D, 1e-9);
    if (rec.hingeEdgeId && rec.hingeLine.userData.edgeId) {
      const hingeHits = raycaster.intersectObject(rec.hingeLine, false);
      if (hingeHits.length > 0) {
        return { kind: 'edge', edgeId: rec.hingeLine.userData.edgeId, partId: selectedId };
      }
    }
    const targets = visibleMeshTargets(rec);
    if (targets.length > 0) {
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length > 0) return { kind: 'part', partId: selectedId };
    }
    return null;
  }

  function pick(ev) {
    if (disposed || !ev || !currentState) return null;
    updateCamera(); // 保证相机/投影与当前视图一致
    const state = currentState;
    if (state.mode === 'assignHinge') {
      // 指定铰链模式：忽略其他零件；无选中则返回 null
      if (!state.selectedPartId) return null;
      return currentView === '3d'
        ? pick3DAssignHinge(ev, state.selectedPartId)
        : pick2DAssignHinge(ev, state);
    }
    return currentView === '3d' ? pick3D(ev) : pick2D(ev);
  }

  function planePoint(ev) {
    if (disposed || !ev) return null;
    updateCamera();
    if (currentView === '3d') {
      if (!updateRaycasterFromEvent(ev)) return null;
      const hit = raycaster.ray.intersectPlane(zPlane, _vec3);
      return hit ? [hit.x, hit.y] : null;
    }
    const p = planePoint2D(ev);
    return p ? [p.x, p.y] : null;
  }

  /* ============================== 2D 铰链表盘手柄 ============================== */

  const _dialPointOnRay = new THREE.Vector3();
  const _dialPointOnSegment = new THREE.Vector3();
  const _dialProjected = new THREE.Vector3();

  const hingeDial = {
    el: null,
    svg: null,
    guide: null,
    wedge: null,
    arc: null,
    baseLine: null,
    edgeLine: null,
    centerDot: null,
    centerRing: null,
    labelEl: null,
    visible: false,
    dragging: false,
    mode: null,
    partId: null,
    rec: null,
    centerWorld: new THREE.Vector3(),
    centerPage: { x: 0, y: 0 },
    stateAngle: 0,
    cursorBefore: null,
    cursorSaved: false,
  };

  function createHingeDial() {
    if (hingeDial.el) return;
    try {
      const wrap = document.createElement('div');
      wrap.className = 'pfd-hinge-dial';
      wrap.hidden = true;
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '-70 -70 140 140');
      svg.setAttribute('aria-hidden', 'true');
      const make = (tag, attrs, cls) => {
        const el = document.createElementNS(SVG_NS, tag);
        for (const key of Object.keys(attrs)) el.setAttribute(key, attrs[key]);
        if (cls) el.setAttribute('class', cls);
        svg.appendChild(el);
        return el;
      };
      const R = HINGE_DIAL_RADIUS_PX;
      const guide = make('circle', { cx: 0, cy: 0, r: R }, 'pfd-hinge-dial-guide');
      const wedge = make('path', { d: '' }, 'pfd-hinge-dial-wedge');
      const arc = make('path', { d: '', fill: 'none' }, 'pfd-hinge-dial-arc');
      const baseLine = make('line', { x1: 0, y1: 0, x2: 0, y2: 0 }, 'pfd-hinge-dial-base');
      const edgeLine = make('line', { x1: 0, y1: 0, x2: 0, y2: 0 }, 'pfd-hinge-dial-edge');
      const centerDot = make('circle', { cx: 0, cy: 0, r: 4.5 }, 'pfd-hinge-dial-center');
      const centerRing = make('circle', { cx: 0, cy: 0, r: 7.5 }, 'pfd-hinge-dial-ring');
      wrap.appendChild(svg);
      container.appendChild(wrap);

      const label = document.createElement('div');
      label.className = 'pfd-hinge-fan-label';
      label.hidden = true;
      label.setAttribute('aria-hidden', 'true');
      container.appendChild(label);

      hingeDial.el = wrap;
      hingeDial.svg = svg;
      hingeDial.guide = guide;
      hingeDial.wedge = wedge;
      hingeDial.arc = arc;
      hingeDial.baseLine = baseLine;
      hingeDial.edgeLine = edgeLine;
      hingeDial.centerDot = centerDot;
      hingeDial.centerRing = centerRing;
      hingeDial.labelEl = label;
    } catch {
      hingeDial.el = null;
    }
  }

  function hingeInteractionAllowed(state) {
    if (!state || currentView !== '3d' || state.mode !== 'select' || worldCenterGizmo.active) return false;
    if (state.workspace !== 'free' && state.workspace !== 'animation') return false;
    const selected = selectedPartIdSet(state);
    return selected.size === 1 && !!state.selectedPartId;
  }

  /** 单选时：自己的铰链 + 所有直接子件的铰链。 */
  function hingeInteractionPartIds(state) {
    const out = new Set();
    if (!hingeInteractionAllowed(state)) return out;
    const selectedId = state.selectedPartId;
    const selectedPart = state.parts ? state.parts[selectedId] : null;
    if (!selectedPart) return out;
    if (selectedPart.parentId && selectedPart.hingeEdgeId) out.add(selectedId);
    for (const [id, part] of Object.entries(state.parts || {})) {
      if (part && part.parentId === selectedId && part.hingeEdgeId) out.add(id);
    }
    return out;
  }

  function hingeDialAllowed() {
    return hingeInteractionAllowed(currentState);
  }

  function selectedHingeRecords() {
    const state = currentState;
    if (!state) return [];
    const ids = hingeInteractionPartIds(state);
    const out = [];
    for (const id of ids) {
      const rec = partRecords.get(id);
      const part = state.parts ? state.parts[id] : null;
      if (!rec || !part || !rec.group.visible) continue;
      if (!isPartPickable(state, id)) continue;
      if (!rec.hingeEdgeId || !Array.isArray(rec.hingePoints)) continue;
      if (!hingeWorldSegment(rec)) continue;
      out.push({ rec, part });
    }
    return out;
  }

  function hingeWorldSegment(rec) {
    const pts = rec && rec.hingePoints;
    if (!Array.isArray(pts) || pts.length !== 2) return null;
    const z = Number.isFinite(rec.hingeAxisZ) ? rec.hingeAxisZ : 0;
    const a = new THREE.Vector3(pts[0][0], pts[0][1], z).applyMatrix4(rec.matrix);
    const b = new THREE.Vector3(pts[1][0], pts[1][1], z).applyMatrix4(rec.matrix);
    if (a.distanceToSquared(b) < 1e-12) return null;
    return { a, b };
  }

  function nearestHingeHit(ev) {
    if (!hingeDialAllowed() || !updateRaycasterFromEvent(ev)) return null;
    const threshold = Math.max(worldPerPixel3D() * HINGE_DIAL_HINGE_HIT_PX, 1e-9);
    const thresholdSq = threshold * threshold;
    let best = null;
    for (const entry of selectedHingeRecords()) {
      const seg = hingeWorldSegment(entry.rec);
      if (!seg) continue;
      const d2 = raycaster.ray.distanceSqToSegment(seg.a, seg.b, _dialPointOnRay, _dialPointOnSegment);
      if (d2 <= thresholdSq && (!best || d2 < best.d2)) {
        best = {
          rec: entry.rec,
          part: entry.part,
          mode: entry.mode,
          center: _dialPointOnSegment.clone(),
          d2,
          distance: raycaster.ray.origin.distanceTo(_dialPointOnRay),
        };
      }
    }
    return best;
  }

  function projectDialPoint(world) {
    _dialProjected.copy(world).project(activeCamera());
    if (_dialProjected.z > 1) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (_dialProjected.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-_dialProjected.y * 0.5 + 0.5) * rect.height,
    };
  }

  function updateHingeDialAppearance(angleOverride) {
    if (!hingeDial.visible || !hingeDial.el) return;
    const state = currentState;
    const part = state && hingeDial.partId && state.parts ? state.parts[hingeDial.partId] : null;
    if (!part) {
      hideHingeDial();
      return;
    }
    const globalStep = Math.max(2, Number(state.globalStep) || 360);
    const angle = Number.isFinite(angleOverride) ? angleOverride : foldAngle(part.foldStep, globalStep);
    hingeDial.stateAngle = angle;
    const R = HINGE_DIAL_RADIUS_PX;
    const base = HINGE_DIAL_BASE_ANGLE;
    const current = base + angle;
    const point = (a) => ({ x: R * Math.cos(a), y: R * Math.sin(a) });
    const start = angle >= 0 ? base : current;
    const end = angle >= 0 ? current : base;
    const s = point(start);
    const e = point(end);
    const c = point(current);
    const b = point(base);

    if (Math.abs(angle) > 1e-4) {
      hingeDial.wedge.setAttribute(
        'd',
        `M 0 0 L ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${R} ${R} 0 0 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)} Z`,
      );
      hingeDial.arc.setAttribute(
        'd',
        `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${R} ${R} 0 0 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`,
      );
      hingeDial.wedge.style.display = '';
      hingeDial.arc.style.display = '';
    } else {
      hingeDial.wedge.style.display = 'none';
      hingeDial.arc.style.display = 'none';
    }
    hingeDial.baseLine.setAttribute('x2', b.x.toFixed(2));
    hingeDial.baseLine.setAttribute('y2', b.y.toFixed(2));
    hingeDial.edgeLine.setAttribute('x2', c.x.toFixed(2));
    hingeDial.edgeLine.setAttribute('y2', c.y.toFixed(2));

    const rect = container.getBoundingClientRect();
    const relX = hingeDial.centerPage.x - rect.left;
    const relY = hingeDial.centerPage.y - rect.top;
    hingeDial.el.style.left = `${relX}px`;
    hingeDial.el.style.top = `${relY}px`;
    hingeDial.el.hidden = false;

    if (hingeDial.labelEl) {
      hingeDial.labelEl.textContent = `${((angle * 180) / Math.PI).toFixed(1)}°`;
      const lx = relX + c.x + 12;
      const ly = relY + c.y - 12;
      hingeDial.labelEl.style.left = `${Math.max(8, Math.min(rect.width - 86, lx))}px`;
      hingeDial.labelEl.style.top = `${Math.max(8, Math.min(rect.height - 32, ly))}px`;
      hingeDial.labelEl.hidden = false;
    }
  }

  function layoutHingeDial() {
    if (!hingeDial.visible) return;
    const page = projectDialPoint(hingeDial.centerWorld);
    if (!page) {
      hideHingeDial();
      return;
    }
    hingeDial.centerPage = page;
    updateHingeDialAppearance();
  }

  function showHingeDial(rec, part, centerWorld) {
    createHingeDial();
    if (!hingeDial.el) return;
    const first = !hingeDial.visible;
    hingeDial.visible = true;
    hingeDial.rec = rec;
    hingeDial.partId = part.id;
    hingeDial.centerWorld.copy(centerWorld);
    if (!hingeDial.cursorSaved) {
      hingeDial.cursorBefore = canvas.style.cursor;
      hingeDial.cursorSaved = true;
    }
    if (!hingeDial.dragging) canvas.style.cursor = 'grab';
    layoutHingeDial();
    if (first) requestRender();
  }

  function hideHingeDial() {
    const wasVisible = hingeDial.visible;
    hingeDial.visible = false;
    hingeDial.dragging = false;
    if (hingeDial.el) hingeDial.el.hidden = true;
    if (hingeDial.labelEl) hingeDial.labelEl.hidden = true;
    if (hingeDial.cursorSaved) {
      canvas.style.cursor = hingeDial.cursorBefore || '';
      hingeDial.cursorSaved = false;
    }
    if (wasVisible) requestRender();
  }

  function hingeDialContainsPointer(ev) {
    if (!hingeDial.visible) return false;
    const dx = ev.clientX - hingeDial.centerPage.x;
    const dy = ev.clientY - hingeDial.centerPage.y;
    return dx * dx + dy * dy <= HINGE_DIAL_HIT_PX * HINGE_DIAL_HIT_PX;
  }

  function onHingeHover(ev) {
    if (!hingeDialAllowed()) {
      hideHingeDial();
      return;
    }
    if (hingeDialContainsPointer(ev)) return;
    const hit = nearestHingeHit(ev);
    if (hit) showHingeDial(hit.rec, hit.part, hit.center);
    else hideHingeDial();
  }

  function beginHingeDrag(ev) {
    if (!hingeDial.visible || !hingeDial.partId || !currentState) return false;
    const state = currentState;
    const part = state.parts ? state.parts[hingeDial.partId] : null;
    if (!part) return false;
    // 拖铰链手柄只改该子件自己的 foldStep，和右面板“折叠刻度”一致。
    // 不再走“反向折叠/旋转根组”的路径：根组 freeMatrix 不应被手柄改动，
    // 否则移动过铰链边后会用旧的轴/枢轴，表现为边转边错位。
    const globalStep = Math.max(2, Number(state.globalStep) || 360);
    const incDeg = Math.min(90, Math.max(1, Math.round(Number(state.foldStepIncrement) || 1)));
    const incSteps = Math.max(1, Math.round((incDeg * globalStep) / 360));
    const dx = ev.clientX - hingeDial.centerPage.x;
    const dy = ev.clientY - hingeDial.centerPage.y;
    const distance = Math.hypot(dx, dy);
    const ownStartDeg = (hingeDial.stateAngle * 180) / Math.PI;
    const startPointerAngle =
      distance > 8 ? Math.atan2(dy, dx) : HINGE_DIAL_BASE_ANGLE + hingeDial.stateAngle;
    const h = {
      partId: hingeDial.partId,
      centerPage: { x: hingeDial.centerPage.x, y: hingeDial.centerPage.y },
      startPointerAngle,
      startDeg: ownStartDeg,
      lastStep: Math.round(Number(part.foldStep) || 0),
      globalStep,
      incSteps,
    };
    startDrag(ev, 'hinge');
    drag.hinge = h;
    hingeDial.dragging = true;
    canvas.style.cursor = 'grabbing';
    return true;
  }

  function updateHingeDrag(ev) {
    if (!drag || !drag.hinge) return;
    const h = drag.hinge;
    const dx = ev.clientX - h.centerPage.x;
    const dy = ev.clientY - h.centerPage.y;
    const pointerAngle = Math.atan2(dy, dx);
    let delta = pointerAngle - h.startPointerAngle;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    const limit = Math.floor(h.globalStep / 2);

    let targetDeg = h.startDeg + (delta * 180) / Math.PI;
    targetDeg = Math.min(180, Math.max(-180, targetDeg));
    const targetStep = Math.round((targetDeg / 360) * h.globalStep);
    const snapped = Math.max(-limit, Math.min(limit, Math.round(targetStep / h.incSteps) * h.incSteps));
    if (snapped === h.lastStep) return;
    h.lastStep = snapped;
    hingeDial.stateAngle = (snapped / h.globalStep) * Math.PI * 2;
    updateHingeDialAppearance(hingeDial.stateAngle);
    requestRender();
    if (typeof onHingeFold === 'function') {
      try {
        onHingeFold(h.partId, snapped);
      } catch (err) {
        warnOnce('onHingeFold', 'onHingeFold 回调异常：' + (err && err.message ? err.message : String(err)));
      }
    }
  }

  function updateHingeDialState() {
    if (!hingeDial.visible) return;
    const state = currentState;
    if (!hingeDialAllowed() || !state || !hingeDial.partId || !hingeInteractionPartIds(state).has(hingeDial.partId)) {
      hideHingeDial();
      return;
    }
    const rec = partRecords.get(hingeDial.partId);
    const part = state.parts ? state.parts[hingeDial.partId] : null;
    if (!rec || !part || !rec.hingePoints || !rec.group.visible) {
      hideHingeDial();
      return;
    }
    hingeDial.rec = rec;
    layoutHingeDial();
  }

  /**
   * 折叠拖拽灵敏度：整段拖拽约 600px 覆盖 ±foldStepLimit 步。
   * 小分度（如 8）保持原来的 14px/步；大分度（如 360）自动变快。
   */
  function foldPixelsPerStep() {
    const stepCount = currentState ? Number(currentState.globalStep) : 0;
    const limit = Math.max(1, Math.floor((Number.isFinite(stepCount) && stepCount >= 2 ? stepCount : 8) / 2));
    return Math.min(FOLD_STEP_PX, Math.max(2, 600 / limit));
  }

  /* ============================== 交互（相机 / 折叠拖拽） ============================== */

  let drag = null; // { mode: 'pan'|'orbit'|'fold', pointerId, lastX, lastY, startX, startY, moved, accum }
  let lastReportedHoverPartId = undefined;

  function capturePointer(pointerId) {
    try {
      canvas.setPointerCapture(pointerId);
    } catch {
      /* 某些环境不支持，忽略 */
    }
  }

  function releasePointer(pointerId) {
    try {
      canvas.releasePointerCapture(pointerId);
    } catch {
      /* 指针可能已释放，忽略 */
    }
  }

  function startDrag(ev, mode) {
    drag = {
      mode,
      pointerId: ev.pointerId,
      lastX: ev.clientX,
      lastY: ev.clientY,
      startX: ev.clientX,
      startY: ev.clientY,
      moved: 0,
      accum: 0,
    };
    capturePointer(ev.pointerId);
  }

  function isSelectedPartHit(ev) {
    if (!currentState) return false;
    const ids = selectedPartIdSet(currentState);
    if (ids.size === 0) return false;
    if (!updateRaycasterFromEvent(ev)) return false;
    // 任意选中零件被命中都允许折叠拖拽；bind 模式下选中子件不可拖
    for (const id of ids) {
      if (!isPartPickable(currentState, id)) continue;
      const rec = partRecords.get(id);
      if (!rec || !rec.group.visible) continue;
      const targets = visibleMeshTargets(rec);
      if (targets.length === 0) continue;
      if (raycaster.intersectObjects(targets, false).length > 0) return true;
    }
    return false;
  }

  function onPointerDown(ev) {
    if (disposed) return;
    if (currentView === '3d') cancelViewTween();
    // 右键 / 中键：两种视图都做平移
    if (ev.button === 2 || ev.button === 1) {
      startDrag(ev, 'pan');
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    if (currentView !== '3d') return; // 2D 左键交给 interact2d
    if (alignMode) {
      // 选面模式：单击选面，拖动仍然旋转视角。
      startDrag(ev, 'orbit');
      ev.preventDefault();
      return;
    }
    if (referencePickMode) {
      // 只拾取零件：拖动仍可旋转视角，其它手柄/铰链不响应
      startDrag(ev, 'orbit');
      ev.preventDefault();
      return;
    }
    if (worldCenterGizmo.active) {
      const axis = hitWorldCenterAxis(ev);
      if (axis && startWorldCenterAxisDrag(ev, axis)) {
        ev.preventDefault();
        return;
      }
      startDrag(ev, 'orbit');
      ev.preventDefault();
      return;
    }
    const assignHingeMode = !!(currentState && currentState.mode === 'assignHinge');
    const freeHit =
      currentState && currentState.freeGizmoPartId && freeGizmo.visible
        ? hitFreeGizmo(ev)
        : null;
    // 三轴控件与铰链重叠时，按射线远近决定；距离接近时三轴优先。
    let hingeCandidate = null;
    if (!assignHingeMode && hingeDial.visible) {
      const lineHit = nearestHingeHit(ev);
      if (lineHit || hingeDialContainsPointer(ev)) {
        hingeCandidate = {
          distance: lineHit && Number.isFinite(lineHit.distance) ? lineHit.distance : Infinity,
        };
      }
    }
    if (freeHit && (!hingeCandidate || freeHit.distance <= hingeCandidate.distance + 1e-6)) {
      startFreeDrag(ev, freeHit);
      ev.preventDefault();
      return;
    }
    // 3D 铰链扇形优先于 orbit / 选中零件上下折叠拖拽。
    if (hingeCandidate) {
      if (beginHingeDrag(ev)) {
        ev.preventDefault();
        return;
      }
    }
    if (!assignHingeMode) hideHingeDial();
    if (!assignHingeMode && isSelectedPartHit(ev)) {
      // 3D：按住选中零件 → 折叠拖拽（期间不 orbit）；assignHinge 模式下左键留给拾取
      startDrag(ev, 'fold');
    } else {
      startDrag(ev, 'orbit');
    }
    ev.preventDefault();
  }

  function reportHoverPart(ev) {
    if (currentView !== '3d' || !currentState || alignMode || worldCenterGizmo.active) return;
    let partId = null;
    try {
      const hit = pick(ev);
      partId = hit && typeof hit.partId === 'string' ? hit.partId : null;
    } catch {
      partId = null;
    }
    if (partId === lastReportedHoverPartId) return;
    lastReportedHoverPartId = partId;
    if (typeof onHoverPart === 'function') {
      try { onHoverPart(partId); } catch { /* 忽略 */ }
    }
  }

  function onPointerMove(ev) {
    if (disposed) return;
    if (!drag) {
      if (worldCenterGizmo.active) updateWorldCenterHover(ev);
      else if (alignMode || referencePickMode) updateAlignHover(ev);
      else if (currentView === '3d') {
        onHingeHover(ev);
        reportHoverPart(ev);
      }
      return;
    }
    if (ev.pointerId !== drag.pointerId) return;
    const dx = ev.clientX - drag.lastX;
    const dy = ev.clientY - drag.lastY;
    drag.lastX = ev.clientX;
    drag.lastY = ev.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);

    if (drag.mode === 'free') {
      updateFreeDrag(ev);
      ev.preventDefault();
      return;
    }

    if (drag.mode === 'worldCenter') {
      updateWorldCenterDrag(ev);
      ev.preventDefault();
      return;
    }

    if (drag.mode === 'hinge') {
      updateHingeDrag(ev);
      ev.preventDefault();
      return;
    }

    if (drag.mode === 'fold') {
      const target = Math.round(-(ev.clientY - drag.startY) / foldPixelsPerStep());
      if (target !== drag.accum) {
        const delta = target - drag.accum;
        drag.accum = target;
        if (typeof onFoldDelta === 'function') {
          try {
            onFoldDelta(delta);
          } catch (err) {
            warnOnce('onFoldDelta', 'onFoldDelta 回调异常：' + (err && err.message ? err.message : String(err)));
          }
        }
      }
      ev.preventDefault();
      return;
    }

    if (drag.mode === 'orbit') {
      if (currentView !== '3d') return;
      // 轴正视角是正交投影；用户一转动就恢复透视。
      if (cam3.ortho) cam3.ortho = false;
      cam3.theta -= dx * ORBIT_SPEED;
      cam3.phi = clamp(cam3.phi - dy * ORBIT_SPEED, 0.06, Math.PI - 0.06);
      updateCamera();
      requestRender();
      ev.preventDefault();
      return;
    }

    if (drag.mode === 'pan') {
      if (currentView === '3d') {
        const camera = activeCamera();
        const right = _vec3.setFromMatrixColumn(camera.matrixWorld, 0).clone();
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const wpp = worldPerPixel3D();
        cam3.target.addScaledVector(right, -dx * wpp);
        cam3.target.addScaledVector(up, dy * wpp);
      } else {
        const wpp = worldPerPixel2D();
        cam2.cx -= dx * wpp;
        cam2.cy += dy * wpp;
        cam2Initialized = true;
      }
      updateCamera();
      requestRender();
      ev.preventDefault();
    }
  }

  function endDrag(ev, allowClickPick) {
    if (!drag) return;
    const finished = drag;
    drag = null;
    if (ev && ev.pointerId !== undefined) releasePointer(ev.pointerId);
    if (finished.mode === 'free') {
      endFreeDrag();
      requestRender();
      return;
    }
    if (finished.mode === 'worldCenter') {
      // 只更新手柄位置；等用户再次点击「原点」关闭模式时才应用。
      requestRender();
      return;
    }
    if (finished.mode === 'hinge') {
      hingeDial.dragging = false;
      if (hingeDial.visible) canvas.style.cursor = 'grab';
      requestRender();
      return;
    }

    if (alignMode || referencePickMode) {
      if (allowClickPick && finished.mode === 'orbit' && finished.moved < CLICK_MOVE_PX) {
        const face = pickAlignFace(ev);
        if (typeof onFacePick === 'function') {
          try { onFacePick(face || null); } catch (err) { warnOnce('onFacePick', 'onFacePick 回调异常：' + (err && err.message ? err.message : String(err))); }
        }
      }
      requestRender();
      return;
    }

    // 3D 空白处/选中零件上的左键点击（几乎没有移动）：交给上层做选择。
    // fold 模式下点击选中零件应切换多选，而不是只进入折叠拖拽。
    if (
      allowClickPick &&
      (finished.mode === 'orbit' || (finished.mode === 'fold' && finished.moved < CLICK_MOVE_PX)) &&
      finished.moved < CLICK_MOVE_PX
    ) {
      let result = null;
      try {
        result = pick(ev);
      } catch (err) {
        warnOnce('onPick', 'pick 异常：' + (err && err.message ? err.message : String(err)));
      }
      if (typeof onPick === 'function') {
        try {
          onPick(result);
        } catch (err) {
          warnOnce('onPick-cb', 'onPick 回调异常：' + (err && err.message ? err.message : String(err)));
        }
      }
    }
    // 折叠拖拽结束后补算相交线（拖拽过程中跳过全量三角形求交）
    if (finished.mode === 'fold') refreshIntersectionLayer(true);
    requestRender();
  }

  function onPointerUp(ev) {
    if (disposed) return;
    if (!drag || (ev && ev.pointerId !== drag.pointerId)) return;
    endDrag(ev, true);
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
  }

  function onPointerCancel(ev) {
    if (!drag) return;
    const wasFree = drag.mode === 'free';
    const wasHinge = drag.mode === 'hinge';
    drag = null;
    if (wasFree) freeGizmo.drag = null;
    if (wasHinge) {
      hingeDial.dragging = false;
      if (hingeDial.visible) canvas.style.cursor = 'grab';
    }
    if (ev && ev.pointerId !== undefined) releasePointer(ev.pointerId);
    if (wasFree) updateFreeGizmo();
    requestRender();
  }

  function onLostPointerCapture() {
    if (drag && drag.mode === 'hinge') {
      hingeDial.dragging = false;
      if (hingeDial.visible) canvas.style.cursor = 'grab';
    }
    if (drag) drag = null;
  }

  function onPointerLeave() {
    if (!drag) {
      if (alignMode) clearAlignHover();
      else hideHingeDial();
    }
    if (currentView === '3d' && lastReportedHoverPartId !== null) {
      lastReportedHoverPartId = null;
      if (typeof onHoverPart === 'function') {
        try { onHoverPart(null); } catch { /* 忽略 */ }
      }
    }
  }

  function normalizeWheelDelta(ev) {
    let delta = ev.deltaY || 0;
    if (ev.deltaMode === 1) delta *= 16;
    else if (ev.deltaMode === 2) delta *= 100;
    return delta;
  }

  function zoomAt(clientX, clientY, deltaY, deltaMode = 0) {
    if (disposed) return false;
    let delta = Number(deltaY) || 0;
    if (deltaMode === 1) delta *= 16;
    else if (deltaMode === 2) delta *= 100;
    if (delta === 0) return false;
    if (currentView === '3d') {
      cancelViewTween();
      const next = clampRadius(cam3.radius * Math.exp(delta * ZOOM_SPEED));
      if (next === cam3.radius) return false;
      cam3.radius = next;
      updateCamera();
      requestRender();
      return true;
    }
    // 2D：以指针为中心缩放
    const before = planePointFromClient(clientX, clientY);
    const next = clampHalfHeight(cam2.halfH * Math.exp(delta * ZOOM_SPEED));
    if (next === cam2.halfH) return false;
    cam2.halfH = next;
    cam2Initialized = true;
    const after = planePointFromClient(clientX, clientY);
    if (before && after) {
      cam2.cx += before.x - after.x;
      cam2.cy += before.y - after.y;
    }
    updateCamera();
    requestRender();
    return true;
  }

  function panViewByPixels(dx, dy) {
    if (disposed) return false;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    if (currentView === '3d') {
      const camera = activeCamera();
      const right = _vec3.setFromMatrixColumn(camera.matrixWorld, 0).clone();
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      const wpp = worldPerPixel3D();
      cam3.target.addScaledVector(right, -dx * wpp);
      cam3.target.addScaledVector(up, dy * wpp);
    } else {
      const wpp = worldPerPixel2D();
      cam2.cx -= dx * wpp;
      cam2.cy += dy * wpp;
      cam2Initialized = true;
    }
    updateCamera();
    requestRender();
    return true;
  }

  function onWheel(ev) {
    if (disposed) return;
    ev.preventDefault();
    const delta = normalizeWheelDelta(ev);
    if (delta === 0) return;
    if (currentView === '3d') cancelViewTween();
    zoomAt(ev.clientX, ev.clientY, delta);
  }

  function onContextMenu(ev) {
    ev.preventDefault();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('lostpointercapture', onLostPointerCapture);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);

  /* ============================== 尺寸 / 渲染循环 ============================== */

  function measureContainer() {
    let w = 0;
    let h = 0;
    try {
      const rect = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) {
        w = rect.width;
        h = rect.height;
      } else {
        w = container.clientWidth || 0;
        h = container.clientHeight || 0;
      }
    } catch {
      w = 0;
      h = 0;
    }
    return { w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) };
  }

  function updateDotPixelRatio() {
    snapDots.setPixelRatio(dpr);
    guideVertexDots.setPixelRatio(dpr);
  }

  function handleResize() {
    if (disposed) return;
    const { w, h } = measureContainer();
    if (w === size.w && h === size.h) return;
    size.w = w;
    size.h = h;

    if (renderer && w > 0 && h > 0) {
      try {
        let nextDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        if (!isNum(nextDpr)) nextDpr = 1;
        if (nextDpr !== dpr) {
          dpr = nextDpr;
          renderer.setPixelRatio(dpr);
          updateDotPixelRatio();
        }
        renderer.setSize(w, h, false);
      } catch (err) {
        warnOnce('resize', 'renderer.setSize 失败：' + (err && err.message ? err.message : String(err)));
      }
    }
    updateCamera();
    requestRender();
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => handleResize());
    try {
      resizeObserver.observe(container);
    } catch {
      resizeObserver = null;
    }
  }

  function requestRender() {
    needsRender = true;
  }

  function tick() {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);
    if (!ready || !needsRender || captureRendering) return;
    if (size.w <= 0 || size.h <= 0) return;
    needsRender = false;
    // 每步单独兜底：DOM 覆盖层更新异常时也必须继续渲染画布，
    // 否则一次异常会让“画面永久停在旧帧”，看起来像整个视图卡死。
    try {
      updateDomMark();
    } catch (err) {
      warnOnce('dom-mark', '标记点更新失败：' + (err && err.message ? err.message : String(err)));
    }
    try {
      updateDraftSvg();
    } catch (err) {
      warnOnce('draft-svg', '草稿层更新失败：' + (err && err.message ? err.message : String(err)));
    }
    try {
      updateMeasureSvg();
    } catch (err) {
      warnOnce('measure-svg', '测量层更新失败：' + (err && err.message ? err.message : String(err)));
    }
    try {
      applyLiveBackground();
      renderer.render(scene, activeCamera());
      renderFailureRecovered = false;
    } catch (err) {
      warnOnce('render', '渲染失败：' + (err && err.message ? err.message : String(err)));
      if (err && err.stack) console.error('[paper-fold scene] 渲染失败堆栈', err.stack);
      // 兜底自愈：渲染器内部状态（纹理/绑定/材质）一旦损坏，会每帧失败，
      // 表现为“零件在列表里但画布不更新，只能刷新页面”。这里做一次软重载：
      // 释放所有零件记录与贴图对象，再按当前 state 重建，等价于刷新页面但不动界面。
      if (!renderFailureRecovered) {
        renderFailureRecovered = true;
        try {
          for (const rec of Array.from(partRecords.values())) {
            try { disposePartRecord(rec); } catch { /* ignore */ }
          }
          for (const face of ['a', 'b']) {
            const tex = textureDisplay.maps[face];
            try { tex.dispose(); } catch { /* ignore */ }
            textureDisplay.ready[face] = false;
          }
          if (currentState) applyState(currentState, false);
          loadTextureMap('a', textureDisplay.urls.a);
          loadTextureMap('b', textureDisplay.urls.b);
          requestRender();
        } catch {
          /* ignore */
        }
      }
    }
  }

  function showInitError(err) {
    if (disposed || errorEl) return;
    try {
      canvas.style.display = 'none';
      const el = document.createElement('div');
      el.textContent =
        tr('3D 视图初始化失败：') +
        (err && err.message ? err.message : String(err || tr('WebGPU / WebGL2 不可用')));
      el.style.cssText =
        'display:flex;align-items:center;justify-content:center;width:100%;height:100%;' +
        'box-sizing:border-box;padding:16px;text-align:center;white-space:pre-wrap;' +
        'font:12px/1.6 system-ui,-apple-system,sans-serif;' +
        'color:var(--dsw-alias-state-error-primary,#ff4d4f);';
      container.appendChild(el);
      errorEl = el;
    } catch {
      warnOnce('init-error', tr('渲染初始化失败，且无法在容器中显示错误文本'));
    }
  }

  /* ---------------------------- 启动 ---------------------------- */

  createAxisGizmo();
  createTransformGizmo();
  createParentChildOverlay();
  createFreeGizmo();
  createFreeGuideLine();
  createHingeDial();
  handleResize();

  function bootRenderer() {
    if (!renderer || disposed) return;
    try {
      initPromiseRef = renderer.init();
    } catch (err) {
      initPromiseRef = null;
      showInitError(err);
      return;
    }
    Promise.resolve(initPromiseRef)
      .then(() => {
        initPromiseRef = null;
        if (disposed) return;
        ready = true;
        isWebGPUBackend = !!(renderer.backend && renderer.backend.isWebGPUBackend === true);
        backendName = isWebGPUBackend ? 'webgpu' : 'webgl2';
        snapDots.setBackendWebGPU(isWebGPUBackend);
        guideVertexDots.setBackendWebGPU(isWebGPUBackend);
        updateViewVisibility();
        requestRender();
      })
      .catch((err) => {
        initPromiseRef = null;
        ready = false;
        if (disposed) return;
        showInitError(err);
      });
  }

  rafId = requestAnimationFrame(tick);
  bootRenderer();

  /* ============================== dispose ============================== */

  function removeCanvasListeners() {
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('lostpointercapture', onLostPointerCapture);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContextMenu);
  }

  function dispose() {
    if (disposed) return;
    if (snapshotAnim) cancelSnapshotAnimation();
    cancelViewTween();
    disposed = true;

    // 记录 renderer 状态：init 尚未完成时不能直接 dispose（three 的异步
    // setAnimationLoop 会在 dispose 内部再次 init，产生 unhandled rejection），
    // 需要等 init 结束后再释放。
    const rendererToDispose = renderer;
    const wasReady = ready;
    const pendingInit = initPromiseRef;
    renderer = null;
    ready = false;
    initPromiseRef = null;

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (captureRenderTarget) {
      try { captureRenderTarget.dispose(); } catch { /* 忽略 */ }
      captureRenderTarget = null;
      captureRenderTargetW = 0;
      captureRenderTargetH = 0;
    }
    if (resizeObserver) {
      try {
        resizeObserver.disconnect();
      } catch {
        /* 忽略 */
      }
      resizeObserver = null;
    }
    removeCanvasListeners();
    drag = null;

    // 场景内所有对象（零件 + 覆盖层）
    for (const rec of Array.from(partRecords.values())) {
      scene.remove(rec.group);
      disposeObjectTree(rec.group);
      if (rec.transparentMat && typeof rec.transparentMat.dispose === 'function') {
        try {
          rec.transparentMat.dispose();
        } catch {
          /* 忽略 */
        }
      }
      if (rec.fadeMat && typeof rec.fadeMat.dispose === 'function') {
        try {
          rec.fadeMat.dispose();
        } catch {
          /* 忽略 */
        }
      }
    }
    partRecords.clear();
    scene.remove(overlayGroup);
    disposeObjectTree(overlayGroup);
    if (domMarkEl && domMarkEl.parentNode) {
      try {
        domMarkEl.parentNode.removeChild(domMarkEl);
      } catch {
        /* 忽略 */
      }
    }
    domMarkEl = null;
    if (gridCanvas && gridCanvas.parentNode) {
      try { gridCanvas.parentNode.removeChild(gridCanvas); } catch { /* 忽略 */ }
    }
    disposeObjectTree(scene);

    // 点层圆贴图（PointsMaterial/quad 的 map 不会被 disposeObjectTree 自动释放）
    hideHingeDial();
    if (hingeDial.el && hingeDial.el.parentNode) {
      try { hingeDial.el.parentNode.removeChild(hingeDial.el); } catch { /* 忽略 */ }
    }
    if (hingeDial.labelEl && hingeDial.labelEl.parentNode) {
      try { hingeDial.labelEl.parentNode.removeChild(hingeDial.labelEl); } catch { /* 忽略 */ }
    }
    hingeDial.el = null;
    hingeDial.labelEl = null;

    snapDots.dispose();
    guideVertexDots.dispose();
    calibrationDots.dispose();

    // 零件实体相交线（几何/材质）
    disposeIntersectionLayer();

    // PNG 参考图（贴图/几何/材质）
    disposeReferenceImage();

    // SVG 导入参考线显式移出并释放（几何/材质）
    scene.remove(guideLines);
    guideLines.visible = false;
    disposeObjectTree(guideLines);
    try {
      guideMaterial.dispose();
    } catch {
      /* 忽略 */
    }
    guideCount = 0;
    guideCache.edgeVertexRefs = null;

    // z=0 网格显式移出并释放（几何/材质）
    scene.remove(gridGroup);
    disposeObjectTree(gridGroup);
    try {
      gridMinorMat.dispose();
      gridMajorMat.dispose();
    } catch {
      /* 忽略 */
    }

    // 共享材质（部分可能未被遍历到）
    for (const mat of Object.values(MAT)) {
      try {
        mat.dispose();
      } catch {
        /* 忽略 */
      }
    }
    for (const mat of ribbonMatCache.values()) {
      try {
        mat.dispose();
      } catch {
        /* 忽略 */
      }
    }
    ribbonMatCache.clear();

    // 贴图纹理（场景生命周期内固定对象，仅在此释放）
    disposeTextureMap('a');
    disposeTextureMap('b');

    // 3D 自由零件变换手柄 + 轴辅助虚线
    disposeFreeGizmo();
    disposeFreeGuideLine();
    disposeWorldCenterGizmo();

    // 2D 父子关系箭头覆盖层
    disposeParentChildOverlay();

    // 2D 图纸模式变换手柄（DOM + 监听）
    disposeTransformGizmo();

    // 右上角 XYZ 轴指示 DOM
    if (axisObserver) {
      axisObserver.disconnect();
      axisObserver = null;
    }
    if (axisOverlay && axisOverlay.parentNode) {
      try {
        axisOverlay.parentNode.removeChild(axisOverlay);
      } catch {
        /* 忽略 */
      }
    }
    axisOverlay = null;

    if (rendererToDispose) {
      if (pendingInit) {
        // 初始化还在进行：等它结束（成功则释放，失败则无需释放）
        Promise.resolve(pendingInit)
          .then(() => {
            try {
              rendererToDispose.dispose();
            } catch {
              /* 忽略 */
            }
          })
          .catch(() => {
            /* 初始化失败，没有需要释放的 GPU 资源 */
          });
      } else if (wasReady) {
        try {
          rendererToDispose.dispose();
        } catch {
          /* 忽略 */
        }
      }
    }

    if (errorEl && errorEl.parentNode) {
      try {
        errorEl.parentNode.removeChild(errorEl);
      } catch {
        /* 忽略 */
      }
    }
    errorEl = null;

    if (canvas.parentNode) {
      try {
        canvas.parentNode.removeChild(canvas);
      } catch {
        /* 忽略 */
      }
    }
    currentState = null;
    lastSyncedState = null;
  }

  /** 导出时隐藏选中轮廓、变换手柄等只属于交互的 3D 辅助对象。 */
  function setCaptureMode(active) {
    const next = !!active;
    if (next === captureClean) return;
    captureClean = next;
    if (currentState) applyState(currentState, false);
    updateFreeGizmo();
    updateWorldCenterGizmo();
    updateTimelineHighlight();
    requestRender();
  }

  /**
   * 按当前画布 CSS 坐标裁剪并立即渲染一帧；输出画布包含透明背景，
   * 由导出层再合成页面背景。调用前应先用 showTimelineFrame 设置时间点。
   */
  async function captureFrame(rect, options = {}) {
    if (disposed || !ready || !renderer) throw new Error('renderer-not-ready');
    const crop = rect && typeof rect === 'object' ? rect : {};
    const left = Number(crop.left);
    const top = Number(crop.top);
    const width = Number(crop.width);
    const height = Number(crop.height);
    if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new Error('invalid-capture-rect');
    }
    const camera = activeCamera();
    if (!camera) throw new Error('camera-not-ready');
    const source = renderer.domElement;
    if (!source || source.width <= 0 || source.height <= 0) throw new Error('canvas-empty');
    const scaleX = source.width / Math.max(1, size.w);
    const scaleY = source.height / Math.max(1, size.h);
    const outW = Math.max(1, Math.round(width * scaleX));
    const outH = Math.max(1, Math.round(height * scaleY));
    const x0 = Math.max(0, Math.min(source.width - outW, Math.round(left * scaleX)));
    const y0 = Math.max(0, Math.min(source.height - outH, Math.round(top * scaleY)));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('canvas-2d-unavailable');
    const captureOptions = options && typeof options === 'object' ? options : {};
    const captureBackground = Object.prototype.hasOwnProperty.call(captureOptions, 'background')
      ? captureOptions.background
      : null;
    captureRendering = true;
    try {
      applyRendererBackground(captureBackground);
      if (backendName === 'webgpu' && typeof renderer.setRenderTarget === 'function' && typeof renderer.readRenderTargetPixelsAsync === 'function') {
        // WebGPU 画布的 swap-chain 不能稳定被 drawImage 读回；改用离屏 RenderTarget 读像素。
        const targetW = source.width;
        const targetH = source.height;
        if (!captureRenderTarget || captureRenderTargetW !== targetW || captureRenderTargetH !== targetH) {
          if (captureRenderTarget && typeof captureRenderTarget.dispose === 'function') {
            try { captureRenderTarget.dispose(); } catch { /* 忽略 */ }
          }
          captureRenderTarget = new THREE.RenderTarget(targetW, targetH, {
            type: THREE.UnsignedByteType,
            format: THREE.RGBAFormat,
            depthBuffer: true,
            stencilBuffer: false,
            samples: 0,
          });
          captureRenderTarget.texture.colorSpace = THREE.SRGBColorSpace;
          captureRenderTarget.texture.generateMipmaps = false;
          captureRenderTargetW = targetW;
          captureRenderTargetH = targetH;
        }
        const previousTarget = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
        try {
          renderer.setRenderTarget(captureRenderTarget);
          if (typeof renderer.renderAsync === 'function') await renderer.renderAsync(scene, camera);
          else renderer.render(scene, camera);
          const raw = await renderer.readRenderTargetPixelsAsync(captureRenderTarget, 0, 0, targetW, targetH);
          const pixels = raw instanceof Uint8Array ? raw : new Uint8Array(raw && raw.buffer ? raw.buffer : raw);
          const bytesPerRow = Math.ceil((targetW * 4) / 256) * 256;
          const data = new Uint8ClampedArray(outW * outH * 4);
          for (let y = 0; y < outH; y += 1) {
            const sy = y0 + y;
            const from = sy * bytesPerRow + x0 * 4;
            data.set(pixels.subarray(from, from + outW * 4), y * outW * 4);
          }
          ctx.putImageData(new ImageData(data, outW, outH), 0, 0);
        } finally {
          renderer.setRenderTarget(previousTarget);
        }
      } else {
        if (typeof renderer.renderAsync === 'function') await renderer.renderAsync(scene, camera);
        else renderer.render(scene, camera);
        ctx.drawImage(source, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      }
    } finally {
      captureRendering = false;
      applyLiveBackground();
    }
    return out;
  }

  /** 设置 3D 实时页面背景色（由 App 从画布实际样式传入）。 */
  function setBackdropColor(value) {
    if (typeof value === 'string' && value.trim()) backdropColor = value.trim();
    requestRender();
    return backdropColor;
  }

  /* ============================== 对外 API ============================== */

  /**
   * 2D 正交相机下“多少屏幕像素等于 1 个世界单位”。
   * = canvas.clientHeight / (可视世界高度)；3D 视图返回 1。
   * 供 interact2d 的 10px 顶点吸附阈值使用。
   */
  function pixelsPerUnitValue() {
    if (currentView === '3d') return 1;
    const px = size.h > 0 ? size.h : 0;
    const worldH = cam2.halfH * 2;
    if (px > 0 && worldH > 0) return px / worldH;
    return 1;
  }

  return {
    canvas,
    setView,
    setGizmoReference,
    setReferencePickMode,
    sync,
    pick,
    planePoint,
    fitView,
    zoomAt,
    panViewByPixels,
    resetCameraPose,
    setViewAxis,
    resetViewDirection,
    focusPart,
    requestRender,
    playSnapshotPose,
    cancelSnapshotAnimation,
    setAlignMode,
    setAlignFaces,
    setWorldCenterMode,
    commitWorldCenterMode,
    setTextureDisplay,
    setTexturePreviewFace,
    setTextViewMirror,
    project2D,
    getCameraPose,
    setCameraPose,
    setBackdropColor,
    getCameraFov,
    setCameraFov,
    setIntersectionSuppressed,
    setTimelineHighlightRoot,
    refreshSize: () => handleResize(),
    showTimelineFrame,
    setStageRootIds,
    setCaptureMode,
    captureFrame,
    dispose,

    // ---- 契约之外的只读附加能力（软依赖，UI / 交互层可探测）----
    /** 2D 下每世界单位的屏幕像素数；3D 下为 1 */
    get pixelsPerUnit() {
      return pixelsPerUnitValue();
    },
    /** 同 pixelsPerUnit（部分调用方用方法形式探测） */
    getPixelsPerUnit() {
      return pixelsPerUnitValue();
    },
    /** 当前生效的相机（2D 正交 / 3D 透视），供交互层兜底换算 */
    get camera() {
      return activeCamera();
    },
    /** 渲染后端：'webgpu' | 'webgl2' | 'unknown'（初始化完成前为 unknown） */
    getBackend() {
      return backendName;
    },
    /** 2D 图纸变换手柄的只读诊断信息（测试/调试用） */
    getGizmoStats() {
      return getGizmoStats();
    },
    /** 只读诊断信息（mock 测试 / 状态栏可选使用，不改变任何状态） */
    getStats() {
      let gridLines = 0;
      for (const obj of [gridMinor, gridMajor]) {
        const attr = obj.geometry && obj.geometry.attributes ? obj.geometry.attributes.position : null;
        if (attr && attr.count > 0) gridLines += attr.count / 2;
      }
      let ribbonParts = 0;
      let ribbonVerts = 0;
      let visibleEdgeMeshCount = 0;
      let normalArrows = 0;
      let avoidArrows = 0;
      let hingeCylinders = 0;
      let hingeRibbons = 0;
      let xrayParts = 0;
      let hiddenParts = 0;
      let dimmedParts = 0;
      const normalArrowColors = {};
      let outline = null;
      let outlineParts = 0;
      const selectedIdForOutline = currentState ? currentState.selectedPartId || null : null;
      for (const rec of partRecords.values()) {
        const attr =
          rec.edgeVisible.geometry && rec.edgeVisible.geometry.attributes
            ? rec.edgeVisible.geometry.attributes.position
            : null;
        if (attr && attr.count > 0) {
          ribbonParts += 1;
          ribbonVerts += attr.count;
        }
        if (rec.edgeVisible.visible) visibleEdgeMeshCount += 1;
        if (rec.normalArrow.visible) {
          normalArrows += 1;
          normalArrowColors[rec.id] =
            '#' + rec.normalArrowColor.toString(16).padStart(6, '0');
        }
        const oAttrAll =
          rec.outlineMesh.geometry && rec.outlineMesh.geometry.attributes
            ? rec.outlineMesh.geometry.attributes.position
            : null;
        if (oAttrAll && oAttrAll.count > 0) outlineParts += 1;
        if (selectedIdForOutline && rec.id === selectedIdForOutline) {
          outline = {
            partId: rec.id,
            visible: rec.outlineMesh.visible,
            widthPx: rec.outlineWidthPx,
            segments: oAttrAll ? Math.round(oAttrAll.count / 6) : 0,
            color: '#' + MAT.outline.color.getHexString(),
            renderOrder: rec.outlineMesh.renderOrder,
          };
        }
        if (rec.avoidArrow.visible) avoidArrows += 1;
        if (rec.hingeCylinder.visible) hingeCylinders += 1;
        if (rec.hingeRibbon.visible) hingeRibbons += 1;
        if (rec.edgeXray.visible) xrayParts += 1;
        if (!rec.group.visible) hiddenParts += 1;
        if (rec.dimmed) dimmedParts += 1;
      }
      const state = currentState || {};
      const layout = gridLayout(state);
      let edgeSegments = 0;
      let edgeHash = 0;
      for (const rec of partRecords.values()) {
        const attr =
          rec.edgeVisible.geometry && rec.edgeVisible.geometry.attributes
            ? rec.edgeVisible.geometry.attributes.position
            : null;
        if (attr && attr.count > 0) {
          edgeSegments += Math.round(attr.count / 6);
          const arr = attr.array;
          for (let i = 0; i < arr.length; i++) edgeHash += arr[i] * (i + 1);
        }
      }
      edgeHash = Math.round(edgeHash * 1e4) / 1e4;

      // 当前生效的零件矩阵（诊断：2D 应为摊平 baseMatrix，3D 为真实折叠矩阵）
      const partMatrices = {};
      for (const rec of partRecords.values()) {
        partMatrices[rec.id] = Array.from(rec.matrix.elements).map(
          (v) => Math.round(v * 1e6) / 1e6,
        );
      }

      // 铰链几何的 z（应贴在局部 z=0 基准面）
      let hingeZAbsMax = 0;
      let hingeCylinderCenterZ = null;
      const hingeAxisZ = {};
      for (const rec of partRecords.values()) {
        const hAttr =
          rec.hingeRibbon.geometry && rec.hingeRibbon.geometry.attributes
            ? rec.hingeRibbon.geometry.attributes.position
            : null;
        if (hAttr && hAttr.count > 0) {
          // 每段取 A1/A2 的中点（= 屏幕 ribbon 的中心线，局部 z 应为 0）
          const arr = hAttr.array;
          const segCount = Math.round(hAttr.count / 6);
          for (let segIndex = 0; segIndex < segCount; segIndex++) {
            const base = segIndex * 18;
            const z = Math.abs((arr[base + 2] + arr[base + 5]) / 2);
            if (z > hingeZAbsMax) hingeZAbsMax = z;
          }
        }
        const cGeom = rec.hingeCylinder.geometry;
        if (hingeCylinderCenterZ === null && cGeom && cGeom.boundingSphere) {
          hingeCylinderCenterZ = Math.round(cGeom.boundingSphere.center.z * 1e6) / 1e6;
        }
        if (rec.hingeEdgeId) {
          hingeAxisZ[rec.id] = {
            ribbon: Math.round((rec.hingeRibbon.position.z || 0) * 1e6) / 1e6,
            line: Math.round((rec.hingeLine.position.z || 0) * 1e6) / 1e6,
            cylinder: Math.round((rec.hingeCylinder.position.z || 0) * 1e6) / 1e6,
            avoided: avoidedCache[rec.id] === true,
          };
        }
      }

      // 宽度分级采样：第一段（轮廓环线）与最后一段（挤出竖向棱边）的局部宽度
      let ringEdgeWidth = null;
      let verticalEdgeWidth = null;
      for (const rec of partRecords.values()) {
        const attr =
          rec.edgeVisible.geometry && rec.edgeVisible.geometry.attributes
            ? rec.edgeVisible.geometry.attributes.position
            : null;
        if (!attr || attr.count < 12) continue;
        const arr = attr.array;
        const quadWidth = (segIndex) => {
          const base = segIndex * 18;
          if (base + 17 >= arr.length) return null;
          const dx = arr[base] - arr[base + 3];
          const dy = arr[base + 1] - arr[base + 4];
          const dz = arr[base + 2] - arr[base + 5];
          return Math.round(Math.hypot(dx, dy, dz) * 1e6) / 1e6;
        };
        const count = Math.round(attr.count / 6);
        ringEdgeWidth = quadWidth(0);
        // 竖向棱边从第 2×环段数 段开始（底/顶环各占一份），取第一条竖向边，
        // 它与第 0 段共用同一环顶点，透视下深度一致、宽度可直接比较
        const ringSegCount = ringSegmentsLocal(rec.ringsRef || []).length;
        if (ringSegCount > 0 && 2 * ringSegCount < count) {
          verticalEdgeWidth = quadWidth(2 * ringSegCount);
        } else {
          verticalEdgeWidth = quadWidth(count - 1);
        }
        break;
      }

      const thickParts = {};
      for (const rec of partRecords.values()) {
        const geom = rec.thickMesh.geometry;
        const info = analyzeTriangleGeometry(geom);
        thickParts[rec.id] = {
          triangles: info.triangles,
          closed: info.closed,
          boundaryEdges: info.boundaryEdges,
          nonManifoldEdges: info.nonManifoldEdges,
          volume: triangleGeometrySignedVolume(geom),
        };
      }

      const selectedIdSet = selectedPartIdSet(currentState);
      const outlines = {};
      const partFaces = {};
      const pickablePartIds = [];
      let bindBlockedParts = 0;
      for (const rec of partRecords.values()) {
        const mat = rec.sheetMesh ? rec.sheetMesh.material : null;
        partFaces[rec.id] = {
          opacity: mat && isNum(mat.opacity) ? Math.round(mat.opacity * 1e6) / 1e6 : 1,
          dimmed: !!rec.dimmed,
        };
        if (selectedIdSet.has(rec.id)) {
          const oAttr =
            rec.outlineMesh.geometry && rec.outlineMesh.geometry.attributes
              ? rec.outlineMesh.geometry.attributes.position
              : null;
          outlines[rec.id] = {
            visible: !!rec.outlineMesh.visible,
            widthPx: rec.outlineWidthPx,
            segments: oAttr ? Math.round(oAttr.count / 6) : 0,
          };
        }
        if (rec.bindBlocked) bindBlockedParts += 1;
        if (currentState && isPartPickable(currentState, rec.id)) pickablePartIds.push(rec.id);
      }

      const cam = activeCamera();
      return {
        partMatrices,
        thickParts,
        hingeZAbsMax: Math.round(hingeZAbsMax * 1e6) / 1e6,
        hingeCylinderCenterZ,
        hingeAxisZ,
        freeGizmoActive: freeGizmo.visible,
        freeGizmoPartId: freeGizmo.partId,
        freeAxes: freeGizmo.axes,
        freeRings: freeGizmo.rings,
        freeGizmoCenter: [freeGizmo.center.x, freeGizmo.center.y, freeGizmo.center.z],
        freeGizmoDrag: freeGizmo.drag ? { kind: freeGizmo.drag.kind, axis: freeGizmo.drag.axis } : null,
        freeGizmoScale: freeGizmo.group ? freeGizmo.group.scale.x : 0,
        freeGuideLineVisible: freeGuideLine.visible,
        freeGuideLineAxis: freeGuideLine.axis,
        freeGuideLineSegments: (() => {
          const attr =
            freeGuideLine.mesh && freeGuideLine.mesh.geometry
              ? freeGuideLine.mesh.geometry.attributes.position
              : null;
          if (!attr || attr.count === 0) return 0;
          return Math.round(attr.count / 2);
        })(),
        freeGuideLineColor: freeGuideLine.material
          ? '#' + freeGuideLine.material.color.getHexString()
          : null,
        freeGuideLineFirstPositions: (() => {
          const attr =
            freeGuideLine.mesh && freeGuideLine.mesh.geometry
              ? freeGuideLine.mesh.geometry.attributes.position
              : null;
          if (!attr || !attr.array) return [];
          return Array.from(attr.array.slice(0, 6));
        })(),
        freeGuideLineOpacity: freeGuideLine.material ? freeGuideLine.material.opacity : null,
        freeGuideLineDepthTest: freeGuideLine.material ? !!freeGuideLine.material.depthTest : null,
        intersectionSegments: intersectionSegmentsCount,
        intersectionPairs: intersectionPairsCount,
        intersectionVisible,
        intersectionCapped,
        intersectionCoplanarSegments: intersectionCoplanarCount,
        intersectionRebuilds,
        intersectionWidthPx: INTERSECTION_WIDTH_PX,
        intersectionColor: '#' + intersectionMaterial.color.getHexString(),
        intersectionOpacity: intersectionMaterial.opacity,
        intersectionDepthTest: !!intersectionMaterial.depthTest,
        intersectionRenderOrder: intersectionMesh.renderOrder,
        ringEdgeWidth,
        verticalEdgeWidth,
        backend: backendName,
        view: currentView,
        cameraUp: [cam.up.x, cam.up.y, cam.up.z],
        cameraPosition: [cam.position.x, cam.position.y, cam.position.z],
        cameraTarget: [cam3.target.x, cam3.target.y, cam3.target.z],
        cameraRadius: cam3.radius,
        gridOrigin: [0, 0],
        gridKey,
        gridRebuilds: gridRebuildCount,
        gridStep: layout.step,
        gridCount: layout.count,
        edgeSegments,
        edgeHash,
        parts: partRecords.size,
        hiddenParts,
        dimmedParts,
        gridVisible: gridGroup.visible,
        gridLines,
        guideCount,
        markId: lastMarkId,
        markWorld: lastMarkWorld,
        guideVisible: guideLines.visible,
        guideZ: GUIDE_Z,
        referenceImageVisible: referenceMesh.visible,
        referenceImageLoaded: !!referenceState.texture && !referenceState.pending,
        referenceTransform: referenceState.transform.slice(),
        referenceImageSize: {
          width: referenceState.geometryW,
          height: referenceState.geometryH,
        },
        referenceImageOpacity: referenceMaterial.opacity,
        referenceImageRenderOrder: referenceMesh.renderOrder,
        referenceImageZ: REFERENCE_IMG_Z,
        referenceImageDepthTest: !!referenceMaterial.depthTest,
        referenceImageDepthWrite: !!referenceMaterial.depthWrite,
        referenceImageMatrix: referenceMesh.matrix.elements.slice(),
        referenceOpacity: (() => {
          const raw = currentState && isNum(currentState.referenceOpacity) ? currentState.referenceOpacity : 1;
          return Math.min(1, Math.max(0, raw));
        })(),
        referenceTraceEnabled: !!(currentState && currentState.referenceTraceEnabled === true),
        referenceTraceOpacity: currentState && isNum(currentState.referenceTraceOpacity)
          ? currentState.referenceTraceOpacity
          : 0.5,
        referenceTraceActive: !!(currentState && currentState.referenceTraceEnabled === true && currentView !== '3d'),
        guideOpacity: guideMaterial.opacity,
        guideVertexOpacity: guideVertexDots.points.material.opacity,
        selectedPartIds: Array.from(selectedIdSet),
        selectedPartCount: selectedIdSet.size,
        outlines,
        partFaces,
        bindCandidateIds: Array.from(bindCandidateIdSet(currentState)),
        bindBlockedParts,
        mode: currentState ? currentState.mode : null,
        isolatedPartIds: Array.from(isolatePartIdSet(currentState)),
        pickablePartIds,
        contentBounds: {
          minX: bounds.minX,
          maxX: bounds.maxX,
          minY: bounds.minY,
          maxY: bounds.maxY,
          minZ: bounds.minZ,
          maxZ: bounds.maxZ,
          hasParts: bounds.hasParts,
        },
        guideRenderOrder: guideLines.renderOrder,
        guideSegments: (() => {
          const attr =
            guideLines.geometry && guideLines.geometry.attributes
              ? guideLines.geometry.attributes.position
              : null;
          return attr ? Math.round(attr.count / 2) : 0;
        })(),
        axisGizmo: !!axisOverlay,
        edgeWidth: edgeWidthOf(state),
        edgeColor: state.edgeColor || '#FFFFFF',
        edgeOccludedOpacity: edgeOccludedOpacityOf(state),
        ribbonParts,
        ribbonVerts,
        edgeVisibleParts: visibleEdgeMeshCount,
        edgeXrayParts: xrayParts,
        normalArrows,
        normalArrowColors,
        outline,
        outlineParts,
        avoidArrows,
        hingeCylinders,
        hingeRibbons,
        xrayParts,
        hiddenEdges: hiddenEdgeIds.size,
        hiddenVertices: hiddenVertexIds.size,
        ribbonRebuilds: ribbonRebuildCount,
        axisGizmoNodes: axisOverlay ? axisOverlay.childNodes.length : 0,
        markVertexId: overlayCache.markId || null,
        guideVertexCount: guideVertexDots.getCount(),
        guideVertexVisible: guideVertexDots.isVisible(),
        guideVertexRound: !!guideVertexDots.points.material.map,
        guideVertexColor: '#' + guideVertexDots.points.material.color.getHexString(),
        guideFirstPositions: (() => {
          const attr =
            guideLines.geometry && guideLines.geometry.attributes
              ? guideLines.geometry.attributes.position
              : null;
          if (!attr || !attr.array) return [];
          return Array.from(attr.array.slice(0, 6));
        })(),
        guideVertexFirstPositions: (() => {
          const attr =
            guideVertexDots.points.geometry && guideVertexDots.points.geometry.attributes
              ? guideVertexDots.points.geometry.attributes.position
              : null;
          if (!attr || !attr.array) return [];
          return Array.from(attr.array.slice(0, 6));
        })(),
        guideVertexZ: GUIDE_Z,
        guideVertexDepthTest: !!guideVertexDots.points.material.depthTest,
        draftOrders: [draft.contours.renderOrder, draft.points.renderOrder, draft.preview.renderOrder],
        draftColor: '#' + MAT.draftContour.color.getHexString(),
        dotOrders: [snapDots.points.renderOrder, snapDots.quads.renderOrder],
        ...getParentLinkStats(),
      };
    },
  };
}
