/* W4/A-N07 回补（task-22 / D-56 终验）：quiz 显式时间线 append 失败是辅助日志失败，
 * 不得把已提交的会话/历史/自动收题伪装成调用失败。
 * 覆盖：quiz.draw、quiz.submit collected=0（既有错题跳过）、collected>0（自动收错题写盘）、
 * 告警可观察（store.timelineWarnings/getTimelineWarnings + logger）、无未处理异常、
 * 正常路径 draw/submit 各恰一 quiz 事件。
 * 夹具写在本目录 w31-tmp-* 下，测试后删除；不写真实 data/out。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.mkdtempSync(path.join(HERE, 'w31-tmp-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const NOW = '2026-12-17T00:00:00.000Z';
const isoFromNow = (days) => new Date(Date.now() + days * 86400000).toISOString();

const BLOCKS = {
  l1: [
    {
      id: 'l1-ex-1',
      type: 'example',
      parent: null,
      order: 0,
      anchor: 'l1-ex-1',
      label: '例1.1',
      title: '例1.1',
      data: { difficulty: 'easy' },
      bodyHtml: '<p>题一</p>',
      content: [],
    },
    {
      id: 'l1-ex-2',
      type: 'example',
      parent: null,
      order: 1,
      anchor: 'l1-ex-2',
      label: '例1.2',
      title: '例1.2',
      data: { difficulty: 'medium' },
      bodyHtml: '<p>题二</p>',
      content: [],
    },
    {
      id: 'l1-note-1',
      type: 'note',
      parent: null,
      order: 2,
      anchor: 'l1-note-1',
      title: '注',
      content: [{ k: 'html', html: '<p>注</p>' }],
    },
  ],
  l2: [
    {
      id: 'l2-ex-1',
      type: 'example',
      parent: null,
      order: 0,
      anchor: 'l2-ex-1',
      label: '例2.1',
      title: '例2.1',
      data: { difficulty: 'hard' },
      bodyHtml: '<p>题二讲</p>',
      content: [],
    },
  ],
};
const MANIFEST = {
  schemaVersion: '1.0.0',
  generatedAt: NOW,
  chapters: [{ id: 'ch1', title: '第一章' }],
  lectures: [
    {
      key: 'l1',
      number: 1,
      title: '第一讲',
      chapterId: 'ch1',
      exampleCount: 2,
      sourceFile: '第1讲.html',
      outputFile: 'lecture-l1.html',
    },
    {
      key: 'l2',
      number: 2,
      title: '第二讲',
      chapterId: 'ch1',
      exampleCount: 1,
      sourceFile: '第2讲.html',
      outputFile: 'lecture-l2.html',
    },
  ],
};
const WRONGBOOK_ONE = {
  schemaVersion: '1.0.0',
  kind: 'wrongbook',
  revision: 1,
  updatedAt: NOW,
  entries: [
    {
      id: 'wb-l1-l1-ex-1',
      lecture: 'l1',
      blockId: 'l1-ex-1',
      label: '例1.1',
      difficulty: 'easy',
      note: '',
      mastered: false,
      addedAt: NOW,
      review: { stage: 0, lapses: 0, dueAt: isoFromNow(1) },
    },
  ],
};

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

let seq = 0;
function makeEnv(seed = {}) {
  seq += 1;
  const root = path.join(ROOT, `env-${seq}`);
  writeJson(path.join(root, 'out/data/manifest.json'), MANIFEST);
  for (const [lecture, blocks] of Object.entries(BLOCKS)) {
    writeJson(path.join(root, `src/content/${lecture}/content.json`), { key: lecture, blocks });
  }
  for (const [kind, data] of Object.entries(seed)) writeJson(path.join(root, `data/sidecar/${kind}.json`), data);
  const config = { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' };
  const logs = [];
  const logger = {
    error(msg, meta) {
      logs.push({ msg: String(msg), meta });
    },
  };
  const store = new Store(config, { logger });
  const intentQueue = new IntentQueue();
  const service = {
    store,
    intentQueue,
    logger,
    editOpSchema: EDIT_OP_SCHEMA,
    config,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = createPhase3Handlers(service, { intentQueue });
  const bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => ({
      ...spec,
      ...(handlers[spec.name] ? { handler: handlers[spec.name] } : {}),
    })),
  );
  service.bus = bus;
  return { root, store, intentQueue, service, bus, logs };
}

function call(env, op, params = {}) {
  return env.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'w31-quiz' } });
}
function injectAppendFailure(env, { code, message = 'injected quiz timeline append failure' } = {}) {
  const original = env.store.timelineStore.append.bind(env.store.timelineStore);
  env.store.timelineStore.append = () => {
    const err = new Error(message);
    if (code) err.code = code;
    throw err;
  };
  return () => {
    env.store.timelineStore.append = original;
  };
}
function quizEvents(env) {
  return env.store.timelineStore.readEvents().events.filter((event) => event.kind === 'quiz');
}

test('W31① quiz.draw：quiz 时间线 append 抛错仍返回成功、会话可用、告警可观察、无幻影事件', async () => {
  const env = makeEnv();
  const restore = injectAppendFailure(env);
  let draw;
  try {
    draw = await call(env, 'quiz.draw', { source: 'examples', lecture: 'l1', count: 1, seed: 1 });
  } finally {
    restore();
  }
  assert.equal(draw.ok, true, `draw 不应因辅助日志失败报错：${JSON.stringify(draw.error)}`);
  assert.equal(draw.data.count, 1);
  assert.equal(draw.data.items.length, 1);
  assert.match(draw.data.sessionId, /^qz-\d{13}-\d{3}$/);
  assert.deepEqual(
    Object.keys(draw.data).sort(),
    ['count', 'createdAt', 'items', 'sessionId'],
    '成功返回形状不被告警字段污染',
  );
  /* 正常事件缺失（append 失败）但无幻影；告警落有界缓冲与 logger。 */
  assert.equal(quizEvents(env).length, 0, 'append 失败不应留下半条 quiz 事件');
  assert.equal(env.store.timelineWarnings.length, 1);
  const warning = env.store.timelineWarnings[0];
  assert.equal(warning.kind, 'quiz');
  assert.equal(warning.stage, 'explicit-append');
  assert.equal(warning.code, 'timeline-append-failed');
  assert.match(warning.message, /injected quiz timeline append failure/);
  assert.deepEqual(env.store.getTimelineWarnings(), [warning], 'getTimelineWarnings 返回同一告警副本');
  assert.equal(env.logs.length, 1);
  assert.match(env.logs[0].msg, /时间线|timeline/i);
  assert.deepEqual(draw.diagnostics.warnings, [], '告警不进入总线 diagnostics.warnings（内部缓冲/日志可观察）');
  /* 会话已在内存：恢复 append 后同一 session 可正常交卷，history 记 1 条。 */
  const submit = await call(env, 'quiz.submit', {
    sessionId: draw.data.sessionId,
    answers: [{ blockId: draw.data.items[0].blockId, result: 'correct' }],
  });
  assert.equal(submit.ok, true, JSON.stringify(submit.error));
  assert.equal(submit.data.sessionId, draw.data.sessionId);
  assert.equal(submit.data.total, 1);
  assert.equal(submit.data.correct, 1);
  const history = await call(env, 'quiz.history', { lecture: 'l1' });
  assert.equal(history.ok, true, JSON.stringify(history.error));
  assert.equal(history.data.total, 1);
  assert.equal(history.data.items[0].sessionId, draw.data.sessionId);
});

