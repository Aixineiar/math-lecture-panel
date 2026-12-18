# 多工作区架构设计（workspaces design v1）

> 状态：已实施并完成集成验收（2026-12-18；构建器 / Host / Client 三线已合入，集成结果见 §8）
>
> 范围：`math-lecture-panel` 多讲义工作区、活动工作区切换、学习数据隔离，以及既有的“根 out 缺失 / 正文加载中 / HTML 平铺与 out/lectures 不一致”缺陷修复。
>
> 约束：§0–§7 是实施前的契约与问题真因记录（行号是改造前快照）；实现与验收以当前工作树和 §8 为准。

---

## 0. 问题真因（已核实）

1. **本地 link 模式索引为 0**
   - `src/plugin/math-lecture/index.js:47-59`：源码/link 形态取 `projectDir = REPO_ROOT`、`outDir = 'out'`、`contentDir = 'src/content'`、`sidecarDir = 'data/sidecar'`。
   - 仓库根 `out/` 当前不存在（`.gitignore` 也忽略根 `out/`）。
   - `Store`（`src/plugin/math-lecture/lib/store.mjs:483-490`）解析出 `dataDir = <projectDir>/out/data`；`readIndex()`（`:586-588`）在 `manifest.json` 不存在时直接返回 `{lectures: [], chapters: []}`，不报错，所以界面得到 0 讲。
2. **构建产物路径不一致**
   - `tools/dev/build-all.mjs:11-28`、`tools/dev/sync-npm-bundle.mjs:35-54` 用 `--out out` 调 `build.mjs`。
   - `build.mjs:199-224` 把 `--out` 当**直接写 HTML 的目录**：文件落 `out/<文件名>`、清单落 `out/data/`。
   - `readLectureDocument`（`index.js:1126-1150`，`:1130`）固定读 `outDir/lectures/<outputFile>`；包内 `src/plugin/math-lecture/out/` 正是平铺布局。`batch.mjs` 传的是 `--out out/lectures`，所以批量链能工作，单讲/all/sync 链不能。
3. **UI “识别 15 讲”但“正文加载中”**
   - `listLectures()`（`index.js:1283-1297`）同时返回两个独立来源：`index`（构建索引）与 `recognition`（对 `lectureSourceDir` 的目录识别）。索引可以为空而识别仍有 15 讲。
   - `statusTextOf`（`src/plugin/math-lecture/src/panel/141-panel-shell-shared.js:69-102`，`:74`）在任何 `ready=false` 时恒输出“正文加载中…”，即使根本没有打开讲次。
   - `BookTocList`（`src/plugin/math-lecture/src/views/70-digest.js:398-407`）空态只说“先识别数据文件夹”；识别视图（`views/95-search-reader.js:169`）单独显示“识别 N 讲 / M 章”。三者叠加形成假象。
4. **旧 npm 包平铺产物同样不可读**：包内 `out/data/manifest.json` 存在，但 HTML 在 `out/<文件>`；只补建索引不够，需统一新布局并给旧平铺产物留只读回退。

---

## 1. 路径统一契约（build / read 的单一约定）

### 1.1 不改 `build.mjs` 的 CLI 语义

- `--out <dir>`：**本讲 HTML 文件的直接落盘目录**（原样不变）。
- `--manifest-dir <dir>`：`manifest-l<N>.json`、`missing-figures-l<N>.json`、合并后的 `manifest.json` 的直接落盘目录（原样不变；缺省仍是 `<repoRoot>/out/data`）。
- 保留缺省的原因：`tests/verify/tk15-verify-default-missing.test.mjs`、`tests/verify/g15-tk106-batch-verify-summary.test.mjs`、`tests/verify/tk51-tree-alignment.test.mjs`、`tests/engineering/tk44-script-defaults.test.mjs`、`tests/styles/README.md` 都依赖 `build:dual --out out/samples` 直接产 `out/samples/<文件>`，以及缺省 manifest 落 `<repoRoot>/out/data`。**首波不要改 `build.mjs` 的参数含义或默认值。**

### 1.2 统一放在“工作区布局层”

由新工作区构建器（唯一生产入口）统一传参：

```
build.mjs --dual \
  --content <workspaceDir>/content/l<N> \
  --out <workspaceDir>/lectures \
  --manifest-dir <workspaceDir>/data
```

标准工作区目录（`workspaceDir = <outRoot>/<id>`，`outRoot = path.resolve(projectDir, config.outDir)`，默认即仓库根 `out/`）：

```
<outRoot>/<id>/
  workspace.json
  lectures/<outputFile>.html
  data/manifest.json
  data/manifest-l<N>.json
  data/missing-figures-l<N>.json
  data/missing-figures.json          （若以后聚合）
  content/l<N>/content.json
  export/...                          （export.run 运行时产物）
```

- 每条 `manifest.json` 的 `outputFile` 仍是纯文件名；Location 固定为 `<workspaceDir>/lectures/<outputFile>`。
- Host 的 `Store.outDir` 必须等于 `<workspaceDir>`（不是 `<workspaceDir>/lectures`）。这样 `Store.dataDir = outDir/data`、取件读 `outDir/lectures`、`export.run` 写 `config.outDir/export` 全部自然对齐。
- 工作区构建统一 `--dual`：Host 取件契约本来就是“双风格单文件”（`index.js:1315-1318`、`readLectureDocument`）。

### 1.3 `readLectureDocument` 的兼容修改（`index.js:1126-1150`）

1. 先按标准路径找：`resolveInside(path.join(store.outDir, 'lectures'), entry.outputFile)`。
2. 若不存在，再按旧平铺布局找：`resolveInside(store.outDir, entry.outputFile)`（旧 `build:all` / 旧 npm 包产物）。
3. 两个候选都必须通过既有 `resolveInside` 与 `outputFile` 不含路径分隔符的限制，不放松 TK-84 安全边界。
4. 缓存 stamp 建议包含实际命中路径：`resolvedPath + ':' + mtimeMs + ':' + size`，防止未来共享缓存时同 key 同 size 串内容；缓存 key 保持 `key`（`tk88` 断言 `cache.map.has('l1')`）。
5. 两处都不存在仍抛 `RemoteError('math-lecture/not-found')`；消息只列相对候选位置（如 `lectures/<file>` / `<file>`），不泄露绝对路径。

### 1.4 各入口的保留边界

- `build:dual`（`--out out/samples`）：保留为独立样张构建，**不是 Host 读取的产物**。
- `verify` 默认值、`batch.mjs`（`--out out/lectures`、`--manifest-dir out/data/.batch-lN`）：保留旧仓库根批量验证链，不动其路径与测试。
- `build:all`、`bundle:sync`：改为走新工作区构建器（见 §2.4）。

---

## 2. 工作区构建器、id/name 与脚本演进

### 2.1 新构建器

新增 `tools/dev/build-workspace.mjs`；共享逻辑放 `tools/dev/lib/workspace-build.mjs`（供 build-all / sync 复用）。调用形态：

```
node tools/dev/build-workspace.mjs --id <id> [--name <显示名>] \
     (--content <已抽取内容目录> | --source <原始 HTML 目录>) [--out out]
```

- `--id` 必填，规则：`^[a-z0-9][a-z0-9_-]{0,63}$`（小写安全 slug；禁止路径分隔符、空格、`.` 开头）。不合法在任何写盘之前失败。
- `--name` 可选，默认 `id`；只写入 `workspace.json` 作展示，**永不参与路径拼接**。
- `--out` 默认 `out`（相对仓库根）。
- `--content` 与 `--source` 二选一，必须给一个。

模式行为：

- **`--content <dir>`**：`<dir>/lN/content.json` 为输入（默认 15 讲走此模式）。构建器把内容复制到 `<ws>/content`，使工作区自包含；后续重建不依赖 `src/content`。
- **`--source <原始 HTML 目录>`**：用 `recognizeFolder(sourceDir, schema/chapters.json)`（`src/shared/recognition.mjs`）得到 `{number, key, file}` 列表；0 个识别结果或识别报错直接失败；逐讲：
  `extract.mjs --source <源文件> --out <stage>/content --lecture N`
  再逐讲调用 `build.mjs --dual --content <stage>/content/lN --out <stage>/lectures --manifest-dir <stage>/data`。
  不修改源目录，不写 `src/content`。

