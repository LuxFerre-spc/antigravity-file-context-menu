(() => {
  const VERSION = '1.1.0';
  const BINDING = '__agyFileCtxHost';
  const HOST_ATTR = 'data-agy-file-context-menu-host';
  const TOAST_ATTR = 'data-agy-file-context-menu-toast';

  const DEFAULT_MENU_ITEMS = [
    { id: 'openDefault', enabled: true, dividerAfter: false },
    { id: 'reveal', enabled: true, dividerAfter: false },
    { id: 'openWith', enabled: true, dividerAfter: true },
    { id: 'copyPath', enabled: true, dividerAfter: false },
    { id: 'copyName', enabled: true, dividerAfter: false }
  ];

  const pending = new Map();
  let seq = 0;
  let activeCleanup = null;
  let appsCache = null;
  let toastTimer = null;

  const bootstrap = globalThis.__agyFileCtxBootstrap;
  try { delete globalThis.__agyFileCtxBootstrap; } catch {}

  let currentSettings = normalizeClientSettings(bootstrap?.settings);
  let systemLocale = String(bootstrap?.systemLocale || '');

  function normalizeClientSettings(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.menuItems)) {
      return { locale: 'auto', menuItems: DEFAULT_MENU_ITEMS.map(item => ({ ...item })) };
    }
    const validIds = new Set(DEFAULT_MENU_ITEMS.map(i => i.id));
    const seen = new Set();
    const items = [];
    for (const entry of raw.menuItems) {
      const id = String(entry?.id || '').trim();
      if (!validIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      items.push({
        id,
        enabled: entry.enabled !== false,
        dividerAfter: Boolean(entry.dividerAfter)
      });
    }
    for (const def of DEFAULT_MENU_ITEMS) {
      if (!seen.has(def.id)) items.push({ ...def });
    }
    if (!items.some(i => i.enabled)) items[0].enabled = true;
    const loc = raw.locale === 'zh-CN' || raw.locale === 'en' ? raw.locale : 'auto';
    return { locale: loc, menuItems: items };
  }

  function applyConfigUpdate(next) {
    if (!next || typeof next !== 'object') return;
    if (next.settings) currentSettings = normalizeClientSettings(next.settings);
    if (typeof next.systemLocale === 'string' && next.systemLocale) {
      systemLocale = next.systemLocale;
    }
  }

  globalThis.__agyFileCtxUpdateConfig = applyConfigUpdate;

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
    if (currentSettings.locale === 'zh-CN') return true;
    if (currentSettings.locale === 'en') return false;
    const candidates = [
      document.documentElement?.lang,
      navigator.language,
      ...(Array.isArray(navigator.languages) ? navigator.languages : []),
      systemLocale
    ];
    return candidates.some(v => String(v || '').trim().toLowerCase().startsWith('zh'));
  }

  function getStrings(platform) {
    const zh = isZhLocale();
    const explorerEn = platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'File Explorer' : 'File Manager';
    const explorerZh = platform === 'darwin' ? '访达' : platform === 'win32' ? '文件资源管理器' : '文件管理器';
    return zh
      ? {
          zh: true,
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
          explorerApp: explorerZh,
          terminalApp: '终端',
          actionFailed: '操作失败'
        }
      : {
          zh: false,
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
          explorerApp: explorerEn,
          terminalApp: 'Terminal',
          actionFailed: 'Action failed'
        };
  }

  function localizeError(err, t) {
    const msg = String(err?.message || '').trim();
    if (!msg) return t.actionFailed;
    if (!t.zh) return msg;

    const exact = {
      'Host bridge is not connected': '未连接到本地插件服务',
      'Request timed out': '请求超时，请重试',
      'Clipboard write failed': '写入剪贴板失败',
      'Action failed': '操作失败',
      'Invalid file path': '文件路径无效',
      'Invalid file URI format': '文件链接格式无效',
      'Only local file:// links are supported': '仅支持本地 file:// 文件链接',
      'Only local or LAN file paths are supported': '仅支持本地或局域网文件路径',
      'Failed to resolve LAN host path': '解析局域网主机路径失败',
      'LAN host resolution timed out': '解析局域网主机路径超时',
      'File or folder does not exist': '目标文件或文件夹不存在',
      'Unsupported file action': '不支持的文件操作',
      'Selected application was not found on this machine': '未在本机找到所选应用程序',
      'Invalid bridge request': '无效的插件请求'
    };
    if (exact[msg]) return exact[msg];
    if (/Executable or script files are blocked for safety/i.test(msg)) {
      return '出于安全考虑，已拦截直接运行可执行文件或脚本；请改用“在文件资源管理器中显示”或“复制文件路径”。';
    }
    if (/Windows batch metacharacters/i.test(msg)) {
      return '文件路径包含批处理特殊字符，已拒绝通过 .cmd 启动。';
    }
    if (/Unsupported method:/i.test(msg)) {
      return '不支持的操作请求';
    }
    return msg;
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
        showToast(localizeError(err, t), true);
      }
    };

    const buttonsById = new Map();
    const specs = {
      openDefault: () => ({
        label: t.openDefault,
        icon: createSvgIcon('M14 3h7v7m-11 4L21 3m-4 10v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h6'),
        testId: 'agy-file-open-default',
        onClick: runAction(() => callHost('file.open', { uri }))
      }),
      reveal: () => ({
        label: t.reveal,
        icon: createSvgIcon('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z'),
        testId: 'agy-file-reveal',
        onClick: runAction(() => callHost('file.reveal', { uri }))
      }),
      openWith: () => ({
        label: t.openWith,
        icon: createSvgIcon('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
        chevron: true,
        testId: 'agy-file-open-with'
      }),
      copyPath: () => ({
        label: t.copyPath,
        icon: createSvgIcon('M9 9h10v10H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'),
        testId: 'agy-file-copy-path',
        onClick: runAction(async () => {
          const res = await callHost('file.resolvePath', { uri });
          await writeClipboard(res.path);
          showToast(t.copiedPath);
        })
      }),
      copyName: () => ({
        label: t.copyName,
        icon: createSvgIcon('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6'),
        testId: 'agy-file-copy-name',
        onClick: runAction(async () => {
          const res = await callHost('file.resolvePath', { uri });
          await writeClipboard(res.name);
          showToast(t.copiedName);
        })
      })
    };

    const enabledEntries = currentSettings.menuItems.filter(item => item.enabled !== false && specs[item.id]);
    const renderList = enabledEntries.length ? enabledEntries : DEFAULT_MENU_ITEMS;
    renderList.forEach((entry, idx) => {
      const btn = addItem(menuEl, specs[entry.id]());
      buttonsById.set(entry.id, btn);
      if (entry.dividerAfter && idx < renderList.length - 1) {
        addSep(menuEl);
      }
    });

    const openWithBtn = buttonsById.get('openWith') || null;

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

    const resolveAppLabel = app => {
      if (app.id === 'default') return t.defaultApp;
      if (app.id === 'explorer') return t.explorerApp;
      if (app.id === 'terminal' || app.id === 'gnome-terminal') return t.terminalApp;
      return app.label;
    };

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
        addItem(subEl, {
          label: resolveAppLabel(app),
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
      if (!openWithBtn) return;
      subEl.classList.add('open');
      const rowRect = openWithBtn.getBoundingClientRect();
      const subRect = subEl.getBoundingClientRect();
      const fitsRight = rowRect.right + 4 + subRect.width <= window.innerWidth - 8;
      const sx = fitsRight ? rowRect.right + 4 : Math.max(8, rowRect.left - subRect.width - 4);
      const sy = Math.max(8, Math.min(rowRect.top - 4, window.innerHeight - subRect.height - 8));
      subEl.style.left = `${sx}px`;
      subEl.style.top = `${sy}px`;
    };

    if (openWithBtn) renderSubmenu(appsCache);

    let alive = true;
    void callHost('file.openWithList').then(res => {
      if (!alive) return;
      if (res?.settings || res?.systemLocale) {
        applyConfigUpdate({ settings: res.settings, systemLocale: res.systemLocale });
      }
      t = getStrings(res?.platform || platformHint);
      for (const [id, btn] of buttonsById) {
        const lbl = btn.querySelector('.label');
        if (lbl && t[id]) lbl.textContent = t[id];
      }
      appsCache = Array.isArray(res?.apps) ? res.apps : [];
      if (openWithBtn) {
        renderSubmenu(appsCache);
        if (subEl.classList.contains('open')) positionSubmenu();
      }
    }).catch(() => {
      if (alive && openWithBtn && !appsCache) renderSubmenu([]);
    });

    const showSub = () => {
      if (!openWithBtn) return;
      clearTimeout(subTimer);
      positionSubmenu();
    };
    const scheduleHideSub = () => {
      clearTimeout(subTimer);
      subTimer = setTimeout(() => {
        if (!subHover) subEl.classList.remove('open');
      }, 140);
    };

    if (openWithBtn) {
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
    }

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
      } else if (openWithBtn && e.key === 'ArrowRight' && shadow.activeElement === openWithBtn) {
        e.preventDefault();
        showSub();
        subEl.querySelector('.item')?.focus();
      } else if (openWithBtn && e.key === 'ArrowLeft' && subEl.contains(shadow.activeElement)) {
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

  void callHost('settings.get').then(res => {
    applyConfigUpdate({ settings: res?.settings, systemLocale: res?.systemLocale });
  }).catch(() => {});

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
      delete globalThis.__agyFileCtxUpdateConfig;
      delete globalThis.__agyFileCtxMenu;
    }
  };
})();
