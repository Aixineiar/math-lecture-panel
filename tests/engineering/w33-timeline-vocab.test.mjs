/* W3（A-N14 / 原 #6）：时间线词表、动词映射、quiz 显式事件字段与旧事件兼容。
 * 只用 canonical src/engine/node/timeline.mjs + 系统临时目录夹具，不碰真实 data/out。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TimelineStore,
  TimelineWriteMiddleware,
  TIMELINE_KIND_OPS,
  quizEventSummary,
} from '../../src/engine/node/timeline.mjs';
import { validateOperationValue } from '../../src/engine/node/ai-bus.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const timelineSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/timeline.schema.json'), 'utf8'));
const T1 = '2026-12-17T00:00:00.000Z';
const T2 = '2026-12-17T00:00:01.000Z';

function fixture(t, prefix = 'mlp-w33-vocab-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'data', 'sidecar');
}

function make(t, prefix) {
  const store = new TimelineStore(fixture(t, prefix));
  const middleware = new TimelineWriteMiddleware(store);
  return { store, middleware };
}

function ctx(name, caller = 'tool') {
  return { operation: { name, kind: 'write' }, env: { ctx: { caller, traceId: 'w33-trace' } } };
}

function envelope(kind, revision, entries, updatedAt = T2) {
  return { schemaVersion: '1.0.0', kind, revision, updatedAt, entries };
}

function commit(store, middleware, kind, before, after, name) {
  middleware.commit(kind, before, () => after, ctx(name));
  return store.readEvents().events;
}

function opsOf(events) {
  return events.map((event) => event.op);
}

function assertSchema(event) {
  const checked = validateOperationValue(timelineSchema, event, '$.event', false);
  assert.equal(checked.ok, true, checked.errors.join('\n'));
}

test('W33 词表：九个 kind 全部非空，全局 union 含 draw/submit 且与 normalizeEvent 一致', async (t) => {
  const expected = {
    wrongbook: ['add', 'remove', 'update', 'grade', 'restore'],
    bookmarks: ['add', 'remove', 'update', 'restore'],
    marks: ['add', 'remove', 'update', 'restore'],
    progress: ['update'],
    collections: ['save', 'remove', 'restore'],
    tags: ['add', 'update', 'remove', 'restore'],
    quiz: ['draw', 'submit'],
    'edit-overlay': ['update', 'restore'],
    'drag-overlay': ['update', 'restore'],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(TIMELINE_KIND_OPS)), expected);
  for (const [kind, ops] of Object.entries(TIMELINE_KIND_OPS)) {
    assert.ok(ops.length > 0, `${kind} 词表不得为空`);
  }
  const union = [...new Set(Object.values(TIMELINE_KIND_OPS).flat())].sort();
  assert.deepEqual(union, ['add', 'draw', 'grade', 'remove', 'restore', 'save', 'submit', 'update']);
  /* 四类原本空表的 kind 的每个 (kind, op) 都能真正 append + 过 schema；旧五类同样遍历一次。 */
  const store = new TimelineStore(fixture(t, 'mlp-w33-allops-'));
  let expectedCount = 0;
  for (const [kind, ops] of Object.entries(TIMELINE_KIND_OPS)) {
    for (const op of ops) {
      const event = {
        at: T2,
        kind,
        op,
        entryId: kind === 'progress' ? 'l1' : `${kind}-1`,
        summary: '词表遍历',
        source: 'service',
        revision: 0,
      };
      const written = store.append([event]);
      assert.equal(written.length, 1);
      assertSchema(written[0]);
      expectedCount += 1;
    }
  }
  assert.equal(store.readEvents().events.length, expectedCount, '每个 (kind, op) 都落盘');
  /* 未声明组合必须被拒：tags 不接受 grade；quiz 不接受 add；未知 op 不接受。 */
  for (const [kind, op] of [
    ['tags', 'grade'],
    ['quiz', 'add'],
    ['edit-overlay', 'remove'],
    ['drag-overlay', 'add'],
    ['wrongbook', 'draw'],
    ['tags', 'draw'],
    ['progress', 'restore'],
  ]) {
    assert.throws(
      () => store.append([{ at: T2, kind, op, entryId: 'x', summary: 'bad', source: 'service', revision: 0 }]),
      (error) => error.reason === 'invalid-entry' && error.code === 'gateway/bad-request',
      `${kind}:${op} 应被 normalizeEvent 拒绝`,
    );
  }
});

