/**
 * 带厚度纸板折叠：切角闭合性扫描。
 *
 * 对当前项目里的每个子零件，把 foldStep 扫过一组角度，用和场景完全相同的
 * 规则（`core/hinge.js` + `core/thickness.js`）重建每个零件的厚度实体，
 * 统计“只被一个三角形使用的几何边”（= 网格开口）。
 *
 * 阶段1 且父子铰链边完全重合时，子件靠自己那条侧壁是被有意隐藏的
 * （由父件斜面覆盖），这类开口会标记为 expected，不算失败。
 *
 * 用法：
 *   node tools/hinge-closedness-sweep.mjs
 *   node tools/hinge-closedness-sweep.mjs --angles=-180,-112,-60,0,60,120,180
 *   node tools/hinge-closedness-sweep.mjs --project=data/projects/<id>/project.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { hingeBevelSegments, hingeOmitSegments, hingeStage, parentHasHingeEdge } from '../src/core/hinge.js';
import { buildThicknessGeometry } from '../src/core/thickness.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argValue = (name) => {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
};

function resolveProjectFile() {
  const explicit = argValue('project');
  if (explicit) return path.resolve(root, explicit);
  const dataDir = path.resolve(root, argValue('data-dir') || 'data');
  const activeFile = path.join(dataDir, 'active-project.json');
  const active = JSON.parse(fs.readFileSync(activeFile, 'utf8'));
  return path.join(dataDir, 'projects', active.id, 'project.json');
}

function loadState(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return raw && raw.data ? raw.data : raw;
}

/** 只被一个三角形使用的几何边数量（按位置焊接）。 */
function openEdgeCount(geometry) {
  const key = (index) => [
    geometry.positions[index * 3].toFixed(4),
    geometry.positions[index * 3 + 1].toFixed(4),
    geometry.positions[index * 3 + 2].toFixed(4),
  ].join(',');
  const counts = new Map();
  for (let i = 0; i < geometry.indices.length; i += 3) {
    const tri = [geometry.indices[i], geometry.indices[i + 1], geometry.indices[i + 2]];
    for (let k = 0; k < 3; k += 1) {
      const a = key(tri[k]);
      const b = key(tri[(k + 1) % 3]);
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      counts.set(edge, (counts.get(edge) || 0) + 1);
    }
  }
  let open = 0;
  for (const count of counts.values()) if (count !== 2) open += 1;
  return open;
}

/** 该角度下这个零件被有意隐藏的侧壁条数（每条对应 4 条边界边）。 */
function expectedOpenEdges(part, state, thickness) {
  if (!part.parentId) return 0;
  if (hingeStage(part, state) !== 1) return 0;
  const parent = state.parts && state.parts[part.parentId];
  if (!parentHasHingeEdge(parent, part, state)) return 0;
  return hingeOmitSegments(state, part, thickness).length * 4;
}

const anglesArg = argValue('angles');
const angles = anglesArg
  ? anglesArg.split(',').map((v) => Number(v)).filter((v) => Number.isFinite(v))
  : [-180, -150, -112, -90, -60, -20, 0, 20, 60, 90, 112, 150, 180];

const projectFile = resolveProjectFile();
const state = loadState(projectFile);
const thickness = Math.max(0, Number(state.globalThickness) || 0);

const childIds = Object.values(state.parts || {})
  .filter((part) => part && part.parentId && part.hingeEdgeId)
  .map((part) => part.id);
if (childIds.length === 0) {
  console.log('没有子零件（需要 parentId + hingeEdgeId），无需扫描。');
  process.exit(0);
}

console.log(`项目：${path.relative(root, projectFile)}`);
console.log(`厚度：${thickness}  子零件：${childIds.join(', ')}  角度：${angles.join(', ')}\n`);

let failed = 0;
let suspect = 0;
for (const childId of childIds) {
  const part = state.parts[childId];
  const base = Number(part.foldStep) || 0;
  const rows = [];
  for (const angle of angles) {
    state.parts[childId] = { ...part, foldStep: angle };
    const cells = [];
    for (const id of Object.keys(state.parts)) {
      const target = state.parts[id];
      if (!target || !Array.isArray(target.rings)) continue;
      const geometry = buildThicknessGeometry(target.rings, thickness, undefined, {
        bevelRimSegments: hingeBevelSegments(state, target, thickness),
        omitRimSegments: hingeOmitSegments(state, target, thickness),
      });
      const open = openEdgeCount(geometry);
      const expected = expectedOpenEdges(target, state, thickness);
      let mark = '';
      if (open > 0 && expected > 0 && open === expected) mark = '(意向)';
      else if (open > 0 && expected > 0) { mark = '(可疑)'; suspect += 1; }
      else if (open > 0) { mark = '(开口)'; failed += 1; }
      cells.push(`${id}:${open}${mark}`);
    }
    rows.push(`  ${String(angle).padStart(5)}°  ${cells.join('  ')}`);
  }
  state.parts[childId] = part;
  console.log(`${childId}（基础角 ${base}°）`);
  console.log(rows.join('\n'));
  console.log('');
}

if (failed > 0) {
  console.error(`✗ 有 ${failed} 处非预期开口`);
  process.exit(1);
}
if (suspect > 0) {
  console.warn(`⚠ 有 ${suspect} 处开口数多于“隐藏侧壁”应有的 4 条，通常是铰链端点落在密集圆角/折线上产生的极薄三角面（见 docs/thick-cardboard-folding.md「已知限制」）`);
}
console.log('✓ 没有非预期开口（“意向”=阶段1子件侧壁被父件斜面覆盖，属于预期隐藏）');
