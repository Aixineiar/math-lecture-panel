/* ST-57 3c（D60 / W22）：面板实时事件同步——事件消费者与 data.* 路由。
 *
 * 背景：宿主写操作（marks/bookmarks/wrongbook/progress/collections/tags）会往意图队列
 * publish `data.*` 事件，事件流由 `event.poll`（wire 形参 sinceSeq/topics/waitMs/limit）长轮询
 * 取走。面板此前只在切视图/手动刷新时重新取数；本用例锁新增 createEventConsumer 的轮询、
 * sinceSeq 推进、stop/settled 与退避口径，以及按 topic 调既有 loader 的路由表。
 *
 * 取被测函数的方式：两者都不在 __mlpTest 清单内，沿用 client-probe.mjs 的插桩手法
 * 临时补进接缝（只改本进程内存里的源码副本，生产源码不留测试钩子）；先跑 loadClientModule
 * 的构建一致性校验（tk168），避免读陈旧 client.js。
 *
 * 覆盖：①两页事件逐条回调、sinceSeq 前进、eventPoll 四位置实参；②未知 topic / 无 loader
 * 静默跳过且不打断循环；③路由单测（data.marks 只调 loadMarks、data.wrongbook 调两个 loader、
 * data.tags 忽略、loader 抛错/拒绝不传播）；④退避期内 stop() 兑现 promise（ST-66 同口径）；
 * ⑤挂载单例：重复 acquire 只保留一个轮询循环，release 后停止；⑥ST-86 双挂载点：单例循环下
 * 事件必须广播到每个挂载点的 loader（基线只刷第一个挂载点）。
 *
 * 数据安全：纯内存夹具，不写盘、不碰 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { loadClientModule } from './client-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';

async function helpersWithEventSync() {
  /* tk168：client.js 必须与源片构建结果一致，防陈旧产物 */
  await loadClientModule();
  const probed = loadInstrumentedClient({
    expose: ['createEventConsumer', 'createDataEventRouter', 'startPanelEventConsumer', 'releasePanelEventConsumer'],
  });
  const helpers = probed.helpers;
  assert.equal(typeof helpers.createEventConsumer, 'function', '接缝缺 createEventConsumer');
  assert.equal(typeof helpers.createDataEventRouter, 'function', '接缝缺 createDataEventRouter');
  assert.equal(typeof helpers.startPanelEventConsumer, 'function', '接缝缺 startPanelEventConsumer');
  assert.equal(typeof helpers.releasePanelEventConsumer, 'function', '接缝缺 releasePanelEventConsumer');
  return helpers;
}

async function waitUntil(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function settlesWithin(consumer, timeoutMs = 1000) {
  return Promise.race([
    consumer.settled().then(() => 'settled'),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), timeoutMs)),
  ]);
}

