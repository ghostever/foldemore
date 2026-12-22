/**
 * 步骤动画：以“照片/场景状态”为单元的独立编排层。
 *
 * 每一帧记录当前舞台上有哪些根装配组、它们的根变换和各零件的折叠值。
 * 步骤播放由 buildStepTimeline 生成一份只读时间轴后复用 timeline 的采样器；
 * 导出到完整动画时替换 state.timeline（单向，不反向同步）。
 */
import {
  DEFAULT_TIMELINE_DURATION,
  MAX_TIMELINE_DURATION,
  TIMELINE_KEY_TIME_EPS,
  collectSubtreeIds,
  decomposeFreeMatrix,
  normalizeTimeline,
  normalizeTimelineCamera,
} from './timeline.js';
import { normalizeFreeMatrix } from './model.js';

export const STEP_PROTOCOL_VERSION = 2;
export const DEFAULT_STEP_DURATION = 1;
export const DEFAULT_STEP_HOLD = 0.3;
export const MIN_STEP_DURATION = 0.1;
export const MAX_STEP_DURATION = 60;
export const MAX_STEP_HOLD = 60;

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function uniqueStrings(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (typeof item === 'string' && item && !out.includes(item)) out.push(item);
  }
  return out;
}

function rootIdsOf(state) {
  const parts = state && state.parts ? state.parts : {};
  const order = Array.isArray(state && state.partOrder) ? state.partOrder : Object.keys(parts);
  return order.filter((id) => parts[id] && !parts[id].parentId);
}

export function createStepAnimation() {
  return { version: STEP_PROTOCOL_VERSION, duration: DEFAULT_STEP_DURATION, hold: DEFAULT_STEP_HOLD, frames: [], cameraKeys: [] };
}

export function normalizeStepAnimation(value, state = null) {
  const source = isObject(value) ? value : {};
  const duration = clamp(numberOr(source.duration, DEFAULT_STEP_DURATION), MIN_STEP_DURATION, MAX_STEP_DURATION);
  const hold = clamp(numberOr(source.hold, DEFAULT_STEP_HOLD), 0, MAX_STEP_HOLD);
  const validRoots = state ? new Set(rootIdsOf(state)) : null;
  const frames = [];
  const ids = new Set();
  if (Array.isArray(source.frames)) {
    for (const raw of source.frames) {
      if (!isObject(raw)) continue;
      const stageRootIds = uniqueStrings(raw.stageRootIds).filter((id) => !validRoots || validRoots.has(id));
      const poses = {};
      if (isObject(raw.poses)) {
        for (const id of Object.keys(raw.poses)) {
          if (!state || (state.parts && state.parts[id])) {
            const n = Number(raw.poses[id]);
            if (Number.isFinite(n)) poses[id] = n;
          }
        }
      }
      const roots = {};
      if (isObject(raw.roots)) {
        for (const id of Object.keys(raw.roots)) {
          if (!stageRootIds.includes(id)) continue;
          roots[id] = normalizeFreeMatrix(raw.roots[id]);
        }
      }
      let id = typeof raw.id === 'string' && raw.id ? raw.id : `step-${frames.length + 1}`;
      while (ids.has(id)) id += '_';
      ids.add(id);
      const kind = raw.kind === 'stage-add' || raw.kind === 'stage-remove' ? raw.kind : 'normal';
      frames.push({
        id,
        kind,
        ...(typeof raw.name === 'string' && raw.name ? { name: raw.name } : {}),
        ...(typeof raw.rootId === 'string' && raw.rootId ? { rootId: raw.rootId } : {}),
        ...(typeof raw.partId === 'string' && raw.partId ? { partId: raw.partId } : {}),
        stageRootIds,
        poses,
        roots,
      });
    }
  }
  const total = stepFrameTimes({ duration, hold, frames }).total;
  const cameraKeys = [];
  const camIds = new Set();
  if (Array.isArray(source.cameraKeys)) {
    for (const raw of source.cameraKeys) {
      if (!isObject(raw)) continue;
      const camera = normalizeTimelineCamera(raw.value || raw.camera);
      if (!camera) continue;
      const time = clamp(numberOr(raw.time, 0), 0, Math.max(total, 0));
      let id = typeof raw.id === 'string' && raw.id ? raw.id : `step-cam-${cameraKeys.length + 1}`;
      while (camIds.has(id)) id += '_';
      camIds.add(id);
      cameraKeys.push({ id, time, value: camera });
    }
  }
  cameraKeys.sort((a, b) => a.time - b.time);
  const dedupedCameraKeys = [];
  for (const key of cameraKeys) {
    const previous = dedupedCameraKeys[dedupedCameraKeys.length - 1];
    if (previous && Math.abs(previous.time - key.time) < TIMELINE_KEY_TIME_EPS) {
      dedupedCameraKeys[dedupedCameraKeys.length - 1] = key;
    } else {
      dedupedCameraKeys.push(key);
    }
  }
  return { version: STEP_PROTOCOL_VERSION, duration, hold, frames, cameraKeys: dedupedCameraKeys };
}

