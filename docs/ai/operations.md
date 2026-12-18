<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 操作全量表

82 条操作，按域分 26 组；`tool` 列数字为带工具通道的操作数。

| 域 | 操作数 | 工具通道 | 操作 |
|---|---|---|---|
| `catalog` | 5 | 4 | catalog.list, catalog.read, catalog.file, catalog.block, catalog.chapter |
| `query` | 10 | 10 | query.locate, query.examples, query.fulltext, query.blocks, query.wrongbook, query.marks, query.bookmarks, query.progress, query.tags, query.unified |
| `wrongbook` | 7 | 7 | wrongbook.summary, wrongbook.due, wrongbook.add, wrongbook.grade, wrongbook.update, wrongbook.batchAdd, wrongbook.batchGrade |
| `data` | 6 | 5 | data.read, data.write, data.remove, data.removeWhere, data.undo, data.batch |
| `admin` | 2 | 2 | admin.recognize, admin.reindex |
| `digest` | 3 | 0 | digest.render, digest.chunk, digest.renderCollection |
| `nav` | 5 | 5 | nav.tab, nav.jump, nav.sideView, nav.find, nav.select |
| `state` | 3 | 2 | state.current, state.snapshot, state.report |
| `ui` | 3 | 3 | ui.set, ui.toast, ui.result |
| `meta` | 3 | 3 | meta.catalog, meta.describe, meta.health |
| `event` | 1 | 1 | event.poll |
| `intent` | 2 | 0 | intent.poll, intent.ack |
| `content` | 2 | 2 | content.segment, content.example |
| `marks` | 2 | 2 | marks.add, marks.update |
| `bookmarks` | 1 | 1 | bookmarks.upsert |
| `tags` | 4 | 4 | tags.upsert, tags.detach, tags.rename, tags.delete |
| `progress` | 1 | 1 | progress.set |
| `edit` | 3 | 3 | edit.apply, edit.undo, edit.list |
| `drag` | 2 | 2 | drag.apply, drag.list |
| `export` | 2 | 2 | export.run, export.print |
| `quiz` | 3 | 3 | quiz.draw, quiz.submit, quiz.history |
| `stats` | 1 | 1 | stats.overview |
| `math` | 3 | 1 | math.get, math.copy, math.zoom |
| `ai` | 1 | 1 | ai.collect |
| `timeline` | 3 | 3 | timeline.query, timeline.get, timeline.stats |
| `collection` | 4 | 4 | collection.save, collection.list, collection.remove, collection.open |

## 全量清单

