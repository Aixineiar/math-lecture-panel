/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── TK-21：组合层 = 五个域壳 + 面板级接缝 ───────────────────────────────────
 * 本片只留三件事：① usePanelComposition 把面板对象分发给五个壳（壳在 panel/142-146 源片里，
 * 各自持有本域的 props 计算与渲染体）；② 面板级的两处 hook（正文帧 ref 缓存、弹层外部点击 effect）；
 * ③ 面板对象字面量与键契约文档。各域的渲染体不再回卷到本片，改一处不用读一千八百行。
 * 壳与壳之间不互读状态：每个壳只按自己的 PANEL_*_PROPS 清单从 panel 取键（见 141-panel-shell-shared.js）。 */

/* ── 面板状态契约（TK-22）──────────────────────────────────────────
 * 运行时键集合基线 292 = 字面量 161（本片 const panel）+ 六个 hook 追加 144（各自导出的
 * PANEL_*_KEYS 清单）+ 1 处直接赋值 stateReportRef − 14 处重写（字面量与 hook 同名的 14 键）。
 * （卡片口径写 291：其「143 追加」把 digestFrameRefOf 漏算了——它在 assign 块里是
 * `digestFrameRefOf: (id) => …` 的 key: value 行，不按简写行统计；当前树实测 292，以树为准。）
 * 归属标记：〔字〕本片字面量；〔读〕usePanelReader；〔汇〕usePanelDigest；〔集〕usePanelCollections；
 *          〔学〕usePanelLearning；〔航〕usePanelNavigation；〔A〕usePanelAiOperations；〔直〕直接赋值。
 * 执行层：tests/client/tk022-panel-key-contract.test.mjs 用 Object.keys(panel).sort() 与
 * 「字面量 + 六份清单」合并总表逐项相等来挡字段错位（只比长度挡不住）；六个 hook 的
 * Object.assign(panel, panelKeys(…)) 在运行时先自检清单与实参对象键集合相等（141-panel-shell-shared.js）。
 *
 * 字面量 161 键（归属〔字〕，语义逐键写在下面；带「写」的是同名状态的 setter）：
 *   lectures            讲次索引（host listLectures 回传，含 title/outputFile/blockCount）
 *   setLectures         写 lectures
 *   indexChapters       索引里的章表（总目录章分组由它驱动）
 *   setIndexChapters    写 indexChapters
 *   recognition         目录识别报告（lectures/ignored/chapters/error）
 *   setRecognition      写 recognition
 *   loadError           讲次索引加载失败文案（总目录空态用）
 *   setLoadError        写 loadError
 *   activeKey           当前讲次键（LS 持久化）
 *   setActiveKey        写 activeKey
 *   tab                 侧栏页签：toc / examples / digest / wrongbook
 *   setTab              写 tab
 *   pack                正文风格：lecture-paper / host（LS 持久化）
 *   setPack             写 pack
 *   theme               正文明暗：light / dark（初始化即 resolveTheme 归一）
 *   setTheme            写 theme
 *   queryText           侧栏跨讲检索框的关键词
 *   setQueryText        写 queryText
 *   findText            篇内搜索框的关键词（只在「阅读」组用）
 *   setFindText         写 findText
 *   queryOn             跨讲查询结果是否占着侧栏
 *   setQueryOn          写 queryOn
 *   queryResult         query.unified 的结果面（树 + 统计）
 *   setQueryResult      写 queryResult
 *   queryBusy           查询在飞的忙态（按钮置灰 + 结果面「查询中…」）
 *   setQueryBusy        写 queryBusy
 *   queryMeta           导航头的查询标题与来源（origin:'ai' 挂 AI 徽章）
 *   setQueryMeta        写 queryMeta
 *   queryDetail         结果面的行详情（已删事件快照、标签目标）
 *   setQueryDetail      写 queryDetail
 *   examples            例题条目列表
 *   setExamples         写 examples
 *   wrongbook           错题概览（summary：计数与到期数）
 *   setWrongbook        写 wrongbook
 *   folder              讲义原始文件夹（识别入口的覆盖值，LS 持久化）
 *   setFolder           写 folder
 *   toasts              Toast 队列（success/info 自动消除，error 手动关）
 *   pushToast           入队一条 Toast
 *   dismissToast        关掉一条 Toast
 *   sidebarOpen         侧栏是否展开（LS 持久化，全屏时也要同步宿主侧栏）
 *   fullscreen          面板内全屏标记（LS 持久化）
 *   bars                四条工具栏的折叠标记（query/tabs/reader/status，LS 持久化）
 *   toggleSidebar       开合侧栏（并通知宿主 layout）
 *   toggleFullscreen    切全屏（并同步宿主侧栏）
 *   toggleBar           折叠/展开一条工具栏
 *   isBarCollapsed      某条工具栏是否收起（全屏时四条一律收起）
 *   setFullscreen       直接写全屏态（Esc 退出路径）
 *   navLevel            侧栏目录层级：book（总目录）/ lecture（讲内目录）
 *   setNavLevel         写 navLevel
 *   tocItems            讲内目录条目（正文单文件自带的 .mlp-sidebar）
 *   setTocItems         写 tocItems
 *   tocReady            讲内目录是否就绪
 *   setTocReady         写 tocReady
 *   katexCss            讲内目录公式用的 KaTeX 样式串（卸载即移除）
 *   setKatexCss         写 katexCss
 *   showExamples        讲内目录是否显示例题行（LS 持久化）
 *   setShowExamples     写 showExamples
 *   digestFilter        汇总筛选（scope/lecture/difficulty，JSON 持久化）
 *   updateDigestFilter  更新汇总筛选（持久化写入与状态同点）
 *   digestBook          全书汇总实例的文档条目
 *   setDigestBook       写 digestBook
 *   digestBookSrc       全书汇总的 srcdoc
 *   setDigestBookSrc    写 digestBookSrc
 *   digestBookBusy      全书汇总的分片进度
 *   setDigestBookBusy   写 digestBookBusy
 *   digestBookError     全书汇总的失败文案
 *   setDigestBookError  写 digestBookError
 *   digestBookShownMs   全书汇总的首屏耗时（ms）
 *   setDigestBookShownMs 写 digestBookShownMs
 *   digestBookToc       全书汇总的目录组
 *   setDigestBookToc    写 digestBookToc
 *   digestLec           讲次级汇总实例表：key → { entry, src, busy, error, shownMs, toc }
 *   setDigestLec        写 digestLec
 *   exampleFilter       例题筛选（讲次/难度，JSON 持久化）
 *   updateExampleFilter 更新例题筛选
 *   examplesLoading     例题列表加载中
 *   setExamplesLoading  写 examplesLoading
 *   exampleLimit        例题列表已铺的行数（「加载更多」往上加）
 *   setExampleLimit     写 exampleLimit
 *   wrongbookIds        已收录错题的 id 集合（例题行上标「已收录」）
 *   setWrongbookIds     写 wrongbookIds
 *   searchHits          篇内搜索命中块清单
 *   setSearchHits       写 searchHits
 *   searchIndex         篇内搜索当前第几处命中
 *   setSearchIndex      写 searchIndex
 *   sideView            侧栏视图：toc/bookmarks/marks/progress/recognition（LS 持久化，非法值回落 toc）
 *   setSideView         写 sideView
 *   bookmarkEntries     书签条目列表
 *   setBookmarkEntries  写 bookmarkEntries
 *   bookmarkError       书签列表失败文案
 *   setBookmarkError    写 bookmarkError
 *   bookmarkLoading     书签列表加载中
 *   setBookmarkLoading  写 bookmarkLoading
 *   bookmarkFilter      书签筛选（讲次 + 关键字）
 *   setBookmarkFilter   写 bookmarkFilter
 *   markEntries         标记条目列表
 *   setMarkEntries      写 markEntries
 *   markError           标记列表失败文案
 *   setMarkError        写 markError
 *   markLoading         标记列表加载中
 *   setMarkLoading      写 markLoading
 *   markFilter          标记筛选（讲次 + 颜色 + 关键字）
 *   setMarkFilter       写 markFilter
 *   progressData        进度与续读数据
 *   setProgressData     写 progressData
 *   progressError       进度读盘失败文案
 *   setProgressError    写 progressError
 *   recogBusy           目录识别在飞
 *   setRecogBusy        写 recogBusy
 *   wrongbookEntries    错题完整条目（列表要 mastered/note）
 *   setWrongbookEntries 写 wrongbookEntries
 *   wrongbookEntriesError 错题条目读盘失败文案
 *   setWrongbookEntriesError 写 wrongbookEntriesError
 *   wrongbookFilter     错题筛选（讲次/难度/掌握态，JSON 持久化）
 *   updateWrongbookFilter 更新错题筛选
 *   bookmarkDraft       书签备注弹层的草稿 { id?, lecture, blockId, anchor, title, note }
 *   setBookmarkDraft    写 bookmarkDraft（null 即关弹层）
 *   bookmarkSaving      书签保存中（按钮置灰）
 *   setBookmarkSaving   写 bookmarkSaving
 *   noteEdit            行内改备注的编辑态 { kind, id, value }
 *   setNoteEdit         写 noteEdit
 *   redoItem            错题重做遮罩的当前条目 { entry }
 *   setRedoItem         写 redoItem
 *   lecturePop          本讲下拉的打开态：null / examples / wrongbook / marks
 *   setLecturePop       写 lecturePop
 *   popFilter           本讲下拉自己的筛选（与页签列表的持久筛选互不写）
 *   setPopFilter        写 popFilter
 *   dueAll              到期队列是否放开全量（默认铺 30 道）
 *   setDueAll           写 dueAll
 *   tocCacheRef         讲内目录缓存：讲 key → 已抽好的目录（第二次进入零 RPC、零解析）
 *   docTabs             正文页签表（讲次 / 汇总 / 集合，LS 持久化）
 *   setDocTabs          写 docTabs
 *   docActive           活动页签 id
 *   setDocActive        写 docActive
 *   bridgeRef           活动正文帧的桥（jump/search/select 等消息的发送点）
 *   frameMapRef         页签 id → iframe 节点（桥按节点取窗口）
 *   bridgesRef          iframe 节点 → 桥的登记表（主题/风格同步逐桥发）
 *   handlersRef         桥收包的处理表（按消息类型分派）
 *   docTabsRef          渲染期可见的页签表引用（effect/回调读最新值）
 *   docActiveRef        渲染期可见的活动页签引用
 *   docSeqRef           页签开/关序号（晚到的取件回包按序号丢弃）
 *   docHadTabsRef       是否开过页签（首帧恢复与空态判据）
 *   selCleanupRef       选区清理句柄
 *   posRef              当前正文位置（blockId/anchor/scrollRatio）
 *   docPosRef           页签 id → 各自的位置记录（切页签往返不串）
 *   selRef              当前选区（blockId/quote/prefix/suffix）
 *   activeDoc           活动页签对象（kind/url/title/ready…）
 *   ready               活动正文是否就绪
 *   blocks              活动正文的块清单
 *   activeAnchor        活动正文当前锚点
 *   capabilities        活动正文声明的能力清单（search/select/mark…）
 *   bridgeFor           按页签 id 取桥
 *   activeFrame         活动正文帧节点
 *   progressStatus      进度写盘状态（失败时状态栏补一句）
 *   setProgressSaveFailed 记进度写盘失败
 *   patchDoc            按 id 局部改一个页签
 *   patchActive         局部改活动页签
 *   activateDoc         切活动页签（并按讲恢复目录/位置）
 *   closeDoc            关页签（撤销 Blob URL、清缓存与桥）
 *   api                 宿主 remote 投影（listLectures/readLectureFile/query…）
 *   hostLayout          宿主布局服务（取不到时只做面板内全屏）
 *   stateReportRef      面板状态上报函数（usePanelAiOperations 的 reportState 直接赋值，不经 Object.assign）
 *   以上 161 键与六个 hook 的追加键合并后正好 292（见 tests/client/tk022-panel-key-contract.test.mjs）。 */

