# Snapin 2.0.0 开发交接文档（致 Codex）

交接时间：2026-12-27 · 当前分支：`main`（未提交工作区改动，基于 `1.4.0` commit `2aad498`）
完整 2.0 架构与功能规范见 [docs/roadmap/v2.0/README.md](README.md)，跨版本清单见 [docs/PLAN.md](../../PLAN.md)。

---

## 1. 用户已拍板的核心需求与硬约束

1. **正式永久 UUID（用于上架 `extensions.gnome.org` / EGO）**：已锁定为 **`snapin@ivanbytex.github.io`**（已写入 `metadata.json`）。`settings-schema` 保持 `org.gnome.shell.extensions.snapin` 不变以无损继承 `1.x` 用户配置。
2. **移除 3 秒 / 5 秒倒数延时截图**：用户明确要求**彻底不要倒数 3、5 秒截图功能**（已从 `src/extension.ts`、`src/platform/panel.ts`、`stylesheet.css`、`tests/probe.js` 移除）。
3. **置顶贴图鼠标穿透（Click-Through）增强**：用户明确要求置顶贴图具备好用的鼠标穿透功能，**开启后自动变得足够透明以便点击后面内容，但仍保持清晰可读**，退出穿透恢复原透明度：
   - 已新增 GSettings 键 `click-through-opacity`（范围 `0.15`–`0.75`，默认 **`0.35`**）及首选项设置行；
   - 已在贴图悬停工具栏（`src/pin/toolbar.ts`）新增直达按钮 `Click Through  P`，并在聚焦贴图支持快捷键 **`P`** 一键开启，退出穿透（`Ctrl+Shift+F3` 或顶栏菜单）自动恢复原不透明度。
4. **EGO 官方上架合规红线**：
   - 严禁模块顶层可变全局状态（已移除 `src/extension.ts` 中的 `let lockStash` 与 `PinSnapshot`）；
   - 严禁在 EGO 上传包内夹带二进制 `schemas/gschemas.compiled`、未引用死文件（`core/index.js`）或大块机器生成 JS（已删除 `src/i18n/zh.ts` 与 `145 KB` `src/i18n/catalogs.ts`，改由纯 TS `.mo` 解析器 `parseMoCatalog` 直接读取标准 `locale/<lang>/LC_MESSAGES/snapin.mo`，EGO 包体降至 ~210 KiB，远低于 260 KiB 上限）；
   - 严禁 `Gio._promisify`、`eval`、`new Function`、`pkexec`、`console.log`、非 `.snapin-*` CSS 选择器与 `owner-changed` 剪贴板监听（均已由 `scripts/ego-audit.mjs` 自动拦截）。
5. **其他项目铁律（见 `AGENTS.md`）**：
   - 保持 `F1` 冻结拖拽、`F3` 直接贴图不污染剪贴板、系统 `Print` 不受影响、Fcitx 5 / IBus 预编辑安全、默认 100% 离线、零静默落盘；
   - 严禁擅自覆盖用户真实桌面的扩展目录或强制重启用户的 GNOME Shell；
   - 严禁擅自 `git push` 到 `origin`。

---

## 2. 已完成的 2.0 全部功能代码（`tsc --noEmit` 0 错误）

目前 `V20-01` ~ `V20-08` 全部核心功能源码均已落地在工作区中：

