# 更新记录

## 0.7.1 — 2026-12-20

导出预设时可选「导出全部」，把选定预设及其全部分支一起导出并在导入时恢复继承关系。

### 审查与稳定性修复

- 状态与 RPC 写入约定：绑定提交严格校验行对象、workspace/model 上限、未知 profile、重复 `workspace+model` 与非法/保留 id，超限或非法整次拒绝；`apply` 增加 `createIds`/`updateIds`/`updateBases`（及 snapshot `profileDigests`），拒绝复活已删除预设或覆盖删除后复用同一 id 的预设，未携带 `updateIds` 的旧客户端保留 upsert 兼容；`inherit-session` 不覆盖已有子会话选择。
- 状态健壮性：profile/session 映射改用自有属性安全查询并拒绝原型保留键；profile 以映射 key 为权威 id、限制 label 与 session id 为 200 字符并保留 `auto`；显式 `parentId` 按拓扑顺序处理并在加载时断环；`refresh` 读取前后复核文件修订（含 inode/ctime），并清除已删除未来版本文件的只读保护；日志脱敏宿主错误消息。
- 作用域与捕获：无直接 skills 服务时走注入式技能回退，影子/技能发现失败不提交签名并重试；complete prompt 支持 persona 后缀与非 persona 名称包裹；手动固定会话无直接服务时补异步刷新；技能捕获缓存按宿主预设/scope/步骤隔离；PTC 显式空准入不再标为可用；步骤归属优先使用步骤快照预设；并发 `load`/`rescan`/`materialize` 共享 Promise 与构建状态，未扫描来源不误归为预设；catalog 写失败清理临时文件，`truncated` 只反映实际裁剪。
- 客户端：过期草稿通过 `updateIds`/`updateBases` 拒绝覆盖并保留本地内容；会话注入行跨步骤去重、已改写风险上下文显示风险、切换会话重置抽屉与筛选；过期状态响应不回滚新快照并去重加载、成功响应清除加载错误并提供首次加载重试；绑定草稿可单独重置；概览最重分组按字符排序、分组按来源与 provider 拆分；环状预设树防递归，补全键盘导航、可访问名称与通知定时器清理。
- 检查、测试与发布：`check-manifest` 覆盖 `t()`/`tr()` 字面量、动态前缀、三元键、运行时资源与 `files` 打包、`meta.detail` 路径、客户端版本注释与锚定 semver，并拦截截图路径反斜杠/盘符；新增 push/PR CI 工作流，`publish.yml` 的 `workflow_dispatch` 也要求标签引用；selftest 以条件等待替代固定 sleep，补权限断言与上述回归，并包含解析器日志隐私、catalog 写入复用与旧文件退休、上下文影子重试等修复。

### 分享与导入

- 条目页工具栏新增「导出全部」：导出当前预设及其全部后代分支（含未应用草稿）为预设树 JSON（`kind: dsh-context-presets/profile`，格式 v2，`profiles` 数组）。选中的预设若是分支，先合并父级配置并去掉 `own`/外部 `parentId` 作为新树根导出，后代保留相对父级的 `own` 增量。
- 导入同时接受原有单预设 v1 和预设树 v2：根预设 id 去重为 `imported` / `imported2` 并追加「（导入）」标签，分支保留原标签；后代按新父级分配 `<newParent>-N` 的 id 并重映射 `parentId`，保持 `own`（缺失时按父级差异推导）。预设树通过一次 `apply`（带 `createIds`）原子落盘，不覆盖现有预设。
- 导出/导入弹窗提示、复制与导入结果提示同步更新（中 / 英）。

### 测试与文档

- selftest 新增客户端导出/导入交互回归：单预设 v1 导出、选中分支导出（父级配置扁平化、后代保留 `own`）、选中根导出整棵子树（含根草稿、去重无关预设）、导入预设树恢复继承关系与标签、导入 v1 单预设兼容。
- 同步 README、项目/模块/代码文档中的分享语义与导出 JSON 格式版本；版本升到 0.7.1。
- `npm run check`、`npm test` 通过。

## 0.7.0 — 2026-12-18

以当前 DSH 0.3.0-rc.3 为宿主起点，移除 DSH 0.2.x 兼容层和历史分支。

