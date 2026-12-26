# Snapin 当前进度与交接

更新于 2026-12-27，适用于 **1.2.1（扩展版本 27，正式版基线 `main` / 标签 `v1.2.1`）**。[开发计划](PLAN.md) · [1.3 路线图](roadmap/v1.3/README.md) · [验收记录](testing/report.md) · [使用手册](guides/zh-CN.md) · [构建与测试](../CONTRIBUTING.md)

## 从这里接手

当前正式基线为 `main` 的 `1.2.1`（标签 `v1.2.1`）。先核对本地改动和三个版本，再决定测试对象。以下命令只读取状态。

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
| 1.1.0 | 离线 OCR（21 项语言 + 段落整理 / Markdown）、9 种界面语言、单击选窗与桌面空白处单击全屏（4 px 防抖）、重复上次选区（`R`）、贴图原分辨率二次标注（`E`）、内存截图剪贴板（`Alt+F3`）、滚动长截图原型、深浅色与高对比度适配 | 完整 1.1 基线，已合入 `main`（标签 `v1.1.0`） |
| 1.2.0 | **GNOME Shell 46–50（Ubuntu 24.04–26.04）兼容层** | `src/platform/compat.ts`、`src/helpers/stdio.ts`、`metadata.json`（`shell-version: 46–50`）。兼容光标、事件目标、5/6 参 `St.ImageContent.set_bytes`、IME 组词检测、`St.ScrollView` 与 `GioUnix`。GNOME 50.1 已在隔离会话验证，46–49 由单测覆盖，待真实 Ubuntu 24.04 实机验证 |
| 1.2.0 | **可选 AI 文字整理（`AI 整理` / `AI Markdown`）** | `src/ocr/ai.ts`、`src/helpers/ai-worker.ts`、`src/platform/ai.ts`、`src/prefs.ts`。默认关闭、零后台联网；支持本地 Ollama 与 OpenAI 兼容接口（已在 DeepSeek `deepseek-chat` 实测通过），`Esc` 取消与 `Ctrl+Z` 撤销 |
| 1.2.0 | **独立浮动截图剪贴板卡片面板（`Alt+F3`）** | `src/clipboard/panel.ts`、`src/clipboard/model.ts`。居中卡片网格与大图预览，支持 `1–8` 瞬时复制、方向键、`Enter` 复制、`F3` 贴图、`E` 标注图片、`O` 识字、`S` 另存为、`Del` 删除与全部清空；仍纯内存、锁屏与停用即清 |
| 1.2.0 | **滚动长截图正式化** | `src/scroll/model.ts`、`src/scroll/session.ts`。自适应采样步频（滚动提速/静止降频）、手动补帧（`+`）、回退上一帧（`Undo`，最多 8 步含固定页眉页脚还原）、警告态提示，完成后可直接复制、贴图、另存为 PNG 或进入标注编辑器 |
| 1.2.0 | **贴图工作台增强** | `src/pin/model.ts`、`src/pin/manager.ts`、`src/pin/toolbar.ts`。支持 `Ctrl+S` 另存为 PNG、`R` 顺时针 90° 旋转、`H`/`V` 水平/垂直翻转、多贴图拖动边线/中心磁吸对齐（按住 `Alt` 临时关闭）与引导线、并排整理贴图及隐藏当前贴图 |
| 1.2.0 | **实时马赛克预览、标注控制手柄与多格式取色** | `src/annotation/model.ts`、`src/annotation/render.ts`、`src/selection/view.ts`。选区与贴图编辑内实时像素化预览马赛克；选中矩形/椭圆/马赛克/遮挡/箭头后拖动角点或端点手柄实时调整；取色器按 `Tab` 循环切换 `HEX` / `RGB` / `HSL` |
| 1.2.0 | **延时截图（3 s / 5 s）与 OCR 60 样本基准 / 故障注入** | `src/extension.ts` + `src/platform/panel.ts` 提供非阻塞倒计时悬浮条（可正常打开右键菜单/悬停气泡并一键取消）；`scripts/ocr-benchmark.mjs`（60 样本 CER 0%–1.72%，P95 `110.6 ms`）与 `tests/ocr-faults.test.mjs`（20 次连续取消 0 残留进程） |
| 1.2.1 | **OCR 默认 `Auto` 与精简语言下拉 + 关于页作者与 GitHub 跳转** | `src/ocr/model.ts`、`src/platform/ocr.ts`、`src/prefs.ts`。默认 `ocr-language='auto'` 自动组合已装语言包（最多 3 个），首选项仅显示 `Auto` + 本机已装包；关于页新增可点击的作者 `IvanByteX` 与 GitHub 仓库跳转 |

