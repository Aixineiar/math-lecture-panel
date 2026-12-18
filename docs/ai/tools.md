<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->
# 工具面（22 组 / 72 操作）

模型看到的工具名固定为 `math_lecture_*`，每个工具有一个 `action` 参数选择具体操作，其余参数按成员操作合并。参数表只把 `action` 列为必填，各 action 自己的必填项由 host 侧校验；`dangerous: true` 的 action 须显式传 `acknowledge: true`，否则回 `confirmation-required` 而不执行。

## 首轮提示 token（AIAPI A3.1 口径）

| 项 | 值 |
|---|---|
| 分组数 | 22 |
| 工具操作数 | 72 |
| tokens22 | 6902 |
| tokens20（基线二十组） | 6293 |
| 净增 | 609 |
| schema 长度（UTF-16 码元，度量分子） | 27590 |
| schema 大小（UTF-8 字节，体积参考） | 33510 |

度量式：`ceil(JSON.stringify(tools).length / 4) + 4`（`estimateToolsTokens`，CHARS_PER_TOKEN=4，BLOCK_OVERHEAD=4）。分子用的是字符串长度，即 UTF-16 码元数；把码元数当字节数会得到偏大的 24212 一类数字，两者不可混用。

## 分组总表

| 工具 | action 映射 | 说明 |
|---|---|---|
| `math_lecture_lookup` | locate=query.locate<br>fulltext=query.fulltext<br>unified=query.unified | 按「第3讲」「例三」「洛必达」这类输入在讲义里找位置。action=locate 回讲次与例题候选（单份 candidates＋count/total，默认 20 条，用 limit 调整）；action=fulltext 在正文、注释、答案里做全文检索；action=unified 一次扇出到讲次、例题、全文、书签、标记、错题、标签与时间线八个分支，每行带章名/讲次/块标签路径。 |
| `math_lecture_catalog` | list=catalog.list<br>chapter=catalog.chapter | 列讲义目录。action=list 回讲次清单、章归属与数据文件夹识别报告；action=chapter 按章 id 读本章目录（章名与本章各讲）。 |
| `math_lecture_content` | read=catalog.read<br>block=catalog.block<br>blocks=query.blocks<br>math=math.get<br>segment=content.segment<br>example=content.example | 取内容。action=read 读一讲的块清单与内容源；action=block 只读单块（讲次大时优先用它）；action=blocks 跨讲按类型与关键字查块；action=math 取某块 content[].html 里的公式 LaTeX（本版公式多内嵌 $...$，空取数时回 note 说明改用 content.block）；action=segment 按块分段读一讲正文（大讲优先，避免整讲体积，回 total 与 truncated）；action=example 读一条例题块的题干与答案 HTML（withAnswer:false 只回题干）。action=read/block 的讲次可写 lecture 或 key（等价，任给其一）。 |
| `math_lecture_examples` | list=query.examples | 列全部例题，可按讲次（lecture）与难度（difficulty）筛选；不支持章与关键字。返回 items 与 total，默认每页 20 条，用 limit/offset 分页并按 nextOffset 续取。 |
| `math_lecture_wrongbook` | add=wrongbook.add<br>grade=wrongbook.grade<br>update=wrongbook.update<br>summary=wrongbook.summary<br>query=query.wrongbook<br>due=wrongbook.due<br>batchAdd=wrongbook.batchAdd<br>batchGrade=wrongbook.batchGrade | 错题本。action=summary 取计数与到期队列（只读）；action=query 按讲次/难度/掌握态分页查条目（只读）；action=due 按 within 天数取到期复习队列（只读，默认 7 天含逾期）；action=add 收一道题；action=batchAdd 批量收题（1..200 条，一次写盘一次 revision）；action=grade 判分并推进复习阶段；action=batchGrade 批量判分（1..200 条，任一条 id 不存在整批不写）；action=update 改掌握态或备注。 |
| `math_lecture_marks` | add=marks.add<br>update=marks.update<br>query=query.marks | 正文标记（选中文字后的绿/黄高亮）。action=add 新增一条，action=update 改颜色或备注，action=query 分页查条目。 |
| `math_lecture_bookmarks` | upsert=bookmarks.upsert<br>query=query.bookmarks | 书签。action=upsert 写入或更新某处书签，action=query 分页查条目。 |
| `math_lecture_tags` | upsert=tags.upsert<br>detach=tags.detach<br>rename=tags.rename<br>delete=tags.delete（危险）<br>query=query.tags | 标签。action=upsert 写入或合并标签（targets 带讲次/块、mode 选 merge/replace），action=detach 摘除目标，action=rename 改名（默认冲突即拒，mergePolicy=merge 可并入同名标签），action=delete 删除标签（高风险：须带 acknowledge:true，由用户确认后才执行），action=query 分页查标签。五条均已实现，标签落 tags sidecar（stats.overview 的 counts.tags 与 state.snapshot 的 tags 读同一份数据）。 |
| `math_lecture_progress` | set=progress.set<br>query=query.progress | 阅读进度。action=set 记录某讲的块与滚动比例，action=query 分页查各讲进度。 |
| `math_lecture_data` | read=data.read<br>remove=data.remove（危险）<br>removeWhere=data.removeWhere（危险）<br>undo=data.undo<br>batch=data.batch | 通用 sidecar 数据面。action=read 读一个 kind 的信封（只读）；action=remove 按 id 删条目（破坏性：须带 acknowledge:true，由用户确认后才执行）；action=removeWhere 按筛选批量删（高风险：须带 acknowledge:true 且 filter 非空、只含该 kind 的白名单键，未知键或空/纯空白 keyword 回 bad-request）；action=undo 撤销最近一次写操作（支持新增 remove、修改 snapshot、进度/拖拽快照与 collections 增删，空栈回 not-found）；action=batch 多步提交（任一步为 data.remove 或 data.removeWhere 时整批同样须 acknowledge:true；返回 committed/skipped/failed 与「已提交 N 步、跳过 M 步」摘要，中途失败的步骤在 results 里，stopOnError 时后续步骤不进 results；顶层 idempotencyKey 在 10 分钟/256 条进程内缓存内同键同参只执行一次并可重放）。整份覆写不在工具面（危险且无域语义），AI 写走各域操作。 |
| `math_lecture_nav` | tab=nav.tab<br>jump=nav.jump<br>sideView=nav.sideView<br>find=nav.find<br>select=nav.select | 面板导航与界面动作（在浏览器里执行，host 经意图队列转发）。action=tab 开关页签（close 回执的 openTabs 是关闭后剩余页签，activeKey/changed 同步反映真实状态）；action=jump 跳转（目标优先级 blockId>anchor>ratio 只取最高；found:true 仅在 blockId/anchor 桥确认成功或 ratio 回报 applied===true 时成立；新开/隐藏/未就绪页签先排队并回 found:false,pending:true,tabOpened，已就绪活动页签即时失败回 found:false,pending:false；behavior 保留）；action=sideView 切侧栏视图（view 取 toc/bookmarks/marks/progress/recognition/examples/wrongbook）；action=find 篇内查找；action=select 定位并选中一段原文。 |
| `math_lecture_state` | current=state.current<br>snapshot=state.snapshot | 面板状态。action=current 取最近一次上报的当前页签、视口与 UI 状态（ui.bars 为四键 {query,tabs,reader,status} 的展开标记：true=显示/展开、false=折叠，与 ui.set bars 同向；全屏时四键均为 false；bars 改变即时上报，不等心跳）；action=snapshot 取错题、例题、标记、书签、标签、进度与目录的聚合快照，其中 tags 读 tags sidecar 的真实统计（total 为标签条目数、names 为标签名、revision 为版本号）。 |
| `math_lecture_ui` | set=ui.set<br>toast=ui.toast<br>result=ui.result | 界面动作（在浏览器里执行）。action=set 改一个界面开关（主题、风格、全屏、侧栏、bars、tocExamples；bars 的 value 为四键齐全对象 {query,tabs,reader,status}，true=显示/展开、false=折叠，与 state.current.ui.bars 同向，无变化或全屏下尝试改 bars 回 applied:false 且不写存储/LS，editMode/panelFocus 回 capability-unsupported）；action=toast 弹一条提示（tone=error、sticky:true 或带 action 的提示由面板自绘栈常驻到用户关闭或执行 action，回执含 persistent:boolean；普通 success/info 可短时）；action=result 把一批查询结果推成面板结果面（AI 徽章、关闭叉回原视图，最多 200 行）。 |
| `math_lecture_meta` | catalog=meta.catalog<br>describe=meta.describe<br>health=meta.health<br>recognize=admin.recognize<br>reindex=admin.reindex | 能力发现与运维。action=catalog 列操作清单（按域、通道、是否含内部操作过滤）；action=describe 取单个操作的完整定义（format=zod-source 本版只把 JSON Schema 串化，不产出 zod 源码）；action=health 取配置、索引、缓存、桥、学科、意图队列与暂缓功能状态；action=recognize 重新识别数据文件夹；action=reindex 重建查询索引。 |
| `math_lecture_overlay` | apply=edit.apply<br>undo=edit.undo<br>list=edit.list<br>dragApply=drag.apply<br>dragList=drag.list | 正文覆盖层。action=apply 提交一条编辑操作，action=undo 撤销或重做，action=list 列已应用操作与撤销栈，action=dragApply 提交拖拽移动，action=dragList 列拖拽结果。 |
| `math_lecture_export` | run=export.run（危险）<br>print=export.print | 导出。action=run 把编辑/拖拽覆盖层写回并导出 out/export/ 新单文件（高风险：须带 acknowledge:true；原讲义与 data/ 不动；target 只许项目内 out/export/）；action=print 触发打印（本波尚未实现，调用回 capability-unsupported；面板接 handler 后改回）。 |
| `math_lecture_quiz` | draw=quiz.draw<br>submit=quiz.submit<br>history=quiz.history | 自测。action=draw 抽一组题，action=submit 交卷（可自动收错题），action=history 分页查历史。三条均已实现：会话只存在宿主进程内存，宿主重启即清空（历史一并清空）；交卷时错题自动收进错题本（wrongbook），可用 math_lecture_wrongbook 复查。 |
| `math_lecture_stats` | overview=stats.overview | 学习统计总览：计数、掌握率、覆盖度、复习排期与近期活动。coverage.lecturesRead 是「读完」讲数（scrollRatio ≥ 0.99），不是有进度的讲数；tags.total 是 tags sidecar 的真实标签条目数；review 与 activity 按 days 窗口取真数据。 |
| `math_lecture_events` | poll=event.poll | 长轮询取事件流（data.* / nav.* / ui.* / edit.* / quiz.* / admin.*），可按 sinceSeq 续读。只覆盖进程内环形队列，宿主重启后序号归零；要查更早的落盘历史用 `math_lecture_timeline`。 |
| `math_lecture_ai` | collect=ai.collect | 按当前筛选取一份 AI 可读的学习数据摘要（错题、标记、书签）。 |
| `math_lecture_timeline` | query=timeline.query<br>get=timeline.get<br>stats=timeline.stats | 时间线（追加日志）。action=query 按 kind/op/讲次/条目/时间区间分页查事件；action=get 按事件 id 或条目 id 取事件（add 与 remove 事件带条目快照）；action=stats 按 kind、op 或天聚合计数。数据来自落盘追加日志，可追溯更早；要看本次进程内实时事件流用 `math_lecture_events`。 |
| `math_lecture_collection` | open=collection.open<br>save=collection.save<br>list=collection.list<br>remove=collection.remove | 题目集合。action=open 按选择集开一个集合页签（在浏览器里渲染，经意图队列代理）；action=save 保存集合定义；action=list 分页查已保存的集合；action=remove 删定义（打开中的实例不受影响）。 |

