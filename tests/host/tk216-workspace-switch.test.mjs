/* 多工作区 Host（docs/workspaces-design.md §3.4/§3.5/§4）：切换隔离、缓存失效、旧游标、
 * 瞬态重置、失败保护、持久化与工具面跟随。全部夹具落系统临时目录（mkdtemp），不读写真实 data/、out/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DigestCache,
  LectureFileCache,
  MathLectureService,
  createNxHandlers,
  renderDigestDocument,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { buildToolDefinitions } from '../../src/plugin/math-lecture/lib/tools.mjs';
import {
  NOW,
  applyService,
  baseConfig,
  dispatch,
  makeTempRoot,
  seedLegacyRoot,
  seedWorkspace,
  writeJson,
} from './workspace-fixture.mjs';

const hasTimelineFile = (sidecarDir) => {
  const dir = path.join(sidecarDir, 'timeline');
  return fs.existsSync(dir) && fs.readdirSync(dir).some((name) => /^timeline-.*\.jsonl$/.test(name));
};
const hasBackupFile = (sidecarDir, kind) => {
  const dir = path.join(sidecarDir, 'backup');
  return (
    fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.startsWith(`${kind}-rev-`) && name.endsWith('.json'))
  );
};

test('切换隔离：有效配置/Store 分叉、default 沿用 base sidecar、B 独立 sidecar/timeline/backup、切回 A 数据仍在', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { name: '高数讲义', marker: 'ALPHA', lectures: ['l1', 'l2'] });
  seedWorkspace(root, 'linear-algebra', { name: '线代强化', marker: 'BETA', lectures: ['l1'] });
  const base = baseConfig(root);
  const service = applyService(t, base);

  const initialStore = service.store;
  const initialConfig = service.config;
  const initialDigest = service.digestCache;
  const initialFile = service.lectureFileCache;
  const initialQueue = service.intentQueue;
  const initialBus = service.operationBus;
  const chapters = service.chapters;
  const editOpSchema = service.editOpSchema;
  const logger = service.logger;

  assert.equal(service.baseConfig.projectDir, root);
  assert.equal(service.baseConfig.outDir, 'out');
  assert.equal(service.baseConfig.sidecarDir, 'data/sidecar');
  assert.equal(service.activeWorkspace.id, 'default');
  assert.equal(service.activeWorkspace.legacy, false);
  assert.equal(path.resolve(root, service.config.outDir), path.join(root, 'out', 'default'));
  assert.equal(path.resolve(root, service.config.contentDir), path.join(root, 'out', 'default', 'content'));
  assert.equal(service.config.sidecarDir, 'data/sidecar');
  assert.equal(service.store.outDir, path.join(root, 'out', 'default'));
  assert.equal(service.store.sidecarDir, path.join(root, 'data', 'sidecar'));
  assert.equal(service.store.contentDir, path.join(root, 'out', 'default', 'content'));

  /* ── A（default）：写进度两次（触发 backup）+ 书签 ── */
  const p1 = await dispatch(service, 'progress.set', {
    lecture: 'l1',
    blockId: 'l1-card-1',
    anchor: 'a1',
    scrollRatio: 0.5,
  });
  assert.equal(p1.ok, true, JSON.stringify(p1.error));
  const p2 = await dispatch(service, 'progress.set', {
    lecture: 'l1',
    blockId: 'l1-card-1',
    anchor: 'a1',
    scrollRatio: 0.75,
  });
  assert.equal(p2.ok, true, JSON.stringify(p2.error));
  const bm = await dispatch(service, 'bookmarks.upsert', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    anchor: 'ex-l1-1',
    title: 'A书签',
    note: 'alpha',
  });
  assert.equal(bm.ok, true, JSON.stringify(bm.error));
  assert.equal(service.store.readSidecar('progress').lectures.l1.scrollRatio, 0.75);

  const baseSidecar = path.join(root, 'data', 'sidecar');
  assert.ok(fs.existsSync(path.join(baseSidecar, 'progress.json')));
  assert.ok(fs.existsSync(path.join(baseSidecar, 'bookmarks.json')));
  assert.ok(hasBackupFile(baseSidecar, 'progress'), 'A 的 backup 落 base sidecarDir/backup');
  assert.ok(hasTimelineFile(baseSidecar), 'A 的 timeline 落 base sidecarDir/timeline');
  assert.equal(fs.existsSync(path.join(baseSidecar, 'workspaces')), false, 'default 不写 workspaces/default 子目录');

  /* ── 切 B：所有按 service 缓存的实例换新，配置/Store 指向 out/linear-algebra ── */
  const snapB = await service.switchWorkspace('linear-algebra');
  assert.equal(snapB.activeId, 'linear-algebra');
  assert.deepEqual(
    snapB.workspaces.map((workspace) => workspace.id),
    ['default', 'linear-algebra'],
  );
  assert.equal(service.activeWorkspace.id, 'linear-algebra');
  assert.notStrictEqual(service.store, initialStore);
  assert.notStrictEqual(service.config, initialConfig);
  assert.notStrictEqual(service.digestCache, initialDigest);
  assert.notStrictEqual(service.lectureFileCache, initialFile);
  assert.notStrictEqual(service.intentQueue, initialQueue);
  assert.notStrictEqual(service.operationBus, initialBus);
  assert.strictEqual(service.bus, service.operationBus, 'bus 与 operationBus 同一对象');
  assert.strictEqual(service.chapters, chapters, 'chapters 项目级跨区不变');
  assert.strictEqual(service.editOpSchema, editOpSchema);
  assert.strictEqual(service.logger, logger);
  assert.equal(service.baseConfig.outDir, 'out', 'baseConfig 永不修改');

  const wsB = path.join(root, 'out', 'linear-algebra');
  const sidecarB = path.join(root, 'data', 'sidecar', 'workspaces', 'linear-algebra');
  assert.equal(path.resolve(root, service.config.outDir), wsB);
  assert.equal(path.resolve(root, service.config.contentDir), path.join(wsB, 'content'));
  assert.equal(service.config.sidecarDir, sidecarB);
  assert.equal(service.config.lectureSourceDir, '');
  assert.equal(service.store.outDir, wsB);
  assert.equal(service.store.dataDir, path.join(wsB, 'data'));
  assert.equal(service.store.contentDir, path.join(wsB, 'content'));
  assert.equal(service.store.sidecarDir, sidecarB);
  assert.equal(service.store.timelineStore.sidecarDir, sidecarB);
  assert.equal(initialQueue.stats().disposed, true, '旧 IntentQueue 被 dispose');
  assert.equal(initialStore.readSidecar('progress').lectures.l1.scrollRatio, 0.75, '旧 store 未被清空，只是不再活动');

  /* B 读到空学习数据（revision 0），索引/正文是 B 的内容。 */
  const bProgress = service.store.readSidecar('progress');
  assert.equal(bProgress.revision, 0);
  assert.deepEqual(bProgress.lectures, {});
  const bBookmarks = service.store.readSidecar('bookmarks');
  assert.equal(bBookmarks.revision, 0);
  assert.deepEqual(bBookmarks.entries, []);
  assert.deepEqual(
    service.store.readIndex().lectures.map((lecture) => lecture.title),
    ['BETA l1'],
  );
  assert.match((await service.readLectureFile('l1')).html, /BETA BODY l1/);

  /* ── B 写自己的进度/书签：落 workspaces/linear-algebra，不碰 A 的 base 文件 ── */
  for (const ratio of [0.2, 0.9]) {
    const res = await dispatch(service, 'progress.set', {
      lecture: 'l1',
      blockId: 'l1-card-1',
      anchor: 'b1',
      scrollRatio: ratio,
    });
    assert.equal(res.ok, true, JSON.stringify(res.error));
  }
  const resBm = await dispatch(service, 'bookmarks.upsert', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    anchor: 'ex-l1-1',
    title: 'B书签',
    note: 'beta',
  });
  assert.equal(resBm.ok, true, JSON.stringify(resBm.error));
  assert.equal(service.store.readSidecar('progress').lectures.l1.scrollRatio, 0.9);
  assert.ok(fs.existsSync(path.join(sidecarB, 'progress.json')));
  assert.ok(fs.existsSync(path.join(sidecarB, 'bookmarks.json')));
  assert.ok(hasBackupFile(sidecarB, 'progress'), 'B 的 backup 落 B 的 sidecarDir/backup');
  assert.ok(hasTimelineFile(sidecarB), 'B 的 timeline 落 B 的 sidecarDir/timeline');

  const diskAProgress = JSON.parse(fs.readFileSync(path.join(baseSidecar, 'progress.json'), 'utf8'));
  assert.equal(diskAProgress.lectures.l1.scrollRatio, 0.75, 'B 的写入不污染 A 的进度文件');
  const diskABm = JSON.parse(fs.readFileSync(path.join(baseSidecar, 'bookmarks.json'), 'utf8'));
  assert.deepEqual(
    diskABm.entries.map((entry) => entry.title),
    ['A书签'],
  );
  const diskBProgress = JSON.parse(fs.readFileSync(path.join(sidecarB, 'progress.json'), 'utf8'));
  assert.equal(diskBProgress.lectures.l1.scrollRatio, 0.9);
  const pointer = JSON.parse(fs.readFileSync(path.join(baseSidecar, 'active-workspace.json'), 'utf8'));
  assert.equal(pointer.activeId, 'linear-algebra');

  /* ── 切回 A：A 的学习数据原样可读；B 的已落盘仍在 ── */
  const snapA = await service.switchWorkspace('default');
  assert.equal(snapA.activeId, 'default');
  assert.equal(service.activeWorkspace.id, 'default');
  assert.equal(service.store.outDir, path.join(root, 'out', 'default'));
  assert.equal(service.store.sidecarDir, baseSidecar);
  assert.equal(service.config.sidecarDir, 'data/sidecar');
  const aProgress = await service.readSidecar('progress');
  assert.equal(aProgress.lectures.l1.scrollRatio, 0.75);
  const aBookmarks = await service.readSidecar('bookmarks');
  assert.deepEqual(
    aBookmarks.entries.map((entry) => entry.title),
    ['A书签'],
  );
  assert.match((await service.readLectureFile('l1')).html, /ALPHA BODY l1/);
  const diskBProgress2 = JSON.parse(fs.readFileSync(path.join(sidecarB, 'progress.json'), 'utf8'));
  assert.equal(diskBProgress2.lectures.l1.scrollRatio, 0.9, '切回 A 不删除 B 的学习数据');
});

