/* NX-01 数据层六条验收：所有夹具均落系统临时目录，测试结束递归删除。
 * 时间线读取这里只验证 JSONL 容错原语，不注册或实现 NX-02 的 timeline.query/get/stats。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateOperationValue } from '../../src/engine/node/ai-bus.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APPEND_FIXTURE = path.join(ROOT, 'tests/fixtures/nx01-timeline-append.mjs');
const ISO = '2026-12-02T02:00:00.000Z';

const KIND_OPS = {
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

async function timelineModule() {
  return import('../../src/engine/node/timeline.mjs');
}

function fixture(t, prefix = 'mlp-nx01-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'data', 'sidecar');
}

function seedCurrent(sidecarDir, count) {
  const dir = path.join(sidecarDir, 'timeline');
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  for (let index = 1; index <= count; index += 1) {
    lines.push(
      JSON.stringify({
        id: `ev-000001-${String(index).padStart(6, '0')}`,
        at: ISO,
        kind: 'progress',
        op: 'update',
        entryId: 'l1',
        lecture: 'l1',
        summary: `seed ${index}`,
        source: 'service',
        revision: index,
      }),
    );
  }
  fs.writeFileSync(path.join(dir, 'timeline-current.jsonl'), lines.join('\n') + '\n', 'utf8');
}

function runAppender(sidecarDir, marker, count) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [APPEND_FIXTURE, sidecarDir, marker, String(count)], {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    let stdout = '';
    let stderr = '';
    if (child.stdout)
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
    if (child.stderr)
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout: '', stderr: '' });
      else reject(new Error(`appender ${marker} exit ${code}: ${stdout}${stderr}`));
    });
  });
}

function envelope(kind, revision, entries, updatedAt = ISO) {
  return { schemaVersion: '1.0.0', kind, revision, updatedAt, entries, lectures: {}, ops: [] };
}

function wrongbook(note = 'note') {
  return {
    id: 'wb-l3-l3-ex-2',
    lecture: 'l3',
    blockId: 'l3-ex-2',
    label: '例3.2',
    difficulty: 'hard',
    addedAt: ISO,
    mastered: false,
    note,
    review: { stage: 0, dueAt: ISO, lapses: 0 },
  };
}

function context(operationName, traceId = 'nx01-trace') {
  return { operation: { name: operationName }, env: { ctx: { caller: 'tool', traceId } } };
}

function progressEnvelope(lecture, revision, updatedAt, ratio) {
  return {
    schemaVersion: '1.0.0',
    kind: 'progress',
    revision,
    updatedAt,
    entries: [],
    ops: [],
    lectures: {
      [lecture]: { blockId: `${lecture}-ex-1`, anchor: 'a', scrollRatio: ratio, updatedAt },
    },
  };
}

test('NX-01① 双进程并发追加零丢失，5000 事件封段且段边界 id 不重复', async (t) => {
  const { TimelineStore, TIMELINE_CAPACITY } = await timelineModule();
  const sidecarDir = fixture(t, 'mlp-nx01-concurrency-');
  /* 期望总数由夹具实际播种量推导：seed 4998 + 双进程各 25 = 5048。
   * 旧期望 5050 与播种参数脱节（D90 订正，5048 才是 seed4998+50 的正确值）。 */
  const seedCount = TIMELINE_CAPACITY.maxEventsPerSegment - 2;
  const perProcess = 25;
  seedCurrent(sidecarDir, seedCount);
  const seededLines = fs
    .readFileSync(path.join(sidecarDir, 'timeline/timeline-current.jsonl'), 'utf8')
    .trim()
    .split('\n');
  assert.equal(seededLines.length, seedCount, '播种条数须与夹具参数一致');
  await Promise.all([runAppender(sidecarDir, 'proc-a', perProcess), runAppender(sidecarDir, 'proc-b', perProcess)]);
  const { events, warnings } = new TimelineStore(sidecarDir).readEvents();
  assert.deepEqual(warnings, []);
  assert.equal(events.length, 5048, 'seed 4998 + proc-a 25 + proc-b 25 = 5048');
  assert.equal(events.length, seedCount + perProcess * 2, '总数须等于播种量加双进程追加量');
  assert.equal(new Set(events.map((event) => event.id)).size, events.length, '全库事件 id 不得重复');
  const appended = events.filter((event) => /^proc-[ab]-\d+$/.test(event.entryId));
  assert.equal(appended.length, 50, '双进程事件零丢失');
  assert.equal(appended.filter((event) => event.entryId.startsWith('proc-a-')).length, perProcess, 'proc-a 事件零丢失');
  assert.equal(appended.filter((event) => event.entryId.startsWith('proc-b-')).length, perProcess, 'proc-b 事件零丢失');
  assert.equal(events[4999].id, 'ev-000001-005000');
  assert.equal(events[5000].id, 'ev-000002-000001');
  const sealed = JSON.parse(
    fs.readFileSync(path.join(sidecarDir, 'timeline/timeline-000001.jsonl'), 'utf8').trim().split('\n').at(-1),
  );
  assert.equal(sealed.id, 'ev-000001-005000');
});

