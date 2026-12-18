<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 时间线查询（timeline.*）

时间线是追加日志，一条事件对应一次保存类操作（新增、移除、更新、恢复、判分、保存集合）。三个操作都只读，写事件发生在各域操作的提交路径上，AI 侧不要直接写时间线。

## `timeline.query`

按 kind、op、讲次、条目与时间区间分页查事件。返回行带 `entryId`、操作名、时间与载荷快照。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `kinds` | array<any> | 可选 | — | — |
| `ops` | array<any> | 可选 | — | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `entryId` | string | 可选 | 长度 ≥ 1 | — |
| `from` | string | 可选 | 格式 date-time | — |
| `to` | string | 可选 | 格式 date-time | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |


## `timeline.get`

按事件 id 取一条事件；按 `entryId` + `op`（如 `remove`）取该条目最近一次的对应事件。add 与 remove 事件带条目快照，可用来还原被删内容。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 可选 | 长度 ≥ 1 | — |
| `entryId` | string | 可选 | 长度 ≥ 1 | — |
| `op` | string | 可选 | 长度 ≥ 1 | — |


## `timeline.stats`

按 kind、op 或天聚合计数，用于概览与趋势。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `from` | string | 可选 | 格式 date-time | — |
| `to` | string | 可选 | 格式 date-time | — |
| `groupBy` |  | 可选 | 取值 "kind" / "op" / "day" | — |
| `kinds` | array<any> | 可选 | — | — |


## 事件词表（冻结，D-38）

| kind | 允许的 op |
|---|---|
| wrongbook | add、remove、update、grade、restore |
| bookmarks | add、remove、update、restore |
| marks | add、remove、update、restore |
| progress | update |
| collections | save、remove、restore |
| tags | add、update、remove、restore |
| quiz | draw、submit |
| edit-overlay | update、restore |
| drag-overlay | update、restore |

- 映射：`tags.upsert` 新增→add、已有→update（merge 并入旧条目按 diff 记 remove）；`tags.detach`/`tags.rename`→update；`tags.delete`→remove；`edit.apply`/`drag.apply`→update；`edit.undo`/`edit.redo`（edit.undo direction=redo）与 sidecar.restore→restore；`collection.save`→save、`collection.remove`→remove；`wrongbook.add`/`wrongbook.batchAdd`/quiz 自动收题→add，单条 `wrongbook.grade`/批量 `wrongbook.batchGrade`→grade，`wrongbook.update`→update。
- quiz 事件由 `quiz.draw` / `quiz.submit` 显式追加，一条成功操作一条事件：`{kind:'quiz', op:'draw'|'submit', entryId: sessionId, sessionId, summary, source, traceId?, lecture?（仅非空）, revision: 0}`；draw 携带抽题总数与来源摘要，submit 携带总题数/对/错/自动收错题数，`summary` ≤ 200 字。quiz 不改写其它 kind 的事件，旧事件保持可读。
- 全局 op 并集：add / remove / update / restore / grade / save / draw / submit；kind/op 组合按上表校验（schema 只锁 op 全集），`timeline.stats groupBy=op` 与同名并集一致。`sessionId` 仅 quiz 事件携带。

## 调用约定

- `from` 晚于 `to` 时回 `gateway/bad-request`，不返回空页。
- `kinds` 与 `ops` 都省略时查全部；两者同时给时取交集。
- 分页用 `offset` + `limit`；`limit` 默认 50，上限按工具输出 64 KiB 截断。
- 事件来源（`source`）取调用者原值，AI 触发的事件记为 `intent`，属内部来源标签。
