/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function usePanelDigest(panel) {
  const {
    api,
    digest,
    digestFilter,
    digestLecture,
    digestMode,
    digestSrc,
    later,
    openAndJump,
    pack,
    pushToast,
    setDigest,
    setDigestBusy,
    setDigestError,
    setDigestShownMs,
    setDigestSrc,
    setDigestTocGroups,
    setTab,
    stateRef,
    theme,
  } = panel;

  /* 汇总按 filter 缓存（键为 JSON.stringify(filter)，字节预算 32 MiB 淘汰），同筛选二次进入零 RPC */
  const digestCacheRef = useRef(new Map());
  const digestFrameRef = useRef(null);
  /* 汇总桥：所有 iframe 内操作（追加/刷新/滚动/主题/令牌）都经它，不再直读 contentDocument。 */
  const digestBridgeRef = useRef(null);
  /* 汇总面的滚动记忆改存 scrollRatio；progress 由桥上报，切回时经 frame.scroll 恢复。 */
  const digestScrollRef = useRef(0);
  const digestVisibleRef = useRef(false);
  /* 取数序号：连续切筛选时只认最后一次请求的结果 */
  const digestSeqRef = useRef(0);
  /* 汇总开始取数的时刻，用来量「首屏到题目可见」 */
  const digestT0Ref = useRef(0);
  /* 汇总分片上屏：待追加片段、本轮流式标记、iframe 桥是否就绪。 */
  const digestAppendRef = useRef([]);
  const digestStreamRef = useRef(null);
  const digestFrameReadyRef = useRef(false);
  /* 目录解析不再读 iframe DOM：按收到的完整 HTML 字符串在面板解析。 */
  const digestHtmlRef = useRef('');

  /* ── 汇总页取数（task-23）──
   * renderDigest(filter)：文档 ≤8 MiB 时一次回全文（mode:'full'）；超过时首片带文档头，
   * 之后 renderDigestChunk(nextCursor) 逐片续，末片 html 已带 </main> 与阅读脚本。
   * 拼好的是一份完整文档，交给 iframe.srcdoc 显示。
   * 两个入口共用这条管线：总题目汇总页用 digestFilter；本讲题目汇总用同一份难度与范围，
   * 讲次锁在当前这一讲。切到哪一面，取数就跟着哪一面走（digestMode 在视图判别式之前求值）。 */
  const digestQuery = useMemo(() => {
    if (!digestMode) return null;
    if (digestMode === 'lecture') {
      return digestFilterToQuery(Object.assign({}, digestFilter, { lecture: digestLecture }));
    }
    return digestFilterToQuery(digestFilter);
  }, [digestMode, digestLecture, digestFilter]);

  /* 汇总侧栏目录：解析完整 HTML，首屏与续片追加完各抽一次。 */
  const readDigestToc = useCallback(() => {
    const html = digestHtmlRef.current;
    if (!html) return [];
    try {
      return digestTocGroupsOf(new DOMParser().parseFromString(html, 'text/html'));
    } catch {
      return [];
    }
  }, []);

  /* 续片增量上屏：经 frame.append 逐片追加。某片没有 ok+applied 就作废本轮，
   * 收尾时退回整篇重建 srcdoc。 */
  const flushDigestAppend = useCallback(async () => {
    const stream = digestStreamRef.current;
    const queue = digestAppendRef.current;
    if (!stream || stream.broken || !digestFrameReadyRef.current || !queue.length) return;
    const bridge = digestBridgeRef.current;
    if (!bridge) {
      stream.broken = true;
      queue.length = 0;
      return;
    }
    while (queue.length) {
      const reply = await appendDigestSections(bridge, queue[0]);
      if (!reply) {
        stream.broken = true;
        queue.length = 0;
        return;
      }
      queue.shift();
      stream.appended = (Number(stream.appended) || 0) + 1;
    }
  }, []);

  /* 分片是否真的全部落地：按完整 HTML 的节数与已追加片数判，不读 iframe DOM。 */
  const digestStreamComplete = useCallback((data) => {
    const stream = digestStreamRef.current;
    if (!stream || stream.broken || digestAppendRef.current.length) return false;
    const count = (String((data && data.html) || '').match(/<section[^>]*mlp-digest-lecture/gi) || []).length;
    return (
      count >= (Number(data && data.lectures) || 0) && (Number(stream.appended) || 0) >= (Number(stream.total) || 0)
    );
  }, []);

  const loadDigest = useCallback(
    async (filter, opts) => {
      /* 先占序号再看缓存：命中缓存时也要把在飞的老请求作废，
       * 否则连改两次筛选时，上一条 RPC 的旧结果会在新结果之后落盘，把新结果盖掉。 */
      digestSeqRef.current += 1;
      const seq = digestSeqRef.current;
      const key = JSON.stringify(filter);
      const cache = digestCacheRef.current;
      digestStreamRef.current = null;
      digestAppendRef.current = [];
      digestFrameReadyRef.current = false;
      digestHtmlRef.current = '';
      const hit = cache.get(key);
      if (hit && !(opts && opts.force)) {
        /* 命中刷新队尾（LRU）：热条目不被最旧淘汰 */
        cache.delete(key);
        cache.set(key, hit);
        logDigest('缓存命中 ' + key + '（零 RPC）');
        digestT0Ref.current = Date.now();
        setDigestShownMs(0);
        digestHtmlRef.current = hit.html;
        setDigest(hit);
        setDigestTocGroups(readDigestToc() || []);
        setDigestBusy(null);
        setDigestError('');
        return;
      }
      const startedAt = Date.now();
      digestT0Ref.current = startedAt;
      setDigestShownMs(0);
      setDigestError('');
      setDigestBusy({ chunk: 0, chunks: 0 });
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
              '，建议分 ' +
              scale.pages +
              ' 页（分片按讲次边界）',
          );
        }
        /* 首片先上屏：chunked 的首片自带文档头，tail 也在首包里，两段拼起来就是一份完整文档。 */
        const stream =
          first.mode === 'chunked' && first.nextCursor && typeof first.tail === 'string' && first.tail
            ? { key, appended: 0, total: 0, broken: false, done: false }
            : null;
        if (stream) {
          digestStreamRef.current = stream;
          digestHtmlRef.current = digestFirstScreen(first);
          setDigest(buildDigestEntry(first, digestFirstScreen(first), filter, key, startedAt));
        }
        /* 续片消费拆到 fetchDigestChunks：逐片取下一片、守卫在飞序号、回写进度文案 */
        const collected = await fetchDigestChunks(
          api,
          first,
          seq,
          digestSeqRef,
          (busy) => setDigestBusy(busy),
          stream
            ? (piece) => {
                if (seq !== digestSeqRef.current) return;
                const sections = digestChunkSections(piece);
                if (!sections) return;
                digestHtmlRef.current += sections;
                stream.total += 1;
                digestAppendRef.current.push(sections);
                void flushDigestAppend();
              }
            : null,
        );
        if (collected.stale || seq !== digestSeqRef.current) return;
        const data = buildDigestEntry(first, collected.html, filter, key, startedAt);
        cache.set(key, data);
        evictDigestCache(cache, DIGEST_CACHE_BUDGET);
        logDigest(
          '拼接完成 ' +
            (collected.html.length / 1048576).toFixed(2) +
            ' M 字符 · 取数合计 ' +
            data.fetchMs +
            'ms · 缓存 ' +
            cache.size +
            ' 份' +
            (stream ? ' · 分片追加 ' + stream.appended + ' 片' : ''),
        );
        /* 分片全部经桥落地后让 iframe 重跑阅读脚本；有片段没落地就作废，effect 退回整篇重建。 */
        if (stream && digestStreamRef.current === stream) {
          await flushDigestAppend();
          if (!stream.broken && digestStreamComplete(data)) {
            stream.done = true;
            const refreshed = await reinitDigestReading(digestBridgeRef.current);
            if (!refreshed) stream.broken = true;
            else setDigestTocGroups(readDigestToc() || []);
          } else {
            stream.broken = true;
            digestStreamRef.current = null;
            digestAppendRef.current = [];
          }
        }
        digestHtmlRef.current = data.html;
        setDigestTocGroups(readDigestToc() || []);
        /* 交给 React 的条目与缓存条目分开引用：关掉汇总页签再打开走缓存命中、状态引用没变。 */
        setDigest(Object.assign({}, data));
        setDigestBusy(null);
      } catch (err) {
        if (seq !== digestSeqRef.current) return;
        digestStreamRef.current = null;
        digestAppendRef.current = [];
        setDigestBusy(null);
        setDigestError(errText(err));
      }
    },
    [flushDigestAppend, readDigestToc, digestStreamComplete],
  );

  /* 切到汇总那一面（总题目汇总页或本讲题目汇总）、或改筛选：取数（命中缓存则零 RPC） */
  useEffect(() => {
    if (!digestQuery) return;
    loadDigest(digestQuery);
  }, [digestQuery, loadDigest]);

  /* srcdoc 只在汇总数据变化时重建；分片上屏已经把文档画在屏上时不再重建。 */
  useEffect(() => {
    const stream = digestStreamRef.current;
    if (stream && stream.done && digest && stream.key === digest.filterKey) return;
    setDigestTocGroups(null);
    digestFrameReadyRef.current = false;
    if (!digest || !digest.html) {
      setDigestSrc('');
      return;
    }
    setDigestSrc(digestDocument(digest.html, stateRef.current.pack, stateRef.current.theme));
  }, [digest]);

  /* 汇总桥就绪：发首载主题/风格/令牌，补排队续片，抽目录，记首屏耗时。 */
  const onDigestReady = useCallback(() => {
    digestFrameReadyRef.current = true;
    digestScrollRef.current = 0;
    const bridge = digestBridgeRef.current;
    if (bridge) {
      bridge.send('theme-sync', { theme: resolveTheme(stateRef.current.theme) });
      bridge.send('pack-sync', { pack: stateRef.current.pack });
      syncFrameHostTokens(bridge);
    }
    if (digestT0Ref.current) {
      setDigestShownMs(Date.now() - digestT0Ref.current);
      digestT0Ref.current = 0;
    }
    void flushDigestAppend();
    setDigestTocGroups(readDigestToc() || []);
  }, [flushDigestAppend, readDigestToc]);

  const onDigestProgress = useCallback((payload) => {
    if (!digestVisibleRef.current) return;
    digestScrollRef.current = Number(payload && payload.scrollRatio) || 0;
  }, []);

  /* 汇总里点一条题目：切回阅读页 → 打开对应讲（同讲不重建 Blob）→ 跳到该块。 */
  const openDigestItem = useCallback(
    (lectureKey, blockId, anchor) => {
      if (!lectureKey) return;
      setTab('toc');
      openAndJump(lectureKey, blockId, anchor);
    },
    [openAndJump],
  );

  const onDigestOpen = useCallback(
    (payload) => {
      openDigestItem(payload.lecture, payload.blockId, payload.anchor);
    },
    [openDigestItem],
  );

  useEffect(() => {
    const bridge = digestBridgeRef.current || createBridge(() => digestFrameRef.current);
    digestBridgeRef.current = bridge;
    bridge.onReady(onDigestReady);
    bridge.onProgress(onDigestProgress);
    bridge.onDigestOpen(onDigestOpen);
    bridge.bind();
    return () => bridge.dispose();
  }, [onDigestReady, onDigestProgress, onDigestOpen]);

  /* 切风格/明暗/取到新 srcdoc：发给这份汇总自己的桥（隐藏期间也同步）。 */
  useEffect(() => {
    const bridge = digestBridgeRef.current;
    if (!bridge) return;
    bridge.send('theme-sync', { theme: resolveTheme(theme) });
    bridge.send('pack-sync', { pack });
    syncFrameHostTokens(bridge);
  }, [pack, theme, digestSrc]);

  /* iframe load 只做首屏计时；真正就绪、续片与主题同步都由桥 ready 承接。 */
  const onDigestLoad = useCallback(() => {}, []);

  /* 切回汇总面时把滚动比例经 frame.scroll 恢复（display:none 期间子文档偏移会被夹回 0）。 */
  useEffect(() => {
    digestVisibleRef.current = !!digestMode;
    if (!digestMode) return undefined;
    const ratio = digestScrollRef.current;
    if (!(ratio > 0)) return undefined;
    const timer = later(() => {
      const bridge = digestBridgeRef.current;
      if (bridge) void bridge.request('frame', { action: 'scroll', scrollRatio: ratio }, 1200);
    }, 0);
    return () => clearTimeout(timer);
  }, [digestMode]);

  /* 汇总目录点一条：经既有 jump 消息在这份汇总文档里滚到目标。 */
  const jumpInDigest = useCallback(
    async (id) => {
      const bridge = digestBridgeRef.current;
      const reply = bridge ? await bridge.request('jump', { blockId: '', anchor: id }, 3000) : null;
      if (!reply || reply.ok === false || reply.found === false) {
        pushToast('汇总文档里没找到这一节', 'error');
        return false;
      }
      return true;
    },
    [pushToast],
  );

  Object.assign(panel, {
    digestCacheRef,
    digestFrameRef,
    digestBridgeRef,
    digestHtmlRef,
    digestScrollRef,
    digestVisibleRef,
    digestSeqRef,
    digestT0Ref,
    digestAppendRef,
    digestStreamRef,
    digestFrameReadyRef,
    digestQuery,
    readDigestToc,
    flushDigestAppend,
    digestStreamComplete,
    loadDigest,
    openDigestItem,
    onDigestLoad,
    jumpInDigest,
  });
}
