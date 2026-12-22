/**
 * 时间轴数据模型与纯采样函数。
 *
 * 轨道按根装配组组织：
 *   root track: { id, rootPartId, channels: { pose, position, rotation } }
 *   camera track: { id: 'camera', channels: { camera } }
 *
 * 关键帧通道彼此独立；本模块只做数据归一化、旧快照迁移和数值采样，
 * 不依赖 DOM / Three.js / store。
 */

export const DEFAULT_TIMELINE_DURATION = 5;
export const MIN_TIMELINE_DURATION = 0.1;
export const MAX_TIMELINE_DURATION = 3600;
export const TIMELINE_KEY_TIME_EPS = 1e-3;

const IDENTITY_QUAT = [0, 0, 0, 1];
const IDENTITY_POSITION = [0, 0, 0];

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clampTime(value, duration) {
  return Math.min(duration, Math.max(0, finiteNumber(value, 0)));
}

function normalizeDuration(value) {
  const n = finiteNumber(value, DEFAULT_TIMELINE_DURATION);
  return Math.min(MAX_TIMELINE_DURATION, Math.max(MIN_TIMELINE_DURATION, n));
}

function normalizeVec3(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const out = value.slice(0, 3).map((v) => Number(v));
  return out.every((v) => Number.isFinite(v)) ? out : null;
}

function normalizeQuat(value) {
  if (!Array.isArray(value) || value.length < 4) return null;
  const out = value.slice(0, 4).map((v) => Number(v));
  if (!out.every((v) => Number.isFinite(v))) return null;
  const len = Math.hypot(out[0], out[1], out[2], out[3]);
  if (len < 1e-9) return IDENTITY_QUAT.slice();
  return out.map((v) => v / len);
}

function normalizePoseValue(value) {
  const out = {};
  if (!isObject(value)) return out;
  for (const id of Object.keys(value)) {
    const n = Number(value[id]);
    if (Number.isFinite(n)) out[id] = n;
  }
  return out;
}

export function normalizeTimelineCamera(value) {
  if (!isObject(value)) return null;
  const theta = Number(value.theta);
  const phi = Number(value.phi);
  const radius = Number(value.radius);
  const target = normalizeVec3(value.target);
  if (!Number.isFinite(theta) || !Number.isFinite(phi) || !Number.isFinite(radius) || !target) return null;
  if (radius <= 0) return null;
  return {
    theta,
    phi: Math.min(Math.PI, Math.max(0, phi)),
    radius: Math.max(1e-4, radius),
    target,
  };
}

function makeKeyId(channel, time, index) {
  return `${channel}-${Math.round(time * 1000)}-${index}`;
}

function normalizeKeys(rawKeys, duration, kind) {
  const list = [];
  if (!Array.isArray(rawKeys)) return list;
  for (let i = 0; i < rawKeys.length; i += 1) {
    const raw = rawKeys[i];
    if (!isObject(raw)) continue;
    const time = clampTime(raw.time, duration);
    let value;
    if (kind === 'pose') value = normalizePoseValue(raw.value);
    else if (kind === 'position') value = normalizeVec3(raw.value);
    else if (kind === 'rotation') value = normalizeQuat(raw.value);
    else if (kind === 'camera') value = normalizeTimelineCamera(raw.value);
    else if (kind === 'visibility') value = raw.value === true ? true : raw.value === false ? false : null;
    else if (kind === 'opacity') {
      const n = Number(raw.value);
      value = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
    }
    else value = null;
    if (value === null) continue;
    if (kind === 'pose' && Object.keys(value).length === 0) continue;
    list.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeKeyId(kind, time, i),
      time,
      value,
    });
  }
  list.sort((a, b) => a.time - b.time);
  const deduped = [];
  const ids = new Set();
  for (const key of list) {
    // 同一通道同一时刻只保留最后一个。
    const previous = deduped[deduped.length - 1];
    if (previous && Math.abs(previous.time - key.time) < TIMELINE_KEY_TIME_EPS) {
      deduped[deduped.length - 1] = key;
      continue;
    }
    let id = key.id;
    while (ids.has(id)) id += '_';
    ids.add(id);
    deduped.push({ ...key, id });
  }
  return deduped;
}

