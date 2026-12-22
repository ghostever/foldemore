# 折的猫（Foldemore / FDM）

> 本地运行的纸模型折叠设计工具：在 2D 里画出展开图，在 3D 里检查折叠，在步骤里编排安装说明。

- 在线试用：<https://www.foldemore.com/app>
- 赞助项目：<https://www.foldemore.com/support>
- Gitee 主仓：<https://gitee.com/kacord/foldemore>
- GitHub 镜像：<https://github.com/ghostever/foldemore>

![Foldemore 2D 图纸模式](assets/screenshots/foldemore-2d.png)
![Foldemore 3D 装配模式](assets/screenshots/foldemore-3d.png)
![Foldemore 步骤工作区](assets/screenshots/foldemore-steps.png)
![Foldemore 生成安装说明](assets/screenshots/foldemore-install-guide.png)

截图使用《复古猫窝收音机》项目。

版本记录：[RELEASE_NOTES.md](RELEASE_NOTES.md)

## 这是什么

折的猫是一个**本地优先**的交互式纸模型设计工具。它把纸模型的设计流程放在同一个界面里：

```text
纸面展开图（2D） → 3D 折叠验证 → 带厚度拼装检查
```

它由两部分组成：

- **本地 Node.js 服务**：`server.mjs` 提供静态页面和本地项目 API；
- **浏览器 HTML 应用**：界面在浏览器里运行，负责绘制、3D 渲染与交互。

项目数据保存在你自己的电脑上，不需要注册账号，也不需要把作品上传到云端。

## 在线试用

不想安装时，可以直接打开：

<https://www.foldemore.com/app>

在线版与本仓库的代码同源，但数据存储方式以线上说明为准。需要完全本地、可备份的工作流时，建议按下面的“快速开始”在本地运行。

## 核心功能

- **2D 图纸**：手绘、描图、擦除三种绘图模式；支持顶点吸附、边线插点、框选与局部擦除。
- **SVG 参考图导入**：读取 SVG 轮廓作为参考线，支持常见图元、变换与嵌套分组，可吸附取点。
- **零件生成**：按闭合轮廓生成零件，支持外环与孔洞；零件可多选、批量操作。
- **铰链与父子绑定**：为零件指定铰链边，绑定父件形成装配层级，支持批量绑定与解绑。
- **3D 折叠**：在 3D 视图里拖拽或输入角度折叠；超过 90° 时按厚度自动切换副轴避让。
- **真实厚度**：按毫米设置纸板厚度，生成带厚度的双面实体，检查拼装间隙。
- **步骤工作区**：独立的大步骤 / 小步骤轨道、装配组淡入、步骤镜头关键帧、框选与整组拖动。
- **取景框与拍照**：动画/步骤各自保存取景框；支持固定或自由比例、拖动缩放与拍照记录。
- **生成安装说明**：每步导出 PNG+ZIP、PDF 或 MP4/WebM；支持透明 PNG、50%/100% 帧、倍速和视频封面。
- **视频导出**：优先浏览器 WebCodecs；本机后端版在浏览器不支持 H.264 时可用 ffmpeg 兜底转 MP4。
- **3D 相机视野**：10°–120° FOV，镜头悬浮层与全局设置；3D 固定逻辑画幅保持取景一致。
- **动画时间轴**：为装配组记录铰链、位置、旋转与镜头关键帧，支持播放、循环与吸附。
- **贴图与材质**：A/B 面独立贴图、缩放、旋转、翻转与 LOD；面颜色、边线颜色可调。
- **真实尺寸校准**：在图纸上选两点并输入真实距离，把模型统一换算为毫米。
- **测量**：在图纸上测量两点距离，支持吸附到端点与边线。
- **本地项目**：自动保存、历史 revision、最近项目与手动保存。
- **`.fdm` 项目包**：把当前项目和贴图打包成单个文件；后端版导入时新建项目，静态单项目版会提示后覆盖当前项目。
- **桌面浏览器渲染**：优先使用 WebGPU，不可用时自动回退 WebGL2。

## 四种工作模式

### 图纸

负责画展开图、导入 SVG、生成零件、指定铰链和绑定父子关系。图纸视图始终显示摊平后的正交顶视图，方便编辑。

