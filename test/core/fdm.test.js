import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8, strFromU8 } from 'fflate';
import { createState, serializeState, deserializeState, STORAGE_VERSION } from '../../src/core/model.js';
import { exportFdm, importFdm, FdmError } from '../../src/client/fdm.js';
import { writeAssetBundle } from '../../src/client/texture-assets.js';

const MIME = 'image/webp';

async function sha(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function makeBundle(bytes, extraLevels = []) {
  const hash = await sha(bytes);
  const levels = [
    {
      level: 'master',
      mime: MIME,
      blob: new Blob([bytes], { type: MIME }),
      width: 4,
      height: 4,
    },
    ...extraLevels.map((level) => ({
      level: level.level,
      mime: MIME,
      blob: new Blob([level.bytes], { type: MIME }),
      width: level.width || 2,
      height: level.height || 2,
    })),
  ];
  return {
    hash,
    meta: {
      hash,
      mime: MIME,
      width: 4,
      height: 4,
      size: bytes.length,
      createdAt: '2026-12-07T00:00:00.000Z',
      levels: levels.map((level) => ({
        level: level.level,
        mime: level.mime,
        size: level.blob.size,
        width: level.width,
        height: level.height,
      })),
    },
    levels,
  };
}

function stateWithFaces(aHash, bHash = null) {
  const state = createState();
  if (aHash) {
    state.texture.faces.a = {
      ...state.texture.faces.a,
      assetId: aHash,
      imageWidth: 4,
      imageHeight: 4,
    };
  }
  if (bHash) {
    state.texture.faces.b = {
      ...state.texture.faces.b,
      assetId: bHash,
      imageWidth: 4,
      imageHeight: 4,
    };
  }
  return state;
}

function makeProjectData(state) {
  return serializeState(state);
}

function zipFiles(entries) {
  return zipSync(entries);
}

function baseEntries(projectData, index = [], manifest = {}) {
  return {
    'manifest.json': strToU8(JSON.stringify({
      format: 'foldemore.fdm',
      formatVersion: 1,
      appVersion: 'test',
      createdAt: '2026-12-07T00:00:00.000Z',
      project: { name: '测试项目' },
      stateVersion: STORAGE_VERSION,
      assets: { count: index.length },
      ...manifest,
    })),
    'project.json': strToU8(JSON.stringify(projectData)),
    'assets/index.json': strToU8(JSON.stringify(index)),
  };
}

async function fileFrom(bytes) {
  return new Blob([bytes], { type: 'application/zip' });
}

const writer = () => {
  const written = new Map();
  return {
    written,
    write: async (bundle) => {
      written.set(bundle.hash, bundle);
      return { written: true };
    },
  };
};

const creator = () => {
  let n = 0;
  return async (name, data) => {
    n += 1;
    return { id: 'new-' + n, name, data };
  };
};

test('空项目 .fdm round-trip', async () => {
  const state = createState();
  const result = await exportFdm({ state, name: '空项目', appVersion: 'test' });
  assert.ok(result.bytes.length > 0);
  assert.equal(result.assetCount, 0);
  const store = writer();
  const imported = await importFdm({
    file: await fileFrom(result.bytes),
    assetWriter: store.write,
    createProject: creator(),
  });
  assert.equal(imported.assetCount, 0);
  assert.ok(imported.state);
  assert.equal(imported.state.drawContours.length, 0);
});

test('单贴图 master+lod round-trip 保持 hash/meta/level', async () => {
  const master = new Uint8Array([1, 2, 3, 4, 5]);
  const bundle = await makeBundle(master, [{ level: '1024', bytes: new Uint8Array([9, 8, 7]) }]);
  const state = stateWithFaces(bundle.hash);
  const result = await exportFdm({ state, name: '带贴图', assetReader: async () => bundle });
  assert.equal(result.assetCount, 1);
  const store = writer();
  const imported = await importFdm({
    file: await fileFrom(result.bytes),
    assetWriter: store.write,
    createProject: creator(),
  });
  assert.equal(imported.assetCount, 1);
  const written = store.written.get(bundle.hash);
  assert.ok(written, '写入了资产');
  assert.deepEqual(written.levels.map((level) => level.level).sort(), ['1024', 'master']);
  assert.equal(await sha(new Uint8Array(await written.levels.find((l) => l.level === 'master').blob.arrayBuffer())), bundle.hash);
  assert.equal(imported.state.texture.faces.a.assetId, bundle.hash);
});

test('A/B 两面不同贴图', async () => {
  const a = await makeBundle(new Uint8Array([1, 1, 1]));
  const b = await makeBundle(new Uint8Array([2, 2, 2]));
  const state = stateWithFaces(a.hash, b.hash);
  const result = await exportFdm({
    state,
    name: 'AB',
    assetReader: async (hash) => (hash === a.hash ? a : b),
  });
  assert.equal(result.assetCount, 2);
  const store = writer();
  const imported = await importFdm({
    file: await fileFrom(result.bytes),
    assetWriter: store.write,
    createProject: creator(),
  });
  assert.equal(imported.assetCount, 2);
  assert.ok(store.written.has(a.hash));
  assert.ok(store.written.has(b.hash));
});

test('缺资产时导出中止并列出 hash', async () => {
  const bundle = await makeBundle(new Uint8Array([1]));
  const state = stateWithFaces(bundle.hash);
  await assert.rejects(
    exportFdm({ state, name: '缺资产', assetReader: async () => null }),
    (err) => err instanceof FdmError && err.code === 'missing-asset' && err.details.hashes.includes(bundle.hash),
  );
});

test('坏 zip 被拒绝', async () => {
  await assert.rejects(
    importFdm({
      file: new Blob([new Uint8Array([1, 2, 3])]),
      assetWriter: writer().write,
      createProject: creator(),
    }),
    (err) => err instanceof FdmError && err.code === 'bad-zip',
  );
});

test('hash 不匹配被拒绝', async () => {
  const state = createState();
  const wrongHash = 'a'.repeat(64);
  const files = baseEntries(makeProjectData(stateWithFaces(wrongHash)), [{
    hash: wrongHash,
    mime: MIME,
    levels: [{ level: 'master', mime: MIME, size: 3 }],
  }]);
  files['assets/' + wrongHash + '/master.webp'] = new Uint8Array([1, 2, 3]);
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'hash-mismatch',
  );
});

