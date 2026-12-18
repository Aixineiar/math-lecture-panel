/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* UX-1：例题列表窗口化常量。固定行高，首帧不读 offsetHeight（避免打开弹层时同步布局抖动）；
 * 只渲染可视窗口 + overscan 行，滚动在容器内部完成。 */
const EXAMPLE_ROW_H = 30;
const EXAMPLE_VIEWPORT_H = 360;
const EXAMPLE_OVERSCAN = 4;

/* 窗口纯函数：给定总数 / 滚动偏移 / 视口高 / 行高 / overscan，返回可见区间与占位高度。
 * 进 __mlpTest 接缝供单测直断（只增不减）。 */
function virtualWindow(total, scrollTop, viewportH, rowH, overscan) {
  const n = Math.max(0, Number(total) || 0);
  const top = Math.max(0, Number(scrollTop) || 0);
  const view = Math.max(1, Number(viewportH) || 0);
  const rh = Math.max(1, Number(rowH) || 0);
  const ov = Math.max(0, Number(overscan) || 0);
  const start = Math.max(0, Math.floor(top / rh) - ov);
  const end = Math.min(n, Math.ceil((top + view) / rh) + ov);
  return { start, end, offsetTop: start * rh, offsetHeight: n * rh };
}

const ExamplesList = memo(function ExamplesList(props) {
  const examples = props.examples;
  const examplesLoading = props.examplesLoading;
  const filter = props.filter;
  const lectures = props.lectures || [];
  const wrongbookIds = props.wrongbookIds || new Set();
  const exampleLimit = props.exampleLimit;
  const onFilter = props.onFilter;
  const onJump = props.onJump;
  const onCollect = props.onCollect;
  const onMore = props.onMore;
  const lectureLabel = props.lectureLabel;
  /* 侧栏里的列表要自带一行标题（位置同「总目录」三字）；下拉里由下拉自己的头负责，不传 */
  const head = props.head || null;
  /* 窗口滚动偏移：组件自持，筛选引用切换时滚回顶部，避免窗口停在旧偏移上露出空行 */
  const [scrollTop, setScrollTop] = useState(0);
  const prevFilterRef = useRef(filter);
  useEffect(() => {
    if (prevFilterRef.current !== filter) {
      prevFilterRef.current = filter;
      setScrollTop(0);
    }
  });
  const handleFilter = (patch) => {
    setScrollTop(0);
    onFilter(patch);
  };
  const filterBar = h(
    'div',
    { className: 'mlp-filters' },
    selectOf(
      '难度',
      filter.difficulty,
      DIGEST_DIFFICULTY,
      (value) => handleFilter({ difficulty: value }),
      '按难度筛选例题',
    ),
    selectOf(
      '讲次',
      filter.lecture,
      [{ id: '', label: '全部讲次' }].concat(lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) }))),
      (value) => handleFilter({ lecture: value }),
      '按讲次筛选例题',
    ),
  );
  if (!examples) return h('div', null, head, filterBar, h('div', { className: 'mlp-empty' }, lt('loading')));
  if (examples.error)
    return h('div', null, head, filterBar, h('div', { className: 'mlp-empty' }, '加载失败：' + examples.error));
  const list = examples.items || examples.examples || [];
  if (!list.length) {
    return h(
      'div',
      null,
      head,
      filterBar,
      h('div', { className: 'mlp-empty' }, filter.difficulty || filter.lecture ? lt('emptyExamples') : '没有例题记录'),
    );
  }
  const total = Number(examples.total) || list.length;
  const shown = list.slice(0, exampleLimit);
  const win = virtualWindow(shown.length, scrollTop, EXAMPLE_VIEWPORT_H, EXAMPLE_ROW_H, EXAMPLE_OVERSCAN);
  const visible = shown.slice(win.start, win.end);
  /* 事件委托：容器单一 onClick，按 data-ex-* 定位条目；行内不再各挂闭包监听，tip() 包装也只在窗口内创建 */
  const onViewportClick = (e) => {
    const src = e && e.target;
    if (!src || typeof src.closest !== 'function') return;
    const rowEl = src.closest('[data-ex-row]');
    if (!rowEl) return;
    const lecture = rowEl.getAttribute('data-ex-lecture');
    const blockId = rowEl.getAttribute('data-ex-block');
    const actEl = src.closest('[data-ex-act]');
    const act = actEl ? actEl.getAttribute('data-ex-act') : 'jump';
    const item = shown.find((it) => it.lecture === lecture && it.blockId === blockId);
    if (!item) return;
    if (act === 'collect') onCollect(item);
    else onJump(item.lecture, item.blockId, item.anchor);
  };
  return h(
    'div',
    { className: props.pop ? 'mlp-pop-list' : null },
    head,
    filterBar,
    h(
      'div',
      { className: 'mlp-chapter' },
      '例题 ' + total + ' 条 · 已显示 ' + shown.length + ' 条' + (examplesLoading ? ' · 刷新中…' : ''),
    ),
    h(
      'div',
      {
        className: 'mlp-ex-viewport',
        onScroll: (e) => setScrollTop(e.target.scrollTop),
        onClick: onViewportClick,
      },
      h(
        'div',
        { className: 'mlp-ex-holder', style: { height: win.offsetHeight + 'px' } },
        visible.map((item, vi) => {
          const idx = win.start + vi;
          const id = 'wb-' + item.lecture + '-' + item.blockId;
          const collected = wrongbookIds.has(id);
          /* 星标与难度都来自 Host；两种写法等价时只显示一份，避免「基础 · 基础」 */
          const starText = item.stars ? String(item.stars) : '';
          const diffText = item.difficulty ? DIFF_LABEL[item.difficulty] || item.difficulty : '';
          const rowTip =
            (item.label || item.blockId) +
            ' · ' +
            lectureLabel(item.lecture) +
            (starText ? ' · ' + starText : '') +
            (diffText && starText !== diffText ? ' · ' + diffText : '');
          return h(
            'div',
            {
              className: 'mlp-exrow',
              key: (item.lecture || '') + (item.blockId || '') + idx,
              style: { position: 'absolute', top: idx * EXAMPLE_ROW_H + 'px', height: EXAMPLE_ROW_H + 'px' },
              'data-ex-row': '1',
              'data-ex-lecture': item.lecture,
              'data-ex-block': item.blockId,
            },
            tip(
              rowTip,
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-item',
                  'data-ex-act': 'jump',
                },
                h('span', null, item.label || item.blockId || ''),
                h(
                  'span',
                  { className: 'mlp-tag' },
                  lectureLabel(item.lecture) +
                    (starText ? ' · ' + starText : '') +
                    (diffText && starText !== diffText ? ' · ' + diffText : ''),
                ),
              ),
            ),
            tip(
              collected ? '已在错题本里' : '加入错题本',
              h(
                'button',
                {
                  type: 'button',
                  className: cn('mlp-exadd', collected && 'is-done'),
                  'data-ex-act': 'collect',
                },
                collected ? '已收录' : '＋错题',
              ),
            ),
          );
        }),
      ),
    ),
    shown.length < list.length
      ? h(
          'button',
          {
            type: 'button',
            className: 'mlp-more',
            onClick: onMore,
          },
          '加载更多（还有 ' + (list.length - shown.length) + ' 条，共 ' + total + ' 条）',
        )
      : null,
  );
});

