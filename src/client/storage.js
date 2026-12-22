/**
 * 项目存储引导：磁盘后端优先，IndexedDB 缓存/降级。
 *
 * - standalone / 打包版：同源 /api；
 * - 没有后端时：回退 IndexedDB + 现有 localStorage；
 * - 大图资产不在这里，贴图阶段另走 assets 接口。
 */
import { createState, deserializeState, serializeState } from '../core/model.js';
import { tr } from './messages.js';

export const LOCAL_STORAGE_KEY = 'paper-fold-designer:v1';
export const PROJECT_ID_KEY = 'paper-fold-designer:project-id';
const LAST_OPENED_KEY = 'paper-fold-designer:last-opened';
const CACHE_DB = 'paper-fold-designer-cache-v1';
const CACHE_STORE = 'projects';
const API_TIMEOUT = 1200;

function apiBase() {
  const configured = typeof globalThis !== 'undefined' ? globalThis.__PAPER_FOLD_API_BASE__ : null;
  return typeof configured === 'string' ? configured.replace(/\/$/, '') : '';
}

function projectIdFromLocal() {
  try {
    return globalThis.sessionStorage?.getItem(PROJECT_ID_KEY) || null;
  } catch {
    return null;
  }
}

function readLastOpenedMap() {
  try {
    const raw = globalThis.localStorage?.getItem(LAST_OPENED_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function markProjectOpened(id) {
  if (!id) return;
  try {
    const map = readLastOpenedMap();
    map[id] = new Date().toISOString();
    globalThis.localStorage?.setItem(LAST_OPENED_KEY, JSON.stringify(map));
  } catch { /* metadata only */ }
}

function withLastOpened(project) {
  const map = readLastOpenedMap();
  return { ...project, lastOpenedAt: map[project.id] || project.lastOpenedAt || null };
}

function setProjectIdLocal(id) {
  try {
    if (id) globalThis.sessionStorage?.setItem(PROJECT_ID_KEY, id);
    else globalThis.sessionStorage?.removeItem(PROJECT_ID_KEY);
  } catch {
    /* ignore */
  }
}

function stateFromData(data) {
  if (!data) return null;
  try {
    const state = deserializeState(data);
    if (!state) return null;
    state.showNormals = data.showNormals !== false;
    return state;
  } catch {
    return null;
  }
}

function readLocalState() {
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return stateFromData(JSON.parse(raw));
  } catch {
    return null;
  }
}

function cacheAvailable() {
  return typeof indexedDB !== 'undefined';
}

let cachePromise = null;

function openCache() {
  if (!cacheAvailable()) return Promise.resolve(null);
  if (cachePromise) return cachePromise;
  cachePromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(CACHE_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CACHE_STORE)) {
          db.createObjectStore(CACHE_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return cachePromise;
}

async function cacheProject(project) {
  if (!project || !project.id) return;
  const db = await openCache();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).put({
        id: project.id,
        name: project.name || tr('未命名项目'),
        revision: project.revision || 1,
        updatedAt: project.updatedAt || new Date().toISOString(),
        lastOpenedAt: project.lastOpenedAt || null,
        data: project.data,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readCachedProject(id) {
  const db = await openCache();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const request = tx.objectStore(CACHE_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function listCachedProjects() {
  const db = await openCache();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const request = tx.objectStore(CACHE_STORE).getAll();
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function apiFetch(path, options = {}, timeout = API_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(apiBase() + path, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function backendAvailable() {
  try {
    const res = await apiFetch('/api/health', { cache: 'no-store' }, 800);
    if (!res.ok) return false;
    const data = await res.json();
    return data && data.ok === true;
  } catch {
    return false;
  }
}

async function jsonFetch(path, options = {}) {
  const res = await apiFetch(path, options, 12000);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'http-' + res.status);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function createHttpPersistence(project, baseUrl) {
  let id = project.id;
  let revision = Number(project.revision) || 1;
  let name = project.name || tr('未命名项目');
  let chain = Promise.resolve();

  function enqueue(task) {
    chain = chain.catch(() => {}).then(task);
    return chain;
  }

  async function put(data, baseRevision) {
    const result = await jsonFetch('/api/projects/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, data, baseRevision }),
    });
    if (result && result.project) {
      revision = Number(result.project.revision) || revision;
      name = result.project.name || name;
    }
    return result;
  }

  async function save(data) {
    return enqueue(async () => {
      try {
        return await put(data, revision);
      } catch (err) {
        if (err && err.status === 409) {
          // 本地单用户场景：以服务端最新 revision 重试一次，避免自动保存卡死。
          const current = err.data && err.data.current;
          if (current && Number.isInteger(current.revision)) {
            revision = current.revision;
            return put(data, revision);
          }
        }
        throw err;
      }
    });
  }

  async function rename(nextName) {
    const clean = String(nextName || '').trim();
    if (!clean) throw new Error('bad-name');
    const result = await jsonFetch('/api/projects/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: clean }),
    });
    if (result && result.project) {
      revision = Number(result.project.revision) || revision;
      name = result.project.name || clean;
    }
    return result;
  }

  async function createProject(data, projectName) {
    return enqueue(async () => {
      const result = await jsonFetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: projectName || tr('未命名项目'), data }),
      });
      const doc = result && result.project;
      if (!doc) throw new Error('create-project-failed');
      id = doc.id;
      revision = doc.revision;
      name = doc.name;
      setProjectIdLocal(id);
      return doc;
    });
  }

  return {
    kind: 'http',
    baseUrl,
    getProjectId: () => id,
    getProjectName: () => name,
    getRevision: () => revision,
    rename,
    save,
    createProject,
  };
}

function createLocalPersistence(project) {
  let id = project?.id || projectIdFromLocal() || ('local-' + Date.now().toString(36));
  let name = project?.name || tr('本地项目');
  let revision = Number(project?.revision) || 1;
  setProjectIdLocal(id);
  return {
    kind: 'indexeddb',
    getProjectId: () => id,
    getProjectName: () => name,
    getRevision: () => revision,
    async rename(nextName) {
      const clean = String(nextName || '').trim();
      if (!clean) throw new Error('bad-name');
      name = clean;
      revision += 1;
      return { project: { id, name, revision } };
    },
    async save(data) {
      revision += 1;
      await cacheProject({ id, name, revision, updatedAt: new Date().toISOString(), data });
    },
    async createProject(data, projectName) {
      id = 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      name = projectName || tr('本地项目');
      revision = 1;
      setProjectIdLocal(id);
      const doc = { id, name, revision, data, updatedAt: new Date().toISOString() };
      await cacheProject(doc);
      return doc;
    },
  };
}

async function createInitialBackendProject(localState) {
  const state = localState || createState();
  const data = serializeState(state);
  data.showNormals = state.showNormals !== false;
  return jsonFetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: state.projectName || tr('未命名项目'), data }),
  });
}

