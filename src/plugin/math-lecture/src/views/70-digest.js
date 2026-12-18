/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function buildDigestEntry(first, html, filter, key, startedAt) {
  return {
    html,
    items: Number(first.items) || 0,
    wrongItems: Number(first.wrongItems) || 0,
    lectures: Number(first.lectures) || 0,
    chapters: Number(first.chapters) || 0,
    mathCount: Number(first.mathCount) || 0,
    mathErrors: Array.isArray(first.mathErrors) ? first.mathErrors : [],
    scope: first.scope || filter.scope || 'all',
    mode: first.mode || 'full',
    chunks: Number(first.chunks) > 0 ? Number(first.chunks) : 1,
    bytes: Number(first.bytes) || 0,
    totalBytes: Number(first.totalBytes) || 0,
    filterKey: key,
    fetchMs: Date.now() - startedAt,
  };
}

/* ── 汇总域 hook：筛选 / 拼好的文档 / 分片进度 / 失败文案 / 上屏耗时 ── */
/* 题目汇总页的侧栏：标题一行「题目汇总页」，下面是这份汇总的真目录——
 * 每讲一组，组内列出全部题目，点一条就让右侧汇总文档滚到那道题。 */
const DigestTocPane = memo(function DigestTocPane(props) {
  const groups = props.groups;
  const busy = props.busy;
  const error = props.error;
  const onJump = props.onJump;
  const head = h('div', { className: 'mlp-toc-title' }, '题目汇总页');
  if (error) return h('div', null, head, h('div', { className: 'mlp-empty' }, '汇总加载失败：' + error));
  if (busy) {
    return h(
      'div',
      null,
      head,
      h(
        'div',
        { className: 'mlp-empty' },
        busy.chunks ? '汇总加载中 第 ' + busy.chunk + '/' + busy.chunks + ' 片' : '汇总加载中…',
      ),
    );
  }
  if (!groups) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyTocLoading')));
  if (!groups.length) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyDigest')));
  return h(
    'div',
    null,
    head,
    h(
      'div',
      { className: 'mlp-toc' },
      groups.map((group) =>
        h(
          'div',
          {
            className: 'mlp-toc-group',
            key: group.id,
          },
          tip(
            group.title || group.id,
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-toc-head',
                onClick: () => onJump(group.id),
              },
              h('span', { className: 'mlp-toc-label' }, group.title || group.id),
            ),
            'right',
          ),
          group.items.map((item) =>
            tip(
              item.label || item.id,
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: 'mlp-toc-row',
                  onClick: () => onJump(item.id),
                },
                h('span', { className: 'mlp-toc-label' }, item.label || item.id),
              ),
              'right',
            ),
          ),
        ),
      ),
    ),
  );
});

/* 汇总筛选条：三项任一变化就重新取数（命中缓存则直接换文档，不发 RPC）。
 * mode='lecture' 是「本讲题目汇总」那一面：最左是返回正文的按钮，讲次选择换成
 * 「查看所有讲次题目汇总」，点了跳到题目汇总页签。 */
const DigestFilterBar = memo(function DigestFilterBar(props) {
  const filter = props.filter;
  const lectures = props.lectures || [];
  const onFilter = props.onFilter;
  const meta = props.meta;
  const mode = props.mode || 'book';
  const onBack = props.onBack;
  const onAll = props.onAll;
  const lectureMode = mode === 'lecture';
  const backBtn = lectureMode
    ? tip(
        '返回本讲正文',
        h(
          'button',
          {
            className: 'mlp-btn mlp-digest-back',
            type: 'button',
            onClick: onBack,
          },
          h(Chevron, { dir: 'left' }),
          h('span', null, '返回'),
        ),
      )
    : null;
  const scopeBtn = lectureMode
    ? tip(
        '到题目汇总页签看全部讲次',
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            onClick: onAll,
          },
          '查看所有讲次题目汇总',
        ),
      )
    : selectOf(
        '讲次',
        filter.lecture,
        [{ id: '', label: '全部讲次' }].concat(
          lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) + ' ' + (l.title || '') })),
        ),
        (value) => onFilter({ lecture: value }),
        '按讲次筛选汇总',
      );
  return h(
    'div',
    { className: 'mlp-digest-bar', role: 'group', 'aria-label': '汇总筛选' },
    backBtn,
    scopeBtn,
    selectOf(
      '难度',
      filter.difficulty,
      DIGEST_DIFFICULTY,
      (value) => onFilter({ difficulty: value }),
      '按难度筛选汇总',
    ),
    selectOf('范围', filter.scope, DIGEST_SCOPE, (value) => onFilter({ scope: value }), '全部题目 / 只看错题'),
    h('span', { className: 'mlp-grow' }),
    h('span', { className: 'mlp-digest-meta' }, meta),
  );
});

