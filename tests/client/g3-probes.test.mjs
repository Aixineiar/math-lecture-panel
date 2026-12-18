/* 阶段3 W3-G3（无障碍与控件门控）定向探针：TK-57 / 49 / 50 / 51 / 146 / 164 / 48。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；决策：lead D60①（能力门控接线）、
 * 裁决 D63（TK-48 取核验卡第二选项：遮罩内嵌只读题目摘要，保留宿主 Modal，不改 fe-d 断言）。
 *
 * 三种手法：
 * ① 可渲染夹具（tests/client/tk170-fixture.mjs，TK-170 交付，本文件只读）真跑组件体：开页签、发 ready
 *   带能力清单、点工具条按钮、按方向键、看层结构与 aria；
 * ② 源码静态断言钉住入口门控与复用点（hasCapability 接三条入口、页签栏复用 groupKeyNav、aria-label 与
 *   title 解耦）——client.js 拆过 hook、行号会漂，一律按符号定位；
 * ③ 切函数体执行（tests/client/client-probe.mjs 同法）验证 BookIcon 读 props.size。
 *
 * 红线：既有用例与既有夹具（client-fixture / client-probe / tk170-fixture / fe-d）一律只读；本文件只增断言。
 * 不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient, extractFunction, makeScopedFunction } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

/* 工具条与下拉挂了 document 级监听；Node 没有 document。这里给最小实现：getElementById 恒返回 null
 * （页签栏方向键「按 id 把焦点找回按钮」的那一步在 Node 里不产生副作用），其余只为让 effect 跑得下去。 */
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    getElementById() {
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
const DOC_TABS = 'mlp.panel.doc-tabs';
/* 真实正文 ready 恒带的六项（src/shared/bridge-contract.mjs 里 capability 非空的消息） */
const ALL_CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];
/* TK-49 卡片的六个依赖正文的控件（当前实现里的可见文案） */
const SIX_DOC_CONTROLS = ['查询', '添加书签', '本篇标记', '本讲例题', '本讲错题', '本讲题目汇总'];

/* ── 树上的小工具（与 g1/g2 探针同口径） ── */
function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function inputByPlaceholder(tree, placeholder) {
  return (
    walk(tree).find(
      (node) =>
        node && node.props && node.props.placeholder === placeholder && typeof node.props.onChange === 'function',
    ) || null
  );
}

/* 工具条上现在有两个「查询」（跨讲查询组 + 阅读组篇内查询，UX-10 改文案），
 * 按 fe-d T-7 锁定的悬停文案认出阅读组那一颗。 */
function readerSearchBtn(fx) {
  return (
    walk(fx.tree).find((node) => {
      if (!node || !node.props || typeof node.props.onClick !== 'function') return false;
      return textOf(node).trim() === '查询' && /在当前讲次内搜索关键词/.test(String(node.props.title || ''));
    }) || null
  );
}

