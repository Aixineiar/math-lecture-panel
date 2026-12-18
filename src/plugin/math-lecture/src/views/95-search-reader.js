/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
const ToastStackView = memo(function ToastStackView(props) {
  const allToasts = props.toasts || [];
  const onDismiss = props.onDismiss;
  const HostToast = hostComp('Toast');
  /* D-26：错误、显式 sticky、带 action 的 toast 常驻且必须有关闭钮，统一由自绘栈承载；
   * 普通 success/info 无 action 才允许宿主短时提示。props.toasts 仍保留全量（测试/其它面读）。 */
  const toasts = HostToast ? allToasts.filter((t) => !t.persistent) : allToasts;
  const persistentToasts = HostToast ? allToasts.filter((t) => t.persistent) : [];
  const renderDrawnToast = (t) =>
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
        ? h(
            'button',
            {
              className: 'mlp-mini',
              type: 'button',
              onClick: () => {
                try {
                  const pending = t.action.onAction && t.action.onAction();
                  if (pending && typeof pending.catch === 'function') pending.catch(() => {});
                } finally {
                  /* 执行 action 即消费这条提示，与「保持到关闭/执行 action」一致 */
                  onDismiss(t.id);
                }
              },
            },
            t.action.label,
          )
        : null,
      h(
        'button',
        {
          className: 'mlp-icon-btn',
          type: 'button',
          'aria-label': '关闭提示' + (t.text ? '：' + String(t.text).slice(0, 20) : ''),
          onClick: () => onDismiss(t.id),
        },
        '×',
      ),
    );
  const drawnStack = h(
    'div',
    { className: 'mlp-toast-stack', role: 'status', 'aria-live': 'polite' },
    (HostToast ? persistentToasts : toasts).map(renderDrawnToast),
  );
  /* 宿主 Toast 抛错时回退自绘浮层，三条 tone 与 aria 语义在自绘版里保持一致 */
  return HostToast
    ? h(
        React.Fragment,
        null,
        persistentToasts.length ? drawnStack : null,
        toasts.length
          ? hostSafe(
              toasts.map((t) =>
                h(HostToast, {
                  key: t.id,
                  text: t.text,
                  tone: t.tone === 'success' ? 'success' : undefined,
                  actions: t.action ? [{ label: t.action.label, onClick: t.action.onAction }] : undefined,
                  onDone: () => onDismiss(t.id),
                }),
              ),
              /* 宿主 Toast 抛错时只丢这一条宿主短时提示；常驻 toast 已由上方 drawnStack 独立渲染，
               * 不能再把它当回退重复挂一份。 */
              null,
            )
          : null,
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
  /* 静态口径保留：报告自带目录优先，缺省时显示输入框当前值（挂载/识别时同一来源，见 D-27）。 */
  const shownDir = report ? report.dir || folder : folder;
  /* 沿用根侧符号名：保持既有静态断言（识别按钮繁忙禁用）可读 */
  const recogBusy = props.busy;
  const recognize = props.onRerun;
  /* 当前工作区可读索引的讲数（侧栏传入已有 lectures.length）；未传时按未知处理：
   * 不显示可读索引也不渲染「已识别但未构建」警告（旧调用与旧测试保持原输出）。 */
  const readableCount = Number.isInteger(props.readableCount) ? props.readableCount : null;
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
    const label = recognitionErrorLabelOf(report.error);
    const message =
      report.source === 'none'
        ? '尚未配置识别目录：请在上方「讲义原始文件夹」填写目录，再点「识别」。'
        : report.source === 'ls'
          ? '指定的识别目录' + label + '：' + (report.effectiveDir || shownDir || '')
          : '配置的识别目录' +
            label +
            (report.effectiveDir || shownDir ? '：' + (report.effectiveDir || shownDir) : '');
    return h(
      'div',
      null,
      h('div', { className: 'mlp-empty' }, message),
      report.source === 'config'
        ? h('div', { className: 'mlp-meta-line' }, '来源：宿主配置 lectureSourceDir')
        : report.source === 'ls'
          ? h('div', { className: 'mlp-meta-line' }, '来源：面板保存的识别目录')
          : null,
      rerun,
    );
  }
  const ignored = report.ignored || [];
  const chapters = report.chapters || [];
  const list = report.lectures || [];
  return h(
    'div',
    null,
    h(
      'div',
      { className: 'mlp-chapter' },
      '识别 ' +
        list.length +
        ' 讲 / ' +
        chapters.length +
        ' 章' +
        (readableCount == null ? '' : ' · 可读索引 ' + readableCount + ' 讲'),
    ),
    /* 识别到原件但当前工作区没有可读索引：把「识别数」与「可读索引」分开并给出可操作提示。 */
    readableCount === 0 && list.length > 0
      ? h('div', { className: 'mlp-empty mlp-unbuilt-warn' }, emptyIndexUnbuiltText(list.length))
      : null,
    h('div', { className: 'mlp-meta-line mlp-path' }, shownDir),
    report.source === 'config' || report.source === 'ls'
      ? h(
          'div',
          { className: 'mlp-meta-line' },
          report.source === 'ls' ? '来源：面板保存的识别目录' : '来源：宿主配置 lectureSourceDir',
        )
      : null,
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

/* UX-7：篇内命中列表（SearchHitsList）已随侧栏「搜索」视图一起删除——用户要求拆掉那颗
 * 侧栏按钮，而这个列表只由它和命中条上的「列表」按钮带出来；两处入口都没了，组件就是死代码。
 * 命中条自身（上一处 / 下一处 / 清除 / 计数）保持完整，见下面的 SearchNavBar。 */

/* ── 搜索域：跨讲统一查询结果面（NX-05，需求③）────────────────────
 * 这一面从「一串命中」改成层级树：根固定「总目录」，命中讲次挂二级，块/条目挂三级，
 * 每行带 path 三段面包屑。三个纯函数收在这里，组件只查结果：
 * unifiedTreeOf（groups → 树，讲次升序，无讲次的行归「其他」不丢行）、
 * unifiedBreadcrumbOf（行 → 面包屑，path 由 host 单源填充）、
 * unifiedRowActionOf（行 → 跳块 / 开讲次 / 展开标签 / 开已删事件详情）。 */
/* 分支显示名。左边的键是主机回包里的分组名（§2.6 写单数，host 实际用复数，两套都收），
 * 右边是 AI 结果面按 nxRow 字段推出来的单数类型（见 unifiedRowTypeOf）。 */
const UNIFIED_BRANCH_LABEL = {
  lectures: '讲次',
  lecture: '讲次',
  examples: '例题',
  example: '例题',
  fulltext: '正文',
  block: '正文',
  bookmarks: '书签',
  bookmark: '书签',
  marks: '标记',
  mark: '标记',
  wrongbook: '错题',
  tags: '标签',
  tag: '标签',
  timeline: '时间线',
};

/* 讲次排序键：l3 → 3。没有数字的键排最后（归一到 0 会让它们抢首位）。 */
function unifiedLectureOrderOf(key) {
  const number = Number(String(key || '').replace(/^l/, ''));
  return Number.isInteger(number) && number > 0 ? number : 9999;
}

/* 行标签按分支取最像「这一条叫什么」的字段；讲次分支的行本身就是这一讲，回退到讲次标签。 */
function unifiedRowLabelOf(row) {
  const r = row || {};
  const path = r.path || {};
  return r.label || r.title || r.snippet || r.blockId || r.entryId || path.blockLabel || path.lectureLabel || '';
}

/* 面包屑：path 三段用 › 连接，缺省的可选段不占位（§3.4 path 的章名段与块标签段可选）。 */
function unifiedBreadcrumbOf(row) {
  const path = (row && row.path) || {};
  return [path.chapterTitle, path.lectureLabel, path.blockLabel]
    .filter((part) => typeof part === 'string' && part)
    .join(' › ');
}

/* 点击动作（需求⑥的行形态表）：
 *   op:'remove'     → 条目已删：开事件 snapshot 只读详情，不跳转
 *   tag / targetCount → 展开附着目标（targets 另取，行内只有计数）
 *   blockId/anchor  → 经 openAndJump 跳块
 *   只有讲次        → 开讲次页签并 drill 到讲内目录
 *   其余            → 不可点（统计类行） */
function unifiedRowActionOf(type, row) {
  const r = row || {};
  if (r.op === 'remove') return { kind: 'event', entryId: r.entryId || '' };
  if (type === 'tag' || Number.isInteger(r.targetCount)) return { kind: 'tag', name: r.title || '' };
  if (r.blockId || r.anchor)
    return { kind: 'jump', lecture: r.lecture || '', blockId: r.blockId || '', anchor: r.anchor || '' };
  if (r.lecture) return { kind: 'lecture', lecture: r.lecture };
  return { kind: 'none' };
}

/* AI 结果面（ui.result rows）没有分支字段：按行上真有的字段归到最接近的分支，
 * 只用于行尾徽章与点击动作，不参与任何数据判断（§3.4 的 nxRow 字段就是这些）。 */
function unifiedRowTypeOf(row) {
  const r = row || {};
  if (r.op) return 'timeline';
  if (Number.isInteger(r.targetCount)) return 'tag';
  if (r.entryId && r.mastered !== undefined) return 'wrongbook';
  if (r.entryId && r.color) return 'mark';
  if (r.entryId) return 'bookmark';
  if (r.blockId) return 'block';
  return 'lecture';
}

/* nxRow 列表 → groups：按分支首次出现的顺序分组，与 query.unified 的回包同形，
 * 让 AI 结果与用户查询共用同一套树、面包屑与跳转（需求⑤）。 */
function unifiedGroupsOfRows(rows) {
  const order = [];
  const byType = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const type = unifiedRowTypeOf(row);
    if (!byType.has(type)) {
      byType.set(type, []);
      order.push(type);
    }
    byType.get(type).push(row);
  });
  return order.map((type) => ({ type, items: byType.get(type) }));
}

