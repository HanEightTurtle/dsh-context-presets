# 条目、通道与会话注入

## 职责

本模块维护目录条目模型、通道、启用/禁用与改写规则、全局清单、会话上下文页及会话注入的捕获/禁用语义；预设与绑定见 [预设与绑定](presets-and-bindings.md)，落盘格式见 [捕获与状态](capture-and-state.md)。

## 条目与通道

- 通道：全部 / 系统提示段落 / 运行时上下文 / 工具 schema / 技能目录 / 会话中注入；每行带通道徽标；开关即启用/禁用（无 `only` 模式）。
- 来源：DSH 自带 / Agent 预设 / 插件 / MCP / 技能 / 会话注入；分组按来源与具体提供方（如 MCP 的 playwright、codegraph 各自成组）；组内“全选/取消全选”只作用于当前筛选结果；同来源同服务器保持目录顺序，开关不改变排序。
- 偏离默认：改写条目标「已改写」；禁用不加文字徽标，只看行首开关；运行时上下文的「风险」徽标在被禁用/改写时出现（working-directory:current、sandbox:policy、approval:policy 及 required 上下文，进入 `RISK_CONTEXTS`/宿主 required 判断）。
- 工具 schema 只能开关不能改写；禁用通过 `tools.restrict({ deny })` 生效，`deny` 直接取预设 tools 通道的完整名单（包含 apply 时不存在的 included registry/MCP 工具，DSH 0.3 接受未知 deny 名），保留的 PTC 程序入口 `run_code` 不进入 deny 列表。scope/preset 层的继承工具受限；当前 agent 自身 scope 注册/自身 include 的工具绕过 `restrict`，插件以 agent scope 的 `tools.guard` 同步拦截执行，并在捕获行标 `ineffective: true`（界面「开关未生效」），不谎报已禁用。会话捕获的“此会话可见”取当前 agent 可见工具与 apply 时快照的并集，迟到工具仍显示为已禁用而不是未带；技能按名禁用通过注册同名不可调用影子技能实现，技能目录在下一次 pre-step 生效；运行时上下文禁用/改写通过 agent scope 注册同名 provider 影子，保留 order/required/interpolate，宿主升级后 layers 不可用时退化为只对 optional 上下文生效；段落禁用/改写通过 waterfall 空文本撤回，preset 为 `complete: true` 时通过 agent scope 同名 section 影子控制，影子里的改写保留原始定义文本供捕获显示“源”并标“已改写”。
- 预设切换时序：宿主在 `system-prompt/assemble` 与 `agent/pre-step` 之前捕获 ToolStep 并还原 complete section，因此 `model/selection` 与 `agent-preset/selected` 在事件同步阶段通过 agent scope 直接服务（`agent.ctx.get('tools'/'systemPrompt'/'skills')`）同步更新 restrict/guard、complete 与上下文影子、技能影子及工具快照，再异步 repin/落盘；宿主预设重组后强制重建依赖宿主 scope 的快照，保证切换后的第一步就使用新预设。手动固定预设切模型时保持预设 id 不变，但仍按当前模型变量重建 complete/上下文影子（上下文影子签名在存在改写时包含变量快照）。没有直接服务入口时才退回异步 fiber 路径。
- PTC 工具状态区分三种：直接发送 schema 的根入口（`run_code`，`sent: true`）、SDK 内可用（`sdk: true`、`sent: false`，按宿主 layer visible 规则计算受限制后的 bindings）与未准入/被禁用；空 `toolStep.declarations` 表示空准入集合，不表示未知。PTC SDK 可见名称集合在 `stage()` 时固化，之后切换预设或模型不会改写旧步骤捕获。
- persona 前后缀替换宿主的 `deployment:persona-prefix` / `deployment:persona-suffix`；所有用户改写文本（普通段落、运行时上下文、complete section、persona）在写入前都解析当前 scope 已知的 `{{变量}}`（如 `{{model}}`），未知/非法 `{{...}}` 保持字面量并把 `interpolate` 固定为 `false`，避免 `renderPrompt` 报错；运行时上下文影子保留原 order/required，宿主的 `refreshContext()` 也不会对改写文本二次插值；“原文/编辑”基于插值后文本，写入覆盖会固定当时动态值。
- 过滤项：状态（全部/已启用/已禁用/已修改，带数量）与来源下拉；会话页状态过滤为全部/启用/禁用/此会话未带；过滤工具栏右侧显示当前筛选结果总字符与“显示 x / 共 y 条”。
- 概览页只对当前选中预设做字符预估（段落/上下文/工具/技能/启用条目数和最重的分组），不读取会话、不显示宿主实测。

