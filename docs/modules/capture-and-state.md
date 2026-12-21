# 捕获、状态与 RPC

## state 与 catalog

两份文件位于 `$DSH_HOME/storages/context-presets/`。各自的写入保障、可见内容与数据归属见[架构级说明](../architecture.md#数据归属与边界)。只有持久化文档带存储格式版本，RPC snapshot 和单次捕获不单独编号。

- `state.json` v6：`profiles`、`bindings`、`sessions`。会话记录 `profile`、`mode`、`provider`、`model`、`workspace`、`at` 等。分支是独立副本，保存完整通道配置；`parentId` 只表达树形层级。加载时以映射 key 为权威强制 `profile.id`；profile/session 映射使用安全映射，任意字符串 id（含 `auto` 和原型方法名）都可保存；label 不截断；成环的 `parentId` 边断开为根并记录告警。读取前后复核同一文件修订（路径、dev/ino、大小、mtime/ctime），并发替换时丢弃旧读取结果，不覆盖已提交状态；`state.json` 被删除后清除新的版本只读标记。
- 迁移：v1 丢弃会话预设快照，v2/v3 合并旧绑定并按现行顺序排列，v1–v3 的根不因 id 前缀被重挂；v4 由 id 约定补缺失的 `parentId`；v5 补 `messages`。未来版本和损坏文件的处理见[读取例外](../project.md#特殊场景)。
- `catalog.json` v1：`global` 和 `sessions`，完整保存当前进程已生成的全部会话捕获。两空格缩进，末尾换行；从盘读回标「重启前保存」。兼容的残缺条目归一化，格式损坏或版本不匹配视为无缓存。读取共享同一 in-flight Promise，完成前不标记 loaded；读取期间若新扫描已发布，旧磁盘内容不会覆盖新捕获。`sourcesReady` 建立前捕获按无预设来源归因，避免把宿主条目误标为当前 Agent 预设。
- 写缓存默认防抖 5000 ms（`DSH_CONTEXT_PRESETS_PERSIST_MS`，调用时读取）。写入完整捕获，不限制大小、不截短正文、不按会话数量裁剪；顶层 `truncated` 恒为 `false`。写失败路径清理 `.tmp-*` 临时文件并告警。`rescan` 共享同一扫描 Promise，并发调用等待本次结果而不是返回旧清单。
- 旧目录 `$DSH_HOME/context-presets/`：仅主文件不存在才尝试读取对应旧文件。确实从旧文件迁入、成功写成新副本且复核旧源未变（元数据与加载时文本一致），才将旧源改名为 `*.migrated`。主文件已存在时不清理并存的旧副本。

## 捕获细节

- [候选与准入](../architecture.md#扫描捕获与持久化流程)之间没有对应候选的步骤不更新旧捕获；抑制该步骤从 `step/start` 到 `step/end`、`turn/end` 或下一次成功准入。
- PTC 先取宿主 `selectBaseRoot(scope).declaredBy` / `bindings(scope, toolStep)` 的名称与定义快照；不可用时回退 `visibleServiceToolNames` / layer。会话计量使用 `sessionProjections.getProjections` 与 `tokenMeter.contextPressure`。捕获按会话保留候选/已准入步骤，不设 LRU 会话数上限。
- 会话 attach/pin 写入失败不阻止安装监听；有可用配置时继续只读应用。待继承子会话后续仅在仍未固定时重试，不覆盖其他实例已写入的手动选择。

## Host RPC 与权限

- `/context-presets-rpc` 经宿主 `connection.rpc.handle` 路由，遵守[项目权限边界](../project.md#数据与安全)。非 owner 返回 `context-presets/forbidden`；缺少路由时禁用面板并告警。
- `state` 不写会话选择，允许携带 `selection` 预览，无预览且 `knownRev` 命中可返回 `unchanged` 小包。`view: 'chip'` 不取捕获；完整快照带预设和绑定表。`rescan` 手动刷新清单；`entry-text` 取条目正文与来源。
- `sync-selection` 同步自动会话的模型选择；`set-session` 显式选择预设或恢复自动（`profile: null` 或空串表示自动）。锁忙、锁权限、锁 I/O、主写失败分别返回 `context-presets/lock-busy`、`lock-permission`、`lock-io`、`write-io`（均带 `context-presets/` 前缀）。展示与恢复见[会话与徽标](presets-and-bindings.md#会话与徽标)。
- `apply` 批量提交预设草稿与绑定表并重解析自动会话，均在同一候选中完成。`apply` 按 id upsert 每个提交的预设（旧客户端的 `createIds`/`updateIds`/`updateBases`/`bindingsBaseRev` 字段被忽略，不再整次拒绝），绑定表按最新提交生效。`apply`/`save-profile` 不再设数量、文本或 label 上限，profile id 接受任意非空字符串（含被占用的 `auto` 语义由 `profile: null` 区分）；`set-session`/`sync-selection`/`inherit-session` 的 session id 也只要求非空，并接受任意键名。绑定写入容错归一化：跳过非对象/空行/未知 profile，超长 workspace/model 原样保留，重复 workspace+model 保留，重复/非法/原型样式 id 自动补唯一 id。`inherit-session` 只在子会话尚无记录时复制父级，不覆盖已有选择。导入导出在 Client 处理 JSON，提交走 `apply`。

## 验证

`selftest.mjs` 的 `STATE SNAPSHOT RACE`、`CAPTURE REVISION RACE`、`MATERIALIZE RACE`、`RESCAN SHARED PROMISE`、`CONCURRENT CATALOG LOAD`、`UNSCANNED SOURCE ATTRIBUTION`、`CATALOG TEMP CLEANUP + TRUNCATION FLAG` 验证异步读取、扫描共享与缓存落盘；`MULTI INSTANCE` 验证 state 跨进程写入语义，不能据此推断 catalog 也合并。`TOLERANT BINDING WRITE`、`APPLY UPSERT OK`、`PROTOTYPE KEY SUPPORT OK`、`LONG LABEL + SESSION ID OK`、`APPLY PARENT ORDER + CYCLE`、`INHERIT SESSION NO OVERWRITE`、`STATE FREE KEYS + IDENTITY OK`、`STATE CYCLE LOAD GUARD`、`REFRESH STAMP INODE/CTIME OK`、`REFRESH COMMIT RACE`、`FUTURE VERSION DELETE RECOVERY` 覆盖本轮状态与 RPC 写入契约。其他场景见[流程与日志排查](../project.md#流程与日志排查)。
