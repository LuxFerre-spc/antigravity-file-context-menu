import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInjectedSource,
  handleBridgeRequest,
  isHubTarget,
  isLoopbackHubPage,
  isLoopbackHubUrl,
  isLoopbackHttpsPage
} from '../lib/cdp-host.mjs';
import { antigravityUserDataDir, devToolsPortFile } from '../lib/paths.mjs';

test('isLoopbackHubPage and isHubTarget match both HTTPS and Antigravity 2.40 HTTP Hub targets', () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    for (const scheme of ['http', 'https']) {
      const origin = `${scheme}://${host}:41234`;
      assert.equal(isLoopbackHubPage({ type: 'page', url: `${origin}/c/abc123` }), true);
      assert.equal(isHubTarget({ type: 'page', url: `${origin}/c/conv_01`, title: 'Chat' }), true);
      assert.equal(isHubTarget({ type: 'page', url: `${origin}/other`, title: 'My Workspace - Antigravity' }), true);
      assert.equal(isHubTarget({ type: 'page', url: `${origin}/blank`, title: 'DevTools' }), false);
    }
  }
  assert.equal(isLoopbackHttpsPage({ type: 'page', url: 'http://127.0.0.1:41234/c/abc123' }), true);
  assert.equal(isLoopbackHubPage({ type: 'iframe', url: 'http://127.0.0.1:41234/c/abc123' }), false);
  for (const badUrl of [
    'http://localhost',
    'http://localhost:0',
    'http://user@127.0.0.1:41234/c/abc',
    'https://example.com/c/abc123',
    'http://127.0.0.1.example.org:41234/c/abc'
  ]) {
    assert.equal(isLoopbackHubPage({ type: 'page', url: badUrl }), false, badUrl);
    assert.equal(isHubTarget({ type: 'page', url: badUrl, title: 'Antigravity' }), false, badUrl);
  }
  assert.equal(isLoopbackHubUrl(new URL('http://127.0.0.1:5000')), true);
});

test('buildInjectedSource guards origin and version idempotency', () => {
  const src = buildInjectedSource('globalThis.__testRan = true;', {
    origin: 'https://127.0.0.1:9000',
    version: '1.0.0'
  });
  assert.match(src, /"https:\/\/127\.0\.0\.1:9000"/);
  assert.match(src, /__agyFileCtxMenu\?\.version === VERSION/);
  assert.match(src, /globalThis\.__testRan = true;/);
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
  await handleBridgeRequest({ method: 'file.openWith', uri: 'file:///D:/demo.pdf', appId: 'vscode', line: 5 }, deps);
  const resolved = await handleBridgeRequest({ method: 'file.resolvePath', uri: 'file:///D:/a.pdf#L12C3' }, deps);

  assert.equal(calls[0].opts.action, 'open');
  assert.equal(calls[1].opts.action, 'reveal');
  assert.deepEqual(list, {
    apps: [{ id: 'vscode', label: 'VS Code', kind: 'editor', icon: 'vscode' }],
    platform: 'win32'
  });
  assert.equal('command' in list.apps[0], false);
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
