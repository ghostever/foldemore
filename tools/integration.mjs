/**
 * 数据层集成测试（Node，无浏览器）：
 * 绘制（含孔洞）→ 生成零件 → 指定铰链 → 跨零件绑定/循环校验 →
 * 步进折叠（含厚度避让）→ 复位 → 序列化/重新加载 → SVG 导入求交。
 *
 * 用法：node tools/integration.mjs
 */
import fs from 'node:fs';
import { createStore } from '../src/client/store.js';
import { computeMatrices, isAvoidanceActive } from '../src/core/fold.js';
import { foldAngle } from '../src/core/model.js';

const failures = [];
function check(name, fn) {
  try {
    const result = fn();
    if (result === false) throw new Error('returned false');
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`  ✗ ${name}: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`);
  }
}

const store = new Map();
const localStorageStub = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorageStub, configurable: true });

function drawSquare(actions, x0, y0, x1, y1) {
  for (const p of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    actions.addDrawPoint(p);
  }
  actions.finishContour();
}

const storeApi = createStore();
const actions = storeApi.actions;

check('默认厚度为 1', () => {
  const t = storeApi.get().globalThickness;
  if (t !== 1) throw new Error(`默认厚度 ${t}`);
});

console.log('[1] 绘制 + 孔洞 + 生成零件');
drawSquare(actions, 0, 0, 20, 20);
drawSquare(actions, 6, 6, 14, 14);
actions.commitDrawParts();
let snap = storeApi.get();

check('生成 1 个带孔零件', () => {
  const parts = Object.values(snap.parts);
  if (parts.length !== 1) throw new Error(`零件数 ${parts.length}`);
  if (parts[0].rings.length !== 2) throw new Error(`环数 ${parts[0].rings.length}`);
  if (parts[0].edgeIds.length !== 8) throw new Error(`边数 ${parts[0].edgeIds.length}`);
});
const ringPartId = Object.values(snap.parts)[0].id;

console.log('[2] 第二个零件 + 铰链轴指定');
drawSquare(actions, 22, 0, 42, 20);
actions.commitDrawParts();
snap = storeApi.get();
check('生成 2 个零件', () => {
  if (Object.keys(snap.parts).length !== 2) throw new Error(`零件数 ${Object.keys(snap.parts).length}`);
});
const secondId = storeApi.get().partOrder[1];
const secondPart = storeApi.get().parts[secondId];
check('铰链轴必须属于自身轮廓', () => {
  const foreignEdge = snap.parts[ringPartId].edgeIds[0];
  const res = storeApi.actions.assignHinge(secondId, foreignEdge);
  if (res.ok) throw new Error('外部边不应被接受');
});
check('指定合法铰链轴', () => {
  const edgeId = secondPart.edgeIds.find((id) => {
    const seg = snap.lineSegs[id];
    const a = snap.vertices[seg.a].pos;
    const b = snap.vertices[seg.b].pos;
    return (a[0] === 22 && b[0] === 22) || (a[0] === 42 && b[0] === 42);
  });
  const res = storeApi.actions.assignHinge(secondId, edgeId);
  if (!res.ok) throw new Error(`失败 ${res.error}`);
  if (storeApi.get().parts[secondId].hingeEdgeId !== edgeId) throw new Error('铰链未写入');
});

check('再次点击已指定的铰链边可取消指定', () => {
  const edgeId = storeApi.get().parts[secondId].hingeEdgeId;
  if (!edgeId) throw new Error('前置失败：没有铰链');
  const res = storeApi.actions.assignHinge(secondId, edgeId);
  if (!res.ok || !res.cleared) throw new Error('再次点击没有取消铰链');
  if (storeApi.get().parts[secondId].hingeEdgeId !== null) throw new Error('hingeEdgeId 未清空');
  // 恢复铰链供后续测试使用
  const back = storeApi.actions.assignHinge(secondId, edgeId);
  if (!back.ok || storeApi.get().parts[secondId].hingeEdgeId !== edgeId) throw new Error('恢复铰链失败');
});

