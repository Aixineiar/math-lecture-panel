/* W1 core-state-edit 回归（task-8，D-33～D-40 / D-38 quiz append）：
 * 原 #1 anchor / #2 redo 栈与失败回滚 / #3 preview 无损 / #4 条件必填矩阵 /
 * D-39 目标块语义 / D-40 update-block 非空 + 导出一致 / #5 marks 边界空格 /
 * A-N01 判分与面板同语义 / A-N04+T11 无损输出 / A-N09 统计作用域 / quiz 显式时间线。
 *
 * 夹具只落 tests/.tmp/w1-core-state-edit-*（下），不读写真实 data/out；所有总线调用 caller:'tool'。
 * 说明：本文件不导入 client.js（其重建归 W5/W6），host 判分期望表逐项复刻
 * tests/client/tk008 与 20-reading-core.js:603-624 的面板语义。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { TimelineStore, TimelineWriteMiddleware } from '../../src/engine/node/timeline.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { uniqueFixtureRoot, writeJson } from '../host/store-fixture.mjs';

const ROOT = uniqueFixtureRoot('w1-core-state-edit');
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const NOW = '2026-12-17T00:00:00.000Z';
const AT = '2026-12-17T00:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;
const isoFromNow = (days) => new Date(Date.now() + days * DAY).toISOString();
const BUILT_L1 =
  '<!doctype html><html><body><main class="mlp-main" id="mlp-main">\n<p>旧正文</p>\n</main></body></html>';

const L1_BLOCKS = [
  {
    id: 'l1-card-1',
    type: 'card',
    parent: null,
    order: 0,
    title: '卡片一',
    content: [{ k: 'html', html: '<p>第一块 $x^2$</p>' }],
  },
  {
    id: 'l1-ex-1',
    type: 'example',
    parent: 'l1-card-1',
    order: 1,
    label: '例1.1',
    title: '极限一',
    data: { difficulty: 'easy' },
    bodyHtml: '<p>题干 求极限</p>',
    content: [{ k: 'html', html: '<p>一句话 微分学中 经济应用 较多，积分学中 较少</p>' }],
  },
  {
    id: 'l1-note-1',
    type: 'note',
    parent: null,
    order: 2,
    title: '注记',
    content: [{ k: 'html', html: '<p>前文 （注意） 定理 内容</p>' }],
  },
];
const L2_BLOCKS = [
  {
    id: 'l2-card-1',
    type: 'card',
    parent: null,
    order: 0,
    title: '卡片二',
    content: [{ k: 'html', html: '<p>第二讲</p>' }],
  },
  {
    id: 'l2-ex-1',
    type: 'example',
    parent: 'l2-card-1',
    order: 1,
    label: '例2.1',
    data: { difficulty: 'hard' },
    content: [{ k: 'html', html: '<p>导数</p>' }],
  },
];
const MANIFEST = {
  schemaVersion: '1.0.0',
  generatedAt: NOW,
  chapters: [
    { id: 'ch1', title: '第一章' },
    { id: 'ch2', title: '第二章' },
  ],
  lectures: [
    {
      key: 'l1',
      number: 1,
      title: '第一讲',
      chapterId: 'ch1',
      exampleCount: 1,
      sourceFile: '第1讲.html',
      outputFile: 'lecture-l1.html',
      blockCount: L1_BLOCKS.length,
    },
    {
      key: 'l2',
      number: 2,
      title: '第二讲',
      chapterId: 'ch2',
      exampleCount: 1,
      sourceFile: '第2讲.html',
      outputFile: 'lecture-l2.html',
      blockCount: L2_BLOCKS.length,
    },
  ],
};

let envSeq = 0;
function makeEnv(seed = {}) {
  envSeq += 1;
  const root = path.join(ROOT, `env-${envSeq}`);
  fs.rmSync(root, { recursive: true, force: true });
  writeJson(path.join(root, 'out/data/manifest.json'), MANIFEST);
  writeJson(path.join(root, 'src/content/l1/content.json'), { key: 'l1', blocks: L1_BLOCKS });
  writeJson(path.join(root, 'src/content/l2/content.json'), { key: 'l2', blocks: L2_BLOCKS });
  fs.mkdirSync(path.join(root, 'out/lectures'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out/lectures/lecture-l1.html'), BUILT_L1, 'utf8');
  for (const [kind, data] of Object.entries(seed)) writeJson(path.join(root, 'data/sidecar', `${kind}.json`), data);
  const config = { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' };
  /* W1 阶段 vendor 镜像由 W6 单点同步（本包禁改 vendor）；这里显式注入 canonical（W3 已落盘）
   * 的 TimelineStore/Middleware，等价于 W6 sync 后 Store 的默认装配，使 quiz 显式 append 可测。 */
  const timelineStore = new TimelineStore(path.join(root, 'data/sidecar'));
  const timelineMiddleware = new TimelineWriteMiddleware(timelineStore);
  const store = new Store(config, { timelineStore, timelineMiddleware });
  const intentQueue = new IntentQueue();
  const service = {
    store,
    intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    config,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = {
    ...createPhase2Handlers(service, { intentQueue }),
    ...createPhase3Handlers(service, { intentQueue }),
    ...createNxHandlers(service),
  };
  const bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => ({
      ...spec,
      ...(handlers[spec.name] ? { handler: handlers[spec.name] } : {}),
    })),
  );
  service.bus = bus;
  return { root, config, store, intentQueue, service, bus };
}

function call(env, op, params = {}, extra = {}) {
  return env.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'w1-test' }, ...extra });
}

/* 递归找自有 undefined / 非 JSON 值路径——与 DSH snapshotJsonValue 判“非无损 JSON”的机理一致：
 * JSON.stringify 会丢弃自有 undefined 属性，工具管线因此拒收整份结果。 */
function undefinedPaths(value, base = '$') {
  const dropped = [];
  const walk = (v, p) => {
    if (v === undefined) return void dropped.push(p);
    if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return void dropped.push(p);
    if (Array.isArray(v)) return v.forEach((item, index) => walk(item, `${p}[${index}]`));
    if (v && typeof v === 'object') for (const key of Object.keys(v)) walk(v[key], `${p}.${key}`);
    return undefined;
  };
  walk(value, base);
  return dropped;
}
function assertLossless(value, label) {
  assert.deepEqual(undefinedPaths(value), [], `${label}: 输出不得含自有 undefined/非 JSON 值`);
  assert.deepEqual(JSON.parse(JSON.stringify(value)), value, `${label}: JSON 往返必须深等`);
}
const wbEntry = (over = {}) => ({
  id: 'wb-l1-l1-ex-1',
  lecture: 'l1',
  blockId: 'l1-ex-1',
  label: '例1.1',
  difficulty: 'easy',
  note: '',
  mastered: false,
  addedAt: NOW,
  review: { stage: 0, lapses: 0, dueAt: isoFromNow(1) },
  ...over,
});
const wbEnvelope = (entries, revision = 0) => ({
  schemaVersion: '1.0.0',
  kind: 'wrongbook',
  revision,
  updatedAt: NOW,
  entries,
});

