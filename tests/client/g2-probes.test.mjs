/* 阶段3 W2-G2（视图与查询状态机）定向探针：TK-125/52/143/41/40/43/45/38/61/53。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目。
 *
 * 三条手法并用：
 * ① 可渲染夹具（tests/client/tk170-fixture.mjs，TK-170 交付，本文件只读）真跑组件体：点视图按钮、
 *    点页签、跑跨讲查询、开本讲下拉，断言节点树与 localStorage 落盘；
 * ② __mlpTest 接缝直接调工厂级纯函数（resolveView / isSideView）：视图判别式与白名单是对纯数据的
 *    判断，接缝断言最直接；
 * ③ 单个 memo 子组件按摘名插桩取出后直接渲染（WrongbookList 的到期队列行只在子组件里生成，
 *    根树上看不到），插桩只改测试进程内存里的源码副本，生产接缝不动。
 *
 * 红线：既有用例与既有夹具（client-fixture / client-probe / tk170-fixture）一律只读；本文件只增断言。
 * 符号定位：client.js 拆过 hook、行号会漂，本文件按符号名（SIDE_VIEWS / resolveView / runQuery /
 * dueQueue / toggleLecturePop）定位，不认行号。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

/* 本讲下拉打开时会挂「点外面收起」的监听（document.addEventListener + 正文文档各挂一份），
 * Node 里没有 document。给一个最小的空实现，只为让那条 effect 跑得下去；不改变被测逻辑。 */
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
/* TK-136（lead D90 授权演进）：client.js 已按 .prettierrc 全量重排，折行与缩进随格式化变。源码形态断言
 * 改在「空白归一」副本上匹配——记号序列与窗口宽度不变，只是不再绑定某一次折行；重排语义零变化由
 * acorn AST 逐节点相等举证（evidence/flash-g7/tk136-ast-equal.txt）。 */
const FLAT = SRC.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');
const LS_SIDE_VIEW = 'mlp.panel.side-view';
const LS_EXAMPLE_FILTER = 'mlp.panel.example-filter';
const LS_WRONG_FILTER = 'mlp.panel.wrongbook-filter';
const LS_DIGEST_FILTER = 'mlp.panel.digest-filter';

/* ── 树上的小工具（与 g1-probes 同口径，另补几处本组要用的取法） ── */
function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function nodesByName(tree, name) {
  return walk(tree).filter((node) => node && typeof node.type === 'function' && node.type.name === name);
}

function clickableByText(tree, text) {
  return (
    walk(tree).find(
      (node) => node && node.props && typeof node.props.onClick === 'function' && textOf(node).trim() === text,
    ) || null
  );
}

function inputByPlaceholder(tree, placeholder) {
  return (
    walk(tree).find(
      (node) =>
        node && node.props && node.props.placeholder === placeholder && typeof node.props.onChange === 'function',
    ) || null
  );
}

/* 改输入框的值：onChange 是组件唯一入口，改完由夹具重渲染 */
function typeInto(fx, placeholder, value) {
  const input = inputByPlaceholder(fx.tree, placeholder);
  assert.ok(input, '输入框不在位：' + placeholder);
  input.props.onChange({ target: { value } });
  return fx.render();
}

/* 在输入框里按回车：这条路径不经过按钮的 disabled（查询在飞时按钮置灰，回车照旧可发） */
function pressEnter(fx, placeholder) {
  const input = inputByPlaceholder(fx.tree, placeholder);
  assert.ok(input, '输入框不在位：' + placeholder);
  let prevented = false;
  input.props.onKeyDown({
    key: 'Enter',
    preventDefault() {
      prevented = true;
    },
  });
  return fx.render();
}

function storageValue(fx, key) {
  return fx.storage.getItem(key);
}

/* 侧栏视图按钮那一条：按 id 取（按钮文字会带命中数，如「搜索 0」） */
function sideViewButton(tree, label) {
  return (
    walk(tree).find(
      (node) =>
        node &&
        node.props &&
        typeof node.props.onClick === 'function' &&
        String(node.props.className || '').includes('mlp-view') &&
        textOf(node).trim().indexOf(label) === 0,
    ) || null
  );
}

/* 夹具不执行子组件（只出 vnode），正文页签栏与侧栏视图组由根渲染闭包直接铺，能点到；
 * 子组件内部的行（总目录的「题目汇总页」入口等）按它的 props 回调驱动，与点那一行的 onClick 同一条路。 */