console.log('[3] 父子绑定 + 循环校验');
check('绑定 part1 为 part2 的父零件；绑定时子零件 foldStep 归零', () => {
  storeApi.actions.setFoldStep(secondId, 3); // 绑定前故意给子零件一个折叠刻度
  const res = storeApi.actions.bind(ringPartId, secondId);
  if (!res.ok) throw new Error(`失败 ${res.error}`);
  const s = storeApi.get();
  if (s.parts[secondId].parentId !== ringPartId) throw new Error('parentId 未写入');
  if (!s.parts[ringPartId].childrenIds.includes(secondId)) throw new Error('childrenIds 未写入');
  if (s.parts[secondId].foldStep !== 0) throw new Error(`绑定后子零件 foldStep 未归零: ${s.parts[secondId].foldStep}`);
});
check('解绑保留子零件 foldStep（不产生额外归零）', () => {
  storeApi.actions.setFoldStep(secondId, 2);
  const un = storeApi.actions.unbind(secondId);
  if (!un.ok) throw new Error('解绑失败');
  let s = storeApi.get();
  if (s.parts[secondId].parentId !== null) throw new Error('解绑后 parentId 未清空');
  if (s.parts[secondId].foldStep !== 2) throw new Error(`解绑后 foldStep 被改成 ${s.parts[secondId].foldStep}`);
  // 为了后续避让测试恢复父子关系（绑定会把 foldStep 归零）
  const re = storeApi.actions.bind(ringPartId, secondId);
  if (!re.ok) throw new Error('重新绑定失败');
  s = storeApi.get();
  if (s.parts[secondId].foldStep !== 0) throw new Error('重新绑定后 foldStep 未归零');
});
check('禁止循环绑定', () => {
  const res = storeApi.actions.bind(secondId, ringPartId);
  if (res.ok) throw new Error('循环绑定不应成功');
});
check('禁止绑定自身', () => {
  const res = storeApi.actions.bind(ringPartId, ringPartId);
  if (res.ok) throw new Error('自绑定不应成功');
});

console.log('[3b] 图纸模式 2D 变换');
check('平移父零件时子零件随动（2D 烘焙）', () => {
  const before = storeApi.get();
  const p1 = before.parts[ringPartId];
  const p2 = before.parts[secondId];
  const p1Point = p1.rings[0][0].slice();
  const p2Point = p2.rings[0][0].slice();
  const res = storeApi.actions.transformPart2D(ringPartId, { type: 'translate', dx: 10, dy: 5 });
  if (!res.ok) throw new Error(`平移失败 ${res.error}`);
  const after = storeApi.get();
  const moved1 = after.parts[ringPartId].rings[0][0];
  const moved2 = after.parts[secondId].rings[0][0];
  if (Math.abs(moved1[0] - (p1Point[0] + 10)) > 1e-6 || Math.abs(moved1[1] - (p1Point[1] + 5)) > 1e-6) {
    throw new Error(`父零件未平移 ${moved1}`);
  }
  if (Math.abs(moved2[0] - (p2Point[0] + 10)) > 1e-6 || Math.abs(moved2[1] - (p2Point[1] + 5)) > 1e-6) {
    throw new Error(`子零件未随动 ${moved2}`);
  }
  if (!after.parts[secondId].hingeEdgeId) throw new Error('子零件铰链丢失');
  const hinge = after.lineSegs[after.parts[secondId].hingeEdgeId];
  if (!hinge || !after.vertices[hinge.a] || !after.vertices[hinge.b]) throw new Error('铰链引用失效');
});
check('绕质心旋转 90° 保持质心并重映射铰链', () => {
  const before = storeApi.get();
  const part = before.parts[secondId];
  const centroid = part.rings[0].reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
  const center = [centroid[0] / part.rings[0].length, centroid[1] / part.rings[0].length];
  const hingeBefore = part.hingeEdgeId;
  const res = storeApi.actions.transformPart2D(secondId, {
    type: 'rotate',
    center,
    angle: Math.PI / 2,
  });
  if (!res.ok) throw new Error(`旋转失败 ${res.error}`);
  const after = storeApi.get();
  const moved = after.parts[secondId];
  const c2 = moved.rings[0].reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
  const center2 = [c2[0] / moved.rings[0].length, c2[1] / moved.rings[0].length];
  if (Math.hypot(center2[0] - center[0], center2[1] - center[1]) > 1e-6) {
    throw new Error(`旋转后质心偏移 ${center} -> ${center2}`);
  }
  if (!moved.hingeEdgeId || moved.hingeEdgeId === hingeBefore) {
    // 允许新 id（旧边被清理），但必须仍属于自身轮廓
  }
  if (!moved.edgeIds.includes(moved.hingeEdgeId)) throw new Error('旋转后铰链不在自身轮廓');
  const hinge = after.lineSegs[moved.hingeEdgeId];
  if (!hinge || !after.vertices[hinge.a] || !after.vertices[hinge.b]) throw new Error('旋转后铰链引用失效');
});

