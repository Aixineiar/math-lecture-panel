/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* 学科描述符（TK-169 S2③⑩）：构建期由 build-client 从 math/subject.mjs 注入（id + displayName）。
 * PANEL_ID / NS / 字典 panel 键 / 阅读层标题全部由描述符派生，不再手写学科字面量；
 * 值冻结面：派生结果必须等于 'math-lecture' / 'math-lecture.panel'
 * （tests/engineering/tk169-subject.test.mjs 断言），改值须先过 lead。 */
const SUBJECT = /*__MLP_SUBJECT__*/ null;
const PANEL_ID = SUBJECT ? SUBJECT.id : 'math-lecture';
const NS = PANEL_ID + '.panel';
const CHANNEL = 'mlp-bridge';
const VERSION = 1;
const PACKS = [
  { id: 'lecture-paper', label: '讲义风' },
  { id: 'host', label: '宿主风' },
];
const LS = {
  pack: 'mlp.panel.pack',
  theme: 'mlp.panel.theme',
  /* 识别目录只存用户手填过的覆盖值。留空即用 host 配置里的 lectureSourceDir，
   * 有效目录由 host 单源给出并随识别报告回传，client 不再自带路径默认值（搬迁只改一处）。 */
  dir: 'mlp.panel.dir',
  lecture: 'mlp.panel.lecture',
  /* 布局状态：侧栏 / 全屏 / 四条工具栏的折叠标记（JSON）/ 目录层级 */
  sidebar: 'mlp.panel.sidebar',
  fullscreen: 'mlp.panel.fullscreen',
  bars: 'mlp.panel.bars',
  level: 'mlp.panel.level',
  /* 讲内目录是否显示例题行 */
  tocExamples: 'mlp.panel.toc-examples',
  /* 汇总页的筛选（JSON：{lecture,difficulty,scope}） */
  digestFilter: 'mlp.panel.digest-filter',
  /* task-28：侧栏视图（目录/书签/标记/进度/识别/搜索）与两处筛选（JSON） */
  sideView: 'mlp.panel.side-view',
  exampleFilter: 'mlp.panel.example-filter',
  wrongFilter: 'mlp.panel.wrongbook-filter',
  /* 正文页签（多窗口）：开过哪些讲、哪个是活动页签（JSON） */
  docTabs: 'mlp.panel.doc-tabs',
};
/* 旧键 → 新键迁移表：读时回退旧键，写时落新键并清旧键，不丢用户已存偏好 */
const LS_LEGACY = {
  digestFilter: 'mlp-digest-filter',
  sideView: 'mlp-side-view',
  exampleFilter: 'mlp-example-filter',
  wrongFilter: 'mlp-wrongbook-filter',
};
/* 正文纯文本抽取跳过清单：与 mlp-bridge.js textNodes 同口径，client 侧单点维护 */
const PLAINTEXT_SKIP_SELECTOR = '.katex, script, style, .mlp-fig-frame';
/* 面板字典（与 locale/zh.json、locale/en.json 同源）：apply 内显式注册进宿主 locale 运行时。
 * 短文案与空态文案全部落进这份字典，
 * 渲染处只经 lt() 取值——宿主切到 English 时这些位置跟着换，不再留中文硬编码；
 * 动态拼接（讲次名、计数、错误原文）仍在渲染处拼，插值口径留后续批次。 */
