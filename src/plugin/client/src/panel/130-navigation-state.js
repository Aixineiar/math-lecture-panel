/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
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
    panelEventRef,
    paneRef,
    patchActive,
    patchDoc,
    pushToast,
    queryOn,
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

  const goLevel = useCallback((level) => {
    setNavLevel(level);
    writeLS(LS.level, level);
  }, []);

  /* 题目汇总页：正文区的一个页签，已经开着就切过去，不重复建。
   * 进来就停在汇总目录这一层（与讲次页 drill 到讲内目录同口径），
   * 从总目录档再点入口也回到汇总目录，不停在上一层。 */
  const openDigestTab = useCallback(() => {
    goLevel('lecture');
    const open = docTabsRef.current.find((item) => item.kind === 'digest');
    if (open) {
      activateDoc(open.id);
      return;
    }
    docSeqRef.current += 1;
    const id = 'doc' + docSeqRef.current;
    docTabsRef.current = docTabsRef.current.concat([
      {
        id,
        kind: 'digest',
        title: '题目汇总页',
        ready: true,
      },
    ]);
    setDocTabs(docTabsRef.current);
    docActiveRef.current = id;
    setDocActive(id);
    setTab(TAB_DIGEST);
  }, [activateDoc, goLevel]);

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

  /* 页签写盘：开过哪些讲、哪个是活动页签。用户把页签全关了也照实记下来，下次不再恢复。 */
  useEffect(() => {
    if (!docTabs.length) {
      if (docHadTabsRef.current) writeLS(LS.docTabs, JSON.stringify({ active: 0, tabs: [] }));
      return;
    }
    docHadTabsRef.current = true;
    const active = docTabs.findIndex((item) => item.id === docActive);
    try {
      writeLS(
        LS.docTabs,
        JSON.stringify({
          active: active < 0 ? 0 : active,
          tabs: docTabs.map((item) => ({
            kind: item.kind === 'digest' ? 'digest' : 'lecture',
            key: item.key || '',
            view: item.view === 'summary' ? 'summary' : 'reader',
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

  /* 汇总页的「返回总目录」只在页内回书面级层级。
   * 原先顺手激活最近一讲的正文页签，用户点一次就离开了汇总页；现在与讲次页的
   * 「返回总目录」同口径——只改 navLevel，侧栏换总目录，正文区与活动页签都不动。 */
  const backToCatalog = useCallback(() => {
    goLevel('book');
  }, [goLevel]);

  /* 篇内搜索：命中在 iframe 内高亮，命中块清单由正文回包（hits[].count/snippets）。
   * 关键词来自「阅读」组自己的输入框（findText），与侧栏「查询」那个跨讲检索框分开。
   * total 是命中块数，不是「处」：两样分开报。空查询要真的把正文高亮拆掉。 */
  const searchInLecture = useCallback(async () => {
    const bridge = bridgeRef.current;
    /* 正文没声明 search 能力时按钮已置灰，这里再挡一次——回车与旧的入口都走这条路，
     * 免得用户看不到按钮状态时又吃一条「没有回包」的超时错。 */
    if (!hasCapability('search')) {
      pushToast('本篇搜索不可用：当前正文没有声明 search 能力', 'error');
      return;
    }
    const text = findText.trim();
    if (!text) {
      await bridge.request('search', { query: '', limit: 1 }, 2000);
      setSearchHits([]);
      setSearchIndex(0);
      pushToast('已清除本篇搜索高亮', 'info');
      return;
    }
    const res = await bridge.request('search', { query: text, limit: 200 }, 4000);
    if (!res || res.ok === false) {
      pushToast('本篇搜索没有回包，先在左侧讲次里打开一讲', 'error');
      return;
    }
    const hits = Array.isArray(res.hits) ? res.hits : [];
    const blockCount = hits.length;
    const spotCount = hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0);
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
  }, [findText, jumpToBlock, patchActive, hasCapability, pushToast]);

  /* 清除命中：正文拆高亮，面板两份状态一起清（B7） */
  const clearSearch = useCallback(async () => {
    await bridgeRef.current.request('search', { query: '', limit: 1 }, 2000);
    setSearchHits([]);
    setSearchIndex(0);
    pushToast('已清除本篇搜索高亮', 'info');
  }, []);

  /* 查询是临时态。视图按钮、页签按钮与「×」共用这一个退出动作，
   * 免得三条入口语义不一致（点视图/页签要真的离开查询面）。 */
  const exitQuery = useCallback(() => {
    setQueryOn(false);
    setQueryResult(null);
  }, []);

  /* 查询：结果直接铺在侧栏目录的位置上（不换页签、不占正文），导航头给「查询」+ 关闭叉。
   * 与 loadExamples 同口径的序号守卫——连续两次查询只让最新那次落渲染。
   * 用户「第3讲」回车后立刻改成「第5讲 例5.2」再回车，慢的那条旧结果晚到时直接丢弃，
   * 查询框里的文本与侧栏显示的命中不会对不上。 */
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
    try {
      const result = await api.query(text);
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult(result || null);
    } catch (err) {
      if (!querySeqRef.current.isLatest(seq)) return;
      setQueryResult({ error: errText(err) });
    } finally {
      if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
    }
  }, [queryText, exitQuery]);

  /* 查询是临时态：点视图即退出（与「×」同语义）；TK-52 无命中不进搜索视图；
   * 落盘只写白名单内的值，读侧用同一个 isSideView。 */
  const switchSideView = useCallback(
    (next) => {
      if (!isSideView(next)) return;
      if (next === 'search' && !searchHits.length) return;
      setQueryOn(false);
      setQueryResult(null);
      setSideView(next);
      writeLS(LS.sideView, next);
    },
    [searchHits.length],
  );

  /* 命中只存在内存里（正文桥的回包不落盘），清空命中或重载后恢复到一个没有命中的
   * 搜索视图时，侧栏不留空视图——退回目录，用户不会对着空白猜"现在在哪个视图"。 */
  useEffect(() => {
    if (sideView === 'search' && !searchHits.length) switchSideView('toc');
  }, [sideView, searchHits, switchSideView]);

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
   * 不回写 LS——下拉是浏览动作，原先它把讲次写进 example-filter/wrongbook-filter，切页签后列表只剩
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
   * panel-event 上报（task-18），这里只在弹层打开期间装回调和卸载时清掉。 */
  useEffect(() => {
    if (!lecturePop) return undefined;
    const onDown = (ev) => {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.mlp-lecp, .mlp-lecpop')) return;
      setLecturePop(null);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') setLecturePop(null);
    };
    const onPanelEvent = (payload) => {
      const name = payload && payload.name;
      if (name === 'pointerdown' || name === 'escape') setLecturePop(null);
    };
    panel.panelEventRef = panelEventRef;
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    panelEventRef.current = onPanelEvent;
    return () => {
      panelEventRef.current = null;
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [lecturePop, panelEventRef]);

  /* 搜索命中：上一处 / 下一处 / 点列表项；导航后焦点落到当前命中行 */
  const gotoSearchHit = useCallback(
    (index) => {
      if (!searchHits.length) return;
      const next = Math.max(0, Math.min(searchHits.length - 1, index));
      setSearchIndex(next);
      const hit = searchHits[next];
      if (!hit) return;
      if (hit.anchor) patchActive({ anchor: hit.anchor });
      jumpToBlock(hit.blockId, hit.anchor);
      const row = paneRef.current && paneRef.current.querySelector('.mlp-hitrow.is-on');
      if (row && typeof row.focus === 'function') row.focus();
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
      setRecognition(report || null);
      if (!report) {
        pushToast('识别失败：Host 没有返回报告', 'error');
        return;
      }
      if (report.error) {
        pushToast(
          report.error === 'directory-not-found'
            ? '识别失败：文件夹不存在或路径无效（' + (report.dir || folder) + '）'
            : '识别失败：' + report.error,
          'error',
        );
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
   * 兜底组排末尾——原先按 ch1..ch5 白名单过滤，这些讲在总目录里整讲消失，
   * 而例题/查询/进度视图仍能打开它，用户看到的是「这讲丢了」。 */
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
  Object.assign(panel, {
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
    exitQuery,
    runQuery,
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
  });
}
