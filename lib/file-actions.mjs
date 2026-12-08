import { spawn } from 'node:child_process';
import { lookup as dnsLookup } from 'node:dns/promises';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WINDOWS_RUNNABLE_EXTENSIONS = new Set([
  '.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.psd1',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta',
  '.msi', '.msp', '.scr', '.pif', '.reg', '.msc', '.cpl', '.lnk', '.url', '.jar'
]);

const WIN_CMD_UNSAFE_RE = /[\r\n"&|<>^%!]/;
const COLON_LINE_SUFFIX_RE = /(?::|%3a)(\d+)(?:(?::|%3a)(\d+))?(?:-(\d+)(?:(?::|%3a)(\d+))?)?$/i;
const HASH_LINE_ANCHOR_RE = /^(?:L(\d+)(?:(?:C|:)(\d+))?(?:-L?\d+(?:(?:C|:)\d+)?)?|(\d+)(?:-\d+)?)$/i;
const TRAILING_HASH_LINE_ANCHOR_RE = /(?:#|%23)(?:L(\d+)(?:(?:C|:|%3a)(\d+))?(?:-L?\d+(?:(?:C|:|%3a)\d+)?)?|(\d+)(?:-\d+)?)$/i;

/**
 * Strip internal Electron / Antigravity variables so external GUI apps launch normally.
 */
export function cleanGuiEnv(env = process.env) {
  const copy = { ...env };
  for (const key of Object.keys(copy)) {
    const upper = key.toUpperCase();
    if (
      upper === 'ELECTRON_RUN_AS_NODE' ||
      upper === 'NODE_OPTIONS' ||
      upper === 'NODE_USE_ENV_PROXY' ||
      upper.startsWith('ANTIGRAVITY_SIDECAR_') ||
      upper === 'ANTIGRAVITY_LS_ADDRESS' ||
      upper === 'ANTIGRAVITY_CSRF_TOKEN' ||
      upper === 'ANTIGRAVITY_AGENTAPI_EXE' ||
      upper.startsWith('AGY_')
    ) {
      delete copy[key];
    }
  }
  return copy;
}

/**
 * Block executable/script extensions and NTFS alternate data streams on Windows.
 */
export function isWindowsRunnableFile(filePath) {
  const withoutDrive = String(filePath || '').replace(/^(?:\\\\\?\\)?[a-z]:/i, '');
  if (withoutDrive.includes(':')) return true;
  return WINDOWS_RUNNABLE_EXTENSIONS.has(
    win32.extname(withoutDrive.replace(/[. ]+$/, '')).toLowerCase()
  );
}

function isNonGlobalIpv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some(n => n < 0 || n > 255)) return false;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isNonGlobalIp(address) {
  const addr = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ver = isIP(addr);
  if (ver === 4) return isNonGlobalIpv4(addr);
  if (ver === 6) {
    if (addr === '::1') return true;
    const mapped = addr.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return isNonGlobalIpv4(mapped[1]);
    return /^f[cd][0-9a-f]{2}:/.test(addr) || /^fe[89ab][0-9a-f]:/.test(addr);
  }
  return false;
}

function isLoopbackOrKernelHost(hostname, platform) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (platform === 'win32' && host === 'wsl$') return true;
  return false;
}

function splitTrailingColonLineSuffix(uriWithoutFragment) {
  const queryIdx = uriWithoutFragment.indexOf('?');
  const pathPart = queryIdx >= 0 ? uriWithoutFragment.slice(0, queryIdx) : uriWithoutFragment;
  const queryPart = queryIdx >= 0 ? uriWithoutFragment.slice(queryIdx) : '';
  const slashIdx = Math.max(pathPart.lastIndexOf('/'), pathPart.lastIndexOf('\\'));
  const dirPart = slashIdx >= 0 ? pathPart.slice(0, slashIdx + 1) : '';
  const basePart = slashIdx >= 0 ? pathPart.slice(slashIdx + 1) : pathPart;
  const match = basePart.match(COLON_LINE_SUFFIX_RE);
  if (!match || match.index <= 0) {
    return { uri: uriWithoutFragment, line: null, column: null };
  }
  const line = Number(match[1]);
  const col = match[2] !== undefined ? Number(match[2]) : null;
  const endLine = match[3] !== undefined ? Number(match[3]) : null;
  const endCol = match[4] !== undefined ? Number(match[4]) : null;
  if (!(Number.isInteger(line) && line > 0)) return { uri: uriWithoutFragment, line: null, column: null };
  if (col !== null && !(Number.isInteger(col) && col > 0)) return { uri: uriWithoutFragment, line: null, column: null };
  if (endLine !== null && !(Number.isInteger(endLine) && endLine > 0)) return { uri: uriWithoutFragment, line: null, column: null };
  if (endCol !== null && !(Number.isInteger(endCol) && endCol > 0)) return { uri: uriWithoutFragment, line: null, column: null };
  const strippedBase = basePart.slice(0, match.index);
  return {
    uri: `${dirPart}${strippedBase}${queryPart}`,
    line,
    column: col
  };
}