function usePanelComposition(panel) {
  const { fullscreen, katexCss, onFrameLoad, frameMapRef, sidebarOpen, toggleSidebar, bookmarkDraft, redoItem } = panel;

  /* UX-4：正文帧的 ref 与 onLoad 按 docId 缓存成稳定引用——每次渲染新建函数会让 React 把
   * 回调 ref 先当 null 卸下再挂回（frameMapRef 每帧删一次再写一次），ReaderFrame 的 memo
   * 永不命中，页签切换要把每层正文都重渲染一遍。引用稳定后切页签只剩显示/隐藏。
   * 缓存按面板实例存在（useRef），以 props 传给正文壳：壳里不调 hook，才能被测试夹具当纯函数渲染。 */
  const frameRefCacheRef = useRef(new Map());
  const frameLoadCacheRef = useRef(new Map());
  function frameRefFor(docId) {
    let fn = frameRefCacheRef.current.get(docId);
    if (!fn) {
      fn = (node) => {
        if (node) frameMapRef.current.set(docId, node);
        else frameMapRef.current.delete(docId);
      };
      frameRefCacheRef.current.set(docId, fn);
    }
    return fn;
  }
  function frameLoadFor(docId) {
    let fn = frameLoadCacheRef.current.get(docId);
    if (!fn) {
      fn = () => onFrameLoad(docId);
      frameLoadCacheRef.current.set(docId, fn);
    }
    return fn;
  }

  /* 三个模态弹层的外部点击收起（UX-5）。宿主 Modal 本来就会在点遮罩时回调 onClose，
   * 回退自绘层此前没有这条路径——「有 primitives」与「没有 primitives」两种环境的关闭行为
   * 因此不一致，用户点遮罩没反应。这里按同一口径补上，边界用弹层自己的卡片：
   * 书签与集合列表的卡片选择器是 .mlp-pop（它们本身就是卡片），重做遮罩是 .mlp-veil-card。
   * 只在自绘层真的在屏上时登记（宿主 Modal 在屏时由宿主自己处理，避免把卡内点击误判成外部）。
   * 依赖只用三个布尔的开关态：输入框每敲一个字都会换 bookmarkDraft 对象，按对象做依赖会把
   * 监听拆了又装。 */
  const drawnModalOpen = !hostComp('Modal');
  const bookmarkOpen = !!bookmarkDraft;
  const collectionOpen = !!panel.collectionModal;
  const redoOpen = !!redoItem;
  useEffect(() => {
    if (!drawnModalOpen) return undefined;
    if (bookmarkOpen) return bindOutsideDismiss({ within: ['.mlp-pop'], onClose: () => panel.setBookmarkDraft(null) });
    if (collectionOpen)
      return bindOutsideDismiss({ within: ['.mlp-pop'], onClose: () => panel.closeCollectionModal() });
    if (redoOpen) return bindOutsideDismiss({ within: ['.mlp-veil-card'], onClose: () => panel.setRedoItem(null) });
    return undefined;
  }, [drawnModalOpen, bookmarkOpen, collectionOpen, redoOpen]);

  return h(
    'div',
    {
      className: 'mlp-root',
      'data-sidebar': sidebarOpen ? 'open' : 'closed',
      'data-fullscreen': fullscreen ? 'true' : 'false',
    },
    /* 讲内目录里的公式用单文件自带的 KaTeX 样式渲染，卸载面板即移除 */
    katexCss ? h('style', { key: 'katex-css', dangerouslySetInnerHTML: { __html: katexCss } }) : null,
    h(PanelSidebar, { panel }),
    h(
      'section',
      { className: 'mlp-reader', 'aria-label': '正文' },
      h(PanelToolbar, { panel }),
      h(PanelContent, { panel, frameRefFor, frameLoadFor }),
      h(PanelStatusBar, { panel }),
    ),
    /* 弹层：Toast / 书签备注与错题重做与已保存集合（挂在面板根上，全屏时也不被裁掉） */
    h(PanelModals, { panel }),
  );
}