/* ── 错题域：讲次/难度/掌握状态筛选 + 计数 + 掌握切换 + 重做遮罩 ── */
const WrongbookList = memo(function WrongbookList(props) {
  const wrongbook = props.wrongbook;
  const entries = props.entries || [];
  const error = props.error;
  const filter = props.filter;
  const lectures = props.lectures || [];
  const onFilter = props.onFilter;
  const onJump = props.onJump;
  const onMastered = props.onMastered;
  const onRedo = props.onRedo;
  /* 行内移出：把这条错题从错题本里删掉（走 data.remove，时间线上留一条 remove 事件），
   * 删除后 Toast 给撤销，撤销走 data.undo 的同一张栈（NX-04 ④）。 */
  const onRemove = props.onRemove;
  const lectureLabel = props.lectureLabel;
  /* 到期队列是否已放开上限、放开它的回调都由根给（列表本身不持状态，memo 边界干净） */
  const dueAll = !!props.dueAll;
  const onMoreDue = props.onMoreDue;
  /* 收录为零时的引导动作（切到例题页签去收题），由根给 */
  const onCollect = props.onCollect;
  /* 同上：侧栏列表自带一行标题，下拉不传 */
  const head = props.head || null;
  const filterBar = h(
    'div',
    { className: 'mlp-filters' },
    selectOf(
      '讲次',
      filter.lecture,
      [{ id: '', label: '全部讲次' }].concat(lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) }))),
      (value) => onFilter({ lecture: value }),
      '按讲次筛选错题',
    ),
    selectOf(
      '难度',
      filter.difficulty,
      DIGEST_DIFFICULTY,
      (value) => onFilter({ difficulty: value }),
      '按难度筛选错题',
    ),
    selectOf(
      '掌握',
      filter.mastered,
      [
        { id: '', label: '全部' },
        { id: 'no', label: '未掌握' },
        { id: 'yes', label: '已掌握' },
      ],
      (value) => onFilter({ mastered: value }),
      '按掌握状态筛选',
    ),
  );
  if (!wrongbook) return h('div', null, head, filterBar, h('div', { className: 'mlp-empty' }, lt('loading')));
  if (wrongbook.error)
    return h('div', null, head, filterBar, h('div', { className: 'mlp-empty' }, '加载失败：' + wrongbook.error));
  const byDiff = wrongbook.byDifficulty || {};
  const filtered = entries.filter((entry) => {
    if (!entry) return false;
    if (filter.lecture && entry.lecture !== filter.lecture) return false;
    if (filter.difficulty && entry.difficulty !== filter.difficulty) return false;
    if (filter.mastered === 'yes' && !entry.mastered) return false;
    if (filter.mastered === 'no' && entry.mastered) return false;
    return true;
  });
  /* ── 筛选口径贯穿到队列、计数与空态 ──
   * host 的 dueQueue 是全局的（wire 冻结，不收窄），按讲次收窄只能在面板侧再做一次。
   * 难度筛选不参与收窄：队列项不带 difficulty，用 entries 反查会把「今天该复习」漏掉。
   * 掌握筛选=已掌握时整块不渲染：队列只含未掌握条目，与该筛选互相矛盾。 */
  const narrow = !!filter.lecture;
  const scopeText = narrow ? lectureLabel(filter.lecture) : '全部讲次';
  const hideDue = filter.mastered === 'yes';
  const dueSource = Array.isArray(wrongbook.dueQueue) ? wrongbook.dueQueue : [];
  const dueQueue = hideDue
    ? []
    : narrow
      ? dueSource.filter((item) => item && item.lecture === filter.lecture)
      : dueSource;
  const dueText = (entry) => dueLabel(entry && entry.review && entry.review.dueAt);
  /* 到期队列默认铺 DUE_QUEUE_PAGE 道，超出的部分不能静默消失——表头写「显示 x / 共 N 道」，
   * 截断处给「还有 N 道」并留「查看全部」把上限放开（host 的 dueQueue 本来就回全量）。
   * 待复习题两三周就会过 30 道，缺这条时用户只能自己想到去底部全量列表里按掌握状态筛。
   * 范围标注追加在既有子串之后，全部态的「复习队列 N 道」「显示 x / 共 N 道」逐字保留；
   * 截断提示改成与位置无关的措辞（窄态重排后「见下方全部错题」会指错方向）。 */
  const dueShown = dueAll ? dueQueue : dueQueue.slice(0, DUE_QUEUE_PAGE);
  const dueRest = dueQueue.length - dueShown.length;
  const dueCount =
    dueRest > 0
      ? '复习队列 显示 ' + dueShown.length + ' / 共 ' + dueQueue.length + ' 道'
      : '复习队列 ' + dueQueue.length + ' 道';
  const dueHead = dueCount + ' · ' + scopeText + ' · 按排期先后';
  /* 计数：窄态按讲次重算（与下方列表同源），全局计数留副行；entries 还没到位时退回全局，
   * 避免先显 0 再跳数。难度行始终是全局口径，窄态追加范围后缀。 */
  const total = Number(wrongbook.total) || 0;
  const mine = narrow ? entries.filter((entry) => entry && entry.lecture === filter.lecture) : [];
  const scoped =
    narrow && entries.length
      ? {
          total: mine.length,
          mastered: mine.filter((entry) => entry.mastered).length,
          pending: mine.filter((entry) => !entry.mastered).length,
        }
      : null;
  const countRow = scoped
    ? scopeText +
      ' 收录 ' +
      scoped.total +
      ' · 已掌握 ' +
      scoped.mastered +
      ' · 待复习 ' +
      scoped.pending +
      (dueQueue.length ? ' · 到期 ' + dueQueue.length : '')
    : scopeText +
      ' 收录 ' +
      total +
      ' · 已掌握 ' +
      (wrongbook.mastered || 0) +
      ' · 待复习 ' +
      (wrongbook.pending || 0) +
      (dueQueue.length ? ' · 到期队列 ' + dueQueue.length : '');
  const diffRow =
    DIFFICULTY_LABEL.easy +
    ' ' +
    (byDiff.easy || 0) +
    ' · ' +
    DIFFICULTY_LABEL.medium +
    ' ' +
    (byDiff.medium || 0) +
    ' · ' +
    DIFFICULTY_LABEL.hard +
    ' ' +
    (byDiff.hard || 0) +
    (narrow ? ' · 全部讲次' : '');
  /* 到期队列（F9）：Host 的 dueQueue 已按 dueAt 升序排好，只含未掌握且排过期的条目 */
  const dueBlock = dueQueue.length
    ? h(
        'div',
        null,
        h('div', { className: 'mlp-chapter' }, dueHead),
        dueShown.map((item) =>
          h(
            'div',
            { className: 'mlp-listrow', key: 'due-' + item.id },
            tip(
              '跳到正文这道题',
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-item',
                  onClick: () => onJump(item.lecture, item.blockId, ''),
                },
                h(
                  'span',
                  { className: 'mlp-list-main' },
                  h('span', null, item.label || item.blockId),
                  h(
                    'span',
                    { className: 'mlp-meta-line' },
                    lectureLabel(item.lecture) +
                      ' · ' +
                      dueLabel(item.dueAt) +
                      ' · 第 ' +
                      String(item.stage || 0) +
                      ' 阶段',
                  ),
                ),
              ),
            ),
            h(
              'div',
              { className: 'mlp-rowacts' },
              tip(
                '重做这道题',
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mlp-mini',
                    onClick: () =>
                      onRedo(Object.assign({ review: { stage: item.stage || 0, dueAt: item.dueAt } }, item)),
                  },
                  '重做',
                ),
              ),
            ),
          ),
        ),
        dueRest > 0
          ? h(
              'div',
              { className: 'mlp-due-more' },
              h('span', null, '还有 ' + dueRest + ' 道，点「查看全部」一起铺开'),
              tip(
                '把到期队列的上限放开',
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mlp-more',
                    onClick: onMoreDue,
                  },
                  '查看全部',
                ),
              ),
            )
          : null,
      )
    : null;
  /* 空态三态：收录为零 / 本讲没有错题 / 筛选无结果，各给标题、说明与一个动作。
   * 按语义分开判：若 !entries.length 先吃掉「条目为空」的全部情况、后面的三元再判 entries.length，
   * 收题引导那一支永远走不到；全局无题才显收题引导。
   * entries 为空但 total>0 是两路数据暂时不一致的瞬间，保持「条目加载中…」原样。 */
  const card = (title, note, actLabel, onAct) =>
    h(
      'div',
      { className: 'mlp-empty-card' },
      h('span', { className: 'mlp-empty-card-title' }, title),
      h('span', null, note),
      actLabel
        ? h(
            'div',
            { className: 'mlp-empty-card-acts' },
            h('button', { type: 'button', className: 'mlp-mini', onClick: onAct }, actLabel),
          )
        : null,
    );
  let emptyNode = null;
  if (!entries.length) {
    emptyNode =
      total === 0
        ? card(lt('emptyWrongNone'), lt('emptyWrongNoneNote'), onCollect ? lt('emptyWrongCollect') : '', onCollect)
        : h('div', { className: 'mlp-empty' }, lt('emptyEntriesLoading'));
  } else if (!filtered.length) {
    const scopeCount = narrow ? mine.length : entries.length;
    emptyNode =
      narrow && !scopeCount
        ? card(
            scopeText + ' 还没有错题',
            '这一讲没有收录过错题；全部讲次共 ' + total + ' 道',
            lt('seeAllLectures'),
            () => onFilter({ lecture: '' }),
          )
        : card(
            scopeText + ' 有 ' + scopeCount + ' 道错题，当前筛选下没有',
            lt('emptyWrongFilterNote'),
            lt('clearWrongFilter'),
            () => onFilter({ difficulty: '', mastered: '' }),
          );
  }
  const listBlock = h(
    'div',
    null,
    error ? h('div', { className: 'mlp-empty' }, '条目加载失败：' + error) : null,
    emptyNode,
    filtered.map((entry) =>
      h(
        'div',
        { className: 'mlp-listrow', key: entry.id },
        tip(
          '跳到正文这道题',
          h(
            'button',
            {
              type: 'button',
              className: 'mlp-item',
              onClick: () => onJump(entry.lecture, entry.blockId, ''),
            },
            h(
              'span',
              { className: 'mlp-list-main' },
              h('span', null, entry.label || entry.blockId),
              h(
                'span',
                { className: 'mlp-meta-line' },
                lectureLabel(entry.lecture) +
                  (entry.difficulty ? ' · ' + (DIFF_LABEL[entry.difficulty] || entry.difficulty) : '') +
                  ' · ' +
                  dueText(entry) +
                  (entry.review && entry.review.lapses ? ' · 遗忘 ' + entry.review.lapses + ' 次' : ''),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'mlp-rowacts' },
          tip(
            entry.mastered ? '取消掌握' : '标记为已掌握',
            h(
              'button',
              {
                type: 'button',
                className: cn('mlp-mini', entry.mastered && 'is-on'),
                onClick: () => onMastered(entry, !entry.mastered),
              },
              entry.mastered ? '已掌握' : '掌握',
            ),
          ),
          tip(
            '重做这道题',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                onClick: () => onRedo(entry),
              },
              '重做',
            ),
          ),
          onRemove
            ? tip(
                '从错题本移出（可撤销）',
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mlp-mini',
                    onClick: () => onRemove(entry),
                  },
                  '移出',
                ),
              )
            : null,
        ),
      ),
    ),
  );
  /* 区块顺序：全部讲次态保留复习队列前置（F9 意图）；窄态本讲错题在前，聚焦本讲 */
  return h(
    'div',
    { className: props.pop ? 'mlp-pop-scroll' : null },
    head,
    filterBar,
    h('div', { className: 'mlp-chapter' }, countRow),
    scoped
      ? h(
          'div',
          { className: 'mlp-wb-sum' },
          '全部讲次 收录 ' + total + ' · 已掌握 ' + (wrongbook.mastered || 0) + ' · 待复习 ' + (wrongbook.pending || 0),
        )
      : null,
    h('div', { className: 'mlp-meta-line' }, diffRow),
    narrow ? listBlock : dueBlock,
    narrow ? dueBlock : listBlock,
  );
});

