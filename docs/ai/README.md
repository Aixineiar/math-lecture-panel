<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 数学讲义面板 AI 手册

本目录由注册表生成，描述 DSH 的数学讲义面板插件（`@aixineiar/math-lecture`）暴露给 AI 的操作面、工具面与调用约定。手册与代码同源，改注册表后跑 `node tools/dev/gen-ai-docs.mjs` 再生成；`--check` 比对不一致即报漂移。

## 1. 规模与文件

| 项 | 数量 | 说明 |
|---|---|---|
| 注册表操作 | 82 | `src/math/operations.mjs` 的唯一清单 |
| 声明 tool 通道 | 72 | `channels` 含 `tool` 的操作 |
| 纳入工具分组 | 72 | 22 个 `math_lecture_*` 工具实际可执行的 action 数 |
| `client: true` 标记 | 12 | 旧 13 别名里的面板可见标记（`client` 字段），不是全部面板动作 | 旧 13 别名里的面板可见标记（`client` 字段），不是全部面板动作 |
| 未标 `client: true` | 70 | 12 条 `home: client` 面板动作 + 57 条仍在面板 RPC 表内的 host 条目 + 1 条 `client: false`（`searchFulltext`） |
| 面板 RPC 方法表 | 70 | `panelRemoteMethods()` 的投影（12 条 `client: true` + 57 条 host + 表尾追加项） |
| 危险操作 | 5 | 须显式 `acknowledge: true` |

差集 82 − 72 = 10 条可以在注册表里判定归属：10 条没有 tool 通道（`catalog.file`、`data.write`、`digest.render`、`digest.chunk`、`state.report`、`intent.poll`、`intent.ack`、`math.copy`、`math.zoom`、`digest.renderCollection`）。

| 文件 | 内容 |
|---|---|
| `README.md` | 本页：约定、错误码、意图队列与预算 |
| `operations.md` | 82 条操作的全量表与参数索引 |
| `tools.md` | 22 个工具分组的 action 映射与 token 预算 |
| `ops/timeline.md` | timeline.query / get / stats 的时间线查询口径 |
| `ops/collection.md` | collection.open / save / list / remove 与 digest.renderCollection |
| `ops/query-unified.md` | query.unified 的八分支扇出与 query.locate / query.fulltext |
| `ops/ui-intent.md` | nav / ui / state 的意图队列代理、waitMs 与 ack |

## 2. 三通道投影

同一条操作按 `channels` 投影到三个调用面：`service`（host Service 方法，面板经 RPC 消费）、`rpc`（`ctx.remote.mathLecture` 的 Remote 方法）、`tool`（模型工具面）。三个通道共用同一份输入校验与错误映射，同参数同结果。`client: false` 的操作不进面板方法表（当前值为 `searchFulltext`），`internal: true` 的操作不出现在工具的 `meta.catalog` 里。

## 3. 返回信封与错误码

工具通道与 RPC 通道返回同一形状：`{ ok: true, data }` 或 `{ ok: false, error: { code, message, details } }`。对外只出现七个错误码：

| 错误码 | 类别 | 触发 |
|---|---|---|
| `math-lecture/config-invalid` | 业务 | 配置非法（路径、键缺失或越界） |
| `math-lecture/not-found` | 业务 | 目标不存在（讲次、块、条目、产物文件） |
| `math-lecture/revision-conflict` | 业务 | sidecar 乐观并发冲突（expectedRevision 不符） |
| `math-lecture/digest-expired` | 业务 | 汇总缓存条目已被淘汰，须重新发起 |
| `gateway/bad-request` | 协议 | 参数非法（缺必填、类型或取值越界） |
| `gateway/capability-unsupported` | 能力 | 操作尚未实现（骨架占位），调用即回 capability-unsupported |
| `gateway/internal` | 协议 | 未分类内部错误 |

## 4. 意图队列与 waitMs

面板动作（`nav.*`、`ui.*`、`state.report`、`collection.open`）由 host 写入意图队列，浏览器里的面板轮询取走并回 ack。队列容量 512，单条载荷超过 2048 字节时截断为 `{ truncated: true, json, originalBytes }`。`waitMs` 取值 0..25000，默认 0（立即返回）；工具侧要等面板执行完再返回时给 25000，网关按该值等待，不用 3 秒短轮询替代。