## 分组明细

### `math_lecture_lookup`

按「第3讲」「例三」「洛必达」这类输入在讲义里找位置。action=locate 回讲次与例题候选（单份 candidates＋count/total，默认 20 条，用 limit 调整）；action=fulltext 在正文、注释、答案里做全文检索；action=unified 一次扇出到讲次、例题、全文、书签、标记、错题、标签与时间线八个分支，每行带章名/讲次/块标签路径。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `locate` | `query.locate` | read | service/rpc/tool | — | 否 |
| `fulltext` | `query.fulltext` | read | service/rpc/tool | — | 否 |
| `unified` | `query.unified` | read | service/rpc/tool | text | 否 |

### `math_lecture_catalog`

列讲义目录。action=list 回讲次清单、章归属与数据文件夹识别报告；action=chapter 按章 id 读本章目录（章名与本章各讲）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `list` | `catalog.list` | read | service/rpc/tool | — | 否 |
| `chapter` | `catalog.chapter` | read | service/rpc/tool | id | 否 |

### `math_lecture_content`

取内容。action=read 读一讲的块清单与内容源；action=block 只读单块（讲次大时优先用它）；action=blocks 跨讲按类型与关键字查块；action=math 取某块 content[].html 里的公式 LaTeX（本版公式多内嵌 $...$，空取数时回 note 说明改用 content.block）；action=segment 按块分段读一讲正文（大讲优先，避免整讲体积，回 total 与 truncated）；action=example 读一条例题块的题干与答案 HTML（withAnswer:false 只回题干）。action=read/block 的讲次可写 lecture 或 key（等价，任给其一）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `read` | `catalog.read` | read | service/rpc/tool | — | 否 |
| `block` | `catalog.block` | read | service/rpc/tool | — | 否 |
| `blocks` | `query.blocks` | read | service/rpc/tool | — | 否 |
| `math` | `math.get` | read | service/rpc/tool | lecture, blockId | 否 |
| `segment` | `content.segment` | read | service/rpc/tool | — | 否 |
| `example` | `content.example` | read | service/rpc/tool | lecture, blockId | 否 |