function panelOperationHandlers(panelRef) {
  const panel = () => panelRef.current;
  const lectureEntry = (key) => {
    const entry = (panel().lectures || []).find((item) => item.key === key);
    if (!entry) throw new OperationError('not-found', `lecture ${key} not in index`, { lecture: key });
    return entry;
  };
  const tabsViewOf = (list) =>
    (list || []).map((doc) => ({
      kind: doc.kind,
      key: doc.key || '',
      view: doc.view === 'summary' ? 'digest' : 'text',
    }));
  const openTabs = () => tabsViewOf(panel().docTabsRef.current);
  const requireCapability = (name) => {
    if (!panel().hasCapability(name))
      throw new OperationError('capability-unsupported', `current frame lacks ${name}`, { capability: name });
  };
  return {
    'nav.tab': ({ action, target, key, view }) => {
      const p = panel();
      const before = p.docActiveRef.current;
      const beforeIds = p.docTabsRef.current.map((doc) => doc.id).join('\u0000');
      if (target === 'lecture') {
        const entry = lectureEntry(key);
        const existing = p.docTabsRef.current.find((doc) => doc.kind === 'lecture' && doc.key === key);
        if (action === 'close') {
          if (!existing) throw new OperationError('not-found', `lecture tab is not open: ${key}`);
          p.closeDoc(existing.id);
        } else if (action === 'activate') {
          if (!existing) throw new OperationError('not-found', `lecture tab is not open: ${key}`);
          p.activateDoc(existing.id);
        } else {
          p.openLecture(entry);
          const opened = p.docTabsRef.current.find((doc) => doc.kind === 'lecture' && doc.key === key);
          if (opened && view === 'digest') p.patchDoc(opened.id, { view: 'summary' });
        }
      } else {
        const existing = p.docTabsRef.current.find((doc) => doc.kind === 'digest');
        if (action === 'close') {
          if (!existing) throw new OperationError('not-found', 'digest tab is not open');
          p.closeDoc(existing.id);
        } else if (action === 'activate') {
          if (!existing) throw new OperationError('not-found', 'digest tab is not open');
          p.activateDoc(existing.id);
        } else p.openDigestTab();
      }
      /* D-29 / S-42：回执取「操作完成后的本地页签」，changed 同时覆盖 activeKey 与页签集合变化
       * （关闭非活动页签也算改变）。closeDoc 已同步写 docTabsRef，故此处不再读旧快照。 */
      const afterIds = p.docTabsRef.current.map((doc) => doc.id).join('\u0000');
      const changed = before !== p.docActiveRef.current || beforeIds !== afterIds;
      return {
        activeKey: p.docActiveRef.current,
        openTabs: openTabs(),
        changed,
      };
    },
    'nav.jump': async ({ lecture, blockId, anchor, ratio }) => {
      const p = panel();
      const entry = lectureEntry(lecture);
      /* D-29：多目标同时给出时按 blockId > anchor > ratio 取最高优先级，只执行一个动作。 */
      const blockTarget = typeof blockId === 'string' ? blockId : '';
      const anchorTarget = typeof anchor === 'string' ? anchor : '';
      const hasRatio = ratio !== undefined && ratio !== null;
      const mode = blockTarget ? 'block' : anchorTarget ? 'anchor' : hasRatio ? 'ratio' : '';
      const wantBlock = mode === 'block' ? blockTarget : '';
      const wantAnchor = mode === 'anchor' ? anchorTarget : '';
      if (!mode) {
        /* schema anyOf 已要求三选一；直接调 handler 时也不假报成功。 */
        return { found: false, pending: false, applied: false, blockId: '', lecture, tabOpened: false };
      }
      const value = hasRatio ? Math.max(0, Math.min(1, Number(ratio))) : 0;
      let doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture) || null;
      const wasOpen = !!doc;
      const wasActive = p.docActiveRef.current === (doc && doc.id);
      const wasReadyActive = !!(doc && doc.ready && wasActive && doc.view !== 'summary');
      if (!doc) {
        p.openLecture(entry, false, mode === 'ratio' ? { ratio: value } : { blockId: wantBlock, anchor: wantAnchor });
        doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture) || null;
      } else {
        p.activateDoc(doc.id);
        if (doc.view === 'summary') p.patchDoc(doc.id, { view: 'reader' });
      }
      const base = {
        blockId: mode === 'block' ? wantBlock : '',
        lecture,
        tabOpened: !wasOpen,
      };
      if (!wasReadyActive) {
        /* 新开/隐藏/未就绪/停在汇总面的页签：排队到 ready 且可见后由 settlePending 执行。
         * 当次明确回报 pending:true（绝不把排队当成功）。新开页签的 pending 已随 record 写入；
         * 已有页签这里补上/刷新 pending。 */
        if (wasOpen && doc) {
          const pending =
            mode === 'ratio' ? { ratio: value, mode: 'ratio' } : { blockId: wantBlock, anchor: wantAnchor };
          p.patchDoc(doc.id, { pending });
        }
        return { ...base, found: false, pending: true, applied: false };
      }
      /* 已就绪且就是活动正文页：即时执行并按桥的真实回执定 found，绝不只看 doc.ready。 */
      if (mode === 'ratio') {
        const reply = await p.bridgeFor(doc.id).request('frame', { action: 'scroll', scrollRatio: value }, 3000);
        const applied = !!(reply && reply.applied === true);
        return { ...base, found: applied, pending: false, applied };
      }
      const ok = await p.jumpToBlock(wantBlock, wantAnchor, doc.id);
      return { ...base, found: !!ok, pending: false, applied: !!ok };
    },
    'nav.sideView': ({ view, level, tab }) => {
      /* UX-7：'search' 随侧栏搜索视图一起下线——旧调用方（手写脚本/缓存里的老参数）撞上时
       * 给一条明确的能力错误，而不是静默成功却什么都不切。 */
      if (view === 'fulltext' || view === 'stats' || view === 'editMode' || view === 'search') {
        throw new OperationError('capability-unsupported', `side view is not available: ${view}`, { capability: view });
      }
      const p = panel();
      if (view === 'examples' || view === 'wrongbook') p.pickTab(view);
      else p.switchSideView(view);
      if (level) p.goLevel(level);
      if (tab) p.pickTab(tab);
      return { view, level: level || p.navLevel, tab: tab || p.tab };
    },
    'nav.find': async ({ text, lecture, caseSensitive, limit, goto }) => {
      const p = panel();
      if (lecture && lecture !== p.activeKey) p.openLecture(lectureEntry(lecture), false);
      requireCapability('search');
      const reply = await p.bridgeRef.current.request('search', { query: text, caseSensitive, limit }, 4000);
      if (!reply) throw new OperationError('bridge-timeout', 'search bridge request timed out');
      if (reply.ok === false) throw new OperationError('internal', reply.error || 'search failed');
      const hits = Array.isArray(reply.hits) ? reply.hits : [];
      p.setSearchHits(hits);
      let activeHit = 0;
      if (goto === 'next') activeHit = Math.min(hits.length - 1, p.searchIndex + 1);
      if (goto === 'prev') activeHit = Math.max(0, p.searchIndex - 1);
      p.setSearchIndex(activeHit);
      if (hits[activeHit]) p.gotoSearchHit(activeHit);
      return { hits, total: hits.length, found: hits.length > 0, activeHit };
    },
    'nav.select': async ({ lecture, blockId, quote, prefix, suffix }) => {
      const p = panel();
      if (lecture !== p.activeKey) p.openLecture(lectureEntry(lecture), false);
      requireCapability('select');
      const reply = await p.bridgeRef.current.request('select', { blockId, quote, prefix, suffix }, 4000);
      if (!reply) throw new OperationError('bridge-timeout', 'select bridge request timed out');
      if (!reply.ok || reply.applied === false)
        throw new OperationError('not-found', 'quote could not be located', { blockId, quote });
      /* 定位结果不回读 iframe DOM：前缀长度就是命中起点，quote 长度就是区间。 */
      const startOffset = Math.max(0, String(prefix || '').length);
      return { selected: true, blockId, range: { startOffset, endOffset: startOffset + String(quote).length } };
    },
    'ui.set': ({ key, value }) => {
      const p = panel();
      if (key === 'panelFocus' || key === 'editMode')
        throw new OperationError('capability-unsupported', `${key} has no verified host capability`, {
          capability: key,
        });
      const unchanged = () => ({ key, value, applied: false, syncedTabs: p.bridgesRef.current.size });
      if (key === 'pack') {
        if (!['lecture-paper', 'host'].includes(value)) throw new OperationError('bad-request', 'invalid pack');
        if (p.pack === value) return unchanged();
        p.choosePack(value);
      } else if (key === 'theme') {
        if (!['light', 'dark'].includes(value)) throw new OperationError('bad-request', 'invalid theme');
        if (p.theme === value) return unchanged();
        p.setTheme(value);
        writeLS(LS.theme, value);
        p.bridgesRef.current.forEach((bridge) => {
          bridge.send('theme-sync', { theme: value });
          syncFrameHostTokens(bridge);
        });
      } else if (key === 'fullscreen') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'fullscreen must be boolean');
        if (p.fullscreen === value) return unchanged();
        p.toggleFullscreen(value);
      } else if (key === 'sidebar') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'sidebar must be boolean');
        if (p.sidebarOpen === value) return unchanged();
        p.toggleSidebar(value);
      } else if (key === 'tocExamples') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'tocExamples must be boolean');
        if (p.showExamples === value) return unchanged();
        p.setShowExamples(value);
        writeLS(LS.tocExamples, value ? '1' : '0');
      } else if (key === 'bars') {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new OperationError('bad-request', 'bars must be an object');
        const names = ['query', 'tabs', 'reader', 'status'];
        for (const name of names) {
          if (typeof value[name] !== 'boolean') throw new OperationError('bad-request', `bars.${name} must be boolean`);
        }
        /* D-29：value 与 state.ui.bars 同为「展开/显示」标记（true=显示）；isBarCollapsed 是折叠标记
         * （全屏时恒 true）。只对真正不同的条 toggle；全屏下无法改变（四条均隐藏）→ 不计 applied，
         * 并把被挡的键放 blocked 供调用方解释。 */
        const changed = [];
        const blocked = [];
        for (const name of names) {
          const currentOpen = !p.isBarCollapsed(name);
          if (value[name] === currentOpen) continue;
          if (p.fullscreen) {
            blocked.push(name);
            continue;
          }
          p.toggleBar(name);
          changed.push(name);
        }
        if (!changed.length) {
          return { key, value, applied: false, changed, blocked, syncedTabs: p.bridgesRef.current.size };
        }
        return { key, value, applied: true, changed, blocked, syncedTabs: p.bridgesRef.current.size };
      } else {
        throw new OperationError('bad-request', `unknown ui.set key: ${key}`);
      }
      return { key, value, applied: true, syncedTabs: p.bridgesRef.current.size };
    },
    'ui.toast': ({ text, tone, sticky, action }) => {
      const p = panel();
      const toastId = p.pushToast(text, tone, {
        sticky,
        action: action
          ? {
              label: action.label,
              onAction: () => p.api.call('dataUndo', action.params.kind, action.params.steps),
            }
          : null,
      });
      /* D-26：error / 显式 sticky / 带 action 的提示由自绘栈常驻至关闭或执行 action。 */
      return { shown: true, toastId, persistent: tone === 'error' || !!sticky || !!action };
    },
    /* ui.result（§2.5，home=client）：AI 把一份查询结果推进侧栏结果面。rpc / tool 两个通道
     * 都经意图队列代理到这条 handler（host 的 client-proxy 名单登记了同名的 ui.result）；
     * rows 按 §3.4 的 nxRow 形状，超 200 行按 §2.7 回 quota-exceeded。
     * 结果面不落 LS（§4.3 零新增），origin:'ai' 时由导航头挂 AI 徽章。 */
    'ui.result': ({ title, origin, rows, source }) => panel().applyResultFace({ title, origin, rows, source }),
    /* collection.open（§2.2，home=client）：rpc / tool 两个通道都经意图队列代理到面板执行，
     * 落地就是正文区开一个集合页签。输出按规格五字段回话；页签本身只活在内存（§4.3）。 */
    'collection.open': async ({ title, items, source }) => {
      const p = panel();
      const opened = await p.openCollectionTab({ title, items, source });
      if (!opened) throw new OperationError('internal', 'collection tab could not be opened');
      return opened;
    },
  };
}

