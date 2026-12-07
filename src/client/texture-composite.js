/**
 * 面贴图合成：把 A/B 独立图片按 transform 画进“内容包围盒”的 canvas。
 *
 * 输出是一张覆盖内容包围盒的 composite texture；零件 cap 的 UV 只用包围盒归一化，
 * 因此：
 *  - 图片外/透明区域自动由该面裸色填充；
 *  - A/B 可以使用不同尺寸图片和不同 transform；
 *  - B 的 transform 在镜像面坐标里计算，渲染时 B cap 用镜像后的 UV。
 */
import { loadTextureAssetLevel, loadTextureAssetMeta } from './texture-assets.js';

function clampEdge(value) {
  return Math.max(64, Math.min(4096, Math.round(Number(value) || 2048)));
}

function colorHex(value, fallback) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function canvasToBlob(canvas) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: 'image/webp', quality: 0.92 });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode-failed'))), 'image/webp', 0.92);
  });
}

async function decodeBlob(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  if (typeof document === 'undefined') throw new Error('decode-unavailable');
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('decode-failed'));
      image.src = url;
    });
    return img;
  } finally {
    // 调用方用完后由 GC/浏览器释放；Image 已持有解码结果。
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * @param {{face:object, faceKey:'a'|'b', bounds:object, colors:object, maxEdge?:number}} input
 * @returns {Promise<{blob:Blob,width:number,height:number}|null>}
 */
export async function buildFaceComposite(input) {
  const face = input && input.face;
  const bounds = input && input.bounds;
  if (!face || !face.assetId || !bounds || !(bounds.maxX > bounds.minX) || !(bounds.maxY > bounds.minY)) {
    return null;
  }
  const maxEdge = clampEdge(input.maxEdge);
  const rangeX = bounds.maxX - bounds.minX;
  const rangeY = bounds.maxY - bounds.minY;
  const aspect = rangeX / rangeY;
  let width = maxEdge;
  let height = Math.round(maxEdge / aspect);
  if (height > maxEdge) {
    height = maxEdge;
    width = Math.round(maxEdge * aspect);
  }
  width = Math.max(1, width);
  height = Math.max(1, height);

  const meta = await loadTextureAssetMeta(face.assetId);
  if (!meta) return null;
  const level = meta.levels
    .slice()
    .sort((a, b) => (Number(a.width) || 0) - (Number(b.width) || 0))
    .find((item) => (Number(item.width) || Infinity) >= width);
  const source = await loadTextureAssetLevel(face.assetId, level ? level.level : 'master');
  if (!source || !source.blob) return null;
  const bitmap = await decodeBlob(source.blob);
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const base = input.faceKey === 'b'
    ? colorHex(input.colors && input.colors.b, '#7D9AC9')
    : colorHex(input.colors && input.colors.a, '#FFDD00');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const t = face.transform || {};
  const cx = Number(t.cx);
  const cy = Number(t.cy);
  const scale = Number(t.scale);
  const angle = Number(t.angle);
  if (![cx, cy, scale, angle].every(Number.isFinite) || !(scale > 0)) {
    return canvasToBlob(canvas).then((blob) => ({ blob, width, height }));
  }

  const pxPerWorld = width / rangeX;
  const imageW = Math.max(1, Number(face.imageWidth) * scale * pxPerWorld);
  const imageH = Math.max(1, Number(face.imageHeight) * scale * pxPerWorld);
  const centerX = (cx - bounds.minX) * pxPerWorld;
  const centerY = (bounds.maxY - cy) * pxPerWorld;
  ctx.save();
  ctx.translate(centerX, centerY);
  // 屏幕 y 向下；face 坐标逆时针为正，canvas rotate 顺时针为正。
  ctx.rotate(-angle);
  ctx.scale(t.flipX === true ? -1 : 1, t.flipY === true ? -1 : 1);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, -imageW / 2, -imageH / 2, imageW, imageH);
  ctx.restore();
  if (bitmap && typeof bitmap.close === 'function') bitmap.close();
  const blob = await canvasToBlob(canvas);
  return { blob, width, height };
}

/** 从 composite blob 创建 object URL，调用方负责 revoke。 */
export async function buildFaceCompositeUrl(input) {
  const result = await buildFaceComposite(input);
  if (!result) return null;
  const url = URL.createObjectURL(result.blob);
  return { url, width: result.width, height: result.height, revoke: () => URL.revokeObjectURL(url) };
}