- 宿主基线收紧为 `@deepseek-ai/dsh` `>=0.3.0-rc.3 <0.4.0-0`；`react` / `react-dom` 收紧为 `^19.3.1`（DSH 0.3 客户端运行时为 React 19）。
- Host 只按 DSH 0.3 宿主 API 工作：工具列表使用 `ctx.tools.getAll()` 与注册 layer 的直接 `ToolDefinition`，prompt sections 读取分组 `Map<string, SectionRegistration[]>`，步骤准入读取 `toolStep.declarations`；移除 `schemas`/`definitions`、`ToolRegistration` 包装、`NamedEntries` sections 与 `toolSet` 兼容分支。
- 面板 RPC 只注册到宿主公开的 `connection.rpc.handle`，移除 `webServer.register` + `connection.admit` 手动路由回退；Host 导出 `inject` 只保留 `tools`/`systemPrompt`，`connection`/`webServer` 经 `ctx.inject(['connection', 'webServer'])` 可选接入（`rpc.handle` 挂载路由需要 WebServer 已就绪），handler 只接受 owner peer（其他返回 `context-presets/forbidden`）。
- 按 DSH 0.3 运行语义收紧宿主 hook：禁用系统提示段落改用空文本撤回（省略段落在 0.3 会保留旧指令）；`complete: true` 段落通过 agent scope 同名 section 影子控制，捕获只列出实际生效段并保留影子改写前的原文与“已改写”标记；工具限制传预设完整的 `deny` 列表（覆盖 apply 后才出现的 included registry/MCP 工具）并跳过保留的 `run_code`，会话捕获把当前可见工具与快照取并集；`session/event` 改为 agent scope 监听，补捕直接写入与 `model/selection`；投影读取改用 `getProjections`（`modelSelection` 读 `next`/`lastUsed`），可选服务统一经 `ctx.get()` 读取；included registry（如 `AgentToolRegistry` 的 document/plan/team/web 工具）纳入清单与会话捕获。
- 补充 DSH 0.3 会话注入 kind（`latest-reminder`、`todo-reminder`、`session-auto-resume`、`cua-activity`/`cua-inputs-released`/`cua-held-inputs`），并把本插件的 section/context 影子从全局清单过滤掉。
- 修复预设声称生效、实际请求未生效的问题：`model/selection` 与宿主 `agent-preset/selected` 在事件同步阶段通过 agent scope 直接服务同步更新 restrict/guard、complete 与上下文影子、技能影子及工具快照（再异步落盘），切换后的第一步即使用新预设的工具与完整提示词；宿主预设切换强制重建依赖宿主 scope 的快照。
- 工具限制可信度：继承工具继续用 `restrict({ deny })`；当前 agent 自身 scope 注册/自身 include 的工具绕过 restrict 时，安装 agent scope `tools.guard` 拦截执行并在捕获/会话页标「开关未生效」，不再谎报已禁用。PTC 会话区分根入口直接发送（`run_code`）、SDK 内可用与未准入/禁用，`toolStep.declarations` 空数组按空准入集合处理。
- 全局清单按 scope 识别本插件的 section/context 影子，不再建立跨会话同名黑名单；单个会话的影子不会删除全局或其它会话的真实原文，非空原文覆盖空占位。
- Client 导出 `inject` 只保留 `slots`/`connection`/`locale`，`sessions` 与 `modelDirectories` 改走 `ctx.inject` 可选接入；输入框徽标直接使用 session 槽位的 `sessionId` 标准 prop，不再读取 `uiSession` adapter 内部结构；fork 包裹安装到 effect 生命周期、卸载时按函数身份恢复原始 `sessions.fork`，重叠 apply 时复用/替换旧 wrapper 而不嵌套转发。
- selftest 的宿主夹具统一为 DSH 0.3 形状，保留 PTC/root 限制、分组 layers、`toolStep` 准入、技能影子 `source` 与 `connection.rpc.handle` 错误 envelope 回归；补充严格服务访问（未 inject 属性抛错）、前向工具 deny 与迟到工具捕获、complete 段落原文/已改写捕获、客户端 fork hook 重叠卸载回归，以及按宿主执行顺序驱动的直接 scope 回归（模型/宿主预设切换第一步、自层工具 guard 与未生效标记、空 declarations、PTC 三态、多会话影子隔离）；旧插件 state/catalog 迁移保持不变。
- 审查修复：state 写盘改为在独立候选状态上执行并在持久化成功后替换内存，写盘失败不再泄漏未保存配置；文件锁竞争/权限/IO 失败直接拒绝写入，释放锁前校验 owner token；锁文件不再按年龄自动抢占（崩溃遗留锁人工确认后移除），过期锁无竞态风险。
- 审查修复：`apply`/`save-profile` 对预设数量与文本上限严格校验并整体拒绝超限提交（不再静默截断禁用列表/文本），加载旧数据仍容错归一化；父级修改合并到分支后若超出替换表/条目上限也整体拒绝。
- 审查修复：绑定表 RPC 增加独立基线摘要 `bindingsRev`/`bindingsBaseRev`，过期整表提交返回冲突错误，避免多面板编辑互相覆盖；客户端保存完成后按本地编辑版本只清理未再次改动的草稿/绑定草稿，保存期间的继续编辑不再丢失。
- 审查修复：段落编辑抽屉固定打开时的 `profileId`，目标预设被删除后保留编辑内容供复制、禁止写入回落预设并提示目标已删除。
- 审查修复：所有用户改写文本（普通段落、运行时上下文、complete section、persona）统一先解析已知变量、未知占位符保留字面量并关闭宿主二次插值，避免 `renderPrompt` 报错；上下文影子在变量变化时重建，手动固定预设切模型仍同步刷新 complete/上下文影子。
- 审查修复：PTC 捕获在 `stage()` 时固化当步 SDK 可见名称集合；捕获候选与已准入捕获分离，`agent/pre-step` 拒绝/取消/空决策/组装失败/`turn/end`/agent 释放时丢弃候选与步骤缓冲，保留上次真实步骤捕获；缺少候选的 pre-step 不混入旧捕获。
- 审查修复：锁忙时的会话 attach/pin 持久化失败不再导致会话缺失监听/过滤，继续用只读有效预设（子会话按父级）运行；PTC `stage()` 同时保存 SDK 工具定义快照，步骤内出现后又在懒生成前消失的 MCP/动态工具仍保留在捕获里。
- 审查修复：锁忙时子会话的继承重试改为事务内 only-if-unpinned，不会覆盖其他实例已写入的手动固定；`state` 快照在异步捕获/工作区解析完成后统一读取当前 state/revision，避免旧 state 配新 revision；PTC 优先使用宿主步骤固定 bindings；无候选步骤从 `step/start` 到 `step/end`/`turn/end` 抑制会话事件观察；合并分支在重新归一化前即校验上限；抽屉目标删除状态锁存，复用的同名预设不能重新启用旧编辑。
- 审查修复：删除当前预设或会话被清理后复核并清除过期的内存 pin 标记，后续用户消息会重新固定会话；延迟的捕获物化在 `skills.list()` 返回后复核步骤是否已被更新步骤取代，避免旧捕获覆盖新捕获与 catalog。
- 审查修复：`state` 快照先解析工作区，再用配对的捕获与 revision 返回，避免工作区解析期间准入的新步骤造成旧捕获配新 revision。
- `npm run check`、`npm test` 通过。

