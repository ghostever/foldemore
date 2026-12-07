# texture 存储与后端架构

## 1. 目标与边界

目标：

- 项目、版本、贴图资产写磁盘；
- 本地后端服务先行；
- IndexedDB 作为浏览器缓存/离线层；
- 同一套契约未来用于 mac/win 可执行包和云版本；
- 多项目、自动保存、历史版本保留；
- `texture` 分支不再维护单页版。

非目标（本版本）：

- 云同步冲突解决、多人实时协作；
- 用户权限体系、计费；
- 跨设备离线合并。

## 2. 分层

```text
React UI
  │  ProjectState + TextureMeta（JSON）
  ▼
StorageAdapter
  ├─ HttpDiskAdapter    本地后端 / 打包版 / 云版
  └─ IndexedDbAdapter   浏览器缓存 / 离线兜底
  ▼
AssetPipeline（master + LOD）
```

- UI 不直接读写 localStorage；
- 项目 JSON 和大图分离；
- 磁盘后端是权威数据源；
- IndexedDB 不双写为第二权威源，只做缓存/离线恢复。

## 3. 本地后端 API（Node 先实现）

```text
GET    /api/projects                 项目列表
POST   /api/projects                 新建项目
GET    /api/projects/:id             读取项目
PUT    /api/projects/:id             保存项目（原子写）
GET    /api/projects/:id/revisions   版本列表
GET    /api/projects/:id/revisions/:rev
POST   /api/assets                   上传原图，服务端生成/接收 LOD
GET    /api/assets/:hash/:level      读取资产级别
DELETE /api/assets/:hash             删除未被引用资产
```

- PUT 使用临时文件 + rename，避免半写；
- 每次保存增加 revision；保留最近 N 个版本（建议 50）并定期清理；
- 新建项目只创建新目录，不删除旧项目；
- 资产按 SHA-256 内容寻址，可去重；
- 服务端只监听回环地址（本地版）。

## 4. 磁盘布局

```text
data/
  projects/
    <projectId>/
      project.json
      revisions/
        <revision>.json
  assets/
    <sha256>/
      meta.json
      master.webp
      levels/
        4096.webp
        2048.webp
        1024.webp
        512.webp
  index.json
```

- `index.json` 仅存项目列表/元数据，可重建；
- 项目 JSON 不含图片 base64；
- 备份/导出可直接打包项目目录 + 引用资产。

## 5. IndexedDB 的职责

- 缓存项目 JSON、资产 master/LOD、缩略图；
- 后端不可用时，允许读取最近缓存进行离线查看/编辑恢复；
- 写操作产生 pending 队列，后端恢复后重试；
- 缓存按项目/资产 hash 建索引，设置容量上限和 LRU 清理；
- 不把 IndexedDB 当唯一权威源（本地版）。

## 6. 多项目与版本

- 数据层从第一天支持多项目；
- UI 可先保持简单，但项目列表/新建/打开/复制/导出要预留；
- 自动保存防抖（例如 800ms）+ 阶段提交；
- 版本保留：每次显式保存/自动保存生成 revision；新建项目不影响旧项目；
- 提供“导出项目包”作为可移植备份：project.json + 引用资产。

## 7. 可执行包与云端

### mac/win 可执行包

- Tauri 或 Electron 内嵌同一套本地后端；
- 数据目录位于系统应用数据目录；
- 前端通过 HTTP 访问本地服务；
- 不需要用户自备 Node。

### 云版本

- 保持同一 HTTP 契约；
- 项目元数据进数据库（users/projects/revisions）；
- 资产进对象存储，内容 hash 键；
- 认证/权限/配额在 API 层加；
- 前端 StorageAdapter 不变。

## 8. 迁移

- 首次启动新版本：把现有 localStorage 项目导入磁盘后端，保留原项目名/ID；
- 迁移成功后保留旧 localStorage 只读备份一段时间，再提示删除；
- 旧单页版文件不参与迁移（texture 分支不支持它）。

## 9. 安全/可靠性

- 原子写入、revision、定期备份；
- 资产 hash 校验；
- 本地服务仅回环地址；未来云端加鉴权；
- 上传大小/像素上限在客户端和服务端双重校验；
- 失败重试/冲突提示。

## 10. 与 texture 的接口

项目 JSON 的 `texture` 字段只引用资产：

```json
{
  "faces": {
    "a": { "assetId": "sha256:...", "transform": {}, "pins": [] },
    "b": { "assetId": "sha256:...", "transform": {}, "pins": [] }
  },
  "mirrorAxisX": 0
}
```

资产加载：

```text
GET /api/assets/:hash/:level
或 IndexedDB 缓存
```