const LOCALE_DICT = {
  zh: {
    panel: SUBJECT ? SUBJECT.displayName.zh : '高数讲义',
    open: '打开面板',
    toc: '目录',
    examples: '例题',
    wrongbook: '错题',
    query: '查询',
    queryPlaceholder: '第3讲 例3.5 / 第三讲例四',
    bookmarks: '书签',
    marks: '标记',
    progress: '进度',
    packPaper: '讲义风',
    packHost: '宿主风',
    theme: '明暗',
    folder: '数据文件夹',
    recognize: '识别',
    reserved: '预留',
    reservedAi: 'AI 总结（占位）',
    reservedEdit: '编辑（占位）',
    reservedDrag: '拖拽（占位）',
    reservedExport: '导出固化（占位）',
    reservedGroup: '预留功能',
    reservedAiBtn: 'AI 总结',
    reservedEditBtn: '编辑',
    reservedDragBtn: '拖拽',
    reservedExportBtn: '导出固化',
    reservedTip: '预留接口，尚未实现',
    loading: '加载中…',
    emptyDigest: '这个筛选下没有题目',
    emptyDigestHint: '换一个讲次、难度或范围再看。',
    emptyTocLoading: '目录加载中…',
    emptyNoLectures: '还没有可读的讲次。先识别数据文件夹。',
    emptyPickLecture: '先回到 15 讲目录里选一讲。',
    emptyLectureTocLoading: '讲内目录加载中…',
    emptyNoLectureToc: '这一讲没有可用的目录。',
    emptyExamples: '这个筛选下没有例题，换个难度或讲次',
    emptyEntriesLoading: '条目加载中…',
    emptyBookmarks: '还没有书签，阅读时点「书签」即可收藏当前位置',
    emptyBookmarksFiltered: '这个筛选下没有书签，换个讲次或关键字',
    emptyMarks: '还没有标记：在正文里选中文字后点右键，选绿或黄',
    emptyMarksDoc: '本篇还没有标记：在正文里选中文字后点右键，选绿或黄',
    emptyMarksFiltered: '这个筛选下没有标记',
    emptyProgress: '还没有阅读记录：打开一讲读几屏就会自动记下位置',
    emptyRecognize: '还没有识别报告：点上面的「识别」或下面按钮',
    emptyIgnoredNone: '没有需要忽略的文件',
    emptyFind: '还没有命中：点「查询本篇」搜关键词',
    findHint: '输入「第3讲 例3.5」或「第三讲例四」后回车',
    emptyQuery: '没有匹配的结果',
    queryBusy: '查询中…',
    emptyNoDocTab: '还没有打开页签',
    emptyNoDocTabs: '还没有打开任何页签',
    emptyWrongNone: '还没有错题',
    emptyWrongNoneNote: '在例题列表点「＋错题」，或在正文里选中题目后点「＋错题」收一道',
    emptyWrongCollect: '去例题列表收题',
    emptyWrongFilterNote: '换个难度或掌握状态再看',
    clearWrongFilter: '清除难度与掌握筛选',
    seeAllLectures: '看全部讲次的错题',
    /* 多工作区：识别到原件但当前工作区索引为空的可操作提示（{n} 由 emptyIndexUnbuiltText 代入） */
    emptyIndexUnbuilt:
      '已识别 {n} 讲原始文件，但当前工作区没有可读的已构建讲次；请先运行工作区构建（如 npm run build:all），或切换到已构建的工作区。',
    workspace: '工作区',
    workspaceLoading: '工作区加载中…',
    workspaceSwitching: '切换工作区中…',
    workspaceLoadFailed: '工作区加载失败：',
    workspaceSwitchFailed: '切换工作区失败：',
    workspaceRetry: '重试',
    workspaceNoWorkspace: '没有可用的工作区',
    workspaceUnbuilt: '未构建',
    workspaceLectureCount: '{n} 讲',
  },
  en: {
    panel: SUBJECT ? SUBJECT.displayName.en : 'Math lectures',
    open: 'Open panel',
    toc: 'Contents',
    examples: 'Examples',
    wrongbook: 'Mistakes',
    query: 'Lookup',
    queryPlaceholder: 'Lecture 3, Example 3.5',
    bookmarks: 'Bookmarks',
    marks: 'Marks',
    progress: 'Progress',
    packPaper: 'Paper',
    packHost: 'Host',
    theme: 'Theme',
    folder: 'Source folder',
    recognize: 'Scan',
    reserved: 'Reserved',
    reservedAi: 'AI summary (reserved)',
    reservedEdit: 'Edit (reserved)',
    reservedDrag: 'Drag (reserved)',
    reservedExport: 'Export (reserved)',
    reservedGroup: 'Reserved features',
    reservedAiBtn: 'AI summary',
    reservedEditBtn: 'Edit',
    reservedDragBtn: 'Drag',
    reservedExportBtn: 'Export',
    reservedTip: 'Reserved interface, not implemented yet',
    loading: 'Loading…',
    emptyDigest: 'No item under this filter',
    emptyDigestHint: 'Try another lecture, difficulty or scope.',
    emptyTocLoading: 'Loading contents…',
    emptyNoLectures: 'No readable lecture yet. Scan the data folder first.',
    emptyPickLecture: 'Pick a lecture from the 15-lecture contents first.',
    emptyLectureTocLoading: 'Loading lecture contents…',
    emptyNoLectureToc: 'No usable contents in this lecture.',
    emptyExamples: 'No example under this filter — change the difficulty or lecture',
    emptyEntriesLoading: 'Loading entries…',
    emptyBookmarks: 'No bookmark yet — tap “Bookmark” while reading to save the position',
    emptyBookmarksFiltered: 'No bookmark under this filter — change the lecture or keyword',
    emptyMarks: 'No mark yet — select text in the reader, right-click, then pick green or amber',
    emptyMarksDoc: 'No mark in this lecture yet — select text in the reader, right-click, then pick green or amber',
    emptyMarksFiltered: 'No mark under this filter',
    emptyProgress:
      'No reading record yet — open a lecture and read a few screens; the position is recorded automatically',
    emptyRecognize: 'No scan report yet — tap “Scan” above or the button below',
    emptyIgnoredNone: 'No file to ignore',
    emptyFind: 'No hit yet — tap “Search this lecture” with a keyword',
    findHint: 'Type “Lecture 3, Example 3.5” and press Enter',
    emptyQuery: 'No matching result',
    queryBusy: 'Searching…',
    emptyNoDocTab: 'No tab open yet',
    emptyNoDocTabs: 'No tab is open',
    emptyWrongNone: 'No mistake yet',
    emptyWrongNoneNote: 'Tap “+ Mistake” in the example list, or select an example in the reader and tap “+ Mistake”',
    emptyWrongCollect: 'Collect from the example list',
    emptyWrongFilterNote: 'Change the difficulty or mastery state and look again',
    clearWrongFilter: 'Clear difficulty and mastery filters',
    seeAllLectures: 'See mistakes from all lectures',
    emptyIndexUnbuilt:
      'Found {n} source lecture file(s), but no built lecture is readable in this workspace. Build the workspace first (for example, npm run build:all), or switch to a built workspace.',
    workspace: 'Workspace',
    workspaceLoading: 'Loading workspaces…',
    workspaceSwitching: 'Switching workspace…',
    workspaceLoadFailed: 'Failed to load workspaces: ',
    workspaceSwitchFailed: 'Failed to switch workspace: ',
    workspaceRetry: 'Retry',
    workspaceNoWorkspace: 'No workspace available',
    workspaceUnbuilt: 'Not built',
    workspaceLectureCount: '{n} lecture(s)',
  },
};
/* HOSTFIT T-4：宿主 t() miss 回退 raw key；这里包一层——命中宿主文案用宿主值，
 * miss/异常回退内置 zh 默认（再 en、再 raw key），避免热重载/再物化后标签退化 raw key。 */
