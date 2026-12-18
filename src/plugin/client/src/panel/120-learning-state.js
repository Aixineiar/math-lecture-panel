/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function usePanelLearning(panel) {
  const {
    api,
    blocks,
    bookmarkDraft,
    bookmarkEntries,
    bridgeFor,
    bridgeRef,
    docActiveRef,
    docPosRef,
    docTabsRef,
    exampleFilter,
    hasCapability,
    hostPoke,
    lecturePop,
    markEntries,
    popFilter,
    posRef,
    pushToast,
    redoItem,
    selRef,
    setBookmarkDraft,
    setBookmarkEntries,
    setBookmarkError,
    setBookmarkLoading,
    setBookmarkSaving,
    setExampleLimit,
    setExamples,
    setExamplesLoading,
    setMarkEntries,
    setMarkError,
    setMarkLoading,
    setNoteEdit,
    setProgressData,
    setProgressError,
    setRedoItem,
    setWrongbook,
    setWrongbookEntries,
    setWrongbookEntriesError,
    setWrongbookIds,
    sideView,
    stateRef,
    tab,
    tocItems,
  } = panel;

  /* 例题列表取数序号守卫：旧响应晚到直接丢弃 */
  const examplesSeqRef = useRef(null);
  if (!examplesSeqRef.current) examplesSeqRef.current = createSeqGuard();
  /* 桥的 effect 依赖为空，正文按钮的写入函数从这里取最新的一份 */
  const wrongAddRef = useRef(null);
  /* 撤销条目缓存：面板层暂存（不进 edit-ops 栈） */
  const undoRef = useRef(null);
  /* 弹层焦点归还：记录触发按钮，关闭后把焦点还回去 */
  const modalTriggerRef = useRef({ bookmark: null, redo: null });
  /* 回退弹层的对话框节点（宿主 Modal 不可用时承载自绘层的焦点陷阱/Esc/归还） */
  const bookmarkDialogRef = useRef(null);
  const redoDialogRef = useRef(null);

  /* 回退弹层 a11y：宿主 Modal 不可用时，自绘层补焦点陷阱/Esc/焦点归还（宿主 Modal 自带） */
  useEffect(() => {
    const HostModal = hostComp('Modal');
    if (!bookmarkDraft || HostModal) return undefined;
    const root = bookmarkDialogRef.current;
    if (!root) return undefined;
    return attachModalA11y(root, {
      trigger: modalTriggerRef.current.bookmark,
      onClose: () => setBookmarkDraft(null),
    });
  }, [bookmarkDraft, hostPoke]);
  useEffect(() => {
    const HostModal = hostComp('Modal');
    if (!redoItem || HostModal) return undefined;
    const root = redoDialogRef.current;
    if (!root) return undefined;
    return attachModalA11y(root, { trigger: modalTriggerRef.current.redo, onClose: () => setRedoItem(null) });
  }, [redoItem, hostPoke]);

  const loadWrongbook = useCallback(async () => {
    try {
      setWrongbook(await api.wrongbookSummary());
    } catch (err) {
      setWrongbook({ error: errText(err) });
    }
  }, []);

  /* 已收录错题的 id 集合：例题列表据此显示「已收录」 */
  const refreshWrongbookIds = useCallback(async () => {
    try {
      const data = await api.readSidecar('wrongbook');
      const ids = ((data && data.entries) || []).map((entry) => entry && entry.id).filter(Boolean);
      setWrongbookIds(new Set(ids));
    } catch {
      /* 读不到就按未收录显示：点一次仍会按 id 判重 */
    }
  }, []);

  /* 例题取数：接讲次与难度筛选（控件在 task-28），一次回全量，列表按 exampleLimit 分页。 */
  const loadExamples = useCallback(async (filter) => {
    const query = filter || {};
    /* 序号守卫：连续切筛选时仅最新请求落渲染，旧响应晚到直接丢弃 */
    const seq = examplesSeqRef.current.next();
    setExamplesLoading(true);
    try {
      const data = await api.listExamples({ lecture: query.lecture || '', difficulty: query.difficulty || '' });
      if (!examplesSeqRef.current.isLatest(seq)) return;
      const list = Array.isArray(data) ? data : (data && (data.items || data.examples)) || [];
      const total = Number(data && (data.total || data.count)) || list.length;
      setExamples({ items: list, total });
      setExampleLimit(EXAMPLE_PAGE);
    } catch (err) {
      if (!examplesSeqRef.current.isLatest(seq)) return;
      setExamples({ error: errText(err) });
    } finally {
      if (examplesSeqRef.current.isLatest(seq)) setExamplesLoading(false);
    }
  }, []);

  /* 本文工具条「本讲例题」取数：页签列表按持久筛选取，本讲下拉按 popFilter 取（TK-45 两份互不写） */
  useEffect(() => {
    if (tab !== 'examples' && lecturePop !== 'examples') return;
    loadExamples(lecturePop === 'examples' ? popFilter : exampleFilter);
    refreshWrongbookIds();
  }, [tab, lecturePop, exampleFilter, popFilter, loadExamples, refreshWrongbookIds]);

  /* ── task-28：侧栏结果入口的取数（书签 / 标记 / 进度 / 错题条目） ── */
  const loadBookmarks = useCallback(async () => {
    setBookmarkLoading(true);
    setBookmarkError('');
    try {
      const data = await api.readSidecar('bookmarks');
      setBookmarkEntries(((data && data.entries) || []).slice().reverse());
    } catch (err) {
      setBookmarkEntries([]);
      setBookmarkError(errText(err));
    } finally {
      setBookmarkLoading(false);
    }
  }, []);

  const loadMarks = useCallback(async () => {
    setMarkLoading(true);
    setMarkError('');
    try {
      const data = await api.readSidecar('marks');
      setMarkEntries(((data && data.entries) || []).slice().reverse());
    } catch (err) {
      setMarkEntries([]);
      setMarkError(errText(err));
    } finally {
      setMarkLoading(false);
    }
  }, []);

  const loadProgress = useCallback(async () => {
    setProgressError('');
    try {
      const data = await api.readSidecar('progress');
      setProgressData((data && data.lectures) || {});
    } catch (err) {
      setProgressData({});
      setProgressError(errText(err));
    }
  }, []);

  const loadWrongbookEntries = useCallback(async () => {
    setWrongbookEntriesError('');
    try {
      const data = await api.readSidecar('wrongbook');
      const entries = ((data && data.entries) || []).slice().reverse();
      setWrongbookEntries(entries);
      setWrongbookIds(new Set(entries.map((entry) => entry && entry.id).filter(Boolean)));
    } catch (err) {
      setWrongbookEntries([]);
      setWrongbookEntriesError(errText(err));
    }
  }, []);

  useEffect(() => {
    if (sideView === 'bookmarks') loadBookmarks();
  }, [sideView, loadBookmarks]);
  useEffect(() => {
    if (sideView === 'marks') loadMarks();
  }, [sideView, loadMarks]);
  useEffect(() => {
    if (sideView === 'progress') loadProgress();
  }, [sideView, loadProgress]);
  /* 首屏就把两份列表取回来：书签弹层要知道当前位置是否已有书签，标记详情也在侧栏常看 */
  useEffect(() => {
    loadBookmarks();
    loadMarks();
  }, [loadBookmarks, loadMarks]);
  /* 进错题页签或打开本讲错题下拉就重新取：计数与条目都要跟着写入变 */
  useEffect(() => {
    if (tab !== 'wrongbook' && lecturePop !== 'wrongbook') return;
    loadWrongbook();
    loadWrongbookEntries();
  }, [tab, lecturePop, loadWrongbook, loadWrongbookEntries]);

  /* 行内改备注：书签与标记共用，写回带 expectedRevision（patchSidecar 负责） */
  const saveNote = useCallback(
    async (kind, id, value) => {
      const note = String(value == null ? '' : value);
      try {
        await api.patchSidecar(kind === 'mark' ? 'marks' : 'bookmarks', (data) => {
          data.entries = data.entries || [];
          const hit = data.entries.find((entry) => entry && entry.id === id);
          if (hit) hit.note = note;
          return data;
        });
        setNoteEdit(null);
        pushToast(note ? '备注已保存' : '备注已清空', 'success');
        if (kind === 'mark') loadMarks();
        else loadBookmarks();
      } catch (err) {
        pushToast('备注保存失败：' + errText(err), 'error');
      }
    },
    [loadMarks, loadBookmarks],
  );

  /* 标记的桥调用按条目所属讲次路由——活动页签可能已经换成别的讲次，发给活动页签的
   * remove/add 会落到不相关的正文上（或没有回包），侧栏与正文的高亮从此分裂。 */
  const markDocFor = useCallback(
    (lectureKey) =>
      (docTabsRef.current || []).find((doc) => doc && doc.kind === 'lecture' && doc.key === lectureKey) || null,
    [],
  );

  /* 撤销恢复标记后把高亮重放回那份正文，切回这一讲时不必再靠 ready 重放 */
  const replayMarkEntry = useCallback(
    (entry) => {
      if (!entry || !entry.lecture) return;
      const target = markDocFor(entry.lecture);
      if (!target) return;
      bridgeFor(target.id).request(
        'mark',
        {
          action: 'add',
          mark: {
            id: entry.id,
            blockId: entry.blockId,
            quote: entry.quote,
            prefix: entry.prefix || '',
            suffix: entry.suffix || '',
            color: entry.color || MARK_COLOR,
          },
        },
        1200,
      );
    },
    [markDocFor, bridgeFor],
  );

  /* 撤销：把被删条目写回对应 sidecar；条目仅在面板层 undoRef 缓存，不进 edit-ops 栈 */
  const undoDeleteEntry = useCallback(
    async (kind, entryArg) => {
      try {
        /* 撤销条目以 undoRef 缓存为权威来源：闭包实参缺失/过期时回退缓存，避免捕获为空静默返回。 */
        const cached = undoRef.current;
        const kindResolved = kind || (cached && cached.kind) || 'bookmark';
        const entry = entryArg || (cached && cached.entry) || null;
        if (!entry) {
          console.error('[mlp] undo 撤销：未找到被删条目', { kind: kindResolved, cached });
          pushToast('撤销失败：未找到被删条目', 'error');
          return;
        }
        const sidecarKind = kindResolved === 'mark' ? 'marks' : 'bookmarks';
        const clean = normalizeRestoredEntry(kindResolved, entry);
        if (!clean || !clean.id) {
          console.error('[mlp] undo 撤销：条目数据不完整', { kind: kindResolved, entry });
          pushToast('撤销失败：条目数据不完整', 'error');
          return;
        }
        await api.patchSidecar(sidecarKind, (data) => {
          data.entries = data.entries || [];
          if (!data.entries.some((e) => e && e.id === clean.id)) data.entries.push(clean);
          return data;
        });
        undoRef.current = null;
        if (kindResolved === 'mark') replayMarkEntry(clean);
        pushToast('已撤销删除', 'success');
        if (kindResolved === 'mark') loadMarks();
        else loadBookmarks();
      } catch (err) {
        console.error('[mlp] undo 撤销写回失败', err);
        pushToast('撤销失败：' + errText(err), 'error');
      }
    },
    [loadMarks, loadBookmarks, pushToast, replayMarkEntry],
  );

  const deleteBookmark = useCallback(
    async (id) => {
      const entry = (bookmarkEntries || []).find((e) => e && e.id === id);
      try {
        await api.patchSidecar('bookmarks', (data) => {
          data.entries = (data.entries || []).filter((item) => item && item.id !== id);
          return data;
        });
        undoRef.current = { kind: 'bookmark', entry: entry || null };
        pushToast('书签已删除', 'info', {
          action: { label: '撤销', onAction: () => undoDeleteEntry('bookmark', entry) },
        });
        loadBookmarks();
      } catch (err) {
        pushToast('删除失败：' + errText(err), 'error');
      }
    },
    [bookmarkEntries, loadBookmarks, undoDeleteEntry, pushToast],
  );

  const deleteMark = useCallback(
    async (entry) => {
      if (!entry) return;
      try {
        await api.patchSidecar('marks', (data) => {
          data.entries = (data.entries || []).filter((item) => item && item.id !== entry.id);
          return data;
        });
        /* sidecar 删掉后让正文把这条高亮拆掉：发给这条标记所属讲次的页签，
         * 该讲没有打开的页签就跳过（切回那一讲时 ready 会按 sidecar 重放） */
        const target = markDocFor(entry.lecture);
        if (target) bridgeFor(target.id).request('mark', { action: 'remove', markId: entry.id }, 1500);
        undoRef.current = { kind: 'mark', entry };
        pushToast('标记已删除', 'info', {
          action: { label: '撤销', onAction: () => undoDeleteEntry('mark', entry) },
        });
        loadMarks();
      } catch (err) {
        pushToast('删除失败：' + errText(err), 'error');
      }
    },
    [markDocFor, bridgeFor, loadMarks, undoDeleteEntry, pushToast],
  );

  /* 右击已有标记 → 删除：侧栏列表里能对上就按条目删，对不上就按 id 删 */
  const deleteMarkById = useCallback(
    (markId) => {
      if (!markId) return;
      const entry = (markEntries || []).find((item) => item && item.id === markId) || { id: markId };
      deleteMark(entry);
    },
    [markEntries, deleteMark],
  );

  /* 右击已有标记 → 换颜色：sidecar 里改 color，正文里先拆旧高亮再按新色重放一次 */
  const recolorMark = useCallback(
    async (markId, color, docId) => {
      const next = color === 'amber' ? 'amber' : MARK_COLOR;
      if (!markId) return;
      let updated = null;
      try {
        await api.patchSidecar('marks', (data) => {
          data.entries = data.entries || [];
          const hit = data.entries.find((item) => item && item.id === markId);
          if (hit) {
            hit.color = next;
            updated = Object.assign({}, hit);
          }
          return data;
        });
      } catch (err) {
        pushToast('改颜色失败：' + errText(err), 'error');
        return;
      }
      if (!updated) {
        pushToast('这篇里已经没有这处标记了', 'error');
        loadMarks();
        return;
      }
      const bridge = docId ? bridgeFor(docId) : bridgeRef.current;
      await bridge.request('mark', { action: 'remove', markId: markId }, 1500);
      await bridge.request(
        'mark',
        {
          action: 'add',
          mark: {
            id: updated.id,
            blockId: updated.blockId,
            quote: updated.quote,
            prefix: updated.prefix || '',
            suffix: updated.suffix || '',
            color: updated.color,
          },
        },
        2000,
      );
      pushToast(next === 'amber' ? '已改成黄色' : '已改成绿色', 'success');
      loadMarks();
    },
    [bridgeFor, loadMarks, pushToast],
  );
  /* 掌握状态切换（B9） */
  const setWrongMastered = useCallback(
    async (entry, mastered) => {
      if (!entry) return;
      try {
        await api.patchSidecar('wrongbook', (data) => {
          data.entries = data.entries || [];
          const hit = data.entries.find((item) => item && item.id === entry.id);
          if (hit) hit.mastered = mastered;
          return data;
        });
        pushToast((mastered ? '已标记掌握：' : '已改回待复习：') + (entry.label || entry.blockId), 'success');
        loadWrongbook();
        loadWrongbookEntries();
      } catch (err) {
        pushToast('掌握状态保存失败：' + errText(err), 'error');
      }
    },
    [loadWrongbook, loadWrongbookEntries],
  );

  /* 重做遮罩里的判分：答对推进 stage 并拉长间隔，答错 stage 归零、lapses+1 */
  const gradeRedo = useCallback(
    async (entry, correct) => {
      if (!entry) return;
      try {
        await api.patchSidecar('wrongbook', (data) => {
          data.entries = data.entries || [];
          const hit = data.entries.find((item) => item && item.id === entry.id);
          if (hit) {
            const next = gradeEntry(hit, correct);
            hit.review = next.review;
            hit.mastered = next.mastered;
          }
          return data;
        });
        setRedoItem(null);
        pushToast(correct ? '答对：下次复习间隔拉长' : '答错：阶段归零，明天再来', correct ? 'success' : 'error');
        loadWrongbook();
        loadWrongbookEntries();
      } catch (err) {
        pushToast('排期保存失败：' + errText(err), 'error');
      }
    },
    [loadWrongbook, loadWrongbookEntries],
  );

  /* 错题写入：两条入口（面板例题列表、正文「＋错题本」按钮）共用。
   * id 固定 wb-{lecture}-{blockId}，同一例题只收录一次；排期从 +1 天开始。 */
  const addWrongEntry = useCallback(
    async (item) => {
      const lecture = item && item.lecture;
      const blockId = item && item.blockId;
      if (!lecture || !blockId) {
        pushToast('错题写入失败：缺少例题定位', 'error');
        return { ok: false, applied: false };
      }
      const id = 'wb-' + lecture + '-' + blockId;
      const label = String((item && item.label) || blockId);
      const difficulty = isDifficulty(item && item.difficulty) ? item.difficulty : '';
      let added = false;
      try {
        await api.patchSidecar('wrongbook', (data) => {
          data.entries = data.entries || [];
          if (data.entries.some((entry) => entry && entry.id === id)) return data;
          const entry = {
            id,
            lecture,
            blockId,
            label,
            addedAt: nowIso(),
            mastered: false,
            review: { stage: 0, dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), lapses: 0 },
          };
          if (difficulty) entry.difficulty = difficulty;
          data.entries.push(entry);
          added = true;
          return data;
        });
      } catch (err) {
        const reason = errText(err);
        pushToast('错题写入失败：' + reason, 'error');
        return { ok: false, applied: false, reason };
      }
      setWrongbookIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      if (added) {
        pushToast('已加入错题本：' + label, 'success');
        loadWrongbook();
      } else {
        pushToast('这道题已经在错题本里：' + label, 'info');
      }
      return { ok: true, applied: added };
    },
    [loadWrongbook],
  );
  /* 桥的 effect 依赖为空，正文按钮的写入走这个 ref 取最新的一份 */
  wrongAddRef.current = addWrongEntry;

  /* 书签落在当前阅读块（progress 上报的位置），不再是每讲第一块；
   * id 由讲次 + 真实块拼成，所以同一讲可以存多条。note 为可选备注（task-28 的输入层写入）。 */
  const addBookmark = useCallback(
    async (noteText) => {
      const key = stateRef.current.activeKey;
      if (!key) {
        pushToast('先打开一讲再加书签', 'error');
        return;
      }
      /* 取位走 bookmarkDraftOf：posRef 残留上一讲的块时按 docPosRef 换回本讲*/
      const draft = bookmarkDraftOf({
        lectureKey: key,
        pos: posRef.current,
        docPos: docPosRef.current.get(docActiveRef.current) || null,
        blocks,
        tocItems,
      });
      if (!draft) {
        pushToast('正文还没就绪，稍后再加书签', 'error');
        return;
      }
      const blockId = draft.blockId;
      const note = typeof noteText === 'string' ? noteText.trim() : '';
      const id = 'bm-' + key + '-' + blockId;
      let exists = false;
      let noted = false;
      try {
        await api.patchSidecar('bookmarks', (data) => {
          data.entries = data.entries || [];
          const hit = data.entries.find((entry) => entry && entry.id === id);
          if (hit) {
            exists = true;
            if (note && hit.note !== note) {
              hit.note = note;
              noted = true;
            }
            return data;
          }
          const entry = {
            id,
            lecture: key,
            blockId,
            anchor: draft.anchor,
            title: draft.title,
            createdAt: nowIso(),
          };
          if (note) entry.note = note;
          data.entries.push(entry);
          return data;
        });
        if (noted) pushToast('已更新书签备注', 'success');
        else if (exists) pushToast('该位置已有书签', 'info');
        else pushToast('已加书签：' + draft.title, 'success');
      } catch (err) {
        pushToast('书签写入失败：' + errText(err), 'error');
      }
    },
    [blocks, tocItems],
  );

  /* 点「书签」先开备注弹层（B2）：当前位置已有书签就把原备注带出来，可改可不改 */
  const openBookmarkDraft = useCallback(() => {
    modalTriggerRef.current.bookmark = (typeof document !== 'undefined' && document.activeElement) || null;
    const key = stateRef.current.activeKey;
    if (!key) {
      pushToast('先打开一讲再加书签', 'error');
      return;
    }
    /* 取位与落盘同源：弹层里看到的块就是真要写进去的块 */
    const draft = bookmarkDraftOf({
      lectureKey: key,
      pos: posRef.current,
      docPos: docPosRef.current.get(docActiveRef.current) || null,
      blocks,
      tocItems,
      bookmarkEntries,
    });
    if (!draft) {
      pushToast('正文还没就绪，稍后再加书签', 'error');
      return;
    }
    setBookmarkDraft(draft);
  }, [blocks, tocItems, bookmarkEntries]);

  /* 重做遮罩：记录触发按钮，关闭后焦点归还 */
  const openRedo = useCallback((entry) => {
    modalTriggerRef.current.redo = (typeof document !== 'undefined' && document.activeElement) || null;
    setRedoItem({ entry });
  }, []);

  const saveBookmarkDraft = useCallback(
    async (withNote) => {
      if (!bookmarkDraft) return;
      setBookmarkSaving(true);
      try {
        /* 改已有书签：只动备注，位置与标题不变 */
        if (bookmarkDraft.id) {
          if (withNote) await saveNote('bookmark', bookmarkDraft.id, bookmarkDraft.note || '');
          setBookmarkDraft(null);
          return;
        }
        await addBookmark(withNote ? bookmarkDraft.note || '' : '');
        setBookmarkDraft(null);
        loadBookmarks();
      } finally {
        setBookmarkSaving(false);
      }
    },
    [bookmarkDraft, addBookmark, loadBookmarks, saveNote],
  );

  /* 标记：选中正文文字后由正文右键菜单的绿/黄触发（mark-add 消息），颜色跟着消息走。
   * quote 取正文选区的真文本，带 prefix/suffix 各至多 32 字；不再多写 blockType（markEntry 不允许）。
   * 落盘后立刻发 mark{action:add} 让正文出现高亮，每次 ready 再按 sidecar 全量重放。 */
  const markBlock = useCallback(
    async (color) => {
      /* 正文没声明 mark 能力时不下笔（正文右键菜单这条入口也走这里），
       * 免得写进 sidecar 的标记在正文上根本没有对应的高亮实现。 */
      if (!hasCapability('mark')) {
        pushToast('标记不可用：当前正文没有声明 mark 能力', 'error');
        return;
      }
      const markColor = color === 'amber' ? 'amber' : MARK_COLOR;
      try {
        const key = stateRef.current.activeKey;
        if (!key) {
          console.error('[mlp] mark 标记：无当前讲次 activeKey');
          pushToast('标记失败：尚未打开任何一讲（activeKey 为空）', 'error');
          return;
        }
        /* 点面板按钮会夺走焦点，用桥上报的最后一份选区快照（task-18）。 */
        const picked = selRef.current;
        if (!picked) {
          pushToast('标记失败：未检测到正文选区（快照为空），先选中文字再点标记', 'error');
          return;
        }
        if (!picked.blockId) {
          pushToast('标记失败：选区定位不到所属块（blockId 为空）', 'error');
          return;
        }
        if (!picked.quote) {
          pushToast('标记失败：选区原文为空（quote 为空），换一段纯文字再标记', 'error');
          return;
        }
        /* 不再在面板跨 iframe 预检纯文本：先落 sidecar，桥 addMark 定位失败会回 applied:false 并提示。 */
        const id = 'mk-' + key + '-' + Date.now();
        let duplicate = false;
        /* 判重键带两侧上下文，同一块里两处相同句子各标一条 */
        const dedupeKey = markDedupeKey(picked);
        await api.patchSidecar('marks', (data) => {
          data.entries = data.entries || [];
          const dup = data.entries.some(
            (entry) => entry && entry.lecture === key && markDedupeKey(entry) === dedupeKey,
          );
          if (dup) {
            duplicate = true;
            return data;
          }
          data.entries.push({
            id,
            lecture: key,
            blockId: picked.blockId,
            quote: picked.quote,
            prefix: picked.prefix || '',
            suffix: picked.suffix || '',
            color: markColor,
            createdAt: nowIso(),
          });
          return data;
        });
        if (duplicate) {
          pushToast('这段文字已经标记过了', 'info');
          return;
        }
        const reply = await bridgeRef.current.request(
          'mark',
          {
            action: 'add',
            mark: {
              id,
              blockId: picked.blockId,
              quote: picked.quote,
              prefix: picked.prefix || '',
              suffix: picked.suffix || '',
              color: markColor,
            },
          },
          2500,
        );
        if (!reply) pushToast('标记已保存，正文没有回执', 'error');
        else if (reply.applied === false) pushToast('标记已保存，但正文里没能定位到这段文字', 'error');
        else
          pushToast(
            '已标记：' + (picked.quote.length > 20 ? picked.quote.slice(0, 20) + '…' : picked.quote),
            'success',
          );
        /* 本篇标记下拉与侧栏标记列表都要跟着更新 */
        loadMarks();
      } catch (err) {
        console.error('[mlp] mark 标记失败', err);
        pushToast('标记失败：' + errText(err), 'error');
      }
    },
    [pushToast, loadMarks, hasCapability],
  );
  Object.assign(panel, {
    examplesSeqRef,
    wrongAddRef,
    undoRef,
    modalTriggerRef,
    bookmarkDialogRef,
    redoDialogRef,
    loadWrongbook,
    refreshWrongbookIds,
    loadExamples,
    loadBookmarks,
    loadMarks,
    loadProgress,
    loadWrongbookEntries,
    saveNote,
    markDocFor,
    replayMarkEntry,
    undoDeleteEntry,
    deleteBookmark,
    deleteMark,
    deleteMarkById,
    recolorMark,
    setWrongMastered,
    gradeRedo,
    addWrongEntry,
    addBookmark,
    openBookmarkDraft,
    openRedo,
    saveBookmarkDraft,
    markBlock,
  });
}