function normalizeTrackChannels(rawChannels, duration, kind) {
  const channels = {};
  const source = isObject(rawChannels) ? rawChannels : {};
  for (const channel of ['pose', 'position', 'rotation', 'opacity']) {
    channels[channel] = {
      keys: normalizeKeys(source[channel] && source[channel].keys, duration, channel),
    };
  }
  if (kind === 'camera') {
    channels.camera = { keys: normalizeKeys(source.camera && source.camera.keys, duration, 'camera') };
  } else {
    channels.visibility = { keys: normalizeKeys(source.visibility && source.visibility.keys, duration, 'visibility') };
  }
  return channels;
}

/** 归一化并修复时间轴；空/非法数据返回空时间轴。 */
export function normalizeTimeline(value) {
  if (!isObject(value)) return createTimeline();
  const duration = normalizeDuration(value.duration);
  const tracks = [];
  const seen = new Set();
  if (Array.isArray(value.tracks)) {
    for (const raw of value.tracks) {
      if (!isObject(raw)) continue;
      if (raw.type === 'camera' || raw.id === 'camera') {
        if (seen.has('camera')) continue;
        seen.add('camera');
        tracks.push({
          id: 'camera',
          type: 'camera',
          channels: normalizeTrackChannels(raw.channels, duration, 'camera'),
        });
        continue;
      }
      const rootPartId =
        typeof raw.rootPartId === 'string' && raw.rootPartId
          ? raw.rootPartId
          : typeof raw.id === 'string' && raw.id.startsWith('root:')
            ? raw.id.slice(5)
            : null;
      if (!rootPartId || seen.has(rootPartId)) continue;
      seen.add(rootPartId);
      tracks.push({
        id: `root:${rootPartId}`,
        type: 'root',
        rootPartId,
        channels: normalizeTrackChannels(raw.channels, duration, 'root'),
      });
    }
  }
  return {
    duration,
    tracks,
    ...(value.rotationConvention === 2 ? { rotationConvention: 2 } : {}),
  };
}

export function createTimeline() {
  return { duration: DEFAULT_TIMELINE_DURATION, tracks: [], rotationConvention: 2 };
}

