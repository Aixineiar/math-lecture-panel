# NX 操作注册表与 schema 冻结草案（UP-1 功能六项）

| 项 | 值 |
|---|---|
| 项目目录 | $REPO_ROOT |
| 编制日期 | 2026-12-01 |
| 编制者 | flash-nx00（NX-00 规格冻结代理，只读分析） |
| 文档状态 | 规格冻结草案（阶段4 准备批产出）。只定义不实现，实现由 NX-01..06 在 W10–W15 承接 |
| 上游依据 | D34 六项需求 → 20-feature-timeline-plan.md（方案）（已随历史审查记录清理）→ D48 批准（R1–R12 全取 a） |
| 真相源 | 20-feature-timeline-plan.md（已随历史审查记录清理）、worklog/p4-feature-planner.md（已随历史审查记录清理）、worklog/lead-decisions.md（D34/D48）（已随历史审查记录清理）、AIAPI-math-lecture-panel.md（66 操作定义与三通道投影）（已随历史审查记录清理）、00-execution-baseline.md §④/§⑤（已随历史审查记录清理）、源码只读核对 |
| 纪律 | 本文件与 worklog/nx00-spec.md（已随历史审查记录清理）、evidence/nx00-spec/（已随历史审查记录清理） 三处之外零写入；源码/测试/配置/既有报告零改动 |
| 效力 | NX-01..06 的实现逐条对齐本规格；实现中发现本规格未覆盖的形态，先回本文件增补并走 lead 裁决，不得在实现里自行改写操作名、字段名或错误语义 |

## 〇、冻结范围与读法

### 0.1 本规格冻结什么

六项需求最终落成十条新操作、两份落盘契约、一条共享行结构与一套工具分组。本规格把它们的名字、域、参数、返回、错误子集、通道、副作用与幂等撤销语义一次冻结，NX-01..06 各波开工时按这一份施工。

模块文件名、内部函数划分、测试组织、索引结构、缓存淘汰次序由各 NX 卡自定。这些细节与注册表条目冲突时，以注册表条目为准。

### 0.2 术语

| 术语 | 含义 |
|---|---|
| ai-bus | 核心引擎层的操作定义容器（src/engine/node/ai-bus.mjs）。一份注册表条目投影出 Service 方法、RPC 描述符、Agent 工具三面（A1.1） |
| NX 操作 | 本规格新增的十条总线操作。它们与 AIAPI 66 操作同构，走同一份定义、同一套信封、同一套错误出口 |
| host 半操作 | 在 Node 运行时执行的操作，home 记为 host |
| client 半操作 | 在浏览器单闭包内执行的操作，home 记为 client。工具通道调用它时经意图队列代理到浏览器 |
| 三通道投影 | host Service 方法、client RPC 描述符、Agent 工具三面从同一条目生成。iframe 桥是第四投影面，NX 内零新增消息 |
| 意图队列 | host→client 的单向指令缓冲，client 经 intent.poll 长轮询取指令、经 intent.ack 回结果（A1.8） |
| 时间线事件 | 追加日志里的一行，记一次保存类操作的结果。事件经 entryId 与 revision 指向 sidecar 条目状态 |
| 集合页签 | 正文区页签的一种，展示按选择集渲染的题目集合。定义可临时存在内存，也可存入 sidecar |
| 选择集 | 有序的 {lecture, blockId} 列表，是集合页签与已保存定义的唯一内容载体 |
| 行结构 | 统一查询结果面、AI 结果面与集合目录共用的展示行形态，字段见 3.4 |
| 冻结面 | 跨波只增不改的既有契约：13 个 RPC 方法别名与参数名、6 个错误出口码、12 条桥消息、14 个 LS 键、config 5 键、六种 sidecar kind |
| 方法面差集基线 | tests/client/tk120-restore-allowed.test.mjs:215-276 的断言：面板方法表 12 项冻结，host 多出的一项恰为 searchFulltext |

## 一、与 AIAPI 66 操作的对齐

### 1.1 投影规则

NX 的十条操作全部按 A1.1 的投影规则生成，不另立平行通道。host 半操作的 Service 方法名、RPC 描述符 wire 名与操作名一一对应，命名取域与动词的 camelCase 拼接（timeline.query → timelineQuery）；工具通道的 handler 直调总线的 bus.invoke 入口，不另写一份逻辑。client 半操作没有 host Service 方法，工具通道经意图队列代理，队列项的 op 字段用操作全名（collection.open），不做方法名改写。

### 1.2 十条操作与既有 66 操作的关系

| NX 操作 | 域归属 | 与既有操作的关系 | 复用的机制 |
|---|---|---|---|
| timeline.query | 新域 timeline（第 24 域） | 过滤、排序、分页、输出裁剪沿用 A2.0 的公共口径；数据源是追加日志，不经 sidecar 读路径 | 分页输出与 channelDefaults |
| timeline.get | timeline | 单条目直取，形态对齐 data.read 的单 kind 读 | — |
| timeline.stats | timeline | 聚合口径对齐 stats.overview：一次遍历出结果，不循环调读操作 | — |
| collection.save | 新域 collection（第 25 域） | 写路径对齐 tags.upsert：条目判重、natural 幂等、undoable 进逆操作栈 | 新 kind 经 registerKind 校验 |
| collection.list | collection | 分页口径对齐 A2.0 公共分页输出 | — |
| collection.remove | collection | 形态对齐 data.remove：按 id 删单条、not-found、undoable | 逆操作栈 |
| collection.open | collection | 形态对齐 nav.tab：client 半、channels [rpc, tool]、工具经意图队列代理 | 意图队列 + 宿主 primitives |
| digest.renderCollection | 既有 digest 域 | 与 digest.render 同级同管线：internal、channels [service, rpc]、不注册工具 | collectDigestItems 的条目形态 + DigestCache |
| query.unified | 既有 query 域 | 一次扇出到 locate、fulltext、各 sidecar 查询与 timeline 的分支，locate 与 fulltext 的函数体不动 | 倒排索引与 sidecar 快照 |
| ui.result | 既有 ui 域 | 形态对齐 ui.toast：client 半、意图队列、不落 LS | 结果面与意图队列 |

### 1.3 新增后的总量账

| 口径 | 现状 | NX 后 | 变化来源 |
|---|---|---|---|
| 操作总数 | 66（业务 61 + 内部 5） | 76（业务 70 + 内部 6） | 业务加 9 条，内部加 digest.renderCollection 一条 |
| 域数 | 23 | 25 | timeline、collection 两个新域 |
| Agent 工具 | 20 | 22 | 新增 math_lecture_timeline、math_lecture_collection 两组；query.unified 并入 lookup，ui.result 并入 ui |
| Service 方法 | 13 | 21 | 八个 host 半操作各加一个方法 |
| 面板 RPC 描述符 | 12 | 21 | 八个新描述符，加 searchFulltext 经 query.fulltext 别名挂载 |

工具分组的口径见 2.8。首轮提示的 token 预算随工具数从 20 涨到 22，NX-06 按 A3.1 的度量口径复测一次并登记数值。

## 二、NX 操作注册表

### 2.0 公共约定

公共入参与 A2.0 逐字一致，本规格只引用不重定义：

```yaml
lecture:   {type: string, pattern: '^l[0-9]+$', 例: 'l3'}
blockId:   {type: string, pattern: '^l[0-9]+-[a-z0-9][a-z0-9-]*$', 例: 'l3-ex-2'}
filter公共: {lecture?, keyword?, offset: {integer, ≥0, default 0}, limit: {integer, 1..500, default 100, channelDefault(tool): 50}, sortBy, order: {asc|desc, default desc}}
分页输出:  {items: array, total: integer, offset: integer, limit: integer, truncated: boolean}
```

NX 新增的公共片段：

