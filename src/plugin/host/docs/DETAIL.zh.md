# 高数讲义面板后端

## 功能

本 Host bundle 索引高数讲义手册，经 `ctx.remote.mathLecture` 命名空间向面板供数。它读取 `out/data/` 下的构建期块清单与 `src/content/` 下的每讲内容源，面板因此不在运行时解析原始 HTML。

## Remote 方法

| 方法 | 用途 |
|---|---|
| `listLectures` | 预建索引，附配置源文件夹的识别报告 |
| `readLecture(key)` | 一讲的块清单与内容源 |
| `readLectureFile(key)` | 面板 iframe 取件用的构建后双风格单文件；按索引 `outputFile` 解析到 `out/lectures/` |
| `readBlock(key, blockId)` | 单块内容 |
| `query(text)` | 跨讲定位，如「第3讲 例3.5」「第三讲例四」 |
| `searchFulltext(text, filter)` | 跨讲全文检索，覆盖题面/答案/注释，命中到块级 |
| `listExamples(filter)` | 全部例题，可按讲次与难度筛选 |
| `wrongbookSummary` | 错题按讲次/难度/掌握态汇总，附复习队列 |
| `readSidecar(kind)` / `writeSidecar(kind, data, expectedRevision)` | sidecar 读取与乐观并发写入 |
| `recognizeFolder(dir)` | 按第N讲规则识别讲义并聚类到章 |
| `renderDigest(filter)` | 汇总例题 + 错题，渲染成一份自包含双风格 HTML 文档 |
| `renderDigestChunk(cursor)` | 按 `renderDigest` 游标续取汇总分片文档 |

## 查询、取件与汇总 RPC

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
- 返回：`{ key: string, outputFile: string, html: string }`；`html` 为从 `out/lectures/<outputFile>` 读取的构建后双风格单文件。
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

## 配置

`projectDir`、`lectureSourceDir`、`outDir`、`contentDir`、`sidecarDir`。

`projectDir` 是讲义项目的根路径，`outDir`、`contentDir`、`sidecarDir` 都相对它解析。复制部署时，接收目录必须包含配置所指向的构建产物、内容源与 sidecar 目录。汇总页使用的 shared 模块、KaTeX、样式和阅读脚本已收录在 Host 包的 `vendor/` 内，运行时不读取包外的 `src/shared/` 或 `src/template/`。

## 限制

本目录是旧 Host 包（本 bundle 仅供数）；Client UI 已交付（旧包 @local/math-lecture-panel），当前主链已合并为单包 `@local/math-lecture`（Host 与 Client 同包）。本说明仅为无损回滚保留，新包说明见 `src/plugin/math-lecture/docs/DETAIL.zh.md`。AI/编辑/拖拽/导出预留功能仍标注暂缓。sidecar 写入遇版本冲突即拒绝，不做合并。
