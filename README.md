# math-lecture-panel

面向 DeepSeek Harness（DSH）的高数讲义面板：把 15 讲自包含数学讲义组织成可检索、可阅读、可复习的书式面板，并附带生成和校验这些讲义的构建管线与内容源。

仓库包含三个部分：

- `src/content/`：15 讲结构化讲义内容源，含正文块、例题、答案、解析与 LaTeX 公式；
- `src/template/`：讲义抽取、构建、样式合成与保真校验管线；
- `src/plugin/math-lecture/`：DSH 单包双半插件 `@aixineiar/math-lecture`（Host 供数半与 Client UI 半同包；npm 包内自带 15 讲内容与预构建产物）。

## 界面预览

### 阅读页

![高数讲义阅读页](assets/screenshots/reader.png)

*阅读页（截图已脱敏）：左侧为章 / 讲两级目录与学习记录视图，右侧为带公式排版的讲义正文与阅读工具栏。*

### 题目汇总页

![题目汇总页](assets/screenshots/problem-summary.png)

*题目汇总页（截图已脱敏）：按讲次、难度与范围汇总例题和错题，并可返回对应讲义。*

## 功能亮点

- **书式目录与多标签阅读**：侧栏「高数讲义」入口打开主面板；按章、讲两级目录浏览 15 讲，可同时打开多讲与题目汇总页，切换时保留阅读位置。
- **多工作区**：同一插件可承载多个互相隔离的讲义工作区（如默认高数讲义与另一个自建讲义）；主面板顶部的「工作区」下拉框切换活动工作区，索引、正文、汇总、导出与学习数据都跟随活动工作区，进度/书签/错题等互不串区。详见下文「[多工作区](#多工作区)」。
- **阅读体验**：正文以自包含 HTML 经 iframe 呈现，公式在构建时用 KaTeX 预渲染；支持「讲义风 / 宿主风」两种样式切换、明暗跟随宿主、篇内关键词查找。
- **跨讲定位**：在查询框输入「第3讲 例3.5」「第三讲例四」式文本即可跨讲定位到对应题目或内容块；侧栏另有本篇关键词查找。
- **例题与错题**：提供例题、错题列表与筛选；可在例题或正文里把题目收入错题本，并按讲次、难度、掌握状态筛选错题。
- **题目汇总**：把例题与错题渲染成独立的汇总页，可按讲次、章、难度和范围筛选；较大的汇总文档会自动分片加载，目录可跳转到对应讲次。
- **学习记录**：阅读进度与上次位置、书签、正文标记（绿 / 黄高亮）、错题、标签、集合、编辑与拖拽覆盖层、时间线等。
- **双风格与主题**：面板控件使用宿主主题令牌；明暗和语言跟随 DSH。
- **AI 工具面**：向 DSH 的 agent 提供 `math_lecture_*` 工具（22 组），覆盖目录与内容读取、跨讲定位与全文检索、例题与错题、书签 / 标记 / 标签 / 进度、抽题自测、统计与时间线、集合、导航与 UI 动作、编辑 / 拖拽覆盖层和导出固化等。

> **可用范围说明**：面板工具栏上的「AI 总结」「编辑」「拖拽」「导出固化」按钮目前是禁用态占位，面板侧未接线。其中编辑、拖拽覆盖层写入和导出固化只在 Host 工具面提供（`math_lecture_overlay` 的 `apply` / `dragApply` 等 action，以及 `math_lecture_export`），不要当作可用的界面功能。

## 环境与兼容性

- **Node.js**：`>=22.7`（根包与插件包一致）。
- **DeepSeek Harness**：`^0.4.0-alpha.1`（DSH 0.4.x，声明在 `src/plugin/math-lecture/package.json` 的 `engines.dsh`；0.3.0 起不再支持 DSH 0.3.x，变更见 [CHANGELOG](src/plugin/math-lecture/CHANGELOG.md)）。
- Host 半需要宿主的 `typertGateway` 服务；Client 半声明了 Web 平台并注入 `@deepseek-ai/dsh-client-ui-sidebar`。
- 运行依赖：插件包依赖 `katex`、`node-html-parser`；peer 声明 `@deepseek-ai/cordis`（`~4.2.2-alpha.3`）、`@deepseek-ai/dsh-typert-protocol`（`0.4.0-alpha.1`）、`zod`（`~4.6.6`）。构建所需依赖由仓库根 `package.json` 管理。

## 安装与运行

### 从 npm 安装（推荐）

在 DSH 侧栏的 **插件（Plugins）** 页点 **添加插件（Add plugin）**，输入包名 `@aixineiar/math-lecture`（可带版本，如 `@aixineiar/math-lecture@0.3.0`），确认后安装。或使用 DSH CLI：

```sh
dsh plugin --profile <profile> add @aixineiar/math-lecture
```

npm 包自带 15 讲讲义（`content/`）、`schema/`、15 讲预构建产物（标准工作区 `out/default/`）及 `vendor/`，无需 clone 或构建。安装态默认 `projectDir` 为包目录，`contentDir` 为 `content`；学习记录 sidecar 写到 `$DSH_HOME/math-lecture/sidecar`（未设 `DSH_HOME` 时为 `~/.dsh/math-lecture/sidecar`），不写入 `node_modules`。安装后重新加载或重启 DSH，侧栏会出现「高数讲义」入口。

> 仓库根目录的 `package.json` 不是可安装的 DSH 插件；请安装 npm 包 `@aixineiar/math-lecture`，或在源码开发时安装 `src/plugin/math-lecture` 子目录。

### 从源码 / 本地开发安装

克隆仓库后，在仓库根安装依赖并把 15 讲构建为默认工作区 `out/default/`（源码 / `link:` 安装态继续使用仓库根作为 `projectDir`）：

```sh
pnpm install --frozen-lockfile
npm run build:all
```

然后在 DSH 插件页的 **添加插件** 中选择 `src/plugin/math-lecture` 目录，或执行：

```sh
dsh plugin --profile <profile> add <本仓库路径>/src/plugin/math-lecture
```

`npm run bundle:sync` 会把 `src/content/`、`schema/` 与 LICENSE 同步进 `src/plugin/math-lecture/`，并只重置发布产物目录后重建包内 `out/default/`（npm 发布包的自包含数据来自这里）。

### 日常使用

- 第一次打开时从左侧目录选择一讲；阅读区工具栏提供风格切换、篇内搜索、书签、标记等操作。
- 在查询框输入讲次与例题编号可跨讲定位；在侧栏的例题 / 错题页签或正文里收题。
- 全文索引在 Host 的当前 Store 实例内构建；修改内容并重新构建当前活动工作区后，需要重启 DSH Host，或切换到其他工作区再切回（切换会新建 Store 并重新读索引）才会刷新。
- 进度、书签、标记、错题等会自动保存到 sidecar；阅读进度写盘失败会在状态栏提示。

## 多工作区

一个插件实例可以承载多个工作区：每个工作区是一套独立的构建产物（索引 + 正文 + 内容副本），学习数据按工作区隔离。预置的默认工作区 id 为 `default`（显示名「高数讲义」）。

### 构建工作区

在仓库根执行（`build:workspace` 是 `node tools/dev/build-workspace.mjs` 的别名，额外参数用 `--` 传入）：

```sh
# 从已抽取的内容根构建（目录下有 l1/content.json …；内容会被复制进工作区，工作区自包含）
npm run build:workspace -- --id demo --name "示例讲义" --content src/content --out out

# 从存放原始 HTML 的目录构建：按“第N讲”规则识别，逐讲抽取到暂存区再构建，不写源目录与 src/content
npm run build:workspace -- --id linear-algebra --name "线代强化" --source "D:\讲义原件\线代" --out out

# 默认工作区（等价于 npm run build:all）
npm run build:workspace -- --id default --name "高数讲义" --content src/content --out out
```

- `--id` 必填，须匹配 `^[a-z0-9][a-z0-9_-]{0,63}$`（小写字母/数字开头，只含小写字母、数字、`-`、`_`；禁止路径分隔符、空格与点开头）。不合法时在任何写盘之前失败。
- `--name` 可选（缺省取 id），只写入 `workspace.json` 作界面展示，不参与任何路径。
- `--content <已抽取内容目录>` 与 `--source <原始 HTML 目录>` **必须二选一**。`--source` 模式识别不到任何讲义或识别失败即报错，且不会写 `src/content` 或改动源目录；`--content` 模式要求内容根下至少有一个带 `content.json` 的 `l<N>/` 目录。
- `--out <目录>` 可选，缺省 `out`（相对仓库根）；`--content`/`--source` 的相对路径同样按仓库根解析，与当前 shell 目录无关。
- 构建先落到 `<out>/` 下的点开头暂存目录（如 `.staging-<id>-<pid>-<stamp>/`），全部成功后才替换 `<out>/<id>/{content,lectures,data}` 并最后原子写 `workspace.json`；失败只清理暂存区、旧工作区保持不变。重建不会删除 `<out>/<id>/` 下的其他目录（如 `sidecar/`、`export/`），也不会动其他工作区。
- `npm run build:all` 现在**只更新** `out/default/`：不再清空整个根 `out/`，不再生成根级平铺 HTML；其他工作区保留。`npm run bundle:sync` 只重置并重建包内 `out/default/`。低层 `npm run build:dual`（写 `out/samples/` 样张并生成 `out/data/` 的 l3 清单）、`npm run batch`、`npm run verify` 的旧仓库根验证链保持原样，不是 Host 读取的工作区；该链须按 `build:dual → batch → verify` 的顺序运行（见「开发与测试」）。

### 工作区目录布局

`<outRoot>` 为 `projectDir` 下配置的 `outDir`（默认 `out`；npm 安装态为包内 `out`）：

```
<outRoot>/<id>/
  workspace.json                      # id/name/sourceDir/lectureKeys/createdAt/updatedAt/generator
  lectures/<outputFile>.html          # 双风格自包含单文件（Host 取件路径）
  data/manifest.json                  # 合并索引；data/manifest-l<N>.json、missing-figures-l<N>.json
  content/l<N>/content.json           # 工作区自包含的内容副本
  export/...                          # export.run 运行时产物（不在构建时生成）
```

`workspace.json` 的 `schemaVersion` 为 `1.0.0`；`sourceDir` 记录 `--source` 的绝对路径（`--content` 构建时为 `null`），只用于该工作区识别目录的默认值，不参与产物或学习数据路径。Host 只把 `outDir` 下名字合法且含合法 `workspace.json`（`id` 与目录名一致）的直接子目录当作受管工作区；单个坏元数据或坏索引只影响该工作区，不会拖垮整个列表。

### 切换入口与状态提示

- 主面板顶部有一条「工作区」栏，下拉框（无障碍名「工作区」）列出全部工作区，并显示可读讲数或「未构建」（如 `高数讲义 · 15 讲`、`未构建`）；切换期间禁用并显示「切换工作区中…」，加载失败显示「工作区加载失败：…」与「重试」。
- 切换由 Host 的 `listWorkspaces` / `switchWorkspace` 两个 UI 专用 RPC 完成（不在 82 条 AI 操作注册表和 22 组工具面里）。切区时先关闭旧面板代际并等在飞保存完成，再在同一同步段替换 Store、缓存、意图队列与操作总线；旧工作区的点击/保存不会落到新工作区，旧汇总游标失效、旧问答会话与幂等重放缓存被清空。切换失败时仍回到原工作区并显示错误。
- 缺少可读索引时不会再显示「正文加载中…」：状态栏显示「当前工作区没有可读讲次」；若识别目录里能识别到原始讲义，则目录、识别页与状态栏改为提示「已识别 N 讲原始文件，但当前工作区没有可读的已构建讲次」，并建议先构建（如 `npm run build:all` 或针对性 `build:workspace`）或切到已构建的工作区。索引损坏导致切换失败时保留原活动工作区；`workspace.json` 声明的未构建工作区可以切过去但列表为空。

### 学习数据落点与旧数据兼容

- **学习数据不进 `out/`**：进度、书签、标记、错题、标签、集合、编辑/拖拽覆盖层、备份与时间线都在 sidecar 目录。
- **default 工作区**（无论是受管 `out/default` 还是旧平铺布局）：沿用基础 `sidecarDir`（源码/link 默认仓库根 `data/sidecar/`；npm 安装默认 `$DSH_HOME/math-lecture/sidecar`）。旧安装的全部学习数据**无需迁移**，直接可读可写。
- **其他工作区 `<id>`**：落 `<基础 sidecarDir>/workspaces/<id>/`（同样含 `backup/`、`timeline/`），与其他工作区互不可见。
- **活动工作区指针**：`<基础 sidecarDir>/active-workspace.json`（`{schemaVersion, activeId, updatedAt}`），只在成功切换后原子写入；坏值/指向不存在的工作区时回落 `default` 或第一个工作区。用户数据与 `out/` 相互独立：即使手工删除整个 `out/<id>/`，sidecar 里的学习记录仍在（重建后继续可读）。
- **旧平铺产物只读回退**：旧版 `build:all` 或旧 npm 包的 `out/data/manifest.json` + `out/<文件>.html` 没有 `workspace.json` 时，自动合成一个 `default`（`legacy: true`，显示名「默认工作区」），有效配置仍是原基础五键；正文先找标准 `lectures/<outputFile>`，仅当不存在时回退到旧平铺 `out/<outputFile>`，两处都缺失才报 `math-lecture/not-found`。路径仍受纯文件名与目录内守卫约束。受管 `out/default` 与旧平铺根同时存在时以受管工作区为准。
- **浏览器端 localStorage**：内容/讲次相关的 6 个键（`mlp.panel.lecture`、`mlp.panel.doc-tabs`、`mlp.panel.digest-filter`、`mlp.panel.example-filter`、`mlp.panel.wrongbook-filter`、`mlp.panel.dir`）按工作区写到 `mlp.panel.ws.<id>.<short>`（如 `mlp.panel.ws.default.doc-tabs`）；`default` 工作区在 scoped 键尚不存在时一次性回退读取旧的无前缀键（命中后只写新键）。主题、风格、侧栏视图等全局界面偏好保持共享。LS 键表仍是 14 项，不新增键。
- **导出固化**：`export.run` 写活动工作区的 `out/<id>/export/`（如 `out/default/export/`）；legacy 平铺工作区仍是基础 `outDir/export/`。不会改写原讲义或 `data/`。

## 配置

插件在 `src/plugin/math-lecture/cordis.patch.yml` 中只插入一行 `math-lecture`，不写死目录键；目录默认值由 Host Config 按运行形态选择（源码 / `link:` 用仓库根；npm 安装用包内 `content/`、`schema/`、`out/` 与 `$DSH_HOME/math-lecture/sidecar`）。五个配置键如下：

| 键 | 默认 | 说明 |
|---|---|---|
| `projectDir` | 源码/link：仓库根；npm 安装：包目录 | 讲义项目根目录；目录不存在时启动即报 `config-invalid`。 |
| `lectureSourceDir` | 空字符串 | 用于数据文件夹识别的默认讲义目录。受管工作区若由 `--source` 构建，则其 `workspace.json.sourceDir` 优先于该基础值；面板里保存的非空文件夹（`localStorage` 的 `mlp.panel.dir`，按工作区隔离）优先于两者；都为空时视为未配置识别目录。 |
| `outDir` | `out` | 构建根目录，相对 `projectDir`；受管工作区位于 `<outDir>/<id>/`（`build:all` 即 `out/default/`）。历史平铺产物直接位于 `<outDir>/`。 |
| `contentDir` | 源码/link：`src/content`；npm 安装：`content` | 基础内容源目录，相对 `projectDir`；受管工作区的有效内容目录为 `<outDir>/<id>/content`，此基础值只影响 legacy/未构建合成 default 的配置视图。 |
| `sidecarDir` | 源码/link：`data/sidecar`；npm 安装：`$DSH_HOME/math-lecture/sidecar`（未设 `DSH_HOME` 时 `~/.dsh/math-lecture/sidecar`） | 基础学习记录 sidecar 目录；绝对路径直接使用。`default` 工作区直接沿用；其他工作区落 `<sidecarDir>/workspaces/<id>/`；活动指针 `<sidecarDir>/active-workspace.json`。 |

如需覆盖，在 profile 的 `cordis.patch.yml` 中按 id 覆盖 `math-lecture` 行的 `config`（覆盖会替换整行 config；未写的键按 schema 默认值补全）。例如：

```yaml
- id: math-lecture
  name: '@aixineiar/math-lecture'
  config:
    lectureSourceDir: <讲义目录>
    # projectDir: <本仓库根目录>
```

在面板的「数据文件夹」中输入路径并点击「识别」时，可以识别文件名含「第N讲」（N 为阿拉伯数字）的讲义 HTML，按讲次排序并聚类到章。面板保存的最近目录和界面偏好位于浏览器 `localStorage`。


## 数学讲义与题库数据

本仓库**包含并直接使用数学讲义与题目数据**：`src/content/` 下有 15 讲结构化内容（每讲一个 `content.json`），由目录、卡片、表格、注释、例题、答案等块组成；题目、答案与解析就内嵌在这些讲义块里，不是另行连接的在线题库。

这些随仓库发布的内容与代码一并按 MIT 许可提供，详见 [LICENSE](LICENSE)。仓库未另附独立的第三方来源或授权清单；原文中保留的教材、题源等名称与出处注记仅作说明，相关权利归原权利人。构建产物由这些内容源生成，同样遵循仓库许可。

## 隐私与数据存储

- **本机运行、本机渲染**：插件从本机的 `contentDir`、`outDir` 与 `sidecarDir` 读取内容；构建出的讲义为自包含 HTML，公式在构建时预渲染并内联所需样式与脚本，不依赖 CDN。插件代码未发现对外网络请求或遥测。
- **学习记录**：源码 / `link:` 安装默认写到仓库 `projectDir` 下的 `data/sidecar/`；npm 安装默认写到 `$DSH_HOME/math-lecture/sidecar`（未设 `DSH_HOME` 时为 `~/.dsh/math-lecture/sidecar`），不写进 `node_modules`。记录文件为 `progress.json`、`bookmarks.json`、`marks.json`、`wrongbook.json`、`tags.json`、`collections.json`、`edit-overlay.json`、`drag-overlay.json`，以及 `timeline/` 时间线。`default` 工作区直接用该目录（含旧数据）；其他工作区在 `workspaces/<id>/` 下同样布局。
- **浏览器偏好**：风格、主题、侧栏视图、筛选状态、最近打开的讲次、数据文件夹路径等存放在浏览器 `localStorage`；其中讲次/筛选/页签/识别目录 6 个内容相关键按工作区隔离在 `mlp.panel.ws.<id>.*`，全局界面偏好共享，旧 `default` 无前缀值按只读回落兼容。
- **与 AI 共享的边界**：当 DSH 的 agent 调用 `math_lecture_*` 工具时，工具返回的讲义或学习记录会进入当前对话上下文，并由你所选择的模型服务处理；插件面板本身不接模型。
- **写回边界**：学习记录只写 sidecar，不修改原始讲义；「导出固化」工具只写活动工作区的 `out/<id>/export/`（legacy 平铺布局为 `out/export/`）下的新文件，不改原讲义与 `data/`。要清空本机全部学习记录，可在停用插件并备份后移除基础 `sidecarDir` 目录中的内容（含 `workspaces/` 与 `active-workspace.json`）。
- **外部讲义目录**：识别功能会读取你指定的目录并生成报告；讲义 HTML 若带脚本，会在允许脚本的 iframe 中渲染，只对可信目录使用。

## 已知限制

- 当前仅面向高数讲义这一学科；尚不是通用的多学科引擎。
- 面板的 AI 总结、编辑、拖拽、导出固化按钮是禁用态占位（见上文的可用范围说明）；Host 工具面的覆盖层写入不会自动反映到面板的阅读渲染。
- 插件默认不含个人讲义目录；`lectureSourceDir` 留空时不会自动扫描你的其他文件夹。
- 全文索引与清单缓存驻留于 Host 的当前 Store 实例，运行时不监听内容或清单变化；重建当前活动工作区后需重启 Host，或切换到其他工作区再切回（切换会新建 Store 并重新读索引）才会刷新。
- 构建只能在仓库根用命令行完成（`build:workspace` / `build:all` / `bundle:sync`）；面板只负责发现、切换与读取已构建工作区，不提供在线构建入口。`--id` 固定为小写 slug，`--name` 仅作展示。
- 部分内容引用的插图在原始资料中缺失，构建后会以图占位或缺失图清单呈现。

## 开发与测试

常用命令（在仓库根目录执行）：

| 命令 | 用途 |
|---|---|
| `npm run build:all` | 构建 15 讲为默认工作区 `out/default/`（不生成旧链的根 `out/data` 或 `out/samples`） |
| `npm run build:dual` | 旧验证链第 1 步：生成 `out/samples/` 样张与 `out/data/` 的 l3 清单/缺图清单 |
| `npm run batch` | 旧验证链第 2 步：从原件批量抽取/重建 15 讲到 `out/lectures/` 与 `out/data/`，逐讲保真；不修改 `out/samples/`，也不依赖顶层 `verify` |
| `npm run verify` | 旧验证链第 3 步：默认核验 `out/samples/` 样张与 `out/data/` 清单，并做 `src/content ↔ out/data` 两树块集一致性比对（须先完成前两步） |
| `npm run build:workspace -- --id <id> [--name <名>] (--source <原始HTML目录> \| --content <内容根>) [--out out]` | 构建/重建任意工作区到 `<out>/<id>/`（不删其他工作区与 sidecar） |
| `npm run bundle:sync` | 同步包内 content/schema/LICENSE 并重建包内 `out/default/`（npm 发布数据） |
| `npm run vendor:check` / `npm run merge:check` | 核对 vendor 镜像 / 单包合并门（client.js 与源片一致、体积预算、新包独有登记等） |
| `npm test` | `node --test` 全量测试 |
| `npm run lint` / `npm run typecheck` | ESLint / 语法检查 |
| `npm run build:client` | 从 `src/plugin/math-lecture/src` 源片生成单包 `client.js` |
| `npm run build:client:legacy` | 旧双包回滚路径的构建 |

**旧仓库根保真验证链的先决顺序**：`npm run verify` 的缺省输入是 `out/samples/第3讲_一元函数微分学的概念.html`（由 `build:dual` 生成）和根 `out/data/manifest-l3.json` / `missing-figures-l3.json`，并检查 `src/content` 与 `out/data` 全部讲次的块集一致。因此必须先 `npm run build:dual`，再 `npm run batch`（发布 15 讲 `out/data` 清单并重建 `out/lectures`），最后 `npm run verify`。已实测该顺序：`batch` 运行前后 `out/samples` 样张逐字节不变，`verify` 通过 T1（15/15 讲）与 C1–C6、B1–B4。`npm run build:all` 只写 `out/default/`，不能替代 `build:dual` / `batch`，单独运行 `verify` 可能因缺根 `out/data`（或 15 讲清单）失败。`npm run gate:full` 已按此输入顺序执行：`audit:local → vendor:check → merge:check → lint:css → build:dual → batch → verify → test`；`npm run gate:local` 不含构建/验证步骤，仍可用其单独部分（如 `npm test`、`npm run merge:check`、`npm run audit:local`）做本地检查。

如需运行 lint、CSS 与格式化门禁，先安装 `tools/dev` 的工具链：`npm ci --prefix tools/dev`。之后可执行 `npm run format:check`、`npm run lint:css`、`npm run gate:local` 等命令。

## 许可

本项目采用 MIT 许可，详见 [LICENSE](LICENSE)。

## 相关插件

同系列 DSH 插件（GitHub / Aixineiar）：

| 仓库 | 用途 |
|---|---|
| [dsh-session-archive](https://github.com/Aixineiar/dsh-session-archive) | 在 DSH 设置里集中管理归档、删除与清理会话 |
| [dsh-subagent-doubao](https://github.com/Aixineiar/dsh-subagent-doubao) | 把豆包 CLI 接成常驻、双向通信的 DSH 对等代理 |
| [dsh-usage-quota](https://github.com/Aixineiar/dsh-usage-quota) | 按模型与会话统计 token 用量，按分时价格估算金额 |