/**
 * 把完整有效快照压缩为 v2 增量步骤（仅持久化用）：
 * 大步骤记录 addRootIds，后续只记录相对上一步真正发生变化的 poses/roots。
 */
export function compactStepAnimation(value, state = null) {
  const animation = normalizeStepAnimation(value, state);
  const frames = [];
  let previousStage = [];
  let previousPoses = {};
  let previousRoots = {};
  for (const frame of animation.frames) {
    const stageRootIds = Array.isArray(frame.stageRootIds) ? frame.stageRootIds : [];
    const addRootIds = stageRootIds.filter((id) => !previousStage.includes(id));
    const poses = {};
    const fullPoses = isObject(frame.poses) ? frame.poses : {};
    for (const id of Object.keys(fullPoses)) {
      const valueNow = Number(fullPoses[id]);
      if (!Number.isFinite(valueNow)) continue;
      if (!Object.prototype.hasOwnProperty.call(previousPoses, id) || Math.abs(Number(previousPoses[id]) - valueNow) > 1e-9) {
        poses[id] = valueNow;
      }
    }
    const roots = {};
    const fullRoots = isObject(frame.roots) ? frame.roots : {};
    for (const id of Object.keys(fullRoots)) {
      const valueNow = fullRoots[id];
      if (!Object.prototype.hasOwnProperty.call(previousRoots, id) || JSON.stringify(previousRoots[id]) !== JSON.stringify(valueNow)) {
        roots[id] = valueNow;
      }
    }
    const out = {
      id: frame.id,
      addRootIds,
      poses,
      roots,
    };
    for (const key of ['name', 'rootId', 'partId']) {
      if (typeof frame[key] === 'string' && frame[key]) out[key] = frame[key];
    }
    frames.push(out);
    previousStage = stageRootIds.slice();
    previousPoses = { ...fullPoses };
    previousRoots = { ...fullRoots };
  }
  return {
    version: STEP_PROTOCOL_VERSION,
    duration: animation.duration,
    hold: animation.hold,
    frames,
    cameraKeys: animation.cameraKeys,
  };
}

/**
 * 把 v2 增量步骤编译为完整有效快照（预览/编辑/导出共用）。
 * 缺失的 pose/root 从前面累积；addRootIds 决定舞台的累积成员。
 */