```yaml
事件过滤:  {kinds?: array<kind>, ops?: array<op>, lecture?, entryId?, from?: date-time, to?: date-time, order?: {asc|desc, default desc}}
选择集:    {items: array<{lecture, blockId}>, 1..200 项}
行结构:    nxRow（字段见 3.4）
```

枚举值与 AIAPI 的对齐口径：kind 取值扩到九种（既有六种 + collections + tags + quiz），时间线事件的 op 取值只在已声明动词集内（见 3.1）。

### 2.1 timeline 域（三条）

```yaml
- name: timeline.query
  用途: 时间线条件查询（全部 / 时间区间 / 操作类型 / 数据类别 / 条目）
  domain: timeline（新域，第 24 域）
  home: host | kind: read | channels: [service, rpc, tool]
  input:
    kinds: {type: array, items.enum: [wrongbook, bookmarks, marks, progress, collections, tags, quiz, edit-overlay, drag-overlay], required: false, 说明: 省略=全部}
    ops: {type: array, items.enum: [add, remove, update, restore, grade, save], required: false, 说明: 省略=全部已声明动词}
    lecture: {type: string, pattern: '^l[0-9]+$', required: false}
    entryId: {type: string, minLength: 1, required: false}
    from: {type: string, format: date-time, required: false, 说明: 闭区间起点}
    to: {type: string, format: date-time, required: false, 说明: 闭区间终点；from 晚于 to 时拒绝}
    offset: {type: integer, minimum: 0, default: 0}
    limit: {type: integer, minimum: 1, maximum: 500, default: 100, channelDefault(tool): 50}
    order: {enum: [asc, desc], default: desc, 说明: 按 at 排序}
  output: {items: [timelineEvent], total, offset, limit, truncated, nextOffset}
  errors: [bad-request, quota-exceeded]
  sideEffects: [] | idempotent: natural | undoable: false | confirm: none
  channelDefaults: {tool: {limit: 50}}
  adapt: [6, 9, 32, 33, 41]
  工具: math_lecture_timeline（action=query，read 级）
  例: {kinds: ['wrongbook'], ops: ['add', 'remove'], from: '2026-11-24T00:00:00Z', to: '2026-12-01T00:00:00Z'}
  说明: 单事件 snapshot ≤2KiB；工具通道输出超 64KiB 时置 truncated 并给 nextOffset 续取

- name: timeline.get
  用途: 取某事件的内容，或取某条目最近一条事件（判分与审计用）
  domain: timeline
  home: host | kind: read | channels: [service, rpc, tool]
  input:
    id: {type: string, required: false, 说明: 事件 id；与 entryId 二选一}
    entryId: {type: string, required: false, 说明: 条目 id；与 id 二选一}
    op: {type: string, required: false, 说明: 配合 entryId 按动词过滤，省略取该条目最近一条}
  output: {event: timelineEvent | null, events?: [timelineEvent], total?: integer}
  errors: [bad-request, not-found]
  sideEffects: [] | idempotent: natural | undoable: false | confirm: none
  adapt: [6, 9, 32, 33]
  工具: math_lecture_timeline（action=get）
  例: {entryId: 'wb-l3-l3-ex-2', op: 'add'}
  说明: id 与 entryId 都给、或都不给，一律回 bad-request，不猜优先级

- name: timeline.stats
  用途: 时间线聚合计数（按类别 / 按动词 / 按日），供 AI 总结与面板时间线分支的计数头
  domain: timeline
  home: host | kind: read | channels: [service, rpc, tool]
  input:
    from: {type: string, format: date-time, required: false}
    to: {type: string, format: date-time, required: false}
    groupBy: {enum: [kind, op, day], default: kind}
    kinds: {type: array, items.enum: [wrongbook, bookmarks, marks, progress, collections, tags, quiz, edit-overlay, drag-overlay], required: false}
  output: {groups: [{key, count, firstAt, lastAt}], total, from, to}
  errors: [bad-request]
  sideEffects: [] | idempotent: natural | undoable: false | confirm: none
  adapt: [6, 9, 32, 43]
  工具: math_lecture_timeline（action=stats）
  例: {groupBy: 'day', kinds: ['wrongbook'], from: '2026-11-01T00:00:00Z'}
```

### 2.2 collection 域（四条）

```yaml
- name: collection.open
  用途: 在正文区开一个集合页签展示查询结果，页签名由调用方（AI 或面板）给定
  domain: collection（新域，第 25 域）
  home: client | kind: write | channels: [rpc, tool]
  input:
    title: {type: string, minLength: 1, maxLength: 40, required: true}
    items: {type: array, minItems: 1, maxItems: 200, items: {lecture, blockId}, required: true}
    source: {type: object, required: false, 说明: 来源操作与参数摘要，如 {op:'timeline.query', params:{…}}}
  output: {tabId, title, count, savedId: null, activated: boolean}
  errors: [bad-request, not-found, client-unavailable, bridge-timeout, quota-exceeded]
  sideEffects: [ui:docTabs, rpc:digest.renderCollection, event:collection.open]
  idempotent: natural（同 title 加同 items 的临时页签已开则激活，不重建） | undoable: false | confirm: tool-policy
  adapt: [11, 12, 20, 28, 37]
  工具: math_lecture_collection（action=open，write 级），经意图队列代理，waitMs ≤25000
  例: {title: '上周新增错题', items: [{lecture: 'l1', blockId: 'l1-ex-2'}]}
  说明: title 经文本节点渲染，不做 HTML 解释；工具通道在意图超时时回 bridge-timeout，等待窗口降至 3s 重试时机制不变

- name: collection.save
  用途: 把集合定义存入 sidecar collections（面板「保存本页签」与 AI 共用一条写路径）
  domain: collection
  home: host | kind: write | channels: [service, rpc, tool]
  input:
    title: {type: string, minLength: 1, maxLength: 40, required: true}
    items: {type: array, minItems: 1, maxItems: 200, items: {lecture, blockId}, required: true}
    source: {type: object, required: false}
  output: {entry: collectionEntry, created: boolean, revision}
  errors: [bad-request, invalid-entry, revision-conflict, quota-exceeded]
  sideEffects: [sidecar:collections, event:data.collections, timeline:save 事件]
  idempotent: natural（同 title 加同 items 判重返回既有条目，不增 revision） | undoable: true | confirm: tool-policy
  adapt: [6, 9, 32, 33]
  工具: math_lecture_collection（action=save）
  例: {title: '上周新增错题', items: [{lecture: 'l1', blockId: 'l1-ex-2'}]}
  说明: 上限 64 条，超限回 quota-exceeded；title 允许重复，条目按 id 区分

- name: collection.list
  用途: 列已保存的集合定义（面板入口与 AI 共用）
  domain: collection
  home: host | kind: read | channels: [service, rpc, tool]
  input:
    offset: {type: integer, minimum: 0, default: 0}
    limit: {type: integer, minimum: 1, maximum: 64, default: 64, channelDefault(tool): 50}
  output: {items: [collectionEntry], total, revision}
  errors: [bad-request]
  sideEffects: [] | idempotent: natural | undoable: false | confirm: none
  adapt: [6, 9, 32, 33]
  工具: math_lecture_collection（action=list）
  例: {limit: 20}

- name: collection.remove
  用途: 删除一条已保存定义；打开中的页签实例与讲义内容不受影响
  domain: collection
  home: host | kind: write | channels: [service, rpc, tool]
  input:
    id: {type: string, required: true, pattern: '^col-[0-9]{13}-[0-9]{3}$'}
  output: {removed: boolean, entry: collectionEntry, revision}
  errors: [bad-request, not-found, revision-conflict]
  sideEffects: [sidecar:collections, event:data.collections, timeline:remove 事件]
  idempotent: natural（已删 id 回 removed:false 不报错） | undoable: true | confirm: tool-policy
  adapt: [6, 9, 32, 33]
  工具: math_lecture_collection（action=remove）
  例: {id: 'col-1764590000000-001'}
```

