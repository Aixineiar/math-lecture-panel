# 高数讲义面板插件 · 任务文档

## 0. 项目与写入范围

项目根目录为 `$REPO_ROOT`。全部产物只进该项目内部。

| 子目录 | 用途 |
|---|---|
| `docs/` | 本三份计划文档 |
| `src/template/` | 单一共享重构模板与构建脚本（单源维护） |
| `src/content/` | 从原件抽取的每讲教学内容源 |
| `src/plugin/` | DSH 插件 Host 与 Client 源码 |
| `schema/` | 块清单、sidecar、桥协议、预留接口契约 |
| `out/` | 重构后的 15 个单文件与每讲 manifest |
| `backup/` | 原件备份 |
| `data/` | 插件 sidecar 数据目录（运行时） |
| `tmp/` | 一次性验证，用完删 |

维护端采用单一共享模板加每讲内容源，只维护一份。构建期把模板与内容展开为自包含单文件；因为单文件约束要求每个文件自包含，所以输出端的重复不可避免。

## 1. 阶段划分与依赖

| 阶段 | 任务 | 依赖 | 写入范围 |
|---|---|---|---|
| P0 | 脚手架与契约冻结 | 无 | `schema/`、项目骨架 |
| P1 | 代表文件深度审计 | P0 | `docs/audit.md` |
| P2 | 重构模板与构建管线 + 第3讲样张 | P1 | `src/template/`、`src/content/`、`out/` |
| P3 | 内容保真校验管线 | P2 | `src/template/verify` |
| P4 | 批量应用至 15 讲 + 缺图清单 + 备份 | P3 | `out/`、`backup/`、`src/content/`、`src/template/verify/reports/batch/` |
| P5 | 插件本体（入口 + 面板 + iframe 桥） | P0、P4 | `src/plugin/` |
| P6 | 面板功能实现 | P5 | `src/plugin/`、`data/` |
| P7 | 预留接口契约与占位 | P0、P5 | `schema/`、`src/plugin/` |
| P8 | 验收与一键替换交付 | P4、P6、P7 | `out/`、原目录 |

P2 含第 3 讲宿主风对照样张，供使用者定夺正文最终风格；样张确认前不批量铺开宿主风。

## 2. P0 契约冻结

冻结以下契约，后续阶段据此实现：

- 块清单 schema：`{lecture, blocks:[{id, type, parent, order, anchor, title, contentHash}]}`，树形。
- 块类型注册表：card、example、answer、note（tip/warn/meth/note-blue）、fbox、map-box、summary、table、figure-placeholder、signature。
- sidecar schema：错题、书签、标记句子、进度、编辑覆盖、拖拽覆盖，各带版本字段。
- 桥协议：postMessage 消息类型（theme-sync、search、mark、jump、ready），含来源校验。
- 预留接口契约：AI 取数、编辑 CRUD、拖拽覆盖、导出固化。

块 id 命名须稳定且与显示顺序解耦，因为拖拽只改覆盖层顺序，不改 id。例题保留原编号（例3.5）作为显示标签，内部 id 独立。

## 3. P1 代表文件审计

代表文件取第 3 讲（`第3讲_一元函数微分学的概念_v3.html`），因为它含完整的例题、折叠答案、注释、重点框与图引用，格式最具代表性。

已勘察到的问题清单（P1 须复核并补全）：

| 编号 | 问题 | 证据 |
|---|---|---|
| A1 | CDN 依赖阻塞首帧、离线不可用 | KaTeX 与 Google Fonts 均走 jsdelivr/googleapis |
| A2 | 契约与实现不一致 | 头部契约 C2 写例题 id 为 `exN`，实际为 `e3-5` |
| A3 | 15 份内联 CSS/JS 重复 | 每文件约 1300 行样式 + 400 行脚本 |
| A4 | 死代码与空元素 | 空 `<h2></h2>`、重复 `sec-label` |
| A5 | 行内样式未走组件类 | `style="color:var(--indigo);font-weight:700"` 散落 |
| A6 | 插图缺失 | 正文引用图3-5~3-9，全目录无 `<img>` |
| A7 | 统一接口却重复实现 | `window.LT` 已存在，wrongbook 仍自拼 innerHTML、直接操作 DOM |
| A8 | 滚动校正冗余 | 预渲染后布局稳定，6s settle 轮询失去存在理由 |

