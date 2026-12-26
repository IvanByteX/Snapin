# Snapin 2.0.0 LTS 本地交接

2026-12-27 · main · 扩展版本 30 · `snapin@ivanbytex.github.io` · 未推送、未发布、未提交 EGO 审核。

[计划](PLAN.md) · [维护与复现](MAINTENANCE.md) · [验收报告](testing/report.md) · [脱敏日志及哈希](testing/v2.0.0/verification.log) · [使用手册](guides/zh-CN.md) · [历史交接](roadmap/v2.0/HANDOFF-CODEX.md)

## 本轮结果

- 已移除倒数截图。聚焦贴图按 P 以默认 35% 不透明度穿透，Ctrl+Shift+F3 还原。支持矢量重编、隐私固化、放大镜、画板、横向长截图、表格、可选视觉与短录屏。
- 八语种校验、73 项测试、七个入口各万次 fuzz、60 样本 OCR 基准、双包和本地审计通过。GNOME Shell 50.1 十个主会话通过，另测真实 OCR 和 Fcitx 5。附加 Fcitx 会话有已知 IBus Engines 交接提示。
- `dist/v2.0.0/` 下的 .shell-extension.zip 用于 GitHub，.ego.zip 用于送审，SHA256SUMS 覆盖两者。产物和原始会话日志不入库。新 UUID 无同名旧包，回退跳过。临时目录迁移与重复执行通过。

## 下一步与边界

1. 开工前执行 `git status -sb`，核对 metadata.json、磁盘安装和 `gnome-extensions info`。本轮未安装至用户桌面。初查旧 UUID 的磁盘版本为 1.2.1（27），运行版本为 1.2.0（26）。不要强制注销或重启 Shell。
2. 待用户安排实机核验双屏、录屏及取消清理、画板文件对话框、可选视觉服务和 GNOME 46–49 兼容。跨发行版、扩展样本及长期浸泡范围见计划。
3. 如获发布授权，先复核版本、哈希和[审核说明](release/ego-reviewer-notes.md)，再分别处理 GitHub 与 EGO。后续补丁遵循维护宪章。
