# Math lecture panel backend

## What it does

This Host bundle indexes the calculus lecture handbooks and serves the panel's data needs over the `ctx.remote.mathLecture` namespace. It reads the build-time manifests under `out/data/` and the per-lecture content sources under `src/content/`, so the panel never parses raw HTML at runtime.

## Remote methods

| Method | Purpose |
|---|---|
| `listLectures` | Prebuilt index plus a recognition report for the configured source folder |
| `readLecture(key)` | One lecture's block manifest and content source |
| `readLectureFile(key)` | Built dual-style single-file HTML for the panel iframe; resolves the index `outputFile` under `out/lectures/` |
| `readBlock(key, blockId)` | One block's content |
| `query(text)` | Cross-lecture location, e.g. "第3讲 例3.5" or "第三讲例四" |
| `searchFulltext(text, filter)` | Cross-lecture full-text search over example bodies, answers and notes, block-level hits |
| `listExamples(filter)` | All examples, filterable by lecture and difficulty |
| `wrongbookSummary` | Wrongbook totals by lecture/difficulty/mastery and a review queue |
| `readSidecar(kind)` / `writeSidecar(kind, data, expectedRevision)` | Sidecar read and optimistic-concurrency write |
| `recognizeFolder(dir)` | Recognize lectures by the 第N讲 rule and cluster them into chapters |
| `renderDigest(filter)` | Aggregated examples + wrongbook digest rendered as one self-contained dual-style HTML document |
| `renderDigestChunk(cursor)` | Continue a chunked digest document from a `renderDigest` cursor |

## Query, file and digest RPCs

### `searchFulltext(text, filter)`

Cross-lecture full-text search covering example stems/answers/notes, `note` comments, `answer` solutions and other block types; returns block-level hits.

- Payload:
  - `text` — required non-empty string; an empty string or non-string throws `gateway/bad-request`.
  - `filter` (optional): `{ lecture?: string | number, type?: string, limit?: number }` — `lecture` filters by lecture key (e.g. `l1`) or lecture number; `type` matches block `type` or `kind` (`example` / `answer` / `note` / `body`); `limit` caps the returned hits, default `50`.
- Returns:

  ```
  { query, total,
    hits: [{ lectureNumber, lecture, blockId, anchor, type,
             kind: example | answer | note | body, label, title, snippet, score }],
    stats: { indexed: true, scanned } }
  ```

  `snippet` is a preview around the match; `score` ranks the hit; `stats.scanned` is the number of blocks indexed.
- Index lifecycle: the full-text index is built lazily per Store instance and stays resident until that instance is reclaimed. It does not watch content/manifest changes at runtime; after rebuilding content, restart the Host or replace the Store instance.

### `readLectureFile(key)`

- Payload: `key` — lecture key as listed in the index.
- Returns: `{ key: string, outputFile: string, html: string }` — `html` is the built dual-style single file read from `out/lectures/<outputFile>`.
- Errors: `math-lecture/not-found` when the key is absent from the index or the built file is missing.

### `renderDigest(filter)`

Collects examples and wrongbook entries, then renders a self-contained dual-style HTML document for the panel iframe `srcdoc`.

- Payload `filter` (optional): `{ scope?: 'all' | 'examples' | 'wrongbook', lecture?: string | number, chapter?: string, difficulty?: string }`; defaults to all examples plus wrongbook entries.
- Returns, when the document is ≤ 8 MiB:

  ```
  { mode: 'full', html, bytes, totalBytes, chunks: 1, chunk: 0, nextCursor: null,
    items, wrongItems, lectures, chapters, mathCount, mathErrors, scope, wrongbookRevision }
  ```

- Returns, when the document exceeds 8 MiB (split at lecture section boundaries):

  ```
  { mode: 'chunked', html, bytes, totalBytes, chunks, chunk: 0,
    nextCursor: string | null, tail,
    items, wrongItems, lectures, chapters, mathCount, mathErrors, scope, wrongbookRevision }
  ```

  The first chunk is returned with the document head; follow up with `renderDigestChunk`. `nextCursor` is a JSON string (holding `{ token, index }`), `null` on the last chunk, matching the `renderDigestChunk` payload shape.
  The chunk budget is 8 MiB minus the document `tail`; the first chunk also carries the document `head`, so its `bytes` may exceed the 8 MiB limit by the size of `head`, while every later chunk stays within the budget.
- Stats: `items` total entries, `wrongItems` wrongbook entries, `lectures` lectures covered, `chapters` chapters covered, `mathCount` pre-rendered formulas, `mathErrors` formula render errors, `scope` active filter scope, `wrongbookRevision` wrongbook sidecar revision.

### `renderDigestChunk(cursor)`

- Payload: `cursor` — the `nextCursor` JSON string (`{ token, index }`) returned by `renderDigest` or a previous `renderDigestChunk`.
- Returns:

  ```
  { mode: 'chunked', html, bytes, totalBytes, chunks, chunk,
    nextCursor: string | null, tail, done }
  ```

  The last chunk carries `done: true` and the document `tail` (`</main>` and the reading script); the client concatenates chunks in order to assemble the full page.
- Errors: `gateway/bad-request` for an unparsable cursor, an out-of-range chunk index, or a cursor pointing at a `full` document; `math-lecture/digest-expired` when the cached digest has been evicted — call `renderDigest` again.

## Configuration

`projectDir`, `lectureSourceDir`, `outDir`, `contentDir`, `sidecarDir`.

## Limitations

This directory is the legacy Host package (this bundle serves data only). Client UI is delivered (legacy package @local/math-lecture-panel); the current mainline is the single package `@local/math-lecture`, carrying both Host and Client halves. This document is retained for lossless rollback; see `src/plugin/math-lecture/docs/DETAIL.md`. The reserved AI/edit/drag/export features stay deferred. Sidecar writes refuse on a revision conflict rather than merging.
