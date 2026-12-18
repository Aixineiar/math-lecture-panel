/* W4（A-N07 / S-31）：writeSidecar 写盘成功后 timeline.append 失败不得“报错但已改”。
 * 约定（lead 批准复审推荐）：timeline 视为辅助日志——捕获、记日志/告警、返回已提交 next；
 * handler 继续 pushUndo/publish，工具结果为 ok:true 且与盘一致；告警可观察但不进 JSON 结果形状。
 * 只写系统临时目录；证据摘要留 tests/.tmp/w24-evidence/。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeW24Service, dispatch } from './w24-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EVIDENCE_DIR = path.join(ROOT, 'tests/.tmp/w24-evidence');
const evidence = { suite: 'write-order', startedAt: new Date().toISOString(), cases: [] };

after(() => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  evidence.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'write-order.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
});

test('W24 A-N07①：timeline append 抛错时 wrongbook.add 仍成功返回、盘一致、告警可观察、undo/事件不丢', async (t) => {
  const { store, service, logs } = makeW24Service(t, 'mlp-w24-order-');
  const originalAppend = store.timelineStore.append.bind(store.timelineStore);
  store.timelineStore.append = () => {
    throw new Error('injected timeline append failure');
  };

  const result = await dispatch(service, 'wrongbook.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    difficulty: 'easy',
  });
  assert.equal(result.ok, true, `写盘成功不得再报错：${JSON.stringify(result.error)}`);
  assert.equal(result.data.created, true);
  assert.equal(result.data.revision, 1);
  assert.equal(result.data.entry.id, 'wb-l1-l1-ex-1');

  /* 盘上状态与返回一致；timeline 无幻影事件。 */
  const disk = store.readSidecar('wrongbook');
  assert.equal(disk.revision, 1);
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].id, 'wb-l1-l1-ex-1');
  assert.equal(store.timelineStore.readEvents().events.length, 0, 'append 失败不应留下半个事件');

  /* 可观察告警：store 缓冲 + logger；不进入返回 JSON 形状。 */
  assert.ok(Array.isArray(store.timelineWarnings), '应提供 store.timelineWarnings 可观察告警');
  assert.equal(store.timelineWarnings.length, 1);
  const warning = store.timelineWarnings[0];
  assert.equal(warning.kind, 'wrongbook');
  assert.match(warning.message, /injected timeline append failure/);
  assert.ok(
    logs.some((entry) => /timeline|时间线/i.test(String(entry.msg))),
    'logger 应记录 timeline 追加失败',
  );
  assert.equal(JSON.stringify(result).includes('timelineWarning'), false, '告警不得以可枚举字段污染结果形状');
  assert.deepEqual(Object.keys(result.data).sort(), ['created', 'entry', 'revision']);

  /* handler 未被异常中断：pushUndo 已执行 → data.undo 能撤销刚才的新增。 */
  store.timelineStore.append = originalAppend;
  const undo = await dispatch(service, 'data.undo', { kind: 'wrongbook' });
  assert.equal(undo.ok, true, `undo 栈应可用：${JSON.stringify(undo.error)}`);
  const afterUndo = store.readSidecar('wrongbook');
  assert.equal(afterUndo.entries.length, 0, 'undo 恢复新增前状态');
  assert.equal(afterUndo.revision, 2);
  const undoEvents = store.timelineStore.readEvents().events;
  assert.deepEqual(
    undoEvents.map((event) => event.kind + ':' + event.op),
    ['wrongbook:restore'],
  );

  /* 告警保留；后续写入正常落事件。 */
  const next = await dispatch(service, 'wrongbook.add', {
    lecture: 'l1',
    blockId: 'l1-ex-2',
    difficulty: 'medium',
  });
  assert.equal(next.ok, true);
  assert.equal(store.timelineWarnings.length, 1, '后续成功写入不清空已有告警缓冲');
  const events = store.timelineStore.readEvents().events;
  assert.ok(
    events.some((event) => event.kind === 'wrongbook' && event.op === 'add' && event.entryId === 'wb-l1-l1-ex-2'),
  );
  evidence.cases.push({
    id: 'wrongbook-add-append-fail',
    ok: true,
    toolOk: result.ok,
    warningCode: warning.code,
    loggerEntries: logs.length,
    undoOk: undo.ok,
    eventsAfterRecovery: events.map((event) => event.kind + ':' + event.op),
  });
});

