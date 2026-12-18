# Math lecture panel — Client (legacy package, retained for rollback)

> The current mainline package is `@local/math-lecture`. This document describes the legacy client package and is retained for lossless rollback. See `src/plugin/math-lecture/docs/DETAIL.md` for the merged package.

## Entry

A "Math lectures" entry appears in `sidebar.panellist`; it opens the main panel in the `main` slot under key `math-lecture`. Controls use `--dsw-alias-*` tokens only, so the panel follows the host theme.

## Layout

The left column is a two-level book contents: chapters are exam topics, entries are lectures. Two inputs above it handle cross-lecture lookup and the source-folder path with a scan button.

The panel has three kinds of container, each with its own job:

1. Sidebar tabs (`TABS`, three): contents, examples, mistakes.
2. Document tabs (multi-window): one "Lecture N" tab per opened lecture plus one "Digest" tab, sharing a single tab strip. A tab record's `kind` takes exactly two values (`lecture` / `digest`); clicking an already-open tab only switches to it and does not reload the document. Each document's iframe stays mounted (hidden, not unmounted); at most three are resident, and beyond that the least recently activated one is evicted with its reading position kept.
3. Sidebar views (`SIDE_VIEWS`, six): contents, bookmarks, marks, progress, recognition, search. They sit next to the tabs and stay on screen, so no tab switch is needed. The search view is opened from the search bar: its button is greyed out with a `0` count when there are no hits, and the panel returns to contents when hits are cleared or were never there.

The right column is the reader. Its toolbar carries the current lecture title, the style switch (paper / host), the light-dark switch, in-lecture search, bookmark, mark, and four disabled placeholders for AI summary, editing, dragging and export.

## Data

Everything comes from the Host bundle through `ctx.remote.mathLecture`: lecture listing, cross-lecture lookup, example listing, mistake aggregation, sidecar read/write and folder scanning.

The panel does not re-serialize the document at runtime; it only touches a few anchors. The in-lecture contents are extracted from the sidebar fragment the built file already carries — only that fragment is parsed, never the whole document. The digest page is assembled from HTML the host rendered, chunk by chunk, into a `srcdoc` iframe. Embedding injects a hidden style block, a first-frame theme stamp and a few small scripts (wrongbook button, hover tip, right-click mark bar). Block manifests and lecture metadata are read by the host; the panel does not parse manifest source.

The reader file is not fetched from a static URL and no path is guessed: the panel calls the host's `readLectureFile(key)`, receives the full dual-style single file, and hands it to the iframe as a Blob URL. Reading works offline and file access uses the same authenticated RPC. The previous Blob URL is revoked when the lecture changes or the panel unmounts.

## Bridge

Twelve message types, registered in `src/shared/bridge-contract.mjs`: panel to frame are `theme-sync`, `pack-sync`, `search`, `mark` and `jump`; frame to panel are `ready` (block manifest, lecture metadata, capability list), `progress`, `pack-changed`, `wrongbook-add`, `mark-add` and `mark-remove`; every answer comes back as `reply`. A message is accepted only when its source is the current iframe and its channel and version match. Style changes travel in both directions (`pack-sync` down, `pack-changed` up) and persist in `localStorage`.

## Persistence

Panel preferences live in `localStorage`; all 14 keys are listed in the `LS` table: `mlp.panel.pack`, `mlp.panel.theme`, `mlp.panel.dir`, `mlp.panel.lecture`, `mlp.panel.sidebar`, `mlp.panel.fullscreen`, `mlp.panel.bars`, `mlp.panel.level`, `mlp.panel.toc-examples`, `mlp.panel.digest-filter`, `mlp.panel.side-view`, `mlp.panel.example-filter`, `mlp.panel.wrongbook-filter` and `mlp.panel.doc-tabs`. The first four also fall back to the legacy kebab keys listed in `LS_LEGACY` when reading, and the legacy key is removed once the new key is written.

Progress, bookmarks, marks and mistakes are written to sidecar files (`progress`, `bookmarks`, `marks`, `wrongbook`): read `revision` first, then write with the expected revision. On a revision conflict the panel retries, up to three attempts in total; if it still fails it reports a save conflict and asks the user to click again. A failed progress write shows a one-time "progress not saved" note in the status bar, cleared after the next successful write.

## Reserved

AI summary, editing, dragging and export are disabled placeholders backed by the contracts in `schema/reserved/`.

## Locale

`locale/zh.json` and `locale/en.json` ship with the package and are exposed through the `./locale/*.json` export pattern. The `LOCALE_DICT` in `client.js` carries the same keys and the same values; `tests/client/g9-inject.test.mjs` compares the two so a dictionary edit cannot land in one copy only.

`apply` registers the dictionary with the host locale runtime. The disposer that `register` returns is attached to `ctx.effect`, so unloading the plugin removes the dictionary from the runtime, and reloading unregisters the previous copy before registering the current one. Panel copy reads through `lt()`, which serves the short control labels and the empty-state texts in the active host language and falls back to the built-in Chinese when the host offers no locale service.

## Build stamp

The status bar shows a small build stamp. `resolveBuildStamp()` returns the value of `BUILD_STAMP_INJECT` once a build step replaces that placeholder with a git short hash, and otherwise falls back to the hand-written `BUILD_STAMP` baseline (`6622045·lazy4`, where the part before `·` is the commit short hash).
