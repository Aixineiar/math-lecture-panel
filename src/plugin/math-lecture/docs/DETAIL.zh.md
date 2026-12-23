# 高数讲义面板（单包双半）

## 功能

本包把 Host 供数半与 Client UI 半装在同一个插件包里。Host 半索引高数讲义手册，经 `ctx.remote.mathLecture` 命名空间向面板供数：它读取活动工作区的构建期块清单与每讲内容源——标准工作区为 `<outDir>/<id>/data/` 与 `<outDir>/<id>/content/`（默认 `out/default/`，npm 包内同样如此），旧平铺安装为 `<outDir>/data/` 与基础 `contentDir`，面板因此不在运行时解析原始 HTML。Client 半在侧栏与主区槽位注册面板 UI，正文按讲次取件后用 iframe 上屏。

## 入口与版式

左侧栏 `sidebar.panellist` 里出现「高数讲义」，点击打开主面板（`main` 槽位，key `math-lecture`）。主区先挂工作区外层壳：顶部一条「工作区」栏（`<select aria-label="工作区">`，选项显示 `名字 · N 讲` 或 `名字 · 未构建`），下方才是当前活动工作区的内层面板实例。面板与宿主同一套视觉：容器与控件只用 `--dsw-alias-*` 令牌，明暗随宿主主题。

左栏是书式两级目录，章为考试主题、节为讲次。目录上方两行输入：一行做跨讲查询，一行是数据文件夹路径与「识别」。

面板里有三种容器，各管一摊：

1. 侧栏页签（`TABS`，三个）：总目录、例题、错题。
2. 正文区页签（多窗口）：每开一讲一条「第N讲」页签，另有一条「题目汇总页」页签，两条走同一条页签栏。页签记录的 `kind` 只有两种（`lecture` / `digest`），已经打开的再点一次只切过去，不重建正文。每份正文的 iframe 常驻、隐藏而不卸载，同时最多 3 份，超出按「最近激活」淘汰，阅读位置留着。
3. 侧栏视图（`SIDE_VIEWS`，五个）：目录、书签、标记、进度、识别。这些视图与页签并列、常驻侧栏，不必先切页签；侧栏不再有搜索视图，篇内搜索由阅读区工具栏的搜索条承接。

右侧是阅读区。工具栏依次给出当前讲次标题、风格切换（讲义风 / 宿主风）、明暗开关、篇内搜索、书签、标记，以及四个禁用态占位（AI 总结、编辑、拖拽、导出固化）。正文由 iframe 加载活动工作区 `lectures/` 下的自包含单文件（旧平铺产物只读回退到 `<outDir>/<outputFile>`）。

**正文层布局契约（FrameSurface）**：讲义正文、总汇总（book）、本讲汇总（lecture:\<key>）、集合页以及今后任何 srcdoc/url 正文帧，一律走统一承载组件 `FrameSurface`（内层类名 `.mlp-surface`）；各面禁止自造 wrapper。`.mlp-surface` 是 `.mlp-layer` 的唯一子项，由样式契约 `position:absolute;inset:0;display:flex;min-width:0;min-height:0` 撑满父层，内部 iframe `flex:1 1 auto;width:100%;height:100%` 铺满。忙态 / 失败 / 空态封面作为叠加层放在 surface 内绝对定位，不得改变帧尺寸。未取数实例的占位 `.mlp-layer-stub` 同样纳入同一契约，在 flex 行里撑满而不挤占宽度。新增正文面必须复用 `FrameSurface`，不得再包一层无 CSS 规则的容器。

**汇总目录可用性契约**：侧栏目录条目必须能跳到已落地的正文块；整篇取回后按讲次边界 + 节点预算（单页 ≤ 50,000 个元素节点）切成若干页，每页一个 srcdoc、首屏只解析当前页，页数由各讲实测节点累加得出而非写死。目录条目按页归属（页面计划把讲次 section id 与 article id 映射到页序号）：目标条目不在当前页时，点击先换页、等目标页桥 ready 再补跳；本页未 ready 一律不探跳，免得在上一页 DOM 上误判「没找到」。待跳按实例（book 与 `lecture:<key>` 各自一份，互不串）登记一次，带超时上限；超时文案为「该片尚未加载完成」，不复用「没找到」。只有「文档节数 ≥ 讲数、本页节数齐」仍回元素不存在，才判元素真缺失。分片只是取数方式，取完即拼成整篇再切片；不新增 host RPC、不复用 `frame.append` / `reinitDigestReading`，待跳逻辑全部在面板侧，复用既有 `jump` / `frame` 消息，不新增桥消息或动作。目录条目 id 集合必须是文档内 article id 集合的子集。

**弹层滚动所有者唯一契约**：本讲例题 / 错题 / 标记下拉与集合弹窗，一个弹层内可滚动元素恰为 1。删掉纯中转层 `.mlp-lecpop-body`，滚动职责落到列表根本身：例题由列表视口 `.mlp-ex-viewport` 自承滚动（根 `mlp-pop-list` 为 flex 列），错题 / 标记纯列表由列表根 `mlp-pop-scroll` 自承滚动，集合弹窗列表体 `mlp-pop-body` 自承滚动；弹层本体 `overflow:hidden` 只裁切圆角，不再产生第二条滑轨。不得用隐藏式 scrollbar（`::-webkit-scrollbar{display:none}`）掩盖双层滚动。

## Remote 方法

| 方法 | 用途 |
|---|---|
| `listLectures` | 预建索引，附配置源文件夹的识别报告 |
| `readLecture(key)` | 一讲的 manifest 元数据与内容源（块清单只在 `content.blocks` 一份） |
| `readLectureFile(key)` | 面板 iframe 取件用的构建后双风格单文件；按索引 `outputFile` 先解析到活动工作区 `lectures/`，不存在时只读回退旧平铺 `<outDir>/<outputFile>` |
| `readBlock(key, blockId)` | 单块内容 |
| `query(text)` | 跨讲定位，如「第3讲 例3.5」「第三讲例四」 |
| `searchFulltext(text, filter)` | 跨讲全文检索，覆盖题面/答案/注释，命中到块级 |
| `listExamples(filter)` | 全部例题，可按讲次与难度筛选；返回 `{ items, total }` 单份 |
| `wrongbookSummary` | 错题按讲次/难度/掌握态汇总，附复习队列 |
| `readSidecar(kind)` / `writeSidecar(kind, data, expectedRevision)` | sidecar 读取与乐观并发写入（时间线 context 由方法体 `arguments[3]` 内部读取） |
| `recognizeFolder(dir)` | 按第N讲规则识别讲义并聚类到章 |
| `renderDigest(filter)` | 汇总例题 + 错题，渲染成一份自包含双风格 HTML 文档 |
| `renderDigestChunk(cursor)` | 按 `renderDigest` 游标续取汇总分片文档 |
| `listWorkspaces()` | UI 专用工作区 RPC：当前工作区列表与活动 id（不进 82 条操作注册表、70 条面板 RPC 表或 AI 工具面） |
| `switchWorkspace(id)` | UI 专用工作区 RPC：切换活动工作区并返回新快照；非字符串/空串回 `bad-request`，未知 id 回 `not-found` |