function clickablesByText(node, text) {
  return walk(node).filter((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === text);
}

function layerByClass(tree, cls) {
  return walk(tree).find((n) => n && n.props && n.props.className === cls) || null;
}

/* Toast 栈是 memo 子组件，夹具只跑根组件体，所以按根传给它的 toasts 读文案
 * （与点按钮触发的 pushToast 是同一条状态）。 */
function toastTextOf(fx) {
  const stack = nodeByName(fx.tree, 'ToastStackView');
  return ((stack && stack.props.toasts) || []).map((t) => String(t && t.text)).join(' | ');
}

/* 子组件直渲染（g2-probes 同法）：memo 恒等 + 真 createElement 出 vnode，列表体内不含 hooks。 */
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

function twoTabsFixture() {
  return createPanelFixture({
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
}

/* 打开一讲并让它 ready：caps 传数组就是正文自报的能力清单，传 null 表示 ready 不带 capabilities 字段 */
async function openReadyLecture(t, caps) {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：讲次页签与正文帧要挂上');
  const payload = { blocks: [] };
  if (caps !== null) payload.capabilities = caps;
  fx.emit(docId, 'ready', payload);
  await fx.settle();
  return { fx, docId };
}

/* ─────────────────── TK-57：能力门控接线（D60①） ─────────────────── */
test('TK-57：hasCapability 接进 searchInLecture / markBlock / jumpToBlock 三条入口', () => {
  const entries = [
    ['searchInLecture', 'search'],
    ['markBlock', 'mark'],
    ['jumpToBlock', 'jump'],
  ];
  for (const [name, cap] of entries) {
    const start = SRC.indexOf('const ' + name + ' = useCallback(');
    assert.ok(start >= 0, name + ' 的 useCallback 锚点不见了（拆 hook 后要按符号重定）');
    const head = SRC.slice(start, start + 900);
    assert.match(
      head,
      new RegExp("hasCapability\\('" + cap + "'"),
      name + ' 入口要按 ' + cap + ' 能力门控（缺能力不暴露入口）',
    );
  }
  assert.match(SRC, /const hasCapability = useCallback/, 'hasCapability 符号保留（fe-d TK-14 断言面）');
  const uses = SRC.match(/hasCapability\(/g) || [];
  assert.ok(uses.length >= 4, '门控符号被真实调用（定义 1 处 + 三条入口），不是只写不读，实际 ' + uses.length + ' 处');
});

test('TK-57：能力清单缺失时读桥契约中央表（contractRef 真实消费）', () => {
  const start = SRC.indexOf('const capabilityListFor');
  assert.ok(start >= 0, '能力清单取值函数在位（清单缺失走中央表兜底）');
  const block = SRC.slice(start, start + 700);
  assert.match(block, /contractRef\.current/, '清单缺失时读中央表，不只写不读');
  assert.match(block, /\.capabilities/, '读的是中央表的能力字段');
  const gateStart = SRC.indexOf('const hasCapability = useCallback');
  assert.ok(gateStart >= 0, 'hasCapability 在位');
  assert.match(
    SRC.slice(gateStart, gateStart + 400),
    /capabilityListFor\(/,
    'hasCapability 走清单取值函数（空清单放行、缺标志裁剪）',
  );
});

test('TK-57：正文声明六项能力时，查询照常可用并发 search（正常行为零变化）', async (t) => {
  const { fx, docId } = await openReadyLecture(t, ALL_CAPS);
  const btn = readerSearchBtn(fx);
  assert.ok(btn, '「查询」在位');
  assert.ok(!btn.props.disabled, '能力齐时按钮不禁用');
  assert.match(String(btn.props.title || ''), /在当前讲次内搜索关键词/, '启用态悬停文案保持 fe-d T-7 逐字口径');
  const input = inputByPlaceholder(fx.tree, '本篇搜关键词');
  assert.ok(input, '本篇搜索输入框在位');
  input.props.onChange({ target: { value: '极限' } });
  fx.render();
  fx.click(readerSearchBtn(fx));
  const sent = fx.sentTo(docId);
  assert.ok(
    sent.some((m) => m.type === 'search' && m.payload && m.payload.query === '极限'),
    '能力齐时照常把 search 发到正文',
  );
});

test('TK-57：正文缺 search 能力 → 按钮置灰写原因，入口不发请求', async (t) => {
  const { fx, docId } = await openReadyLecture(t, ['theme', 'pack', 'progress']);
  const btn = readerSearchBtn(fx);
  assert.equal(btn.props.disabled, true, '缺 search 能力时按钮禁用');
  assert.match(String(btn.props.title || ''), /没有声明 search 能力/, '悬停写明缺哪一项能力');
  fx.click(btn);
  await fx.settle();
  assert.equal(
    fx.sentTo(docId).some((m) => m.type === 'search'),
    false,
    '入口被拒时不再往正文发 search',
  );
  assert.match(toastTextOf(fx), /没有声明 search 能力/, '入口被拒时给一条原因提示');
});

test('TK-57：正文缺 mark 能力 → 右键标记入口不下笔、不写 sidecar', async (t) => {
  const { fx, docId } = await openReadyLecture(t, ['theme', 'pack', 'search', 'jump', 'progress']);
  fx.emit(docId, 'mark-add', { color: 'amber' });
  await fx.settle();
  assert.equal(
    fx.api.calls.some((call) => call.method === 'writeSidecar' && call.args[0] === 'marks'),
    false,
    '缺 mark 能力时标记写不进 sidecar',
  );
  assert.match(toastTextOf(fx), /没有声明 mark 能力/, '给出一条原因提示');
});

test('TK-57：正文未声明能力清单（空表）时不做裁剪，保留既有行为', async (t) => {
  const { fx, docId } = await openReadyLecture(t, []);
  const btn = readerSearchBtn(fx);
  assert.ok(!btn.props.disabled, '空清单视为未声明，按钮不因能力被禁');
  /* UX-6 起空查询不再发请求（无高亮时是静默 no-op），这里先给关键词，让本用例继续只考「能力裁剪」 */
  const input = inputByPlaceholder(fx.tree, '本篇搜关键词');
  input.props.onChange({ target: { value: '极限' } });
  fx.render();
  fx.click(readerSearchBtn(fx));
  assert.ok(
    fx.sentTo(docId).some((m) => m.type === 'search'),
    '空清单时照常发 search（与 g1-probes 的 ready{capabilities:[]} 口径一致）',
  );
});

test('TK-57/task-18：ready 能力清单为准，未声明 search 时裁剪（面板不再同源读 iframe 中央表）', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  const frame = fx.frames.get(docId);
  assert.ok(frame, '正文帧挂上');
  /* 桥把 iframe 能力经 ready 上报；面板用这份清单判定，不再读 frame.contentWindow。 */
  fx.emit(docId, 'ready', { blocks: [], capabilities: ['progress'] });
  await fx.settle();
  const btn = readerSearchBtn(fx);
  assert.equal(btn.props.disabled, true, 'ready 未声明 search → 按钮禁用（能力清单被真实消费）');
  assert.match(String(btn.props.title || ''), /search/, '悬停写明缺哪一项能力');
});

/* ─────────────────── TK-49：六控件 disabled + 原因 ─────────────────── */
test('TK-49：一个页签都没有时，六个依赖正文的控件全部禁用并写明原因', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.equal(fx.docIds().length, 0, '前置：空表＝用户全关过，面板不自动再开一讲');
  for (const label of SIX_DOC_CONTROLS) {
    const btn = label === '查询' ? readerSearchBtn(fx) : fx.buttonLabel(label);
    assert.ok(btn, '控件在位：' + label);
    assert.equal(btn.props.disabled, true, label + ' 在没有正文时应禁用');
    assert.match(String(btn.props.title || ''), /先打开一讲/, label + ' 的悬停写明原因');
  }
});

test('TK-49：正文就绪后六个控件恢复可用（禁用只针对不可用态）', async (t) => {
  const { fx } = await openReadyLecture(t, ALL_CAPS);
  for (const label of SIX_DOC_CONTROLS) {
    const btn = label === '查询' ? readerSearchBtn(fx) : fx.buttonLabel(label);
    assert.ok(btn, '控件在位：' + label);
    assert.ok(!btn.props.disabled, label + ' 在正文就绪后可用');
  }
});

/* ─────────────────── TK-50：页签栏方向键 + roving tabindex ─────────────────── */
test('TK-50：页签栏复用 groupKeyNav、roving tabindex、× 移出 Tab 序列', () => {
  const stripIdx = SRC.indexOf("className: 'mlp-docbar'");
  assert.ok(stripIdx >= 0, '页签栏锚点');
  const stripBlock = SRC.slice(stripIdx, stripIdx + 2600);
  assert.match(stripBlock, /onKeyDown: \(e\) => docStripKeyNav\(e\)/, '页签栏挂组内方向键');
  assert.match(stripBlock, /tabIndex: doc\.id === docActive \? 0 : -1/, '页签按钮 roving tabindex');
  assert.match(stripBlock, /className: 'mlp-doctab-x'[\s\S]{0,160}tabIndex: -1/, '× 移出 Tab 序列');
  const navIdx = SRC.indexOf('const docStripKeyNav');
  assert.ok(navIdx >= 0, '页签栏键盘导航函数在位');
  assert.match(SRC.slice(navIdx, navIdx + 700), /groupKeyNav\(/, '方向键复用既有 groupKeyNav，不另写一套');
  assert.match(SRC.slice(navIdx, navIdx + 700), /activateDoc\(/, '选中即切页签');
  assert.match(SRC.slice(navIdx, navIdx + 700), /focusDocTab\(/, '选中后把焦点交给页签按钮');
  const focusIdx = SRC.indexOf('const focusDocTab');
  assert.ok(focusIdx >= 0, '焦点找回函数在位');
  assert.match(
    SRC.slice(focusIdx, focusIdx + 500),
    /getElementById/,
    '焦点按 id 找回页签按钮（组内子节点是容器，直接 focus 容器读屏念不出页签）',
  );
});

test('TK-50：方向键切页签，焦点停靠点跟着换', async (t) => {
  const fx = twoTabsFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const tab1 = fx.tabButton('第1讲');
  const tab2 = fx.tabButton('第2讲');
  assert.ok(tab1 && tab2, '两个讲次页签在位');
  assert.equal(tab1.props.tabIndex, 0, '活动页签是 Tab 停靠点');
  assert.equal(tab2.props.tabIndex, -1, '非活动页签只在方向键里可达');
  const closeBtn = fx.tabClose('第1讲');
  assert.ok(closeBtn, '多页签时页签上有 ×');
  assert.equal(closeBtn.props.tabIndex, -1, '× 不进 Tab 序列（误按 Enter 不会关讲）');
  const strip = layerByClass(fx.tree, 'mlp-docbar');
  assert.equal(typeof strip.props.onKeyDown, 'function', '页签栏要有组内键盘导航');
  strip.props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, currentTarget: { children: [] } });
  fx.render();
  assert.equal(fx.tabButton('第2讲').props['aria-selected'], true, '方向键切到下一个页签');
  assert.equal(fx.tabButton('第2讲').props.tabIndex, 0, '停靠点跟到新页签');
  assert.equal(fx.tabButton('第1讲').props.tabIndex, -1, '旧页签退出 Tab 序列');
});

/* ─────────────────── TK-51：输入 aria-label 与 title 解耦 ─────────────────── */
test('TK-51：识别路径与跨讲检索输入自带 aria-label（不再只靠 title 兜底）', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const folderInput = walk(fx.tree).find(
    (n) =>
      n && n.props && n.type === 'input' && String(n.props.className || '') === 'mlp-input' && !n.props.placeholder,
  );
  assert.ok(folderInput, '识别路径输入框在位');
  assert.equal(folderInput.props['aria-label'], '讲义原始文件夹', '识别输入框自己有 aria-label，读屏不依赖悬停气泡');
  assert.ok(folderInput.props.title, '悬停提示仍然在（两者解耦：提示讲用法，aria 讲名字）');
  const queryInput = inputByPlaceholder(fx.tree, '第3讲 例3.5 / 第三讲例四');
  assert.ok(queryInput, '跨讲检索框在位');
  assert.equal(queryInput.props['aria-label'], '检索关键词', '检索框有 aria-label');
});

test('TK-51：书签/标记筛选与两处备注输入都带 aria-label', () => {
  const lectures = [{ number: 1, key: 'l1', title: '函数极限与连续', outputFile: 'l1.html' }];
  const entry = {
    id: 'b1',
    lecture: 'l1',
    blockId: 'l1-b01',
    title: '第1讲',
    quote: '极限的定义',
    note: '',
    color: 'green',
    createdAt: '2026-11-30T10:00:00.000Z',
  };
  const baseProps = {
    entries: [],
    error: '',
    loading: false,
    head: null,
    lectures,
    filter: {
      lecture: '',
      keyword: '',
      color: '',
      difficulty: '',
      mastered: '',
    },
    noteEdit: null,
    onFilter() {},
    onJump() {},
    onDelete() {},
    onSaveNote() {},
    onStartEdit() {},
    onEditValue() {},
    onCancelEdit() {},
    lectureLabel: () => '第1讲',
  };
  const bm = renderSubcomponent('BookmarksList', baseProps);
  assert.equal(
    inputByPlaceholder(bm, '标题/备注关键字').props['aria-label'],
    '书签关键字',
    '书签筛选关键字框有 aria-label',
  );
  const mk = renderSubcomponent('MarksList', baseProps);
  assert.equal(
    inputByPlaceholder(mk, '原文/备注关键字').props['aria-label'],
    '标记关键字',
    '标记筛选关键字框有 aria-label',
  );
  const bmEditing = renderSubcomponent(
    'BookmarksList',
    Object.assign({}, baseProps, { entries: [entry], noteEdit: { kind: 'bookmark', id: 'b1', value: '' } }),
  );
  assert.equal(
    inputByPlaceholder(bmEditing, '备注（可留空）').props['aria-label'],
    '书签备注',
    '书签备注输入有 aria-label',
  );
  const mkEditing = renderSubcomponent(
    'MarksList',
    Object.assign({}, baseProps, { entries: [entry], noteEdit: { kind: 'mark', id: 'b1', value: '' } }),
  );
  assert.equal(
    inputByPlaceholder(mkEditing, '备注（可留空）').props['aria-label'],
    '标记备注',
    '标记备注输入有 aria-label',
  );
});

/* ─────────────────── TK-146：正文层 tabpanel 双向对齐 ─────────────────── */
test('TK-146：正文层 role=tabpanel，与页签 aria-controls/labelledby 双向对齐', async (t) => {
  const fx = twoTabsFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panels = walk(fx.tree).filter(
    (n) => n && n.props && n.props.className === 'mlp-layer' && n.props.role === 'tabpanel' && n.props.key,
  );
  assert.equal(panels.length, 2, '每个讲次页签一层 tabpanel');
  const layerOf = (tab) =>
    walk(fx.tree).find(
      (n) => n && n.props && n.props.className === 'mlp-layer' && n.props.id === tab.props['aria-controls'],
    ) || null;
  const tab1 = fx.tabButton('第1讲');
  const tab2 = fx.tabButton('第2讲');
  assert.ok(tab1.props.id, '页签有 id');
  assert.equal(tab1.props['aria-controls'], layerOf(tab1).props.id, '页签 aria-controls 指向自己的层');
  assert.equal(layerOf(tab1).props['aria-labelledby'], tab1.props.id, '层 aria-labelledby 指回页签');
  assert.equal(tab2.props['aria-controls'], layerOf(tab2).props.id, '第二个页签同样对齐');
  assert.equal(layerOf(tab1).props.tabIndex, 0, '层可聚焦（tabpanel 惯例）');
  assert.equal(layerOf(tab1).props.hidden, false, '活动层不 hidden');
  assert.equal(layerOf(tab2).props.hidden, true, '非活动层 hidden（读屏不念到隐藏层）');
});

test('TK-146：题目汇总层同样是 tabpanel，labelledby 指向汇总页签', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc && typeof toc.props.onOpenDigest === 'function', '总目录有「题目汇总页」入口');
  toc.props.onOpenDigest();
  await fx.settle();
  const digestTab = fx.tabButton('题目汇总页');
  assert.ok(digestTab, '汇总页签打开');
  const layer = walk(fx.tree).find(
    (n) =>
      n &&
      n.props &&
      n.props.className === 'mlp-layer' &&
      n.props.role === 'tabpanel' &&
      n.props.id === digestTab.props['aria-controls'],
  );
  assert.ok(layer, '汇总层按 aria-controls 对上页签');
  assert.equal(layer.props['aria-labelledby'], digestTab.props.id, '汇总层 labelledby 指回汇总页签');
  assert.equal(layer.props.hidden, false, '汇总层在屏上（不 hidden）');
});

/* ─────────────────── TK-164：BookIcon 读 props.size ─────────────────── */
test('TK-164：BookIcon 读 props.size 写 width/height（缺省 18）', () => {
  const extracted = extractFunction('BookIcon');
  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  const BookIcon = makeScopedFunction(extracted, { h });
  const small = BookIcon({ size: 16 });
  assert.equal(small.props.width, 16, '宿主收起态请求 16px 就按 16 画');
  assert.equal(small.props.height, 16, '高宽同源');
  const fallback = BookIcon();
  assert.equal(fallback.props.width, 18, '没给 size 时保持 18');
  assert.equal(fallback.props.height, 18);
  assert.match(SRC, /function BookIcon\(props\)/, '签名读 props');
});

/* ─────────────────── TK-48：遮罩内嵌只读题目摘要（D63） ─────────────────── */
function wrongbookFixture() {
  const entry = {
    id: 'wb-l1-b03',
    lecture: 'l1',
    blockId: 'l1-b03',
    label: '例3.5',
    addedAt: '2026-11-20T09:00:00.000Z',
    mastered: false,
    difficulty: 'medium',
    review: { stage: 2, dueAt: '2026-11-30T09:00:00.000Z', lapses: 1 },
  };
  const HostModalStub = function HostModalStub() {
    return null;
  };
  const fx = createPanelFixture({
    primitives: { Modal: HostModalStub },
    api: {
      async wrongbookSummary() {
        return {
          total: 1,
          mastered: 0,
          pending: 1,
          byDifficulty: { easy: 0, medium: 1, hard: 0 },
          dueQueue: [
            {
              id: entry.id,
              lecture: 'l1',
              blockId: 'l1-b03',
              label: '例3.5',
              stage: 2,
              dueAt: entry.review.dueAt,
            },
          ],
        };
      },
      async readSidecar(kind) {
        return { revision: 1, entries: kind === 'wrongbook' ? [entry] : [] };
      },
    },
  });
  return { fx, HostModalStub };
}

test('TK-48：判分遮罩内嵌只读题目摘要，判分不必离开遮罩', async (t) => {
  const { fx, HostModalStub } = wrongbookFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const wrongTab = fx.buttonLabel('错题');
  assert.ok(wrongTab, '侧栏有「错题」页签');
  fx.click(wrongTab);
  await fx.settle();
  /* 列表行由 memo 子组件体生成，夹具只跑根组件体，所以按根传给列表的 onRedo 驱动
   * （与点行内「重做」按钮同一个函数，见 g2-probes 对 BookTocList 的同款手法）。 */
  const wrongList = nodeByName(fx.tree, 'WrongbookList');
  assert.ok(wrongList && typeof wrongList.props.onRedo === 'function', '错题列表的「重做」入口接在根上');
  assert.ok((wrongList.props.entries || []).length, '前置：错题条目已取回');
  wrongList.props.onRedo(wrongList.props.entries[0]);
  await fx.settle();

  const modalOf = () =>
    walk(fx.tree).find(
      (n) => n && n.type === HostModalStub && typeof n.props.title === 'string' && n.props.title.indexOf('重做') === 0,
    ) || null;
  const modal = modalOf();
  assert.ok(modal, '重做判分走宿主 Modal（fe-d HOSTFIT T-7 锁定）');
  assert.equal(modal.props.open, true, '点「重做」即打开判分面');
  assert.equal(modal.props.children, undefined, '不往宿主 Modal 塞 children（T-7 断言面）');
  const desc = String(modal.props.description || '');
  assert.match(desc, /例3\.5/, 'description 里写清是哪一道题（题目标签）');
  assert.match(desc, /第1讲/, 'description 带讲次');
  assert.match(desc, /第 2 阶段/, 'description 带当前阶段');
  const footerText = textOf(modal.props.footer);
  assert.match(footerText, /看原题/, '看原题仍在 footer');
  assert.match(footerText, /答错/, '答错仍在 footer');
  assert.match(footerText, /答对/, '答对仍在 footer');
  assert.equal(modal.props.closeLabel, '关闭', '原生关闭钮标签保留');

  const correct = clickablesByText(modal.props.footer, '答对')[0];
  assert.ok(correct, '遮罩内就有「答对」');
  correct.props.onClick();
  await fx.settle();
  assert.ok(
    fx.api.calls.some((call) => call.method === 'writeSidecar' && call.args[0] === 'wrongbook'),
    '遮罩内判分直接写回错题排期',
  );
  assert.equal(modalOf().props.open, false, '判分后遮罩关闭');
});

test('TK-48：判分面仍走宿主 Modal，回退层保留自绘 veil（D63 不换浮条）', () => {
  const start = SRC.indexOf('const redoLayer = HostModal');
  assert.ok(start >= 0, '宿主 Modal 判分路径保留（D63：不减宿主适配）');
  const block = SRC.slice(start, start + 1200);
  assert.match(block, /description: redoDescription/, '判分摘要走 description');
  assert.match(block, /title: redoTitle/, '原生标题保留');
  assert.match(block, /footer: redoFooter/, '判分三钮走 footer');
  assert.doesNotMatch(block, /children:/, '不往宿主 Modal 塞 children（HOSTFIT T-7 断言面）');
  assert.match(SRC, /\.mlp-veil\{position:absolute/, '回退层仍是自绘 veil（未换浮条）');
  assert.doesNotMatch(SRC, /mlp-redobar/, '没有引入 position:fixed 浮条（D63 撤销浮条路线）');
});