/**
 * @returns {Promise<{initialState: object|null, persistence: object, mode: string, project: object|null, migrated: boolean}>}
 */
export async function bootstrapStorage() {
  const localState = readLocalState();
  const available = await backendAvailable();
  if (!available) {
    const cachedId = projectIdFromLocal();
    const cached = cachedId ? await readCachedProject(cachedId) : null;
    const fallbackState = cached ? stateFromData(cached.data) : null;
    const persistence = createLocalPersistence(cached);
    if (!cached && localState) {
      // 把旧单页版 localStorage 项目落到 IndexedDB，文件菜单/刷新后才能看到它。
      const data = serializeState(localState);
      data.showNormals = localState.showNormals !== false;
      await cacheProject({
        id: persistence.getProjectId(),
        name: tr('单页版迁移项目'),
        revision: 1,
        updatedAt: new Date().toISOString(),
        data,
      });
    }
    return {
      // 没有后端时：优先 IndexedDB 缓存；没有缓存则把旧 localStorage 单页版状态
      // 作为初始项目载入，后续自动保存会写入 IndexedDB。
      initialState: fallbackState || localState || null,
      persistence,
      mode: cached ? 'indexeddb' : (localState ? 'local-migrated' : 'local'),
      project: cached || null,
      migrated: false,
    };
  }

  try {
    const list = await jsonFetch('/api/projects');
    const projects = Array.isArray(list.projects) ? list.projects : [];
    let activeId = null;
    try {
      const active = await jsonFetch('/api/active');
      activeId = active && typeof active.id === 'string' ? active.id : null;
    } catch {
      activeId = null;
    }
    let meta = projects.find((item) => item.id === activeId) || projects[0] || null;
    let migrated = false;
    let doc = null;
    if (!meta) {
      // 首次使用（或数据目录为空）时，只把旧 localStorage 单页版迁移一次到磁盘；
      // 迁移成功后立刻清除浏览器里的项目快照。
      const created = await createInitialBackendProject(localState);
      doc = created.project;
      meta = doc;
      if (localState) migrated = true;
    } else {
      const loaded = await jsonFetch('/api/projects/' + encodeURIComponent(meta.id));
      doc = loaded.project;
    }
    if (!doc) throw new Error('project-load-failed');
    if (activeId !== doc.id) {
      try { await jsonFetch('/api/active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: doc.id }) }); } catch { /* active 指针失败不阻断加载 */ }
    }
    setProjectIdLocal(doc.id);
    // 磁盘后端是唯一权威存储；浏览器不再保留项目数据副本。
    try { globalThis.localStorage?.removeItem(LOCAL_STORAGE_KEY); } catch { /* ignore */ }
    const initialState = stateFromData(doc.data) || createState();
    const persistence = createHttpPersistence(doc, apiBase());
    return {
      initialState,
      persistence,
      mode: 'http',
      project: doc,
      migrated,
    };
  } catch (err) {
    // 有后端时绝不回退到 IndexedDB/localStorage，否则会重新产生浏览器副本。
    throw err;
  }

}

export { cacheProject, readCachedProject, listCachedProjects, backendAvailable };

/** 文件菜单用：后端可用时读磁盘列表，否则读 IndexedDB 缓存。 */
export async function listStorageProjects() {
  if (await backendAvailable()) {
    const data = await jsonFetch('/api/projects');
    const list = Array.isArray(data.projects) ? data.projects.map(withLastOpened) : [];
    return list.sort((a, b) => String(b.lastOpenedAt || b.updatedAt).localeCompare(String(a.lastOpenedAt || a.updatedAt)));
  }
  // 静态版只暴露当前项目；旧 IndexedDB 项目仍保留在缓存里，只是不再列出。
  const currentId = projectIdFromLocal();
  if (!currentId) return [];
  const current = await readCachedProject(currentId);
  if (!current) return [];
  return [withLastOpened({
    id: current.id,
    name: current.name || tr('本地项目'),
    revision: current.revision || 1,
    updatedAt: current.updatedAt || '',
    lastOpenedAt: current.lastOpenedAt || null,
  })];
}

/** 切换项目：只改项目指针，调用方刷新页面重新 bootstrap。 */
export async function activateStoredProject(projectId) {
  if (typeof projectId !== 'string' || !projectId) return false;
  markProjectOpened(projectId);
  if (await backendAvailable()) {
    try {
      await jsonFetch('/api/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: projectId }),
      });
      setProjectIdLocal(projectId);
      return true;
    } catch {
      return false;
    }
  }
  try {
    const cached = await readCachedProject(projectId);
    if (cached) {
      await cacheProject({ ...cached, lastOpenedAt: new Date().toISOString() });
    }
  } catch { /* metadata only */ }
  setProjectIdLocal(projectId);
  return true;
}

/**
 * .fdm 导入用：用给定项目数据创建新项目并设为当前项目。
 * 不覆盖已有项目；名称冲突时自动加 (导入) 后缀。
 */
export async function createImportedProject(name, data) {
  const base = String(name || '').trim() || tr('导入的项目');
  const available = await backendAvailable();
  if (available) {
    // 后端版保持多项目：名称冲突时加 (导入) 后缀。
    let projects = [];
    try { projects = await listStorageProjects(); } catch { projects = []; }
    const names = new Set(projects.map((item) => String(item.name || '')));
    let finalName = base;
    if (names.has(finalName)) {
      finalName = base + ' ' + tr('(导入)');
      for (let i = 2; names.has(finalName); i += 1) finalName = base + ' ' + tr`(导入 ${i})`;
    }
    const result = await jsonFetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: finalName, data }),
    });
    const doc = result && result.project;
    if (!doc || !doc.id) throw new Error('create-project-failed');
    setProjectIdLocal(doc.id);
    return { ...doc, name: doc.name || finalName };
  }
  // 静态版只有一个项目：用导入数据覆盖当前项目，保留当前 id，revision 递增。
  return overwriteCurrentLocalProject(base, data);
}

/** 静态版：覆盖当前 IndexedDB 项目的文档，不新增、不删除旧缓存。 */
export async function overwriteCurrentLocalProject(name, data) {
  const id = projectIdFromLocal() || ('local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8));
  const current = await readCachedProject(id);
  const now = new Date().toISOString();
  const doc = {
    id,
    name: String(name || '').trim() || (current && current.name) || tr('本地项目'),
    revision: (current && Number(current.revision) || 0) + 1,
    data,
    updatedAt: now,
    lastOpenedAt: now,
  };
  await cacheProject(doc);
  setProjectIdLocal(id);
  return doc;
}