### `searchFulltext(text, filter)`

跨讲全文检索，覆盖例题题面/答案、`note` 注释、`answer` 解答及其余块类型，返回到块级命中。

- 入参：
  - `text` — 必填非空字符串；空串或非字符串抛 `gateway/bad-request`。
  - `filter`（可选）：`{ lecture?: string | number, type?: string, limit?: number }`；`lecture` 按讲次键（如 `l1`）或讲次号筛选；`type` 匹配块 `type` 或 `kind`（`example` / `answer` / `note` / `body`）；`limit` 限制返回命中数，默认 `50`。
- 返回：

  ```
  { query, total,
    hits: [{ lectureNumber, lecture, blockId, anchor, type,
             kind: example | answer | note | body, label, title, snippet, score }],
    stats: { indexed: true, scanned } }
  ```

  `snippet` 为命中处前后预览；`score` 为命中排序权重；`stats.scanned` 为已索引块数。
- 索引生命周期：全文索引按 Store 实例惰性构建并驻留，直至该实例被回收；运行时不监听内容/清单变更。重建内容后需重启 Host 或替换 Store 实例。

### `readLectureFile(key)`

- 入参：`key` — 索引中列出的讲次键。
- 返回：`{ key: string, outputFile: string, html: string }`；`html` 为从活动工作区 `lectures/<outputFile>` 读取的构建后双风格单文件；仅当该标准路径不存在时只读回退到 `<outDir>/<outputFile>`。
- 错误：讲次键不在索引中或构建文件缺失时抛 `math-lecture/not-found`。

### `renderDigest(filter)`

收集例题与错题条目，渲染成自包含双风格 HTML 文档，供面板 iframe `srcdoc` 直接显示。

- 入参 `filter`（可选）：`{ scope?: 'all' | 'examples' | 'wrongbook', lecture?: string | number, chapter?: string, difficulty?: string }`；缺省全部例题加错题。
- 文档 ≤ 8 MiB 时返回：

  ```
  { mode: 'full', html, bytes, totalBytes, chunks: 1, chunk: 0, nextCursor: null,
    items, wrongItems, lectures, chapters, mathCount, mathErrors, scope, wrongbookRevision }
  ```

- 文档超过 8 MiB 时（按讲次 section 边界分片）返回：

  ```
  { mode: 'chunked', html, bytes, totalBytes, chunks, chunk: 0,
    nextCursor: string | null, tail,
    items, wrongItems, lectures, chapters, mathCount, mathErrors, scope, wrongbookRevision }
  ```

  首片随文档头返回，后续用 `renderDigestChunk` 续片。`nextCursor` 是 JSON 字符串（内容为 `{ token, index }`），末片为 `null`，与 `renderDigestChunk` 入参同形态。
  分片预算按 8 MiB 减去文档 `tail` 计；首片正文之外还带文档头 `head`，因此首片 `bytes` 可超出 8 MiB 上限一个 `head` 的量级，续片各片受预算约束。
- 统计字段：`items` 条目总数，`wrongItems` 错题条目数，`lectures` 覆盖讲次数，`chapters` 覆盖章数，`mathCount` 预渲染公式数，`mathErrors` 公式渲染错误，`scope` 生效筛选范围，`wrongbookRevision` 错题 sidecar 修订号。

### `renderDigestChunk(cursor)`

- 入参：`cursor` — `renderDigest` 或上一次 `renderDigestChunk` 返回的 `nextCursor` JSON 字符串（`{ token, index }`）。
- 返回：

  ```
  { mode: 'chunked', html, bytes, totalBytes, chunks, chunk,
    nextCursor: string | null, tail, done }
  ```

  末片带 `done: true` 与文档 `tail`（`</main>` 与阅读脚本）；Client 按顺序拼接各片即得完整一页。
- 错误：游标无法解析、分片序号越界，或游标指向 `full` 档文档抛 `gateway/bad-request`；缓存汇总已淘汰抛 `math-lecture/digest-expired`，需重新调用 `renderDigest`。

## 桥

正文页与面板之间的 postMessage 消息共 19 种，权威表在 `src/shared/bridge-contract.mjs`：面板下发的 `theme-sync`、`pack-sync`、`search`、`mark`、`jump`、`select`、`host-tokens`、`frame`；正文上报的 `ready`（回带上限块清单、讲次信息与能力清单）、`progress`、`pack-changed`、`wrongbook-add`、`mark-add`、`mark-remove`、`viewport`、`selection`、`digest-open`、`panel-event`；请求的应答统一是 `reply`。来源校验为 `event.source === iframe.contentWindow` 加频道与版本号匹配。正文与汇总 iframe 统一走 `FrameSurface`，sandbox 含 `allow-same-origin`（取值为 `allow-scripts allow-popups allow-same-origin`，不是无同源边界）：汇总页的目录跳转与「看讲义」点击由面板经 `contentDocument` 直控帧内 DOM（`110-digest-state.js` 的 `tryJump` / `frameSectionsOf` / `onDigestLoad` 三处），去掉同源授权会让跳转退化成「点了没反应也不报错」，故保留。放弃了什么：正文脚本在权限上可触达面板 DOM 与 `localStorage`，`pack-changed` 守卫（`100-reader-state.js`）只防这条消息、不防同源直写；可接受是因为构建期已剥离正文脚本并有属性白名单，且内容是用户自己的讲义。主题与宿主令牌仍走桥下发，正文自身不读父页样式、不写面板 localStorage。面板发出 `pack-sync` 后正文立即换风格，正文内自带的切换按钮改动时以 `pack-changed` 回报，面板据此回显并落 `localStorage` 的 `mlp.panel.pack`。阅读核心经 `window.MLP.core.scrollToRatio(ratio)` 导出比例定位：它显式以 `behavior:'instant'` 落位并临时覆盖根节点的 `scroll-behavior:smooth`、随后还原，返回是否滚动成功；桥的 `frame.scroll` 与面板 `nav.jump` 的 ratio 分支共用这一入口。构建期在 `out/lectures` 的 baked HTML 中以 `<script data-mlp-bridge="1">` 嵌入桥脚本；阅读器的注入器检测到该标记后不再重复注入第二份桥（旧烘焙件缺标记时仍会补注入一份当前版本桥）。

