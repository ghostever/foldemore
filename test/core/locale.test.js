import test from 'node:test';
import assert from 'node:assert/strict';

function storageStub(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

async function freshLocale(query, stored, browser) {
  const local = storageStub(stored);
  globalThis.window = {};
  globalThis.localStorage = local;
  globalThis.location = { search: query };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: browser, languages: [browser] },
  });
  const mod = await import('../../src/client/locale.js?case=' + encodeURIComponent(query + '|' + browser + '|' + JSON.stringify(stored)));
  return { mod, local };
}

test('locale：用户设置优先于 URL 与浏览器', async () => {
  const { mod } = await freshLocale('?lang=en', { 'paper-fold:locale': 'zh' }, 'en-US');
  assert.equal(mod.getLocale(), 'zh');
});

test('locale：无用户设置时读取 ?lang=', async () => {
  const { mod } = await freshLocale('?lang=en', {}, 'zh-CN');
  assert.equal(mod.getLocale(), 'en');
});

test('locale：无设置/无 query 时跟随浏览器，非 zh/en 回落 zh', async () => {
  const en = await freshLocale('', {}, 'en-GB');
  assert.equal(en.mod.getLocale(), 'en');
  const fr = await freshLocale('', {}, 'fr-FR');
  assert.equal(fr.mod.getLocale(), 'zh');
});

test('locale：setLocale 持久化并通知订阅者', async () => {
  const { mod, local } = await freshLocale('', {}, 'zh-CN');
  let notified = null;
  const off = mod.subscribeLocale((lang) => { notified = lang; });
  mod.setLocale('en');
  assert.equal(mod.getLocale(), 'en');
  assert.equal(local.dump()['paper-fold:locale'], 'en');
  assert.equal(notified, 'en');
  off();
  mod.setLocale('zh');
  assert.equal(notified, 'en', '取消订阅后不再收到通知');
});
