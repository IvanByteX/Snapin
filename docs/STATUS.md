# Snapin 2.0.4 本地交接

2026-12-31 · main · 扩展版本 34 · `snapin@ivanbytex.github.io` · [2.0.4 发布页](https://github.com/IvanByteX/Snapin/releases/tag/v2.0.4) · [GNOME 版本和审核状态](https://extensions.gnome.org/extension/12517/snapin/)。

[计划](PLAN.md) · [维护与复现](MAINTENANCE.md) · [验收报告](testing/report.md) · [脱敏日志及哈希](testing/v2.0.0/verification.log) · [使用手册](guides/zh-CN.md) · [历史交接](roadmap/v2.0/HANDOFF-CODEX.md)

## 2.0.4 Shexli 检查

- GJS 启动回调显式列出 5 个入口，继续在启动前检查取消状态。GTK 对话框在各自的 main 函数初始化。退出选区时释放输入、销毁浮层、清除引用，防止同步信号重复关闭。停用时清空 settings。
- 本地 Shexli 0.2.1 实测商店 ZIP 为 0 错误、0 警告。仅保留 EGO-A-005 剪贴板人工复核。新增 `pnpm run audit:shexli` 和 GitHub CI 检查，旧包 2.0.3 的 EGO-P-007、EGO-L-002、EGO-L-005 触发失败，新包通过。复现见 [CONTRIBUTING.md](../CONTRIBUTING.md)。
- Node 24.19.0、pnpm 12.31.0 下类型检查、89/89 单测、双包审计和 SHA256 校验通过。GNOME 50.1 隔离会话通过商店包停用与重复关闭、V13、常规双屏、GTK 画板读写、本地模拟视觉服务和录屏端到端测试。录屏测试出现 PipeWire 格式警告，断言通过。
- 以上为隔离验证。未复测 GNOME 46–49。安装后需在用户下次登录时核对 Shell 实际加载的版本。

## 2.0.3 审核准备

- 针对 [EGO 80621（2.0.0）](https://extensions.gnome.org/review/80621) 补充剪贴板与可选 AI 说明。GitHub 和 EGO 两包共用空的 `shortcut-pin`、`shortcut-clipboard` 默认值，保留显式设置，支持逐项重置。顶栏入口与选区 F3 保留。
- 语言包异步读取，切换与停用取消旧任务。关闭浮层时清理按键信号与像素缓存。移除已停用的录屏脚本，标明 5 个独立 GJS 入口。详见[审核说明](release/ego-reviewer-notes.md)。
- `pnpm typecheck`、`pnpm test` 88/88、双包构建、本地强制双包审计、SHA256 校验通过。产物见 `dist/v2.0.3/`，商店包 256.9 KiB。双包审计会检查两项默认绑定均为空。
- GNOME Shell 50.1 Wayland 隔离验证通过。新增 `pnpm test:ego` 实测商店包无预设剪贴板绑定、手动设置、冲突回退、重置、停用再启用、选区 F3 保留剪贴板、语言切换和五种语言的首选项。GitHub 包通过双屏正反布局、V13（QR 与导出）、V14（贴图与截图剪贴板）、V20、OCR 缺失与本地 Tesseract、安装与回退到 2.0.2、卸载验证。
- 未对本次构建复测物理桌面和 GNOME 46–49。检查时本机安装及 Shell 报告均为 2.0.2（32），状态 INACTIVE，未改动。后续跟进线上 Shexli 与人工审核。

## 2.0.1–2.0.2 代码审视与发布前修复（阶段 0–5）

[评审、复现与重构顺序](reviews/2026-12-27/REVIEW.md) · 已在 `main` 升级至 `2.0.1 (31)` 完成**全部阶段 0–5 修复、性能重构与结构拆分**（P0-1 至 P0-4、P1-1 至 P1-3、P2 与 GNOME 46–49 跨版本兼容修复），新增 [tests/review-regressions.test.mjs](../tests/review-regressions.test.mjs) 12 组回归测试、[tests/scroll.test.mjs](../tests/scroll.test.mjs) P1-1 穷举/位移测试并补强隔离 `SNAPIN_V20` 探针：

- **P0-1 隐私渲染**：`render-worker.ts` 与预览统一按「实色遮挡（输出像素向外取整，保留跨屏透明裁剪）→ 模糊/马赛克 → 矢量与放大镜」三阶段执行，放大镜仅采样固化后的表面；失败即中止输出。`extension.ts` 在保留矢量层时先固化隐私底图再渲染展示图。
- **P0-2 对比贴图**：应用编辑（`E`）或旋转/翻转时原子转为普通贴图、释放 A/B 源帧并递增版本；取消编辑保留对比；连续滑动/切换 `X` 串行执行且仅提交最新匹配版本与序号的结果；关闭/锁屏/进入编辑即失效旧请求。
- **P0-3 视觉授权与目标绑定**：统一双开关校验（`ai-enabled && ai-vision-enabled`），切换配置动态更新按钮上的本地/远程与主机标识，点击时快照目标配置并在取图后复验（变更或撤权即中止），视觉请求不附带校对框文本，并在 Base64 编码前按原始 4 MiB 上限拦截。
- **P0-4 异步生命周期与录屏状态机**：`extension.ts` 按启用代次统一登记/取消拼接、画板读写及各类独立保存任务，停用/清空/锁屏后阻断迟到写入；剪贴板面板防并发拼接并守卫销毁后回调；`ScreencastSession` 改为显式状态机，启动中取消或停止会等待并配对 `StopScreencast`，改用单调时钟计时，转码直接管理可取消 `ffmpeg` 子进程并在退出后清理预登记临时文件；修复实测发现的 GNOME 50 原生 `.mp4` 录屏格式识别/无冲突转码输出路径与同帧取消 HUD 导致的 `St-CRITICAL`。
- **P1-1 长截图算法与横向零转置**：`scroll/model.ts` 移植并强化原型 B（每行 5 分区 RGB 均值下界剪枝 + 全合法位移穷举等价 + 零数组分配 `lineMad` + `detectStickyBands` 跨相位小位移复核），修复偶数位移 100 px 误判 869 px 问题并实现 192/192 已知位移全中；`ScrollStitcher` 未命中帧零拷贝，`HorizontalScrollStitcher` 改为直接按列轴采样、仅拷贝新增条带、彻底消除整帧 `transposeRgba`。GJS 实测 1080p 纵向 `84.71 → 3.20 ms`（26.5×）、4K 纵向 `347.03 → 13.06 ms`（26.6×）、4K 横向 `1,186.96 → 18.74 ms`（63.3×）、4K 未变帧纵向 `7.27 → 0.070 ms`（104×）/ 横向 `23.32 → 0.088 ms`（266×）。
- **P1-2 预算预检与结构契约**：对比贴图解码前预检输出及在途缓冲预算；画板导入改用有上限异步流并整包原子校验（逐类型标注校验、拒绝隐私标注混入矢量、校验底图尺寸、兼容旧 JPEG 并在导出时统一转 PNG、读写对称 32 MiB UTF-8 限制）；`pin/diff.ts` 修复 `rowstride` 访问；`ScrollStitcher` / `HorizontalScrollStitcher` 拷贝前校验尺寸并限制撤销栈唯一缓冲字节，`ScrollSession.dispose()` 同时重置横纵拼接器。
- **P1-3 主线程路径与内存优化**：GJS 宿主使用 `GLib.base64_encode`（4 MiB `71.74 → 4.50 ms`，16×），可移植核心 `bytesToBase64` 改用 `TextDecoder` 分块（`71.74 → 7.80 ms`，9.2×，与 GLib 逐字节一致）；对比贴图原子复用已合成 RGBA 直接上屏（跳过 PNG 解码往返）；`AnnotationHistory` 改为写时复制结构共享 + 100 步 / 120k 点上限 + 独立 `isModified` 标识（80 笔 200 点 `16.83 → 1.36 ms`，12.4×）；截图剪贴板缩略图改为懒解码且顶栏菜单关闭时跳过历史子菜单重建（本机 1200×900 复制中位 `26.52 → 18.80 ms`、P95 `28.46 → 20.06 ms`）。
- **P2 流式安全边界、大函数拆分与 CI/审计加固**：`process.ts`/`ocr.ts` 改用有界流接收（超 1 MiB 立即终止 `tesseract`）；`qr-worker.ts` 在 `size-prepared` 阶段前置尺寸校验与缩放；`ai-worker.ts` 为 SSE/JSON 响应加 2 MiB 总字节、256 KiB 行长与 512k 字符上限；`selection/view.ts` 马赛克预览缓存校验几何键、清理已删标注并限制 4 路并发；拆分 `extension.ts`（`start`/`submit` 并清理全部 5 处 `noUnusedLocals` 告警）、`prefs.ts`（`fillPreferencesWindow` 拆为 9 个独立页/组构建方法）及 `selection/view.ts`（放大镜与右键菜单独立构建器）；`scripts/ego-audit.mjs` 增加 `--require-archives` 双包强制检查与逐包 `unzip -tq`，同步升级 `.github/workflows/check.yml`。
- **GNOME 46–49 矩阵实测修复**：`selection/toolbar.ts` 监听 `notify::width` 重算居中位置，消除 GNOME 46 首次点击 `...` 时工具栏横向跳动；`platform/compat.ts` 在 `St.ImageContent.set_bytes.length === 5`（GNOME 46–48）时直接走 5 参数路径，消除 GNOME 47–48 每帧 `Too many arguments` 警告与异常回退；测试脚本补齐 Fedora `/usr/lib64/gnome-shell` typelib 路径、容器最小 `login1` 桩及隔离会话热点角禁用。
- **Ubuntu 24.04 GNOME 46 X11 实测修复（已合入 `2.0.2 (32)`）**：
  1. `src/platform/gnome50.ts`（`readClipboardImage`）：改用 `global.display.get_selection().transfer_async(SELECTION_CLIPBOARD, ...)` 流式读取剪贴板图片（保留 `St.Clipboard.get_content` 回退），绕过 GNOME Shell 46 X11 上 `St.Clipboard.get_content` 向 GJS 回调传递已释放 `GBytes*` 导致 `SIGBUS` 崩溃的 Shell 缺陷；在 X11 与 Wayland 50.1 均验证通过。
  2. `src/scroll/session.ts`（`abort()`）：改用 `this.dispose(false)` 延迟销毁 HUD 控件，消除长截图立即中止时触发的 `St-CRITICAL: st_widget_get_theme_node called on snapin-scroll-hud which is not in the stage`。

### 本轮自动化验证证据

- `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` 与 `pnpm typecheck` 通过（8 语种目录及未使用变量零错误）。
- `pnpm test`：**88/88** 全通过（含 12 组新增回归、192 组已知位移、256 组穷举等价对照、CoW 历史与 Base64 逐字节一致、真实 `render-worker` 逐像素差分、真实 `ai-worker` 回环 HTTP/SSE、10,000 次/入口 fuzz 与 OCR 故障注入）。
- `pnpm run package`（`259.4 KiB`）、`pnpm run package:ego`（`257.4 KiB`，≤ 260 KiB 上限）、`node scripts/ego-audit.mjs --require-archives`（`EGO_AUDIT_PASS`）与 `SHA256SUMS` 校验全部通过。
- **GNOME Shell 50.1 隔离会话全通过**：含上述 X11 修复回归后的 `default`、`V20`、`SCROLL`（及前轮 `EDIT`、`OCR`、`V14`、`V13`、`V12`、`REVERSED`、`REPEAT`），零 `-CRITICAL`。
- **Ubuntu 24.04 GNOME Shell 46.0 X11 端到端实测通过（[scripts/test-x11-ubuntu24.sh](../scripts/test-x11-ubuntu24.sh) + [tests/x11-probe.js](../tests/x11-probe.js)，`Xvfb :99` + `gnome-shell --x11` + `xdotool`）**：12 步全通过、零 `-CRITICAL`（`Meta.is_wayland_compositor() === false` / `XDG_SESSION_TYPE=x11`、冻结选区、顶栏图标点击、真实 X11 GTK4 窗口悬停与点选、F1 框选复制 + 外部 GTK 客户端读回 + 桌面 `F3` 剪贴板贴图、选区 `F3` 直贴保留文本剪贴板、贴图拖拽 / `P` 穿透与 `Ctrl+Shift+F3` 还原 / `D` 对比转编辑隐私固化 / 画板导出导入 3 贴图往返、`u` 隐私遮挡 + `8` 放大镜零泄漏校验 + `7` `xdotool` 文本输入、`Alt+F3` 剪贴板面板、长截图采样与干净中止、5 语种 1.0x–1.5x X11 首选项 `SNAPIN_PREFS_OK 34`、`disable()`/`enable()` 生命周期）。
- **GNOME Shell 46–49 Podman 容器兼容矩阵全通过（[scripts/test-gnome-matrix.sh](../scripts/test-gnome-matrix.sh)，rootless `podman 5.7.0`）**：最终构建在以下 4 个发行版容器均通过 `V20` + `default` + 5 语种 1.0x–1.5x GTK4 首选项（`SNAPIN_PREFS_OK 34`），零 `-CRITICAL`：
  - **GNOME Shell 46.0**（`ubuntu:24.04`）
  - **GNOME Shell 47.10**（`fedora:41`）
  - **GNOME Shell 48.8**（`fedora:42`）
  - **GNOME Shell 49.10**（`fedora:43`）
- **真实端到端自动化套件通过（`pnpm run test:e2e` / [tests/e2e-real.sh](../tests/e2e-real.sh)）**：在隔离 GNOME Shell 50.1 + 私有 PipeWire/WirePlumber + 本机 Mock OpenAI 视觉服务端下，零 `-CRITICAL` 全部通过（`SNAPIN_E2E_GTK_BOARD_OK`、`SNAPIN_E2E_VISION_OK`、`SNAPIN_E2E_SCREENCAST_OK`、`SNAPIN_E2E_ALL_OK`）。
- `bash tests/release-verify.sh` 通过：`PRIVACY_AUDIT_PASS`、`INSTALL_PASS`、`LIVE_UNINSTALL_PASS`；虚拟桌面性能基准 F1 中位 `16.84 ms`/P95 `17.35 ms`、1200×900 复制中位 `18.80 ms`/P95 `20.06 ms`、1080p F3 贴图中位 `16.53 ms`/P95 `17.36 ms`，内存 `deltaKiB = -8156`、`idleClean = true`。
- **边界说明**：以上均为隔离虚拟会话与容器实测，不替代物理 GPU 桌面观察（真显卡分数缩放撕裂、高刷手感、第三方扩展冲突已按用户决定暂不专项测试；X11 实测基于 `Xvfb` 单屏 1920×1080@1x，未覆盖物理 X11 多屏 RandR 分数缩放、纯 X11 下 Fcitx 5 候选窗层叠及 `Alt+F2 r` 重载 Shell）。

## 2.0.0 原交付结果

- 已移除倒数截图。聚焦贴图按 P 以默认 35% 不透明度穿透，Ctrl+Shift+F3 还原。支持矢量重编、隐私固化、放大镜、画板、横向长截图、表格、可选视觉与短录屏。
- 八语种校验、73 项测试、七个入口各万次 fuzz、60 样本 OCR 基准、双包和本地审计通过。GNOME Shell 50.1 十个主会话通过，另测真实 OCR 和 Fcitx 5。附加 Fcitx 会话有已知 IBus Engines 交接提示。
- `dist/v2.0.0/` 下的 .shell-extension.zip 用于 GitHub，.ego.zip 用于送审，SHA256SUMS 覆盖两者。产物和原始会话日志不入库。新 UUID 无同名旧包，回退跳过。临时目录迁移与重复执行通过。

## 下一步与边界

1. 开工前执行 `git status -sb`，核对 metadata.json、磁盘安装和 `gnome-extensions info`。原交付时旧 UUID 的磁盘版本为 1.2.1（27），运行版本为 1.2.0（26）。当前 UUID 的磁盘检查见上方代码审视。不要强制注销或重启 Shell。
2. 待用户安排实机核验双屏、录屏及取消清理、画板文件对话框、可选视觉服务和 GNOME 46–49 兼容。跨发行版、扩展样本及长期浸泡范围见计划。
3. 如获发布授权，先复核版本、哈希和[审核说明](release/ego-reviewer-notes.md)，再分别处理 GitHub 与 EGO。后续补丁遵循维护宪章。