### `math_lecture_examples`

列全部例题，可按讲次（lecture）与难度（difficulty）筛选；不支持章与关键字。返回 items 与 total，默认每页 20 条，用 limit/offset 分页并按 nextOffset 续取。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `list` | `query.examples` | read | service/rpc/tool | — | 否 |

### `math_lecture_wrongbook`

错题本。action=summary 取计数与到期队列（只读）；action=query 按讲次/难度/掌握态分页查条目（只读）；action=due 按 within 天数取到期复习队列（只读，默认 7 天含逾期）；action=add 收一道题；action=batchAdd 批量收题（1..200 条，一次写盘一次 revision）；action=grade 判分并推进复习阶段；action=batchGrade 批量判分（1..200 条，任一条 id 不存在整批不写）；action=update 改掌握态或备注。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `add` | `wrongbook.add` | write | service/rpc/tool | lecture, blockId | 否 |
| `grade` | `wrongbook.grade` | write | service/rpc/tool | id, result | 否 |
| `update` | `wrongbook.update` | write | service/rpc/tool | id | 否 |
| `summary` | `wrongbook.summary` | read | service/rpc/tool | — | 否 |
| `query` | `query.wrongbook` | read | service/rpc/tool | — | 否 |
| `due` | `wrongbook.due` | read | service/rpc/tool | — | 否 |
| `batchAdd` | `wrongbook.batchAdd` | write | service/rpc/tool | items | 否 |
| `batchGrade` | `wrongbook.batchGrade` | write | service/rpc/tool | items | 否 |

