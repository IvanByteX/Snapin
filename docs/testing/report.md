# 2.0.0 · 本地双轨验收（2026-12-27）

[脱敏验证记录及 SHA-256](v2.0.0/verification.log) · [复现流程](../MAINTENANCE.md) · [交接](../STATUS.md)

- Node 24.19.0、pnpm 12.31.0。8 个目录各新增 44 条，当前 305 个源词条与占位符校验通过。73 项测试全部通过。独立再跑固定种子 0x5a17，对 QR 矩阵、TSV、画板、设置 JSON、文件名、MO 和录屏路径各 10,000 次，无未捕获异常。
- GitHub 安装包 251,865 字节，EGO 包 249,854 字节（上限 266,240）。两个 ZIP 校验通过，共有条目逐字节相同。EGO 只去掉预编译 schema 与 core/index.js。20 规则本地审计通过，55 份源码，22 个核心模块加 1 个入口。尚未送审或发布。
- 按交接 Step D 严格串行重跑。GNOME Shell 50.1 虚拟双屏 V20、V14、V13、V12、常规、反向、EDIT、REPEAT、SCROLL、OCR 共 10 个会话全部通过，Shell 日志 0 Critical。GTK 首选项覆盖英、简中、日、德、俄，1.0–1.5 倍字号、34 键。首次 V14 发现标题中的 & 被解析为标记，改为纯文本后通过。
- V20 实测 P 穿透降至 0.35、恢复至 1.0，E 仅还原矩形与箭头，删除箭头再应用后底图及输出遮挡像素均为不透明黑。验证放大镜、折线与曲线、OKLCH、速查、停靠展开、分组、差异像素、画板记录往返、横向拼接 600 × 390 PNG、五项默认绑定和倒数入口移除。V12 同时验证复制到会话卡片后仅恢复矢量。EDIT 核验无更改时应用保留原字节。
- 默认 OCR 会话验证引擎缺失。另设 SNAPIN_TEST_OCR_RUNTIME 运行真实 Tesseract，遮盖、复制、取消贴图、语言切换、贴图 OCR 通过。附加 Fcitx 5 反向双屏与 OCR 预编辑通过，该会话单独出现 1 条脚本已知的 IBus Engines 交接 Critical。60 张合成 OCR 样本各类 CER 见日志，预热后 30 次 P95 为 109.9 ms。
- 发布验证通过静态隐私检查、历史清单校验、安装、运行中卸载。虚拟 after-paint 各 30 次 P95 为 F1 17.21 ms、1200 × 900 复制 30.92 ms、1080p 贴图 16.83 ms。100 次取消与 50 次贴图后 idleClean=true，RSS 变化 −20,068 KiB。新 UUID 无前版包，回退检查按预期跳过。临时 HOME、XDG_DATA_HOME 与私有 D-Bus 下迁移脚本只清除旧目录，保留新目录和无关标记，重复执行无误。无显示服务，未验证停用活动旧扩展。
- 未验证物理桌面、GNOME 46–49 实机、真实 PipeWire 录制与转码、外部视觉模型、原生画板文件对话框或线上审核。路线图中的扩展样本与浸泡矩阵未包含在本次 Step D。

# 1.4.0 · 正式版发布验证

