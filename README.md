# Antigravity File Context Menu

[English](./README_EN.md)

从 [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) 中单独剥离出的**纯文件右键菜单**插件（零第三方依赖），专用于 **Antigravity 2.0** 桌面客户端。

当你在对话正文中右键点击任意内嵌的 `file://` 本地文件或目录链接时，可直接弹出菜单：

- **用默认程序打开**：调用系统默认关联软件打开文件（Windows 下自动拦截 `.exe` / `.bat` / `.ps1` / `.js` 等高危可执行/脚本文件）。
- **在文件资源管理器 / Finder 中显示**：使用系统原生定位高亮选中目标文件（已修复 Windows 下中文与空格路径问题）。
- **打开方式 ›**：自动扫描本机已安装的编辑器与终端（VS Code、Cursor、Antigravity、Windsurf、Trae、Zed、Sublime Text、Notepad++、Visual Studio、JetBrains 系列、Windows Terminal、Git Bash、WSL 等），代码文件支持 `#L行号` / `:行号` 跳转，并自动清理 `ELECTRON_RUN_AS_NODE` 防止 Electron 编辑器拉起失败。
- **复制文件路径 / 复制文件名**：一键复制规范化后的本地绝对路径或文件名。
- **菜单顺序与界面定制**：提供插件自带的 **File Context Menu** Sidecar 设置页面（可在左侧栏 **Plugins → File Context Menu** 或右侧 **`+` → File Context Menu** 打开），支持拖拽或 `↑`/`↓` 调整菜单项顺序、控制显示与隐藏、配置分割线、切换语言（自动/简体中文/English）并实时预览与即时同步。

## 与原版相比的精简与改进

1. **零多余模块**：不包含汉化、多账号、独立代理、用量统计、外部子智能体等重型功能，只保留 Sidecar + CDP 右键菜单桥接与轻量菜单排序设置页。
2. **零依赖 & 抗客户端更新**：前端菜单（`lib/context-menu-client.js`）采用原生 DOM + Shadow DOM 渲染，**不依赖 Antigravity 内部混淆后的 React 组件符号**，跟随系统自动适配深色/浅色主题与中英文语言（修复 Electron `<html lang="en">` 下未识别系统中文环境的问题，完整汉化终端名称与错误提示并保留 `Antigravity` 等软件原名），客户端版本升级时更稳定。

## 环境要求

- **Node.js >= 22.13**（原生内置 `WebSocket` 与 `fetch`，无需 `npm install`）
- **Antigravity 2.0**（需带 `--remote-debugging-port=0` 启动以开放本地 CDP 调试端口）

## 安装与卸载

### Windows (PowerShell)

```powershell
git clone https://github.com/LuxFerre-spc/antigravity-file-context-menu.git
cd antigravity-file-context-menu
.\install.ps1
```

卸载：

```powershell
.\uninstall.ps1
```

### macOS / Linux

```bash
git clone https://github.com/LuxFerre-spc/antigravity-file-context-menu.git
cd antigravity-file-context-menu
bash ./install.sh
```

卸载：

```bash
bash ./uninstall.sh
```

## 开启 Antigravity 本地调试端口（一次性配置）

本插件通过 Antigravity 的本地 `DevToolsActivePort` 挂载到对话视图，因此需要确保启动参数包含 `--remote-debugging-port=0`：

- **Windows**：右键 Antigravity 桌面或开始菜单快捷方式 → **属性** → 在「目标(T)」末尾空格后追加 `--remote-debugging-port=0`（例如 `"...\Antigravity.exe" --remote-debugging-port=0`），保存后从该快捷方式重启 Antigravity。
- **macOS**：从终端启动一次 `open -a "Antigravity" --args --remote-debugging-port=0`（或通过启动脚本固定参数）。
- **Linux**：在 `.desktop` 文件的 `Exec=` 行中加上 `--remote-debugging-port=0`。

> 提示：插件安装在 `~/.gemini/config/plugins/antigravity-file-context-menu/`，可在 Antigravity 的 **Customizations → Plugins** 中随时启用或禁用。

## 运行测试

```bash
npm test
```

## 开源致谢与协议

本项目核心思路与文件动作实现剥离自 [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)，遵循 [MIT License](./LICENSE) 开源。
