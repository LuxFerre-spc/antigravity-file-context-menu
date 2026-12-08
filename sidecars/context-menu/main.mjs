import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFileContextMenuHost } from '../../lib/cdp-host.mjs';
import { discoverOpenWithApps } from '../../lib/file-actions.mjs';
import {
  loadSettings,
  resetSettings,
  resolveSystemLocale,
  saveSettings
} from '../../lib/settings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const UI_HTML_PATH = join(HERE, 'ui.html');

/**
 * Create backend handlers for the File Context Menu Sidecar settings Web UI.
 */
export function createSidecarHandlers({
  getSettings = () => loadSettings(),
  saveUserSettings = next => saveSettings(next),
  resetUserSettings = () => resetSettings(),
  getCdpStatus = () => ({ attachedCount: 0, status: '', portFile: '' }),
  pushSettingsToHost = () => {},
  discoverApps = () => discoverOpenWithApps(),
  systemLocale = resolveSystemLocale(),
  platform = process.platform,
  uiHtmlPath = UI_HTML_PATH
} = {}) {
  let cachedApps = null;
  const getApps = () => {
    if (!cachedApps) {
      cachedApps = discoverApps().map(({ id, label, kind, icon }) => ({ id, label, kind, icon }));
    }
    return cachedApps;
  };

  return {
    getHtml() {
      return readFileSync(uiHtmlPath, 'utf8');
    },
    getState() {
      return {
        settings: getSettings(),
        systemLocale,
        platform,
        cdp: getCdpStatus(),
        apps: getApps()
      };
    },
    updateSettings(payload) {
      const saved = saveUserSettings(payload);
      pushSettingsToHost(saved);
      return { ok: true, settings: saved };
    },
    resetAllSettings() {
      const reset = resetUserSettings();
      pushSettingsToHost(reset);
      return { ok: true, settings: reset };
    }
  };
}

async function startSidecarWebUi(handlers) {
  const { Response, SidecarApp } = await import('sidecar_sdk');
  const app = new SidecarApp();

  const serveUi = () =>
    new Response(handlers.getHtml(), {
      contentType: 'text/html; charset=utf-8',
      headers: { 'Cache-Control': 'no-store' }
    });

  app.page('/', serveUi);
  app.page('/settings', serveUi);
  app.api('/api/state', () => handlers.getState(), 'GET');
  app.api('/api/settings', data => {
    try {
      return handlers.updateSettings(data);
    } catch (err) {
      return new Response(JSON.stringify({ error: err?.message || 'Invalid settings' }), {
        status: 400,
        contentType: 'application/json'
      });
    }
  }, 'POST');
  app.api('/api/settings/reset', () => handlers.resetAllSettings(), 'POST');

  await app.run();
  return () => app.close();
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  const norm = p => {
    let resolved = p;
    try { resolved = realpathSync(p); } catch {}
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(process.argv[1]);
})();

if (isDirectRun) {
  let lastStatus = '';
  const systemLocale = resolveSystemLocale();
  const host = startFileContextMenuHost({
    getSettings: () => loadSettings(),
    systemLocale,
    onStatus(msg) {
      if (!msg || msg === lastStatus) return;
      lastStatus = msg;
      process.stderr.write(`[file-context-menu] ${msg}\n`);
    }
  });

  let closeWebUi = null;
  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    const handlers = createSidecarHandlers({
      getSettings: () => loadSettings(),
      saveUserSettings: next => saveSettings(next),
      resetUserSettings: () => resetSettings(),
      getCdpStatus: () => host.getStatus(),
      pushSettingsToHost: next => host.pushSettings(next),
      systemLocale
    });
    closeWebUi = await startSidecarWebUi(handlers);
  }

  const shutdown = async () => {
    host();
    if (closeWebUi) {
      try { await closeWebUi(); } catch {}
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
