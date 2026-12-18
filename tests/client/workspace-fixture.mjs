/* tests/client/workspace-fixture.mjs
 * 多工作区外层壳（WorkspaceHost）的 Node 可渲染夹具（task-4）。
 *
 * 与 tk170-fixture.mjs 的分工：tk170 只渲染单个 MathLecturePanel（createPanel 单参，58+ 个既有
 * 用例的口径不动）；本夹具渲染真实主区组件 WorkspaceHost，并把 host 返回树里的内层
 * MathLecturePanel 当作子组件单独挂一份 hooks 运行时（每个工作区代际一份新实例）。
 *
 * 能力边界：
 * - hooks 运行时真存值、真跑 useEffect 并收 cleanup、useCallback/useMemo 按 deps 保持引用；
 * - 只递归执行 MathLecturePanel 这一个子组件；其余 memo 视图组件仍按 tk170 口径「不调用」，
 *   文本检查用 tk170-fixture 的 walk/textOf（它们会就地展开五个纯渲染壳）。
 * - gateway 是内存桩（可被用例覆写方法）；不写盘、不读 data/。
 * - 自动记账定时器，dispose() 时清掉并还原全局（事件长轮询失败后的 1s 退避定时器等不会挂住进程）。
 */
import { loadInstrumentedClient } from './client-probe.mjs';
import { createStorage, walk, textOf } from './tk170-fixture.mjs';

function installStorage(storage) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

/* 宿主窗口桩：桥的 bind() 会 addEventListener('message')；本夹具不注入正文桥消息，只需可绑可解 */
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

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

/* 最小 hooks 运行时：runtime.current 指向正在渲染的组件实例（host 或当前代际 panel），
 * 每个实例各有一串 hook 槽（与 React 的「同组件同序调用」口径一致）。 */
