# Snapin 开发计划 · Development Plan

**目标平台 / Target**　Ubuntu 26.04 LTS · GNOME Shell 50 · Wayland  
**状态 / Status**　设计阶段，尚未实现 / Planning only, no implementation yet  
**首个交付 / First delivery**　F1 框选并复制，Esc 无痕取消 / F1 to capture and copy, Esc to cancel

按下 F1 时，桌面应当原地冻结。框选论文中的公式，按 Enter 复制，再按 F3 把公式贴到代码旁边。拖到另一块屏幕时，贴图保持宽高比，鼠标仍抓住原来的位置。这条使用路径决定开发顺序。

Press F1 to freeze the desktop in place. Select an equation, press Enter to copy it, then F3 to pin it beside the code. Dragging the pin between displays should preserve its aspect ratio and the point under the pointer. This workflow drives the milestone order.

## 1. 交付顺序 · Release roadmap

| 版本 | 可交付成果 / Deliverable | 进入下一阶段的条件 / Exit gate |
|---|---|---|
| v0.1 | 双语原生截图 / Bilingual native capture | 双屏不跳变、裁剪准确、能退出 / Stable framing, accurate crop, clean exit |
| v0.2 | 剪贴板贴图 / Clipboard pins | F1 → Enter → F3 可重复，锁屏隐藏 / Repeatable workflow, hidden on lock |
| v0.3 | 标注与导出 / Annotation and export | 中文输入无误触，复制与保存一致 / IME-safe editing, matching outputs |
| v0.4 | 设置与交互完善 / Preferences and polish | 双语切换、快捷键冲突及配置恢复通过 / Language, conflicts and reset verified |
| v1.0 | 稳定版 / Stable release | 性能、隐私、安装升级和回退通过 / Performance, privacy and lifecycle checks pass |

每个版本独立打包。上一版的验收用例自动纳入下一版回归测试。所有复选框表示待办事项，只有记录了测试环境、实际结果和证据后才能勾选。

Package each milestone independently. Carry earlier tests forward. Check an item only after recording the environment, actual result and evidence.

## 2. 目标机器与测试基线 · Reference setup

| 显示器 / Display | 接口 | 物理像素 / Physical | 缩放 / Scale | 逻辑区域 / Logical bounds |
|---|---|---|---|---|
| 左侧副屏 / Left | HDMI-2 | 1920 × 1080 | 100% | [0,1920) × [0,1080) |
| 右侧主屏 / Right | DP-4 | 3840 × 2160 | 150% | [1920,4480) × [0,1440) |

本机核对基线为 GNOME Shell 50.1、RTX 5070 Ti、Wayland、Fcitx 5 拼音。当前桌面逻辑边界为 4480 × 1440。左下方 1920 × 360 的区域没有显示器。旧工具曾返回 6720 × 2160 的合成纹理，这只是测试样例。每次捕获都要读取实际几何信息、纹理尺寸与返回的缩放值。

The reference machine runs GNOME Shell 50.1 on Wayland with an RTX 5070 Ti and Fcitx 5 Pinyin. The logical desktop is 4480 × 1440 with an uncovered 1920 × 360 area at bottom left. A previous capture produced a 6720 × 2160 texture. Read live geometry, texture dimensions and capture scale on every invocation.

**第一版边界 / Initial scope**　只支持 GNOME 50 普通桌面会话。保留系统 Print 快捷键。默认只复制，除非主动保存，否则不落盘。暂缓 OCR、翻译、滚动截图、云同步和跨桌面移植。

Target normal GNOME 50 sessions. Preserve Print. Copy by default and write files only on explicit save. Defer OCR, translation, scrolling capture, cloud sync and other desktops.

## 3. 架构与工程约定 · Architecture and conventions

TypeScript 编译为 GJS 可加载的 ES 模块。运行时使用 GNOME Shell 自带的 GJS、St、Clutter、Gio。设置界面由独立的 GTK4 / Libadwaita 首选项进程承载。Node.js 只用于构建和测试。Shell 主进程中不导入 GTK 窗口组件，不做同步文件写入或大图逐像素循环。

Compile TypeScript to GJS ES modules. Use St, Clutter and Gio in Shell. Keep GTK4 and Libadwaita in the separate preferences process. Node.js is a build and test dependency only. Keep GTK windows, synchronous file writes and large pixel loops out of Shell.

