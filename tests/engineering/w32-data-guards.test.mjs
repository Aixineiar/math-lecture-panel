/* W2（task-9）验收：D-34 数据删除确认门 / D-35 data.batch 幂等键 / D-36 data.undo 全动作 /
 * A-N03 removeWhere kind 白名单 / A-N13 partial 最终计数 / A-N15 meta.health sidecarKinds。
 * 全部夹具落系统临时目录，结束递归删除；不读不写真实 data/、out/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_MATH_LECTURE_OPERATION_SPECS, createMathLectureOperations } from '../../src/math/operations.mjs';
import {
  createPhase2Handlers,
  DATA_BATCH_IDEMPOTENCY_TTL_MS,
  DATA_BATCH_IDEMPOTENCY_CAPACITY,
  __dataBatchIdempotencyForTest,
} from '../../src/math/phase2-handlers.mjs';
import { TOOL_GROUPS } from '../../src/math/tool-definitions.mjs';
import { Store, SIDECAR_KINDS } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { buildToolDefinitions } from '../../src/plugin/math-lecture/lib/tools.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';

const AT = '2026-12-01T00:00:00.000Z';
const SOON = '2026-12-20T00:00:00.000Z';
const roots = [];
test.after(() => {
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
});

const MARK = (id, lecture = 'l1', overrides = {}) => ({
  id,
  lecture,
  blockId: `${lecture}-ex-1`,
  quote: 'alpha',
  prefix: '',
  suffix: '',
  color: 'green',
  note: 'first',
  createdAt: AT,
  ...overrides,
});
const BOOKMARK = (id, lecture = 'l1', overrides = {}) => ({
  id,
  lecture,
  blockId: `${lecture}-ex-1`,
  anchor: 'a1',
  title: '书签一',
  note: 'alpha',
  createdAt: AT,
  ...overrides,
});
const WRONG = (id, lecture = 'l1', overrides = {}) => ({
  id,
  lecture,
  blockId: `${lecture}-ex-1`,
  label: '例1.1',
  difficulty: 'easy',
  mastered: false,
  note: 'alpha',
  addedAt: AT,
  review: { stage: 0, lapses: 0, dueAt: SOON },
  ...overrides,
});
const TAG = (id, name = '重点', overrides = {}) => ({
  id,
  name,
  note: 'alpha',
  targets: [{ lecture: 'l1', blockId: 'l1-ex-1', addedAt: AT }],
  createdAt: AT,
  ...overrides,
});

function fixture(seed = {}, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-w32-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'out', 'data', 'manifest.json'),
    JSON.stringify({
      schemaVersion: '1.0.0',
      generatedAt: AT,
      chapters: [],
      lectures: [],
    }),
  );
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  for (const [kind, envelope] of Object.entries(seed)) {
    store.writeSidecar(kind, () => envelope, envelope.revision ?? 0);
  }
  const intentQueue = new IntentQueue();
  const service = {
    store,
    intentQueue,
    digestCache: { budgetBytes: 100, residentBytes: 0, size: 0 },
    phase2UndoStacks: new Map(),
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
    async wrongbookSummary() {
      return { total: 0, mastered: 0, pending: 0, byLecture: {}, byDifficulty: {}, dueQueue: [], revision: 0 };
    },
    async listExamples() {
      return { items: [], total: 0 };
    },
  };
  const handlers = { ...createPhase2Handlers(service, { intentQueue }) };
  if (options.nx) Object.assign(handlers, createNxHandlers(service));
  const bus = createMathLectureOperations(service, handlers);
  service.bus = bus;
  service.operationBus = bus;
  return { root, store, service, bus, intentQueue };
}

function dispatch(env, op, params = {}, extra = {}) {
  return env.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'w32' }, ...extra });
}

/* ─────────── D-34：data.remove 危险分级 + 确认门 ─────────── */
test('W2/D-34 元数据：data.remove 升 danger、收 acknowledge、DANGER_ACTIONS/描述同步', () => {
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'data.remove');
  assert.equal(spec.kind, 'danger');
  assert.equal(spec.confirm, 'risk-confirmation');
  assert.equal(spec.input.properties.acknowledge.type, 'boolean');
  assert.equal(spec.input.properties.acknowledge.default, false);
  assert.equal(spec.parameters.includes('acknowledge'), true);
  assert.match(spec.description.zh, /acknowledge:true/);
  assert.match(spec.description.en, /acknowledge:true/);
  const dataGroup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_data');
  const removeAction = dataGroup.actions.find((action) => action.op === 'data.remove');
  assert.equal(removeAction.dangerous, true, 'data.remove 进 DANGER_ACTIONS');
  assert.equal(removeAction.kind, 'danger');
  assert.deepEqual(
    TOOL_GROUPS.flatMap((group) =>
      group.actions.filter((action) => action.dangerous).map((action) => action.op),
    ).sort(),
    ['data.remove', 'data.removeWhere', 'export.run', 'tags.delete'],
  );
  assert.match(dataGroup.description, /action=remove[^；]*acknowledge:true/);
  assert.match(dataGroup.description, /data\.remove[^；]*data\.removeWhere[^；]*acknowledge:true/);
});

