# 引擎化现状与暂停决定

本文件记录「把本仓从只服务高数讲义的面板，改成能承载第二学科的引擎」这件事做到了哪一步、为什么现在停、以及以后从哪里接。

> 2026-12-07 事实复核：行号与计数按当前树（HEAD `7b3f99a`；复核起点 `bf77dcd`，期间并行 ST-29 纯排版提交后移一笔，引用行号已按 `7b3f99a` 复跑）订正；「暂停引擎化」是用户决定，本次未改，只在前提变化处标注「已变化 / 已满足」，是否重新评估由用户决定。

## 意图是什么

目标是把学科相关的东西从引擎层挪到一处，让第二个学科只交一份描述符就能跑起来，不必改引擎层代码。学科相关的东西包括学科标识与显示名、讲义文件的识别规则、难度标签、汇总页标题模板、sidecar 的基础 kind 清单、风格包清单。

当前只有**一个学科实例**：数学（`id: 'math-lecture'`，`src/math/subject.mjs:11`）。仓里另有一份英语夹具描述符（`tests/engineering/tk169-english-subject.test.mjs:116-132` 的 `ENGLISH_SUBJECT`），它只在测试里用，不是生产实例。

## 做到哪了

按四档逐项列，共 34 个参数化点（其中 P27 已于 TK-66 闭合，单列在「未开始」节末）。**已完成**的部分是引擎化方向上真正落地的机制；**未开始**的部分连抽象都没有。

### 已完成（真实实现 1 项）

（34 点分档中只有 P5「`recognizeFolder` 的 `rules` 入参」算真实实现；下列 6 项是已落地的机制，不逐一计入 34 点。）

1. **描述符契约**：十组顶层字段的 zod 契约（`src/engine/node/subject.mjs:17-40`），覆盖 `id` / `displayName` / `chapters` / `recognition` / `labels` / `sourceDirDefault` / `digest` / `content` / `styles` / `sidecarKinds`。
2. **注册表与切换接口**：`registerSubject` / `getSubject` / `activeSubject` / `setActiveSubject` / `listSubjects`（`src/engine/node/subject.mjs:66` / `:78` / `:83` / `:87` / `:92`）。
3. **识别规则的参数化入口**：`recognizeFolder` 的 `rules` 入参（`src/shared/recognition.mjs:88`）。这是全仓唯一一处「换 rules 即换学科」且实测生效的通路。
4. **客户端构建期注入**：`tools/dev/build-client.mjs:202-217` 把描述符的 `id` 与 `displayName` 注入 client 单闭包，面板的 `PANEL_ID` / `NS` / 字典 `panel` 键由注入值派生（`src/plugin/math-lecture/src/contract/10-panel-contract.js:7`、`:8`、`:53`）。
5. **第二学科夹具测试**：`tests/engineering/tk169-english-subject.test.mjs`（233 行），判据是注册英语描述符前后 `git diff --stat src/engine/` 逐字不变。
6. **vendor 镜像自包含**：24 对镜像（`tools/dev/vendor-manifest.mjs:35-62`），`vendor:check` 本次复跑两处均 `pairs=24 ok=true`（2026-12-07）。

### 半实现（14 项：抽象在，但生产不走它）

