/* NX-05（W14 统一查询 UI，UP-1 第五波 · client UX）验收用例。
 * 规格权威：21-nx-ops-spec.md §2.3 query.unified / §2.5 ui.result / §3.4 nxRow /
 * §5.2 NX-05 六条 / §5.3 client 单写者链。方案依据：20-feature-timeline-plan §三～§六。
 * 裁决依据：D157 基线、D153（O1 空 targets / O2 offset）、D158（本波四项认收）D90（测试演进）。
 *
 * 手法：tk170 可渲染夹具真跑组件体（钩子运行时＋api 桩），面板对象取树上的 { panel }；
 * 统一查询的树／面包屑／行动作另用接缝里的纯函数直断（同一份实现，不另写模型）。
 * 意图队列用生产 createIntentConsumer 喂一条 intent 给面板 bus，走的就是
 * intentPoll → dispatch → intentAck 这条真实链路（不是绕过队列直接调 handler）。
 * 符号定位：不认行号，按 seam 名、节点类型名与文案取。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';
import { CLIENT_PATH } from './client-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = fs.readFileSync(CLIENT_PATH, 'utf8');
const SPEC = fs.readFileSync(path.join(ROOT, 'docs/spec/nx-ops-spec.md'), 'utf8');

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 3 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 3 },
  { number: 3, key: 'l3', title: '导数与微分', chapterId: 'ch2', outputFile: 'l3.html', blockCount: 3 },
];
const CH1 = '第一章 极限与连续';

/* 三个需求原文例子的 host 回包（形状取 §2.3 output，行取 §3.4 nxRow） */
const THIRD_LECTURE = {
  text: '第三讲',
  groups: [
    {
      type: 'lectures',
      items: [
        {
          lecture: 'l3',
          lectureNumber: 3,
          lectureTitle: '导数与微分',
          chapterId: 'ch2',
          chapterTitle: CH1,
          path: { chapterTitle: CH1, lectureLabel: '第3讲' },
        },
      ],
    },
    { type: 'examples', items: [] },
  ],
  total: 1,
  truncated: false,
  stats: {
    branches: [
      { type: 'lectures', count: 1 },
      { type: 'examples', count: 0 },
    ],
  },
};
const EXAMPLE_THREE = {
  text: '例三',
  groups: [
    {
      type: 'examples',
      items: [
        {
          lecture: 'l3',
          lectureNumber: 3,
          label: '例3.1',
          blockId: 'l3-ex-1',
          path: { chapterTitle: CH1, lectureLabel: '第3讲', blockLabel: '例3.1' },
        },
        {
          lecture: 'l1',
          lectureNumber: 1,
          label: '例1.1',
          blockId: 'l1-ex-1',
          path: { chapterTitle: CH1, lectureLabel: '第1讲', blockLabel: '例1.1' },
        },
      ],
    },
  ],
  total: 2,
  truncated: false,
  stats: { branches: [{ type: 'examples', count: 2 }] },
};
const TAG_HIT = {
  text: '易错',
  groups: [
    {
      type: 'tags',
      items: [
        {
          lecture: 'l2',
          lectureNumber: 2,
          title: '易错',
          targetCount: 2,
          entryId: 'tg-1',
          path: { lectureLabel: '第2讲' },
        },
        { lecture: '', title: '无目标标签', targetCount: 0, entryId: 'tg-2', path: { lectureLabel: '' } },
      ],
    },
  ],
  total: 2,
  truncated: false,
  stats: { branches: [{ type: 'tags', count: 2 }] },
};
const UNIFIED_BY_TEXT = { 第三讲: THIRD_LECTURE, 例三: EXAMPLE_THREE, 易错: TAG_HIT };

