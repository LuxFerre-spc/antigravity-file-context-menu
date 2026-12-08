# Antigravity File Context Menu

[简体中文](./README.md)

A standalone, zero-dependency **inline file-link right-click context menu** plugin for **Antigravity 2.0**, extracted from [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools).

Right-click any inline `file://` link inside an Antigravity conversation to open a floating context menu with:

- **Open with Default App**: Launches the file using its registered OS handler (blocks runnable executables/scripts on Windows such as `.exe`, `.bat`, `.ps1`, `.js`, etc. for safety).
- **Reveal in File Explorer / Finder / File Manager**: Highlights the target file cleanly (handles spaces and CJK/Unicode paths on Windows).
- **Open With ›**: Automatically discovers installed editors and terminals (VS Code, Cursor, Antigravity, Windsurf, Trae, Zed, Sublime Text, Notepad++, Visual Studio, JetBrains IDEs, Windows Terminal, Git Bash, WSL, etc.), supports `#L<line>` / `:<line>` jump anchors, and strips `ELECTRON_RUN_AS_NODE` so Electron editors launch properly.
- **Copy File Path / Copy Filename**: Copies the normalized local path or file name to the clipboard.
- **Customizable Menu Order & Sidecar Settings**: Includes a built-in **File Context Menu** Sidecar settings page (accessible from **Plugins → File Context Menu** in the sidebar or **`+` → File Context Menu** in the aux pane) to reorder items via drag-and-drop or arrow buttons, toggle visibility and separators, choose language (`Auto` / `简体中文` / `English`), and live-sync updates without restarting.

## Why Standalone?

1. **Focused scope**: Removes localization, multi-account management, proxy launchers, telemetry dashboards, and external subagents — leaving only the lightweight sidecar, CDP file-link bridge, and a focused menu order settings view.
2. **Zero external dependencies & resilient UI**: The injected menu (`lib/context-menu-client.js`) uses vanilla DOM + Shadow DOM with automatic light/dark theme and `zh`/`en` locale detection (including `navigator.languages` and OS runtime locale fallback while keeping app names such as `Antigravity` untranslated), avoiding Antigravity's minified internal React bindings so it resists client bundle updates.

## Requirements

- **Node.js >= 22.13** (uses native `WebSocket` and `fetch`; no `npm install` needed)
- **Antigravity 2.0** launched with `--remote-debugging-port=0`

## Installation & Uninstall

### Windows (PowerShell)

```powershell
git clone https://github.com/LuxFerre-spc/antigravity-file-context-menu.git
cd antigravity-file-context-menu
.\install.ps1
```

Uninstall:

```powershell
.\uninstall.ps1
```

### macOS / Linux

```bash
git clone https://github.com/LuxFerre-spc/antigravity-file-context-menu.git
cd antigravity-file-context-menu
bash ./install.sh
```

Uninstall:

```bash
bash ./uninstall.sh
```

## Enabling the Local Debugging Port

The sidecar attaches via Antigravity's `DevToolsActivePort`, so Antigravity must be started with `--remote-debugging-port=0`:

- **Windows**: Right-click your Antigravity shortcut → **Properties** → append `--remote-debugging-port=0` to the **Target** field, then restart Antigravity from that shortcut.
- **macOS**: Launch via `open -a "Antigravity" --args --remote-debugging-port=0`.
- **Linux**: Add `--remote-debugging-port=0` to the `Exec=` line in your `.desktop` entry.

## Running Tests

```bash
npm test
```

## Credits & License

Extracted from [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) under the [MIT License](./LICENSE).