test('缓存与旧游标：A→B 缓存换新、同 key 读 B 内容、旧 token digest-expired、salt 唯一、未完成旧 renderDigest 不污染 B', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { marker: 'ALPHA', lectures: ['l1'] });
  seedWorkspace(root, 'b', { marker: 'BETA', lectures: ['l1'] });
  const service = applyService(t, baseConfig(root));

  assert.equal((await service.listLectures()).index.lectures[0].title, 'ALPHA l1');
  const aFile = await service.readLectureFile('l1');
  assert.match(aFile.html, /ALPHA BODY l1/);
  const oldFileCache = service.lectureFileCache;
  const oldDigestCache = service.digestCache;
  const oldStore = service.store;
  assert.equal(oldFileCache.map.has('l1'), true);

  const aRender = await renderDigestDocument(service.store, {}, service.digestCache);
  assert.match(aRender.response.html, /ALPHA/);
  assert.doesNotMatch(aRender.response.html, /BETA/);
  const aToken = aRender.token;
  assert.equal(oldDigestCache.has(aToken), true);

  /* 旧工作区发起一次异步 renderDigest（另一个 filter → 缓存未命中 → 让出事件循环），
   * 在它完成前切换工作区：旧任务捕获的是旧 store/旧 cache，不得写进新缓存。 */
  const pending = service.renderDigest({ scope: 'examples' });
  const inFlight = await service.switchWorkspace('b');
  assert.equal(inFlight.activeId, 'b');
  assert.notStrictEqual(service.store, oldStore);
  assert.notStrictEqual(service.digestCache, oldDigestCache);
  assert.notStrictEqual(service.lectureFileCache, oldFileCache);
  assert.equal(service.digestCache.size, 0, '切换瞬间新 digest 缓存为空');
  assert.equal(oldDigestCache.size, 1, '旧 digest 缓存未被原地清空');

  const pendingResult = await pending;
  assert.match(pendingResult.html, /ALPHA/, '旧任务仍按旧工作区数据完成');
  assert.doesNotMatch(pendingResult.html, /BETA/);
  assert.equal(oldDigestCache.size, 2, '旧任务只写旧缓存实例');
  assert.equal(service.digestCache.size, 0, '旧任务不污染新工作区缓存');

  /* 同 key l1：B 读到 B 的正文；旧缓存实例保留 A 的内容（不原地清空）。 */
  const bFile = await service.readLectureFile('l1');
  assert.match(bFile.html, /BETA BODY l1/);
  assert.doesNotMatch(bFile.html, /ALPHA BODY/);
  assert.notEqual(bFile.html, aFile.html);
  assert.equal(oldFileCache.map.has('l1'), true);
  assert.equal(service.lectureFileCache.map.has('l1'), true);
  assert.notEqual(oldFileCache.map.get('l1').stamp, service.lectureFileCache.map.get('l1').stamp);

  /* A 的旧游标在 B 调 renderDigestChunk → digest-expired。 */
  await assert.rejects(
    service.renderDigestChunk(JSON.stringify({ token: aToken, index: 1 })),
    (err) => err.code === 'math-lecture/digest-expired',
  );

  /* B 渲染出自己的内容；同内容同 filter 在不同缓存实例上 token 不同（salt 唯一）。 */
  const bRender = await renderDigestDocument(service.store, {}, service.digestCache);
  assert.match(bRender.response.html, /BETA/);
  assert.doesNotMatch(bRender.response.html, /ALPHA/);
  assert.notEqual(bRender.token, aToken, '新缓存 salt 使同内容/filter 的 token 不同');
  const t1 = (await renderDigestDocument(service.store, {}, new DigestCache())).token;
  const t2 = (await renderDigestDocument(service.store, {}, new DigestCache())).token;
  assert.notEqual(t1, t2, '每个 DigestCache 实例 salt 唯一');
  assert.notEqual(t1, bRender.token);
  assert.equal(bRender.response.mode, 'full');
  assert.equal(bRender.response.nextCursor, null);
});

