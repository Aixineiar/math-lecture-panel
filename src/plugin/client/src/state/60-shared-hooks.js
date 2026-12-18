/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function useToast() {
  const [toasts, setToasts] = useState([]);
  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef({});
  /* 面板卸载时把自动消除的定时器一起收掉，别让 3.2s 后的 dismissToast 落到已卸载的面板上 */
  useEffect(
    () => () => {
      const timers = toastTimersRef.current;
      Object.keys(timers).forEach((id) => clearTimeout(timers[id]));
      toastTimersRef.current = {};
    },
    [],
  );
  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = toastTimersRef.current[id];
    if (timer) {
      clearTimeout(timer);
      delete toastTimersRef.current[id];
    }
  }, []);
  const pushToast = useCallback(
    (text, tone, opts) => {
      const id = ++toastSeqRef.current;
      const kind = tone === 'error' || tone === 'success' || tone === 'info' ? tone : 'info';
      const sticky = !!(opts && opts.sticky) || kind === 'error';
      const action = opts && opts.action ? opts.action : null;
      setToasts((prev) => [...prev.slice(-3), { id, tone: kind, text: String(text), sticky, action }]);
      if (!sticky) {
        toastTimersRef.current[id] = setTimeout(() => dismissToast(id), 3200);
      }
      return id;
    },
    [dismissToast],
  );
  return { toasts, pushToast, dismissToast };
}

/* ── 布局域：侧栏开合 / 面板内全屏 / 四条工具栏折叠，全部持久化 ── */
function useLayoutState() {
  const [sidebarOpen, setSidebarOpen] = useState(() => readLS(LS.sidebar, '1') !== '0');
  const [fullscreen, setFullscreen] = useState(() => readLS(LS.fullscreen, '0') === '1');
  const [bars, setBars] = useState(readBars);
  const toggleSidebar = useCallback(
    (next) => {
      const value = typeof next === 'boolean' ? next : !sidebarOpen;
      setSidebarOpen(value);
      writeLS(LS.sidebar, value ? '1' : '0');
    },
    [sidebarOpen],
  );
  const toggleFullscreen = useCallback(
    (next) => {
      const value = typeof next === 'boolean' ? next : !fullscreen;
      setFullscreen(value);
      writeLS(LS.fullscreen, value ? '1' : '0');
    },
    [fullscreen],
  );
  const toggleBar = useCallback(
    (name) => {
      /* 全屏时四条工具栏一律收起（isBarCollapsed 把 fullscreen 并进来），这里的展开按钮
       * 点了界面毫无变化，却把这一条写成折叠落进 mlp.panel.bars，退出全屏后那条还收着。
       * 全屏下直接返回：不叠个人折叠标记，也不写盘，退出全屏按 bars 原样恢复。 */
      if (fullscreen) return;
      setBars((prev) => {
        const obj = {};
        obj[name] = !prev[name];
        const next = Object.assign({}, prev, obj);
        writeLS(LS.bars, JSON.stringify(next));
        return next;
      });
    },
    [fullscreen],
  );
  const isBarCollapsed = (name) => !!(bars[name] || fullscreen);
  return {
    sidebarOpen,
    fullscreen,
    bars,
    toggleSidebar,
    toggleFullscreen,
    toggleBar,
    isBarCollapsed,
    setSidebarOpen,
    setFullscreen,
  };
}

/* ── 页签/正文/桥域（TK-32 试点）：正文页签集合与活动页签、每页签一份桥与 iframe 节点、
 * 切/关页签时的阅读位置与选区恢复。全量域拆分见批次4 TK-168，本条只抽这一域。
 * 回传对象在主函数里按同名解构，主函数其余代码（以及 tests/client 里切函数体来执行的
 * closeDoc / renderDocBody 探针）看见的标识符与抽 hook 前一致。
 * deps 是本域动作要用的跨域状态：活动讲次、讲内目录缓存与目录两态、页签所属面、篇内搜索命中。 */