export function expandStepAnimation(value, state = null) {
  const source = isObject(value) ? value : {};
  const duration = source.duration;
  const hold = source.hold;
  const frames = Array.isArray(source.frames) ? source.frames : [];
  const rootOrder = state ? rootIdsOf(state) : null;
  let stage = [];
  let poses = {};
  let roots = {};
  const expanded = [];
  for (const raw of frames) {
    if (!isObject(raw)) continue;
    const addIds = uniqueStrings(raw.addRootIds);
    for (const rootId of addIds) {
      if (!stage.includes(rootId)) stage.push(rootId);
    }
    if (rootOrder) stage = rootOrder.filter((id) => stage.includes(id));
    poses = { ...poses };
    if (isObject(raw.poses)) {
      for (const id of Object.keys(raw.poses)) {
        const n = Number(raw.poses[id]);
        if (Number.isFinite(n)) poses[id] = n;
      }
    }
    roots = { ...roots };
    if (isObject(raw.roots)) {
      for (const id of Object.keys(raw.roots)) roots[id] = raw.roots[id];
    }
    const out = {
      ...raw,
      kind: addIds.length > 0 ? 'stage-add' : 'normal',
      stageRootIds: stage.slice(),
      poses: { ...poses },
      roots: { ...roots },
    };
    expanded.push(out);
  }
  return {
    version: STEP_PROTOCOL_VERSION,
    duration: Number.isFinite(Number(duration)) ? Number(duration) : DEFAULT_STEP_DURATION,
    hold: Number.isFinite(Number(hold)) ? Number(hold) : DEFAULT_STEP_HOLD,
    frames: expanded,
    cameraKeys: Array.isArray(source.cameraKeys) ? source.cameraKeys : [],
  };
}

/**
 * 从一个实际状态捕获某个位置的“步骤增量”：只记录相对上一有效步骤新增的根组，
 * 以及发生变化的 poses/roots。新增一个装配组时，它的整棵子树初始值都会被记入。
 */
export function captureStepDelta(state, previousFrame, stageRootIds, options = {}) {
  const full = captureStepFrame(state, stageRootIds, options);
  const previousStage = previousFrame && Array.isArray(previousFrame.stageRootIds) ? previousFrame.stageRootIds : [];
  const addRootIds = full.stageRootIds.filter((id) => !previousStage.includes(id));
  const previousPoses = previousFrame && isObject(previousFrame.poses) ? previousFrame.poses : {};
  const previousRoots = previousFrame && isObject(previousFrame.roots) ? previousFrame.roots : {};
  const poses = {};
  for (const id of Object.keys(full.poses)) {
    const valueNow = Number(full.poses[id]);
    if (!Number.isFinite(valueNow)) continue;
    if (!Object.prototype.hasOwnProperty.call(previousPoses, id) || Math.abs(Number(previousPoses[id]) - valueNow) > 1e-9) {
      poses[id] = valueNow;
    }
  }
  const roots = {};
  for (const id of Object.keys(full.roots)) {
    if (!Object.prototype.hasOwnProperty.call(previousRoots, id) || JSON.stringify(previousRoots[id]) !== JSON.stringify(full.roots[id])) {
      roots[id] = full.roots[id];
    }
  }
  const out = { id: full.id, addRootIds, poses, roots };
  for (const key of ['name', 'rootId', 'partId']) {
    if (typeof full[key] === 'string' && full[key]) out[key] = full[key];
  }
  return out;
}

/**
 * 步骤的新编号：有新装配组进入舞台的步骤是大步骤（1、2、3…），
 * 其后其他步骤为该大步骤下的小步骤（1.1、1.2…）。
 * 用相邻步骤的舞台根组差集判断“新进入”，不依赖旧 kind 字段。
 */
export function stepNumberLabels(value) {
  const animation = isObject(value) ? value : {};
  const frames = Array.isArray(animation.frames) ? animation.frames : [];
  const labels = [];
  let major = 0;
  let minor = 0;
  let previous = new Set();
  for (const frame of frames) {
    const stage = Array.isArray(frame && frame.stageRootIds) ? uniqueStrings(frame.stageRootIds) : null;
    const addedIds = stage
      ? stage.filter((id) => !previous.has(id))
      : uniqueStrings(frame && frame.addRootIds).filter((id) => !previous.has(id));
    if (addedIds.length > 0) {
      major += 1;
      minor = 0;
      labels.push(String(major));
    } else if (major === 0) {
      // 未入场的前置普通步骤（不应出现，保留防御性编号）。
      minor += 1;
      labels.push('0.' + minor);
    } else {
      minor += 1;
      labels.push(major + '.' + minor);
    }
    if (stage) previous = new Set(stage);
    else for (const id of addedIds) previous.add(id);
  }
  return labels;
}