/* ── 取法（本文件自带一份，不改既有夹具） ── */
function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}
function nodeByName(node, name) {
  return walk(node).find((n) => n && typeof n.type === 'function' && n.type.name === name) || null;
}
function byClass(node, className) {
  return walk(node).find((n) => n && n.props && n.props.className === className) || null;
}
function clickableByText(node, needle) {
  return (
    walk(node).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === needle) || null
  );
}
function clickableContaining(node, needle) {
  return (
    walk(node).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).includes(needle)) || null
  );
}
function clickNode(node) {
  assert.ok(node && typeof node.props.onClick === 'function', '要点的节点不可点');
  node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {} });
}
function queryInput(fx) {
  return walk(fx.tree).find(
    (n) =>
      n &&
      n.props &&
      typeof n.props.onChange === 'function' &&
      typeof n.props.placeholder === 'string' &&
      n.props.placeholder.indexOf('第3讲') === 0,
  );
}
async function runQuery(fx, text) {
  queryInput(fx).props.onChange({ target: { value: text } });
  await fx.settle();
  clickNode(clickableByText(fx.tree, '查询'));
  await fx.settle();
}
/* 侧栏视图按钮：侧栏轨道上那个也叫「目录」的按钮不算，按 mlp-view 类名收口 */
function sideViewButton(node, label) {
  return (
    walk(node).find(
      (n) =>
        n &&
        n.props &&
        typeof n.props.onClick === 'function' &&
        String(n.props.className || '').includes('mlp-view') &&
        textOf(n).trim().indexOf(label) === 0,
    ) || null
  );
}
async function switchView(fx, label) {
  clickNode(sideViewButton(fx.tree, label));
  await fx.settle();
}
/* 结果面是 memo 子组件：夹具不执行子组件函数体，按它的 props 渲染一次再取控件（与 nx04 同口径） */
function paneTree(fx) {
  const node = nodeByName(fx.tree, 'QueryResultList');
  if (!node) return null;
  return typeof node.type === 'function' ? node.type(node.props) : node;
}
/* 三按钮那一行（总目录 / 例题 / 错题）：DOM 上就是 .mlp-tabs */
const tabsRow = (fx) => byClass(fx.tree, 'mlp-tabs');
function tabsSelected(fx) {
  const strip = tabsRow(fx);
  if (!strip) return null;
  return walk(strip).filter((n) => n && n.props && n.props.role === 'tab' && n.props['aria-selected']);
}
/* 记录覆盖层调用的桩（createApiStub 只记它自己的基础方法） */
function makeRecorder() {
  const calls = [];
  const wrap = (overrides) => {
    const out = {};
    for (const name of Object.keys(overrides || {})) {
      out[name] = (...args) => {
        calls.push({ method: name, args });
        return overrides[name](...args);
      };
    }
    return out;
  };
  return { calls, wrap, of: (method) => calls.filter((entry) => entry.method === method) };
}
function makeFixture(t, options = {}) {
  const recorder = makeRecorder();
  const overrides = Object.assign(
    {
      async queryUnified(text) {
        return UNIFIED_BY_TEXT[text] || { text, groups: [], total: 0, truncated: false, stats: { branches: [] } };
      },
    },
    options.api || {},
  );
  const fx = createPanelFixture({ lectures: LECTURES, api: recorder.wrap(overrides) });
  t.after(() => fx.dispose());
  fx.render();
  return { fx, recorder };
}