| # | 参数化点 | 值从哪读 | 生产实际走什么 |
|---|---|---|---|
| P1 | 识别正则（文件名口径） | `src/math/subject.mjs:15` | `src/shared/constants.mjs:89` 引 `recognitionRulesOf()`，`:91-93` 派生 `LECTURE_FILE_RE`；根注册表空时回落 `src/engine/node/subject.mjs:50` |
| P2 | 识别正则（查询文本口径） | `src/math/subject.mjs:16` | `src/shared/constants.mjs:101` 的 `LECTURE_TEXT_RE`；回落 `src/engine/node/subject.mjs:51` |
| P3 | 标题前缀剥离式 | `src/math/subject.mjs:18` | `src/shared/constants.mjs:106-108` 的 `stripLecturePrefix`；回落 `src/engine/node/subject.mjs:53` |
| P4 | 数字词表键 | `src/math/subject.mjs:17` | `src/shared/recognition.mjs:32` 的默认参数 `words='cn'`；只有 `cn` 一张表 |
| P7 | 风格包清单 | `src/math/subject.mjs:24` | `src/template/styles/compose-css.mjs:63` 的 `activeSubject() \|\| fallbackSubject()`（生产走回落分支） |
| P9 | sidecar 基础 kind | `src/math/subject.mjs:25` | `src/plugin/math-lecture/lib/store.mjs:18-19` 的 `SIDECAR_KINDS` 展开 `MATH_SUBJECT.sidecarKinds`，不经注册表 |
| P10 | 面板 id | `src/math/subject.mjs:11` | `src/plugin/math-lecture/src/contract/10-panel-contract.js:7` 的注入值；`tools/dev/build-client.mjs:335` 的生产入口不传 `subject` |
| P11 | 命名空间 | 同 P10 | `10-panel-contract.js:8` |
| P12 | 客户端字典 panel 键 | `src/math/subject.mjs:12` | `10-panel-contract.js:53` |
| P13 | AI 总线业务错误前缀 | `src/math/subject.mjs:11` | `src/engine/node/ai-bus.mjs:37` 调 `subjectErrorPrefix()`：取活动描述符 id，注册表空时回落 `FALLBACK_SUBJECT.id`（两态同值，外部不可区分） |
| P15 | 汇总页标题模板 | `src/math/subject.mjs:22` | `src/plugin/math-lecture/lib/digest.mjs:427` 直连 `MATH_SUBJECT` |
| P16 | 汇总页描述模板 | `src/math/subject.mjs:22` | `src/plugin/math-lecture/lib/digest.mjs:436` 直连 `MATH_SUBJECT` |
| P17 | 汇总页学科名插值 | `src/math/subject.mjs:12` | `src/plugin/math-lecture/lib/digest.mjs:433`、`:442` 直连 `MATH_SUBJECT` |
| P34 | 客户端包源树选择 | `package.json:20` 的 `build:client`（`--src-root src/plugin/math-lecture/src`）；`build:client:legacy`（`package.json:21`）走 `tools/dev/build-client.mjs:304` 的默认旧树 | 生产 `build:client` 走新树；默认 `srcRoot = CLIENT_DIR`（`src/plugin/client/src`）只服务 legacy 回滚锚点 |

**P34 注**：生产 `build:client` 已走新树参数（`package.json:20`）；保留在「半实现」档是因为 `build-client.mjs:304` 的旧树默认与 `build:client:legacy`（`package.json:21`）仍是硬编码回滚锚点，不是第二学科通路。

### 仅命名（7 项：声明了字段，实际没有消费方或注入口零调用）

| # | 参数化点 | 声明处 | 实际情况 |
|---|---|---|---|
| P18 | 难度中文标签 | `src/math/subject.mjs:20` | `difficultyLabelsOf`（`src/engine/node/subject.mjs:121`）零消费方；`src/shared/constants.mjs:19` 的 `DIFFICULTY_LABEL` 是平行硬编码 |
| P22 | 操作 `subject` 标签 | `src/math/phase2-operations.mjs:45` | 76 条操作全为 `'*'`（当前树实测 76/76），`src/math/phase2-handlers.mjs:511` 的过滤恒真 |
| P23 | `meta.catalog` 的 subject 入参 | `src/math/phase2-operations.mjs:376` | 因 P22 全 `'*'`，该入参对结果无影响（过滤点 `src/math/phase2-handlers.mjs:511`） |
| P25 | 时间线 kind 词表 | `src/engine/node/timeline.mjs:370` | `options.kindOps` 注入口存在，唯一实例化点 `src/plugin/math-lecture/lib/store.mjs:447` 只传 `{ logger }` |
| P29 | 公式渲染器 | `src/math/subject.mjs:23` | 零消费方；实际由 `src/template/build/katex.mjs:7` 与 `src/template/build/build.mjs:16` 直连 import |
| P30 | 章表路径 | `src/math/subject.mjs:13` | 零消费方；实际硬编码于 `src/plugin/math-lecture/index.js:986`、`src/plugin/host/index.js:374`、`src/template/build/extract.mjs:489`、`src/template/build/build.mjs:391`、`src/template/verify/scripts/batch.mjs:168` 五处 |
| P31 | 源目录默认值 | `src/math/subject.mjs:21` | 零消费方；实际由 `src/plugin/math-lecture/index.js:49` 的 zod 默认值供值（host 回滚包同形默认在 `src/plugin/host/index.js:37`） |

### 未开始（11 项：连命名都没有的硬编码）

