/* ST-54（W22 第二波 / D54）：难度空值归口 `unknown`，三处口径一致。
 *
 * 修前（基线 9d24383，审计报告 §6.3：400 题里 147 条、36.8% 难度为空）：
 *   ① stats.overview 的 `counts.examples.byDifficulty` 把空值落 `''` 桶；
 *   ② state.snapshot 的 `byDifficulty` 固定 {easy,medium,hard} 且 `if (item.difficulty)` 漏计空值；
 *   ③ query.listExamples 的 difficulty 筛选只能是严格等于，选不到「未标注难度」那批。
 * 修后：空值/缺失统一归 `unknown`，四桶恒在（0 也保留）；listExamples 的 `difficulty:'unknown'`
 * 匹配空值/缺失，其余值维持严格等于。三处断言同一次夹具上对齐。
 *
 * 放 tests/engineering 而非派发单写的 tests/host：tests/host 有 tk163 的 `^tk\d+-` 命名门禁，
 * `st54-` 前缀会被判红（tests/README:14 与同波 st55-payload-single-copy.test.mjs 同口径）。
 *
 * 数据安全：夹具写 tests/.tmp 下的 st54-difficulty-unknown 唯一目录，不读写真实 data/sidecar。
 * 有效性：修前本文件全红（`''` 桶、漏计、unknown 筛选回 0）；修后转绿。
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
import { uniqueFixtureRoot } from '../host/store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('st54-difficulty-unknown');
const NOW = '2026-12-10T00:00:00.000Z';
/* l1：easy/medium/hard/空值各一；l2：只有一道 easy（验「四桶恒在、0 也保留」）。 */
const LECTURES = [
  { key: 'l1', number: 1, chapterId: 'ch1', difficulties: ['easy', 'medium', 'hard', ''] },
  { key: 'l2', number: 2, chapterId: 'ch1', difficulties: ['easy'] },
];
const CHAPTERS = [{ id: 'ch1', title: '第一章 极限与连续' }];

function exampleBlock(lec, ordinal, difficulty) {
  return {
    id: `${lec}-ex-${ordinal}`,
    type: 'example',
    parent: null,
    order: ordinal,
    anchor: `ex-${lec}-${ordinal}`,
    label: `例${ordinal}`,
    title: `例题${ordinal}`,
    bodyHtml: `<p>求第 ${ordinal} 题的极限。</p>`,
    content: [],
    ...(difficulty ? { data: { difficulty } } : {}),
  };
}

function blocksOf(lec) {
  return lec.difficulties.map((difficulty, index) => exampleBlock(lec.key, index + 1, difficulty));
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
      key: lec.key,
      number: lec.number,
      title: `讲次${lec.number}`,
      chapterId: lec.chapterId,
      sourceFile: `第${lec.number}讲.html`,
      outputFile: `lecture-${lec.key}.html`,
      blockCount: lec.difficulties.length,
      exampleCount: lec.difficulties.length,
    })),
  });
  for (const lec of LECTURES) {
    writeJson(path.join(FIXTURE_ROOT, 'src', 'content', lec.key, 'content.json'), {
      key: lec.key,
      blocks: blocksOf(lec),
    });
  }
}

function makeService() {
  seedProject();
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

const FOUR_BUCKETS = { easy: 2, medium: 1, hard: 1, unknown: 1 };

test('ST-54 stats.overview：空值归 unknown，四桶恒在、无空串桶', async () => {
  const { service } = makeService();
  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { include: ['counts'] },
    ctx: { caller: 'tool', traceId: 'st54' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const byDifficulty = stats.data.counts.examples.byDifficulty;
  assert.deepEqual(byDifficulty, FOUR_BUCKETS);
  assert.equal(Object.hasOwn(byDifficulty, ''), false, '空串桶不再出现');
  assert.equal(
    Object.values(byDifficulty).reduce((sum, count) => sum + count, 0),
    stats.data.counts.examples.total,
    '分布合计等于例题总数（unknown 不丢计数）',
  );
  service.intentQueue.dispose();
});

test('ST-54 单讲过滤仍保留四桶（0 也保留）', async () => {
  const { service } = makeService();
  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { lecture: 'l2', include: ['counts'] },
    ctx: { caller: 'tool', traceId: 'st54' },
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  assert.deepEqual(stats.data.counts.examples.byDifficulty, { easy: 1, medium: 0, hard: 0, unknown: 0 });
  service.intentQueue.dispose();
});

test('ST-54 state.snapshot：与 stats.overview 同口径（修前漏计空值且无 unknown 桶）', async () => {
  const { service } = makeService();
  const snapshot = await service.bus.dispatch({
    v: 1,
    op: 'state.snapshot',
    params: { include: ['examples'], dueLimit: 5 },
    ctx: { caller: 'tool', traceId: 'st54' },
  });
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  assert.equal(snapshot.data.examples.total, 5);
  assert.deepEqual(snapshot.data.examples.byDifficulty, FOUR_BUCKETS);

  const stats = await service.bus.dispatch({
    v: 1,
    op: 'stats.overview',
    params: { include: ['counts'] },
    ctx: { caller: 'tool', traceId: 'st54' },
  });
  assert.deepEqual(
    snapshot.data.examples.byDifficulty,
    stats.data.counts.examples.byDifficulty,
    'state.snapshot 与 stats.overview 的难度分布逐字一致（两处单源）',
  );
  service.intentQueue.dispose();
});

test('ST-54 listExamples：difficulty=unknown 选未标注难度，其余值维持严格等于', async () => {
  const { service } = makeService();
  const unknown = await service.listExamples({ difficulty: 'unknown' });
  assert.equal(unknown.items.length, 1, 'unknown 只选未标注难度那一条');
  assert.equal(unknown.items[0].blockId, 'l1-ex-4');
  assert.equal(unknown.items[0].difficulty, '', '输出字段口径不变：未标注仍是空串');

  const easy = await service.listExamples({ difficulty: 'easy' });
  assert.equal(easy.items.length, 2, 'easy 仍严格等于（l1/l2 各一条）');
  assert.deepEqual(easy.items.map((item) => item.blockId).sort(), ['l1-ex-1', 'l2-ex-1']);

  const all = await service.listExamples({});
  assert.equal(all.items.length, 5, '不带筛选仍是全量');
  service.intentQueue.dispose();
});
