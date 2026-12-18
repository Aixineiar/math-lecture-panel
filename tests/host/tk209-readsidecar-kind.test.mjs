/* ST-01（补充任务，随 W2 派发）：`store.readSidecar(kind)` 入口的 kind 白名单。
 *
 * 背景：W1 fix-host 实测 `store.readSidecar` 直接拼 `sidecarDir/${kind}.json`，不校验 kind，
 * `kind='../outside-secret'` 能读出 sidecarDir 之外的文件内容（只读泄露面）。写路径
 * `writeSidecar` 早已用 `SIDECAR_KINDS` 校验并抛 `sidecar/invalid-entry`。ST-01 把同一份
 * 校验下沉到读入口，两棵 lib 树（math-lecture 八 kind / host 六 kind）逐字同改。
 *
 * 外部协议分类保持：store 层抛 `sidecar/invalid-entry`。ST-11 修后，`data.batch` 的
 * step.params.kind 已按注册表声明集（9 值）在 schema 层原生收紧（applyBatchStepKindSchema），
 * 注册表未声明的 kind 在进 handler 前即被拒，拒绝消息由 operation.validationMessage 生成、
 * 与预检口径逐字一致（`bad-request` / `unknown sidecar kind <k>`，与 index.js:1253-1255 同口径）；
 * store 读边界白名单与 phase2-handlers.mjs 的 writeEnvelope 边界映射保留为纵深防御。
 * 本文件锁住这几层。
 *
 * 数据安全：全部落盘指向 `tests/.tmp/tk-supp1-readsidecar/`，不读不写真实 data/sidecar。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store, SIDECAR_KINDS, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { Store as HostStore, SIDECAR_KINDS as HOST_SIDECAR_KINDS } from '../../src/plugin/host/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('tk-supp1-readsidecar');
const NOW = '2026-12-01T00:00:00.000Z';
const SENTINEL = 'SECRET-ENTRY';

/* 建最小工程骨架，并在 sidecarDir 之外植一份含哨兵内容的 json（穿越目标）。 */
function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE_ROOT, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE_ROOT, 'src', 'content', 'l1'), { recursive: true });
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'),
    JSON.stringify({ generatedAt: NOW, chapters: [], lectures: [] }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'),
    JSON.stringify({ key: 'l1', blocks: [] }),
    'utf8',
  );
  fs.mkdirSync(path.join(FIXTURE_ROOT, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(FIXTURE_ROOT, 'data', 'outside-secret.json'),
    JSON.stringify({
      schemaVersion: '1.0.0',
      kind: 'outside',
      revision: 7,
      entries: [{ id: SENTINEL, lecture: 'l1', blockId: 'l1-ex1-1' }],
    }),
    'utf8',
  );
  return FIXTURE_ROOT;
}

function makeStore() {
  return new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
}

