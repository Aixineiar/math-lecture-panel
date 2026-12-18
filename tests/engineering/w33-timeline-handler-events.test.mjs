/* W3（原 #6 / A-N14 / D-38）：真实 phase2/phase3/NX handler 场景下的事件动词与 quiz 显式事件。
 * 夹具落系统临时目录；真实 Store + 真实 handler/bus，仅把 Store 的 timelineStore/timelineMiddleware
 * 注入 canonical src/engine/node/timeline.mjs（W6 统一 vendor:sync 之前，Store 默认 import 仍是旧镜像）。
 * 断言同时覆盖 data.batch 内新增/判分不得误记 remove、quiz.submit 自动收题 wrongbook→add，
 * 以及 timeline.query/stats、query.unified(include:timeline) 可见新事件。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpRoot, seedProject } from './nx02-fixture.mjs';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { TimelineStore, TimelineWriteMiddleware } from '../../src/engine/node/timeline.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { validateOperationValue } from '../../src/engine/node/ai-bus.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { DigestCache, createNxHandlers } from '../../src/plugin/math-lecture/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const timelineSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/timeline.schema.json'), 'utf8'));

function makeService(t) {
  const root = tmpRoot(t, 'mlp-w33-handler-');
  seedProject(root);
  const sidecarDir = path.join(root, 'data', 'sidecar');
  const timelineStore = new TimelineStore(sidecarDir);
  const timelineMiddleware = new TimelineWriteMiddleware(timelineStore);
  const store = new Store(
    { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' },
    { timelineStore, timelineMiddleware },
  );
  const service = {
    store,
    config: { projectDir: root, outDir: 'out' },
    digestCache: new DigestCache(),
    intentQueue: new IntentQueue(),
    editOpSchema: EDIT_OP_SCHEMA,
    phase2UndoStacks: new Map(),
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  service.bus = createMathLectureOperations(service, {
    ...createNxHandlers(service),
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
  });
  return { root, store, service };
}

function dispatch(service, op, params = {}) {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'w33-handler' } });
}

function events(store, kind) {
  const all = store.timelineStore.readEvents().events;
  return kind ? all.filter((event) => event.kind === kind) : all;
}

function ok(result, label) {
  assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.error)}`);
  return result.data;
}

function assertSchema(event) {
  const checked = validateOperationValue(timelineSchema, event, '$.event', false);
  assert.equal(checked.ok, true, checked.errors.join('\n'));
}

test('W33 真实 handler：tags upsert 新增/已有、detach、rename、delete、data.undo → 正确动词且 query/stats/unified 可见', async (t) => {
  const { store, service } = makeService(t);
  ok(
    await dispatch(service, 'tags.upsert', {
      name: 'tg-a',
      color: 'green',
      targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
    }),
    'tags.upsert new',
  );
  ok(
    await dispatch(service, 'tags.upsert', {
      name: 'tg-a',
      note: '第二版',
      targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
    }),
    'tags.upsert existing',
  );
  ok(
    await dispatch(service, 'tags.detach', { name: 'tg-a', targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }] }),
    'tags.detach',
  );
  ok(await dispatch(service, 'tags.rename', { name: 'tg-a', newName: 'tg-b' }), 'tags.rename');
  ok(await dispatch(service, 'tags.delete', { name: 'tg-b', acknowledge: true }), 'tags.delete');
  ok(await dispatch(service, 'data.undo', { kind: 'tags' }), 'data.undo tags');

  const tagEvents = events(store, 'tags');
  assert.deepEqual(
    tagEvents.map((event) => event.op),
    ['add', 'update', 'update', 'update', 'remove', 'restore'],
  );
  assert.equal(
    new Set(tagEvents.map((event) => event.entryId)).size,
    1,
    '同一 tag 的 entryId 在 add/update/remove/restore 间保持稳定',
  );
  assert.ok(tagEvents.every((event) => event.source === 'tool' && event.traceId === 'w33-handler'));
  assert.ok(tagEvents[0].snapshot && tagEvents[4].snapshot && tagEvents[5].snapshot);
  assert.ok(tagEvents[1].changes.length > 0 && tagEvents[2].changes.length > 0 && tagEvents[3].changes.length > 0);
  for (const event of tagEvents) assertSchema(event);

  const queryAll = ok(await dispatch(service, 'timeline.query', { kinds: ['tags'], limit: 50 }), 'timeline.query tags');
  assert.equal(queryAll.total, 6);
  assert.deepEqual(queryAll.items.map((event) => event.op).sort(), [
    'add',
    'remove',
    'restore',
    'update',
    'update',
    'update',
  ]);
  const queryUpdate = ok(
    await dispatch(service, 'timeline.query', { kinds: ['tags'], ops: ['update'], limit: 50 }),
    'timeline.query tags/update',
  );
  assert.equal(queryUpdate.total, 3);
  const queryRestore = ok(
    await dispatch(service, 'timeline.query', { kinds: ['tags'], ops: ['restore'], limit: 50 }),
    'timeline.query tags/restore',
  );
  assert.equal(queryRestore.total, 1);

  const stats = ok(
    await dispatch(service, 'timeline.stats', { kinds: ['tags'], groupBy: 'op' }),
    'timeline.stats tags',
  );
  assert.equal(stats.total, 6);
  assert.deepEqual(Object.fromEntries(stats.groups.map((group) => [group.key, group.count])), {
    add: 1,
    update: 3,
    remove: 1,
    restore: 1,
  });
  const unified = ok(
    await dispatch(service, 'query.unified', { text: 'tags', include: ['timeline'], limit: 50 }),
    'query.unified tags',
  );
  const timelineGroup = unified.groups.find((group) => group.type === 'timeline');
  assert.ok(timelineGroup, 'unified 应包含 timeline 分支');
  assert.equal(timelineGroup.items.length, 6, 'unified include:timeline 能看到 tags 新事件');
  assert.ok(unified.stats.branches.find((branch) => branch.type === 'timeline').count >= 6);
});

test('W33 真实 handler：edit.apply→update，edit.undo（undo/redo）→restore；drag.apply→update', async (t) => {
  {
    const { store, service } = makeService(t);
    const op = {
      opId: 'w33-edit-1',
      lecture: 'l1',
      op: 'update-block',
      at: new Date().toISOString(),
      blockId: 'l1-ex-1',
      update: { title: 'W33 标题' },
    };
    ok(await dispatch(service, 'edit.apply', { lecture: 'l1', op }), 'edit.apply');
    ok(await dispatch(service, 'edit.undo', { lecture: 'l1', direction: 'undo', steps: 1 }), 'edit.undo undo');
    ok(await dispatch(service, 'edit.undo', { lecture: 'l1', direction: 'redo', steps: 1 }), 'edit.undo redo');
    const editEvents = events(store, 'edit-overlay');
    assert.deepEqual(
      editEvents.map((event) => event.op),
      ['update', 'restore', 'restore'],
    );
    assert.equal(editEvents[0].snapshot, undefined, 'edit.apply 记 update 不带 snapshot');
    assert.ok(editEvents[1].snapshot && editEvents[2].snapshot, 'undo/redo 的 restore 带 op 快照');
    assert.deepEqual(
      editEvents.slice(1).map((event) => event.snapshot.opId),
      ['w33-edit-1', 'w33-edit-1'],
    );
    const query = ok(
      await dispatch(service, 'timeline.query', { kinds: ['edit-overlay'], limit: 20 }),
      'timeline.query edit',
    );
    assert.equal(query.total, 3);
    assert.equal(
      ok(
        await dispatch(service, 'timeline.query', { kinds: ['edit-overlay'], ops: ['restore'], limit: 20 }),
        'timeline.query restore',
      ).total,
      2,
    );
  }
  {
    const { store, service } = makeService(t);
    ok(
      await dispatch(service, 'drag.apply', { lecture: 'l1', moves: [{ blockId: 'l1-ex-1', parent: null, order: 1 }] }),
      'drag.apply first',
    );
    ok(
      await dispatch(service, 'drag.apply', { lecture: 'l1', moves: [{ blockId: 'l1-ex-1', parent: null, order: 0 }] }),
      'drag.apply second',
    );
    const dragEvents = events(store, 'drag-overlay');
    assert.deepEqual(
      dragEvents.map((event) => event.op),
      ['update', 'update'],
    );
    assert.ok(dragEvents.every((event) => event.entryId === 'l1' && event.lecture === 'l1'));
    assert.equal(
      ok(await dispatch(service, 'timeline.stats', { kinds: ['drag-overlay'], groupBy: 'kind' }), 'timeline.stats drag')
        .total,
      2,
    );
  }
});

test('W33 真实 handler：wrongbook 单/批量新增→add、单/批量判分→grade；quiz 自动收题→add 且随后显式 quiz submit', async (t) => {
  {
    const { store, service } = makeService(t);
    ok(
      await dispatch(service, 'wrongbook.add', { lecture: 'l1', blockId: 'l1-ex-1', difficulty: 'easy' }),
      'wrongbook.add',
    );
    ok(
      await dispatch(service, 'wrongbook.batchAdd', {
        items: [
          { lecture: 'l1', blockId: 'l1-ex-2', difficulty: 'medium' },
          { lecture: 'l1', blockId: 'l1-ex-3' },
        ],
      }),
      'wrongbook.batchAdd',
    );
    ok(
      await dispatch(service, 'wrongbook.batchGrade', {
        items: [
          { id: 'wb-l1-l1-ex-1', result: 'correct' },
          { id: 'wb-l1-l1-ex-2', result: 'correct' },
        ],
      }),
      'wrongbook.batchGrade',
    );
    ok(await dispatch(service, 'wrongbook.grade', { id: 'wb-l1-l1-ex-3', result: 'wrong' }), 'wrongbook.grade');
    const wbEvents = events(store, 'wrongbook');
    assert.deepEqual(
      wbEvents.map((event) => event.op),
      ['add', 'add', 'add', 'grade', 'grade', 'grade'],
    );
    assert.ok(wbEvents.slice(0, 3).every((event) => event.snapshot && event.snapshot.id.startsWith('wb-l1-')));
    assert.ok(wbEvents.slice(3).every((event) => event.snapshot === undefined && event.changes.length > 0));
  }
  {
    const { store, service } = makeService(t);
    const drawn = ok(
      await dispatch(service, 'quiz.draw', { source: 'examples', lecture: 'l1', count: 1, seed: 7 }),
      'quiz.draw',
    );
    assert.equal(drawn.items.length, 1);
    const item = drawn.items[0];
    const submitted = ok(
      await dispatch(service, 'quiz.submit', {
        sessionId: drawn.sessionId,
        answers: [{ blockId: item.blockId, result: 'wrong' }],
        autoCollect: true,
      }),
      'quiz.submit',
    );
    assert.equal(submitted.collected, 1);
    const all = events(store);
    assert.deepEqual(
      all.map((event) => event.kind + ':' + event.op),
      ['quiz:draw', 'wrongbook:add', 'quiz:submit'],
    );
    const [drawEvent, addEvent, submitEvent] = all;
    for (const event of all) assertSchema(event);

    assert.equal(drawEvent.sessionId, drawn.sessionId);
    assert.equal(drawEvent.entryId, drawn.sessionId);
    assert.equal(drawEvent.lecture, 'l1');
    assert.equal(drawEvent.source, 'tool');
    assert.equal(drawEvent.traceId, 'w33-handler');
    assert.equal(drawEvent.revision, 0);
    assert.equal(drawEvent.summary, `抽题 quiz：${drawn.sessionId}（1 题，来源 examples）`);
    assert.equal(drawEvent.snapshot, undefined);

    assert.equal(addEvent.kind, 'wrongbook');
    assert.equal(addEvent.op, 'add', 'quiz.submit 自动收错题新增记 add（原实现误记 update）');
    assert.equal(addEvent.entryId, `wb-l1-${item.blockId}`);
    assert.equal(addEvent.snapshot.id, `wb-l1-${item.blockId}`);
    assert.equal(addEvent.lecture, 'l1');
    assert.equal(addEvent.source, 'tool');

    assert.equal(submitEvent.sessionId, drawn.sessionId);
    assert.equal(submitEvent.entryId, drawn.sessionId);
    assert.equal(submitEvent.op, 'submit');
    assert.equal(submitEvent.lecture, 'l1');
    assert.equal(submitEvent.source, 'tool');
    assert.equal(submitEvent.revision, 0);
    assert.equal(submitEvent.summary, `提交 quiz：${drawn.sessionId}（共 1 题，对 0，错 1，收错题 1）`);

    const quizAll = ok(
      await dispatch(service, 'timeline.query', { kinds: ['quiz'], limit: 20 }),
      'timeline.query quiz',
    );
    assert.equal(quizAll.total, 2);
    assert.deepEqual(quizAll.items.map((event) => event.op).sort(), ['draw', 'submit']);
    const quizDraw = ok(
      await dispatch(service, 'timeline.query', { kinds: ['quiz'], ops: ['draw'], limit: 20 }),
      'timeline.query quiz/draw',
    );
    assert.equal(quizDraw.total, 1);
    assert.equal(quizDraw.items[0].sessionId, drawn.sessionId);
    const quizSubmit = ok(
      await dispatch(service, 'timeline.query', { kinds: ['quiz'], ops: ['submit'], limit: 20 }),
      'timeline.query quiz/submit',
    );
    assert.equal(quizSubmit.total, 1);
    assert.equal(quizSubmit.items[0].sessionId, drawn.sessionId);
    const stats = ok(
      await dispatch(service, 'timeline.stats', { kinds: ['quiz'], groupBy: 'op' }),
      'timeline.stats quiz',
    );
    assert.deepEqual(Object.fromEntries(stats.groups.map((group) => [group.key, group.count])), { draw: 1, submit: 1 });
    const unified = ok(
      await dispatch(service, 'query.unified', { text: 'quiz', include: ['timeline'], limit: 50 }),
      'query.unified quiz',
    );
    const timelineGroup = unified.groups.find((group) => group.type === 'timeline');
    assert.equal(timelineGroup.items.length, 2, 'unified include:timeline 可查到 quiz 事件');
  }
});

test('W33 真实 handler：quiz.draw 不限讲次时事件不带 lecture；每次成功 draw/submit 恰一条 quiz 事件', async (t) => {
  const { store, service } = makeService(t);
  const drawn = ok(await dispatch(service, 'quiz.draw', { source: 'examples', count: 2, seed: 1 }), 'quiz.draw mixed');
  const drawnEvents = events(store, 'quiz');
  assert.equal(drawnEvents.length, 1);
  assert.equal(drawnEvents[0].op, 'draw');
  assert.equal('lecture' in drawnEvents[0], false, 'session.lecture 为空时省略 lecture 键');
  assert.equal(drawnEvents[0].sessionId, drawn.sessionId);
  assert.equal(drawnEvents[0].summary, `抽题 quiz：${drawn.sessionId}（2 题，来源 examples）`);
  assertSchema(drawnEvents[0]);

  const answers = drawn.items.map((item, index) => ({
    blockId: item.blockId,
    result: index === 0 ? 'correct' : 'wrong',
  }));
  ok(
    await dispatch(service, 'quiz.submit', { sessionId: drawn.sessionId, answers, autoCollect: false }),
    'quiz.submit no collect',
  );
  const all = events(store, 'quiz');
  assert.equal(all.length, 2, 'autoCollect:false 不写 wrongbook，但 quiz submit 事件仍记');
  assert.deepEqual(
    all.map((event) => event.op),
    ['draw', 'submit'],
  );
  assert.equal(all[1].sessionId, drawn.sessionId);
  assert.equal('lecture' in all[1], false);
  assert.match(all[1].summary, /共 2 题，对 1，错 1，收错题 0/);
  assert.equal(events(store, 'wrongbook').length, 0);
  assert.deepEqual(
    (await dispatch(service, 'quiz.submit', { sessionId: 'qz-missing', answers: [] })).ok,
    false,
    '失败 submit 不应写事件',
  );
  assert.equal(events(store, 'quiz').length, 2, '失败的 quiz.submit 不追加事件');
});

test('W33 真实 handler：data.batch 内含新增/判分/收题时不得误记 remove；同 kind 删除批次仍记 remove', async (t) => {
  {
    const { store, service } = makeService(t);
    const result = ok(
      await dispatch(service, 'data.batch', {
        steps: [
          { op: 'wrongbook.batchAdd', params: { items: [{ lecture: 'l1', blockId: 'l1-ex-1', difficulty: 'easy' }] } },
          { op: 'wrongbook.batchGrade', params: { items: [{ id: 'wb-l1-l1-ex-1', result: 'correct' }] } },
          { op: 'wrongbook.add', params: { lecture: 'l1', blockId: 'l1-ex-2', difficulty: 'medium' } },
          { op: 'wrongbook.batchAdd', params: { items: [{ lecture: 'l1', blockId: 'l1-ex-3' }] } },
          { op: 'wrongbook.grade', params: { id: 'wb-l1-l1-ex-2', result: 'correct' } },
        ],
      }),
      'data.batch add/grade',
    );
    assert.equal(result.failed, 0);
    assert.ok(
      result.results.every((step) => step.ok),
      JSON.stringify(result.results),
    );
    const wbEvents = events(store, 'wrongbook');
    assert.deepEqual(
      wbEvents.map((event) => event.op),
      ['add', 'grade', 'add', 'add', 'grade'],
      'data.batch 内层真实操作名必须胜出：新增 add、判分 grade，绝不出现 remove',
    );
    assert.ok(wbEvents.every((event) => event.op !== 'remove'));
  }
  {
    const { store, service } = makeService(t);
    const drawn = ok(
      await dispatch(service, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 1, seed: 5 }),
      'quiz.draw batch',
    );
    const item = drawn.items[0];
    const result = ok(
      await dispatch(service, 'data.batch', {
        steps: [
          {
            op: 'quiz.submit',
            params: {
              sessionId: drawn.sessionId,
              answers: [{ blockId: item.blockId, result: 'wrong' }],
              autoCollect: true,
            },
          },
        ],
      }),
      'data.batch quiz.submit',
    );
    assert.equal(result.results[0].ok, true);
    const all = events(store);
    assert.deepEqual(
      all.map((event) => event.kind + ':' + event.op),
      ['quiz:draw', 'wrongbook:add', 'quiz:submit'],
    );
    assert.equal(all[1].entryId, `wb-l2-${item.blockId}`);
    assert.equal(all[1].lecture, 'l2');
    assert.equal(all[2].sessionId, drawn.sessionId);
    assert.equal(all[2].lecture, 'l2');
    assert.match(all[2].summary, /收错题 1/);
  }
  {
    const { store, service } = makeService(t);
    ok(
      await dispatch(service, 'wrongbook.add', { lecture: 'l1', blockId: 'l1-ex-1', difficulty: 'easy' }),
      'wrongbook.add seed',
    );
    ok(
      await dispatch(service, 'data.batch', {
        acknowledge: true,
        steps: [{ op: 'data.remove', params: { kind: 'wrongbook', ids: ['wb-l1-l1-ex-1'] } }],
      }),
      'data.batch same-kind delete',
    );
    const wbEvents = events(store, 'wrongbook');
    assert.deepEqual(
      wbEvents.map((event) => event.op),
      ['add', 'remove'],
      '同 kind 删除批次仍落 remove（外层 name=data.batch 不吞掉删除）',
    );
    assert.equal(wbEvents[1].snapshot.id, 'wb-l1-l1-ex-1');
  }
});
