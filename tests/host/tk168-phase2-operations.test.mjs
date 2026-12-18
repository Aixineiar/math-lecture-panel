/* TK-168 阶段2 操作验收。
 * 夹具（TK-11 第一步，桩形态对齐）：**包一个真实 Store 并暴露 `store` 字段**，不再手写同步
 * `readSidecar` / `readIndex` / `readContent`——手写同步桩让 handler 的同步读法永远正确，
 * D7-#1 因此穿过全绿测试。service 面只留与生产同形的 `async readSidecar` / `async writeSidecar`，
 * 读点一律走 `service.store.*`。落盘指向系统临时目录，不写真实 data/sidecar。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

const tmpRoots = [];
after(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk168-'));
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
          {
            id: key + '-card-1',
            type: 'card',
            title: 'Alpha title',
            content: [{ k: 'html', html: '<b>Alpha body</b>' }],
          },
          { id: key + '-note-1', type: 'note', title: 'Beta note', bodyHtml: 'Beta body' },
          {
            id: key + '-example-1',
            type: 'example',
            label: '例1.1',
            bodyHtml: 'Example body',
            data: { difficulty: 'easy' },
          },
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
  /* 播种走生产写入路径（store.writeSidecar，expectedRevision=0 首写），回读确认落盘 */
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
  store.writeSidecar(
    'progress',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'progress',
      entries: [],
      lectures: { l1: { blockId: 'l1-card-1', anchor: 'a', scrollRatio: 0.5, updatedAt: '2026-01-01T00:00:00.000Z' } },
    }),
    0,
  );
  /* 原夹具给 wrongbook/bookmarks/progress 预设了非零 revision（4/2/1），真实 Store 只能从 0 递增；
   * 各断言按真实 revision 口径改数，其余语义逐字保留。 */
  const sidecars = {
    marks: store.readSidecar('marks'),
    wrongbook: store.readSidecar('wrongbook'),
    bookmarks: store.readSidecar('bookmarks'),
    progress: store.readSidecar('progress'),
  };
  const writes = [];
  const service = {
    store,
    config: {
      projectDir: 'D:\\secret\\project',
      lectureSourceDir: '',
      outDir: 'out',
      contentDir: 'src/content',
      sidecarDir: 'data/sidecar',
    },
    chapters: [{ id: 'ch1', title: 'Chapter 1' }],
    digestCache: { budgetBytes: 100, residentBytes: 20, size: 1 },
    /* 与生产 Service 同形：读点异步、写点异步；handler 的读一律直调 service.store.* */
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
      return { items: [{ lecture: 'l1', difficulty: 'easy' }], total: 1 };
    },
    reindexIndexes({ scope }) {
      return { scope, rebuilt: true, stale: false, terms: 3, examples: 2, durationMs: 1 };
    },
  };
  const intentQueue = new IntentQueue();
  const bus = createMathLectureOperations(service, createPhase2Handlers(service, { intentQueue }));
  service.bus = bus;
  return { service, bus, sidecars, writes, intentQueue };
}

async function dispatch(bus, op, params = {}, extra = {}) {
  return bus.dispatch({ v: 1, op, params, ctx: { caller: 'rpc', traceId: 'tk168' }, ...extra });
}

test('TK-168: query.blocks条件过滤、规范文本与有界分页', async () => {
  const { bus } = fixture();
  const page = await dispatch(bus, 'query.blocks', {
    type: ['card'],
    keyword: 'alpha',
    sortBy: 'lecture',
    order: 'asc',
    offset: 0,
    limit: 1,
  });
  assert.equal(page.ok, true);
  assert.equal(page.data.total, 2);
  assert.equal(page.data.items.length, 1);
  assert.equal(page.data.truncated, true);
  assert.equal(page.data.items[0].snippet.includes('<b>'), false);
  const second = await dispatch(bus, 'query.blocks', {
    type: ['card'],
    keyword: 'alpha',
    sortBy: 'lecture',
    order: 'asc',
    offset: 1,
    limit: 1,
  });
  assert.equal(second.data.items[0].lecture, 'l2');
  const bad = await dispatch(bus, 'query.blocks', { limit: 501 });
  assert.equal(bad.error.reason, 'bad-request');
  const marks = await dispatch(bus, 'query.marks', { lecture: 'l1', color: 'green', limit: 1 });
  assert.equal(marks.data.total, 2);
  /* 真实 Store 首写后 revision=1（手写桩给的是 0）；断言「是数字」这条契约本身不变 */
  assert.equal(typeof marks.data.revision, 'number');
  assert.equal(marks.data.revision, 1);
  const progress = await dispatch(bus, 'query.progress', { minRatio: 0.6 });
  assert.equal(progress.data.total, 0);
});