### 装配

独立的 3D 检查工坊。可以在这里折叠、检查厚度与拼装关系；装配姿态和相机与动画模式互不影响。

### 步骤

独立的分步展示工作区：横向步骤轨道管理大步骤 / 小步骤，记录装配组淡入、步骤镜头关键帧与拍照；可以生成 PNG+ZIP / PDF / MP4 / WebM 安装说明。

### 动画

显示时间轴，用关键帧记录装配姿态、根零件位置/旋转和镜头。动画模式只允许与动画相关的编辑，避免误改结构。

## 环境要求

- **Node.js 24**（见 [`.nvmrc`](.nvmrc)）；
- npm 10 或更高版本；
- 支持 WebGL2 的现代桌面浏览器；WebGPU 可用时优先使用。

## 快速开始

```bash
git clone https://gitee.com/kacord/foldemore.git
cd foldemore

npm ci
npm run build:standalone
npm start
```

然后打开：

```text
http://localhost:4333/
```

`npm start` 默认只监听回环地址。需要换端口或只绑定本机时：

```bash
node server.mjs --port 4334 --host 127.0.0.1
```

需要把项目数据放到其他目录时：

```bash
node server.mjs --data-dir ./my-data
```

> 首次运行前必须先执行 `npm run build:standalone`，生成浏览器端 bundle；构建产物不会提交到仓库。

## 构建

```bash
# 生成 standalone 运行版
npm run build:standalone

# 可选：生成单个自包含 HTML（离线演示）
npm run build:singlefile
```

- `npm run build:standalone` 生成 `standalone/app.js`；
- `npm run build:singlefile` 生成 `standalone/paper-fold.html`，可直接用浏览器打开，不依赖本地服务。

构建产物已在 `.gitignore` 中忽略，发布时按需重新生成。

`standalone/config.js` 是运行时配置，默认 `local`；官网 `/app` 部署时用 `official` 版本覆盖。

## 测试

```bash
npm test
node tools/standalone-smoke.mjs
node tools/integration.mjs
node tools/backend-verify.mjs
```

- `npm test`：核心数据与几何单元测试；
- `tools/standalone-smoke.mjs`：无浏览器渲染冒烟；
- `tools/integration.mjs`：绘制、绑定、折叠、避让、持久化等集成测试；
- `tools/backend-verify.mjs`：本地项目 API、revision、冲突与重启持久化验收。

## 构建发布包

release zip 由本地脚本生成，不涉及推送或上传：

```bash
npm ci
node scripts/build-release.mjs
```

输出 `dist/foldemore-v<version>.zip`。zip 内含：

- `paper-fold.html`（单页离线版）
- `LICENSE`
- `THIRD_PARTY_LICENSES.md`
- `README.md`
- `build-info.json`
- `SHA256SUMS`

构建需要系统 `zip` 命令；`dist/` 已在 `.gitignore` 中忽略。

## 快捷键

| 键 | 作用 |
| --- | --- |
| `V` | 回到静息态（无工具，可点选零件） |
| `D` | 绘图工具 |
| `M` | 测量（再按一次退出） |
| `C` | 尺寸校准（再按一次退出） |
| `Enter` | 完成当前轮廓 |
| 双击 | 完成当前轮廓 |
| `Ctrl/Cmd + Enter` | 完成当前轮廓并生成零件 |
| `Esc` | 逐级退出：先清当前草稿/选取，再回静息态 |
| 滚轮 | 缩放（2D 以指针为中心） |
| 右键 / 中键拖拽 | 平移 |
| 3D 左键拖空白 | 旋转视角 |
| 3D 左键拖选中零件 | 折叠（按当前刻度步长吸附） |

## 数据与隐私

折的猫是本地优先工具：

- 不需要账号，没有登录、云同步或多人空间；
- 项目数据默认写入本机 `data/` 目录；
- 浏览器使用 IndexedDB 作为缓存与离线层；
- 本地版不会把作品内容上传到服务器；
- `data/` 已在 `.gitignore` 中忽略，不会进入公开仓库。