## 0.6.1 — 2026-12-18

过渡版本：适配当前 DSH 0.3.0-rc.3 的宿主 API 变化，同时保留 DSH 0.2.x 可用；下一版本 0.7.0 起只支持 DSH 0.3.0-rc.3 及更新版本。

- Host 兼容层：工具列表兼容 0.2 的 `ctx.tools.schemas()`/`definitions()` 与 0.3 的 `ctx.tools.getAll()`；工具层条目兼容 `ToolRegistration { definition }` 与直接 `ToolDefinition`；工具调用准入兼容 0.2 的 `context.toolSet.view()` 与 0.3 的 `context.toolStep.declarations`；PTC 或根注册表缺失时从已注册 layer 补全会话捕获与清单工具。
- prompt layers：同时读取 0.2 的 `NamedEntries` sections 与 0.3 的 `Map<string, SectionRegistration[]>`，保留休眠 preset scope 的段落归属。
- 技能影子注册补 `source: 'runtime'`，符合 0.3 的 `SkillRegistration` 形状。
- `peerDependencies` 增加 `>=0.3.0-rc.3 <0.4.0-0`，支持范围扩大到当前 DSH 版本；`react` 扩展为 `^18.2.0 || ^19.3.1`，新增 optional peer `react-dom`；`check-manifest` 校验这三个 peer 声明。
- 面板 RPC 改走宿主公开的 `connection.rpc.handle` 通道（DSH 0.2 与 0.3 都有），由宿主负责鉴权、envelope 和 WebServer 路由；修复 DSH 0.3 下手动路由调用 `connection.admit()` 因 Cordis 注入检查返回 500 admission failed、面板不可用的问题。无 `rpc.handle` 的宿主/测试替身保留手动路由回退，并优先使用 WebServer 传入的已认证 peer。
- selftest 增加 DSH 0.3 宿主形状回归（`tools.getAll`/layer 定义、分组 prompt layers、`toolStep`、限制重试路径、技能影子 `source`、上下文影子）；文档同步更新。

## 0.6.0 — 2026-12-16

把 Agent 预设纳入目录并补齐会话注入捕获，所有来源在同一份目录里可见。

### 来源与归属

- 新增「Agent 预设」来源（`origin: 'preset'`，provider 为 preset id）：通过宿主 `agentPresets.compositionInventory()` 读取声明，并用 `acquireScope(id)` 取得常驻 preset 的 scope key；preset scope 及其绑定的 agent scope 里注册的系统提示段落、运行时上下文、工具 schema 与会话捕获里的对应条目都归到该预设；预设 shadow 的同名段落/上下文优先于全局来源。
- 预设 scope 的技能也纳入全局清单：对每个 preset scope 调用 `ctx.skills.list({ scope })`，与全局技能比对后归属该预设；会话捕获里禁用技能影子仍保留真实文本。
- 全局目录会列出已安装 preset 声明的注入 kind（如 time-context、agent-instructions、skill-catalog、tool-goal）与宿主核心注入 kind（含 cordis-host-runner、repeat-tool-reminder、tmux-context、tool-goal、webhook）的占位条目（0 字符、无正文），打开面板即可看到，不必等某个会话先触发；步骤捕获后替换为实际字符数与来源。
- 注入消息按当前会话的 preset 声明归属：当 preset 声明了产生该 kind 的模块（time-context、agent-instructions、plan-mode、tool-skill→skill-catalog/skill-invocation、tool-jobs、compaction-basic→compact-checkpoint、repeat-tool-reminder、tmux-context、tool-goal）时标为 Agent 预设，否则保留「会话注入」来源。
- 主入口条目页现在也显示「会话中注入」通道与来源过滤；全局清单仍只保存注入 kind 与大小，不保存各会话正文。

### 会话注入捕获

- agent/pre-step 监听器改为 `prepend`，`next()` 因此返回所有下游/外层插件（如 time-context、agent-instructions、plan-mode、tool-skill）追加完成后的决策，time-context 等注入不再漏捕。
- 监听 `session/event`，补捕不经 pre-step 直接追加的 `developer/message`（tool-registry 工具变更提示）与 `user/message`（compaction checkpoint）。
- 注入行记录来源：预设注入为 Agent 预设来源，宿主注入保留会话注入来源。

### 禁用会话注入

- profile 新增 `messages` 排除通道：主入口的会话注入行现在有开关并参与分支继承，可逐条禁用预设、宿主/插件及第三方在 pre-step 决策中注入的消息（如 `time-context`、`agent-instructions`、`plan-mode`、`skill-catalog`、`skill-invocation`、`tool-jobs`、`tool-goal`、`model-selection`、`working-directory`、`schedule`、`goal`、`user-approval`、`user-question-reply`、`subagent-settled`、`agent-message`、`session-reference`、`ptc-mode`、`action-cards`、`cordis-host-runner`；未知的第三方 pre-step 注入也按可开关处理）。
- 禁用时在 pre-step 返回前从决策里移除对应消息，捕获里仍保留该行的原文与字符数并标为禁用；宿主直接写入会话的 `tool-registry`、`compaction checkpoint`、由装配重新生成的 `runtime-context` 以及由段落/上下文派生的 `system/message` 保持只读。
- 修正 pre-step 等待 `next()` 期间直接写入会话的注入（如自动压缩的 `compact-checkpoint`）会被随后的决策捕获覆盖的问题：按步骤暂存并在落定捕获时合并。
- state.json 升到 v6（profile 增加 `messages` 通道，v5 自动迁移）；v6 文档在旧插件里会被拒绝写回，避免静默丢掉禁用设置。

### 界面

- 来源下拉、分组排序与徽标新增「Agent 预设」；分组顺序为 DSH 自带 → Agent 预设 → 插件 → MCP → 技能 → 会话注入。
- 中英文文案与插件元数据同步更新。

