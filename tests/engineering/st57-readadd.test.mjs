/* ST-57 3a（W22 第三波 / D57）＋ 3d 集成（D61）：四条新增 host 只读操作的登记与行为用例。
 *
 * 3a 曾按 D-122 把四条规格以独立常量 ST57_READ_OPERATION_SPECS 导出、不并入
 * PHASE2_OPERATION_SPECS（并入会撞当时冻结的 76/64 钉值）。3d 集成撤销该暂存口径：四条已
 * 展开进 PHASE2_OPERATION_SPECS 尾部、channels 加 'tool'，全量注册表 76→82、面板/host RPC
 * 方法表 64→70；ST57_READ_OPERATION_SPECS 保留为**派生视图**（按名单从主数组过滤）。
 * 本文件的本地 bus 直接用 PHASE2_OPERATION_SPECS（已含四条），不再叠加暂存常量。
 *
 * 覆盖：content.segment（默认 20 块/fromBlock+count 切片/尾部不截断/not-found）、
 * content.example（有解析/无解析/withAnswer:false 去 details/非 example 与缺块 not-found）、
 * catalog.chapter（两章正例/未知章 not-found）、wrongbook.due（默认未掌握含逾期/within 扩窗
 * 含已掌握/窄窗边界/空 sidecar）。
 *
 * 数据安全：夹具写 tests/.tmp 下的 st57-readadd 唯一目录（.gitignore 已忽略），不读写真实 data/。
 * 有效性：四条 handler 在基线（HEAD aea1071）不存在，本文件先红；实现后转绿。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { PHASE2_OPERATION_SPECS, ST57_READ_OPERATION_SPECS } from '../../src/math/phase2-operations.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { uniqueFixtureRoot } from '../host/store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('st57-readadd');
const NOW = '2026-12-10T00:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const isoFromNow = (days) => new Date(Date.now() + days * DAY_MS).toISOString();

/* 大讲 l2：43 块、每块约 2.4KB 正文——用来验默认 20 块的片段体积远小于整讲。 */
const L2_FILLER = '函数极限的定义与性质。'.repeat(240);
const L2_BLOCKS = Array.from({ length: 43 }, (unused, index) => ({
  id: `l2-b${index + 1}`,
  type: index === 0 ? 'example' : 'card',
  parent: null,
  order: index,
  title: `块${index + 1}`,
  bodyHtml: `<p>${L2_FILLER}</p>`,
  content: [{ k: 'html', html: `<p>${L2_FILLER}</p>` }],
  ...(index === 0 ? { label: '例2.1' } : {}),
}));

/* l1：四个块覆盖 card / 带解析 example / 无解析 example / note。 */
const L1_BLOCKS = [
  {
    id: 'l1-card-1',
    type: 'card',
    parent: null,
    order: 0,
    title: '卡片一',
    bodyHtml: '<p>闭区间上连续函数必有最大值。</p>',
    content: [{ k: 'html', html: '<p>设 &amp;f 在 [a,b] 连续。</p>' }],
  },
  {
    id: 'l1-ex-1',
    type: 'example',
    parent: 'l1-card-1',
    order: 1,
    label: '例1.1',
    title: '例1.1',
    bodyHtml: '<p>求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$。</p><details class="answer"><p>答案：1</p></details>',
    content: [{ k: 'html', html: '<details class="answer"><p>解析：夹逼定理。</p></details>' }],
    data: { difficulty: 'easy' },
  },
  {
    id: 'l1-ex-2',
    type: 'example',
    parent: 'l1-card-1',
    order: 2,
    label: '例1.2',
    title: '例1.2',
    bodyHtml: '<p>无解析例题：求导数。</p>',
  },
  {
    id: 'l1-note-1',
    type: 'note',
    parent: null,
    order: 3,
    title: '注记',
    content: [{ k: 'html', html: '<p>注意定义域。</p>' }],
  },
];

const L3_BLOCKS = [
  {
    id: 'l3-ex-1',
    type: 'example',
    parent: null,
    order: 0,
    label: '例2.1',
    title: '例2.1',
    bodyHtml: '<p>求导。</p><details class="answer"><p>答案：2x</p></details>',
  },
];

const CHAPTERS = [
  { id: 'ch1', title: '第一章 极限与连续' },
  { id: 'ch2', title: '第二章 导数' },
];

