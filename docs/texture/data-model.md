# texture 数据模型

## 1. 原则

- 项目 JSON 只存**引用和变换**，不内联大图；
- 图片 master/LOD 是独立资产，磁盘/IndexedDB 按内容哈希存；
- A/B 两套独立；
- 资产内容不可变，替换图片 = 新 assetId；
- 项目结构带 `schemaVersion`，后续可迁移。

## 2. 项目结构

示意（实际字段与现有 state 合并）：

```json
{
  "schemaVersion": 1,
  "id": "project-uuid",
  "name": "未命名项目",
  "revision": 12,
  "createdAt": "2026-...",
  "updatedAt": "2026-...",
  "state": { "parts": {}, "timeline": {}, "...": "现有项目状态" },
  "texture": {
    "mirrorAxisX": 123.45,
    "faces": {
      "a": {
        "assetId": "sha256:...",
        "transform": { "cx": 0, "cy": 0, "scale": 1, "angle": 0 },
        "pins": [
          { "image": [0.2, 0.3], "target": [10, 20] },
          { "image": [0.8, 0.7], "target": [80, 60] }
        ]
      },
      "b": {
        "assetId": "sha256:...",
        "transform": { "cx": 0, "cy": 0, "scale": 1, "angle": 0 },
        "pins": []
      }
    }
  }
}
```

- `texture` 缺失/为空：没有贴图，3D 使用裸色。
- A/B 都可为空；每个面独立。
- `pins` 长度 0 或 2；1 个是编辑中的临时状态，不写入项目（或标记 dirty，不提交）。
- `mirrorAxisX` 在首次导入 B 时从图纸内容包围盒中心取得，之后固定；提供显式重置。
- transform 的坐标系：
  - A：项目图纸坐标；
  - B：以 `mirrorAxisX` 为轴的镜像图纸坐标。

## 3. Transform 语义

图片像素坐标 → 面坐标：

```text
x_face = cx + scale * (cos(angle)*x_img - sin(angle)*y_img)
y_face = cy + scale * (sin(angle)*x_img + cos(angle)*y_img)
```

实际存储可使用中心点 + 宽/高或 scale，但必须满足：

- 等比缩放；
- 可旋转（pin 求解需要）；
- 不改变图片纵横比；
- 不隐式裁剪。

渲染时从面坐标反算 UV：

```text
A: P_drawing → uv_A
B: P_drawing → mirrorX(P_drawing) → uv_B
```

B 不自动翻转图片像素；B 的图片按导入原样使用，B 的 transform/pins 在镜像后的坐标系中表达。

## 4. 资产

```json
{
  "id": "sha256:...",
  "mime": "image/webp",
  "originalName": "front.png",
  "width": 8192,
  "height": 8192,
  "levels": [
    { "width": 8192, "height": 8192, "key": "master" },
    { "width": 4096, "height": 4096, "key": "4096" },
    { "width": 2048, "height": 2048, "key": "2048" },
    { "width": 1024, "height": 1024, "key": "1024" },
    { "width": 512, "height": 512, "key": "512" }
  ],
  "createdAt": "2026-..."
}
```

- master 最长边上限 8192；
- 渲染级别按 4096/2048/1024/512 生成，保持宽高比；
- 保持 alpha，优先 WebP，无法使用时 PNG；
- master 与 levels 都可由内容 hash 去重；
- 同一资产被多个项目引用时只存一份。

## 5. LOD 选择

- 2D：根据画布缩放和图片显示尺寸选择，避免上传远大于屏幕像素的纹理。
- 3D：根据图片面的投影尺寸/屏幕像素密度选择；由渲染层估算。
- 选择级别后仍使用 GPU mipmap。
- 释放：项目切换、模式退出时释放不再使用的纹理；缓存有上限。

## 6. 未来贴图编辑器

- 编辑器按面维护图层（A/B 各自一张 TextureDocument）；
- 合成输出 master asset，再生成 LOD；
- 现有项目只存最终 assetId/transform/pins，不感知图层；
- 多图和编辑器不改变零件侧渲染协议。

## 7. 版本与迁移

- 当前 localStorage 项目迁移到磁盘后端时保留原项目 ID/内容；
- 旧项目没有 texture 字段 → 无贴图；
- 旧单页版不在 texture 分支兼容范围内；
- `schemaVersion` 只在实际不兼容变更时递增。
