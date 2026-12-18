/* ST-57 3b（W22 第三波 3b / D59）＋ 3d 集成（D61）：wrongbook.batchAdd / wrongbook.batchGrade
 * 两条新增写 op ＋ quiz.draw / quiz.submit / quiz.history 三条从 skeleton 换成真实实现。
 *
 * 3b 曾按 D-122 把两条 batch spec 以独立常量 ST57_PHASE3_OPERATION_SPECS 导出、不并入
 * PHASE3_OPERATION_SPECS（并入会撞当时冻结的 76/64 钉值）。3d 集成撤销该暂存口径：两条已展开
 * 进 PHASE3_OPERATION_SPECS 尾部、channels 加 'tool'，全量注册表 76→82、host RPC 方法表
 * 64→70；ST57_PHASE3_OPERATION_SPECS 保留为**派生视图**（按名单从主数组过滤）。
 * 本文件的本地 bus 直接用 PHASE3_OPERATION_SPECS（已含两条），不再叠加暂存常量。
 *
 * 修前红（基线 7ee8525）：模块没有 ST57_PHASE3_OPERATION_SPECS 导出（命名空间取值为 undefined），
 * 两条 batch op 未注册 → op-unknown；quiz 三件仍是 capability-unsupported。为让失败落在行为断言
 * 而不是 import 期 SyntaxError，本文件用命名空间导入，并在规格面用例里显式断言该导出存在。
 *
 * quiz 会话/历史放宿主进程内存（模块级 WeakMap<service, …>，按 service 实例隔离），不落 sidecar、
 * 不扩 SIDECAR_KINDS；重启即清空。与派发单「service.quizSessions/quizHistory 字段」的差异见
 * RESULTS：D-66 的 TK-36 interface 契约实测 15 成员且双向集合相等，新增顶层字段会连带
 * operations.mjs（本单所有权外）与契约用例漂移。
 *
 * 数据安全：夹具写 tests/.tmp 下 st57-phase3add 唯一目录（.gitignore 已忽略），不读写真实 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  HOST_RPC_PROJECTION_NAMES,
  PHASE3_OPERATION_SPECS,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';
import * as phase3Operations from '../../src/math/phase3-operations.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { uniqueFixtureRoot } from '../host/store-fixture.mjs';

const ST57 = phase3Operations.ST57_PHASE3_OPERATION_SPECS;
const ST57_SPECS = Array.isArray(ST57) ? ST57 : [];

const FIXTURE_ROOT = uniqueFixtureRoot('st57-phase3add');
const NOW = '2026-12-10T00:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_ID_RE = /^qz-[0-9]{13}-[0-9]{3}$/;
const isoFromNow = (days) => new Date(Date.now() + days * DAY_MS).toISOString();

const L1_BLOCKS = [
  { id: 'l1-card-1', type: 'card', parent: null, order: 0, title: '卡片一', content: [] },
  {
    id: 'l1-ex-1',
    type: 'example',
    parent: 'l1-card-1',
    order: 1,
    label: '例1.1',
    data: { difficulty: 'easy' },
    content: [],
  },
  {
    id: 'l1-ex-2',
    type: 'example',
    parent: 'l1-card-1',
    order: 2,
    label: '例1.2',
    data: { difficulty: 'hard' },
    content: [],
  },
  {
    id: 'l1-ex-3',
    type: 'example',
    parent: 'l1-card-1',
    order: 3,
    label: '例1.3',
    data: { difficulty: 'medium' },
    content: [],
  },
  { id: 'l1-note-1', type: 'note', parent: null, order: 4, title: '注记', content: [] },
];

const L2_BLOCKS = [
  { id: 'l2-ex-1', type: 'example', parent: null, order: 0, label: '例2.1', data: { difficulty: 'easy' }, content: [] },
  { id: 'l2-ex-2', type: 'example', parent: null, order: 1, label: '例2.2', data: { difficulty: 'hard' }, content: [] },
  { id: 'l2-ex-3', type: 'example', parent: null, order: 2, label: '例2.3', content: [] },
];

const L3_BLOCKS = [
  {
    id: 'l3-ex-1',
    type: 'example',
    parent: null,
    order: 0,
    label: '例3.1',
    data: { difficulty: 'medium' },
    content: [],
  },
  { id: 'l3-ex-2', type: 'example', parent: null, order: 1, label: '例3.2', data: { difficulty: 'easy' }, content: [] },
];

const LECTURES = [
  { key: 'l1', number: 1, title: '函数极限', chapterId: 'ch1', exampleCount: 3 },
  { key: 'l2', number: 2, title: '极限运算', chapterId: 'ch1', exampleCount: 3 },
  { key: 'l3', number: 3, title: '导数', chapterId: 'ch1', exampleCount: 2 },
];

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

/* 三条已存在错题：l1-ex-1 stage1、l2-ex-2 stage0、l1-ex-3 已掌握；l3 保持干净（交卷收错题用）。 */
function wrongbookEntries() {
  return [
    {
      id: 'wb-l1-l1-ex-1',
      lecture: 'l1',
      blockId: 'l1-ex-1',
      label: '例1.1',
      difficulty: 'easy',
      note: '',
      mastered: false,
      addedAt: NOW,
      review: { stage: 1, lapses: 0, dueAt: isoFromNow(-1) },
    },
    {
      id: 'wb-l2-l2-ex-2',
      lecture: 'l2',
      blockId: 'l2-ex-2',
      label: '例2.2',
      difficulty: 'hard',
      note: '',
      mastered: false,
      addedAt: NOW,
      review: { stage: 0, lapses: 0, dueAt: isoFromNow(2) },
    },
    {
      id: 'wb-l1-l1-ex-3',
      lecture: 'l1',
      blockId: 'l1-ex-3',
      label: '例1.3',
      difficulty: 'medium',
      note: '',
      mastered: true,
      addedAt: NOW,
      review: { stage: 5, lapses: 0, dueAt: isoFromNow(1) },
    },
  ];
}