### 2.3 query 域扩展（一条）

```yaml
- name: query.unified
  用途: 统一查询：一次扇出到讲次、例题、全文、书签、标记、错题、标签、时间线八个分支，返回带层级路径的分组结果
  domain: query（既有域，第 3 域）
  home: host | kind: read | channels: [service, rpc, tool]
  input:
    text: {type: string, minLength: 1, required: true}
    include: {type: array, items.enum: [lectures, examples, fulltext, bookmarks, marks, wrongbook, tags, timeline], default: 全取}
    limit: {type: integer, minimum: 1, maximum: 500, default: 200, channelDefault(tool): 50, 说明: 全分支合计上限}
  output:
    text: string
    groups: [{type: 'lecture'|'example'|'block'|'bookmark'|'mark'|'wrongbook'|'tag'|'timeline', items: [nxRow]}]
    total: integer
    truncated: boolean
    stats: {branches: [{type, count, ms, skipped?}]}
  errors: [bad-request, quota-exceeded]
  sideEffects: [] | idempotent: natural | undoable: false | confirm: none
  channelDefaults: {tool: {limit: 50}}
  adapt: [6, 9, 32, 35]
  工具: math_lecture_lookup（action=unified，read 级）
  例: {text: '例三'}
  说明: tags 分支在 tags kind 无数据时回空组并置 skipped:'capability-unsupported'；
        全文分支复用 searchFulltext 索引，索引新鲜度由 admin.reindex 保障；
        路径元信息（chapterTitle、lectureLabel、blockLabel）由 host 单源填充，client 不拼装
```

### 2.4 digest 域扩展（一条）

```yaml
- name: digest.renderCollection
  用途: 按显式选择集渲染自包含的题目集合文档（HTML 不进工具通道）
  domain: digest（既有域，第 22 域）
  home: host | kind: read | channels: [service, rpc] | internal: true
  input:
    items: {type: array, minItems: 1, maxItems: 200, items: {lecture, blockId}, required: true}
    title: {type: string, maxLength: 40, required: false}
  output:
    mode: full | chunked
    html: string
    items: integer
    wrongItems: integer
    lectures: integer
    chapters: integer
    mathCount: integer
    mathErrors: integer
    toc: [{lecture, lectureNumber, lectureTitle, chapterId, chapterTitle, items: [{blockId, label, id}]}]
    warnings: [{lecture, blockId, reason}]
    bytes: integer
    totalBytes: integer
    chunks?: integer
    nextCursor?: string
    tail?: boolean
  errors: [bad-request, not-found, digest-expired]
  sideEffects: [cache:digest] | idempotent: natural | undoable: false | confirm: none
  adapt: [6, 9, 32, 43]
  工具: 不注册（同 digest.render 口径）
  例: {items: [{lecture: 'l1', blockId: 'l1-ex-2'}], title: '上周新增错题'}
  说明: toc 的 id 字段是文档内锚点（digest-<lecture>-<blockId>），与条目 id 无关；
        缺失块跳过并在 warnings 列出，全部块缺失时回 not-found；
        输出字段在 renderDigest 形态上只增不减，wire 既有字段逐字不变
```

### 2.5 ui 域扩展（一条）

```yaml
- name: ui.result
  用途: 把一份查询结果以查询结果面的形式放进侧栏（AI 书签、标记、错题、时间线结果的展示入口）
  domain: ui（既有域，第 11 域）
  home: client | kind: write | channels: [rpc, tool]
  input:
    title: {type: string, minLength: 1, maxLength: 40, required: true, 说明: 结果面标题，如「AI 查询：第3讲的书签」}
    origin: {enum: [ai, user], default: ai}
    rows: {type: array, maxItems: 200, items: nxRow, required: true}
    source: {type: object, required: false, 说明: 来源操作与参数摘要}
  output: {shown: boolean, count}
  errors: [bad-request, client-unavailable, quota-exceeded]
  sideEffects: [ui:queryResult, event:ui.result]
  idempotent: natural（同 title 加同 rows 重推覆盖，不叠加） | undoable: false | confirm: tool-policy
  adapt: [11, 12, 20, 28, 37]
  工具: math_lecture_ui（action=result，write 级），经意图队列代理
  例: {title: 'AI 查询：第3讲的书签', rows: [{lecture: 'l3', blockId: 'l3-ex-2', path: {lectureLabel: '第3讲'}}]}
  说明: 结果面不落 LS，刷新即清；origin 为 ai 时导航头显示 AI 徽章；关闭叉回原视图
```

### 2.6 注册表总表

| 操作 | 域 | home | kind | channels | Service 方法 | RPC 描述符 | 工具分组（action） | 意图队列 |
|---|---|---|---|---|---|---|---|---|
| timeline.query | timeline | host | read | service/rpc/tool | timelineQuery | timelineQuery | math_lecture_timeline(query) | — |
| timeline.get | timeline | host | read | service/rpc/tool | timelineGet | timelineGet | math_lecture_timeline(get) | — |
| timeline.stats | timeline | host | read | service/rpc/tool | timelineStats | timelineStats | math_lecture_timeline(stats) | — |
| collection.save | collection | host | write | service/rpc/tool | collectionSave | collectionSave | math_lecture_collection(save) | — |
| collection.list | collection | host | read | service/rpc/tool | collectionList | collectionList | math_lecture_collection(list) | — |
| collection.remove | collection | host | write | service/rpc/tool | collectionRemove | collectionRemove | math_lecture_collection(remove) | — |
| collection.open | collection | client | write | rpc/tool | — | — | math_lecture_collection(open) | 是 |
| digest.renderCollection | digest | host | read | service/rpc | renderCollection | renderCollection | 不注册 | — |
| query.unified | query | host | read | service/rpc/tool | queryUnified | queryUnified | math_lecture_lookup(unified) | — |
| ui.result | ui | client | write | rpc/tool | — | — | math_lecture_ui(result) | 是 |

host 半的八条操作各生成一个 Service 方法与一个 RPC 描述符；client 半的两条不生成 host 半实现，工具通道经意图队列代理到浏览器执行。

### 2.7 错误码草案

出口码沿用 errors.mjs 的六项，逐字不变：`math-lecture/{config-invalid, not-found, revision-conflict, digest-expired}` 与 `gateway/{bad-request, internal}`。NX 不新增 reason 词表项，全部复用 A1.4 的十七项。

| 操作 | reason 子集 | 出口码映射 |
|---|---|---|
| timeline.query | bad-request（参数不过 schema、from 晚于 to）、quota-exceeded（输出超字节上限） | gateway/bad-request |
| timeline.get | bad-request（id 与 entryId 都给或都不给）、not-found（事件或条目不存在） | gateway/bad-request；math-lecture/not-found |
| timeline.stats | bad-request（groupBy 越界、from 晚于 to） | gateway/bad-request |
| collection.save | bad-request、invalid-entry（条目过不了 kind 校验器）、revision-conflict、quota-exceeded（超 64 条） | gateway/bad-request；math-lecture/revision-conflict |
| collection.list | bad-request | gateway/bad-request |
| collection.remove | bad-request、not-found、revision-conflict | 同上 |
| collection.open | bad-request、not-found（全部块缺失）、client-unavailable、bridge-timeout、quota-exceeded（超 200 行） | gateway/bad-request；gateway/internal |
| digest.renderCollection | bad-request、not-found、digest-expired（续片游标淘汰） | gateway/bad-request；math-lecture/{not-found, digest-expired} |
| query.unified | bad-request、quota-exceeded | gateway/bad-request |
| ui.result | bad-request、client-unavailable、quota-exceeded（rows 超 200） | gateway/bad-request；gateway/internal |