/* FrameSurface：所有 srcdoc / url 正文帧的统一承载组件。
 * 讲义正文、总汇总（book）、本讲汇总（lecture:<key>）、集合页一律走它，禁止各面自造 wrapper。
 * 内层 .mlp-surface 是 .mlp-layer 的唯一子项，由样式契约撑满父层并放开 min-* 收缩；iframe 按契约铺满。
 * 忙态 / 失败 / 空态封面作为 overlay 子节点绝对定位在 surface 内，不改变帧尺寸。 */
const FrameSurface = memo(function FrameSurface(props) {
  const iframeProps = {
    ref: props.frameRef,
    title: props.title,
    sandbox: 'allow-scripts allow-popups allow-same-origin',
    onLoad: props.onLoad,
  };
  if (props.srcDoc != null) iframeProps.srcDoc = props.srcDoc;
  else if (props.src) iframeProps.src = props.src;
  return h('div', { className: 'mlp-surface' }, h('iframe', iframeProps), props.children);
});

/* 汇总正文层：失败给文案与重试，空筛选给空筛选，有数据是 srcdoc iframe。
 * 文档一旦上屏，iframe 常驻挂载：层隐藏只切 visibility/pointer-events，分支切换不再卸载
 * 已排版的文档——帧一卸载，已渲染的那半篇连同后面追加的片段一起丢，切回来必须重建。
 * 取数中 / 失败作为叠加层盖在常驻 iframe 上，不替换帧；src 为空时不写 srcDoc 属性，
 * 保留上一次已上屏的文档，不撤成 about:blank（白屏）。
 * 分片进度由筛选条那行文案（digestMeta）报。 */
const DigestLayer = memo(function DigestLayer(props) {
  const digest = props.digest;
  const busy = props.busy;
  const error = props.error;
  const src = props.src;
  const frameRef = props.frameRef;
  const onLoad = props.onLoad;
  const onRetry = props.onRetry;
  const active = props.active !== false;
  const instId = props.instId || '';
  const title = props.title || '题目汇总';
  const hasDoc = !!(digest && digest.html);

  const stub = h('div', { className: 'mlp-layer-stub', 'aria-hidden': 'true' });
  const retryBtn = tip(
    '重新取一次汇总',
    h('button', { className: 'mlp-btn', type: 'button', onClick: onRetry }, '重试'),
  );
  const errorCover = h('div', { className: 'mlp-cover' }, h('strong', null, '汇总加载失败：' + error), retryBtn);
  /* 忙态进度文案：busy 为 null（首帧空闲、实例尚未取数）时不读 chunks，回退“汇总加载中…”。
   * 封面节点只在 busy 真值分支被引用，这里先按可选状态空安全取值，避免空闲实例首帧解引用 null。 */
  const busyText = busy && busy.chunks ? '汇总加载中 第 ' + busy.chunk + '/' + busy.chunks + ' 片' : '汇总加载中…';
  const busyCover = h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, busyText),
    h('div', null, '全量汇总约 14.7 MiB，按讲次边界分片；首片到就先上屏，后续片逐片追加。'),
  );
  const emptyCover = h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, lt('emptyDigest')),
    h('div', null, lt('emptyDigestHint')),
  );

  /* 还没有文档：按状态给封面/占位，不挂帧。 */
  if (!hasDoc) {
    if (error) return active ? errorCover : stub;
    if (busy) return active ? busyCover : stub;
    return active ? emptyCover : stub;
  }
  /* 已有文档：iframe 永久驻留；忙态 / 失败作为叠加层，不把帧换掉。 */
  return h(
    FrameSurface,
    { frameRef, onLoad, title, srcDoc: src },
    active && error ? errorCover : null,
    active && busy ? busyCover : null,
  );
});

/* ── 集合域（NX-04）：侧栏目录与正文层 ──
 * 集合页签的三种生命周期共用这两块：目录的组是一讲、行是一道题，行的 id 就是文档内锚点
 * （digest-<lecture>-<blockId>），点一行只发既有 jump 消息；正文与汇总同管线（srcdoc）。
 * 保存与已保存列表两个入口放在目录顶上：集合页签的正文区是文档，动作只该出现在侧栏。 */
