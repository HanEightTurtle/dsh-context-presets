# 项目级说明

## 项目定位

`dsh-context-presets` 是 DeepSeek Harness（DSH）的插件，提供按会话、工作区、模型解析的上下文预设，以及常驻的「上下文目录」面板：

- 统一列出系统提示段落、运行时上下文、工具、技能和会话中注入，逐条启用/禁用，段落与上下文可逐条改写（工具只开关）。
- 工作区与模型共用一张从上到下匹配的绑定表；预设以显式父子树组织，分支继承父级配置并只保存自己的增量。
- 会话只持久化预设 id，步骤执行时再解析实际内容；捕获按需生成并落盘，用于面板和只读会话视图。

插件在 Host 侧接管 system-prompt/上下文/工具/注入的组装过滤，并在 Client 侧注册左侧栏面板、会话页签“上下文”和输入框预设徽标。

## 当前状态与宿主基线

- 插件版本：`0.8.0`（`package.json` 与 `index.js` 的 `export const version` 必须一致）。
- 宿主基线：`@deepseek-ai/dsh` `>=0.3.0-rc.3 <0.4.0-0`（optional peer，以当前 DSH 0.3.0-rc.3 为起点，不再兼容 0.2.x）；`react` / `react-dom` `^19.3.1` 为 optional peer；`dsh.client.immediately = true`，注入 connection、locale、ui-conversation、ui-model-selection。Host 侧只使用 DSH 0.3 API：tools 的 `getAll`/layer 直接 `ToolDefinition`（含 `AgentToolRegistry` 等 included registry）、systemPrompt 的分组 `Map<string, SectionRegistration[]>` 与 complete section、步骤准入的 `toolStep.declarations`、`sessionProjections.getProjections`、按 agent scope 派发的 `session/event`；Host 导出 `inject` 只用 `tools`/`systemPrompt`，面板 RPC 通过 `ctx.inject(['connection', 'webServer'])` 走 `connection.rpc.handle` 并只接受 owner peer。
- 包形态：标准 DSH bundle（`dsh.bundle.patch` 指向 `./cordis.patch.yml`），包含 `locale/*.json`、`icon.svg`、`icon-180.png`；`scripts/check-manifest.mjs` 校验版本/文件/元数据/图标/locale 对齐。
- 持久化：state 格式 v6、catalog 格式 v1、预设导出 `kind: dsh-context-presets/profile` 格式 v1（单预设）/ v2（预设及其分支树）；state 版本高于当前插件时拒绝加载与写回；写入在独立候选状态上执行，持久化成功后替换内存并更新 revision；文件锁竞争/权限/IO 失败拒绝写入并校验释放归属，不按年龄自动抢占锁（崩溃遗留锁人工确认后移除）。

## 范围与约束

### 功能边界

- 条目只有「启用/排除」两种状态，没有 `only` 模式；技能按名禁用通过注册同名不可调用影子技能实现（带 `source: 'runtime'`），工具 schema 只能开关不能改写；工具禁用通过 `tools.restrict({ deny })` 实现，预设的完整 deny 列表（含 apply 后才出现的 included registry/MCP 工具）直接传入，保留的 PTC 程序入口 `run_code` 不传给 restrict；当前 agent 自身 scope 注册/include 的工具不受 restrict 影响，以 agent scope `tools.guard` 拦截执行并在捕获标「开关未生效」。
- 模型切换与宿主 `agent-preset/selected` 切换在事件同步阶段通过 agent scope 直接服务应用工具限制/guard、complete 与上下文影子、技能影子及快照，保证切换后的第一步即使用新预设；手动固定预设切换模型时保持预设 id 不变，但仍同步重建依赖当前模型变量的 complete 与上下文影子；complete/上下文影子按 scope 识别，单个会话影子不影响全局清单原文。
- 系统提示段落禁用/改写通过 waterfall 的「空文本撤回」生效；宿主 preset 使用 `complete: true` 提示时，改动通过 agent scope 的同名 section 影子生效，会话捕获只列实际生效的 complete 段落并保留影子改写前的原文与「已改写」标记。
- 会话中注入通过 `agent/pre-step` 决策过滤可抑制的注入，直接写入会话的 `tool-registry`、`compaction checkpoint`、由装配重建的 `runtime-context` 及段落/上下文派生的 `system/message` 不在禁用覆盖范围内（`runtime-context` 由运行时上下文条目的开关/改写控制）。
- 不估算 token：行大小、分组总量、概览都是字符数；真实 token 只来自宿主实测。
- 全局清单扫描启动 1.5s 后自动执行，面板请求时清单超过 30s 重扫；只保留进程能看到的 live agent/session/workspace 与已落盘捕获。
- 分支只保存自己的 `own` 增量；父级已启用/改写的条目由父级控制并同步，分支只能启用或改写父级未启用的条目；persona 前后缀属于分支自身。
- 绑定表上限 400 行（加载外来文档硬上限 1000 行），配置/会话/预设均有显式数量与文本上限；`apply`/`save-profile` 对用户提交严格校验、超限整体拒绝，加载旧数据仍按容错规则归一化；绑定表提交携带基线摘要，过期整表提交拒绝。
- 所有用户改写文本（普通段落、运行时上下文、complete section、persona）都先按当前 scope 解析已知变量、未知/非法占位符保留字面量，并关闭宿主二次插值；捕获只记录本步骤实际准入的内容，拒绝/空组装/失败步骤不覆盖上次准入捕获。

