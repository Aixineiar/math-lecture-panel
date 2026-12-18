/* W3（A-N08 / S-13）：意图队列 host 侧最小修复。
 * 验收：已 ack / 已超时过期的 intent 不再被 sinceSeq=0 的 pollIntents 重放；未 ack 的仍可被新 consumer 取到；
 * 环溢出 sinceSeq=0 也报 overflow:true；pollEvents 原有主题/续读/容量语义不回归。只用 canonical engine。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IntentQueue, INTENT_QUEUE_CAPACITY } from '../../src/engine/node/intent-queue.mjs';

const envelope = (op, data = { ok: true }) => ({ v: 1, ok: true, op, data, error: null, diagnostics: {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function primeConsumer(queue) {
  await queue.pollIntents({ sinceSeq: 0, waitMs: 0 });
}

test('W33 A-N08：intent ack 后 sinceSeq=0 再 poll 不再重放；新 intent 仍正常下发', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const pending = queue.request('ui.toast', { text: 'old toast' }, { source: 'tool', timeoutMs: 1000 });
  const first = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(
    first.items.map((item) => [item.seq, item.kind, item.op]),
    [[1, 'intent', 'ui.toast']],
  );
  assert.equal(first.nextSeq, 1);
  const result = envelope('ui.toast', { shown: true });
  assert.deepEqual(queue.ack(1, result), { accepted: true, duplicate: false });
  assert.equal(await pending, result);

  const replay = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(replay.items, [], '已 ack 的 intent 不得被 sinceSeq=0 重放');
  assert.equal(replay.nextSeq, 1, 'nextSeq 越过已 ack 的 intent，不重复扫描');
  assert.equal(replay.overflow, false);

  const next = queue.request('ui.set', { key: 'theme', value: 'light' }, { timeoutMs: 1000 });
  const page = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(
    page.items.map((item) => [item.seq, item.op]),
    [[2, 'ui.set']],
    '新 intent 仍可被 sinceSeq=0 取到',
  );
  queue.ack(2, envelope('ui.set'));
  await next;
  queue.dispose();
});

test('W33 A-N08：未 ack 的 intent 仍可被 sinceSeq=0 的新 consumer 接管；ack 后才消失', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const pending = queue.request('nav.select', { quote: 'x' }, { timeoutMs: 2000 });
  const first = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].seq, 1);
  const takeover = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(
    takeover.items.map((item) => item.seq),
    [1],
    '未 ack 的 intent 不因被另一个 consumer 看过而丢失',
  );
  assert.equal(takeover.items[0].kind, 'intent');
  assert.deepEqual(queue.ack(1, envelope('nav.select')), { accepted: true, duplicate: false });
  await pending;
  const after = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(after.items, [], 'ack 之后才不再下发');
  queue.dispose();
});

test('W33 A-N08：超时过期（expiredAcks）的 intent 不再被取到；事件与后续未 ack intent 不受影响', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const expired = queue.request('ui.toast', { text: 'late' }, { timeoutMs: 5 });
  await assert.rejects(expired, (error) => error.reason === 'bridge-timeout');
  const onlyExpired = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(onlyExpired.items, [], '过期 intent 不再下发，避免重放/重复弹窗');

  queue.publishEvent('data.marks', { id: 'm1' }); // seq 2：pollIntents 仍保留 event 项（tk168 旧断言不回归）
  const live = queue.request('ui.set', { key: 'theme', value: 'dark' }, { timeoutMs: 2000 }); // seq 3
  const mixed = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  assert.deepEqual(
    mixed.items.map((item) => item.seq),
    [2, 3],
  );
  assert.equal(mixed.items[0].kind, 'event');
  assert.equal(mixed.items[1].kind, 'intent');
  assert.equal(mixed.nextSeq, 3);
  queue.ack(3, envelope('ui.set'));
  await live;
  queue.dispose();
});

test('W33 A-N08：已 ack 的 intent 不占 limit；nextSeq 越过它继续命中后续 action', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const first = queue.request('ui.toast', { text: 'a' }, { timeoutMs: 1000 }); // seq 1
  await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  queue.ack(1, envelope('ui.toast'));
  await first;
  const second = queue.request('ui.toast', { text: 'b' }, { timeoutMs: 1000 }); // seq 2
  const page = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 1 });
  assert.deepEqual(
    page.items.map((item) => item.seq),
    [2],
    'limit=1 时先跳过已 ack 的 seq1，仍能拿到 seq2',
  );
  assert.equal(page.nextSeq, 2);
  queue.ack(2, envelope('ui.toast'));
  await second;
  queue.dispose();
});

test('W33 A-N08：仅剩已 ack intent 时长轮询不立即返回、也不重放；新 intent 到达后只返回新的', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const first = queue.request('ui.toast', { text: 'acked' }, { timeoutMs: 1000 }); // seq 1
  await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  queue.ack(1, envelope('ui.toast'));
  await first;

  const waiting = queue.pollIntents({ sinceSeq: 0, waitMs: 500, limit: 32 });
  await sleep(20);
  const second = queue.request('ui.set', { key: 'theme', value: 'dark' }, { timeoutMs: 2000 }); // seq 2
  const page = await waiting;
  assert.deepEqual(
    page.items.map((item) => item.seq),
    [2],
    '长轮询被新 intent 唤醒，已 ack 的 seq1 不被带回',
  );
  queue.ack(2, envelope('ui.set'));
  await second;
  queue.dispose();
});

test('W33 A-N08：环溢出 sinceSeq=0 报 overflow:true；sinceSeq=oldest-1 为 false；空环/未溢出为 false', async () => {
  assert.equal(INTENT_QUEUE_CAPACITY, 512);
  const queue = new IntentQueue();
  for (let index = 1; index <= 513; index += 1) queue.publishEvent('data.marks', { index });
  assert.equal(queue.stats().seq, 513);
  assert.equal(queue.stats().size, 512);
  /* oldest = 2：sinceSeq=0 时丢了 seq1（被环覆盖），必须报 overflow。 */
  const fromZero = await queue.pollEvents({ sinceSeq: 0, waitMs: 0, limit: 200 });
  assert.equal(fromZero.overflow, true, 'sinceSeq=0 且 oldest=2 时必须报 overflow');
  assert.equal(fromZero.events.length, 200);
  assert.equal(fromZero.events[0].seq, 2);
  assert.equal(fromZero.events[0].payload.index, 2);
  assert.equal(fromZero.nextSeq, 201);
  /* sinceSeq=1 = oldest-1：从最老可读条目接上，没有缺号 → 不报溢出。 */
  const fromOldest = await queue.pollEvents({ sinceSeq: 1, waitMs: 0, limit: 5 });
  assert.equal(fromOldest.overflow, false);
  assert.deepEqual(
    fromOldest.events.map((item) => item.seq),
    [2, 3, 4, 5, 6],
  );
  assert.equal(fromOldest.nextSeq, 6);
  /* pollIntents 共用 overflow 口径：sinceSeq=0 同样报 true。 */
  const intents = await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 1 });
  assert.equal(intents.overflow, true);
  assert.equal(intents.items[0].seq, 2);

  const small = new IntentQueue();
  for (let index = 1; index <= 10; index += 1) small.publishEvent('data.marks', { index });
  const noLoss = await small.pollEvents({ sinceSeq: 0, waitMs: 0, limit: 5 });
  assert.equal(noLoss.overflow, false, '未覆盖时 sinceSeq=0 不报溢出');
  assert.equal(noLoss.events[0].seq, 1);
  const empty = new IntentQueue();
  const emptyPage = await empty.pollEvents({ sinceSeq: 0, waitMs: 0 });
  assert.equal(emptyPage.overflow, false);
  assert.equal(emptyPage.nextSeq, 0);
  queue.dispose();
  small.dispose();
  empty.dispose();
});

