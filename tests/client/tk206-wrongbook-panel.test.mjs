/* 阶段3 W6-G6 · TK-206 错题目录面板优化（用户 12-01 19:22 汇报②，lead 裁决 D72 方案乙）。
 * 探查与方案：worklog/p3-wrongbook-probe.md §二（收窄规则表/两态标题计数/空态三态表/样式落点）
 * 与 §三（验收判据 V1-V10）；测试锁定清单：evidence/p3-wrongbook-probe/04-test-locks.md。
 *
 * 两条症状：①不论筛「全部讲次」还是某一讲都先铺全局复习队列，选某一讲时队列没按讲次收窄、
 * 顺序也不聚焦本讲；②本讲没有错题的提示不够明显（与加载中共用弱样式，且收题引导是死代码）。
 *
 * 手法与 g2-probes 同口径：① renderSubcomponent 直渲染 WrongbookList 拿真实 vnode 树断行序与文案；
 * ② createPanelFixture 走真实面板拿 props.filter 与回调（覆盖本讲下拉那一路）。
 * 红线：既有测试与夹具一律只读；TK-53 的全部态子串（「复习队列 N 道」「显示 x / 共 N 道」「还有」）
 * 逐字保留，新文案不碰这些子串。符号定位，不认行号。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    createElement() {
      return { setAttribute() {}, appendChild() {}, style: {}, contentDocument: null };
    },
    head: { appendChild() {}, removeChild() {} },
    body: { appendChild() {} },
  };
}

const SRC = readFileSync(CLIENT_PATH, 'utf8');
/* TK-136（lead D90 授权演进）：client.js 已按 .prettierrc 全量重排，折行随格式化变。源码形态断言改在
 * 「空白归一」副本上匹配——记号序列与窗口不变，只是不再绑定某一次折行（重排语义零变化由 acorn AST
 * 逐节点相等举证：evidence/flash-g7/tk136-ast-equal.txt）。 */
const FLAT = SRC.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');
const LS_WRONG_FILTER = 'mlp.panel.wrongbook-filter';

function vnodeReact() {
  return {
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    memo: (fn) => fn,
    forwardRef: (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render }),
  };
}

function renderWrongbook(props) {
  const { helpers } = loadInstrumentedClient({ expose: ['WrongbookList'], react: vnodeReact() });
  const Comp = helpers && helpers.WrongbookList;
  assert.equal(typeof Comp, 'function', '摘不到 WrongbookList');
  return Comp(props);
}

function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function rowsOf(tree) {
  return walk(tree).filter((n) => n && n.props && n.props.className === 'mlp-listrow');
}

function clickableByText(tree, text) {
  return (
    walk(tree).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === text) || null
  );
}

function classNodes(tree, className) {
  return walk(tree).filter((n) => n && n.props && n.props.className === className);
}

/* ── 夹具：跨三讲，第1讲/第2讲各一道未掌握（都进到期队列），第3讲一道已掌握 ── */
const ENTRIES = [
  {
    id: 'wb-l1-b01',
    lecture: 'l1',
    blockId: 'l1-b01',
    label: '例1.1',
    difficulty: 'easy',
    mastered: false,
    review: { stage: 1, dueAt: '2026-11-20T00:00:00.000Z', lapses: 0 },
  },
  {
    id: 'wb-l2-b01',
    lecture: 'l2',
    blockId: 'l2-b01',
    label: '例2.1',
    difficulty: 'medium',
    mastered: false,
    review: { stage: 2, dueAt: '2026-11-25T00:00:00.000Z', lapses: 1 },
  },
  {
    id: 'wb-l3-b04',
    lecture: 'l3',
    blockId: 'l3-b04',
    label: '例3.4',
    difficulty: 'hard',
    mastered: true,
    review: { stage: 5, dueAt: '2026-12-20T00:00:00.000Z', lapses: 0 },
  },
];

const DUE_QUEUE = [
  { id: 'wb-l1-b01', lecture: 'l1', blockId: 'l1-b01', label: '例1.1', dueAt: '2026-11-20T00:00:00.000Z', stage: 1 },
  { id: 'wb-l2-b01', lecture: 'l2', blockId: 'l2-b01', label: '例2.1', dueAt: '2026-11-25T00:00:00.000Z', stage: 2 },
];

