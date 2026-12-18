/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 壳②：正文工具条（TK-21）────────────────────────────────────────────
 * 页签栏 / 阅读组（篇内搜索、添加书签、三个本讲下拉、本讲题目汇总）/ 风格组 / 预留组 /
 * 本讲下拉层 / 汇总筛选条 / 篇内搜索命中条，全部搬进本壳；壳只读 PANEL_TOOLBAR_PROPS 里的键。 */

const PANEL_TOOLBAR_PROPS = [
  'activeDoc',
  'activeEntry',
  'activeKey',
  'ready',
  'hasCapability',
  'isBarCollapsed',
  'fullscreen',
  'toggleFullscreen',
  'toggleBar',
  'groupKeyNav',
  'docTabs',
  'docActive',
  'docTabsRef',
  'docActiveRef',
  'activateDoc',
  'closeDoc',
  'exitQuery',
  'findText',
  'setFindText',
  'searchInLecture',
  'searchBusy',
  'openBookmarkDraft',
  'lecturePop',
  'toggleLecturePop',
  'popFilter',
  'updatePopFilter',
  'showLectureDigest',
  'digestMode',
  'pack',
  'choosePack',
  'theme',
  'toggleTheme',
  'digestFilter',
  'lectures',
  'updateDigestFilter',
  'backToLectureText',
  'openDigestTab',
  'digestLecture',
  'digestBook',
  'digestBookSrc',
  'digestBookBusy',
  'digestBookError',
  'digestBookShownMs',
  'digestBookToc',
  'digestLec',
  'searchHits',
  'searchIndex',
  'gotoSearchHit',
  'clearSearch',
  'searchBarKeyNav',
  'markEntries',
  'jumpFromLecturePop',
  'deleteMark',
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
];

