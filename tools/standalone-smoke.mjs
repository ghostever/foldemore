/**
 * 独立运行版渲染冒烟（无浏览器）：
 * 用真实 App 组件 + 真实 store/core 做 react-dom/server 静态渲染，验证
 *   - 独立入口依赖的 App/Store/i18n 可渲染、无运行期异常；
 *   - V2 UI（whyme 纸感 token、网格按钮、眼睛图标、边线设置、中文文案）存在。
 *
 * 用法：node tools/standalone-smoke.mjs
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStore } from '../src/client/store.js';
import { createApp } from '../src/client/App.js';
import { createTranslator } from '../src/client/i18n.js';
import { CSS } from '../src/client/styles.js';

const mem = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  },
  configurable: true,
});

const store = createStore();
// 造一个零件，让零件树行/眼睛图标参与渲染
for (const point of [[0, 0], [10, 0], [10, 10], [0, 10]]) store.actions.addDrawPoint(point);
store.actions.finishContour();
store.actions.commitDrawParts();

const t = createTranslator();
const ctx = { get: () => undefined, on: () => () => {}, effect: (fn) => fn() };
const App = createApp({ ctx, store, t });
const html = renderToStaticMarkup(React.createElement(App));

const colorInputs = (html.match(/type="color"/g) || []).length;
const colorSwatches = (html.match(/pfd-color-swatch/g) || []).length;
const eyeButtons = (html.match(/pfd-eye-btn/g) || []).length;

const checks = [
  ['pfd-app 根节点', html.includes('pfd-app')],
  ['顶部工具栏', html.includes('pfd-toolbar')],
  ['左侧零件面板', html.includes('pfd-sidebar--left')],
  ['画布容器', html.includes('pfd-canvas')],
  ['顶栏更多菜单入口', html.includes('pfd-file-menu-trigger') && html.includes('aria-haspopup="menu"')],
  ['零件面板多选开关', html.includes('多选') && html.includes('pfd-tree')],
  ['右栏自动面板（零件空态）', html.includes('pfd-sidebar--right')],
  ['网格浮动按钮（中文）', html.includes('pfd-canvas-toggle') && html.includes('网格')],
  ['零件树眼睛按钮', eyeButtons === 1],
  ['底部图例（A/B 面）', html.includes('A 面') && html.includes('B 面')],
  ['法线(+A) 图例', html.includes('法线(+A')],
  ['选中轮廓图例', html.includes('选中轮廓')],
  ['底部状态栏', html.includes('pfd-statusbar')],
  ['纸感浅色 token（.pfd-app 覆盖）', CSS.includes('--dsw-alias-bg-base: #E7E5E1') && CSS.includes('color-scheme: light')],
  ['中文界面无英文按钮（Select/Normals/Save）', !/>Select</.test(html) && !/>Normals</.test(html) && !/>Save</.test(html)],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(ok ? '  ✓' : '  ✗', name);
  if (!ok) failed += 1;
}
console.log(`\n渲染 HTML 大小：${(html.length / 1024).toFixed(1)} KiB`);
if (failed > 0) {
  console.error(`独立运行渲染冒烟失败 ${failed} 项`);
  process.exit(1);
}
console.log('独立运行渲染冒烟通过');
