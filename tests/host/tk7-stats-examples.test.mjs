/* TK-7（D7-#5）行为用例：`stats.overview` 的 `counts.examples` 必须取真实例题数。
 *
 * 口径（REVIEW-TASKS TK-7 / REVIEW-VERIFY TK-7 / FIX-PLAN §D7-#5）：
 *   - `counts.examples.total` 来自索引 `lectures[].exampleCount`（构建期按块 `type==='example'` 统计），
 *     修前取的是错题条目数（`wrongbook.entries.length`），故本文件在修前必须红；
 *   - `byLecture` 逐讲例题数、`byChapter` 以索引 `chapters[].id` 与 `lecture.chapterId` 归并（修前恒为 `{}`）；
 *   - `byDifficulty` 从讲次清单 `manifest-<key>.json` 的块 `data.difficulty` 统计（清单缺失时回退内容源，
 *     与 `query.examples` / `listExamples` 同一取数口径），并与生产 `listExamples()` 的难度分布逐字一致；
 *     ST-54（D54）起空值归 `unknown`、easy/medium/hard/unknown 四桶恒在（0 也保留），不再有 `''` 桶；
 *   - `counts.wrongbook` 不受影响（仍是错题条目数）。
 *
 * 数据安全：全部落盘指向 `tests/.tmp/tk7-stats/`（.gitignore 已忽略），不读不写真实 `data/sidecar` 与真实 `out/`。
 *
 * 有效性：修前（`examples.total = entries.length`）本文件全红；修后转绿。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MathLectureService,
  DigestCache,
  LectureFileCache,
  createNxHandlers,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('tk7-stats');
const NOW = '2026-12-01T00:00:00.000Z';

/* 夹具：3 讲、2 章，索引 exampleCount 合计 10（与清单/内容源的 example 块数逐讲一致）。
 * l1 / l2 有构建期清单 manifest-<key>.json；l3 刻意**没有**清单，只有内容源 content.json，
 * 用来锁「清单缺失时 byDifficulty 与 listExamples 同口径回退内容源」。 */
const LECTURES = [
  { key: 'l1', number: 1, chapterId: 'ch1', exampleCount: 3, difficulties: ['easy', 'medium', ''] },
  { key: 'l2', number: 2, chapterId: 'ch1', exampleCount: 2, difficulties: ['hard', 'medium'] },
  { key: 'l3', number: 3, chapterId: 'ch2', exampleCount: 5, difficulties: ['easy', 'easy', 'hard', 'hard', 'hard'] },
];
const CHAPTERS = [
  { id: 'ch1', title: '第一章 极限与连续' },
  { id: 'ch2', title: '第二章 导数与微分' },
];
/* 清单/内容源共有的非例题块：证明只数 type==='example'。 */
const FILLER_BLOCK = (key) => ({
  id: `${key}-card-1`,
  type: 'card',
  parent: null,
  order: 0,
  anchor: `${key}-card-1`,
  title: '卡片',
  content: [{ k: 'html', html: '<p>正文 $x^2$</p>' }],
});

function exampleBlock(key, ordinal, difficulty) {
  const data = difficulty ? { difficulty } : {};
  return {
    id: `${key}-ex-${ordinal}`,
    type: 'example',
    parent: `${key}-card-1`,
    order: ordinal,
    anchor: `ex-${key}-${ordinal}`,
    label: `例${ordinal}`,
    title: `例题${ordinal}`,
    content: [],
    data,
  };
}

function blocksOf(lec) {
  return [FILLER_BLOCK(lec.key), ...lec.difficulties.map((d, i) => exampleBlock(lec.key, i + 1, d))];
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: CHAPTERS,
    lectures: LECTURES.map((lec) => ({
      number: lec.number,
      key: lec.key,
      title: `讲次${lec.number}`,
      chapterId: lec.chapterId,
      sourceFile: `第${lec.number}讲.html`,
      outputFile: `lecture-${lec.key}.html`,
      manifestFile: `manifest-${lec.key}.json`,
      blockCount: blocksOf(lec).length,
      exampleCount: lec.exampleCount,
    })),
  });
  for (const lec of LECTURES) {
    /* 内容源三讲都有（listExamples 的回退取数面） */
    writeJson(path.join(FIXTURE_ROOT, 'src', 'content', lec.key, 'content.json'), {
      key: lec.key,
      blocks: blocksOf(lec),
    });
    /* 构建期清单只有 l1 / l2 */
    if (lec.key !== 'l3') {
      writeJson(path.join(FIXTURE_ROOT, 'out', 'data', `manifest-${lec.key}.json`), {
        schemaVersion: '1.0.0',
        lecture: { key: lec.key, number: lec.number, title: `讲次${lec.number}`, chapterId: lec.chapterId },
        blocks: blocksOf(lec),
      });
    }
  }
  return FIXTURE_ROOT;
}

/* 生产形态 service（照 tk3-service-contract 的口径）：真实原型方法 + 真实 Store + 真实 bus。 */
function makeService() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: FIXTURE_ROOT,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  };
  service.store = store;
  service.logger = { error() {} };
  service.digestCache = new DigestCache();
  service.lectureFileCache = new LectureFileCache();
  service.chapters = [];
  service.intentQueue = new IntentQueue();
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  return { service, store };
}