### 数据与安全

- 不提交真实 state/catalog、会话内容、DSH profile 或凭据；测试使用隔离目录，不触碰真实 `$DSH_HOME` 状态。
- state/catalog 原子写 + `.bak`、写入前加文件锁并重新读盘；文件权限为私有（目录 700、文件 600）由写入路径创建，不通过公开接口暴露会话正文。
- 全局清单只保存 kind 和大小，不保存各会话正文；捕获按需生成，超 900k 字节时按 caps → 丢最老会话 → 清空文本降级。
- 不修改宿主 Session 日志内容；会话预设引用和绑定更新通过 RPC/落盘完成，未知或未来版本的 state 拒绝写回。
- 读取捕获和 RPC snapshot 不各自带版本字段；只有真正落盘的 state/catalog 带格式版本。

### 仓库与文档约定

- `docs/` 只记录已落地的项目现状和知识点；入口与层级见 [docs/README.md](README.md)。低层文档引用高层约束，不重复抄写。
- 临时脚本、草稿和检查放在不入 Git 的 `temp/<会话 ID 或标题>/`；正式构建、测试和运行不依赖 `temp/`。
- 本机 DSH profile、宿主路径和跨项目维护说明放在 `AGENTS.md` 与 `.local/`，均不入 Git。
- 修改代码、配置、数据格式或宿主 peer 范围时同步更新对应层级文档与回归测试。

## 流程与问题复核

项目流程分为通用流程（主干）、特殊场景（枝干）和问题桶。通用流程覆盖绝大多数场景；特殊场景只写触发条件、相对通用流程增删或替换的步骤、回到通用流程的位置和验证方法；通用流程和已知特殊场景都解释不了的现象进入问题桶，由维护 agent 定期复核。

### 通用流程

1. **修改与验证。** 改动前确认约束所属层级和受影响的 DSH 协议/组装 seam；同步更新文档与测试。本地运行 `npm run check`（语法 + manifest/版本/locale/图标检查）和 `npm test`（离线 selftest，使用仓库根 `.test-home/` 隔离目录，不触碰真实 state）。
2. **版本与发布。** 版本变化时同步 `package.json`、`index.js` 的 `export const version`、README 当前版本/发布说明、`CHANGELOG.md`；`preversion`/`prepublishOnly` 会重跑检查与测试。发布经 tag 触发的 `.github/workflows/publish.yml` 走 npm trusted publishing（OIDC，带 provenance）。
3. **问题处理。** 现有流程可解释的现象按模块规则处理；无法解释时保留状态文件和面板日志，记录脱敏现象与证据到问题桶，不猜测性改写 state。修复后补 selftest、更新文档，并在原记录写明验证与关闭依据。

### 特殊场景