const updateOp = (opId, blockId, update, extra = {}) => ({
  opId,
  lecture: 'l1',
  op: 'update-block',
  at: AT,
  blockId,
  update,
  ...extra,
});

/* ───────────────────────────── D-33 anchor ───────────────────────────── */
test('W1/D-33 bookmarks.upsert：省略 anchor 保留；显式空清空；新建省略得空串', async () => {
  const env = makeEnv();
  const first = await call(env, 'bookmarks.upsert', { lecture: 'l1', blockId: 'l1-ex-1', anchor: 'e1', title: 'T1' });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.entry.anchor, 'e1');
  assert.equal(first.data.revision, 1);
  const second = await call(env, 'bookmarks.upsert', { lecture: 'l1', blockId: 'l1-ex-1', title: 'T2' });
  assert.equal(second.ok, true, JSON.stringify(second.error));
  assert.equal(second.data.entry.anchor, 'e1', '省略 anchor 不得清空既有 anchor');
  assert.equal(second.data.entry.title, 'T2');
  assert.equal(second.data.revision, 2);
  assert.equal(env.store.readSidecar('bookmarks').entries[0].anchor, 'e1', '盘上 anchor 保留');
  const cleared = await call(env, 'bookmarks.upsert', { lecture: 'l1', blockId: 'l1-ex-1', anchor: '', note: 'n' });
  assert.equal(cleared.ok, true, JSON.stringify(cleared.error));
  assert.equal(cleared.data.entry.anchor, '', '显式 anchor:"" 清空');
  assert.equal(cleared.data.revision, 3);
  assert.equal(env.store.readSidecar('bookmarks').entries[0].anchor, '');
  const fresh = await call(env, 'bookmarks.upsert', { lecture: 'l1', blockId: 'l1-note-1', title: '新书签' });
  assert.equal(fresh.ok, true, JSON.stringify(fresh.error));
  assert.equal(fresh.data.entry.anchor, '', '新建省略 anchor 得空串');
  const anchorSchema = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'bookmarks.upsert').input.properties
    .anchor;
  assert.equal(anchorSchema.default, undefined, 'anchor 不再有 schema default（避免缺省注入与显式空不可分）');
});

/* ───────────────────────────── #2 redo 栈 ───────────────────────────── */
test('W1/#2 edit.undo redo：完整 op 按原相对顺序恢复，list/stacks/导出四方一致', async () => {
  const env = makeEnv();
  const ops = [
    updateOp('op-1', 'l1-card-1', { title: 'A' }),
    {
      opId: 'op-2',
      lecture: 'l1',
      op: 'create-block',
      at: AT,
      blockId: 'l1-new-1',
      create: { type: 'note', parent: null, order: 9, content: '<p>新块 $y$</p>' },
    },
    updateOp('op-3', 'l1-ex-1', { label: '例X' }),
  ];
  for (const op of ops) {
    const applied = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(applied.ok, true, `${op.opId}: ${JSON.stringify(applied.error)}`);
  }
  assert.deepEqual(
    env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
    ['op-1', 'op-2', 'op-3'],
  );
  const stackItem = env.service.phase3EditStacks.get('l1').undo[0];
  assert.deepEqual(Object.keys(stackItem).sort(), ['index', 'inverse', 'op', 'opId'], '栈项保存完整 op 与位置');
  const undo = await call(env, 'edit.undo', { lecture: 'l1', steps: 2 });
  assert.equal(undo.ok, true, JSON.stringify(undo.error));
  assert.deepEqual(undo.data.applied, ['op-3', 'op-2']);
  assert.equal(undo.data.revision, 4);
  assert.deepEqual(undo.data.undoStackDepth, 1);
  assert.deepEqual(undo.data.redoStackDepth, 2);
  assert.deepEqual(
    env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
    ['op-1'],
  );
  const redo = await call(env, 'edit.undo', { lecture: 'l1', direction: 'redo', steps: 2 });
  assert.equal(redo.ok, true, JSON.stringify(redo.error));
  assert.deepEqual(redo.data.applied, ['op-2', 'op-3']);
  assert.equal(redo.data.undoStackDepth, 3);
  assert.equal(redo.data.redoStackDepth, 0);
  const after = env.store.readSidecar('edit-overlay');
  assert.deepEqual(
    after.ops.map((op) => op.opId),
    ['op-1', 'op-2', 'op-3'],
    'redo 按原相对顺序插回',
  );
  assert.deepEqual(after.ops[1], ops[1], '恢复的是原 op 本体');
  const list = await call(env, 'edit.list', { lecture: 'l1', include: ['ops', 'stacks'] });
  assert.deepEqual(
    list.data.ops.map((op) => op.opId),
    ['op-1', 'op-2', 'op-3'],
  );
  assert.deepEqual(list.data.stacks, { undoStack: ['op-1', 'op-2', 'op-3'], redoStack: [] });
  const exp = await call(env, 'export.run', { lecture: 'l1', include: ['edit-overlay'], acknowledge: true });
  assert.equal(exp.ok, true, JSON.stringify(exp.error));
  assert.equal(exp.data.appliedOps, 3, '导出实际应用恢复后的 3 条 op');
  assert.deepEqual([...exp.data.contentHashChanged].sort(), ['l1-card-1', 'l1-ex-1', 'l1-new-1']);
  assert.match(fs.readFileSync(path.join(env.root, exp.data.outputFile), 'utf8'), /新块 /);
});

test('W1/#2 新 apply 清空 redo；undo 全量/redo 顺序与栈深一致', async () => {
  const env = makeEnv();
  for (const op of [updateOp('op-1', 'l1-card-1', { title: 'A' }), updateOp('op-2', 'l1-ex-1', { title: 'B' })]) {
    const applied = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(applied.ok, true, JSON.stringify(applied.error));
  }
  const undo = await call(env, 'edit.undo', { lecture: 'l1', steps: 1 });
  assert.deepEqual(undo.data.applied, ['op-2']);
  assert.deepEqual(
    env.service.phase3EditStacks.get('l1').redo.map((item) => item.opId),
    ['op-2'],
  );
  const fresh = await call(env, 'edit.apply', { lecture: 'l1', op: updateOp('op-3', 'l1-card-1', { title: 'C' }) });
  assert.equal(fresh.ok, true, JSON.stringify(fresh.error));
  assert.equal(fresh.data.redoCleared, true);
  assert.deepEqual(env.service.phase3EditStacks.get('l1').redo, [], '新 apply 清空 redo');
  assert.deepEqual(
    env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
    ['op-1', 'op-3'],
  );
  const fullUndo = await call(env, 'edit.undo', { lecture: 'l1', steps: 2 });
  assert.equal(fullUndo.ok, true, JSON.stringify(fullUndo.error));
  assert.deepEqual(fullUndo.data.applied, ['op-3', 'op-1']);
  assert.equal(fullUndo.data.undoStackDepth, 0);
  assert.equal(fullUndo.data.redoStackDepth, 2);
  assert.deepEqual(env.store.readSidecar('edit-overlay').ops, []);
  const fullRedo = await call(env, 'edit.undo', { lecture: 'l1', direction: 'redo', steps: 2 });
  assert.equal(fullRedo.ok, true, JSON.stringify(fullRedo.error));
  assert.deepEqual(fullRedo.data.applied, ['op-1', 'op-3']);
  assert.deepEqual(
    env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
    ['op-1', 'op-3'],
  );
});

