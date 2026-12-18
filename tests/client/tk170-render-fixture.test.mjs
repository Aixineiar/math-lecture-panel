/* TK-170（D12-#1，P1，测试套件健康·非生产缺陷）可渲染最小夹具的验收用例。
 * 核验卡：REVIEW-VERIFY TK-170；修法卡：REVIEW-TASKS TK-170。
 *
 * 缺陷（D12-#1）：tests/client 既有的 React 桩只回 [null, noop]，组件体从不执行，组件体里的
 * 交互缺陷只能靠「切函数体出来执行」的探针间接看，闭包状态转移永远跑不到。TK-170 要求一份
 * 可渲染夹具：调用组件返回节点树，错误封面 / 空态文案 / 页签 × 条件这几类分支能被用例直接断言。
 *
 * 夹具见 tests/client/tk170-fixture.mjs（最小 hooks 运行时 + 假正文帧 + 桥消息注入）。
 * 本文件证明夹具真的在跑组件体：断言的是「组件渲染出来的节点树」，不是源码文本。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';

/* 一讲都没有：首屏停空封面，文案与引导句都要在树上 */
test('TK-170：夹具调用组件体拿到节点树，空态封面文案可断言', async (t) => {
  const fx = createPanelFixture({ lectures: [] });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(fx.text().includes('还没有打开任何页签'), true, '空态封面标题要在节点树里');
  assert.equal(
    fx.text().includes('在左侧总目录里点一讲，或者点第一行的题目汇总页。'),
    true,
    '空态引导句要在节点树里（组件体真的执行了）',
  );
  assert.equal(fx.docIds().length, 0, '没有讲次时不该有正文页签');
});

/* 取件失败：错误封面 + 重试动作 + 单页签也能关（TK-8 的回归口） */
test('TK-170：夹具跑出错误封面与重试动作（正文取件失败分支可观察）', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: {
      readLectureFile: async () => {
        throw new Error('readLectureFile failed: math-lecture/not-found');
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const text = fx.text();
  assert.equal(text.includes('正文取件失败'), true, '失败态封面标题');
  assert.equal(text.includes('math-lecture/not-found'), true, '错误原文要留在封面上');
  assert.ok(fx.find('重试'), '错误封面要有「重试」动作');
  assert.ok(fx.tabClose('第1讲'), '单页签失败态也要有 ×（否则只能整块重开）');
});

/* 页签 × 的条件：两个页签时每一条都能关 */
test('TK-170：页签 × 的条件分支可断言（多页签逐条有关闭钮）', async (t) => {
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

  assert.equal(fx.docIds().length, 2, '恢复两个页签');
  assert.ok(fx.tabButton('第1讲'), '第一个页签按「第N讲」渲染');
  assert.ok(fx.tabButton('第2讲'), '第二个页签按「第N讲」渲染');
  assert.ok(fx.tabClose('第1讲'), '多页签时第一个页签有关闭钮');
  assert.ok(fx.tabClose('第2讲'), '多页签时第二个页签有关闭钮');
});

/* 组件体交互真的可驱动：点关闭钮之后页签消失、单页签不再给 × */
test('TK-170：节点树上的控件能驱动组件状态（点 × 关掉一个页签）', async (t) => {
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

  const close = fx.tabClose('第1讲');
  assert.ok(close, '先确认有可点的关闭钮');
  fx.click(close);
  await fx.settle();

  assert.equal(fx.docIds().length, 1, '关掉一个还剩一个');
  assert.equal(fx.tabButton('第1讲'), null, '关掉的那个页签从页签栏消失');
  assert.equal(fx.tabClose('第2讲'), null, '只剩一个页签时不给 ×（免得误关，例外是失败态）');
});

/* 桥消息进得去组件体：正文 progress 上报要落到 sidecar 写入 */
test('TK-170：桥消息能进到组件体（progress 上报落 sidecar）', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const [docId] = fx.docIds();
  fx.emit(docId, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.3, origin: 'user' });
  await new Promise((resolve) => {
    setTimeout(resolve, 1700);
  });

  const writes = fx.api.calls.filter((call) => call.method === 'writeSidecar' && call.args[0] === 'progress');
  assert.equal(writes.length, 1, 'progress 上报要写一次 sidecar');
  const saved = writes[0].args[1] || {};
  assert.equal(saved.lectures && saved.lectures.l1 && saved.lectures.l1.blockId, 'l1-b05', '块 id 落盘');
});

/* 夹具自身的守卫：attachFrames 按阅读层的 key 认页签，挂不上就是夹具坏了 */
test('TK-170 夹具守卫：正文帧按页签挂上，桥发得出去', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const [docId] = fx.docIds();
  const layer = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-layer' && n.props.key === docId);
  assert.ok(layer, '阅读层节点要在树上');
  assert.ok(textOf(layer).length >= 0);
  assert.ok(fx.frames.has(docId), '有 frameUrl 的页签要挂上假帧');
  assert.deepEqual(fx.sentTo(docId), [], '挂帧本身不发消息');
});
