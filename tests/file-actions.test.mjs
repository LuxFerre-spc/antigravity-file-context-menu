import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanGuiEnv,
  discoverOpenWithApps,
  isWindowsRunnableFile,
  openFileWithApp,
  openLocalFile,
  parseFileUriAnchor,
  resolveLocalFilePath
} from '../lib/file-actions.mjs';

test('parseFileUriAnchor extracts #L and :line:col anchors', () => {
  assert.deepEqual(parseFileUriAnchor('file:///D:/Bio-RADAR/main.py#L42'), { line: 42, column: null });
  assert.deepEqual(parseFileUriAnchor('file:///D:/Bio-RADAR/main.py#L42C7'), { line: 42, column: 7 });
  assert.deepEqual(parseFileUriAnchor('file:///D:/Bio-RADAR/main.py#L10-L20'), { line: 10, column: null });
  assert.deepEqual(parseFileUriAnchor('file:///D:/Bio-RADAR/main.py:15:3'), { line: 15, column: 3 });
  assert.deepEqual(parseFileUriAnchor('file:///D:/Bio-RADAR/README.md#usage'), { line: null, column: null });
});

test('resolveLocalFilePath handles spaces, CJK filenames, and rejects non-local targets', () => {
  const winPath = resolveLocalFilePath(
    'file:///C:/Users/LuxFerre/Desktop/%E9%9B%B7%E8%BE%BE%20%E6%B5%8B%E8%AF%95.pptx',
    { platform: 'win32' }
  );
  assert.equal(winPath, 'C:\\Users\\LuxFerre\\Desktop\\雷达 测试.pptx');

  const stripped = resolveLocalFilePath('file:///D:/repo/app.mjs:25:4', { platform: 'win32' });
  assert.equal(stripped, 'D:\\repo\\app.mjs');

  assert.throws(() => resolveLocalFilePath('https://example.com/a.txt', { platform: 'win32' }), /file:\/\//);
  assert.throws(() => resolveLocalFilePath('file://evil.example.com/share/a.txt', { platform: 'win32' }), /local or LAN/);
});

test('isWindowsRunnableFile blocks executables, scripts, trailing dots, and NTFS ADS', () => {
  assert.equal(isWindowsRunnableFile('C:\\Downloads\\setup.exe'), true);
  assert.equal(isWindowsRunnableFile('C:\\Scripts\\run.ps1 '), true);
  assert.equal(isWindowsRunnableFile('C:\\Scripts\\bad.bat.'), true);
  assert.equal(isWindowsRunnableFile('C:\\Docs\\notes.txt:evil'), true);
  assert.equal(isWindowsRunnableFile('C:\\Docs\\paper.pdf'), false);
  assert.equal(isWindowsRunnableFile('C:\\Docs\\slides.pptx'), false);
});

test('cleanGuiEnv strips Electron and Antigravity internal variables while preserving PATH', () => {
  const cleaned = cleanGuiEnv({
    PATH: 'C:\\Windows\\System32',
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: '--max-old-space-size=4096',
    ANTIGRAVITY_CSRF_TOKEN: 'secret',
    ANTIGRAVITY_SIDECAR_FOO: 'bar',
    AGY_INTERNAL: '1'
  });
  assert.equal(cleaned.PATH, 'C:\\Windows\\System32');
  assert.equal('ELECTRON_RUN_AS_NODE' in cleaned, false);
  assert.equal('NODE_OPTIONS' in cleaned, false);
  assert.equal('ANTIGRAVITY_CSRF_TOKEN' in cleaned, false);
  assert.equal('ANTIGRAVITY_SIDECAR_FOO' in cleaned, false);
  assert.equal('AGY_INTERNAL' in cleaned, false);
});

test('openLocalFile opens and reveals files across platforms with mocked spawn', async () => {
  const calls = [];
  const spawnMock = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { unref() {}, on() {} };
  };

  await openLocalFile('file:///C:/Users/Test/My%20File.pdf', {
    action: 'open',
    platform: 'win32',
    env: { PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1' },
    exists: () => true,
    stat: () => ({ isDirectory: () => false }),
    spawnProcess: spawnMock
  });
  assert.equal(calls[0].cmd, 'explorer.exe');
  assert.deepEqual(calls[0].args, ['C:\\Users\\Test\\My File.pdf']);
  assert.equal('ELECTRON_RUN_AS_NODE' in calls[0].opts.env, false);

  await openLocalFile('file:///C:/Users/Test/My%20File.pdf', {
    action: 'reveal',
    platform: 'win32',
    exists: () => true,
    stat: () => ({ isDirectory: () => false }),
    spawnProcess: spawnMock
  });
  assert.equal(calls[1].cmd, 'explorer.exe');
  assert.deepEqual(calls[1].args, ['/select,"C:\\Users\\Test\\My File.pdf"']);
  assert.equal(calls[1].opts.windowsVerbatimArguments, true);

  await assert.rejects(
    openLocalFile('file:///C:/Scripts/test.ps1', {
      action: 'open',
      platform: 'win32',
      exists: () => true,
      stat: () => ({ isDirectory: () => false }),
      spawnProcess: spawnMock
    }),
    /blocked/
  );

  await openLocalFile('file:///C:/Scripts/test.ps1', {
    action: 'reveal',
    platform: 'win32',
    exists: () => true,
    stat: () => ({ isDirectory: () => false }),
    spawnProcess: spawnMock
  });
  assert.deepEqual(calls[2].args, ['/select,"C:\\Scripts\\test.ps1"']);

  await openLocalFile('file:///Users/dev/notes.md', {
    action: 'reveal',
    platform: 'darwin',
    exists: () => true,
    stat: () => ({ isDirectory: () => false }),
    spawnProcess: spawnMock
  });
  assert.equal(calls[3].cmd, 'open');
  assert.deepEqual(calls[3].args, ['-R', '/Users/dev/notes.md']);
});

test('discoverOpenWithApps and openFileWithApp support custom paths and line jump', async () => {
  const existing = new Set([
    'C:\\Apps\\VSCode\\bin\\code.cmd',
    'C:\\Apps\\VSCode\\Code.exe',
    'D:\\Software\\Git\\cmd\\git.exe',
    'D:\\Software\\Git\\git-bash.exe',
    'C:\\Work\\app.py'
  ]);
  const exists = p => existing.has(p);
  const env = {
    PATH: 'D:\\Software\\Git\\cmd;C:\\Apps\\VSCode\\bin',
    LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local',
    PROGRAMFILES: 'C:\\Program Files'
  };

  const apps = discoverOpenWithApps({
    platform: 'win32',
    env,
    exists,
    readdir: () => []
  });
  assert.ok(apps.some(a => a.id === 'vscode' && a.command === 'C:\\Apps\\VSCode\\Code.exe'));
  assert.ok(apps.some(a => a.id === 'git-bash' && a.command === 'D:\\Software\\Git\\git-bash.exe'));
  assert.ok(apps.some(a => a.id === 'default'));
  assert.ok(apps.some(a => a.id === 'explorer'));

  const spawned = [];
  const res = await openFileWithApp('file:///C:/Work/app.py#L42C5', 'vscode', {
    platform: 'win32',
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    exists,
    readdir: () => [],
    stat: () => ({ isDirectory: () => false }),
    spawnProcess: (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return { unref() {}, on() {} };
    }
  });
  assert.equal(res.ok, true);
  assert.equal(spawned[0].cmd, 'C:\\Apps\\VSCode\\Code.exe');
  assert.deepEqual(spawned[0].args, ['-g', 'C:\\Work\\app.py:42:5']);
  assert.equal('ELECTRON_RUN_AS_NODE' in spawned[0].opts.env, false);
});
