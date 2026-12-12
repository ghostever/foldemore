import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { buildDraftAutoLoops, uniqueRings, partLabelAnchors, ringAnchor } from '../../src/client/auto-loops.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const store = () => createStore({ initialState: createState() });

function importSvg(text) {
  const st = store();
  assert.equal(st.actions.importSvgText(text, 'test.svg').ok, true);
  return st;
}

function marqueeAll(st) {
  const ids = Object.keys(st.get().vertices).filter((id) => st.get().vertices[id].guide);
  st.actions.addGuideVerticesToDraft(ids);
  return st;
}

const rect = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

test('框选自动推断：大套小 → 预览 2 个闭环，生成 1 个带洞零件', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 100, 100) + rect(30, 30, 40, 40))));
  assert.equal(st.get().inferredRings.length, 2, '框选后自动推断出内外两个环');
  assert.equal(st.get().pendingRings.length, 2);
  assert.equal(st.get().pendingPartGroups.length, 1, '大套小按零件口径为 1 份');
  assert.ok(st.get().inferredEdgeIds.length >= 8);
  assert.equal(Object.keys(st.get().parts).length, 0, '预览阶段不落零件');
  assert.equal(st.actions.commitDrawParts().ok, true);
  const parts = Object.values(st.get().parts);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].rings.length, 2, '内环成洞');
  assert.equal(st.get().inferredRings.length, 0, '生成后清空预览');
});

test('框选自动推断：两个独立方框 → 预览 2 环、生成 2 个零件', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 40, 40) + rect(100, 0, 40, 40))));
  assert.equal(st.get().inferredRings.length, 2);
  assert.equal(st.get().pendingPartGroups.length, 2);
  assert.equal(st.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(st.get().parts).length, 2);
});

test('框选自动推断：共享边的相邻环也能全部找出并生成', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 40, 40) + rect(40, 0, 40, 40))));
  assert.equal(st.get().inferredRings.length, 2, '共享边两侧各一个环');
  assert.equal(st.get().pendingPartGroups.length, 2);
  assert.equal(st.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(st.get().parts).length, 2);
  assert.equal(st.get().draftInfo.branchPoints.length, 0, '生成后不再有分叉提示');
});

test('框选自动推断：共享顶点的两个环也能全部找出', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 40, 40) + rect(40, 40, 40, 40))));
  assert.equal(st.get().inferredRings.length, 2);
  assert.equal(st.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(st.get().parts).length, 2);
});

test('擦除草图点后自动重推：被破坏的外环消失，只留内环', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 100, 100) + rect(30, 30, 40, 40))));
  assert.equal(st.get().inferredRings.length, 2);
  // 擦掉外环左下角（世界坐标 (0,0) 附近）的草稿点，外环断开
  st.actions.eraseDraftInBox({ a: [-5, -5], b: [5, 5] });
  assert.equal(st.get().inferredRings.length, 1, '外环被擦断后只剩内环');
  assert.equal(st.get().pendingPartGroups.length, 1);
  assert.equal(st.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(st.get().parts).length, 1);
  assert.equal(Object.values(st.get().parts)[0].rings.length, 1, '不再是带洞零件');
});

test('擦除后撤销：预览环恢复（自动推断跟随草稿状态）', () => {
  const st = marqueeAll(importSvg(svg(rect(0, 0, 100, 100) + rect(30, 30, 40, 40))));
  st.actions.eraseDraftInBox({ a: [-5, -5], b: [5, 5] });
  assert.equal(st.get().inferredRings.length, 1);
  st.actions.undo();
  assert.equal(st.get().inferredRings.length, 2, '撤销擦除后外环应恢复');
});

test('框选只含一条边时不会从完整参考图补环；双击才由用户主动补全', () => {
  const st = importSvg(svg(rect(0, 0, 100, 100)));
  const seg = Object.values(st.get().lineSegs).find((item) => item.guide);
  st.actions.addGuideVerticesToDraft([seg.a, seg.b]);
  assert.equal(st.get().inferredRings.length, 0, '框选候选只有这一条边，不能补全整环');
  st.actions.clearDrawings();
  st.actions.addGuideCycleToDraft(seg.id);
  assert.equal(st.get().inferredRings.length, 1, '双击是用户主动从完整参考图补一条边所在环');
});

test('自动推断候选只来自草稿：草稿外的参考边不参与', () => {
  const st = importSvg(svg(rect(0, 0, 100, 100)));
  const state = st.get();
  const segs = Object.values(state.lineSegs).filter((item) => item.guide);
  // 只把三条边放进草稿（缺一条），不应凭空补出环
  for (const seg of segs.slice(0, 3)) st.actions.addGuideEdgeToDraft(seg.id);
  st.actions.clearGuideSelection();
  assert.equal(st.get().inferredRings.length, 0, '草稿缺边时不补环');
});

test('零件编号锚点：方形外环中心在形内，编号从 1 递增', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(ringAnchor(square), [5, 5]);
  const anchors = partLabelAnchors([[square], [square.map(([x, y]) => [x + 20, y])]]);
  assert.deepEqual(anchors.map((item) => item.index), [1, 2]);
  assert.deepEqual(anchors[0], { x: 5, y: 5, index: 1 });
});

test('零件编号锚点：凹形质心落在环外时回退到形内', () => {
  // L 形：质心落在缺口里，锚点必须仍在多边形内部
  const lShape = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
  const anchor = ringAnchor(lShape);
  assert.ok(anchor, '应有锚点');
  const inside = (() => {
    let result = false;
    const ring = lShape;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect = ((yi > anchor[1]) !== (yj > anchor[1])) &&
        (anchor[0] < ((xj - xi) * (anchor[1] - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) result = !result;
    }
    return result;
  })();
  assert.equal(inside, true);
});

test('uniqueRings 按坐标签名去重，避免预览环与草稿环重复计数', () => {
  const a = [[0, 0], [10, 0], [10, 10]];
  const b = [[10, 10], [0, 0], [10, 0]];
  const merged = uniqueRings([a], [b], []);
  assert.equal(merged.length, 1);
});

test('buildDraftAutoLoops 空草稿安全返回', () => {
  const result = buildDraftAutoLoops(createState());
  assert.deepEqual(result, { rings: [], edgeIds: [], candidateCount: 0 });
});