/* ─────────── ① 需求原文三例：树形态与跳转 ─────────── */
test('NX-05① 三例树形态：「第三讲」= 总目录→第三讲，「例三」= 总目录→第N讲→例三（讲次升序），标签行可展开', async (t) => {
  const { fx } = makeFixture(t);
  await fx.settle();
  const seam = fx.helpers;

  /* 纯函数直断：树是同一条实现（组件只查结果） */
  const third = seam.unifiedTreeOf(THIRD_LECTURE);
  assert.equal(third.nodes.length, 1, '「第三讲」只有一棵子树');
  assert.equal(third.nodes[0].label, '第3讲', '二级节点就是第三讲');
  assert.equal(third.nodes[0].title, '导数与微分');
  assert.equal(third.nodes[0].rows.length, 1);
  assert.equal(third.nodes[0].rows[0].typeLabel, '讲次');

  const examples = seam.unifiedTreeOf(EXAMPLE_THREE);
  assert.deepEqual(
    examples.nodes.map((node) => node.label),
    ['第1讲', '第3讲'],
    '多讲候选按讲次升序',
  );
  const row = examples.nodes[1].rows[0];
  assert.equal(row.label, '例3.1');
  assert.equal(row.breadcrumb, CH1 + ' › 第3讲 › 例3.1', '面包屑取 path 三段');
  assert.equal(row.action.kind, 'jump', '例题行经 openAndJump 跳块');

  const tags = seam.unifiedTreeOf(TAG_HIT);
  assert.equal(tags.nodes[0].rows[0].action.kind, 'tag', '标签行点开是展开 targets');
  assert.equal(tags.nodes[0].rows[0].action.name, '易错');
  assert.equal(tags.nodes[tags.nodes.length - 1].label, '其他', '没有讲次的行（空 targets 标签）归「其他」，不丢行');

  /* 渲染直断：查「第三讲」 */
  await runQuery(fx, '第三讲');
  const pane = paneTree(fx);
  assert.ok(pane, '结果面在树上');
  const paneText = textOf(pane);
  assert.ok(paneText.includes('总目录'), '结果面顶层是「总目录」');
  assert.ok(paneText.includes('第3讲 · 导数与微分（1 条）'), '二级是第三讲节点：' + paneText.slice(0, 160));
  assert.ok(paneText.includes('讲次'), '行尾带分支徽章');

  /* 点讲次节点：开讲次页签并 drill 到讲内目录 */
  clickNode(clickableContaining(pane, '第3讲 · 导数与微分'));
  await fx.settle();
  /* panel 每次渲染换一份：状态值要按当前帧重新取，ref 才是稳定的 */
  assert.equal(panelOf(fx).navLevel, 'lecture', '点讲次节点 drill 到讲内目录');
  assert.equal(
    panelOf(fx).docTabsRef.current.some((doc) => doc.kind === 'lecture' && doc.key === 'l3'),
    true,
    '第三讲页签已开',
  );

  /* 查「例三」：树为 总目录→第1讲→例1.1 / 总目录→第3讲→例3.1，点行跳块 */
  await runQuery(fx, '例三');
  const pane2 = paneTree(fx);
  assert.ok(textOf(pane2).includes('第1讲（1 条）'), '升序第一棵子树是第1讲');
  const tabsBefore = panelOf(fx).docTabsRef.current.length;
  /* 先点已开着的第三讲那一行：切过去而不是再开一个页签 */
  clickNode(clickableContaining(pane2, '例3.1'));
  await fx.settle();
  const cell = panelOf(fx);
  const active = cell.docTabsRef.current.find((doc) => doc.id === cell.docActiveRef.current);
  assert.equal(active && active.key, 'l3', '点例题行把活动页签切到第三讲（openAndJump）');
  assert.equal(cell.docTabsRef.current.length, tabsBefore, '目标讲次已开：切过去而不是再开一个页签');

  /* 再点第一讲那一行（该讲还没开）：开页签并把跳转记成 pending，交给 ready 处理器消费 */
  clickNode(clickableContaining(paneTree(fx), '例1.1'));
  await fx.settle();
  const opened = panelOf(fx).docTabsRef.current.find((doc) => doc.kind === 'lecture' && doc.key === 'l1');
  assert.ok(opened, '点例题行按需打开目标讲次的页签');
  assert.deepEqual(opened.pending, { blockId: 'l1-ex-1', anchor: '' }, '未就绪的页签把跳转记成 pending');

  /* 查标签名：标签行展开（queryTags 另取 targets） */
  const { fx: fx2 } = makeFixture(t, {
    api: {
      async queryTags(name) {
        return {
          items: [
            { lecture: 'l2', blockId: 'l2-ex-2', label: '例2.2', path: { lectureLabel: '第2讲', blockLabel: '例2.2' } },
          ],
          total: 1,
        };
      },
    },
  });
  await fx2.settle();
  await runQuery(fx2, '易错');
  const beforePane = textOf(paneTree(fx2));
  assert.equal(beforePane.includes('标签「易错」目标'), false, '展开前不显示目标列表');
  clickNode(clickableContaining(paneTree(fx2), '标签'));
  await fx2.settle();
  const afterPane = textOf(paneTree(fx2));
  assert.ok(afterPane.includes('标签「易错」目标 1 条'), '点标签行展开 targets：' + afterPane.slice(0, 200));
  assert.ok(afterPane.includes('例2.2'), '展开出的目标行在结果面里');
});