/* TK-22：usePanelAiOperations 追加的面板键清单（2 键，单点定义）+ 逐键语义与归属。
 * 与另五份清单一起并入运行时键契约（tests/client/tk022-panel-key-contract.test.mjs）。
 *   aiOperationBus — 面板操作总线（rpc / tool 两通道的落点）
 *   reportState — 30s 状态心跳上报 */

const PANEL_AI_OPS_KEYS = ['aiOperationBus', 'reportState'];

function usePanelAiOperations(panel) {
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const busRef = useRef(null);
  if (!busRef.current) {
    busRef.current = createPanelOperationBus({
      rpc: (operation, params) =>
        panelRef.current.api.call(operation.rpcName, ...operation.parameters.map((name) => params[name])),
      handlers: panelOperationHandlers(panelRef),
    });
  }
  useEffect(() => {
    const bus = busRef.current;
    setActivePanelOperationBus(bus);
    return () => {
      if (getActivePanelOperationBus() === bus) setActivePanelOperationBus(null);
    };
  }, []);

  const reportState = useCallback(async () => {
    const p = panelRef.current;
    const active = p.docTabsRef.current.find((doc) => doc.id === p.docActiveRef.current) || null;
    const viewportMap = p.stateViewportRef && p.stateViewportRef.current;
    const viewport = (active && viewportMap && viewportMap.get(active.id)) || {
      scrollRatio: p.posRef.current.scrollRatio || 0,
      visibleBlocks: [],
    };
    const picked = p.selRef.current;
    const params = {
      at: nowIso(),
      activeTab: active
        ? {
            kind: active.kind,
            key: active.key || '',
            view: active.view === 'summary' ? 'digest' : 'text',
            outputFile: active.kind === 'lecture' && p.activeEntry ? p.activeEntry.outputFile || '' : '',
            contentHash: '',
          }
        : null,
      openTabs: p.docTabsRef.current.map((doc) => ({
        kind: doc.kind,
        key: doc.key || '',
        view: doc.view === 'summary' ? 'digest' : 'text',
      })),
      viewport: {
        scrollRatio: Number(viewport.scrollRatio) || 0,
        visibleBlocks: viewport.visibleBlocks || [],
        selection: picked
          ? { blockId: picked.blockId, quote: picked.quote, prefix: picked.prefix || '', suffix: picked.suffix || '' }
          : null,
      },
      ui: {
        level: p.navLevel,
        sideView: p.sideView,
        tab: p.tab,
        fullscreen: p.fullscreen,
        sidebarCollapsed: !p.sidebarOpen,
        pack: p.pack,
        theme: p.theme,
        /* D-29：state.ui.bars 与 ui.set bars 同向，true=显示/展开（内部/LS 仍存 collapsed，
         * 全屏时四条均视为隐藏→false）。不再把内部折叠标记原样镜像给调用方。 */
        bars: {
          query: !p.isBarCollapsed('query'),
          tabs: !p.isBarCollapsed('tabs'),
          reader: !p.isBarCollapsed('reader'),
          status: !p.isBarCollapsed('status'),
        },
        tocExamples: p.showExamples,
        editMode: false,
        shortcuts: [],
      },
    };
    /* 网关按描述符 parameters 的名序校验实参个数：state.report 的五个参数要逐个位置传，
     * 整包对象只算一个实参，会在发出前被 client api 直接拒掉。 */
    try {
      await p.api.call('stateReport', params.at, params.activeTab, params.openTabs, params.viewport, params.ui);
    } catch {
      // Host may be unavailable during unmount; the next heartbeat retries.
    }
  }, []);
  panel.stateReportRef = panel.stateReportRef || { current: null };
  panel.stateReportRef.current = reportState;
  useEffect(() => {
    reportState();
    const timer = setInterval(reportState, 30000);
    return () => clearInterval(timer);
  }, [
    reportState,
    panel.docActive,
    panel.navLevel,
    panel.sideView,
    panel.tab,
    panel.fullscreen,
    panel.sidebarOpen,
    panel.pack,
    panel.theme,
    panel.showExamples,
    panel.bars,
  ]);
  Object.assign(
    panel,
    panelKeys('usePanelAiOperations', PANEL_AI_OPS_KEYS, { aiOperationBus: busRef.current, reportState }),
  );
}

