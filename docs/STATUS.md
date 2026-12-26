# Snapin 当前进度与交接

更新于 2026-12-27，适用于 **1.2.0-alpha.1（扩展版本 20，开发分支 `feature/v1.2`，稳定基线 `main` 为 `1.1.0`）**。[开发计划](PLAN.md) · [1.2 路线图](roadmap/v1.2/README.md) · [验收记录](testing/report.md) · [使用手册](guides/zh-CN.md) · [构建与测试](../CONTRIBUTING.md)

## 从这里接手

稳定基线为 `main` 的 `1.1.0`（标签 `v1.1.0`），当前 1.2 开发分支为 `feature/v1.2`。先核对本地改动和三个版本，再决定测试对象。以下命令只读取状态。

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
| 1.0.4 | F1 冻结、混合缩放、多屏选区、标注、复制与保存、F3 直接贴图、穿透、顶栏和双语设置 | `src/extension.ts` 管理状态。选区 F3 保持原剪贴板，桌面 F3 才读取剪贴板图片。敏感内容使用不透明遮挡 |
| 1.0.4 | 原位文字、Fcitx 5 候选镜像、Ctrl+E 备用编辑器 | `src/platform/candidates.ts`。XWayland 经典候选窗支持键盘选词，鼠标点选待研究 |
| alpha.1 | 选区按 O 离线识别、原位校对、重试与明确复制 | `src/platform/ocr.ts`、`src/selection/ocr-panel.ts`。输入为合成图，Tesseract 5 与语言包单独安装。代码空格、表格和小字可能误识别 |
| alpha.2 | 折叠工具栏、深浅主题、线宽和字号、悬浮操作 | `src/selection/toolbar.ts`、`src/pin/toolbar.ts`、`src/platform/controls.ts`。样式修改可撤销 |
| alpha.3 | 贴图悬浮按钮、右键或聚焦按 O 提取文字 | `src/pin/manager.ts` → `Snapin.extractPin` → 共用校对面板。使用贴图原始成品字节，F3 返回原贴图。悬浮栏隐藏时释放按钮，扩展停用时销毁容器 |
| alpha.3 | F1 悬停预览、单击按窗口边界选取、拖动自由框选 | `windowFrames` → `windowAt` → `src/selection/view.ts`。只保存本次冻结时的几何信息。导出可见桌面矩形，遮挡物会一并截入。手动拖动优先 |
| alpha.4 | OCR 状态、刷新语言包与独立的识别语言偏好 | `src/prefs.ts`、`src/platform/ocr.ts`、`src/ocr/model.ts`。共用 `ocr-language`，临时选择可用语言不改偏好 |
| alpha.5 | 贴图二次标注（原图分辨率、原位替换、取消无损） | `src/pin/manager.ts` → `Snapin.start(pin)` → 共用 `select()` 与 `render-worker`。悬浮笔图标、右键「编辑贴图」或聚焦按 E 进入。锁定图片边界，跳过桌面截图，按原始像素（含 JPEG）输出扁平 PNG 并保留位置、缩放与透明度；恢复时调用 `queue_relayout()` 刷新舞台输入区 |
| alpha.6 | 重复上次选区、桌面空白处单击全屏与多语言扩展 | `src/selection/model.ts` → `src/extension.ts` → `src/selection/view.ts`。仅在内存保留成功导出的逻辑矩形，F1 后按 R 或点顶部按钮恢复，锁屏、禁用或显示器变化后清除；F1 悬停桌面空白处回退预览当前显示器并支持单击全屏选取。界面新增繁中/日/韩/德/法/西/俄 7 种语言（共 9 种 + 跟随系统），离线 OCR 支持 21 项常用语言及 `+eng` 组合 |
| alpha.7 | OCR 段落整理 / Markdown 输出与内存截图剪贴板（`Alt+F3`） | `src/ocr/format.ts` → `src/selection/ocr-panel.ts` 提供「整理段落」「Markdown」「撤销整理」与 `Ctrl+Z` 还原，保护代码缩进、表格、数字且不自动打开链接。`src/clipboard/model.ts` + `src/platform/panel.ts` 提供仅限内存、最多 8 条 / 24 MiB 的截图剪贴板，按 `Alt+F3`（可自定义）直接展开，支持缩略图、再复制、直贴、单条删除与清空；不后台监听系统剪贴板，锁屏/停用清空 |
| alpha.8 | 滚动长截图原型与 Wayland 手动滚动评估 | `src/scroll/model.ts` + `src/scroll/session.ts`，入口位于选区工具栏「更多 → 滚动长截图」。采用外置 2 px 穿透取景框 + 选区外悬浮 HUD，支持真实手动滚动、固定页眉/页脚识别、移动滚动条边缘避让、重复行与无重叠提示、40 帧 / 16384 px / 24 MP 上限及安全取消；评估见 [Wayland 滚动评估](roadmap/v1.1/scrolling-prototype.md) |
| rc.1 | 1.1 候选版收尾（T05 单击防抖、高对比度、角落防遮挡与 OCR 重试保护） | `src/selection/model.ts`（4 px 单击防抖 `isClickJitter`）、`src/selection/view.ts`（角落小选区提示自动避让工具栏）、`src/platform/controls.ts` + `stylesheet.css`（读取 GNOME `high-contrast` 开关并启用高对比度配色与焦点框）、`src/selection/ocr-panel.ts`（重试失败时保留原有校对稿与格式撤销栈） |
| 1.1.0 | 正式版发布并合入 `main`（标签 `v1.1.0`） | 包含上述全部 1.1 能力与 1.2 开发计划；发行包 SHA-256：`2b997f3d9894f78c883422903c687dcc2175311f9698b24bb0787ece9bef4d9c` |
| 1.2.0-alpha.1 | 可选 AI 文字整理（`AI 整理` / `AI Markdown`） | `src/ocr/ai.ts` + `src/helpers/ai-worker.ts`（独立 `Soup 3.0` 子进程）+ `src/platform/ai.ts` + `src/prefs.ts`。默认关闭、零后台请求；支持本地 Ollama 与任意 OpenAI 兼容接口（Base URL + 模型 + 可选 API Key + 测试连接）；校对面板显式点击触发，支持 `Esc` 取消与 `Ctrl+Z`/撤销整理，自动剥离 `<think>` 与多余围栏 |

