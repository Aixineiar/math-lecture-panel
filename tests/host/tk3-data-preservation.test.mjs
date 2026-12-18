/* TK-3（①数据保全测试）：带 expectedRevision 的写操作不得清空既有 sidecar 条目。
 *
 * 口径（REVIEW-TASKS TK-3 验收② 第三段 / REVIEW-VERIFY TK-3③）：
 *   预置 N 条 sidecar 条目后**分别**跑带 expectedRevision 的 data.batch 与
 *   marks.add / bookmarks.upsert / wrongbook.add / progress.set
 *   （单步写操作带顶层 expectedRevision 是真正可达的清空路径），断言原有条目数不变；
 *   另加一条：edit-overlay 预置一条 op，再带 expectedRevision 应用第二条，两条都在。
 *
 * **数据保全测试必须先于 TK-4 提交**——修完 TK-4 后不带 expectedRevision 的写操作也会落地。
 *
 * 数据安全：本文件所有落盘一律指向 `tests/.tmp/tk3-dataloss/`，**不读不写真实 data/sidecar**。
 * `expectedRevision` 一律传 `{kind, revision}`（裸数字被 store.mjs:867 拒写，修前就绿）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('tk3-dataloss');
const NOW = '2026-12-01T00:00:00.000Z';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    generatedAt: NOW,
    chapters: [],
    lectures: [],
  });
  /* D-39：edit.apply 现校验目标块存在；给 edit-overlay 数据保全用例的 l1 铺两个目标块，
   * 其余用例仍只看 sidecar 保全。 */
  writeJson(path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'), {
    key: 'l1',
    blocks: [
      {
        id: 'l1-ex1-1',
        type: 'example',
        parent: null,
        order: 0,
        label: '例1.1',
        title: '例1.1',
        bodyHtml: '<p>例1.1</p>',
      },
      {
        id: 'l1-ex1-2',
        type: 'example',
        parent: null,
        order: 1,
        label: '例1.2',
        title: '例1.2',
        bodyHtml: '<p>例1.2</p>',
      },
    ],
  });
  /* ST-53（D54）：marks.add 现在校验 quote 落在块文本里，给 marks 用例的 l9 铺两份真实块文本；
   * 其它用例只看 sidecar 保全，空内容不受影响。 */
  writeJson(path.join(FIXTURE_ROOT, 'src', 'content', 'l9', 'content.json'), {
    key: 'l9',
    blocks: [
      {
        id: 'l9-ex9-1',
        type: 'example',
        parent: null,
        order: 0,
        anchor: 'ex9-1',
        label: '例9.1',
        title: '例9.1',
        bodyHtml: '<p>新标记：第 9 讲例 9.1 的题干。</p>',
      },
      {
        id: 'l9-ex9-2',
        type: 'example',
        parent: null,
        order: 1,
        anchor: 'ex9-2',
        label: '例9.2',
        title: '例9.2',
        bodyHtml: '<p>批量新标记：第 9 讲例 9.2 的题干。</p>',
      },
    ],
  });
  return FIXTURE_ROOT;
}

/* 与生产同形的 service：真实 Store + async readSidecar/writeSidecar，无 readIndex/readContent。
 * 刻意保持生产形态——handler 的同步读法与它错配时，清空路径才可达。 */
function makeService() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    config: { projectDir: FIXTURE_ROOT },
    editOpSchema: EDIT_OP_SCHEMA,
    digestCache: { budgetBytes: 1, residentBytes: 0, size: 0 },
    bus: null,
    store,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
    async wrongbookSummary() {
      return { total: 0, mastered: 0, pending: 0, byLecture: {}, byDifficulty: {}, dueQueue: [], revision: 0 };
    },
    async listExamples() {
      return { items: [], examples: [], count: 0, total: 0 };
    },
    async reindexIndexes() {
      return {};
    },
  };
  const intentQueue = new IntentQueue();
  service.bus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue }),
    ...createPhase3Handlers(service, { intentQueue }),
  });
  return { service, store, intentQueue };
}

