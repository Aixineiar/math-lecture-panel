/* 阶段3 W4-G4（标记/桥/选区）面板侧定向探针：TK-37 / TK-47 / TK-95 / TK-145 / TK-204。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；决策：lead D64（用户汇报②
 * 面板内页签切换丢正文进度，立卡 TK-204，落点与 TK-165 同批）。
 *
 * 三种手法：
 * ① 可渲染夹具（tests/client/tk170-fixture.mjs，只读）真跑组件体：开两个讲次页签、发 progress、
 *   切页签，看桥实际收到了什么；
 * ② 把纯函数（locateQuote / markDedupeKey / sanitizeTocLabel / selectionContextOf / readFrameSelection）
 *   从源码里切出来执行，断言算出来的结果（不是重写一份等价模型）；
 * ③ 源码静态断言钉住接线点（判重键、路由、rAF 合并、净化落点）——client.js 拆过 hook，一律按符号定位。
 *
 * 红线：既有用例与夹具（client-fixture / client-probe / tk170-fixture / fe-d / g1-g3 探针）一律只读；
 * 本文件只增断言。不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient, extractFunction, makeScopedFunction, callWithScope } from './client-probe.mjs';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

/* 工具条与下拉挂了 document 级监听；Node 没有 document。最小实现同 g3-probes 口径。 */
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
/* task-18：选区快照移入 iframe 桥；按符号从桥源定位，不读 iframe DOM。 */
const BRIDGE_SRC = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/template/runtime/mlp-bridge.js'),
  'utf8',
);
const DOC_TABS = 'mlp.panel.doc-tabs';
const ALL_CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];

/* ── 树上的小工具（与 g1/g2/g3 探针同口径） ── */
function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function toastTextOf(fx) {
  const stack = nodeByName(fx.tree, 'ToastStackView');
  return ((stack && stack.props.toasts) || []).map((t) => String(t && t.text)).join(' | ');
}

function toastsOf(fx) {
  const stack = nodeByName(fx.tree, 'ToastStackView');
  return (stack && stack.props.toasts) || [];
}

/* 两讲页签的夹具：侧栏与正文各一份，活动页签是第 1 讲 */
function twoLectureFixture(extra) {
  const opts = Object.assign(
    {
      storage: {
        [DOC_TABS]: JSON.stringify({
          active: 0,
          tabs: [
            { kind: 'lecture', key: 'l1' },
            { kind: 'lecture', key: 'l2' },
          ],
        }),
      },
    },
    extra || {},
  );
  return createPanelFixture(opts);
}

/* TK-47 撤销用例数的是「撤销前后 add 的增量」。面板有两条迟到的重放路径：正文 ready 后
 * 160ms 按 sidecar 整讲重放（100-reader-state 的 later(160)），撤销写回 sidecar 之后单条重放
 * 要等 patchSidecar 往返。固定轮次 settle 只是把定时器让到某一步，全量串行时每轮耗时一变，
 * 重放就可能落在快照之后，增量多算一条。按条件等落地，断言的等号强度不变。 */
async function waitFor(fx, predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => {
      setTimeout(resolve, 16);
    });
    fx.render();
  }
}

function markAdds(fx, docId) {
  return fx.sentTo(docId).filter((m) => m.type === 'mark' && m.payload && m.payload.action === 'add');
}

/* 打开第 1 讲并让它 ready；再把第 2 讲切成活动页签并 ready。返回两个页签 id。 */
async function openTwoReady(fx) {
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  assert.ok(doc1, '前置：第 1 讲页签的正文帧要挂上');
  fx.emit(doc1, 'ready', { blocks: [], capabilities: ALL_CAPS });
  await fx.settle();
  fx.click(fx.tabButton('第2讲'));
  await fx.settle();
  const doc2 = fx.docIds().find((id) => id !== doc1);
  assert.ok(doc2, '前置：第 2 讲页签要挂上');
  fx.emit(doc2, 'ready', { blocks: [], capabilities: ALL_CAPS });
  await fx.settle();
  return { doc1, doc2 };
}