| 模块 | 状态 | 涉及文件 | 实现摘要 |
| --- | --- | --- | --- |
| **Stage 0 · V20-02 EGO 底座** | 代码完成 | `metadata.json`, `package.json`, `schemas/org.gnome.shell.extensions.snapin.gschema.xml`, `src/settings/model.ts`, `src/settings/migrate.ts`, `src/i18n/index.ts`, `src/platform/locale.ts`, `src/platform/shell-bridge.ts`, `scripts/catalog.mjs`, `scripts/package.mjs`, `scripts/ego-audit.mjs`, `scripts/migrate-local-uuid.sh`, `docs/release/ego-reviewer-notes.md`, `tests/session.sh`, `tests/core.test.mjs` | UUID 切至 `snapin@ivanbytex.github.io`、`version-name: 2.0.0`、`version: 30`；纯 TS `.mo` 解析器替代 `catalogs.ts`；移除 `lockStash`；新增 `migrateSettings()` 与 `probeShellCapabilities()` / 异步 `isScreencastBusAvailable()`；双轨打包 `package:github` & `package:ego`；20 项 `ego-audit.mjs` 规则 |
| **用户专项需求：移除延时截图 + 半透明鼠标穿透** | 代码完成 | `src/extension.ts`, `src/platform/panel.ts`, `src/pin/model.ts`, `src/pin/toolbar.ts`, `src/pin/manager.ts`, `src/platform/controls.ts`, `src/prefs.ts`, `stylesheet.css`, `tests/probe.js` | 移除 `startDelayed`/`countdown`；`clickThroughDisplayOpacity()`（默认 `0.35`，可调 `0.15–0.75`）；贴图悬停栏 `Click Through` 按钮 + `P` 快捷键 + 恢复自动还原原透明度 |
| **V20-01 · 非破坏性矢量图层栈 + 隐私烧录** | 代码完成 | `src/annotation/model.ts`, `src/pin/manager.ts`, `src/selection/view.ts`, `src/extension.ts` | `isPrivacyAnnotation()` / `partitionAnnotationsForCommit()` / `scaleAnnotations()`；贴图与剪贴板保留矢量层供 `E` 二次移动/改字/删除，同时把 `redact`/`mosaic`/`blur` 立即永久烧录进 `sanitizedBaseBytes`；右键支持 `Flatten Layers` |
| **V20-03 · 标注 2.0、取色 WCAG 与 `?` 速查** | 代码完成 | `src/capture/color.ts`, `src/annotation/model.ts`, `src/annotation/render.ts`, `src/helpers/render-worker.ts`, `src/selection/toolbar.ts`, `src/selection/view.ts`, `src/selection/cheatsheet.ts`, `src/prefs.ts`, `stylesheet.css` | 局部放大镜标注 `loupe`（预览 + `render-worker` 真像素缩放）；曲线贝塞尔 & 90° 折线箭头（带中点控制柄 `mid`）；`OKLCH` + `Shift+C` 双点 WCAG 2.1 对比度；选区单键工具热键（`V`/`1–9`/`M`/`U`/`S`，受 `single-key-tools` 控制）；`?` 交互快捷键速查层（选区 & 贴图） |
| **V20-04 · 贴图参考画板 2.0** | 代码完成 | `src/pin/diff.ts`, `src/pin/board.ts`, `src/pin/model.ts`, `src/pin/manager.ts`, `src/helpers/save-dialog.ts`, `src/platform/gnome50.ts`, `src/platform/panel.ts`, `src/extension.ts`, `stylesheet.css` | 屏幕外缘抽屉收纳 `M`（避开双屏中间接缝）+ 悬停预览；双图 A/B 卷帘比对 `D`（`←`/`→` 滑动 + `X` 切换 `Δ` 像素差异热力图）；`Alt+1/2/3/0` 贴图分组；GTK4 `openMode`/`rawMode` 显式导入/导出 `.snapin` 画板包 |
| **V20-05 & V20-07 · OCR 2.0 与滚动长图 2.0** | 代码完成 | `src/ocr/table.ts`, `src/ocr/ai.ts`, `src/helpers/ai-worker.ts`, `src/platform/ai.ts`, `src/selection/ocr-panel.ts`, `src/prefs.ts`, `src/scroll/model.ts`, `src/scroll/session.ts`, `src/extension.ts` | 纯 TS `parseTesseractTsv()` / `reconstructTableFromWords()` / `parseAlignedTextTable()` + OCR 面板 `Table TSV` 按钮；双重门禁 `ai-vision-enabled` + `[Local]/[Remote]` 徽章 + `AI LaTeX` 视觉模式（发送脱敏 PNG）；滚动长图 5 分块截尾抗闪烁 `rowMad` + `HorizontalScrollStitcher` 与 HUD `↕`/`↔` 横向切换 |
| **V20-06 · 原生 Wayland 区域短录屏** | 代码完成 | `src/screencast/model.ts`, `src/screencast/session.ts`, `src/helpers/screencast-worker.ts`, `src/extension.ts`, `src/prefs.ts` | 对接 `org.gnome.Shell.Screencast` 零常驻录制（最长 60s / `48 MiB` `$XDG_RUNTIME_DIR/snapin-rec/` tmpfs 隔离）；取消/锁屏/停用自动 `unlink` 零残留；支持 WebM 直出与可选 `ffmpeg` 双遍调色板 GIF / MP4 转码及首选项配置 |
| **V20-08 · `@snapin/core` 22 模块定型** | 代码完成 | `src/core/index.ts`, `scripts/ego-audit.mjs` | 22 份零 `gi://` 纯 TS 模块统一出口并全部纳入 `PORTABLE_CORE_MODULES` 零依赖审计 |

