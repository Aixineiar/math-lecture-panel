# 构建管线

## 模块

| 文件 | 职责 |
|---|---|
| [extract.mjs](extract.mjs) | 原件 HTML → `src/content/l{N}/content.json`，文字与公式逐字保留，块 id 一次性分配 |
| [katex.mjs](katex.mjs) | 构建期 KaTeX 预渲染（静态 HTML + `data-latex`），CSS 子集筛选与 woff2 字体内嵌 |
| [normalize.mjs](normalize.mjs) | 内容规范化 token 序列与块哈希，保真校验（P3）共用 |
| [build.mjs](build.mjs) | 内容源 + 风格包 → 自包含单文件 + 块清单 + 缺图清单 |
| [assets/mlp-bridge.js](assets/mlp-bridge.js) | iframe 桥脚本：`ready`（带可选 `pack` 与 `capabilities` 能力表）、`theme-sync`、`pack-sync`、`search`、`mark`、`jump`、`reply`、`progress`、`wrongbook-add`、`pack-changed`；消息类型/方向/载荷/能力标志以文件内 `BRIDGE_CONTRACT` 中央表为准，构建期内联 |

## 命令

抽取与构建都用 bundled node 执行：

```
node src/template/build/extract.mjs --source <原件.html> --out src/content [--lecture N]
node src/template/build/build.mjs --content src/content/l3 --style src/template/styles/lecture-paper --out out --manifest-dir out/data
```

`build.mjs` 的 `--name` 可覆盖输出文件名（样张用），`--manifest-dir` 默认 `out/data`。构建结束打印块数、公式数、KaTeX 错误、CSS 子集统计与 CDN 残留自检；公式渲染错误或 CDN 残留会以退出码 2 标记失败。

值型开关（extract 的 `--source`/`--out`/`--lecture`，build 的 `--content`/`--style`/`--out`/`--manifest-dir`/`--name`）缺值或空值会在落盘/加载前报「缺少参数值 / 参数值为空」，不会把布尔 `true` 隐式转成讲次 1 或抛裸 TypeError；`--lecture` 只接受 1–99 的正整数（现有内容 1–15）。extract 写 `content.json` 采用同目录临时文件 + rename 原子替换，中断不会截断既有内容源。

## 工作区布局（多工作区构建）

`build.mjs` 的 `--out <dir>` 仍是“本讲 HTML 文件的直接落盘目录”，`--manifest-dir <dir>` 仍是清单/索引的直接落盘目录（低层语义不变；`build:dual --out out/samples`、`verify`、`batch` 仍按此使用）。面向阅读器的工作区统一由 [build-workspace.mjs](../../../tools/dev/build-workspace.mjs)（共享实现 [workspace-build.mjs](../../../tools/dev/lib/workspace-build.mjs)）生成：

```
<outRoot>/<id>/
  workspace.json
  lectures/<outputFile>.html
  data/manifest.json
  data/manifest-l<N>.json
  data/missing-figures-l<N>.json
  content/l<N>/content.json
  export/...        # export.run 运行时产物，不参与构建
```

`<outRoot>` 是仓库根 `out/`（或 `bundle:sync` 的包内 `out/`），默认工作区 id 为 `default`：

```
node tools/dev/build-workspace.mjs --id <id> [--name <显示名>] (--content <已抽取内容根> | --source <原始 HTML 目录>) [--out out]
npm run build:workspace -- --id demo --content src/content --out out
npm run build:all        # 等价于 build-workspace --id default --name "高数讲义" --content src/content --out out
```

- `--id` 必填，须匹配 `^[a-z0-9][a-z0-9_-]{0,63}$`；非法 id 在任何写盘之前失败。`--name` 缺省取 id，只写入 `workspace.json` 作展示，不参与任何路径。`--out` 缺省为 `out`（相对仓库根）；相对 `--content`/`--source` 也按仓库根解析。
- `--content` 与 `--source` 二选一：`--content` 把内容根下的 `l<N>/content.json` 复制进工作区 `content/`（工作区自包含）；`--source` 复用 `src/shared/recognition.mjs` 的“第N讲”识别规则，逐讲调用 `extract.mjs` 抽到暂存区，再逐讲调用 `build.mjs --dual --content <content>/lN --out <lectures> --manifest-dir <data>`。源目录与仓库 `src/content` 不会被写。
- 构建先落到 `<outRoot>/.staging-<id>-<pid>-<stamp>/`；全部成功后才整体替换该工作区的 `content/`、`lectures/`、`data/` 三个生成目录并最后原子写 `workspace.json`（重建保留原 `createdAt`）。失败只清理暂存区；提交阶段失败会按逆序回滚。绝不删除 `<outRoot>` 或 `<outRoot>/<id>` 根，`<ws>/sidecar`、项目 `data/sidecar`、其他工作区与根级旧文件均不受影响。
- `bundle:sync` 复制 `content/`、`schema/`、`LICENSE` 到包内后，只重置发布产物目录 `src/plugin/math-lecture/out`，再以包内 `content/` 构建 `out/default`（dual）。

`workspace.json` 记录 `schemaVersion`（1.0.0）、`id`、`name`、`sourceDir`（`--source` 为绝对路径，`--content` 为 `null`）、`lectureKeys`、`createdAt`、`updatedAt` 与 `generator`。

## 风格包接口

风格包是一个目录，须含两个文件：`style.css`（全量样式，零外链）与 `chrome.html`（页面骨架）。骨架的 14 个槽位由构建期一次性替换：`{{THEME_ATTR}}`、`{{TITLE}}`、`{{DESCRIPTION}}`、`{{STYLE_CSS}}`、`{{HEAD_EXTRA}}`、`{{LECTURE_NO}}`、`{{EYEBROW}}`、`{{LECTURE_LABEL}}`、`{{LECTURE_TITLE}}`、`{{SUBTITLE}}`、`{{HERO_META}}`、`{{TOC}}`、`{{CONTENT}}`、`{{FOOT_EXTRA}}`。

KaTeX 子集 CSS 与构建期语义工具类注入 `{{HEAD_EXTRA}}`，排在 `{{STYLE_CSS}}` 之前，风格包的公式间距与横向滚动规则因此覆盖 KaTeX 默认值。阅读核心脚本（风格包目录的 `reading-core.js`）与桥脚本注入 `{{FOOT_EXTRA}}`。块标记同时写 `mlp-*` 类名、原讲义旧类名与 `data-block-type`/`data-subtype` 语义属性，风格包三层选择器任一层都生效。

## 内容源形态

`content.json` 的每个块带 `id`、`type`、`parent`、`order`、`anchor`、`title`、`content`。`content` 是段数组：`{k:"html",html}` 为自身内容片段（公式以 `$...$` 源形式存储），`{k:"child",id}` 为子块引用，两者按文档序交错。例题另带 `bodyHtml`（题干），图占位块另带 `captionHtml`（原图注）。块哈希只算自身 html 段，子块内容归子块，所以拖拽移动子块时父块哈希不变。

## 保真自检

构建后可用 `normalize.mjs` 对原件 `main`（source 模式）与重构件 `main`（rendered 模式）各抽取 token 序列，按 LCS 序列对齐比对（先求最长公共子序列对齐两侧位置，再逐 token 全等比较，单点增删不级联错位）。第3讲实测两侧各 1905 个 token，差异为 0。
