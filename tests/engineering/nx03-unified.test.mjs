/* NX-03 五条验收（21-nx-ops-spec §5.2）：
 * ①「第三讲」命中讲次分支；②「例三」命中例题分支且多讲候选升序；③「洛必达」命中全文分支；
 * ④ 路径元信息与 index.chapters 单源一致；⑤ tags 无数据回空组并置 skipped。
 * 另加：locate 的 query/candidates/hits/items 与 stats 逐字回归、include/limit 口径、
 * 方法面差集归零 21/21、client 章名副本零新增。夹具全落系统临时目录。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpRoot, makeService, dispatch } from './nx02-fixture.mjs';
import { seedUnified, tagEntry, bulkBookmarks } from './nx03-fixture.mjs';
import { locate } from '../../src/plugin/math-lecture/lib/query.mjs';
import { fitUnifiedOutput } from '../../src/plugin/math-lecture/index.js';
import { nxRow, NX_LECTURE_PATTERN, NX_LECTURE_PATTERN_SOURCE } from '../../src/shared/nx-row.mjs';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  NX_OPERATION_SPECS,
  PANEL_APPENDED_ALIASES,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function serviceOf(t, options) {
  const root = tmpRoot(t, 'mlp-nx03-');
  const { chapterTitle } = seedUnified(root, options);
  return { root, service: makeService(root), chapterTitle };
}

const groupOf = (data, type) => data.groups.find((group) => group.type === type);
const branchOf = (data, type) => data.stats.branches.find((branch) => branch.type === type);

test('NX-03① 「第三讲」命中讲次分支，路径带讲次标签与章名', async (t) => {
  const { service, chapterTitle } = serviceOf(t);
  const result = await dispatch(service, 'query.unified', { text: '第三讲' });
  assert.equal(result.ok, true, JSON.stringify(result.error));

  const lectures = groupOf(result.data, 'lectures');
  assert.equal(lectures.items.length, 1, '讲次分支恰命中第三讲');
  const row = lectures.items[0];
  assert.equal(row.lecture, 'l3');
  assert.equal(row.lectureNumber, 3);
  assert.equal(row.path.lectureLabel, '第3讲', '讲次标签由 host 侧派生');
  assert.equal(row.path.chapterTitle, chapterTitle.c2, '章名取 index.chapters 单源');

  /* 例题分支：讲次剪枝后低分候选仍是第三讲的例题（与 locate 语义一致）。 */
  const examples = groupOf(result.data, 'examples');
  assert.equal(examples.items.length, 3, '第三讲三题');
  assert.deepEqual(
    examples.items.map((item) => item.lecture),
    ['l3', 'l3', 'l3'],
  );
  /* 八个分支都在（含空的），顺序按 §2.6 的八分支序。 */
  assert.deepEqual(
    result.data.groups.map((group) => group.type),
    ['lectures', 'examples', 'fulltext', 'bookmarks', 'marks', 'wrongbook', 'tags', 'timeline'],
    '分组顺序固定，空分支也占位',
  );
});

test('NX-03② 「例三」命中例题分支，多讲候选按讲次升序', async (t) => {
  const { service } = serviceOf(t);
  const result = await dispatch(service, 'query.unified', { text: '例三', include: ['examples'] });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.groups.length, 1, 'include 只留例题分支');

  const examples = groupOf(result.data, 'examples');
  assert.equal(examples.items.length, 3, '三讲各有一道第三例');
  assert.deepEqual(
    examples.items.map((item) => `${item.lectureNumber}:${item.label}`),
    ['1:例1.3', '2:例2.3', '3:例3.3'],
    '同分候选按讲次升序（locate 的既有排序口径）',
  );
  assert.deepEqual(
    examples.items.map((item) => item.blockId),
    ['l1-ex-3', 'l2-ex-3', 'l3-ex-3'],
  );
  assert.deepEqual(
    examples.items.map((item) => item.path.blockLabel),
    ['例1.3', '例2.3', '例3.3'],
    '行内 path.blockLabel 就是例题标签',
  );
  for (const item of examples.items) assert.equal(item.score, 4, '例题序号命中 4 分（locate 计分口径不变）');
});

