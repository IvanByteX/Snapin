# Snapin 2.0 终局开发计划与 EGO 发行规范（LTS 封山大版本）

更新于 2026-12-27，基于 `1.4.0`（扩展版本 29，主线 `main`）基线制定。
[总开发计划](../../PLAN.md) · [当前进度与交接](../../STATUS.md) · [1.4 路线图](../v1.4/README.md) · [1.3 路线图](../v1.3/README.md) · [测试报告](../../testing/report.md)

---

## 1. 版本定位：终局大版本（Feature-Complete LTS）与边界宪章

`1.0` 至 `1.4` 已经建立起 GNOME Shell 46–50 Wayland 下完整的截图、11 类标注工具、悬浮贴图工作台、内存截图剪贴板、离线 Tesseract OCR、可选流式 AI 整理、离线二维码/条码识别、滚动长截图、精美相框导出以及 17 份零 `gi://` 可移植核心模块。

**`2.0` 是 Snapin 规划中的最后一个功能型大版本（Feature-Complete Capstone Release）。**
`2.0.0` 正式发布并上架 **GNOME Extensions 官网（`extensions.gnome.org`，简称 EGO）** 后，项目将正式转入 **长期维护模式（`2.0.x` LTS Maintenance Mode）**——后续仅接受缺陷修复、安全加固以及每年新 GNOME Shell 主版本（51、52…）的薄兼容层适配，不再进行大规模功能扩张。

因此，`2.0` 的设计必须同时回答三个核心命题：
1. **体验闭环无遗憾**：把 `1.x` 架构中仅剩的高频能力缺口（非破坏性二次改字/改箭头、放大镜局部标注、曲线/折线箭头、贴图边缘收纳与 A/B 卷帘比对、表格结构化提取与可选本地视觉公式识别、原生短片段录屏转 GIF/WebM、界面内 `?` 快捷键速查）一次性做透、做稳。
2. **一次通过 `extensions.gnome.org` 人工审核**：对标官方 [EGO Review Guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)，在打包结构、生命周期零残留、TypeScript 编译可读性、CSS 作用域、子进程管控与审核说明上做到零瑕疵。
3. **五年抗腐化（Zero-Rot Architecture）**：将 GNOME Shell 内部可变 API 彻底收敛进单一桥接层，固化 GSettings Schema，配齐模糊测试（Fuzzing）与多发行版容器矩阵，让未来每年适配新版 GNOME Shell 的工作量控制在 30 分钟与 30 行代码以内。

### 1.1 永久不可逾越的六条红线（Core Invariants）

无论在 `2.0` 还是后续 `2.0.x` 维护期，以下契约永不妥协：

1. **极速原生手感**：`F1` 冻结首帧可交互延迟保持 **P95 ≤ 50 ms**（虚拟双屏基线 ~17 ms），无闪白、无快门声、混合缩放双屏零跳变，`F3` 直接贴图绝不污染系统剪贴板，系统 `Print` 键原样保留。
2. **默认 100% 离线**：核心截图、标注、贴图、滚动拼接、二维码解码、离线 OCR 零网络请求；`src/` 严禁出现硬编码远程 URL；唯一联网能力严格隔离在按需短命子进程 `helpers/ai-worker.js` 中，默认关闭。
3. **零后台剪贴板监控**：严禁监听 `St.Clipboard` 的 `owner-changed` 信号；仅在用户主动按下 `F3` 时按需读取一次系统剪贴板；内部截图剪贴板（`Alt+F3`）仅记录 Snapin 自身确认截取的会话内图像。
4. **零静默落盘**：未经过用户显式点击「另存为 / 导出」并由 GTK4 文件对话框确认路径前，绝不向 `$HOME` 写入任何持久文件；录屏临时缓冲仅允许置于权限 `0700` 的内存文件系统 `$XDG_RUNTIME_DIR` 并在结束/取消/锁屏/停用时无条件销毁。
5. **隐私遮蔽不可逆**：凡使用实色遮挡（`redact`）、马赛克（`mosaic`）或平滑模糊（`blur`）覆盖的像素区域，一旦确认生成贴图、入队剪贴板或导出，底层原始敏感像素必须在内存中立即被不可逆销毁，绝不允许通过「二次编辑」重新揭开。
6. **输入法与无障碍友好**：完整兼容 Wayland 下 Fcitx 5 / IBus / Mozc / Hangul 预编辑与候选词选择，支持 9 种界面语言、100%–150% 大字体、高对比度与纯键盘全流程操作。

### 1.2 显式「永不做清单」（Anti-Goals & Feature Freeze Charter）

为防止 `2.0` 及维护期蜕变为臃肿难维护的软件，以下方向明确列入 **永久不做清单**：

- **不做** 内置图床上传、云账号体系、跨设备云同步或任何遥测统计（Telemetry）。
- **不做** 常驻后台守护进程（Daemon）或系统级剪贴板历史管理器。
- **不在扩展包内捆绑** 任何二进制可执行文件、WASM 大包或神经网络权重（扩展安装包严格控制在 **≤ 260 KiB** 纯文本 JS/CSS/Schema/PO/SVG）。
- **不做** 完整视频非线性剪辑器、音频混音台或摄像头画中画主播台（短录屏仅聚焦 5–60 秒无声技术演示片段与 GIF/WebM 直出）。
- **不申请** GNOME Shell `"unlock-dialog"` 锁屏会话运行权限（锁屏状态下扩展必须完整卸载内存）。

### 1.3 已拍板定型决策（2026-12-27 确认）

- **EGO 永久正式 UUID**：锁定为 **`snapin@ivanbytex.github.io`**（在 `2.0` Stage 0 切换 `metadata.json`，同时保持 `settings-schema` 为 `org.gnome.shell.extensions.snapin` 以无损继承 `1.x` 用户设置，并提供 `scripts/migrate-local-uuid.sh` 清理旧版 `snapin@ivanbyte.local` 本地测试目录）。
- **2.0 封山功能范围**：全量采纳本计划 **`V20-01` ~ `V20-09` 九大模块**（含原生 Wayland 区域短录屏转 GIF/WebM、非破坏矢量栈+隐私烧录、贴图边缘抽屉与 A/B 卷帘比对、表格结构化 OCR 与双门禁视觉公式模式等），`2.0.0` 发布后正式冻结大功能，转入 `2.0.x` 长期维护。