function resolveLocaleText(hostT, dict, key) {
  let v;
  try {
    v = hostT ? hostT(key) : undefined;
  } catch {
    v = undefined;
  }
  if (typeof v === 'string' && v !== '' && v !== key) return v;
  return dict.zh[key] || dict.en[key] || key;
}
/* 面板文案出口。apply 里把宿主 bind(NS) 的结果装进 panelLocaleT（TK-112 的注销 effect
 * 同批把卸载后的回落也管住），这里只留一个读口，渲染处不必逐层传 t。 */
let panelLocaleT = (key) => resolveLocaleText(undefined, LOCALE_DICT, key);
function lt(key) {
  return panelLocaleT(key);
}
/* 短按钮只带字典键，可见标签与悬停提示都在 LOCALE_DICT 里（渲染处经 lt 取） */
const RESERVED = [
  { id: 'ai', key: 'reservedAiBtn' },
  { id: 'edit', key: 'reservedEditBtn' },
  { id: 'drag', key: 'reservedDragBtn' },
  { id: 'export', key: 'reservedExportBtn' },
];
/* 侧栏次级视图：目录已由侧栏常驻提供，这里只放列表类视图。
 * 第一项是总目录（书面级讲次表，第一行是题目汇总页入口）。题目汇总页与查询结果
 * 现在都是正文区页签，不再占侧栏按钮；打开题目汇总页时侧栏切到汇总概览（TAB_DIGEST）。 */