test('NX-03③ 「洛必达」命中全文分支（含摘要与块定位）', async (t) => {
  const { service } = serviceOf(t);
  const result = await dispatch(service, 'query.unified', { text: '洛必达' });
  assert.equal(result.ok, true, JSON.stringify(result.error));

  const blocks = groupOf(result.data, 'fulltext');
  assert.ok(blocks.items.length >= 1, '全文分支至少一条命中');
  const hit = blocks.items.find((item) => item.blockId === 'l2-ex-2');
  assert.ok(hit, '命中正文含「洛必达」的 l2-ex-2');
  assert.equal(hit.lecture, 'l2');
  assert.equal(hit.anchor, 'ex-l2-2');
  assert.match(hit.snippet, /洛必达/, '摘要带命中片段');
  assert.ok(hit.score >= 1);
  assert.equal(hit.path.chapterTitle, '导数与微分', '全文分支同样带路径元信息');

  /* 同一查询的其他分支也都命中各自的条目（书签标题、标记引文、错题标签）。 */
  assert.deepEqual(
    groupOf(result.data, 'bookmarks').items.map((item) => item.entryId),
    ['bm-l1-l1-ex-1'],
  );
  assert.deepEqual(
    groupOf(result.data, 'marks').items.map((item) => item.entryId),
    ['mk-l3-l3-ex-3'],
  );
  assert.equal(groupOf(result.data, 'marks').items[0].color, 'green');
  assert.equal(groupOf(result.data, 'tangray'), undefined, '不存在的分支不凭空出现');
});

test('NX-03④ 路径元信息与 index.chapters 单源一致（每行都对得上章表，含 tags 行）', async (t) => {
  /* D152 B2：带 tags 数据跑，确保 tags 行也进逐行比对（此前 tags 组为空、缺 chapterId 的行全被跳过＝空转）。 */
  const { service } = serviceOf(t, { tags: [tagEntry()] });
  const result = await dispatch(service, 'query.unified', { text: '洛必达' });
  const index = service.store.readIndex();
  const chapterTitle = new Map(index.chapters.map((chapter) => [chapter.id, chapter.title]));

  let checkedRows = 0;
  let checkedChapterRows = 0;
  for (const group of result.data.groups) {
    for (const row of group.items) {
      checkedRows += 1;
      assert.ok(
        row.path && typeof row.path.lectureLabel === 'string',
        `${group.type} 行必有 path.lectureLabel（§3.4）`,
      );
      if (row.lectureNumber != null) assert.equal(row.path.lectureLabel, `第${row.lectureNumber}讲`);
      if (row.chapterId) {
        checkedChapterRows += 1;
        assert.equal(
          row.path.chapterTitle,
          chapterTitle.get(row.chapterId),
          `${group.type}/${row.lecture} 的章名必须等于 index.chapters 的章名（单源）`,
        );
        assert.equal(row.chapterTitle, chapterTitle.get(row.chapterId), '行内 chapterTitle 与 path 同源');
      } else {
        assert.equal(row.path.chapterTitle, undefined, '无章时不编造章名');
      }
    }
  }
  assert.ok(checkedRows > 0 && checkedChapterRows > 0, '逐行比对必须真的跑到行（防空转）');

  /* tags 行专项（B2）：行内讲次取首个 target，path 必须与行内同源派生，不许空 label／缺章名。 */
  const tagRow = groupOf(result.data, 'tags').items[0];
  assert.ok(tagRow, 'tags 分支有数据时必须成行');
  assert.equal(tagRow.lecture, 'l2', 'tags 行内讲次取首个 target');
  assert.equal(tagRow.path.lectureLabel, '第2讲', 'tags 行 path.lectureLabel 与行内讲次同源（修正前为空串）');
  assert.equal(tagRow.path.chapterTitle, chapterTitle.get('c2'), 'tags 行 path.chapterTitle 与行内 chapterId 同源');
  assert.equal(tagRow.chapterTitle, tagRow.path.chapterTitle, '行内与路径同源');
  assert.equal(tagRow.path.blockLabel, '洛必达专题', 'tags 行的 blockLabel 取标签名');

  /* 章名单源不在 client：客户端产物里没有任何章名字面量，也不许出现章名字面上写死的表。
   * NX-05（D158 准）演进：统一查询结果面的面包屑要把 host 填好的 path 三段显示出来，
   * 客户端因此会读到 `path.chapterTitle` 这一个**字段名**——D29 禁的是「章名副本」，
   * 不是禁止读 host 供值的字段。守卫收紧成「每一次出现都必须是 path 上的属性读取」，
   * 章名字面量与章表零出现的断言逐字保留，覆盖不减。 */
  const clientSrc = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/client.js'), 'utf8');
  const chapterRefs = clientSrc.match(/path\.chapterTitle|chapterTitle/g) || [];
  assert.equal(chapterRefs.length, 1, '只允许面包屑消费处出现一次 path 上的章名读取');
  assert.equal(
    (clientSrc.match(/path\.chapterTitle/g) || []).length,
    chapterRefs.length,
    'client 里的章名引用必须全部是 path 属性读取，不许有独立声明或副本（D29）',
  );
  const realChapters = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/chapters.json'), 'utf8')).chapters;
  for (const chapter of realChapters) {
    assert.equal(
      clientSrc.includes(chapter.title),
      false,
      `client 产物不得内联章名「${chapter.title}」（路径元信息由 host 单源填充）`,
    );
  }
});