/* 从夹具 runtime 槽里找到 docPosRef（按页签存阅读块的 Map）：值是带 blockId/anchor/scrollRatio
 * 的纯对象；frameMapRef/bridgesRef 同以页签 id 为键，但值是节点/桥对象，按值形状区分。 */
function readDocPos(fx, docId) {
  for (const cell of fx.runtime.slots) {
    if (!cell || !(cell.current instanceof Map)) continue;
    const value = cell.current.get(docId);
    if (value && typeof value.blockId === 'string' && 'scrollRatio' in value) return value;
  }
  return null;
}

/* ──────────────── TK-37：桥侧按 prefix/suffix 选最优匹配 ──────────────── */
/* 括号扫描：跳过字符串与注释，取 `function NAME(...) {` 的完整源码文本 */
function balancedBraces(text, openIdx) {
  let depth = 0;
  let quote = '';
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error('大括号未闭合：锚点 ' + openIdx);
}

/* 把 mlp-bridge.js 里的一个函数（连同它依赖的纯函数）切出来执行 */
function bridgeFunction(name, deps) {
  const idx = BRIDGE_SRC.indexOf('function ' + name + '(');
  assert.ok(idx >= 0, '桥脚本里找不到函数 ' + name);
  const open = BRIDGE_SRC.indexOf('{', idx);
  const text = BRIDGE_SRC.slice(idx, balancedBraces(BRIDGE_SRC, open) + 1);
  const scope = Object.keys(deps || {});
  // eslint-disable-next-line no-new-func
  const build = new Function(...scope, 'return ' + text);
  return build(...scope.map((k) => deps[k]));
}

test('TK-37：同块两处相同句子按 prefix/suffix 落不同位置', () => {
  /* 一道例题里同一句出现两次：第二处前面是「同理，」，第一处前面是「由归结原则，」 */
  const quote = '故 f(x) 在 x=0 处连续';
  const full = '由归结原则，' + quote + '；同理，' + quote + '。';
  const locate = bridgeFunction('locateQuote', { contextScore: bridgeFunction('contextScore') });
  const firstAt = full.indexOf(quote);
  const secondAt = full.indexOf(quote, firstAt + 1);
  assert.notEqual(firstAt, secondAt, '前置：同一块里这句原文出现两次');

  const pickSecond = locate(full, quote, '同理，', '。');
  assert.equal(pickSecond, secondAt, '带第二处的上下文时落在第二处，实得偏移 ' + pickSecond);
  const pickFirst = locate(full, quote, '由归结原则，', '；同理，');
  assert.equal(pickFirst, firstAt, '带第一处的上下文时落在第一处，实得偏移 ' + pickFirst);
});

test('TK-37：上下文缺失（旧数据/拿不到上下文）退回首次出现，找不到回 -1', () => {
  const quote = '故 f(x) 在 x=0 处连续';
  const full = '开头。' + quote + '；中间。' + quote + '。';
  const locate = bridgeFunction('locateQuote', { contextScore: bridgeFunction('contextScore') });
  assert.equal(locate(full, quote, '', ''), full.indexOf(quote), '没有上下文时退回首次出现');
  assert.equal(locate(full, quote, '对不上的前缀', ''), full.indexOf(quote), '上下文全不吻合时退回首次出现');
  assert.equal(locate(full, '这句原文不在块里', '前', '后'), -1, '原文不在块内回 -1');
});