## 多工作区

插件可在同一 `projectDir` 下承载多个工作区。标准工作区位于 `<outRoot>/<id>/`（`outRoot = projectDir/outDir`，默认项目 `out/`）：`workspace.json`、`lectures/<outputFile>.html`、`data/manifest.json` 与 `manifest-l<N>.json` / `missing-figures-l<N>.json`、`content/l<N>/content.json`，以及运行时的 `export/`。`workspace.json` 的 `schemaVersion` 为 `1.0.0`，记 `id`、`name`、`sourceDir`、`lectureKeys`、`createdAt`、`updatedAt`、`generator`；`sourceDir` 仅作该工作区识别目录的默认值，不参与产物或学习数据路径；`name` 只用于展示。默认工作区 id 为 `default`（显示名「高数讲义」）。

构建由仓库根的命令行完成（`build.mjs` 的 `--out`/`--manifest-dir` 低层语义不变）：`npm run build:workspace -- --id <id> [--name <显示名>] (--source <原始 HTML 目录> | --content <已抽取内容目录>) [--out out]`。`--id` 须匹配 `^[a-z0-9][a-z0-9_-]{0,63}$`，非法 id 在任何写盘前失败；`--content` 与 `--source` 二选一。`--content` 把输入 `l<N>/` 复制进 `<ws>/content/` 使工作区自包含；`--source` 按“第N讲”规则识别并逐讲抽取到暂存区，不修改源目录与 `src/content`。构建先落 `<outRoot>/.staging-<id>-<pid>-<stamp>/`，全部成功后才替换 `<ws>/{content,lectures,data}` 并原子写 `workspace.json`（重建保留 `createdAt`）；失败只清理暂存区，提交阶段失败按逆序回滚。绝不删除 `<outRoot>`、`<ws>` 根、其他工作区或任何 sidecar。`npm run build:all` 只更新 `out/default/`；`npm run bundle:sync` 只重置包内 `out/` 后以包内 `content/` 构建 `out/default/`。

Host 发现（`lib/workspaces.mjs`）：`<outRoot>` 的直接子目录中名字匹配 id 正则且含合法 `workspace.json`（`id` 与目录名一致）的为受管工作区，`built` 以 `<ws>/data/manifest.json` 是否存在为准，`lectureCount` 从索引安全读取（读失败按 0，单个坏工作区不拖垮列表）；没有受管 `default` 而根 `<outRoot>/data/manifest.json` 存在时，合成 `legacy: true` 的 `default`（有效配置即基础五键）；两者都没有时返回未构建的合成 `default`，保证根 `out` 不存在时 `apply` 仍成功。排序为 `default` 优先、其余按 id 升序。公开快照只含 `{id,name,built,lectureCount,legacy}`，不含内部绝对路径。

有效配置（`effectiveConfigFor`）：受管 `<id>` 的 `outDir = path.relative(projectDir, <ws>)`（如 `out/default`）、`contentDir = <outDir>/content`、`lectureSourceDir = workspace.sourceDir || baseConfig.lectureSourceDir`、`sidecarDir = id === 'default' ? baseConfig.sidecarDir : <baseSidecarDir>/workspaces/<id>`；`projectDir` 与项目级 `chapters` 不变。于是 `Store.dataDir = <ws>/data`、正文取 `<ws>/lectures`、`export.run` 写 `<ws>/export`、`meta.health.config` 与 `recognizeFolder` 默认目录自动跟随活动工作区。legacy/全空兜底的 `default` 保持基础五键不变。

切换入口是主面板顶部的工作区下拉框。顶层 `createWorkspaceHost(ctx)` 负责发现与代际管理：挂载时调 `listWorkspaces()`，为活动工作区创建独立 `createApi(ctx)` 与 `createPanel(ctx, api)`；切换时先 `oldApi.close()`（此后旧代际所有 `call`/`patchSidecar` 同步以 `workspace-switched` 拒绝，不发 RPC），卸载旧内层面板让 cleanup 释放定时器/桥/Blob URL，再 `await oldApi.drain()` 等在飞普通调用与整段 `patchSidecar`（长轮询不计），随后才调 `switchWorkspace(id)`；成功后用返回快照重建全新代际，失败则用旧 activeId 重建新代际并显示错误。`switchWorkspace(id)` 在 Host 同一同步段内：现发现并定位目标 → 新建 `Store` 并 `readIndex()` 探测（目标索引损坏即失败，原状态不动）→ 新建 `DigestCache`/`LectureFileCache`/`IntentQueue` → 用新队列重建 phase2/phase3/nx handlers 与 `operationBus`（同一 `service` 对象）→ 一起提交 `config/store/digestCache/lectureFileCache/intentQueue/operationBus/activeWorkspace` → 清空 `phase2StateSeq`/`phase2StateSnapshot`/`phase2UndoStacks`/`phase3EditStacks` 与按 service 键的 `data.batch` 幂等缓存、`quiz` 会话缓存 → `dispose()` 旧队列 → 原子写活动指针（写失败只告警，不回滚内存切换）。与当前活动 id 相同则幂等返回，不重建缓存、不写盘；`id` 非字符串/空串/纯空白回 `math-lecture/bad-request`，不在发现列表回 `math-lecture/not-found`（details `{id}`）。`DigestCache` 实例带唯一 salt，并入 `digestToken` 哈希输入，切区后旧 `renderDigest` 游标在新缓存上回 `math-lecture/digest-expired`（cursor JSON 外形仍为 `{token,index}`）；异步旧任务捕获旧 store/cache，不会污染新缓存。

