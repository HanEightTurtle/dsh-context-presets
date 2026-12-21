# dsh-context-presets

按会话、按工作区、按模型名解析的上下文预设，加上一个常驻的「上下文目录」面板：系统提示段落、运行时上下文、工具、技能、会话中注入都在一处，逐条启用或禁用，段落与上下文还能逐条改写（工具只有开关）。工作区和模型共用一张从上到下匹配的绑定表：行可只填工作区、只填模型或两者都填，匹配到第一行即停止；新加或修改绑定后会立即重新解析能定位工作区的自动会话。

## 文档

项目现状、架构、模块和代码约束见 [docs/README.md](docs/README.md)；流程划分、日志排查与两问约定见 [docs/project.md](docs/project.md#流程与日志排查)。本机 DSH profile 与跨项目维护保存在本地忽略的 `AGENTS.md` 与 `.local/`，临时脚本和草稿放在忽略的 `temp/<会话 ID 或标题>/`。

## 界面

- 左侧栏「上下文预设」面板（在「更多」之上），主区域整页；这是全局目录，列出所有可配置条目，不再跟随某一个会话。
- 会话页签栏（「对话」「轨迹」「Git」等旁边）新增「上下文」页：展示当前会话实际启用了什么、被预设禁用了什么、以及本来就不在这个会话里的条目；可直接开关当前预设的条目、按分组全选、在抽屉里改写段落/上下文并点「应用」写入该预设（不包含预设管理和绑定表）。
- 输入框旁「预设 …」徽标：切换当前会话的预设（自动 / 固定某个）；菜单 portal 到页面 body，支持点击外部或 Escape 关闭。
- 界面文案走宿主 locale（内置 zh / en，其它语言回落到 en）；包内提供 `locale/*.json` 与 `icon.svg` 供 Plugin Manager 展示，`icon-180.png` 是插件市场列表用的 180px 方形位图图标（列表不收矢量图）。

## 交互

- **分享**：条目页工具栏的「导出」把当前草稿序列化成 JSON 复制到剪贴板（浏览器拒绝剪贴板时弹窗手动复制）；「导出全部」把当前预设及其全部分支（含未应用草稿）导出为预设树 JSON（格式 v2；每个预设带完整独立配置，仅保留 `parentId` 表示树形层级，选中的若是分支则作为新树根导出、`parentId` 置空）；「导入」优先读剪贴板，失败则弹窗粘贴，同时接受单预设 v1 与预设树 v2。导入会作为新的根预设（或一棵保持树形层级的分支树）加入：根 id 自动去重为 `imported` / `imported2`，后代按新父级分配 `<newParent>-N` 的 id 并重映射 `parentId`，根的 label 加「（导入）」，分支 label 保持不变。整棵树原子落盘，不覆盖现有预设。只分享预设本身，不含绑定和会话锁定。
- **会话跟随预设名**：新会话在发送第一条消息前按当前工作区 / 模型预览绑定（徽标显示「待发送」）；第一条用户消息进入步骤时，把会话记录为当时的预设 id（不再复制整份预设快照）。解析顺序是：会话手动选择 > 绑定表中第一条匹配行 > 默认预设。自动会话在每次步骤前重新解析；修改绑定表后会立即重解析已固定且能定位工作区的自动会话，手动固定的会话不受影响。这样 `state.json` 每个会话只存一个 id，预设频繁修改不会成倍占用磁盘；代价是预设修改可能使当前会话的 prompt cache 前缀失效。要切换预设仍可在输入框徽标里重新选择。
- **草稿 + 应用**：开关、文本改写、persona、绑定表全部先进入草稿；顶部「有未应用的修改」（并标出预设草稿数与绑定）点「应用」才写盘，「放弃」全部还原。
- **条目通道**：主入口是全部 / 系统提示段落 / 运行时上下文 / 工具 schema / 技能目录 / 会话中注入；会话上下文页提供同样的通道并展示该会话实际带/未带的条目。每行带通道徽标。会话注入里凡是经由 `agent/pre-step` 决策进入模型的消息都可以像其他条目一样开关，包括 preset 声明的注入（`time-context`、`agent-instructions`、`latest-reminder`、`plan-mode`、`skill-catalog`、`skill-invocation`、`tool-jobs`、`todo-reminder`、`repeat-tool-reminder`、`tmux-context`、`tool-goal`）和宿主/插件注入（`model-selection`、`working-directory`、`schedule`、`goal`、`user-approval`、`user-question-reply`、`subagent-settled`、`agent-message`、`team-message`、`session-reference`、`ptc-mode`、`action-cards`、`session-auto-resume`、`cua-activity`、`cua-inputs-released`、`cua-held-inputs`、`cordis-host-runner` 等）；未知的第三方 pre-step 注入在会话捕获里也会按可开关处理。直接写入会话的 `tool-registry`、`compaction checkpoint`、由装配重新生成的 `runtime-context` 和段落/上下文派生的 `system/message` 在界面同样可开关；已经写入历史的直接消息无法撤回，但同类 kind 会被后续 pre-step 决策过滤。系统提示段落禁用/改写通过空文本撤回生效；宿主 preset 使用 `complete: true` 提示时通过 agent scope 的同名 section 影子控制，会话捕获只列出实际生效的 complete 段落，并保留改写前的原文与“已改写”标记。
- **分组与全选**：分组按来源和具体提供方拆分，MCP 的 playwright、codegraph 等各自成组；每组标题后的「全选 / 取消全选」只作用于当前筛选出的这一组条目。
- **开关就是启用/禁用**：没有“保留策略”这种二选一；关掉即排除，打开即包含。
- **过滤项**：状态（全部 / 已启用 / 已禁用 / 已修改，带数量）和来源都是下拉；来源包括 DSH 自带 / Agent 预设 / 插件 / MCP / 技能 / 会话注入。会话页的状态过滤是全部 / 启用 / 禁用 / 此会话未带。过滤工具栏右侧先显示当前筛选结果的总字符，再显示「显示 x / 共 y 条」。
- **稳定排序**：分组先按来源排序（DSH 自带 → Agent 预设 → 插件 → MCP → 技能 → 会话注入），MCP 再按服务器拆分；同来源/同服务器内保持目录顺序，开关条目不会改变分组或行顺序。
- **偏离默认可见**：被改写的条目带「已改写」徽标；禁用不加文字徽标，只看行首开关（关掉即排除），避免与「风险」的红框挤在一行。
- **预设管理在条目页**：目标预设改为树形选择器，按显式父子关系展示层级（新 id 沿用 `profile-1` → `profile-1-1` 的前缀约定）。每行有三个新增动作：`+` 新增同级（只复制当前）、`⧉` 新增同级（复制当前及其全部分支）、`↳` 新增分支（只复制当前并挂在当前节点下）。新预设复制该行当前配置（有草稿时复制草稿），根新预设 label 设为「未命名」并立即保存；同级/分支的 id 使用该层第一个空闲序号（如 `profile-1` 的分支为 `profile-1-1`，根同级为 `profile-2`），现有 id 不重编号。删除父预设会连同整棵分支子树一起删除，指向被删预设的绑定回落到默认预设、会话引用被清理；若删除会清空全部预设则拒绝。另有设为默认 / 删除 / 预设设置（名称、描述、persona 前后缀、全部启用）。没有单独的“预设”页签。
- **分支副本**：分支在创建时复制当前配置，之后是独立预设，可以自由开关、改写、覆盖任何条目，不再受父级影响，也不随父级同步；界面没有「随父级」锁定。`parentId` 只用于树形展示和删除级联。

## 页签

| 页签 | 内容 |
|---|---|
| 条目 | 目录 + 过滤 + 逐条开关/改写 + 分组全选 + 当前显示字符总量 + 预设管理 |
| 绑定 | 工作区 / 模型 → 预设的统一表格。一行可只填工作区、只填模型或两者都填；工作区按绝对路径精确匹配，模型与 provider 无关并支持 `*` 与前缀通配（如 `gpt-6.2-*`）。表内从上到下匹配，命中第一行即停止；两项都填的行更具体，只填一项的行自动排到最后；被上面更宽或相同行完全覆盖的行标为「优先级无效」。行可用左侧手柄拖动排序（仅限同一具体度分组，也可聚焦手柄后按 ↑ / ↓）。工作区路径按宿主 workspace 注册表归一（realpath、分隔符、末尾斜杠、Windows 大小写），可从已知工作区下拉选择，也可直接输入 |
| 概览 | 只针对「条目」页当前选中的预设做字符预估：段落 / 上下文 / 工具 / 技能 / 启用条目数和最重的分组（按字符数降序取前 10 组）；不读取会话、不显示宿主实测 |

## 会话上下文页

会话页签栏里的「上下文」是可编辑当前预设的会话视图：

- 数据来自该会话最近一步的捕获 + 全局清单。全局清单补上当前 agent 根本没有的条目，这样三类状态都能看到。
- 每个条目有三态：**启用**（这一步实际包含）、**禁用**（预设把它排除了）、**此会话未带**（不在这个 agent / 这一步的可见集合里）。工具还会区分「注册了但这一步没被 admit」的情况。
- 顶部显示会话 id、捕获时间、预设 id、启用/禁用/此会话未带数量、实际内容字符数；有宿主实测时显示 system / tools。没有捕获时提示先发一条消息。
- 会话注入行按注入类型合并全局清单与当前步骤（不再因步骤号不同重复）；已改写但仍启用的风险上下文同样显示「风险」；切换会话时重置抽屉与筛选。
- 可编辑：每行有开关，分组头有全选/取消全选，段落/上下文可在抽屉里改写；修改进入本地草稿，点「应用」写入当前解析到的预设，下一步生效。不提供预设管理或绑定表。

## 数据

- `$DSH_HOME/storages/context-presets/state.json` 保存预设、绑定、会话引用与选择元数据。加锁后检查磁盘变化，读取前后复核同一文件修订（含 inode/ctime），候选原子写入成功才更新内存；`.bak` 尽力备份，失败时告警。锁不会按年龄自动抢占，但记录进程已不存在的死锁会自动回收。加载时以 profile 映射 key 为 id、使用安全映射保存任意键名、断开成环的 `parentId`；删除过新的版本文件后重置只读保护。
- 同目录 `catalog.json` 是可重建缓存，包含全局清单和当前进程已生成的全部会话捕获，重启读回标「重启前保存」。不加 state 的锁、不合并其他进程的缓存、没有 `.bak`。写入完整捕获，不按大小截断正文或按会话数量裁剪。全局清单不保留注入消息正文，但其他通道可含文本，会话捕获也可含正文。**请勿直接分享这两份文件。**
- 仅主文件缺失时尝试读取旧位置 `$DSH_HOME/context-presets/`。迁入成功且复核旧源未变才改名为 `*.migrated`；新旧文件并存时不自动清理旧文件。
- 捕获是**按需生成**的：组装只暂存候选，PTC 同时固化当步 SDK 快照。宿主进入 `step/start` 后确认，未准入的步骤不覆盖上次捕获。面板请求时才生成会话行、读取实测计数、安排缓存写入。
- 启动 1.5s 后自动构建一次全局清单；面板请求时若清单超过 30s 会重扫，也可用「重新扫描」手动刷新。扫描只占全局槽，不会覆盖任何会话的捕获
- 主入口始终是全局清单；会话上下文页需要该会话最近一步的捕获，没有捕获时显示空状态，不会拿全局清单冒充会话数据
- RPC：`state` 是纯读（可以带 selection 做预览，也可以带 `knownRev` 换回一个只含 `rev` 的 `unchanged` 小包），`sync-selection` 才把当前会话按工作区 / 模型重新解析并改写会话的预设 id；`apply` 一次写入多个预设草稿和绑定表（一次锁 + 一次落盘），按 id upsert 预设和绑定表；客户端保留本地草稿（目标预设被删除时也可按 id 重新创建），只重置绑定草稿的按钮不影响预设草稿；绑定写入容错归一化（跳过非对象/空行/未知 profile，长值原样保留，重复 `workspace+model` 保留，重复/非法/原型样式 id 自动补唯一 id）；不设行数、文本、label 或 session id 上限，任意 profile/session 键名都可保存；`inherit-session` 不覆盖已有子会话选择；绑定变化后立即重解析能定位工作区的自动会话

## 版本与格式

只有真正落盘的两份文档带版本号；捕获和 RPC snapshot 只在同一进程与面板之间传递，不再各自带一个永远等于 1 的版本字段：

| 位置 | 版本 | 常量 |
|---|---|---|
| $DSH_HOME/storages/context-presets/state.json | 6 | STATE_VERSION |
| $DSH_HOME/storages/context-presets/catalog.json | 1 | CATALOG_VERSION |
| 预设导出 JSON（`kind: dsh-context-presets/profile`） | 1（单预设）/ 2（预设树 `profiles`） | client.js |
| 插件包版本 | 0.8.0 | package.json / `export const version` |

版本对不上的 catalog.json 不读，插件启动后按「没有缓存」的路径重新扫描一次；state.json v1 / v2 / v3 / v4 / v5 会在加载时迁移为 v6（v1 丢弃会话里的整份快照，v2/v3 把旧绑定数据合并成一张表并按“两项都填的行在前、只填一项的行在后”排序，v4 由 id 约定补缺失的 `parentId`，v5 补上 profile 的 `messages` 通道；v1-v3 没有分支概念，所有旧 profile 都保留为根，不会被 id 前缀重新挂到父级），state.json 的版本高于当前插件时拒绝加载、也拒绝写回（避免旧插件把新格式降级覆盖），只保持只读的默认状态。

## 数据从哪来

- 全局清单：全局 system-prompt 层 + 所有 live agent 的组装 + 所有 live session、live agent、注册 workspace 的技能 + 已落盘捕获的技能并集；还会枚举 systemPrompt/tools/skills 的已注册 layer（包括暂时没有 live agent 的 preset scope）。宿主暴露 `agentPresets` 时，通过 `compositionInventory()` 读取声明，用 `acquireScope(id)` 取得每个常驻 preset 的 scope key，把该 scope（及其绑定的 agent scope）的段落、上下文、工具、技能归到「Agent 预设」来源，provider 为 preset id；所以自带段、预设段、插件段、MCP 段/工具、agent scope 段都会出现在条目页。
- 段落/上下文：system-prompt/assemble 瀑布里的全部注册段（含空段），按变量插值后的实际内容生成；全局清单还会补上没有参与当前组装的注册段。
- 工具：全局注册表 + 所有 scope 的注册表 + layer 的 included registry（如 `AgentToolRegistry` 里的 document/plan/team/web 工具）+ 会话可见集合的并集，被关掉的工具仍留在列表里；PTC 下标「SDK 内」。行大小是字符数。
- 技能：ctx.skills.list 在每个 live workspace（agent/session/注册 workspace 的 cwd）的目录行，加上已落盘捕获里的技能名；30s 缓存只用于会话捕获展示，全局清单按请求重建。全局清单会优先保留真实技能，忽略本插件为禁用技能注册的「Hidden by context presets」影子；会话捕获里仍可能看到影子。
- 会话中注入：全局清单会先按已安装 preset 声明的模块（如 time-context、agent-instructions、latest-reminder、tool-skill、tool-jobs、tool-todo、compaction-basic、tool-goal）与宿主核心注入 kind 列出占位条目（0 字符、无正文），这样打开面板即可看到 time-context 等条目，不必等某个会话实际触发一次；真实步骤捕获后替换为实际大小与来源。以 `prepend` 方式监听 agent/pre-step，使 `next()` 返回其他插件（time-context、agent-instructions、plan-mode、tool-skill 等）追加后的完整决策，再记录决策里的消息级条目（skill-catalog、runtime-context、agent-instructions、plan-mode、goal、tool-jobs、model-selection、action-cards、session-reference、tool-goal、cordis-host-runner 等），按 kind 去重；在 agent scope 监听 `session/event`，补上不经 pre-step 的 `developer/message`（tool-registry 工具变更提示）、`user/message`（compaction checkpoint）与 `model/selection`；pre-step 等待 `next()` 期间直接写入的消息会按步骤暂存并在决策落定后合并，不会被捕获覆盖。profile 的 `messages` 排除通道会在返回决策前过滤掉所有可抑制的注入 kind（除直接写入会话的 `tool-registry` / `compact-checkpoint` 与由装配重建的 `runtime-context` 外，preset、宿主及第三方 pre-step 注入都可排除），并在捕获里把对应行标为禁用；被过滤的消息不会进入会话。普通用户/助手消息不算注入；全局清单只保留 kind 和大小，不保存各会话正文。
- 来源：每条带 origin（builtin / preset / plugin / mcp / skill / message）和 provider。`preset` 来自 agent preset 的 scope 层（pre-step 注入按当前 preset 声明的模块匹配，如 time-context、agent-instructions、tool-skill→skill-catalog、tool-jobs、compaction-basic→compact-checkpoint）；其余按可验证的命名约定推断（`mcp__` / `mcp:` / 宿主命名空间）。宿主不暴露全局工具的注册插件，所以非预设的第三方工具默认显示为 DSH 自带；0.2 删掉了按产品名硬编码的表。

## 主题

全部颜色走宿主 token：label-primary/secondary、label-primary-foreground（主色按钮上的文字）、bg-layer-1、bg-module-platform、border-l2、brand-primary、state-error-primary；抽屉遮罩的 rgba 只用于 overlay。

## 安装 / 更新

当前版本：0.8.0（改动见 [CHANGELOG.md](CHANGELOG.md)）。运行环境：DSH `>=0.3.0-rc.3 <0.4.0-0`（在 peerDependencies 中声明，optional；不含 0.4.0 及其任何预发布版本，0.3.0-rc.3 及之后的 0.3 预发布匹配）；客户端运行在 React 19（`react` / `react-dom` 为 optional peer，`^19.3.1`）。许可：MIT，见 [LICENSE](LICENSE)。

`package.json` 声明了 `dsh.bundle`（指向 `cordis.patch.yml`）与 `dsh.client`，所以这个仓库可以直接用 `dsh plugin add` 安装，前端面板由宿主挂载；`@deepseek-ai/*` 只作为 peer，不作为硬依赖。

关闭 DSH 后，在仓库父目录执行（把路径换成你的检出目录）：

    dsh plugin --profile web add file:/path/to/dsh-context-presets

发布到 npm 后，也可以按版本号安装（明确写版本，避免 pnpm 跳过 24 小时内发布的新版本）：

    dsh plugin --profile web add dsh-context-presets@0.8.0

也可以在 Web 的 **Plugins → Add plugin** 里选择本地目录；插件包已包含 `locale/*.json`、`icon.svg`、`icon-180.png` 和 bundle 展示字段。或者覆盖 profile 的 node_modules/dsh-context-presets 下的 index.js / client.js / package.json / README.md / locale / icon.svg / icon-180.png 再重启。

## 已知边界

- 会话中注入的禁用会拦截所有经由 pre-step 决策进入模型的消息（preset 注入如 `time-context`、`agent-instructions`、`latest-reminder`、`plan-mode`、`skill-catalog`、`skill-invocation`、`tool-jobs`、`todo-reminder`、`repeat-tool-reminder`、`tmux-context`、`tool-goal`，以及宿主/插件注入如 `model-selection`、`working-directory`、`schedule`、`goal`、`user-approval`、`user-question-reply`、`subagent-settled`、`agent-message`、`team-message`、`session-reference`、`ptc-mode`、`action-cards`、`session-auto-resume`、`cua-activity`、`cua-inputs-released`、`cua-held-inputs`、`cordis-host-runner` 和未知第三方 pre-step 注入）；禁用后不会进入会话，捕获里仍保留该行的原文与字符数并标为禁用。直接写入会话的 `developer/message`（`tool-registry`）、`compaction checkpoint`、由装配重新生成的 `runtime-context`（也会作为上下文条目展示）以及由段落/上下文派生的 `system/message` 在界面同样可开关；已经写入历史的直接消息无法撤回，但同类 kind 会被后续 pre-step 决策过滤。技能按名禁用通过注册同名不可调用技能实现，技能目录在下一次 pre-step 生效。
- 工具 schema 只能开关，不能改写。
- 中途换 profile：段落/上下文下一步生效；工具限制与上下文影子在绑定、预设内容或手动选择变化后立即刷新（工具解析早于 pre-step），pre-step 仍会兜底重算；只改 contexts 也会在显式重新选择预设时重建影子。
- 0.2 不再估算 token：行大小、分组总量和「条目预估」都是字符数，真实 token 只来自宿主（system / tools / messages / 窗口）。
- 通道只有「全部 / 排除列表」两种状态，排除项按名字精确匹配；0.1 的 `only` 模式和通配符排除读入后降级为「全部」，界面不再提供（绑定表的模型前缀通配不受影响）。
- 绑定表按行从上到下匹配。工作区按绝对路径精确匹配，不支持通配；宿主有 workspace 注册表时优先用它的 session→workspace 索引和 `realpath`，再退回会话 header 的 cwd 字符串（归一分隔符、末尾斜杠和 Windows 大小写）。未注册的目录可以手动输入绑定，但会话 cwd 必须归一到同一路径才会命中。模型支持 `*` 与前缀通配；同一行可以只填工作区或只填模型，两者都填时要求同时命中。
- 两项都填的行排在最前，只填一项的行自动排到最后；如果上面已有更宽或相同的行覆盖了某行，该行会标为「优先级无效」。
- 绑定只影响自动解析；输入框徽标里手动选择的预设始终优先，直到在徽标里切回「自动」。修改绑定表会立即重解析已固定且能定位工作区的自动会话，手动固定的会话不变。
- 面板没打开过就没有会话捕获：catalog.json 里只有上一次打开面板时看过的会话；但全局清单仍会在启动/面板请求时自动构建。
- fork 与 subagent 创建时继承源会话的预设：普通 fork 没有 `parentSession`，面板的 session controller 会显式转发源会话 id；其他入口按 fork 的 seed 前缀匹配 live 源会话作为兜底。`subagent`（fresh spawn，含 workflow / agent-team 子代理）与 `subagent_fork` 都按 header 的 `parentSession` 继承直接父会话的预设；没有 `parentSession` 的 subagent 保持 delegation composition。resume / 插件重载只在子会话还没有自己的选择时补一次继承，不覆盖后来手动选择的预设。
- state.json 读取或解析失败时保持只读，不自动迁移、不写回默认值。输入框徽标出现「!」时，打开菜单可查看提示；切换失败可重试，模型同步失败可重新选择「自动」或所需预设。
- 不设绑定行数、条目数量、文本长度、label 或 session id 上限；加载和保存都完整保留数据。profile/session 使用安全映射，任意键名（包括原型方法名）都可保存；绑定 id 缺失、重复、非字符串或使用原型样式名称时自动补唯一 id。绑定表按最新提交生效，不做基线校验或整次拒绝；绑定页的「放弃绑定草稿」只重置绑定表并保留预设草稿。保存期间的继续编辑（草稿/绑定）不会被响应清空；已打开抽屉编辑的预设被其他面板删除后，抽屉保留编辑内容，点“应用”会按该 id 重新创建预设。过期状态响应不会回滚已显示的较新快照，首次加载失败会提供刷新重试；同一时间只保留一个在途状态读取。
- 全局清单的“全部”是当前进程能看到的全部：live agent、live session、注册 workspace 和已落盘捕获；未注册/已删除的目录里的项目技能不会出现。
- 工具归属无法从宿主 API 获取，第三方工具会显示为 DSH 自带；MCP 按 `mcp__` / `mcp:` 前缀识别，并以服务器名分组（如 playwright、codegraph 各自一组）。
- 与 dsh-injection-manager / dsh-prompt-manager 同时开会叠加改写。
- 预设树的父子关系在 v5+ 里由显式 `parentId` 记录：id 前缀只用于分配新 id 和迁移未带 `parentId` 的 v4 数据。这样旧版本自动生成的根 id（如 `codex-2`）升级后仍是根，不会被并入 `codex`。`+` 只复制当前新增同级，`⧉` 复制当前及其全部后代分支新增同级，`↳` 只复制当前新增分支。新增 id 取该层第一个空闲序号；现有 id 不重编号，避免改坏绑定和会话引用。删除节点时整棵子树一起删除，不会把分支提升为根；有分支时界面会先确认删除数量。
- 分支是独立副本：磁盘上保存完整通道配置，`parentId` 只用于树形展示和删除级联；父级后续修改不会同步到分支，分支也不能修改父级。新增分支复制当前草稿内容但不自动提交源草稿。
- 工具开关通过 DSH 0.3 的 `tools.restrict({ deny })` 生效；`deny` 直接传预设 tools 通道的完整名单，因此 apply 之后才出现的 included registry / MCP 工具也被覆盖，保留的 PTC 程序入口 `run_code` 不传给 restrict，因此始终可调用，其 SDK 内工具通过 `tools` 条目分别禁用。scope/preset 层的继承工具在限制范围内；当前 agent 自身 scope 注册或自身 include 的工具不受 `restrict` 影响：插件同时在 agent scope 安装 `tools.guard` 拦截其执行，并在捕获/会话页把对应工具标为「开关未生效」，不会谎报已禁用。PTC 会话区分三种状态：直接发送 schema 的根入口（`run_code`）、SDK 内可用（随程序调用，而不是 API tools 数组）与未准入/被禁用；会话捕获按宿主 layer 的 visible 规则计算受限制后的 SDK bindings，不使用 native 的准入集合套用。会话上下文页用「启用 / 禁用 / 此会话未带」展示实际状态（可见集合取当前 agent 工具与快照并集，迟到工具显示为已禁用）；agent 可见集合之外的全局工具不会被当成“仍在发送”。
- 运行时上下文的禁用/改写通过在 agent 作用域注册同名 provider 影子实现（保留原 order/required，用户改写文本预先解析已知变量并固定 `interpolate: false`，宿主的 `refreshContext()` 不会二次插值），因此对宿主 required 上下文（如 working-directory:current）也生效；影子在会话首次固定预设、切换预设、contexts 变化或存在改写时的变量变化时重建，上下文没变时不动，以保住 prompt cache。该实现读取宿主 systemPrompt 的分组 layers 合并，宿主升级后不可用时会退化为只对 optional 上下文生效。段落/上下文影子带内部标记，不会混入全局清单；全局清单按 scope 识别影子，某个会话的影子不会删除其他会话或全局目录中的同名原文，非空原文会覆盖空占位。
- 预设切换与请求准入同步：宿主在 `system-prompt/assemble` 和 `agent/pre-step` 之前捕获 ToolStep 并还原 complete 段落，因此 `model/selection` 和宿主 `agent-preset/selected` 会在事件同步阶段先通过 agent scope 的直接服务（`agent.ctx.get('tools'/'systemPrompt'/'skills')`）更新工具限制、complete/上下文影子、技能影子与工具快照，再异步落盘；宿主预设切换还会强制重建依赖宿主 scope 的快照；手动固定预设切模型时保持预设 id 不变但仍同步刷新 `{{model}}` 等模型变量的 complete/上下文影子；没有直接服务时由注入式异步回退完成同样刷新，不再被跳过。这样切换后的第一步就使用新预设的工具与完整提示词，而不是第二步才生效。影子注册或技能发现失败不会提交签名，下一次 apply 会重试。
- Agent 预设来源按 scope 归属：preset 自己的常驻 layer 与绑定到它的 agent scope 都归到该 preset id；没有绑定 preset 的 agent（如没有 `parentSession` 的 subagent）回到按命名约定推断的来源。preset 声明本身（如只有命令、没有模型可见产出的插件行）不会生成条目，只有它实际注册的段落/上下文/工具/技能/注入才出现。
- 预设在运行中更新或切换后，已存在会话的 scope 归属以当前绑定为准；捕获在每次步骤或面板请求时重新扫描来源索引。宿主没有 `agentPresets` 服务时，所有条目退回内置/插件及命名约定推断。
- 运行时上下文的「风险」徽标只在条目被禁用或改写时出现（working-directory:current、sandbox:policy、approval:policy 以及宿主标记 required 的上下文）：出现后模型将不再知道这些环境事实；禁用/改写前的原文仍保留在捕获与抽屉的「源」里。
- persona 前缀/后缀会替换宿主的 deployment:persona-prefix / suffix 段；complete prompt 下两者组合进 complete 影子，complete 定义不是 persona 名称时 prefix/suffix 包裹 complete 内容；普通段落和运行时上下文改写同样在写入/注册前解析当前 scope 已知的 `{{变量}}`（如 `{{model}}`），未知/非法 `{{...}}` 保持字面量并关闭宿主二次插值，避免 renderPrompt 因未知变量抛错；写入覆盖仍会固定当时的动态值。
- 技能屏蔽依赖注册同名影子技能；同一 scope 层里若已有同名技能（first-wins），屏蔽可能不生效，且影子会以「Hidden by context presets」的条目继续出现在技能目录里。
- 「原文/编辑」基于插值后的文本；写入覆盖会把当时的动态值（时间、cwd 等）固定下来。
- subagent 会话（`session.header.origin === 'subagent'`）跟随创建它的主会话预设：spawn、`subagent_fork`、workflow / agent-team 子代理都记录 `parentSession`，插件按直接父会话的 pin 复制；没有 `parentSession` 的 subagent 不套用父预设，保留 delegation 服务组合的工具与提示。子会话和普通会话一样写入会话状态与捕获，因此也会出现在会话上下文页；resume / 插件重载不会覆盖子会话后来手动选择的预设。
- catalog 完整写入当前进程已生成的全部会话捕获，不限制字节数、不截短正文、不按数量移除会话；`truncated` 恒为 `false`。
- 「已改写」反映预设配置，不是影子注册成功的证明。上下文影子注册遇到未知错误时可查 `[context-presets] context shadow failed`，下次应用时只重试失败项。

## 开发

    npm run check
    npm test

catalog 落盘 debounce 默认 5s，可用 `DSH_CONTEXT_PRESETS_PERSIST_MS` 调整（selftest 设成 30ms）。check 做语法检查 + `scripts/check-manifest.mjs`（版本一致性、exports/files 目标与运行时文件打包覆盖、bundle patch、`@deepseek-ai/*` 只走 peer、locale 元数据、可选 `meta.detail` 路径与键对齐、`icon.svg` 大小/格式、`icon-180.png` 方形位图与打包、以及可选的 `screenshots.json` 规则、客户端 `t()`/`tr()` 字面量、动态前缀和三元表达式键覆盖），test 跑离线 selftest（使用仓库根目录的 .test-home，不碰真实 state）。CI 在 push/PR 时跑 `npm run check` 与 `npm test`。selftest 覆盖：DSH 0.3 宿主形状（`connection.rpc.handle` 通道注册与错误 envelope、owner gate、`tools.getAll`/layer/included registry 的 `ToolDefinition`、分组 prompt layers、`complete: true` 段落捕获/影子与原文标记、`toolStep` 准入、技能影子 `source`）、严格服务访问（未 inject 属性抛错与 projection 回退）、前向工具 deny 与迟到工具捕获、上下文影子刷新与未知变量保护、persona 段顺序与变量、PTC 判定与步骤级 SDK 快照、`state` 纯读与 `sync-selection`、换模型后的下一步与手动预设切模型刷新、工作区/模型合并绑定与“绑定变更立即重解析已固定自动会话”、绑定表最新提交生效、绑定表拖动排序与箭头按钮移除、MCP 按服务器分组、Agent 预设来源归属与会话注入捕获、time-context 与宿主注入禁用及捕获状态、未知 pre-step 注入可开关、拒绝步骤不覆盖已准入捕获、fresh subagent 继承与无父级 subagent 跳过、catalog 坏数据归一化与完整落盘、多实例共享 state、写盘失败回滚与锁失败拒绝及死进程锁回收、容错绑定写入/长值/重复行/原型样式 id、预设 upsert 与任意键名/长 label、v3/v4/v5→v6 迁移、旧根 id（如 `codex-2`）不被误判为分支、显式 `parentId` 拓扑与环保护、旧存储目录迁移、未来版本拒绝写回、按需捕获与 `knownRev` 的 `unchanged` 小包、会话行按步骤去重与风险徽标、过期状态响应与加载去重、绑定草稿单独重置、概览最重分组排序与 provider 分组、分组头/Toggle/菜单/树键盘与可访问名称、环状预设树防递归、通知定时器替换与卸载清理、删除父预设连删整棵子树（Host RPC），以及一个带真实 effect / state 更新的客户端交互 smoke（页面加载、绑定表、分组全选、预设树同级/分支/整棵子树复制、分支独立与可见字符总量、通道筛选、开关草稿、保存期间继续编辑、抽屉目标删除后重建、导出当前/导出全部（含分支与草稿）和导入预设树、会话页开关/应用草稿、徽标菜单）和客户端 fork hook 重叠卸载回归。`npm version patch|minor` 会先跑这两个（preversion），`npm publish` 前再跑一次（prepublishOnly）。

## 发布

npm 包通过 GitHub Actions 的 [`.github/workflows/publish.yml`](.github/workflows/publish.yml) 发布，使用 npm trusted publishing（OIDC），仓库里不保存长期 token。推送 `vX.Y.Z` 标签触发：工作流先校验标签与 `package.json` 版本一致、该版本尚未发布，再执行 `npm publish`（`prepublishOnly` 会跑 `check` + `test`）；手动 `workflow_dispatch` 也必须选择 `vX.Y.Z` 标签引用，分支引用会被拒绝。npm 自动生成 provenance，发布不需要 `NODE_AUTH_TOKEN`。

首次发布时包还不存在，而 trusted publisher 只能在已有包上配置，因此 0.4.0 先用一个临时的 granular token 手工发布一次，再在 npm 包设置里把 trusted publisher 指向本仓库的 `publish.yml`，并勾选允许 `npm publish`（2026-09 之后新建的配置默认只允许 `npm stage publish`）；配置完成后即可撤销该 token，后续版本只走 Actions。工作流遇到已发布版本会直接跳过，重复推送标签不会报错。
