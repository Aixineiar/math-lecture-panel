/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 壳①：左侧目录栏（TK-21）────────────────────────────────────────────
 * 目录 / 例题 / 错题 / 书签 / 标记 / 进度 / 识别 / 查询结果 / 题目汇总目录 / 集合目录
 * 十个侧栏面 + 折叠把手 + 视图行 + 导航头 + 页签行，全部搬进本壳；壳只读自己声明的 props
 * 面（PANEL_SIDEBAR_PROPS），不读 panel 的其它字段（运行时 Proxy 用例逐键证明）。
 * 面板对象经 props.panel 传入是既有接线（tests 的 panelOf 接缝靠它取面板），
 * 壳里只在声明清单范围内取值：pickPanelSurface 只拷贝清单里的键。 */

/* 本壳的 props 面清单（单点定义；顺序无关，测试按排序后的集合比对）。
 * 含两类键：本体直接用的，以及转交给 141 共享纯函数（例题/错题列表、汇总实例切片、窄条）用的。 */
const PANEL_SIDEBAR_PROPS = [
  'view',
  'sideView',
  'navLevel',
  'tab',
  'sidebarOpen',
  'toggleSidebar',
  'isBarCollapsed',
  'fullscreen',
  'toggleBar',
  'queryText',
  'setQueryText',
  'runQuery',
  'queryBusy',
  'folder',
  'setFolder',
  'recognize',
  'recogBusy',
  'groupKeyNav',
  'switchSideView',
  'exitQuery',
  'queryMeta',
  'showExamples',
  'setShowExamples',
  'lectures',
  'chapters',
  'activeKey',
  'loadError',
  'openLecture',
  'openDigestTab',
  'activeDoc',
  'digestMode',
  'digestLecture',
  'digestBook',
  'digestBookSrc',
  'digestBookBusy',
  'digestBookError',
  'digestBookShownMs',
  'digestBookToc',
  'digestLec',
  'tocGroups',
  'activeAnchor',
  'tocReady',
  'activeEntry',
  'onTocJump',
  'examples',
  'examplesLoading',
  'exampleFilter',
  'exampleLimit',
  'updateExampleFilter',
  'setExampleLimit',
  'addWrongEntry',
  'wrongbookIds',
  'wrongbook',
  'wrongbookEntries',
  'wrongbookEntriesError',
  'wrongbookFilter',
  'updateWrongbookFilter',
  'setWrongMastered',
  'openRedo',
  'removeWrongbookEntry',
  'dueAll',
  'setDueAll',
  'pickTab',
  'openAndJump',
  'backToCatalog',
  'goLevel',
  'bookmarkEntries',
  'bookmarkError',
  'bookmarkLoading',
  'bookmarkFilter',
  'setBookmarkFilter',
  'deleteBookmark',
  'saveNote',
  'noteEdit',
  'setNoteEdit',
  'markEntries',
  'markError',
  'markLoading',
  'markFilter',
  'setMarkFilter',
  'deleteMark',
  'clearMarks',
  'progressData',
  'progressError',
  'recognition',
  'queryResult',
  'queryDetail',
  'openUnifiedRow',
  'loadMoreQuery',
  'jumpInDigest',
  'jumpInCollection',
  'saveCollectionTab',
  'openCollectionModal',
  'paneRef',
];

