import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IntentQueue,
  IntentQueueError,
  INTENT_QUEUE_CAPACITY,
  INTENT_WAIT_MS_MAX,
} from '../../src/engine/node/intent-queue.mjs';

function envelope(op, data) {
  return { v: 1, ok: true, op, data, error: null, diagnostics: {} };
}

test('TK-168: 512环形缓冲、sinceSeq续读与overflow恢复', async () => {
  assert.equal(INTENT_QUEUE_CAPACITY, 512);
  assert.equal(INTENT_WAIT_MS_MAX, 25000);
  const queue = new IntentQueue();
  for (let i = 1; i <= 520; i += 1) queue.publishEvent('data.marks', { i });
  assert.equal(queue.stats().seq, 520);
  const overflow = await queue.pollEvents({ sinceSeq: 1, waitMs: 0, limit: 3 });
  assert.equal(overflow.overflow, true);
  assert.deepEqual(
    overflow.events.map((item) => item.seq),
    [9, 10, 11],
  );
  assert.equal(overflow.nextSeq, 11);
  const resumed = await queue.pollEvents({ sinceSeq: overflow.nextSeq, waitMs: 0, limit: 2 });
  assert.deepEqual(
    resumed.events.map((item) => item.seq),
    [12, 13],
  );
  assert.equal(resumed.overflow, false);
  const earliest = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 1 });
  assert.equal(earliest.items[0].seq, 9);
  assert.equal(queue.stats().capacity, 512);
  queue.dispose();
});

test('TK-168: waitMs=0/小值/25000参数合法，越界和非整数拒绝', async () => {
  const queue = new IntentQueue();
  for (const waitMs of [-1, 25001, 1.5, '3']) {
    await assert.rejects(queue.pollEvents({ waitMs }), (err) => err.reason === 'bad-request');
  }
  const immediate = await queue.pollEvents({ waitMs: 0 });
  assert.deepEqual(immediate.events, []);
  const small = queue.pollEvents({ waitMs: 5 });
  setTimeout(() => queue.publishEvent('ui.set', { key: 'theme' }), 1);
  assert.equal((await small).events.length, 1);
  const maximum = queue.pollIntents({ waitMs: 25000 });
  queue.publishEvent('nav.tab', { changed: true });
  assert.equal((await maximum).items.length, 1);
  queue.dispose();
});

test('TK-168: intent.poll主题过滤只影响event.poll，nextSeq不丢续读位置', async () => {
  const queue = new IntentQueue();
  queue.publishEvent('data.marks', { id: 1 });
  queue.publishEvent('ui.set', { key: 'theme' });
  queue.publishEvent('data.bookmarks', { id: 2 });
  const page = await queue.pollEvents({ sinceSeq: 0, topics: ['data.*'], waitMs: 0, limit: 1 });
  assert.deepEqual(
    page.events.map((item) => item.topic),
    ['data.marks'],
  );
  const next = await queue.pollEvents({ sinceSeq: page.nextSeq, topics: ['data.*'], waitMs: 0, limit: 5 });
  assert.deepEqual(
    next.events.map((item) => item.topic),
    ['data.bookmarks'],
  );
  const all = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 10 });
  assert.deepEqual(
    all.items.map((item) => item.seq),
    [1, 2, 3],
  );
  queue.dispose();
});

test('TK-168: ack成功、同结果重复幂等、冲突重复/未来seq/过期seq拒绝', async () => {
  const queue = new IntentQueue({ now: () => 1000 });
  await queue.pollIntents({ waitMs: 0 });
  const pending = queue.request('nav.tab', { action: 'open' }, { timeoutMs: 100 });
  const seq = queue.stats().seq;
  const result = envelope('nav.tab', { changed: true });
  assert.deepEqual(queue.ack(seq, result), { accepted: true, duplicate: false });
  assert.equal(await pending, result);
  assert.deepEqual(queue.ack(seq, result), { accepted: true, duplicate: true });
  assert.throws(
    () => queue.ack(seq, envelope('nav.tab', { changed: false })),
    (err) => err.reason === 'bad-request',
  );
  assert.throws(
    () => queue.ack(seq + 100, result),
    (err) => err.reason === 'bad-request',
  );
  queue.publishEvent('data.marks', {});
  assert.throws(
    () => queue.ack(seq + 1, result),
    (err) => err.reason === 'bad-request',
  );
  assert.throws(
    () => queue.ack(0, result),
    (err) => err.reason === 'bad-request',
  );
  assert.ok(queue.stats().lastAckAt >= 1000);
  queue.dispose();
});

test('TK-168: ack超时映射bridge-timeout，迟到ack按过期not-found', async () => {
  const queue = new IntentQueue();
  await queue.pollIntents({ waitMs: 0 });
  const pending = queue.request('nav.select', { quote: 'x' }, { timeoutMs: 5 });
  const seq = queue.stats().seq;
  await assert.rejects(pending, (err) => err instanceof IntentQueueError && err.reason === 'bridge-timeout');
  assert.throws(
    () => queue.ack(seq, envelope('nav.select', { selected: true })),
    (err) => err.reason === 'not-found',
  );
  queue.dispose();
});

test('TK-168: 无消费者client-unavailable，dispose清poll/timer/ack waiter', async () => {
  const queue = new IntentQueue();
  assert.throws(
    () => queue.request('ui.toast', { text: 'x' }),
    (err) => err.reason === 'client-unavailable',
  );
  await queue.pollIntents({ waitMs: 0 });
  const pending = queue.request('ui.toast', { text: 'x' }, { timeoutMs: 1000 });
  const waitingPoll = queue.pollIntents({ sinceSeq: 1, waitMs: 25000 });
  queue.dispose();
  await assert.rejects(pending, (err) => err.reason === 'client-unavailable');
  const result = await waitingPoll;
  assert.deepEqual(result.items, []);
  assert.equal(queue.stats().pending, 0);
  assert.equal(queue.stats().waiters, 0);
  assert.equal(queue.stats().disposed, true);
});