/* groups → 树。同讲次的行合成一个二级节点；没有讲次的行（collections 事件、空 targets 的标签行，
 * §3.4 D152 addendum 的非讲次源行）统一放末尾「其他」节点。 */
function unifiedTreeOf(result) {
  const groups = result && Array.isArray(result.groups) ? result.groups : [];
  const byLecture = new Map();
  const spare = { id: 'lecture:', kind: 'other', lecture: '', label: '其他', title: '', rows: [] };
  groups.forEach((group) => {
    const type = (group && group.type) || '';
    const items = group && Array.isArray(group.items) ? group.items : [];
    items.forEach((row) => {
      const lecture = row && row.lecture ? row.lecture : '';
      let node = spare;
      if (lecture) {
        node = byLecture.get(lecture);
        if (!node) {
          node = {
            id: 'lecture:' + lecture,
            kind: 'lecture',
            lecture,
            label: (row.path && row.path.lectureLabel) || lecture,
            title: row.lectureTitle || '',
            rows: [],
          };
          byLecture.set(lecture, node);
        }
      }
      node.rows.push({
        id: type + ':' + (row.entryId || row.blockId || row.anchor || node.rows.length),
        type,
        typeLabel: UNIFIED_BRANCH_LABEL[type] || type,
        label: unifiedRowLabelOf(row),
        breadcrumb: unifiedBreadcrumbOf(row),
        row,
        action: unifiedRowActionOf(type, row),
      });
    });
  });
  const nodes = Array.from(byLecture.values()).sort(
    (a, b) => unifiedLectureOrderOf(a.lecture) - unifiedLectureOrderOf(b.lecture),
  );
  if (spare.rows.length) nodes.push(spare);
  return {
    nodes,
    total: Number(result && result.total) || 0,
    truncated: !!(result && result.truncated),
  };
}