test('NX-01② 总线提交后才记事件；sidecar 写失败无幻影事件', async (t) => {
  const { AiBus } = await import('../../src/engine/node/ai-bus.mjs');
  const { TimelineStore, TimelineWriteMiddleware } = await timelineModule();
  const sidecarDir = fixture(t, 'mlp-nx01-bus-');
  const timeline = new TimelineStore(sidecarDir);
  const middleware = new TimelineWriteMiddleware(timeline, { kindOps: KIND_OPS });
  const bus = new AiBus();
  bus.use(middleware);
  bus.define({
    name: 'wrongbook.add',
    rpcName: 'wrongbookAdd',
    kind: 'write',
    channels: ['service'],
    handler: (_params, env) => {
      const before = envelope('wrongbook', 0, []);
      const after = envelope('wrongbook', 1, [wrongbook()], '2026-12-02T02:00:01.000Z');
      return middleware.commit('wrongbook', before, () => after, { operation: bus.get('wrongbook.add'), env });
    },
  });
  bus.define({
    name: 'wrongbook.update',
    rpcName: 'wrongbookUpdate',
    kind: 'write',
    channels: ['service'],
    handler: () => {
      throw new Error('injected sidecar write failure');
    },
  });
  const added = await bus.dispatch({ v: 1, op: 'wrongbook.add', params: {}, ctx: { caller: 'service' } });
  assert.equal(added.ok, true, JSON.stringify(added.error));
  assert.equal(timeline.readEvents().events.length, 1);
  const failed = await bus.dispatch({ v: 1, op: 'wrongbook.update', params: {}, ctx: { caller: 'service' } });
  assert.equal(failed.ok, false);
  assert.equal(timeline.readEvents().events.length, 1, '失败写入不得出现指向新 revision 的幻影事件');
  assert.equal(timeline.readEvents().events[0].revision, 1);
});

test('NX-01② 封段写失败清理 .tmp，当前段不新增幻影事件', async (t) => {
  const { TimelineStore, TIMELINE_CAPACITY } = await timelineModule();
  const sidecarDir = fixture(t, 'mlp-nx01-write-failure-');
  seedCurrent(sidecarDir, TIMELINE_CAPACITY.maxEventsPerSegment);
  const store = new TimelineStore(sidecarDir);
  const previousFailure = process.env.MLP_NX01_FAIL_RENAME;
  process.env.MLP_NX01_FAIL_RENAME = '1';
  try {
    assert.throws(
      () =>
        store.append([
          {
            at: '2026-12-02T02:10:00.000Z',
            kind: 'wrongbook',
            op: 'add',
            entryId: 'phantom-check',
            summary: '不得落盘',
            snapshot: {},
            source: 'service',
            revision: 5001,
          },
        ]),
      /injected seal rename failure/,
    );
  } finally {
    if (previousFailure === undefined) delete process.env.MLP_NX01_FAIL_RENAME;
    else process.env.MLP_NX01_FAIL_RENAME = previousFailure;
  }
  const dir = path.join(sidecarDir, 'timeline');
  assert.deepEqual(
    fs.readdirSync(dir).filter((name) => name.includes('.tmp')),
    [],
  );
  assert.equal(fs.existsSync(path.join(dir, 'timeline-000001.jsonl')), false);
  const { events } = store.readEvents();
  assert.equal(events.length, 5000);
  assert.equal(
    events.some((event) => event.entryId === 'phantom-check'),
    false,
  );
});