### `math_lecture_marks`

正文标记（选中文字后的绿/黄高亮）。action=add 新增一条，action=update 改颜色或备注，action=query 分页查条目。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `add` | `marks.add` | write | service/rpc/tool | lecture, blockId, quote | 否 |
| `update` | `marks.update` | write | service/rpc/tool | id | 否 |
| `query` | `query.marks` | read | service/rpc/tool | — | 否 |

### `math_lecture_bookmarks`

书签。action=upsert 写入或更新某处书签，action=query 分页查条目。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `upsert` | `bookmarks.upsert` | write | service/rpc/tool | lecture, blockId | 否 |
| `query` | `query.bookmarks` | read | service/rpc/tool | — | 否 |

### `math_lecture_tags`

标签。action=upsert 写入或合并标签（targets 带讲次/块、mode 选 merge/replace），action=detach 摘除目标，action=rename 改名（默认冲突即拒，mergePolicy=merge 可并入同名标签），action=delete 删除标签（高风险：须带 acknowledge:true，由用户确认后才执行），action=query 分页查标签。五条均已实现，标签落 tags sidecar（stats.overview 的 counts.tags 与 state.snapshot 的 tags 读同一份数据）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `upsert` | `tags.upsert` | write | service/rpc/tool | name | 否 |
| `detach` | `tags.detach` | write | service/rpc/tool | name | 否 |
| `rename` | `tags.rename` | write | service/rpc/tool | name, newName | 否 |
| `delete` | `tags.delete` | danger | service/rpc/tool | name | 是 |
| `query` | `query.tags` | read | service/rpc/tool | — | 否 |

