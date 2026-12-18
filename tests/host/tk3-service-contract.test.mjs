/* TK-3（①契约验证）＋TK-11（测生产方法本身）：Host service 与 phase2/phase3 handler 的读写契约。
 *
 * 口径（REVIEW-TASKS TK-3 验收② / TK-11 验收第二步 / FIX-PLAN §3.1）：
 *   测的是**生产方法本身**——`Object.create(MathLectureService.prototype)` 挂临时目录的真实 `Store`，
 *   再照构造函数（index.js:1114-1118）建 bus 并派发；因此 handler 里「同步读法」与 service 的
 *   `async readSidecar` / 无 `readIndex` / 无 `readContent` 一旦错配，用例必须红。
 *
 * 变异判据（REVIEW-VERIFY TK-3②）：把 `store.readSidecar` 改成返回 Promise（即生产 `readSidecar`
 *   的 async 形态漏进 handler 的直调读点），本文件用例必须红。已实测：修前（handler 走
 *   `service.readSidecar` 的 async 形态）全部用例红；修后（handler 直调 `service.store.read*`）转绿。
 *
 * 数据安全：本文件所有落盘一律指向 `tests/.tmp/tk3-contract/`，**不读不写真实 data/sidecar**。
 * `sidecarDir` 取夹具目录内的 `data/sidecar`，与真实 `data/` 无关。
 *
 * `expectedRevision` 一律传 `{kind, revision}` 对象（裸数字会被 store.mjs:867 的必填校验拒写）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MathLectureService, DigestCache, LectureFileCache } from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from './store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('tk3-contract');
const NOW = '2026-12-01T00:00:00.000Z';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

/* 建一份最小但真实的项目目录：out/data/manifest.json + src/content/<key>/content.json。
 * sidecar 由测试自己按需播种（store.writeSidecar 走生产校验路径）。 */
function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  const lectures = ['l1', 'l2', 'l3'];
  const index = {
    generatedAt: NOW,
    chapters: [{ id: 'c1', title: '第一章 极限与连续' }],
    lectures: lectures.map((key, position) => ({
      key,
      number: position + 1,
      title: `讲次${position + 1}`,
      chapterId: 'c1',
      outputFile: `lecture-${key}.html`,
    })),
  };
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), index);
  for (const key of lectures) {
    writeJson(path.join(FIXTURE_ROOT, 'src', 'content', key, 'content.json'), {
      key,
      blocks: [
        {
          id: `${key}-card-1`,
          type: 'card',
          parent: null,
          order: 0,
          anchor: `${key}-card-1`,
          title: 'Alpha title',
          content: [{ k: 'html', html: '<p>正文 $x^2$ 与 $$y=ax+b$$</p>' }],
        },
        {
          id: `${key}-ex-1`,
          type: 'example',
          parent: `${key}-card-1`,
          order: 1,
          anchor: `ex-${key}-1`,
          label: '例1.1',
          content: [],
        },
      ],
    });
  }
  return FIXTURE_ROOT;
}

/* 生产形态的 service：真实原型方法 + 真实 Store + 真实 bus（照构造函数 index.js:1114-1118 装配）。
 * 刻意**不**伪造 `readIndex` / `readContent` / 同步 `readSidecar`——handler 若按同步读法直取
 * `service.readSidecar(kind).entries`，拿到的就是 Promise，用例即红。 */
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
  /* editOpSchema 与构造函数同一条单源（index.js:1113 由 store 的 EDIT_OP_SCHEMA 供值） */
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  return { service, store };
}

/* 契约断言：service 面只暴露异步 readSidecar / writeSidecar，没有同步读门面。 */
test('TK-3② 契约形态：生产 service 只有 async readSidecar/writeSidecar，无 readIndex/readContent（不得被伪造）', () => {
  seedProject();
  const { service } = makeService();
  assert.equal(typeof service.readSidecar, 'function', 'readSidecar 是生产原型方法');
  assert.equal(service.readSidecar.constructor.name, 'AsyncFunction', '生产 readSidecar 是 async（返回 Promise）');
  assert.equal(typeof service.writeSidecar, 'function', 'writeSidecar 是生产原型方法');
  assert.equal(service.readIndex, undefined, '生产 service 没有 readIndex（handler 不得调它）');
  assert.equal(service.readContent, undefined, '生产 service 没有 readContent（handler 不得调它）');
  /* store 侧三个读点都是同步的——handler 直调它们才成立 */
  assert.equal(service.store.readSidecar.constructor.name, 'Function', 'store.readSidecar 是同步方法');
  assert.equal(service.store.readIndex.constructor.name, 'Function', 'store.readIndex 是同步方法');
  assert.equal(service.store.readContent.constructor.name, 'Function', 'store.readContent 是同步方法');
  service.intentQueue.dispose();
});