### 2.2 暂存构建与不删保证

1. 在 `outRoot/.staging-<id>-<pid>-<stamp>/` 下生成 `content/`、`lectures/`、`data/`（与 `outRoot` 同卷，便于 rename；点开头名称不会被 Host 当作工作区）。
2. 全部成功后，只替换 `<ws>/lectures`、`<ws>/data`、`<ws>/content` 三个已知生成目录；最后原子写 `<ws>/workspace.json`。
3. **绝不 `rmSync(<ws>)` 或 `rmSync(outRoot)`**；失败只清理 staging；不触及 `<ws>/sidecar`、项目 `data/sidecar`、`$DSH_HOME` 下任何数据。
4. 旧的其他工作区保留；构建器不接受 sidecar 路径参数。

### 2.3 `workspace.json` 元数据（建议 schema）

```json
{
  "schemaVersion": "1.0.0",
  "id": "gaoshu",
  "name": "高数 15 讲",
  "sourceDir": "D:\\path\\原始HTML 或 null",
  "lectureKeys": ["l1", "l2", "..."],
  "createdAt": "2026-12-18T00:00:00.000Z",
  "updatedAt": "2026-12-18T00:00:00.000Z",
  "generator": "math-lecture-panel/workspace-builder"
}
```

- Host 发现只依赖：目录名 `id`、`name`、可选 `sourceDir`；其余字段容错忽略。
- `workspace.json` 的 `id` 应与目录名一致；不一致时按无效工作区处理（记日志并跳过），以目录名作准。
- `sourceDir` 建议写绝对路径（可解析），只在识别默认目录时使用；不用于任何产物或学习数据的读取路径。
- 重复构建同一 id：保留原 `createdAt`（如可读），更新 `updatedAt/name/sourceDir/lectureKeys`。

### 2.4 npm scripts 演进

- `build:all`：改为 `build-workspace --id default --name "高数讲义" --content src/content --out out`。只生成/更新 `out/default`，**不再清空整个根 `out`**、不再写根平铺 HTML；其他工作区保留。
- `bundle:sync`：仍复制 `content/`、`schema/`、`LICENSE` 进 `src/plugin/math-lecture`；只重置发布产物目录 `src/plugin/math-lecture/out`（静态发布物，不含用户数据），再以 `src/plugin/math-lecture/content` 为输入构建包内 `out/default`（dual）。不再把包内 out 写成平铺根 HTML。
- 可新增 `"build:workspace": "node tools/dev/build-workspace.mjs"` 供手工构建任意工作区。
- `build:dual`、`verify`、`batch` 保持原样（旧仓库根验证链）。
- 文档同步：`README.md:55-141` 关于默认 `out/`、构建命令、数据路径、已知限制的表述；`src/template/build/README.md` 增加“工作区布局”一节；包内 `docs/DETAIL*.md` 中涉及 out 布局的声明按需更新。

---

## 3. Host 设计

### 3.1 新模块 `src/plugin/math-lecture/lib/workspaces.mjs`

纯 Node（无新依赖），建议导出：

```js
export const WORKSPACE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const WORKSPACE_META_FILE = 'workspace.json';
export const ACTIVE_FILE = 'active-workspace.json';

export function discoverWorkspaces(baseConfig); // → {buildRoot, baseSidecarDir, workspaces, activeId}
export function effectiveConfigFor(descriptor, baseConfig); // → 有效五键配置
export function readActiveWorkspaceId(baseSidecarDir); // → string | null（容错）
export function writeActiveWorkspaceId(baseSidecarDir, id); // atomicWrite
export function workspaceSnapshot(baseConfig); // listWorkspaces 返回体
```

发现规则：

- `buildRoot = path.resolve(projectDir, outDir)`，`baseSidecarDir = path.resolve(projectDir, sidecarDir)`。
- **受管工作区**：`buildRoot` 的直接子目录中，目录名符合 `WORKSPACE_ID_RE` 且存在合法 `workspace.json` 的目录。`built = fs.existsSync(<dir>/data/manifest.json)`；`lectureCount` 从索引安全读取（读失败按 0，不让单个坏工作区拖垮列表）。`dir` 为绝对路径内部字段，不直接返回。
- **legacy 合成 default**：若 `buildRoot/data/manifest.json` 存在，且没有受管 `id='default'`，加入合成
  `{ id:'default', name:'默认工作区', legacy:true, dir:buildRoot, sourceDir:null }`，有效配置直接用基础五键。
- **全空兜底**：若没有任何受管工作区且 legacy 索引不存在，也返回一个未构建的合成 default（`built:false`，配置用基础五键），保证 `apply` 在“根 out 不存在”时正常启动（测试环境/旧安装）。
- 排序：`default` 优先，其余按 `id` 升序。
- 活动指针：`<baseSidecarDir>/active-workspace.json`，内容
  `{"schemaVersion":"1.0.0","activeId":"default","updatedAt":"ISO"}`。
  读取容错：坏 JSON/缺文件 → `null`；在列表快照中若指针 id 不存在则回落 `default` 或第一个；空列表时 `activeId=''`。
- 写入用 `vendor/shared/atomic-write.mjs` 的 `atomicWrite`；只在成功切换后写；写失败只记录日志，不回转内存状态。

### 3.2 新 RPC：名称、参数、返回

为**不触碰已冻结的 82 条操作注册表**（`src/math/operations.mjs`、`panelRemoteMethods()`；大量硬编码 13/21/70/82 断言及工具台账），新增两个“UI 专用工作区 RPC”，**不进入 `ALL_MATH_LECTURE_OPERATION_SPECS`，不进入 AI 工具面**。

Host `MathLectureService` 增加方法：

```ts
async listWorkspaces(): Promise<WorkspaceSnapshot>
async switchWorkspace(id: string): Promise<WorkspaceSnapshot>   // 形参名必须叫 id（网关从源码读形参名）
```

在 `index.js` 模块层、现有 `for (const op of ...list())` 循环之外手工登记：

```js
markRemote(MathLectureService.prototype, 'listWorkspaces', 'listWorkspaces');
markRemote(MathLectureService.prototype, 'switchWorkspace', 'switchWorkspace');
```

保留原 `for (const op of \w+.list())` 与 `markRemote(MathLectureService.prototype, op.rpcName, op.rpcName)` 字面形态（`w19-ai-tools.test.mjs:155-164` 静态门禁）。

返回类型（两者同形）：

```ts
type WorkspaceInfo = {
  id: string;            // slug
  name: string;
  built: boolean;        // <dir>/data/manifest.json 存在
  lectureCount: number;  // 从索引安全读取，读不到为 0
  legacy: boolean;       // true 仅合成旧布局 default
};
type WorkspaceSnapshot = {
  activeId: string;                  // 无任何工作区时 ''
  workspaces: WorkspaceInfo[];       // default 优先，其余 id 升序
};
```

返回示例：

```json
{
  "activeId": "default",
  "workspaces": [
    { "id": "default", "name": "高数讲义", "built": true, "lectureCount": 15, "legacy": false },
    { "id": "linear-algebra", "name": "线代强化", "built": true, "lectureCount": 8, "legacy": false }
  ]
}
```

行为契约：

- `listWorkspaces()`：现发现 + 活动指针校验后的快照；不写盘。
- `switchWorkspace(id)`：
  - `id` 非字符串 / 空串 / 纯空白 → `RemoteError` 码 `math-lecture/bad-request`；
  - `id` 不在当前发现列表 → `RemoteError` 码 `math-lecture/not-found`，details `{ id }`；
  - 与当前活动 id 相同 → 幂等返回当前快照，不重建缓存；
  - 目标索引损坏（新建 Store 后 `readIndex()` 抛错）→ 经 `runStore`/`mapStoreError` 映射，原活动状态保持不变；
  - 成功 → 完成 §3.4 的切换，写活动指针，返回新快照。
