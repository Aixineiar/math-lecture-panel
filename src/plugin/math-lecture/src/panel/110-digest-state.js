/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 汇总域：book（题目汇总页签，全书）与 lecture:<key>（讲次页签的本讲汇总面）两个独立实例 ──
 * 两个实例各自持有文档条目、srcdoc、忙/错/首屏耗时/目录组、iframe 节点与滚动位置；取数缓存
 * （mode + 筛选键）共用一份 Map，渲染实例互不覆盖。切走再切回不重取数、不重挂载，已上屏的
 * iframe 保持可见，srcdoc 只在新文档就绪后替换；任何时候都不把已上屏文档清成空 srcdoc。
 *
 * 文档真相只有一份：`entry.html`（host 逐片拼好的整篇）。分片是**取数方式**，不是上屏方式——
 * 全部取回后一次写进 srcdoc，只在帧里解析一遍。把续片经桥 append 进活文档、再整篇重写 srcdoc，
 * 等于同一份内容解析两遍，还让「目录按完整 HTML 列、正文按追加进度渲染」成了两套真相，
 * 「只到第八讲」就是那条路的产物：帧 ready 慢于取数时追加必然空转，完成判据据此判「未完成」并
 * 重取首片覆盖全文。判定完成改看**帧里实际渲染了几讲**，不再看追加记账。 */
/* TK-22：usePanelDigest 追加的面板键清单（31 键，单点定义）+ 逐键语义与归属。
 * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
 *   digestCacheRef — 汇总取数缓存（filter 键 → 条目，字节预算淘汰）
 *   digestInstRefs — 汇总实例的 iframe 节点表（book / lecture:key）
 *   instRefs — 汇总实例的回调 ref 缓存（实例 id → fn）
 *   digestFrameRefOf — 按实例 id 取稳定回调 ref
 *   digestBook — 全书汇总条目
 *   setDigestBook — 写 digestBook
 *   digestBookSrc — 全书汇总 srcdoc
 *   setDigestBookSrc — 写 digestBookSrc
 *   digestBookBusy — 全书汇总分片进度
 *   setDigestBookBusy — 写 digestBookBusy
 *   digestBookError — 全书汇总失败文案
 *   setDigestBookError — 写 digestBookError
 *   digestBookShownMs — 全书汇总首屏耗时（ms）
 *   setDigestBookShownMs — 写 digestBookShownMs
 *   digestBookToc — 全书汇总目录组
 *   setDigestBookToc — 写 digestBookToc
 *   digestLec — 讲次级汇总实例表（key → 实例切片）
 *   setDigestLec — 写 digestLec
 *   activeInstId — 当前活动汇总实例 id
 *   digestQuery — 全书汇总的查询体（筛选归一后）
 *   lecQuery — 本讲汇总的查询体
 *   readDigestToc — 从汇总文档里抽目录组
 *   flushPendingJump — 汇总就绪后补做待办跳转
 *   digestStreamComplete — 流式分片是否收完
 *   contentGen — 汇总内容代次（旧回包按代次丢弃）
 *   contentGenRef — 内容代次的取最新值引用
 *   probeContentGen — 读内容代次（判旧回包）
 *   loadDigest — 汇总取数编排（缓存命中直接上屏）
 *   openDigestItem — 汇总题目行点击（回跳正文）
 *   onDigestLoad — 汇总 iframe load 回调
 *   jumpInDigest — 汇总目录点条目跳转 */

const PANEL_DIGEST_KEYS = [
  'digestCacheRef',
  'digestInstRefs',
  'instRefs',
  'digestFrameRefOf',
  'digestBook',
  'setDigestBook',
  'digestBookSrc',
  'setDigestBookSrc',
  'digestBookBusy',
  'setDigestBookBusy',
  'digestBookError',
  'setDigestBookError',
  'digestBookShownMs',
  'setDigestBookShownMs',
  'digestBookToc',
  'setDigestBookToc',
  'digestLec',
  'setDigestLec',
  'activeInstId',
  'digestQuery',
  'lecQuery',
  'readDigestToc',
  'flushPendingJump',
  'digestStreamComplete',
  'contentGen',
  'contentGenRef',
  'probeContentGen',
  'loadDigest',
  'openDigestItem',
  'onDigestLoad',
  'jumpInDigest',
];