## 本轮验证

`1.2.0`（26）于 2026-12-27 完成发布验证（[1.2.0 验证记录](testing/v1.2.0/verification.log)）：
- `pnpm typecheck`（8 份 `.po` 全部 194 条词条与占位符校验）与 46 项单元/故障注入测试全部通过。
- `pnpm run bench:ocr` 60 张合成样本基准通过（zh 0.00%、en 1.56%、mixed 1.72%、code 1.72%、dark_small 0.26%、blank_redacted 0.00%，30 次预热 P95 `110.6 ms`）。
- 隔离 GNOME Shell 50.1 会话 `SNAPIN_V12=1` 通过 1.2 全部新功能与 18 项 GTK4 首选项键验收；`tests/release-verify.sh` 通过静态隐私审计、SHA-256 校验、升降级回退、虚拟双屏基准（F1 P95 `17.27 ms`、复制 P95 `29.16 ms`、1080p 贴图 P95 `17.48 ms`、`idleClean: true`、RSS `-20.6 MiB`）与运行中卸载。
- 发行包 `dist/v1.2.0/snapin@ivanbyte.local.shell-extension.zip`（SHA-256 `97aac51a7c07d91db94e8158e1fec85b4a8ba83ac7b0faca13aa11eb7b8aa89a`）已直接安装至用户扩展目录。

## 下一步

用户重新登录加载 `1.2.0`（26）后可在实体桌面体验全部 1.2 新能力；后续重点为实体反馈修复（`1.2.x`）、Ubuntu 24.04（GNOME 46）实机验证及独立跨平台客户端 `Snapin-Desktop` 立项：

- [ ] 重新登录后核实运行会话为 `1.2.0`（26），记录显示器实际位置与缩放（参考左侧 4K 150%、右侧 1080p 100%）。
- [ ] 实测 `Alt+F3` 独立浮动截图剪贴板卡片面板（`1–8`、`Enter`、`F3`、`E`、`O`、`S`、`Del`）与顶栏 3 s / 5 s 延时截图（截取右键菜单/悬停气泡）。
- [ ] 实测贴图 `R` 旋转、`H`/`V` 翻转、`Ctrl+S` 保存、多贴图磁吸对齐与并排整理，以及选区内实时马赛克预览、选中标注角点/箭头端点重调和取色器 `Tab` 切换 `HEX`/`RGB`/`HSL`。
- [ ] 实测滚动长截图的自适应采样、手动补帧（`+`）、回退上一帧（`Undo`）与完成后直接进标注/保存，以及 OCR 面板「AI 整理」「AI Markdown」。
- [ ] 在 Ubuntu 24.04（GNOME Shell 46）实机或虚拟机验证兼容层实测表现；收集多输入法（Fcitx 5 / IBus / Mozc / Hangul）与大字体反馈。

## 可复现验证

使用 Node 24 和 package.json 指定的 pnpm。首次运行 `pnpm install --frozen-lockfile`。依次执行 `pnpm typecheck`、`pnpm test`、`pnpm run package`。

```bash
pnpm run bench:ocr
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

引擎先查 PATH，再查用户数据目录的 `snapin/ocr/tesseract`。若使用本地独立引擎，运行 OCR 测试前设置 `export SNAPIN_TEST_OCR_RUNTIME="${XDG_DATA_HOME:-$HOME/.local/share}/snapin/ocr"`。

## 交接维护

完成一轮后更新本页的版本、已实现功能、阻塞项和下一步，验收证据写入 [测试报告](testing/report.md)。变更计划时同步 [任务编号](PLAN.md)。历史记录见 [变更日志](../CHANGELOG.md)。
