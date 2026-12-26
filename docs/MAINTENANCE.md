# Snapin 2.0.x LTS 维护宪章

2.0.0 功能冻结。补丁只接受可复现的崩溃、合成或资源回收问题，GNOME 兼容适配，以及安全加固和翻译勘误。新宿主需求见[跨平台契约](roadmap/v2.0/desktop-adapter-spec.md)。每个修复附合成复现、回归测试、适用版本与回退办法。

保留 `snapin@ivanbytex.github.io`、`org.gnome.shell.extensions.snapin` 和既有配置含义。迁移必须可重复执行，保留有效字段。升级时同步 package.json 与 metadata.json 的版本名，递增扩展整数版本。保留旧包和 SHA256SUMS，回退仅使用核验过的同 UUID 包。1.x 旧目录迁移与回退分开处理。

## 年度 GNOME 适配的 30 分钟流程

时间为目标，未通过时保留旧支持范围并记录阻塞。提前准备好新版本 GNOME OS 或 Fedora 测试虚拟机、Node 24、固定 pnpm 和测试依赖。

| 时间 | 操作 | 放行条件 |
| --- | --- | --- |
| 0–5 分钟 | 记录 Shell、Mutter、GJS 版本，在独立分支试用匹配的 `@girs/gnome-shell` 类型，运行 `pnpm typecheck` | 列清 API 变化与现有失败 |
| 5–12 分钟 | 先在 `src/platform/shell-bridge.ts` 和 `compat.ts` 探测能力。对缺失的效果和录屏入口降级，测试分支暂加新 Shell 主版本 | 不干扰 F1 拖选、F3 直贴、Print 和 IME |
| 12–25 分钟 | 按下节串行测试，在新旧 Shell 各核验生命周期与显示缩放 | 无新增 Critical、残留进程或越界访问，OCR 有引擎与无引擎分开记 |
| 25–30 分钟 | 确认版本范围，核对双包内容、校验值及[审核说明](release/ego-reviewer-notes.md)，更新双语指南、状态和报告 | 失败则撤回候选支持声明。发布和 EGO 送审单独授权 |

## 可复现门禁

在仓库根目录执行。每项用独立日志文件重定向，禁止并发重建或共用桌面配置。OCR 可另设 `SNAPIN_TEST_OCR_RUNTIME` 指向本机完整运行时后重跑。实机观测和隔离结果分栏记录。

```bash
set -euo pipefail
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm run test:fuzz
pnpm run package
pnpm run package:ego
pnpm run audit:ego
pnpm run bench:ocr
for suite in V20 V14 V13 V12 default REVERSED EDIT REPEAT SCROLL OCR; do
    if [[ $suite == default ]]; then bash tests/session.sh
    else env "SNAPIN_$suite=1" bash tests/session.sh
    fi
done
bash tests/release-verify.sh
(cd dist/v2.0.0 && sha256sum -c SHA256SUMS)
```

补丁版本应将最后一行目录换成实际版本。GitHub 提供安装 ZIP，EGO 仅提交 ≤260 KiB 的 .ego.zip，去除预编译 schema 和未使用的核心入口。保留脱敏日志，排除构建产物、临时会话与个人配置。不要覆盖用户扩展、强制注销或重启 Shell。

## 永不做清单

- 不加入图床、云账号、云同步、遥测、默认联网或静默保存。AI 仅在明确配置和触发时使用，图片另需视觉授权。
- 不监听剪贴板，不常驻守护进程，不接管 Print，不恢复倒数截图。
- 不捆绑可执行文件、WASM 大包或模型权重。录屏不扩展为剪辑、混音或摄像头直播工具。
- 不申请 unlock-dialog，不跨停用保留屏幕内容，不把敏感数据写入日志。
