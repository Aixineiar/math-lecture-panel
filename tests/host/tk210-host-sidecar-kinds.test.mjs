/* ST-02 步骤①（补充任务，随 W4 派发）：host 回滚包 SIDECAR_KINDS 对齐主链八 kind。
 *
 * 背景：ST-01 给两棵 lib 树的 `store.readSidecar` 入口加了 kind 白名单。host 回滚包的
 * `SIDECAR_KINDS`（src/plugin/host/lib/store.mjs:9）仍是六 kind 字面量，而 phase2-operations
 * 的枚举已含八 kind → host 树 tags/collections 操作由 ST-01 前的 not-found / ok 变成
 * bad-request（fix-readsidecar-RESULTS §8.1 记为「ST-01 接受后果」）。本任务把 host 树白名单
 * 对齐主链八 kind，并按主链 `src/plugin/math-lecture/lib/store.mjs` 的对应实现补 NX 契约镜像
 * （COLLECTION_ENTRY_SCHEMA / COLLECTION_ITEM_SCHEMA / TAG_ENTRY_SCHEMA）与 registerKind 校验器。
 *
 * 口径：主链 store 不动；host index.js 与 store 共用同一份 SIDECAR_KINDS（TK-68 单点定义），
 * 故 index.js 无需改动。合法 kind 行为与主链同形；未知/穿越 kind 仍由 ST-01 读入口白名单拒。
 *
 * 数据安全：全部落盘指向 `tests/.tmp/tk210-host-sidecar-kinds/` 与系统临时目录，
 * 不读不写真实 data/sidecar。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as hostStore from '../../src/plugin/host/lib/store.mjs';
import * as mainStore from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/plugin/host/vendor/math/operations.mjs';
import { createPhase2Handlers } from '../../src/plugin/host/vendor/math/phase2-handlers.mjs';
import { IntentQueue } from '../../src/plugin/host/vendor/engine/node/intent-queue.mjs';
import { createMathLectureOperations as createMainOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers as createMainPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers as createMainPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue as MainIntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE_ROOT = uniqueFixtureRoot('tk210-host-sidecar-kinds');
const ISO = '2026-12-02T02:00:00.000Z';
const OLD_SIX = ['wrongbook', 'bookmarks', 'marks', 'progress', 'edit-overlay', 'drag-overlay'];

function makeHostStore(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk210-host-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new hostStore.Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
}

function collection(overrides = {}) {
  return {
    id: 'col-1764600000000-001',
    title: '上周新增错题',
    items: [{ lecture: 'l3', blockId: 'l3-ex-2' }],
    source: { op: 'timeline.query', params: { days: 7 } },
    createdAt: ISO,
    ...overrides,
  };
}

function tag(overrides = {}) {
  return {
    id: 'tg-1764600000000-001',
    name: '极限',
    color: 'amber',
    note: '需要二刷',
    targets: [{ lecture: 'l3', blockId: 'l3-ex-2', addedAt: ISO }],
    createdAt: ISO,
    ...overrides,
  };
}

function assertInvalid(write, label) {
  assert.throws(
    write,
    (error) => {
      assert.equal(error.code, 'sidecar/invalid-entry', `${label} 分类码`);
      return true;
    },
    `${label} 必须回 sidecar/invalid-entry`,
  );
}

function capture(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return null;
}

/* host 树生产形态 service：真实 host Store + host index.js 同口径的 kind 白名单（:654-667），
 * handler 用 host 包内 vendor 镜像（host 自包含，TK-27）。 */
function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE_ROOT, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE_ROOT, 'src', 'content', 'l1'), { recursive: true });
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'),
    JSON.stringify({ generatedAt: ISO, chapters: [], lectures: [] }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'),
    JSON.stringify({ key: 'l1', blocks: [] }),
    'utf8',
  );
  return FIXTURE_ROOT;
}

