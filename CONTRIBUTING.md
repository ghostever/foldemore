# 贡献指南

感谢你愿意参与「折的猫 / Foldemore」。在提交 issue 或 PR 之前，请先读这份说明。

## 1. 仓库范围

公开仓库只包含 **standalone 本地版**：

- `server.mjs`：本机静态服务与本地项目 API；
- `standalone/`：独立运行入口、主题与页面；
- `src/core/`：无 DOM 的核心数据与几何逻辑；
- `src/client/`：浏览器端界面与交互；
- `test/`：核心单元测试；
- `tools/`：公开验收脚本。

管理应用、官网源码、统计 API 与运维脚本不在公开仓库。

## 2. 环境

- Node.js **24**（见 `.nvmrc`）；
- npm 10 或更高版本；
- 支持 WebGL2 的现代桌面浏览器；WebGPU 可用时会优先使用。

建议先安装 nvm 或 fnm，然后在仓库根目录执行：

```bash
nvm use
```

## 3. 本地开发

```bash
npm ci
npm run build:standalone
npm start
```

打开 `http://localhost:4333/`。

修改 `src/` 后需要重新执行 `npm run build:standalone` 并刷新页面。也可以指定端口或只监听本机：

```bash
node server.mjs --port 4334 --host 127.0.0.1
```

数据默认写入项目根目录的 `data/`，可用 `--data-dir` 指定其他目录。

## 4. 测试

提交 PR 前至少运行：

```bash
npm test
node tools/standalone-smoke.mjs
node tools/integration.mjs
node tools/backend-verify.mjs
```

- `npm test`：核心数据与几何单元测试；
- `tools/standalone-smoke.mjs`：无浏览器渲染冒烟；
- `tools/integration.mjs`：绘制、绑定、折叠、持久化等数据层集成测试；
- `tools/backend-verify.mjs`：本地项目 API 与重启持久化验收。

如果改动涉及界面，请附上截图或简短录屏；如果改动涉及数据格式，请说明旧项目是否仍可加载。

## 5. 数据目录

`data/` 是本机项目数据目录，**不要提交**：

- `data/projects/<id>/project.json`；
- `data/projects/<id>/revisions/<revision>.json`；
- `data/assets/<sha256>/`。

`data/` 已在 `.gitignore` 中忽略。提交前请确认没有把个人作品、贴图或本地路径带进 diff。

## 6. PR 流程

1. Gitee 是主仓：在 `https://gitee.com/kacord/foldemore` 提交 issue 或 PR。
2. GitHub `https://github.com/ghostever/foldemore` 是只读镜像，不接受直接合并。
3. PR 会先合入上游私有开发库，再随版本导出到公开仓库；因此公开仓库里的提交历史可能与上游不完全一致。
4. 一个 PR 尽量只做一件事；大改动请先开 issue 讨论方向。

## 7. DCO（Developer Certificate of Origin）

本项目使用 DCO，不要求签署单独的 CLA。每个 commit 需要包含 `Signed-off-by`：

```bash
git commit -s -m "fix: ..."
```

这会生成类似：

```text
Signed-off-by: Your Name <you@example.com>
```

请使用真实可联系的身份；不要伪造他人的签名。

## 8. 代码风格

- 沿用现有文件风格：2 空格缩进、LF 换行、UTF-8；
- 不引入格式化工具的批量改动；
- 新增逻辑尽量放在 `src/core/` 并补单元测试；
- 不擅自增加运行时依赖；需要新依赖时先在 issue 中说明理由、体积和维护成本；
- 不提交构建产物（`standalone/app.js`、`standalone/paper-fold.html`）；
- 不提交 `node_modules/`、`data/`、`.env*` 或本地日志。

## 9. 提交信息

建议使用简短前缀，例如：

- `feat:` 新功能；
- `fix:` 修复；
- `docs:` 文档；
- `test:` 测试；
- `chore:` 构建或维护。

提交信息写清楚“改了什么、为什么改”。破坏兼容性的改动请在 PR 描述中显式说明。

## 10. 许可证

贡献的代码按 [MIT License](LICENSE) 授权。提交 PR 即表示你同意以该许可证发布你的贡献。

名称与 Logo 的使用边界见 [TRADEMARK.md](TRADEMARK.md)。
