# dsh-context-presets

按会话、按工作区、按模型名解析的上下文预设，加上一个常驻的「上下文目录」面板：系统提示段落、运行时上下文、工具、技能、会话中注入都在一处，逐条启用或禁用，段落与上下文还能逐条改写（工具只有开关）。工作区绑定的优先级高于模型绑定：新会话进入某个工作区后，即使切换到另有绑定的模型，预设也不会改变，除非在输入框徽标里手动选择。

## 界面

- 左侧栏「上下文预设」面板（在「更多」之上），主区域整页；这是全局目录，列出所有可配置条目，不再跟随某一个会话。
- 会话页签栏（「对话」「轨迹」「Git」等旁边）新增「上下文」页：展示当前会话实际启用了什么、被预设禁用了什么、以及本来就不在这个会话里的条目；只读，不修改预设。
- 输入框旁「预设 …」徽标：切换当前会话的预设（自动 / 固定某个）；菜单 portal 到页面 body，支持点击外部或 Escape 关闭。
- 界面文案走宿主 locale（内置 zh / en，其它语言回落到 en）；包内提供 `locale/*.json` 与 `icon.svg` 供 Plugin Manager 展示，`icon-180.png` 是插件市场列表用的 180px 方形位图图标（列表不收矢量图）。

## 交互

- **分享**：条目页工具栏的「导出」把当前草稿序列化成 JSON 复制到剪贴板（浏览器拒绝剪贴板时弹窗手动复制）；「导入」优先读剪贴板，失败则弹窗粘贴。导入会作为新预设加入（id 自动去重、label 加「（导入）」），不会覆盖现有预设。只分享预设本身，不含模型绑定和会话锁定。
- **会话跟随预设名**：新会话在发送第一条消息前按当前工作区 / 模型预览绑定（徽标显示「待发送」）；第一条用户消息进入步骤时，把会话记录为当时的预设 id（不再复制整份预设快照）。解析顺序是：会话手动选择 > 工作区绑定 > 模型绑定 > 默认预设。之后修改该预设的内容、默认预设、工作区或模型绑定，都会在现有会话的下一步生效；自动模式下显式切换模型会重新解析并改写会话的预设 id，但只要当前工作区有绑定，切换模型（哪怕该模型另有绑定）就不会改变预设；手动固定的会话不随模型切换。新会话进入已绑定工作区时，即使之后切到绑定预设的模型也保持不变，除非在输入框徽标里手动选择。这样 `state.json` 每个会话只存一个 id，预设频繁修改不会成倍占用磁盘；代价是预设修改可能使当前会话的 prompt cache 前缀失效。要切换预设仍可在输入框徽标里重新选择。
- **草稿 + 应用**：开关、文本改写、persona、工作区绑定、模型绑定全部先进入草稿；顶部「有未应用的修改」（并标出预设草稿数、工作区绑定与模型绑定）点「应用」才写盘，「放弃」全部还原。
- **条目通道**：主入口是全部 / 系统提示段落 / 运行时上下文 / 工具 schema / 技能目录（不含会话注入）；会话上下文页额外提供「会话中注入」通道。每行带通道徽标。
- **开关就是启用/禁用**：没有“保留策略”这种二选一；关掉即排除，打开即包含。
- **过滤项**：状态（全部 / 已启用 / 已禁用 / 已修改，带数量）和来源都是下拉；主入口来源是 DSH 自带 / 插件 / MCP / 技能，会话页再加上「会话注入」。会话页的状态过滤是全部 / 启用 / 禁用 / 此会话未带。
- **稳定排序**：分组只按来源排序（DSH 自带 → 插件 → MCP → 技能 → 会话注入），同来源内保持目录顺序；开关条目不会改变分组或行顺序。
- **偏离默认可见**：被改写的条目带「已改写」徽标；禁用不加文字徽标，只看行首开关（关掉即排除），避免与「风险」的红框挤在一行。
- **预设管理在条目页**：目标预设下拉 + 新建 / 设为默认 / 删除 / 预设设置（名称、描述、persona 前后缀、全部启用）。没有单独的“预设”页签。

## 页签

