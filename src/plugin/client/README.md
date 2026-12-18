# 高数讲义面板 · Client（旧包，回滚保留）

> 当前主链已合并为单包 `@local/math-lecture`（`src/plugin/math-lecture`）。本目录是旧 client 包，仅为无损回滚保留；新包文档见 `src/plugin/math-lecture/README.md` 与 `docs/DETAIL*.md`。

侧栏「Math lectures」入口打开主面板。面板的全部数据来自 Host 包提供的 `mathLecture` 服务，正文按期取件后用 iframe 上屏，控件配色只用宿主 `--dsw-alias-*` 令牌。

## 入口与版式

- 侧栏插槽 `sidebar.panellist`：条目 id 为 `math-lecture`，打开主面板。
- 主区插槽 `main`：面板 key 为 `math-lecture`。左栏是两层书式目录（章 → 讲次），四个页签为例题、汇总、错题、查询；书签、标记、进度、识别、搜索放在侧栏视图里。
- 阅读器工具条依次是：当前讲次标题、风格切换（讲义风 / 宿主风）、明暗切换、篇内搜索、书签、标记，末尾四个预留按钮（AI 总结、编辑、拖拽、导出固化），点击时提示「预留接口，尚未实现」。

## 数据

列表、跨讲查询、例题、错题、sidecar 读写与文件夹识别都经 `ctx.remote.mathLecture` 调用。正文由 `readLectureFile(key)` 返回整份双风格单文件，面板把它交给 iframe 的 Blob URL 上屏；切换讲次或卸载面板时撤销上一条 URL。面板不解析正文，只在字符串层面注入隐藏样式与两段脚本，把正文自带的目录和浮动开关藏起来，目录与风格统一由面板侧栏和工具条提供。

## 桥

正文与面板之间走 postMessage：`ready`、`theme-sync`、`pack-sync`、`search`、`mark`、`jump`、`progress`。面板只接受来源是当前 iframe、通道与版本都匹配的消息。风格切换两个方向都通（下行 `pack-sync`，上行 `pack-changed`），选择存进 `localStorage`。

## 语言

`locale/zh.json` 与 `locale/en.json` 是面板字典，随包发布，`exports` 用 `./locale/*.json` 模式暴露。新单包中按 `@local/math-lecture/locale/zh.json` 取用；本旧包的 `@local/math-lecture-panel/locale/zh.json` 仅在回滚旧包时适用。

`client.js` 里的 `LOCALE_DICT` 与这两份 JSON 同键同值，`apply` 时注册进宿主 locale 运行时：注册返回的注销函数挂在 `ctx.effect` 上，卸载时字典退出运行时；同一运行时上重新装载时先注销上一份再注册当前字典，改过的字典因此立即生效。面板文案经 `lt()` 出口取值，宿主语言切到 English 时短按钮与空态文案跟着换；宿主没有提供 locale 能力时，这些位置回落内置中文。

## 构建版本戳

状态栏右下角有一行小字显示构建版本，真机据此判断正在运行的代码是哪一版。构建期把 `BUILD_STAMP_INJECT` 的值换成 git 短 hash，状态栏就显示这个 hash；`resolveBuildStamp()` 在占位符还没被替换时返回手写基线 `BUILD_STAMP`（当前 `6622045·lazy4`，`·` 前是提交短 hash）。

## 目录

| 路径 | 内容 |
|---|---|
| `index.js` | 插件入口（导出 `apply` 与 `inject`） |
| `client.js` | 面板实现：目录、页签、正文桥、汇总、错题、查询 |
| `locale/zh.json`、`locale/en.json` | 面板字典 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md` | 英文与中文实现说明 |
| `cordis.patch.yml` | 插件配置补丁 |
| `icon.svg` | 插件图标 |
