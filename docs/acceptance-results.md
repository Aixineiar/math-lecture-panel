# task-13 P8 验收结果

## 证据目录状态声明

本记录引用的 `tmp/final-acceptance/` 目录与 `tmp/final-acceptance-replace.ps1`、`tmp/final-acceptance-rollback.ps1`、`tmp/final-acceptance-sandbox-test.ps1`、`tmp/final-acceptance-rollback-drill.ps1`、`tmp/final-acceptance-hashes.json` 共 5 份工装（4 个 `tmp/final-acceptance-*.ps1` + 1 个 `-hashes.json`）已随 `tmp/` 清理、从未入库（`tmp/` 被 `.gitignore` 排除，`git ls-files tmp` 为 0），下游引用该目录的行不可复核。

正文（判定表、回滚脚本表、产物清单与叙述）按 `tmp/final-acceptance` 计 **43 行 / 54 处**（行级匹配，含 4 个 `tmp/final-acceptance-*.ps1` 与 1 个 `-hashes.json` 工装名）：16 行判定表（C1、C5、S1–S3、S5–S7、B1、B4、F5、D1、R1–R4；C2–C4 以「同上」承接同一报告）、5 行回滚脚本表、13 行产物清单、9 行叙述与执行记录。本声明段自身另含 3 行 / 11 处路径名，全文实测 46 行 / 65 处，差额全部来自本声明段。判定表中仍存活的目标路径逐行标「现存」，可继续按现值复核。

## 验收范围与三态口径

本记录覆盖 task-13 的验收与交付：离线复核、真机已验项、R2 真实目录替换、R3 用真实备份做的隔离还原演练，以及用户授权的测试数据清空。离线验收由 acceptance-qwen 于 2026-11-30 18:00–18:12 重跑全部离线脚本后出具，R2 与 R3 由 replace-finish 于 2026-11-30 18:24–18:27 执行并复核。每项按三态之一记录：

- **离线复核**：本轮重跑脚本取得证据，判据以本轮输出为准。
- **真机已验**：证据来自真机代理的截图与 sidecar 记录（panel-live-final 的 tmp/final-ui-report.md、fix-9-features 的 tmp/verify-task27-notes.md、panel-results-resume 的 tmp/task28-resume-report.md，以及 tmp/ui-8/9/10-* 截图）。
- **真机未复核**：该项没有可操作的真机证据。用户已决定按自检证据交付，这类项如实标注，不阻塞交付。

F12–F16（公式复制放大、打印导出按钮、键盘快捷键、随机抽题、统计面板）是用户明确暂缓的项，按范围外记录。跨讲义全文搜索同样由用户暂缓，单独列在 F19。TK-11 打印等价的既有证据已随历史审查记录清理，只留本轮浏览器打印断言。

运行环境：bundled node v24.21.0，本机 Edge headless，file:// 协议，每页新建无痕上下文并禁用缓存与网络。

## structural 复核结论

前任代理新增的 DOM 父子/锚点加强检查曾报 structural=FAIL。复核结论是脚本断言误报，15 讲产物没有真实的块结构缺陷。本轮重跑 tmp/final-acceptance-static.mjs，15 讲的 DOM 父子、锚点、块类型、同级 order 连续性、视觉块数与公式数量加强检查全部通过，static-report.json 的 structuralFailures 为空数组。

误报的来源是选择器口径：正文里的「＋错题本」按钮复用所属例题的 data-block-id，作为控件挂钩存在。加强检查现在只统计带 data-block-type 的视觉块，按钮挂钩单独记录在 B1 的 controlIdDuplicates 字段，不计为重复块。

## 内容保真（硬门禁，C1–C5）

15 讲双风格全部通过，内容差异为 0。规范化序列共 27213 个 token，公式 11883 个，视觉块 1585 个，例题 400 道，缺图 22 处。