---

## 2. 全景架构 2.0 与五年抗腐化设计

```mermaid
flowchart TB
    subgraph Core["@snapin/core · 零 gi:// 纯 TypeScript 可移植核心（22 模块）"]
        C1["几何与选区<br/>geometry · selection/model · color"]
        C2["矢量标注与隐私分层<br/>annotation/model · loupe · curve"]
        C3["贴图画板与像素比对<br/>pin/model · pin/diff · pin/board"]
        C4["剪贴板与长图拼接<br/>clipboard/model · stitch · scroll/model"]
        C5["识别与导出引擎<br/>ocr/model · format · table · ai<br/>qr/decoder · export/model · frame"]
        C6["配置迁移与快捷键映射<br/>settings/model · settings/migrate · keymap"]
    end

    subgraph Bridge["GNOME Shell 单点兼容护盾（src/platform/）"]
        B1["shell-bridge.ts · compat.ts<br/>唯一允许访问 Meta / Shell / Main / Clutter 差异 API"]
        B2["process.ts · Cancellable 进程池<br/>disable() 同步强杀全部子进程与临时缓冲"]
    end

    subgraph UI["GNOME Shell 扩展交互层（St / Clutter）"]
        U1["SelectionSession · Toolbar · CheatSheet (?)"]
        U2["PinManager · EdgeDock · WipeCompare"]
        U3["ScrollSession (↕/↔) · ScreencastSession"]
        U4["ClipboardPanel · OcrPanel · QrPanel"]
    end

    subgraph Helpers["进程外短命工作进程（gjs -m helpers/*.js）"]
        H1["render-worker.js（Cairo 矢量/相框/放大镜合成）"]
        H2["text-dialog.js · save-dialog.js（GTK4 / IME / FileDialog）"]
        H3["qr-worker.js（离线条码解码）"]
        H4["screencast-worker.js（WebM -> GIF/MP4 转码与清理）"]
        H5["ai-worker.js（唯一联网进程 · 显式开关 + 点击触发）"]
    end

    Core --> Bridge
    Core --> UI
    Core --> Helpers
    Bridge --> UI
    UI --> Bridge
    Bridge --> Helpers
```

### 2.1 单点 Shell 桥接护盾（`src/platform/shell-bridge.ts`）

GNOME Shell 每年发布两个主版本（如 50 → 51 → 52），历史经验表明 90% 的扩展损坏源于业务视图代码散落调用了 `global.display`、`Meta.Cursor`、`Clutter.Grab`、`Main.layoutManager`、`St.Clipboard` 或 `Shell.Screenshot` 的内部签名。

`2.0` 将实施严格的架构门禁（由 `scripts/ego-audit.mjs` 自动拦截）：
- `src/selection/*`、`src/pin/*`、`src/scroll/*`、`src/screencast/*`、`src/clipboard/*` **禁止直接调用** `Meta.*`、`Shell.Screenshot` 或版本敏感的 Mutter 接口，统一通过 `src/platform/shell-bridge.ts` 暴露的稳定类型化接口访问。
- `probeShellCapabilities()` 在 `enable()` 时对可选视觉特性（如 `Clutter.DesaturateEffect`、`Meta.Cursor` 枚举、`org.gnome.Shell.Screencast` D-Bus 可用性）做非抛错能力探测；某项次要特性在未来 GNOME 新版变更时自动优雅降级，确保 `F1` 截图、`Enter` 复制与 `F3` 贴图主链路永不崩溃。

---

## 3. `extensions.gnome.org`（EGO）官方上架专项规范（重中之重）

EGO 采用 **自动化静态扫描 + GNOME 社区维护者逐行人工代码审查（Human Review）** 机制。结合当前 `1.4.0` 代码库现状与官方 [EGO Review Guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)，`2.0` 必须在打包与运行时层面完成以下 **10 项强制合规改造**：

### 3.1 当前代码库与 EGO 审核标准的差异整改清单

