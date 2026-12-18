/* TK-170（D12-#1）可渲染最小夹具：把真实面板组件体放进 Node 里跑一遍。
 *
 * 为什么要有这一份：tests/client/client-fixture.mjs 与 client-probe.mjs 的 React 桩不会执行组件体
 * （useState 固定回 [null, noop]），组件体里的交互缺陷——页签切换、跳转待办、进度上报、全屏窄条——
 * 只能靠「切函数体出来单独执行」的探针间接观察，闭包状态转移根本跑不到。本夹具用一套最小 hooks
 * 运行时（useState 真存值、useEffect 真跑并收 cleanup、useCallback/useMemo 按 deps 保持引用稳定）
 * 调用生产代码里的 MathLecturePanel，拿到 h() 的对象树并可与它交互（点按钮、改输入、发桥消息）。
 *
 * 取组件的方式：客户端模块只有 __mlpTest 暴露的接缝，createPanel 在工厂闭包层。这里沿
 * client-probe.mjs 的插桩手法把 createPanel 临时补进接缝（只改本进程内存里的源码副本），
 * 再用桩 ctx 拿到面板组件。生产源码不留测试钩子。
 *
 * 边界：iframe 不真渲染，正文帧用「假 frame」代替（{ contentWindow: { postMessage }, contentDocument }），
 * 桥发出去的消息由假 frame 记账，面板看成败全按桥的回包语义走。DOM 解析（DOMParser）不可用，
 * 讲内目录抽取按源码里的 try/catch 回退成空表。不写盘、不读 data/。
 */
import { loadInstrumentedClient } from './client-probe.mjs';

export const CHANNEL = 'mlp-bridge';
export const VERSION = 1;

/* ── 内存 localStorage：与宿主同语义，测试可随时 seed 与回读 ── */
export function createStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function installStorage(storage) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

/* ── 宿主窗口桩：桥的 bind() 会 addEventListener('message')，消息按 source 校验后分发 ── */
function installWindow() {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
    listenerCount(type) {
      return (listeners.get(type) || new Set()).size;
    },
    dispatch(type, ev) {
      for (const fn of Array.from(listeners.get(type) || [])) fn(ev);
    },
  };
  globalThis.window = win;
  return win;
}

/* ── 定时器记账：面板里有 300ms 的 primitives 轮询与 1.5s 的进度防抖，
 * 用例失败跳过 unmount 时会让 node --test 一直不退出。这里给夹具装一层记账，
 * 卸载时把这一份夹具创建过的定时器一并清掉，再还原全局。 ── */
function trackTimers() {
  const realSetTimeout = globalThis.setTimeout;
  const realSetInterval = globalThis.setInterval;
  const realClearTimeout = globalThis.clearTimeout;
  const realClearInterval = globalThis.clearInterval;
  const live = new Set();
  globalThis.setTimeout = (...args) => {
    const id = realSetTimeout(...args);
    live.add(id);
    return id;
  };
  globalThis.setInterval = (...args) => {
    const id = realSetInterval(...args);
    live.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    live.delete(id);
    return realClearTimeout(id);
  };
  globalThis.clearInterval = (id) => {
    live.delete(id);
    return realClearInterval(id);
  };
  return {
    clearAll() {
      for (const id of live) {
        realClearInterval(id);
        realClearTimeout(id);
      }
      live.clear();
    },
    restore() {
      globalThis.setTimeout = realSetTimeout;
      globalThis.setInterval = realSetInterval;
      globalThis.clearTimeout = realClearTimeout;
      globalThis.clearInterval = realClearInterval;
    },
  };
}

/* ── 最小 hooks 运行时 ── */
function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

function createReact(runtime) {
  /* 同一个 hook 在每次渲染里的调用序必须一致，按序取格 */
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
      if (kind === 'state') cell.value = typeof init === 'function' ? init() : init;
      if (kind === 'ref') cell.current = init;
    }
    return cell;
  }
  return {
    useState(init) {
      const cell = slot('state', init);
      if (!cell.set) {
        cell.set = (next) => {
          const value = typeof next === 'function' ? next(cell.value) : next;
          if (Object.is(value, cell.value)) return;
          cell.value = value;
          runtime.dirty = true;
        };
      }
      return [cell.value, cell.set];
    },
    useRef(init) {
      return slot('ref', init);
    },
    useCallback(fn, deps) {
      const cell = slot('callback', fn);
      if (!cell.hasDeps || !sameDeps(cell.deps, deps)) {
        cell.value = fn;
        cell.deps = deps;
        cell.hasDeps = true;
      }
      return cell.value;
    },
    useMemo(fn, deps) {
      const cell = slot('memo', null);
      if (!cell.hasDeps || !sameDeps(cell.deps, deps)) {
        cell.value = fn();
        cell.deps = deps;
        cell.hasDeps = true;
      }
      return cell.value;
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
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity) };
    },
    Fragment: Symbol.for('react.fragment'),
    memo: (fn) => fn,
    forwardRef: (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render }),
  };
}

