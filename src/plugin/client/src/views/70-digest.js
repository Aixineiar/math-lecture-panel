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

/* 汇总正文层：失败给文案与重试，空筛选给空筛选，有数据是 srcdoc iframe。
 * 分片上屏期间只要首屏文档已经在屏上就保持 iframe 挂载，不再退回加载封面：
 * 帧一卸载，已渲染的那半篇连同后面追加的片段一起丢；分片进度由筛选条那行文案（digestMeta）报。 */
const DigestLayer = memo(function DigestLayer(props) {
  const digest = props.digest;
  const busy = props.busy;
  const error = props.error;
  const src = props.src;
  const frameRef = props.frameRef;
  const onLoad = props.onLoad;
  const onRetry = props.onRetry;
  const active = props.active !== false;
  if (error) {
    return h(
      'div',
      { className: 'mlp-cover' },
      h('strong', null, '汇总加载失败：' + error),
      tip(
        '重新取一次汇总',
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
  if (digest && digest.items) {
    return h('iframe', {
      ref: frameRef,
      srcDoc: src,
      title: '题目汇总',
      sandbox: 'allow-scripts allow-popups',
      onLoad,
    });
  }
  if (busy) {
    return h(
      'div',
      { className: 'mlp-cover' },
      h('strong', null, busy.chunks ? '汇总加载中 第 ' + busy.chunk + '/' + busy.chunks + ' 片' : '汇总加载中…'),
      h('div', null, '全量汇总约 14.7 MiB，按讲次边界分片；首片到就先上屏，后续片逐片追加。'),
    );
  }
  if (!digest) return active ? h('div', { className: 'mlp-cover' }, h('strong', null, '汇总加载中…')) : null;
  return h(
    'div',
    { className: 'mlp-cover' },
    h('strong', null, lt('emptyDigest')),
    h('div', null, lt('emptyDigestHint')),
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
  if (!lectures.length)
    return h('div', null, head, digestRow, h('div', { className: 'mlp-empty' }, lt('emptyNoLectures')));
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