| 序号 | EGO 官方审核条款 | `1.4.0` 现状诊断 | `2.0` 强制整改方案 |
| --- | --- | --- | --- |
| **EGO-01** | **UUID 永久锁定与域名规范**：首次上传后 UUID 永不可改；禁用 `@gnome.org`，不建议使用 `.local` 伪域名 | 当前 `metadata.json` 为 `"uuid": "snapin@ivanbyte.local"` | **已拍板定型正式 UUID 为 `snapin@ivanbytex.github.io`**（Stage 0 切换）；保留 `settings-schema`（`org.gnome.shell.extensions.snapin`）不变以无损继承旧配置，并提供 `scripts/migrate-local-uuid.sh` 供早期 GitHub 手动安装用户一键清理旧目录 |
| **EGO-02** | **`disable()` 零内存残留红线**：扩展停用（含锁屏触发的自动 `disable()`）后不得在模块顶层全局变量保留业务数据或大块内存 | `src/extension.ts:69` 存在模块级全局变量 `let lockStash: PinSnapshot[] = []`，在锁屏 `disable()` 期间驻留贴图 `GLib.Bytes` 缓冲区 | **彻底移除模块级 `let lockStash`**，消灭全仓所有模块顶层可变状态！`disable()` 无条件释放 100% Actor、信号、定时器、子进程与图像内存；跨会话保留参考图的需求改由用户显式触发的「导出/导入 `.snapin` 画板包」（V20-04）承担，既符合 EGO 铁律又彻底杜绝锁屏内存驻留风险 |
| **EGO-03** | **禁止预编译二进制 Schema 与冗余机器生成大文件**：GNOME 44+ EGO 服务端自动编译 `.gschema.xml` 与 `.po`，人工审核员会逐个翻阅 ZIP 内全部 `.js` 文件 | 当前 ZIP 内包含二进制 `schemas/gschemas.compiled`、`locale/*.mo`，且 `i18n/catalogs.js` 为 `145 KB` 机器拼接的巨型 JS 字面量，极易被审核员判定为不可读生成代码 | 拆分为双产物构建：① **`pnpm run package:ego`**（EGO 专用纯净包）：使用 `gnome-extensions pack` 规范结构，**剔除 `gschemas.compiled`**，随包附带 `po/*.po` 与 `schemas/*.gschema.xml`；将手动语言覆盖词典改为结构清晰的静态 JSON 资源 `locale/override-catalogs.json`（按需异步/缓存读取，不再生成 145 KB `.js` 代码文件）；② **`pnpm run package:github`**（GitHub 离线直装包）：保留编译好的 `gschemas.compiled` 与 `.mo` 方便命令行离线解压即用 |
| **EGO-04** | **TypeScript 转译代码可读性规范**：允许 TS 开发，但上传的 `.js` 必须人类易读、零混淆、零打包器胶水、零 `__awaiter` 辅助函数，且 `url` 指向公开 TS 源码仓 | 当前 `tsc`（`target: ES2022`, `module: NodeNext`）已经是 1:1 多文件干净输出，但未保留关键可读格式且包含运行时未直接引用的 `core/index.js` 桶文件 | 编译后对 `build/**/*.js` 运行 Prettier 标准化排版，确保缩进清晰、无单行压缩；EGO 打包时自动剔除扩展运行时未引用的纯 SDK 出口文件（如 `core/index.js`），做到 **零死代码（Zero Dead Files）** |
| **EGO-05** | **`version` 与 `version-name` 机制**：EGO 每次上传会自动覆写整数 `"version"`（从 1 递增），版本展示依赖 `"version-name"` | 当前 `metadata.json` 同时含 `"version": 29` 与 `"version-name": "1.4.0"` | 运行时与测试脚本严禁硬编码依赖整数 `metadata.version`；EGO 包以 `"version-name": "2.0.0"` 为准，交由 EGO 平台管理整数 `version` |
| **EGO-06** | **`shell-version` 严禁预写未发布版本**：EGO 拒绝声明尚未进入 Beta 的未来 GNOME 版本号 | 当前声明 `["46", "47", "48", "49", "50"]`（合规） | 保持仅声明已正式发布或已进入官方 Beta 且实测通过的整数主版本（当前 `46`–`50`；待 GNOME 51 Beta 发布并容器实测通过后再发小版本追加 `"51"`） |
| **EGO-07** | **CSS 严格命名空间隔离**：`stylesheet.css` 严禁污染 Shell 全局类名（如 `.popup-menu`、`.panel-button`、`label`、`*`） | 当前类名均以 `.snapin-*` 开头，但缺少自动化门禁 | 在 `scripts/ego-audit.mjs` 中新增 CSS AST/选择器静态校验：强制 `stylesheet.css` 中 **100% 选择器必须以 `.snapin-` 开头** |
| **EGO-08** | **禁止污染全局原型（`Gio._promisify` 禁令）与禁止 `eval`**：全局调用 `Gio._promisify` 会篡改同进程其他扩展共享的 GJS 原型 | 当前 `src/platform/process.ts` 已采用纯净 `new Promise` 封装，未使用 `Gio._promisify` | 在 `scripts/ego-audit.mjs` 永久封禁 `Gio._promisify`、`eval(`、`new Function(`、`Mainloop`、`Lang`、`ByteArray` 等弃用或侵入式 API |
| **EGO-09** | **子进程与特权命令红线**：严禁调用 `pkexec`/`sudo`/`apt`，所有子进程必须在 `disable()` 时可取消、可强退，且在商店简介声明外部可选依赖 | 已用 `Gio.Cancellable` + `proc.force_exit()` 管理子进程 | 保持零特权命令；将 `screencast-worker` / `ffmpeg` 纳入同一套 `Extension` 级根 `Cancellable` 树，确保 `disable()` 瞬间回收所有在途进程与 `$XDG_RUNTIME_DIR/snapin-*` 临时文件；在 `metadata.json` / EGO 商店页面明确注明可选外部命令：`tesseract`（离线 OCR）与 `ffmpeg`（可选 GIF 转码） |
| **EGO-10** | **网络、截图与剪贴板敏感权限透明披露**：含 `gi://Soup`、`Shell.Screenshot`、`St.Clipboard` 的扩展是人工重点审查对象 | 代码已严格隔离，但缺乏面向 EGO 审核员的英文架构说明信 | 编写标准化英文审核说明 `docs/release/ego-reviewer-notes.md`，随每次 EGO 提交粘贴至 *Reviewer Notes* 栏，逐一说明：① 为何 GTK4 文本/保存对话框必须走 `gjs -m helpers/*.js` 独立子进程（Shell 主进程禁止加载 GTK4）；② `ai-worker.js` 默认完全关闭、无内置 API/URL、仅用户手动开启并点击时运行；③ 剪贴板无后台监听；④ 源码 1:1 复现构建命令 |

### 3.2 日志静默规范（Journal Hygiene）

EGO 审核员会检查启用、日常操作与停用扩展期间的 `journalctl /usr/bin/gnome-shell` 输出：
- 正式代码中 **零 `console.log` / `print` 常规日志**；仅在真正的不可恢复异常分支保留脱敏的 `console.error('[Snapin] ...')`（严禁打印文件路径、OCR 文本、剪贴板字节长度或 API Key）。

---

## 4. Snapin 2.0 核心功能模块详细设计（`V20-01` ~ `V20-09`）

### 任务总览与优先级矩阵

