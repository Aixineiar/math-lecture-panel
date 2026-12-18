/* NX-02 验收①②⑦：timeline.query 三类过滤＋分页、from 晚于 to 回 bad-request；
 * timeline.get 按 entryId 取 add 事件的时间与 snapshot；工具通道输出超 64KiB 截断并给 nextOffset；
 * timeline.stats 三个分组口径（kind/op/day）。夹具全落系统临时目录，结束递归删除。
 * 规格：21-nx-ops-spec §2.1（参数/返回/错误子集）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpRoot, seedProject, makeService, dispatch, seedTimeline, AT } from './nx02-fixture.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';

/* 时间线种子：四类 kind × 三种 op，跨四天，条数与时间都可判定。 */
const SEED = [
  {
    at: AT.day1,
    kind: 'wrongbook',
    op: 'add',
    entryId: 'wb-l1-l1-ex-1',
    lecture: 'l1',
    blockId: 'l1-ex-1',
    summary: '加入 wrongbook：例1.1',
    source: 'service',
    revision: 1,
    snapshot: { id: 'wb-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1', label: '例1.1' },
  },
  {
    at: AT.day2,
    kind: 'wrongbook',
    op: 'remove',
    entryId: 'wb-l1-l1-ex-1',
    lecture: 'l1',
    blockId: 'l1-ex-1',
    summary: '移除 wrongbook：例1.1',
    source: 'rpc',
    revision: 2,
    snapshot: { id: 'wb-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1' },
  },
  {
    at: AT.day2,
    kind: 'bookmarks',
    op: 'add',
    entryId: 'bm-l2-l2-ex-2',
    lecture: 'l2',
    blockId: 'l2-ex-2',
    summary: '加入 bookmarks：例2.2',
    source: 'tool',
    revision: 3,
    snapshot: { id: 'bm-l2-l2-ex-2', lecture: 'l2', blockId: 'l2-ex-2' },
  },
  {
    at: AT.day3,
    kind: 'progress',
    op: 'update',
    entryId: 'l3',
    lecture: 'l3',
    summary: '更新 progress：l3',
    source: 'bridge',
    revision: 4,
    changes: [{ field: 'scrollRatio', before: 0.2, after: 0.7 }],
  },
  {
    at: AT.day4,
    kind: 'collections',
    op: 'save',
    entryId: 'col-1764590000000-001',
    summary: '保存 collections：上周新增错题',
    source: 'service',
    revision: 5,
    snapshot: { id: 'col-1764590000000-001', title: '上周新增错题', items: [{ lecture: 'l1', blockId: 'l1-ex-1' }] },
  },
];

function serviceWithSeed(t, seed = SEED) {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  seedTimeline(service.store, seed);
  return { root, service };
}

test('NX-02① timeline.query：全部 / 时间区间 / 操作类型三类过滤', async (t) => {
  const { service } = serviceWithSeed(t);

  const all = await dispatch(service, 'timeline.query', {});
  assert.equal(all.ok, true, JSON.stringify(all.error));
  assert.equal(all.data.total, 5, '省略过滤条件即全部事件');
  assert.deepEqual(
    all.data.items.map((event) => event.id),
    ['ev-000001-000005', 'ev-000001-000004', 'ev-000001-000003', 'ev-000001-000002', 'ev-000001-000001'],
    '默认按 at 倒序（最新在前），同刻按 id 倒序',
  );

  const byRange = await dispatch(service, 'timeline.query', { from: AT.day2, to: AT.day3 });
  assert.equal(byRange.data.total, 3, 'from/to 是闭区间：day2 两条 + day3 一条');
  assert.deepEqual(
    byRange.data.items.map((event) => event.at),
    [AT.day3, AT.day2, AT.day2],
  );

  const byOp = await dispatch(service, 'timeline.query', { kinds: ['wrongbook'], ops: ['add', 'remove'] });
  assert.equal(byOp.data.total, 2, '错题时间线的全部新增与移除');
  assert.deepEqual(
    byOp.data.items.map((event) => `${event.op}:${event.entryId}`),
    ['remove:wb-l1-l1-ex-1', 'add:wb-l1-l1-ex-1'],
  );

  const byKindOpLecture = await dispatch(service, 'timeline.query', {
    kinds: ['bookmarks'],
    ops: ['add'],
    lecture: 'l2',
  });
  assert.equal(byKindOpLecture.data.total, 1, '类别 + 动词 + 讲次三条件同时生效');
  assert.equal(byKindOpLecture.data.items[0].entryId, 'bm-l2-l2-ex-2');

  const byEntry = await dispatch(service, 'timeline.query', { entryId: 'wb-l1-l1-ex-1' });
  assert.equal(byEntry.data.total, 2, '按条目取该条目的全部事件');

  const asc = await dispatch(service, 'timeline.query', { order: 'asc' });
  assert.equal(asc.data.items[0].id, 'ev-000001-000001', 'order=asc 按 at 正序');
});