function seedProject({ withWrongbook = false } = {}) {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: [{ id: 'ch1', title: '第一章 极限与连续' }],
    lectures: LECTURES.map((lecture) => ({
      ...lecture,
      sourceFile: `第${lecture.number}讲.html`,
      outputFile: `lecture-${lecture.key}.html`,
      blockCount: lecture.key === 'l1' ? L1_BLOCKS.length : lecture.key === 'l2' ? L2_BLOCKS.length : L3_BLOCKS.length,
    })),
  });
  for (const [key, blocks] of [
    ['l1', L1_BLOCKS],
    ['l2', L2_BLOCKS],
    ['l3', L3_BLOCKS],
  ]) {
    writeJson(path.join(FIXTURE_ROOT, 'src', 'content', key, 'content.json'), { key, blocks });
  }
  if (withWrongbook) {
    writeJson(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'wrongbook.json'), {
      schemaVersion: '1.0.0',
      kind: 'wrongbook',
      revision: 0,
      updatedAt: NOW,
      entries: wrongbookEntries(),
    });
  }
}

/* 本地 bus：真实 Store + 真实 phase3 handler 映射 + PHASE3 全量 spec（ST-57 两条已在主数组尾部）。
 * 生产 bus 现为 82 条（3d 已并入），本文件只验证 spec 与 handler 的行为面。 */
function makeBus() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const intentQueue = new IntentQueue();
  const service = {
    store,
    intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    /* 与生产 Service 同形：读点异步、写点异步；handler 的读一律直调 service.store.* */
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = createPhase3Handlers(service, { intentQueue });
  const bus = createAiBus(
    PHASE3_OPERATION_SPECS.map((operation) => ({
      ...operation,
      handler: handlers[operation.name],
    })),
  );
  service.bus = bus;
  return { bus, store, intentQueue };
}

function dispatch(bus, op, params, extra = {}) {
  return bus.dispatch({ v: 1, op, params, ctx: { caller: 'rpc', traceId: 'st57-phase3add' }, ...extra });
}

async function eventsOf(queue, topic) {
  const page = await queue.pollEvents({ sinceSeq: 0, topics: [topic], waitMs: 0, limit: 200 });
  return page.events;
}

/* ─────────────── 规格面（3d 并入口径＋quiz 内存语义） ─────────────── */

