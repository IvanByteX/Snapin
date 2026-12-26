# <img src="icons/snapin.svg" width="36" alt=""> Snapin

**简体中文** · [English](README.md) · [使用手册](docs/guides/zh-CN.md) · [版本记录](CHANGELOG.md)

面向 GNOME Shell 46–50（Ubuntu 24.04–26.04）和 Wayland 的截图、标注与贴图工具。

**按 F1 框选，松开鼠标后按 F3。** 选区和标注一起置顶，原剪贴板内容保持不变。需要复制时按 Enter，需要保存 PNG 时按 Ctrl+S。

| 截图时 | 桌面上 |
| --- | --- |
| 画箭头、加高亮、标序号，用实色遮挡敏感信息 | 按 F3 贴出剪贴板中的 PNG 或 JPEG |
| 选择「文字」后直接点击输入，点「更多」展开其他工具 | 跨屏拖动贴图，滚轮缩放，Ctrl+滚轮调透明度 |
| 按 Esc 取消，保留系统 Print 快捷键 | Shift+F3 隐藏或恢复贴图，Ctrl+Shift+F3 解除鼠标穿透 |

Snapin 在本地运行，按需读取剪贴板图片，主动保存时才写入文件。屏幕共享前请先隐藏贴图。遮盖敏感文字建议用不透明实色。

## 从源码安装

目标环境为 Ubuntu 24.04–26.04、GNOME Shell 46–50 和 Wayland（GNOME 50.1 已在隔离会话实测验证，GNOME 46–49 兼容层已通过单测覆盖）。构建需要 Node.js 24、pnpm 12.31.0、Git、`glib-compile-schemas` 和 `zip`。后两项由 Ubuntu 的 `libglib2.0-bin` 和 `zip` 软件包提供。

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

- **1.2.0** 扩展支持 **GNOME Shell 46–50（Ubuntu 24.04–26.04）**，新增可选 **AI 文字整理**（本地 Ollama 或 OpenAI 兼容接口，`AI 整理` / `AI Markdown`）、`Alt+F3` 独立浮动**截图剪贴板卡片面板**（`1–8` 快速复制及贴图/标注/识字/保存）、**滚动长截图正式化**（自适应采样、手动补帧与回退上一帧、直进标注/保存）、**贴图工作台增强**（`Ctrl+S` 保存、`R` 90° 旋转、`H`/`V` 翻转、多贴图磁吸对齐与并排整理）、**实时马赛克预览 / 标注手柄重调 / `Tab` 多格式取色（HEX/RGB/HSL）**、**延时 3 s / 5 s 截图**，以及 60 样本 OCR 基准与故障注入护栏。
- 自动化测试已覆盖 46 项单元与故障注入测试、60 样本 OCR 精度基准、隐私静态审计、打包升降级及隔离 GNOME Shell 50.1 Wayland 双屏会话；实体桌面与 Ubuntu 24.04 复测清单见 [当前进度](docs/STATUS.md)。

[浅色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [深色工具栏](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [贴图编辑](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) · [文字提取](docs/testing/v1.1.0-alpha.2/ocr.png) · [当前进度](docs/STATUS.md) · [1.2 计划](docs/roadmap/v1.2/README.md)

[参与开发](CONTRIBUTING.md) · [文档目录](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [许可证全文](LICENSE)
