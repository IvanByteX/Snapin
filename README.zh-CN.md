<div align="center">

<img src="icons/snapin.svg" width="72" alt="Snapin 图标">

# Snapin

**面向 GNOME Shell Wayland 的原生截图、标注、离线 OCR 与桌面贴图扩展。**

[![最新发布](https://img.shields.io/github/v/release/IvanByteX/Snapin?display_name=tag&label=Release&color=235edb)](https://github.com/IvanByteX/Snapin/releases/latest)
[![CI](https://github.com/IvanByteX/Snapin/actions/workflows/check.yml/badge.svg)](https://github.com/IvanByteX/Snapin/actions/workflows/check.yml)
[![Release Workflow](https://github.com/IvanByteX/Snapin/actions/workflows/release.yml/badge.svg)](https://github.com/IvanByteX/Snapin/actions/workflows/release.yml)
[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-46%E2%80%9350-4a86cf?logo=gnome&logoColor=white)](https://extensions.gnome.org/)
[![Wayland](https://img.shields.io/badge/Display-Wayland-orange)](https://wayland.freedesktop.org/)
[![License: GPL v3](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](LICENSE)

[English](README.md) · **简体中文** · [最新版本](https://github.com/IvanByteX/Snapin/releases/latest) · [使用手册](docs/guides/zh-CN.md) · [更新日志](CHANGELOG.md) · [2.0 路线图](docs/roadmap/v2.0/README.md)

</div>

---

**按 `F1` 框选窗口或区域，松开后按 `F3` 直接贴图置顶 —— 全程不改写原剪贴板。** 按 `Enter` 复制，按 `Ctrl+S` 另存为 PNG，按 `O` 本地离线提取文字。

Snapin 原生构建于 GNOME Shell Wayland 之上，支持混合缩放双屏（如 4K 150% + 1080p 100%）、毫秒级画面冻结、纯内存会话历史与严格的本地隐私红线。

**2.0.0 LTS** 新增可编辑矢量图层、隐私遮盖固化、边缘停靠、A/B 对比、画板文件和横向滚动截图。聚焦贴图按 `P` 开启穿透，不透明度默认降至 35% 或更低，按 `Ctrl+Shift+F3` 恢复。按 `?` 查看快捷键。离线 OCR 可选装 `tesseract`，短录屏使用 GNOME Screencast，GIF 和 MP4 需另装 `ffmpeg`。AI 视觉默认关闭，启用后仅在主动点击时向所配置模型发送选区图像。

## 界面预览

| 深色标注工具栏 | 浅色标注工具栏 |
| :---: | :---: |
| ![深色标注工具栏](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) | ![浅色标注工具栏](docs/testing/v1.1.0-alpha.2/toolbar-light.png) |
| **贴图原分辨率二次标注** | **离线 OCR 识别与校对面板** |
| ![深色贴图编辑](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) | ![离线文字提取面板](docs/testing/v1.1.0-alpha.2/ocr.png) |

## 核心特性

- **极速冻结与智能选区（`F1`）**
  - 悬停自动预览应用窗口或空白整屏，单击即选（含 4 px 防抖），拖动自由框选并无缝跨越不同 DPI 显示器。
  - 按 `R` 重复上次选区。2.0 已移除 3 秒和 5 秒倒数截图。
- **桌面贴图工作台（`F3`）**
  - 选区按 `F3` 直接贴图置顶且保留原剪贴板；桌面按 `F3` 贴出剪贴板中的 PNG / JPEG 图片。
  - 支持跨屏拖动与**多贴图边线/中心磁吸对齐**（按住 `Alt` 临时关闭磁吸）、指针中心滚轮缩放、`Ctrl+滚轮` 调透明度、`R` 旋转 90°、`H`/`V` 水平与垂直翻转、`Ctrl+S` 直接保存 PNG、**并排整理贴图**、鼠标穿透（`Ctrl+Shift+F3` 恢复）以及原分辨率**二次标注（`E`）**。
- **精细标注与多格式取色**
  - 内置箭头、矩形、椭圆、画笔、荧光笔、序号、原位文字（支持 Fcitx 5 候选窗与 `Ctrl+E` 独立 GTK4 输入回退）、实色遮挡与**实时像素化马赛克预览**。
  - 选择模式下拖动图形/马赛克/遮挡的四角手柄或箭头端点手柄实时调整大小与方向；取色器按 `Tab` 循环切换 **`HEX` / `RGB` / `HSL` / `OKLCH`**。
- **离线 OCR 与可选 AI 文字整理（`O`）**
  - 基于本机 Tesseract 5 对选区或贴图原图离线识字：默认 **自动（Auto）** 组合本机已装语言包，设置下拉只显示已装语言，原位校对后按 `Ctrl+Enter` 复制。
  - 内置离线**整理段落**、**Markdown 排版**与**撤销整理（`Ctrl+Z`）**，另支持可选 **AI 整理 / AI Markdown**（默认关闭，可接本地 Ollama 或任意 OpenAI 兼容接口，仅点击时由独立 `Soup 3.0` 子进程发送当前校对文本）。
- **独立浮动截图剪贴板面板（`Alt+F3`）**
  - 居中卡片网格展示本次会话最近 8 条截图（上限 24 MiB，纯内存、锁屏与停用即清），支持 `1–8` 瞬时复制，或 `Enter` 复制 / `F3` 贴图 / `E` 标注 / `O` 识字 / `S` 保存 / `Del` 删除。
- **Wayland 滚动长截图**
  - 选区工具栏 **更多 → 滚动长截图** 采用选区外穿透取景框与悬浮 HUD，让真实应用在下方自然滚动；支持固定页眉/页脚识别、自适应采样、手动补帧（`+`）与回退上一帧，完成后直出复制、贴图、另存为或进入标注。
- **多语言与无障碍**
  - 完整适配 9 种界面语言（简/繁中、英、日、韩、德、法、西、俄 + 跟随系统），自动跟随系统深浅色与 GNOME 高对比度模式，始终保留系统 `Print` 快捷键。

## 环境兼容

| 系统与桌面环境 | 支持状态 | 说明 |
| --- | --- | --- |
| **Ubuntu 26.04 / GNOME Shell 50 (Wayland)** | 隔离验证通过 | 2.0.0 虚拟双屏 150% + 100%，实机待测。 |
| **Ubuntu 24.04–25.10 / GNOME Shell 46–49 (Wayland)** | 已支持（兼容层） | 运行时兼容层已通过单测覆盖，欢迎 Ubuntu 24.04 实机反馈 |
| **Fedora / Arch / Debian / openSUSE（GNOME 46–50）** | 已支持 | 仅依赖标准 GNOME Shell、GTK 4、Libadwaita 与 GJS 接口 |

> [!NOTE]
> 更早期的 Ubuntu 18.04–22.04（GNOME 3.28–42）尚未采用 ESM 扩展架构，无法共用本扩展；跨平台独立客户端规划（`Snapin-Desktop`，面向 Linux / macOS / Windows）见 [1.2 路线图第 5 节](docs/roadmap/v1.2/README.md)。

## 安装方式

### GNOME Extensions（EGO）

审核上架后，在 [GNOME Extensions](https://extensions.gnome.org/) 搜索 Snapin，核对 UUID `snapin@ivanbytex.github.io` 后选择安装。当前为本地构建，尚未送审。1.x 用户请先备份并停用旧扩展。可选的 `bash scripts/migrate-local-uuid.sh` 会删除旧版扩展目录，保留原设置。

### 方式一 · GitHub 安装包

使用 `dist/v2.0.0/` 的本地产物，或在发布后从 [GitHub Releases](https://github.com/IvanByteX/Snapin/releases) 获取对应版本。

将 `snapin@ivanbytex.github.io.shell-extension.zip` 和 `SHA256SUMS` 放在同一目录。`.ego.zip` 仅用于送审。

```bash
sha256sum --ignore-missing -c SHA256SUMS
gnome-extensions install --force ./snapin@ivanbytex.github.io.shell-extension.zip
```

Wayland 会话下请保存工作后**注销并重新登录**加载新扩展，随后启用：

```bash
gnome-extensions enable snapin@ivanbytex.github.io
gnome-extensions info snapin@ivanbytex.github.io
```

### 方式二：从源码构建安装

构建需要 **Node.js 24**、**pnpm 12.31.0**、`git`、`glib-compile-schemas`（`libglib2.0-bin`）与 `zip`。

```bash
git clone https://github.com/IvanByteX/Snapin.git
cd Snapin
pnpm install --frozen-lockfile
pnpm run package
gnome-extensions install --force ./dist/snapin@ivanbytex.github.io.shell-extension.zip
```

注销重新登录后运行 `gnome-extensions enable snapin@ivanbytex.github.io`。

### 可选增强配置

- **离线 OCR（Tesseract 5）**：
  ```bash
  sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng
  ```
  在 **首选项 → 截图 → 离线文字识别** 中可查看与刷新可用语言包。
- **可选 AI 文字整理**：打开 **首选项 → 截图 → AI 文字整理**，启用并填写本地 Ollama（如 `http://127.0.0.1:11434/v1`，API Key 可留空）或任意 OpenAI 兼容接口，点击 **测试连接** 即可。

## 常用快捷键速查

| 场景 | 快捷键 | 功能 |
| --- | --- | --- |
| **桌面** | `F1` / `F3` | 冻结截图 · 将剪贴板图片贴图置顶 |
| **桌面** | `Alt+F3` | 打开独立浮动截图剪贴板面板 |
| **桌面** | `Shift+F3` / `Ctrl+Shift+F3` | 隐藏/恢复全部贴图 · 解除鼠标穿透 |
| **框选 / 标注** | `Enter` / `F3` / `Ctrl+S` | 复制 PNG · 直接贴图（保留原剪贴板）· 另存为 |
| **框选 / 标注** | `O` / `R` / `C`（`Tab`） | 离线识字 · 重复上次选区 · 取色（切换 `HEX`/`RGB`/`HSL` / `OKLCH`） |
| **聚焦贴图** | `R` / `H` / `V` / `E` / `O` / `Ctrl+S` | 旋转 90° · 水平/垂直翻转 · 二次标注 · 识字 · 另存为 PNG |

所有全局快捷键均可在 `gnome-extensions prefs snapin@ivanbytex.github.io` 自定义。完整按键说明与排障方法见[使用手册](docs/guides/zh-CN.md)。

## 隐私与安全承诺

- **默认完全本地**：零遥测、零统计、零后台网络请求。
- **不监听系统剪贴板**：代码中无 `owner-changed` 后台监听，仅在桌面主动按下 `F3` 时读取剪贴板图片。
- **存储**。图片和画板需主动保存。录屏临时缓冲位于 `$XDG_RUNTIME_DIR/snapin-rec/`。
- **纯内存会话数据**：悬浮贴图、上次选区坐标与截图剪贴板仅驻留内存，锁屏或停用扩展即清空。
- **子进程隔离**：图片扁平化渲染、GTK4 对话框、本地 OCR 与可选 AI 整理均运行在独立短生命周期子进程中，避免阻塞 GNOME Shell。

## 开发与验证

```bash
pnpm typecheck       # 校验全部语言目录与 TypeScript 类型
pnpm test            # 运行单元测试、GNOME 46–50 兼容层、Soup 子进程与 OCR 故障注入测试
pnpm run bench:ocr   # 运行 60 张合成样本离线 OCR 精度与 P95 时延基准
pnpm run package     # 构建带版本目录的扩展包与 SHA256SUMS
pnpm run package:ego
pnpm run audit:ego
```

更多工程文档与实测记录：

- [参与贡献指南](CONTRIBUTING.md)
- [测试与性能验收报告](docs/testing/report.md)
- [当前进度与实机复测清单](docs/STATUS.md)
- [2.0 路线图](docs/roadmap/v2.0/README.md) · [文档总目录](docs/README.md)

## 开源许可

Snapin 采用 [GNU General Public License v3.0 or later](LICENSE)（[COPYING.md](COPYING.md)）开源许可。
