/**
 * 无浏览器渲染检查：直接用 react-dom/server 渲染 App，验证右栏区块栈。
 *
 * 用法：node tools/render-check.mjs
 * 只覆盖渲染树（不含 useEffect 里的 Three.js / canvas 逻辑）。
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createStore } from '../src/client/store.js';
import { createState } from '../src/core/model.js';
import { createApp } from '../src/client/App.js';
import { createTranslator } from '../src/client/i18n.js';

const mem = () => {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();

const t = createTranslator(null);
const SECTION_PREF_KEY = 'paper-fold-designer:ui:local:sections';

/** 让指定上下文的区块全部展开（默认只有「零件」展开）。 */
function expandAll(contexts) {
  const map = {};
  for (const context of contexts) {
    map[context] = { parts: false, draw: false, material: false, reference: false, snapshots: false };
  }
  globalThis.sessionStorage.setItem(SECTION_PREF_KEY, JSON.stringify(map));
}
const failures = [];
const check = (name, fn) => {
  try {
    const out = fn();
    if (out === false) {
      failures.push(name);
      console.log(`  ✗ ${name}`);
    } else {
      console.log(`  ✓ ${name}`);
    }
  } catch (error) {
    failures.push(`${name}: ${error && error.message}`);
    console.log(`  ✗ ${name}: ${error && error.message}`);
  }
};

function render(state, options = {}) {
  const context = (state.workspace === 'animation' ? 'animation' : state.workspace === 'free' ? 'free' : 'drawing') + ':' + (state.view === '3d' ? '3d' : '2d');
  if (options.autoExpand !== false && !globalThis.sessionStorage.getItem(SECTION_PREF_KEY)) expandAll([context]);
  const store = createStore({ initialState: state });
  const App = createApp({ ctx: {}, store, t });
  return renderToString(React.createElement(App));
}

check('2D 图纸：区块栈渲染出 检查器/零件/材质/参考图', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  for (const text of ['检查器', '零件', '材质', '参考图']) {
    if (!html.includes(text)) throw new Error('缺少 ' + text);
  }
  if (!html.includes('pfd-stack-section')) throw new Error('没有区块栈');
  if (html.includes('pfd-panel-sub')) throw new Error('旧副标题仍在渲染');
  return true;
});

check('2D 图纸：材质区块只有贴图，没有厚度', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  if (!html.includes('贴图设置')) throw new Error('缺少贴图设置');
  if (html.includes('pfd-material-thickness')) throw new Error('2D 仍渲染厚度');
  return true;
});

check('3D 装配：材质区块只有厚度，没有贴图设置', () => {
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  expandAll(['free:3d']);
  const html = render(state);
  if (!html.includes('pfd-material-thickness')) throw new Error('3D 缺少厚度');
  if (html.includes('贴图设置')) throw new Error('3D 仍渲染贴图');
  return true;
});

check('3D 动画：没有材质区块；有快照', () => {
  const state = createState();
  state.view = '3d';
  state.workspace = 'animation';
  expandAll(['animation:3d']);
  const html = render(state);
  if (html.includes('pfd-material-thickness') || html.includes('贴图设置')) throw new Error('动画仍渲染材质');
  if (!html.includes('快照')) throw new Error('动画缺少快照区块');
  return true;
});

check('3D 装配：对齐入口在零件区块内，没有独立对齐区块', () => {
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  expandAll(['free:3d']);
  const html = render(state);
  if (html.includes('data-section="align"')) throw new Error('仍有独立的对齐区块');
  if (html.includes('pfd-align-panel')) throw new Error('旧对齐面板类名仍在渲染');
  const partsAt = html.indexOf('data-section="parts"');
  if (partsAt < 0) throw new Error('缺少零件区块');
  if (!html.slice(partsAt).includes('对齐')) throw new Error('零件区块里没有对齐入口');
  return true;
});

check('2D 工具轨：绘图/校准/测量/适应画布 + 子工具角标', () => {
  const html = render(createState());
  if (!html.includes('pfd-tool-rail')) throw new Error('缺少工具轨');
  if ((html.match(/pfd-rail-btn/g) || []).length < 4) throw new Error('工具轨按钮不足');
  if (html.includes('pfd-rail-badge')) throw new Error('绘图按钮不应再有文字角标');
  return true;
});