实现若发现新语义无处安放，先回本表增补并登记 lead 裁决；在实现里直接加一项 reason 会让词表与 AIAPI A1.4 漂移。

### 2.8 三通道投影与工具分组

| 工具名 | 现状合并的操作 | NX 增量 | 风险级 |
|---|---|---|---|
| math_lecture_lookup | query.locate、query.fulltext | 加 query.unified（action=unified） | read |
| math_lecture_timeline | （新组） | timeline.query、timeline.get、timeline.stats | read |
| math_lecture_collection | （新组） | collection.open、collection.save、collection.list、collection.remove | write |
| math_lecture_ui | ui.set、ui.toast | 加 ui.result（action=result） | write |

其余十八个工具分组零改动。digest.renderCollection 与 digest.render 同属内部操作，不注册工具。工具总数从 20 涨到 22。

意图队列的两条代理路径与 A1.8 一致：工具调 collection.open 或 ui.result 时，host 代理入队 intent 等 ack。client 经 intent.poll 拉取，在浏览器半总线本地执行后经 intent.ack 回推结果。waitMs 上限 25000，网关切断长请求时降到 3000 轮询，机制不变（TK-201 真机复核）。

## 三、schema 草案

### 3.1 时间线事件契约（新文件 schema/timeline.schema.json）

> 最终实现同步（2026-12-17，W6 / D-38）：词表扩充为 9 类且不再留空；`op` 全集新增 `draw`、`submit`，quiz 事件新增 `sessionId`。下方 schema 片段与动词表已按冻结后的 `schema/timeline.schema.json`、`src/engine/node/timeline.mjs` 更新。

落盘位置：`data/sidecar/timeline/timeline-<6 位段号>.jsonl`，当前段为 `timeline-current.jsonl`。一行一个事件，行尾换行；读取端遇解析失败的行跳过并记 warning，不阻断查询。

```jsonc
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "math-lecture-panel/timeline/1.0.0",
  "title": "时间线事件契约",
  "description": "追加日志，一行一个事件。事件在 sidecar 写成功提交后追加，崩溃窗口内可能丢事件但不丢数据，也不留指向失败写入的幻影事件。事件参与审计对账，不参与 revision 冲突检测。",
  "type": "object",
  "required": ["id", "at", "kind", "op", "entryId", "summary", "source", "revision"],
  "additionalProperties": false,
  "properties": {
    "id": { "type": "string", "pattern": "^ev-[0-9]{6}-[0-9]{6}$",
            "description": "段号 6 位 + 段内序号 6 位，全库唯一" },
    "at": { "type": "string", "format": "date-time",
            "description": "取写回信封的 updatedAt，毫秒精度" },
    "kind": { "enum": ["wrongbook", "bookmarks", "marks", "progress", "collections", "tags", "quiz", "edit-overlay", "drag-overlay"] },
    "op": { "enum": ["add", "remove", "update", "restore", "grade", "save", "draw", "submit"] },
    "entryId": { "type": "string", "minLength": 1,
                 "description": "条目 id；progress 事件用讲次键（l3）" },
    "sessionId": { "type": "string", "minLength": 1,
                   "description": "quiz.draw / quiz.submit 的会话 id；与 entryId 同值，仅 quiz 事件携带" },
    "lecture": { "type": "string", "pattern": "^l[0-9]+$" },
    "blockId": { "type": "string", "pattern": "^l[0-9]+-[a-z0-9][a-z0-9-]*$" },
    "label": { "type": "string", "maxLength": 40, "description": "显示标签快照（例3.5）" },
    "summary": { "type": "string", "maxLength": 200, "description": "人读摘要，如「加入错题本：例3.5」" },
    "changes": {
      "type": "array", "maxItems": 8,
      "items": {
        "type": "object", "required": ["field", "before", "after"],
        "additionalProperties": false,
        "properties": { "field": { "type": "string", "maxLength": 60 }, "before": {}, "after": {} }
      },
      "description": "仅 update 与 grade 事件携带，字段级前后值"
    },
    "snapshot": { "type": "object", "description": "条目快照，add 与 remove 事件必带；UTF-8 编码不超过 2KiB，超限时截断并置 snapshotTruncated:true" },
    "snapshotTruncated": { "type": "boolean", "default": false },
    "source": { "enum": ["service", "rpc", "tool", "bridge", "client", "intent"],
                "description": "取信封 ctx.caller；经意图队列代理执行的写入记 intent" },
    "traceId": { "type": "string", "maxLength": 40, "description": "取信封 ctx.traceId，贯穿诊断" },
    "revision": { "type": "integer", "minimum": 0, "description": "写回后的 sidecar revision，供与备份对账" }
  }
}
```

动词集按 kind 收敛，实现按矩阵校验，schema 只锁枚举全集：

| kind | 已声明动词 | 说明 |
|---|---|---|
| wrongbook | add、remove、update、grade、restore | 判分与撤销各走一条 |
| bookmarks | add、remove、update、restore | — |
| marks | add、remove、update、restore | — |
| progress | update | 按讲次节流后记录（同讲 10 分钟内只留一条，讲次切换立即记） |
| collections | save、remove、restore | 集合定义的存、删与恢复 |
| tags | add、update、remove、restore | upsert 新增→add、已有→update；detach/rename→update；delete→remove；merge 并入旧条目按 diff 记 remove |
| quiz | draw、submit | `quiz.draw` / `quiz.submit` 由 handler 显式追加；事件另带 `sessionId`、摘要 ≤ 200 字，不依赖 sidecar 写入；旧事件不改写 |
| edit-overlay | update、restore | apply→update；undo/redo（direction=redo）→restore |
| drag-overlay | update、restore | apply→update；撤销恢复→restore |

动词语义补充：`wrongbook.add` / `batchAdd` 与 quiz 自动收题→add；单条/批量判分→grade；`edit.undo` / `data.undo` 的恢复动作与 sidecar.restore→restore。全局 op 并集为 `add / remove / update / restore / grade / save / draw / submit`；`sessionId` 仅 quiz 事件落键。

段与保留的口径（核心常量，不进 config）：单段上限 5000 事件或 4MiB，先到先封；封段按原子写纪律先写临时名再改名，失败清理临时文件；保留最近 32 段，更旧的段删除。

### 3.2 sidecar 契约增量（schema/sidecar.schema.json）

kind 枚举追加两值，oneOf 追加两支，definitions 追加三个定义。既有六种 kind 的定义逐字不动。