const SUMMARY = {
  total: 3,
  mastered: 1,
  pending: 2,
  dueQueue: DUE_QUEUE,
  byDifficulty: { easy: 1, medium: 1, hard: 1 },
};

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1' },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1' },
  { number: 3, key: 'l3', title: '微分中值定理', chapterId: 'ch2' },
  { number: 9, key: 'l9', title: '定积分的应用', chapterId: 'ch3' },
];

function props(overrides) {
  return Object.assign(
    {
      wrongbook: SUMMARY,
      entries: ENTRIES,
      error: '',
      filter: { lecture: '', difficulty: '', mastered: '' },
      lectures: LECTURES,
      head: null,
      onFilter() {},
      onJump() {},
      onMastered() {},
      onRedo() {},
      onCollect() {},
      lectureLabel: (key) => {
        const hit = LECTURES.find((l) => l.key === key);
        return hit ? '第' + hit.number + '讲' : String(key || '');
      },
      dueAll: false,
      onMoreDue() {},
    },
    overrides,
  );
}

/* 区块顺序：按渲染树里两个区块标题的先后判定 */
function blockOrder(tree) {
  const text = textOf(tree);
  return { due: text.indexOf('复习队列'), list: text.indexOf('例1.1') };
}

/* ─────────────────── V1/V2 全部讲次态：复习队列前置特性原样保留 ─────────────────── */
test('V1 全部讲次态：复习队列在错题列表之前，标题标「全部讲次」，四项计数不变', () => {
  const tree = renderWrongbook(props());
  const text = textOf(tree);
  const order = blockOrder(tree);
  assert.ok(order.due >= 0 && order.list >= 0, '两个区块都在');
  assert.ok(order.due < order.list, '全部态复习队列前置（F9 设计意图保留）');
  assert.ok(text.indexOf('复习队列 2 道 · 全部讲次') >= 0, '标题带范围标注，前缀子串逐字保留');
  assert.ok(text.indexOf('收录 3') >= 0, '收录计数不变');
  assert.ok(text.indexOf('已掌握 1') >= 0, '已掌握计数不变');
  assert.ok(text.indexOf('待复习 2') >= 0, '待复习计数不变');
  assert.ok(text.indexOf('到期队列 2') >= 0, '到期队列计数不变');
  assert.equal(rowsOf(tree).length, 5, '2 行到期 + 3 行全部错题');
});

test('V2 全部讲次态：TK-53 的截断与放开行为逐字保留', () => {
  const many = Array.from({ length: 45 }, (_, i) => ({
    id: 'due' + i,
    lecture: 'l1',
    blockId: 'b' + i,
    label: '例' + (i + 1),
    dueAt: '2026-11-01T00:00:00.000Z',
    stage: 1,
  }));
  const summary = {
    total: 45,
    mastered: 0,
    pending: 45,
    dueQueue: many,
    byDifficulty: { easy: 1, medium: 0, hard: 0 },
  };
  const cut = renderWrongbook(props({ wrongbook: summary, entries: [] }));
  const cutText = textOf(cut);
  assert.equal(rowsOf(cut).length, 30, '默认铺 30 道');
  assert.ok(cutText.indexOf('显示 30 / 共 45 道') >= 0, '表头子串逐字保留');
  assert.ok(cutText.indexOf('还有 15 道') >= 0, '「还有 N 道」措辞保留');
  assert.ok(clickableByText(cut, '查看全部'), '查看全部入口在位');

  const all = renderWrongbook(props({ wrongbook: summary, entries: [], dueAll: true }));
  const allText = textOf(all);
  assert.equal(rowsOf(all).length, 45, '放开后全铺');
  assert.equal(allText.indexOf('还有'), -1, '不截断就不留「还有」');
  assert.ok(allText.indexOf('复习队列 45 道') >= 0, '表头回到单一总数');
});