test('W2/D-34 data.remove：无 ack 先于存在性拒绝且零写入；envelope/params ack 与工具通道均可确认', async () => {
  const env = fixture({
    marks: { entries: [MARK('m1'), MARK('m2', 'l2', { color: 'amber' })] },
    bookmarks: { entries: [BOOKMARK('b1')] },
    tags: { entries: [TAG('tg-1764600000000-001')] },
    wrongbook: { entries: [WRONG('w1')] },
  });
  const rev = (kind) => env.store.readSidecar(kind).revision;
  const before = { marks: rev('marks'), bookmarks: rev('bookmarks'), tags: rev('tags'), wrongbook: rev('wrongbook') };

  for (const kind of ['marks', 'bookmarks', 'tags', 'wrongbook']) {
    const denied = await dispatch(env, 'data.remove', { kind, ids: ['nope'] });
    assert.equal(denied.ok, false, `${kind}: 无 ack 必须被拒`);
    assert.equal(denied.error.reason, 'confirmation-required', `${kind}: 确认门先于存在性（即使 id 不存在也拒）`);
    assert.equal(rev(kind), before[kind], `${kind}: 被拒零写入`);
  }
  for (const kind of ['marks', 'bookmarks', 'tags', 'wrongbook']) assert.equal(rev(kind), before[kind]);

  const viaEnvelope = await dispatch(env, 'data.remove', { kind: 'bookmarks', ids: ['b1'] }, { acknowledge: true });
  assert.equal(viaEnvelope.ok, true, JSON.stringify(viaEnvelope.error));
  assert.equal(viaEnvelope.data.removed, 1);
  assert.equal(rev('bookmarks'), before.bookmarks + 1);

  const viaParams = await dispatch(env, 'data.remove', {
    kind: 'tags',
    ids: ['tg-1764600000000-001'],
    acknowledge: true,
  });
  assert.equal(viaParams.ok, true, JSON.stringify(viaParams.error));
  assert.equal(viaParams.data.removed, 1);
  assert.equal(rev('tags'), before.tags + 1);

  /* 工具通道：不给 acknowledge 拒；给了才删；入参 schema 暴露 acknowledge。 */
  const toolDef = buildToolDefinitions(env.service).find((def) => def.name === 'math_lecture_data');
  assert.ok(toolDef.parameters.properties.acknowledge, '工具参数表含 acknowledge');
  await assert.rejects(
    () => toolDef.execute({ action: 'remove', kind: 'marks', ids: ['m1'] }),
    (err) => err.reason === 'confirmation-required',
  );
  assert.equal(rev('marks'), before.marks, '工具无 ack 零写入');
  const removed = await toolDef.execute({ action: 'remove', kind: 'marks', ids: ['m1'], acknowledge: true });
  assert.equal(removed.removed, 1);
  assert.deepEqual(
    env.store.readSidecar('marks').entries.map((entry) => entry.id),
    ['m2'],
  );
  assert.equal(rev('wrongbook'), before.wrongbook, '其它 kind 不受影响');
});

test('W2/D-34 data.batch：任一 data.remove/removeWhere 步骤无确认在 kind 预检/派发/原子写前整批拒绝零写入', async () => {
  const env = fixture({
    marks: { entries: [MARK('m1'), MARK('m2', 'l2', { color: 'amber' })] },
    bookmarks: { entries: [BOOKMARK('b1')] },
  });
  const snapshot = () => ({
    marks: env.store.readSidecar('marks'),
    bookmarks: env.store.readSidecar('bookmarks'),
  });
  const before = snapshot();

  const sameKind = await dispatch(env, 'data.batch', {
    steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['m1'] } }],
  });
  assert.equal(sameKind.ok, false);
  assert.equal(sameKind.error.reason, 'confirmation-required');
  assert.equal(env.store.readSidecar('marks').revision, before.marks.revision);

  const crossKind = await dispatch(env, 'data.batch', {
    stopOnError: false,
    steps: [
      { op: 'data.remove', params: { kind: 'marks', ids: ['m1'] } },
      { op: 'data.removeWhere', params: { kind: 'bookmarks', filter: { lecture: 'l1' } } },
    ],
  });
  assert.equal(crossKind.ok, false);
  assert.equal(crossKind.error.reason, 'confirmation-required');
  assert.equal(env.store.readSidecar('marks').revision, before.marks.revision);
  assert.equal(env.store.readSidecar('bookmarks').revision, before.bookmarks.revision);

  /* 确认门先于 kind 预检：schema 合法但不在 data.remove 枚举内的 kind（collections）作为删除步且无 ack 时，
   * 也先回 confirmation-required，且零写入（有 ack 时才轮到 kind 预检回 bad-request，见 tk210）。 */
  const gateBeforeKind = await dispatch(env, 'data.batch', {
    steps: [{ op: 'data.remove', params: { kind: 'collections', ids: ['x'] } }],
  });
  assert.equal(gateBeforeKind.ok, false);
  assert.equal(gateBeforeKind.error.reason, 'confirmation-required', '确认门先于 kind 预检');

  /* 只有非删除步骤不需要 ack。 */
  const readOnly = await dispatch(env, 'data.batch', {
    steps: [{ op: 'meta.catalog', params: {} }],
  });
  assert.equal(readOnly.ok, true, JSON.stringify(readOnly.error));
  assert.equal(readOnly.data.committed, 1);
  assert.equal(readOnly.data.failed, 0);

  /* 每个危险步骤各自 params.acknowledge:true 也视为已确认（跨 kind 逐 step 派发）。 */
  const stepAck = await dispatch(env, 'data.batch', {
    stopOnError: false,
    steps: [
      { op: 'data.remove', params: { kind: 'marks', ids: ['m1'], acknowledge: true } },
      { op: 'data.removeWhere', params: { kind: 'bookmarks', filter: { lecture: 'l1' }, acknowledge: true } },
    ],
  });
  assert.equal(stepAck.ok, true, JSON.stringify(stepAck.error));
  assert.equal(stepAck.data.committed, 2);
  assert.equal(stepAck.data.failed, 0);
  assert.deepEqual(
    env.store.readSidecar('marks').entries.map((entry) => entry.id),
    ['m2'],
  );
  assert.deepEqual(env.store.readSidecar('bookmarks').entries, []);

  /* 顶层 acknowledge:true：same-kind 原子路径正常。 */
  const atomic = await dispatch(env, 'data.batch', {
    acknowledge: true,
    steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['m2'] } }],
  });
  assert.equal(atomic.ok, true, JSON.stringify(atomic.error));
  assert.equal(atomic.data.atomic, true);
  assert.deepEqual(env.store.readSidecar('marks').entries, []);

  /* 仅含 removeWhere 的批无 ack 也拒。 */
  const removeWhereDenied = await dispatch(env, 'data.batch', {
    steps: [{ op: 'data.removeWhere', params: { kind: 'bookmarks', filter: { lecture: 'l1' } } }],
  });
  assert.equal(removeWhereDenied.ok, false);
  assert.equal(removeWhereDenied.error.reason, 'confirmation-required');
});