### 测试

- selftest 扩展 mock 的 `agentPresets` 服务与 preset/agent scope layers，覆盖：pre-step 使用 `prepend`、time-context/agent-instructions/skill-catalog/tool-goal 的预设来源归属、全局清单里的预设段落/工具/技能归属、直接 developer 消息观察、time-context 与宿主/未知 pre-step 注入禁用及捕获状态、主入口和会话页显示 Agent 预设来源与会话注入通道、宿主注入行在界面上有开关、v5→v6 迁移。
- `npm run check`、`npm test` 通过。

## 0.5.0 — 2026-12-13

绑定表改用拖动排序，去掉占用两列的上下箭头按钮。

### 绑定

- 绑定表每行左侧新增拖动手柄，拖动即可在同一具体度分组内调整顺序。拖到另一分组时不接受放下，因为「两项都填」的行必须排在只填一项的兜底行之前。
- 移除「上移 / 下移」箭头按钮，规则多时不再被一排按钮挤占操作列；手柄可聚焦，仍能用 ↑ / ↓ 键调整，保留键盘操作。
- 拖动时目标行显示上 / 下边线，被拖行淡化；拖动结果仍进入「草稿 + 应用」。
- 更新绑定提示（中 / 英），说明拖动与键盘操作。

### 测试

- selftest 覆盖箭头按钮已移除、拖动手柄数量、拖动后的行顺序、草稿标脏与手柄的键盘调整。
- `npm run check`、`npm test` 通过。

## 0.4.2 — 2026-12-12

普通 subagent 也跟随创建它的主会话预设。

### 会话继承

- **fresh subagent 继承父会话预设**：`subagent`（spawn，含 workflow / agent-team 子代理）的 header 同样带 `parentSession`，现在和 `subagent_fork` 一样复制直接父会话的 manual/auto pin；此前 fresh subagent 只保留 delegation composition。
- 判断依据从 `isSeeded` 改为 `origin === 'subagent'` 且有 `parentSession`，所以父会话历史为空、实际没有 seed 的 subagent fork 也会继承。
- 没有 `parentSession` 的 subagent 仍不套用父预设；resume / 插件重载只在子会话没有自己的选择时补一次继承，不覆盖后来手动选择的预设。
- 复查其余 fork 入口：普通 session fork 继续由客户端 `sessions.fork` 钩子转发源 id，并以 seed 前缀匹配 live 源会话作兜底；session 创建、compaction、import、resume 等入口没有新的 fork 语义，不需要额外沿用。

### 测试

- selftest 覆盖 fresh subagent 继承父会话预设、无父级 subagent 保持 delegation composition。
- `npm run check`、`npm test` 通过。

## 0.4.1 — 2026-12-12

改用 GitHub Actions trusted publishing 发布，并补齐发布文档。

### 发布

- 0.4.1 起由 GitHub Actions（`.github/workflows/publish.yml`）通过 npm trusted publishing（OIDC）发布，npm 自动生成 provenance，不再需要长期 token；推送 `vX.Y.Z` 标签触发，已发布版本会跳过。
- 文档补充：trusted publisher 需要允许 `npm publish`（新版 npm 配置默认只允许 `npm stage publish`）。
- 0.4.0 的首次发布仍由临时 granular token 手工完成；0.4.1 用于验证 Actions 的 OIDC 发布路径。

### 测试

- `npm run check`、`npm test` 通过。

## 0.4.0 — 2026-12-12

合并绑定表、修正工作区绑定不生效、迁移存储位置，并拆分 MCP 分组。

### 绑定

- 「工作区绑定」和「模型绑定」合并为一张「绑定」表，列为工作区、模型、预设。一行可以只填工作区、只填模型，或两者都填；从上到下匹配，命中第一行即停止。
- 两项都填的行视为更具体的行，排在前面；只填一项的行自动排到最后。被上面更宽或相同的行完全覆盖的行在界面标为「优先级无效」，不再静默不生效。
- 匹配逻辑改为严格按表顺序，不再使用“精确模型 > 前缀通配 > *”的隐藏排序；`*` 和前缀通配仍可用。
- **修正工作区绑定不生效**：工作区解析优先使用 workspace registry 的 session→workspace 索引，不再要求先拿到 live agent 的 `header.cwd`；插件重载后、新会话第一条消息前也能命中。绑定表改变后立即重新解析所有能定位工作区的自动会话，不再等模型切换；自动会话在每一步前也会重新解析当前工作区 / 模型。新增 `session.workspace` 记录，离线会话也能按上次工作区重新匹配。
- 表格支持上移 / 下移（只在同一具体度分组内调整），继续使用「草稿 + 应用」。
- **工具生效时点**：绑定、预设内容或手动选择变化后立即刷新 live agent 的工具 / 技能 / 上下文限制；宿主在 `agent/pre-step` 之前就解析了工具，等待下一步会让提示词和工具列表来自不同预设。
- **离线会话换模型**：`repin` 与预览统一回退到已保存的 `workspace` / `model`，没有 live agent 和 workspace registry 时也不会丢掉工作区或回落到默认预设。

### 会话 fork

- **普通 fork 继承源会话的预设**：面板的 session controller 在 `sessions.fork` 返回后把源会话 id 转发给插件；服务端复制源会话的 manual/auto pin。没有客户端来源时，服务端用 fork 的 seed 前缀匹配 live 源会话作为兜底。
- **seeded subagent fork 继承父会话的预设**：`subagent_fork` 的 header 带 `parentSession`，插件直接复制父会话的 pin；fresh subagent 仍保留 delegation composition。
- 继承只在新 fork 的 `agent/created`（`source=startup`）时执行；resume 或插件重载不会覆盖 fork 后来的手动选择。

### 存储与格式