---

## 3. Codex 接手后的剩余收尾清单（按顺序执行）

以下 **6 步** 全部完成后，`Snapin 2.0.0 LTS` 即可达标发版：

### Step A · 补齐全部 8 份 `.po` 翻译词条（44 条新增 msgid）
目前 `pnpm typecheck` 会因 `scripts/catalog.mjs` 校验缺失翻译而报错（**恰好缺少 44 条新 2.0 词条**）。
请将以下 44 条英文源词条准确翻译并追加到全部 8 份目录（`po/zh_CN.po`, `po/zh_TW.po`, `po/ja.po`, `po/ko.po`, `po/de.po`, `po/fr.po`, `po/es.po`, `po/ru.po`），注意保留标点、`%1` 占位符及 `msgstr` 非空：
```
"A/B Wipe Compare", "AI LaTeX", "AI Vision Mode (LaTeX & Complex Tables)",
"Capture Shortcuts", "Click-Through Opacity", "Converting clip…",
"Copied table TSV", "Could not import this pin board file.", "Curved",
"Dock to Edge", "Elbow", "Export Pin Board (.snapin)", "Finalizing clip…",
"Flatten Layers", "Import Pin Board", "Layer order", "Local",
"Lock square, circle or 15° angle", "Loupe", "Max Recording Duration (s)",
"Nudge 1px / 10px / resize selection",
"Off by default. When explicitly clicked in OCR, sends the privacy-redacted crop to your configured model (local Ollama recommended).",
"Pin Shortcuts", "Record", "Record Clip", "Recording Format",
"Recording Frame Rate (FPS)", "Remote", "Save Recording",
"Screen recording could not be saved.",
"Screen recording could not start on this system.",
"Scroll right slowly, then finish", "Short Screen Recording",
"Single-Key Tool Shortcuts", "Snapin Board", "Stop & Save",
"Stop and Save", "Straight",
"Switch annotation tools with V, 1–9, M, U, S and press ? for the cheat sheet.",
"Table TSV", "Toggle vertical or horizontal scroll",
"Translucent opacity when click-through is enabled so windows behind stay clickable while the pin remains readable.",
"Undock Pin",
"Uses GNOME native Screencast on demand with zero background daemon. GIF and MP4 require optional ffmpeg."
```
验证命令：`pnpm typecheck`（必须 0 错误）。

### Step B · 编写 2.0 单元测试与 10,000 次 Fuzz 测试（`V20-09`）
1. 新增 `tests/v20.test.mjs` 覆盖：
   - `migrateSettings()`（v1 → v2 升级、损坏 JSON 自愈）；
   - `parseMoCatalog()`（8 语种真实 `.mo` 解析 + 畸形字节安全返回 `{}`）；
   - `clickThroughDisplayOpacity()`（默认 0.35、边界 0.15–0.75、已更透明时不反弹变亮）；
   - `partitionAnnotationsForCommit()` & `scaleAnnotations()`（隐私标注分离、非破坏矢量缩放）；
   - `loupe`、`curved` & `elbow` 箭头句柄/命中/移动/复制、`OKLCH` & `wcagContrastRatio()`；
   - `computePixelDiffRgba()`、`composeWipeRgba()`、`detectOuterDockEdge()`（双屏接缝不误触发收纳）、`dockedStripRect()`、`serializeBoardBundle()` / `parseBoardBundle()` & base64 往返；
   - `parseTesseractTsv()`、`reconstructTableFromWords()`、`parseAlignedTextTable()`、`isLocalAiEndpoint()` & Vision `buildChatPayload()`；
   - `HorizontalScrollStitcher`（横向合成 + 撤销）与 tile-trimmed 抗闪烁行匹配；
   - `screencast/model.ts`（`formatRecordingClock`、`buildFfmpegGifArgs`、`isSafeRuntimeBufferPath` 路径穿越防御）。
2. 新增 `tests/fuzz.test.mjs`（固定种子确定性 PRNG，对 `qr/decoder`、`parseTesseractTsv`、`parseBoardBundle`、`sanitizeJsonArrayString`、`formatExportFilename`、`parseMoCatalog`、`isSafeRuntimeBufferPath` 各跑 ≥ 10,000 次随机畸形输入，保证 0 未捕获异常）。
3. 核查 `tests/prefs-check.js`：补充校验新控件 `snapin-clickthrough-opacity`、`snapin-single-key-tools`、`snapin-ai-vision-enabled`、`snapin-screencast-format`。