test('W31② quiz.submit collected=0（既有错题跳过）：append 抛错仍成功、历史已提交、仅 quiz 告警、零写入', async () => {
  const env = makeEnv({ wrongbook: WRONGBOOK_ONE });
  const draw = await call(env, 'quiz.draw', { source: 'wrongbook', lecture: 'l1', count: 1, seed: 1 });
  assert.equal(draw.ok, true, JSON.stringify(draw.error));
  assert.equal(draw.data.items[0].blockId, 'l1-ex-1');
  assert.equal(quizEvents(env).length, 1, '正常 draw 恰 1 条 quiz 事件');
  const wrongbookBefore = fs.readFileSync(path.join(env.root, 'data/sidecar/wrongbook.json'), 'utf8');
  const restore = injectAppendFailure(env, { code: 'store/lock-timeout' });
  let submit;
  try {
    submit = await call(env, 'quiz.submit', {
      sessionId: draw.data.sessionId,
      answers: [{ blockId: draw.data.items[0].blockId, result: 'wrong' }],
    });
  } finally {
    restore();
  }
  assert.equal(submit.ok, true, `submit 不应因辅助日志失败报错：${JSON.stringify(submit.error)}`);
  assert.equal(submit.data.collected, 0);
  assert.equal(submit.data.wrong, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(submit.data, 'revision'), false, '无自动收题不返回 revision');
  assert.equal(
    fs.readFileSync(path.join(env.root, 'data/sidecar/wrongbook.json'), 'utf8'),
    wrongbookBefore,
    '既有错题本字节不变',
  );
  assert.equal(env.store.readSidecar('wrongbook').entries.length, 1);
  assert.equal(quizEvents(env).length, 1, 'submit 的 quiz 事件追加失败不留半条（仍只有 draw 1 条）');
  assert.equal(env.store.timelineWarnings.length, 1);
  const warning = env.store.timelineWarnings[0];
  assert.equal(warning.kind, 'quiz');
  assert.equal(warning.stage, 'explicit-append');
  assert.equal(warning.code, 'store/lock-timeout');
  assert.match(warning.message, /injected quiz timeline append failure/);
  assert.equal(env.logs.length, 1);
  const history = await call(env, 'quiz.history', { lecture: 'l1' });
  assert.equal(history.ok, true, JSON.stringify(history.error));
  assert.equal(history.data.total, 1, '交卷摘要已进历史（不因 append 失败回滚）');
  assert.equal(history.data.items[0].wrong, 1);
  assert.equal(history.data.items[0].collected, 0);
});

