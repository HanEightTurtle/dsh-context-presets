# 项目文档

`docs/` 记录当前已落地的插件状态和可复用的知识，不包含本机 profile 路径、临时调查或历史过程。先按层级判断内容归属；同一约束只在能决定它的最高层写一次，低层文档用链接引用。

| 层级 | 文档 | 记录内容 | 不重复记录 |
| --- | --- | --- | --- |
| 项目级 | [project.md](project.md) | 项目定位、当前版本与宿主基线、范围/已知边界、数据与仓库约定、流程与日志排查 | 模块字段细节、函数级实现 |
| 架构级 | [architecture.md](architecture.md) | Host 与 Client 边界、预设解析与分支副本、捕获/扫描数据流、持久化归属 | 单条 UI 交互、源码行级流程 |
| 模块级 | [modules/presets-and-bindings.md](modules/presets-and-bindings.md) · [modules/entries-and-injections.md](modules/entries-and-injections.md) · [modules/capture-and-state.md](modules/capture-and-state.md) | 预设/绑定/分支副本、条目通道与会话注入、捕获与状态/RPC 的职责、接口、失败语义和验证方式 | 上层已声明的约束 |
| 代码级 | [code/implementation.md](code/implementation.md) | 源码地图、关键不变量、边界分支、测试触点 | 上层约束的复述 |

低层文档需要落到源码符号或触点时，保留精确符号、参数和源码位置，但通用语义用链接指回能决定它的最高层文档，不复制条文。

临时资料与本机维护的归属见[仓库与文档约定](project.md#仓库与文档约定)。

## 主题索引

| 主题 | 入口 |
| --- | --- |
| 项目范围、版本基线、已知边界、文档约定 | [project.md](project.md) |
| 通用流程、特殊场景、日志排查与两问 | [流程与日志排查](project.md#流程与日志排查) |
| 插件与 DSH 边界、解析/分支副本/捕获/扫描流程 | [architecture.md](architecture.md) |
| 预设树、绑定表、草稿与应用、分享导入、分支副本 | [modules/presets-and-bindings.md](modules/presets-and-bindings.md) |
| 条目目录、通道、开关/改写、会话注入、全局清单、会话上下文页 | [modules/entries-and-injections.md](modules/entries-and-injections.md) |
| state/catalog 格式、迁移、RPC、持久化预算 | [modules/capture-and-state.md](modules/capture-and-state.md) |
| 源码地图、不变量、测试入口 | [code/implementation.md](code/implementation.md) |
| 完整界面说明、配置与发布流程 | [README.md](../README.md) |

## 文档核对

- 修改版本、manifest、插件列表元数据或发布流程时，同步 [project.md](project.md#当前状态与宿主基线)、[README.md](../README.md) 和 `scripts/check-manifest.mjs` 对应断言。
- 修改绑定匹配或分支副本时核对[架构规则](architecture.md#预设解析与生效流程)；修改预设树或草稿交互时核对[预设模块](modules/presets-and-bindings.md)，同步 `selftest.mjs` 对应场景。
- 修改条目通道、会话注入、全局清单或会话页时，同步 [modules/entries-and-injections.md](modules/entries-and-injections.md) 与 `selftest.mjs`。
- 修改 state/catalog 格式、迁移或 RPC 时，同步 [modules/capture-and-state.md](modules/capture-and-state.md) 与 `selftest.mjs`。
- 用户级行为说明以 [README.md](../README.md) 为准；本目录记录约束归属和跨模块知识。
