<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 题目集合（collection.*）

集合是“选择集 + 标题”的持久定义：`items` 为有序的 `{ lecture, blockId }`，1..200 项。集合页签在浏览器里渲染，`collection.open` 经 host 意图队列代理到面板 bus（host 代理名单已含同名操作）；集合文档与全量汇总共享同一渲染管线与 32 MiB 缓存预算。

## `collection.open`

按选择集开一个集合页签，页签名默认取 `title`。该操作走意图队列：host 入队，面板取走并调 `openCollectionTab` 渲染后回 ack，工具侧给 `waitMs: 25000` 等待结果；面板无消费者时按意图超时回 `client-unavailable` / `bridge-timeout`，不静默成功。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：title, items

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `source` | object | 可选 | — | — |


## `collection.save`

保存集合定义，同标题同选择集时返回既有条目而不新建。

- 通道：service, rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：title, items

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `source` | object | 可选 | — | — |


## `collection.list`

分页查已保存的集合定义。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 64 | — |


## `collection.remove`

删除集合定义；已打开的实例不受影响。

- 通道：service, rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：id

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 格式 ^col-[0-9]{13}-[0-9]{3}$ | — |


## `digest.renderCollection`

把选择集渲染成自包含的集合文档（同一 digest 管线的锚点、公式、toc 与 warnings 口径与全量汇总一致）。该操作是内部操作，不进工具面。

- 通道：service, rpc；kind：read；归属：仅 host；内部：是
- 必填：items

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `title` | string | 可选 | — | — |


## 全链路示例（AI 工具序列）

1. `math_lecture_timeline` 调 `action=query`，`kinds=['wrongbook']`，取最近一批新增错题，得到 `entryId` 与块路径。
2. 把结果按讲次分组，组出 `items`（每条 `{ lecture, blockId }`）。
3. `math_lecture_collection` 调 `action=open`，带 `title`、`items` 与 `waitMs: 25000`。host 入队后由面板 bus 承接、渲染页签并回 ack，工具调用在 25 秒内返回 `{ opened: true, tabId }`；面板不在线或无消费者时按意图超时回 `client-unavailable` / `bridge-timeout`，不静默成功。