console.log('[4] 步进折叠 + 厚度避让');
const S = storeApi.get().globalStep;
check('步进分度默认 360，±180° = ±180 步', () => {
  if (S !== 360) throw new Error(`globalStep ${S}`);
  const limit = S / 2;
  storeApi.actions.setFoldStep(secondId, 999);
  if (storeApi.get().parts[secondId].foldStep !== limit) throw new Error('上界钳位失败');
  storeApi.actions.setFoldStep(secondId, -999);
  if (storeApi.get().parts[secondId].foldStep !== -limit) throw new Error('下界钳位失败');
});
check('应用层厚度下限 0.1；core 零厚度仍不避让', () => {
  storeApi.actions.setThickness(0); // 应用层不允许 0，应钳到 0.1
  if (storeApi.get().globalThickness !== 0.1) throw new Error(`厚度未钳到 0.1：${storeApi.get().globalThickness}`);
  storeApi.actions.setFoldStep(secondId, -S / 2);
  const zeroState = { ...storeApi.get(), globalThickness: 0 };
  const result = computeMatrices(zeroState, 0);
  if (result.avoided[secondId]) throw new Error('零厚度不应避让');
});
check('厚度>0 时 ±90° 不外移、±91° 外移', () => {
  storeApi.actions.setThickness(1);
  storeApi.actions.setFoldStep(secondId, S / 4);
  let result = computeMatrices(storeApi.get(), 1);
  if (result.avoided[secondId]) throw new Error('+90° 不应外移');
  storeApi.actions.setFoldStep(secondId, S / 4 + 1);
  result = computeMatrices(storeApi.get(), 1);
  if (!result.avoided[secondId]) throw new Error('+91° 应外移');
  storeApi.actions.setFoldStep(secondId, -S / 4);
  result = computeMatrices(storeApi.get(), 1);
  if (result.avoided[secondId]) throw new Error('-90° 不应外移');
  storeApi.actions.setFoldStep(secondId, -S / 4 - 1);
  result = computeMatrices(storeApi.get(), 1);
  if (!result.avoided[secondId]) throw new Error('-91° 应外移');
});
check('回转撤销避让（回到 0）', () => {
  storeApi.actions.setFoldStep(secondId, 0);
  const result = computeMatrices(storeApi.get(), 1);
  if (result.avoided[secondId]) throw new Error('0 刻度不应避让');
  if (storeApi.get().parts[secondId].foldStep !== 0) throw new Error('刻度未回到 0');
});
check('角度换算 foldStep×360/S（默认 1°/步）', () => {
  storeApi.actions.setFoldStep(secondId, 1);
  const angle = (foldAngle(1, S) * 180) / Math.PI;
  const expected = 360 / S;
  if (Math.abs(angle - expected) > 1e-9) throw new Error(`角度 ${angle}，期望 ${expected}`);
});

console.log('[4b] UI 与 core 共用的避让判定');
check('isAvoidanceActive 与“严格超过 ±90°”一致', () => {
  const s = storeApi.get();
  const limit = s.globalStep / 2;
  storeApi.actions.setFoldStep(secondId, 1);
  let cur = storeApi.get();
  if (isAvoidanceActive(cur.parts, cur.parts[secondId], cur.globalThickness, cur.globalStep)) {
    throw new Error('1° 不应外移');
  }
  storeApi.actions.setFoldStep(secondId, S / 4 + 1);
  cur = storeApi.get();
  if (!isAvoidanceActive(cur.parts, cur.parts[secondId], cur.globalThickness, cur.globalStep)) {
    throw new Error('+91° 应外移');
  }
  storeApi.actions.setFoldStep(secondId, -limit);
  storeApi.actions.setThickness(0); // 应用层会钳到 0.1
  cur = storeApi.get();
  if (cur.globalThickness !== 0.1) throw new Error(`厚度下限未生效：${cur.globalThickness}`);
  const zeroState = { ...cur, globalThickness: 0 };
  if (isAvoidanceActive(zeroState.parts, zeroState.parts[secondId], 0, zeroState.globalStep)) {
    throw new Error('core 零厚度不应避让');
  }
  storeApi.actions.setThickness(1);
  storeApi.actions.setFoldStep(secondId, 0);
});

