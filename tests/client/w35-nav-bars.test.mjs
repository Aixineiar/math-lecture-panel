/* W5 / D-29（原 #7/#8/#10、S-33）：bars 语义/即时 state、nav.jump pending/found、nav.tab close 回执。
 * 红前：bars value 与 state.ui.bars 反向且 applied 恒 true、state 要等 30s 心跳；nav.jump ratio 因
 * 阅读核心没有导出 scrollToRatio 全场景不滚动且 found=true 假阳性；新页签 blockId 假阴性；nav.tab
 * close 回执含已关页签、关非活动 changed=false。
 * 绿后按契约逐项断言（夹具不写真实数据）。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk, CHANNEL, VERSION } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function replyFrame(fx, docId, type, payload, matcher) {
  const req = fx
    .sentTo(docId)
    .filter((m) => m.type === type && (!matcher || matcher(m)))
    .pop();
  assert.ok(req, '前置：正文收到 ' + type + ' 请求');
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload },
  });
  return req;
}

async function tick(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

test('W5 D-29 bars：value=true 表示展开、state.ui.bars 同向且即时；applied 仅在真改变时 true；全屏 blocked', async (t) => {
  const stateReports = [];
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: {
      async stateReport(...args) {
        stateReports.push(args);
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.ok(stateReports.length >= 1, '挂载即上报 state.report');
  let ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(
    ui.bars,
    { query: true, tabs: true, reader: true, status: true },
    '初始四条都展开（state.ui.bars true）',
  );

  let panel = panelOf(fx);
  let reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'bars', value: { query: false, tabs: true, reader: true, status: true } },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.ok, true, 'ui.set bars 调用成功：' + JSON.stringify(reply.error));
  assert.equal(reply.data.applied, true, '真正改变时为 applied:true');
  assert.deepEqual(reply.data.changed, ['query'], '只切 query');
  await fx.settle();
  ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(
    ui.bars,
    { query: false, tabs: true, reader: true, status: true },
    'state.ui.bars 即时同向，不等 30s',
  );
  assert.equal(
    JSON.parse(fx.storage.getItem('mlp.panel.bars')).query,
    true,
    '内部 LS 仍存折叠标记（query=true 表示收起）',
  );

  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'bars', value: { query: false, tabs: true, reader: true, status: true } },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, false, '无变化 applied:false（不再恒 true）');

  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'bars', value: { query: false, tabs: false, reader: false, status: false } },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, true);
  assert.deepEqual(reply.data.changed, ['tabs', 'reader', 'status'], '其余三条折叠');
  await fx.settle();
  ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(ui.bars, { query: false, tabs: false, reader: false, status: false });

  /* 从 state 原样回填：四条 true = 展开，逐键一致（旧实现会反向折叠） */
  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'bars', value: { query: true, tabs: true, reader: true, status: true } },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, true);
  await fx.settle();
  ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(ui.bars, { query: true, tabs: true, reader: true, status: true }, '按 state 回填后逐键一致');

  /* 全屏：有效态全部隐藏 false；尝试展开被 blocked、不落存储，退出后恢复个人 bars */
  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'fullscreen', value: true },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, true);
  await fx.settle();
  ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(ui.bars, { query: false, tabs: false, reader: false, status: false }, '全屏四条均隐藏');
  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'bars', value: { query: true, tabs: true, reader: true, status: true } },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, false, '全屏下无法改变有效展开态 → applied:false');
  assert.deepEqual(reply.data.blocked, ['query', 'tabs', 'reader', 'status'], '被全屏挡下的键列入 blocked');
  assert.equal(JSON.parse(fx.storage.getItem('mlp.panel.bars')).query, false, '全屏不改个人 bars 存储');
  panel = panelOf(fx);
  reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.set',
    params: { key: 'fullscreen', value: false },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.data.applied, true);
  await fx.settle();
  ui = stateReports[stateReports.length - 1][4];
  assert.deepEqual(ui.bars, { query: true, tabs: true, reader: true, status: true }, '退出全屏恢复个人展开状态');
});

