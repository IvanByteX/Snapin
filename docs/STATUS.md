# Snapin 当前进度与交接

更新于 2026-12-27，适用于 **1.3.0（扩展版本 28，主线 `main`）**。[开发计划](PLAN.md) · [1.4 路线图](roadmap/v1.4/README.md) · [1.3 路线图](roadmap/v1.3/README.md) · [验收记录](testing/report.md) · [使用手册](guides/zh-CN.md) · [构建与测试](../CONTRIBUTING.md)

## 从这里接手

当前最新已完成版本为 `1.3.0`（扩展版本 28），下一步已衔接至 [1.4 开发计划](roadmap/v1.4/README.md)。先核对本地改动和三个版本，再决定测试对象。以下命令只读取状态。

```bash
git status -sb
git log -3 --oneline
node -p "require('./metadata.json')['version-name']"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
cat "$data/gnome-shell/extensions/snapin@ivanbyte.local/metadata.json"
gnome-extensions info snapin@ivanbyte.local
```

最后两项只适用于已安装的 GNOME 桌面。Wayland 下覆盖安装可能仍运行旧模块，核对 Version、Enabled 和 State。用户自行保存工作并重新登录后再复查。不要把磁盘更新写成运行版本验证。

## 已实现与边界

| 版本 | 已有能力 | 关键入口和限制 |
| --- | --- | --- |
| 1.0.4 | F1 冻结、混合缩放、多屏选区、标注、复制与保存、F3 直接贴图、穿透、顶栏和双语设置、Fcitx 5 候选镜像与 Ctrl+E 备用编辑器 | `src/extension.ts`、`src/platform/candidates.ts`。选区 F3 保持原剪贴板，桌面 F3 才读取剪贴板图片。敏感内容使用不透明遮挡 |
| 1.1.0 | 离线 OCR（21 项语言 + 段落整理 / Markdown）、9 种界面语言、单击选窗与桌面空白处单击全屏（4 px 防抖）、重复上次选区（`R`）、贴图原分辨率二次标注（`E`）、内存截图剪贴板（`Alt+F3`）、滚动长截图原型、深浅色与高对比度适配 | 完整 1.1 基线（标签 `v1.1.0`） |
| 1.2.0 / 1.2.1 | GNOME Shell 46–50 兼容层、可选 AI 文字整理、独立浮动截图剪贴板面板（`Alt+F3`）、滚动长截图正式化、贴图工作台增强、实时马赛克与标注手柄、HEX/RGB/HSL 取色、延时截图（3 s / 5 s）、OCR 60 样本基准与故障注入、OCR 默认 `Auto` 与已装语言精简下拉、关于页作者与 GitHub 跳转 | 完整 1.2 基线（标签 `v1.2.0` / `v1.2.1`）。46–49 由单测覆盖，待真实 Ubuntu 24.04 实机验证 |
| 1.3.0 | **OCR 已装语言快速切换芯片 & AI 多配置 / 自定义预设 / SSE 流式输出** | `src/selection/ocr-panel.ts`、`src/ocr/ai.ts`、`src/helpers/ai-worker.ts`、`src/platform/ai.ts`、`src/prefs.ts`。支持最多 3 套 AI 配置槽位一键切换、内置「AI 中英互译」「AI 代码 / 表格」与最多 4 条自定义指令预设、SSE 流式实时进度与 `Esc` 即停恢复原文 |
| 1.3.0 | **标注工具箱增强（聚光高亮 / 箭头样式 / 步骤注释 / 最近 3 组样式）** | `src/annotation/model.ts`、`src/annotation/render.ts`、`src/selection/toolbar.ts`、`src/selection/view.ts`。聚光高亮支持多区域 `EVEN_ODD` 挖空与四角手柄；箭头支持实线/虚线/双向；双击序号气泡可编辑步骤注释；自动记忆最近 3 组颜色+线宽组合 |
| 1.3.0 | **离线二维码 / 条码识别（`Q`）** | `src/qr/decoder.ts`、`src/helpers/qr-worker.ts`、`src/selection/qr-panel.ts`。纯 TypeScript 零外链零依赖实现，支持 QR 码（V1–V14 + GF(256) RS 纠错、UTF-8、旋转、反白）及 Code 128 / EAN-13 / Code 39；选区与贴图均支持，仅纯文本展示与显式复制，绝不自动打开链接 |
| 1.3.0 | **灵活导出与保存工作流（PNG / JPEG / WebP + 命名模板 + 保存后动作）** | `src/export/model.ts`、`src/helpers/save-dialog.ts`、`src/extension.ts`。支持自定义模板（`{date}`/`{time}`/`{w}`/`{h}` 含路径穿越净化与实时预览）、PNG/JPEG/WebP 导出、可选「保存后复制文件路径」与「打开文件夹」通知按钮；仍严禁静默落盘 |
| 1.3.0 | **EGO 合规自检、核心可复用隔离守卫与多发行版 CI** | `scripts/ego-audit.mjs`（`pnpm run audit:ego`）、`.github/workflows/check.yml`（新增 `fedora:42` 容器检查）。14 份纯逻辑核心模块经自动化审计保证零 `gi://` 依赖，可直接供 `Snapin-Desktop` 复用 |