旧布局兼容：旧 npm 包或旧 `build:all` 的平铺产物（`<outRoot>/data/manifest.json` + `<outRoot>/<输出文件>.html`，无 `workspace.json`）被合成 legacy `default`；正文取件先查 `<outDir>/lectures/<outputFile>`，仅当不存在时只读回退 `<outDir>/<outputFile>`，两候选都受纯文件名与 `resolveInside` 守卫约束；两处都缺失回 `math-lecture/not-found`，消息只列相对候选位置。受管 `default` 与旧平铺根并存时以受管为准。未构建或索引为空时，状态栏显示「当前工作区没有可读讲次」/「已识别 N 讲，当前工作区未构建（无索引）」，目录与识别页在识别到原件时提示「已识别 N 讲原始文件，但当前工作区没有可读的已构建讲次」并建议先构建或切换工作区；只有确实打开了正文页签且未就绪、未报错时才显示「正文加载中…」，正文取件失败显示「正文加载失败」。识别报告口径：`listLectures()` 的 `recognition` 仅为脱敏元信息（`dir/ignored/chapters/readBytes/skipped`，不含 `lectures` 清单）；面板无 `LS.dir` 覆盖时以无参 `await api.recognizeFolder()` 向 Host 活动工作区默认目录取完整报告（含 `lectures`，用于“识别 N 讲”与未构建提示），调用失败才回退元信息；有 LS 覆盖时仍按 LS 目录手动识别，不静默回落。

## 持久化

面板侧偏好存 `localStorage`，键都在 `LS` 常量表里，共 14 个：`mlp.panel.pack`、`mlp.panel.theme`、`mlp.panel.dir`、`mlp.panel.lecture`、`mlp.panel.sidebar`、`mlp.panel.fullscreen`、`mlp.panel.bars`、`mlp.panel.level`、`mlp.panel.toc-examples`、`mlp.panel.digest-filter`、`mlp.panel.side-view`、`mlp.panel.example-filter`、`mlp.panel.wrongbook-filter`、`mlp.panel.doc-tabs`。前四条另有旧 kebab 键作读时回退（见 `LS_LEGACY`），写新键时把旧键清掉。多工作区不新增 LS 键：内容/讲次相关的 6 个键（`lecture`、`doc-tabs`、`digest-filter`、`example-filter`、`wrongbook-filter`、`dir`）由工作区壳经 `setWorkspaceLsScope(id, {inheritLegacy})` 映射为 `mlp.panel.ws.<id>.<short>`；`default` 仅在 scoped 键不存在时回退读取旧无前缀值（命中后只写 scoped 键），其余工作区无 scoped 值时使用各自缺省值；`pack/theme/sidebar/fullscreen/bars/level/tocExamples/sideView` 保持全局无前缀。作用域为空（旧调用路径与既有夹具）时行为与旧键逐字一致。

阅读进度、书签、标记、错题写 sidecar（`progress`、`bookmarks`、`marks`、`wrongbook`）：先读 `revision`，再带版本号提交；版本冲突时重试，最多三次尝试，仍失败就按「保存冲突」报错并提示再点一次。进度写盘失败会在状态栏给一次「进度未能保存」提示，下一次写盘成功后清掉。

学习数据按工作区隔离且不进 `out/`：`default` 工作区（受管 `out/default` 或 legacy 平铺）直接沿用基础 `sidecarDir`，因此旧安装的 `progress.json`、`bookmarks.json`、`marks.json`、`wrongbook.json`、`tags.json`、`collections.json`、`edit-overlay.json`、`drag-overlay.json`、`backup/`、`timeline/` 均无需迁移；其他工作区 `<id>` 落 `<baseSidecarDir>/workspaces/<id>/`，同样含 `backup/` 与 `timeline/`。活动工作区指针是 `<baseSidecarDir>/active-workspace.json`（`{schemaVersion,activeId,updatedAt}`，不是 sidecar kind），坏 JSON/缺文件/指向不存在 id 时回落 `default` 或第一个工作区。构建、重建与清理只碰 `<ws>/{content,lectures,data}`，绝不删除或改写任何 sidecar；人工删除整个 `out/<id>/` 也不影响学习记录。

阅读进度的桥上报带 `origin: 'init' | 'user' | 'jump'`：`init` 来自 iframe 首次 boot/恢复合成的上报，`user` 由滚轮、触摸与滚动键等真实滚动意图建立，`jump` 来自页内目录、搜索命中、「回到顶部」、桥 `jump` / `frame` 等主动跳转。客户端始终更新内存视图，但只有 `user` / `jump` 才进入 1.5s 防抖写盘；缺少 `origin` 的旧烘焙桥按合成 `init` 处理。写前把记录与载入时读到的 progress 基线比较（`blockId`/`anchor` 逐字、`scrollRatio` 差 < 0.00005）：等价则跳过，不 bump revision、不更新 `updatedAt`、不产生 backup/timeline；只有真实变化才落盘并更新基线。

`marks.add` 写盘前按整讲「可定位纯文本」校验 `quote`：按渲染 DOM 序拼接 `[data-block-id]` 的文本节点，跳过 `.katex`、`script`、`style`、`.mlp-fig-frame` 子树内的文本（公式位置为空）；既有 `mark.mlp-mark` 的文本照常保留，其余字符原样（不 trim、不折叠连续空白、不去零宽、不把 LaTeX 源码还原为文字）。`quote` 必须是该块纯文本的子串；给了 `prefix`/`suffix` 时须夹住同一处，两者各最多 32 个 UTF-16 码元且保留边界空白。纯公式/纯空白选区、LaTeX 源码或折叠空格的伪引文、错边界等非法输入回 `bad-request` 且不写盘；同一组 `(lecture, blockId, quote)` 已在库中时仍先回 `created: false`，且旧条目读取兼容、不改写。客户端的新选区用同一规则（Range 只交可定位文本节点）生成 quote/prefix/suffix；只有桥回执 `applied:true` 才把新标记写入 sidecar，失败不落盘并拆掉临时高亮回显。历史上含 KaTeX 渲染文本/零宽字符的旧标记不自动重绑、不改写 sidecar：本页面会话首次遇到时标为不可重放并只提示一次 info，之后跳过（列表仍显示）。

### 并发与一致性