function usePanelDocs(deps) {
  const { setActiveKey, tocCacheRef, setTocItems, setTocReady, setTab, setSearchHits, setSearchIndex } = deps;
  /* 正文区页签（多窗口）：讲次页签与题目汇总页签共用一条页签栏，已经打开的再点一次只切过去，
   * 不重建正文。每条记录：
   * { id, kind:'lecture'|'digest', key, title, url, ready, blocks, caps, anchor, error, pending }。
   * 查询结果占的是侧栏的搜索视图，不落页签，所以 kind 只有这两种（readSavedTabs 也只认这两种）。
   * 每份正文的 iframe 一直挂着（隐藏而不卸载），切页签时滚动位置和阅读状态都还在。 */
  const [docTabs, setDocTabs] = useState([]);
  const [docActive, setDocActive] = useState('');
  const bridgeRef = useRef(NO_BRIDGE);
  /* 每个页签一份桥、一个 iframe 节点、一份待跳：消息按 iframe 窗口来源区分，
   * 谁的正文动就更新谁的记录，互不串台。 */
  const frameMapRef = useRef(new Map());
  const bridgesRef = useRef(new Map());
  const handlersRef = useRef({});
  const docTabsRef = useRef([]);
  const docActiveRef = useRef('');
  const docSeqRef = useRef(0);
  /* 本会话里开过页签：用来区分「刚打开、记忆还没恢复」和「用户把页签全关了」 */
  const docHadTabsRef = useRef(false);
  /* 正文选区监听注销句柄：按页签存，关页签或卸载时移除 */
  const selCleanupRef = useRef(new Map());
  /* 当前阅读块（progress 上报维护）：书签与标记按它取位置，不再是 blocks[0] */
  const posRef = useRef({ blockId: '', anchor: '', scrollRatio: 0 });
  /* 每个页签自己的阅读块：切页签时把它换回来，加书签/标记才不会落到上一讲的块上 */
  const docPosRef = useRef(new Map());
  /* 正文选区快照：点面板按钮会夺走焦点，选区在这里留一份给「标记」用 */
  const selRef = useRef(null);
  /* 活动页签的记录与派生值：就绪、块清单、当前节、能力清单都按活动页签取 */
  const activeDoc = (docTabs || []).find((item) => item.id === docActive) || null;
  const ready = !!(activeDoc && activeDoc.ready);
  const blocks = (activeDoc && activeDoc.blocks) || [];
  const activeAnchor = (activeDoc && activeDoc.anchor) || '';
  const capabilities = (activeDoc && activeDoc.caps) || [];
  docTabsRef.current = docTabs;
  docActiveRef.current = docActive;

  /* 一个页签一份桥：首次用到时建，绑定后只认自己那个 iframe 窗口的消息 */
  const bridgeFor = useCallback((id) => {
    if (!id) return NO_BRIDGE;
    const existed = bridgesRef.current.get(id);
    if (existed) return existed;
    /* 已关闭的页签不再建桥。onFrameLoad 的 120ms 与 ready 补跳的 160ms 定时器可能在
     * 关页签之后才跑到，那时再建桥会多出一份桥对象与一个 window message 监听，闭包持有面板
     * 状态直到面板卸载；反复开关时数量线性增长。 */
    if (!docTabsRef.current.some((item) => item.id === id)) return NO_BRIDGE;
    const bridge = createBridge(() => frameMapRef.current.get(id) || null);
    bridge.bind();
    bridge.onReady((payload) => handlersRef.current.ready(id, payload));
    bridge.onProgress((payload) => handlersRef.current.progress(id, payload));
    bridge.onViewport((payload) => handlersRef.current.viewport(id, payload));
    bridge.onPackChanged((payload) => handlersRef.current.packChanged(payload));
    bridge.onWrongbookAdd((payload, mid) => handlersRef.current.wrongbookAdd(id, payload, mid));
    bridge.onMarkAdd((payload, mid) => handlersRef.current.markAdd(id, payload, mid));
    bridge.onMarkRemove((payload, mid) => handlersRef.current.markRemove(id, payload, mid));
    bridgesRef.current.set(id, bridge);
    return bridge;
  }, []);
  /* 面板侧的 send/request 一律发给活动页签；一个页签都没有时落到空桥（不抛错、不等待）。
   * 只在提交后改指向，不在渲染期间建桥挂监听。 */
  useEffect(() => {
    bridgeRef.current = docActive ? bridgeFor(docActive) : NO_BRIDGE;
  }, [docActive, bridgeFor]);

  /* 活动页签的 iframe 节点；隐藏页签的节点留在 frameMapRef 里，切回来直接复用 */
  const activeFrame = useCallback(() => frameMapRef.current.get(docActiveRef.current) || null, []);

  /* ── 页签管理：新建、切换、关闭 ── */
  const patchDoc = useCallback((id, patch) => {
    if (!id) return;
    setDocTabs((prev) => prev.map((item) => (item.id === id ? Object.assign({}, item, patch) : item)));
  }, []);
  const patchActive = useCallback((patch) => patchDoc(docActiveRef.current, patch), [patchDoc]);
  /* 切页签：先改 ref，同一轮后续同步代码读到的就是新页签 */
  const activateDoc = useCallback((id) => {
    if (!id) return;
    const doc = docTabsRef.current.find((item) => item.id === id);
    if (!doc) return;
    const prevId = docActiveRef.current;
    docActiveRef.current = id;
    setDocActive(id);
    if (doc.kind === 'lecture' && doc.key) {
      setActiveKey(doc.key);
      writeLS(LS.lecture, doc.key);
      /* 讲内目录跟着页签一起换：缓存里有就直接换上，没有就等这份正文 ready 后补 */
      const cached = tocCacheRef.current.get(doc.key);
      setTocItems(cached ? cached.items || [] : []);
      setTocReady(!!cached);
    }
    /* 讲次页签承诺的是正文。页签上开着本讲题目汇总时，点页签要回到正文面
     * （与 openLecture 同口径）；汇总面只从「本讲题目汇总」按钮进。 */
    if (doc.kind === 'lecture' && doc.view !== 'reader') patchDoc(id, { view: 'reader' });
    /* 阅读块与选区快照也按页签取回：加书签、加标记要落在这一讲自己的位置上。
     * 与 closeDoc 的顺位激活同一段口径，两处都只碰 posRef/selRef/docPosRef。 */
    posRef.current = docPosRef.current.get(id) || { blockId: '', anchor: '', scrollRatio: 0 };
    selRef.current = null;
    /* 切到题目汇总页：侧栏给汇总概览；切回讲次：侧栏回到总目录 */
    setTab((prev) => {
      if (doc.kind === 'digest') return TAB_DIGEST;
      return prev === TAB_DIGEST ? 'toc' : prev;
    });
    /* 页签之间不共用命中：切过去先清空，对应的正文 ready 会补回来 */
    setSearchHits([]);
    setSearchIndex(0);
    /* 被切走的那份正文还挂着上一次搜索的高亮与导航条，而导航条只属于活动页签，
     * 用户切回来面对满屏黄色却找不到「清除」。给它补一条空词搜索，让正文自己把高亮拆掉。
     * 只在它已经有桥时发（搜过的页签必有），不为了清高亮新建一份桥。 */
    if (prevId && prevId !== id) {
      const stale = bridgesRef.current.get(prevId);
      if (stale) stale.request('search', { query: '', limit: 1 }, 2000);
    }
  }, []);
  /* 关页签：正文 Blob 与桥一起释放；关的是活动页签就顺位激活右邻（没有右邻取左邻）。
   * 顺位激活与切页签同口径：阅读位置与选区快照一起换，否则书签会取到刚关掉那一讲的块。 */
  const closeDoc = useCallback((id) => {
    const list = docTabsRef.current;
    const doc = list.find((item) => item.id === id);
    if (!doc) return;
    if (doc.url) URL.revokeObjectURL(doc.url);
    /* 关页签只把正文置 dirty——Blob 释放、重开重取，host 的 key+mtime
     * 缓存条目不动（不向 host 发淘汰请求），重取命中即无读盘。该讲的阅读位置按讲次留一份
     * 并标 dirty，重开时新页签直接接上，取位不必等 progress 上报；页签级条目随页签收掉，
     * 不留悬挂键。只用本函数已有的 ref，不引入新名字（tk003 固定桩作用域）。 */
    if (doc.kind === 'lecture' && doc.key) {
      const retained = docPosRef.current.get(id);
      if (retained) docPosRef.current.set('L:' + doc.key, Object.assign({ dirty: true }, retained));
    }
    docPosRef.current.delete(id);
    const bridge = bridgesRef.current.get(id);
    if (bridge) {
      /* 连在飞请求一起收掉（作废的 request 按超时口径回 null），别让它们各自等超时 */
      if (typeof bridge.dispose === 'function') bridge.dispose();
      else bridge.unbind();
      bridgesRef.current.delete(id);
    }
    frameMapRef.current.delete(id);
    const cleanup = selCleanupRef.current.get(id);
    if (cleanup) {
      cleanup();
      selCleanupRef.current.delete(id);
    }
    const index = list.indexOf(doc);
    const rest = list.filter((item) => item.id !== id);
    setDocTabs(rest);
    if (docActiveRef.current === id) {
      const next = rest[Math.min(index, rest.length - 1)] || null;
      docActiveRef.current = next ? next.id : '';
      setDocActive(next ? next.id : '');
      /* 一个页签都不剩时也归零：残留的阅读块不能再给下一份书签用 */
      posRef.current = docPosRef.current.get(next ? next.id : '') || { blockId: '', anchor: '', scrollRatio: 0 };
      selRef.current = null;
      if (next && next.kind === 'lecture' && next.key) {
        setActiveKey(next.key);
        writeLS(LS.lecture, next.key);
      }
    }
  }, []);

  /* 正文 iframe 常驻上限（LRU）。次序按「最近激活」排，活动页签挪到队尾；
   * 超出上限就从队首卸载最久未用的那一份——只清 url/ready/loading 并置 dirty，
   * 阅读位置（docPosRef）、锚点与块清单都留着，正文层回到封面、iframe 随之卸载。
   * 切回来时「活动页签缺正文就补取」那条 effect 重取，走 host 的 key+mtime 缓存
   * 命中即无读盘；存下的位置写进 pending，由 ready 处理器补跳，不弹续读提示。 */
  const frameOrderRef = useRef([]);
  useEffect(() => {
    const list = docTabsRef.current;
    const ids = list.filter((item) => item && item.kind === 'lecture').map((item) => item.id);
    const order = frameOrderRef.current.filter((id) => ids.indexOf(id) >= 0);
    ids.forEach((id) => {
      if (order.indexOf(id) < 0) order.push(id);
    });
    const active = docActiveRef.current;
    const at = order.indexOf(active);
    if (at >= 0) {
      order.splice(at, 1);
      order.push(active);
    }
    frameOrderRef.current = order;
    const resident = order.filter((id) => {
      const doc = list.find((item) => item.id === id);
      return !!(doc && doc.url);
    });
    if (resident.length <= DOC_FRAME_LIMIT) return;
    resident.slice(0, resident.length - DOC_FRAME_LIMIT).forEach((id) => {
      if (id === active) return;
      const doc = list.find((item) => item.id === id);
      if (!doc || !doc.url) return;
      URL.revokeObjectURL(doc.url);
      const pos = docPosRef.current.get(id);
      patchDoc(id, {
        url: '',
        ready: false,
        loading: false,
        dirty: true,
        pending: pos && (pos.blockId || pos.anchor) ? { blockId: pos.blockId || '', anchor: pos.anchor || '' } : null,
      });
    });
  }, [docTabs, docActive, patchDoc]);

  /* 进度写盘失败原来是一个 `.catch(() => {})`，盘满或权限出错时
   * 用户看着「已读到这里」却什么都没存下来，控制台也查不到。这里把失败置成一份状态：
   * 状态栏读 progressStatus 给一次「进度未能保存」，下一次写盘成功就清掉。 */
  const [progressSaveFailed, setProgressSaveFailed] = useState(false);
  const progressStatus = progressSaveFailed ? '进度未能保存' : '';

  return {
    docTabs,
    setDocTabs,
    docActive,
    setDocActive,
    bridgeRef,
    frameMapRef,
    bridgesRef,
    handlersRef,
    docTabsRef,
    docActiveRef,
    docSeqRef,
    docHadTabsRef,
    selCleanupRef,
    posRef,
    docPosRef,
    selRef,
    activeDoc,
    ready,
    blocks,
    activeAnchor,
    capabilities,
    bridgeFor,
    activeFrame,
    progressStatus,
    setProgressSaveFailed,
    patchDoc,
    patchActive,
    activateDoc,
    closeDoc,
  };
}

/* Toast 栈视图：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */
