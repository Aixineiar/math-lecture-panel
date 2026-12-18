/* TK-149（D3-#16 / D7-#26，be-func-10/11）：校验器 schema 对齐 + 空信封合法占位。
 * 核验卡 REVIEW-VERIFY TK-149：review.junk/非法日期拒；空信封过 schema；prefix/suffix maxLength 同步。
 * 夹具落在 tests/.tmp/g11-tk149/，不碰真实 data/。TK-181 前置之一（计划 G11 组内序）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFixtureDir, makeStore, uniqueFixtureName } from './store-fixture.mjs';
import { SIDECAR_KINDS } from '../../src/plugin/math-lecture/lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const TK = uniqueFixtureName('tk149');
const ISO = '2026-12-01T00:00:00.000Z';
const sidecarSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'sidecar.schema.json'), 'utf8'));

function wbEntry(over = {}) {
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

function markEntry(over = {}) {
  return { id: 'mk-1', lecture: 'l1', blockId: 'l1-e1', quote: '原句', createdAt: ISO, ...over };
}

function writeEntries(store, kind, entries) {
  return store.writeSidecar(kind, (draft) => ({ ...draft, entries }), 0);
}

function assertRejected(store, kind, entries, msgRe) {
  assert.throws(
    () => writeEntries(store, kind, entries),
    (err) => {
      assert.equal(err.code, 'sidecar/invalid-entry');
      if (msgRe) assert.match(err.message, msgRe);
      return true;
    },
  );
}

test('TK-149: review 额外键（review.junk）被拒，白名单与 schema 对齐', () => {
  const store = makeStore(makeFixtureDir(TK));
  assert.equal(sidecarSchema.definitions.wrongbookEntry.properties.review.additionalProperties, false);
  assertRejected(store, 'wrongbook', [wbEntry({ review: { stage: 0, dueAt: ISO, junk: true } })], /junk/);
});

test('TK-149: review.lastReviewedAt 日期校验（非法串/非串拒，null 与合法 ISO 过）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(
    store,
    'wrongbook',
    [wbEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: '昨天' } })],
    /lastReviewedAt/,
  );
  assertRejected(
    store,
    'wrongbook',
    [wbEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: 7 } })],
    /lastReviewedAt/,
  );
  const okNull = writeEntries(store, 'wrongbook', [
    wbEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: null } }),
  ]);
  assert.equal(okNull.entries[0].review.lastReviewedAt, null);
  const store2 = makeStore(makeFixtureDir(TK));
  const okIso = writeEntries(store2, 'wrongbook', [
    wbEntry({ review: { stage: 0, dueAt: ISO, lastReviewedAt: ISO, lapses: 2 } }),
  ]);
  assert.equal(okIso.entries[0].review.lapses, 2);
});

test('TK-149: review 缺 stage/dueAt 仍拒（既有约束不回归）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, 'wrongbook', [wbEntry({ review: { dueAt: ISO } })], /stage/);
  assertRejected(store, 'wrongbook', [wbEntry({ review: { stage: 0 } })], /dueAt/);
});

test('TK-149: marks prefix/suffix 超 32 字拒、32 字过（schema maxLength 同步）', () => {
  const store = makeStore(makeFixtureDir(TK));
  const def = sidecarSchema.definitions.markEntry.properties;
  assert.equal(def.prefix.maxLength, 32, 'schema prefix 须落 maxLength:32');
  assert.equal(def.suffix.maxLength, 32, 'schema suffix 须落 maxLength:32');
  assertRejected(store, 'marks', [markEntry({ prefix: 'x'.repeat(33) })], /prefix/);
  assertRejected(store, 'marks', [markEntry({ suffix: 'y'.repeat(33) })], /suffix/);
  const ok = writeEntries(store, 'marks', [markEntry({ prefix: 'x'.repeat(32), suffix: 'y'.repeat(32) })]);
  assert.equal(ok.entries[0].prefix.length, 32);
});

test('TK-149: 缺文件空信封 updatedAt 为合法 date-time 占位（D7-#26）', () => {
  const store = makeStore(makeFixtureDir(TK));
  for (const kind of SIDECAR_KINDS) {
    const env = store.readSidecar(kind);
    assert.equal(env.schemaVersion, '1.0.0');
    assert.equal(env.kind, kind);
    assert.equal(env.revision, 0);
    assert.match(
      env.updatedAt,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/,
      `${kind} 空信封 updatedAt 须为合法 date-time 占位`,
    );
    /* 空信封过写路径信封校验（schema 合法占位）。 */
    assert.doesNotThrow(() => store._validateSidecarEnvelope(kind, env), `${kind} 空信封应过信封校验`);
  }
});

test('TK-149: 空信封原样写回可行（占位信封可落盘）', () => {
  const store = makeStore(makeFixtureDir(TK));
  const next = store.writeSidecar('marks', (draft) => draft, 0);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.entries, []);
  assert.match(next.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
});