| 操作 | 通道 | kind | 归属 | 内部 | 危险 | 必填 | 说明 |
|---|---|---|---|---|---|---|---|
| `catalog.list` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | catalog.list |
| `catalog.read` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | catalog.read |
| `catalog.file` | service/rpc | read | 面板可见 | 否 | 否 | — | catalog.file |
| `catalog.block` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | catalog.block |
| `query.locate` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | query.locate |
| `query.examples` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | query.examples |
| `query.fulltext` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query.fulltext |
| `wrongbook.summary` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | wrongbook.summary |
| `data.read` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | data.read |
| `data.write` | service/rpc | danger | 面板可见 | 否 | 是 | — | data.write |
| `admin.recognize` | service/rpc/tool | read | 面板可见 | 否 | 否 | — | admin.recognize |
| `digest.render` | service/rpc | read | 面板可见 | 是 | 否 | — | digest.render |
| `digest.chunk` | service/rpc | read | 面板可见 | 是 | 否 | — | digest.chunk |
| `query.blocks` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query blocks |
| `query.wrongbook` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query wrongbook |
| `query.marks` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query marks |
| `query.bookmarks` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query bookmarks |
| `query.progress` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query progress |
| `nav.tab` | rpc/tool | write | 仅 host | 否 | 否 | action, target | nav tab |
| `nav.jump` | rpc/tool | write | 仅 host | 否 | 否 | lecture | nav jump |
| `nav.sideView` | rpc/tool | write | 仅 host | 否 | 否 | view | nav sideView |
| `nav.find` | rpc/tool | write | 仅 host | 否 | 否 | text | nav find |
| `nav.select` | rpc/tool | write | 仅 host | 否 | 否 | lecture, blockId, quote | nav select |
| `state.current` | service/rpc/tool | read | 仅 host | 否 | 否 | — | state current |
| `state.snapshot` | service/rpc/tool | read | 仅 host | 否 | 否 | — | state snapshot |
| `state.report` | rpc | write | 仅 host | 是 | 否 | at, activeTab, openTabs, viewport, ui | state report |
| `ui.set` | rpc/tool | write | 仅 host | 否 | 否 | key, value | ui set |
| `ui.toast` | rpc/tool | write | 仅 host | 否 | 否 | text | ui toast |
| `data.remove` | service/rpc/tool | danger | 仅 host | 否 | 是 | kind, ids | data remove |
| `data.removeWhere` | service/rpc/tool | danger | 仅 host | 否 | 是 | kind, filter | data removeWhere |
| `data.undo` | service/rpc/tool | write | 仅 host | 否 | 否 | kind | data undo |
| `data.batch` | service/rpc/tool | write | 仅 host | 否 | 否 | steps | data batch |
| `meta.catalog` | service/rpc/tool | read | 仅 host | 否 | 否 | — | meta catalog |
| `meta.describe` | service/rpc/tool | read | 仅 host | 否 | 否 | op | meta describe |
| `meta.health` | service/rpc/tool | read | 仅 host | 否 | 否 | — | meta health |
| `admin.reindex` | service/rpc/tool | write | 仅 host | 否 | 否 | — | admin reindex |
| `event.poll` | service/rpc/tool | read | 仅 host | 否 | 否 | — | event poll |
| `intent.poll` | rpc | read | 仅 host | 是 | 否 | — | intent poll |
| `intent.ack` | rpc | write | 仅 host | 是 | 否 | seq, result | intent ack |
| `content.segment` | service/rpc/tool | read | 仅 host | 否 | 否 | — | 内容分段 |
| `content.example` | service/rpc/tool | read | 仅 host | 否 | 否 | lecture, blockId | 例题解析 |
| `catalog.chapter` | service/rpc/tool | read | 仅 host | 否 | 否 | id | 章目录 |
| `wrongbook.due` | service/rpc/tool | read | 仅 host | 否 | 否 | — | 复习到期 |
| `query.tags` | service/rpc/tool | read | 仅 host | 否 | 否 | — | query tags |
| `marks.add` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, blockId, quote | marks add |
| `marks.update` | service/rpc/tool | write | 仅 host | 否 | 否 | id | marks update |
| `bookmarks.upsert` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, blockId | bookmarks upsert |
| `wrongbook.add` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, blockId | wrongbook add |
| `wrongbook.grade` | service/rpc/tool | write | 仅 host | 否 | 否 | id, result | wrongbook grade |
| `wrongbook.update` | service/rpc/tool | write | 仅 host | 否 | 否 | id | wrongbook update |
| `tags.upsert` | service/rpc/tool | write | 仅 host | 否 | 否 | name | tags upsert |
| `tags.detach` | service/rpc/tool | write | 仅 host | 否 | 否 | name | tags detach |
| `tags.rename` | service/rpc/tool | write | 仅 host | 否 | 否 | name, newName | tags rename |
| `tags.delete` | service/rpc/tool | danger | 仅 host | 否 | 是 | name | tags delete |
| `progress.set` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, blockId, scrollRatio | progress set |
| `edit.apply` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, op | edit apply |
| `edit.undo` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture | edit undo |
| `edit.list` | service/rpc/tool | read | 仅 host | 否 | 否 | — | edit list |
| `drag.apply` | service/rpc/tool | write | 仅 host | 否 | 否 | lecture, moves | drag apply |
| `drag.list` | service/rpc/tool | read | 仅 host | 否 | 否 | — | drag list |
| `export.run` | service/rpc/tool | danger | 仅 host | 否 | 是 | lecture, include | export run |
| `export.print` | rpc/tool | write | 仅 host | 否 | 否 | — | export print |
| `quiz.draw` | service/rpc/tool | read | 仅 host | 否 | 否 | — | quiz draw |
| `quiz.submit` | service/rpc/tool | write | 仅 host | 否 | 否 | sessionId, answers | quiz submit |
| `quiz.history` | service/rpc/tool | read | 仅 host | 否 | 否 | — | quiz history |
| `stats.overview` | service/rpc/tool | read | 仅 host | 否 | 否 | — | stats overview |
| `math.get` | service/rpc/tool | read | 仅 host | 否 | 否 | lecture, blockId | math get |
| `math.copy` | rpc | write | 仅 host | 否 | 否 | lecture, blockId, mathIndex | math copy |
| `math.zoom` | rpc | write | 仅 host | 否 | 否 | lecture, blockId, mathIndex | math zoom |
| `ai.collect` | service/rpc/tool | read | 仅 host | 否 | 否 | include | ai collect |
| `wrongbook.batchAdd` | service/rpc/tool | write | 仅 host | 否 | 否 | items | 批量收错题 |
| `wrongbook.batchGrade` | service/rpc/tool | write | 仅 host | 否 | 否 | items | 批量判分 |
| `timeline.query` | service/rpc/tool | read | 仅 host | 否 | 否 | — | timeline query |
| `timeline.get` | service/rpc/tool | read | 仅 host | 否 | 否 | — | timeline get |
| `timeline.stats` | service/rpc/tool | read | 仅 host | 否 | 否 | — | timeline stats |
| `collection.save` | service/rpc/tool | write | 仅 host | 否 | 否 | title, items | collection save |
| `collection.list` | service/rpc/tool | read | 仅 host | 否 | 否 | — | collection list |
| `collection.remove` | service/rpc/tool | write | 仅 host | 否 | 否 | id | collection remove |
| `collection.open` | rpc/tool | write | 仅 host | 否 | 否 | title, items | collection open |
| `digest.renderCollection` | service/rpc | read | 仅 host | 是 | 否 | items | digest renderCollection |
| `query.unified` | service/rpc/tool | read | 仅 host | 否 | 否 | text | query unified |
| `ui.result` | rpc/tool | write | 仅 host | 否 | 否 | title, rows | ui result |