### Step C · 扩展隔离 GNOME Shell 50.1 端到端集成测试（`SNAPIN_V20=1`）
在 `tests/probe.js` 中新增 `SNAPIN_V20=1` 套件（同步在 `tests/session.sh` 允许 `SNAPIN_V20=1` 拷贝必要 fixture），端到端验证：
- **半透明鼠标穿透**：聚焦贴图按 `P` → `clickThrough === true`、`actor.reactive === false`、`geom.opacity === 0.35`（半透明且清晰可见）；按 `Ctrl+Shift+F3` 恢复 → `clickThrough === false` 且 `geom.opacity` 还原为 `1.0`；
- **非破坏矢量栈 + 隐私不可逆烧录**：选区同时绘制 `rect`/`arrow` + `redact` 并 `F3` 贴图 → 按 `E` 二次编辑该贴图，确认历史栈中仅还原出 `rect`/`arrow`（`redact` 不在可编辑矢量列表中，且底图对应像素已永久烧黑），删除旧箭头并 `Apply` 成功；
- **标注 2.0**：单键 `8` 切换 `loupe`、`3` 切换 `arrow` + `curved`/`elbow`、取色 `Tab` 切至 `oklch`、`?` 打开与 `Esc` 关闭快捷键速查浮层；
- **贴图画板 2.0**：`M` 边缘停靠收纳生成 `snapin-pin-docked` 标签并点击展开、`Alt+1` 分组、两张贴图按 `D` 生成 A/B 卷帘比对贴图并按 `X` 切换像素差异热力图、`exportBoardJson()` → 清空 → `importBoardJson()` 完整还原；
- **滚动横向 `↔`**：`ScrollSession.toggleAxis()` 切换至横向并成功拼接；
- **无延时截图残留**：确认顶栏菜单无 `Capture in 3 s` / `Capture in 5 s`，确认 `ext.bindings.size === 5`（默认 `shortcut-record === ''` 不占全局键）。

### Step D · 全套严格自动化验收与双轨打包
按严格 `set -euo pipefail` 顺序执行全部检查（注意不要用 `| tee`，直接重定向日志避免 `dbus-run-session` 管道悬挂）：
```bash
pnpm typecheck
pnpm test
pnpm run test:fuzz
pnpm run package
pnpm run package:ego
pnpm run audit:ego
pnpm run bench:ocr
```
然后依次逐个运行全部隔离 GNOME Shell 50.1 会话套件（**禁止并发运行**）：
```bash
SNAPIN_V20=1 bash tests/session.sh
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
> **注意 `tests/release-verify.sh` 升级回退检查**：由于 UUID 从 `snapin@ivanbyte.local` 变更为 `snapin@ivanbytex.github.io`，`dist/v1.4.0/` 下是旧 UUID 包，`release-verify.sh` 会输出 `LIFECYCLE_ROLLBACK_SKIP (no prior archive in dist/)` 属于正常预期；请同时实测 `scripts/migrate-local-uuid.sh` 在临时 `XDG_DATA_HOME` 中的旧目录清理效果。
> **注意 EGO 包体上限**：`pnpm run package:ego` 要求 `dist/v2.0.0/snapin@ivanbytex.github.io.ego.zip` ≤ 260 KiB 且 `pnpm run audit:ego` 全部 20 项 `EGO_AUDIT_PASS`。

### Step E · 补齐 2.0 收官文档
1. 新增 `docs/MAINTENANCE.md`（`2.0.x` LTS 维护宪章、30 分钟年度 GNOME 新版本适配 SOP、永不做清单）；
2. 新增 `docs/roadmap/v2.0/desktop-adapter-spec.md`（`@snapin/core` 22 模块跨平台宿主契约）；
3. 同步更新 `README.md`、`README.zh-CN.md`（替换 UUID 为 `snapin@ivanbytex.github.io`，说明 EGO 安装 + 可选 `tesseract`/`ffmpeg` + 移除倒数延时截图）、`docs/guides/en.md`、`docs/guides/zh-CN.md`（补全 2.0 快捷键与半透明穿透说明）、`CHANGELOG.md`、`docs/PLAN.md`、`docs/STATUS.md`、`docs/testing/report.md` 及 `docs/testing/v2.0.0/verification.log`。

### Step F · 本地干净提交（不推远端）
确认 `git status -sb` 不含 `.work/`、`build/`、`dist/` 或私密文件后，在本地提交 `2.0.0`（不要执行 `git push`，除非用户明确指示）。