function makeHostService() {
  const store = new hostStore.Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    config: { projectDir: FIXTURE_ROOT },
    editOpSchema: hostStore.EDIT_OP_SCHEMA,
    digestCache: { budgetBytes: 1, residentBytes: 0, size: 0 },
    bus: null,
    store,
    async readSidecar(kind) {
      if (!hostStore.SIDECAR_KINDS.includes(kind)) {
        const err = new Error(`unknown sidecar kind ${kind}`);
        err.code = 'gateway/bad-request';
        throw err;
      }
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision) {
      if (!hostStore.SIDECAR_KINDS.includes(kind)) {
        const err = new Error(`unknown sidecar kind ${kind}`);
        err.code = 'gateway/bad-request';
        throw err;
      }
      return store.writeSidecar(kind, () => data, expectedRevision);
    },
    async wrongbookSummary() {
      return { total: 0, mastered: 0, pending: 0, byLecture: {}, byDifficulty: {}, dueQueue: [], revision: 0 };
    },
    async listExamples() {
      return { items: [], examples: [], count: 0, total: 0 };
    },
    async reindexIndexes() {
      return {};
    },
  };
  const intentQueue = new IntentQueue();
  service.bus = createMathLectureOperations(service, createPhase2Handlers(service, { intentQueue }));
  return { service, store, intentQueue };
}

/* 主链生产形态 service（tk34/tk209 同构）：真实 Store + index.js:1253/1263 同口径 kind 白名单。 */
function makeMainService() {
  const store = new mainStore.Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    config: { projectDir: FIXTURE_ROOT },
    editOpSchema: mainStore.EDIT_OP_SCHEMA,
    digestCache: { budgetBytes: 1, residentBytes: 0, size: 0 },
    bus: null,
    store,
    async readSidecar(kind) {
      if (!mainStore.SIDECAR_KINDS.includes(kind)) {
        const err = new Error(`unknown sidecar kind ${kind}`);
        err.code = 'gateway/bad-request';
        throw err;
      }
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      if (!mainStore.SIDECAR_KINDS.includes(kind)) {
        const err = new Error(`unknown sidecar kind ${kind}`);
        err.code = 'gateway/bad-request';
        throw err;
      }
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
    async wrongbookSummary() {
      return { total: 0, mastered: 0, pending: 0, byLecture: {}, byDifficulty: {}, dueQueue: [], revision: 0 };
    },
    async listExamples() {
      return { items: [], examples: [], count: 0, total: 0 };
    },
    async reindexIndexes() {
      return {};
    },
  };
  const intentQueue = new MainIntentQueue();
  service.bus = createMainOperations(service, {
    ...createMainPhase2Handlers(service, { intentQueue }),
    ...createMainPhase3Handlers(service, { intentQueue }),
  });
  return { service, store, intentQueue };
}

function listSidecarFiles() {
  const sidecarDir = path.join(FIXTURE_ROOT, 'data', 'sidecar');
  return fs.existsSync(sidecarDir) ? fs.readdirSync(sidecarDir) : [];
}

/* ① 白名单对齐：host 八 kind 与主链逐字一致，旧六 kind 前缀不动（NX-01 只增不改）。 */
test('ST-02 ①：host 树 SIDECAR_KINDS 与主链八 kind 逐字对齐（旧六 kind 前缀保持）', () => {
  const host = [...hostStore.SIDECAR_KINDS];
  assert.deepEqual(host.slice(0, 6), OLD_SIX, '旧六 kind 前缀逐字保持');
  assert.deepEqual(host, [...mainStore.SIDECAR_KINDS], 'host 白名单与主链八 kind 逐字一致');
  assert.equal(host.length, 8);
  assert.equal(host.includes('collections'), true);
  assert.equal(host.includes('tags'), true);
});