/* ── 对象树工具 ── */
function isVNode(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    (value.type !== undefined || (value.props && typeof value.props === 'object' && typeof value.props !== 'function'))
  );
}

/* TK-21：五个域壳（PanelSidebar/PanelToolbar/PanelContent/PanelStatusBar/PanelModals）的渲染体
 * 在壳函数体内自算，不再由组合层预先算好塞进 props.children。夹具的 walk 见到这五个壳就地展开，
 * 测试看到的面板内容与真实 React 渲染一致；壳是纯渲染函数（体内不调 hook），当普通函数调用安全。
 * 只展开这五个：其它 memo 组件仍按「子组件直渲染」的既有口径（renderComponent）测。 */
const PANEL_SHELL_NAMES = new Set(['PanelSidebar', 'PanelToolbar', 'PanelContent', 'PanelStatusBar', 'PanelModals']);

function expandShell(node) {
  if (typeof node.type !== 'function' || !PANEL_SHELL_NAMES.has(node.type.name)) return undefined;
  return node.type(node.props || {});
}

export function walk(node, out = []) {
  if (node == null || node === false || node === true) return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push({ text: String(node) });
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) walk(item, out);
    return out;
  }
  if (typeof node !== 'object') return out;
  out.push(node);
  const expanded = expandShell(node);
  const kids =
    expanded !== undefined
      ? expanded
      : node.children && node.children.length
        ? node.children
        : node.props && node.props.children;
  if (kids != null) {
    for (const kid of Array.isArray(kids) ? kids : [kids]) walk(kid, out);
  }
  /* 面板大量把节点当 props 传下去（ReaderFrame 的 cover、列表的 head/footer），
   * 不跟进去就看不到错误封面、空态文案这些分支 */
  if (node.props) {
    for (const key of Object.keys(node.props)) {
      if (key === 'children') continue;
      const value = node.props[key];
      if (Array.isArray(value)) {
        if (value.some(isVNode)) for (const item of value) walk(item, out);
      } else if (isVNode(value)) {
        walk(value, out);
      }
    }
  }
  return out;
}

export function textOf(node) {
  return walk(node)
    .map((n) => (n.text != null ? n.text : ''))
    .join('');
}

/* 可点节点：props.onClick 是函数的元素 */
export function clickables(node) {
  return walk(node).filter((n) => n && n.props && typeof n.props.onClick === 'function');
}

/* 按「节点自身子树里的文字」找第一个元素 */
export function findByText(node, needle) {
  return walk(node).find((n) => n && n.props && n.text == null && textOf(n).includes(needle)) || null;
}

export function findAllByText(node, needle) {
  return walk(node).filter((n) => n && n.props && n.text == null && textOf(n).includes(needle));
}

/* 按节点类型（子组件函数或标签名）找节点 */
export function findByType(node, type) {
  return walk(node).filter((n) => n && n.type === type);
}

/* ── 夹具主体 ── */
const DEFAULT_LECTURES = [
  {
    number: 1,
    key: 'l1',
    title: '函数极限与连续',
    chapterId: 'ch1',
    outputFile: 'l1.html',
    blockCount: 220,
  },
  {
    number: 2,
    key: 'l2',
    title: '数列极限',
    chapterId: 'ch1',
    outputFile: 'l2.html',
    blockCount: 180,
  },
  {
    number: 7,
    key: 'l7',
    title: '一元函数微分学的应用(三)',
    chapterId: 'ch2',
    outputFile: 'l7.html',
    blockCount: 90,
  },
];