test('ST-57 3b 规格面：两条 batch op 已并入主数组（派生视图同源）；quiz 三件去 sidecar:quiz 并写明内存语义', () => {
  assert.ok(Array.isArray(ST57), 'ST57_PHASE3_OPERATION_SPECS 仍是数组（3d 保留为派生视图）');
  assert.deepEqual(
    ST57.map((operation) => operation.name),
    ['wrongbook.batchAdd', 'wrongbook.batchGrade'],
  );
  for (const operation of ST57) {
    assert.equal(operation.home, 'host', `${operation.name} home`);
    assert.equal(operation.kind, 'write', `${operation.name} kind`);
    assert.deepEqual(operation.channels, ['service', 'rpc', 'tool'], `${operation.name} 三通道（3d 加 tool）`);
    assert.equal(operation.undoable, true, `${operation.name} 可撤销`);
    assert.deepEqual(
      operation.sideEffects,
      ['sidecar:wrongbook', 'event:data.wrongbook'],
      `${operation.name} sideEffects`,
    );
    assert.equal(operation.input.properties.items.minItems, 1, `${operation.name} items 下界`);
    assert.equal(operation.input.properties.items.maxItems, 200, `${operation.name} items 上界`);
  }
  const batchAdd = ST57.find((operation) => operation.name === 'wrongbook.batchAdd');
  assert.deepEqual(Object.keys(batchAdd.input.properties), ['items', 'expectedRevision']);
  assert.equal(batchAdd.input.properties.expectedRevision.properties.kind.type, 'string');
  const batchGrade = ST57.find((operation) => operation.name === 'wrongbook.batchGrade');
  const item = batchGrade.input.properties.items.items;
  assert.deepEqual(item.required, ['id', 'result']);
  assert.deepEqual(item.properties.result.enum, ['correct', 'wrong']);
  assert.deepEqual(batchGrade.input.required, ['items']);

  const merged = ALL_MATH_LECTURE_OPERATION_SPECS.filter((operation) =>
    ['wrongbook.batchAdd', 'wrongbook.batchGrade'].includes(operation.name),
  );
  assert.equal(merged.length, 2, 'D61：两条已并入全局注册表');
  /* 派生视图不是第二份定义：与主数组同名条目是同一对象引用。 */
  for (const operation of ST57) {
    assert.equal(
      ALL_MATH_LECTURE_OPERATION_SPECS.find((item) => item.name === operation.name),
      operation,
      `${operation.name} 派生视图必须引用主数组同一对象（不得另写一份）`,
    );
  }
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82, '全局注册表 76→82');
  assert.equal(panelRemoteMethods().length, 70, '面板 RPC 方法 64→70');
  assert.equal(HOST_RPC_PROJECTION_NAMES.length, 70, 'host RPC 投影 64→70');

  const byName = new Map(PHASE3_OPERATION_SPECS.map((operation) => [operation.name, operation]));
  for (const name of ['quiz.draw', 'quiz.submit', 'quiz.history']) {
    const spec = byName.get(name);
    assert.ok(spec, `${name} 仍在阶段3注册表`);
    assert.ok(spec.description.zh.includes('内存'), `${name} description 写明内存会话`);
    assert.ok(spec.description.zh.includes('重启后'), `${name} description 写明重启清空`);
    assert.ok(!spec.sideEffects.includes('sidecar:quiz'), `${name} 不再声明 sidecar:quiz`);
  }
  assert.deepEqual(byName.get('quiz.draw').sideEffects, ['event:quiz.draw']);
  assert.deepEqual(byName.get('quiz.submit').sideEffects, ['sidecar:wrongbook', 'event:quiz.submit']);
  assert.deepEqual(byName.get('quiz.history').sideEffects, []);
});

/* ─────────────── wrongbook.batchAdd ─────────────── */