/* ② 契约镜像同源：host 导出的三个 NX 定义与主链导出、与 schema/sidecar.schema.json 三方逐字一致。 */
test('ST-02 ②：host 树 NX 契约镜像与主链导出、与 schema/sidecar.schema.json 三方逐字一致', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/sidecar.schema.json'), 'utf8'));
  assert.deepEqual(hostStore.COLLECTION_ENTRY_SCHEMA, mainStore.COLLECTION_ENTRY_SCHEMA);
  assert.deepEqual(hostStore.COLLECTION_ITEM_SCHEMA, mainStore.COLLECTION_ITEM_SCHEMA);
  assert.deepEqual(hostStore.TAG_ENTRY_SCHEMA, mainStore.TAG_ENTRY_SCHEMA);
  assert.deepEqual(hostStore.COLLECTION_ENTRY_SCHEMA, schema.definitions.collectionEntry);
  assert.deepEqual(hostStore.COLLECTION_ITEM_SCHEMA, schema.definitions.collectionItem);
  assert.deepEqual(hostStore.TAG_ENTRY_SCHEMA, schema.definitions.tagEntry);
});

/* ③ host 树 collections：合法可写、非法条目回 sidecar/invalid-entry（与主链 nx01 同判据）。 */
test('ST-02 ③：host 树 collections 合法可写，非法 id/空选择集/201 项/额外键/超长标题回 invalid-entry', (t) => {
  const store = makeHostStore(t);
  const valid = collection();
  const next = store.writeSidecar('collections', (draft) => ({ ...draft, entries: [valid] }), 0);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.entries, [valid]);
  assert.deepEqual(store.readSidecar('collections').entries, [valid]);

  const invalidEntries = [
    collection({ id: 'bad-id' }),
    collection({ items: [] }),
    collection({ items: Array.from({ length: 201 }, (_, index) => ({ lecture: 'l3', blockId: `l3-ex-${index}` })) }),
    collection({ rogue: true }),
    collection({ title: 'x'.repeat(41) }),
  ];
  for (const [index, entry] of invalidEntries.entries()) {
    assertInvalid(
      () => store.writeSidecar('collections', (draft) => ({ ...draft, entries: [entry] }), 1),
      `collections#${index}`,
    );
  }
  assert.equal(store.readSidecar('collections').revision, 1, '非法写入不得推进 revision');
});

/* ④ host 树 tags：合法可写、非法条目回 sidecar/invalid-entry。 */
test('ST-02 ④：host 树 tags 合法可写，缺 addedAt/非法目标/名称超长/额外键回 invalid-entry', (t) => {
  const store = makeHostStore(t);
  const valid = tag();
  const next = store.writeSidecar('tags', (draft) => ({ ...draft, entries: [valid] }), 0);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.entries, [valid]);
  assert.deepEqual(store.readSidecar('tags').entries, [valid]);

  const invalidEntries = [
    tag({ targets: [{ lecture: 'l3', blockId: 'l3-ex-2' }] }),
    tag({ targets: [{ lecture: 'bad', blockId: 'l3-ex-2', addedAt: ISO }] }),
    tag({ name: '签'.repeat(33) }),
    tag({ rogue: true }),
    tag({ targets: [{ lecture: 'l3', blockId: 'not-a-block', addedAt: ISO }] }),
  ];
  for (const [index, entry] of invalidEntries.entries()) {
    assertInvalid(() => store.writeSidecar('tags', (draft) => ({ ...draft, entries: [entry] }), 1), `tags#${index}`);
  }
  assert.equal(store.readSidecar('tags').revision, 1, '非法写入不得推进 revision');
});