- **跨进程锁**：sidecar 写入、时间线追加与 `restoreSidecar` 共用 `withFileLock`。锁文件是同目录的 `<文件>.lock` JSON 元数据 `{pid, hostname, startedAt, heartbeatAt, token}`；默认 TTL 60s、心跳 10s、获取超时 20s（调用/测试可覆盖）。同机 pid 已不存在可立即回收；心跳超过 TTL 视为陈旧（覆盖活 pid 卡死与跨机场景）；旧式纯 pid 文本锁与损坏锁按 pid / 文件 mtime 规则回收。接管前先把旧锁 rename 到唯一回收名并核对 token/原文与判陈旧时一致才丢弃；若中途已换上另一把新锁会尽量放回原位。释放时仅当锁内 token 与本次持有者一致才删除，绝不删他人新锁。超时错误码 `store/lock-timeout`，错误文本含锁路径、当前持有者信息、TTL 与删除/等待提示。
- **已知边界**：临界区是同步函数时事件循环被它占用，心跳定时器无法触发；单次临界操作若长于 TTL，可能被另一写者按陈旧锁安全接管——临界区应保持短小。跨机仅凭心跳墙钟判断，存在主机时钟偏差影响；极端接管竞态可能在锁旁留下 `.reclaim.*.tmp` 残留文件，不影响正常锁路径且不自动清理。人工删除锁文件前应确认提示中的持有进程已退出。
- **时间线是辅助日志**：先原子写盘提交 sidecar，再追加时间线；追加失败不会把已提交的写盘伪装成失败——`writeSidecar` 仍返回已写入的 `next`，handler 继续撤销栈与事件发布。告警写入进程内的 `store.timelineWarnings`（有界滚动缓冲，最多 50 条）、logger，并在返回值上尝试挂一个不可枚举的 `timelineWarning`。告警不落盘、不进入工具 JSON/diagnostics，也不会自动补发失败事件；诊断时用 `store.getTimelineWarnings()` 读进程内缓冲。时间线本身的坏行读取按原规则跳过并记 warning。
- **唯一性兜底**：锁内最终校验要求条目 `id` 唯一（wrongbook/marks/bookmarks 等）、标签 `name` 唯一、edit-overlay 的 `opId` 唯一；即使上层判重在并发下被绕过也会拒绝落盘（`invalid-entry`）。历史 sidecar 若已含重复 id/name/opId，该 kind 的下一次写入会被拒；须先备份 sidecar，再人工修复重复条目，不能依赖自动清理。
- **restoreSidecar**：只新增跨进程锁与原子写，不清洗、不升级旧结构，也不新增结构校验；备份 `kind` 必须与目标一致，恢复后的 revision 取备份内值，恢复写入时间线失败同样只记辅助告警。它是内部恢复路径，并非常规工具/RPC 入口。

## 配置

`projectDir`、`lectureSourceDir`、`outDir`、`contentDir`、`sidecarDir`。

`projectDir` 是讲义项目的根路径，`outDir`、`contentDir`、`sidecarDir` 都相对它解析。配置五键同时是工作区发现的基础：`outDir` 是工作区根（`<outDir>/<id>/`），`contentDir` 是基础内容配置，`sidecarDir` 是基础学习数据目录；活动工作区的有效五键由 `effectiveConfigFor()` 派生（见「多工作区」），`meta.health.config` 暴露有效值，`this.baseConfig` 保留原始解析结果。复制部署时，接收目录必须包含配置所指向的构建产物（旧平铺或受管 `out/<id>/`）、内容源与 sidecar 目录。汇总页使用的 shared 模块、KaTeX、样式和阅读脚本已收录在本包的 `vendor/` 内，运行时不读取包外的 `src/shared/` 或 `src/template/`。个人讲义目录写在 profile 层配置（`lectureSourceDir`），插件补丁文件不落个人路径。

## 语言

`locale/zh.json` 与 `locale/en.json` 同时携带插件 meta（标题、描述、详情页指向）与面板字典，随包发布，`exports` 用 `./locale/*.json` 模式暴露。

`client.js` 里的 `LOCALE_DICT` 与这两份 JSON 的面板键同键同值，`apply` 时注册进宿主 locale 运行时：注册返回的注销函数挂在 `ctx.effect` 上，卸载时字典退出运行时；同一运行时上重新装载时先注销上一份再注册当前字典，改过的字典因此立即生效。面板文案经 `lt()` 出口取值，宿主语言切到 English 时短按钮与空态文案跟着换；宿主没有提供 locale 能力时，这些位置回落内置中文。

## 构建版本戳

状态栏右下角有一行小字显示构建内容指纹，真机据此判断正在运行的代码是哪一版。`tools/dev/build-client.mjs` 先把 `BUILD_STAMP_INJECT` 保持为哨兵，对「23 个源片 + 全部注入投影（学科描述符、桥脚本、宿主令牌、桥中央表、操作注册表、ai-bus 镜像、REMOTE_METHODS、难度白名单、包名）」的确定性投影内容取 sha256 前 7 位十六进制作为内容指纹，再把注入位替换成它：同样内容必得同戳，任一源片或投影字节变化戳即变化，与 git HEAD 无关（ADV-01）。`resolveBuildStamp()` 在占位符尚未被构建替换时退回手写基线 `BUILD_STAMP`（`6622045·lazy4` 是历史基线，不代表当前提交）。多工作区改造新增 `panel/147-workspace-host.js` 源片（22→23），随后 Client 默认目录识别修复（无 LS 覆盖时无参 `recognizeFolder()` 取完整报告）与 task-8 UI 修复（工具条收起按钮解构 `toggleBar`、窄条展开 `aria-label`、工作区 `<select>` 保留原生并采用 DSH 控件令牌与面板标准尺寸（`border-l4` / `bg-layer-3` / 聚焦 business 主色 / 禁用 label-tertiary；height 26px、padding 0 8px、`radius-sm`、12px 字、min-width 160））后，bundle 在 DSH 0.4.0-alpha.1 适配前实测 709,189 B、stamp `d36295a`，适配后（Client 关联服务键迁到 `remote:mathLecture` 并重建 `client.js`）最终实测 709,388 B、stamp `4ba2b60`（W5 收尾时 682,378 B；W6 为 682,432 B）；`merge:check` 的 `client.js` 体积上限仍为 704 KiB（720,896 B，余量 11,508 B≈11.2 KiB，本轮未上调），下界、结构门与回归门未放宽。

