# 正文风格包 · 接口与实现说明

本目录（`src/template/styles/`）存放第 3 讲双样张用的两套正文风格包。两套包都是离线自包含文件，零 CDN、零外部字体、零图片，构建脚本选一套即可拼出单文件讲义。

## 1. 目录与文件

| 路径 | 内容 |
|---|---|
| `base.css` | 两套包**完全共有**的结构层：排版重置、居中布局、页头与目录骨架、块组件几何、公式、语义排版、固定控件、响应式、打印、动效降级 |
| `lecture-paper/pack.css` | 讲义纸风的**包层**：令牌（字体、配色、字号、圆角、几何）与 base 覆盖不到的形态 |
| `generated/lecture-paper/style.css` | 生成物：`base.css` + `pack.css`，构建脚本与 `preview.html` 读的就是它 |
| `chrome.template.html` | chrome 骨架单模板：含注入槽位与主题引导脚本，`{{PACK}}`/`{{PACK_LABEL}}` 两个组装期槽位由 compose 按包注入 |
| `lecture-paper/chrome.html` | 生成物：`chrome.template.html` 按讲义纸风渲染的页面骨架 |
| `host/pack.css` | 宿主风的包层，与讲义纸风同一套令牌名，取值不同 |
| `generated/host/style.css` | 生成物，同讲义纸风 |
| `host/chrome.html` | 生成物：`chrome.template.html` 按宿主风渲染，骨架与讲义纸风同模板 |
| `compose-css.mjs` | 组装与校验：`node compose-css.mjs` 生成两个 `style.css`、`dual.css` 与两份 `chrome.html`，`--check` 校验产物与源一致、chrome 等于单模板渲染、分节序与分节落位、两包属性集无基线外不对齐 |
| `block-map.json` | 机器可读的块类名映射、槽位清单、状态钩子 |
| `../runtime/reading-core.js` | 可选的阅读核心脚本（进度、主题切换、目录高亮、回顶） |
| `preview.html` | 自检页：一套占位内容，可切换两套包与明暗，用来肉眼比版式 |

### 1.1 结构层 + 包层，只改一处

两套包的**结构**（选择器、属性、层叠顺序）只有一份：`base.css`。字体、配色、字号、间距、圆角这些“两包不一样”的值放在各自的 `pack.css` 里，`base.css` 只引用令牌。

- 改结构、加块、调层叠：改 `base.css`。
- 改某一套的观感：只改那套的 `pack.css`（令牌或形态）。
- 改完运行 `node compose-css.mjs`，再用 `node compose-css.mjs --check` 确认 `style.css` 没忘记重新生成。

组装顺序固定为：**base 的非媒体规则 → pack 全部规则 → base 的媒体规则**。最后一段必须是媒体查询，否则包层的 `margin`/`padding` 简写会盖掉窄屏与打印的覆盖。

## 2. 两套包的差别

| 维度 | 讲义纸风 `lecture-paper` | 宿主风 `host` |
|---|---|---|
| 字体 | `Georgia, "Songti SC", "Noto Serif CJK SC", … , serif` | 宿主系统栈 `--dsw-font-family`（无衬线） |
| 颜色来源 | 自带暖纸色板：纸 `#f8f6f1`、墨 `#232019`、赭石主色 `#9f5a42` | 宿主令牌 `--dsw-alias-*`，缺失时回落到本机令牌真实字面值 |
| 正文尺度 | 18px / 1.85，阅读列 48rem | 16px / 1.72，阅读列 48rem |
| 卡片 | 白纸卡、1px 暖灰描边、8px 圆角、编号水印、标题下赭石短划 | 面板卡、0.5px 描边、12px 圆角、右上角小号装饰编号 |
| 注释框 | 只留底色、不描边（内缩 1.25rem）+ SVG 线图标 | 只留底色、不描边（内缩 1rem）+ SVG 线图标 |
| 页头 | 居中，水印编号，衬线大字，斜体副题 | 左对齐，无衬线标题，眉题与 meta 行贴左 |
| 目录 | 左侧细线高亮 | 圆角矩形底填充高亮 |
| 折叠按钮 | 描边胶囊，悬停反色 | 幽灵按钮，悬停加深底 |

## 2.1 精修要点