```jsonc
/* 追加到 kind 枚举 */
"kind": { "enum": ["wrongbook", "bookmarks", "marks", "progress", "edit-overlay", "drag-overlay", "collections", "tags"] }

/* 追加到 oneOf */
{ "properties": { "kind": { "const": "collections" },
                  "entries": { "type": "array", "items": { "$ref": "#/definitions/collectionEntry" } } },
  "required": ["entries"] },
{ "properties": { "kind": { "const": "tags" },
                  "entries": { "type": "array", "items": { "$ref": "#/definitions/tagEntry" } } },
  "required": ["entries"] }

/* 追加到 definitions */
"collectionEntry": {
  "type": "object",
  "required": ["id", "title", "items", "createdAt"],
  "additionalProperties": false,
  "properties": {
    "id": { "type": "string", "pattern": "^col-[0-9]{13}-[0-9]{3}$",
            "description": "col-毫秒时间戳-3 位段内序号" },
    "title": { "type": "string", "minLength": 1, "maxLength": 40 },
    "items": { "type": "array", "minItems": 1, "maxItems": 200,
               "items": { "$ref": "#/definitions/collectionItem" } },
    "source": { "type": "object", "description": "来源操作与参数摘要，只用于展示与审计" },
    "createdAt": { "type": "string", "format": "date-time" }
  },
  "description": "已保存的集合定义：只存选择集，重开时按当前内容重新渲染，缺失块跳过并提示。"
},
"collectionItem": {
  "type": "object", "required": ["lecture", "blockId"], "additionalProperties": false,
  "properties": {
    "lecture": { "$ref": "#/definitions/lectureKey" },
    "blockId": { "$ref": "#/definitions/blockId" }
  }
},
"tagEntry": {
  "type": "object",
  "required": ["id", "name", "targets", "createdAt"],
  "additionalProperties": false,
  "properties": {
    "id": { "type": "string", "pattern": "^tg-[0-9]{13}-[0-9]{3}$" },
    "name": { "type": "string", "minLength": 1, "maxLength": 32 },
    "color": { "type": "string", "maxLength": 24, "description": "色键，白名单由 subject 注入" },
    "note": { "type": "string", "maxLength": 200 },
    "targets": {
      "type": "array", "maxItems": 500,
      "items": {
        "type": "object", "required": ["lecture", "addedAt"], "additionalProperties": false,
        "properties": {
          "lecture": { "$ref": "#/definitions/lectureKey" },
          "blockId": { "$ref": "#/definitions/blockId", "description": "省略即讲次级标签" },
          "addedAt": { "type": "string", "format": "date-time" }
        }
      }
    },
    "createdAt": { "type": "string", "format": "date-time" }
  },
  "description": "标签最小形态：只够查询分支反查 targets 与列表展示，管理 UX 留 F2。"
}
```

两处与 AIAPI 的接口对齐：tags 条目以 id 为主键，因为 data.remove{kind:'tags', ids} 按 id 删（A2.6）；AIAPI A2.4 的 tags.upsert 输出未列 id，NX-02 生成 meta.describe 时把 id 作为只增字段补进该操作输出，既有字段不动。

写入路径经 registerKind 接管条目级校验（store.mjs:150-160），SIDECAR_KINDS 追加两值（store.mjs:9），备份保留份数沿用 SIDECAR_BACKUP_KEEP 的 50 份（store.mjs:12）。

### 3.3 输出形态的单源规则

契约字段只留一份，镜像由生成器产出（E1 单源口径）。下表定每种形态的落点：
| 形态 | 载体 | 理由 |
|---|---|---|
| timelineEvent | schema/timeline.schema.json（新文件） | 落盘契约，跨进程跨版本要稳，store 校验器与镜像测试对它断言 |
| collectionEntry、tagEntry、collectionItem | schema/sidecar.schema.json 增量 | 同上 |
| query.unified、ui.result、digest.renderCollection 的输出 | 注册表条目的 zod output，经 meta.describe 生成 JSON Schema | 操作输出即取即得，再抄一份到 schema/ 会漂移（E1 单源） |
| nxRow 行结构 | 注册表条目的 zod output；NX-03 落一份共享纯函数 | 四个消费点（unified 分组、ui.result rows、集合目录行、TK-194 深链）共用一份序列化 |

### 3.4 行结构 nxRow

统一查询结果面、AI 结果面、集合侧栏目录共用一套行字段。路径元信息在 host 侧一次填好，client 取来即用，不另拼装。

```yaml
nxRow:
  lecture:        string, pattern ^l[0-9]+$|^$, required: true   # 空串仅限非讲次源行，见下方 D152 addendum
  lectureNumber:  integer, optional
  lectureTitle:   string, optional
  chapterId:      string, optional        # 取 index.chapters 单源
  chapterTitle:   string, optional
  blockId:        string, optional
  anchor:         string, optional
  label:          string, optional        # 例题显示标签（例3.5）
  title:          string, optional
  snippet:        string, optional, maxLength: 200   # 全文分支命中摘要
  score:          number, optional
  entryId:        string, optional        # 书签/标记/错题/集合条目 id
  at:             string, format date-time, optional # 时间线分支
  op:             string, optional        # 时间线分支动词
  mastered:       boolean, optional
  color:          string, optional
  note:           string, optional
  targetCount:    integer, optional       # 标签分支目标计数
  path: {chapterTitle?: string, lectureLabel: string, blockLabel?: string}, required: true
```

分页与裁剪的统一口径：面板结果面首屏 200 行，超出给「加载更多」按 offset 续取；工具通道 limit 默认 50，输出超 64KiB 置 truncated。

**D152 addendum（NX-03 小修 B1，lead 裁决）**：`lecture` 的 pattern 由 `^l[0-9]+$` 放宽为 `^l[0-9]+$|^$`。
空串只允许出现在**非讲次源行**——目前只有 `timeline` 分支里本身不带讲次的事件行（如 collections 的 save/remove 事件），
此时 `path.lectureLabel` 同样为空串，`lectureNumber`、`chapterId`、`chapterTitle` 一律缺省；讲次源行仍必须是 `^l[0-9]+$`。
序列化函数 `src/shared/nx-row.mjs` 对此有硬约束：空串讲次必须在行上标 `lectureSource:'other'`，否则直接抛错，
防止把「缺字段」写成空串蒙混过关。工具通道的 64KiB 截断同时给 `nextOffset`（已交付行数口径），
单个行就超预算时回 `quota-exceeded`。

### 3.5 版本化口径

sidecar 契约版本保持 `"1.0.0"`（constants.mjs:7 的 SCHEMA_VERSION 单源，与 sidecar.schema.json:9 的 const 同步）。新增两种 kind 只做枚举扩充，盘上既有 sidecar 文件按原样可读，无需迁移。既有六种 kind 的条目结构与取值一个字不动。schema/README.md 的文件清单在 NX-01 补一行 timeline 契约与两行 kind 说明（TK-69 已合并为 8 种 kind 的单行说明）。

若要改成升版本号，代价是 SCHEMA_VERSION 单源、盘上全部存量文件、六种 kind 的校验器与既有测试同批迁移，本规格不推荐，列为 6.2 的 N1 交 lead 定。

## 四、与现冻结面的兼容边界

### 4.1 桥 12 消息：零新增

NX 不新增任何桥消息，`schema/bridge-protocol.schema.json` 与 `src/shared/bridge-contract.mjs:19-33` 的中央表逐字不动。三条路径各走既有机制：

| 路径 | NX 走法 |
|---|---|
| 集合页签的文档渲染 | srcdoc，与汇总同管线，不经桥 |
| 结果行跳转 | 既有 jump 消息 |
| AI 结果推送 | 意图队列的 RPC 面（intent.poll 与 intent.ack 属 RPC 通道，不算桥消息） |

若后续要在集合页内做正文交互（例如页内标记重放），先回本规格增补消息与能力标志，再走 tk14 的桥契约门禁（tests/bridge 的中央表与 schema 一致性用例）。

### 4.2 RPC 13 冻结别名与方法面差集基线

13 个方法名与参数名逐字不变，wire 形态 `{ok:true,value}` 与 `{ok:false,error:{code,message}}` 不变：

| 方法 | 参数名（逐字） | 收编操作 |
|---|---|---|
| listLectures | （无） | catalog.list |
| readLecture | key | catalog.read |
| readLectureFile | key | catalog.file |
| readBlock | key, blockId | catalog.block |
| query | text | query.locate |
| listExamples | filter | query.examples |
| searchFulltext | text, filter | query.fulltext |
| wrongbookSummary | （无） | wrongbook.summary |
| readSidecar | kind | data.read |
| writeSidecar | kind, data, expectedRevision | data.write |
| recognizeFolder | dir | admin.recognize |
| renderDigest | filter | digest.render |
| renderDigestChunk | cursor | digest.chunk |

方法面差集门禁的演进按波次冻结，四步各自可判定（断言位置 tests/client/tk120-restore-allowed.test.mjs:215-276）：