function docTabsIn(tree) {
  const strip = walk(tree).find((node) => node && node.props && node.props.className === 'mlp-docbar');
  if (!strip) return [];
  return walk(strip).filter((node) => node && node.props && node.props.role === 'tab');
}

function openDigestTab(fx) {
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '待办：先回到书面级总目录，才有点开题目汇总页的入口');
  toc.props.onOpenDigest();
  return fx.settle();
}

/* ── 子组件直渲染：memo 恒等 + 真 createElement 出 vnode，子组件体内不含 hooks ── */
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

function renderSubcomponent(name, props) {
  const { helpers } = loadInstrumentedClient({ expose: [name], react: vnodeReact() });
  const Comp = helpers && helpers[name];
  assert.equal(typeof Comp, 'function', '摘不到子组件 ' + name + '：client.js 结构变动后需要更新 expose 列表');
  return Comp(props);
}

/* ─────────────────── TK-125 视图判别式状态表 ─────────────────── */
test('TK-125：五个既有状态收敛成一个 view 判别式，四 kind 各占状态表一行（UX-7 删掉 search 行）', async () => {
  const { helpers } = loadInstrumentedClient();
  assert.equal(typeof helpers.resolveView, 'function', '接缝里应有 resolveView 纯函数（只增不减，D8）');
  assert.equal(typeof helpers.VIEW_TABLE, 'object', '接缝里应有 VIEW_TABLE 状态表');
  assert.deepEqual(
    Object.keys(helpers.VIEW_TABLE).sort(),
    ['book', 'digest', 'lecture', 'query'],
    '状态表按 kind 取名：删掉侧栏搜索视图后剩四个 kind',
  );

  const base = { queryOn: false, sideView: 'toc', tab: 'toc', navLevel: 'book', digestMode: '', activeKey: 'l1' };
  const at = (patch) => Object.assign({}, base, patch);

  const bookView = helpers.resolveView(at({}));
  assert.equal(bookView.kind, 'book', '书面级总目录 → book');
  assert.equal(bookView.pane, 'booktoc', '侧栏面：书面级总目录');
  assert.equal(bookView.navHead, 'level', '导航头：层级按钮（回到本讲目录）');
  assert.equal(bookView.tabsRow, true, '书面级出现页签行');
  assert.equal(bookView.tocSwitch, 'count', '书面级的右侧是讲次计数');

  const lectureView = helpers.resolveView(at({ navLevel: 'lecture' }));
  assert.equal(lectureView.kind, 'lecture', '讲内目录 → lecture');
  assert.equal(lectureView.pane, 'lecture', '侧栏面：讲内目录');
  assert.equal(lectureView.navHead, 'tocLevel', '导航头：返回总目录');
  assert.equal(lectureView.tabsRow, false, '讲内层级不出页签行');
  assert.equal(lectureView.tocSwitch, 'examples', '讲内层级的右侧是例题行开关');

  /* TK-203（lead 裁决 D64，授权演进点之一）：汇总面按 navLevel 分两档，两档都在页内走。
   * 原断言把 navHead 钉成 'tocFromDigest' 并注释「把活动页签带回正文」（TK-41 选项a 的切页签行为），
   * D64 已推翻该行为：用户期望与讲次页一致的页内层级导航。这里改断两档语义，断言只增不减。 */
  const digestView = helpers.resolveView(at({ tab: 'digest', digestMode: 'book', navLevel: 'lecture' }));
  assert.equal(digestView.kind, 'digest', '题目汇总页 → digest');
  assert.equal(digestView.pane, 'digest', '汇总目录档：侧栏面是汇总概览');
  assert.equal(digestView.navHead, 'tocFromDigest', '汇总目录档：导航头返回总目录（页内换层级，不切页签）');
  assert.equal(digestView.tabsRow, false, '汇总面不出页签行');
  const digestBookView = helpers.resolveView(at({ tab: 'digest', digestMode: 'book' }));
  assert.equal(digestBookView.kind, 'digest', '回总目录后活动页签仍是汇总页（TK-203）');
  assert.equal(digestBookView.pane, 'booktoc', '总目录档：侧栏面是书面级总目录');
  assert.equal(digestBookView.navHead, 'toDigest', '总目录档：导航头回到题目汇总目录');
  assert.equal(digestBookView.tabsRow, false, '两档都不出页签行');

  const queryView = helpers.resolveView(at({ queryOn: true, sideView: 'marks' }));
  assert.equal(queryView.kind, 'query', '查询结果占侧栏 → query（优先于一切视图）');
  assert.equal(queryView.pane, 'query', '侧栏面：查询结果');
  assert.equal(queryView.navHead, 'query', '导航头：查询 + 关闭叉');
  assert.equal(queryView.tocSwitch, '', '查询态右侧不放例题行开关');

  /* UX-7：侧栏「搜索」视图已删，盘上遗留的 sideView='search' 必须回落目录（不是 blank） */
  const legacySearch = helpers.resolveView(at({ sideView: 'search' }));
  assert.equal(legacySearch.kind, 'book', '已删视图 id 不再映射到 search kind');
  assert.equal(legacySearch.pane, 'booktoc', '回落总目录');
  assert.equal(legacySearch.sideView, 'toc', '白名单收口后 sideView 归到 toc');

  const marksView = helpers.resolveView(at({ sideView: 'marks' }));
  assert.equal(marksView.kind, 'book', '列表视图是书面级的叶子面（不新开 kind）');
  assert.equal(marksView.pane, 'marks', '侧栏面：标记列表');
  assert.equal(marksView.navHead, 'list', '导航头：返回目录');
  assert.equal(marksView.tocSwitch, '', '列表视图的右侧不放例题行开关');

  const examplesView = helpers.resolveView(at({ tab: 'examples' }));
  assert.equal(examplesView.pane, 'examples', '页签面：例题');
  assert.equal(examplesView.navHead, 'level', '导航头仍是层级按钮');
  assert.equal(examplesView.tabsRow, true, '例题面出现页签行');
  assert.equal(examplesView.tocSwitch, '', '例题面右侧不放例题行开关');
});

