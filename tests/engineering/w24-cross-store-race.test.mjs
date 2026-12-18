/* W4（A-N12 / S-32）：两个 Store 共享同一 projectDir 的 TOCTOU 竞态。
 * 复现方式与 RECHECK-CORE T22 同构：B 的 handler 读完 before 之后、writeEnvelope 再读之前，
 * 用第二个 Store A 提交 rev1；修复后 B 必须以决策时读到的 rev0 为 CAS 基准得到 revision-conflict，
 * 不得把旧决定套在 rev1 上（无重复 id/name/opId、无 A 更新被静默覆盖）。
 * 只写系统临时目录；证据摘要留 tests/.tmp/w24-evidence/。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeW24Service, makeStore, dispatch } from './w24-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EVIDENCE_DIR = path.join(ROOT, 'tests/.tmp/w24-evidence');
const evidence = { suite: 'cross-store-race', startedAt: new Date().toISOString(), cases: [] };

after(() => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  evidence.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'cross-store-race.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
});

const ISO = '2026-12-17T00:00:00.000Z';
const review = () => ({ stage: 0, dueAt: ISO, lastReviewedAt: null, lapses: 0 });
const wbEntry = (id, label) => ({
  id,
  lecture: 'l1',
  blockId: id.replace(/^wb-l\d+-/, ''),
  label,
  addedAt: ISO,
  mastered: false,
  review: review(),
  note: '',
});
const markEntry = (id, quote) => ({
  id,
  lecture: 'l1',
  blockId: 'l1-ex-1',
  quote,
  prefix: '',
  suffix: '',
  color: 'green',
  note: '',
  createdAt: ISO,
});
const tagEntry = (id, name) => ({
  id,
  name,
  note: '',
  targets: [{ lecture: 'l1', blockId: 'l1-ex-1', addedAt: ISO }],
  createdAt: ISO,
});
const bookmarkEntry = (title) => ({
  id: 'bm-l1-l1-ex-1',
  lecture: 'l1',
  blockId: 'l1-ex-1',
  anchor: '',
  title,
  note: '',
  createdAt: ISO,
});
const editOp = (title) => ({
  opId: 'w24-edit-1',
  lecture: 'l1',
  op: 'update-block',
  at: ISO,
  blockId: 'l1-ex-1',
  update: { title },
});

/* 每个场景：B 的 handler 首次读 kind 后同步触发 A（第二个 Store）写 rev1；B 继续执行。 */
async function runRace(t, spec) {
  const { root, store: bStore, service } = makeW24Service(t, `mlp-w24-race-${spec.id}-`);
  const aStore = makeStore(root);
  let raced = false;
  const originalRead = bStore.readSidecar.bind(bStore);
  bStore.readSidecar = (kind) => {
    const snapshot = originalRead(kind);
    if (!raced && kind === spec.kind) {
      raced = true;
      aStore.writeSidecar(spec.kind, (current) => spec.aMutate(current), 0);
    }
    return snapshot;
  };
  let result;
  let thrown = null;
  try {
    result = await dispatch(service, spec.op, spec.params);
  } catch (error) {
    thrown = error;
  }
  bStore.readSidecar = originalRead;
  assert.equal(raced, true, `${spec.id}: 应触发 A 的竞态写`);
  const disk = bStore.readSidecar(spec.kind);
  assert.deepEqual(aStore.readSidecar(spec.kind), disk, 'A/B 两个 Store 读回一致');
  evidence.cases.push({
    id: spec.id,
    raced,
    ok: result ? result.ok : null,
    error: result ? result.error : thrown && { code: thrown.code, message: thrown.message },
    revision: disk.revision,
    counts: {
      entries: Array.isArray(disk.entries) ? disk.entries.length : undefined,
      ops: Array.isArray(disk.ops) ? disk.ops.length : undefined,
    },
  });
  return { result, thrown, disk, service, store: bStore, race: { originalRead } };
}

function assertConflict(result, thrown, label) {
  assert.equal(thrown, null, `${label}: 不应抛未包装异常 ${thrown && thrown.message}`);
  assert.equal(result.ok, false, `${label}: 竞态写者必须收到 revision-conflict，而不是成功`);
  assert.equal(result.error.reason, 'revision-conflict', `${label}: 实际错误 ${JSON.stringify(result.error)}`);
}