test('TK-37：桥的 addMark 用 locateQuote 取位，面板判重键带上 prefix/suffix', () => {
  const addMark = BRIDGE_SRC.slice(BRIDGE_SRC.indexOf('function addMark(mark)'));
  assert.ok(addMark.length > 0, 'addMark 在位');
  assert.match(addMark.slice(0, 900), /locateQuote\(/, 'addMark 不再直接用 indexOf(quote)');
  assert.match(addMark.slice(0, 900), /mark\.prefix/, '取位用上选区前缀');
  assert.match(addMark.slice(0, 900), /mark\.suffix/, '取位用上选区后缀');

  const markBlock = SRC.slice(SRC.indexOf('const markBlock = useCallback('));
  assert.match(markBlock.slice(0, 4000), /markDedupeKey\(/, '面板判重走扩了上下文的判重键');
});

test('TK-37：判重键区分同一块里两处相同句子（同一句、不同上下文不判重）', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['markDedupeKey'] });
  const key = helpers && helpers.markDedupeKey;
  assert.equal(typeof key, 'function', 'markDedupeKey 可从接缝取到（插桩补名，生产源码不留测试钩子）');
  const base = { blockId: 'l1-b05', quote: '故 f(x) 在 x=0 处连续' };
  const atFirst = { blockId: base.blockId, quote: base.quote, prefix: '由归结原则，', suffix: '；同理，' };
  const atSecond = { blockId: base.blockId, quote: base.quote, prefix: '同理，', suffix: '。' };
  assert.notEqual(key(atFirst), key(atSecond), '同块两处相同句子必须判成两条（否则第二处标不上）');
  assert.equal(key(atFirst), key(Object.assign({}, atFirst)), '同一处重复加才判重');
  assert.notEqual(key(atFirst), key(Object.assign({}, atFirst, { blockId: 'l1-b06' })), '块不同不判重');
});

/* ───────────────── TK-47：deleteMark 按 entry.lecture 路由桥 + undo 重放 ───────────────── */
const L1_MARK = {
  id: 'mk-l1-1',
  lecture: 'l1',
  blockId: 'l1-b05',
  quote: '故 f(x) 在 x=0 处连续',
  prefix: '由归结原则，',
  suffix: '；同理，',
  color: 'green',
  createdAt: '2026-12-01T00:00:00.000Z',
};

function marksSidecarApi() {
  return {
    async readSidecar(kind) {
      if (kind === 'marks') return { revision: 2, entries: [Object.assign({}, L1_MARK)] };
      return { revision: 1, entries: [] };
    },
  };
}

/* 切到侧栏「标记」视图，取回标记面板子组件（删除入口挂在它的 props.onDelete 上） */
async function openMarksPane(fx) {
  const viewBtn = fx.buttonLabel('标记');
  assert.ok(viewBtn, '侧栏有「标记」视图按钮');
  fx.click(viewBtn);
  await fx.settle();
  const marks = nodeByName(fx.tree, 'MarksList');
  assert.ok(marks, '标记面板子组件在位');
  return marks;
}

test('TK-47：第 2 讲活动时删第 1 讲标记，remove 仍发给第 1 讲的正文', async (t) => {
  const fx = twoLectureFixture({ api: marksSidecarApi() });
  t.after(() => fx.dispose());
  const { doc1, doc2 } = await openTwoReady(fx);

  const marks = await openMarksPane(fx);
  await marks.props.onDelete(Object.assign({}, L1_MARK));
  await fx.settle();

  const removed = fx.sentTo(doc1).filter((m) => m.type === 'mark' && m.payload && m.payload.action === 'remove');
  assert.equal(removed.length, 1, '第 1 讲的正文要收到一次 remove，实得 ' + removed.length);
  assert.equal(removed[0].payload.markId, L1_MARK.id, '摘掉的是这条标记');
  assert.equal(
    fx.sentTo(doc2).some((m) => m.type === 'mark' && m.payload && m.payload.action === 'remove'),
    false,
    '删除消息不许落到活动页签（第 2 讲）的正文上',
  );
  const writes = fx.api.calls.filter((call) => call.method === 'writeSidecar' && call.args[0] === 'marks');
  assert.equal(writes.length, 1, 'sidecar 里这条标记也删掉了');
  assert.equal((writes[0].args[1].entries || []).length, 0, '写回的是删空后的条目表');
});