function usePanelDigest(panel) {
  const {
    api,
    digestBook,
    setDigestBook,
    digestBookSrc,
    setDigestBookSrc,
    digestBookBusy,
    setDigestBookBusy,
    digestBookError,
    setDigestBookError,
    digestBookShownMs,
    setDigestBookShownMs,
    digestBookToc,
    setDigestBookToc,
    digestLec,
    setDigestLec,
    digestFilter,
    digestLecture,
    digestMode,
    later,
    openAndJump,
    pack,
    pushToast,
    setTab,
    stateRef,
    theme,
  } = panel;

  /* 取数缓存共用：键为 mode|JSON(filter)，字节预算淘汰；实例自身的文档与 srcdoc 各存各的。 */
  const digestCacheRef = useRef(new Map());
  /* 每实例一份运行时引用：帧节点、桥、滚动比、可见态、取数序号、首屏时刻、文档条目、目录缓存。
   * 实例键：book / lecture:<key>。 */
  const digestInstRefs = useRef(new Map());

  const instRefs = useCallback((instId) => {
    let refs = digestInstRefs.current.get(instId);
    if (!refs) {
      refs = {
        frameRef: { current: null },
        bridge: null,
        scroll: 0,
        visible: false,
        seqRef: { current: 0 },
        t0: 0,
        entry: null,
        entryKey: '',
        tocCache: { key: '', groups: [] },
        /* 汇总分页（TK-14）：page 是当前上屏页序号；pageReady 表示本页帧已 ready（跨页跳转的
         * 闸门条件）；pageSrc 记录已写进 srcdoc 的页文档，用来判是否真要替换、是否需要等 ready。 */
        page: 0,
        pageReady: false,
        pageSrc: '',
        /* 待落地跳转：点到尚未上屏的目录条目时，按实例登记一次待跳；帧 ready / 文档替换后
         * 自动补跳一次，超时上限内收尾。book 与 lecture:<key> 各自一份，互不串。 */
        pendingJump: null,
      };
      digestInstRefs.current.set(instId, refs);
    }
    return refs;
  }, []);

  /* ── 内容世代（改讲义自适应）──
   * 宿主每次重建都会重写 out/data/manifest.json（generatedAt 换代），讲义清单里每讲的块数/
   * 例题数也随之变。把这条世代串进汇总缓存键：世代换 → 重取并按新内容重排；世代没换 → 零 RPC。
   * 探测只调既有的 listLectures（宿主侧索引与识别报告都按 mtime 缓存，未重建时等于一次 stat），
   * 不新增 RPC 方法、不动冻结的 12 项方法表。 */
  const contentGenRef = useRef('');
  /* null = 尚未探测：此时先不取数，免得「无世代」与「有世代」两份键各取一次。 */
  const [contentGen, setContentGen] = useState(null);
  /* 首次探测不算「内容更新」，不给回执；用 ref 记，避免把 contentGen 拖进回调依赖。 */
  const contentGenProbedRef = useRef(false);

  const contentGenOf = (index) => {
    const list = index && Array.isArray(index.lectures) ? index.lectures : [];
    const parts = list.map((l) => (l ? [l.key, l.blockCount, l.exampleCount].join(':') : ''));
    return String((index && index.generatedAt) || '') + '#' + parts.join(',');
  };

  /* 探一次世代。探测失败按「空世代」放行：服务没起来时汇总照旧能加载，只是下一轮探测才自适应。 */
  const probeContentGen = useCallback(async () => {
    let gen = '';
    try {
      const data = await api.listLectures();
      gen = contentGenOf(data && data.index);
    } catch {
      /* 探不到就按空世代放行：汇总照旧能加载，下一轮探测再自适应 */
      gen = '';
    }
    const changed = contentGenRef.current !== gen;
    const first = !contentGenProbedRef.current;
    contentGenProbedRef.current = true;
    contentGenRef.current = gen;
    setContentGen((prev) => (prev === gen ? prev : gen));
    /* 已经在看的文档被内容换代顶掉时给一句回执，不让页面自己悄悄重排。 */
    if (changed && !first) pushToast('讲义内容已更新，汇总已按新内容重取', 'info');
  }, [api, pushToast]);

  /* 何时探：挂载一次；窗口重新获得焦点、页面从后台回到前台各一次；进入汇总面时再一次
   * （「改完讲义切回来看汇总」是主路径）。探测本身是 stat 级成本，重取只发生在世代真变了的时候。 */
  useEffect(() => {
    void probeContentGen();
  }, [probeContentGen]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onWake = () => {
      void probeContentGen();
    };
    const onVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') onWake();
    };
    window.addEventListener('focus', onWake);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
      window.removeEventListener('focus', onWake);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }, [probeContentGen]);

  /* 活动实例键：总汇总页签 → book；讲次页签汇总面 → lecture:<key>；非汇总面为空。 */
  const activeInstId = digestMode === 'book' ? 'book' : digestMode === 'lecture' ? 'lecture:' + digestLecture : '';

  /* 实例面板状态读写：book 用成对 useState；lecture 实例挂在 digestLec 对象里按 key 切片。
   * 普通选择器函数，不包 useCallback、不进上游回调依赖数组——它读 busy/entry 等快照，
   * 一旦进依赖会让上游回调身份随异步快照每轮变，汇总 effect 每轮重跑、渲染永不收敛。 */
  function instState(instId) {
    if (instId === 'book') {
      return {
        entry: digestBook,
        setEntry: setDigestBook,
        src: digestBookSrc,
        setSrc: setDigestBookSrc,
        busy: digestBookBusy,
        setBusy: setDigestBookBusy,
        error: digestBookError,
        setError: setDigestBookError,
        shownMs: digestBookShownMs,
        setShownMs: setDigestBookShownMs,
        toc: digestBookToc,
        setToc: setDigestBookToc,
      };
    }
    const key = instId.slice('lecture:'.length);
    const lec = digestLec[key] || {};
    const patch = (patchObj) =>
      setDigestLec((prev) => Object.assign({}, prev, { [key]: Object.assign({}, prev[key] || {}, patchObj) }));
    return {
      entry: lec.entry || null,
      setEntry: (v) => patch({ entry: v }),
      src: lec.src || '',
      setSrc: (v) => patch({ src: v }),
      busy: lec.busy || null,
      setBusy: (v) => patch({ busy: v }),
      error: lec.error || '',
      setError: (v) => patch({ error: v }),
      shownMs: lec.shownMs || 0,
      setShownMs: (v) => patch({ shownMs: v }),
      toc: lec.toc || null,
      setToc: (v) => patch({ toc: v }),
    };
  }

  /* 本讲汇总实例 LRU（TK-13）：与正文帧同口径（DOC_FRAME_LIMIT），按「最近激活」排队。
   * 每讲一份已排版 iframe 常驻，逐讲翻看会线性吃内存；超出上限就把最久未用的讲次实例淘汰：
   * 先 dispose 它的桥并删 digestInstRefs 条目，再删 digestLec 切片。活动实例（当前正在看的
   * 本讲汇总）、book 实例与正在取数的实例不淘汰——取数回来会把切片重新写回，等于白删。 */
  const digestLecOrderRef = useRef([]);
  useEffect(() => {
    const keys = Object.keys(digestLec || {});
    const order = digestLecOrderRef.current.filter((k) => keys.indexOf(k) >= 0);
    keys.forEach((k) => {
      if (order.indexOf(k) < 0) order.push(k);
    });
    const activeKey = digestMode === 'lecture' ? digestLecture : '';
    if (activeKey) {
      const at = order.indexOf(activeKey);
      if (at >= 0) {
        order.splice(at, 1);
        order.push(activeKey);
      }
    }
    digestLecOrderRef.current = order;
    if (order.length <= DOC_FRAME_LIMIT) return;
    const victims = order
      .slice(0, order.length - DOC_FRAME_LIMIT)
      .filter((k) => k !== activeKey && !(digestLec[k] && digestLec[k].busy));
    if (!victims.length) return;
    digestLecOrderRef.current = order.filter((k) => victims.indexOf(k) < 0);
    victims.forEach((k) => {
      const instId = 'lecture:' + k;
      const refs = digestInstRefs.current.get(instId);
      if (refs) {
        if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
        if (refs.bridge) refs.bridge.dispose();
        digestInstRefs.current.delete(instId);
      }
    });
    setDigestLec((prev) => {
      let next = prev;
      victims.forEach((k) => {
        if (!prev[k]) return;
        if (next === prev) next = Object.assign({}, prev);
        delete next[k];
      });
      return next;
    });
  }, [digestLec, digestMode, digestLecture]);

  /* 两种模式各自的筛选查询：book（digestQuery）走全量筛选；lecture（lecQuery）锁定当前讲次。 */
  const digestQuery = useMemo(() => digestFilterToQuery(digestFilter), [digestFilter]);
  const lecQuery = useMemo(
    () => (digestLecture ? digestFilterToQuery(Object.assign({}, digestFilter, { lecture: digestLecture })) : null),
    [digestFilter, digestLecture],
  );

  /* 待落地跳转守卫时限：首次探跳给较短回包窗口；待跳登记后总等待上限，超时按「尚未加载完成」收尾。 */
  const JUMP_PROBE_MS = 1500;
  const PENDING_JUMP_CAP_MS = 8000;

  /* 单次探跳：经既有 jump 消息找目标。reason 区分：no-bridge 无桥、timeout 超时无回包、
   * missing 回包但元素不在 DOM（流已完成时即真不存在）。不新增桥消息/动作。 */
  /* 分页计划（TK-14）：按整篇 HTML 算一次并缓存在文档条目上；节点按讲次 section 实测累加，
   * 页数由此得出，不写死。book/lecture 两种实例共用同一份条目，计划只算一次。 */
  function pagePlanOf(entry) {
    if (!entry || !entry.html) return null;
    if (!entry.pagePlan) entry.pagePlan = digestLecturePages(entry.html);
    return entry.pagePlan;
  }

  /* 换页（TK-14）：只改本实例的 page 引用与 srcdoc，不新增面板键；pageReady 复位，等本页桥
   * ready 后由 flushPendingJump 补跳——「目标页 ready」就是跨页跳转的闸门。 */
  const showDigestPage = useCallback(
    (instId, pageIndex) => {
      const refs = instRefs(instId);
      const st = instState(instId);
      const plan = pagePlanOf(refs.entry);
      if (!plan || !plan.pages.length) return false;
      const index = Math.max(0, Math.min(plan.pages.length - 1, Number(pageIndex) || 0));
      const packed = digestDocument(
        digestPageHtml(plan, refs.entry.html, index),
        stateRef.current.pack,
        stateRef.current.theme,
      );
      refs.page = index;
      if (packed === refs.pageSrc) {
        refs.pageReady = true;
        return true;
      }
      refs.pageReady = false;
      refs.pageSrc = packed;
      st.setSrc(packed);
      return true;
    },
    [instRefs],
  );

  /* 目录跳转：**先走同源直控**，桥只作兜底。
   * FrameSurface 已开 allow-same-origin，帧与面板同源，目标元素在 DOM 里就直接滚——
   * 不再经过「面板 → postMessage → 帧内桥 → MLP.core.jumpTo」这条链；那条链在不透明源下
   * 一旦帧内脚本没起来/回包被吞，就只剩"点了没反应、也不报错"，且面板侧看不见帧内状态。
   * 桥路径保留给 srcdoc 尚未同源化的场景与既有契约用例。 */
  const tryJump = useCallback(
    async (instId, id) => {
      const refs = instRefs(instId);
      /* 目标在别的页：先换页并立刻返回待跳（jumpInDigest 会登记），等目标页 ready 再补跳；
       * 不在页计划里的 id 继续走下面的直控/桥探跳，按既有口径判 missing。 */
      const plan = pagePlanOf(refs.entry);
      if (plan && plan.pages.length) {
        const target = plan.index[String(id)];
        if (target != null && target !== refs.page) {
          showDigestPage(instId, target);
          return { ok: false, reason: 'page-swap' };
        }
        /* 本页还没 ready 时不在旧 document 上探跳：换页后的新文档尚在解析，直接判 missing
         * 会让 jumpInDigest 误报「没找到」。交给待跳队列，等目标页桥 ready 再补跳。 */
        if (!refs.pageReady && refs.pageSrc) return { ok: false, reason: 'loading' };
      }
      const frame = refs.frameRef && refs.frameRef.current;
      let doc = null;
      try {
        doc = frame && frame.contentDocument;
      } catch (e) {
        doc = null;
      }
      if (doc && doc.getElementById) {
        const sel = '[data-block-id="' + String(id).split('"').join('\\"') + '"]';
        const el = doc.getElementById(id) || (doc.querySelector ? doc.querySelector(sel) : null);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'start' });
          return { ok: true, reason: 'direct' };
        }
      }
      const bridge = refs.bridge;
      if (!bridge) return { ok: false, reason: 'no-bridge' };
      const reply = await bridge.request('jump', { blockId: '', anchor: id }, JUMP_PROBE_MS);
      if (reply && reply.found) return { ok: true, reason: 'found' };
      return { ok: false, reason: reply == null ? 'timeout' : 'missing' };
    },
    [instRefs, showDigestPage],
  );

  /* 帧里实际渲染了几讲：同源时（FrameSurface 恒开 allow-same-origin）以帧内 DOM 为准，读不到返回 -1。
   * 这是「目标元素在不在」的唯一依据——它反映用户真正看到的文档，而不是面板手上拼到哪一步。 */
  function frameSectionsOf(instId) {
    const refs = instRefs(instId);
    const frame = refs.frameRef && refs.frameRef.current;
    if (!frame) return -1;
    try {
      const doc = frame.contentDocument;
      if (!doc || typeof doc.querySelectorAll !== 'function') return -1;
      return doc.querySelectorAll('section.mlp-digest-lecture').length;
    } catch (e) {
      return -1;
    }
  }

  /* 整篇是否已在屏上：文档本身拼全（节数 ≥ 讲数）且帧里渲染齐本页节数。
   * 完成判据必须是事实而不是时序：按「分片有没有 append 落地」判，帧 ready 比取数慢一点
   * 就被判成「尚未加载」，随后走「重取首片覆盖全文」的回退，15 讲降级成 8 讲，
   * 队列清空后帧再 ready 也不会补。文档拼全 + 帧内节数齐，才是「该在的都在」。 */
  const digestStreamComplete = useCallback(
    (instId, data) => {
      const html = String((data && data.html) || '');
      if (!html) return false;
      const lectures = Number(data && data.lectures) || 0;
      const sections = (html.match(/<section[^>]*mlp-digest-lecture/gi) || []).length;
      if (sections < lectures) return false;
      const refs = instRefs(instId);
      const inFrame = frameSectionsOf(instId);
      /* 分页后「在屏上」是当前页的事：整篇节数齐只说明文档取全了，帧里还要有**本页**的节数。
       * 判据仍是帧内实际渲染（frameSectionsOf），不是计划表说该有几节。 */
      const plan = data && data.pagePlan;
      if (plan && plan.pages.length) {
        const page = plan.pages[Math.max(0, Math.min(plan.pages.length - 1, refs.page || 0))];
        const pageSections = page ? page.lectures.length : 0;
        if (inFrame >= 0) return inFrame >= pageSections;
        return true;
      }
      if (inFrame >= 0) return inFrame >= lectures;
      /* 读不到帧（跨源兜底）：已拼全的文档视为已上屏，不让待跳队列空等到兜底时限。 */
      return true;
    },
    [instRefs],
  );

  /* 补跳等待中的条目：仍在时限内则再探一次；已超时则清待跳并提示「尚未加载完成」，不复用「没找到」。
   * 重探仍找不到时，流此刻已全部落地（无后续 append）就按「元素不存在」立即收尾，不空等兜底时限；
   * 仍在流中则保留待跳，等下一片 append / ready 再补跳。 */
  const flushPendingJump = useCallback(
    async (instId) => {
      const refs = instRefs(instId);
      const pending = refs.pendingJump;
      if (!pending) return;
      if (Date.now() > pending.deadline) {
        refs.pendingJump = null;
        clearTimeout(pending.timer);
        pushToast('该片尚未加载完成，请稍候再点。', 'error');
        return;
      }
      /* 分页闸门（TK-14）：目标不在当前页就先换页并等它 ready；本页未 ready 一律不探跳，
       * 免得在上一页的 DOM 上探出新页目标「missing」而误判为元素不存在。 */
      const plan = pagePlanOf(refs.entry);
      if (plan && plan.pages.length) {
        const target = plan.index[String(pending.id)];
        if (target != null && target !== refs.page) {
          showDigestPage(instId, target);
          return;
        }
        if (!refs.pageReady && refs.pageSrc) return;
      }
      const res = await tryJump(instId, pending.id);
      if (res.ok) {
        refs.pendingJump = null;
        clearTimeout(pending.timer);
        return;
      }
      if (digestStreamComplete(instId, refs.entry) && res.reason === 'missing') {
        refs.pendingJump = null;
        clearTimeout(pending.timer);
        pushToast('汇总文档里没找到这一节', 'error');
      }
    },
    [instRefs, tryJump, digestStreamComplete, pushToast, showDigestPage],
  );

  /* 汇总侧栏目录：按标记串扫描（digestTocFromMarkup，无 DOMParser、无整篇 HTML 解析），结果按
   * 内容键在实例自己的缓存里留一份，二次进入不重解析。
   * 读的是实例手上那份**拼好的整篇**——与 srcdoc 同源，目录和正文不再各算一套。 */
  const readDigestToc = useCallback(
    (instIdArg) => {
      const instId = instIdArg || activeInstId || 'book';
      const refs = instRefs(instId);
      const html = String((refs.entry && refs.entry.html) || '');
      if (!html) return [];
      const cacheKey = html.length + '|' + html.slice(0, 64) + '|' + html.slice(-64);
      if (refs.tocCache.key === cacheKey) return refs.tocCache.groups;
      const groups = digestTocFromMarkup(html);
      refs.tocCache = { key: cacheKey, groups };
      return groups;
    },
    [activeInstId, instRefs],
  );

  const loadDigest = useCallback(
    async (instId, filter, opts) => {
      const refs = instRefs(instId);
      const st = instState(instId);
      refs.seqRef.current += 1;
      const seq = refs.seqRef.current;
      const modeKey = instId === 'book' ? 'book' : 'lecture';
      /* 缓存键带内容世代：讲义重建后世代换代，旧条目自然 miss，按新内容重取。 */
      const key = modeKey + '|' + contentGenRef.current + '|' + JSON.stringify(filter);
      const cache = digestCacheRef.current;
      refs.entry = null;
      if (refs.pendingJump) {
        clearTimeout(refs.pendingJump.timer);
        refs.pendingJump = null;
      }
      const hit = cache.get(key);
      if (hit && !(opts && opts.force)) {
        /* 命中刷新队尾（LRU）：热条目不被最旧淘汰。实例已持有同一条目时不再重写状态、
         * 不重解析目录、不重建 srcdoc——二次进入零 RPC、零重渲染。 */
        cache.delete(key);
        cache.set(key, hit);
        refs.entry = hit;
        const already = refs.entryKey === hit.filterKey;
        refs.entryKey = hit.filterKey;
        if (!already) {
          logDigest('缓存命中 ' + key + '（零 RPC）');
          refs.page = 0;
          refs.pageReady = false;
          refs.pageSrc = '';
          refs.t0 = Date.now();
          st.setShownMs(0);
          st.setEntry(hit);
          st.setToc(readDigestToc(instId) || []);
          st.setBusy(null);
          st.setError('');
        }
        return;
      }
      const startedAt = Date.now();
      refs.t0 = startedAt;
      st.setShownMs(0);
      st.setError('');
      st.setBusy({ chunk: 0, chunks: 0 });
      try {
        const first = await api.renderDigest(filter);
        if (!first || typeof first !== 'object') throw new Error('Host 没有返回汇总数据');
        const total = Number(first.chunks) > 0 ? Number(first.chunks) : 1;
        logDigest(
          '首片 ' +
            (Date.now() - startedAt) +
            'ms · mode=' +
            (first.mode || '?') +
            ' · 共 ' +
            total +
            ' 片 · ' +
            (Number(first.items) || 0) +
            ' 题 · ' +
            key,
        );
        const scale = digestScaleBudget({
          bytes: Number(first.totalBytes) || Number(first.bytes) || 0,
          items: Number(first.items) || 0,
        });
        if (scale.overBudget) {
          logDigest(
            '规模超预算：估算 ' +
              scale.estNodes +
              ' 节点 / 单页预算 ' +
              scale.nodeBudget +
              ' 节点，建议分 ' +
              scale.pages +
              ' 页（分片按讲次边界）',
          );
        }
        /* 分片只是**取数**方式：全部取回、逐片拼成整篇后一次写进 srcdoc，帧里只解析一遍。
         * 把续片经桥 append 进活文档再整篇重写 srcdoc（同一份内容解析两遍），且以「追加有没有
         * 落地」判完成；帧 ready 慢于取数时追加必然空转，完成判据据此判未完成、重取首片覆盖
         * 全文 → 第 9~15 讲永久缺失。这里不再有那条回退：collected.html 就是全文，要么齐要么报错。 */
        const collected = await fetchDigestChunks(api, first, seq, refs.seqRef, (busy) => st.setBusy(busy));
        if (collected.stale || seq !== refs.seqRef.current) return;
        const data = buildDigestEntry(first, collected.html, filter, key, startedAt);
        /* 分页计划随条目一次算好（整篇只扫一遍）：页数按讲次节点实测累加得出，客户端只认这份
         * 计划上屏；缓存命中时计划也一起命中，不再重算。 */
        data.pagePlan = digestLecturePages(data.html);
        cache.set(key, data);
        evictDigestCache(cache, DIGEST_CACHE_BUDGET);
        logDigest(
          '拼接完成 ' +
            (collected.html.length / 1048576).toFixed(2) +
            ' M 字符 · 取数合计 ' +
            data.fetchMs +
            'ms · 缓存 ' +
            cache.size +
            ' 份 · ' +
            total +
            ' 片取全 · 分页 ' +
            data.pagePlan.pages.length +
            ' 页（讲次节点累加 ' +
            data.pagePlan.totalNodes +
            '）',
        );
        /* 全文成为实例唯一的真相：目录由它解析，srcdoc 由 effect 从 data.html 重建一次。 */
        refs.entry = data;
        refs.entryKey = data.filterKey;
        refs.page = 0;
        refs.pageReady = false;
        refs.pageSrc = '';
        st.setToc(readDigestToc(instId) || []);
        /* 交给 React 的条目与缓存条目分开引用：关掉汇总页签再打开走缓存命中、状态引用没变。 */
        st.setEntry(Object.assign({}, data));
        st.setBusy(null);
      } catch (err) {
        if (seq !== refs.seqRef.current) return;
        st.setBusy(null);
        st.setError(errText(err));
      }
    },
    [api, instRefs, readDigestToc],
  );

  /* 切到汇总那一面（总题目汇总页或本讲题目汇总）、或改筛选、或讲义内容换代：取数（命中缓存则零 RPC）。
   * 两个实例各挂一条 effect：筛选/讲次/世代不变就不重跑，闲置回来不取数、不重挂载。
   * contentGen 为 null（世代还没探到）时先不取，避免「无世代」与「有世代」两份键各取一次。 */
  useEffect(() => {
    if (contentGen === null) return;
    if (digestQuery) loadDigest('book', digestQuery);
  }, [contentGen, digestQuery, loadDigest]);

  useEffect(() => {
    if (contentGen === null) return;
    if (lecQuery && digestLecture) loadDigest('lecture:' + digestLecture, lecQuery);
  }, [contentGen, lecQuery, digestLecture, loadDigest]);

  /* 进入汇总面再探一次：改完讲义切回来看汇总是最常见的查看时机。 */
  useEffect(() => {
    if (!activeInstId) return;
    void probeContentGen();
  }, [activeInstId, probeContentGen]);

  /* srcdoc 只在实例自己的文档条目变化、或用户跨页跳转换页时重建：entry 有分页计划就只写当前页
   * （pagePlan 是整篇切片，页数由讲次节点累加得出）；已有上屏文档时新条目为空也不清空 srcdoc，
   * 避免把整屏清成空白。写进去的永远是**当前页**（首屏=第 1 页），不是整篇。 */
  const rebuildDigestSrc = (instId, entry) => {
    const st = instState(instId);
    if (!entry || !entry.html) return;
    /* 直接读实例引用表、不用 instRefs()：本 effect 会遍历整份 digestLec（含当轮刚被 LRU
     * 淘汰、但渲染快照里还在的讲次），instRefs() 会把已淘汰实例重新建回来，引用表就漏删。 */
    const refs = digestInstRefs.current.get(instId);
    if (!refs) return;
    const plan = pagePlanOf(entry);
    if (!plan.pages.length) return;
    if (!(refs.page >= 0) || refs.page >= plan.pages.length) refs.page = 0;
    const packed = digestDocument(
      digestPageHtml(plan, entry.html, refs.page),
      stateRef.current.pack,
      stateRef.current.theme,
    );
    /* 同一页文档已写过就不写状态：避免 entry/src 同一对象切片下 effect 来回触发成环。 */
    if (packed === refs.pageSrc) return;
    refs.pageReady = false;
    refs.pageSrc = packed;
    if (packed !== st.src) st.setSrc(packed);
  };

  useEffect(() => {
    rebuildDigestSrc('book', digestBook);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digestBook]);

  useEffect(() => {
    Object.keys(digestLec).forEach((k) => rebuildDigestSrc('lecture:' + k, digestLec[k] && digestLec[k].entry));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digestLec]);

  /* 实例桥：首次用到时建，绑定后只认自己那个 iframe 窗口的消息。 */
  const bridgeForInst = useCallback(
    (instId) => {
      const refs = instRefs(instId);
      if (refs.bridge) return refs.bridge;
      const bridge = createBridge(() => refs.frameRef.current);
      bridge.bind();
      bridge.onReady(() => onDigestReady(instId));
      bridge.onProgress((payload) => onDigestProgress(instId, payload));
      bridge.onDigestOpen((payload) => onDigestOpen(instId, payload));
      refs.bridge = bridge;
      return bridge;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [instRefs],
  );

  /* 汇总桥就绪：发首载主题/风格/令牌，补跳等待中的目录条目，抽目录，记整篇上屏耗时。 */
  const onDigestReady = useCallback(
    (instId) => {
      const refs = instRefs(instId);
      const st = instState(instId);
      refs.scroll = 0;
      /* 本页桥已 ready：跨页待跳的闸门放行（flushPendingJump 只在目标页 ready 后才探跳）。 */
      refs.pageReady = true;
      const bridge = refs.bridge;
      if (bridge) {
        bridge.send('theme-sync', { theme: resolveTheme(stateRef.current.theme) });
        bridge.send('pack-sync', { pack: stateRef.current.pack });
        syncFrameHostTokens(bridge);
      }
      if (refs.t0) {
        st.setShownMs(Date.now() - refs.t0);
        refs.t0 = 0;
      }
      /* 文档是整篇一次上屏的：ready 之后帧里就有全部讲次，等待中的目录条目在这里补跳。 */
      void flushPendingJump(instId);
      st.setToc(readDigestToc(instId) || []);
    },
    [flushPendingJump, instRefs, readDigestToc, stateRef],
  );

  const onDigestProgress = useCallback(
    (instId, payload) => {
      if (instId !== activeInstId) return;
      const refs = instRefs(instId);
      refs.scroll = Number(payload && payload.scrollRatio) || 0;
    },
    [activeInstId, instRefs],
  );

  /* 汇总里点一条题目：切回阅读页 → 打开对应讲（同讲不重建 Blob）→ 跳到该块。 */
  const openDigestItem = useCallback(
    (lectureKey, blockId, anchor) => {
      if (!lectureKey) return;
      setTab('toc');
      openAndJump(lectureKey, blockId, anchor);
    },
    [openAndJump, setTab],
  );

  const onDigestOpen = useCallback(
    (payload) => {
      openDigestItem(payload.lecture, payload.blockId, payload.anchor);
    },
    [openDigestItem],
  );

  /* 桥在首次渲染就建好并绑定：iframe ready 消息到达时监听已经就位，不靠懒注册抢时间。 */
  useEffect(() => {
    bridgeForInst('book');
    if (digestLecture) bridgeForInst('lecture:' + digestLecture);
  }, [bridgeForInst, digestLecture]);

  /* 卸载时逐个实例解绑桥，不残留 window message 监听。 */
  useEffect(
    () => () => {
      digestInstRefs.current.forEach((refs) => {
        if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
        if (refs.bridge) refs.bridge.dispose();
      });
    },
    [],
  );

  /* 切风格/明暗/取到新 srcdoc：发给每个实例自己的桥（隐藏期间也同步）。 */
  useEffect(() => {
    digestInstRefs.current.forEach((refs) => {
      const bridge = refs.bridge;
      if (!bridge) return;
      bridge.send('theme-sync', { theme: resolveTheme(theme) });
      bridge.send('pack-sync', { pack });
      syncFrameHostTokens(bridge);
    });
  }, [pack, theme]);

  /* 切回汇总面时把滚动比例经 frame.scroll 恢复（display:none 期间子文档偏移会被夹回 0）。 */
  useEffect(() => {
    if (!activeInstId) return undefined;
    const refs = instRefs(activeInstId);
    refs.visible = true;
    const ratio = refs.scroll;
    if (!(ratio > 0)) return undefined;
    const timer = later(() => {
      const bridge = refs.bridge;
      if (bridge) void bridge.request('frame', { action: 'scroll', scrollRatio: ratio }, 1200);
    }, 0);
    return () => clearTimeout(timer);
  }, [activeInstId, instRefs, later]);

  /* 汇总目录点一条：先经既有 jump 消息探跳。目标已在 DOM 即成功；尚未落地（分片待追加）则
   * 按实例登记一次待跳，等分片 append / 桥 ready 后由 flushPendingJump 补跳，超时上限内收尾。
   * 只有流已全部落地仍回 missing，才判「元素不存在」；超时/未落地不报「没找到」。 */
  const jumpInDigest = useCallback(
    async (id) => {
      const instId = activeInstId;
      if (!instId) return false;
      const refs = instRefs(instId);
      const res = await tryJump(instId, id);
      if (res.ok) return true;
      /* 文档已全部落地仍找不到：元素真不存在，走原「没找到」口径。 */
      if (digestStreamComplete(instId, refs.entry) && res.reason === 'missing') {
        pushToast('汇总文档里没找到这一节', 'error');
        return false;
      }
      /* 尚未落地：登记待跳（按实例隔离），不立即报错；兜底定时器到点按「尚未加载完成」收尾。 */
      if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
      refs.pendingJump = {
        id,
        deadline: Date.now() + PENDING_JUMP_CAP_MS,
        timer: setTimeout(() => {
          void flushPendingJump(instId);
        }, PENDING_JUMP_CAP_MS),
      };
      /* 目标页已经 ready（同页/计划外 id）时不空等：立刻补跳一次，保持旧口径的即时回执。 */
      if (refs.pageReady) void flushPendingJump(instId);
      return false;
    },
    [activeInstId, instRefs, tryJump, digestStreamComplete, flushPendingJump, pushToast],
  );

  /* iframe load：登记首屏计时之外，若帧与面板同源（FrameSurface 已开 allow-same-origin），
   * 把汇总里「看讲义」入口的点击直接接管到面板侧，并记下帧文档供跳转直控。
   * 桥仍会同样回报 digest-open；同源委托是主线，桥路径保留作兜底（两边都开也只会触发一次打开，
   * 因为 openAndJump 对同讲同块是幂等的）。 */
  const onDigestLoad = useCallback(
    (ev) => {
      const frame = ev && ev.currentTarget;
      if (!frame) return;
      let instId = '';
      digestInstRefs.current.forEach((refs, key) => {
        if (refs.frameRef && refs.frameRef.current === frame) instId = key;
      });
      if (!instId) return;
      const refs = instRefs(instId);
      let doc = null;
      try {
        doc = frame.contentDocument;
      } catch (e) {
        doc = null;
      }
      if (!doc) return;
      refs.doc = doc;
      /* 每次 srcdoc 替换都会换一个新 document，按 document 身份判重，避免重复挂监听。 */
      if (refs.docBound === doc) return;
      refs.docBound = doc;
      doc.addEventListener('click', (e) => {
        const el = e.target && e.target.closest ? e.target.closest('[data-mlp-open]') : null;
        if (!el) return;
        e.preventDefault();
        const art = el.closest('article');
        if (!art) return;
        openDigestItem(
          art.getAttribute('data-lecture'),
          art.getAttribute('data-block'),
          art.getAttribute('data-anchor'),
        );
      });
    },
    [digestInstRefs, instRefs, openDigestItem],
  );

  Object.assign(
    panel,
    panelKeys('usePanelDigest', PANEL_DIGEST_KEYS, {
      digestCacheRef,
      digestInstRefs,
      instRefs,
      digestFrameRefOf: (instId) => instRefs(instId).frameRef,
      digestBook,
      setDigestBook,
      digestBookSrc,
      setDigestBookSrc,
      digestBookBusy,
      setDigestBookBusy,
      digestBookError,
      setDigestBookError,
      digestBookShownMs,
      setDigestBookShownMs,
      digestBookToc,
      setDigestBookToc,
      digestLec,
      setDigestLec,
      activeInstId,
      digestQuery,
      lecQuery,
      readDigestToc,
      flushPendingJump,
      digestStreamComplete,
      contentGen,
      contentGenRef,
      probeContentGen,
      loadDigest,
      openDigestItem,
      onDigestLoad,
      jumpInDigest,
    }),
  );
}

