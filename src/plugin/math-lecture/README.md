# 高数讲义面板 · @aixineiar/math-lecture

DeepSeek Harness（DSH）的高数讲义面板插件：单包双半，同一个包同时承载 Host 供数半与 Client UI 半。npm 包自带 15 讲讲义、`schema/` 与预构建工作区 `out/default/`，安装后无需 clone 或构建。侧栏「高数讲义」入口打开主面板，面板数据来自同包 Host 半提供的 `mathLecture` 服务。面板支持多个讲义工作区切换，各工作区的索引/正文与学习数据相互隔离。

## 安装

- DeepSeek Harness：`^0.4.0-alpha.1`（DSH 0.4.x；0.3.0 起不再支持 DSH 0.3.x）；Node.js：`>=22.7`。变更记录见 [CHANGELOG.md](CHANGELOG.md)。
- DSH 侧栏 **插件（Plugins）** → **添加插件（Add plugin）**，输入 `@aixineiar/math-lecture`（可带版本，如 `@aixineiar/math-lecture@0.3.0`），确认后安装；或使用 DSH CLI：

  ```sh
  dsh plugin --profile <profile> add @aixineiar/math-lecture
  ```

- 安装后重新加载或重启 DSH，侧栏会出现「高数讲义」入口。
- 仓库根目录的 `math-lecture-panel` package 不是可安装的 DSH 插件；源码开发用 `src/plugin/math-lecture` 子目录。详见 [GitHub 仓库](https://github.com/Aixineiar/math-lecture-panel) 的 README。

## 自带数据与目录

安装态（npm 包）默认 `projectDir` 为包目录，`contentDir` 为 `content`，`outDir` 为 `out`，`sidecarDir` 为 `$DSH_HOME/math-lecture/sidecar`（未设 `DSH_HOME` 时为 `~/.dsh/math-lecture/sidecar`），学习记录不写入 `node_modules`。源码 / `link:` 安装默认用仓库根、`src/content`、`out` 与仓库内 `data/sidecar`。

| 路径 | 内容 |
|---|---|
| `index.js` | Host 入口（`inject`、`Config`、`apply`、RPC 方法面） |
| `client.js` | Client 单闭包（目录、页签、正文桥、汇总、错题、查询、AI 总线） |
| `lib/` | 存储、查询、识别、汇总模块 |
| `vendor/` | 共享契约与构建资产镜像（shared/engine/math/template） |
| `content/l1`…`content/l15` | 15 讲 `content.json` 内容源（自带） |
| `schema/` | 章表等 schema 文件（自带） |
| `out/default/` | 默认工作区的预构建产物：`workspace.json`、15 讲正文（`lectures/`）、索引与清单（`data/`）、内容副本（`content/`）（自带） |
| `locale/zh.json`、`locale/en.json` | 插件 meta 与面板字典 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md` | 英文与中文实现说明 |
| `cordis.patch.yml` | 单行 insert 补丁（不写死目录键） |
| `icon.svg` | 插件图标（书本线稿） |
| `LICENSE` | MIT 许可文本 |

源片（`src/`）与 `client.parts.json` 只在仓库内参与构建，不随包发布；`client.js` 由构建期从源片拼接生成。

## 多工作区

默认工作区 id 为 `default`（包内显示名「高数讲义」）。主面板顶部有「工作区」下拉框，列出发现到的所有工作区并标注 `N 讲` 或「未构建」；选择另一个工作区后，Host 会切换活动工作区，面板以全新实例重新加载该区的目录、正文、汇总与学习记录。切换期间显示「切换工作区中…」，失败时显示「工作区切换失败：…」并回到原工作区。

- **构建位置**：工作区在 `out/<id>/` 下，含 `workspace.json`、`lectures/<outputFile>.html`、`data/manifest.json`（及 `manifest-l<N>.json`、`missing-figures-l<N>.json`）、`content/l<N>/content.json` 与运行时的 `export/`。在源码仓库根可用 `npm run build:workspace -- --id <id> [--name <名>] (--source <原始HTML目录> | --content <已抽取内容目录>) [--out out]` 构建自定义工作区；`npm run build:all` 只更新默认的 `out/default/`。`--source` 按“第N讲”规则识别并抽取原始 HTML，不修改源目录；`--content` 把内容复制进工作区，使其自包含。`--id` 须匹配 `^[a-z0-9][a-z0-9_-]{0,63}$`，`--name` 仅展示用。
- **学习数据落点**：学习数据永不写入 `out/`。`default` 工作区沿用基础 `sidecarDir`（npm 安装为 `$DSH_HOME/math-lecture/sidecar`，源码为仓库 `data/sidecar/`），因此旧安装的进度、书签、错题等**无需迁移**即可继续读取；其他工作区落 `<sidecarDir>/workspaces/<id>/`（含 `backup/` 与 `timeline/`），互不可见。当前活动工作区记录在 `<sidecarDir>/active-workspace.json`，只在成功切换后写入。
- **本地存储**：内容/讲次相关的 6 个 localStorage 键（最近讲次、页签、三类筛选、识别目录）按工作区写到 `mlp.panel.ws.<id>.*`；`default` 在 scoped 值缺失时回退读取旧的无前缀值，之后只写 scoped 键。主题、风格、侧栏等全局界面偏好仍共享。
- **旧 default 兼容**：旧版平铺产物（`out/data/manifest.json` + 根级 `out/<文件>.html`、没有 `workspace.json`）会被识别为合成的 legacy `default`，有效配置仍是基础五键；正文取件先找标准 `out/default/lectures/<outputFile>`，不存在时才只读回退旧平铺路径，两处都缺失才报 `math-lecture/not-found`。受管 `out/default` 与旧平铺产物同时存在时以受管工作区为准。
- **缺索引 / 未构建**：索引为空的受管工作区显示「未构建」，切过去后列表为空、状态栏显示「当前工作区没有可读讲次」，不再误报「正文加载中…」。若识别目录能识别到 N 讲原始文件而当前工作区可读索引为 0，目录、识别页与状态栏提示「已识别 N 讲原始文件，但当前工作区没有可读的已构建讲次」，请先在仓库根构建（`npm run build:all` 或 `build:workspace`）或切换到已构建工作区。目标工作区索引损坏时切换报错，原活动工作区保持不变。
- **导出**：`export.run` 写活动工作区的 `out/<id>/export/`（例如 `out/default/export/`），不改原讲义与 `data/`。活动工作区的 `meta.health.config`、识别默认目录（工作区 `workspace.json.sourceDir` 优先）与导出都跟随当前工作区。

## 配置

补丁只带一行 insert（id `math-lecture`），不写死目录键；五个配置键与 zod schema 对齐。`projectDir` 缺省按模块位置推导（源码/link 为仓库根，npm 安装为包目录），`outDir`/`contentDir`/`sidecarDir` 相对项目根。`outDir` 是工作区根（默认 `out`，受管工作区在其下 `<id>/`）；`contentDir` 是基础内容配置，受管工作区的实际内容目录为 `<outDir>/<id>/content`；`sidecarDir` 是基础学习数据目录，`default` 直接沿用，其他工作区在其 `workspaces/<id>/` 下。识别目录不是只看 config：面板 `localStorage` 的非空 `mlp.panel.dir`（按工作区隔离，用户在面板选择并保存的文件夹）优先并直接用于实际识别；没有非空 LS 覆盖时，受管工作区先取自身 `workspace.json.sourceDir`，否则回退 config 的 `lectureSourceDir`；两者皆空视为“未配置识别目录”；非空但无效的 LS 路径如实报“识别失败（指定目录不存在或路径无效）”，不静默回退 config；清空 LS 后恢复回退 config。个人讲义目录写在 profile 层配置，不落本包文件。

## 两半分工

- Host 半（`index.js` + `lib/` + `vendor/`）：经 `inject: ['typertGateway']` 接入 RPC，暴露 `ctx.remote.mathLecture` 命名空间——列讲次、跨讲查询、例题、错题汇总、sidecar 读写、数据文件夹识别，以及两个 UI 专用工作区 RPC `listWorkspaces()` / `switchWorkspace(id)`（不进入 82 条 AI 操作注册表与工具面）。渲染公式与汇总文档所需的 katex 资产在 `vendor/` 内，包外不依赖仓库布局。
- Client 半（`client.js`）：`dsh.client` 声明 `platform: web`、`immediately: false`、注入 `@deepseek-ai/dsh-client-ui-sidebar`；浏览器端经 `window.__ModuleLoader__.load` 单闭包装载，在 `sidebar.panellist` 与 `main` 槽位注册面板（主区为工作区外层壳，内含按工作区代际重建的面板实例）。正文按讲次取件后用 iframe 上屏，控件配色只用宿主 `--dsw-alias-*` 令牌。

## 许可

本项目采用 MIT 许可，详见 [LICENSE](LICENSE)。
