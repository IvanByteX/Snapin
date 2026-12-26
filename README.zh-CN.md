# <img src="icons/snapin.svg" width="36" alt=""> Snapin

**简体中文** · [English](README.md) · [使用手册](docs/guides/zh-CN.md) · [版本记录](CHANGELOG.md)

面向 GNOME Shell 50 和 Wayland 的截图、标注与贴图工具。

**按 F1 框选，松开鼠标后按 F3。** 选区和标注一起置顶，原剪贴板内容保持不变。需要复制时按 Enter，需要保存 PNG 时按 Ctrl+S。

| 截图时 | 桌面上 |
| --- | --- |
| 画箭头、加高亮、标序号，用实色遮挡敏感信息 | 按 F3 贴出剪贴板中的 PNG 或 JPEG |
| 选择「文字」后直接点击输入，点「更多」展开其他工具 | 跨屏拖动贴图，滚轮缩放，Ctrl+滚轮调透明度 |
| 按 Esc 取消，保留系统 Print 快捷键 | Shift+F3 隐藏或恢复贴图，Ctrl+Shift+F3 解除鼠标穿透 |

Snapin 在本地运行，按需读取剪贴板图片，主动保存时才写入文件。屏幕共享前请先隐藏贴图。遮盖敏感文字建议用不透明实色。

## 从源码安装

目标环境为 Ubuntu 26.04、GNOME Shell 50 和 Wayland。构建需要 Node.js 24、pnpm 12.31.0、Git、`glib-compile-schemas` 和 `zip`。后两项由 Ubuntu 的 `libglib2.0-bin` 和 `zip` 软件包提供。

```bash
git clone --branch feature/ocr https://github.com/IvanByteX/Snapin.git
cd Snapin
pnpm install --frozen-lockfile
pnpm run package
gnome-extensions install --force ./dist/snapin@ivanbyte.local.shell-extension.zip
```

保存工作后注销并重新登录，让当前桌面加载新版本。随后执行以下命令。

```bash
gnome-extensions enable snapin@ivanbyte.local
gnome-extensions info snapin@ivanbyte.local
```

点击顶栏的取景框图标可截图、管理贴图或打开首选项。完整快捷键、冲突处理和回退方法见[使用手册](docs/guides/zh-CN.md)。

## 当前进度

- **1.0.4** 支持 100% 和 150% 混合缩放。[验证记录](docs/testing/report.md)包含虚拟双屏和 Fcitx 5 拼音测试。XWayland 候选窗镜像目前仅支持键盘选词，实机登录会话仍需复测。
- **1.1.0-rc.1** 开发分支已完成 1.1 全部功能开发，支持 Wayland 手动滚动长截图原型（更多 → 滚动长截图）、OCR 段落整理 / Markdown 输出与撤销、内存级截图剪贴板（`Alt+F3`）、重复上次选区（`R` 键或按钮）、桌面空白处单击全屏与 4 px 防抖、GNOME 高对比度适配、9 种常用界面语言与 21 项离线 OCR 语言选项、[贴图二次标注](docs/guides/zh-CN.md#贴图二次标注)、单击选窗口、选区和贴图[离线文字提取](docs/guides/zh-CN.md#离线文字提取)、深浅色工具栏、线宽与字号调整和贴图快捷操作。主分支 1.0.4 未包含这些改动。识别依赖 Tesseract 和语言包。

[浅色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [深色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [文字提取](docs/testing/v1.1.0-alpha.2/ocr.png) · [当前进度](docs/STATUS.md) · [开发计划](docs/PLAN.md)

[参与开发](CONTRIBUTING.md) · [文档目录](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [许可证全文](LICENSE)