test('NX-01③ 尾行残缺读取跳过并 warning，后续追加不被坏行吞并', async (t) => {
  const { TimelineStore } = await timelineModule();
  const sidecarDir = fixture(t, 'mlp-nx01-corrupt-tail-');
  const warningsSeen = [];
  const store = new TimelineStore(sidecarDir, {
    logger: { error: (message, detail) => warningsSeen.push({ message, detail }) },
  });
  store.append([
    {
      at: ISO,
      kind: 'wrongbook',
      op: 'add',
      entryId: 'good-before',
      summary: '完整行',
      snapshot: { id: 'good-before' },
      source: 'service',
      revision: 1,
    },
  ]);
  fs.appendFileSync(path.join(sidecarDir, 'timeline/timeline-current.jsonl'), '{"id":"ev-000001-000002"', 'utf8');
  const damaged = store.readEvents();
  assert.equal(damaged.events.length, 1);
  assert.equal(damaged.warnings.length, 1);
  assert.equal(damaged.warnings[0].line, 2);
  assert.equal(damaged.warnings[0].code, 'invalid-line');
  assert.equal(warningsSeen.length, 1);
  store.append([
    {
      at: '2026-12-02T02:01:00.000Z',
      kind: 'wrongbook',
      op: 'add',
      entryId: 'good-after',
      summary: '坏行后的完整事件',
      snapshot: { id: 'good-after' },
      source: 'service',
      revision: 2,
    },
  ]);
  const reread = store.readEvents();
  assert.deepEqual(
    reread.events.map((event) => event.entryId),
    ['good-before', 'good-after'],
  );
  assert.equal(reread.warnings.length, 1, '坏行可跳过但不阻断其他事件');
});

test('NX-01④ add/remove/update/restore 逐字段正确，schema 可验且 snapshot≤2KiB', async (t) => {
  const { TimelineStore, TimelineWriteMiddleware, TIMELINE_CAPACITY } = await timelineModule();
  const timelineSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/timeline.schema.json'), 'utf8'));
  const sidecarDir = fixture(t, 'mlp-nx01-events-');
  const store = new TimelineStore(sidecarDir);
  const middleware = new TimelineWriteMiddleware(store, { kindOps: KIND_OPS });
  const original = wrongbook();
  middleware.commit(
    'wrongbook',
    envelope('wrongbook', 0, []),
    () => envelope('wrongbook', 1, [original]),
    context('wrongbook.add'),
  );
  middleware.commit(
    'wrongbook',
    envelope('wrongbook', 1, [original]),
    () => envelope('wrongbook', 2, [], '2026-12-02T02:00:02.000Z'),
    context('data.remove'),
  );
  const changed = { ...original, note: 'after' };
  middleware.commit(
    'wrongbook',
    envelope('wrongbook', 2, [original]),
    () => envelope('wrongbook', 3, [changed], '2026-12-02T02:00:03.000Z'),
    context('wrongbook.update'),
  );
  middleware.commit(
    'wrongbook',
    envelope('wrongbook', 3, []),
    () => envelope('wrongbook', 4, [original], '2026-12-02T02:00:04.000Z'),
    context('data.undo'),
  );

  const events = store.readEvents().events;
  assert.deepEqual(
    events.map((event) => event.op),
    ['add', 'remove', 'update', 'restore'],
  );
  for (const [index, event] of events.entries()) {
    assert.equal(event.id, `ev-000001-${String(index + 1).padStart(6, '0')}`);
    assert.equal(event.kind, 'wrongbook');
    assert.equal(event.entryId, original.id);
    assert.equal(event.lecture, 'l3');
    assert.equal(event.blockId, 'l3-ex-2');
    assert.equal(event.label, '例3.2');
    assert.equal(event.source, 'tool');
    assert.equal(event.traceId, 'nx01-trace');
    assert.equal(event.revision, index + 1);
    assert.equal(
      event.at,
      ['2026-12-02T02:00:00.000Z', '2026-12-02T02:00:02.000Z', '2026-12-02T02:00:03.000Z', '2026-12-02T02:00:04.000Z'][
        index
      ],
    );
    assert.equal(typeof event.summary, 'string');
    assert.ok(event.summary.length > 0 && event.summary.length <= 200);
    const checked = validateOperationValue(timelineSchema, event, '$.event', false);
    assert.equal(checked.ok, true, checked.errors.join('\n'));
    if (event.snapshot) {
      assert.ok(Buffer.byteLength(JSON.stringify(event.snapshot), 'utf8') <= TIMELINE_CAPACITY.snapshotMaxBytes);
    }
  }
  assert.deepEqual(events[0].snapshot, original);
  assert.deepEqual(events[1].snapshot, original);
  assert.deepEqual(events[2].changes, [{ field: 'note', before: 'note', after: 'after' }]);
  assert.equal(events[2].snapshot, undefined);
  assert.deepEqual(events[3].snapshot, original);

  const huge = wrongbook('高'.repeat(5000));
  middleware.commit(
    'wrongbook',
    envelope('wrongbook', 4, []),
    () => envelope('wrongbook', 5, [huge], '2026-12-02T02:00:05.000Z'),
    context('wrongbook.add'),
  );
  const truncated = store.readEvents().events.at(-1);
  assert.equal(truncated.snapshotTruncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(truncated.snapshot), 'utf8') <= 2048);
  assert.equal(truncated.snapshot.id, original.id);
});

