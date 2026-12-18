# 第3讲深度审计

## 审计对象与方法

审计对象为 `$LECTURE_SOURCE_DIR\第3讲_一元函数微分学的概念_v3.html`（2471 行，132270 字节），并对全部 15 个讲义文件做了脚本统计。方法为逐行阅读原件加脚本计数（统计脚本存于项目 `tmp/audit-stats.mjs`）。问题编号 A1–A8 沿用任务文档，A9–A11 为本次复核新增。每条给出行号定位、影响与重构对策。

## 结构统计

| 项 | 数量 | 说明 |
|---|---|---|
| 卡片 section.card | 23 | 考情、知识导图、引入、精讲总起、4 节正文、例题总起、11 个例题卡、习题、解答、公式速查 |
| 例题 div.example | 11 | id 为 e3-1 … e3-11 |
| 习题 div.example | 9 | id 为 h1 … h9 |
| 折叠答案 details.answer | 11 | 每个例题一个 |
| 注释框 div.note | 26 | tip / warn / meth / note-blue 四子型 |
| 重点框 div.fbox | 16 | 其中 2 个标题以「总结」开头（line 1108、1140） |
| 知识地图 div.map-box | 1 | line 915 |
| 表格 table | 1 | 考情表，line 900 |
| 图号引用 | 15 | 图3-1 … 图3-15，另有 8 处子图标记 |
| 行内 style 属性 | 21 | 分布见 A5 |
| 空 h2 | 11 | 全部在例题卡 |
| sec-label | 23 | 其中 11 个重复「例题」 |
| 内联样式 / 脚本 | 765 行 / 440 行 | 15 个文件逐文件相同 |

## A1 CDN 依赖与离线公式失效

定位：外部引用在 line 80–83（两个 preconnect、Google Fonts 样式表、KaTeX CSS）与 line 2041–2042（katex.min.js、auto-render.min.js），15 个文件每个都含这 6 处。

影响：KaTeX CSS 是渲染阻塞样式表，两个 KaTeX 脚本是同步脚本，首帧须等这些请求完成或失败，网络慢时等待被拉长。断网时脚本加载失败，math 模块在 line 2066 调用未定义的 `renderMathInElement` 抛 ReferenceError，公式以 `$...$` 原文留在页面上。Google Fonts 失败时回退系统字体，首帧同样被拖延。

对策：构建期用 katex@0.16.9 把全部公式预渲染为静态 HTML，内联所需 KaTeX CSS 子集，保留 `data-latex`；字体改系统字体栈；删除全部外部引用。因为公式在构建期已渲染，所以运行时不再加载 KaTeX 脚本，首帧没有网络等待。

## A2 契约 C2 与实现的不一致

定位：头部注释契约 C2（line 19–20）写例题 id 为 `exN`、收录按钮 `data-target` 与之一致；实际例题 id 为 `e3-1` … `e3-11`（line 1213 起），习题 id 为 `h1` … `h9`（line 1715 起）。

影响：按注释契约接手的人会写出找不到元素的挂钩代码，新块清单若沿用 `exN` 命名会与现状脱节。

对策：以实测结构为准冻结新契约（`schema/block-manifest.schema.json`）。例题内部 id 用 `l3-e3-5` 式稳定键，显示标签「例3.5」存 `label` 字段，两者解耦。头部注释整体移除，契约外置到 `schema/`。

## A3 十五份内联 CSS/JS 的重复

定位：实测每个文件含 765 行内联样式（第3讲为 line 88–823）与 440 行内联脚本（6 个 script 块），合计 1205 行，15 个文件逐文件相同（任务文档的估计值为约 1300 行样式加 400 行脚本）。

影响：同一份模板代码存 15 份，修一处 bug 要改 15 个文件；第3讲 132270 字节中约一半是模板代码。

对策：维护端采用单一共享模板（`src/template/`），构建期把模板与每讲内容源展开为单文件。输出端的重复保留，因为单文件约束要求每个文件自包含。

## A4 空 h2 与重复 sec-label

定位：空 `<h2></h2>` 共 11 个（line 1212、1270、1305、1353、1405、1443、1522、1554、1588、1629、1662），全部在例题卡片；23 个 sec-label 中 11 个重复「例题」。

影响：`.card h2` 带下边框与 `::after` 装饰（line 373–385），空 h2 在例题卡顶部留下一条无文字的空标题栏；重复的「例题」sec-label 没有语义增量。

对策：构建期删除空 h2；sec-label 归入组件 chrome，由模板按块类型生成，不计入教学内容序列。

## A5 散落的行内样式

定位：`style` 属性共 21 处，分六类。图注 7 处（`text-align:center;color:var(--text-dim);font-size:.8rem`，line 942、1053、1070、1088、1102、1161、1199）；靛蓝注题 7 处（`color:var(--indigo);font-weight:700`，line 1249、1258、1376、1495、1501、1505、1693）；分析行 2 处（`color:var(--text-dim);font-size:13px`，line 1260、1573）；强调 2 处（`color:var(--accent);font-weight:700`，line 1016、1900）；`margin-top:8px` 2 处（line 923、940）；签名 1 处（line 2000）。