/* ── 集合页签域（NX-04，§2.2 collection 域）──────────────────────────
 * 三种生命周期共用一条渲染管线：正文走 host 的 digest.renderCollection，与汇总同管线
 * （srcdoc 上屏），页内跳转复用既有 jump 消息，桥 19 条零新增（§4.1）。
 *   临时：collection.open 或面板入口直接开，savedId 为 null，只活在内存（§4.3 不落盘）；
 *   已保存定义：已保存列表里点开，选择集来自 sidecar collections 条目，重开重渲染；
 *   已保存实例：点保存后页签自己记着 savedId，重开同一 id 时重取一份最新内容。
 * 删定义只动 sidecar 与列表，打开中的实例与正文不受影响（§2.2 collection.remove）。 */
/* TK-22：usePanelCollections 追加的面板键清单（19 键，单点定义）+ 逐键语义与归属。
 * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
 *   collectionList — 已保存集合的列表
 *   setCollectionList — 写 collectionList
 *   collectionListError — 集合列表失败文案
 *   collectionListBusy — 集合列表加载中
 *   collectionModal — 集合列表弹层开关
 *   setCollectionModal — 写 collectionModal
 *   collectionSeqRef — 集合开/关序号（晚到回包按序号丢弃）
 *   collectionUndoRef — 删除撤销的快照句柄
 *   openCollectionTab — 开一个集合页签（按选择集现取现渲染）
 *   loadCollectionDoc — 集合页签正文取件（renderCollection）
 *   jumpInCollection — 集合目录点条目跳转
 *   loadCollectionList — 拉集合定义列表（sidecar 读）
 *   openCollectionModal — 打开已保存集合弹层
 *   closeCollectionModal — 关闭该弹层
 *   saveCollectionTab — 保存当前集合页签的选择集
 *   removeCollection — 删除集合定义（可撤销）
 *   undoCollectionRemove — 撤销上一次删除
 *   openSavedCollection — 按已保存定义重开实例
 *   closeCollectionTab — 关集合页签（撤销 Blob URL） */