- state.json 与 catalog.json 移到 `$DSH_HOME/storages/context-presets/`；启动时仍会读取旧的 `$DSH_HOME/context-presets/`，并在迁移成功后把旧文件改名为 `*.migrated`（不删除），避免留下看起来仍在使用的一行 catalog.json。
- catalog.json 改为 2 空格缩进 + 结尾换行的格式化 JSON；900k 预算按格式化后的字节数计算。
- state.json 升到 v5：`workspaceBindings` 与 `bindings` 合并为一张表，profile 新增显式 `parentId` 与分支 `own` 增量；v1 / v2 / v3 / v4 自动迁移；会话新增可选 `workspace`。v1-v3 没有分支概念，旧根预设即使 id 形如 `codex-2` 也保持为根，不会被并入 `codex`；只有 v4 的完整分支配置按 id 推导 `own`。
- 旧版客户端仍可通过 `workspaceBindings` 字段保存工作区行：它会替换现有工作区行、保留模型行，不会把旧行重复追加回来。同时发送 `bindings` 和 `workspaceBindings` 时，两张表分别替换各自的行，不再忽略其中一张；两项都填的新式行在旧客户端请求中保留。
- **损坏状态不再被当成空状态**：读取 / 解析失败时禁止自动迁移和写回，保留原文件；主文件损坏时也不会退休旧目录里可能有效的副本。只有成功解析的旧文档才会迁移。
- **绑定容量**：合并表的上限提高到 400（旧版两张表各 200 的总和），普通编辑超限时明确报错而不是静默截断；加载时保留到 1000 行，便于先导出或清理。

### 条目分组

- MCP 工具、段落和上下文按服务器名分组，playwright 与 codegraph 不再堆在同一个「MCP」组里；分组标题不再重复显示一次 provider。
- 每个条目组标题后新增「全选 / 取消全选」，只作用于当前筛选出的这一组条目。

### 预设树

- 「目标预设」从平面下拉改成树形选择器，按 profile id 的前缀关系展示（`profile-1` → `profile-1-1` → `profile-1-1-1`）；v5 state 用显式 `parentId` 记录真实父子关系。
- 每个节点提供三种新增：`+` 新增同级（只复制当前）、`⧉` 新增同级（复制当前及其全部后代分支）、`↳` 新增分支（只复制当前）。新预设复制该节点的当前配置（有草稿时复制草稿），根新预设 label 设为「未命名」，并立即保存；`⧉` 会为每个后代生成对应路径的新 id。
- 同级/分支的 id 按“第一个空闲序号”分配：例如 `profile-1` 的分支是 `profile-1-1`；在 `profile-1-1` 上新增同级会得到 `profile-1-2`（若空闲）；根节点的同级得到 `profile-2`。
- 现有 profile id 不重编号；v5 由显式 `parentId` 决定父子关系，id 前缀只用于分配新 id 和迁移未带 `parentId` 的 v4 数据，避免旧版自动 id（如 `codex-2`）被误判为分支。
- 从有草稿的预设新增分支时，会把该节点的草稿祖先链和新分支放进同一次 `apply`，让分支立即继承草稿里的启用/改写状态，而不是保存后才同步。只有会影响继承的祖先草稿才会被一并保存，提示里会列出这些草稿；persona / label 等非继承修改不再被隐式提交。
- **后代的存储增量会随父级写回**：父级修改后按深度重新规范化整棵子树并写回 `own`，父级禁用 → 启用 → 再次禁用不会让分支已经失去的改写复活；重启前后结果一致。
- **界面使用有效草稿链**：分支的锁定、分组全选、抽屉和概览按祖先草稿链计算，而不是上次保存的父级；父级草稿启用/禁用条目后，分支的可编辑范围立即跟着变。
- 查看继承的改写条目时，只读抽屉显示有效改写文本，并保留原文来源，不再回落到全局清单的原文。
- **删除整棵子树**：删除父预设时连同其全部后代分支一起删除，不再把直接子节点提升为根；指向被删预设的绑定回落到默认预设，会话引用被清理，界面草稿同步丢弃。若删除会清空全部预设则拒绝；删除按钮在有分支时先确认并显示分支数量。
- 导入预设改为新建根 profile（id 形如 `imported` / `imported2`），避免被当作现有分支的子节点而触发继承截断。
- **分支继承**：根预设是系列最精简基线。分支继承父级所有已启用/已改写条目，这些条目在分支中只读并随父级同步；分支只能启用或改写父级禁用的条目。父级新增禁用项会同步到分支；父级重新启用分支自己加过的条目时，该条目回到父级控制。分支的增量保存为 `own`，v4 状态在加载时自动推导。
- **界面锁定**：分支中来自父级的条目带「随父级」徽标，开关禁用，抽屉只读；分组全选跳过锁定项。persona 前后缀仍属于分支自身，不参与条目继承。

### 条目页

- 在「显示 x / 共 y 条」前显示当前筛选结果的总字符数，entries 页和会话上下文页都生效。
- 「会话中注入」不再收集普通用户 / 助手消息正文；全局清单只保留注入 kind 和大小，不再保存各会话正文，避免会话页的「此会话未带」行显示另一个会话的内容。
- 每一步都刷新消息列表（包括空数组），最新一步没有注入时不会继续显示上一步的消息。
- 同名预设（默认都叫「未命名」）在绑定下拉和徽标菜单里追加 id，避免无法区分。

### 发布

- npm 发布改由 GitHub Actions（`.github/workflows/publish.yml`）通过 trusted publishing（OIDC）完成，不再需要长期 token；推送 `vX.Y.Z` 标签触发，工作流校验标签与 `package.json` 版本一致、跳过已发布版本，并由 npm 自动生成 provenance。
- 0.4.0 是首次手工发布：包尚不存在时先用临时 granular token 发布，再配置 trusted publisher（允许 `npm publish`）；此后撤销 token。

