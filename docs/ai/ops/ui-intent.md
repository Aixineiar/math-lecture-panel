<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 面板动作与意图队列（nav / ui / state）

面板动作不直接改浏览器状态：host 把动作写成意图，面板轮询 `intent.poll` 取走执行，再 `intent.ack` 回报。工具调用可以带 `waitMs` 等面板执行完。

## `nav.tab`

页签管理（open/activate/close 讲次或汇总页签）。close 的回执 openTabs 是从剩余页签同步投影的关闭后列表（不含已关闭页签），activeKey 是关闭后的实际活动页签；活动页签或页签集合发生变化时 changed:true。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：action, target

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `action` |  | 必填 | 取值 "open" / "activate" / "close" | — |
| `target` |  | 必填 | 取值 "lecture" / "digest" | — |
| `key` | string | 可选 | — | — |
| `view` |  | 可选 | 取值 "text" / "digest" | — |


## `nav.jump`

跳转到指定讲次。目标优先级固定为 blockId > anchor > ratio，同时给多个时只采用最高优先级的一个。found:true 仅表示动作已确认生效（blockId/anchor 以桥回执成功为准；ratio 仅在桥回报 applied===true 时成立）；新开、隐藏或尚未就绪的页签先排队、就绪后执行，当次返回 found:false,pending:true,tabOpened 等（不算失败）；已就绪活动页签定位失败即时返回 found:false,pending:false。回执建议字段 found/pending/applied?/tabOpened/blockId/lecture；behavior（smooth/auto）保留。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：lecture

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 可选 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `anchor` | string | 可选 | — | — |
| `ratio` | number | 可选 | ≥ 0；≤ 1 | — |
| `behavior` |  | 可选 | 取值 "smooth" / "auto" | — |
| `highlight` | boolean | 可选 | — | — |


## `nav.sideView`

切换侧栏视图：toc/bookmarks/marks/progress/recognition 为五个侧栏视图；examples/wrongbook 实际切到对应页签（总目录/例题/错题）。fulltext/stats 已从枚举移除，不再作为合法值。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：view

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `view` |  | 必填 | 取值 "toc" / "bookmarks" / "marks" / "progress" / "recognition" / "examples" / "wrongbook" | — |
| `level` |  | 可选 | 取值 "book" / "lecture" | — |
| `tab` |  | 可选 | 取值 "toc" / "examples" / "wrongbook" | — |


## `nav.find`

篇内查找。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：text

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | — | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `caseSensitive` | boolean | 可选 | — | — |
| `limit` | integer | 可选 | ≥ 1；≤ 200 | — |
| `goto` |  | 可选 | 取值 "first" / "next" / "prev" | — |


## `nav.select`

定位并选中一段原文，供标记与引用。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：lecture, blockId, quote

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `quote` | string | 必填 | 长度 ≥ 1 | — |
| `prefix` | string | 可选 | — | — |
| `suffix` | string | 可选 | — | — |


## `ui.set`

界面开关。key=bars 时 value 必须是四键齐全对象 {query:boolean,tabs:boolean,reader:boolean,status:boolean}：true=显示/展开、false=折叠，与 state.current.ui.bars 同向；applied 仅在真实状态改变时为 true（同值再次设置回 applied:false）；全屏时四键有效状态均按 false 处理，尝试修改 bars 返回 applied:false（可带 blocked）且不改存储、不写 LS，退出全屏恢复个人设置。其他 key（pack=lecture-paper|host、theme=light|dark、fullscreen、sidebar、tocExamples）同值也为 applied:false；editMode/panelFocus 回 capability-unsupported，非法 pack/theme 回 bad-request。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：key, value

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `key` |  | 必填 | 取值 "pack" / "theme" / "fullscreen" / "sidebar" / "bars" / "tocExamples" / "editMode" / "panelFocus" | — |
| `value` |  | 必填 | — | — |


## `ui.toast`