const LECTURES = [
  { key: 'l1', number: 1, title: '函数极限', chapterId: 'ch1', exampleCount: 2 },
  { key: 'l2', number: 2, title: '极限运算', chapterId: 'ch1', exampleCount: 1 },
  { key: 'l3', number: 3, title: '导数', chapterId: 'ch2', exampleCount: 1 },
];

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject({ wrongbook = null } = {}) {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: CHAPTERS,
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
  if (wrongbook) {
    writeJson(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'wrongbook.json'), {
      schemaVersion: '1.0.0',
      kind: 'wrongbook',
      revision: 0,
      updatedAt: NOW,
      entries: wrongbook,
    });
  }
}

function wrongbookEntries() {
  /* 两条 wb-tie 必须同刻（同一毫秒），「同刻按 id 升序」才由夹具保证而非 Date.now 恰好未跨毫秒。 */
  const tieDueAt = isoFromNow(3);
  return [
    {
      id: 'wb-overdue',
      lecture: 'l1',
      blockId: 'l1-ex-1',
      label: '例1.1',
      difficulty: 'easy',
      addedAt: NOW,
      mastered: false,
      review: { stage: 0, lapses: 0, dueAt: isoFromNow(-2) },
    },
    {
      id: 'wb-tie-b',
      lecture: 'l2',
      blockId: 'l2-b1',
      label: '例2.1',
      addedAt: NOW,
      mastered: false,
      review: { stage: 1, lapses: 0, dueAt: tieDueAt },
    },
    {
      id: 'wb-tie-a',
      lecture: 'l1',
      blockId: 'l1-ex-2',
      label: '例1.2',
      difficulty: 'hard',
      addedAt: NOW,
      mastered: false,
      review: { stage: 2, lapses: 1, dueAt: tieDueAt },
    },
    {
      id: 'wb-later',
      lecture: 'l3',
      blockId: 'l3-ex-1',
      label: '例2.1',
      difficulty: 'medium',
      addedAt: NOW,
      mastered: false,
      review: { stage: 0, lapses: 0, dueAt: isoFromNow(20) },
    },
    {
      id: 'wb-mastered',
      lecture: 'l1',
      blockId: 'l1-card-1',
      label: '卡片一',
      addedAt: NOW,
      mastered: true,
      review: { stage: 5, lapses: 0, dueAt: isoFromNow(1) },
    },
  ];
}

/* 本地 bus：真实 Store + 真实 handler 映射 + PHASE2 全量 spec（ST-57 四条已在主数组尾部）。
 * 生产 bus 现为 82 条（3d 已并入），本文件只验证 handler 与 spec 本身的行为面。 */
function makeBus() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const intentQueue = new IntentQueue();
  const service = { store, intentQueue };
  const handlers = createPhase2Handlers(service, { intentQueue });
  const bus = createAiBus(
    PHASE2_OPERATION_SPECS.map((operation) => ({
      ...operation,
      handler: handlers[operation.name],
    })),
  );
  service.bus = bus;
  return { bus, intentQueue, store };
}

function dispatch(bus, op, params, caller = 'service') {
  return bus.dispatch({ v: 1, op, params, ctx: { caller, traceId: 'st57-readadd' } });
}

/* ─────────────── 规格面（3d 并入口径） ─────────────── */

test('ST-57 规格面：四条 host/read、channels 含 service+rpc+tool，且已并入全局注册表', async () => {
  const names = ['content.segment', 'content.example', 'catalog.chapter', 'wrongbook.due'];
  assert.deepEqual(
    ST57_READ_OPERATION_SPECS.map((operation) => operation.name),
    names,
  );
  for (const operation of ST57_READ_OPERATION_SPECS) {
    assert.equal(operation.home, 'host', `${operation.name} home`);
    assert.equal(operation.kind, 'read', `${operation.name} kind`);
    assert.deepEqual(operation.channels, ['service', 'rpc', 'tool'], `${operation.name} 三通道（3d 加 tool）`);
    assert.ok(operation.title.zh && operation.title.zh !== operation.name, `${operation.name} 有中文 title`);
    assert.ok(operation.description.zh.length >= 20, `${operation.name} description 写清输入输出与边界`);
  }
  const merged = ALL_MATH_LECTURE_OPERATION_SPECS.filter((operation) => names.includes(operation.name));
  assert.equal(merged.length, 4, 'D61：四条已并入全局注册表（76→82），派生视图与主数组逐条同源');
  /* 派生视图不是第二份定义：与主数组里同名条目是同一对象引用。 */
  for (const operation of ST57_READ_OPERATION_SPECS) {
    assert.equal(
      ALL_MATH_LECTURE_OPERATION_SPECS.find((item) => item.name === operation.name),
      operation,
      `${operation.name} 派生视图必须引用主数组同一对象（不得另写一份）`,
    );
  }
});