test('NX-02① timeline.query：分页、from 晚于 to 回 bad-request', async (t) => {
  const { service } = serviceWithSeed(t);

  const page1 = await dispatch(service, 'timeline.query', { offset: 0, limit: 2 });
  assert.equal(page1.data.items.length, 2);
  assert.equal(page1.data.total, 5);
  assert.equal(page1.data.offset, 0);
  assert.equal(page1.data.limit, 2);
  assert.equal(page1.data.truncated, true, '还有后续页时置 truncated');
  assert.equal(page1.data.nextOffset, 2, '续取偏移＝offset+limit');

  const page3 = await dispatch(service, 'timeline.query', { offset: 4, limit: 2 });
  assert.equal(page3.data.items.length, 1);
  assert.equal(page3.data.truncated, false, '末页不再截断');
  assert.equal(page3.data.nextOffset, null);

  const reversed = await dispatch(service, 'timeline.query', { from: AT.day4, to: AT.day1 });
  assert.equal(reversed.ok, false, 'from 晚于 to 必须拒绝');
  assert.equal(reversed.error.reason, 'bad-request');
  assert.equal(reversed.error.code, 'gateway/bad-request', '§2.7：bad-request 出口码 gateway/bad-request');

  const badLimit = await dispatch(service, 'timeline.query', { limit: 501 });
  assert.equal(badLimit.ok, false, 'limit 超 500 由 schema 拒绝');
  assert.equal(badLimit.error.reason, 'bad-request');
  assert.deepEqual(
    badLimit.error.details.issues.map((issue) => issue.includes('above 500')),
    [true],
    '超界由入参校验报出，不进 handler',
  );
});

test('NX-02② timeline.get：按 entryId 取 add 事件的时间与 snapshot；id/entryId 互斥', async (t) => {
  const { service } = serviceWithSeed(t);

  const added = await dispatch(service, 'timeline.get', { entryId: 'wb-l1-l1-ex-1', op: 'add' });
  assert.equal(added.ok, true, JSON.stringify(added.error));
  assert.equal(added.data.event.op, 'add');
  assert.equal(added.data.event.at, AT.day1, 'add 事件的发生时间');
  assert.deepEqual(
    added.data.event.snapshot,
    { id: 'wb-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1', label: '例1.1' },
    'snapshot 原样回读（≤2KiB 全量保留）',
  );
  assert.equal(added.data.total, 1, '同条目同动词只有一条');

  const latest = await dispatch(service, 'timeline.get', { entryId: 'wb-l1-l1-ex-1' });
  assert.equal(latest.data.event.op, 'remove', '省略 op 取该条目最近一条事件');
  assert.equal(latest.data.total, 2, '条目的全部事件一并回给审计');

  const byId = await dispatch(service, 'timeline.get', { id: 'ev-000001-000005' });
  assert.equal(byId.data.event.kind, 'collections');
  assert.equal(byId.data.events, undefined, '按事件 id 直取只回单条');

  const both = await dispatch(service, 'timeline.get', { id: 'ev-000001-000001', entryId: 'wb-l1-l1-ex-1' });
  assert.equal(both.ok, false);
  assert.equal(both.error.reason, 'bad-request', 'id 与 entryId 都给一律 bad-request，不猜优先级');

  const neither = await dispatch(service, 'timeline.get', {});
  assert.equal(neither.ok, false);
  assert.equal(neither.error.reason, 'bad-request');

  const missing = await dispatch(service, 'timeline.get', { entryId: 'wb-l3-nope' });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.reason, 'not-found');
  assert.equal(missing.error.code, 'math-lecture/not-found', '§2.7：not-found 出口码 math-lecture/not-found');
});

