/* UX-1（本讲例题／题目汇总弹层打开极卡）窗口化回归用例。
 *
 * 覆盖：① 纯函数 virtualWindow 的区间/占位口径；② 54 / 200 条都只渲染窗口内 + overscan 行；
 * ③ 滚动到中段后可见行是中段条目；④ 容器单一 onClick 委托，跳转/收题回调定位正确；
 * ⑤ 既有计数文案、「加载更多」文案与三态不回归；⑥ 整面板夹具路径打开下拉同样走窗口化。
 *
 * 手法与 tk206 同口径：loadInstrumentedClient 把 ExamplesList / virtualWindow 临时补进接缝，
 * 用最小 hooks 运行时直渲染组件体；整面板路径走 createPanelFixture。生产源码不留测试钩子。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInstrumentedClient } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1' },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1' },
];

function makeItems(n) {
  return Array.from({ length: n }, (_, i) => ({
    lecture: 'l1',
    blockId: 'b-' + (i + 1),
    anchor: '#b-' + (i + 1),
    label: '例1.' + (i + 1),
    stars: String((i % 3) + 1),
    difficulty: ['easy', 'medium', 'hard'][i % 3],
  }));
}

function makeProps(n, overrides) {
  return Object.assign(
    {
      examples: { items: makeItems(n), total: n },
      examplesLoading: false,
      filter: { difficulty: '', lecture: '' },
      lectures: LECTURES,
      wrongbookIds: new Set(),
      exampleLimit: 200,
      onFilter() {},
      onJump() {},
      onCollect() {},
      onMore() {},
      lectureLabel: () => '第1讲',
      head: null,
    },
    overrides || {},
  );
}

/* ── 最小 hooks 运行时（与 tk170 夹具同口径）：useState 真存值，useEffect 收 cleanup ── */
function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function createHarness() {
  const runtime = { slots: [], index: 0, pendingEffects: [] };
  function slot(kind, init) {
    const index = runtime.index;
    runtime.index += 1;
    let cell = runtime.slots[index];
    if (!cell) {
      cell = { kind, seeded: false };
      runtime.slots[index] = cell;
    }
    if (!cell.seeded) {
      cell.seeded = true;
      cell.value = typeof init === 'function' ? init() : init;
      if (kind === 'ref') cell.current = init;
    }
    return cell;
  }
  const react = {
    useState(init) {
      const cell = slot('state', init);
      if (!cell.set) {
        cell.set = (next) => {
          cell.value = typeof next === 'function' ? next(cell.value) : next;
        };
      }
      return [cell.value, cell.set];
    },
    useRef(init) {
      return slot('ref', init);
    },
    useEffect(fn, deps) {
      const cell = slot('effect', null);
      if (!cell.hasDeps || !sameDeps(cell.deps, deps)) {
        cell.deps = deps;
        cell.hasDeps = true;
        cell.fn = fn;
        runtime.pendingEffects.push(cell);
      }
    },
    useCallback(fn) {
      return fn;
    },
    useMemo(fn) {
      return fn();
    },
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity) };
    },
    memo: (fn) => fn,
    forwardRef: (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render }),
  };
  function runEffects() {
    const pending = runtime.pendingEffects;
    runtime.pendingEffects = [];
    for (const cell of pending) {
      if (typeof cell.cleanup === 'function') cell.cleanup();
      if (typeof cell.fn === 'function') {
        const ret = cell.fn();
        cell.cleanup = typeof ret === 'function' ? ret : null;
      }
    }
  }
  /* 每次渲染前重置 hook 槽位序号（同 tk170 夹具口径），保证跨渲染取到同一格状态 */
  function resetIndex() {
    runtime.index = 0;
  }
  /* 用例之间清空槽位与副作用记账，避免上一例的滚动偏移串到下一例 */
  function reset() {
    runtime.slots = [];
    runtime.index = 0;
    runtime.pendingEffects = [];
  }
  return { react, runEffects, resetIndex, reset };
}

