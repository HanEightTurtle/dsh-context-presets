# 捕获、状态与 RPC

## 职责

本模块维护 state/catalog 数据格式与迁移、落盘预算与并发、Host RPC 协议、安装/发布元数据；预设/绑定语义见 [预设与绑定](presets-and-bindings.md)，条目与注入语义见 [条目与注入](entries-and-injections.md)。

## state 与 catalog

- `$DSH_HOME/storages/context-presets/state.json`：profiles / bindings / 会话覆盖（会话只存 profile id + mode/provider/model/workspace/at，不复制预设正文）；v6 为当前格式，v1–v5 加载时迁移（v1 丢弃整份快照，v2/v3 合并旧绑定并按“两项都填在前、只填一项在后”排序，v4 推导 `own`，v5 补 `messages` 排除通道，v1–v3 旧根即使 id 形如 `codex-2` 也保持为根）。
- `$DSH_HOME/storages/context-presets/catalog.json`：上次真正被面板看过的捕获 + 全局清单（格式 v1，保留最近 4 个会话；从盘读回的捕获标「重启前保存」）；2 空格缩进 + 结尾换行。
- 旧 `$DSH_HOME/context-presets/` 只在升级时读取一次；读到后写入新位置并改名 `*.migrated`（不删除）。
- 原子写 + `.bak`；写入前加文件锁并重新读盘，web 与桌面端共享同一份时不会互相覆盖；mutate 在独立候选状态上执行，写盘成功后替换内存并 bump revision，失败保留原内存/磁盘状态；锁竞争、锁权限和锁 IO 错误都拒绝写入（不降级为无锁写盘），锁文件不按年龄自动抢占（慢写入者可能超过任意阈值，多个抢锁者也存在删除新锁的竞态；崩溃遗留锁需确认无 DSH 实例写入后手动移除），释放时校验本次写入的 owner token；每次读取 stat 以看到另一实例改动；state 解析失败保持只读、不自动迁移或写回默认值；state 版本高于当前插件拒绝加载与写回。会话 attach/pin 的持久化失败不阻止安装 pre-step/session 监听和用只读有效预设继续过滤/应用（例如锁暂时忙时的继承子会话按父级只读预设运行）。
- 捕获按需生成：瀑布只暂存候选对象（不测量、不序列化、不写盘），PTC 会话优先通过宿主 `selectBaseRoot(scope).declaredBy`/`bindings(scope, toolStep)` 读取当步固定 bindings，保存名称与工具定义快照（无该接口时退回 `visibleServiceToolNames`/layer 定义）；宿主进入 `agent/pre-step` 准入后的 `step/start` 才确认候选，拒绝/取消/空决策/组装失败/`turn/end` 或 agent 释放时丢弃候选与步骤消息缓冲并保留上次准入捕获；没有对应候选的 pre-step 不会把消息混入旧捕获，并从 `step/start` 到 `step/end`/`turn/end` 抑制该步骤的会话事件观察；面板请求时才生成行并读取宿主实测计数（上下文/窗口字节来自 `sessionProjections.getProjections` 与 `tokenMeter.contextPressure`）；异步生成期间若已完成更新的已准入步骤则丢弃旧结果并改为生成当前步骤，绝不把旧捕获写回 `built`/catalog；只有打开过面板的捕获才落盘，写入经 debounce（`DSH_CONTEXT_PRESETS_PERSIST_MS`，默认 5000ms）；超过 900k 字节先一档 caps 截断行文本，仍超则丢最老会话，最后清空文本；截断副本标「已截断」。
- 全局清单：启动 1.5s 后自动构建一次；面板请求时若清单超过 30s 重扫，也可手动“重新扫描”；扫描只占全局槽，不覆盖会话捕获；全局清单优先保留真实技能、忽略禁用技能影子，但会话捕获仍可能看到影子。

## Host RPC 与权限

- RPC 前缀 `/context-presets-rpc`；只走 Host 公开的 `connection.rpc.handle` 通道，由宿主统一鉴权、解析 envelope 和挂载 WebServer 路由；handler 只接受 owner peer，其他 principal 返回 `context-presets/forbidden`；没有该入口时禁用面板并告警；`connection`/`webServer` 不进入 Host 顶层 inject，只在 `ctx.inject(['connection', 'webServer'])` 中注册，避免 connection 先于 webServer 就绪时路由注册失败。
- 方法：`state` 纯读（可带 selection 预览，可带 `knownRev` 返回仅含 `rev` 的 `unchanged` 小包；snapshot 带 `bindingsRev` 绑定表基线摘要），先完成工作区解析，再获取与捕获版本配对的捕获（若延迟期间已准入更新步骤则重建/返回新捕获），最后同步读取同一份 state 并计算 revision、默认预设与绑定解析，避免 await 期间其他写入使旧 state/旧捕获配新 revision；`sync-selection` 按工作区/模型重新解析并改写当前会话预设 id；`apply` 一次写入多个预设草稿与绑定表（一次锁 + 一次落盘），绑定变化后在同一候选状态内立即重解析自动会话，并在响应里返回本次接受的 `bindingsAcceptedRev`；带绑定的提交必须携带 `bindingsBaseRev`，与当前表摘要不一致时整次拒绝，避免多面板整表覆盖；`apply`/`save-profile` 严格校验提交的预设数量与文本上限并在合并分支前后校验最终通道上限，超限整体拒绝（加载旧数据仍由 `normalizeProfile` 容错归一化）。
- 浏览器只通过 RPC 读写 state/catalog；导入导出在客户端完成 JSON 序列化/解析，由 `apply` 统一落盘。

## 安装、版本与发布

- 版本：`package.json` 的 `version` 与 `index.js` 的 `export const version` 一致；`check-manifest` 校验版本、exports/files 目标、bundle patch、`@deepseek-ai/*` 仅 peer、locale 对齐与 `t()` 键、SVG/PNG 图标、可选 `screenshots.json`、文档 detail 路径。
- 安装：`dsh plugin --profile web add file:<本目录>` 或按版本 `dsh plugin --profile web add dsh-context-presets@<version>`；也可在 Plugins 页选择本地目录，或覆盖 profile 下包文件后重启。插件通过 profile 的 `link:` 依赖加载时改完需重启 DSH。
- 发布：`npm run check`/`npm test` → 版本与文档同步 → 推送 `main` → tag `vX.Y.Z` 触发 `.github/workflows/publish.yml`（校验 tag 与版本一致、版本未发布，npm trusted publishing OIDC + provenance）；`preversion`/`prepublishOnly` 重跑检查。

## 验证

- `selftest.mjs` 覆盖 state 纯读与 `sync-selection`、`knownRev` unchanged、`apply` 批量写入与 `bindingsBaseRev` 冲突拒绝、超限严格拒绝、写盘失败回滚、锁占用/权限失败拒绝与锁归属、多实例共享 state、坏数据归一化、v3/v4/v5→v6 迁移、未来版本拒绝写回、旧存储目录迁移、catalog 预算与 on-demand 捕获、候选/准入捕获与 reject 丢弃、owner-only RPC、client smoke。
- `scripts/check-manifest.mjs` 覆盖版本/元数据/图标/locale；修改格式或发布流程时同步本文、[README.md](../../README.md) 与测试。