test('TK-47：撤销删除后把「标记重放」发回第 1 讲，切回去高亮还在', async (t) => {
  const fx = twoLectureFixture({ api: marksSidecarApi() });
  t.after(() => fx.dispose());
  const { doc1, doc2 } = await openTwoReady(fx);

  const marks = await openMarksPane(fx);
  /* 前置：ready 后按 sidecar 重放的那条 add 先落地，下面数的才是撤销自己发的那一条 */
  assert.ok(await waitFor(fx, () => markAdds(fx, doc1).length > 0), '前置：正文 ready 后按 sidecar 重放的 add 要落地');
  await marks.props.onDelete(Object.assign({}, L1_MARK));
  await fx.settle();
  const undoToast = toastsOf(fx).find((toast) => toast && toast.action && toast.action.label === '撤销');
  assert.ok(undoToast, '删除后给一条带撤销的提示');

  const before = markAdds(fx, doc1).length;
  await undoToast.action.onAction();
  assert.ok(await waitFor(fx, () => markAdds(fx, doc1).length >= before + 1), '撤销的重放要落地');
  await fx.settle();

  const added = markAdds(fx, doc1);
  assert.equal(added.length, before + 1, '撤销要多发一次 add 把高亮重放回正文，实得 ' + (added.length - before));
  const last = added[added.length - 1].payload.mark;
  assert.equal(last.id, L1_MARK.id, '重放的是被撤销的这条标记');
  assert.equal(last.quote, L1_MARK.quote, '重放带原文，桥才能重新定位');
  assert.equal(last.blockId, L1_MARK.blockId, '重放带块 id');
  assert.equal(
    fx.sentTo(doc2).some((m) => m.type === 'mark' && m.payload && m.payload.action === 'add'),
    false,
    '重放不许落到第 2 讲的正文上',
  );
  const writes = fx.api.calls.filter((call) => call.method === 'writeSidecar' && call.args[0] === 'marks');
  const restored = writes[writes.length - 1].args[1].entries || [];
  assert.equal(restored.length, 1, '撤销把条目写回 sidecar');
  assert.equal(restored[0].id, L1_MARK.id, '写回的是这条标记');
});

test('TK-47：没有该讲页签时跳过桥调用（不发给活动页签）', async (t) => {
  const fx = twoLectureFixture({
    api: {
      async readSidecar(kind) {
        if (kind === 'marks') {
          return { revision: 1, entries: [Object.assign({}, L1_MARK, { lecture: 'l7', id: 'mk-l7-1' })] };
        }
        return { revision: 1, entries: [] };
      },
    },
  });
  t.after(() => fx.dispose());
  const { doc1, doc2 } = await openTwoReady(fx);
  const before1 = fx.sentTo(doc1).length;
  const before2 = fx.sentTo(doc2).length;

  const marks = await openMarksPane(fx);
  await marks.props.onDelete(Object.assign({}, L1_MARK, { lecture: 'l7', id: 'mk-l7-1' }));
  await fx.settle();

  assert.equal(fx.sentTo(doc1).length, before1, '第 1 讲页签在，但不是这条标记所属的讲次');
  assert.equal(fx.sentTo(doc2).length, before2, '活动页签（第 2 讲）也不该收到这条删除');
});

/* ───────────── TK-95：选区 prefix/suffix 延迟到加标记时计算 + rAF 合并 ───────────── */
function fakeSelectionFrame(counter) {
  const blockEl = {
    nodeType: 1,
    id: 'l1-b05',
    getAttribute(name) {
      return name === 'data-block-id' ? 'l1-b05' : null;
    },
    closest() {
      return blockEl;
    },
    querySelector() {
      return null;
    },
  };
  blockEl.ownerDocument = null;
  const range = {
    startContainer: blockEl,
    startOffset: 0,
    endContainer: blockEl,
    endOffset: 5,
    toString: () => '故 f(x) 在 x=0 处连续',
  };
  const doc = {
    getSelection: () => ({ rangeCount: 1, isCollapsed: false, getRangeAt: () => range }),
    createRange() {
      counter.createRange += 1;
      return {
        selectNodeContents() {},
        setEnd() {},
        setStart() {},
        toString: () => '由归结原则，',
      };
    },
    querySelector: () => blockEl,
  };
  blockEl.ownerDocument = doc;
  return { frame: { contentDocument: doc }, doc, blockEl };
}

