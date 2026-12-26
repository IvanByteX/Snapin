# Snapin 当前进度与交接

更新于 2026-12-27，适用于 **1.4.0（扩展版本 29，主线 `main`）**。[开发计划](PLAN.md) · [1.4 路线图](roadmap/v1.4/README.md) · [1.3 路线图](roadmap/v1.3/README.md) · [验收记录](testing/report.md) · [使用手册](guides/zh-CN.md) · [构建与测试](../CONTRIBUTING.md)

## 从这里接手

当前最新已完成版本为 `1.4.0`（扩展版本 29，`1.3.0` 与 `1.4.0` 均已合入本地 `main`）。先核对本地改动和三个版本，再决定测试对象。以下命令只读取状态。

```bash
git status -sb
git log -5 --oneline
node -p "require('./metadata.json')['version-name']"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
cat "$data/gnome-shell/extensions/snapin@ivanbyte.local/metadata.json"
gnome-extensions info snapin@ivanbyte.local
```

最后两项只适用于已安装的 GNOME 桌面。Wayland 下覆盖安装可能仍运行旧模块，核对 Version、Enabled 和 State。用户自行保存工作并重新登录后再复查。不要把磁盘更新写成运行版本验证。

## 已实现与边界

| 版本 | 已有能力 | 关键入口和限制 |
| --- | --- | --- |
| 1.0.4 – 1.2.1 | F1 冻结、混合缩放多屏选区与标注、F3 直接贴图与穿透、Fcitx 5 候选镜像、离线 OCR（自动语言 + 60 样本基准/故障注入）、可选 AI 文字整理、独立浮动截图剪贴板（`Alt+F3`）、滚动长截图、贴图工作台、实时马赛克与手柄、HEX/RGB/HSL 取色、延时截图、GNOME 46–50 兼容层 | 1.0–1.2 历史完整基线（GNOME 46–49 待真实 Ubuntu 24.04 实机复测） |
| 1.3.0 | OCR 已装语言快捷芯片、AI 3 配置槽位一键切换与自定义预设 + Soup 3.0 SSE 流式输出、聚光高亮（多区域 `EVEN_ODD`）/实线虚线双向箭头/步骤气泡注释/最近 3 组样式记忆、纯 TypeScript 离线 QR（V1–V14 RS 纠错、UTF-8、旋转、反白）与 Code 128/EAN-13/Code 39 扫码（`Q`，纯文本不自动打开链接）、PNG/JPEG/WebP 导出与命名模板及保存后复制路径/打开文件夹通知、EGO 合规审计与 Fedora 42 CI | `src/qr/decoder.ts`、`src/export/model.ts`、`src/ocr/ai.ts`、`scripts/ego-audit.mjs`、`src/helpers/qr-worker.ts`、`src/selection/qr-panel.ts` |
| 1.4.0 | **精密选区与几何约束**（`Free`/`16:9`/`4:3`/`1:1`/`9:16` 比例锁定、`Shift` 正方/正圆/15° 角度吸附、`Shift+方向键` 10 px 步进、`Alt+方向键` 选区宽高微调） | `src/selection/model.ts`、`src/selection/view.ts`、`src/selection/toolbar.ts` |
| 1.4.0 | **高阶标注工具箱**（像素标尺 `measure`、纯 TS 可分离 O(N) 平滑模糊 `blur`、文字胶囊底色、选中标注 `Ctrl+D` 复制与 `[` / `]` 图层前后移动） | `src/annotation/model.ts`、`src/annotation/render.ts`、`src/helpers/render-worker.ts` |
| 1.4.0 | **贴图对比与工作台进阶**（`T` 50% 半透明对比切换、`L` 锁定位置/缩放、`G` 无损 GPU 灰度对比预览、`0` 适应屏幕 / `1` 100% / `2` 200% / `+` `-` 缩放） | `src/pin/model.ts`、`src/pin/manager.ts` |
| 1.4.0 | **精美相框导出（`B`）**（None / Ocean / Sunset / Graphite / Mint / Paper 离线 Cairo 圆角投影与渐变衬底，复制/贴图/另存为像素一致） | `src/export/frame.ts`、`src/helpers/render-worker.ts` |
| 1.4.0 | **剪贴板多图拼接 & OCR 进阶 & 可移植核心入口**（剪贴板卡片支持 `Q` 扫码与最近 2 张纵向/横向 RGBA 拼接；OCR 新增字数/行数统计、「合并单行」与「保存 TXT」；17 份零 `gi://` 模块统一由 `src/core/index.ts` 导出并受 EGO 审计守护） | `src/clipboard/stitch.ts`、`src/clipboard/panel.ts`、`src/ocr/format.ts`、`src/selection/ocr-panel.ts`、`src/core/index.ts` |

