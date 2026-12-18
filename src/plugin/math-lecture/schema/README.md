# 契约索引

## 冻结范围

本目录存放 P0 冻结的数据契约，后续阶段据此实现。契约版本为 `1.0.0`，各文件内的 `schemaVersion` 字段与本版本一致；修改契约须升版本号并同步更新引用方。

## 文件清单

| 文件 | 内容 |
|---|---|
| [block-manifest.schema.json](block-manifest.schema.json) | 每讲块清单：`{lecture, blocks:[{id,type,parent,order,anchor,title,contentHash}]}`，树形 |
| [block-types.json](block-types.json) | 块类型注册表：card、example、answer、note（tip/warn/meth/note-blue）、fbox、map-box、summary、table、figure-placeholder、signature |
| [sidecar.schema.json](sidecar.schema.json) | 8 种 kind：`wrongbook` / `bookmarks` / `marks` / `progress` / `edit-overlay` / `drag-overlay` 六种基础 kind，加 NX-01 两个加性 kind `collections`（保存有序选择集，单条 1–200 题）与 `tags`（标签及其讲次/块目标，供后续查询分支使用），各带版本字段 |
| [timeline.schema.json](timeline.schema.json) | 时间线追加日志的事件信封：9 种 kind；op 并集 add/remove/update/restore/grade/save/draw/submit（按 kind 的冻结词表校验，见 `docs/spec/nx-ops-spec.md` §3.1）；quiz 事件另带 `sessionId`；条目快照与写回 revision |
| [bridge-protocol.schema.json](bridge-protocol.schema.json) | postMessage 信封与各消息载荷的字段约束 |
| [bridge-protocol.md](bridge-protocol.md) | 桥协议语义：ready/theme-sync/pack-sync/search/mark/jump/reply/progress/wrongbook-add/pack-changed，含来源校验 |
| [chapters.json](chapters.json) | 章主题映射与文件识别规则 |
| [content-normalization.md](content-normalization.md) | 内容规范化、块哈希与保真比对判据 |
| [index-manifest.schema.json](index-manifest.schema.json) | 全量索引清单（out/data/manifest.json） |
| [missing-figures.schema.json](missing-figures.schema.json) | 缺图清单 |
| [reserved/](reserved/) | P7 预留接口契约：AI 取数 `ai-data.schema.json`、编辑 CRUD `edit-ops.schema.json`、拖拽覆盖 `drag-overlay.schema.json`、导出固化 `export.schema.json`；目录说明见 [reserved/README.md](reserved/README.md) |

## 块 id 与显示顺序

块 id 在抽取期一次性分配并登记到 `src/content/l{N}/content.json` 的 `blocks` 数组，重建时沿用，所以 id 不随内容重排变化。源元素带 id 的块沿用源 id 作键（如 `l3-s1`、`l3-e3-5`），其余块按类型加序号分配（如 `l3-note-001`）。id 是不透明键，代码不得从 id 解析顺序；显示顺序由 `order` 字段与拖拽覆盖层表达。例题的显示标签（例3.5）存在 `label` 字段，拖拽改顺序时标签保持原样。

## 章主题映射

| 章 | 讲次 |
|---|---|
| 极限与连续 | 1、2 |
| 一元函数微分学 | 3、4、5、6、7 |
| 一元函数积分学 | 8、9、10、11、12 |
| 多元函数微积分 | 13、14 |
| 微分方程 | 15 |

文件识别按文件名中的「第N讲」（阿拉伯数字）匹配，按 N 升序排序；不匹配的 HTML 忽略并列入识别报告。