test('batchAdd：2 条新增＋1 条批内重复跳过，一次 revision、单条 data.wrongbook 汇总事件', async () => {
  seedProject();
  const { bus, store, intentQueue } = makeBus();
  try {
    const result = await dispatch(bus, 'wrongbook.batchAdd', {
      items: [
        { lecture: 'l1', blockId: 'l1-ex-1', label: '例1.1', difficulty: 'easy' },
        { lecture: 'l2', blockId: 'l2-ex-2', difficulty: 'hard', note: '计算错' },
        { lecture: 'l1', blockId: 'l1-ex-1' },
      ],
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.data.added, 2);
    assert.equal(result.data.skipped, 1, '批内同 id 只落一次');
    assert.equal(result.data.revision, 1, '整批一次写盘');
    assert.deepEqual(
      result.data.entries.map((entry) => entry.id),
      ['wb-l1-l1-ex-1', 'wb-l2-l2-ex-2'],
    );
    const entry = result.data.entries[0];
    assert.equal(entry.lecture, 'l1');
    assert.equal(entry.blockId, 'l1-ex-1');
    assert.equal(entry.label, '例1.1');
    assert.equal(entry.mastered, false);
    assert.equal(entry.review.stage, 0);
    assert.ok(Date.parse(entry.review.dueAt) > Date.now(), '首次入错题 dueAt 在 1 天后');
    assert.equal(result.data.entries[1].note, '计算错');
    assert.equal(result.data.entries[1].label, 'l2-ex-2', 'label 缺省回 blockId');

    const stored = store.readSidecar('wrongbook');
    assert.equal(stored.entries.length, 2);
    assert.equal(stored.revision, 1);
    const events = await eventsOf(intentQueue, 'data.wrongbook');
    assert.equal(events.length, 1, '整批只 publish 一次汇总事件');
    assert.equal(events[0].payload.op, 'batchAdd');
    assert.equal(events[0].payload.added, 2);

    const second = await dispatch(bus, 'wrongbook.batchAdd', {
      items: [
        { lecture: 'l1', blockId: 'l1-ex-1' },
        { lecture: 'l2', blockId: 'l2-ex-3' },
      ],
    });
    assert.equal(second.data.added, 1, '已存在同 id 跳过');
    assert.equal(second.data.skipped, 1);
    assert.equal(second.data.revision, 2);
    assert.equal(store.readSidecar('wrongbook').entries.length, 3);
  } finally {
    intentQueue.dispose();
  }
});

test('batchAdd 边界：items 空/超 200 回 bad-request；全部已存在时不写盘', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    const empty = await dispatch(bus, 'wrongbook.batchAdd', { items: [] });
    assert.equal(empty.ok, false);
    assert.equal(empty.error.reason, 'bad-request');
    assert.equal(empty.error.issues !== undefined || empty.error.message.length > 0, true);

    const tooMany = await dispatch(bus, 'wrongbook.batchAdd', {
      items: Array.from({ length: 201 }, (unused, index) => ({ lecture: 'l1', blockId: `l1-ex-${index}` })),
    });
    assert.equal(tooMany.ok, false);
    assert.equal(tooMany.error.reason, 'bad-request');

    const revisionBefore = store.readSidecar('wrongbook').revision;
    const allExisting = await dispatch(bus, 'wrongbook.batchAdd', {
      items: [
        { lecture: 'l1', blockId: 'l1-ex-1' },
        { lecture: 'l2', blockId: 'l2-ex-2' },
      ],
    });
    assert.equal(allExisting.ok, true);
    assert.equal(allExisting.data.added, 0);
    assert.equal(allExisting.data.skipped, 2);
    assert.equal(store.readSidecar('wrongbook').revision, revisionBefore, '无新增不写盘');
    assert.equal((await eventsOf(intentQueue, 'data.wrongbook')).length, 0, '无写入不 publish');
  } finally {
    intentQueue.dispose();
  }
});

/* ─────────────── wrongbook.batchGrade ─────────────── */