## 本轮验证

`1.3.0`（28）于 2026-12-27 完成全部 10 阶段隔离验收（[1.3.0 验证记录](testing/v1.3.0/verification.log)）：
- `pnpm typecheck`（8 份 `.po` 全部 236 条词条与占位符校验）、52 项单元测试与故障注入、`pnpm run audit:ego`（43 份源码与 14 份可移植核心模块合标）全部通过。
- 隔离 GNOME Shell 50.1 全套 8 个会话用例（`SNAPIN_V13=1`、`SNAPIN_V12=1`、常规双屏、反向双屏、贴图编辑、重复选区与剪贴板、滚动长截图、OCR 会话）及 5 语种 1.0x–1.5x 大字体 GTK4 首选项（26 项设置键）全部零 Critical 通过。
- `tests/release-verify.sh` 通过静态隐私审计、SHA-256 校验、`1.2.1 → 1.3.0 → 1.2.1 → 1.3.0` 升降级回退、虚拟双屏基准（F1 P95 `17.14 ms`、复制 P95 `29.78 ms`、1080p 贴图 P95 `18.20 ms`、`idleClean: true`、RSS `-19.4 MiB`）与运行中卸载。
- 发行包 `dist/v1.3.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`162c60755e4aae147db21288477b386817e77083b173087ef58bd736a6e6bce4`（尚未自动覆盖安装至用户桌面目录，也未强制重启 Shell）。

## 下一步

1.3.0 主线已全部完成并合入 `main`，已启动 [Snapin 1.4 开发计划](roadmap/v1.4/README.md) 持续迭代；实体桌面复测项与 1.4 推进并行：

- [ ] 推进 1.4 开发（精密选区与比例约束、像素标尺/柔化模糊/图层次序与复制、贴图对比半透与锁定、精美圆角渐变相框导出、剪贴板多图拼接与 OCR 增强、`src/core` 统一导出）。
- [ ] 实体桌面手动安装 `1.3.0`（或后续 `1.4.0`）并重新登录后，核实双屏 4K 150% + 1080p 100% 及 Ubuntu 24.04（GNOME 46）实机表现。
- [ ] 实机核验二维码离线识别、AI 多配置流式整理、聚光高亮/箭头样式/步骤注释与 WebP/JPEG 模板导出。

## 可复现验证

使用 Node 24 和 package.json 指定的 pnpm。首次运行 `pnpm install --frozen-lockfile`。依次执行 `pnpm typecheck`、`pnpm test`、`pnpm run package`、`pnpm run audit:ego`。

```bash
pnpm run bench:ocr
SNAPIN_V13=1 bash tests/session.sh
SNAPIN_V12=1 bash tests/session.sh
bash tests/session.sh
SNAPIN_REVERSED=1 bash tests/session.sh
SNAPIN_EDIT=1 bash tests/session.sh
SNAPIN_REPEAT=1 bash tests/session.sh
SNAPIN_SCROLL=1 bash tests/session.sh
SNAPIN_OCR=1 bash tests/session.sh
SNAPIN_OCR=1 SNAPIN_FCITX=1 SNAPIN_REVERSED=1 bash tests/session.sh
bash tests/release-verify.sh
```

## 交接维护

完成一轮后更新本页的版本、已实现功能、阻塞项和下一步，验收证据写入 [测试报告](testing/report.md)。变更计划时同步 [任务编号](PLAN.md)。历史记录见 [变更日志](../CHANGELOG.md)。
