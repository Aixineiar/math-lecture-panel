/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* TK-22：usePanelReader 追加的面板键清单（31 键，单点定义）+ 逐键语义与归属。
 * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
 *   contractRef — 桥中央表的引用（消息类型 → 处理函数查表）
 *   capabilityListFor — 按页签 id 取该正文声明的能力清单
 *   hasCapability — 能力门控：空清单放行，有清单按清单过滤
 *   progressTimersRef — 进度上报的防抖定时器（页签 id → timer）
 *   stateViewportRef — 状态上报的视口块（跨讲检索看当前可见块）
 *   docBlobCacheRef — 正文 Blob URL 缓存（页签 id → { url, revoke }，关页签即 revoke）
 *   docTimersRef — 取件超时与重试定时器（页签 id → timer）
 *   bootDocRef — 首帧只恢复一次的闸门
 *   later — 延迟执行队列（订阅/派发的微任务）
 *   stateRef — 状态上报取最新值的引用（30s 心跳读它）
 *   paneRef — 侧栏滚动容器节点（切视图后恢复原滚动位）
 *   hostPoke — 宿主 primitives 轮询计数（重渲染触发器）
 *   setHostPoke — 写 hostPoke（轮询发现新 primitives 时 +1）
 *   loadLectures — 拉讲次索引（listLectures）并归一
 *   katexRef — 讲内目录公式渲染器（KaTeX 实例缓存）
 *   katexCssCacheRef — 讲内目录 KaTeX 样式串缓存（同源只取一次）
 *   applyToc — 把讲内目录条目落到面板状态
 *   jumpToBlock — 桥 jump 消息发送点（块定位）
 *   panelEventRef — 面板事件（mark/selection 等）的派发引用
 *   replayMarks — 正文就绪后重放本讲标记（高亮）
 *   loadLectureDoc — 打开一讲的取件编排（readLectureFile → Blob URL）
 *   retryDoc — 取件失败的重试入口
 *   openLecture — 总目录点一讲（切页签/层级/落盘）
 *   openAndJump — 跨讲打开并跳到某块
 *   pickBootLecture — 首帧挑要恢复的讲次（页签表优先）
 *   digestMode — 汇总面开关（book / lecture / 空串）
 *   digestLecture — 本讲汇总当前讲次键
 *   onFrameLoad — 正文 iframe load 回调（桥交接入口）
 *   choosePack — 切换正文风格
 *   toggleTheme — 切换正文明暗
 *   onTocJump — 讲内目录点条目跳转 */