test('瞬态重置：quiz 历史清空/旧 session 不可交卷、data.batch 幂等键不跨区回放、undo/edit/state 槽清空、旧 IntentQueue 挂起 poll 空页 resolve', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { marker: 'ALPHA', lectures: ['l1'] });
  seedWorkspace(root, 'linear-algebra', { marker: 'BETA', lectures: ['l1'] });
  const service = applyService(t, baseConfig(root));

  /* ── A：quiz 会话/历史、undo 栈、惰性 state/edit 槽、data.batch 幂等缓存 ── */
  const quizA = await dispatch(service, 'quiz.draw', { source: 'examples', count: 1, lecture: 'l1', seed: 1 });
  assert.equal(quizA.ok, true, JSON.stringify(quizA.error));
  assert.equal(quizA.data.items.length, 1);
  const sessionA = quizA.data.sessionId;
  const submitA = await dispatch(service, 'quiz.submit', {
    sessionId: sessionA,
    answers: [{ blockId: quizA.data.items[0].blockId, result: 'correct' }],
  });
  assert.equal(submitA.ok, true, JSON.stringify(submitA.error));
  assert.equal(submitA.data.correct, 1);
  const histA = await dispatch(service, 'quiz.history', {});
  assert.equal(histA.ok, true);
  assert.equal(histA.data.total, 1, 'A 有 1 条 quiz 历史');

  const progressA = await dispatch(service, 'progress.set', {
    lecture: 'l1',
    blockId: 'l1-card-1',
    anchor: 'a1',
    scrollRatio: 0.4,
  });
  assert.equal(progressA.ok, true, JSON.stringify(progressA.error));
  assert.ok(service.phase2UndoStacks instanceof Map && service.phase2UndoStacks.size > 0);
  service.phase2StateSeq = 3;
  service.phase2StateSnapshot = { at: NOW, activeTab: null };
  service.phase3EditStacks = new Map([['l1', { undo: [{ opId: 'op-a' }], redo: [] }]]);

  const batchParams = {
    idempotencyKey: 'ws-shared-key',
    stopOnError: false,
    steps: [{ op: 'data.remove', params: { kind: 'bookmarks', ids: ['missing-1'], acknowledge: true } }],
  };
  const firstBatch = await dispatch(service, 'data.batch', batchParams, { acknowledge: true });
  assert.equal(firstBatch.ok, true, JSON.stringify(firstBatch.error));
  assert.equal(firstBatch.data.committed, 1);
  assert.equal(firstBatch.diagnostics.replayed, false, 'A 首次 batch 未回放');
  const replayA = await dispatch(service, 'data.batch', batchParams, { acknowledge: true });
  assert.equal(replayA.ok, true);
  assert.equal(replayA.diagnostics.replayed, true, '前置：A 内同键同参确实命中幂等缓存');

  /* 旧 IntentQueue 上挂起一个长轮询（waitMs 25000）。 */
  const oldQueue = service.intentQueue;
  const pendingPoll = oldQueue.pollIntents({ sinceSeq: oldQueue.stats().seq, waitMs: 25000 });
  assert.equal(oldQueue.stats().waiters, 1, '前置：旧队列有一个挂起 poll waiter');

  /* ── 切换 B ── */
  await service.switchWorkspace('linear-algebra');
  assert.notStrictEqual(service.intentQueue, oldQueue);
  assert.equal(oldQueue.stats().disposed, true);
  assert.equal(oldQueue.stats().waiters, 0);
  assert.equal(oldQueue.stats().pending, 0);
  const freshQueue = service.intentQueue.stats();
  assert.deepEqual(
    {
      seq: freshQueue.seq,
      size: freshQueue.size,
      pending: freshQueue.pending,
      waiters: freshQueue.waiters,
      disposed: freshQueue.disposed,
    },
    { seq: 0, size: 0, pending: 0, waiters: 0, disposed: false },
    '新 IntentQueue 统计从 0 开始',
  );
  const pollResult = await pendingPoll;
  assert.deepEqual(pollResult.items, [], '旧队列挂起的长轮询以空页 resolve');
  assert.equal(pollResult.nextSeq, oldQueue.stats().seq);

  /* 4 个惰性槽清回 undefined。 */
  assert.equal(service.phase2UndoStacks, undefined);
  assert.equal(service.phase3EditStacks, undefined);
  assert.equal(service.phase2StateSeq, undefined);
  assert.equal(service.phase2StateSnapshot, undefined);

  /* quiz：B 的历史为空；A 的 sessionId 不可交卷。 */
  const histB = await dispatch(service, 'quiz.history', {});
  assert.equal(histB.ok, true);
  assert.equal(histB.data.total, 0, 'B 下 quiz 历史为空');
  assert.deepEqual(histB.data.items, []);
  const submitOld = await dispatch(service, 'quiz.submit', {
    sessionId: sessionA,
    answers: [{ blockId: 'l1-ex-1', result: 'correct' }],
  });
  assert.equal(submitOld.ok, false, 'A 的旧 quiz session 不得在 B 交卷');
  assert.match(submitOld.error.message, /quiz session .* not found/);

  /* undo 栈：B 下为空。 */
  const undoB = await dispatch(service, 'data.undo', { kind: 'progress', steps: 1 });
  assert.equal(undoB.ok, false);
  assert.match(undoB.error.message, /undo stack is empty/);

  /* data.batch：B 下同 key 同参不命中 A 的结果（不 replay，真实执行）。 */
  const batchB = await dispatch(service, 'data.batch', batchParams, { acknowledge: true });
  assert.equal(batchB.ok, true, JSON.stringify(batchB.error));
  assert.equal(batchB.data.committed, 1);
  assert.equal(batchB.diagnostics.replayed, false, 'data.batch 幂等缓存不得跨工作区命中');

  /* 切回 A 也不复活旧缓存：A 的幂等结果/quiz 历史/撤销栈都已在离开时清空。 */
  await service.switchWorkspace('default');
  const histBack = await dispatch(service, 'quiz.history', {});
  assert.equal(histBack.data.total, 0, '切回 A 后 quiz 历史也不复活');
  const batchBack = await dispatch(service, 'data.batch', batchParams, { acknowledge: true });
  assert.equal(batchBack.ok, true);
  assert.equal(batchBack.diagnostics.replayed, false, '切回 A 后幂等缓存已清空（不复活旧结果）');
});

