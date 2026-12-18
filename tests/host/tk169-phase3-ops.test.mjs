/* TK-169 S7 验收：AIAPI 阶段3 操作（66−39＝27 起，ST-57 3d 并入两条批量收判后 29 条）
 * 注册表＋dispatch＋host handler＋骨架口径。
 * 夹具（TK-11 第一步，桩形态对齐）：**包一个真实 Store 并暴露 `store` 字段**，不再手写同步
 * `readSidecar` / `readContent` / `readIndex`——手写同步桩正是 D7-#1 穿过 887 项绿测的原因
 * （handler 按同步读法取 `.entries`，桩永远给同步值）。service 面只留与生产同形的
 * `async readSidecar` / `async writeSidecar`，读点一律走 `service.store.*`。
 * 落盘指向系统临时目录，不写真实 data/sidecar、不写真实 out。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS, createMathLectureOperations } from '../../src/math/operations.mjs';
import { PHASE3_OPERATION_SPECS } from '../../src/math/phase3-operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';

const PHASE3_NAMES = [
  'query.tags',
  'marks.add',
  'marks.update',
  'bookmarks.upsert',
  'wrongbook.add',
  'wrongbook.grade',
  'wrongbook.update',
  'tags.upsert',
  'tags.detach',
  'tags.rename',
  'tags.delete',
  'progress.set',
  'edit.apply',
  'edit.undo',
  'edit.list',
  'drag.apply',
  'drag.list',
  'export.run',
  'export.print',
  'quiz.draw',
  'quiz.submit',
  'quiz.history',
  'stats.overview',
  'math.get',
  'math.copy',
  'math.zoom',
  'ai.collect',
  /* ST-57 3d（D61）：3b 的两条批量收判写操作并入主数组尾部（并入前 27 条 → 29 条）。 */
  'wrongbook.batchAdd',
  'wrongbook.batchGrade',
];

const tmpRoots = [];
after(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function makeService() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk169-'));
  tmpRoots.push(root);
  fs.mkdirSync(path.join(root, 'src', 'content', 'l3'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'src', 'content', 'l3', 'content.json'),
    JSON.stringify({
      key: 'l3',
      blocks: [
        {
          id: 'l3-card-1',
          type: 'card',
          parent: null,
          order: 0,
          anchor: 'l3-card-1',
          content: [{ k: 'html', html: '<p>正文 $x^2$ 与 $$y=ax+b$$</p>' }],
        },
        { id: 'l3-ex-2', type: 'example', parent: 'l3-card-1', order: 1, anchor: 'l3-ex-2', content: [] },
        { id: 'l3-note-1', type: 'note', parent: null, order: 2, anchor: 'l3-note-1', content: [] },
      ],
    }),
    'utf8',
  );
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    store,
    /* W23：export.run 走 service.config.projectDir/outDir（与生产 Service 同形）。 */
    config: { projectDir: root, outDir: 'out' },
    intentQueue: new IntentQueue(),
    editOpSchema: EDIT_OP_SCHEMA,
    /* 与生产 Service 同形：读点异步、写点异步；handler 的读一律直调 service.store.* */
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  return service;
}

function busFor(service) {
  const handlers = createPhase3Handlers(service, { intentQueue: service.intentQueue });
  return createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => (spec.legacy ? spec : { ...spec, handler: handlers[spec.name] })),
  );
}

test('S7 注册表：29 阶段3操作名单恰与 AIAPI 差额一致（并入两条批量收判），总账 82=业务77+内部5', () => {
  assert.deepEqual(PHASE3_OPERATION_SPECS.map((op) => op.name).sort(), [...PHASE3_NAMES].sort());
  assert.equal(PHASE3_OPERATION_SPECS.length, 29);
  /* NX-02（W11）：阶段3的 66 是全量注册表在 NX 波次前的快照；查询操作波补 9 条后为 75，
   * NX-05 补第十条 ui.result 后为 76；ST-57 3d 并入六条（阶段2 四条 + 阶段3 两条）后为 82。
   * 本断言只增演进，阶段3名单与内部 5 条断言逐字保留。 */
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82);
  const internal = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.internal)
    .map((op) => op.name)
    .sort();
  /* NX-02：§1.3 的内部操作 5→6，加的是 digest.renderCollection（与 digest.render 同级同管线、
   * 不进工具通道）。原 5 条逐字保留，只追加这一条。
   * ST-59（W22）：ai.collect 去掉 internal——它编在 math_lecture_ai 工具组里、模型可直接调，
   * internal 只该留给不进工具面的 digest.* / intent.* / state.report 六条。 */
  assert.deepEqual(internal, [
    'digest.chunk',
    'digest.render',
    'digest.renderCollection',
    'intent.ack',
    'intent.poll',
    'state.report',
  ]);
  /* ST-59（W22）：math.copy/math.zoom 去掉未编组的 tool 通道（工具面没有对应 action），rpc 保留。 */
  for (const name of ['math.copy', 'math.zoom']) {
    const op = ALL_MATH_LECTURE_OPERATION_SPECS.find((item) => item.name === name);
    assert.equal(op.channels.includes('tool'), false, `${name} 不再声明 tool 通道`);
    assert.equal(op.channels.includes('rpc'), true, `${name} 仍在 rpc 通道`);
  }
  const clientHome = PHASE3_OPERATION_SPECS.filter((op) => op.home === 'client')
    .map((op) => op.name)
    .sort();
  assert.deepEqual(clientHome, ['export.print', 'math.copy', 'math.zoom']);
});