- `listLectures()` **输出与现有字段完全不变**（自动跟随活动 `store/config`）。原因：`tests/engineering/w19-ai-tools.test.mjs`、`tests/engineering/st55-payload-single-copy.test.mjs` 等手工 `Object.create(MathLectureService.prototype)` 只注入 `config/store` 的夹具仍要工作。

### 3.3 Client 侧 RPC 表（与 Host 对应）

`src/plugin/math-lecture/src/transport/40-bridge-rpc.js`：

- `build-client.mjs:271-279` 会用 `panelRemoteMethods()` **整块覆盖** `REMOTE_METHODS`；所以两新方法不能写进该块。在其**外面**加：

  ```js
  const WORKSPACE_REMOTE_METHODS = { listWorkspaces: [], switchWorkspace: ['id'] };
  ```

- `MATH_LECTURE_REMOTE.descriptors` 改为由 `REMOTE_METHODS` 与 `WORKSPACE_REMOTE_METHODS` 合并生成（id 仍 `@local/math-lecture-panel#mathLecture/<method>`，`service/namespace = 'mathLecture'`，parameters 用 `remoteParameter(name)`）。
- `createApi` 增加：
  ```js
  listWorkspaces: () => call('listWorkspaces'),
  switchWorkspace: (id) => call('switchWorkspace', id),
  ```
- `w20-panel-api-call-shape` 只扫 `api.call('X', ...)`，不扫直接方法调用；外层用 `api.listWorkspaces()`/`api.switchWorkspace(id)` 即可。
- 由此 `REMOTE_METHODS` 原表、`panelRemoteMethods()`、82/70/13/8 等计数、`tool-token-ledger.md` 全部保持原状；需另加独立测试覆盖两个 UI RPC。

### 3.4 Service 字段与配置切换

`MathLectureService` 保留所有现有字段名（handler 零改）：

| 字段 | 含义 |
|---|---|
| `this.baseConfig` | `parseConfig` 结果，永不修改 |
| `this.config` | **当前活动工作区有效配置**（`meta.health`、`export.run`、`recognizeFolder` 自动跟随） |
| `this.store` | 活动工作区的 `Store` 实例 |
| `this.lectureFileCache` | 活动工作区 `LectureFileCache` 实例 |
| `this.digestCache` | 活动工作区 `DigestCache` 实例 |
| `this.intentQueue` | 活动工作区 `IntentQueue` 实例 |
| `this.operationBus` / `this.bus` | 同一对象；随工作区重建 |
| `this.chapters` | `loadChapters(projectDir)`，项目级，跨区不变 |
| `this.editOpSchema` | `EDIT_OP_SCHEMA`，不变 |
| `this.phase2StateSeq` / `phase2StateSnapshot` / `phase2UndoStacks` / `phase3EditStacks` | 现有惰性槽，切区时清回 `undefined` |
| `this.activeWorkspace` | `{ id, name, legacy, dir, sourceDir, built }`（如有需要） |
| `this.workspaceManager` | `{ baseSidecarDir, buildRoot, list(), resolve(id) }` 或等价（名可微调，一次定死） |

`this.config` 有效值规则（`projectDir` 始终不变；chapters 仍取 `projectDir/schema/chapters.json`）：

- **legacy 合成 default**：五键原样（`outDir='out'`、`contentDir='src/content'`、`sidecarDir='data/sidecar'`；npm 安装保持包内/DSH_HOME 默认）。
- **受管工作区 `<id>`**：
  - `outDir = path.relative(projectDir, <outRoot>/<id>)`（如 `out/default`）
  - `contentDir = path.join(outDir, 'content')`（如 `out/default/content`）
  - `lectureSourceDir = workspace.sourceDir || baseConfig.lectureSourceDir`
  - `sidecarDir = id === 'default' ? baseConfig.sidecarDir : path.join(baseResolvedSidecarDir, 'workspaces', id)`
  - `projectDir = baseConfig.projectDir`

自动效果：

- `Store` 得到 `outDir`、`dataDir=<ws>/data`、`contentDir=<ws>/content`、`sidecarDir` 按 id 分叉。
- `export.run`（`src/math/phase3-handlers.mjs:1634-1710`）写 `<ws>/export`，返回 `outputFile` 相对 `projectDir`（如 `out/default/export/l1.html`）。
- `recognizeFolder()`（`index.js:1441-1446`）默认目录跟随活动工作区 `sourceDir`；`meta.health` 暴露活动有效配置。
- `loadChapters(projectDir)` 仍读项目 `schema/chapters.json`，不随工作区变化。

> 手工构造 service 的旧夹具没有 `activeWorkspace/workspaceManager`。新 RPC 才使用它们；`listLectures`、`readLectureDocument`、handlers 不依赖这些新字段。新方法内部可 `ensureWorkspaceState()` 懒建，以兼容旧夹具。

### 3.5 `switchWorkspace` 原子切换与缓存/状态清点

顺序（全部在一个同步事件循环段内完成；先构造后提交）：

1. 重新 `discoverWorkspaces`，定位目标；算 `nextConfig = effectiveConfigFor(...)`。
2. 新建 `Store(nextConfig, { logger })` 并调用 `readIndex()` 探测（未构建返回空；损坏则失败、原状态不动）。
3. 新建 `DigestCache`、`LectureFileCache`、`IntentQueue`。
4. **重建 handlers 与 bus**（因为 handlers 闭包捕获 `intentQueue`）：
   - `createPhase2Handlers(this, { intentQueue: nextQueue })`（该工厂会写 `service.intentQueue = nextQueue`）
   - `createPhase3Handlers(this, { intentQueue: nextQueue })`
   - `createNxHandlers(this)`
   - `createMathLectureOperations(this, { ...handlers })`；赋给 `operationBus` 与 `bus`。
   - 仍用同一个 `this` 对象：已注册的 Agent 工具经 `service.operationBus.dispatch` 动态取新 bus；远程非 legacy 方法也经 `this.operationBus.dispatch` 动态生效。
5. 同一 tick 赋值：`config`、`store`、`digestCache`、`lectureFileCache`、`intentQueue`、`operationBus`、`bus`、`activeWorkspace`。
6. 清空瞬态：
   - `delete this.phase2UndoStacks; delete this.phase3EditStacks; delete this.phase2StateSeq; delete this.phase2StateSnapshot;`
   - 模块级 WeakMap 按 service 实例键、不会自动失效的两个状态必须显式删除：
     - `src/math/phase2-handlers.mjs:294` `dataBatchIdempotencyStates`（`data.batch` 10 分钟/256 条幂等重放缓存）
     - `src/math/phase3-handlers.mjs:1381` `quizStates`（quiz 会话/历史）
     - 建议在各自源文件导出 `resetPhase2EphemeralState(service)` / `resetPhase3EphemeralState(service)`（内部 `weakmap.delete(service)`），`index.js` 从 `./vendor/math/...` 调用；改 `src/math` 后必须 `npm run vendor:sync`（`vendor:check`/`tk27` 会检查 25 对镜像）。
7. `oldIntentQueue.dispose()`（`src/engine/node/intent-queue.mjs:250-265`）：挂起的长轮询以空页 resolve，不把旧事件带进新工作区；随后 GC。
8. 写 `active-workspace.json`（失败只告警，不回滚内存切换）。

#### 缓存失效清单（必须逐项对照）