test('TK-3② 读契约：六个读操作不再抛 internal，revision 是数字、items 读到真实条目', async () => {
  seedProject();
  const { service, store } = makeService();
  /* 播种走生产写入路径（store.writeSidecar），回读确认真的在盘上 */
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-1',
          lecture: 'l1',
          blockId: 'l1-card-1',
          quote: '旧标记',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  assert.equal(store.readSidecar('marks').entries.length, 1, '种子真的落盘');

  const dispatch = (op, params = {}) =>
    service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'rpc', traceId: 'tk3' } });

  /* 修前：query.blocks / state.snapshot / meta.health / stats.overview 抛 internal（readIndex is not a function） */
  const blocks = await dispatch('query.blocks', { lecture: 'l1', limit: 10 });
  assert.equal(blocks.ok, true, JSON.stringify(blocks.error));
  assert.equal(blocks.data.total >= 1, true, 'query.blocks 读到真实块');

  const snapshot = await dispatch('state.snapshot', {
    include: ['wrongbook', 'marks', 'bookmarks', 'progress', 'catalog'],
    dueLimit: 5,
  });
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  assert.equal(snapshot.data.marks.total, 1, 'state.snapshot 读到真实标记数');
  assert.equal(typeof snapshot.data.marks.revision, 'number', 'marks.revision 是数字（修前是 undefined）');
  assert.equal(snapshot.data.catalog.lectureCount, 3, 'catalog 走 store.readIndex');

  const health = await dispatch('meta.health', { include: ['index', 'cache'] });
  assert.equal(health.ok, true, JSON.stringify(health.error));
  assert.equal(health.data.index.lectures, 3, 'meta.health 走 store.readIndex');

  const stats = await dispatch('stats.overview', { include: ['counts', 'coverage'] });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  assert.equal(stats.data.coverage.lecturesTotal, 3, 'stats.overview 走 store.readIndex');

  /* 修前：drag.apply / math.get 抛 internal（readContent is not a function） */
  const math = await dispatch('math.get', { lecture: 'l1', blockId: 'l1-card-1' });
  assert.equal(math.ok, true, JSON.stringify(math.error));
  assert.equal(math.data.math.length, 2, 'math.get 走 store.readContent 抽到两个公式');

  /* expectedRevision 走信封顶层（input schema 是 additionalProperties:false，不能塞进 params） */
  const drag = await service.bus.dispatch({
    v: 1,
    op: 'drag.apply',
    params: { lecture: 'l1', moves: [{ blockId: 'l1-ex-1', parent: 'l1-card-1', order: 1 }] },
    ctx: { caller: 'rpc', traceId: 'tk3' },
    expectedRevision: { kind: 'drag-overlay', revision: 0 },
  });
  assert.equal(drag.ok, true, JSON.stringify(drag.error));
  assert.equal(drag.data.applied, 1);

  /* 修前：四条查询的 revision 是 undefined、items 恒为 0（读点拿到 Promise） */
  for (const [op, kind] of [
    ['query.marks', 'marks'],
    ['query.bookmarks', 'bookmarks'],
    ['query.wrongbook', 'wrongbook'],
    ['query.progress', 'progress'],
  ]) {
    const result = await dispatch(op, { limit: 5 });
    assert.equal(result.ok, true, `${op}: ${JSON.stringify(result.error)}`);
    assert.equal(typeof result.data.revision, 'number', `${op}.revision 必须是数字（修前 undefined）`);
    if (kind === 'marks') {
      assert.equal(result.data.items.length, 1, 'query.marks 读到真实条目（修前恒为 0）');
      assert.equal(result.data.items[0].id, 'mk-1');
    }
  }

  /* 修前：edit.list / drag.list / data.removeWhere 的 revision 是 undefined */
  const editList = await dispatch('edit.list', { lecture: 'l1' });
  assert.equal(editList.ok, true, JSON.stringify(editList.error));
  assert.equal(typeof editList.data.revision, 'number', 'edit.list.revision 必须是数字');
  const dragList = await dispatch('drag.list', { lecture: 'l1' });
  assert.equal(dragList.ok, true, JSON.stringify(dragList.error));
  assert.equal(typeof dragList.data.revision, 'number', 'drag.list.revision 必须是数字');
  const removeWhere = await dispatch('data.removeWhere', {
    kind: 'marks',
    filter: { lecture: 'l1' },
    acknowledge: true,
  });
  assert.equal(removeWhere.ok, true, JSON.stringify(removeWhere.error));
  assert.equal(typeof removeWhere.data.revision, 'number', 'data.removeWhere.revision 必须是数字');

  service.intentQueue.dispose();
});