| 阶段 | 面板方法表 | host 方法表 | 断言期望 |
|---|---|---|---|
| 现状 | 12 项 | 13 项 | 面板表逐字等于 FROZEN_CLIENT_METHODS；hostOnly 恰为 `['searchFulltext']`；clientOnly 为空 |
| NX-02 收口 | 12 项（不动） | 21 项（加 8） | 面板表逐字不变；hostOnly 改为 `['searchFulltext','timelineQuery','timelineGet','timelineStats','collectionSave','collectionList','collectionRemove','renderCollection','queryUnified']`（排序后） |
| NX-03 收口 | 20 项（加 8） | 21 项 | 面板表前缀 12 项逐字不变，追加的 8 项按注册表顺序；hostOnly 回到 `['searchFulltext']` |
| NX-03 末（挂全文） | 21 项（加 searchFulltext） | 21 项 | hostOnly 与 clientOnly 均为空 |

NX-02 与 NX-03 改的是同一份断言文件，两条卡之间由 lead 安排单写者交接，不留红着跨波的门禁。冻结要求：既有 12 项的名称与顺序不得改动，新增项一律追加在尾部。

> W19 ST-40 修后注记（2026-12-09，用户实测报告 §4）：上表四行是 NX-02/NX-03 两卡的设计演进账，保留原样。**现行状态**另有变化：host 侧 RPC 投影 bus 的曝光名单已改为注册表里全部 `home=host` 且 channels 含 `service`/`rpc` 的条目（64 条＝13 冻结别名 ＋ phase2/3 43 条 ＋ NX host 8 条），`intent.poll` / `intent.ack` / `state.report` 等 phase2/3 条目一并登记；面板 RPC 描述符表同为 64 条，两处名集恒等（顺序上 `searchFulltext` 在面板表尾）。修前只曝光 NX 八条，host 实登 21 条、差 43 条，浏览器侧方法面整条不通。差集由 tests/engineering/w19-ai-tools.test.mjs 锁定。

> W20 ST-62 修后注记（2026-12-09，D-48）：名集 64 条不变，补上客户端半边。面板手写 RPC 调用按描述符 `parameters` 的名序展开位置实参（`stateReport` 5 个、`intentPoll` 3 个、`intentAck` 2 个、`dataUndo` 2 个）；网关按实参个数校验，整包对象只算 1 个实参，会在发出前被 `client api: <endpoint> expected N argument(s), got 1` 拒掉。调用形状由 tests/client/w20-panel-api-call-shape.test.mjs 扫 `panelRemoteMethods()` 单源锁定（含泛型派发点的 spread 放行）。

> W21 ST-73/ST-74 修后注记（2026-12-10，D-99/D-100）：名集与调用形状不变，补上宿主侧签名。Typert 网关的 SRC 签名从方法源码读形参名——`methodParameterNames()` 取 `Function.prototype.toString` 的首个括号段，每段须为唯一标识符，否则抛 `gateway/signature-invalid`（`dsh-api-gateway/lib/index.js:1755-1783`）；`srcDescriptor()`（`:1289-1333`）再把这些名字当 wire 名，按同一顺序解析位置实参（`:1235`）。修前 51 条非别名条目共用一个 `...args` 包装，四个目标动作在业务处理前就失败。修法：按注册表 `op.parameters` 用 `new Function` 生成具名形参的 async 函数，函数体与旧 wrapper 同义（同一 `params` 对象、同一 dispatch 信封、同一错误映射与 sanitize）；注册表出现网关解析不了的参数名、重复名，或与生成体固定标识符（`__params`/`__result`/`RemoteError`/`sanitizeErrorMessage`/`sanitizeValue`/`dispatchPhase2Rpc`）撞名时，插件加载期直接报错。`writeSidecar` 的签名同样严格等于冻结的三参 `kind`、`data`、`expectedRevision`：时间线 `context` 改由方法体 `arguments[3]` 内部读取、不进签名，注册表 `data.write` 无需例外，门禁对 64 条一律断言形参名序逐字等于 `op.parameters`、签名例外表为空。名序由 tests/engineering/w21-host-rpc-signature.test.mjs 锁定（64 条逐条走网关同一套解析，带判别力夹具与防空转断言）。

> W22 ST-57 3d 修后注记（2026-12-10，D61）：上面三条注记里的「现行状态 / 名集 64 条」是当时时点，本注记只补现状、不改历史行。六条暂存 op（`content.segment`、`content.example`、`catalog.chapter`、`wrongbook.due`、`wrongbook.batchAdd`、`wrongbook.batchGrade`）已并入主数组尾部，因此 host RPC 名集 64→70（13 冻结别名 ＋ 57 动态）、全量注册表 76→82、工具面 22 组 action 66→72；`w21-host-rpc-signature.test.mjs` 现对 70 条逐条断言形参名序，`w19-ai-tools.test.mjs` 的投影名集与 `panelRemoteMethods()` 同为 70 条。差集口径（两侧名集恒等、`searchFulltext` 在面板表尾）不变。

### 4.3 LS 键表：零新增

14 个键逐字不动：`mlp.panel.{pack, theme, dir, lecture, sidebar, fullscreen, bars, level, toc-examples, digest-filter, side-view, example-filter, wrongbook-filter, doc-tabs}`（client.js:221-243），旧键迁移表四项不动。NX 的三类新状态都不落 LS：集合页签定义与 AI 结果面留在内存，时间线查询只是临时查询态。

写盘映射有一处须先改：docTabs 的写盘 effect 把非 digest 的页签一律写成 lecture（client.js:5179），集合页签一开就会被当成讲次页签存进 `mlp.panel.doc-tabs`，刷新后按讲次恢复出一个空页签。NX-04 须把 collection 页签排除在这条映射之外，readSavedTabs 的白名单保持 digest 与 lecture 两值。验收用静态断言：client 源码里没有集合页签的 LS 键，`mlp.panel.doc-tabs` 的写盘映射只认这两类。

### 4.4 config 5 键：不动

五个键（projectDir、lectureSourceDir、outDir、contentDir、sidecarDir，host/index.js:32-37）与 cordis.patch.yml 的镜像逐字不变。NX 的容量参数全部落代码常量：单段 5000 事件或 4MiB、保留 32 段、progress 节流 600000ms、集合上限 64 条与单条 200 题。理由：config 键表是 COMPAT #4 的五键镜像门禁对象，增一个键要同时改 schema、patch 与两份镜像断言，代价与收益不成比例。

### 4.5 契约 schema：只增

