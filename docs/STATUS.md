# Snapin 当前进度与交接

更新于 2026-12-27，适用于 1.1.0-alpha.6（扩展版本 15）。[开发计划](PLAN.md) · [验收记录](testing/report.md) · [使用手册](guides/zh-CN.md) · [构建与测试](../CONTRIBUTING.md)

## 从这里接手

开发分支为 `feature/ocr`，稳定基线为 `main` 的 1.0.4。先核对本地改动和三个版本，再决定测试对象。以下命令只读取状态。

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

## 本轮验证

T08 与多语言适配已实现。2026-12-27 通过 `pnpm typecheck`（校验全部 8 份 `.po` 词条与占位符）、34 项单测及一次针对重复选区、空白处全屏选取与 `en`/`zh_CN`/`ja` 首选项（含 `jpn+eng` 偏好读写）的 [隔离验证](testing/v1.1.0-alpha.6/verification.log)。本轮按精简原则未重跑全套回归、OCR 引擎或发布基准。当前工作区与用户扩展目录均为 `1.1.0-alpha.6`（15），当前实机运行会话仍报 `1.1.0-alpha.4`（13），待用户自行重新登录或重启后生效。后续打包完成后可直接覆盖安装到用户扩展目录，但仍由用户自行重启会话。

## 下一步

优先按 [开发计划](PLAN.md) 推进实体桌面验证（T01），或按需继续 **T09 滚动长截图原型** / **T10 OCR 段落整理**。T02 样本集、T03 多轮压力验证和 T05 无障碍/手抖细检仍待发布验收。以下为 T01 待确认的实体桌面行为。仅使用专用测试图，注意系统剪贴板历史。不要发布真实桌面、个人目录或识别正文。

- [ ] 如需实机验证，先安装 `dist/v1.1.0-alpha.6/snapin@ivanbyte.local.shell-extension.zip` 并由用户自行注销重新登录，核实新会话运行 alpha.6（15）。记录 GNOME、Wayland、显示器实际位置和缩放。参考布局为左侧 4K 150% 主屏、右侧 1080p 100% 副屏。
- [ ] 用测试窗口验证单击、自由拖动、反向框选、跨屏和空洞，以及 F1 后按 `R` 或点击按钮重复上次选区。按 F3 后核对图片、剪贴板和下一次 F1 隐藏贴图。核对系统 Print。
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
SNAPIN_OCR=1 bash tests/session.sh
SNAPIN_OCR=1 SNAPIN_FCITX=1 SNAPIN_REVERSED=1 bash tests/session.sh
bash tests/release-verify.sh
```

引擎先查 PATH，再查用户数据目录的 `snapin/ocr/tesseract`。若使用本地独立引擎，运行上述 OCR 测试前设置 `export SNAPIN_TEST_OCR_RUNTIME="${XDG_DATA_HOME:-$HOME/.local/share}/snapin/ocr"`，确保该目录内有可执行的 tesseract 和语言包。隔离会话会更换 HOME。缺依赖测试应看到 `SNAPIN_OCR_MISSING_OK`，只有看到 `SNAPIN_PIN_OCR_OK` 才能确认贴图识别通过。Fcitx 组合用例另查 `SNAPIN_OCR_FCITX_OK`。

## 交接维护

完成一轮后更新本页的版本、已实现功能、阻塞项和下一步，验收证据写入 [测试报告](testing/report.md)。变更计划时同步 [任务编号](PLAN.md)，不要把原型截图当成功能证据。构建产物与本地会话不会随 Git 同步。历史记录见 [变更日志](../CHANGELOG.md)。