/* ─────────────── content.segment ─────────────── */

test('ST-57 content.segment：默认从第一块起取 20 块，大讲只回片段', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.segment', { lecture: 'l2' }, 'rpc');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  const data = result.data;
  assert.equal(data.lecture, 'l2');
  assert.equal(data.fromBlock, 'l2-b1', '缺省从第一块起');
  assert.equal(data.count, 20, '默认 20 块');
  assert.equal(data.items.length, 20);
  assert.equal(data.total, 43, 'total 是全讲块数');
  assert.equal(data.truncated, true, '后面还有块');
  assert.equal(data.items[0].id, 'l2-b1');
  assert.equal(data.items[0].type, 'example');
  assert.equal(data.items[0].order, 0);
  assert.equal(data.items[0].parent, null);
  assert.ok('bodyHtml' in data.items[0], '渲染正文随片段返回');
  assert.ok('content' in data.items[0], '内容片随片段返回');
  const fullBytes = Buffer.byteLength(JSON.stringify(L2_BLOCKS), 'utf8');
  const pageBytes = Buffer.byteLength(JSON.stringify(data.items), 'utf8');
  assert.ok(pageBytes < fullBytes / 2, `片段体积 ${pageBytes}B 应远小于整讲 ${fullBytes}B`);
  intentQueue.dispose();
});

test('ST-57 content.segment：fromBlock + count 从指定块起截取', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.segment', { lecture: 'l2', fromBlock: 'l2-b5', count: 3 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.fromBlock, 'l2-b5');
  assert.equal(result.data.count, 3);
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['l2-b5', 'l2-b6', 'l2-b7'],
  );
  assert.equal(result.data.truncated, true);
  intentQueue.dispose();
});

test('ST-57 content.segment：尾部块不足 count 时不截断', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.segment', { lecture: 'l2', fromBlock: 'l2-b41', count: 100 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.count, 3);
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['l2-b41', 'l2-b42', 'l2-b43'],
  );
  assert.equal(result.data.truncated, false, '取到末尾不再标截断');
  intentQueue.dispose();
});

test('ST-57 content.segment 边界：fromBlock 不存在 / 讲次无内容 → not-found', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const missingBlock = await dispatch(bus, 'content.segment', { lecture: 'l2', fromBlock: 'l2-b99' });
  assert.equal(missingBlock.ok, false);
  assert.equal(missingBlock.error.reason, 'not-found');
  assert.match(missingBlock.error.message, /block l2-b99 not in l2/);
  assert.equal(missingBlock.error.details.fromBlock, 'l2-b99');
  const missingLecture = await dispatch(bus, 'content.segment', { lecture: 'l9' });
  assert.equal(missingLecture.ok, false);
  assert.equal(missingLecture.error.reason, 'not-found');
  assert.match(missingLecture.error.message, /lecture l9 has no content/);
  intentQueue.dispose();
});

/* ─────────────── content.example ─────────────── */

test('ST-57 content.example：返回例题块与 answerHtml（有 details）', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.example', { lecture: 'l1', blockId: 'l1-ex-1' }, 'rpc');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.block.id, 'l1-ex-1');
  assert.equal(result.data.block.type, 'example');
  assert.match(result.data.answerHtml, /答案：1/, 'answerHtml 从 details 内抽取');
  assert.match(result.data.block.bodyHtml, /<details/, 'withAnswer 默认 true 时题干原样');
  intentQueue.dispose();
});

test('ST-57 content.example：无 details 的例题回空 answerHtml', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.example', { lecture: 'l1', blockId: 'l1-ex-2' });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.block.id, 'l1-ex-2');
  assert.equal(result.data.answerHtml, '');
  intentQueue.dispose();
});

test('ST-57 content.example：withAnswer:false 去掉答案 details 且 answerHtml 为空', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'content.example', { lecture: 'l1', blockId: 'l1-ex-1', withAnswer: false });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.answerHtml, '');
  assert.equal(result.data.block.id, 'l1-ex-1', '块 id 不变');
  assert.doesNotMatch(result.data.block.bodyHtml, /<details/, 'bodyHtml 的答案 details 已剥离');
  assert.doesNotMatch(result.data.block.content[0].html, /<details/, 'content[].html 的答案 details 同样剥离');
  assert.match(result.data.block.bodyHtml, /求极限/, '题干保留');
  intentQueue.dispose();
});