/* task-18：原面板 readFrameSelection 移入桥 selectionSnapshot；用同一 Range 桩分别跑轻/全两路。 */
function fakeSelectionWorld(counter) {
  const blockEl = {
    nodeType: 1,
    id: 'l1-b05',
    getAttribute(name) {
      return name === 'data-block-id' ? 'l1-b05' : null;
    },
    closest() {
      return blockEl;
    },
    querySelector() {
      return null;
    },
  };
  blockEl.ownerDocument = null;
  const range = {
    startContainer: blockEl,
    startOffset: 0,
    endContainer: blockEl,
    endOffset: 5,
    toString: () => '故 f(x) 在 x=0 处连续',
  };
  const doc = {
    createRange() {
      counter.createRange += 1;
      return {
        selectNodeContents() {},
        setEnd() {},
        setStart() {},
        toString: () => '由归结原则，',
      };
    },
    querySelector: () => blockEl,
  };
  blockEl.ownerDocument = doc;
  const win = {
    getSelection: () => ({ rangeCount: 1, isCollapsed: false, getRangeAt: () => range }),
  };
  return { win, doc, blockEl, range };
}

test('TK-95：拖动期间只记 quote，不读 prefix/suffix（不整块序列化两遍）', () => {
  const counter = { createRange: 0 };
  const { win } = fakeSelectionWorld(counter);
  const sent = [];
  callWithScope(
    extractFunction('selectionSnapshot', BRIDGE_SRC),
    { window: win, post: (type, payload) => sent.push({ type, payload }) },
    [false],
  );
  assert.equal(sent.length, 1, '轻量快照仍要上报一次');
  assert.equal(sent[0].type, 'selection', '走 selection 消息');
  assert.equal(sent[0].payload.blockId, 'l1-b05', '块 id 照旧取到');
  assert.equal(sent[0].payload.quote, '故 f(x) 在 x=0 处连续', '原文照旧取到');
  assert.equal(counter.createRange, 0, '拖动路径一次 createRange 都不做（两次整块序列化是白干）');
  assert.equal(sent[0].payload.prefix, '', '前缀留到加标记时再算');
  assert.equal(sent[0].payload.suffix, '', '后缀留到加标记时再算');
});

test('TK-95：mouseup/keyup 完整快照仍给出完整上下文（加标记入口的既有行为不变）', () => {
  const counter = { createRange: 0 };
  const { win, blockEl, doc, range } = fakeSelectionWorld(counter);
  const sent = [];
  const scope = { window: win, post: (type, payload) => sent.push({ type, payload }) };
  const ctx = callWithScope(extractFunction('selectionContextOf'), { document: undefined }, [range, blockEl]);
  assert.equal(counter.createRange, 2, '上下文算法本身前后各一次 Range');
  assert.equal(ctx.prefix, '由归结原则，', '前缀算出来与读选区时同口径');
  assert.equal(ctx.suffix, '由归结原则，', '后缀同一段文本（桩里前后取同一段）');
  assert.ok(doc && blockEl && typeof scope === 'object', '世界桩保持可读');
  counter.createRange = 0;
  callWithScope(extractFunction('selectionSnapshot', BRIDGE_SRC), scope, [true]);
  assert.equal(sent.length, 1, '完整快照上报一次');
  assert.equal(counter.createRange, 2, '完整路径前后各一次 Range');
  assert.equal(sent[0].payload.prefix, '由归结原则，', '前缀照旧给出');
  assert.equal(sent[0].payload.blockId, 'l1-b05', '块 id 照旧给出');
});

test('TK-95：选区事件按 rAF 合并，mouseup/keyup 提升为完整快照', () => {
  const watcher = BRIDGE_SRC.slice(BRIDGE_SRC.indexOf('function scheduleSelection'));
  const body = watcher.slice(0, 1800);
  assert.match(body, /requestAnimationFrame/, '选区事件合并到下一帧');
  assert.match(body, /selectionFrameFull = selectionFrameFull \|\| !!full/, '完整事件把本帧提升为完整快照');
  assert.match(body, /selectionSnapshot\(wanted\)/, '合并后按当帧口径读一次');
  const bindings = BRIDGE_SRC.slice(
    BRIDGE_SRC.indexOf("document.addEventListener('selectionchange'"),
    BRIDGE_SRC.indexOf("document.addEventListener(\n      'click'"),
  );
  assert.match(bindings, /scheduleSelection\(false\)/, 'selectionchange 轻量');
  assert.match(bindings, /scheduleSelection\(true\)/, 'mouseup/keyup 完整');
});

