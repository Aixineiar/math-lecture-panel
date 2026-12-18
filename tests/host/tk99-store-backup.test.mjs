/* TK-99（D11-#4，be-perf-10）：sidecar 备份时间戳命名 + 保留 N 份滚动清理 + 恢复路径。
 * 核验卡 REVIEW-VERIFY TK-99：rev 不碰撞 / 滚动清理 / 损坏给最新备份路径。
 * 夹具落在 tests/.tmp/g11-tk99/，不碰真实 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, writeRaw, uniqueFixtureName } from './store-fixture.mjs';
import { SIDECAR_BACKUP_KEEP } from '../../src/plugin/math-lecture/lib/store.mjs';

const TK = uniqueFixtureName('tk99');
const ISO = '2026-12-01T00:00:00.000Z';
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function markEntry(id) {
  return { id, lecture: 'l1', blockId: 'l1-e1', quote: '句', createdAt: ISO };
}

function seedMarks(root, revision, entries) {
  writeJson(path.join(root, 'data', 'sidecar', 'marks.json'), {
    schemaVersion: '1.0.0',
    kind: 'marks',
    revision,
    updatedAt: ISO,
    entries,
    lectures: {},
    ops: [],
  });
}

function backupNames(root, kind) {
  const dir = path.join(root, 'data', 'sidecar', 'backup');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => n.startsWith(`${kind}-rev-`))
    .sort();
}

test('TK-99: 快照名带时间戳（rev 之外另有代际标识）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 2, [markEntry('old')]);
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('new')] }), 2);
  const names = backupNames(root, 'marks');
  assert.equal(names.length, 1);
  assert.match(names[0], /^marks-rev-2-\d{8}T\d{9}Z\.json$/, '快照名须为 kind-rev-<rev>-<时间戳>.json');
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'backup', names[0]), 'utf8'));
  assert.equal(snapshot.revision, 2);
  assert.deepEqual(snapshot.entries, [markEntry('old')]);
});

test('TK-99: rev 复用不覆盖旧快照（恢复回退后再写，两份同 rev 快照并存）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 2, [markEntry('gen-A')]);
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('next-A')] }), 2);
  nap(3);
  /* 模拟手工从备份恢复：主文件回到 rev 2 但内容不同，再写一次。 */
  seedMarks(root, 2, [markEntry('gen-B')]);
  store._readCache.delete('sidecar:marks');
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('next-B')] }), 2);
  const names = backupNames(root, 'marks');
  assert.equal(names.length, 2, '同 rev 两次快照须并存（时间戳命名不碰撞）');
  assert.notEqual(names[0], names[1]);
  const contents = names.map((n) =>
    JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'backup', n), 'utf8')),
  );
  const gens = contents.map((c) => c.entries[0].id).sort();
  assert.deepEqual(gens, ['gen-A', 'gen-B'], '两代内容都须保留');
});

test('TK-99: 每 kind 保留最近 N 份滚动清理，跨 kind 不误删', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 1, [markEntry('m0')]);
  /* 旁 kind 快照两份，清理不得波及。 */
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 1,
    updatedAt: ISO,
    entries: [],
    lectures: {},
    ops: [],
  });
  store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [] }), 1);
  nap(3);
  store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [] }), 2);
  const wbBefore = backupNames(root, 'wrongbook');

  const total = SIDECAR_BACKUP_KEEP + 5;
  for (let i = 1; i <= total; i += 1) {
    nap(2); /* 保证 mtime 代际可排序 */
    store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry(`m${i}`)] }), i);
  }
  const names = backupNames(root, 'marks');
  assert.equal(names.length, SIDECAR_BACKUP_KEEP, `marks 快照应滚动保留 ${SIDECAR_BACKUP_KEEP} 份`);
  assert.ok(
    names.some((n) => n.startsWith(`marks-rev-${total}-`)),
    '最新一代快照须保留',
  );
  const latest = store.latestSidecarBackup('marks');
  assert.ok(latest && path.basename(latest).startsWith(`marks-rev-${total}-`), 'latestSidecarBackup 应指向最新一代');
  assert.ok(!names.some((n) => n.startsWith('marks-rev-1-')), '最旧一代快照应被清理');
  assert.deepEqual(backupNames(root, 'wrongbook'), wbBefore, '跨 kind 快照不误删');
});