test('TK-168: state.report/state.current同时效，snapshot聚合与meta自描述', async () => {
  const { bus } = fixture();
  const missing = await dispatch(bus, 'state.current');
  assert.equal(missing.error.code, 'gateway/internal');
  assert.equal(missing.error.reason, 'client-unavailable');
  const report = await dispatch(bus, 'state.report', {
    at: '2020-01-01T00:00:00.000Z',
    activeTab: { kind: 'lecture', key: 'l1', view: 'reader', outputFile: 'l1.html', contentHash: 'x' },
    openTabs: [],
    viewport: { scrollRatio: 0.5, visibleBlocks: [], selection: null },
    ui: {},
  });
  assert.equal(report.data.accepted, true);
  const current = await dispatch(bus, 'state.current', { maxAgeMs: 0 });
  assert.equal(current.data.stale, true);
  assert.equal(current.data.activeTab.key, 'l1');
  const snapshot = await dispatch(bus, 'state.snapshot', { include: ['wrongbook', 'examples', 'catalog', 'progress'] });
  assert.equal(snapshot.data.examples.total, 1);
  assert.equal(snapshot.data.catalog.lectureCount, 2);
  const catalog = await dispatch(bus, 'meta.catalog', {});
  /* NX-05（D158 准）：注册表补第十条 ui.result（client 半、非 internal），本夹具 bus 的
   * 非内部操作计数 34 → 35。NX-R1：collection.open 补进 host 意图队列代理名单，入实例 bus，
   * 计数 35 → 36。ST-57 3d（D61）：阶段2 四条读操作并入主数组且非 internal，计数 36 → 40。
   * 只增演进：原断言保留并改数，下面的「内部操作不进目录」逐字不动。 */
  assert.equal(catalog.data.count, 40);
  assert.ok(!catalog.data.ops.some((op) => op.name === 'intent.poll'));
  const described = await dispatch(bus, 'meta.describe', { op: 'query.blocks' });
  assert.equal(described.data.input.type, 'object');
  assert.equal(described.data.output.type, 'object');
  const health = await dispatch(bus, 'meta.health', { include: ['config', 'cache', 'intent'] });
  assert.equal(health.data.config.projectDir.includes('secret'), false);
  assert.equal(health.data.intent.pending, 0);
});

test('TK-168: data.remove保expectedRevision，data.undo恢复，冲突六码映射', async () => {
  const { bus, sidecars } = fixture();
  const marksRevision = sidecars.marks.revision;
  const removed = await dispatch(
    bus,
    'data.remove',
    { kind: 'marks', ids: ['m1'], acknowledge: true },
    { expectedRevision: { kind: 'marks', revision: marksRevision } },
  );
  assert.equal(removed.ok, true);
  assert.equal(removed.data.removed, 1);
  assert.equal(removed.data.revision, marksRevision + 1);
  assert.equal(sidecars.marks.entries.length, 2);
  const undone = await dispatch(
    bus,
    'data.undo',
    { kind: 'marks', steps: 1 },
    { expectedRevision: { kind: 'marks', revision: marksRevision + 1 } },
  );
  assert.equal(undone.data.undone, 1);
  assert.equal(
    sidecars.marks.entries.some((entry) => entry.id === 'm1'),
    true,
  );
  /* 冲突仍按过期 revision 触发：真实 Store 的 revision-conflict 码经 bus 归一 */
  const conflict = await dispatch(
    bus,
    'data.remove',
    { kind: 'marks', ids: ['m2'], acknowledge: true },
    { expectedRevision: { kind: 'marks', revision: marksRevision } },
  );
  assert.equal(conflict.error.code, 'math-lecture/revision-conflict');
  assert.equal(conflict.error.reason, 'revision-conflict');
});

test('TK-168: removeWhere确认/dryRun/quota，batch同kind一次原子写', async () => {
  const { bus, writes, sidecars } = fixture();
  const marksRevision = sidecars.marks.revision;
  const denied = await dispatch(bus, 'data.removeWhere', {
    kind: 'marks',
    filter: { lecture: 'l1' },
    acknowledge: false,
  });
  assert.equal(denied.error.reason, 'confirmation-required');
  const dry = await dispatch(bus, 'data.removeWhere', {
    kind: 'marks',
    filter: { lecture: 'l1' },
    dryRun: true,
    acknowledge: true,
  });
  assert.equal(dry.data.matched, 2);
  assert.equal(writes.length, 0);
  const batch = await dispatch(
    bus,
    'data.batch',
    {
      steps: [
        { op: 'data.remove', params: { kind: 'marks', ids: ['m1'] } },
        { op: 'data.removeWhere', params: { kind: 'marks', filter: { color: 'amber' }, acknowledge: true } },
      ],
    },
    { expectedRevision: { kind: 'marks', revision: marksRevision }, acknowledge: true },
  );
  assert.equal(batch.ok, true);
  assert.equal(batch.data.atomic, true);
  assert.equal(batch.data.partial, false);
  assert.equal(writes.length, 1);
  assert.equal(sidecars.marks.entries.length, 1);
  const undoBatch = await dispatch(
    bus,
    'data.undo',
    { kind: 'marks' },
    { expectedRevision: { kind: 'marks', revision: marksRevision + 1 } },
  );
  assert.equal(undoBatch.data.undone, 1);
  const emptyUndo = await dispatch(
    bus,
    'data.undo',
    { kind: 'marks' },
    { expectedRevision: { kind: 'marks', revision: marksRevision + 2 } },
  );
  assert.equal(emptyUndo.error.reason, 'not-found');
});