/** 第 i 帧的绝对时间：从空舞台 t=0 开始，先走 duration 到该帧，再停留 hold。 */
export function stepFrameTimes(stepAnimation) {
  const animation = isObject(stepAnimation) ? stepAnimation : {};
  const duration = clamp(numberOr(animation.duration, DEFAULT_STEP_DURATION), MIN_STEP_DURATION, MAX_STEP_DURATION);
  const hold = clamp(numberOr(animation.hold, DEFAULT_STEP_HOLD), 0, MAX_STEP_HOLD);
  const frames = Array.isArray(animation.frames) ? animation.frames : [];
  const times = [];
  let t = 0;
  for (let i = 0; i < frames.length; i += 1) {
    t += duration;
    times.push(t);
    t += hold;
  }
  return { times, total: t };
}

/**
 * 从步骤序列中移除一个装配组：
 * - 清理每个步骤里该组的舞台、姿态、根矩阵与绑定；
 * - 清理后舞台为空的步骤（只与它直接相关）删除；
 * - 仍有其他装配组的步骤保留，其他组数据不受影响。
 * 相机关键帧保持不变。
 */
export function removeStepGroup(value, rootId, state = null) {
  const animation = isObject(value) ? value : {};
  const frames = Array.isArray(animation.frames) ? animation.frames : [];
  if (typeof rootId !== 'string' || !rootId) return normalizeStepAnimation(animation, state);
  const parts = state && state.parts ? state.parts : null;
  const removedPartIds = new Set();
  if (parts) {
    for (const id of collectSubtreeIds(state, rootId)) removedPartIds.add(id);
  }
  removedPartIds.add(rootId);
  const kept = [];
  for (const raw of frames) {
    if (!isObject(raw)) continue;
    const stageRootIds = uniqueStrings(raw.stageRootIds).filter((id) => id !== rootId);
    if (stageRootIds.length === 0) continue;
    const poses = {};
    if (isObject(raw.poses)) {
      for (const id of Object.keys(raw.poses)) {
        if (removedPartIds.has(id)) continue;
        const n = Number(raw.poses[id]);
        if (Number.isFinite(n)) poses[id] = n;
      }
    }
    const roots = {};
    if (isObject(raw.roots)) {
      for (const id of Object.keys(raw.roots)) {
        if (id === rootId || !stageRootIds.includes(id)) continue;
        roots[id] = raw.roots[id];
      }
    }
    const frame = {
      ...raw,
      stageRootIds,
      poses,
      roots,
    };
    if (frame.rootId === rootId) {
      delete frame.rootId;
      if (frame.kind === 'stage-add' || frame.kind === 'stage-remove') frame.kind = 'normal';
    }
    if (frame.partId && removedPartIds.has(frame.partId)) delete frame.partId;
    kept.push(frame);
  }
  return normalizeStepAnimation({ ...animation, frames: kept }, state);
}

/** 从当前状态捕获一帧。只记录舞台上的根组及其子树，不修改 state。 */
export function captureStepFrame(state, stageRootIds, options = {}) {
  const parts = state && state.parts ? state.parts : {};
  const wanted = new Set(uniqueStrings(stageRootIds));
  const stage = rootIdsOf(state).filter((id) => wanted.has(id));
  const poses = {};
  const roots = {};
  for (const rootId of stage) {
    const root = parts[rootId];
    roots[rootId] = normalizeFreeMatrix(root && root.freeMatrix);
    for (const id of collectSubtreeIds(state, rootId)) {
      const part = parts[id];
      if (!part) continue;
      const n = Number(part.foldStep);
      if (Number.isFinite(n)) poses[id] = n;
    }
  }
  return {
    ...(typeof options.id === 'string' && options.id ? { id: options.id } : {}),
    kind: options.kind === 'stage-add' || options.kind === 'stage-remove' ? options.kind : 'normal',
    ...(typeof options.name === 'string' && options.name ? { name: options.name } : {}),
    ...(typeof options.rootId === 'string' && options.rootId ? { rootId: options.rootId } : {}),
    ...(typeof options.partId === 'string' && options.partId ? { partId: options.partId } : {}),
    stageRootIds: stage,
    poses,
    roots,
  };
}