| 状态 | 归属 | 切换时处理 |
|---|---|---|
| `DigestCache`（`index.js:201-245`） | service | **新实例**，禁止原地 `.clear()` |
| `LectureFileCache`（`index.js:1088-1121`） | service | **新实例** |
| `Store._readCache` / `_dataVersion` / `_indexGeneratedAt` | store | 新 Store 自动全新 |
| `Store.timelineStore` / `timelineMiddleware` / `timelineWarnings` | store | 新 Store 自动随新 sidecarDir |
| `queryCache` / `fulltextCache`（`lib/query.mjs:39,204`） | 模块 WeakMap，按 **Store 实例** 键 | 新 Store → 自动失效，无需清 |
| `markTextModels`（`src/math/phase3-handlers.mjs:160`） | 模块 WeakMap，按 content 对象键 | 新 Store 读出新对象 → 自动失效 |
| `dataBatchIdempotencyStates`（`phase2-handlers.mjs:294`） | 模块 WeakMap，按 **service** 键 | 必须 `delete(service)`（reset 导出） |
| `quizStates`（`phase3-handlers.mjs:1381`） | 模块 WeakMap，按 **service** 键 | 必须 `delete(service)`（reset 导出） |
| `recognitionCache`（`shared/recognition.mjs:53`） | 模块 Map，按目录+mtime | 与工作区数据无关，不清 |
| `this.phase2StateSeq` / `phase2StateSnapshot` | service 惰性槽 | `delete` |
| `this.phase2UndoStacks` / `phase3EditStacks` | service 惰性槽 Map | `delete`（撤销/编辑栈绝不跨区） |
| `this.intentQueue` | service | 新实例并 dispose 旧实例 |
| `this.operationBus` / `this.bus` | service | 用新 handlers + 新 queue 重建 |
| `this.chapters` / `editOpSchema` / `logger` | service | 保留 |

**旧异步任务**：`renderDigest` 等异步读在入口处把旧 `store`/`digestCache` 作为实参捕获；切换后仍写旧缓存实例，不影响新工作区。不可原地清空旧缓存，否则旧任务会把旧内容写入新实例。

**旧 digest 游标**：给 `DigestCache` 增加实例唯一 salt（构造计数/随机 nonce），`renderCollectedDocument`/`digestToken`（`index.js:1466-1480`）把 salt 并入哈希输入；新缓存 token 不可能等于旧缓存 token，旧 `renderDigestChunk(cursor)` 自然抛 `math-lecture/digest-expired`。**不要改 cursor JSON 外形** `{token,index}`：`tests/host/tk151-hdet-contract-doc.test.mjs:35-37` 做 `deepEqual`。

### 3.6 旧请求串区防护（Host + Client 两层）

- **Host 层**：切换是同步原子段；异步 `renderDigest` 捕获旧 store/cache；`renderDigestChunk` 仅按新 cache 处理 → 旧 cursor 失效；写 handler（`writeSidecar` 虽 async 但内部同步完成）在首个 await 后不让出 macrotask，不会与切换交错。切后到达的旧 cursor 被 salt 拦截。
- **Client 层**（关键）：`createApi` 增加代际生命周期（`close()` / `drain()`，见 §5.2）。切换时先关闭旧 api、卸载旧面板并等待在飞调用结束，再发 `switchWorkspace`，从源头不产生跨区写。这尤其防止 `patchSidecar`（读 revision → 切区 → 带旧 revision 写新工作区）的数据污染。
- **AI 工具**：`apply` 仍只调用 `registerMathLectureTools(ctx, service)`（`lib/tools.mjs:205-217`）；`executeTool`（`:178`）每次取 `service.operationBus.dispatch`。切换重建同一 `service.operationBus` 后，22 个工具自动作用于活动工作区；无新参数、无新工具组、不改 `docs/spec/tool-token-ledger.md`。

---

## 4. 学习数据布局与隔离（不删保证）

- `baseSidecarDir = path.resolve(projectDir, config.sidecarDir)`：
  - 源码/link 默认：`<repo>/data/sidecar`（已在 `.gitignore`）
  - npm 安装默认：`$DSH_HOME/math-lecture/sidecar`（未设 DSH_HOME 时 `~/.dsh/math-lecture/sidecar`）
- **default 工作区**（受管 `out/default` 或 legacy 根布局）：`Store.sidecarDir = baseSidecarDir`，直接沿用全部既有学习数据，**无需迁移**：`progress.json`、`bookmarks.json`、`marks.json`、`wrongbook.json`、`tags.json`、`collections.json`、`edit-overlay.json`、`drag-overlay.json`、`backup/`、`timeline/` 原样可读可写。
- **其他工作区 `<id>`**：`sidecarDir = <baseSidecarDir>/workspaces/<id>`。
  - sidecar 文件：`<sidecarDir>/<kind>.json`
  - 备份：`<sidecarDir>/backup/<kind>-rev-*.json`（写前快照 `store.mjs:1038-1049`；`restoreSidecar` `:739-781`）
  - 时间线：`<sidecarDir>/timeline/timeline-*.jsonl`（`TimelineStore` 构造 `src/engine/node/timeline.mjs:126-131`，随 Store 的 sidecarDir 自动隔离）
- 活动指针：`<baseSidecarDir>/active-workspace.json`（不是 sidecar kind，不受 kind 白名单影响）。
- **学习数据不进 `out/`**：构建/重建/清理只碰 `out/<id>/{content,lectures,data}`。即使人工删除整个 `out/<id>` 也不影响任何 sidecar。构建器不得接受 sidecar 路径、不得删除 `<ws>` 根或 `outRoot`。
- 工作区 id 严格正则，`workspaces/<id>` 不会越界；sidecar 读写仍走既有 kind 白名单与 `resolveInside`。
- 旧安装兼容：只有一个 default 工作区时，`<baseSidecarDir>` 下旧数据直接被读取，不丢进度/书签/错题；新增工作区互不可见。

---

## 5. Client 设计

### 5.1 挂载边界：外层工作区壳，内层面板只换实例

- **不要改 `createPanel(ctx)` 的默认返回形态**：58 个 client 测试通过 `createPanelFixture()` 直接调用 `createPanel({remote:{mathLecture:api}})` 得到的组件；改它会全面破坏夹具。
- 在 `src/plugin/math-lecture/src/150-apply-test-seam.js:77` 把主区注册的组件从 `Panel` 换成 `WorkspaceHost`；`WorkspaceHost` 用真实 `useState/useEffect/useCallback`，只在真实挂载时生效，不影响 `createPanelFixture`。
- 新源片建议 `src/plugin/math-lecture/src/panel/147-workspace-host.js`（必须加入 `src/plugin/math-lecture/client.parts.json`，并同步 `tests/client/fe-r-split-structure.test.mjs:120` 的 22→23、`tests/engineering/tk168-client-build.test.mjs:16-40` 的 `EXPECTED_PARTS`；最后 `npm run build:client`）。也可临时写入 `150-apply-test-seam.js` 免改 parts 计数，但建议独立成片。
- `createPanel(ctx, sharedApi)` 增加可选第二参：`const api = sharedApi || createApi(ctx)`。真实外层为每个工作区代际创建新 `api = createApi(ctx)` + 新 `Panel = createPanel(ctx, api)` 组件实例；测试不传第二参时行为完全不变。`createPanel` 内 `return function MathLecturePanel() {` 锚点保持（`tests/client/fe-r-split-docs-hook.test.mjs` 依赖）。

### 5.2 外层 `WorkspaceHost` 状态与切换流程

外层有自己的 bootstrap api（只做工作区列表/切换），维护：
`{ workspaces, activeId, loading, switching, error, slot }`，其中 `slot = { api, Panel, gen }`。

- mount：调 `api.listWorkspaces()`；期间显示“工作区加载中…”；失败显示错误 + 重试。
- 渲染 `.mlp-ws-host`：顶部一条精简工作区栏（`<select aria-label="工作区">` 或等价按钮组；选项 `name`，可附 `lectureCount`/未构建提示；`switching` 时禁用），下方渲染 `h(slot.Panel, { key: slot.gen })`。
- CSS 追加（`src/plugin/math-lecture/src/style/30-panel-css.js`，内层 `.mlp-root` 原样式见 `:40`）：
  `.mlp-ws-host{height:100%;min-height:520px;display:flex;flex-direction:column}` 与
  `.mlp-ws-host>.mlp-root{flex:1 1 auto;min-height:0;height:auto}`。
- 首次加载后：设置 LS 作用域（§5.3），为活动工作区创建 `api/Panel` 渲染。