/* ── ST-57 3c（D60）：面板实时事件同步 ─────────────────────────────────────
 * 宿主写操作会发 data.* 事件；面板挂载后由 createEventConsumer 长轮询 event.poll，
 * 按 topic 调已有 loader 刷新对应视图，用户不必再切视图/手动刷新。路由只认本表内的
 * topic，未知 topic 静默忽略；单个 loader 抛错或回 rejected promise 都吞掉，不打断事件循环。
 * data.tags：面板没有 tags 列表 loader（标签只在结果行展开时按需 query.tags），按派发单
 * 口径忽略并记录，不强行造 loader。
 * data.collections：调已有的集合列表 loader；列表只在该弹层打开时可见，刷新是幂等的。 */
const DATA_EVENT_LOADERS = {
  'data.marks': ['loadMarks'],
  'data.bookmarks': ['loadBookmarks'],
  'data.wrongbook': ['loadWrongbook', 'loadWrongbookEntries'],
  'data.progress': ['loadProgress'],
  'data.collections': ['loadCollectionList'],
};

/* loadersFor 可以是 loader 表本体、返回最新 panel 的取值函数，或返回**多份** loader 表
 * （数组）的取值函数：事件到达时再解析，避免把首帧 panel 对象的旧闭包钉死在 consumer 上。
 * 数组形态给「同一时刻存在多个面板挂载点」用：单例只保留一条轮询循环，但每个挂载点的
 * loader 都要被调到，否则后挂载的实例永远看不到事件（ST-86）。 */