const harness = createHarness();
const loaded = loadInstrumentedClient({
  expose: ['ExamplesList', 'virtualWindow', 'EXAMPLE_ROW_H', 'EXAMPLE_VIEWPORT_H', 'EXAMPLE_OVERSCAN'],
  react: harness.react,
});
const { ExamplesList, virtualWindow, EXAMPLE_ROW_H, EXAMPLE_VIEWPORT_H, EXAMPLE_OVERSCAN } = loaded.helpers;

assert.equal(typeof ExamplesList, 'function', '摘不到 ExamplesList');
assert.equal(typeof virtualWindow, 'function', '摘不到 virtualWindow 纯函数');

const ROW_CAP = Math.ceil(EXAMPLE_VIEWPORT_H / EXAMPLE_ROW_H) + EXAMPLE_OVERSCAN;

function render(props) {
  harness.resetIndex();
  const tree = ExamplesList(props);
  harness.runEffects();
  return tree;
}

function rowsOf(tree) {
  return walk(tree).filter((n) => n.props && n.props.className === 'mlp-exrow');
}

function nodeByName(tree, name) {
  return walk(tree).find((n) => n && typeof n.type === 'function' && n.type.name === name) || null;
}

function clickableByText(tree, text) {
  return (
    walk(tree).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === text) || null
  );
}

test('UX-1① virtualWindow：首屏区间 / 中段区间 / 空表 / 占位高度口径正确', () => {
  const top = virtualWindow(200, 0, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, EXAMPLE_OVERSCAN);
  assert.deepEqual({ start: top.start, end: top.end }, { start: 0, end: ROW_CAP }, '首屏：0 起，视口 + overscan');
  assert.equal(top.offsetTop, 0, '首屏占位顶为 0');
  assert.equal(top.offsetHeight, 200 * EXAMPLE_ROW_H, 'holder 撑出全量高度');

  const mid = virtualWindow(200, 50 * EXAMPLE_ROW_H, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, EXAMPLE_OVERSCAN);
  assert.equal(mid.start, 46, '中段：起始行 = floor(50) - overscan');
  assert.equal(mid.end, 66, '中段：结束行 = ceil(50 + 视口) + overscan');

  const empty = virtualWindow(0, 0, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, EXAMPLE_OVERSCAN);
  assert.deepEqual({ start: empty.start, end: empty.end }, { start: 0, end: 0 }, '空表区间为空');

  const clamp = virtualWindow(200, 0, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, 0);
  assert.equal(clamp.start, 0, 'overscan=0 时起始不越界');
});

test('UX-1② 54 条：只渲染窗口内行，计数文案逐字保留，无「加载更多」', () => {
  harness.reset();
  const tree = render(makeProps(54));
  const rows = rowsOf(tree);
  assert.ok(rows.length <= ROW_CAP, `行数 ${rows.length} ≤ 窗口上限 ${ROW_CAP}`);
  assert.ok(textOf(tree).includes('例题 54 条 · 已显示 54 条'), '计数文案不变');
  assert.equal(
    walk(tree).some((n) => n.props && n.props.className === 'mlp-more'),
    false,
    '54 条未触达上限，不显示加载更多',
  );
});

test('UX-1③ 200 条：同样只渲染窗口内行；超上限时「加载更多」文案与总数不变', () => {
  harness.reset();
  const tree = render(makeProps(200));
  const rows = rowsOf(tree);
  assert.ok(rows.length <= ROW_CAP, `行数 ${rows.length} ≤ 窗口上限 ${ROW_CAP}`);
  assert.ok(textOf(tree).includes('例题 200 条 · 已显示 200 条'), '200 条计数文案不变');

  const moreTree = render(makeProps(240, { exampleLimit: 200 }));
  const more = walk(moreTree).find((n) => n.props && n.props.className === 'mlp-more');
  assert.ok(more, '超上限时给「加载更多」');
  assert.equal(textOf(more).trim(), '加载更多（还有 40 条，共 240 条）', '加载更多文案逐字保留');
});