**切换算法（防旧请求串区）**：

1. 用户选 `nextId`；若等于 activeId 或正在 switching，忽略；置 `switching=true`。
2. `oldApi.close()`：旧代际 api 从此所有 `call` / `patchSidecar` 同步拒绝（错误 `workspace-switched`），不发任何 RPC。
3. 卸载旧 `slot`（置 `slot:null` 或 `phase:'switching'`，显示“切换工作区中…”），让 React 执行旧内层卸载 cleanup（`100-reader-state.js:412-451`）：清 `docTimersRef`、`progressTimersRef`、dispose 所有桥、revoke 所有 Blob URL。页签/状态/缓存 ref 随卸载销毁。
4. `await oldApi.drain()`：等待旧代际所有在飞的非长轮询 `call`，以及复合 `patchSidecar` 的“读 revision→写”整段（在 `patchSidecar` 入口/`finally` 记关键计数）。长轮询（`intentPoll`/`eventPoll`）不纳入 drain；旧消费者随卸载 stop，Host 切区 dispose 旧队列后自然结束。
5. 调 bootstrap `api.switchWorkspace(nextId)`：
   - 成功：用返回快照更新 `workspaces/activeId`；创建新 `api = createApi(ctx)`、新 `slot = { api, Panel: createPanel(ctx, api), gen: gen + 1 }`；设置新 LS 作用域；`switching=false`。
   - 失败：用旧 activeId 重新创建新 api/新 Panel（旧 api 已关闭不可复用）并显示错误。
6. 旧 api 永久关闭：旧异步闭包（`patchSidecar` 冲突重试、`loadLectures` 后续 `recognizeFolder`、残余定时器）即使继续执行也只会被拒绝，**不可能把旧工作区写入带进新工作区**；`drain` 保证已发出的写在 switch RPC 之前完成，不会在 Host 切换后落地。

### 5.3 localStorage 命名空间（不新增 LS 键表）

- 现有 `LS` 14 键冻结（`src/plugin/math-lecture/src/contract/10-panel-contract.js:15-37`；`tests/client/nx04-collection-tabs.test.mjs:204-211` 断言 14 键）。**不往 `LS` 加键**，也不改其值。
- `readLS`/`writeLS`（`core/20-reading-core.js:14-34`）加作用域：模块级 `let lsWorkspaceScope = ''`，由外层在挂载内层面板前调用 `setWorkspaceLsScope(id, { inheritLegacy: true|false })`；并把该函数暴露到 `__mlpTest` 供测试。
- **仅对内容/讲次相关键**分命名空间：`lecture`、`docTabs`、`digestFilter`、`exampleFilter`、`wrongFilter`、`dir`。映射：
  `mlp.panel.<short>` → `mlp.panel.ws.<id>.<short>`（id 已是安全 slug，无需编码）。
- **default 迁移回落**：仅当 `scope && id==='default' && scopedKey 尚不存在` 时，读取回落到旧的无前缀键（老用户可继承已打开页签/上次讲次/识别目录）；命中后写入只写 scoped 键，不双写。
- 非 default 工作区无 scoped 值时走各 `readLS(key, fallback)` 默认值，互相不串。
- 全局 UI 偏好保持无前缀：`pack/theme/sidebar/fullscreen/bars/level/tocExamples/sideView`。
- 作用域为空（旧调用路径、全部现有 `createPanelFixture` 测试）时行为与现在逐字相同 → 直接 seed `mlp.panel.doc-tabs` / `mlp.panel.lecture` 的测试不受影响。

### 5.4 内层状态重置结论

不逐项手写清理：`docTabs/docActive/tocCacheRef/docBlobCacheRef/katexCssCacheRef/bridgesRef/frameMapRef/posRef/docPosRef/docTimersRef/progressTimersRef/tocReady/katexCss/activeKey/examples/wrongbook/bookmarks/...` 全部是内层组件 state/ref，**随旧 Panel 实例卸载自动销毁**。唯一必须保证：5.2 的卸载 cleanup 正常执行完，且旧 api 被关闭（不要让旧闭包继续向新工作区调用）。

### 5.5 识别提示 / 缺索引错误状态（不新增面板 state，保住 292 键契约）

- `statusTextOf`（`src/plugin/math-lecture/src/panel/141-panel-shell-shared.js:69-102`）：
  - `src.activeDoc && src.ready` → 原文“正文就绪 · N 块”；
  - `src.activeDoc && src.activeDoc.error` → “正文加载失败”；
  - **仅** `src.activeDoc && !src.ready && !src.activeDoc.error` 才写“正文加载中…”；
  - `activeDoc` 不存在（索引 0 / 刚加载 / 用户关了全部页签）→ “未打开讲次”（或“当前工作区没有可读讲次”）。
  - 现有相关测试只断言 digest 状态等（`tests/client/digest-book-overbudget.test.mjs:111,134`），不断言无 activeDoc 时的“正文加载中…”。
- `BookTocList`（`src/plugin/math-lecture/src/views/70-digest.js:371-407`）：由 `renderBookToc`（`142-panel-shell-sidebar.js:198-208`）把已有 `recognition` 传入。当 `lectures=[]` 且 `recognition.lectures.length > 0` 时，显示新字典键（如 `emptyIndexUnbuilt`）：
  “已识别 N 讲原始文件，但当前工作区没有可读的已构建讲次；请先运行工作区构建（如 npm run build:all），或切换到已构建的工作区。”
  否则沿用原 `emptyNoLectures`（`tests/client/g9-inject.test.mjs:269` 锁定原值，不要改）。
- 识别视图（`views/95-search-reader.js:123-175`）：在“识别 N 讲 / M 章”旁增加可读索引讲数（侧栏传入已有 `lectures.length`）；若识别数 > 0 且可读索引为 0，显示同一条“已识别但未构建”提示。旧测试未传该 prop 时按未知处理、不渲染警告。
- 外层工作区栏显示每个工作区 `built`（如“高数讲义 · 15 讲”/“未构建”），让用户一眼区分“识别到原件”和“可读构建”。

---

## 6. 测试影响、必须新增测试、兼容与门禁风险

### 6.1 现有测试：应保持零改的冻结面

实现时不得顺手改语义：

- `tests/build`、`tests/verify`、`tests/styles` 对 `build.mjs --out` 直写、`build:dual` 产物 `out/samples/<file>` 的断言（tk15、g15、tk51、tk45、tk44 等）→ **不改 build.mjs 语义**。
- `tests/client/tk120-restore-allowed.test.mjs:172-314`（13 legacy、NX 八条、21→70 方法面）、`tests/client/tk168-browser-bus.test.mjs`、`tests/engineering/nx02-channels`、`tests/host/tk168-ai-bus`、`nx03/nx05/nx06`、`st57-*`、`w19-ai-tools`、`w21-host-rpc-signature` 对 82 条注册表、70 条面板 RPC 的计数 → 工作区 RPC 放独立表，不碰注册表。
- `tests/host/tk36-host-service-interface.test.mjs`（`HOST_SERVICE_MEMBERS`=15、handler 实际访问集扫描）→ 新 reset 导出不得让 handler 访问新 service 成员。
- `tests/host/tk215-dsh-rc2-config-compat.test.mjs`（Config 五键默认/apply）、`tests/host/tk43/tk153`（Config 五键冻结）→ 不增 Config 键，五键顺序不变。
- `tests/client/nx04`（LS 14 键）、`tests/client/tk022-panel-key-contract`（panel 292 键）→ 不增 LS 表项、不增内层 state 键。
- `tests/host/tk84-outputfile-guard`：合法/穿越/绝对路径/“产物不存在”的错误码保持；平铺回退只是多查 `outDir/<outputFile>`，也经 `resolveInside`。
- `tests/host/tk88-lecture-file-cache`：缓存 key、LRU、单讲超预算不自淘汰保持；stamp 可加路径。
- `tests/host/tk151-hdet-contract-doc.test.mjs:35-37`：cursor JSON 外形保持 `{token,index}`；salt 只进 token 哈希输入。
- `tests/client/fe-r-split-docs-hook.test.mjs` 的 `return function MathLecturePanel() {` 锚点；`tk021-panel-shells` 的壳 props 扫描（如向 `BookTocList`/识别视图加可选 props，不动 `PANEL_*_PROPS` 声明清单）。
- `tests/engineering/w19-ai-tools.test.mjs`、`st55-payload-single-copy.test.mjs` 等手工 `Object.create` service 夹具：`listLectures` 不依赖新字段；新 RPC 才用 `activeWorkspace/workspaceManager`（可懒建）。
- `tests/client/tk170-fixture.mjs` 等直接 `createPanel({remote:{mathLecture:api}})` 的测试：不改 `createPanel` 默认行为与返回形态；`createPanelFixture` 不经过外层 `WorkspaceHost`。

