# 更新记录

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