| 编号 | 优先级 | 模块名称 | 核心交付价值 |
| --- | --- | --- | --- |
| **V20-01** | **P0** | **非破坏性矢量标注图层栈与隐私遮蔽不可逆固化** | 贴图与剪贴板图片按 `E` 二次编辑时可自由移动、改色、改字、删除既有矢量标注；同时强制把 `redact`/`mosaic`/`blur` 永久烧录进底图，严防隐私还原 |
| **V20-02** | **P0** | **EGO 官方合规全面改造与双轨可复现打包** | 移除 `lockStash` 全局状态、重构 JSON 语言覆盖包、双轨构建 `package:ego` / `package:github`、强化 `ego-audit.mjs` 至 20 项规则并备齐英文审核说明 |
| **V20-03** | **P1** | **标注引擎 2.0 收官（局部放大镜 Loupe、曲线/折线箭头、文字双击重编、WCAG 对比度与单键热键）** | 新增 `2x–4x` 圆形放大镜引出标注、二次贝塞尔曲线箭头与正交折线箭头、既有文字双击改字、双点取色 WCAG 对比度检测、无冲突单键工具切换及 `?` 快捷键速查层 |
| **V20-04** | **P1** | **贴图参考画板 2.0（屏幕边缘收纳、双图 A/B 卷帘像素比对、分组标签与 `.snapin` 画板包导入导出）** | 贴图推至屏幕边缘自动折叠为 `6 px` 抽屉标签悬停即看；两张贴图一键开启 A/B 滑动卷帘与 `Δ` 像素差异高亮；`1/2/3` 分组显隐；显式导入/导出 `.snapin` 画板文件 |
| **V20-05** | **P1** | **OCR 与多模态理解 2.0（表格 TSV/CSV/Markdown 结构化还原、竖排中日文与双门禁本地视觉公式模式）** | 基于 Tesseract TSV 词框坐标纯算法聚类还原表格（直贴 Excel / Sheets / Markdown）；支持 `chi_sim_vert`/`jpn_vert`；新增默认关闭、双重显式授权的本地 Ollama / OpenAI 兼容视觉识图模式，一键将论文公式转为 $\LaTeX$ |
| **V20-06** | **P1** | **原生 Wayland 区域短录屏与高质量 GIF / WebM 直出** | 对接 GNOME Shell 原生 `org.gnome.Shell.Screencast` D-Bus 服务，零常驻进程录制 5–60 秒选区操作，外框穿透提示 + 实时时长 HUD，支持调色板优化 GIF 与 WebM 显式另存为 |
| **V20-07** | **P1** | **滚动长截图 2.0（固定顶底栏自动剥离、动态光标抗干扰与横向滚动 `↔`）** | 自动检测网页 Sticky 导航栏/底栏避免重复拼接；采用分块截尾均值（Trimmed-SAD）剔除闪烁光标与局部动图干扰；新增横向长图拼接模式 |
| **V20-08** | **P2** | **`@snapin/core` 2.0 定型与 `Snapin-Desktop` 跨平台接口冻结** | 将纯 TypeScript 可移植核心扩展并冻结为 22 个零 `gi://` 模块，输出完整类型契约与跨平台 Portal / ScreenCaptureKit / WGC 适配规范，保持扩展仓库纯粹精简 |
| **V20-09** | **P0** | **2.0 LTS 封山质量工程（10,000 次 Fuzz 测试、100 样本 OCR + 50 样本 QR 基准、多发行版矩阵与维护手册）** | 补齐解析器属性/模糊测试、200 轮高压浸泡零泄漏验收、Ubuntu 24.04–26.04 / Fedora / Arch 容器验证、无障碍键盘全覆盖及 `docs/MAINTENANCE.md` 五年维护手册 |

---

### 4.1 V20-01 · 非破坏性矢量标注图层栈与隐私遮蔽不可逆固化

#### 设计痛点
在 `1.x` 中，框选后添加箭头、步骤气泡和文字说明并按 `F3` 贴图后，所有标注都被扁平化烤死在 PNG 位图中。用户发现文字少打一个字或箭头偏了 10 px 时，按 `E` 无法修改原有标注。但若简单保存原始底图，又会导致被 `redact`（黑块）、`mosaic`（马赛克）或 `blur`（模糊）遮盖的密码/密钥在二次编辑时存在被移开泄露的安全隐患。

#### 双层安全图形架构（Two-Tier Sanitized Layer Model）
1. **标注严格分类（`src/annotation/model.ts`）**：
   - **不可逆隐私遮蔽层（`PrivacyMaskAnnotation`）**：`redact`、`mosaic`、`blur`。
   - **可编辑矢量标注层（`EditableVectorAnnotation`）**：`rect`、`ellipse`、`arrow`、`pen`、`highlighter`、`step`、`text`、`spotlight`、`measure`、`loupe`、`polyline`。
2. **提交时隐私即时烧录（Immediate Privacy Burn-In）**：
   - 当用户从选区或二次编辑器提交到 **贴图（`F3`）** 或 **内部剪贴板（`ClipHistory`）** 时：
     - 若含任何 `PrivacyMaskAnnotation`，立即通过 `render-worker` 将所有隐私遮蔽层 **永久合入干净底图字节 `sanitizedBaseBytes`**，并彻底丢弃原始快照引用与隐私标注对象。
     - 其余 `EditableVectorAnnotation[]`（深拷贝且坐标归一化为选区局部逻辑坐标）随 `sanitizedBaseBytes` 一并保存在内存 `PinItem.layers` / `ClipEntry.layers` 中；显示层渲染使用已合成预览纹理 `compositeBytes`。
   - 当用户按下 **`Enter` / `Ctrl+C`（写入系统剪贴板）** 或 **`Ctrl+S`（另存为 PNG/JPEG/WebP）** 时：
     - 始终输出 100% 标准扁平图像，绝不向外部应用泄露任何私有扩展块（如 PNG `tEXt` 图层元数据）。
3. **二次编辑无缝唤醒**：
   - 对贴图或内部剪贴板卡片按 `E` 时，编辑器加载 `sanitizedBaseBytes` 作为背景，并将 `EditableVectorAnnotation[]` 注入 `AnnotationHistory` 初始状态——用户可直接点选之前的箭头拖端点、双击已有文字改内容、按 `Del` 删除旧框，或右键贴图选择「合并全部图层（Flatten Layers）」手动固化。

---

### 4.2 V20-03 · 标注引擎 2.0 终极收官与零冲突快捷键体系

1. **局部放大镜标注（`loupe`，Magnifier Callout）**：
   - 技术文档与 UI 走查高频利器：在选区内点击/拖动创建圆形放大镜，支持切换倍率（`2×` / `3×` / `4×`），可通过圆心手柄移动采样源点，或拖出偏置引出圆（带细指示连线、双层高对比度描边与柔和投影），用于清晰放大按钮像素对齐、细小报错字样或图表细节。
   - 选区 Cairo 实时预览与 `render-worker.ts` 导出共用同一套裁剪放大矩阵，跨混合 DPI 双屏边缘零偏移。
2. **曲线箭头与正交折线箭头（`ArrowRouting`: `'straight' | 'curved' | 'elbow'`）**：
   - 在现有 `solid / dashed / double` 箭头样式基础上，为选中箭头新增 **中点控制柄（Midpoint Handle）**：
     - 默认直线；拖动中点控制柄平滑切换为 **二次贝塞尔曲线箭头（Curved Bezier Arrow）**，轻松绕过密集界面控件指向目标；
     - 工具栏或快捷键可切换为 **90° 正交折线箭头（Orthogonal Elbow Arrow）**，适合架构图与流程说明。
