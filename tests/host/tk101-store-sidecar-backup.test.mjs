/* TK-101 [D11-#4] sidecar 写前快照/备份。
 * 核验卡 REVIEW-VERIFY TK-101：写前快照/备份；核对备份路径。
 * 备份落点在夹具 sidecarDir/backup 下，严禁指向真实 data/。夹具落在 tests/.tmp/tk101/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk101');
const ISO = '2026-11-30T00:00:00.000Z';

test('TK-101: 覆盖写前把旧内容快照到 backup 目录，当前文件为新内容', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const sidecarFile = path.join(root, 'data', 'sidecar', 'wrongbook.json');
  writeJson(sidecarFile, {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 2,
    updatedAt: ISO,
    entries: [{ id: 'old' }],
    lectures: {},
    ops: [],
  });

  const next = store.writeSidecar(
    'wrongbook',
    (draft) => ({
      ...draft,
      entries: [
        {
          id: 'wb-l1-l1-e1',
          lecture: 'l1',
          blockId: 'l1-e1',
          label: '例1.1',
          addedAt: ISO,
          mastered: false,
          review: { stage: 0, dueAt: ISO },
        },
      ],
    }),
    2,
  );

  assert.equal(next.revision, 3);
  assert.deepEqual(next.entries, [
    {
      id: 'wb-l1-l1-e1',
      lecture: 'l1',
      blockId: 'l1-e1',
      label: '例1.1',
      addedAt: ISO,
      mastered: false,
      review: { stage: 0, dueAt: ISO },
    },
  ]);

  // 备份落点：sidecarDir/backup/wrongbook-rev-2.json，内容为写前旧版本。
  const backupDir = path.join(root, 'data', 'sidecar', 'backup');
  assert.ok(fs.existsSync(backupDir), '写前应创建 backup 目录');
  const snapshots = fs.readdirSync(backupDir).filter((f) => f.startsWith('wrongbook-'));
  assert.equal(snapshots.length, 1, '覆盖写应留一份写前快照');
  const snapshot = JSON.parse(fs.readFileSync(path.join(backupDir, snapshots[0]), 'utf8'));
  assert.equal(snapshot.revision, 2, '快照应保留写前 revision');
  assert.deepEqual(snapshot.entries, [{ id: 'old' }], '快照应保留写前条目');

  // 当前文件已是新内容。
  const current = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
  assert.equal(current.revision, 3);
  assert.deepEqual(current.entries, [
    {
      id: 'wb-l1-l1-e1',
      lecture: 'l1',
      blockId: 'l1-e1',
      label: '例1.1',
      addedAt: ISO,
      mastered: false,
      review: { stage: 0, dueAt: ISO },
    },
  ]);
});

test('TK-101: 首次写入（无既有文件）不留快照', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);

  store.writeSidecar(
    'bookmarks',
    (draft) => ({
      ...draft,
      entries: [{ id: 'b1', lecture: 'l1', blockId: 'l1-s0', anchor: 's0', createdAt: ISO }],
    }),
    0,
  );

  const backupDir = path.join(root, 'data', 'sidecar', 'backup');
  const hasSnapshot = fs.existsSync(backupDir) && fs.readdirSync(backupDir).length > 0;
  assert.equal(hasSnapshot, false, '首写无旧版本可备份，不应产生快照');
});