test('W24 A-N12①：wrongbook.add 竞态 → revision-conflict，A 条目保留且无重复；B 重试幂等 created:false', async (t) => {
  const spec = {
    id: 'wrongbook-add',
    kind: 'wrongbook',
    op: 'wrongbook.add',
    params: { lecture: 'l1', blockId: 'l1-ex-1', difficulty: 'easy' },
    aMutate: () => ({ entries: [wbEntry('wb-l1-l1-ex-1', '来自A')] }),
  };
  const { result, thrown, disk, service } = await runRace(t, spec);
  assertConflict(result, thrown, 'wrongbook.add');
  assert.equal(disk.revision, 1, 'A 的 rev1 不得被 B 的过期决定推进');
  assert.equal(disk.entries.length, 1, '不得出现两条同 id 错题');
  assert.equal(disk.entries[0].label, '来自A', 'A 的写入不得被 B 覆盖');
  assert.equal(disk.entries[0].id, 'wb-l1-l1-ex-1');
  /* 重试（不再触发 A 写）：看到既有条目，幂等 created:false，不再写盘。 */
  const retry = await dispatch(service, spec.op, spec.params);
  assert.equal(retry.ok, true, JSON.stringify(retry.error));
  assert.equal(retry.data.created, false, '重试应识别已有同 id 条目');
  assert.equal(retry.data.revision, 1);
  assert.equal(service.store.readSidecar('wrongbook').entries.length, 1);
});

test('W24 A-N12②：marks.add 竞态 → revision-conflict，无同 quote 重复标记', async (t) => {
  const spec = {
    id: 'marks-add',
    kind: 'marks',
    op: 'marks.add',
    params: { lecture: 'l1', blockId: 'l1-ex-1', quote: '求', color: 'green' },
    aMutate: () => ({ entries: [markEntry('mk-l1-a', '求')] }),
  };
  const { result, thrown, disk, service } = await runRace(t, spec);
  assertConflict(result, thrown, 'marks.add');
  assert.equal(disk.revision, 1);
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].id, 'mk-l1-a');
  const retry = await dispatch(service, spec.op, spec.params);
  assert.equal(retry.ok, true, JSON.stringify(retry.error));
  assert.equal(retry.data.created, false, '同 quote 重试应命中既有标记幂等分支');
  assert.equal(service.store.readSidecar('marks').entries.length, 1);
});

test('W24 A-N12③：tags.upsert 竞态 → revision-conflict，无同名两条 tags', async (t) => {
  const spec = {
    id: 'tags-upsert',
    kind: 'tags',
    op: 'tags.upsert',
    params: { name: 'tg-race', targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }] },
    aMutate: () => ({ entries: [tagEntry('tg-1765900000001-001', 'tg-race')] }),
  };
  const { result, thrown, disk } = await runRace(t, spec);
  assertConflict(result, thrown, 'tags.upsert');
  assert.equal(disk.revision, 1);
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].name, 'tg-race');
  assert.equal(disk.entries[0].id, 'tg-1765900000001-001');
});

test('W24 A-N12④：edit.apply 竞态 → revision-conflict，无同 opId 两条 op', async (t) => {
  const spec = {
    id: 'edit-apply',
    kind: 'edit-overlay',
    op: 'edit.apply',
    params: { lecture: 'l1', op: editOp('来自B') },
    aMutate: () => ({ ops: [editOp('来自A')] }),
  };
  const { result, thrown, disk } = await runRace(t, spec);
  assertConflict(result, thrown, 'edit.apply');
  assert.equal(disk.revision, 1);
  assert.equal(disk.ops.length, 1);
  assert.equal(disk.ops[0].opId, 'w24-edit-1');
  assert.equal(disk.ops[0].update.title, '来自A');
});