3. **既有文字标注双击直编 & 多段折线（`polyline`）**：
   - 双击画布上任意已有 `text` 标注（如同 `1.3` 双击 `step` 气泡），直接弹出预填原文本与胶囊开关状态的 `text-dialog`，确认后原地更新并记入一条撤销栈记录。
   - 新增轻量多段折线/闭合多边形框（点击落点、双击或 `Enter` 结束），方便圈选不规则表格行或折行代码。
4. **取色器进阶：`OKLCH` 格式与双点 WCAG 对比度检测**：
   - 取色器 `Tab` 循环扩展为 `HEX` → `RGB` → `HSL` → `OKLCH`（现代 CSS Color 4 标准）。
   - 取色模式下按 `Shift+左键`（或 `Shift+C`）锁定背景基准色，移动指针实时在放大镜底部显示前景色与基准色的 **WCAG 2.1 对比度比值及等级徽章**（如 `7.42:1 · AAA` / `3.10:1 · Fail`），纯 TypeScript 相对亮度公式实现（`src/capture/color.ts`）。
5. **100% 零冲突单键热键与 `?` 交互速查浮层（Cheat-Sheet Overlay）**：
   - 经过对 `src/selection/view.ts` 与 `src/pin/manager.ts` 现有按键表的全量交叉核对，已有单键 `R`（无选区时恢复上次选区）、`O`（OCR）、`Q`（扫码）、`B`（相框）、`C`（取色）、`[`/`]`（层级）全部保留，新增工具单键仅在 **已建立有效选区且未处于拖拽/弹窗输入** 时生效：

| 按键 | 选区标注态（已有选区 `w,h > 0`） | 聚焦贴图态（Focused Pin） |
| --- | --- | --- |
| `?`（`Shift+/`） | 打开/关闭当前语言快捷键速查浮层 | 打开/关闭贴图工作台快捷键速查浮层 |
| `V` | 切换为「选择 / 移动已有标注」指针模式 | — |
| `1` ~ `9` | 依次切换主工具栏第 1–9 项标注工具（矩形/椭圆/箭头/画笔/荧光笔/序号/文字/放大镜/标尺） | `1`：`100%` 原始缩放 · `2`：`200%` 缩放 · `Alt+1..3`：归入贴图分组 1–3 |
| `M` / `U` | `M`：马赛克/模糊切换 · `U`：实色遮挡（Redact） | `M`：贴靠/弹出最近屏幕边缘抽屉（Dock/Peek） |
| `S` | 聚光高亮（Spotlight） | —（`Ctrl+S` 另存为） |
| `D` | —（`Ctrl+D` 复制选中标注） | 与上一张可见贴图开启 **A/B 卷帘像素比对** |
| `R` | 无选区时恢复上次选区；有选区时 `Shift+R` 恢复上次选区 | 顺时针旋转 `90°` |
| `O` / `Q` / `B` / `C` | `O` 提取文字 · `Q` 扫码 · `B` 切换相框 · `C` 取色 | `O` 提取文字 · `Q` 扫码 · `T` 50% 透明 · `G` 灰度 · `L` 锁定 |

---

### 4.3 V20-04 · 贴图参考画板 2.0（边缘收纳、A/B 卷帘比对、分组与 `.snapin` 画板包）

1. **屏幕边缘磁吸抽屉（Edge Dock & Hover Peek）**：
   - 单屏笔记本用户的核心痛点是贴图常驻会挡住编辑器代码。
   - 在 `2.0` 中，将贴图继续向任意显示器外边缘推行超过阈值（或按 `M`），贴图即平滑收起至屏幕边缘，仅露出 `6 px × 72 px` 的圆角彩色把手条；**鼠标移入把手即自动滑出完整预览**，移出后自动缩回，点击把手则固定拖回桌面。
2. **双图 A/B 卷帘与 `Δ` 像素级差异高亮（Wipe & Pixel Diff Inspector）**：
   - 当屏幕上至少有 2 张可见贴图（或从 `Alt+F3` 剪贴板面板选中最近 2 张截图点击「卷帘对比」）：
     - 打开对比贴图视图，中央提供可左右（或上下）丝滑拖动的分割线（左侧显示图 A「修改前」，右侧显示图 B「修改后」），支持同步滚轮缩放与平移；
     - 按 `Delta`（`Δ` 按钮或 `X` 键）可叠加纯 TypeScript 计算的 **逐像素差异热力遮罩**（相同像素半透明灰阶化，发生 1 px 位移或色值变化的区域以高对比品红高亮），前端改样式、论文改排版核对一目了然。
3. **贴图分组工作区（Pin Groups `1 / 2 / 3`）**：
   - 每张贴图可标记为分组 `1`（蓝）、`2`（绿）、`3`（琥珀），顶栏指示器菜单与快捷键可按组一键显隐，多任务并行时无需反复关闭重建参考图。
4. **显式 `.snapin` 参考画板导入 / 导出（Explicit Board Bundle）**：
   - 在顶栏菜单与贴图右键菜单提供 **「导出当前贴图画板（`.snapin`）…」** 与 **「导入贴图画板…」**（均经 GTK4 `FileDialog` 由用户显式指定文件路径）。
   - 文件采用带 Magic Header 与 Schema 版本号（`{"format":"snapin-board","version":2,...}`）的自包含结构，打包当前贴图的已脱敏底图 `sanitizedBaseBytes`、坐标/缩放/透明度/分组几何信息与可编辑矢量层 `EditableVectorAnnotation[]`。
   - 严格校验导入上限（单文件 `≤ 32 MiB`，总解码像素遵守既有 `checkPinBudget` 预算，损坏或超限文件安全拒绝且不崩主进程）。

---

### 4.4 V20-05 · OCR 与多模态文档理解 2.0（表格 TSV/CSV、竖排中日文与双门禁视觉模式）