test('ST-57 content.example 边界：非 example 块 / 缺块 → not-found', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const card = await dispatch(bus, 'content.example', { lecture: 'l1', blockId: 'l1-card-1' });
  assert.equal(card.ok, false);
  assert.equal(card.error.reason, 'not-found');
  assert.match(card.error.message, /example block l1-card-1 not in l1/);
  const missing = await dispatch(bus, 'content.example', { lecture: 'l1', blockId: 'l1-nope' });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.reason, 'not-found');
  intentQueue.dispose();
});

/* ─────────────── catalog.chapter ─────────────── */

test('ST-57 catalog.chapter：ch1 返回章信息与两讲清单', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'catalog.chapter', { id: 'ch1' }, 'rpc');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.data.chapter, { id: 'ch1', title: '第一章 极限与连续' });
  assert.deepEqual(
    result.data.lectures.map((lecture) => lecture.key),
    ['l1', 'l2'],
  );
  assert.deepEqual(result.data.lectures[0], { key: 'l1', number: 1, title: '函数极限', exampleCount: 2 });
  assert.equal(result.data.lectures[1].exampleCount, 1);
  assert.equal(result.data.total, 2);
  intentQueue.dispose();
});

test('ST-57 catalog.chapter：ch2 返回单讲', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'catalog.chapter', { id: 'ch2' });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.data.chapter, { id: 'ch2', title: '第二章 导数' });
  assert.deepEqual(result.data.lectures, [{ key: 'l3', number: 3, title: '导数', exampleCount: 1 }]);
  assert.equal(result.data.total, 1);
  intentQueue.dispose();
});

test('ST-57 catalog.chapter 边界：未知章 id → not-found', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'catalog.chapter', { id: 'ch9' });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'not-found');
  assert.match(result.error.message, /chapter ch9 not found/);
  intentQueue.dispose();
});

/* ─────────────── wrongbook.due ─────────────── */

test('ST-57 wrongbook.due：默认 7 天内未掌握（含逾期），按 dueAt 升序、同刻按 id', async () => {
  seedProject({ wrongbook: wrongbookEntries() });
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'wrongbook.due', {});
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.within, 7);
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['wb-overdue', 'wb-tie-a', 'wb-tie-b'],
    '逾期在前、同刻按 id 升序；已掌握与 20 天后到期都不进默认队列',
  );
  assert.equal(result.data.total, 3);
  const first = result.data.items[0];
  for (const key of ['id', 'lecture', 'blockId', 'label', 'difficulty', 'stage', 'mastered', 'dueAt', 'addedAt']) {
    assert.ok(key in first, `条目带 ${key}`);
  }
  assert.equal(first.difficulty, 'easy');
  assert.equal(first.stage, 0);
  assert.equal(first.mastered, false);
  assert.equal(result.data.items.find((item) => item.id === 'wb-tie-b').difficulty, null, '空难度归 null，不丢键');
  intentQueue.dispose();
});

test('ST-57 wrongbook.due：within 30 + includeMastered:true 并入已掌握', async () => {
  seedProject({ wrongbook: wrongbookEntries() });
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'wrongbook.due', { within: 30, includeMastered: true }, 'rpc');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.within, 30);
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['wb-overdue', 'wb-mastered', 'wb-tie-a', 'wb-tie-b', 'wb-later'],
  );
  assert.equal(result.data.items[1].mastered, true);
  assert.equal(result.data.total, 5);
  intentQueue.dispose();
});

test('ST-57 wrongbook.due 边界：within=1 只留逾期条目', async () => {
  seedProject({ wrongbook: wrongbookEntries() });
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'wrongbook.due', { within: 1 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['wb-overdue'],
  );
  assert.equal(result.data.total, 1);
  intentQueue.dispose();
});

test('ST-57 wrongbook.due 边界：空 sidecar 回空队列', async () => {
  seedProject();
  const { bus, intentQueue } = makeBus();
  const result = await dispatch(bus, 'wrongbook.due', {});
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.total, 0);
  assert.equal(result.data.within, 7);
  intentQueue.dispose();
});