| 目录 / Path | 职责 / Responsibility |
|---|---|
| `src/extension.ts` | 注册快捷键、生命周期、资源清理 / Keybindings, lifecycle, cleanup |
| `src/platform/gnome50.ts` | 封装截图、输入抓取、图层和剪贴板 / Isolate Shell-specific APIs |
| `src/capture/` | 屏幕快照、选区映射、裁剪 / Snapshot, geometry, crop |
| `src/selection/` | 遮罩、选框、八个控制点 / Mask, selection, resize handles |
| `src/pin/` | 贴图、焦点、跨屏拖动、缩放 / Pins, focus, drag and zoom |
| `src/annotation/` | 标注对象、撤销栈、合成 / Objects, undo stack, compositing |
| `src/prefs.ts` · `schemas/` | 设置界面、GSettings 默认值和迁移 / Preferences, defaults, migrations |
| `po/` · `src/i18n/` | 英文源字符串、简中翻译、语言选择 / Catalogs and locale selection |
| `tests/` · `scripts/` | 几何单测、集成测试、打包与回退 / Tests, packaging, rollback |
| `README.md` · `README.zh-CN.md` | 英文与中文安装、快捷键、排障 / Bilingual user guides |

**会话状态 / Session state**　Idle → Capturing → Selecting → Editing（可选 / optional）→ Exporting → Idle。贴图独立于截图会话。只允许一个活动选区。取消、锁屏、显示器变化、异常和禁用都进入统一清理路径。用会话编号丢弃已取消任务的异步结果。

Pins live independently. Allow one selection at a time. Cancel, lock, monitor changes, errors and disable all share one cleanup path. Discard stale asynchronous results using a session ID.

### 双语规范 · Localization contract

- [ ] 从第一次提交起，用英文标识符和英文源字符串，建立 `po/snapin.pot`、`po/zh_CN.po`、`po/LINGUAS` 和 `po/POTFILES.in`。构建时生成 `locale/zh_CN/LC_MESSAGES/snapin.mo`。  
  Use English identifiers and source strings. Extract messages and compile the Simplified Chinese catalog from the first build.
- [ ] v0.1 支持跟随系统、简体中文、English 三种模式，先通过 GSettings 的 `language` 键选择 `system`、`zh_CN`、`en`，v0.4 增加设置界面。  
  Provide all three language modes through GSettings in v0.1 and expose them in the preferences UI in v0.4.
- [ ] 跟随系统使用扩展 Gettext 域。手动切换时用同一份 PO 在构建阶段生成的扩展内翻译表，英文直接回退到源文。禁止修改 GNOME Shell 进程的全局语言环境。  
  Use extension Gettext for system mode and an extension-local lookup generated from the same PO for overrides. Never change the Shell process locale.
- [ ] 工具提示、菜单、通知、错误、无障碍标签和帮助均可翻译。禁止拼接半句。校验占位符，检查漏译、截断、中文字体回退和快捷键显示。  
  Translate tooltips, menus, notifications, errors, accessibility labels and help. Validate placeholders, fallback fonts and layout in both languages.

| 中文 | English | 中文 | English |
|---|---|---|---|
| 截图 | Capture | 贴图置顶 | Pin to Screen |
| 复制 | Copy | 另存为 | Save As |
| 取消 | Cancel | 隐藏所有贴图 | Hide All Pins |
| 恢复原始大小 | Reset Zoom | 鼠标穿透 | Click Through |
| 剪贴板中没有图片 | No image on the clipboard | 快捷键已被占用 | Shortcut already in use |

## 4. v0.1 — 原生截图 · Native capture

**优先验证 / First experiment**　先在嵌套会话中实现 F1 冻结和 Esc 退出，然后在目标双屏实机验证。冻结前后对比同一条窗口边缘。如果画面放大、错位或闪白，暂停工具栏开发，先修复捕获路径。

Start with F1 freeze and Esc release in a nested session, then repeat on the physical displays. Compare the same window edge before and after capture. Resolve zoom, offset or white flash before building the toolbar.

### 任务 · Tasks

- [ ] **01** 初始化 `metadata.json`、`extension.js` 构建入口、样式表、设置 schema、翻译和测试脚本。扩展 UUID 在首个安装包前固定。  
  Initialize metadata, compiled entry point, CSS, schemas, translations and tests. Freeze the extension UUID before the first install.
