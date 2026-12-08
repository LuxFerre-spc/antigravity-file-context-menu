import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInjectedSource,
  handleBridgeRequest,
  isHubTarget,
  isLoopbackHttpsPage
} from '../lib/cdp-host.mjs';
import { antigravityUserDataDir, devToolsPortFile } from '../lib/paths.mjs';

test('isLoopbackHttpsPage and isHubTarget match Antigravity 2.0 conversation targets', () => {
  assert.equal(
    isLoopbackHttpsPage({ type: 'page', url: 'https://127.0.0.1:41234/c/abc123' }),
    true
  );
  assert.equal(
    isLoopbackHttpsPage({ type: 'iframe', url: 'https://127.0.0.1:41234/c/abc123' }),
    false
  );
  assert.equal(
    isLoopbackHttpsPage({ type: 'page', url: 'https://example.com/c/abc123' }),
    false
  );
  assert.equal(
    isHubTarget({ type: 'page', url: 'https://127.0.0.1:41234/c/conv_01', title: 'Chat' }),
    true
  );
  assert.equal(
    isHubTarget({ type: 'page', url: 'https://127.0.0.1:41234/other', title: 'My Workspace - Antigravity' }),
    true
  );
  assert.equal(
    isHubTarget({ type: 'page', url: 'https://127.0.0.1:41234/blank', title: 'DevTools' }),
    false
  );
});

test('buildInjectedSource guards origin and version idempotency', () => {
  const src = buildInjectedSource('globalThis.__testRan = true;', {
    origin: 'https://127.0.0.1:9000',
    version: '1.0.0'
  });
  assert.match(src, /"https:\/\/127\.0\.0\.1:9000"/);
  assert.match(src, /__agyFileCtxMenu\?\.version === VERSION/);
  assert.match(src, /globalThis\.__testRan = true;/);

  const srcWithBootstrap = buildInjectedSource('globalThis.__testRan = true;', {
    origin: 'https://127.0.0.1:9000',
    version: '1.1.0',
    settings: { locale: 'zh-CN', menuItems: [{ id: 'reveal', enabled: true, dividerAfter: false }] },
    systemLocale: 'zh-CN'
  });
  assert.match(srcWithBootstrap, /__agyFileCtxBootstrap/);
  assert.match(srcWithBootstrap, /"zh-CN"/);
});

test('handleBridgeRequest routes file.open, file.reveal, file.openWithList, file.openWith, and file.resolvePath', async () => {
  const calls = [];
  const deps = {
    platform: 'win32',
    openLocalFile: async (uri, opts) => {
      calls.push({ op: 'openLocalFile', uri, opts });
      return { ok: true, path: 'D:\\demo.pdf' };
    },
    openFileWithApp: async (uri, appId, opts) => {
      calls.push({ op: 'openFileWithApp', uri, appId, opts });
      return { ok: true, appId };
    },
    discoverOpenWithApps: () => [
      { id: 'vscode', label: 'VS Code', kind: 'editor', icon: 'vscode', command: 'C:\\Code.exe' }
    ],
    resolveLocalFilePath: () => 'D:\\Bio-RADAR\\大论文终版(1).pdf',
    parseFileUriAnchor: () => ({ line: 12, column: 3 })
  };

  await handleBridgeRequest({ method: 'file.open', uri: 'file:///D:/demo.pdf' }, deps);
  await handleBridgeRequest({ method: 'file.reveal', uri: 'file:///D:/demo.pdf' }, deps);
  const list = await handleBridgeRequest({ method: 'file.openWithList' }, deps);
  const settingsReply = await handleBridgeRequest({
    method: 'settings.get',
    }, {
    ...deps,
    getSettings: () => ({ locale: 'zh-CN', menuItems: [{ id: 'reveal', enabled: true, dividerAfter: false }] }),
    systemLocale: 'zh-CN'
  });
  await handleBridgeRequest({ method: 'file.openWith', uri: 'file:///D:/demo.pdf', appId: 'vscode', line: 5 }, deps);
  const resolved = await handleBridgeRequest({ method: 'file.resolvePath', uri: 'file:///D:/a.pdf#L12C3' }, deps);

  assert.equal(calls[0].opts.action, 'open');
  assert.equal(calls[1].opts.action, 'reveal');
  assert.deepEqual(list, {
    apps: [{ id: 'vscode', label: 'VS Code', kind: 'editor', icon: 'vscode' }],
    platform: 'win32'
  });
  assert.equal('command' in list.apps[0], false);
  assert.equal(settingsReply.settings.locale, 'zh-CN');
  assert.equal(settingsReply.settings.menuItems[0].id, 'reveal');
  assert.equal(calls[2].appId, 'vscode');
  assert.equal(resolved.name, '大论文终版(1).pdf');
  assert.equal(resolved.line, 12);

  await assert.rejects(
    handleBridgeRequest({ method: 'unknown.method' }, deps),
    /Unsupported method/
  );
});

test('paths helpers resolve DevToolsActivePort per platform and env overrides', () => {
  assert.equal(
    antigravityUserDataDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\Me\\AppData\\Roaming' } }),
    'C:\\Users\\Me\\AppData\\Roaming\\Antigravity'
  );
  assert.equal(
    devToolsPortFile({ platform: 'win32', env: { ANTIGRAVITY_CDP_PORT_FILE: 'D:\\custom\\DevToolsActivePort' } }),
    'D:\\custom\\DevToolsActivePort'
  );
  assert.equal(
    devToolsPortFile({ platform: 'darwin', env: {}, home: '/Users/me' }),
    '/Users/me/Library/Application Support/Antigravity/DevToolsActivePort'
  );
});