版面把「目录 + 正文」作为一个整体在视口中居中，外层容器宽度等于目录列、列间距、正文列三项之和，内部两列网格。正文列因此略偏右，整组关于屏幕中心对称。侧栏宽度 17rem、间距 2.5rem、正文列 48rem。

图标改为内联 SVG 线图标，24 视框、1.7 描边、圆端点，用 CSS 的 mask 承载，颜色取语义令牌。注释四型、重点框、图占位、主题切换、回到顶部共八枚，形状与配色对应见 block-map.json 的 `icons` 字段；总结块的层叠图标只在 `.mlp-summary-title` 结构上渲染，构建产物把总结标题写成 `.ftitle`，这条后缀规则会把字形压掉，观感上是纯文字标题。注释框、重点框、答案盒、分析条不再使用左侧色块长条，语义色只保留在图标与极淡底色上；答案徽标改为带细下划线的小号字标。

嵌套在卡片内部的小卡片（注释四型、分析条、答案盒、总结、重点框）改为只保留底色填充，不描边，并在父级内水平内缩：讲义风 1.25rem、宿主风 1rem、窄屏 0.5rem。这样小卡片的边缘与大卡片边框之间留出明显间隙，顶层卡片仍保留发丝描边。知识地图同样内缩，保留虚线框。

排版规格见 `docs/typography.md`，布局与动效规格见 `docs/motion.md`。两套包的字体体系、字号、字重、强调与降级规则都写在规格里，类名与后端标注方式见 block-map.json 的 `typographyRoles` 字段。

## 3. 注入接口

构建脚本读 `chrome.html`（由 `chrome.template.html` 按包渲染），把十四处槽位替换成实际内容后得到单文件。两套包的槽位名相同，所以换风格只换 `css` 与 `chrome` 两个路径，拼装逻辑不动。改骨架只改 `chrome.template.html` 一处，跑 `node compose-css.mjs` 重新渲染两份 `chrome.html`。

| 槽位 | 替换内容 |
|---|---|
| `{{THEME_ATTR}}` | `html` 上追加的主题属性，默认留空；骨架已写 `data-mlp-theme="light"` |
| `{{TITLE}}` | 页面标题 |
| `{{DESCRIPTION}}` | meta description |
| `{{STYLE_CSS}}` | 所选包的 CSS 全文 |
| `{{HEAD_EXTRA}}` | KaTeX 子集样式、预建索引等 head 附加内容 |
| `{{LECTURE_NO}}` | 页头水印编号，如 `03` |
| `{{EYEBROW}}` | 眉题 |
| `{{LECTURE_LABEL}}` | 主标题前半，如 `第3讲` |
| `{{LECTURE_TITLE}}` | 主标题后半，样式上作强调 |
| `{{SUBTITLE}}` | 副标题 |
| `{{HERO_META}}` | 页头 meta 行，多个 `<span>` 拼接 |
| `{{TOC}}` | 侧栏目录项 |
| `{{CONTENT}}` | 正文全部块 |
| `{{FOOT_EXTRA}}` | 阅读核心脚本、桥接脚本等 body 末尾内容 |

只取样式、沿用既有模板时，把 `style.css` 内联进 `<style>` 即可，槽位与骨架可以整体忽略。

## 4. 主题属性与状态钩子

两套包都认三个暗色属性：`data-mlp-theme="dark"`、`data-theme="dark"`、`data-ds-dark-theme`。属性写在 `html` 上时对整页生效；宿主在自己的 `body` 上写 `data-ds-dark-theme` 时同样命中，因为选择器覆盖了 `html` 与 `body` 两个位置。

面板经 postMessage 接到 `theme-sync` 后，往 `html` 上写 `data-mlp-theme` 与 `data-ds-dark-theme` 就完成同步。单文件独立打开时，`chrome.html` 里的引导脚本按 `localStorage` 的 `mlp-theme` 值写同一组属性，首帧即定，不闪白。

其余状态钩子：

| 行为 | 钩子 |
|---|---|
| 阅读进度 | `#mlp-progress` 的 `style.transform = scaleX(0..1)` |
| 目录当前项 | `.mlp-toc-item` 加 `.is-active`（`.active` 也认） |
| 回到顶部显隐 | `#mlp-back-to-top` 加 `.is-shown`（`.show` 也认） |
| 解析展开 | `details.mlp-answer` 的 `open` 属性；按钮文案取 `data-open-label` / `data-close-label` |
| 难度星级 | `.mlp-ex-star` 的 `data-diff`，取 `easy`、`medium`、`hard` |

