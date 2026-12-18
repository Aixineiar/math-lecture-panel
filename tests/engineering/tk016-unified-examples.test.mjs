/* TK-16（D7-#6）：`query.unified` 的 examples 分支对纯文本查询恒为空。
 *
 * 缺陷：`locate` 只按讲次号 / 例题序号 / 例题标签打分，`score > 0` 门槛把纯文本查询的候选
 * 恒清空 → examples 分支永远 0 行，而全文分支其实命中例题块。
 * 修法：`locate` 无候选时回退 `searchFulltext(store, text, { type: 'example', limit: 50 })`
 * （过滤交给 `searchFulltext` 自己），出额取 `Math.min(20, room)`，合计上限语义不动。
 *
 * 本用例锁：① 纯文本查询 examples 非空；② 只回例题块（非例题块被 searchFulltext 的 type
 * 过滤挡掉，不是取回后二次筛）；③ examples + fulltext 合计 ≤ 20；④ 有候选时仍走 locate，
 * 不回退（既有语义不变）；⑤ 工具通道同口径。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpRoot, makeService, dispatch } from './nx02-fixture.mjs';
import { seedUnified } from './nx03-fixture.mjs';

const groupOf = (data, type) => data.groups.find((group) => group.type === type);

function serviceWithNote(t) {
  const root = tmpRoot(t, 'mlp-tk016-');
  seedUnified(root);
  /* 追加一条含同一关键字的 note 块：证明 examples 分支只回例题，不会把全文命中行整段搬来。 */
  const contentPath = path.join(root, 'src', 'content', 'l1', 'content.json');
  const content = JSON.parse(fs.readFileSync(contentPath, 'utf8'));
  content.blocks.push({
    id: 'l1-note-1',
    type: 'note',
    anchor: 'note-1',
    title: '注',
    content: [{ k: 'html', html: '<p>洛必达法则的注意事项。</p>' }],
  });
  fs.writeFileSync(contentPath, JSON.stringify(content, null, 2), 'utf8');
  return makeService(root);
}

test('TK-16 纯文本查询的 examples 分支回退全文索引，只回例题块', async (t) => {
  const service = serviceWithNote(t);

  const result = await dispatch(service, 'query.unified', { text: '洛必达', limit: 20 });
  assert.equal(result.ok, true, JSON.stringify(result.error));

  const examples = groupOf(result.data, 'examples');
  assert.ok(examples.items.length > 0, '基线为空数组；修后 examples 必须非空');
  assert.deepEqual(
    examples.items.map((item) => item.blockId),
    ['l2-ex-2'],
    '只回例题块：note 块由 searchFulltext 的 type 过滤挡掉（不是取回命中行后二次筛）',
  );
  const hit = examples.items[0];
  assert.equal(hit.lecture, 'l2');
  assert.equal(hit.label, '例2.2');
  assert.equal('title' in hit, false, '块 title 为空串时 nxRow 不落键（空值约定）');
  assert.equal(hit.path.lectureLabel, '第2讲', '回退行仍由 nxRow 补路径元信息');
  assert.equal(hit.path.chapterTitle, '导数与微分');

  const fulltext = groupOf(result.data, 'fulltext');
  assert.ok(fulltext.items.length >= 2, '全文分支同时命中例题块与 note 块');
  assert.ok(
    examples.items.length + fulltext.items.length <= 20,
    `examples + fulltext 合计 ≤ 20（实际 ${examples.items.length + fulltext.items.length}）`,
  );
  assert.ok(result.data.stats.branches.every((branch) => typeof branch.count === 'number'));
});

test('TK-16 回退出额受 min(20, room) 约束：limit=1 时 examples 只取 1 行', async (t) => {
  const service = serviceWithNote(t);
  for (const caller of ['rpc', 'tool']) {
    const result = await dispatch(service, 'query.unified', { text: '洛必达', limit: 1 }, caller);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.data.total, 1, `${caller} 通道：合计上限仍是 1`);
    assert.equal(groupOf(result.data, 'examples').items.length, 1, 'examples 先占额度');
    assert.equal(groupOf(result.data, 'fulltext').items.length, 0, '剩余额度为 0，fulltext 为空组');
  }

  const toolDefault = await dispatch(service, 'query.unified', { text: '洛必达' }, 'tool');
  assert.equal(toolDefault.ok, true);
  assert.ok(groupOf(toolDefault.data, 'examples').items.length > 0, '工具通道默认 limit 50 下同样非空');
  assert.ok(toolDefault.data.total <= 50, '工具通道合计上限不变');
});

test('TK-16 有候选时仍走 locate，不回退（既有语义不变）', async (t) => {
  const service = serviceWithNote(t);
  const result = await dispatch(service, 'query.unified', { text: '例三', include: ['examples'] });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  const examples = groupOf(result.data, 'examples');
  assert.deepEqual(
    examples.items.map((item) => item.blockId),
    ['l1-ex-3', 'l2-ex-3', 'l3-ex-3'],
    '「例三」仍按 locate 的讲次升序候选出 3 行',
  );
  for (const item of examples.items) assert.equal(item.score, 4, 'locate 的计分口径不变');
});