## AI 操作与工具

面板供数的操作面共 82 条，其中 22 个 `math_lecture_*` 工具分组覆盖 72 条：多 action 组按 `action` 参数选择；单 action 的四组（`math_lecture_examples`、`math_lecture_stats`、`math_lecture_events`、`math_lecture_ai`）不带 `action`，直接按唯一操作调用（`math_lecture_catalog` 自 ST-57 加 `chapter` 后有两个 action，不再走摊平）；余下 10 条的归属在仓库 `docs/ai/README.md` 里逐条登记。工具与 RPC 共用一份输入校验与错误映射，对外只出现七个错误码：`math-lecture/config-invalid`、`math-lecture/not-found`、`math-lecture/revision-conflict`、`math-lecture/digest-expired`、`gateway/bad-request`、`gateway/capability-unsupported`、`gateway/internal`。

工具分组：`math_lecture_lookup`、`math_lecture_catalog`、`math_lecture_content`、`math_lecture_examples`、`math_lecture_wrongbook`、`math_lecture_marks`、`math_lecture_bookmarks`、`math_lecture_tags`、`math_lecture_progress`、`math_lecture_data`、`math_lecture_nav`、`math_lecture_state`、`math_lecture_ui`、`math_lecture_meta`、`math_lecture_overlay`、`math_lecture_export`、`math_lecture_quiz`、`math_lecture_stats`、`math_lecture_events`、`math_lecture_ai`、`math_lecture_timeline`、`math_lecture_collection`。

`math_lecture_content` 的 `read` / `block` 两个 action 认两种讲次写法：工具面的 `lecture` 在下发前归一成 wire 参数 `key`，两种同时给时以显式 `key` 为准；`blocks` / `math` 自己的 `lecture` 参数原样透传。

`edit.apply` 的 `op` 参数在注册表里带形状：五种 op 取值（`create-block`、`update-block`、`delete-block`、`convert-type`、`edit-latex`）、根层四个必填键（`opId`、`lecture`、`op`、`at`），以及嵌套的 `create` / `update` / `convert` / `latex` 对象与各自枚举。`meta.describe` 能展示这份 schema。条件必填与语义由 edit-ops 契约在 handler 侧校验：`create-block` 须 `blockId + create`（`blockId` 不重复，`parent` 为 `null` 或已存在的容器块 card/example/answer）；`update-block` 须 `blockId + 非空 update`（至少一个可更新键 content/title/label/data，允许显式清空值）；`delete-block` 须 `blockId`；`convert-type` 须 `blockId + convert.toType`；`edit-latex` 须 `blockId + latex` 且 `mathIndex`/`previous` 至少一个。条件或语义不满足回 `invalid-entry` 并附 `details.issues`；目标块不存在回 `not-found`；均不写盘、不增 revision。`meta.describe` 的 `format: 'zod-source'` 本版只把同一份 JSON Schema 串化成字符串，不产出 zod 源码。

`bookmarks.upsert`：省略 `anchor` 保留现有值，显式 `anchor: ""` 清空，新建省略得 `""`。`edit.list include:["preview"]` 的 preview 行只含有值键（`blockId`、`changeKind` 与有值时的 `title`/`label`），全响应可无损往返 JSON；`edit.undo direction=redo` 按原相对顺序把完整 op 插回 `ops`，只恢复原 op 不重算逆操作；undo/redo 两栈只在宿主进程内存（按 service 实例隔离），宿主重启后 sidecar 的 `ops` 仍在而两栈为空；写盘失败时 `ops` 与两栈逐项不变。同一 `opId` 的重复 `edit.apply` 幂等不重写。

`math_lecture_examples` 的 `lecture` 与 `difficulty` 提到顶层（归并进 wire 的 `filter`，显式 `filter` 里的同名键优先），结果分页返回：默认每页 20 条，`limit` 最大 500，`offset` 续取下一页，`total` 是筛选后的全量条数，`nextOffset` 在最后一页为 null。`difficulty: 'unknown'` 选未标注难度的例题；该空值在 `stats.overview` 与 `state.snapshot` 的 `byDifficulty` 计数里同样归 `unknown` 桶。返回面只有 `items`（本页）与 `total`（全量）单份，旧的 `examples` / `count` 同值副本已删。服务通道仍回全量列表。

`math_lecture_lookup` 的 `unified` 在小 `limit` 下把预算摊到八个分支，不再按分支顺序先到先得：每轮让还有候选的分支各取一行，`fulltext` 不再被 `examples` 吃光。`stats.branches` 给出 `count`、`quota`、`available`；有候选但没进页的分支 `quota: 0`，这就是空组的明确原因。`offset` 用上一页的 `nextOffset` 续取（工具面透传；面板 RPC 的参数表仍是 `text`、`include`、`limit`）。

`math_lecture_content` 的 `math`（`math.get`）只扫 `content[].html` 里的 `$...$` 片段；本版内容没有独立的 math 内容片，公式多内嵌在 `html` / `bodyHtml` 里。取不到时回 `math: []` 并附 `note` 说明这一点、指向 `content.block` 读块正文；`mathIndex` 越界仍回 `not-found`。

`math_lecture_stats` 的 `overview` 的 `lecture`/`chapter` 过滤同时作用于全部计数、mastery、coverage、review、activity 与 `coverage.lecturesTotal`（过滤后讲次集合大小；未知 chapter 回空/零统计而非全量；两者同给取交集）。它用错题 sidecar 填 `review.dueNext` 与 `review.stageHistogram`，用时间线填 `activity`（两者都按 `days` 窗口取、时间倒序、最多 20 条；`dueNextTotal` 是到期全量）。`counts.tags.total` 读 tags sidecar 的真实条目数（五条标签 handler 已落地，不再置空、不再附 `reason`）；`state.snapshot` 的 `tags` 同源给出 `total`、`names` 与 `revision`。`coverage.lecturesRead` 是「读完」讲数（scrollRatio ≥ 0.99），不是有进度的讲数。`math_lecture_quiz` 的 `draw` / `submit` / `history` 三条已实现：答题会话只存在宿主进程内存里，宿主重启即清空，答错的题自动收进 `wrongbook`。`draw` 的条目只带 `blockId`／`lecture`／`label`／`difficulty`／`source` 五项元数据，不含题干；要看题面按 `blockId` 再调 `math_lecture_content` 的 `example`（`withAnswer` 按需）取，这样一次抽几十道也不会把整讲 HTML 塞进响应。