## 未实现骨架（capability-unsupported）

以下操作已在注册表登记，但本波尚未落地实现；除 `math.copy`/`math.zoom` 两个「面板未接 handler 的意图代理」动作（面板无消费者时回 `client-unavailable`）外，调用即回错误 reason `capability-unsupported`、错误码 `gateway/capability-unsupported`，不产生写副作用、不扩 sidecar kind：

| 操作 | 域 | 未实现原因 |
|---|---|---|
| `export.print` | export | 打印由面板侧承接（math-action 桥），本波面板未接 handler，先由骨架直拒；面板接 handler 后改回意图代理 |
| `math.copy` | math | 面板侧尚未接 handler；当前经意图队列回 client-unavailable，面板接 handler 后改回 |
| `math.zoom` | math | 面板侧尚未接 handler；当前经意图队列回 client-unavailable，面板接 handler 后改回 |

## 参数索引

参数类型与约束直接来自注册表的 `input`；host 侧对必填项做二次校验，缺失时回 `gateway/bad-request`。

### `catalog.list`

无顶层参数（`additionalProperties: true`）。

### `catalog.read`

无顶层参数（`additionalProperties: true`）。

### `catalog.file`

无顶层参数（`additionalProperties: true`）。

### `catalog.block`

无顶层参数（`additionalProperties: true`）。

### `query.locate`

无顶层参数（`additionalProperties: true`）。

### `query.examples`

无顶层参数（`additionalProperties: true`）。

### `query.fulltext`

无顶层参数（`additionalProperties: true`）。

### `wrongbook.summary`

无顶层参数（`additionalProperties: true`）。

### `data.read`

无顶层参数（`additionalProperties: true`）。

### `data.write`

无顶层参数（`additionalProperties: true`）。

### `admin.recognize`

无顶层参数（`additionalProperties: true`）。

### `digest.render`

无顶层参数（`additionalProperties: true`）。

### `digest.chunk`

无顶层参数（`additionalProperties: true`）。

### `query.blocks`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `chapter` | string | 可选 | — | — |
| `type` | array<any> | 可选 | — | — |
| `keyword` | string | 可选 | — | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `sortBy` |  | 可选 | 取值 "lecture" / "blockId" / "type" | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |

### `query.wrongbook`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `keyword` | string | 可选 | — | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |
| `difficulty` |  | 可选 | 取值 "easy" / "medium" / "hard" | — |
| `mastered` | boolean | 可选 | — | — |
| `dueBefore` | string | 可选 | 格式 date-time | — |
| `sortBy` |  | 可选 | 取值 "addedAt" / "dueAt" / "lecture" / "stage" | — |

### `query.marks`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `keyword` | string | 可选 | — | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |
| `color` |  | 可选 | 取值 "green" / "amber" | — |
| `sortBy` |  | 可选 | 取值 "createdAt" / "lecture" / "blockId" | — |

### `query.bookmarks`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `keyword` | string | 可选 | — | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |
| `sortBy` |  | 可选 | 取值 "createdAt" / "lecture" | — |

