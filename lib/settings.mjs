import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { settingsFilePath } from './paths.mjs';

export const MENU_ITEM_IDS = Object.freeze([
  'openDefault',
  'reveal',
  'openWith',
  'copyPath',
  'copyName'
]);

export const DEFAULT_MENU_ITEMS = Object.freeze([
  Object.freeze({ id: 'openDefault', enabled: true, dividerAfter: false }),
  Object.freeze({ id: 'reveal', enabled: true, dividerAfter: false }),
  Object.freeze({ id: 'openWith', enabled: true, dividerAfter: true }),
  Object.freeze({ id: 'copyPath', enabled: true, dividerAfter: false }),
  Object.freeze({ id: 'copyName', enabled: true, dividerAfter: false })
]);

export const SUPPORTED_LOCALES = new Set(['auto', 'zh-CN', 'en']);

const DEFAULT_BY_ID = new Map(DEFAULT_MENU_ITEMS.map(item => [item.id, item]));

export function createDefaultSettings() {
  return {
    version: 1,
    locale: 'auto',
    menuItems: DEFAULT_MENU_ITEMS.map(item => ({ ...item }))
  };
}

/**
 * Normalize and validate menu ordering and locale settings, preserving unknown future defaults.
 */
export function normalizeMenuSettings(raw, { strict = false } = {}) {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }

  const rawLocale = String(raw.locale || 'auto').trim();
  const locale = SUPPORTED_LOCALES.has(rawLocale) ? rawLocale : 'auto';

  const seen = new Set();
  const normalizedItems = [];
  const sourceList = Array.isArray(raw.menuItems)
    ? raw.menuItems
    : (Array.isArray(raw.order) ? raw.order.map(id => ({ id })) : []);

  for (const entry of sourceList) {
    const id = typeof entry === 'string' ? entry.trim() : String(entry?.id || '').trim();
    if (!DEFAULT_BY_ID.has(id) || seen.has(id)) continue;
    seen.add(id);
    const def = DEFAULT_BY_ID.get(id);
    const enabled = typeof entry === 'object' && entry !== null && 'enabled' in entry
      ? Boolean(entry.enabled)
      : def.enabled;
    const dividerAfter = typeof entry === 'object' && entry !== null && 'dividerAfter' in entry
      ? Boolean(entry.dividerAfter)
      : def.dividerAfter;
    normalizedItems.push({ id, enabled, dividerAfter });
  }

  for (const def of DEFAULT_MENU_ITEMS) {
    if (!seen.has(def.id)) {
      normalizedItems.push({ ...def });
    }
  }

  if (!normalizedItems.some(item => item.enabled)) {
    if (strict) {
      throw new Error('At least one menu item must remain enabled');
    }
    normalizedItems[0].enabled = true;
  }

  return {
    version: 1,
    locale,
    menuItems: normalizedItems
  };
}

/**
 * Detect the OS / Node runtime locale as a fallback for Electron's `<html lang="en">`.
 */
export function resolveSystemLocale({ env = process.env } = {}) {
  const envLocale = String(env.LC_ALL || env.LC_MESSAGES || env.LANG || '').trim();
  if (envLocale) return envLocale.replace(/\..*$/, '').replace(/_/g, '-');
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    return 'en';
  }
}

/**
 * Load persisted menu settings from disk, falling back cleanly to defaults.
 */
export function loadSettings(options = {}) {
  const file = settingsFilePath(options);
  try {
    if (!existsSync(file)) return createDefaultSettings();
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return normalizeMenuSettings(parsed);
  } catch {
    return createDefaultSettings();
  }
}

/**
 * Persist validated menu settings atomically to disk.
 */
export function saveSettings(nextSettings, options = {}) {
  const normalized = normalizeMenuSettings(nextSettings, { strict: true });
  const file = settingsFilePath(options);
  mkdirSync(dirname(file), { recursive: true });
  const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmpFile, `${JSON.stringify(normalized, null, 2)}\n`, {
      encoding: 'utf8',
      flush: true
    });
    renameSync(tmpFile, file);
  } catch (err) {
    try {
      if (existsSync(tmpFile)) unlinkSync(tmpFile);
    } catch {}
    throw err;
  }
  return normalized;
}

/**
 * Reset persisted settings back to defaults.
 */
export function resetSettings(options = {}) {
  return saveSettings(createDefaultSettings(), options);
}