function makeHostStore() {
  return new HostStore({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
}

function capture(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return null;
}

/* 生产形态 service：真实 Store + async readSidecar/writeSidecar（kind 白名单与 index.js:1253/1263 同口径）。 */
function makeService(store) {
  const service = {
    config: { projectDir: FIXTURE_ROOT },
    editOpSchema: EDIT_OP_SCHEMA,
    digestCache: { budgetBytes: 1, residentBytes: 0, size: 0 },
    bus: null,
    store,
    async readSidecar(kind) {
      if (!SIDECAR_KINDS.includes(kind)) {
        const err = new Error(`unknown sidecar kind ${kind}`);
        err.code = 'gateway/bad-request';
        throw err;
      }
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      if (!SIDECAR_KINDS.includes(kind)) {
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
  const intentQueue = new IntentQueue();
  service.bus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue }),
    ...createPhase3Handlers(service, { intentQueue }),
  });
  return { service, intentQueue };
}

/* ① 穿越读被拒：修前读出哨兵内容（红），修后抛 sidecar/invalid-entry 且不外泄（绿）。 */
test('ST-01 ①：readSidecar("../outside-secret") 抛 sidecar/invalid-entry，哨兵内容不外泄', () => {
  seedProject();
  const store = makeStore();
  const outsideFile = path.join(FIXTURE_ROOT, 'data', 'outside-secret.json');
  const outsideBefore = fs.readFileSync(outsideFile, 'utf8');

  const err = capture(() => store.readSidecar('../outside-secret'));
  assert.ok(err, '穿越 kind 必须被读入口拒绝（修前此处会返回外部信封）');
  assert.equal(err.code, 'sidecar/invalid-entry');
  assert.equal(
    err.message,
    `未知 sidecar 类型：../outside-secret；允许值：${SIDECAR_KINDS.join(', ')}。`,
    '消息与 writeSidecar 逐字同形',
  );
  assert.equal(String(err.message).includes(SENTINEL), false, '错误消息不得携带外部文件内容');
  assert.equal(String(err.stack || '').includes(SENTINEL), false, '堆栈不得携带外部文件内容');
  /* 只读面：不改外部文件、不在 sidecarDir 落任何东西 */
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), outsideBefore, '外部文件未被改写');
  const sidecarDir = path.join(FIXTURE_ROOT, 'data', 'sidecar');
  const sidecarFiles = fs.existsSync(sidecarDir) ? fs.readdirSync(sidecarDir) : [];
  assert.equal(sidecarFiles.length, 0, `穿越读不得在 sidecarDir 落盘（实际 ${JSON.stringify(sidecarFiles)}）`);
});

/* ② 其它穿越形态：反斜杠分隔符、多级上溯、绝对路径、未知普通 kind。 */
test('ST-01 ②：反斜杠 / 多级上溯 / 绝对路径 / 未知普通 kind 一律抛 sidecar/invalid-entry', () => {
  seedProject();
  const store = makeStore();
  const kinds = [
    '..\\outside-secret',
    '../../outside-secret',
    '..\\..\\outside-secret',
    path.join(FIXTURE_ROOT, 'data', 'outside-secret'),
    'nope',
    '',
    'marks/../../outside-secret',
  ];
  for (const kind of kinds) {
    const err = capture(() => store.readSidecar(kind));
    assert.ok(err, `kind=${JSON.stringify(kind)} 必须被拒`);
    assert.equal(err.code, 'sidecar/invalid-entry', `kind=${JSON.stringify(kind)} 分类码`);
    assert.equal(
      err.message,
      `未知 sidecar 类型：${kind}；允许值：${SIDECAR_KINDS.join(', ')}。`,
      `kind=${JSON.stringify(kind)} 消息逐字同形`,
    );
    assert.equal(String(err.message).includes(SENTINEL), false, `kind=${JSON.stringify(kind)} 不得外泄哨兵`);
  }
});

/* ③ 读入口与写入口的消息逐字同形（同一份 SIDECAR_KINDS，不另造名单）。 */
test('ST-01 ③：readSidecar 与 writeSidecar 的未知 kind 错误逐字同形', () => {
  seedProject();
  const store = makeStore();
  const readErr = capture(() => store.readSidecar('nope'));
  const writeErr = capture(() => store.writeSidecar('nope', () => ({}), 0));
  assert.ok(readErr && writeErr);
  assert.equal(readErr.code, writeErr.code);
  assert.equal(readErr.message, writeErr.message);
  assert.equal(readErr.kind, 'nope', 'details.kind 与写入口同形');
});

/* ④ 合法 kind 行为不变：缺文件仍返回占位信封（revision 0），八个 kind 全部覆盖。 */
test('ST-01 ④：合法 kind 缺文件仍返回占位信封（revision 0），行为不变', () => {
  seedProject();
  const store = makeStore();
  for (const kind of SIDECAR_KINDS) {
    const env = store.readSidecar(kind);
    assert.equal(env.kind, kind);
    assert.equal(env.revision, 0, `${kind} 缺文件 revision 仍为 0`);
    assert.deepEqual(env.entries, []);
    assert.deepEqual(env.lectures, {});
    assert.deepEqual(env.ops, []);
    assert.equal(env.updatedAt, '1970-01-01T00:00:00.000Z');
  }
  /* 已落盘的合法 kind 照常读回 */
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-1',
          lecture: 'l1',
          blockId: 'l1-ex1-1',
          quote: '标记',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  assert.equal(store.readSidecar('marks').entries.length, 1, '合法 kind 读回不受影响');
});

