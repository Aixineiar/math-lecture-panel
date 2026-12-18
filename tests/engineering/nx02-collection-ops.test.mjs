/* NX-02①（collection 半）：collection.save/list/remove 的写路径、幂等、配额与错误子集，
 * 以及三条写操作在时间线上落的 save/remove 事件（§2.2 sideEffects）。
 * 夹具全落系统临时目录，结束递归删除。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpRoot, seedProject, makeService, dispatch, NINE_ITEMS } from './nx02-fixture.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createNxHandlers } from '../../src/plugin/math-lecture/index.js';

const SELECTION = NINE_ITEMS.slice(0, 3);

function timelineEvents(service) {
  return service.store.timelineStore.readEvents().events;
}

test('NX-02 collection.save：条目形态、判重幂等、时间线 save 事件、撤销栈', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);

  const saved = await dispatch(service, 'collection.save', {
    title: '上周新增错题',
    items: SELECTION,
    source: { op: 'timeline.query', params: { kinds: ['wrongbook'] } },
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.error));
  assert.equal(saved.data.created, true);
  assert.equal(saved.data.revision, 1);
  const entry = saved.data.entry;
  assert.match(entry.id, /^col-[0-9]{13}-[0-9]{3}$/, '条目 id 取 col-毫秒-段内序号（§3.2）');
  assert.equal(entry.title, '上周新增错题');
  assert.deepEqual(entry.items, SELECTION, '选择集按给定顺序原样存');
  assert.match(entry.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(entry.source, { op: 'timeline.query', params: { kinds: ['wrongbook'] } }, 'source 只用于展示与审计');

  /* 落盘：collections sidecar 里真的多了一条。 */
  const onDisk = JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'collections.json'), 'utf8'));
  assert.equal(onDisk.schemaVersion, '1.0.0', '§3.5：sidecar 契约版本仍 1.0.0');
  assert.equal(onDisk.kind, 'collections');
  assert.deepEqual(
    onDisk.entries.map((item) => item.id),
    [entry.id],
  );

  /* 时间线：save 事件（§2.2 sideEffects 的 timeline:save 事件）。 */
  const events = timelineEvents(service);
  const saveEvent = events.find((event) => event.kind === 'collections' && event.op === 'save');
  assert.ok(saveEvent, '保存集合必须落一条 collections/save 时间线事件');
  assert.equal(saveEvent.entryId, entry.id, '事件按条目 id 关联');
  assert.match(saveEvent.summary, /^保存collections：/, '摘要口径与既有 summaryOf 一致（保存<kind>：<label>）');
  assert.equal(saveEvent.source, 'rpc', '事件来源取调用方通道（本调用是 rpc）');
  assert.equal(
    saveEvent.snapshot,
    undefined,
    '§3.1：条目快照只在 add/remove 事件必带，save 事件不带（审计靠 entryId + revision）',
  );

  /* 幂等（natural）：同 title 加同 items 判重返回既有条目，不增 revision。 */
  const again = await dispatch(service, 'collection.save', { title: '上周新增错题', items: SELECTION });
  assert.equal(again.ok, true);
  assert.equal(again.data.created, false, '重复保存回既有条目');
  assert.equal(again.data.entry.id, entry.id);
  assert.equal(again.data.revision, 1, '判重命中不增 revision（不写盘）');
  assert.equal(timelineEvents(service).length, events.length, '判重命中不落第二条事件');

  /* 同 title 不同 items 是另一条（title 允许重复，条目按 id 区分）。 */
  const another = await dispatch(service, 'collection.save', { title: '上周新增错题', items: SELECTION.slice(0, 2) });
  assert.equal(another.data.created, true);
  assert.notEqual(another.data.entry.id, entry.id);
  assert.equal(another.data.revision, 2);

  /* 撤销栈：data.undo 读同一张表（kind=collections）。D-36：保存是新增，逆动作是 remove ids；
   * 删除才是 restore entries。栈按动作回放等价于撤销保存。 */
  const stack = service.phase2UndoStacks.get('collections');
  assert.ok(Array.isArray(stack) && stack.length === 2, '每次保存压一条撤销动作');
  assert.equal(stack[0].type, 'remove', '保存的逆动作是 remove（撤销新增）');
  assert.deepEqual(stack[0].ids, [entry.id]);
  assert.equal(stack[1].type, 'remove');
  assert.deepEqual(stack[1].ids, [another.data.entry.id]);
});