/* ⑤ 合法八 kind 读行为不变（占位信封），ST-01 的未知/穿越 kind 拒绝不回退。 */
test('ST-02 ⑤：host 树八 kind 缺文件仍是占位信封；未知/穿越 kind 仍被读入口白名单拒', (t) => {
  const store = makeHostStore(t);
  for (const kind of hostStore.SIDECAR_KINDS) {
    const env = store.readSidecar(kind);
    assert.equal(env.kind, kind);
    assert.equal(env.revision, 0, `${kind} 缺文件 revision 仍为 0`);
    assert.deepEqual(env.entries, []);
    assert.deepEqual(env.lectures, {});
    assert.deepEqual(env.ops, []);
    assert.equal(env.updatedAt, '1970-01-01T00:00:00.000Z');
  }
  for (const kind of ['nope', '../outside-secret', '..\\outside-secret', '']) {
    const err = capture(() => store.readSidecar(kind));
    assert.ok(err, `kind=${JSON.stringify(kind)} 必须被读入口拒`);
    assert.equal(err.code, 'sidecar/invalid-entry', `kind=${JSON.stringify(kind)} 分类码`);
    assert.equal(
      err.message,
      `未知 sidecar 类型：${kind}；允许值：${hostStore.SIDECAR_KINDS.join(', ')}。`,
      `kind=${JSON.stringify(kind)} 消息逐字同形`,
    );
  }
});

/* ⑥ host 树外部语义回到 ST-01 前：tags 的 data.remove → not-found、data.removeWhere → ok 零匹配；
 * 未知 kind 仍按 tk34/tk209 锁定口径回 bad-request。
 * 注：phase2-operations 的 removeKind 枚举只含 marks/bookmarks/wrongbook/tags（两棵树同源），
 * collections 不在该操作枚举内，由 op schema 层先拦，与本任务无关，故此处只取 tags。 */
test('ST-02 ⑥：host 树 tags 回到 ST-01 前语义（not-found / ok），未知 kind 仍 bad-request', async () => {
  seedProject();
  const { service, intentQueue } = makeHostService();
  const dispatch = (op, params = {}, extra = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'tk210' }, ...extra });

  for (const kind of ['tags']) {
    const remove = await dispatch(
      'data.remove',
      { kind, ids: ['x-1'] },
      { expectedRevision: { kind, revision: 0 }, acknowledge: true },
    );
    assert.equal(remove.ok, false, `data.remove kind=${kind} 应失败（条目不存在）`);
    assert.equal(
      remove.error.reason,
      'not-found',
      `data.remove kind=${kind} 期望 not-found，实际 ${remove.error.reason}`,
    );
    assert.equal(remove.error.code, 'math-lecture/not-found');
    assert.match(remove.error.message, /none of the requested entries exist/);

    const removeWhere = await dispatch(
      'data.removeWhere',
      { kind, filter: { name: 'x' }, acknowledge: true },
      { expectedRevision: { kind, revision: 0 } },
    );
    assert.equal(removeWhere.ok, true, `data.removeWhere kind=${kind}: ${JSON.stringify(removeWhere.error)}`);
    assert.equal(removeWhere.data.matched, 0);
    assert.equal(removeWhere.data.removed, 0);
    assert.equal(typeof removeWhere.data.revision, 'number');
  }

  /* 合法 kind 的既有行为不变：marks 仍是 not-found / ok 零匹配 */
  const marksRemove = await dispatch(
    'data.remove',
    { kind: 'marks', ids: ['x-1'] },
    { expectedRevision: { kind: 'marks', revision: 0 }, acknowledge: true },
  );
  assert.equal(marksRemove.error.reason, 'not-found', `marks 行为不变，实际 ${marksRemove.error.reason}`);
  /* D-43 白名单：marks 的合法过滤键是 lecture/color/keyword（name 只属 tags），此处改用 keyword 保持旧行为口径。 */
  const marksWhere = await dispatch(
    'data.removeWhere',
    { kind: 'marks', filter: { keyword: 'x' }, acknowledge: true },
    { expectedRevision: { kind: 'marks', revision: 0 } },
  );
  assert.equal(marksWhere.ok, true, `marks removeWhere: ${JSON.stringify(marksWhere.error)}`);
  assert.equal(marksWhere.data.matched, 0);

  /* 未知 kind 的锁定口径不变：data.batch 同 kind 路径仍 bad-request / unknown sidecar kind <k> */
  const batch = await dispatch(
    'data.batch',
    { steps: [{ op: 'data.remove', params: { kind: 'nope', ids: ['x'] } }], stopOnError: true },
    { expectedRevision: { kind: 'nope', revision: 0 } },
  );
  assert.equal(batch.ok, false);
  assert.equal(batch.error.reason, 'bad-request', `期望 bad-request，实际 ${batch.error.reason}`);
  assert.equal(batch.error.code, 'gateway/bad-request');
  assert.match(batch.error.message, /unknown sidecar kind nope/);

  /* 未知 kind 不得在 sidecarDir 落盘 */
  const sidecarDir = path.join(FIXTURE_ROOT, 'data', 'sidecar');
  const sidecarFiles = fs.existsSync(sidecarDir) ? fs.readdirSync(sidecarDir) : [];
  assert.equal(
    sidecarFiles.some((name) => name.startsWith('nope')),
    false,
    `未知 kind 不得落盘（实际 ${JSON.stringify(sidecarFiles)}）`,
  );
  intentQueue.dispose();
});