1. **纯算法表格结构化还原（`src/ocr/table.ts`）**：
   - 调用 `tesseract stdin stdout -l <lang> tsv` 同时获取文本与每个词块的精确边界框 `(left, top, width, height, conf)`（当本机 Tesseract 支持 TSV 时单次调用同时产出纯文本与坐标，零二次识别开销）。
   - `src/ocr/table.ts`（零 `gi://` 纯 TypeScript 模块）通过行基线投影聚类（Y-axis overlap clustering）与列间隙直方图对齐（Column gutter detection）自动判定选区是否包含二维表格：
     - 一旦检测到表格（`rows ≥ 2 && cols ≥ 2`），OCR 校对面板自动点亮 **「Markdown 表格」**、**「复制 TSV（直贴 Excel / Sheets）」** 与 **「导出 CSV」** 按钮！
2. **竖排中日韩排版支持**：
   - 自动探测本机是否安装 `chi_sim_vert`、`chi_tra_vert`、`jpn_vert` 语言包；若已安装，在 OCR 面板语言芯片栏提供「竖排」一键切换。
3. **双门禁可选「AI 视觉识图模式」（公式转 $\LaTeX$ / 复杂跨行表格 / 图表解析）**：
   - 针对 Tesseract 无法处理的 **复杂数学公式（积分、矩阵、多行方程组转 $\LaTeX$）** 与手写/合并单元格表格，在绝对严守隐私前提下扩展 `ai-worker.ts`：
   - **第一重门禁（设置显式独立开关）**：新增独立 GSettings 键 `ai-vision-enabled`（默认 `false`），与纯文本 `ai-enabled` 分离；设置页明确提示该开关允许在点击视觉按钮时向所选模型端点发送当前选区图像，并内置推荐本地离线配置模板（如 ` Ollama · http://127.0.0.1:11434/v1 · qwen2.5-vl / gemma3`）。
   - **第二重门禁（隐私先烧录 + 目标主机徽章确认）**：
     - 即便开启 `ai-vision-enabled`，按 `O` 打开 OCR 面板时 **依然零联网**；
     - 仅当用户主动点击面板上的视觉专用按钮（内置预设：**「公式转 LaTeX」**、**「复杂表格提取」**、**「代码/报错截图解析」**），且按钮旁清晰展示目标端点类型徽章（`[本地 127.0.0.1]` 或 `[远程 API]`）时，才将 **已烧录完所有 `redact`/`mosaic`/`blur` 遮挡后的扁平 PNG** 编码为 OpenAI 兼容 `image_url` 请求流式发往 `ai-worker.ts`，支持 `Esc` 毫秒级中断。

---

### 4.5 V20-06 · 原生 Wayland 区域短录屏与 GIF / WebM 直出

将 `1.2` 阶段预留的 `V12-10` 正式收官，严格采用 **GNOME 原生能力按需拉起、空闲零后台资源** 方案：

1. **阶段 0 先行原型与熔断标准（Kill-Criteria）**：
   - 正式合入主线前，先在隔离 GNOME Shell 50 与 Ubuntu 24.04（GNOME 46）验证 `org.gnome.Shell.Screencast`（`/org/gnome/Shell/Screencast` → `ScreencastArea`）D-Bus 接口在混合 DPI 双屏下的坐标映射、帧率与异常断开恢复。
   - **熔断红线**：若某精简发行版未编译 GNOME Screencast 服务，扩展启动时通过 D-Bus Name Owner 探测自动隐藏「录屏」按钮，绝不影响截图主功能。
2. **交互与生命周期**：
   - 在选区「更多 ▾」工具栏点击 **「区域录屏（Record GIF / WebM）」**：
     - 冻结遮罩退去，沿用经过 `ScrollSession` 验证的 **框外 2 px 穿透式警示红框（内部完全鼠标穿透可正常操作任意窗口）** + 框外悬浮迷你控制条（显示脉冲红点、`00:14 / 01:00` 计时、帧率标记、`停止并保存`、`取消`），同时 GNOME 顶栏系统级橙红录屏隐私指示灯同步亮起。
   - **严格资源预算**：单次最长 `60 秒`（可配置 `15 / 30 / 60 s`，默认 `30 s`），帧率 `15 fps`（GIF 默认）或 `30 fps`（WebM 默认）；在途缓冲文件仅写入 `$XDG_RUNTIME_DIR/snapin-rec-<uid>/`（权限 `0700` 的内存 tmpfs），体积达 `48 MiB` 上限时自动优雅停止并进入保存确认。
   - **零残留清理保证**：点击「取消」、按 `Esc`、锁屏（`sessionMode` 变更）、进入异常或调用 `disable()` 时，立即调用 `StopScreencast()`、强杀转码子进程并 `unlink` 删除 `$XDG_RUNTIME_DIR` 下的临时 WebM，保证磁盘与内存零残留。
3. **导出格式与编码分级**：
   - **WebM（VP8/VP9）**：由 GNOME Shell Screencast 原生直出，零额外依赖，点击「另存为」即刻流式落盘至用户指定位置。
   - **高质量 GIF（双遍调色板优化）与 MP4**：通过独立低优先级子进程 `helpers/screencast-worker.js` 检测本机 `ffmpeg`（采用 `fps=15,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer` 生成清晰小体积 GIF，实时回报转码进度百分比并支持 `Esc` 取消）；若本机未装 `ffmpeg`，保存面板自动默认选中原生 `WebM` 并温和提示安装 `ffmpeg` 可解锁 GIF 导出（与 `tesseract` 缺失提示体验完全一致）。

---

### 4.6 V20-07 · 滚动长截图 2.0 稳健收官

针对真实复杂网页、IDE 与终端滚动痛点对 `src/scroll/model.ts` 做纯算法升级：
1. **自动剥离固定顶栏与底栏（Sticky Header / Footer Auto-Trim）**：对比连续 3 帧顶部与底部静态不变像素带高度 $H_{\text{top}}, H_{\text{bot}}$，自动在中间拼接帧裁去网页悬浮导航栏与底部悬浮横幅，告别长图中每隔一屏出现一次重复顶栏的顽疾。
2. **分块截尾抗干扰匹配（Tile-Trimmed SAD Overlap Matching）**：将重叠候选带切分为水平子块，剔除误差最大的前 20% 离群子块（如闪烁的终端光标、右侧滚动条滑块、网页右下角小动图），大幅降低误报率。
3. **横向滚动拼接模式（`↕ 纵向` / `↔ 横向`）**：Scroll HUD 新增方向切换按钮，支持甘特图、宽表格、时序波形图与超长单行日志的横向滚动无缝拼接。

