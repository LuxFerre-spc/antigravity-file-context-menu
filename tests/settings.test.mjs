import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { antigravityPluginDataDir, settingsFilePath } from '../lib/paths.mjs';
import {
  createDefaultSettings,
  loadSettings,
  normalizeMenuSettings,
  resetSettings,
  saveSettings
} from '../lib/settings.mjs';
import { createSidecarHandlers } from '../sidecars/context-menu/main.mjs';

test('normalizeMenuSettings preserves defaults and handles custom order, duplicates, and unknown IDs', () => {
  const def = normalizeMenuSettings(null);
  assert.equal(def.locale, 'auto');
  assert.deepEqual(def.menuItems.map(i => i.id), [
    'openDefault',
    'reveal',
    'openWith',
    'copyPath',
    'copyName'
  ]);
  assert.equal(def.menuItems[2].dividerAfter, true);

  const custom = normalizeMenuSettings({
    locale: 'zh-CN',
    menuItems: [
      { id: 'reveal', enabled: true, dividerAfter: true },
      { id: 'reveal', enabled: false },
      { id: 'unknownAction', enabled: true },
      { id: 'copyPath', enabled: true, dividerAfter: false },
      { id: 'openDefault', enabled: false, dividerAfter: false }
    ]
  });

  assert.equal(custom.locale, 'zh-CN');
  assert.deepEqual(custom.menuItems, [
    { id: 'reveal', enabled: true, dividerAfter: true },
    { id: 'copyPath', enabled: true, dividerAfter: false },
    { id: 'openDefault', enabled: false, dividerAfter: false },
    { id: 'openWith', enabled: true, dividerAfter: true },
    { id: 'copyName', enabled: true, dividerAfter: false }
  ]);
});

test('normalizeMenuSettings guards against disabling every item', () => {
  const allDisabled = {
    locale: 'en',
    menuItems: [
      { id: 'openDefault', enabled: false },
      { id: 'reveal', enabled: false },
      { id: 'openWith', enabled: false },
      { id: 'copyPath', enabled: false },
      { id: 'copyName', enabled: false }
    ]
  };

  assert.throws(
    () => normalizeMenuSettings(allDisabled, { strict: true }),
    /At least one menu item/
  );
  const relaxed = normalizeMenuSettings(allDisabled, { strict: false });
  assert.equal(relaxed.menuItems[0].enabled, true);
});

test('saveSettings, loadSettings, and resetSettings persist atomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-ctx-settings-'));
  const file = join(dir, 'settings.json');
  try {
    assert.deepEqual(loadSettings({ settingsFile: file }), createDefaultSettings());

    const saved = saveSettings({
      locale: 'zh-CN',
      menuItems: [
        { id: 'copyPath', enabled: true, dividerAfter: true },
        { id: 'reveal', enabled: true, dividerAfter: false },
        { id: 'openDefault', enabled: true, dividerAfter: false },
        { id: 'openWith', enabled: false, dividerAfter: false },
        { id: 'copyName', enabled: true, dividerAfter: false }
      ]
    }, { settingsFile: file });

    assert.equal(saved.locale, 'zh-CN');
    assert.deepEqual(loadSettings({ settingsFile: file }), saved);

    const reset = resetSettings({ settingsFile: file });
    assert.deepEqual(reset, createDefaultSettings());
    assert.deepEqual(loadSettings({ settingsFile: file }), createDefaultSettings());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('paths helpers resolve plugin data directory and settings file', () => {
  assert.equal(
    antigravityPluginDataDir({ platform: 'win32', env: {}, home: 'C:\\Users\\Demo' }),
    'C:\\Users\\Demo\\.gemini\\antigravity\\plugin_data\\antigravity-file-context-menu'
  );
  assert.equal(
    settingsFilePath({ platform: 'darwin', env: { ANTIGRAVITY_PLUGIN_DATA_DIR: '/tmp/plugin-data' } }),
    '/tmp/plugin-data/settings.json'
  );
});

test('createSidecarHandlers reads state, updates settings, pushes live config, and serves HTML', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-ctx-sidecar-'));
  const file = join(dir, 'settings.json');
  const pushed = [];
  try {
    const handlers = createSidecarHandlers({
      getSettings: () => loadSettings({ settingsFile: file }),
      saveUserSettings: next => saveSettings(next, { settingsFile: file }),
      resetUserSettings: () => resetSettings({ settingsFile: file }),
      getCdpStatus: () => ({ attachedCount: 2, status: 'Attached', portFile: 'port' }),
      pushSettingsToHost: next => pushed.push(next),
      discoverApps: () => [
        { id: 'antigravity', label: 'Antigravity', kind: 'editor', icon: 'antigravity', command: 'C:\\Antigravity.exe' },
        { id: 'terminal', label: 'Terminal', kind: 'terminal', icon: 'terminal', command: 'wt.exe' }
      ],
      systemLocale: 'zh-CN',
      platform: 'win32'
    });

    const html = handlers.getHtml();
    assert.match(html, /File Context Menu/);
    assert.match(html, /src="\/preload\.js"/);

    const initialState = handlers.getState();
    assert.equal(initialState.cdp.attachedCount, 2);
    assert.equal(initialState.apps.length, 2);
    assert.equal('command' in initialState.apps[0], false);

    const updated = handlers.updateSettings({
      locale: 'zh-CN',
      menuItems: [
        { id: 'reveal', enabled: true, dividerAfter: false },
        { id: 'openDefault', enabled: true, dividerAfter: false },
        { id: 'openWith', enabled: true, dividerAfter: true },
        { id: 'copyPath', enabled: true, dividerAfter: false },
        { id: 'copyName', enabled: true, dividerAfter: false }
      ]
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.settings.menuItems[0].id, 'reveal');
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].menuItems[0].id, 'reveal');

    const reset = handlers.resetAllSettings();
    assert.equal(reset.ok, true);
    assert.equal(reset.settings.menuItems[0].id, 'openDefault');
    assert.equal(pushed.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('context-menu-client.js and sidecar ui.html inline script parse cleanly', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const clientJs = readFileSync(join(repoRoot, 'lib', 'context-menu-client.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(clientJs, { filename: 'context-menu-client.js' }));

  const html = readFileSync(join(repoRoot, 'sidecars', 'context-menu', 'ui.html'), 'utf8');
  const match = html.match(/<script>\s*([\s\S]*?)\s*<\/script>\s*<\/body>/i);
  assert.ok(match && match[1], 'Expected inline script block in ui.html');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'ui.html' }));
});

