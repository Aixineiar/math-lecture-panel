/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
const ToastStackView = memo(function ToastStackView(props) {
  const toasts = props.toasts || [];
  const onDismiss = props.onDismiss;
  const HostToast = hostComp('Toast');
  const drawnStack = h(
    'div',
    { className: 'mlp-toast-stack', role: 'status', 'aria-live': 'polite' },
    toasts.map((t) =>
      h(
        'div',
        {
          key: t.id,
          className: cn('mlp-toast', 'is-' + t.tone),
          role: t.tone === 'error' ? 'alert' : 'status',
          'aria-live': t.tone === 'error' ? 'assertive' : 'polite',
        },
        h('span', null, t.text),
        t.action
          ? h('button', { className: 'mlp-mini', type: 'button', onClick: t.action.onAction }, t.action.label)
          : null,
        h(
          'button',
          {
            className: 'mlp-icon-btn',
            type: 'button',
            'aria-label': '关闭提示',
            onClick: () => onDismiss(t.id),
          },
          '×',
        ),
      ),
    ),
  );
  /* 宿主 Toast 抛错时回退自绘浮层，三条 tone 与 aria 语义在自绘版里保持一致 */
  return HostToast
    ? hostSafe(
        toasts.map((t) =>
          h(HostToast, {
            key: t.id,
            text: t.text,
            tone: t.tone,
            actions: t.action ? [{ label: t.action.label, onClick: t.action.onAction }] : undefined,
            onDone: () => onDismiss(t.id),
          }),
        ),
        drawnStack,
      )
    : drawnStack;
});

/* ── a-#2：loadDigest 拆分纯函数 ──
 * 续片消费：逐片取下一片、守卫在飞序号；返回拼接后的 HTML 与总片数。
 * onPiece 非空时每片回一次（TK-31 的分片增量上屏靠它把整篇拆成逐片追加）。 */
async function fetchDigestChunks(api, first, seq, digestSeqRef, onBusy, onPiece) {
  const total = Number(first.chunks) > 0 ? Number(first.chunks) : 1;
  let html = String(first.html || '');
  let cursor = first.nextCursor || null;
  if (first.mode === 'chunked') {
    let guard = 0;
    while (cursor && guard < 40) {
      guard += 1;
      if (seq !== digestSeqRef.current) return { stale: true, html, total };
      onBusy({ chunk: guard + 1, chunks: total });
      /* 让出一帧再取下一片：进度文案要画得出来（每片 8 MiB，等待肉眼可见） */
      const chunkAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const piece = await api.renderDigestChunk(cursor);
      if (!piece || typeof piece.html !== 'string') throw new Error('第 ' + (guard + 1) + ' 片没有回包');
      logDigest(
        '第 ' +
          (guard + 1) +
          '/' +
          total +
          ' 片 ' +
          (Date.now() - chunkAt) +
          'ms · ' +
          ((piece.html.length || 0) / 1048576).toFixed(2) +
          ' M 字符',
      );
      html += piece.html;
      if (onPiece) onPiece(piece, guard);
      cursor = piece.nextCursor || null;
    }
  }
  return { html, total, first };
}

/* 汇总条目装配：首片元数据 + 拼接 HTML + 取数耗时，缓存条目形态单点 */

const RecognitionReport = memo(function RecognitionReport(props) {
  const report = props.report;
  const folder = props.folder;
  /* 沿用根侧符号名：保持既有静态断言（识别按钮繁忙禁用）可读 */
  const recogBusy = props.busy;
  const recognize = props.onRerun;
  const rerun = h(
    'button',
    {
      className: 'mlp-more',
      type: 'button',
      onClick: recognize,
      disabled: recogBusy,
    },
    recogBusy ? '识别中…' : '重新识别这个文件夹',
  );
  if (!report) {
    return h('div', null, h('div', { className: 'mlp-empty' }, lt('emptyRecognize')), rerun);
  }
  if (report.error) {
    return h(
      'div',
      null,
      h(
        'div',
        { className: 'mlp-empty' },
        report.error === 'directory-not-found'
          ? '文件夹不存在或路径无效：' + (report.dir || folder)
          : '识别失败：' + report.error,
      ),
      rerun,
    );
  }
  const ignored = report.ignored || [];
  const chapters = report.chapters || [];
  const list = report.lectures || [];
  return h(
    'div',
    null,
    h('div', { className: 'mlp-chapter' }, '识别 ' + list.length + ' 讲 / ' + chapters.length + ' 章'),
    h('div', { className: 'mlp-meta-line mlp-path' }, report.dir || folder),
    h('div', { className: 'mlp-chapter' }, '讲次'),
    list.map((item) =>
      h(
        'div',
        { className: 'mlp-meta-line', key: 'rg' + item.key },
        lectureLabelOf(item) + ' · ' + (item.title || item.file),
      ),
    ),
    h('div', { className: 'mlp-chapter' }, '章'),
    chapters.map((chapter) =>
      h(
        'div',
        { className: 'mlp-meta-line', key: 'rc' + chapter.id },
        chapter.title + '（第 ' + (chapter.lectures || []).join('、') + ' 讲）',
      ),
    ),
    h('div', { className: 'mlp-chapter' }, '非讲义文件 ' + ignored.length + ' 个'),
    ignored.length
      ? ignored.map((name) => h('div', { className: 'mlp-meta-line', key: 'ri' + name }, name))
      : h('div', { className: 'mlp-empty' }, lt('emptyIgnoredNone')),
    rerun,
  );
});

