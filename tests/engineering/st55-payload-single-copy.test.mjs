/* ST-55（W22 第二波 / D55）：三个模型可见返回面不再把同一份数据写两份。
 *
 * 修前（基线 9d24383）：
 *   ① `listExamples()` 回 `{ items, examples, count, total }`，items 与 examples 指向同一数组、
 *      count 与 total 同值（报告 §6.5：examples.items 两份 + count/total）；
 *   ② `readLecture()` 回 `{ manifest, content }`，两个对象各带一份 blocks（manifest 那份只多
 *      contentHash；报告 §6.5：content.read 一讲 37.6 KB 里 manifest 占 9.9 KB）；
 *   ③ `listLectures()` 的 `recognition.lectures` 重复 `index.lectures` 讲次表，且同一讲两个
 *      文件名口径（`recognition.lectures[].file` vs `index.lectures[].sourceFile`）。
 *
 * 收单份后：listExamples 返回键恰为 `items,total`；manifest 无 `blocks`（块清单只在
 * `content.blocks`）；recognition 无 `lectures`（讲次表只在 `index.lectures`，sourceFile 唯一口径）。
 * 本用例逐条断言「副本不存在」＋「保留那份数据完整」（条数与字段抽样），防止删过头。
 *
 * 放 tests/engineering 而非派发单写的 tests/host：tests/host 有 tk163 的 `^tk\d+-` 命名门禁，
 * `st55-` 前缀会被判红（ST-77 已登记同型口径，tests/README:14 同样写波次门禁用例放
 * tests/engineering 或 tests/client）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listExamples } from '../../src/plugin/math-lecture/lib/query.mjs';
import { MathLectureService } from '../../src/plugin/math-lecture/index.js';
import { makeFixture, cleanFixture, uniqueFixtureRoot } from '../host/query-fixture.mjs';

/* 两讲各三题：l1 例 1.1–1.3、l2 例 2.1–2.3（难度分别 easy/medium/hard 之外的默认 easy）。 */
const LECTURES = [
  {
    number: 1,
    key: 'l1',
    title: '函数极限与连续',
    chapterId: 'ch1',
    examples: [
      { id: 'ex1', anchor: 'ex1', label: '例1.1', title: '例1.1' },
      { id: 'ex2', anchor: 'ex2', label: '例1.2', title: '例1.2' },
      { id: 'ex3', anchor: 'ex3', label: '例1.3', title: '例1.3' },
    ],
  },
  {
    number: 2,
    key: 'l2',
    title: '数列极限',
    chapterId: 'ch1',
    examples: [
      { id: 'ex1', anchor: 'ex1', label: '例2.1', title: '例2.1' },
      { id: 'ex2', anchor: 'ex2', label: '例2.2', title: '例2.2' },
      { id: 'ex3', anchor: 'ex3', label: '例2.3', title: '例2.3' },
    ],
  },
];

/* 生产形态 host service：Object.create 原型 + 真实 Store（与 w19/tk7 同口径），
 * 只为 listLectures 铺一个真实讲义目录（recognition 按文件名规则识别讲次）。 */
function serviceOf(root) {
  const store = makeFixture(root, LECTURES);
  const lecturesDir = path.join(root, 'src', 'lectures');
  fs.mkdirSync(lecturesDir, { recursive: true });
  for (const lec of LECTURES) {
    fs.writeFileSync(
      path.join(lecturesDir, `第${lec.number}讲-${lec.title}.html`),
      `<title>第${lec.number}讲 ${lec.title}</title>`,
      'utf8',
    );
  }
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: root,
    lectureSourceDir: lecturesDir,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  };
  service.store = store;
  service.logger = { error() {} };
  service.chapters = [{ id: 'ch1', title: '第一章 极限', lectures: [1, 2] }];
  return { service, store, lecturesDir };
}