### 测试

- 新增：绑定变更立即重解析已固定且能定位工作区的自动会话、v3 两表合并为 v5、旧存储目录迁移、v1-v3 旧根 id（如 `codex-2`）保持为根且配置不被截断、v4 完整分支配置推导 `own` 与显式 `parentId`、catalog 格式化落盘、MCP 按服务器分组、分组全选按钮、profile 树同级/分支/整棵子树复制与 id 分配、删除父预设连删整棵子树、分支继承与父级同步、可见字符总量。
- 客户端 smoke 更新为单一「绑定」页签，并验证优先级无效标记、分组全选、预设树创建与可见字符总量。
- 新增回归：父级禁用→启用→再禁用且重启前后一致、set-session 立即下发工具限制、v3 200+1 绑定完整迁移、超限编辑报错、损坏主状态/损坏旧状态不写回、旧客户端双数组、离线会话换模型保留工作区、空步骤清空消息、全局清单不保存正文、`createOnly` 拒绝重复 id。
- 新增 fork 回归：普通 fork 按 seed 前缀继承源会话、客户端 fork hook 转发源 id、resume 不覆盖 fork 后来的选择、无记录时 resume 可补继承、seeded subagent fork 按 `parentSession` 继承。

## 0.3.1 — 2026-12-12

新增「工作区绑定」，解析优先级高于「模型绑定」。

### 工作区绑定

- 面板新增「工作区绑定」页签：工作区绝对路径 → 预设。可从宿主 workspace 注册表给出的已知工作区中选择，也可直接输入路径；路径按 realpath 结果、分隔符、末尾斜杠和 Windows 大小写归一后精确匹配。
- 解析顺序改为：会话手动选择 > 工作区绑定 > 模型绑定 > 默认预设。新会话进入已绑定工作区后，即使切换到另有绑定的模型，自动模式也保持工作区预设；首个用户回合后自动模式再换模型仍然如此。要脱离工作区绑定，在输入框徽标里手动选择预设，或把徽标切回「自动」。
- 徽标菜单显示当前工作区绑定，并在自动模式按工作区解析时标为「自动绑定（随工作区）」；工作区绑定与模型绑定共用「草稿 + 应用」流程。
- 未知/未注册的目录仍可手动输入绑定，但只有会话 cwd 归一后命中同一路径才生效。

### 数据格式

- `state.json` 升到 v3，新增 `workspaceBindings`；加载 v1 / v2 时自动迁移（v1 继续丢弃会话快照，v2 补上空的工作区绑定）。旧版插件看到 v3 会拒绝写回。
- 删除预设时，指向它的工作区绑定与模型绑定一样回落到默认预设。

### 测试

- 新增工作区绑定测试：路径归一与落盘、预览与首个用户回合的优先级、自动模式换模型不丢失工作区绑定、手动选择覆盖、移除绑定后回落到模型绑定。
- 客户端 smoke 增加工作区绑定页签：已知工作区下拉、绑定行渲染与页签切换。
- 状态迁移断言更新为 v3，未来版本保护改用 v4 文档。

## 0.3.0 — 2026-12-12

条目目录与会话锁定都改成“按名字/按注册表自动读取”，不再依赖某一次面板打开或某一刻的预设副本。

### 打包与收录

- 增加 180px 方形位图图标 `icon-180.png`（由 `icon.svg` 渲染），随 npm 包发布；插件市场列表的 `icon:` 只收位图，矢量图会被拒绝。
- `@deepseek-ai/dsh` 的 peer 范围改为显式预发布分支 `>=0.2.2-rc.5 <0.2.3-0 || >=0.2.3-rc.1 <0.3.0-0`，避免 node-semver 静默排除 0.2.3 的预发布版本。
- `npm run check` 增加校验：`@deepseek-ai/*` 不得出现在 `dependencies`、`icon-180.png` 的 PNG 格式/方形尺寸/打包，以及可选的 `screenshots.json`（1–8 张、相对路径不跳出目录、绝对 URL 仅限 GitHub https 托管）。

### 条目目录

- **全局清单自动聚合**：启动 1.5s 后自动构建，面板请求超过 30s 会重扫；不再只扫描全局 `assemble({})`。现在枚举全局层、每个 live agent 的组装、每个 live session 的 workspace 技能，以及 `systemPrompt` / `tools` 已注册的 scope layer，所以 agent scope 段（`context:file-reference`、工具说明）、插件/MCP 段与工具、workspace 专属技能（如 `dsh-doc`）都会出现在条目页。
- **主入口固定为全局目录**：条目页始终展示全局清单，不再跟随 live 会话，也不在副标题里显示会话 id / 捕获时间 / 预设 / 宿主计数；页面写入后返回的也是全局快照。
- **主入口不含会话注入**：「会话中注入」通道及其来源过滤只属于会话上下文页；全局条目页只保留段落 / 上下文 / 工具 / 技能四个通道。
- **概览只算选中预设**：按「条目」页当前选中的预设（含未应用草稿）和全局清单估算段落 / 上下文 / 工具 / 技能 / 启用条目数、最重的分组，persona 前后缀计入段落；不再读取会话捕获或宿主实测。
- **稳定排序**：分组只按来源排序（DSH 自带 → 插件 → MCP → 技能 → 会话注入），同来源内保持目录顺序；开关条目只改变分组字符数，不改变分组或行顺序。
- **工具行三态**：捕获增加 `present` / `blocked`，并记录这一步真正 admit 的工具；全局之外或条件未入选的工具不再被当成“仍在发送”。
- **条目页的 `names` 语义不变**：`except` 模式下 `names` 是排除列表，不是展示列表；条目行来自捕获/全局清单，开启的条目本来就会显示。
- **自动刷新**：全局清单按 `INVENTORY_TTL_MS`（30s）在面板请求时刷新，保留手动“重新扫描”。