test('batchGrade：2 条正确推进 stage；一次 revision、单条汇总事件；连续答对到 mastered', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    const graded = await dispatch(bus, 'wrongbook.batchGrade', {
      items: [
        { id: 'wb-l1-l1-ex-1', result: 'correct' },
        { id: 'wb-l2-l2-ex-2', result: 'wrong' },
      ],
    });
    assert.equal(graded.ok, true, JSON.stringify(graded.error));
    assert.equal(graded.data.graded, 2);
    assert.equal(graded.data.revision, 1, '整批一次写盘');
    const [first, second] = graded.data.results;
    assert.equal(first.id, 'wb-l1-l1-ex-1');
    assert.equal(first.stage, 2, 'stage 1→2');
    assert.ok(Date.parse(first.dueAt) >= Date.now() + 6 * DAY_MS);
    assert.equal(second.id, 'wb-l2-l2-ex-2');
    assert.equal(second.stage, 0, '答错 stage 归零');
    assert.equal(second.lapses, 1);
    const events = await eventsOf(intentQueue, 'data.wrongbook');
    assert.equal(events.length, 1, '整批只 publish 一次');
    assert.equal(events[0].payload.op, 'batchGrade');
    assert.equal(events[0].payload.graded, 2);

    let stage = first.stage;
    let last;
    for (let round = 0; round < 4; round += 1) {
      last = await dispatch(bus, 'wrongbook.batchGrade', { items: [{ id: 'wb-l1-l1-ex-1', result: 'correct' }] });
      assert.equal(last.ok, true);
      stage = last.data.results[0].stage;
    }
    assert.equal(stage, 5, 'stage 封顶 REVIEW_DAYS.length−1');
    assert.equal(last.data.results[0].mastered, true, '连对到顶置 mastered');
    const stored = store.readSidecar('wrongbook');
    assert.equal(stored.entries.find((entry) => entry.id === 'wb-l1-l1-ex-1').mastered, true);
  } finally {
    intentQueue.dispose();
  }
});

test('batchGrade：任一条不存在 → not-found 且整批不写（revision/条目不变）', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    const before = store.readSidecar('wrongbook');
    const result = await dispatch(bus, 'wrongbook.batchGrade', {
      items: [
        { id: 'wb-l1-l1-ex-1', result: 'correct' },
        { id: 'wb-missing', result: 'wrong' },
      ],
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.reason, 'not-found');
    assert.deepEqual(result.error.details.ids, ['wb-missing']);
    const after = store.readSidecar('wrongbook');
    assert.equal(after.revision, before.revision, '整批回滚，revision 不变');
    assert.deepEqual(after.entries, before.entries);
    assert.equal((await eventsOf(intentQueue, 'data.wrongbook')).length, 0, '失败不 publish');
  } finally {
    intentQueue.dispose();
  }
});

/* ─────────────── quiz.draw ─────────────── */

test('quiz.draw：同 seed 同结果、不同 seed 不同序，sessionId 形状与 createdAt', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    /* l2 三道例题都未掌握：池=3，足够验证 3! 换序。 */
    const first = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 3, seed: 11 });
    assert.equal(first.ok, true, JSON.stringify(first.error));
    assert.match(first.data.sessionId, SESSION_ID_RE);
    assert.equal(first.data.count, 3);
    assert.equal(first.data.items.length, 3);
    assert.ok(!Number.isNaN(Date.parse(first.data.createdAt)));
    for (const item of first.data.items) {
      assert.equal(item.lecture, 'l2');
      assert.equal(item.source, 'examples');
      assert.ok(item.blockId.startsWith('l2-ex-'));
      assert.ok(typeof item.label === 'string' && item.label.length > 0);
      assert.deepEqual(Object.keys(item).sort(), ['blockId', 'difficulty', 'label', 'lecture', 'source']);
    }

    const same = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 3, seed: 11 });
    assert.deepEqual(same.data.items, first.data.items, '同 seed 同题同序');
    assert.notEqual(same.data.sessionId, first.data.sessionId, '每次抽题一个新会话 id');

    const other = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 3, seed: 12 });
    assert.notDeepEqual(
      other.data.items.map((item) => item.blockId),
      first.data.items.map((item) => item.blockId),
      '不同 seed 换序',
    );
    assert.equal(store.readSidecar('wrongbook').revision, 0, '抽题不写 sidecar');
  } finally {
    intentQueue.dispose();
  }
});