---

### 4.7 V20-08 · `@snapin/core` 2.0 定型与 `Snapin-Desktop` 跨平台接口冻结

为了保证当前仓库作为 EGO 官方 GNOME 扩展的纯粹与轻量，同时不浪费已积累的高质量纯算法资产：
1. **`src/core/index.ts` 扩展至 22 个零 `gi://` 模块并冻结公开签名**：
   - 新增纳入 `capture/color.ts`（HEX/RGB/HSL/OKLCH + WCAG 对比度）、`pin/diff.ts`（双图对齐与 RGBA 像素差异遮罩）、`pin/board.ts`（`.snapin` 画板包序列化与安全校验）、`ocr/table.ts`（TSV 词框二维表格还原）、`settings/migrate.ts`（v1 → v2 配置自愈迁移）。
2. **输出 `docs/roadmap/v2.0/desktop-adapter-spec.md` 跨平台适配契约**：
   - 明确独立仓库 `Snapin-Desktop`（面向 KDE Plasma、Hyprland/Sway `xdg-desktop-portal` + `ext-image-copy-capture-v1`、X11、Ubuntu 22.04、macOS `ScreenCaptureKit`、Windows `Windows.Graphics.Capture`）如何以 Git Submodule 或内部包形式直接消费 `@snapin/core` 与 `po/*.po`，定义标准 `PlatformCaptureProvider`、`PlatformPinWindow`、`PlatformOcrRunner` 三个宿主接口，使本仓库无需混入任何 Electron / Tauri / Rust / C++ 编译链。

---

## 5. GSettings 2.0 终版 Schema 规划与向前兼容契约

`2.0` 之后 GSettings Schema 将进入长期冻结（`schema-version = 2`），保证 `1.0` ~ `1.4` 老用户覆盖升级零报错、零丢配置：

| 新增 / 演进键名 | 类型 | 默认值 | 值域 / 说明 |
| --- | --- | --- | --- |
| `schema-version` | `i` | `2` | 配置结构版本号；启动时由幂等纯函数 `migrateSettings()` 自检，自动修复损坏 JSON 字符串键，永不抛异常 |
| `shortcut-record` | `s` | `''`（默认空，可按需绑定如 `<Shift>F1`） | 直接发起区域短录屏快捷键（默认留空，不额外占用系统全局按键，可从选区工具栏或顶栏菜单随时进入） |
| `ai-vision-enabled` | `b` | `false` | 独立控制是否允许在 OCR 面板展示并手动触发「AI 视觉识图（发送已脱敏选区图像）」 |
| `screencast-max-seconds` | `i` | `30` | `10` ~ `60` 秒；短录屏自动封顶时长 |
| `screencast-fps` | `i` | `15` | `10` / `15` / `24` / `30`；录屏目标帧率 |
| `screencast-format` | `s` | `'webm'` | `'webm'` \| `'gif'` \| `'mp4'`；录屏默认另存为格式（无 `ffmpeg` 时自动回退 `'webm'`） |
| `single-key-tools` | `b` | `true` | 选区内启用单键切换标注工具（`V` / `1–9` / `M` / `U` / `S` / `?`），可在首选项一键关闭 |

> **向后兼容铁律**：`1.0`–`1.4` 已发布的全部 26 项既有 GSettings 键名、类型和默认值 **100% 保持不变**；降级回退至 `1.4.0` 时旧版忽略未知或保留默认行为，确保 `tests/release-verify.sh` 双向升降级测试无缝通过。

---

## 6. 分阶段开发里程碑与推进顺序

严格遵循「先清实机与合规地基、再做高风险隔离原型、后合入核心功能、最后封山高压验收」的工程顺序：

```mermaid
flowchart LR
    S0["Stage 0 · 地基与原型<br/>EGO 合规改造 + Screencast 原型"] --> A1["2.0.0-alpha.1<br/>V20-01 非破坏矢量栈<br/>+ 隐私即时烧录"]
    A1 --> A2["2.0.0-alpha.2<br/>V20-03 放大镜 Loupe<br/>曲线箭头 + WCAG + ? 速查"]
    A2 --> A3["2.0.0-alpha.3<br/>V20-04 贴图边缘收纳<br/>A/B 卷帘比对 + .snapin 画板"]
    A3 --> A4["2.0.0-alpha.4<br/>V20-05 表格 TSV/CSV 还原<br/>+ 双门禁视觉公式 & V20-07 横向长图"]
    A4 --> B1["2.0.0-beta.1<br/>V20-06 区域短录屏 GIF/WebM<br/>+ V20-08 @snapin/core 冻结"]
    B1 --> RC["2.0.0-rc.1 → 2.0.0 LTS<br/>10,000 次 Fuzz + 200 轮浸泡<br/>双屏实机 + EGO 正式提审"]
```

### 各阶段准出条件（Exit Gates）

1. **Stage 0（EGO 架构清障 + 1.4 实机收口 + Screencast 最小原型）**：
   - 完成 **V20-02**：移除 `lockStash` 模块全局变量、落地 `locale/override-catalogs.json`、收敛 `src/platform/shell-bridge.ts`、跑通 `pnpm run package:ego`（调用 `gnome-extensions pack` 校验）与 20 项 `pnpm run audit:ego` 规则。
   - 在独立分支验证 `org.gnome.Shell.Screencast` 区域录制、`$XDG_RUNTIME_DIR` 临时缓冲自动清理与 `ffmpeg` GIF 调色板转码耗时/内存曲线。
2. **`2.0.0-alpha.1`（非破坏性图层栈）**：
   - 交付 **V20-01**；单测与隔离 GNOME 会话验证：① 贴图按 `E` 可移动/修改/删除先前绘制的箭头与文字；② 先画 `redact`/`mosaic`/`blur` 贴图再按 `E`，遮挡区域已成为不可逆底图像素，无法被选中、移开或撤销。
3. **`2.0.0-alpha.2`（标注引擎 2.0 收官与快捷键速查）**：
   - 交付 **V20-03**；验证 `loupe` 放大镜预览与 Cairo 导出像素一致、曲线/折线箭头控制柄撤销重做、文字双击重编、`OKLCH` + WCAG 对比度计算以及 `?` 9 语种速查浮层在大字体下的排版。