/* ── 搜索域：跨讲统一查询结果面（层级树 + 面包屑 + 加载更多） ── */
const QueryResultList = memo(function QueryResultList(props) {
  const result = props.result;
  const busy = props.busy;
  const detail = props.detail;
  const onAct = props.onAct;
  const onLoadMore = props.onLoadMore;
  /* 查询在飞时给忙态——旧结果已经清掉，这一面写「查询中…」，
   * 用户不会把上一次的命中当成这一次的答案 */
  if (!result && busy) return h('div', { className: 'mlp-empty' }, lt('queryBusy'));
  if (!result) return h('div', { className: 'mlp-empty' }, lt('findHint'));
  if (result.error) return h('div', { className: 'mlp-empty' }, '查询失败：' + result.error);
  const tree = unifiedTreeOf(result);
  if (!tree.nodes.length) return h('div', { className: 'mlp-empty' }, lt('emptyQuery'));
  const act = (action, row) => {
    if (typeof onAct === 'function' && action && action.kind !== 'none') onAct(action, row);
  };
  /* 「已删条目」这一类行只开详情、不跳转（§5.2 NX-05 四）：事件详情给 op / 时间 / 摘要 / snapshot 原文；
   * 标签行展开出附着的目标，点目标才跳。 */
  const detailNode = !detail
    ? null
    : detail.kind === 'tag'
      ? h(
          'div',
          { className: 'mlp-detail' },
          h(
            'div',
            { className: 'mlp-chapter' },
            '标签「' + detail.name + '」目标 ' + (detail.items || []).length + ' 条',
          ),
          (detail.items || []).length
            ? detail.items.map((item, index) =>
                h(
                  'button',
                  {
                    key: 'tag' + index,
                    type: 'button',
                    className: 'mlp-item',
                    disabled: !item.blockId,
                    onClick: () => act({ kind: 'jump', lecture: item.lecture, blockId: item.blockId }, item),
                  },
                  h(
                    'span',
                    { className: 'mlp-list-main' },
                    h('span', null, item.label || item.breadcrumb || ''),
                    h('span', { className: 'mlp-meta-line' }, item.breadcrumb || ''),
                  ),
                ),
              )
            : h('div', { className: 'mlp-empty' }, '这条标签还没有附着任何题'),
        )
      : h(
          'div',
          { className: 'mlp-detail' },
          h('div', { className: 'mlp-chapter' }, '事件详情（条目已删除，不跳转）'),
          h(
            'div',
            { className: 'mlp-meta-line' },
            ((detail.event && detail.event.op) || '') + ' · ' + ((detail.event && detail.event.at) || ''),
          ),
          h('div', null, (detail.event && detail.event.summary) || ''),
          detail.event && detail.event.snapshot
            ? h('pre', { className: 'mlp-detail-json' }, JSON.stringify(detail.event.snapshot, null, 2))
            : null,
          detail.event && detail.event.snapshotTruncated
            ? h('div', { className: 'mlp-meta-line' }, '快照已截断')
            : null,
        );
  return h(
    'div',
    null,
    h(
      'div',
      { className: 'mlp-chapter' },
      (result.text ? '「' + result.text + '」' : '') +
        '总目录 · ' +
        tree.total +
        ' 条' +
        (tree.truncated ? '（已截断）' : ''),
    ),
    /* 分支计数：哪个分支回了空也是信息（标签能力缺席时给 skipped 文案） */
    h(
      'div',
      { className: 'mlp-meta-line' },
      (result.stats && Array.isArray(result.stats.branches) ? result.stats.branches : [])
        .map((branch) => (UNIFIED_BRANCH_LABEL[branch.type] || branch.type) + ' ' + (branch.count || 0))
        .join(' · '),
    ),
    tree.nodes.map((node) =>
      h(
        'div',
        { key: node.id },
        h(
          node.kind === 'lecture' ? 'button' : 'div',
          Object.assign(
            { className: 'mlp-chapter mlp-node' },
            node.kind === 'lecture'
              ? {
                  type: 'button',
                  onClick: () => act({ kind: 'lecture', lecture: node.lecture }),
                }
              : {},
          ),
          node.label + (node.title ? ' · ' + node.title : '') + '（' + node.rows.length + ' 条）',
        ),
        node.rows.map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'mlp-item',
              disabled: item.action.kind === 'none',
              onClick: () => act(item.action, item.row),
            },
            h(
              'span',
              { className: 'mlp-list-main' },
              h('span', null, item.label || item.typeLabel),
              h('span', { className: 'mlp-meta-line' }, item.breadcrumb),
            ),
            h('span', { className: 'mlp-tag' }, item.typeLabel),
          ),
        ),
      ),
    ),
    /* 行详情：已删条目的事件只读快照 / 标签展开出来的目标列表 */
    detailNode,
    tree.truncated && typeof onLoadMore === 'function'
      ? h('button', { className: 'mlp-more', type: 'button', onClick: onLoadMore }, '加载更多（' + tree.total + ' 条）')
      : null,
  );
});

