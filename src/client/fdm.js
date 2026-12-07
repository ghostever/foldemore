/**
 * Foldemore `.fdm` 项目包：本地可迁移的 ZIP（项目 + 贴图资产）。
 *
 * 这个模块不直接操作 DOM；资产读写通过注入的函数完成，便于 Node 测试。
 */
import { unzip, zip, strFromU8, strToU8 } from 'fflate';
import { deserializeState, serializeState, STORAGE_VERSION } from '../core/model.js';
import { readAssetBundle, writeAssetBundle } from './texture-assets.js';

export const FDM_FORMAT = 'foldemore.fdm';
export const FDM_FORMAT_VERSION = 1;
export const FDM_LIMITS = Object.freeze({
  maxEntries: 2000,
  maxTotalBytes: 512 * 1024 * 1024,
  maxAssetBytes: 64 * 1024 * 1024,
});

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MIME_EXT = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' });
const HASH_RE = /^[a-f0-9]{64}$/;
const LEVEL_RE = /^(master|[0-9]+)$/;

export class FdmError extends Error {
  constructor(code, message, details = null) {
    super(message || code);
    this.name = 'FdmError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) {
  throw new FdmError(code, message, details);
}

function extForMime(mime) {
  return MIME_EXT[String(mime || '').toLowerCase()] || null;
}

function assetPath(hash, level, mime) {
  const ext = extForMime(mime);
  if (!ext) return null;
  return 'assets/' + hash + '/' + level + '.' + ext;
}

function isAllowedPath(path) {
  if (path === 'manifest.json' || path === 'project.json' || path === 'assets/index.json') return true;
  if (typeof path !== 'string' || path.includes('\\') || path.startsWith('/') || path.includes('../')) return false;
  const match = path.match(/^assets\/([a-f0-9]{64})\/(master|[0-9]+)\.(png|jpg|jpeg|webp)$/);
  return !!match;
}

/** 从项目 state 收集所有被引用的贴图 hash（全局 texture 与未来 parts[*].texture 都兼容）。 */
export function collectAssetIds(state) {
  const out = new Set();
  const addFace = (face) => {
    if (face && typeof face.assetId === 'string' && face.assetId) out.add(face.assetId);
  };
  addFace(state && state.texture && state.texture.faces && state.texture.faces.a);
  addFace(state && state.texture && state.texture.faces && state.texture.faces.b);
  const parts = state && state.parts && typeof state.parts === 'object' ? state.parts : {};
  for (const part of Object.values(parts)) {
    addFace(part && part.texture && part.texture.faces && part.texture.faces.a);
    addFace(part && part.texture && part.texture.faces && part.texture.faces.b);
  }
  return [...out];
}

async function sha256Bytes(bytes) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) throw new FdmError('crypto-unavailable', 'SHA-256 不可用');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function zipAsync(entries) {
  return new Promise((resolve, reject) => {
    zip(entries, { level: 6 }, (err, data) => (err ? reject(err) : resolve(data)));
  });
}

function unzipAsync(bytes, limits) {
  return new Promise((resolve, reject) => {
    let invalid = null;
    let count = 0;
    let total = 0;
    unzip(
      bytes,
      {
        filter: (file) => {
          count += 1;
          if (count > limits.maxEntries) {
            invalid = new FdmError('too-large', '文件条目过多');
            return false;
          }
          if (!isAllowedPath(file.name)) {
            invalid = new FdmError('bad-path', '项目包含非法路径：' + file.name, { path: file.name });
            return false;
          }
          const size = Number.isFinite(file.originalSize) ? file.originalSize : file.size;
          total += Number(size) || 0;
          if (total > limits.maxTotalBytes) {
            invalid = new FdmError('too-large', '解压后超过大小上限', { total });
            return false;
          }
          if (Number(size) > limits.maxAssetBytes) {
            invalid = new FdmError('too-large', '单个资产超过大小上限', { path: file.name });
            return false;
          }
          return true;
        },
      },
      (err, data) => {
        if (err) reject(new FdmError('bad-zip', '不是有效的 .fdm/ZIP 文件'));
        else if (invalid) reject(invalid);
        else resolve(data);
      },
    );
  });
}

function readJsonFile(files, path, code) {
  const bytes = files[path];
  if (!bytes) fail(code, '缺少 ' + path, { path });
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    fail(code, path + ' 不是合法 JSON', { path });
  }
}

function metaWithLevels(item, levels) {
  const master = levels.find((level) => level.level === 'master') || null;
  return {
    hash: item.hash,
    mime: item.mime || (master && master.mime) || 'application/octet-stream',
    width: Number(item.width) || (master && master.width) || null,
    height: Number(item.height) || (master && master.height) || null,
    size: Number(item.size) || (master && master.size) || 0,
    createdAt: item.createdAt || new Date().toISOString(),
    levels,
  };
}

