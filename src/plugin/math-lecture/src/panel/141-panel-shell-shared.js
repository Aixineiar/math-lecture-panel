/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 五个面板壳共用的纯派生（TK-21）────────────────────────────────────
 * 壳之间不互相读面板状态：下面这些函数只读调用方显式给出的 surface（壳自己声明的 props 面），
 * 不闭包回头去摸 panel 的其它字段；学科派生值一律走 10-panel-contract 的 SUBJECT 注入。
 * 各壳的 props 面清单（PANEL_*_PROPS）是「只读自己声明的 props」的单点定义，
 * 运行时由 tests/client/tk021-panel-shells.test.mjs 的 Proxy 用例逐壳证明不越界。 */

/* 键清单守卫（TK-22）：hook 侧 Object.assign 的实参对象必须与它导出的键清单常量逐项相等。
 * 漂移时首帧就抛（浏览器里同样抛）：宁可当场红，也不让 undefined is not a function 拖到渲染期。 */
function panelKeys(owner, keys, values) {
  const actual = Object.keys(values);
  if (actual.length !== keys.length || keys.some((key) => !actual.includes(key))) {
    throw new Error('[mlp] panel 键清单漂移：' + owner + ' 声明 ' + keys.join(',') + '；实际 ' + actual.join(','));
  }
  return values;
}

/* 按壳声明的 props 面清单取一份 surface：只含它自己列出的键，别的键壳里根本取不到。 */
function pickPanelSurface(panel, names) {
  const surface = {};
  for (const key of names) surface[key] = panel[key];
  return surface;
}

/* 活动汇总实例的状态切片：book 取全书实例，lecture 取 digestLec[digestLecture]。
 * 两个实例各自的文档/srcdoc/目录互不覆盖，侧栏、工具条与状态栏只读活动那一份。 */
function activeDigestInstOf(src) {
  return src.digestMode === 'book'
    ? {
        entry: src.digestBook,
        src: src.digestBookSrc,
        busy: src.digestBookBusy,
        error: src.digestBookError,
        shownMs: src.digestBookShownMs,
        toc: src.digestBookToc,
      }
    : src.digestLec[src.digestLecture] || { entry: null, src: '', busy: null, error: '', shownMs: 0, toc: null };
}

/* 汇总筛选条上的元信息：题数/讲/章/分片/字节/首屏/取数耗时都由实测值得出。 */
function digestMetaOf(inst) {
  const entry = inst.entry;
  return inst.busy
    ? inst.busy.chunks
      ? '汇总加载中 第 ' + inst.busy.chunk + '/' + inst.busy.chunks + ' 片'
      : '汇总加载中…'
    : inst.error
      ? '汇总加载失败'
      : !entry
        ? '汇总未取数'
        : entry.items +
          ' 题 · ' +
          entry.lectures +
          ' 讲 / ' +
          entry.chapters +
          ' 章 · ' +
          entry.chunks +
          ' 片 · ' +
          (entry.totalBytes / 1048576).toFixed(1) +
          ' MiB' +
          (inst.shownMs ? ' · 首屏 ' + (inst.shownMs / 1000).toFixed(2) + 's' : '') +
          ' · 取数 ' +
          (entry.fetchMs / 1000).toFixed(2) +
          's';
}

/* 状态栏文案：讲次报就绪块数，汇总报题数与分片，集合报题数与讲数；进度写盘失败补一句提示。
 * 集合页签从 activeDoc 派生（它不是第六种视图，只是活动页签的一种）。 */
function statusTextOf(src) {
  const activeCollection = src.activeDoc && src.activeDoc.kind === 'collection' ? src.activeDoc : null;
  /* 识别报告的真实字段是 lectures/ignored/chapters/error + 客户端标注的 source/effectiveDir；
   * 状态栏与识别视图、错误 toast 共用 recognitionStatusOf 的同一份来源/文案（D-27）。 */
  const recognitionStatus = src.recognition ? ' · ' + recognitionStatusOf(src.recognition) : '';
  const recognizedLectures =
    src.recognition && !src.recognition.error && Array.isArray(src.recognition.lectures)
      ? src.recognition.lectures.length
      : 0;
  const indexEmpty = Array.isArray(src.lectures) && src.lectures.length === 0;
  let lectureStatus = '';
  let skipRecognitionStatus = false;
  if (src.activeDoc) {
    /* 只有真的打开了正文页签、尚未就绪且没有报错时才说「加载中」。正文加载失败与「未打开任何讲次」
     * 是两回事：旧口径对任何 ready=false 都写加载中，索引为空时就成了「识别 15 讲却加载中」的假象。 */
    lectureStatus = src.activeDoc.error
      ? '正文加载失败'
      : src.ready
        ? '正文就绪 · ' + src.blocks.length + ' 块'
        : '正文加载中…';
  } else if (indexEmpty && recognizedLectures > 0) {
    /* 识别到了原始讲义但当前工作区没有可读索引：直接把真实状态与下一步说清楚（§5.5）。 */
    lectureStatus = '已识别 ' + recognizedLectures + ' 讲，当前工作区未构建（无索引）';
    skipRecognitionStatus = true;
  } else if (indexEmpty) {
    lectureStatus = '当前工作区没有可读讲次';
  } else {
    lectureStatus = '未打开讲次';
  }
  if (!skipRecognitionStatus) lectureStatus += recognitionStatus;
  const inst = activeDigestInstOf(src);
  const digestStatus =
    '汇总 · ' +
    (inst.entry
      ? inst.entry.items +
        ' 题 · ' +
        inst.entry.chunks +
        ' 片 / ' +
        (inst.entry.totalBytes / 1048576).toFixed(1) +
        ' MiB'
      : inst.error
        ? '加载失败'
        : inst.busy
          ? '加载中'
          : '未取数') +
    (inst.shownMs ? ' · 首屏 ' + (inst.shownMs / 1000).toFixed(2) + 's' : '');
  const collectionStatus = activeCollection
    ? '集合 · ' +
      (Number(activeCollection.count) || 0) +
      ' 题 · ' +
      ((activeCollection.tocGroups || []).length || 0) +
      ' 讲'
    : '';
  return (
    (activeCollection ? collectionStatus : src.digestMode ? digestStatus : lectureStatus) +
    (src.progressStatus ? ' · ' + src.progressStatus : '')
  );
}

