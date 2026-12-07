/**
 * 带厚度纸板的铰链避让规则（纯函数，不依赖 three / DOM）。
 *
 * 板厚 t，铰链角 a（度，带符号）分三段：
 *  - 阶段1 `|a| ≤ 90`：父子**各切 a/2**。折叠后两张斜面恰好共面（a/2 + a/2 = a），
 *    拼成一条 miter 缝，父件那份优先显示。
 *  - 阶段2 `90 < |a| ≤ 170`：只有子件斜切 `a - 90`；父件保持竖直侧壁。
 *  - 阶段3 `|a| > 170`：不切。接近 180° 时两件是双倍厚度叠放，切角没有意义。
 *
 * 切哪一面：正折叠（foldStep ≥ 0）切 B 面（`side: 'a'`，即从 A 面起始、
 * 把 B 环内移）；负折叠切 A 面（`side: 'b'`）。
 *
 * 这些规则只回答“要不要切、切多深、从哪面切”，实际几何由
 * `core/thickness.js` 的 `buildHingeCutRings` / `buildThicknessGeometry` 负责。
 */

import { foldAngle } from './model.js';

/** 铰链角绝对值（度）。 */
export function hingeAngleDeg(foldStep, globalStep) {
  const rad = foldAngle(foldStep, globalStep);
  return Math.abs((rad * 180) / Math.PI);
}

/** 铰链阶段：1 = A-A / B-B，2 = 父外侧-子内侧，3 = 外侧-外侧。 */
export function hingeStage(child, state) {
  if (!child || !state) return 3;
  const angle = hingeAngleDeg(child.foldStep, state.globalStep);
  if (angle <= 90 + 1e-6) return 1;
  if (angle <= 170 + 1e-6) return 2;
  return 3;
}

/** 子零件的铰链边端点（图纸坐标），取不到返回 null。 */
export function hingeEdgePoints(child, state) {
  if (!child || !state || !child.hingeEdgeId) return null;
  const seg = state.lineSegs && state.lineSegs[child.hingeEdgeId];
  const va = seg && state.vertices && state.vertices[seg.a];
  const vb = seg && state.vertices && state.vertices[seg.b];
  if (!va || !vb || !Array.isArray(va.pos) || !Array.isArray(vb.pos)) return null;
  return [
    [Number(va.pos[0]), Number(va.pos[1])],
    [Number(vb.pos[0]), Number(vb.pos[1])],
  ];
}

/** 父零件轮廓里是否真的有这条铰链边（端点完全重合）。 */
export function parentHasHingeEdge(parent, child, state) {
  if (!parent || !child || !state || !Array.isArray(parent.rings)) return false;
  const edge = hingeEdgePoints(child, state);
  if (!edge) return false;
  const [a, b] = edge;
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-7;
  for (const ring of parent.rings) {
    if (!Array.isArray(ring)) continue;
    for (let i = 0; i < ring.length; i += 1) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (!Array.isArray(p) || !Array.isArray(q)) continue;
      if ((near(p, a) && near(q, b)) || (near(p, b) && near(q, a))) return true;
    }
  }
  return false;
}

/**
 * 该零件要生成哪些切角（喂给 `buildHingeCutRings` 的 `bevelRimSegments`）。
 *
 * - 自己作为子件：阶段1 切 `a/2`，阶段2 切 `a-90`，阶段3 不切；
 * - 作为父件：只有阶段1 的子件会在父件上留切角（父子对称的 a/2），
 *   阶段2/3 的子件不在父件上切。
 */
export function hingeBevelSegments(state, part, thickness) {
  if (!(thickness > 0) || !part || !state) return [];
  const out = [];
  const add = (child, side, angle) => {
    const edge = hingeEdgePoints(child, state);
    if (!child || !child.parentId || !edge) return;
    if (!(Number.isFinite(angle) && angle > 0)) return;
    out.push({
      a: edge[0],
      b: edge[1],
      side: side === 'b' ? 'b' : 'a',
      angle,
    });
  };
  if (part.parentId) {
    const stage = hingeStage(part, state);
    const side = Number(part.foldStep) >= 0 ? 'a' : 'b';
    const adeg = hingeAngleDeg(part.foldStep, state.globalStep);
    if (stage === 1) add(part, side, adeg / 2);
    else if (stage === 2) add(part, side, adeg - 90);
  }
  for (const child of Object.values(state.parts || {})) {
    if (child && child.parentId === part.id && hingeStage(child, state) === 1) {
      add(child, Number(child.foldStep) >= 0 ? 'a' : 'b', hingeAngleDeg(child.foldStep, state.globalStep) / 2);
    }
  }
  return out;
}

/**
 * 哪些侧壁要隐藏（喂给 `buildThicknessGeometry` 的 `omitRimSegments`）。
 *
 * 只有父子侧壁**真正重合**时才隐藏一份：
 *  - 阶段1：父子各切 a/2，两张斜面共面 → 父件优先，隐藏子件那份；
 *  - 阶段2：子件斜面与父件竖直侧壁不共面 → 都不隐藏；
 *  - 阶段3（180°）：两张侧壁只是沿厚度方向相邻 → 都不隐藏。
 *
 * 按“阶段”去隐藏另一份曾导致父件（阶段2）或子件（阶段3）开口，
 * 这里只保留阶段1 + 父件确有该铰链边的情形。
 */
export function hingeOmitSegments(state, part, thickness) {
  if (!(thickness > 0) || !part || !state || !part.parentId) return [];
  if (hingeStage(part, state) !== 1) return [];
  const parent = state.parts && state.parts[part.parentId];
  if (!parentHasHingeEdge(parent, part, state)) return [];
  const edge = hingeEdgePoints(part, state);
  return edge ? [edge] : [];
}