/**
 * 导出 .fdm。
 * @param {{state:object,name?:string,appVersion?:string,assetReader?:Function,onProgress?:Function}} options
 * @returns {Promise<{bytes:Uint8Array,filename:string,assetCount:number}>}
 */
export async function exportFdm(options = {}) {
  const state = options.state;
  if (!state || typeof state !== 'object') throw new FdmError('bad-project', '没有可导出的项目');
  const assetReader = typeof options.assetReader === 'function' ? options.assetReader : readAssetBundle;
  const name = String(options.name || '未命名项目').trim() || '未命名项目';
  const hashes = collectAssetIds(state);
  const assets = [];
  const missing = [];
  const entries = {};
  let totalBytes = 0;
  for (let i = 0; i < hashes.length; i += 1) {
    if (options.onProgress) options.onProgress('assets', (i + 1) / hashes.length);
    const bundle = await assetReader(hashes[i]);
    if (!bundle || !bundle.meta || !Array.isArray(bundle.levels)) {
      missing.push(hashes[i]);
      continue;
    }
    const levels = [];
    for (const level of bundle.levels) {
      const bytes = new Uint8Array(await level.blob.arrayBuffer());
      if (bytes.length > FDM_LIMITS.maxAssetBytes) {
        throw new FdmError('too-large', '单个贴图超过 64 MB', { hash: hashes[i] });
      }
      const mime = String(level.mime || level.blob.type || bundle.meta.mime || '');
      const ext = extForMime(mime);
      if (!ext) throw new FdmError('bad-format', '不支持的资产类型：' + mime, { hash: hashes[i] });
      const path = assetPath(hashes[i], level.level, mime);
      if (path) {
        entries[path] = [bytes, { level: 0 }];
        totalBytes += bytes.length;
        levels.push({
          level: String(level.level),
          mime,
          size: bytes.length,
          width: level.width ?? null,
          height: level.height ?? null,
        });
      }
    }
    const master = levels.find((level) => level.level === 'master');
    if (!master) {
      missing.push(hashes[i]);
      continue;
    }
    const masterPath = assetPath(hashes[i], 'master', master.mime);
    const masterBytes = entries[masterPath] ? entries[masterPath][0] : null;
    if (!masterBytes) {
      missing.push(hashes[i]);
      continue;
    }
    const digest = await sha256Bytes(masterBytes);
    if (digest !== hashes[i]) throw new FdmError('hash-mismatch', '贴图 hash 与实际内容不一致', { hash: hashes[i] });
    assets.push({
      hash: hashes[i],
      mime: bundle.meta.mime || master.mime,
      width: bundle.meta.width || master.width || null,
      height: bundle.meta.height || master.height || null,
      size: Number(bundle.meta.size) || master.size || 0,
      createdAt: bundle.meta.createdAt || new Date().toISOString(),
      levels,
    });
  }
  if (missing.length > 0) {
    throw new FdmError('missing-asset', '项目引用了缺失贴图', { hashes: missing });
  }
  const projectData = serializeState(state);
  // 参考图是 session-only dataURL，不进入 .fdm；栅格参考的 meta 也一起清掉。
  projectData.referenceImage = null;
  if (projectData.referenceMeta && projectData.referenceMeta.kind !== 'svg') projectData.referenceMeta = null;
  const manifest = {
    format: FDM_FORMAT,
    formatVersion: FDM_FORMAT_VERSION,
    appVersion: String(options.appVersion || ''),
    createdAt: new Date().toISOString(),
    project: { name },
    stateVersion: STORAGE_VERSION,
    assets: { count: assets.length, totalBytes },
  };
  entries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  entries['project.json'] = strToU8(JSON.stringify(projectData));
  entries['assets/index.json'] = strToU8(JSON.stringify(assets, null, 2));
  const bytes = await zipAsync(entries);
  return { bytes, filename: fdmFileName(name), assetCount: assets.length, manifest };
}

/**
 * 导入 .fdm。
 * @param {{file:Blob|File|Uint8Array,name?:string,assetWriter?:Function,createProject:Function,onProgress?:Function,limits?:object}} options
 */