test('NX-03⑤ tags 无数据回空组并置 skipped；有数据时正常成行', async (t) => {
  const withoutTags = serviceOf(t);
  const empty = await dispatch(withoutTags.service, 'query.unified', { text: '洛必达' });
  const tagsGroup = groupOf(empty.data, 'tags');
  assert.deepEqual(tagsGroup.items, [], 'tags 无数据时回空组');
  assert.equal(
    branchOf(empty.data, 'tags').skipped,
    'capability-unsupported',
    '空组带 skipped 标记（§2.3），不阻断其余分支',
  );
  assert.ok(groupOf(empty.data, 'fulltext').items.length >= 1, '其余分支照常返回');

  const withTags = serviceOf(t, { tags: [tagEntry()] });
  const filled = await dispatch(withTags.service, 'query.unified', { text: '洛必达' });
  const rows = groupOf(filled.data, 'tags').items;
  assert.equal(rows.length, 1, '标签按名称命中');
  assert.equal(rows[0].entryId, 'tg-1764590000000-001');
  assert.equal(rows[0].title, '洛必达专题');
  assert.equal(rows[0].targetCount, 2, '标签分支带目标计数（§3.4 targetCount）');
  assert.equal(branchOf(filled.data, 'tags').skipped, undefined, '有数据时不再置 skipped');

  /* 名称不命中时仍是空组，但不置 skipped（能力在、只是没命中）。 */
  const miss = await dispatch(withTags.service, 'query.unified', { text: '不存在的生僻词组合' });
  assert.deepEqual(groupOf(miss.data, 'tags').items, []);
  assert.equal(branchOf(miss.data, 'tags').skipped, undefined);
});

test('NX-03 locate 回归：query/candidates/count/total/stats 口径（W19 ST-50 单份载荷）', async (t) => {
  const { service } = serviceOf(t);
  const located = locate(service.store, '例三');
  /* W19 ST-50：候选只保留 candidates 一份（修前三份指向同一数组），count/total 配套。 */
  assert.deepEqual(Object.keys(located), ['query', 'candidates', 'count', 'total', 'stats'], '返回面字段集');
  assert.equal(located.count, located.candidates.length, 'count＝本批候选条数');
  assert.equal(located.total, located.candidates.length, 'total＝命中总数（本处无截断，两者相等）');
  assert.deepEqual(located.query, { raw: '例三', exampleOrdinal: 3 }, 'parseQuery 结果逐字不变');
  assert.deepEqual(located.stats, { indexed: true, scanned: 9, total: 9 }, 'stats 三字段逐字不变');
  assert.deepEqual(
    located.candidates.map((candidate) => Object.keys(candidate)),
    Array(3).fill(['lectureNumber', 'blockId', 'anchor', 'label', 'title', 'score', 'lecture', 'type']),
    '候选字段集与顺序逐字不变',
  );

  /* 统一查询的例题分支与 locate 一一对应（同一取数，不另立一套口径）。 */
  const unified = await dispatch(service, 'query.unified', { text: '例三', include: ['examples'] });
  assert.deepEqual(
    groupOf(unified.data, 'examples').items.map((row) => `${row.lecture}:${row.blockId}:${row.score}`),
    located.candidates.map((candidate) => `${candidate.lecture}:${candidate.blockId}:${candidate.score}`),
    '例题分支与 locate 的候选逐项对应',
  );

  /* 讲次查询的 stats.scanned 是剪枝后的池大小（原口径），不因 NX-03 变动。 */
  assert.deepEqual(locate(service.store, '第三讲').stats, { indexed: true, scanned: 3, total: 9 });
});