| # | 硬编码位置 | 缺什么 |
|---|---|---|
| P6 | `src/shared/recognition.mjs:98` | 识别缓存键漏 `rules`，同进程同目录先到先得 |
| P8 | `src/template/styles/compose-css.mjs:65` | `PACK_LABELS` 与 `styles.packs` 平行的一份硬编码 |
| P14 | `src/shared/errors.mjs:14` | RPC 业务错误前缀字面量，与 P13 并行且不联动 |
| P19 | `src/math/tool-definitions.mjs:222` 起 22 处 | 工具名字面量，无前缀拼接、无 `subject.id` 引用 |
| P20 | `src/plugin/math-lecture/index.js:1124`、`src/plugin/math-lecture/src/transport/40-bridge-rpc.js:343-345` | 远程命名空间 `mathLecture` 四处字面量 |
| P21 | `src/plugin/math-lecture/cordis.patch.yml:2-3` | 插件与补丁 id |
| P24 | `src/math/phase2-handlers.mjs:587-594` | `meta.health` 的 subjects 段硬编码单元素数组（`:590` id、`:591` displayName、`:592` sidecarKinds；displayName 仍为「高等数学」，与描述符「高数讲义」不一致；sidecarKinds 仍为旧六值，未随 `SIDECAR_KINDS` 八值更新） |
| P26 | `src/shared/recognition.mjs:150` | 讲次 key 格式 `l${n}` 与多处正则 / JSON pattern 无单源 |
| P28 | `src/template/build/extract.mjs:126-137` | 块类型前缀表硬编码，描述符 `content.blockTypes` 空声明 |
| P32 | `src/plugin/math-lecture/lib/digest.mjs:447`、`src/plugin/host/lib/digest.mjs:329` | 汇总页眉题两半各一份字面量 |
| P33 | `src/plugin/math-lecture/src/contract/10-panel-contract.js:59` | 查询框占位文案含数学讲义特有的例子 |

**P27 已闭合（1 项，原「未开始」档；不改变其余 33 点的分档）**：TK-66（W8，cac4f1d）已把块 id 模式收敛为 `src/shared/constants.mjs:38-39` 的 `BLOCK_ID_PATTERN` / `BLOCK_ID_PATTERN_SOURCE` 成对导出；5 个活跃 JS 位点（`src/plugin/math-lecture/lib/store.mjs:31`、`:323`，`src/math/operations.mjs:76`、`src/math/phase2-operations.mjs:23`、`src/math/phase3-operations.mjs:30`）等值引用，`tests/host/tk214-block-id-single-source.test.mjs` 锁 9 处取值相等与 3 份 JSON schema 逐字一致。原「`store.mjs:25` 六处重复」不再成立。分档计数：真实实现 1 + 半实现 14 + 仅命名 7 + 未开始 11 + 已闭合 1 = 34。

## 通用通路有没有被第二学科真实走过

**生产通路从未走过（第二学科）。** 三个 root 消费方都不 import 学科实例：`src/shared/constants.mjs:89`、`src/shared/recognition.mjs:9`、`src/template/styles/compose-css.mjs:62` 各自从 `src/engine/node/subject.mjs` 取 `recognitionRulesOf` / `activeSubject`；在这些 root 模块被使用的 build/host 生产进程里，根注册表没有第二学科注册，取值落 `FALLBACK_SUBJECT`（`src/engine/node/subject.mjs:45-61`）。宿主运行时消费的是 `vendor/` 同源副本（下段），两态取值逐字段相等，外部不可区分。

只有 `recognizeFolder` 的 `rules` 入参在测试里被英语 rules 真实走通（`src/shared/recognition.mjs:88`，`tests/engineering/tk169-subject.test.mjs:117-136` 与 `tests/engineering/tk169-english-subject.test.mjs:134-159`）。

**回落值把这件事盖住了。** `FALLBACK_SUBJECT` 与数学描述符逐字段相等，`tests/engineering/tk169-subject.test.mjs:87-93` 就是这样断言的，所以从外部无法观测走的是回落分支还是描述符分支——两态取值完全相同。

**切换学科在生产里没有可达通路。** 两个注册表实例互相隔离：`src/engine/node/subject.mjs` 与 `src/plugin/math-lecture/vendor/engine/node/subject.mjs` 各有自己的 `registry` 与 `activeId`。在仓库根调 `setActiveSubject('english-lecture')` 只改根那份，而生产消费方（`src/plugin/math-lecture/index.js:24`、`lib/digest.mjs:20`、`lib/store.mjs:12`）import 的全是 vendor 侧那份，所以根侧切换对生产零影响。生产中既没有配置项也没有代码路径能让 vendor 侧注册第二学科。