/* ─────────── ② 三按钮显隐 ─────────── */
test('NX-05② 三按钮只在目录面：四个列表视图与查询态 DOM 无 .mlp-tabs，回目录恢复且键盘导航可用', async (t) => {
  const { fx } = makeFixture(t);
  await fx.settle();
  assert.ok(tabsRow(fx), '前置：目录面有三按钮那一行');

  for (const label of ['书签', '标记', '进度', '识别']) {
    await switchView(fx, label);
    assert.equal(tabsRow(fx), null, label + ' 视图下 DOM 不许有 .mlp-tabs（D34/D48 项4）');
    await switchView(fx, '目录');
    assert.ok(tabsRow(fx), label + ' 视图回目录后三按钮恢复');
  }

  /* 查询态：结果面占侧栏时同样不铺三按钮 */
  await runQuery(fx, '例三');
  assert.ok(nodeByName(fx.tree, 'QueryResultList'), '前置：查询结果占住侧栏');
  assert.equal(tabsRow(fx), null, '查询态下 DOM 不许有 .mlp-tabs');

  /* 关闭叉回原视图：侧栏回到目录，三按钮恢复，键盘导航在位 */
  clickNode(walk(fx.tree).find((n) => n && n.props && n.props['aria-label'] === '关闭查询结果'));
  await fx.settle();
  assert.equal(nodeByName(fx.tree, 'QueryResultList'), null, '关闭叉退出查询态');
  const strip = tabsRow(fx);
  assert.ok(strip, '回目录后三按钮恢复');
  assert.deepEqual(
    tabsSelected(fx).map((node) => textOf(node).trim()),
    ['总目录'],
    'aria-selected 与当前页签一致',
  );

  /* 键盘导航：方向键在三个页签间循环，选中「例题」后焦点跟随 */
  const focused = [];
  const kids = strip.children || [];
  const fakeKids = kids.map((item) => ({ focus: () => focused.push(textOf(item).trim()) }));
  strip.props.onKeyDown({
    key: 'ArrowRight',
    preventDefault() {},
    currentTarget: { children: fakeKids.length ? fakeKids : [{ focus() {} }, { focus() {} }, { focus() {} }] },
  });
  await fx.settle();
  assert.deepEqual(
    tabsSelected(fx).map((node) => textOf(node).trim()),
    ['例题'],
    '方向键切到下一个页签',
  );
  if (fakeKids.length) assert.deepEqual(focused, ['例题'], '焦点跟随目标页签');

  /* 静态断言：显隐从 view 派生，没有第六个状态变量 */
  assert.match(
    SRC,
    /tabsRow: row\.tabsRow && navLevel !== 'lecture' && tab !== TAB_DIGEST && sideView === 'toc'/,
    '三按钮条件里侧栏必须是目录（列表视图与查询态一并挡掉）',
  );
  assert.match(SRC, /query: \{ pane: 'query', navHead: 'query', tabsRow: false/, '查询行自己不铺三按钮');
  assert.match(SRC, /view\.tabsRow/, '页签行显隐仍按 view.tabsRow');
  assert.doesNotMatch(SRC, /const \[view, setView\]/, '判别式不是新状态变量（不新增第六个状态）');
});

/* ─────────── ③ ui.result 消费（意图队列端到端） ─────────── */
const AI_ROWS = [
  {
    lecture: 'l3',
    lectureNumber: 3,
    blockId: 'l3-ex-2',
    anchor: 'ex-l3-2',
    title: '洛必达的适用条件',
    entryId: 'bm-l3-l3-ex-2',
    path: { chapterTitle: CH1, lectureLabel: '第3讲', blockLabel: '洛必达的适用条件' },
  },
  {
    lecture: 'l1',
    lectureNumber: 1,
    blockId: 'l1-ex-1',
    anchor: 'ex-l1-1',
    title: '夹逼定理',
    entryId: 'bm-l1-l1-ex-1',
    path: { lectureLabel: '第1讲', blockLabel: '夹逼定理' },
  },
];

test('NX-05③ ui.result 经意图队列推入结果面：AI 徽章 / 关闭叉回原视图 / rows 超 200 拒', async (t) => {
  const { fx, recorder } = makeFixture(t);
  await fx.settle();
  const panel = panelOf(fx);
  /* 前置：先把侧栏切到书签，验证关闭叉回的是「原视图」而不是目录 */
  await switchView(fx, '书签');
  assert.ok(nodeByName(fx.tree, 'BookmarksList'), '前置：侧栏停在书签视图');

  const acks = [];
  let release = null;
  const queued = [
    { seq: 5, kind: 'intent', op: 'ui.result', params: { title: 'AI 查询：第3讲的书签', origin: 'ai', rows: AI_ROWS } },
  ];
  const consumer = fx.helpers.createIntentConsumer(
    {
      /* 网关按描述符 parameters 名序收位置实参（W20 ST-62）：桩与调用形态同口径 */
      call: async (method, ...args) => {
        if (method === 'intentPoll') {
          const [sinceSeq, waitMs, limit] = args;
          assert.equal(args.length, 3, 'intentPoll 收 sinceSeq/waitMs/limit 三个位置实参');
          assert.equal(typeof sinceSeq, 'number', '第一个位置实参是 sinceSeq');
          assert.equal(waitMs, 0, '第二个位置实参是 waitMs（本桩用例传 0）');
          assert.equal(limit, 32, '第三个位置实参是 limit=32');
          if (queued.length) return { items: [queued.shift()], nextSeq: 5 };
          return new Promise((resolve) => {
            release = () => resolve({ items: [], nextSeq: 5 });
          });
        }
        if (method === 'intentAck') {
          const [seq, result] = args;
          acks.push({ seq, result });
          return { accepted: true };
        }
        throw new Error(method);
      },
    },
    () => panel.aiOperationBus,
    { waitMs: 0, retryMs: 1 },
  );
  await consumer.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await fx.settle();
  consumer.stop();
  if (release) release();

  assert.equal(acks.length, 1, '意图被消费并按 ack 回执');
  assert.equal(acks[0].result.ok, true, 'ui.result 成功：' + JSON.stringify(acks[0].result.error));
  assert.deepEqual(acks[0].result.data, { shown: true, count: 2 }, '输出 {shown, count}（§2.5）');

  const text = fx.text();
  const paneText = textOf(paneTree(fx));
  assert.ok(nodeByName(fx.tree, 'QueryResultList'), '结果面占住侧栏');
  assert.ok(text.includes('AI 查询'), '导航头挂 AI 徽章');
  assert.ok(paneText.includes('AI 查询：第3讲的书签'), '结果面首行是推送标题：' + paneText.slice(0, 160));
  assert.ok(paneText.includes('洛必达的适用条件'), 'rows 上屏');
  assert.equal(tabsRow(fx), null, 'AI 结果面同样不铺三按钮');
  assert.equal(recorder.of('writeSidecar').length, 0, '结果面不落 LS / 不写 sidecar（§4.3）');

  /* 关闭叉回原视图（书签） */
  clickNode(walk(fx.tree).find((n) => n && n.props && n.props['aria-label'] === '关闭查询结果'));
  await fx.settle();
  assert.equal(nodeByName(fx.tree, 'QueryResultList'), null, '关闭叉退出 AI 结果面');
  assert.ok(nodeByName(fx.tree, 'BookmarksList'), '回到打开结果面之前的书签视图');

  /* rows 超 200：总线按 §2.7 拒（bad-request）；handler 自己再有一道 quota-exceeded 守卫 */
  const tooMany = Array.from({ length: 201 }, (unused, index) => ({
    lecture: 'l1',
    blockId: 'l1-ex-1',
    path: { lectureLabel: '第1讲' },
    entryId: 'bm-' + index,
  }));
  const rejected = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.result',
    params: { title: 'AI 查询：超行', rows: tooMany },
    ctx: { caller: 'client' },
  });
  assert.equal(rejected.ok, false, 'rows 超 200 必须拒');
  assert.equal(rejected.error.code, 'gateway/bad-request', '输入校验出口（§2.5 rows maxItems 200）');
  assert.equal(nodeByName(fx.tree, 'QueryResultList'), null, '被拒的推送不上屏');

  assert.throws(
    () => panel.applyResultFace({ title: 'AI 查询：超行', rows: tooMany }),
    (err) => err && err.reason === 'quota-exceeded',
    'handler 侧还有一道 quota-exceeded 守卫（§2.7 声明的 reason）',
  );
});

