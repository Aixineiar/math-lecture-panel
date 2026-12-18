/* 覆盖 TK-8（D7-#2）：答错清除 mastered，复习状态可回退。
 * 核验卡 REVIEW-VERIFY TK-8：答错分支清零 mastered 并按 REVIEW_DAYS 重新排期；
 * 答对推进 stage；状态转移可回退。纯逻辑接缝：gradeEntry(entry, correct)。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';

const DAY = 24 * 60 * 60 * 1000;

test('答错回退：mastered 清零、stage 归零、lapses+1，按 REVIEW_DAYS[0] 排期', async () => {
  const { helpers } = await loadClientModule();
  const entry = {
    mastered: true,
    review: { stage: helpers.REVIEW_DAYS.length - 1, lapses: 2, dueAt: new Date(Date.now() + 30 * DAY).toISOString() },
  };
  const next = helpers.gradeEntry(entry, false);
  assert.equal(next.mastered, false, '答错后不得再标记已掌握');
  assert.equal(next.review.stage, 0, '答错 stage 归零');
  assert.equal(next.review.lapses, 3, '答错记一次遗忘');
  const due = new Date(next.review.dueAt).getTime();
  assert.ok(due > Date.now() - DAY && due <= Date.now() + helpers.REVIEW_DAYS[0] * DAY + DAY, '按最短间隔重新排期');
});

test('答对推进：stage+1；未到末级保持原掌握态', async () => {
  const { helpers } = await loadClientModule();
  const entry = { mastered: false, review: { stage: 1, lapses: 0 } };
  const next = helpers.gradeEntry(entry, true);
  assert.equal(next.review.stage, 2);
  assert.equal(next.mastered, false);
});

test('答对推进到末级：置位 mastered', async () => {
  const { helpers } = await loadClientModule();
  const entry = { mastered: false, review: { stage: helpers.REVIEW_DAYS.length - 2, lapses: 1 } };
  const next = helpers.gradeEntry(entry, true);
  assert.equal(next.review.stage, helpers.REVIEW_DAYS.length - 1);
  assert.equal(next.mastered, true);
});

test('状态可来回转移：掌握 → 答错回退 → 再答对重新推进', async () => {
  const { helpers } = await loadClientModule();
  let entry = { mastered: true, review: { stage: 5, lapses: 0 } };
  let next = helpers.gradeEntry(entry, false);
  assert.equal(next.mastered, false);
  assert.equal(next.review.stage, 0);
  entry = { mastered: next.mastered, review: next.review };
  next = helpers.gradeEntry(entry, true);
  assert.equal(next.review.stage, 1);
});
