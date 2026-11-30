# 应用里自动找 skill 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 在应用的「换一个 skill」对话框里列出自动找到的 skill，点一个只打开它，勾同一位置的几个一起打开。

**Architecture:** 查找是 `app/desktop.js` 里一个只依赖传入 `fs` 的函数；打开几个是给 `readFolder` 加 `only`，写回的越界检查从「一个 skill」推广到「选中的几个」；页面在对话框打开时调用查找并渲染列表。

**Tech Stack:** 原生 JS 模块，node:test，Playwright 整页检查。

**Spec:** `docs/superpowers/specs/2026-11-30-find-skills-design.md`

## Global Constraints

- 只读 `~/.claude/skills`、`~/.claude/plugins`、记下的文件夹（最多 10 个）；每个位置最多 200 个 `SKILL.md`；`SKILL.md` 大于 200 KB 不读。
- 插件和 synced 下的 skill 不写回。
- 从磁盘、模型、存储来的文字一律当文字，不当标记。
- 老的选文件夹、输入路径保持不变。

## Review Focus

- 记下的文件夹已被删掉或无权限：跳过并注明，列表其余照常。
- 同一个 skill 从两处找到（记下的就是 `~/.claude/skills`）：只列一次。
- 选几个打开后，落地改到未选中的同位置 skill：拒绝；新建的 skill 文件夹：允许。
- 一个记下的文件夹本身就是 skill：作为它所在位置下的一项出现，点开只开它。
- Windows 路径的反斜杠。

---

### Task 1: `findSkills`

**Files:** Modify `app/desktop.js`; Test `test/app-desktop.test.js`

**Produces:** `findSkills(fs, { home, recent = [] }) -> Promise<{ groups: [{ dir, kind: 'mine'|'synced'|'plugin'|'recent', label, readOnly, skills: [{ name, folder, dir, description, words }] }], skipped: [dir] }>`，`label` 是插件名或记下文件夹的名字（其余为空，显示名在 text.js）。

- [ ] 测试：`~/.claude/skills/a`、`synced/b`、插件 `plugins/cache/m/p/1.0/skills/c` 各分一组，synced 和插件 `readOnly`；`name` 取 frontmatter，`description` 取第一句；记下的仓库 `R/skills/x` 归入 `R/skills` 组；记下的 `~/.claude/skills` 不重复；记下但不存在的进 `skipped`；`node_modules`、`.git` 下的 `SKILL.md` 不算；记下的文件夹本身是 skill 时归入它的上级。
- [ ] 跑测试看它失败，实现，跑全套。
- [ ] Commit。

### Task 2: 打开几个，写回只写它们

**Files:** Modify `app/desktop.js`, `app/storage.js`; Test `test/app-desktop.test.js`, `test/app-storage.test.js`

**Produces:** `readFolder(fs, root, { only })`：只读 `root` 下这些文件夹，`base = root`，`single: false`。`outsideOf(folder, plan, existing = new Set())`：`folder.only` 时，顶层文件夹不在 `only` 里、且在 `existing`（磁盘上已有的顶层文件夹）里的改动算越界。`existingTops(fs, base, plan) -> Promise<Set>`。存储的 `folder` 保留 `only`（字符串数组，≤50 个）；新增 `recent`（≤10 个路径）。

- [ ] 测试：`only` 只读选中的；越界规则三种情况（选中的、未选中已存在的、新建的）；存储往返 `only` 和 `recent`，坏值丢掉。
- [ ] 失败、实现、全套、Commit。

### Task 3: 对话框里的列表

**Files:** Modify `app/main.js`, `app/text.js`, `app/style.css`（或现有样式文件）, `test/page/mock-claude.js`（如需）, `test/page/smoke.py`

- 对话框打开时（仅应用里）显示「正在找」，`findSkills` 完成后按组渲染：每行一个勾选框、名字（按钮，点了只开它）、描述、字数；组标题写位置和「只读」；勾选只在同组内，勾另一组的先清掉别组；「一起打开（N）」按钮。找不到时写明找过哪里。
- 点一个：`openFolder(skill.dir)`；一起打开：`openFolder(group.dir, { only })`，链接存 `only`。
- 每次成功打开把 `root` 记进 `recent`（去重、最新在前、最多 10 个），保存在会话里，换工作区不丢。
- 写回时 `existingTops` + `outsideOf`。
- [ ] 整页检查：mock 磁盘上有两组 skill；列表出现；点一个只开它；勾两个一起打开，关系图可见；勾另一组清掉前一组；落地到未选中的同位置 skill 被拒；关闭再开记下的文件夹出现在列表。
- [ ] 跑 `npm test` 和整页检查，Commit。

### Task 4: 文档、版本、发布

- [ ] README「装成 Mac 应用」加一条；CHANGELOG 0.1.2；`package.json` 0.1.2；帮助里一句。
- [ ] 重新发布页面；推分支、开 PR（合并后 GitHub 自动发 v0.1.2）。