/* ⑤ host 树同改：host lib store（白名单只有六 kind）读入口同样拒穿越。 */
test('ST-01 ⑤：host 树 lib/store.mjs 读入口同样拒穿越且合法 kind 行为不变', () => {
  seedProject();
  const store = makeHostStore();
  const err = capture(() => store.readSidecar('../outside-secret'));
  assert.ok(err, 'host 树穿越 kind 必须被拒');
  assert.equal(err.code, 'sidecar/invalid-entry');
  assert.equal(err.message, `未知 sidecar 类型：../outside-secret；允许值：${HOST_SIDECAR_KINDS.join(', ')}。`);
  assert.equal(String(err.message).includes(SENTINEL), false);
  for (const kind of HOST_SIDECAR_KINDS) {
    assert.equal(store.readSidecar(kind).revision, 0, `host ${kind} 缺文件仍是占位信封`);
  }
});

/* ⑥ 外部协议分类保持：data.batch 同 kind 未知 kind 仍是 bad-request / unknown sidecar kind <k>。 */
test('ST-01 ⑥：data.batch 同 kind 未知 kind 外部仍是 bad-request（unknown sidecar kind），盘上无变更', async () => {
  seedProject();
  const store = makeStore();
  const { service, intentQueue } = makeService(store);
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-1',
          lecture: 'l1',
          blockId: 'l1-ex1-1',
          quote: '旧标记',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  const marksPath = path.join(FIXTURE_ROOT, 'data', 'sidecar', 'marks.json');
  const before = fs.readFileSync(marksPath, 'utf8');

  for (const kind of ['nope', '../outside-secret']) {
    const result = await service.bus.dispatch({
      v: 1,
      op: 'data.batch',
      params: { steps: [{ op: 'data.remove', params: { kind, ids: ['x'] } }], stopOnError: true },
      ctx: { caller: 'tool', traceId: 'st01' },
      expectedRevision: { kind, revision: 0 },
    });
    assert.equal(result.ok, false, `kind=${kind} 的批量写必须被拒`);
    assert.equal(result.error.reason, 'bad-request', `kind=${kind} 期望 bad-request，实际 ${result.error.reason}`);
    assert.equal(result.error.code, 'gateway/bad-request');
    assert.match(
      result.error.message,
      new RegExp(`unknown sidecar kind ${kind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
    );
    assert.equal(fs.readFileSync(marksPath, 'utf8'), before, `kind=${kind} 被拒后 marks.json 逐字不变`);
  }
  const sidecarFiles = fs.readdirSync(path.join(FIXTURE_ROOT, 'data', 'sidecar'));
  assert.equal(
    sidecarFiles.some((name) => name.startsWith('nope') || name.includes('outside-secret')),
    false,
    `未知/穿越 kind 不得落盘（实际 ${JSON.stringify(sidecarFiles)}）`,
  );
  intentQueue.dispose();
});

/* ⑦ 未被锁定的直读点（data.read → service.readSidecar）外部仍是 bad-request，store 层抛 invalid-entry。 */
test('ST-01 ⑦：data.read 未知 kind 外部仍是 bad-request（读边界白名单先拦）', async () => {
  seedProject();
  const store = makeStore();
  const { service, intentQueue } = makeService(store);
  const result = await service.bus.dispatch({
    v: 1,
    op: 'data.read',
    params: { kind: 'nope' },
    ctx: { caller: 'tool', traceId: 'st01' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request');
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.match(result.error.message, /unknown sidecar kind nope/);
  /* store 层分类保持 sidecar/invalid-entry */
  const err = capture(() => store.readSidecar('nope'));
  assert.equal(err.code, 'sidecar/invalid-entry');
  intentQueue.dispose();
});
