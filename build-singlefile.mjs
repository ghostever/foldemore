/**
 * 构建纯单页版本：把 React/Three/应用代码与 CSS 全部内联到一个 HTML。
 * 产物：standalone/paper-fold.html
 *
 * 用法：node build-singlefile.mjs [--no-minify]
 */
import { build } from 'esbuild';
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const minify = !process.argv.includes('--no-minify');

const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['standalone/main.js'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const js = bundle.outputFiles[0].text;
const [css, template, config] = await Promise.all([
  readFile(path.join(root, 'standalone/theme.css'), 'utf8'),
  readFile(path.join(root, 'standalone/index.html'), 'utf8'),
  readFile(path.join(root, 'standalone/config.js'), 'utf8'),
]);
if (!template.includes('<script src="./config.js"></script>')) {
  throw new Error('standalone/index.html 缺少 config.js 脚本标签');
}
// 应用自身注入的 CSS 已包含在 bundle 中；theme.css 提供页面级深色 token。
// 安全转义：避免内联脚本中出现 </script> 提前结束标签。
const safeJs = js.replace(/<\/script/gi, '<\\/script');
const safeConfig = config.replace(/<\/script/gi, '<\\/script');
const inlineHead = `<style>\n${css}\n</style>`;
let html = template
  .replace(/<script src="\.\/config\.js"><\/script>\s*/, '')
  .replace(/<link rel="stylesheet" href="[^"]*theme\.css"\s*\/?>/, () => inlineHead)
  .replace(/<script src="[^"]*app\.js"\s+defer\s*><\/script>/, () => `<script>\n${safeConfig}\n${safeJs}\n</script>`);
// 模板保留相对路径也无妨；纯单页中所有资源已内联。
html = html.replace('<title>折的猫</title>', '<title>折的猫（纯单页）</title>');
await writeFile(path.join(root, 'standalone/paper-fold.html'), html, 'utf8');
const info = await stat(path.join(root, 'standalone/paper-fold.html'));
console.log(`[build:singlefile] standalone/paper-fold.html 已生成：${(info.size / 1024).toFixed(1)} KiB（minify=${minify}）`);
