# 捕获、状态与 RPC

## 职责

本模块维护 state/catalog 数据格式与迁移、落盘预算与并发、Host RPC 协议、安装/发布元数据；预设/绑定语义见 [预设与绑定](presets-and-bindings.md)，条目与注入语义见 [条目与注入](entries-and-injections.md)。

## state 与 catalog

- `$DSH_HOME/storages/context-presets/state.json`：profiles / bindings / 会话覆盖（会话只存 profile id + mode/provider/model/workspace/at，不复制预设正文）；v6 为当前格式，v1–v5 加载时迁移（v1 丢弃整份快照，v2/v3 合并旧绑定并按“两项都填在前、只填一项在后”排序，v4 推导 `own`，v5 补 `messages` 排除通道，v1–v3 旧根即使 id 形如 `codex-2` 也保持为根）。
- `$DSH_HOME/storages/context-presets/catalog.json`：上次真正被面板看过的捕获 + 全局清单（格式 v1，保留最近 4 个会话；从盘读回的捕获标「重启前保存」）；2 空格缩进 + 结尾换行。
- 旧 `$DSH_HOME/context-presets/` 只在升级时读取一次；读到后写入新位置并改名 `*.migrated`（不删除）。
- 原子写 + `.bak`；写入前加文件锁并重新读盘，web 与桌面端共享同一份时不会互相覆盖；每次读取 stat 以看到另一实例改动；state 解析失败保持只读、不自动迁移或写回默认值；state 版本高于当前插件拒绝加载与写回。
- 捕获按需生成：瀑布只暂存对象不测量、不序列化、不写盘；面板请求时才生成行与宿主实测计数；只有打开过面板的捕获才落盘，写入经 debounce（`DSH_CONTEXT_PRESETS_PERSIST_MS`，默认 5000ms）；超过 900k 字节先一档 caps 截断行文本，仍超则丢最老会话，最后清空文本；截断副本标「已截断」。
- 全局清单：启动 1.5s 后自动构建一次；面板请求时若清单超过 30s 重扫，也可手动“重新扫描”；扫描只占全局槽，不覆盖会话捕获；全局清单优先保留真实技能、忽略禁用技能影子，但会话捕获仍可能看到影子。

## Host RPC 与权限

- RPC 前缀 `/context-presets-rpc`；优先走 Host 连接 RPC，连接上下文无法访问 `webServer` 时在 webServer 直接注册同一路径并保留 `connection.admit` owner 鉴权。
- 方法：`state` 纯读（可带 selection 预览，可带 `knownRev` 返回仅含 `rev` 的 `unchanged` 小包）；`sync-selection` 按工作区/模型重新解析并改写当前会话预设 id；`apply` 一次写入多个预设草稿与绑定表（一次锁 + 一次落盘），绑定变化后立即重解析自动会话。
- 浏览器只通过 RPC 读写 state/catalog；导入导出在客户端完成 JSON 序列化/解析，由 `apply` 统一落盘。

## 安装、版本与发布

- 版本：`package.json` 的 `version` 与 `index.js` 的 `export const version` 一致；`check-manifest` 校验版本、exports/files 目标、bundle patch、`@deepseek-ai/*` 仅 peer、locale 对齐与 `t()` 键、SVG/PNG 图标、可选 `screenshots.json`、文档 detail 路径。
- 安装：`dsh plugin --profile web add file:<本目录>` 或按版本 `dsh plugin --profile web add dsh-context-presets@<version>`；也可在 Plugins 页选择本地目录，或覆盖 profile 下包文件后重启。插件通过 profile 的 `link:` 依赖加载时改完需重启 DSH。
- 发布：`npm run check`/`npm test` → 版本与文档同步 → 推送 `main` → tag `vX.Y.Z` 触发 `.github/workflows/publish.yml`（校验 tag 与版本一致、版本未发布，npm trusted publishing OIDC + provenance）；`preversion`/`prepublishOnly` 重跑检查。

## 验证

- `selftest.mjs` 覆盖 state 纯读与 `sync-selection`、`knownRev` unchanged、`apply` 批量写入、多实例共享 state、坏数据归一化、v3/v4/v5→v6 迁移、未来版本拒绝写回、旧存储目录迁移、catalog 预算与 on-demand 捕获、client smoke。
- `scripts/check-manifest.mjs` 覆盖版本/元数据/图标/locale；修改格式或发布流程时同步本文、[README.md](../../README.md) 与测试。
