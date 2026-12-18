/* TK-150（D10-#8，be-func-13）：expectedRevision 必填（乐观锁 fail-closed，D36 裁决）。
 * 核验卡 REVIEW-VERIFY TK-150：缺失抛 bad-request。新断言落本文件（D36：不塞既有三文件）。
 * 夹具落在 tests/.tmp/g11-tk150/，不碰真实 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFixtureDir, makeStore, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk150');
const ISO = '2026-12-01T00:00:00.000Z';

function markEntry(id) {
  return { id, lecture: 'l1', blockId: 'l1-e1', quote: '句', createdAt: ISO };
}

test('TK-150: 省略 expectedRevision 抛 sidecar/bad-request（盲写拒绝）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assert.throws(
    () => store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('m1')] })),
    (err) => {
      assert.equal(err.code, 'sidecar/bad-request');
      assert.match(err.message, /expectedRevision/);
      assert.match(err.message, /首写传 0/, '消息应给出首写口径');
      return true;
    },
  );
});

test('TK-150: 显式 null 同样拒绝（不留盲写后门）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assert.throws(
    () => store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('m1')] }), null),
    (err) => err.code === 'sidecar/bad-request',
  );
});

test('TK-150: kind 检查先于必填检查（unknown-kind 仍抛 invalid-entry）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assert.throws(
    () => store.writeSidecar('not-a-kind', (draft) => draft),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-150: 首写传 0 可行，覆盖写传读值可行', () => {
  const store = makeStore(makeFixtureDir(TK));
  const first = store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('m1')] }), 0);
  assert.equal(first.revision, 1);
  const current = store.readSidecar('marks');
  const second = store.writeSidecar(
    'marks',
    (draft) => ({ ...draft, entries: [...draft.entries, markEntry('m2')] }),
    current.revision,
  );
  assert.equal(second.revision, 2);
  assert.equal(second.entries.length, 2);
});

test('TK-150: 过期 revision 抛 revision-conflict（乐观锁不回归）', () => {
  const store = makeStore(makeFixtureDir(TK));
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('m1')] }), 0);
  assert.throws(
    () => store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('m2')] }), 0),
    (err) => err.code === 'sidecar/revision-conflict',
  );
});

test('TK-150: 已消费的 revision 复用被拒（同一消费方，丢失更新通道关闭）', () => {
  const store = makeStore(makeFixtureDir(TK));
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('A')] }), 0);
  const stale = store.readSidecar('marks').revision;
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('B')] }), stale);
  /* 写后读缓存已失效，复用旧 revision 必撞冲突而非静默覆盖。
   * 跨进程/跨实例读缓存固化的竞态由 tk86-concurrency 覆盖（TK-87 修复域）。 */
  assert.throws(
    () => store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('C')] }), stale),
    (err) => err.code === 'sidecar/revision-conflict',
  );
});