弹出一条面板提示。tone=error、显式 sticky:true 或带 action 的 toast 由面板自绘栈常驻，直到用户手动关闭或执行 action；普通 success/info 且无 sticky/action 可走宿主短时提示。sticky 语义为常驻直到关闭（不是延长延时）。回执保留 shown/toastId，并增加 persistent:boolean 表示是否常驻。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：text

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | — | — |
| `tone` |  | 可选 | 取值 "success" / "info" / "error" | — |
| `sticky` | boolean | 可选 | — | true=常驻直到用户关闭；error 或带 action 同样常驻（由客户端自绘栈承接） |
| `action` | object | 可选 | — | — |


## `ui.result`

把一批查询结果推成面板结果面：带 AI 徽章，关闭叉回原视图，最多 200 行，超过 200 行回 `gateway/bad-request`。

- 通道：rpc, tool；kind：write；归属：仅 host；内部：否
- 必填：title, rows

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `origin` |  | 可选 | 取值 "ai" / "user" | — |
| `rows` | array<object> | 必填 | 至多 200 项 | — |
| `source` | object | 可选 | — | — |


## `state.current`

取最近一次上报的当前页签、视口与 UI 状态。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `maxAgeMs` | integer | 可选 | ≥ 0 | — |


## `state.snapshot`

取错题、例题、标记、书签、进度与目录的聚合快照。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `include` | array<any> | 可选 | — | — |
| `dueLimit` | integer | 可选 | ≥ 1；≤ 30 | — |


## `event.poll`

面板事件流：长轮询，waitMs 同上限 25000。

- 通道：service, rpc, tool；kind：read；归属：仅 host；内部：否
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `sinceSeq` | integer | 可选 | ≥ 0 | — |
| `topics` | array<string> | 可选 | — | — |
| `waitMs` | integer | 可选 | ≥ 0；≤ 25000 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 200 | — |


## `intent.poll`

取走待执行的面板意图；内部操作，面板专用。

- 通道：rpc；kind：read；归属：仅 host；内部：是
- 必填：无

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `sinceSeq` | integer | 可选 | ≥ 0 | — |
| `waitMs` | integer | 可选 | ≥ 0；≤ 25000 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 32 | — |


## `intent.ack`

回报意图执行结果；内部操作，面板专用。

- 通道：rpc；kind：write；归属：仅 host；内部：是
- 必填：seq, result

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `seq` | integer | 必填 | ≥ 1 | — |
| `result` | object | 必填 | — | — |


## 导航与 UI 语义（D-29 冻结）

- `nav.sideView` 合法取值只有 7 个：`toc`、`bookmarks`、`marks`、`progress`、`recognition` 是五个侧栏视图；`examples`、`wrongbook` 实际切到对应页签；`fulltext`、`stats` 已从枚举移除，不再接受。
- `ui.set` key=bars 的 value 是四键齐全对象 `{query,tabs,reader,status}`：true=显示/展开、false=折叠，与 `state.current.ui.bars` 同向；`applied` 仅在真实状态改变时为 true（同值回 `applied:false`）；全屏时四键有效状态均为 false，尝试修改 bars 回 `applied:false`（可带 blocked）且不改存储，退出全屏恢复个人设置。
- `ui.toast`：tone=error、显式 sticky:true 或带 action 的 toast 由客户端自绘栈常驻，直到用户手动关闭或执行 action；普通 success/info 且无 sticky/action 可走宿主短时提示；回执带 `persistent:boolean`。
- `nav.jump`：目标优先级固定 blockId > anchor > ratio；新开、隐藏或未就绪页签返回 `found:false, pending:true`（就绪后补跳，不是失败）；已就绪活动页仅在桥回执成功（blockId/anchor 成功、ratio 的 `applied===true`）时 `found:true`；已就绪定位失败 `found:false,pending:false`。
- `nav.tab close`：回执 `openTabs` 是从剩余页签同步投影的关闭后列表（不含被关页签），`activeKey` 是关闭后的实际活动页签；活动页签或页签集合变化即 `changed:true`。

## 等待与超时

- `waitMs` 取值 0..25000（`INTENT_WAIT_MS_MAX`），默认 0；给 25000 表示“等到面板执行完或超时”。
- 队列容量 512（`INTENT_QUEUE_CAPACITY`）；单条载荷超过 2048 字节时截断为 `{ truncated: true, json, originalBytes }`。
- 面板不在线时意图留在队列，工具调用按 `waitMs` 超时回报，不伪造成功。