/* ───────────── TK-145：讲内目录标签白名单净化（面板文档里不执行内联事件） ───────────── */
function elNode(tag, attrs, kids) {
  return { nodeType: 1, tagName: tag, attributes: attrs || [], childNodes: kids || [] };
}
function textNode(text) {
  return {
    nodeType: 3,
    nodeValue: text,
    textContent: text,
    childNodes: [],
  };
}

test('TK-145：目录标签里的内联事件属性与危险标签被清掉，正文文字保留', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['sanitizeTocLabel'] });
  const sanitize = helpers && helpers.sanitizeTocLabel;
  assert.equal(typeof sanitize, 'function', 'sanitizeTocLabel 可从接缝取到');

  const hostile = elNode(
    'span',
    [{ name: 'class', value: 'mlp-toc-label' }],
    [
      textNode('例 1.1 '),
      elNode(
        'img',
        [
          { name: 'src', value: 'x.png' },
          { name: 'onerror', value: 'alert(1)' },
        ],
        [],
      ),
      elNode('svg', [{ name: 'onload', value: 'alert(2)' }], [textNode('<script>alert(3)</script>')]),
      elNode(
        'span',
        [
          { name: 'class', value: 'katex' },
          { name: 'style', value: 'height:0.8em' },
        ],
        [textNode('f(x)')],
      ),
    ],
  );
  const out = sanitize(hostile);
  assert.doesNotMatch(out, /onerror/i, 'onerror 不进面板文档');
  assert.doesNotMatch(out, /onload/i, 'onload 不进面板文档');
  assert.doesNotMatch(out, /<img/i, 'img 标签本身被丢掉');
  assert.doesNotMatch(out, /<svg/i, 'svg 标签本身被丢掉');
  assert.doesNotMatch(out, /<script/i, '脚本标签连同文本一起丢掉');
  assert.doesNotMatch(out, /alert\(/, '脚本正文不出现在标签里');
  assert.match(out, /例 1\.1/, '目录文字保留');
  assert.match(out, /f\(x\)/, '公式文字保留');
  assert.match(out, /class="katex"/, 'KaTeX 结构（class）保留');
  assert.match(out, /style="height:0\.8em"/, 'KaTeX 的紧缩内联样式保留');
});

test('TK-145：style 里的 url()/expression() 被丢掉（标签只留版式信息）', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['sanitizeTocLabel'] });
  const sanitize = helpers.sanitizeTocLabel;
  const node = elNode('span', [{ name: 'style', value: 'background:url(javascript:alert(1))' }], [textNode('标题')]);
  const out = sanitize(node);
  assert.doesNotMatch(out, /url\(/i, 'url() 不进面板文档（离线门禁也不允许外链）');
  assert.doesNotMatch(out, /javascript:/i, 'javascript: 协议被丢掉');
  assert.match(out, /标题/, '文字保留');
});

test('TK-145：允许的行内标签保留，未知标签拆壳留文字', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['sanitizeTocLabel'] });
  const sanitize = helpers.sanitizeTocLabel;
  const node = elNode(
    'b',
    [{ name: 'class', value: 'mlp-em' }],
    [textNode('重点 '), elNode('custom-tag', [{ name: 'onclick', value: 'alert(1)' }], [textNode('例句')])],
  );
  const out = sanitize(node);
  assert.match(out, /^<b class="mlp-em">/, '加粗标签与其 class 保留');
  assert.match(out, /重点/, '文字保留');
  assert.match(out, /例句/, '未知标签拆壳后文字保留');
  assert.doesNotMatch(out, /<custom-tag/i, '未知标签名不出现');
  assert.doesNotMatch(out, /onclick/i, '未知标签上的事件属性不出现');
});