test('W1/#2+A-N11 undo 写入失败（过期 revision）：磁盘 ops 与内存两栈逐项不变，重试撤销原目标', async () => {
  const env = makeEnv();
  for (const op of [updateOp('op-1', 'l1-card-1', { title: 'A' }), updateOp('op-2', 'l1-ex-1', { title: 'B' })]) {
    const applied = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(applied.ok, true, JSON.stringify(applied.error));
  }
  const snapshot = () => ({
    undo: env.service.phase3EditStacks.get('l1').undo.map((item) => item.opId),
    redo: env.service.phase3EditStacks.get('l1').redo.map((item) => item.opId),
    ops: env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
  });
  const before = snapshot();
  const failed = await call(
    env,
    'edit.undo',
    { lecture: 'l1', steps: 1 },
    { expectedRevision: { kind: 'edit-overlay', revision: 0 } },
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.error.reason, 'revision-conflict');
  assert.deepEqual(snapshot(), before, '失败后内存栈与磁盘 ops 完全不变');
  const retry = await call(env, 'edit.undo', { lecture: 'l1', steps: 1 });
  assert.equal(retry.ok, true, JSON.stringify(retry.error));
  assert.deepEqual(retry.data.applied, ['op-2'], '重试仍撤销原目标 op-2');
  assert.deepEqual(snapshot().ops, ['op-1']);
});

/* ───────────────────────────── #3 preview 无损 ───────────────────────────── */
test('W1/#3 edit.list preview：五类 op/无 title 情形均无自有 undefined，JSON 往返深等', async () => {
  const env = makeEnv();
  const ops = [
    updateOp('op-1', 'l1-card-1', { title: '新标题', label: '例9.9' }),
    { opId: 'op-2', lecture: 'l1', op: 'delete-block', at: AT, blockId: 'l1-note-1' },
    { opId: 'op-3', lecture: 'l1', op: 'convert-type', at: AT, blockId: 'l1-ex-1', convert: { toType: 'note' } },
  ];
  for (const op of ops) {
    const applied = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(applied.ok, true, `${op.opId}: ${JSON.stringify(applied.error)}`);
  }
  for (const include of [['preview'], ['ops', 'preview'], ['ops', 'stacks', 'preview']]) {
    const res = await call(env, 'edit.list', { lecture: 'l1', include });
    assert.equal(res.ok, true, JSON.stringify(res.error));
    assertLossless(res.data, `edit.list include=${include.join(',')}`);
    assert.equal(res.data.preview.length, 3);
  }
  const res = await call(env, 'edit.list', { lecture: 'l1', include: ['preview'] });
  const [upd, del, conv] = res.data.preview;
  assert.deepEqual(upd, { blockId: 'l1-card-1', changeKind: 'update-block', title: '新标题', label: '例9.9' });
  assert.deepEqual(del, { blockId: 'l1-note-1', changeKind: 'delete-block' });
  assert.deepEqual(conv, { blockId: 'l1-ex-1', changeKind: 'convert-type' });
});

/* ───────────────────────────── #4 / D-40 条件矩阵 ───────────────────────────── */
test('W1/#4 五类 op 条件必填/嵌套必填全矩阵：invalid-entry + issues 指缺项，零写入', async () => {
  const env = makeEnv();
  const createOk = { type: 'note', parent: null, order: 0, content: '<p>x</p>' };
  const cases = [
    ['create 缺 blockId', { opId: 'c1', lecture: 'l1', op: 'create-block', at: AT, create: createOk }, /blockId/],
    ['create 缺 create', { opId: 'c2', lecture: 'l1', op: 'create-block', at: AT, blockId: 'l1-new-1' }, /create/],
    [
      'create 缺 type',
      {
        opId: 'c3',
        lecture: 'l1',
        op: 'create-block',
        at: AT,
        blockId: 'l1-new-1',
        create: { parent: null, order: 0, content: '<p>x</p>' },
      },
      /create\.type/,
    ],
    [
      'create 缺 parent',
      {
        opId: 'c4',
        lecture: 'l1',
        op: 'create-block',
        at: AT,
        blockId: 'l1-new-1',
        create: { type: 'note', order: 0, content: '<p>x</p>' },
      },
      /create\.parent/,
    ],
    [
      'create 缺 order',
      {
        opId: 'c5',
        lecture: 'l1',
        op: 'create-block',
        at: AT,
        blockId: 'l1-new-1',
        create: { type: 'note', parent: null, content: '<p>x</p>' },
      },
      /create\.order/,
    ],
    [
      'create 缺 content',
      {
        opId: 'c6',
        lecture: 'l1',
        op: 'create-block',
        at: AT,
        blockId: 'l1-new-1',
        create: { type: 'note', parent: null, order: 0 },
      },
      /create\.content/,
    ],
    ['update 缺 blockId', { opId: 'u1', lecture: 'l1', op: 'update-block', at: AT, update: { title: 'x' } }, /blockId/],
    ['update 缺 update', { opId: 'u2', lecture: 'l1', op: 'update-block', at: AT, blockId: 'l1-card-1' }, /update/],
    [
      'update 空对象',
      { opId: 'u3', lecture: 'l1', op: 'update-block', at: AT, blockId: 'l1-card-1', update: {} },
      /content.*title.*label.*data/,
    ],
    ['delete 缺 blockId', { opId: 'd1', lecture: 'l1', op: 'delete-block', at: AT }, /blockId/],
    [
      'convert 缺 blockId',
      { opId: 'v1', lecture: 'l1', op: 'convert-type', at: AT, convert: { toType: 'note' } },
      /blockId/,
    ],
    ['convert 缺 convert', { opId: 'v2', lecture: 'l1', op: 'convert-type', at: AT, blockId: 'l1-ex-1' }, /convert/],
    [
      'convert 缺 toType',
      { opId: 'v3', lecture: 'l1', op: 'convert-type', at: AT, blockId: 'l1-ex-1', convert: {} },
      /toType/,
    ],
    [
      'latex 缺 blockId',
      { opId: 'l1', lecture: 'l1', op: 'edit-latex', at: AT, latex: { mathIndex: 0, latex: 'x' } },
      /blockId/,
    ],
    ['latex 缺 latex 对象', { opId: 'l2', lecture: 'l1', op: 'edit-latex', at: AT, blockId: 'l1-card-1' }, /latex/],
    [
      'latex 缺 latex.latex',
      { opId: 'l3', lecture: 'l1', op: 'edit-latex', at: AT, blockId: 'l1-card-1', latex: { mathIndex: 0 } },
      /latex/,
    ],
    [
      'latex 缺定位键',
      { opId: 'l4', lecture: 'l1', op: 'edit-latex', at: AT, blockId: 'l1-card-1', latex: { latex: 'x' } },
      /mathIndex.*previous/,
    ],
  ];
  for (const [name, op, expected] of cases) {
    const result = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(result.ok, false, `${name}: 必须被拒绝`);
    assert.equal(
      result.error.reason,
      'invalid-entry',
      `${name}: 应回 invalid-entry（实际 ${JSON.stringify(result.error)}）`,
    );
    assert.ok(Array.isArray(result.error.details.issues), `${name}: details.issues 应为数组`);
    assert.ok(
      result.error.details.issues.some((issue) => expected.test(issue)),
      `${name}: issues 应指出缺项 ${expected}，实际 ${JSON.stringify(result.error.details.issues)}`,
    );
  }
  const stored = env.store.readSidecar('edit-overlay');
  assert.equal(stored.revision, 0, '全矩阵失败不增 revision');
  assert.deepEqual(stored.ops, [], '全矩阵失败不写 ops');
  assert.equal(env.store.timelineStore.readEvents().events.length, 0, '全矩阵失败不落时间线');
});

test('W1/#4 五类合法最小 op 全部成功（含嵌套结构/约束与 inverse 递归）', async () => {
  const env = makeEnv();
  const ops = [
    {
      opId: 'op-create',
      lecture: 'l1',
      op: 'create-block',
      at: AT,
      blockId: 'l1-new-1',
      create: { type: 'note', parent: 'l1-card-1', order: 3, content: '<p>新块</p>' },
    },
    updateOp('op-update', 'l1-card-1', { title: '改标题', label: '新标签' }),
    { opId: 'op-convert', lecture: 'l1', op: 'convert-type', at: AT, blockId: 'l1-ex-1', convert: { toType: 'note' } },
    {
      opId: 'op-latex',
      lecture: 'l1',
      op: 'edit-latex',
      at: AT,
      blockId: 'l1-card-1',
      latex: { mathIndex: 0, latex: 'y^2', previous: 'x^2' },
    },
    {
      opId: 'op-delete',
      lecture: 'l1',
      op: 'delete-block',
      at: AT,
      blockId: 'l1-note-1',
      inverse: {
        opId: 'op-delete-inv',
        lecture: 'l1',
        op: 'create-block',
        at: AT,
        blockId: 'l1-note-1',
        create: { type: 'note', parent: null, order: 2, content: '<p>恢复</p>' },
      },
    },
  ];
  for (const op of ops) {
    const applied = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(applied.ok, true, `${op.opId}: ${JSON.stringify(applied.error)}`);
  }
  assert.deepEqual(
    env.store.readSidecar('edit-overlay').ops.map((op) => op.opId),
    ops.map((op) => op.opId),
  );
});

test('W1/D-39 语义防线：create 唯一/parent 容器、其余目标必须存在；失败零写入', async () => {
  const env = makeEnv();
  const create = (opId, blockId, parent) => ({
    opId,
    lecture: 'l1',
    op: 'create-block',
    at: AT,
    blockId,
    create: { type: 'note', parent, order: 9, content: '<p>新</p>' },
  });
  const revision = () => env.store.readSidecar('edit-overlay').revision;
  const expectReject = async (op, reason, pattern) => {
    const beforeRev = revision();
    const res = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(res.ok, false, `${op.opId}: 应拒绝`);
    assert.equal(res.error.reason, reason, `${op.opId}: ${JSON.stringify(res.error)}`);
    assert.ok(
      (res.error.details.issues || []).some((issue) => pattern.test(issue)) || pattern.test(res.error.message),
      `${op.opId}: issues 应指出 ${pattern}，实际 ${JSON.stringify(res.error.details)}`,
    );
    assert.equal(revision(), beforeRev, `${op.opId}: 拒绝后 revision 不变`);
  };
  const createTyped = (opId, blockId, type, parent) => ({
    opId,
    lecture: 'l1',
    op: 'create-block',
    at: AT,
    blockId,
    create: { type, parent, order: 9, content: '<p>新</p>' },
  });
  await expectReject(create('bad-parent-missing', 'l1-new-a', 'l1-missing'), 'invalid-entry', /parent|not found/);
  await expectReject(create('bad-parent-type', 'l1-new-a', 'l1-note-1'), 'invalid-entry', /container/);
  await expectReject(create('bad-dup', 'l1-card-1', null), 'invalid-entry', /already exists/);
  await expectReject(updateOp('bad-update-missing', 'l1-ghost', { title: 'x' }), 'not-found', /not found/);
  await expectReject(
    { opId: 'bad-delete-missing', lecture: 'l1', op: 'delete-block', at: AT, blockId: 'l1-ghost' },
    'not-found',
    /not found/,
  );
  await expectReject(
    {
      opId: 'bad-convert-missing',
      lecture: 'l1',
      op: 'convert-type',
      at: AT,
      blockId: 'l1-ghost',
      convert: { toType: 'note' },
    },
    'not-found',
    /not found/,
  );
  await expectReject(
    {
      opId: 'bad-latex-missing',
      lecture: 'l1',
      op: 'edit-latex',
      at: AT,
      blockId: 'l1-ghost',
      latex: { mathIndex: 0, latex: 'x' },
    },
    'not-found',
    /not found/,
  );
  assert.equal(revision(), 0, '全部拒绝后 revision 仍 0');
  assert.deepEqual(env.store.readSidecar('edit-overlay').ops, []);

  /* 合法序列：新建容器 → 在新建容器里建子块 → 删除已有块后不得再作为目标 → 可重建同 id。 */
  for (const op of [
    createTyped('ok-container', 'l1-new-card', 'card', null),
    create('ok-child', 'l1-new-child', 'l1-new-card'),
    { opId: 'ok-delete', lecture: 'l1', op: 'delete-block', at: AT, blockId: 'l1-note-1' },
  ]) {
    const res = await call(env, 'edit.apply', { lecture: 'l1', op });
    assert.equal(res.ok, true, `${op.opId}: ${JSON.stringify(res.error)}`);
  }
  await expectReject(updateOp('bad-after-delete', 'l1-note-1', { title: 'x' }), 'not-found', /not found/);
  await expectReject(create('bad-dup-overlay', 'l1-new-card', null), 'invalid-entry', /already exists/);
  const recreated = await call(env, 'edit.apply', {
    lecture: 'l1',
    op: {
      opId: 'ok-recreate',
      lecture: 'l1',
      op: 'create-block',
      at: AT,
      blockId: 'l1-note-1',
      create: { type: 'note', parent: null, order: 5, content: '<p>新注记</p>' },
    },
  });
  assert.equal(recreated.ok, true, JSON.stringify(recreated.error));
});

