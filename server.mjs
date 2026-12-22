/**
 * 折的猫（Foldemore / FDM）— 本机静态服务 + 磁盘项目服务。
 *
 * 用法：node server.mjs [--port 4333] [--host 127.0.0.1] [--data-dir <dir>]
 * 环境变量：PORT / HOST / PAPER_FOLD_DATA_DIR
 *
 * 数据目录结构：
 *   data/projects/<id>/project.json
 *   data/projects/<id>/revisions/<revision>.json
 *   data/assets/<sha256>/...
 *
 * 本地版只监听回环地址；未来可执行包内嵌同一套 API，云版复用契约。
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, writeFile, mkdir, readdir, rm, stat, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'standalone');
const appRoot = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function resolveFfmpegPath() {
  if (typeof process.env.FFMPEG_PATH === 'string' && process.env.FFMPEG_PATH.trim()) return process.env.FFMPEG_PATH.trim();
  try {
    const install = require('@ffmpeg-installer/ffmpeg');
    if (install && typeof install.path === 'string' && install.path) return install.path;
  } catch {
    /* 没有平台 ffmpeg 包时退回系统 PATH。 */
  }
  return 'ffmpeg';
}
const ffmpegPath = resolveFfmpegPath();
let ffmpegProbePromise = null;

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const port = Number(argValue('--port') || process.env.PORT || 4333);
const host = argValue('--host') || process.env.HOST || '127.0.0.1';
// 默认使用代码目录下固定的 data/；这是磁盘上的唯一权威项目目录。
// 如需迁移/备份，可显式传 --data-dir 或 PAPER_FOLD_DATA_DIR。
const dataDir = path.resolve(
  argValue('--data-dir') || process.env.PAPER_FOLD_DATA_DIR || path.join(appRoot, 'data'),
);
const activeProjectFile = path.join(dataDir, 'active-project.json');
const pkg = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const projectsDir = path.join(dataDir, 'projects');
const assetsDir = path.join(dataDir, 'assets');
const REVISION_LIMIT = 50;
const MAX_JSON_BODY = 32 * 1024 * 1024;
const MAX_VIDEO_UPLOAD = 512 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = String(text);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function isSafeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id) && id !== '.' && id !== '..';
}

function isSafeLevel(level) {
  return typeof level === 'string' && /^(master|[A-Za-z0-9._-]{1,64})$/.test(level);
}

function projectDir(id) {
  return path.join(projectsDir, id);
}

function projectFile(id) {
  return path.join(projectDir(id), 'project.json');
}

function revisionDir(id) {
  return path.join(projectDir(id), 'revisions');
}

function revisionFile(id, revision) {
  return path.join(revisionDir(id), String(revision) + '.json');
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function atomicWrite(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  await writeFile(tmp, data);
  await rename(tmp, file);
}

async function readBody(req, limit = MAX_JSON_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error('body-too-large');
      err.code = 'body-too-large';
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req, limit) {
  const buf = await readBody(req, limit);
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    const err = new Error('bad-json');
    err.code = 'bad-json';
    throw err;
  }
}

function normalizeProjectName(name, fallback = '未命名项目') {
  const text = typeof name === 'string' ? name.trim() : '';
  return (text || fallback).slice(0, 200);
}

function normalizeData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    const err = new Error('bad-data');
    err.code = 'bad-data';
    throw err;
  }
  return data;
}

function projectMeta(doc) {
  return {
    id: doc.id,
    name: doc.name,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    lastOpenedAt: doc.lastOpenedAt || null,
    revision: doc.revision,
    schemaVersion: doc.schemaVersion,
  };
}

async function readActiveProjectId() {
  const doc = await readJson(activeProjectFile);
  return doc && isSafeId(doc.id) ? doc.id : null;
}

async function writeActiveProjectId(id) {
  if (!isSafeId(id)) return false;
  await atomicWrite(activeProjectFile, JSON.stringify({ id, updatedAt: new Date().toISOString() }));
  return true;
}