const TAB_DIGEST = 'digest';
const TABS = [
  { id: 'toc', label: '总目录' },
  { id: 'examples', label: '例题' },
  { id: 'wrongbook', label: '错题' },
];
/* 四条可折叠工具栏：值与 LS.bars 的字段名一致 */
const BARS_OPEN = { query: false, tabs: false, reader: false, status: false };
/* 侧栏视图：目录是两级目录，其余是各类结果入口。这些列表常驻侧栏，不必先切主区页签。
 * UX-7（用户明确要求删掉侧栏的「搜索」按钮）：侧栏只留目录 / 书签 / 标记 / 进度 / 识别五项，
 * 篇内搜索只由顶部「阅读」组自带的命中条承担（上一处/下一处/清除/计数）；侧栏再加搜索入口
 * 与它重复，且无命中时只能置灰显示 0，属于说不清状态的死入口。 */
const SIDE_VIEWS = [
  { id: 'toc', label: '目录' },
  { id: 'bookmarks', label: '书签' },
  { id: 'marks', label: '标记' },
  { id: 'progress', label: '进度' },
  { id: 'recognition', label: '识别' },
];
/* 侧栏视图白名单判定。读侧（初始化 useLS）与写侧（switchSideView 落盘）合用这一个
 * 函数，盘上不会出现"应用自己判非法"的值。 */
function isSideView(id) {
  return SIDE_VIEWS.some((item) => item.id === id);
}
/* ── 视图判别式状态表 ────────────────────────────────────────────
 * 五个既有状态（queryOn / sideView / tab / navLevel / 活动页签 digestMode）收敛成一个
 * 判别式 view：五个 kind 各占状态表一行，渲染分支只查表，不再各写一串组合判断：
 *   query   跨讲查询结果占住侧栏（临时态，点视图或页签即退出，见 TK-40）
 *   digest  活动页签是题目汇总页
 *   lecture 讲内目录（navLevel='lecture' 且停在总目录页签）
 *   book    书面级：总目录 / 例题 / 错题，以及书签·标记·进度·识别这些列表视图
 * 表外 kind 回落到 book 行。view 是既有状态的派生值，不是第六个状态变量。 */
const VIEW_TABLE = {
  /* NX-05（D34/D48 项4）：三按钮（总目录/例题/错题）只在总目录那一面显示。
   * 查询结果占栏时不给这三按钮——它自己就是一张结果面，下面的书页页签与它无关。 */
  query: { pane: 'query', navHead: 'query', tabsRow: false, tocSwitch: '' },
  /* 汇总面在页内分两级，与讲次页的 tocLevel/level 两档同口径。
   * 停在汇总目录给「返回总目录」，停在书面级总目录给「回到题目汇总目录」，
   * 两档都只改 navLevel，活动页签与正文层都不动（TK-41：先判 sideView 再判 tab，列表视图不被汇总页签抢走「返回目录」）。 */
  digest: {
    pane: 'digest',
    navHead: 'tocFromDigest',
    tabsRow: false,
    tocSwitch: '',
    levels: {
      lecture: { pane: 'digest', navHead: 'tocFromDigest', tocSwitch: '' },
      book: { pane: 'booktoc', navHead: 'toDigest', tocSwitch: 'count' },
    },
  },
  lecture: { pane: 'lecture', navHead: 'tocLevel', tabsRow: false, tocSwitch: 'examples' },
  book: { pane: 'booktoc', navHead: 'level', tabsRow: true, tocSwitch: 'count' },
};
const VIEW_FALLBACK = 'book';

/* 判别式求值：先定 kind（一个组合只映射到一行），行内只给该 kind 的默认面 / 导航头 / 工具栏；
 * book 行再按侧栏面细分（列表视图用「返回目录」、只有总目录那一面挂例题行开关），
 * 分派点只此一处。TK-41：先判 sideView 再判 tab，列表视图不会被汇总页签抢走「返回目录」。 */