- [ ] **02** 在普通会话注册 F1，仅在截图期间截获鼠标和键盘。按键冲突时显示双语提示，保留用户已有绑定。  
  Register F1 in normal sessions. Grab input only during selection. Report conflicts without overwriting shortcuts.
- [ ] **03** 用 `Shell.Screenshot.screenshot_stage_to_content()` 取得内容与 scale，先捕获再显示遮罩。冻结阶段避免整屏 PNG 编解码、临时文件、闪白动画和快门音。  
  Capture the stage before showing the overlay. Reuse the returned content and scale. Avoid full-screen PNG round trips, temporary files, flash and shutter sound.
- [ ] **04** 采用 Shell 内部图层绘制遮罩，支持任意方向框选、移动、八点调整、方向键微调。尺寸标签区分逻辑尺寸和导出像素。  
  Build the overlay in Shell coordinates. Support reverse drags, movement, eight handles and one-unit nudges. Distinguish logical and exported sizes.
- [ ] **05** Enter 或 Ctrl+C 调用 `Shell.Screenshot.composite_to_stream()`，仅编码选区。通过 `St.Clipboard` 写入 `image/png`，复制后立即释放整屏引用。  
  Encode the selected region into a memory stream, copy the PNG, then release full-stage references.
- [ ] **06** Esc 取消不改变剪贴板。重复 F1 不叠加遮罩。捕获失败时释放输入抓取，恢复光标，并显示双语错误。  
  Preserve the clipboard on cancel. Prevent nested overlays. Recover input and cursor on every failure.

### 坐标契约 · Coordinate contract

所有交互使用逻辑坐标。截图纹理采用捕获时的 scale。显示器物理像素仅用于独立校验或未来原生分辨率导出。禁止根据主屏缩放猜测整张纹理的比例。若返回的纹理尺寸与逻辑范围和 scale 明显不符，取消操作并记录几何数据。

Use logical units for interaction and the returned scale for the captured texture. Keep monitor-native pixels separate. Abort with a geometry diagnostic if the captured dimensions disagree with the returned transform.

以下为规划中的纯函数，坐标采用左闭右开区间。先规范拖动方向，再分别转换两条边，共用同一套舍入规则，最后夹紧到纹理边界。

The planned pure function normalizes drag direction, maps both edges with consistent rounding and clamps to the texture bounds. Rectangles use half-open intervals.

```ts
function mapAxis(a: number, b: number, origin: number, scale: number, limit: number) {
    const pixel = (v: number) =>
        Math.max(0, Math.min(limit, Math.round((v - origin) * scale)));
    const start = pixel(Math.min(a, b));
    const end = pixel(Math.max(a, b));
    return { start, length: end - start };
}
```

对 X、Y 各调用一次。拒绝零面积和完全落在屏幕空洞的选区。跨越空洞时保留矩形，空白区域透明填充。默认按捕获纹理像素导出，100% 屏上的区域可能比物理像素更多，不宣称新增细节。

Map X and Y independently. Reject empty selections and selections entirely outside all monitors. Make gaps transparent in a valid rectangular crop. Export captured texture pixels by default. Upsampling the 100% monitor adds no physical detail.

| 测试 / Test | 逻辑矩形 x,y,w,h | 预期纹理矩形，示例 scale=1.5 |
|---|---|---|
| 左屏 / Left | 100,100,400,200 | 150,150,600,300 |
| 右屏 / Right | 2000,200,800,600 | 3000,300,1200,900 |
| 跨屏 / Seam | 1820,100,200,100 | 2730,150,300,150 |
| 奇数边界 / Odd edges | 1,1,3,3 | 2,2,4,4 |
| 右下边缘 / Bottom right | 4478,1438,2,2 | 6717,2157,3,3 |
| 无屏区域 / Gap | 100,1150,300,100 | 拒绝 / Reject |

**验收 / Gate**　左右屏、跨屏各连续测试 10 次。冻结画面不移动、不变焦、无明显闪白，裁剪边界误差不超过 1 个纹理像素。Esc 后原剪贴板仍可粘贴。两种语言各测试一次快捷键冲突和失败恢复。

