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
    map[context] = { parts: false, draw: false, material: false, reference: false, align: false, snapshots: false };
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

check('3D 装配：对齐区块默认不出现，进入后才出现', () => {
  const state = createState();
  state.view = '3d';
  state.workspace = 'free';
  const html = render(state);
  if (html.includes('pfd-align-panel')) throw new Error('对齐区块不应默认出现');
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

check('零件卡片提升为同级区块（不再有「概要」二级标题）', () => {
  const setup = createStore({ initialState: createState() });
  setup.actions.setView('2d');
  setup.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40]]) setup.actions.addDrawPoint(p);
  setup.actions.finishContour();
  setup.actions.commitDrawParts();
  expandAll(['drawing:2d']);
  const html = render(setup.get());
  for (const text of ['data-section="parts"', 'data-section="parts-card-装配关系"', 'data-section="parts-card-操作"']) {
    if (!html.includes(text)) throw new Error('缺少 ' + text);
  }
  if (html.includes('data-section="parts-card-概要"')) throw new Error('概要仍是独立区块');
  if (!html.includes('pfd-stack-block')) throw new Error('缺少区块正文容器');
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
