/**
 * 贴图几何：图片像素坐标 ↔ 面坐标、2-pin 相似变换、镜像。
 *
 * transform 约定：
 *   - 图片中心为原点；
 *   - `scale` = 每个图片像素对应的面坐标长度；
 *   - `angle` 弧度；
 *   - `cx,cy` = 图片中心在面坐标中的位置。
 *
 * 面坐标：
 *   - A：图纸坐标；
 *   - B：以 mirrorAxisX 为轴的镜像图纸坐标。
 */

const EPS = 1e-9;

function isNum(v) {
  return Number.isFinite(Number(v));
}

export function normalizeTextureTransform(transform) {
  const t = transform && typeof transform === 'object' ? transform : {};
  const scale = Number(t.scale);
  return {
    cx: isNum(t.cx) ? Number(t.cx) : 0,
    cy: isNum(t.cy) ? Number(t.cy) : 0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    angle: isNum(t.angle) ? Number(t.angle) : 0,
    flipX: t.flipX === true,
    flipY: t.flipY === true,
  };
}

/** 图片像素（相对图片中心）→ 面坐标 */
export function imagePixelToFace(transform, px, py) {
  const t = normalizeTextureTransform(transform);
  const c = Math.cos(t.angle);
  const s = Math.sin(t.angle);
  const sx = px * (t.flipX ? -1 : 1);
  const sy = py * (t.flipY ? -1 : 1);
  return [
    t.cx + t.scale * (c * sx - s * sy),
    t.cy + t.scale * (s * sx + c * sy),
  ];
}

/** 面坐标 → 图片像素（相对图片中心） */
export function facePointToImagePixel(transform, x, y) {
  const t = normalizeTextureTransform(transform);
  const dx = (x - t.cx) / t.scale;
  const dy = (y - t.cy) / t.scale;
  const c = Math.cos(-t.angle);
  const s = Math.sin(-t.angle);
  return [(c * dx - s * dy) * (t.flipX ? -1 : 1), (s * dx + c * dy) * (t.flipY ? -1 : 1)];
}

/** 面坐标 → 图片归一化 uv（0..1，左上为原点，交给纹理层处理 flipY） */
export function facePointToImageUV(face, x, y) {
  const w = Number(face && face.imageWidth);
  const h = Number(face && face.imageHeight);
  if (!(w > 0) || !(h > 0)) return null;
  const p = facePointToImagePixel(face.transform, x, y);
  return [p[0] / w + 0.5, p[1] / h + 0.5];
}

/** 图片归一化 uv → 面坐标 */
export function imageUVToFace(face, u, v) {
  const w = Number(face && face.imageWidth);
  const h = Number(face && face.imageHeight);
  if (!(w > 0) || !(h > 0)) return null;
  return imagePixelToFace(face.transform, (Number(u) - 0.5) * w, (Number(v) - 0.5) * h);
}

/** 图纸内容包围盒中心 */
export function contentCenter(bounds) {
  if (!bounds) return [0, 0];
  return [(Number(bounds.minX) + Number(bounds.maxX)) / 2, (Number(bounds.minY) + Number(bounds.maxY)) / 2];
}

/** 镜像面坐标（B 面编辑空间） */
export function mirrorX(x, axisX) {
  return 2 * Number(axisX) - Number(x);
}

/** 初始贴图变换：等比适配内容包围盒并居中。 */
export function fitTextureTransform(imageWidth, imageHeight, bounds) {
  const w = Math.max(1, Number(imageWidth) || 1);
  const h = Math.max(1, Number(imageHeight) || 1);
  const minX = Number(bounds && bounds.minX);
  const maxX = Number(bounds && bounds.maxX);
  const minY = Number(bounds && bounds.minY);
  const maxY = Number(bounds && bounds.maxY);
  const hasBounds = [minX, maxX, minY, maxY].every(Number.isFinite) && maxX > minX && maxY > minY;
  const boxW = hasBounds ? maxX - minX : w;
  const boxH = hasBounds ? maxY - minY : h;
  const scale = Math.min(boxW / w, boxH / h);
  return {
    cx: hasBounds ? (minX + maxX) / 2 : 0,
    cy: hasBounds ? (minY + maxY) / 2 : 0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    angle: 0,
    flipX: false,
    flipY: false,
  };
}

/**
 * 从精确 2 个 pin 求相似变换。
 * pin.image 为图片归一化 uv；pin.target 为该面坐标。
 * @returns {{ok:true, transform:object}|{ok:false, error:string}}
 */
export function solveTexturePins(face) {
  const pins = face && Array.isArray(face.pins) ? face.pins : [];
  if (pins.length !== 2) return { ok: false, error: 'need-two-pins' };
  const w = Number(face.imageWidth);
  const h = Number(face.imageHeight);
  if (!(w > 0) || !(h > 0)) return { ok: false, error: 'bad-image-size' };
  const flipX = face && face.transform && face.transform.flipX === true;
  const flipY = face && face.transform && face.transform.flipY === true;
  const source = pins.map((pin) => [
    (Number(pin.image[0]) - 0.5) * w * (flipX ? -1 : 1),
    (Number(pin.image[1]) - 0.5) * h * (flipY ? -1 : 1),
  ]);
  const target = pins.map((pin) => [Number(pin.target[0]), Number(pin.target[1])]);
  if (!source.every((p) => p.every(Number.isFinite)) || !target.every((p) => p.every(Number.isFinite))) {
    return { ok: false, error: 'bad-pin' };
  }
  const sdx = source[1][0] - source[0][0];
  const sdy = source[1][1] - source[0][1];
  const tdx = target[1][0] - target[0][0];
  const tdy = target[1][1] - target[0][1];
  const sourceLen = Math.hypot(sdx, sdy);
  const targetLen = Math.hypot(tdx, tdy);
  if (sourceLen < 1e-6 || targetLen < 1e-6) return { ok: false, error: 'pins-too-close' };
  const scale = targetLen / sourceLen;
  const angle = Math.atan2(tdy, tdx) - Math.atan2(sdy, sdx);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // 图片中心 = 两个 pin 源点中点经同一相似变换后的位置。
  const sourceMid = [(source[0][0] + source[1][0]) / 2, (source[0][1] + source[1][1]) / 2];
  const targetMid = [(target[0][0] + target[1][0]) / 2, (target[0][1] + target[1][1]) / 2];
  const transformedMid = [
    scale * (c * sourceMid[0] - s * sourceMid[1]),
    scale * (s * sourceMid[0] + c * sourceMid[1]),
  ];
  return {
    ok: true,
    transform: normalizeTextureTransform({
      cx: targetMid[0] - transformedMid[0],
      cy: targetMid[1] - transformedMid[1],
      scale,
      angle,
      flipX,
      flipY,
    }),
  };
}

/** 把 pin 解算结果写回 face（不修改输入）。 */
export function faceWithPinTransform(face) {
  const solved = solveTexturePins(face);
  if (!solved.ok) return { ok: false, error: solved.error };
  return { ok: true, face: { ...face, transform: solved.transform } };
}

export function isTextureTransform(value) {
  const t = normalizeTextureTransform(value);
  return !!t && t.scale > 0;
}

export { EPS as TEXTURE_EPS };