/* 2 条错题（l1 一条、l2 一条）：修前 `counts.examples.total` 恰等于这个 2。 */
function seedWrongbook(store) {
  store.writeSidecar(
    'wrongbook',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'wrongbook',
      entries: [
        {
          id: 'wb-l1-ex-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          label: '例1',
          mastered: false,
          addedAt: NOW,
          review: { stage: 0, lapses: 0, dueAt: NOW },
        },
        {
          id: 'wb-l2-ex-1',
          lecture: 'l2',
          blockId: 'l2-ex-1',
          label: '例1',
          mastered: false,
          addedAt: NOW,
          review: { stage: 0, lapses: 0, dueAt: NOW },
        },
      ],
    }),
    0,
  );
  assert.equal(store.readSidecar('wrongbook').entries.length, 2, '错题种子真的落盘');
}

/* 生产 listExamples（`math_lecture_examples action=list` 的实现）的难度分布。
 * ST-54（D54）：空值归 `unknown`、四桶恒在，与 stats.overview 的 byDifficulty 同口径。 */
async function listExamplesDifficulty(service, filter) {
  const result = await service.listExamples(filter);
  const dist = { easy: 0, medium: 0, hard: 0, unknown: 0 };
  for (const item of result.items) {
    const key = item.difficulty || 'unknown';
    dist[key] = (dist[key] || 0) + 1;
  }
  return { total: result.items.length, dist };
}

test('TK-7 counts.examples.total 取索引 exampleCount（10），不再等于错题数（2）', async () => {
  seedProject();
  const { service, store } = makeService();
  seedWrongbook(store);

  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { include: ['counts'] },
    ctx: { caller: 'rpc', traceId: 'tk7' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));

  const counts = stats.data.counts;
  assert.equal(counts.examples.total, 10, '例题总数必须是索引 exampleCount 合计（修前=2）');
  assert.equal(
    counts.examples.total,
    LECTURES.reduce((s, l) => s + l.exampleCount, 0),
  );
  assert.notEqual(counts.examples.total, counts.wrongbook.total, '例题数不得再等于错题数');
  assert.equal(counts.wrongbook.total, 2, '错题计数不受影响');
  assert.equal(counts.wrongbook.pending, 2);
  service.intentQueue.dispose();
});

test('TK-7 byLecture / byChapter 按索引归并（byChapter 修前恒为 {}）', async () => {
  seedProject();
  const { service, store } = makeService();
  seedWrongbook(store);

  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { include: ['counts'] },
    ctx: { caller: 'rpc', traceId: 'tk7' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const examples = stats.data.counts.examples;
  assert.deepEqual(examples.byLecture, { l1: 3, l2: 2, l3: 5 }, 'byLecture 是逐讲例题数（修前是错题分布）');
  assert.deepEqual(examples.byChapter, { ch1: 5, ch2: 5 }, 'byChapter 以 chapters[].id 与 lecture.chapterId 归并');
  assert.equal(Object.keys(examples.byChapter).length > 0, true, 'byChapter 非空');
  service.intentQueue.dispose();
});

test('TK-7 byDifficulty 与生产 listExamples（math_lecture_examples action=list）难度分布一致', async () => {
  seedProject();
  const { service, store } = makeService();
  seedWrongbook(store);

  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { include: ['counts'] },
    ctx: { caller: 'rpc', traceId: 'tk7' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const examples = stats.data.counts.examples;

  const listed = await listExamplesDifficulty(service);
  assert.equal(listed.total, 10, 'listExamples 读到 10 条例题（清单 l1/l2 + 内容源回退 l3）');
  assert.deepEqual(
    examples.byDifficulty,
    listed.dist,
    `byDifficulty 必须与 action=list 的难度分布逐字一致（实际 ${JSON.stringify(examples.byDifficulty)}）`,
  );
  /* 分布合计等于例题总数（无漏计、无重复） */
  assert.equal(
    Object.values(examples.byDifficulty).reduce((s, n) => s + n, 0),
    examples.total,
    'byDifficulty 合计等于 examples.total',
  );
  /* ST-54（D54）：空值归 unknown，空串桶不再出现 */
  assert.equal(Object.hasOwn(examples.byDifficulty, ''), false, '不得再有空串难度桶');
  assert.deepEqual(Object.keys(examples.byDifficulty).sort(), ['easy', 'hard', 'medium', 'unknown'], '四桶恒在');
  assert.equal(examples.byDifficulty.unknown, 1, 'l1 那道未标注难度的例题落 unknown');
  service.intentQueue.dispose();
});

test('TK-7 params.lecture 过滤：例题数、byLecture、byChapter、byDifficulty 同步收窄，错题数按讲过滤', async () => {
  seedProject();
  const { service, store } = makeService();
  seedWrongbook(store);

  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { lecture: 'l1', include: ['counts'] },
    ctx: { caller: 'rpc', traceId: 'tk7' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const counts = stats.data.counts;
  assert.equal(counts.examples.total, 3, '只数 l1 的例题');
  assert.deepEqual(counts.examples.byLecture, { l1: 3 });
  assert.deepEqual(counts.examples.byChapter, { ch1: 3 }, '只归并命中的章');
  const listed = await listExamplesDifficulty(service, { lecture: 'l1' });
  assert.equal(listed.total, 3);
  assert.deepEqual(counts.examples.byDifficulty, listed.dist, '单讲难度分布同样与 action=list 一致');
  assert.equal(counts.wrongbook.total, 1, '错题按讲过滤（l1 只有一条）');
  service.intentQueue.dispose();
});

test('TK-7 statsOverview 保持同步（读取走同步 store 读点，不改 async）', () => {
  seedProject();
  const { service, store } = makeService();
  seedWrongbook(store);
  const handlers = createPhase3Handlers(service, { intentQueue: service.intentQueue });
  const out = handlers['stats.overview']({ include: ['counts'] });
  assert.equal(typeof out.then, 'undefined', 'handler 返回值不是 thenable');
  assert.equal(out.counts.examples.total, 10);
  service.intentQueue.dispose();
});