test('W5 D-29 nav.jump：活动已就绪 ratio 必须实际发 frame.scroll 并检查 applied；blockId>anchor>ratio', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  fx.emit(doc1, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();

  const panel = panelOf(fx);
  const pending = panel.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.jump',
    params: { lecture: 'l1', ratio: 0.5 },
    ctx: { caller: 'client' },
  });
  await tick(10);
  const frameReq = fx
    .sentTo(doc1)
    .filter((m) => m.type === 'frame' && m.payload && m.payload.action === 'scroll')
    .pop();
  assert.ok(frameReq, 'ratio 分支实际发送 frame.scroll（旧实现因核心缺 scrollToRatio 静默不滚）');
  assert.equal(frameReq.payload.scrollRatio, 0.5, 'scrollRatio=0.5');
  replyFrame(fx, doc1, 'frame', { ok: true, applied: true }, (m) => m.payload.action === 'scroll');
  const ok = await pending;
  assert.equal(ok.ok, true);
  assert.equal(ok.data.found, true, 'applied:true 才 found:true');
  assert.equal(ok.data.pending, false);
  assert.equal(ok.data.applied, true);

  /* 桥回 applied:false：found 必须 false，不能只看 doc.ready 假阳性 */
  const panel2 = panelOf(fx);
  const pending2 = panel2.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.jump',
    params: { lecture: 'l1', ratio: 0.7 },
    ctx: { caller: 'client' },
  });
  await tick(10);
  replyFrame(fx, doc1, 'frame', { ok: true, applied: false }, (m) => m.payload.action === 'scroll');
  const fail = await pending2;
  assert.equal(fail.ok, true);
  assert.equal(fail.data.found, false, 'applied:false 不假报成功');
  assert.equal(fail.data.applied, false);

  /* blockId 优先于 anchor/ratio：只发 jump，不再发 frame.scroll */
  const beforeFrame = fx.sentTo(doc1).filter((m) => m.type === 'frame' && m.payload.action === 'scroll').length;
  const panel3 = panelOf(fx);
  const pending3 = panel3.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.jump',
    params: { lecture: 'l1', blockId: 'l1-b03', anchor: 'a3', ratio: 0.2 },
    ctx: { caller: 'client' },
  });
  await tick(10);
  const jumpReq = fx
    .sentTo(doc1)
    .filter((m) => m.type === 'jump')
    .pop();
  assert.ok(jumpReq, '多目标时优先执行 blockId 的 jump');
  assert.equal(jumpReq.payload.blockId, 'l1-b03', 'jump 目标是 blockId');
  assert.equal(jumpReq.payload.anchor, '', 'block 优先时 anchor 不参与');
  replyFrame(fx, doc1, 'jump', { ok: true, found: true });
  const blockResult = await pending3;
  assert.equal(blockResult.data.found, true);
  assert.equal(
    fx.sentTo(doc1).filter((m) => m.type === 'frame' && m.payload.action === 'scroll').length,
    beforeFrame,
    'blockId 分支不再发 ratio 的 frame.scroll',
  );
});

test('W5 D-29 nav.jump：新页签 blockId/ratio 返回 pending:true，就绪后自动执行；不假报 found:true', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  fx.emit(doc1, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();

  const panel = panelOf(fx);
  const reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.jump',
    params: { lecture: 'l2', blockId: 'l2-b03' },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.ok, true);
  assert.equal(reply.data.found, false, '新页签不能假报 found:true');
  assert.equal(reply.data.pending, true, '排队语义 pending:true');
  assert.equal(reply.data.tabOpened, true);
  fx.render();
  await fx.settle();
  const doc2 = fx.docIds().find((id) => id !== doc1);
  assert.ok(doc2, 'l2 页签创建');
  fx.emit(doc2, 'ready', { blocks: [], capabilities: CAPS });
  await tick(30);
  fx.render();
  const jumpReq = fx
    .sentTo(doc2)
    .filter((m) => m.type === 'jump')
    .pop();
  assert.ok(jumpReq, 'l2 ready 后补发 jump');
  assert.equal(jumpReq.payload.blockId, 'l2-b03', '补跳目标是请求的 blockId');
  replyFrame(fx, doc2, 'jump', { ok: true, found: true });

  /* ratio 变体的新页签：同样 pending，就绪后发 frame.scroll */
  const panel2 = panelOf(fx);
  const reply2 = await panel2.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.jump',
    params: { lecture: 'l7', ratio: 0.25 },
    ctx: { caller: 'client' },
  });
  assert.equal(reply2.data.found, false);
  assert.equal(reply2.data.pending, true);
  fx.render();
  await fx.settle();
  const doc7 = fx.docIds().find((id) => id !== doc1 && id !== doc2);
  assert.ok(doc7, 'l7 页签创建');
  fx.emit(doc7, 'ready', { blocks: [], capabilities: CAPS });
  await tick(30);
  fx.render();
  const scrollReq = fx
    .sentTo(doc7)
    .filter((m) => m.type === 'frame' && m.payload && m.payload.action === 'scroll')
    .pop();
  assert.ok(scrollReq, 'l7 ready 后补发 frame.scroll');
  assert.equal(scrollReq.payload.scrollRatio, 0.25);
  replyFrame(fx, doc7, 'frame', { ok: true, applied: true }, (m) => m.payload.action === 'scroll');
});

test('W5 D-29 nav.tab close：回执 openTabs 取剩余页签，changed 覆盖 activeKey 与集合变化', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  const closeInactive = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.tab',
    params: { action: 'close', target: 'lecture', key: 'l2' },
    ctx: { caller: 'client' },
  });
  assert.equal(closeInactive.ok, true, '关闭非活动页签成功：' + JSON.stringify(closeInactive.error));
  assert.deepEqual(closeInactive.data.openTabs, [{ kind: 'lecture', key: 'l1', view: 'text' }], '回执不含已关闭 l2');
  assert.equal(closeInactive.data.changed, true, '关闭非活动页签也算 changed（集合变化）');
  assert.equal(panelOf(fx).docTabsRef.current.length, 1, '本地页签已移除 l2');

  const panel2 = panelOf(fx);
  const closeActive = await panel2.aiOperationBus.dispatch({
    v: 1,
    op: 'nav.tab',
    params: { action: 'close', target: 'lecture', key: 'l1' },
    ctx: { caller: 'client' },
  });
  assert.equal(closeActive.ok, true);
  assert.deepEqual(closeActive.data.openTabs, [], '活动页签关闭后回执为空表');
  assert.equal(closeActive.data.activeKey, '', '活动页签为空');
  assert.equal(closeActive.data.changed, true, '关闭活动页签 changed:true');
});