const PANEL_COLLECTIONS_KEYS = [
  'collectionList',
  'setCollectionList',
  'collectionListError',
  'collectionListBusy',
  'collectionModal',
  'setCollectionModal',
  'collectionSeqRef',
  'collectionUndoRef',
  'openCollectionTab',
  'loadCollectionDoc',
  'jumpInCollection',
  'loadCollectionList',
  'openCollectionModal',
  'closeCollectionModal',
  'saveCollectionTab',
  'removeCollection',
  'undoCollectionRemove',
  'openSavedCollection',
  'closeCollectionTab',
];

function usePanelCollections(panel) {
  const {
    api,
    bridgeFor,
    bridgesRef,
    closeDoc,
    docActiveRef,
    docSeqRef,
    docTabsRef,
    pack,
    patchDoc,
    pushToast,
    setDocActive,
    setDocTabs,
    stateRef,
    theme,
  } = panel;

  /* 已保存列表（sidecar collections）：条目只在打开列表时取一次，删/存后刷新 */
  const [collectionList, setCollectionList] = useState(null);
  const [collectionListError, setCollectionListError] = useState('');
  const [collectionListBusy, setCollectionListBusy] = useState(false);
  /* 已保存列表 Modal 的开合 */
  const [collectionModal, setCollectionModal] = useState(false);
  /* 取数序号：连点两次「保存/打开」时只让最新一次落渲染 */
  const collectionSeqRef = useRef(0);
  /* 撤销栈只认最近一次删除：条目缓存以它为准，闭包实参过期时仍能还原 */
  const collectionUndoRef = useRef(null);

  const collectionItemsOf = (doc) => (doc && Array.isArray(doc.items) ? doc.items : []);

  /* 把一份集合文档的正文取回来：renderCollection → digestDocument → srcdoc。
   * 失败只落 error 到这一条页签，不弹全局错误面，其它页签照常。 */
  const loadCollectionDoc = useCallback(
    async (docId, items, title, opts) => {
      collectionSeqRef.current += 1;
      const seq = collectionSeqRef.current;
      patchDoc(docId, { loading: true, error: '' });
      try {
        const data = await api.call('renderCollection', items, title);
        if (seq !== collectionSeqRef.current) return null;
        const html = (data && data.html) || '';
        const groups = collectionTocGroupsOf(data && data.toc);
        patchDoc(docId, {
          loading: false,
          error: '',
          html,
          src: html ? digestDocument(html, stateRef.current.pack, stateRef.current.theme) : '',
          tocGroups: groups,
          count: Number(data && data.items) || groups.reduce((sum, g) => sum + g.items.length, 0),
          warnings: (data && data.warnings) || [],
          fetchedAt: Date.now(),
        });
        if (opts && opts.force) pushToast('集合已按最新内容重取', 'info');
        return data;
      } catch (err) {
        if (seq !== collectionSeqRef.current) return null;
        patchDoc(docId, { loading: false, error: errText(err) });
        return null;
      }
    },
    [api, patchDoc, pushToast],
  );

  /* 开一个集合页签。同 title 加同选择集的临时页签已经开着就激活，不重建；
   * 同一个已保存定义（savedId 相同）再点开也是激活并重取最新内容。
   * 返回 §2.2 collection.open 的输出形态（工具通道据此回话）。 */
  const openCollectionTab = useCallback(
    async (input) => {
      const args = input || {};
      const title = String(args.title || '').trim();
      const items = (Array.isArray(args.items) ? args.items : []).map((item) => ({
        lecture: String((item && item.lecture) || ''),
        blockId: String((item && item.blockId) || ''),
      }));
      const savedId = args.savedId ? String(args.savedId) : null;
      const key = title + '|' + items.map((item) => item.lecture + ':' + item.blockId).join(',');
      const same = docTabsRef.current.find(
        (doc) =>
          doc &&
          doc.kind === 'collection' &&
          (savedId ? doc.savedId === savedId : !doc.savedId && doc.collectionKey === key),
      );
      if (same) {
        docActiveRef.current = same.id;
        setDocActive(same.id);
        /* 已保存定义再点开：按定义重取最新内容（R5 只存选择集）；
         * 临时页签只是激活，文档已经在屏上，不再发一次 renderCollection。 */
        if (savedId) await loadCollectionDoc(same.id, collectionItemsOf(same), same.title, { force: true });
        return {
          tabId: same.id,
          title: same.title,
          count: Number(same.count) || collectionItemsOf(same).length,
          savedId: same.savedId || null,
          activated: true,
        };
      }
      docSeqRef.current += 1;
      const id = 'doc' + docSeqRef.current;
      const record = {
        id,
        kind: 'collection',
        title,
        items,
        source: args.source || null,
        savedId,
        collectionKey: key,
        ready: false,
        loading: true,
        error: '',
        html: '',
        src: '',
        tocGroups: [],
        count: items.length,
        warnings: [],
      };
      docTabsRef.current = docTabsRef.current.concat([record]);
      setDocTabs(docTabsRef.current);
      docActiveRef.current = id;
      setDocActive(id);
      await loadCollectionDoc(id, items, title, { force: false });
      return {
        tabId: id,
        title,
        count: Math.max(1, items.length),
        savedId,
        activated: true,
      };
    },
    [docActiveRef, docSeqRef, docTabsRef, loadCollectionDoc, setDocActive, setDocTabs],
  );

  /* 侧栏目录点一行：经既有 jump 消息在这份集合文档里滚到那条的锚点（§4.1 结果行跳转）。
   * 页签还没取到正文时按失败处理——锚点不在文档里，滚过去也没落点。 */
  const jumpInCollection = useCallback(
    async (docId, anchor) => {
      if (!docId || !anchor) return false;
      const bridge = bridgesRef.current.get(docId) || bridgeFor(docId);
      const reply = bridge ? await bridge.request('jump', { blockId: '', anchor }, 3000) : null;
      if (!reply || reply.ok === false || reply.found === false) {
        pushToast('集合文档里没找到这一节', 'error');
        return false;
      }
      return true;
    },
    [bridgeFor, bridgesRef, pushToast],
  );

  const loadCollectionList = useCallback(async () => {
    setCollectionListBusy(true);
    setCollectionListError('');
    try {
      const data = await api.call('collectionList', 0, 64);
      setCollectionList((data && data.items) || []);
    } catch (err) {
      setCollectionListError(errText(err));
    } finally {
      setCollectionListBusy(false);
    }
  }, [api]);

  const openCollectionModal = useCallback(() => {
    /* D-31：记录触发按钮（通常是集合侧栏的「已保存列表」），宿主 Modal 关闭后归还焦点。 */
    try {
      if (typeof document !== 'undefined' && panel.modalTriggerRef && panel.modalTriggerRef.current) {
        panel.modalTriggerRef.current.collection = document.activeElement || null;
      }
    } catch {
      /* 取不到活动元素不影响打开弹层 */
    }
    setCollectionModal(true);
    void loadCollectionList();
  }, [loadCollectionList]);
  const closeCollectionModal = useCallback(() => setCollectionModal(false), []);

  /* 保存本页签：走 collection.save 操作（事件与判重都由 host 那一条写路径负责）。
   * 不碰 legacy data.write——那条路写 collections 不产事件（D150 观察③）。 */
  const saveCollectionTab = useCallback(
    async (docId) => {
      const doc = docTabsRef.current.find((item) => item.id === docId);
      if (!doc || doc.kind !== 'collection') return null;
      const items = collectionItemsOf(doc);
      if (!items.length) {
        pushToast('这个页签没有可保存的题目', 'error');
        return null;
      }
      try {
        const saved = await api.call('collectionSave', doc.title, items, doc.source || undefined);
        const entry = (saved && saved.entry) || null;
        if (entry && entry.id) patchDoc(docId, { savedId: entry.id });
        pushToast(saved && saved.created === false ? '这条集合已经保存过' : '已保存到集合列表', 'success');
        if (collectionModal) void loadCollectionList();
        return saved;
      } catch (err) {
        pushToast('保存失败：' + errText(err), 'error');
        return null;
      }
    },
    [api, collectionModal, docTabsRef, loadCollectionList, patchDoc, pushToast],
  );

  /* 撤销删除：把最近一次删掉的定义写回 sidecar（data.undo 的 collections 栈），
   * 时间线上留一条 restore 事件，与错题/书签的撤销同一条路。 */
  const undoCollectionRemove = useCallback(async () => {
    try {
      await api.call('dataUndo', 'collections', 1);
      collectionUndoRef.current = null;
      pushToast('已撤销删除', 'success');
      void loadCollectionList();
    } catch (err) {
      pushToast('撤销失败：' + errText(err), 'error');
    }
  }, [api, loadCollectionList, pushToast]);

  const removeCollection = useCallback(
    async (entry) => {
      if (!entry || !entry.id) return;
      try {
        await api.call('collectionRemove', entry.id);
        collectionUndoRef.current = entry;
        pushToast('集合已删除', 'info', {
          action: { label: '撤销', onAction: () => undoCollectionRemove() },
        });
        void loadCollectionList();
      } catch (err) {
        pushToast('删除失败：' + errText(err), 'error');
      }
    },
    [api, loadCollectionList, pushToast, undoCollectionRemove],
  );

  /* 已保存列表里点一条：按定义重开实例（定义只存选择集，正文现取现渲染） */
  const openSavedCollection = useCallback(
    async (entry) => {
      if (!entry) return null;
      setCollectionModal(false);
      return openCollectionTab({
        title: entry.title,
        items: entry.items,
        source: entry.source || { op: 'collection.list', params: { id: entry.id } },
        savedId: entry.id,
      });
    },
    [openCollectionTab],
  );

  /* 关掉集合页签：与讲次页签同一个 closeDoc（桥/Blob/选区/iframe 一并释放），
   * 这里只补一步——最后一个集合页签关掉时把取数序号作废，迟到的回包不再写回已关的页签。 */
  const closeCollectionTab = useCallback(
    (docId) => {
      collectionSeqRef.current += 1;
      closeDoc(docId);
    },
    [closeDoc],
  );

  /* 切风格/明暗：集合文档与汇总同管线，按各自的桥下发（隐藏页签也同步） */
  useEffect(() => {
    const docs = (docTabsRef.current || []).filter((doc) => doc && doc.kind === 'collection');
    docs.forEach((doc) => {
      const bridge = bridgesRef.current.get(doc.id);
      if (!bridge) return;
      bridge.send('theme-sync', { theme: resolveTheme(theme) });
      bridge.send('pack-sync', { pack });
      syncFrameHostTokens(bridge);
    });
  }, [pack, theme, bridgesRef, docTabsRef]);

  Object.assign(
    panel,
    panelKeys('usePanelCollections', PANEL_COLLECTIONS_KEYS, {
      collectionList,
      setCollectionList,
      collectionListError,
      collectionListBusy,
      collectionModal,
      setCollectionModal,
      collectionSeqRef,
      collectionUndoRef,
      openCollectionTab,
      loadCollectionDoc,
      jumpInCollection,
      loadCollectionList,
      openCollectionModal,
      closeCollectionModal,
      saveCollectionTab,
      removeCollection,
      undoCollectionRemove,
      openSavedCollection,
      closeCollectionTab,
    }),
  );
}