test('W1/D-40 导出语义一致：旧盘空 update 在 export.run 预校验被拒（invalid-entry，不产出文件）', async () => {
  const env = makeEnv({
    'edit-overlay': {
      schemaVersion: '1.0.0',
      kind: 'edit-overlay',
      revision: 1,
      updatedAt: NOW,
      ops: [updateOp('legacy-empty', 'l1-card-1', {})],
    },
  });
  const res = await call(env, 'export.run', { lecture: 'l1', include: ['edit-overlay'], acknowledge: true });
  assert.equal(res.ok, false);
  assert.equal(res.error.reason, 'invalid-entry');
  assert.ok(
    (res.error.details.issues || []).some((issue) => /content.*title|anyOf/.test(issue)),
    JSON.stringify(res.error.details),
  );
  assert.equal(fs.existsSync(path.join(env.root, 'out/export/lecture-l1.html')), false, '失败不产出导出文件');
});

/* ───────────────────────────── #5 marks 边界空格 ───────────────────────────── */
test('W1/#5 marks prefix/suffix：保留自然边界空格可命中，错误边界仍拒', async () => {
  const env = makeEnv();
  const hit = await call(env, 'marks.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    quote: '微分学中 经济应用 较多',
    prefix: '一句话 ',
    suffix: '，积分学中',
  });
  assert.equal(hit.ok, true, JSON.stringify(hit.error));
  assert.equal(hit.data.created, true);
  const eq = env.store.readSidecar('marks').entries.find((e) => e.quote === '微分学中 经济应用 较多');
  assert.equal(eq.prefix, '一句话 ', '持久化的 prefix 原样保留尾随空格');
  const bothEdges = await call(env, 'marks.add', {
    lecture: 'l1',
    blockId: 'l1-note-1',
    quote: '定理',
    prefix: '（注意） ',
    suffix: ' 内容',
  });
  assert.equal(bothEdges.ok, true, JSON.stringify(bothEdges.error));
  assert.equal(bothEdges.data.created, true);
  const revisionBefore = env.store.readSidecar('marks').revision;
  const miss = await call(env, 'marks.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    quote: '经济应用 较多',
    prefix: '一句话微分',
  });
  assert.equal(miss.ok, false);
  assert.equal(miss.error.reason, 'bad-request');
  assert.equal(env.store.readSidecar('marks').revision, revisionBefore, '错误边界不写盘');
});

/* ───────────────────────────── A-N01 判分 parity ───────────────────────────── */
test('W1/A-N01 host 判分与面板 gradeEntry 同语义：答错清 mastered；stage4→correct 即 mastered；写 lastReviewedAt', async () => {
  const entries = [
    wbEntry({
      id: 'wb-l1-wbcase-1',
      blockId: 'l1-wbcase-1',
      mastered: true,
      review: { stage: 5, lapses: 2, dueAt: isoFromNow(30) },
    }),
    wbEntry({
      id: 'wb-l1-wbcase-2',
      blockId: 'l1-wbcase-2',
      mastered: false,
      review: { stage: 4, lapses: 1, dueAt: isoFromNow(10) },
    }),
    wbEntry({
      id: 'wb-l1-wbcase-3',
      blockId: 'l1-wbcase-3',
      mastered: true,
      review: { stage: 5, lapses: 0, dueAt: isoFromNow(20) },
    }),
    wbEntry({
      id: 'wb-l1-wbcase-4',
      blockId: 'l1-wbcase-4',
      mastered: false,
      review: { stage: 2, lapses: 0, dueAt: isoFromNow(3) },
    }),
    wbEntry({
      id: 'wb-l1-wbcase-5',
      blockId: 'l1-wbcase-5',
      mastered: false,
      review: { stage: 2, lapses: 0, dueAt: isoFromNow(3) },
    }),
  ];
  const env = makeEnv({ wrongbook: wbEnvelope(entries, 2) });
  const nowBefore = Date.now();
  const single = await call(env, 'wrongbook.grade', { id: 'wb-l1-wbcase-1', result: 'wrong' });
  assert.equal(single.ok, true, JSON.stringify(single.error));
  assert.equal(single.data.entry.mastered, false, 'mastered 条目答错必须清 mastered');
  assert.equal(single.data.entry.review.stage, 0);
  assert.equal(single.data.entry.review.lapses, 3);
  assert.equal(typeof single.data.entry.review.lastReviewedAt, 'string');
  assert.ok(Date.parse(single.data.entry.review.lastReviewedAt) >= nowBefore);
  assert.ok(Date.parse(single.data.entry.review.dueAt) >= nowBefore + 0.9 * DAY, '答错按 REVIEW_DAYS[0]=1 天重排');
  const batch = await call(env, 'wrongbook.batchGrade', {
    items: [
      { id: 'wb-l1-wbcase-2', result: 'correct' },
      { id: 'wb-l1-wbcase-3', result: 'correct' },
      { id: 'wb-l1-wbcase-4', result: 'correct' },
      { id: 'wb-l1-wbcase-5', result: 'wrong' },
    ],
  });
  assert.equal(batch.ok, true, JSON.stringify(batch.error));
  const byId = Object.fromEntries(batch.data.results.map((row) => [row.id, row]));
  assert.deepEqual(
    {
      mastered: byId['wb-l1-wbcase-2'].mastered,
      stage: byId['wb-l1-wbcase-2'].stage,
      lapses: byId['wb-l1-wbcase-2'].lapses,
    },
    { mastered: true, stage: 5, lapses: 1 },
    'stage4→correct 立即 mastered',
  );
  assert.deepEqual(
    { mastered: byId['wb-l1-wbcase-3'].mastered, stage: byId['wb-l1-wbcase-3'].stage },
    { mastered: true, stage: 5 },
    '已掌握保持掌握',
  );
  assert.deepEqual(
    {
      mastered: byId['wb-l1-wbcase-4'].mastered,
      stage: byId['wb-l1-wbcase-4'].stage,
      lapses: byId['wb-l1-wbcase-4'].lapses,
    },
    { mastered: false, stage: 3, lapses: 0 },
  );
  assert.deepEqual(
    {
      mastered: byId['wb-l1-wbcase-5'].mastered,
      stage: byId['wb-l1-wbcase-5'].stage,
      lapses: byId['wb-l1-wbcase-5'].lapses,
    },
    { mastered: false, stage: 0, lapses: 1 },
  );
  assert.equal(byId['wb-l1-wbcase-2'].lastReviewedAt, undefined, 'results 仍是精简字段（不含 lastReviewedAt）');
  for (const id of ['wb-l1-wbcase-2', 'wb-l1-wbcase-3', 'wb-l1-wbcase-4', 'wb-l1-wbcase-5']) {
    const stored = env.store.readSidecar('wrongbook').entries.find((e) => e.id === id);
    assert.equal(typeof stored.review.lastReviewedAt, 'string', `${id} 盘上写 lastReviewedAt`);
  }
  /* 被 AI 答错而清除掌握态的条目必须重新进入到期/统计/抽题。 */
  const due = await call(env, 'wrongbook.due', { within: 7 });
  assert.equal(due.ok, true, JSON.stringify(due.error));
  assert.ok(
    due.data.items.some((item) => item.id === 'wb-l1-wbcase-1'),
    'wrongbook.due 应包含重新待复习的条目',
  );
  const stats = await call(env, 'stats.overview', { include: ['review'] });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  assert.ok(stats.data.review.dueNext.some((item) => item.id === 'wb-l1-wbcase-1'));
  const quiz = await call(env, 'quiz.draw', { source: 'wrongbook', count: 50, seed: 7 });
  assert.equal(quiz.ok, true, JSON.stringify(quiz.error));
  assert.ok(
    quiz.data.items.some((item) => item.blockId === 'l1-wbcase-1'),
    '答错后应重新进入 quiz 候选',
  );
});