test('ST-57 3c 事件消费者：两页事件逐条回调、sinceSeq 前进、eventPoll 四位置实参', async () => {
  const helpers = await helpersWithEventSync();
  const polls = [];
  let release = null;
  const api = {
    call(endpoint, sinceSeq, topics, waitMs, limit) {
      polls.push({ endpoint, sinceSeq, topics, waitMs, limit });
      if (polls.length === 1) {
        return Promise.resolve({
          events: [
            { seq: 1, topic: 'data.marks', payload: { op: 'add', id: 'm1' } },
            { seq: 2, topic: 'data.bookmarks', payload: { op: 'upsert', id: 'b1' } },
          ],
          nextSeq: 2,
        });
      }
      if (polls.length === 2) {
        return Promise.resolve({
          events: [{ seq: 3, topic: 'data.wrongbook', payload: { op: 'add', id: 'w1' } }],
          nextSeq: 3,
        });
      }
      return new Promise((resolve) => {
        release = () => resolve({ events: [], nextSeq: 3 });
      });
    },
  };
  const seen = [];
  const consumer = helpers.createEventConsumer(api, (item) => {
    seen.push(item.topic);
  });
  await consumer.start();
  await waitUntil(() => seen.length === 3);
  await waitUntil(() => polls.length === 3);
  assert.ok(release, '第三轮轮询已发起（用例前提）');
  assert.deepEqual(seen, ['data.marks', 'data.bookmarks', 'data.wrongbook'], 'onEvent 按事件顺序逐条收到 3 条');
  assert.equal(consumer.stats().sinceSeq, 3, 'sinceSeq 前进到第二页 nextSeq');
  assert.deepEqual(
    polls[0],
    { endpoint: 'eventPoll', sinceSeq: 0, topics: ['data.*'], waitMs: 25000, limit: 50 },
    '首轮按默认值调用：waitMs 25000、limit 50、topics data.*，且为位置实参',
  );
  assert.equal(polls[1].sinceSeq, 2, '第二页从第一页 nextSeq 续读');
  assert.equal(polls[1].waitMs, 25000, '续读沿用同一 waitMs');
  assert.deepEqual(consumer.stats(), {
    running: true,
    stopped: false,
    sinceSeq: 3,
    hasRetryTimer: false,
  });
  consumer.stop();
  release();
  assert.equal(await settlesWithin(consumer), 'settled', 'stop() 后在飞轮询返回即退出（1s 内）');
  assert.equal(polls.length, 3, 'stop 后不再发起新的 eventPoll');
  assert.deepEqual(consumer.stats(), {
    running: false,
    stopped: true,
    sinceSeq: 3,
    hasRetryTimer: false,
  });
});

test('ST-57 3c 未知 topic 与无 loader 的 topic 静默跳过，事件循环不被打断', async () => {
  const helpers = await helpersWithEventSync();
  const loaderCalls = [];
  const route = helpers.createDataEventRouter({
    loadMarks: () => loaderCalls.push('loadMarks'),
  });
  let release = null;
  let polls = 0;
  const api = {
    call() {
      polls += 1;
      if (polls === 1) {
        return Promise.resolve({
          events: [
            { seq: 1, topic: 'data.tags', payload: { op: 'upsert' } },
            { seq: 2, topic: 'data.unknown', payload: {} },
          ],
          nextSeq: 2,
        });
      }
      if (polls === 2) {
        return Promise.resolve({ events: [{ seq: 3, topic: 'data.marks', payload: { op: 'add' } }], nextSeq: 3 });
      }
      return new Promise((resolve) => {
        release = () => resolve({ events: [], nextSeq: 3 });
      });
    },
  };
  const seen = [];
  const consumer = helpers.createEventConsumer(api, (item) => {
    seen.push(item.topic);
    return route(item);
  });
  await consumer.start();
  await waitUntil(() => seen.length === 3);
  assert.deepEqual(seen, ['data.tags', 'data.unknown', 'data.marks'], '未知 topic 也交给 onEvent，循环继续');
  assert.equal(consumer.stats().running, true, '未知 topic 不打断轮询循环');
  assert.deepEqual(loaderCalls, ['loadMarks'], 'data.tags 没有 loader、data.unknown 不在路由表，均不调 loader');
  await waitUntil(() => polls === 3);
  consumer.stop();
  release();
  assert.equal(await settlesWithin(consumer), 'settled', '未知 topic 后仍能正常停止');
  assert.equal(polls, 3, '停止后不再轮询');
});

