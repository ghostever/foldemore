import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_ID_KEY,
  cacheProject,
  createImportedProject,
  listStorageProjects,
  listCachedProjects,
  overwriteCurrentLocalProject,
  readCachedProject,
} from '../../src/client/storage.js';

// 最小内存版 IndexedDB，只覆盖 storage.js 使用的 get/put/getAll/transaction。
function installFakeIndexedDb() {
  const stores = new Map();
  function makeStore() {
    if (!stores.has('projects')) stores.set('projects', new Map());
    return stores.get('projects');
  }
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => makeStore(),
    transaction: () => {
      const map = makeStore();
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const store = {
        put(value) { map.set(value.id, value); },
        get(key) {
          const request = {};
          setTimeout(() => { request.result = map.get(key); request.onsuccess && request.onsuccess(); }, 0);
          return request;
        },
        getAll() {
          const request = {};
          setTimeout(() => { request.result = [...map.values()]; request.onsuccess && request.onsuccess(); }, 0);
          return request;
        },
        delete(key) { map.delete(key); },
      };
      tx.objectStore = () => store;
      setTimeout(() => { tx.oncomplete && tx.oncomplete(); }, 0);
      return tx;
    },
  };
  globalThis.indexedDB = {
    open() {
      const request = {};
      setTimeout(() => {
        request.result = db;
        request.onupgradeneeded && request.onupgradeneeded();
        request.onsuccess && request.onsuccess();
      }, 0);
      return request;
    },
  };
  const session = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => (session.has(key) ? session.get(key) : null),
    setItem: (key, value) => session.set(key, String(value)),
    removeItem: (key) => session.delete(key),
  };
  globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });
  return { stores, makeStore };
}

test('静态版 listStorageProjects 只暴露当前项目', async () => {
  installFakeIndexedDb();
  await cacheProject({ id: 'old-project', name: '旧项目', revision: 3, updatedAt: '2026-01-01T00:00:00.000Z', data: { version: 1 } });
  await cacheProject({ id: 'current-project', name: '当前项目', revision: 5, updatedAt: '2026-01-02T00:00:00.000Z', data: { version: 1 } });
  globalThis.sessionStorage.setItem(PROJECT_ID_KEY, 'current-project');
  const list = await listStorageProjects();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'current-project');
  assert.equal(list[0].name, '当前项目');
});

test('静态版导入覆盖当前项目：同 id、revision 递增、旧缓存保留', async () => {
  const fake = installFakeIndexedDb();
  await cacheProject({ id: 'old-project', name: '旧项目', revision: 1, updatedAt: '2026-01-01T00:00:00.000Z', data: { version: 1 } });
  await cacheProject({ id: 'current-project', name: '当前项目', revision: 5, updatedAt: '2026-01-02T00:00:00.000Z', data: { version: 1 } });
  globalThis.sessionStorage.setItem(PROJECT_ID_KEY, 'current-project');
  const doc = await createImportedProject('导入项目', { version: 1, marker: 'new' });
  assert.equal(doc.id, 'current-project');
  assert.equal(doc.name, '导入项目');
  assert.equal(doc.revision, 6);
  const current = await readCachedProject('current-project');
  assert.equal(current.name, '导入项目');
  assert.deepEqual(current.data, { version: 1, marker: 'new' });
  const all = await listCachedProjects();
  assert.equal(all.length, 2, '旧缓存不应被删除');
  assert.ok(all.some((item) => item.id === 'old-project'));
  const visible = await listStorageProjects();
  assert.deepEqual(visible.map((item) => item.id), ['current-project']);
});

test('静态版 overwriteCurrentLocalProject 无当前 id 时生成一个', async () => {
  installFakeIndexedDb();
  const doc = await overwriteCurrentLocalProject('新导入', { version: 1 });
  assert.match(doc.id, /^local-/);
  assert.equal(doc.revision, 1);
  const list = await listStorageProjects();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, doc.id);
});