/* 默认 RPC 桩：每个方法都按面板的用法给一个能跑下去的最小回包，用例按需覆盖 */
function createApiStub(overrides, lectures) {
  const calls = [];
  const record = (method, args) => {
    calls.push({ method, args });
  };
  const base = {
    async listLectures() {
      record('listLectures', []);
      return { index: { lectures }, recognition: { lectures, ignored: [], chapters: [] } };
    },
    async readLecture(key) {
      record('readLecture', [key]);
      return { manifest: {}, content: {} };
    },
    async readLectureFile(key) {
      record('readLectureFile', [key]);
      return {
        html: '<!doctype html><html><body><aside class="mlp-sidebar"><a href="#b1">节一</a></aside></body></html>',
      };
    },
    async readBlock(key, blockId) {
      record('readBlock', [key, blockId]);
      return { block: {} };
    },
    async query(text) {
      record('query', [text]);
      return { hits: [] };
    },
    async listExamples(filter) {
      record('listExamples', [filter]);
      return { entries: [] };
    },
    async wrongbookSummary() {
      record('wrongbookSummary', []);
      return { total: 0, entries: [] };
    },
    async readSidecar(kind) {
      record('readSidecar', [kind]);
      return { revision: 1, entries: [] };
    },
    async writeSidecar(kind, data, expectedRevision) {
      record('writeSidecar', [kind, data, expectedRevision]);
      return { revision: (Number(expectedRevision) || 0) + 1 };
    },
    async recognizeFolder(dir) {
      record('recognizeFolder', [dir]);
      return { lectures: [], chapters: [] };
    },
    async renderDigest(filter) {
      record('renderDigest', [filter]);
      return {
        html: '<html><body><main id="mlp-main"></main></body></html>',
        mode: 'full',
        chunks: 1,
        items: 0,
        lectures: 1,
        chapters: 1,
        totalBytes: 10,
        fetchMs: 1,
      };
    },
    async renderDigestChunk(cursor) {
      record('renderDigestChunk', [cursor]);
      return { html: '', done: true };
    },
  };
  const api = Object.assign({}, base, overrides || {});
  api.calls = calls;
  return api;
}