test('NX-02 timeline.stats：kind / op / day 三种分组，from 晚于 to 回 bad-request', async (t) => {
  const { service } = serviceWithSeed(t);

  const byKind = await dispatch(service, 'timeline.stats', {});
  assert.equal(byKind.ok, true, JSON.stringify(byKind.error));
  assert.equal(byKind.data.total, 5);
  assert.deepEqual(
    byKind.data.groups.map((group) => `${group.key}:${group.count}`),
    ['wrongbook:2', 'bookmarks:1', 'collections:1', 'progress:1'],
    '默认按 kind 分组，计数降序、同数按 key 字典序',
  );
  const wrongbook = byKind.data.groups.find((group) => group.key === 'wrongbook');
  assert.equal(wrongbook.firstAt, AT.day1, '首末时间取该组极值');
  assert.equal(wrongbook.lastAt, AT.day2);

  const byOp = await dispatch(service, 'timeline.stats', { groupBy: 'op' });
  assert.deepEqual(
    byOp.data.groups.map((group) => `${group.key}:${group.count}`),
    ['add:2', 'remove:1', 'save:1', 'update:1'],
  );

  const byDay = await dispatch(service, 'timeline.stats', { groupBy: 'day' });
  assert.deepEqual(
    byDay.data.groups.map((group) => `${group.key}:${group.count}`),
    ['2026-11-24:1', '2026-11-26:2', '2026-11-29:1', '2026-12-01:1'],
    'day 分组按日期正序，key 取 at 的 UTC 日期',
  );

  const ranged = await dispatch(service, 'timeline.stats', { kinds: ['wrongbook'], from: AT.day2, to: AT.day4 });
  assert.equal(ranged.data.total, 1, 'kinds + 区间同时生效');
  assert.equal(ranged.data.from, AT.day2);
  assert.equal(ranged.data.to, AT.day4);

  const reversed = await dispatch(service, 'timeline.stats', { from: AT.day4, to: AT.day1 });
  assert.equal(reversed.ok, false);
  assert.equal(reversed.error.reason, 'bad-request');
});

test('NX-02⑦ 工具通道输出超 64KiB 截断并给 nextOffset；service/rpc 不截断', async (t) => {
  /* 每条约 2KiB snapshot，40 条 > 64KiB：工具通道必须截断，服务通道按 limit 原样给。 */
  const bulk = [];
  for (let index = 1; index <= 40; index += 1) {
    bulk.push({
      at: AT.day1,
      kind: 'wrongbook',
      op: 'add',
      entryId: `wb-l1-l1-ex-${index}`,
      lecture: 'l1',
      blockId: 'l1-ex-1',
      summary: `批量 ${index}`,
      source: 'service',
      revision: index,
      snapshot: { id: `wb-l1-l1-ex-${index}`, note: 'x'.repeat(1800) },
    });
  }
  const { service } = serviceWithSeed(t, bulk);

  const toolPage = await dispatch(service, 'timeline.query', { limit: 40 }, 'tool');
  assert.equal(toolPage.ok, true, JSON.stringify(toolPage.error));
  assert.equal(toolPage.data.truncated, true, '工具通道超 64KiB 置 truncated');
  assert.ok(toolPage.data.items.length < 40, '工具通道必须裁到 64KiB 以内');
  assert.ok(Buffer.byteLength(JSON.stringify(toolPage.data.items), 'utf8') <= 64 * 1024, '截断后 items 自身不超 64KiB');
  assert.equal(toolPage.data.nextOffset, toolPage.data.items.length, 'nextOffset＝offset+本页条数，续取一定前进');

  /* 续取：按 nextOffset 再取一次，直到取完，条数合计等于总数且无重复。 */
  const seen = new Set(toolPage.data.items.map((event) => event.id));
  let offset = toolPage.data.nextOffset;
  let guard = 0;
  while (offset != null && guard < 10) {
    guard += 1;
    const next = await dispatch(service, 'timeline.query', { offset, limit: 40 }, 'tool');
    assert.equal(next.ok, true);
    for (const event of next.data.items) {
      assert.ok(!seen.has(event.id), `续取不应重复事件 ${event.id}`);
      seen.add(event.id);
    }
    offset = next.data.nextOffset;
  }
  assert.equal(seen.size, 40, '按 nextOffset 续取可覆盖全部 40 条');

  /* 工具通道的默认 limit 取注册表 channelDefaults（50），服务通道取 schema 默认 100。 */
  const toolDefault = await dispatch(service, 'timeline.query', {}, 'tool');
  assert.equal(toolDefault.data.limit, 50, '工具通道未给 limit 时用 channelDefaults.tool.limit=50');
  const serviceDefault = await dispatch(service, 'timeline.query', {}, 'service');
  assert.equal(serviceDefault.data.limit, 100, '服务通道用 schema 默认 100');

  const servicePage = await dispatch(service, 'timeline.query', { limit: 40 }, 'service');
  assert.equal(servicePage.data.items.length, 40, '服务通道不按工具字节上限截断');
  assert.equal(servicePage.data.truncated, false);

  /* 时间线坏行只跳过并记 warning，不阻断查询（§3.1）。 */
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.appendFileSync(
    path.join(service.store.timelineStore.directory, 'timeline-current.jsonl'),
    '{"broken": \n',
    'utf8',
  );
  const afterBadLine = await dispatch(service, 'timeline.query', { limit: 40 }, 'service');
  assert.equal(afterBadLine.ok, true, '尾行残缺不影响查询');
  assert.equal(afterBadLine.data.total, 40, '坏行被跳过，事件数不变');
  assert.equal(afterBadLine.data.warnings.length, 1, '坏行进 warnings');
  assert.equal(afterBadLine.diagnostics.warnings.length, 1, 'warnings 同时进信封 diagnostics');
});