function createHooks(runtime) {
  function slot(kind, init) {
    const inst = runtime.current;
    const index = inst.index;
    inst.index += 1;
    let cell = inst.slots[index];
    if (!cell) {
      cell = { kind, seeded: false, inst };
      inst.slots[index] = cell;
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
      const inst = runtime.current;
      const cell = slot('state', init);
      if (!cell.set) {
        cell.set = (next) => {
          if (!inst.mounted) return;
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

/* 默认 gateway：两个已构建工作区（default 2 讲 / linear-algebra 1 讲），按活动工作区切 listLectures。
 * state.activeId 随 switchWorkspace 变化，用例可直接改 lecturesByWorkspace 或覆写方法。 */
export function createWorkspaceGateway(options = {}) {
  const state = { activeId: options.activeId || 'default' };
  const workspaces = options.workspaces || [
    { id: 'default', name: '高数讲义', built: true, lectureCount: 2, legacy: false },
    { id: 'linear-algebra', name: '线代强化', built: true, lectureCount: 1, legacy: false },
  ];
  const lecturesByWorkspace = options.lecturesByWorkspace || {
    default: [
      { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 220 },
      { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 180 },
    ],
    'linear-algebra': [
      { number: 1, key: 'l1', title: '行列式', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 80 },
    ],
  };
  const gateway = {
    async listWorkspaces() {
      return { activeId: state.activeId, workspaces: workspaces.map((item) => ({ ...item })) };
    },
    async switchWorkspace(id) {
      if (!workspaces.some((item) => item.id === id)) {
        const error = new Error('工作区不存在：' + id);
        error.code = 'math-lecture/not-found';
        throw error;
      }
      state.activeId = id;
      return { activeId: state.activeId, workspaces: workspaces.map((item) => ({ ...item })) };
    },
    async listLectures() {
      const lectures = lecturesByWorkspace[state.activeId] || [];
      return {
        index: { lectures, chapters: [] },
        /* 真实 Host 形状（ST-51/ST-55）：listLectures 的 recognition 是脱敏元信息，不含 lectures 清单 */
        recognition: { dir: 'D:/lectures', chapters: [], ignored: [], readBytes: 100, skipped: 0 },
      };
    },
    async readLecture(key) {
      return { manifest: {}, content: {} };
    },
    async readLectureFile(key) {
      return {
        html: '<!doctype html><html><body><aside class="mlp-sidebar"><a href="#b1">节一</a></aside></body></html>',
      };
    },
    async readBlock(key, blockId) {
      return { block: {} };
    },
    async query(text) {
      return { hits: [] };
    },
    async listExamples(filter) {
      return { entries: [] };
    },
    async wrongbookSummary() {
      return { total: 0, entries: [] };
    },
    async readSidecar(kind) {
      return { revision: 1, entries: [] };
    },
    async writeSidecar(kind, data, expectedRevision) {
      return { revision: (Number(expectedRevision) || 0) + 1 };
    },
    /* 完整识别报告（含 lectures）：无参调用时走活动工作区的默认目录，与 Host recognizeFolder(dir) 同口径 */
    async recognizeFolder(dir) {
      const lectures = lecturesByWorkspace[state.activeId] || [];
      return {
        dir: typeof dir === 'string' && dir ? dir : 'D:/lectures',
        lectures,
        chapters: [],
        ignored: [],
        readBytes: 100,
        skipped: 0,
      };
    },
    async renderDigest(filter) {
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
      return { html: '', done: true, nextCursor: null };
    },
  };
  return { gateway, state, workspaces, lecturesByWorkspace };
}

/* 渲染真实 WorkspaceHost（经 instrumented client 临时把 createWorkspaceHost 补进 __mlpTest）。 */
export function createWorkspaceFixture(options = {}) {
  const opts = options || {};
  const storage = createStorage(opts.storage);
  installStorage(storage);
  const win = installWindow();
  const timers = trackTimers();

  const defaultGateway = opts.gateway ? null : createWorkspaceGateway(opts.workspaceOptions || {});
  const gateway = opts.gateway || defaultGateway.gateway;
  const calls = [];
  const gatewayState = opts.gatewayState || (defaultGateway ? defaultGateway.state : null);
  const gatewayProxy = {};
  for (const method of Object.keys(gateway)) {
    if (typeof gateway[method] !== 'function') continue;
    gatewayProxy[method] = (...args) => {
      calls.push({ method, args, activeId: gatewayState ? gatewayState.activeId : undefined });
      return gateway[method](...args);
    };
  }

  const runtime = { current: null, pendingEffects: [], dirty: false };
  const react = createHooks(runtime);
  /* WorkspaceHost 工厂挂在 __mlpTest 接缝（createWorkspaceHost，只增），直接取用同一份实现 */
  const loaded = loadInstrumentedClient({ react, primitives: null });
  const createWorkspaceHost = loaded.helpers && loaded.helpers.createWorkspaceHost;
  if (typeof createWorkspaceHost !== 'function') {
    throw new Error('workspace-fixture 取不到 createWorkspaceHost：__mlpTest 接缝少了它，需按源片更新夹具');
  }
  const ctx = { remote: { mathLecture: gatewayProxy } };
  const WorkspaceHost = createWorkspaceHost(ctx);

  let hostInst = { type: WorkspaceHost, key: 'workspace-host', slots: [], index: 0, mounted: true };
  let panelInst = null;
  let hostTree = null;
  let panelTree = null;
  let disposed = false;

  function unmountInstance(inst) {
    if (!inst || !inst.mounted) return;
    inst.mounted = false;
    for (let i = inst.slots.length - 1; i >= 0; i -= 1) {
      const cell = inst.slots[i];
      if (cell && typeof cell.cleanup === 'function') {
        const cleanup = cell.cleanup;
        cell.cleanup = null;
        try {
          cleanup();
        } catch (err) {
          /* 与 React 一致：单个 cleanup 抛错不拦其他清理 */
        }
      }
    }
  }

  function runPendingEffects() {
    const pending = runtime.pendingEffects;
    runtime.pendingEffects = [];
    for (const cell of pending) {
      const inst = cell.inst;
      if (!inst || !inst.mounted) continue;
      if (typeof cell.cleanup === 'function') {
        try {
          cell.cleanup();
        } catch (err) {
          /* 同上 */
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

  function findPanelNode(tree) {
    return (
      walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === 'MathLecturePanel') ||
      null
    );
  }

  function renderPass() {
    hostInst.index = 0;
    runtime.current = hostInst;
    hostTree = hostInst.type({});
    runtime.current = null;

    const panelNode = findPanelNode(hostTree);
    if (panelNode) {
      const key = panelNode.props ? panelNode.props.key : undefined;
      if (!panelInst || panelInst.type !== panelNode.type || panelInst.key !== key) {
        if (panelInst) unmountInstance(panelInst);
        panelInst = { type: panelNode.type, key, slots: [], index: 0, mounted: true };
      }
      panelInst.index = 0;
      runtime.current = panelInst;
      panelTree = panelInst.type(panelNode.props || {});
      runtime.current = null;
    } else {
      if (panelInst) unmountInstance(panelInst);
      panelInst = null;
      panelTree = null;
    }
  }

  function render() {
    let guard = 0;
    do {
      runtime.dirty = false;
      renderPass();
      runPendingEffects();
      guard += 1;
    } while (runtime.dirty && guard < 100);
    if (runtime.dirty) throw new Error('workspace-fixture：渲染 100 轮仍未收敛（effect 与 state 互相触发）');
    return hostTree;
  }

  async function settle(times = 10) {
    for (let i = 0; i < times; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      render();
    }
    return hostTree;
  }

  function selectNode() {
    return (
      walk(hostTree).find(
        (node) => node && node.type === 'select' && node.props && node.props['aria-label'] === '工作区',
      ) || null
    );
  }

  function selectWorkspace(id) {
    const node = selectNode();
    if (!node) throw new Error('workspace-fixture：树上没有 aria-label="工作区" 的 select');
    node.props.onChange({ target: { value: id } });
    return id;
  }

  function retryButton() {
    return walk(hostTree).find((node) => node && node.props && node.props.className === 'mlp-btn mlp-ws-retry') || null;
  }

  function panelObject() {
    const hit = walk(panelTree).find(
      (node) => node && node.props && node.props.panel && typeof node.props.panel.openDigestTab === 'function',
    );
    return hit ? hit.props.panel : null;
  }

  function findViewComponent(name) {
    return walk(panelTree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
  }

  /* 调 memo 视图组件（BookTocList / RecognitionReport 等）的纯渲染体取文本：
   * 与 w35-recognition.test.mjs 的 recognitionViewText 同口径（夹具不展开 memo 子组件）。 */
  function viewText(name) {
    const node = findViewComponent(name);
    if (!node) return '';
    const out = node.type(node.props || {});
    return textOf(out);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (panelInst) unmountInstance(panelInst);
    panelInst = null;
    unmountInstance(hostInst);
    hostInst = { type: WorkspaceHost, key: 'workspace-host', slots: [], index: 0, mounted: false };
    timers.clearAll();
    timers.restore();
  }

  return {
    WorkspaceHost,
    gateway,
    calls,
    state: gatewayState,
    storage,
    window: win,
    runtime,
    helpers: loaded.helpers,
    get hostTree() {
      return hostTree;
    },
    get panelTree() {
      return panelTree;
    },
    get panelKey() {
      return panelInst ? panelInst.key : null;
    },
    get panelMounted() {
      return !!(panelInst && panelInst.mounted);
    },
    render,
    settle,
    selectNode,
    selectWorkspace,
    retryButton,
    panelObject,
    findViewComponent,
    viewText,
    dispose,
    /* 外层 + 内层文本合起来；内层面板未挂载（加载中/切换中/失败重建前）时为外层文本 */
    text: () => textOf(hostTree) + '\n' + textOf(panelTree),
    hostText: () => textOf(hostTree),
    panelText: () => textOf(panelTree),
  };
}
