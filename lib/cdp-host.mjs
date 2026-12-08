import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverOpenWithApps,
  openFileWithApp,
  openLocalFile,
  parseFileUriAnchor,
  resolveLocalFilePath
} from './file-actions.mjs';
import { devToolsPortFile } from './paths.mjs';
import { loadSettings, normalizeMenuSettings, resolveSystemLocale } from './settings.mjs';

const CLIENT_SCRIPT_PATH = join(dirname(fileURLToPath(import.meta.url)), 'context-menu-client.js');
const PKG_VERSION = '1.1.0';
const BINDING_NAME = '__agyFileCtxHost';

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;
const AUTH_SCREEN_PATH_RE = /^\/(?:onboarding|login|signin|welcome)(?:\/|$)/;

export function isLoopbackHttpsPage(target) {
  try {
    const url = new URL(target?.url);
    return target?.type === 'page' && url.protocol === 'https:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

export function isHubTarget(target) {
  if (!isLoopbackHttpsPage(target)) return false;
  try {
    const pathname = new URL(target.url).pathname;
    return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(pathname) || AUTH_SCREEN_PATH_RE.test(pathname);
  } catch {
    return false;
  }
}

export function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let sequence = 0;
    const listeners = new Set();
    const timeout = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP connection timed out'));
    }, 4000);
    const cleanupPending = () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP connection closed'));
      }
      pending.clear();
    };
    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('CDP endpoint unavailable'));
    });
    socket.addEventListener('close', cleanupPending);
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      const p = pending.get(message.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(message.id);
        if (message.error) p.reject(new Error(message.error.message));
        else p.resolve(message.result);
      } else {
        for (const listener of listeners) listener(message);
      }
    });
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve({
        socket,
        onEvent: listener => listeners.add(listener),
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('CDP socket is closed'));
          }
          return new Promise((res, rej) => {
            const id = ++sequence;
            const timeoutMs = method === 'Runtime.evaluate' ? 15000 : 5000;
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timed out`));
            }, timeoutMs);
            pending.set(id, { resolve: res, reject: rej, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        }
      });
    });
  });
}

export async function sendHostReply(client, contextId, requestId, reply) {
  const idJson = JSON.stringify(requestId);
  let serialized;
  try {
    serialized = JSON.stringify(reply);
  } catch (err) {
    serialized = JSON.stringify({ error: err?.message || 'Failed to serialize response' });
  }
  if (serialized === undefined) serialized = 'undefined';
  await client.send('Runtime.evaluate', {
    expression: `globalThis.__agyFileCtxReceive?.(${idJson},${serialized})`,
    contextId
  });
}

/**
 * Handle an RPC request sent from the injected page script via Runtime.addBinding.
 */
export async function handleBridgeRequest(request, deps = {}) {
  const openFn = deps.openLocalFile || openLocalFile;
  const openWithFn = deps.openFileWithApp || openFileWithApp;
  const discoverFn = deps.discoverOpenWithApps || discoverOpenWithApps;
  const resolveFn = deps.resolveLocalFilePath || resolveLocalFilePath;
  const anchorFn = deps.parseFileUriAnchor || parseFileUriAnchor;
  const getSettingsFn = deps.getSettings;
  const platform = deps.platform || process.platform;
  const systemLocale = deps.systemLocale || resolveSystemLocale();

  if (!request || typeof request !== 'object') {
    throw new Error('Invalid bridge request');
  }

  switch (request.method) {
    case 'file.open':
      return openFn(request.uri, { action: 'open' });
    case 'file.reveal':
      return openFn(request.uri, { action: 'reveal' });
    case 'file.openWithList': {
      const apps = discoverFn().map(({ id, label, kind, icon }) => ({ id, label, kind, icon }));
      return getSettingsFn
        ? { apps, platform, settings: normalizeMenuSettings(getSettingsFn()), systemLocale }
        : { apps, platform };
    }
    case 'settings.get':
      return {
        settings: normalizeMenuSettings(getSettingsFn ? getSettingsFn() : undefined),
        systemLocale,
        platform
      };
    case 'file.openWith':
      return openWithFn(request.uri, request.appId, {
        line: request.line,
        column: request.column
      });
    case 'file.resolvePath': {
      const filePath = resolveFn(request.uri);
      const anchor = anchorFn(request.uri);
      return {
        ok: true,
        path: filePath,
        name: basename(filePath) || filePath,
        line: anchor.line,
        column: anchor.column
      };
    }
    default:
      throw new Error(`Unsupported method: ${String(request.method || '')}`);
  }
}

export function buildInjectedSource(clientScript, { origin, version = PKG_VERSION, settings = null, systemLocale = '' } = {}) {
  const bootstrapLine = (settings || systemLocale)
    ? `globalThis.__agyFileCtxBootstrap = ${JSON.stringify({
        settings: settings ? normalizeMenuSettings(settings) : null,
        systemLocale: String(systemLocale || '')
      })};`
    : '';
  return `(() => {
    if (location.origin !== ${JSON.stringify(origin)}) return;
    const VERSION = ${JSON.stringify(version)};
    if (globalThis.__agyFileCtxMenu?.version === VERSION) return;
    try { globalThis.__agyFileCtxMenu?.dispose?.(); } catch {}
    ${bootstrapLine}
    ${clientScript}
  })();`;
}

/**
 * Attach to Antigravity 2.0 renderer pages over CDP and serve inline file context menu actions.
 */
export function startFileContextMenuHost({
  portFile,
  pollIntervalMs = 2000,
  version = PKG_VERSION,
  getSettings = () => loadSettings(),
  systemLocale = resolveSystemLocale(),
  onStatus,
  fetchFn = fetch
} = {}) {
  const activePortFile = portFile || devToolsPortFile();
  const clientScript = readFileSync(CLIENT_SCRIPT_PATH, 'utf8');
  const clients = new Map();
  let openWithCache = null;
  let stopped = false;
  let polling = false;
  let lastStatus = '';

  const status = msg => {
    lastStatus = String(msg || '');
    try { onStatus?.(lastStatus); } catch {}
  };

  const cachedDiscover = () => {
    if (!openWithCache) {
      openWithCache = discoverOpenWithApps();
    }
    return openWithCache;
  };

  const readCurrentSettings = () => normalizeMenuSettings(getSettings());

  const pushConfigToClient = async (client, nextSettings) => {
    const payload = JSON.stringify({
      settings: normalizeMenuSettings(nextSettings || readCurrentSettings()),
      systemLocale
    });
    await client.send('Runtime.evaluate', {
      expression: `globalThis.__agyFileCtxUpdateConfig?.(${payload})`
    });
  };

  const pushSettings = nextSettings => {
    const normalized = normalizeMenuSettings(nextSettings || readCurrentSettings());
    for (const client of clients.values()) {
      void pushConfigToClient(client, normalized).catch(() => {});
    }
    return normalized;
  };

  const attach = async target => {
    const client = await connectCdp(target.webSocketDebuggerUrl);
    client.origin = new URL(target.url).origin;
    client.endpoint = target.webSocketDebuggerUrl;
    clients.set(target.id, client);

    client.onEvent(async event => {
      if (event.method !== 'Runtime.bindingCalled' || event.params?.name !== BINDING_NAME) return;
      let request;
      try { request = JSON.parse(event.params.payload); } catch { return; }
      let reply;
      try {
        reply = await handleBridgeRequest(request, {
          discoverOpenWithApps: cachedDiscover,
          getSettings: readCurrentSettings,
          systemLocale
        });
      } catch (err) {
        reply = { error: err?.message || 'Action failed' };
      }
      try {
        await sendHostReply(client, event.params.executionContextId, request.id, reply);
      } catch {}
    });

    await client.send('Runtime.addBinding', { name: BINDING_NAME });
    await client.send('Page.enable');
    const source = buildInjectedSource(clientScript, {
      origin: client.origin,
      version,
      settings: readCurrentSettings(),
      systemLocale
    });
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
    const res = await client.send('Runtime.evaluate', { expression: source });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Failed to inject context menu client');
    }
    status(`Attached to ${target.title || client.origin}`);
  };

  const poll = async () => {
    if (stopped || polling) return;
    polling = true;
    try {
      const rawPort = readFileSync(activePortFile, 'utf8').split('\n')[0].trim();
      const port = Number(rawPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('DevToolsActivePort is invalid');
      }
      const res = await fetchFn(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(4000)
      });
      if (!res.ok) throw new Error(`CDP target list returned HTTP ${res.status}`);
      const targets = await res.json();
      if (!Array.isArray(targets)) throw new Error('Unexpected CDP target list format');

      const hubs = targets.filter(
        t => isHubTarget(t) || (isLoopbackHttpsPage(t) && clients.get(t.id)?.origin === new URL(t.url).origin)
      );

      for (const target of hubs) {
        let client = clients.get(target.id);
        try {
          if (client && (client.origin !== new URL(target.url).origin || client.endpoint !== target.webSocketDebuggerUrl)) {
            client.socket.close();
            clients.delete(target.id);
            client = null;
          }
          if (!client) {
            await attach(target);
          } else {
            const check = await client.send('Runtime.evaluate', {
              expression: `location.origin === ${JSON.stringify(client.origin)} && document.readyState !== 'loading' ? (globalThis.__agyFileCtxMenu?.version !== ${JSON.stringify(version)}) : false`,
              returnByValue: true
            });
            if (check?.result?.value === true) {
              const source = buildInjectedSource(clientScript, {
                origin: client.origin,
                version,
                settings: readCurrentSettings(),
                systemLocale
              });
              await client.send('Runtime.evaluate', { expression: source });
              status(`Restored on ${target.title || client.origin}`);
            }
          }
        } catch (err) {
          try { clients.get(target.id)?.socket.close(); } catch {}
          clients.delete(target.id);
          status(err?.message || 'Target connection error');
        }
      }

      const activeIds = new Set(hubs.map(t => t.id));
      for (const [id, client] of clients) {
        if (!activeIds.has(id)) {
          try { client.socket.close(); } catch {}
          clients.delete(id);
        }
      }
    } catch (err) {
      status(err?.code === 'ENOENT'
        ? `Waiting for Antigravity remote debugging port (${activePortFile})`
        : (err?.message || 'Waiting for Antigravity'));
    } finally {
      polling = false;
    }
  };

  void poll();
  const timer = setInterval(() => { void poll(); }, pollIntervalMs);
  timer.unref?.();

  const stop = () => {
    stopped = true;
    clearInterval(timer);
    for (const client of clients.values()) {
      try {
        void client.send('Runtime.evaluate', { expression: 'try { globalThis.__agyFileCtxMenu?.dispose?.(); } catch {}' }).catch(() => {});
      } catch {}
      try { client.socket.close(); } catch {}
    }
    clients.clear();
  };

  stop.stop = stop;
  stop.pushSettings = pushSettings;
  stop.getStatus = () => ({
    attachedCount: clients.size,
    status: lastStatus,
    portFile: activePortFile
  });

  return stop;
}
