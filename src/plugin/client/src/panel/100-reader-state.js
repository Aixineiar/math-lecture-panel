/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function usePanelReader(panel) {
  const {
    activateDoc,
    activeDoc,
    activeKey,
    api,
    bridgeFor,
    bridgeRef,
    bridgesRef,
    docActive,
    docActiveRef,
    docHadTabsRef,
    docPosRef,
    docSeqRef,
    docTabs,
    docTabsRef,
    handlersRef,
    lectures,
    pack,
    patchActive,
    patchDoc,
    posRef,
    pushToast,
    selCleanupRef,
    selRef,
    setActiveKey,
    setDocActive,
    setDocTabs,
    setIndexChapters,
    setKatexCss,
    setLectures,
    setLoadError,
    setNavLevel,
    setPack,
    setProgressSaveFailed,
    setRecognition,
    setTab,
    setTheme,
    setTocItems,
    setTocReady,
    theme,
    tocCacheRef,
  } = panel;
  const contractRef = useRef({ messages: [], capabilities: [] });
  const capabilityListFor = useCallback(
    (docId) => {
      const target = docId ? docTabsRef.current.find((item) => item.id === docId) : activeDoc;
      const declared = target && Array.isArray(target.caps) ? target.caps : null;
      if (declared && declared.length) return declared;
      const active = activeDoc && Array.isArray(activeDoc.caps) ? activeDoc.caps : [];
      if (active.length) return active;
      const table = contractRef.current && contractRef.current.capabilities;
      return Array.isArray(table) ? table : [];
    },
    [activeDoc],
  );
  const hasCapability = useCallback(
    (cap, docId) => {
      const list = capabilityListFor(docId);
      return !list.length || list.indexOf(cap) >= 0;
    },
    [capabilityListFor],
  );

  /* 进度防抖按讲次分开——一份 key→{timer, payload}，切讲互不取消 */
  const progressTimersRef = useRef(new Map());
  const stateViewportRef = useRef(new Map());
  /* 正文域延时回调登记处（iframe load 后同步风格、ready 后补跳/重放标记/挂选区监听），
   * 卸载时统一清掉，免得定时器在面板卸载之后还去碰页签与桥 */
  const docTimersRef = useRef(new Set());
  /* 首屏自动打开一讲只做一次（取进度记录的讲是异步的，别被重渲染再触发一遍） */
  const bootDocRef = useRef(false);
  /* 页内 pointerdown/Escape 回调槽：正文弹层打开时由导航域填入，关闭时清空 */
  const panelEventRef = useRef(null);

  /* 正文域的延时回调统一走这里登记，卸载时一次清掉。
   * 直接 setTimeout 的写法在面板卸载后仍会跑到，回调里再建桥/改状态就把闭包留住了。 */
  function later(fn, ms) {
    const timer = setTimeout(() => {
      docTimersRef.current.delete(timer);
      fn();
    }, ms);
    docTimersRef.current.add(timer);
    return timer;
  }
  const stateRef = useRef({});
  stateRef.current = { pack, theme, activeKey };

  const paneRef = useRef(null);

  /* 宿主 primitives 若晚于插件加载才注入，懒解析取不到时不缓存；注入后轮询取到，
   * bump 一次 hostPoke 触发重渲染，把回退控件换成宿主原生组件。
   * 轮询同样封顶——resolvePrimitives 定论不可用后停表，不再每 300ms 空转。 */
  const [hostPoke, setHostPoke] = useState(0);
  useEffect(() => {
    if (resolvePrimitives()) {
      setHostPoke((v) => v + 1);
      return undefined;
    }
    const t = setInterval(() => {
      if (resolvePrimitives()) {
        setHostPoke((v) => v + 1);
        clearInterval(t);
      } else if (primitivesUnavailable) clearInterval(t);
    }, PRIMITIVES_POLL_MS);
    return () => clearInterval(t);
  }, []);

  /* 正文消息处理：一个页签一份桥，谁的消息就更新谁的记录。
   * 处理函数挂在 ref 上，桥建好就不再改绑，闭包永远拿最新一份。 */
  handlersRef.current = {
    ready(docId, payload) {
      if (!docTabsRef.current.some((item) => item.id === docId)) return;
      if (payload && payload.pack) setPack(payload.pack);
      const patch = { ready: true };
      if (payload && Array.isArray(payload.blocks)) patch.blocks = payload.blocks;
      if (payload && Array.isArray(payload.capabilities)) patch.caps = payload.capabilities;
      patchDoc(docId, patch);
      /* 能力清单只取 ready.capabilities；类型表用构建期投影，不再同源读 iframe 挂载表 */
      if (CLIENT_BRIDGE_CONTRACT && Array.isArray(CLIENT_BRIDGE_CONTRACT.messages)) {
        contractRef.current = {
          messages: CLIENT_BRIDGE_CONTRACT.messages.map((m) => m.type),
          capabilities: Array.isArray(payload.capabilities) ? payload.capabilities.slice() : [],
        };
      }
      /* 新文档：选区快照与当前块归零，位置等正文的 progress 上报再取。
       * 只有活动页签才动面板的选区与当前位置，隐藏页签不许改。 */
      docPosRef.current.delete(docId);
      if (docId === docActiveRef.current) {
        selRef.current = null;
        posRef.current = { blockId: '', anchor: '', scrollRatio: 0 };
      }
      /* 选区监听已移入 iframe 桥，ready 后只需按 sidecar 重放标记 */
      const doc = docTabsRef.current.find((item) => item.id === docId);
      /* 标记按 sidecar 重放：桥用 quote 在块内重定位句子，切回这一讲高亮还在 */
      if (doc && doc.kind === 'lecture')
        later(() => {
          replayMarks(doc.key, docId);
        }, 160);
      /* 跨讲跳转与续读：新文档就绪后再发，并校验回包 */
      const pending = doc && doc.pending;
      if (pending && (pending.blockId || pending.anchor)) {
        patchDoc(docId, { pending: null });
        later(() => {
          jumpToBlock(pending.blockId || '', pending.anchor || '', docId).then((ok) => {
            if (!ok) return;
            if (pending.anchor) patchDoc(docId, { anchor: pending.anchor });
            if (pending.resume) pushToast('已回到上次读到的位置', 'info');
          });
        }, 160);
      }
    },
    progress(docId, payload) {
      const doc = docTabsRef.current.find((item) => item.id === docId);
      const key = doc && doc.kind === 'lecture' ? doc.key : '';
      if (!key) return;
      /* 当前块：书签与标记取值用，滚动停下 300ms 后由正文上报。
       * 每个页签各存一份，切页签时 activateDoc 会把它换回来。 */
      const pos = {
        blockId: payload.blockId || '',
        anchor: payload.anchor || '',
        scrollRatio: Number(payload.scrollRatio) || 0,
      };
      docPosRef.current.set(docId, pos);
      if (docId === docActiveRef.current) posRef.current = pos;
      /* 计时器与待写数据按讲次分开。任何一讲的上报只重启自己那条防抖，
       * 在两讲之间快速滚动（1.5s 内各滚一次）时，两讲的进度都要能落盘。 */
      const queued = progressTimersRef.current.get(key);
      if (queued && queued.timer) clearTimeout(queued.timer);
      const payloadNext = {
        anchor: payload.anchor || '',
        blockId: payload.blockId || '',
        scrollRatio: payload.scrollRatio || 0,
      };
      const timer = setTimeout(() => {
        progressTimersRef.current.delete(key);
        api
          .patchSidecar('progress', (data) => {
            data.lectures = data.lectures || {};
            data.lectures[key] = Object.assign({}, payloadNext, { updatedAt: nowIso() });
            return data;
          })
          .then(() => setProgressSaveFailed(false))
          .catch((err) => {
            /* 写失败要留痕，并在状态栏给一次提示；下一次成功写盘自动清掉 */
            logDigest('进度写盘失败（' + key + '）：' + errText(err));
            setProgressSaveFailed(true);
          });
      }, 1500);
      progressTimersRef.current.set(key, { timer, payload: payloadNext });
    },
    viewport(docId, payload) {
      if (!docTabsRef.current.some((item) => item.id === docId)) return;
      stateViewportRef.current.set(docId, {
        visibleBlocks: Array.isArray(payload.visibleBlocks) ? payload.visibleBlocks : [],
        scrollRatio: Number(payload.scrollRatio) || 0,
      });
      if (panel.stateReportRef && typeof panel.stateReportRef.current === 'function') panel.stateReportRef.current();
    },
    packChanged(payload) {
      /* task-18：iframe 的 pack-changed 只作同步通报；风格持久化与面板状态只由面板动作写入，
       * 恶意正文脚本不能借这条消息写宿主 localStorage 或改面板风格。 */
      if (payload && payload.pack && payload.pack !== stateRef.current.pack) {
        logDigest('忽略来自正文的 pack-changed：' + payload.pack);
      }
    },
    /* 正文「＋错题本」按钮：iframe 经桥发起，面板写 sidecar 后用 reply 回执 */
    async wrongbookAdd(docId, payload, mid) {
      const add = panel.wrongAddRef.current;
      const doc = docTabsRef.current.find((item) => item.id === docId);
      const lecture = doc && doc.kind === 'lecture' ? doc.key : stateRef.current.activeKey;
      let result = { ok: false, applied: false };
      if (add) {
        result = await add({
          lecture,
          blockId: payload && payload.blockId,
          label: payload && payload.label,
          difficulty: payload && payload.difficulty,
        });
      }
      bridgeFor(docId).replyTo(mid, { ok: !!(result && result.ok), applied: !!(result && result.applied) });
    },
    /* 右键菜单点绿/黄：没带 markId 就是给当前选区加一条标记（quote/prefix/suffix 由 markBlock
     * 从那一段正文里取），带了 markId 就是给已有标记换颜色 */
    markAdd(docId, payload) {
      if (docId !== docActiveRef.current) return;
      const markId = payload && payload.markId;
      if (markId) {
        panel.recolorMark(markId, payload && payload.color, docId);
        return;
      }
      panel.markBlock(payload && payload.color);
    },
    /* 右键菜单点删除：把这条标记从 sidecar 与正文里一起摘掉 */
    markRemove(docId, payload) {
      if (docId !== docActiveRef.current) return;
      panel.deleteMarkById(payload && payload.markId);
    },
    /* 正文选区快照（桥 selection 上报）：只有活动页签才覆盖面板当前选区 */
    selection(docId, payload) {
      const picked =
        payload && payload.blockId && payload.quote
          ? {
              blockId: payload.blockId,
              anchor: payload.anchor || '',
              quote: payload.quote,
              prefix: payload.prefix || '',
              suffix: payload.suffix || '',
            }
          : null;
      if (docId === docActiveRef.current) selRef.current = picked;
    },
    /* 页内点击/Escape：当前有弹层时由导航域的回调收起 */
    panelEvent(docId, payload) {
      if (docId !== docActiveRef.current) return;
      const callback = panelEventRef.current;
      if (typeof callback === 'function') callback(payload || {});
    },
  };

  /* 卸载：注销所有正文选区监听、解绑所有页签的桥、释放全部正文 Blob URL。
   * 卸载阶段抛错会把宿主整棵树带下去（面板关掉时整个界面变黑），每步都单独兜住。
   * 延时回调（docTimersRef）与按讲次的进度防抖也一起收掉，别让它们在卸载后还跑。 */
  useEffect(
    () => () => {
      try {
        selCleanupRef.current.forEach((cleanup) => {
          cleanup();
        });
      } catch {
        /* 文档已随 iframe 卸载：删监听失败不影响卸载 */
      }
      selCleanupRef.current.clear();
      try {
        bridgesRef.current.forEach((bridge) => {
          /* 在飞请求一并作废：作废的 request 按超时口径回 null */
          if (typeof bridge.dispose === 'function') bridge.dispose();
          else bridge.unbind();
        });
      } catch {
        /* 桥已随文档卸载：作废失败就跳过，下面统一清表 */
      }
      bridgesRef.current.clear();
      docTimersRef.current.forEach((timer) => clearTimeout(timer));
      docTimersRef.current.clear();
      progressTimersRef.current.forEach((entry) => {
        if (entry && entry.timer) clearTimeout(entry.timer);
      });
      progressTimersRef.current.clear();
      docTabsRef.current.forEach((item) => {
        try {
          if (item.url) URL.revokeObjectURL(item.url);
        } catch {
          /* URL 已释放：重复释放忽略 */
        }
      });
    },
    [],
  );

  /* 首屏：列讲次 */
  const loadLectures = useCallback(async () => {
    setLoadError('');
    try {
      const data = await api.listLectures();
      setLectures((data && data.index && data.index.lectures) || []);
      /* 讲次表喂给 lectureLabelOf 的字符串分支，讲次键才认得出「第N讲」 */
      updateLectureIndex((data && data.index && data.index.lectures) || []);
      setIndexChapters((data && data.index && data.index.chapters) || []);
      setRecognition(data && data.recognition ? data.recognition : null);
    } catch (err) {
      const base = errText(err);
      setLoadError(remoteMountError ? base + '（挂载：' + remoteMountError + '）' : base);
    }
  }, []);

  useEffect(() => {
    loadLectures();
  }, [loadLectures]);

  /* 讲内目录：从已取回的正文 HTML 里抽，按讲缓存，第二次进入零 RPC、零解析。
   * silent=true 只更新缓存（后台补取别的页签时用），不动面板正在显示的目录。 */
  const katexRef = useRef('');
  /* KaTeX 样式按内容指纹共用一份（15 讲内容一致），缓存里存的是同一个字符串引用 */
  const katexCssCacheRef = useRef(new Map());
  const applyToc = useCallback((key, html, silent) => {
    const tag = tocFingerprint(html);
    let data = tocCacheRef.current.get(key);
    if (!data || data.tag !== tag) {
      const extracted = extractToc(html);
      let katex = '';
      if (extracted.katexCss) {
        const fp = tocFingerprint(extracted.katexCss);
        katex = katexCssCacheRef.current.get(fp);
        if (!katex) {
          katex = katexPanelCss(extracted.katexCss);
          katexCssCacheRef.current.set(fp, katex);
        }
      }
      data = Object.assign({ tag }, extracted, { katexCss: katex });
      tocCacheRef.current.set(key, data);
    }
    if (silent) return;
    setTocItems(data.items || []);
    setTocReady(true);
    if (data.katexCss && !katexRef.current) {
      katexRef.current = data.katexCss;
      setKatexCss(data.katexCss);
    }
  }, []);

  /* 跳转统一走带 id 的 request；不传 docId 就发给活动页签。回包说没找到就提示。 */
  const jumpToBlock = useCallback(
    async (blockId, anchor, docId) => {
      const bridge = docId ? bridgeFor(docId) : bridgeRef.current;
      if (!blockId && !anchor) return false;
      /* 目标正文没声明 jump 能力时不发请求（按钮/目录/书签各条入口都落到这里），
       * 逐条入口各写一遍会把「缺能力」的判定散成好几处。 */
      if (!hasCapability('jump', docId)) {
        pushToast('跳转不可用：当前正文没有声明 jump 能力', 'error');
        return false;
      }
      /* 正文还没就绪的页签不会有回包，这种等待不是故障——超时提示只给已就绪的页签。
       * 未就绪时调用方已把跳转写进该页签的 pending，由 ready 处理器补发。 */
      const target = docTabsRef.current.find((item) => item.id === (docId || docActiveRef.current));
      if (target && target.kind === 'lecture' && !target.ready) return false;
      const reply = await bridge.request('jump', { blockId: blockId || '', anchor: anchor || '' }, 4000);
      if (!reply) {
        pushToast('正文没有回包，跳转未完成', 'error');
        return false;
      }
      if (reply.ok === false || reply.found === false) {
        pushToast('正文里没有找到目标块' + (blockId ? '（' + blockId + '）' : ''), 'error');
        return false;
      }
      return true;
    },
    [bridgeFor, hasCapability, pushToast],
  );

  /* 正文选区与标记重放：选区由桥上报，标记只经既有 mark 消息重放（task-18）。 */
  /* 每次正文就绪后按 sidecar 重放本讲标记：桥按 quote 在块内重定位句子。
   * 旧数据里把块 id 写进 quote 的条目定位必然失败，这里不提示、不阻断阅读。 */
  async function replayMarks(lectureKey, docId) {
    if (!lectureKey) return;
    let marks = null;
    try {
      marks = await api.readSidecar('marks');
    } catch {
      /* 标记读不到：这次不重放，阅读不受影响 */ return;
    }
    const entries = ((marks && marks.entries) || []).filter(
      (entry) => entry && entry.lecture === lectureKey && entry.blockId && entry.quote,
    );
    if (!entries.length) return;
    /* 重放发给这一份正文自己的桥：隐藏页签的标记也要重放，切回去高亮就在 */
    const bridge = docId ? bridgeFor(docId) : bridgeRef.current;
    const replies = await Promise.all(
      entries.map((entry) =>
        bridge.request(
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
        ),
      ),
    );
    const missed = replies.filter((reply) => !reply || reply.applied === false).length;
    /* 只有定位失败才提示：旧数据里把块 id 当 quote 写的条目必然落在这一类 */
    if (missed) pushToast('本讲有 ' + missed + ' 处标记没能在正文定位', 'error');
  }

  /* 取某一讲的正文并装进指定页签：单文件 → 注入嵌入样式与错题按钮脚本 → Blob → iframe。
   * 只有这一讲还没有正文时才调用（新开页签、恢复上次页签、切到还没加载过的页签）。
   * jump 有值就记成待跳；没有就按 progress 续读。 */
  const loadLectureDoc = useCallback(
    async (id, key, jump) => {
      if (!id || !key) return;
      const doc = docTabsRef.current.find((item) => item.id === id);
      if (doc && (doc.url || doc.loading)) return;
      patchDoc(id, { loading: true, error: null });
      try {
        /* 续读与取件并行：显式跳转时不必读进度 */
        const [file, progress] = await Promise.all([
          api.readLectureFile(key),
          jump ? Promise.resolve(null) : api.readSidecar('progress').catch(() => null),
        ]);
        const html = file && (file.html || file.text);
        if (!html) throw new Error('Host 没有返回单文件正文');
        /* 续读（A4）：这一讲有进度记录就跳回上次的块，位置在 ready 后消费 */
        if (!jump && progress && progress.lectures && progress.lectures[key]) {
          const resume = progress.lectures[key];
          if (resume && resume.blockId) {
            patchDoc(id, { pending: { blockId: resume.blockId, anchor: resume.anchor || '', resume: true } });
          }
        }
        /* 后台补取的页签只进目录缓存，不动面板正在显示的讲内目录 */
        applyToc(key, html, id !== docActiveRef.current);
        const state = rootThemeState(stateRef.current.pack, stateRef.current.theme);
        patchDoc(id, {
          url: URL.createObjectURL(readerBlob(html, state.packId, state.themeId)),
          loading: false,
        });
      } catch (err) {
        patchDoc(id, { error: err, loading: false });
      }
    },
    [applyToc, patchDoc],
  );

  /* 正文取件失败的重试：错误封面上的「重试」先把失败态清掉再取一次。
   * loadLectureDoc 见到 url/loading 会早退，所以这里把这两项一起清掉（失败态本身没留下 url，
   * 清一次防的是失败前那份旧 Blob）。 */
  const retryDoc = useCallback(
    (id) => {
      const doc = docTabsRef.current.find((item) => item.id === id);
      if (!doc || !doc.key) return;
      if (doc.url) URL.revokeObjectURL(doc.url);
      docTabsRef.current = docTabsRef.current.map((item) =>
        item.id === id ? Object.assign({}, item, { url: '', loading: false, error: null }) : item,
      );
      setDocTabs(docTabsRef.current);
      loadLectureDoc(id, doc.key, null);
    },
    [loadLectureDoc],
  );

  /* 取正文（新开一讲）：这一讲已经有页签就切过去，不重建正文；没有就建一个空页签再激活，
   * 正文由下面的「活动页签缺正文就补取」统一加载。 */
  const openLecture = useCallback(
    (entry, drill, jump) => {
      if (!entry) return;
      const open = docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === entry.key);
      if (open) {
        const cached = tocCacheRef.current.get(entry.key);
        if (cached) {
          setTocItems(cached.items || []);
          setTocReady(true);
        }
        activateDoc(open.id);
        /* 页签上开着本讲题目汇总就切回正文：点讲次就是要读正文 */
        if (open.view !== 'reader') patchDoc(open.id, { view: 'reader' });
        if (drill !== false) {
          setNavLevel('lecture');
          writeLS(LS.level, 'lecture');
          /* 讲内层级没有页签栏了：侧栏一律回到本讲目录，别停在上一层的列表上 */
          setTab('toc');
        }
        if (jump && (jump.blockId || jump.anchor)) {
          if (jump.anchor) patchDoc(open.id, { anchor: jump.anchor });
          jumpToBlock(jump.blockId || '', jump.anchor || '', open.id);
        }
        return;
      }
      docSeqRef.current += 1;
      const id = 'doc' + docSeqRef.current;
      const record = {
        id,
        kind: 'lecture',
        key: entry.key,
        title: entry.title || entry.outputFile || entry.key,
        label: lectureLabelOf(entry) || '',
        /* view: reader=正文，summary=本讲题目汇总（同一页签里的另一面，不开新页签；
         * 页签 kind 才用 digest 这个词，见 TK-75） */
        view: 'reader',
        url: '',
        ready: false,
        blocks: [],
        caps: [],
        anchor: '',
        error: null,
        pending:
          jump && (jump.blockId || jump.anchor) ? { blockId: jump.blockId || '', anchor: jump.anchor || '' } : null,
      };
      /* 重开这一讲时接上关页签时留存的阅读位置（标 dirty 的那一份），
       * 新页签一开就有取位依据，加书签/标记不必等 progress 上报；接上即消费掉，
       * 正文 ready 后按新文档重新记。正文本身仍重取（host 缓存命中即无读盘）。 */
      const retained = docPosRef.current.get('L:' + entry.key);
      if (retained) {
        docPosRef.current.set(id, {
          blockId: retained.blockId || '',
          anchor: retained.anchor || '',
          scrollRatio: Number(retained.scrollRatio) || 0,
        });
        docPosRef.current.delete('L:' + entry.key);
      }
      /* 先落进列表再激活：ready 可能早于取件返回 */
      docTabsRef.current = docTabsRef.current.concat([record]);
      setDocTabs(docTabsRef.current);
      activateDoc(id);
      if (drill !== false) {
        setNavLevel('lecture');
        writeLS(LS.level, 'lecture');
        setTab('toc');
      }
      loadLectureDoc(id, entry.key, jump);
    },
    [applyToc, jumpToBlock, activateDoc, patchDoc, loadLectureDoc],
  );

  /* 例题 / 错题 / 查询点一条：目标讲已有页签就切过去再跳，没有就新开一个再跳。
   * 这条路径 drill=false——用户是在列表里逐条过，侧栏要保持原视图；
   * 只有主动点讲次（onOpen → openLecture 缺省）才 drill 到讲内目录。 */
  const openAndJump = useCallback(
    (lectureKey, blockId, anchor) => {
      if (!lectureKey) return;
      const entry = (lectures || []).find((l) => l.key === lectureKey) || { key: lectureKey };
      const open = docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === entry.key);
      if (open) {
        activateDoc(open.id);
        /* 点条目就是要看正文：页签上开着本讲汇总的话先切回正文那一面 */
        if (open.view !== 'reader') patchDoc(open.id, { view: 'reader' });
        if (anchor) patchDoc(open.id, { anchor });
        /* 还在取件的页签不会有回包（正文没就绪，jump 消息无人应答）。把跳转记成
         * 这一页签的 pending，交给 ready 处理器统一消费——与新建页签走同一条路径。 */
        if (!open.ready) {
          patchDoc(open.id, { pending: { blockId: blockId || '', anchor: anchor || '' } });
          return;
        }
        jumpToBlock(blockId || '', anchor || '', open.id);
        return;
      }
      openLecture(entry, false, { blockId: blockId || '', anchor: anchor || '' });
    },
    [lectures, jumpToBlock, openLecture, activateDoc, patchDoc],
  );

  /* 无记忆时首屏开哪一讲——进度记录里最近读过的那一讲 → 块数最少的一讲
   * （DOM 规模的代理）→ null（停在空封面）。取索引第一讲等于直接挑体积与 DOM 规模的最大值，
   * 冷启动首屏与后续切换都落在最慢的一档。是否自动打开属产品口径，本条不加设置项（LS 键表不动）。 */
  const pickBootLecture = useCallback(async (list) => {
    const rows = (list || []).filter((item) => item && item.key);
    if (!rows.length) return null;
    let progress = null;
    try {
      progress = await api.readSidecar('progress');
    } catch {
      progress = null;
    }
    const recorded = (progress && progress.lectures) || null;
    if (recorded) {
      let best = null;
      let bestAt = '';
      Object.keys(recorded).forEach((key) => {
        const row = rows.find((item) => item.key === key);
        if (!row) return;
        const at = String((recorded[key] && recorded[key].updatedAt) || '');
        if (!best || at > bestAt) {
          best = row;
          bestAt = at;
        }
      });
      if (best) return best;
    }
    const sized = rows.filter((item) => item.blockCount != null && Number.isFinite(Number(item.blockCount)));
    if (!sized.length) return null;
    return sized.slice().sort((a, b) => Number(a.blockCount) - Number(b.blockCount))[0];
  }, []);

  /* 首屏：把上次开着的页签原样摆回来（讲次 / 题目汇总页 + 活动页签都记在 localStorage）。
   * 正文不落盘，只补取正在看的那一个，其余切过去时再取。
   * 没有记忆或记忆坏了，就按 TK-96 的顺位挑一讲；连挑的依据都没有就停空封面。
   * 记录为空表是「用户把页签全关掉」，与「没有记录」不是一回事。 */
  useEffect(() => {
    if (!lectures || !lectures.length) return;
    if (docTabsRef.current.length) return;
    if (bootDocRef.current) return;
    const saved = readSavedTabs();
    if (saved) {
      const records = saved.tabs.map((item) => {
        docSeqRef.current += 1;
        const id = 'doc' + docSeqRef.current;
        if (item.kind === 'digest') return { id, kind: 'digest', title: '题目汇总页', ready: true };
        const entry = lectures.find((l) => l.key === item.key) || { key: item.key };
        return {
          id,
          kind: 'lecture',
          key: entry.key,
          title: entry.title || entry.outputFile || entry.key,
          label: lectureLabelOf(entry) || '',
          /* 面归一到 summary。盘上可能还留着改名前写的 digest 值（用户上次会话
           * 存的页签），读侧一并认下来，升级不丢用户当时开着的那一面。 */
          view: item.view === 'summary' || item.view === 'digest' ? 'summary' : 'reader',
          url: '',
          ready: false,
          blocks: [],
          caps: [],
          anchor: '',
          error: null,
          pending: null,
        };
      });
      docHadTabsRef.current = true;
      if (!records.length) {
        /* 空表：用户有意全关，停在空封面，别自己多开一讲 */
        bootDocRef.current = true;
        return;
      }
      bootDocRef.current = true;
      docTabsRef.current = records;
      setDocTabs(records);
      const index = saved.active >= 0 && saved.active < records.length ? saved.active : records.length - 1;
      const wanted = records[index];
      docActiveRef.current = wanted.id;
      setDocActive(wanted.id);
      if (wanted.kind === 'digest') setTab(TAB_DIGEST);
      else if (wanted.key) {
        setActiveKey(wanted.key);
        writeLS(LS.lecture, wanted.key);
      }
      return;
    }
    bootDocRef.current = true;
    const remembered = lectures.find((l) => l.key === activeKey);
    if (remembered) {
      openLecture(remembered, false);
      return;
    }
    pickBootLecture(lectures)
      .then((entry) => {
        if (entry) openLecture(entry, false);
      })
      .catch(() => {
        /* 取进度失败就停空封面，不硬开 */
      });
  }, [lectures, activeKey, openLecture, pickBootLecture]);

  /* 活动页签缺正文就补取（新开的、恢复后第一次切到的）；切回已加载过的页签什么都不做 */
  useEffect(() => {
    if (!docActive) return;
    const doc = docTabsRef.current.find((item) => item.id === docActive);
    if (!doc || doc.kind !== 'lecture') return;
    if (doc.url || doc.loading || doc.error) return;
    loadLectureDoc(doc.id, doc.key, doc.pending);
  }, [docActive, docTabs, loadLectureDoc]);

  /* TK-204（D64 用户汇报②）：切回已经加载过的页签时正文丢位置——非活动正文层被 display:none
   * 压成 0×0 视口，Blink 在隐藏期间把子文档的滚动偏移夹回 0，切回来没有任何人补跳。
   * 这里只在页签切换那一刻（prevDocRef）把 docPosRef 里存的那一块重新定位：目标须是已就绪的
   * 讲次页签，且存过块 id 或锚点。跳转推到本帧提交之后（later(..., 0)），让阅读层先恢复可见，
   * 否则子文档还是 0×0，跳过去又被夹回 0。不沿用待办里那条续读标记——它成功后会弹
   * 「已回到上次读到的位置」，页签来回切就反复弹。 */
  const prevDocRef = useRef('');
  useEffect(() => {
    const previous = prevDocRef.current;
    prevDocRef.current = docActive;
    if (!docActive || docActive === previous) return;
    const doc = docTabsRef.current.find((item) => item.id === docActive);
    if (!doc || doc.kind !== 'lecture' || !doc.ready) return;
    const pos = docPosRef.current.get(doc.id);
    if (!pos || (!pos.blockId && !pos.anchor)) return;
    later(() => {
      jumpToBlock(pos.blockId || '', pos.anchor || '', doc.id);
    }, 0);
  }, [docActive, docTabs, jumpToBlock]);

  /* 汇总页两面：活动页签是汇总页（kind=digest）→ book，讲次页签切到汇总面（view=summary）
   * → lecture（在判别式之前求值）。TK-75：kind 与 view 各用各的词，不再都叫 digest。 */
  const digestMode =
    activeDoc && activeDoc.kind === 'digest'
      ? 'book'
      : activeDoc && activeDoc.kind === 'lecture' && activeDoc.view === 'summary'
        ? 'lecture'
        : '';
  const digestLecture = digestMode === 'lecture' ? activeDoc.key || '' : '';

  /* iframe 就绪后同步状态：风格与明暗发给这一份正文自己的桥（隐藏页签也照样同步）。
   * 延时走 later 登记，面板卸载时清掉；桥由 bridgeFor 按「页签还在不在」把关。 */
  const onFrameLoad = useCallback(
    (docId) => {
      later(() => {
        const bridge = docId ? bridgeFor(docId) : bridgeRef.current;
        /* 首载把归一后的明暗下发一次（初始化已 resolveTheme，state 恒为 dark/light）。
         * 空串跳过 theme-sync 会让正文留引导脚本结果、汇总按 resolveTheme 回退，两边明暗相反。 */
        bridge.send('theme-sync', { theme: resolveTheme(stateRef.current.theme) });
        bridge.send('pack-sync', { pack: stateRef.current.pack });
        syncFrameHostTokens(bridge);
      }, 120);
    },
    [bridgeFor],
  );

  const choosePack = useCallback((next) => {
    setPack(next);
    writeLS(LS.pack, next);
    /* 所有开着的页签一起换：切回去不会突然变回旧风格 */
    bridgesRef.current.forEach((bridge) => {
      bridge.send('pack-sync', { pack: next });
      syncFrameHostTokens(bridge);
    });
  }, []);

  const toggleTheme = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    writeLS(LS.theme, next);
    bridgesRef.current.forEach((bridge) => {
      bridge.send('theme-sync', { theme: next });
      syncFrameHostTokens(bridge);
    });
  }, [theme]);

  /* 点讲内目录：先记下选中项（用于高亮），再让正文自己跳锚点 */
  const onTocJump = useCallback(
    (anchor) => {
      if (!anchor) return;
      patchActive({ anchor });
      jumpToBlock('', anchor);
    },
    [jumpToBlock, patchActive],
  );
  Object.assign(panel, {
    contractRef,
    capabilityListFor,
    hasCapability,
    progressTimersRef,
    stateViewportRef,
    docTimersRef,
    bootDocRef,
    later,
    stateRef,
    paneRef,
    hostPoke,
    setHostPoke,
    loadLectures,
    katexRef,
    katexCssCacheRef,
    applyToc,
    jumpToBlock,
    panelEventRef,
    replayMarks,
    loadLectureDoc,
    retryDoc,
    openLecture,
    openAndJump,
    pickBootLecture,
    prevDocRef,
    digestMode,
    digestLecture,
    onFrameLoad,
    choosePack,
    toggleTheme,
    onTocJump,
  });
}
