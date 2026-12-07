/**
 * 本地磁盘后端验收：多项目、revision、冲突、资产、重启持久化。
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = await mkdtemp(path.join(os.tmpdir(), 'paper-fold-backend-'));
let child = null;
let base = '';

function start() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['server.mjs', '--port', '0', '--data-dir', tmp], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server timeout: ' + out)), 8000);
    child.stdout.on('data', (buf) => {
      out += buf.toString();
      const match = out.match(/http:\/\/localhost:(\d+)\//);
      if (match && !base) {
        base = `http://127.0.0.1:${match[1]}`;
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (buf) => {
      out += buf.toString();
    });
    child.on('exit', (code) => {
      if (!base) {
        clearTimeout(timer);
        reject(new Error('server exited ' + code + ': ' + out));
      }
    });
  });
}

async function stop() {
  if (!child) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => child.once('exit', resolve));
  child = null;
  base = '';
}

async function api(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

try {
  await start();
  let health = await api('GET', '/api/health');
  assert(health.status === 200 && health.json.ok, 'health failed');
  assert(typeof health.json.version === 'string' && health.json.version.length > 0, 'health version missing');
  assert(health.json.dataDir === tmp, 'health dataDir mismatch');

  let list = await api('GET', '/api/projects');
  assert(list.json.projects.length === 0, 'initial projects not empty');

  const createdA = await api('POST', '/api/projects', { name: '项目 A', data: { version: 1, parts: {} } });
  assert(createdA.status === 201, 'create A failed');
  const idA = createdA.json.project.id;
  assert(createdA.json.project.revision === 1, 'A revision');

  let active = await api('GET', '/api/active');
  assert(active.json.id === idA, 'active should be A after create');

  const createdB = await api('POST', '/api/projects', { name: '项目 B', data: { version: 1, parts: { p1: {} } } });
  const idB = createdB.json.project.id;
  assert(idA !== idB, 'ids should differ');
  active = await api('GET', '/api/active');
  assert(active.json.id === idB, 'active should be B after create');

  active = await api('POST', '/api/active', { id: idA });
  assert(active.status === 200 && active.json.id === idA, 'set active failed');

  list = await api('GET', '/api/projects');
  assert(list.json.projects.length === 2, 'project count');

  const loadedA = await api('GET', `/api/projects/${idA}`);
  assert(loadedA.json.project.data.parts && Object.keys(loadedA.json.project.data.parts).length === 0, 'A data');

  const update = await api('PUT', `/api/projects/${idA}`, {
    baseRevision: 1,
    data: { version: 2, parts: { p1: { id: 'p1' } } },
  });
  assert(update.status === 200 && update.json.project.revision === 2, 'update A failed');

  const conflict = await api('PUT', `/api/projects/${idA}`, {
    baseRevision: 1,
    data: { version: 3, parts: {} },
  });
  assert(conflict.status === 409 && conflict.json.current.revision === 2, 'conflict check');

  const revs = await api('GET', `/api/projects/${idA}/revisions`);
  assert(revs.json.revisions.length === 2, 'revision count');
  const rev1 = await api('GET', `/api/projects/${idA}/revisions/1`);
  assert(rev1.json.project.data.version === 1, 'revision 1 data');
  const rev2 = await api('GET', `/api/projects/${idA}/revisions/2`);
  assert(rev2.json.project.data.version === 2, 'revision 2 data');

  const assets = await fetch(base + '/api/assets', {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', 'X-Image-Width': '10', 'X-Image-Height': '20' },
    body: Buffer.from('fake-png'),
  });
  assert(assets.status === 201, 'asset upload');
  const asset = await assets.json();
  const assetGet = await fetch(base + `/api/assets/${asset.hash}/master`);
  assert(assetGet.status === 200, 'asset read');
  assert((await assetGet.text()) === 'fake-png', 'asset content');

  const levelPut = await fetch(base + `/api/assets/${asset.hash}/512`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/webp', 'X-Image-Width': '5', 'X-Image-Height': '10' },
    body: Buffer.from('fake-webp'),
  });
  assert(levelPut.status === 200, 'asset level put');
  const assetMeta = await fetch(base + `/api/assets/${asset.hash}/meta`);
  const metaJson = await assetMeta.json();
  assert(metaJson.meta.levels.master.size === 8, 'master meta size');
  assert(metaJson.meta.levels['512'].width === 5, 'level meta width');
  const levelGet = await fetch(base + `/api/assets/${asset.hash}/512`);
  assert(levelGet.status === 200 && (await levelGet.text()) === 'fake-webp', 'level content');

  await stop();
  await start();
  active = await api('GET', '/api/active');
  assert(active.json.id === idA, 'active should persist after restart');
  const after = await api('GET', `/api/projects/${idA}`);
  assert(after.status === 200 && after.json.project.data.version === 2, 'persist after restart');
  list = await api('GET', '/api/projects');
  assert(list.json.projects.length === 2, 'projects after restart');

  console.log('后端验收：多项目 / revision / 冲突 / 资产 / 重启持久化 通过');
} finally {
  await stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