/** 步骤卡片在横向时间轴上的区间：每张卡包含上一帧到本帧的过渡 + 本帧后的 hold，首尾相接。 */
export function stepCardIntervals(stepAnimation) {
  const animation = isObject(stepAnimation) ? stepAnimation : {};
  const frames = Array.isArray(animation.frames) ? animation.frames : [];
  const { times } = stepFrameTimes(animation);
  const hold = clamp(numberOr(animation.hold, DEFAULT_STEP_HOLD), 0, MAX_STEP_HOLD);
  const out = [];
  let cursor = 0;
  for (let i = 0; i < frames.length; i += 1) {
    const end = times[i] || 0;
    const holdEnd = end + hold;
    out.push({ start: cursor, end, holdEnd });
    cursor = holdEnd;
  }
  return out;
}

/** 比较两帧的舞台成员、折叠值和根姿态（用于自动回写防循环）。 */
export function stepFramePosesEqual(a, b) {
  const left = isObject(a) ? a : {};
  const right = isObject(b) ? b : {};
  const leftStage = Array.isArray(left.stageRootIds) ? left.stageRootIds : [];
  const rightStage = Array.isArray(right.stageRootIds) ? right.stageRootIds : [];
  if (leftStage.join('\u0001') !== rightStage.join('\u0001')) return false;
  const leftPoses = isObject(left.poses) ? left.poses : {};
  const rightPoses = isObject(right.poses) ? right.poses : {};
  const poseIds = new Set([...Object.keys(leftPoses), ...Object.keys(rightPoses)]);
  for (const id of poseIds) {
    const aValue = Number(leftPoses[id]);
    const bValue = Number(rightPoses[id]);
    if (!Number.isFinite(aValue) || !Number.isFinite(bValue)) {
      if (leftPoses[id] !== rightPoses[id]) return false;
    } else if (Math.abs(aValue - bValue) > 1e-9) return false;
  }
  const leftRoots = isObject(left.roots) ? left.roots : {};
  const rightRoots = isObject(right.roots) ? right.roots : {};
  const rootIds = new Set([...Object.keys(leftRoots), ...Object.keys(rightRoots)]);
  for (const id of rootIds) {
    const aValue = leftRoots[id];
    const bValue = rightRoots[id];
    const aMatrix = Array.isArray(aValue) ? aValue : null;
    const bMatrix = Array.isArray(bValue) ? bValue : null;
    if (!aMatrix || !bMatrix) {
      if (aMatrix || bMatrix) return false;
      continue;
    }
    if (aMatrix.length !== bMatrix.length) return false;
    for (let i = 0; i < aMatrix.length; i += 1) {
      if (Math.abs(Number(aMatrix[i]) - Number(bMatrix[i])) > 1e-9) return false;
    }
  }
  return true;
}

/**
 * 当前时间舞台上的根组。
 * 新组在步骤过渡开始时生效（和淡入一致），旧数据/完整快照里的移出仍在步骤结束时生效。
 */
export function stepStageAtTime(stepAnimation, time) {
  const animation = isObject(stepAnimation) ? stepAnimation : {};
  const { times } = stepFrameTimes(animation);
  const intervals = stepCardIntervals(animation);
  const t = numberOr(time, 0);
  const frames = Array.isArray(animation.frames) ? animation.frames : [];
  let answer = [];
  let previous = [];
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    const startAt = intervals[i] ? intervals[i].start : 0;
    if (Array.isArray(frame.stageRootIds)) {
      const current = frame.stageRootIds;
      for (const id of current) {
        if (!previous.includes(id) && startAt <= t + 1e-9 && !answer.includes(id)) answer.push(id);
      }
      for (const id of previous) {
        if (!current.includes(id) && times[i] <= t + 1e-9) answer = answer.filter((item) => item !== id);
      }
      previous = current.slice();
    } else {
      for (const id of uniqueStrings(frame.addRootIds)) {
        if (startAt <= t + 1e-9 && !answer.includes(id)) answer.push(id);
      }
    }
  }
  return answer.slice();
}

