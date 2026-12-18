/* NX-04 ⑥ 小修取证：错题「行内移出 → 撤销」在时间线上必须落 remove 与 restore 两个动词。
 *
 * 验收口径（§5.2 NX-04 第六条）：错题移出后 timeline 的 remove 事件可查、undo 后 restore 事件可查。
 * 面板侧移出走 data.remove（kind=wrongbook）、撤销走 data.undo（同一张撤销栈），两条都是既有操作，
 * 本卡不新增操作。踩到的是 host 侧接线缺口：phase2-handlers 的 writeEnvelope 早先不透传 operation 名，
 * timeline.mjs 的 eventOp/operationForKind 拿不到 `data.undo`，撤销重放回来的条目只能按 kind 猜成
 * update，restore 事件因此查不到。修法是 writeEnvelope 透传操作名。
 *
 * 手法：真 Store + 真时间线中间件 + 真注册表 bus + **生产用的 vendor 版 phase2 handler**
 * （面板/宿主运行时读的就是这份镜像），事件从 TimelineStore 读出来逐字段看动词。
 * 种子经 store.writeSidecar 写入（与生产同一条校验路径），读数断言种子真的落地。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { DigestCache, createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { createPhase2Handlers } from '../../src/plugin/math-lecture/vendor/math/phase2-handlers.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { seedProject, tmpRoot } from './nx02-fixture.mjs';

const timelineOf = (service) => service.store.timelineStore.readEvents().events;

/* 与面板/宿主相同的 handler 组成：NX 面 + phase2 面（data.remove / data.undo 在 phase2 面）。 */
function makeService(root, store) {
  const service = {
    store,
    digestCache: new DigestCache(),
    intentQueue: new IntentQueue(),
    phase2UndoStacks: new Map(),
    /* phase2 面按生产口径同步读（handler 里是 `const before = service.readSidecar(kind)` 直接取 .entries），
     * NX 面是 await 读，同步值也能被 await 接受 */
    readSidecar: (kind) => store.readSidecar(kind),
    writeSidecar: async (kind, data, expectedRevision, context) =>
      store.writeSidecar(kind, () => data, expectedRevision, context),
  };
  service.bus = createMathLectureOperations(service, {
    ...createNxHandlers(service),
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
  });
  return service;
}

function dispatch(service, op, params = {}) {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'rpc', traceId: 'nx04' } });
}

test('NX-04⑥：错题移出落 remove 事件、撤销落 restore 事件（动词由操作名决定）', async (t) => {
  const root = tmpRoot(t, 'mlp-nx04-verb-');
  seedProject(root);
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  /* 种子走生产写入路径：写完回读一次，确认它在盘上（种子静默失效会让后面的断言假绿） */
  const current = store.readSidecar('wrongbook');
  const seeded = store.writeSidecar(
    'wrongbook',
    (draft) => ({
      ...draft,
      entries: [
        {
          id: 'wb-l1-l1-ex-2',
          lecture: 'l1',
          blockId: 'l1-ex-2',
          label: '例1.2',
          difficulty: 'medium',
          mastered: false,
          addedAt: '2026-12-02T00:00:00.000Z',
          review: { stage: 0, dueAt: '2026-12-03T00:00:00.000Z', lapses: 0 },
        },
      ],
    }),
    current.revision,
  );
  assert.equal((seeded.entries || []).length, 1, '错题种子真的写进了 sidecar');
  const entryId = seeded.entries[0].id;
  const service = makeService(root, store);

  /* 行内移出：data.remove（W2/D-34 起危险删除须显式 acknowledge:true；无 ack 在存在性检查前拒） */
  const removed = await dispatch(service, 'data.remove', {
    kind: 'wrongbook',
    ids: [entryId],
    acknowledge: true,
  });
  assert.equal(removed.ok, true, 'data.remove 失败：' + JSON.stringify(removed.error));
  assert.equal(removed.data.removed, 1, '移出一条');
  const afterRemove = timelineOf(service).filter((event) => event.kind === 'wrongbook' && event.entryId === entryId);
  const removeEvents = afterRemove.filter((event) => event.op === 'remove');
  assert.equal(removeEvents.length, 1, '移出后恰好一条 remove 事件，实得 ' + afterRemove.map((e) => e.op).join(','));
  assert.equal(removeEvents[0].entryId, entryId, 'remove 事件挂在被移出的条目上');
  assert.ok(removeEvents[0].snapshot, '§3.1：remove 带 snapshot，事后能查原标题与位置');

  /* 撤销：data.undo（同一张栈）——必须落 restore，不是 update */
  const undone = await dispatch(service, 'data.undo', { kind: 'wrongbook', steps: 1 });
  assert.equal(undone.ok, true, 'data.undo 失败：' + JSON.stringify(undone.error));
  assert.equal(undone.data.undone, 1, '撤销一步');
  const afterUndo = timelineOf(service).filter((event) => event.kind === 'wrongbook' && event.entryId === entryId);
  /* 从「移出」那一条起算：种子写入本身会留一条 update（种子没有操作名），不算在闭环里 */
  const removeAt = afterUndo.findIndex((event) => event.op === 'remove');
  assert.ok(removeAt >= 0, '事件流里能找到 remove：' + afterUndo.map((e) => e.op).join(','));
  const closure = afterUndo.slice(removeAt);
  const verbs = closure.map((event) => event.op);
  const restoreEvents = closure.filter((event) => event.op === 'restore');
  assert.equal(restoreEvents.length, 1, '撤销后恰好一条 restore 事件，实得闭环动词序列 ' + verbs.join(','));
  assert.equal(restoreEvents[0].entryId, entryId, 'restore 事件挂在被还原的条目上');
  assert.ok(restoreEvents[0].snapshot, '§3.1：restore 带 snapshot');
  assert.equal(
    verbs.includes('update'),
    false,
    '撤销不得记成 update（透传操作名之前就是这个错相）：' + verbs.join(','),
  );

  /* 移出 → 撤销是一条闭环，不是只写事件 */
  const restoredEntries = store.readSidecar('wrongbook').entries || [];
  assert.equal(restoredEntries.length, 1, '撤销把条目写回错题本');
  assert.equal(restoredEntries[0].id, entryId, '写回的是同一条');
});