test('切换失败保持原状态：目标索引损坏映射为 Store 错误；未构建工作区可切但为空；坏 workspace.json 被跳过', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { marker: 'ALPHA', lectures: ['l1', 'l2'] });
  seedWorkspace(root, 'broken', { marker: 'BROKEN' });
  fs.writeFileSync(path.join(root, 'out', 'broken', 'data', 'manifest.json'), '{broken', 'utf8');
  seedWorkspace(root, 'badshape', { marker: 'BADSHAPE' });
  writeJson(path.join(root, 'out', 'badshape', 'data', 'manifest.json'), { lectures: 'nope', chapters: [] });
  seedWorkspace(root, 'unbuilt', { built: false, name: '未构建' });
  seedWorkspace(root, 'mismatch', { metaId: 'other', marker: 'MISMATCH' });

  const service = applyService(t, baseConfig(root));
  const snapshotBefore = await service.listWorkspaces();
  assert.deepEqual(
    snapshotBefore.workspaces.map((workspace) => workspace.id),
    ['default', 'badshape', 'broken', 'unbuilt'],
    '坏 workspace.json（id 不一致）被跳过；索引损坏的目录仍在列表（built:true / lectureCount:0）',
  );
  const byId = new Map(snapshotBefore.workspaces.map((workspace) => [workspace.id, workspace]));
  assert.equal(byId.get('broken').built, true);
  assert.equal(byId.get('broken').lectureCount, 0);
  assert.equal(byId.get('badshape').built, true);
  assert.equal(byId.get('badshape').lectureCount, 0);
  assert.equal(byId.get('unbuilt').built, false);
  assert.equal(byId.get('unbuilt').lectureCount, 0);
  assert.equal(byId.get('unbuilt').name, '未构建');

  const before = {
    store: service.store,
    config: service.config,
    digest: service.digestCache,
    file: service.lectureFileCache,
    queue: service.intentQueue,
    bus: service.operationBus,
    active: service.activeWorkspace,
  };
  for (const [id, code] of [
    ['broken', 'store/config-corrupt'],
    ['badshape', 'store/missing-fields'],
  ]) {
    await assert.rejects(
      service.switchWorkspace(id),
      (err) => {
        assert.equal(err.code, code, `${id} 的索引损坏应映射为 ${code}`);
        assert.equal(err.message.includes(root), false, '错误消息脱敏，不泄露宿主机绝对路径');
        assert.equal(JSON.stringify(err.details).includes(root), false, 'details 同样脱敏');
        return true;
      },
      `${id} 的索引损坏应经 runStore/mapStoreError 抛出`,
    );
    assert.strictEqual(service.store, before.store, '失败后 store 不变');
    assert.strictEqual(service.config, before.config, '失败后 config 不变');
    assert.strictEqual(service.digestCache, before.digest);
    assert.strictEqual(service.lectureFileCache, before.file);
    assert.strictEqual(service.intentQueue, before.queue);
    assert.strictEqual(service.operationBus, before.bus);
    assert.strictEqual(service.bus, before.bus);
    assert.strictEqual(service.activeWorkspace, before.active);
    assert.equal(before.queue.stats().disposed, false, '失败不 dispose 当前队列');
    assert.equal((await service.listWorkspaces()).activeId, 'default');
  }
  assert.equal(
    fs.existsSync(path.join(root, 'data', 'sidecar', 'active-workspace.json')),
    false,
    '失败切换不写活动指针',
  );
  assert.equal(service.store.readIndex().lectures.length, 2, '旧活动区索引仍可读');
  assert.equal((await service.listLectures()).index.lectures[0].title, 'ALPHA l1');

  /* 未构建工作区：可切，索引为空、built:false，读取讲次明确 not-found。 */
  const snapUnbuilt = await service.switchWorkspace('unbuilt');
  assert.equal(snapUnbuilt.activeId, 'unbuilt');
  assert.equal(snapUnbuilt.workspaces.find((workspace) => workspace.id === 'unbuilt').built, false);
  assert.deepEqual(service.store.readIndex(), { lectures: [], chapters: [] });
  assert.deepEqual((await service.listLectures()).index, { lectures: [], chapters: [] });
  const missingLecture = await service.readLecture('l1').then(
    () => null,
    (err) => err,
  );
  assert.ok(missingLecture && missingLecture.code === 'math-lecture/not-found');
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'active-workspace.json'), 'utf8')).activeId,
    'unbuilt',
  );
  assert.equal(service.store.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'unbuilt'));

  /* 切回 default 正常。 */
  const back = await service.switchWorkspace('default');
  assert.equal(back.activeId, 'default');
  assert.equal(service.store.readIndex().lectures.length, 2);
});