### `math_lecture_progress`

阅读进度。action=set 记录某讲的块与滚动比例，action=query 分页查各讲进度。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `set` | `progress.set` | write | service/rpc/tool | lecture, blockId, scrollRatio | 否 |
| `query` | `query.progress` | read | service/rpc/tool | — | 否 |

### `math_lecture_data`

通用 sidecar 数据面。action=read 读一个 kind 的信封（只读）；action=remove 按 id 删条目（破坏性：须带 acknowledge:true，由用户确认后才执行）；action=removeWhere 按筛选批量删（高风险：须带 acknowledge:true 且 filter 非空、只含该 kind 的白名单键，未知键或空/纯空白 keyword 回 bad-request）；action=undo 撤销最近一次写操作（支持新增 remove、修改 snapshot、进度/拖拽快照与 collections 增删，空栈回 not-found）；action=batch 多步提交（任一步为 data.remove 或 data.removeWhere 时整批同样须 acknowledge:true；返回 committed/skipped/failed 与「已提交 N 步、跳过 M 步」摘要，中途失败的步骤在 results 里，stopOnError 时后续步骤不进 results；顶层 idempotencyKey 在 10 分钟/256 条进程内缓存内同键同参只执行一次并可重放）。整份覆写不在工具面（危险且无域语义），AI 写走各域操作。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `read` | `data.read` | read | service/rpc/tool | — | 否 |
| `remove` | `data.remove` | danger | service/rpc/tool | kind, ids | 是 |
| `removeWhere` | `data.removeWhere` | danger | service/rpc/tool | kind, filter | 是 |
| `undo` | `data.undo` | write | service/rpc/tool | kind | 否 |
| `batch` | `data.batch` | write | service/rpc/tool | steps | 否 |

### `math_lecture_nav`

面板导航与界面动作（在浏览器里执行，host 经意图队列转发）。action=tab 开关页签（close 回执的 openTabs 是关闭后剩余页签，activeKey/changed 同步反映真实状态）；action=jump 跳转（目标优先级 blockId>anchor>ratio 只取最高；found:true 仅在 blockId/anchor 桥确认成功或 ratio 回报 applied===true 时成立；新开/隐藏/未就绪页签先排队并回 found:false,pending:true,tabOpened，已就绪活动页签即时失败回 found:false,pending:false；behavior 保留）；action=sideView 切侧栏视图（view 取 toc/bookmarks/marks/progress/recognition/examples/wrongbook）；action=find 篇内查找；action=select 定位并选中一段原文。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `tab` | `nav.tab` | write | rpc/tool | action, target | 否 |
| `jump` | `nav.jump` | write | rpc/tool | lecture | 否 |
| `sideView` | `nav.sideView` | write | rpc/tool | view | 否 |
| `find` | `nav.find` | write | rpc/tool | text | 否 |
| `select` | `nav.select` | write | rpc/tool | lecture, blockId, quote | 否 |