console.log('[5] 全局参数 + 复位');
check('setGlobalStep 范围 360–3600，且按比例缩放 foldStep 保持折叠角', () => {
  storeApi.actions.setFoldStep(secondId, -90);
  storeApi.actions.setGlobalStep(720);
  let s = storeApi.get();
  if (s.globalStep !== 720) throw new Error(`720 未保留：${s.globalStep}`);
  if (s.parts[secondId].foldStep !== -180) throw new Error(`角度换算错误：${s.parts[secondId].foldStep}`);
  storeApi.actions.setGlobalStep(3600);
  s = storeApi.get();
  if (s.globalStep !== 3600) throw new Error(`3600 未保留：${s.globalStep}`);
  if (s.parts[secondId].foldStep !== -900) throw new Error(`3600 角度换算错误：${s.parts[secondId].foldStep}`);
  storeApi.actions.setGlobalStep(9999);
  if (storeApi.get().globalStep !== 3600) throw new Error('上限未钳位到 3600');
  storeApi.actions.setGlobalStep(10);
  s = storeApi.get();
  if (s.globalStep !== 360) throw new Error(`下限未钳位到 360：${s.globalStep}`);
  if (s.parts[secondId].foldStep !== -90) throw new Error(`回退 360 后角度错误：${s.parts[secondId].foldStep}`);
});
check('setFoldStepIncrement 1–90° 钳位', () => {
  storeApi.actions.setFoldStepIncrement(45);
  if (storeApi.get().foldStepIncrement !== 45) throw new Error('45 未设置');
  storeApi.actions.setFoldStepIncrement(0);
  if (storeApi.get().foldStepIncrement !== 1) throw new Error('下限未钳到 1');
  storeApi.actions.setFoldStepIncrement(999);
  if (storeApi.get().foldStepIncrement !== 90) throw new Error('上限未钳到 90');
  storeApi.actions.setFoldStepIncrement(45);
});
check('复位把所有 foldStep 归零且保留拓扑', () => {
  const before = storeApi.get();
  storeApi.actions.reset();
  const after = storeApi.get();
  for (const id of after.partOrder) {
    if (after.parts[id].foldStep !== 0) throw new Error(`${id} 未复位`);
    if (after.parts[id].rings.length !== before.parts[id].rings.length) throw new Error('拓扑被改');
  }
  if (after.parts[secondId].parentId !== ringPartId) throw new Error('层级被改');
});

console.log('[6] localStorage 持久化往返');
storeApi.actions.saveNow();
check('重新加载恢复零件/层级/铰链/参数', () => {
  const reloaded = createStore();
  const s = reloaded.get();
  if (Object.keys(s.parts).length !== 2) throw new Error(`零件数 ${Object.keys(s.parts).length}`);
  if (s.parts[secondId].parentId !== ringPartId) throw new Error('层级未恢复');
  if (!s.parts[secondId].hingeEdgeId) throw new Error('铰链未恢复');
  if (s.globalThickness !== 1) throw new Error('厚度未恢复');
  if (s.globalStep !== 360) throw new Error('步进未恢复');
  if (s.foldStepIncrement !== 45) throw new Error('刻度步长未恢复');
});
check('序列化保留草图、不包含 UI 瞬态字段', () => {
  const raw = JSON.parse(store.get('paper-fold-designer:v1'));
  if ('status' in raw || 'hoverPartId' in raw) throw new Error('UI 瞬态字段被持久化');
  for (const key of ['drawPoints', 'drawContours', 'draftOpenChains']) {
    if (!Array.isArray(raw[key])) throw new Error(`草图字段 ${key} 未持久化`);
  }
});

