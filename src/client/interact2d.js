/**
 * 2D 图纸交互层（INTERFACES §5）
 *
 *   createInteract2D({ scene, store }) -> { destroy() }
 *
 * 职责：
 *  - 在 scene.canvas 上监听 pointerdown / pointermove / pointerup / dblclick / contextmenu，
 *    在 window 上监听 keydown；全部监听在 destroy() 中移除。
 *  - 按 store.get().mode 分派到 select / draw / assignHinge / bindParent / calibrate；fold 在 2D 视图不处理。
 *  - 所有状态写入只经 store.actions，绝不直接改 state（UI 快照只读）。
 *
 * 对 scene 的依赖（§4 契约内）：
 *  - scene.canvas、scene.pick(ev) -> Pick | null、scene.planePoint(ev) -> Vec2 | null。
 *  - 可选软依赖（仅用于把 10px 吸附阈值换算成世界单位，缺失时自动降级）：
 *      scene.pixelsPerUnit: number
 *      scene.getPixelsPerUnit(): number
 *      scene.camera（仅当 isOrthographicCamera 时，用可视高度与 canvas 高度估算）
 *
 * 对 store 的依赖：
 *  - store.get()、store.actions.{ selectPart, setHover, addDrawPoint, finishContour,
 *    cancelDraw, commitDrawParts, assignHinge, bindSelectionTo, cancelBind }。
 *  - 绑定模式（bindParent）：子件集合先由 UI 选中（state.selectedPartIds），进入模式时
 *    store 计算合法父候选（state.bindCandidateIds）。交互层只做三件事：
 *      点击合法父候选 -> bindSelectionTo(parentId)（直接完成绑定，无确认按钮）；
 *      点击空白      -> cancelBind()（取消绑定，保留原选择）；
 *      其它（非法候选 / 已选子件 / 隐藏件）-> 不绑定、不选中、不 hover 高亮。
 *  - 绘制预览：setDrawPreview(point | null, snapVertexId | null)（§1 文档未列，store.js 已提供；
 *    仍按候选名防御式探测，缺失时降级为只用 setHover 高亮吸附顶点）。
 */

import { isPartVisibleInTree } from '../core/model.js';

/** 顶点吸附阈值：屏幕像素（§5 规定 10px） */
const SNAP_PX = 10;
/** 编辑拖动：顶点/边吸附阈值（屏幕像素） */
const EDIT_SNAP_EDGE_PX = 10;
/** 左键位移超过该值视为拖拽，不当成点击 */
const DRAG_PX = 4;
const PICK_DOUBLE_MS = 400; // 描图：两次点击间隔在此范围内视为双击
const PICK_DOUBLE_PX = 6;
/** 双击去重：两次点击屏幕距离不超过该值视为同一点 */
const DEDUPE_PX = 3;
/** 双击判定的时间窗口（毫秒） */
const DOUBLE_CLICK_MS = 350;

/**
 * @param {{ scene: object, store: object }} deps
 * @returns {{ destroy(): void }}
 */