/* ── ST-02 步骤②（Lead D-28 批准形态）：data.batch 入口按 step.op 注册表 schema 派生的
 * 合法 kind 集预检。以下三条锁定预检的**独立贡献**：kind 在全局 SIDECAR_KINDS 内、但不在该
 * step.op 的枚举内（collections 不在 removeKind 内）——ST-01 的读入口白名单与 writeEnvelope
 * 边界映射都拦不住它（全局合法），预检前会放行甚至落盘。 ── */

/* ⑦ 主链：同 kind 路径 + 混合（非同 kind）路径都回锁定口径，且写前拦下不落盘。 */
test('ST-02 ⑦：主链 batch 步骤 kind 全局合法但不在该 op 枚举内 → bad-request + unknown sidecar kind <k>，不落盘', async () => {
  seedProject();
  const { service, intentQueue } = makeMainService();
  const dispatch = (op, params = {}, extra = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'tk210' }, ...extra });

  assert.equal(mainStore.SIDECAR_KINDS.includes('collections'), true, '前提：collections 在全局八 kind 内');
  assert.equal(mainStore.SIDECAR_KINDS.includes('progress'), true, '前提：progress 在全局八 kind 内');

  /* 同 kind 路径（单步 data.remove，无 dryRun）：预检前会经 writeEnvelope 写空信封并返回 ok */
  const sameKind = await dispatch(
    'data.batch',
    { steps: [{ op: 'data.remove', params: { kind: 'collections', ids: ['col-x'] } }], stopOnError: true },
    { expectedRevision: { kind: 'collections', revision: 0 }, acknowledge: true },
  );
  assert.equal(sameKind.ok, false, 'op 枚举外 kind 的批量写必须被拒');
  assert.equal(sameKind.error.reason, 'bad-request', `期望 bad-request，实际 ${sameKind.error.reason}`);
  assert.equal(sameKind.error.code, 'gateway/bad-request');
  assert.match(sameKind.error.message, /unknown sidecar kind collections/);

  /* 混合路径（两种 kind → 非 sameKind，逐 step dispatch）：预检前是子 op schema 的
   * 'operation input validation failed'，预检后统一为锁定口径 */
  const mixed = await dispatch(
    'data.batch',
    {
      steps: [
        { op: 'data.remove', params: { kind: 'marks', ids: ['mk-x'] } },
        { op: 'data.remove', params: { kind: 'progress', ids: ['pg-x'] } },
      ],
      stopOnError: true,
    },
    { expectedRevision: { kind: 'marks', revision: 0 }, acknowledge: true },
  );
  assert.equal(mixed.ok, false);
  assert.equal(mixed.error.reason, 'bad-request', `期望 bad-request，实际 ${mixed.error.reason}`);
  assert.equal(mixed.error.code, 'gateway/bad-request');
  assert.match(mixed.error.message, /unknown sidecar kind progress/);

  /* 预检在写之前拦下：sidecarDir 不得出现 collections.json / progress.json */
  const files = listSidecarFiles();
  assert.equal(files.includes('collections.json'), false, `不得落盘 collections（实际 ${JSON.stringify(files)}）`);
  assert.equal(files.includes('progress.json'), false, `不得落盘 progress（实际 ${JSON.stringify(files)}）`);
  intentQueue.dispose();
});

