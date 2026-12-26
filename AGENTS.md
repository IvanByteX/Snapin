# Snapin contributor guide for AI assistants

Read [current status and handoff](docs/STATUS.md) and [next tasks](docs/PLAN.md) before continuing development. See [CONTRIBUTING.md](CONTRIBUTING.md) for the repository map, tools and test matrix. The archived 1.0 plan describes historical scope.

- Check `git status -sb`, the current branch and `metadata.json` first. Preserve unrelated work. The checkout, installed extension and running GNOME session can all differ.
- Use Node 24 and the pinned pnpm version. Runtime code is TypeScript compiled for GJS and GNOME Shell 50 on Wayland. Keep Node APIs in tooling.
- Keep source strings in English and add Simplified Chinese to `po/zh_CN.po`. Regenerate catalogs with `pnpm typecheck`. Run `pnpm test`, then the relevant isolated GNOME suites. Run package-building suites one at a time.
- Preserve F1 drag, F3 direct pin without clipboard writes, system Print, IME preedit and offline operation. Use synthetic images for tests. Keep private data, local configuration, packages and temporary sessions out of commits.
- Separate isolated test results from physical desktop observations. Never force a logout or restart a user's Shell to load an extension. See the handoff for version checks.
- When behavior changes, update both guides and record completed work, evidence, unresolved checks and the next step in the shared docs. Keep these entry files short.