`math_lecture_lookup` 的 `locate` 只回一份候选：`{ query, candidates, count, total, stats }`。工具面默认回 20 条，`limit` 截断列表；`total` 保持截断前的命中总数，`count` 是本批交付行数，`truncated` 说明是否还有剩余。服务通道（`query(text)`）仍回全量。

`math_lecture_catalog` 的 `list`（`listLectures`）把扫描目录相对项目根输出，目录落在项目外时只留末级路径，宿主机绝对路径因此不会进模型上下文。识别报告不再带 `lectures` 讲次表：讲次表只在 `index.lectures` 一份，`sourceFile` 是唯一文件口径。识别 RPC（`recognizeFolder`）仍回真实目录与完整报告，因为面板要把它们显示给用户。

`math_lecture_data` 的 `batch` 在中途某步失败时仍回 `ok: true`（失败在 `results` 里），因此还回 `committed`、`skipped`、`failed` 三个计数与「已提交 N 步、跳过 M 步」摘要；`results`、`partial`、`atomic` 语义不变，`stopOnError` 跳过的步不进 `results`。`partial` 仅在既有成功又有失败/跳过时为 true。`data.remove` 与 `data.removeWhere` 是 danger 操作：须 `acknowledge:true`（检查在存在性/kind 判断之前），无 ack 回 `confirmation-required` 且零写入；`data.batch` 任一步为二者时整批亦须 ack（顶层或该步各自带）。`removeWhere` 的 filter 只允该 kind 白名单键（marks=lecture/color/keyword；bookmarks=lecture/keyword；wrongbook=lecture/difficulty/mastered/dueBefore/keyword；tags=lecture/name/keyword），未知键、空对象、空或全空白 keyword 一律 `bad-request` 且零写入；`dryRun` 仅回 matched/ids。`data.undo` 的 kind 枚举为 marks/bookmarks/wrongbook/tags/progress/drag-overlay/collections，支持 restore/remove/snapshot/progress-snapshot/drag-snapshot，多步按逆序逐条回滚；回执 `undone` 是实际动作数、`stackDepth` 是剩余栈深，发布 `data.<kind>` 事件 `{op:"undo", count}`；不可执行动作自动跳过并清理，不堵塞栈。`data.batch` 的 `idempotencyKey` 为顶层 10 分钟 / 256 条进程内缓存：同键同规范参数重放首次成功结果并置 `diagnostics.replayed:true`，不重复执行；同键异参回 `idempotency-key-conflict`；失败不缓存、不落盘、重启失效。`meta.health.subjects[].sidecarKinds` 列真实 8 个 kind。`query.unified` 的无标签数据分支回 `skipped:"capability-unsupported"` 是 §2.3 的既有空数据标记（D-42），表示当前没有可汇总标签数据而不是标签能力缺失。

面板动作（`nav.*`、`ui.*`、`state.report`、`collection.open`）由 host 写进意图队列，浏览器里的面板轮询取走并回 ack。队列容量 512，`waitMs` 取值 0..25000，工具要等面板执行完再返回时给 25000。消费者 `stop()` 会兑现尚未到期的退避 promise，停止后 `settled()` 及时返回，不必等满 `retryMs`。面板挂载后还会长轮询 `event.poll(['data.*'])` 消费宿主写操作事件：`data.marks` / `data.bookmarks` 刷新标记与书签列表，`data.wrongbook` 同时刷概览与条目，`data.progress` 刷新进度，`data.collections` 刷新集合列表；`data.tags` 暂无可刷新的列表 loader，按无接线忽略，未知 topic 静默跳过。面板卸载即 `stop()`，同一时刻只保留一个消费者。`ui.result` 把查询结果推成结果面：面板最多 200 行，工具输出最多 50 行、64 KiB，超出时截断并给 `nextOffset`。

`nav.sideView` 的合法 `view` 只有 7 个：`toc`、`bookmarks`、`marks`、`progress`、`recognition` 是五个侧栏视图，`examples`/`wrongbook` 实际切到对应页签；`fulltext`、`stats` 已从枚举移除（D-47）。`nav.jump` 目标优先级固定 blockId > anchor > ratio；新开、隐藏或尚未就绪的页签先排队、就绪后补跳，当次回 `found:false,pending:true`（不是失败），已就绪活动页签须等桥回执成功（blockId/anchor 成功，ratio 要 `applied===true`）才回 `found:true`，已就绪定位失败回 `found:false,pending:false`。`ui.set key=bars` 的 value 是四键齐全对象 `{query,tabs,reader,status}`，true=显示/展开、false=折叠，与 `state.current.ui.bars` 同向；`applied` 只在真实状态改变时为 true（同值 `applied:false`）；全屏下四键有效状态均按 false 处理，尝试改 bars 回 `applied:false`（可带 blocked）且不改存储，退出全屏恢复个人设置。`ui.toast` 的 tone=error、显式 `sticky:true` 或带 `action` 的 toast 由客户端自绘栈常驻直到用户关闭或执行 action，普通 success/info 无 sticky/action 可走宿主短时提示；回执带 `persistent:boolean`。`nav.tab close` 回执的 `openTabs` 是关闭后的剩余页签（不含被关页签），`activeKey` 是关闭后的实际活动页签，活动页签或页签集合变化即 `changed:true`。

host 为每一条 `home=host` 且 channels 含 `service` / `rpc` 的操作登记 RPC 描述符，共 70 条（13 条冻结别名 ＋ phase2/3 操作 ＋ NX host 八条），host 方法面与面板 RPC 方法表因此同名同数。意图消费者依赖这条接线：`intent.poll`、`intent.ack`、`state.report` 都在这批已登记的方法里。多工作区的 `listWorkspaces()` / `switchWorkspace(id)` 是 UI 专用 RPC：Host 在注册循环之外手工 `markRemote`，Client 放在独立的 `WORKSPACE_REMOTE_METHODS` 表并并入 `$mount` 描述符，**不计入** 82 条操作注册表、70 条面板 RPC 表、22 组工具或 72 条工具 action；网关照常从源码读 `switchWorkspace` 的形参名 `id`。

