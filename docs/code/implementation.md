# 代码级实现与不变量

## 源码地图

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半部：导出（`name`/`inject`/`version`）、常量与上限、状态读写/迁移/锁、预设树与绑定规范化、匹配与继承、systemPrompt/tools/skills/pre-step/agent-scoped session 监听与 complete section 影子、`connection.rpc.handle` RPC 通道（owner-only）、catalog/清单、任务调度 |
| `client.js` | Client 半部：左侧栏面板（目录/绑定/概览）、会话上下文页、徽标菜单、草稿管理、导入导出、拖拽排序、locale 字典 `__locales` |
| `selftest.mjs` | 离线自测：使用仓库根 `.test-home/`，覆盖 Host 逻辑与客户端 smoke |
| `scripts/check-manifest.mjs` | 发布检查：版本、exports/files、bundle patch、peer 规则、locale 键对齐、图标、screenshots、detail 路径 |
| `cordis.patch.yml`、`locale/*.json` | bundle patch 与中英文字典 |

## 必须保持的不变量

- state 只存格式版本 6（`STATE_VERSION`）、catalog 版本 1（`CATALOG_VERSION`）、导出 JSON 格式 1（单预设）/ 2（预设树 `profiles`）；只有落盘的 state/catalog 带版本号；版本高于当前插件时 state 只读。
- 预设解析顺序固定：会话手动选择 > 绑定表第一条匹配行 > 默认预设；手动固定会话不被绑定变更或 sync 改写；绑定行匹配两项都填优先、命中首行即停、无效优先级行仍参与匹配。
- 分支只保存 `own`；父级控制条目在分支只读并实时同步；persona 前后缀归分支自身；删除节点连删整棵子树且不提升分支为根；删除全部预设拒绝。
- 会话只存 profile id 与选择元数据，不复制预设正文（v1 旧快照迁移丢弃）；捕获正文只在 Host 侧保存并按需落盘，全局清单只保留 kind 与大小。
- 运行时上下文影子保留原 order/required，用户改写文本统一先解析已知变量再固定 `interpolate: false`，普通段落/上下文/complete section/persona 的未知 `{{变量}}` 都保持字面量；直接写入的 `tool-registry`/`compaction checkpoint` 与装配重建的 `runtime-context` 不可由 `messages` 通道过滤。
- Host 只使用 DSH 0.3 API（宿主基线 `>=0.3.0-rc.3 <0.4.0-0`）：导出 `inject = ['tools', 'systemPrompt']`，可选服务（`agents`、`sessions`、`skills`、`sessionProjections` 等）统一经 `ctx.get()` 读取（未 inject 的直接属性访问在 Cordis 会抛错）；RPC 在 `ctx.inject(['connection', 'webServer'])` 中调用 `connection.rpc.handle(RPC_PATH, handler)` 并拒绝非 owner principal（`context-presets/forbidden`），不再注册手动 `webServer` 路由或调用 `connection.admit`；工具列表使用 `getAll` 与 layer/included registry（`AgentToolRegistry`）的直接 `ToolDefinition`，`restrict({ deny })` 传预设完整 deny 列表且不包含保留的 `run_code`，并在 agent scope 安装 `tools.guard` 拦截自层绕过 restrict 的工具（捕获标 `ineffective`）；prompt sections 读取分组 `Map<string, SectionRegistration[]>`，禁用段落以空文本撤回，complete section 通过 agent scope 同名 section 影子控制并把原始文本带进捕获；步骤准入读取 `toolStep.declarations`（空数组是合法的空准入集合，返回空 Set）；`session/event` 在 agent scope 监听；投影读取使用 `getProjections`（`modelSelection` 的 wire 值为 `next`/`lastUsed`）；技能影子带 `source: 'runtime'`。
- 切换时序不变量：`model/selection` 与 `agent-preset/selected` 处理器先同步通过 `agent.ctx.get('tools'/'systemPrompt'/'skills')` 应用 restrict/guard、complete/上下文影子、技能影子与快照（签名包含宿主 preset id），保证下一次 `ToolStep.capture()`/`systemPrompt.assemble()` 立即使用新预设；手动固定预设切模型时只跳过 repin，不跳过 complete/上下文影子刷新；上下文签名在存在改写时包含变量快照。异步 repin/落盘只负责持久化与后续步骤。`agent-preset/selected` 强制清空 scoped 签名并重建工具/上下文/技能快照。捕获工具三态：native 按 `admitted`（`null` 表示诊断组装）核验 deny 是否仍被准入并标 `ineffective`；PTC 的 `run_code` 是直接发送 schema，SDK bindings 在 `stage()` 优先用宿主 `selectBaseRoot(scope).bindings(scope, toolStep)` 的步骤固定结果，否则按 layer visible 规则固化名称/定义快照，`sdk`/`sent`/`ineffective` 分开持久化到公开捕获；捕获构建时步骤定义快照覆盖同名后续绑定。全局清单影子按 scope 的 layer 检查识别，不建跨会话同名黑名单，`mergePromptLayer` 允许后出现的非空原文覆盖空占位。
- 捕获与扫描不得覆盖更新的捕获：`system-prompt/assemble` 只写候选（PTC 同时保存当步 SDK 名称与定义快照，避免迟到/瞬时工具在懒生成时消失），`step/start` 才确认为已准入步骤，`reject`/取消/空决策/组装失败/`turn/end`/agent 释放丢弃候选与步骤缓冲；缺少候选的 pre-step 不更新已准入捕获的注入列表，并抑制该步骤 `step/start` 到 `step/end`/`turn/end` 之间的会话事件观察；pre-step 等待 `next()` 期间直接写入的消息按步骤暂存后合并；延迟的 `materialize` 在 `skills.list()` 返回后复核 staged 是否仍是最新步骤，若已被更新步骤取代则改为生成最新步骤（不覆盖 `built`/持久化旧捕获）；`snapshot` 先解析工作区，再用 `forSessionWithRevision` 把捕获与其所属 revision 一起同步返回，之后才读 state，绝不把旧捕获标成新 revision；全局扫描只占全局槽。
- 会话 pin 缓存必须与持久化状态一致：删除当前预设或会话被保留策略清理后，`entry.pinned` 在下一次装配/pre-step/鼠标刷新前通过 `isPinned(sessionId)` 复核，失去存储 pin 时清掉缓存并允许后续人类消息重新固定，避免会话永久处于未固定状态。
- `apply` 一次锁 + 一次落盘，全部草稿/绑定一起提交；绑定提交必须带 `bindingsBaseRev` 并与当前绑定表摘要 `bindingsRev` 比对，过期拒绝；绑定变化后的自动会话重解析也合并在同一候选状态与同一次落盘中，响应返回本次接受的 `bindingsAcceptedRev`；`apply`/`save-profile` 对用户提交严格校验上限（加载旧数据仍容错归一化），并在合并分支前后校验最终存储的通道数量/替换表不超过上限；state 写入必须在独立候选状态上执行 + 锁 + 重读 + 原子替换 + `.bak`，写盘成功后才替换内存并 bump revision；锁竞争/权限/IO 错误拒绝写入，不按年龄自动抢占锁（崩溃遗留锁人工确认后移除），释放校验 owner token；锁忙时会话 attach/pin 的持久化失败仍安装监听并用只读有效预设运行，子会话保留待继承标记并在后续按 only-if-unpinned 事务重试，不会把其他实例已写入的手动固定覆盖成自动 pin；读取须 stat 以感知外部修改；`state` 快照先完成异步捕获/工作区解析，再同步读取同一 state 与 revision。
- 捕获落盘超过预算只按 caps → 丢最老会话 → 清空文本降级，并在截断副本标注。