function resolveView(input) {
  const args = input || {};
  const sideView = isSideView(args.sideView) ? args.sideView : 'toc';
  const tab = args.tab === TAB_DIGEST || args.tab === 'examples' || args.tab === 'wrongbook' ? args.tab : 'toc';
  const navLevel = args.navLevel === 'lecture' ? 'lecture' : 'book';
  const digestMode = args.digestMode === 'lecture' || args.digestMode === 'book' ? args.digestMode : '';
  const activeKey = typeof args.activeKey === 'string' ? args.activeKey : '';
  const queryOn = !!args.queryOn;
  let kind;
  let pane;
  if (queryOn) {
    kind = 'query';
    pane = 'query';
  } else if (sideView !== 'toc') {
    kind = 'book';
    pane = sideView;
  } else if (digestMode) {
    /* 汇总面按活动页签的 kind/view 派生（digestMode 由 activeDoc.kind==='digest' 或 lecture+summary 得出），
     * 不依赖可能过期的 tab：关掉汇总页签后活动页签回到讲次，digestMode 即空，侧栏随之回目录。 */
    kind = 'digest';
    pane = TAB_DIGEST;
  } else if (tab === 'examples' || tab === 'wrongbook') {
    kind = 'book';
    pane = tab;
  } else if (navLevel === 'lecture') {
    kind = 'lecture';
    pane = 'lecture';
  } else {
    kind = 'book';
    pane = 'booktoc';
  }
  const row = VIEW_TABLE[kind] || VIEW_TABLE[VIEW_FALLBACK];
  const sideFace = sideView !== 'toc';
  /* 汇总面按 navLevel 取行内那一档（面 / 导航头 / 右侧开关一起换），
   * 与讲次页的两级同口径；表外 navLevel 已在上面归一到 lecture/book。 */
  const digestLevel = kind === 'digest' ? row.levels[navLevel] : null;
  if (digestLevel) pane = digestLevel.pane;
  const navHead = digestLevel
    ? digestLevel.navHead
    : kind !== 'book'
      ? row.navHead
      : sideFace
        ? 'list'
        : navLevel === 'lecture'
          ? 'tocLevel'
          : row.navHead;
  const tocSwitch = digestLevel
    ? digestLevel.tocSwitch
    : kind !== 'book'
      ? row.tocSwitch
      : pane === 'booktoc'
        ? 'count'
        : '';
  const titleFrom = kind === 'lecture' ? 'lecture' : sideFace ? 'side' : '';
  const sideLabel = (SIDE_VIEWS.find((item) => item.id === sideView) || SIDE_VIEWS[0]).label;
  return {
    kind,
    pane,
    navHead,
    /* 页签行（三按钮）：四个条件同时满足才铺——侧栏停在目录、书面级、非汇总页签、非查询态。
     * NX-05（D34/D48 项4）：书签/标记/进度/识别四个列表视图下 sideView 不是 'toc'，
     * 查询态由 query 行自己的 tabsRow=false 挡掉。显隐仍是 view 的派生值，
     * 没有为它新增第六个状态变量（判别式入参就是既有五个状态）。 */
    tabsRow: row.tabsRow && navLevel !== 'lecture' && tab !== TAB_DIGEST && sideView === 'toc',
    tocSwitch,
    titleFrom,
    sideLabel,
    sideView,
    tab,
    navLevel,
    digestMode,
    /* 侧栏滚动槽名。讲内目录按讲次记，其余按 kind+页签+视图记——
     * 五个视图各记各的位置，切到没记过的视图从 0 开始。
     * 汇总面两档铺的是不同的面（汇总目录 / 书面级总目录），槽名带上层级，
     * 两档各记各的位置，与讲次页两级分槽同口径。 */
    slot:
      kind === 'lecture'
        ? 'L:' + activeKey
        : kind === 'digest'
          ? 'digest:' + navLevel + ':' + tab + ':' + sideView
          : kind + ':' + tab + ':' + sideView,
  };
}
/* 导航头档位 → 按钮规格（工厂层纯函数）：判别式只给档位，文案与点击动作由面板按档位递进来。
 * 收在工厂层是为了三种「返回」不再各写一段同样的 vnode 结构；query 档给标签文本，其余给按钮。 */
