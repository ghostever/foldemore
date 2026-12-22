/**
 * 步骤模式「生成安装说明」：按取景框取景，导出 WebM 视频、PNG ZIP 或 PDF。
 *
 * 该模块不把取景框边框、工具栏、时间轴等 DOM 覆盖层带入画面；
 * 场景帧通过 scene.captureFrame 从 WebGPURenderer 画布裁剪，再合成页面背景。
 */
import { zip } from 'fflate';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmArrayBufferTarget } from 'webm-muxer';
import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4ArrayBufferTarget } from 'mp4-muxer';

export const INSTALL_GUIDE_VIDEO_FPS = 30;
export const INSTALL_GUIDE_VIDEO_SPEED_MIN = 1;
export const INSTALL_GUIDE_VIDEO_SPEED_MAX = 5;
export const INSTALL_GUIDE_VIDEO_SPEED_STEP = 0.5;
export const INSTALL_GUIDE_VIDEO_SPEED_DEFAULT = 1;
export const INSTALL_GUIDE_VIDEO_COVER_SECONDS = 0.1;
const PDF_JPEG_QUALITY = 0.95;
const VIDEO_BITRATE = 8_000_000;

export class InstallGuideExportError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'InstallGuideExportError';
    this.code = code;
  }
}

function abortError() {
  const error = new Error('Export aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError());
      return;
    }
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      reject(abortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
  });
}

function nextFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      reject(new InstallGuideExportError('canvas-encode-unavailable', '当前浏览器无法编码导出图片'));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new InstallGuideExportError('canvas-encode-failed', '导出图片编码失败'));
    }, type, quality);
  });
}