/* ─────────── ④ 两条意图消费 handler 与清理 ─────────── */
test('NX-05④ 两条意图 handler 到位，且意图消费者与活动 bus 随 ctx.effect / 卸载清理', async (t) => {
  const { fx } = makeFixture(t, {
    api: {
      async renderCollection() {
        return {
          mode: 'full',
          html: '<html><body><main id="mlp-main"></main></body></html>',
          items: 1,
          wrongItems: 0,
          lectures: 1,
          chapters: 1,
          mathCount: 0,
          mathErrors: 0,
          toc: [],
          warnings: [],
          bytes: 10,
          totalBytes: 10,
        };
      },
    },
  });
  await fx.settle();
  const panel = panelOf(fx);

  /* 两条 client 半 handler：collection.open（NX-04 落）＋ ui.result（本卡落）。
   * 走 ctx.caller:'intent'（意图队列代理的真实通道）——缺 handler 时会回 client-unavailable。 */
  const opened = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'collection.open',
    params: { title: '九题', items: [{ lecture: 'l1', blockId: 'l1-ex-1' }] },
    ctx: { caller: 'intent' },
  });
  assert.equal(opened.ok, true, 'collection.open 有 handler：' + JSON.stringify(opened.error));
  assert.notEqual(opened.error && opened.error.reason, 'client-unavailable', '不是「handler 缺席」那条出口');

  const pushed = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.result',
    params: { title: 'AI 查询：例三', rows: AI_ROWS },
    ctx: { caller: 'intent' },
  });
  assert.equal(pushed.ok, true, 'ui.result 有 handler：' + JSON.stringify(pushed.error));

  /* 活动 bus 在挂载期登记，卸载时清空（composition 的 useEffect 清理） */
  assert.equal(fx.helpers.getActivePanelOperationBus(), panel.aiOperationBus, '挂载期活动 bus 就是面板 bus');
  fx.unmount();
  assert.equal(fx.helpers.getActivePanelOperationBus(), null, '卸载后活动 bus 清空，不留悬挂引用');

  /* 意图消费者挂在 apply 的 ctx.effect 里：effect 的清理函数要真的把轮询停掉 */
  const effects = [];
  const polls = [];
  let releasePoll = null;
  const ctx = {
    remote: {
      $mount: async () => () => {},
      mathLecture: {
        intentPoll: (sinceSeq, waitMs, limit) => {
          polls.push({ sinceSeq, waitMs, limit });
          return new Promise((resolve) => {
            releasePoll = () => resolve({ items: [], nextSeq: 9 });
          });
        },
        intentAck: async (seq, result) => ({ accepted: true }),
      },
    },
    effect: (fn, name) => {
      effects.push({ fn, name });
    },
    slots: { inject: (name, run) => run(), register: () => () => {} },
    locale: null,
    get: () => undefined,
  };
  await fx.factoryExport.apply(ctx);
  const entry = effects.find((item) => String(item.name || '').includes('intent consumer'));
  assert.ok(entry, 'apply 用 ctx.effect 注册了意图消费者（适配 #28）');
  const dispose = entry.fn();
  assert.equal(typeof dispose, 'function', 'effect 返回注销函数');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const seen = polls.length;
  assert.ok(seen >= 1, '消费者起来了并发了 intentPoll');
  dispose();
  if (releasePoll) releasePoll();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(polls.length, seen, '注销后不再轮询（清理真的生效）');
  for (const item of effects.slice().reverse()) {
    if (typeof item.cleanup === 'function') item.cleanup();
  }
});