async function listProjects() {
  let entries = [];
  try {
    entries = await readdir(projectsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
    const doc = await readJson(projectFile(entry.name));
    if (doc && doc.id === entry.name) out.push(projectMeta(doc));
  }
  out.sort((a, b) => String(b.lastOpenedAt || b.updatedAt).localeCompare(String(a.lastOpenedAt || a.updatedAt)));
  return out;
}

async function loadProject(id) {
  if (!isSafeId(id)) return null;
  const doc = await readJson(projectFile(id));
  if (!doc || doc.id !== id) return null;
  return doc;
}

async function writeRevision(doc) {
  await atomicWrite(revisionFile(doc.id, doc.revision), JSON.stringify(doc));
  await pruneRevisions(doc.id, doc.revision);
}

async function pruneRevisions(id, keep) {
  const dir = revisionDir(id);
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    return;
  }
  const revisions = files
    .map((name) => (/^(\d+)\.json$/.test(name) ? Number(RegExp.$1) : null))
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => b - a);
  for (const rev of revisions) {
    if (rev === keep || rev > keep - REVISION_LIMIT) continue;
    await rm(path.join(dir, rev + '.json'), { force: true }).catch(() => {});
  }
}

async function createProject(body) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const doc = {
    schemaVersion: 1,
    id,
    name: normalizeProjectName(body && body.name),
    createdAt: now,
    updatedAt: now,
    revision: 1,
    data: normalizeData(body && body.data),
  };
  await writeRevision(doc);
  await atomicWrite(projectFile(id), JSON.stringify(doc));
  return doc;
}

async function updateProject(id, body) {
  const current = await loadProject(id);
  if (!current) return { error: 'not-found' };
  const baseRevision = Number(body && body.baseRevision);
  if (Number.isInteger(baseRevision) && baseRevision !== current.revision) {
    return { error: 'conflict', current: projectMeta(current) };
  }
  const doc = {
    ...current,
    name: body && body.name !== undefined ? normalizeProjectName(body.name, current.name) : current.name,
    updatedAt: new Date().toISOString(),
    revision: current.revision + 1,
    data: body && body.data !== undefined ? normalizeData(body.data) : current.data,
  };
  await writeRevision(doc);
  await atomicWrite(projectFile(id), JSON.stringify(doc));
  return { doc };
}

async function listRevisions(id) {
  let files = [];
  try {
    files = await readdir(revisionDir(id));
  } catch {
    return [];
  }
  return files
    .map((name) => (/^(\d+)\.json$/.test(name) ? Number(RegExp.$1) : null))
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => b - a)
    .map((revision) => ({ revision }));
}

async function readRevision(id, revision) {
  if (!isSafeId(id) || !Number.isInteger(Number(revision))) return null;
  const doc = await readJson(revisionFile(id, Number(revision)));
  return doc && doc.id === id ? doc : null;
}

async function probeFfmpeg() {
  if (ffmpegProbePromise) return ffmpegProbePromise;
  ffmpegProbePromise = new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    let child = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    try {
      child = spawn(ffmpegPath, ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ available: false, reason: 'spawn-failed', message: error && error.message ? error.message : String(error) });
      return;
    }
    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
      finish({ available: false, reason: 'probe-timeout' });
    }, 8000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 2000000) stdout = stdout.slice(-2000000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (error) => {
      finish({ available: false, reason: 'spawn-failed', message: error && error.message ? error.message : String(error) });
    });
    child.on('close', (code) => {
      const hasX264 = code === 0 && /(?:^|\s)libx264(?:\s|$)/m.test(stdout);
      finish({
        available: code === 0 && hasX264,
        encoder: hasX264 ? 'libx264' : null,
        reason: code !== 0 ? 'ffmpeg-failed' : (hasX264 ? null : 'libx264-missing'),
        ...(code !== 0 && stderr ? { message: stderr.trim().slice(-1000) } : {}),
      });
    });
  });
  return ffmpegProbePromise;
}