function blobToBytes(blob) {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function zipAsync(entries) {
  return new Promise((resolve, reject) => {
    zip(entries, { level: 6 }, (error, data) => (error ? reject(error) : resolve(data)));
  });
}

function normalizeBackground(value) {
  const text = typeof value === 'string' && value.trim() ? value.trim() : '#FDFBF7';
  return text;
}

function isTransparentBackground(value) {
  return value === null || value === 'transparent';
}

/** 把场景透明帧合成到页面背景；两个导出模式共用这个入口。 */
function composeFrame(rawCanvas, background) {
  if (!rawCanvas || rawCanvas.width <= 0 || rawCanvas.height <= 0) {
    throw new InstallGuideExportError('empty-frame', '场景帧为空');
  }
  const canvas = document.createElement('canvas');
  canvas.width = rawCanvas.width;
  canvas.height = rawCanvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new InstallGuideExportError('canvas-2d-unavailable', '当前浏览器无法创建 2D 导出画布');
  if (!isTransparentBackground(background)) {
    ctx.fillStyle = normalizeBackground(background);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(rawCanvas, 0, 0);
  return canvas;
}

function getCapture(scene) {
  if (!scene || typeof scene.captureFrame !== 'function') {
    throw new InstallGuideExportError('capture-unavailable', '当前场景不支持导出');
  }
  if (typeof scene.showTimelineFrame !== 'function') {
    throw new InstallGuideExportError('timeline-unavailable', '当前场景不支持时间轴导出');
  }
  return scene;
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(Number(radius) || 0, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** 导出时按步骤时间取当前提示牌上的步骤编号。 */
export function stepPromptLabelAt(prompt, time) {
  const labels = prompt && Array.isArray(prompt.labels) ? prompt.labels : [];
  if (labels.length === 0) return '';
  const holdEnds = prompt && Array.isArray(prompt.holdEnds) ? prompt.holdEnds : [];
  const t = Number(time) || 0;
  let index = holdEnds.findIndex((end) => t <= Number(end) + 1e-6);
  if (index < 0) index = labels.length - 1;
  return String(labels[index] || '');
}

/**
 * 步骤提示牌在取景框内时，把它按屏幕上的相对位置/比例合成到导出画布。
 * 提示牌的 DOM 矩形、取景框矩形都来自 `.pfd-canvas` 的 CSS 坐标。
 */
export function drawStepPromptOverlay(canvas, viewRect, prompt, time) {
  if (!canvas || !viewRect || !prompt || !prompt.rect) return;
  if (typeof canvas.getContext !== 'function') return;
  const p = prompt.rect;
  if (![p.left, p.top, p.width, p.height, viewRect.left, viewRect.top, viewRect.width, viewRect.height].every(Number.isFinite)) return;
  if (p.width <= 0 || p.height <= 0 || viewRect.width <= 0 || viewRect.height <= 0) return;
  const right = p.left + p.width;
  const bottom = p.top + p.height;
  const viewRight = viewRect.left + viewRect.width;
  const viewBottom = viewRect.top + viewRect.height;
  if (right <= viewRect.left || p.left >= viewRight || bottom <= viewRect.top || p.top >= viewBottom) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scaleX = canvas.width / viewRect.width;
  const scaleY = canvas.height / viewRect.height;
  const label = stepPromptLabelAt(prompt, time);
  const dot = label.indexOf('.');
  const major = dot >= 0 ? label.slice(0, dot) : label;
  const minor = dot >= 0 ? label.slice(dot) : '';
  const fontFamily = 'system-ui, -apple-system, sans-serif';
  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, -viewRect.left * scaleX, -viewRect.top * scaleY);
  ctx.save();
  ctx.shadowColor = 'rgba(27,37,75,0.14)';
  ctx.shadowOffsetY = 2;
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(253,251,247,0.93)';
  roundedRectPath(ctx, p.left, p.top, p.width, p.height, 16);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#1B254B';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (typeof prompt.labelText === 'string' && prompt.labelText) {
    ctx.font = '600 12px ' + fontFamily;
    ctx.fillText(prompt.labelText, p.left + 24, p.top + 16);
  }
  const baseline = p.top + 16 + 14.4 + 4 + 34;
  ctx.textBaseline = 'alphabetic';
  ctx.font = '500 34px ' + fontFamily;
  ctx.fillText(major, p.left + 24, baseline);
  if (minor) {
    const majorWidth = ctx.measureText(major).width;
    ctx.font = '500 20px ' + fontFamily;
    ctx.fillText(minor, p.left + 24 + majorWidth + 1, baseline);
  }
  ctx.restore();
}

/** 取一个带背景、取景框裁剪与步骤提示牌的完整导出帧（供照片缩略图/预览/下载复用）。 */
export async function captureInstallGuideFrame(options = {}) {
  const scene = getCapture(options.scene);
  const canvas = await captureAt(scene, options.timeline, options.rect, Number(options.time) || 0, options.background);
  drawStepPromptOverlay(canvas, options.rect, options.prompt, Number(options.time) || 0);
  return canvas;
}

/**
 * 捕获某个时间点并合成背景。
 * @returns {Promise<HTMLCanvasElement>}
 */
async function captureAt(scene, timeline, rect, time, background) {
  scene.showTimelineFrame(timeline, time);
  const raw = await scene.captureFrame(rect, { background });
  return composeFrame(raw, background);
}

function makeItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new InstallGuideExportError('empty-items', '没有可导出的步骤');
  }
  return items.map((item, index) => ({
    time: Math.max(0, Number(item.time) || 0),
    name: typeof item.name === 'string' && item.name ? item.name : String(index + 1),
  }));
}

async function makeImagePages({ scene, timeline, items, rect, background, prompt, signal, onProgress, format }) {
  const list = makeItems(items);
  const pages = [];
  for (let i = 0; i < list.length; i += 1) {
    throwIfAborted(signal);
    const canvas = await captureAt(scene, timeline, rect, list[i].time, background);
    drawStepPromptOverlay(canvas, rect, prompt, list[i].time);
    const mime = format === 'pdf' ? 'image/jpeg' : 'image/png';
    const blob = await canvasToBlob(canvas, mime, format === 'pdf' ? PDF_JPEG_QUALITY : undefined);
    pages.push({
      name: list[i].name,
      bytes: await blobToBytes(blob),
      width: canvas.width,
      height: canvas.height,
    });
    if (typeof onProgress === 'function') onProgress({ done: i + 1, total: list.length, time: list[i].time });
    throwIfAborted(signal);
    if (i + 1 < list.length) await nextFrame();
  }
  return pages;
}

