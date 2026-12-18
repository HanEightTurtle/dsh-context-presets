# 架构级说明

## Host 与 Client 的边界

插件是标准 DSH bundle，分两半：

- **Host 半部**（`index.js`）监听 `system-prompt/assemble`、`tools`、`skills` 和 `agent/pre-step` 等组装路径，按会话解析预设并应用条目开关/改写；通过宿主 `connection.rpc.handle`（owner-only）提供 `/context-presets-rpc` 给面板；按需生成会话捕获并扫描全局清单；负责 state/catalog 落盘和迁移。
- **Client 半部**（`client.js`）注册左侧栏全局面板、会话页签“上下文”只读视图和输入框预设徽标；通过 Host RPC 读取状态/清单/捕获并提交应用，浏览器侧只保存草稿和当前 UI 状态。

DSH 拥有 agent、session、workspace、工具注册表、技能目录和模型选择；插件不改 Session 日志结构，只根据组装结果和事件生成自己的捕获与目录。

## 预设解析与生效流程

1. **解析预设**：每个会话按“手动选择 > 绑定表第一条匹配行 > 默认预设”解析预设 id；手动固定会话优先，自动会话在每次步骤前重新解析，绑定表变更后立即重解析能定位工作区的自动会话。
2. **绑定匹配**：工作区按绝对路径精确匹配（归一 realpath、分隔符、末尾斜杠、Windows 大小写）；模型与 provider 无关，支持 `*` 与前缀通配；两项都填的行更具体并自动排前，命中第一行即停止，被上面更宽/相同行覆盖的行标记为优先级无效。
3. **组装过滤**：在 system-prompt/assemble 等组装路径按当前预设过滤 section、context、tool、skill；被禁用的 section 以空文本撤回，complete section 通过 agent scope 同名 section 影子控制；运行时上下文通过 agent scope 注册同名 provider 影子实现禁用/改写并保留 order/required，用户改写文本先解析已知变量并固定 `interpolate: false`；技能禁用注册同名不可调用影子；persona 前后缀替换 deployment:persona-prefix/suffix 并插值已知变量；所有用户改写（含普通段落/上下文/complete section）保留未知 `{{...}}` 字面量，避免宿主 renderPrompt 失败；工具限制保留 `run_code`。工具限制除 `restrict({ deny })` 外，还在 agent scope 安装 `tools.guard` 拦截绕过 restrict 的自层工具，并以 `ineffective` 标记请求里仍然发送而被 guard 拦截的工具。
4. **会话注入过滤**：以 `prepend` 监听 `agent/pre-step`，等待 `next()` 返回完整决策后按 `kind` 过滤可抑制的注入；agent scope 监听 `session/event` 观察直接写入消息、model/selection 与宿主 agent-preset/selected；profile 的 `messages` 排除通道不保留被过滤消息进入会话，并在捕获里标为禁用。
5. **切换时序**：宿主在 waterfall 与 pre-step 之前捕获 ToolStep 并还原 complete section，因此模型切换与宿主预设切换在事件同步阶段通过 agent scope 直接服务同步应用工具限制/guard、complete 与上下文影子、技能影子及快照（随后异步 repin/落盘），保证切换后的第一步即使用新预设；手动固定预设切模型时不改预设 id，但仍同步刷新依赖模型变量的 complete/上下文影子；宿主预设切换会强制重建依赖宿主 scope 的快照；上下文影子签名在存在改写时包含变量快照，模型切换同样触发重建。
6. **分支继承**：分支配置由父级控制的条目与自身 `own` 增量组成；父级启用/改写实时同步到分支，分支只能启用或改写父级未启用的条目；persona 前后缀属于分支自身。

## 扫描、捕获与持久化流程