> 时间序说明（2026-12-07 补）：本记录是 2026-11-30 的验收快照——11-30 两树同源；12-02 重建后 `out/` 为 1599 块 / 36 缺图（36 = 缺图条目数；figure-placeholder 块数为 32），`src/content` 停在 1585 / 22；12-07 ST-08 从上游原件重抽 `src/content`，两树对齐为 1599 / 32；R2「一键替换」的结论对应 2026-11-30 18:24 的替换时点，目标目录 15 份是 11-30 旧产物，与 12-02 重建后的 `out/lectures` 不同。

| 编号 | 检查项 | 状态 | 结果 | 证据 |
|---|---|---|---|---|
| C1 | 教学内容零丢失 | 离线复核 | 通过：15 讲 LCS 序列对齐比对差异 0 | tmp/final-acceptance/static-report.json、tmp/final-acceptance/fidelity/report-l1.json 至 report-l15.json |
| C2 | 公式源可回读 | 离线复核 | 通过：11883 个公式中 data-latex 主路径无空值；annotation MathML（`encoding*=x-tex`）备选分支可回读，data-latex 优先；两类元素分别明细计数，不要求每个公式同时带两者。.katex 数量与原件公式数逐讲一致 | 同上 |
| C3 | 例题编号保留 | 离线复核 | 通过：400 个原编号按文档序保留，原件/重构件/manifest 三方一致 | 同上 |
| C4 | 图引用保留 | 离线复核 | 通过：原图号引用全部保留，占位框存在 | 同上 |
| C5 | 缺图清单完整 | 离线复核 | 通过：22 处缺图逐讲逐图列入清单，含上下文与 blockId，无重复无遗漏 | tmp/final-acceptance/static-report.json、out/data/missing-figures.json（现存） |

## 单文件与性能（S1–S7）

| 编号 | 检查项 | 状态 | 结果 | 证据 |
|---|---|---|---|---|
| S1 | 离线可用 | 离线复核 | 通过：32 个上下文断网冷打开，正文与公式首帧可见，0 外部请求、0 运行期错误；禁用 JavaScript 后 30 个上下文公式仍静态可见 | tmp/final-acceptance/browser-report.json、tmp/final-acceptance/nojs-report.json |
| S2 | 无 CDN 残留 | 离线复核 | 通过：15 讲静态扫描无任何外部脚本、样式、字体引用 | tmp/final-acceptance/static-report.json |
| S3 | 单文件首屏 ≤1s | 离线复核 | 通过：FCP 最大 436ms。计时口径是 headless 新文档冷加载，不含 Windows 双击与浏览器进程启动时间 | tmp/final-acceptance/browser-summary.json |
| S4 | 面板首屏 ≤2s | 真机未复核 | 面板在真机正常打开并渲染 160 块，但没有首屏计时记录 | tmp/final-ui-01-panel-open.png |
| S5 | 搜索响应 ≤300ms | 离线复核 | 通过：真实 Host locate() 全 15 讲定位，28 次计时最大 17.214ms。测的是例题定位查询，跨讲义全文搜索属暂缓的 F19 | tmp/final-acceptance/query-performance.json |
| S6 | 阅读核心独立 | 离线复核 | 通过：主题切换、目录跳转、折叠答案、进度条、回顶按钮在独立文件全部可用 | tmp/final-acceptance/browser-report.json |
| S7 | 增强控件降级 | 离线复核 | 通过：独立打开时错题按钮全部禁用、无增强搜索控件，全部离线操作后无错误 | tmp/final-acceptance/browser-report.json |

## 块级模块化（B1–B4）

| 编号 | 检查项 | 状态 | 结果 | 证据 |
|---|---|---|---|---|
| B1 | 块 id 稳定唯一 | 离线复核 | 通过：1585 个 id 全讲唯一，与显示顺序解耦。错题按钮复用例题 id 属控件挂钩，单独记录 | tmp/final-acceptance/static-report.json |
| B2 | 块清单覆盖全部视觉块 | 离线复核 | 通过：DOM 视觉块与 manifest 双向覆盖，逐讲块数一致 | 同上 |
| B3 | 树形父子关系 | 离线复核 | 通过：manifest 父子与 DOM 实际父子逐块一致，同级 order 连续 | 同上 |
| B4 | 内容哈希 | 离线复核 | 通过：1585 块 contentHash 重算与 manifest 一致 | tmp/final-acceptance/fidelity/report-l*.json |