建议定期备份 `data/`。删除该目录会同时删除本地项目、revision 和贴图资产。

## 项目数据格式

本地项目以 JSON 文档和内容哈希资产保存：

```text
data/
  active-project.json
  projects/
    <project-id>/
      project.json
      revisions/
        <revision>.json
  assets/
    <sha256>/
      ...
```

- `project.json` 保存当前文档与项目元数据；
- `revisions/` 保存历史快照，用于恢复与回滚；
- `assets/` 按内容哈希保存贴图资产，同一资产只存一份；
- 项目文档只引用资产 ID，不内联大图。

数据格式仍可能随版本演进；跨版本打开重要项目前，请先备份整个 `data/`。

### `.fdm` 项目包

- 文件菜单 →「导出 .fdm…」把当前项目和**被引用的贴图**（master + 已有 LOD）打包成一个 ZIP；
- 「导入 .fdm…」校验格式、版本、资产 hash 和路径后，创建**新项目**，不覆盖当前项目；
- 参考图（浏览器中的临时图片）不写入 `.fdm`；SVG 参考线属于项目数据，会保留；
- 单文件上限 64 MB，解压总量 512 MB，条目数 2000；超出会明确拒绝；
- `.fdm` 只在本地处理，不上传到任何服务器。

## 仓库地图

| 仓库 | 作用 |
| --- | --- |
| [Gitee `kacord/foldemore`](https://gitee.com/kacord/foldemore) | 公开主仓：issue、PR、release |
| [GitHub `ghostever/foldemore`](https://github.com/ghostever/foldemore) | 只读镜像：CI、国际访问 |

公开仓库是导出产物，不是上游开发分支。PR 会先合入上游私有开发库，再随版本导出；提交历史可能与上游不完全一致。

## 贡献

欢迎提交 issue 和 PR。开始之前请阅读：

- [CONTRIBUTING.md](CONTRIBUTING.md)：开发环境、测试、DCO 与 PR 流程；
- [SECURITY.md](SECURITY.md)：安全问题的私下报告方式；
- [TRADEMARK.md](TRADEMARK.md)：名称与 Logo 的使用边界。

## 赞助

如果这个项目对你有帮助，可以通过官方赞助页支持后续开发：

<https://www.foldemore.com/support>

也可以直接扫码：

| 微信支付 | 支付宝 |
|---|---|
| <img src="assets/support/wechat-pay.jpg" width="260" alt="微信支付收款码"> | <img src="assets/support/alipay.jpg" width="260" alt="支付宝收款码"> |

收款方显示为 <code>cloudy(**云)</code>。赞助完全自愿，不会影响功能，也不会影响 issue 和 PR 的处理顺序；不提供发票、退款或回报承诺。

## 已知限制

- **2D 是摊平预览**：图纸模式按基准姿态显示，折叠角不会投影到 2D；数据里的折叠角仍保留。
- **尺寸校准只在图纸视图**：以世界原点为缩放基准；校准确认后可用撤销恢复。
- **动画模式限制部分编辑**：删除零件、修改铰链、绑定/解绑、可见性/透明度等结构操作不可用。
- **参考图栅格图不持久化到项目**：刷新后需要重新导入同尺寸图片，参考图变换会保留。
- **大模型可能掉帧**：超大 SVG（数万段）或大量零件时，边线重建可能影响帧率。
- **WebGPU 依赖浏览器**：不可用时自动回退 WebGL2，少数效果可能有差异。
- **项目仍在演进**：数据格式、界面与功能可能随版本变化；重要项目请先备份。
- **没有云同步**：跨设备使用需要手动复制 `data/` 目录。

## 反馈

- Gitee issue：<https://gitee.com/kacord/foldemore/issues>
- 官方留言板：<https://www.foldemore.com/message.html>

报告问题时请附上版本、浏览器、复现步骤和最小示例；不要粘贴包含个人作品或本地路径的完整数据。

## 许可证

代码按 [MIT License](LICENSE) 授权，版权归 `kac`。

第三方依赖许可见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

「折的猫 / Foldemore / FDM」名称与 Logo 不在 MIT 许可证范围内，使用边界见 [TRADEMARK.md](TRADEMARK.md)。