/* ⑧ host 树：vendor 镜像同改，锁定口径与主链一致。 */
test('ST-02 ⑧：host 树 batch 步骤 kind 全局合法但不在该 op 枚举内 → 同一锁定口径，不落盘', async () => {
  seedProject();
  const { service, intentQueue } = makeHostService();
  const dispatch = (op, params = {}, extra = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'tk210' }, ...extra });

  assert.equal(hostStore.SIDECAR_KINDS.includes('collections'), true, '前提：host 树已对齐八 kind');

  const result = await dispatch(
    'data.batch',
    { steps: [{ op: 'data.remove', params: { kind: 'collections', ids: ['col-x'] } }], stopOnError: true },
    { expectedRevision: { kind: 'collections', revision: 0 }, acknowledge: true },
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request', `期望 bad-request，实际 ${result.error.reason}`);
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.match(result.error.message, /unknown sidecar kind collections/);
  const files = listSidecarFiles();
  assert.equal(files.includes('collections.json'), false, `不得落盘 collections（实际 ${JSON.stringify(files)}）`);
  intentQueue.dispose();
});

/* ⑨ 合法操作零拒绝：未声明 kind 枚举的 op（marks.add）与枚举内 kind（data.remove marks/tags）不受预检影响。 */
test('ST-02 ⑨：预检不拒合法操作（无 kind 枚举的 op、枚举内 kind 照常执行）', async () => {
  seedProject();
  /* D-114 授权扩展（ST-53）：只在 ⑨ 内补一份含「批量新标记」的块文本，让下面对 marks.add 的
   * 调用成为真正合法的操作；不动全局 seedProject 的 blocks: []（其它用例依赖空内容）。 */
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'),
    JSON.stringify({
      key: 'l1',
      blocks: [
        {
          id: 'l1-ex1-1',
          type: 'example',
          parent: null,
          order: 0,
          anchor: 'ex1-1',
          label: '例1.1',
          title: '例1.1',
          bodyHtml: '<p>批量新标记</p>',
          content: [],
        },
      ],
    }),
    'utf8',
  );
  const { service, store, intentQueue } = makeMainService();
  const dispatch = (op, params = {}, extra = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'tk210' }, ...extra });

  /* 无 kind 枚举的 op（phase3 marks.add）：预检跳过，批量写照常成功 */
  const added = await dispatch('data.batch', {
    steps: [
      {
        op: 'marks.add',
        params: { lecture: 'l1', blockId: 'l1-ex1-1', quote: '批量新标记', color: 'amber' },
        expectedRevision: { kind: 'marks', revision: 0 },
      },
    ],
    stopOnError: true,
  });
  assert.equal(added.ok, true, `marks.add 批量步不得被预检拒：${JSON.stringify(added.error)}`);
  assert.equal(store.readSidecar('marks').entries.length, 1);

  /* 枚举内 kind（tags 在 removeKind 内）：同 kind 路径照常执行（零匹配，原子无写） */
  const removed = await dispatch(
    'data.batch',
    { steps: [{ op: 'data.remove', params: { kind: 'tags', ids: ['tg-x'] } }], stopOnError: true },
    { expectedRevision: { kind: 'tags', revision: 0 }, acknowledge: true },
  );
  assert.equal(removed.ok, true, `枚举内 kind 不得被预检拒：${JSON.stringify(removed.error)}`);
  intentQueue.dispose();
});
