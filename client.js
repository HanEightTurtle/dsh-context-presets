// dsh-context-presets client half (v0.7.1).
//
// The main panel is the global catalog. Every edit is staged; "应用" writes.
// Tabs: entries / merged workspace-and-model bindings / overview. Profile
// management lives inline on the entries tab, and the channel list starts with
// "全部". A conversation-view tab shows the live session (enabled, disabled,
// and entries the session never had) and can edit the resolved preset's draft.
window.__ModuleLoader__.load({
  id: "dsh-context-presets",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    let react = require("react");
    const reactDom = require("react-dom");
    const { useCallback, useEffect, useMemo, useRef, useState } = react;
    const h = react.createElement;
    const createPortal = reactDom.createPortal;

    const LOCALE_NS = "context-presets";
    const ZH = {
      "common.close": "关闭",
      "common.add": "添加",
      "common.remove": "移除",
      "common.unknown": "未知",
      "common.listSeparator": "、",
      "page.title": "上下文预设",
      "page.subtitle": "全局目录",
      "page.busy": "处理中…",
      "page.rescan": "重新扫描",
      "page.refresh": "刷新",
      "page.loading": "加载中…",
      "page.apply.unsaved": "有未应用的修改",
      "page.apply.drafts": "预设草稿 {count} 个",
      "page.apply.bindings": "绑定",
      "page.apply.detail": "（{parts}）",
      "page.apply.apply": "应用",
      "page.apply.discard": "放弃",
      "page.tab.entries": "条目",
      "page.tab.bindings": "绑定",
      "page.tab.overview": "概览",
      "page.subtitle.global": "全局目录",
      "page.subtitle.session": "会话 {id}",
      "page.subtitle.captured": "捕获于 {time}",
      "page.subtitle.profile": "预设 {id}",
      "page.subtitle.chars": "{chars} 字符",
      "page.subtitle.host": "宿主 system {system} / tools {tools}",
      "page.subtitle.stale": "重启前保存",
      "page.subtitle.truncated": "已截断",
      "page.subtitle.none": "尚无全局目录：点“重新扫描”。",
      "page.subtitle.detail": "{count} 条 · 扫描于 {time}",
      "entries.target": "目标预设",
      "entries.draftBadge": "未应用",
      "entries.importedSuffix": "（导入）",
      "entries.untitled": "未命名",
      "entries.addSiblingTitle": "新增同级（仅复制当前预设 {label}）",
      "entries.addSiblingTreeTitle": "新增同级（复制当前预设 {label} 及其全部分支）",
      "entries.addBranchTitle": "新增分支（仅复制当前预设 {label}）",
      "entries.treeHint": "点击切换预设；+ 同级（仅当前），⧉ 同级（连同全部分支），↳ 分支（仅当前）；新预设会复制配置。",
      "entries.inheritHint": "分支是创建时复制的独立预设，创建后可自由修改，不再随父级变化。",
      "entries.branchHint": "此预设是分支：创建时复制自父级，现在可自由修改，不再随父级同步。",
      "entries.treeAria": "目标预设树",
      "entries.setDefault": "设为默认",
      "entries.delete": "删除",
      "entries.deleteTitle": "删除当前预设",
      "entries.deleteSubtreeTitle": "删除当前预设及其 {count} 个分支",
      "entries.deleteConfirm": "删除「{label}」及其 {count} 个分支？此操作不可撤销。",
      "entries.settings": "预设设置",
      "entries.settingsHide": "收起设置",
      "entries.export": "导出",
      "entries.exportAll": "导出全部",
      "entries.exportAllTitle": "导出当前预设及其全部分支（包含未应用的草稿）",
      "entries.import": "导入",
      "entries.enableAll": "全部启用",
      "entries.groupEnableAll": "全选",
      "entries.groupDisableAll": "取消全选",
      "entries.groupToggleTitle": "只作用于当前筛选出的这一组可修改条目",
      "entries.settingsHint": "开关即启用/禁用；这里只改预设本身。所有改动仍需顶部“应用”。",
      "entries.name": "名称",
      "entries.description": "描述",
      "entries.prefix": "persona 前缀",
      "entries.suffix": "persona 后缀",
      "entries.search": "搜索条目 / 来源 / 分组",
      "entries.count": "显示 {visible} / 共 {total} 条",
      "entries.visibleChars": "当前显示 {chars} 字符",
      "entries.empty.none": "还没有目录数据。点“重新扫描”生成全局目录。",
      "entries.empty.channel": "这个通道目前没有条目。",
      "entries.empty.filtered": "当前过滤条件下没有条目。",
      "entries.step": "step {step}",
      "entries.badge.overridden": "已改写",
      "entries.badge.risk": "风险",
      "entries.badge.riskTitle": "宿主环境事实：禁用或改写后，模型将不知道当前工作目录 / 沙箱 / 审批状态",
      "entries.badge.ineffective": "开关未生效",
      "entries.badge.ineffectiveTitle": "该工具由当前会话作用域自行注册，restrict 无法从请求中移除（调用已由 guard 拦截）",
      "entries.badge.ptc": "SDK 内",
      "entries.size": "{chars} 字符",
      "entries.action.edit": "原文/编辑",
      "entries.action.view": "查看",
      "toggle.on": "已启用：点击禁用",
      "toggle.off": "已禁用：点击启用",
      "channel.all": "全部",
      "channel.sections": "系统提示段落",
      "channel.contexts": "运行时上下文",
      "channel.tools": "工具 schema",
      "channel.skills": "技能目录",
      "channel.messages": "会话中注入",
      "status.all": "全部状态",
      "status.on": "已启用",
      "status.off": "已禁用",
      "status.modified": "已修改",
      "origin.all": "全部来源",
      "origin.builtin": "DSH 自带",
      "origin.preset": "Agent 预设",
      "origin.plugin": "插件",
      "origin.mcp": "MCP",
      "origin.skill": "技能",
      "origin.message": "会话注入",
      "origin.presetText": "Agent 预设 · {provider}",
      "origin.pluginText": "插件 · {provider}",
      "origin.mcpText": "MCP · {provider}",
      "origin.skillText": "技能 · {provider}",
      "origin.messageText": "会话注入 · {name}",
      "bindings.heading": "工作区 / 模型 → 预设",
      "bindings.hint": "绑定表从上到下匹配，命中第一行即停止。一行可以只填工作区、只填模型，或两者都填；两者都填最具体，只填一项的行会自动排到最后。拖动左侧手柄可调整同一组内的先后顺序（手柄聚焦后也可用 ↑ / ↓）。工作区按绝对路径精确匹配；模型支持 * 和前缀通配（如 gpt-6.2-*）。被上面更宽或相同的行完全覆盖、运行时永远不会命中的行会标为「优先级无效」。",
      "bindings.workspace": "工作区",
      "bindings.discard": "放弃绑定草稿",
      "bindings.workspacePlaceholder": "留空表示不限工作区",
      "bindings.model": "模型",
      "bindings.modelPlaceholder": "留空表示不限模型；* 或 gpt-6.2-*",
      "bindings.profile": "预设",
      "bindings.known": "已知工作区",
      "bindings.none": "宿主还没有已注册的工作区；可以直接输入绝对路径。",
      "bindings.empty": "还没有绑定；点「添加」创建一行。",
      "bindings.invalid": "优先级无效",
      "bindings.invalidTitle": "上面已有更宽或相同的行覆盖了这一行，运行时不会命中；可以调整行顺序或删掉它。",
      "bindings.dragTitle": "拖动排序",
      "bindings.dragAria": "第 {index} 行，共 {count} 行；拖动或按上下方向键排序",
      "overview.estimate": "条目预估（字符）",
      "overview.estimateNote": "按当前选中预设的已启用条目估算",
      "overview.total": "预设合计",
      "overview.entries": "启用条目",
      "overview.sections": "系统提示段落",
      "overview.contexts": "运行时上下文",
      "overview.tools": "工具 schema",
      "overview.note.estimate": "禁用条目不计入；改写按草稿文本长度计算；persona 前后缀计入段落。这里只估算预设本身，不读取会话实测。",
      "overview.note.persona": "persona 前后缀另计 {chars} 字符。",
      "overview.skills": "技能目录",
      "overview.heaviest": "最重的分组",
      "overview.group": "{chars} 字符 · {count} 条",
      "overview.notes": "说明",
      "overview.empty": "还没有全局目录数据。",
      "sessionView.label": "上下文",
      "sessionView.title": "会话上下文",
      "sessionView.editable": "可编辑预设 · 下一步生效",
      "sessionView.applied": "已应用到预设，下一步生效",
      "sessionView.subtitle": "会话 {id} · 捕获于 {time}",
      "sessionView.profile": "预设 {id}",
      "sessionView.counts": "启用 {on} · 禁用 {off} · 此会话未带 {absent}",
      "sessionView.chars": "实际内容 {chars} 字符",
      "sessionView.host": "宿主 system {system} / tools {tools}",
      "sessionView.empty": "尚无会话捕获：在当前会话发一条消息后刷新。",
      "sessionView.status.on": "启用",
      "sessionView.status.off": "禁用",
      "sessionView.status.absent": "此会话未带",
      "drawer.loading": "读取原文…",
      "drawer.hint": "下面是该条目的源文本。修改会进入当前预设的草稿，点顶部的“应用”才写盘。",
      "drawer.stage": "加入草稿",
      "drawer.reset": "还原默认",
      "drawer.size": "{chars} 字符 · 源 {source} 字符",
      "drawer.risk": "这是宿主环境事实：禁用或改写后，模型将不再知道当前工作目录 / 沙箱状态 / 审批状态。",
      "drawer.missing": "这次捕获里没有这条。先发一条消息，或点“重新扫描”。",
      "drawer.targetGone": "目标预设已被删除；这里的编辑内容保留供复制，但不会写入其他预设。",
      "share.export": "导出预设",
      "share.exportAll": "导出预设及分支",
      "share.import": "导入预设",
      "share.exportHint": "复制下面的 JSON 分享给别人。导出的是当前草稿（未应用的修改也会包含）。",
      "share.exportAllHint": "复制下面的 JSON 分享给别人。导出的是当前预设及其全部分支的草稿（未应用的修改也会包含）。",
      "share.importHint": "粘贴别人的预设或预设树 JSON；导入后作为新预设（分支保持树形层级），不会覆盖现有预设。",
      "share.copy": "复制到剪贴板",
      "share.copied": "已复制",
      "share.copyFailed": "复制失败，请手动全选复制",
      "share.readClipboard": "从剪贴板填充",
      "share.readFailed": "读取剪贴板失败，请手动粘贴",
      "share.importAction": "导入",
      "share.invalid": "不是有效的预设 JSON",
      "share.invalidTree": "预设树格式无效：包含重复 id 或循环父子关系",
      "share.missingFields": "预设缺少 sections/contexts/tools/skills 字段",
      "notice.copied": "已复制当前预设到剪贴板",
      "notice.copiedAll": "已复制当前预设及全部分支到剪贴板",
      "notice.imported": "已导入：{label}",
      "notice.importedMany": "已导入 {count} 个预设：{label}",
      "notice.created": "已新增：{label}（{id}）",
      "notice.alsoSaved": "同时保存了草稿：{labels}",
      "notice.deleted": "已删除：{label}",
      "notice.deletedTree": "已删除：{label} 及其 {count} 个分支",
      "chip.aria": "上下文预设：点击切换本会话",
      "chip.label": "预设 {label}",
      "chip.label.plain": "预设",
      "chip.pendingSend": " · 待发送",
      "chip.notConnected": "当前会话未连接；请从左侧「上下文预设」面板查看。",
      "chip.session": "会话 {id} · {status}",
      "chip.status.manual": "手动固定",
      "chip.status.autoPinned": "自动绑定（按绑定表）",
      "chip.status.autoWorkspace": "自动绑定（工作区行）",
      "chip.status.autoUnpinned": "自动绑定（尚未发送）",
      "chip.autoPinned": "自动（按绑定表重新匹配）",
      "chip.autoWorkspace": "自动（当前命中工作区行）",
      "chip.autoUnpinned": "自动（按绑定表预览）",
      "chip.workspaceBinding": "工作区绑定：{label}",
      "chip.default": "默认",
      "chip.footer.manual": "已手动固定；切换模型不会改变本会话，预设内容修改在下一步生效。",
      "chip.footer.autoPinned": "自动模式按绑定表从上到下匹配；切换模型会重新匹配；预设内容修改在下一步生效。",
      "chip.footer.autoWorkspace": "自动模式按绑定表匹配，当前命中带工作区的行；切换模型仍会按表重新匹配；预设内容修改在下一步生效。",
      "chip.footer.autoUnpinned": "发送第一条消息后固定预设名；之前切换模型会按绑定表重新匹配。",
      "chip.switching": "切换中…",
      "chip.switchFailed": "未能切换预设，请重试。",
      "chip.syncFailed": "模型选择尚未同步。请重新选择自动或所需预设。",
      "chip.auto": "自动",
      "panel.label": "上下文预设",
    };
    const EN = {
      "common.close": "Close",
      "common.add": "Add",
      "common.remove": "Remove",
      "common.unknown": "Unknown",
      "common.listSeparator": ", ",
      "page.title": "Context presets",
      "page.subtitle": "Global catalog",
      "page.busy": "Working…",
      "page.rescan": "Rescan",
      "page.refresh": "Refresh",
      "page.loading": "Loading…",
      "page.apply.unsaved": "Unsaved changes",
      "page.apply.drafts": "{count} profile draft(s)",
      "page.apply.bindings": "bindings",
      "page.apply.detail": " ({parts})",
      "page.apply.apply": "Apply",
      "page.apply.discard": "Discard",
      "page.tab.entries": "Entries",
      "page.tab.bindings": "Bindings",
      "page.tab.overview": "Overview",
      "page.subtitle.global": "Global catalog",
      "page.subtitle.session": "Session {id}",
      "page.subtitle.captured": "captured {time}",
      "page.subtitle.profile": "profile {id}",
      "page.subtitle.chars": "{chars} chars",
      "page.subtitle.host": "host system {system} / tools {tools}",
      "page.subtitle.stale": "saved before restart",
      "page.subtitle.truncated": "truncated",
      "page.subtitle.none": "No global catalog yet: press “Rescan”.",
      "page.subtitle.detail": "{count} rows · scanned {time}",
      "entries.target": "Profile",
      "entries.draftBadge": "Unsaved",
      "entries.importedSuffix": " (imported)",
      "entries.untitled": "Untitled",
      "entries.addSiblingTitle": "Add sibling (current profile only: {label})",
      "entries.addSiblingTreeTitle": "Add sibling with all its branches (clone {label} and descendants)",
      "entries.addBranchTitle": "Add branch (current profile only: {label})",
      "entries.treeHint": "Click a row to switch. + sibling (current only), ⧉ sibling with all branches, ↳ branch (current only); new profiles clone the row's config.",
      "entries.inheritHint": "A branch is an independent copy made at creation; edit it freely afterwards without affecting the parent.",
      "entries.branchHint": "This branch was copied from its parent at creation and is now edited independently; changes no longer follow the parent.",
      "entries.treeAria": "Target profile tree",
      "entries.setDefault": "Set default",
      "entries.delete": "Delete",
      "entries.deleteTitle": "Delete this profile",
      "entries.deleteSubtreeTitle": "Delete this profile and its {count} branches",
      "entries.deleteConfirm": "Delete “{label}” and its {count} branches? This cannot be undone.",
      "entries.settings": "Profile settings",
      "entries.settingsHide": "Hide settings",
      "entries.export": "Export",
      "entries.exportAll": "Export all",
      "entries.exportAllTitle": "Export this profile with all its branches (including unapplied drafts)",
      "entries.import": "Import",
      "entries.enableAll": "Enable all",
      "entries.groupEnableAll": "Select all",
      "entries.groupDisableAll": "Clear all",
      "entries.groupToggleTitle": "Applies to the current editable rows of this filtered group only",
      "entries.settingsHint": "Toggles include or exclude an entry; these fields change the profile itself. Changes still need “Apply”.",
      "entries.name": "Name",
      "entries.description": "Description",
      "entries.prefix": "Persona prefix",
      "entries.suffix": "Persona suffix",
      "entries.search": "Search entries / origin / group",
      "entries.count": "Showing {visible} of {total}",
      "entries.visibleChars": "{chars} chars shown",
      "entries.empty.none": "No catalog yet. Press “Rescan” to build a global catalog.",
      "entries.empty.channel": "No entries in this channel.",
      "entries.empty.filtered": "No entries match the current filters.",
      "entries.step": "step {step}",
      "entries.badge.overridden": "Rewritten",
      "entries.badge.risk": "Risk",
      "entries.badge.riskTitle": "Host environment fact: after disabling or rewriting it the model no longer knows the working directory / sandbox / approval state",
      "entries.badge.ineffective": "Toggle inactive",
      "entries.badge.ineffectiveTitle": "Registered in the session's own scope; restrict cannot remove it from the request (calls are blocked by a guard)",
      "entries.badge.ptc": "Inside SDK",
      "entries.size": "{chars} chars",
      "entries.action.edit": "Source / edit",
      "entries.action.view": "View",
      "toggle.on": "Enabled: click to disable",
      "toggle.off": "Disabled: click to enable",
      "channel.all": "All",
      "channel.sections": "Prompt sections",
      "channel.contexts": "Runtime context",
      "channel.tools": "Tool schemas",
      "channel.skills": "Skill catalog",
      "channel.messages": "Session injections",
      "status.all": "All states",
      "status.on": "Enabled",
      "status.off": "Disabled",
      "status.modified": "Modified",
      "origin.all": "All sources",
      "origin.builtin": "DSH built-in",
      "origin.preset": "Agent preset",
      "origin.plugin": "Plugin",
      "origin.mcp": "MCP",
      "origin.skill": "Skill",
      "origin.message": "Session injection",
      "origin.presetText": "Agent preset · {provider}",
      "origin.pluginText": "Plugin · {provider}",
      "origin.mcpText": "MCP · {provider}",
      "origin.skillText": "Skill · {provider}",
      "origin.messageText": "Session injection · {name}",
      "bindings.heading": "Workspace / model → profile",
      "bindings.discard": "Discard binding draft",
      "bindings.hint": "Matches top to bottom and stops at the first hit. A row may fill only a workspace, only a model, or both; rows filling both are the specific ones, and single-field rows are kept last automatically. Drag the handle on the left to reorder a row within its group (or focus the handle and use ↑ / ↓). Workspaces match by absolute path; models accept * and prefix wildcards (gpt-6.2-*). A row fully covered by a broader or identical row above is marked “Shadowed” because it can never be reached.",
      "bindings.workspace": "Workspace",
      "bindings.workspacePlaceholder": "Empty means any workspace",
      "bindings.model": "Model",
      "bindings.modelPlaceholder": "Empty means any model; * or gpt-6.2-*",
      "bindings.profile": "Profile",
      "bindings.known": "Known workspaces",
      "bindings.none": "The host has no registered workspaces yet; type an absolute path directly.",
      "bindings.empty": "No bindings yet; press “Add” to create a row.",
      "bindings.invalid": "Shadowed",
      "bindings.invalidTitle": "A broader or identical row above already covers this one, so it never matches; reorder or remove it.",
      "bindings.dragTitle": "Drag to reorder",
      "bindings.dragAria": "Row {index} of {count}; drag or use the arrow keys to reorder",
      "overview.estimate": "Entry estimate (chars)",
      "overview.estimateNote": "Estimated from the selected preset's enabled entries",
      "overview.total": "Preset total",
      "overview.entries": "Enabled entries",
      "overview.sections": "Prompt sections",
      "overview.contexts": "Runtime contexts",
      "overview.tools": "Tool schemas",
      "overview.note.estimate": "Disabled entries are excluded; rewrites use the draft text length; the persona prefix/suffix counts toward sections. This estimates the preset only, not a session measurement.",
      "overview.note.persona": "The persona prefix/suffix adds {chars} chars.",
      "overview.skills": "Skill catalog",
      "overview.heaviest": "Heaviest groups",
      "overview.group": "{chars} chars · {count} rows",
      "overview.notes": "Notes",
      "overview.empty": "No global catalog yet.",
      "sessionView.label": "Context",
      "sessionView.title": "Session context",
      "sessionView.editable": "Editable preset · applies next step",
      "sessionView.applied": "Applied to the preset; takes effect on the next step",
      "sessionView.subtitle": "Session {id} · captured {time}",
      "sessionView.profile": "profile {id}",
      "sessionView.counts": "{on} enabled · {off} disabled · {absent} not included",
      "sessionView.chars": "{chars} chars actually included",
      "sessionView.host": "host system {system} / tools {tools}",
      "sessionView.empty": "No session capture yet: send a message in this session, then refresh.",
      "sessionView.status.on": "Enabled",
      "sessionView.status.off": "Disabled",
      "sessionView.status.absent": "Not included",
      "drawer.loading": "Reading the source…",
      "drawer.hint": "The entry's source text. Edits go into the current profile draft and are written only by “Apply”.",
      "drawer.stage": "Add to draft",
      "drawer.reset": "Reset to default",
      "drawer.size": "{chars} chars · source {source} chars",
      "drawer.risk": "Host environment fact: after disabling or rewriting it the model no longer knows the working directory / sandbox / approval state.",
      "drawer.missing": "This capture has no such entry. Send a message, or press “Rescan”.",
      "drawer.targetGone": "The target profile was deleted; this edit stays here so you can copy it, but it will not be written to another profile.",
      "share.export": "Export profile",
      "share.exportAll": "Export profile and branches",
      "share.import": "Import profile",
      "share.exportHint": "Copy the JSON below to share it. The current draft is exported, including unapplied edits.",
      "share.exportAllHint": "Copy the JSON below to share it. The current profile and all its branches are exported, including unapplied edits.",
      "share.importHint": "Paste a profile or profile-tree JSON; it is imported as new profile(s) with the tree hierarchy preserved and never overwrites existing profiles.",
      "share.copy": "Copy to clipboard",
      "share.copied": "Copied",
      "share.copyFailed": "Copy failed; select and copy manually",
      "share.readClipboard": "Fill from clipboard",
      "share.readFailed": "Could not read the clipboard; paste manually",
      "share.importAction": "Import",
      "share.invalid": "Not a valid profile JSON",
      "share.invalidTree": "Invalid profile tree: duplicate ids or a cyclic parent link",
      "share.missingFields": "Profile is missing sections/contexts/tools/skills",
      "notice.copied": "Current profile copied to the clipboard",
      "notice.copiedAll": "Current profile and all branches copied to the clipboard",
      "notice.imported": "Imported: {label}",
      "notice.importedMany": "Imported {count} profiles: {label}",
      "notice.created": "Created: {label} ({id})",
      "notice.alsoSaved": "Also saved drafts: {labels}",
      "notice.deleted": "Deleted: {label}",
      "notice.deletedTree": "Deleted: {label} and its {count} branches",
      "chip.aria": "Context presets: switch this session",
      "chip.label": "Preset {label}",
      "chip.label.plain": "Preset",
      "chip.pendingSend": " · not sent yet",
      "chip.notConnected": "No connected session; open the “Context presets” panel in the sidebar.",
      "chip.session": "Session {id} · {status}",
      "chip.status.manual": "manual",
      "chip.status.autoPinned": "auto (by binding table)",
      "chip.status.autoWorkspace": "auto (workspace row)",
      "chip.status.autoUnpinned": "auto (not sent yet)",
      "chip.autoPinned": "Auto (re-match the table)",
      "chip.autoWorkspace": "Auto (current row has a workspace)",
      "chip.autoUnpinned": "Auto (table preview)",
      "chip.workspaceBinding": "Workspace binding: {label}",
      "chip.default": "default",
      "chip.footer.manual": "Manually pinned; switching models leaves this session unchanged, and profile edits apply on the next step.",
      "chip.footer.autoPinned": "Auto mode matches the binding table top to bottom and re-matches on a model switch. Profile edits apply on the next step.",
      "chip.footer.autoWorkspace": "Auto mode matches the binding table and the current row includes a workspace; switching models still re-matches the table. Profile edits apply on the next step.",
      "chip.footer.autoUnpinned": "Pins the profile name after the first message; before that, a model switch re-matches the table.",
      "chip.switching": "Switching…",
      "chip.switchFailed": "Could not switch presets. Please try again.",
      "chip.syncFailed": "Model selection has not synced. Select Auto or your preferred preset again.",
      "chip.auto": "Auto",
      "panel.label": "Context presets",
    };
    function fallbackText(key, params) {
      // Host locale binding supplies zh/en; anything else reads English, which
      // is the documented fallback (0.1.x fell back to Chinese here).
      const template = EN[key] !== undefined ? EN[key] : (ZH[key] !== undefined ? ZH[key] : key);
      if (!params) return template;
      return template.replace(/\{([a-z][a-z0-9_]*)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])));
    }
    let t = fallbackText;

    // Shared modal behavior: focus the card, keep Tab inside it, close on
    // Escape, and give focus back to whatever opened it.
    function useDialogFocus(cardRef, onClose) {
      const closeRef = useRef(onClose);
      closeRef.current = onClose;
      useEffect(() => {
        const doc = typeof document === "undefined" ? null : document;
        const card = cardRef.current;
        const previous = doc === null ? null : doc.activeElement;
        if (card !== null && typeof card.focus === "function") card.focus();
        if (doc === null) return undefined;
        const onKey = (event) => {
          if (event.key === "Escape") { closeRef.current(); return; }
          if (event.key !== "Tab" || card === null) return;
          const nodes = Array.from(card.querySelectorAll("button, textarea, input, select, a[href], [tabindex]:not([tabindex='-1'])"));
          const focusable = nodes.filter((node) => node.disabled !== true && node.getClientRects().length > 0);
          if (focusable.length === 0) { event.preventDefault(); card.focus(); return; }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey) {
            if (doc.activeElement === first || doc.activeElement === card) { event.preventDefault(); last.focus(); }
          } else if (doc.activeElement === last) {
            event.preventDefault(); first.focus();
          }
        };
        doc.addEventListener("keydown", onKey);
        return () => {
          doc.removeEventListener("keydown", onKey);
          if (previous !== null && typeof previous.focus === "function") previous.focus();
        };
      }, [cardRef]);
    }

    const RPC_CHANNEL = "/context-presets-rpc";
    const PANEL_ID = "context-presets";
    let bridge = null;
    let modelDirectories = null;

    function readModelSelection(sessionId) {
      if (!modelDirectories || typeof modelDirectories.directoryFor !== "function" || !sessionId) return null;
      try {
        const directory = modelDirectories.directoryFor(sessionId);
        const store = directory && directory.store;
        const state = store && typeof store.getSnapshot === "function" ? store.getSnapshot() : null;
        const choice = state && (state.pending || state.current);
        if (!choice || typeof choice.model !== "string" || choice.model.length === 0) return null;
        const selection = { model: choice.model };
        if (typeof choice.provider === "string" && choice.provider.length > 0) selection.provider = choice.provider;
        return selection;
      } catch (error) { return null; }
    }

    function pickSessionId(props) {
      const candidates = [
        props && props.sessionId,
        props && props.session && props.session.id,
        props && props.conversation && props.conversation.sessionId,
        props && props.conversation && props.conversation.session && props.conversation.session.id,
      ];
      for (const candidate of candidates) if (typeof candidate === "string" && candidate.length > 0) return candidate;
      return null;
    }


    function rpc(endpoint, payload) {
      if (bridge === null) return Promise.reject(new Error("connection is unavailable"));
      return bridge(endpoint, payload || {}).then((result) => {
        if (result && result.ok === true) return result.value;
        throw new Error(result && result.error ? result.error.message : "RPC failed");
      });
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (error) { /* fall through to execCommand */ }
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok === true;
      } catch (error) { return false; }
    }

    async function readText() {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
          const text = await navigator.clipboard.readText();
          if (typeof text === "string" && text.trim().length > 0) return text;
        }
      } catch (error) { /* permission or insecure context */ }
      return null;
    }

    function sharePayload(profile) {
      return JSON.stringify({ kind: "dsh-context-presets/profile", version: 1, exportedAt: new Date().toISOString(), profile }, null, 2);
    }

    function shareTreePayload(profiles) {
      return JSON.stringify({ kind: "dsh-context-presets/profile", version: 2, exportedAt: new Date().toISOString(), profiles }, null, 2);
    }

    function parseShare(input) {
      const raw = JSON.parse(input);
      let profiles;
      if (raw && Array.isArray(raw.profiles)) profiles = raw.profiles;
      else profiles = [raw && raw.profile ? raw.profile : raw];
      if (profiles.length === 0) throw new Error(t("share.invalid"));
      for (const profile of profiles) {
        if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new Error(t("share.invalid"));
        if (!profile.sections || !profile.contexts || !profile.tools || !profile.skills) throw new Error(t("share.missingFields"));
      }
      return profiles;
    }

    // Exported profiles carry their full independent config; the tree edge is
    // kept for layout and the selected root is flattened into a standalone root.
    function subtreeExportProfiles(profiles, drafts, rootId) {
      const savedById = new Map((profiles || []).map((profile) => [profile.id, profile]));
      const idList = [...savedById.keys(), ...Object.keys(drafts || {})];
      return profileSubtree(profiles, rootId).map(({ profile }, index) => {
        const resolved = effectiveDraftProfile(profile.id, drafts || {}, savedById, idList) || profile;
        const copy = JSON.parse(JSON.stringify(resolved));
        delete copy.own;
        if (index === 0) {
          copy.parentId = null;
        } else {
          copy.parentId = profileParent(profile, idList);
        }
        return copy;
      });
    }

    // Imports become new roots (or a new root tree). A single-token id has no
    // parent under the profile-tree rule, so an imported branch keeps its full
    // config.
    function importedRootId(profiles, drafts, extraIds) {
      const ids = new Set([
        ...profiles.map((profile) => profile.id),
        ...Object.keys(drafts || {}),
        ...(extraIds || []),
      ]);
      let n = 1;
      let id = "imported";
      while (ids.has(id)) { n += 1; id = "imported" + n; }
      return id;
    }

    // Rebuild an imported tree under fresh ids, preserving explicit parent
    // edges. Every profile is created atomically so a bad tree cannot leave a
    // dangling branch behind.
    function buildImportedProfiles(incoming, existingIds) {
      const byId = new Map();
      const entries = [];
      for (const profile of incoming) {
        const rawId = typeof profile.id === "string" ? profile.id.trim() : "";
        const id = rawId.length > 0 ? rawId : (incoming.length === 1 ? "__imported__" : "");
        if (id.length === 0 || byId.has(id)) throw new Error(t("share.invalidTree"));
        byId.set(id, profile);
        entries.push({ id, profile });
      }
      const ids = new Set(byId.keys());
      const parentOf = new Map();
      const children = new Map();
      const roots = [];
      for (const { id, profile } of entries) {
        const parent = profileParent(profile, ids);
        parentOf.set(id, parent);
        if (parent === null) {
          roots.push(id);
          continue;
        }
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(id);
      }
      const used = new Set(existingIds || []);
      const copies = [];
      const visited = new Set();
      const build = (oldId, newId, newParentId, isRoot) => {
        if (visited.has(oldId)) throw new Error(t("share.invalidTree"));
        visited.add(oldId);
        const source = byId.get(oldId);
        const copy = JSON.parse(JSON.stringify(source));
        copy.id = newId;
        copy.parentId = newParentId;
        delete copy.own;
        if (isRoot) {
          const label = typeof copy.label === "string" && copy.label.trim().length > 0 ? copy.label.trim() : newId;
          copy.label = label + t("entries.importedSuffix");
        }
        copies.push(copy);
        for (const childOldId of children.get(oldId) || []) {
          const childNewId = firstFreeChildId(newId, [...used]);
          used.add(childNewId);
          build(childOldId, childNewId, newId, false);
        }
      };
      for (const rootOldId of roots) {
        const rootNewId = importedRootId([], null, used);
        used.add(rootNewId);
        build(rootOldId, rootNewId, null, true);
      }
      if (visited.size !== incoming.length) throw new Error(t("share.invalidTree"));
      return copies;
    }

    const CHANNELS = [
      { key: "all" },
      { key: "sections" },
      { key: "contexts" },
      { key: "tools" },
      { key: "skills" },
      { key: "messages" },
    ];
    const DATA_CHANNELS = ["sections", "contexts", "tools", "skills", "messages"];
    // The global entry catalog also lists session-injection kinds; the
    // per-session Context view shows the exact step rows.
    // The global catalog also lists observed session-injection kinds (without
    // conversation bodies), so every context source is visible from one page.
    const MAIN_CHANNELS = CHANNELS;
    const MAIN_DATA_CHANNELS = DATA_CHANNELS;
    const PROFILE_CHANNELS = ["sections", "contexts", "skills", "tools", "messages"];
    const channelLabel = (key) => t("channel." + key);
    const charsOf = (value) => t("entries.size", { chars: fmt(value) });

    const ORIGINS = [
      { key: "all" },
      { key: "builtin" },
      { key: "preset" },
      { key: "plugin" },
      { key: "mcp" },
      { key: "skill" },
      { key: "message" },
    ];
    const MAIN_ORIGINS = ORIGINS;
    const STATUS = [
      { key: "all" },
      { key: "on" },
      { key: "off" },
      { key: "modified" },
    ];
    const SESSION_STATUS = [
      { key: "all" },
      { key: "on" },
      { key: "off" },
      { key: "absent" },
    ];

    const CSS = [
      ".cp-page{height:100%;overflow:auto;box-sizing:border-box;padding:0 32px 56px;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);}",
      ".cp-session-page{padding:0 24px 40px;flex:1;min-height:0;}",
      ".cp-status{font-size:11px;line-height:1;padding:3px 7px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);flex:0 0 auto;white-space:nowrap;}",
      ".cp-status.on{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);}",
      ".cp-status.off{color:var(--dsw-alias-state-error-primary,#d33);border-color:var(--dsw-alias-state-error-primary,#d33);}",
      ".cp-status.absent{color:var(--dsw-alias-label-secondary);opacity:.75;}",
      ".cp-row-off{opacity:.72;}",
      ".cp-row-absent{opacity:.55;}",
      ".cp-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-top:26px;}",
      ".cp-title{font-size:20px;font-weight:600;line-height:1.4;}",
      ".cp-sub{margin-top:6px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);}",
      ".cp-grow{flex:1;}",
      ".cp-tabs{display:flex;gap:18px;margin-top:16px;border-bottom:0.5px solid var(--dsw-alias-border-l2);}",
      ".cp-tab{height:34px;padding:0 2px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;cursor:pointer;}",
      ".cp-tab.active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);}",
      ".cp-apply{display:flex;align-items:center;gap:10px;margin-top:14px;padding:9px 12px;border-radius:var(--dsw-radius-md);border:0.5px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-module-platform);font-size:12px;}",
      ".cp-error{margin-top:12px;padding:9px 12px;border-radius:var(--dsw-radius-md);border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-state-error-primary,#d33);background:var(--dsw-alias-bg-layer-1);font-size:12px;}",
      ".cp-notice{margin-top:12px;padding:8px 12px;border-radius:var(--dsw-radius-md);border:0.5px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-module-platform);font-size:12px;}",
      ".cp-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0;}",
      ".cp-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:var(--dsw-radius-md,8px);border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer;white-space:nowrap;}",
      ".cp-btn:hover{background:var(--dsw-alias-bg-module-platform);}",
      ".cp-btn.primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground);}",
      ".cp-btn.primary:hover{opacity:.9;background:var(--dsw-alias-brand-primary);}",
      ".cp-btn.danger{color:var(--dsw-alias-state-error-primary,#d33);}",
      ".cp-btn:disabled{opacity:.45;cursor:default;}",
      ".cp-input,.cp-select{height:28px;padding:0 8px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;font-family:var(--dsw-font-family);}",
      ".cp-search{width:220px;}",
      ".cp-channels{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 0;}",
      ".cp-channel{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;}",
      ".cp-channel.active{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary);}",
      ".cp-count{font-size:11px;color:var(--dsw-alias-label-secondary);}",
      ".cp-group{margin-top:12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);overflow:hidden;}",
      ".cp-group-head{display:flex;align-items:center;gap:8px;padding:7px 12px;background:var(--dsw-alias-bg-module-platform);cursor:pointer;font-size:12px;font-weight:500;}",
      ".cp-caret{width:12px;color:var(--dsw-alias-label-secondary);}",
      ".cp-row{display:flex;align-items:center;gap:9px;padding:7px 12px;border-top:0.5px solid var(--dsw-alias-border-l2);font-size:12px;}",
      ".cp-row:hover{background:var(--dsw-alias-bg-module-platform);}",
      ".cp-name{font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all;min-width:120px;}",
      ".cp-badge{font-size:11px;line-height:16px;padding:0 7px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);white-space:nowrap;}",
      ".cp-badge.accent{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);}",
      ".cp-badge.warn{border-color:var(--dsw-alias-state-error-primary,#d33);color:var(--dsw-alias-state-error-primary,#d33);}",
      ".cp-size{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}",
      ".cp-muted{font-size:11px;color:var(--dsw-alias-label-secondary);}",
      ".cp-link{border:0;background:transparent;color:var(--dsw-alias-brand-primary);font-size:12px;cursor:pointer;padding:0;}",
      ".cp-empty{margin-top:16px;padding:26px;text-align:center;border:0.5px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);color:var(--dsw-alias-label-secondary);font-size:12px;}",
      ".cp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px;}",
      ".cp-kpi{padding:12px 14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);}",
      ".cp-kpi-label{font-size:11px;color:var(--dsw-alias-label-secondary);}",
      ".cp-kpi-value{margin-top:4px;font-size:18px;font-weight:600;font-variant-numeric:tabular-nums;}",
      ".cp-kpi-note{margin-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary);}",
      ".cp-card{margin-top:12px;padding:14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);}",
      ".cp-card-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;font-size:13px;font-weight:500;}",
      ".cp-field{display:flex;flex-direction:column;gap:5px;margin-top:10px;}",
      ".cp-field > span{font-size:11px;color:var(--dsw-alias-label-secondary);}",
      ".cp-textarea{width:100%;box-sizing:border-box;min-height:100px;padding:8px 10px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;resize:vertical;}",
      ".cp-table{width:100%;border-collapse:collapse;font-size:12px;}",
      ".cp-table th{text-align:left;font-weight:500;color:var(--dsw-alias-label-secondary);padding:6px 8px;border-bottom:0.5px solid var(--dsw-alias-border-l2);}",
      ".cp-table td{padding:6px 8px;border-bottom:0.5px solid var(--dsw-alias-border-l2);}",
      ".cp-binding-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}",
      ".cp-drag-head{width:30px;}",
      ".cp-drag{display:inline-flex;align-items:center;justify-content:center;width:22px;height:26px;border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:grab;user-select:none;letter-spacing:-2px;}",
      ".cp-drag:hover,.cp-drag:focus-visible{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);}",
      ".cp-drag:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}",
      ".cp-table tr.cp-dragging{opacity:.45;}",
      ".cp-table tr.cp-drop-before td{box-shadow:inset 0 2px 0 var(--dsw-alias-brand-primary);}",
      ".cp-table tr.cp-drop-after td{box-shadow:inset 0 -2px 0 var(--dsw-alias-brand-primary);}",
      ".cp-drawer{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4);}",
      ".cp-drawer-card{display:flex;flex-direction:column;gap:10px;width:min(920px,92vw);max-height:84vh;padding:16px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l2);}",
      ".cp-drawer-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;}",
      ".cp-pre{flex:1;min-height:240px;max-height:56vh;overflow:auto;margin:0;padding:10px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;}",
      ".cp-bar{height:6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);overflow:hidden;}",
      ".cp-bar > i{display:block;height:100%;background:var(--dsw-alias-brand-primary);}",
      ".cp-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px;cursor:pointer;}",
      ".cp-chip:hover{color:var(--dsw-alias-label-primary);}",
      ".cp-pop{position:fixed;z-index:10000;min-width:280px;max-width:min(340px,100vw - 16px);padding:8px;border-radius:var(--dsw-radius-lg);border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 10px 28px rgba(0,0,0,.22);display:flex;flex-direction:column;gap:2px;}",
      ".cp-pop-item{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer;}",
      ".cp-pop-item:hover,.cp-pop-item:focus-visible{background:var(--dsw-alias-bg-module-platform);}",
      ".cp-pop-item[aria-disabled=true]{opacity:.6;cursor:wait;}",
      ".cp-profile-trigger{max-width:320px;justify-content:flex-start;gap:8px;}",
      ".cp-profile-trigger .cp-profile-label{flex:1;min-width:0;}",
      ".cp-profile-trigger .cp-profile-caret{margin-left:auto;color:var(--dsw-alias-label-secondary);}",
      ".cp-profile-pop{position:fixed;z-index:10000;max-height:min(60vh,520px);overflow:auto;padding:8px;border-radius:var(--dsw-radius-lg);border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 10px 28px rgba(0,0,0,.22);}",
      ".cp-profile-tree-hint{padding:2px 8px 8px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);}",
      ".cp-profile-row{display:flex;align-items:center;gap:4px;border-radius:6px;}",
      ".cp-profile-row:hover{background:var(--dsw-alias-bg-module-platform);}",
      ".cp-profile-pick{flex:1;display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer;}",
      ".cp-profile-pick.active{background:var(--dsw-alias-bg-module-platform);font-weight:500;}",
      ".cp-profile-pick .cp-profile-label{flex:1;min-width:0;}",
      ".cp-profile-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      ".cp-profile-id{flex:0 0 auto;font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--dsw-alias-label-secondary);opacity:.8;}",
      ".cp-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;flex:0 0 auto;padding:0;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;}",
      ".cp-icon-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-module-platform);}",
    ].join("\n");

    const fmt = (value) => { const n = Number(value) || 0; return n.toLocaleString("en-US"); };
    const shortId = (id) => (typeof id === "string" && id.length > 12 ? id.slice(-8) : String(id || ""));
    const timeText = (at) => { try { return new Date(Number(at)).toLocaleString(); } catch (error) { return t("common.unknown"); } };
    const compareRevs = (left, right) => {
      const parse = (value) => typeof value === "string" && /^\d+(?::\d+)*$/.test(value)
        ? value.split(":").map(Number)
        : null;
      const a = parse(left);
      const b = parse(right);
      if (a === null || b === null) return null;
      for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const x = a[index] === undefined ? 0 : a[index];
        const y = b[index] === undefined ? 0 : b[index];
        if (x !== y) return x < y ? -1 : 1;
      }
      return 0;
    };

    function enabledFor(profile, channel, name) {
      const current = profile && profile[channel];
      if (!current || current.mode !== "except") return true;
      return (current.names || []).indexOf(name) < 0;
    }
    function editableRow(row) {
      return row.channel !== "messages" || row.suppressible !== false;
    }
    function rowEnabled(profile, row) {
      return editableRow(row) ? enabledFor(profile, row.channel, row.name) : true;
    }
    function hasReplace(profile, channel, name) {
      const current = profile && profile[channel];
      return Boolean(current && current.replace && Object.prototype.hasOwnProperty.call(current.replace, name));
    }
    function setEnabled(profile, channel, name, enabled) {
      const current = profile[channel];
      if (!current) return;
      if (enabled) {
        if (current.mode === "except") current.names = current.names.filter((entry) => entry !== name);
        if (current.names.length === 0) current.mode = "all";
      } else if (current.mode !== "except") {
        current.mode = "except";
        current.names = [name];
      } else if (current.names.indexOf(name) < 0) {
        current.names.push(name);
      }
    }
    function setReplaceValue(replace, name, value) {
      if (!replace || typeof replace !== "object") return;
      Object.defineProperty(replace, name, { value, enumerable: true, writable: true, configurable: true });
    }
    function originText(row) {
      const provider = row.provider || "";
      if (row.origin === "preset") return t("origin.presetText", { provider });
      if (row.origin === "plugin") return t("origin.pluginText", { provider });
      if (row.origin === "mcp") return t("origin.mcpText", { provider });
      if (row.origin === "skill") return t("origin.skillText", { provider });
      if (row.origin === "message") return t("origin.messageText", { name: row.name || "" });
      return t("origin.builtin");
    }

    // The server owns resolution; these helpers only mirror its ordering and
    // shadow check so the editor can sort and dim rows before saving.
    function workspaceKey(value) {
      let path = String(value || "").trim().replace(/\\/g, "/");
      if (!path.startsWith("//")) path = path.replace(/\/{2,}/g, "/");
      if (path.length > 1) path = path.replace(/\/+$/, "");
      if (/^[A-Za-z]:$/.test(path)) path += "/";
      if (path.startsWith("//") || /^[A-Za-z]:\//.test(path)) return path.toLowerCase();
      return path;
    }
    function bindingRank(binding) {
      return binding.workspace && binding.model ? 2 : 1;
    }
    function orderBindings(list) {
      return (list || []).slice().sort((left, right) => bindingRank(right) - bindingRank(left));
    }
    function modelCovers(earlier, later) {
      if (!earlier) return true;
      if (!later) return earlier === "*";
      if (earlier === "*" || earlier === later) return true;
      if (earlier.endsWith("*")) return later.startsWith(earlier.slice(0, -1));
      return false;
    }
    function workspaceCovers(earlier, later) {
      if (!earlier) return true;
      if (!later) return false;
      return workspaceKey(earlier) === workspaceKey(later);
    }
    function bindingShadowed(list, index) {
      const later = list[index];
      if (!later) return false;
      for (let at = 0; at < index; at += 1) {
        const earlier = list[at];
        if (!earlier) continue;
        if (!workspaceCovers(earlier.workspace, later.workspace)) continue;
        if (!modelCovers(earlier.model, later.model)) continue;
        return true;
      }
      return false;
    }
    function moveBinding(list, index, direction) {
      const next = list.slice();
      const rank = bindingRank(next[index]);
      let target = index + direction;
      while (target >= 0 && target < next.length && bindingRank(next[target]) !== rank) target += direction;
      if (target < 0 || target >= next.length) return next;
      const swapped = next[index];
      next[index] = next[target];
      next[target] = swapped;
      return orderBindings(next);
    }
    // Drag-and-drop moves within the same specificity group. Cross-group drops
    // are rejected because orderBindings() always keeps both-field rows first.
    function dropBinding(list, from, to, after) {
      const next = list.slice();
      if (from === to || !next[from] || !next[to]) return next;
      if (bindingRank(next[from]) !== bindingRank(next[to])) return next;
      const moved = next.splice(from, 1)[0];
      let at = to;
      if (from < to) at -= 1;
      if (after) at += 1;
      next.splice(at, 0, moved);
      return orderBindings(next);
    }

    // The id convention is only a fallback for very old data; v5 stores the
    // real edge in `parentId`. That keeps a legacy root such as "codex-2" from
    // being read as a branch of "codex".
    function profileParentId(id, ids) {
      const source = String(id || "");
      let parent = null;
      for (const candidate of ids) {
        if (candidate === source || !source.startsWith(candidate + "-")) continue;
        const rest = source.slice(candidate.length + 1);
        if (!/^\d+$/.test(rest)) continue;
        if (parent === null || candidate.length > parent.length) parent = candidate;
      }
      return parent;
    }
    function profileParent(profile, ids) {
      if (!profile || typeof profile !== "object") return null;
      const has = (id) => ids instanceof Set ? ids.has(id) : (Array.isArray(ids) ? ids.indexOf(id) >= 0 : false);
      if (Object.prototype.hasOwnProperty.call(profile, "parentId")) {
        const parentId = profile.parentId;
        return typeof parentId === "string" && parentId.length > 0 && has(parentId) ? parentId : null;
      }
      const parentId = profileParentId(profile.id, ids);
      return parentId !== null && has(parentId) ? parentId : null;
    }
    // New profiles default to "未命名"; in a flat picker two of them are
    // indistinguishable, so append the id when the label is not unique.
    function uniqueProfileLabel(profile, list) {
      if (!profile) return "";
      const label = profile.label || profile.id;
      const same = (list || []).filter((entry) => (entry.label || entry.id) === label);
      return same.length > 1 && label !== profile.id ? label + " (" + profile.id + ")" : label;
    }
    function firstFreeChildId(parent, ids) {
      const used = new Set();
      const prefix = parent + "-";
      for (const id of ids) {
        if (!id.startsWith(prefix)) continue;
        const rest = id.slice(prefix.length);
        if (/^\d+$/.test(rest)) used.add(Number(rest));
      }
      let n = 1;
      for (let attempt = 0; attempt < 1000; attempt += 1) {
        while (used.has(n)) n += 1;
        const candidate = prefix + n;
        // Do not adopt an existing deeper subtree (profile-1-1-1 without a
        // profile-1-1 row) as children of the new node.
        if (!ids.some((id) => id.startsWith(candidate + "-"))) return candidate;
        n += 1;
      }
      return prefix + n;
    }
    function firstFreeRootId(ids) {
      const used = new Set();
      for (const id of ids) {
        const match = /^profile-(\d+)$/.exec(id);
        if (match) used.add(Number(match[1]));
      }
      let n = 1;
      for (let attempt = 0; attempt < 1000; attempt += 1) {
        while (used.has(n)) n += 1;
        const candidate = "profile-" + n;
        if (!ids.some((id) => id === candidate || id.startsWith(candidate + "-"))) return candidate;
        n += 1;
      }
      return "profile-" + n;
    }
    function allocateProfileId(ids, sourceId, mode, sourceParent) {
      const list = ids instanceof Set ? [...ids] : (Array.isArray(ids) ? ids : []);
      if (mode === "branch") return firstFreeChildId(sourceId, list);
      const parent = sourceParent === undefined ? profileParentId(sourceId, list) : sourceParent;
      if (parent !== null && parent !== undefined) return firstFreeChildId(parent, list);
      return firstFreeRootId(list);
    }
    function compareProfileIds(left, right) {
      if (left === right) return 0;
      if (left === "default") return -1;
      if (right === "default") return 1;
      const parse = (id) => {
        const match = /^profile-(\d+)((?:-\d+)*)$/.exec(id);
        return match ? [Number(match[1]), ...match[2].split("-").filter(Boolean).map(Number)] : null;
      };
      const a = parse(left);
      const b = parse(right);
      if (a !== null && b !== null) {
        for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
          if (a[index] === undefined) return -1;
          if (b[index] === undefined) return 1;
          if (a[index] !== b[index]) return a[index] - b[index];
        }
        return 0;
      }
      if (a !== null) return -1;
      if (b !== null) return 1;
      return String(left).localeCompare(String(right));
    }
    function profileTreeRows(profiles) {
      const list = (profiles || []).filter((profile) => profile && typeof profile.id === "string");
      const ids = new Set(list.map((profile) => profile.id));
      const children = new Map();
      const roots = [];
      for (const profile of list) {
        const parent = profileParent(profile, ids);
        if (parent === null || !ids.has(parent)) { roots.push(profile); continue; }
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(profile);
      }
      for (const group of children.values()) group.sort((left, right) => compareProfileIds(left.id, right.id));
      roots.sort((left, right) => compareProfileIds(left.id, right.id));
      const rows = [];
      const visited = new Set();
      const walk = (profile, depth) => {
        if (!profile || visited.has(profile.id)) return;
        visited.add(profile.id);
        rows.push({ profile, depth });
        for (const child of children.get(profile.id) || []) walk(child, depth + 1);
      };
      for (const root of roots) walk(root, 0);
      for (const profile of list) if (!visited.has(profile.id)) walk(profile, 0);
      return rows;
    }

    function profileSubtree(profiles, sourceId) {
      const list = (profiles || []).filter((profile) => profile && typeof profile.id === "string");
      const ids = new Set(list.map((profile) => profile.id));
      const children = new Map();
      for (const profile of list) {
        const parent = profileParent(profile, ids);
        if (parent === null || !ids.has(parent)) continue;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(profile);
      }
      for (const group of children.values()) group.sort((left, right) => compareProfileIds(left.id, right.id));
      const rows = [];
      const visited = new Set();
      const walk = (id, depth) => {
        if (visited.has(id)) return;
        const profile = list.find((entry) => entry.id === id);
        if (!profile) return;
        visited.add(id);
        rows.push({ profile, depth });
        for (const child of children.get(id) || []) walk(child.id, depth + 1);
      };
      walk(sourceId, 0);
      return rows;
    }
    function allocateSiblingRootId(ids, sourceId, suffixes, sourceParent) {
      const used = new Set(ids);
      let candidate = allocateProfileId(used, sourceId, "sibling", sourceParent);
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const generated = [candidate, ...suffixes.map((suffix) => candidate + suffix)];
        if (generated.every((id) => !used.has(id))) return candidate;
        used.add(candidate);
        candidate = allocateProfileId(used, sourceId, "sibling", sourceParent);
      }
      return candidate;
    }

    // Branches are independent copies. The tree edge only orders and groups
    // profiles; edits never depend on what the parent currently contains.
    function effectiveDraftProfile(id, draftsById, savedById) {
      const base = draftsById[id] || savedById.get(id);
      return base ? JSON.parse(JSON.stringify(base)) : null;
    }

    function groupRows(items) {
      const list = [];
      const map = new Map();
      const originRank = { builtin: 0, preset: 1, plugin: 2, mcp: 3, skill: 4, message: 5 };
      for (const item of items) {
        const key = (item.row.origin || "builtin") + "::" + (item.row.provider || "") + "::" + (item.row.group || "other");
        if (!map.has(key)) {
          const provider = item.row.provider || "";
          const groupName = item.row.group || "other";
          const label = item.row.channel === "messages"
            ? originText(item.row) + (item.row.origin === "message" ? "" : " · " + groupName)
            : item.row.origin === "mcp"
              ? originText(item.row) + (groupName !== provider ? " · " + groupName : "")
              : originText(item.row) + " · " + groupName;
          const group = { key, origin: item.row.origin, label, rows: [], chars: 0 };
          map.set(key, group);
          list.push(group);
        }
        const group = map.get(key);
        group.rows.push(item);
        if (item.on !== false) group.chars += item.chars === undefined ? (item.row.chars || 0) : item.chars;
      }
      // Origin order only; rows and same-origin groups keep catalog order, so
      // toggling an entry never re-sorts the list.
      list.sort((left, right) => (originRank[left.origin] ?? 9) - (originRank[right.origin] ?? 9));
      return list;
    }

    function Styles() { return h("style", null, CSS); }

    function Toggle({ on, onChange, disabled, label }) {
      const title = on ? t("toggle.on") : t("toggle.off");
      const accessible = label ? label + " · " + title : title;
      return h("button", {
        type: "button", role: "switch", "aria-checked": on, disabled: disabled, onClick: onChange,
        title: title,
        "aria-label": accessible,
        style: {
          width: 30, height: 17, padding: 0, borderRadius: 999, position: "relative", flex: "0 0 auto", cursor: disabled ? "default" : "pointer",
          border: "0.5px solid var(--dsw-alias-border-l2)",
          background: on ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-bg-module-platform)",
        },
      }, h("span", { style: { position: "absolute", top: 1, left: on ? 14 : 1, width: 13, height: 13, borderRadius: 999, background: on ? "var(--dsw-alias-label-primary-foreground)" : "var(--dsw-alias-label-secondary)", transition: "left 120ms ease" } }));
    }

    function Drawer({ target, onClose, onStage, targetGone }) {
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState(null);
      const [value, setValue] = useState("");
      const [source, setSource] = useState("");
      const cardRef = useRef(null);
      useDialogFocus(cardRef, onClose);

      useEffect(() => {
        setLoading(true);
        setError(null);
        rpc("entry-text", { session: target.session || undefined, channel: target.channel, name: target.name }).then((payload) => {
          if (!payload) { setError(t("drawer.missing")); setLoading(false); return; }
          const channel = target.channel;
          const replace = target.draft && target.draft[channel] ? target.draft[channel].replace || {} : {};
          // A persona-added section has no pristine source; fall back to its
          // effective text so editing it does not start from an empty box.
          const base = payload.source && payload.source.length > 0 ? payload.source : payload.text;
          // Use the draft rewrite when present, otherwise the editable source.
          const current = channel === "sections" || channel === "contexts"
            ? (replace[target.name] !== undefined ? replace[target.name] : (typeof onStage === "function" ? base : payload.text))
            : payload.text;
          setValue(String(current == null ? "" : current));
          setSource(String(payload.source == null ? "" : payload.source));
          setLoading(false);
        }).catch((reason) => { setError(String(reason && reason.message ? reason.message : reason)); setLoading(false); });
      }, [target]);

      const editable = typeof onStage === "function" && (target.channel === "sections" || target.channel === "contexts");
      const stage = (next) => {
        if (targetGone) return;
        const accepted = onStage(next);
        if (accepted === false) return;
        onClose();
      };

      return h("div", { className: "cp-drawer", onClick: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("div", { className: "cp-drawer-card", role: "dialog", "aria-modal": true, "aria-label": target.name, tabIndex: -1, ref: cardRef },
          h("div", { className: "cp-drawer-title" },
            h("strong", null, target.name),
            h("span", { className: "cp-badge" }, channelLabel(target.channel)),
            h("span", { className: "cp-badge" }, originText(target.row || {})),
            h("span", { className: "cp-grow" }),
            h("button", { className: "cp-btn", onClick: onClose }, t("common.close"))
          ),
          targetGone ? h("div", { className: "cp-notice" }, t("drawer.targetGone")) : null,
          target.row && target.row.risk === true
            ? h("div", { className: "cp-notice" }, t("drawer.risk"))
            : null,
          error ? h("div", { className: "cp-error" }, error) : null,
          loading ? h("div", { className: "cp-muted" }, t("drawer.loading")) : null,
          !loading && !editable ? h("pre", { className: "cp-pre" }, value) : null,
          !loading && editable ? h("div", { className: "cp-muted" }, t("drawer.hint")) : null,
          !loading && editable ? h("textarea", { className: "cp-textarea", value, spellCheck: false, readOnly: targetGone === true, onChange: (event) => setValue(event.target.value) }) : null,
          !loading && editable ? h("div", { className: "cp-toolbar" },
            h("button", { className: "cp-btn primary", disabled: targetGone === true, onClick: () => stage(value) }, t("drawer.stage")),
            h("button", { className: "cp-btn", disabled: targetGone === true, onClick: () => stage(null) }, t("drawer.reset")),
            h("span", { className: "cp-muted" }, t("drawer.size", { chars: fmt(value.length), source: fmt(source.length) }))
          ) : null
        )
      );
    }

    function ShareDialog({ mode, all, initialText, error, onClose, onImport }) {
      const [text, setText] = useState(initialText || "");
      const [busy, setBusy] = useState(false);
      const [localError, setLocalError] = useState(error || null);
      const [copied, setCopied] = useState(false);
      const cardRef = useRef(null);
      useDialogFocus(cardRef, onClose);
      const title = mode === "export" ? t(all ? "share.exportAll" : "share.export") : t("share.import");
      const hint = mode === "export" ? t(all ? "share.exportAllHint" : "share.exportHint") : t("share.importHint");

      const doImport = () => {
        setBusy(true);
        setLocalError(null);
        Promise.resolve()
          .then(() => onImport(text))
          .catch((reason) => setLocalError(String(reason && reason.message ? reason.message : reason)))
          .finally(() => setBusy(false));
      };

      return h("div", { className: "cp-drawer", onClick: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("div", { className: "cp-drawer-card", role: "dialog", "aria-modal": true, "aria-label": title, tabIndex: -1, ref: cardRef },
          h("div", { className: "cp-drawer-title" },
            h("strong", null, title),
            h("span", { className: "cp-badge" }, "JSON"),
            h("span", { className: "cp-grow" }),
            h("button", { className: "cp-btn", onClick: onClose }, t("common.close"))
          ),
          h("div", { className: "cp-muted" }, hint),
          h("textarea", {
            className: "cp-textarea",
            style: { minHeight: 280 },
            value: text,
            readOnly: mode === "export",
            spellCheck: false,
            onChange: (event) => { if (mode === "import") setText(event.target.value); },
          }),
          localError ? h("div", { className: "cp-error" }, localError) : null,
          h("div", { className: "cp-toolbar" },
            mode === "export" ? h("button", { className: "cp-btn primary", onClick: () => {
              setBusy(true);
              copyText(text).then((ok) => { setBusy(false); if (ok) setCopied(true); else setLocalError(t("share.copyFailed")); })
                .catch(() => { setBusy(false); setLocalError(t("share.copyFailed")); });
            } }, copied ? t("share.copied") : t("share.copy")) : null,
            mode === "import" ? h("button", { className: "cp-btn", onClick: () => {
              readText().then((value) => { if (value) setText(value); else setLocalError(t("share.readFailed")); });
            } }, t("share.readClipboard")) : null,
            mode === "import" ? h("button", { className: "cp-btn primary", disabled: busy || text.trim().length === 0, onClick: doImport }, t("share.importAction")) : null
          )
        )
      );
    }

    function ProfileTreeSelect({ profiles, drafts, selectedId, open, onToggle, onClose, onSelect, onCreate }) {
      const [anchor, setAnchor] = useState(null);
      const triggerRef = useRef(null);
      const popRef = useRef(null);
      const menuId = useRef("context-presets-profiles-" + Math.random().toString(36).slice(2, 8)).current;
      const displayProfiles = useMemo(() => (profiles || []).map((profile) => {
        const draft = drafts && drafts[profile.id];
        return { ...profile, label: draft ? (draft.label || profile.label) : profile.label, draft: Boolean(draft) };
      }), [profiles, drafts]);
      const rows = useMemo(() => profileTreeRows(displayProfiles), [displayProfiles]);
      const selected = displayProfiles.find((profile) => profile.id === selectedId) || displayProfiles[0];
      const focusTrigger = () => {
        const trigger = triggerRef.current;
        if (trigger !== null && typeof trigger.focus === "function") trigger.focus();
      };
      const closeAndFocus = () => {
        onClose();
        focusTrigger();
      };
      const onTreeKeyDown = (event) => {
        if (!event || typeof event.key !== "string") return;
        const root = popRef.current;
        if (root === null || typeof root.querySelectorAll !== "function") return;
        if (event.key === "Escape") {
          if (typeof event.preventDefault === "function") event.preventDefault();
          closeAndFocus();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
        const items = Array.from(root.querySelectorAll('[role="treeitem"]'));
        if (items.length === 0) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        const active = typeof document === "undefined" ? null : document.activeElement;
        const at = items.indexOf(active);
        let next = at;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = items.length - 1;
        else if (event.key === "ArrowDown") next = at < 0 ? 0 : Math.min(items.length - 1, at + 1);
        else next = at < 0 ? items.length - 1 : Math.max(0, at - 1);
        if (items[next] && typeof items[next].focus === "function") items[next].focus();
      };

      const place = () => {
        if (triggerRef.current === null || typeof window === "undefined") return;
        const rect = triggerRef.current.getBoundingClientRect();
        const width = Math.max(240, Math.min(420, window.innerWidth - 16));
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        const below = rect.top < window.innerHeight / 2 && (window.innerHeight - rect.bottom) > 240;
        setAnchor(below
          ? { left, top: rect.bottom + 6, width }
          : { left, bottom: Math.max(8, window.innerHeight - rect.top + 6), width });
      };

      useEffect(() => {
        if (!open) return undefined;
        place();
        const first = popRef.current === null ? null : popRef.current.querySelector('[role="treeitem"]');
        const active = popRef.current === null ? null : popRef.current.querySelector('[role="treeitem"][aria-selected="true"]');
        const focusTarget = active || first;
        if (focusTarget !== null && typeof focusTarget.focus === "function") focusTarget.focus();
        if (active !== null && typeof active.scrollIntoView === "function") active.scrollIntoView({ block: "nearest" });
        const onPointerDown = (event) => {
          if (triggerRef.current !== null && triggerRef.current.contains(event.target)) return;
          if (popRef.current !== null && popRef.current.contains(event.target)) return;
          closeAndFocus();
        };
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          closeAndFocus();
        };
        const onMove = (event) => {
          const target = event && event.target;
          if (popRef.current !== null && target && typeof popRef.current.contains === "function" && popRef.current.contains(target)) return;
          place();
        };
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKey);
        window.addEventListener("resize", onMove);
        window.addEventListener("scroll", onMove, true);
        return () => {
          document.removeEventListener("pointerdown", onPointerDown);
          document.removeEventListener("keydown", onKey);
          window.removeEventListener("resize", onMove);
          window.removeEventListener("scroll", onMove, true);
        };
      }, [open]);

      const create = (id, mode) => {
        closeAndFocus();
        onCreate(id, mode);
      };

      return h(react.Fragment, null,
        h("button", {
          ref: triggerRef,
          type: "button",
          className: "cp-btn cp-profile-trigger",
          "aria-haspopup": "tree",
          "aria-expanded": open,
          "aria-controls": open ? menuId : undefined,
          "aria-label": t("entries.treeAria"),
          title: t("entries.treeAria"),
          onClick: () => { if (!open) place(); onToggle(); },
        },
          h("span", { className: "cp-profile-label" }, selected ? (selected.label || selected.id) : ""),
          selected && selected.id !== selected.label ? h("span", { className: "cp-profile-id" }, selected.id) : null,
          h("span", { className: "cp-profile-caret" }, "▾")
        ),
        open ? createPortal(h("div", {
          ref: popRef,
          id: menuId,
          className: "cp-profile-pop",
          role: "tree",
          "aria-label": t("entries.treeAria"),
          onKeyDown: onTreeKeyDown,
          style: anchor === null ? { visibility: "hidden" } : anchor.top === undefined
            ? { left: anchor.left, bottom: anchor.bottom, width: anchor.width }
            : { left: anchor.left, top: anchor.top, width: anchor.width },
        },
          h("div", { className: "cp-profile-tree-hint" }, t("entries.treeHint"), h("br"), t("entries.inheritHint")),
          ...rows.map(({ profile, depth }) => h("div", {
            key: profile.id,
            className: "cp-profile-row",
            style: { paddingLeft: 8 + depth * 16 },
          },
            h("button", {
              type: "button",
              role: "treeitem",
              "aria-selected": profile.id === selectedId,
              className: "cp-profile-pick" + (profile.id === selectedId ? " active" : ""),
              onClick: () => { onSelect(profile.id); closeAndFocus(); },
            },
              h("span", { className: "cp-profile-label" }, profile.label || profile.id),
              profile.id !== profile.label ? h("span", { className: "cp-profile-id" }, profile.id) : null,
              profile.draft ? h("span", { className: "cp-badge" }, t("entries.draftBadge")) : null
            ),
            h("button", {
              type: "button",
              className: "cp-icon-btn",
              title: t("entries.addSiblingTitle", { label: profile.label || profile.id }),
              "aria-label": t("entries.addSiblingTitle", { label: profile.label || profile.id }),
              onClick: (event) => { if (event && typeof event.stopPropagation === "function") event.stopPropagation(); create(profile.id, "sibling"); },
            }, "+"),
            h("button", {
              type: "button",
              className: "cp-icon-btn",
              title: t("entries.addSiblingTreeTitle", { label: profile.label || profile.id }),
              "aria-label": t("entries.addSiblingTreeTitle", { label: profile.label || profile.id }),
              onClick: (event) => { if (event && typeof event.stopPropagation === "function") event.stopPropagation(); create(profile.id, "sibling-tree"); },
            }, "⧉"),
            h("button", {
              type: "button",
              className: "cp-icon-btn",
              title: t("entries.addBranchTitle", { label: profile.label || profile.id }),
              "aria-label": t("entries.addBranchTitle", { label: profile.label || profile.id }),
              onClick: (event) => { if (event && typeof event.stopPropagation === "function") event.stopPropagation(); create(profile.id, "branch"); },
            }, "↳")
          ))
        ), document.body) : null
      );
    }

    function ContextPresetsPage() {
      const [state, setState] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const [tab, setTab] = useState("entries");
      const [selectedId, setSelectedId] = useState(null);
      const [channel, setChannel] = useState("all");
      const [status, setStatus] = useState("all");
      const [origin, setOrigin] = useState("all");
      const [query, setQuery] = useState("");
      const [collapsed, setCollapsed] = useState({});
      const [drawer, setDrawer] = useState(null);
      const drawerRef = useRef(null);
      const [drafts, setDrafts] = useState({});
      const [bindings, setBindings] = useState([]);
      const [dragBinding, setDragBinding] = useState(null);
      const [bindingsDirty, setBindingsDirty] = useState(false);
      const [profileTreeOpen, setProfileTreeOpen] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [share, setShare] = useState(null);
      const [notice, setNotice] = useState(null);
      const [loadError, setLoadError] = useState(null);
      // A poll that started before the user edited a binding must not replace it
      // when it lands: the ref is written synchronously, unlike a state closure.
      const bindingsDirtyRef = useRef(false);
      // Monotonic local edit versions let a completed save clear only drafts
      // that were not edited again while the RPC was in flight.
      const bindingsVersionRef = useRef(0);
      const draftVersionsRef = useRef(new Map());
      const draftSeqRef = useRef(0);
      const revRef = useRef(null);
      const stateEpochRef = useRef(0);
      const loadInFlightRef = useRef(null);
      const noticeTimerRef = useRef(null);
      const markBindingsDirty = (dirty) => { bindingsDirtyRef.current = dirty; setBindingsDirty(dirty); };
      const touchDraft = (id) => {
        draftSeqRef.current += 1;
        draftVersionsRef.current.set(id, draftSeqRef.current);
      };

      const applyState = useCallback((next) => {
        if (!next) return false;
        const order = compareRevs(next.rev, revRef.current);
        // A response that started before a newer write must never roll the UI
        // back to an older snapshot (or an older capture revision).
        if (order !== null && order < 0) return false;
        stateEpochRef.current += 1;
        setLoadError(null);
        // A revision the client already holds comes back as a tiny unchanged
        // envelope; do not reset drafts or bindings for it.
        if (next.unchanged === true) {
          if (next.rev !== undefined) revRef.current = next.rev;
          return true;
        }
        if (next.rev !== undefined) revRef.current = next.rev;
        setState(next);
        setBindings((previous) => {
          const incoming = orderBindings(next.bindings || []);
          if (bindingsDirtyRef.current !== true) {
            // A capture refresh can change the snapshot without changing any
            // row. Keep the memoized hints until the actual table changes.
            if (previous.length === incoming.length && previous.every((row, index) => {
              const other = incoming[index];
              return row.id === other.id && row.workspace === other.workspace && row.model === other.model && row.profile === other.profile;
            })) return previous;
            return incoming;
          }
          // Unapplied local binding edits win over a background snapshot.
          return previous;
        });
        setSelectedId((current) => {
          if (current && (next.profiles || []).some((profile) => profile.id === current)) return current;
          const fallback = (next.profiles || []).find((profile) => profile.id === next.defaultProfile) || (next.profiles || [])[0];
          return fallback ? fallback.id : null;
        });
        return true;
      }, []);

      const load = useCallback(() => {
        if (loadInFlightRef.current !== null) return loadInFlightRef.current;
        const epoch = stateEpochRef.current;
        const request = rpc("state", revRef.current ? { knownRev: revRef.current } : {})
          .then((next) => {
            applyState(next);
            setLoadError(null);
          })
          .catch((reason) => {
            if (stateEpochRef.current === epoch) {
              setLoadError(String(reason && reason.message ? reason.message : reason));
            }
          })
          .finally(() => {
            if (loadInFlightRef.current === request) loadInFlightRef.current = null;
          });
        loadInFlightRef.current = request;
        return request;
      }, [applyState]);

      useEffect(() => { void load(); }, [load]);
      useEffect(() => () => {
        if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
      }, []);
      // Poll only while the document is visible, and refresh immediately when
      // it becomes visible again. An idle hidden tab now makes no requests.
      useEffect(() => {
        if (typeof document === "undefined" || typeof window === "undefined") return undefined;
        const visible = () => document.visibilityState !== "hidden";
        const tick = () => { if (visible()) void load(); };
        const timer = setInterval(tick, 30000);
        document.addEventListener("visibilitychange", tick);
        if (typeof window.addEventListener === "function") window.addEventListener("focus", tick);
        return () => {
          clearInterval(timer);
          document.removeEventListener("visibilitychange", tick);
          if (typeof window.removeEventListener === "function") window.removeEventListener("focus", tick);
        };
      }, [load]);
      useEffect(() => {
        if (!state || state.scanning !== true) return undefined;
        const timer = setTimeout(() => {
          if (typeof document === "undefined" || document.visibilityState !== "hidden") void load();
        }, 1200);
        return () => clearTimeout(timer);
      }, [state, load]);

      // All binding setters keep specificity order, including unsaved edits.
      const bindingRows = useMemo(() => tab === "bindings"
        ? bindings.map((binding, index, list) => ({ ...binding, invalid: bindingShadowed(list, index) }))
        : [], [tab, bindings]);
      const profiles = state?.profiles;
      const selected = profiles?.find((profile) => profile.id === selectedId) || profiles?.[0];
      const deleteCount = useMemo(() => selected ? profileSubtree(profiles, selected.id).length : 0, [profiles, selected]);

      if (state === null) {
        return h("div", { className: "cp-page" }, h(Styles),
          h("div", { className: "cp-title-row" },
            h("div", { className: "cp-title" }, t("page.title")),
            h("span", { className: "cp-grow" }),
            loadError ? h("button", { className: "cp-btn", onClick: () => void load() }, t("page.refresh")) : null),
          loadError ? h("div", { className: "cp-error" }, loadError) : h("div", { className: "cp-empty" }, t("page.loading")));
      }

      const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
      const profileIdList = [...profilesById.keys(), ...Object.keys(drafts)];
      // Drafts are full effective configs. Resolving the chain on every render
      // makes a parent draft visible to its children immediately, instead of
      // waiting for the server's apply-time filter to silently drop the edit.
      const draft = effectiveDraftProfile(selected.id, drafts, profilesById, profileIdList) || selected;
      const selectedParentId = profileParent(selected, profileIdList);
      const selectedParent = selectedParentId === null ? null : effectiveDraftProfile(selectedParentId, drafts, profilesById, profileIdList);
      const isBranch = selectedParentId !== null && selectedParent !== null;
      const deleteBranchCount = Math.max(0, deleteCount - 1);
      const deleteBlocked = deleteCount >= profiles.length;
      const deleteTitle = deleteBranchCount > 0
        ? t("entries.deleteSubtreeTitle", { count: deleteBranchCount })
        : t("entries.deleteTitle");
      const lockedEntry = () => false;
      const dirtyCount = Object.keys(drafts).length + (bindingsDirty ? 1 : 0);
      // The main page is the global catalog; a session capture is never shown here.
      const capture = state.capture && state.capture.scope === "global" ? state.capture : null;

      const editDraft = (mutator) => {
        touchDraft(selected.id);
        setDrafts((previous) => {
          const base = previous[selected.id] || JSON.parse(JSON.stringify(selected));
          const copy = JSON.parse(JSON.stringify(base));
          mutator(copy);
          return { ...previous, [selected.id]: copy };
        });
      };
      const editDraftFor = (profileId, mutator, fallbackBase) => {
        touchDraft(profileId);
        setDrafts((previous) => {
          const saved = profilesById.get(profileId) || fallbackBase;
          const base = previous[profileId] || (saved ? JSON.parse(JSON.stringify(saved)) : null);
          if (!base) return previous;
          const copy = JSON.parse(JSON.stringify(base));
          mutator(copy, null);
          return { ...previous, [profileId]: copy };
        });
        return true;
      };
      const toggleEntry = (item) => {
        if (item.locked) return;
        editDraft((copy) => {
          setEnabled(copy, item.row.channel, item.row.name, !item.on);
        });
      };
      const editableRows = (group) => group.rows.filter((item) => editableRow(item.row) && !item.locked);
      const groupAllOn = (group) => {
        const list = editableRows(group);
        return list.length > 0 && list.every((item) => item.on);
      };
      const discardAll = () => {
        setDrafts({});
        draftVersionsRef.current.clear();
        setBindings(orderBindings(state.bindings || []));
        bindingsVersionRef.current += 1;
        markBindingsDirty(false);
      };
      const discardBindings = () => {
        setBindings(orderBindings(state.bindings || []));
        bindingsVersionRef.current += 1;
        markBindingsDirty(false);
        setError(null);
      };
      const applyAll = async () => {
        setBusy(true); setError(null);
        const submittedIds = Object.keys(drafts);
        const submittedDraftVersions = new Map(submittedIds.map((id) => [id, draftVersionsRef.current.get(id)]));
        const submittedBindingsVersion = bindingsVersionRef.current;
        const submitsBindings = bindingsDirtyRef.current === true;
        try {
          // One RPC, one lock/read/persist cycle, one snapshot response.
          const payload = { profiles: Object.values(drafts) };
          if (submitsBindings) {
            payload.bindings = bindings;
            payload.format = "unified";
          }
          const next = await rpc("apply", payload);
          setDrafts((previous) => {
            let changed = false;
            const copy = { ...previous };
            for (const id of submittedIds) {
              if (Object.prototype.hasOwnProperty.call(copy, id)
                && draftVersionsRef.current.get(id) === submittedDraftVersions.get(id)) {
                delete copy[id];
                draftVersionsRef.current.delete(id);
                changed = true;
              }
            }
            return changed ? copy : previous;
          });
          if (submitsBindings && bindingsVersionRef.current === submittedBindingsVersion) {
            markBindingsDirty(false);
          }
          applyState(next);
        } catch (reason) {
          const message = String(reason && reason.message ? reason.message : reason);
          setError(message);
        } finally { setBusy(false); }
      };
      const stageDrawer = (target, value) => editDraftFor(target.profileId, (copy) => {
        const ch = copy[target.channel];
        if (!ch) return;
        if (value === null || value === undefined) {
          delete ch.replace[target.name];
        } else {
          setReplaceValue(ch.replace, target.name, value);
        }
      }, target.draft);

      const notify = (message) => {
        if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
        setNotice(message);
        noticeTimerRef.current = setTimeout(() => {
          noticeTimerRef.current = null;
          setNotice(null);
        }, 4000);
      };

      const deleteProfile = () => {
        if (busy || deleteBlocked) return;
        const label = selected.label || selected.id;
        if (deleteBranchCount > 0 && typeof window !== "undefined" && typeof window.confirm === "function"
          && !window.confirm(t("entries.deleteConfirm", { label, count: deleteBranchCount }))) return;
        setBusy(true); setError(null);
        rpc("delete-profile", { id: selected.id })
          .then((next) => {
            applyState(next);
            notify(t(deleteBranchCount > 0 ? "notice.deletedTree" : "notice.deleted", { label, count: deleteBranchCount }));
          })
          .catch((reason) => setError(String(reason && reason.message ? reason.message : reason)))
          .finally(() => setBusy(false));
      };

      const createFrom = (sourceId, mode) => {
        if (busy) return;
        const source = drafts[sourceId] || profiles.find((profile) => profile.id === sourceId) || draft;
        const sourceKey = source.id || sourceId;
        const ids = new Set([...profiles.map((profile) => profile.id), ...Object.keys(drafts)]);
        const idList = [...ids];
        const sourceParent = profileParent(source, idList);
        const finish = (list, label, selectedProfileId, context = []) => {
          const merged = new Map();
          for (const profile of [...context, ...list]) merged.set(profile.id, profile);
          const profilesToSave = [...merged.values()];
          const clearedDraftIds = context.map((profile) => profile.id);
          const clearedDraftVersions = new Map(clearedDraftIds.map((id) => [id, draftVersionsRef.current.get(id)]));
          setBusy(true);
          const request = profilesToSave.length === 1
            ? rpc("save-profile", { profile: profilesToSave[0] })
            : rpc("apply", { profiles: profilesToSave });
          request.then((next) => {
            applyState(next);
            if (clearedDraftIds.length > 0) {
              setDrafts((previous) => {
                const copy = { ...previous };
                let changed = false;
                for (const id of clearedDraftIds) {
                  if (Object.prototype.hasOwnProperty.call(copy, id)
                    && draftVersionsRef.current.get(id) === clearedDraftVersions.get(id)) {
                    delete copy[id];
                    draftVersionsRef.current.delete(id);
                    changed = true;
                  }
                }
                return changed ? copy : previous;
              });
            }
            setSelectedId(selectedProfileId);
            const created = t("notice.created", { label, id: selectedProfileId });
            const also = context.map((profile) => profile.label || profile.id);
            notify(also.length > 0 ? created + " · " + t("notice.alsoSaved", { labels: also.join(", ") }) : created);
          }).catch((reason) => {
            setError(String(reason && reason.message ? reason.message : reason));
          }).finally(() => setBusy(false));
        };
        if (mode === "sibling-tree") {
          const subtree = profileSubtree(profiles, sourceKey);
          if (subtree.length === 0) return;
          const suffixes = subtree.slice(1).map(({ profile }) => profile.id.slice(sourceKey.length));
          const newRootId = allocateSiblingRootId(ids, sourceKey, suffixes, sourceParent);
          const clones = subtree.map(({ profile }) => {
            const base = drafts[profile.id] || profiles.find((entry) => entry.id === profile.id) || profile;
            const copy = JSON.parse(JSON.stringify(base));
            copy.id = profile.id === sourceKey ? newRootId : newRootId + profile.id.slice(sourceKey.length);
            const oldParent = profileParent(profile, idList);
            copy.parentId = profile.id === sourceKey
              ? sourceParent
              : (typeof oldParent === "string" && (oldParent === sourceKey || oldParent.startsWith(sourceKey + "-"))
                ? newRootId + oldParent.slice(sourceKey.length)
                : newRootId);
            if (profile.id === sourceKey) {
              copy.label = t("entries.untitled");
              if (sourceParent === null) delete copy.own;
            }
            return copy;
          });
          finish(clones, clones[0].label, newRootId, []);
          return;
        }
        const id = allocateProfileId(ids, sourceKey, mode, sourceParent);
        const copy = JSON.parse(JSON.stringify(source));
        copy.id = id;
        copy.label = t("entries.untitled");
        copy.parentId = mode === "branch" ? sourceKey : sourceParent;
        delete copy.own;
        finish([copy], copy.label, id, []);
      };

      const exportProfile = (all) => {
        const exportAll = all === true;
        const text = exportAll
          ? shareTreePayload(subtreeExportProfiles(profiles, drafts, selected.id))
          : sharePayload(draft);
        copyText(text).then((ok) => {
          if (ok) notify(t(exportAll ? "notice.copiedAll" : "notice.copied"));
          else setShare({ mode: "export", all: exportAll, text });
        }).catch(() => setShare({ mode: "export", all: exportAll, text }));
      };

      const importProfile = async (input) => {
        const incoming = parseShare(input);
        const copies = buildImportedProfiles(incoming, [...profiles.map((profile) => profile.id), ...Object.keys(drafts)]);
        const rootCopy = copies[0];
        const next = copies.length === 1
          ? await rpc("save-profile", { profile: rootCopy })
          : await rpc("apply", { profiles: copies });
        applyState(next);
        setSelectedId(rootCopy.id);
        setShare(null);
        notify(copies.length > 1
          ? t("notice.importedMany", { count: copies.length, label: rootCopy.label })
          : t("notice.imported", { label: rootCopy.label }));
      };

      const startImport = () => {
        readText().then((text) => {
          if (!text) { setShare({ mode: "import", text: "" }); return; }
          importProfile(text).catch((reason) => setShare({ mode: "import", text, error: String(reason && reason.message ? reason.message : reason) }));
        }).catch(() => setShare({ mode: "import", text: "" }));
      };

      const allRows = [];
      if (capture) {
        for (const key of MAIN_DATA_CHANNELS) {
          for (const row of capture[key] || []) allRows.push({ ...row, channel: row.channel || key });
        }
      }
      const rows = channel === "all" ? allRows : allRows.filter((row) => row.channel === channel);

      const visible = [];
      for (const row of rows) {
        const on = rowEnabled(draft, row);
        const replaced = row.channel === "sections" || row.channel === "contexts" ? hasReplace(draft, row.channel, row.name) : false;
        const modified = !on || replaced;
        if (status === "on" && !on) continue;
        if (status === "off" && on) continue;
        if (status === "modified" && !modified) continue;
        if (origin !== "all" && row.origin !== origin) continue;
        if (query.trim().length > 0) {
          const haystack = (row.name + " " + (row.provider || "") + " " + (row.group || "") + " " + (row.channel || "")).toLowerCase();
          if (!haystack.includes(query.trim().toLowerCase())) continue;
        }
        visible.push({ row, on, replaced, locked: editableRow(row) && lockedEntry(row.channel, row.name) });
      }
      const groups = groupRows(visible);
      const visibleChars = visible.reduce((total, item) => total + (Number(item.row.chars) || 0), 0);

      // The overview is an estimate for the selected draft against the global
      // catalog; it deliberately carries no session or host measurement.
      const estimate = { sections: 0, contexts: 0, tools: 0, skills: 0, total: 0, count: 0 };
      const estimateRows = [];
      const personaPrefix = draft.prompt && typeof draft.prompt.prefix === "string" ? draft.prompt.prefix.trim() : "";
      const personaSuffix = draft.prompt && typeof draft.prompt.suffix === "string" ? draft.prompt.suffix.trim() : "";
      let sawPersonaPrefix = false;
      let sawPersonaSuffix = false;
      for (const row of allRows) {
        if (row.channel === "messages") continue;
        let on = rowEnabled(draft, row);
        // A non-empty persona replaces the host section, or is inserted when the
        // host section is excluded; count it once, not on top of the host text.
        if (row.name === "deployment:persona-prefix") { sawPersonaPrefix = true; if (personaPrefix.length > 0) on = true; }
        if (row.name === "deployment:persona-suffix") { sawPersonaSuffix = true; if (personaSuffix.length > 0) on = true; }
        if (!on) continue;
        let chars;
        if (row.name === "deployment:persona-prefix" && personaPrefix.length > 0) chars = personaPrefix.length;
        else if (row.name === "deployment:persona-suffix" && personaSuffix.length > 0) chars = personaSuffix.length;
        else {
          const replaced = (row.channel === "sections" || row.channel === "contexts") && hasReplace(draft, row.channel, row.name);
          chars = replaced ? String(draft[row.channel].replace[row.name] == null ? "" : draft[row.channel].replace[row.name]).length : (Number(row.chars) || 0);
        }
        estimate[row.channel] = (estimate[row.channel] || 0) + chars;
        estimate.total += chars;
        estimate.count += 1;
        estimateRows.push({ row, on: true, replaced: false, chars });
      }
      // Global catalogs that do not list the host persona row still get the
      // inserted prefix/suffix counted.
      if (!sawPersonaPrefix && personaPrefix.length > 0) {
        estimate.sections += personaPrefix.length; estimate.total += personaPrefix.length; estimate.count += 1;
        estimateRows.push({ row: { channel: "sections", name: "deployment:persona-prefix", group: "deployment", origin: "builtin", provider: "host", chars: personaPrefix.length }, on: true, replaced: false, chars: personaPrefix.length });
      }
      if (!sawPersonaSuffix && personaSuffix.length > 0) {
        estimate.sections += personaSuffix.length; estimate.total += personaSuffix.length; estimate.count += 1;
        estimateRows.push({ row: { channel: "sections", name: "deployment:persona-suffix", group: "deployment", origin: "builtin", provider: "host", chars: personaSuffix.length }, on: true, replaced: false, chars: personaSuffix.length });
      }
      const personaChars = personaPrefix.length + personaSuffix.length;
      const estimateGroups = groupRows(estimateRows);
      const heaviestGroups = estimateGroups.slice().sort((left, right) => right.chars - left.chars);

      const statusCounts = { on: 0, off: 0, modified: 0 };
      for (const row of rows) {
        const on = rowEnabled(draft, row);
        const replaced = row.channel === "sections" || row.channel === "contexts" ? hasReplace(draft, row.channel, row.name) : false;
        if (on) statusCounts.on += 1; else statusCounts.off += 1;
        if (!on || replaced) statusCounts.modified += 1;
      }

      const subtitle = capture
        ? t("page.subtitle.detail", { count: allRows.length, time: timeText(capture.at) })
          + (capture.truncated ? " · " + t("page.subtitle.truncated") : "")
        : t("page.subtitle.none");

      const dirtyParts = [];
      if (Object.keys(drafts).length > 0) dirtyParts.push(t("page.apply.drafts", { count: Object.keys(drafts).length }));
      if (bindingsDirty) dirtyParts.push(t("page.apply.bindings"));

      const header = h("div", null,
        h("div", { className: "cp-title-row" },
          h("div", { className: "cp-title" }, t("page.title")),
          h("span", { className: "cp-badge" }, t("page.subtitle")),
          h("span", { className: "cp-grow" }),
          busy ? h("span", { className: "cp-muted" }, t("page.busy")) : null,
          h("button", { className: "cp-btn", disabled: busy, onClick: () => rpc("rescan", {}).then(applyState).catch((reason) => setError(String(reason && reason.message ? reason.message : reason))) }, t("page.rescan")),
          h("button", { className: "cp-btn", onClick: () => void load() }, t("page.refresh"))
        ),
        h("div", { className: "cp-sub" }, subtitle),
        h("div", { className: "cp-tabs" },
          ["entries", "bindings", "overview"].map((key) => h("button", { key, className: "cp-tab" + (tab === key ? " active" : ""), onClick: () => setTab(key) },
            t("page.tab." + key)))
        ),
        dirtyCount > 0 ? h("div", { className: "cp-apply" },
          h("span", null, t("page.apply.unsaved")),
          h("span", { className: "cp-muted" }, t("page.apply.detail", { parts: dirtyParts.join(t("common.listSeparator")) })),
          h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn primary", disabled: busy, onClick: () => void applyAll() }, t("page.apply.apply")),
          h("button", { className: "cp-btn", disabled: busy, onClick: discardAll }, t("page.apply.discard"))
        ) : null
      );

      const settings = settingsOpen ? h("div", { className: "cp-card" },
        h("div", { className: "cp-card-head" }, t("entries.settings"), h("span", { className: "cp-badge" }, draft.id), h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn", onClick: () => editDraft((copy) => {
            for (const key of PROFILE_CHANNELS) { copy[key].mode = "all"; copy[key].names = []; }
          }) }, t("entries.enableAll"))),
        h("div", { className: "cp-muted" }, t("entries.settingsHint")),
        isBranch ? h("div", { className: "cp-notice", style: { marginTop: 8 } }, t("entries.branchHint")) : null,
        h("label", { className: "cp-field" }, h("span", null, t("entries.name")), h("input", { className: "cp-input", value: draft.label || "", onChange: (event) => editDraft((copy) => { copy.label = event.target.value; }) })),
        h("label", { className: "cp-field" }, h("span", null, t("entries.description")), h("input", { className: "cp-input", value: draft.description || "", onChange: (event) => editDraft((copy) => { copy.description = event.target.value; }) })),
        h("label", { className: "cp-field" }, h("span", null, t("entries.prefix")), h("textarea", { className: "cp-textarea", value: draft.prompt.prefix || "", onChange: (event) => editDraft((copy) => { copy.prompt.prefix = event.target.value; }) })),
        h("label", { className: "cp-field" }, h("span", null, t("entries.suffix")), h("textarea", { className: "cp-textarea", value: draft.prompt.suffix || "", onChange: (event) => editDraft((copy) => { copy.prompt.suffix = event.target.value; }) }))
      ) : null;

      const channelCount = (key) => {
        if (!capture) return 0;
        if (key === "all") return MAIN_DATA_CHANNELS.reduce((total, name) => total + (Array.isArray(capture[name]) ? capture[name].length : 0), 0);
        return Array.isArray(capture[key]) ? capture[key].length : 0;
      };

      const entriesPanel = h("div", null,
        h("div", { className: "cp-toolbar" },
          h("span", { className: "cp-muted" }, t("entries.target")),
          h(ProfileTreeSelect, {
            profiles,
            drafts,
            selectedId: selected.id,
            open: profileTreeOpen,
            onToggle: () => setProfileTreeOpen((value) => !value),
            onClose: () => setProfileTreeOpen(false),
            onSelect: setSelectedId,
            onCreate: createFrom,
          }),
          h("button", { className: "cp-btn", disabled: busy || selected.id === state.defaultProfile, onClick: () => rpc("set-default", { id: selected.id }).then(applyState).catch((reason) => setError(String(reason && reason.message ? reason.message : reason))) }, t("entries.setDefault")),
          h("button", { className: "cp-btn danger", disabled: busy || deleteBlocked, title: deleteTitle, onClick: deleteProfile }, t("entries.delete")),
          h("button", { className: "cp-btn", onClick: () => setSettingsOpen((value) => !value) }, settingsOpen ? t("entries.settingsHide") : t("entries.settings")),
          h("button", { className: "cp-btn", onClick: () => exportProfile(false) }, t("entries.export")),
          h("button", { className: "cp-btn", title: t("entries.exportAllTitle"), onClick: () => exportProfile(true) }, t("entries.exportAll")),
          h("button", { className: "cp-btn", onClick: startImport }, t("entries.import"))
        ),
        settings,
        h("div", { className: "cp-channels" },
          ...MAIN_CHANNELS.map((item) => h("button", { key: item.key, className: "cp-channel" + (channel === item.key ? " active" : ""), onClick: () => setChannel(item.key) },
            channelLabel(item.key),
            h("span", { className: "cp-count" }, String(channelCount(item.key)))
          ))
        ),
        h("div", { className: "cp-toolbar" },
          h("select", { className: "cp-select", value: status, onChange: (event) => setStatus(event.target.value) },
            ...STATUS.map((item) => {
              const count = item.key === "all" ? rows.length : item.key === "on" ? statusCounts.on : item.key === "off" ? statusCounts.off : statusCounts.modified;
              return h("option", { key: item.key, value: item.key }, t("status." + item.key) + " (" + count + ")");
            })
          ),
          h("select", { className: "cp-select", value: origin, onChange: (event) => setOrigin(event.target.value) },
            ...MAIN_ORIGINS.map((item) => h("option", { key: item.key, value: item.key }, t("origin." + item.key)))
          ),
          h("input", { className: "cp-input cp-search", placeholder: t("entries.search"), value: query, onChange: (event) => setQuery(event.target.value) }),
          h("span", { className: "cp-grow" }),
          h("span", { className: "cp-muted" }, t("entries.visibleChars", { chars: fmt(visibleChars) }) + " · " + t("entries.count", { visible: visible.length, total: rows.length }))
        ),
        !capture
          ? h("div", { className: "cp-empty" }, t("entries.empty.none"))
          : rows.length === 0
            ? h("div", { className: "cp-empty" }, t("entries.empty.channel"))
            : visible.length === 0
              ? h("div", { className: "cp-empty" }, t("entries.empty.filtered"))
              : h("div", null,
                ...groups.map((group) => h("div", { key: group.key, className: "cp-group" },
                  h("div", {
                    className: "cp-group-head",
                    role: "button",
                    tabIndex: 0,
                    "aria-expanded": collapsed[group.key] !== true,
                    onClick: () => setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true })),
                    onKeyDown: (event) => {
                      if (!event || (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar")) return;
                      if (event.target && event.currentTarget && event.target !== event.currentTarget) return;
                      if (typeof event.preventDefault === "function") event.preventDefault();
                      setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true }));
                    },
                  },
                    h("span", { className: "cp-caret" }, collapsed[group.key] ? "▸" : "▾"),
                    h("span", null, group.label),
                    h("span", { className: "cp-badge" }, String(group.rows.length)),
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-muted" }, charsOf(group.chars)),
                    h("button", {
                      className: "cp-btn",
                      disabled: editableRows(group).length === 0,
                      title: t("entries.groupToggleTitle"),
                      onClick: (event) => {
                        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
                        const list = editableRows(group);
                        const enable = !groupAllOn(group);
                        editDraft((copy) => {
                          for (const item of list) {
                            setEnabled(copy, item.row.channel, item.row.name, enable);
                          }
                        });
                      },
                    }, groupAllOn(group) ? t("entries.groupDisableAll") : t("entries.groupEnableAll"))
                  ),
                  collapsed[group.key] ? null : group.rows.map((item) => h("div", { key: item.row.channel + ":" + item.row.name + (item.row.step == null ? "" : ":" + item.row.step), className: "cp-row" },
                    !editableRow(item.row) ? h("span", { style: { width: 30, flex: "0 0 auto" } }) : h(Toggle, { on: item.on, disabled: item.locked, label: item.row.name, onChange: () => toggleEntry(item) }),
                    h("span", { className: "cp-name" }, item.row.name),
                    channel === "all" ? h("span", { className: "cp-badge" }, channelLabel(item.row.channel)) : null,
                    h("span", { className: "cp-badge" }, originText(item.row)),
                    item.replaced ? h("span", { className: "cp-badge accent" }, t("entries.badge.overridden")) : null,
                    item.row.channel === "contexts" && item.row.risk === true && (!item.on || item.replaced)
                      ? h("span", { className: "cp-badge warn", title: t("entries.badge.riskTitle") }, t("entries.badge.risk"))
                      : null,
                    item.row.sdk === true || (item.row.sdk === undefined && item.row.sent === false)
                      ? h("span", { className: "cp-badge" }, t("entries.badge.ptc"))
                      : null,
                    item.row.ineffective === true
                      ? h("span", { className: "cp-badge warn", title: t("entries.badge.ineffectiveTitle") }, t("entries.badge.ineffective"))
                      : null,
                    item.row.step ? h("span", { className: "cp-badge" }, t("entries.step", { step: item.row.step })) : null,
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-size" }, charsOf(item.row.chars)),
                    h("button", { className: "cp-link", onClick: () => {
                      const nextDrawer = { channel: item.row.channel, name: item.row.name, row: item.row, draft, locked: item.locked, session: capture ? capture.sessionId : null, profileId: selected.id };
                      drawerRef.current = nextDrawer;
                      setDrawer(nextDrawer);
                    } },
                      (item.row.channel === "sections" || item.row.channel === "contexts" ? t("entries.action.edit") : t("entries.action.view")))
                  ))
                ))
              )
      );

      const knownWorkspaces = state.workspaces || [];
      const updateBindings = (mutator) => {
        const next = orderBindings(bindings || []).slice();
        mutator(next);
        setBindings(orderBindings(next));
        bindingsVersionRef.current += 1;
        markBindingsDirty(true);
      };
      const dropAfterPointer = (event) => {
        const row = event && event.currentTarget;
        if (!row || typeof row.getBoundingClientRect !== "function") return false;
        const rect = row.getBoundingClientRect();
        return rect.height > 0 && event.clientY > rect.top + rect.height / 2;
      };
      const canDropAt = (index) => dragBinding !== null && bindingRank(bindingRows[dragBinding.from]) === bindingRank(bindingRows[index]);
      const onRowDragOver = (event, index) => {
        if (!canDropAt(index)) {
          if (dragBinding !== null && dragBinding.over !== null) setDragBinding({ ...dragBinding, over: null });
          return;
        }
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        const after = dropAfterPointer(event);
        if (dragBinding.over !== index || dragBinding.after !== after) setDragBinding({ ...dragBinding, over: index, after });
      };
      const onRowDrop = (event, index) => {
        if (!canDropAt(index)) return;
        event.preventDefault();
        const from = dragBinding.from;
        const after = dropAfterPointer(event);
        setDragBinding(null);
        if (from === index) return;
        const current = orderBindings(bindings || []);
        const moved = dropBinding(current, from, index, after);
        if (moved.every((row, at) => row.id === current[at].id)) return;
        updateBindings((next) => {
          next.splice(0, next.length, ...moved);
        });
      };
      const bindingsPanel = tab !== "bindings" ? null : h("div", { className: "cp-card" },
        h("div", { className: "cp-card-head" }, t("bindings.heading"), h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn", disabled: busy || !bindingsDirty, onClick: discardBindings }, t("bindings.discard")),
          h("button", { className: "cp-btn", onClick: () => updateBindings((next) => {
            next.push({ id: "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), workspace: "", model: "*", profile: state.defaultProfile });
          }) }, t("common.add"))),
        h("div", { className: "cp-muted" }, t("bindings.hint")),
        knownWorkspaces.length === 0
          ? h("div", { className: "cp-muted", style: { marginTop: 6 } }, t("bindings.none"))
          : h("datalist", { id: "cp-workspace-paths" },
            ...knownWorkspaces.map((workspace) => h("option", { key: workspace.path, value: workspace.path }, workspace.title || workspace.path))),
        bindingRows.length === 0
          ? h("div", { className: "cp-muted", style: { marginTop: 10 } }, t("bindings.empty"))
          : h("table", { className: "cp-table" },
            h("thead", null, h("tr", null,
              h("th", { className: "cp-drag-head" }, ""),
              h("th", null, t("bindings.workspace")),
              h("th", null, t("bindings.model")),
              h("th", null, t("bindings.profile")),
              h("th", null, ""))),
            h("tbody", null,
              ...bindingRows.map((binding, index) => {
                const known = knownWorkspaces.find((workspace) => workspace.path === binding.workspace);
                const rowClass = ["cp-binding-row"];
                if (dragBinding !== null && dragBinding.from === index) rowClass.push("cp-dragging");
                if (dragBinding !== null && dragBinding.over === index && dragBinding.from !== index) {
                  rowClass.push(dragBinding.after ? "cp-drop-after" : "cp-drop-before");
                }
                return h("tr", {
                  key: binding.id || String(index),
                  className: rowClass.join(" "),
                  style: binding.invalid ? { opacity: .58 } : undefined,
                  onDragOver: (event) => onRowDragOver(event, index),
                  onDrop: (event) => onRowDrop(event, index),
                },
                  h("td", { className: "cp-drag-head" }, h("span", {
                    className: "cp-drag",
                    draggable: true,
                    role: "button",
                    tabIndex: 0,
                    title: t("bindings.dragTitle"),
                    "aria-label": t("bindings.dragAria", { index: index + 1, count: bindingRows.length }),
                    onDragStart: (event) => {
                      setDragBinding({ from: index, over: null, after: false });
                      if (event.dataTransfer) {
                        event.dataTransfer.effectAllowed = "move";
                        try { event.dataTransfer.setData("text/plain", String(index)); } catch (error) {}
                        if (typeof event.dataTransfer.setDragImage === "function" && event.currentTarget) {
                          try { event.dataTransfer.setDragImage(event.currentTarget, 10, 12); } catch (error) {}
                        }
                      }
                    },
                    onDragEnd: () => setDragBinding(null),
                    onKeyDown: (event) => {
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                      event.preventDefault();
                      const direction = event.key === "ArrowUp" ? -1 : 1;
                      setDragBinding(null);
                      updateBindings((next) => {
                        const moved = moveBinding(next, index, direction);
                        next.splice(0, next.length, ...moved);
                      });
                    },
                  }, "⠿")),
                  h("td", null, h("input", {
                    className: "cp-input",
                    list: knownWorkspaces.length > 0 ? "cp-workspace-paths" : undefined,
                    title: known ? (known.title || known.path) : (binding.workspace || ""),
                    placeholder: t("bindings.workspacePlaceholder"),
                    value: binding.workspace || "",
                    onChange: (event) => updateBindings((next) => { next[index] = { ...next[index], workspace: event.target.value }; }),
                  })),
                  h("td", null, h("input", {
                    className: "cp-input",
                    placeholder: t("bindings.modelPlaceholder"),
                    value: binding.model || "",
                    onChange: (event) => updateBindings((next) => { next[index] = { ...next[index], model: event.target.value }; }),
                  })),
                  h("td", null, h("select", {
                    className: "cp-select",
                    value: binding.profile,
                    onChange: (event) => updateBindings((next) => { next[index] = { ...next[index], profile: event.target.value }; }),
                  }, ...profiles.map((profile) => h("option", { key: profile.id, value: profile.id }, uniqueProfileLabel(profile, profiles))))),
                  h("td", null, h("div", { className: "cp-binding-actions" },
                    binding.invalid ? h("span", { className: "cp-badge warn", title: t("bindings.invalidTitle") }, t("bindings.invalid")) : null,
                    h("button", { className: "cp-btn", onClick: () => {
                      updateBindings((next) => next.splice(index, 1));
                    } }, t("common.remove"))
                  ))
                );
              })
            )
          )
      );

      const overviewPanel = capture ? h("div", null,
        h("div", { className: "cp-grid" },
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.total")), h("div", { className: "cp-kpi-value" }, fmt(estimate.total)), h("div", { className: "cp-kpi-note" }, t("overview.estimateNote"))),
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.sections")), h("div", { className: "cp-kpi-value" }, fmt(estimate.sections))),
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.contexts")), h("div", { className: "cp-kpi-value" }, fmt(estimate.contexts))),
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.tools")), h("div", { className: "cp-kpi-value" }, fmt(estimate.tools))),
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.skills")), h("div", { className: "cp-kpi-value" }, fmt(estimate.skills))),
          h("div", { className: "cp-kpi" }, h("div", { className: "cp-kpi-label" }, t("overview.entries")), h("div", { className: "cp-kpi-value" }, fmt(estimate.count)))
        ),
        h("div", { className: "cp-card" },
          h("div", { className: "cp-card-head" }, t("overview.heaviest")),
          ...heaviestGroups.slice(0, 10).map((group) => {
            const max = Math.max(1, heaviestGroups.length > 0 ? heaviestGroups[0].chars : 1);
            return h("div", { key: group.key, style: { marginBottom: 8 } },
              h("div", { className: "cp-toolbar", style: { margin: "0 0 4px" } },
                h("span", { className: "cp-name" }, group.label),
                h("span", { className: "cp-grow" }),
                h("span", { className: "cp-muted" }, t("overview.group", { chars: fmt(group.chars), count: group.rows.length }))
              ),
              h("div", { className: "cp-bar" }, h("i", { style: { width: Math.max(2, Math.round((group.chars / max) * 100)) + "%" } }))
            );
          })
        ),
        h("div", { className: "cp-card" },
          h("div", { className: "cp-card-head" }, t("overview.notes")),
          h("div", { className: "cp-muted" }, t("overview.note.estimate")),
          personaChars > 0 ? h("div", { className: "cp-muted", style: { marginTop: 6 } }, t("overview.note.persona", { chars: fmt(personaChars) })) : null
        )
      ) : h("div", { className: "cp-empty" }, t("overview.empty"));

      const body = tab === "entries" ? entriesPanel
        : tab === "bindings" ? bindingsPanel
          : overviewPanel;

      return h("div", { className: "cp-page" },
        h(Styles),
        header,
        loadError ? h("div", { className: "cp-error" }, loadError) : null,
        error ? h("div", { className: "cp-error" }, error) : null,
        notice ? h("div", { className: "cp-notice" }, notice) : null,
        body,
        drawer ? h(Drawer, {
          target: drawer,
          onClose: () => { drawerRef.current = null; setDrawer(null); },
          onStage: drawer.locked || drawer.profileId === undefined ? undefined : (value) => stageDrawer(drawer, value),
        }) : null,
        share ? h(ShareDialog, { mode: share.mode, all: share.all === true, initialText: share.text, error: share.error, onClose: () => setShare(null), onImport: importProfile }) : null
      );
    }

    function sessionStatusOf(row, inSession) {
      if (!inSession) return "absent";
      if (row.present === false) return "absent";
      if (row.ineffective === true) return row.on === false ? "off" : "on";
      if (row.blocked === true) return "off";
      if (row.on === false) return row.present === true && row.blocked === false ? "absent" : "off";
      return "on";
    }

    function captureRows(capture) {
      const list = [];
      if (!capture) return list;
      for (const key of DATA_CHANNELS) {
        for (const row of capture[key] || []) {
          if (row && typeof row === "object") list.push({ ...row, channel: row.channel || key });
        }
      }
      return list;
    }

    /** Union the session capture with the global catalog: rows the session
     * never saw are kept as "not included" instead of silently disappearing. */
    function mergeSessionRows(sessionCapture, globalCapture) {
      const merged = new Map();
      const keyOf = (row) => row.channel === "messages"
        ? "messages:" + row.name
        : row.channel + ":" + row.name + (row.step == null ? "" : ":" + row.step);
      const add = (row, inSession) => {
        const key = keyOf(row);
        const existing = merged.get(key);
        if (existing !== undefined && existing.inSession && !inSession) return;
        merged.set(key, { row, inSession });
      };
      for (const row of captureRows(globalCapture)) add(row, false);
      for (const row of captureRows(sessionCapture)) add(row, true);
      const list = [];
      for (const entry of merged.values()) {
        list.push({ row: entry.row, inSession: entry.inSession, status: sessionStatusOf(entry.row, entry.inSession) });
      }
      return list;
    }

    function SessionPresetsView(props) {
      const tr = props.t || t;
      const sessionId = props.sessionId;
      const [snapshot, setSnapshot] = useState({ loading: true, error: null, session: null, global: null, profiles: [], profileId: null, sessionPinned: false, sessionMode: "auto" });
      const [nonce, setNonce] = useState(0);
      const [channel, setChannel] = useState("all");
      const [status, setStatus] = useState("all");
      const [origin, setOrigin] = useState("all");
      const [query, setQuery] = useState("");
      const [collapsed, setCollapsed] = useState({});
      const [drawer, setDrawer] = useState(null);
      const [drafts, setDrafts] = useState({});
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState(null);

      useEffect(() => {
        setDrawer(null);
        setDrafts({});
        setNotice(null);
        setChannel("all");
        setStatus("all");
        setOrigin("all");
        setQuery("");
        setCollapsed({});
      }, [sessionId]);

      useEffect(() => {
        if (!sessionId) return undefined;
        let cancelled = false;
        let inFlight = false;
        const load = () => {
          if (inFlight) return;
          if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
          inFlight = true;
          Promise.all([
            rpc("state", { session: sessionId }),
            rpc("state", {}),
          ]).then(([sessionState, globalState]) => {
            if (cancelled) return;
            const profiles = sessionState && Array.isArray(sessionState.profiles) ? sessionState.profiles : [];
            const pinnedId = sessionState && sessionState.sessionPinned ? sessionState.sessionProfile : null;
            const profileId = pinnedId && profiles.some((profile) => profile.id === pinnedId)
              ? pinnedId
              : (sessionState && typeof sessionState.resolved === "string" ? sessionState.resolved : null);
            setSnapshot({
              loading: false,
              error: null,
              session: sessionState && sessionState.capture ? sessionState.capture : null,
              global: globalState && globalState.capture && globalState.capture.scope === "global" ? globalState.capture : null,
              profiles,
              profileId,
              sessionPinned: sessionState ? sessionState.sessionPinned === true : false,
              sessionMode: sessionState && sessionState.sessionMode ? sessionState.sessionMode : "auto",
            });
          }).catch((reason) => {
            if (cancelled) return;
            setSnapshot((previous) => ({ ...previous, loading: false, error: String(reason && reason.message ? reason.message : reason) }));
          }).finally(() => { inFlight = false; });
        };
        setSnapshot((previous) => ({ ...previous, loading: true, error: null }));
        load();
        const timer = setInterval(load, 15000);
        const onVisible = () => { if (typeof document === "undefined" || document.visibilityState !== "hidden") load(); };
        if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
        return () => {
          cancelled = true;
          clearInterval(timer);
          if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
        };
      }, [sessionId, nonce]);

      const sessionCapture = snapshot.session && snapshot.session.scope === "session" && snapshot.session.sessionId === sessionId ? snapshot.session : null;
      const merged = useMemo(() => mergeSessionRows(sessionCapture, snapshot.global), [sessionCapture, snapshot.global]);
      const profiles = snapshot.profiles || [];
      const targetId = snapshot.profileId;
      const targetProfile = targetId ? profiles.find((profile) => profile.id === targetId) || null : null;
      const draft = targetId && drafts[targetId] ? drafts[targetId] : targetProfile;
      const hasDraft = Object.keys(drafts).length > 0;
      const editDraft = (mutator) => {
        if (!targetId || !targetProfile) return;
        setDrafts((previous) => {
          const base = previous[targetId] || targetProfile;
          const copy = JSON.parse(JSON.stringify(base));
          mutator(copy);
          return { ...previous, [targetId]: copy };
        });
        setNotice(null);
      };
      const applyDrafts = async () => {
        if (busy || !hasDraft) return;
        setBusy(true);
        setNotice(null);
        try {
          const next = await rpc("apply", { profiles: Object.values(drafts), session: sessionId });
          setDrafts({});
          if (next) {
            const nextProfiles = Array.isArray(next.profiles) ? next.profiles : profiles;
            const pinnedId = next.sessionPinned ? next.sessionProfile : null;
            const profileId = pinnedId && nextProfiles.some((profile) => profile.id === pinnedId)
              ? pinnedId
              : (typeof next.resolved === "string" ? next.resolved : targetId);
            setSnapshot((previous) => ({
              ...previous,
              loading: false,
              error: null,
              session: next.capture ? next.capture : previous.session,
              profiles: nextProfiles,
              profileId,
              sessionPinned: next.sessionPinned === true,
              sessionMode: next.sessionMode || previous.sessionMode,
            }));
          }
          setNotice(tr("sessionView.applied"));
        } catch (reason) {
          setSnapshot((previous) => ({ ...previous, error: String(reason && reason.message ? reason.message : reason) }));
        } finally {
          setBusy(false);
        }
      };
      const discardDrafts = () => {
        setDrafts({});
        setNotice(null);
      };
      const statusCounts = { on: 0, off: 0, absent: 0 };
      for (const item of merged) statusCounts[item.status] += 1;
      const visible = [];
      for (const item of merged) {
        if (channel !== "all" && item.row.channel !== channel) continue;
        if (status !== "all" && item.status !== status) continue;
        if (origin !== "all" && item.row.origin !== origin) continue;
        if (query.trim().length > 0) {
          const haystack = (item.row.name + " " + (item.row.provider || "") + " " + (item.row.group || "") + " " + (item.row.channel || "")).toLowerCase();
          if (!haystack.includes(query.trim().toLowerCase())) continue;
        }
        const toggleOn = draft ? rowEnabled(draft, item.row) : item.status === "on";
        visible.push({ row: item.row, on: item.status === "on", toggleOn, status: item.status, replaced: item.row.overridden === true, inSession: item.inSession });
      }
      const groups = groupRows(visible);
      const visibleChars = visible.reduce((total, item) => total + (Number(item.row.chars) || 0), 0);
      // PTC sends one run_code schema; tool definitions live in tools:sdk, so
      // do not count the individual tool rows again in the content total.
      const ptc = sessionCapture !== null && sessionCapture.ptc === true;
      const enabledChars = merged.reduce((total, item) => {
        if (item.status !== "on") return total;
        if (ptc && item.row.channel === "tools") return total;
        return total + (Number(item.row.chars) || 0);
      }, 0);
      const statusLabel = (key) => key === "all" ? tr("status.all") : tr("sessionView.status." + key);
      const subtitle = sessionCapture
        ? tr("sessionView.subtitle", { id: shortId(sessionId), time: timeText(sessionCapture.at) })
          + (sessionCapture.profileId ? " · " + tr("sessionView.profile", { id: sessionCapture.profileId }) : "")
          + (sessionCapture.stale ? " · " + tr("page.subtitle.stale") : "")
        : tr("sessionView.empty");
      const details = sessionCapture
        ? tr("sessionView.counts", { on: statusCounts.on, off: statusCounts.off, absent: statusCounts.absent })
          + " · " + tr("sessionView.chars", { chars: fmt(enabledChars) })
          + (sessionCapture.host && sessionCapture.host.system !== null && sessionCapture.host.tools !== null ? " · " + tr("sessionView.host", { system: fmt(sessionCapture.host.system), tools: fmt(sessionCapture.host.tools) }) : "")
        : "";
      const channelCount = (key) => key === "all" ? merged.length : merged.filter((item) => item.row.channel === key).length;
      const openRow = (item) => setDrawer({
        channel: item.row.channel,
        name: item.row.name,
        row: item.row,
        draft,
        profileId: targetId || undefined,
        session: item.inSession ? sessionId : null,
      });
      const stageDrawer = (target, value) => {
        if (!targetId || !targetProfile) return;
        editDraft((copy) => {
          const ch = copy[target.channel];
          if (!ch) return;
          if (value === null || value === undefined) delete ch.replace[target.name];
          else setReplaceValue(ch.replace, target.name, value);
        });
      };
      const groupAllOn = (group) => {
        if (!draft) return false;
        const list = group.rows.filter((item) => editableRow(item.row));
        return list.length > 0 && list.every((item) => rowEnabled(draft, item.row));
      };

      return h("div", { className: "cp-page cp-session-page" },
        h(Styles),
        h("div", { className: "cp-title-row" },
          h("div", { className: "cp-title" }, tr("sessionView.title")),
          targetId ? h("span", { className: "cp-badge" }, tr("sessionView.profile", { id: targetId })) : null,
          h("span", { className: "cp-badge" }, tr("sessionView.editable")),
          h("span", { className: "cp-grow" }),
          snapshot.loading ? h("span", { className: "cp-muted" }, tr("page.loading")) : null,
          h("button", { className: "cp-btn", onClick: () => setNonce((value) => value + 1) }, tr("page.refresh"))
        ),
        h("div", { className: "cp-sub" }, subtitle),
        details ? h("div", { className: "cp-sub" }, details) : null,
        hasDraft ? h("div", { className: "cp-apply" },
          h("span", null, tr("page.apply.unsaved")),
          h("span", { className: "cp-muted" }, tr("page.apply.drafts", { count: Object.keys(drafts).length })),
          h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn primary", disabled: busy, onClick: () => void applyDrafts() }, tr("page.apply.apply")),
          h("button", { className: "cp-btn", disabled: busy, onClick: discardDrafts }, tr("page.apply.discard"))
        ) : null,
        snapshot.error ? h("div", { className: "cp-error" }, snapshot.error) : null,
        notice ? h("div", { className: "cp-notice" }, notice) : null,
        !sessionCapture
          ? h("div", { className: "cp-empty" }, snapshot.loading ? tr("page.loading") : tr("sessionView.empty"))
          : h("div", null,
            h("div", { className: "cp-channels" },
              ...CHANNELS.map((item) => h("button", { key: item.key, className: "cp-channel" + (channel === item.key ? " active" : ""), onClick: () => setChannel(item.key) },
                tr("channel." + item.key),
                h("span", { className: "cp-count" }, String(channelCount(item.key)))
              ))
            ),
            h("div", { className: "cp-toolbar" },
              h("select", { className: "cp-select", value: status, onChange: (event) => setStatus(event.target.value) },
                ...SESSION_STATUS.map((item) => {
                  const count = item.key === "all" ? merged.length : statusCounts[item.key];
                  return h("option", { key: item.key, value: item.key }, statusLabel(item.key) + " (" + count + ")");
                })
              ),
              h("select", { className: "cp-select", value: origin, onChange: (event) => setOrigin(event.target.value) },
                ...ORIGINS.map((item) => h("option", { key: item.key, value: item.key }, tr("origin." + item.key)))
              ),
              h("input", { className: "cp-input cp-search", placeholder: tr("entries.search"), value: query, onChange: (event) => setQuery(event.target.value) }),
              h("span", { className: "cp-grow" }),
              h("span", { className: "cp-muted" }, tr("entries.visibleChars", { chars: fmt(visibleChars) }) + " · " + tr("entries.count", { visible: visible.length, total: merged.length }))
            ),
            visible.length === 0
              ? h("div", { className: "cp-empty" }, tr("entries.empty.filtered"))
              : h("div", null,
                ...groups.map((group) => h("div", { key: group.key, className: "cp-group" },
                  h("div", {
                    className: "cp-group-head",
                    role: "button",
                    tabIndex: 0,
                    "aria-expanded": collapsed[group.key] !== true,
                    onClick: () => setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true })),
                    onKeyDown: (event) => {
                      if (!event || (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar")) return;
                      if (event.target && event.currentTarget && event.target !== event.currentTarget) return;
                      if (typeof event.preventDefault === "function") event.preventDefault();
                      setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true }));
                    },
                  },
                    h("span", { className: "cp-caret" }, collapsed[group.key] ? "▸" : "▾"),
                    h("span", null, group.label),
                    h("span", { className: "cp-badge" }, String(group.rows.length)),
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-muted" }, charsOf(group.chars)),
                    h("button", {
                      className: "cp-btn",
                      disabled: !draft || busy || group.rows.filter((item) => editableRow(item.row)).length === 0,
                      title: tr("entries.groupToggleTitle"),
                      onClick: (event) => {
                        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
                        const enable = !groupAllOn(group);
                        editDraft((copy) => {
                          for (const item of group.rows) {
                            if (!editableRow(item.row)) continue;
                            setEnabled(copy, item.row.channel, item.row.name, enable);
                          }
                        });
                      },
                    }, groupAllOn(group) ? tr("entries.groupDisableAll") : tr("entries.groupEnableAll"))
                  ),
                  collapsed[group.key] ? null : group.rows.map((item) => h("div", { key: item.row.channel + ":" + item.row.name + (item.row.step == null ? "" : ":" + item.row.step), className: "cp-row cp-row-" + item.status },
                    h(Toggle, {
                      on: item.toggleOn,
                      disabled: !draft || busy,
                      label: item.row.name,
                      onChange: () => editDraft((copy) => { setEnabled(copy, item.row.channel, item.row.name, !item.toggleOn); }),
                    }),
                    h("span", { className: "cp-status " + item.status }, statusLabel(item.status)),
                    h("span", { className: "cp-name" }, item.row.name),
                    channel === "all" ? h("span", { className: "cp-badge" }, tr("channel." + item.row.channel)) : null,
                    h("span", { className: "cp-badge" }, originText(item.row)),
                    item.row.overridden ? h("span", { className: "cp-badge accent" }, tr("entries.badge.overridden")) : null,
                    item.row.channel === "contexts" && item.row.risk === true && (item.status !== "on" || item.row.overridden === true)
                      ? h("span", { className: "cp-badge warn", title: tr("entries.badge.riskTitle") }, tr("entries.badge.risk"))
                      : null,
                    item.row.sdk === true || (item.row.sdk === undefined && item.row.sent === false)
                      ? h("span", { className: "cp-badge" }, tr("entries.badge.ptc"))
                      : null,
                    item.row.ineffective === true
                      ? h("span", { className: "cp-badge warn", title: tr("entries.badge.ineffectiveTitle") }, tr("entries.badge.ineffective"))
                      : null,
                    item.row.step ? h("span", { className: "cp-badge" }, tr("entries.step", { step: item.row.step })) : null,
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-size" }, charsOf(item.row.chars)),
                    h("button", { className: "cp-link", onClick: () => openRow(item) },
                      item.row.channel === "sections" || item.row.channel === "contexts" ? tr("entries.action.edit") : tr("entries.action.view"))
                  ))
                ))
              )
          ),
        drawer ? h(Drawer, {
          target: drawer,
          onClose: () => setDrawer(null),
          onStage: drawer.profileId === undefined || !draft ? undefined : (value) => stageDrawer(drawer, value),
        }) : null
      );
    }

    function PresetsIcon({ size }) {
      const edge = size || 16;
      return h("svg", { width: edge, height: edge, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" },
        h("path", { d: "M4 7.5 12 3l8 4.5-8 4.5-8-4.5Z" }),
        h("path", { d: "M4 12.5 12 17l8-4.5" }),
        h("path", { d: "M4 17 12 21.5 20 17" })
      );
    }

    function DockChip(props) {
      // conversation.input.right is a strict session-scoped slot: its standard
      // props include sessionId, so no adapter or global state is needed.
      const sessionId = pickSessionId(props);
      const [snapshot, setSnapshot] = useState(null);
      const [open, setOpen] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [anchor, setAnchor] = useState(null);
      const chipRef = useRef(null);
      const popRef = useRef(null);
      const menuId = useRef("context-presets-menu-" + Math.random().toString(36).slice(2, 8)).current;
      const pinned = snapshot ? snapshot.sessionPinned === true : false;

      // Anchor the popped menu against the chip's viewport rect and render it
      // through a portal: the docked composer clips (and stacks) in-flow
      // overlays, and the chip must stay reachable while the menu is open.
      const place = () => {
        if (chipRef.current === null) return;
        const rect = chipRef.current.getBoundingClientRect();
        const width = Math.min(340, Math.max(280, window.innerWidth - 16));
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        // Prefer opening upward, but flip below when the chip sits near the top
        // (the blank-home composer) and there is more room underneath.
        const useBelow = rect.top < 340 && (window.innerHeight - rect.bottom) > rect.top;
        setAnchor(useBelow
          ? { left, top: rect.bottom + 6, maxHeight: window.innerHeight - rect.bottom - 14 }
          : { left, bottom: Math.max(8, window.innerHeight - rect.top + 6), maxHeight: rect.top - 14 });
      };
      const focusChip = () => {
        if (chipRef.current !== null && typeof chipRef.current.focus === "function") chipRef.current.focus();
      };
      const closeMenuAndFocus = () => {
        setOpen(false);
        focusChip();
      };
      const onMenuKeyDown = (event) => {
        if (!event || typeof event.key !== "string") return;
        const root = popRef.current;
        if (root === null || typeof root.querySelectorAll !== "function") return;
        if (event.key === "Escape") {
          if (typeof event.preventDefault === "function") event.preventDefault();
          closeMenuAndFocus();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
        const items = Array.from(root.querySelectorAll('[role="menuitemradio"]')).filter((node) => node.disabled !== true);
        if (items.length === 0) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        const active = typeof document === "undefined" ? null : document.activeElement;
        const at = items.indexOf(active);
        let next = at;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = items.length - 1;
        else if (event.key === "ArrowDown") next = at < 0 ? 0 : Math.min(items.length - 1, at + 1);
        else next = at < 0 ? items.length - 1 : Math.max(0, at - 1);
        if (items[next] && typeof items[next].focus === "function") items[next].focus();
      };

      useEffect(() => {
        if (!open) return undefined;
        place();
        const first = popRef.current === null ? null : popRef.current.querySelector('[role="menuitemradio"]:not([disabled])');
        if (first !== null && typeof first.focus === "function") first.focus();
        const onPointerDown = (event) => {
          if (chipRef.current !== null && chipRef.current.contains(event.target)) return;
          if (popRef.current !== null && popRef.current.contains(event.target)) return;
          closeMenuAndFocus();
        };
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          closeMenuAndFocus();
        };
        const onMove = () => place();
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKey);
        window.addEventListener("resize", onMove);
        window.addEventListener("scroll", onMove, true);
        return () => {
          document.removeEventListener("pointerdown", onPointerDown);
          document.removeEventListener("keydown", onKey);
          window.removeEventListener("resize", onMove);
          window.removeEventListener("scroll", onMove, true);
        };
      }, [open]);

      // Serialize this chip's requests, coalescing model updates to the newest
      // selection. A late read must not replace a manual choice, and a late
      // write must not repin the session after its successor has landed.
      const syncRef = useRef(null);
      const refresh = useCallback(async (profile = null) => {
        const flow = syncRef.current;
        if (!sessionId || !flow || flow.session !== sessionId) return;
        if (profile !== null) {
          if (flow.profile !== null) return;
          flow.profile = profile;
          setBusy(true);
          setError(null);
        }
        const selection = readModelSelection(sessionId);
        const key = selection ? JSON.stringify([selection.provider, selection.model]) : "";
        flow.latest = key;
        if (flow.active) return;
        flow.active = true;
        const manual = flow.profile !== null;
        // Retry once on an independent refresh, never in a failure loop. Beyond
        // that, only a new selection or explicit menu choice can write again.
        if (key && key !== flow.attempted) flow.failures = 0;
        const sync = !manual && key && key !== flow.confirmed && flow.failures < 2;
        const payload = { session: sessionId, view: "chip" };
        if (selection) payload.selection = selection;
        if (manual) payload.profile = flow.profile === "__auto__" ? null : flow.profile;
        if (sync) {
          flow.attempted = key;
          flow.confirmed = "";
        }
        const superseded = () => flow.latest !== key || (!manual && flow.profile !== null);
        const display = (next) => {
          if (syncRef.current !== flow || superseded()) return;
          flow.hasSnapshot = true;
          setSnapshot(next);
        };
        try {
          const next = await rpc(manual ? "set-session" : sync ? "sync-selection" : "state", payload);
          if (syncRef.current !== flow) return;
          if (manual || sync) {
            flow.confirmed = key;
            flow.failures = 0;
            setError((previous) => previous === "chip.syncFailed" ? null : previous);
          }
          display(next);
          if (manual) {
            if (popRef.current && typeof popRef.current.contains === "function"
              && typeof document !== "undefined" && popRef.current.contains(document.activeElement)) focusChip();
            setOpen(false);
          }
        } catch (reason) {
          if (syncRef.current !== flow) return;
          if (manual) setError("chip.switchFailed");
          if (sync) {
            flow.failures += 1;
            if (!superseded()) {
              setError("chip.syncFailed");
              // A failed first write leaves no choices to retry with. Read the
              // saved profiles once, without confirming the model selection.
              if (!flow.hasSnapshot && flow.failures === 1) {
                try { display(await rpc("state", { session: sessionId, view: "chip" })); }
                catch (error) { /* keep the sync warning until recovery */ }
              }
            }
          }
        } finally {
          if (syncRef.current === flow) {
            flow.active = false;
            if (manual) {
              flow.profile = null;
              setBusy(false);
            }
            if (superseded()) void refresh();
          }
        }
      }, [sessionId]);

      useEffect(() => {
        syncRef.current = { session: sessionId, profile: null, confirmed: "", attempted: "", failures: 0 };
        setSnapshot(null);
        setOpen(false);
        setBusy(false);
        setError(null);
        void refresh();
        return () => { syncRef.current = null; };
      }, [refresh, sessionId]);
      useEffect(() => {
        if (!sessionId || !modelDirectories) return undefined;
        let directory = null;
        try { directory = modelDirectories.directoryFor(sessionId); } catch (error) { return undefined; }
        if (directory && typeof directory.load === "function") void directory.load().catch(() => undefined);
        const store = directory && directory.store;
        if (!store || typeof store.subscribe !== "function") return undefined;
        const off = store.subscribe(() => { void refresh(); });
        return () => { if (typeof off === "function") off(); };
      }, [sessionId, refresh]);
      // The model-directory subscription above already fires on a switch; the
      // timer is only a slow fallback for edits made from the panel, and it is
      // paused while the tab is hidden.
      useEffect(() => {
        if (typeof document === "undefined") return undefined;
        const tick = () => { if (document.visibilityState !== "hidden") void refresh(); };
        const timer = setInterval(tick, 30000);
        document.addEventListener("visibilitychange", tick);
        return () => {
          clearInterval(timer);
          document.removeEventListener("visibilitychange", tick);
        };
      }, [refresh]);

      // The server already reports the pinned profile as `resolved`; the chip
      // never needs the panel-only capture to know which profile is in effect.
      const resolvedId = snapshot ? snapshot.resolved : null;
      const profile = snapshot && snapshot.profiles ? snapshot.profiles.find((entry) => entry.id === resolvedId) : null;
      const workspaceProfile = snapshot && snapshot.profiles && snapshot.workspaceBinding
        ? snapshot.profiles.find((entry) => entry.id === snapshot.workspaceBinding)
        : null;
      const followsWorkspace = Boolean(workspaceProfile) && (!snapshot.sessionPinned || snapshot.sessionProfile === snapshot.workspaceBinding);
      const label = profile ? uniqueProfileLabel(profile, snapshot.profiles) : t("chip.auto");
      const statusText = !snapshot
        ? ""
        : snapshot.sessionPinned
          ? (snapshot.sessionMode === "manual" ? t("chip.status.manual") : followsWorkspace ? t("chip.status.autoWorkspace") : t("chip.status.autoPinned"))
          : t("chip.status.autoUnpinned");
      const autoText = snapshot && followsWorkspace ? t("chip.autoWorkspace") : snapshot && snapshot.sessionPinned ? t("chip.autoPinned") : t("chip.autoUnpinned");
      const footerText = snapshot && snapshot.sessionPinned
        ? (snapshot.sessionMode === "manual" ? t("chip.footer.manual") : followsWorkspace ? t("chip.footer.autoWorkspace") : t("chip.footer.autoPinned"))
        : t("chip.footer.autoUnpinned");

      const chipTitle = error ? t("chip.aria") + ": " + t(error) : t("chip.aria");
      return h(react.Fragment, null, h(Styles), h("span", { style: { position: "relative", display: "inline-flex" } },
        h("button", {
          ref: chipRef,
          type: "button",
          className: "cp-chip",
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? menuId : undefined,
          "aria-label": chipTitle,
          title: chipTitle,
          onClick: () => { if (!open) place(); setOpen((value) => !value); },
        },
          error ? h("span", { "aria-hidden": true, style: { color: "var(--dsw-alias-state-error-primary)" } }, "!") : null,
          h("span", null, sessionId && snapshot ? t("chip.label", { label }) : t("chip.label.plain")),
          sessionId && snapshot && !pinned ? h("span", { style: { opacity: .6 } }, t("chip.pendingSend")) : null
        ),
        open ? createPortal(h("div", {
          ref: popRef,
          id: menuId,
          className: "cp-pop",
          role: "menu",
          "aria-label": t("chip.aria"),
          onKeyDown: onMenuKeyDown,
          style: anchor === null ? { visibility: "hidden" } : { ...anchor, boxSizing: "border-box", overflowY: "auto" },
        },
          !sessionId
            ? h("div", { style: { padding: "4px 8px", fontSize: 12, opacity: .8 } }, t("chip.notConnected"))
            : h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.session", { id: shortId(sessionId), status: statusText })),
          error ? h("div", { className: "cp-error", role: "alert", style: { position: "sticky", top: 0 } }, t(error)) : null,
          sessionId && snapshot && snapshot.sessionMode === "auto" && workspaceProfile && (!snapshot.sessionPinned || followsWorkspace)
            ? h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.workspaceBinding", { label: uniqueProfileLabel(workspaceProfile, snapshot.profiles) }))
            : null,
          sessionId ? h("button", {
            type: "button",
            role: "menuitemradio",
            "aria-checked": snapshot ? snapshot.sessionMode === "auto" : false,
            className: "cp-pop-item",
            "aria-disabled": busy,
            disabled: busy,
            onClick: () => { if (!busy) void refresh("__auto__"); },
          },
            h("span", { style: { width: 14 } }, snapshot && snapshot.sessionMode === "auto" ? "●" : ""),
            h("span", { style: { flex: 1 } }, snapshot ? autoText : t("chip.auto"))
          ) : null,
          ...(snapshot ? snapshot.profiles.map((entry) => h("button", {
            key: entry.id,
            type: "button",
            role: "menuitemradio",
            "aria-checked": snapshot.sessionMode === "manual" && snapshot.sessionProfile === entry.id,
            className: "cp-pop-item",
            "aria-disabled": busy,
            disabled: busy,
            onClick: () => { if (!busy) void refresh(entry.id); },
          },
            h("span", { style: { width: 14 } }, snapshot.sessionMode === "manual" && snapshot.sessionProfile === entry.id ? "●" : ""),
            h("span", { style: { flex: 1 } }, uniqueProfileLabel(entry, snapshot.profiles)),
            entry.id === snapshot.defaultProfile ? h("span", { style: { fontSize: 11, opacity: .6 } }, t("chip.default")) : null
          )) : []),
          snapshot ? h("div", { style: { padding: "4px 8px", fontSize: 11, opacity: .65 } }, footerText) : null,
          busy ? h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.switching")) : null
        ), document.body) : null
      ));
    }

    function apply(ctx) {
      bridge = (endpoint, payload) => ctx.connection.rpc.call(RPC_CHANNEL, endpoint, payload);
      // Normal forks carry no parentSession. The session controller knows the
      // source id at fork time, so forward it once the child exists; this also
      // covers a source that is no longer live.
      if (typeof ctx.inject === "function") ctx.inject(["sessions"], (scope) => {
        try {
          const sessions = scope.sessions;
          if (!sessions || typeof sessions.fork !== "function") return;
          const install = () => {
            // Unwrap a wrapper left by an earlier apply (HMR overlap) instead
            // of nesting it, and keep the descriptor of the true original so
            // teardown never restores a stale wrapper.
            let original = sessions.fork;
            let storedDescriptor = null;
            let hasStoredDescriptor = false;
            const visited = new Set();
            while (typeof original === "function" && original.__dshContextPresetsForkHook === true && !visited.has(original)) {
              visited.add(original);
              if (Object.prototype.hasOwnProperty.call(original, "__dshContextPresetsOriginal")
                && typeof original.__dshContextPresetsOriginal === "function") {
                if (Object.prototype.hasOwnProperty.call(original, "__dshContextPresetsDescriptor")) {
                  storedDescriptor = original.__dshContextPresetsDescriptor;
                  hasStoredDescriptor = true;
                }
                original = original.__dshContextPresetsOriginal;
              } else {
                break;
              }
            }
            if (typeof original !== "function") return;
            const descriptor = hasStoredDescriptor
              ? storedDescriptor
              : (Object.prototype.hasOwnProperty.call(sessions, "fork")
                ? Object.getOwnPropertyDescriptor(sessions, "fork")
                : null);
            const wrapped = async function (options) {
              const childId = await original.call(this, options);
              const parentId = options && typeof options.sessionId === "string" ? options.sessionId : null;
              if (parentId !== null && typeof childId === "string" && childId.length > 0) {
                try { await bridge("inherit-session", { parent: parentId, child: childId }); } catch (error) { /* inheritance is best-effort */ }
              }
              return childId;
            };
            wrapped.__dshContextPresetsForkHook = true;
            wrapped.__dshContextPresetsOriginal = original;
            wrapped.__dshContextPresetsDescriptor = descriptor;
            sessions.fork = wrapped;
            return () => {
              try {
                if (sessions.fork !== wrapped) return;
                if (descriptor !== null && descriptor !== undefined) Object.defineProperty(sessions, "fork", descriptor);
                else delete sessions.fork;
              } catch (error) { /* the fork hook is optional */ }
            };
          };
          if (typeof scope.effect === "function") scope.effect(install, "context-presets: fork bridge");
          else ctx.effect(install, "context-presets: fork bridge");
        } catch (error) { /* the fork hook is optional */ }
      });
      if (ctx.locale && typeof ctx.locale.register === "function") {
        ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh: ZH, en: EN }), "context-presets: dictionaries");
        t = ctx.locale.bind(LOCALE_NS);
      }
      if (typeof ctx.inject === "function") ctx.inject(["modelDirectories"], (scope) => {
        modelDirectories = scope.modelDirectories || null;
      });
      ctx.slots.inject("main", function* () {
        yield ctx.slots.register({ name: "main", key: PANEL_ID }, ContextPresetsPage);
      });
      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
        name: "sidebar.panellist",
        id: PANEL_ID,
        order: 1,
        label: () => t("panel.label"),
      }, PresetsIcon));
      ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
        name: "conversation.input.right",
        id: "context-presets",
        order: 7,
      }, DockChip));
      ctx.slots.inject("conversation.view", () => ctx.slots.register({
        name: "conversation.view",
        id: "context-presets-session",
        order: 20,
        locale: LOCALE_NS,
        label: () => t("sessionView.label"),
      }, SessionPresetsView));
    }

    const inject = ["slots", "connection", "locale"];

    exports.apply = apply;
    exports.inject = inject;
    exports.__locales = { zh: ZH, en: EN };
    return module.exports;
  },
});
