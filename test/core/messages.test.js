import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { setMessageLocale, getMessageLocale, tr } from '../../src/client/messages.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

test('messages：静态/模板翻译与占位符', () => {
  setMessageLocale('zh');
  assert.equal(tr('无需整理'), '无需整理');
  assert.equal(tr`合并 ${3} 个共线点`, '合并 3 个共线点');
  setMessageLocale('en');
  assert.equal(tr('无需整理'), 'No cleanup needed');
  assert.equal(tr`合并 ${3} 个共线点`, 'Merged 3 collinear points');
  setMessageLocale('zh');
});

test('messages：store 状态在 en 下输出英文', () => {
  setMessageLocale('en');
  const store = createStore({ initialState: createState() });
  store.actions.setView('3d');
  assert.ok(/Switched to assembly mode/.test(store.get().status), store.get().status);
  store.actions.setGridStep(30);
  assert.equal(store.get().status, 'Grid spacing 30');
  store.actions.setMode('measure');
  assert.ok(/Measure:/.test(store.get().status), store.get().status);
  setMessageLocale('zh');
  assert.equal(getMessageLocale(), 'zh');
});