test('ST-57 3c 路由表：data.marks 只调 loadMarks、data.wrongbook 调两个 loader、tags 忽略', async () => {
  const helpers = await helpersWithEventSync();
  const calls = [];
  const route = helpers.createDataEventRouter({
    loadMarks: () => calls.push('loadMarks'),
    loadBookmarks: () => calls.push('loadBookmarks'),
    loadWrongbook: () => calls.push('loadWrongbook'),
    loadWrongbookEntries: () => calls.push('loadWrongbookEntries'),
    loadProgress: () => calls.push('loadProgress'),
    loadCollectionList: () => calls.push('loadCollectionList'),
  });
  assert.equal(route({ topic: 'data.marks' }), true);
  assert.deepEqual(calls, ['loadMarks'], 'data.marks 只刷新标记列表');
  calls.length = 0;
  assert.equal(route({ topic: 'data.bookmarks' }), true);
  assert.deepEqual(calls, ['loadBookmarks'], 'data.bookmarks 只刷新书签列表');
  calls.length = 0;
  assert.equal(route({ topic: 'data.wrongbook' }), true);
  assert.deepEqual(calls, ['loadWrongbook', 'loadWrongbookEntries'], 'data.wrongbook 同时刷概览与条目');
  calls.length = 0;
  assert.equal(route({ topic: 'data.progress' }), true);
  assert.deepEqual(calls, ['loadProgress'], 'data.progress 接已有的进度 loader');
  calls.length = 0;
  assert.equal(route({ topic: 'data.collections' }), true);
  assert.deepEqual(calls, ['loadCollectionList'], 'data.collections 接已有的集合列表 loader');
  calls.length = 0;
  assert.equal(route({ topic: 'data.tags' }), false, 'data.tags 无 tags 列表 loader：忽略');
  assert.equal(route({ topic: 'data.nope' }), false, '未知 topic 静默忽略');
  assert.equal(route({}), false, '无 topic 静默忽略');
  assert.equal(route(null), false, '空事件不抛错');
  assert.deepEqual(calls, [], '忽略路径不调任何 loader');

  const sparse = helpers.createDataEventRouter({ loadMarks: () => calls.push('loadMarks') });
  assert.equal(sparse({ topic: 'data.progress' }), false, 'loader 缺失时跳过，不强行造');
  assert.equal(sparse({ topic: 'data.marks' }), true, '已有 loader 照常调用');

  calls.length = 0;
  const boom = helpers.createDataEventRouter({
    loadWrongbook: () => {
      throw new Error('fixture: loadWrongbook boom');
    },
    loadWrongbookEntries: () => calls.push('loadWrongbookEntries'),
  });
  assert.doesNotThrow(() => boom({ topic: 'data.wrongbook' }), '单个 loader 同步抛错不得传播');
  assert.deepEqual(calls, ['loadWrongbookEntries'], '同 topic 的后续 loader 仍执行');

  calls.length = 0;
  const reject = helpers.createDataEventRouter({ loadMarks: () => Promise.reject(new Error('fixture: rejected')) });
  assert.doesNotThrow(() => reject({ topic: 'data.marks' }), 'loader 返回 rejected promise 不得冒泡');
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test('ST-57 3c stop() 在退避期内兑现 delay promise：settled() 1s 内返回且不残留 timer', async () => {
  const helpers = await helpersWithEventSync();
  let apiCalls = 0;
  const api = {
    call(endpoint) {
      apiCalls += 1;
      return Promise.reject(new Error('fixture: eventPoll always fails (' + endpoint + ')'));
    },
  };
  const consumer = helpers.createEventConsumer(api, () => {}, { waitMs: 1, retryMs: 60_000 });
  await consumer.start();
  await waitUntil(() => consumer.stats().hasRetryTimer === true);
  assert.equal(consumer.stats().hasRetryTimer, true, '退避定时器已挂上：用例前提');
  const startedAt = Date.now();
  consumer.stop();
  assert.equal(consumer.stats().hasRetryTimer, false, 'stop 清掉退避定时器');
  assert.equal(
    await settlesWithin(consumer),
    'settled',
    'stop() 后 settled() 必须在 1s 内返回（基线会挂起在 delay promise 上）',
  );
  assert.ok(Date.now() - startedAt < 1000, 'settled 用时 ' + (Date.now() - startedAt) + 'ms');
  assert.equal(apiCalls, 1, 'stop 后不再发起新的 eventPoll');
  assert.deepEqual(consumer.stats(), {
    running: false,
    stopped: true,
    sinceSeq: 0,
    hasRetryTimer: false,
  });
});

test('ST-57 3c 挂载单例：重复 acquire 只保留一个轮询循环，release 后停止', async () => {
  const helpers = await helpersWithEventSync();
  let polls = 0;
  const pending = [];
  const api = {
    call() {
      polls += 1;
      return new Promise((resolve) => {
        pending.push(() => resolve({ events: [], nextSeq: 0 }));
      });
    },
  };
  const getPanel = () => ({ loadMarks() {} });
  const first = helpers.startPanelEventConsumer(api, getPanel);
  const second = helpers.startPanelEventConsumer(api, getPanel);
  assert.equal(first, second, '第二次 acquire 复用同一实例（不得重复启动）');
  await waitUntil(() => polls === 1);
  assert.equal(polls, 1, '同一时刻只有一个轮询循环（双启动会是 2 个在飞 eventPoll）');
  helpers.releasePanelEventConsumer();
  helpers.releasePanelEventConsumer();
  pending[0]();
  assert.equal(await settlesWithin(first), 'settled', '两次 release 后引用计数归零并停止');
  assert.equal(polls, 1, '停止后不再发起新的 eventPoll');

  const third = helpers.startPanelEventConsumer(api, getPanel);
  assert.notEqual(third, first, '停止后重新挂载建新实例（旧实例 stopped 不可复用）');
  await waitUntil(() => polls === 2);
  helpers.releasePanelEventConsumer();
  pending[1]();
  assert.equal(await settlesWithin(third), 'settled', '新实例同样可停');
});

/* ST-86（D64）：模块级单例保留一条轮询循环是既定口径，但**事件要广播到每个挂载点**。
 * 基线把 getPanel 钉在第一个挂载点上：第二个（后挂载/重挂载、往往就是可见的那个）永远收不到
 * 事件，表现与用户实测一致——事件在跑、可见面板不动、点一下才更新。 */
test('ST-86 双挂载点共享一个轮询循环：事件广播到每个挂载点的 loader', async () => {
  const helpers = await helpersWithEventSync();
  const calls = [];
  let polls = 0;
  let release = null;
  const api = {
    call() {
      polls += 1;
      if (polls === 1) {
        return Promise.resolve({
          events: [{ seq: 1, topic: 'data.wrongbook', payload: { op: 'remove', ids: ['wb-1'] } }],
          nextSeq: 1,
        });
      }
      return new Promise((resolve) => {
        release = () => resolve({ events: [], nextSeq: 1 });
      });
    },
  };
  const panelA = {
    loadWrongbook: () => calls.push('A:loadWrongbook'),
    loadWrongbookEntries: () => calls.push('A:loadWrongbookEntries'),
  };
  const panelB = {
    loadWrongbook: () => calls.push('B:loadWrongbook'),
    loadWrongbookEntries: () => calls.push('B:loadWrongbookEntries'),
  };
  const getA = () => panelA;
  const getB = () => panelB;

  const consumer = helpers.startPanelEventConsumer(api, getA);
  const shared = helpers.startPanelEventConsumer(api, getB);
  assert.equal(shared, consumer, '两个挂载点仍共享同一条轮询循环（ST-57 3c 口径不变）');
  await waitUntil(() => polls === 2);
  assert.deepEqual(
    calls,
    ['A:loadWrongbook', 'A:loadWrongbookEntries', 'B:loadWrongbook', 'B:loadWrongbookEntries'],
    '两个挂载点的 loader 都要被调用（基线只调第一个挂载点 ⇒ 可见实例收不到事件）',
  );

  consumer.stop();
  if (release) release();
  helpers.releasePanelEventConsumer(getA);
  helpers.releasePanelEventConsumer(getB);
  assert.equal(await settlesWithin(consumer), 'settled', '两个挂载点都释放后停止');
  assert.equal(consumer.stats().stopped, true);
});