export function createPanelFixture(options = {}) {
  const opts = options || {};
  const lectures = opts.lectures || DEFAULT_LECTURES;
  const storage = createStorage(opts.storage);
  installStorage(storage);
  const win = installWindow();
  const timers = trackTimers();
  const api = opts.api ? createApiStub(opts.api, lectures) : createApiStub(null, lectures);

  const runtime = {
    slots: [],
    index: 0,
    dirty: false,
    pendingEffects: [],
  };
  const react = createReact(runtime);
  const loaded = loadInstrumentedClient({
    expose: ['createPanel'],
    react,
    primitives: Object.prototype.hasOwnProperty.call(opts, 'primitives') ? opts.primitives : null,
  });
  const createPanel = loaded.helpers && loaded.helpers.createPanel;
  if (typeof createPanel !== 'function') {
    throw new Error('tk170 夹具取不到 createPanel：插桩接缝失效，需按 client.js 的新结构更新 expose 列表');
  }
  const Panel = createPanel({ remote: { mathLecture: api } });

  /* 假正文帧：桥按 frame.contentWindow 收发，这里记账 postMessage */
  const frames = new Map();
  function frameFor(docId) {
    if (!frames.has(docId)) {
      frames.set(docId, {
        contentWindow: {
          postMessage(message) {
            frames.get(docId).sent.push(message);
          },
        },
        contentDocument: null,
        sent: [],
      });
    }
    return frames.get(docId);
  }

  let tree = null;

  function runPendingEffects() {
    const pending = runtime.pendingEffects;
    runtime.pendingEffects = [];
    for (const cell of pending) {
      if (typeof cell.cleanup === 'function') {
        try {
          cell.cleanup();
        } catch (err) {
          /* 与宿主一致：单个 effect 的清理失败不拦其他 */
        }
        cell.cleanup = null;
      }
      const fn = cell.fn;
      cell.fn = null;
      if (typeof fn === 'function') {
        const ret = fn();
        cell.cleanup = typeof ret === 'function' ? ret : null;
      }
    }
  }

  function render() {
    let guard = 0;
    do {
      runtime.dirty = false;
      runtime.index = 0;
      tree = Panel();
      runPendingEffects();
      guard += 1;
    } while (runtime.dirty && guard < 100);
    if (runtime.dirty) throw new Error('tk170 夹具：渲染 100 轮仍未收敛（effect 与 state 互相触发）');
    return tree;
  }

  /* 渲染后把正文页签的 iframe 节点「挂上」：等价于 React 跑回调 ref 的那一步。
   * 面板的阅读层是 h('div', { key: doc.id, className: 'mlp-layer' }, renderDocBody(doc))，
   * 页签 id 记在层节点的 key 上；层里的 ReaderFrame 带 frameRef/frameUrl，有 frameUrl 才真挂帧。 */
  function attachFrames(currentTree) {
    const attached = [];
    for (const layer of walk(currentTree)) {
      if (!layer || !layer.props || layer.props.className !== 'mlp-layer') continue;
      const docId = String(layer.props.key || '');
      if (!docId) continue;
      const frameNode = walk(layer).find(
        (n) => n && n.props && typeof n.props.frameRef === 'function' && n.props.frameUrl,
      );
      if (!frameNode) continue;
      frameNode.props.frameRef(frameFor(docId));
      attached.push(docId);
    }
    return attached;
  }

  function renderAndAttach() {
    const next = render();
    attachFrames(next);
    return next;
  }

  async function settle(times = 6) {
    for (let i = 0; i < times; i += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      renderAndAttach();
    }
    return tree;
  }

  /* 点一个节点：onClick 收到的最小事件对象（页签关闭钮靠 stopPropagation 与页签点击区分） */
  function click(node) {
    const target = typeof node === 'string' ? findByText(tree, node) : node;
    if (!target || !target.props || typeof target.props.onClick !== 'function') {
      throw new Error('tk170 夹具：找不到可点节点 ' + (typeof node === 'string' ? node : ''));
    }
    target.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {} });
    return renderAndAttach();
  }

  /* 桥消息：桥按 ev.source === frame.contentWindow 认主，谁的消息就进谁的记录 */
  function emit(docId, type, payload) {
    const frame = frames.get(docId);
    if (!frame) throw new Error('tk170 夹具：页签 ' + docId + ' 没有正文帧，先 attachFrames / 等它取件完成');
    win.dispatch('message', {
      source: frame.contentWindow,
      data: { channel: CHANNEL, version: VERSION, type, payload: payload || {} },
    });
    return renderAndAttach();
  }

  function sentTo(docId) {
    const frame = frames.get(docId);
    return frame ? frame.sent.slice() : [];
  }

  function unmount() {
    for (const cell of runtime.slots.slice().reverse()) {
      if (typeof cell.cleanup === 'function') {
        try {
          cell.cleanup();
        } catch (err) {
          /* 卸载阶段抛错不拦其他清理 */
        }
        cell.cleanup = null;
      }
    }
    tree = null;
    /* 面板里还有裸定时器（primitives 轮询、进度防抖）：用例中途失败跳过 unmount 时靠这里收尾 */
    timers.clearAll();
  }

  const fixture = {
    Panel,
    api,
    storage,
    window: win,
    frames,
    runtime,
    /* NX-05：把本夹具自己那份模块实例的接缝与工厂导出一起带出来（只增，不影响既有用例）。
     * 需要「同一个闭包里的模块级状态」的用例（例如 setActivePanelOperationBus 的清理）要用它，
     * 另起一次 loadInstrumentedClient 会得到另一个模块实例，断言不到同一份状态。 */
    helpers: loaded.helpers,
    factoryExport: loaded.factoryExport,
    get tree() {
      return tree;
    },
    render: renderAndAttach,
    settle,
    click,
    emit,
    sentTo,
    frameFor,
    unmount,
    /* 用例收尾：先按真实卸载跑 cleanup，再把记过账的定时器与全局定时器还原 */
    dispose: () => {
      unmount();
      timers.clearAll();
      timers.restore();
    },
    text: () => textOf(tree),
    clickables: () => clickables(tree),
    find: (needle) => findByText(tree, needle),
    all: (needle) => findAllByText(tree, needle),
    ofType: (type) => findByType(tree, type),
    /* docId 属于假帧，不在树上：页签按钮按标题找；汇总实例层（key=digest:…）不是正文页签，排除 */
    docIds: () =>
      walk(tree)
        .filter((n) => n && n.props && n.props.className === 'mlp-layer' && n.props.key)
        .map((n) => String(n.props.key))
        .filter((key) => !key.startsWith('digest:')),
    /* 文字正好等于 label 的可点控件（侧栏视图按钮、工具条按钮这类） */
    buttonLabel: (label) => clickables(tree).find((n) => textOf(n).trim() === label) || null,
    tabButton: (label) => {
      const strip = walk(tree).find((n) => n && n.props && n.props.className === 'mlp-docbar');
      if (!strip) return null;
      return walk(strip).find((n) => n && n.props && n.props.role === 'tab' && textOf(n).includes(label)) || null;
    },
    tabClose: (label) => {
      const strip = walk(tree).find((n) => n && n.props && n.props.className === 'mlp-docbar');
      if (!strip) return null;
      const tab = walk(strip).find(
        (n) =>
          n &&
          n.props &&
          n.props.className &&
          String(n.props.className).includes('mlp-doctab') &&
          n.props.className !== 'mlp-docbar' &&
          textOf(n).includes(label),
      );
      if (!tab) return null;
      return clickables(tab).find((n) => String(n.props.className || '').includes('mlp-doctab-x')) || null;
    },
  };
  return fixture;
}