test('TK-168: 删除未命中与removeWhere零匹配均不空写，batch接受step级revision', async () => {
  const { bus, writes, sidecars } = fixture();
  const marksRevision = sidecars.marks.revision;
  const missing = await dispatch(
    bus,
    'data.remove',
    { kind: 'marks', ids: ['absent'], acknowledge: true },
    { expectedRevision: { kind: 'marks', revision: marksRevision } },
  );
  assert.equal(missing.error.reason, 'not-found');
  assert.equal(writes.length, 0);
  assert.equal(sidecars.marks.revision, marksRevision, '未命中不推进 revision');
  const zero = await dispatch(bus, 'data.removeWhere', {
    kind: 'marks',
    filter: { lecture: 'l99' },
    acknowledge: true,
  });
  assert.equal(zero.data.matched, 0);
  assert.equal(zero.data.removed, 0);
  assert.equal(writes.length, 0);
  const batch = await dispatch(bus, 'data.batch', {
    acknowledge: true,
    steps: [
      {
        op: 'data.remove',
        params: { kind: 'marks', ids: ['m1'] },
        expectedRevision: { kind: 'marks', revision: marksRevision },
      },
    ],
  });
  assert.equal(batch.ok, true);
  assert.equal(writes.length, 1);
});

test('ST-61（ST-57 3d 订正）: state.snapshot 的 tags 读真实 sidecar，不再置空附 reason', async () => {
  const { bus, service } = fixture();
  /* 空态：没有任何标签时 total 0 / names [] / revision 0，且不再有 reason 字段
   * （ST-57 3a/3b 落了五条标签 handler，tags 面已落地；置空占位与 reason 一并删除）。 */
  const empty = await dispatch(bus, 'state.snapshot', { include: ['tags'] });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.data.tags, { total: 0, names: [], revision: 0 });
  assert.equal('reason' in empty.data.tags, false, 'tags 已落地，不得再回「未落地」reason');

  /* 真实写入两条标签后，快照取同一份 tags sidecar：total/names/revision 逐项跟随。 */
  await service.writeSidecar(
    'tags',
    {
      schemaVersion: '1.0.0',
      kind: 'tags',
      entries: [
        {
          id: 'tg-1764590000000-001',
          name: '导数',
          targets: [{ lecture: 'l1', blockId: 'l1-card-1', addedAt: '2026-12-10T00:00:00.000Z' }],
          createdAt: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 'tg-1764590000000-002',
          name: '极限',
          targets: [{ lecture: 'l2', addedAt: '2026-12-10T00:01:00.000Z' }],
          createdAt: '2026-12-10T00:01:00.000Z',
        },
      ],
    },
    0,
  );
  const filled = await dispatch(bus, 'state.snapshot', { include: ['tags'] });
  assert.equal(filled.ok, true);
  assert.equal(filled.data.tags.total, 2, 'total 是 tags sidecar 的真实条目数');
  assert.deepEqual(filled.data.tags.names, ['导数', '极限'], 'names 取每条标签的 name');
  assert.equal(filled.data.tags.revision, 1, 'revision 取 tags sidecar 的版本号（首写 0→1）');
  assert.equal('reason' in filled.data.tags, false, '有数据时同样不带 reason');
});

test('TK-168: admin.reindex与event.poll共用队列，client-home无面板回client-unavailable', async () => {
  const { bus, intentQueue } = fixture();
  const reindex = await dispatch(bus, 'admin.reindex', { scope: 'all', force: true });
  assert.equal(reindex.data.rebuilt, true);
  const events = await dispatch(bus, 'event.poll', { sinceSeq: 0, topics: ['admin.*'], waitMs: 0 });
  assert.equal(events.data.events.at(-1).topic, 'admin.reindex');
  const unavailable = await dispatch(
    bus,
    'nav.tab',
    { action: 'open', target: 'lecture', key: 'l1' },
    { ctx: { caller: 'tool' } },
  );
  assert.equal(unavailable.error.code, 'gateway/internal');
  assert.equal(unavailable.error.reason, 'client-unavailable');
  intentQueue.dispose();
});
