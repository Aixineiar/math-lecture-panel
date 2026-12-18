<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 统一查询（query.unified）

一次调用同时扇出到八个分支，每行带完整层级路径（章 → 讲 → 块标签），可直接用于面板跳转或组装集合。

分支枚举：`lectures`、`examples`、`fulltext`、`bookmarks`、`marks`、`wrongbook`、`tags`、`timeline`。

## `query.unified`

按输入文本在各分支检索；`include` 省略时跑默认分支集，`limit` 为本页全分支合计上限，按「每轮各支各取一行」轮转分配。返回 `stats.branches` 数组，每项带 `type`、`count`、`quota`、`available`、`ms` 与 `skipped`（无数据的标签分支置 `skipped: "capability-unsupported"` 并回空组，见下）。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：text

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | 长度 ≥ 1 | — |
| `include` | array<any> | 可选 | — | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `offset` | integer | 可选 | ≥ 0 | 续取起点（上一页返回的 nextOffset）；0 表示从头取。 |


## `query.locate`

把「第3讲」「例三」「洛必达」这类输入解析成讲次与例题候选；裸序号按讲次升序返回候选，不带讲次上下文。

- 通道：service, rpc, tool；kind：read；归属：面板可见；内部：否
- 必填：无

无。


## `query.fulltext`

全文检索，落到块级；空查询回 `gateway/bad-request`。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

无。


## 口径

- `branches` 的 `count` 之和＝本页交付行数；有候选但没进页的分支 `quota: 0`（空组的明确原因）；单行超预算时回 `quota-exceeded`。
- `offset` 用上一页返回的 `nextOffset` 续取（工具面透传；面板 RPC 参数表仍是 `text` / `include` / `limit`）。
- 路径元信息与 `index.chapters` 同源，讲次排序与目录一致。
- `tags` 分支的 `skipped: "capability-unsupported"` 只表示当前没有可汇总的标签数据（规格 §2.3 的既有空数据标记，D-42），不是标签能力不可用；tags 的五个操作与分支在存在标签时正常返回，仅未命中时不置 skipped。
