/* TK-47（A-N-2）：`data.removeWhere` 的行为验收。
 *
 * 修复已随 TK-4 落地（phase2-handlers 的 `syncEnvelope` 丢掉了 `await`，同步入口的正确形态）；
 * 本用例只做运行态验收，不改生产代码：
 *   ① 预置 2 条命中 → `removed` 恰为 2，不是 `removed:0` 的假成功；
 *   ② RPC 与工具两个通道同口径；
 *   ③ revision 是数字（真实 Store 递增的版本号），不是 undefined/省略；
 *   ④ dryRun 不落盘、revision 不变；
 *   ⑤ 工具通道返回体无损（undefined 值 0，JSON 往返键数不变）——修前这里是
 *      「value is not lossless JSON」的触发面。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

const tmpRoots = [];
test.after(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function countUndefined(value) {
  let count = 0;
  const walk = (v) => {
    if (v === undefined) count += 1;
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const key of Object.keys(v)) walk(v[key]);
  };
  walk(value);
  return count;
}

function countKeys(value) {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + countKeys(item), 0);
  if (value && typeof value === 'object')
    return Object.keys(value).length + Object.values(value).reduce((sum, item) => sum + countKeys(item), 0);
  return 0;
}

/* 与生产 Service 同形的夹具：包真实 Store、读点异步、写点异步；手写桩会让同步读法永远正确，
 * D7-#1 因此穿过全绿测试（tk168 的教训）。 */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk047-'));
  tmpRoots.push(root);
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'out', 'data', 'manifest.json'),
    JSON.stringify({
      generatedAt: '2026-01-01T00:00:00.000Z',
      chapters: [{ id: 'ch1', title: 'Chapter 1' }],
      lectures: [
        { key: 'l1', number: 1, title: 'One', chapterId: 'ch1', outputFile: 'l1.html' },
        { key: 'l2', number: 2, title: 'Two', chapterId: 'ch1', outputFile: 'l2.html' },
      ],
    }),
    'utf8',
  );
  for (const key of ['l1', 'l2']) {
    fs.mkdirSync(path.join(root, 'src', 'content', key), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src', 'content', key, 'content.json'),
      JSON.stringify({
        key,
        blocks: [
          { id: key + '-card-1', type: 'card', title: 'Alpha', content: [{ k: 'html', html: '<b>Alpha</b>' }] },
          { id: key + '-note-1', type: 'note', title: 'Beta', bodyHtml: 'Beta' },
        ],
      }),
      'utf8',
    );
  }
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  /* 走生产写入路径播种：m1/m3 在 l1（应被 removeWhere 命中），m2 在 l2（应保留）。 */
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'm1',
          lecture: 'l1',
          blockId: 'l1-card-1',
          quote: 'alpha',
          createdAt: '2026-01-01T00:00:00.000Z',
          color: 'green',
          note: 'first',
        },
        {
          id: 'm2',
          lecture: 'l2',
          blockId: 'l2-card-1',
          quote: 'beta',
          createdAt: '2026-01-02T00:00:00.000Z',
          color: 'amber',
          note: 'second',
        },
        {
          id: 'm3',
          lecture: 'l1',
          blockId: 'l1-note-1',
          quote: 'gamma',
          createdAt: '2026-01-03T00:00:00.000Z',
          color: 'green',
          note: 'third',
        },
      ],
    }),
    0,
  );
  store.writeSidecar('wrongbook', () => ({ schemaVersion: '1.0.0', kind: 'wrongbook', entries: [] }), 0);
  store.writeSidecar('bookmarks', () => ({ schemaVersion: '1.0.0', kind: 'bookmarks', entries: [] }), 0);
  const sidecars = { marks: store.readSidecar('marks') };
  const writes = [];
  const service = {
    store,
    config: {
      projectDir: 'X',
      lectureSourceDir: '',
      outDir: 'out',
      contentDir: 'src/content',
      sidecarDir: 'data/sidecar',
    },
    chapters: [{ id: 'ch1', title: 'Chapter 1' }],
    digestCache: { budgetBytes: 100, residentBytes: 20, size: 1 },
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      const next = store.writeSidecar(kind, () => data, expectedRevision, context);
      writes.push({ kind, expectedRevision });
      sidecars[kind] = store.readSidecar(kind);
      return next;
    },
    async wrongbookSummary() {
      return {
        total: 0,
        mastered: 0,
        pending: 0,
        byLecture: {},
        byDifficulty: {},
        dueQueue: [],
        revision: sidecars.wrongbook.revision,
      };
    },
    async listExamples() {
      return { items: [], total: 0 };
    },
    reindexIndexes({ scope }) {
      return { scope, rebuilt: true, stale: false, terms: 3, examples: 2, durationMs: 1 };
    },
  };
  const intentQueue = new IntentQueue();
  const bus = createMathLectureOperations(service, createPhase2Handlers(service, { intentQueue }));
  service.bus = bus;
  return { bus, store, writes, root };
}

async function call(bus, params, caller) {
  return bus.dispatch({ v: 1, op: 'data.removeWhere', params, ctx: { caller, traceId: 'tk047' } });
}

for (const caller of ['rpc', 'tool']) {
  test(`TK-47 ${caller} 通道：预置 2 条 → removed:2 + revision 数字，不是 removed:0 的假成功`, async () => {
    const { bus, store, writes } = fixture();
    const before = store.readSidecar('marks').revision;
    assert.equal(before, 1, '播种首写后 revision=1');

    const result = await call(bus, { kind: 'marks', filter: { lecture: 'l1' }, acknowledge: true }, caller);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.data.removed, 2, 'l1 的两条都删，不是 0');
    assert.equal(typeof result.data.revision, 'number', 'revision 必须是数字');
    assert.ok(result.data.revision > before, 'revision 递增');
    assert.equal(result.data.revision, store.readSidecar('marks').revision, '返回的 revision 与落盘一致');

    const after = store.readSidecar('marks');
    assert.deepEqual(
      after.entries.map((entry) => entry.id),
      ['m2'],
      '只剩 l2 的一条',
    );
    assert.ok(
      writes.some((write) => write.kind === 'marks'),
      '走的是生产写入路径',
    );

    /* 工具面按值判无损：返回体不得含 undefined。 */
    if (caller === 'tool') {
      assert.equal(countUndefined(result), 0, '工具通道返回体不含 undefined（不再触发 value is not lossless JSON）');
      const roundtrip = JSON.parse(JSON.stringify(result));
      assert.equal(countKeys(roundtrip), countKeys(result));
      assert.deepEqual(roundtrip, result);
    }
  });
}

test('TK-47 dryRun 只报数不落盘，revision 不变', async () => {
  const { bus, store } = fixture();
  const before = store.readSidecar('marks');
  const result = await call(bus, { kind: 'marks', filter: { lecture: 'l1' }, dryRun: true, acknowledge: true }, 'rpc');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.removed, 0, 'dryRun 语义：removed 恒 0');
  assert.equal(result.data.matched, 2, 'dryRun 用 matched 如实报命中数');
  assert.equal(result.data.dryRun, true);
  assert.equal(result.data.revision, before.revision, 'dryRun 不动 revision');
  assert.deepEqual(
    store.readSidecar('marks').entries.map((entry) => entry.id),
    ['m1', 'm2', 'm3'],
    '文件未被改写',
  );
});

test('TK-47 未确认的破坏性调用仍回 confirmation-required（既有门不变）', async () => {
  const { bus } = fixture();
  const result = await call(bus, { kind: 'marks', filter: { lecture: 'l1' } }, 'rpc');
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'confirmation-required');
});