P1 产出 `docs/audit.md`，逐条给出定位、影响与重构对策。

## 4. P2 重构模板与构建管线

构建管线步骤：

1. 从原件抽取教学内容源，保留文字与公式逐字内容。
2. 用共享模板生成结构：固定 UI → 内容区（hero/侧栏/块）→ 增强占位。
3. 构建期预渲染公式为静态 HTML，内联 KaTeX CSS 子集，保留 `data-latex`。
4. 为每个视觉块分配稳定 id，输出 `manifest.json`。
5. 行内样式归并为组件类；删除空标签与死代码。
6. 图引用生成占位框，登记缺图清单。
7. 所有模块经单一内部 API 通信；wrongbook 等增强移交面板，单文件因此仅留阅读核心与 data 钩子。

第 3 讲先出讲义风样张与宿主风对照样张各一份，供使用者确认。

## 5. P3 内容保真校验

校验脚本从原件与重构件分别抽取规范化教学内容：去标签、折叠空白、按序提取文字与 `data-latex` 公式。排除装饰编号、空标签、图占位框。

通过判据：两侧序列按 LCS 序列对齐比对（先求最长公共子序列对齐两侧位置，再逐 token 全等比较），差异列表为空。单点插入/删除只报真实差异位置，不把后续 token 级联错位；任何差异都阻断 P4 批量应用，须先修正。

## 6. P4 批量应用

对 15 讲逐一执行 P2 管线与 P3 校验，产物进 `out/`，原件进 `backup/`。汇总缺图清单与识别报告。批量完成后原目录仍不动，等 P8 验收。

## 7. P5 插件本体

- Host bundle：manifest、Config（数据文件夹路径、性能阈值）、locale、icon、detail。
- Client：`sidebar.panellist` 注册入口，`main` keyed 注册主面板。
- 面板控件用 `require('@deepseek-ai/dsh-client-ui-primitives')`，容器用 `--dsw-alias-*` 令牌。
- 正文 iframe 加载 `out/` 单文件，postMessage 桥同步主题、搜索、标记、跳转。
- 数据文件夹选择器 + 自动识别（第N讲规则）。

## 8. P6 面板功能

按需求文档第 7 节逐项实现。索引与块清单在构建期预建，面板首屏只读索引，不运行时解析全部 HTML。错题、书签、标记、进度写 sidecar。

## 9. P7 预留接口

仅产出契约与禁用态占位，不接模型；当前树实测补记：编辑与拖拽的 host 侧写入已实现（`edit.apply` / `edit.undo` / `edit.list` → `edit-overlay.json` 的 `ops`，`drag.apply` / `drag.list` → `drag-overlay.json` 的 `lectures`），面板未接线、面板侧不实现编辑器与拖拽逻辑；导出固化已实现（W23/D62：`export.run` 读两覆盖层、用构建期同一渲染器重渲染 main 区、只写 `out/export/` 新文件，原讲义与 `data/` 不动），面板导出按钮仍为禁用态占位：

- AI：取数契约 + 悬浮/侧边切换占位。
- 编辑：全块级 CRUD/类型转换/LaTeX 编辑/撤销栈契约 + 进入编辑按钮占位。
- 拖拽：多级覆盖层契约 + 手柄占位。
- 导出固化：覆盖层→HTML 契约 + 导出按钮占位。

## 10. P8 验收与交付

按验收文档逐项跑测。全部通过后一键替换原目录，保留 `backup/` 回滚副本。报告验证状态与未验证项。

## 11. 章主题映射表

| 章 | 讲次 | 关键词 |
|---|---|---|
| 极限与连续 | 1、2 | 函数极限、连续、数列极限 |
| 一元函数微分学 | 3、4、5、6、7 | 微分学概念、计算、应用 |
| 一元函数积分学 | 8、9、10、11、12 | 积分概念、计算、应用、积分等式与不等式 |
| 多元函数微积分 | 13、14 | 多元函数微分学、二重积分 |
| 微分方程 | 15 | 微分方程 |