test('TK-145：目录抽取落点接净化（labelHtml 不再直接吃 innerHTML）', () => {
  const extract = SRC.slice(SRC.indexOf('function extractToc(html)'));
  assert.match(extract.slice(0, 2600), /sanitizeTocLabel\(/, 'extractToc 的 labelHtml 经白名单净化');
  assert.doesNotMatch(extract.slice(0, 2600), /labelHtml: stripNo\(clone\.innerHTML\)/, '不再原样存 innerHTML');
  /* 渲染侧仍是同一个字段：净化在抽取时一次做完，渲染处不再各自防一遍 */
  assert.match(SRC, /dangerouslySetInnerHTML: \{ __html: group\.head\.labelHtml \}/, '渲染侧字段不变');
});

/* ───────────── TK-204（D64②）：切回已加载页签，位置由正文层保活承担 ─────────────
 * 新口径：激活页签不再发任何 jump；非活动层保持隐藏但不卸载，滚动偏移由保活承担。
 * 先前判据要求「切回补一次跳转」：补跳走 jumpToBlock 的块顶口径，而进度采样走 30% 线口径，
 * 两套参考线混用会让每次往返把 30% 线推进下一块（例号逐题单调前进），与用户实测冲突，已下线。 */
test('TK-204：切走再切回不发 jump，页签存位逐轮不变，也不弹续读提示', async (t) => {
  const fx = twoLectureFixture();
  t.after(() => fx.dispose());
  const { doc1, doc2 } = await openTwoReady(fx);

  /* 第 1 讲读到 l1-b05：正文上报一次进度（滚动停下 300ms 那条路径） */
  fx.emit(doc1, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.42 });
  await fx.settle();
  const posBefore = readDocPos(fx, doc1);
  assert.ok(posBefore, '前置：第 1 讲进度已写进 docPosRef');
  const jumpsBefore = {
    doc1: fx.sentTo(doc1).filter((m) => m.type === 'jump').length,
    doc2: fx.sentTo(doc2).filter((m) => m.type === 'jump').length,
  };

  /* 切到第 2 讲，再切回第 1 讲 */
  fx.click(fx.tabButton('第2讲'));
  await fx.settle();
  fx.click(fx.tabButton('第1讲'));
  await fx.settle();

  /* 激活期间没有 jump 消息：位置引用（docPosRef）逐轮不变，正文层保活把偏移带回来 */
  const jumpsDoc1 = fx.sentTo(doc1).filter((m) => m.type === 'jump');
  const jumpsDoc2 = fx.sentTo(doc2).filter((m) => m.type === 'jump');
  assert.equal(
    jumpsDoc1.length,
    jumpsBefore.doc1,
    '切回已加载页签不补跳（位置由保活承担），实得新增 ' + (jumpsDoc1.length - jumpsBefore.doc1) + ' 次',
  );
  assert.equal(jumpsDoc2.length, jumpsBefore.doc2, '不能把第 1 讲的位置发给第 2 讲');
  assert.deepEqual(readDocPos(fx, doc1), posBefore, '切走再切回，doc1 存位（块/锚点/比例）逐轮不变');
  assert.doesNotMatch(toastTextOf(fx), /已回到上次读到的位置/, '页签来回切不重复弹续读提示');
});

test('TK-204：页签没有存位时不跳（第一次切到新页签不补跳）', async (t) => {
  const fx = twoLectureFixture();
  t.after(() => fx.dispose());
  const { doc2 } = await openTwoReady(fx);
  const jumps = fx.sentTo(doc2).filter((m) => m.type === 'jump');
  assert.equal(jumps.length, 0, '第 2 讲没有进度记录，切过去不该跳，实得 ' + jumps.length);
});

test('TK-204：源码口径——激活不做块级补跳，定位由正文层保活承担', () => {
  /* 补取 effect 仍是「活动页签缺正文才补取」那条；其紧邻注释钉住新口径：激活不发 jump，
   * 位置由保活承担；页签切换触发、在提交之后补跳的恢复 effect 已下线。 */
  const refill = SRC.indexOf('if (doc.url || doc.loading || doc.error) return;');
  assert.ok(refill > 0, '补取 effect 在位');
  const gap = SRC.slice(refill, refill + 2400);
  assert.match(gap, /保活/, '切回页签的定位口径写明由正文层保活承担');
  assert.match(gap, /激活时不再做块级补跳/, '激活路径不做块级补跳');
  assert.match(gap, /30% 线口径/, '注释保留口径冲突说明：块顶口径与 30% 线口径不可混用');
  assert.doesNotMatch(gap, /prevDocRef/, '不再有按页签切换触发的恢复 effect');
});
