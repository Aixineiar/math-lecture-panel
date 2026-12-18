/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 壳③：正文层（TK-21）────────────────────────────────────────────────
 * 讲次页签层 / 集合页签层 / 汇总实例层 / 空态封面，全部搬进本壳。
 * 正文帧的回调 ref 缓存仍按面板实例存在（useRef），由父层以 frameRefFor / frameLoadFor 传入：
 * 壳内不调 hook（壳要能被测试夹具当纯函数渲染），引用稳定性仍由父层的缓存保证。 */

const PANEL_CONTENT_PROPS = [
  'docTabs',
  'docActive',
  'digestMode',
  'digestLecture',
  'digestBook',
  'digestBookSrc',
  'digestBookBusy',
  'digestBookError',
  'digestBookShownMs',
  'digestBookToc',
  'digestLec',
  'lecQuery',
  'digestQuery',
  'digestFrameRefOf',
  'onDigestLoad',
  'loadDigest',
  'retryDoc',
  'loadCollectionDoc',
];

const PanelContent = memo(function PanelContent(props) {
  const panel = props.panel;
  /* 除面板字段外，正文帧的回调 ref 与 onLoad 由父层注入（稳定引用，见上）。 */
  const frameRefFor = props.frameRefFor;
  const frameLoadFor = props.frameLoadFor;
  const {
    docTabs,
    docActive,
    digestMode,
    digestLecture,
    digestBook,
    digestBookSrc,
    digestBookBusy,
    digestBookError,
    digestBookShownMs,
    digestBookToc,
    digestLec,
    lecQuery,
    digestQuery,
    digestFrameRefOf,
    onDigestLoad,
    loadDigest,
    retryDoc,
    loadCollectionDoc,
  } = pickPanelSurface(panel, PANEL_CONTENT_PROPS);

  function renderDocBody(doc) {
    if (!doc) return null;
    /* 集合页签有自己的一层：正文是 renderCollection 出的文档，与汇总同管线 */
    if (doc.kind === 'collection') return renderCollectionBody(doc);
    if (doc.kind !== 'lecture') return null;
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
          /* 交代原因之后要给出路：失败态没有重试就只剩整块面板重开*/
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
      /* 有正文时不给 cover：cover 是每次渲染新建的 vnode，留着它会让 ReaderFrame 的 memo
       * 永远「props 变了」，页签切换时整层重渲染（UX-4）。 */
      cover: doc.error || !doc.url ? docCover : null,
      frameRef: frameRefFor(doc.id),
      onLoad: frameLoadFor(doc.id),
    });
  }

  /* 集合页签的正文层：与汇总同一条管线（srcdoc 上屏），帧同样挂回调 ref 进 frameMapRef，
   * 桥按节点取窗口——页内跳转、主题同步都走既有的 jump / theme-sync。 */
  function renderCollectionBody(doc) {
    return h(CollectionLayer, {
      doc,
      frameRef: frameRefFor(doc.id),
      onLoad: frameLoadFor(doc.id),
      onRetry: () => loadCollectionDoc(doc.id, doc.items || [], doc.title, { force: true }),
    });
  }

  /* 汇总那一面：book（全书）与 lecture:<key>（本讲）各按「已存在的讲」常驻一份 iframe。
   * 实例身份只认 instId（book / lecture:<key>），不用当前 digestLecture 决定——切走时 digestLecture
   * 变空串也不把已有层换成空 src；每一层带稳定 key，位置不变、节点复用，切走只换可见性。
   * active 只决定「还没取数时给不给加载封面」，隐藏期间不给封面（层本身已 hidden）。 */
  function renderDigestInstanceLayer(instId, inst, active, query, title) {
    return h(
      'div',
      {
        key: 'digest:' + instId,
        className: 'mlp-layer',
        'data-hidden': active ? '0' : '1',
        hidden: !active,
        'aria-hidden': active ? undefined : 'true',
        inert: active ? undefined : '',
      },
      h(DigestLayer, {
        instId,
        digest: inst.entry,
        busy: inst.busy,
        error: inst.error,
        src: inst.src,
        active,
        frameRef: digestFrameRefOf(instId),
        onLoad: onDigestLoad,
        title,
        onRetry: () => loadDigest(instId, query, { force: true }),
      }),
    );
  }

  function renderDigestLayer() {
    const bookInst = {
      entry: digestBook,
      src: digestBookSrc,
      busy: digestBookBusy,
      error: digestBookError,
      shownMs: digestBookShownMs,
      toc: digestBookToc,
    };
    /* 每个已取过汇总状态的讲次各一层；当前讲次尚未取数时不占位，取数后按稳定 key 挂上来。 */
    const lecLayers = Object.keys(digestLec || {}).map((key) =>
      renderDigestInstanceLayer(
        'lecture:' + key,
        digestLec[key],
        digestMode === 'lecture' && digestLecture === key,
        lecQuery,
        '本讲题目汇总',
      ),
    );
    return h(
      React.Fragment,
      null,
      renderDigestInstanceLayer('book', bookInst, digestMode === 'book', digestQuery, '题目汇总'),
      lecLayers,
    );
  }

  /* 题目汇总层与「题目汇总页」页签一对一。本讲汇总面没有独立页签（页签就是这一讲本身），
   * 那一面改用 aria-label 标注来源，否则读屏只听到一个没有名字的 tabpanel。 */
  const digestTabDoc = (docTabs || []).find((doc) => doc.kind === 'digest') || null;
  const digestTabId = digestTabDoc ? docTabId(digestTabDoc.id) : '';

  /* 一个页签都没开时的封面 */
  const emptyCover = h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, lt('emptyNoDocTabs')),
    h('div', null, '在左侧总目录里点一讲，或者点第一行的题目汇总页。'),
  );

  return h(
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
            /* hidden 属性被作者样式抢回 display 后不再自动脱离无障碍树，
             * 用 aria-hidden + inert 补上「不朗读、不进 Tab 序列」这两条。 */
            'aria-hidden': doc.id !== docActive || digestMode ? 'true' : undefined,
            inert: doc.id !== docActive || digestMode ? '' : undefined,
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
        'aria-hidden': digestMode ? undefined : 'true',
        inert: digestMode ? undefined : '',
      },
      renderDigestLayer(),
    ),
    docTabs.length ? null : h('div', { className: 'mlp-layer' }, emptyCover),
  );
});