test('quiz.draw：count 边界、source/excludeMastered/difficulty 过滤与 mixed 去重', async () => {
  seedProject({ withWrongbook: true });
  const { bus, intentQueue } = makeBus();
  try {
    const one = await dispatch(bus, 'quiz.draw', { source: 'examples', count: 1, seed: 3 });
    assert.equal(one.data.count, 1);
    assert.equal(one.data.items.length, 1);

    const capped = await dispatch(bus, 'quiz.draw', { source: 'mixed', count: 50, seed: 3 });
    assert.equal(capped.data.items.length, 7, 'mixed 池=7 道例题（l1 已掌握块排除、错题同块去重）');
    const keys = capped.data.items.map((item) => `${item.lecture}/${item.blockId}`);
    assert.equal(new Set(keys).size, 7, 'mixed 不重复出同块');

    const tooSmall = await dispatch(bus, 'quiz.draw', { count: 0 });
    assert.equal(tooSmall.error.reason, 'bad-request');
    const tooBig = await dispatch(bus, 'quiz.draw', { count: 51 });
    assert.equal(tooBig.error.reason, 'bad-request');

    const defaultMastered = await dispatch(bus, 'quiz.draw', { source: 'wrongbook', count: 50, seed: 3 });
    assert.equal(defaultMastered.data.items.length, 2, '默认排除已掌握');
    assert.ok(defaultMastered.data.items.every((item) => item.source === 'wrongbook'));
    const withMastered = await dispatch(bus, 'quiz.draw', {
      source: 'wrongbook',
      count: 50,
      seed: 3,
      excludeMastered: false,
    });
    assert.equal(withMastered.data.items.length, 3, 'excludeMastered:false 并入已掌握');

    const hard = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l1', difficulty: 'hard', seed: 3 });
    assert.deepEqual(
      hard.data.items.map((item) => item.blockId),
      ['l1-ex-2'],
      'difficulty 过滤到唯一 hard 例题',
    );
  } finally {
    intentQueue.dispose();
  }
});

/* ─────────────── quiz.submit ─────────────── */

test('quiz.submit：判分、自动收错题落 wrongbook、历史摘要与 revision；重复交卷不重复收集', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    const draw = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l3', count: 2, seed: 5 });
    const [firstItem, secondItem] = draw.data.items;
    const answer = { sessionId: draw.data.sessionId };
    const submitted = await dispatch(bus, 'quiz.submit', {
      ...answer,
      answers: [
        { blockId: firstItem.blockId, result: 'correct' },
        { blockId: secondItem.blockId, result: 'wrong' },
      ],
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.error));
    assert.equal(submitted.data.sessionId, draw.data.sessionId);
    assert.equal(submitted.data.total, 2);
    assert.equal(submitted.data.correct, 1);
    assert.equal(submitted.data.wrong, 1);
    assert.equal(submitted.data.collected, 1);
    assert.equal(submitted.data.revision, 1);
    assert.equal(submitted.data.results.length, 2);
    assert.equal(submitted.data.results[0].result, 'correct');
    const stored = store.readSidecar('wrongbook');
    assert.equal(stored.entries.length, 4, '错题自动收集 +1');
    assert.equal(stored.entries[3].id, `wb-l3-${secondItem.blockId}`);
    assert.equal(stored.entries[3].label, secondItem.label);
    const history = await dispatch(bus, 'quiz.history', {});
    assert.equal(history.data.total, 1);
    const summary = history.data.items[0];
    assert.equal(summary.sessionId, draw.data.sessionId);
    assert.equal(summary.total, 2);
    assert.equal(summary.correct, 1);
    assert.equal(summary.wrong, 1);
    assert.equal(summary.collected, 1);
    assert.ok(!Number.isNaN(Date.parse(summary.at)));
    assert.equal(summary.lecture, 'l3');

    const again = await dispatch(bus, 'quiz.submit', {
      ...answer,
      answers: [{ blockId: secondItem.blockId, result: 'wrong' }],
    });
    assert.equal(again.ok, true);
    assert.equal(again.data.collected, 0, '同 id 已存在不再收集');
    assert.equal('revision' in again.data, false, '无写入不回 revision');
    assert.equal(store.readSidecar('wrongbook').entries.length, 4);
  } finally {
    intentQueue.dispose();
  }
});

