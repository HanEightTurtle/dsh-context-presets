# 代码级实现与不变量

## 源码地图

| 文件 | 定位入口 |
| --- | --- |
| `index.js` | `apply` 注册 Host 监听和 RPC；`Store` 管理状态；`createCaptureStore` 维护候选、清单与缓存；`handleRpc` 分派面板请求 |
| `client.js` | `ContextPresetsPage`、`DockChip`、`mergeSessionRows`、`__locales`；绑定与预设树交互见[模块说明](../modules/presets-and-bindings.md) |
| `selftest.mjs` | `.test-home/` 隔离的 Host 用例及 Client 交互回归 |
| `scripts/check-manifest.mjs` | 检查导出、files 与运行时资源打包覆盖、`cordis.patch.yml`、peer、`locale/*.json` 元数据与可选 detail 路径、`t()`/`tr()` 字面量/动态前缀/三元键、图标与可选截图 |

## 必须保持的不变量

- **宿主服务**：顶层 `inject` 仅声明 `tools`、`systemPrompt`，可选服务通过 `ctx.get()` 读取。RPC 由 `ctx.inject(['connection', 'webServer'])` 等两者就绪才挂载，避免连接先就绪时注册失败。宿主版本与发布入口见[项目级说明](../project.md#当前状态与宿主基线)。
- **选择与编辑**：`bindingFor`、`resolveFor`、`effectiveProfile` 承接[解析与分支副本](../architecture.md#预设解析与生效流程)；分支直接使用自身完整配置，不再合并父级。`syncPinnedFlag` 复核 `isPinned`，预设删除或会话被清理时不能再信旧的 `entry.pinned`。客户端只接受不旧于当前 `rev` 的快照，合并中的状态读取共享同一 in-flight Promise；本地草稿在刷新、保存冲突和目标删除后保留并按 id upsert，`discardBindings` 只重置绑定草稿，预设树遍历带 visited 防环。
- **作用域**：`applyDirectCritical` 处理同步部分，`applyScopedBody` 负责异步回退。直接服务只有 tools/systemPrompt 而 skills 仅通过注入提供时，`applyDirectScoped` 走 skills-only fiber 回退，技能发现成功后才清 `pendingSkillDiscovery`；complete/tool/skill 影子注册或发现失败不提交签名，下一次 apply 重试。`applyContexts` 的 `contextPlan.signature` 表示目标，不代表全部成功；`retry` 持有待补操作。`releaseContext` 使旧计划失效并释放直接句柄或注入 fiber。切换宿主预设时要释放旧句柄/fiber 并使依赖旧 scope 的签名失效。见[切换时序](../architecture.md#预设解析与生效流程)。
- **宿主形状**：prompt sections 是分组的 `Map<string, SectionRegistration[]>`；工具 `getAll`、layer 与 included registry 提供直接 `ToolDefinition`。`toolStep.declarations` 为空数组是已知空集合，不能退回诊断组装的 `null`。`mergePromptLayer` 按作用域识别影子，后来的非空原文可替换空占位。通道语义见[条目与注入](../modules/entries-and-injections.md)。
- **捕获**：`beginStep` 先于 `next()`；`commitStep` 与 `discardStep` 都清理步骤缓冲。`materialize` 等待 `skills.list()` 后复核 `staged`，新步骤出现时当前 attempt 绑定到新 entry 的 `building` 供并发调用共享，不得让旧任务覆盖 `built`；技能缓存键包含会话、宿主预设、cwd 与步骤序号，技能请求按同一键去重。`snapshot` 先等工作区，再取 `forSessionWithRevision`，最后同步读取同一份 state 和 revision，不在其间插入 `await`。
- **存储**：`STATE_VERSION` / `CATALOG_VERSION` 与[文件格式](../modules/capture-and-state.md#state-与-catalog)对应。`Store.mutate` 的候选只有 `persist` 成功才可发布；`refresh` 读取前后复核文件修订（dev/ino/size/mtime/ctime），复核失败时丢弃旧读取结果，不能覆盖已提交状态；profile/session 映射使用 null-prototype 安全映射并只查询自有属性，因此任意键名都可保存。`boundedCatalog` 完整序列化全部已生成捕获，不按大小截断。不要把缓存的裁剪逻辑放进 state 写事务。

## 运行时日志

沿用[未知场景处理](../project.md#未知场景)。`logFailure(scene, context, error, options)` 经 `console.warn` 输出 `[context-presets]` 和阶段；`logValue` 对普通值截取 120 字符，`logErrorDetails` 限制错误消息及栈帧，整行按 700 字符截断，加省略号。截断不是脱敏；宿主服务错误经 `{ redact: true }` 只记录 `code`/`name`/`messageLength`，不转发原始消息或栈。敏感来源不得直接传入错误对象。

| 场景 | 可用于定位的字段或行为 |
| --- | --- |
| `state JSON parse failed` | 仅文件路径、固定类型及解析器提供的数字位置（可缺），不转发含输入片段的消息和栈 |
| `context shadow failed` | `session`、`profile`、`scope`、`stage`、可用的 `context` 名称；不转发 provider 原文。仅精确的同层重名诊断作已知冲突 |
| `state lock failed` / `state persist failed` | `foldError` 提供 RPC 方法、可用的会话 id、文件路径、受控错误码与可用的数字 errno；锁忙作为预期拒绝，不为每次 RPC 竞争告警 |
| 挂接、继承、解析、切换与过滤 | `sessionLogContext` 按可用字段提供 `session`、`profile`、`preset`、`model`、`provider`；继承失败补 `parent` |
| 可选服务缺失、首次无文件、catalog 无效或版本不符 | 按模块回退，不把预期缺失当作未知故障 |

## 测试触点

- `selftest.mjs` 的 `STORAGE PARSE LOG PRIVACY` 用虚构哨兵核对主文件、旧文件和缓存；`TOLERANT BINDING WRITE`、`APPLY UPSERT OK`、`PROTOTYPE KEY SUPPORT OK`、`LONG LABEL + SESSION ID OK`、`STATE FREE KEYS + IDENTITY OK`、`REFRESH STAMP INODE/CTIME OK`、`REFRESH COMMIT RACE` 覆盖状态写入约定；`CONTEXT SHADOW FAILURE + RETRY` 覆盖直接与注入两路；`CHIP WRITE FEEDBACK + SYNC RETRY`、`CLIENT PROFILE DRAFT UPSERT OK`、`CLIENT BINDING DISCARD OK`、`SESSION VIEW ROWS + RESET OK`、`CLIENT OVERVIEW + A11Y + CYCLE OK`、`CLIENT STALE STATE + LOAD DEDUPE OK`、`CLIENT NOTICE TIMER OK`、`CLIENT CHIP MENU KEYBOARD + DISABLED OK` 检查客户端草稿保留、状态顺序、交互与可访问性回归。
- `DIRECT MODEL SWITCH`、`DIRECT HOST PRESET SWITCH`、`DIRECT EMPTY ADMISSION`、`DIRECT PTC SNAPSHOT`、`DIRECT CATALOG SHADOW ISOLATION`、`COMPLETE SUFFIX OK`、`COMPLETE NON-PERSONA WRAPPING OK`、`MIXED HOST SKILL FALLBACK + RETRY OK`、`COMPLETE SHADOW RETRY OK`、`TOOL RESTRICTION RETRY OK`、`MANUAL FALSE-DIRECT FALLBACK OK`、`SKILLS CACHE SCOPE + STEP PRESET OWNER OK`、`PTC EMPTY ADMISSION OK` 按宿主顺序验证作用域、重试与步骤快照。完整验证流程见[项目级说明](../project.md#通用流程)。