test('ST-59（W22） meta.catalog：ai.collect 不再算内部操作，includeInternal 对它是空操作', async () => {
  const service = makeService();
  /* meta.catalog 是 phase2 handler、ai.collect 是 phase3 handler：两者同 bus 才看得出内部口径。 */
  const handlers = {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
  };
  const bus = createMathLectureOperations(service, handlers);
  service.bus = bus;
  const publicCatalog = await bus.dispatch({ v: 1, op: 'meta.catalog', params: {} });
  assert.equal(publicCatalog.ok, true, JSON.stringify(publicCatalog.error));
  assert.ok(
    publicCatalog.data.ops.some((op) => op.name === 'ai.collect'),
    '默认目录（includeInternal:false）列出 ai.collect：它编在 math_lecture_ai 工具组里，不是内部操作',
  );
  const withInternal = await bus.dispatch({ v: 1, op: 'meta.catalog', params: { includeInternal: true } });
  const diff = withInternal.data.ops
    .filter((op) => !publicCatalog.data.ops.some((visible) => visible.name === op.name))
    .map((op) => op.name);
  assert.deepEqual(
    diff.filter((name) => name === 'ai.collect'),
    [],
    'includeInternal 开关的差集不再含 ai.collect',
  );
  assert.ok(diff.includes('intent.poll'), '差集仍含真正的内部操作（intent.poll），internal 口径没有整片失效');
});

test('S7 marks.add：新增＋quote 判重幂等；marks.update 同值不增 revision', async () => {
  const service = makeService();
  const bus = busFor(service);
  /* ST-53（D54）：marks.add 现在校验 quote 落在块文本里，这里取 l3-card-1 正文的真实片段
   * （夹具 html 为「正文 $x^2$ 与 $$y=ax+b$$」）。 */
  const first = await bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l3', blockId: 'l3-card-1', quote: '正文', color: 'green', note: 'n' },
  });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.created, true);
  assert.equal(first.data.entry.id.startsWith('mk-l3-'), true);
  assert.equal(first.data.revision, 1);
  const again = await bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l3', blockId: 'l3-card-1', quote: '正文' },
  });
  assert.equal(again.data.created, false);
  assert.equal(again.data.revision, 1, '判重不增 revision');
  const noop = await bus.dispatch({
    v: 1,
    op: 'marks.update',
    params: { id: first.data.entry.id, color: 'green', note: 'n' },
  });
  assert.equal(noop.data.revision, 1, '同值写入不增 revision');
  const changed = await bus.dispatch({
    v: 1,
    op: 'marks.update',
    params: { id: first.data.entry.id, color: 'amber', note: 'm' },
  });
  assert.equal(changed.data.entry.color, 'amber');
  assert.equal(changed.data.revision, 2);
  const missing = await bus.dispatch({ v: 1, op: 'marks.update', params: { id: 'mk-x', note: 'x' } });
  assert.equal(missing.error.reason, 'not-found');
});