## 5. 块类名映射

`block-map.json` 逐块给出标准类名、旧类名、可复制的最小 HTML 与注意事项。两套包同时支持 `mlp-*` 标准类名与原讲义的 `.card`、`.example`、`.note.tip`、`.fbox`、`.map-box`、`.answer-box`、`.analysis`、`.goals`、`.signature`，因此构建脚本沿用任何一套 DOM 都能完整渲染，不必先做类名迁移。

块类型与选择器对照：

| 块类型 | 标准选择器 | 旧类名 |
|---|---|---|
| card | `.mlp-card` | `.card` |
| example | `.mlp-example` | `.example` |
| answer | `details.mlp-answer` | `details.answer` |
| answer-box | `.mlp-answer-box` | `.answer-box` |
| analysis | `.mlp-analysis` | `.analysis` |
| note | `.mlp-note--tip` / `--warn` / `--meth` / `--info` | `.note.tip` / `.warn` / `.meth` / `.note-blue` |
| fbox | `.mlp-fbox` + `.mlp-ftitle` | `.fbox` + `.ftitle` |
| map-box | `.mlp-map` | `.map-box` |
| summary | `.mlp-summary` + `.mlp-summary-title` | 无 |
| table | `.mlp-table` / `.mlp-goals` | `.card table` / `.goals` |
| figure-placeholder | `.mlp-figure` + `.mlp-fig-frame` | 无 |
| signature | `.mlp-signature` | `.signature` |
| separator | `.mlp-sep` | `hr.sep` |
| math-display | `.katex-display` | `.katex-display` |

表里 `answer-box` / `analysis` / `separator` / `math-display` 四项不是块类型：`answer-box` 并入父 `answer` 块，`analysis` 随所在块保留，`separator`（`hr.sep`）删除，行间公式 `.katex-display` 不单独成块，公式随所在块计入内容序列。

注释框的图标由 CSS 用 `mask-image` 画在 `.mlp-n-icon` 上，元素本身留空即可，四种变体只换 `--mlp-icon-*` 与颜色令牌。字形与图标占据同一格，脚本往里写文字会与图标叠在一起，所以这一格保持空，标签文字写在 `.mlp-note-body` 里。

上表的三类选择器在样式里是同一条规则。`schema/block-types.json` 把块语义固定在 `data-block-type`，所以构建脚本只写属性也能拿到完整样式：

| 语义属性 | 命中的组件 |
|---|---|
| `data-block-type="card"` | 卡片 |
| `data-block-type="example"` | 例题 |
| `data-block-type="answer"` | 折叠答案（`details`，展开靠 `open`） |
| `data-block-type="answer" data-subtype="box"` | 答案盒 |
| `data-block-type="note" data-subtype="tip"` | 技巧注释 |
| `data-block-type="note" data-subtype="warn"` | 易错注释 |
| `data-block-type="note" data-subtype="meth"` | 方法注释 |
| `data-block-type="note" data-subtype="note-blue"` | 注释（信息型） |
| `data-block-type="fbox"` | 重点框 |
| `data-block-type="map-box"` | 知识地图 |
| `data-block-type="summary"` | 总结 |
| `data-block-type="table"` | 表格 |
| `data-block-type="figure-placeholder"` | 插图占位框 |
| `data-block-type="signature"` | 签名 |

块类型注册表把 `ftitle` 以「总结」开头的重点框归入 `summary`。这类块的 DOM 仍是 `.fbox` 加 `.ftitle`，样式里 summary 段写在 fbox 段之后，底色、圆角与内边距由 summary 段覆盖，标题文字走 `[data-block-type="summary"] .mlp-ftitle`，所以两种元素结构都能得到总结块的观感。

## 6. 组装约定