function parseHashLineMatch(match) {
  if (!match) return { line: null, column: null };
  const line = Number(match[1] || match[3]);
  const col = match[2] ? Number(match[2]) : null;
  return {
    line: Number.isInteger(line) && line > 0 ? line : null,
    column: Number.isInteger(col) && col > 0 ? col : null
  };
}

function normalizeFileUriHash(uri) {
  let s = String(uri || '').trim();
  s = s.replace(/^file:\/\/\/\/([^/\\]+)/i, 'file://$1');
  s = s.replace(/^file:\/\/\/(?:\\\\|%5c%5c)([^/\\]+)/i, 'file://$1');
  let hashAnchor = { line: null, column: null };
  const hashIdx = s.indexOf('#');
  if (hashIdx >= 0) {
    const before = s.slice(0, hashIdx);
    const rawFrag = s.slice(hashIdx + 1);
    const decodedFragSep = rawFrag.replace(/%2f/gi, '/').replace(/%5c/gi, '/');
    let decodedForAnchor = rawFrag;
    try { decodedForAnchor = decodeURIComponent(rawFrag); } catch {}
    const directLineMatch = decodedFragSep.match(HASH_LINE_ANCHOR_RE) || decodedForAnchor.match(HASH_LINE_ANCHOR_RE);
    const beforeWithoutColon = splitTrailingColonLineSuffix(before).uri;
    const isDocHeading = /\.(?:md|markdown|html?|rst|adoc|pdf)$/i.test(beforeWithoutColon) && /^[^/\\#?.]+$/.test(decodedFragSep);
    if (directLineMatch) {
      hashAnchor = parseHashLineMatch(directLineMatch);
      s = before;
    } else if (isDocHeading) {
      s = before;
    } else {
      let tail = decodedFragSep;
      const trailingLineMatch = tail.match(TRAILING_HASH_LINE_ANCHOR_RE);
      if (trailingLineMatch) {
        hashAnchor = parseHashLineMatch(trailingLineMatch);
        tail = tail.slice(0, trailingLineMatch.index);
      } else {
        tail = tail.replace(/(\.(?:md|markdown|html?|rst|adoc|pdf)(?:(?::|%3a)\d+(?:(?::|%3a)\d+)?(?:-\d+(?:(?::|%3a)\d+)?)?)?)(?:#|%23)[^/\\#?.]+$/i, '$1');
      }
      s = `${before}%23${tail.replaceAll('#', '%23')}`;
    }
  }
  return { uriWithoutHash: s, hashAnchor };
}

function normalizeFileUri(uri, { stripColonLine = true } = {}) {
  const { uriWithoutHash, hashAnchor } = normalizeFileUriHash(uri);
  return stripColonLine && hashAnchor.line === null
    ? splitTrailingColonLineSuffix(uriWithoutHash).uri
    : uriWithoutHash;
}

/**
 * Extract optional line and column numbers from #L12C4 or :12:4 suffixes.
 */
export function parseFileUriAnchor(uri) {
  const { uriWithoutHash, hashAnchor } = normalizeFileUriHash(uri);
  if (hashAnchor.line !== null) return hashAnchor;
  const colon = splitTrailingColonLineSuffix(uriWithoutHash);
  return { line: colon.line, column: colon.column };
}

function normalizeWslFileUri(uri, platform) {
  if (platform === 'win32') return uri;
  const s = String(uri || '').trim();
  const m = s.match(/^file:\/\/(?:wsl\.localhost|wsl\$)\/[^/\\]+(\/.*)$/i);
  return m ? `file://${m[1]}` : uri;
}

function parseFileUri(uri, platform = process.platform, { stripColonLine = true } = {}) {
  if (typeof uri !== 'string' || !uri.trim()) throw new Error('Invalid file path');
  let parsed;
  try {
    parsed = new URL(normalizeFileUri(normalizeWslFileUri(uri, platform), { stripColonLine }));
  } catch {
    throw new Error('Invalid file URI format');
  }
  if (parsed.protocol !== 'file:') throw new Error('Only local file:// links are supported');
  parsed.hash = '';
  parsed.search = '';
  return { parsed, hostname: parsed.hostname || '' };
}

function toPlatformFilePath(parsed, platform) {
  const hasWindowsDriveOrHost = Boolean(parsed.hostname) || /^\/[a-zA-Z](?::|%3[aA])(?:\/|$)/.test(parsed.pathname);
  if (hasWindowsDriveOrHost && (platform === 'win32' || process.platform === 'win32')) {
    return fileURLToPath(parsed, { windows: true });
  }
  return fileURLToPath(parsed, { windows: false });
}

export function resolveLocalFilePath(uri, { platform = process.platform, stripColonLine = true } = {}) {
  const { parsed, hostname } = parseFileUri(uri, platform, { stripColonLine });
  if (isLoopbackOrKernelHost(hostname, platform)) return toPlatformFilePath(parsed, platform);
  if (platform === 'win32' && isNonGlobalIp(hostname)) return toPlatformFilePath(parsed, platform);
  throw new Error('Only local or LAN file paths are supported');
}

export async function resolveVerifiedLocalFilePath(
  uri,
  { platform = process.platform, lookup = dnsLookup, timeoutMs = 2000, stripColonLine = true } = {}
) {
  const { parsed, hostname } = parseFileUri(uri, platform, { stripColonLine });
  if (isLoopbackOrKernelHost(hostname, platform)) return toPlatformFilePath(parsed, platform);
  if (platform !== 'win32') throw new Error('Only local or LAN file paths are supported');
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isNonGlobalIp(host)) return toPlatformFilePath(parsed, platform);
    throw new Error('Only local or LAN file paths are supported');
  }
  let timer;
  let records;
  try {
    const query = Promise.resolve(lookup(host, { all: true }));
    records = await (timeoutMs > 0
      ? Promise.race([
          query,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('LAN host resolution timed out')), timeoutMs);
          })
        ])
      : query);
  } catch {
    throw new Error('Failed to resolve LAN host path');
  } finally {
    clearTimeout(timer);
  }
  const list = Array.isArray(records) ? records : (records ? [records] : []);
  if (!list.length || !list.every(entry => isNonGlobalIp(typeof entry === 'string' ? entry : entry?.address))) {
    throw new Error('Only local or LAN file paths are supported');
  }
  return toPlatformFilePath(parsed, platform);
}