test('路径穿越被拒绝', async () => {
  const files = baseEntries(makeProjectData(createState()));
  files['../evil'] = strToU8('x');
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'bad-path',
  );
});

test('formatVersion 2 提示升级', async () => {
  const files = baseEntries(makeProjectData(createState()), [], { formatVersion: 2 });
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'bad-version',
  );
});

test('stateVersion 不匹配被拒绝', async () => {
  const files = baseEntries(makeProjectData(createState()), [], { stateVersion: STORAGE_VERSION + 1 });
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'bad-version',
  );
});

test('重复导入生成新项目 id，不覆盖', async () => {
  const state = createState();
  const result = await exportFdm({ state, name: '重复', appVersion: 'test' });
  const makeCreator = (() => {
    let n = 0;
    return async (name, data) => ({ id: 'new-' + (++n), name, data });
  })();
  const one = await importFdm({ file: await fileFrom(result.bytes), assetWriter: writer().write, createProject: makeCreator });
  const two = await importFdm({ file: await fileFrom(result.bytes), assetWriter: writer().write, createProject: makeCreator });
  assert.notEqual(one.project.id, two.project.id);
});

test('条目数超限被拒绝', async () => {
  const files = baseEntries(makeProjectData(createState()));
  await assert.rejects(
    importFdm({
      file: await fileFrom(zipFiles(files)),
      assetWriter: writer().write,
      createProject: creator(),
      limits: { maxEntries: 1 },
    }),
    (err) => err instanceof FdmError && err.code === 'too-large',
  );
});

test('project.json 数据损坏被拒绝', async () => {
  const files = baseEntries({ version: 999 });
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'bad-project',
  );
});

test('导出时 master 实际 hash 与 assetId 不一致被拒绝', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const real = await sha(bytes);
  const state = stateWithFaces('b'.repeat(64));
  await assert.rejects(
    exportFdm({
      state,
      name: 'hash',
      assetReader: async () => ({
        hash: 'b'.repeat(64),
        meta: { hash: 'b'.repeat(64), mime: MIME, width: 1, height: 1, size: 3, levels: [] },
        levels: [{ level: 'master', mime: MIME, blob: new Blob([bytes], { type: MIME }), width: 1, height: 1 }],
      }),
    }),
    (err) => err instanceof FdmError && err.code === 'hash-mismatch',
  );
});

test('导入时项目引用了索引里没有的贴图被拒绝', async () => {
  const missing = 'c'.repeat(64);
  const files = baseEntries(makeProjectData(stateWithFaces(missing)), []);
  await assert.rejects(
    importFdm({ file: await fileFrom(zipFiles(files)), assetWriter: writer().write, createProject: creator() }),
    (err) => err instanceof FdmError && err.code === 'missing-asset' && err.details.hashes.includes(missing),
  );
});

test('导出不包含参考图 dataURL', async () => {
  const state = createState();
  state.referenceImage = {
    dataUrl: 'data:image/png;base64,AAAA',
    width: 10,
    height: 10,
    name: 'ref.png',
  };
  state.referenceMeta = { name: 'ref.png', width: 10, height: 10, kind: 'raster' };
  const result = await exportFdm({ state, name: '参考图', appVersion: 'test' });
  const files = (await import('fflate')).unzipSync(result.bytes);
  const project = JSON.parse((await import('fflate')).strFromU8(files['project.json']));
  assert.equal(project.referenceImage, null);
  assert.equal(project.referenceMeta, null);
});