const CollectionTocPane = memo(function CollectionTocPane(props) {
  const doc = props.doc;
  const onJump = props.onJump;
  const onSave = props.onSave;
  const onList = props.onList;
  const groups = (doc && doc.tocGroups) || [];
  const count = Number(doc && doc.count) || 0;
  const head = h('div', { className: 'mlp-toc-title' }, (doc && doc.title) || '集合');
  const acts = h(
    'div',
    { className: 'mlp-filters', role: 'group', 'aria-label': '集合动作' },
    tip(
      doc && doc.savedId ? '这条集合已经存进已保存列表' : '把这份集合存进已保存列表（可重开）',
      h(
        'button',
        {
          type: 'button',
          className: cn('mlp-btn', doc && doc.savedId && 'is-on'),
          onClick: () => onSave(doc && doc.id),
        },
        doc && doc.savedId ? '已保存' : '保存',
      ),
    ),
    tip(
      '打开已保存的集合列表',
      h(
        'button',
        {
          type: 'button',
          className: 'mlp-btn',
          onClick: onList,
        },
        '已保存列表',
      ),
    ),
  );
  if (!doc) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyNoDocTabs')));
  if (doc.error) return h('div', null, head, acts, h('div', { className: 'mlp-empty' }, '集合加载失败：' + doc.error));
  if (doc.loading && !groups.length)
    return h('div', null, head, acts, h('div', { className: 'mlp-empty' }, lt('loading')));
  return h(
    'div',
    null,
    head,
    acts,
    h('div', { className: 'mlp-meta-line' }, count + ' 题 · ' + groups.length + ' 讲'),
    groups.length
      ? h(
          'div',
          { className: 'mlp-toc' },
          groups.map((group) =>
            h(
              'div',
              { className: 'mlp-toc-group', key: group.id },
              tip(
                group.title || group.id,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mlp-toc-head',
                    onClick: () => onJump(doc.id, group.items[0] ? group.items[0].id : group.id),
                  },
                  h('span', { className: 'mlp-toc-label' }, group.title || group.id),
                ),
                'right',
              ),
              group.items.map((item) =>
                tip(
                  item.label || item.id,
                  h(
                    'button',
                    {
                      key: item.id,
                      type: 'button',
                      className: 'mlp-toc-row',
                      onClick: () => onJump(doc.id, item.id),
                    },
                    h('span', { className: 'mlp-toc-label' }, item.label || item.id),
                  ),
                  'right',
                ),
              ),
            ),
          ),
        )
      : h('div', { className: 'mlp-empty' }, lt('emptyDigest')),
  );
});

/* 集合正文层：失败给重试，取数中给加载封面，有正文时是 srcdoc iframe（与汇总同管线）。
 * 主题/风格/令牌在 onLoad 与 pack/theme 变化时经各自的桥下发，不重建 srcdoc。 */
const CollectionLayer = memo(function CollectionLayer(props) {
  const doc = props.doc;
  const frameRef = props.frameRef;
  const onLoad = props.onLoad;
  const onRetry = props.onRetry;
  if (!doc) return null;
  if (doc.error) {
    return h(
      'div',
      { className: 'mlp-cover' },
      h('strong', null, '集合加载失败：' + doc.error),
      tip(
        '按同一份选择集重取一次',
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            onClick: onRetry,
          },
          '重试',
        ),
      ),
    );
  }
  if (doc.src) {
    return h(FrameSurface, {
      frameRef,
      onLoad,
      title: (doc.title || '集合') + ' 集合文档',
      srcDoc: doc.src,
    });
  }
  return h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, '集合加载中…'),
    h('div', null, (Number(doc.count) || 0) + ' 题，按讲次边界排版'),
  );
});