function runFfmpegTranscode(input, output, res) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', input,
        '-an',
        '-vf', 'scale=ceil(iw/2)*2:ceil(ih/2)*2:flags=lanczos',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        output,
      ], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      reject(Object.assign(new Error('ffmpeg-spawn-failed'), { code: 'ffmpeg-spawn', cause: error }));
      return;
    }
    let stderr = '';
    let settled = false;
    const onResponseClose = () => {
      if (!res.writableEnded) {
        try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
      }
    };
    res.once('close', onResponseClose);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      res.off('close', onResponseClose);
      if (error) reject(error);
      else resolve();
    };
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', (error) => finish(Object.assign(new Error('ffmpeg-spawn-failed'), { code: 'ffmpeg-spawn', cause: error })));
    child.on('close', (code) => {
      if (code === 0) finish();
      else finish(Object.assign(new Error(stderr.trim() || 'ffmpeg-failed'), { code: 'ffmpeg-failed' }));
    });
  });
}

async function handleTranscodeMp4(req, res) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('video/webm')) {
    sendJson(res, 415, { error: 'unsupported-media-type' });
    return;
  }
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > MAX_VIDEO_UPLOAD) {
    sendJson(res, 413, { error: 'body-too-large' });
    return;
  }
  const capability = await probeFfmpeg();
  if (!capability.available) {
    sendJson(res, 503, { error: 'ffmpeg-unavailable', reason: capability.reason || 'unavailable' });
    return;
  }
  const tmpDir = path.join(dataDir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const token = crypto.randomUUID();
  const input = path.join(tmpDir, `video-${token}.webm`);
  const output = path.join(tmpDir, `video-${token}.mp4`);
  try {
    let received = 0;
    const counter = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        if (received > MAX_VIDEO_UPLOAD) {
          const error = new Error('body-too-large');
          error.code = 'body-too-large';
          callback(error);
          return;
        }
        callback(null, chunk);
      },
    });
    await pipeline(req, counter, createWriteStream(input));
    if (received === 0) {
      sendJson(res, 400, { error: 'empty-video' });
      return;
    }
    await runFfmpegTranscode(input, output, res);
    const body = await readFile(output);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'attachment; filename="install-guide.mp4"',
    });
    res.end(body);
  } catch (error) {
    const code = error && error.code;
    if (res.headersSent) {
      try { res.destroy(); } catch { /* 忽略 */ }
      return;
    }
    if (code === 'body-too-large') {
      sendJson(res, 413, { error: 'body-too-large' });
      return;
    }
    console.error('[paper-fold] 本机 MP4 转码失败：', error && error.message ? error.message : error);
    sendJson(res, 500, { error: 'transcode-failed', message: error && error.message ? String(error.message).slice(0, 1000) : 'transcode-failed' });
  } finally {
    await rm(input, { force: true }).catch(() => {});
    await rm(output, { force: true }).catch(() => {});
  }
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (pathname === '/api/health' && (method === 'GET' || method === 'HEAD')) {
    sendJson(res, 200, { ok: true, dataDir, version: VERSION });
    return true;
  }

  if (pathname === '/api/video/capabilities' && method === 'GET') {
    const capability = await probeFfmpeg();
    sendJson(res, 200, { available: capability.available === true, encoder: capability.encoder || null });
    return true;
  }

  if (pathname === '/api/video/transcode-mp4' && method === 'POST') {
    await handleTranscodeMp4(req, res);
    return true;
  }

  if (pathname === '/api/projects' && method === 'GET') {
    sendJson(res, 200, { projects: await listProjects() });
    return true;
  }

  if (pathname === '/api/active' && method === 'GET') {
    const id = await readActiveProjectId();
    const doc = id ? await loadProject(id) : null;
    sendJson(res, 200, { id: doc ? doc.id : null });
    return true;
  }

  if (pathname === '/api/active' && method === 'POST') {
    const body = await readJsonBody(req);
    const id = body && typeof body.id === 'string' ? body.id : '';
    const doc = await loadProject(id);
    if (!doc) sendJson(res, 404, { error: 'not-found' });
    else {
      // 最近项目按“打开或保存”排序；打开只更新元数据，不增加 revision。
      doc.lastOpenedAt = new Date().toISOString();
      await atomicWrite(projectFile(id), JSON.stringify(doc));
      await writeActiveProjectId(id);
      sendJson(res, 200, { id });
    }
    return true;
  }

  if (pathname === '/api/projects' && method === 'POST') {
    const body = await readJsonBody(req);
    const doc = await createProject(body);
    await writeActiveProjectId(doc.id);
    sendJson(res, 201, { project: doc });
    return true;
  }

  const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch) {
    const id = decodeURIComponent(projectMatch[1]);
    if (method === 'GET') {
      const doc = await loadProject(id);
      if (!doc) sendJson(res, 404, { error: 'not-found' });
      else sendJson(res, 200, { project: doc });
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const result = await updateProject(id, body);
      if (result.error === 'not-found') sendJson(res, 404, { error: 'not-found' });
      else if (result.error === 'conflict') sendJson(res, 409, { error: 'conflict', current: result.current });
      else sendJson(res, 200, { project: result.doc });
      return true;
    }
    if (method === 'DELETE') {
      if (!isSafeId(id)) sendJson(res, 400, { error: 'bad-id' });
      else {
        await rm(projectDir(id), { recursive: true, force: true });
        if ((await readActiveProjectId()) === id) {
          await rm(activeProjectFile, { force: true }).catch(() => {});
        }
        sendJson(res, 200, { ok: true });
      }
      return true;
    }
  }

  const revisionsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/revisions$/);
  if (revisionsMatch && method === 'GET') {
    const id = decodeURIComponent(revisionsMatch[1]);
    if (!(await loadProject(id))) sendJson(res, 404, { error: 'not-found' });
    else sendJson(res, 200, { revisions: await listRevisions(id) });
    return true;
  }

  const revisionMatch = pathname.match(/^\/api\/projects\/([^/]+)\/revisions\/(\d+)$/);
  if (revisionMatch && method === 'GET') {
    const id = decodeURIComponent(revisionMatch[1]);
    const doc = await readRevision(id, Number(revisionMatch[2]));
    if (!doc) sendJson(res, 404, { error: 'not-found' });
    else sendJson(res, 200, { project: doc });
    return true;
  }

  // 资产：master + LOD 级别，内容按 sha256 寻址；LOD 由客户端生成后 PUT。
  if (pathname === '/api/assets' && method === 'POST') {
    const buf = await readBody(req, 64 * 1024 * 1024);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const dir = path.join(assetsDir, hash);
    const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0];
    const width = Number(req.headers['x-image-width']) || null;
    const height = Number(req.headers['x-image-height']) || null;
    const existing = await readJson(path.join(dir, 'meta.json'), null);
    if (existing && existing.levels && existing.levels.master) {
      sendJson(res, 200, { hash, meta: existing });
      return true;
    }
    await atomicWrite(path.join(dir, 'master.bin'), buf);
    const meta = {
      hash,
      mime,
      size: buf.length,
      createdAt: new Date().toISOString(),
      levels: {
        master: { level: 'master', mime, size: buf.length, width, height, createdAt: new Date().toISOString() },
      },
    };
    await atomicWrite(path.join(dir, 'meta.json'), JSON.stringify(meta));
    sendJson(res, 201, { hash, meta });
    return true;
  }

  const assetLevelMatch = pathname.match(/^\/api\/assets\/([a-f0-9]{64})\/([A-Za-z0-9._-]+)$/);
  if (assetLevelMatch && method === 'PUT') {
    const hash = assetLevelMatch[1];
    const level = assetLevelMatch[2];
    if (!isSafeLevel(level)) {
      sendJson(res, 400, { error: 'bad-level' });
      return true;
    }
    const buf = await readBody(req, 64 * 1024 * 1024);
    const dir = path.join(assetsDir, hash);
    const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0];
    const width = Number(req.headers['x-image-width']) || null;
    const height = Number(req.headers['x-image-height']) || null;
    await atomicWrite(path.join(dir, level + '.bin'), buf);
    const meta = await readJson(path.join(dir, 'meta.json'), {
      hash,
      mime,
      size: 0,
      createdAt: new Date().toISOString(),
      levels: {},
    });
    if (!meta.levels || typeof meta.levels !== 'object') meta.levels = {};
    meta.levels[level] = {
      level,
      mime,
      size: buf.length,
      width,
      height,
      createdAt: new Date().toISOString(),
    };
    await atomicWrite(path.join(dir, 'meta.json'), JSON.stringify(meta));
    sendJson(res, 200, { hash, level, meta });
    return true;
  }

  const assetMetaMatch = pathname.match(/^\/api\/assets\/([a-f0-9]{64})\/meta$/);
  if (assetMetaMatch && method === 'GET') {
    const meta = await readJson(path.join(assetsDir, assetMetaMatch[1], 'meta.json'), null);
    if (!meta) sendJson(res, 404, { error: 'asset-not-found' });
    else sendJson(res, 200, { meta });
    return true;
  }

  if (assetLevelMatch && method === 'GET') {
    const hash = assetLevelMatch[1];
    const level = assetLevelMatch[2];
    if (!isSafeLevel(level)) {
      sendText(res, 400, 'Bad asset level');
      return true;
    }
    try {
      const dir = path.join(assetsDir, hash);
      const meta = await readJson(path.join(dir, 'meta.json'), {});
      const levelMeta = meta && meta.levels ? meta.levels[level] : null;
      const file = path.join(dir, level + '.bin');
      const info = await stat(file);
      res.writeHead(200, {
        'Content-Type': (levelMeta && levelMeta.mime) || meta.mime || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      if (method === 'HEAD') res.end();
      else res.end(await readFile(file));
    } catch {
      sendJson(res, 404, { error: 'asset-not-found' });
    }
    return true;
  }

  const assetDeleteMatch = pathname.match(/^\/api\/assets\/([a-f0-9]{64})$/);
  if (assetDeleteMatch && method === 'DELETE') {
    await rm(path.join(assetsDir, assetDeleteMatch[1]), { recursive: true, force: true });
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

function resolvePath(urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(urlPath, 'http://localhost').pathname);
  } catch {
    return null;
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const filePath = path.resolve(root, '.' + pathname);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) return null;
  return filePath;
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  const filePath = resolvePath(req.url || '/');
  if (!filePath) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(body);
  } catch {
    sendText(res, 404, 'Not Found: ' + (req.url || '/'));
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'false');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Image-Width, X-Image-Height');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  try {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) sendJson(res, 404, { error: 'not-found' });
      return;
    }
    await serveStatic(req, res, url);
  } catch (error) {
    const code = error && error.code;
    if (code === 'bad-json' || code === 'bad-data') {
      sendJson(res, 400, { error: code });
      return;
    }
    if (code === 'body-too-large') {
      sendJson(res, 413, { error: 'body-too-large' });
      return;
    }
    console.error('[paper-fold] 请求失败：', error && error.stack ? error.stack : error);
    sendJson(res, 500, { error: 'internal-error' });
  }
});

server.on('error', (error) => {
  console.error('[paper-fold] 服务器启动失败：', error && error.message ? error.message : error);
  process.exitCode = 1;
});

await mkdir(projectsDir, { recursive: true });
await mkdir(assetsDir, { recursive: true });

server.listen(port, host, () => {
  const actualPort = server.address() && typeof server.address() === 'object' ? server.address().port : port;
  console.log(`[fdm] 折的猫 v${VERSION} 已启动： http://localhost:${actualPort}/`);
  console.log(`[paper-fold] 静态目录： ${root}`);
  console.log(`[paper-fold] 数据目录： ${dataDir}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