### 6.2 必须随实现更新的文件

- 新增 `src/plugin/math-lecture/src/panel/147-workspace-host.js`：
  - `src/plugin/math-lecture/client.parts.json` 加该片（放在 `146-panel-shell-modals.js` 之后、`150-apply-test-seam.js` 之前）
  - `tests/client/fe-r-split-structure.test.mjs:120`：`manifest.parts.length` 22→23（如有其顺序/文件名断言同步）
  - `tests/engineering/tk168-client-build.test.mjs:16-40`：`EXPECTED_PARTS` 加 `panel/147-workspace-host.js`，计数 22→23
  - 运行 `npm run build:client`；`tests/client/client-fixture.mjs:48` 会核对 `client.js` 与源片构建一致。
- 若改 `src/math/phase2-handlers.mjs` / `phase3-handlers.mjs` 导出 reset：运行 `npm run vendor:sync` 同步 `src/plugin/math-lecture/vendor/math/*`（`tk27`、`vendor:check` 会查）。
- 文档：`README.md`（55-141 行默认 out、构建命令、数据路径、已知限制）、`src/template/build/README.md`、`src/plugin/math-lecture/docs/DETAIL*.md`、`tests/host/tk38-overlay-doc-claims` 若涉及 out 布局声明，按新契约同步。
- 若新增导出/`__mlpTest` 接缝：只增不减，旧断言不删。

### 6.3 必须新增的测试（建议清单）

Host（新文件 `tests/host/workspace-*.test.mjs`，全部 mkdtemp 隔离，不写真实 `data/`、不读真实 `out/`）：

1. **发现**：受管 `out/a/workspace.json`、`out/b` + legacy 根布局；无 out 时返回未构建合成 default 且 `apply` 不抛；活动指针坏值/指向不存在 id 回落 default/第一个。
2. **`readLectureDocument`**：标准 `out/default/lectures/*` 可读；仅平铺 `out/default/<file>`（旧包）回退可读；两处都无 → not-found；穿越/绝对路径仍 invalid-path；标准路径优先。
3. **切换隔离**：A/B manifest、content、lectures 内容不同；A 写 progress/bookmarks → 切 B 读到空 revision 0 → 切回 A 数据仍在；磁盘文件分别在 `data/sidecar`（default）与 `data/sidecar/workspaces/b`；timeline/backup 在各自 sidecarDir 下。
4. **缓存与旧游标**：A `readLectureFile('l1')` 后切 B 同 key 读到 B 内容；`digestCache`/`lectureFileCache` 实例换新；A 的 `nextCursor` 在 B 调 `renderDigestChunk` → `digest-expired`；A 发起的未完成 `renderDigest` 不污染 B 缓存。
5. **瞬态重置**：B 下 quiz history 为空；`data.batch` 的 idempotencyKey 不命中 A 的结果；undo/edit stacks 清空；旧 IntentQueue 挂起 poll resolve、新队列统计从 0。
6. **持久化与工具**：switch 后新建 service/apply 仍活动 B；`service.operationBus.dispatch({op:'catalog.list',...})` 返回 B 索引（AI 工具跟随活动区）；`export.run` 落 `out/<id>/export/`；`meta.health.config` 为有效配置。
7. **RPC 契约**：`listWorkspaces()` 快照字段/顺序；`switchWorkspace(id)` 错误码（非字符串→bad-request、未知 id→not-found）；切当前 id 幂等；`markRemote` 登记与网关参数名 `id` 可用现有 gateway 参数名工具/静态检查。

Build（`tests/build/` 或 `tests/engineering/`，用 temp 项目副本/只读 `src/content` 拷贝）：

8. **从 `--content` 构建 `out/demo`**：`workspace.json`、`lectures/<outputFile>`、`data/manifest-lN.json`、`data/manifest.json`、`content/lN/content.json` 全在；`manifest.outputFile` 能在 `out/demo/lectures` 命中。
9. **从 `--source` 原始 HTML 目录构建**：可用 `tests/verify/project-copy-fixture.mjs` 的原始原件或复制 `backup/pre-replace-20261130-102442-867/original` 中的原件到临时源目录；抽取+构建成功，源目录与 `src/content` 未被改。
10. **重建不删数据**：在 `out/demo` 下放哨兵（如 `out/demo/sidecar/progress.json` 或工作区同级文件、项目 `data/sidecar/...`），重复构建后哨兵仍在；staging 失败时旧 `lectures/data` 不变、无 `.staging` 残留；非法 id（`../x`、`A`、`a/b`）在任何写盘前被拒。
11. **脚本**：`build:all`/`bundle:sync` 走新 builder 后布局正确（临时副本或静态脚本断言）；`build:dual` 原样。

Client（新 `tests/client/workspace-switch.test.mjs` 等，用 instrumented runtime 调新 `createWorkspaceHost`）：

12. mount 调 `listWorkspaces`，渲染所有工作区、活动选中；选择后调 `switchWorkspace(id)`，成功后内层是新实例并重新 `listLectures`；失败回退旧工作区并显示错误。
13. **切换顺序**：旧 `api.close()` 后旧代际任何 `api.call('writeSidecar',...)` 被拒且不触达网关；一个在飞的 `patchSidecar` 的读-改-写都在 `switchWorkspace` RPC 之前完成。
14. **LS 作用域**：scope=wsA 时读写 `mlp.panel.ws.wsA.*`，不碰 `mlp.panel.*`；default 无 scoped 值时回退 legacy 并写 scoped；scope 为空时旧键行为不变；`docTabs` 在两个工作区互不恢复。
15. **空态**：`lectures=[]` 且 recognition 报 15 讲时，目录显示“已识别但未构建”，status bar 不再“正文加载中…”，识别页同时显示可读索引 0；`activeDoc.error` 时状态栏“正文加载失败”。
16. **UI RPC 描述符**：`MATH_LECTURE_REMOTE.descriptors` 同时含两新方法且参数为 `['id']`；`REMOTE_METHODS` 原表与 `panelRemoteMethods()` 仍逐项相等。

### 6.4 兼容边界（不可破）

- 未配置/未构建多工作区的旧安装：仍有一个 `default`（legacy 或未构建）；sidecar 读/写走原 base 目录；旧 localStorage 无 scoped 值时回落旧键；旧 npm 包平铺 HTML 通过回退可读。
- 安全：`outputFile` 仅文件名；`resolveInside` realpath 守卫；sidecar kind 白名单；workspace id 正则；只从 `<outRoot>/<合法id>/workspace.json` 发现。`workspace.json.sourceDir` 仅用于识别默认目录（现有 `recognizeFolder` 本就接受用户任意目录且只读报告），不用于任何产物/学习数据读取路径。
- 根 `out` 不存在时 `apply` 仍成功、`listLectures` 返回空索引（`tk215` 断言保持）。
- `listLectures` 返回结构不改，客户端用已有 `lectures` 与 `recognition` 区分“识别 N 讲”与“可读索引 M 讲”；不要求 `listLectures` 新增 `workspace` 字段。
- 不改 `SIDECAR_KINDS`、不新增 schema 文件、不改 `Config` 五键、不改 `SIDECAR_*` 数据格式。

---

## 7. 建议分工与实施顺序