/* ── 收录域：书签（位置 + 备注） ── */
const BookmarksList = memo(function BookmarksList(props) {
  const entries = props.entries;
  const error = props.error;
  const loading = props.loading;
  const filter = props.filter;
  const lectures = props.lectures || [];
  const noteEdit = props.noteEdit;
  const onFilter = props.onFilter;
  const onJump = props.onJump;
  const onDelete = props.onDelete;
  const onSaveNote = props.onSaveNote;
  const onStartEdit = props.onStartEdit;
  const onEditValue = props.onEditValue;
  /* 沿用根侧符号名：保留 Esc 取消备注的既有静态断言（setNoteEdit(null)） */
  const setNoteEdit = props.onCancelEdit;
  const lectureLabel = props.lectureLabel;
  const filterBar = h(
    'div',
    { className: 'mlp-filters' },
    selectOf(
      '讲次',
      filter.lecture,
      [{ id: '', label: '全部讲次' }].concat(lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) }))),
      (value) => onFilter({ lecture: value }),
      '按讲次筛选书签',
    ),
    h('input', {
      className: 'mlp-input',
      value: filter.keyword,
      placeholder: '标题/备注关键字',
      /* 输入框自带 aria-label，读屏不依赖宿主 Tooltip 的气泡文案 */
      'aria-label': '书签关键字',
      onChange: (e) => onFilter({ keyword: e.target.value }),
    }),
  );
  if (error) return h('div', null, filterBar, h('div', { className: 'mlp-empty' }, '书签加载失败：' + error));
  if (!entries) return h('div', null, filterBar, h('div', { className: 'mlp-empty' }, lt('loading')));
  const keyword = filter.keyword.trim().toLowerCase();
  const list = entries.filter((entry) => {
    if (!entry) return false;
    if (filter.lecture && entry.lecture !== filter.lecture) return false;
    if (!keyword) return true;
    return ((entry.title || '') + ' ' + (entry.note || '')).toLowerCase().indexOf(keyword) >= 0;
  });
  if (!list.length) {
    return h(
      'div',
      null,
      filterBar,
      h('div', { className: 'mlp-empty' }, entries.length ? lt('emptyBookmarksFiltered') : lt('emptyBookmarks')),
    );
  }
  return h(
    'div',
    null,
    filterBar,
    h('div', { className: 'mlp-chapter' }, '书签 ' + list.length + ' 条' + (loading ? ' · 刷新中…' : '')),
    list.map((entry) => {
      const editing = noteEdit && noteEdit.kind === 'bookmark' && noteEdit.id === entry.id;
      /* D-31：行内「备注/删」的可访问名带对象，读屏不再只听到一串同名「删」「备注」。 */
      const bookmarkName = entry.title || entry.blockId || entry.id || '未命名书签';
      return h(
        'div',
        { className: 'mlp-listrow', key: entry.id },
        tip(
          '跳回正文该块',
          h(
            'button',
            {
              type: 'button',
              className: 'mlp-item',
              onClick: () => onJump(entry.lecture, entry.blockId, entry.anchor),
            },
            h(
              'span',
              { className: 'mlp-list-main' },
              h('span', null, entry.title || entry.blockId),
              entry.note ? h('span', { className: 'mlp-note-line' }, entry.note) : null,
              h(
                'span',
                { className: 'mlp-meta-line' },
                lectureLabel(entry.lecture) + ' · ' + (entry.blockId || '') + ' · ' + shortTime(entry.createdAt),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'mlp-rowacts' },
          tip(
            '改备注',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                'aria-label': '编辑书签备注：' + bookmarkName,
                onClick: () => onStartEdit(entry),
              },
              '备注',
            ),
          ),
          tip(
            '删除这条书签',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                'aria-label': '删除书签：' + bookmarkName,
                onClick: () => onDelete(entry.id),
              },
              '删',
            ),
          ),
        ),
        editing
          ? h(
              'div',
              { className: 'mlp-note-edit' },
              h('input', {
                className: 'mlp-input',
                value: noteEdit.value,
                placeholder: '备注（可留空）',
                autoFocus: true,
                'aria-label': '书签备注',
                onChange: (e) => onEditValue(entry, e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') onSaveNote('bookmark', entry.id, noteEdit.value);
                  else if (e.key === 'Escape') setNoteEdit(null);
                },
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-mini is-on',
                  onClick: () => onSaveNote('bookmark', entry.id, noteEdit.value),
                },
                '存',
              ),
              h('button', { type: 'button', className: 'mlp-mini', onClick: () => setNoteEdit(null) }, '取消'),
            )
          : null,
      );
    }),
  );
});