### `query.progress`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `minRatio` | number | 可选 | ≥ 0；≤ 1 | — |
| `maxRatio` | number | 可选 | ≥ 0；≤ 1 | — |
| `sortBy` |  | 可选 | 取值 "updatedAt" / "scrollRatio" / "lecture" | — |
| `order` |  | 可选 | 取值 "asc" / "desc" | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |

### `nav.tab`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `action` |  | 必填 | 取值 "open" / "activate" / "close" | — |
| `target` |  | 必填 | 取值 "lecture" / "digest" | — |
| `key` | string | 可选 | — | — |
| `view` |  | 可选 | 取值 "text" / "digest" | — |

### `nav.jump`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 可选 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `anchor` | string | 可选 | — | — |
| `ratio` | number | 可选 | ≥ 0；≤ 1 | — |
| `behavior` |  | 可选 | 取值 "smooth" / "auto" | — |
| `highlight` | boolean | 可选 | — | — |

### `nav.sideView`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `view` |  | 必填 | 取值 "toc" / "bookmarks" / "marks" / "progress" / "recognition" / "examples" / "wrongbook" | — |
| `level` |  | 可选 | 取值 "book" / "lecture" | — |
| `tab` |  | 可选 | 取值 "toc" / "examples" / "wrongbook" | — |

### `nav.find`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | — | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `caseSensitive` | boolean | 可选 | — | — |
| `limit` | integer | 可选 | ≥ 1；≤ 200 | — |
| `goto` |  | 可选 | 取值 "first" / "next" / "prev" | — |

### `nav.select`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `quote` | string | 必填 | 长度 ≥ 1 | — |
| `prefix` | string | 可选 | — | — |
| `suffix` | string | 可选 | — | — |

### `state.current`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `maxAgeMs` | integer | 可选 | ≥ 0 | — |

### `state.snapshot`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `include` | array<any> | 可选 | — | — |
| `dueLimit` | integer | 可选 | ≥ 1；≤ 30 | — |

### `state.report`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `at` | string | 必填 | 格式 date-time | — |
| `activeTab` |  | 必填 | — | — |
| `openTabs` | array<any> | 必填 | — | — |
| `viewport` | object | 必填 | — | — |
| `ui` | object | 必填 | — | 界面状态。ui.bars 为四键 {query,tabs,reader,status} 的展开标记：true=显示/展开、false=折叠，与 ui.set bars 的 value 同向；全屏时四键有效状态均为 false；bars 改变须即时上报，不等心跳。 |

### `ui.set`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `key` |  | 必填 | 取值 "pack" / "theme" / "fullscreen" / "sidebar" / "bars" / "tocExamples" / "editMode" / "panelFocus" | — |
| `value` |  | 必填 | — | — |

### `ui.toast`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | — | — |
| `tone` |  | 可选 | 取值 "success" / "info" / "error" | — |
| `sticky` | boolean | 可选 | — | true=常驻直到用户关闭；error 或带 action 同样常驻（由客户端自绘栈承接） |
| `action` | object | 可选 | — | — |

### `data.remove`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `kind` |  | 必填 | 取值 "marks" / "bookmarks" / "wrongbook" / "tags" | — |
| `ids` | array<string> | 必填 | 至少 1 项；至多 200 项 | — |
| `acknowledge` | boolean | 可选 | — | — |

### `data.removeWhere`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `kind` |  | 必填 | 取值 "marks" / "bookmarks" / "wrongbook" / "tags" | — |
| `filter` | object | 必填 | — | 按 kind 白名单的过滤对象：marks 支持 lecture/color/keyword；bookmarks 支持 lecture/keyword；wrongbook 支持 lecture/difficulty/mastered/dueBefore/keyword；tags 支持 lecture/name/keyword。未知键、空对象、空或纯空白 keyword 均回 bad-request 且零写入。 |
| `dryRun` | boolean | 可选 | — | — |
| `acknowledge` | boolean | 可选 | — | — |

### `data.undo`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `kind` |  | 必填 | 取值 "marks" / "bookmarks" / "wrongbook" / "tags" / "progress" / "drag-overlay" / "collections" | — |
| `steps` | integer | 可选 | ≥ 1；≤ 64 | — |