/** 把步骤层编译成现有 timeline 结构（只读播放与单向导出共用）。 */
export function buildStepTimeline(value, state) {
  const animation = normalizeStepAnimation(value, state);
  const { times, total } = stepFrameTimes(animation);
  const duration = Math.min(MAX_TIMELINE_DURATION, Math.max(0.1, total || 0.1));
  const roots = state && state.parts ? state.parts : {};
  const rootIds = state ? rootIdsOf(state) : [];
  const tracks = [];
  for (const rootId of rootIds) {
    if (!roots[rootId]) continue;
    const poseKeys = [];
    const positionKeys = [];
    const rotationKeys = [];
    const opacityKeys = [];
    const visibilityKeys = [{ id: `visibility-${rootId}-0`, time: 0, value: false }];
    const intervals = stepCardIntervals(animation);
    let lastVisible = false;
    for (let i = 0; i < animation.frames.length; i += 1) {
      const frame = animation.frames[i];
      const at = times[i];
      const startAt = intervals[i] ? intervals[i].start : 0;
      const present = frame.stageRootIds.includes(rootId);
      if (present) {
        const poseValue = {};
        for (const id of collectSubtreeIds(state, rootId)) {
          if (frame.poses && Object.prototype.hasOwnProperty.call(frame.poses, id)) {
            poseValue[id] = frame.poses[id];
          }
        }
        if (Object.keys(poseValue).length > 0) {
          poseKeys.push({ id: `pose-${rootId}-${i}`, time: at, value: poseValue });
        }
        const pose = decomposeFreeMatrix(frame.roots ? frame.roots[rootId] : null);
        positionKeys.push({ id: `position-${rootId}-${i}`, time: at, value: pose.position });
        rotationKeys.push({ id: `rotation-${rootId}-${i}`, time: at, value: pose.rotation });
      }
      if (present && !lastVisible) {
        // 新组从该步骤开始淡入：先变为可见但透明度 0，在步骤过渡段内到 1。
        if (startAt <= 1e-6) {
          visibilityKeys[0] = { id: `visibility-${rootId}-0`, time: 0, value: true };
        } else {
          visibilityKeys.push({ id: `visibility-${rootId}-${i + 1}`, time: startAt, value: true });
        }
        opacityKeys.push({ id: `opacity-${rootId}-${i}-in-0`, time: startAt, value: 0 });
        opacityKeys.push({ id: `opacity-${rootId}-${i}-in-1`, time: at, value: 1 });
        lastVisible = true;
      } else if (!present && lastVisible) {
        // 只有加入动画；技术性移出不生成淡出，旧数据也不保留淡出关键帧。
        visibilityKeys.push({ id: `visibility-${rootId}-${i + 1}`, time: at, value: false });
        lastVisible = false;
      }
    }
    tracks.push({
      id: `root:${rootId}`,
      type: 'root',
      rootPartId: rootId,
      channels: {
        pose: { keys: poseKeys },
        position: { keys: positionKeys },
        rotation: { keys: rotationKeys },
        visibility: { keys: visibilityKeys },
        opacity: { keys: opacityKeys },
      },
    });
  }
  if (animation.cameraKeys.length > 0) {
    tracks.push({
      id: 'camera',
      type: 'camera',
      channels: {
        camera: {
          keys: animation.cameraKeys.map((key, index) => ({
            id: key.id || `step-camera-${index}`,
            time: key.time,
            value: key.value,
          })),
        },
      },
    });
  }
  return normalizeTimeline({ duration, tracks, rotationConvention: 2 });
}

export { DEFAULT_TIMELINE_DURATION };