| 文件 | NX 动作 | 边界 |
|---|---|---|
| schema/timeline.schema.json | 新建 | 3.1 全文 |
| schema/sidecar.schema.json | 追加 kind 两值、oneOf 两支、definitions 三定义 | 既有六 kind 的定义与字段逐字不动 |
| schema/README.md | 文件清单补行 | 只加行，不改既有描述 |
| schema/reserved/*.json | 不动 | 四份预留契约与 NX 无交集 |
| schema/bridge-protocol.schema.json | 不动 | 见 4.1 |

### 4.6 错误出口 6 码：逐字不变

见 2.7。六码与 A1.4 的十七项 reason 词表都不新增项，NX 只在既有词表内选子集。

### 4.7 冻结面演进总表

| 冻结面 | 现状 | NX 后 | 门禁断言 |
|---|---|---|---|
| 桥消息 | 12 | 12 | tk14 中央表断言与 schema 一致性保持绿，零新增 |
| RPC 别名 | 13 | 13 | 名称与参数名逐字回归；wire 抓包一致 |
| 面板方法表 | 12 | 21 | 4.2 四步断言；前缀 12 项逐字不变 |
| host 方法表 | 13 | 21 | 同上；差集终点为空 |
| LS 键 | 14 | 14 | 静态断言：无新增键，docTabs 映射排除 collection |
| config 键 | 5 | 5 | 五键镜像断言保持绿 |
| sidecar kind | 6 | 8 | 校验器、schema、镜像三方一致（TK-69 口径） |
| 错误出口码 | 6 | 6 | 逐字回归 |
| 工具分组 | 20 | 22 | meta.catalog 计数与 A3.2 表对齐 |

## 五、NX-01..06 的分波映射（W10–W15）

### 5.1 总表

| NX | 波次 | 承载的操作与契约 | 关键前置 | 门禁要点 |
|---|---|---|---|---|
| NX-01 | W10 | 时间线事件契约（3.1）、collections 与 tags 两个 kind（3.2）、事件写入中间件、progress 节流 | TK-69、TK-87、TK-150、TK-58；阶段4 TK-169 验收后 | 数据完整性夹具先红后绿；三方一致性测试 |
| NX-02 | W11 | timeline.query/get/stats、collection.save/list/remove、digest.renderCollection 的实现与注册；collection.open 的注册表定义；两个新工具组 | NX-01；TK-89、TK-73、TK-31、TK-2 | 三通道同结果；渲染产物断言；方法面基线第一步 |
| NX-03 | W12 | query.unified、searchFulltext 消费点闭合、tags 分支降级口径 | NX-02；TK-76、TK-58、TK-194 | 分支命中夹具；差集归零；章名副本零新增 |
| NX-04 | W13 | collection 页签域、保存按钮与已保存列表、集合侧栏目录、错题行内移出 | NX-02/03；TK-168、TK-68、TK-142、TK-144 | 临时页签不落盘；卸载清理计数；移出与撤销闭环 |
| NX-05 | W14 | 统一查询 UI（层级树与面包屑）、三按钮显隐、ui.result 消费、意图消费接线 | NX-04；TK-52、TK-143、TK-141、TK-125、TK-38、TK-42 | 树形态点验；显隐静态断言；意图消费 mock |
| NX-06 | W15 | 收敛：44 条非回归对照、docs/ai 再生成、DETAIL 双语、真机点验 | NX-01..05；TK-198、TK-199 | 44 条逐条取证；工具 token 计数；手册零漂移 |

### 5.2 各波交付与可判定断言

**NX-01（W10）**：落 3.1 与 3.2 的契约、SIDECAR_KINDS 两值、两个校验器、事件写入中间件与 progress 节流。验收看六条：并发追加双进程夹具事件零丢失且段边界 id 不重复；注入写失败后无幻影事件、无 .tmp 残留；尾行残缺夹具下查询跳过坏行并给 warning；add/remove/update/restore 四类事件逐字段断言且 snapshot 不超 2KiB；同讲 10 分钟内多次 progress 写只留一条、跨讲立即记；collections 与 tags 的合法条目可写、非法条目回 invalid-entry，且 schema、校验器、镜像三方一致。

**NX-02（W11）**：实现并注册七条 host 半操作（timeline 三条、collection 三条、digest.renderCollection），collection.open 只落注册表条目。验收看七条：timeline.query 三类过滤与分页断言、from 晚于 to 回 bad-request；timeline.get 按 entryId 取 add 事件的时间与 snapshot；九题夹具经 digest 同管线渲染，锚点唯一、公式零报错、toc 与 items 一致、缺失块进 warnings；集合文档与全量汇总共享 32MiB 缓存预算；service、rpc、tool 三通道同操作同结果；13 个冻结别名的 wire 抓包逐字不变；工具输出超 64KiB 截断并给 nextOffset。同批把 4.2 第二步的断言期望改到位。

**NX-03（W12）**：实现 query.unified 的八分支扇出与路径元信息，闭合 searchFulltext 的消费点。验收看五条：「第三讲」命中讲次分支、「例三」命中例题分支且多讲候选升序、「洛必达」命中全文分支、路径元信息与 index.chapters 单源一致；tags 无数据时分支回空组并置 skipped；locate 的 query、candidates、hits、items 与 stats 逐字回归；方法面差集归零；client 侧章名副本零新增。

**NX-04（W13）**：落 collection 页签的三种生命周期（临时、已保存定义、已保存实例）、保存按钮、已保存列表 Modal、集合侧栏目录、错题行内移出入口。验收看六条：九题夹具开页签且侧栏目录三讲各三题、点行滚动到锚点；临时页签关闭后 docTabs 无记录、LS.docTabs 无 collection 字样、刷新不恢复；保存后 collections sidecar 可查、重开实例渲染最新内容、删定义不影响实例；已保存列表的打开、删除、撤销闭环；错题移出后 timeline 的 remove 事件可查、undo 后 restore 事件可查；closeDoc 对集合页签同样释放桥、Blob 与选区。

**NX-05（W14）**：落统一查询的层级树与面包屑、三按钮显隐、ui.result 消费、两条意图消费 handler。显隐的落点是 VIEW_TABLE（client.js:441-459）与 resolveView（:465-500）：当前书签、标记、进度、识别四个列表视图都归在 book 行，tabsRow 为真，所以三按钮在四个视图里仍然显示。NX-05 须给列表视图单独一行（tabsRow 为假），或给 book 行按 sideView 细分，把四视图与查询态挡掉；显隐从 view 派生，不新增第六个状态变量。验收看六条：需求原文三个例子（第三讲、例三、标签）的树形态与跳转逐一点验；四个非目录视图与查询态下 DOM 无 .mlp-tabs 节点，回目录后恢复且键盘导航可用；ui.result 经意图队列推入结果面、AI 徽章显示、关闭叉回原视图、rows 超 200 拒；已删条目的时间线行开 snapshot 详情而不跳转；连续查询的序号守卫生效；意图消费者随 ctx.effect 清理。

**NX-06（W15）**：收敛与取证。验收看四条：COMPAT 44 条逐条无回退；真机按 AI 工具调 timeline.query 再调 collection.open 的全链路成功，waitMs=25000 不被网关切断（切断则降 3s 复验）；docs/ai 手册与注册表零漂移；npm test、lint、typecheck、style:check 对基线不新增。

### 5.3 波间顺序硬约束

NX 全部排在阶段4 的 TK-167、TK-168、TK-169 验收之后，W1–W9 不插入新卡。波的先后与交接另有四条约束：

- 数据层（NX-01）先于查询操作（NX-02），查询操作先于统一查询与方法面归零（NX-03）。三条任务按此顺序串行，不得调换。
- client 单写者链延伸到 NX-04 与 NX-05，两波不并行改同一批源文件。
- 方法面差集断言在 NX-02 与 NX-03 之间由同一写者交接，两波之间不把断言留在红的态。
- 时间线模块直接落在 src/engine/node 的最终位置，等总线就位后一次到位。

## 六、候决策项

### 6.1 候产品决策（UD-3 相关）

| 编号 | 事项 | 选项 | 推荐 | 与 NX 的接触点 | 不裁的后果 |
|---|---|---|---|---|---|
| PX-1 | UD-3③ 全文搜索：searchFulltext 维持挂载，还是按 UD-3③ 的另一种处置删掉本体 | a) 维持并随统一查询挂载（R9=a 已定的方向）；b) 删掉 searchFulltext，统一查询的全文分支改走别处 | a | NX-03 的全文分支与方法面差集归零都压在它上面 | NX-03 无法收口，差集断言停在 `['searchFulltext']` |
| PX-2 | UD-3② readBlock 处置（接线，还是保留描述符不接线，或删除） | a) 保留描述符不接线（现状）；b) 接线给面板消费；c) 删除 | a | 影响 4.2 的面板方法表终点（21 项含 readBlock）与 NX-04/05 是否用它取块 | 面板方法表口径悬空，差集断言第三步的期望值没法冻结 |
| PX-3 | UD-3① 错题条目是否补 chapter 维度 | a) 不补，章节路径由 index.lectures 反查（NX 现口径）；b) 补 chapter 字段进 wrongbookEntry | a | b 选项要动 sidecar 既有 kind 的结构，且属本规格声明的「既有定义逐字不动」禁区 | 若选 b，NX-01 的 schema 增量与校验器要扩，NX-02 的错题行路径改从条目读 |
| PX-4 | 工具面预算：新增两组工具后，query.unified 并入 lookup 还是独立成组 | a) 并入 math_lecture_lookup（22 个工具）；b) 独立 math_lecture_query 组（23 个工具） | a | 首轮提示 token、A3.2 分组表、meta.catalog 计数 | 工具数口径与文档分组表要重算 |
| PX-5 | 时间线聚合与统计面板的取数是否合并 | a) timeline.stats 独立，本期不扩 stats.overview 输出；b) 扩 stats.overview 的 activity 面 | a | 动 stats.overview 输出属 A2.8 的既有输出面变更，须走 minor 版本与文档再生成 | 统计面要连带改 AIAPI 定义与 docs/ai 手册 |
| PX-6 | 面板结果面首屏与工具通道的裁剪值（R11=a 已定） | 已定：面板 200 行、工具 50 行、输出 64KiB | — | 2.0 与 3.4 引用 | 无（D48 已关闭） |

PX-1 到 PX-5 都在 NX-03 收口前需要答案，建议在 NX-01 开工前一次裁完。PX-6 列在这里只为让读者看清 200/50/64KiB 三个数的出处。

### 6.2 待 lead 裁决的规格口径项

| 编号 | 事项 | 本规格的处理 | 待裁决点 |
|---|---|---|---|
| N1 | sidecar 契约版本是否从 1.0.0 升 | 保持 1.0.0，把新增两个 kind 当枚举扩充（3.5） | 升版本要同批改 SCHEMA_VERSION 单源、存量文件、校验器与既有测试 |
| N2 | 方法面差集基线跨波编排 | 4.2 的四步期望值已冻结，NX-02 与 NX-03 之间由同一写者交接 | 是否接受两波之间断言被改两次，以及交接的写者归属 |
| N3 | 意图队列与 ctx.tools 的承载 TK | 本规格只引用 A1.8 机制与 A3 注册挂点，不指定承载 TK | 阶段4 哪条 TK 承载（D48 留了「阶段4 规格批 lead 读卡终裁」的口子） |
| N4 | 事件 source 枚举新增 intent 值 | 取 ctx.caller 原值并补 intent（3.1） | 确认这不构成新增公开语义 |
| N5 | 容量常量的具体数值 | 单段 5000 事件或 4MiB、32 段、progress 节流 600000ms、集合 64 条与单条 200 题 | 确认不可调；若要可调则须另立 config 键，与 4.4 冲突 |

### 6.3 D48 已关闭的项

R1 到 R12 全取 a，本规格的直接落点：R1 与 R2 落 3.1 的提交后追加与 32 段保留；R3 落 progress 节流的 10 分钟窗口；R4 与 R6 落 collectionEntry 的上限与判重（同 title 加同 items 返回既有条目）；R5 落「只存选择集、重开重渲染」；R7 落临时页签纯内存（4.3）；R8 落错题行内移出用既有 data.remove 而不新增操作；R9 落 PX-1 的推荐 a；R10 落 tags kind 的最小形态（3.2）与管理 UX 外移；R11 落 200/50/64KiB；R12 落 NX 独立排波（5.3 与第八节）。

## 七、硬约束符合性对照

| 约束 | 本规格口径 |
|---|---|
| AI 接口走 ai-bus 三通道投影 | 十条操作按 A1.2 条目形状定义，Service、RPC、工具、意图队列四个调用面从同一份定义出（1.1、2.6） |
| 错误码与方法别名冻结面只增不改 | 六码逐字不变，零新增 reason（2.7）；13 别名名称与参数名逐字不变（4.2） |
| 桥 12 消息只扩不改 | NX 零新增消息，集合渲染、跳转、AI 结果各走既有机制（4.1） |
| LS 键表与 config 5 键冻结 | LS 14 键零新增（4.3）；config 5 键不动，容量参数落代码常量（4.4） |
| 契约 schema 只增 | 新增 timeline 契约，sidecar 契约追加两 kind（3.1、3.2、4.5） |
| 数据层依赖 TK-69/87/150 | 新 kind 经 registerKind；封段按原子写纪律；collections 写路径沿用 expectedRevision 语义，时间线追加不参与冲突检测（3.1、3.2） |
| ENGINE 三层与学科无关 | 时间线落 engine/node；kind 词表与标签由 subject 注入；英语第二 subject 的开闭性判据不受 NX 影响（NX 排在 TK-169 之后） |
| UI 优先宿主 primitives | 保存按钮走 Button 与 Tooltip，已保存列表走 Modal，提示走 Toast，均经包名 require；结果树与面包屑自绘并写明依据 |
| client 单写者链 | NX-04 与 NX-05 挂链尾之后（W13/W14），写 TK-168 拆分后的视图域源文件（5.3） |
| 基线审查文档不可改 | 本规格只新增本文件、worklog 与 evidence；复验材料独立归档 verify-backfill |

## 八、证据指针

下表每条现状事实给出回查位置，路径相对 `$REPO_ROOT`。行号默认是 2026-12-01 23:15–23:25 的实测值（kind 证据行由 ST-10 于 2026-12-07 按当前树复核）；执行轮在途波次仍在写 client.js 与 host/index.js，实现时按符号（常量名、函数名、字段名）定位，行号只供当下回查。

| 结论 | 证据位置 |
|---|---|
| 面板方法表 12 项逐字清单 | src/plugin/client/client.js:2847-2882；evidence/nx00-spec/anchors-frozen-faces.txt §1（已随历史审查记录清理） |
| host markRemote 13 项逐字清单 | src/plugin/host/index.js:740-758；同上 §2（已随历史审查记录清理） |
| LS 14 键、旧键迁移 4 项 | src/plugin/client/client.js:223-252；同上 §3（已随历史审查记录清理） |
| 桥 12 消息中央表 | src/shared/bridge-contract.mjs:20-70；同上 §4（已随历史审查记录清理） |
| config 5 键与 patch 镜像 | src/plugin/host/index.js:34-41；同上 §5（已随历史审查记录清理） |
| 八种 kind 与 schema 枚举 | src/plugin/host/lib/store.mjs:13；schema/sidecar.schema.json:10；同上 §6（已随历史审查记录清理） |
| 错误出口 6 码 | src/shared/errors.mjs:21-29；同上 §7（已随历史审查记录清理） |
| 方法面差集断言的四步形态 | tests/client/tk120-restore-allowed.test.mjs:215-276；同上 §8（已随历史审查记录清理） |
| VIEW_TABLE 五行与 resolveView 分派 | src/plugin/client/client.js:443-547；同上 §9（已随历史审查记录清理） |
| docTabs 写盘映射把非 digest 一律写成 lecture | src/plugin/client/client.js:7419-7442；同上 §10（已随历史审查记录清理） |
| 66 操作条目形状、三通道投影、17 项 reason、工具 20 分组 | AIAPI-math-lecture-panel.md A1.2/A1.4/A2/A3.2/A4（已随历史审查记录清理） |
| 六项需求方案与 NX 分解、R1–R12 | fix-2026-12-01/20-feature-timeline-plan.md §一至§九（已随历史审查记录清理） |
| D34 需求立项与 D48 批准（R1–R12 全 a） | worklog/lead-decisions.md D34、D48（已随历史审查记录清理） |
| 阶段4 三阶段与 ai-bus 落地口径 | 00-execution-baseline.md §④；§⑤ COMPAT 44 条（已随历史审查记录清理） |
| NX-00 在用户汇报里的位置与剩余状态 | 00-MASTER-TASK-LEDGER.md §1 UP-1、§4 EX-7（已随历史审查记录清理） |

（正文完）