test('持久化与工具面：切换后新 service 仍活动 B；catalog/工具/meta.health/export.run/recognizeFolder 全部跟随活动区', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { name: '高数讲义', marker: 'ALPHA', lectures: ['l1', 'l2'] });
  const sourceDir = path.join(root, 'raw-source');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, '第1讲.html'), '<html><body><h1>第一讲</h1></body></html>', 'utf8');
  seedWorkspace(root, 'b', { name: '线代强化', marker: 'BETA', lectures: ['l1'], sourceDir });
  const base = baseConfig(root);
  const service = applyService(t, base);

  const recA = await service.recognizeFolder();
  assert.equal(recA.error, 'directory-not-found', '默认区 lectureSourceDir 为空 → 旧软错误不变');

  const snap = await service.switchWorkspace('b');
  assert.equal(snap.activeId, 'b');
  assert.equal(service.config.lectureSourceDir, sourceDir, 'sourceDir 只影响识别默认目录');
  const recB = await service.recognizeFolder();
  assert.equal(recB.dir, sourceDir, 'recognizeFolder 默认目录跟随活动工作区');
  assert.equal(recB.error, undefined);

  const pointer = JSON.parse(fs.readFileSync(path.join(root, 'data', 'sidecar', 'active-workspace.json'), 'utf8'));
  assert.equal(pointer.schemaVersion, '1.0.0');
  assert.equal(pointer.activeId, 'b');
  assert.equal(Number.isNaN(Date.parse(pointer.updatedAt)), false);

  /* catalog.list 经 bus（legacy → service.listLectures）返回 B 索引。 */
  const listed = await dispatch(service, 'catalog.list', {});
  assert.equal(listed.ok, true, JSON.stringify(listed.error));
  assert.deepEqual(
    listed.data.index.lectures.map((lecture) => lecture.title),
    ['BETA l1'],
  );
  assert.equal(listed.data.recognition.dir, 'raw-source', '项目根外目录只留末级目录名（既有 ST-51 口径）');

  /* AI 工具：每次 execute 动态取 service.operationBus.dispatch → 自动跟随活动区。 */
  const catalogTool = buildToolDefinitions(service).find((definition) => definition.name === 'math_lecture_catalog');
  assert.ok(catalogTool, 'math_lecture_catalog 工具存在');
  const toolList = await catalogTool.execute({ action: 'list' });
  assert.deepEqual(
    toolList.index.lectures.map((lecture) => lecture.title),
    ['BETA l1'],
  );
  assert.equal(toolList.recognition.dir, 'raw-source');

  /* meta.health：config 是活动区有效配置；index/cache/intent 都来自新实例。 */
  const health = await dispatch(service, 'meta.health', {
    include: ['config', 'index', 'cache', 'intent'],
    revealPaths: true,
  });
  assert.equal(health.ok, true, JSON.stringify(health.error));
  assert.equal(health.data.index.lectures, 1);
  assert.equal(health.data.index.builtAt, NOW);
  assert.equal(path.resolve(health.data.config.projectDir, health.data.config.outDir), path.join(root, 'out', 'b'));
  assert.equal(
    path.resolve(health.data.config.projectDir, health.data.config.contentDir),
    path.join(root, 'out', 'b', 'content'),
  );
  assert.equal(health.data.config.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'b'));
  assert.equal(health.data.config.lectureSourceDir, sourceDir);
  assert.equal(health.data.cache.entries, 0);
  assert.equal(health.data.intent.seq, 0);
  assert.equal(health.data.intent.disposed, false);

  /* export.run：产物落 <workspace>/export，outputFile 相对 projectDir。 */
  const exported = await dispatch(service, 'export.run', {
    lecture: 'l1',
    include: ['edit-overlay'],
    acknowledge: true,
  });
  assert.equal(exported.ok, true, JSON.stringify(exported.error));
  assert.equal(exported.data.outputFile, 'out/b/export/l1.html');
  const exportFile = path.join(root, 'out', 'b', 'export', 'l1.html');
  assert.ok(fs.existsSync(exportFile));
  assert.match(fs.readFileSync(exportFile, 'utf8'), /BETA/);
  assert.equal(fs.existsSync(path.join(root, 'out', 'default', 'export')), false, '导出不落旧工作区');

  /* 持久化：重新 apply 一个新 service，活动区仍是 B（从 active-workspace.json 读回）。 */
  const service2 = applyService(t, base);
  assert.equal(service2.activeWorkspace.id, 'b');
  assert.equal(path.resolve(root, service2.config.outDir), path.join(root, 'out', 'b'));
  assert.equal(service2.store.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'b'));
  assert.equal(service2.config.lectureSourceDir, sourceDir);
  assert.equal((await service2.listWorkspaces()).activeId, 'b');
  assert.deepEqual(
    (await service2.listLectures()).index.lectures.map((lecture) => lecture.title),
    ['BETA l1'],
  );
  const listed2 = await dispatch(service2, 'catalog.list', {});
  assert.equal(listed2.ok, true, JSON.stringify(listed2.error));
  assert.deepEqual(
    listed2.data.index.lectures.map((lecture) => lecture.title),
    ['BETA l1'],
  );
});