/** 缓入缓出（统一，不做 per-key easing）。 */
function ease(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function findAround(keys, time) {
  if (!keys || keys.length === 0) return null;
  if (time <= keys[0].time) return { before: keys[0], after: keys[0], t: 0 };
  const last = keys[keys.length - 1];
  if (time >= last.time) return { before: last, after: last, t: 0 };
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const before = keys[lo];
  const after = keys[hi];
  const span = after.time - before.time;
  return { before, after, t: span > 1e-9 ? ease((time - before.time) / span) : 0 };
}

function shortestAngleDelta(from, to) {
  let delta = to - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

function interpolatePose(before, after, t) {
  const out = {};
  const ids = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const id of ids) {
    const a = finiteNumber(before && before[id], 0);
    const b = finiteNumber(after && after[id], 0);
    out[id] = a + (b - a) * t;
  }
  return out;
}

function interpolateCamera(before, after, t) {
  if (!before || !after) return before || after || null;
  return {
    theta: before.theta + shortestAngleDelta(before.theta, after.theta) * t,
    phi: before.phi + (after.phi - before.phi) * t,
    radius: before.radius + (after.radius - before.radius) * t,
    target: [
      before.target[0] + (after.target[0] - before.target[0]) * t,
      before.target[1] + (after.target[1] - before.target[1]) * t,
      before.target[2] + (after.target[2] - before.target[2]) * t,
    ],
  };
}

/** 采样单个通道；无关键帧返回 null。 */
export function sampleTimelineChannel(keys, time) {
  const around = findAround(keys, time);
  if (!around) return null;
  if (around.t <= 0 || around.before === around.after) return around.before.value;
  const { before, after, t } = around;
  if (before.value == null || after.value == null) return before.value || after.value;
  // channel type inferred from key value shape at caller below; here handle common shapes.
  if (Array.isArray(before.value) && before.value.length === 3) {
    return [
      before.value[0] + (after.value[0] - before.value[0]) * t,
      before.value[1] + (after.value[1] - before.value[1]) * t,
      before.value[2] + (after.value[2] - before.value[2]) * t,
    ];
  }
  if (Array.isArray(before.value) && before.value.length === 4) {
    return slerpQuat(before.value, after.value, t);
  }
  if (isObject(before.value) && 'theta' in before.value) {
    return interpolateCamera(before.value, after.value, t);
  }
  if (isObject(before.value)) return interpolatePose(before.value, after.value, t);
  if (typeof before.value === 'number' && typeof after.value === 'number') {
    return before.value + (after.value - before.value) * t;
  }
  return around.before.value;
}

function slerpQuat(a, b, t) {
  let ax = a[0], ay = a[1], az = a[2], aw = a[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
    dot = -dot;
  }
  if (dot > 0.9995) {
    const out = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, aw + (bw - aw) * t];
    const len = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
    return out.map((v) => v / len);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return [ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb];
}

/** freeMatrix（列主序 T*R）→ position + quaternion。 */
export function decomposeFreeMatrix(value) {
  if (!Array.isArray(value) || value.length !== 16) {
    return { position: IDENTITY_POSITION.slice(), rotation: IDENTITY_QUAT.slice() };
  }
  const m = value.map((v) => finiteNumber(v, 0));
  // Three.js 矩阵是列主序：m[0..10] 不能直接当作行主序 m00..m22。
  const m00 = m[0];
  const m01 = m[4];
  const m02 = m[8];
  const m10 = m[1];
  const m11 = m[5];
  const m12 = m[9];
  const m20 = m[2];
  const m21 = m[6];
  const m22 = m[10];
  const trace = m00 + m11 + m22;
  let x, y, z, w;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
    w = (m21 - m12) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    y = 0.25 * s;
    x = (m01 + m10) / s;
    z = (m12 + m21) / s;
    w = (m02 - m20) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    z = 0.25 * s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    w = (m10 - m01) / s;
  }
  return {
    position: [m[12], m[13], m[14]],
    rotation: normalizeQuat([x, y, z, w]) || IDENTITY_QUAT.slice(),
  };
}

/** position + quaternion → freeMatrix（列主序 T*R）。 */
export function composeFreeMatrix(position, rotation) {
  const p = normalizeVec3(position) || IDENTITY_POSITION;
  const q = normalizeQuat(rotation) || IDENTITY_QUAT;
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy), 0,
    2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx), 0,
    2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy), 0,
    p[0], p[1], p[2], 1,
  ];
}