test('quiz.submit：autoCollect:false 不写 wrongbook、未知 session 回 not-found、无关答案计数', async () => {
  seedProject({ withWrongbook: true });
  const { bus, store, intentQueue } = makeBus();
  try {
    const draw = await dispatch(bus, 'quiz.draw', { source: 'examples', lecture: 'l3', count: 2, seed: 5 });
    const revisionBefore = store.readSidecar('wrongbook').revision;
    const submitted = await dispatch(bus, 'quiz.submit', {
      sessionId: draw.data.sessionId,
      answers: [
        { blockId: draw.data.items[0].blockId, result: 'wrong' },
        { blockId: 'l3-not-in-session', result: 'correct' },
      ],
      autoCollect: false,
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.error));
    assert.equal(submitted.data.wrong, 1);
    assert.equal(submitted.data.collected, 0);
    assert.equal(submitted.data.ignored, 1, '不属于会话的 blockId 不计分');
    assert.equal('revision' in submitted.data, false);
    assert.equal(store.readSidecar('wrongbook').revision, revisionBefore, 'autoCollect:false 不写盘');

    const missing = await dispatch(bus, 'quiz.submit', {
      sessionId: 'qz-0000000000000-001',
      answers: [{ blockId: 'l3-ex-1', result: 'correct' }],
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.reason, 'not-found');
  } finally {
    intentQueue.dispose();
  }
});

/* ─────────────── quiz.history ─────────────── */

test('quiz.history：空历史返回空页；多会话按时间倒序、offset/limit/since/lecture 过滤', async () => {
  seedProject({ withWrongbook: true });
  const { bus, intentQueue } = makeBus();
  try {
    const empty = await dispatch(bus, 'quiz.history', {});
    assert.equal(empty.ok, true);
    assert.deepEqual(empty.data.items, []);
    assert.equal(empty.data.total, 0);
    assert.equal(empty.data.offset, 0);
    assert.equal(empty.data.limit, 100);
    assert.equal(empty.data.truncated, false);

    const sessions = [];
    for (const [lecture, source, seed] of [
      ['l3', 'examples', 1],
      ['l1', 'wrongbook', 2],
      ['l2', 'examples', 3],
    ]) {
      const draw = await dispatch(bus, 'quiz.draw', { lecture, source, count: 1, seed });
      assert.equal(draw.ok, true);
      const item = draw.data.items[0];
      const submitted = await dispatch(bus, 'quiz.submit', {
        sessionId: draw.data.sessionId,
        answers: [{ blockId: item.blockId, result: 'correct' }],
        autoCollect: false,
      });
      assert.equal(submitted.ok, true, JSON.stringify(submitted.error));
      sessions.push({ sessionId: draw.data.sessionId, lecture });
    }

    const all = await dispatch(bus, 'quiz.history', {});
    assert.equal(all.data.total, 3);
    assert.deepEqual(
      all.data.items.map((row) => row.sessionId),
      [sessions[2].sessionId, sessions[1].sessionId, sessions[0].sessionId],
      '按时间倒序（同刻按写入序倒序）',
    );
    assert.equal(all.data.truncated, false);

    const paged = await dispatch(bus, 'quiz.history', { offset: 1, limit: 2 });
    assert.equal(paged.data.total, 3, 'total 是过滤后总数');
    assert.deepEqual(
      paged.data.items.map((row) => row.sessionId),
      [sessions[1].sessionId, sessions[0].sessionId],
    );
    assert.equal(paged.data.offset, 1);
    assert.equal(paged.data.limit, 2);

    const firstPage = await dispatch(bus, 'quiz.history', { limit: 1 });
    assert.equal(firstPage.data.items.length, 1);
    assert.equal(firstPage.data.truncated, true);

    const byLecture = await dispatch(bus, 'quiz.history', { lecture: 'l1' });
    assert.equal(byLecture.data.total, 1);
    assert.equal(byLecture.data.items[0].sessionId, sessions[1].sessionId);

    const futureSince = await dispatch(bus, 'quiz.history', { since: isoFromNow(1) });
    assert.equal(futureSince.data.total, 0, 'since 在将来时无记录');
  } finally {
    intentQueue.dispose();
  }
});