function navSpecOf(view, ctx) {
  const args = ctx || {};
  if (view.navHead === 'query') return { text: '查询' };
  if (view.navHead === 'list') {
    return { tip: '返回到目录', aria: '返回目录', label: '返回目录', dir: 'left', onClick: args.onList };
  }
  if (view.navHead === 'tocFromDigest') {
    /* 这一档只在页内回书面级层级，活动页签与正文层都不动 */
    return { tip: '返回总目录', aria: '返回总目录', label: '返回总目录', dir: 'left', onClick: args.onDigestBack };
  }
  if (view.navHead === 'toDigest') {
    /* 汇总页停在书面级总目录时的回程档，与讲次页的「回到本讲目录」同口径 */
    const label = '回到题目汇总目录';
    return { tip: label, aria: label, label, dir: 'right', onClick: args.onDigestRestore };
  }
  if (view.navHead === 'tocLevel') {
    return { tip: '返回总目录', aria: '返回总目录', label: '返回总目录', dir: 'left', onClick: args.onLevelBack };
  }
  if (!args.activeKey) return null;
  const label = '回到' + (args.lectureLabel || '本讲') + '目录';
  return { tip: label + '（正文不重载）', aria: label, label, dir: 'right', onClick: args.onLectureBack };
}
/* 导航头左侧按钮：query 档是纯文本标签，其余四档是「箭头 + 文案」整块按钮 */
function navButtonOf(spec) {
  if (!spec) return null;
  if (spec.text) return h('span', { className: 'mlp-navlabel' }, spec.text);
  return tip(
    spec.tip,
    h(
      'button',
      {
        className: 'mlp-navbtn',
        type: 'button',
        onClick: spec.onClick,
        'aria-label': spec.aria,
      },
      h(Chevron, { dir: spec.dir }),
      h('span', null, spec.label),
    ),
    'right',
  );
}
/* 标记色键：与 .mlp-mark 的底纹对应；删除与筛选也按这个键 */
const MARK_COLORS = [
  { id: '', label: '全部颜色' },
  { id: 'green', label: '绿' },
  { id: 'amber', label: '黄' },
];
/* 手动标记的默认色键；正文 .mlp-mark 的底纹由风格包决定，条目只存这个键 */
const MARK_COLOR = 'green';
/* 错题复习排期：答对推进 stage 并拉长间隔，答错 stage 归零、lapses+1（schema 注释口径） */
const REVIEW_DAYS = [1, 3, 7, 16, 35, 60];
/* 例题页签每批条数：400 条一次铺完太慢，「加载更多」每次追加这么多 */
const EXAMPLE_PAGE = 200;
/* 到期队列一屏铺多少道：超出的部分给「还有 N 道」+「查看全部」，不再静默截断 */
const DUE_QUEUE_PAGE = 30;
/* 同时常驻的正文 iframe 份数：每份是一整棵 DOM + Blob + 原字符串，开多了内存线性涨、
 * 切回的重绘成本随该讲规模线性涨。超出按 LRU 卸载最久未用的一份，页签与阅读位置都留着。 */
const DOC_FRAME_LIMIT = 3;
/* 正文 Blob URL 缓存的条数上限：缓存接管 Blob 生命周期（关页签不释放、帧 LRU 淘汰也不释放），
 * 超出上限按写入次序淘汰最旧的一份并撤销它的 URL。取值不小于常驻帧上限 3 加余量——
 * 常驻帧之外还要留出「刚关掉页签、随时会重开」的那几份。 */
const DOC_BLOB_CACHE_LIMIT = 6;

/* 嵌入注入：单文件自带的目录与两枚浮动开关在面板里是重复的（侧栏、顶栏各有一份），
 * 用 data-mlp-embedded 前缀 + !important 压过 dual.css 的 html[data-mlp-pack="…"] 前缀规则。
 * 侧栏隐藏后 .mlp-row 会留下空列，一并把列模板与 wrap 宽度收回来：
 * 53rem = 正文 48rem + 两侧各 2.5rem 留白，正文行宽保持设计值。 */
const EMBED_CSS =
  '<style data-mlp-embed="1">' +
  'html[data-mlp-embedded="1"] .mlp-sidebar,html[data-mlp-embedded="1"] .sidebar{display:none!important}' +
  'html[data-mlp-embedded="1"] .mlp-row,html[data-mlp-embedded="1"] .row{grid-template-columns:minmax(0,1fr)!important;gap:0!important}' +
  'html[data-mlp-embedded="1"] .mlp-wrap,html[data-mlp-embedded="1"] .wrap{max-width:53rem!important}' +
  'html[data-mlp-embedded="1"] #mlp-theme-toggle,html[data-mlp-embedded="1"] #theme-toggle,html[data-mlp-embedded="1"] #mlp-pack-toggle{display:none!important}' +
  '</style>';

/* ── 小工具 ── */
