/* ST-53（W22 第二波 / D54）：`marks.add` 必须校验 quote 真的落在块文本里。
 *
 * 修前（基线 9d24383，phase3-handlers.mjs `marksAdd`）：只按 lecture/blockId/quote 三元组判重，
 * 不存在原文也回 `created:true`——面板按 marks 列表画出标记，正文却没有高亮位（审计 §6.4）。
 * 修后：写盘前先按块文本校验（`content[].html`（k==='html'）与 `bodyHtml` 拼接后去标签、解实体），
 * `prefix`/`suffix` 给了就必须与 quote 相邻命中同一处；不成立回 bad-request 且 revision/entries 不变；
 * 块或讲次不存在与 `catalog.block` 读块路径同口径回 not-found。判重幂等分支保留在前。
 *
 * 放 tests/engineering 而非派发单写的 tests/host：tests/host 有 tk163 的 `^tk\d+-` 命名门禁，
 * `st53-` 前缀会被判红（tests/README:14 写波次门禁用例放 tests/engineering 或 tests/client；
 * 同波 D55 的 st55-payload-single-copy.test.mjs 同因此放本目录）。
 *
 * 数据安全：夹具写 tests/.tmp 下的 st53-mark-quote 唯一目录（.gitignore 已忽略），不读写真实 data/sidecar。
 * 有效性：修前「不存在 quote」三条用例回 created:true → 本文件红；修后转绿。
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

const FIXTURE_ROOT = uniqueFixtureRoot('st53-mark-quote');
const NOW = '2026-12-10T00:00:00.000Z';

/* 一讲三块，覆盖两种块文本形态：
 *   l1-card-1 card：正文全在 `content[].html`；
 *   l1-ex-1   example：题干在 `bodyHtml`（解析在 content[].html）；
 *   l1-card-2 card：同一 quote 出现两次，用来验 prefix/suffix 相邻消歧。 */
const BLOCKS = [
  {
    id: 'l1-card-1',
    type: 'card',
    parent: null,
    order: 0,
    anchor: 'l1-card-1',
    title: '卡片一',
    content: [{ k: 'html', html: '<p>闭区间上连续函数必有最大值：设 &amp;f 在 [a,b] 连续。</p>' }],
  },
  {
    id: 'l1-ex-1',
    type: 'example',
    parent: 'l1-card-1',
    order: 1,
    anchor: 'ex-1-1',
    label: '例1.1',
    title: '例1.1',
    bodyHtml: '<p>求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 的值。</p>',
    content: [{ k: 'html', html: '<p>解析：夹逼定理。</p>' }],
    data: { difficulty: 'easy' },
  },
  {
    id: 'l1-card-2',
    type: 'card',
    parent: null,
    order: 2,
    anchor: 'l1-card-2',
    title: '卡片二',
    content: [{ k: 'html', html: '<p>先看定理，再用定理。</p>' }],
  },
];

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: [{ id: 'ch1', title: '第一章 极限与连续' }],
    lectures: [
      {
        key: 'l1',
        number: 1,
        title: '函数极限',
        chapterId: 'ch1',
        sourceFile: '第1讲.html',
        outputFile: 'lecture-l1.html',
        blockCount: BLOCKS.length,
        exampleCount: 1,
      },
    ],
  });
  writeJson(path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'), { key: 'l1', blocks: BLOCKS });
}

/* 生产形态 service（与 tk7 同构）：真实原型方法 + 真实 Store + 真注册表 bus。 */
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

function addMark(service, params) {
  return service.bus.dispatch({
    v: 1,
    op: 'marks.add',
    params,
    ctx: { caller: 'tool', traceId: 'st53' },
  });
}

test('ST-53 card 正文（content[].html）里的 quote → created:true', async () => {
  seedProject();
  const { service, store } = makeService();
  const result = await addMark(service, {
    lecture: 'l1',
    blockId: 'l1-card-1',
    quote: '闭区间上连续函数必有最大值',
    color: 'green',
  });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.created, true);
  assert.equal(result.data.revision, 1);
  assert.equal(store.readSidecar('marks').entries[0].quote, '闭区间上连续函数必有最大值');
  service.intentQueue.dispose();
});