### 会话上下文页

- 会话页签栏新增「上下文」页（`conversation.view`，order 20，位于「轨迹」与「Git」之间）。
- 只读展示当前会话最近一步的捕获，并与全局清单合并成三态：**启用**、**禁用**、**此会话未带**（不在该 agent / 这一步的可见集合里）。状态过滤、来源过滤、通道过滤和搜索都可用来定位。
- 顶部显示会话 id、捕获时间、预设 id、启用/禁用/此会话未带数量、实际内容字符数；有宿主实测时显示 system / tools。没有会话捕获时显示空状态并提示先发一条消息。
- 不提供模型绑定、预设管理或开关编辑；点「查看」复用只读抽屉看条目原文。

### 会话锁定

- **只存预设 id**：`state.json` 的会话项不再保存整份预设快照，只保存 `profile`、`mode`、`provider`、`model`、`at`。预设修改会在现有会话的下一步生效；自动模式换模型时改写预设 id，手动固定不随模型切换。
- **v1 → v2 迁移**：加载 v1 state.json 时丢弃会话快照并写成 v2；旧插件看到 v2 会拒绝写回，避免把快照重新带回来。
- **代价**：预设内容修改可能使当前会话的 prompt cache 前缀失效；换来的是预设频繁修改不会按会话数复制正文。
- 输入框徽标文案同步为“预设内容修改在下一步生效”。
- **重载接管现有 agent**：插件热重载/在 Plugins 页重新启用时，会给已经 live 的 agent 补挂 `agent/pre-step`，不必等 DSH 重启才让工具/技能/上下文限制生效。

### 测试

- 新增全局清单测试：global 段 + agent scope 段 + 两个 workspace 的技能并集。
- 新增条目页测试：主入口不泄漏会话信息、概览只显示预设预估、开关不改变分组顺序、全局清单不误报「开关未生效」。
- 新增会话上下文页测试：渲染启用 / 禁用 / 此会话未带三种状态。
- 新增工具三态测试：被 restrict 的工具、不可 restrict 的工具、agent 之外的全局工具分别是禁用 / 启用 / 此会话未带。
- 新增 v1 迁移测试：快照被丢弃、version 写成 2。
- 新增会话状态断言：`state.json` 的会话项不再含 `snapshot`。

## 0.2.0 — 2026-12-12

按审计结论做的一次性能与简化重做。核心行为不变，但捕获从推理热路径上移走，轮询和持久化都有实质变化。

### 性能与资源

- **捕获移出请求热路径**：`system-prompt/assemble` 只把这一步的组装暂存（一个对象，不测量、不序列化、不写盘）；面板请求时才生成行、宿主实测计数和技能目录。没人打开面板的步骤不再有任何捕获开销。
- **按需落盘**：catalog.json 只有被面板看过的捕获才会写，写入经过 debounce；一次全文预算检查 + 一档 caps + 丢最老会话 + 清空文本四级降级取代原来的四档渐进裁剪。
- **去掉无人读取的捕获历史**：每个会话只保留最新一份（0.1.x 保留 6 份，但所有端点只读最后一份）。
- **前端轮询**：面板与输入框徽标都只在页面可见时轮询（30s），页面重新可见时立即刷新；徽标不再有 5s 定时器，模型切换由已有的 `modelDirectories` 订阅驱动；`sync-selection` 只在模型选择真的变化时调用。
- **增量读取**：snapshot 带 `rev`；`state` 收到相同 `knownRev` 时只返回 `{ok, rev, unchanged}`。徽标用 `view: "chip"`，不生成捕获、不返回完整预设和绑定。
- **一次写入**：新增 `apply` RPC，把所有草稿预设和绑定放进一次锁/读盘/落盘，取代每个预设一次 `save-profile`。
- **会话裁剪收敛**：`pin` / `repin` / `set-session` / 读盘统一走 `trimSessions`（60），不再只有 `pin` 生效。
- **技能目录**：只在生成捕获时读取并缓存 30s；`mode: all` 不再每一步都调用 `ctx.skills.list()`。
- **减少宿主调用**：`sessionProjections.snapshot` 显式只取 `contextBreakdown` / `modelSelection`；`hasHumanHistory` 在会话锁定后不再逐节点扫描。
- **本地读取可见性**：`state` 先 `stat` 一次 state.json，另一个实例的写入不必等本实例再写一次。

### 简化 / 移除

- 删除自估 token 系数（`DENSITY` / `measureText`）：行大小、分组和「本次组装」改为字符数，真实 token 只用宿主数字。
- 删除 `owner` 字段、`ownerOf`、`PLUGIN_TOOLS`、`HOST_SECTION_PREFIXES`（第三方工具名与宿主名前缀表的耦合）；origin 改按 `mcp__` / `mcp:` / 宿主命名空间等可验证约定推断。
- 删除死 RPC：`toggle-entry`、`set-entry-text`、`set-bindings`。
- 删除死常量与字段：`CAPTURE_VERSION`、`SNAPSHOT_VERSION`、`persistedAt`、snapshot 里的 `sessions`、每行的 `intended`。
- 通道模型收敛为 `all` / `except` 两种，排除项按名字精确匹配；导入的 `only` 和通配符排除降级为「全部」，不再维护三分支的启用判定（模型绑定的前缀通配保留）。
- 预设体积设上限：每个通道最多 200 个排除项/改写项、最多 100 个预设、会话 id 最长 200。
- 默认预设的 label 由硬编码「默认」改为 `Default`。
- `scripts/check-manifest.mjs` 不再用正则按缩进解析客户端源码，改为导入客户端导出的 `__locales` 字典。

### 测试

