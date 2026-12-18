/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
const PanelSidebar = memo(function PanelSidebar(props) {
  return props.children;
});
const PanelToolbar = memo(function PanelToolbar(props) {
  return props.children;
});
const PanelContent = memo(function PanelContent(props) {
  return props.children;
});
const PanelStatusBar = memo(function PanelStatusBar(props) {
  return props.children;
});
const PanelModals = memo(function PanelModals(props) {
  return h(React.Fragment, null, props.children);
});

function usePanelComposition(panel) {
  const {
    activateDoc,
    activeAnchor,
    activeDoc,
    activeEntry,
    activeKey,
    addWrongEntry,
    backToCatalog,
    backToLectureText,
    blocks,
    bookmarkDialogRef,
    bookmarkDraft,
    bookmarkEntries,
    bookmarkError,
    bookmarkFilter,
    bookmarkLoading,
    bookmarkSaving,
    chapters,
    choosePack,
    clearSearch,
    closeDoc,
    deleteBookmark,
    deleteMark,
    digest,
    digestBusy,
    digestError,
    digestFilter,
    digestFrameRef,
    digestMode,
    digestQuery,
    digestShownMs,
    digestSrc,
    digestTocGroups,
    dismissToast,
    docActive,
    docActiveRef,
    docTabs,
    docTabsRef,
    dueAll,
    exampleFilter,
    exampleLimit,
    examples,
    examplesLoading,
    exitQuery,
    findText,
    folder,
    frameMapRef,
    fullscreen,
    goLevel,
    gotoSearchHit,
    gradeRedo,
    groupKeyNav,
    hasCapability,
    isBarCollapsed,
    jumpFromLecturePop,
    jumpInDigest,
    katexCss,
    lecturePop,
    lectures,
    loadDigest,
    loadError,
    markEntries,
    markError,
    markFilter,
    markLoading,
    navLevel,
    noteEdit,
    onDigestLoad,
    onFrameLoad,
    onTocJump,
    openAndJump,
    openBookmarkDraft,
    openDigestTab,
    openLecture,
    openRedo,
    pack,
    paneRef,
    pickTab,
    popFilter,
    progressData,
    progressError,
    progressStatus,
    queryBusy,
    queryResult,
    queryText,
    ready,
    recogBusy,
    recognition,
    recognize,
    redoDialogRef,
    redoItem,
    retryDoc,
    runQuery,
    saveBookmarkDraft,
    saveNote,
    searchBarKeyNav,
    searchHits,
    searchInLecture,
    searchIndex,
    setBookmarkDraft,
    setBookmarkFilter,
    setDueAll,
    setExampleLimit,
    setFindText,
    setFolder,
    setMarkFilter,
    setNoteEdit,
    setQueryText,
    setRedoItem,
    setShowExamples,
    setWrongMastered,
    showExamples,
    showLectureDigest,
    sideView,
    sidebarOpen,
    switchSideView,
    tab,
    theme,
    toasts,
    tocGroups,
    tocReady,
    toggleBar,
    toggleFullscreen,
    toggleLecturePop,
    toggleSidebar,
    toggleTheme,
    updateDigestFilter,
    updateExampleFilter,
    updatePopFilter,
    updateWrongbookFilter,
    view,
    wrongbook,
    wrongbookEntries,
    wrongbookEntriesError,
    wrongbookFilter,
    wrongbookIds,
  } = panel;

  /* ── 左侧：书面级目录（15 讲）+ 第一行的题目汇总页 ── */
  function renderBookToc() {
    return h(BookTocList, {
      lectures,
      chapters,
      activeKey,
      loadError,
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

  /* 例题列表（B8）：难度分段 + 讲次筛选；行内带星标，分页「加载更多」，表头给总数。
   * withHead 为真（侧栏直接显示）时，列表顶上加一行「例题」，位置与「总目录」那行一样。
   * pop（本讲例题下拉）传入下拉自己那份筛选 { filter, onFilter }：页签列表仍用持久筛选。 */
  function renderExamples(onJumpOverride, withHead, pop) {
    return h(ExamplesList, {
      head: withHead ? h('div', { className: 'mlp-toc-title' }, '例题') : null,
      examples,
      examplesLoading,
      filter: pop ? pop.filter : exampleFilter,
      lectures,
      wrongbookIds,
      exampleLimit,
      onFilter: pop ? pop.onFilter : updateExampleFilter,
      onJump: onJumpOverride || openAndJump,
      onCollect: addWrongEntry,
      onMore: () => setExampleLimit((n) => n + EXAMPLE_PAGE),
      lectureLabel: lectureLabelOf,
    });
  }

  /* 错题（B9）：讲次/难度/掌握状态筛选 + 计数 + 掌握切换 + 重做遮罩；withHead 同上。
   * dueAll / onMoreDue 控制到期队列的截断与放开；pop 同 renderExamples。 */
  function renderWrongbook(onJumpOverride, withHead, pop) {
    return h(WrongbookList, {
      head: withHead ? h('div', { className: 'mlp-toc-title' }, '错题') : null,
      wrongbook,
      entries: wrongbookEntries,
      error: wrongbookEntriesError,
      filter: pop ? pop.filter : wrongbookFilter,
      lectures,
      onFilter: pop ? pop.onFilter : updateWrongbookFilter,
      onJump: onJumpOverride || openAndJump,
      onMastered: setWrongMastered,
      onRedo: openRedo,
      lectureLabel: lectureLabelOf,
      dueAll,
      onMoreDue: () => setDueAll(true),
      onCollect: () => pickTab('examples'),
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

  /* 识别报告（B6）：讲次 / 章 / 非讲义文件清单，error 给路径提示 */
  function renderRecognition() {
    return h(RecognitionReport, { report: recognition, folder, busy: recogBusy, onRerun: recognize });
  }

  /* 篇内搜索命中列表（B7）：块 + 次数 + 片段，上一处/下一处/清除 */
  function renderSearchHits() {
    return h(SearchHitsList, {
      hits: searchHits,
      index: searchIndex,
      onGoto: gotoSearchHit,
      onClear: clearSearch,
      onKeyNav: searchBarKeyNav,
    });
  }

  /* 查询结果占侧栏目录：不看当前是哪个视图，先把结果铺上，叉掉再回原视图 */
  function renderQuery() {
    return h(QueryResultList, { result: queryResult, busy: queryBusy, onJump: openAndJump });
  }

  /* 题目汇总页的侧栏：标题「题目汇总页」+ 这份汇总的真目录，点一条滚到那道题 */
  function renderDigestPane() {
    return h(DigestTocPane, {
      groups: digestTocGroups,
      busy: digestBusy,
      error: digestError,
      onJump: jumpInDigest,
    });
  }

  /* 页签 → 渲染函数。目录按层级分派（书面级 / 讲次级）；例题与错题各带一行标题 */
  const PANES = {
    toc: () => (navLevel === 'lecture' ? renderLectureToc() : renderBookToc()),
    examples: () => renderExamples(null, true),
    digest: renderDigestPane,
    wrongbook: () => renderWrongbook(null, true),
  };
  /* 侧栏视图 → 渲染函数（task-28）；目录仍走 PANES，其余是结果入口 */
  const SIDE_PANES = {
    bookmarks: renderBookmarks,
    marks: renderMarks,
    progress: renderProgress,
    recognition: renderRecognition,
    search: renderSearchHits,
  };
  /* 侧栏面 → 渲染函数：键就是判别式给的 view.pane；目录两级各占一键，分派点不再自己判
   * navLevel。表外取值回落到总目录，与旧 paneFn 的 `|| PANES.toc` 同口径。 */
  const VIEW_PANES = Object.assign({}, PANES, SIDE_PANES, {
    query: renderQuery,
    lecture: renderLectureToc,
    booktoc: renderBookToc,
  });
  const paneFn = VIEW_PANES[view.pane] || PANES.toc;
  const pane = paneFn();
  const sideLabel = view.sideLabel;

  /* ── 阅读区 ── */
  const titleText = activeEntry ? activeEntry.title || activeEntry.outputFile : '高数讲义';
  /* 正文页签栏：讲次、题目汇总页、查询结果共用一条，一个页签一份正文。
   * 讲次页签写全名（第N讲 + 讲名）；同一个讲次再点一次只切过去；
   * × 只在两个以上页签时出现，免得只有一个时误关；单页签取件失败是例外——
   * 那时封面只有重试、没有别的出路，得让它也能关。 */
  const docTitleOf = (doc) => {
    if (doc.kind === 'digest') return '题目汇总页';
    const name = doc.title || doc.key || '';
    if (!doc.label) return name || '讲次';
    return name ? doc.label + ' ' + name : doc.label;
  };
  const docTitleText = activeDoc ? docTitleOf(activeDoc) : titleText;
  /* 正文页签与正文层的 id 一对一（页签 aria-controls ↔ 层 aria-labelledby 双向对齐）。
   * 一个面板实例只挂一份，两边都按页签 id 派生，不额外存状态。 */
  const docTabId = (id) => 'mlp-doctab-' + id;
  const docLayerId = (id) => 'mlp-doclayer-' + id;
  /* 题目汇总层与「题目汇总页」页签同样一对一。本讲汇总面没有独立页签（页签就是这一讲本身），
   * 那一面改用 aria-label 标注来源，否则读屏只听到一个没有名字的 tabpanel。 */
  const digestTabDoc = (docTabs || []).find((doc) => doc.kind === 'digest') || null;
  const digestTabId = digestTabDoc ? docTabId(digestTabDoc.id) : '';
  /* 页签栏的键盘模型复用 TK-85 的 groupKeyNav（方向键循环、Home/End），roving tabindex
   * 只让活动页签进 Tab 序列，× 用 tabIndex -1 移出（误按 Enter 不会关掉一讲）。
   * 组容器的子节点是 .mlp-doctab 容器（按钮 + ×），所以选中后按 id 把焦点落回按钮本身。 */
  const focusDocTab = (id) => {
    try {
      const node =
        typeof document !== 'undefined' && document.getElementById ? document.getElementById(docTabId(id)) : null;
      if (node && typeof node.focus === 'function') node.focus();
    } catch {
      /* 取不到节点就不动焦点：键盘切页签本身已经完成 */
    }
  };
  const docStripKeyNav = (e) => {
    groupKeyNav(
      docTabsRef.current.map((doc) => ({ id: doc.id })),
      docActiveRef.current,
      (id) => {
        exitQuery();
        activateDoc(id);
        focusDocTab(id);
      },
      e,
    );
  };
  const docStrip = h(
    'div',
    {
      className: 'mlp-docbar',
      role: 'tablist',
      'aria-label': '正文页签',
      /* 页签栏方向键在页签之间走（TAB 键只停在活动页签上） */
      onKeyDown: (e) => docStripKeyNav(e),
    },
    docTabs.length
      ? docTabs.map((doc) =>
          h(
            'div',
            {
              key: doc.id,
              className: cn('mlp-doctab', doc.id === docActive && 'is-on'),
            },
            tip(
              doc.kind === 'lecture' ? doc.title || doc.key || '' : docTitleOf(doc),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  id: docTabId(doc.id),
                  className: 'mlp-doctab-btn',
                  tabIndex: doc.id === docActive ? 0 : -1,
                  'aria-selected': doc.id === docActive,
                  /* 汇总页签指向汇总层（它没有自己的正文层），其余页签指向自己那一层 */
                  'aria-controls': doc.kind === 'digest' ? 'mlp-doclayer-digest' : docLayerId(doc.id),
                  /* 查询结果占着侧栏时点页签，先退出查询态再切（两处入口同语义） */
                  onClick: () => {
                    exitQuery();
                    activateDoc(doc.id);
                  },
                },
                docTitleOf(doc),
              ),
            ),
            docTabs.length > 1 || !!doc.error
              ? tip(
                  '关闭这个页签',
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'mlp-doctab-x',
                      'aria-label': '关闭页签',
                      tabIndex: -1,
                      onClick: (ev) => {
                        if (ev && ev.stopPropagation) ev.stopPropagation();
                        closeDoc(doc.id);
                      },
                    },
                    '×',
                  ),
                )
              : null,
          ),
        )
      : h('span', { className: 'mlp-docbar-empty' }, lt('emptyNoDocTab')),
  );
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
  /* 搜索视图按钮带命中数，无命中时置灰（「搜索 0」既说明数量也说明进不去） */
  const sideViewIdle = (item) => item.id === 'search' && !searchHits.length;
  const sideViewText = (item) => (item.id === 'search' ? item.label + ' ' + searchHits.length : item.label);
  /* 识别报告的真实字段是 lectures/ignored/chapters/error，没有 matched */
  const recognitionStatus = !recognition
    ? ''
    : recognition.error
      ? ' · 识别失败（' + (recognition.error === 'directory-not-found' ? '路径无效' : recognition.error) + '）'
      : ' · 已识别 ' + (recognition.lectures || []).length + ' 讲';
  /* 状态栏只留常驻计数（正文就绪/块数/识别态），操作反馈走 Toast 通道 */
  const lectureStatus = (ready ? '正文就绪 · ' + blocks.length + ' 块' : '正文加载中…') + recognitionStatus;
  /* 汇总页的状态条换成汇总自己的计数：题数、分片数、首屏耗时都由实测得出 */
  const digestStatus =
    '汇总 · ' +
    (digest
      ? digest.items + ' 题 · ' + digest.chunks + ' 片 / ' + (digest.totalBytes / 1048576).toFixed(1) + ' MiB'
      : digestBusy
        ? '加载中'
        : '未取数') +
    (digestShownMs ? ' · 首屏 ' + (digestShownMs / 1000).toFixed(2) + 's' : '');
  /* 状态栏跟着活动页签走：讲次报就绪块数，汇总报题数与分片；进度写盘失败时补一句提示 */
  const statusText = (digestMode ? digestStatus : lectureStatus) + (progressStatus ? ' · ' + progressStatus : '');

  /* 一个页签都没开时的封面 */
  const emptyCover = h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, lt('emptyNoDocTabs')),
    h('div', null, '在左侧总目录里点一讲，或者点第一行的题目汇总页。'),
  );

  /* 工具栏折叠后的窄条：一个虚线按钮就是展开入口，标题栏保留当前上下文。
   * 全屏时四条工具栏一律收起（isBarCollapsed 把 fullscreen 并进来），这时不给展开入口——
   * 点了界面毫无变化，却把这一条写成折叠落盘；退出全屏按 bars 原样恢复。 */
  function renderStrip(name, label, leadText) {
    return h(
      'div',
      { className: 'mlp-strip', key: name },
      leadText ? h('span', { className: 'mlp-strip-text' }, leadText) : null,
      fullscreen
        ? null
        : tip(
            '展开' + label,
            h(
              'button',
              {
                className: 'mlp-strip-btn',
                type: 'button',
                onClick: () => toggleBar(name),
                'aria-expanded': false,
              },
              h(Chevron, { dir: 'down' }),
              h('span', null, label),
            ),
            name === 'status' ? 'top' : name === 'reader' ? 'bottom' : 'right',
          ),
    );
  }

  /* 工具栏折叠判定由 useLayoutState 的 isBarCollapsed 提供（全屏时四条工具栏一律收起） */
  const fullscreenBtn = tip(
    fullscreen ? '退出全屏（Esc）' : '收起侧栏与工具条、正文占满面板（Esc 退出）',
    h(
      'button',
      {
        className: 'mlp-btn',
        type: 'button',
        onClick: () => toggleFullscreen(),
        'aria-pressed': fullscreen,
      },
      fullscreen ? '退出全屏' : '全屏',
    ),
  );

  /* 本讲例题 / 本讲错题 / 本讲标记 三个下拉共用一层：内容分别是例题列表、错题列表、
   * 这一讲已有的标记（点一条跳过去，右侧可删）。下拉挂在按钮组下沿。 */
  const lecturePopKind =
    lecturePop === 'examples' || lecturePop === 'wrongbook' || lecturePop === 'marks' ? lecturePop : '';
  const lecturePopTitle =
    lecturePopKind === 'examples' ? '本讲例题' : lecturePopKind === 'wrongbook' ? '本讲错题' : '本讲标记';
  const lectureMarkRows = (markEntries || [])
    .filter((entry) => entry && entry.lecture === activeKey)
    .map((entry) =>
      h(
        'div',
        { className: 'mlp-listrow', key: entry.id },
        tip(
          '跳到这处标记',
          h(
            'button',
            {
              type: 'button',
              className: 'mlp-item',
              onClick: () => jumpFromLecturePop(entry.lecture, entry.blockId, entry.anchor),
            },
            h(
              'span',
              { className: 'mlp-list-main' },
              h('span', null, (entry.quote || entry.blockId || '').slice(0, 36)),
              h(
                'span',
                { className: 'mlp-meta-line' },
                (entry.color === 'amber' ? '黄' : '绿') + (entry.note ? ' · ' + entry.note : ''),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'mlp-rowacts' },
          tip(
            '删除这处标记',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                onClick: () => deleteMark(entry),
              },
              '删除',
            ),
          ),
        ),
      ),
    );
  const lectureMarksBody = !markEntries
    ? h('div', { className: 'mlp-empty' }, lt('loading'))
    : lectureMarkRows.length
      ? h('div', null, lectureMarkRows)
      : h('div', { className: 'mlp-empty' }, lt('emptyMarksDoc'));
  /* 加标记的唯一入口是正文右键菜单（MK_INJECT 只监听 contextmenu）：下拉头部把这一句写出来，
   * 免得用户在本层找不到「添加」就以为标记坏了。 */
  const lecturePopTip =
    lecturePopKind === 'marks'
      ? h('div', { className: 'mlp-lecpop-tip' }, '加标记：在正文里选中文字后点右键，选绿或黄。')
      : null;
  const lecturePopLayer = lecturePopKind
    ? h(
        'div',
        {
          className: 'mlp-lecpop',
          role: 'group',
          'aria-label': lecturePopTitle,
        },
        h(
          'div',
          { className: 'mlp-lecpop-head' },
          h('span', { className: 'mlp-lecpop-title' }, lecturePopTitle),
          h(
            'span',
            { className: 'mlp-lecpop-sub' },
            activeEntry ? activeEntry.title || activeEntry.outputFile || activeEntry.key : '未选讲次',
          ),
        ),
        lecturePopTip,
        h(
          'div',
          { className: 'mlp-lecpop-body' },
          lecturePopKind === 'examples'
            ? renderExamples(jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
            : lecturePopKind === 'wrongbook'
              ? renderWrongbook(jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
              : lectureMarksBody,
        ),
      )
    : null;

  /* 控件门控：正文没打开（页签全关）或讲次还没就绪时，六个依赖正文的按钮置灰，
   * 原因写进悬停提示（「先打开一讲」/「正文还没就绪」），不让用户逐个试出一条错误 Toast。
   * 与 TK-57 的能力裁剪并轨：能力清单在手且缺 search 时，「查询本篇」同样置灰并写明缺哪一项。 */
  const canUseDoc = !!activeDoc && (activeDoc.kind !== 'lecture' || ready);
  const docOffReason = canUseDoc ? '' : activeDoc ? '（正文还没就绪）' : '（先打开一讲）';
  const searchOff = !canUseDoc || !hasCapability('search');
  const searchOffReason = !searchOff ? '' : canUseDoc ? '（当前正文没有声明 search 能力）' : docOffReason;
  const readingGroup = h(
    'div',
    { className: 'mlp-group', role: 'group', 'aria-label': '阅读' },
    h('span', { className: 'mlp-group-label' }, '阅读'),
    /* 篇内搜索：输入框 + 「查询本篇」；关键词只在这一组里用，与侧栏「查询」那个跨讲检索框分开。
     * 清高亮那条路（框里留空再点一次）原先界面上没有任何提示，说明挂在要动手的那个框上；
     * 「查询本篇」按钮的悬停文案被 fe-d T-7 逐字锁定，不在这里改（置灰时只往后追加原因）。 */
    tip(
      '搜索关键词；框里留空再点「查询本篇」就是清掉本篇高亮',
      h('input', {
        className: 'mlp-input mlp-find',
        value: findText,
        placeholder: '本篇搜关键词',
        'aria-label': '本篇搜索关键词',
        onChange: (e) => setFindText(e.target.value),
        onKeyDown: (e) => {
          if (e.key === 'Enter') searchInLecture();
        },
      }),
    ),
    tip(
      '在当前讲次内搜索关键词，命中会高亮' + searchOffReason,
      h(
        'button',
        {
          className: 'mlp-btn',
          type: 'button',
          onClick: searchInLecture,
          disabled: searchOff,
        },
        '查询本篇',
      ),
    ),
    tip(
      '为当前位置加书签（可写备注）' + docOffReason,
      h(
        'button',
        {
          className: 'mlp-btn',
          type: 'button',
          onClick: openBookmarkDraft,
          disabled: !canUseDoc,
        },
        '添加书签',
      ),
    ),
    h(
      'span',
      { className: 'mlp-lecp' },
      /* 标记不再直接下笔：先列出本篇已有的标记；加标记在正文里选中文字后点右键*/
      tip(
        '列出本篇已有的标记' + docOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: !canUseDoc,
            'aria-pressed': lecturePopKind === 'marks',
            'aria-expanded': lecturePopKind === 'marks',
            onClick: () => toggleLecturePop('marks'),
          },
          '本篇标记',
        ),
      ),
      tip(
        '下拉列出本讲的例题' + docOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: !canUseDoc,
            'aria-pressed': lecturePopKind === 'examples',
            'aria-expanded': lecturePopKind === 'examples',
            onClick: () => toggleLecturePop('examples'),
          },
          '本讲例题',
        ),
      ),
      tip(
        '下拉列出本讲的错题' + docOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: !canUseDoc,
            'aria-pressed': lecturePopKind === 'wrongbook',
            'aria-expanded': lecturePopKind === 'wrongbook',
            onClick: () => toggleLecturePop('wrongbook'),
          },
          '本讲错题',
        ),
      ),
      lecturePopLayer,
    ),
    /* 本讲题目汇总：不开新页签，把当前这一讲切到汇总那一面，返回按钮在筛选条左侧 */
    tip(
      '把本讲切成本讲题目汇总（同一页签，不开新的）' + docOffReason,
      h(
        'button',
        {
          className: 'mlp-btn',
          type: 'button',
          disabled: !canUseDoc,
          'aria-pressed': digestMode === 'lecture',
          'aria-expanded': digestMode === 'lecture',
          onClick: showLectureDigest,
        },
        '本讲题目汇总',
      ),
    ),
  );

  const packGroup = h(
    'div',
    { className: 'mlp-group', role: 'group', 'aria-label': '正文风格与明暗' },
    h('span', { className: 'mlp-group-label' }, '风格'),
    h(
      'div',
      { className: 'mlp-pill', role: 'group', 'aria-label': '正文风格' },
      PACKS.map((p) =>
        tip(
          '切换正文风格：' + p.label,
          h(
            'button',
            {
              key: p.id,
              type: 'button',
              'aria-pressed': pack === p.id,
              onClick: () => choosePack(p.id),
            },
            p.label,
          ),
        ),
      ),
    ),
    /* aria-pressed 表达当前明暗态（与风格 pill 同口径），tooltip 在「切换正文明暗」
     * 基础上补齐切换目标，屏幕阅读器与悬停都能分清当前态与将切到的态。 */
    tip(
      '切换正文明暗' + (theme === 'dark' ? '：切换为正文明亮' : '：切换为正文暗色'),
      h(
        'button',
        {
          className: 'mlp-btn',
          type: 'button',
          'aria-pressed': theme === 'dark',
          onClick: toggleTheme,
        },
        theme === 'dark' ? '暗' : '亮',
      ),
    ),
  );

  const reservedGroup = h(
    'div',
    { className: 'mlp-group', role: 'group', 'aria-label': lt('reservedGroup') },
    h('span', { className: 'mlp-group-label' }, lt('reserved')),
    h(
      'div',
      { className: 'mlp-reserved' },
      RESERVED.map((item) =>
        tip(
          lt(item.key) + '：' + lt('reservedTip'),
          h('button', { key: item.id, type: 'button', 'aria-disabled': true }, lt(item.key)),
        ),
      ),
    ),
  );

  /* 一份讲次页签的正文：iframe 用回调 ref 登记进 frameMapRef，桥按节点取窗口。
   * 页签之间不卸载，切回来滚动位置、展开的解析、标记都还在。 */
  function frameRefFor(docId) {
    return (node) => {
      if (node) frameMapRef.current.set(docId, node);
      else frameMapRef.current.delete(docId);
    };
  }

  function renderDocBody(doc) {
    if (!doc || doc.kind !== 'lecture') return null;
    const docCover = doc.error
      ? h(
          'div',
          { className: 'mlp-cover' },
          h('strong', null, '正文取件失败'),
          h('div', null, String(doc.error.message || doc.error)),
          h(
            'div',
            { className: 'mlp-note' },
            '取件走 Host 的 readLectureFile(key)，需要构建产物与 manifest 对齐后再试。',
          ),
          /* 交代原因之后要给出路：失败态原先是死路，只能整块面板重开*/
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: () => retryDoc(doc.id),
            },
            '重试',
          ),
        )
      : h(
          'div',
          { className: 'mlp-cover' },
          h('strong', null, '正文加载中…'),
          h('div', null, (doc.label ? doc.label + ' · ' : '') + (doc.title || '')),
        );
    return h(ReaderFrame, {
      frameUrl: doc.error ? '' : doc.url || '',
      cover: docCover,
      frameRef: frameRefFor(doc.id),
      onLoad: () => onFrameLoad(doc.id),
    });
  }

  /* 汇总那一面：加载中显示分片进度，失败给文案与重试，空筛选给空态，
   * 有数据时是 srcdoc iframe。TK-73：这一层常驻挂载，切回不再重排版；
   * active 只决定「还没取数时给不给加载封面」，隐藏期间不给封面（层本身已 hidden）。 */
  function renderDigestLayer() {
    return h(DigestLayer, {
      digest,
      busy: digestBusy,
      error: digestError,
      src: digestSrc,
      active: !!digestMode,
      frameRef: digestFrameRef,
      onLoad: onDigestLoad,
      onRetry: () => loadDigest(digestQuery, { force: true }),
    });
  }

  /* 汇总筛选条：三项任一变化就重新取数（命中缓存则直接换文档，不发 RPC） */
  const digestMeta = digestBusy
    ? digestBusy.chunks
      ? '汇总加载中 第 ' + digestBusy.chunk + '/' + digestBusy.chunks + ' 片'
      : '汇总加载中…'
    : digestError
      ? '汇总加载失败'
      : !digest
        ? '汇总未取数'
        : digest.items +
          ' 题 · ' +
          digest.lectures +
          ' 讲 / ' +
          digest.chapters +
          ' 章 · ' +
          digest.chunks +
          ' 片 · ' +
          (digest.totalBytes / 1048576).toFixed(1) +
          ' MiB' +
          (digestShownMs ? ' · 首屏 ' + (digestShownMs / 1000).toFixed(2) + 's' : '') +
          ' · 取数 ' +
          (digest.fetchMs / 1000).toFixed(2) +
          's';

  const digestBar = h(DigestFilterBar, {
    filter: digestFilter,
    lectures,
    onFilter: updateDigestFilter,
    meta: digestMeta,
    mode: digestMode,
    onBack: backToLectureText,
    onAll: openDigestTab,
  });

  /* 篇内搜索导航（B7）：命中块数 / 处数与第几处一眼可见，上一处/下一处/清除都在这里 */
  const searchBar = h(SearchNavBar, {
    hits: searchHits,
    index: searchIndex,
    active: !digestMode,
    onPrev: (i) => gotoSearchHit(i - 1),
    onNext: (i) => gotoSearchHit(i + 1),
    onOpenList: () => switchSideView('search'),
    onClear: clearSearch,
    onKeyNav: searchBarKeyNav,
  });

  /* 书签备注弹层（B2）：宿主 Modal 可用时迁宿主 Modal（普通模态 + Input 字段）；
   * 不可用时回退自绘层，由 attachModalA11y 补 aria-modal / Esc / 焦点陷阱 / 焦点归还。 */
  const HostModal = hostComp('Modal');
  const HostInput = hostComp('Input');
  const HostSwitch = hostComp('Switch');
  const bookmarkDraftInput = bookmarkDraft
    ? HostInput
      ? h(HostInput, {
          value: bookmarkDraft.note,
          autoFocus: true,
          placeholder: '备注（可留空）',
          onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
          onKeyDown: (e) => {
            if (e.key === 'Enter') saveBookmarkDraft(true);
            else if (e.key === 'Escape') setBookmarkDraft(null);
          },
        })
      : h('input', {
          className: 'mlp-input',
          value: bookmarkDraft.note,
          autoFocus: true,
          placeholder: '备注（可留空）',
          onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
          onKeyDown: (e) => {
            if (e.key === 'Enter') saveBookmarkDraft(true);
            else if (e.key === 'Escape') setBookmarkDraft(null);
          },
        })
    : null;
  const bookmarkDraftFooter = bookmarkDraft
    ? h(
        'div',
        { className: 'mlp-pop-acts' },
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: bookmarkSaving,
            onClick: () => saveBookmarkDraft(true),
          },
          bookmarkDraft.id ? '保存备注' : '保存书签',
        ),
        bookmarkDraft.id
          ? null
          : h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: bookmarkSaving,
                onClick: () => saveBookmarkDraft(false),
              },
              '不写备注',
            ),
        h('button', { className: 'mlp-btn', type: 'button', onClick: () => setBookmarkDraft(null) }, '取消'),
      )
    : null;
  /* 宿主 Modal 抛错时回退下面这层自绘弹层（同一份 draft 状态与 a11y 挂点） */
  const bookmarkDrawn = bookmarkDraft
    ? h(
        'div',
        {
          className: 'mlp-pop',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '书签备注',
          ref: bookmarkDialogRef,
        },
        h(
          'div',
          { className: 'mlp-pop-head' },
          h('span', { className: 'mlp-pop-title' }, bookmarkDraft.id ? '书签备注' : '加书签'),
          tip(
            '关闭',
            h(
              'button',
              {
                className: 'mlp-icon-btn',
                type: 'button',
                'aria-label': '关闭',
                onClick: () => setBookmarkDraft(null),
              },
              '×',
            ),
          ),
        ),
        h('div', { className: 'mlp-pop-sub' }, bookmarkDraft.title + ' · ' + bookmarkDraft.lecture),
        bookmarkDraftInput,
        bookmarkDraftFooter,
      )
    : null;
  const bookmarkLayer = HostModal
    ? hostSafe(
        h(HostModal, {
          open: !!bookmarkDraft,
          onClose: () => setBookmarkDraft(null),
          title: bookmarkDraft && bookmarkDraft.id ? '书签备注' : '加书签',
          description: bookmarkDraft ? bookmarkDraft.title + ' · ' + bookmarkDraft.lecture : '',
          children: bookmarkDraftInput,
          footer: bookmarkDraftFooter,
        }),
        bookmarkDrawn,
      )
    : bookmarkDrawn;

  /* 错题重做遮罩（B9）：宿主原生 Modal（非 headless）渲染遮罩/标题栏/关闭钮/description/footer；
   * 回退自绘 veil 同样补焦点陷阱/Esc/归还。
   * 判分面内嵌只读题目摘要——「重做」打开的就是这一道题的判分面，题目、讲次、难度、
   * 阶段、到期与遗忘次数都写进 description，判分前不必退回列表去认是哪一题。摘要走宿主 Modal 的
   * description（不塞 children），HOSTFIT T-7 的断言面（title/description/footer/closeLabel）保持原样。 */
  const redoEntry = redoItem && redoItem.entry;
  const redoQuestion = redoEntry ? redoEntry.label || redoEntry.blockId || '未命名题目' : '';
  const redoMeta = redoEntry
    ? '题目「' +
      redoQuestion +
      '」 · ' +
      lectureLabelOf(redoEntry.lecture) +
      (redoEntry.difficulty ? ' · ' + (DIFF_LABEL[redoEntry.difficulty] || redoEntry.difficulty) : '') +
      ' · 第 ' +
      String((redoEntry.review && redoEntry.review.stage) || 0) +
      ' 阶段' +
      (redoEntry.review && redoEntry.review.lapses ? ' · 遗忘 ' + redoEntry.review.lapses + ' 次' : '')
    : '';
  const redoDueText = redoEntry ? dueLabel(redoEntry.review && redoEntry.review.dueAt) : '';
  const redoHint = '先在正文里独立做一遍，再回到这一面判分：答对推进阶段并拉长间隔，答错阶段归零、记为一次遗忘。';
  const redoTitle = redoEntry ? '重做 · ' + redoQuestion : '重做错题';
  const redoDescription = redoEntry ? redoMeta + ' · ' + redoDueText + '。' + redoHint : '';
  const redoFooter = redoEntry
    ? h(
        'div',
        { className: 'mlp-pop-acts' },
        tip(
          '回到正文这道题',
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: () => {
                setRedoItem(null);
                openAndJump(redoEntry.lecture, redoEntry.blockId, '');
              },
            },
            '看原题',
          ),
        ),
        tip(
          '判为答错：阶段归零、记一次遗忘',
          h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, false) }, '答错'),
        ),
        tip(
          '判为答对：推进阶段、拉长间隔',
          h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, true) }, '答对'),
        ),
      )
    : null;
  /* 宿主 Modal 抛错时回退下面这层自绘 veil（同一份 redo 状态与 a11y 挂点） */
  const redoDrawn = redoItem
    ? h(
        'div',
        {
          className: 'mlp-veil',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '重做错题',
          ref: redoDialogRef,
        },
        h(
          'div',
          { className: 'mlp-veil-card' },
          h(
            'div',
            { className: 'mlp-pop-head' },
            h('span', { className: 'mlp-pop-title' }, '重做 · ' + redoQuestion),
            tip(
              '关闭',
              h(
                'button',
                {
                  className: 'mlp-icon-btn',
                  type: 'button',
                  'aria-label': '关闭',
                  onClick: () => setRedoItem(null),
                },
                '×',
              ),
            ),
          ),
          h('div', { className: 'mlp-pop-sub' }, redoMeta),
          h('div', { className: 'mlp-veil-hint' }, redoDueText + '。' + redoHint),
          redoFooter,
        ),
      )
    : null;
  const redoLayer = HostModal
    ? hostSafe(
        h(HostModal, {
          open: !!redoItem,
          onClose: () => setRedoItem(null),
          title: redoTitle,
          closeLabel: '关闭',
          description: redoDescription,
          footer: redoFooter,
        }),
        redoDrawn,
      )
    : redoDrawn;

  /* Toast 栈：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */
  const toastStack = h(ToastStackView, { toasts, onDismiss: dismissToast });

  return h(
    'div',
    {
      className: 'mlp-root',
      'data-sidebar': sidebarOpen ? 'open' : 'closed',
      'data-fullscreen': fullscreen ? 'true' : 'false',
    },
    /* 讲内目录里的公式用单文件自带的 KaTeX 样式渲染，卸载面板即移除 */
    katexCss ? h('style', { key: 'katex-css', dangerouslySetInnerHTML: { __html: katexCss } }) : null,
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
      PanelSidebar,
      { panel },
      h(
        'aside',
        { className: 'mlp-book', 'aria-hidden': !sidebarOpen, 'aria-label': '讲义目录' },
        h(
          'div',
          { className: 'mlp-book-inner' },
          h(
            'div',
            { className: 'mlp-book-title' },
            h('span', { className: 'mlp-book-name' }, h(BookIcon), h('span', null, '高数讲义')),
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
            ? renderStrip('query', '检索与识别', '')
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

          /* 视图切换（B4）：目录 / 书签 / 标记 / 进度 / 识别 / 搜索平级，
           * 搜索无命中时置灰并显示 0（清除命中会自动回目录），不让人点进说不清状态的空视图。 */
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
                    disabled: sideViewIdle(item),
                    onClick: () => switchSideView(item.id),
                  },
                  sideViewText(item),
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
              ? renderStrip('tabs', '页签', '视图 · ' + (view.titleFrom === 'side' ? sideLabel : tabLabel))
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
    ),

    h(
      'section',
      { className: 'mlp-reader', 'aria-label': '正文' },
      /* 工具栏三：正文工具条（两行：页签栏 / 阅读、风格、预留） */
      h(
        PanelToolbar,
        { panel },
        isBarCollapsed('reader')
          ? h(
              'div',
              { className: 'mlp-strip' },
              h('span', { className: 'mlp-strip-text' }, docTitleText),
              tip(
                fullscreen ? '退出全屏（Esc）' : '收起侧栏与工具条、正文占满面板（Esc 退出）',
                h(
                  'button',
                  {
                    className: 'mlp-strip-btn',
                    type: 'button',
                    onClick: () => toggleFullscreen(),
                  },
                  fullscreen ? '退出全屏' : '全屏',
                ),
              ),
              /* 全屏下不给「展开工具条」入口（点了没反应还会把折叠标记写进 bars） */
              fullscreen
                ? null
                : tip(
                    '展开正文工具条',
                    h(
                      'button',
                      {
                        className: 'mlp-strip-btn',
                        type: 'button',
                        onClick: () => toggleBar('reader'),
                        'aria-expanded': false,
                      },
                      h(Chevron, { dir: 'down' }),
                      h('span', null, '工具条'),
                    ),
                  ),
            )
          : h(
              'div',
              { className: 'mlp-bar' },
              h(
                'div',
                { className: 'mlp-bar-row' },
                docStrip,
                h(
                  'div',
                  { className: 'mlp-group', role: 'group', 'aria-label': '视图' },
                  fullscreenBtn,
                  tip(
                    '收起正文工具条',
                    h(
                      'button',
                      {
                        className: 'mlp-icon-btn',
                        type: 'button',
                        onClick: () => toggleBar('reader'),
                        'aria-label': '收起正文工具条',
                        'aria-expanded': true,
                      },
                      h(Chevron, { dir: 'up' }),
                    ),
                  ),
                ),
              ),
              h('div', { className: 'mlp-bar-row' }, readingGroup, packGroup, reservedGroup),
            ),
      ),

      /* 汇总筛选条贴着正文上沿：本讲那一面最左是返回正文的按钮，讲次位置换成「查看所有讲次题目汇总」 */
      digestMode ? digestBar : null,
      /* 篇内搜索导航：有命中时贴在正文上方 */
      searchBar,

      h(
        PanelContent,
        { panel },
        h(
          'div',
          { className: 'mlp-frame' },
          /* 汇总页签没有自己的正文层（它的内容在下面那一层），所以这里只按讲次页签铺；
           * 汇总页签的 aria-controls 指向汇总层。 */
          docTabs
            .filter((doc) => doc.kind !== 'digest')
            .map((doc) =>
              h(
                'div',
                {
                  key: doc.id,
                  className: 'mlp-layer',
                  /* 正文层就是对应页签的 tabpanel（读屏按 aria-controls / aria-labelledby 双向对上），
                   * 切走的那一层同步 hidden（与 data-hidden 同一判据，样式与无障碍树不分叉）。 */
                  role: 'tabpanel',
                  id: docLayerId(doc.id),
                  'aria-labelledby': docTabId(doc.id),
                  tabIndex: 0,
                  'data-hidden': doc.id !== docActive || digestMode ? '1' : '0',
                  hidden: doc.id !== docActive || !!digestMode,
                },
                renderDocBody(doc),
              ),
            ),
          /* 汇总层常驻（不随 digestMode 条件挂载），切走只换 hidden——
           * 条件卸载会把已排版的 400 题整棵 DOM 丢掉，切回来要重解析 srcdoc 并重排。 */
          h(
            'div',
            {
              className: 'mlp-layer',
              role: 'tabpanel',
              id: 'mlp-doclayer-digest',
              'aria-labelledby': digestTabId || undefined,
              'aria-label': digestTabId ? undefined : '本讲题目汇总',
              tabIndex: 0,
              'data-hidden': digestMode ? '0' : '1',
              hidden: !digestMode,
            },
            renderDigestLayer(),
          ),
          docTabs.length ? null : h('div', { className: 'mlp-layer' }, emptyCover),
        ),
      ),

      /* 工具栏四：底部状态条 */
      h(
        PanelStatusBar,
        { panel },
        isBarCollapsed('status')
          ? renderStrip('status', '状态栏', '')
          : h(
              'div',
              { className: 'mlp-status' },
              h('span', { className: 'mlp-status-text' }, statusText),
              tip(
                '构建版本（真机判据）',
                h('span', { className: 'mlp-status-stamp' }, resolveBuildStamp(BUILD_STAMP_INJECT)),
                'top',
              ),
              tip(
                '收起状态栏',
                h(
                  'button',
                  {
                    className: 'mlp-icon-btn',
                    type: 'button',
                    onClick: () => toggleBar('status'),
                    'aria-label': '收起状态栏',
                    'aria-expanded': true,
                  },
                  h(Chevron, { dir: 'down' }),
                ),
                'top',
              ),
            ),
      ),
    ),

    /* 弹层：书签备注与错题重做（挂在面板根上，全屏时也不被裁掉） */
    h(PanelModals, { panel }, toastStack, bookmarkLayer, redoLayer),
  );
}

