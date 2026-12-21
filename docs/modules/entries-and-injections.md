# 条目、通道与会话注入

## 职责

本模块维护目录条目模型、通道、启用/禁用与改写规则、全局清单、会话上下文页及会话注入的捕获/禁用语义；预设与绑定见 [预设与绑定](presets-and-bindings.md)，落盘格式见 [捕获与状态](capture-and-state.md)。

## 条目与通道

- 通道：全部 / 系统提示段落 / 运行时上下文 / 工具 schema / 技能目录 / 会话中注入；每行带通道徽标；开关即启用/禁用（无 `only` 模式）。
- 来源：DSH 自带 / Agent 预设 / 插件 / MCP / 技能 / 会话注入；分组按来源与具体提供方（如 MCP 的 playwright、codegraph 各自成组）；组内“全选/取消全选”只作用于当前筛选结果；同来源同服务器保持目录顺序，开关不改变排序。
- 偏离默认：改写条目标「已改写」；禁用不加文字徽标，只看行首开关；运行时上下文的「风险」徽标在被禁用/改写时出现（working-directory:current、sandbox:policy、approval:policy 及 required 上下文，进入 `RISK_CONTEXTS`/宿主 required 判断）。
- 工具：`tools.restrict({ deny })` 接收完整排除名单，覆盖迟到的 included registry/MCP 工具，不含保留的 PTC 入口 `run_code`。当前 agent 自身注册或 include 的工具可能绕过 `restrict`，以 `tools.guard` 拦截执行，仍发送的行标 `ineffective: true`（「开关未生效」）。会话可见范围取当前可见工具和应用时快照的并集。技能按名注册同名不可调用影子，技能目录在下一次 pre-step 生效。
- 段落：普通段落使用 waterfall 空文本撤回；`complete: true` 使用 agent scope 同名 section 影子。上下文采用同名 provider 影子，原始定义供捕获显示「源」。作用域切换时序见[架构规则](../architecture.md#预设解析与生效流程)，影子注册故障见[运行时日志](../code/implementation.md#运行时日志)；影子注册或技能发现失败不会提交签名，下一次普通 apply 会重试。
- PTC 工具状态区分三种：直接发送 schema 的根入口（`run_code`，`sent: true`）、SDK 内可用（`sdk: true`、`sent: false`，按宿主 layer visible 规则计算受限制后的 bindings）与未准入/被禁用；空 `toolStep.declarations` 表示空准入集合，不表示未知，此时 `run_code` 与 SDK 绑定都按未准入（`on: false`）记录。PTC SDK 可见名称集合在 `stage()` 时固化，之后切换预设或模型不会改写旧步骤捕获。
- persona 前后缀替换宿主的 `deployment:persona-prefix` / `deployment:persona-suffix`；complete prompt 下 persona 段落的影子会合并 prefix/suffix（两者都非空时用空行连接），complete 定义不是 persona 名称时 prefix/suffix 会包裹在 complete 内容前后而不是丢失。所有用户改写文本（普通段落、运行时上下文、complete section、persona）在写入前都解析当前 scope 已知的 `{{变量}}`（如 `{{model}}`），未知/非法 `{{...}}` 保持字面量并把 `interpolate` 固定为 `false`，避免 `renderPrompt` 报错；运行时上下文影子保留原 order/required，宿主的 `refreshContext()` 也不会对改写文本二次插值；“原文/编辑”基于插值后文本，写入覆盖会固定当时动态值。
- 过滤项：状态（全部/已启用/已禁用/已修改，带数量）与来源下拉；会话页状态过滤为全部/启用/禁用/此会话未带；过滤工具栏右侧显示当前筛选结果总字符与“显示 x / 共 y 条”。
- 概览页只对当前选中预设做字符预估（段落/上下文/工具/技能/启用条目数和最重的分组），最重分组按字符数降序取前 10 组；不读取会话、不显示宿主实测。

## 会话注入

- 经由 `agent/pre-step` 决策进入模型的消息都可按条目开关；包括 preset 注入（`time-context`、`agent-instructions`、`latest-reminder`、`plan-mode`、`skill-catalog`、`skill-invocation`、`tool-jobs`、`todo-reminder`、`repeat-tool-reminder`、`tmux-context`、`tool-goal`）与宿主/插件注入（`model-selection`、`working-directory`、`schedule`、`goal`、`user-approval`、`user-question-reply`、`subagent-settled`、`agent-message`、`team-message`、`session-reference`、`ptc-mode`、`action-cards`、`session-auto-resume`、`cua-activity`、`cua-inputs-released`、`cua-held-inputs`、`cordis-host-runner` 等），未知第三方 pre-step 注入在捕获里也可开关。
- 所有捕获到的注入行都可在界面开关；直接写入会话的 `developer/message`（`tool-registry`）、`compaction checkpoint`、由装配重建的 `runtime-context` 与段落/上下文派生的 `system/message` 中已经进入历史的条目无法撤回，但同类 kind 会被后续 pre-step 决策过滤。普通用户/助手消息不算注入。
- 以 `prepend` 监听 `agent/pre-step`，按 `messages` 排除通道过滤完整决策，在捕获里保留被过滤项并标禁用。agent scope 的 `session/event` 补充直接注入；按 kind 合并时决策行优先。观察窗口与确认时点见[步骤准入](../architecture.md#扫描捕获与持久化流程)。

## 全局清单与会话上下文页

- 全局清单：全局 system-prompt 层 + 所有 live agent 组装 + live session/live agent/注册 workspace 技能 + 已落盘捕获技能并集 + 已注册 layer（含无 live agent 的 preset scope）与 included tool registries；本插件的 session 级影子不进入全局清单，且按 scope 识别影子，单个会话的同名影子不会丢弃其他会话或全局目录中的真实原文，非空原文会覆盖空占位；宿主暴露 `agentPresets` 时经 `compositionInventory` 与 `acquireScope` 把 preset 及绑定 agent scope 归到「Agent 预设」来源；每条带 origin 与 provider，来源无法判断时默认 DSH 自带（不按产品名硬编码表）。
- 会话页数据来自该会话最近一步捕获 + 全局清单；消息注入行按类型合并（忽略步骤号差异，会话行优先），三条状态：启用/禁用/此会话未带（工具还区分“注册了但这一步未 admit”）；顶部显示会话 id、捕获时间、预设 id、数量、字符数；有宿主实测显示 system/tools；无捕获显示空状态，不用全局清单冒充会话数据。已改写但仍启用的风险上下文同样显示「风险」徽标；会话页的「查看」对会话捕获内行携带当前会话 id，全局占位行才用全局清单；切换会话重置抽屉与筛选。
- 条目页与徽标分组按来源 + provider + 分组名拆分，两个预设提供同前缀组时各自成组；分组头可用键盘 Enter/Space 展开折叠；开关按钮的可访问名称包含条目名。分组折叠头部聚焦/键盘、菜单与预设树的上下/Home/End 导航及焦点回退、关闭外部点击后的焦点归位和菜单项禁用态由客户端统一处理。
- 会话页可直接编辑当前解析到的预设：逐条开关、按分组全选、在抽屉里改写段落/上下文，修改进入本地草稿并点「应用」写入该预设，下一步生效；不包含预设管理或绑定表。
- 派生会话的选择来源见[会话与徽标](presets-and-bindings.md#会话与徽标)。

## 验证

- `selftest.mjs` 覆盖通道筛选、开关草稿、徽标菜单、time-context 与宿主注入禁用及捕获、未知 pre-step 注入可开关、section 空文本撤回、complete section 影子与捕获、included tool registry 清单、上下文影子刷新、persona 顺序与未知变量保护、普通段落/上下文改写未知变量保护、MCP 分组、Agent 预设来源归属、fresh subagent 继承与无父级 subagent 跳过、全局清单与会话页状态、会话页开关/应用草稿、拒绝步骤不覆盖已准入捕获；另有按宿主执行顺序驱动的直接 scope 回归：模型/宿主预设切换第一步工具与 complete 影子、手动预设切模型刷新 complete/上下文影子、自层工具 guard 与未生效标记、空 `toolStep.declarations`、PTC 三态与步骤级 SDK 快照、单会话影子不污染全局目录原文；以及会话消息行去重、overridden 风险徽标、会话切换重置、概览最重分组排序与 provider 分组、键盘可访问性回归。
- 修改条目/注入/来源语义时同步本文、[README.md](../../README.md) 与 `selftest.mjs`。