- `selftest` 的 React 替身改成一个最小的真实 hook 运行时（state 更新会重渲染、effect 有依赖比较和清理、ref 跨渲染保留），并把客户端挂到真实 RPC 上跑：页面加载、通道筛选、开关草稿、徽标菜单都会执行。
- 新增断言：瀑布不序列化工具 schema / 不读技能目录、`chip` 视图不生成捕获、`knownRev` 返回 `unchanged`、`apply` 批量写入并落盘、非法 id 被拒绝且同批合法项不会泄漏到内存。

## 0.1.2 — 2026-12-12

0.1.1 遗留项的收尾。持久化与 RPC 格式仍是 **版本 1**。

### 修复

- **`state` 变成纯读**：不再在读取时隐式改写会话锁定；新增 `sync-selection` RPC 作为显式写入路径，输入框徽标在拿到具体模型时调用它。面板轮询不再有写副作用。
- **换模型后的第一步**：`system-prompt/assemble` 与 `agent/pre-step` 改用 `profileForStep`，自动会话的模型与快照记录不一致时当场 `repin`，不再依赖异步的 `session/event`，消除了"下一步仍用旧预设"的竞态；`session/event` 还会丢弃与 agent 当前模型不符的乱序事件。
- **subagent 会话**：`session.header.origin === 'subagent'` 的会话不套用父会话预设、不写 state/catalog 的会话槽，保持 delegation 服务为它组合的工具与提示。
- **弹窗焦点**：抽屉与分享弹窗补齐 focus trap、Escape 关闭和关闭后焦点归还；徽标菜单打开时聚焦第一项、Escape 后回到徽标，并补 `aria-controls`。
- **工程**：新增无依赖的 `scripts/check-manifest.mjs`（版本一致性、exports/files 目标、bundle patch、locale 元数据与键对齐、icon 大小/格式、客户端 `t()` 键覆盖），`npm run check` 会执行；新增 GitHub Actions CI 跑 check + test。

## 0.1.1 — 2026-12-12

评审修复版。持久化与 RPC 格式仍是 **版本 1**，没有迁移。

### 修复

- **上下文影子重算**：影子签名拆成「工具/技能」与「运行时上下文」两组。只改 contexts 后重新选择预设（会话重新锁定）会重建影子；之前会继续沿用旧影子，面板显示与实际请求不一致。
- **persona 段顺序**：前缀/后缀按 section order 插入，不再用 unshift/push 破坏宿主已排好的顺序；`{{model}}` 等已知变量在前缀/后缀里生效，未知 `{{...}}` 保持字面量。
- **PTC 判定**：改用组装前的段落判断，预设禁用 `tools:sdk` 不再把 PTC 误判成原生执行器、把未发送的工具 schema 计进总量。
- **版本防御**：state.json 的版本高于当前插件时拒绝加载并拒绝写回；catalog 读取会补齐缺失的 contexts/tools/skills/messages/totals/host，客户端对 totals/host 缺失兜底。
- **多实例**：共享 state.json 时写入前加文件锁并重新读盘，web 与桌面端不再互相覆盖；陈旧锁 10s 后回收。catalog 落盘的 debounce 在插件卸载时清理并 flush。
- **内存**：旧捕获的裁剪同时截断 text，不再只截 source。
- **界面**：输入框徽标菜单 portal 到 body、按位置锚定、支持外点/Escape 关闭与键盘操作；抽屉与分享弹窗加 `role="dialog"` 和 Escape；绑定草稿改用 ref，避免轮询覆盖。
- **展示口径**：概览只统计实际发送的条目，新增宿主 messages KPI；风险徽标只在条目被禁用/改写时显示；修正主题 token（label-error → state-error-primary）。
- **本地化**：接入 Client locale（zh/en），补 locale/en.json、locale/zh.json、icon.svg 和 manifest 展示字段，英文界面不再显示中文。

## 0.1.0 — 2026-12-12

第一个发布版本。

### 功能

- **上下文目录面板**：系统提示段落 / 运行时上下文 / 工具 schema / 技能目录 / 会话中注入五个通道，逐条开关、逐条改写；「全部」把它们合在一起，每行带通道徽标。
- **预设**：按会话 + 模型名解析（显式选择 > 精确模型 > 前缀通配 > 全通配），发送第一条用户消息时把预设冻结成快照，之后改预设只影响新会话，保住 prompt cache。
- **草稿 + 应用**：开关、改写、persona、模型绑定都先进草稿，点「应用」才写盘，「放弃」全部还原。
- **捕获**：每一步保存模型实际收到的东西——插值后的原文，加上宿主实测的 system / tools / messages 用量；落盘有 900k 字节预算，超了按 source → 工具 schema → 段落 text 的顺序截断并标记。
- **运行时上下文影子**：对宿主标记 required 的上下文（working-directory:current 等）也能禁用/改写，这类条目行带「风险」徽标，明确提示禁用后模型不知道 cwd / 沙箱 / 审批状态。

### 界面

- 被禁用的条目不再显示「已禁用」文字徽标：行首开关已经表示状态，文字徽标只留给「已改写」「风险」「开关未生效」这类不写就看不出来的情况，避免两个同色红徽标并排。

### 格式

- 所有持久化与 RPC 格式统一为 **版本 1**：state.json（STATE_VERSION）、catalog.json（CATALOG_VERSION）、每条捕获（CAPTURE_VERSION）、RPC snapshot（SNAPSHOT_VERSION）、预设导出 JSON；包版本 0.1.0。
- 0.1.0 之前是开发期，没有公开格式，因此不留旧的迁移分支：版本号对不上的 catalog.json 直接忽略，插件启动后按无缓存路径重新扫描一次。

### 兼容

- DSH 0.2.2-rc.5 及以上（peerDependencies，optional）；许可 MIT。
- 离线自测：npm run check、npm test（preversion / prepublishOnly 自动跑）。