test('NX-01⑤ progress 同讲 600000ms 内只留一条，跨讲立即记录', async (t) => {
  const { TimelineStore, TimelineWriteMiddleware } = await timelineModule();
  const store = new TimelineStore(fixture(t, 'mlp-nx01-progress-'));
  const middleware = new TimelineWriteMiddleware(store, { kindOps: KIND_OPS });
  const commits = [
    ['l3', 1, '2026-12-02T03:00:00.000Z', 0.1],
    ['l3', 2, '2026-12-02T03:01:00.000Z', 0.2],
    ['l4', 3, '2026-12-02T03:02:00.000Z', 0.3],
    ['l3', 4, '2026-12-02T03:03:00.000Z', 0.4],
    ['l3', 5, '2026-12-02T03:11:00.000Z', 0.5],
  ];
  for (const [lecture, revision, at, ratio] of commits) {
    const before = progressEnvelope(lecture, revision - 1, at, Math.max(0, ratio - 0.1));
    const after = progressEnvelope(lecture, revision, at, ratio);
    middleware.commit('progress', before, () => after, context('progress.set'));
  }
  const events = store.readEvents().events;
  assert.deepEqual(
    events.map((event) => [event.entryId, event.at]),
    [
      ['l3', '2026-12-02T03:00:00.000Z'],
      ['l4', '2026-12-02T03:02:00.000Z'],
      ['l3', '2026-12-02T03:11:00.000Z'],
    ],
  );
  assert.ok(events.every((event) => event.kind === 'progress' && event.op === 'update' && event.revision > 0));
});

test('NX-01 容量常量与 32 段保留：4MiB/5000/32/600000ms/64×200', async (t) => {
  const { TimelineStore, TIMELINE_CAPACITY } = await timelineModule();
  assert.deepEqual(
    { ...TIMELINE_CAPACITY },
    {
      maxEventsPerSegment: 5000,
      maxSegmentBytes: 4 * 1024 * 1024,
      retainedSegments: 32,
      progressThrottleMs: 600000,
      snapshotMaxBytes: 2048,
      collectionMaxEntries: 64,
      collectionMaxItems: 200,
    },
  );
  const sidecarDir = fixture(t, 'mlp-nx01-retention-');
  const dir = path.join(sidecarDir, 'timeline');
  fs.mkdirSync(dir, { recursive: true });
  for (let segment = 1; segment <= 33; segment += 1) {
    const event = {
      id: `ev-${String(segment).padStart(6, '0')}-000001`,
      at: ISO,
      kind: 'progress',
      op: 'update',
      entryId: 'l1',
      summary: `segment ${segment}`,
      source: 'service',
      revision: segment,
    };
    fs.writeFileSync(
      path.join(dir, `timeline-${String(segment).padStart(6, '0')}.jsonl`),
      JSON.stringify(event) + '\n',
    );
  }
  fs.writeFileSync(path.join(dir, 'timeline-current.jsonl'), '');
  const store = new TimelineStore(sidecarDir);
  store.append([
    {
      at: '2026-12-02T04:00:00.000Z',
      kind: 'progress',
      op: 'update',
      entryId: 'l34',
      summary: 'current',
      source: 'service',
      revision: 34,
    },
  ]);
  const sealed = fs
    .readdirSync(dir)
    .filter((name) => /^timeline-\d{6}\.jsonl$/.test(name))
    .sort();
  assert.equal(sealed.length, 32);
  assert.equal(sealed[0], 'timeline-000002.jsonl');
  assert.equal(sealed.at(-1), 'timeline-000033.jsonl');
  assert.equal(store.readEvents().events.at(-1).id, 'ev-000034-000001');
});