// —— B1b：writeAssetBundle 资产完整性 ——
// Node 测试里没有 IndexedDB，使用后端 fetch mock 覆盖同一条检查/补写路径。
function installAssetBackendMock(initial) {
  const state = {
    meta: initial ? initial.meta : null,
    levels: new Map(initial ? initial.levels : []),
    puts: 0,
    posts: 0,
  };
  const originalFetch = globalThis.fetch;
  globalThis.__PAPER_FOLD_API_BASE__ = 'http://fdm.test';
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const method = init.method || 'GET';
    if (path === '/api/health') return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/api/assets' && method === 'POST') {
      state.posts += 1;
      const hash = state.hash;
      return new Response(JSON.stringify({ hash, meta: state.meta }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (path.endsWith('/meta')) {
      const hash = path.match(/^\/api\/assets\/([a-f0-9]{64})\/meta$/)[1];
      if (!state.meta) return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } });
      return new Response(JSON.stringify({ hash, meta: state.meta }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const m = path.match(/^\/api\/assets\/([a-f0-9]{64})\/([^/]+)$/);
    if (m) {
      const level = m[2];
      if (method === 'PUT') {
        state.puts += 1;
        const blob = init.body && init.body instanceof Blob ? init.body : new Blob([init.body]);
        state.levels.set(level, blob);
        if (!state.meta) state.meta = { hash: state.hash, levels: [] };
        if (!Array.isArray(state.meta.levels)) state.meta.levels = [];
        state.meta.levels = state.meta.levels.filter((item) => item.level !== level);
        state.meta.levels.push({
          level,
          mime: init.headers && init.headers['Content-Type'] ? String(init.headers['Content-Type']).split(';')[0] : 'image/webp',
          size: blob.size,
          width: null,
          height: null,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (state.levels.has(level)) {
        const blob = state.levels.get(level);
        return new Response(blob, { status: 200, headers: { 'content-type': blob.type || 'image/webp' } });
      }
      return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } });
  };
  return { state, restore: () => { globalThis.fetch = originalFetch; } };
}

test('writeAssetBundle：meta 完整时不重复写', async () => {
  const bytes = new Uint8Array([11, 12, 13]);
  const bundle = await makeBundle(bytes, [{ level: '1024', bytes: new Uint8Array([7, 8, 9]) }]);
  const mock = installAssetBackendMock({
    meta: bundle.meta,
    levels: bundle.levels.map((level) => [level.level, level.blob]),
  });
  mock.state.hash = bundle.hash;
  try {
    const result = await writeAssetBundle(bundle);
    assert.equal(result.written, false);
    assert.equal(result.existing, true);
    assert.equal(mock.state.puts, 0);
    assert.equal(mock.state.posts, 0);
  } finally {
    mock.restore();
  }
});

test('writeAssetBundle：meta 在但缺 LOD → 只补缺失 LOD', async () => {
  const bytes = new Uint8Array([21, 22, 23]);
  const bundle = await makeBundle(bytes, [{ level: '1024', bytes: new Uint8Array([31, 32, 33]) }]);
  const master = bundle.levels.find((level) => level.level === 'master');
  const mock = installAssetBackendMock({
    meta: bundle.meta,
    levels: [['master', master.blob]], // 缺 1024
  });
  mock.state.hash = bundle.hash;
  try {
    const result = await writeAssetBundle(bundle);
    assert.equal(result.written, true);
    assert.equal(result.repaired, true);
    assert.equal(result.existing, true);
    assert.equal(mock.state.puts, 1);
    assert.ok(mock.state.levels.has('1024'));
    assert.equal(mock.state.posts, 0);
  } finally {
    mock.restore();
  }
});

test('writeAssetBundle：master 缺失 → 补 master，不误判完整', async () => {
  const bytes = new Uint8Array([41, 42, 43]);
  const bundle = await makeBundle(bytes, [{ level: '1024', bytes: new Uint8Array([51, 52, 53]) }]);
  const lod = bundle.levels.find((level) => level.level === '1024');
  const mock = installAssetBackendMock({
    meta: bundle.meta,
    levels: [['1024', lod.blob]], // 缺 master
  });
  mock.state.hash = bundle.hash;
  try {
    const result = await writeAssetBundle(bundle);
    assert.equal(result.written, true);
    assert.equal(result.repaired, true);
    assert.equal(mock.state.puts, 1);
    assert.ok(mock.state.levels.has('master'));
  } finally {
    mock.restore();
  }
});