- **全局清单**：启动 1.5s 后构建一次，面板请求时若超过 30s 重扫；来源包括全局 system-prompt 层、所有 live agent 组装、live/注册 workspace 技能、已落盘捕获技能并集、已注册 layer（含无 live agent 的 preset scope）与 included tool registries；宿主暴露 `agentPresets` 时用 `compositionInventory`/`acquireScope` 归属到 Agent 预设来源；本插件安装的 session 级 shadow 不进入全局清单且按 scope 识别，单个会话影子不会删除全局/其他会话的同名原文；只保留 kind 与大小，不保存各会话正文。
- **会话捕获**：瀑布只暂存当前步骤候选对象（不测量、不序列化、不写盘），PTC 会话同时固化当步 SDK 可见名称集合；宿主在 `agent/pre-step` 决策后追加 `step/start` 时才把候选确认为已准入捕获，拒绝/取消/失败步骤丢弃候选并保留上次准入捕获；面板请求时才生成行并读取宿主实测计数；只有打开过面板的捕获才落盘，写入经 debounce 且受 900k 预算降级控制；全局清单只保存 kind/大小，捕获可含会话内容但只写本地 state 目录。
- **持久化**：state.json 保存 profiles/bindings/会话覆盖（每会话只存 profile id 与选择元数据），catalog.json 保存最近 4 个会话捕获与全局清单；写入使用一次锁 + 重新读盘 + 独立候选状态 + 原子替换 + `.bak`，写盘成功后替换内存并 bump revision；锁竞争/权限/IO 失败直接拒绝写入，不自动按年龄抢占锁（崩溃遗留锁人工确认后移除），释放时校验锁 token 归属；读取会 stat 以看到其他实例改动；旧存储目录只读迁移一次并改名 `*.migrated`。

## 组件与模块划分

| 组件 | 源码入口 | 职责 |
| --- | --- | --- |
| Host 入口与 RPC | `index.js` | 导出、服务注入、system-prompt/tools/skills/pre-step/session 监听、RPC 路由、状态读写与迁移 |
| 预设/绑定引擎 | `index.js` | 预设树规范化、绑定归一与匹配、继承/own 推导、会话解析与 sync |
| 组装过滤 | `index.js` | section/context/tool/skill 过滤、上下文影子、技能影子、persona 替换 |
| 捕获与扫描 | `index.js` | 全局清单、按需捕获、预算降级、catalog 读写 |
| Client 面板与交互 | `client.js` | 目录/绑定/概览页签、会话上下文页、徽标、草稿、导入导出、拖拽排序 |
| 检查与自测 | `scripts/check-manifest.mjs`、`selftest.mjs` | manifest/版本/元数据/图标/locale 检查与离线回归 |

## 数据归属与边界

- state/catalog 只位于 `$DSH_HOME/storages/context-presets/`（旧位置 `$DSH_HOME/context-presets/` 只读迁移）；`DSH_CONTEXT_PRESETS_PERSIST_MS` 可调 debounce（selftest 设 30ms）。
- 状态写入失败保持当前内存/只读状态，不自动回写默认值；未来版本 state 只读；文件锁失败不降级为无锁写入；catalog 损坏不阻塞插件，按无缓存重扫。
- 浏览器侧不保存长期会话正文；捕获正文只由 Host 持有并在面板请求时返回；导入 JSON 只接受本项目导出格式，不执行任意代码。

## 跨模块设计选择

- **会话存 id，不存快照**：减少磁盘放大并让预设修改可即时生效，代价是预设修改可能使 prompt cache 前缀失效。
- **分支存增量**：父级控制条目实时同步，避免分支与父级配置漂移；分支只拥有 `own` 增量与 persona 前后缀。
- **按需捕获与预算降级**：未打开面板的步骤不测量、不序列化、不写盘；超预算按顺序降级保证面板仍可用。
- **只依赖当前 DSH 0.3 宿主 API，缺失时优雅退化**：Host 不把 `connection`/`webServer` 放进顶层 inject，只在 `ctx.inject(['connection', 'webServer'])` 中注册 `connection.rpc.handle` 并校验 owner peer（`rpc.handle` 需要两者同时就绪才能挂载路由），没有该入口时禁用面板并告警；Host 直接使用 DSH 0.3 的工具/提示层形状（`getAll` 与注册 layer/include 的直接 `ToolDefinition`、分组 prompt sections 与 complete section、`toolStep.declarations`）、`sessionProjections.getProjections`、agent-scoped `session/event` 与 agent scope 的 `ctx.get()` 直接服务代理；无 `agentPresets` 时按命名约定推断来源；无 systemPrompt layers 时退化为只对 optional 上下文生效；来源归属无法判断时默认显示 DSH 自带；缺少 agent scope 直接服务时退回原有异步 fiber 路径。