test('旧夹具兼容：Object.create 手工装配的 service 无 activeWorkspace/workspaceManager 时新 RPC 懒建可用', async (t) => {
  const root = makeTempRoot(t);
  seedLegacyRoot(root, { marker: 'LEGACY', lectures: ['l1'] });
  seedWorkspace(root, 'other', { marker: 'OTHER', lectures: ['l1'] });
  const cfg = baseConfig(root);
  const store = new Store(cfg);

  const service = Object.create(MathLectureService.prototype);
  service.config = cfg;
  service.store = store;
  service.logger = { error() {} };
  service.digestCache = new DigestCache();
  service.lectureFileCache = new LectureFileCache();
  service.chapters = [];
  service.intentQueue = new IntentQueue();
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  t.after(() => service.dispose());

  assert.equal(service.activeWorkspace, undefined, '前置：旧夹具没有新字段');
  assert.equal(service.workspaceManager, undefined);

  /* 旧方法不依赖新字段；新 RPC 懒建并按 store.outDir 推断当前活动区（legacy default）。 */
  assert.equal((await service.listLectures()).index.lectures[0].title, 'LEGACY l1');
  const listed = await service.listWorkspaces();
  assert.equal(listed.activeId, 'default');
  assert.deepEqual(
    listed.workspaces.map((workspace) => workspace.id),
    ['default', 'other'],
  );
  assert.equal(listed.workspaces[0].legacy, true);

  const same = await service.switchWorkspace('default');
  assert.equal(same.activeId, 'default');
  assert.strictEqual(service.store, store, '同 id 幂等：旧夹具 store 不被替换');
  assert.strictEqual(service.config, cfg);

  const snap = await service.switchWorkspace('other');
  assert.equal(snap.activeId, 'other');
  assert.equal(service.store.outDir, path.join(root, 'out', 'other'));
  assert.equal(service.store.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'other'));
  assert.equal((await service.listLectures()).index.lectures[0].title, 'OTHER l1');
  assert.equal(service.baseConfig.projectDir, root);
  assert.equal(service.baseConfig.outDir, 'out');
  assert.equal(store.readIndex().lectures[0].title, 'LEGACY l1', '旧 store 未被改写');
});