test('S7 bookmarks.upsert / wrongbook.add+grade+update / progress.set 全链', async () => {
  const bus = busFor(makeService());
  const bm = await bus.dispatch({
    v: 1,
    op: 'bookmarks.upsert',
    params: { lecture: 'l3', blockId: 'l3-card-1', note: '二刷' },
  });
  assert.equal(bm.data.entry.id, 'bm-l3-l3-card-1');
  assert.equal(bm.data.created, true);
  const bm2 = await bus.dispatch({
    v: 1,
    op: 'bookmarks.upsert',
    params: { lecture: 'l3', blockId: 'l3-card-1', note: '二刷' },
  });
  assert.equal(bm2.data.created, false);
  assert.equal(bm2.data.revision, 1, '同值不增 revision');

  const wb = await bus.dispatch({
    v: 1,
    op: 'wrongbook.add',
    params: { lecture: 'l3', blockId: 'l3-ex-2', difficulty: 'hard' },
  });
  assert.equal(wb.data.entry.id, 'wb-l3-l3-ex-2');
  assert.equal(wb.data.entry.review.stage, 0);
  const grade = await bus.dispatch({ v: 1, op: 'wrongbook.grade', params: { id: 'wb-l3-l3-ex-2', result: 'correct' } });
  assert.equal(grade.data.entry.review.stage, 1);
  const gradeWrong = await bus.dispatch({
    v: 1,
    op: 'wrongbook.grade',
    params: { id: 'wb-l3-l3-ex-2', result: 'wrong' },
  });
  assert.equal(gradeWrong.data.entry.review.stage, 0);
  assert.equal(gradeWrong.data.entry.review.lapses, 1);
  const upd = await bus.dispatch({ v: 1, op: 'wrongbook.update', params: { id: 'wb-l3-l3-ex-2', mastered: true } });
  assert.equal(upd.data.entry.mastered, true);

  const pg = await bus.dispatch({
    v: 1,
    op: 'progress.set',
    params: { lecture: 'l3', blockId: 'l3-card-1', scrollRatio: 0.5 },
  });
  assert.equal(pg.data.entry.scrollRatio, 0.5);
  const pg2 = await bus.dispatch({
    v: 1,
    op: 'progress.set',
    params: { lecture: 'l3', blockId: 'l3-card-1', scrollRatio: 0.5 },
  });
  assert.equal(pg2.data.revision, pg.data.revision, '同值不增 revision');
});

test('S7 edit.apply：EDIT_OP_SCHEMA 校验＋opId 判重＋edit.undo 栈＋edit.list', async () => {
  const bus = busFor(makeService());
  const bad = await bus.dispatch({
    v: 1,
    op: 'edit.apply',
    params: {
      lecture: 'l3',
      op: { opId: 'e1', lecture: 'l3', op: 'update-block', at: '2026-12-01T00:00:00Z', rogue: true },
    },
  });
  assert.equal(bad.error.reason, 'invalid-entry', '额外键被契约拒绝');
  const op = {
    opId: 'e1',
    lecture: 'l3',
    op: 'update-block',
    at: '2026-12-01T00:00:00Z',
    blockId: 'l3-card-1',
    update: { title: '新标题' },
    /* inverse 是 $ref 回 op 自身的完整 op：真实 Store 的 edit-overlay 校验器会解析 $ref，
     * 缺 opId/lecture/at 即判非法。手写桩不校验，正是它掩盖了这条契约。 */
    inverse: {
      opId: 'e1-inverse',
      lecture: 'l3',
      op: 'update-block',
      at: '2026-12-01T00:00:00Z',
      blockId: 'l3-card-1',
      update: { title: '旧标题' },
    },
  };
  const applied = await bus.dispatch({ v: 1, op: 'edit.apply', params: { lecture: 'l3', op } });
  assert.equal(applied.ok, true, JSON.stringify(applied.error));
  assert.equal(applied.data.opId, 'e1');
  assert.deepEqual(applied.data.affectedBlocks, ['l3-card-1']);
  const dup = await bus.dispatch({ v: 1, op: 'edit.apply', params: { lecture: 'l3', op } });
  assert.equal(dup.data.redoCleared, false, 'opId 判重不重写');
  const undo = await bus.dispatch({ v: 1, op: 'edit.undo', params: { lecture: 'l3', direction: 'undo', steps: 1 } });
  assert.deepEqual(undo.data.applied, ['e1']);
  const list = await bus.dispatch({
    v: 1,
    op: 'edit.list',
    params: { lecture: 'l3', include: ['ops', 'stacks', 'preview'] },
  });
  assert.equal(list.data.ops.length, 0, 'undo 后 ops 移除');
  assert.equal(list.data.revision > 0, true);
});

test('S7 drag.apply：container 父级校验＋acyclic＋drag.list；空 moves 为 reset', async () => {
  const bus = busFor(makeService());
  const badParent = await bus.dispatch({
    v: 1,
    op: 'drag.apply',
    params: { lecture: 'l3', moves: [{ blockId: 'l3-ex-2', parent: 'l3-note-1', order: 0 }] },
  });
  assert.equal(badParent.error.reason, 'bad-request', 'note 非 container 父级拒绝');
  const missing = await bus.dispatch({
    v: 1,
    op: 'drag.apply',
    params: { lecture: 'l3', moves: [{ blockId: 'l3-nope', parent: null, order: 0 }] },
  });
  assert.equal(missing.error.reason, 'bad-request');
  const ok = await bus.dispatch({
    v: 1,
    op: 'drag.apply',
    params: { lecture: 'l3', moves: [{ blockId: 'l3-ex-2', parent: 'l3-card-1', order: 0 }] },
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.error));
  assert.deepEqual(ok.data.rules, { idInvariant: true, labelInvariant: true, acyclic: true, containerOnly: true });
  const list = await bus.dispatch({ v: 1, op: 'drag.list', params: { lecture: 'l3' } });
  assert.equal(list.data.lectures.length, 1);
  assert.equal(list.data.lectures[0].moves.length, 1);
});