test('W33 映射：tags.upsert 新增→add/已有→update，detach/rename→update，delete→remove，undo→restore', (t) => {
  const tag = (name, extra = {}) => ({ id: 't1', name, note: '', targets: [], createdAt: T1, ...extra });
  const target = { lecture: 'l1', blockId: 'l1-ex-1', addedAt: T1 };
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-add-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 0, []),
      envelope('tags', 1, [tag('a')]),
      'tags.upsert',
    );
    assert.deepEqual(opsOf(events), ['add']);
    assert.equal(events[0].kind, 'tags');
    assert.equal(events[0].entryId, 't1');
    assert.equal(events[0].snapshot.name, 'a');
    assert.equal(events[0].source, 'tool');
    assert.equal(events[0].traceId, 'w33-trace');
    assert.equal(events[0].revision, 1);
    assertSchema(events[0]);
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-upd-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 1, [tag('a')]),
      envelope('tags', 2, [tag('a', { note: 'second' })]),
      'tags.upsert',
    );
    assert.deepEqual(opsOf(events), ['update']);
    assert.equal(events[0].snapshot, undefined, 'update 不带 snapshot');
    assert.deepEqual(events[0].changes, [{ field: 'note', before: '', after: 'second' }]);
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-detach-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 1, [tag('a', { targets: [target] })]),
      envelope('tags', 2, [tag('a', { note: 'x' })]),
      'tags.detach',
    );
    assert.deepEqual(opsOf(events), ['update']);
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-rename-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 1, [tag('a')]),
      envelope('tags', 2, [tag('b')]),
      'tags.rename',
    );
    assert.deepEqual(opsOf(events), ['update']);
    assert.ok(events[0].changes.some((item) => item.field === 'name' && item.before === 'a' && item.after === 'b'));
  }
  {
    /* merge：保留目标条目 update + 被并掉的旧条目 remove（均属 tags 词表）。 */
    const { store, middleware } = make(t, 'mlp-w33-tags-merge-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 1, [tag('a', { id: 't1' }), tag('b', { id: 't2' })]),
      envelope('tags', 2, [tag('b', { id: 't2', note: 'merged' })]),
      'tags.rename',
    );
    assert.deepEqual(opsOf(events).sort(), ['remove', 'update']);
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-del-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 1, [tag('a')]),
      envelope('tags', 2, []),
      'tags.delete',
    );
    assert.deepEqual(opsOf(events), ['remove']);
    assert.equal(events[0].snapshot.id, 't1');
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-tags-undo-');
    const events = commit(
      store,
      middleware,
      'tags',
      envelope('tags', 2, []),
      envelope('tags', 3, [tag('a')]),
      'data.undo',
    );
    assert.deepEqual(opsOf(events), ['restore']);
    assert.equal(events[0].snapshot.id, 't1');
    assertSchema(events[0]);
  }
});

