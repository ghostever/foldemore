/**
 * 构建独立运行版本：standalone/main.js → standalone/app.js
 * （React、ReactDOM、Three.js、earcut 全部内联，无需任何模块表）
 *
 * 用法：node build-standalone.mjs [--no-minify]
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const minify = !process.argv.includes('--no-minify');
const { readFile } = await import('node:fs/promises');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

await build({
  absWorkingDir: root,
  entryPoints: ['standalone/main.js'],
  outfile: 'standalone/app.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify,
  legalComments: 'eof',
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
});

const { stat } = await import('node:fs/promises');
const info = await stat(path.join(root, 'standalone/app.js'));
console.log(`[build:standalone] standalone/app.js 已生成：${(info.size / 1024).toFixed(1)} KiB（minify=${minify}）`);