/* ───────────────────────────── A-N04 + T11 无损输出 ───────────────────────────── */
test('W1/A-N04+T11 wrongbook.add/batchAdd 缺 difficulty、batchGrade 旧条目、data.batch 中继均无损', async () => {
  const legacy = {
    id: 'wb-l1-l1-note-1',
    lecture: 'l1',
    blockId: 'l1-note-1',
    label: '旧条目',
    note: '',
    mastered: false,
    addedAt: NOW,
    review: { stage: 1, dueAt: isoFromNow(2) },
  };
  const env = makeEnv({ wrongbook: wbEnvelope([legacy], 7) });
  const add = await call(env, 'wrongbook.add', { lecture: 'l1', blockId: 'l1-ex-1', label: '例1.1' });
  assert.equal(add.ok, true, JSON.stringify(add.error));
  assertLossless(add.data, 'wrongbook.add 缺 difficulty');
  assert.equal(Object.prototype.hasOwnProperty.call(add.data.entry, 'difficulty'), false, '不伪造 difficulty');
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      env.store.readSidecar('wrongbook').entries.find((e) => e.id === 'wb-l1-l1-ex-1'),
      'difficulty',
    ),
    false,
  );
  const addWith = await call(env, 'wrongbook.add', {
    lecture: 'l2',
    blockId: 'l2-ex-1',
    label: '例2.1',
    difficulty: 'hard',
  });
  assert.equal(addWith.ok, true, JSON.stringify(addWith.error));
  assertLossless(addWith.data, 'wrongbook.add 带 difficulty');
  assert.equal(addWith.data.entry.difficulty, 'hard');
  const batchAdd = await call(env, 'wrongbook.batchAdd', {
    items: [
      { lecture: 'l1', blockId: 'l1-wbcase-a' },
      { lecture: 'l1', blockId: 'l1-wbcase-b', difficulty: 'medium' },
    ],
  });
  assert.equal(batchAdd.ok, true, JSON.stringify(batchAdd.error));
  assertLossless(batchAdd.data, 'wrongbook.batchAdd 缺 difficulty');
  assert.equal(Object.prototype.hasOwnProperty.call(batchAdd.data.entries[0], 'difficulty'), false);
  assert.equal(batchAdd.data.entries[1].difficulty, 'medium');
  const grade = await call(env, 'wrongbook.batchGrade', { items: [{ id: 'wb-l1-l1-note-1', result: 'correct' }] });
  assert.equal(grade.ok, true, JSON.stringify(grade.error));
  assertLossless(grade.data, 'wrongbook.batchGrade 旧条目无 lapses');
  assert.equal(grade.data.results[0].stage, 2);
  assert.equal(grade.data.results[0].lapses, 0, '与面板 gradeEntry 一致：缺省 lapses 归一为 0');
  const gradedStored = env.store.readSidecar('wrongbook').entries.find((e) => e.id === 'wb-l1-l1-note-1');
  assert.equal(typeof gradedStored.review.lastReviewedAt, 'string');
  const relay = await call(env, 'data.batch', {
    steps: [
      { op: 'wrongbook.add', params: { lecture: 'l1', blockId: 'l1-wbcase-c', label: '中继' } },
      { op: 'wrongbook.batchAdd', params: { items: [{ lecture: 'l2', blockId: 'l2-wbcase-d' }] } },
    ],
  });
  assert.equal(relay.ok, true, JSON.stringify(relay.error));
  assertLossless(relay.data, 'data.batch 中继 wrongbook 输出');
  assert.equal(
    relay.data.results.every((row) => row.ok === true),
    true,
  );
});