4. **`2.0.0-alpha.3`（贴图参考画板 2.0）**：
   - 交付 **V20-04**；验证多屏边界处屏幕外缘收纳（避免误吸附在双屏中间拼接缝！只在物理桌面外围边界触发收纳）、双图 A/B 卷帘拖动与 `Δ` 像素差异遮罩、`1/2/3` 分组显隐，以及 `.snapin` 画板包导出/损坏包防御导入。
5. **`2.0.0-alpha.4`（表格 OCR、双门禁视觉识图与长图 2.0）**：
   - 交付 **V20-05** 与 **V20-07**；验证合成多列表格截图输出标准 Markdown Table 与 TSV、视觉模式双重开关与遮挡先烧录验证、长截图 Sticky 导航栏自动剥离及横向滚动拼接。
6. **`2.0.0-beta.1`（区域短录屏与核心包定型）**：
   - 交付 **V20-06** 与 **V20-08**；覆盖录屏正常保存 WebM/GIF、无 `ffmpeg` 自动回退、录制途中按 `Esc` / 锁屏 / 热停用扩展时临时文件 100% 清理零残留，冻结 `src/core/index.ts` 22 模块类型文档。
7. **`2.0.0-rc.1` → `2.0.0 LTS`（封山验收与 EGO 正式上架）**：
   - 完成 **V20-09** 全部封山门禁，生成确定性（Reproducible）`package:ego` 与 `package:github` 双产物及 SHA-256 清单，按 `docs/release/ego-reviewer-notes.md` 提交 `extensions.gnome.org` 审核。

---

## 7. 2.0 LTS 封山质量门禁与量化指标

作为最后一个功能大版本，`2.0.0` 必须全部通过以下量化硬指标方可发布：

| 验收维度 | 量化门禁标准 |
| --- | --- |
| **性能基线不退化** | 双屏（`1920×1080@100%` + `3840×2160@150%`）30 次预热采样：`F1` 首帧就绪中位数 **≤ 25 ms**、P95 **≤ 50 ms**；`1200×900` 复制 P95 **≤ 60 ms**；1080p `F3` 贴图首帧 P95 **≤ 40 ms** |
| **扩展包体积上限** | EGO 上传 ZIP 解压后纯文本源码清晰可读，压缩包体积 **≤ 260 KiB**（零二进制可执行文件、零 `gschemas.compiled`、零未引用死文件） |
| **内存与句柄浸泡（200 轮）** | 连续执行 `100 次截图取消 + 50 次矢量贴图二次编辑关闭 + 30 次剪贴板拼接/比对 + 20 次长图/录屏中断`：`idleClean: true`（零残留计时器、零残留信号、零僵尸子进程、`$XDG_RUNTIME_DIR/snapin-*` 零残留文件），RSS 无持续增长 |
| **Fuzz / 属性鲁棒性测试** | `tests/fuzz.test.mjs` 对 QR 解码器、表格 TSV 聚类器、`.snapin` 画板包解析器、文件名模板净化器、GSettings JSON 反序列化器与 `stdio` 帧协议各跑 **10,000 次随机畸形输入**，0 未捕获异常、0 死循环 |
| **识别准确率基准** | 离线 OCR 扩展至 **100 样本基准集**（含新增 20 张二维表格 + 20 张多语排版），中英 CER ≤ 3%、表格行列结构还原准确率 ≥ 95%；离线 QR / 一维码 **50 样本基准集**（含旋转/反白/污损 RS 纠错）解码通过率 ≥ 96% |
| **多语言与无障碍** | 全部 9 种语言（`en` + 8 份 `.po`）词条 100% 完整、占位符零偏差；在 `1.0x`–`1.5x` 大字体及高对比度主题下通过 GTK4 首选项与 Shell 浮层零截断检查；所有主流程支持纯键盘操作与无障碍名称（`accessible_name`） |
| **EGO 自动化静态审计** | `pnpm run audit:ego` 全部 20 项检查（UUID、Schema、零顶层可变状态、零 `Gio._promisify`、零 `eval`、CSS `.snapin-*` 作用域、零 `owner-changed`、网络隔离、核心模块零 `gi://`、ZIP 纯净度）100% `PASS` |
| **跨发行版与升降级兼容** | GitHub Actions 容器矩阵覆盖 **Ubuntu 24.04（GNOME 46）**、**Ubuntu 26.04（GNOME 50）**、**Fedora（最新稳定版）**；`1.4.0 ↔ 2.0.0` 双向覆盖升级、降级回退与运行中热卸载全部通过 |

---

## 8. `2.0.x` 长期维护模式（Post-2.0 LTS Playbook）

`2.0.0` 发布后，将在仓库根目录同步落盘 `docs/MAINTENANCE.md`，确立极低心智负担的长期维护机制：

1. **版本准入规则**：
   - `2.0.1`, `2.0.2`… **仅合入三类改动**：① 实机崩溃 / Wayland 合成器边缘 Bug / 内存与资源泄漏修复；② 新版 GNOME Shell（如 GNOME 51、52）发布前的 `src/platform/shell-bridge.ts` 兼容适配与 `metadata.json` `shell-version` 扩充；③ 翻译词条勘误与安全加固。
   - 新功能请求统一礼貌引导至 `1.2`「永不做清单」或独立跨平台衍生项目，保护核心代码永不腐化。
2. **每年新版 GNOME Shell 30 分钟标准适配流程**：
   - 第 1 步：在 Fedora Rawhide / GNOME OS Nightly 容器中拉取新版 `@girs/gnome-shell` 类型并运行 `pnpm typecheck`。
   - 第 2 步：若 Mutter / Clutter / St 发生签名微调，**仅在 `src/platform/shell-bridge.ts` 与 `src/platform/compat.ts` 增加版本分支或能力探测**（不动 22 个核心模块与上层视图）。
   - 第 3 步：跑通全套无头 Mutter Wayland 集成会话套件与 `pnpm run audit:ego`。
   - 第 4 步：在 `metadata.json` 的 `shell-version` 数组追加新主版本号，`pnpm run package:ego` 产出新包并一键上传 `extensions.gnome.org`。