test('NX-03 口径：include 过滤、全分支上限与工具通道默认 50', async (t) => {
  const { service } = serviceOf(t, { tags: [tagEntry()] });

  const limited = await dispatch(service, 'query.unified', { text: '例三', limit: 2 });
  assert.equal(limited.ok, true, JSON.stringify(limited.error));
  assert.equal(limited.data.total, 2, 'limit 是全分支合计上限');
  assert.equal(limited.data.truncated, true, '有分支被截断时置 truncated');
  assert.equal(groupOf(limited.data, 'examples').items.length, 2);

  const twoBranches = await dispatch(service, 'query.unified', {
    text: '洛必达',
    include: ['fulltext', 'tags'],
  });
  assert.deepEqual(
    twoBranches.data.groups.map((group) => group.type),
    ['fulltext', 'tags'],
    'include 只留指定分支且保持八分支序',
  );

  const toolDefault = await dispatch(service, 'query.unified', { text: '例三' }, 'tool');
  assert.equal(toolDefault.ok, true);
  assert.deepEqual(
    toolDefault.data.groups.map((group) => group.type),
    ['lectures', 'examples', 'fulltext', 'bookmarks', 'marks', 'wrongbook', 'tags', 'timeline'],
    '工具通道默认 limit 50 覆盖不了 8 行，八分支齐全',
  );

  const badText = await dispatch(service, 'query.unified', { text: '' });
  assert.equal(badText.ok, false);
  assert.equal(badText.error.reason, 'bad-request', 'text 至少 1 字（schema）');

  /* stats.branches 的每项都带 type/count/ms（§2.3 output）。 */
  for (const branch of toolDefault.data.stats.branches) {
    assert.equal(typeof branch.type, 'string');
    assert.equal(typeof branch.count, 'number');
    assert.equal(typeof branch.ms, 'number');
  }
});

test('NX-03 B1（D152）：无讲次时间线行按 §3.4 加性口径出空串讲次与空 label', async (t) => {
  const { service } = serviceOf(t);
  const saved = await dispatch(service, 'collection.save', {
    title: '上周新增错题',
    items: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.error));

  const result = await dispatch(service, 'query.unified', { text: '上周新增错题' });
  const rows = groupOf(result.data, 'timeline').items;
  assert.equal(rows.length, 1, '时间线分支命中 collections 的 save 事件');
  assert.equal(rows[0].op, 'save');
  assert.match(rows[0].entryId, /^col-/);
  assert.equal(rows[0].lecture, '', '无讲次源行 lecture 为空串（§3.4 D152 addendum）');
  assert.equal(rows[0].path.lectureLabel, '', 'path.lectureLabel 同步为空串');
  assert.equal(rows[0].path.chapterTitle, undefined, '无讲次行不编造章名');

  /* 纯函数层：空串只对「声明为非讲次源」的行放行；讲次源行的空串/非法值直接抛错。 */
  assert.throws(() => nxRow({ lecture: '' }), /讲次源行/, '未标记的非讲次源空串必须抛错');
  assert.throws(() => nxRow({ lecture: 'x1' }), /l\[0-9\]/, '非法讲次键必须抛错');
  const otherSource = nxRow({ lecture: '', lectureSource: 'other' });
  assert.equal(otherSource.lecture, '');
  assert.equal(otherSource.path.lectureLabel, '');
  assert.equal(NX_LECTURE_PATTERN_SOURCE, '^l[0-9]+$|^$', '§3.4 放宽后的 pattern 逐字');
  assert.equal(NX_LECTURE_PATTERN.test(''), true, '空串在放宽后合法');
  assert.equal(NX_LECTURE_PATTERN.test('l3'), true);
  assert.equal(NX_LECTURE_PATTERN.test('L3'), false);
  assert.equal(NX_LECTURE_PATTERN.test('l3-'), false);
});