| 顺序 | 负责人 | 交付物（写面互不重叠） | 依赖 |
|---|---|---|---|
| 1 | Lead | 冻结本契约（目录布局、`workspace.json`、两 RPC 及返回、有效配置、sidecar 布局、LS 作用域） | — |
| 2 | build 实现者 | `tools/dev/lib/workspace-build.mjs` + `tools/dev/build-workspace.mjs`；改写 `build-all.mjs`、`sync-npm-bundle.mjs`、package scripts；构建侧测试/README | 仅本契约；不碰 Host/Client |
| 3 | host 实现者 | 新增 `src/plugin/math-lecture/lib/workspaces.mjs`；改 `src/plugin/math-lecture/index.js`（Service 字段、两 RPC、markRemote、switch、缓存重置、`readLectureDocument` 回退、digest salt）；改 `src/math/phase2-handlers.mjs` / `phase3-handlers.mjs` 两个 reset 导出 + `npm run vendor:sync`；Host 测试 | 需 build 布局约定（可先用夹具）；**不碰注册表、不碰 client 源码** |
| 4 | client 实现者 | 改 `src/.../transport/40-bridge-rpc.js`（WORKSPACE 表、createApi、close/drain）；新增 `src/.../panel/147-workspace-host.js`；改 `140-composition.js`（createPanel 可选 api 参数）、`150-apply-test-seam.js`（注册 WorkspaceHost）、`20-reading-core.js`（LS 作用域）、`141/142/144/145` 与 `views/70-digest.js`/`95-search-reader.js`（空态文案，仅用已有 state）；`client.parts.json` + parts 测试 + `npm run build:client`；Client 测试 | 需 Host RPC 名称/返回（可先并行） |
| 5 | Lead 集成 | `npm run vendor:sync` → `npm run build:client` → 构建测试 → 全量 `npm test`；`npm run build:all` 验证真机；核对所有冻结断言 | 以上全部 |

补充提醒：

- 改 `src/math/phase2-handlers.mjs` / `phase3-handlers.mjs` 后必须 `npm run vendor:sync`；`src/plugin/math-lecture/index.js` import 的是 `./vendor/math/*` 镜像。
- 改 client 源片后必须 `npm run build:client`；`tests/client/client-fixture.mjs:48` 及 `tests/engineering/tk167-build-client` 会核对生成物。
- 改 build 后无需重建 client；改 host vendor 后需同步。
- 设计阶段只读、未运行写盘构建或测试；实施后的验证记录见 §8，设计期行号是改造前快照。

---

## 8. 集成结果（已实施）

> 记录时间：2026-12-18。本节是 §1–§7 契约的落地对照与集成验收摘要，不替代各实现者测试。

### 8.1 落地清单

- **构建**：新增 `tools/dev/lib/workspace-build.mjs`（共享构建器）与 `tools/dev/build-workspace.mjs`（CLI，`--id` 必填 + `--name` + `--content`/`--source` 二选一 + `--out`）；`tools/dev/build-all.mjs` 委托共享构建器；`tools/dev/sync-npm-bundle.mjs` 只重置包内 `out/` 后构建 `out/default/`；`package.json` 的 `build:all` 改为 `build-workspace --id default --name "高数讲义" --content src/content --out out`，新增 `build:workspace`。低层 `build.mjs --out/--manifest-dir` 语义、`build:dual`、`verify`、`batch` 未改。
- **Host**：新增 `src/plugin/math-lecture/lib/workspaces.mjs`（发现、活动指针、有效配置、公开快照）；`index.js` 增 `listWorkspaces()` / `switchWorkspace(id)`（注册循环外手工 `markRemote`，不进 82 条注册表 / 70 条面板 RPC / 22 组工具）、同步原子切换与缓存重建、`DigestCache` 实例 salt、`readLectureDocument` 标准路径优先 + 旧平铺只读回退 + 命中路径 stamp；`src/math/phase2-handlers.mjs` / `phase3-handlers.mjs` 导出 `resetPhase2EphemeralState` / `resetPhase3EphemeralState` 并同步两处 vendor 镜像（25 对一致）。
- **Client**：新增 `src/plugin/math-lecture/src/panel/147-workspace-host.js`（工作区栏、`listWorkspaces`/`switchWorkspace`、每代全新 `createApi` + `createPanel(ctx, api)`、`close`/`drain` 防串区、失败回退旧区、重试）；`client.parts.json` 源片 22→23；`createPanel` 可选第二参；`createApi` 增 `close`/`drain`/`isClosed`/`stats` 与代际生命周期；LS 作用域 `mlp.panel.ws.<id>.*`（仍 14 个 `LS` 键、default 只读回落旧键）；`WORKSPACE_REMOTE_METHODS` 独立表并入 `$mount` 描述符；`statusTextOf`、目录/识别页/状态栏空态区分“未打开讲次 / 未构建 / 识别到原件但无可读索引 / 正文加载失败”；两套 locale 各新增 10 个文案键；Client 复验修复：`loadLectures` 无 `LS.dir` 覆盖时无参 `await api.recognizeFolder()` 从 Host 活动工作区默认目录取完整识别报告（`listLectures().recognition` 是 ST-55 脱敏元信息、不含 `lectures`），调用失败才回退元信息，`tests/client/w35-recognition.test.mjs` / `g6-probes.test.mjs` 夹具同步；后续 UI 复验（task-8）：`142/143` 解构补 `toggleBar`（工具条收起按钮不再 `ReferenceError`，可真正收起/恢复）、窄条展开按钮补 `aria-label`、工作区 `<select>` 保留原生，最终改用 DSH 控件令牌与面板标准尺寸（`border-l4` / `bg-layer-3` / 聚焦 business 主色 / 禁用 label-tertiary；height 26px、padding 0 8px、`radius-sm`、12px 字、min-width 160），新增 `tests/client/toolbar-collapse-click.test.mjs`（3 项）与 `tests/client/workspace-select-style.test.mjs`（2 项），未改 Host/数据链路；`tmp` 中间产物保留作 verifier 复验证据（未纳入 git），`tools/dev/node_modules` 为 gitignored 构建用依赖目录、未纳入 git。
- **生成物**：真实 `src/plugin/math-lecture/client.js` 已由 `npm run build:client` 重建（23 源片，task-8 UI 修复后最终实测 709,189 B，stamp `d36295a`，仍在 704 KiB 预算内，余量 11,707 B≈11.4 KiB）；根 `out/default/` 已由 `npm run build:all` 生成（15 讲，62 个文件、32,172,089 B，按 `.gitignore` 不进 git）；`npm run bundle:sync` 已执行，包内 `out/` 由旧平铺（git 中 46 个 tracked 文件）整体替换为受管 `out/default/`（62 个文件，含 15 份正文、31 份 data 清单、15 份内容副本与 `workspace.json`），属于已授权的预期生成物变化。
- **合并门**：`tools/dev/check-merged-package.mjs` 的 `MERGED_ONLY_LIB` 增 `workspaces.mjs`、`MERGED_ONLY_SRC` 追加 `panel/147-workspace-host.js`（顺序与 `client.parts.json` 一致：旧 16 片保序 + 新增 7 片 = 23）；`client.parts.json` 结构门 `old=16 new=23 added=7/7`；locale 门由“整字典逐字相等”升级为“旧 client 56 键全键同值保序 + `MERGED_ONLY_LOCALE_KEYS` 登记的 10 个多工作区新增键恰为差集（不多不少）+ host meta 同键”，中英各 66 个 panel 键；体积上限 704 KiB 未上调。
- **文档**：根 `README.md`、`src/template/build/README.md`、`src/plugin/math-lecture/README.md`、`src/plugin/math-lecture/docs/DETAIL.zh.md` / `DETAIL.md` 更新工作区构建用法、`out/<id>` 布局、切换入口、数据落点、旧 default 兼容、缺索引提示、导出路径与 23 源片 / 实测体积；`DETAIL` 双语各新增“多工作区 / Workspaces”一节，标题数保持对齐；`npm run vendor:sync` 已兜底执行。