[验证记录](v1.4.0/verification.log) · [1.4 计划](../roadmap/v1.4/README.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 263 条词条与占位符校验）、57 项单元测试与故障注入全部通过、`pnpm run audit:ego` 通过（`EGO_AUDIT_PASS`：46 份源码与 17 份零 `gi://` 依赖可复用核心模块合标，含统一入口 `src/core/index.ts`）。
- **新增 1.4 单测覆盖（`tests/v14.test.mjs`）**：选区比例锁定（`Free`/`16:9`/`4:3`/`1:1`/`9:16`）、`Shift` 正方/正圆与 `15°` 角度吸附、`Alt+方向键` 宽高增减；像素标尺测距标签、可分离 O(N) 盒式平滑模糊、标注 `Ctrl+D` 复制与 `[` / `]` 图层次序；贴图 `50%` 半透明对比切换、`200%`/适应屏幕缩放；精美渐变相框尺寸换算；多图 RGBA 横/纵向拼接与 OCR 单行清洗、字数/行数统计。
- **11 阶段严格（`set -euo pipefail`）隔离 GNOME Shell 50.1 全套回归全部通过**（`SNAPIN_V14=1`、`SNAPIN_V13=1`、`SNAPIN_V12=1`、常规双屏、反向双屏、贴图二次标注、重复选区与剪贴板、滚动长截图、真实 Tesseract OCR 会话）：
  - `SNAPIN_V14=1` 验证 `16:9` 比例、方向键组合微调、标尺、平滑模糊、胶囊文字、`Ctrl+D` 复制、`[` 下移图层、`B` 海洋蓝圆角投影相框（核验扩展像素尺寸与渐变蓝角像素）；贴图 `T` 50% 对比、`G` 无损 GPU 灰度特效、`2`/`0`/`1` 缩放与 `L` 锁定；剪贴板面板横向拼接对比图与 `Q` 扫码。
  - 修复 GNOME Shell 50 下滚动截图立即切入标注编辑器时可能触发的 `snapin-scroll-hud` 脱离舞台分配警告（`ScrollSession.dispose(false)` 先隐藏再于空闲时销毁）；同步修正核心会话 5 快捷键计数断言与 OCR 状态标签选择器并在真实 Tesseract 会话中验证了 1.3 语言芯片与 1.4 实时统计标签。
- **`tests/release-verify.sh` 全部通过**：`PRIVACY_AUDIT_PASS`、全历史版本 SHA-256 校验通过、`1.3.0 → 1.4.0 → 1.3.0 → 1.4.0` 升降级回退与运行中卸载通过；虚拟双屏 after-paint 基准（各 30 次）：F1 中位数 `16.80 ms` / P95 `17.10 ms`、1200 × 900 复制中位数 `26.36 ms` / P95 `28.47 ms`、1080p 贴图中位数 `16.52 ms` / P95 `17.90 ms`；100 次取消 + 50 次 1080p 贴图后 `idleClean: true`，RSS 变化 `-19.4 MiB`。
- 发行包 `dist/v1.4.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`8c4ff064a3b639e4f45d0e503c54aa4066d1a613089ba61902634b3ec6642507`。实体双屏（Ubuntu 26.04 GNOME 50）与 Ubuntu 24.04（GNOME 46）物理复测与隔离验证严格分开记录，待用户自行安装并重新登录后核验。

# 1.3.0 · 正式版发布验证

[验证记录](v1.3.0/verification.log) · [1.3 计划](../roadmap/v1.3/README.md) · [1.4 计划](../roadmap/v1.4/README.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 236 条词条与占位符校验）、52 项单元测试与故障注入全部通过、`pnpm run audit:ego` 通过（`EGO_AUDIT_PASS`：43 份源码与 14 份零 GJS 依赖可复用核心模块全部合标）。
- **新增 1.3 单测覆盖（`tests/v13.test.mjs`）**：OCR 已装语言快捷芯片过滤、AI 3 配置槽位迁移与序列化、自定义指令预设校验、SSE 流式事件解析与 `<think>` 抑制、真实回环 HTTP SSE 流式 + 普通 JSON 回退 `ai-worker` 测试；聚光高亮（Spotlight）命中/手柄缩放、步骤气泡注释边界、最近 3 组颜色+线宽 MRU 记忆；纯 TypeScript 离线 QR 二维码（含 GF(256) Reed-Solomon 纠错修复、UTF-8 中英文、90° 旋转、深色反白）与 Code 128 / EAN-13 一维条码解码及空白零误报；PNG/JPEG/WebP 导出格式与文件命名模板（含路径穿越过滤）。
- **10 阶段全套隔离 GNOME Shell 50.1 会话回归全部通过**（`SNAPIN_V13=1`、`SNAPIN_V12=1`、常规双屏、反向双屏、贴图二次标注、重复选区与剪贴板、滚动长截图、OCR 会话）：
  - `SNAPIN_V13=1` 验证聚光高亮内外像素对比、虚线/双向箭头、步骤气泡注释与最近样式持久化，真实屏幕合成 QR 二维码在选区（`Q`）与聚焦贴图（`Q`）下的离线识别与纯文本复制，以及 `Shot-{w}x{h}-{date}` 模板导出真实 `RIFF/WEBP` 与 `JPEG` 文件并自动复制路径。
  - GTK4 首选项在 `en`（1.0x）、`zh_CN`（1.5x）、`ja`（1.25x）、`de`（1.5x）、`ru`（1.5x）大字体下全部无 Critical 警告通过 26 项设置键、AI 配置槽位切换与导出文件名实时预览校验。
- **`tests/release-verify.sh` 全部通过**：`PRIVACY_AUDIT_PASS`、全历史版本 SHA-256 校验通过、从 `1.2.1` 升级至 `1.3.0` → 回退 `1.2.1` → 再升级 `1.3.0` 与运行中卸载通过；虚拟双屏 after-paint 基准（各 30 次）：F1 中位数 `16.76 ms` / P95 `17.14 ms`、1200 × 900 复制中位数 `25.76 ms` / P95 `29.78 ms`、1080p 贴图中位数 `16.53 ms` / P95 `18.20 ms`；100 次取消 + 50 次 1080p 贴图后 `idleClean: true`，RSS 变化 `-19.4 MiB`。
- 发行包 `dist/v1.3.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`162c60755e4aae147db21288477b386817e77083b173087ef58bd736a6e6bce4`。物理双屏（Ubuntu 26.04 GNOME 50）与 Ubuntu 24.04（GNOME 46）实体复测仍按规范与隔离验证分开记录，待用户自行安装并重新登录后确认。

# 1.2.1 · OCR 自动语言精简、思考模型连接修复与关于页跳转

[1.3 路线图](../roadmap/v1.3/README.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 198 条词条与占位符校验）、46 项测试与静态隐私审计全部通过。
- 新增 `ocr-language='auto'` 默认模式与已装语言包精简过滤单测（自动按 CJK 优先组合最多 3 个已装语言包，首选项仅显示 `Auto` + 本机实际已装包）；修复思考型 AI 模型（如 `deepseek-flash`、`deepseek-reasoner`）在测试连接中因 `max_tokens: 16` 耗尽于 `reasoning_content` 而误报失败的问题，并放宽 AI 整理超时至 45 s；在「关于」页补齐可点击的作者 `IvanByteX` 与 GitHub 仓库跳转（由 `metadata.json` 的 `url` 动态派生，零硬编码远程地址）。
- 实测本机已安装的 `1.2.1`（27）对 DeepSeek `deepseek-flash` 的 `ai-worker.js` 测试连接返回 `{"status":"ok","text":"OK"}`；发行包 `dist/v1.2.1/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`8053b59096659e56c9b02dd2f139103aa325987aa8b7d9a432214b9d98d7ecbd`，已直接安装至用户扩展目录并通过 GitHub Actions 自动发布 `v1.2.1`。

# 1.2.0 · 正式版发布验证

[验证记录](v1.2.0/verification.log) · [1.2 计划](../roadmap/v1.2/README.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 194 条词条与占位符校验）、46 项测试全部通过：覆盖 GNOME Shell 46–50 运行时兼容层（`src/platform/compat.ts`）、OCR 可控故障注入（缺引擎、单语言包回退、异常退出、空输出、超 1 MiB 输出、连续 20 次取消后 0 残留子进程）、`ai-worker` 本地回环 Soup 3.0 测试、滚动长截图帧回退与自适应采样、贴图旋转/磁吸/并排、独立剪贴板面板网格与标注手柄/多格式取色。
- **V12-02 60 张合成样本离线 OCR 基准**（`pnpm run bench:ocr`，本机 Tesseract 5）：中文 `0.00%`、英文 `1.56%`、中英混排 `1.72%`、代码 `1.72%`、深色小字 `0.26%`、空图/遮挡 `0.00%`（全部大幅优于目标阈值），30 次预热 P95 耗时 `110.6 ms`（目标 ≤ 2000 ms）。
- **隔离 GNOME Shell 50.1 1.2 全链路会话（`SNAPIN_V12=1`）**：验证实时马赛克预览、标注控制手柄缩放、取色器 `Tab` 切换 `HEX → RGB → HSL`、`Alt+F3` 独立浮动截图剪贴板卡片面板（`E` 标注 / `F3` 贴图）、贴图工作台（`R` 90° 旋转、`H` 翻转、并排整理）、滚动长截图手动补帧/回退上一帧/直进标注编辑器、延时截图倒计时悬浮条，以及 `en`/`zh_CN`/`ja` 18 项 GTK4 首选项键。
- **`tests/release-verify.sh` 全部通过**：静态隐私审计 `PRIVACY_AUDIT_PASS`、SHA-256 校验通过、升降级回退与运行中卸载通过；虚拟双屏 after-paint 基准（各 30 次）：F1 中位数 `16.76 ms` / P95 `17.27 ms`、1200 × 900 复制中位数 `26.38 ms` / P95 `29.16 ms`、1080p 贴图中位数 `16.58 ms` / P95 `17.48 ms`；100 次取消 + 50 次 1080p 贴图后 `idleClean: true`，RSS 变化 `-20.6 MiB`。
- 发行包 `dist/v1.2.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`97aac51a7c07d91db94e8158e1fec85b4a8ba83ac7b0faca13aa11eb7b8aa89a`。已直接安装至用户扩展目录。说明：GNOME Shell 50.1 已在隔离会话实测通过；GNOME Shell 46–49（Ubuntu 24.04–25.10）兼容层已通过单测覆盖，待真实 Ubuntu 24.04 桌面复测。

# 1.2.0-alpha.1 · 可选 AI 文字整理（OCR 校对）

[验证记录](v1.2.0-alpha.1/verification.log) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 174 条词条与占位符检查）、41 项测试与静态隐私审计通过（核心扩展代码零网络依赖，仅独立 `src/helpers/ai-worker.ts` 按需加载 `Soup 3.0`，零硬编码远程地址）。
- 新增本地回环 HTTP 测试验证真实 `gjs -m build/helpers/ai-worker.js` 的 OpenAI Chat Completions POST 请求、Bearer 鉴权、`200 OK` 内容解析（含 `<think>` 剥离与外层 Markdown 围栏剥离）及 `401` 鉴权错误分类。
- 一次隔离 GNOME Shell 50.1 会话验证了 `en`/`zh_CN`/`ja` 首选项中的 AI 配置控件与全部 18 项设置键读写/重置。已安装至用户扩展目录，待用户配置本地 Ollama 或 OpenAI 兼容接口后实机体验。

# 1.1.0 · 正式版发布验证

[验证记录](v1.1.0/verification.log) · [1.2 计划](../roadmap/v1.2/README.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 151 条词条与占位符检查）、39 项单元测试与 `tests/release-verify.sh` 全部通过：静态隐私审计通过、所有归档包 SHA-256 校验通过、从 `1.0.4` 升级至 `1.1.0`、回退至 `1.0.4`、再升级至 `1.1.0` 与运行中禁用卸载全部通过。
- 隔离 GNOME Shell 50.1 虚拟双屏 after-paint 基准（各 30 次）：F1 首帧中位数 `16.75 ms` / P95 `17.20 ms`（冷启动 `26.55 ms`）；1200 × 900 复制中位数 `25.35 ms` / P95 `32.54 ms`（冷启动 `41.92 ms`）；1080p 贴图中位数 `16.53 ms` / P95 `18.29 ms`（冷启动 `18.68 ms`）；100 次取消与 50 次 1080p 贴图关闭后 `idleClean: true`，RSS 变化 `-17.0 MiB`。
- 发行包 `dist/v1.1.0/snapin@ivanbyte.local.shell-extension.zip` SHA-256：`2b997f3d9894f78c883422903c687dcc2175311f9698b24bb0787ece9bef4d9c`。已安装至用户扩展目录，实体双屏使用反馈与 60 张 OCR 精度基准、可控故障注入套件统一衔接至 [1.2 开发计划](../roadmap/v1.2/README.md)。

# 1.1.0-rc.1 · 1.1 候选版收尾（防抖、高对比度与边界打磨）

[验证记录](v1.1.0-rc.1/verification.log) · [交接](../STATUS.md)

- 完成 T05 细节收尾：单击选窗/全屏加入 4 px 防抖阈值并在防抖范围内保持预览轮廓不闪烁；四角小选区时尺寸提示自动避让翻转工具栏与选区；读取 GNOME `high-contrast` 开关应用高对比度边框与焦点框；OCR 重试失败时保留既有校对文本与格式化撤销栈。
- 通过 `pnpm typecheck`、39 项单测、静态隐私检查与 1 次快速隔离冒烟验证，打包并直接安装 `1.1.0-rc.1`（18）至用户扩展目录，待用户在实体桌面体验并反馈问题后再定版 `1.1.0`。

# 1.1.0-alpha.8 · 滚动长截图原型

[验证记录](v1.1.0-alpha.8/verification.log) · [Wayland 评估](../roadmap/v1.1/scrolling-prototype.md) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 151 条词条与占位符校验）、39 项单测与静态隐私检查通过。新增合成图单测覆盖固定页眉/页脚、右侧移动滚动条、周期重复行歧义拦截、无重叠跳滚、40 帧 / 高度 / 像素上限与取消缓冲清理。
- 一次隔离 GNOME Shell 50.1 会话（`SNAPIN_SCROLL=1`）验证了从「更多 → 滚动长截图」启动、无模态抢占的穿透取景框与悬浮 HUD、合成可滚内容向下滚动自动拼接为更高 PNG 并写入剪贴板与截图剪贴板，以及取消时不改写剪贴板且无残留。已覆盖安装至用户扩展目录，实机手感和动画页面适配待 T01 复测。

# 1.1.0-alpha.7 · OCR 段落整理 / Markdown 与截图剪贴板

[验证记录](v1.1.0-alpha.7/verification.log) · [交接](../STATUS.md)

- `pnpm typecheck`（8 份 `.po` 全部 145 条词条与占位符检查）、36 项单测与静态隐私审计通过。新增单测覆盖中文/英文跨行合并、代码缩进保留、多列表格转 Markdown、数字与纯文本链接不自动执行/打开、Markdown 幂等性，以及截图剪贴板的条数/总字节上限、单条删除、清空与缩略图尺寸。
- 一次隔离 GNOME Shell 50.1 会话验证了 `Alt+F3` 调出顶栏并自动展开截图剪贴板子菜单、导出自动入队与缩略图渲染、从剪贴板条目直接贴图置顶、扩展停用自动清空，以及 14 项设置键在 `en`/`zh_CN`/`ja` 首选项下的持久化与重置。开发包已安装至用户扩展目录，待用户自行重启/重新登录后进行实机复测。

# 1.1.0-alpha.6 · 重复上次选区与多语言适配

[验证记录](v1.1.0-alpha.6/verification.log) · [交接](../STATUS.md)

- `pnpm typecheck` 校验 8 份翻译目录（`zh_CN`、`zh_TW`、`ja`、`ko`、`de`、`fr`、`es`、`ru`，各 137 条及占位符一致）并生成 `.mo`；34 项单测通过（覆盖 `hoverTarget` 窗口优先与桌面空白处回退全屏、`resolveLastSelection` 显示器布局匹配与边界检查、全部 9 种界面语言映射、21 项 OCR 语言包组合与回退选择）。
- 一次隔离 GNOME Shell 50.1 会话验证了 T08 与空白处全屏选取全链路：桌面空白处单击选中 1920 × 1080 整屏、初始/取消不记忆、F3 贴图后顶部按钮与 `R` 键恢复完全一致的逻辑选区与导出像素、`monitors-changed` 与 `disable()` 清除记忆；同会话内通过 GTK4 首选项在 `en`、`zh_CN`、`ja` 下的渲染与 `eng`/`jpn+eng` 识别语言持久化与重置检查。本轮未重跑全套回归、Fcitx、OCR 引擎或发布基准，实体桌面复测仍待 T01。

# 1.1.0-alpha.5 · 贴图二次标注

[深色编辑](v1.1.0-alpha.5/pin-edit-dark.png) · [浅色编辑](v1.1.0-alpha.5/pin-edit-light.png) · [验证记录](v1.1.0-alpha.5/verification.log) · [交接](../STATUS.md)

- 类型检查及 33 项单测通过（新增 `pinEditorRect`、JPEG `inputMime` 封包与中英文词条检查）。
- 隔离 GNOME Shell 50.1 在深色与浅色主题下验证贴图二次标注：缩放至 65%、透明度 45% 的贴图分别经聚焦按 `E`、悬浮栏编辑按钮与右键菜单「编辑贴图」进入，不触发桌面截图并锁定图片边界。验证取消无损、空确认无损、箭头/撤销/重做/实色遮挡/原位中文文字/马赛克/序号应用，原位替换并保持位置、缩放、透明度与 660 × 300 原始像素；再次编辑不保留旧图层，先前的实色遮挡无法撤销且保留在底图中；2100 × 1050 JPEG 贴图在编辑器内自动缩放，应用后以原始尺寸转为 PNG；全程剪贴板不变。
- 验证中发现 `hideForCapture()` 暂时关闭贴图交互后，仅恢复 `reactive` 与 `opacity` 不会刷新 GNOME Shell 舞台输入区，导致取消或空确认返回后贴图无法命中鼠标移动与右键。改为在 `restoreAfterCapture()` 中对恢复的贴图调用 `queue_relayout()`，补测返回后直接右键与悬停均通过。
- 常规双屏回归、使用本机独立 Tesseract 的 OCR 回归（选区、贴图与双语设置页）及发布验证（静检、校验和、与 alpha.4 升级回退、运行中卸载）均通过。虚拟桌面 after-paint 基准各 30 次，F1、1200 × 900 复制、1080p 剪贴板贴图 P95 依次为 17.20、20.14、18.08 毫秒，100 次取消与 50 次贴图关闭后 `idleClean: true`（RSS 变化 −20.2 MiB）。未做反向布局、Fcitx 组合、实机桌面或 60 张 OCR 样本验收。

# 1.1.0-alpha.4 · OCR 设置

[验证记录](v1.1.0-alpha.4/verification.log) · [交接](../STATUS.md)

- 类型检查、32 项单测和使用本机独立 Tesseract 的一次隔离 OCR 会话通过。选区指定英语、贴图指定简体中文，校对面板均显示对应语言。中英文 GTK 设置页可读到语言包，选择英语并重置后恢复中英混合。
- 覆盖前实机运行 alpha.3，实体双屏测试图映射通过。安装后用户目录 34 个文件与 alpha.4 包一致，会话仍显示 alpha.3。未做实体桌面完整回归、单语言包环境实测、批量精度或性能测试。

# 1.1.0-alpha.3 · 单击选择窗口与贴图 OCR

[窗口预览](v1.1.0-alpha.3/window.png) · [贴图悬浮栏](v1.1.0-alpha.3/pin.png) · [日志与基准](v1.1.0-alpha.3/verification.log) · [复现命令](../STATUS.md#可复现验证)

- 类型检查及 32 项单测通过。隔离 GNOME Shell 50.1 使用真实 GTK 测试窗口，在两种虚拟双屏布局下验证预览不能直接导出、单击选窗、F3 贴图像素尺寸及反向自由拖动。
- 在合成样图上，将贴图缩放与透明度都设为 25%，原图识别与选区结果去空白后相同。验证悬浮按钮、右键、O、Esc 取消、F3 返回原贴图、校对复制和剪贴板保护。缺引擎提示和 Fcitx 5 选区校对测试通过，仍有已知 IBus Engines 诊断。
- 初次浅色回归中，悬浮栏刚映射就按 F1，触发已移除控件的布局错误。改为隐藏并清空控件、停用时释放容器。重跑深浅色两套用例，贴图排除、恢复和十轮启停均通过。
- 静态隐私检查、安装、降级至 alpha.2、重新升级、运行中卸载通过。虚拟桌面 after-paint 基准各 30 次，F1、1200 × 900 复制、1080p 剪贴板贴图 P95 依次为 17.45、20.04、18.43 毫秒。实体显示器呈现时延仍待测。
- 覆盖安装时核对用户目录 33 个文件与 alpha.3 包一致，当前会话仍报 alpha.2。重新登录后需重新检查运行版本并执行 [T01](../PLAN.md)。本记录不证明 60 张 OCR 样图验收和实体双屏回归通过。

# 1.1.0-alpha.2 · 工具栏、贴图与离线 OCR

[浅色](v1.1.0-alpha.2/toolbar-light.png) · [深色](v1.1.0-alpha.2/toolbar-dark.png) · [更多工具](v1.1.0-alpha.2/more.png) · [贴图](v1.1.0-alpha.2/pin.png) · [文字提取](v1.1.0-alpha.2/ocr.png) · [验证日志摘录](v1.1.0-alpha.2/verification.log)

- 类型检查和 30 项单测通过。安装、回滚到 alpha.1、重新升级和运行中卸载均在隔离环境中验证。
- GNOME Shell 50.1 虚拟双屏验证了两种主题、折叠菜单、键盘操作、字号和线宽修改、撤销、F3 直接贴图、贴图悬停操作及截图时隐藏贴图。交换双屏布局后复测了跨屏接缝与屏幕间空隙。
- 测试会话通过用户数据目录调用 Tesseract 5.5.0 和简体中文、英文语言包。验证了缺少引擎时的提示、遮挡、复制、取消，以及 Fcitx 5 拼音候选与组词时的快捷键保护。XWayland 候选镜像仍需用键盘选词。
- 实体双屏上的测试图窗口均与目标屏幕匹配。新版的截图、贴图和文字识别还需在重新登录后的实体桌面复测。识别准确率与长时间负载验收仍待完成。

# 1.1.0-alpha.1 · 离线 OCR

[隔离桌面截图](v1.1.0-alpha.1/ocr.png) · [验证日志](v1.1.0-alpha.1/verification.log)

- 类型检查及 29 项单测通过。常规双屏集成和反向布局回归通过。
- Ubuntu 包中的 Tesseract 5.5.0 配合简体中文、英文语言包在隔离环境中运行。浅色和深色示例都读出了中文、英文及数字，连续空格可能合并。选择中文优先顺序作为初始实现。
- 使用虚拟鼠标打开提取面板，验证重试、空图、遮挡数字、长文本限高、校对后取消保护、按钮和键盘复制、取消未完成识别、F3 贴图保持剪贴板。独立验证缺少引擎时提示和返回。
- 隔离 Fcitx 5 组合测试中，在识别结果里输入 nihao，确认候选可见、组词期间 F3 不贴图、空格上屏。此前的 IBus Engines 诊断仍按已知环境问题处理。
- 尚未完成实体双屏登录会话、60 张图片准确率验收、长时间负载和全部异常分支测试。开发包不包含引擎及语言模型。

# 开源构建复测 · 1.0.4

在独立目录使用 Node.js 24.19.0 和 pnpm 12.31.0 从锁文件安装。只加载待提交的构建输入，未复用工作区的 node_modules、build 或 dist。

| 检查 | 结果 |
| --- | --- |
| 类型检查和单测 | 通过，26 项全部通过 |
| 隔离 GNOME Shell Wayland | 正向、反向两套虚拟双屏通过 |
| 隔离 Fcitx 5 | 空格、数字选词、Esc、边缘定位、Enter 用例通过 |
| 无旧包的安装验证 | 静态检查、哈希、安装、基准及卸载通过，回退明确跳过 |
| 补入旧包的安装验证 | 1.0.3 升级至 1.0.4，回退至 1.0.3 再升级，卸载通过 |

安装包包含 LICENSE 和 COPYING.md。上述结果不包含物理桌面重新登录后的输入法验收。下方归档的哈希和测试数据只适用于当时构建的包。

# Snapin v1.0.4 · 2026-12-26

当前用户的 GNOME Shell 50.1 使用 Fcitx 5 的 IBus 兼容接口，经典界面的 XWayland 候选窗位于截图遮罩下方。仅当原位编辑器聚焦且正在组词时才在光标旁显示该候选窗的镜像。候选词仍由 Fcitx 处理，仅支持键盘选词。

运行 `pnpm test:fcitx` 在隔离 Wayland 桌面启动 Fcitx 5.1.19、XWayland 和拼音，关闭云拼音。模拟键盘输入 nihao 后目视核对候选框，空格上屏“你好”，继续输入 zhongguo 后数字 1 上屏“中国”。验证 Esc 取消组词、右侧副屏边缘定位、Enter 不误触截图或换行、预编辑期间退出。启动时 Shell 查询 Fcitx 未提供的 IBus Engines 属性，记录了 UnknownProperty 诊断，输入测试通过。尚未在用户登录会话内确认实际主题与候选框。

[候选窗](v1.0.4/ime.png) · [顶栏菜单](v1.0.4/panel-zh_CN.png) · [日志](v1.0.4/verification.log)

开发时初次试包覆盖了 v1.0.3 归档。已按改动前的本机安装目录重新打包并重新生成校验值，旧版文件内容保留，ZIP 哈希已变更。

# Snapin v1.0.3 · 2026-12-26

26 项单测和两套 GNOME Shell 50.1 Wayland 虚拟双屏布局通过。实测工具栏折叠、展开、原位多行编辑、点击空白确认、双击重编、Esc 取消、直接 F3 贴图及 Ctrl+E 备用编辑器。使用 Clutter 注入预编辑状态验证 Enter、Esc 和 F3 不触发截图操作。中文样例直接写入文字控件，真实 Fcitx 5 拼音输入和候选框仍待主会话验证。

[折叠](v1.0.3/compact.png) · [展开](v1.0.3/expanded.png) · [原位输入](v1.0.3/inline-zh.png) · [测试记录](v1.0.3/verification.log)

# Snapin v1.0.1 · 2026-12-26

## 当前实机状态

Ubuntu 26.04.1，GNOME Shell 50.1，Wayland。Mutter 返回左侧 DP-4 主屏 3840×2160、150%，右侧 HDMI-2 副屏 1920×1080、100%。当前布局与计划基线相反。Fcitx 5 返回 pinyin。

- 使用隔离的内存设置在真实桌面加载扩展的 GTK4 首选项，英文和简体中文窗口均映射为 640×560。
- 执行 `pnpm desktop --check`，两个专用测试窗口在对应物理显示器上完成映射，DP-4 为 2560×1440，HDMI-2 为 1920×1080。测试图程序不读取剪贴板或执行截图。
- 安装到用户扩展目录并写入下次登录启用列表。当前 Shell 尚未发现首次安装的 UUID，未强制重启或注销。主会话内的图标、截图、贴图、拼音候选、锁屏、热插拔、休眠和远程使用仍待实测。此前报告中涉及这些场景的自动化结果仅适用于隔离环境。

## 隔离会话复测

[测试日志](v1.0.1/verification.log) · [中文菜单](v1.0.1/panel-zh_CN.png) · [English menu](v1.0.1/panel-en.png)

- pnpm 类型检查、26 项单元测试及两套虚拟双屏布局均通过。实机同款布局中，主屏、副屏、跨屏各 10 次尺寸断言通过，实色标注跨过无屏区域时边界内外的透明度正确。
- 通过虚拟指针点击顶栏图标并选择截图，确认可以 Esc 返回。菜单贴图、显隐、穿透恢复、快捷键冲突回滚及 10 次启停均通过。恢复 10 次跨屏拖动、20 轮复制贴图、5 张 1080p 负载和超预算拒绝的回归覆盖。
- 实际操作 GTK4 另存为，确认写出的 PNG 与剪贴板 PNG 字节相同，直接贴图解码像素差为零。取消等待帧、取消 GTK4 文字子进程和关闭后清理通过。
- 早期压力脚本在同一个事件循环内连续显示并销毁贴图时触发过 St 布局告警。截图临时隐藏改为禁用交互并将透明度置零。面板显隐测试在显示后等待 60 ms 再关闭，最终两次会话未发现 CRITICAL。极端同帧显隐并销毁仍需进一步验证。
- 静态隐私检查、六个 ZIP 校验、隔离目录升级及回退至 1.0.0、运行中禁用和卸载均通过。静态检查只覆盖脚本列出的模式。
- 虚拟显示器无法可靠返回 presented 信号。以下数据从模拟按键起算，截图和贴图以映射后的 after-paint 为终点，复制以剪贴板可读取为终点。各预热 3 次，采样 30 次，不能据此判定物理屏幕首帧达标。

| 项目 | 冷启动 ms | 中位数 ms | P95 ms |
|---|---:|---:|---:|
| F1 | 21.67 | 13.06 | 17.36 |
| 1200×900 复制 | 36.90 | 17.41 | 22.78 |
| F3 1080p | 18.44 | 16.50 | 19.09 |

100 次取消、50 次贴图关闭后 idleClean 为 true。Shell RSS 从 457976 KiB 到 GC 后 440276 KiB，未分离 GPU 显存。

---


# Snapin v1.0.0 Test & Performance Report

## 1. Test Environment

- **Version**: `1.0.0` (extension version `5`, UUID `snapin@ivanbyte.local`)
- **Platform**: Ubuntu 26.04 LTS · GNOME Shell `50.1` · Mutter `50.1` · Wayland
- **Display baseline (headless dual virtual monitors)**:
  - Left monitor (`Meta-0`): `1920 × 1080` @ `100%` (`[0, 1920) × [0, 1080)`)
  - Right monitor (`Meta-1`, primary): `3840 × 2160` @ `150%` (`[1920, 4480) × [0, 1440)`)
  - Combined logical desktop: `4480 × 1440` with `1920 × 360` uncovered bottom-left gap; captured texture `6720 × 2160` (`scale = 1.5`)
- **Desktop IME**: `fcitx5` (`GTK_IM_MODULE=fcitx`)
- **Tooling**: Node.js 24, TypeScript 5.9, `gjs`, `glib-compile-schemas`, `gnome-shell --headless --no-x11`

## 2. Unit Tests (`pnpm test`)

- **Result**: **26 / 26 passed** (`31.0 ms`)
- **Coverage**:
  - `capture/geometry.ts`: left, right, seam, odd edges, bottom-right boundary, uncovered gap rejection, empty selection rejection, clamping, reverse drags, negative origin/scale, visible monitor masking, inconsistent geometry rejection.
  - `selection/model.ts`: move clamping, all 8 resize handles, drag through opposite edge.
  - `pin/model.ts`: DPI-scaled initial placement, monitor clamping, cascading, cross-monitor drag anchor & aspect ratio preservation, pointer-centered zoom, 1:1 reset, opacity bounds (`0.2..1.0`), input/dimension/5×1080p budget checks, `Shift+F3`/lock/overview/capture visibility state machine, double-click timing/distance.
  - `annotation/model.ts`: undo/redo history & redo clearing, hit-testing/move/recolor for rect/ellipse/arrow/pen/highlighter/step/text/mosaic/redact, arrow head geometry, toolbar placement (below/above/fullscreen inside), chunked mosaic RGBA averaging, binary worker payload framing with bilingual multiline text, HEX color formatting, magnifier clamping.
  - `settings/model.ts` & `i18n/index.ts`: accelerator validation & formatting, Snapin-only key reset isolation, `system`/`zh_CN`/`en` locale lookup & fallback.

## 3. End-to-End Integration Suite (`pnpm run integration`)

- **Result**: **`SNAPIN_PASS`** (0 critical errors, 0 modal/chrome leaks)
- **Verified scenarios**:
  - **v0.1 regression**: `F1` freeze & `Esc` cancel in both `en` and `zh_CN` with clipboard sentinel preserved; left, right, seam, and gap-spanning crops + external GTK4 Wayland client clipboard PNG read.
  - **v0.2 regression**: text-only and malformed PNG clipboard rejection without altering clipboard; JPEG decoding; double-click close; 10× cross-seam drag with ≤ 1 px anchor drift and invariant aspect ratio; pointer-centered wheel zoom, `Ctrl+Wheel` opacity, `1` reset, `Ctrl+C` copy, outside-click unfocus; `Shift+F3`, Overview, capture-time next-frame exclusion, lock hide requiring explicit `Shift+F3` restore; 20 consecutive capture-pin rounds; 5×`1920×1080` load & budget limit without dropping old pins.
  - **v0.3 annotation & export**: toolbar placement below and flipping above near bottom edge; rect/arrow/pen/mosaic/redact drawing; move, recolor, `Ctrl+Z`/`Ctrl+Y`, `Delete`; GTK4 text dialog cancel preservation & multiline confirm; GTK4 Save-As cancel preservation with zero disk writes; pixel-exact parity (`maxDiff = 0`, `900×540`) between Clipboard (`Ctrl+C`) and Direct Pin (`Ctrl+T`); visual verification of `"训练轮次 Epoch 20，学习率 1e-4\n第二行"` rendering across both lines (`2760` + `599` lit text pixels), averaged mosaic boundary, and opaque `#11161f` solid redaction; `2400×1600` worker stress render in `148 ms`.
  - **v0.4 preferences & polish**: GPU magnifier visibility; exact `#FA982E` color picker from frozen snapshot copied to clipboard; ellipse, highlighter, and auto-incremented steps `1` & `2` rendered to PNG; pin right-click menu; Click-Through mode with both `Ctrl+Shift+F3` and top-panel indicator recovery; shortcut rebinding (`F1` → `F6`), conflict rollback (`F3` → `F6` keeps `F3`), and Snapin-only reset; 10 consecutive `disable()`/`enable()` cycles with 4 bound shortcuts and zero leaks; GTK4/Libadwaita preferences smoke check across `en` and `zh_CN` (12 schema keys).

## 4. Performance & Memory Benchmark (`pnpm run verify:release`)

Measured with monotonic clock (`GLib.get_monotonic_time()`), cold start recorded separately, 3 warmups, then 30 samples per metric on GNOME Shell 50.1 Wayland (software GL headless baseline; hardware GPU desktop latency is equal or lower):

| Metric | Target | Cold Start | Median (30) | P95 (30) | Max (30) | Verdict |
|---|---|---:|---:|---:|---:|---|
| F1 to first interactive painted frame | Median ≤ 100 ms, P95 ≤ 180 ms | 22.40 ms | **16.93 ms** | **17.52 ms** | 17.55 ms | PASS |
| Copy 1200 × 900 PNG to readable clipboard | P95 ≤ 300 ms | 33.89 ms | **17.42 ms** | **23.04 ms** | 23.11 ms | PASS |
| F3 1080p PNG pin to first painted frame | P95 ≤ 200 ms | 18.63 ms | **16.49 ms** | **17.88 ms** | 55.59 ms | PASS |
| Idle polling & leftover actors | No polling, 0 leaked chrome | — | `idleClean: true` | — | — | PASS |

### Memory Stability (`VmRSS`)

- **Baseline before stress loop**: `455,572 KiB` (`444.9 MiB`)
- **100 capture-cancel cycles (`F1` → `Esc`)**:
  - Cycle 25: `455,868 KiB` · Cycle 50: `455,872 KiB` · Cycle 75: `439,812 KiB` · Cycle 100: `439,884 KiB`
- **50 × 1080p pin-close cycles (`F3` → close)**:
  - Cycle 10: `504,752 KiB` · Cycle 20: `464,120 KiB` · Cycle 30: `480,352 KiB` · Cycle 40: `456,052 KiB` · Cycle 50: `537,068 KiB`
- **Settled RSS before manual GC**: `439,876 KiB` (**`-15,696 KiB` / `-15.3 MiB` vs start**) — **PASS (no sustained growth)**.

## 5. Privacy, Lifecycle & Package Manifest

- **Privacy & Security Audit**: `PRIVACY_AUDIT_PASS` — verified zero `owner-changed` clipboard watchers, zero background capture timers, zero networking imports/URLs, zero `Print` shortcut interception, and zero image/clipboard content logging.
- **Lifecycle & Rollback Audit**: `LIFECYCLE_ROLLBACK_PASS` + `LIVE_UNINSTALL_PASS` — verified clean install (`v0.1.0`), in-place upgrades (`v0.1.0` → `v0.4.0` → `v1.0.0`), disable & rollback (`v1.0.0` → `v0.4.0`), live `gnome-extensions info` (`Version: 1.0.0 (5)`, `Enabled: Yes`, `State: ACTIVE`), `disable`, and `uninstall` with clean directory removal.

### Release SHA-256 Manifest

| Release | Package | Size | SHA-256 |
|---|---|---:|---|
| `v0.1.0` | `dist/v0.1.0/snapin@ivanbyte.local.shell-extension.zip` | 11 KiB | `51f42d92fa474ac2fe248b3ac48772db552249728269c3f17a21baf83c5ec63b` |
| `v0.2.0` | `dist/v0.2.0/snapin@ivanbyte.local.shell-extension.zip` | 19 KiB | `e35df4b2b7d02202f69119c27167cf634e4e085ff54da734e905d8e0ef417e7a` |
| `v0.3.0` | `dist/v0.3.0/snapin@ivanbyte.local.shell-extension.zip` | 35 KiB | `9e04e0578f10bb339e84df62a973b8dbadd49e03f85d27fdb499b64e15308887` |
| `v0.4.0` | `dist/v0.4.0/snapin@ivanbyte.local.shell-extension.zip` | 47 KiB | `426735c0387ac6c32cb8b0e2eae571544ee37680d6a524ca78b8588bcc2821ab` |
| `v1.0.0` | `dist/v1.0.0/snapin@ivanbyte.local.shell-extension.zip` | 47 KiB | `437b5710f5309844eba89c074cfbd49f8c7b189651672d4d804c571ee33cdba1` |

## 6. Recommended Physical Desktop Spot-Checks

Automated verification covers the full GNOME Shell 50.1 Wayland compositor stack in headless dual-monitor mode. When installing on your live desktop session, spot-check:
1. Physical monitor hotplug / suspend-resume and real browser image copy (`F3`).
2. Interactive Fcitx 5 Pinyin candidate window inside the GTK4 text dialog (`Ctrl+Enter` commit / `Esc` composition cancel).
3. Light, dark, and high-contrast shell themes on physical 100% + 150% displays.