- 样式分两层：`base.css`（结构）+ `<pack>/pack.css`（令牌与形态），`generated/<pack>/style.css` 是拼好的产物。构建脚本与自检页都读这个生成目录，包层目录只保留源文件与 chrome 骨架。
- 改完样式跑 `node compose-css.mjs` 重新拼；`node compose-css.mjs --check` 校验 `style.css`/`dual.css` 是否与源文件一致、两份 `chrome.html` 是否等于 `chrome.template.html` 的按包渲染结果、产物里没有外部 `url()` 与 `@import`、暗色令牌块是否早于 `@media print`、编号分节标记是否落在顶层、两包同名选择器属性集有无基线外新增不对齐。
- 输出单文件须零外链。样式全部内联，字体只用系统栈，图一律走 `.mlp-figure` 占位框。
- 公式由构建期预渲染为 KaTeX 静态 HTML，每个公式块保留 `data-latex`。行间公式外包 `.mlp-math` 时，样式负责横向滚动，超长公式不会撑破纸面。
- KaTeX 子集样式放进 `{{HEAD_EXTRA}}`。骨架已把它排在风格包之前，因为 KaTeX 自带 `.katex-display` 的 `margin: 1em 0` 与子元素的 `display: block` 会把行间公式撑高、并把超宽公式裁掉，风格包排在后面才盖得住这两条。
- 行间多行公式（`array`、`aligned`）依赖 `.katex-display > .katex > .katex-html { display: block }`。构建期若按选择器裁剪 KaTeX 样式，这条很容易被裁掉，裁掉后风格包里的 `.katex-display > .katex { display: inline-block }`（用于让超宽公式横向滚动）会让多行公式塌成一行、分数线互相穿字。风格包已经把这条补回，上游样式表留不留都不影响排版。
- CSS 文件是 UTF-8，内联后页面须保留 `<meta charset="UTF-8">`，否则中文注释与 `content: "✓"` 一类字形会乱码。
- `reading-core.js` 与构建管线自带的阅读脚本取其一。两者都绑 `#mlp-theme-toggle` 时，主题会被切换两次而看不出变化，所以接线前先确认只装了一份。
- 打印样式已经把侧栏、进度条、主题切换按钮、风格切换按钮、回到顶部与收录按钮隐藏，并把折叠区强制展开。生成 PDF 前把 `details` 全部置 `open`，页面上看到的与导出的一致。

## 7. 自检

浏览器直接打开 `preview.html`。页面顶部有两个切换器：左侧切风格包，右侧切明暗。占位内容覆盖全部块类型，切换后逐项核对卡片、例题、答案、四种注释、重点框、知识地图、总结、表格、图占位与签名。

版面核对分两层。`preview.html` 是风格包自检页，公式以原始 LaTeX 文本占位，用来看块结构与间距。真实样张截图按需生成，不入库：按 `block-map.json` 的 `renderer` 段（Edge headless、1500×5600）本地重拍核对，公式为构建期预渲染结果，供风格确认使用。

旧类名兼容另做了一次干跑：把第 3 讲原件 `<body>` 的真实内容（去掉错题本面板与全部脚本）直接套两套包渲染，卡片、例题、折叠答案、四种注释、知识地图、考情表格、目录层级与页头都正常，空 `<h2></h2>` 被隐藏。这次干跑用的是临时文件，产物没有留在项目里。

自检项：

1. 断网状态下打开，样式与字形全部到位，控制台没有外部请求。
2. 切到暗色，底色、描边、注释底色、公式颜色都跟着变，没有残留亮色块。
3. 宽度拉到 640px 以下，目录折到顶部，卡片内边距收窄，长公式横向滚动，讲义纸风的页头水印缩小以免压住衬线标题。
4. 打印预览里侧栏与固定控件消失，解析全文可见。

### 7.1 改样式时怎么证明版式没变

`base.css` / `pack.css` 的每次重组都要做一次等价对照，做法是拿 `out/samples/` 的两份样张当基准：把样张里的内联样式块换成新 CSS，两版并排用 Edge headless 打开。

- **计算样式对照**：对每个元素连同 `::before` / `::after` 逐条比较 `getComputedStyle` 的全部分量，同时给两侧加同一组状态（目录 `.is-active`、回顶 `.is-shown`、答案 `open`）以覆盖状态规则；窗口宽度取 1440、1000、640 三档，覆盖 1080 与 640 两个断点。
- **像素对照**：同一文档按相同滚动位置截图，逐像素求差。

本轮重组的结果：2 套 × 明暗 × 3 档宽度，计算样式零差异；2 套 × 明暗 × 4 个滚动位置，20 736 000 个像素零差异。唯一的计算样式差异是删掉 `.note.tip` / `.note.warn` / `.note.meth` / `.note.note-blue` 那几条 `border-color`：它们被更早的 `border: 0` 压住、边框宽度恒为 0，不产生任何像素。