function panelOperationHandlers(panelRef) {
  const panel = () => panelRef.current;
  const lectureEntry = (key) => {
    const entry = (panel().lectures || []).find((item) => item.key === key);
    if (!entry) throw new OperationError('not-found', `lecture ${key} not in index`, { lecture: key });
    return entry;
  };
  const openTabs = () =>
    panel().docTabsRef.current.map((doc) => ({
      kind: doc.kind,
      key: doc.key || '',
      view: doc.view === 'summary' ? 'digest' : 'text',
    }));
  const requireCapability = (name) => {
    if (!panel().hasCapability(name))
      throw new OperationError('capability-unsupported', `current frame lacks ${name}`, { capability: name });
  };
  return {
    'nav.tab': ({ action, target, key, view }) => {
      const p = panel();
      const before = p.docActiveRef.current;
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
      return {
        activeKey: p.docActiveRef.current,
        openTabs: openTabs(),
        changed: before !== p.docActiveRef.current || action === 'open',
      };
    },
    'nav.jump': async ({ lecture, blockId, anchor, ratio }) => {
      const p = panel();
      const entry = lectureEntry(lecture);
      const wasOpen = p.docTabsRef.current.some((doc) => doc.kind === 'lecture' && doc.key === lecture);
      if (ratio === undefined) p.openAndJump(lecture, blockId || '', anchor || '');
      else {
        p.openLecture(entry, false);
        const target = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture);
        if (target) {
          const bridge = p.bridgeFor(target.id);
          const value = Math.max(0, Math.min(1, Number(ratio)));
          await bridge.request('frame', { action: 'scroll', scrollRatio: value }, 3000);
        }
      }
      const doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture);
      const located =
        ratio !== undefined
          ? !!(doc && doc.ready)
          : !!(doc && doc.ready && (await p.jumpToBlock(blockId || '', anchor || '', doc.id)));
      return {
        found: located,
        blockId: blockId || '',
        lecture,
        tabOpened: !wasOpen,
      };
    },
    'nav.sideView': ({ view, level, tab }) => {
      if (view === 'fulltext' || view === 'stats' || view === 'editMode') {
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
      if (key === 'pack') {
        if (!['lecture-paper', 'host'].includes(value)) throw new OperationError('bad-request', 'invalid pack');
        p.choosePack(value);
      } else if (key === 'theme') {
        if (!['light', 'dark'].includes(value)) throw new OperationError('bad-request', 'invalid theme');
        p.setTheme(value);
        writeLS(LS.theme, value);
        p.bridgesRef.current.forEach((bridge) => {
          bridge.send('theme-sync', { theme: value });
          syncFrameHostTokens(bridge);
        });
      } else if (key === 'fullscreen') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'fullscreen must be boolean');
        p.toggleFullscreen(value);
      } else if (key === 'sidebar') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'sidebar must be boolean');
        p.toggleSidebar(value);
      } else if (key === 'tocExamples') {
        if (typeof value !== 'boolean') throw new OperationError('bad-request', 'tocExamples must be boolean');
        p.setShowExamples(value);
        writeLS(LS.tocExamples, value ? '1' : '0');
      } else if (key === 'bars') {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new OperationError('bad-request', 'bars must be an object');
        for (const name of ['query', 'tabs', 'reader', 'status']) {
          if (typeof value[name] !== 'boolean') throw new OperationError('bad-request', `bars.${name} must be boolean`);
          const collapsed = p.isBarCollapsed(name);
          if (collapsed === value[name]) p.toggleBar(name);
        }
      }
      return { key, value, applied: true, syncedTabs: p.bridgesRef.current.size };
    },
    'ui.toast': ({ text, tone, sticky, action }) => {
      const p = panel();
      const toastId = p.pushToast(text, tone, {
        sticky,
        action: action ? { label: action.label, onClick: () => p.api.call('dataUndo', action.params) } : null,
      });
      return { shown: true, toastId };
    },
  };
}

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
        bars: p.bars || {},
        tocExamples: p.showExamples,
        editMode: false,
        shortcuts: [],
      },
    };
    try {
      await p.api.call('stateReport', params);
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
  ]);
  Object.assign(panel, { aiOperationBus: busRef.current, reportState });
}