| 页签 | 内容 |
|---|---|
| 条目 | 目录 + 过滤 + 逐条开关/改写 + 预设管理 |
| 工作区绑定 | 工作区绝对路径 → 预设。路径按宿主 workspace 注册表归一（realpath、分隔符、末尾斜杠、Windows 大小写）；优先级高于模型绑定。可从已知工作区下拉选择，也可直接输入路径 |
| 模型绑定 | 模型名或通配符 → 预设。与 provider 无关：精确模型 > 前缀通配（gpt-6.2-*）> *；仅在工作区没有绑定时生效。发送前切换模型会重新预览，发送后固定预设名（内容修改下一步生效） |
| 概览 | 只针对「条目」页当前选中的预设做字符预估：段落 / 上下文 / 工具 / 技能 / 启用条目数和最重的分组；不读取会话、不显示宿主实测 |

## 会话上下文页

会话页签栏里的「上下文」是只读的会话视图：

- 数据来自该会话最近一步的捕获 + 全局清单。全局清单补上当前 agent 根本没有的条目，这样三类状态都能看到。
- 每个条目有三态：**启用**（这一步实际包含）、**禁用**（预设把它排除了）、**此会话未带**（不在这个 agent / 这一步的可见集合里）。工具还会区分「注册了但这一步没被 admit」的情况。
- 顶部显示会话 id、捕获时间、预设 id、启用/禁用/此会话未带数量、实际内容字符数；有宿主实测时显示 system / tools。没有捕获时提示先发一条消息。
- 只读：不提供开关、预设管理或模型绑定；点「查看」仍可看条目原文。

## 数据

- $DSH_HOME/context-presets/state.json：profiles / bindings / workspaceBindings / 会话覆盖（会话只存 profile id + mode/provider/model/at，不再复制预设正文；v1 的整份快照在加载时迁移丢弃，v2 在加载时补上空的工作区绑定。原子写 + .bak；写入前加文件锁并重新读盘，web 与桌面端共享同一份时不会互相覆盖；每次读取也会 stat 一次，另一个实例的改动不必等本实例写入就能看到）
- $DSH_HOME/context-presets/catalog.json：上一次真正被面板看过的捕获 + 一份全局清单（格式 v1，保留 4 个最近会话；从盘里读回来的捕获一律标「重启前保存」）
- 捕获是**按需生成**的：瀑布只把这一步的组装暂存下来（不测量、不序列化、不写盘），面板请求时才生成行、读宿主实测计数；只有打开过面板才会落盘，写入经过 debounce，超过 900k 预算时按一档 caps → 丢最老会话 → 清空文本的顺序降级
- 启动 1.5s 后自动构建一次全局清单；面板请求时若清单超过 30s 会重扫，也可用「重新扫描」手动刷新。扫描只占全局槽，不会覆盖任何会话的捕获
- 主入口始终是全局清单；会话上下文页需要该会话最近一步的捕获，没有捕获时显示空状态，不会拿全局清单冒充会话数据
- RPC：`state` 是纯读（可以带 selection 做预览，也可以带 `knownRev` 换回一个只含 `rev` 的 `unchanged` 小包），`sync-selection` 才把当前会话按工作区 / 模型重新解析并改写会话的预设 id；`apply` 一次写入多个预设草稿、工作区绑定和模型绑定（一次锁 + 一次落盘）

## 版本与格式

只有真正落盘的两份文档带版本号；捕获和 RPC snapshot 只在同一进程与面板之间传递，不再各自带一个永远等于 1 的版本字段：

| 位置 | 版本 | 常量 |
|---|---|---|
| $DSH_HOME/context-presets/state.json | 3 | STATE_VERSION |
| $DSH_HOME/context-presets/catalog.json | 1 | CATALOG_VERSION |
| 预设导出 JSON（`kind: dsh-context-presets/profile`） | 1 | client.js |
| 插件包版本 | 0.3.1 | package.json / `export const version` |

版本对不上的 catalog.json 不读，插件启动后按「没有缓存」的路径重新扫描一次；state.json v1 / v2 会在加载时迁移为 v3（v1 丢弃会话里的整份快照，v2 补上空的工作区绑定），state.json 的版本高于当前插件时拒绝加载、也拒绝写回（避免旧插件把新格式降级覆盖），只保持只读的默认状态。

## 数据从哪来

