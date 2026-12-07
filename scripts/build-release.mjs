#!/usr/bin/env node
/**
 * 生成 foldemore 的可复现 release zip。
 *
 * 用法（在公开仓库根目录）：
 *   npm ci
 *   node scripts/build-release.mjs
 *
 * 产物：
 *   dist/foldemore-v<version>/
 *     paper-fold.html
 *     LICENSE
 *     THIRD_PARTY_LICENSES.md
 *     README.md
 *     RELEASE_NOTES.md
 *     build-info.json
 *     SHA256SUMS
 *   dist/foldemore-v<version>.zip
 *
 * 本脚本只做本地构建：不 push、不调用 Gitee/GitHub API、不发 Release。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function fail(message) {
  throw new Error(message);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.error) fail(`无法执行 ${command}：${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} 失败（exit ${result.status}）`);
  return result;
}

async function main() {
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) fail('package.json 缺少 version');

  if (!existsSync(path.join(root, 'node_modules'))) {
    fail('node_modules 不存在；请先在仓库根目录运行 npm ci');
  }
  for (const file of ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'README.md', 'RELEASE_NOTES.md']) {
    if (!existsSync(path.join(root, file))) fail(`缺少必需文件：${file}`);
  }

  const zipCheck = spawnSync('zip', ['-v'], { cwd: root, encoding: 'utf8' });
  if (zipCheck.error || zipCheck.status !== 0) {
    fail('找不到可用的 zip 命令；macOS / GitHub runner 通常自带，请先安装 zip');
  }

  console.log('[build-release] 构建单页离线版：npm run build:singlefile');
  run('npm', ['run', 'build:singlefile'], { stdio: 'inherit' });

  const htmlPath = path.join(root, 'standalone/paper-fold.html');
  if (!existsSync(htmlPath)) fail('npm run build:singlefile 未生成 standalone/paper-fold.html');

  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const commit = git.status === 0 && git.stdout.trim() ? git.stdout.trim() : 'unknown';

  const distDir = path.join(root, 'dist');
  const releaseDir = path.join(distDir, `foldemore-v${version}`);
  const zipPath = path.join(distDir, `foldemore-v${version}.zip`);

  await rm(releaseDir, { recursive: true, force: true });
  await rm(zipPath, { force: true });
  await mkdir(releaseDir, { recursive: true });

  const releaseFiles = [
    ['standalone/paper-fold.html', 'paper-fold.html'],
    ['LICENSE', 'LICENSE'],
    ['THIRD_PARTY_LICENSES.md', 'THIRD_PARTY_LICENSES.md'],
    ['README.md', 'README.md'],
    ['RELEASE_NOTES.md', 'RELEASE_NOTES.md'],
  ];
  for (const [source, target] of releaseFiles) {
    await copyFile(path.join(root, source), path.join(releaseDir, target));
  }

  const buildInfo = {
    name: 'foldemore',
    version,
    commit,
    builtAt: new Date().toISOString(),
    node: process.version,
  };
  await writeFile(
    path.join(releaseDir, 'build-info.json'),
    `${JSON.stringify(buildInfo, null, 2)}\n`,
    'utf8',
  );

  const checksumFiles = [
    'paper-fold.html',
    'LICENSE',
    'THIRD_PARTY_LICENSES.md',
    'README.md',
    'RELEASE_NOTES.md',
    'build-info.json',
  ];
  const checksumLines = [];
  for (const file of checksumFiles) {
    const data = await readFile(path.join(releaseDir, file));
    checksumLines.push(`${createHash('sha256').update(data).digest('hex')}  ${file}`);
  }
  await writeFile(path.join(releaseDir, 'SHA256SUMS'), `${checksumLines.join('\n')}\n`, 'utf8');

  const zipFiles = [...checksumFiles, 'SHA256SUMS'];
  run('zip', ['-X', '-q', zipPath, ...zipFiles], { cwd: releaseDir, stdio: 'inherit' });

  const info = await stat(zipPath);
  const zipHash = createHash('sha256').update(await readFile(zipPath)).digest('hex');

  console.log(`[build-release] 目录：${path.relative(root, releaseDir)}`);
  console.log(`[build-release] zip：${path.relative(root, zipPath)}`);
  console.log(`[build-release] 大小：${info.size} bytes`);
  console.log(`[build-release] SHA-256：${zipHash}`);
  console.log('[build-release] 文件：');
  for (const file of zipFiles) console.log(`  - ${file}`);
}

main().catch((error) => {
  console.error(`[build-release] 失败：${error.message}`);
  process.exitCode = 1;
});