test('W33 映射：edit.apply→update，edit.undo（undo 与 redo）→restore；drag.apply→update；data.undo→restore', (t) => {
  const opA = { opId: 'e1', lecture: 'l1', op: 'update-block', at: T1, blockId: 'l1-ex-1', update: { title: 'A' } };
  const opB = { opId: 'e2', lecture: 'l1', op: 'update-block', at: T2, blockId: 'l1-ex-2', update: { title: 'B' } };
  {
    const { store, middleware } = make(t, 'mlp-w33-edit-');
    let events = commit(
      store,
      middleware,
      'edit-overlay',
      { revision: 0, updatedAt: T1, ops: [] },
      { revision: 1, updatedAt: T2, ops: [opA] },
      'edit.apply',
    );
    assert.deepEqual(opsOf(events), ['update'], 'edit.apply 记 update，不是 add');
    assert.equal(events[0].entryId, 'e1');
    const afterApply = store.readEvents().events.length;
    events = commit(
      store,
      middleware,
      'edit-overlay',
      { revision: 1, updatedAt: T2, ops: [opA] },
      { revision: 2, updatedAt: T2, ops: [] },
      'edit.undo',
    );
    assert.deepEqual(opsOf(events.slice(afterApply)), ['restore'], 'undo 移除 op 也记 restore（带 snapshot）');
    assert.equal(events.at(-1).snapshot.opId, 'e1');
    events = commit(
      store,
      middleware,
      'edit-overlay',
      { revision: 2, updatedAt: T2, ops: [] },
      { revision: 3, updatedAt: T2, ops: [opA, opB] },
      'edit.undo',
    );
    assert.deepEqual(opsOf(events.slice(afterApply + 1)), ['restore', 'restore'], 'redo 加回 op 同样记 restore');
    assert.deepEqual(
      events.slice(-2).map((event) => event.snapshot.opId),
      ['e1', 'e2'],
    );
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-drag-');
    let events = commit(
      store,
      middleware,
      'drag-overlay',
      { revision: 0, updatedAt: T1, lectures: {} },
      {
        revision: 1,
        updatedAt: T2,
        lectures: { l1: { moves: [{ blockId: 'l1-ex-2', parent: null, order: 0 }], updatedAt: T2 } },
      },
      'drag.apply',
    );
    assert.deepEqual(opsOf(events), ['update'], 'drag 首次落讲次也是 update');
    const beforeChange = store.readEvents().events.length;
    events = commit(
      store,
      middleware,
      'drag-overlay',
      {
        revision: 1,
        updatedAt: T2,
        lectures: { l1: { moves: [{ blockId: 'l1-ex-2', parent: null, order: 0 }], updatedAt: T2 } },
      },
      { revision: 2, updatedAt: T2, lectures: { l1: { moves: [], updatedAt: T2 } } },
      'drag.apply',
    );
    assert.deepEqual(opsOf(events.slice(beforeChange)), ['update'], 'reset 为空 moves 仍是 update（不记 remove）');
    const beforeUndo = store.readEvents().events.length;
    events = commit(
      store,
      middleware,
      'drag-overlay',
      { revision: 2, updatedAt: T2, lectures: { l1: { moves: [], updatedAt: T2 } } },
      { revision: 3, updatedAt: T2, lectures: {} },
      'data.undo',
    );
    assert.deepEqual(opsOf(events.slice(beforeUndo)), ['restore'], '撤销 drag-snapshot 记 restore');
  }
});