/* ── 收录域：标记（原文 + 备注 + 颜色） ── */
const MarksList = memo(function MarksList(props) {
  const entries = props.entries;
  const error = props.error;
  const loading = props.loading;
  const filter = props.filter;
  const lectures = props.lectures || [];
  const noteEdit = props.noteEdit;
  const onFilter = props.onFilter;
  const onJump = props.onJump;
  const onDelete = props.onDelete;
  const onSaveNote = props.onSaveNote;
  const onStartEdit = props.onStartEdit;
  const onEditValue = props.onEditValue;
  /* 沿用根侧符号名：保留 Esc 取消备注的既有静态断言（setNoteEdit(null)） */
  const setNoteEdit = props.onCancelEdit;
  const lectureLabel = props.lectureLabel;
  /* TK-183（D160）：清空本篇标记的面板入口（onClearMarks 由根给） */
  const onClearMarks = props.onClearMarks;
  const filterBar = h(
    'div',
    { className: 'mlp-filters' },
    selectOf(
      '讲次',
      filter.lecture,
      [{ id: '', label: '全部讲次' }].concat(lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) }))),
      (value) => onFilter({ lecture: value }),
      '按讲次筛选标记',
    ),
    selectOf('颜色', filter.color, MARK_COLORS, (value) => onFilter({ color: value }), '按颜色筛选标记'),
    h('input', {
      className: 'mlp-input',
      value: filter.keyword,
      placeholder: '原文/备注关键字',
      /* 标记筛选关键字框同样自带 aria-label */
      'aria-label': '标记关键字',
      onChange: (e) => onFilter({ keyword: e.target.value }),
    }),
  );
  if (error) return h('div', null, filterBar, h('div', { className: 'mlp-empty' }, '标记加载失败：' + error));
  if (!entries) return h('div', null, filterBar, h('div', { className: 'mlp-empty' }, lt('loading')));
  const keyword = filter.keyword.trim().toLowerCase();
  const list = entries.filter((entry) => {
    if (!entry) return false;
    if (filter.lecture && entry.lecture !== filter.lecture) return false;
    if (filter.color && (entry.color || MARK_COLOR) !== filter.color) return false;
    if (!keyword) return true;
    return ((entry.quote || '') + ' ' + (entry.note || '')).toLowerCase().indexOf(keyword) >= 0;
  });
  if (!list.length) {
    return h(
      'div',
      null,
      filterBar,
      h('div', { className: 'mlp-empty' }, entries.length ? lt('emptyMarksFiltered') : lt('emptyMarks')),
    );
  }
  return h(
    'div',
    null,
    filterBar,
    h(
      'div',
      { className: 'mlp-chapter' },
      '标记 ' + list.length + ' 条' + (loading ? ' · 刷新中…' : ''),
      /* TK-183：清空本篇标记，与「标记 N 条」同一条视觉线 */
      typeof onClearMarks === 'function'
        ? tip(
            '清空本篇标记（只清当前这一讲，别的讲不动）',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                'aria-label': '清空本篇标记',
                onClick: () => onClearMarks(),
              },
              '清空本篇',
            ),
          )
        : null,
    ),
    list.map((entry) => {
      const editing = noteEdit && noteEdit.kind === 'mark' && noteEdit.id === entry.id;
      const quote = entry.quote || '';
      const markName = String(quote || entry.blockId || entry.id || '未命名标记')
        .replace(/\s+/g, ' ')
        .slice(0, 24);
      return h(
        'div',
        { className: 'mlp-listrow', key: entry.id },
        tip(
          '跳回正文并高亮这段',
          h(
            'button',
            {
              type: 'button',
              className: 'mlp-item',
              onClick: () => onJump(entry.lecture, entry.blockId, entry.anchor || entry.blockId),
            },
            h(
              'span',
              { className: 'mlp-list-main' },
              h('span', { className: 'mlp-quote' }, quote.length > 60 ? quote.slice(0, 60) + '…' : quote),
              entry.note ? h('span', { className: 'mlp-note-line' }, entry.note) : null,
              h(
                'span',
                { className: 'mlp-meta-line' },
                lectureLabel(entry.lecture) +
                  ' · ' +
                  (entry.blockId || '') +
                  ' · ' +
                  (entry.color || MARK_COLOR) +
                  ' · ' +
                  shortTime(entry.createdAt),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'mlp-rowacts' },
          tip(
            '改备注',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                'aria-label': '编辑标记备注：' + markName,
                onClick: () => onStartEdit(entry),
              },
              '备注',
            ),
          ),
          tip(
            '删除这条标记（同时拆掉正文高亮）',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                'aria-label': '删除标记：' + markName,
                onClick: () => onDelete(entry),
              },
              '删',
            ),
          ),
        ),
        editing
          ? h(
              'div',
              { className: 'mlp-note-edit' },
              h('input', {
                className: 'mlp-input',
                value: noteEdit.value,
                placeholder: '备注（可留空）',
                autoFocus: true,
                'aria-label': '标记备注',
                onChange: (e) => onEditValue(entry, e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') onSaveNote('mark', entry.id, noteEdit.value);
                  else if (e.key === 'Escape') setNoteEdit(null);
                },
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-mini is-on',
                  onClick: () => onSaveNote('mark', entry.id, noteEdit.value),
                },
                '存',
              ),
              h('button', { type: 'button', className: 'mlp-mini', onClick: () => setNoteEdit(null) }, '取消'),
            )
          : null,
      );
    }),
  );
});