## 为什么现在停

**本轮决定暂不进一步引擎化。** 理由有三条。

第一，**写作时点的首要理由是三条 P0 尚未修好**：AI 操作面在生产形态下大面积失效——当时 `MathLectureService` 只有 `async readSidecar` / `async writeSidecar`，而 phase2/phase3 的 handler 按同步读法取 `.entries` / `.revision`，并调用 service 上不存在的 `readIndex` / `readContent`；这处契约错配让六个读操作抛 `gateway/internal`、七个操作输出带 `undefined` 字段、单步写操作在带顶层 `expectedRevision` 时整份覆写 sidecar。**2026-12-07 现状：该前提已变化**——TK-4/TK-5/TK-11（W1，68e8845）已修复：handler 34 处读点直调 `service.store.read*`，三处 thenable 护栏；service 现有 `listLectures`（`src/plugin/math-lecture/index.js:1167`）、`readLecture`（`:1175`）、`readBlock`（`:1194`）、`query`（`:1213`）等读方法，`readSidecar` / `writeSidecar` 在 `:1275` / `:1284`。修复与数据保全由 `tests/host/tk168-phase2-operations.test.mjs` 与 `tests/host/tk169-phase3-ops.test.mjs` 覆盖（修前红、修后绿）。决定本身未变，是否重新评估由用户决定。

第二，单学科下继续抽象属于过早。上面「未开始」的硬编码清单里，工具名前缀与远程命名空间是唯二会被第二学科真正改到的地方，而它们当前连一处第二实例都没有；在只有数学一个实例时把它们抽成接口，改完仍只有一份实现，却多出一层间接。

第三，**写作时点**面板改造成本高：`usePanelComposition` 函数体 1828 行、`panel` 状态对象 161 个字段，阶段二的重构被视为 L 级工作量；引擎化的接线改动要落在这套结构上，先把面板拆开再接线更省事。**2026-12-07 现状：该前提已变化**——TK-21（W7，e831f7d）已把函数体分解为五域壳（`src/plugin/math-lecture/src/panel/140-composition.js:184-253`，70 行）；`panel` 运行时键 292（字面量 161 + 六 hook 追加 144 + 1 处直接赋值 − 14 处重写；D-44，`tests/client/tk022-panel-key-contract.test.mjs` 锁定）。决定本身未变，是否重新评估由用户决定。

## 以后从哪接

### 复活条件

出现下列任一信号时重新评估：

- 出现第二个真实学科的内容仓，并且需要产出独立的 client bundle 与工具面（不只是测试夹具）。
- 三条 P0 修好，AI 操作面的读写契约固定下来（`writeEnvelope` 加了信封字段断言）。**〔2026-12-07：已满足——W1（TK-4/TK-5/TK-11，68e8845）；`writeEnvelope` 的实际落地形态是 `expectedRevision` kind 校验 + thenable 护栏（phase2 `:27-33` syncEnvelope / `:113-118` expectedRevision；phase3 `:19-26` / `:28-33`），读写契约由 tk168/tk169 用例锁定。〕**
- 面板侧阶段二重构落地，`panel` 有了显式契约。**〔2026-12-07：已满足——W7（TK-21 e831f7d / TK-22 ad3a122；`tests/client/tk022-panel-key-contract.test.mjs` 锁 292 键）。〕**
- 有外部需求要求同一份内容同时服务两个学科面板。

按本节「出现任一信号时重新评估」的口径，第 2、3 条的事实前提已满足（第 1、4 条未触发）；**但「暂停引擎化」这一决定是否改变仍由用户决定，本文件不自行宣布恢复。**

### 已预留接入点

逐条列出，每条都是当前代码里已经存在的参数化位置（第 5 条记录已删除的旧入口，保留序号以对齐原清单）：

