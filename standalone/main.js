/**
 * 独立运行入口：
 * 先引导磁盘项目/IndexedDB 缓存，再把面板 App 挂到 #root。
 */
import React from 'react';
import { createRoot } from 'react-dom/client';

import { createStore } from '../src/client/store.js';
import { createApp } from '../src/client/App.js';
import { CSS } from '../src/client/styles.js';
import { createTranslator, localeService } from '../src/client/i18n.js';
import { setMessageLocale, tr } from '../src/client/messages.js';
import { bootstrapStorage } from '../src/client/storage.js';

const runtimeConfig =
  globalThis.__FOLDEMORE_CONFIG__ && typeof globalThis.__FOLDEMORE_CONFIG__ === 'object'
    ? globalThis.__FOLDEMORE_CONFIG__
    : { mode: 'local' };
const runtimeMode = runtimeConfig.mode === 'official' ? 'official' : 'local';
document.documentElement.dataset.foldemoreMode = runtimeMode;

function showBootError(error) {
  const root = document.getElementById('root');
  if (root) {
    root.textContent = tr('Foldemore 初始化失败：') + (error && error.message ? error.message : String(error));
    root.style.cssText = 'padding:24px;font:13px/1.6 system-ui,sans-serif;color:#e5484d;';
  }
  console.error('[paper-fold] 初始化失败', error);
}

async function mount() {
  const root = document.getElementById('root');
  if (!root) throw new Error('缺少 #root 容器');

  const style = document.createElement('style');
  style.setAttribute('data-paper-fold-designer', '');
  style.textContent = CSS;
  document.head.appendChild(style);

  const boot = await bootstrapStorage();
  const store = createStore({
    initialState: boot.initialState || undefined,
    persistence: boot.persistence,
  });
  const t = createTranslator(localeService);
  setMessageLocale(localeService.getLocale());
  const ctx = { get: () => undefined, on: () => () => {}, effect: (fn) => fn() };
  const App = createApp({
    ctx,
    store,
    t,
    storageMode: boot.mode,
    initialProjectId: boot.project && boot.project.id ? boot.project.id : null,
    initialProjectName: boot.project && boot.project.name ? boot.project.name : null,
  });
  createRoot(root).render(React.createElement(App));
}

mount().catch(showBootError);