/* ── 进度域：每讲上次的块与百分比，一键继续 ── */
const ProgressList = memo(function ProgressList(props) {
  const data = props.data;
  const error = props.error;
  const lectures = props.lectures || [];
  const onContinue = props.onContinue;
  if (error) return h('div', { className: 'mlp-empty' }, '进度加载失败：' + error);
  if (!data) return h('div', { className: 'mlp-empty' }, lt('loading'));
  const rows = Object.keys(data)
    .map((key) => Object.assign({ key }, data[key] || {}))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  if (!rows.length) return h('div', { className: 'mlp-empty' }, lt('emptyProgress'));
  return h(
    'div',
    null,
    h('div', { className: 'mlp-chapter' }, '阅读进度 ' + rows.length + ' 讲'),
    rows.map((row) => {
      const lecture = lectures.find((l) => l.key === row.key);
      const percent = Math.round((Number(row.scrollRatio) || 0) * 100);
      return h(
        'div',
        { className: 'mlp-listrow', key: 'pg' + row.key },
        h(
          'div',
          { className: 'mlp-item' },
          h(
            'span',
            { className: 'mlp-list-main' },
            h('span', null, lecture ? lectureLabelOf(lecture) + ' ' + (lecture.title || '') : row.key),
            h(
              'span',
              { className: 'mlp-meta-line' },
              (row.blockId || '') + ' · ' + percent + '% · ' + shortTime(row.updatedAt),
            ),
          ),
        ),
        h(
          'div',
          { className: 'mlp-rowacts' },
          tip(
            '继续上次读到的地方',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-mini',
                onClick: () => onContinue(row),
              },
              '继续',
            ),
          ),
        ),
      );
    }),
  );
});

/* ── 识别域：讲次 / 章 / 非讲义文件清单 ── */
