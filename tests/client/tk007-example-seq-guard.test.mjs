/* 覆盖 TK-7（D7-#1）：例题异步取数序号守卫，防乱序串题。
 * 核验卡 REVIEW-VERIFY TK-7：快速连续切换筛选时仅最新请求落渲染；旧响应丢弃；题目与筛选一致。
 * 纯逻辑：序号守卫 createSeqGuard（next/isLatest）；乱序丢弃行为在 client.js loadExamples
 * 内以 isLatest 判定，静态断言见 tk094-099-static.test.mjs。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';

test('序号守卫：每次取数自增，仅最新序号被判为有效', async () => {
  const { helpers } = await loadClientModule();
  const guard = helpers.createSeqGuard();
  const first = guard.next();
  const second = guard.next();
  assert.notEqual(first, second);
  assert.equal(guard.isLatest(first), false, '旧序号响应应被判过期');
  assert.equal(guard.isLatest(second), true, '最新序号响应有效');
});

test('序号守卫：第三次请求后前两个序号全部过期', async () => {
  const { helpers } = await loadClientModule();
  const guard = helpers.createSeqGuard();
  const a = guard.next();
  const b = guard.next();
  const c = guard.next();
  assert.equal(guard.isLatest(a), false);
  assert.equal(guard.isLatest(b), false);
  assert.equal(guard.isLatest(c), true);
});

test('模拟乱序响应：旧请求晚到不落渲染，只保留最新结果', async () => {
  const { helpers } = await loadClientModule();
  const guard = helpers.createSeqGuard();

  /* 复刻 loadExamples 的判定顺序：发请求 → 回包 → 仅最新序号 setExamples */
  const seqA = guard.next();
  const seqB = guard.next();
  const rendered = [];
  const settle = (seq, payload) => {
    if (!guard.isLatest(seq)) return; // 旧响应丢弃
    rendered.push(payload);
  };
  settle(seqA, '旧筛选题目'); // 旧请求晚到
  settle(seqB, '最新筛选题目');
  assert.deepEqual(rendered, ['最新筛选题目'], '旧响应不得覆盖最新视图');
});