test('UX-1④ 滚动到中段后，可见行是中段条目（首屏与中段不串题）', () => {
  harness.reset();
  const props = makeProps(200);
  let tree = render(props);
  const viewport = walk(tree).find((n) => n.props && n.props.className === 'mlp-ex-viewport');
  assert.ok(viewport, '窗口视口在位');

  viewport.props.onScroll({ target: { scrollTop: 50 * EXAMPLE_ROW_H } });
  tree = render(props);

  const rows = rowsOf(tree);
  const mid = virtualWindow(200, 50 * EXAMPLE_ROW_H, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, EXAMPLE_OVERSCAN);
  assert.equal(rows.length, mid.end - mid.start, '中段行数 = 窗口区间长度');
  const firstLabel = textOf(rows[0]).trim();
  const lastLabel = textOf(rows[rows.length - 1]).trim();
  assert.ok(firstLabel.includes('例1.' + (mid.start + 1)), '首行是中段起始条目');
  assert.ok(lastLabel.includes('例1.' + mid.end), '末行是中段末条目');
});

test('UX-1⑤ 容器委托：点跳转钮回调定位到对应条目，点收题钮回调收该题', () => {
  const jumps = [];
  const collects = [];
  const props = makeProps(200, {
    onJump: (lecture, blockId, anchor) => jumps.push([lecture, blockId, anchor]),
    onCollect: (item) => collects.push(item),
  });
  harness.reset();
  const tree = render(props);
  const viewport = walk(tree).find((n) => n.props && n.props.className === 'mlp-ex-viewport');
  const row = rowsOf(tree)[0];
  const jumpBtn = walk(row).find((n) => n.props && n.props['data-ex-act'] === 'jump');
  const collectBtn = walk(row).find((n) => n.props && n.props['data-ex-act'] === 'collect');
  assert.ok(jumpBtn && collectBtn, '跳转 / 收题两个按钮在位');

  const rowEl = {
    getAttribute: (key) => (key === 'data-ex-lecture' ? row.props['data-ex-lecture'] : row.props['data-ex-block']),
  };
  const fire = (btn, act) =>
    viewport.props.onClick({
      target: { closest: (sel) => (sel === '[data-ex-row]' ? rowEl : { getAttribute: () => act }) },
    });

  fire(jumpBtn, 'jump');
  fire(collectBtn, 'collect');
  assert.deepEqual(jumps, [['l1', 'b-1', '#b-1']], '跳转回调带讲次 / 块 / 锚点');
  assert.equal(collects.length, 1, '收题回调触发一次');
  assert.equal(collects[0].blockId, 'b-1', '收题回调落到同一条');
});

test('UX-1⑥ 整面板夹具：打开「本讲例题」下拉，例题 props 接通，组件体窗口化行数与文案不回归', async (t) => {
  const fx = createPanelFixture({
    api: { listExamples: async () => ({ items: makeItems(54), total: 54 }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const popBtn = clickableByText(fx.tree, '本讲例题');
  assert.ok(popBtn, '工具条有「本讲例题」下拉');
  fx.click(popBtn);
  await fx.settle();

  const list = nodeByName(fx.tree, 'ExamplesList');
  assert.ok(list, '下拉里是例题列表');
  assert.equal(list.props.examples.items.length, 54, '下拉拿到 54 条例题');
  /* 夹具 React 桩不代执行子组件体：用整面板传入的 props 直渲染组件体，断窗口行数与计数文案 */
  const Body = list.type(list.props);
  const rows = rowsOf(Body);
  assert.ok(rows.length <= ROW_CAP, `整面板路径行数 ${rows.length} ≤ 窗口上限 ${ROW_CAP}`);
  assert.ok(textOf(Body).includes('例题 54 条 · 已显示 54 条'), '整面板路径计数文案不变');
});