const PanelSidebar = memo(function PanelSidebar(props) {
  const panel = props.panel;
  /* 宿主 Switch 按包名现取（T-7 懒解析口径：不在顶层缓存），取不到就回退自绘开关 */
  const HostSwitch = hostComp('Switch');
  const surface = pickPanelSurface(panel, PANEL_SIDEBAR_PROPS);
  const {
    view,
    sideView,
    navLevel,
    tab,
    sidebarOpen,
    toggleSidebar,
    isBarCollapsed,
    toggleBar,
    queryText,
    setQueryText,
    runQuery,
    queryBusy,
    folder,
    setFolder,
    recognize,
    recogBusy,
    groupKeyNav,
    switchSideView,
    exitQuery,
    queryMeta,
    showExamples,
    setShowExamples,
    lectures,
    chapters,
    activeKey,
    loadError,
    openLecture,
    openDigestTab,
    activeDoc,
    tocGroups,
    activeAnchor,
    tocReady,
    activeEntry,
    onTocJump,
    exampleFilter,
    updateExampleFilter,
    setExampleLimit,
    addWrongEntry,
    wrongbookIds,
    wrongbookFilter,
    updateWrongbookFilter,
    setWrongMastered,
    openRedo,
    removeWrongbookEntry,
    dueAll,
    setDueAll,
    pickTab,
    openAndJump,
    backToCatalog,
    goLevel,
    bookmarkEntries,
    bookmarkError,
    bookmarkLoading,
    bookmarkFilter,
    setBookmarkFilter,
    deleteBookmark,
    saveNote,
    noteEdit,
    setNoteEdit,
    markEntries,
    markError,
    markLoading,
    markFilter,
    setMarkFilter,
    deleteMark,
    clearMarks,
    progressData,
    progressError,
    recognition,
    queryResult,
    queryDetail,
    openUnifiedRow,
    loadMoreQuery,
    jumpInDigest,
    jumpInCollection,
    saveCollectionTab,
    openCollectionModal,
    paneRef,
  } = surface;

  /* 活动页签是集合页签时，侧栏与正文都换成这份集合自己的两面（NX-04 ①③）。
   * 它是既有 activeDoc 的派生值，不是新状态变量；集合页签也不进 VIEW_TABLE 的 kind 表。 */
  const activeCollection = activeDoc && activeDoc.kind === 'collection' ? activeDoc : null;

  /* ── 左侧：书面级目录（15 讲）+ 第一行的题目汇总页 ── */
  function renderBookToc() {
    return h(BookTocList, {
      lectures,
      chapters,
      activeKey,
      loadError,
      /* 索引为空但识别有结果时，用同一份识别报告区分「没识别」与「识别了但当前工作区未构建」 */
      recognition,
      onOpen: openLecture,
      onOpenDigest: openDigestTab,
      digestOn: !!(activeDoc && activeDoc.kind === 'digest'),
    });
  }

  /* ── 左侧：讲次级目录（正文单文件自带的那份，标签与公式原样搬过来） ── */
  function renderLectureToc() {
    return h(LectureTocList, {
      tocGroups,
      activeAnchor,
      activeKey,
      tocReady,
      showExamples,
      title: activeEntry ? activeEntry.title || activeEntry.outputFile || '' : '',
      onJump: onTocJump,
    });
  }

  /* 书签面板（B1）：讲次筛选 + 标题/备注关键字，行内改备注、删除、点击跳回 */
  function renderBookmarks() {
    return h(BookmarksList, {
      entries: bookmarkEntries,
      error: bookmarkError,
      loading: bookmarkLoading,
      filter: bookmarkFilter,
      lectures,
      noteEdit,
      onFilter: (patch) => setBookmarkFilter((prev) => Object.assign({}, prev, patch)),
      onJump: openAndJump,
      onDelete: deleteBookmark,
      onSaveNote: saveNote,
      onStartEdit: (entry) => setNoteEdit({ kind: 'bookmark', id: entry.id, value: entry.note || '' }),
      onEditValue: (entry, value) => setNoteEdit({ kind: 'bookmark', id: entry.id, value }),
      onCancelEdit: () => setNoteEdit(null),
      lectureLabel: lectureLabelOf,
    });
  }

  /* 标记面板（B3）：原文/备注/颜色 + 讲次与块定位；点击跳回并让正文高亮（重放已在 ready 做过） */
  function renderMarks() {
    return h(MarksList, {
      entries: markEntries,
      error: markError,
      loading: markLoading,
      filter: markFilter,
      lectures,
      noteEdit,
      onFilter: (patch) => setMarkFilter((prev) => Object.assign({}, prev, patch)),
      onJump: openAndJump,
      onDelete: deleteMark,
      /* TK-183（D160）：清空本篇标记的面板入口（桥 mark{action:'clear'} 的发送点） */
      onClearMarks: clearMarks,
      onSaveNote: saveNote,
      onStartEdit: (entry) => setNoteEdit({ kind: 'mark', id: entry.id, value: entry.note || '' }),
      onEditValue: (entry, value) => setNoteEdit({ kind: 'mark', id: entry.id, value }),
      onCancelEdit: () => setNoteEdit(null),
      lectureLabel: lectureLabelOf,
    });
  }

  /* 进度与续读（B5）：每讲上次的块与百分比，一键「继续」 */
  function renderProgress() {
    return h(ProgressList, {
      data: progressData,
      error: progressError,
      lectures,
      onContinue: (row) => {
        openAndJump(row.key, row.blockId, row.anchor);
        switchSideView('toc');
      },
    });
  }

  /* 识别报告（B6）：讲次 / 章 / 非讲义文件清单，error 给路径提示。
   * readableCount 是当前工作区可读索引的讲数（未知传 null）：识别页据此区分「识别到原件」与「已构建可读」。 */
  function renderRecognition() {
    return h(RecognitionReport, {
      report: recognition,
      folder,
      busy: recogBusy,
      onRerun: recognize,
      readableCount: Array.isArray(lectures) ? lectures.length : null,
    });
  }

  /* 查询结果占侧栏目录：不看当前是哪个视图，先把结果铺上，叉掉再回原视图。
   * NX-05：结果面是一棵「总目录 → 讲次 → 行」的树，行上带 path 面包屑；点行按动作分派
   * （跳块 / 开讲次 / 展开标签 / 开已删事件详情），截断时给「加载更多」。 */
  function renderQuery() {
    return h(QueryResultList, {
      result: queryResult,
      busy: queryBusy,
      detail: queryDetail,
      onAct: openUnifiedRow,
      onLoadMore: loadMoreQuery,
    });
  }

  /* 题目汇总页的侧栏：标题「题目汇总页」+ 这份汇总的真目录，点一条滚到那道题 */
  function renderDigestPane() {
    const inst = activeDigestInstOf(surface);
    return h(DigestTocPane, {
      groups: inst.toc,
      busy: inst.busy,
      error: inst.error,
      onJump: jumpInDigest,
    });
  }

  /* 页签 → 渲染函数。目录按层级分派（书面级 / 讲次级）；例题与错题各带一行标题 */
  const PANES = {
    toc: () => (navLevel === 'lecture' ? renderLectureToc() : renderBookToc()),
    examples: () => examplesListNode(surface, null, true),
    digest: renderDigestPane,
    wrongbook: () => wrongbookListNode(surface, null, true),
  };
  /* 侧栏视图 → 渲染函数（task-28）；目录仍走 PANES，其余是结果入口。
   * UX-7：篇内命中列表那一条已随侧栏「搜索」按钮一起删掉（命中改由工具条命中条承载）。 */
  const SIDE_PANES = {
    bookmarks: renderBookmarks,
    marks: renderMarks,
    progress: renderProgress,
    recognition: renderRecognition,
  };
  /* 侧栏面 → 渲染函数：键就是判别式给的 view.pane；目录两级各占一键，分派点不再自己判
   * navLevel。表外取值回落到总目录，与旧 paneFn 的 `|| PANES.toc` 同口径。 */
  const VIEW_PANES = Object.assign({}, PANES, SIDE_PANES, {
    query: renderQuery,
    lecture: renderLectureToc,
    booktoc: renderBookToc,
  });
  const paneFn = VIEW_PANES[view.pane] || PANES.toc;
  /* 集合页签的侧栏不查表：它不是第六种视图，只是活动页签的一种（NX-04）。
   * 判别式与查表保持原样，集合面在查表结果之上单点覆盖。 */
  function renderCollectionPane() {
    return h(CollectionTocPane, {
      doc: activeCollection,
      onJump: jumpInCollection,
      onSave: saveCollectionTab,
      onList: openCollectionModal,
    });
  }
  const pane = activeCollection ? renderCollectionPane() : paneFn();
  const sideLabel = view.sideLabel;

  /* 侧栏顶栏只写「第几讲」；完整标题挪到讲内目录顶部（见 LectureTocList 的 title） */
  const navLabel = activeEntry ? lectureLabelOf(activeEntry) || activeEntry.title || activeEntry.outputFile : '本讲';
  const tabLabel =
    tab === TAB_DIGEST
      ? '题目汇总页'
      : tab === 'toc'
        ? '总目录'
        : (TABS.find((item) => item.id === tab) || TABS[0]).label;
  /* 导航头的档位 → 按钮规格（判据在工厂层 navSpecOf），这里只递动作与讲次标签 */
  const navSpec = navSpecOf(view, {
    activeKey,
    lectureLabel: navLabel,
    onList: () => switchSideView('toc'),
    onDigestBack: backToCatalog,
    onDigestRestore: () => goLevel('lecture'),
    onLevelBack: () => goLevel('book'),
    onLectureBack: () => goLevel('lecture'),
  });

  return h(
    React.Fragment,
    null,
    /* 收起后的把手：30px 竖条，箭头 + 竖排「目录」 */
    h(
      'div',
      { className: 'mlp-rail' },
      tip(
        '展开目录侧栏',
        h(
          'button',
          {
            className: 'mlp-rail-btn',
            type: 'button',
            onClick: () => toggleSidebar(true),
            'aria-label': '展开目录侧栏',
            'aria-expanded': sidebarOpen,
          },
          h(Chevron, { dir: 'right' }),
          h('span', { className: 'mlp-rail-label' }, '目录'),
        ),
        'right',
      ),
    ),
    h(
      'aside',
      { className: 'mlp-book', 'aria-hidden': !sidebarOpen, 'aria-label': '讲义目录' },
      h(
        'div',
        { className: 'mlp-book-inner' },
        h(
          'div',
          { className: 'mlp-book-title' },
          h('span', { className: 'mlp-book-name' }, h(BookIcon), h('span', null, SUBJECT.displayName.zh)),
          tip(
            '收起目录侧栏',
            h(
              'button',
              {
                className: 'mlp-icon-btn',
                type: 'button',
                onClick: () => toggleSidebar(false),
                'aria-label': '收起目录侧栏',
                'aria-expanded': true,
              },
              h(Chevron, { dir: 'left' }),
              h('span', null, '收起'),
            ),
            'right',
          ),
        ),

        /* 工具栏一：检索与识别 */
        isBarCollapsed('query')
          ? renderBarStrip(surface, 'query', '检索与识别', '')
          : h(
              'div',
              { className: 'mlp-book-head' },
              h(
                'div',
                { className: 'mlp-row' },
                h('input', {
                  className: 'mlp-input',
                  value: queryText,
                  placeholder: '第3讲 例3.5 / 第三讲例四',
                  /* 跨讲检索框自带 aria-label */
                  'aria-label': '检索关键词',
                  onChange: (e) => setQueryText(e.target.value),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter') runQuery();
                  },
                }),
                h(
                  'button',
                  {
                    className: 'mlp-btn',
                    type: 'button',
                    onClick: runQuery,
                    /* 查询在飞时置灰（回车仍可发下一次，那条路口由序号守卫兜住） */
                    disabled: queryBusy,
                    'aria-busy': queryBusy,
                  },
                  '查询',
                ),
                tip(
                  '收起检索与识别工具条',
                  h(
                    'button',
                    {
                      className: 'mlp-icon-btn',
                      type: 'button',
                      onClick: () => toggleBar('query'),
                      'aria-label': '收起检索与识别工具条',
                      'aria-expanded': true,
                    },
                    h(Chevron, { dir: 'up' }),
                  ),
                  'right',
                ),
              ),
              h(
                'div',
                { className: 'mlp-row' },
                /* 识别路径输入框自己有 aria-label，与悬停提示解耦——读屏念到的是
                 * 「讲义原始文件夹，编辑框」，不再只有一个「编辑框」。 */
                tip(
                  '讲义原始文件夹',
                  h('input', {
                    className: 'mlp-input',
                    value: folder,
                    'aria-label': '讲义原始文件夹',
                    onChange: (e) => setFolder(e.target.value),
                  }),
                  'right',
                ),
                h(
                  'button',
                  {
                    className: 'mlp-btn',
                    type: 'button',
                    onClick: recognize,
                    disabled: recogBusy,
                  },
                  recogBusy ? '识别中…' : '识别',
                ),
              ),
            ),

        /* 视图切换（B4）：目录 / 书签 / 标记 / 进度 / 识别平级。UX-7：篇内搜索不再占一个
         * 侧栏视图（命中条在工具条上，这里删掉「搜索 N」那颗死入口）。 */
        h(
          'div',
          {
            className: 'mlp-views',
            role: 'group',
            'aria-label': '侧栏视图',
            onKeyDown: (e) => groupKeyNav(SIDE_VIEWS, sideView, switchSideView, e),
          },
          SIDE_VIEWS.map((item) =>
            tip(
              '侧栏显示' + item.label,
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: cn('mlp-view', sideView === item.id && 'is-on'),
                  'aria-pressed': sideView === item.id,
                  onClick: () => switchSideView(item.id),
                },
                item.label,
              ),
              'right',
            ),
          ),
        ),

        /* 目录层级头：左边「从哪里回哪里」整块按钮，右边这一层的标题；查询占侧栏时写「查询」+ 关闭叉。
         * 档位由判别式给，文案与动作在 navSpecOf 里对齐（TK-41 先判侧栏视图再判页签）。 */
        h(
          'div',
          { className: 'mlp-navhead' },
          navButtonOf(navSpec),
          /* 关闭叉紧跟「查询」两字，不留空白把叉推到右边 */
          view.navHead === 'query'
            ? tip(
                '关闭查询结果，回到目录',
                h(
                  'button',
                  {
                    className: 'mlp-navicon mlp-nav-x',
                    type: 'button',
                    onClick: exitQuery,
                    'aria-label': '关闭查询结果',
                  },
                  '×',
                ),
              )
            : view.kind === 'digest'
              ? null
              : h(
                  'span',
                  { className: 'mlp-navhead-title' },
                  view.titleFrom === 'side'
                    ? sideLabel
                    : view.titleFrom === 'lecture'
                      ? activeEntry
                        ? navLabel
                        : '讲内目录'
                      : '',
                ),
          /* NX-05（§2.5）：AI 推来的结果面（ui.result origin:'ai'）在导航头挂 AI 徽章，
           * 与用户自己查询的结果面区分开；标题同时写在结果面首行。 */
          view.navHead === 'query' && queryMeta.origin === 'ai'
            ? h('span', { className: 'mlp-tag', role: 'status', 'aria-label': 'AI 查询结果' }, 'AI 查询')
            : null,
          h('span', { className: 'mlp-grow' }),
          view.tocSwitch === 'examples'
            ? tip(
                showExamples ? '隐藏例题行' : '显示例题行',
                HostSwitch
                  ? h(
                      'span',
                      { className: 'mlp-switch-wrap' },
                      h(HostSwitch, {
                        checked: showExamples,
                        onChange: (next) => {
                          const value = typeof next === 'boolean' ? next : !showExamples;
                          setShowExamples(value);
                          writeLS(LS.tocExamples, value ? '1' : '0');
                        },
                        label: '例题',
                      }),
                    )
                  : h(
                      'button',
                      {
                        className: cn('mlp-togglebtn', showExamples && 'is-on'),
                        type: 'button',
                        role: 'switch',
                        'aria-checked': showExamples,
                        onClick: () => {
                          const next = !showExamples;
                          setShowExamples(next);
                          writeLS(LS.tocExamples, next ? '1' : '0');
                        },
                      },
                      '例题',
                    ),
                'right',
              )
            : view.tocSwitch === 'count'
              ? h('span', { className: 'mlp-navhead-count' }, (lectures ? lectures.length : 0) + ' 讲')
              : null,
        ),

        /* 工具栏二：总目录 / 例题 / 错题（只在书面级出现；讲内目录与题目汇总页不显示） */
        view.tabsRow
          ? isBarCollapsed('tabs')
            ? renderBarStrip(surface, 'tabs', '页签', '视图 · ' + (view.titleFrom === 'side' ? sideLabel : tabLabel))
            : h(
                'div',
                { className: 'mlp-tabs', role: 'tablist', onKeyDown: (e) => groupKeyNav(TABS, tab, pickTab, e) },
                TABS.map((item) =>
                  h(
                    'button',
                    {
                      key: item.id,
                      type: 'button',
                      className: 'mlp-tab',
                      role: 'tab',
                      'aria-selected': tab === item.id && sideView === 'toc',
                      onClick: () => pickTab(item.id),
                    },
                    item.label,
                  ),
                ),
              )
          : null,

        h('div', { className: 'mlp-pane', ref: paneRef }, pane),
      ),
    ),
  );
});