### `data.batch`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `steps` | array<object> | 必填 | 至少 1 项；至多 100 项 | — |
| `stopOnError` | boolean | 可选 | — | — |
| `idempotencyKey` | string | 可选 | 长度 ≥ 1 | 幂等键：同键且规范参数相同（忽略本键与 acknowledge）在 10 分钟 / 256 条进程内缓存内只执行一次，重放首次成功结果并在 diagnostics.replayed 标记 true；同键不同参数回 idempotency-key-conflict；失败结果不缓存；缓存不落盘，进程重启失效。 |
| `acknowledge` | boolean | 可选 | — | — |

### `meta.catalog`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `domain` | string | 可选 | — | — |
| `channel` |  | 可选 | 取值 "service" / "rpc" / "tool" | — |
| `includeInternal` | boolean | 可选 | — | — |
| `subject` | string | 可选 | — | — |

### `meta.describe`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `op` | string | 必填 | 长度 ≥ 1 | — |
| `format` |  | 可选 | 取值 "json-schema" / "zod-source" | — |

### `meta.health`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `include` | array<any> | 可选 | — | — |
| `revealPaths` | boolean | 可选 | — | — |

### `admin.reindex`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `scope` |  | 可选 | 取值 "examples" / "fulltext" / "all" | — |
| `force` | boolean | 可选 | — | — |

### `event.poll`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `sinceSeq` | integer | 可选 | ≥ 0 | — |
| `topics` | array<string> | 可选 | — | — |
| `waitMs` | integer | 可选 | ≥ 0；≤ 25000 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 200 | — |

### `intent.poll`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `sinceSeq` | integer | 可选 | ≥ 0 | — |
| `waitMs` | integer | 可选 | ≥ 0；≤ 25000 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 32 | — |

### `intent.ack`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `seq` | integer | 必填 | ≥ 1 | — |
| `result` | object | 必填 | — | — |

### `content.segment`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `fromBlock` | string | 可选 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `count` | integer | 可选 | ≥ 1；≤ 100 | — |

### `content.example`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `withAnswer` | boolean | 可选 | — | — |

### `catalog.chapter`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 长度 ≥ 1 | — |

### `wrongbook.due`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `within` | integer | 可选 | ≥ 1；≤ 365 | — |
| `includeMastered` | boolean | 可选 | — | — |

### `query.tags`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `name` | string | 可选 | — | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |

### `marks.add`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `quote` | string | 必填 | 长度 ≥ 1 | — |
| `prefix` | string | 可选 | — | — |
| `suffix` | string | 可选 | — | — |
| `color` |  | 可选 | 取值 "green" / "amber" | — |
| `note` | string | 可选 | — | — |

### `marks.update`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 长度 ≥ 1 | — |
| `color` |  | 可选 | 取值 "green" / "amber" | — |
| `note` | string | 可选 | — | — |

### `bookmarks.upsert`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `anchor` | string | 可选 | — | — |
| `title` | string | 可选 | — | — |
| `note` | string | 可选 | — | — |

### `wrongbook.add`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `label` | string | 可选 | — | — |
| `difficulty` |  | 可选 | 取值 "easy" / "medium" / "hard" | — |
| `note` | string | 可选 | — | — |

### `wrongbook.grade`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 长度 ≥ 1 | — |
| `result` |  | 必填 | 取值 "correct" / "wrong" | — |

### `wrongbook.update`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 长度 ≥ 1 | — |
| `mastered` | boolean | 可选 | — | — |
| `note` | string | 可选 | — | — |
| `difficulty` |  | 可选 | 取值 "easy" / "medium" / "hard" | — |

### `tags.upsert`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `name` | string | 必填 | 长度 ≥ 1 | — |
| `color` | string | 可选 | — | — |
| `note` | string | 可选 | — | — |
| `targets` | array<object> | 可选 | — | — |
| `mode` |  | 可选 | 取值 "merge" / "replace" | — |

### `tags.detach`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `name` | string | 必填 | 长度 ≥ 1 | — |
| `targets` | array<object> | 可选 | — | — |
| `all` | boolean | 可选 | — | — |

### `tags.rename`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `name` | string | 必填 | 长度 ≥ 1 | — |
| `newName` | string | 必填 | 长度 ≥ 1 | — |
| `mergePolicy` |  | 可选 | 取值 "merge" / "reject" | — |

### `tags.delete`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `name` | string | 必填 | 长度 ≥ 1 | — |
| `acknowledge` | boolean | 可选 | — | — |

### `progress.set`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `anchor` | string | 可选 | — | — |
| `scrollRatio` | number | 必填 | ≥ 0；≤ 1 | — |

### `edit.apply`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `op` | object | 必填 | — | — |