test('活动指针写失败只告警不回滚：内存切换成功、listWorkspaces 仍报实际活动区', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { marker: 'ALPHA', lectures: ['l1'] });
  seedWorkspace(root, 'b', { marker: 'BETA', lectures: ['l1'] });
  const service = applyService(t, baseConfig(root));

  /* 把指针路径占成非空目录：atomicWrite 的 rename 必失败 → 走「只记录日志、不回滚内存」分支。 */
  const pointerPath = path.join(root, 'data', 'sidecar', 'active-workspace.json');
  fs.mkdirSync(path.join(pointerPath, 'blocker'), { recursive: true });
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  let snap;
  try {
    snap = await service.switchWorkspace('b');
  } finally {
    console.error = originalError;
  }
  assert.equal(snap.activeId, 'b');
  assert.equal(service.activeWorkspace.id, 'b');
  assert.equal(service.store.outDir, path.join(root, 'out', 'b'));
  assert.equal(service.config.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'b'));
  assert.ok(
    logged.some((args) => args[1] === 'active workspace pointer write failed'),
    '指针写失败经 logger 记录',
  );
  assert.equal((await service.listWorkspaces()).activeId, 'b', '内存活动区是实际供数者，不被坏指针带偏');
  assert.match((await service.readLectureFile('l1')).html, /BETA BODY l1/);
});