test('NX-02 collection.save：参数越界与配额', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);

  const longTitle = await dispatch(service, 'collection.save', { title: 'x'.repeat(41), items: SELECTION });
  assert.equal(longTitle.ok, false);
  assert.equal(longTitle.error.reason, 'bad-request', 'title 超 40 字由 schema 拒绝');

  const emptyItems = await dispatch(service, 'collection.save', { title: '空集合', items: [] });
  assert.equal(emptyItems.ok, false);
  assert.equal(emptyItems.error.reason, 'bad-request', '选择集至少 1 项');

  const tooMany = await dispatch(service, 'collection.save', {
    title: '超限',
    items: Array.from({ length: 201 }, () => ({ lecture: 'l1', blockId: 'l1-ex-1' })),
  });
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.error.reason, 'bad-request', '选择集上限 200 项');

  const badBlock = await dispatch(service, 'collection.save', {
    title: '坏块 id',
    items: [{ lecture: 'l1', blockId: 'nope' }],
  });
  assert.equal(badBlock.ok, false);
  assert.equal(badBlock.error.reason, 'bad-request', 'blockId 模式不符即拒');

  /* 配额 64 条（N5 常量）：直接铺满 sidecar，再存一条必回 quota-exceeded。 */
  const full = {
    schemaVersion: '1.0.0',
    kind: 'collections',
    revision: 3,
    updatedAt: '2026-12-02T00:00:00.000Z',
    entries: Array.from({ length: 64 }, (unused, index) => ({
      id: `col-${String(1764590000000 + index).padStart(13, '0')}-001`,
      title: `集合${index}`,
      items: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
      createdAt: '2026-12-02T00:00:00.000Z',
    })),
  };
  fs.writeFileSync(path.join(root, 'data', 'sidecar', 'collections.json'), JSON.stringify(full, null, 2), 'utf8');
  const overQuota = await dispatch(service, 'collection.save', { title: '第65条', items: SELECTION });
  assert.equal(overQuota.ok, false);
  assert.equal(overQuota.error.reason, 'quota-exceeded', '上限 64 条，超限回 quota-exceeded');

  /* revision-conflict：读到的 revision 在写前置前被他人推进，写必须被拒（乐观并发口径）。 */
  const conflictRoot = seedProject(tmpRoot(t));
  const conflictService = makeService(conflictRoot);
  const first = await dispatch(conflictService, 'collection.save', { title: '基线', items: SELECTION });
  assert.equal(first.ok, true);
  const originalRead = conflictService.readSidecar;
  let raced = false;
  conflictService.readSidecar = async (kind) => {
    const snapshot = await originalRead(kind);
    if (!raced && kind === 'collections') {
      raced = true;
      /* 模拟并发写：handler 读完之后、写之前，另一路把 revision 推高一格。 */
      conflictService.store.writeSidecar('collections', (current) => ({ ...current }), snapshot.revision);
    }
    return snapshot;
  };
  const conflicted = await dispatch(conflictService, 'collection.save', { title: '并发', items: SELECTION });
  assert.equal(conflicted.ok, false, 'revision 已被推进时写入必须失败');
  assert.equal(conflicted.error.reason, 'revision-conflict');
  assert.equal(conflicted.error.code, 'math-lecture/revision-conflict', '§2.7：revision-conflict 出口码');
});

test('NX-02 collection.list：分页、总数与 revision；工具通道默认 50', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  for (let index = 0; index < 60; index += 1) {
    const saved = await dispatch(service, 'collection.save', {
      title: `集合${index}`,
      items: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.error));
  }

  const page = await dispatch(service, 'collection.list', { limit: 10, offset: 0 });
  assert.equal(page.ok, true, JSON.stringify(page.error));
  assert.equal(page.data.items.length, 10);
  assert.equal(page.data.total, 60);
  assert.equal(page.data.revision, 60, 'revision 随每次保存递增');
  assert.equal(page.data.truncated, true);
  assert.equal(page.data.nextOffset, 10);

  const tail = await dispatch(service, 'collection.list', { limit: 64, offset: 55 });
  assert.equal(tail.data.items.length, 5, '越界 offset 只回剩余条目');
  assert.equal(tail.data.truncated, false);
  assert.equal(tail.data.nextOffset, null);

  const toolDefault = await dispatch(service, 'collection.list', {}, 'tool');
  assert.equal(toolDefault.data.limit, 50, '工具通道默认 50（§2.2 channelDefaults）');
  assert.equal(toolDefault.data.items.length, 50);
  const serviceDefault = await dispatch(service, 'collection.list', {}, 'service');
  assert.equal(serviceDefault.data.limit, 64, '服务通道用 schema 默认 64');

  const tooBig = await dispatch(service, 'collection.list', { limit: 65 });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.error.reason, 'bad-request', '下限 1、上限 64 由 schema 守');
});