## 本轮验证

`1.2.0-alpha.1`（20）已实现可选 AI 文字整理。2026-12-27 通过 `pnpm typecheck`（8 份 `.po` 全部 174 条词条与占位符校验）、41 项测试（含真实 `gjs` + `Soup 3.6` 调用 `build/helpers/ai-worker.js` 对本地回环服务器的 `200 OK` 与 `401` 鉴权验证）、静态隐私审计与 18 项设置键 GTK4 首选项隔离验证（[1.2.0-alpha.1 验证记录](testing/v1.2.0-alpha.1/verification.log)）。已覆盖安装 `1.2.0-alpha.1`（20）至用户扩展目录。用户在 `1.1.0` 实机使用中暂未发现其他缺陷。

## 下一步

1. 重启/重新登录加载 `1.2.0-alpha.1`（20）后，在「首选项 → 截图 → AI 文字整理」填入本地 Ollama 或 OpenAI 兼容接口测试连接，并在 OCR 校对面板实测「AI 整理」「AI Markdown」「撤销整理」与 `Esc` 取消。
2. 按用户提出的 **Ubuntu 18–26 多版本支持** 需求评估落地路径：当前 GNOME 扩展可先向下兼容 **GNOME Shell 46–50（Ubuntu 24.04–26.04）**；Ubuntu 18.04–22.04（GNOME 3.28–42，非 ESM 扩展体系）需由独立原生客户端 `Snapin-Desktop` 承接。其余 1.2 任务见 [1.2 路线图](roadmap/v1.2/README.md)。

- [ ] 重新登录后核实运行会话为 `1.2.0-alpha.1`（20）。记录 GNOME、Wayland、显示器实际位置和缩放。参考布局为左侧 4K 150% 主屏、右侧 1080p 100% 副屏。
- [ ] 用测试窗口验证单击、空白处单击全屏、自由拖动、反向框选、跨屏和空洞，以及 F1 后按 `R` 或点击按钮重复上次选区；试用「更多 → 滚动长截图」手动滚动拼接、完成复制/贴图与取消。按 F3 后核对图片、剪贴板、下一次 F1 隐藏贴图及 `Alt+F3` 截图剪贴板展开/直贴/复制/清空。核对系统 Print。
- [ ] 对缩放且半透明的贴图测试二次标注（悬浮按钮、右键、E 键、取消、空确认、箭/文字/遮挡/马赛克应用），确认位置/缩放/透明度与剪贴板不变，返回后贴图仍可直接拖动和右键。
- [ ] 在专用中英文样图上分别做选区 OCR 和贴图 OCR。缩小贴图、调透明度，核对识别文字。验证取消、重试和 Ctrl+Enter 复制。
- [ ] 在标注与校对里输入 nihao，检查候选框、数字选词、空格、Esc、Enter 以及组词中 F3。记录输入法后端与主题。
- [ ] 检查锁屏、概览、热插拔、休眠恢复、穿透恢复及长时间负载。性能记录分开报告物理呈现与虚拟会话数据。

## 可复现验证

使用 Node 24 和 package.json 指定的 pnpm。首次运行 `pnpm install --frozen-lockfile`。依次执行 `pnpm typecheck`、`pnpm test`、`pnpm run package`。下列命令按改动范围选用，使用同一份打包结果，每项在独立 GNOME 会话运行。

```bash
bash tests/session.sh
SNAPIN_REVERSED=1 bash tests/session.sh
SNAPIN_TEST_DARK=1 bash tests/session.sh
SNAPIN_EDIT=1 SNAPIN_TEST_DARK=1 bash tests/session.sh
SNAPIN_EDIT=1 bash tests/session.sh
SNAPIN_REPEAT=1 bash tests/session.sh
SNAPIN_SCROLL=1 bash tests/session.sh
SNAPIN_OCR=1 bash tests/session.sh
SNAPIN_OCR=1 SNAPIN_FCITX=1 SNAPIN_REVERSED=1 bash tests/session.sh
bash tests/release-verify.sh
```

引擎先查 PATH，再查用户数据目录的 `snapin/ocr/tesseract`。若使用本地独立引擎，运行上述 OCR 测试前设置 `export SNAPIN_TEST_OCR_RUNTIME="${XDG_DATA_HOME:-$HOME/.local/share}/snapin/ocr"`，确保该目录内有可执行的 tesseract 和语言包。隔离会话会更换 HOME。缺依赖测试应看到 `SNAPIN_OCR_MISSING_OK`，只有看到 `SNAPIN_PIN_OCR_OK` 才能确认贴图识别通过。Fcitx 组合用例另查 `SNAPIN_OCR_FCITX_OK`。

## 交接维护

完成一轮后更新本页的版本、已实现功能、阻塞项和下一步，验收证据写入 [测试报告](testing/report.md)。变更计划时同步 [任务编号](PLAN.md)，不要把原型截图当成功能证据。构建产物与本地会话不会随 Git 同步。历史记录见 [变更日志](../CHANGELOG.md)。