/* ── 搜索域：命中块列表 ── */
const SearchHitsList = memo(function SearchHitsList(props) {
  const hits = props.hits;
  const index = props.index;
  const onGoto = props.onGoto;
  const onClear = props.onClear;
  const onKeyNav = props.onKeyNav;
  /* 空态指向真实存在的按钮（正文工具条里是「查询本篇」，原先写的「本篇」在界面上找不到） */
  if (!hits.length) return h('div', { className: 'mlp-empty' }, lt('emptyFind'));
  const spots = hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0);
  return h(
    'div',
    { onKeyDown: (e) => onKeyNav(e) },
    h(
      'div',
      { className: 'mlp-chapter' },
      '命中 ' + hits.length + ' 块 / ' + spots + ' 处' + ' · 第 ' + (index + 1) + ' 处',
    ),
    h(
      'div',
      { className: 'mlp-rowacts' },
      h('button', { className: 'mlp-mini', type: 'button', onClick: () => onGoto(index - 1) }, '上一处'),
      h('button', { className: 'mlp-mini', type: 'button', onClick: () => onGoto(index + 1) }, '下一处'),
      h('button', { className: 'mlp-mini', type: 'button', onClick: onClear }, '清除'),
    ),
    hits.map((hit, i) =>
      tip(
        hit.blockId,
        h(
          'button',
          {
            key: 'hit' + i,
            type: 'button',
            className: cn('mlp-item', 'mlp-hitrow', i === index && 'is-on'),
            onClick: () => onGoto(i),
          },
          h(
            'span',
            { className: 'mlp-list-main' },
            h('span', null, (hit.snippets && hit.snippets[0]) || hit.blockId),
            h('span', { className: 'mlp-meta-line' }, (hit.blockId || '') + ' · ' + (hit.count || 0) + ' 处'),
          ),
        ),
      ),
    ),
  );
});

/* ── 搜索域：跨讲语义查询结果 ── */
const QueryResultList = memo(function QueryResultList(props) {
  const result = props.result;
  const busy = props.busy;
  const onJump = props.onJump;
  /* 查询在飞时给忙态——旧结果已经清掉，这一面写「查询中…」，
   * 用户不会把上一次的命中当成这一次的答案 */
  if (!result && busy) return h('div', { className: 'mlp-empty' }, lt('queryBusy'));
  if (!result) return h('div', { className: 'mlp-empty' }, lt('findHint'));
  if (result.error) return h('div', { className: 'mlp-empty' }, '查询失败：' + result.error);
  const hits = result.hits || result.items || (result.lecture ? [result] : []);
  if (!hits.length) return h('div', { className: 'mlp-empty' }, lt('emptyQuery'));
  return h(
    'div',
    null,
    hits.slice(0, 50).map((hit, i) =>
      h(
        'button',
        {
          key: (hit.lecture || '') + i,
          type: 'button',
          className: 'mlp-item',
          onClick: () => onJump(hit.lecture, hit.blockId, hit.anchor),
        },
        h('span', null, hit.label || hit.blockId || hit.anchor || ''),
        h('span', { className: 'mlp-tag' }, (hit.lecture || '') + (hit.type ? ' · ' + hit.type : '')),
      ),
    ),
  );
});

/* ── 阅读层：讲义 iframe（未出文档时由封面占位） ── */
const ReaderFrame = memo(function ReaderFrame(props) {
  const frameUrl = props.frameUrl;
  const cover = props.cover;
  const frameRef = props.frameRef;
  const onLoad = props.onLoad;
  if (!frameUrl) return cover;
  return h('iframe', {
    ref: frameRef,
    src: frameUrl,
    title: '高数讲义正文',
    sandbox: 'allow-scripts allow-popups',
    onLoad,
  });
});

/* ── 搜索域：篇内搜索导航条（命中块数 / 处数与第几处，上一处/下一处/列表/清除） ── */
const SearchNavBar = memo(function SearchNavBar(props) {
  const hits = props.hits;
  const index = props.index;
  const active = props.active !== false;
  const onPrev = props.onPrev;
  const onNext = props.onNext;
  const onOpenList = props.onOpenList;
  const onClear = props.onClear;
  const onKeyNav = props.onKeyNav;
  if (!active || !hits.length) return null;
  return h(
    'div',
    { className: 'mlp-searchbar', onKeyDown: (e) => onKeyNav(e) },
    h(
      'span',
      { className: 'mlp-searchbar-text' },
      '命中 ' +
        hits.length +
        ' 块 / ' +
        hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0) +
        ' 处' +
        ' · 第 ' +
        (index + 1) +
        ' 处',
    ),
    h('button', { className: 'mlp-mini', type: 'button', onClick: () => onPrev(index) }, '上一处'),
    h('button', { className: 'mlp-mini', type: 'button', onClick: () => onNext(index) }, '下一处'),
    h('button', { className: 'mlp-mini', type: 'button', onClick: onOpenList }, '列表'),
    h('button', { className: 'mlp-mini', type: 'button', onClick: onClear }, '清除'),
  );
});

/* ── 面板 ── */