test('ST-53 example 题干（bodyHtml）里的 quote → created:true', async () => {
  seedProject();
  const { service, store } = makeService();
  const result = await addMark(service, {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    quote: '求极限',
    color: 'amber',
  });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.created, true);
  assert.equal(store.readSidecar('marks').entries.length, 1);
  service.intentQueue.dispose();
});

test('ST-53 不存在的 quote → bad-request，revision 与 entries 都不变（修前回 created:true）', async () => {
  seedProject();
  const { service, store } = makeService();
  const result = await addMark(service, {
    lecture: 'l1',
    blockId: 'l1-card-1',
    quote: '这段话不在块里',
    color: 'green',
  });
  assert.equal(result.ok, false, '不存在的原文不得落库');
  assert.equal(result.error.reason, 'bad-request');
  assert.match(result.error.message, /l1-card-1/, '错误消息点名块 id');
  assert.match(result.error.message, /这段话不在块里/, '错误消息带 quote 摘要');
  assert.deepEqual(result.error.details.lecture, 'l1');
  assert.deepEqual(result.error.details.blockId, 'l1-card-1');
  assert.equal(result.error.details.quote, '这段话不在块里');
  const marks = store.readSidecar('marks');
  assert.equal(marks.entries.length, 0, 'entries 不增');
  assert.equal(marks.revision, 0, 'revision 不增');
  service.intentQueue.dispose();
});

test('ST-53 不存在的块 / 不存在的讲次 → not-found（与 catalog.block 读块同口径）', async () => {
  seedProject();
  const { service } = makeService();
  const missingBlock = await addMark(service, { lecture: 'l1', blockId: 'l1-nope', quote: '随机原文' });
  assert.equal(missingBlock.ok, false);
  assert.equal(missingBlock.error.reason, 'not-found');
  assert.match(missingBlock.error.message, /block l1-nope not in l1/);
  const missingLecture = await addMark(service, { lecture: 'l9', blockId: 'l9-ex-1', quote: '随机原文' });
  assert.equal(missingLecture.ok, false);
  assert.equal(missingLecture.error.reason, 'not-found');
  service.intentQueue.dispose();
});

test('ST-53 prefix/suffix 消歧命中同一处 → created:true', async () => {
  seedProject();
  const { service, store } = makeService();
  const hit = await addMark(service, {
    lecture: 'l1',
    blockId: 'l1-card-2',
    quote: '定理',
    prefix: '用',
    suffix: '。',
    color: 'green',
  });
  assert.equal(hit.ok, true, JSON.stringify(hit.error));
  assert.equal(hit.data.created, true, 'prefix「用」＋suffix「。」指向第二处「定理」');
  assert.equal(store.readSidecar('marks').entries.length, 1);
  service.intentQueue.dispose();
});

test('ST-53 prefix/suffix 对不上 → bad-request，不落库', async () => {
  seedProject();
  const { service, store } = makeService();
  const miss = await addMark(service, {
    lecture: 'l1',
    blockId: 'l1-card-2',
    quote: '定理',
    prefix: '未',
    color: 'green',
  });
  assert.equal(miss.ok, false, 'prefix 不在 quote 前相邻位置时不得落库');
  assert.equal(miss.error.reason, 'bad-request');
  assert.equal(store.readSidecar('marks').entries.length, 0);
  assert.equal(store.readSidecar('marks').revision, 0);
  service.intentQueue.dispose();
});

test('ST-53 判重幂等保留：同三元组已在库 → created:false，不再走文本校验', async () => {
  seedProject();
  const { service, store } = makeService();
  const first = await addMark(service, { lecture: 'l1', blockId: 'l1-ex-1', quote: '夹逼定理' });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.created, true);
  const again = await addMark(service, { lecture: 'l1', blockId: 'l1-ex-1', quote: '夹逼定理' });
  assert.equal(again.ok, true);
  assert.equal(again.data.created, false);
  assert.equal(again.data.revision, 1, '判重不增 revision');
  assert.equal(store.readSidecar('marks').entries.length, 1);
  service.intentQueue.dispose();
});