/* ─────────── ⑤ 已删条目的时间线行 ─────────── */
const DELETED_ROW = {
  lecture: 'l1',
  lectureNumber: 1,
  op: 'remove',
  entryId: 'wb-l1-l1-ex-2',
  at: '2026-12-02T06:00:00.000Z',
  summary: '从错题本移出：例1.2',
  path: { chapterTitle: CH1, lectureLabel: '第1讲', blockLabel: '例1.2' },
};
const EVENT = {
  id: 'ev-000001-000007',
  at: '2026-12-02T06:00:00.000Z',
  kind: 'wrongbook',
  op: 'remove',
  entryId: 'wb-l1-l1-ex-2',
  summary: '从错题本移出：例1.2',
  snapshot: { id: 'wb-l1-l1-ex-2', lecture: 'l1', blockId: 'l1-ex-2', label: '例1.2', mastered: false },
  snapshotTruncated: false,
  revision: 3,
};

test('NX-05⑤ 已删条目的时间线行开 snapshot 详情而不跳转', async (t) => {
  const { fx, recorder } = makeFixture(t, {
    api: {
      async queryUnified() {
        return {
          text: '时间线',
          groups: [{ type: 'timeline', items: [DELETED_ROW] }],
          total: 1,
          truncated: false,
          stats: { branches: [{ type: 'timeline', count: 1 }] },
        };
      },
      async timelineGet() {
        return { event: EVENT, events: [EVENT], total: 1 };
      },
    },
  });
  await fx.settle();
  const panel = panelOf(fx);
  const activeBefore = panel.docActiveRef.current;
  const readsBefore = fx.api.calls.filter((entry) => entry.method === 'readLectureFile').length;

  await runQuery(fx, '时间线');
  const row = clickableContaining(paneTree(fx), '例1.2');
  assert.ok(row, '时间线行在结果面里');
  clickNode(row);
  await fx.settle();

  assert.equal(recorder.of('timelineGet').length, 1, '点行取事件详情（timeline.get）');
  assert.equal(recorder.of('timelineGet')[0].args[1], 'wb-l1-l1-ex-2', '按 entryId 取');
  const detailText = textOf(paneTree(fx));
  assert.ok(
    detailText.includes('事件详情（条目已删除，不跳转）'),
    '详情块给出「不跳转」的说明：' + detailText.slice(0, 200),
  );
  assert.ok(detailText.includes('从错题本移出：例1.2'), '详情带事件摘要');
  assert.ok(detailText.includes('wb-l1-l1-ex-2'), '详情带 snapshot 原文（只读展示）');
  assert.equal(
    fx.api.calls.filter((entry) => entry.method === 'readLectureFile').length,
    readsBefore,
    '没有取正文：这一行不跳转',
  );
  assert.equal(panel.docActiveRef.current, activeBefore, '活动页签不动');
});

