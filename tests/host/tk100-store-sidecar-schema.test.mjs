/* TK-100 [D11-#3] sidecar 条目级 schema 校验（对照 schema/sidecar.schema.json，只读参照）。
 * 核验卡 REVIEW-VERIFY TK-100：非法条目注入校验拒绝；信封按容器分（entries/lectures/ops）。
 * 夹具落在 tests/.tmp/tk100/，不碰真实 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk100');

const ISO = '2026-11-30T00:00:00.000Z';

function validWrongbookEntry(over = {}) {
  return {
    id: 'wb-l1-l1-e1',
    lecture: 'l1',
    blockId: 'l1-e1',
    label: '例1.1',
    addedAt: ISO,
    mastered: false,
    review: { stage: 0, dueAt: ISO },
    ...over,
  };
}

test('TK-100: 合法 wrongbook 条目通过条目级校验', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const next = store.writeSidecar(
    'wrongbook',
    (draft) => ({
      ...draft,
      entries: [validWrongbookEntry()],
    }),
    0,
  );
  assert.equal(next.revision, 1);
  assert.equal(next.entries.length, 1);
});

test('TK-100: 缺必需字段（blockId）的条目被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const bad = validWrongbookEntry();
  delete bad.blockId;
  assert.throws(
    () => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [bad] }), 0),
    (err) => {
      assert.equal(err.code, 'sidecar/invalid-entry');
      assert.match(err.message, /blockId/, '错误信息应指明违规字段');
      return true;
    },
  );
});

test('TK-100: 讲次键不符白名单模式被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const bad = validWrongbookEntry({ lecture: 'x1', blockId: 'x1-e1' });
  assert.throws(
    () => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [bad] }), 0),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-100: 条目夹带额外属性（additionalProperties）被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const bad = validWrongbookEntry({ hacked: true });
  assert.throws(
    () => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [bad] }), 0),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-100: 信封容器与 kind 不匹配（progress 误写 entries）被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  assert.throws(
    () => store.writeSidecar('progress', (draft) => ({ ...draft, entries: [validWrongbookEntry()] }), 0),
    (err) => {
      assert.equal(err.code, 'sidecar/invalid-entry');
      assert.match(err.message, /lectures/, '错误信息应指明 progress 容器为 lectures');
      return true;
    },
  );
});

test('TK-100: progress 合法 lectures 条目通过校验', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const next = store.writeSidecar(
    'progress',
    (draft) => ({
      ...draft,
      lectures: {
        l1: { blockId: 'l1-s0', anchor: 's0', scrollRatio: 0.5, updatedAt: ISO },
      },
    }),
    0,
  );
  assert.equal(next.revision, 1);
  assert.equal(next.lectures.l1.scrollRatio, 0.5);
});

test('TK-100: 未知 kind 被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  assert.throws(
    () => store.writeSidecar('not-a-kind', (draft) => draft),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-100: 既有空信封数据形态可被正常读回（契约回归）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 3,
    updatedAt: ISO,
    entries: [],
    lectures: {},
    ops: [],
  });
  const wb = store.readSidecar('wrongbook');
  assert.equal(wb.revision, 3);
  assert.deepEqual(wb.entries, []);
});

/* ---- TK-181 补段（D12-#12，前置 TK-69+TK-149，排 TK-150 后）：
 * edit-overlay 契约 op / review 额外键用例。核验卡 REVIEW-VERIFY TK-181：
 * 契约合法 op 通过；review.junk/非法日期被拒。本段只增不改（D36 口径）。 ---- */

test('TK-181: edit-overlay 契约合法 op 通过（最小 update + create 全载荷；D-39/D-40）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const shell = {
    opId: 'op-1',
    lecture: 'l1',
    op: 'update-block',
    at: ISO,
    blockId: 'l1-card-1',
    update: { title: '最小合法更新' },
  };
  const create = {
    opId: 'op-2',
    lecture: 'l1',
    op: 'create-block',
    at: ISO,
    blockId: 'l1-note-001',
    create: { type: 'note', parent: null, order: 0, content: '<p>新块</p>' },
    inverse: { opId: 'op-2i', lecture: 'l1', op: 'delete-block', at: ISO, blockId: 'l1-note-001' },
  };
  const next = store.writeSidecar('edit-overlay', (draft) => ({ ...draft, ops: [shell, create] }), 0);
  assert.equal(next.revision, 1);
  assert.equal(next.ops.length, 2);
  assert.equal(next.ops[1].create.type, 'note');
});

test('TK-181: edit-overlay 非法 op 被拒（额外键 / 枚举外取值 / 载荷缺必需）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const base = { opId: 'op-1', lecture: 'l1', op: 'update-block', at: ISO };
  for (const bad of [
    { ...base, junk: true },
    { ...base, op: 'drop-table' },
    { ...base, op: 'create-block', create: { type: 'note', parent: null, order: 0 } },
  ]) {
    assert.throws(
      () => store.writeSidecar('edit-overlay', (draft) => ({ ...draft, ops: [bad] }), 0),
      (err) => err.code === 'sidecar/invalid-entry',
    );
  }
});

test('TK-181: wrongbook review.junk 额外键被拒', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const bad = validWrongbookEntry({ review: { stage: 0, dueAt: ISO, junk: true } });
  assert.throws(
    () => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [bad] }), 0),
    (err) => {
      assert.equal(err.code, 'sidecar/invalid-entry');
      assert.match(err.message, /junk/);
      return true;
    },
  );
});

test('TK-181: review.lastReviewedAt 非法日期被拒（null 与合法 ISO 过）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const bad = validWrongbookEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: 'not-a-date' } });
  assert.throws(
    () => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [bad] }), 0),
    (err) => err.code === 'sidecar/invalid-entry' && /lastReviewedAt/.test(err.message),
  );
  const ok = store.writeSidecar(
    'wrongbook',
    (draft) => ({
      ...draft,
      entries: [validWrongbookEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: null } })],
    }),
    0,
  );
  assert.equal(ok.entries[0].review.lastReviewedAt, null);
});