test('W33 映射：wrongbook 单/批量新增与 quiz 自动收题→add；单/批量判分→grade；bookmarks upsert 已有→update', (t) => {
  const wb = (id, note = '') => ({ id, lecture: 'l1', blockId: 'l1-ex-1', note, createdAt: T1 });
  const wbChanged = (id) => ({ ...wb(id, 'graded'), review: { stage: 1 } });
  {
    const { store, middleware } = make(t, 'mlp-w33-wb-batchadd-');
    const events = commit(
      store,
      middleware,
      'wrongbook',
      envelope('wrongbook', 0, []),
      envelope('wrongbook', 1, [wb('w1')]),
      'wrongbook.batchAdd',
    );
    assert.deepEqual(opsOf(events), ['add']);
    assert.ok(events[0].snapshot, 'add 带 snapshot');
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-quizcollect-');
    const events = commit(
      store,
      middleware,
      'wrongbook',
      envelope('wrongbook', 0, []),
      envelope('wrongbook', 1, [wb('w1')]),
      'quiz.submit',
    );
    assert.deepEqual(opsOf(events), ['add'], 'quiz.submit 自动收错题新增记 add，不是 update');
    assert.equal(events[0].snapshot.id, 'w1');
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-wb-batchgrade-');
    const events = commit(
      store,
      middleware,
      'wrongbook',
      envelope('wrongbook', 1, [wb('w1'), wb('w2')]),
      envelope('wrongbook', 2, [wbChanged('w1'), wbChanged('w2')]),
      'wrongbook.batchGrade',
    );
    assert.deepEqual(opsOf(events), ['grade', 'grade']);
    assert.ok(events.every((event) => event.snapshot === undefined));
    assert.ok(
      events.every((event) => Array.isArray(event.changes) && event.changes.length > 0),
      'grade 带 changes',
    );
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-wb-grade-');
    const events = commit(
      store,
      middleware,
      'wrongbook',
      envelope('wrongbook', 1, [wb('w1')]),
      envelope('wrongbook', 2, [wbChanged('w1')]),
      'wrongbook.grade',
    );
    assert.deepEqual(opsOf(events), ['grade']);
  }
  {
    const { store, middleware } = make(t, 'mlp-w33-bookmarks-');
    const bm = (title) => ({
      schemaVersion: '1.0.0',
      kind: 'bookmarks',
      revision: 1,
      updatedAt: T2,
      entries: [{ id: 'b1', lecture: 'l1', blockId: 'l1-ex-1', title }],
    });
    let events = commit(store, middleware, 'bookmarks', { ...bm('old'), entries: [] }, bm('old'), 'bookmarks.upsert');
    assert.deepEqual(opsOf(events), ['add']);
    events = commit(store, middleware, 'bookmarks', bm('old'), bm('new'), 'bookmarks.upsert');
    assert.deepEqual(opsOf(events.slice(1)), ['update'], '已有书签 upsert 改标题记 update（原实现误记 add+snapshot）');
    assert.equal(events.at(-1).snapshot, undefined);
    assert.deepEqual(events.at(-1).changes, [{ field: 'title', before: 'old', after: 'new' }]);
  }
});

test('W33 data.batch 映射优先级：外层 name=data.batch 不再一律 remove；删除仍由移除行落 remove', (t) => {
  const wb = (id) => ({ id, lecture: 'l1', blockId: 'l1-ex-1', createdAt: T1 });
  const { store, middleware } = make(t, 'mlp-w33-batch-');
  /* 同 kind 删除批次仍走外层 name='data.batch'：被删行由 diff 移除分支得 remove。 */
  let events = commit(
    store,
    middleware,
    'wrongbook',
    envelope('wrongbook', 1, [wb('w1')]),
    envelope('wrongbook', 2, []),
    'data.batch',
  );
  assert.deepEqual(opsOf(events), ['remove']);
  assert.equal(events[0].snapshot.id, 'w1');
  /* 外层 name='data.batch' 撞上新增/变更行时，不再被强制记 remove。
   * 真实 handler 的跨 kind 批次由内层 handler 透传真实操作名（见 w33-timeline-handler-events）。 */
  const before = store.readEvents().events.length;
  events = commit(
    store,
    middleware,
    'wrongbook',
    envelope('wrongbook', 2, []),
    envelope('wrongbook', 3, [wb('w2')]),
    'data.batch',
  );
  assert.deepEqual(opsOf(events.slice(before)), ['update'], '外层 data.batch 的新增行不得被误记 remove');
});