### `math_lecture_state`

面板状态。action=current 取最近一次上报的当前页签、视口与 UI 状态（ui.bars 为四键 {query,tabs,reader,status} 的展开标记：true=显示/展开、false=折叠，与 ui.set bars 同向；全屏时四键均为 false；bars 改变即时上报，不等心跳）；action=snapshot 取错题、例题、标记、书签、标签、进度与目录的聚合快照，其中 tags 读 tags sidecar 的真实统计（total 为标签条目数、names 为标签名、revision 为版本号）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `current` | `state.current` | read | service/rpc/tool | — | 否 |
| `snapshot` | `state.snapshot` | read | service/rpc/tool | — | 否 |

### `math_lecture_ui`

界面动作（在浏览器里执行）。action=set 改一个界面开关（主题、风格、全屏、侧栏、bars、tocExamples；bars 的 value 为四键齐全对象 {query,tabs,reader,status}，true=显示/展开、false=折叠，与 state.current.ui.bars 同向，无变化或全屏下尝试改 bars 回 applied:false 且不写存储/LS，editMode/panelFocus 回 capability-unsupported）；action=toast 弹一条提示（tone=error、sticky:true 或带 action 的提示由面板自绘栈常驻到用户关闭或执行 action，回执含 persistent:boolean；普通 success/info 可短时）；action=result 把一批查询结果推成面板结果面（AI 徽章、关闭叉回原视图，最多 200 行）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `set` | `ui.set` | write | rpc/tool | key, value | 否 |
| `toast` | `ui.toast` | write | rpc/tool | text | 否 |
| `result` | `ui.result` | write | rpc/tool | title, rows | 否 |

### `math_lecture_meta`

能力发现与运维。action=catalog 列操作清单（按域、通道、是否含内部操作过滤）；action=describe 取单个操作的完整定义（format=zod-source 本版只把 JSON Schema 串化，不产出 zod 源码）；action=health 取配置、索引、缓存、桥、学科、意图队列与暂缓功能状态；action=recognize 重新识别数据文件夹；action=reindex 重建查询索引。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `catalog` | `meta.catalog` | read | service/rpc/tool | — | 否 |
| `describe` | `meta.describe` | read | service/rpc/tool | op | 否 |
| `health` | `meta.health` | read | service/rpc/tool | — | 否 |
| `recognize` | `admin.recognize` | read | service/rpc/tool | — | 否 |
| `reindex` | `admin.reindex` | write | service/rpc/tool | — | 否 |

### `math_lecture_overlay`

正文覆盖层。action=apply 提交一条编辑操作，action=undo 撤销或重做，action=list 列已应用操作与撤销栈，action=dragApply 提交拖拽移动，action=dragList 列拖拽结果。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `apply` | `edit.apply` | write | service/rpc/tool | lecture, op | 否 |
| `undo` | `edit.undo` | write | service/rpc/tool | lecture | 否 |
| `list` | `edit.list` | read | service/rpc/tool | — | 否 |
| `dragApply` | `drag.apply` | write | service/rpc/tool | lecture, moves | 否 |
| `dragList` | `drag.list` | read | service/rpc/tool | — | 否 |

### `math_lecture_export`

导出。action=run 把编辑/拖拽覆盖层写回并导出 out/export/ 新单文件（高风险：须带 acknowledge:true；原讲义与 data/ 不动；target 只许项目内 out/export/）；action=print 触发打印（本波尚未实现，调用回 capability-unsupported；面板接 handler 后改回）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `run` | `export.run` | danger | service/rpc/tool | lecture, include | 是 |
| `print`（未实现） | `export.print` | write | rpc/tool | — | 否 |

