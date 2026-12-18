/* TK-34④ kind 白名单行为断言（口径过期裁决 D-15 / D-16）。
 *
 * 背景：REVIEW-VERIFY TK-34④ 与 recheck B08 写的判据是「`data.remove kind=tags` 仍回
 * `bad-request: unknown sidecar kind tags`，不得变成 not-found / invalid-entry」，前提是
 * 「tags 不在 SIDECAR_KINDS 六项内」。该前提按旧六 kind 描述，NX-01 已把主链扩到八 kind
 * （`src/plugin/math-lecture/lib/store.mjs:13-19` 含 tags），故判据字面在修前修后都达不到。
 *
 * lead 裁决 D-15：按「不引入回归」口径落地——kind 相关错误分类修前修后逐字不变，行为断言锁住。
 * lead 裁决 D-16：34 处读点全量直调 `service.store.read*`，不新增白名单逻辑；唯一真实分类变化
 * （`data.batch` 同 kind 路径的未知 kind：bad-request → invalid-entry）用显式断言锁住修后行为，
 * 并同时断言「写被拒、盘上数据无任何变更」。
 *
 * 数据安全：落盘一律指向 `tests/.tmp/tk34-kind/`，不读不写真实 data/sidecar。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store, SIDECAR_KINDS, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('tk34-kind');
const NOW = '2026-12-01T00:00:00.000Z';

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
  return FIXTURE_ROOT;
}

/* 生产形态 service：真实 Store + async readSidecar/writeSidecar（readSidecar 带 kind 白名单，
 * 与 index.js:1254 同口径）；无 readIndex / readContent。 */
function makeService() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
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
  return { service, store, intentQueue };
}

/* 前提锁定：主链 SIDECAR_KINDS 含 tags（NX-01 八 kind），故「tags 触发 unknown sidecar kind」
 * 这条旧六 kind 判据在当前树不成立——本文件按 D-15 的不引入回归口径断言。 */
test('TK-34④ 前提锁定：主链 SIDECAR_KINDS 已含 tags（NX-01 八 kind），旧六 kind 判据口径过期', () => {
  assert.equal(SIDECAR_KINDS.includes('tags'), true, 'tags 已在白名单内');
  assert.equal(SIDECAR_KINDS.includes('collections'), true);
  assert.equal(SIDECAR_KINDS.length, 8);
});

/* D-15：kind=tags 三条操作的错误分类修前修后逐字不变（handler 改直调 store 不影响它们）。 */
test('TK-34④ D-15：kind=tags 三条操作分类修前修后逐字不变（not-found / ok / not-found）', async () => {
  seedProject();
  const { service, intentQueue } = makeService();
  const dispatch = (op, params = {}, extra = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'tk34' }, ...extra });

  /* data.remove kind=tags：条目不存在 → not-found（不是 bad-request，也不是 invalid-entry） */
  const remove = await dispatch(
    'data.remove',
    { kind: 'tags', ids: ['tg-x'], acknowledge: true },
    { expectedRevision: { kind: 'tags', revision: 0 } },
  );
  assert.equal(remove.ok, false);
  assert.equal(remove.error.reason, 'not-found', `期望 not-found，实际 ${remove.error.reason}`);
  assert.equal(remove.error.code, 'math-lecture/not-found');
  assert.match(remove.error.message, /none of the requested entries exist/);

  /* data.removeWhere kind=tags：零匹配 → ok（matched:0, removed:0） */
  const removeWhere = await dispatch(
    'data.removeWhere',
    { kind: 'tags', filter: { name: 'x' }, acknowledge: true },
    { expectedRevision: { kind: 'tags', revision: 0 } },
  );
  assert.equal(removeWhere.ok, true, JSON.stringify(removeWhere.error));
  assert.equal(removeWhere.data.matched, 0);
  assert.equal(removeWhere.data.removed, 0);
  assert.equal(typeof removeWhere.data.revision, 'number', 'revision 是数字（修前是 undefined）');

  /* data.undo kind=tags：撤销栈空 → not-found */
  const undo = await dispatch(
    'data.undo',
    { kind: 'tags', steps: 1 },
    { expectedRevision: { kind: 'tags', revision: 0 } },
  );
  assert.equal(undo.ok, false);
  assert.equal(undo.error.reason, 'not-found', `期望 not-found，实际 ${undo.error.reason}`);
  assert.match(undo.error.message, /undo stack is empty for tags/);
  intentQueue.dispose();
});