/** 根零件局部几何中心（旋转/缩放 pivot）。 */
function rootPartCenter(state, rootPartId) {
  const part = state && state.parts ? state.parts[rootPartId] : null;
  const ring = part && Array.isArray(part.rings) && Array.isArray(part.rings[0]) ? part.rings[0] : [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of ring) {
    const x = Number(point && point[0]);
    const y = Number(point && point[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!(maxX >= minX) || !(maxY >= minY)) return [0, 0, 0];
  const thickness = Math.max(0, finiteNumber(state && state.globalThickness, 0));
  return [(minX + maxX) / 2, (minY + maxY) / 2, -thickness / 2];
}

function rotateVecByQuat(value, vec) {
  const q = Array.isArray(value) && value.length >= 4 ? value : IDENTITY_QUAT;
  const x = finiteNumber(q[0]), y = finiteNumber(q[1]), z = finiteNumber(q[2]), w = finiteNumber(q[3]);
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * vec[0] + 2 * (xy - wz) * vec[1] + 2 * (xz + wy) * vec[2],
    2 * (xy + wz) * vec[0] + (1 - 2 * (xx + zz)) * vec[1] + 2 * (yz - wx) * vec[2],
    2 * (xz - wy) * vec[0] + 2 * (yz + wx) * vec[1] + (1 - 2 * (xx + yy)) * vec[2],
  ];
}

function keyTimes(keys) {
  return (Array.isArray(keys) ? keys : [])
    .map((key) => Number(key && key.time))
    .filter((time) => Number.isFinite(time));
}

/**
 * 根组旋转应围绕根零件中心，而不是世界原点。
 * position/rotation 通道分开采样时，先把关键帧姿态换成“根中心轨迹”，
 * 中间帧再按轨迹插值 + 四元数插值，避免 f(t)=lerp(T)+slerp(R) 产生的
 * 绕世界原点大圆弧。
 */
function interpolateRootFree(track, t, root, state) {
  const posKeys = track.channels.position.keys;
  const rotKeys = track.channels.rotation.keys;
  if (posKeys.length === 0 && rotKeys.length === 0) return null;
  const current = decomposeFreeMatrix(root.freeMatrix);
  const center = rootPartCenter(state, track.rootPartId);
  const times = Array.from(new Set([...keyTimes(posKeys), ...keyTimes(rotKeys)])).sort((a, b) => a - b);
  if (times.length === 0) return null;
  const pivotKeys = times.map((at) => {
    const pos = sampleTimelineChannel(posKeys, at);
    const rot = sampleTimelineChannel(rotKeys, at);
    const p = pos || current.position;
    const q = rot || current.rotation;
    const rc = rotateVecByQuat(q, center);
    return { time: at, value: [p[0] + rc[0], p[1] + rc[1], p[2] + rc[2]] };
  });
  const rotation = sampleTimelineChannel(rotKeys, t) || current.rotation;
  const pivot = sampleTimelineChannel(pivotKeys, t) || pivotKeys[0].value;
  const rc = rotateVecByQuat(rotation, center);
  return composeFreeMatrix(
    [pivot[0] - rc[0], pivot[1] - rc[1], pivot[2] - rc[2]],
    rotation,
  );
}


/** 可见性通道是步进信号：在关键帧时刻切换，不做插值。 */
export function sampleTimelineVisibility(keys, time) {
  const around = findAround(keys, time);
  if (!around) return null;
  return around.before.value;
}

/** 采样整条时间轴，返回需要覆盖的零件值 + 镜头。 */
export function sampleTimeline(timeline, time, state) {
  const normalized = normalizeTimeline(timeline);
  const t = clampTime(time, normalized.duration);
  const parts = {};
  const visibility = {};
  const opacity = {};
  let camera = null;
  const roots = isObject(state && state.parts) ? state.parts : {};
  for (const track of normalized.tracks) {
    if (track.type === 'camera') {
      const sampled = sampleTimelineChannel(track.channels.camera.keys, t);
      if (sampled) camera = sampled;
      continue;
    }
    const rootPartId = track.rootPartId;
    if (!rootPartId || !roots[rootPartId]) continue;
    const visible = sampleTimelineVisibility(
      track.channels.visibility && track.channels.visibility.keys,
      t,
    );
    if (visible !== null && visible !== undefined) visibility[rootPartId] = visible;
    const pose = sampleTimelineChannel(track.channels.pose.keys, t);
    if (pose) {
      for (const id of Object.keys(pose)) {
        if (!roots[id]) continue;
        parts[id] = { ...(parts[id] || {}), foldStep: pose[id] };
      }
    }
    const opacityValue = sampleTimelineChannel(
      track.channels.opacity && track.channels.opacity.keys,
      t,
    );
    if (typeof opacityValue === 'number') opacity[rootPartId] = opacityValue;
    const free = interpolateRootFree(track, t, roots[rootPartId], state);
    if (free) {
      parts[rootPartId] = {
        ...(parts[rootPartId] || {}),
        freeMatrix: free,
      };
    }
  }
  return {
    time: t,
    duration: normalized.duration,
    parts,
    camera,
    ...(Object.keys(visibility).length > 0 ? { visibility } : {}),
    ...(Object.keys(opacity).length > 0 ? { opacity } : {}),
  };
}

/** 有根零件时按根生成空的 UI 轨道记录。 */
export function timelineRootIds(state) {
  const parts = state && state.parts ? state.parts : {};
  const order = Array.isArray(state && state.partOrder) ? state.partOrder : Object.keys(parts);
  return order.filter((id) => parts[id] && !parts[id].parentId);
}

/** 旧快照迁移：按原有快照顺序与切换时长铺到时间轴。 */
export function migrateSnapshotsToTimeline(state) {
  const existing = normalizeTimeline(state && state.timeline);
  if (existing.tracks.length > 0) return existing;
  const snapshots = Array.isArray(state && state.snapshots) ? state.snapshots : [];
  if (snapshots.length === 0) return existing;
  const gap = Math.max(0.1, finiteNumber(state.snapshotDuration, 1));
  const duration = Math.max(DEFAULT_TIMELINE_DURATION, (snapshots.length - 1) * gap + gap);
  const roots = timelineRootIds(state);
  const rootTracks = new Map();
  let cameraKeys = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    if (!snap || !isObject(snap.poses)) continue;
    const time = Math.min(duration, i * gap);
    for (const rootPartId of roots) {
      const subtree = collectSubtreeIds(state, rootPartId);
      const poseValue = {};
      for (const id of subtree) {
        const part = state.parts[id];
        const pose = snap.poses[id];
        if (part && part.hingeEdgeId && pose && Number.isFinite(Number(pose.foldStep))) {
          poseValue[id] = Number(pose.foldStep);
        }
      }
      const rootPose = snap.poses[rootPartId];
      const decomposed = decomposeFreeMatrix(rootPose && rootPose.freeMatrix);
      if (!rootTracks.has(rootPartId)) {
        rootTracks.set(rootPartId, { pose: [], position: [], rotation: [] });
      }
      const track = rootTracks.get(rootPartId);
      if (Object.keys(poseValue).length > 0) {
        track.pose.push({ id: `pose-${rootPartId}-${i}`, time, value: poseValue });
      }
      track.position.push({ id: `position-${rootPartId}-${i}`, time, value: decomposed.position });
      track.rotation.push({ id: `rotation-${rootPartId}-${i}`, time, value: decomposed.rotation });
    }
    if (snap.camera) {
      const cam = normalizeTimelineCamera(snap.camera);
      if (cam) cameraKeys.push({ id: `camera-${i}`, time, value: cam });
    }
  }
  const tracks = [];
  for (const [rootPartId, channels] of rootTracks) {
    tracks.push({
      id: `root:${rootPartId}`,
      type: 'root',
      rootPartId,
      channels: {
        pose: { keys: channels.pose },
        position: { keys: channels.position },
        rotation: { keys: channels.rotation },
      },
    });
  }
  if (cameraKeys.length > 0) {
    tracks.push({ id: 'camera', type: 'camera', channels: { camera: { keys: cameraKeys } } });
  }
  return normalizeTimeline({ duration, tracks });
}

export function collectSubtreeIds(state, rootPartId) {
  const parts = state && state.parts ? state.parts : {};
  const out = [];
  const walk = (id) => {
    if (!parts[id]) return;
    out.push(id);
    for (const child of Array.isArray(parts[id].childrenIds) ? parts[id].childrenIds : []) walk(child);
  };
  walk(rootPartId);
  return out;
}
