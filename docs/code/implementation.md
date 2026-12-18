# 代码级实现与不变量

## 源码地图

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半部：导出（`name`/`inject`/`version`）、常量与上限、状态读写/迁移/锁、预设树与绑定规范化、匹配与继承、systemPrompt/tools/skills/pre-step/session 监听、RPC 与直接路由、catalog/清单、任务调度 |
| `client.js` | Client 半部：左侧栏面板（目录/绑定/概览）、会话上下文页、徽标菜单、草稿管理、导入导出、拖拽排序、locale 字典 `__locales` |
| `selftest.mjs` | 离线自测：使用仓库根 `.test-home/`，覆盖 Host 逻辑与客户端 smoke |
| `scripts/check-manifest.mjs` | 发布检查：版本、exports/files、bundle patch、peer 规则、locale 键对齐、图标、screenshots、detail 路径 |
| `cordis.patch.yml`、`locale/*.json` | bundle patch 与中英文字典 |

## 必须保持的不变量

- state 只存格式版本 6（`STATE_VERSION`）、catalog 版本 1（`CATALOG_VERSION`）、导出 JSON 格式 1；只有落盘的 state/catalog 带版本号；版本高于当前插件时 state 只读。
- 预设解析顺序固定：会话手动选择 > 绑定表第一条匹配行 > 默认预设；手动固定会话不被绑定变更或 sync 改写；绑定行匹配两项都填优先、命中首行即停、无效优先级行仍参与匹配。
- 分支只保存 `own`；父级控制条目在分支只读并实时同步；persona 前后缀归分支自身；删除节点连删整棵子树且不提升分支为根；删除全部预设拒绝。
- 会话只存 profile id 与选择元数据，不复制预设正文（v1 旧快照迁移丢弃）；捕获正文只在 Host 侧保存并按需落盘，全局清单只保留 kind 与大小。
- 运行时上下文影子保留原 order/required/interpolate；未知 `{{变量}}` 保持字面量；直接写入的 `tool-registry`/`compaction checkpoint` 与装配重建的 `runtime-context` 不可由 `messages` 通道过滤。
- Host 兼容层必须同时支持 DSH 0.2 与 0.3：RPC 优先走 `connection.rpc.handle(RPC_PATH, handler)`（不能在 0.3 里经 traced service proxy 调用 `connection.admit`，它会要求插件注入 `connection.authentication`），无 `rpc.handle` 时才用 `webServer.register` 路由并复用 WebServer 传入的 peer 或回退 `admit`；工具列表优先 `getAll`，PTC/缺失时补注册层定义并兼容 `ToolRegistration`/直接 `ToolDefinition`；prompt sections 兼容 NamedEntries 与分组 `SectionRegistration[]`；步骤准入读取 `toolSet.view` 或 `toolStep.declarations`；技能影子带 `source: 'runtime'`。
- 捕获与扫描不得覆盖更新的捕获：pre-step 等待 `next()` 期间直接写入的消息按步骤暂存后合并；全局扫描只占全局槽。
- `apply` 一次锁 + 一次落盘，全部草稿/绑定一起提交；state 写入必须锁 + 重读 + 原子替换 + `.bak`；读取须 stat 以感知外部修改。
- 捕获落盘超过预算只按 caps → 丢最老会话 → 清空文本降级，并在截断副本标注。

## 测试触点

- Host/引擎：`selftest.mjs` 的 0.2/0.3 两种宿主形状（0.3 工具 `getAll`/层定义、分组 prompt layers、`toolStep` 准入、技能影子来源）、上下文影子刷新、persona、PTC、state 纯读/sync-selection、工作区/模型绑定与重解析、绑定拖动/箭头、MCP 分组、Agent 预设来源、会话注入禁用与捕获、未知 pre-step 注入、subagent 继承、catalog 归一化/预算、多实例共享、v3/v4/v5→v6 迁移、旧根 id、显式 parentId、旧存储目录迁移、未来版本拒绝写回、`knownRev` unchanged、`apply` 批量写入。
- Client：`selftest.mjs` 内真实 effect/state 的客户端 smoke（页面加载、绑定表、分组全选、预设树同级/分支/整棵子树复制、删除父预设连删子树、分支继承与字符总量、通道筛选、开关草稿、徽标菜单）。
- 运行：`npm run check`、`npm test`；修改版本需同步 `package.json`、`index.js`、README、CHANGELOG 并过 `check-manifest`。