## 本轮验证

`1.4.0`（29）于 2026-12-27 完成全部 11 阶段严格隔离验收（[1.4.0 验证记录](testing/v1.4.0/verification.log)）：
- `pnpm typecheck`（8 份 `.po` 全部 263 条词条与占位符校验）、57 项单元测试与故障注入、`pnpm run audit:ego`（46 份源码与 17 份零 `gi://` 可移植核心模块合标）全部通过。
- 严格 `set -euo pipefail` 跑通全部 9 个隔离 GNOME Shell 50.1 会话（`SNAPIN_V14=1`、`SNAPIN_V13=1`、`SNAPIN_V12=1`、常规双屏、反向双屏、贴图二次标注、重复选区与剪贴板、滚动长截图、真实 Tesseract OCR 会话）与 5 语种 1.0x–1.5x 大字体 GTK4 首选项（26 项设置键），零 Critical 警告。
- `tests/release-verify.sh` 通过静态隐私审计、全量 SHA-256 校验、`1.3.0 → 1.4.0 → 1.3.0 → 1.4.0` 升降级回退、虚拟双屏基准（F1 P95 `17.10 ms`、复制 P95 `28.47 ms`、1080p 贴图 P95 `17.90 ms`、`idleClean: true`、RSS `-19.4 MiB`）与运行中卸载。
- 发行包 `dist/v1.4.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`8c4ff064a3b639e4f45d0e503c54aa4066d1a613089ba61902634b3ec6642507`（本轮未擅自覆盖用户已安装扩展目录，也未强制重启 Shell）。

## 下一步

1.3.0 与 1.4.0 已全部完成并通过全套隔离验收；剩余待用户确认的实机项：

- [ ] 手动安装 `dist/v1.4.0/snapin@ivanbyte.local.shell-extension.zip` 并重新登录后，在实体双屏（Ubuntu 26.04 GNOME 50）体验 1.3 & 1.4 全部新特性。
- [ ] 在 Ubuntu 24.04（GNOME Shell 46）实机或虚拟机复测兼容层。
- [ ] 如需对外发布，核对 `git log` 后推送分支/标签以触发 GitHub Actions 发布流程，或基于 `src/core/index.ts` 启动独立仓库 `Snapin-Desktop`。

## 可复现验证

使用 Node 24 和 package.json 指定的 pnpm。依次执行 `pnpm typecheck`、`pnpm test`、`pnpm run package`、`pnpm run audit:ego`。

```bash
pnpm run bench:ocr
SNAPIN_V14=1 bash tests/session.sh
SNAPIN_V13=1 bash tests/session.sh
SNAPIN_V12=1 bash tests/session.sh
bash tests/session.sh
SNAPIN_REVERSED=1 bash tests/session.sh
SNAPIN_EDIT=1 bash tests/session.sh
SNAPIN_REPEAT=1 bash tests/session.sh
SNAPIN_SCROLL=1 bash tests/session.sh
SNAPIN_OCR=1 bash tests/session.sh
bash tests/release-verify.sh
```

## 交接维护

完成一轮后更新本页的版本、已实现功能、阻塞项和下一步，验收证据写入 [测试报告](testing/report.md)。变更计划时同步 [任务编号](PLAN.md)。历史记录见 [变更日志](../CHANGELOG.md)。