/* ── 目录域：书面级 15 讲目录 ── */
const BookTocList = memo(function BookTocList(props) {
  const lectures = props.lectures;
  const chapters = props.chapters || [];
  const activeKey = props.activeKey;
  const loadError = props.loadError;
  const onOpen = props.onOpen;
  const onOpenDigest = props.onOpenDigest;
  const digestOn = props.digestOn;
  /* 可选：当前识别报告（侧栏传入）。只有索引为空时才用它区分「尚未识别」与「识别了但未构建」。 */
  const recognition = props.recognition || null;
  /* 与讲内目录同一个位置放一行标题：书面级写「总目录」，讲内写讲名 */
  const head = h('div', { className: 'mlp-toc-title' }, '总目录');
  /* 总目录的第一条是题目汇总页：它自己就是正文区的一个页签，这里只负责打开或切过去 */
  const digestRow = onOpenDigest
    ? tip(
        digestOn ? '切到已打开的题目汇总页' : '在正文区新开题目汇总页',
        h(
          'button',
          {
            type: 'button',
            className: 'mlp-lecture',
            'data-active': !!digestOn,
            onClick: onOpenDigest,
          },
          h('span', null, '题目汇总页'),
        ),
        'right',
      )
    : null;
  if (!lectures)
    return h(
      'div',
      null,
      head,
      digestRow,
      h('div', { className: 'mlp-empty' }, loadError ? '加载失败：' + loadError : lt('loading')),
    );
  if (!lectures.length) {
    const recognized =
      recognition && !recognition.error && Array.isArray(recognition.lectures) ? recognition.lectures.length : 0;
    return h(
      'div',
      null,
      head,
      digestRow,
      h('div', { className: 'mlp-empty' }, recognized > 0 ? emptyIndexUnbuiltText(recognized) : lt('emptyNoLectures')),
    );
  }
  return h(
    'div',
    null,
    head,
    digestRow,
    chapters.map((chapter) =>
      h(
        'div',
        { key: chapter.id },
        h('div', { className: 'mlp-chapter' }, chapter.title),
        chapter.items.map((item) => {
          const no = lectureLabelOf(item);
          return tip(
            item.key === activeKey ? '回到本讲目录（正文不重载）' : '打开这一讲',
            h(
              'button',
              {
                key: item.key,
                type: 'button',
                className: 'mlp-lecture',
                'data-active': item.key === activeKey,
                onClick: () => onOpen(item),
              },
              no ? h('span', { className: 'mlp-lecture-no' }, no) : null,
              h('span', null, item.title || item.outputFile),
            ),
            'right',
          );
        }),
      ),
    ),
  );
});

/* ── 目录域：讲次级目录（正文单文件自带那份，标签与公式原样搬过来） ── */
const LectureTocList = memo(function LectureTocList(props) {
  const groups = props.tocGroups || [];
  const activeAnchor = props.activeAnchor;
  const activeKey = props.activeKey;
  const ready = props.tocReady;
  const showExamples = props.showExamples;
  const onJump = props.onJump;
  /* 本讲完整标题从顶栏下放到目录顶部；顶栏只留「第几讲」，两者不重复 */
  const head = props.title ? h('div', { className: 'mlp-toc-title' }, props.title) : null;
  if (!activeKey) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyPickLecture')));
  if (!ready) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyLectureTocLoading')));
  if (!groups.length) return h('div', null, head, h('div', { className: 'mlp-empty' }, lt('emptyNoLectureToc')));
  return h(
    'div',
    null,
    head,
    h(
      'div',
      { className: 'mlp-toc' },
      groups.map((group) => {
        const groupActive = group.head.anchor === activeAnchor || group.rows.some((row) => row.anchor === activeAnchor);
        const headActive = group.head.anchor === activeAnchor;
        return h(
          'div',
          { className: 'mlp-toc-group', key: group.key },
          tip(
            group.head.plain || group.head.anchor,
            h(
              'button',
              {
                type: 'button',
                className: cn('mlp-toc-head', headActive && 'is-active', !headActive && groupActive && 'is-ancestor'),
                onClick: () => onJump(group.head.anchor),
              },
              group.head.badge
                ? h(
                    'span',
                    { className: 'mlp-toc-slot' },
                    /^\d+$/.test(group.head.badge)
                      ? h('span', { className: 'mlp-toc-num' }, group.head.badge)
                      : h(TocBadgeIcon, { kind: group.head.badge }),
                  )
                : null,
              h('span', { className: 'mlp-toc-label', dangerouslySetInnerHTML: { __html: group.head.labelHtml } }),
            ),
            'right',
          ),
          (showExamples ? group.rows : group.rows.filter((row) => row.level !== 4)).map((row) =>
            tip(
              row.plain || row.anchor,
              h(
                'button',
                {
                  key: row.anchor,
                  type: 'button',
                  className: cn('mlp-toc-row', row.level === 4 && 'is-sub', row.anchor === activeAnchor && 'is-active'),
                  onClick: () => onJump(row.anchor),
                },
                h('span', { className: 'mlp-toc-label', dangerouslySetInnerHTML: { __html: row.labelHtml } }),
              ),
              'right',
            ),
          ),
        );
      }),
    ),
  );
});

/* ── 例题域：难度分段 + 讲次筛选；行内带星标，分页「加载更多」，表头给总数 ── */