- 全局清单：全局 system-prompt 层 + 所有 live agent 的组装 + 所有 live session、live agent、注册 workspace 的技能 + 已落盘捕获的技能并集；还会枚举 systemPrompt/tools 的已注册 layer（包括暂时没有 live agent 的 preset scope），所以自带段、插件段、MCP 段/工具、agent scope 段都会出现在条目页。
- 段落/上下文：system-prompt/assemble 瀑布里的全部注册段（含空段），按变量插值后的实际内容生成；全局清单还会补上没有参与当前组装的注册段。
- 工具：全局注册表 + 所有 scope 的注册表 + 会话可见集合的并集，被关掉的工具仍留在列表里；PTC 下标「SDK 内」。行大小是字符数。
- 技能：ctx.skills.list 在每个 live workspace（agent/session/注册 workspace 的 cwd）的目录行，加上已落盘捕获里的技能名；30s 缓存只用于会话捕获展示，全局清单按请求重建。全局清单会优先保留真实技能，忽略本插件为禁用技能注册的「Hidden by context presets」影子；会话捕获里仍可能看到影子。
- 会话中注入：agent/pre-step 决策里的消息级条目（skill-catalog、runtime-context、agent-instructions、plan-mode、goal、jobs、model-selection 等），按 kind 去重。
- 来源：每条带 origin（builtin / plugin / mcp / skill / message）和 provider。origin 只按可验证的命名约定推断（`mcp__` / `mcp:` / 宿主命名空间）；宿主不暴露工具的归属，所以第三方工具默认显示为宿主，0.2 删掉了按产品名硬编码的表。

## 主题

全部颜色走宿主 token：label-primary/secondary、label-primary-foreground（主色按钮上的文字）、bg-layer-1、bg-module-platform、border-l2、brand-primary、state-error-primary；抽屉遮罩的 rgba 只用于 overlay。

## 安装 / 更新

当前版本：0.3.1（改动见 [CHANGELOG.md](CHANGELOG.md)）。运行环境：DSH 0.2.2-rc.5 起、0.3.0 之前（在 peerDependencies 中声明，optional；范围写成显式预发布分支，0.2.3 的预发布也匹配）。许可：MIT，见 [LICENSE](LICENSE)。

`package.json` 声明了 `dsh.bundle`（指向 `cordis.patch.yml`）与 `dsh.client`，所以这个仓库可以直接用 `dsh plugin add` 安装，前端面板由宿主挂载；`@deepseek-ai/*` 只作为 peer，不作为硬依赖。

关闭 DSH 后，在仓库父目录执行（把路径换成你的检出目录）：

    dsh plugin --profile web add file:/path/to/dsh-context-presets

发布到 npm 后，也可以按版本号安装（明确写版本，避免 pnpm 跳过 24 小时内发布的新版本）：

    dsh plugin --profile web add dsh-context-presets@0.3.1

也可以在 Web 的 **Plugins → Add plugin** 里选择本地目录；插件包已包含 `locale/*.json`、`icon.svg`、`icon-180.png` 和 bundle 展示字段。或者覆盖 profile 的 node_modules/dsh-context-presets 下的 index.js / client.js / package.json / README.md / locale / icon.svg / icon-180.png 再重启。

## 已知边界