对照工装原包含 `run.mjs`（计算样式对照）、`shots.mjs` + `pixdiff.py`（像素对照）与 `baseline/`（重组前的两套原始 CSS）；这套工装已随历史记录一并清理，不在本仓库中；重组结构层或包层后要重新搭建再复跑。

## 8. 双风格构建

两套风格包可以并进同一份单文件，读者在页内切换。产物仍是自包含文件，零外链。

组装脚本 `compose-css.mjs` 除了两个 `style.css`，还生成 `dual.css`：每套规则先按逗号拆成单条选择器，再逐条前缀 `html[data-mlp-pack="<包名>"]`；令牌块（`:root`）前缀成同一根属性；`@keyframes` 名字加包名后缀，`animation` 取值同步改写。切换根属性即整套切换，包内相对优先级不变。唯一的例外是 `@media print` 里的 `:root` 令牌覆盖：暗色令牌块在 dual 里会展开成 `html[P]:is(主题属性)` 与 `html[P] > body:is(主题属性)`（特异性 (0,2,1)），打印覆盖若只有包前缀 (0,1,1) 会被压住、暗色打印成深底浅字；compose 给打印 `:root` 追加 `[data-mlp-theme="dark"]` / `[data-theme="dark"]` / `[data-ds-dark-theme]` 三个主题属性的 html 与 body 分支，让打印覆盖与暗色块同特异性、靠文档序（打印块在后）胜出，暗色下打印仍是白底深字（W16 ST-31 / W14-AUD-#1）。

构建命令：`node src/template/build/build.mjs --dual --content src/content/l3 --out out/samples --name 第3讲_一元函数微分学的概念.html`。`--dual` 走 `dual.css`，同时在 `body` 上加 `mlp-dual`，并在 `html` 上写 `data-mlp-packs="lecture-paper host"`。单风格构建不受影响。

打印块除取色令牌外还须覆盖**不透明 surface 族令牌**：`--mlp-bg` / `--mlp-surface` / `--mlp-surface-raise` / `--mlp-surface-dim`。例卡等块用 `var(--mlp-surface-raise)` 作背景，暗色下该令牌是 `#242118`，打印块漏覆盖就会把整张例卡印成深棕底（D-80 真实 Ctrl+P 返工根因）；base.css 的打印 `:root` 回落 bg/surface/raise 并把 `color-scheme` 归 light，两包各自回落 surface-dim 与 ink。断言在 `tests/styles/st31-st32-print-dual-dark.test.mjs` 里按「不透明 surface 背景令牌必须被打印块回落」锁住，新增此类背景令牌时先补打印回落。

风格切换按钮是 `#mlp-pack-toggle`，只在 `body.mlp-dual` 下显示；单风格文件里阅读脚本把它移除，打印时由 base.css 的 `@media print` 隐藏清单与其他固定控件一起隐藏。选择存 `localStorage` 的 `mlp-pack`，与明暗的 `mlp-theme` 正交，互不覆盖。`chrome.html` 的引导脚本在首帧前按 `mlp-pack` 设好属性，避免先闪一套再跳另一套。

桥新增 `pack-sync`（面板下发）与 `pack-changed`（页内切换回报），`ready` 里带当前 `pack`。

同步门禁：`checkAll()` 由 `build.mjs` 入口直接调用，`node build.mjs` 裸调也会先校验三份 CSS 产物与源一致、chrome 等于单模板按包渲染、零外链、分节序（暗色令牌块早于 `@media print`）、编号分节标记落在顶层声明位置、两包同名选择器属性集无基线外新增不对齐，不一致退出码 2。分节序与分节落位断言把「源与生成物一起错」的循环论证挡在门禁外（D12-#2）；属性集断言是棘轮，存量差异冻结成基线（E17 子集，D2-#7），全量对齐留批次4 TK-169，基线扩容须先报 lead。

等价性自检的做法：同一讲分别用单风格包与双风格文件构建，双风格文件按包预设根属性，两两逐像素比对。第 3 讲的实测差异只落在风格切换按钮那一小块（讲义风 1526 像素、宿主风 342 像素，其余区域 0 差异），说明作用域没有改变包内渲染。