test('TK-125：渲染分支只查表——paneFn / 导航头 / 页签行 / 工具栏都从 view 派生', () => {
  assert.match(SRC, /const paneFn = VIEW_PANES\[view\.pane\]/, 'paneFn 由 view.pane 查表得到');
  assert.doesNotMatch(SRC, /const paneFn = queryOn\s*\n?\s*\?/, '旧的 queryOn/sideView/tab 三目组合已移除');
  assert.match(SRC, /view\.navHead === 'query'/, '导航头按 view.navHead 分派');
  assert.match(SRC, /view\.tabsRow/, '页签行显隐按 view.tabsRow');
  assert.match(SRC, /view\.tocSwitch/, '右侧开关按 view.tocSwitch');
  assert.match(FLAT, /const view = useMemo\(\(\) => resolveView\(/, 'view 由既有状态派生，不新增状态变量');
  /* 不新增第六个状态变量：判别式只能是 useMemo 派生值 */
  assert.doesNotMatch(SRC, /const \[view, setView\]/, '判别式不是新状态变量');
});

test('TK-41：导航头分支序先 sideView 后 tab（列表视图优先于汇总页签）', async () => {
  const { helpers } = loadInstrumentedClient();
  const view = helpers.resolveView({
    queryOn: false,
    sideView: 'marks',
    tab: 'digest',
    navLevel: 'book',
    digestMode: 'book',
    activeKey: 'l1',
  });
  assert.equal(view.kind, 'book', '侧栏停在列表视图时，主判别式是列表视图');
  assert.equal(view.navHead, 'list', '导航头给「返回目录」，不是汇总面的「返回总目录」');
  /* TK-203（D64 授权演进点之二）：分支序不变，补断汇总面两档不被列表视图抢走，
   * 以及侧栏回目录后两档仍按 navLevel 分（断言只增不减）。 */
  const digestLevel = helpers.resolveView({
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'lecture',
    digestMode: 'book',
    activeKey: 'l1',
  });
  assert.equal(digestLevel.navHead, 'tocFromDigest', '侧栏回目录后，汇总目录档给返回总目录');
  const bookLevel = helpers.resolveView({
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'book',
    digestMode: 'book',
    activeKey: 'l1',
  });
  assert.equal(bookLevel.navHead, 'toDigest', '总目录档给回到题目汇总目录');
  assert.equal(bookLevel.kind, 'digest', '两档都不离开汇总页签');
});

/* ─────────────────── TK-43 侧栏滚动槽 ─────────────────── */
test('TK-43：滚动槽带侧栏视图维度，五个视图各记各的位置，新视图回落到 0', async () => {
  const { helpers } = loadInstrumentedClient();
  const base = { queryOn: false, sideView: 'toc', tab: 'toc', navLevel: 'book', digestMode: '', activeKey: 'l1' };
  const slots = ['toc', 'bookmarks', 'marks', 'progress', 'recognition'].map(
    (sideView) => helpers.resolveView(Object.assign({}, base, { sideView })).slot,
  );
  assert.equal(new Set(slots).size, slots.length, '五个视图的滚动槽两两不同：' + slots.join(' | '));
  assert.ok(slots[0].indexOf('book:') === 0, '书面级槽名前缀沿用 book:');
  assert.equal(
    helpers.resolveView(Object.assign({}, base, { navLevel: 'lecture' })).slot,
    'L:l1',
    '讲内目录槽名沿用 L:{讲次}',
  );

  assert.match(SRC, /const slot = view\.slot;/, '滚动 effect 的槽名取自 view.slot');
  assert.match(SRC, /scrollRef\.current\[slot\] \|\| 0/, '没记过的视图从 0 开始（新视图复位 scrollTop）');
  assert.match(SRC, /\}, \[view\.slot\]\);/, '滚动 effect 依赖 view.slot（sideView 与层级的任何变化都会重跑）');
});