export async function resolveExistingLocalFile(uri, { platform = process.platform, lookup = dnsLookup, exists = existsSync } = {}) {
  const { uriWithoutHash, hashAnchor } = normalizeFileUriHash(normalizeWslFileUri(uri, platform));
  const colon = hashAnchor.line === null
    ? splitTrailingColonLineSuffix(uriWithoutHash)
    : { uri: uriWithoutHash, line: null, column: null };
  if (platform !== 'win32' && colon.line !== null) {
    const rawPath = await resolveVerifiedLocalFilePath(uri, { platform, lookup, stripColonLine: false });
    if (exists(rawPath)) {
      return { filePath: rawPath, anchor: hashAnchor };
    }
  }
  const filePath = await resolveVerifiedLocalFilePath(uri, { platform, lookup, stripColonLine: true });
  if (!exists(filePath)) throw new Error('File or folder does not exist');
  const anchor = hashAnchor.line !== null ? hashAnchor : { line: colon.line, column: colon.column };
  return { filePath, anchor };
}

/**
 * Open a local file with the OS default app or reveal it in Explorer / Finder / File Manager.
 */
export async function openLocalFile(
  uri,
  { action = 'open', platform = process.platform, env = process.env, spawnProcess = spawn, exists = existsSync, stat = statSync, lookup = dnsLookup } = {}
) {
  if (action !== 'open' && action !== 'reveal') throw new Error('Unsupported file action');
  const { filePath } = await resolveExistingLocalFile(uri, { platform, lookup, exists });
  let isDir = false;
  try { isDir = Boolean(stat(filePath)?.isDirectory?.()); } catch {}
  if (action === 'open' && platform === 'win32' && !isDir && isWindowsRunnableFile(filePath)) {
    throw new Error('Executable or script files are blocked for safety; use "Show in File Explorer" or "Copy path" instead.');
  }

  let command;
  let args;
  const spawnOptions = { detached: true, stdio: 'ignore', env: cleanGuiEnv(env) };
  if (platform === 'win32') {
    command = 'explorer.exe';
    const normalized = /^[a-zA-Z]:[\\/]/.test(filePath) ? filePath.replace(/\//g, '\\') : filePath;
    if (action === 'reveal') {
      if (/^[a-zA-Z]:\\?$/.test(normalized)) {
        args = [normalized.endsWith('\\') ? normalized : `${normalized}\\`];
      } else {
        const clean = normalized.replace(/\\+$/, '').replace(/"/g, '');
        args = [`/select,"${clean}"`];
        spawnOptions.windowsVerbatimArguments = true;
      }
    } else {
      args = [normalized];
    }
  } else if (platform === 'darwin') {
    command = 'open';
    args = action === 'reveal' ? ['-R', filePath] : [filePath];
  } else {
    command = 'xdg-open';
    args = [action === 'reveal' ? (isDir ? filePath : dirname(filePath)) : filePath];
  }

  const child = spawnProcess(command, args, spawnOptions);
  child?.on?.('error', () => {});
  child?.unref?.();
  return { ok: true, path: filePath };
}

function firstExisting(paths, exists) {
  for (const p of paths) {
    if (p && exists(p)) return p;
  }
  return '';
}

function findInPath(cliNames, { platform, env, exists, winExeName = '' }) {
  const pathSep = platform === 'win32' ? ';' : ':';
  const rawPath = String(env?.PATH || env?.Path || '');
  const pathDirs = rawPath.split(pathSep).map(s => s.trim()).filter(Boolean);
  let cmdFallback = '';
  for (const dir of pathDirs) {
    for (const cli of cliNames) {
      if (platform === 'win32') {
        const exePath = join(dir, `${cli}.exe`);
        if (exists(exePath)) {
          if (winExeName) {
            const siblingExe = firstExisting([
              join(dir, winExeName),
              join(dir, '..', winExeName)
            ], exists);
            if (siblingExe) return siblingExe;
          }
          return exePath;
        }
        const cmdPath = firstExisting([join(dir, `${cli}.cmd`), join(dir, `${cli}.bat`)], exists);
        if (cmdPath) {
          const parentExe = winExeName
            ? firstExisting([join(dir, '..', winExeName), join(dir, '..', '..', '..', winExeName)], exists)
            : '';
          if (parentExe) return parentExe;
          if (!cmdFallback) cmdFallback = cmdPath;
        }
      } else {
        const p = join(dir, cli);
        if (exists(p)) return p;
      }
    }
  }
  return cmdFallback;
}

function scanWinVisualStudio(env, exists, readdir) {
  const bases = [env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter(Boolean).map(p => join(p, 'Microsoft Visual Studio'));
  for (const base of bases) {
    if (!exists(base)) continue;
    let years = [];
    try { years = readdir(base).sort().reverse(); } catch { continue; }
    for (const yr of years) {
      const yrDir = join(base, yr);
      let editions = [];
      try { editions = readdir(yrDir); } catch { continue; }
      for (const ed of editions) {
        const devenv = join(yrDir, ed, 'Common7', 'IDE', 'devenv.exe');
        if (exists(devenv)) return devenv;
      }
    }
  }
  return '';
}

function scanWinJetBrains(env, exists, readdir) {
  const specs = [
    ['idea', 'IntelliJ IDEA', 'idea64.exe', /intellij\s*idea/i],
    ['pycharm', 'PyCharm', 'pycharm64.exe', /pycharm/i],
    ['webstorm', 'WebStorm', 'webstorm64.exe', /webstorm/i],
    ['goland', 'GoLand', 'goland64.exe', /goland/i],
    ['rider', 'Rider', 'rider64.exe', /rider/i],
    ['clion', 'CLion', 'clion64.exe', /clion/i],
    ['phpstorm', 'PhpStorm', 'phpstorm64.exe', /phpstorm/i],
    ['datagrip', 'DataGrip', 'datagrip64.exe', /datagrip/i]
  ];
  const roots = [
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'JetBrains')
  ].filter(Boolean);
  const found = [];
  const seen = new Set();
  for (const root of roots) {
    if (!exists(root)) continue;
    let entries = [];
    try { entries = readdir(root); } catch { continue; }
    for (const entry of entries) {
      for (const [id, label, exe, re] of specs) {
        if (seen.has(id) || !re.test(entry)) continue;
        const bin = join(root, entry, 'bin', exe);
        if (exists(bin)) {
          seen.add(id);
          found.push({ id, label, kind: 'editor', icon: 'jetbrains', style: 'jetbrains', command: bin });
        }
      }
    }
  }
  return found;
}

function scanMacApplications(home, exists, readdir) {
  const dirs = ['/Applications', join(home, 'Applications')];
  const catalog = [
    { id: 'vscode', label: 'VS Code', icon: 'vscode', kind: 'editor', re: /^Visual Studio Code\.app$/i, cli: 'Contents/Resources/app/bin/code', style: 'vscode' },
    { id: 'vscode-insiders', label: 'VS Code Insiders', icon: 'vscode', kind: 'editor', re: /^Visual Studio Code - Insiders\.app$/i, cli: 'Contents/Resources/app/bin/code', style: 'vscode' },
    { id: 'cursor', label: 'Cursor', icon: 'cursor', kind: 'editor', re: /^Cursor\.app$/i, cli: 'Contents/Resources/app/bin/cursor', style: 'vscode' },
    { id: 'windsurf', label: 'Windsurf', icon: 'windsurf', kind: 'editor', re: /^Windsurf\.app$/i, cli: 'Contents/Resources/app/bin/windsurf', style: 'vscode' },
    { id: 'trae', label: 'Trae', icon: 'editor', kind: 'editor', re: /^Trae\.app$/i, cli: 'Contents/Resources/app/bin/marscode', style: 'vscode' },
    { id: 'zed', label: 'Zed', icon: 'zed', kind: 'editor', re: /^Zed\.app$/i, cli: 'Contents/MacOS/cli', style: 'zed' },
    { id: 'antigravity', label: 'Antigravity', icon: 'antigravity', kind: 'editor', re: /^Antigravity\.app$/i, cli: 'Contents/Resources/app/bin/antigravity', style: 'vscode' },
    { id: 'xcode', label: 'Xcode', icon: 'editor', kind: 'editor', re: /^Xcode\.app$/i, cli: '', style: 'mac-app' },
    { id: 'sublime', label: 'Sublime Text', icon: 'sublime', kind: 'editor', re: /^Sublime Text\.app$/i, cli: 'Contents/SharedSupport/bin/subl', style: 'sublime' },
    { id: 'idea', label: 'IntelliJ IDEA', icon: 'jetbrains', kind: 'editor', re: /^IntelliJ IDEA.*\.app$/i, cli: 'Contents/MacOS/idea', style: 'jetbrains' },
    { id: 'pycharm', label: 'PyCharm', icon: 'jetbrains', kind: 'editor', re: /^PyCharm.*\.app$/i, cli: 'Contents/MacOS/pycharm', style: 'jetbrains' },
    { id: 'webstorm', label: 'WebStorm', icon: 'jetbrains', kind: 'editor', re: /^WebStorm.*\.app$/i, cli: 'Contents/MacOS/webstorm', style: 'jetbrains' },
    { id: 'goland', label: 'GoLand', icon: 'jetbrains', kind: 'editor', re: /^GoLand.*\.app$/i, cli: 'Contents/MacOS/goland', style: 'jetbrains' },
    { id: 'rider', label: 'Rider', icon: 'jetbrains', kind: 'editor', re: /^Rider.*\.app$/i, cli: 'Contents/MacOS/rider', style: 'jetbrains' },
    { id: 'clion', label: 'CLion', icon: 'jetbrains', kind: 'editor', re: /^CLion.*\.app$/i, cli: 'Contents/MacOS/clion', style: 'jetbrains' },
    { id: 'android-studio', label: 'Android Studio', icon: 'jetbrains', kind: 'editor', re: /^Android Studio.*\.app$/i, cli: 'Contents/MacOS/studio', style: 'jetbrains' },
    { id: 'iterm', label: 'iTerm', icon: 'terminal', kind: 'terminal', re: /^iTerm\.app$/i, cli: '', style: 'terminal-mac' },
    { id: 'ghostty', label: 'Ghostty', icon: 'terminal', kind: 'terminal', re: /^Ghostty\.app$/i, cli: '', style: 'terminal-mac' },
    { id: 'warp', label: 'Warp', icon: 'terminal', kind: 'terminal', re: /^Warp\.app$/i, cli: '', style: 'terminal-mac' },
    { id: 'wezterm', label: 'WezTerm', icon: 'terminal', kind: 'terminal', re: /^WezTerm\.app$/i, cli: '', style: 'terminal-mac' },
    { id: 'kitty', label: 'Kitty', icon: 'terminal', kind: 'terminal', re: /^kitty\.app$/i, cli: '', style: 'terminal-mac' },
    { id: 'alacritty', label: 'Alacritty', icon: 'terminal', kind: 'terminal', re: /^Alacritty\.app$/i, cli: '', style: 'terminal-mac' }
  ];
  const found = new Map();
  for (const dir of dirs) {
    if (!exists(dir)) continue;
    let items = [];
    try { items = readdir(dir); } catch { continue; }
    for (const item of items) {
      for (const spec of catalog) {
        if (found.has(spec.id) || !spec.re.test(item)) continue;
        const appPath = join(dir, item);
        const cliPath = spec.cli ? join(appPath, spec.cli) : '';
        const hasCli = Boolean(cliPath && exists(cliPath));
        found.set(spec.id, {
          id: spec.id,
          label: spec.label,
          kind: spec.kind,
          icon: spec.icon,
          style: hasCli ? spec.style : (spec.kind === 'terminal' ? 'terminal-mac' : 'mac-app'),
          command: hasCli ? cliPath : appPath
        });
      }
    }
  }
  const ordered = catalog.map(c => found.get(c.id)).filter(Boolean);
  const sysTerminal = '/System/Applications/Utilities/Terminal.app';
  if (exists(sysTerminal)) {
    ordered.push({ id: 'terminal', label: 'Terminal', kind: 'terminal', icon: 'terminal', style: 'terminal-mac', command: sysTerminal });
  }
  return ordered;
}

/**
 * Discover installed editors, IDEs, system handlers, and terminals for the "Open With" submenu.
 */
export function discoverOpenWithApps({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  exists = existsSync,
  readdir = readdirSync
} = {}) {
  const editors = [];
  const terminals = [];
  const seen = new Set();
  const push = (list, item) => {
    if (!item || !item.id || seen.has(item.id)) return;
    seen.add(item.id);
    list.push(item);
  };

  if (platform === 'win32') {
    const e = env || {};
    const winEditors = [
      { id: 'vscode', label: 'VS Code', icon: 'vscode', style: 'vscode', winExeName: 'Code.exe', cliNames: ['code'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Microsoft VS Code', 'Code.exe')] },
      { id: 'vscode-insiders', label: 'VS Code Insiders', icon: 'vscode', style: 'vscode', winExeName: 'Code - Insiders.exe', cliNames: ['code-insiders'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Microsoft VS Code Insiders', 'Code - Insiders.exe')] },
      { id: 'cursor', label: 'Cursor', icon: 'cursor', style: 'vscode', winExeName: 'Cursor.exe', cliNames: ['cursor'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'cursor', 'Cursor.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'cursor', 'Cursor.exe')] },
      { id: 'windsurf', label: 'Windsurf', icon: 'windsurf', style: 'vscode', winExeName: 'Windsurf.exe', cliNames: ['windsurf'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Windsurf', 'Windsurf.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Windsurf', 'Windsurf.exe')] },
      { id: 'trae', label: 'Trae', icon: 'editor', style: 'vscode', winExeName: 'Trae.exe', cliNames: ['trae'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Trae', 'Trae.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Trae', 'Trae.exe')] },
      { id: 'zed', label: 'Zed', icon: 'zed', style: 'zed', winExeName: 'Zed.exe', cliNames: ['zed'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Zed', 'Zed.exe'), e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Zed', 'bin', 'zed.exe')] },
      { id: 'antigravity', label: 'Antigravity', icon: 'antigravity', style: 'vscode', winExeName: 'Antigravity.exe', cliNames: ['antigravity'], paths: [e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe'), e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe'), e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Antigravity', 'Antigravity.exe')] },
      { id: 'sublime', label: 'Sublime Text', icon: 'sublime', style: 'sublime', winExeName: 'sublime_text.exe', cliNames: ['subl'], paths: [e.PROGRAMFILES && join(e.PROGRAMFILES, 'Sublime Text', 'sublime_text.exe'), e.PROGRAMFILES && join(e.PROGRAMFILES, 'Sublime Text 3', 'sublime_text.exe')] },
      { id: 'notepadpp', label: 'Notepad++', icon: 'editor', style: 'notepadpp', winExeName: 'notepad++.exe', cliNames: ['notepad++'], paths: [e.PROGRAMFILES && join(e.PROGRAMFILES, 'Notepad++', 'notepad++.exe'), e['PROGRAMFILES(X86)'] && join(e['PROGRAMFILES(X86)'], 'Notepad++', 'notepad++.exe')] }
    ];
    for (const spec of winEditors) {
      const cmd = firstExisting(spec.paths, exists) || findInPath(spec.cliNames, { platform, env: e, exists, winExeName: spec.winExeName });
      if (cmd) push(editors, { id: spec.id, label: spec.label, kind: 'editor', icon: spec.icon, style: spec.style, command: cmd });
    }
    const vsCmd = scanWinVisualStudio(e, exists, readdir);
    if (vsCmd) push(editors, { id: 'visualstudio', label: 'Visual Studio', kind: 'editor', icon: 'visualstudio', style: 'vs', command: vsCmd });
    for (const jb of scanWinJetBrains(e, exists, readdir)) push(editors, jb);

    const winAppsDir = e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Microsoft', 'WindowsApps');
    let wtCmd = firstExisting([winAppsDir && join(winAppsDir, 'wt.exe')], exists) || findInPath(['wt'], { platform, env: e, exists });
    if (!wtCmd && winAppsDir) {
      try {
        if (readdir(winAppsDir).some(n => String(n).toLowerCase() === 'wt.exe')) wtCmd = join(winAppsDir, 'wt.exe');
      } catch {}
    }
    if (wtCmd) push(terminals, { id: 'terminal', label: 'Terminal', kind: 'terminal', icon: 'terminal', style: 'terminal-wt', command: wtCmd });
    const gitBash = firstExisting([
      e.PROGRAMFILES && join(e.PROGRAMFILES, 'Git', 'git-bash.exe'),
      e['PROGRAMFILES(X86)'] && join(e['PROGRAMFILES(X86)'], 'Git', 'git-bash.exe'),
      e.LOCALAPPDATA && join(e.LOCALAPPDATA, 'Programs', 'Git', 'git-bash.exe')
    ], exists) || findInPath(['git'], { platform, env: e, exists, winExeName: 'git-bash.exe' });
    if (gitBash && /git-bash\.exe$/i.test(gitBash)) {
      push(terminals, { id: 'git-bash', label: 'Git Bash', kind: 'terminal', icon: 'gitbash', style: 'terminal-gitbash', command: gitBash });
    }
    const wslCmd = firstExisting([join(e.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe')], exists);
    if (wslCmd) push(terminals, { id: 'wsl', label: 'WSL', kind: 'terminal', icon: 'wsl', style: 'terminal-wsl', command: wslCmd });
  } else if (platform === 'darwin') {
    for (const item of scanMacApplications(home, exists, readdir)) {
      push(item.kind === 'terminal' ? terminals : editors, item);
    }
  } else {
    const linuxEditors = [
      { id: 'vscode', label: 'VS Code', icon: 'vscode', style: 'vscode', cliNames: ['code'], paths: [join(home, '.local', 'bin', 'code'), '/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code'] },
      { id: 'vscode-insiders', label: 'VS Code Insiders', icon: 'vscode', style: 'vscode', cliNames: ['code-insiders'], paths: ['/usr/bin/code-insiders', '/snap/bin/code-insiders'] },
      { id: 'cursor', label: 'Cursor', icon: 'cursor', style: 'vscode', cliNames: ['cursor'], paths: [join(home, '.local', 'bin', 'cursor'), '/usr/local/bin/cursor', '/usr/bin/cursor'] },
      { id: 'windsurf', label: 'Windsurf', icon: 'windsurf', style: 'vscode', cliNames: ['windsurf'], paths: [join(home, '.local', 'bin', 'windsurf'), '/usr/local/bin/windsurf', '/usr/bin/windsurf'] },
      { id: 'trae', label: 'Trae', icon: 'editor', style: 'vscode', cliNames: ['trae'], paths: [join(home, '.local', 'bin', 'trae'), '/usr/local/bin/trae', '/usr/bin/trae'] },
      { id: 'zed', label: 'Zed', icon: 'zed', style: 'zed', cliNames: ['zed', 'zeditor'], paths: [join(home, '.local', 'bin', 'zed'), '/usr/local/bin/zed', '/usr/bin/zed', '/usr/bin/zeditor'] },
      { id: 'antigravity', label: 'Antigravity', icon: 'antigravity', style: 'vscode', cliNames: ['antigravity'], paths: ['/usr/bin/antigravity', '/usr/local/bin/antigravity'] },
      { id: 'sublime', label: 'Sublime Text', icon: 'sublime', style: 'sublime', cliNames: ['subl'], paths: ['/usr/bin/subl', '/usr/local/bin/subl', '/snap/bin/subl'] },
      { id: 'idea', label: 'IntelliJ IDEA', icon: 'jetbrains', style: 'jetbrains', cliNames: ['idea'], paths: [join(home, '.local', 'bin', 'idea'), '/usr/local/bin/idea'] },
      { id: 'pycharm', label: 'PyCharm', icon: 'jetbrains', style: 'jetbrains', cliNames: ['pycharm'], paths: [join(home, '.local', 'bin', 'pycharm'), '/usr/local/bin/pycharm'] },
      { id: 'webstorm', label: 'WebStorm', icon: 'jetbrains', style: 'jetbrains', cliNames: ['webstorm'], paths: [join(home, '.local', 'bin', 'webstorm'), '/usr/local/bin/webstorm'] },
      { id: 'goland', label: 'GoLand', icon: 'jetbrains', style: 'jetbrains', cliNames: ['goland'], paths: [join(home, '.local', 'bin', 'goland'), '/usr/local/bin/goland'] }
    ];
    for (const spec of linuxEditors) {
      const cmd = firstExisting(spec.paths, exists) || findInPath(spec.cliNames, { platform, env, exists });
      if (cmd) push(editors, { id: spec.id, label: spec.label, kind: 'editor', icon: spec.icon, style: spec.style, command: cmd });
    }
    const linuxTerminals = [
      { id: 'ghostty', label: 'Ghostty', cliNames: ['ghostty'] },
      { id: 'wezterm', label: 'WezTerm', cliNames: ['wezterm'] },
      { id: 'kitty', label: 'Kitty', cliNames: ['kitty'] },
      { id: 'alacritty', label: 'Alacritty', cliNames: ['alacritty'] },
      { id: 'gnome-terminal', label: 'Terminal', cliNames: ['gnome-terminal', 'konsole', 'xfce4-terminal', 'x-terminal-emulator'] }
    ];
    for (const spec of linuxTerminals) {
      const cmd = findInPath(spec.cliNames, { platform, env, exists });
      if (cmd) push(terminals, { id: spec.id, label: spec.label, kind: 'terminal', icon: 'terminal', style: 'terminal-linux', command: cmd });
    }
  }

  const systemItems = [
    { id: 'default', label: 'Default app', kind: 'system', icon: 'default', style: 'default', command: '' },
    { id: 'explorer', label: platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'File Explorer' : 'File Manager', kind: 'system', icon: 'explorer', style: 'explorer', command: '' }
  ];

  return [...editors, ...systemItems, ...terminals];
}

/**
 * Open a local file or folder with a specific discovered editor, terminal, or system handler.
 */
export async function openFileWithApp(
  uri,
  appId,
  {
    line = null,
    column = null,
    platform = process.platform,
    env = process.env,
    home = homedir(),
    spawnProcess = spawn,
    exists = existsSync,
    readdir = readdirSync,
    stat = statSync,
    lookup = dnsLookup
  } = {}
) {
  const id = String(appId || '').trim();
  if (!id || id === 'default') {
    const res = await openLocalFile(uri, { action: 'open', platform, env, spawnProcess, exists, stat, lookup });
    return { ...res, appId: 'default', label: 'Default app' };
  }
  if (id === 'explorer') {
    const res = await openLocalFile(uri, { action: 'reveal', platform, env, spawnProcess, exists, stat, lookup });
    return { ...res, appId: 'explorer', label: platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'File Explorer' : 'File Manager' };
  }

  const apps = discoverOpenWithApps({ platform, env, home, exists, readdir });
  const app = apps.find(a => a.id === id);
  if (!app || !app.command) throw new Error('Selected application was not found on this machine');

  const { filePath, anchor } = await resolveExistingLocalFile(uri, { platform, lookup, exists });
  const targetLine = Number.isInteger(Number(line)) && Number(line) > 0 ? Number(line) : anchor.line;
  const targetCol = Number.isInteger(Number(column)) && Number(column) > 0 ? Number(column) : anchor.column;
  let isDir = false;
  try { isDir = Boolean(stat(filePath)?.isDirectory?.()); } catch {}
  const targetDir = isDir ? filePath : dirname(filePath);

  let command = app.command;
  let args = [filePath];
  const spawnOptions = { detached: true, stdio: 'ignore', windowsHide: app.kind !== 'terminal', env: cleanGuiEnv(env) };

  if (app.style === 'vscode') {
    args = isDir ? [filePath] : (targetLine ? ['-g', `${filePath}:${targetLine}:${targetCol || 1}`] : [filePath]);
  } else if (app.style === 'zed' || app.style === 'sublime') {
    args = isDir ? [filePath] : [targetLine ? `${filePath}:${targetLine}${targetCol ? `:${targetCol}` : ''}` : filePath];
  } else if (app.style === 'notepadpp') {
    args = isDir ? [filePath] : [...(targetLine ? [`-n${targetLine}`, ...(targetCol ? [`-c${targetCol}`] : [])] : []), filePath];
  } else if (app.style === 'jetbrains') {
    args = isDir ? [filePath] : [...(targetLine ? ['--line', String(targetLine), ...(targetCol ? ['--column', String(targetCol)] : [])] : []), filePath];
  } else if (app.style === 'vs') {
    args = isDir ? [filePath] : ['/Edit', filePath];
  } else if (app.style === 'mac-app') {
    command = 'open';
    args = ['-a', app.command, filePath];
  } else if (app.style === 'terminal-wt') {
    args = ['-d', targetDir];
  } else if (app.style === 'terminal-gitbash') {
    args = [`--cd=${targetDir}`];
  } else if (app.style === 'terminal-wsl') {
    args = ['--cd', targetDir];
  } else if (app.style === 'terminal-mac') {
    command = 'open';
    args = ['-a', app.command, targetDir];
  } else if (app.style === 'terminal-linux') {
    spawnOptions.cwd = targetDir;
    args = [];
  }

  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)) {
    if (WIN_CMD_UNSAFE_RE.test(command) || args.some(a => WIN_CMD_UNSAFE_RE.test(a))) {
      throw new Error('File path contains Windows batch metacharacters; refused .cmd launch for safety');
    }
    const commandLine = [command, ...args].map(arg => `"${arg}"`).join(' ');
    args = ['/d', '/s', '/c', `"${commandLine}"`];
    command = env?.ComSpec || 'cmd.exe';
    spawnOptions.windowsVerbatimArguments = true;
  }

  const child = spawnProcess(command, args, spawnOptions);
  child?.on?.('error', () => {});
  child?.unref?.();
  return { ok: true, path: filePath, appId: app.id, label: app.label, line: targetLine, column: targetCol };
}