test('W31③ quiz.submit 自动收错题（collected=1）：wrongbook 已写盘、历史已提交、quiz 告警与 wrongbook 告警均可观察、返回成功', async () => {
  const env = makeEnv();
  const draw = await call(env, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 1, seed: 1 });
  assert.equal(draw.ok, true, JSON.stringify(draw.error));
  assert.equal(draw.data.items[0].blockId, 'l2-ex-1');
  assert.equal(quizEvents(env).length, 1);
  const restore = injectAppendFailure(env, { code: 'store/lock-timeout' });
  let submit;
  try {
    submit = await call(env, 'quiz.submit', {
      sessionId: draw.data.sessionId,
      answers: [{ blockId: draw.data.items[0].blockId, result: 'wrong' }],
    });
  } finally {
    restore();
  }
  assert.equal(submit.ok, true, `自动收错题已提交，不得因时间线失败报错：${JSON.stringify(submit.error)}`);
  assert.equal(submit.data.collected, 1);
  assert.equal(submit.data.wrong, 1);
  assert.equal(submit.data.revision, 1);
  assert.deepEqual(Object.keys(submit.data).sort(), [
    'collected',
    'correct',
    'ignored',
    'results',
    'revision',
    'sessionId',
    'total',
    'wrong',
  ]);
  const wrongbook = env.store.readSidecar('wrongbook');
  assert.equal(wrongbook.revision, 1);
  assert.equal(wrongbook.entries.length, 1);
  assert.equal(wrongbook.entries[0].id, 'wb-l2-l2-ex-1');
  assert.equal(wrongbook.entries[0].mastered, false);
  /* 先 wrongbook add（写盘成功但 timeline append 失败由 W4 记告警），再 quiz submit（本轮补丁记告警）。 */
  assert.equal(env.store.timelineWarnings.length, 2);
  assert.deepEqual(
    env.store.timelineWarnings.map((w) => [w.kind, w.stage]),
    [
      ['wrongbook', 'write'],
      ['quiz', 'explicit-append'],
    ],
  );
  assert.ok(env.store.timelineWarnings.every((w) => w.code === 'store/lock-timeout'));
  assert.equal(env.logs.length, 2, '两条告警都经 logger 记录');
  assert.equal(quizEvents(env).length, 1, 'quiz submit 追加失败不留半条，仍只有 draw 的 1 条');
  const history = await call(env, 'quiz.history', { lecture: 'l2' });
  assert.equal(history.ok, true, JSON.stringify(history.error));
  assert.equal(history.data.total, 1);
  assert.equal(history.data.items[0].collected, 1);
  assert.equal(history.data.items[0].revision, 1);
  /* 恢复 append 后下一次正常写入可继续追加事件；已有告警保留。 */
  const next = await call(env, 'quiz.draw', { source: 'wrongbook', lecture: 'l2', count: 1, seed: 2 });
  assert.equal(next.ok, true, JSON.stringify(next.error));
  assert.equal(quizEvents(env).length, 2, '恢复后新 draw 正常追加 1 条');
  assert.equal(env.store.timelineWarnings.length, 2, '后续成功操作不清空已有告警');
});