export function createInteract2D({ scene, store, getDrawSnap } = {}) {
  const canvas = scene ? scene.canvas : null;
  const win = typeof window !== 'undefined' ? window : null;

  // ===== 局部交互状态（只属于交互层，不写入 store） =====
  let press = null; // 左键按下：{ pointerId, startX, startY, moved }
  let lastClick = null; // 上一次有效点击：{ time, x, y }（用于让双击的第二下不重复触发点击）
  let lastHoverKey = null; // 悬停去重键，避免 pointermove 高频写 store（null 表示尚未同步过）
  let lastPreviewKey = null; // drawPreview 去重键
  let drawFirstClient = null; // 当前轮廓首点的屏幕坐标（点首点闭合用）
  let drawFirstVertexId = null; // 首点若吸附了顶点，记录其 id
  let lastAddClient = null; // 最近一次 addDrawPoint 的屏幕坐标（双击去重）
  let lastAddVertexId = null; // 最近一次 addDrawPoint 吸附的顶点 id（同顶点去重）
  let destroyed = false;
  let editDrag = null; // { pointerId, descriptor, historyStarted, lastTarget }
  let lastEditHoverKey = null;
  let pointMarquee = null; // { pointerId, startX, startY, startWorld, el, moved }
  let pendingDrawPoint = null; // 画里按在草稿点上：{ pointerId, descriptor, startX, startY }，拖动=编辑、点击=继续画
  let segmentPress = null; // 按在线段上：拖动=整线平移，松开=插点
  let pendingEditPoint = null; // 按在点上：拖动才移动，原地松开=选中
  let lastPickClick = null; // 描图：上一次点击（区分单击/双击）
  let lastPickAction = null; // 描图：上一次单次动作（复制/插点），双击时回滚
  let rightPress = null; // 右键按下：{ pointerId, startX, startY, moved }（右键删点用）

  // 监听器登记表：destroy() 按表移除，保证不遗漏。
  const bindings = [];

  // ===== 通用小工具 =====

  function listen(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, options);
    bindings.push([target, type, handler, options]);
  }

  function getState() {
    return (store && typeof store.get === 'function' ? store.get() : null) || {};
  }

  function actions() {
    return (store && store.actions) || {};
  }

  function isVec2(v) {
    return Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]);
  }

  function worldDist(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  function clientDist(ev, c) {
    return Math.hypot(ev.clientX - c.x, ev.clientY - c.y);
  }

  // ===== scene 软封装（scene 方法缺失时一律安全返回 null） =====

  function pickAt(ev) {
    if (!scene || typeof scene.pick !== 'function') return null;
    return scene.pick(ev) || null;
  }

  function planePointAt(ev) {
    if (!scene || typeof scene.planePoint !== 'function') return null;
    const p = scene.planePoint(ev);
    return isVec2(p) ? [p[0], p[1]] : null;
  }

  /**
   * 估算“每世界单位对应多少屏幕像素”。
   * 依次尝试 scene 的可选能力，都无法确定时返回 0，调用方退化为
   * “pick 命中顶点即吸附”的近似策略（见 withinSnapPx）。
   * 说明：§4 契约没有像素→世界换算接口，这里只是尽力而为的软依赖；
   * pick 在 2D 下本身按 ~8px 屏幕阈值拾取顶点，因此命中即近似落在 10px 吸附范围内。
   */
  function pixelsPerWorld() {
    if (scene && Number.isFinite(scene.pixelsPerUnit) && scene.pixelsPerUnit > 0) {
      return scene.pixelsPerUnit;
    }
    if (scene && typeof scene.getPixelsPerUnit === 'function') {
      const v = scene.getPixelsPerUnit();
      if (Number.isFinite(v) && v > 0) return v;
    }
    const cam = scene && scene.camera;
    if (cam && cam.isOrthographicCamera) {
      const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
      const worldHeight = (cam.top - cam.bottom) / zoom;
      const px = canvas ? canvas.clientHeight || canvas.height : 0;
      if (worldHeight > 0 && px > 0) return px / worldHeight;
    }
    return 0;
  }

  /** 指针世界坐标与吸附顶点是否在 10px 屏幕范围内 */
  function withinSnapPx(ev, pointerWorld, snapWorld) {
    const ppw = pixelsPerWorld();
    if (ppw > 0) return worldDist(pointerWorld, snapWorld) * ppw <= SNAP_PX;
    // scene 未暴露像素比 → 近似策略：pick 已按 ~8px 阈值命中顶点，命中即视为吸附。
    // （放大后 pick 阈值和这里一起失效的风险由 scene 的 pick 实现兜底。）
    return true;
  }

  /**
   * 解析绘制模式下的指针：世界坐标 + 吸附顶点。
   * @returns {{ point: [number, number] | null, vertexId: string | null }}
   */
  function resolveDrawPointer(ev) {
    const state = getState();
    const pick = pickAt(ev);
    const raw = planePointAt(ev);
    const snapEnabled = ev && ev.altKey
      ? false
      : (typeof getDrawSnap === 'function' ? getDrawSnap() !== false : true);

    if (!snapEnabled || state.showGuides === false) return { point: raw, vertexId: null, snapType: null };

    if (pick && pick.kind === 'vertex' && pick.vertexId && state.vertices) {
      const vert = state.vertices[pick.vertexId];
      if (vert && isVec2(vert.pos)) {
        const snapped = [vert.pos[0], vert.pos[1]];
        // 指针不在 z=0 平面上时无法比较屏幕距离，直接采用顶点坐标（等价于强制吸附）。
        if (!raw) return { point: snapped, vertexId: pick.vertexId, snapType: 'vertex' };
        if (withinSnapPx(ev, raw, snapped)) return { point: snapped, vertexId: pick.vertexId, snapType: 'vertex' };
      }
    }
    // 参考边投影吸附：只落在边上，不切分参考线、不取整条边。
    // 指针压在草稿几何上时不吸附参考边（与点击优先级一致：草稿点/线段优先）。
    const overDraft = raw ? (nearestDraftPointAt(ev, state) || nearestDraftSegmentAt(ev, state)) : null;
    if (raw && !overDraft) {
      const edge = nearestGuideEdgeAt(ev, state, SNAP_PX);
      if (edge) {
        const seg = state.lineSegs[edge.id];
        const va = seg && state.vertices[seg.a];
        const vb = seg && state.vertices[seg.b];
        if (va && vb && isVec2(va.pos) && isVec2(vb.pos)) {
          return {
            point: projectionOnSegment(raw, va.pos, vb.pos),
            vertexId: null,
            edgeId: edge.id,
            snapType: 'edge',
          };
        }
      }
    }
    return { point: raw, vertexId: null, snapType: null };
  }

  let measureSnapCache = null;

  /** 测量吸附候选：只收集可见零件的端点和边；缓存到 parts/lineSegs/isolate 变化。 */
  function measureSnapCandidates(state) {
    const parts = state.parts || {};
    const segs = state.lineSegs || {};
    const verts = state.vertices || {};
    const isolateA = state.isolatePartIds || [];
    const isolateB = state.isolatePartId || null;
    if (
      measureSnapCache &&
      measureSnapCache.parts === parts &&
      measureSnapCache.segs === segs &&
      measureSnapCache.verts === verts &&
      measureSnapCache.isolateA === isolateA &&
      measureSnapCache.isolateB === isolateB
    ) {
      return measureSnapCache;
    }
    const isolate = new Set();
    for (const id of Array.isArray(isolateA) ? isolateA : []) isolate.add(id);
    if (isolateB) isolate.add(isolateB);
    const vertexMap = new Map();
    const edgeMap = new Map();
    for (const partId of Object.keys(parts)) {
      const part = parts[partId];
      if (!part || !isPartVisibleInTree(parts, partId)) continue;
      if (isolate.size > 0 && !isolate.has(partId)) continue;
      const edgeIds = Array.isArray(part.edgeIds) ? part.edgeIds : [];
      for (const edgeId of edgeIds) {
        const seg = segs[edgeId];
        const va = seg && verts[seg.a];
        const vb = seg && verts[seg.b];
        if (!va || !vb || !isVec2(va.pos) || !isVec2(vb.pos)) continue;
        if (!edgeMap.has(edgeId)) {
          edgeMap.set(edgeId, { id: edgeId, a: va.pos, b: vb.pos });
        }
        if (!vertexMap.has(seg.a)) vertexMap.set(seg.a, { id: seg.a, pos: va.pos });
        if (!vertexMap.has(seg.b)) vertexMap.set(seg.b, { id: seg.b, pos: vb.pos });
      }
    }
    measureSnapCache = {
      parts,
      segs,
      verts,
      isolateA,
      isolateB,
      vertices: Array.from(vertexMap.values()),
      edges: Array.from(edgeMap.values()),
    };
    return measureSnapCache;
  }

  /**
   * 独立于 pick 阈值的 10px 最近吸附：pick 只在 6/8px 内命中，
   * 用户停在边线附近但未命中顶点/边时这里仍能吸附并给出反馈。
   */
  function nearestMeasureSnap(raw, state) {
    if (!raw) return null;
    const ppw = pixelsPerWorld();
    if (!(ppw > 0)) return null;
    const maxDist = SNAP_PX / ppw;
    const candidates = measureSnapCandidates(state);
    let bestVertex = null;
    let bestVertexDist = maxDist;
    for (const vertex of candidates.vertices) {
      const d = worldDist(raw, vertex.pos);
      if (d <= bestVertexDist) {
        bestVertexDist = d;
        bestVertex = vertex;
      }
    }
    if (bestVertex) {
      return {
        point: [bestVertex.pos[0], bestVertex.pos[1]],
        vertexId: bestVertex.id,
        snapType: 'vertex',
      };
    }
    let bestEdge = null;
    let bestEdgePoint = null;
    let bestEdgeDist = maxDist;
    for (const edge of candidates.edges) {
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const len2 = dx * dx + dy * dy;
      if (len2 <= 1e-12) continue;
      const t = Math.min(1, Math.max(0, ((raw[0] - edge.a[0]) * dx + (raw[1] - edge.a[1]) * dy) / len2));
      const point = [edge.a[0] + dx * t, edge.a[1] + dy * t];
      const d = worldDist(raw, point);
      if (d <= bestEdgeDist) {
        bestEdgeDist = d;
        bestEdge = edge;
        bestEdgePoint = point;
      }
    }
    if (bestEdge) {
      return {
        point: bestEdgePoint,
        edgeId: bestEdge.id,
        snapType: 'edge',
      };
    }
    return null;
  }

  /**
   * 测量取点：优先吸附到零件顶点；其次投影到零件边线；否则用原始平面点。
   * 只认属于零件的顶点/边，参考线/loose guide 不吸附。
   */
  function resolveMeasurePointer(ev) {
    const state = getState();
    const pick = pickAt(ev);
    const raw = planePointAt(ev);
    const partId = partIdFromPick(pick, state);

    if (pick && pick.kind === 'vertex' && pick.vertexId && partId && state.vertices) {
      const vert = state.vertices[pick.vertexId];
      if (vert && isVec2(vert.pos)) {
        const snapped = [vert.pos[0], vert.pos[1]];
        if (!raw) return { point: snapped, vertexId: pick.vertexId, snapType: 'vertex' };
        if (withinSnapPx(ev, raw, snapped)) return { point: snapped, vertexId: pick.vertexId, snapType: 'vertex' };
      }
    }

    if (pick && pick.kind === 'edge' && pick.edgeId && partId) {
      const seg = state.lineSegs && state.lineSegs[pick.edgeId];
      const va = seg && state.vertices ? state.vertices[seg.a] : null;
      const vb = seg && state.vertices ? state.vertices[seg.b] : null;
      const a = va && isVec2(va.pos) ? va.pos : null;
      const b = vb && isVec2(vb.pos) ? vb.pos : null;
      if (a && b) {
        if (!raw) {
          return {
            point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
            edgeId: pick.edgeId,
            snapType: 'edge',
          };
        }
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        if (len2 > 1e-12) {
          const t = Math.min(1, Math.max(0, ((raw[0] - a[0]) * dx + (raw[1] - a[1]) * dy) / len2));
          return {
            point: [a[0] + dx * t, a[1] + dy * t],
            edgeId: pick.edgeId,
            snapType: 'edge',
          };
        }
      }
    }

    // pick 的顶点/边阈值只有 8/6px；测量始终按 10px 再做一次最近吸附，
    // 保证停在边线附近也能吸附，并把吸附对象交给 SVG 做橙色反馈。
    const searched = nearestMeasureSnap(raw, state);
    if (searched) return searched;

    return { point: raw, vertexId: null, snapType: null };
  }

  /**
   * Pick -> 所属零件 id。scene 的 vertex/edge Pick 里 partId 是可选字段，
   * 缺失时从 lineSegs / 零件的 edgeIds 反查，尽量让 select / bindParent 可用。
   */
  function partIdFromPick(pick, state) {
    if (!pick) return null;
    if (pick.partId) return pick.partId;

    const parts = state.parts || {};
    const order = Array.isArray(state.partOrder) && state.partOrder.length
      ? state.partOrder
      : Object.keys(parts);

    if (pick.edgeId) {
      for (const id of order) {
        const part = parts[id];
        if (part && Array.isArray(part.edgeIds) && part.edgeIds.includes(pick.edgeId)) return id;
      }
    }
    if (pick.vertexId) {
      const segs = state.lineSegs || {};
      for (const id of order) {
        const part = parts[id];
        if (!part || !Array.isArray(part.edgeIds)) continue;
        for (const edgeId of part.edgeIds) {
          const seg = segs[edgeId];
          if (seg && (seg.a === pick.vertexId || seg.b === pick.vertexId)) return id;
        }
      }
    }
    return null;
  }

  // ===== 悬停（select / assignHinge / bindParent 共用） =====

  function makeHover(pick, state) {
    if (!pick) return null;
    const partId = partIdFromPick(pick, state) || null;
    const edgeId = pick.kind === 'edge' && pick.edgeId ? pick.edgeId : null;
    const vertexId = pick.kind === 'vertex' && pick.vertexId ? pick.vertexId : null;
    if (!partId && !edgeId && !vertexId) return null;
    // 三项都显式传 null，避免 store 合并旧值时残留上一次高亮。
    return { partId, edgeId, vertexId };
  }

  function pushHover(hover) {
    const key = hover
      ? `${hover.partId || ''}|${hover.edgeId || ''}|${hover.vertexId || ''}`
      : '';
    if (key === lastHoverKey) return;
    lastHoverKey = key;
    const a = actions();
    if (typeof a.setHover === 'function') a.setHover(hover);
  }

  /** 绑定模式合法父候选：由 store 在进入 bindParent 时计算并维护（state.bindCandidateIds）。 */
  function isBindCandidate(state, partId) {
    if (!partId) return false;
    const ids = Array.isArray(state.bindCandidateIds) ? state.bindCandidateIds : [];
    return ids.includes(partId);
  }

  function updateHover(ev) {
    const state = getState();
    // 2D 静息且已有选中零件：不显示零件/边 hover（整体移动只用手柄），
    // 但顶点圆点已不再常驻，仍保留「hover 到顶点时出现一个点」的提示。
    if (state && state.view === '2d' && state.mode === 'select' && state.selectedPartId) {
      const pick = pickAt(ev);
      pushHover(
        pick && pick.kind === 'vertex' && pick.vertexId
          ? { partId: null, edgeId: null, vertexId: pick.vertexId }
          : null,
      );
      return;
    }
    const pick = pickAt(ev);

    // 绑定模式：只对合法父候选做 hover 高亮；
    // 非法父候选 / 已选子件 / 隐藏件由 scene 低透明显示，交互层不高亮也不选中它们。
    if (state.mode === 'bindParent') {
      const partId = partIdFromPick(pick, state);
      pushHover(isBindCandidate(state, partId) ? { partId, edgeId: null, vertexId: null } : null);
      return;
    }

    pushHover(makeHover(pick, state));
  }

  // ===== drawPreview / snapVertexId（§5 要求；store.js 已提供 setDrawPreview，仍做防御式探测） =====

  function writeDrawPreview(point, vertexId, snapType = null) {
    const a = actions();
    const apply = a.setDrawPreview || a.updateDrawPreview || a.setDrawSnap;
    if (typeof apply === 'function') {
      apply(point, vertexId, snapType);
      return true;
    }
    // 降级：至少高亮吸附顶点；drawPreview 由 scene 从 state 读取，没有 action 时无法更新。
    if (typeof a.setHover === 'function') {
      pushHover(vertexId ? { partId: null, edgeId: null, vertexId } : null);
    }
    return false;
  }

  function clearDrawPreview() {
    lastPreviewKey = null;
    const a = actions();
    const apply = a.setDrawPreview || a.updateDrawPreview || a.setDrawSnap;
    if (typeof apply === 'function') apply(null, null);
    else if (typeof a.setHover === 'function') pushHover(null);
  }

  function updateDrawPreview(ev) {
    const { point, vertexId, snapType } = resolveDrawPointer(ev);
    // pointermove 频率高：位置与吸附类型都没变就不写 store。
    const key = point
      ? `${point[0]},${point[1]}|${vertexId || ''}|${snapType || ''}`
      : `null|${vertexId || ''}|${snapType || ''}`;
    if (key === lastPreviewKey) return;
    lastPreviewKey = key;
    writeDrawPreview(point, vertexId, snapType);
  }

  // ===== 绘制轮廓 =====

  function resetDrawTracking() {
    drawFirstClient = null;
    drawFirstVertexId = null;
    lastAddClient = null;
    lastAddVertexId = null;
  }

  /** 点击点是否落在当前轮廓首点附近（点首点闭合） */
  function isNearFirstPoint(ev, point, vertexId, firstPoint) {
    // 首点吸附过顶点：再次命中同一顶点即闭合（无需像素比，最可靠）。
    if (drawFirstVertexId && vertexId && drawFirstVertexId === vertexId) return true;
    // 首点的屏幕坐标（首点是本交互层加进去的，通常有记录）。
    if (drawFirstClient && clientDist(ev, drawFirstClient) <= SNAP_PX) return true;
    // 世界坐标 + 像素比兜底（例如交互层重建后没有屏幕坐标记录）。
    const ppw = pixelsPerWorld();
    if (ppw > 0 && isVec2(firstPoint)) return worldDist(point, firstPoint) * ppw <= SNAP_PX;
    // 无法可靠判断时不闭合，用户仍可用 Enter / 双击完成。
    return false;
  }

  function finishContour() {
    const a = actions();
    if (typeof a.finishContour === 'function') a.finishContour();
    // store 校验失败（点数不足）时 drawPoints 会保留，本地首点跟踪也要保留以便继续闭合。
    if (!(getState().drawPoints || []).length) resetDrawTracking();
    clearDrawPreview();
  }

  function cancelDraw() {
    const a = actions();
    if (typeof a.cancelDraw === 'function') a.cancelDraw();
    resetDrawTracking();
    clearDrawPreview();
  }

  /** Ctrl/Cmd+Enter：把已完成轮廓 + 正在描的闭环提交成零件（对应 §6 绘制指引） */
  function commitDrawings() {
    const state = getState();
    const a = actions();
    if ((state.drawPoints || []).length >= 3 && typeof a.finishContour === 'function') {
      a.finishContour(); // 先把当前闭环收进 drawContours
    }
    if (typeof a.commitDrawParts === 'function') a.commitDrawParts();
    resetDrawTracking();
    clearDrawPreview();
  }

  // ===== 草稿命中测试（画/调整：点已有草稿点、点草稿线段插点） =====
  const DRAFT_POINT_HIT_PX = 12;
  const DRAFT_EDGE_HIT_PX = 6;
  const EDGE_ENDPOINT_EXCLUDE_PX = 12; // 靠近两端 12px 内只认端点，不做边线命中

  function draftPointTargets(state) {
    const out = [];
    const points = Array.isArray(state.drawPoints) ? state.drawPoints : [];
    points.forEach((p, index) => {
      if (isVec2(p)) out.push({ target: { kind: 'chain', index }, pos: [p[0], p[1]] });
    });
    const rings = Array.isArray(state.drawContours) ? state.drawContours : [];
    rings.forEach((ring, contourIndex) => {
      if (!Array.isArray(ring)) return;
      ring.forEach((p, pointIndex) => {
        if (isVec2(p)) out.push({ target: { kind: 'contour', contourIndex, pointIndex }, pos: [p[0], p[1]] });
      });
    });
    const opens = Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
    opens.forEach((points, chainIndex) => {
      if (!Array.isArray(points)) return;
      points.forEach((p, pointIndex) => {
        if (isVec2(p)) out.push({ target: { kind: 'open', chainIndex, pointIndex }, pos: [p[0], p[1]] });
      });
    });
    return out;
  }

  function nearestDraftPointAt(ev, state) {
    const raw = planePointAt(ev);
    const ppw = pixelsPerWorld();
    if (!raw || !(ppw > 0)) return null;
    const maxDist = DRAFT_POINT_HIT_PX / ppw;
    let best = null;
    let bestDist = maxDist;
    for (const item of draftPointTargets(state)) {
      const d = worldDist(raw, item.pos);
      if (d <= bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  function projectionOnSegment(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-18) return [a[0], a[1]];
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    return [a[0] + t * dx, a[1] + t * dy];
  }

  function projectionParam(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-18) return 0;
    return Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  }

  /** 投影点是否落在“端点禁区”内（屏幕像素）。 */
  function nearSegmentEndpoint(p, a, b, ppw, excludePx = EDGE_ENDPOINT_EXCLUDE_PX) {
    if (!(ppw > 0)) return false;
    const t = projectionParam(p, a, b);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.min(t, 1 - t) * len * ppw < excludePx;
  }

  function draftSegmentTargets(state) {
    const out = [];
    const points = Array.isArray(state.drawPoints) ? state.drawPoints : [];
    for (let i = 0; i < points.length - 1; i++) {
      if (isVec2(points[i]) && isVec2(points[i + 1])) {
        out.push({ target: { kind: 'chain', index: i }, a: points[i], b: points[i + 1] });
      }
    }
    const opens = Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
    opens.forEach((points, chainIndex) => {
      if (!Array.isArray(points)) return;
      for (let i = 0; i < points.length - 1; i++) {
        if (isVec2(points[i]) && isVec2(points[i + 1])) {
          out.push({ target: { kind: 'open', chainIndex, pointIndex: i }, a: points[i], b: points[i + 1] });
        }
      }
    });
    const rings = Array.isArray(state.drawContours) ? state.drawContours : [];
    rings.forEach((ring, contourIndex) => {
      if (!Array.isArray(ring) || ring.length < 2) return;
      const closed = isVec2(ring[0]) && isVec2(ring[ring.length - 1]) &&
        worldDist(ring[0], ring[ring.length - 1]) <= 1e-9;
      const count = closed ? ring.length - 1 : ring.length;
      for (let i = 0; i < count; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if (isVec2(a) && isVec2(b) && worldDist(a, b) > 1e-9) {
          out.push({ target: { kind: 'contour', contourIndex, pointIndex: i }, a, b });
        }
      }
    });
    return out;
  }

  function nearestDraftSegmentAt(ev, state) {
    const raw = planePointAt(ev);
    const ppw = pixelsPerWorld();
    if (!raw || !(ppw > 0)) return null;
    const maxDist = DRAFT_EDGE_HIT_PX / ppw;
    let best = null;
    let bestDist = maxDist;
    for (const item of draftSegmentTargets(state)) {
      if (nearSegmentEndpoint(raw, item.a, item.b, ppw)) continue;
      const d = pointSegmentDistance(raw, item.a, item.b);
      if (d <= bestDist) {
        bestDist = d;
        best = item;
      }
    }
    if (!best) return null;
    return { target: best.target, point: projectionOnSegment(raw, best.a, best.b), a: best.a, b: best.b };
  }

  /** 零件编辑：在选中零件的边附近取投影点。 */
  function nearestPartEdgeHit(ev, state, partId) {
    const raw = planePointAt(ev);
    const ppw = pixelsPerWorld();
    if (!raw || !(ppw > 0)) return null;
    const part = state.parts && state.parts[partId];
    if (!part || !Array.isArray(part.edgeIds)) return null;
    const maxDist = DRAFT_EDGE_HIT_PX / ppw;
    let best = null;
    let bestDist = maxDist;
    for (const edgeId of part.edgeIds) {
      const seg = state.lineSegs && state.lineSegs[edgeId];
      if (!seg) continue;
      const va = state.vertices && state.vertices[seg.a];
      const vb = state.vertices && state.vertices[seg.b];
      if (!va || !vb || !isVec2(va.pos) || !isVec2(vb.pos)) continue;
      if (nearSegmentEndpoint(raw, va.pos, vb.pos, ppw)) continue;
      const d = pointSegmentDistance(raw, va.pos, vb.pos);
      if (d <= bestDist) {
        bestDist = d;
        best = { partId, edgeId, point: projectionOnSegment(raw, va.pos, vb.pos), a: va.pos, b: vb.pos };
      }
    }
    return best;
  }

  /**
   * 草稿点/线的“更近者优先”命中：直接压在线段上时给线让路，
   * 只有明显更靠近端点时才拖点（避免短直线/靠近端点时永远拖到点）。
   */
  function nearestDraftEditHit(ev, state) {
    const raw = planePointAt(ev);
    const ppw = pixelsPerWorld();
    if (!raw || !(ppw > 0)) return null;
    const point = nearestDraftPointAt(ev, state);
    const segment = nearestDraftSegmentAt(ev, state);
    if (!point && !segment) return null;
    if (!point) return { kind: 'segment', ...segment };
    if (!segment) return { kind: 'point', ...point };
    const pointDist = worldDist(raw, point.pos);
    const segmentDist = worldDist(raw, segment.point);
    if (segmentDist + 1.5 / ppw < pointDist) return { kind: 'segment', ...segment };
    return { kind: 'point', ...point };
  }

  /** 草稿线段的两个端点描述符（用于整线平移）。 */
  function draftSegmentEndpoints(state, target) {
    if (!target) return null;
    // 注意形状：segmentPress.origins 需要 { descriptor, pos }；
    // 这里如果直接返回描述符，item.descriptor 会是 undefined，
    // 蓝色高亮能动（用 pos），但几何永远不会移动（moveEditPoints 拿不到点）。
    const mk = (kind, extra, pos) => ({
      descriptor: { kind, ...extra },
      pos: [pos[0], pos[1]],
    });
    if (target.kind === 'chain') {
      const pts = state.drawPoints || [];
      const i = target.index;
      if (!isVec2(pts[i]) || !isVec2(pts[i + 1])) return null;
      return [mk('draw', { index: i }, pts[i]), mk('draw', { index: i + 1 }, pts[i + 1])];
    }
    if (target.kind === 'open') {
      const chain = (state.draftOpenChains || [])[target.chainIndex];
      const i = target.pointIndex;
      if (!Array.isArray(chain) || !isVec2(chain[i]) || !isVec2(chain[i + 1])) return null;
      return [
        mk('open', { chainIndex: target.chainIndex, pointIndex: i }, chain[i]),
        mk('open', { chainIndex: target.chainIndex, pointIndex: i + 1 }, chain[i + 1]),
      ];
    }
    if (target.kind === 'contour') {
      const ring = (state.drawContours || [])[target.contourIndex];
      const i = target.pointIndex;
      if (!Array.isArray(ring) || !isVec2(ring[i])) return null;
      const j = (i + 1) % ring.length;
      if (!isVec2(ring[j])) return null;
      return [
        mk('contour', { contourIndex: target.contourIndex, pointIndex: i }, ring[i]),
        mk('contour', { contourIndex: target.contourIndex, pointIndex: j }, ring[j]),
      ];
    }
    return null;
  }

  function beginSegmentMove(ev, info) {
    clearDrawPreview();
    if (!info.selectionSet) {
      const a = actions();
      info.selectionSet = true;
      if (typeof a.setEditSelectionList === 'function') {
        a.setEditSelectionList(info.origins.map((item) => item.descriptor));
      }
      const edge = info.origins.length >= 2
        ? { a: info.origins[0].pos, b: info.origins[1].pos }
        : null;
      if (edge && typeof a.setEditEdgeSelection === 'function') a.setEditEdgeSelection(edge);
      if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
      if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
    }
    try {
      if (canvas && typeof canvas.setPointerCapture === 'function' && !canvas.hasPointerCapture?.(ev.pointerId)) {
        canvas.setPointerCapture(ev.pointerId);
      }
    } catch { /* ignore */ }
    const delta = [0, 0];
    const raw = planePointAt(ev);
    if (!raw || !info.startWorld) return;
    delta[0] = raw[0] - info.startWorld[0];
    delta[1] = raw[1] - info.startWorld[1];
    const a = actions();
    const entries = info.origins.map((item) => ({
      point: item.descriptor,
      target: [item.pos[0] + delta[0], item.pos[1] + delta[1]],
    }));
    if (typeof a.moveEditPoints === 'function') {
      const result = a.moveEditPoints(entries, { history: !info.historyUsed, historyGroup: info.group });
      info.historyUsed = true;
      if ((!result || !result.ok) && typeof a.setToast === 'function') {
        a.setToast('整线拖动失败：' + info.origins.map((item) => item.descriptor && item.descriptor.kind).join(','));
      }
    } else {
      entries.forEach((entry, index) => {
        if (typeof a.moveEditPoint === 'function') {
          a.moveEditPoint(entry.target, {
            point: entry.point,
            history: !info.historyUsed && index === 0,
            historyGroup: info.group,
          });
          info.historyUsed = true;
        }
      });
    }
    if (info.origins.length >= 2 && typeof a.setEditEdgeSelection === 'function') {
      a.setEditEdgeSelection({
        a: [info.origins[0].pos[0] + delta[0], info.origins[0].pos[1] + delta[1]],
        b: [info.origins[1].pos[0] + delta[0], info.origins[1].pos[1] + delta[1]],
      });
    }
  }

  /**
   * draw 模式左键点击：加一个轮廓点。
   * 防御：drawPoints 为空、planePoint 返回 null 都安全返回（状态提示由 store 负责）。
   */
  function handleDrawClick(ev) {
    const state = getState();
    const points = Array.isArray(state.drawPoints) ? state.drawPoints : [];
    // 轮廓被外部清空（取消 / 提交）时同步本地跟踪。
    if (points.length === 0) resetDrawTracking();

    const { point, vertexId } = resolveDrawPointer(ev);
    if (!point) return; // 指针不在 z=0 平面：不写入。
    const a = actions();

    // 1) 点首点闭合：首点附近 + 至少已有 2 点。
    if (points.length >= 2 && isNearFirstPoint(ev, point, vertexId, points[0])) {
      finishContour();
      return;
    }

    // 2) 命中已有草稿点：空闲时以它为起点；正在画时把它的坐标接到当前链。
    const pointHit = nearestDraftPointAt(ev, state);
    if (pointHit) {
      // 闭合点：单击 = 选中，不连线、不拉橡皮筋。
      if (pointHit.target.kind === 'contour') {
        if (typeof a.setEditSelection === 'function') {
          a.setEditSelection({ ...pointHit.target, pos: undefined });
        }
        return;
      }
      if (points.length === 0) {
        if (typeof a.startDrawFromPoint === 'function') a.startDrawFromPoint(pointHit.target);
        return;
      }
      if (pointHit.target.kind === 'chain') return; // 当前链自身的点：不重复
      const last = points[points.length - 1];
      if (isVec2(last) && worldDist(pointHit.pos, last) <= 1e-9) return;
      // 落在别的开放链端点上 = 连回去，本次绘制结束（不再拉橡皮筋）。
      if (pointHit.target.kind === 'open') {
        const chain = Array.isArray(state.draftOpenChains)
          ? state.draftOpenChains[pointHit.target.chainIndex]
          : null;
        const isEndpoint = Array.isArray(chain) && chain.length >= 2 &&
          (pointHit.target.pointIndex === 0 || pointHit.target.pointIndex === chain.length - 1);
        if (isEndpoint && typeof a.endDrawAtOpenEndpoint === 'function') {
          a.endDrawAtOpenEndpoint(pointHit.target);
          resetDrawTracking();
          clearDrawPreview();
          return;
        }
      }
      if (typeof a.addDrawPoint === 'function') a.addDrawPoint(pointHit.pos, null);
      lastAddClient = { x: ev.clientX, y: ev.clientY };
      lastAddVertexId = null;
      return;
    }

    // 3) 命中草稿线段：空闲时插点（切一刀）；正在画时吸附到该线并把落点接到当前链。
    const segmentHit = nearestDraftSegmentAt(ev, state);
    if (segmentHit) {
      if (points.length === 0) {
        if (typeof a.insertDraftPoint === 'function') {
          a.insertDraftPoint(segmentHit.target, segmentHit.point);
        }
        return;
      }
      if (segmentHit.target.kind === 'chain') return; // 当前链自身的线：不自我穿插
      const last = points[points.length - 1];
      if (isVec2(last) && worldDist(segmentHit.point, last) <= 1e-9) return;
      if (typeof a.addDrawPoint === 'function') a.addDrawPoint(segmentHit.point, null);
      lastAddClient = { x: ev.clientX, y: ev.clientY };
      lastAddVertexId = null;
      return;
    }

    // 4) 与上一点重合（重复吸附同一顶点 / 同一世界坐标）不重复加点，避免零长边。
    if (points.length >= 1) {
      if (lastAddVertexId && vertexId && lastAddVertexId === vertexId) return;
      const last = points[points.length - 1];
      if (isVec2(last) && worldDist(point, last) <= 1e-9) return;
    }

    // 5) 双击完成轮廓时第二下 pointerup 与上一次点击同点：忽略，交给 dblclick 处理。
    if (lastAddClient && clientDist(ev, lastAddClient) <= DEDUPE_PX) return;

    if (typeof a.addDrawPoint !== 'function') return;
    a.addDrawPoint(point, vertexId || null);

    if (points.length === 0) {
      drawFirstClient = { x: ev.clientX, y: ev.clientY };
      drawFirstVertexId = vertexId || null;
    }
    lastAddClient = { x: ev.clientX, y: ev.clientY };
    lastAddVertexId = vertexId || null;
    // 注：store.addDrawPoint 会把 drawPreview/snapVertexId 设为刚加入的点，
    // 这里不清空预览，下一次 pointermove 会自然刷新。
  }

  // ===== 各模式的点击处理 =====

  function handleSelectClick(ev) {
    const state = getState();
    // 3D 视图的选择由 scene 的 onPick 统一处理，避免同一次点击被两处重复 selectPart
    //（多选模式下会变成选中后立即取消）。
    if (state.view === '3d') return;
    const partId = partIdFromPick(pickAt(ev), state);
    const a = actions();
    if (typeof a.selectPart === 'function') a.selectPart(partId || null);
    if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
  }

  function handleAssignHingeClick(ev) {
    const state = getState();
    const pick = pickAt(ev);
    if (!pick || pick.kind !== 'edge' || !pick.edgeId) return;
    // selectedPartId 可能为 null：store.assignHinge 会校验并写 status（「请先选中一个零件」/「线段不属于该零件」），
    // 因此这里直接交给 store，交互层不崩、也不重复实现提示文案。
    const a = actions();
    if (typeof a.assignHinge === 'function') a.assignHinge(state.selectedPartId || null, pick.edgeId);
  }

  /**
   * bindParent 模式点击（无确认按钮的新流程）：
   *  - 点击合法父候选（state.bindCandidateIds 内）-> bindSelectionTo(parentId) 直接完成绑定；
   *  - 点击空白 -> cancelBind()：取消绑定并回到选择工具，原选择保留（由 store 负责）；
   *  - 点击非法候选（含已选子件/其后代/隐藏件）-> 不绑定、不选中，交给 scene 低透明显示。
   * 合法性以 store 维护的 bindCandidateIds 为准；交互层不缓存候选，避免与 store 状态不同步。
   */
  function handleBindClick(ev) {
    const state = getState();
    if (state.view === '3d') return; // 绑定工具只存在于图纸模式（App 切 3D 时也会强制回 select）
    const partId = partIdFromPick(pickAt(ev), state);
    const a = actions();

    if (!partId) {
      // 空白处：取消绑定，保留原选择。
      if (typeof a.cancelBind === 'function') a.cancelBind();
      pushHover(null);
      return;
    }
    if (!isBindCandidate(state, partId)) return; // 非法候选：不绑定、不选中
    if (typeof a.bindSelectionTo === 'function') a.bindSelectionTo(partId);
    pushHover(null);
  }

  /** 尺寸校准：点击两个点（可吸附顶点），坐标写入 store，第二点后 UI 弹窗。 */
  function handleCalibrationClick(ev) {
    const { point, vertexId } = resolveDrawPointer(ev);
    if (!point) return;
    const a = actions();
    if (typeof a.addCalibrationPoint === 'function') a.addCalibrationPoint(point, vertexId);
    if (typeof a.setCalibrationHover === 'function') a.setCalibrationHover(null);
  }

  function updateCalibrationHover(ev) {
    const { point } = resolveDrawPointer(ev);
    const a = actions();
    if (typeof a.setCalibrationHover === 'function') a.setCalibrationHover(point);
  }

  function handleMeasureClick(ev) {
    const { point, vertexId, edgeId, snapType } = resolveMeasurePointer(ev);
    if (!point) return;
    const a = actions();
    if (typeof a.addMeasurePoint === 'function') a.addMeasurePoint(point, snapType || null, vertexId || edgeId || null);
    if (typeof a.setMeasureHover === 'function') a.setMeasureHover(null);
  }

  function updateMeasureHover(ev) {
    const { point, edgeId, snapType } = resolveMeasurePointer(ev);
    const a = actions();
    if (typeof a.setMeasureHover === 'function') a.setMeasureHover(point, snapType || null, edgeId || null);
  }

  function handleClick(ev) {
    if (destroyed) return;
    switch (getState().mode) {
      case 'select':
        handleSelectClick(ev);
        break;
      case 'draw':
        handleDrawClick(ev);
        break;
      case 'assignHinge':
        handleAssignHingeClick(ev);
        break;
      case 'bindParent':
        handleBindClick(ev);
        break;
      case 'calibrate':
        handleCalibrationClick(ev);
        break;
      case 'measure':
        handleMeasureClick(ev);
        break;
      default:
        // fold / 未知模式：2D 图纸不处理（折叠由 UI 滑块或 3D 拖拽负责）。
        break;
    }
  }

  // ===== SVG 选点模式：框选 guide 顶点 =====

  function marqueeContainer() {
    return canvas && canvas.parentElement ? canvas.parentElement : null;
  }

  function ensureMarqueeEl() {
    if (pointMarquee && pointMarquee.el) return pointMarquee.el;
    const parent = marqueeContainer();
    if (!parent || typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = pointMarquee && pointMarquee.erase
      ? 'pfd-point-marquee pfd-point-marquee--remove'
      : 'pfd-point-marquee';
    parent.appendChild(el);
    return el;
  }

  function updateMarqueeEl(ev) {
    if (!pointMarquee) return;
    if (Math.hypot(ev.clientX - pointMarquee.startX, ev.clientY - pointMarquee.startY) > DRAG_PX) {
      pointMarquee.moved = true;
    }
    const parent = marqueeContainer();
    if (!parent) return;
    const rect = parent.getBoundingClientRect ? parent.getBoundingClientRect() : { left: 0, top: 0 };
    const x1 = Math.min(pointMarquee.startX, ev.clientX);
    const y1 = Math.min(pointMarquee.startY, ev.clientY);
    const x2 = Math.max(pointMarquee.startX, ev.clientX);
    const y2 = Math.max(pointMarquee.startY, ev.clientY);
    const el = ensureMarqueeEl();
    if (!el) return;
    el.className = pointMarquee.erase
      ? 'pfd-point-marquee pfd-point-marquee--remove'
      : 'pfd-point-marquee';
    pointMarquee.el = el;
    el.style.display = 'block';
    el.style.left = (x1 - rect.left) + 'px';
    el.style.top = (y1 - rect.top) + 'px';
    el.style.width = Math.max(0, x2 - x1) + 'px';
    el.style.height = Math.max(0, y2 - y1) + 'px';
  }

  function removeMarqueeEl() {
    if (pointMarquee && pointMarquee.el && pointMarquee.el.parentElement) {
      pointMarquee.el.parentElement.removeChild(pointMarquee.el);
    }
    if (pointMarquee) pointMarquee.el = null;
  }

  const GUIDE_POINT_HIT_PX = 12;
  const GUIDE_EDGE_HIT_PX = 6;

  function nearestGuideVertexAt(ev, state) {
    const p = planePointAt(ev);
    const px = pixelsPerWorld();
    if (!p || !(px > 0)) return null;
    let best = null;
    for (const [id, vertex] of Object.entries(state.vertices || {})) {
      if (!vertex || vertex.guide !== true || !isVec2(vertex.pos)) continue;
      const d = Math.hypot(vertex.pos[0] - p[0], vertex.pos[1] - p[1]) * px;
      if (d <= GUIDE_POINT_HIT_PX && (!best || d < best.distance)) best = { id, distance: d };
    }
    return best;
  }

  function pointSegmentDistance(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= 1e-18) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }

  function nearestGuideEdgeAt(ev, state, maxPx = GUIDE_EDGE_HIT_PX) {
    const p = planePointAt(ev);
    const px = pixelsPerWorld();
    if (!p || !(px > 0)) return null;
    let best = null;
    for (const [id, seg] of Object.entries(state.lineSegs || {})) {
      if (!seg || seg.guide !== true) continue;
      const a = state.vertices[seg.a];
      const b = state.vertices[seg.b];
      if (!a || !b || !isVec2(a.pos) || !isVec2(b.pos)) continue;
      if (nearSegmentEndpoint(p, a.pos, b.pos, px)) continue;
      const d = pointSegmentDistance(p, a.pos, b.pos) * px;
      if (d <= maxPx && (!best || d < best.distance)) best = { id, distance: d };
    }
    return best;
  }

  function handleGuideClick(ev) {
    const state = getState();
    if (!state || state.mode !== 'selectPoints' || state.showGuides === false) return;
    const a = actions();
    // 取 = 快速画：顶点追加到当前链，边整条落成草稿线段（再点一次移除）。
    const point = nearestGuideVertexAt(ev, state);
    if (point && typeof a.addGuideVertexToDraft === 'function') {
      a.addGuideVertexToDraft(point.id);
      lastPickAction = { kind: 'vertex', at: Date.now() };
      return;
    }
    const edge = nearestGuideEdgeAt(ev, state);
    if (edge && typeof a.addGuideEdgeToDraft === 'function') {
      a.addGuideEdgeToDraft(edge.id);
      lastPickAction = { kind: 'edge', at: Date.now() };
    }
  }

  function endPointMarquee(ev) {
    if (!pointMarquee) return;
    const startWorld = pointMarquee.startWorld;
    const endWorld = planePointAt(ev);
    const pointerId = pointMarquee.pointerId;
    const moved = pointMarquee.moved === true;
    const eraseFlag = pointMarquee.erase === true;
    removeMarqueeEl();
    pointMarquee = null;
    try {
      if (canvas && typeof canvas.releasePointerCapture === 'function' && canvas.hasPointerCapture?.(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch { /* ignore */ }
    if (typeof eraseFlag !== 'undefined' && eraseFlag) {
      if (!moved || !startWorld || !endWorld) return;
      const a = actions();
      if (typeof a.eraseDraftInBox === 'function') a.eraseDraftInBox({ a: startWorld, b: endWorld });
      return;
    }
    const state = getState();
    if (!state || state.mode !== 'selectPoints' || state.showGuides === false) return;
    if (!moved) {
      handleGuideClick(ev);
      return;
    }
    if (!startWorld || !endWorld) return;
    const minX = Math.min(startWorld[0], endWorld[0]);
    const maxX = Math.max(startWorld[0], endWorld[0]);
    const minY = Math.min(startWorld[1], endWorld[1]);
    const maxY = Math.max(startWorld[1], endWorld[1]);
    if (maxX - minX < 1e-9 || maxY - minY < 1e-9) return;
    const ids = [];
    for (const [id, vertex] of Object.entries(state.vertices || {})) {
      if (!vertex || vertex.guide !== true || !isVec2(vertex.pos)) continue;
      const [x, y] = vertex.pos;
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) ids.push(id);
    }
    const a = actions();
    if (ids.length > 0 && typeof a.addGuideVerticesToDraft === 'function') {
      a.addGuideVerticesToDraft(ids);
    } else if (ids.length > 0 && typeof a.toggleGuideVertexSelection === 'function') {
      a.toggleGuideVertexSelection(ids);
    }
  }

  // ===== 编辑模式：草稿点 / 轮廓点 / 已生成零件顶点 =====

  function editCandidates(state) {
    const list = [];
    if (!state) return list;
    const mode = state.mode;
    if (mode !== 'select' && mode !== 'draw' && mode !== 'edit') return list;
    const selectedId = state.selectedPartId;
    const selected = selectedId && state.parts ? state.parts[selectedId] : null;
    // 常态编辑：选中零件时编辑该零件顶点；否则编辑草稿点（取 不参与）。
    const includePart = mode === 'edit' && !!(selected && selected.visible !== false);
    if (includePart) {
      const seen = new Set();
      for (const edgeId of Array.isArray(selected.edgeIds) ? selected.edgeIds : []) {
        const seg = state.lineSegs && state.lineSegs[edgeId];
        if (!seg) continue;
        for (const vertexId of [seg.a, seg.b]) {
          if (!vertexId || seen.has(vertexId)) continue;
          const vertex = state.vertices && state.vertices[vertexId];
          if (!vertex || !isVec2(vertex.pos)) continue;
          seen.add(vertexId);
          list.push({
            kind: 'vertex',
            vertexId,
            partId: selectedId,
            pos: [vertex.pos[0], vertex.pos[1]],
          });
        }
      }
    }
    if (includePart) return list;
    const points = Array.isArray(state.drawPoints) ? state.drawPoints : [];
    for (let index = 0; index < points.length; index++) {
      if (isVec2(points[index])) list.push({ kind: 'draw', index, pos: points[index] });
    }
    const contours = Array.isArray(state.drawContours) ? state.drawContours : [];
    for (let contourIndex = 0; contourIndex < contours.length; contourIndex++) {
      const ring = contours[contourIndex];
      if (!Array.isArray(ring)) continue;
      for (let pointIndex = 0; pointIndex < ring.length; pointIndex++) {
        if (isVec2(ring[pointIndex])) list.push({ kind: 'contour', contourIndex, pointIndex, pos: ring[pointIndex] });
      }
    }
    const opens = Array.isArray(state.draftOpenChains) ? state.draftOpenChains : [];
    for (let chainIndex = 0; chainIndex < opens.length; chainIndex++) {
      const points = opens[chainIndex];
      if (!Array.isArray(points)) continue;
      for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
        if (isVec2(points[pointIndex])) list.push({ kind: 'open', chainIndex, pointIndex, pos: points[pointIndex] });
      }
    }
    return list;
  }

  function editPointKey(point) {
    if (!point) return '';
    return [point.kind, point.index, point.contourIndex, point.pointIndex, point.vertexId].join('|');
  }

  function findEditPoint(ev, state) {
    const raw = planePointAt(ev);
    if (!raw) return null;
    const ppw = pixelsPerWorld();
    const maxWorld = ppw > 0 ? 12 / ppw : 12;
    let best = null;
    let bestDist = maxWorld;
    for (const candidate of editCandidates(state)) {
      const dist = worldDist(raw, candidate.pos);
      if (dist <= bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    return best;
  }

  function updateEditHover(ev) {
    const state = getState();
    const hit = nearestPartEditHit(ev, state);
    const point = hit && hit.kind === 'point' ? hit.descriptor : null;
    const key = editPointKey(point);
    const a = actions();
    if (key !== lastEditHoverKey) {
      lastEditHoverKey = key;
      if (typeof a.setEditHover === 'function') a.setEditHover(point ? { ...point, pos: undefined } : null);
    }
    const preview = hit && hit.kind === 'edge' ? hit.edgeHit.point : null;
    if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(preview);
    if (typeof a.setEditEdgeHover === 'function') {
      a.setEditEdgeHover(hit && hit.kind === 'edge' ? { a: hit.edgeHit.a, b: hit.edgeHit.b } : null);
    }
  }

  /** 零件编辑：顶点/边按“更近者优先”统一命中（hover 与按下共用）。 */
  function nearestPartEditHit(ev, state) {
    const point = findEditPoint(ev, state);
    const edgeHit = nearestPartEdgeHit(ev, state, state.editScopePartId || state.selectedPartId);
    if (!edgeHit) return point ? { kind: 'point', descriptor: point } : null;
    if (!point) return { kind: 'edge', edgeHit };
    const raw = planePointAt(ev);
    const ppw = pixelsPerWorld();
    const ppos = descriptorPosition(state, point);
    const pointDist = ppos && raw ? worldDist(raw, ppos) : Infinity;
    const edgeDist = raw ? worldDist(raw, edgeHit.point) : Infinity;
    if (ppw > 0 && edgeDist + 1.5 / ppw < pointDist) return { kind: 'edge', edgeHit };
    return { kind: 'point', descriptor: point };
  }

  /** 静息/画的草稿 hover：点高亮 + 线上插入投影点（与拖动命中一致）。 */
  function hasPartSelection(state) {
    return !!state && ((Array.isArray(state.selectedPartIds) && state.selectedPartIds.length > 0) ||
      (typeof state.selectedPartId === 'string' && state.selectedPartId));
  }

  function updateDraftEditHover(ev, options = {}) {
    const state = getState();
    const a = actions();
    const allowInsert = options.allowInsert !== false;
    if (hasPartSelection(state)) {
      if (typeof a.setEditHover === 'function') a.setEditHover(null);
      if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
      if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
      return;
    }
    const hit = nearestDraftEditHit(ev, state);
    const point = hit && hit.kind === 'point' ? hit.target : null;
    const key = editPointKey(point);
    if (key !== lastEditHoverKey) {
      lastEditHoverKey = key;
      if (typeof a.setEditHover === 'function') a.setEditHover(point ? { ...point, pos: undefined } : null);
    }
    const preview = allowInsert && hit && hit.kind === 'segment' ? hit.point : null;
    if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(preview);
    if (typeof a.setEditEdgeHover === 'function') {
      a.setEditEdgeHover(hit && hit.kind === 'segment' ? { a: hit.a, b: hit.b } : null);
    }
  }

  /** 取模式：草稿点/线的低层移动 hover（与参考拾取叠加）。 */
  function updatePickDraftHover(ev) {
    const state = getState();
    const a = actions();
    if (hasPartSelection(state)) {
      if (typeof a.setEditHover === 'function') a.setEditHover(null);
      if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
      if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
      return;
    }
    const hit = nearestDraftEditHit(ev, state);
    const point = hit && hit.kind === 'point' ? hit.target : null;
    if (typeof a.setEditHover === 'function') {
      a.setEditHover(point ? { ...point, pos: undefined } : null);
    }
    const preview = hit && hit.kind === 'segment' ? hit.point : null;
    if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(preview);
    if (typeof a.setEditEdgeHover === 'function') {
      a.setEditEdgeHover(hit && hit.kind === 'segment' ? { a: hit.a, b: hit.b } : null);
    }
    // 没有命中草稿时，hover 参考几何（描图的目标）；草稿优先，避免参考高亮盖住蓝环/蓝边。
    if (!hit && state.showGuides !== false) {
      const guidePoint = nearestGuideVertexAt(ev, state);
      if (guidePoint) {
        pushHover({ partId: null, edgeId: null, vertexId: guidePoint.id });
        return;
      }
      const guideEdge = nearestGuideEdgeAt(ev, state);
      if (guideEdge) {
        pushHover({ partId: null, edgeId: guideEdge.id, vertexId: null });
        return;
      }
    }
    pushHover(null);
  }

  /**
   * 编辑拖动吸附候选：参考层（SVG 点/线）+ 其它可见零件的顶点/边。
   * 排除正在编辑的零件本身（避免吸到自己的点/线造成退化形状）。
   */
  function editSnapCandidates(state, excludePartId, includeGuides = true) {
    const parts = state.parts || {};
    const segs = state.lineSegs || {};
    const verts = state.vertices || {};
    const isolate = new Set();
    for (const id of Array.isArray(state.isolatePartIds) ? state.isolatePartIds : []) isolate.add(id);
    if (state.isolatePartId) isolate.add(state.isolatePartId);
    const vertices = [];
    const edges = [];
    const seenVertex = new Set();
    const pushVertex = (id, pos) => {
      if (!id || seenVertex.has(id) || !isVec2(pos)) return;
      seenVertex.add(id);
      vertices.push({ id, pos: [pos[0], pos[1]] });
    };
    if (includeGuides) {
      for (const [id, vertex] of Object.entries(verts)) {
        if (vertex && vertex.guide === true && isVec2(vertex.pos)) pushVertex(id, vertex.pos);
      }
      for (const [id, seg] of Object.entries(segs)) {
        if (!seg || seg.guide !== true) continue;
        const a = verts[seg.a];
        const b = verts[seg.b];
        if (a && b && isVec2(a.pos) && isVec2(b.pos)) edges.push({ id, a: a.pos, b: b.pos });
      }
    }
    for (const [partId, part] of Object.entries(parts)) {
      if (partId === excludePartId) continue;
      if (!part || !isPartVisibleInTree(parts, partId)) continue;
      if (isolate.size > 0 && !isolate.has(partId)) continue;
      for (const edgeId of Array.isArray(part.edgeIds) ? part.edgeIds : []) {
        const seg = segs[edgeId];
        const va = seg && verts[seg.a];
        const vb = seg && verts[seg.b];
        if (!va || !vb || !isVec2(va.pos) || !isVec2(vb.pos)) continue;
        pushVertex(seg.a, va.pos);
        pushVertex(seg.b, vb.pos);
        edges.push({ id: edgeId, a: va.pos, b: vb.pos });
      }
    }
    return { vertices, edges };
  }

  /** 编辑拖动的最近吸附：顶点（10px）优先，其次边线投影（10px）。 */
  function nearestEditSnap(raw, state, excludePartId, includeGuides = true) {
    const ppw = pixelsPerWorld();
    if (!raw || !(ppw > 0)) return null;
    const candidates = editSnapCandidates(state, excludePartId, includeGuides);
    let bestVertex = null;
    let bestVertexDist = SNAP_PX / ppw;
    for (const vertex of candidates.vertices) {
      const d = worldDist(raw, vertex.pos);
      if (d <= bestVertexDist) {
        bestVertexDist = d;
        bestVertex = vertex;
      }
    }
    if (bestVertex) return { point: [bestVertex.pos[0], bestVertex.pos[1]], vertexId: bestVertex.id };
    let bestEdgePoint = null;
    let bestEdgeDist = EDIT_SNAP_EDGE_PX / ppw;
    for (const edge of candidates.edges) {
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const len2 = dx * dx + dy * dy;
      if (len2 <= 1e-12) continue;
      const t = Math.min(1, Math.max(0, ((raw[0] - edge.a[0]) * dx + (raw[1] - edge.a[1]) * dy) / len2));
      const point = [edge.a[0] + dx * t, edge.a[1] + dy * t];
      const d = worldDist(raw, point);
      if (d <= bestEdgeDist) {
        bestEdgeDist = d;
        bestEdgePoint = point;
      }
    }
    return bestEdgePoint ? { point: bestEdgePoint, vertexId: null } : null;
  }

  /** 编辑拖动目标：参考层/其它零件的点线吸附优先，否则自由拖动。 */
  function resolveEditTarget(ev, descriptor, state) {
    const raw = planePointAt(ev);
    if (!raw) return null;
    const excludePartId = descriptor && descriptor.kind === 'vertex' ? descriptor.partId : null;
    // 与 resolveDrawPointer 一致：「吸附」开关关闭或按住 Alt 时不做参考吸附。
    const snapEnabled = ev && ev.altKey
      ? false
      : (typeof getDrawSnap === 'function' ? getDrawSnap() !== false : true);
    if (!snapEnabled) return raw;
    // 参考层可被「显示参考线」开关整层隐藏；隐藏时不参与吸附，零件之间始终互相吸附。
    const includeGuides = state.showGuides !== false;
    const snap = nearestEditSnap(raw, state, excludePartId, includeGuides);
    return snap && snap.point ? snap.point : raw;
  }

  function finishEditDrag() {
    if (!editDrag) return;
    const pointerId = editDrag.pointerId;
    const moved = editDrag.historyStarted;
    if (editDrag.partId && moved) {
      const a = actions();
      if (typeof a.validatePartEdit === 'function') a.validatePartEdit(editDrag.partId);
    }
    editDrag = null;
    if (moved) {
      const a = actions();
      if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
    }
    try {
      if (canvas && typeof canvas.releasePointerCapture === 'function' && canvas.hasPointerCapture?.(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch { /* ignore */ }
  }

  function descriptorPosition(state, descriptor) {
    if (!descriptor) return null;
    if (descriptor.kind === 'draw') return (state.drawPoints || [])[descriptor.index] || null;
    if (descriptor.kind === 'contour') {
      const ring = (state.drawContours || [])[descriptor.contourIndex];
      return ring ? ring[descriptor.pointIndex] : null;
    }
    if (descriptor.kind === 'open') {
      const chain = (state.draftOpenChains || [])[descriptor.chainIndex];
      return chain ? chain[descriptor.pointIndex] : null;
    }
    if (descriptor.kind === 'vertex') {
      const vertex = (state.vertices || {})[descriptor.vertexId];
      return vertex ? vertex.pos : null;
    }
    return null;
  }

  function updateEditDrag(ev) {
    if (!editDrag) return;
    const state = getState();
    const target = resolveEditTarget(ev, editDrag.descriptor, state);
    if (!target) return;
    if (editDrag.lastTarget && worldDist(editDrag.lastTarget, target) <= 1e-9) return;
    editDrag.lastTarget = target;
    const group = Array.isArray(editDrag.group) && editDrag.group.length > 0
      ? editDrag.group
      : [{ descriptor: editDrag.descriptor, origin: descriptorPosition(state, editDrag.descriptor) }];
    const primary = group.find((item) => editPointKey(item.descriptor) === editPointKey(editDrag.descriptor)) || group[0];
    if (!primary || !primary.origin) return;
    const delta = [target[0] - primary.origin[0], target[1] - primary.origin[1]];
    const a = actions();
    if (typeof a.moveEditPoint !== 'function') return;
    group.forEach((item, index) => {
      if (!item.origin) return;
      a.moveEditPoint([item.origin[0] + delta[0], item.origin[1] + delta[1]], {
        point: item.descriptor,
        history: !editDrag.historyStarted && index === 0,
        historyGroup: editDrag.groupId,
      });
    });
    editDrag.historyStarted = true;
  }

  function beginPendingEditPoint(ev, descriptor) {
    pendingEditPoint = {
      pointerId: ev.pointerId,
      descriptor,
      startX: ev.clientX,
      startY: ev.clientY,
    };
    try {
      if (canvas && typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
    } catch { /* ignore */ }
  }

  function startEditDrag(ev, descriptor) {
    clearDrawPreview();
    const state = getState();
    const a = actions();
    // 拖点只拖按下的这个点；线段拖动时临时选中的两个端点不再参与组拖。
    if (typeof a.setEditSelection === 'function') a.setEditSelection({ ...descriptor, pos: undefined });
    if (typeof a.setEditEdgeSelection === 'function') a.setEditEdgeSelection(null);
    if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
    if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
    const origin = descriptorPosition(state, descriptor);
    editDrag = {
      pointerId: ev.pointerId,
      descriptor,
      partId: descriptor.kind === 'vertex' ? descriptor.partId : null,
      group: [{ descriptor, origin }],
      historyStarted: false,
      lastTarget: null,
      groupId: 'edit-group-' + Date.now() + '-' + Math.random().toString(36).slice(2),
    };
    try {
      if (canvas && typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
    } catch { /* ignore */ }
  }

  // ===== DOM 事件处理器（保持小函数） =====

  function onPointerDown(ev) {
    const state = getState();
    if (state && state.mode !== 'selectPoints') lastPickClick = null;
    // 新手势开始：清掉上一手势的残留，保证“拖点/拖线/画点”互斥。
    editDrag = null;
    pendingEditPoint = null;
    segmentPress = null;
    pendingDrawPoint = null;
    // 3D 的指针交互（orbit/pan/pick/free gizmo/铰链）全部由 scene 负责；
    // interact2d 只处理 2D 图纸，否则会出现 3D 拖拽时冒出 2D 框选/编辑的问题。
    // 唯一例外：3D 的 assignHinge 仍要复用点击拾取（scene.pick 给 edge）。
    if (!state) return;
    if (state.view !== '2d') {
      if (state.mode === 'assignHinge' && ev.button === 0) {
        press = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, moved: false };
      }
      return;
    }
    const a = actions();
    if (ev.button === 2) {
      // 右键：先记录按下位置；松手时若没拖动且命中草稿点，则删点（平移仍交给 scene）。
      rightPress = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, moved: false };
      return;
    }
    if (ev.button !== 0) return; // 中键交给 scene 做平移
    if (state.mode === 'selectPoints') {
      const now = Date.now();
      // 第二次点击（同一位置、短间隔）不执行任何单次动作，留给 dblclick 取闭环。
      if (lastPickClick && now - lastPickClick.at <= PICK_DOUBLE_MS &&
        Math.hypot(ev.clientX - lastPickClick.x, ev.clientY - lastPickClick.y) <= PICK_DOUBLE_PX) {
        lastPickClick = null;
        return;
      }
      lastPickClick = { at: now, x: ev.clientX, y: ev.clientY };
      // 低层移动优先：已有草稿点/线直接拖（点=移动、线=整线平移，单击=插点）；
      // 只有没命中草稿时才做参考复制/框选。
      const editHit = nearestDraftEditHit(ev, state);
      if (editHit && editHit.kind === 'point') {
        ev.preventDefault();
        beginPendingEditPoint(ev, editHit.target);
        return;
      }
      if (editHit && editHit.kind === 'segment') {
        const origins = draftSegmentEndpoints(state, editHit.target);
        if (origins) {
          ev.preventDefault();
          segmentPress = {
            pointerId: ev.pointerId,
            mode: 'select',
            startWorld: planePointAt(ev),
            startX: ev.clientX,
            startY: ev.clientY,
            origins,
            clickTarget: editHit.target,
            clickPoint: editHit.point,
            moved: false,
            historyUsed: false,
            group: 'edit-seg-' + Date.now() + '-' + Math.random().toString(36).slice(2),
          };
          return;
        }
      }
      ev.preventDefault();
      const startWorld = planePointAt(ev);
      pointMarquee = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, startWorld, el: null, moved: false };
      try {
        if (canvas && typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
      } catch { /* ignore */ }
      updateMarqueeEl(ev);
      return;
    }
    if (state.mode === 'erase') {
      // 擦除模式：单击草稿点/线删除；空白拖动框选，松手擦除框内草稿。
      const pointHit = nearestDraftPointAt(ev, state);
      if (pointHit) {
        ev.preventDefault();
        a.removeDraftPoint(pointHit.target);
        if (typeof a.setEditHover === 'function') a.setEditHover(null);
        if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
        if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
        return;
      }
      const segmentHit = nearestDraftSegmentAt(ev, state);
      if (segmentHit) {
        ev.preventDefault();
        a.removeDraftSegment(segmentHit.target);
        if (typeof a.setEditHover === 'function') a.setEditHover(null);
        if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
        if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
        return;
      }
      ev.preventDefault();
      const startWorld = planePointAt(ev);
      pointMarquee = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, startWorld, el: null, moved: false, erase: true };
      try {
        if (canvas && typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
      } catch { /* ignore */ }
      updateMarqueeEl(ev);
      return;
    }
    if (state.mode === 'select') {
      // 静息：草稿点直接拖；草稿线拖动=整线平移、单击=插点。
      // 选中零件时草图完全隐藏，不再命中草稿。
      const editHit = hasPartSelection(state) ? null : nearestDraftEditHit(ev, state);
      if (editHit && editHit.kind === 'point') {
        ev.preventDefault();
        beginPendingEditPoint(ev, editHit.target);
        return;
      }
      if (editHit && editHit.kind === 'segment') {
        const origins = draftSegmentEndpoints(state, editHit.target);
        if (origins) {
          ev.preventDefault();
          segmentPress = {
            pointerId: ev.pointerId,
            mode: 'select',
            startWorld: planePointAt(ev),
            startX: ev.clientX,
            startY: ev.clientY,
            origins,
            clickTarget: editHit.target,
            clickPoint: editHit.point,
            moved: false,
            historyUsed: false,
            group: 'edit-seg-' + Date.now() + '-' + Math.random().toString(36).slice(2),
          };
          return;
        }
      }
      // 选中零件且未打开绘图：不允许按零件面拖动，整体移动只用手柄。
      press = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, moved: false };
      return;
    }
    if (state.mode === 'draw') {
      const editHit = nearestDraftEditHit(ev, state);
      if (editHit && editHit.kind === 'point') {
        ev.preventDefault();
        clearDrawPreview();
        pendingDrawPoint = {
          pointerId: ev.pointerId,
          descriptor: editHit.target,
          startX: ev.clientX,
          startY: ev.clientY,
        };
        try {
          if (canvas && typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
        } catch { /* ignore */ }
        return;
      }
      // 没有正在画的链时，按在线段上：拖动=整线平移，单击=插点。
      if (editHit && editHit.kind === 'segment') {
        const origins = draftSegmentEndpoints(state, editHit.target);
        if (origins) {
          ev.preventDefault();
          clearDrawPreview();
          segmentPress = {
            pointerId: ev.pointerId,
            mode: 'draw',
            startWorld: planePointAt(ev),
            startX: ev.clientX,
            startY: ev.clientY,
            origins,
            clickTarget: editHit.target,
            clickPoint: editHit.point,
            moved: false,
            historyUsed: false,
            group: 'edit-seg-' + Date.now() + '-' + Math.random().toString(36).slice(2),
          };
          return;
        }
      }
      press = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, moved: false };
      return;
    }
    if (state.mode === 'edit') {
      // 零件编辑：拖顶点；点边插点；空白取消选中（由上层回到草图）。
      // hover 与按下共用 nearestPartEditHit，避免“看着像点、实际拖线”。
      const hit = nearestPartEditHit(ev, state);
      if (hit && hit.kind === 'point') {
        ev.preventDefault();
        beginPendingEditPoint(ev, hit.descriptor);
        return;
      }
      if (hit && hit.kind === 'edge') {
        const edgeHit = hit.edgeHit;
        const seg = state.lineSegs && state.lineSegs[edgeHit.edgeId];
        const va = seg && state.vertices[seg.a];
        const vb = seg && state.vertices[seg.b];
        if (seg && va && vb && isVec2(va.pos) && isVec2(vb.pos)) {
          ev.preventDefault();
          segmentPress = {
            pointerId: ev.pointerId,
            mode: 'edit',
            partId: edgeHit.partId,
            edgeId: edgeHit.edgeId,
            startWorld: planePointAt(ev),
            startX: ev.clientX,
            startY: ev.clientY,
            origins: [
              { descriptor: { kind: 'vertex', vertexId: seg.a, partId: edgeHit.partId }, pos: [va.pos[0], va.pos[1]] },
              { descriptor: { kind: 'vertex', vertexId: seg.b, partId: edgeHit.partId }, pos: [vb.pos[0], vb.pos[1]] },
            ],
            clickPoint: edgeHit.point,
            moved: false,
            historyUsed: false,
            group: 'edit-seg-' + Date.now() + '-' + Math.random().toString(36).slice(2),
          };
          return;
        }
      }
      if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
      if (typeof a.selectPart === 'function') a.selectPart(null);
      lastEditHoverKey = null;
      return;
    }
    press = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, moved: false };
  }

  function onPointerMove(ev) {
    if (rightPress && ev.pointerId === rightPress.pointerId) {
      if (Math.hypot(ev.clientX - rightPress.startX, ev.clientY - rightPress.startY) > DRAG_PX) {
        rightPress.moved = true;
      }
      return;
    }
    if (pendingEditPoint && ev.pointerId === pendingEditPoint.pointerId) {
      if (!(ev.buttons & 1)) {
        pendingEditPoint = null;
        return;
      }
      if (Math.hypot(ev.clientX - pendingEditPoint.startX, ev.clientY - pendingEditPoint.startY) > DRAG_PX) {
        const info = pendingEditPoint;
        pendingEditPoint = null;
        startEditDrag(ev, info.descriptor);
        updateEditDrag(ev);
      }
      return;
    }
    if (segmentPress && ev.pointerId === segmentPress.pointerId) {
      if (!(ev.buttons & 1)) {
        segmentPress = null;
        return;
      }
      if (!segmentPress.moved &&
        Math.hypot(ev.clientX - segmentPress.startX, ev.clientY - segmentPress.startY) > DRAG_PX) {
        segmentPress.moved = true;
      }
      if (segmentPress.moved) beginSegmentMove(ev, segmentPress);
      return;
    }
    if (pendingDrawPoint && ev.pointerId === pendingDrawPoint.pointerId) {
      if (!(ev.buttons & 1)) {
        pendingDrawPoint = null;
        return;
      }
      if (Math.hypot(ev.clientX - pendingDrawPoint.startX, ev.clientY - pendingDrawPoint.startY) > DRAG_PX) {
        const info = pendingDrawPoint;
        pendingDrawPoint = null;
        startEditDrag(ev, info.descriptor);
      }
      return;
    }
    if (pointMarquee && ev.pointerId === pointMarquee.pointerId) {
      updateMarqueeEl(ev);
      return;
    }
    if (editDrag && ev.pointerId === editDrag.pointerId) {
      if (!(ev.buttons & 1)) {
        finishEditDrag();
        return;
      }
      updateEditDrag(ev);
      return;
    }
    if (getState().mode === 'edit') {
      updateEditHover(ev);
      return;
    }
    // 指针在画布外释放时收不到 pointerup：下次 move 发现左键已松开就清掉按下状态，
    // 避免后续一次无关 pointerup 被误判成点击。
    if (press && ev.pointerId === press.pointerId && !(ev.buttons & 1)) press = null;

    // 左键按住移动超过阈值 → 拖拽，不是点击。
    if (press && ev.pointerId === press.pointerId && (ev.buttons & 1)) {
      if (Math.hypot(ev.clientX - press.startX, ev.clientY - press.startY) > DRAG_PX) {
        press.moved = true;
      }
    }
    if (press && press.moved && (ev.buttons & 1)) {
      // 左键拖拽期间不更新悬停（2D 平移是 scene 的右/中键职责）。
      return;
    }

    const mode = getState().mode;
    if (mode === 'draw') {
      updateDrawPreview(ev);
      if (getState().view === '2d') updateDraftEditHover(ev);
    } else if (mode === 'calibrate') updateCalibrationHover(ev);
    else if (mode === 'measure') updateMeasureHover(ev);
    else if (mode === 'select') {
      updateHover(ev);
      if (getState().view === '2d' && !hasPartSelection(getState())) updateDraftEditHover(ev);
    } else if (mode === 'selectPoints') {
      if (getState().view === '2d') updatePickDraftHover(ev);
    } else if (mode === 'erase') {
      if (getState().view === '2d') updateDraftEditHover(ev, { allowInsert: false });
    } else if (mode === 'assignHinge' || mode === 'bindParent') updateHover(ev);
    // fold：2D 不处理。
  }

  function onPointerUp(ev) {
    if (pendingEditPoint && ev.pointerId === pendingEditPoint.pointerId) {
      const info = pendingEditPoint;
      pendingEditPoint = null;
      try {
        if (canvas && typeof canvas.releasePointerCapture === 'function' && canvas.hasPointerCapture?.(ev.pointerId)) {
          canvas.releasePointerCapture(ev.pointerId);
        }
      } catch { /* ignore */ }
      const moved = Math.hypot(ev.clientX - info.startX, ev.clientY - info.startY) > DRAG_PX;
      if (moved) {
        startEditDrag(ev, info.descriptor);
        updateEditDrag(ev);
        finishEditDrag();
      } else {
        const a = actions();
        if (typeof a.setEditSelection === 'function') {
          a.setEditSelection({ ...info.descriptor, pos: undefined });
        }
      }
      return;
    }
    if (segmentPress && ev.pointerId === segmentPress.pointerId) {
      const info = segmentPress;
      segmentPress = null;
      try {
        if (canvas && typeof canvas.releasePointerCapture === 'function' && canvas.hasPointerCapture?.(ev.pointerId)) {
          canvas.releasePointerCapture(ev.pointerId);
        }
      } catch { /* ignore */ }
      // 丢失 move 事件时用松手位置兜底：位移已超阈值就按拖动处理。
      if (!info.moved &&
        Math.hypot(ev.clientX - info.startX, ev.clientY - info.startY) > DRAG_PX) {
        beginSegmentMove(ev, info);
        info.moved = true;
      }
      if (info.moved) {
        const a = actions();
        if (info.mode === 'edit' && info.partId) {
          if (typeof a.validatePartEdit === 'function') a.validatePartEdit(info.partId);
        }
        if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
        if (typeof a.setEditEdgeSelection === 'function') a.setEditEdgeSelection(null);
        if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
        return;
      }
      const a = actions();
      if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
      if (typeof a.setEditEdgeSelection === 'function') a.setEditEdgeSelection(null);
      if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
      if (info.mode === 'select') {
        if (info.clickTarget && typeof a.insertDraftPoint === 'function') {
          a.insertDraftPoint(info.clickTarget, info.clickPoint);
          if (getState().mode === 'selectPoints') lastPickAction = { kind: 'insert', at: Date.now() };
        }
      } else if (info.mode === 'edit') {
        if (typeof a.insertPartVertexOnEdge === 'function') {
          a.insertPartVertexOnEdge(info.partId, info.edgeId, info.clickPoint);
        }
      } else if (info.mode === 'draw') {
        handleDrawClick(ev);
      }
      return;
    }
    if (pendingDrawPoint && ev.pointerId === pendingDrawPoint.pointerId) {
      const info = pendingDrawPoint;
      pendingDrawPoint = null;
      try {
        if (canvas && typeof canvas.releasePointerCapture === 'function' && canvas.hasPointerCapture?.(ev.pointerId)) {
          canvas.releasePointerCapture(ev.pointerId);
        }
      } catch { /* ignore */ }
      if (info) handleDrawClick(ev);
      return;
    }
    if (ev.button === 2) {
      const info = rightPress;
      rightPress = null;
      if (!info || info.pointerId !== ev.pointerId || info.moved) return;
      const state = getState();
      if (state.view !== '2d') return;
      if (state.mode === 'edit') {
        const hit = findEditPoint(ev, state);
        if (hit && hit.kind === 'vertex') {
          ev.preventDefault();
          const a = actions();
          if (typeof a.deletePartVertex === 'function') a.deletePartVertex(hit.partId, hit.vertexId);
        }
        return;
      }
      if (state.mode !== 'draw' && state.mode !== 'select' && state.mode !== 'selectPoints' && state.mode !== 'erase') return;
      const pointHit = nearestDraftPointAt(ev, state);
      const a = actions();
      if (pointHit) {
        ev.preventDefault();
        if (typeof a.removeDraftPoint === 'function') a.removeDraftPoint(pointHit.target);
        return;
      }
      const segmentHit = nearestDraftSegmentAt(ev, state);
      if (segmentHit && typeof a.removeDraftSegment === 'function') {
        ev.preventDefault();
        a.removeDraftSegment(segmentHit.target);
      }
      return;
    }
    if (ev.button !== 0) return;
    if (pointMarquee && ev.pointerId === pointMarquee.pointerId) {
      endPointMarquee(ev);
      return;
    }
    if (editDrag && ev.pointerId === editDrag.pointerId) {
      finishEditDrag();
      return;
    }
    const info = press;
    press = null;
    if (!info || info.pointerId !== ev.pointerId || info.moved) return;

    const now = Number.isFinite(ev.timeStamp) && ev.timeStamp > 0 ? ev.timeStamp : Date.now();
    // 双击的第二下：仅 select/draw 需要去重（select 已选过；draw 由 dblclick 完成轮廓）。
    // assignHinge / bindParent 必须允许快速第二次点击（例如再次点击同一铰链边取消指定）。
    const mode = getState().mode;
    const isSecondOfDouble = (mode === 'select' || mode === 'draw') && lastClick
      && now - lastClick.time <= DOUBLE_CLICK_MS
      && clientDist(ev, lastClick) <= DEDUPE_PX;
    if (isSecondOfDouble) {
      lastClick = null;
      return;
    }
    lastClick = { time: now, x: ev.clientX, y: ev.clientY };
    handleClick(ev);
  }

  /** 指针被系统取消 / 丢失捕获时收尾，避免 marquee 等交互状态残留 */
  function onPointerAbort() {
    if (pointMarquee) {
      removeMarqueeEl();
      pointMarquee = null;
    }
    press = null;
    editDrag = null;
    rightPress = null;
    pendingDrawPoint = null;
    pendingEditPoint = null;
    segmentPress = null;
  }

  function onDblClick(ev) {
    if (getState().mode === 'selectPoints') {
      const state = getState();
      if (!state || state.showGuides === false) return;
      if (nearestGuideVertexAt(ev, state)) return; // 双击点不处理
      const edge = nearestGuideEdgeAt(ev, state);
      if (edge) {
        ev.preventDefault();
        const a = actions();
        // 先确认这条边确实有闭环，避免把第一次单击的边 undo 掉却拿不到闭环。
        const cycle = typeof a.previewGuideCycle === 'function' ? a.previewGuideCycle(edge.id) : null;
        if (!cycle || cycle.ok === false) {
          a.setToast?.('该边不在任何闭环中');
          return;
        }
        // 回滚第一次单击留下的单边/插点，让闭环从干净状态开始。
        if (lastPickAction && Date.now() - lastPickAction.at <= 700 &&
          (lastPickAction.kind === 'edge' || lastPickAction.kind === 'insert')) {
          if (typeof a.undo === 'function') a.undo();
        }
        lastPickAction = null;
        if (typeof a.addGuideCycleToDraft === 'function') a.addGuideCycleToDraft(edge.id);
        else if (typeof a.selectGuideEdgeCycle === 'function') a.selectGuideEdgeCycle(edge.id);
      }
      return;
    }
    // 画：不再用双击自动完成轮廓；点回首点才闭合。
  }

  function onContextMenu(ev) {
    // 右键不弹浏览器菜单；右键拖拽平移由 scene 负责。
    ev.preventDefault();
  }

  /** 在输入框/可编辑区域里按键时不劫持 Enter/Escape */
  function isEditableTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    const tag = (target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return target.isContentEditable === true;
  }

  function onKeyDown(ev) {
    if (destroyed || isEditableTarget(ev.target)) return;
    const mode = getState().mode;
    if (mode === 'measure' && ev.key === 'Escape') {
      ev.preventDefault();
      const a = actions();
      if (typeof a.cancelMeasure === 'function') a.cancelMeasure();
      return;
    }
    if (mode === 'calibrate' && ev.key === 'Escape') {
      ev.preventDefault();
      const a = actions();
      if (typeof a.cancelCalibration === 'function') a.cancelCalibration();
      return;
    }
    if (mode === 'selectPoints' && ev.key === 'Escape') {
      ev.preventDefault();
      const current = getState();
      const a = actions();
      // 取里也可能有一条正在拼的链：Esc 先结束它（保留落点），再按一次退出。
      if (current.drawPoints && current.drawPoints.length > 0) {
        if (typeof a.endDrawChain === 'function') a.endDrawChain();
        resetDrawTracking();
        clearDrawPreview();
        return;
      }
      const hasLegacy =
        (current.selectedGuideVertexIds && current.selectedGuideVertexIds.length > 0) ||
        (current.selectedGuideEdgeIds && current.selectedGuideEdgeIds.length > 0) ||
        (current.excludedGuideEdgeIds && current.excludedGuideEdgeIds.length > 0) ||
        !!current.guideSelectionStatus;
      if (hasLegacy && typeof a.clearGuideSelection === 'function') {
        a.clearGuideSelection();
        return;
      }
      if (typeof a.setMode === 'function') a.setMode('select');
      return;
    }
    if (mode === 'edit' && ev.key === 'Escape') {
      ev.preventDefault();
      const a = actions();
      if (typeof a.clearEditSelection === 'function') a.clearEditSelection();
      if (typeof a.setMode === 'function') a.setMode('select');
      return;
    }
    if ((mode === 'assignHinge' || mode === 'bindParent') && ev.key === 'Escape') {
      ev.preventDefault();
      const a = actions();
      if (mode === 'bindParent' && typeof a.cancelBind === 'function') {
        a.cancelBind();
      } else if (typeof a.setMode === 'function') {
        a.setMode('select');
      }
      return;
    }
    if (mode !== 'draw') return;
    if (ev.isComposing) return; // 输入法组合中不劫持 Enter
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) commitDrawings();
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      const current = getState();
      const a = actions();
      if (current.drawPoints && current.drawPoints.length > 0) {
        // Esc = 结束当前链，保留已落点（不再删除）；下一次点击从别处开始新链。
        if (typeof a.endDrawChain === 'function') a.endDrawChain();
        else cancelDraw();
        resetDrawTracking();
        clearDrawPreview();
        return;
      }
      const hasGuide =
        (current.selectedGuideVertexIds && current.selectedGuideVertexIds.length > 0) ||
        (current.selectedGuideEdgeIds && current.selectedGuideEdgeIds.length > 0);
      if (hasGuide && typeof a.clearGuideSelection === 'function') {
        a.clearGuideSelection();
        return;
      }
      // 草稿和参考选取都空了：Esc 回到静息态（不再需要顶栏「选择」按钮）。
      if (typeof a.setMode === 'function') a.setMode('select');
    }
  }

  // ===== 挂监听 =====
  function onPointerLeave() {
    const a = actions();
    if (typeof a.setEditHover === 'function') a.setEditHover(null);
    if (typeof a.setEditInsertPreview === 'function') a.setEditInsertPreview(null);
    if (typeof a.setEditEdgeHover === 'function') a.setEditEdgeHover(null);
    pushHover(null);
    lastEditHoverKey = null;
  }

  if (canvas) {
    listen(canvas, 'pointerleave', onPointerLeave);
    listen(canvas, 'pointerdown', onPointerDown);
    listen(canvas, 'pointermove', onPointerMove);
    listen(canvas, 'pointerup', onPointerUp);
    listen(canvas, 'pointercancel', onPointerAbort);
    listen(canvas, 'lostpointercapture', onPointerAbort);
    listen(canvas, 'dblclick', onDblClick);
    listen(canvas, 'contextmenu', onContextMenu);
  }
  listen(win, 'keydown', onKeyDown);

  // ===== 清理 =====
  function destroy() {
    if (destroyed) return; // 幂等
    destroyed = true;
    for (const [target, type, handler, options] of bindings) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(type, handler, options);
      }
    }
    bindings.length = 0;
    removeMarqueeEl();
    pointMarquee = null;
    editDrag = null;
    press = null;
    lastClick = null;
    lastHoverKey = null;
    lastPreviewKey = null;
    resetDrawTracking();
  }

  return { destroy };
}