- 会话中注入只展示、不拦截；技能按名禁用通过注册同名不可调用技能实现，技能目录在下一次 pre-step 生效。
- 工具 schema 只能开关，不能改写。
- 中途换 profile：段落/上下文下一步生效；工具限制与上下文影子在下一个 pre-step 重算；只改 contexts 也会在显式重新选择预设时重建影子。
- 0.2 不再估算 token：行大小、分组总量和「条目预估」都是字符数，真实 token 只来自宿主（system / tools / messages / 窗口）。
- 通道只有「全部 / 排除列表」两种状态，排除项按名字精确匹配；0.1 的 `only` 模式和通配符排除读入后降级为「全部」，界面不再提供（模型绑定的前缀通配不受影响）。
- 工作区绑定按目录精确匹配，不支持通配；宿主有 workspace 注册表时以 `realpath` 后的路径为准，否则退回会话 header 的 cwd 字符串（归一分隔符、末尾斜杠和 Windows 大小写）。未注册的目录可以手动输入绑定，但会话 cwd 必须归一到同一路径才会命中。
- 工作区绑定只影响自动解析；输入框徽标里手动选择的预设始终优先，直到在徽标里切回「自动」。
- 面板没打开过就没有会话捕获：catalog.json 里只有上一次打开面板时看过的会话；但全局清单仍会在启动/面板请求时自动构建。
- 全局清单的“全部”是当前进程能看到的全部：live agent、live session、注册 workspace 和已落盘捕获；未注册/已删除的目录里的项目技能不会出现。
- 工具归属无法从宿主 API 获取，第三方工具会显示为 DSH 自带；MCP 仍按 `mcp__` 前缀识别。
- 与 dsh-injection-manager / dsh-prompt-manager 同时开会叠加改写。
- 工具开关只约束全局注册的工具；scope/preset 层注册的工具无法被 restrict 拦下。会话上下文页用「启用 / 禁用 / 此会话未带」直接展示实际状态；主入口是全局目录，不显示会话级的「开关未生效」判断，agent 可见集合之外的全局工具也不会被当成“仍在发送”。
- 运行时上下文的禁用/改写通过在 agent 作用域注册同名 provider 影子实现（保留原 order/required/interpolate），因此对宿主 required 上下文（如 working-directory:current）也生效；影子在会话首次固定预设、切换预设或 contexts 变化时重建，上下文没变时不动，以保住 prompt cache。该实现读取宿主 systemPrompt 的 layers 合并（0.2.2-rc.5），宿主升级后不可用时会退化为只对 optional 上下文生效。
- 运行时上下文的「风险」徽标只在条目被禁用或改写时出现（working-directory:current、sandbox:policy、approval:policy 以及宿主标记 required 的上下文）：出现后模型将不再知道这些环境事实；禁用/改写前的原文仍保留在捕获与抽屉的「源」里。
- persona 前缀/后缀会替换宿主的 deployment:persona-prefix / suffix 段；写入前先把当前组装已知的 `{{变量}}`（如 `{{model}}`）插值掉，未知的 `{{...}}` 保持字面量，避免 renderPrompt 因未知变量抛错。
- 技能屏蔽依赖注册同名影子技能；同一 scope 层里若已有同名技能（first-wins），屏蔽可能不生效，且影子会以「Hidden by context presets」的条目继续出现在技能目录里。
- 「原文/编辑」基于插值后的文本；写入覆盖会把当时的动态值（时间、cwd 等）固定下来。
- subagent 会话（`session.header.origin === 'subagent'`）不套用父会话预设，也不写入 state/catalog 的会话槽：它们的工具与提示由 delegation 服务组合，不应被父会话的偏好改写。
- $DSH_HOME/context-presets/catalog.json 保存被面板看过的捕获（每会话最新一份）；落盘超过 900k 字节（UTF-8）时先用一档 caps 截断行文本，仍超就丢掉最老会话，最后清空文本；被截断的副本标「已截断」，重启后从盘里读回时副标题显示该标记。内存里的最新捕获始终完整。
- 运行时上下文改写的「已改写」标记来自预设本身：影子一注册，组装里就只剩替换后的文本，无法再从组装反推是否真的替换成功；影子注册失败时这里也不会显示异常。

## 开发

    npm run check
    npm test

catalog 落盘 debounce 默认 5s，可用 `DSH_CONTEXT_PRESETS_PERSIST_MS` 调整（selftest 设成 30ms）。check 做语法检查 + `scripts/check-manifest.mjs`（版本一致性、exports/files 目标、bundle patch、`@deepseek-ai/*` 只走 peer、locale 元数据与键对齐、`icon.svg` 大小/格式、`icon-180.png` 方形位图与打包、以及可选的 `screenshots.json` 规则、客户端 `t()` 键覆盖），test 跑离线 selftest（使用仓库根目录的 .test-home，不碰真实 state）。selftest 覆盖：上下文影子刷新、persona 段顺序与变量、PTC 判定、`state` 纯读与 `sync-selection`、换模型后的下一步、工作区绑定优先于模型绑定且首个用户回合后切模型仍保持、subagent 跳过、catalog 坏数据归一化、多实例共享 state、v1→v3 迁移与未来版本拒绝写回、按需捕获与 catalog 预算、`knownRev` 的 `unchanged` 小包、`apply` 批量写入，以及一个带真实 effect / state 更新的客户端交互 smoke（页面加载、工作区/通道筛选、开关草稿、徽标菜单）。`npm version patch|minor` 会先跑这两个（preversion），`npm publish` 前再跑一次（prepublishOnly）。