## 面板功能（F1–F19）

| 编号 | 检查项 | 状态 | 证据与说明 |
|---|---|---|---|
| F1 | 左侧栏入口 | 真机已验 | 侧栏「高数讲义」经 AX invoke 打开面板：tmp/final-ui-01-panel-open.png |
| F2 | 主面板注册 | 真机已验 | 主面板按入口渲染，状态栏「正文就绪 · 160 块 · 已识别 15 讲」：tmp/final-ui-01-panel-open.png |
| F3 | 数据文件夹自动识别 | 真机已验 | 15 讲按章分组列出：tmp/final-ui-01-panel-open.png、tmp/verify-task27-notes.md A5。ignored 清单渲染见 tmp/ui-10-7-ignored.png（task-28 期真机）与离线 harness B6；当前真实目录 15 个文件全是讲义，ignored 为空，离线识别核对见 static-report.json 的 F3-support |
| F4 | 两级目录跳转 | 真机已验 | 讲内目录随阅读滚动并高亮：tmp/final-ui-03-lecture6-e21.png、tmp/final-ui-07-lecture6-reopen.png；跨讲点击落到目标块：tmp/verify-task27-notes.md A6、tmp/ui-9-3-after-replay.png |
| F5 | 定位跳转 | 离线复核，真机未复核 | 带讲次查询「第3讲 例3.5」14 次均返回 20 条，首位均为 l3-e3-5。裸序号查询「例四」14 次均返回全讲次候选 29 条，首位均为第1讲的 l1-ex1-4，候选按讲次升序：tmp/final-acceptance/query-performance.json。最终真机轮未复核此项：tmp/final-ui-report.md 第三节② |
| F6 | 全文搜索（篇内） | 真机已验（task-28 期），离线复核 | 命中列表与上一处/下一处：tmp/ui-10-8-search-hits.png、tmp/ui-10-9-search-next.png；离线 harness B7 7/7：tmp/task28-resume-report.md。最终真机轮未复核 |
| F7 | 例题汇总 | 真机已验（task-23/27/28 期），离线复核 | 400 题全量与较难筛选：tmp/ui-8-digest-1-400-top.png、tmp/ui-8-digest-3-filter-hard.png、tmp/ui-9-6-examples-list.png、tmp/ui-10-10-examples-hard.png；回跳 tmp/ui-8-digest-4-jump-back.png；离线 listExamples=400、harness B8 9/9。最终真机轮未复核 |
| F8 | 错题聚合 | 真机已验，离线复核 | 面板与正文双入口写入 2 条：tmp/verify-task27-notes.md A3；页签计数与筛选：tmp/ui-10-11-wrongbook.png；重做遮罩与判分离线 harness B9 12/12。最终真机轮未复核。知识点维度按需求 §7 本期裁剪：错题条目只记讲次与块 id，不带章与知识点字段 |
| F9 | 间隔重复 | 离线复核，真机未复核 | 排期算法与到期队列逻辑自检 43 项、harness B9 12/12：tmp/task28-resume-report.md。复习队列 UI 是 task-28 收尾增量，没有真机截图 |
| F10 | 书签与标记 | 真机已验 | 书签落在当前块、标记 quote 为原文且高亮重放：tmp/verify-task27-notes.md A1/A2、tmp/ui-9-5-mark-highlight.png；最终轮 sidecar 字段口径复核：tmp/final-ui-report.md 第二节 |
| F11 | 进度记忆 | 真机已验 | 重开自动回到上次位置：tmp/verify-task27-notes.md A4；进度实时回写：tmp/final-ui-report.md 第二节；离线 harness B5 6/6 |
| F12 | 公式复制/放大 | 范围外 | 用户暂缓 |
| F13 | 打印/导出 PDF 按钮 | 范围外 | 用户暂缓。打印等价本身见 TK-11 节 |
| F14 | 快捷键 | 范围外 | 用户暂缓 |
| F15 | 随机自测 | 范围外 | 用户暂缓 |
| F16 | 统计面板 | 范围外 | 用户暂缓 |
| F17 | 主题同步 | 离线复核，真机未复核 | client.js 在 ready 与切换时发 theme-sync/pack-sync（src/plugin/client/client.js:1261、1276），闭环经 tmp/feature-audit.md 确认；汇总视图宿主风暗色真机截图 tmp/ui-8-digest-2-400-host-dark.png。面板明暗按钮的最终真机轮未复核 |
| F18 | 控件宿主风 | 离线复核 | 按包名 require primitives（src/plugin/client/client.js:26），样式全部走 --dsw-alias-* 令牌；真机观感见 tmp/final-ui-01-panel-open.png |
| F19 | 跨讲义全文搜索 | 范围外 | 用户暂缓。host 侧 `searchFulltext` 已实现并登记（src/plugin/host/index.js::searchFulltext），面板没有挂载入口，命中高亮也未接线；面板现有的搜索是篇内查找（F6）与例题定位（F5）。挂载随 H1 全文搜索交付，届时本行按需求 §7 改回交付项 |

