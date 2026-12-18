# 预留接口契约

## 范围

本目录冻结四类预留接口的数据契约，供后续阶段实现。契约冻结时只产出契约与禁用态占位，不接模型；当前树的实现进度按实测分两档：编辑与拖拽的 host 侧写入已实现（`edit.apply` / `edit.undo` / `edit.list` 落 `edit-overlay.json`，`drag.apply` / `drag.list` 落 `drag-overlay.json`），面板未接线任何入口——面板源片与构建产物对 `edit-overlay` / `drag-overlay` 零消费，故面板侧编辑与拖拽逻辑未实现；AI 取数的 host 侧 `ai.collect` 已实现、面板未接线；导出固化已实现（W23/D62：`export.run` 读两覆盖层、重渲染 main 区、只写 `out/export/` 新文件，原讲义与 `data/` 不动），P8 一键替换原目录不做。占位按钮（AI 对话切换、编辑、拖拽手柄、导出）仍由面板 Client 按禁用态渲染。

## 文件清单

| 文件 | 契约 | 占位形态 | host 侧实现现状（当前树） |
|---|---|---|---|
| [ai-data.schema.json](ai-data.schema.json) | AI 取数：从 sidecar 汇总错题与标记句子的请求/响应 | 悬浮/侧边对话切换按钮，禁用态 | 取数已实现：`ai.collect`；面板未接线 |
| [edit-ops.schema.json](edit-ops.schema.json) | 全块级 CRUD、类型转换、公式 LaTeX 编辑、撤销栈 | 「编辑」按钮，禁用态 | 写入已实现：`edit.apply` / `edit.undo` / `edit.list` → `edit-overlay.json` 的 `ops`；面板未接线 |
| [drag-overlay.schema.json](drag-overlay.schema.json) | 多级拖拽覆盖层：跨级 reparent、顺序与父级变更 | 拖拽手柄，禁用态 | 写入已实现：`drag.apply` / `drag.list` → `drag-overlay.json` 的 `lectures`；面板未接线 |
| [export.schema.json](export.schema.json) | 导出固化：覆盖层 → HTML | 导出按钮，禁用态 | 已实现：`export.run` 读覆盖层 → 重渲染 main 区 → 写 `out/export/` 新文件；原讲义与 `data/` 不动 |

## 与 P0 契约的关系

编辑操作存 `sidecar edit-overlay.json` 的 `ops` 数组，拖拽结果存 `drag-overlay.json`，两者形态在 [sidecar.schema.json](../sidecar.schema.json) 已冻结信封；本目录细化操作载荷与规则。块类型与 container 约束引用 [block-types.json](../block-types.json)，块 id 与显示标签的解耦引用 [block-manifest.schema.json](../block-manifest.schema.json)。

## 共同约束

块 id 在编辑与拖拽中保持不变，例题显示编号（例3.5）保持原样，只有显示顺序随覆盖层变化。编辑与拖拽结果先存覆盖层，导出固化时才写回 HTML，且导出写新文件，原讲义与备份不动。导出件须重跑保真校验，未改动部分仍须与原件零差异。