/* ─────────── A-N03：removeWhere filter 白名单 ─────────── */
test('W2/A-N03 data.removeWhere：按 kind 白名单，未知键/空对象/空或纯空白 keyword/坏值均 bad-request 零写入', async () => {
  const env = fixture({
    marks: { entries: [MARK('m1', 'l1', { color: 'green' }), MARK('m2', 'l2', { color: 'amber' })] },
    bookmarks: { entries: [BOOKMARK('b1')] },
    wrongbook: { entries: [WRONG('w1')] },
    tags: { entries: [TAG('tg-1764600000000-001')] },
  });
  const revisions = () =>
    Object.fromEntries(
      ['marks', 'bookmarks', 'wrongbook', 'tags'].map((kind) => [kind, env.store.readSidecar(kind).revision]),
    );
  const before = revisions();

  const invalid = [
    ['marks', { blockId: 'l1-ex-1' }],
    ['marks', { note: '不存在' }],
    ['marks', {}],
    ['marks', { keyword: '' }],
    ['marks', { keyword: '   ' }],
    ['marks', { color: 'red' }],
    ['marks', { lecture: 'bad' }],
    ['bookmarks', { color: 'green' }],
    ['bookmarks', { title: 'x' }],
    ['wrongbook', { blockId: 'l1-ex-1' }],
    ['wrongbook', { mastered: 'false' }],
    ['wrongbook', { difficulty: 'impossible' }],
    ['wrongbook', { dueBefore: 'not-a-date' }],
    ['wrongbook', { dueBefore: '2026-13-99T99:99:99Z' }],
    ['tags', { blockId: 'l1-ex-1' }],
    ['tags', { name: '' }],
  ];
  for (const [kind, filter] of invalid) {
    const res = await dispatch(env, 'data.removeWhere', { kind, filter, acknowledge: true, dryRun: true });
    assert.equal(res.ok, false, `${kind} ${JSON.stringify(filter)} 必须被拒`);
    assert.equal(res.error.reason, 'bad-request', `${kind} ${JSON.stringify(filter)} 错因应为 bad-request`);
  }
  /* 形状先于确认门：非法 filter 无 ack 也是 bad-request（不是 confirmation-required）。 */
  const shapeFirst = await dispatch(env, 'data.removeWhere', { kind: 'marks', filter: { blockId: 'l1-ex-1' } });
  assert.equal(shapeFirst.ok, false);
  assert.equal(shapeFirst.error.reason, 'bad-request');
  assert.deepEqual(revisions(), before, '所有被拒调用零写入');

  /* 合法过滤 + dryRun：只报 matched/ids/removed:0，不写盘；仍须 acknowledge:true。 */
  const dryDenied = await dispatch(env, 'data.removeWhere', { kind: 'marks', filter: { lecture: 'l1' }, dryRun: true });
  assert.equal(dryDenied.ok, false);
  assert.equal(dryDenied.error.reason, 'confirmation-required');
  const dry = await dispatch(env, 'data.removeWhere', {
    kind: 'marks',
    filter: { lecture: 'l1', color: 'green', keyword: 'alpha' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.error));
  assert.equal(dry.data.matched, 1);
  assert.deepEqual(dry.data.ids, ['m1']);
  assert.equal(dry.data.removed, 0);
  assert.equal(dry.data.dryRun, true);
  assert.deepEqual(revisions(), before, 'dryRun 零写入');

  const wbDry = await dispatch(env, 'data.removeWhere', {
    kind: 'wrongbook',
    filter: { mastered: false, difficulty: 'easy', dueBefore: '2026-12-31T00:00:00.000Z', keyword: 'alpha' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(wbDry.ok, true, JSON.stringify(wbDry.error));
  assert.equal(wbDry.data.matched, 1);
  const tagDry = await dispatch(env, 'data.removeWhere', {
    kind: 'tags',
    filter: { name: '重点' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(tagDry.data.matched, 1);
  const tagByLecture = await dispatch(env, 'data.removeWhere', {
    kind: 'tags',
    filter: { lecture: 'l1', keyword: 'alpha' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(tagByLecture.data.matched, 1, 'tags 的 lecture 过滤按 targets 命中');
  const tagByLectureMiss = await dispatch(env, 'data.removeWhere', {
    kind: 'tags',
    filter: { lecture: 'l9' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(tagByLectureMiss.data.matched, 0);
  const bmDry = await dispatch(env, 'data.removeWhere', {
    kind: 'bookmarks',
    filter: { lecture: 'l1' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(bmDry.data.matched, 1);

  /* 合法正式删除只删命中项。 */
  const real = await dispatch(env, 'data.removeWhere', { kind: 'marks', filter: { lecture: 'l1' }, acknowledge: true });
  assert.equal(real.ok, true, JSON.stringify(real.error));
  assert.equal(real.data.matched, 1);
  assert.equal(real.data.removed, 1);
  assert.deepEqual(
    env.store.readSidecar('marks').entries.map((entry) => entry.id),
    ['m2'],
  );
  assert.equal(env.store.readSidecar('wrongbook').entries.length, 1, '其它 kind 不受影响');
});

/* ─────────── D-36：data.undo 全动作 + collections ─────────── */
test('W2/D-36 data.undo：restore / remove / snapshot / progress-snapshot / drag-snapshot 与 collections 均可撤销', async () => {
  const env = fixture(
    {
      bookmarks: { entries: [BOOKMARK('b1'), BOOKMARK('b2', 'l2', { title: '书签二' })] },
    },
    { nx: true },
  );
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'data.undo');
  assert.deepEqual(spec.input.properties.kind.enum, [
    'marks',
    'bookmarks',
    'wrongbook',
    'tags',
    'progress',
    'drag-overlay',
    'collections',
  ]);
  assert.match(spec.description.zh, /snapshot/);
  assert.match(spec.description.en, /snapshot/);

  /* ① restore：data.remove → data.undo 恢复；再 undo 空栈 not-found。 */
  const rm = await dispatch(env, 'data.remove', { kind: 'bookmarks', ids: ['b1'], acknowledge: true });
  assert.equal(rm.ok, true, JSON.stringify(rm.error));
  const undoneRemove = await dispatch(env, 'data.undo', { kind: 'bookmarks', steps: 1 });
  assert.equal(undoneRemove.ok, true, JSON.stringify(undoneRemove.error));
  assert.equal(undoneRemove.data.undone, 1);
  assert.deepEqual(
    env.store
      .readSidecar('bookmarks')
      .entries.map((entry) => entry.id)
      .sort(),
    ['b1', 'b2'],
  );
  const empty = await dispatch(env, 'data.undo', { kind: 'bookmarks' });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.reason, 'not-found');
  assert.match(empty.error.message, /undo stack is empty for bookmarks/);

  /* ② remove（撤销新增）：模拟 marks.add 压入的 remove ids。 */
  env.store.writeSidecar('marks', () => ({ entries: [MARK('m-add')] }), 0);
  env.service.phase2UndoStacks.set('marks', [{ type: 'remove', ids: ['m-add'] }]);
  const undoAdd = await dispatch(env, 'data.undo', { kind: 'marks', steps: 1 });
  assert.equal(undoAdd.ok, true, JSON.stringify(undoAdd.error));
  assert.deepEqual(env.store.readSidecar('marks').entries, []);
  assert.equal(env.service.phase2UndoStacks.get('marks').length, 0);

  /* ③ snapshot（撤销修改，含 tags rename-merge 的多条恢复）。 */
  const original = MARK('m-edit', 'l1', { note: '原备注' });
  env.store.writeSidecar('marks', () => ({ entries: [original] }), env.store.readSidecar('marks').revision);
  env.store.writeSidecar(
    'marks',
    (current) => ({ ...current, entries: [{ ...original, note: '新备注', color: 'amber' }] }),
    env.store.readSidecar('marks').revision,
  );
  env.service.phase2UndoStacks.set('marks', [{ type: 'snapshot', entries: [{ ...original }] }]);
  const undoEdit = await dispatch(env, 'data.undo', { kind: 'marks', steps: 1 });
  assert.equal(undoEdit.ok, true, JSON.stringify(undoEdit.error));
  assert.deepEqual(env.store.readSidecar('marks').entries[0], original);

  const t1 = TAG('tg-1764600000000-001', '一');
  const t2 = TAG('tg-1764600000000-002', '二');
  env.store.writeSidecar('tags', () => ({ entries: [t1, t2] }), 0);
  env.store.writeSidecar('tags', () => ({ entries: [{ ...t1, note: '合并后' }] }), 1);
  env.service.phase2UndoStacks.set('tags', [{ type: 'snapshot', entries: [{ ...t1 }, { ...t2 }] }]);
  const undoMerge = await dispatch(env, 'data.undo', { kind: 'tags', steps: 1 });
  assert.equal(undoMerge.ok, true, JSON.stringify(undoMerge.error));
  assert.deepEqual(
    env.store.readSidecar('tags').entries.sort((a, b) => a.id.localeCompare(b.id)),
    [t1, t2],
  );

  /* ④ progress-snapshot：恢复上一版；原无记录则删除。 */
  const prevProgress = { blockId: 'l1-card-1', anchor: '', scrollRatio: 0.2, updatedAt: AT };
  env.store.writeSidecar('progress', () => ({ lectures: { l1: prevProgress } }), 0);
  env.store.writeSidecar('progress', () => ({ lectures: { l1: { ...prevProgress, scrollRatio: 0.8 } } }), 1);
  env.service.phase2UndoStacks.set('progress', [
    { type: 'progress-snapshot', lecture: 'l1', entry: { ...prevProgress } },
  ]);
  const undoProgress = await dispatch(env, 'data.undo', { kind: 'progress', steps: 1 });
  assert.equal(undoProgress.ok, true, JSON.stringify(undoProgress.error));
  assert.deepEqual(env.store.readSidecar('progress').lectures.l1, prevProgress);
  env.store.writeSidecar(
    'progress',
    (current) => ({ ...current, lectures: { ...current.lectures, l2: prevProgress } }),
    env.store.readSidecar('progress').revision,
  );
  env.service.phase2UndoStacks.set('progress', [{ type: 'progress-snapshot', lecture: 'l2', entry: null }]);
  const undoProgressAdd = await dispatch(env, 'data.undo', { kind: 'progress', steps: 1 });
  assert.equal(undoProgressAdd.ok, true, JSON.stringify(undoProgressAdd.error));
  assert.equal('l2' in env.store.readSidecar('progress').lectures, false);

  /* ⑤ drag-snapshot：恢复旧 moves；原无记录则删除。 */
  const prevDrag = { moves: [{ blockId: 'l1-note-1', parent: null, order: 0 }], updatedAt: AT };
  env.store.writeSidecar('drag-overlay', () => ({ lectures: { l1: prevDrag } }), 0);
  env.store.writeSidecar(
    'drag-overlay',
    () => ({ lectures: { l1: { moves: [{ blockId: 'l1-note-1', parent: 'l1-card-1', order: 1 }], updatedAt: SOON } } }),
    1,
  );
  env.service.phase2UndoStacks.set('drag-overlay', [{ type: 'drag-snapshot', lecture: 'l1', entry: { ...prevDrag } }]);
  const undoDrag = await dispatch(env, 'data.undo', { kind: 'drag-overlay', steps: 1 });
  assert.equal(undoDrag.ok, true, JSON.stringify(undoDrag.error));
  assert.deepEqual(env.store.readSidecar('drag-overlay').lectures.l1, prevDrag);

  /* ⑥ collections：save 压 remove → undo 删除新增条目；remove 压 restore → undo 恢复。 */
  const saved = await dispatch(env, 'collection.save', {
    title: '集合一',
    items: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.error));
  assert.deepEqual(env.service.phase2UndoStacks.get('collections').at(-1), {
    type: 'remove',
    ids: [saved.data.entry.id],
  });
  const undoneSave = await dispatch(env, 'data.undo', { kind: 'collections', steps: 1 });
  assert.equal(undoneSave.ok, true, JSON.stringify(undoneSave.error));
  assert.equal(undoneSave.data.undone, 1);
  assert.deepEqual(env.store.readSidecar('collections').entries, []);
  const undoEmpty = await dispatch(env, 'data.undo', { kind: 'collections', steps: 1 });
  assert.equal(undoEmpty.ok, false);
  assert.equal(undoEmpty.error.reason, 'not-found');

  const saved2 = await dispatch(env, 'collection.save', {
    title: '集合二',
    items: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
  });
  const removedCollection = await dispatch(env, 'collection.remove', { id: saved2.data.entry.id });
  assert.equal(removedCollection.ok, true, JSON.stringify(removedCollection.error));
  assert.deepEqual(env.store.readSidecar('collections').entries, []);
  assert.deepEqual(
    env.service.phase2UndoStacks.get('collections').map((a) => a.type),
    ['remove', 'restore'],
  );
  const restoredCollection = await dispatch(env, 'data.undo', { kind: 'collections', steps: 1 });
  assert.equal(restoredCollection.ok, true, JSON.stringify(restoredCollection.error));
  assert.deepEqual(
    env.store.readSidecar('collections').entries.map((entry) => entry.id),
    [saved2.data.entry.id],
  );
  /* 再撤一步 → 回滚这次保存（remove），集合清空：混合动作按逆序生效。 */
  const undoAllCollections = await dispatch(env, 'data.undo', { kind: 'collections', steps: 1 });
  assert.equal(undoAllCollections.ok, true, JSON.stringify(undoAllCollections.error));
  assert.deepEqual(env.store.readSidecar('collections').entries, []);
});

test('W2/D-36 data.undo：多步按逆序回滚（新增→修改 复合历史）、不可执行动作跳过不堵栈', async () => {
  const env = fixture();
  /* 新增 m3，再修改 m3：栈 [remove m3, snapshot 原值]；steps=2 必须先把 note 回滚到原值再删除，
   * 若正序应用会 snapshot 后 remove 顺序反了？——正序为 [remove(m3) 后再 snapshot 加回 m3] 会留下 m3，
   * 逆序 [snapshot 原值, remove m3] 才回到新增前。 */
  const initial = MARK('m3', 'l1', { note: 'v1' });
  env.store.writeSidecar('marks', () => ({ entries: [initial] }), 0);
  env.store.writeSidecar('marks', (current) => ({ ...current, entries: [{ ...initial, note: 'v2' }] }), 1);
  env.service.phase2UndoStacks.set('marks', [
    { type: 'remove', ids: ['m3'] },
    { type: 'snapshot', entries: [{ ...initial }] },
  ]);
  const undoTwo = await dispatch(env, 'data.undo', { kind: 'marks', steps: 2 });
  assert.equal(undoTwo.ok, true, JSON.stringify(undoTwo.error));
  assert.equal(undoTwo.data.undone, 2);
  assert.deepEqual(env.store.readSidecar('marks').entries, []);
  assert.equal(env.service.phase2UndoStacks.get('marks').length, 0);

  /* 不可执行动作（未知 type）位于栈顶：跳过并清理，不堵塞下面有效的 restore。 */
  env.store.writeSidecar('bookmarks', () => ({ entries: [BOOKMARK('b9')] }), 0);
  env.store.writeSidecar('bookmarks', () => ({ entries: [] }), 1);
  env.service.phase2UndoStacks.set('bookmarks', [
    { type: 'restore', entries: [BOOKMARK('b9')] },
    { type: 'future-unknown-action', payload: {} },
  ]);
  const skip = await dispatch(env, 'data.undo', { kind: 'bookmarks', steps: 1 });
  assert.equal(skip.ok, true, JSON.stringify(skip.error));
  assert.equal(skip.data.undone, 1);
  assert.deepEqual(
    env.store.readSidecar('bookmarks').entries.map((entry) => entry.id),
    ['b9'],
  );
  assert.equal(env.service.phase2UndoStacks.get('bookmarks').length, 0);

  /* 只有不可执行动作：清理后报 unsupported，下一次为 not-found，不留垃圾堵栈。 */
  env.service.phase2UndoStacks.set('bookmarks', [{ type: 'future-only', payload: 1 }]);
  const onlyBad = await dispatch(env, 'data.undo', { kind: 'bookmarks', steps: 1 });
  assert.equal(onlyBad.ok, false);
  assert.equal(onlyBad.error.reason, 'bad-request');
  assert.match(onlyBad.error.message, /unsupported undo action/);
  assert.equal(env.service.phase2UndoStacks.get('bookmarks').length, 0);
  const afterClean = await dispatch(env, 'data.undo', { kind: 'bookmarks', steps: 1 });
  assert.equal(afterClean.ok, false);
  assert.equal(afterClean.error.reason, 'not-found');
});

/* ─────────── D-35：data.batch 幂等键 ─────────── */
test('W2/D-35 data.batch 幂等：同键同参回放不重复执行、diagnostics.replayed、异参冲突、无键不变', async () => {
  const env = fixture({
    marks: { entries: [MARK('m1'), MARK('m2', 'l2', { color: 'amber' })] },
    bookmarks: { entries: [BOOKMARK('b1'), BOOKMARK('b2', 'l2', { title: '书签二' })] },
  });
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'data.batch');
  assert.equal(spec.idempotent, 'key');
  assert.equal(spec.input.properties.idempotencyKey.type, 'string');
  assert.equal(spec.input.properties.idempotencyKey.minLength, 1);
  assert.match(spec.description.zh, /10 分钟/);
  assert.match(spec.description.en, /10 minutes/);
  assert.equal(DATA_BATCH_IDEMPOTENCY_TTL_MS, 10 * 60 * 1000);
  assert.equal(DATA_BATCH_IDEMPOTENCY_CAPACITY, 256);

  const params = {
    idempotencyKey: 'k-1',
    stopOnError: false,
    steps: [
      { op: 'data.remove', params: { kind: 'marks', ids: ['m1'] } },
      { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b1'] } },
    ],
  };
  const first = await dispatch(env, 'data.batch', params, { acknowledge: true });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.committed, 2);
  assert.equal(first.data.failed, 0);
  assert.equal(first.data.partial, false);
  assert.equal(first.diagnostics.replayed, false, '首次执行 false');
  const revisions = () => ({
    marks: env.store.readSidecar('marks').revision,
    bookmarks: env.store.readSidecar('bookmarks').revision,
  });
  const afterFirst = revisions();
  assert.deepEqual(
    env.store.readSidecar('marks').entries.map((e) => e.id),
    ['m2'],
  );
  assert.deepEqual(
    env.store.readSidecar('bookmarks').entries.map((e) => e.id),
    ['b2'],
  );
  const eventsAfterFirst = env.store.timelineStore.readEvents().events.length;

  /* 同键同参（对象键序打乱、acknowledge 位置不同）→ 命中缓存：结果深等、不执行、不增 revision/事件。 */
  const reordered = {
    stopOnError: false,
    steps: [
      { params: { ids: ['m1'], kind: 'marks' }, op: 'data.remove' },
      { params: { ids: ['b1'], kind: 'bookmarks' }, op: 'data.remove' },
    ],
    idempotencyKey: 'k-1',
    acknowledge: true,
  };
  const replay = await dispatch(env, 'data.batch', reordered, { acknowledge: true });
  assert.equal(replay.ok, true, JSON.stringify(replay.error));
  assert.deepEqual(replay.data, first.data, '回放返回首次成功结果');
  assert.equal(replay.diagnostics.replayed, true, '回放标 diagnostics.replayed=true');
  assert.deepEqual(revisions(), afterFirst, '回放不重复执行、不改 revision');
  assert.equal(env.store.timelineStore.readEvents().events.length, eventsAfterFirst, '回放不新增时间线事件');

  /* 同键异参 → idempotency-key-conflict，不执行、不改盘、不覆盖缓存。 */
  const conflict = await dispatch(
    env,
    'data.batch',
    {
      idempotencyKey: 'k-1',
      steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['m2'] } }],
    },
    { acknowledge: true },
  );
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error.reason, 'idempotency-key-conflict');
  assert.equal(conflict.error.code, 'gateway/bad-request');
  assert.deepEqual(revisions(), afterFirst, '冲突零写入');
  assert.deepEqual(
    env.store.readSidecar('marks').entries.map((e) => e.id),
    ['m2'],
  );

  /* 无 key：每次真实执行（第二次已删无可删 → 逐 step not-found，不是回放成功）。 */
  const noKey = await dispatch(
    env,
    'data.batch',
    {
      stopOnError: false,
      steps: [
        { op: 'data.remove', params: { kind: 'marks', ids: ['m2'] } },
        { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b2'] } },
      ],
    },
    { acknowledge: true },
  );
  assert.equal(noKey.ok, true);
  assert.equal(noKey.data.committed, 2);
  const again = await dispatch(
    env,
    'data.batch',
    {
      stopOnError: false,
      steps: [
        { op: 'data.remove', params: { kind: 'marks', ids: ['m2'] } },
        { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b2'] } },
      ],
    },
    { acknowledge: true },
  );
  assert.equal(again.ok, true);
  assert.equal(again.diagnostics.replayed, false);
  assert.equal(again.data.failed, 2, '无 key 第二次真实执行，两步都 not-found');
  assert.equal(again.data.committed, 0);

  /* 无 key 但相同参数不会进缓存。 */
  assert.equal(__dataBatchIdempotencyForTest(env.service).size, 1, '仅 k-1 一条缓存');
});

test('W2/D-35 幂等：失败/部分失败不缓存；TTL 10 分钟过期；容量 256 淘汰最旧；工具层转发 envelope.idempotencyKey', async () => {
  const env = fixture({
    marks: { entries: [MARK('m1'), MARK('m2', 'l2', { color: 'amber' })] },
    bookmarks: { entries: [BOOKMARK('b1')] },
  });
  const state = __dataBatchIdempotencyForTest(env.service);

  /* 跨 kind 部分失败（先失败后成功）：不缓存，同键重试会再次真实执行。 */
  const partialParams = {
    idempotencyKey: 'k-fail',
    stopOnError: false,
    steps: [
      { op: 'data.undo', params: { kind: 'marks', steps: 1 } },
      { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b1'] } },
    ],
  };
  const failedOnce = await dispatch(env, 'data.batch', partialParams, { acknowledge: true });
  assert.equal(failedOnce.ok, true);
  assert.equal(failedOnce.data.failed, 1);
  assert.equal(failedOnce.data.committed, 1);
  assert.equal(failedOnce.data.partial, true, '先失败后成功 partial=true（A-N13）');
  assert.equal(state.has('k-fail'), false, '部分失败结果不缓存');
  const retry = await dispatch(env, 'data.batch', partialParams, { acknowledge: true });
  assert.equal(retry.diagnostics.replayed, false, '未缓存 → 重试真实执行');
  assert.equal(retry.data.failed, 2, '重试时第二步书签已删亦失败');

  /* 工具通道转发：envelope.idempotencyKey + params.idempotencyKey 双通道；同键重放不重复扣 mark。 */
  const captured = [];
  const originalDispatch = env.service.operationBus.dispatch.bind(env.service.operationBus);
  env.service.operationBus.dispatch = (envelope) => {
    captured.push({
      op: envelope.op,
      envelopeKey: envelope.idempotencyKey,
      paramsKey: envelope.params && envelope.params.idempotencyKey,
    });
    return originalDispatch(envelope);
  };
  const toolDef = buildToolDefinitions(env.service).find((def) => def.name === 'math_lecture_data');
  const markRevBefore = env.store.readSidecar('marks').revision;
  const args = {
    action: 'batch',
    idempotencyKey: 'tool-key',
    acknowledge: true,
    steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['m1'] } }],
  };
  const toolFirst = await toolDef.execute(args);
  assert.equal(toolFirst.committed, 1);
  assert.equal(env.store.readSidecar('marks').revision, markRevBefore + 1);
  assert.equal(captured[0].envelopeKey, 'tool-key', 'tools.mjs 把 idempotencyKey 写入 envelope');
  assert.equal(captured[0].paramsKey, 'tool-key', 'params 通道同时保留 idempotencyKey');
  const toolReplay = await toolDef.execute(args);
  assert.deepEqual(toolReplay, toolFirst, '工具重放返回首次结果');
  assert.equal(env.store.readSidecar('marks').revision, markRevBefore + 1, '工具重放不重复执行');
  assert.equal(state.has('tool-key'), true);

  /* TTL：过期后同键同参重新执行（不再回放），并在执行后重新缓存。 */
  const ttlParams = {
    idempotencyKey: 'k-ttl',
    steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['m2'] } }],
  };
  const firstTtl = await dispatch(env, 'data.batch', ttlParams, { acknowledge: true });
  assert.equal(firstTtl.data.committed, 1);
  assert.equal(firstTtl.diagnostics.replayed, false);
  const cachedTtl = state.get('k-ttl');
  assert.ok(cachedTtl.expiresAt > Date.now() && cachedTtl.expiresAt <= Date.now() + DATA_BATCH_IDEMPOTENCY_TTL_MS + 50);
  cachedTtl.expiresAt = Date.now() - 1;
  const expired = await dispatch(env, 'data.batch', ttlParams, { acknowledge: true });
  assert.equal(expired.ok, true);
  assert.equal(expired.diagnostics.replayed, false, '过期条目被清理，不再回放');
  assert.equal(expired.data.results[0].data.removed, 0, 'm2 已不在；真实重新执行得到 removed:0');
  assert.equal(expired.diagnostics.replayed, false);

  /* 容量 256：连续写入 257 个不同 key，最旧的被淘汰、最新的保留且可回放。 */
  const capEnv = fixture();
  const capState = __dataBatchIdempotencyForTest(capEnv.service);
  const step = { op: 'data.remove', params: { kind: 'marks', ids: ['absent'] } };
  for (let i = 0; i < DATA_BATCH_IDEMPOTENCY_CAPACITY + 1; i += 1) {
    const res = await dispatch(
      capEnv,
      'data.batch',
      { idempotencyKey: `cap-${i}`, steps: [step] },
      { acknowledge: true },
    );
    assert.equal(res.ok, true, JSON.stringify(res.error));
    assert.equal(res.diagnostics.replayed, false);
  }
  assert.equal(capState.size, DATA_BATCH_IDEMPOTENCY_CAPACITY, '缓存条目数有界 = 256');
  assert.equal(capState.has('cap-0'), false, '第 257 个键挤掉最旧键');
  assert.equal(capState.has('cap-256'), true);
  const newest = await dispatch(
    capEnv,
    'data.batch',
    { idempotencyKey: 'cap-256', steps: [step] },
    { acknowledge: true },
  );
  assert.equal(newest.diagnostics.replayed, true);
  const evictedAgain = await dispatch(
    capEnv,
    'data.batch',
    { idempotencyKey: 'cap-0', steps: [step] },
    { acknowledge: true },
  );
  assert.equal(evictedAgain.diagnostics.replayed, false, '被淘汰键按新请求执行');

  /* schema 空串非法（minLength 1）。 */
  const emptyKey = await dispatch(env, 'data.batch', { idempotencyKey: '', steps: [step] }, { acknowledge: true });
  assert.equal(emptyKey.ok, false);
  assert.equal(emptyKey.error.reason, 'bad-request');
});

/* ─────────── A-N13：partial 最终计数 ─────────── */
test('W2/A-N13 data.batch partial：先失败后成功=true；全成/全败/无成功=false', async () => {
  const env = fixture({ bookmarks: { entries: [BOOKMARK('b1'), BOOKMARK('b2', 'l2')] } });
  /* 先失败（空栈 undo）后成功（删 b1）：partial 必须 true。 */
  const failThenOk = await dispatch(
    env,
    'data.batch',
    {
      stopOnError: false,
      steps: [
        { op: 'data.undo', params: { kind: 'marks', steps: 1 } },
        { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b1'] } },
      ],
    },
    { acknowledge: true },
  );
  assert.equal(failThenOk.ok, true);
  assert.deepEqual(
    failThenOk.data.results.map((r) => r.ok),
    [false, true],
  );
  assert.equal(failThenOk.data.committed, 1);
  assert.equal(failThenOk.data.failed, 1);
  assert.equal(failThenOk.data.skipped, 0);
  assert.equal(failThenOk.data.partial, true, '先失败后成功不再误报 partial=false');
  assert.equal(failThenOk.data.summary, '已提交 1 步、跳过 0 步');

  /* 全失败（stopOnError=false）：committed=0 → partial=false。 */
  const allFail = await dispatch(
    env,
    'data.batch',
    {
      stopOnError: false,
      steps: [
        { op: 'data.undo', params: { kind: 'marks', steps: 1 } },
        { op: 'data.undo', params: { kind: 'tags', steps: 1 } },
      ],
    },
    { acknowledge: true },
  );
  assert.equal(allFail.data.committed, 0);
  assert.equal(allFail.data.failed, 2);
  assert.equal(allFail.data.partial, false);

  /* stopOnError=true 先成功后失败：有成功且失败/跳过 → true；全成功 → false。 */
  const okThenFail = await dispatch(
    env,
    'data.batch',
    {
      stopOnError: true,
      steps: [
        { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b2'] } },
        { op: 'data.undo', params: { kind: 'marks', steps: 1 } },
        { op: 'data.remove', params: { kind: 'bookmarks', ids: ['b1'] } },
      ],
    },
    { acknowledge: true },
  );
  assert.equal(okThenFail.data.committed, 1);
  assert.equal(okThenFail.data.skipped, 1);
  assert.equal(okThenFail.data.partial, true);

  const allOk = await dispatch(
    env,
    'data.batch',
    {
      steps: [{ op: 'data.remove', params: { kind: 'bookmarks', ids: ['b1'] } }],
    },
    { acknowledge: true },
  );
  assert.equal(allOk.ok, true);
  assert.equal(allOk.data.atomic, true);
  assert.equal(allOk.data.partial, false);
  assert.equal(allOk.data.committed, 1);
});

/* ─────────── A-N15：meta.health sidecarKinds ─────────── */
test('W2/A-N15 meta.health subjects[0].sidecarKinds 与 Store.SIDECAR_KINDS 逐项相等（8 项）', async () => {
  const env = fixture();
  const res = await dispatch(env, 'meta.health', { include: ['subjects'] });
  assert.equal(res.ok, true, JSON.stringify(res.error));
  const kinds = res.data.subjects[0].sidecarKinds;
  assert.equal(kinds.length, 8);
  assert.deepEqual(kinds, [...SIDECAR_KINDS]);
  assert.equal(kinds.includes('collections') && kinds.includes('tags'), true);
});