## 会话注入

- 经由 `agent/pre-step` 决策进入模型的消息都可按条目开关；包括 preset 注入（`time-context`、`agent-instructions`、`latest-reminder`、`plan-mode`、`skill-catalog`、`skill-invocation`、`tool-jobs`、`todo-reminder`、`repeat-tool-reminder`、`tmux-context`、`tool-goal`）与宿主/插件注入（`model-selection`、`working-directory`、`schedule`、`goal`、`user-approval`、`user-question-reply`、`subagent-settled`、`agent-message`、`team-message`、`session-reference`、`ptc-mode`、`action-cards`、`session-auto-resume`、`cua-activity`、`cua-inputs-released`、`cua-held-inputs`、`cordis-host-runner` 等），未知第三方 pre-step 注入在捕获里也可开关。
- 直接写入会话的 `developer/message`（`tool-registry`）、`compaction checkpoint`、由装配重建的 `runtime-context`（由运行时上下文条目控制）与段落/上下文派生的 `system/message` 在界面只读；普通用户/助手消息不算注入。
- 捕获方式：以 `prepend` 监听 `agent/pre-step`，等 `next()` 返回完整决策后记录消息级条目；直接写入的消息按步骤暂存，决策落定后合并；在 agent scope 监听 `session/event` 补上不经 pre-step 的 `developer/message`、`user/message`（compaction checkpoint）以及 `model/selection`。`system-prompt/assemble` 只更新候选捕获，宿主在 pre-step 后追加 `step/start` 才确认；返回 `reject`、取消、空决策、组装失败、`turn/end` 或 agent 释放时丢弃候选与步骤缓冲，保留上次真实准入步骤的捕获；缺少候选的 pre-step 不会覆盖旧捕获的注入列表。
- profile 的 `messages` 排除通道在返回决策前过滤可抑制注入（`tool-registry`/`compact-checkpoint` 与装配重建的 `runtime-context` 除外），并在捕获里标为禁用；被过滤消息不进入会话。禁用/改写变化在下一次 pre-step 或显式重新选择预设时生效。

## 全局清单与会话上下文页

- 全局清单：全局 system-prompt 层 + 所有 live agent 组装 + live session/live agent/注册 workspace 技能 + 已落盘捕获技能并集 + 已注册 layer（含无 live agent 的 preset scope）与 included tool registries；本插件的 session 级影子不进入全局清单，且按 scope 识别影子，单个会话的同名影子不会丢弃其他会话或全局目录中的真实原文，非空原文会覆盖空占位；宿主暴露 `agentPresets` 时经 `compositionInventory` 与 `acquireScope` 把 preset 及绑定 agent scope 归到「Agent 预设」来源；每条带 origin 与 provider，来源无法判断时默认 DSH 自带（不按产品名硬编码表）。
- 会话页数据来自该会话最近一步捕获 + 全局清单；条目的三条状态：启用/禁用/此会话未带（工具还区分“注册了但这一步未 admit”）；顶部显示会话 id、捕获时间、预设 id、数量、字符数；有宿主实测显示 system/tools；无捕获显示空状态，不用全局清单冒充会话数据。
- 会话页只读：不提供开关、预设管理或绑定表；点「查看」看条目原文。
- 会话捕获/预设继承：fork 与 subagent 创建时继承源会话预设（普通 fork 由 session controller 转发源 id；无 parentSession 的按 seed 前缀匹配 live 源会话兜底）；subagent_fork/subagent 按 header.parentSession 继承直接父会话；resume/插件重载只在子会话无自己选择时补一次继承。

## 验证

- `selftest.mjs` 覆盖通道筛选、开关草稿、徽标菜单、time-context 与宿主注入禁用及捕获、未知 pre-step 注入可开关、section 空文本撤回、complete section 影子与捕获、included tool registry 清单、上下文影子刷新、persona 顺序与未知变量保护、普通段落/上下文改写未知变量保护、MCP 分组、Agent 预设来源归属、fresh subagent 继承与无父级 subagent 跳过、全局清单与会话页状态、拒绝步骤不覆盖已准入捕获；另有按宿主执行顺序驱动的直接 scope 回归：模型/宿主预设切换第一步工具与 complete 影子、手动预设切模型刷新 complete/上下文影子、自层工具 guard 与未生效标记、空 `toolStep.declarations`、PTC 三态与步骤级 SDK 快照、单会话影子不污染全局目录原文。
- 修改条目/注入/来源语义时同步本文、[README.md](../../README.md) 与 `selftest.mjs`。