check('3D 不显示 2D 工具轨', () => {
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  const html = render(state);
  if (html.includes('pfd-tool-rail')) throw new Error('3D 仍显示 2D 工具轨');
  return true;
});

check('左栏改为区块栈（装配组/铰链）', () => {
  const html = render(createState());
  for (const text of ['data-section="left-parts"', 'data-section="left-hinges"', 'role="switch"']) {
    if (!html.includes(text)) throw new Error('缺少 ' + text);
  }
  if (html.includes('pfd-panel-tabs')) throw new Error('旧左栏页签仍在');
  return true;
});

check('右栏可拖宽：存在 separator 手柄', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  if (!html.includes('pfd-side-handle--right')) throw new Error('缺少拖宽手柄');
  if (!html.includes('role="separator"')) throw new Error('手柄缺少 separator 语义');
  return true;
});

check('零件卡片提升为同级区块，操作并入零件区块', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40]]) setup.actions.addDrawPoint(p);
  setup.actions.finishContour();
  setup.actions.commitDrawParts();
  // 生成后不再自动选中新零件（绘图可连续），这里手动选中以验证卡片提升
  setup.actions.selectPart(setup.get().partOrder[0]);
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  for (const text of ['data-section="parts"', 'data-section="parts-card-装配关系"']) {
    if (!html.includes(text)) throw new Error('缺少 ' + text);
  }
  if (html.includes('data-section="parts-card-操作"')) throw new Error('「操作」仍是独立区块');
  if (html.includes('data-section="parts-card-概要"')) throw new Error('概要仍是独立区块');
  if (!html.includes('pfd-detail')) throw new Error('调试数据未折叠到 details');
  if (!html.includes('pfd-stack-block')) throw new Error('缺少区块正文容器');
  return true;
});

check('零件区块合并正文后不会重复渲染（React key 冲突回归）', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40], [0, 40]]) setup.actions.addDrawPoint(p);
  setup.actions.finishContour();
  setup.actions.commitDrawParts();
  setup.actions.selectPart(setup.get().partOrder[0]);
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  const notes = (html.match(/仅正面参与透明/g) || []).length;
  if (notes > 1) throw new Error('透明度提示重复渲染 x' + notes);
  return true;
});

check('参考图面板：置顶开关（默认置底）', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="100" y2="0"/></svg>',
    'ref.svg',
  );
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  if (!html.includes('aria-label="置顶"')) throw new Error('缺少置顶开关');
  if (!html.includes('pfd-switch-label">置顶')) throw new Error('置顶开关文案应为单字“置顶”');
  return true;
});

check('框选自动推断：无按钮，自动实线预览与零件数', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.setMode('draw');
  setup.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="100" height="100"/><rect x="30" y="30" width="40" height="40"/></svg>',
    'nested.svg',
  );
  const ids = Object.keys(setup.get().vertices).filter((id) => setup.get().vertices[id].guide);
  setup.actions.addGuideVerticesToDraft(ids);
  if (setup.get().inferredRings.length !== 2) throw new Error('框选后未自动得到内外两个环');
  if (!Array.isArray(setup.get().inferredEdgeIds) || setup.get().inferredEdgeIds.length < 8) {
    throw new Error('自动预览未带上参考边高亮');
  }
  if (Object.keys(setup.get().parts).length !== 0) throw new Error('预览阶段不应生成零件');
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  if (html.includes('自动推测闭环')) throw new Error('手动推测按钮应已移除');
  if (!html.includes('已推测出 2 个闭环')) throw new Error('缺少预览状态文案');
  if (!html.includes('生成零件 (1)')) throw new Error('按钮未显示预计零件数');
  return true;
});

check('装配工具：面板出现「装配」入口', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/><rect x="40" y="0" width="40" height="40"/></svg>',
    'assemble.svg',
  );
  const vertexIds = Object.keys(setup.get().vertices).filter((id) => setup.get().vertices[id].guide);
  setup.actions.addGuideVerticesToDraft(vertexIds);
  setup.actions.commitDrawParts();
  setup.actions.setMode('assemble');
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  if (!html.includes('装配：先选子零件')) throw new Error('缺少装配状态提示');
  return true;
});

