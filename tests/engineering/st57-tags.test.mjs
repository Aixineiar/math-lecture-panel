/* ST-57 3a（W22 第三波 / D58）：tags.upsert / tags.detach / tags.rename / tags.delete / query.tags
 * 五条 handler 从 skeleton 换成真实实现。
 *
 * 修前（基线 aea1071，phase3-handlers.mjs:727-731）：五条一律 capability-unsupported，
 * 本文件所有「真实行为」断言全红；修后全绿（红绿证据见 evidence-w22c-tags/）。
 *
 * 覆盖：upsert 新建 / merge / replace 三态；detach 单 target 与 all；
 * rename 正常 / newName 已存在 reject 冲突 / mergePolicy=merge 合并；
 * delete 无 acknowledge 拒绝 / 有 acknowledge 删除；query 分页与按 lecture 过滤。
 *
 * 数据安全：夹具写 tests/.tmp 下 st57-tags 唯一目录（.gitignore 已忽略），不读写真实 data/sidecar。
 * 注：tags kind 已在 NX-01 注册（store.mjs SIDECAR_KINDS 与 sidecar.schema.json tagEntry 同值），
 * 本任务不扩 kind、不改 store/schema，仅验证 handler 读写与校验。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MathLectureService,
  DigestCache,
  LectureFileCache,
  createNxHandlers,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from '../host/store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('st57-tags');
const NOW = '2026-12-10T00:00:00.000Z';
const TAG_ID_RE = /^tg-[0-9]{13}-[0-9]{3}$/;

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: [{ id: 'ch1', title: '第一章 极限与连续' }],
    lectures: ['l1', 'l2', 'l3'].map((key, index) => ({
      key,
      number: index + 1,
      title: `第${index + 1}讲`,
      chapterId: 'ch1',
      sourceFile: `第${index + 1}讲.html`,
      outputFile: `lecture-${key}.html`,
      blockCount: 1,
      exampleCount: 0,
    })),
  });
}

/* 生产形态 service（与 st53/tk7 同构）：真实原型方法 + 真实 Store + 真注册表 bus。 */
function makeService() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: FIXTURE_ROOT,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  };
  service.store = store;
  service.logger = { error() {} };
  service.digestCache = new DigestCache();
  service.lectureFileCache = new LectureFileCache();
  service.chapters = [];
  service.intentQueue = new IntentQueue();
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  return { service, store };
}

function setup() {
  seedProject();
  return makeService();
}

function dispatch(service, op, params, extra = {}) {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'st57' }, ...extra });
}

const targetKey = (target) => `${target.lecture}\u0000${target.blockId || ''}`;

