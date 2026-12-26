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
git clone https://github.com/IvanByteX/Snapin.git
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

- **1.1.0** 新增选区与贴图[离线文字提取](docs/guides/zh-CN.md#离线文字提取)及段落整理 / Markdown 输出、9 种界面语言与 21 项 OCR 语言选项、单击选窗与桌面空白处单击全屏（带 4 px 防抖）、重复上次选区（`R`）、[贴图二次标注](docs/guides/zh-CN.md#贴图二次标注)、内存级截图剪贴板（`Alt+F3`）、Wayland 手动滚动长截图原型（更多 → 滚动长截图）、深浅色与高对比度工具栏及贴图悬浮操作。OCR 依赖本机 Tesseract 5 与语言包。
- 自动化测试已覆盖单元测试、隐私静态审计、打包升降级及隔离 GNOME Shell 50.1 Wayland 双屏会话；实体桌面复测清单见 [当前进度](docs/STATUS.md)，下一阶段规划见 [1.2 开发计划](docs/roadmap/v1.2/README.md)。

[浅色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [深色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [贴图编辑](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) · [文字提取](docs/testing/v1.1.0-alpha.2/ocr.png) · [当前进度](docs/STATUS.md) · [1.2 计划](docs/roadmap/v1.2/README.md)

[参与开发](CONTRIBUTING.md) · [文档目录](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [许可证全文](LICENSE)