test('W24 A-N12⑤：bookmarks.upsert 竞态 → revision-conflict，不丢 A 的更新', async (t) => {
  const spec = {
    id: 'bookmarks-upsert',
    kind: 'bookmarks',
    op: 'bookmarks.upsert',
    params: { lecture: 'l1', blockId: 'l1-ex-1', title: '来自B' },
    aMutate: () => ({ entries: [bookmarkEntry('来自A')] }),
  };
  const { result, thrown, disk } = await runRace(t, spec);
  assertConflict(result, thrown, 'bookmarks.upsert');
  assert.equal(disk.revision, 1);
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].title, '来自A', 'A 的书签更新不得被 B 的旧决定覆盖');
});

test('W24 A-N12⑥：wrongbook.batchAdd 竞态 → revision-conflict，无重复 id 且 A 标签保留', async (t) => {
  const spec = {
    id: 'wrongbook-batch-add',
    kind: 'wrongbook',
    op: 'wrongbook.batchAdd',
    params: {
      items: [
        { lecture: 'l1', blockId: 'l1-ex-1', difficulty: 'easy' },
        { lecture: 'l1', blockId: 'l1-ex-2', difficulty: 'medium' },
      ],
    },
    aMutate: () => ({ entries: [wbEntry('wb-l1-l1-ex-1', '来自A')] }),
  };
  const { result, thrown, disk } = await runRace(t, spec);
  assertConflict(result, thrown, 'wrongbook.batchAdd');
  assert.equal(disk.revision, 1);
  assert.equal(disk.entries.length, 1, 'B 不得把两条旧决定追加到 rev1 之后');
  assert.equal(disk.entries[0].id, 'wb-l1-l1-ex-1');
  assert.equal(disk.entries[0].label, '来自A');
});

test('W24 唯一性兜底：_validateSidecarEnvelope 拒绝重复条目 id、重复 tags name、重复 edit opId，零写入', (t) => {
  const { store } = makeW24Service(t, 'mlp-w24-unique-');
  /* wrongbook 重复 id */
  store.writeSidecar('wrongbook', () => ({ entries: [wbEntry('wb-l1-l1-ex-1', 'first')] }), 0);
  assert.throws(
    () =>
      store.writeSidecar(
        'wrongbook',
        (current) => ({ ...current, entries: [...current.entries, wbEntry('wb-l1-l1-ex-1', 'dup')] }),
        1,
      ),
    (error) => error.code === 'sidecar/invalid-entry' && /重复|duplicate/.test(error.message),
    '重复 wrongbook id 应被校验器拒绝',
  );
  assert.equal(store.readSidecar('wrongbook').revision, 1, '拒绝后 revision 不变');
  assert.equal(store.readSidecar('wrongbook').entries.length, 1);
  assert.equal(store.readSidecar('wrongbook').entries[0].label, 'first');

  /* tags 重复 name（id 不同） */
  store.writeSidecar('tags', () => ({ entries: [tagEntry('tg-1765900000001-001', 'tg-race')] }), 0);
  assert.throws(
    () =>
      store.writeSidecar(
        'tags',
        (current) => ({
          ...current,
          entries: [...current.entries, tagEntry('tg-1765900000002-002', 'tg-race')],
        }),
        1,
      ),
    (error) => error.code === 'sidecar/invalid-entry' && /重复|duplicate/.test(error.message),
    '重复 tags name 应被校验器拒绝',
  );
  assert.equal(store.readSidecar('tags').revision, 1);
  assert.equal(store.readSidecar('tags').entries.length, 1);

  /* edit-overlay 重复 opId（内容不同） */
  store.writeSidecar('edit-overlay', () => ({ ops: [editOp('来自A')] }), 0);
  assert.throws(
    () =>
      store.writeSidecar(
        'edit-overlay',
        (current) => ({ ...current, ops: [...current.ops, { ...editOp('来自B'), update: { label: 'x' } }] }),
        1,
      ),
    (error) => error.code === 'sidecar/invalid-entry' && /重复|duplicate/.test(error.message),
    '重复 edit opId 应被校验器拒绝',
  );
  assert.equal(store.readSidecar('edit-overlay').revision, 1);
  assert.equal(store.readSidecar('edit-overlay').ops.length, 1);
  evidence.cases.push({ id: 'uniqueness-fallback', ok: true });
});
