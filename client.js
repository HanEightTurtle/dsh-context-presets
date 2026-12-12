// dsh-context-presets client half (v0.3.1).
//
// The main panel is the global catalog. Every edit is staged; "应用" writes.
// Tabs: entries / workspace bindings / model bindings / overview. Profile
// management lives inline on the entries tab, and the channel list starts with
// "全部". A conversation-view tab shows the live session read-only: enabled,
// disabled, and entries the session never had.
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
      "page.apply.bindings": "模型绑定",
      "page.apply.workspaceBindings": "工作区绑定",
      "page.apply.detail": "（{parts}）",
      "page.apply.apply": "应用",
      "page.apply.discard": "放弃",
      "page.tab.entries": "条目",
      "page.tab.workspaces": "工作区绑定",
      "page.tab.bindings": "模型绑定",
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
      "entries.unsaved": " · 未应用",
      "entries.importedSuffix": "（导入）",
      "entries.new": "新建",
      "entries.copy": "{label} 副本",
      "entries.setDefault": "设为默认",
      "entries.delete": "删除",
      "entries.settings": "预设设置",
      "entries.settingsHide": "收起设置",
      "entries.export": "导出",
      "entries.import": "导入",
      "entries.enableAll": "全部启用",
      "entries.settingsHint": "开关即启用/禁用；这里只改预设本身。所有改动仍需顶部“应用”。",
      "entries.name": "名称",
      "entries.description": "描述",
      "entries.prefix": "persona 前缀",
      "entries.suffix": "persona 后缀",
      "entries.search": "搜索条目 / 来源 / 分组",
      "entries.count": "显示 {visible} / 共 {total} 条",
      "entries.empty.none": "还没有目录数据。点“重新扫描”生成全局目录。",
      "entries.empty.channel": "这个通道目前没有条目。",
      "entries.empty.filtered": "当前过滤条件下没有条目。",
      "entries.step": "step {step}",
      "entries.badge.overridden": "已改写",
      "entries.badge.risk": "风险",
      "entries.badge.riskTitle": "宿主环境事实：禁用或改写后，模型将不知道当前工作目录 / 沙箱 / 审批状态",
      "entries.badge.ineffective": "开关未生效",
      "entries.badge.ineffectiveTitle": "该工具由 scope/preset 注册，restrict 无法拦截",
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
      "status.absent": "此会话未带",
      "origin.all": "全部来源",
      "origin.builtin": "DSH 自带",
      "origin.plugin": "插件",
      "origin.mcp": "MCP",
      "origin.skill": "技能",
      "origin.message": "会话注入",
      "origin.pluginText": "插件 · {provider}",
      "origin.mcpText": "MCP · {provider}",
      "origin.skillText": "技能 · {provider}",
      "origin.messageText": "会话注入 · {name}",
      "bindings.heading": "模型 → 预设",
      "bindings.hint": "按模型名匹配，与 provider 无关：精确模型 > 前缀通配（如 gpt-6.2-*）> *。解析顺序：会话手动选择 > 工作区绑定 > 模型绑定 > 默认预设。新会话在发送第一条消息前随模型切换预览，发送后固定预设名；预设内容修改在下一步生效。",
      "bindings.model": "模型名 / 通配符",
      "bindings.profile": "预设",
      "bindings.placeholder": "gpt-6.2-sol 或 *",
      "workspaceBindings.heading": "工作区 → 预设",
      "workspaceBindings.hint": "按会话所在工作区匹配，优先级高于模型绑定：会话手动选择 > 工作区绑定 > 模型绑定 > 默认预设。新会话在发送第一条消息前就按工作区预览；之后自动模式切换模型（哪怕该模型另有绑定）也不会改变，直到在输入框徽标里手动选择预设。",
      "workspaceBindings.workspace": "工作区路径",
      "workspaceBindings.placeholder": "选择上方工作区，或输入绝对路径",
      "workspaceBindings.known": "已知工作区",
      "workspaceBindings.none": "宿主还没有已注册的工作区；可以直接输入绝对路径。",
      "overview.estimate": "条目预估（字符）",
      "overview.estimateNote": "按当前选中预设的已启用条目估算",
      "overview.total": "预设合计",
      "overview.entries": "启用条目",
      "overview.sections": "系统提示段落",
      "overview.contexts": "运行时上下文",
      "overview.tools": "工具 schema",
      "overview.count": "{count} 条",
      "overview.note.estimate": "禁用条目不计入；改写按草稿文本长度计算；persona 前后缀计入段落。这里只估算预设本身，不读取会话实测。",
      "overview.note.persona": "persona 前后缀另计 {chars} 字符。",
      "overview.hostSystem": "宿主 system",
      "overview.hostTools": "宿主 tools",
      "overview.hostMessages": "宿主 messages",
      "overview.lastRequest": "上次请求实测",
      "overview.ptc": "PTC：仅 run_code",
      "overview.native": "原生 schema",
      "overview.injections": "会话中注入",
      "overview.injectionsNote": "消息级条目",
      "overview.skills": "技能目录",
      "overview.skillsNote": "catalog 行",
      "overview.window": "窗口",
      "overview.heaviest": "最重的分组",
      "overview.group": "{chars} 字符 · {count} 条",
      "overview.notes": "说明",
      "overview.note.ptc": "PTC 模式：请求里只有 run_code 一个工具 schema；其余工具的说明在 tools:sdk 段落里。工具行标“SDK 内”表示它不随 API 的 tools 数组发送。",
      "overview.note.native": "原生执行器：工具 schema 随请求发送。",
      "overview.note.global": "当前是全局目录（由“重新扫描”生成），还没有会话级捕获。",
      "overview.note.session": "当前是会话级捕获，来自真实组装瀑布。",
      "overview.empty": "还没有全局目录数据。",
      "sessionView.label": "上下文",
      "sessionView.title": "会话上下文",
      "sessionView.readonly": "只读",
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
      "share.export": "导出预设",
      "share.import": "导入预设",
      "share.exportHint": "复制下面的 JSON 分享给别人。导出的是当前草稿（未应用的修改也会包含）。",
      "share.importHint": "粘贴别人的预设 JSON；导入后作为新预设，不会覆盖现有预设。",
      "share.copy": "复制到剪贴板",
      "share.copied": "已复制",
      "share.copyFailed": "复制失败，请手动全选复制",
      "share.readClipboard": "从剪贴板填充",
      "share.readFailed": "读取剪贴板失败，请手动粘贴",
      "share.importAction": "导入",
      "share.invalid": "不是有效的预设 JSON",
      "share.missingFields": "预设缺少 sections/contexts/tools/skills 字段",
      "notice.copied": "已复制当前预设到剪贴板",
      "notice.imported": "已导入：{label}",
      "chip.aria": "上下文预设：点击切换本会话",
      "chip.label": "预设 {label}",
      "chip.label.plain": "预设",
      "chip.pendingSend": " · 待发送",
      "chip.notConnected": "当前会话未连接；请从左侧「上下文预设」面板查看。",
      "chip.session": "会话 {id} · {status}",
      "chip.status.manual": "手动固定",
      "chip.status.autoPinned": "自动绑定（随模型）",
      "chip.status.autoWorkspace": "自动绑定（随工作区）",
      "chip.status.autoUnpinned": "自动绑定（尚未发送）",
      "chip.autoPinned": "自动（按当前模型重新匹配）",
      "chip.autoWorkspace": "自动（按工作区绑定）",
      "chip.autoUnpinned": "自动（按模型绑定）",
      "chip.workspaceBinding": "工作区绑定：{label}",
      "chip.default": "默认",
      "chip.footer.manual": "已手动固定；切换模型不会改变本会话，预设内容修改在下一步生效。",
      "chip.footer.autoPinned": "自动模式随模型切换重新匹配；工作区绑定优先于模型绑定；预设内容修改在下一步生效。",
      "chip.footer.autoWorkspace": "自动模式跟随工作区绑定；切换模型不会改变它，预设内容修改在下一步生效。",
      "chip.footer.autoUnpinned": "发送第一条消息后锁定；之前切换模型会重新匹配，工作区绑定优先于模型绑定。",
      "chip.switching": "切换中…",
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
      "page.apply.bindings": "model bindings",
      "page.apply.workspaceBindings": "workspace bindings",
      "page.apply.detail": " ({parts})",
      "page.apply.apply": "Apply",
      "page.apply.discard": "Discard",
      "page.tab.entries": "Entries",
      "page.tab.workspaces": "Workspace bindings",
      "page.tab.bindings": "Model bindings",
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
      "entries.unsaved": " · unsaved",
      "entries.importedSuffix": " (imported)",
      "entries.new": "New copy",
      "entries.copy": "{label} copy",
      "entries.setDefault": "Set default",
      "entries.delete": "Delete",
      "entries.settings": "Profile settings",
      "entries.settingsHide": "Hide settings",
      "entries.export": "Export",
      "entries.import": "Import",
      "entries.enableAll": "Enable all",
      "entries.settingsHint": "Toggles include or exclude an entry; these fields change the profile itself. Changes still need “Apply”.",
      "entries.name": "Name",
      "entries.description": "Description",
      "entries.prefix": "Persona prefix",
      "entries.suffix": "Persona suffix",
      "entries.search": "Search entries / origin / group",
      "entries.count": "Showing {visible} of {total}",
      "entries.empty.none": "No catalog yet. Press “Rescan” to build a global catalog.",
      "entries.empty.channel": "No entries in this channel.",
      "entries.empty.filtered": "No entries match the current filters.",
      "entries.step": "step {step}",
      "entries.badge.overridden": "Rewritten",
      "entries.badge.risk": "Risk",
      "entries.badge.riskTitle": "Host environment fact: after disabling or rewriting it the model no longer knows the working directory / sandbox / approval state",
      "entries.badge.ineffective": "Toggle inactive",
      "entries.badge.ineffectiveTitle": "Registered at the scope/preset layer; restrict cannot block it",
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
      "status.absent": "Not included",
      "origin.all": "All sources",
      "origin.builtin": "DSH built-in",
      "origin.plugin": "Plugin",
      "origin.mcp": "MCP",
      "origin.skill": "Skill",
      "origin.message": "Session injection",
      "origin.pluginText": "Plugin · {provider}",
      "origin.mcpText": "MCP · {provider}",
      "origin.skillText": "Skill · {provider}",
      "origin.messageText": "Session injection · {name}",
      "bindings.heading": "Model → profile",
      "bindings.hint": "Matches by model name, independent of provider: exact > prefix wildcard (gpt-6.2-*) > *. Resolution: manual session pick > workspace binding > model binding > default profile. A new session previews on model switch until the first message, then pins the profile name; profile edits apply on the next step.",
      "bindings.model": "Model / wildcard",
      "bindings.profile": "Profile",
      "bindings.placeholder": "gpt-6.2-sol or *",
      "workspaceBindings.heading": "Workspace → profile",
      "workspaceBindings.hint": "Matches the session's workspace and wins over model bindings: manual session pick > workspace binding > model binding > default profile. A new session previews the workspace binding before its first message; later model switches in auto mode (even to a model with its own binding) keep it until you pick a profile from the composer chip.",
      "workspaceBindings.workspace": "Workspace path",
      "workspaceBindings.placeholder": "Pick a workspace above, or type an absolute path",
      "workspaceBindings.known": "Known workspaces",
      "workspaceBindings.none": "The host has no registered workspaces yet; type an absolute path directly.",
      "overview.estimate": "Entry estimate (chars)",
      "overview.estimateNote": "Estimated from the selected preset's enabled entries",
      "overview.total": "Preset total",
      "overview.entries": "Enabled entries",
      "overview.sections": "Prompt sections",
      "overview.contexts": "Runtime contexts",
      "overview.tools": "Tool schemas",
      "overview.count": "{count} entries",
      "overview.note.estimate": "Disabled entries are excluded; rewrites use the draft text length; the persona prefix/suffix counts toward sections. This estimates the preset only, not a session measurement.",
      "overview.note.persona": "The persona prefix/suffix adds {chars} chars.",
      "overview.hostSystem": "Host system",
      "overview.hostTools": "Host tools",
      "overview.hostMessages": "Host messages",
      "overview.lastRequest": "measured from the last request",
      "overview.ptc": "PTC: run_code only",
      "overview.native": "native schemas",
      "overview.injections": "Session injections",
      "overview.injectionsNote": "message-level entries",
      "overview.skills": "Skill catalog",
      "overview.skillsNote": "catalog rows",
      "overview.window": "Window",
      "overview.heaviest": "Heaviest groups",
      "overview.group": "{chars} chars · {count} rows",
      "overview.notes": "Notes",
      "overview.note.ptc": "PTC mode: the request carries only the run_code schema; the other tools live in the tools:sdk section. A tool marked “Inside SDK” is not sent in the API tools array.",
      "overview.note.native": "Native executor: tool schemas are sent with the request.",
      "overview.note.global": "Showing the global catalog from “Rescan”; no session capture yet.",
      "overview.note.session": "Showing a session capture from the real assembly waterfall.",
      "overview.empty": "No global catalog yet.",
      "sessionView.label": "Context",
      "sessionView.title": "Session context",
      "sessionView.readonly": "Read-only",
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
      "share.export": "Export profile",
      "share.import": "Import profile",
      "share.exportHint": "Copy the JSON below to share it. The current draft is exported, including unapplied edits.",
      "share.importHint": "Paste a profile JSON; it is imported as a new profile and never overwrites an existing one.",
      "share.copy": "Copy to clipboard",
      "share.copied": "Copied",
      "share.copyFailed": "Copy failed; select and copy manually",
      "share.readClipboard": "Fill from clipboard",
      "share.readFailed": "Could not read the clipboard; paste manually",
      "share.importAction": "Import",
      "share.invalid": "Not a valid profile JSON",
      "share.missingFields": "Profile is missing sections/contexts/tools/skills",
      "notice.copied": "Current profile copied to the clipboard",
      "notice.imported": "Imported: {label}",
      "chip.aria": "Context presets: switch this session",
      "chip.label": "Preset {label}",
      "chip.label.plain": "Preset",
      "chip.pendingSend": " · not sent yet",
      "chip.notConnected": "No connected session; open the “Context presets” panel in the sidebar.",
      "chip.session": "Session {id} · {status}",
      "chip.status.manual": "manual",
      "chip.status.autoPinned": "auto (follows model)",
      "chip.status.autoWorkspace": "auto (follows workspace)",
      "chip.status.autoUnpinned": "auto (not sent yet)",
      "chip.autoPinned": "Auto (re-match current model)",
      "chip.autoWorkspace": "Auto (by workspace binding)",
      "chip.autoUnpinned": "Auto (by model binding)",
      "chip.workspaceBinding": "Workspace binding: {label}",
      "chip.default": "default",
      "chip.footer.manual": "Manually pinned; switching models leaves this session unchanged, and profile edits apply on the next step.",
      "chip.footer.autoPinned": "Auto mode re-matches on a model switch; a workspace binding wins over the model binding. Profile edits apply on the next step.",
      "chip.footer.autoWorkspace": "Auto mode follows the workspace binding; switching models does not change it. Profile edits apply on the next step.",
      "chip.footer.autoUnpinned": "Locks after the first message; before that, a model switch re-matches (a workspace binding wins over the model binding).",
      "chip.switching": "Switching…",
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
    let sessionIdSource = null;
    let readSessionId = null;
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

    function parseShare(input) {
      const raw = JSON.parse(input);
      const profile = raw && raw.profile ? raw.profile : raw;
      if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new Error(t("share.invalid"));
      if (!profile.sections || !profile.contexts || !profile.tools || !profile.skills) throw new Error(t("share.missingFields"));
      return profile;
    }

    function slugId(value) {
      const base = String(value || "imported").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
      return base.length > 0 ? base : "imported";
    }

    function uniqueId(base, profiles) {
      let id = base;
      let n = 2;
      while (profiles.some((profile) => profile.id === id)) { id = base + "-" + n; n += 1; }
      return id;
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
    // The global entry catalog has no session-injection channel; that channel
    // belongs to the read-only per-session Context view.
    const MAIN_CHANNELS = CHANNELS.filter((item) => item.key !== "messages");
    const MAIN_DATA_CHANNELS = DATA_CHANNELS.filter((name) => name !== "messages");
    const PROFILE_CHANNELS = ["sections", "contexts", "skills", "tools"];
    const channelLabel = (key) => t("channel." + key);
    const charsOf = (value) => t("entries.size", { chars: fmt(value) });

    const ORIGINS = [
      { key: "all" },
      { key: "builtin" },
      { key: "plugin" },
      { key: "mcp" },
      { key: "skill" },
      { key: "message" },
    ];
    const MAIN_ORIGINS = ORIGINS.filter((item) => item.key !== "message");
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
    ].join("\n");

    const fmt = (value) => { const n = Number(value) || 0; return n.toLocaleString("en-US"); };
    const k = (value) => { const n = Number(value) || 0; return n < 1000 ? String(n) : (Math.round(n / 100) / 10) + "k"; };
    const shortId = (id) => (typeof id === "string" && id.length > 12 ? id.slice(-8) : String(id || ""));
    const timeText = (at) => { try { return new Date(Number(at)).toLocaleString(); } catch (error) { return t("common.unknown"); } };

    function enabledFor(profile, channel, name) {
      const current = profile && profile[channel];
      if (!current || current.mode !== "except") return true;
      return (current.names || []).indexOf(name) < 0;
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
    function originText(row) {
      const provider = row.provider || "";
      if (row.origin === "plugin") return t("origin.pluginText", { provider });
      if (row.origin === "mcp") return t("origin.mcpText", { provider });
      if (row.origin === "skill") return t("origin.skillText", { provider });
      if (row.origin === "message") return t("origin.messageText", { name: row.name || "" });
      return t("origin.builtin");
    }

    function groupRows(items) {
      const list = [];
      const map = new Map();
      const originRank = { builtin: 0, plugin: 1, mcp: 2, skill: 3, message: 4 };
      for (const item of items) {
        const key = (item.row.origin || "builtin") + "::" + (item.row.group || "other");
        if (!map.has(key)) { const group = { key, origin: item.row.origin, label: originText(item.row) + " · " + (item.row.group || "other"), rows: [], chars: 0 }; map.set(key, group); list.push(group); }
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

    function Toggle({ on, onChange, disabled }) {
      return h("button", {
        type: "button", role: "switch", "aria-checked": on, disabled: disabled, onClick: onChange,
        title: on ? t("toggle.on") : t("toggle.off"),
        style: {
          width: 30, height: 17, padding: 0, borderRadius: 999, position: "relative", flex: "0 0 auto", cursor: disabled ? "default" : "pointer",
          border: "0.5px solid var(--dsw-alias-border-l2)",
          background: on ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-bg-module-platform)",
        },
      }, h("span", { style: { position: "absolute", top: 1, left: on ? 14 : 1, width: 13, height: 13, borderRadius: 999, background: on ? "var(--dsw-alias-label-primary-foreground)" : "var(--dsw-alias-label-secondary)", transition: "left 120ms ease" } }));
    }

    function Drawer({ target, onClose, onStage }) {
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
          // Read-only callers (the session view) want the effective text, not
          // the editable source baseline.
          const current = typeof onStage !== "function"
            ? payload.text
            : (channel === "sections" || channel === "contexts" ? (replace[target.name] !== undefined ? replace[target.name] : base) : payload.text);
          setValue(String(current == null ? "" : current));
          setSource(String(payload.source == null ? "" : payload.source));
          setLoading(false);
        }).catch((reason) => { setError(String(reason && reason.message ? reason.message : reason)); setLoading(false); });
      }, [target]);

      const editable = typeof onStage === "function" && (target.channel === "sections" || target.channel === "contexts");
      const stage = (next) => { onStage(next); onClose(); };

      return h("div", { className: "cp-drawer", onClick: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("div", { className: "cp-drawer-card", role: "dialog", "aria-modal": true, "aria-label": target.name, tabIndex: -1, ref: cardRef },
          h("div", { className: "cp-drawer-title" },
            h("strong", null, target.name),
            h("span", { className: "cp-badge" }, channelLabel(target.channel)),
            h("span", { className: "cp-badge" }, originText(target.row || {})),
            h("span", { className: "cp-grow" }),
            h("button", { className: "cp-btn", onClick: onClose }, t("common.close"))
          ),
          target.row && target.row.risk === true
            ? h("div", { className: "cp-notice" }, t("drawer.risk"))
            : null,
          error ? h("div", { className: "cp-error" }, error) : null,
          loading ? h("div", { className: "cp-muted" }, t("drawer.loading")) : null,
          !loading && !editable ? h("pre", { className: "cp-pre" }, value) : null,
          !loading && editable ? h("div", { className: "cp-muted" }, t("drawer.hint")) : null,
          !loading && editable ? h("textarea", { className: "cp-textarea", value, spellCheck: false, onChange: (event) => setValue(event.target.value) }) : null,
          !loading && editable ? h("div", { className: "cp-toolbar" },
            h("button", { className: "cp-btn primary", onClick: () => stage(value) }, t("drawer.stage")),
            h("button", { className: "cp-btn", onClick: () => stage(null) }, t("drawer.reset")),
            h("span", { className: "cp-muted" }, t("drawer.size", { chars: fmt(value.length), source: fmt(source.length) }))
          ) : null
        )
      );
    }

    function ShareDialog({ mode, initialText, error, onClose, onImport }) {
      const [text, setText] = useState(initialText || "");
      const [busy, setBusy] = useState(false);
      const [localError, setLocalError] = useState(error || null);
      const [copied, setCopied] = useState(false);
      const cardRef = useRef(null);
      useDialogFocus(cardRef, onClose);

      const doImport = () => {
        setBusy(true);
        setLocalError(null);
        Promise.resolve()
          .then(() => onImport(text))
          .catch((reason) => setLocalError(String(reason && reason.message ? reason.message : reason)))
          .finally(() => setBusy(false));
      };

      return h("div", { className: "cp-drawer", onClick: (event) => { if (event.target === event.currentTarget) onClose(); } },
        h("div", { className: "cp-drawer-card", role: "dialog", "aria-modal": true, "aria-label": mode === "export" ? t("share.export") : t("share.import"), tabIndex: -1, ref: cardRef },
          h("div", { className: "cp-drawer-title" },
            h("strong", null, mode === "export" ? t("share.export") : t("share.import")),
            h("span", { className: "cp-badge" }, "JSON"),
            h("span", { className: "cp-grow" }),
            h("button", { className: "cp-btn", onClick: onClose }, t("common.close"))
          ),
          h("div", { className: "cp-muted" }, mode === "export" ? t("share.exportHint") : t("share.importHint")),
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
      const [drafts, setDrafts] = useState({});
      const [bindings, setBindings] = useState([]);
      const [bindingsDirty, setBindingsDirty] = useState(false);
      const [workspaceBindings, setWorkspaceBindings] = useState([]);
      const [workspaceBindingsDirty, setWorkspaceBindingsDirty] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [share, setShare] = useState(null);
      const [notice, setNotice] = useState(null);
      // A poll that started before the user edited a binding must not replace it
      // when it lands: the ref is written synchronously, unlike a state closure.
      const bindingsDirtyRef = useRef(false);
      const workspaceBindingsDirtyRef = useRef(false);
      const revRef = useRef(null);
      const markBindingsDirty = (dirty) => { bindingsDirtyRef.current = dirty; setBindingsDirty(dirty); };
      const markWorkspaceBindingsDirty = (dirty) => { workspaceBindingsDirtyRef.current = dirty; setWorkspaceBindingsDirty(dirty); };

      const applyState = useCallback((next) => {
        if (!next) return;
        // A revision the client already holds comes back as a tiny unchanged
        // envelope; do not reset drafts or bindings for it.
        if (next.unchanged === true) { revRef.current = next.rev; return; }
        revRef.current = next.rev;
        setState(next);
        if (bindingsDirtyRef.current !== true) setBindings(next.bindings || []);
        if (workspaceBindingsDirtyRef.current !== true) setWorkspaceBindings(next.workspaceBindings || []);
        setSelectedId((current) => {
          if (current && (next.profiles || []).some((profile) => profile.id === current)) return current;
          const fallback = (next.profiles || []).find((profile) => profile.id === next.defaultProfile) || (next.profiles || [])[0];
          return fallback ? fallback.id : null;
        });
      }, []);

      const load = useCallback(() => rpc("state", revRef.current ? { knownRev: revRef.current } : {})
        .then(applyState).catch((reason) => setError(String(reason && reason.message ? reason.message : reason))), [applyState]);

      useEffect(() => { void load(); }, [load]);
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

      if (state === null) {
        return h("div", { className: "cp-page" }, h(Styles), h("div", { className: "cp-title-row" }, h("div", { className: "cp-title" }, t("page.title"))),
          error ? h("div", { className: "cp-error" }, error) : h("div", { className: "cp-empty" }, t("page.loading")));
      }

      const profiles = state.profiles || [];
      const selected = profiles.find((profile) => profile.id === selectedId) || profiles[0];
      const draft = drafts[selected.id] || selected;
      const dirtyCount = Object.keys(drafts).length + (bindingsDirty ? 1 : 0) + (workspaceBindingsDirty ? 1 : 0);
      // The main page is the global catalog; a session capture is never shown here.
      const capture = state.capture && state.capture.scope === "global" ? state.capture : null;

      const editDraft = (mutator) => {
        setDrafts((previous) => {
          const base = previous[selected.id] || JSON.parse(JSON.stringify(selected));
          const copy = JSON.parse(JSON.stringify(base));
          mutator(copy);
          return { ...previous, [selected.id]: copy };
        });
      };
      const discardAll = () => {
        setDrafts({});
        setBindings(state.bindings || []);
        markBindingsDirty(false);
        setWorkspaceBindings(state.workspaceBindings || []);
        markWorkspaceBindingsDirty(false);
      };
      const applyAll = async () => {
        setBusy(true); setError(null);
        try {
          // One RPC, one lock/read/persist cycle, one snapshot response.
          const payload = { profiles: Object.values(drafts) };
          if (bindingsDirty) payload.bindings = bindings;
          if (workspaceBindingsDirty) payload.workspaceBindings = workspaceBindings;
          const next = await rpc("apply", payload);
          setDrafts({}); markBindingsDirty(false); markWorkspaceBindingsDirty(false);
          applyState(next);
        } catch (reason) { setError(String(reason && reason.message ? reason.message : reason)); } finally { setBusy(false); }
      };

      const notify = (message) => {
        setNotice(message);
        setTimeout(() => setNotice(null), 4000);
      };

      const exportProfile = () => {
        const text = sharePayload(draft);
        copyText(text).then((ok) => {
          if (ok) notify(t("notice.copied"));
          else setShare({ mode: "export", text });
        }).catch(() => setShare({ mode: "export", text }));
      };

      const importProfile = async (input) => {
        const incoming = parseShare(input);
        const copy = JSON.parse(JSON.stringify(incoming));
        copy.id = uniqueId(slugId(incoming.id || incoming.label || "imported"), profiles);
        const label = typeof copy.label === "string" && copy.label.trim().length > 0 ? copy.label.trim() : copy.id;
        copy.label = label + t("entries.importedSuffix");
        const next = await rpc("save-profile", { profile: copy });
        applyState(next);
        setSelectedId(copy.id);
        setShare(null);
        notify(t("notice.imported", { label: copy.label }));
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
        const on = row.channel === "messages" ? true : enabledFor(draft, row.channel, row.name);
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
        visible.push({ row, on, replaced });
      }
      const groups = groupRows(visible);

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
        let on = enabledFor(draft, row.channel, row.name);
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

      const statusCounts = { on: 0, off: 0, modified: 0 };
      for (const row of rows) {
        const on = row.channel === "messages" ? true : enabledFor(draft, row.channel, row.name);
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
      if (workspaceBindingsDirty) dirtyParts.push(t("page.apply.workspaceBindings"));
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
          ["entries", "workspaces", "bindings", "overview"].map((key) => h("button", { key, className: "cp-tab" + (tab === key ? " active" : ""), onClick: () => setTab(key) },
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
          h("button", { className: "cp-btn", onClick: () => editDraft((copy) => { for (const key of PROFILE_CHANNELS) { copy[key].mode = "all"; copy[key].names = []; } }) }, t("entries.enableAll"))),
        h("div", { className: "cp-muted" }, t("entries.settingsHint")),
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
          h("select", { className: "cp-select", value: selected.id, onChange: (event) => setSelectedId(event.target.value) },
            ...profiles.map((profile) => h("option", { key: profile.id, value: profile.id }, (profile.label || profile.id) + (drafts[profile.id] !== undefined ? t("entries.unsaved") : "")))
          ),
          h("button", { className: "cp-btn", disabled: busy, onClick: () => {
            let n = 1;
            while (profiles.some((profile) => profile.id === "profile-" + n)) n += 1;
            const copy = JSON.parse(JSON.stringify(draft));
            copy.id = "profile-" + n;
            copy.label = t("entries.copy", { label: draft.label || draft.id });
            rpc("save-profile", { profile: copy }).then((next) => { applyState(next); setSelectedId(copy.id); }).catch((reason) => setError(String(reason && reason.message ? reason.message : reason)));
          } }, t("entries.new")),
          h("button", { className: "cp-btn", disabled: busy || selected.id === state.defaultProfile, onClick: () => rpc("set-default", { id: selected.id }).then(applyState).catch((reason) => setError(String(reason && reason.message ? reason.message : reason))) }, t("entries.setDefault")),
          h("button", { className: "cp-btn danger", disabled: busy || profiles.length <= 1, onClick: () => rpc("delete-profile", { id: selected.id }).then((next) => { applyState(next); setDrafts((previous) => { const copy = { ...previous }; delete copy[selected.id]; return copy; }); }).catch((reason) => setError(String(reason && reason.message ? reason.message : reason))) }, t("entries.delete")),
          h("button", { className: "cp-btn", onClick: () => setSettingsOpen((value) => !value) }, settingsOpen ? t("entries.settingsHide") : t("entries.settings")),
          h("button", { className: "cp-btn", onClick: exportProfile }, t("entries.export")),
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
          h("span", { className: "cp-muted" }, t("entries.count", { visible: visible.length, total: rows.length }))
        ),
        !capture
          ? h("div", { className: "cp-empty" }, t("entries.empty.none"))
          : rows.length === 0
            ? h("div", { className: "cp-empty" }, t("entries.empty.channel"))
            : visible.length === 0
              ? h("div", { className: "cp-empty" }, t("entries.empty.filtered"))
              : h("div", null,
                ...groups.map((group) => h("div", { key: group.key, className: "cp-group" },
                  h("div", { className: "cp-group-head", onClick: () => setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true })) },
                    h("span", { className: "cp-caret" }, collapsed[group.key] ? "▸" : "▾"),
                    h("span", null, group.label),
                    h("span", { className: "cp-badge" }, String(group.rows.length)),
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-muted" }, charsOf(group.chars))
                  ),
                  collapsed[group.key] ? null : group.rows.map((item) => h("div", { key: item.row.channel + ":" + item.row.name + (item.row.step == null ? "" : ":" + item.row.step), className: "cp-row" },
                    item.row.channel === "messages" ? h("span", { style: { width: 30, flex: "0 0 auto" } }) : h(Toggle, { on: item.on, onChange: () => editDraft((copy) => setEnabled(copy, item.row.channel, item.row.name, !item.on)) }),
                    h("span", { className: "cp-name" }, item.row.name),
                    channel === "all" ? h("span", { className: "cp-badge" }, channelLabel(item.row.channel)) : null,
                    h("span", { className: "cp-badge" }, originText(item.row)),
                    item.replaced ? h("span", { className: "cp-badge accent" }, t("entries.badge.overridden")) : null,
                    item.row.channel === "contexts" && item.row.risk === true && (!item.on || item.replaced)
                      ? h("span", { className: "cp-badge warn", title: t("entries.badge.riskTitle") }, t("entries.badge.risk"))
                      : null,
                    item.row.sent === false ? h("span", { className: "cp-badge" }, t("entries.badge.ptc")) : null,
                    item.row.step ? h("span", { className: "cp-badge" }, t("entries.step", { step: item.row.step })) : null,
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-size" }, charsOf(item.row.chars)),
                    h("button", { className: "cp-link", onClick: () => setDrawer({ channel: item.row.channel, name: item.row.name, row: item.row, draft, session: capture ? capture.sessionId : null }) },
                      item.row.channel === "sections" || item.row.channel === "contexts" ? t("entries.action.edit") : t("entries.action.view"))
                  ))
                ))
              )
      );

      const knownWorkspaces = state.workspaces || [];
      const workspaceBindingsPanel = h("div", { className: "cp-card" },
        h("div", { className: "cp-card-head" }, t("workspaceBindings.heading"), h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn", onClick: () => {
            const used = new Set((workspaceBindings || []).map((entry) => entry.path));
            const candidate = knownWorkspaces.find((workspace) => !used.has(workspace.path));
            setWorkspaceBindings([...(workspaceBindings || []), { id: "w" + Date.now().toString(36), path: candidate ? candidate.path : "", profile: state.defaultProfile }]);
            markWorkspaceBindingsDirty(true);
          } }, t("common.add"))),
        h("div", { className: "cp-muted" }, t("workspaceBindings.hint")),
        knownWorkspaces.length === 0
          ? h("div", { className: "cp-muted", style: { marginTop: 6 } }, t("workspaceBindings.none"))
          : h("datalist", { id: "cp-workspace-paths" },
            ...knownWorkspaces.map((workspace) => h("option", { key: workspace.path, value: workspace.path }, workspace.title || workspace.path))),
        h("table", { className: "cp-table" },
          h("thead", null, h("tr", null, h("th", null, t("workspaceBindings.workspace")), h("th", null, t("bindings.profile")), h("th", null, ""))),
          h("tbody", null,
            ...(workspaceBindings || []).map((binding, index) => {
              const known = knownWorkspaces.find((workspace) => workspace.path === binding.path);
              return h("tr", { key: binding.id || String(index) },
                h("td", null, h("input", {
                  className: "cp-input",
                  list: knownWorkspaces.length > 0 ? "cp-workspace-paths" : undefined,
                  title: known ? (known.title || known.path) : binding.path,
                  placeholder: t("workspaceBindings.placeholder"),
                  value: binding.path,
                  onChange: (event) => { const next = (workspaceBindings || []).slice(); next[index] = { ...binding, path: event.target.value }; setWorkspaceBindings(next); markWorkspaceBindingsDirty(true); },
                })),
                h("td", null, h("select", { className: "cp-select", value: binding.profile, onChange: (event) => { const next = (workspaceBindings || []).slice(); next[index] = { ...binding, profile: event.target.value }; setWorkspaceBindings(next); markWorkspaceBindingsDirty(true); } },
                  ...profiles.map((profile) => h("option", { key: profile.id, value: profile.id }, profile.label || profile.id)))),
                h("td", null, h("button", { className: "cp-btn", onClick: () => { setWorkspaceBindings((workspaceBindings || []).filter((entry, at) => at !== index)); markWorkspaceBindingsDirty(true); } }, t("common.remove")))
              );
            })
          )
        )
      );

      const bindingsPanel = h("div", { className: "cp-card" },
        h("div", { className: "cp-card-head" }, t("bindings.heading"), h("span", { className: "cp-grow" }),
          h("button", { className: "cp-btn", onClick: () => { setBindings([...(bindings || []), { id: "b" + Date.now().toString(36), model: "*", profile: state.defaultProfile }]); markBindingsDirty(true); } }, t("common.add"))),
        h("div", { className: "cp-muted" }, t("bindings.hint")),
        h("table", { className: "cp-table" },
          h("thead", null, h("tr", null, h("th", null, t("bindings.model")), h("th", null, t("bindings.profile")), h("th", null, ""))),
          h("tbody", null,
            ...(bindings || []).map((binding, index) => h("tr", { key: binding.id || String(index) },
              h("td", null, h("input", { className: "cp-input", placeholder: t("bindings.placeholder"), value: binding.model, onChange: (event) => { const next = (bindings || []).slice(); next[index] = { ...binding, model: event.target.value }; setBindings(next); markBindingsDirty(true); } })),
              h("td", null, h("select", { className: "cp-select", value: binding.profile, onChange: (event) => { const next = (bindings || []).slice(); next[index] = { ...binding, profile: event.target.value }; setBindings(next); markBindingsDirty(true); } },
                ...profiles.map((profile) => h("option", { key: profile.id, value: profile.id }, profile.label || profile.id)))),
              h("td", null, h("button", { className: "cp-btn", onClick: () => { setBindings((bindings || []).filter((entry, at) => at !== index)); markBindingsDirty(true); } }, t("common.remove")))
            ))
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
          ...estimateGroups.slice(0, 10).map((group) => {
            const max = Math.max(1, ...estimateGroups.map((entry) => entry.chars));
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
        : tab === "workspaces" ? workspaceBindingsPanel
          : tab === "bindings" ? bindingsPanel
            : overviewPanel;

      return h("div", { className: "cp-page" },
        h(Styles),
        header,
        error ? h("div", { className: "cp-error" }, error) : null,
        notice ? h("div", { className: "cp-notice" }, notice) : null,
        body,
        drawer ? h(Drawer, {
          target: drawer,
          onClose: () => setDrawer(null),
          onStage: (value) => editDraft((copy) => {
            const ch = copy[drawer.channel];
            if (value === null || value === undefined) delete ch.replace[drawer.name];
            else ch.replace[drawer.name] = value;
          }),
        }) : null,
        share ? h(ShareDialog, { mode: share.mode, initialText: share.text, error: share.error, onClose: () => setShare(null), onImport: importProfile }) : null
      );
    }

    function sessionStatusOf(row, inSession) {
      if (!inSession) return "absent";
      if (row.present === false) return "absent";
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
      const keyOf = (row) => row.channel + ":" + row.name + (row.step == null ? "" : ":" + row.step);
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
      const [snapshot, setSnapshot] = useState({ loading: true, error: null, session: null, global: null });
      const [nonce, setNonce] = useState(0);
      const [channel, setChannel] = useState("all");
      const [status, setStatus] = useState("all");
      const [origin, setOrigin] = useState("all");
      const [query, setQuery] = useState("");
      const [collapsed, setCollapsed] = useState({});
      const [drawer, setDrawer] = useState(null);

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
            setSnapshot({
              loading: false,
              error: null,
              session: sessionState && sessionState.capture ? sessionState.capture : null,
              global: globalState && globalState.capture && globalState.capture.scope === "global" ? globalState.capture : null,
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
        visible.push({ row: item.row, on: item.status === "on", status: item.status, replaced: item.row.overridden === true });
      }
      const groups = groupRows(visible);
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
        session: item.status === "absent" ? null : (sessionCapture ? sessionCapture.sessionId : null),
      });

      return h("div", { className: "cp-page cp-session-page" },
        h(Styles),
        h("div", { className: "cp-title-row" },
          h("div", { className: "cp-title" }, tr("sessionView.title")),
          h("span", { className: "cp-badge" }, tr("sessionView.readonly")),
          h("span", { className: "cp-grow" }),
          snapshot.loading ? h("span", { className: "cp-muted" }, tr("page.loading")) : null,
          h("button", { className: "cp-btn", onClick: () => setNonce((value) => value + 1) }, tr("page.refresh"))
        ),
        h("div", { className: "cp-sub" }, subtitle),
        details ? h("div", { className: "cp-sub" }, details) : null,
        snapshot.error ? h("div", { className: "cp-error" }, snapshot.error) : null,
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
              h("span", { className: "cp-muted" }, tr("entries.count", { visible: visible.length, total: merged.length }))
            ),
            visible.length === 0
              ? h("div", { className: "cp-empty" }, tr("entries.empty.filtered"))
              : h("div", null,
                ...groups.map((group) => h("div", { key: group.key, className: "cp-group" },
                  h("div", { className: "cp-group-head", onClick: () => setCollapsed((current) => ({ ...current, [group.key]: current[group.key] !== true })) },
                    h("span", { className: "cp-caret" }, collapsed[group.key] ? "▸" : "▾"),
                    h("span", null, group.label),
                    h("span", { className: "cp-badge" }, String(group.rows.length)),
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-muted" }, charsOf(group.chars))
                  ),
                  collapsed[group.key] ? null : group.rows.map((item) => h("div", { key: item.row.channel + ":" + item.row.name + (item.row.step == null ? "" : ":" + item.row.step), className: "cp-row cp-row-" + item.status },
                    h("span", { className: "cp-status " + item.status }, statusLabel(item.status)),
                    h("span", { className: "cp-name" }, item.row.name),
                    channel === "all" ? h("span", { className: "cp-badge" }, tr("channel." + item.row.channel)) : null,
                    h("span", { className: "cp-badge" }, originText(item.row)),
                    item.row.overridden ? h("span", { className: "cp-badge accent" }, tr("entries.badge.overridden")) : null,
                    item.row.channel === "contexts" && item.row.risk === true && item.status !== "on"
                      ? h("span", { className: "cp-badge warn", title: tr("entries.badge.riskTitle") }, tr("entries.badge.risk"))
                      : null,
                    item.row.sent === false ? h("span", { className: "cp-badge" }, tr("entries.badge.ptc")) : null,
                    item.row.step ? h("span", { className: "cp-badge" }, tr("entries.step", { step: item.row.step })) : null,
                    h("span", { className: "cp-grow" }),
                    h("span", { className: "cp-size" }, charsOf(item.row.chars)),
                    h("button", { className: "cp-link", onClick: () => openRow(item) }, tr("entries.action.view"))
                  ))
                ))
              )
          ),
        drawer ? h(Drawer, { target: drawer, onClose: () => setDrawer(null) }) : null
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
      const propSessionId = pickSessionId(props);
      const [fallbackId, setFallbackId] = useState(() => (readSessionId ? readSessionId() : null));
      useEffect(() => {
        if (!sessionIdSource) return undefined;
        const update = () => setFallbackId(readSessionId ? readSessionId() : null);
        update();
        if (typeof sessionIdSource.subscribe === "function") return sessionIdSource.subscribe(update);
        return undefined;
      }, []);
      const sessionId = propSessionId || fallbackId;
      const [snapshot, setSnapshot] = useState(null);
      const [open, setOpen] = useState(false);
      const [busy, setBusy] = useState(false);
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
          ? { left, top: rect.bottom + 6 }
          : { left, bottom: Math.max(8, window.innerHeight - rect.top + 6) });
      };

      useEffect(() => {
        if (!open) return undefined;
        place();
        const first = popRef.current === null ? null : popRef.current.querySelector('[role="menuitemradio"]');
        if (first !== null && typeof first.focus === "function") first.focus();
        const onPointerDown = (event) => {
          if (chipRef.current !== null && chipRef.current.contains(event.target)) return;
          if (popRef.current !== null && popRef.current.contains(event.target)) return;
          setOpen(false);
        };
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          setOpen(false);
          if (chipRef.current !== null) chipRef.current.focus();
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

      const syncRef = useRef({ session: null, key: "" });
      const refresh = useCallback(() => {
        if (!sessionId) return;
        const selection = readModelSelection(sessionId);
        const key = selection ? (selection.provider || "") + "|" + selection.model : "";
        // Reads stay pure; a selection is applied through the explicit sync
        // endpoint only when it actually changed. A steady poll must not keep
        // calling the write path (0.1.x called it every 5 s).
        const last = syncRef.current;
        const changed = key.length > 0 && (last.session !== sessionId || last.key !== key);
        const payload = { session: sessionId, view: "chip" };
        if (selection) payload.selection = selection;
        if (changed) syncRef.current = { session: sessionId, key };
        (changed ? rpc("sync-selection", payload) : rpc("state", payload)).then(setSnapshot).catch(() => undefined);
      }, [sessionId]);

      useEffect(() => { void refresh(); }, [refresh]);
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
      const label = profile ? profile.label || profile.id : t("chip.auto");
      const statusText = !snapshot
        ? ""
        : snapshot.sessionPinned
          ? (snapshot.sessionMode === "manual" ? t("chip.status.manual") : followsWorkspace ? t("chip.status.autoWorkspace") : t("chip.status.autoPinned"))
          : t("chip.status.autoUnpinned");
      const autoText = snapshot && followsWorkspace ? t("chip.autoWorkspace") : snapshot && snapshot.sessionPinned ? t("chip.autoPinned") : t("chip.autoUnpinned");
      const footerText = snapshot && snapshot.sessionPinned
        ? (snapshot.sessionMode === "manual" ? t("chip.footer.manual") : followsWorkspace ? t("chip.footer.autoWorkspace") : t("chip.footer.autoPinned"))
        : t("chip.footer.autoUnpinned");

      const choose = (id) => {
        if (!sessionId) return;
        setBusy(true);
        const payload = { session: sessionId, profile: id, view: "chip" };
        const selection = readModelSelection(sessionId);
        if (selection) payload.selection = selection;
        rpc("set-session", payload).then((next) => {
          setSnapshot(next);
          setOpen(false);
          if (chipRef.current !== null) chipRef.current.focus();
        }).catch(() => undefined).finally(() => setBusy(false));
      };

      return h(react.Fragment, null, h(Styles), h("span", { style: { position: "relative", display: "inline-flex" } },
        h("button", {
          ref: chipRef,
          type: "button",
          className: "cp-chip",
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? menuId : undefined,
          "aria-label": t("chip.aria"),
          title: t("chip.aria"),
          onClick: () => { if (!open) place(); setOpen((value) => !value); },
        },
          h("span", null, sessionId ? t("chip.label", { label }) : t("chip.label.plain")),
          sessionId && !pinned ? h("span", { style: { opacity: .6 } }, t("chip.pendingSend")) : null
        ),
        open ? createPortal(h("div", {
          ref: popRef,
          id: menuId,
          className: "cp-pop",
          role: "menu",
          "aria-label": t("chip.aria"),
          style: anchor === null ? { visibility: "hidden" } : anchor.top === undefined ? { left: anchor.left, bottom: anchor.bottom } : { left: anchor.left, top: anchor.top },
        },
          !sessionId
            ? h("div", { style: { padding: "4px 8px", fontSize: 12, opacity: .8 } }, t("chip.notConnected"))
            : h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.session", { id: shortId(sessionId), status: statusText })),
          sessionId && snapshot && snapshot.sessionMode === "auto" && workspaceProfile && (!snapshot.sessionPinned || followsWorkspace)
            ? h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.workspaceBinding", { label: workspaceProfile.label || workspaceProfile.id }))
            : null,
          sessionId ? h("button", {
            type: "button",
            role: "menuitemradio",
            "aria-checked": snapshot ? snapshot.sessionMode === "auto" : false,
            className: "cp-pop-item",
            onClick: () => choose("auto"),
          },
            h("span", { style: { width: 14 } }, snapshot && snapshot.sessionMode === "auto" ? "●" : ""),
            h("span", { style: { flex: 1 } }, autoText)
          ) : null,
          ...(snapshot ? snapshot.profiles.map((entry) => h("button", {
            key: entry.id,
            type: "button",
            role: "menuitemradio",
            "aria-checked": snapshot.sessionMode === "manual" && snapshot.sessionProfile === entry.id,
            className: "cp-pop-item",
            onClick: () => choose(entry.id),
          },
            h("span", { style: { width: 14 } }, snapshot.sessionMode === "manual" && snapshot.sessionProfile === entry.id ? "●" : ""),
            h("span", { style: { flex: 1 } }, entry.label || entry.id),
            entry.id === snapshot.defaultProfile ? h("span", { style: { fontSize: 11, opacity: .6 } }, t("chip.default")) : null
          )) : []),
          h("div", { style: { padding: "4px 8px", fontSize: 11, opacity: .65 } }, footerText),
          busy ? h("div", { style: { padding: "2px 8px", fontSize: 11, opacity: .7 } }, t("chip.switching")) : null
        ), document.body) : null
      ));
    }

    function apply(ctx) {
      bridge = (endpoint, payload) => ctx.connection.rpc.call(RPC_CHANNEL, endpoint, payload);
      if (ctx.locale && typeof ctx.locale.register === "function") {
        ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh: ZH, en: EN }), "context-presets: dictionaries");
        t = ctx.locale.bind(LOCALE_NS);
      }
      if (typeof ctx.inject === "function") ctx.inject(["uiSession"], (scope) => {
        try {
          const adapter = scope.uiSession && scope.uiSession.adapter;
          const source = adapter && adapter.current;
          if (source && typeof source.getSnapshot === "function") {
            sessionIdSource = source;
            readSessionId = () => {
              try {
                const binding = source.getSnapshot();
                if (binding && typeof binding.key === "string" && binding.key.length > 0) return binding.key;
                if (binding && binding.props && typeof binding.props.sessionId === "string" && binding.props.sessionId.length > 0) return binding.props.sessionId;
              } catch (error) { /* keep the fallback unavailable */ }
              return null;
            };
          }
        } catch (error) { /* slot props remain the primary path */ }
      });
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

    const inject = ["slots", "connection", "modelDirectories", "locale"];

    exports.apply = apply;
    exports.inject = inject;
    exports.__locales = { zh: ZH, en: EN };
    return module.exports;
  },
});