## 数据落地与预留（D1–D6）

| 编号 | 检查项 | 状态 | 结果 | 证据 |
|---|---|---|---|---|
| D1 | sidecar 持久化 | 离线复核 | 通过：错题/书签/标记/进度四类 sidecar 信封与载荷合法，讲义 HTML 哈希未变；覆盖层属禁用预留，本期不要求实际数据 | tmp/final-acceptance/static-report.json、data/sidecar/*.json（现存：bookmarks/marks/progress/wrongbook 四份） |
| D2 | AI 占位 | 离线复核 | 通过：禁用态按钮与 ai-data 取数契约 | schema/reserved/ai-data.schema.json |
| D3 | 编辑占位 | 离线复核 | 通过：禁用态与全块 CRUD/类型转换/LaTeX/撤销栈契约 | schema/reserved/edit-ops.schema.json |
| D4 | 拖拽占位 | 离线复核 | 通过：禁用态与多级覆盖层契约，parent 允许 null 支持跨级 | schema/reserved/drag-overlay.schema.json |
| D5 | 导出固化占位 | 离线复核 | 通过：禁用态与覆盖层→HTML 契约，originalUntouched/fidelityAfterExport 均为 true | schema/reserved/export.schema.json |
| D6 | 编号不随拖拽变 | 离线复核 | 通过：idInvariant/labelInvariant 均为 true，moves 仅含 blockId/parent/order | schema/reserved/drag-overlay.schema.json |

> 时点脚注（2026-12-17 补，仅说明不改上表结果）：D1–D6 属 2026-11-30 的验收快照，D3 的“通过：禁用态与全块 CRUD/类型转换/LaTeX/撤销栈契约”是对**当时**预留契约的离线复核，不等于运行期编辑/撤销行为已验证。此后功能已落地；运行期缺陷、复审纠正与修复验收见 2026-12-17 的独立审查/复审/修复记录（如原报告 #2 redo、#4 条件必填、A-N11 写入失败回滚与 W1/W4 修复），本行作为历史证据保留。

## 交付与回滚（R1–R4）

| 编号 | 检查项 | 状态 | 结果 | 证据 |
|---|---|---|---|---|
| R1 | 产物隔离 | 离线复核 | 通过：原目录与 backup 的 15 份原件逐文件哈希一致，out/lectures 恰好 15 份，原目录验收前未动 | tmp/final-acceptance/static-report.json、tmp/final-acceptance/lecture-inventory.json |
| R2 | 一键替换 | 已执行 | 通过：目标目录 15 份讲义，文件名集合与 out/lectures 一致，sha256 全部等于 hashes.json；13 份旧名原件已移出目标目录；备份 15 份原件与 13 份归档副本哈希全对 | tmp/final-acceptance/post-replace-verify.json、backup/pre-replace-20261130-102442-867/replacement-receipt.json（现存） |
| R3 | 回滚可用 | 沙箱还原验证通过 | 通过：用真实备份在 tmp 沙箱演练回滚，15 份旧名原件全部还原且哈希与替换前一致，13 份新名件移入隔离目录，备份原件与归档副本未变 | tmp/final-acceptance/rollback-drill-report.json |
| R4 | 宿主风样张 | 离线复核 | 通过：第3讲讲义风与宿主风样张各一份，九项复检与浏览器断言全过 | tmp/final-acceptance/fidelity/report-l3-sample-paper.json、report-l3-sample-host.json、out/samples/（现存） |

> 时间序说明（2026-12-07 补）：本记录是 2026-11-30 的验收快照——11-30 两树同源；12-02 重建后 `out/` 为 1599 块 / 36 缺图（36 = 缺图条目数；figure-placeholder 块数为 32），`src/content` 停在 1585 / 22；12-07 ST-08 从上游原件重抽 `src/content`，两树对齐为 1599 / 32；R2「一键替换」的结论对应 2026-11-30 18:24 的替换时点，目标目录 15 份是 11-30 旧产物，与 12-02 重建后的 `out/lectures` 不同。

R2 的技术门禁记录在 tmp/final-acceptance/replacement-gate.json：technicalReady=true，冻结清单哈希 sha256:91ee624672f16e1bf762d23c5dc2bae2d1b058d126452103b7a48a5e5e3f1839。硬门禁 C1–C5 与 B1–B4 全过，S/D/R 离线组没有阻断项，所以 2026-11-30 18:24 执行了真实替换。F 项与 S4 的真机未复核项按用户决定不阻断，上表如实标注，没有标为通过。

### R2 执行：真实目录替换

2026-11-30 18:24（Asia/Shanghai）执行 `tmp/final-acceptance-replace.ps1 -ConfirmReplacement`。目标目录 $LECTURE_SOURCE_DIR，备份目录 $REPO_ROOT\backup\pre-replace-20261130-102442-867。

替换前核对：真实目录 15 份文件的路径、字节数、sha256 与冻结清单 tmp/final-acceptance/lecture-inventory.json 逐份一致，快照存 tmp/final-acceptance/real-pre-state.json。替换后另跑一次独立复核，不读脚本回执，直接按 out/lectures 与 tmp/final-acceptance-hashes.json 比对目标目录与备份目录，结果写进 tmp/final-acceptance/post-replace-verify.json。

替换后目标目录清单（15 份，全部 HTML，无子目录）：

| 文件名 | 字节 |
|---|---|
| 第1讲_函数极限与连续.html | 3971587 |
| 第2讲_数列极限.html | 2038098 |
| 第3讲_一元函数微分学的概念.html | 1910482 |
| 第4讲_一元函数微分学的计算.html | 1627048 |
| 第5讲_（一）一元函数微分学的应用——几何应用.html | 1711235 |
| 第6讲_一元函数微分学的应用（二）—— 中值定理、微分等式与微分不等式.html | 2044225 |
| 第7讲_一元函数微分学的应用（三）—— 物理应用与经济应用.html | 705021 |
| 第8讲_一元函数积分学的概念与性质.html | 1755115 |
| 第9讲_一元函数积分学的计算.html | 1858343 |
| 第10讲_一元函数积分学的应用（一）—— 几何应用.html | 1512987 |
| 第11讲_一元函数积分学的应用（二）—— 积分等式与积分不等式.html | 1366851 |
| 第12讲_一元函数积分学的应用（三）—— 物理应用与经济应用.html | 834099 |
| 第13讲_多元函数微分学.html | 2475375 |
| 第14讲_二重积分.html | 2338760 |
| 第15讲_微分方程.html | 2736425 |

复核结论：目标目录 15 项，0 个子目录，0 个非 HTML 文件；文件名集合与 out/lectures 完全相同，Compare-Object 无差异；15 份 sha256 与 hashes.json 的 replacementSha256 逐份相同，字节数也相同（targetHashMismatches=0）；替换前 13 份旧名原件都已不在目标目录（oldNamesStillPresent=0）。

备份内容：original/ 15 份，逐份哈希等于 sourceSha256（originalHashMismatches=0）；archived-originals/ 13 份，逐份哈希等于 sourceSha256（archivedHashMismatches=0）。第8讲、第14讲的输出文件名与原件相同，替换时直接覆盖，所以归档目录里只有 13 份。替换前目录里没有非讲义文件，这一次没有别的文件需要保留，回执的 preservedPaths 为空；替换脚本按清单保留非讲义文件，日后原目录里若有这类文件会原样留着。

替换回执 replacement-receipt.json 记录 replacements 15 条、archivedOriginals 13 条、archivedCount 13、before.files 15 条、after.files 15 条。执行日志 tmp/final-acceptance/replace-run.log。

### R3 演练：用真实备份在 tmp 还原

回滚演练不碰真实目录，也不碰真实备份。演练脚本 tmp/final-acceptance-rollback-drill.ps1 把刚才的备份整份复制到 tmp/final-acceptance/rollback-drill/backup，把替换后的真实目录整份复制到 tmp/final-acceptance/rollback-drill/target，再以 `-SandboxTest -AllowForeignTarget` 对这两份替身运行回滚脚本。

10 项断言全过：替身目标还原成 15 份旧名原件，哈希与替换前快照一致；13 份新名件已移出目标目录并留在 rollback-created-quarantine/；回滚回执记录 2 份覆盖还原与 13 份归档还原；演练备份的 original/ 仍是 15 份、archived-originals/ 仍是 13 份，前后哈希不变；真实目录与真实备份在演练前后逐文件哈希不变。报告 tmp/final-acceptance/rollback-drill-report.json，日志 tmp/final-acceptance/rollback-drill-run.log。

### 本轮未重做的项

本轮只补脚本、执行真实替换、做还原演练与数据清空，没有重跑 15 讲构建，也没有重做真机回归。S4、F5、F9、F17 仍按真机未复核记录；F12–F16 仍是用户暂缓的范围外项。替换后原目录只剩 15 份新文件名，面板的文件识别结果留待真机刷新后确认。

## TK-11 打印等价

既有证据（`print-check.mjs` 展开 @media print 后 2117 个元素计算样式 0 差异、两风格包 PDF 抹元数据后逐字节相同、讲义风 54 页、宿主风 47 页）已随历史审查记录清理。本轮浏览器脚本对第3讲双风格跑了打印断言：beforeprint 展开全部答案、print 媒体下答案正文与公式保留且固定控件隐藏、afterprint 还原初始开合状态，全部通过（tmp/final-acceptance/browser-report.json 的 TK-11 断言）。

## 替换与回滚脚本

> 状态声明：下表 5 份工装均在 `tmp/` 下，已随 `tmp/` 清理、从未入库（`git ls-files tmp` 为 0），表中路径只作历史记录，不可复核。

| 文件 | 用途 |
|---|---|
| tmp/final-acceptance-replace.ps1 | 一键替换：核对冻结清单与门禁 → 完整备份原目录到 backup/pre-replace-<时间戳>/original 并逐文件校验哈希 → 复制 15 份重构件 → 13 份旧名原件复制进 archived-originals/ 校验后从原目录移除 → 全目录哈希复核 → 写回执。任何异常停止，原件留在备份里 |
| tmp/final-acceptance-rollback.ps1 | 回滚：验证备份清单与回执 → 先归档替换后状态 → 覆盖还原 2 份同名件 → 13 份新名件校验后移入隔离目录 → 从 original/ 复制回 13 份旧名原件 → 全目录哈希复核 |
| tmp/final-acceptance-sandbox-test.ps1 | 隔离预演：只在 tmp/final-acceptance/sandbox/ 内用替身文件演练替换与回滚，25 项断言全过 |
| tmp/final-acceptance-rollback-drill.ps1 | 真实备份的隔离还原演练：复制真实备份与替换后目录到 tmp，跑回滚并核对 10 项断言，真实目录与备份只读 |
| tmp/final-acceptance-hashes.json | 15 文件 sha256 清单：原件哈希（回滚判据）与重构件哈希（替换判据） |

执行入口（第一步已于 2026-11-30 18:24 对真实目录执行）：

```powershell
pwsh -NoProfile -File .\tmp\final-acceptance-replace.ps1 -ConfirmReplacement
pwsh -NoProfile -File .\tmp\final-acceptance-rollback.ps1 -BackupPath .\backup\pre-replace-<时间戳> -ConfirmRollback
```

两个脚本都支持 -WhatIf 只读预检，预检通过会输出 whatif-precheck-passed 摘要，不创建备份也不改文件。脚本默认把冻结清单同时当作执行前的当前清单，所以原目录在验收后如果新增或改动任何文件，脚本会拒绝执行，lead 须先只读更新当前清单再确认。

沙箱预演证据：tmp/final-acceptance/sandbox-report.json（25 通过 / 0 失败，realDirectoryTouched=false），运行日志 tmp/final-acceptance/sandbox-run.log。预演覆盖：WhatIf 不落盘、备份 16 文件完整、替换后哈希一致、13 份旧名归档且不在目标目录、非讲义文件保留、回滚全还原、新增文件隔离、归档副本与原件备份不变、非预期文件在备份前拒绝、未确认拒绝执行、真实目录拒绝 SandboxTest 参数、演练开关不得脱离 SandboxTest、真实 backup 与 out 未被改动、冻结清单与门禁未改。

### 文件名映射与归档

15 讲里第8讲、第14讲的输出文件名与原件相同，替换时直接覆盖，原件留在备份 original/。其余 13 讲的输出文件名带新命名，例如原件 第1讲-函数极限与连续-v3.html 对应重构件 第1讲_函数极限与连续.html。替换脚本把这 13 份旧名原件先复制进同一备份的 archived-originals/ 并逐份校验哈希，再从原目录移除，所以替换后的原目录只有 15 份讲义 HTML 与原有非讲义文件，识别功能不会再为同一讲列出两个文件名。

回滚按替换回执与前置清单还原：2 份同名件用 original/ 覆盖回去，13 份新名件复制进 rollback-created-quarantine/ 后从原目录移出，13 份旧名原件从 original/ 复制回原目录。还原后的目录与替换前快照逐文件一致，归档目录与原件目录保持不变。

### 已修复的脚本缺陷

上一轮修好四处：默认 ProjectRoot 多剥一层会指向 $AGENT_DIR；`for` 语句接管道属非法语法；Assert-SameTree 的循环变量 `$actual` 与参数 `$Actual` 是同一个变量（变量名不区分大小写），第一轮比较后快照被覆盖，第二轮起必然报「找不到属性 files」；回滚先把新增文件复制进隔离目录，随后 Move-Item 又移向同一路径，目标已存在必然失败。

本轮按用户的归档决策再改四处：

1. 替换脚本原来只复制不归档，真实替换后目录会同时有 13 份旧名与 15 份新名共 28 份讲义。现在补了归档阶段：先复制进 archived-originals/ 并校验哈希，再移除旧名原件，最后用 Assert-SameTree 核对替换后的文件集合。
2. 替换回执新增 archivedOriginals、archivedCount、preservedPaths，供回滚与事后复核使用。
3. 回滚脚本原来把「替换前清单减去替换目标」当作替换后的目标集合，13 份旧名原件没算进去，预检必然报文件数不符。现在同时减去归档清单，并补上旧名原件还原与归档副本核对两个阶段。
4. 回滚脚本新增 -AllowForeignTarget，只在 -SandboxTest 下可用，让真实备份能在 tmp 里对替身目录演练。

沙箱测试的断言从 16 项扩到 25 项，覆盖归档与还原；新增回滚 -WhatIf 只读检查；回滚状态副本的期望文件数从「16 加新增数」改成替换后的 16 项实际值。

## 测试数据清空

用户已授权清空四类 sidecar 的测试数据。只清数据字段，保留 schemaVersion、kind 与其余占位键，revision 递增，updatedAt 更新。清空脚本 tmp/clear-sidecar.mjs 先按 schema/sidecar.schema.json 校验再落盘，报告 tmp/sidecar-clear-report.json。

| 文件 | 清空字段 | 清空前 | 清空后 | revision | 清空后 updatedAt |
|---|---|---|---|---|---|
| data/sidecar/bookmarks.json | entries | 10 条 | 0 条 | 14 → 15 | 2026-11-30T10:26:08.925Z |
| data/sidecar/marks.json | entries | 13 条 | 0 条 | 14 → 15 | 2026-11-30T10:26:08.925Z |
| data/sidecar/wrongbook.json | entries | 2 条 | 0 条 | 2 → 3 | 2026-11-30T10:26:08.925Z |
| data/sidecar/progress.json | lectures | 10 讲 | 0 讲 | 139 → 163（清空两次） | 2026-11-30T10:29:04.393Z |

校验结论：四份文件重新读取后 JSON 合法，根字段 schemaVersion、kind、revision、updatedAt 齐全，kind 与文件名一致，updatedAt 是 RFC3339 时间，oneOf 恰好命中一个分支。wrongbook.json 原来未跟踪，清空后保留在目录里，并随第二次提交纳入版本管理。

打开中的阅读界面会在滚动或就绪时回写 progress。第一次清空在 18:26:08 把 progress 写成 revision 140、lectures 为空，之后约两分钟里界面持续回写，revision 涨到 162 并写回两条讲次记录。提交前对 progress 再清空一次，最终 revision 163、lectures 为空，updatedAt 2026-11-30T10:29:04.393Z，记录见 tmp/sidecar-progress-reclear.json。bookmarks、marks、wrongbook 三份从第一次清空起一直是空状态。

## 产物清单

> 状态声明：下表引用 `tmp/final-acceptance` 的 13 行（目录内 12 行 + `tmp/final-acceptance-hashes.json` 1 行）已随 `tmp/` 清理、从未入库，不可复核；表内另两行（`tmp/sidecar-clear-report.json` 与 `backup/pre-replace-20261130-102442-867/`）不受影响，末行备份现存（original/ 15 份、archived-originals/ 13 份、replacement-receipt.json），可继续复核。

| 路径 | 内容 |
|---|---|
| tmp/final-acceptance/static-report.json | 静态验收总报告（C/B/S2/D/R1/R4/F3-support） |
| tmp/final-acceptance/lecture-inventory.json | 替换前冻结清单（原件/重构件哈希、sidecar 快照） |
| tmp/final-acceptance/browser-report.json、browser-summary.json | 32 上下文 416 断言浏览器验收 |
| tmp/final-acceptance/nojs-report.json | 30 上下文禁脚本探针 |
| tmp/final-acceptance/query-performance.json | S5 定位查询计时 |
| tmp/final-acceptance/sandbox-report.json、sandbox-run.log | 替换/回滚沙箱预演（25 项） |
| tmp/final-acceptance/real-pre-state.json | 替换前真实目录 15 份文件的路径、字节、时间与哈希 |
| tmp/final-acceptance/post-replace-verify.json | 替换后独立复核：目标 15 份、备份原件 15 份、归档 13 份逐文件哈希 |
| tmp/final-acceptance/replace-run.log | 真实替换执行日志 |
| tmp/final-acceptance/rollback-drill-report.json、rollback-drill-run.log | 用真实备份做的还原演练（10 项） |
| tmp/final-acceptance/replacement-gate.json | R2 技术门禁记录 |
| tmp/final-acceptance-hashes.json | 15 文件 sha256 清单 |
| tmp/sidecar-clear-report.json | 四份 sidecar 清空前后的条数、revision 与 schema 校验结果 |
| tmp/final-acceptance/fidelity/ | 15 讲 + 2 样张逐讲核验报告 |
| backup/pre-replace-20261130-102442-867/ | 替换前完整备份：original/ 15 份原件、archived-originals/ 13 份旧名原件、前置清单与替换回执（现存：original/ 15 份、archived-originals/ 13 份、replacement-receipt.json） |