export async function importFdm(options = {}) {
  const input = options.file;
  if (!input) throw new FdmError('bad-zip', '没有选择 .fdm 文件');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
  const limits = { ...FDM_LIMITS, ...(options.limits || {}) };
  if (bytes.length > limits.maxTotalBytes) throw new FdmError('too-large', '文件超过大小上限');
  const files = await unzipAsync(bytes, limits);
  const manifest = readJsonFile(files, 'manifest.json', 'bad-format');
  if (!manifest || manifest.format !== FDM_FORMAT) throw new FdmError('bad-format', '不是 Foldemore .fdm 文件');
  if (Number(manifest.formatVersion) !== FDM_FORMAT_VERSION) {
    throw new FdmError('bad-version', '这个 .fdm 由不兼容的版本创建', {
      formatVersion: manifest.formatVersion,
      expected: FDM_FORMAT_VERSION,
    });
  }
  if (Number(manifest.stateVersion) !== STORAGE_VERSION) {
    throw new FdmError('bad-version', '项目数据版本不兼容', {
      stateVersion: manifest.stateVersion,
      expected: STORAGE_VERSION,
    });
  }
  const projectData = readJsonFile(files, 'project.json', 'bad-project');
  const state = deserializeState(projectData);
  if (!state) throw new FdmError('bad-project', 'project.json 不是有效的项目数据');
  const index = readJsonFile(files, 'assets/index.json', 'bad-format');
  if (!Array.isArray(index)) throw new FdmError('bad-format', 'assets/index.json 必须是数组');
  const indexed = new Map();
  for (const item of index) {
    if (!item || typeof item !== 'object' || !HASH_RE.test(String(item.hash || ''))) {
      throw new FdmError('bad-format', '资产 hash 不合法');
    }
    if (indexed.has(item.hash)) throw new FdmError('bad-format', '资产 hash 重复', { hash: item.hash });
    if (!ALLOWED_MIME.has(String(item.mime || ''))) throw new FdmError('bad-format', '不支持的资产类型');
    if (!Array.isArray(item.levels) || item.levels.length === 0) {
      throw new FdmError('bad-format', '资产缺少 level', { hash: item.hash });
    }
    const levels = [];
    for (const level of item.levels) {
      if (!level || !LEVEL_RE.test(String(level.level || ''))) {
        throw new FdmError('bad-format', '非法资产 level', { hash: item.hash });
      }
      const mime = String(level.mime || item.mime || '');
      if (!ALLOWED_MIME.has(mime)) throw new FdmError('bad-format', '不支持的资产类型');
      const path = assetPath(item.hash, String(level.level), mime);
      if (!path || !files[path]) {
        throw new FdmError('missing-asset', '缺少资产文件：' + (path || item.hash), { hash: item.hash, path });
      }
      const levelBytes = files[path];
      if (levelBytes.length > limits.maxAssetBytes) throw new FdmError('too-large', '单个资产超过上限');
      if (level.level === 'master') {
        const digest = await sha256Bytes(levelBytes);
        if (digest !== item.hash) throw new FdmError('hash-mismatch', '资产 hash 与内容不一致', { hash: item.hash });
      }
      levels.push({
        level: String(level.level),
        mime,
        blob: new Blob([levelBytes], { type: mime }),
        size: levelBytes.length,
        width: level.width ?? null,
        height: level.height ?? null,
      });
    }
    if (!levels.some((level) => level.level === 'master')) {
      throw new FdmError('missing-asset', '资产缺少 master', { hash: item.hash });
    }
    indexed.set(item.hash, { item, levels });
  }
  const referenced = collectAssetIds(state);
  const missing = referenced.filter((hash) => {
    const entry = indexed.get(hash);
    return !entry || !entry.levels.some((level) => level.level === 'master');
  });
  if (missing.length > 0) throw new FdmError('missing-asset', '项目引用了缺失贴图', { hashes: missing });
  const assetWriter = typeof options.assetWriter === 'function' ? options.assetWriter : writeAssetBundle;
  let written = 0;
  for (const hash of referenced) {
    const entry = indexed.get(hash);
    const meta = metaWithLevels(entry.item, entry.levels.map((level) => ({
      level: level.level,
      mime: level.mime,
      size: level.size,
      width: level.width,
      height: level.height,
    })));
    if (options.onProgress) options.onProgress('assets', (written + 1) / referenced.length);
    const result = await assetWriter({ hash, meta, levels: entry.levels });
    if (result && result.written !== false) written += 1;
  }
  const createProject = options.createProject;
  if (typeof createProject !== 'function') throw new FdmError('project-create-failed', '没有项目创建器');
  const name = String((manifest.project && manifest.project.name) || options.name || '导入的项目').trim() || '导入的项目';
  const project = await createProject(name, projectData);
  return { project, name, assetCount: written, state };
}

export function fdmFileName(name) {
  const safe = String(name || '未命名').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || '未命名';
  const now = new Date();
  const date = String(now.getFullYear()) + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
  const time = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  return 'foldemore-' + safe + '-' + date + '-' + time + '.fdm';
}