test('S7 math.get：MATH_RE 单源抽取（行内/行间），mathIndex 越界 not-found', async () => {
  const bus = busFor(makeService());
  const got = await bus.dispatch({ v: 1, op: 'math.get', params: { lecture: 'l3', blockId: 'l3-card-1' } });
  assert.equal(got.ok, true, JSON.stringify(got.error));
  assert.equal(got.data.math.length, 2);
  assert.deepEqual(
    got.data.math.map((m) => m.display),
    [false, true],
  );
  assert.equal(got.data.math[0].latex, 'x^2');
  assert.equal(got.data.math[1].latex, 'y=ax+b');
  const outOfRange = await bus.dispatch({
    v: 1,
    op: 'math.get',
    params: { lecture: 'l3', blockId: 'l3-card-1', mathIndex: 9 },
  });
  assert.equal(outOfRange.error.reason, 'not-found');
  const noBlock = await bus.dispatch({ v: 1, op: 'math.get', params: { lecture: 'l3', blockId: 'l3-none' } });
  assert.equal(noBlock.error.reason, 'not-found');
});

/* ST-57 3a（D58/D-123）：tags 五项已成真实 handler（用例见 tests/engineering/st57-tags.test.mjs）；
 * ST-57 3b（D59）：quiz 三项已成真实 handler；W23（D62）：export.run 也接真实 handler，
 * 本用例的 skeleton 名单已清空——改判「不再是骨架且行为可跑」。 */
test('S7 stats.overview / ai.collect 聚合既有 kind；export.run 已无骨架 op', async () => {
  const bus = busFor(makeService());
  const st = await bus.dispatch({ v: 1, op: 'stats.overview', params: {} });
  assert.equal(st.ok, true, JSON.stringify(st.error));
  assert.equal(st.data.counts.tags.total, 0);
  const ac = await bus.dispatch({ v: 1, op: 'ai.collect', params: { include: ['wrongbook', 'marks'] } });
  assert.equal(ac.ok, true);
  assert.deepEqual(ac.data.items, []);
  assert.equal(ac.data.truncated, false);
  /* 真实 handler 已接管：本夹具没有 out/lectures/l3.html，故回 not-found 而非能力缺席。 */
  const run = await bus.dispatch({
    v: 1,
    op: 'export.run',
    params: { lecture: 'l3', include: ['edit-overlay'], acknowledge: true },
    ctx: { caller: 'tool' },
  });
  assert.equal(run.ok, false);
  assert.notEqual(run.error.reason, 'capability-unsupported', 'export.run 不再走骨架');
  assert.equal(run.error.reason, 'not-found', '真实 handler 已接管（夹具无讲义产物）');
});

test('S7 client-home：无面板消费者时意图代理回 client-unavailable（既有 UI 消费口径）', async () => {
  const service = makeService();
  const bus = busFor(service);
  const result = await bus.dispatch({
    v: 1,
    op: 'math.copy',
    params: { lecture: 'l3', blockId: 'l3-card-1', mathIndex: 0 },
    /* ST-59（W22）：math.copy 去掉未编组的 tool 通道后，caller:'tool' 会在总线校验层被判
     * channel-not-available；本用例要验的是「意图代理无消费者」，走 rpc 通道（面板 RPC 形状）。 */
    ctx: { caller: 'rpc' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'client-unavailable');
});

test('S7 破坏复证：未注册操作 op-unknown；参数缺省 bad-request（校验棘轮咬合）', async () => {
  const bus = busFor(makeService());
  const unknown = await bus.dispatch({ v: 1, op: 'math.nope', params: {} });
  assert.equal(unknown.error.reason, 'op-unknown');
  const invalid = await bus.dispatch({ v: 1, op: 'marks.add', params: { lecture: 'l3' } });
  assert.equal(invalid.error.reason, 'bad-request');
  const invalidColor = await bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l3', blockId: 'l3-card-1', quote: 'q', color: 'blue' },
  });
  assert.equal(invalidColor.error.reason, 'bad-request', 'color 枚举白名单');
});
