import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';
import { panelRemoteMethods } from '../../src/math/operations.mjs';
import { projectBrowserOperationSpecs } from '../../tools/dev/build-client.mjs';

const FROZEN_12 = [
  'listLectures',
  'readLecture',
  'readLectureFile',
  'readBlock',
  'query',
  'listExamples',
  'wrongbookSummary',
  'readSidecar',
  'writeSidecar',
  'recognizeFolder',
  'renderDigest',
  'renderDigestChunk',
];

test('TK-168/169/NX-02/NX-03/NX-05: 浏览器镜像来自权威注册表（82 条），旧12描述符前缀逐字、NX 十条与末挂全文依次追加', async () => {
  const { helpers } = await loadClientModule();
  /* 只增演进：66（阶段3快照）→ 75（NX-02 九条）→ 76（NX-05 补第十条 ui.result，
   * §2.6 表序最后一条；client 半操作只进浏览器注册表镜像，不进面板描述符表）→ 82
   * （ST-57 3d 并入 3a/3b 六条：content.segment/example、catalog.chapter、
   * wrongbook.due/batchAdd/batchGrade）。 */
  assert.equal(helpers.MATH_LECTURE_OPERATION_SPECS.length, 82);
  assert.deepEqual(helpers.MATH_LECTURE_OPERATION_SPECS, JSON.parse(JSON.stringify(projectBrowserOperationSpecs())));
  const keys = Object.keys(helpers.REMOTE_METHODS);
  assert.deepEqual(keys.slice(0, 12), FROZEN_12);
  assert.ok(keys.includes('queryBlocks'));
  assert.ok(keys.includes('intentPoll'));
  assert.ok(keys.includes('intentAck'));
  /* NX-03 第三步：NX host 八条挂面板；第四步：searchFulltext 末挂（PX-1=a），
   * 描述符序列与注册表投影 panelRemoteMethods() 逐项同源。 */
  assert.ok(keys.includes('timelineQuery'));
  assert.ok(keys.includes('queryUnified'));
  assert.equal(keys.at(-1), 'searchFulltext', '末挂全文落在描述符表最后一位');
  assert.deepEqual(
    keys,
    panelRemoteMethods().map(([name]) => name),
    '面板描述符序列与注册表投影单源一致',
  );
  assert.ok(!keys.includes('navTab'));
  assert.ok(!keys.includes('uiToast'));
});

test('TK-168: host-home经RPC，client-home在浏览器本地执行', async () => {
  const { helpers } = await loadClientModule();
  const calls = [];
  const bus = helpers.createPanelOperationBus({
    rpc: async (operation, params) => {
      calls.push({ name: operation.name, params });
      return { total: 0, items: [], offset: 0, limit: params.limit, truncated: false };
    },
    handlers: {
      'nav.tab': ({ action, target, key }) => ({
        activeKey: key || 'digest',
        openTabs: [],
        changed: action === 'open' && target === 'lecture',
      }),
    },
  });
  const remote = await bus.dispatch({ v: 1, op: 'query.blocks', params: { limit: 5 }, ctx: { caller: 'rpc' } });
  assert.equal(remote.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'query.blocks');
  const local = await bus.dispatch({
    v: 1,
    op: 'nav.tab',
    params: { action: 'open', target: 'lecture', key: 'l3' },
    ctx: { caller: 'client' },
  });
  assert.equal(local.data.activeKey, 'l3');
  assert.equal(calls.length, 1);
});

test('TK-168: client-home无面板handler时client-unavailable，非法输入仍本地拒绝', async () => {
  const { helpers } = await loadClientModule();
  const bus = helpers.createPanelOperationBus({
    rpc: async () => {
      throw new Error('must not call');
    },
    handlers: {},
  });
  const missing = await bus.dispatch({ v: 1, op: 'ui.toast', params: { text: 'hello' }, ctx: { caller: 'client' } });
  assert.equal(missing.error.code, 'gateway/internal');
  assert.equal(missing.error.reason, 'client-unavailable');
  const invalid = await bus.dispatch({ v: 1, op: 'nav.select', params: { lecture: 'bad', blockId: 'x', quote: '' } });
  assert.equal(invalid.error.code, 'gateway/bad-request');
  assert.equal(invalid.error.reason, 'bad-request');
});

test('TK-168: panelFocus/editMode显式capability-unsupported；已下线的侧栏视图在schema层拒绝', async () => {
  const { helpers } = await loadClientModule();
  const bus = helpers.createPanelOperationBus({
    rpc: async () => ({}),
    handlers: helpers.createUnsupportedClientHandlers(),
  });
  const focus = await bus.dispatch({ v: 1, op: 'ui.set', params: { key: 'panelFocus', value: true } });
  assert.equal(focus.error.reason, 'capability-unsupported');
  const editMode = await bus.dispatch({ v: 1, op: 'ui.set', params: { key: 'editMode', value: true } });
  assert.equal(editMode.error.reason, 'capability-unsupported');
  /* D-29 / #12：nav.sideView 的 enum 已去掉 fulltext/stats，先由 schema 报 bad-request；
   * 不再进入 handler 的 capability-unsupported 分支。 */
  const fulltext = await bus.dispatch({ v: 1, op: 'nav.sideView', params: { view: 'fulltext' } });
  assert.equal(fulltext.error.code, 'gateway/bad-request');
  assert.equal(fulltext.error.reason, 'bad-request');
});

test('TK-168: intent消费者执行本地操作并ack，stop后不再poll', async () => {
  const { helpers } = await loadClientModule();
  const polls = [];
  const acks = [];
  let release;
  const bus = helpers.createPanelOperationBus({
    rpc: async () => ({}),
    handlers: { 'ui.toast': ({ text }) => ({ shown: true, toastId: text }) },
  });
  const consumer = helpers.createIntentConsumer(
    {
      /* W20 ST-62：网关按描述符名序收位置实参，桩与调用形态同口径 */
      call: async (method, ...args) => {
        if (method === 'intentPoll') {
          const [sinceSeq, waitMs, limit] = args;
          assert.equal(args.length, 3, 'intentPoll 收 sinceSeq/waitMs/limit 三个位置实参');
          polls.push({ sinceSeq, waitMs, limit });
          if (polls.length === 1)
            return { items: [{ seq: 7, kind: 'intent', op: 'ui.toast', params: { text: 'done' } }], nextSeq: 7 };
          return new Promise((resolve) => {
            release = () => resolve({ items: [], nextSeq: 7 });
          });
        }
        if (method === 'intentAck') {
          const [seq, result] = args;
          assert.equal(args.length, 2, 'intentAck 收 seq/result 两个位置实参');
          acks.push({ seq, result });
          return { accepted: true };
        }
        throw new Error(method);
      },
    },
    () => bus,
    { waitMs: 0, retryMs: 1 },
  );
  await consumer.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(acks.length, 1);
  assert.equal(acks[0].seq, 7);
  assert.equal(acks[0].result.data.shown, true);
  const before = polls.length;
  consumer.stop();
  if (release) release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(polls.length, before);
  assert.equal(consumer.stats().stopped, true);
});
