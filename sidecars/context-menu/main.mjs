import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startFileContextMenuHost } from '../../lib/cdp-host.mjs';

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
  const stop = startFileContextMenuHost({
    onStatus(msg) {
      if (!msg || msg === lastStatus) return;
      lastStatus = msg;
      process.stderr.write(`[file-context-menu] ${msg}\n`);
    }
  });

  const shutdown = () => {
    stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