影响：换肤要逐处改行内样式；图注没有组件类，生成占位框时无法按类定位。

对策：归并为组件类（图注 `.fig-caption`、靛蓝注题 `.note-head`、分析行 `.analysis-line`、强调 `.em-accent`、签名 `.signature`），行内样式清零。签名从行内样式 p 改为 `div.signature` 组件，头部注释 line 49 本就声明了这个组件。

## A6 插图缺失

定位：正文引用图3-1 … 图3-15 共 15 个主图号（任务文档 A6 条记为图3-5~3-9，本次实测补全到全部 15 个），含子图标记 8 处（图3-5(a)、图3-6(a)、图3-7(a)(b)、图3-8(a)(b)、图3-9(a)(b)，line 1502–1509）；图注行 7 处（line 942、1053、1070、1088、1102、1161、1199）。全目录 15 个文件均无 `<img>`（逐文件脚本统计为 0）。

影响：读者读到「如图3-5所示」时找不到图，理解链条断在引用处。

对策：每个图号生成 figure-placeholder 块，保留原图注文本，登记 `out/data/missing-figures.json`（讲次、图号、上下文、引用次数）；子图归并到主图号，`variants` 记录子图标记。使用者补图后按图号嵌入。

## A7 wrongbook 的 innerHTML 拼接与直接 DOM 操作

定位：`window.LT` 已暴露 `renderMath`（line 2080）与 `scrollToId`（line 2159），但 wrongbook 自拼 innerHTML（line 2363–2389），把 example-body 的 innerHTML 快照存进 localStorage（line 2309–2310、2414–2421），跳转后直接写 `el.style.boxShadow`（line 2443–2444）。

影响：题目内容存了两份（讲义 HTML 与 localStorage 快照），原件更新后快照过期；`item.title`、`item.content` 未经转义插入 DOM；快照里已是渲染后的 KaTeX HTML，面板渲染时又按文本重新扫描一遍。

对策：错题本整体移交面板插件，单文件只留 data 钩子与禁用态占位。面板按 blockId 从内容源取题面，渲染走统一组件，存储走 sidecar（`schema/sidecar.schema.json`）。

## A8 预渲染后 settle 轮询冗余

定位：settle 循环在 nav 模块 `scrollToId` 内（line 2136–2157），16ms 轮询、6s 超时、2000 次上限，对准后继续以 120ms 间隔守望。注释自述其存在理由是 Web 字体换字与公式渲染可能迟到（line 2095–2096、2154–2155）。

影响：每次跳转后定时器最长跑 6s，持续读取滚动位置并补对齐。

对策：预渲染加系统字体后，布局在首帧即稳定，settle 守望的两个迟到源都消失，整个循环删除。跳转保留一次平滑滚动与 offsetTop 定位（line 2112–2116 的布局位置算法保留）。

## A9 跨讲习题 id 冲突（新增）

定位：11 个讲次的习题都用 `id="h1"` 起的同一组 id（第2、3、4、6、7、8、10、11、12、13、15 讲实测）；wrongbook 以 `data-target`（即 `h1`）作条目 id（line 2415），localStorage 键 `wrong-book` 在 file:// 同源下全目录共享。

影响：不同讲次的「习题3.1」在错题本里共用一个条目 id，`DB.add` 按 id 去重（line 2283），收录第4讲的 h1 后，第3讲的 h1 按钮也显示「已收录」。

对策：sidecar 条目 id 用 `wb-{lecture}-{blockId}`（契约已定），块 id 带讲次前缀 `l{N}-`，跨讲冲突消除。

## A10 头部注释的过时契约（新增）

定位：过时契约集中在 line 3–62 的 AI 适配指南。C2 的 `exN` 与实现不符（见 A2）；组件清单声明 `div.signature`（line 49），实际签名是行内样式 p（line 2000）；C5 列出的 wb-* id 组将随错题本移交而移除。

影响：注释是接手者的第一手文档，过时契约直接误导后续修改。

对策：注释整体删除，契约外置到 `schema/` 与 `docs/`；模板 chrome 的挂钩 id 在模板内集中声明。

## A11 习题与解答的分离及解答锚点缺失（新增）

定位：习题解答集中在 sol 卡，按无 id 的 h3「3.1 … 3.9」分组（line 1858–1944），与 hw 卡里的习题（h1 … h9）没有锚点关联，侧栏只链到 `#sol`。

影响：面板的「跳转到本题解答」按题号定位不到目标，只能整卡跳转。

对策：构建期为每个解答 h3 分配锚点（如 `sol-3-1`），manifest 在习题块的 `data.solutionAnchor` 记录关联，内容文字不动。

## 对构建管线的输入

上述问题决定构建管线（P2）的固定动作：删除头部注释与空 h2；sec-label、ex-star、ans-badge、n-icon 归入 chrome；行内样式归并组件类；图号生成占位框并登记缺图清单；公式预渲染并保留 `data-latex`；错题本移交面板；settle 循环删除。块类型映射按 `schema/block-types.json` 执行，其中标题以「总结」开头的 2 个 fbox 归入 summary 类型。