/* 页签标题：讲次写全名（第N讲 + 讲名），汇总页写「题目汇总页」，集合页签写调用方给定的标题。 */
function docTitleOf(doc) {
  if (doc.kind === 'digest') return '题目汇总页';
  /* 集合页签的标题就是调用方给定的那个（collection.open 的 title），不再拼讲次名 */
  if (doc.kind === 'collection') return doc.title || '集合';
  /* TK-186（D160）：ready 回传的讲次号与标题作兜底——本地索引缺 title 时页签名不再只剩
   * l3 这类键。本地索引仍是构建期权威，回传值只在索引没给标题时补位。 */
  const name = doc.title || doc.frameTitle || doc.key || '';
  const label = doc.label || (doc.frameNumber != null ? '第' + doc.frameNumber + '讲' : '');
  if (!label) return name || '讲次';
  return name ? label + ' ' + name : label;
}

/* 正文页签与正文层的 id 一对一（页签 aria-controls ↔ 层 aria-labelledby 双向对齐）。 */
function docTabId(id) {
  return 'mlp-doctab-' + id;
}
function docLayerId(id) {
  return 'mlp-doclayer-' + id;
}

/* 工具栏折叠后的窄条：一个虚线按钮就是展开入口，标题栏保留当前上下文。
 * 全屏时四条工具栏一律收起（isBarCollapsed 把 fullscreen 并进来），这时不给展开入口——
 * 点了界面毫无变化，却把这一条写成折叠落盘；退出全屏按 bars 原样恢复。 */
function renderBarStrip(src, name, label, leadText) {
  return h(
    'div',
    { className: 'mlp-strip', key: name },
    leadText ? h('span', { className: 'mlp-strip-text' }, leadText) : null,
    src.fullscreen
      ? null
      : tip(
          '展开' + label,
          h(
            'button',
            {
              className: 'mlp-strip-btn',
              type: 'button',
              onClick: () => src.toggleBar(name),
              'aria-label': '展开' + label,
              'aria-expanded': false,
            },
            h(Chevron, { dir: 'down' }),
            h('span', null, label),
          ),
          name === 'status' ? 'top' : name === 'reader' ? 'bottom' : 'right',
        ),
  );
}

/* 例题列表（B8）：难度分段 + 讲次筛选；行内带星标，分页「加载更多」，表头给总数。
 * withHead 为真（侧栏直接显示）时，列表顶上加一行「例题」，位置与「总目录」那行一样。
 * pop（本讲例题下拉）传入下拉自己那份筛选 { filter, onFilter }：页签列表仍用持久筛选。 */
function examplesListNode(src, onJumpOverride, withHead, pop) {
  const {
    examples,
    examplesLoading,
    exampleFilter,
    lectures,
    wrongbookIds,
    exampleLimit,
    updateExampleFilter,
    openAndJump,
    addWrongEntry,
    setExampleLimit,
  } = src;
  return h(ExamplesList, {
    head: withHead ? h('div', { className: 'mlp-toc-title' }, '例题') : null,
    pop: !!pop,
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
 * dueAll / onMoreDue 控制到期队列的截断与放开；pop 同 examplesListNode。 */
function wrongbookListNode(src, onJumpOverride, withHead, pop) {
  const {
    wrongbook,
    wrongbookEntries,
    wrongbookEntriesError,
    wrongbookFilter,
    lectures,
    updateWrongbookFilter,
    setWrongMastered,
    openRedo,
    removeWrongbookEntry,
    dueAll,
    setDueAll,
    pickTab,
    openAndJump,
  } = src;
  return h(WrongbookList, {
    head: withHead ? h('div', { className: 'mlp-toc-title' }, '错题') : null,
    pop: !!pop,
    wrongbook,
    entries: wrongbookEntries,
    error: wrongbookEntriesError,
    filter: pop ? pop.filter : wrongbookFilter,
    lectures,
    onFilter: pop ? pop.onFilter : updateWrongbookFilter,
    onJump: onJumpOverride || openAndJump,
    onMastered: setWrongMastered,
    onRedo: openRedo,
    /* 行内移出（NX-04 ④）：侧栏列表与下拉共用这一个动作 */
    onRemove: removeWrongbookEntry,
    lectureLabel: lectureLabelOf,
    dueAll,
    onMoreDue: () => setDueAll(true),
    onCollect: () => pickTab('examples'),
  });
}