test('NX-R2 phase3 写调用点透传 operation：新增类写落 add 事件，来源取调用方通道', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  /* phase3 处理器按同步 sidecar 服务面读写（与 tk169 夹具同形）；这里包一层同步门面直连真 Store，
   * 时间线事件仍由 Store 内的 TimelineWriteMiddleware 提交落盘。 */
  const store = service.store;
  const syncService = {
    store,
    intentQueue: service.intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    readSidecar: (kind) => store.readSidecar(kind),
    writeSidecar: (kind, data, expected, context) => store.writeSidecar(kind, () => data, expected, context),
  };
  const bus = createMathLectureOperations(syncService, {
    ...createNxHandlers(service),
    ...createPhase3Handlers(syncService, { intentQueue: service.intentQueue }),
  });

  const mark = await bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l1', blockId: 'l1-ex-1', quote: '求', color: 'green' },
    ctx: { caller: 'rpc' },
  });
  assert.equal(mark.ok, true, JSON.stringify(mark.error));
  const wb = await bus.dispatch({
    v: 1,
    op: 'wrongbook.add',
    params: { lecture: 'l1', blockId: 'l1-ex-2', difficulty: 'medium' },
    ctx: { caller: 'rpc' },
  });
  assert.equal(wb.ok, true, JSON.stringify(wb.error));
  const grade = await bus.dispatch({
    v: 1,
    op: 'wrongbook.grade',
    params: { id: wb.data.entry.id, result: 'correct' },
    ctx: { caller: 'rpc' },
  });
  assert.equal(grade.ok, true, JSON.stringify(grade.error));

  const events = service.store.timelineStore.readEvents().events;
  const markEvent = events.find((event) => event.kind === 'marks' && event.entryId === mark.data.entry.id);
  assert.ok(markEvent, 'marks.add 落 marks 时间线事件');
  assert.equal(markEvent.op, 'add', '新增类写落 add（不再恒为 update）');
  assert.equal(markEvent.source, 'rpc', '事件来源取调用方通道，不恒为 service');
  const wbEvent = events.find(
    (event) => event.kind === 'wrongbook' && event.entryId === wb.data.entry.id && event.op === 'add',
  );
  assert.ok(wbEvent, 'wrongbook.add 落 add 事件');
  assert.equal(wbEvent.source, 'rpc');
  const gradeEvent = events.find(
    (event) => event.kind === 'wrongbook' && event.entryId === wb.data.entry.id && event.op === 'grade',
  );
  assert.ok(gradeEvent, 'wrongbook.grade 落 grade 事件');
  assert.equal(gradeEvent.source, 'rpc');
});
