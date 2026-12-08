(() => {
  const VERSION = '1.0.0';
  const BINDING = '__agyFileCtxHost';
  const HOST_ATTR = 'data-agy-file-context-menu-host';
  const TOAST_ATTR = 'data-agy-file-context-menu-toast';

  const pending = new Map();
  let seq = 0;
  let activeCleanup = null;
  let appsCache = null;
  let toastTimer = null;

  globalThis.__agyFileCtxReceive = (id, reply) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (reply && typeof reply === 'object' && reply.error) {
      entry.reject(new Error(reply.error));
    } else {
      entry.resolve(reply);
    }
  };

  function callHost(method, payload = {}) {
    const binding = globalThis[BINDING];
    if (typeof binding !== 'function') {
      return Promise.reject(new Error('Host bridge is not connected'));
    }
    const id = `ctx_${++seq}_${Date.now()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Request timed out'));
      }, 10000);
      pending.set(id, { resolve, reject, timer });
      try {
        binding(JSON.stringify({ id, method, ...payload }));
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function isZhLocale() {
    const lang = String(document.documentElement?.lang || navigator.language || '').toLowerCase();
    return lang.startsWith('zh');
  }

  function getStrings(platform) {
    const zh = isZhLocale();
    const explorerEn = platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'File Explorer' : 'File Manager';
    const explorerZh = platform === 'darwin' ? '访达' : platform === 'win32' ? '文件资源管理器' : '文件管理器';
    return zh
      ? {
          openDefault: '用默认程序打开',
          reveal: `在${explorerZh}中显示`,
          openWith: '打开方式',
          copyPath: '复制文件路径',
          copyName: '复制文件名',
          loading: '正在检测本地应用…',
          noApps: '未检测到可用应用',
          copiedPath: '已复制文件路径',
          copiedName: '已复制文件名',
          defaultApp: '系统默认程序',
          explorerApp: explorerZh
        }
      : {
          openDefault: 'Open with Default App',
          reveal: `Reveal in ${explorerEn}`,
          openWith: 'Open With',
          copyPath: 'Copy File Path',
          copyName: 'Copy Filename',
          loading: 'Detecting local apps…',
          noApps: 'No compatible apps found',
          copiedPath: 'Copied file path',
          copiedName: 'Copied filename',
          defaultApp: 'Default App',
          explorerApp: explorerEn
        };
  }

  function isDarkTheme() {
    try {
      const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (m) {
        const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
        return lum < 0.5;
      }
    } catch {}
    return !document.documentElement.classList.contains('light');
  }

  function showToast(message, isError = false) {
    document.querySelector(`[${TOAST_ATTR}]`)?.remove();
    clearTimeout(toastTimer);
    const dark = isDarkTheme();
    const toast = document.createElement('div');
    toast.setAttribute(TOAST_ATTR, '1');
    toast.textContent = String(message || '');
    Object.assign(toast.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '2147483647',
      maxWidth: '360px',
      padding: '8px 14px',
      borderRadius: '8px',
      fontSize: '12.5px',
      lineHeight: '1.4',
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
      pointerEvents: 'none',
      color: isError ? '#fecaca' : (dark ? '#f1f5f9' : '#0f172a'),
      background: isError ? (dark ? '#450a0a' : '#fef2f2') : (dark ? '#1e293b' : '#ffffff'),
      border: `1px solid ${isError ? '#ef4444' : (dark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.12)')}`
    });
    if (isError && !dark) toast.style.color = '#991b1b';
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => { toast.remove(); }, isError ? 3600 : 1800);
  }

  function fallbackCopyText(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }

  async function writeClipboard(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {}
    }
    if (!fallbackCopyText(text)) {
      throw new Error('Clipboard write failed');
    }
  }

  function createSvgIcon(pathD, viewBox = '0 0 24 24', fill = 'none', stroke = 'currentColor') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.style.flexShrink = '0';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', fill);
    if (stroke !== 'none') {
      path.setAttribute('stroke', stroke);
      path.setAttribute('stroke-width', '1.8');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
    }
    svg.appendChild(path);
    return svg;
  }

  function closeMenu() {
    activeCleanup?.();
    activeCleanup = null;
  }

  function findInlineFileTarget(target) {
    if (!target || typeof target.closest !== 'function') return null;
    if (target.closest(`[${HOST_ATTR}]`)) return null;
    const scoped = target.closest(
      '[data-testid="agent-response"] [data-uri^="file://"], ' +
      '[data-testid="agent-response"] a[href^="file://"], ' +
      '[data-testid="user-input-step"] [data-uri^="file://"], ' +
      '[data-testid="user-input-step"] a[href^="file://"]'
    );
    if (scoped) return scoped;
    const generic = target.closest('[data-uri^="file://"], a[href^="file://"]');
    if (!generic) return null;
    if (generic.closest('nav, aside, [data-testid="sidebar"]')) return null;
    return generic;
  }

  function openMenu({ x, y, uri }) {
    closeMenu();
    const dark = isDarkTheme();
    const platformHint = /Mac/i.test(navigator.platform) ? 'darwin' : (/Win/i.test(navigator.platform) ? 'win32' : 'linux');
    let t = getStrings(platformHint);

    const host = document.createElement('div');
    host.setAttribute(HOST_ATTR, '1');
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed;
        inset: 0;
        z-index: 2147483646;
        pointer-events: none;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .menu, .submenu {
        position: fixed;
        pointer-events: auto;
        min-width: 212px;
        max-width: 270px;
        padding: 5px;
        border-radius: 10px;
        background: ${dark ? '#181b20' : '#ffffff'};
        color: ${dark ? '#e2e8f0' : '#0f172a'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)'};
        box-shadow: 0 12px 32px rgba(0,0,0,${dark ? '0.48' : '0.16'});
        backdrop-filter: blur(12px);
        font-size: 13px;
        user-select: none;
      }
      .submenu {
        min-width: 190px;
        max-height: 300px;
        overflow-y: auto;
        display: none;
      }
      .submenu.open { display: block; }
      .item {
        display: flex;
        align-items: center;
        gap: 9px;
        width: 100%;
        box-sizing: border-box;
        padding: 7px 10px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .item:hover, .item:focus-visible, .item.active {
        outline: none;
        background: ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)'};
      }
      .label {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .chevron {
        opacity: 0.65;
        font-size: 12px;
      }
      .sep {
        height: 1px;
        margin: 4px 6px;
        background: ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.09)'};
      }
      .empty {
        padding: 8px 10px;
        font-size: 12px;
        opacity: 0.65;
      }
    `;
    shadow.appendChild(style);

    const menuEl = document.createElement('div');
    menuEl.className = 'menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.setAttribute('data-testid', 'agy-file-context-menu');

    const subEl = document.createElement('div');
    subEl.className = 'submenu';
    subEl.setAttribute('role', 'menu');
    subEl.setAttribute('data-testid', 'agy-file-open-with-submenu');

    const addItem = (container, { label, icon, chevron = false, testId = '', onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item';
      btn.setAttribute('role', 'menuitem');
      if (testId) btn.setAttribute('data-testid', testId);
      if (icon) btn.appendChild(icon);
      const span = document.createElement('span');
      span.className = 'label';
      span.textContent = label;
      btn.appendChild(span);
      if (chevron) {
        const ch = document.createElement('span');
        ch.className = 'chevron';
        ch.textContent = '›';
        btn.appendChild(ch);
      }
      if (onClick) btn.addEventListener('click', onClick);
      container.appendChild(btn);
      return btn;
    };

    const addSep = container => {
      const sep = document.createElement('div');
      sep.className = 'sep';
      container.appendChild(sep);
    };

    const runAction = fn => async () => {
      closeMenu();
      try {
        await fn();
      } catch (err) {
        showToast(err?.message || 'Action failed', true);
      }
    };

    addItem(menuEl, {
      label: t.openDefault,
      icon: createSvgIcon('M14 3h7v7m-11 4L21 3m-4 10v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h6'),
      testId: 'agy-file-open-default',
      onClick: runAction(() => callHost('file.open', { uri }))
    });

    const revealBtn = addItem(menuEl, {
      label: t.reveal,
      icon: createSvgIcon('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z'),
      testId: 'agy-file-reveal',
      onClick: runAction(() => callHost('file.reveal', { uri }))
    });

    const openWithBtn = addItem(menuEl, {
      label: t.openWith,
      icon: createSvgIcon('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
      chevron: true,
      testId: 'agy-file-open-with'
    });

    addSep(menuEl);

    addItem(menuEl, {
      label: t.copyPath,
      icon: createSvgIcon('M9 9h10v10H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'),
      testId: 'agy-file-copy-path',
      onClick: runAction(async () => {
        const res = await callHost('file.resolvePath', { uri });
        await writeClipboard(res.path);
        showToast(t.copiedPath);
      })
    });

    addItem(menuEl, {
      label: t.copyName,
      icon: createSvgIcon('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6'),
      testId: 'agy-file-copy-name',
      onClick: runAction(async () => {
        const res = await callHost('file.resolvePath', { uri });
        await writeClipboard(res.name);
        showToast(t.copiedName);
      })
    });

    shadow.appendChild(menuEl);
    shadow.appendChild(subEl);
    document.body.appendChild(host);

    const menuRect = menuEl.getBoundingClientRect();
    const clampedX = Math.max(8, Math.min(x, window.innerWidth - menuRect.width - 8));
    const clampedY = Math.max(8, Math.min(y, window.innerHeight - menuRect.height - 8));
    menuEl.style.left = `${clampedX}px`;
    menuEl.style.top = `${clampedY}px`;

    let subTimer = null;
    let subHover = false;

    const renderSubmenu = apps => {
      subEl.replaceChildren();
      if (!apps) {
        const loading = document.createElement('div');
        loading.className = 'empty';
        loading.textContent = t.loading;
        subEl.appendChild(loading);
        return;
      }
      if (!apps.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = t.noApps;
        subEl.appendChild(empty);
        return;
      }
      const editors = apps.filter(a => a.kind === 'editor');
      const system = apps.filter(a => a.kind === 'system');
      const terms = apps.filter(a => a.kind === 'terminal');

      const renderApp = app => {
        const label = app.id === 'default' ? t.defaultApp : (app.id === 'explorer' ? t.explorerApp : app.label);
        addItem(subEl, {
          label,
          icon: createSvgIcon(
            app.kind === 'terminal'
              ? 'M4 17l6-5-6-5M12 19h8'
              : app.id === 'explorer'
                ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z'
                : 'M16 18l6-6-6-6M8 6l-6 6 6 6'
          ),
          testId: `agy-file-open-with-${app.id}`,
          onClick: runAction(() => callHost('file.openWith', { uri, appId: app.id }))
        });
      };

      editors.forEach(renderApp);
      if (editors.length && (system.length || terms.length)) addSep(subEl);
      system.forEach(renderApp);
      if (system.length && terms.length) addSep(subEl);
      terms.forEach(renderApp);
    };

    const positionSubmenu = () => {
      subEl.classList.add('open');
      const rowRect = openWithBtn.getBoundingClientRect();
      const subRect = subEl.getBoundingClientRect();
      const fitsRight = rowRect.right + 4 + subRect.width <= window.innerWidth - 8;
      const sx = fitsRight ? rowRect.right + 4 : Math.max(8, rowRect.left - subRect.width - 4);
      const sy = Math.max(8, Math.min(rowRect.top - 4, window.innerHeight - subRect.height - 8));
      subEl.style.left = `${sx}px`;
      subEl.style.top = `${sy}px`;
    };

    renderSubmenu(appsCache);

    let alive = true;
    void callHost('file.openWithList').then(res => {
      if (!alive) return;
      if (res?.platform) {
        t = getStrings(res.platform);
        const revealLabel = revealBtn.querySelector('.label');
        if (revealLabel) revealLabel.textContent = t.reveal;
      }
      appsCache = Array.isArray(res?.apps) ? res.apps : [];
      renderSubmenu(appsCache);
      if (subEl.classList.contains('open')) positionSubmenu();
    }).catch(() => {
      if (alive && !appsCache) renderSubmenu([]);
    });

    const showSub = () => {
      clearTimeout(subTimer);
      positionSubmenu();
    };
    const scheduleHideSub = () => {
      clearTimeout(subTimer);
      subTimer = setTimeout(() => {
        if (!subHover) subEl.classList.remove('open');
      }, 140);
    };

    openWithBtn.addEventListener('mouseenter', showSub);
    openWithBtn.addEventListener('mouseleave', scheduleHideSub);
    openWithBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (subEl.classList.contains('open')) subEl.classList.remove('open');
      else showSub();
    });
    subEl.addEventListener('mouseenter', () => {
      subHover = true;
      clearTimeout(subTimer);
    });
    subEl.addEventListener('mouseleave', () => {
      subHover = false;
      scheduleHideSub();
    });

    const ac = new AbortController();
    const cleanup = () => {
      alive = false;
      clearTimeout(subTimer);
      ac.abort();
      host.remove();
      if (activeCleanup === cleanup) activeCleanup = null;
    };
    activeCleanup = cleanup;

    document.addEventListener('pointerdown', e => {
      const path = e.composedPath?.() || [];
      if (path.includes(menuEl) || path.includes(subEl)) return;
      cleanup();
    }, { capture: true, signal: ac.signal });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup();
        return;
      }
      const items = [...menuEl.querySelectorAll('.item')];
      if (!items.length) return;
      const idx = items.indexOf(shadow.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === 'ArrowRight' && shadow.activeElement === openWithBtn) {
        e.preventDefault();
        showSub();
        subEl.querySelector('.item')?.focus();
      } else if (e.key === 'ArrowLeft' && subEl.contains(shadow.activeElement)) {
        e.preventDefault();
        subEl.classList.remove('open');
        openWithBtn.focus();
      }
    }, { capture: true, signal: ac.signal });

    document.addEventListener('scroll', e => {
      const path = e.composedPath?.() || [];
      if (path.includes(subEl)) return;
      cleanup();
    }, { capture: true, signal: ac.signal });

    window.addEventListener('blur', cleanup, { signal: ac.signal });
    window.addEventListener('resize', cleanup, { signal: ac.signal });
  }

  const listenerAc = new AbortController();
  document.addEventListener('contextmenu', event => {
    const targetEl = findInlineFileTarget(event.target);
    if (!targetEl) return;
    const uri = targetEl.getAttribute('data-uri') || targetEl.getAttribute('href') || '';
    if (!uri.startsWith('file://')) return;
    event.preventDefault();
    event.stopPropagation();
    openMenu({ x: event.clientX, y: event.clientY, uri });
  }, { capture: true, signal: listenerAc.signal });

  globalThis.__agyFileCtxMenu = {
    version: VERSION,
    dispose() {
      closeMenu();
      clearTimeout(toastTimer);
      document.querySelector(`[${TOAST_ATTR}]`)?.remove();
      listenerAc.abort();
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Disposed'));
      }
      pending.clear();
      delete globalThis.__agyFileCtxReceive;
      delete globalThis.__agyFileCtxMenu;
    }
  };
})();
