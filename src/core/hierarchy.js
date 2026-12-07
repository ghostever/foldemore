/**
 * Parent/child binding operations for parts.
 *
 * All mutators are pure: they return a new `parts` record (shallow copies of
 * the affected entries) and never modify the input. Invalid operations return
 * the input record unchanged.
 */

import { wouldCycle } from './fold.js';

/**
 * Validate a proposed parent -> child binding.
 * @returns {{ ok: boolean, error?: string }}
 */
export function canBind(parts, parentId, childId) {
  if (!parts || typeof parts !== 'object') return { ok: false, error: 'invalid parts record' };
  if (typeof parentId !== 'string' || typeof childId !== 'string' || !parentId || !childId) {
    return { ok: false, error: 'parent and child ids are required' };
  }
  const parent = parts[parentId];
  const child = parts[childId];
  if (!parent) return { ok: false, error: `parent part not found: ${parentId}` };
  if (!child) return { ok: false, error: `child part not found: ${childId}` };
  if (parentId === childId) return { ok: false, error: 'a part cannot be bound to itself' };
  if (child.parentId) {
    return {
      ok: false,
      error:
        child.parentId === parentId
          ? `part ${childId} is already bound to ${parentId}`
          : `part ${childId} already has a parent`,
    };
  }
  if (wouldCycle(parts, parentId, childId)) {
    return { ok: false, error: 'binding would create a hierarchy cycle' };
  }
  return { ok: true };
}

/**
 * Bind `childId` under `parentId`. Returns a new parts record, or the input
 * unchanged when the binding is invalid.
 */
export function attachChild(parts, parentId, childId) {
  if (!canBind(parts, parentId, childId).ok) return parts;

  const next = { ...parts };
  const parent = parts[parentId];
  const child = parts[childId];

  const childrenIds = Array.isArray(parent.childrenIds) ? parent.childrenIds.slice() : [];
  if (!childrenIds.includes(childId)) childrenIds.push(childId);

  next[parentId] = { ...parent, childrenIds };
  next[childId] = { ...child, parentId };
  return next;
}

/**
 * Detach `childId` from its parent. Returns a new parts record (or the input
 * unchanged when the part has no parent).
 */
export function detachChild(parts, childId) {
  if (!parts || typeof parts !== 'object') return parts;
  if (typeof childId !== 'string' || !parts[childId]) return parts;
  const child = parts[childId];
  const parentId = child.parentId;
  if (typeof parentId !== 'string' || !parts[parentId]) return parts;

  const next = { ...parts };
  const parent = parts[parentId];
  next[childId] = { ...child, parentId: null };
  next[parentId] = {
    ...parent,
    childrenIds: Array.isArray(parent.childrenIds)
      ? parent.childrenIds.filter((id) => id !== childId)
      : [],
  };
  return next;
}