/* 播种走生产写入路径（store.writeSidecar，expectedRevision=0 首写），回读确认落盘。 */
function seedSidecars(store) {
  store.writeSidecar(
    'bookmarks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'bookmarks',
      entries: [
        {
          id: 'bm-l1-l1-ex1-1',
          lecture: 'l1',
          blockId: 'l1-ex1-1',
          anchor: 'ex1-1',
          title: '例1.1',
          note: '旧1',
          createdAt: NOW,
        },
        {
          id: 'bm-l2-l2-ex2-1',
          lecture: 'l2',
          blockId: 'l2-ex2-1',
          anchor: 'ex2-1',
          title: '例2.1',
          note: '旧2',
          createdAt: NOW,
        },
        {
          id: 'bm-l3-l3-ex3-1',
          lecture: 'l3',
          blockId: 'l3-ex3-1',
          anchor: 'ex3-1',
          title: '例3.1',
          note: '旧3',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-1',
          lecture: 'l1',
          blockId: 'l1-ex1-1',
          quote: '旧标记A',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
        {
          id: 'mk-2',
          lecture: 'l2',
          blockId: 'l2-ex2-1',
          quote: '旧标记B',
          prefix: '',
          suffix: '',
          color: 'amber',
          note: '',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'wrongbook',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'wrongbook',
      entries: [
        {
          id: 'wb-l1-l1-ex1-1',
          lecture: 'l1',
          blockId: 'l1-ex1-1',
          label: '例1.1',
          mastered: false,
          addedAt: NOW,
          review: { stage: 0, lapses: 0, dueAt: NOW },
        },
        {
          id: 'wb-l2-l2-ex2-1',
          lecture: 'l2',
          blockId: 'l2-ex2-1',
          label: '例2.1',
          mastered: false,
          addedAt: NOW,
          review: { stage: 0, lapses: 0, dueAt: NOW },
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'progress',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'progress',
      entries: [],
      lectures: {
        l1: { blockId: 'l1-ex1-1', anchor: 'ex1-1', scrollRatio: 0.3, updatedAt: NOW },
        l2: { blockId: 'l2-ex2-1', anchor: 'ex2-1', scrollRatio: 0.5, updatedAt: NOW },
        l3: { blockId: 'l3-ex3-1', anchor: 'ex3-1', scrollRatio: 0.7, updatedAt: NOW },
      },
    }),
    0,
  );
  return {
    bookmarks: ['bm-l1-l1-ex1-1', 'bm-l2-l2-ex2-1', 'bm-l3-l3-ex3-1'],
    marks: ['mk-1', 'mk-2'],
    wrongbook: ['wb-l1-l1-ex1-1', 'wb-l2-l2-ex2-1'],
    progress: ['l1', 'l2', 'l3'],
  };
}

const idsOnDisk = (store, kind) => store.readSidecar(kind).entries.map((entry) => entry.id);
const lecturesOnDisk = (store) => Object.keys(store.readSidecar('progress').lectures || {});

/* 单步写操作带顶层 expectedRevision：真正可达的清空路径。 */
const SINGLE_STEP_CASES = [
  {
    label: 'marks.add',
    op: 'marks.add',
    kind: 'marks',
    params: { lecture: 'l9', blockId: 'l9-ex9-1', quote: '新标记', color: 'green' },
    original: ['mk-1', 'mk-2'],
    added: (id) => id.startsWith('mk-l9-'),
    idsOf: idsOnDisk,
  },
  {
    label: 'bookmarks.upsert',
    op: 'bookmarks.upsert',
    kind: 'bookmarks',
    params: { lecture: 'l9', blockId: 'l9-ex9-1', anchor: 'ex9-1', title: '例9.1' },
    original: ['bm-l1-l1-ex1-1', 'bm-l2-l2-ex2-1', 'bm-l3-l3-ex3-1'],
    added: (id) => id === 'bm-l9-l9-ex9-1',
    idsOf: idsOnDisk,
  },
  {
    label: 'wrongbook.add',
    op: 'wrongbook.add',
    kind: 'wrongbook',
    params: { lecture: 'l9', blockId: 'l9-ex9-1', label: '例9.1' },
    original: ['wb-l1-l1-ex1-1', 'wb-l2-l2-ex2-1'],
    added: (id) => id === 'wb-l9-l9-ex9-1',
    idsOf: idsOnDisk,
  },
  {
    label: 'progress.set',
    op: 'progress.set',
    kind: 'progress',
    params: { lecture: 'l9', blockId: 'l9-ex9-1', anchor: 'ex9-1', scrollRatio: 0.1 },
    original: ['l1', 'l2', 'l3'],
    added: (key) => key === 'l9',
    idsOf: lecturesOnDisk,
  },
];

for (const item of SINGLE_STEP_CASES) {
  test(`TK-3③ 数据保全：${item.label} 带 expectedRevision 不得清空原有 ${item.kind} 条目`, async () => {
    seedProject();
    const { service, store, intentQueue } = makeService();
    const seeded = seedSidecars(store);
    const original = seeded[item.kind];
    assert.deepEqual(item.idsOf(store, item.kind), original, '预置条目真的在盘上');
    const revision = store.readSidecar(item.kind).revision;

    const result = await service.bus.dispatch({
      v: 1,
      op: item.op,
      params: item.params,
      ctx: { caller: 'tool', traceId: 'tk3-dataloss' },
      expectedRevision: { kind: item.kind, revision },
    });
    assert.equal(result.ok, true, `${item.label}: ${JSON.stringify(result.error)}`);

    const after = item.idsOf(store, item.kind);
    for (const id of original) {
      assert.ok(after.includes(id), `${item.label} 之后原有条目 ${id} 必须仍在（实际 ${JSON.stringify(after)}）`);
    }
    assert.equal(after.length, original.length + 1, `${item.label} 之后只多出本次新增的一条`);
    assert.ok(after.some(item.added), '本次新增的那一条在盘上');
    intentQueue.dispose();
  });
}

test('TK-3③ 数据保全：data.batch（step 自带 expectedRevision）不得清空原有条目', async () => {
  seedProject();
  const { service, store, intentQueue } = makeService();
  const seeded = seedSidecars(store);
  const revision = store.readSidecar('marks').revision;

  const result = await service.bus.dispatch({
    v: 1,
    op: 'data.batch',
    params: {
      steps: [
        {
          op: 'marks.add',
          params: { lecture: 'l9', blockId: 'l9-ex9-2', quote: '批量新标记', color: 'amber' },
          expectedRevision: { kind: 'marks', revision },
        },
      ],
      stopOnError: true,
    },
    ctx: { caller: 'tool', traceId: 'tk3-dataloss' },
  });
  assert.equal(result.ok, true, `data.batch: ${JSON.stringify(result.error)}`);

  for (const id of seeded.marks) {
    assert.ok(idsOnDisk(store, 'marks').includes(id), `data.batch 之后原有标记 ${id} 必须仍在`);
  }
  /* 其余三类 sidecar 同样不得被牵连 */
  assert.deepEqual(idsOnDisk(store, 'bookmarks'), seeded.bookmarks, '书签不受影响');
  assert.deepEqual(idsOnDisk(store, 'wrongbook'), seeded.wrongbook, '错题不受影响');
  assert.deepEqual(lecturesOnDisk(store), seeded.progress, '进度不受影响');
  intentQueue.dispose();
});

test('TK-3③ 数据保全：edit-overlay 预置一条 op，再带 expectedRevision 应用第二条，两条都在', async () => {
  seedProject();
  const { service, store, intentQueue } = makeService();
  const firstOp = {
    opId: 'op-1',
    lecture: 'l1',
    op: 'update-block',
    at: NOW,
    blockId: 'l1-ex1-1',
    update: { title: '第一条' },
  };
  /* 预置第一条 op：走生产写入路径，expectedRevision=0 首写 */
  store.writeSidecar('edit-overlay', () => ({ schemaVersion: '1.0.0', kind: 'edit-overlay', ops: [firstOp] }), 0);
  assert.equal(store.readSidecar('edit-overlay').ops.length, 1, '预置的第一条 op 真的在盘上');

  const secondOp = {
    opId: 'op-2',
    lecture: 'l1',
    op: 'update-block',
    at: NOW,
    blockId: 'l1-ex1-2',
    update: { title: '第二条' },
  };
  const revision = store.readSidecar('edit-overlay').revision;
  const result = await service.bus.dispatch({
    v: 1,
    op: 'edit.apply',
    params: { lecture: 'l1', op: secondOp },
    ctx: { caller: 'tool', traceId: 'tk3-dataloss' },
    expectedRevision: { kind: 'edit-overlay', revision },
  });
  assert.equal(result.ok, true, `edit.apply: ${JSON.stringify(result.error)}`);

  const onDisk = store.readSidecar('edit-overlay');
  const opIds = (onDisk.ops || []).map((op) => op.opId);
  assert.deepEqual(opIds.sort(), ['op-1', 'op-2'], `两条 op 都必须在（实际 ${JSON.stringify(opIds)}）`);
  /* 断言真实落盘文件，不只信 store 读缓存 */
  const raw = JSON.parse(fs.readFileSync(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'edit-overlay.json'), 'utf8'));
  assert.deepEqual(raw.ops.map((op) => op.opId).sort(), ['op-1', 'op-2'], '盘上文件里两条 op 都在');
  intentQueue.dispose();
});