/* ─────────────────── V3/V4 窄态：队列按讲次收窄 + 本讲错题前置 + 计数标范围 ─────────────────── */
test('V3 选第2讲：到期队列只含本讲，本讲错题排在队列之前', () => {
  const tree = renderWrongbook(props({ filter: { lecture: 'l2', difficulty: '', mastered: '' } }));
  const text = textOf(tree);
  assert.ok(text.indexOf('复习队列 1 道 · 第2讲') >= 0, '窄态标题标讲次，不碰全部态子串');
  assert.equal(text.indexOf('例1.1'), -1, '他讲的到期题一行都不铺');
  /* 本讲错题（例2.1 的列表行）在复习队列标题之前 */
  const listAt = text.indexOf('遗忘 1 次');
  const dueAt = text.indexOf('复习队列');
  assert.ok(listAt >= 0 && dueAt >= 0, '两个区块都在');
  assert.ok(listAt < dueAt, '窄态本讲错题前置（聚焦本讲）');
  assert.equal(rowsOf(tree).length, 2, '1 行本讲错题 + 1 行本讲到期');
});

test('V4 选第2讲：计数行按讲次重算，全局计数留副行', () => {
  const tree = renderWrongbook(props({ filter: { lecture: 'l2', difficulty: '', mastered: '' } }));
  const text = textOf(tree);
  assert.ok(text.indexOf('第2讲 收录 1') >= 0, '窄态计数按讲次重算');
  assert.ok(text.indexOf('已掌握 0') >= 0, '本讲已掌握数');
  assert.ok(text.indexOf('待复习 1') >= 0, '本讲待复习数');
  assert.ok(text.indexOf('到期 1') >= 0, '本讲到期的题数');
  assert.ok(text.indexOf('全部讲次 收录 3') >= 0, '全局计数留副行');
  /* 难度行保留 fe-d 锁定的字面量，并追加范围后缀 */
  assert.ok(text.indexOf('较难 1') >= 0, '难度行数值保留');
  assert.match(
    FLAT,
    /DIFFICULTY_LABEL\.hard \+\n?\s*' ' \+ \(byDiff\.hard/,
    '难度 hard 档改锁 DIFFICULTY_LABEL 派生结构（D103）',
  );
});

test('V4b 难度筛选不收窄队列（队列项无 difficulty 字段）', () => {
  const tree = renderWrongbook(props({ filter: { lecture: '', difficulty: 'hard', mastered: '' } }));
  const text = textOf(tree);
  assert.ok(text.indexOf('复习队列 2 道') >= 0, '难度筛选不影响队列条数');
  assert.ok(text.indexOf('例1.1') >= 0 && text.indexOf('例2.1') >= 0, '两道到期题都还在');
});

/* ─────────────────── V7 掌握筛选=已掌握：复习队列整块隐藏 ─────────────────── */
test('V7 掌握筛选=已掌握：不渲染复习队列，计数行无到期项', () => {
  const tree = renderWrongbook(props({ filter: { lecture: '', difficulty: '', mastered: 'yes' } }));
  const text = textOf(tree);
  assert.equal(text.indexOf('复习队列'), -1, '队列整块隐藏（dueQueue 只含未掌握，与筛选矛盾）');
  assert.equal(text.indexOf('到期队列'), -1, '全部态计数行去掉到期项');
  assert.equal(text.indexOf(' · 到期 '), -1, '窄态计数也不出现到期项');
  assert.ok(text.indexOf('例3.4') >= 0, '已掌握的那一道照常铺');
  assert.equal(rowsOf(tree).length, 1, '只剩一行已掌握错题');
});

/* ─────────────────── V5/V6/V8 空态三态卡片 ─────────────────── */
test('V5 本讲没有错题：三态卡片 + 「看全部讲次的错题」可点且清空讲次筛选', () => {
  const picked = [];
  const tree = renderWrongbook(
    props({
      filter: { lecture: 'l9', difficulty: '', mastered: '' },
      onFilter: (patch) => picked.push(patch),
    }),
  );
  const cards = classNodes(tree, 'mlp-empty-card');
  assert.equal(cards.length, 1, '出现一张空态卡片');
  const text = textOf(tree);
  assert.ok(text.indexOf('第9讲 还没有错题') >= 0, '标题点明是哪一讲');
  assert.ok(text.indexOf('这一讲没有收录过错题') >= 0, '说明与「筛选无结果」区分开');
  assert.equal(text.indexOf('这个筛选下没有错题'), -1, '不再用含糊的旧文案');
  const btn = clickableByText(tree, '看全部讲次的错题');
  assert.ok(btn, '给出动作按钮');
  btn.props.onClick();
  assert.deepEqual(picked, [{ lecture: '' }], '点后讲次筛选清空');
  /* 本讲为空时不铺他讲的到期题 */
  assert.equal(text.indexOf('复习队列'), -1, '本讲无题时队列不前置他讲内容');
});

test('V6 本讲有错题但筛选无命中：卡片说明有 N 道 + 「清除难度与掌握筛选」保留讲次', () => {
  const picked = [];
  const tree = renderWrongbook(
    props({
      filter: { lecture: 'l2', difficulty: 'hard', mastered: '' },
      onFilter: (patch) => picked.push(patch),
    }),
  );
  const cards = classNodes(tree, 'mlp-empty-card');
  assert.equal(cards.length, 1, '出现一张空态卡片');
  const text = textOf(tree);
  assert.ok(text.indexOf('第2讲 有 1 道错题，当前筛选下没有') >= 0, '标题说明本讲其实有题');
  assert.ok(text.indexOf('换个难度或掌握状态再看') >= 0, '给出下一步');
  const btn = clickableByText(tree, '清除难度与掌握筛选');
  assert.ok(btn, '给出动作按钮');
  btn.props.onClick();
  assert.deepEqual(picked, [{ difficulty: '', mastered: '' }], '只清难度与掌握，讲次保留');
});

test('V8 收录为零：显「还没有错题」收题引导（修掉死代码分支），文案含「＋错题」', () => {
  const collected = [];
  const tree = renderWrongbook(
    props({
      wrongbook: { total: 0, mastered: 0, pending: 0, dueQueue: [], byDifficulty: {} },
      entries: [],
      onCollect: () => collected.push(1),
    }),
  );
  const text = textOf(tree);
  assert.ok(text.indexOf('还没有错题') >= 0, '全局无题显收题引导（原先被「条目加载中…」吃掉）');
  assert.equal(text.indexOf('条目加载中…'), -1, '不再把「一条都没收录」误报成加载中');
  assert.ok(text.indexOf('＋错题') >= 0, '说明里点明收题入口');
  assert.equal(classNodes(tree, 'mlp-empty-card').length, 1, '用卡片而不是弱提示');
  const btn = clickableByText(tree, '去例题列表收题');
  assert.ok(btn, '给出引导动作（D72 Q3 取①挂）');
  btn.props.onClick();
  assert.deepEqual(collected, [1], '点后走 onCollect');
});

test('V8b 两路数据暂时不一致（entries 空但 total>0）仍显加载中，不误报空态', () => {
  const tree = renderWrongbook(props({ entries: [] }));
  const text = textOf(tree);
  assert.ok(text.indexOf('条目加载中…') >= 0, '保持加载态原文案');
  assert.equal(text.indexOf('还没有错题'), -1, '不在加载中误报收题引导');
  assert.equal(classNodes(tree, 'mlp-empty-card').length, 0, '加载中不用卡片');
});

test('V8c 错误态与加载态仍用全局 .mlp-empty，不被卡片取代', () => {
  const err = renderWrongbook(props({ error: 'readSidecar failed' }));
  assert.ok(textOf(err).indexOf('条目加载失败：readSidecar failed') >= 0, '错误文案原样');
  assert.equal(classNodes(err, 'mlp-empty-card').length, 0, '错误态不用卡片');
  const noSummary = renderWrongbook(props({ wrongbook: null }));
  assert.ok(textOf(noSummary).indexOf('加载中…') >= 0, 'summary 未到位仍显加载中');
  const failed = renderWrongbook(props({ wrongbook: { error: 'not-found' } }));
  assert.ok(textOf(failed).indexOf('加载失败：not-found') >= 0, 'summary 失败文案原样');
});

/* ─────────────────── V9 本讲错题下拉：队列同样只含当前讲 ─────────────────── */
test('V9 本讲错题下拉：打开后 props.filter.lecture 锁当前讲，队列只含该讲', async (t) => {
  const fx = createPanelFixture({
    api: {
      async wrongbookSummary() {
        return SUMMARY;
      },
      async readSidecar(kind) {
        return kind === 'wrongbook' ? { revision: 1, entries: ENTRIES } : { revision: 1, entries: [] };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const popBtn = fx.buttonLabel('本讲错题');
  assert.ok(popBtn, '正文工具条有「本讲错题」下拉');
  fx.click(popBtn);
  await fx.settle();
  const list = nodeByName(fx.tree, 'WrongbookList');
  assert.ok(list, '下拉里是错题列表');
  const activeKey = list.props.filter.lecture;
  assert.ok(activeKey, '下拉把讲次锁在当前这一讲');
  assert.equal(fx.storage.getItem(LS_WRONG_FILTER), null, '打开下拉不写筛选 LS（TK-45 口径不动）');

  const tree = renderWrongbook(
    Object.assign({}, list.props, {
      lectureLabel: (key) => '第' + String(key).replace(/^l/, '') + '讲',
    }),
  );
  const text = textOf(tree);
  const dueRows = classNodes(tree, 'mlp-chapter')
    .map((n) => textOf(n))
    .filter((s) => s.indexOf('复习队列') === 0);
  if (dueRows.length) {
    assert.ok(dueRows[0].indexOf('第' + activeKey.replace(/^l/, '') + '讲') >= 0, '下拉里的队列标题标当前讲');
    const rows = rowsOf(tree);
    const duePart = text.slice(text.indexOf('复习队列'));
    LECTURES.filter((l) => l.key !== activeKey).forEach((l) => {
      assert.equal(duePart.indexOf('第' + l.number + '讲 ·'), -1, '他讲的到期题不铺：' + l.key);
    });
    assert.ok(rows.length >= 1, '至少铺一行');
  }
});

/* ─────────────────── 样式：新增 5 条规则 + 补 .mlp-due-more，全局 .mlp-empty 不动 ─────────────────── */
test('样式：空态卡片与截断提示有规则，只用宿主令牌与字号阶梯', () => {
  const css = SRC.slice(SRC.indexOf('const CSS ='), SRC.indexOf('data-plugin-css'));
  for (const selector of [
    '.mlp-empty-card{',
    '.mlp-empty-card-title{',
    '.mlp-empty-card-acts{',
    '.mlp-due-more{',
    '.mlp-wb-sum{',
  ]) {
    assert.ok(css.indexOf(selector) >= 0, '缺规则：' + selector);
  }
  /* 全局 .mlp-empty 一个字节不动（36 处共用） */
  assert.ok(
    css.indexOf('.mlp-empty{padding:14px 8px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-3)}') >= 0,
    '全局 .mlp-empty 原样',
  );
  /* 新增规则不引入字面量字号与新的自定义变量 */
  const added = ['.mlp-wb-sum', '.mlp-empty-card', '.mlp-empty-card-title', '.mlp-empty-card-acts', '.mlp-due-more']
    .map((sel) => {
      const at = css.indexOf(sel + '{');
      return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1);
    })
    .join('\n');
  assert.equal(/font-size:\s*\d+px/.test(added), false, '字号只用 --mlp-fs-* 阶梯');
  assert.equal(/var\(--mlp-(?!fs-|fw-)/.test(added), false, '不新增 --mlp-* 自定义变量');
  assert.equal(/#[0-9a-fA-F]{3,6}\b/.test(added), false, '颜色只用宿主令牌，不写字面量');
  assert.equal(/rgba?\(/.test(added), false, '不写字面量颜色函数');
});

test('接线：去例题列表收题走 pickTab(examples)，不改 props 三键筛选形态', () => {
  /* TK-21 分解后错题列表的接线点在 141 的共享构造函数里（壳与工具条共用一个面） */
  const render = SRC.slice(
    SRC.indexOf('function wrongbookListNode('),
    SRC.indexOf('function wrongbookListNode(') + 1200,
  );
  assert.match(render, /onCollect: \(\) => pickTab\('examples'\)/, '收题引导切到例题页签');
  assert.match(render, /filter: pop \? pop\.filter : wrongbookFilter/, '三键筛选对象形态不动');
  assert.match(SRC, /wrongbookEntries/, '错题域命名不改回旧符号');
  assert.match(SRC, /wrongbookFilter/, '错题域命名不改回旧符号');
});