Run ten trials each on the left, right and across the seam. Require stable framing, no visible flash and at most one texture pixel of crop error. Verify clipboard preservation, shortcut conflicts and failure recovery in both languages.

## 5. v0.2 — 悬浮贴图 · Floating pins

**核心场景 / Core workflow**　F3 从当前剪贴板创建一张新贴图。无须先打开图片查看器，也不切换普通窗口的置顶状态。  
F3 creates a floating image from the clipboard without opening a viewer or toggling the active application window.

- [ ] **07** 仅按 F3 时读取剪贴板。首版接受 PNG，增加 JPEG 解码测试。空内容、纯文字或解码失败时给出提示，不修改剪贴板。  
  Read on demand. Start with PNG and test JPEG. Handle empty, text-only and malformed content without altering the clipboard.
- [ ] **08** 每张贴图拥有独立图层、位置、缩放和透明度。初始位置靠近指针，限制在当前屏幕可见范围，保留等比缩放。  
  Give each pin its own layer, position, zoom and opacity. Place it near the pointer and fit it within the active monitor.
- [ ] **09** 实现拖动、以指针为中心的滚轮缩放、Ctrl+滚轮调透明度、双击关闭。切屏时保持拖动锚点。  
  Support dragging, pointer-centered zoom, opacity adjustment and double-click close. Preserve the grab point across monitors.
- [ ] **10** Shift+F3 隐藏或恢复全部贴图。仅聚焦贴图时响应 Esc、1 和 Ctrl+C。普通应用保留自己的按键。  
  Toggle visibility with Shift+F3. Scope pin-specific actions to the focused pin.
- [ ] **11** 锁屏、切换用户、进入概览时隐藏贴图。解锁后由用户主动恢复。再次截图时临时隐藏贴图，下一帧再捕获，完成或取消后恢复原状态。  
  Hide pins on lock, user switch and overview. Require explicit restoration after unlock. Exclude pins from captures and restore their prior visibility afterward.
- [ ] **12** 限制输入文件大小与解码像素数。以 5 张 1920 × 1080 贴图为常规测试负载，超预算时提示关闭旧图，禁止静默丢图。  
  Bound input and decoded sizes. Test five 1080p pins. Ask before discarding anything when the budget is exhausted.

**验收 / Gate**　完成 20 轮截图贴图。跨屏拖动 10 次无跳变。用浏览器复制的图片测试 F3。关闭所有贴图后无透明交互层残留。用非敏感测试图检验锁屏行为。远程桌面和屏幕共享可能看到已显示的贴图，不能承诺防录屏。  
Repeat capture and pin twenty times. Drag across the seam ten times. Test a browser image, cleanup and locking with a harmless image. Visible pins may appear in remote sessions or screen shares.

## 6. v0.3 — 标注与导出 · Annotation and export

- [ ] **13** 框选后显示工具栏。空间不足时在选区上方或屏内侧显示。用同一份选区局部坐标保存矩形、箭头、画笔、文字和马赛克。  
  Place the toolbar within a visible monitor. Store rectangles, arrows, pen strokes, text and pixelation in selection-local coordinates.
- [ ] **14** 每次完整操作生成一条撤销记录。对象可移动、删除、改色。新操作清空重做栈。预览与导出共用几何参数。  
  Record one undo action per gesture. Support move, delete and recolor. Clear redo on new edits. Share geometry between preview and export.
- [ ] **15** 先验证 St 文本输入控件与 Fcitx 5 的中文预编辑和候选框。候选期间 Enter 选词、Esc 取消组词，禁止触发截图完成或退出。若验证失败，改用独立 GTK4 文本编辑窗口，保留选区状态。  
  Prototype Fcitx 5 preedit in the Shell text field first. Let the IME consume Enter and Esc during composition. Fall back to a separate GTK4 editor if necessary.
- [ ] **16** Ctrl+C 复制、Ctrl+S 保存、Ctrl+T 直接贴图。保存取消时保留编辑状态。导出扁平 PNG，不写原图或可撤销图层。敏感信息另提供不透明实色遮挡。  
  Copy, save or pin the same flattened output. Preserve edits when saving is canceled. Offer solid redaction for sensitive information.
- [ ] **17** 对大图使用分块处理或独立工作进程。渲染保留中文、英文、数字、标点和换行。  
  Process expensive image operations in chunks or a worker process. Preserve mixed-language text, punctuation and line breaks.

