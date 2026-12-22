#!/usr/bin/env node
/**
 * 生成 THIRD_PARTY_LICENSES.md。
 *
 * 输出位置按仓库布局自动选择：
 * - 存在 public/ 覆盖层（私有库）：public/THIRD_PARTY_LICENSES.md；
 * - 没有 public/（导出的公开库根目录）：THIRD_PARTY_LICENSES.md。
 *
 * 覆盖：
 * - 运行时依赖（会被打进 standalone/app.js）：react / react-dom / scheduler / three / earcut；
 * - 构建工具（不随运行时 bundle 分发）：esbuild。
 *
 * 许可证文本直接读取 node_modules/<pkg>/ 下的 LICENSE / LICENSE.md / COPYING；
 * 缺失时在输出中明确标出并以非零状态退出，避免静默漏掉声明。
 *
 * 用法：node scripts/generate-third-party-licenses.mjs
 */
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(root, 'public');
const outputDir = existsSync(publicDir) ? publicDir : root;
const outFile = path.join(outputDir, 'THIRD_PARTY_LICENSES.md');

const PACKAGES = [
  { name: 'react', kind: '运行时' },
  { name: 'react-dom', kind: '运行时' },
  { name: 'scheduler', kind: '运行时（react-dom 的传递依赖）' },
  { name: 'three', kind: '运行时' },
  { name: 'earcut', kind: '运行时' },
  { name: 'fflate', kind: '运行时' },
  { name: 'mp4-muxer', kind: '运行时' },
  { name: 'webm-muxer', kind: '运行时' },
  { name: 'esbuild', kind: '构建工具（不随运行时 bundle 分发）' },
];

const LICENSE_FILE = /^(license|licence|copying)(\.(md|txt))?$/i;

function licenseField(pkg) {
  if (typeof pkg.license === 'string' && pkg.license.trim()) return pkg.license.trim();
  if (pkg.license && typeof pkg.license === 'object' && pkg.license.type) return String(pkg.license.type);
  if (Array.isArray(pkg.licenses)) {
    const types = pkg.licenses.map((entry) => (typeof entry === 'string' ? entry : entry && entry.type)).filter(Boolean);
    if (types.length) return types.join(', ');
  }
  return '(未声明)';
}

async function findLicenseFile(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const names = entries
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  return names[0] || null;
}

async function readPackage(name) {
  const dir = path.join(root, 'node_modules', name);
  try {
    const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    return { dir, pkg };
  } catch {
    return { dir, pkg: null };
  }
}

const missing = [];
const infos = [];

for (const entry of PACKAGES) {
  const { dir, pkg } = await readPackage(entry.name);
  if (!pkg) {
    missing.push(entry.name);
    infos.push({
      name: entry.name,
      kind: entry.kind,
      version: '(未安装)',
      license: '(未知)',
      file: null,
      text: `未在 node_modules 中找到 ${entry.name}，无法读取许可证文本。请先执行 npm ci，再重新生成本文件。`,
    });
    continue;
  }

  const license = licenseField(pkg);
  const file = await findLicenseFile(dir);
  if (!file) missing.push(entry.name);

  let text;
  if (file) {
    text = (await readFile(path.join(dir, file), 'utf8')).replace(/\r\n/g, '\n').trimEnd();
  } else {
    text = [
      `未找到 ${entry.name} 的许可证文件。`,
      '脚本查找了 LICENSE / LICENSE.md / LICENSE.txt / LICENCE / COPYING 等文件名。',
      '请在 node_modules 或上游仓库中核对许可证文本后手工补录；在此之前不要发布该依赖的二进制包。',
    ].join('\n');
  }

  infos.push({
    name: entry.name,
    kind: entry.kind,
    version: pkg.version || '(未知)',
    license,
    file: file ? `node_modules/${entry.name}/${file}` : null,
    text,
  });
}

const lines = [
  '# 第三方依赖许可证',
  '',
  '> 本文件由 `scripts/generate-third-party-licenses.mjs` 生成，请勿手工编辑。',
  '> 覆盖 standalone 本地版随分发包提供的依赖，以及构建工具。',
  '> 项目自身代码的许可证见 [LICENSE](LICENSE)。',
  '',
  '## 摘要',
  '',
  '| 依赖 | 版本 | 许可证 | 类型 |',
  '| --- | --- | --- | --- |',
];

for (const info of infos) {
  lines.push(`| [${info.name}](#${info.name}) | ${info.version} | ${info.license} | ${info.kind} |`);
}

lines.push('', '## 许可证文本', '');

for (const info of infos) {
  lines.push(`## ${info.name}`, '');
  lines.push(`- 版本：${info.version}`);
  lines.push(`- 许可证：${info.license}`);
  lines.push(`- 类型：${info.kind}`);
  lines.push(`- 许可证文件：${info.file ? `\`${info.file}\`` : '**缺失**'}`);
  if (!info.file) lines.push('- ⚠️ 未找到许可证文件，请勿在补齐前发布。');
  lines.push('', '~~~text', info.text, '~~~', '');
}

lines.push('---', '', '生成命令：`npm run licenses`', '');

await writeFile(outFile, lines.join('\n'), 'utf8');
console.log(`[licenses] 已生成 ${path.relative(root, outFile)}（${infos.length} 个依赖）`);

if (missing.length) {
  console.error(`[licenses] 缺少许可证文件的依赖：${missing.join(', ')}`);
  process.exitCode = 1;
}