### 8.2 测试与门禁

- 工作区专项：`tests/build/workspace-builder.test.mjs`、`tests/client/workspace-state.test.mjs`、`tests/client/workspace-switch.test.mjs`、`tests/host/tk216-workspace-discovery.test.mjs`、`tests/host/tk216-workspace-switch.test.mjs` 全部通过（41 项，含新增的 `tests/engineering/workspace-bundle-integration.test.mjs` 3 项：真实发布包 `out/default` 自包含布局、Host 按真实产物发现/读取、真实产物平铺副本的旧包兼容与标准路径优先）。
- 真实 `client.js` 同步：`tests/client/client-fixture.mjs` 每次装载都比对源片重建结果；`npm run merge:check` 的 `client.js matches rebuild from source pieces` 最终实测通过（字节数 709,189，stamp `d36295a`，预算 720,896 B，余量 11,707 B≈11.4 KiB）。
- 全量 `npm test`（最终，task-8 原生控件与工具条收起修复后）：**1386 tests / 1386 pass / 0 fail / 0 skipped / 0 cancelled**（约 28.0s；较上一轮 1381 新增 5 项 task-8 测试：`toolbar-collapse-click.test.mjs` 3 项、`workspace-select-style.test.mjs` 2 项）。此前的 1381 项包含 Client 默认目录识别修复的复验夹具调整；首轮 6 项失败均为改造前测试直接假定根平铺 `out/data`、`out/lectures` 与 `outDir='out'` 即真实 15 讲（`tests/engineering/st83-export-overlay.test.mjs` W23-12、`tests/host/tk2-digest-cache-hit.test.mjs`、`tests/host/tk39-digest-cache-budget.test.mjs` 4 项）；已把这些“真实仓库产物”夹具改到默认工作区 `out/default/`（临时项目内仍保留独立平铺夹具），未改任何断言口径。同时把同样静默读到空索引的既有真实仓库冒烟 `tests/engineering/tk112-entrypoints.test.mjs`、`tests/bridge/tk15-manifest-description.test.mjs` 与手工探针 `tests/host/be-a-digest-perf.mjs` 指向 `out/default/`，避免空跑。
- verifier 复验探针（真实 Host + 真实 Client，Client 修复后重建 `client.js` 再跑，均 exit=0）：`node tmp/verify/recognition-shape-probe.mjs` → `recognizeFolder calls = [{argc:1, dir:"<undefined>"}]`（无 LS 覆盖时无参调用）、`state.lectures.length=0`、`state.recognition.lectures.length=2`、`STATUS="已识别 2 讲，当前工作区未构建（无索引）"`、BOOK 与 RECOGNITION 均含“已识别 2 讲原始文件…”提示、`has unbuilt warning: true`；`node tmp/verify/client-real-host-smoke.mjs` → `activeId=gamma`（`built:false`）、`listLectures index=0 讲`、`recognition keys=dir,ignored,chapters,readBytes,skipped`（无 `lectures`）、`recognizeFolder() = 2 讲`、`state.recognition.lectures.length=2`、STATUS 同上、BOOK 未构建提示 true、RECOGNITION 含“可读索引 0 讲”，`PASS real-host client default path (unbuilt gamma: index 0 / recognized 2)`。task-8 重建最终 `d36295a`（709,189 B）后复跑两探针仍均 exit=0（`client-real-host-smoke` 从 activeId=default 自动 `switchWorkspace('gamma')` 后验证，`recognizeFolder() = 2 讲`，PASS）。根 `out/default` 与包内 `out/default` 最终比对：各 62 文件，60 个逐字节相同；仅 `workspace.json` 的 `createdAt/updatedAt` 与 `data/manifest.json` 的 `generatedAt` 是各自构建时刻（去掉时间戳字段后完全一致，15 讲正文/清单/内容副本无差异）；task-8 只改 Client 源片与 client.js，根/包内 out/default 未重建、无新增生成物差异。
- 门禁实测（task-8 最终）：`npm run vendor:check` 通过（两个插件的 25 对 vendor 镜像一致，且 `vendor:sync` 已先执行）；`npm run merge:check` **total=PASS**（client 重建一致、体积 709,189 B < 720,896 B、lib 8 文件 / merged-only 2、src 23 文件 / merged-only 7、parts old=16 new=23 added=7/7、locale 66 键 old=56 mergedOnly=10/10）；`npm run typecheck` 384/384 通过；`npm run lint` 0 errors（仅 4 条 `src/template/runtime` 既有 `no-unused-vars` 警告）；`npm run format:check` 通过；`npm run audit:local` 一致。
- 依赖补齐与本地门禁（最终）：此前 `npm run lint:css` 因本地 `tools/dev/node_modules` 缺少 `stylelint-config-recommended` 失败；本轮用 `npm install --prefix tools/dev --no-save --no-package-lock --ignore-scripts --no-audit --no-fund stylelint-config-recommended@19.1.0` 补齐（工具依赖目录为真实目录、非 junction；`tools/dev/package.json` 与 `package-lock.json` 未改、git 无差异），`npm run lint:css` exit=0；随后 `npm run gate:local` exit=0（lint:css → 全量 `npm test` 1381/1381 → `merge:check` total=PASS → `audit:local` 一致）；task-8 最终 `client.js` 重建后复跑 `lint:css` 与 `gate:local` 仍均 exit=0（全量 1386/1386）。`npm run gate:full` 未在真实仓库整体重跑（会重写根旧验证链的 `src/content`、`out/lectures`、`out/data`、`backup` 与报告；其 `build:dual → batch → verify` 已在隔离副本实测通过，`lint:css` 已单独通过；按本次集成范围只跑 gate:local 与各独立门禁）。
- 门禁顺序修正（2026-12-18 verifier 复核后补）：`build:all` 改为只写 `out/default` 后，`gate:full` 原来的 `build:dual → verify → batch → test` 顺序在根 `out/data` 尚不齐备时会让 `verify` 失败。现改为 `audit:local → vendor:check → merge:check → lint:css → build:dual → batch → verify → test`；`tests/engineering/tk168-vendor-sync.test.mjs` 增防回归断言（vendor:check 先于 build:dual，build:dual 先于 batch，batch 先于 verify，verify 先于 test，且不得用 build:all 替代旧链输入）。依赖核对：`build:dual` 写 `out/samples` 与 `out/data` 的 l3 清单；`batch` 只写 `out/lectures`、`out/data`、`src/content`、`backup`、报告，不触碰 `out/samples`，也不依赖顶层 `verify`；`verify` 默认读 `out/samples` 样张与 `out/data`。在系统临时项目副本（15 份原件）用真实 npm 脚本实测：`npm run build:dual` exit=0（out/samples 1 份、out/data 3 文件）→ `npm run batch -- --jobs 4` exit=0（15/15 processed，allPass=true，out/lectures 15、out/data 33 文件，`out/samples` 的 sha256 前后逐字节一致）→ `npm run verify` exit=0（T1 15/15 讲 + C1–C6/B1–B4 全部通过）。未触碰真实工作树的 `src/content` / `backup` / 根 `out`。README 已补充旧验证链先决顺序说明。

### 8.3 已知边界与后续

- 根 `out/default/` 是 gitignored 的本机构建产物，CI/新克隆需先执行 `npm run build:all` 才能在本机 link 模式读到 default（与设计前 `out/` 缺失同类的使用前提；npm 安装态已自带包内 `out/default/`）。
- 全量索引/清单仍驻留 Host 的当前 Store 实例；重建当前活动工作区后需重启 Host 或切走再切回以刷新，未新增文件监听。
- 面板不提供在线构建入口；新增/重建工作区仍是仓库根命令行步骤（`build:workspace` / `bundle:sync`）。
- 合并门 locale 判据对“新增键”改为显式登记：以后新增面板文案键须同步 `MERGED_ONLY_LOCALE_KEYS`（与 `MERGED_ONLY_SRC` / `client.parts.json` 同型流程），未登记的新增仍判红。
