import test from 'node:test';
import assert from 'node:assert/strict';
import { dict, createTranslator, pickLanguage } from '../../src/client/i18n.js';

const zhKeys = Object.keys(dict.zh).sort();
const enKeys = Object.keys(dict.en).sort();

test('i18n：zh/en 词典 key 完整对齐', () => {
  assert.deepEqual(enKeys, zhKeys);
});

test('i18n：英文词典不残留中文', () => {
  const bad = Object.entries(dict.en).filter(([, value]) => /[\u4e00-\u9fff]/.test(String(value)));
  assert.deepEqual(bad, []);
});

test('i18n：按 locale 返回不同语言并支持插值', () => {
  const en = createTranslator({ getLocale: () => 'en-US', subscribe: () => () => {} });
  const zh = createTranslator({ getLocale: () => 'zh-CN', subscribe: () => () => {} });
  assert.equal(en('tool.save'), 'Save');
  assert.equal(zh('tool.save'), '保存');
  assert.equal(en('file.currentProject', { name: 'Demo' }), 'Current project: Demo');
  assert.equal(en.locale(), 'en');
  assert.equal(zh.locale(), 'zh');
});

test('i18n：locale 解析和切换订阅', () => {
  assert.equal(pickLanguage('zh-Hant'), 'zh');
  assert.equal(pickLanguage('en-GB'), 'en');
  assert.equal(pickLanguage('fr-FR'), 'zh');
  let language = 'zh';
  const listeners = new Set();
  const service = {
    getLocale: () => language,
    setLocale: (next) => {
      language = next;
      for (const fn of listeners) fn(next);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const t = createTranslator(service);
  let calls = 0;
  const off = t.subscribe(() => { calls += 1; });
  assert.equal(t('tool.save'), '保存');
  t.setLocale('en');
  assert.equal(t('tool.save'), 'Save');
  assert.equal(calls, 1);
  off();
  t.setLocale('zh');
  assert.equal(calls, 1);
});