1. `src/engine/node/subject.mjs:17-40` — 描述符 zod 契约，新增字段从这里加。
2. `src/engine/node/subject.mjs:63-94` — 注册表与切换接口。
3. `src/engine/node/subject.mjs:97` / `:101` / `:105` — `derivePanelId` / `deriveNamespace` / `deriveErrorPrefix` 三个派生式。
4. `src/math/subject.mjs:10-26` — 数学学科实例，第二学科照这份写。
5. **原 `mathPanelId()` / `mathNamespace()` 已于 TK-27（W10，319d023）删除（全仓零引用）；Node 侧派生入口改为 `src/engine/node/subject.mjs:97` / `:101` 的 `derivePanelId` / `deriveNamespace`（见上一条）。`src/math/subject.mjs:28-32` 只留删除说明。**
6. `src/shared/recognition.mjs:88` — `recognizeFolder` 的 `rules` 入参。
7. `src/shared/recognition.mjs:13-21` — 数字词表按语言键组织，`numberWordsOf` 按描述符的 `numberWords` 选表。
8. `src/shared/constants.mjs:83-108` — 讲次识别与标题剥离按描述符派生。
9. `src/template/styles/compose-css.mjs:62-63` — 风格包清单按描述符取值。
10. `tools/dev/build-client.mjs:202-217` — 客户端构建期注入 `id` 与 `displayName`。
11. `tools/dev/build-client.mjs:308` — `buildClientSource` 的 `subject` 覆盖参数。
12. `src/plugin/math-lecture/src/contract/10-panel-contract.js:6` — 客户端 `SUBJECT` 注入占位。
13. `src/plugin/math-lecture/src/contract/10-panel-contract.js:7` / `:8` / `:53` — `PANEL_ID` / `NS` / 字典 `panel` 键的派生处。
14. `src/plugin/math-lecture/lib/store.mjs:18-19` — sidecar 基础 kind 由描述符展开。
15. `src/plugin/math-lecture/lib/digest.mjs:427` / `:436` — 汇总页标题与描述模板取自描述符。
16. `src/engine/node/timeline.mjs:370` — 时间线 kind 词表的 `kindOps` 注入口（当前零调用方）。
17. `src/math/phase2-operations.mjs:45` / `:376` — 操作的 `subject` 标签与 `meta.catalog` 的 subject 入参。
18. `tools/dev/vendor-manifest.mjs:53-54` — 两条 subject 配对（`src/engine/node/subject.mjs` 与 `src/math/subject.mjs`）。

## 本文件没查证的事

下列几点是**写作时点（只读审计阶段）**未查证的清单；2026-12-07 的复核状态逐条附后，仍未复核的结论不要按已核实使用：

- **全量测试当前是否通过**：写作时门禁禁止跑 `npm test` / `lint` / `typecheck`，`tk169-*` 两个测试文件是否全绿未核实。**2026-12-07 复核：P3 终局门禁在 HEAD `bf77dcd`（ST-29 前）已全绿——`npm test` 1008/1008（0 fail / 0 skip）、`typecheck` 324/324、`lint` 0 error 4 warn；本次另定向复跑 `tk169-subject` + `tk169-english-subject` 19/19 pass（`7b3f99a`）。**
- **运行中宿主的 `meta.health` / `meta.catalog` 实际返回**：`meta.health` 的 subjects 段结论基于静态代码，未经运行中宿主验证。**2026-12-07 复核：仍未做运行中宿主实测，本条结论继续按静态代码口径使用。**
- **浏览器内 client bundle 的实际面板 id**：面板 id 与命名空间的结论基于构建产物文本与测试断言，未启动浏览器验证。**2026-12-07 复核：`tk169` 的客户端 bundle 注入用例已绿（`buildClientSource` 英语夹具注入并断言派生面），仍无浏览器内实测。**
- **`src/plugin/host` 与 `src/plugin/client` 是否仍被实际装载**：两包各有 `cordis.patch.yml`，`package.json` 有 `build:client:legacy`；主链已迁到单包双半，旧两包作回滚锚点保留——这是静态推断，未在运行中宿主上确认。**2026-12-07 复核：主链脚本为 `build:client`（`package.json:20`，`--src-root src/plugin/math-lecture/src`），`build:client:legacy` 在 `package.json:21`；运行中装载状态仍未确认。**
- **`docs/` 与 `tools/dev/` 的文件计数漂移成因**：未查 git 历史（仓库只有一条提交，无法比对），只登记漂移事实。**2026-12-07 复核：仓库现有 92 笔提交（基线 `9736a18` 起 91 笔，HEAD `7b3f99a`），git 历史可查；「只有一条提交」的前提已失效。漂移成因可用 `git log -- docs/ tools/dev/` 追溯，本次未展开。**