test('ST-55 ① listExamples 返回面只有 items/total，两个同值副本不存在且数据完整', (t) => {
  const root = uniqueFixtureRoot('st55-examples-');
  t.after(() => cleanFixture(root));
  const store = makeFixture(root, LECTURES);

  const out = listExamples(store, {});
  assert.deepEqual(Object.keys(out).sort(), ['items', 'total'], '返回键恰为 items,total（examples/count 已删）');
  assert.equal('examples' in out, false, 'examples 副本不存在');
  assert.equal('count' in out, false, 'count 副本不存在');
  assert.equal(out.total, 6, 'total 仍是全量条数');
  assert.equal(out.items.length, 6, 'items 仍是全量单份');

  /* 字段抽样：单份列表仍带回跳所需字段（活字段不因收份而丢）。 */
  const first = out.items.find((item) => item.blockId === 'l1-ex1');
  assert.ok(first, 'l1-ex1 在 items 里');
  assert.deepEqual(
    { lecture: first.lecture, lectureNumber: first.lectureNumber, chapterId: first.chapterId, label: first.label },
    { lecture: 'l1', lectureNumber: 1, chapterId: 'ch1', label: '例1.1' },
    'items 保留 lecture/lectureNumber/chapterId/label',
  );
  assert.equal(first.type, 'example', 'items 保留 type');

  const none = listExamples(store, { difficulty: 'hard' });
  assert.equal(none.total, 0, '难度筛选仍生效（夹具全 easy）');
  assert.deepEqual(Object.keys(none).sort(), ['items', 'total'], '筛选后返回面无副本');
});

test('ST-55 ② readLecture 的 manifest 不再带 blocks，块清单只由 content.blocks 提供', async (t) => {
  const root = uniqueFixtureRoot('st55-read-');
  t.after(() => cleanFixture(root));
  const { service, store } = serviceOf(root);
  const index = store.readIndex();

  for (const entry of index.lectures) {
    const out = await service.readLecture(entry.key);
    assert.deepEqual(Object.keys(out).sort(), ['content', 'manifest'], '返回面仍只有 manifest/content 两份对象');
    assert.equal('blocks' in out.manifest, false, `${entry.key}: manifest.blocks 副本不存在`);
    assert.equal(Array.isArray(out.content.blocks), true, `${entry.key}: content.blocks 是唯一块清单`);
    assert.equal(out.content.blocks.length, entry.blockCount, `${entry.key}: content.blocks 条数不变`);
    /* manifest 其余元数据保留：lecture（含 number/key/title/chapterId）与 schemaVersion。 */
    assert.equal(out.manifest.schemaVersion, '1.0.0', 'manifest 其余元数据不丢');
    assert.deepEqual(
      {
        number: out.manifest.lecture.number,
        key: out.manifest.lecture.key,
        title: out.manifest.lecture.title,
        chapterId: out.manifest.lecture.chapterId,
      },
      { number: entry.number, key: entry.key, title: entry.title, chapterId: entry.chapterId },
      'manifest.lecture 元数据与索引一致',
    );
    const first = out.content.blocks[0];
    assert.equal(first.id, `${entry.key}-ex1`, 'content.blocks 第一块 id 与夹具一致');
  }
});

test('ST-55 ③ listLectures 的 recognition 不再带 lectures，讲次表只由 index.lectures 提供', async (t) => {
  const root = uniqueFixtureRoot('st55-list-');
  t.after(() => cleanFixture(root));
  const { service, lecturesDir } = serviceOf(root);

  const out = await service.listLectures();
  assert.equal('lectures' in out.recognition, false, 'recognition.lectures 重复讲次表不存在');
  assert.equal(out.index.lectures.length, 2, 'index.lectures 是唯一讲次表（两份）');
  for (const entry of out.index.lectures) {
    assert.equal(typeof entry.sourceFile, 'string', `${entry.key}: sourceFile 口径保留`);
    assert.match(entry.sourceFile, new RegExp(`第${entry.number}讲`), `${entry.key}: sourceFile 指向本讲源文件`);
  }
  /* recognition 其余字段保留：目录（脱敏投影）、ignored/chapters 等识别报告仍在。 */
  assert.equal(out.recognition.dir, 'src/lectures', '识别目录仍在且按项目内相对化');
  assert.equal(Array.isArray(out.recognition.ignored), true, 'ignored 仍在');
  assert.equal(Array.isArray(out.recognition.chapters), true, 'chapters 仍在');
  assert.ok(lecturesDir.endsWith('lectures'), '夹具目录存在（防空转）');
});