/* D-15：枚举外 kind 由 schema 层先拦，分类逐字不变。 */
test('TK-34④ D-15：data.remove 传枚举外 kind 仍是 bad-request（schema 层先拦）', async () => {
  seedProject();
  const { service, intentQueue } = makeService();
  const result = await service.bus.dispatch({
    v: 1,
    op: 'data.remove',
    params: { kind: 'nope', ids: ['x'] },
    ctx: { caller: 'tool', traceId: 'tk34' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request', `期望 bad-request，实际 ${result.error.reason}`);
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.match(result.error.message, /operation input validation failed/);
  intentQueue.dispose();
});

/* D-16：data.batch 同 kind 路径的未知 kind。
 * 修前：writeEnvelope 经 service.readSidecar 读，被读边界白名单拦成
 *       bad-request: unknown sidecar kind <k>。
 * 修后（ST-11 修后机制口径）：分类**仍为** bad-request / gateway/bad-request /
 *       「unknown sidecar kind <k>」——step.params.kind 已按注册表声明集（9 值）在 schema 层
 *       原生收紧（applyBatchStepKindSchema，见 phase2-operations.mjs），注册表未声明的 kind
 *       （本用例的 nope）在进 handler 前即被 schema 拒绝，拒绝消息由 operation.validationMessage
 *       生成，与预检口径逐字一致（与 index.js:1253-1255 同口径）。故**分类逐字不变**，不构成回归；
 *       store.readSidecar 读边界与 readSidecarKindChecked 映射保留为纵深防御。
 * 同时断言：写被拒、盘上数据无任何变更、未知 kind 不落盘。
 * 另核一项越界面（ST-01 修后口径）：store.readSidecar 入口已加与写入口同形的 kind 白名单，
 * kind 含 `../` 时读点即抛 sidecar/invalid-entry、不再读到 sidecarDir 之外的文件（穿越读被拒，
 * 不外泄外部内容）；写路径的 kind 白名单仍在写入前拒掉整条写入，外部文件未被改写、未知 kind
 * 未落盘。穿越读的行为断言见本文件「kind 含 ../ 的批量写被白名单拒」用例。 */
test('TK-34④ D-16：data.batch 同 kind 未知 kind 修后分类逐字不变（bad-request），写被拒、盘上无变更', async () => {
  seedProject();
  const { service, store, intentQueue } = makeService();
  /* 预置一条 marks，确认未知 kind 的批量写不会牵连已有数据 */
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

  const result = await service.bus.dispatch({
    v: 1,
    op: 'data.batch',
    params: {
      steps: [{ op: 'data.remove', params: { kind: 'nope', ids: ['x'] } }],
      stopOnError: true,
    },
    ctx: { caller: 'tool', traceId: 'tk34' },
    expectedRevision: { kind: 'nope', revision: 0 },
    acknowledge: true,
  });

  /* 分类：bad-request（修前修后逐字一致，不构成回归） */
  assert.equal(result.ok, false, '未知 kind 的批量写必须被拒');
  assert.equal(result.error.reason, 'bad-request', `期望 bad-request，实际 ${result.error.reason}`);
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.match(result.error.message, /unknown sidecar kind nope/, `消息逐字不变：${result.error.message}`);

  /* 写被拒：盘上既有数据逐字不变 */
  const after = fs.readFileSync(marksPath, 'utf8');
  assert.equal(after, before, '未知 kind 被拒后 marks.json 逐字不变');
  assert.equal(store.readSidecar('marks').entries.length, 1, '原有标记仍在');
  /* 未知 kind 不得在 sidecarDir 里落下任何文件 */
  const sidecarFiles = fs.readdirSync(path.join(FIXTURE_ROOT, 'data', 'sidecar'));
  assert.equal(
    sidecarFiles.some((name) => name.startsWith('nope')),
    false,
    `未知 kind 不得落盘（实际 ${JSON.stringify(sidecarFiles)}）`,
  );
  intentQueue.dispose();
});

/* 越界面行为断言（ST-01 修后口径）：kind 含 `../` 时 store.readSidecar 已被读入口白名单拒
 * （抛 sidecar/invalid-entry，不外泄外部内容），但写路径的 kind 白名单在写入前拒掉整条操作，
 * 外部文件与 sidecar 目录都不变。 */
test('TK-34④ D-16：kind 含 ../ 的批量写被白名单拒，外部文件与 sidecar 目录均不变', async () => {
  seedProject();
  const { service, store, intentQueue } = makeService();
  /* 在 sidecarDir 之外放一份穿越目标 */
  const outsideFile = path.join(FIXTURE_ROOT, 'data', 'outside-secret.json');
  fs.mkdirSync(path.dirname(outsideFile), { recursive: true });
  fs.writeFileSync(
    outsideFile,
    JSON.stringify({
      schemaVersion: '1.0.0',
      kind: 'outside',
      revision: 7,
      entries: [{ id: 'SECRET-ENTRY', lecture: 'l1', blockId: 'l1-ex1-1' }],
    }),
    'utf8',
  );
  const outsideBefore = fs.readFileSync(outsideFile, 'utf8');

  /* ST-01（Lead 裁决 D-21）：读入口已加 kind 白名单，`../` 不再能读出 sidecarDir 之外的文件 */
  assert.throws(
    () => store.readSidecar('../outside-secret'),
    (err) => err.code === 'sidecar/invalid-entry' && !String(err.message).includes('SECRET-ENTRY'),
    '读入口必须拒绝穿越 kind，且不得外泄外部文件内容',
  );

  const result = await service.bus.dispatch({
    v: 1,
    op: 'data.batch',
    params: {
      steps: [{ op: 'data.remove', params: { kind: '../outside-secret', ids: ['SECRET-ENTRY'] } }],
      stopOnError: true,
    },
    ctx: { caller: 'tool', traceId: 'tk34' },
    expectedRevision: { kind: '../outside-secret', revision: 7 },
    acknowledge: true,
  });
  assert.equal(result.ok, false, '穿越 kind 的批量写必须被拒');
  assert.equal(result.error.reason, 'bad-request', `期望 bad-request，实际 ${result.error.reason}`);
  assert.match(result.error.message, /unknown sidecar kind/);

  /* 外部文件与 sidecar 目录逐字不变 */
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), outsideBefore, '外部文件未被改写');
  const sidecarDir = path.join(FIXTURE_ROOT, 'data', 'sidecar');
  const sidecarFiles = fs.existsSync(sidecarDir) ? fs.readdirSync(sidecarDir) : [];
  assert.equal(
    sidecarFiles.some((name) => name.includes('outside-secret')),
    false,
    `穿越 kind 不得在 sidecarDir 落盘（实际 ${JSON.stringify(sidecarFiles)}）`,
  );
  intentQueue.dispose();
});