/** 模式 2：每张步骤结束帧 PNG，打包 ZIP。 */
export async function exportInstallGuideZip(options = {}) {
  const scene = getCapture(options.scene);
  const pages = await makeImagePages({
    scene,
    timeline: options.timeline,
    items: options.items,
    rect: options.rect,
    background: options.background,
    prompt: options.prompt,
    signal: options.signal,
    onProgress: options.onProgress,
    format: 'zip',
  });
  const entries = {};
  for (const page of pages) entries[page.name.endsWith('.png') ? page.name : page.name + '.png'] = page.bytes;
  const bytes = await zipAsync(entries);
  return {
    blob: new Blob([bytes], { type: 'application/zip' }),
    filename: options.filename || 'step-guide.zip',
    frameCount: pages.length,
    width: pages[0] && pages[0].width,
    height: pages[0] && pages[0].height,
  };
}

function u8(text) {
  return new TextEncoder().encode(text);
}

function joinChunks(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/**
 * 最小 PDF 组装器：每页一张 JPEG，页面尺寸等于图片像素尺寸（满幅）。
 * @param {{bytes: Uint8Array, width: number, height: number}[]} pages
 */
export function buildPdfFromJpegs(pages) {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error('empty-pdf');
  const chunks = [];
  let length = 0;
  const push = (value) => {
    const bytes = typeof value === 'string' ? u8(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };
  const offsets = [];
  const object = (id, bodyBuilder) => {
    offsets[id] = length;
    push(String(id) + ' 0 obj\n');
    bodyBuilder();
    push('\nendobj\n');
  };
  const pageIds = pages.map((_, i) => 3 + i * 3);
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => push('<< /Type /Pages /Kids [' + pageIds.map((id) => `${id} 0 R`).join(' ') + '] /Count ' + pages.length + ' >>'));
  pages.forEach((page, i) => {
    const pageId = 3 + i * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const width = Math.max(1, Math.round(Number(page.width) || 1));
    const height = Math.max(1, Math.round(Number(page.height) || 1));
    const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = u8(content);
    object(pageId, () => push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    ));
    object(contentId, () => {
      push('<< /Length ' + contentBytes.length + ' >>\nstream\n');
      push(contentBytes);
      push('endstream');
    });
    object(imageId, () => {
      push(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>\nstream\n`,
      );
      push(page.bytes);
      push('\nendstream');
    });
  });
  const xrefAt = length;
  push('xref\n0 ' + (offsets.length) + '\n');
  push('0000000000 65535 f \n');
  for (let id = 1; id < offsets.length; id += 1) {
    push(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  }
  push('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');
  return joinChunks(chunks);
}

/** 模式 2 的 PDF 版本：每页一张高质量 JPEG，满幅输出。 */
export async function exportInstallGuidePdf(options = {}) {
  const scene = getCapture(options.scene);
  const pages = await makeImagePages({
    scene,
    timeline: options.timeline,
    items: options.items,
    rect: options.rect,
    background: options.background,
    prompt: options.prompt,
    signal: options.signal,
    onProgress: options.onProgress,
    format: 'pdf',
  });
  const bytes = buildPdfFromJpegs(pages);
  return {
    blob: new Blob([bytes], { type: 'application/pdf' }),
    filename: options.filename || 'step-guide.pdf',
    frameCount: pages.length,
    width: pages[0] && pages[0].width,
    height: pages[0] && pages[0].height,
  };
}

export function normalizeInstallGuideVideoSpeed(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return INSTALL_GUIDE_VIDEO_SPEED_DEFAULT;
  const stepped = Math.round(number / INSTALL_GUIDE_VIDEO_SPEED_STEP) * INSTALL_GUIDE_VIDEO_SPEED_STEP;
  return Math.min(INSTALL_GUIDE_VIDEO_SPEED_MAX, Math.max(INSTALL_GUIDE_VIDEO_SPEED_MIN, stepped));
}

function normalizeInstallGuideVideoFormat(value) {
  return value === 'webm' ? 'webm' : 'mp4';
}

function evenVideoDimension(value) {
  const n = Math.max(2, Math.round(Number(value) || 0));
  return n % 2 === 0 ? n : n + 1;
}

const WEBM_VIDEO_CODECS = [
  { codec: 'vp09.00.10.08', muxerCodec: 'V_VP9' },
  { codec: 'vp8', muxerCodec: 'V_VP8' },
];

// MP4/H.264：优先常见 Baseline，分辨率较大时继续尝试 Main/High。
const MP4_VIDEO_CODECS = [
  { codec: 'avc1.42001f', muxerCodec: 'avc' },
  { codec: 'avc1.4d0028', muxerCodec: 'avc' },
  { codec: 'avc1.640028', muxerCodec: 'avc' },
];

async function chooseVideoEncoderConfig(format, width, height, fps) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const candidates = format === 'mp4' ? MP4_VIDEO_CODECS : WEBM_VIDEO_CODECS;
  for (const candidate of candidates) {
    const config = {
      codec: candidate.codec,
      width,
      height,
      bitrate: VIDEO_BITRATE,
      framerate: fps,
      ...(format === 'mp4' ? { avc: { format: 'avc' } } : {}),
    };
    try {
      if (typeof VideoEncoder.isConfigSupported === 'function') {
        const support = await VideoEncoder.isConfigSupported(config);
        if (!support || !support.supported) continue;
      }
      return { ...candidate, format, config };
    } catch { /* 尝试下一个编码器 */ }
  }
  return null;
}

/** 本机 Node 服务是否提供 ffmpeg H.264 兜底编码。 */
export async function supportsLocalMp4Transcode() {
  try {
    if (typeof fetch !== 'function') return false;
    const response = await fetch('/api/video/capabilities', { method: 'GET', cache: 'no-store' });
    if (!response.ok) return false;
    const data = await response.json();
    return !!(data && data.available === true);
  } catch {
    return false;
  }
}

/** 把浏览器已经生成的 WebM 交给本机服务，用 ffmpeg 转成 MP4。 */
export async function transcodeVideoBlobToMp4(blob, options = {}) {
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0) {
    throw new InstallGuideExportError('empty-video', '没有可转码的视频帧');
  }
  const signal = options.signal;
  throwIfAborted(signal);
  if (typeof fetch !== 'function') {
    throw new InstallGuideExportError('local-mp4-unavailable', '当前环境无法连接本机转码服务');
  }
  if (typeof options.onProgress === 'function') options.onProgress({ done: 1, total: 1, phase: 'transcode' });
  let response;
  try {
    response = await fetch('/api/video/transcode-mp4', {
      method: 'POST',
      headers: { 'Content-Type': 'video/webm' },
      body: blob,
      signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new InstallGuideExportError('local-mp4-fetch-failed', '无法连接本机 MP4 转码服务');
  }
  if (!response.ok) {
    let code = '';
    let detail = '';
    try {
      const data = await response.json();
      code = data && typeof data.error === 'string' ? data.error : '';
      detail = data && typeof data.message === 'string' ? data.message : '';
    } catch { /* 忽略非 JSON 错误 */ }
    if (code === 'ffmpeg-unavailable') {
      throw new InstallGuideExportError('local-mp4-unavailable', '本机没有可用的 ffmpeg，无法转码 MP4');
    }
    if (code === 'body-too-large') {
      throw new InstallGuideExportError('local-mp4-too-large', '视频文件过大，无法在本机转码');
    }
    throw new InstallGuideExportError(
      'local-mp4-failed',
      detail ? '本机转码 MP4 失败：' + detail.slice(0, 240) : '本机转码 MP4 失败',
    );
  }
  const out = await response.blob();
  if (!out || out.size <= 0) throw new InstallGuideExportError('local-mp4-empty', '本机转码没有得到 MP4 文件');
  if (typeof options.onProgress === 'function') options.onProgress({ done: 1, total: 1, phase: 'transcode' });
  return {
    blob: out,
    filename: options.filename || 'step-guide.mp4',
    frameCount: options.frameCount,
    width: options.width,
    height: options.height,
    fps: options.fps,
    duration: options.duration,
    sourceDuration: options.sourceDuration,
    speed: options.speed,
    format: 'mp4',
    mimeType: 'video/mp4',
    localTranscode: true,
  };
}

/** 当前浏览器是否支持 MP4（H.264）视频编码；用于导出弹窗禁用不可用选项。 */
export async function supportsInstallGuideMp4(width = 1280, height = 720, fps = INSTALL_GUIDE_VIDEO_FPS) {
  const w = evenVideoDimension(width);
  const h = evenVideoDimension(height);
  const f = Math.max(1, Math.min(60, Number(fps) || INSTALL_GUIDE_VIDEO_FPS));
  return !!(await chooseVideoEncoderConfig('mp4', w, h, f));
}

/** 视频封面：可选择在输出开头前导展示的静态镜头时长（固定 0.1 秒）。 */
export function installGuideVideoCoverFrameCount(fps = INSTALL_GUIDE_VIDEO_FPS) {
  const f = Math.max(1, Math.min(60, Number(fps) || INSTALL_GUIDE_VIDEO_FPS));
  return Math.max(1, Math.round(INSTALL_GUIDE_VIDEO_COVER_SECONDS * f));
}

/** null/undefined = 不添加封面；否则把封面时间夹在原时间轴范围内。 */
export function normalizeInstallGuideVideoCoverTime(value, sourceDuration = 0) {
  if (value === null || value === undefined || value === '') return null;
  const time = Number(value);
  if (!Number.isFinite(time)) return null;
  const total = Math.max(0, Number(sourceDuration) || 0);
  return Math.min(total, Math.max(0, time));
}

function pickVideoMimeType() {
  if (typeof MediaRecorder === 'undefined') throw new InstallGuideExportError('media-recorder-unavailable', '当前浏览器不支持视频录制');
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  if (typeof MediaRecorder.isTypeSupported === 'function') {
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) return type;
    }
  }
  return 'video/webm';
}

/** 模式 1 的确定性版本：WebCodecs 按精确时间戳编码 VP9/VP8（WebM）或 H.264（MP4）。 */
async function exportInstallGuideVideoCodec(options = {}) {
  const scene = getCapture(options.scene);
  const timeline = options.timeline;
  const rect = options.rect;
  const background = options.background;
  const prompt = options.prompt;
  const format = normalizeInstallGuideVideoFormat(options.format);
  const fps = Math.max(1, Math.min(60, Number(options.fps) || INSTALL_GUIDE_VIDEO_FPS));
  const sourceDuration = Math.max(0, Number(options.duration) || 0);
  const speed = normalizeInstallGuideVideoSpeed(options.speed);
  const duration = sourceDuration / speed;
  const coverTime = normalizeInstallGuideVideoCoverTime(options.coverTime, sourceDuration);
  const coverFrames = coverTime === null ? 0 : installGuideVideoCoverFrameCount(fps);
  const signal = options.signal;
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new InstallGuideExportError(
      format === 'mp4' ? 'mp4-unsupported' : 'webcodecs-unsupported',
      format === 'mp4' ? '当前浏览器不支持 MP4（H.264）视频编码' : '当前浏览器不支持离线视频编码',
    );
  }
  const contentFrames = Math.max(1, Math.round(duration * fps));
  const totalFrames = contentFrames + coverFrames;
  const initialTime = coverTime === null ? 0 : coverTime;
  const first = await captureAt(scene, timeline, rect, initialTime, background);
  const out = document.createElement('canvas');
  // H.264 编码器通常要求宽高为偶数；MP4 输出向上取偶，WebM 保持原尺寸。
  out.width = format === 'mp4' ? evenVideoDimension(first.width) : first.width;
  out.height = format === 'mp4' ? evenVideoDimension(first.height) : first.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new InstallGuideExportError('canvas-2d-unavailable', '当前浏览器无法创建 2D 导出画布');
  const chosen = await chooseVideoEncoderConfig(format, out.width, out.height, fps);
  if (!chosen) {
    throw new InstallGuideExportError(
      format === 'mp4' ? 'mp4-unsupported' : 'webcodecs-unsupported',
      format === 'mp4' ? '当前浏览器不支持 MP4（H.264）视频编码' : '当前浏览器不支持 WebM 视频编码',
    );
  }
  ctx.fillStyle = normalizeBackground(background);
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(first, 0, 0, out.width, out.height);
  drawStepPromptOverlay(out, rect, prompt, initialTime);

  const target = format === 'mp4' ? new Mp4ArrayBufferTarget() : new WebmArrayBufferTarget();
  const muxerOptions = {
    target,
    video: { codec: chosen.muxerCodec, width: out.width, height: out.height, frameRate: fps },
    firstTimestampBehavior: 'strict',
  };
  if (format === 'mp4') muxerOptions.fastStart = 'in-memory';
  const muxer = format === 'mp4' ? new Mp4Muxer(muxerOptions) : new WebmMuxer(muxerOptions);
  let encoderError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try { muxer.addVideoChunk(chunk, meta); } catch (error) { encoderError = error; }
    },
    error: (error) => { encoderError = error; },
  });
  try {
    encoder.configure(chosen.config);
    const frameDuration = 1_000_000 / fps;
    const keyEvery = Math.max(1, Math.round(fps * 2));
    for (let i = 0; i < totalFrames; i += 1) {
      throwIfAborted(signal);
      if (encoderError) throw encoderError;
      if (i >= coverFrames) {
        const originalIndex = i - coverFrames;
        if (coverFrames > 0 || originalIndex > 0) {
          // 输出时间 × speed = 源时间；所有镜头/透明度/提示牌都按缩放后的时间采样。
          const t = Math.min(sourceDuration, (originalIndex / fps) * speed);
          const frame = await captureAt(scene, timeline, rect, t, background);
          ctx.fillStyle = normalizeBackground(background);
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.drawImage(frame, 0, 0, out.width, out.height);
          drawStepPromptOverlay(out, rect, prompt, t);
        }
      }
      const videoFrame = new VideoFrame(out, {
        timestamp: Math.round(i * frameDuration),
        duration: Math.round(frameDuration),
      });
      encoder.encode(videoFrame, { keyFrame: i % keyEvery === 0 });
      videoFrame.close();
      if (typeof options.onProgress === 'function') {
        options.onProgress({ done: i + 1, total: totalFrames, phase: 'video' });
      }
      while (encoder.encodeQueueSize > 6) await wait(0, signal);
    }
    await encoder.flush();
    if (encoderError) throw encoderError;
    encoder.close();
    muxer.finalize();
  } catch (error) {
    try { encoder.close(); } catch { /* 忽略 */ }
    throw error;
  }
  return {
    blob: new Blob([target.buffer], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' }),
    filename: options.filename || (format === 'mp4' ? 'step-guide.mp4' : 'step-guide.webm'),
    frameCount: totalFrames,
    width: out.width,
    height: out.height,
    fps,
    duration: duration + coverFrames / fps,
    contentDuration: duration,
    sourceDuration,
    speed,
    coverTime,
    coverDuration: coverFrames / fps,
    format,
    mimeType: format === 'mp4' ? 'video/mp4' : 'video/webm',
  };
}

/** 模式 1 的兼容回退：按 30fps 实时驱动离屏导出画布，由 MediaRecorder 生成 WebM。 */
async function exportInstallGuideVideoRecorder(options = {}) {
  const scene = getCapture(options.scene);
  const timeline = options.timeline;
  const rect = options.rect;
  const background = options.background;
  const prompt = options.prompt;
  const fps = Math.max(1, Math.min(60, Number(options.fps) || INSTALL_GUIDE_VIDEO_FPS));
  const sourceDuration = Math.max(0, Number(options.duration) || 0);
  const speed = normalizeInstallGuideVideoSpeed(options.speed);
  const duration = sourceDuration / speed;
  const coverTime = normalizeInstallGuideVideoCoverTime(options.coverTime, sourceDuration);
  const coverFrames = coverTime === null ? 0 : installGuideVideoCoverFrameCount(fps);
  const signal = options.signal;
  if (typeof HTMLCanvasElement === 'undefined') throw new InstallGuideExportError('canvas-unavailable', '当前环境不支持视频导出');
  throwIfAborted(signal);

  const contentFrames = Math.max(1, Math.ceil(duration * fps - 1e-9)) + 1;
  const totalFrames = contentFrames + coverFrames;
  const initialTime = coverTime === null ? 0 : coverTime;
  // 先取首帧，确定取景框原生像素输出尺寸和视频编码器需要的画布。
  const first = await captureAt(scene, timeline, rect, initialTime, background);
  const out = document.createElement('canvas');
  out.width = first.width;
  out.height = first.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new InstallGuideExportError('canvas-2d-unavailable', '当前浏览器无法创建 2D 导出画布');
  const draw = (frame) => ctx.drawImage(frame, 0, 0, out.width, out.height);
  ctx.fillStyle = normalizeBackground(background);
  ctx.fillRect(0, 0, out.width, out.height);
  draw(first);
  drawStepPromptOverlay(out, rect, prompt, initialTime);
  if (typeof out.captureStream !== 'function') throw new InstallGuideExportError('capture-stream-unavailable', '当前浏览器不支持画布视频流');
  let stream = out.captureStream(0);
  let videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack || typeof videoTrack.requestFrame !== 'function') {
    try { for (const track of stream.getTracks()) track.stop(); } catch { /* 忽略 */ }
    stream = out.captureStream(fps);
    videoTrack = null;
  }
  const mimeType = pickVideoMimeType();
  let recorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_BITRATE });
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw new InstallGuideExportError('media-recorder-failed', error && error.message ? error.message : '视频录制器创建失败');
  }
  const chunks = [];
  let recorderError = null;
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onerror = (event) => {
    recorderError = event && event.error ? event.error : new InstallGuideExportError('media-recorder-error', '视频录制失败');
  };
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  // fps=0 的 canvas 流只在 requestFrame 时取帧；每帧显式请求，避免 hold 期间画面不变被录制器丢弃，
  // 从而让 WebM 时长与时间轴时长一致。
  if (videoTrack) videoTrack.requestFrame();
  const frameMs = 1000 / fps;
  try {
    for (let i = 0; i < totalFrames; i += 1) {
      throwIfAborted(signal);
      if (recorderError) throw recorderError;
      if (i > 0) {
        let frameTime = null;
        if (i >= coverFrames) {
          const originalIndex = i - coverFrames;
          if (coverFrames > 0 || originalIndex > 0) {
            frameTime = Math.min(sourceDuration, (originalIndex / fps) * speed);
          }
        }
        if (frameTime !== null) {
          const frame = await captureAt(scene, timeline, rect, frameTime, background);
          ctx.fillStyle = normalizeBackground(background);
          ctx.fillRect(0, 0, out.width, out.height);
          draw(frame);
          drawStepPromptOverlay(out, rect, prompt, frameTime);
        }
        if (videoTrack && (frameTime !== null || i < coverFrames)) videoTrack.requestFrame();
      }
      if (typeof options.onProgress === 'function') {
        options.onProgress({ done: i + 1, total: totalFrames, phase: 'video' });
      }
      await wait(frameMs, signal);
    }
    await wait(frameMs, signal);
  } catch (error) {
    try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* 忽略 */ }
    for (const track of stream.getTracks()) track.stop();
    try { await stopped; } catch { /* 忽略 */ }
    throw error;
  }
  if (recorderError) {
    for (const track of stream.getTracks()) track.stop();
    throw recorderError;
  }
  try {
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
  return {
    blob: new Blob(chunks, { type: mimeType.split(';')[0] }),
    filename: options.filename || 'step-guide.webm',
    frameCount: totalFrames,
    width: out.width,
    height: out.height,
    fps,
    duration: duration + coverFrames / fps,
    contentDuration: duration,
    sourceDuration,
    speed,
    coverTime,
    coverDuration: coverFrames / fps,
    format: 'webm',
    mimeType,
  };
}


/** 模式 1：优先确定性 WebCodecs（MP4 默认 / WebM 可选），WebM 在不支持时回退 MediaRecorder。 */
export async function exportInstallGuideVideo(options = {}) {
  const format = normalizeInstallGuideVideoFormat(options.format);
  const nextOptions = { ...options, format };
  if (format === 'mp4') {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      throw new InstallGuideExportError('mp4-unsupported', '当前浏览器不支持 MP4（H.264）视频编码');
    }
    return await exportInstallGuideVideoCodec(nextOptions);
  }
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    try {
      return await exportInstallGuideVideoCodec(nextOptions);
    } catch (error) {
      if (!error || error.code !== 'webcodecs-unsupported') throw error;
      // 继续尝试 MediaRecorder 回退
    }
  }
  return exportInstallGuideVideoRecorder(nextOptions);
}