const PANEL_READER_KEYS = [
  'contractRef',
  'capabilityListFor',
  'hasCapability',
  'progressTimersRef',
  'stateViewportRef',
  'docBlobCacheRef',
  'docTimersRef',
  'bootDocRef',
  'later',
  'stateRef',
  'paneRef',
  'hostPoke',
  'setHostPoke',
  'loadLectures',
  'katexRef',
  'katexCssCacheRef',
  'applyToc',
  'jumpToBlock',
  'panelEventRef',
  'replayMarks',
  'loadLectureDoc',
  'retryDoc',
  'openLecture',
  'openAndJump',
  'pickBootLecture',
  'digestMode',
  'digestLecture',
  'onFrameLoad',
  'choosePack',
  'toggleTheme',
  'onTocJump',
];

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
    navLevel,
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
  /* D-28：按讲次记录「最近一次已落盘（或载入时的基线）」的进度记录。上报记录与它等价时
   * 直接跳过，不 bump revision/updatedAt、不产 backup/timeline 噪声。 */
  const progressWrittenRef = useRef(new Map());
  /* D-29：pending 动作的消费闸门——ready 回调和 docActive/docTabs effect 可能同一轮都来，
   * 用本集合保证同一页签的补跳/ratio 只执行一次，避免重复滚动。 */
  const settlingRef = useRef(new Set());
  const stateViewportRef = useRef(new Map());
  /* UX9-C1：讲次 Blob URL 会话级复用缓存。同一讲重复打开（含关掉页签再开）不再重建 Blob / 重解析文档；
   * 键带 pack+theme，风格明暗切换后旧条目自然失配回退重建。Blob 的生命周期由这份缓存接管：
   * 关页签与正文帧 LRU 淘汰都不释放 URL，只有缓存自己按条数上限淘汰和面板卸载时才撤销。 */
  const docBlobCacheRef = useRef(new Map());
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
      /* TK-186（D160）：消费 ready 回传的讲次号与标题。这两个字段在桥 19 消息里是冻结的
       * 必填载荷（桥 19 extend-only 不可删），面板此前只取 blocks/caps/pack 而把它们丢掉，
       * 于是页签名只能靠本地索引；索引缺 title 时就只剩 l3 这类键。 */
      if (payload && payload.title) patch.frameTitle = String(payload.title);
      if (payload && payload.lectureNumber != null && payload.lectureNumber !== '') {
        patch.frameNumber = payload.lectureNumber;
      }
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
      /* 跨讲跳转与续读：新文档就绪后再发，并校验回包。
       * UX-3 二轮：续读（pending.resume）的定位完全由文档自己的 data-mlp-start 段完成——
       * 它按 30% 线落在首帧前，面板再补一次跳只会把「已经对了的位置」按块顶重新摆一遍，
       * 于是 30% 线掉进下一块，往返一次前进一块。resume 这条路径不再补跳；
       * 只有显式跨讲跳转（用户点名要看某块）才在 ready 后补一次即时校验。 */
      const pending = doc && doc.pending;
      if (pending && pending.resume && (pending.blockId || pending.anchor)) {
        patchDoc(docId, { pending: null });
        if (pending.anchor) patchDoc(docId, { anchor: pending.anchor });
        pushToast('已回到上次读到的位置', 'info');
      } else if (pending && (pending.blockId || pending.anchor || pending.ratio !== undefined)) {
        /* D-29：块/锚点/ratio 的待落地动作统一交给 settlePending；新页签此刻可能还没成为
         * 可见活动页，未满足时 pending 保留，切回/可见后由 effect 再消费。 */
        later(() => {
          settlePending(docId);
        }, 0);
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
      /* D-28：只有真实用户滚动/跳转（桥标 origin='user'|'jump'）才允许持久化。
       * 启动/恢复/布局的合成上报（origin='init'）与旧烘焙桥的无 origin 上报只更新内存位置
       * （书签/标记取位仍可用），不排定时器、不写盘、不刷新 updatedAt。 */
      const origin = payload && typeof payload.origin === 'string' ? payload.origin : '';
      if (origin !== 'user' && origin !== 'jump') return;
      /* 计时器与待写数据按讲次分开。任何一讲的上报只重启自己那条防抖，
       * 在两讲之间快速滚动（1.5s 内各滚一次）时，两讲的进度都要能落盘。 */
      const queued = progressTimersRef.current.get(key);
      if (queued && queued.timer) clearTimeout(queued.timer);
      const payloadNext = {
        anchor: payload.anchor || '',
        blockId: payload.blockId || '',
        scrollRatio: Number(payload.scrollRatio) || 0,
      };
      const timer = setTimeout(() => {
        progressTimersRef.current.delete(key);
        const last = progressWrittenRef.current.get(key);
        if (progressRecordEqual(last, payloadNext)) return;
        api
          .patchSidecar('progress', (data) => {
            data.lectures = data.lectures || {};
            data.lectures[key] = Object.assign({}, payloadNext, { updatedAt: nowIso() });
            return data;
          })
          .then(() => {
            progressWrittenRef.current.set(key, payloadNext);
            setProgressSaveFailed(false);
          })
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
      /* task-18：pack-changed 只作同步通报；风格持久化与面板状态只由面板动作写入。
       * 这条守卫只防这条消息，不防同源直写（sandbox 含 allow-same-origin）。 */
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
      /* UX-8：右键那一刻由正文序列化的选区随消息带来，优先于面板快照 */
      panel.markBlock(payload && payload.color, payload && payload.selection);
    },
    /* 右键菜单点删除：把这条标记从 sidecar 与正文里一起摘掉 */
    markRemove(docId, payload) {
      if (docId !== docActiveRef.current) return;
      panel.deleteMarkById(payload && payload.markId);
    },
    /* 正文选区快照（桥 selection 上报）：只有活动页签才覆盖面板当前选区。
     * UX-8：跨块选择带 crossBlock/endBlockId，面板据此说明归属，不再静默。 */
    selection(docId, payload) {
      const picked =
        payload && payload.blockId && payload.quote
          ? {
              blockId: payload.blockId,
              anchor: payload.anchor || '',
              quote: payload.quote,
              prefix: payload.prefix || '',
              suffix: payload.suffix || '',
              crossBlock: !!payload.crossBlock,
              endBlockId: payload.endBlockId || '',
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

  /* D-29：消费页签上的 pending 动作（块/锚点优先，其次 ratio）。只在页签已 ready 且是当前活动
   * 页（layers 可见）时执行；blockId > anchor > ratio 的优先级在写入 pending 前已按调用契约选好，
   * 这里若两者同时存在仍以块/锚点优先。ratio 必须检查桥回执 applied===true，不把请求已发当成功。
   * 返回 Promise<boolean> 仅供同闭包内部/测试观察；未执行（非活动、未响应）返回 false。 */
  async function settlePending(docId) {
    const doc = docTabsRef.current.find((item) => item.id === docId);
    if (!doc || doc.kind !== 'lecture' || doc.ready !== true) return false;
    if (docActiveRef.current !== docId) return false;
    const pending = doc.pending;
    if (!pending || pending.resume) return false;
    const hasBlock = !!(pending.blockId || pending.anchor);
    const hasRatio = pending.ratio !== undefined && pending.ratio !== null;
    if (!hasBlock && !hasRatio) return false;
    if (settlingRef.current.has(docId)) return false;
    settlingRef.current.add(docId);
    patchDoc(docId, { pending: null });
    try {
      if (hasBlock) {
        const ok = await jumpToBlock(pending.blockId || '', pending.anchor || '', docId, { instant: true });
        if (ok && pending.anchor) patchDoc(docId, { anchor: pending.anchor });
        return ok;
      }
      const reply = await bridgeFor(docId).request(
        'frame',
        { action: 'scroll', scrollRatio: Number(pending.ratio) || 0 },
        3000,
      );
      return !!(reply && reply.applied === true);
    } finally {
      settlingRef.current.delete(docId);
    }
  }

  /* D-29：已就绪的隐藏页签被激活（或待跳在就绪时恰好不是活动页）时，由本 effect 在 commit 后
   * 消费 pending；ready 回调里对同一页签的补跳由 settlingRef 去重。 */
  useEffect(() => {
    if (!docActive) return;
    const doc = docTabsRef.current.find((item) => item.id === docActive);
    if (doc && doc.kind === 'lecture' && doc.ready && doc.pending && !doc.pending.resume) {
      later(() => {
        settlePending(docActive);
      }, 0);
    }
  }, [docActive, docTabs]);

  /* 卸载：注销所有正文选区监听、解绑所有页签的桥、把正文 Blob 缓存全部撤销并清空。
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
      docBlobCacheRef.current.forEach((entry) => {
        try {
          if (entry && entry.url) URL.revokeObjectURL(entry.url);
        } catch {
          /* URL 已释放：重复释放忽略 */
        }
      });
      docBlobCacheRef.current.clear();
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
      /* D-27：LS 覆盖值（用户上次点「识别」确认的目录）非空时优先，并以它重新识别；为空时
       * 走 Host 活动工作区的默认目录（lectureSourceDir / workspace.sourceDir，只有 Host 知道）。
       * 非空但无效的 LS 路径如实报该路径无效，不静默回落到 config；两者皆空标记为未配置
       *（source='none'），不报「路径无效」。 */
      const override = String(readLS(LS.dir, '') || '').trim();
      if (override) {
        try {
          const report = await api.recognizeFolder(override);
          setRecognition(recognitionWithSource(report, 'ls', override));
        } catch (err) {
          setRecognition(
            recognitionWithSource(
              { dir: override, lectures: [], ignored: [], chapters: [], error: errText(err) },
              'ls',
              override,
            ),
          );
        }
      } else {
        const hostReport = data && data.recognition ? data.recognition : null;
        /* ST-55：listLectures 的 recognition 只是脱敏元信息（dir/ignored/chapters/readBytes/skipped，
         * 不含 lectures 清单）。直接拿它当识别报告，会把「识别 N 讲」算成 0 讲，未构建提示与
         * 可读索引 0 提示全部失效。默认目录不由 Client 拼：不带参数调 recognizeFolder()，Host 在
         * 活动工作区上回完整报告（含 lectures）；调用失败才退回 listLectures 的元信息（保留来源/
         * 路径归因，至少不丢识别状态）。空目录的 directory-not-found 归 'none'（未配置），与手动
         * 识别对同一份报告的口径一致。 */
        let report = null;
        try {
          report = await api.recognizeFolder();
        } catch (err) {
          report = null;
        }
        if (report && typeof report === 'object') {
          const source = recognitionConfigSourceOf(report);
          setRecognition(recognitionWithSource(report, source, typeof report.dir === 'string' ? report.dir : ''));
        } else {
          setRecognition(
            recognitionWithSource(
              hostReport,
              recognitionConfigSourceOf(hostReport),
              hostReport && typeof hostReport.dir === 'string' ? hostReport.dir : '',
            ),
          );
        }
      }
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

  /* 跳转统一走带 id 的 request；不传 docId 就发给活动页签。回包说没找到就提示。
   * opts.instant：恢复进度、页签切换这类「用户不是主动去某处」的定位走即时（behavior:'instant'，
   * 与 schema 的 jump.payload.behavior 枚举同一套词），否则阅读核心会按 CSS 的
   * scroll-behavior:smooth 播一段动画——用户看到的就是「先回顶端再缓缓下翻」（UX-3）。
   * 用户主动点的目录/书签/搜索仍走 smooth。 */
  const jumpToBlock = useCallback(
    async (blockId, anchor, docId, opts) => {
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
      const behavior = opts && opts.instant ? 'instant' : 'smooth';
      const reply = await bridge.request('jump', { blockId: blockId || '', anchor: anchor || '', behavior }, 4000);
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
  /* 每次正文就绪后按 sidecar 重放本讲标记：桥按 quote 在块内重定位句子（纯文本口径跳过 .katex）。
   * D-30：旧数据（quote 含 KaTeX/零宽文本等）定位失败时不自动重绑、不改写 sidecar；标为
   * 不可重放并只提示一次（每页面会话一次 info），后续重开/切回不再重复请求与刷 error toast。 */
  async function replayMarks(lectureKey, docId) {
    if (!lectureKey) return;
    let marks = null;
    try {
      marks = await api.readSidecar('marks');
    } catch {
      /* 标记读不到：这次不重放，阅读不受影响 */ return;
    }
    const entries = ((marks && marks.entries) || []).filter(
      (entry) =>
        entry &&
        entry.lecture === lectureKey &&
        entry.blockId &&
        entry.quote &&
        !LEGACY_UNREPLAYABLE_MARK_IDS.has(entry.id),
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
    let newlyMissed = 0;
    entries.forEach((entry, index) => {
      const reply = replies[index];
      const applied = !!(reply && reply.applied === true);
      if (!applied && entry.id && !LEGACY_UNREPLAYABLE_MARK_IDS.has(entry.id)) {
        LEGACY_UNREPLAYABLE_MARK_IDS.add(entry.id);
        newlyMissed += 1;
      }
    });
    if (newlyMissed) {
      pushToast(
        '本讲有 ' + newlyMissed + ' 处旧标记与当前正文的纯文本口径不匹配，已标为不可重放（不会自动改写）',
        'info',
      );
    }
  }

  /* 取某一讲的正文并装进指定页签：单文件 → 注入嵌入样式与错题按钮脚本 → Blob → iframe。
   * 只有这一讲还没有正文时才调用（新开页签、恢复上次页签、切到还没加载过的页签）。
   * jump 有值就记成待跳；没有就按 progress 续读。 */
  const loadLectureDoc = useCallback(
    async (id, key, jump) => {
      if (!id || !key) return;
      const doc = docTabsRef.current.find((item) => item.id === id);
      if (doc && (doc.url || doc.loading)) return;
      const state = rootThemeState(stateRef.current.pack, stateRef.current.theme);
      patchDoc(id, { loading: true, error: null });
      try {
        /* 续读与取件并行：显式跳转时不必读进度 */
        const [file, progress] = await Promise.all([
          api.readLectureFile(key),
          /* 基线进度总是读：续读只在非跳转时用；D-28 的 lastWritten 需要载入时的已存记录，
           * 这样真实滚动落回同一记录时也能等价跳过。 */
          api.readSidecar('progress').catch(() => null),
        ]);
        const html = file && (file.html || file.text);
        if (!html) throw new Error('Host 没有返回单文件正文');
        const storedProgress = progress && progress.lectures && progress.lectures[key];
        if (storedProgress && typeof storedProgress === 'object') {
          progressWrittenRef.current.set(key, {
            blockId: storedProgress.blockId || '',
            anchor: storedProgress.anchor || '',
            scrollRatio: Number(storedProgress.scrollRatio) || 0,
          });
        } else if (!progressWrittenRef.current.has(key)) {
          progressWrittenRef.current.set(key, null);
        }
        /* 续读（A4）：这一讲有进度记录就跳回上次的块。
         * UX-3：位置不再等 ready 之后补跳，而是当 start 传给 readerDocument，
         * 由文档在首帧绘制前自己定位（见 reader/50-injection.js）——这样不会先看到顶端再下翻。 */
        let start = null;
        if (!jump && progress && progress.lectures && progress.lectures[key]) {
          const resume = progress.lectures[key];
          if (resume && resume.blockId) {
            patchDoc(id, { pending: { blockId: resume.blockId, anchor: resume.anchor || '', resume: true } });
            start = {
              blockId: resume.blockId,
              anchor: resume.anchor || '',
              ratio: Number(resume.scrollRatio) || 0,
              /* 0.3：续读与正文采样（视口 30% 线）同一参考线。用 0（块顶）会让恢复后的
               * 30% 线落进下一块，页签往返一次前进一块（UX-3 二轮根因）。 */
              line: 0.3,
            };
          }
        } else if (jump && (jump.blockId || jump.anchor)) {
          /* 新开页签时带着明确目标（跨讲跳转）：同样首帧就位，ready 后只补一次即时校验 */
          start = { blockId: jump.blockId || '', anchor: jump.anchor || '', ratio: 0, line: 0 };
        }
        /* 后台补取的页签只进目录缓存，不动面板正在显示的讲内目录 */
        applyToc(key, html, id !== docActiveRef.current);
        /* UX9-C1 二轮：缓存键必须带续读定位身份。start 被烤进 Blob 的首帧定位脚本（data-mlp-start）；
         * 键里不含 start 时，首开顶部版本缓存下来，之后按中段位置续读重开会命中旧 URL，起始位置被
         * 旧 Blob 锁死。续读块/锚点/比例/参考线任一不同即各自成键；显式跨讲跳转不复用续读版本。 */
        const startKey = start ? `${start.blockId}|${start.anchor}|${start.ratio}|${start.line}` : '-';
        const blobKey = key + '|' + state.packId + '|' + state.themeId + '|' + tocFingerprint(html) + '|' + startKey;
        let cached = docBlobCacheRef.current.get(blobKey);
        if (!jump && cached && cached.url) {
          patchDoc(id, { url: cached.url, loading: false });
          return;
        }
        /* 缓存接管 Blob 生命周期：同键覆盖前先撤销旧 url；超出条数上限按写入次序淘汰最旧的一份，
         * 淘汰时先 revoke 再删。淘汰前跳过仍被 docTabsRef 引用的 url——撤掉会让那一讲空白，
         * 所以被引用的页签先置回封面并挂上 pending（由「活动页签缺正文
         * 就补取」那条 effect 重新取一份），URL 这才撤掉。 */
        const cache = docBlobCacheRef.current;
        const url = URL.createObjectURL(readerBlob(html, state.packId, state.themeId, start));
        const stale = cache.get(blobKey);
        if (stale && stale.url && stale.url !== url) URL.revokeObjectURL(stale.url);
        cache.delete(blobKey);
        cache.set(blobKey, { html, url, start });
        for (const oldKey of Array.from(cache.keys())) {
          if (cache.size <= DOC_BLOB_CACHE_LIMIT) break;
          if (oldKey === blobKey) continue;
          const entry = cache.get(oldKey);
          if (!entry) continue;
          if (entry.url) {
            docTabsRef.current.forEach((item) => {
              if (!item || item.url !== entry.url) return;
              const pos = docPosRef.current.get(item.id);
              patchDoc(item.id, {
                url: '',
                ready: false,
                loading: false,
                pending:
                  pos && (pos.blockId || pos.anchor) ? { blockId: pos.blockId || '', anchor: pos.anchor || '' } : null,
              });
            });
            URL.revokeObjectURL(entry.url);
          }
          cache.delete(oldKey);
        }
        patchDoc(id, { url, loading: false });
      } catch (err) {
        patchDoc(id, { error: err, loading: false });
      }
    },
    [applyToc, patchDoc],
  );

  /* 正文取件失败的重试：错误封面上的「重试」先把失败态清掉再取一次。
   * loadLectureDoc 见到 url/loading 会早退，所以这里把这两项一起清掉（失败态本身没留下 url，
   * 清一次防的是失败前那份旧 Blob）。旧 Blob 不在这里撤销：它的 URL 归缓存管，同键覆盖时由写入侧撤销。 */
  const retryDoc = useCallback(
    (id) => {
      const doc = docTabsRef.current.find((item) => item.id === id);
      if (!doc || !doc.key) return;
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
          patchDoc(open.id, { navLevel: 'lecture' });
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
        /* 层级归页签所有：drill 进来停讲内目录；逐条过列表（drill=false）保留当前层级（UX-11）。 */
        navLevel: drill === false ? (navLevel === 'lecture' ? 'lecture' : 'book') : 'lecture',
        url: '',
        ready: false,
        blocks: [],
        caps: [],
        anchor: '',
        error: null,
        pending:
          jump && (jump.blockId || jump.anchor)
            ? { blockId: jump.blockId || '', anchor: jump.anchor || '' }
            : jump && jump.ratio !== undefined && jump.ratio !== null
              ? { ratio: Number(jump.ratio) || 0, mode: 'ratio' }
              : null,
      };
      /* 重开这一讲时接上关页签时留存的阅读位置（关页签时留存的那一份），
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
        patchDoc(id, { navLevel: 'lecture' });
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
        /* 落盘里的每页签层级：旧记录缺字段回落 book；汇总页签进来停汇总目录（UX-11）。 */
        const restoredLevel = item.level === 'lecture' ? 'lecture' : 'book';
        if (item.kind === 'digest') {
          return { id, kind: 'digest', title: '题目汇总页', ready: true, navLevel: 'lecture' };
        }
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
          navLevel: restoredLevel,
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
      /* 活动镜像按活动页签自己的层级恢复（UX-11）；LS.level 只由层级动作写入作兜底，
       * 启动恢复不回写盘，保持「没落过层级就是 null」的旧口径。 */
      const wantedLevel = wanted.navLevel === 'lecture' ? 'lecture' : 'book';
      setNavLevel(wantedLevel);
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

  /* 页签切换定位完全由正文层保活承担：非活动层保持布局隐藏（visibility，见 30-panel-css.js），
   * 子文档滚动偏移不被压塌，激活时不再做块级补跳。补跳走 jumpToBlock 的块顶口径，而进度采样走
   * 30% 线口径，两套参考线混用会让每次往返把 30% 线推进下一块（例号逐题单调前进）。
   * 若个别环境仍出现位置丢失，只能做显式偏差检测（隐藏前后滚动偏移比对出偏差才恢复），恢复必须
   * 复用阅读核心 30% 线口径（lineOffset/scrollTopForLine），且落位完成前屏蔽进度写入，避免自激。 */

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
  Object.assign(
    panel,
    panelKeys('usePanelReader', PANEL_READER_KEYS, {
      contractRef,
      capabilityListFor,
      hasCapability,
      progressTimersRef,
      stateViewportRef,
      docBlobCacheRef,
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
      digestMode,
      digestLecture,
      onFrameLoad,
      choosePack,
      toggleTheme,
      onTocJump,
    }),
  );
}
