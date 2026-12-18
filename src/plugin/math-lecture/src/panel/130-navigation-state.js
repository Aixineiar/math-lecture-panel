/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* NX-05 统一查询的每屏行数（§3.4 R11：面板结果面首屏 200 行）与 query.unified limit 上界
 * （§2.3 limit maximum 500）。「加载更多」按 limit 扩容续取，见 usePanelNavigation.loadMoreQuery。 */
const QUERY_PAGE = 200;
const QUERY_PAGE_MAX = 500;
/* 结果面的导航头元信息：没有 AI 推送时为空标题 + user 来源（不挂 AI 徽章）。 */
const EMPTY_QUERY_META = Object.freeze({ title: '', origin: 'user', source: null });
/* TK-22：usePanelNavigation 追加的面板键清单（28 键，单点定义）+ 逐键语义与归属。
 * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
 *   querySeqRef — 查询请求序号（晚到回包丢弃）
 *   scrollRef — 正文滚动位置记忆（跨讲恢复）
 *   goLevel — 切侧栏目录层级（book / lecture）
 *   openDigestTab — 打开或切到题目汇总页签
 *   showLectureDigest — 把本讲切成本讲题目汇总
 *   backToLectureText — 从本讲汇总回到正文
 *   view — 视图判别式（导航头/页签行/面板面）
 *   backToCatalog — 汇总页返回总目录
 *   searchInLecture — 篇内搜索（桥 search）
 *   clearSearch — 清掉篇内命中高亮
 *   searchBusy — 篇内搜索在飞
 *   exitQuery — 退出查询结果面
 *   runQuery — 跨讲统一查询（query.unified）
 *   loadMoreQuery — 查询结果截断时的加载更多
 *   applyResultFace — 查询结果占侧栏的面切换
 *   openUnifiedRow — 查询结果行分派（跳块/开讲/展开/详情）
 *   switchSideView — 切侧栏视图
 *   pickTab — 切侧栏页签
 *   toggleLecturePop — 开合本讲下拉
 *   updatePopFilter — 更新下拉自己的筛选
 *   jumpFromLecturePop — 从下拉跳回正文
 *   gotoSearchHit — 定位第 i 处命中
 *   searchBarKeyNav — 命中条的键盘导航
 *   groupKeyNav — 组内方向键循环（页签/视图行共用）
 *   recognize — 目录识别（recognizeFolder）
 *   chapters — 索引章表（导航侧读）
 *   tocGroups — 讲内目录分组
 *   activeEntry — 活动讲次的索引条目 */

const PANEL_NAVIGATION_KEYS = [
  'querySeqRef',
  'scrollRef',
  'goLevel',
  'openDigestTab',
  'showLectureDigest',
  'backToLectureText',
  'view',
  'backToCatalog',
  'searchInLecture',
  'clearSearch',
  'searchBusy',
  'exitQuery',
  'runQuery',
  'loadMoreQuery',
  'applyResultFace',
  'openUnifiedRow',
  'switchSideView',
  'pickTab',
  'toggleLecturePop',
  'updatePopFilter',
  'jumpFromLecturePop',
  'gotoSearchHit',
  'searchBarKeyNav',
  'groupKeyNav',
  'recognize',
  'chapters',
  'tocGroups',
  'activeEntry',
];

