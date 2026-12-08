import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/**
 * Resolve Antigravity's user data directory across platforms.
 */
export function antigravityUserDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir()
} = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  const p = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') {
    return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Antigravity');
  }
  if (platform === 'darwin') {
    return p.join(home, 'Library', 'Application Support', 'Antigravity');
  }
  return p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'Antigravity');
}

/**
 * Locate Antigravity's DevToolsActivePort file.
 */
export function devToolsPortFile(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const p = platform === 'win32' ? win32 : posix;
  return (
    options.portFile ||
    env.ANTIGRAVITY_CDP_PORT_FILE ||
    env.AGY_BROWSER_ACTIVE_PORT_FILE ||
    p.join(antigravityUserDataDir(options), 'DevToolsActivePort')
  );
}

/**
 * Resolve the persistent per-plugin data directory across platforms.
 */
export function antigravityPluginDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  pluginName = 'antigravity-file-context-menu'
} = {}) {
  const explicit = String(env.ANTIGRAVITY_PLUGIN_DATA_DIR || env.PLUGIN_DATA || '').trim();
  if (explicit && !explicit.includes('${')) return explicit;
  const p = platform === 'win32' ? win32 : posix;
  const geminiBase = String(env.ANTIGRAVITY_GEMINI_DIR || '').trim() || p.join(home, '.gemini');
  return p.join(geminiBase, 'antigravity', 'plugin_data', pluginName);
}

/**
 * Resolve the settings JSON file path for the context menu plugin.
 */
export function settingsFilePath(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const p = platform === 'win32' ? win32 : posix;
  return (
    options.settingsFile ||
    env.AGY_FILE_CTX_SETTINGS_FILE ||
    p.join(antigravityPluginDataDir({ ...options, env, platform }), 'settings.json')
  );
}
