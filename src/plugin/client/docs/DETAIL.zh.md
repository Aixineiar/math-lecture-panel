# 高数讲义面板 · Client（旧包，回滚保留）

> 当前主链为单包 `@local/math-lecture`；本文是旧 client 包说明，仅为无损回滚保留。新包实现说明见 `src/plugin/math-lecture/docs/DETAIL.zh.md`。

## 入口

左侧栏 `sidebar.panellist` 里出现「高数讲义」，点击打开主面板（`main` 槽位，key `math-lecture`）。面板与宿主同一套视觉：容器与控件只用 `--dsw-alias-*` 令牌，明暗随宿主主题。

## 结构

左栏是书式两级目录，章为考试主题、节为讲次。目录上方两行输入：一行做跨讲查询，一行是数据文件夹路径与「识别」。

面板里有三种容器，各管一摊：

1. 侧栏页签（`TABS`，三个）：总目录、例题、错题。
2. 正文区页签（多窗口）：每开一讲一条「第N讲」页签，另有一条「题目汇总页」页签，两条走同一条页签栏。页签记录的 `kind` 只有两种（`lecture` / `digest`），已经打开的再点一次只切过去，不重建正文。每份正文的 iframe 常驻、隐藏而不卸载，同时最多 3 份，超出按「最近激活」淘汰，阅读位置留着。
3. 侧栏视图（`SIDE_VIEWS`，六个）：目录、书签、标记、进度、识别、搜索。这些视图与页签并列、常驻侧栏，不必先切页签。其中「搜索」视图由顶部搜索条带出来：没有命中时按钮置灰并显示 0，命中清空或本来没有命中时自动回到目录，不让人停在说不清状态的空视图里。

右侧是阅读区。工具栏依次给出当前讲次标题、风格切换（讲义风 / 宿主风）、明暗开关、篇内搜索、书签、标记，以及四个禁用态占位（AI 总结、编辑、拖拽、导出固化）。正文由 iframe 加载 `out/` 下的自包含单文件。

## 数据

全部经 Host bundle 的 `ctx.remote.mathLecture`：列讲次、跨讲查询、全部例题、错题汇总、sidecar 读写、文件夹识别。

面板不在运行时重排正文，只做几处定点处理：讲内目录从正文单文件自带的侧栏片段里抽（只解析这一段，不整篇解析）；汇总页由 Host 渲染好的 HTML 按分片拼成 srcdoc；嵌入正文时按字符串注入隐藏样式、首帧主题封条与几段小脚本（错题本按钮、悬停气泡、右键标记条）。块清单与讲次信息由 Host 读取，面板不解析 manifest 原文。

正文单文件不走静态地址，也不猜文件路径：面板调用 Host 的 `readLectureFile(key)` 取回该讲双风格单文件的全文，转成 Blob URL 交给 iframe。因此断网可读，取件也走同一套鉴权 RPC。切换讲次或卸载面板时释放旧的 Blob URL。

## 桥

与正文页通信的消息共 12 种，权威表在 `src/shared/bridge-contract.mjs`：面板下发的 `theme-sync`、`pack-sync`、`search`、`mark`、`jump`；正文上报的 `ready`（回带上限块清单、讲次信息与能力清单）、`progress`、`pack-changed`、`wrongbook-add`、`mark-add`、`mark-remove`；请求的应答统一是 `reply`。来源校验为 `event.source === iframe.contentWindow` 加频道与版本号匹配。面板发出 `pack-sync` 后正文立即换风格，正文内自带的切换按钮改动时以 `pack-changed` 回报，面板据此回显并落 `localStorage` 的 `mlp.panel.pack`。

## 持久化

面板侧偏好存 `localStorage`，键都在 `LS` 常量表里，共 14 个：`mlp.panel.pack`、`mlp.panel.theme`、`mlp.panel.dir`、`mlp.panel.lecture`、`mlp.panel.sidebar`、`mlp.panel.fullscreen`、`mlp.panel.bars`、`mlp.panel.level`、`mlp.panel.toc-examples`、`mlp.panel.digest-filter`、`mlp.panel.side-view`、`mlp.panel.example-filter`、`mlp.panel.wrongbook-filter`、`mlp.panel.doc-tabs`。前四条另有旧 kebab 键作读时回退（见 `LS_LEGACY`），写新键时把旧键清掉。

阅读进度、书签、标记、错题写 sidecar（`progress`、`bookmarks`、`marks`、`wrongbook`）：先读 `revision`，再带版本号提交；版本冲突时重试，最多三次尝试，仍失败就按「保存冲突」报错并提示再点一次。进度写盘失败会在状态栏给一次「进度未能保存」提示，下一次写盘成功后清掉。

## 预留

AI 总结、编辑、拖拽、导出固化四个按钮为禁用态占位，契约见 `schema/reserved/`，本版不接模型、不实现编辑与拖拽逻辑。