function usePanelNavigation(panel) {
  const {
    activateDoc,
    activeKey,
    api,
    bridgeRef,
    digestMode,
    docActive,
    docActiveRef,
    docHadTabsRef,
    docSeqRef,
    docTabs,
    docTabsRef,
    exampleFilter,
    findText,
    folder,
    fullscreen,
    hasCapability,
    hostLayout,
    indexChapters,
    jumpToBlock,
    lecturePop,
    lectures,
    navLevel,
    openAndJump,
    openLecture,
    panelEventRef,
    paneRef,
    patchActive,
    patchDoc,
    pushToast,
    queryOn,
    queryResult,
    queryText,
    recognition,
    searchHits,
    searchIndex,
    setDocActive,
    setDocTabs,
    setFullscreen,
    setLecturePop,
    setNavLevel,
    setPopFilter,
    setQueryBusy,
    setQueryDetail,
    setQueryMeta,
    setQueryOn,
    setQueryResult,
    setRecogBusy,
    setRecognition,
    setSearchHits,
    setSearchIndex,
    setSideView,
    setTab,
    sideView,
    tab,
    tocItems,
    wrongbookFilter,
  } = panel;
  /* 跨讲查询取数序号守卫：与例题同口径，只让最新那次查询落渲染 */
  const querySeqRef = useRef(null);
  if (!querySeqRef.current) querySeqRef.current = createSeqGuard();
  /* 每讲目录与书面级各自的滚动位置 */
  const scrollRef = useRef({ book: 0 });

  /* 目录层级归活动页签所有（UX-11）：写层级 = 改活动页签记录里的 navLevel + 同步活动镜像 +
   * 写 LS.level 兜底值。全局镜像不再是唯一真相源，切页签时由 activateDoc 按记录恢复。 */
  const goLevel = useCallback(
    (level) => {
      const next = level === 'lecture' ? 'lecture' : 'book';
      const activeId = docActiveRef.current;
      if (activeId) patchDoc(activeId, { navLevel: next });
      setNavLevel(next);
      writeLS(LS.level, next);
    },
    [docActiveRef, patchDoc, setNavLevel],
  );

  /* 题目汇总页：正文区的一个页签，已经开着就切过去，不重复建。
   * 进来就停在汇总目录这一层（与讲次页 drill 到讲内目录同口径），
   * 从总目录档再点入口也回到汇总目录，不停在上一层。 */
  const openDigestTab = useCallback(() => {
    const open = docTabsRef.current.find((item) => item.kind === 'digest');
    if (open) {
      /* 再点入口回到汇总目录这一层：层级记在汇总页签自己身上（UX-11），不动讲次页签 */
      patchDoc(open.id, { navLevel: 'lecture' });
      activateDoc(open.id);
      setNavLevel('lecture');
      writeLS(LS.level, 'lecture');
      return;
    }
    docSeqRef.current += 1;
    const id = 'doc' + docSeqRef.current;
    /* 汇总页签自己记层级：进来停在汇总目录这一层（与讲次页 drill 到讲内目录同口径）。
     * 入口不再先 goLevel 动上一个讲次页签的层级——层级只属于活动页签（UX-11）。 */
    docTabsRef.current = docTabsRef.current.concat([
      { id, kind: 'digest', title: '题目汇总页', ready: true, navLevel: 'lecture' },
    ]);
    setDocTabs(docTabsRef.current);
    docActiveRef.current = id;
    setDocActive(id);
    setTab(TAB_DIGEST);
    setNavLevel('lecture');
    writeLS(LS.level, 'lecture');
  }, [activateDoc, setDocTabs, docActiveRef, setDocActive, setTab, setNavLevel, patchDoc]);

  /* 本讲题目汇总：不开新页签，把当前这一讲切到汇总那一面；返回就是切回正文。
   * 面叫 summary，页签 kind 才叫 digest——两个词各指一件事，读代码不必来回对照。 */
  const showLectureDigest = useCallback(() => {
    const doc = docTabsRef.current.find((item) => item.id === docActiveRef.current);
    if (!doc || doc.kind !== 'lecture') {
      pushToast('先打开一讲，再看本讲题目汇总', 'info');
      return;
    }
    patchDoc(doc.id, { view: 'summary' });
  }, [patchDoc, pushToast]);
  const backToLectureText = useCallback(() => {
    const doc = docTabsRef.current.find((item) => item.id === docActiveRef.current);
    if (doc && doc.kind === 'lecture') patchDoc(doc.id, { view: 'reader' });
  }, [patchDoc]);

  /* 页签写盘：开过哪些讲、哪个是活动页签。用户把页签全关了也照实记下来，下次不再恢复。
   * 映射只认 digest 与 lecture 两类（§4.3 LS 键表零新增）：集合页签留在内存，
   * 写进来就会被当成讲次页签，刷新后按讲次恢复出一个空页签。活动下标也要按过滤后的清单算，
   * 否则集合页签占着第 2 位时，讲次页签会被记成 activity=2 而恢复错位。 */
  useEffect(() => {
    const savable = savableDocTabs(docTabs);
    if (!savable.length) {
      if (docHadTabsRef.current) writeLS(LS.docTabs, JSON.stringify({ active: 0, tabs: [] }));
      return;
    }
    docHadTabsRef.current = true;
    const active = savable.findIndex((item) => item.id === docActive);
    try {
      writeLS(
        LS.docTabs,
        JSON.stringify({
          active: active < 0 ? 0 : active,
          tabs: savable.map((item) => ({
            kind: item.kind === 'digest' ? 'digest' : 'lecture',
            key: item.key || '',
            view: item.view === 'summary' ? 'summary' : 'reader',
            /* 每页签的目录层级随页签落盘：重开面板恢复多页签时各回各的层（UX-11）。
             * 旧记录没有该字段，读侧回落 book，不新增 LS 键。 */
            level: item.navLevel === 'lecture' ? 'lecture' : 'book',
          })),
        }),
      );
    } catch {
      /* 页签落盘失败：这一轮照常用，下次开面板退回空封面 */
    }
  }, [docTabs, docActive]);

  /* 把六变量组合收成一个判别式。它是既有状态的派生值（不是新状态变量），
   * 侧栏面、导航头、页签行、例题行开关、滚动槽名都从它取。 */
  const view = useMemo(
    () =>
      resolveView({
        queryOn,
        sideView,
        tab,
        navLevel,
        digestMode,
        activeKey,
      }),
    [queryOn, sideView, tab, navLevel, digestMode, activeKey],
  );

  /* 侧栏滚动槽：槽名由判别式给出——讲内目录按讲次记，其余按 kind+页签+视图记。
   * 切到没记过的视图 scrollTop 从 0 开始，别把 200 条例题的位置带进 3 条书签。 */
  useEffect(() => {
    const el = paneRef.current;
    const slot = view.slot;
    if (el) el.scrollTop = scrollRef.current[slot] || 0;
    return () => {
      if (el) scrollRef.current[slot] = el.scrollTop;
    };
  }, [view.slot]);

  /* 全屏时 Esc 退出；按钮是主要出口，键盘作为补充 */
  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        setFullscreen(false);
        writeLS(LS.fullscreen, '0');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  /* 真全屏也收起 DSH 自己的侧栏：ctx.layout.toggleSidebar 只有 toggle，
   * 进入切一次、退出切回一次；面板卸载时先还原，避免用户回到对话页发现侧栏没了。 */
  useEffect(() => {
    const layout = hostLayout();
    if (!layout) return undefined;
    if (fullscreen && !hostSidebarCollapsed) {
      try {
        layout.toggleSidebar();
        hostSidebarCollapsed = true;
      } catch {
        /* 布局服务异常：只做面板内全屏 */
      }
    } else if (!fullscreen && hostSidebarCollapsed) {
      try {
        layout.toggleSidebar();
      } catch {
        /* 布局服务异常：这次没收起侧栏，无需还原 */
      }
      hostSidebarCollapsed = false;
    }
    return undefined;
  }, [fullscreen]);

  useEffect(
    () => () => {
      const layout = hostLayout();
      if (hostSidebarCollapsed && layout) {
        try {
          layout.toggleSidebar();
        } catch {
          /* 面板卸载时还原失败：侧栏状态已置回，不阻塞卸载 */
        }
        hostSidebarCollapsed = false;
      }
    },
    [],
  );

  /* 侧栏 / 全屏 / 单条工具栏：切换即写盘，重载后原样恢复（useLayoutState 内实现） */

  /* 汇总页的「返回总目录」只在页内回书面级层级，与讲次页的「返回总目录」同口径——
   * 只改 navLevel，侧栏换总目录，正文区与活动页签都不动（不激活最近一讲的正文页签，
   * 否则用户点一次就离开了汇总页）。 */
  const backToCatalog = useCallback(() => {
    goLevel('book');
  }, [goLevel]);

  /* 篇内搜索：命中在 iframe 内高亮，命中块清单由正文回包（hits[].count/snippets）。
   * 关键词来自「阅读」组自己的输入框（findText），与侧栏「查询」那个跨讲检索框分开。
   * total 是命中块数，不是「处」：两样分开报。空查询要真的把正文高亮拆掉。
   *
   * UX-6（用户实测：连点「查询本篇」每次弹一条 Toast 停不下来；空框点击也每次弹
   * 「已清除本篇搜索高亮」；同词重复查还会把阅读位置反复拽回第一处命中）：
   *   ① 空查询只有在真有高亮/命中时才发清除并提示一次，否则静默 no-op；
   *   ② 同词且结果仍有效时整体短路——不请求、不重置序号、不重新跳、不弹；
   *   ③ 只有词变了才重查；请求在飞时再来点击直接丢弃（连点/连按回车只放一次）；
   *   ④ 按钮据此进入 disabled/busy 态（searchBusy 由 composition 消费）。 */
  const searchDoneRef = useRef({ text: '', hits: [] });
  const searchBusyRef = useRef(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const searchInLecture = useCallback(async () => {
    const bridge = bridgeRef.current;
    /* 正文没声明 search 能力时按钮已置灰，这里再挡一次——回车与旧的入口都走这条路，
     * 免得用户看不到按钮状态时又吃一条「没有回包」的超时错。 */
    if (!hasCapability('search')) {
      pushToast('本篇搜索不可用：当前正文没有声明 search 能力', 'error');
      return;
    }
    if (searchBusyRef.current) return;
    const text = findText.trim();
    const done = searchDoneRef.current;
    const docId = docActiveRef.current;
    if (!text) {
      /* 没有在屏高亮就直接当没点：不发请求、不弹提示 */
      const hasHighlight = !!(searchHits && searchHits.length) || !!(done && done.hits && done.hits.length);
      if (!hasHighlight) return;
      searchBusyRef.current = true;
      setSearchBusy(true);
      try {
        await bridge.request('search', { query: '', limit: 1 }, 2000);
      } finally {
        searchBusyRef.current = false;
        setSearchBusy(false);
      }
      searchDoneRef.current = { docId: '', text: '', hits: [] };
      setSearchHits([]);
      setSearchIndex(0);
      pushToast('已清除本篇搜索高亮', 'info');
      return;
    }
    /* 同词重复点：仅当仍是同一页签、同一份命中结果还在屏上才短路（不重查、不重置 index、
     * 不把位置拽回第一处）。S-05：activateDoc 切页签会清空 searchHits 并给旧页签发清高亮，
     * 所以 done 必须绑定 docId 且命中数组仍就是当前 searchHits——否则切到别的讲或切回本讲
     * 都会被早退成静默 no-op。 */
    if (done.docId === docId && done.text === text && done.hits.length && searchHits === done.hits) return;
    searchBusyRef.current = true;
    setSearchBusy(true);
    let res = null;
    try {
      res = await bridge.request('search', { query: text, limit: 200 }, 4000);
    } finally {
      searchBusyRef.current = false;
      setSearchBusy(false);
    }
    if (!res) {
      pushToast('本篇搜索没有回包，先在左侧讲次里打开一讲', 'error');
      return;
    }
    if (res.ok === false) {
      pushToast('本篇搜索失败：' + (res.error || '正文返回 ok:false'), 'error');
      return;
    }
    const hits = Array.isArray(res.hits) ? res.hits : [];
    const blockCount = hits.length;
    const spotCount = hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0);
    searchDoneRef.current = { docId, text, hits };
    setSearchHits(hits);
    setSearchIndex(0);
    if (!blockCount) {
      pushToast('本篇没有命中「' + text + '」', 'error');
      return;
    }
    pushToast('本篇命中 ' + blockCount + ' 块 / ' + spotCount + ' 处', 'info');
    const first = hits[0];
    if (first) {
      patchActive({ anchor: first.anchor || '' });
      jumpToBlock(first.blockId, first.anchor);
    }
  }, [findText, jumpToBlock, patchActive, hasCapability, pushToast, searchHits]);

  /* 清除命中：正文拆高亮，面板两份状态一起清（B7）。这是显式动作（导航条上的「清除」），
   * 所以保留一次确认提示；没有命中时同样静默。 */
  const clearSearch = useCallback(async () => {
    if (!searchHits.length && !searchDoneRef.current.hits.length) return;
    await bridgeRef.current.request('search', { query: '', limit: 1 }, 2000);
    searchDoneRef.current = { docId: '', text: '', hits: [] };
    setSearchHits([]);
    setSearchIndex(0);
    pushToast('已清除本篇搜索高亮', 'info');
  }, [searchHits]);

  /* 查询是临时态。视图按钮、页签按钮与「×」共用这一个退出动作，
   * 免得三条入口语义不一致（点视图/页签要真的离开查询面）。 */
  /* NX-05：结果面多了两块临时内容——AI 徽章/标题（queryMeta）与行详情（queryDetail：
   * 已删事件快照、标签目标列表）。它们都跟着查询态一起清，关闭叉回原视图时不留残影。 */
  const exitQuery = useCallback(() => {
    setQueryOn(false);
    setQueryResult(null);
    setQueryMeta(EMPTY_QUERY_META);
    setQueryDetail(null);
  }, []);

  /* 统一查询（§2.3）：结果铺在侧栏目录的位置（不换页签、不占正文），导航头给「查询」+ 关闭叉。
   * 与 loadExamples 同口径的序号守卫——连续两次查询只让最新那次落渲染。 */
  const runQuery = useCallback(async () => {
    const text = queryText.trim();
    if (!text) {
      exitQuery();
      setQueryBusy(false);
      return;
    }
    const seq = querySeqRef.current.next();
    setQueryOn(true);
    setQueryBusy(true);
    setQueryResult(null);
    setQueryDetail(null);
    setQueryMeta({ title: '查询：' + text, origin: 'user', source: { text } });
    try {
      const result = await api.call('queryUnified', text, undefined, QUERY_PAGE);
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult(result || null);
    } catch (err) {
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult({ error: errText(err) });
    } finally {
      if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
    }
  }, [queryText, exitQuery]);

  /* 「加载更多」：query.unified 没有 offset 入参（§2.3），续取只能把 limit 放大再取一次，
   * 上限 500（§2.3 limit 上界）。回包的 nextOffset 是「已交付行数」的信息性口径，面板不按它续取
   * （D158 O2：offset 续取登记残留，加 offset 属 §2.3 契约变更）。已到上限或没截断就不再发请求。 */
  const loadMoreQuery = useCallback(async () => {
    const text = queryText.trim();
    const shown = Number(queryResult && queryResult.total) || 0;
    const limit = Math.min(QUERY_PAGE_MAX, Math.max(QUERY_PAGE, shown) + QUERY_PAGE);
    if (!text || limit <= Math.max(QUERY_PAGE, shown)) return;
    const seq = querySeqRef.current.next();
    setQueryBusy(true);
    try {
      const result = await api.call('queryUnified', text, undefined, limit);
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult(result || null);
    } catch (err) {
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult({ error: errText(err) });
    } finally {
      if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
    }
  }, [queryText, queryResult]);

  /* 行详情：已删条目的时间线行只读展示事件快照（timeline.get 按 entryId 取），不跳正文——
   * 那条题可能已经不在了（§5.2 NX-05 四）。 */
  const openEventDetail = useCallback(
    async (entryId) => {
      if (!entryId) return;
      try {
        const detail = await api.call('timelineGet', undefined, entryId, 'remove');
        const event = detail && detail.event ? detail.event : null;
        if (!event) {
          pushToast('这条事件的详情已经查不到了', 'error');
          return;
        }
        setQueryDetail({ kind: 'event', event });
      } catch (err) {
        pushToast('事件详情读取失败：' + errText(err), 'error');
      }
    },
    [pushToast],
  );

  /* 标签行展开：行内只有 targetCount，targets 由 query.tags 另取（§3.3）。
   * tags 的管理能力还没落地时宿主回 capability-unsupported，这里按失败提示，不编造目标。 */
  const expandTagTargets = useCallback(
    async (name) => {
      if (!name) return;
      try {
        const page = await api.call('queryTags', name, undefined, 0, QUERY_PAGE);
        const items = (page && Array.isArray(page.items) ? page.items : []).map((item) => ({
          lecture: (item && item.lecture) || '',
          blockId: (item && item.blockId) || '',
          label: (item && (item.label || item.blockId)) || '',
          breadcrumb: unifiedBreadcrumbOf(item),
        }));
        setQueryDetail({ kind: 'tag', name, items });
      } catch (err) {
        pushToast('标签目标暂不可用：' + errText(err), 'error');
      }
    },
    [pushToast],
  );

  /* 结果行点击（需求⑥的行形态表）：跳块 / 开讲次并 drill 到讲内目录 / 展开标签 / 开事件详情。 */
  const openUnifiedRow = useCallback(
    (action) => {
      if (!action) return;
      if (action.kind === 'jump') {
        setQueryDetail(null);
        openAndJump(action.lecture, action.blockId, action.anchor);
      } else if (action.kind === 'lecture') {
        const entry = (lectures || []).find((item) => item.key === action.lecture);
        if (!entry) return;
        setQueryDetail(null);
        openLecture(entry, false);
        goLevel('lecture');
      } else if (action.kind === 'event') {
        openEventDetail(action.entryId);
      } else if (action.kind === 'tag') {
        expandTagTargets(action.name);
      }
    },
    [expandTagTargets, openEventDetail, openLecture, lectures],
  );

  /* ui.result（§2.5）：AI 推一份 nxRow 列表进同一个结果面。origin:'ai' 时导航头挂 AI 徽章；
   * 关闭叉沿用 exitQuery 回原视图；结果面不落 LS（刷新即清）；rows 超 200 拒。
   * 先把在飞查询的序号推进一格：AI 结果后到时，早先发出的用户查询即使晚回也不覆盖它。 */
  const applyResultFace = useCallback((payload) => {
    const args = payload || {};
    const rows = Array.isArray(args.rows) ? args.rows : [];
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) throw new OperationError('bad-request', 'ui.result requires a title');
    if (rows.length > QUERY_PAGE)
      throw new OperationError('quota-exceeded', `ui.result rows must not exceed ${QUERY_PAGE}`, {
        rows: rows.length,
        limit: QUERY_PAGE,
      });
    const origin = args.origin === 'user' ? 'user' : 'ai';
    const groups = unifiedGroupsOfRows(rows);
    querySeqRef.current.next();
    setQueryOn(true);
    setQueryBusy(false);
    setQueryDetail(null);
    setQueryMeta({ title, origin, source: args.source || null });
    setQueryResult({
      text: title,
      groups,
      total: rows.length,
      truncated: false,
      origin,
      stats: { branches: groups.map((group) => ({ type: group.type, count: group.items.length })) },
    });
    return { shown: true, count: rows.length };
  }, []);

  /* 查询是临时态：点视图即退出（与「×」同语义）；落盘只写白名单内的值，
   * 读侧用同一个 isSideView。UX-7 删掉侧栏「搜索」视图后，isSideView 本身就能挡掉那个 id
   * （盘上旧值 'search' 在初始化时已回落 'toc'），这里不再需要按命中数单独设卫。 */
  const switchSideView = useCallback(
    (next) => {
      if (!isSideView(next)) return;
      exitQuery();
      setSideView(next);
      writeLS(LS.sideView, next);
    },
    [exitQuery],
  );

  /* 页签是临时态的另一半——查询结果占着侧栏时点页签，先退出查询再切页签。
   * 工具栏的页签组、键盘导航与键盘 Home/End 共用这一份。 */
  const pickTab = useCallback(
    (id) => {
      exitQuery();
      setTab(id);
      if (sideView !== 'toc') switchSideView('toc');
    },
    [exitQuery, sideView, switchSideView],
  );

  /* 本讲例题 / 本讲错题 / 本讲标记 三个下拉共用一套开关：同一个按钮再点一次收起。
   * 讲次锁在当前这一讲，难度/掌握沿用页签列表上次的选择，但这份筛选只进内存（popFilter），
   * 不回写 LS——下拉是浏览动作，写进 example-filter/wrongbook-filter 会让切页签后的列表只剩
   * 一讲、重载还是那一讲，用户会以为数据丢了。 */
  const toggleLecturePop = useCallback(
    (kind) => {
      if (lecturePop === kind) {
        setLecturePop(null);
        return;
      }
      if (!activeKey) {
        pushToast('先打开一讲，再看本讲的例题、错题与标记', 'info');
        return;
      }
      if (kind === 'examples') {
        setPopFilter({ lecture: activeKey, difficulty: exampleFilter.difficulty, mastered: '' });
      } else if (kind === 'wrongbook') {
        setPopFilter({
          lecture: activeKey,
          difficulty: wrongbookFilter.difficulty,
          mastered: wrongbookFilter.mastered,
        });
      } else if (kind === 'marks') {
        panel.loadMarks();
      }
      setLecturePop(kind);
    },
    [lecturePop, activeKey, exampleFilter, wrongbookFilter, panel.loadMarks, pushToast],
  );

  /* 下拉内换筛选只改内存，落盘仍是页签列表那一份*/
  const updatePopFilter = useCallback((patch) => {
    setPopFilter((prev) => Object.assign({}, prev, patch));
  }, []);

  /* 下拉里点一道题：先收起下拉再跳正文，免得浮层挡住要看的那一块 */
  const jumpFromLecturePop = useCallback(
    (lectureKey, blockId, anchor) => {
      setLecturePop(null);
      openAndJump(lectureKey, blockId, anchor);
    },
    [openAndJump],
  );

  /* 下拉的关法：再点按钮、按 Esc、点下拉外面。正文里的 pointerdown/Escape 由桥
   * panel-event 上报（task-18），这里只在弹层打开期间装回调和卸载时清掉。
   * 外部点击走 bindOutsideDismiss 这一条统一路径（UX-5）：pointerdown 捕获、composedPath 判内外、
   * 多弹层互斥、Esc 收最上层；本处不再自己挂 mousedown，免得两套判定各关一半。 */
  useEffect(() => {
    if (!lecturePop) return undefined;
    const onPanelEvent = (payload) => {
      const name = payload && payload.name;
      if (name === 'pointerdown' || name === 'escape') setLecturePop(null);
    };
    panel.panelEventRef = panelEventRef;
    panelEventRef.current = onPanelEvent;
    const unbind = bindOutsideDismiss({
      /* 触发器所在的 .mlp-lecp 与弹层 .mlp-lecpop 都算「里面」：点触发器交给按钮自己的 toggle，
       * 免得先关后开闪一下 */
      within: ['.mlp-lecp', '.mlp-lecpop'],
      onClose: () => setLecturePop(null),
    });
    return () => {
      panelEventRef.current = null;
      unbind();
    };
  }, [lecturePop, panelEventRef]);

  /* 搜索命中：上一处 / 下一处；导航后由正文自己把视野带到命中处。
   * UX-7：侧栏命中列表删掉后，这里不再去找 .mlp-hitrow 行搬焦点（那行已不存在），
   * 命中位置只由命中条的计数（第 N 处）与正文高亮表示。 */
  const gotoSearchHit = useCallback(
    (index) => {
      if (!searchHits.length) return;
      const next = Math.max(0, Math.min(searchHits.length - 1, index));
      setSearchIndex(next);
      const hit = searchHits[next];
      if (!hit) return;
      if (hit.anchor) patchActive({ anchor: hit.anchor });
      jumpToBlock(hit.blockId, hit.anchor);
    },
    [searchHits, jumpToBlock, patchActive],
  );

  /* 搜索命中键盘遍历：方向键/ Home / End 在命中块间移动，焦点与落点随当前命中 */
  const searchBarKeyNav = useCallback(
    (e) => {
      if (!searchHits.length) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        gotoSearchHit(searchIndex + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        gotoSearchHit(searchIndex - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        gotoSearchHit(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        gotoSearchHit(searchHits.length - 1);
      }
    },
    [searchHits, searchIndex, gotoSearchHit],
  );

  /* 页签/视图组键盘导航：方向键循环、Home 首项、End 末项，选中后焦点跟随目标项 */
  const groupKeyNav = useCallback((items, activeId, onSelect, e) => {
    const ids = items.map((i) => i.id);
    const idx = ids.indexOf(activeId);
    let next = null;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % ids.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = idx <= 0 ? ids.length - 1 : idx - 1;
    if (next == null) return;
    e.preventDefault();
    onSelect(ids[next]);
    const group = e.currentTarget;
    const target = group && group.children ? group.children[next] : null;
    if (target && typeof target.focus === 'function') target.focus();
  }, []);

  /* 识别报告：真实字段是 {dir, lectures, ignored, chapters, error?}，没有 matched；
   * 路径无效时 recognizeFolder 不抛错，只回 error:'directory-not-found'。 */
  const recognize = useCallback(async () => {
    setRecogBusy(true);
    try {
      writeLS(LS.dir, folder);
      const report = await api.recognizeFolder(folder);
      /* D-27：输入框非空＝用户指定的 LS 覆盖来源；留空＝交 host 回退 config。
       * host 对空目录与 config 目录都回 directory-not-found，要按输入与 report.dir 区分
       *「未配置」与「配置目录无效」，再写进同一份带 source/effectiveDir 的报告。 */
      const override = String(folder || '').trim();
      const source = override
        ? 'ls'
        : report && report.error === 'directory-not-found' && !(report.dir && String(report.dir).trim())
          ? 'none'
          : 'config';
      const stamped = report ? recognitionWithSource(report, source, report.dir || override) : null;
      setRecognition(stamped);
      if (!report) {
        pushToast('识别失败：Host 没有返回报告', 'error');
        return;
      }
      if (report.error) {
        pushToast(recognitionFailureToastOf(stamped, folder), 'error');
        return;
      }
      const lectureCount = (report.lectures || []).length;
      const ignoredCount = (report.ignored || []).length;
      const chapterCount = (report.chapters || []).length;
      pushToast(
        '识别完成：' +
          lectureCount +
          ' 讲 / ' +
          chapterCount +
          ' 章' +
          (ignoredCount ? ' · 忽略 ' + ignoredCount + ' 个非讲义文件' : ''),
        'success',
      );
    } catch (err) {
      pushToast('识别失败：' + errText(err), 'error');
    } finally {
      setRecogBusy(false);
    }
  }, [folder]);

  /* 章分组由索引章表驱动（缺章表时退识别报告的章表），章序与章名都取宿主值。
   * 讲次的 chapterId 为空、或落在章表之外（源目录新增章、映射没识别出来）时归「未分章」
   * 兜底组排末尾——按白名单过滤会让这些讲在总目录里整讲消失，而例题/查询/进度视图
   * 仍能打开它，用户看到的是「这讲丢了」。 */
  const chapters = useMemo(() => {
    const declared =
      indexChapters && indexChapters.length ? indexChapters : (recognition && recognition.chapters) || [];
    const groups = new Map();
    declared.forEach((c) => {
      if (c && c.id && !groups.has(c.id)) groups.set(c.id, { id: c.id, title: c.title || c.id, items: [] });
    });
    const rest = { id: 'ch0', title: '未分章', items: [] };
    (lectures || []).forEach((l) => {
      const hit = l && l.chapterId ? groups.get(l.chapterId) : null;
      if (hit) hit.items.push(l);
      else rest.items.push(l);
    });
    const list = Array.from(groups.values()).filter((g) => g.items.length);
    if (rest.items.length) list.push(rest);
    return list;
  }, [lectures, indexChapters, recognition]);

  /* 讲内目录分组：一级条目（节）带头，其后的子条目归入该组；组间留白、组内紧排 */
  const tocGroups = useMemo(() => {
    const groups = [];
    (tocItems || []).forEach((item) => {
      if (!groups.length || item.level === 1) {
        groups.push({ key: item.anchor, head: item, rows: [] });
      } else {
        groups[groups.length - 1].rows.push(item);
      }
    });
    return groups;
  }, [tocItems]);

  const activeEntry = (lectures || []).find((l) => l.key === activeKey) || null;
  Object.assign(
    panel,
    panelKeys('usePanelNavigation', PANEL_NAVIGATION_KEYS, {
      querySeqRef,
      scrollRef,
      goLevel,
      openDigestTab,
      showLectureDigest,
      backToLectureText,
      view,
      backToCatalog,
      searchInLecture,
      clearSearch,
      searchBusy,
      exitQuery,
      runQuery,
      loadMoreQuery,
      applyResultFace,
      openUnifiedRow,
      switchSideView,
      pickTab,
      toggleLecturePop,
      updatePopFilter,
      jumpFromLecturePop,
      gotoSearchHit,
      searchBarKeyNav,
      groupKeyNav,
      recognize,
      chapters,
      tocGroups,
      activeEntry,
    }),
  );
}