Typert 网关从**方法源码**读 wire 形参名：取 `Function.prototype.toString` 里首个 `(` 到其后首个 `)` 之间的文本，每个逗号分段都须是唯一标识符，不能解构、不能带默认值、不能是 rest，网关再按这份名序把调用实参逐位解析。57 条非别名方法因此由 `new Function` 按注册表生成，形参列表逐字等于 `op.parameters` 的名与序。`writeSidecar` 现在也严格声明冻结的三参（`kind`、`data`、`expectedRevision`），时间线 `context` 改由方法体 `arguments[3]` 内部读取、不进签名，因此 70 条与注册表逐条一致、签名例外为零。注册表出现网关解析不了的参数名时，插件在加载期直接报错。

工具结果必须能无损往返 JSON：输出投影不带 `undefined` 值键。`query.blocks` 给缺失的块 `title`/`label` 补空串，`ai.collect` 剔除条目本身没有的键（书签没有 `quote`/`color`，标记没有 `anchor`）。工具层拿原值与序列化结果逐项比，键一旦丢失就整份拒收。

失败回到模型时带够纠正信息：工具层在消息里补 reason、校验 issues（键路径加说明）、合法 action 枚举；`meta.describe` 的 op 不存在时再补同域 op 名与合法域。host 侧的错误 reason 与消息逐字不动。

时间线是追加日志，`timeline.query`、`timeline.get`、`timeline.stats` 三条只读。`math_lecture_events` 的 `poll` 只读进程内环形队列，宿主重启后序号归零，要查更早的落盘历史用 `timeline.query`。集合定义存在 sidecar 的 `collections` kind，`collection.open` 经意图队列开页签，`digest.renderCollection` 与全量汇总共用同一套渲染管线与 32 MiB 缓存预算。逐条的操作表与工具表见 `docs/ai/`，该目录由注册表生成，`node tools/dev/gen-ai-docs.mjs --check` 比对不一致即报漂移。

时间线的 `kind` 有 9 种：wrongbook/bookmarks/marks/progress/collections/tags/quiz/edit-overlay/drag-overlay。冻结词表（D-38）：wrongbook = add/remove/update/grade/restore；bookmarks 与 marks = add/remove/update/restore；progress = update；collections = save/remove/restore；tags = add/update/remove/restore；quiz = draw/submit；edit-overlay、drag-overlay = update/restore。映射：`tags.upsert` 新增→add、已有→update（merge 并入旧条按 diff 记 remove），`tags.detach`/`rename`→update，`tags.delete`→remove；`edit.apply`/`drag.apply`→update，`edit.undo`（含 redo）与 sidecar.restore→restore；`collection.save`→save，`collection.remove`→remove；`wrongbook.add`/`batchAdd`/quiz 自动收题→add，单条/批量判分→grade，`wrongbook.update`→update。`quiz.draw` / `quiz.submit` 每次成功由 handler 显式追加一条 `kind:'quiz'` 事件（`op:'draw'|'submit'`、`entryId=sessionId`、`sessionId`、`summary` ≤ 200 字、`source`、可选 `traceId` 与非空 `lecture`、`revision:0`），摘要由 `quizEventSummary` 生成，不依赖 sidecar 写入；旧事件不改写。`data.undo` 支持 remove/snapshot/progress-snapshot/drag-snapshot/restore 并纳入 collections（D-36）。`restoreSidecar` 仅加锁/原子写（见「并发与一致性」）。

## 预留

AI 总结、编辑、拖拽、导出固化四个按钮为禁用态占位，契约见 `schema/reserved/`。面板自身不接模型，模型经上节的工具面调用。host 侧已实现编辑与拖拽覆盖层的写入：`edit.apply` / `edit.undo` / `edit.list` 落 `edit-overlay.json` 的 `ops`，`drag.apply` / `drag.list` 落 `drag-overlay.json` 的 `lectures`；写入带乐观并发，`expectedRevision` 过期回 `math-lecture/revision-conflict`，不带时按 handler 读到的当前 revision 提交。五种编辑操作（`create-block`、`update-block`、`delete-block`、`convert-type`、`edit-latex`）走同一个契约校验器，校验在对嵌套 op 对象的复制件上做，工具通道传来的冻结入参不会被回写；该契约已含上节的条件必填与语义规则（create 唯一性/parent 容器、其余目标块存在等）。`edit.apply` 在「内容源 + 既有覆盖层」的有效块表上做语义预演；旧覆盖层若含无法重放的坏 op，新编辑的预演退回内容源块表以免永久阻断。面板没有接线任何入口：面板源片与构建产物对 `edit-overlay` / `drag-overlay` 零消费，故面板侧编辑与拖拽逻辑未实现。导出固化已实现（W23/D62）：`export.run` 读 `edit-overlay` 的 `ops` 与 `drag-overlay` 的 `moves`，按 `include` 只应用点名覆盖层；用构建期同一渲染器（`shared/block-render.mjs` 的 `createRenderContext`）整段重渲染 main 区，只替换 `<main class="mlp-main" id="mlp-main">` 槽内部，main 区外逐字节保持；产物只写活动工作区的导出目录：受管工作区为 `out/<id>/export/`（默认 `out/default/export/`），旧平铺布局仍是 `out/export/`（`target` 为项目根相对路径且必须落在该目录内，缺省用清单 `outputFile` 原名），原讲义与 `data/` 一律不动。请求必须带 `acknowledge:true`，否则回 reason `confirmation-required`（错误码按既有映射落 `gateway/bad-request`）。`rebuildMath:false` 时 `edit-latex` 只承认操作、不参与本次渲染（导出件的该块公式渲染保持原样）。公式重渲染失败数只进 `export.run` 事件载荷，响应仍是 `outputFile` / `appliedOps` / `blockCount` / `contentHashChanged` 四字段。`export.run` 在渲染前按新契约逐条检查本讲 ops：旧盘上违反条件必填或空 update 的坏 op 回 `invalid-entry` 并附 issues，不写盘、不改该工作区导出目录，也不自动迁移/洗掉旧 op；`contentHashChanged` 只记本次新增/修改了内容的块 id，`delete-block` 不计入该数组（D-41；删除效果仍在正文）。`export.run` 的 `acknowledge:true` 与 `data.remove`/`data.removeWhere` 的确认门（D-34）、`data.batch` 幂等与撤销（D-35/D-36）见上节。