**验收 / Gate**　输入“训练轮次 Epoch 20，学习率 1e-4”并换行，检查候选框、撤销、复制和保存。对同一张图比较剪贴板、贴图与 PNG，像素尺寸一致，标注位置误差不超过 1 像素。  
Enter the bilingual sample above with a line break. Check composition, undo, copy and save. Compare dimensions and annotation positions across all outputs within one pixel.

## 7. v0.4 — 设置与易用性 · Preferences and polish

- [ ] **18** GTK4 设置页分为常规、快捷键、截图、贴图、关于。提供系统语言、简体中文和英文切换，重新打开界面后生效。  
  Build General, Shortcuts, Capture, Pins and About pages. Apply language changes when the UI reopens.
- [ ] **19** 支持重新绑定 F1、F3、Shift+F3。新绑定失败时保留旧值。提供一键重置，仅重置 Snapin 的设置。  
  Allow rebinding. Keep the old binding if registration fails. Reset only Snapin settings.
- [ ] **20** 增加放大镜、取色器、椭圆、荧光笔、数字序号和右键菜单。鼠标穿透上线前必须提供可通过键盘或面板恢复的入口。  
  Add magnifier, color picker, ellipse, highlighter, numbered steps and context menus. Require a keyboard or panel escape route for click-through mode.
- [ ] **21** 完成浅色、深色、高对比度、100% 和 150% 双语视觉检查。工具栏使用内容自适应宽度，图标配无障碍名称。  
  Check light, dark and high-contrast themes at both scales and in both languages. Use adaptive widths and accessible names.

**验收 / Gate**　切换语言后截图与设置页一致。重复启用、禁用 10 次无重复快捷键。自定义设置在注销后保留。  
Verify language consistency, ten enable/disable cycles without duplicate shortcuts, and settings persistence after sign-out.

## 8. v1.0 — 测试、发布与回退 · Testing, release and rollback

### 性能指标 · Performance targets

下表均为目标，未实测。首轮在两块屏幕均开启的状态下记录 GNOME 版本、驱动、缩放和运行负载。先预热 3 次，再测 30 次，报告中位数和 P95，单独保留首次冷启动数据。

These are unmeasured targets. Record the Shell version, driver, scaling and load with both monitors enabled. Record cold start separately, warm up three times, then collect 30 samples and report median and P95.

| 指标 / Metric | 目标 / Target | 测量边界 / Measurement |
|---|---|---|
| F1 到可框选 / Capture readiness | 中位数 ≤ 100 ms，P95 ≤ 180 ms | 按键回调到首帧呈现且能接收输入 / Callback to first interactive frame |
| 复制 1200 × 900 PNG / Copy | P95 ≤ 300 ms | 确认选区到剪贴板内容可读 / Confirm to readable clipboard |
| F3 贴图 / Pin | P95 ≤ 200 ms | 已有 1080p PNG 到贴图首帧 / Existing 1080p PNG to first frame |
| 空闲 / Idle | 无常驻轮询 / No polling | 关闭选区和贴图后检查定时器 / Inspect timers after cleanup |
| 内存 / Memory | 无持续增长 / No sustained growth | 连续 100 次截图取消和 50 次贴图关闭，分批采样 / Sample repeated capture and pin cycles |

6720 × 2160 的 RGBA 缓冲区约占 55.4 MiB。用 Sysprof 对比禁用、空闲、截图、关闭四个阶段。将 GPU 纹理和进程内存分开观察。时间戳使用单调时钟，不能用“已调用 show”代替“首帧已呈现”。

One 6720 × 2160 RGBA buffer is about 55.4 MiB. Compare disabled, idle, capturing and released states in Sysprof. Track GPU textures separately. Use monotonic time and distinguish a show request from a presented frame.

### 发布前回归 · Release checklist

- [ ] **22** 纯函数单测涵盖坐标样例、反向拖动、负原点、缩放、撤销重做、无效图片和语言回退。  
  Unit-test geometry, reverse drags, negative origins, scaling, history, invalid images and locale fallback.
- [ ] **23** 嵌套会话验证启停、异常清理与快捷键。实机验证单屏、混合双屏、左右交换、拔插、睡眠恢复、锁屏及远程操作。  
  Test lifecycle and error cleanup in a nested session. Use hardware for scaling, display changes, suspend, lock and remote use.