## 5. 结果面与截断

`ui.result` 把查询结果推成面板结果面：面板最多 200 行，工具输出最多 50 行，单次输出上限 64 KiB，超出时截断并给 `nextOffset`（结果面不设 `offset` 入参，见 `21-nx-ops-spec` §5.2 O2）。`timeline.query` 的行数与输出上限同此口径，`offset` 用上一页的 `nextOffset` 续取；`query.unified` 同样接受 `offset` 续取（工具面透传，面板 RPC 参数表不变）。

## 6. 缓存预算

汇总文档与集合文档共享 32 MiB 缓存预算，按条目 FIFO 淘汰；8 MiB 以下一次返回全文（`mode: 'full'`），超过时按讲次边界切片并给 `nextCursor`（`mode: 'chunked'`）。

## 7. 口径澄清（2026-12-17 冻结实测）

- **D-42 / query.unified 的 skipped**：tags 分支没有可汇总的标签数据时回 `items: []` 且 `skipped: "capability-unsupported"`。这是规格 §2.3 约定的空数据标记，不表示标签能力缺失（tags 的 query/upsert/rename/delete 等操作均可用）；有标签命中或仅未命中时不置 skipped。
- **D-41 / export.run 的 contentHashChanged**：只记录本次导出中新增或修改了内容的块 id（含 update/convert/edit-latex/drag 等产生的变化）；`delete-block` 不计入该数组，删除结果仍体现在导出正文。消费方勿用该字段判断被删块。
- **D-39 / D-40 / edit.apply 契约**：五类 op 的条件必填与语义在 handler 的 edit-ops 契约上校验——create-block 须 `blockId + create`（blockId 不重复、parent 为 null 或已存在的容器块 card/example/answer）；update-block 须 `blockId + 非空 update`（至少一个可更新键 content/title/label/data，允许有意清空值）；delete-block 须 `blockId`；convert-type 须 `blockId + convert.toType`；edit-latex 须 `blockId + latex` 且 `mathIndex`/`previous` 至少一个。条件或语义不满足回 `invalid-entry` 并附 issues；目标块不存在回 `not-found`；均不写盘、不增 revision。
- **undo / count**：`data.undo` 的 kind 枚举为 marks/bookmarks/wrongbook/tags/progress/drag-overlay/collections，支持 restore/remove/snapshot/progress-snapshot/drag-snapshot，多步按逆序逐条回滚；回执 `undone` 是实际回滚动作数，`stackDepth` 是剩余栈深，发布的事件 `data.<kind>` 为 `{op:"undo", count: 实际动作数}`。不可执行动作自动跳过并清理，不堵塞可撤销动作。`data.batch` 回执带 `committed/skipped/failed` 计数与「已提交 N 步、跳过 M 步」摘要，`partial` 仅在既有成功又有失败/跳过时为 true；幂等缓存仅存成功结果（10 分钟 / 256 条、进程内、不落盘，重启失效）。
- **edit.undo / edit.list 的 undo/redo 栈**：两栈只存在宿主进程内存（按 service 实例隔离），宿主重启后 `ops` 仍在 sidecar 而两栈为空；redo 按原相对顺序把完整 op 插回 ops；写盘失败时 ops 与两栈逐项不变。这是本版已知限制，不持久化栈。
- **export.run 与旧盘 bad op**：`export.run` 在渲染前按新契约校验本讲 ops，存量坏 op（如缺条件必填或空 update）会回 `invalid-entry` 并不写盘、不改 out/export；不自动迁移或改写旧 sidecar，需先备份后人工修复旧 op。
- **timeline 是辅助日志**：sidecar 写盘成功后追加时间线；追加失败不会把已提交的写盘伪装成失败，告警只留在进程内 `store.timelineWarnings`（有界 50 条）与 logger，不落盘、不进 JSON diagnostics，不自动补事件。词表与 quiz 事件见 `ops/timeline.md`。