### `edit.undo`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `direction` |  | 可选 | 取值 "undo" / "redo" | — |
| `steps` | integer | 可选 | ≥ 1；≤ 64 | — |

### `edit.list`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `include` | array<any> | 可选 | — | — |

### `drag.apply`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `moves` | array<object> | 必填 | 至少 1 项 | — |

### `drag.list`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |

### `export.run`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `include` | array<any> | 必填 | 至少 1 项 | — |
| `target` | string | 可选 | — | — |
| `rebuildMath` | boolean | 可选 | — | — |
| `acknowledge` | boolean | 可选 | — | — |

### `export.print`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `scope` |  | 可选 | 取值 "lecture" / "digest" | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |

### `quiz.draw`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `count` | integer | 可选 | ≥ 1；≤ 50 | — |
| `source` |  | 可选 | 取值 "wrongbook" / "examples" / "mixed" | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `difficulty` |  | 可选 | 取值 "easy" / "medium" / "hard" | — |
| `excludeMastered` | boolean | 可选 | — | — |
| `seed` | integer | 可选 | ≥ 0 | — |

### `quiz.submit`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `sessionId` | string | 必填 | 长度 ≥ 1 | — |
| `answers` | array<object> | 必填 | 至少 1 项 | — |
| `autoCollect` | boolean | 可选 | — | — |

### `quiz.history`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `since` | string | 可选 | 格式 date-time | — |
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |

### `stats.overview`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `chapter` | string | 可选 | — | 章 id（如 ch1）；与 lecture 同时给出时取交集；未知章返回空/零统计（不会退化为全量）。 |
| `include` | array<any> | 可选 | — | — |
| `days` | integer | 可选 | ≥ 1；≤ 90 | — |

### `math.get`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `mathIndex` | integer | 可选 | ≥ 0 | — |

### `math.copy`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `mathIndex` | integer | 必填 | ≥ 0 | — |

### `math.zoom`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `lecture` | string | 必填 | 格式 ^l[0-9]+$ | — |
| `blockId` | string | 必填 | 格式 ^l[0-9]+-[a-z0-9][a-z0-9-]*$ | — |
| `mathIndex` | integer | 必填 | ≥ 0 | — |
| `scale` | number | 可选 | ≥ 1；≤ 4 | — |

### `ai.collect`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `include` | array<any> | 必填 | 至少 1 项 | — |
| `lecture` | string | 可选 | 格式 ^l[0-9]+$ | — |
| `blockIds` | array<string> | 可选 | — | — |
| `onlyPending` | boolean | 可选 | — | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |

### `wrongbook.batchAdd`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `expectedRevision` | object | 可选 | — | — |

### `wrongbook.batchGrade`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |

### `timeline.query`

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

### `timeline.get`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 可选 | 长度 ≥ 1 | — |
| `entryId` | string | 可选 | 长度 ≥ 1 | — |
| `op` | string | 可选 | 长度 ≥ 1 | — |

### `timeline.stats`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `from` | string | 可选 | 格式 date-time | — |
| `to` | string | 可选 | 格式 date-time | — |
| `groupBy` |  | 可选 | 取值 "kind" / "op" / "day" | — |
| `kinds` | array<any> | 可选 | — | — |

### `collection.save`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `source` | object | 可选 | — | — |

### `collection.list`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `offset` | integer | 可选 | ≥ 0 | — |
| `limit` | integer | 可选 | ≥ 1；≤ 64 | — |

### `collection.remove`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `id` | string | 必填 | 格式 ^col-[0-9]{13}-[0-9]{3}$ | — |

### `collection.open`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `source` | object | 可选 | — | — |

### `digest.renderCollection`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `items` | array<object> | 必填 | 至少 1 项；至多 200 项 | — |
| `title` | string | 可选 | — | — |

### `query.unified`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `text` | string | 必填 | 长度 ≥ 1 | — |
| `include` | array<any> | 可选 | — | — |
| `limit` | integer | 可选 | ≥ 1；≤ 500 | — |
| `offset` | integer | 可选 | ≥ 0 | 续取起点（上一页返回的 nextOffset）；0 表示从头取。 |

### `ui.result`

| 参数 | 类型 | 必填 | 约束 | 说明 |
|---|---|---|---|---|
| `title` | string | 必填 | 长度 ≥ 1 | — |
| `origin` |  | 可选 | 取值 "ai" / "user" | — |
| `rows` | array<object> | 必填 | 至多 200 项 | — |
| `source` | object | 可选 | — | — |