const PanelToolbar = memo(function PanelToolbar(props) {
  const panel = props.panel;
  const surface = pickPanelSurface(panel, PANEL_TOOLBAR_PROPS);
  const {
    activeDoc,
    activeEntry,
    activeKey,
    ready,
    hasCapability,
    isBarCollapsed,
    fullscreen,
    toggleFullscreen,
    toggleBar,
    groupKeyNav,
    docTabs,
    docActive,
    docTabsRef,
    docActiveRef,
    activateDoc,
    closeDoc,
    exitQuery,
    findText,
    setFindText,
    searchInLecture,
    searchBusy,
    openBookmarkDraft,
    lecturePop,
    toggleLecturePop,
    popFilter,
    updatePopFilter,
    showLectureDigest,
    digestMode,
    pack,
    choosePack,
    theme,
    toggleTheme,
    digestFilter,
    lectures,
    updateDigestFilter,
    backToLectureText,
    openDigestTab,
    searchHits,
    searchIndex,
    gotoSearchHit,
    clearSearch,
    searchBarKeyNav,
    markEntries,
    jumpFromLecturePop,
    deleteMark,
  } = surface;

  const titleText = activeEntry ? activeEntry.title || activeEntry.outputFile : SUBJECT.displayName.zh;

  /* 正文页签栏：讲次、题目汇总页、查询结果共用一条，一个页签一份正文。
   * 讲次页签写全名（第N讲 + 讲名）；同一个讲次再点一次只切过去；
   * × 只在两个以上页签时出现，免得只有一个时误关；单页签取件失败是例外——
   * 那时封面只有重试、没有别的出路，得让它也能关。 */
  const docTitleText = activeDoc ? docTitleOf(activeDoc) : titleText;
  /* 题目汇总层与「题目汇总页」页签同样一对一。本讲汇总面没有独立页签（页签就是这一讲本身），
   * 那一面改用 aria-label 标注来源，否则读屏只听到一个没有名字的 tabpanel。 */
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
  /* D-31 / U-08：关闭页签后把焦点交给相邻页签（右邻优先，越界取左邻）；关闭动作成功后
   * 由 React commit 再聚焦目标节点，避免焦点掉到 body。 */
  const nextTabIdAfterClose = (id) => {
    const list = docTabsRef.current || [];
    const index = list.findIndex((doc) => doc.id === id);
    const rest = list.filter((doc) => doc.id !== id);
    if (!rest.length) return '';
    const at = index < 0 ? 0 : Math.min(index, rest.length - 1);
    return rest[at].id;
  };
  const closeDocAndRefocus = (id) => {
    const nextId = nextTabIdAfterClose(id);
    closeDoc(id);
    if (nextId && typeof setTimeout === 'function') {
      setTimeout(() => {
        focusDocTab(nextId);
      }, 0);
    }
  };
  const docStripKeyNav = (e) => {
    /* 活动页签上 Delete/Backspace 关闭当前页签（× 在 roving tabindex 之外，键盘唯一入口）。 */
    if (e && (e.key === 'Delete' || e.key === 'Backspace')) {
      const activeId = docActiveRef.current;
      if (!activeId) return;
      e.preventDefault();
      closeDocAndRefocus(activeId);
      return;
    }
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
                  'aria-keyshortcuts': 'Delete',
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
                  '关闭页签：' + docTitleOf(doc),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'mlp-doctab-x',
                      'aria-label': '关闭页签：' + docTitleOf(doc),
                      tabIndex: -1,
                      onClick: (ev) => {
                        if (ev && ev.stopPropagation) ev.stopPropagation();
                        closeDocAndRefocus(doc.id);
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
      ? h('div', { className: 'mlp-pop-scroll' }, lectureMarkRows)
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
        /* 滚动所有者唯一：不再中转层 .mlp-lecpop-body。例题列表视口自承滚动（mlp-pop-list →
         * 内部 .mlp-ex-viewport）；错题/标记纯列表由列表根 mlp-pop-scroll 自承滚动。 */
        lecturePopKind === 'examples'
          ? examplesListNode(surface, jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
          : lecturePopKind === 'wrongbook'
            ? wrongbookListNode(surface, jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
            : lectureMarksBody,
      )
    : null;

  /* 控件门控：正文没打开（页签全关）或讲次还没就绪时，六个依赖正文的按钮置灰，
   * 原因写进悬停提示（「先打开一讲」/「正文还没就绪」），不让用户逐个试出一条错误 Toast。
   * 与 TK-57 的能力裁剪并轨：能力清单在手且缺 search 时，「查询本篇」同样置灰并写明缺哪一项。 */
  const canUseDoc = !!activeDoc && (activeDoc.kind !== 'lecture' || ready);
  const docOffReason = canUseDoc ? '' : activeDoc ? '（正文还没就绪）' : '（先打开一讲）';
  /* TK-6：汇总页签显示期间 activeKey 仍是上一个讲次（activateDoc 只在讲次页签更新它），
   * 「本篇标记 / 本讲例题 / 本讲错题」三个下拉会列出上一讲内容，故单独门控：只在
   * 「讲次页签且正文就绪」时可点。canUseDoc 口径不动——「添加书签」与「本讲题目汇总」继续用它。 */
  const lecturePopOff = !(activeDoc && activeDoc.kind === 'lecture' && ready);
  const lecturePopOffReason = !lecturePopOff
    ? ''
    : !activeDoc
      ? '（先打开一讲）'
      : activeDoc.kind !== 'lecture'
        ? '（汇总页签下不可用，回到讲次后再用）'
        : '（正文还没就绪）';
  const searchOff = !canUseDoc || !hasCapability('search');
  const searchOffReason = !searchOff ? '' : canUseDoc ? '（当前正文没有声明 search 能力）' : docOffReason;
  const readingGroup = h(
    'div',
    { className: 'mlp-group', role: 'group', 'aria-label': '阅读' },
    h('span', { className: 'mlp-group-label' }, '阅读'),
    /* 篇内搜索：输入框 + 「查询本篇」；关键词只在这一组里用，与侧栏「查询」那个跨讲检索框分开。
     * 清高亮那条路（框里留空再点一次）界面上没有任何提示，说明挂在要动手的那个框上；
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
      '在当前讲次内搜索关键词，命中会高亮' + searchOffReason + (searchBusy ? '（正在查询…）' : ''),
      h(
        'button',
        {
          className: 'mlp-btn',
          type: 'button',
          onClick: searchInLecture,
          /* UX-6：请求在飞时置灰，连点与连按回车只剩一次在飞（守卫在 state 层，按钮只是让状态可见） */
          disabled: searchOff || searchBusy,
          'aria-busy': searchBusy ? 'true' : undefined,
        },
        /* UX-10（用户要求）：按钮文案从「查询本篇」改成「查询」，与侧栏「查询」同词；
         * 悬停文案仍是 fe-d T-7 锁定的那一句，不改。 */
        '查询',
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
        '列出本篇已有的标记' + lecturePopOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: lecturePopOff,
            'aria-pressed': lecturePopKind === 'marks',
            'aria-expanded': lecturePopKind === 'marks',
            onClick: () => toggleLecturePop('marks'),
          },
          '本篇标记',
        ),
      ),
      tip(
        '下拉列出本讲的例题' + lecturePopOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: lecturePopOff,
            'aria-pressed': lecturePopKind === 'examples',
            'aria-expanded': lecturePopKind === 'examples',
            onClick: () => toggleLecturePop('examples'),
          },
          '本讲例题',
        ),
      ),
      tip(
        '下拉列出本讲的错题' + lecturePopOffReason,
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: lecturePopOff,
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
          h('button', { key: item.id, type: 'button', disabled: true }, lt(item.key)),
        ),
      ),
    ),
  );

  /* 汇总筛选条：三项任一变化就重新取数（命中缓存则直接换文档，不发 RPC） */
  const digestBar = h(DigestFilterBar, {
    filter: digestFilter,
    lectures,
    onFilter: updateDigestFilter,
    meta: digestMetaOf(activeDigestInstOf(surface)),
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
    onClear: clearSearch,
    onKeyNav: searchBarKeyNav,
  });

  return h(
    React.Fragment,
    null,
    /* 工具栏三：正文工具条（两行：页签栏 / 阅读、风格、预留） */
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
                    'aria-label': '展开正文工具条',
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
    /* 汇总筛选条贴着正文上沿：本讲那一面最左是返回正文的按钮，讲次位置换成「查看所有讲次题目汇总」 */
    digestMode ? digestBar : null,
    /* 篇内搜索导航：有命中时贴在正文上方 */
    searchBar,
  );
});