## 测试触点

- Host/引擎：`selftest.mjs` 覆盖 DSH 0.3 宿主形状（`connection.rpc.handle` 与错误 envelope、owner gate、工具 `getAll`/layer/included registry 定义、分组 prompt layers、complete section 捕获/影子与原文标记、`toolStep` 准入、技能影子来源）、严格服务访问（未 inject 属性抛错与 projection 回退）、前向工具 deny 与迟到工具捕获、上下文影子刷新与未知变量保护、persona、PTC 步骤快照、state 纯读/sync-selection、工作区/模型绑定与重解析、绑定基线冲突拒绝、绑定拖动/箭头、MCP 分组、Agent 预设来源、会话注入禁用与捕获、拒绝步骤捕获、未知 pre-step 注入、subagent 继承、catalog 归一化/预算、多实例共享、写盘失败回滚与锁失败拒绝、严格上限拒绝、v3/v4/v5→v6 迁移、旧根 id、显式 parentId、旧存储目录迁移、未来版本拒绝写回、`knownRev` unchanged、`apply` 批量写入，以及按宿主执行顺序的真实 scope 形状回归（模型/宿主预设切换第一步的工具与 complete 影子、手动预设切模型刷新、自层工具 guard 与未生效标记、空 declarations、PTC 根入口/SDK/拒绝 binding 三态、单会话影子不污染全局目录原文）。
- Client：`selftest.mjs` 内真实 effect/state（含嵌套组件 hook/effect 作用域）的客户端 smoke（页面加载、绑定表、分组全选、预设树同级/分支/整棵子树复制、删除父预设连删子树、分支继承与字符总量、通道筛选、开关草稿、保存期间继续编辑、抽屉目标删除保护、绑定基线提交、导出当前/导出全部与导入预设树、徽标菜单）。
- 运行：`npm run check`、`npm test`；修改版本需同步 `package.json`、`index.js`、README、CHANGELOG 并过 `check-manifest`。