test('NX-02 collection.remove：按 id 删单条、已删幂等、时间线 remove 事件、撤销可回写', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  const saved = await dispatch(service, 'collection.save', { title: '待删', items: SELECTION });
  const id = saved.data.entry.id;
  const keep = await dispatch(service, 'collection.save', { title: '保留', items: SELECTION.slice(0, 2) });
  assert.equal(keep.data.revision, 2);

  const removed = await dispatch(service, 'collection.remove', { id });
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.equal(removed.data.removed, true);
  assert.equal(removed.data.entry.id, id, '回被删条目本体，供撤销与审计');
  assert.equal(removed.data.revision, 3);

  const afterRemove = await dispatch(service, 'collection.list', {});
  assert.equal(afterRemove.data.total, 1, '删一条只剩一条');
  assert.equal(afterRemove.data.items[0].title, '保留');

  const removeEvent = timelineEvents(service).find(
    (event) => event.kind === 'collections' && event.op === 'remove' && event.entryId === id,
  );
  assert.ok(removeEvent, '删除必须落一条 collections/remove 时间线事件');
  assert.deepEqual(removeEvent.snapshot, saved.data.entry, 'remove 事件带被删条目快照');

  /* 幂等（natural）：已删 id 再删回 removed:false，不报错、不写盘、不增 revision。 */
  const again = await dispatch(service, 'collection.remove', { id });
  assert.equal(again.ok, true, '重复删除不炸链路');
  assert.equal(again.data.removed, false);
  assert.equal(again.data.entry, null);
  assert.equal(again.data.revision, 3, '未写盘则 revision 不动');

  /* 撤销动作进同一张栈：save×2 压 remove ids，remove 压 restore entries；
   * 按 store 校验器回写 restore 条目合法（条目形态与 collections kind 校验一致）。 */
  const stack = service.phase2UndoStacks.get('collections');
  assert.deepEqual(
    stack.map((action) => action.type),
    ['remove', 'remove', 'restore'],
    'save×2 的逆动作是 remove，remove 的逆动作是 restore',
  );
  assert.deepEqual(stack[0].ids, [saved.data.entry.id]);
  assert.deepEqual(stack[1].ids, [keep.data.entry.id]);
  assert.deepEqual(
    stack[2].entries.map((entry) => entry.id),
    [id],
    'remove 压入被删条目的 restore',
  );
  const restored = service.store.writeSidecar(
    'collections',
    (current) => ({ ...current, entries: [...current.entries, stack[2].entries[0]] }),
    3,
  );
  assert.equal(restored.revision, 4);
  assert.deepEqual(
    restored.entries.map((entry) => entry.id).sort(),
    [id, keep.data.entry.id].sort(),
    '撤销回写的条目通过 kind 校验器，闭环成立',
  );

  const badId = await dispatch(service, 'collection.remove', { id: 'col-123' });
  assert.equal(badId.ok, false);
  assert.equal(badId.error.reason, 'bad-request', 'id 模式不符即拒（§2.2 input.pattern）');
});

test('NX-R1 collection.open：host 经意图队列代理落到面板 bus（无消费者回 client-unavailable，有消费者回 ack 结果）', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  const bus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  const params = { title: '待开集合', items: SELECTION };

  /* 无消费者：代理已接管（不再 op-unknown），队列回 client-unavailable。 */
  const noConsumer = await bus.dispatch({ v: 1, op: 'collection.open', params, ctx: { caller: 'tool' } });
  assert.equal(noConsumer.ok, false);
  assert.equal(noConsumer.error.reason, 'client-unavailable', '面板无消费者时由意图队列回 client-unavailable');

  /* 模拟面板消费者：先 poll 续租，请求入队后取走意图、回 ack，结果沿代理原路返回。 */
  await service.intentQueue.pollIntents({ waitMs: 0 });
  const pending = bus.dispatch({ v: 1, op: 'collection.open', params, ctx: { caller: 'tool' } });
  const page = await service.intentQueue.pollIntents({ sinceSeq: 0, waitMs: 200 });
  const intent = page.items.find((item) => item.op === 'collection.open');
  assert.ok(intent, 'collection.open 意图已入队到面板 bus');
  assert.deepEqual(intent.params, params, '代理透传原始参数');
  assert.equal(intent.source, 'tool', '意图来源取调用方通道');
  const ackData = { tabId: 'tab-col-1', title: '待开集合', count: 3, savedId: null, activated: true };
  service.intentQueue.ack(intent.seq, { ok: true, data: ackData });
  const opened = await pending;
  assert.equal(opened.ok, true, JSON.stringify(opened.error));
  assert.deepEqual(opened.data, ackData);
});
