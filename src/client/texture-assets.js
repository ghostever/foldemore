/**
 * 贴图资产管线：图片解码 → master/LOD → IndexedDB 缓存 → 本地后端磁盘。
 *
 * 这里只处理“一张图片资产”。A/B 面的合成、裁剪和 pin 在 texture 数据层完成。
 * 资产以 master 的 SHA-256 为 id；LOD 分别是 master / 4096 / 2048 / 1024 / 512。
 */
const ASSET_DB = 'paper-fold-designer-assets-v1';
const ASSET_STORE = 'assets';
export const MAX_MASTER_EDGE = 8192;
export const RENDER_LEVELS = [4096, 2048, 1024, 512];
const MAX_INPUT_BYTES = 64 * 1024 * 1024;

function apiBase() {
  const configured = typeof globalThis !== 'undefined' ? globalThis.__PAPER_FOLD_API_BASE__ : null;
  return typeof configured === 'string' ? configured.replace(/\/$/, '') : '';
}

let backendProbePromise = null;

/** 有本地后端时，贴图资产只以服务器磁盘为准，不写浏览器 IndexedDB。 */
function assetsUseBackend() {
  if (backendProbePromise) return backendProbePromise;
  backendProbePromise = (async () => {
    try {
      const res = await fetch(apiBase() + '/api/health', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      return !!(data && data.ok === true);
    } catch {
      return false;
    }
  })();
  return backendProbePromise;
}

function canUseIndexedDb() {
  return typeof indexedDB !== 'undefined';
}

let dbPromise = null;

function openAssetDb() {
  if (!canUseIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(ASSET_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSET_STORE)) {
          db.createObjectStore(ASSET_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function metaKey(hash) { return 'meta:' + hash; }
function levelKey(hash, level) { return hash + ':' + level; }

async function idbGet(key) {
  const db = await openAssetDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const req = tx.objectStore(ASSET_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(record) {
  const db = await openAssetDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.objectStore(ASSET_STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(hash) {
  const db = await openAssetDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      const store = tx.objectStore(ASSET_STORE);
      store.delete(metaKey(hash));
      for (const level of ['master', ...RENDER_LEVELS.map(String)]) store.delete(levelKey(hash, level));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function sha256(blob) {
  const buf = await blob.arrayBuffer();
  if (globalThis.crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // 极端降级：仍然生成稳定 id（不是密码学 hash），避免 Node 测试/无 subtle 环境崩。
  let h = 2166136261;
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return ('fnv-' + (h >>> 0).toString(16)).padEnd(64, '0').slice(0, 64);
}

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error('canvas-unavailable');
}

async function canvasToBlob(canvas, mime = 'image/webp', quality = 0.93) {
  if (typeof canvas.convertToBlob === 'function') {
    try {
      return await canvas.convertToBlob({ type: mime, quality });
    } catch {
      return canvas.convertToBlob({ type: 'image/png' });
    }
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('encode-failed'));
    }, mime, quality);
  });
}

async function decodeImage(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('bad-image');
  if (file.size > MAX_INPUT_BYTES) throw new Error('image-too-large');
  const type = String(file.type || '');
  if (!/^image\/(png|jpeg|webp)$/.test(type)) throw new Error('unsupported-image-type');
  let bitmap;
  if (typeof createImageBitmap === 'function') {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close && bitmap.close(),
    };
  }
  if (typeof document === 'undefined') throw new Error('decode-unavailable');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('decode-failed'));
      image.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function fitSize(width, height, maxEdge) {
  const max = Math.max(1, Math.min(maxEdge, MAX_MASTER_EDGE));
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function renderLevel(source, width, height, type) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-2d-unavailable');
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.source, 0, 0, width, height);
  const blob = await canvasToBlob(canvas, type === 'image/jpeg' ? 'image/jpeg' : 'image/webp');
  return { blob, width, height, mime: blob.type || 'image/webp' };
}

function normalizeMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const levelsSource = raw.levels && typeof raw.levels === 'object' ? raw.levels : {};
  const levelsRaw = Array.isArray(levelsSource)
    ? Object.fromEntries(levelsSource.map((item) => [String(item && item.level), item]))
    : levelsSource;
  const levels = ['master', ...RENDER_LEVELS.map(String)]
    .map((level) => levelsRaw[level])
    .filter((item) => item && Number(item.size) >= 0)
    .map((item) => ({
      level: String(item.level),
      mime: String(item.mime || raw.mime || 'application/octet-stream'),
      size: Number(item.size) || 0,
      width: Number(item.width) || null,
      height: Number(item.height) || null,
      createdAt: item.createdAt || raw.createdAt || '',
    }));
  if (levels.length === 0) return null;
  return {
    hash: raw.hash,
    mime: raw.mime,
    width: Number(raw.width) || levels[0].width || null,
    height: Number(raw.height) || levels[0].height || null,
    size: Number(raw.size) || levels[0].size || 0,
    createdAt: raw.createdAt || levels[0].createdAt || '',
    levels,
  };
}

async function readAssetMeta(hash) {
  if (!hash) return null;
  if (await assetsUseBackend()) {
    try {
      const res = await fetch(apiBase() + '/api/assets/' + encodeURIComponent(hash) + '/meta');
      if (!res.ok) return null;
      const data = await res.json();
      return normalizeMeta(data && data.meta);
    } catch {
      return null;
    }
  }
  const cached = await idbGet(metaKey(hash));
  return cached && cached.meta ? normalizeMeta(cached.meta) : null;
}

async function readAssetLevel(hash, level = 'master') {
  if (!hash) return null;
  if (await assetsUseBackend()) {
    try {
      const res = await fetch(apiBase() + '/api/assets/' + encodeURIComponent(hash) + '/' + encodeURIComponent(level));
      if (!res.ok) return null;
      const blob = await res.blob();
      const mime = blob.type || res.headers.get('content-type') || 'application/octet-stream';
      return { blob, mime };
    } catch {
      return null;
    }
  }
  const cached = await idbGet(levelKey(hash, level));
  if (!cached || !cached.blob) return null;
  return { blob: cached.blob, mime: cached.mime || cached.blob.type || 'application/octet-stream' };
}

function chooseAssetLevel(meta, targetPx) {
  const levels = meta && Array.isArray(meta.levels) ? meta.levels : [];
  if (levels.length === 0) return 'master';
  const target = Math.max(1, Number(targetPx) || 0);
  const sorted = levels
    .filter((item) => item && item.level)
    .slice()
    .sort((a, b) => (Number(a.width) || 0) - (Number(b.width) || 0));
  const fit = sorted.find((item) => (Number(item.width) || Infinity) >= target);
  return fit ? fit.level : sorted[sorted.length - 1].level;
}

async function uploadLevel(hash, level, record) {
  const res = await fetch(apiBase() + '/api/assets/' + encodeURIComponent(hash) + '/' + encodeURIComponent(level), {
    method: 'PUT',
    headers: {
      'Content-Type': record.mime || 'application/octet-stream',
      'X-Image-Width': String(record.width || ''),
      'X-Image-Height': String(record.height || ''),
    },
    body: record.blob,
  });
  if (!res.ok) throw new Error('asset-level-upload-failed');
  return res.json();
}

async function uploadAsset(hash, master, levels) {
  try {
    const masterRes = await fetch(apiBase() + '/api/assets', {
      method: 'POST',
      headers: {
        'Content-Type': master.mime || 'application/octet-stream',
        'X-Image-Width': String(master.width || ''),
        'X-Image-Height': String(master.height || ''),
      },
      body: master.blob,
    });
    if (!masterRes.ok) return false;
    for (const level of levels) await uploadLevel(hash, level.level, level);
    return true;
  } catch {
    return false;
  }
}

/**
 * 导入一张图片，生成 master/LOD 并缓存/上传。
 * @param {File|Blob} file
 * @param {{name?:string, onProgress?:(stage:string, value:number)=>void}} [options]
 */
export async function importTextureAsset(file, options = {}) {
  const decoded = await decodeImage(file);
  try {
    const totalMax = Math.max(decoded.width, decoded.height);
    const masterSize = fitSize(decoded.width, decoded.height, Math.min(MAX_MASTER_EDGE, totalMax));
    options.onProgress && options.onProgress('master', 0.1);
    const master = await renderLevel(decoded, masterSize.width, masterSize.height, file.type);
    const hash = await sha256(master.blob);
    options.onProgress && options.onProgress('lod', 0.3);
    const levels = [];
    for (let i = 0; i < RENDER_LEVELS.length; i += 1) {
      const target = RENDER_LEVELS[i];
      if (target >= Math.max(master.width, master.height)) continue;
      const size = fitSize(master.width, master.height, target);
      const level = await renderLevel(decoded, size.width, size.height, file.type);
      levels.push({ ...level, level: String(target) });
      options.onProgress && options.onProgress('lod', 0.3 + (0.5 * (i + 1)) / RENDER_LEVELS.length);
    }
    const meta = {
      hash,
      mime: master.mime,
      width: master.width,
      height: master.height,
      size: master.blob.size,
      createdAt: new Date().toISOString(),
      levels: [
        { level: 'master', mime: master.mime, size: master.blob.size, width: master.width, height: master.height },
        ...levels.map((item) => ({
          level: item.level,
          mime: item.mime,
          size: item.blob.size,
          width: item.width,
          height: item.height,
        })),
      ],
    };
    const useBackend = await assetsUseBackend();
    if (useBackend) {
      const uploaded = await uploadAsset(hash, master, levels);
      if (!uploaded) throw new Error('asset-upload-failed');
      options.onProgress && options.onProgress('done', 1);
      return { hash, meta: normalizeMeta(meta), width: master.width, height: master.height, uploaded: true };
    }
    // 仅单页版/无后端时使用浏览器 IndexedDB；4333 后端模式不会走到这里。
    await idbPut({ key: metaKey(hash), kind: 'meta', hash, meta });
    await idbPut({ key: levelKey(hash, 'master'), kind: 'level', hash, level: 'master', blob: master.blob, mime: master.mime });
    for (const level of levels) {
      await idbPut({
        key: levelKey(hash, level.level),
        kind: 'level',
        hash,
        level: level.level,
        blob: level.blob,
        mime: level.mime,
      });
    }
    options.onProgress && options.onProgress('done', 1);
    return { hash, meta: normalizeMeta(meta), width: master.width, height: master.height, uploaded: false };
  } finally {
    if (decoded.close) decoded.close();
  }
}

export async function loadTextureAssetMeta(hash) {
  return readAssetMeta(hash);
}

export async function loadTextureAssetLevel(hash, level = 'master') {
  return readAssetLevel(hash, level);
}

export async function textureAssetObjectUrl(hash, level = 'master') {
  const record = await readAssetLevel(hash, level);
  if (!record) return null;
  const url = URL.createObjectURL(record.blob);
  return { url, mime: record.mime, revoke: () => URL.revokeObjectURL(url) };
}

export async function deleteTextureAssetCache(hash) {
  if (await assetsUseBackend()) return false;
  return idbDelete(hash);
}

export { chooseAssetLevel, normalizeMeta as normalizeAssetMeta, sha256 as assetSha256 };

/**
 * 读取一个资产的全部可用 level（master + 已有 LOD），供 .fdm 导出使用。
 * 返回 null 表示 master/meta 缺失；缺失的 LOD 会被跳过，不阻塞导出。
 */
export async function readAssetBundle(hash) {
  if (!hash) return null;
  const meta = await readAssetMeta(hash);
  if (!meta || !Array.isArray(meta.levels)) return null;
  const levels = [];
  for (const item of meta.levels) {
    const rec = await readAssetLevel(hash, item.level);
    if (!rec || !rec.blob) {
      if (item.level === 'master') return null;
      continue;
    }
    levels.push({
      level: String(item.level),
      blob: rec.blob,
      mime: rec.mime || item.mime || meta.mime || 'application/octet-stream',
      width: item.width ?? meta.width ?? null,
      height: item.height ?? meta.height ?? null,
    });
  }
  if (!levels.some((item) => item.level === 'master')) return null;
  const present = new Set(levels.map((item) => item.level));
  return {
    hash,
    meta: {
      ...meta,
      levels: meta.levels.filter((item) => present.has(String(item.level))),
    },
    levels,
  };
}

/**
 * 按原 hash 写入资产，不重新编码、不改 hash。
 * - 已有相同 hash 的完整 meta 时直接跳过；
 * - 后端：POST master（原 hash 必须一致）→ PUT 各 LOD；
 * - IndexedDB：level 先写、meta 最后写。
 */
export async function writeAssetBundle(bundle) {
  const hash = String((bundle && (bundle.hash || (bundle.meta && bundle.meta.hash))) || '');
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('bad-asset-hash');
  const levels = Array.isArray(bundle && bundle.levels) ? bundle.levels : [];
  const master = levels.find((item) => item && item.level === 'master' && item.blob);
  if (!master) throw new Error('missing-master');
  for (const item of levels) {
    if (!item || !item.blob) throw new Error('bad-asset-level');
    if (item.blob.size > MAX_INPUT_BYTES) throw new Error('asset-too-large');
    if (!/^image\/(png|jpeg|webp)$/.test(String(item.mime || item.blob.type || ''))) {
      throw new Error('bad-asset-mime');
    }
  }
  const existing = await readAssetMeta(hash);
  let needWrite = levels;
  let repaired = false;
  if (existing) {
    // meta 存在不等于资产完整：必须逐项确认每个 level 都能读出来，
    // 且 meta 里确实声明了它；否则只补缺失 level，最后再写 meta。
    const declared = new Set(
      (Array.isArray(existing.levels) ? existing.levels : []).map((item) => String(item.level)),
    );
    const missing = [];
    for (const item of levels) {
      const level = String(item.level);
      const record = await readAssetLevel(hash, level);
      if (!record || !declared.has(level)) missing.push(item);
    }
    if (missing.length === 0) return { written: false, existing: true, hash };
    needWrite = missing;
    repaired = true;
  }
  const normalizedLevels = levels.map((item) => ({
    level: String(item.level),
    mime: String(item.mime || item.blob.type || 'application/octet-stream'),
    size: item.blob.size,
    width: Number(item.width) || null,
    height: Number(item.height) || null,
    createdAt: item.createdAt || new Date().toISOString(),
  }));
  const meta = normalizeMeta({
    ...(bundle.meta || {}),
    hash,
    mime: master.mime || master.blob.type || 'image/webp',
    width: Number(master.width) || null,
    height: Number(master.height) || null,
    size: master.blob.size,
    levels: normalizedLevels,
  });
  if (!meta) throw new Error('bad-asset-meta');
  if (await assetsUseBackend()) {
    if (existing) {
      // 已有 meta 时不重复 POST master（服务端会因 meta 存在而跳过），
      // 直接用 PUT 补缺失 level；master 缺失也走 PUT。
      for (const item of needWrite) {
        await uploadLevel(hash, item.level, {
          blob: item.blob,
          mime: item.mime || item.blob.type || 'application/octet-stream',
          width: item.width,
          height: item.height,
        });
      }
      return { written: true, repaired: true, existing: true, hash };
    }
    const res = await fetch(apiBase() + '/api/assets', {
      method: 'POST',
      headers: {
        'Content-Type': meta.mime || 'application/octet-stream',
        'X-Image-Width': String(meta.width || ''),
        'X-Image-Height': String(meta.height || ''),
      },
      body: master.blob,
    });
    if (!res.ok) throw new Error('asset-upload-failed');
    const data = await res.json();
    if (!data || data.hash !== hash) throw new Error('asset-hash-mismatch');
    for (const item of levels) {
      if (item.level === 'master') continue;
      await uploadLevel(hash, item.level, {
        blob: item.blob,
        mime: item.mime || item.blob.type || 'application/octet-stream',
        width: item.width,
        height: item.height,
      });
    }
    return { written: true, existing: false, hash };
  }
  for (const item of needWrite) {
    const ok = await idbPut({
      key: levelKey(hash, item.level),
      kind: 'level',
      hash,
      level: item.level,
      blob: item.blob,
      mime: item.mime || item.blob.type || 'application/octet-stream',
    });
    if (!ok) throw new Error('asset-cache-write-failed');
  }
  const ok = await idbPut({ key: metaKey(hash), kind: 'meta', hash, meta });
  if (!ok) throw new Error('asset-cache-write-failed');
  return { written: true, repaired, existing: !!existing, hash };
}