function createPanel(ctx) {
  const api = createApi(ctx);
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
    const [digest, setDigest] = useState(null);
    const [digestSrc, setDigestSrc] = useState('');
    const [digestBusy, setDigestBusy] = useState(null);
    const [digestError, setDigestError] = useState('');
    const [digestShownMs, setDigestShownMs] = useState(0);
    /* 题目汇总页的侧栏目录：按这份汇总文档的实际结构抽（讲为组、题为行），
     * 换筛选或换文档就清空重建，避免目录与正文对不上。 */
    const [digestTocGroups, setDigestTocGroups] = useState(null);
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
    /* 侧栏视图（task-28）：toc / bookmarks / marks / progress / recognition / search。
     * 读侧只认白名单里的 id，与写侧同一个判定函数。 */
    const [sideView, setSideView] = useState(() => {
      const saved = readLS(LS.sideView, 'toc');
      return isSideView(saved) ? saved : 'toc';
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
     * 内容就是原来「例题」「错题」页签那套列表组件，只是打开时把讲次筛选落到当前这一讲。 */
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
      digest,
      setDigest,
      digestSrc,
      setDigestSrc,
      digestBusy,
      setDigestBusy,
      digestError,
      setDigestError,
      digestShownMs,
      setDigestShownMs,
      digestTocGroups,
      setDigestTocGroups,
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
    usePanelLearning(panel);
    usePanelAiOperations(panel);
    return usePanelComposition(panel);
  };
}