test('W33 quiz 显式事件：字段/摘要/非空 lecture/schema 通过；旧事件原样保留不改写', (t) => {
  const sidecarDir = fixture(t, 'mlp-w33-quiz-');
  const store = new TimelineStore(sidecarDir);
  const legacy = store.append([
    {
      at: '2026-12-01T00:00:00.000Z',
      kind: 'wrongbook',
      op: 'add',
      entryId: 'wb-l1-l1-ex-1',
      lecture: 'l1',
      summary: '加入 wrongbook：例1.1',
      source: 'service',
      revision: 1,
      snapshot: { id: 'wb-l1-l1-ex-1', lecture: 'l1' },
    },
  ])[0];
  const file = path.join(sidecarDir, 'timeline', 'timeline-current.jsonl');
  const oldLine = fs.readFileSync(file, 'utf8').split('\n')[0];

  const sessionA = 'qz-1765900000001-001';
  const draw = store.append([
    {
      at: T2,
      kind: 'quiz',
      op: 'draw',
      entryId: sessionA,
      sessionId: sessionA,
      summary: quizEventSummary({ op: 'draw', sessionId: sessionA, total: 3, source: 'examples' }),
      source: 'tool',
      traceId: 'w33-quiz',
      revision: 0,
    },
  ])[0];
  const sessionB = 'qz-1765900000002-002';
  const submit = store.append([
    {
      at: T2,
      kind: 'quiz',
      op: 'submit',
      entryId: sessionB,
      sessionId: sessionB,
      lecture: 'l7',
      summary: quizEventSummary({ op: 'submit', sessionId: sessionB, total: 3, correct: 2, wrong: 1, collected: 1 }),
      source: 'rpc',
      revision: 0,
    },
  ])[0];
  assertSchema(draw);
  assertSchema(submit);

  assert.equal(draw.kind, 'quiz');
  assert.equal(draw.op, 'draw');
  assert.equal(draw.sessionId, sessionA);
  assert.equal(draw.entryId, sessionA);
  assert.equal(draw.lecture, undefined, '未限讲次时省略 lecture');
  assert.equal(draw.revision, 0);
  assert.equal(draw.source, 'tool');
  assert.equal(draw.traceId, 'w33-quiz');
  assert.equal(draw.summary, `抽题 quiz：${sessionA}（3 题，来源 examples）`);
  assert.ok(draw.summary.length <= 200);
  assert.equal(draw.snapshot, undefined);
  assert.equal(draw.changes, undefined);
  assert.match(draw.id, /^ev-000001-000002$/);

  assert.equal(submit.op, 'submit');
  assert.equal(submit.kind, 'quiz');
  assert.equal(submit.sessionId, sessionB);
  assert.equal(submit.entryId, sessionB);
  assert.equal(submit.lecture, 'l7');
  assert.equal(submit.revision, 0);
  assert.equal(submit.summary, `提交 quiz：${sessionB}（共 3 题，对 2，错 1，收错题 1）`);
  assert.match(submit.id, /^ev-000001-000003$/);

  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines[0], oldLine, '旧事件行逐字节不变（不改写历史）');
  const events = store.readEvents().events;
  assert.equal(events.length, 3);
  assert.deepEqual(events[0], legacy, '旧事件对象读回与写入前一致');
  assert.deepEqual(
    events.slice(1).map((event) => event.kind + ':' + event.op),
    ['quiz:draw', 'quiz:submit'],
  );

  /* 非法 quiz 事件被拒：未声明 op、缺 entryId、缺 sessionId（sessionId 不参与 normalize 但由 schema 约束）。 */
  assert.throws(
    () =>
      store.append([{ at: T2, kind: 'quiz', op: 'add', entryId: 'qz-x', summary: 'bad', source: 'tool', revision: 0 }]),
    (error) => error.reason === 'invalid-entry',
  );
  assert.throws(
    () => store.append([{ at: T2, kind: 'quiz', op: 'draw', summary: 'bad', source: 'tool', revision: 0 }]),
    (error) => error.reason === 'invalid-entry',
  );
  const noSession = store.append([
    { at: T2, kind: 'quiz', op: 'draw', entryId: 'qz-y', summary: '缺 sessionId', source: 'tool', revision: 0 },
  ])[0];
  const checked = validateOperationValue(timelineSchema, noSession, '$.event', false);
  assert.equal(checked.ok, true, 'schema 对 sessionId 是可选（仅 quiz 事件按约定携带），normalize 仍要求 entryId');
  assert.equal(quizEventSummary({ op: 'draw', sessionId: 'qz-z', total: 0 }), '抽题 quiz：qz-z（0 题）');
  assert.equal(
    quizEventSummary({ op: 'submit', sessionId: 'qz-z', total: 0, correct: 0, wrong: 0, collected: 0 }),
    '提交 quiz：qz-z（共 0 题，对 0，错 0，收错题 0）',
  );
});
