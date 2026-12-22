/**
 * 用户语言偏好。
 *
 * 解析优先级：用户显式设置 > URL ?lang= > 浏览器语言 > 中文。
 * 语言属于用户偏好，不写入项目数据；独立版持久化到 localStorage。
 */

export const LOCALE_STORAGE_KEY = 'paper-fold:locale';
export const SUPPORTED_LOCALES = ['zh', 'en'];

const listeners = new Set();
let current = 'zh';
let initialized = false;

function normalize(locale) {
  const raw = typeof locale === 'string'
    ? locale
    : locale && typeof locale === 'object'
      ? locale.id || locale.locale || locale.language
      : '';
  if (typeof raw !== 'string') return null;
  if (/^zh/i.test(raw)) return 'zh';
  if (/^en/i.test(raw)) return 'en';
  return null;
}

function readStored() {
  try {
    const value = globalThis.localStorage && globalThis.localStorage.getItem(LOCALE_STORAGE_KEY);
    return normalize(value);
  } catch {
    return null;
  }
}

function readQuery() {
  try {
    if (typeof window === 'undefined') return null;
    const search = globalThis.location && globalThis.location.search;
    if (!search) return null;
    return normalize(new URLSearchParams(search).get('lang'));
  } catch {
    return null;
  }
}

function readBrowser() {
  try {
    if (typeof window === 'undefined') return null;
    const nav = globalThis.navigator;
    if (!nav) return null;
    const values = Array.isArray(nav.languages) && nav.languages.length > 0
      ? nav.languages
      : [nav.language];
    for (const value of values) {
      const normalized = normalize(value);
      if (normalized) return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

export function applyDocumentLocale(locale = current) {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    }
  } catch {
    /* 忽略 */
  }
}

export function resolveInitialLocale() {
  return readStored() || readQuery() || readBrowser() || 'zh';
}

export function initLocale() {
  if (initialized) return current;
  initialized = true;
  current = resolveInitialLocale();
  applyDocumentLocale(current);
  return current;
}

export function getLocale() {
  return initLocale();
}

export function setLocale(locale) {
  const next = normalize(locale);
  if (!next || next === current) return current;
  current = next;
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(LOCALE_STORAGE_KEY, current);
  } catch {
    /* 忽略 */
  }
  applyDocumentLocale(current);
  for (const listener of Array.from(listeners)) {
    try {
      listener(current);
    } catch {
      /* 单个订阅者异常不影响其它 UI */
    }
  }
  return current;
}

export function subscribeLocale(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}