/* ─────────── ⑥ 连续查询序号守卫 ─────────── */
test('NX-05⑥ 连续查询序号守卫：只有最新一次落渲染，晚到的旧结果丢弃', async (t) => {
  const pending = new Map();
  const { fx } = makeFixture(t, {
    api: {
      queryUnified(text) {
        return new Promise((resolve) => {
          pending.set(text, () => resolve(UNIFIED_BY_TEXT[text] || { text, groups: [], total: 0, truncated: false }));
        });
      },
    },
  });
  await fx.settle();
  /* panel 是「这一帧」的对象字面量：状态每次渲染都会换一份，读状态要重新取（ref 除外） */
  await runQuery(fx, '第三讲');
  await runQuery(fx, '例三');
  assert.equal(pending.size, 2, '两次查询都发出去了');

  pending.get('例三')();
  await fx.settle();
  assert.equal(panelOf(fx).queryResult.text, '例三', '最新一次上屏');

  pending.get('第三讲')();
  await fx.settle();
  assert.equal(panelOf(fx).queryResult.text, '例三', '晚到的旧结果不得覆盖');
  assert.equal(panelOf(fx).queryBusy, false, '收尾后忙态解除');
});

/* ─────────── ⑧ O2：nextOffset 信息性（文档口径） ─────────── */
test('NX-05⑧ query.unified 不引入 offset 入参：面板按 limit 扩容续取，nextOffset 只作信息性口径', async (t) => {
  const { fx } = makeFixture(t);
  await fx.settle();
  assert.equal(fx.helpers.QUERY_PAGE, 200, '面板结果面首屏 200 行（§3.4 R11）');
  assert.equal(fx.helpers.QUERY_PAGE_MAX, 500, '续取上限取 §2.3 limit 的 maximum');

  /* 客户端只按 limit 续取，没有把 offset 传给 queryUnified */
  assert.match(SRC, /api\.call\('queryUnified', text, undefined, QUERY_PAGE\)/, '首查按 200 行取');
  assert.match(SRC, /api\.call\('queryUnified', text, undefined, limit\)/, '加载更多按 limit 扩容取');
  assert.doesNotMatch(SRC, /queryUnified'[^\n]*offset/, '不把 offset 传给 query.unified（§2.3 无该入参）');
  assert.match(
    SRC,
    /nextOffset[\s\S]{0,80}信息性|信息性[\s\S]{0,80}nextOffset/,
    '源码写明 nextOffset 是信息性口径（D158 O2）',
  );

  /* 规格侧：§2.3 的 query.unified 入参仍然只有 text/include/limit */
  const start = SPEC.indexOf('- name: query.unified');
  const block = SPEC.slice(start, SPEC.indexOf('- name: digest.renderCollection'));
  assert.ok(block.includes('limit:') && block.includes('include:'), '规格块定位成立');
  assert.equal(/\boffset:/.test(block), false, '§2.3 未引入 offset 入参（不改契约）');
});