check('A/B 切换控件在贴图设置内', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  if (!html.includes('pfd-segmented') || !html.includes('pfd-segment--face-a')) throw new Error('缺少 A/B 分段控件');
  return true;
});

check('2D 区块顺序：零件 → 材质 → 参考图', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  const order = ['data-section="parts"', 'data-section="material"', 'data-section="reference"']
    .map((needle) => html.indexOf(needle));
  if (order.some((index) => index < 0)) throw new Error('区块缺失：' + order.join(','));
  if (!(order[0] < order[1] && order[1] < order[2])) throw new Error('区块顺序不对：' + order.join(','));
  return true;
});

check('3D 区块顺序：零件 → 材质 → 快照', () => {
  expandAll(['free:3d']);
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  const html = render(state);
  const order = ['data-section="parts"', 'data-section="material"', 'data-section="snapshots"']
    .map((needle) => html.indexOf(needle));
  if (order.some((index) => index < 0)) throw new Error('区块缺失：' + order.join(','));
  if (!(order[0] < order[1] && order[1] < order[2])) throw new Error('区块顺序不对：' + order.join(','));
  return true;
});

check('首次进入：只展开「零件」，材质正文不渲染', () => {
  globalThis.sessionStorage.removeItem(SECTION_PREF_KEY);
  const html = render(createState(), { autoExpand: false });
  if (!html.includes('在左侧「装配组」或画布中选择一个零件')) throw new Error('零件空态未展开');
  if (html.includes('贴图设置')) throw new Error('材质默认不应展开');
  return true;
});

check('进入绘图工具：出现绘图区块且正文可用', () => {
  expandAll(['drawing:2d']);
  const state = createState();
  state.mode = 'draw';
  const html = render(state);
  if (!html.includes('清除绘图')) throw new Error('绘图区块未出现');
  return true;
});

check('绘图工具：三模式切换与动作层', () => {
  expandAll(['drawing:2d']);
  const state = createState();
  state.mode = 'draw';
  const html = render(state);
  for (const text of ['pfd-segmented', '手绘', '描图', '擦除', '生成零件', '吸附', 'pfd-btn--primary']) {
    if (!html.includes(text)) throw new Error('缺少 ' + text);
  }
  if (html.includes('选择点')) throw new Error('旧的「选择点」按钮仍在');
  if (html.includes('删除选中点')) throw new Error('「删除选中点」按钮应已移除');
  if (html.includes('撤销上一点')) throw new Error('撤销上一点按钮应已移除');
  return true;
});

check('统一推断：闭环显示可生成并带数量', () => {
  expandAll(['drawing:2d']);
  const state = createState();
  state.mode = 'draw';
  state.drawContours = [[[0, 0], [40, 0], [40, 40], [0, 0]]];
  const html = render(state);
  if (!html.includes('pfd-draw-status--ok')) throw new Error('缺少可生成状态');
  if (!html.includes('生成零件 (1)')) throw new Error('缺少生成数量');
  return true;
});

check('统一推断：开放链给出未闭合状态且生成禁用', () => {
  expandAll(['drawing:2d']);
  const state = createState();
  state.mode = 'draw';
  state.drawPoints = [[100, 0], [120, 0]];
  const html = render(state);
  if (!html.includes('还差 2 处闭合')) throw new Error('缺少未闭合状态');
  if (html.includes('生成零件 (1)')) throw new Error('开放链不应显示可生成数量');
  return true;
});

check('未进入绘图工具且无草稿：不出现绘图区块', () => {
  expandAll(['drawing:2d']);
  const html = render(createState());
  if (html.includes('清除绘图')) throw new Error('绘图区块不应出现');
  return true;
});

check('顶栏不再有「选择」按钮', () => {
  const html = render(createState());
  if (html.includes('mode-select')) throw new Error('选择按钮仍存在');
  return true;
});

if (failures.length > 0) {
  console.error(`\n渲染检查失败 ${failures.length} 项`);
  process.exit(1);
}
console.log('\n渲染检查通过');