function createDataEventRouter(loadersFor) {
  const resolve = typeof loadersFor === 'function' ? loadersFor : () => loadersFor;
  return function routeDataEvent(item) {
    const topic = item && typeof item.topic === 'string' ? item.topic : '';
    const names = topic ? DATA_EVENT_LOADERS[topic] : null;
    if (!names) return false;
    const resolved = resolve();
    const sources = Array.isArray(resolved) ? resolved : [resolved];
    let called = 0;
    for (const loaders of sources) {
      if (!loaders) continue;
      for (const name of names) {
        const fn = loaders[name];
        if (typeof fn !== 'function') continue;
        try {
          const result = fn(item);
          /* loader 多为 async：失败的 promise 由这里兑现，避免未处理拒绝打断进程 */
          if (result && typeof result.then === 'function') result.then(undefined, () => {});
          called += 1;
        } catch {
          /* 单个 loader 抛错不得打断事件循环 */
        }
      }
    }
    return called > 0;
  };
}

/* 模块级单例 + 引用计数 + 活挂载点集合：React StrictMode 的双挂载是「effect → cleanup → effect」，
 * 第一份 cleanup 先停止旧实例，第二次 effect 再建新实例；两次挂载并存时也只有一个轮询循环。
 * ST-86：循环虽然只有一个，但**每个挂载点都要收到事件**——只把 getPanel 钉在第一个挂载点上，
 * 后挂载（或重挂载）的实例永远不刷新，表现就是「事件在跑、可见面板不动、点一下才更新」。 */
let activePanelEventConsumer = null;
let panelEventConsumerRefs = 0;
const panelEventLiveGetters = new Set();

/* 事件到达时取所有活挂载点的当前帧 panel（去重、去空），由路由逐个调 loader。 */
function panelEventLiveLoaders() {
  const panels = [];
  for (const getPanel of panelEventLiveGetters) {
    let panel = null;
    try {
      panel = getPanel();
    } catch {
      panel = null;
    }
    if (panel && typeof panel === 'object' && panels.indexOf(panel) < 0) panels.push(panel);
  }
  return panels;
}

function startPanelEventConsumer(api, getPanel) {
  panelEventConsumerRefs += 1;
  if (typeof getPanel === 'function') panelEventLiveGetters.add(getPanel);
  if (activePanelEventConsumer && !activePanelEventConsumer.stats().stopped) return activePanelEventConsumer;
  const consumer = createEventConsumer(
    api,
    createDataEventRouter(() => panelEventLiveLoaders()),
  );
  activePanelEventConsumer = consumer;
  consumer.start();
  return consumer;
}

function releasePanelEventConsumer(getPanel) {
  if (typeof getPanel === 'function') panelEventLiveGetters.delete(getPanel);
  panelEventConsumerRefs = Math.max(0, panelEventConsumerRefs - 1);
  if (panelEventConsumerRefs > 0) return;
  panelEventLiveGetters.clear();
  if (activePanelEventConsumer) {
    activePanelEventConsumer.stop();
    activePanelEventConsumer = null;
  }
}