| 触发条件 | 相对通用流程的步骤差异 | 回到主流程与验证 |
| --- | --- | --- |
| 旧版本 state（v1–v5）或旧存储目录 | 加载时迁移到 v6：丢弃 v1 会话快照、合并 v2/v3 绑定并排序、v4 推导 `own`、v5 补 `messages`、显式 `parentId` 保留旧根；旧的 `$DSH_HOME/context-presets/` 只读迁移一次并改名为 `*.migrated` | 回到通用流程；用 `selftest.mjs` 的迁移、旧根 id、显式 `parentId`、旧存储目录用例验证 |
| state 版本高于当前插件或读取/解析失败 | 拒绝加载与写回，只保持只读默认状态；不自动降级覆盖、不写默认值；catalog 版本不匹配按无缓存重扫 | 保留原文件，升级到匹配插件版本或人工修复后回到通用流程；用 `selftest.mjs` 未来版本拒绝写回、坏数据用例验证 |
| 预设树删除父节点或新增分支 | 删除父预设连同整棵子树；指向被删预设的绑定回落默认预设、会话引用清理；若删除会清空全部预设则拒绝；新增分支带草稿祖先链 | 回到通用流程；用 `selftest.mjs` 预设树同级/分支/整棵子树复制与删除用例验证 |
| 绑定表超限或存在被更宽行覆盖的行 | 普通编辑超限报错不截断；手写/外来文档加载最多 1000 行便于导出；被上面更宽或相同行覆盖的行标「优先级无效」但仍按行顺序参与匹配 | 回到通用流程；用 `selftest.mjs` 绑定上限、优先级无效、重解析用例验证 |
| 会话注入捕获发生在 pre-step 等待期间 | 暂存直接写入消息，待 `next()` 决策落定后合并，不被捕获覆盖；未知第三方 pre-step 注入按可开关处理 | 回到通用流程；用 `selftest.mjs` 会话捕获合并与未知注入用例验证 |
| 捕获落盘预算不足或 catalog 损坏 | 先一档 caps 截断文本，仍超则丢最老会话，最后清空文本；截断副本标「已截断」；损坏 catalog 归一化处理，重启读回标「重启前保存」 | 回到通用流程；用 `selftest.mjs` catalog 坏数据归一化、截止落盘预算用例验证 |

### 问题桶与复核

问题桶记录通用流程和特殊场景以外的未知场景，以及证据不足待裁决的事项。本机问题桶为 `.local/issues.md`，不纳入 Git。

1. 合并同类记录，写明首次/最近日期、可确认次数、影响、脱敏证据、状态、下次复核日期和结论；无法确认次数时标注未知，同一事件不重复累计。
2. 每次可写的维护任务开始前按 `AGENTS.md` 检查复核日期；距上次满 7 天后的首次维护复核全部开放项，同类复发或明显影响可用性时提前复核。只读任务只报告发现，不改记录；复核不扩大操作授权。
3. 每条开放项逐条回答下方两问并写入取舍依据；可复现的通用缺陷修正通用流程，有明确触发条件的补特殊场景并加回归测试，证据不足的保留观察并写明下次要核实什么，已解决或不再适用的写明关闭依据。
4. 更新后记录复核日期与结论；未复核条目不得标为已处理。没有后台定时任务。

### 两问评估

维护每条通用流程、特殊场景和问题桶条目时，都问同样两个问题：

1. 如果这次没有发生例外，普通用户为那个例外多付了什么？
2. 这项工作等到出现迹象再做，还来得及吗？

答不清多付的成本和时效取舍时，不增加步骤或分支，先保留观察或记入问题桶。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `index.js` | Host 半部：RPC、状态读写、预设解析、组装过滤、会话捕获与扫描 |
| `client.js` | Client 半部：左侧栏目录面板、预设树/绑定表 UI、会话上下文页与徽标 |
| `scripts/check-manifest.mjs`、`selftest.mjs` | 发布检查与离线自测套件 |
| `locale/`、`icon.svg`、`icon-180.png`、`cordis.patch.yml` | 插件元数据、图标与 bundle patch |
| `docs/` | 当前状态与知识文档，入口见 [docs/README.md](README.md) |
| `temp/`、`AGENTS.md`、`.local/` | 不入 Git 的临时资料、本机维护与问题桶 |