test('W33 A-N08：pollEvents 原有主题过滤/跳过非匹配/不重放已 ack intent 的语义不回归', async () => {
  const queue = new IntentQueue();
  await primeConsumer(queue);
  const pending = queue.request('ui.set', { key: 'theme' }, { timeoutMs: 1000 }); // seq 1 intent
  await queue.pollIntents({ sinceSeq: 0, waitMs: 0, limit: 32 });
  queue.ack(1, envelope('ui.set'));
  await pending;
  queue.publishEvent('data.marks', { id: 1 }); // seq 2
  queue.publishEvent('ui.toast', { text: 'x' }); // seq 3
  queue.publishEvent('data.bookmarks', { id: 2 }); // seq 4
  const first = await queue.pollEvents({ sinceSeq: 0, topics: ['data.*'], waitMs: 0, limit: 1 });
  assert.deepEqual(
    first.events.map((item) => [item.seq, item.topic]),
    [[2, 'data.marks']],
  );
  assert.equal(first.nextSeq, 2);
  const second = await queue.pollEvents({ sinceSeq: first.nextSeq, topics: ['data.*'], waitMs: 0, limit: 5 });
  assert.deepEqual(
    second.events.map((item) => [item.seq, item.topic]),
    [[4, 'data.bookmarks']],
  );
  assert.equal(second.nextSeq, 4);
  const all = await queue.pollEvents({ sinceSeq: 0, waitMs: 0, limit: 10 });
  assert.deepEqual(
    all.events.map((item) => item.seq),
    [2, 3, 4],
    'pollEvents 不含 intent、不重放已 ack intent',
  );
  queue.dispose();
});