console.log('[7] SVG 导入 + 交点切断');
check('SVG 两条交叉线生成 5 顶点 / 4 线段', () => {
  const fresh = createStore();
  const before = { v: Object.keys(fresh.get().vertices).length, s: Object.keys(fresh.get().lineSegs).length };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="10" y2="10"/><path d="M0 10 L10 0"/></svg>`;
  const res = fresh.actions.importSvgText(svg);
  if (!res.ok) throw new Error(`导入失败 ${res.error}`);
  const s = fresh.get();
  const dv = Object.keys(s.vertices).length - before.v;
  const ds = Object.keys(s.lineSegs).length - before.s;
  if (dv !== 5) throw new Error(`顶点数 ${dv}`);
  if (ds !== 4) throw new Error(`线段数 ${ds}`);
});
check('SVG 无可用图形时报错而非崩溃', () => {
  const fresh = createStore();
  const res = fresh.actions.importSvgText('<svg><text x="1" y="1">hello</text></svg>');
  if (res.ok) throw new Error('无图形不应成功');
});
check('SVG rect/circle/曲线（ptest.svg）转成参考线', () => {
  const text = fs.readFileSync(new URL('../test/fixtures/ptest.svg', import.meta.url), 'utf8');
  const fresh = createStore();
  const res = fresh.actions.importSvgText(text);
  if (!res.ok) throw new Error(`导入失败 ${res.error}`);
  const segs = Object.keys(fresh.get().lineSegs).length;
  const verts = Object.keys(fresh.get().vertices).length;
  if (segs < 80) throw new Error(`参考线段数过少：${segs}`);
  if (verts < 60) throw new Error(`顶点过少：${verts}`);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of Object.values(fresh.get().vertices)) {
    minX = Math.min(minX, v.pos[0]); maxX = Math.max(maxX, v.pos[0]);
    minY = Math.min(minY, v.pos[1]); maxY = Math.max(maxY, v.pos[1]);
  }
  if (!(minX < 220 && maxX > 920 && minY < -620 && maxY > -230)) {
    throw new Error(`包围盒异常：${[minX, minY, maxX, maxY].join(',')}`);
  }
});
check('SVG 曲线精度影响下次导入段数', () => {
  const fresh = createStore();
  fresh.actions.clearAll();
  fresh.actions.setSvgCurveSegments(16);
  const res = fresh.actions.importSvgText('<svg><circle cx="10" cy="10" r="10"/></svg>');
  if (!res.ok) throw new Error(`圆导入失败 ${res.error}`);
  if (Object.keys(fresh.get().lineSegs).length !== 16) {
    throw new Error(`圆段数 ${Object.keys(fresh.get().lineSegs).length}，期望 16`);
  }
});
check('参考线独立图层：描同坐标零件后仍保留且不被零件拥有', () => {
  const fresh = createStore();
  fresh.actions.clearAll();
  fresh.actions.importSvgText('<svg><rect x="0" y="0" width="10" height="10"/></svg>');
  const guidesBefore = Object.values(fresh.get().lineSegs).filter((seg) => seg.guide === true);
  if (guidesBefore.length !== 4) throw new Error(`guide 线段 ${guidesBefore.length}`);
  const guideIds = new Set(guidesBefore.map((seg) => seg.id));
  // 沿参考线描一个同坐标矩形并生成零件
  for (const p of [[0, 0], [10, 0], [10, 10], [0, 10]]) fresh.actions.addDrawPoint(p);
  fresh.actions.finishContour();
  fresh.actions.commitDrawParts();
  const s = fresh.get();
  const partId = s.partOrder[s.partOrder.length - 1];
  if (!partId) throw new Error('未生成零件');
  for (const id of s.parts[partId].edgeIds) {
    if (guideIds.has(id)) throw new Error('零件复用了参考线线段');
  }
  const guidesAfter = Object.values(s.lineSegs).filter((seg) => seg.guide === true);
  if (guidesAfter.length !== 4) throw new Error(`生成零件后参考线变为 ${guidesAfter.length}`);
  const partVerts = new Set();
  for (const id of s.parts[partId].edgeIds) {
    partVerts.add(s.lineSegs[id].a);
    partVerts.add(s.lineSegs[id].b);
  }
  for (const vid of partVerts) if (s.vertices[vid].guide === true) throw new Error('零件顶点被标记为参考线');
  fresh.actions.setPartVisible(partId, false);
  const guidesHidden = Object.values(fresh.get().lineSegs).filter((seg) => seg.guide === true);
  if (guidesHidden.length !== 4) throw new Error('隐藏零件后参考线丢失');
});

check('参考线可显示切换与清除，且不损伤零件', () => {
  const fresh = createStore();
  fresh.actions.clearAll();
  fresh.actions.importSvgText('<svg><rect x="0" y="0" width="10" height="10"/></svg>');
  const before = Object.keys(fresh.get().lineSegs).length;
  if (before !== 4) throw new Error(`rect 段数 ${before}`);
  if (fresh.get().showGuides !== true) throw new Error('参考线默认未显示');
  fresh.actions.toggleShowGuides();
  if (fresh.get().showGuides !== false) throw new Error('参考线开关失效');
  const cleared = fresh.actions.clearGuides();
  if (!cleared.ok || cleared.removedSegments !== 4) throw new Error('清除参考线失败');
  if (Object.keys(fresh.get().lineSegs).length !== 0) throw new Error('清除后仍有线段');
});

console.log('[8] 可配置面颜色');
check('默认 A/B/侧面颜色', () => {
  const s = storeApi.get();
  if (s.colors.a !== '#FFDD00' || s.colors.b !== '#7D9AC9' || s.colors.side !== '#00AA55') {
    throw new Error(`默认颜色异常: ${JSON.stringify(s.colors)}`);
  }
});
check('setFaceColor 规范化 hex 并拒绝非法面', () => {
  const res = storeApi.actions.setFaceColor('a', '#0f0');
  if (!res.ok) throw new Error('设置 A 面失败');
  if (storeApi.get().colors.a !== '#00FF00') throw new Error(`A 面颜色 ${storeApi.get().colors.a}`);
  const side = storeApi.actions.setFaceColor('side', '#abc');
  if (!side.ok || storeApi.get().colors.side !== '#AABBCC') throw new Error('侧面色规范化失败');
  const bad = storeApi.actions.setFaceColor('nope', '#123456');
  if (bad.ok) throw new Error('非法面不应成功');
});
check('颜色随状态持久化并恢复', () => {
  storeApi.actions.saveNow();
  const reloaded = createStore();
  const s = reloaded.get();
  if (s.colors.a !== '#00FF00' || s.colors.side !== '#AABBCC') {
    throw new Error(`颜色未恢复: ${JSON.stringify(s.colors)}`);
  }
});

console.log('[8b] 删除零件与父子关系 / 游离几何清理');
check('删除父零件时自动解除父子关系且无悬挂引用', () => {
  const before = storeApi.get();
  const parentId = before.parts[secondId].parentId;
  if (!parentId) throw new Error('测试前置失败：secondId 没有父零件');
  const res = storeApi.actions.deletePart(parentId);
  if (!res.ok) throw new Error(`删除失败 ${res.error}`);
  const s = storeApi.get();
  if (s.parts[parentId]) throw new Error('零件未被删除');
  if (s.partOrder.includes(parentId)) throw new Error('partOrder 仍包含已删除零件');
  if (s.parts[secondId].parentId !== null) throw new Error('子零件 parentId 未解除');
  for (const id of s.partOrder) {
    const p = s.parts[id];
    if (p.parentId === parentId) throw new Error(`${id} 仍悬挂引用已删除父零件`);
    if (Array.isArray(p.childrenIds) && p.childrenIds.includes(parentId)) {
      throw new Error(`${id} 的 childrenIds 仍包含已删除零件`);
    }
  }
  if (s.selectedPartId === parentId || s.isolatePartId === parentId) throw new Error('删除后选中/孤立状态未清理');
});
check('删除零件后自动清理游离顶点/线段', () => {
  const before = storeApi.get();
  const staleIds = Object.keys(before.parts).filter((id) => !storeApi.get().partOrder.includes(id));
  const vBefore = Object.keys(before.vertices).length;
  const sBefore = Object.keys(before.lineSegs).length;
  // 再画一个独立零件并删除它，验证其独有拓扑被清理
  for (const p of [[100, 0], [110, 0], [110, 10], [100, 10]]) storeApi.actions.addDrawPoint(p);
  storeApi.actions.finishContour();
  storeApi.actions.commitDrawParts();
  const withExtra = storeApi.get();
  const extraId = withExtra.partOrder[withExtra.partOrder.length - 1];
  const extra = withExtra.parts[extraId];
  storeApi.actions.deletePart(extraId);
  const after = storeApi.get();
  if (after.parts[extraId]) throw new Error('临时零件未删除');
  for (const edgeId of extra.edgeIds) {
    if (after.lineSegs[edgeId]) throw new Error(`独占线段 ${edgeId} 未清理`);
  }
  for (const vid of Object.keys(after.vertices)) {
    const referenced = Object.values(after.lineSegs).some((seg) => seg.a === vid || seg.b === vid);
    if (!referenced) throw new Error(`游离顶点 ${vid} 未清理`);
  }
  const vAfter = Object.keys(after.vertices).length;
  const sAfter = Object.keys(after.lineSegs).length;
  if (vAfter > vBefore || sAfter > sBefore) throw new Error('清理后几何数量反而增加');
  void staleIds;
});
check('删除不存在的零件安全返回失败', () => {
  const res = storeApi.actions.deletePart('pDoesNotExist');
  if (res.ok) throw new Error('删除不存在零件不应成功');
});

console.log('[9] V2 状态字段与动作');
check('V2 默认字段（showGrid/edgeColor/edgeWidth/edgeOccludedOpacity/visible）', () => {
  const s = storeApi.get();
  if (s.showGrid !== true) throw new Error('showGrid 默认应为 true');
  if (s.edgeColor !== '#1B254B') throw new Error(`edgeColor 默认异常: ${s.edgeColor}`);
  if (s.edgeWidth !== 2) throw new Error(`edgeWidth 默认异常: ${s.edgeWidth}`);
  if (s.edgeOccludedOpacity !== 0) throw new Error(`edgeOccludedOpacity 默认异常: ${s.edgeOccludedOpacity}`);
  for (const id of s.partOrder) {
    if (s.parts[id].visible !== true) throw new Error(`${id} visible 默认应为 true`);
  }
});
check('setShowGrid / togglePartVisible / 边线三个设置生效且可复位', () => {
  storeApi.actions.setShowGrid(false);
  if (storeApi.get().showGrid !== false) throw new Error('setShowGrid 失败');
  const target = storeApi.get().partOrder[0];
  storeApi.actions.togglePartVisible(target);
  if (storeApi.get().parts[target].visible !== false) throw new Error('togglePartVisible 失败');
  storeApi.actions.setEdgeColor('#0f0');
  if (storeApi.get().edgeColor !== '#00FF00') throw new Error('setEdgeColor 未规范化');
  storeApi.actions.setEdgeWidth(99);
  if (storeApi.get().edgeWidth !== 8) throw new Error(`edgeWidth 未 clamp: ${storeApi.get().edgeWidth}`);
  storeApi.actions.setEdgeOccludedOpacity(5);
  if (storeApi.get().edgeOccludedOpacity !== 1) throw new Error('edgeOccludedOpacity 未 clamp');
  storeApi.actions.setShowGrid(true);
  if (storeApi.get().showGrid !== true) throw new Error('恢复 showGrid 失败');
});
check('V2 字段持久化并与旧数据兼容', () => {
  const target = storeApi.get().partOrder[0];
  storeApi.actions.saveNow();
  const reloaded = createStore();
  const s = reloaded.get();
  if (s.parts[target].visible !== false) throw new Error('零件可见性未持久化');
  if (s.edgeColor !== '#00FF00' || s.edgeWidth !== 8 || s.edgeOccludedOpacity !== 1) {
    throw new Error(`边线设置未持久化: ${JSON.stringify({ c: s.edgeColor, w: s.edgeWidth, o: s.edgeOccludedOpacity })}`);
  }
  if (s.showGrid !== true) throw new Error('showGrid 未持久化');
});
check('clearAll 复位并保留默认状态字段（showNormals/showGrid/colors）', () => {
  storeApi.actions.clearAll();
  const s = storeApi.get();
  if (s.showNormals !== true) throw new Error('clearAll 后 showNormals 应恢复默认 true');
  if (s.showGrid !== true) throw new Error('clearAll 后 showGrid 应恢复默认 true');
  if (s.edgeColor !== '#1B254B' || s.edgeWidth !== 2 || s.edgeOccludedOpacity !== 0) {
    throw new Error('clearAll 后边线设置未复位');
  }
  if (s.colors.b !== '#7D9AC9') throw new Error(`clearAll 后颜色未复位: ${s.colors.b}`);
});

if (failures.length) {
  console.error(`\n集成测试失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('\n数据层集成测试通过');