test('NX-03 N1（D152）：工具通道 64KiB 截断＋nextOffset；服务通道不截断', async (t) => {
  const { service } = serviceOf(t, { bookmarks: bulkBookmarks(300) });

  const toolPage = await dispatch(service, 'query.unified', { text: '洛必达', limit: 500 }, 'tool');
  assert.equal(toolPage.ok, true, JSON.stringify(toolPage.error));
  assert.equal(toolPage.data.truncated, true, '工具通道超 64KiB 置 truncated');
  assert.ok(toolPage.data.total < 300, `工具通道必须裁到预算内，实交付 ${toolPage.data.total} 行`);
  assert.ok(
    Buffer.byteLength(JSON.stringify(toolPage.data), 'utf8') <= 64 * 1024,
    '截断后整个 data 不超 64KiB（含信封字段）',
  );
  assert.equal(toolPage.data.nextOffset, toolPage.data.total, 'nextOffset＝已交付行数，续取一定前进');
  assert.equal(toolPage.diagnostics.truncated, true, '信封 diagnostics.truncated 同步');
  assert.equal(toolPage.diagnostics.nextOffset, toolPage.data.total, '信封 diagnostics.nextOffset 同步');
  assert.equal(toolPage.data.groups.length, 8, '截断不丢分支骨架');
  assert.equal(
    toolPage.data.stats.branches.reduce((sum, branch) => sum + branch.count, 0),
    toolPage.data.total,
    '分支计数之和＝实际交付行数（stats 与 groups 不打架）',
  );

  const servicePage = await dispatch(service, 'query.unified', { text: '洛必达', limit: 500 }, 'service');
  assert.equal(servicePage.ok, true, JSON.stringify(servicePage.error));
  assert.equal(servicePage.data.truncated, false, '服务通道不按字节截断');
  assert.ok(servicePage.data.total >= 300, `服务通道给全量行，实交付 ${servicePage.data.total} 行`);
  assert.equal(servicePage.data.nextOffset, null, '服务通道不给 nextOffset');
  assert.ok(
    Buffer.byteLength(JSON.stringify(servicePage.data), 'utf8') > 64 * 1024,
    '服务通道确实超过 64KiB（截断只对工具通道生效）',
  );

  /* 小结果集时工具通道不截断，仍给已交付行数（便于调用方判断有无剩余）。 */
  const small = await dispatch(service, 'query.unified', { text: '不存在的生僻词组合' }, 'tool');
  assert.equal(small.ok, true);
  assert.equal(small.data.truncated, false);
  assert.equal(small.data.nextOffset, 0, '零行时 nextOffset=0');

  /* quota-exceeded 口径（单行就超预算）：直接压 fitUnifiedOutput 的兜底分支。
   * 正常行内容上界（snippet ≤200 字）达不到这里，故用合成行取证。 */
  const hugeGroups = [
    { type: 'examples', items: [{ lecture: 'l1', title: 'x'.repeat(4096) }] },
    { type: 'fulltext', items: [] },
  ];
  assert.throws(
    () => fitUnifiedOutput(hugeGroups, 1024),
    (err) => err.name === 'OperationError' && err.reason === 'quota-exceeded',
    '单行超预算回 quota-exceeded，不静默丢行也不返回超预算响应',
  );
  const fitted = fitUnifiedOutput(hugeGroups, 8192);
  assert.equal(fitted.cut, false, '预算够时不截断');
  assert.equal(fitted.total, 1);
});

test('NX-03 差集归零 21/21：面板 12＋NX 8＋末挂全文＝host 子面 21，两侧无差', () => {
  const panel = panelRemoteMethods().map(([name]) => name);
  const hostMethods = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.rpcName);
  const frozen = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.legacy).map((op) => op.rpcName);
  const nx = NX_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.rpcName);

  assert.equal(frozen.length, 13, '冻结别名 13 条逐字');
  assert.equal(nx.length, 8, 'NX host 八条');
  assert.equal(frozen.length + nx.length, 21, 'host 子面 21 项（§4.2 第三四步口径）');
  assert.deepEqual(
    panel.slice(-(nx.length + PANEL_APPENDED_ALIASES.length)),
    [...nx, 'searchFulltext'],
    '尾部＝NX 八条＋末挂全文',
  );
  assert.deepEqual(
    panel.filter((name) => !hostMethods.includes(name)),
    [],
    'clientOnly 空',
  );
  assert.deepEqual(
    hostMethods.filter((name) => !panel.includes(name)),
    [],
    'hostOnly 空（差集归零）',
  );
  assert.equal(panel.length, hostMethods.length, '两侧等长');
});
