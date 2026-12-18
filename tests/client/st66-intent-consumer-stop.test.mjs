/* ST-66（D53/W22）：意图消费者 stop() 在退避期内兑现 delay() 的 promise，settled() 及时返回。
 *
 * 背景：createIntentConsumer 的 loop 在 intentPoll 抛错后退避 retryMs 再重试；基线 stop() 只
 * clearTimeout(retryTimer)、不兑现 delay() 的 promise，loop 于是卡在 `await delay()` 上，
 * settled() 在退避期内要等满 retryMs（长退避下等同永久挂起）。本用例用 60s 退避 + 1s 竞速
 * 锁这条语义：修前红（settled 超时），修后绿（stop 主动兑现，loop 在 await 之后看到 stopped
 * 立即退出）。
 *
 * 覆盖：①退避期内 stop（核心回归）；②正常停止（无退避，在飞 intentPoll 返回后收尾），
 * 防止修复把正常停止路径改坏。
 *
 * 数据安全：纯内存夹具，不写盘、不碰 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';

async function waitUntil(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('ST-66 退避期内 stop()：settled() 在 1s 内返回（基线要等满 60s 退避）', async () => {
  const { helpers } = await loadClientModule();
  let apiCalls = 0;
  const api = {
    call(endpoint) {
      apiCalls += 1;
      return Promise.reject(new Error('fixture: intentPoll always fails (' + endpoint + ')'));
    },
  };
  const consumer = helpers.createIntentConsumer(api, () => null, { waitMs: 1, retryMs: 60_000 });
  await consumer.start();
  await waitUntil(() => consumer.stats().hasRetryTimer === true);
  assert.equal(consumer.stats().hasRetryTimer, true, '退避定时器已挂上：用例前提');

  const startedAt = Date.now();
  consumer.stop();
  assert.equal(consumer.stats().hasRetryTimer, false, 'stop 清掉退避定时器');

  const outcome = await Promise.race([
    consumer.settled().then(() => 'settled'),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 1000)),
  ]);
  assert.equal(outcome, 'settled', 'stop() 后 settled() 必须在 1s 内返回（基线挂起在 delay promise 上）');
  assert.ok(Date.now() - startedAt < 1000, 'settled 用时 ' + (Date.now() - startedAt) + 'ms');
  assert.equal(apiCalls, 1, 'stop 后不再发起新的 intentPoll');
  assert.deepEqual(consumer.stats(), {
    running: false,
    stopped: true,
    sinceSeq: 0,
    hasRetryTimer: false,
  });
});

test('ST-66 正常停止（无退避）：在飞 intentPoll 返回后 settled() 及时收尾', async () => {
  const { helpers } = await loadClientModule();
  let release = null;
  let polls = 0;
  const api = {
    call(endpoint) {
      if (endpoint !== 'intentPoll') return Promise.reject(new Error('unexpected endpoint: ' + endpoint));
      polls += 1;
      return new Promise((resolve) => {
        release = () => resolve({ items: [], nextSeq: 0 });
      });
    },
  };
  const consumer = helpers.createIntentConsumer(api, () => null, { waitMs: 0, retryMs: 1000 });
  await consumer.start();
  await waitUntil(() => polls === 1);
  assert.equal(polls, 1, '轮询已发起：用例前提');
  consumer.stop();
  release();
  const outcome = await Promise.race([
    consumer.settled().then(() => 'settled'),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 1000)),
  ]);
  assert.equal(outcome, 'settled', '正常停止后 settled() 及时返回');
  assert.equal(polls, 1, '停止后不再轮询');
});