/* ───────────────────────────── A-N09 统计作用域 ───────────────────────────── */
function statsSeedEnv() {
  return makeEnv({
    bookmarks: {
      schemaVersion: '1.0.0',
      kind: 'bookmarks',
      revision: 1,
      updatedAt: NOW,
      entries: [
        { id: 'bm-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1', anchor: 'e1', title: 'b1', note: '', createdAt: NOW },
        { id: 'bm-l2-l2-ex-1', lecture: 'l2', blockId: 'l2-ex-1', anchor: 'e2', title: 'b2', note: '', createdAt: NOW },
      ],
    },
    marks: {
      schemaVersion: '1.0.0',
      kind: 'marks',
      revision: 1,
      updatedAt: NOW,
      entries: [
        {
          id: 'mk-l1-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          quote: '题干',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
        {
          id: 'mk-l2-1',
          lecture: 'l2',
          blockId: 'l2-ex-1',
          quote: '导数',
          prefix: '',
          suffix: '',
          color: 'amber',
          note: '',
          createdAt: NOW,
        },
      ],
    },
    tags: {
      schemaVersion: '1.0.0',
      kind: 'tags',
      revision: 1,
      updatedAt: NOW,
      entries: [
        {
          id: 'tg-1797463000001-001',
          name: 't1',
          note: '',
          targets: [{ lecture: 'l1', blockId: 'l1-ex-1', addedAt: NOW }],
          createdAt: NOW,
        },
        {
          id: 'tg-1797463000002-001',
          name: 't2',
          note: '',
          targets: [{ lecture: 'l2', blockId: 'l2-ex-1', addedAt: NOW }],
          createdAt: NOW,
        },
        {
          id: 'tg-1797463000003-001',
          name: 't3',
          note: '',
          targets: [
            { lecture: 'l1', blockId: 'l1-ex-1', addedAt: NOW },
            { lecture: 'l2', blockId: 'l2-ex-1', addedAt: NOW },
          ],
          createdAt: NOW,
        },
      ],
    },
    wrongbook: wbEnvelope([
      wbEntry({ id: 'wb-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1' }),
      wbEntry({ id: 'wb-l2-l2-ex-1', lecture: 'l2', blockId: 'l2-ex-1', difficulty: 'hard' }),
    ]),
    progress: {
      schemaVersion: '1.0.0',
      kind: 'progress',
      revision: 1,
      updatedAt: NOW,
      lectures: {
        l1: { blockId: 'l1-card-1', anchor: '', scrollRatio: 1, updatedAt: NOW },
        l2: { blockId: 'l2-card-1', anchor: '', scrollRatio: 0.5, updatedAt: NOW },
      },
    },
  });
}

test('W1/A-N09 stats.overview：lecture/chapter 全过滤、取交集、未知值返回空/零，无过滤保持旧值', async () => {
  const env = statsSeedEnv();
  const at = isoFromNow(0);
  env.store.timelineStore.append([
    {
      at,
      kind: 'marks',
      op: 'add',
      entryId: 'mk-l1-1',
      lecture: 'l1',
      summary: '加入marks：l1',
      source: 'service',
      revision: 1,
    },
    {
      at,
      kind: 'marks',
      op: 'add',
      entryId: 'mk-l2-1',
      lecture: 'l2',
      summary: '加入marks：l2',
      source: 'service',
      revision: 1,
    },
  ]);
  const stats = async (params) => {
    const res = await call(env, 'stats.overview', params);
    assert.equal(res.ok, true, JSON.stringify(res.error));
    return res.data;
  };
  const all = await stats({ include: ['counts', 'mastery', 'coverage', 'review', 'activity'] });
  assert.equal(all.counts.examples.total, 2);
  assert.deepEqual(all.counts.examples.byLecture, { l1: 1, l2: 1 });
  assert.deepEqual(all.counts.examples.byChapter, { ch1: 1, ch2: 1 });
  assert.equal(all.counts.wrongbook.total, 2);
  assert.equal(all.counts.marks.total, 2);
  assert.equal(all.counts.bookmarks.total, 2);
  assert.equal(all.counts.tags.total, 3, '无过滤时 tags 仍是全部真实条目数');
  assert.equal(all.mastery.mastered, 0);
  assert.equal(all.mastery.masteryRate, 0);
  assert.equal(all.coverage.lecturesRead, 1);
  assert.equal(all.coverage.lecturesTotal, 2);
  assert.equal(all.coverage.avgRatio, 0.75);
  assert.equal(all.review.dueNextTotal, 2);
  assert.equal(all.activity.length, 2);

  const l1 = await stats({ lecture: 'l1', include: ['counts', 'mastery', 'coverage', 'review', 'activity'] });
  assert.equal(l1.counts.examples.total, 1);
  assert.deepEqual(l1.counts.examples.byLecture, { l1: 1 });
  assert.deepEqual(l1.counts.examples.byChapter, { ch1: 1 });
  assert.equal(l1.counts.wrongbook.total, 1);
  assert.equal(l1.counts.wrongbook.pending, 1);
  assert.equal(l1.counts.marks.total, 1);
  assert.equal(l1.counts.bookmarks.total, 1, 'lecture 下 bookmarks 按讲过滤');
  assert.equal(l1.counts.tags.total, 2, 'lecture 下 tags 只计有 target 落在该讲的条目（t1+t3）');
  assert.equal(l1.mastery.mastered, 0);
  assert.equal(l1.mastery.masteryRate, 0);
  assert.deepEqual(l1.coverage, {
    lecturesRead: 1,
    lecturesTotal: 1,
    avgRatio: 1,
    perLecture: [{ lecture: 'l1', ratio: 1, updatedAt: NOW }],
  });
  assert.equal(l1.review.dueNextTotal, 1);
  assert.deepEqual(
    l1.activity.map((event) => event.entryId),
    ['mk-l1-1'],
  );

  const ch2 = await stats({ chapter: 'ch2', include: ['counts', 'mastery', 'coverage', 'review', 'activity'] });
  assert.equal(ch2.counts.examples.total, 1, 'chapter 必须生效（旧实现返回 2）');
  assert.deepEqual(ch2.counts.examples.byLecture, { l2: 1 });
  assert.deepEqual(ch2.counts.examples.byChapter, { ch2: 1 });
  assert.equal(ch2.counts.wrongbook.total, 1);
  assert.equal(ch2.counts.marks.total, 1);
  assert.equal(ch2.counts.bookmarks.total, 1);
  assert.equal(ch2.counts.tags.total, 2, 'chapter 下 tags 只计 target 落在 ch2 讲次的条目（t2+t3）');
  assert.equal(ch2.coverage.lecturesTotal, 1);
  assert.equal(ch2.coverage.lecturesRead, 0);
  assert.equal(ch2.coverage.avgRatio, 0.5);
  assert.equal(ch2.review.dueNextTotal, 1);
  assert.deepEqual(
    ch2.activity.map((event) => event.entryId),
    ['mk-l2-1'],
  );

  for (const params of [{ lecture: 'l1', chapter: 'ch2' }, { chapter: 'ch-unknown' }, { lecture: 'l99' }]) {
    const empty = await stats({ ...params, include: ['counts', 'mastery', 'coverage', 'review', 'activity'] });
    assert.equal(empty.counts.examples.total, 0, `${JSON.stringify(params)} examples`);
    assert.deepEqual(empty.counts.examples.byLecture, {});
    assert.deepEqual(empty.counts.examples.byChapter, {});
    assert.deepEqual(empty.counts.examples.byDifficulty, { easy: 0, medium: 0, hard: 0, unknown: 0 });
    assert.deepEqual(empty.counts.wrongbook, { total: 0, pending: 0 });
    assert.deepEqual(empty.counts.marks, { total: 0, byColor: {} });
    assert.equal(empty.counts.bookmarks.total, 0);
    assert.equal(empty.counts.tags.total, 0);
    assert.deepEqual(empty.mastery, { mastered: 0, masteryRate: 0 });
    assert.deepEqual(empty.coverage, { lecturesRead: 0, lecturesTotal: 0, avgRatio: 0, perLecture: [] });
    assert.deepEqual(empty.review, { dueToday: 0, dueNext: [], dueNextTotal: 0, stageHistogram: {} });
    assert.deepEqual(empty.activity, []);
  }
});

/* ───────────────────────────── D-38 quiz 显式 append ───────────────────────────── */
test('W1/D-38 quiz.draw/submit 各显式 append 恰好 1 条时间线事件（sessionId/lecture/摘要；无 id）', async () => {
  const env = makeEnv({ wrongbook: wbEnvelope([wbEntry({ id: 'wb-l1-l1-ex-1' })]) });
  const draw = await call(env, 'quiz.draw', { source: 'wrongbook', lecture: 'l1', count: 1, seed: 3 });
  assert.equal(draw.ok, true, JSON.stringify(draw.error));
  const quizEvents = () => env.store.timelineStore.readEvents().events.filter((event) => event.kind === 'quiz');
  let events = quizEvents();
  assert.equal(events.length, 1, 'draw 后恰好 1 条 quiz 事件');
  assert.equal(events[0].op, 'draw');
  assert.equal(events[0].entryId, draw.data.sessionId);
  assert.equal(events[0].sessionId, draw.data.sessionId);
  assert.equal(events[0].lecture, 'l1');
  assert.equal(events[0].revision, 0);
  assert.equal(events[0].source, 'tool');
  assert.equal(events[0].traceId, 'w1-test');
  assert.match(events[0].summary, new RegExp(`^抽题 quiz：${draw.data.sessionId}（1 题，来源 wrongbook）$`));
  assert.equal(Object.prototype.hasOwnProperty.call(events[0], 'id'), true, '由 append 补全 id');
  assert.equal(events[0].id, 'ev-000001-000001');

  const submit = await call(env, 'quiz.submit', {
    sessionId: draw.data.sessionId,
    answers: [{ blockId: draw.data.items[0].blockId, result: 'wrong' }],
  });
  assert.equal(submit.ok, true, JSON.stringify(submit.error));
  assert.equal(submit.data.collected, 0, '已存在错题不重复收集');
  events = quizEvents();
  assert.equal(events.length, 2, 'submit 无论 collected 是否为 0 都 append 1 条');
  assert.equal(events[1].op, 'submit');
  assert.equal(events[1].entryId, draw.data.sessionId);
  assert.equal(events[1].sessionId, draw.data.sessionId);
  assert.equal(events[1].lecture, 'l1');
  assert.equal(events[1].revision, 0);
  assert.equal(events[1].source, 'tool');
  assert.match(events[1].summary, /^提交 quiz：.*（共 1 题，对 0，错 1，收错题 0）$/);

  /* 未给 lecture 的会话：事件不写 lecture 键；自动收错题时中间件先 wrongbook add 再追 quiz submit。 */
  const noLecture = await call(env, 'quiz.draw', { source: 'examples', count: 1, seed: 5 });
  assert.equal(noLecture.ok, true, JSON.stringify(noLecture.error));
  const draw2 = quizEvents().at(-1);
  assert.equal(draw2.op, 'draw');
  assert.equal(Object.prototype.hasOwnProperty.call(draw2, 'lecture'), false, '空 lecture 不落键');
  const freshPick = await call(env, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 1, seed: 1 });
  assert.equal(freshPick.ok, true, JSON.stringify(freshPick.error));
  const target = freshPick.data.items[0];
  const beforeEvents = env.store.timelineStore.readEvents().events.length;
  const collected = await call(env, 'quiz.submit', {
    sessionId: freshPick.data.sessionId,
    answers: [{ blockId: target.blockId, result: 'wrong' }],
  });
  assert.equal(collected.ok, true, JSON.stringify(collected.error));
  assert.equal(collected.data.collected, 1);
  const tail = env.store.timelineStore.readEvents().events.slice(-2);
  assert.equal(tail.length, 2, 'submit 收错题：先 wrongbook add，再 quiz submit');
  assert.equal(tail[0].kind, 'wrongbook');
  assert.equal(tail[0].op, 'add');
  assert.equal(tail[0].entryId, `wb-${target.lecture}-${target.blockId}`);
  assert.equal(tail[1].kind, 'quiz');
  assert.equal(tail[1].op, 'submit');
  assert.equal(tail[1].lecture, 'l2');
  assert.match(tail[1].summary, /（共 1 题，对 0，错 1，收错题 1）$/, 'submit 摘要带 total/correct/wrong/collected');
  assert.deepEqual(
    Object.keys(tail[1]).sort(),
    ['at', 'entryId', 'id', 'kind', 'lecture', 'op', 'revision', 'sessionId', 'source', 'summary', 'traceId'],
    'quiz 事件字段按 W3 冻结口径，不夹带 total/correct/wrong/collected 顶层键',
  );
  assert.ok(beforeEvents > 0);

  /* 经 timeline.query / stats / unified 可查。 */
  const query = await call(env, 'timeline.query', { kinds: ['quiz'] });
  assert.equal(query.ok, true, JSON.stringify(query.error));
  assert.equal(query.data.total, 5, '3 次 draw + 2 次 submit 共 5 条 quiz 事件');
  assert.ok(query.data.items.every((event) => event.kind === 'quiz' && typeof event.sessionId === 'string'));
  const stats = await call(env, 'timeline.stats', { kinds: ['quiz'], groupBy: 'op' });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const counts = Object.fromEntries(stats.data.groups.map((row) => [row.key, row.count]));
  assert.deepEqual(counts, { draw: 3, submit: 2 });
  const unified = await call(env, 'query.unified', { text: draw.data.sessionId, include: ['timeline'] });
  assert.equal(unified.ok, true, JSON.stringify(unified.error));
  const timelineGroup = unified.data.groups.find((group) => group.type === 'timeline');
  assert.ok(timelineGroup.items.some((row) => row.entryId === draw.data.sessionId && row.op === 'draw'));
  assert.ok(timelineGroup.items.some((row) => row.entryId === draw.data.sessionId && row.op === 'submit'));
});

test('W1/D-38 quiz 事件 source 回退：无 caller 时 service；traceId 缺省不写键', async () => {
  const env = makeEnv();
  const handlers = createPhase3Handlers(env.service, { intentQueue: env.intentQueue });
  const res = await handlers['quiz.draw']({ count: 1, source: 'examples' }, { ctx: {} });
  assert.equal(res.count, 1);
  const events = env.store.timelineStore.readEvents().events.filter((event) => event.kind === 'quiz');
  assert.equal(events.length, 1);
  assert.equal(events[0].source, 'service');
  assert.equal(Object.prototype.hasOwnProperty.call(events[0], 'traceId'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(events[0], 'lecture'), false);
});