/* ─────────────────── TK-52 / UX-7 侧栏视图收口 ─────────────────── */
test('TK-52/UX-7：视图行只剩五项，不再渲染「搜索」入口', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(sideViewButton(fx.tree, '搜索'), null, '侧栏视图行不再有「搜索」按钮（用户明确要求删除）');
  const views = walk(fx.tree).filter(
    (node) =>
      node &&
      node.props &&
      typeof node.props.className === 'string' &&
      node.props.className.split(/\s+/).includes('mlp-view'),
  );
  assert.deepEqual(
    views.map((node) => textOf(node).trim()),
    ['目录', '书签', '标记', '进度', '识别'],
    '视图按钮顺序与文案：五项，无「搜索 N」',
  );

  const tocBtn = sideViewButton(fx.tree, '目录');
  assert.ok(tocBtn, '目录入口仍在第一位');
  assert.equal(tocBtn.props['aria-pressed'], true, '首屏停在目录');
});

test('TK-52/UX-7：盘上遗留 sideView=search 时载入回落到目录（不留空白侧栏）', async (t) => {
  const fx = createPanelFixture({ storage: { [LS_SIDE_VIEW]: 'search' } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const tocBtn = sideViewButton(fx.tree, '目录');
  assert.ok(tocBtn, '目录入口在位');
  assert.equal(tocBtn.props['aria-pressed'], true, '已删视图没有命中可恢复，停在目录');
  assert.equal(storageValue(fx, LS_SIDE_VIEW), 'toc', '落盘值同步回目录');
  assert.ok(nodeByName(fx.tree, 'BookTocList'), '侧栏铺的是总目录');
});

test('UX-7：命中条保留「上一处/下一处/清除」，不再有通往侧栏列表的「列表」按钮', () => {
  const tree = renderSubcomponent('SearchNavBar', {
    hits: [{ blockId: 'l1-b01', anchor: 'a1', count: 2 }],
    index: 0,
    active: true,
    onPrev() {},
    onNext() {},
    onClear() {},
    onKeyNav() {},
  });
  const labels = walk(tree)
    .filter((node) => node && node.props && typeof node.props.onClick === 'function')
    .map((node) => textOf(node).trim());
  assert.deepEqual(labels, ['上一处', '下一处', '清除'], '命中条只剩三个真入口，没有「列表」');
  assert.match(textOf(tree), /命中 1 块 \/ 2 处 · 第 1 处/, '计数原样保留');
});

/* ─────────────────── TK-143 sideView 写读白名单对称 ─────────────────── */
test('TK-143：sideView 写侧与读侧同一份白名单（search 已收进白名单）', async () => {
  const { helpers } = loadInstrumentedClient();
  assert.equal(typeof helpers.isSideView, 'function', '接缝里应有 isSideView 判定（只增不减，D8）');
  assert.deepEqual(
    (helpers.SIDE_VIEWS || []).map((item) => item.id),
    ['toc', 'bookmarks', 'marks', 'progress', 'recognition'],
    'SIDE_VIEWS 五项与 SIDE_PANES 的四个处理器 + 目录对上（UX-7 删掉 search）',
  );
  assert.equal(helpers.isSideView('search'), false, 'UX-7：search 不再是合法侧栏视图');
  assert.equal(helpers.isSideView(''), false);
  assert.equal(helpers.isSideView('bogus'), false);

  assert.match(SRC, /function isSideView\(/, '读侧与写侧合用同一个判定函数');
  const readInit = SRC.slice(
    SRC.indexOf('const [sideView, setSideView] = useState('),
    SRC.indexOf('const [sideView, setSideView] = useState(') + 400,
  );
  assert.match(readInit, /isSideView\(saved\)/, '读侧经白名单收口');
  const switchBody = SRC.slice(
    SRC.indexOf('const switchSideView = useCallback('),
    SRC.indexOf('const switchSideView = useCallback(') + 700,
  );
  assert.match(switchBody, /isSideView\(next\)/, '写侧经同一白名单收口，不落非法值');
});

test('TK-143：进入列表视图后落盘值就是白名单里的 id', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  fx.click(sideViewButton(fx.tree, '书签'));
  await fx.settle();
  assert.equal(storageValue(fx, LS_SIDE_VIEW), 'bookmarks', '落盘值与读侧白名单一致');

  fx.click(sideViewButton(fx.tree, '目录'));
  await fx.settle();
  assert.equal(storageValue(fx, LS_SIDE_VIEW), 'toc', '回目录同样落在白名单内');
});

/* ─────────────────── TK-40 视图/页签点击先退出查询态 ─────────────────── */
/* NX-05：跨讲查询改走 query.unified（§2.3），结果面是「总目录 → 讲次 → 行」的树。
 * 本组用例只关心「查询态」这一件事，桩按 unified 回包形状给（D90 只增演进：断言不变）。 */
const QUERY_HIT = {
  text: '第1讲 例1.1',
  groups: [
    {
      type: 'example',
      items: [{ lecture: 'l1', blockId: 'b1', anchor: 'a1', label: '例1.1', path: { lectureLabel: '第1讲' } }],
    },
  ],
  total: 1,
  truncated: false,
  stats: { branches: [{ type: 'example', count: 1 }] },
};

test('TK-40：查询态点视图即退出查询，铺回该视图', async (t) => {
  const fx = createPanelFixture({
    api: {
      async queryUnified() {
        return QUERY_HIT;
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  typeInto(fx, '第3讲 例3.5 / 第三讲例四', '第1讲 例1.1');
  fx.click(clickableByText(fx.tree, '查询'));
  await fx.settle();
  assert.ok(nodeByName(fx.tree, 'QueryResultList'), '前置：查询结果占住侧栏');

  fx.click(sideViewButton(fx.tree, '书签'));
  await fx.settle();
  assert.equal(nodeByName(fx.tree, 'QueryResultList'), null, '点视图按钮即退出查询态');
  assert.ok(nodeByName(fx.tree, 'BookmarksList'), '侧栏铺回书签列表');
});

test('TK-40：查询态点页签即退出查询，正文跟着切换', async (t) => {
  const fx = createPanelFixture({
    api: {
      async queryUnified() {
        return QUERY_HIT;
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  typeInto(fx, '第3讲 例3.5 / 第三讲例四', '第1讲 例1.1');
  fx.click(clickableByText(fx.tree, '查询'));
  await fx.settle();
  assert.ok(nodeByName(fx.tree, 'QueryResultList'), '前置：查询结果占住侧栏');

  const tabs = docTabsIn(fx.tree);
  assert.ok(tabs.length, '正文页签栏要有页签');
  fx.click(tabs[0]);
  await fx.settle();
  assert.equal(nodeByName(fx.tree, 'QueryResultList'), null, '点页签即退出查询态');
  assert.ok(nodeByName(fx.tree, 'BookTocList') || nodeByName(fx.tree, 'LectureTocList'), '侧栏铺回目录面');
});

/* ─────────────────── TK-41 → TK-203 汇总态返回总目录走页内层级 ─────────────────── */
test('TK-41→TK-203：汇总页点「返回总目录」留在本页签，侧栏换总目录（D64 页内导航）', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const lectureTabs = docTabsIn(fx.tree);
  assert.ok(lectureTabs.length, '前置：首屏已打开一讲');
  const recentLabel = textOf(lectureTabs[0]).trim();

  await openDigestTab(fx);
  assert.ok(nodeByName(fx.tree, 'DigestLayer'), '前置：汇总层在屏上');
  assert.equal(nodeByName(fx.tree, 'DigestFilterBar') != null, true, '前置：活动页签是汇总页');

  const back = clickableByText(fx.tree, '返回总目录');
  assert.ok(back, '汇总面导航头是「返回总目录」');
  fx.click(back);
  await fx.settle();

  /* D64 授权演进点之三：原断言要求「正文离开汇总面 + 活动页签切到最近一讲」，那是 TK-41 选项a
   * 的切页签行为，已被用户期望的页内层级导航推翻。这里改断页内语义，保留「讲次页签还在」
   * 与「侧栏回到目录面」两条原断言，另增层级、回程与不切页签断言（只增不减）。 */
  assert.ok(nodeByName(fx.tree, 'DigestLayer'), '正文区仍是汇总层（不跳去讲次正文）');
  const lectureTab = docTabsIn(fx.tree).find((node) => textOf(node).trim() === recentLabel);
  assert.ok(lectureTab, '讲次页签还在：' + recentLabel);
  assert.equal(lectureTab.props['aria-selected'], false, '活动页签不切到讲次正文');
  const digestTab = docTabsIn(fx.tree).find((node) => textOf(node).includes('题目汇总页'));
  assert.ok(digestTab, '汇总页签还在');
  assert.equal(digestTab.props['aria-selected'], true, '活动页签仍是汇总页（页内导航）');
  const tocBtn = sideViewButton(fx.tree, '目录');
  assert.equal(tocBtn.props['aria-pressed'], true, '侧栏回到目录面');
  assert.ok(nodeByName(fx.tree, 'BookTocList'), '侧栏铺的是书面级总目录');
  assert.equal(nodeByName(fx.tree, 'DigestTocPane'), null, '汇总目录让位给总目录');

  const restore = clickableByText(fx.tree, '回到题目汇总目录');
  assert.ok(restore, '总目录档给「回到题目汇总目录」');
  fx.click(restore);
  await fx.settle();
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '回程回到汇总目录');
  const stillDigest = docTabsIn(fx.tree).find((node) => textOf(node).includes('题目汇总页'));
  assert.equal(stillDigest.props['aria-selected'], true, '全程不切页签');
});

/* ─────────────────── TK-45 本讲下拉独立 popFilter 不回写 LS ─────────────────── */
test('TK-45：本讲下拉用独立 popFilter，打开下拉不写筛选 LS、不影响页签列表', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '前置：书面级总目录在位');
  const activeKey = toc.props.activeKey;
  assert.ok(activeKey, '前置：已激活一讲');

  const popBtn = clickableByText(fx.tree, '本讲例题');
  assert.ok(popBtn, '正文工具条有「本讲例题」下拉');
  fx.click(popBtn);
  await fx.settle();

  assert.equal(storageValue(fx, LS_EXAMPLE_FILTER), null, '打开下拉不写例题筛选 LS（D7-#16 的跨视图副作用）');
  assert.equal(storageValue(fx, LS_WRONG_FILTER), null, '打开下拉不写错题筛选 LS');
  const popList = nodeByName(fx.tree, 'ExamplesList');
  assert.ok(popList, '下拉里是例题列表');
  assert.equal(popList.props.filter.lecture, activeKey, '下拉自己把讲次锁在当前这一讲');

  /* 下拉内改筛选只改内存：仍不写 LS，页签列表的持久筛选不被改写 */
  popList.props.onFilter({ lecture: 'l2' });
  fx.render();
  assert.equal(storageValue(fx, LS_EXAMPLE_FILTER), null, '下拉内改筛选同样不回写 LS');
  assert.equal(nodeByName(fx.tree, 'ExamplesList').props.filter.lecture, 'l2', '下拉内的改动只在内存里生效');

  /* 收起下拉后页签列表仍用持久筛选（未被下拉污染） */
  fx.click(clickableByText(fx.tree, '本讲例题'));
  await fx.settle();
  fx.click(clickableByText(fx.tree, '错题'));
  await fx.settle();
  const tabList = nodeByName(fx.tree, 'WrongbookList');
  assert.ok(tabList, '错题页签铺出错题列表');
  assert.equal(tabList.props.filter.lecture, '', '页签列表的讲次筛选没被下拉改写');
});

/* ─────────────────── TK-38 查询序号守卫 + busy（NX-05 改走 query.unified） ─────────────────── */
const unifiedEcho = (text) => ({
  text,
  groups: [
    { type: 'example', items: [{ lecture: 'l1', blockId: text, label: text, path: { lectureLabel: '第1讲' } }] },
  ],
  total: 1,
  truncated: false,
  stats: { branches: [{ type: 'example', count: 1 }] },
});

test('TK-38：连续两次查询只显示第二次的结果，查询中按钮置灰', async (t) => {
  const pending = new Map();
  const fx = createPanelFixture({
    api: {
      queryUnified(text) {
        return new Promise((resolve) => {
          pending.set(text, () => resolve(unifiedEcho(text)));
        });
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  /* 结果面的内容是子组件渲染的，夹具只出 vnode：按它拿到的 result / busy 断言，
   * 文案另行用 renderSubcomponent 直渲染核一遍。 */
  const paneProps = () => nodeByName(fx.tree, 'QueryResultList').props;

  typeInto(fx, '第3讲 例3.5 / 第三讲例四', '第一次');
  fx.click(clickableByText(fx.tree, '查询'));
  await fx.settle();
  const busyBtn = clickableByText(fx.tree, '查询');
  assert.equal(busyBtn.props.disabled, true, '查询在飞时按钮置灰');
  assert.equal(busyBtn.props['aria-busy'], true, '查询在飞时 aria-busy 为真');
  assert.equal(paneProps().busy, true, '结果面收到忙态');
  assert.equal(
    textOf(renderSubcomponent('QueryResultList', { result: null, busy: true, onJump() {} })),
    '查询中…',
    '忙态文案是「查询中…」',
  );

  typeInto(fx, '第3讲 例3.5 / 第三讲例四', '第二次');
  pressEnter(fx, '第3讲 例3.5 / 第三讲例四');
  await fx.settle();
  assert.equal(pending.size, 2, '两次查询都发出去了');

  /* 后发的先回：只有它落渲染 */
  pending.get('第二次')();
  await fx.settle();
  assert.equal(paneProps().result.groups[0].items[0].label, '第二次', '第二次的结果上屏');

  /* 先发的晚到：序号已过期，丢弃 */
  pending.get('第一次')();
  await fx.settle();
  assert.equal(paneProps().result.groups[0].items[0].label, '第二次', '晚到的第一次结果不得覆盖');
  assert.equal(paneProps().busy, false, '收尾后忙态解除');
  assert.equal(clickableByText(fx.tree, '查询').props.disabled, false, '收尾后按钮恢复可用');
});

/* ─────────────────── TK-61 四类筛选同一读写路径 ─────────────────── */
test('TK-61：汇总筛选走 readJsonFilter 归一，坏值回默认（不再另走一条读路径）', async (t) => {
  const fx = createPanelFixture({
    storage: { [LS_DIGEST_FILTER]: '{"lecture":"l1","difficulty":"bogus","scope":"weird"}' },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  await openDigestTab(fx);
  const bar = nodeByName(fx.tree, 'DigestFilterBar');
  assert.ok(bar, '汇总筛选条在位');
  assert.deepEqual(
    bar.props.filter,
    { lecture: 'l1', difficulty: '', scope: 'all' },
    '坏难度与坏范围按同一份 normalize 归一',
  );
});

test('TK-61：汇总筛选坏 JSON 回默认，与例题/错题同一份回退口径', async (t) => {
  const fx = createPanelFixture({ storage: { [LS_DIGEST_FILTER]: 'not-json' } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  await openDigestTab(fx);
  const bar = nodeByName(fx.tree, 'DigestFilterBar');
  assert.deepEqual(bar.props.filter, { lecture: '', difficulty: '', scope: 'all' }, '坏 JSON 回默认三项');

  /* 三类筛选的读只经 readJsonFilter、写只经 usePersistedFilter：没有哪一类自己 readLS + JSON.parse，
   * 也没有第二套坏值回退口径（E16 的落点就是这一对函数）。 */
  assert.match(SRC, /function readJsonFilter\(key, fallback, normalize\)/, '共享读入口在位');
  assert.match(
    SRC,
    /function usePersistedFilter\(lsKey, fallback, normalize\)/,
    '抽出 usePersistedFilter(lsKey, fallback, normalize)',
  );
  assert.equal((SRC.match(/usePersistedFilter\(\s*LS\./g) || []).length, 3, '汇总/例题/错题三处读写都走同一个 hook');
  assert.doesNotMatch(
    SRC,
    /readLS\(LS\.(digestFilter|exampleFilter|wrongFilter)/,
    '三类筛选不再各自 readLS 直读（那正是原来汇总那一条另走的路）',
  );
  const hookBody = SRC.slice(
    SRC.indexOf('function usePersistedFilter('),
    SRC.indexOf('function usePersistedFilter(') + 700,
  );
  assert.match(hookBody, /readJsonFilter\(lsKey, fallback, normalize\)/, 'hook 的读走共享入口');
  assert.match(hookBody, /writeLS\(lsKey, JSON\.stringify\(next\)\)/, 'hook 的写落同一个键');
});

/* ─────────────────── TK-53 到期队列上限提示与入口 ─────────────────── */
function dueQueueOf(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: 'due' + i,
    lecture: 'l1',
    blockId: 'b' + i,
    label: '例' + (i + 1),
    dueAt: '2026-11-01T00:00:00.000Z',
    stage: 1,
  }));
}

function wrongbookListProps(overrides) {
  const dueQueue = overrides.dueQueue || dueQueueOf(0);
  return Object.assign(
    {
      wrongbook: {
        total: dueQueue.length,
        mastered: 0,
        pending: dueQueue.length,
        dueQueue,
        byDifficulty: { easy: 1, medium: 0, hard: 0 },
      },
      entries: [],
      error: '',
      filter: { lecture: '', difficulty: '', mastered: '' },
      lectures: [],
      head: null,
      onFilter() {},
      onJump() {},
      onMastered() {},
      onRedo() {},
      lectureLabel: (key) => String(key || ''),
      dueAll: false,
      onMoreDue() {},
    },
    overrides,
  );
}

test('TK-53：到期队列超 30 道给「还有 N 道」提示与查看全部入口，表头写显示/共', () => {
  const tree = renderSubcomponent('WrongbookList', wrongbookListProps({ dueQueue: dueQueueOf(45) }));
  const text = textOf(tree);
  const rows = walk(tree).filter((node) => node && node.props && node.props.className === 'mlp-listrow');
  assert.equal(rows.length, 30, '默认铺 30 道');
  assert.ok(text.indexOf('显示 30 / 共 45 道') >= 0, '表头写「显示 30 / 共 45 道」，实际文案含：' + text.slice(0, 200));
  assert.ok(text.indexOf('还有 15 道') >= 0, '截断处写「还有 15 道」');
  const allBtn = walk(tree).find(
    (node) => node && node.props && typeof node.props.onClick === 'function' && textOf(node).trim() === '查看全部',
  );
  assert.ok(allBtn, '给「查看全部」入口（超过 30 道不该静默漏题）');
});

test('TK-53：查看全部后到期队列放开上限，不再截断也不留提示', () => {
  let more = 0;
  const tree = renderSubcomponent(
    'WrongbookList',
    wrongbookListProps({
      dueQueue: dueQueueOf(45),
      dueAll: true,
      onMoreDue() {
        more += 1;
      },
    }),
  );
  const rows = walk(tree).filter((node) => node && node.props && node.props.className === 'mlp-listrow');
  assert.equal(rows.length, 45, '放开后 45 道全铺');
  const text = textOf(tree);
  assert.equal(text.indexOf('还有'), -1, '不截断就不留「还有 N 道」');
  assert.ok(text.indexOf('复习队列 45 道') >= 0, '表头回到单一总数');

  const compact = renderSubcomponent('WrongbookList', wrongbookListProps({ dueQueue: dueQueueOf(12) }));
  assert.equal(
    walk(compact).filter((node) => node && node.props && node.props.className === 'mlp-listrow').length,
    12,
    '不超过 30 道时全铺',
  );
  assert.equal(more, 0);
});