/* 写契约：写入保持 await service.writeSidecar；expectedRevision 缺省时以刚读到的 revision 落地。 */
test('TK-3② 写契约：单步写操作经生产 writeSidecar 落盘，revision 递增且盘上真有一条', async () => {
  seedProject();
  const { service, store } = makeService();
  const result = await service.bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l1', blockId: 'l1-card-1', quote: '正文', color: 'green' },
    ctx: { caller: 'rpc', traceId: 'tk3' },
  });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.created, true);
  assert.equal(typeof result.data.revision, 'number', 'revision 必须是数字');
  assert.equal(result.data.revision, 1, '首写 revision=1（以刚读到的 0 作乐观并发版本）');
  /* 断言真实落盘行，不只信返回值 */
  const onDisk = JSON.parse(fs.readFileSync(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'marks.json'), 'utf8'));
  assert.equal(onDisk.entries.length, 1, '盘上真有一条 marks');
  assert.equal(onDisk.revision, 1);
  assert.equal(onDisk.kind, 'marks');
  assert.equal(store.readSidecar('marks').entries[0].quote, '正文', 'ST-53：quote 取块正文真实片段');
  service.intentQueue.dispose();
});

/* 护栏：读点若返回 thenable，两个 writeEnvelope 与 data.removeWhere 必须抛 internal，不得静默覆写。 */
test('TK-3② thenable 护栏：store.readSidecar 返回 Promise 时写信封抛 internal，不落盘', async () => {
  seedProject();
  const { service, store } = makeService();
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-1',
          lecture: 'l1',
          blockId: 'l1-card-1',
          quote: '旧标记',
          prefix: '',
          suffix: '',
          color: 'green',
          note: '',
          createdAt: NOW,
        },
      ],
    }),
    0,
  );
  const before = fs.readFileSync(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'marks.json'), 'utf8');

  /* 变异：把同步的 store.readSidecar 换成返回 Promise 的形态 */
  const original = store.readSidecar;
  store.readSidecar = function readSidecarAsync(kind) {
    return Promise.resolve(original.call(store, kind));
  };
  try {
    /* phase2 的 writeEnvelope：经 data.batch 同 kind 路径触达（该路径不预读，直进写信封） */
    const batch = await service.bus.dispatch({
      v: 1,
      op: 'data.batch',
      params: {
        steps: [{ op: 'data.remove', params: { kind: 'marks', ids: ['mk-1'], acknowledge: true } }],
        stopOnError: true,
      },
      ctx: { caller: 'rpc', traceId: 'tk3' },
      expectedRevision: { kind: 'marks', revision: 1 },
    });
    assert.equal(batch.ok, false, 'phase2 writeEnvelope 的 thenable 读点必须被护栏拦下');
    assert.equal(batch.error.reason, 'internal', `期望 internal，实际 ${batch.error.reason}`);

    /* phase2 的 data.removeWhere：自带一道护栏读点 */
    const removeWhere = await service.bus.dispatch({
      v: 1,
      op: 'data.removeWhere',
      params: { kind: 'marks', filter: { lecture: 'l1' }, acknowledge: true },
      ctx: { caller: 'rpc', traceId: 'tk3' },
      expectedRevision: { kind: 'marks', revision: 1 },
    });
    assert.equal(removeWhere.ok, false, 'data.removeWhere 的 thenable 读点必须被护栏拦下');
    assert.equal(removeWhere.error.reason, 'internal', `期望 internal，实际 ${removeWhere.error.reason}`);

    /* phase3 的 writeEnvelope（经 marks.add 触达；edit.apply / edit.undo 共用同一封信封） */
    const add = await service.bus.dispatch({
      v: 1,
      op: 'marks.add',
      params: { lecture: 'l1', blockId: 'l1-card-1', quote: '护栏测试', color: 'green' },
      ctx: { caller: 'rpc', traceId: 'tk3' },
      expectedRevision: { kind: 'marks', revision: 1 },
    });
    assert.equal(add.ok, false, 'phase3 writeEnvelope 的 thenable 读点必须被护栏拦下');
    assert.equal(add.error.reason, 'internal', `期望 internal，实际 ${add.error.reason}`);

    /* data.remove 自带的预读点没有护栏：Promise 上取 .entries 得 undefined，
     * 先落 not-found（不写盘）。断言它同样不得造成数据丢失。 */
    const remove = await service.bus.dispatch({
      v: 1,
      op: 'data.remove',
      params: { kind: 'marks', ids: ['mk-1'], acknowledge: true },
      ctx: { caller: 'rpc', traceId: 'tk3' },
      expectedRevision: { kind: 'marks', revision: 1 },
    });
    assert.equal(remove.ok, false, 'thenable 预读点不得放行写入');
  } finally {
    store.readSidecar = original;
  }

  const after = fs.readFileSync(path.join(FIXTURE_ROOT, 'data', 'sidecar', 'marks.json'), 'utf8');
  assert.equal(after, before, '护栏拦下后盘上内容逐字不变（不得静默覆写）');
  service.intentQueue.dispose();
});