function createPanel(ctx, sharedApi) {
  /* 第二参只给外层 WorkspaceHost 传：每个工作区代际一份新 api；不传时与历史完全一致
   * （全部 createPanelFixture 测试直接调 createPanel({remote}) 拿一个可用面板）。 */
  const api = sharedApi || createApi(ctx);
  /* 布局服务按使用时取：apply 阶段它可能还没提供，取不到就只做面板内全屏 */
  const hostLayout = () => layoutService(ctx);

  return function MathLecturePanel() {
    const [lectures, setLectures] = useState(null);
    /* 索引里的章表（id/title/lectures），总目录的章分组由它驱动 */
    const [indexChapters, setIndexChapters] = useState([]);
    const [recognition, setRecognition] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [activeKey, setActiveKey] = useState(readLS(LS.lecture, ''));
    const [tab, setTab] = useState('toc');
    const [pack, setPack] = useState(readLS(LS.pack, 'lecture-paper'));
    /* 初始化即归一（resolveTheme），按钮标签 / toggleTheme / 汇总注入三处共用同一值，
     * 不再让空串/非法值流到下游各自回退，造成正文与汇总明暗相反。 */
    const [theme, setTheme] = useState(() => resolveTheme(readLS(LS.theme, '')));
    const [queryText, setQueryText] = useState('');
    /* 篇内搜索关键词：只在「阅读」组里用，与上面那个跨讲检索框互不影响 */
    const [findText, setFindText] = useState('');
    /* 查询结果占侧栏：开着时侧栏内容整个换成结果清单，导航头写「查询」+ 关闭叉 */
    const [queryOn, setQueryOn] = useState(false);
    const [queryResult, setQueryResult] = useState(null);
    /* 查询在飞时给忙态（按钮置灰 + 结果面写「查询中…」），旧结果不再冒充新结果 */
    const [queryBusy, setQueryBusy] = useState(false);
    /* NX-05 结果面的两小块临时内容：导航头的标题/来源（AI 徽章）与行详情
     * （已删事件快照、标签目标列表）。都只活在内存里，跟着查询态一起清（§4.3 LS 零新增）。 */
    const [queryMeta, setQueryMeta] = useState({ title: '', origin: 'user', source: null });
    const [queryDetail, setQueryDetail] = useState(null);
    const [examples, setExamples] = useState(null);
    const [wrongbook, setWrongbook] = useState(null);
    const [folder, setFolder] = useState(readLS(LS.dir, ''));
    /* 反馈通道：Toast 队列（success/info 自动消除，error 保留至手动关闭），状态栏不再混反馈文案 */
    const { toasts, pushToast, dismissToast } = useToast();
    /* 布局状态：侧栏开合、面板内全屏、四条工具栏的折叠标记，全部持久化 */
    const { sidebarOpen, fullscreen, bars, toggleSidebar, toggleFullscreen, toggleBar, isBarCollapsed, setFullscreen } =
      useLayoutState();
    /* 侧栏目录层级：book（15 讲）/ lecture（当前讲的内容目录） */
    const [navLevel, setNavLevel] = useState(() => (readLS(LS.level, 'book') === 'lecture' ? 'lecture' : 'book'));
    /* 讲内目录取自正文单文件自带的 .mlp-sidebar：标签与正文逐字一致，公式是已渲染好的 KaTeX，
     * 不必再解析 manifest 的 title（那里是含 $…$ 的原文）。 */
    const [tocItems, setTocItems] = useState([]);
    const [tocReady, setTocReady] = useState(false);
    const [katexCss, setKatexCss] = useState('');
    const [showExamples, setShowExamples] = useState(() => readLS(LS.tocExamples, '1') !== '0');
    /* 汇总页（task-23）：筛选、拼好的文档、分片进度、失败文案与上屏耗时 */
    /* 汇总筛选的读写与例题/错题同一对函数（usePersistedFilter ↔ readJsonFilter） */
    const [digestFilter, updateDigestFilter] = usePersistedFilter(
      LS.digestFilter,
      DIGEST_FILTER_EMPTY,
      normalizeDigestFilter,
    );
    /* 汇总两个独立实例：book（题目汇总页签，全书）与 lecture:<key>（讲次页签的本讲汇总面）。
     * 各自一份文档条目、srcdoc、忙/错/首屏耗时/目录组；取数缓存按筛选键共用一份 Map。
     * 两种模式不挤进同一份全局 digest：互切时各自的 srcdoc 与 iframe 互不覆盖。 */
    const [digestBook, setDigestBook] = useState(null);
    const [digestBookSrc, setDigestBookSrc] = useState('');
    const [digestBookBusy, setDigestBookBusy] = useState(null);
    const [digestBookError, setDigestBookError] = useState('');
    const [digestBookShownMs, setDigestBookShownMs] = useState(0);
    const [digestBookToc, setDigestBookToc] = useState(null);
    const [digestLec, setDigestLec] = useState({});
    /* 例题筛选与分页：筛选（讲次/难度）持久化，列表分页「加载更多」 */
    const [exampleFilter, updateExampleFilter] = usePersistedFilter(
      LS.exampleFilter,
      EXAMPLE_FILTER_EMPTY,
      normalizeExampleFilter,
    );
    const [examplesLoading, setExamplesLoading] = useState(false);
    const [exampleLimit, setExampleLimit] = useState(EXAMPLE_PAGE);
    /* 已收录的错题 id：例题列表里直接显示「已收录」（TK-79 命名对齐 wrongbook 体系） */
    const [wrongbookIds, setWrongbookIds] = useState(() => new Set());
    /* 篇内搜索命中：命中块清单、当前第几处 */
    const [searchHits, setSearchHits] = useState([]);
    const [searchIndex, setSearchIndex] = useState(0);
    /* 侧栏视图（task-28）：toc / bookmarks / marks / progress / recognition。
     * 读侧只认白名单里的 id，与写侧同一个判定函数；UX-7 删掉 search 后，盘上旧值
     * 'search' 会被 isSideView 判非法并回落到 'toc'（不会出现空白侧栏或无选中按钮）。 */
    const [sideView, setSideView] = useState(() => {
      const saved = readLS(LS.sideView, 'toc');
      if (isSideView(saved)) return saved;
      /* 盘上是已删/非法视图（典型是上一版写在盘上的 'search'）：读侧回落目录，并把盘上值改回
       * 'toc'，免得每次启动都判一次非法、也让别处读同一份 LS 时看到一致的值。 */
      writeLS(LS.sideView, 'toc');
      return 'toc';
    });
    const [bookmarkEntries, setBookmarkEntries] = useState(null);
    const [bookmarkError, setBookmarkError] = useState('');
    const [bookmarkLoading, setBookmarkLoading] = useState(false);
    const [bookmarkFilter, setBookmarkFilter] = useState({ lecture: '', keyword: '' });
    const [markEntries, setMarkEntries] = useState(null);
    const [markError, setMarkError] = useState('');
    const [markLoading, setMarkLoading] = useState(false);
    const [markFilter, setMarkFilter] = useState({ lecture: '', color: '', keyword: '' });
    const [progressData, setProgressData] = useState(null);
    const [progressError, setProgressError] = useState('');
    const [recogBusy, setRecogBusy] = useState(false);
    /* 错题完整条目（列表要 mastered/note，summary 只有计数）与筛选（TK-79 命名对齐 wrongbook 体系） */
    const [wrongbookEntries, setWrongbookEntries] = useState(null);
    const [wrongbookEntriesError, setWrongbookEntriesError] = useState('');
    const [wrongbookFilter, updateWrongbookFilter] = usePersistedFilter(
      LS.wrongFilter,
      WRONGBOOK_FILTER_EMPTY,
      normalizeWrongbookFilter,
    );
    /* 书签备注弹层：{id?, lecture, blockId, anchor, title, note}；id 有值表示改已有书签 */
    const [bookmarkDraft, setBookmarkDraft] = useState(null);
    const [bookmarkSaving, setBookmarkSaving] = useState(false);
    /* 行内改备注：{kind:'bookmark'|'mark', id, value} */
    const [noteEdit, setNoteEdit] = useState(null);
    /* 错题重做遮罩：{entry} */
    const [redoItem, setRedoItem] = useState(null);
    /* 本讲例题 / 本讲错题下拉：null | 'examples' | 'wrongbook'。
     * 内容复用「例题」「错题」页签那套列表组件，打开时把讲次筛选落到当前这一讲。 */
    const [lecturePop, setLecturePop] = useState(null);
    /* 本讲下拉自己的一份筛选（开下拉时按当前这一讲重置），只活在内存里，
     * 与页签列表的持久筛选（exampleFilter / wrongbookFilter）互不写。 */
    const [popFilter, setPopFilter] = useState({ lecture: '', difficulty: '', mastered: '' });
    /* 到期队列默认铺 30 道；超过 30 道时给「还有 N 道」提示与「查看全部」入口，
     * 点开就把上限放开（这只影响这一屏的铺法，不动 host 的 dueQueue 全量返回）。 */
    const [dueAll, setDueAll] = useState(false);

    /* 讲内目录缓存：按讲 key 存已经抽好的目录 HTML，第二次进入零 RPC、零解析。
     * 声明在域 hook 调用之前：activateDoc 切页签时要按讲把目录换回来。 */
    const tocCacheRef = useRef(new Map());
    /* ── 页签/正文/桥域（TK-32 试点）：状态与动作都由 usePanelDocs 承载，这里按同名解构取回，
     * 主函数其余部分（含探针切函数体执行的 closeDoc / renderDocBody）看见的标识符不变。 */
    const {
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
    } = usePanelDocs({
      setActiveKey,
      tocCacheRef,
      setTocItems,
      setTocReady,
      setTab,
      setSearchHits,
      setSearchIndex,
      setNavLevel,
    });

    const panel = {
      lectures,
      setLectures,
      indexChapters,
      setIndexChapters,
      recognition,
      setRecognition,
      loadError,
      setLoadError,
      activeKey,
      setActiveKey,
      tab,
      setTab,
      pack,
      setPack,
      theme,
      setTheme,
      queryText,
      setQueryText,
      findText,
      setFindText,
      queryOn,
      setQueryOn,
      queryResult,
      setQueryResult,
      queryBusy,
      setQueryBusy,
      queryMeta,
      setQueryMeta,
      queryDetail,
      setQueryDetail,
      examples,
      setExamples,
      wrongbook,
      setWrongbook,
      folder,
      setFolder,
      toasts,
      pushToast,
      dismissToast,
      sidebarOpen,
      fullscreen,
      bars,
      toggleSidebar,
      toggleFullscreen,
      toggleBar,
      isBarCollapsed,
      setFullscreen,
      navLevel,
      setNavLevel,
      tocItems,
      setTocItems,
      tocReady,
      setTocReady,
      katexCss,
      setKatexCss,
      showExamples,
      setShowExamples,
      digestFilter,
      updateDigestFilter,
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
      exampleFilter,
      updateExampleFilter,
      examplesLoading,
      setExamplesLoading,
      exampleLimit,
      setExampleLimit,
      wrongbookIds,
      setWrongbookIds,
      searchHits,
      setSearchHits,
      searchIndex,
      setSearchIndex,
      sideView,
      setSideView,
      bookmarkEntries,
      setBookmarkEntries,
      bookmarkError,
      setBookmarkError,
      bookmarkLoading,
      setBookmarkLoading,
      bookmarkFilter,
      setBookmarkFilter,
      markEntries,
      setMarkEntries,
      markError,
      setMarkError,
      markLoading,
      setMarkLoading,
      markFilter,
      setMarkFilter,
      progressData,
      setProgressData,
      progressError,
      setProgressError,
      recogBusy,
      setRecogBusy,
      wrongbookEntries,
      setWrongbookEntries,
      wrongbookEntriesError,
      setWrongbookEntriesError,
      wrongbookFilter,
      updateWrongbookFilter,
      bookmarkDraft,
      setBookmarkDraft,
      bookmarkSaving,
      setBookmarkSaving,
      noteEdit,
      setNoteEdit,
      redoItem,
      setRedoItem,
      lecturePop,
      setLecturePop,
      popFilter,
      setPopFilter,
      dueAll,
      setDueAll,
      tocCacheRef,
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
      api,
      hostLayout,
    };
    usePanelReader(panel);
    usePanelNavigation(panel);
    usePanelDigest(panel);
    /* 集合页签域（NX-04）：与汇总共用一条渲染管线，挂在 digest 域之后 */
    usePanelCollections(panel);
    usePanelLearning(panel);
    usePanelAiOperations(panel);
    /* ST-57 3c：面板挂载即开始消费 data.* 事件；卸载 stop()。panel 每帧重建，
     * consumer 通过 ref 取当前帧的 loader，避免把首帧的旧闭包钉死在轮询循环上。 */
    const eventPanelRef = useRef(panel);
    eventPanelRef.current = panel;
    /* 取值函数每次挂载保持同一引用：release 要按引用把本挂载点从广播集合里摘掉（ST-86）。 */
    const eventGetPanelRef = useRef(null);
    if (!eventGetPanelRef.current) eventGetPanelRef.current = () => eventPanelRef.current;
    useEffect(() => {
      const getPanel = eventGetPanelRef.current;
      startPanelEventConsumer(api, getPanel);
      return () => releasePanelEventConsumer(getPanel);
    }, [api]);
    return usePanelComposition(panel);
  };
}