test('ST-57 upsert 新建：id 模式 tg-13位时间戳-3位序号，targets 去重并补 addedAt', async () => {
  const { service, store } = setup();
  try {
    const result = await dispatch(service, 'tags.upsert', {
      name: '重点',
      color: 'amber',
      note: '考前必看',
      targets: [{ lecture: 'l1' }, { lecture: 'l1', blockId: 'l1-ex-1' }, { lecture: 'l1', blockId: 'l1-ex-1' }],
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.data.created, true);
    assert.equal(result.data.revision, 1, '首个 tags 条目 revision 0→1');
    const entry = result.data.entry;
    assert.match(entry.id, TAG_ID_RE);
    assert.equal(entry.name, '重点');
    assert.equal(entry.color, 'amber');
    assert.equal(entry.note, '考前必看');
    assert.ok(!Number.isNaN(Date.parse(entry.createdAt)));
    assert.equal(entry.targets.length, 2, '同一 lecture/blockId 只保留一项');
    assert.deepEqual(
      entry.targets.map((t) => [t.lecture, t.blockId ?? null]),
      [
        ['l1', null],
        ['l1', 'l1-ex-1'],
      ],
    );
    for (const target of entry.targets) assert.ok(!Number.isNaN(Date.parse(target.addedAt)));
    const stored = store.readSidecar('tags');
    assert.equal(stored.entries.length, 1);
    assert.equal(stored.revision, 1);
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 upsert merge（默认）：保留已有 targets 的 addedAt，新 target 追加，color/note 不因缺省被清空', async () => {
  const { service, store } = setup();
  try {
    const first = await dispatch(service, 'tags.upsert', {
      name: '重点',
      color: 'amber',
      note: '原备注',
      targets: [{ lecture: 'l1' }],
    });
    assert.equal(first.ok, true, JSON.stringify(first.error));
    const firstEntry = first.data.entry;

    const merged = await dispatch(service, 'tags.upsert', {
      name: '重点',
      targets: [{ lecture: 'l1' }, { lecture: 'l2', blockId: 'l2-ex-1' }],
    });
    assert.equal(merged.ok, true, JSON.stringify(merged.error));
    assert.equal(merged.data.created, false);
    assert.equal(merged.data.revision, 2);
    assert.equal(merged.data.entry.id, firstEntry.id, '同名合并不新建条目');
    assert.equal(merged.data.entry.targets.length, 2);
    assert.equal(merged.data.entry.targets[0].addedAt, firstEntry.targets[0].addedAt, '已有 target 保留 addedAt');
    assert.equal(merged.data.entry.targets[1].blockId, 'l2-ex-1');
    assert.equal(merged.data.entry.color, 'amber', '未传 color 时保留原色');
    assert.equal(merged.data.entry.note, '原备注', '未传 note 时保留原备注');
    assert.equal(store.readSidecar('tags').entries.length, 1);
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 upsert replace：targets 整组替换，旧讲次不再保留', async () => {
  const { service, store } = setup();
  try {
    const first = await dispatch(service, 'tags.upsert', {
      name: '重点',
      targets: [{ lecture: 'l1' }, { lecture: 'l2' }],
    });
    assert.equal(first.ok, true, JSON.stringify(first.error));

    const replaced = await dispatch(service, 'tags.upsert', {
      name: '重点',
      mode: 'replace',
      targets: [{ lecture: 'l3', blockId: 'l3-ex-1' }],
    });
    assert.equal(replaced.ok, true, JSON.stringify(replaced.error));
    assert.equal(replaced.data.created, false);
    assert.equal(replaced.data.revision, 2);
    assert.equal(replaced.data.entry.id, first.data.entry.id);
    assert.deepEqual(
      replaced.data.entry.targets.map((t) => [t.lecture, t.blockId]),
      [['l3', 'l3-ex-1']],
    );
    assert.equal(store.readSidecar('tags').entries[0].targets.length, 1);
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 detach：单 target 删除，removed 计数与 revision 正确；tag 本体保留', async () => {
  const { service, store } = setup();
  try {
    const created = await dispatch(service, 'tags.upsert', {
      name: '重点',
      targets: [{ lecture: 'l1' }, { lecture: 'l2' }],
    });
    assert.equal(created.ok, true, JSON.stringify(created.error));

    const detached = await dispatch(service, 'tags.detach', { name: '重点', targets: [{ lecture: 'l2' }] });
    assert.equal(detached.ok, true, JSON.stringify(detached.error));
    assert.equal(detached.data.removed, 1);
    assert.equal(detached.data.revision, 2);
    assert.deepEqual(
      detached.data.entry.targets.map((t) => t.lecture),
      ['l1'],
    );
    assert.equal(store.readSidecar('tags').entries.length, 1, 'tag 本体保留');
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 detach all：清空 targets 但保留 tag；重复清空 removed=0 且不增 revision', async () => {
  const { service, store } = setup();
  try {
    const created = await dispatch(service, 'tags.upsert', {
      name: '重点',
      targets: [{ lecture: 'l1' }, { lecture: 'l2' }],
    });
    assert.equal(created.ok, true, JSON.stringify(created.error));

    const cleared = await dispatch(service, 'tags.detach', { name: '重点', all: true });
    assert.equal(cleared.ok, true, JSON.stringify(cleared.error));
    assert.equal(cleared.data.removed, 2);
    assert.equal(cleared.data.revision, 2);
    assert.deepEqual(cleared.data.entry.targets, []);
    assert.equal(store.readSidecar('tags').entries.length, 1);

    const again = await dispatch(service, 'tags.detach', { name: '重点', all: true });
    assert.equal(again.ok, true, JSON.stringify(again.error));
    assert.equal(again.data.removed, 0);
    assert.equal(again.data.revision, 2, '无变化不写盘');
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 detach / rename / delete：tag 不存在回 not-found', async () => {
  const { service } = setup();
  try {
    for (const [op, params] of [
      ['tags.detach', { name: '不存在', all: true }],
      ['tags.rename', { name: '不存在', newName: '新名' }],
      ['tags.delete', { name: '不存在', acknowledge: true }],
    ]) {
      const result = await dispatch(service, op, params);
      assert.equal(result.ok, false, op);
      assert.equal(result.error.reason, 'not-found', op);
    }
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 rename 正常：name→newName，merged:false，条目仍为一条', async () => {
  const { service, store } = setup();
  try {
    const created = await dispatch(service, 'tags.upsert', { name: '旧名', targets: [{ lecture: 'l1' }] });
    assert.equal(created.ok, true, JSON.stringify(created.error));
    const renamed = await dispatch(service, 'tags.rename', { name: '旧名', newName: '新名' });
    assert.equal(renamed.ok, true, JSON.stringify(renamed.error));
    assert.equal(renamed.data.merged, false);
    assert.equal(renamed.data.revision, 2);
    assert.equal(renamed.data.entry.name, '新名');
    assert.equal(renamed.data.entry.id, created.data.entry.id, '改名不换 id');
    const stored = store.readSidecar('tags');
    assert.deepEqual(
      stored.entries.map((e) => e.name),
      ['新名'],
    );
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 rename newName 已存在：默认 mergePolicy=reject 回 bad-request 且两条都不动', async () => {
  const { service, store } = setup();
  try {
    await dispatch(service, 'tags.upsert', { name: '甲', targets: [{ lecture: 'l1' }] });
    await dispatch(service, 'tags.upsert', { name: '乙', targets: [{ lecture: 'l2' }] });
    const before = store.readSidecar('tags');
    const rejected = await dispatch(service, 'tags.rename', { name: '甲', newName: '乙' });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.reason, 'bad-request');
    assert.equal(rejected.error.details.name, '甲');
    assert.equal(rejected.error.details.newName, '乙');
    const after = store.readSidecar('tags');
    assert.equal(after.revision, before.revision, '冲突不写盘');
    assert.deepEqual(
      after.entries.map((e) => e.name),
      ['甲', '乙'],
    );
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 rename mergePolicy=merge：targets 并入目标 tag，旧条目删除', async () => {
  const { service, store } = setup();
  try {
    const first = await dispatch(service, 'tags.upsert', { name: '甲', targets: [{ lecture: 'l1' }] });
    const second = await dispatch(service, 'tags.upsert', { name: '乙', targets: [{ lecture: 'l2' }] });
    assert.equal(first.ok, true, JSON.stringify(first.error));
    assert.equal(second.ok, true, JSON.stringify(second.error));

    const merged = await dispatch(service, 'tags.rename', { name: '甲', newName: '乙', mergePolicy: 'merge' });
    assert.equal(merged.ok, true, JSON.stringify(merged.error));
    assert.equal(merged.data.merged, true);
    assert.equal(merged.data.revision, 3);
    assert.equal(merged.data.entry.name, '乙');
    assert.equal(merged.data.entry.id, second.data.entry.id, '保留目标 tag 的 id');
    assert.deepEqual(
      merged.data.entry.targets.map((t) => t.lecture),
      ['l2', 'l1'],
    );
    const stored = store.readSidecar('tags');
    assert.deepEqual(
      stored.entries.map((e) => e.name),
      ['乙'],
    );
    assert.equal(stored.entries[0].targets.length, 2);
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 delete：无 acknowledge 回 confirmation-required，不写盘；有 acknowledge 删除整条', async () => {
  const { service, store } = setup();
  try {
    await dispatch(service, 'tags.upsert', { name: '重点', targets: [{ lecture: 'l1' }] });
    const before = store.readSidecar('tags');
    const denied = await dispatch(service, 'tags.delete', { name: '重点' });
    assert.equal(denied.ok, false, '无 acknowledge 必须拒绝');
    assert.equal(denied.error.reason, 'confirmation-required');
    const unchanged = store.readSidecar('tags');
    assert.equal(unchanged.entries.length, 1);
    assert.equal(unchanged.revision, before.revision);

    const removed = await dispatch(service, 'tags.delete', { name: '重点', acknowledge: true });
    assert.equal(removed.ok, true, JSON.stringify(removed.error));
    assert.equal(removed.data.removed, 1);
    assert.equal(removed.data.revision, 2);
    assert.equal(removed.data.entry.name, '重点');
    const after = store.readSidecar('tags');
    assert.deepEqual(after.entries, []);
    assert.equal(after.revision, 2);
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 query：按 name / lecture 过滤、offset/limit 分页与 truncated；items 为副本', async () => {
  const { service, store } = setup();
  try {
    const rows = [
      ['t1', 'l1'],
      ['t2', 'l1'],
      ['t3', 'l2'],
      ['t4', 'l1'],
      ['t5', 'l3'],
    ];
    for (const [name, lecture] of rows) {
      const result = await dispatch(service, 'tags.upsert', { name, targets: [{ lecture }] });
      assert.equal(result.ok, true, JSON.stringify(result.error));
    }
    store.readSidecar('tags');

    const byName = await dispatch(service, 'query.tags', { name: 't3' });
    assert.equal(byName.ok, true, JSON.stringify(byName.error));
    assert.equal(byName.data.total, 1);
    assert.deepEqual(
      byName.data.items.map((e) => e.name),
      ['t3'],
    );
    assert.equal(byName.data.offset, 0);
    assert.equal(byName.data.limit, 100);
    assert.equal(byName.data.truncated, false);

    const byLecture = await dispatch(service, 'query.tags', { lecture: 'l1' });
    assert.equal(byLecture.ok, true, JSON.stringify(byLecture.error));
    assert.equal(byLecture.data.total, 3);
    assert.deepEqual(
      byLecture.data.items.map((e) => e.name),
      ['t1', 't2', 't4'],
    );

    const page = await dispatch(service, 'query.tags', { lecture: 'l1', offset: 1, limit: 1 });
    assert.equal(page.ok, true, JSON.stringify(page.error));
    assert.deepEqual(
      page.data.items.map((e) => e.name),
      ['t2'],
    );
    assert.equal(page.data.total, 3);
    assert.equal(page.data.offset, 1);
    assert.equal(page.data.limit, 1);
    assert.equal(page.data.truncated, true, 'offset+limit < total');

    const tail = await dispatch(service, 'query.tags', { offset: 4, limit: 2 });
    assert.equal(tail.ok, true, JSON.stringify(tail.error));
    assert.equal(tail.data.total, 5);
    assert.deepEqual(
      tail.data.items.map((e) => e.name),
      ['t5'],
    );
    assert.equal(tail.data.truncated, false);

    /* 副本隔离：改查询结果不影响 store 内条目（handler 返回 clone）。 */
    page.data.items[0].name = '被改';
    assert.equal(store.readSidecar('tags').entries.find((e) => e.name === 't2').name, 't2');
  } finally {
    service.intentQueue.dispose();
  }
});

test('ST-57 upsert/query 组合：tag 目标唯一键同时区分讲次级与块级', async () => {
  const { service } = setup();
  try {
    const created = await dispatch(service, 'tags.upsert', {
      name: '层级',
      targets: [{ lecture: 'l1' }, { lecture: 'l1', blockId: 'l1-card-1' }],
    });
    assert.equal(created.ok, true, JSON.stringify(created.error));
    assert.equal(created.data.entry.targets.length, 2, '讲次级与块级是两条不同 target');
    const byLecture = await dispatch(service, 'query.tags', { lecture: 'l1' });
    assert.equal(byLecture.data.total, 1, '一个 tag 命中 lecture 只出一条');
    assert.equal(targetKey(created.data.entry.targets[0]), targetKey({ lecture: 'l1' }));
  } finally {
    service.intentQueue.dispose();
  }
});