test('TK-99: 损坏时错误消息给出最新可用备份完整路径', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 2, [markEntry('old')]);
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('new')] }), 2);
  const latest = store.latestSidecarBackup('marks');
  assert.ok(latest, '应有备份');
  writeRaw(path.join(root, 'data', 'sidecar', 'marks.json'), '{broken json,');
  assert.throws(
    () => store.readSidecar('marks'),
    (err) => {
      assert.equal(err.code, 'store/config-corrupt');
      assert.ok(err.message.includes(latest), `消息须含最新备份完整路径：${err.message}`);
      assert.match(err.message, /restoreSidecar/, '消息须给出恢复入口');
      return true;
    },
  );
});

test('TK-99: 容器损坏同样附最新备份路径（shape 校验与备份治理联动）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 2, [markEntry('old')]);
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('new')] }), 2);
  const latest = store.latestSidecarBackup('marks');
  writeJson(path.join(root, 'data', 'sidecar', 'marks.json'), {
    schemaVersion: '1.0.0',
    kind: 'marks',
    revision: 3,
    updatedAt: ISO,
    entries: 'broken',
    lectures: {},
    ops: [],
  });
  store._readCache.delete('sidecar:marks');
  assert.throws(
    () => store.readSidecar('marks'),
    (err) => err.code === 'sidecar/invalid-entry' && err.message.includes(latest),
  );
});

test('TK-99: restoreSidecar 从最新备份恢复主文件并失效读缓存', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  seedMarks(root, 2, [markEntry('old')]);
  store.writeSidecar('marks', (draft) => ({ ...draft, entries: [markEntry('new')] }), 2);
  const latest = store.latestSidecarBackup('marks');
  writeRaw(path.join(root, 'data', 'sidecar', 'marks.json'), '{broken json,');
  store._readCache.delete('sidecar:marks');

  const restored = store.restoreSidecar('marks', latest);
  assert.equal(restored.revision, 2);
  assert.deepEqual(restored.entries, [markEntry('old')]);
  const main = JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'marks.json'), 'utf8'));
  assert.deepEqual(main, restored, '主文件应恢复为备份内容');
  const reread = store.readSidecar('marks');
  assert.equal(reread.revision, 2, '恢复后读缓存失效应看到备份 revision');
});

test('TK-99: restoreSidecar 守卫（越界/kind 不符/缺失/损坏备份分类拒绝）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const backupDir = path.join(root, 'data', 'sidecar', 'backup');
  fs.mkdirSync(backupDir, { recursive: true });

  assert.throws(
    () => store.restoreSidecar('marks', path.join(root, 'data', 'sidecar', '..', '..', 'outside.json')),
    (err) => err.code === 'store/invalid-path',
  );
  assert.throws(
    () => store.restoreSidecar('not-a-kind', path.join(backupDir, 'x.json')),
    (err) => err.code === 'sidecar/invalid-entry',
  );
  assert.throws(
    () => store.restoreSidecar('marks', path.join(backupDir, 'missing.json')),
    (err) => err.code === 'store/unreadable',
  );

  writeRaw(path.join(backupDir, 'marks-rev-1-broken.json'), '{bad,');
  assert.throws(
    () => store.restoreSidecar('marks', path.join(backupDir, 'marks-rev-1-broken.json')),
    (err) => err.code === 'store/config-corrupt',
  );

  writeJson(path.join(backupDir, 'marks-rev-1-other.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 1,
    updatedAt: ISO,
    entries: [],
    lectures: {},
    ops: [],
  });
  assert.throws(
    () => store.restoreSidecar('marks', path.join(backupDir, 'marks-rev-1-other.json')),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-99: 无备份时 latestSidecarBackup 返回 null，损坏消息不附路径', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  assert.equal(store.latestSidecarBackup('marks'), null);
  writeRaw(path.join(root, 'data', 'sidecar', 'marks.json'), '{bad,');
  assert.throws(
    () => store.readSidecar('marks'),
    (err) => err.code === 'store/config-corrupt' && !/restoreSidecar/.test(err.message),
  );
});