test('W31④ 正常路径回归：quiz.draw / quiz.submit（含自动收错题）各恰 1 条事件、零告警、零日志', async () => {
  const env = makeEnv();
  const draw = await call(env, 'quiz.draw', { source: 'examples', lecture: 'l1', count: 1, seed: 1 });
  assert.equal(draw.ok, true, JSON.stringify(draw.error));
  let events = quizEvents(env);
  assert.deepEqual(
    events.map((e) => e.op),
    ['draw'],
  );
  const correct = await call(env, 'quiz.submit', {
    sessionId: draw.data.sessionId,
    answers: [{ blockId: draw.data.items[0].blockId, result: 'correct' }],
  });
  assert.equal(correct.ok, true, JSON.stringify(correct.error));
  assert.equal(correct.data.collected, 0);
  events = quizEvents(env);
  assert.deepEqual(
    events.map((e) => e.op),
    ['draw', 'submit'],
  );
  const draw2 = await call(env, 'quiz.draw', { source: 'examples', lecture: 'l2', count: 1, seed: 1 });
  assert.equal(draw2.ok, true, JSON.stringify(draw2.error));
  const wrong = await call(env, 'quiz.submit', {
    sessionId: draw2.data.sessionId,
    answers: [{ blockId: draw2.data.items[0].blockId, result: 'wrong' }],
  });
  assert.equal(wrong.ok, true, JSON.stringify(wrong.error));
  assert.equal(wrong.data.collected, 1);
  events = quizEvents(env);
  assert.deepEqual(
    events.map((e) => e.op),
    ['draw', 'submit', 'draw', 'submit'],
  );
  assert.equal(env.store.timelineWarnings.length, 0);
  assert.equal(env.logs.length, 0);
  const allEvents = env.store.timelineStore.readEvents().events;
  assert.equal(
    allEvents.filter((e) => e.kind === 'wrongbook' && e.op === 'add').length,
    1,
    '自动收错题仍恰 1 条 wrongbook add',
  );
});

test('W31⑤ HostServiceStore 公开 recordTimelineWarning：有界 50 缓冲、logger、code/message 规范化、副本读取、内部别名保留', () => {
  const env = makeEnv();
  assert.equal(typeof env.store.recordTimelineWarning, 'function', 'Store 应公开 recordTimelineWarning');
  assert.equal(typeof env.store._recordTimelineWarning, 'function', '内部 _recordTimelineWarning 别名保留');
  assert.equal(env.logs.length, 0);
  const first = env.store.recordTimelineWarning('quiz', 'explicit-append', null);
  assert.equal(first.kind, 'quiz');
  assert.equal(first.stage, 'explicit-append');
  assert.equal(first.code, 'timeline-append-failed');
  assert.equal(first.message, 'timeline append failed');
  assert.equal(typeof first.at, 'string');
  let last = null;
  for (let i = 1; i <= 55; i += 1) {
    const error = new Error(`warning-${i}`);
    if (i % 2 === 1) error.code = 'store/lock-timeout';
    last = env.store.recordTimelineWarning('quiz', 'explicit-append', error);
  }
  assert.equal(last.code, 'store/lock-timeout', '奇数号错误带 code 原样记录');
  assert.equal(
    env.store.timelineWarnings.find((warning) => warning.message === 'warning-54').code,
    'timeline-append-failed',
    '偶数号错误无 code → 回落 timeline-append-failed',
  );
  /* 总推送 56 条 → 只保留最近 50 条（第 1 条与 warning-1..5 被裁掉，首条为 warning-6）。 */
  assert.equal(env.store.timelineWarnings.length, 50, '有界缓冲上限 50');
  assert.equal(env.store.timelineWarnings[0].message, 'warning-6');
  assert.equal(env.store.timelineWarnings.at(-1).message, 'warning-55');
  assert.equal(env.logs.length, 56, '每次 recordTimelineWarning 都经 logger.error 记录（含 null error）');
  assert.match(env.logs[0].msg, /时间线|timeline/i);
  assert.equal(env.logs[1].meta.code, 'store/lock-timeout');
  /* 超长 message 截到 300；读取副本不暴露内部数组；内部别名仍写同一缓冲。 */
  const capped = env.store.recordTimelineWarning('quiz', 'explicit-append', new Error('x'.repeat(400)));
  assert.equal(capped.message.length, 300);
  const copy = env.store.getTimelineWarnings();
  assert.equal(copy.length, 50);
  copy[0].message = 'mutated-copy';
  assert.notEqual(env.store.timelineWarnings[0].message, 'mutated-copy', 'getTimelineWarnings 返回副本');
  const alias = env.store._recordTimelineWarning('marks', 'write', new Error('alias-path'));
  assert.equal(alias.kind, 'marks');
  assert.equal(env.store.timelineWarnings.at(-1).message, 'alias-path');
  assert.equal(env.store.timelineWarnings.length, 50);
});