/* ── 阅读层：讲义 iframe（未出文档时由封面占位） ── */
const ReaderFrame = memo(function ReaderFrame(props) {
  const frameUrl = props.frameUrl;
  const cover = props.cover;
  const frameRef = props.frameRef;
  const onLoad = props.onLoad;
  if (!frameUrl) return cover;
  return h(FrameSurface, { frameRef, onLoad, title: SUBJECT.displayName.zh + '正文', src: frameUrl }, cover);
});

/* ── 搜索域：篇内搜索导航条（上一处/下一处/清除 + 命中块数 / 处数与第几处） ──
 * UX-10（用户要求）：三个动作按钮放最左，计数文字跟在后面占满剩余宽度。 */
const SearchNavBar = memo(function SearchNavBar(props) {
  const hits = props.hits;
  const index = props.index;
  const active = props.active !== false;
  const onPrev = props.onPrev;
  const onNext = props.onNext;
  const onClear = props.onClear;
  const onKeyNav = props.onKeyNav;
  if (!active || !hits.length) return null;
  return h(
    'div',
    { className: 'mlp-searchbar', onKeyDown: (e) => onKeyNav(e) },
    h('button', { className: 'mlp-mini', type: 'button', onClick: () => onPrev(index) }, '上一处'),
    h('button', { className: 'mlp-mini', type: 'button', onClick: () => onNext(index) }, '下一处'),
    h('button', { className: 'mlp-mini', type: 'button', onClick: onClear }, '清除'),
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
  );
});

/* ── 面板 ── */