test('W24 A-N07②：marks.add / bookmarks.upsert 路径同样告警不报错；publish 事件已发出', async (t) => {
  const { store, service, logs } = makeW24Service(t, 'mlp-w24-order2-');
  const originalAppend = store.timelineStore.append.bind(store.timelineStore);
  store.timelineStore.append = () => {
    const error = new Error('injected timeline append failure (2)');
    error.code = 'store/lock-timeout';
    throw error;
  };
  const mark = await dispatch(service, 'marks.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    quote: '求',
    color: 'green',
  });
  assert.equal(mark.ok, true, `marks.add 仍应成功：${JSON.stringify(mark.error)}`);
  assert.equal(mark.data.created, true);
  assert.equal(store.readSidecar('marks').entries.length, 1);
  assert.equal(store.readSidecar('marks').revision, 1);
  assert.ok(
    store.timelineWarnings.some((warning) => warning.kind === 'marks' && warning.code === 'store/lock-timeout'),
  );

  const bookmark = await dispatch(service, 'bookmarks.upsert', {
    lecture: 'l1',
    blockId: 'l1-ex-2',
    title: 'W24 书签',
  });
  assert.equal(bookmark.ok, true, `bookmarks.upsert 仍应成功：${JSON.stringify(bookmark.error)}`);
  assert.equal(bookmark.data.created, true);
  assert.equal(store.readSidecar('bookmarks').entries.length, 1);
  assert.ok(store.timelineWarnings.some((warning) => warning.kind === 'bookmarks'));
  assert.equal(store.timelineWarnings.length, 2);
  assert.equal(store.timelineStore.readEvents().events.length, 0);
  assert.ok(logs.length >= 2, '每次失败都有日志告警');

  /* handler 继续 publish：意图队列 data.* 事件不应因 append 失败而丢。 */
  const events = await service.intentQueue.pollEvents({ sinceSeq: 0, topics: ['data.*'], waitMs: 0, limit: 50 });
  const topics = events.events.map((event) => event.topic + ':' + String(event.payload && event.payload.op));
  assert.ok(topics.includes('data.marks:add'), `data.marks 事件缺失：${topics.join(',')}`);
  assert.ok(
    topics.includes('data.bookmarks:upsert') || topics.includes('data.bookmarks:add'),
    `data.bookmarks 事件缺失：${topics.join(',')}`,
  );
  evidence.cases.push({ id: 'marks-bookmarks-append-fail', ok: true, warnings: store.timelineWarnings.length, topics });
});

test('W24 A-N07③：append 失败后 pushUndo 仍入栈——marks.add 可 data.undo 撤销', async (t) => {
  const { store, service } = makeW24Service(t, 'mlp-w24-order3-');
  const originalAppend = store.timelineStore.append.bind(store.timelineStore);
  store.timelineStore.append = () => {
    throw new Error('injected timeline append failure (3)');
  };
  const mark = await dispatch(service, 'marks.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    quote: '求',
    color: 'amber',
  });
  assert.equal(mark.ok, true, JSON.stringify(mark.error));
  const undo = await dispatch(service, 'data.undo', { kind: 'marks' });
  assert.equal(undo.ok, true, `append 失败后 undo 仍应可撤销新增：${JSON.stringify(undo.error)}`);
  const disk = store.readSidecar('marks');
  assert.equal(disk.entries.length, 0);
  assert.equal(disk.revision, 2);
  store.timelineStore.append = originalAppend;
  evidence.cases.push({ id: 'marks-undo-after-append-fail', ok: true });
});