### `math_lecture_quiz`

自测。action=draw 抽一组题，action=submit 交卷（可自动收错题），action=history 分页查历史。三条均已实现：会话只存在宿主进程内存，宿主重启即清空（历史一并清空）；交卷时错题自动收进错题本（wrongbook），可用 math_lecture_wrongbook 复查。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `draw` | `quiz.draw` | read | service/rpc/tool | — | 否 |
| `submit` | `quiz.submit` | write | service/rpc/tool | sessionId, answers | 否 |
| `history` | `quiz.history` | read | service/rpc/tool | — | 否 |

### `math_lecture_stats`

学习统计总览：计数、掌握率、覆盖度、复习排期与近期活动。coverage.lecturesRead 是「读完」讲数（scrollRatio ≥ 0.99），不是有进度的讲数；tags.total 是 tags sidecar 的真实标签条目数；review 与 activity 按 days 窗口取真数据。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `overview` | `stats.overview` | read | service/rpc/tool | — | 否 |

### `math_lecture_events`

长轮询取事件流（data.* / nav.* / ui.* / edit.* / quiz.* / admin.*），可按 sinceSeq 续读。只覆盖进程内环形队列，宿主重启后序号归零；要查更早的落盘历史用 `math_lecture_timeline`。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `poll` | `event.poll` | read | service/rpc/tool | — | 否 |

### `math_lecture_ai`

按当前筛选取一份 AI 可读的学习数据摘要（错题、标记、书签）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `collect` | `ai.collect` | read | service/rpc/tool | include | 否 |

### `math_lecture_timeline`

时间线（追加日志）。action=query 按 kind/op/讲次/条目/时间区间分页查事件；action=get 按事件 id 或条目 id 取事件（add 与 remove 事件带条目快照）；action=stats 按 kind、op 或天聚合计数。数据来自落盘追加日志，可追溯更早；要看本次进程内实时事件流用 `math_lecture_events`。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `query` | `timeline.query` | read | service/rpc/tool | — | 否 |
| `get` | `timeline.get` | read | service/rpc/tool | — | 否 |
| `stats` | `timeline.stats` | read | service/rpc/tool | — | 否 |

### `math_lecture_collection`

题目集合。action=open 按选择集开一个集合页签（在浏览器里渲染，经意图队列代理）；action=save 保存集合定义；action=list 分页查已保存的集合；action=remove 删定义（打开中的实例不受影响）。

| action | 操作 | kind | 通道 | 必填 | 危险 |
|---|---|---|---|---|---|
| `open` | `collection.open` | write | rpc/tool | title, items | 否 |
| `save` | `collection.save` | write | service/rpc/tool | title, items | 否 |
| `list` | `collection.list` | read | service/rpc/tool | — | 否 |
| `remove` | `collection.remove` | write | service/rpc/tool | id | 否 |


## 未实现骨架（工具面）

下列工具动作已在组内登记，但本波尚未落地；调用即回 reason `capability-unsupported`、错误码 `gateway/capability-unsupported`，不产生写副作用：

| 工具组 | action | 操作 |
|---|---|---|
| `math_lecture_export` | `print` | `export.print` |

## 工具名清单

- `math_lecture_lookup`
- `math_lecture_catalog`
- `math_lecture_content`
- `math_lecture_examples`
- `math_lecture_wrongbook`
- `math_lecture_marks`
- `math_lecture_bookmarks`
- `math_lecture_tags`
- `math_lecture_progress`
- `math_lecture_data`
- `math_lecture_nav`
- `math_lecture_state`
- `math_lecture_ui`
- `math_lecture_meta`
- `math_lecture_overlay`
- `math_lecture_export`
- `math_lecture_quiz`
- `math_lecture_stats`
- `math_lecture_events`
- `math_lecture_ai`
- `math_lecture_timeline`
- `math_lecture_collection`