- [ ] **24** 验证不监听剪贴板历史、不在后台截图、无默认联网、日志中无图片和剪贴板正文。失败后保留系统截图入口。  
  Verify no clipboard history tracking, background capture, default networking or sensitive payload logging. Preserve system capture.
- [ ] **25** 新用户安装、覆盖升级、禁用、卸载、回退到上个 ZIP 均需实测。交付扩展 ZIP、源码、双语 README、变更日志、测试报告和 SHA-256 清单。  
  Verify clean install, upgrade, disable, uninstall and rollback. Ship the ZIP, source, bilingual guides, changelog, test report and SHA-256 manifest.

### 开发与恢复 · Development and recovery

建议仓库为 `~/Projects/Snapin`，拟用 UUID 为 `snapin@ivanbyte.local`。以下命令是计划中的工程接口，需要在 v0.1 创建脚本和安装包后使用。以普通用户安装，保留上一版 ZIP。测试前保存工作，不在主会话中强制重启 Shell。

The proposed repository and UUID are provisional. The commands below describe the intended workflow after v0.1 implements the scripts and produces a ZIP. Install per user, retain the previous ZIP and avoid forcibly restarting the main Shell.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run package
gnome-extensions install ./dist/snapin@ivanbyte.local.shell-extension.zip
```

在 Wayland 下，首次安装后若扩展尚未被发现，注销并重新登录。  
On Wayland, sign out and back in if the newly installed extension is not discovered.

```bash
gnome-extensions enable snapin@ivanbyte.local
gnome-extensions info snapin@ivanbyte.local
journalctl --user -b -g 'Snapin' --no-pager
```

**出现异常时 / Recovery**　先禁用，验证系统 Print 入口与正常鼠标操作。如果要回退，在禁用状态下安装保留的上一版 ZIP，重新登录再启用。  
Disable first and verify Print and pointer input. To roll back, install the retained ZIP while disabled, sign out and back in, then enable it.

```bash
gnome-extensions disable snapin@ivanbyte.local
gnome-extensions install --force ./releases/previous/snapin@ivanbyte.local.shell-extension.zip
```

## 9. 第一轮开发安排 · First iteration

| 顺序 | 工作 / Work | 交付证据 / Evidence |
|---|---|---|
| 1 | 工程初始化、双语提示、启停 / Scaffold, i18n, lifecycle | 嵌套会话启动日志及两种语言截图 / Logs and both locales |
| 2 | F1 捕获、Esc 清理 / Capture and cancel | 双屏冻结前后对照及延迟记录 / Before and after, timings |
| 3 | 坐标换算与裁剪单测 / Transform and crop tests | 六个坐标样例及反向拖动测试 / Six fixtures plus reverse drag |
| 4 | 选区与剪贴板 / Selection and clipboard | 左、右、跨屏输出 PNG / Three output samples |
| 5 | 异常恢复与首包 / Recovery and first package | 可安装 v0.1 ZIP、已知问题和回退记录 / ZIP, known issues, rollback log |

**测试记录模板 / Test record**  
版本与提交 / Version and commit · 系统与显示器 / OS and monitors · 语言 / Language · 操作 / Steps · 预期 / Expected · 实际 / Actual · 耗时 / Timing · 证据 / Evidence · 结论 / Verdict

## 10. 技术依据 · Technical references

- [GNOME Shell 扩展架构 / Extension architecture](https://gjs.guide/extensions/overview/architecture.html)
- [Shell.Screenshot API](https://gnome.pages.gitlab.gnome.org/gnome-shell/shell/class.Screenshot.html)
- [GNOME 截图与录屏 / Screenshots and screencasts](https://help.gnome.org/gnome-help/screen-shot-record.html)

本机 GNOME Shell 50.1 的截图代码已核对。公开文档可能指向更新版本，适配时以目标版本接口为准。以下只读命令可复核捕获、裁剪和剪贴板路径。  
The local Shell 50.1 capture implementation was inspected. Public docs may describe a newer release. Recheck the installed version with this read-only command.

```bash
gresource extract /usr/lib/gnome-shell/libshell-18.so /org/gnome/shell/ui/screenshot.js |
  grep -nE 'screenshot_stage_to_content|composite_to_stream|clipboard.set_content'
```
