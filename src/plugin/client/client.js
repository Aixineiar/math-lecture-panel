/* 高数讲义面板 · Client UI
 *
 * 本文件由 client.parts.json 与 src/** 受控生成，请运行 npm run build:client。
 * 结构：侧栏入口（sidebar.panellist）打开主面板（main，key=math-lecture）。
 * 数据：全部经 ctx.remote.mathLecture 取用（Host bundle 提供），面板不在运行时解析原始 HTML。
 * 正文：iframe 加载 out/ 下的自包含单文件，用 Blob URL；双向通信走 postMessage 桥，
 *       消息格式与来源校验对齐 src/template/runtime/mlp-bridge.js 与 schema/bridge-protocol.md。
 *       面板内嵌入时对单文件 HTML 做字符串注入：隐藏正文自带的目录与两枚浮动开关，
 *       目录与风格/明暗统一由面板侧栏和顶栏提供（独立打开单文件时不受影响）。
 * 控件：样式一律用宿主 --dsw-alias-* 令牌。宿主 dsh-client-ui-primitives 按包名尝试取用，
 *       取不到时退回本文件自带的小控件（primitives 随构建改名，硬绑会连带整块面板空白）。
 * 布局：侧栏两级目录（15 讲 ↔ 讲内块目录）、可收起的工具栏、面板内全屏，
 *       全屏同时收起 DSH 自己的侧栏（ctx.layout.toggleSidebar），状态写 localStorage（见 LS）。
 * 汇总：页签「汇总」把全部题目排成一页，走 Host 的 renderDigest(filter)/renderDigestChunk(cursor)，
 *       超过 8 MiB 时按讲次边界分片、逐片拼接后用 iframe.srcdoc 上屏（srcdoc 与面板同源，
 *       可直接读 contentDocument，题目块点击回跳正文）。
 */
window.__ModuleLoader__.load({
  id: '@local/math-lecture-panel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;
    /* memo 兜底：测试桩 React 可能未提供；宿主真实 React 必有 React.memo */
    const memo = React.memo || ((fn) => fn);

    /* 构建版本 stamp：真机状态栏小字判据，随每次返修递增后缀（base=提交短 hash，后缀 lazy1…）。 */
    const BUILD_STAMP = '6622045·lazy4';
    /* 构建期注入位。构建步骤把下面这行的值替换成
     * git short HEAD，页面就显示该 hash；没有构建步骤时它保持占位符，resolveBuildStamp 退回上一行
     * 手写基线。stamp base 口径=提交短 hash（当前基线 base=6622045）；与真实 HEAD 对齐的注入随
     * 构建步骤落地，本文件不手改基线值。 */
    const BUILD_STAMP_PLACEHOLDER = '__MLP_BUILD_STAMP__';
    // prettier-ignore
    const BUILD_STAMP_INJECT = "8eb4544";
    function resolveBuildStamp(raw) {
      const value = typeof raw === 'string' ? raw.trim() : '';
      if (!value || value === BUILD_STAMP_PLACEHOLDER) return BUILD_STAMP;
      return value;
    }

    /* primitives 为可选增强：宿主没有暴露这个包名时静默降级。
     * 懒解析：插件模块可能早于宿主 primitives 种子注入而加载；顶层 const 会把「取不到」
     * 永久缓存为 null，后续始终走自绘回退。这里每次取组件重试 require，仅真正取到后缓存；
     * 取不到不缓存，下一轮渲染（或注入后的轮询）再试。
     * 探测封顶——primitives 是宿主启动期种子，60s（300ms × 200 次）内取不到就
     * 定论「本页拿不到」，之后不再 require，热路径上不再为一次空心探测付代价。 */
    const PRIMITIVES_POLL_MS = 300;
    const PRIMITIVES_POLL_LIMIT = 200;
    let primitives = null;
    let primitivesProbeMisses = 0;
    let primitivesUnavailable = false;
    function resolvePrimitives() {
      if (primitives) return primitives;
      if (primitivesUnavailable) return null;
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives') || null;
      } catch {
        /* 宿主没暴露 primitives：按缺省走自绘回退 */ primitives = null;
      }
      if (!primitives) {
        primitivesProbeMisses += 1;
        if (primitivesProbeMisses >= PRIMITIVES_POLL_LIMIT) primitivesUnavailable = true;
      }
      return primitives;
    }
    /* React 的组件形态标记：forwardRef 产物带 $$typeof=react.forward_ref（组件体在 render），
     * memo 产物带 $$typeof=react.memo（被包组件在 type）。宿主 dist 里 Input/Button 都是前者。 */
    const REACT_TAG_FORWARD_REF =
      typeof Symbol === 'function' && typeof Symbol.for === 'function' ? Symbol.for('react.forward_ref') : null;
    const REACT_TAG_MEMO =
      typeof Symbol === 'function' && typeof Symbol.for === 'function' ? Symbol.for('react.memo') : null;

    /* 宿主组件的三种合法形态：函数声明（Tooltip/Toast/Modal/Switch 都是）、React.forwardRef 产物
     * （Input/Button：typeof 'object'，组件体在 render）、React.memo 包装（被包组件在 type，
     * 本身可能再是 forwardRef 对象）。只按 typeof === 'function' 判会把后两种一律拒掉，
     * 书签弹层的宿主 Input 分支因此是死代码。
     * 放宽后仍只认这三种：字符串、数字、没有 $$typeof 的对象继续回退 null，面板走自绘控件。 */
    function hostComponentOf(c) {
      if (typeof c === 'function') return c;
      if (!c || typeof c !== 'object' || !c.$$typeof) return null;
      if (c.$$typeof === REACT_TAG_FORWARD_REF) return typeof c.render === 'function' ? c : null;
      if (c.$$typeof === REACT_TAG_MEMO) {
        if (typeof c.type === 'function') return c;
        const inner = c.type && typeof c.type === 'object' ? c.type : null;
        return inner && inner.$$typeof === REACT_TAG_FORWARD_REF && typeof inner.render === 'function' ? c : null;
      }
      return null;
    }

    /* 按名取宿主组件：宿主未暴露/随构建改名时返回 null，面板回退自带控件（不连带整块空白）。 */
    function hostComp(name) {
      const p = resolvePrimitives();
      if (!p) return null;
      return hostComponentOf(p[name]);
    }

    /* 宿主组件契约漂移时（Props 形态变了、渲染抛错），
     * 边界兜住这一槽位并回退调用方给的自绘版本，warn 一次留痕；面板其余部分继续渲染，不整槽崩。
     * React 桩（Node 测试）没有 Component 时退回最小基类，边界自身仍可实例化与断言。 */
    const ReactComponent =
      (React && React.Component) ||
      class {
        constructor(props) {
          this.props = props || {};
          this.state = {};
        }
        setState(next) {
          this.state = Object.assign({}, this.state, typeof next === 'function' ? next(this.state) : next);
        }
      };
    class HostBoundary extends ReactComponent {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error) {
        try {
          console.warn('[mlp] 宿主组件渲染失败，已回退自绘：' + errText(error));
        } catch {
          /* 没有控制台时静默 */
        }
      }
      render() {
        if (this.state && this.state.failed) return this.props.fallback == null ? null : this.props.fallback;
        return this.props.children == null ? null : this.props.children;
      }
    }
    /* 把宿主组件包进边界：fallback 用同一槽位的自绘版本 */
    function hostSafe(element, fallback, key) {
      return h(
        HostBoundary,
        { key: key == null ? undefined : key, fallback: fallback == null ? null : fallback },
        element,
      );
    }

    /* HOSTFIT T-7 悬停提示：宿主 Tooltip 可用时包原生气泡（Gn 内部自管 hover/focus/Esc
     * 与气泡定位，children 为单个可挂 ref 的元素），并剥离原生 title 避免双气泡；
     * 宿主缺失时把 label 落回原生 title，回退环境照旧有悬停提示。label 为空或无子节点时原样返回。
     * 延时对齐宿主：DSH 自己的 Tooltip 一律传 delayMs 500（侧栏条目、菜单项、工具条同口径），
     * Gn 缺省 0ms 会几乎瞬时弹泡，和宿主节奏明显不同。
     * 方位对齐宿主：侧栏导航用 side="right"（宿主 SidebarRoot 的条目同款），顶栏与正文内容区
     * 用 side="bottom"（宿主工具条同款），底部状态栏用 side="top"；贴边翻边由宿主自己处理。 */
    const TIP_DELAY_MS = 500;
    function tip(label, vnode, side) {
      if (!label || !vnode) return vnode;
      const HostTooltip = hostComp('Tooltip');
      if (!HostTooltip) {
        return Object.assign({}, vnode, { props: Object.assign({}, vnode.props || {}, { title: label }) });
      }
      const props = Object.assign({}, vnode.props || {});
      delete props.title;
      /* key 来自列表 map 时挂在原元素上，包一层后要跟着搬，否则 React 报缺 key。
       * portal:true 气泡挂 body，避免面板 overflow:hidden 祖先裁切（与宿主菜单条目用法一致）。
       * 宿主 Tooltip 抛错时边界把它换成原生 title 版本，悬停提示降级、面板照常。 */
      return hostSafe(
        h(HostTooltip, {
          key: vnode.key == null ? undefined : vnode.key,
          label,
          portal: true,
          delayMs: TIP_DELAY_MS,
          side: side || 'bottom',
          children: Object.assign({}, vnode, { props }),
        }),
        Object.assign({}, vnode, { props: Object.assign({}, vnode.props || {}, { title: label }) }),
        vnode.key,
      );
    }

    /* 回退弹层可访问性：宿主 Modal 不可用时，自绘层补 aria-modal / Esc / 焦点陷阱 / 焦点归还。
     * 返回注销函数，卸载或关闭时调用。 */
    function attachModalA11y(root, opts) {
      if (!root || typeof document === 'undefined') return () => {};
      const trigger = opts && opts.trigger;
      const onClose = opts && opts.onClose;
      const prevActive = typeof document !== 'undefined' ? document.activeElement : null;
      const focusables = () =>
        Array.prototype.slice
          .call(root.querySelectorAll('button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])'))
          .filter((el) => !el.disabled);
      const els = focusables();
      if (els[0]) els[0].focus();
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (onClose) onClose();
          return;
        }
        if (e.key === 'Tab') {
          const list = focusables();
          if (!list.length) return;
          const first = list[0];
          const last = list[list.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      root.addEventListener('keydown', onKeyDown, true);
      return () => {
        root.removeEventListener('keydown', onKeyDown, true);
        const target = trigger && typeof trigger.focus === 'function' ? trigger : prevActive;
        if (target && typeof target.focus === 'function') target.focus();
      };
    }

    const PANEL_ID = 'math-lecture';
    const NS = 'math-lecture.panel';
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
        panel: '高数讲义',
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
      },
      en: {
        panel: 'Math lectures',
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
        emptyWrongNoneNote:
          'Tap “+ Mistake” in the example list, or select an example in the reader and tap “+ Mistake”',
        emptyWrongCollect: 'Collect from the example list',
        emptyWrongFilterNote: 'Change the difficulty or mastery state and look again',
        clearWrongFilter: 'Clear difficulty and mastery filters',
        seeAllLectures: 'See mistakes from all lectures',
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
     * search 也在这张表里：它由顶部搜索条的跨讲查询带出来，侧栏按钮与 SIDE_PANES 的处理器一一对应；
     * 没有命中时按钮置灰并显示 0，命中清空（或本来就没有命中）时自动回到目录——不让人停在说不清
     * 状态的空搜索视图里。 */
    const SIDE_VIEWS = [
      { id: 'toc', label: '目录' },
      { id: 'bookmarks', label: '书签' },
      { id: 'marks', label: '标记' },
      { id: 'progress', label: '进度' },
      { id: 'recognition', label: '识别' },
      { id: 'search', label: '搜索' },
    ];
    /* 侧栏视图白名单判定。读侧（初始化 useLS）与写侧（switchSideView 落盘）合用这一个
     * 函数，盘上不会出现"应用自己判非法"的值。 */
    function isSideView(id) {
      return SIDE_VIEWS.some((item) => item.id === id);
    }
    /* ── 视图判别式状态表 ────────────────────────────────────────────
     * 侧栏面、导航头、页签行、例题行开关原先各写一串 queryOn / sideView / tab / navLevel /
     * 活动页签 digestMode 的组合判断（2×3×6×3×2×3 里大半不可达）。这里把五个既有状态收敛成
     * 一个判别式 view，五个 kind 各占状态表一行，渲染分支只查表：
     *   query   跨讲查询结果占住侧栏（临时态，点视图或页签即退出，见 TK-40）
     *   digest  活动页签是题目汇总页
     *   search  篇内搜索命中列表
     *   lecture 讲内目录（navLevel='lecture' 且停在总目录页签）
     *   book    书面级：总目录 / 例题 / 错题，以及书签·标记·进度·识别这些列表视图
     * 表外 kind 回落到 book 行。NX-05 的统一查询（时间线 / 集合页签）到时加一行即可，
     * 不必再动分派点——view 是既有状态的派生值，不是第六个状态变量。 */
    const VIEW_TABLE = {
      query: { pane: 'query', navHead: 'query', tabsRow: true, tocSwitch: '' },
      /* 汇总面在页内分两级，与讲次页的 tocLevel/level 两档同口径。
       * 停在汇总目录给「返回总目录」，停在书面级总目录给「回到题目汇总目录」，
       * 两档都只改 navLevel，活动页签与正文层都不动（推翻 TK-41 选项a 的切页签行为）。 */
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
      search: { pane: 'search', navHead: 'list', tabsRow: true, tocSwitch: '' },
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
      } else if (sideView === 'search') {
        kind = 'search';
        pane = 'search';
      } else if (sideView !== 'toc') {
        kind = 'book';
        pane = sideView;
      } else if (tab === TAB_DIGEST) {
        kind = 'digest';
        pane = TAB_DIGEST;
      } else if (tab !== 'toc') {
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
        /* 页签行：只有书面级的根面与列表视图铺，讲内层级与汇总面不铺 */
        tabsRow: row.tabsRow && navLevel !== 'lecture' && tab !== TAB_DIGEST,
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

    function legacyLSKey(key) {
      for (const prop of Object.keys(LS_LEGACY)) {
        if (LS[prop] === key) return LS_LEGACY[prop];
      }
      return null;
    }
    function readLS(key, fallback) {
      try {
        let v = localStorage.getItem(key);
        if (v == null) {
          const old = legacyLSKey(key);
          if (old) v = localStorage.getItem(old);
        }
        return v == null ? fallback : v;
      } catch {
        /* 存储不可用（隐私模式/配额）或取值异常：按缺省值继续 */ return fallback;
      }
    }
    function writeLS(key, value) {
      try {
        localStorage.setItem(key, value);
        const old = legacyLSKey(key);
        if (old && localStorage.getItem(old) != null) localStorage.removeItem(old);
      } catch {
        /* 隐私模式读不到存储：按缺省值继续 */
      }
    }
    /* 读上次的正文页签：坏值一律当没有，回落到自动打开一讲。
     * 「没有记录」与「记录是空表」要分开——空表是用户把页签全关掉后照实写下的
     * （写盘侧见页签写盘 effect），恢复时应当停在空封面，不该自己多开一讲并取一次正文。 */
    function readSavedTabs() {
      const raw = readLS(LS.docTabs, '');
      if (!raw) return null;
      try {
        const data = JSON.parse(raw);
        if (!data || !Array.isArray(data.tabs)) return null;
        const tabs = data.tabs.filter(
          (item) => item && (item.kind === 'digest' || (item.kind === 'lecture' && item.key)),
        );
        const active = Number(data.active);
        return { active: Number.isInteger(active) ? active : 0, tabs };
      } catch {
        /* 页签记录损坏：当作没有记录，停在空封面 */ return null;
      }
    }
    /* bars 是唯一存 JSON 的键，坏值一律当全展开 */
    function readBars() {
      const raw = readLS(LS.bars, '');
      if (!raw) return Object.assign({}, BARS_OPEN);
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return Object.assign({}, BARS_OPEN);
        return {
          query: !!parsed.query,
          tabs: !!parsed.tabs,
          reader: !!parsed.reader,
          status: !!parsed.status,
        };
      } catch {
        /* 折叠标记损坏：按全展开继续 */
        return Object.assign({}, BARS_OPEN);
      }
    }
    /* 书签取位单点：posRef 记的是面板当前阅读块（进度上报维护），docPosRef 按页签各存一份。
     * 换页签时 posRef 可能还残留上一讲的块，所以 pos 的块不属于这一讲的 blocks 时改取 docPos；
     * 两处都取不到返回 null，调用方给「正文还没就绪」提示。入参与返回契约见
     * tests/client/tk003-close-doc-bookmark.test.mjs 文件头，__mlpTest 暴露给该用例。 */
    function bookmarkDraftOf(input) {
      const args = input || {};
      const lectureKey = args.lectureKey || '';
      if (!lectureKey) return null;
      const blocks = args.blocks || [];
      const tocItems = args.tocItems || [];
      const bookmarkEntries = args.bookmarkEntries || args.bmEntries || [];
      const ownBlock = (pos) => !!pos && blocks.some((item) => item && item.id === pos.blockId);
      const first = blocks[0] || {};
      const picked =
        (ownBlock(args.pos) ? args.pos : null) ||
        (ownBlock(args.docPos) ? args.docPos : null) ||
        (first.id ? first : null);
      if (!picked) return null;
      const blockId = picked.blockId || first.id || '';
      if (!blockId) return null;
      const known = blocks.find((item) => item && item.id === blockId) || {};
      const anchor = picked.anchor || known.anchor || first.anchor || '';
      const tocHit = tocItems.find((item) => item && item.anchor === (known.anchor || anchor)) || null;
      const existing =
        bookmarkEntries.find((entry) => entry && entry.lecture === lectureKey && entry.blockId === blockId) || null;
      return {
        id: existing ? existing.id : '',
        lecture: lectureKey,
        blockId,
        anchor: known.anchor || anchor || blockId,
        title: known.label || (tocHit && tocHit.plain) || anchor || blockId,
        note: existing && existing.note ? existing.note : '',
      };
    }
    function cn() {
      return Array.prototype.slice.call(arguments).filter(Boolean).join(' ');
    }
    function nowIso() {
      return new Date().toISOString();
    }
    /* 难度枚举 → 中文：client 受控镜像只此一张，既有消费名收作同一对象的别名。 */
    const DIFFICULTY_LABEL = { easy: '基础', medium: '中等', hard: '较难' };
    const DIFF_LABEL = DIFFICULTY_LABEL;
    /* 难度白名单镜像 src/shared/constants.mjs DIFFICULTY：client bundle 经宿主种子
     * 模块表加载、不能直引共享 Node ESM，字面量与共享源一致性由 tests/client 断言兜底。 */
    const DIFFICULTY = ['easy', 'medium', 'hard'];
    function isDifficulty(value) {
      return DIFFICULTY.indexOf(value) >= 0;
    }
    /* 错误文案归一化镜像 src/shared/errors.mjs errText：Error 取 message，裸值直接
     * String，null/undefined 统一回落空串（EX-3），不再二次抛 TypeError。 */
    function errText(err) {
      if (err == null) return '';
      if (err && err.message !== undefined) return String(err.message);
      return String(err);
    }
    /* 版本冲突错误码（与 host 侧 math-lecture/revision-conflict 对齐，TK-19/80）。 */
    const REVISION_CONFLICT_CODE = 'math-lecture/revision-conflict';
    /* 讲次标签单点：入参可以是讲次对象，也可以是讲次键（页签记录、筛选值、历史
     * 数据里存的是键）。对象取 number 写「第N讲」，无编号给空串；键查最近一次拿到的讲次表，
     * 查不到就原样回键（历史数据可能用别的键）。表由面板在 listLectures 回包时 updateLectureIndex
     * 更新一次，列表里的各子组件因此不必各传一份讲次表或各写一份转换。 */
    let lectureIndex = [];
    function updateLectureIndex(list) {
      lectureIndex = Array.isArray(list) ? list : [];
    }
    function lectureLabelOf(source) {
      if (typeof source === 'string') {
        const hit = lectureIndex.find((item) => item && item.key === source);
        return hit ? lectureLabelOf(hit) : String(source || '');
      }
      return source && source.number != null && source.number !== '' ? '第' + source.number + '讲' : '';
    }
    /* 列表里的时间：MM-DD HH:mm，够看出先后，也不占宽度 */
    function shortTime(iso) {
      if (!iso) return '—';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso).slice(0, 16);
      const pad = (n) => (n < 10 ? '0' + n : String(n));
      return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    /* 复习排期的剩余天数：今天及以前都算到期，其余写还有几天 */
    function dueLabel(iso) {
      if (!iso) return '未排期';
      const ts = new Date(iso).getTime();
      if (isNaN(ts)) return '未排期';
      const days = Math.round((ts - Date.now()) / 86400000);
      return days <= 0 ? '今天到期' : days + ' 天后';
    }
    /* 汇总取数的耗时留痕：一片 8 MiB，慢在哪一段要能从控制台看出来 */
    function logDigest(msg) {
      try {
        if (typeof console !== 'undefined' && console.info) console.info('[mlp-digest] ' + msg);
      } catch {
        /* 没有控制台：留痕静默跳过 */
      }
    }

    /* ── 汇总页：筛选常量与 srcdoc 注入 ── */
    const DIGEST_SCOPE = [
      { id: 'all', label: '全部题目' },
      { id: 'wrongbook', label: '只看错题' },
    ];
    const DIGEST_DIFFICULTY = [
      { id: '', label: '全部难度' },
      ...DIFFICULTY.map((id) => ({ id, label: DIFFICULTY_LABEL[id] })),
    ];
    const DIGEST_FILTER_EMPTY = { lecture: '', difficulty: '', scope: 'all' };

    /* 主题档归一：仅 dark/light 合法；空串/非法值先回退已存偏好，再回落默认 light，
     * 不把空串直接压成 light 覆盖正文引导脚本结果。
     * 已存偏好也缺失时读宿主暗色标记 body[data-ds-dark-theme]（DSH 暗色开关）作初值，
     * 暗色宿主首开面板即跟随，不必手动点一次明暗钮；无宿主文档（Node 测试）时回落 light。 */
    function resolveTheme(theme) {
      if (theme === 'dark' || theme === 'light') return theme;
      const saved = readLS(LS.theme, '');
      if (saved === 'dark' || saved === 'light') return saved;
      if (
        typeof document !== 'undefined' &&
        document.body &&
        typeof document.body.hasAttribute === 'function' &&
        document.body.hasAttribute('data-ds-dark-theme')
      )
        return 'dark';
      return 'light';
    }

    /* 根节点风格/明暗序列化单点：包 id 与主题档归一，供 DOM 写入与 HTML 注入脚本共用 */
    function rootThemeState(pack, theme) {
      const packId = pack === 'host' ? 'host' : 'lecture-paper';
      const themeId = resolveTheme(theme);
      return { packId, themeId, dark: themeId === 'dark' };
    }

    /* 宿主令牌清单从 reading-core 的占位镜像投影；面板在宿主文档取计算值，只通过桥发送给 iframe。 */
    const HOST_TOKEN_NAMES = [
      '--dsw-alias-bg-base',
      '--dsw-alias-bg-layer-1',
      '--dsw-alias-bg-layer-2',
      '--dsw-alias-border-l1',
      '--dsw-alias-border-l2',
      '--dsw-alias-border-l3',
      '--dsw-alias-brand-primary',
      '--dsw-alias-interactive-bg-active',
      '--dsw-alias-interactive-bg-hover',
      '--dsw-alias-label-caption',
      '--dsw-alias-label-primary',
      '--dsw-alias-label-secondary',
      '--dsw-alias-label-tertiary',
      '--dsw-alias-link',
      '--dsw-alias-markdown-code-block',
      '--dsw-alias-state-business-primary',
      '--dsw-alias-state-error-primary',
      '--dsw-alias-state-success-primary',
      '--dsw-alias-state-warn-primary',
      '--dsw-alias-state-warn-secondary',
    ];
    function readHostTokens() {
      if (typeof document === 'undefined' || !document.documentElement || typeof getComputedStyle !== 'function')
        return {};
      const cs = getComputedStyle(document.documentElement);
      const out = {};
      HOST_TOKEN_NAMES.forEach((name) => {
        const v = cs && typeof cs.getPropertyValue === 'function' ? cs.getPropertyValue(name) : '';
        if (v && v.trim()) out[name] = v.trim();
      });
      return out;
    }
    function syncFrameHostTokens(bridge) {
      if (!bridge || typeof bridge.send !== 'function') return false;
      bridge.send('host-tokens', { tokens: readHostTokens() });
      return true;
    }

    /* 滚动恢复接缝仍保留同名纯函数（__mlpTest 只增不减）：入参改桥，经 frame.scroll 发送。 */
    function restoreDigestScroll(bridge, ratio) {
      const value = Number(ratio);
      if (!bridge || typeof bridge.request !== 'function' || !(value > 0)) return Promise.resolve(false);
      return bridge
        .request('frame', { action: 'scroll', scrollRatio: value }, 1200)
        .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
        .catch(() => false);
    }

    /* 根属性明暗写入单源镜像（TK-60 / E15 子集）：与 src/shared/constants.mjs ROOT_THEME_WRITER 逐字一致。
     * client 闭包无构建注入面，留这份镜像供汇总首帧封条脚本共用（封条直接拼 writeRootTheme.toString()，
     * 两条路同一份代码），一致性由 tests/styles g5 门禁锁相等。须保持单行紧凑形状，toString() 才与共享常量逐字相等。 */
    // prettier-ignore
    const writeRootTheme = function(r,d){r.setAttribute("data-mlp-theme",d?"dark":"light");r.setAttribute("data-theme",d?"dark":"light");if(d){r.setAttribute("data-ds-dark-theme","");}else{r.removeAttribute("data-ds-dark-theme");}};

    /* 桥脚本由构建期投影进 client，供正文与汇总容器共用。 */
    const MLP_BRIDGE_SCRIPT = `(function () {
'use strict';
var CHANNEL = 'mlp-bridge';
var VERSION = 1;
var meta = window.__MLP__ || { blocks: [] };
var main = document.getElementById('mlp-main') || document.querySelector('main');
var standalone = window.parent === window;
var digest = !!meta.digest;
var anchorOf = {};
(meta.blocks || []).forEach(function (b) {
anchorOf[b.id] = b.anchor;
});
var BRIDGE_CONTRACT = {"channel":"mlp-bridge","version":1,"messages":[{"type":"ready","dir":"to-panel","payload":["pack?","lectureNumber","title","blocks","capabilities"],"capability":null},{"type":"theme-sync","dir":"to-frame","payload":["theme"],"capability":"theme"},{"type":"pack-sync","dir":"to-frame","payload":["pack"],"capability":"pack"},{"type":"search","dir":"to-frame","payload":["query","caseSensitive?","limit?"],"capability":"search"},{"type":"mark","dir":"to-frame","payload":["action","mark?","markId?"],"capability":"mark"},{"type":"jump","dir":"to-frame","payload":["blockId?","anchor?","behavior?"],"capability":"jump"},{"type":"reply","dir":"bidirectional","payload":["ok","error?","hits?","total?","found?","blockId?","applied?","pack?"],"capability":null},{"type":"progress","dir":"to-panel","payload":["blockId","anchor","scrollRatio"],"capability":"progress"},{"type":"wrongbook-add","dir":"to-panel","payload":["blockId","label?","difficulty?"],"capability":null},{"type":"mark-add","dir":"to-panel","payload":["color?","markId?"],"capability":null},{"type":"mark-remove","dir":"to-panel","payload":["markId"],"capability":null},{"type":"pack-changed","dir":"to-panel","payload":["pack"],"capability":null},{"type":"select","dir":"to-frame","payload":["blockId","quote","prefix?","suffix?"],"capability":"select"},{"type":"viewport","dir":"to-panel","payload":["visibleBlocks","scrollRatio"],"capability":"viewport"},{"type":"host-tokens","dir":"to-frame","payload":["tokens"],"capability":"hostTokens"},{"type":"selection","dir":"to-panel","payload":["blockId","quote","prefix","suffix","anchor?"],"capability":"selection"},{"type":"frame","dir":"to-frame","payload":["action","html?","scrollRatio?"],"capability":"frame"},{"type":"digest-open","dir":"to-panel","payload":["lecture","blockId","anchor"],"capability":"digest"},{"type":"panel-event","dir":"to-panel","payload":["name"],"capability":"panelEvents"}]};
var CAPABILITIES = BRIDGE_CONTRACT.messages
.filter(function (m) {
return m.capability;
})
.map(function (m) {
return m.capability;
});
window.__MLP_BRIDGE_CONTRACT__ = BRIDGE_CONTRACT;
function post(type, payload, id) {
if (standalone) return;
var msg = { channel: CHANNEL, version: VERSION, type: type, payload: payload || {} };
if (id) msg.id = id;
window.parent.postMessage(msg, '*');
}
function reply(source, id, payload) {
source.postMessage({ channel: CHANNEL, version: VERSION, type: 'reply', id: id, payload: payload }, '*');
}
var topCache = typeof WeakMap === 'function' ? new WeakMap() : null;
var topCacheValid = true;
function invalidateTopCache() {
topCacheValid = false;
}
function layoutTop(node) {
if (!topCacheValid) {
topCache = topCache ? new WeakMap() : null;
topCacheValid = true;
}
if (topCache) {
var cached = topCache.get(node);
if (cached !== undefined) return cached;
}
var y = 0,
n = node;
while (n) {
y += n.offsetTop;
n = n.offsetParent;
}
if (topCache) topCache.set(node, y);
return y;
}
function jumpTo(target) {
var el = main.querySelector('[data-block-id="' + target + '"]') || document.getElementById(target);
if (!el) return false;
var core = window.MLP && window.MLP.core;
if (!core || typeof core.jumpTo !== 'function') return false;
core.jumpTo(el);
return true;
}
var PLAINTEXT_SKIP_SELECTOR = '.katex, script, style, .mlp-fig-frame';
function textNodes(root, skipMarks) {
var out = [];
var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
acceptNode: function (node) {
if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
var p = node.parentElement;
if (!p) return NodeFilter.FILTER_REJECT;
if (p.closest(PLAINTEXT_SKIP_SELECTOR + (skipMarks ? ', mark.mlp-hit' : ''))) return NodeFilter.FILTER_REJECT;
return NodeFilter.FILTER_ACCEPT;
},
});
while (walker.nextNode()) out.push(walker.currentNode);
return out;
}
function clearHighlights() {
var marks = main.querySelectorAll('mark.mlp-hit');
Array.prototype.forEach.call(marks, function (m) {
var parent = m.parentNode;
parent.replaceChild(document.createTextNode(m.textContent), m);
parent.normalize();
});
}
function search(payload) {
clearHighlights();
var query = payload.query || '';
if (!query) return { ok: true, hits: [], total: 0 };
var cs = !!payload.caseSensitive;
var q = cs ? query : query.toLowerCase();
var hits = {};
var nodes = textNodes(main, true);
nodes.forEach(function (node) {
var text = node.nodeValue;
var hay = cs ? text : text.toLowerCase();
var idx = hay.indexOf(q);
if (idx < 0) return;
var frag = document.createDocumentFragment();
var last = 0,
count = 0;
while (idx >= 0) {
frag.appendChild(document.createTextNode(text.slice(last, idx)));
var mark = document.createElement('mark');
mark.className = 'mlp-hit';
mark.textContent = text.slice(idx, idx + q.length);
frag.appendChild(mark);
last = idx + q.length;
count++;
idx = hay.indexOf(q, last);
}
frag.appendChild(document.createTextNode(text.slice(last)));
var blockEl = node.parentElement.closest('[data-block-id]');
if (blockEl) {
var bid = blockEl.getAttribute('data-block-id');
hits[bid] = (hits[bid] || 0) + count;
}
node.parentNode.replaceChild(frag, node);
});
var list = Object.keys(hits).map(function (bid) {
return { blockId: bid, anchor: anchorOf[bid] || bid, count: hits[bid] };
});
if (payload.limit) list = list.slice(0, payload.limit);
return { ok: true, hits: list, total: list.length };
}
function contextScore(full, idx, quote, prefix, suffix) {
var score = 0;
var back = prefix ? Math.min(prefix.length, idx) : 0;
for (var i = 1; i <= back; i += 1) {
if (full.charAt(idx - i) !== prefix.charAt(prefix.length - i)) break;
score += 1;
}
var tail = idx + quote.length;
var ahead = suffix ? Math.min(suffix.length, full.length - tail) : 0;
for (var k = 0; k < ahead; k += 1) {
if (full.charAt(tail + k) !== suffix.charAt(k)) break;
score += 1;
}
return score;
}
function locateQuote(full, quote, prefix, suffix) {
if (!full || !quote) return -1;
var first = full.indexOf(quote);
if (first < 0) return -1;
if (!prefix && !suffix) return first;
var best = first;
var bestScore = contextScore(full, first, quote, prefix, suffix);
var from = first + 1;
while (from < full.length) {
var idx = full.indexOf(quote, from);
if (idx < 0) break;
var score = contextScore(full, idx, quote, prefix, suffix);
if (score > bestScore) {
best = idx;
bestScore = score;
}
from = idx + 1;
}
return best;
}
function selectQuote(payload) {
var blockEl = main.querySelector('[data-block-id="' + payload.blockId + '"]');
if (!blockEl || !payload.quote) return { ok: false, applied: false, blockId: payload.blockId };
var nodes = textNodes(blockEl, false);
var offsets = [];
var full = '';
nodes.forEach(function (node) {
offsets.push(full.length);
full += node.nodeValue;
});
var idx = locateQuote(full, payload.quote, payload.prefix || '', payload.suffix || '');
if (idx < 0) return { ok: false, applied: false, blockId: payload.blockId };
var end = idx + payload.quote.length;
var range = document.createRange();
var started = false;
for (var i = 0; i < nodes.length; i += 1) {
var start = offsets[i];
var nodeEnd = start + nodes[i].nodeValue.length;
if (!started && idx >= start && idx <= nodeEnd) {
range.setStart(nodes[i], idx - start);
started = true;
}
if (started && end >= start && end <= nodeEnd) {
range.setEnd(nodes[i], end - start);
break;
}
}
if (!started) return { ok: false, applied: false, blockId: payload.blockId };
var selection = window.getSelection();
selection.removeAllRanges();
selection.addRange(range);
return { ok: true, applied: true, blockId: payload.blockId };
}
function wrapSegment(node, start, end, markId, color) {
var mid = node.splitText(start);
mid.splitText(end - start);
var mark = document.createElement('mark');
mark.className = 'mlp-mark';
mark.setAttribute('data-mark-id', markId);
if (color) mark.setAttribute('data-color', color);
mid.parentNode.replaceChild(mark, mid);
mark.appendChild(mid);
}
function addMark(mark) {
var blockEl = main.querySelector('[data-block-id="' + mark.blockId + '"]');
if (!blockEl || !mark.quote) return false;
var nodes = textNodes(blockEl, false);
var offsets = [];
var full = '';
nodes.forEach(function (n) {
offsets.push(full.length);
full += n.nodeValue;
});
var idx = locateQuote(full, mark.quote, mark.prefix || '', mark.suffix || '');
if (idx < 0) return false;
var end = idx + mark.quote.length;
for (var i = nodes.length - 1; i >= 0; i--) {
var start = offsets[i];
var nodeEnd = start + nodes[i].nodeValue.length;
if (nodeEnd <= idx || start >= end) continue;
var s = Math.max(idx, start) - start;
var e = Math.min(end, nodeEnd) - start;
wrapSegment(nodes[i], s, e, mark.id, mark.color);
}
return true;
}
function removeMark(markId) {
var marks = main.querySelectorAll('mark.mlp-mark[data-mark-id="' + markId + '"]');
Array.prototype.forEach.call(marks, function (m) {
var parent = m.parentNode;
parent.replaceChild(document.createTextNode(m.textContent), m);
parent.normalize();
});
return marks.length > 0;
}
function clearMarks() {
var marks = main.querySelectorAll('mark.mlp-mark');
Array.prototype.forEach.call(marks, function (m) {
var parent = m.parentNode;
parent.replaceChild(document.createTextNode(m.textContent), m);
parent.normalize();
});
return true;
}
function applyTheme(theme) {
var core = window.MLP && window.MLP.core;
if (!core || typeof core.applyDark !== 'function') return false;
core.applyDark(theme === 'dark');
return true;
}
function syncHostTokens(tokens) {
var core = window.MLP && window.MLP.core;
if (core && typeof core.syncHostTokens === 'function') return core.syncHostTokens(tokens);
return false;
}
function applyPack(pack) {
var core = window.MLP && window.MLP.core;
if (!core || typeof core.applyPack !== 'function') return { ok: false, pack: pack };
return { ok: core.applyPack(pack), pack: pack };
}
var selectionFrame = 0;
var selectionFrameFull = false;
function selectionSnapshot(full) {
if (typeof window.getSelection !== 'function') return;
var sel = window.getSelection();
if (!sel || !sel.rangeCount || sel.isCollapsed) return;
var range = sel.getRangeAt(0);
var quote = String(range.toString() || '');
if (!quote.trim()) return;
var startNode = range.startContainer;
var startEl = startNode && startNode.nodeType === 1 ? startNode : startNode && startNode.parentElement;
var blockEl = startEl && typeof startEl.closest === 'function' ? startEl.closest('[data-block-id]') : null;
if (!blockEl) return;
var blockId = blockEl.getAttribute('data-block-id') || '';
if (!blockId) return;
var prefix = '';
var suffix = '';
if (full && blockEl.ownerDocument && typeof blockEl.ownerDocument.createRange === 'function') {
var doc = blockEl.ownerDocument;
try {
var before = doc.createRange();
before.selectNodeContents(blockEl);
before.setEnd(range.startContainer, range.startOffset);
prefix = String(before.toString() || '').slice(-32);
var after = doc.createRange();
after.selectNodeContents(blockEl);
after.setStart(range.endContainer, range.endOffset);
suffix = String(after.toString() || '').slice(0, 32);
} catch (e) {
prefix = '';
suffix = '';
}
}
post('selection', { blockId: blockId, anchor: blockEl.id || '', quote: quote, prefix: prefix, suffix: suffix });
}
function scheduleSelection(full) {
if (typeof requestAnimationFrame !== 'function') {
selectionSnapshot(!!full);
return;
}
selectionFrameFull = selectionFrameFull || !!full;
if (selectionFrame) return;
selectionFrame = requestAnimationFrame(function () {
selectionFrame = 0;
var wanted = selectionFrameFull;
selectionFrameFull = false;
selectionSnapshot(wanted);
});
}
function appendSections(html) {
if (!main || typeof main.appendChild !== 'function' || typeof document.importNode !== 'function') return false;
if (typeof DOMParser !== 'function' || !html) return false;
try {
var parsed = new DOMParser().parseFromString('<main>' + String(html) + '</main>', 'text/html');
var source = parsed.querySelector('main');
if (!source || !source.firstChild) return false;
var frag = document.createDocumentFragment();
while (source.firstChild) frag.appendChild(document.importNode(source.firstChild, true));
main.appendChild(frag);
return true;
} catch (e) {
return false;
}
}
function refreshReading() {
if (!main || typeof main.querySelectorAll !== 'function' || typeof document.createElement !== 'function')
return false;
var scripts = main.querySelectorAll('script');
var core = null;
Array.prototype.forEach.call(scripts, function (node) {
if (core) return;
var text = (node && node.textContent) || '';
if (text.indexOf('MLP.core') !== -1 && text.indexOf('applyDark') !== -1) core = node;
});
if (!core || !core.parentNode) return false;
var bound = document.querySelectorAll(
'.mlp-toc-item[href^="#"], .sidebar a[href^="#"],' +
' details.mlp-answer > summary, details.answer > summary,' +
' #mlp-theme-toggle, #mlp-pack-toggle, #mlp-back-to-top',
);
Array.prototype.forEach.call(bound, function (node) {
if (node && node.parentNode && typeof node.cloneNode === 'function') {
node.parentNode.replaceChild(node.cloneNode(true), node);
}
});
var fresh = document.createElement('script');
fresh.textContent = core.textContent;
core.parentNode.replaceChild(fresh, core);
return true;
}
function scrollToFrame(ratio) {
var core = window.MLP && window.MLP.core;
return !!(core && typeof core.scrollToRatio === 'function' && core.scrollToRatio(ratio));
}
function reportViewport() {
if (standalone || !main) return;
var height = window.innerHeight || 1;
var visibleBlocks = [];
var blocks = main.querySelectorAll('[data-block-id]');
Array.prototype.forEach.call(blocks, function (block) {
var rect = block.getBoundingClientRect();
if (rect.bottom < 0 || rect.top > height) return;
visibleBlocks.push({
blockId: block.getAttribute('data-block-id'),
anchor: block.id || '',
topRatio: Math.round((rect.top / height) * 10000) / 10000,
});
});
var ratio = window.MLP && window.MLP.core && window.MLP.core.scrollRatio ? window.MLP.core.scrollRatio() : 0;
post('viewport', { visibleBlocks: visibleBlocks, scrollRatio: Math.round(ratio * 10000) / 10000 });
}
var progressTimer = null;
function reportProgress() {
if (standalone || !main) return;
var blocks = main.querySelectorAll('[data-block-id]');
if (!blocks.length) return;
var line = window.scrollY + window.innerHeight * 0.3;
var current = blocks[0];
for (var i = 0; i < blocks.length; i++) {
if (layoutTop(blocks[i]) <= line) current = blocks[i];
else break;
}
var ratio = window.MLP && window.MLP.core && window.MLP.core.scrollRatio ? window.MLP.core.scrollRatio() : 0;
post('progress', {
blockId: current.getAttribute('data-block-id'),
anchor: current.id,
scrollRatio: Math.round(ratio * 10000) / 10000,
});
reportViewport();
}
function boot() {
if (standalone) {
document.documentElement.setAttribute('data-mlp-standalone', '');
return;
}
window.addEventListener('message', function (ev) {
if (ev.source !== window.parent) return;
var d = ev.data;
if (!d || d.channel !== CHANNEL || d.version !== VERSION) return;
var p = d.payload || {};
var result;
switch (d.type) {
case 'theme-sync':
result = { ok: applyTheme(p.theme) };
break;
case 'host-tokens':
result = { ok: syncHostTokens(p.tokens) };
break;
case 'pack-sync':
result = applyPack(p.pack);
break;
case 'search':
result = search(p);
break;
case 'mark':
if (p.action === 'add') result = { ok: true, applied: addMark(p.mark || {}) };
else if (p.action === 'remove') result = { ok: true, applied: removeMark(p.markId) };
else if (p.action === 'clear') result = { ok: true, applied: clearMarks() };
else result = { ok: false, error: 'unknown mark action' };
break;
case 'jump':
var target = p.blockId || p.anchor;
var found = jumpTo(target);
result = { ok: found, found: found, blockId: found ? p.blockId || target : undefined };
break;
case 'select':
result = selectQuote(p);
break;
case 'frame':
if (p.action === 'append') {
var appended = appendSections(p.html);
result = { ok: appended, applied: appended };
} else if (p.action === 'refresh') {
var refreshed = refreshReading();
result = { ok: refreshed, applied: refreshed };
} else if (p.action === 'scroll') {
var scrolled = scrollToFrame(p.scrollRatio);
result = { ok: scrolled, applied: scrolled };
} else {
result = { ok: false, error: 'unknown frame action' };
}
break;
default:
result = { ok: false, error: 'unknown type ' + d.type };
}
if (d.id) reply(ev.source, d.id, result);
});
window.addEventListener(
'scroll',
function () {
clearTimeout(progressTimer);
progressTimer = setTimeout(reportProgress, 300);
},
{ passive: true },
);
window.addEventListener('resize', invalidateTopCache, { passive: true });
window.addEventListener('load', invalidateTopCache, { passive: true });
document.addEventListener('mlp:pack', function (ev) {
var pack = ev && ev.detail && ev.detail.pack;
if (pack) post('pack-changed', { pack: pack });
});
document.addEventListener('selectionchange', function () {
scheduleSelection(false);
});
document.addEventListener('mouseup', function () {
scheduleSelection(true);
});
document.addEventListener('keyup', function () {
scheduleSelection(true);
});
document.addEventListener(
'click',
function (ev) {
var t = ev.target;
if (!t || typeof t.closest !== 'function') return;
if (digest) {
var item = t.closest('[data-lecture][data-block]');
if (item) {
ev.preventDefault();
post('digest-open', {
lecture: item.getAttribute('data-lecture') || '',
blockId: item.getAttribute('data-block') || '',
anchor: item.getAttribute('data-anchor') || '',
});
return;
}
}
if (!t.closest('summary, a, button, label, input, select, textarea, [data-mlp-mk-bar], [data-mlp-tip]')) {
post('panel-event', { name: 'pointerdown' });
}
},
true,
);
document.addEventListener('keydown', function (ev) {
if (ev && ev.key === 'Escape') post('panel-event', { name: 'escape' });
});
post('ready', {
pack:
window.MLP && window.MLP.core && window.MLP.core.readPack
? window.MLP.core.readPack()
: document.documentElement.getAttribute('data-mlp-pack'),
lectureNumber: meta.lectureNumber,
title: meta.title,
blocks: (meta.blocks || []).map(function (b) {
return { id: b.id, anchor: b.anchor, type: b.type, label: b.label || '' };
}),
capabilities: CAPABILITIES,
});
reportProgress();
}
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', boot);
} else {
boot();
}
})();`;
    const EMBED_ROOT_TAG = /<html\b([^>]*)>/i;
    const EMBED_BODY_TAG = /<body\b([^>]*)>/i;
    /* 汇总 srcdoc 的注入合成一遍整串拼接，一次做完三件事：
     * 1) <html> 上写嵌入标记与面板当前的风格、明暗（属性名见 applyDigestTheme）；
     * 2) </head> 前插隐藏样式（与 readerDocument 同一段：隐藏文档自带的侧栏与两枚浮动开关，
     *    正文行宽收回 53rem，与面板正文一致）；
     * 3) 同一位置压首帧主题封条 —— 文档自带的主题引导脚本会按 localStorage / 系统偏好改写
     *    这三个属性，所以紧跟一段同值脚本，首帧就是面板的明暗，不会先闪一下系统色。
     * 两次注入都只拷一遍整串：先把两个注入点定位出来（<html> 在文档开头，</head> 在 head 末尾，
     * 都不必扫全篇），再一次拼成结果；两枚印记都在时只改写根属性，重复调用结果逐字相同。 */
    function digestDocument(html, pack, theme) {
      const src = String(html || '');
      if (!src) return src;
      const { packId, themeId, dark } = rootThemeState(pack, theme);
      /* 两处注入都落在 head 里：印记判重只看 head 这一段（几百 KB 的切片），不扫全篇 */
      const headEnd = src.indexOf('</head>');
      const headText = headEnd === -1 ? src : src.slice(0, headEnd);
      /* 判重要带上 ="1"：data-mlp-embed 是 data-mlp-embedded 的前缀，裸前缀会误判 */
      const inject =
        (headText.indexOf('data-mlp-embed="1"') === -1 ? EMBED_CSS : '') +
        (headText.indexOf('data-mlp-digest="1"') === -1
          ? '<script data-mlp-digest="1">(function(){var r=document.documentElement;' +
            'r.setAttribute("data-mlp-pack","' +
            packId +
            '");' +
            '(' +
            writeRootTheme.toString() +
            ')(r,' +
            dark +
            ');' +
            '})();</script>'
          : '');
      /* 注入点：有 </head> 就插在它前面；没有（碎片文档）就退到 <body …> 之后，与 readerDocument 同序 */
      let injectAt = -1;
      if (inject) {
        if (headEnd !== -1) injectAt = headEnd;
        else {
          const bodyTag = src.match(EMBED_BODY_TAG);
          if (bodyTag) injectAt = bodyTag.index + bodyTag[0].length;
        }
      }
      const rootTag = src.match(EMBED_ROOT_TAG);
      const pieces = [];
      let cursor = 0;
      if (rootTag) {
        /* 根属性重写：先剥掉旧的面板风格/明暗再按当前值写一份，重复调用逐字相同 */
        const cleaned = String(rootTag[1] || '')
          .replace(/\sdata-mlp-pack\s*=\s*"[^"]*"/gi, '')
          .replace(/\sdata-mlp-theme\s*=\s*"[^"]*"/gi, '');
        const embed = cleaned.indexOf('data-mlp-embedded="1"') === -1 ? ' data-mlp-embedded="1"' : '';
        pieces.push(
          src.slice(0, rootTag.index),
          '<html' + cleaned + embed + ' data-mlp-pack="' + packId + '" data-mlp-theme="' + themeId + '">',
        );
        cursor = rootTag.index + rootTag[0].length;
      }
      if (injectAt >= cursor) {
        pieces.push(src.slice(cursor, injectAt), inject);
        cursor = injectAt;
      }
      /* 汇总也加载同一桥脚本：分片追加、题目回跳、主题/令牌与滚动恢复都经消息完成。 */
      const bridgeInject =
        src.indexOf('data-mlp-digest-bridge="1"') === -1
          ? '<script data-mlp-digest-bridge="1">window.__MLP__={lectureNumber:1,title:"题目汇总",blocks:[],digest:1};' +
            MLP_BRIDGE_SCRIPT +
            '</script>'
          : '';
      const bodyEnd = src.indexOf('</body>');
      if (bridgeInject) {
        if (bodyEnd < cursor) {
          pieces.push(src.slice(cursor), bridgeInject);
          return pieces.join('');
        }
        pieces.push(src.slice(cursor, bodyEnd), bridgeInject);
        cursor = bodyEnd;
      }
      pieces.push(src.slice(cursor));
      return pieces.join('');
    }

    /* 汇总文档的规模预算（TK-30 / D9-#2，裁决 D9 契约）：把字节数折算成 DOM 节点数与页数，
     * 供汇总层判「要不要分页 / 虚拟滚动」。估算口径按本仓库实测校准：全量汇总 15,439,951 B
     * 对 338,480 个 DOM 节点，约 45.6 B/节点；题块另有固定骨架（article / 题号 / 难度 / 题干 /
     * 答案折叠），所以题目数给节点下限，避免「题多字少」的筛选被字节估算低估。 */
    const DIGEST_BYTES_PER_NODE = 45.6;
    const DIGEST_NODES_PER_ITEM = 18;
    /* 单页节点预算 5 万：实测 338k 节点的直开 DCL 933–1356 ms，切页后每页约 1/7 的解析量 */
    const DIGEST_NODE_BUDGET = 50000;
    function digestScaleBudget(input) {
      const bytes = Math.max(0, Number(input && input.bytes) || 0);
      const items = Math.max(0, Number(input && input.items) || 0);
      const estNodes = Math.max(Math.round(bytes / DIGEST_BYTES_PER_NODE), Math.round(items * DIGEST_NODES_PER_ITEM));
      const pages = Math.max(1, Math.ceil(estNodes / DIGEST_NODE_BUDGET));
      return {
        bytes,
        estNodes,
        nodeBudget: DIGEST_NODE_BUDGET,
        overBudget: estNodes > DIGEST_NODE_BUDGET,
        pages,
      };
    }

    /* 汇总首屏文档：分片响应的首片自带文档头（到 <main> 开标签），tail 带 </main>
     * 与阅读脚本，两段拼起来就是一份完整文档 —— 首屏只解析这一次。 */
    function digestFirstScreen(first) {
      return String((first && first.html) || '') + String((first && first.tail) || '');
    }

    /* 续片去掉随片的尾段：首屏文档已经带过 tail，追加时只取 section 片段，免得重复插 </main> 与脚本。 */
    function digestChunkSections(piece) {
      const html = String((piece && piece.html) || '');
      const tail = String((piece && piece.tail) || '');
      if (!tail || html.length < tail.length) return html;
      return html.slice(html.length - tail.length) === tail ? html.slice(0, html.length - tail.length) : html;
    }

    /* 汇总续片与阅读脚本重跑都经桥到 iframe 本页执行（task-18）。
     * append 是带 id 请求：回包 ok+applied 才算落地，失败由调用方回退整篇重建。
     * refresh 保持原重跑语义：绑定节点换克隆后再换同文本脚本节点。 */
    function appendDigestSections(bridge, html) {
      const text = String(html || '');
      if (!text) return Promise.resolve(true);
      if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
      return bridge
        .request('frame', { action: 'append', html: text }, 6000)
        .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
        .catch(() => false);
    }

    function reinitDigestReading(bridge) {
      if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
      return bridge
        .request('frame', { action: 'refresh' }, 6000)
        .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
        .catch(() => false);
    }

    /* 汇总侧栏目录：不再读 iframe DOM，直接解析已收集的完整 HTML 字符串（DOMParser 在面板文档）。
     * 首屏与续片追加完各抽一次，走同一个函数，两处结构不会漂移。 */
    function digestTocGroupsOf(doc) {
      if (!doc) return [];
      const sections = Array.prototype.slice.call(doc.querySelectorAll('section.mlp-digest-lecture'));
      return sections.map((section) => {
        const h2 = section.querySelector('h2');
        const title = ((h2 || section).textContent || '').replace(/\s+/g, ' ').trim();
        const items = Array.prototype.slice.call(section.querySelectorAll('article.mlp-digest-item')).map((art) => {
          const labelEl = art.querySelector('.mlp-ex-title') || art.querySelector('.ex-title');
          const label = ((labelEl && labelEl.textContent) || art.getAttribute('data-block') || '').trim();
          return { id: art.id || '', label };
        });
        return { id: section.id || '', title, items };
      });
    }

    /* 侧栏三处筛选（汇总 / 例题 / 错题）：都存一个 JSON 键，坏值一律当「全部」。
     * 三类筛选共用这一条读路径 + 下面那个写路径 hook，新增一类筛选不必再猜照哪份抄。 */
    function readJsonFilter(key, fallback, normalize) {
      const raw = readLS(key, '');
      if (!raw) return Object.assign({}, fallback);
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return Object.assign({}, fallback);
        return normalize(parsed);
      } catch {
        /* 存下来的筛选取值损坏：按缺省筛选继续 */
        return Object.assign({}, fallback);
      }
    }

    /* 筛选的写路径。patch 合并后落盘同一个键，返回 [value, update]，
     * 与 readJsonFilter 成对——读归一、写合并，三处筛选一模一样。 */
    function usePersistedFilter(lsKey, fallback, normalize) {
      const [value, setValue] = useState(() => readJsonFilter(lsKey, fallback, normalize));
      const update = useCallback(
        (patch) => {
          setValue((prev) => {
            const next = Object.assign({}, prev, patch);
            writeLS(lsKey, JSON.stringify(next));
            return next;
          });
        },
        [lsKey],
      );
      return [value, update];
    }

    const EXAMPLE_FILTER_EMPTY = { lecture: '', difficulty: '' };
    const WRONGBOOK_FILTER_EMPTY = { lecture: '', difficulty: '', mastered: '' };

    function normalizeExampleFilter(parsed) {
      return {
        lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
        difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
      };
    }

    function normalizeWrongbookFilter(parsed) {
      return {
        lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
        difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
        mastered: ['yes', 'no'].indexOf(parsed.mastered) >= 0 ? parsed.mastered : '',
      };
    }

    function normalizeDigestFilter(parsed) {
      return {
        lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
        difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
        scope: parsed.scope === 'wrongbook' ? 'wrongbook' : 'all',
      };
    }
    /* 三类筛选的读入口就是 readJsonFilter（由 usePersistedFilter 调用），不再各留一个
     * readXxxFilterLs 包装：留着没人调用的包装属死代码，lint 门禁也会记成新增警告。 */

    /* 复习排期：stage 越大间隔越长；答错回到 0 并记一次遗忘 */
    function scheduleNext(review, correct) {
      const base = review && typeof review === 'object' ? review : {};
      const stage = Math.max(0, Number(base.stage) || 0);
      const lapses = Math.max(0, Number(base.lapses) || 0);
      const nextStage = correct ? Math.min(REVIEW_DAYS.length - 1, stage + 1) : 0;
      const days = REVIEW_DAYS[correct ? nextStage : 0] || 1;
      return {
        stage: nextStage,
        dueAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
        lastReviewedAt: nowIso(),
        lapses: correct ? lapses : lapses + 1,
      };
    }

    /* 掌握态转移：答错清零 mastered 并回退排期；答对推进 stage，到末级置位 mastered。 */
    function gradeEntry(entry, correct) {
      const review = scheduleNext(entry && entry.review, correct);
      const prevMastered = !!(entry && entry.mastered);
      const mastered = correct ? (review.stage >= REVIEW_DAYS.length - 1 ? true : prevMastered) : false;
      return { review, mastered };
    }

    /* 撤销恢复条目白名单（与 host store.mjs `_validateEntry` 允许字段对齐）：
     * 恢复写回前剥离状态对象可能携带的额外键，避免 host 条目校验拒绝导致撤销静默失效。 */
    const RESTORE_ALLOWED = {
      bookmarks: ['id', 'lecture', 'blockId', 'anchor', 'title', 'note', 'createdAt'],
      marks: ['id', 'lecture', 'blockId', 'quote', 'prefix', 'suffix', 'color', 'note', 'createdAt'],
    };
    function normalizeRestoredEntry(kind, entry) {
      if (!entry || typeof entry !== 'object') return null;
      const sidecarKind = kind === 'mark' ? 'marks' : 'bookmarks';
      const allowed = RESTORE_ALLOWED[sidecarKind] || [];
      const out = {};
      for (const key of allowed) if (entry[key] !== undefined) out[key] = entry[key];
      return out.id ? out : null;
    }

    /* 取数序号守卫：自增序号，仅最新序号的响应允许落渲染。 */
    function createSeqGuard() {
      let current = 0;
      return {
        next() {
          current += 1;
          return current;
        },
        isLatest(seq) {
          return seq === current;
        },
      };
    }

    /* 汇总缓存字节预算：默认 32 MiB，与 host 侧 TK-25 口径统一（CONVENTIONS §5）。 */
    const DIGEST_CACHE_BUDGET = 32 * 1024 * 1024;

    /* UTF-8 字节长度：浏览器有 TextEncoder 直接用；否则按码点区间回退估算。 */
    function utf8ByteLength(str) {
      const text = String(str == null ? '' : str);
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
      let bytes = 0;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
      }
      return bytes;
    }

    function digestEntryBytes(entry) {
      /* 驻留记账直用 host 声明的 totalBytes（host 侧按 Buffer.byteLength 逐段累加，
       * 与本地组装 HTML 的 UTF-8 长度同口径）。原先每条都对整份 HTML 做一次 TextEncoder 编码，
       * 15.4 MiB 的汇总要为记账分配等量 Uint8Array 并整串遍历，与重建叠加在同一次交互里。
       * totalBytes 缺失（旧条目/桩回包）才回退本地编码，html 也没有才用声明 bytes。 */
      const total = Number(entry && entry.totalBytes);
      if (total > 0) return total;
      if (entry && entry.html) return utf8ByteLength(entry.html);
      return Number(entry && entry.bytes) > 0 ? Number(entry.bytes) : 0;
    }

    /* 超预算淘汰：按 FIFO 从最旧条目开始踢出，直到驻留总体积回到预算内；
     * 命中刷新由调用方 delete+set 把条目挪到队尾（LRU）。 */
    function evictDigestCache(cache, budget) {
      let total = 0;
      const sizes = new Map();
      for (const [key, entry] of cache) {
        const size = digestEntryBytes(entry);
        sizes.set(key, size);
        total += size;
      }
      while (total > budget && cache.size > 0) {
        const oldest = cache.keys().next().value;
        total -= sizes.get(oldest) || 0;
        cache.delete(oldest);
        sizes.delete(oldest);
      }
      return total;
    }

    /* 汇总筛选（三类筛选之一）不再单独走一条读路径：读经 readJsonFilter、写经 usePersistedFilter，
     * 归一逻辑见上面的 normalizeDigestFilter。 */

    /* 内容指纹：长度 + 首尾片段，用于判断缓存条目是否对应同一份正文，
     * 正文未变就不重复 DOMParser 全量重抽。TK-92 起也用来给 KaTeX 样式做共用键。 */
    function tocFingerprint(html) {
      const text = String(html || '');
      return text.length + ':' + text.slice(0, 64) + ':' + text.slice(-64);
    }

    /* 面板目录只用到 KaTeX 的字形度量与少量符号，字体由正文 iframe 自己解码。
     * 面板注入的这一份把 @font-face 整块剔除（woff2 data URI 占该样式约九成体积），
     * 15 讲再按指纹共用同一份字符串，不再各存一份、也不让面板文档多解析一份字体。
     * @font-face 块内无嵌套大括号，[^}]* 即可整块匹配。 */
    function katexPanelCss(css) {
      return String(css || '').replace(/@font-face\s*\{[^}]*\}/g, '');
    }

    /* 讲内目录的稳定结构标记：chrome 模板固定输出 <aside class="mlp-sidebar" aria-label="目录">，
     * 归一化前的旧模板用 <nav class="sidebar">。按开标签定位、同名标签配平找闭标签，切出的片段只有
     * 目录那几千字符（l1 实测 5549 / 3,927,982 字符，占 0.141%），正文再大也不进解析器。 */
    const TOC_ASIDE_OPEN =
      /<(aside|nav|div|section)\b[^>]*\bclass\s*=\s*"[^"]*\b(?:mlp-sidebar|sidebar)\b[^"]*"[^>]*>/i;

    function tocFragment(html) {
      const open = TOC_ASIDE_OPEN.exec(html);
      if (!open) return '';
      const start = open.index;
      const walk = new RegExp('<(/?)' + open[1].toLowerCase() + '\\b', 'gi');
      walk.lastIndex = start + open[0].length;
      let depth = 1;
      let hit;
      while ((hit = walk.exec(html))) {
        depth += hit[1] ? -1 : 1;
        if (depth === 0) return html.slice(start, html.indexOf('>', hit.index) + 1);
      }
      /* 缺闭标签时交给解析器在文档末尾自己补闭合，与整篇解析时的落点一致 */
      return html.slice(start);
    }

    /* KaTeX 样式块在 head 里、目录片段之外：按原文定位取回，不为此解析整篇文档。
     * <style> 是原始文本元素，切片与 DOM 的 textContent 逐字相同。 */
    function katexStyleText(html) {
      const walk = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
      let css = '';
      let hit;
      while ((hit = walk.exec(html))) {
        const text = hit[1];
        /* KaTeX 那一块自带 @font-face；风格包那一块没有，跳过可以少注入一百多 KB */
        if (text.indexOf('.katex') !== -1 && text.indexOf('@font-face') !== -1) css += text + '\n';
      }
      return css;
    }

    /* 从单文件 HTML 里抽讲内目录：.mlp-sidebar 的条目 + 一份 KaTeX 样式。
     * 面板内嵌后正文自己的目录被隐藏，这一份搬进侧栏，标签与没被隐藏时逐字一致
     * （公式已是构建期预渲染好的 KaTeX HTML，不必自己解析 $…$）。
     * 解析只吃切出来的目录片段，条目构造与净化落点与整篇解析时同一套。 */
    function extractToc(html) {
      const empty = { items: [], katexCss: '' };
      try {
        const src = String(html || '');
        const fragment = tocFragment(src);
        if (!fragment) return empty;
        const doc = new DOMParser().parseFromString(fragment, 'text/html');
        const aside = doc.querySelector('.mlp-sidebar, .sidebar');
        if (!aside) return empty;
        const items = [];
        aside.querySelectorAll('a[href^="#"]').forEach((a) => {
          const anchor = (a.getAttribute('href') || '').replace(/^#/, '');
          if (!anchor) return;
          const cls = a.getAttribute('class') || '';
          const clone = a.cloneNode(true);
          const badgeNode = clone.querySelector('.mlp-ch-no');
          const badge = badgeNode ? String(badgeNode.textContent || '').trim() : '';
          if (badgeNode) badgeNode.parentNode.removeChild(badgeNode);
          /* 目录不排自动序号：数字徽标（0/1/2…）与行首的「1. 」「2、」一并拆掉，
           * 只留 考/导/引/精/例 这类图标徽标；「例 1.1」的题号不是序号，不动 */
          const stripNo = (text) =>
            String(text || '')
              .replace(/^\s*\d{1,2}[.、．](?!\d)\s*/, '')
              .trim();
          items.push({
            anchor,
            level: /\bmlp-toc-l4\b/.test(cls) ? 4 : /\bmlp-toc-l2\b/.test(cls) ? 2 : 1,
            badge: /^\d+$/.test(badge) ? '' : badge,
            labelHtml: stripNo(sanitizeTocLabel(clone)),
            plain: stripNo(clone.textContent),
          });
        });
        return { items, katexCss: katexStyleText(src) };
      } catch (err) {
        /* 目录抽取失败会表现成一个空目录，用户看不出原因：留一条 warn 便于定位 */
        console.warn('[mlp] 讲内目录抽取失败：' + errText(err));
        return empty;
      }
    }

    /* ── 讲内目录标签白名单净化──
     * extractToc 从正文 HTML 克隆目录项后取 innerHTML 存进 labelHtml，渲染侧经
     * dangerouslySetInnerHTML 放进面板文档：带内联事件属性的标记（img onerror / svg onload）会以
     * DSH 页面为作用域执行，能读写宿主 localStorage、改面板 DOM。这里在抽取时按白名单重建一次：
     * 只留行内排版标签与 class/style（style 里 url()、expression()、javascript: 一律丢掉），
     * 危险标签连子树一起丢，其余未知标签拆壳只留文字。 */
    const TOC_LABEL_TAGS = ['span', 'b', 'i', 'em', 'strong', 'sup', 'sub', 'br', 'small', 'code'];
    const TOC_LABEL_DROP = [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'link',
      'meta',
      'template',
      'noscript',
      'img',
      'svg',
      'math',
      'video',
      'audio',
      'form',
      'input',
      'button',
      'select',
      'textarea',
      'canvas',
    ];

    function tocLabelAttrs(node) {
      const out = [];
      const list = node && node.attributes;
      if (!list) return out;
      const length = typeof list.length === 'number' ? list.length : 0;
      for (let i = 0; i < length; i += 1) {
        const item = list[i] || (typeof list.item === 'function' ? list.item(i) : null);
        if (item && item.name) {
          out.push({ name: String(item.name).toLowerCase(), value: String(item.value == null ? '' : item.value) });
        }
      }
      return out;
    }

    function tocLabelSafeStyle(value) {
      const text = String(value || '');
      if (/url\s*\(|expression\s*\(|javascript:|@import/i.test(text)) return '';
      return text.replace(/["<>]/g, '');
    }

    function escapeTocText(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function escapeTocAttr(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;');
    }

    function sanitizeTocLabel(node) {
      if (!node) return '';
      if (node.nodeType === 3) return escapeTocText(node.nodeValue);
      const kids = Array.prototype.map.call(node.childNodes || [], sanitizeTocLabel).join('');
      if (node.nodeType !== 1) return kids;
      const tag = String(node.tagName || '').toLowerCase();
      if (TOC_LABEL_DROP.indexOf(tag) >= 0) return '';
      if (TOC_LABEL_TAGS.indexOf(tag) < 0) return kids;
      const attrs = tocLabelAttrs(node)
        .map((attr) => {
          if (attr.name === 'class') return ' class="' + escapeTocAttr(attr.value) + '"';
          if (attr.name === 'style') {
            const style = tocLabelSafeStyle(attr.value);
            return style ? ' style="' + escapeTocAttr(style) + '"' : '';
          }
          return '';
        })
        .join('');
      if (tag === 'br') return '<br' + attrs + '>';
      return '<' + tag + attrs + '>' + kids + '</' + tag + '>';
    }

    /* 标记判重键 = 块 + 原文 + 两侧上下文。同一块里两处相同句子各有自己的 prefix/suffix，
     * 只按原文判重会把第二处判成重复，点第二次就提示「这段文字已经标记过了」。 */
    function markDedupeKey(entry) {
      const row = entry || {};
      return [row.blockId || '', row.quote || '', row.prefix || '', row.suffix || ''].join('\u0001');
    }

    /* 选区上下文（prefix/suffix）只此一份算法，读选区时算或加标记时补算都走它。
     * task-18 后该算法由 iframe 桥使用；接缝仍暴露同一实现给测试比对。 */
    function selectionContextOf(range, blockEl) {
      const context = { prefix: '', suffix: '' };
      if (!range || !blockEl) return context;
      const doc = blockEl.ownerDocument;
      if (!doc || typeof doc.createRange !== 'function') return context;
      try {
        const before = doc.createRange();
        before.selectNodeContents(blockEl);
        before.setEnd(range.startContainer, range.startOffset);
        context.prefix = String(before.toString() || '').slice(-32);
        const after = doc.createRange();
        after.selectNodeContents(blockEl);
        after.setStart(range.endContainer, range.endOffset);
        context.suffix = String(after.toString() || '').slice(0, 32);
      } catch {
        /* 选区上下文算不出来：前后缀留空，标记仍按 quote 定位 */
        context.prefix = '';
        context.suffix = '';
      }
      return context;
    }

    /* 无编号的节（考/导/速/题）统一换成同一槽位里的 14px 线图标 */

    function TocBadgeIcon(props) {
      const kind = props && props.kind ? props.kind : '';
      const paths = {
        考: 'M7 4h7l3 3v13H7z M10 11h5 M10 15h5',
        导: 'M5 6h14 M5 12h9 M5 18h6',
        速: 'M13 3 6 13h5l-1 8 7-10h-5z',
        题: 'M5 19l4-1 9-9-3-3-9 9z M15 5l3 3',
      };
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 14,
          height: 14,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: paths[kind] || 'M5 12h14' }),
      );
    }

    /* ── 样式：只用宿主令牌，明暗随宿主 ── */
    const CSS = `
/* 侧栏字号阶梯：这条规则定义 --mlp-fs-1..5 五档，下面的规则一律取 var(--mlp-fs-n)，字号只在
   这一处改得动。三档例外仍写字面量 px，它们与阶梯不是一回事：状态栏 stamp 10px（比五档更小，
   给计量小字用）、关闭叉 14px（比五档更大，贴着「查询」两字排）。注入正文 iframe 的气泡串
   （TIP_SCRIPT / MK_INJECT）里的字号也不在这条链上——那段 CSS 落在正文文档里，取不到本规则的令牌。
   1 标题 13/600：面板名、目录标题、顶栏标题、回到第N讲目录
   2 一级 12.5：讲内节标题 600，总目录的讲次行 400
   3 二级 12/400：目录行、页签、视图切换、工具条按钮、输入框
   4 三级 11.5/400：例题行、徽标
   5 五级 11：章标签（600 + 字距）、第N讲、计数、行内小按钮
   字重只有三档：600 标题与一级节、500 选中态、400 其余 */
.mlp-root{position:relative;display:flex;height:100%;min-height:520px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);font-size:var(--mlp-fs-1);line-height:1.55;--mlp-fs-1:13px;--mlp-fs-2:12.5px;--mlp-fs-3:12px;--mlp-fs-4:11.5px;--mlp-fs-5:11px;--mlp-fw-1:600;--mlp-fw-2:500}
.mlp-root[data-fullscreen="true"]{min-height:360px}
.mlp-book{flex:0 0 232px;width:232px;min-width:0;display:flex;flex-direction:column;overflow:hidden;border-right:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);transition:flex-basis .22s ease,width .22s ease,opacity .16s ease,visibility 0s linear}
.mlp-root[data-sidebar="closed"] .mlp-book{flex-basis:0;width:0;opacity:0;visibility:hidden;border-right-color:transparent;transition:flex-basis .22s ease,width .22s ease,opacity .16s ease,visibility 0s linear .22s}
.mlp-book-inner{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;width:232px}
.mlp-book-title{display:flex;align-items:center;gap:6px;padding:7px 8px 7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.mlp-book-name{display:inline-flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1);letter-spacing:.02em}
.mlp-rail{flex:0 0 30px;width:30px;display:flex;flex-direction:column;align-items:center;padding:8px 0;overflow:hidden;border-right:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);transition:flex-basis .22s ease,width .22s ease,opacity .18s ease,visibility 0s linear}
.mlp-root[data-sidebar="open"] .mlp-rail{flex-basis:0;width:0;opacity:0;visibility:hidden;border-right-color:transparent;transition:flex-basis .22s ease,width .22s ease,opacity .18s ease,visibility 0s linear .22s}
.mlp-rail-btn{display:flex;flex-direction:column;align-items:center;gap:5px;width:26px;padding:7px 0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;transition:background-color .18s ease,color .18s ease}
.mlp-rail-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-rail-label{writing-mode:vertical-rl;letter-spacing:.18em;line-height:1}
.mlp-book-head{display:flex;flex-direction:column;gap:6px;padding:8px 8px 8px 10px}
.mlp-row{display:flex;gap:6px;align-items:center}
.mlp-grow{flex:1 1 auto;min-width:0}
.mlp-input{flex:1 1 auto;min-width:0;height:26px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3)}
/* 「阅读」组里的篇内搜索框：定宽，不跟着工具条拉伸 */
.mlp-find{flex:0 0 128px;width:128px;height:24px}
.mlp-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.mlp-btn{height:26px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease,border-color .18s ease}
.mlp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-btn[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l4)}
.mlp-btn:disabled{opacity:.45;cursor:not-allowed}
.mlp-icon-btn{display:inline-flex;align-items:center;justify-content:center;gap:3px;height:24px;min-width:22px;padding:0 4px;border:.5px solid transparent;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-rail-btn:focus-visible,.mlp-icon-btn:focus-visible,.mlp-strip-btn:focus-visible,.mlp-btn:focus-visible,.mlp-navicon:focus-visible,.mlp-navbtn:focus-visible,.mlp-togglebtn:focus-visible,.mlp-toc-head:focus-visible,.mlp-toc-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mlp-navhead{display:flex;align-items:center;gap:6px;min-height:34px;padding:4px 10px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.mlp-navhead-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);letter-spacing:.01em}
.mlp-navhead-count{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);white-space:nowrap}
.mlp-navbtn{display:inline-flex;align-items:center;gap:3px;flex:0 0 auto;height:24px;padding:0 8px 0 6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.mlp-navbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 查询结果占住侧栏时的头：左边是「查询」字样（不可点），紧跟一个关闭叉 */
.mlp-navicon{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .12s ease,color .12s ease}
.mlp-navicon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-navlabel{flex:0 0 auto;padding:0 2px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);white-space:nowrap}
/* 关闭叉贴着「查询」两个字：缩到 18px 并吃掉一半行内间距，不留空档 */
.mlp-nav-x{width:18px;height:18px;font-size:14px;line-height:1;margin-left:-5px}
.mlp-togglebtn{flex:0 0 auto;height:22px;padding:0 7px;border:.5px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;transition:background-color .12s ease,color .12s ease,border-color .12s ease}
.mlp-togglebtn.is-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l4)}
/* 宿主 Switch 不透传 ref，悬停气泡要挂在包裹层上，包裹层按原尺寸撑开不参与收缩 */
.mlp-switch-wrap{display:inline-flex;align-items:center;flex:0 0 auto}
.mlp-tabs{display:flex;gap:2px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.mlp-tab{flex:1 1 0;min-width:0;height:24px;padding:0 4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .12s ease,color .12s ease}
.mlp-tab:hover{color:var(--dsw-alias-label-secondary)}
.mlp-tab[aria-selected="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
.mlp-strip{display:flex;align-items:center;gap:6px;min-height:28px;padding:3px 8px 3px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-strip-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3)}
.mlp-strip-btn{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-4);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-strip-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-pane{flex:1 1 auto;min-height:0;overflow:auto;padding:12px 10px 20px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-pane::-webkit-scrollbar{width:6px;height:6px}
.mlp-pane::-webkit-scrollbar-track{background:transparent}
.mlp-pane::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
.mlp-pane::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-border-l4)}
.mlp-toc-title{margin:0 2px 8px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);line-height:1.5;word-break:break-word}
.mlp-toc{display:flex;flex-direction:column;gap:12px}
.mlp-toc-group{display:flex;flex-direction:column;gap:2px}
.mlp-toc-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1);line-height:1.45;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.mlp-toc-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mlp-toc-head.is-ancestor{color:var(--dsw-alias-label-primary);text-shadow:0 0 .6px currentColor}
.mlp-toc-head.is-active{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.mlp-toc-slot{flex:0 0 22px;display:inline-flex;align-items:center;justify-content:flex-end;color:var(--dsw-alias-label-tertiary)}
.mlp-toc-num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;font-size:var(--mlp-fs-4);font-weight:var(--mlp-fw-2);line-height:1}
.mlp-toc-row{display:flex;align-items:center;gap:8px;width:100%;min-height:26px;padding:3px 8px 3px 30px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);font-weight:400;line-height:1.5;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease}
/* 三级条目（例题行）：比二级再小半档、颜色更淡，层级一眼分得开；hover/选中仍回到主色 */
.mlp-toc-row.is-sub{font-size:var(--mlp-fs-4);color:var(--dsw-alias-label-tertiary)}
.mlp-toc-row:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-toc-row.is-active{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.mlp-toc-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-toc-row .mlp-toc-label{white-space:normal}
.mlp-toc .katex{font-size:1em}
.mlp-chapter{margin:8px 4px 2px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-weight:var(--mlp-fw-1);letter-spacing:.08em}
.mlp-lecture{display:flex;align-items:baseline;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-2);line-height:1.5;text-align:left;cursor:pointer}
.mlp-lecture:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-lecture[data-active="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
.mlp-lecture-no{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-variant-numeric:tabular-nums;white-space:nowrap}
.mlp-item{display:flex;align-items:baseline;gap:6px;width:100%;padding:4px 6px;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);text-align:left;cursor:pointer}
.mlp-item:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-tag{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-exrow{display:flex;align-items:center;gap:4px}
.mlp-exrow > .mlp-item{flex:1 1 auto;min-width:0}
.mlp-exadd{flex:0 0 auto;height:22px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-exadd:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-exadd.is-done{color:var(--dsw-alias-label-tertiary);border-style:dashed}
.mlp-more{display:block;width:100%;margin-top:6px;padding:5px 8px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-more:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-empty{padding:14px 8px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-3)}
/* 错题域专用：全局计数副行、空态三态卡片、到期队列截断提示行。
 * 全局 .mlp-empty 一个字节不动（36 处共用，改它会让另外 35 处弱提示一起变重）。
 * 只用宿主令牌与既有字号/字重阶梯，不新增 --mlp-* 变量、不写字面量颜色。 */
.mlp-wb-sum{margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);letter-spacing:0;font-weight:var(--mlp-fw-2)}
.mlp-empty-card{margin:10px 0;padding:12px 12px 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);line-height:1.6}
.mlp-empty-card-title{display:block;margin-bottom:3px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1)}
.mlp-empty-card-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.mlp-due-more{display:flex;align-items:center;gap:6px;margin:4px 0 2px;padding:3px 0;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-reader{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.mlp-root[data-fullscreen="true"] .mlp-book,.mlp-root[data-fullscreen="true"] .mlp-rail{display:none}
.mlp-root[data-fullscreen="true"] .mlp-reader{position:absolute;inset:0;z-index:20;background:var(--dsw-alias-bg-base)}
.mlp-bar{display:flex;flex-direction:column;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-bar-row{display:flex;align-items:center;gap:8px;min-height:34px;padding:6px 10px}
.mlp-bar-row + .mlp-bar-row{border-top:.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap;row-gap:6px;min-height:0;padding-top:5px;padding-bottom:7px}
.mlp-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:500}
/* 正文页签栏：讲次 / 题目汇总页 / 查询结果共用一条，页签多了横向滚动，不换行 */
.mlp-docbar{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.mlp-docbar::-webkit-scrollbar{height:0}
.mlp-docbar-empty{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-1);font-weight:500}
.mlp-doctab{flex:0 0 auto;display:inline-flex;align-items:center;max-width:260px;border:.5px solid transparent;border-radius:7px}
.mlp-doctab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mlp-doctab.is-on{border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2)}
.mlp-doctab-btn{min-width:0;height:24px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-1);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.mlp-doctab.is-on .mlp-doctab-btn{color:var(--dsw-alias-label-primary);font-weight:600}
.mlp-doctab-x{flex:0 0 auto;width:18px;height:18px;margin-right:3px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-1);line-height:1;cursor:pointer}
.mlp-doctab-x:hover{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.mlp-group{display:flex;align-items:center;gap:4px;min-width:0}
.mlp-group + .mlp-group{padding-left:8px;border-left:.5px solid var(--dsw-alias-border-l2)}
.mlp-group-label{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);letter-spacing:.06em;white-space:nowrap}
/* 本讲例题 / 本讲错题：按钮成组贴在「阅读」组末尾，下拉从按钮下方展开 */
.mlp-lecp{position:relative;display:inline-flex;align-items:center;gap:4px}
.mlp-lecpop{position:absolute;top:calc(100% + 6px);left:0;z-index:26;display:flex;flex-direction:column;width:min(352px,calc(100vw - 40px));max-height:min(58vh,520px);padding:7px 9px 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 20px rgba(0,0,0,.22)}
.mlp-lecpop-head{display:flex;align-items:center;gap:6px;padding-bottom:5px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.mlp-lecpop-title{flex:0 0 auto;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-3);font-weight:600;white-space:nowrap}
.mlp-lecpop-sub{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 下拉头部的操作提示：加标记只有正文右键一个入口，这一行把它写出来 */
.mlp-lecpop-tip{padding-top:5px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 右侧留 8px 给浮层滚动条（Windows 上是覆盖式，不占内容宽，不留就和行内按钮叠在一起） */
.mlp-lecpop-body{flex:1 1 auto;min-height:0;overflow:auto;padding:5px 8px 0 0}
.mlp-pill{display:inline-flex;align-items:center;gap:2px;padding:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2)}
.mlp-pill button{height:22px;padding:0 8px;border:0;border-radius:calc(var(--dsw-radius-sm,8px) - 2px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap}
.mlp-pill button[aria-pressed="true"]{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.mlp-frame{position:relative;flex:1 1 auto;min-height:0;background:var(--dsw-alias-bg-layer-2)}
.mlp-frame iframe{display:block;width:100%;height:100%;border:0;background:transparent}
.mlp-cover{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;color:var(--dsw-alias-label-tertiary);text-align:center;font-size:var(--mlp-fs-3)}
.mlp-cover strong{color:var(--dsw-alias-label-secondary);font-weight:500;font-size:var(--mlp-fs-1)}
.mlp-path{max-width:520px;word-break:break-all;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-note{margin-top:6px;color:var(--dsw-alias-state-warn-label);font-size:var(--mlp-fs-5)}
.mlp-reserved{display:flex;gap:4px;align-items:center}
.mlp-reserved button{height:22px;padding:0 7px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:not-allowed}
.mlp-status{display:flex;align-items:center;gap:8px;padding:3px 10px 6px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-status-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-status-stamp{flex:0 0 auto;font-size:10px;letter-spacing:.02em;color:var(--dsw-alias-label-disabled,var(--dsw-alias-label-tertiary));font-variant-numeric:tabular-nums;user-select:none}
/* 回退 Toast 栈：底部浮层，三 tone 配色；error 保留至手动关闭 */
.mlp-toast-stack{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);display:flex;flex-direction:column;gap:6px;z-index:60;align-items:center}
.mlp-toast{display:flex;align-items:center;gap:8px;max-width:80%;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);box-shadow:0 4px 14px rgba(0,0,0,.25)}
.mlp-toast.is-success{border-left:3px solid var(--dsw-alias-state-success,#34a853)}
.mlp-toast.is-error{border-left:3px solid var(--dsw-alias-state-danger,#ea4335)}
.mlp-toast.is-info{border-left:3px solid var(--dsw-alias-interactive,#4285f4)}
/* 正文区各层常驻：阅读页按页签各占一层、汇总页独占一层，切换只换 display，互不卸载
 * （汇总 400 题重排版太贵）。阅读页超出常驻上限时按 TK-91 的 LRU 卸载，汇总层始终常驻。 */
.mlp-layer{position:absolute;inset:0;display:flex;min-height:0}
.mlp-layer[data-hidden="1"]{display:none}
.mlp-digest-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;row-gap:6px;padding:5px 10px 7px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-digest-bar .mlp-group{padding-left:0;border-left:0}
/* 本讲题目汇总那一面的返回按钮：图标与文字同一行，别让 svg 把文字顶成两行 */
.mlp-digest-back{display:inline-flex;align-items:center;gap:4px;padding-left:6px}
.mlp-digest-back svg{flex:0 0 auto}
.mlp-select{height:24px;max-width:236px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mlp-digest-meta{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-4);font-variant-numeric:tabular-nums}
/* 侧栏视图切换（task-28）：一行小按钮，选中态与页签一致 */
.mlp-views{display:flex;flex-wrap:wrap;gap:2px;padding:4px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-view{flex:1 1 auto;min-width:0;height:22px;padding:0 4px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.mlp-view:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-view.is-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
/* 列表通用行：左侧可点主体 + 右侧动作按钮，窄到一行放不下时动作换行 */
.mlp-filters{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:2px 0 6px}
.mlp-filters .mlp-select{flex:1 1 auto;max-width:none;min-width:0}
.mlp-filters .mlp-input{flex:1 1 100%;min-width:0}
.mlp-listrow{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:2px 0}
.mlp-listrow > .mlp-item{flex:1 1 auto;min-width:0;align-items:flex-start;flex-direction:column;gap:1px}
.mlp-list-main{display:flex;flex-direction:column;gap:1px;min-width:0;width:100%}
.mlp-note-line{color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-4);white-space:normal;word-break:break-word}
.mlp-meta-line{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-quote{color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-3);white-space:normal;word-break:break-word;border-left:2px solid var(--dsw-alias-state-success-primary,rgba(34,197,94,.7));padding-left:5px}
.mlp-rowacts{display:flex;gap:3px;flex:0 0 auto}
.mlp-mini{height:20px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;white-space:nowrap;transition:background-color .15s ease,color .15s ease,border-color .15s ease}
.mlp-mini:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-mini.is-on{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.mlp-note-edit{display:flex;gap:3px;align-items:center;flex:1 1 100%;padding:2px 0 4px}
.mlp-hitrow.is-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
/* 搜索命中导航条 */
.mlp-searchbar{display:flex;align-items:center;gap:4px;padding:4px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-searchbar-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-4);font-variant-numeric:tabular-nums}
/* 书签备注弹层：贴正文右上，不遮工具栏 */
.mlp-pop{position:absolute;top:78px;right:14px;z-index:24;display:flex;flex-direction:column;gap:6px;width:min(320px,60vw);padding:10px 11px 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 10px 28px rgba(0,0,0,.28)}
.mlp-root[data-fullscreen="true"] .mlp-pop{top:52px}
.mlp-pop-head{display:flex;align-items:center;gap:6px}
.mlp-pop-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-2);font-weight:600}
.mlp-pop-sub{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-pop-acts{display:flex;flex-wrap:wrap;gap:5px;justify-content:flex-end;width:100%;max-width:100%}
.mlp-pop-acts .mlp-btn{flex:0 1 auto}
/* 重做遮罩：盖住正文的浅遮罩 + 居中卡片 */
.mlp-veil{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38)}
.mlp-veil-card{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:min(420px,88vw);max-width:100%;min-width:0;padding:14px 16px 15px;border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 18px 44px rgba(0,0,0,.4)}
.mlp-veil-hint{color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);line-height:1.6}
@media (prefers-reduced-motion: reduce){.mlp-root,.mlp-root *{transition:none !important;animation:none !important}}
`;

    /* ── 图标 ── */
    /* 尺寸跟宿主走——收起态 rail 与相邻宿主面板图标按 16px 排，写死 18 会一直差一号；
     * 没传 size 时保持原来的 18。 */
    function BookIcon(props) {
      const size = Number(props && props.size) > 0 ? Number(props.size) : 18;
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: 'M4 5.2A1.2 1.2 0 0 1 5.2 4H11v15H5.2A1.2 1.2 0 0 1 4 17.8Z' }),
        h('path', { d: 'M20 5.2A1.2 1.2 0 0 0 18.8 4H13v15h5.8A1.2 1.2 0 0 0 20 17.8Z' }),
      );
    }

    /* 折叠/展开与全屏共用一个箭头，方向由 dir 决定 */
    function Chevron(props) {
      const dir = props && props.dir ? props.dir : 'down';
      const paths = {
        up: 'M6 14l6-6 6 6',
        down: 'M6 10l6 6 6-6',
        left: 'M14 6l-6 6 6 6',
        right: 'M10 6l6 6-6 6',
      };
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 14,
          height: 14,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.9,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block', flex: '0 0 auto' },
        },
        h('path', { d: paths[dir] || paths.down }),
      );
    }

    /* ── 桥：只接受来自当前 iframe 且频道/版本一致的消息 ── */

    const SUBJECT_ERROR_PREFIX = typeof SUBJECT !== 'undefined' && SUBJECT ? SUBJECT.id : 'math-lecture';
    const deriveErrorPrefix = (id) => id;
    const subjectErrorPrefix = () => SUBJECT_ERROR_PREFIX;
    const AI_BUS_ENVELOPE_VERSION = 1;

    const OPERATION_REASONS = Object.freeze([
      'bad-request',
      'op-unknown',
      'op-deprecated',
      'not-found',
      'revision-conflict',
      'invalid-entry',
      'digest-expired',
      'config-invalid',
      'directory-not-found',
      'path-guard',
      'confirmation-required',
      'capability-unsupported',
      'bridge-timeout',
      'client-unavailable',
      'quota-exceeded',
      'idempotency-key-conflict',
      'internal',
    ]);

    const RETRYABLE = new Set(['revision-conflict', 'digest-expired', 'bridge-timeout', 'client-unavailable']);
    const BUSINESS = new Set(['not-found', 'revision-conflict', 'digest-expired', 'config-invalid']);
    const INTERNAL = new Set(['bridge-timeout', 'client-unavailable', 'internal']);
    const ABS_PATH_RE = /[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?<=^|[\s"'(（=：,，、])\/[^\s"'<>|]+/g;

    function operationCode(reason) {
      if (BUSINESS.has(reason)) return `${deriveErrorPrefix(subjectErrorPrefix())}/${reason}`;
      return INTERNAL.has(reason) ? 'gateway/internal' : 'gateway/bad-request';
    }

    function sanitizeOperationMessage(value) {
      if (value == null) return '';
      return String(value).replace(ABS_PATH_RE, '<redacted-path>');
    }

    class OperationError extends Error {
      constructor(reason, message, details = {}, options = {}) {
        super(message || reason);
        this.name = 'OperationError';
        this.reason = OPERATION_REASONS.includes(reason) ? reason : 'internal';
        this.code = options.code || operationCode(this.reason);
        this.retryable = options.retryable ?? RETRYABLE.has(this.reason);
        this.details = details && typeof details === 'object' ? details : {};
      }
    }

    function typeMatches(value, type) {
      if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
      if (type === 'array') return Array.isArray(value);
      if (type === 'integer') return Number.isInteger(value);
      if (type === 'null') return value === null;
      if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
      if (type === 'any') return true;
      return typeof value === type;
    }

    function validateOperationValue(schema, value, path = '$', applyDefaults = false) {
      if (!schema || Object.keys(schema).length === 0) return { ok: true, value, errors: [] };
      if (typeof schema.safeParse === 'function') {
        const parsed = schema.safeParse(value);
        return parsed.success
          ? { ok: true, value: parsed.data, errors: [] }
          : { ok: false, value, errors: (parsed.error.issues || []).map((issue) => `${path}: ${issue.message}`) };
      }
      const errors = [];
      let out = value;
      if (out === undefined && schema.default !== undefined) out = JSON.parse(JSON.stringify(schema.default));
      if (schema.const !== undefined && out !== schema.const)
        errors.push(`${path}: expected constant ${JSON.stringify(schema.const)}`);
      if (schema.enum && !schema.enum.includes(out)) errors.push(`${path}: expected one of ${schema.enum.join(', ')}`);
      if (schema.anyOf) {
        const matches = schema.anyOf.some((branch) => validateOperationValue(branch, out, path, applyDefaults).ok);
        if (!matches) errors.push(`${path}: no anyOf branch matched`);
      }
      const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null;
      if (out === undefined) {
        if (types) errors.push(`${path}: value is required`);
        return { ok: errors.length === 0, value: out, errors };
      }
      if (types && !types.some((type) => typeMatches(out, type))) {
        errors.push(`${path}: expected ${types.join('|')}`);
        return { ok: false, value: out, errors };
      }
      if (typeof out === 'string') {
        if (schema.minLength !== undefined && out.length < schema.minLength)
          errors.push(`${path}: shorter than ${schema.minLength}`);
        if (schema.maxLength !== undefined && out.length > schema.maxLength)
          errors.push(`${path}: longer than ${schema.maxLength}`);
        if (schema.pattern && !new RegExp(schema.pattern).test(out)) errors.push(`${path}: pattern mismatch`);
        if (schema.format === 'date-time' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(out)) {
          errors.push(`${path}: expected date-time`);
        }
      }
      if (typeof out === 'number') {
        if (schema.minimum !== undefined && out < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
        if (schema.maximum !== undefined && out > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
      }
      if (Array.isArray(out)) {
        if (schema.minItems !== undefined && out.length < schema.minItems)
          errors.push(`${path}: fewer than ${schema.minItems} items`);
        if (schema.maxItems !== undefined && out.length > schema.maxItems)
          errors.push(`${path}: more than ${schema.maxItems} items`);
        if (schema.items)
          out = out.map((item, index) => {
            const checked = validateOperationValue(schema.items, item, `${path}[${index}]`, applyDefaults);
            errors.push(...checked.errors);
            return checked.value;
          });
      }
      if (out && typeof out === 'object' && !Array.isArray(out)) {
        const properties = schema.properties || {};
        if (applyDefaults) {
          out = { ...out };
          for (const [key, child] of Object.entries(properties)) {
            if (out[key] === undefined && child.default !== undefined)
              out[key] = JSON.parse(JSON.stringify(child.default));
          }
        }
        for (const key of schema.required || []) if (out[key] === undefined) errors.push(`${path}.${key}: required`);
        if (schema.additionalProperties === false) {
          for (const key of Object.keys(out))
            if (!(key in properties)) errors.push(`${path}.${key}: additional property`);
        }
        for (const [key, child] of Object.entries(properties)) {
          if (out[key] === undefined) continue;
          const checked = validateOperationValue(child, out[key], `${path}.${key}`, applyDefaults);
          errors.push(...checked.errors);
          out[key] = checked.value;
        }
      }
      return { ok: errors.length === 0, value: out, errors };
    }

    function reasonFromError(err) {
      if (err instanceof OperationError || (err && OPERATION_REASONS.includes(err.reason)))
        return err.reason || 'internal';
      const code = err && err.code;
      if (typeof code === 'string' && code.includes('/')) {
        const suffix = code.slice(code.indexOf('/') + 1);
        if (OPERATION_REASONS.includes(suffix)) return suffix;
        if (suffix === 'invalid-path') return 'path-guard';
        if (suffix === 'unreadable' || suffix === 'config-corrupt' || suffix === 'missing-fields') return 'internal';
      }
      return 'internal';
    }

    function normalizeError(err) {
      const reason = reasonFromError(err);
      const code =
        err && typeof err.code === 'string' && /^(?:math-lecture|gateway)\//.test(err.code)
          ? err.code
          : operationCode(reason);
      const details = { ...(err && err.details && typeof err.details === 'object' ? err.details : {}), reason };
      return {
        code,
        reason,
        message: sanitizeOperationMessage(err && err.message !== undefined ? err.message : err),
        retryable: err && typeof err.retryable === 'boolean' ? err.retryable : RETRYABLE.has(reason),
        details,
      };
    }

    function errorEnvelope(op, err, started) {
      return {
        v: AI_BUS_ENVELOPE_VERSION,
        ok: false,
        op,
        data: null,
        error: normalizeError(err),
        diagnostics: {
          durationMs: Date.now() - started,
          revision: null,
          replayed: false,
          truncated: false,
          nextOffset: null,
          warnings: [],
        },
      };
    }

    class AiBus {
      constructor() {
        this.operations = new Map();
      }

      define(operation) {
        if (!operation || typeof operation.name !== 'string' || !operation.name) {
          throw new TypeError('operation.name must be a non-empty string');
        }
        if (typeof operation.rpcName !== 'string' || !operation.rpcName) {
          throw new TypeError('operation.rpcName must be a non-empty string');
        }
        if (this.operations.has(operation.name)) throw new Error(`duplicate operation: ${operation.name}`);
        const home = operation.home || 'host';
        if (!['host', 'client'].includes(home)) throw new TypeError(`invalid operation home: ${operation.name}`);
        const channels = [...(operation.channels || (operation.channel ? [operation.channel] : ['service', 'rpc']))];
        this.operations.set(operation.name, {
          version: '1.0.0',
          since: '0.3.0',
          deprecated: null,
          subject: '*',
          internal: false,
          kind: 'read',
          errors: ['bad-request'],
          sideEffects: [],
          idempotent: 'natural',
          undoable: false,
          confirm: 'none',
          channelDefaults: {},
          adapt: [],
          ...operation,
          home,
          channels,
          parameters: Array.isArray(operation.parameters) ? [...operation.parameters] : [],
          input: operation.input || {},
          output: operation.output || {},
        });
        return this;
      }

      get(name) {
        return this.operations.get(name);
      }

      list() {
        return [...this.operations.values()].map((operation) => ({
          ...operation,
          parameters: [...operation.parameters],
          channels: [...operation.channels],
        }));
      }

      invoke(name, ...args) {
        if (args.length === 1 && args[0] && typeof args[0] === 'object' && args[0].op === name) {
          return this.dispatch(args[0]);
        }
        const operation = this.get(name);
        if (!operation) throw new OperationError('op-unknown', `unknown operation: ${name}`);
        if (typeof operation.invoke !== 'function') throw new TypeError(`operation has no delegate: ${name}`);
        return operation.invoke(...args);
      }

      async dispatch(envelope) {
        const started = Date.now();
        const op = envelope && typeof envelope.op === 'string' ? envelope.op : '';
        try {
          if (!envelope || envelope.v !== AI_BUS_ENVELOPE_VERSION)
            throw new OperationError('bad-request', 'dispatch.v must be 1');
          const operation = this.get(op);
          if (!operation) throw new OperationError('op-unknown', `unknown operation: ${op}`);
          if (envelope.opVersion && String(envelope.opVersion).split('.')[0] !== operation.version.split('.')[0]) {
            throw new OperationError('bad-request', `operation major version mismatch: ${envelope.opVersion}`);
          }
          const caller = envelope.ctx && envelope.ctx.caller;
          const channel = caller === 'intent' ? 'tool' : caller;
          if (channel && channel !== 'bridge' && channel !== 'client' && !operation.channels.includes(channel)) {
            throw new OperationError('bad-request', `channel ${channel} is not available for ${op}`);
          }
          const checked = validateOperationValue(
            operation.input,
            envelope.params === undefined ? {} : envelope.params,
            '$.params',
            true,
          );
          if (!checked.ok)
            throw new OperationError('bad-request', 'operation input validation failed', { issues: checked.errors });
          const env = {
            bus: this,
            ctx: envelope.ctx || {},
            subject: envelope.ctx && envelope.ctx.subject,
            expectedRevision: envelope.expectedRevision,
            idempotencyKey: envelope.idempotencyKey,
            acknowledge: envelope.acknowledge === true || checked.value.acknowledge === true,
            dryRun: envelope.dryRun === true || checked.value.dryRun === true,
          };
          let data;
          if (operation.legacy) {
            if (typeof operation.invoke !== 'function')
              throw new OperationError('internal', `operation has no delegate: ${op}`);
            const args = operation.parameters.map((name) => checked.value[name]);
            data = await operation.invoke(...args);
          } else if (typeof operation.handler === 'function') {
            data = await operation.handler(checked.value, env);
          } else if (typeof operation.invoke === 'function') {
            data = await operation.invoke(checked.value, env);
          } else {
            throw new OperationError('internal', `operation has no handler: ${op}`);
          }
          const output = validateOperationValue(operation.output, data, '$.data', false);
          if (!output.ok)
            throw new OperationError('internal', 'operation output validation failed', { issues: output.errors });
          const diagnostics = {
            durationMs: Date.now() - started,
            revision: data && Number.isInteger(data.revision) ? data.revision : null,
            replayed: false,
            truncated: !!(data && data.truncated),
            nextOffset: data && Number.isInteger(data.nextOffset) ? data.nextOffset : null,
            warnings: data && Array.isArray(data.warnings) ? data.warnings : [],
          };
          return { v: AI_BUS_ENVELOPE_VERSION, ok: true, op, data: output.value, error: null, diagnostics };
        } catch (err) {
          return errorEnvelope(op, err, started);
        }
      }
    }

    function createAiBus(operations = []) {
      const bus = new AiBus();
      for (const operation of operations) bus.define(operation);
      return bus;
    }

    const MATH_LECTURE_OPERATION_SPECS = JSON.parse(
      '[{"name":"catalog.list","rpcName":"listLectures","home":"host","channels":["service","rpc","tool"],"parameters":[],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.read","rpcName":"readLecture","home":"host","channels":["service","rpc","tool"],"parameters":["key"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.file","rpcName":"readLectureFile","home":"host","channels":["service","rpc"],"parameters":["key"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.block","rpcName":"readBlock","home":"host","channels":["service","rpc","tool"],"parameters":["key","blockId"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.locate","rpcName":"query","home":"host","channels":["service","rpc","tool"],"parameters":["text"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.examples","rpcName":"listExamples","home":"host","channels":["service","rpc","tool"],"parameters":["filter"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.fulltext","rpcName":"searchFulltext","home":"host","channels":["service","rpc","tool"],"parameters":["text","filter"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"wrongbook.summary","rpcName":"wrongbookSummary","home":"host","channels":["service","rpc","tool"],"parameters":[],"kind":"read","internal":false,"input":{},"output":{}},{"name":"data.read","rpcName":"readSidecar","home":"host","channels":["service","rpc","tool"],"parameters":["kind"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"data.write","rpcName":"writeSidecar","home":"host","channels":["service","rpc"],"parameters":["kind","data","expectedRevision"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"admin.recognize","rpcName":"recognizeFolder","home":"host","channels":["service","rpc","tool"],"parameters":["dir"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"digest.render","rpcName":"renderDigest","home":"host","channels":["service","rpc"],"parameters":["filter"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"digest.chunk","rpcName":"renderDigestChunk","home":"host","channels":["service","rpc"],"parameters":["cursor"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"query.blocks","rpcName":"queryBlocks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","chapter","type","keyword","offset","limit","sortBy","order"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.wrongbook","rpcName":"queryWrongbook","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","difficulty","mastered","dueBefore","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.marks","rpcName":"queryMarks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","color","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.bookmarks","rpcName":"queryBookmarks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.progress","rpcName":"queryProgress","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","minRatio","maxRatio","sortBy","order","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"nav.tab","rpcName":"navTab","home":"client","channels":["rpc","tool"],"parameters":["action","target","key","view"],"kind":"write","internal":false,"input":{"type":"object","properties":{"action":{"enum":["open","activate","close"]},"target":{"enum":["lecture","digest"]},"key":{"type":"string"},"view":{"enum":["text","digest"],"default":"text"}},"required":["action","target"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.jump","rpcName":"navJump","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","anchor","ratio","behavior","highlight"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"anchor":{"type":"string"},"ratio":{"type":"number","minimum":0,"maximum":1},"behavior":{"enum":["smooth","auto"],"default":"auto"},"highlight":{"type":"boolean","default":true}},"required":["lecture"],"additionalProperties":false,"anyOf":[{"required":["blockId"]},{"required":["anchor"]},{"required":["ratio"]}]},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.sideView","rpcName":"navSideView","home":"client","channels":["rpc","tool"],"parameters":["view","level","tab"],"kind":"write","internal":false,"input":{"type":"object","properties":{"view":{"enum":["toc","bookmarks","marks","progress","recognition","search","examples","wrongbook","fulltext","stats"]},"level":{"enum":["book","lecture"]},"tab":{"enum":["toc","examples","wrongbook"]}},"required":["view"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.find","rpcName":"navFind","home":"client","channels":["rpc","tool"],"parameters":["text","lecture","caseSensitive","limit","goto"],"kind":"write","internal":false,"input":{"type":"object","properties":{"text":{"type":"string"},"lecture":{"type":"string","pattern":"^l[0-9]+$"},"caseSensitive":{"type":"boolean","default":false},"limit":{"type":"integer","minimum":1,"maximum":200,"default":200},"goto":{"enum":["first","next","prev"],"default":"first"}},"required":["text"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.select","rpcName":"navSelect","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","quote","prefix","suffix"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"quote":{"type":"string","minLength":1},"prefix":{"type":"string","maxLength":32,"default":""},"suffix":{"type":"string","maxLength":32,"default":""}},"required":["lecture","blockId","quote"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"state.current","rpcName":"stateCurrent","home":"host","channels":["service","rpc","tool"],"parameters":["maxAgeMs"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"state.snapshot","rpcName":"stateSnapshot","home":"host","channels":["service","rpc","tool"],"parameters":["include","dueLimit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"state.report","rpcName":"stateReport","home":"host","channels":["rpc"],"parameters":["at","activeTab","openTabs","viewport","ui"],"kind":"write","internal":true,"input":{},"output":{}},{"name":"ui.set","rpcName":"uiSet","home":"client","channels":["rpc","tool"],"parameters":["key","value"],"kind":"write","internal":false,"input":{"type":"object","properties":{"key":{"enum":["pack","theme","fullscreen","sidebar","bars","tocExamples","editMode","panelFocus"]},"value":{}},"required":["key","value"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"ui.toast","rpcName":"uiToast","home":"client","channels":["rpc","tool"],"parameters":["text","tone","sticky","action"],"kind":"write","internal":false,"input":{"type":"object","properties":{"text":{"type":"string","maxLength":200},"tone":{"enum":["success","info","error"],"default":"info"},"sticky":{"type":"boolean","default":false},"action":{"type":"object","properties":{"label":{"type":"string"},"op":{"const":"data.undo"},"params":{"type":"object","properties":{},"required":[],"additionalProperties":true}},"required":["label","op","params"],"additionalProperties":false}},"required":["text"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"data.remove","rpcName":"dataRemove","home":"host","channels":["service","rpc","tool"],"parameters":["kind","ids"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"data.removeWhere","rpcName":"dataRemoveWhere","home":"host","channels":["service","rpc","tool"],"parameters":["kind","filter","dryRun","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"data.undo","rpcName":"dataUndo","home":"host","channels":["service","rpc","tool"],"parameters":["kind","steps"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"data.batch","rpcName":"dataBatch","home":"host","channels":["service","rpc","tool"],"parameters":["steps","stopOnError","idempotencyKey","acknowledge"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"meta.catalog","rpcName":"metaCatalog","home":"host","channels":["service","rpc","tool"],"parameters":["domain","channel","includeInternal","subject"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"meta.describe","rpcName":"metaDescribe","home":"host","channels":["service","rpc","tool"],"parameters":["op","format"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"meta.health","rpcName":"metaHealth","home":"host","channels":["service","rpc","tool"],"parameters":["include","revealPaths"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"admin.reindex","rpcName":"adminReindex","home":"host","channels":["service","rpc","tool"],"parameters":["scope","force"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"event.poll","rpcName":"eventPoll","home":"host","channels":["service","rpc","tool"],"parameters":["sinceSeq","topics","waitMs","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"intent.poll","rpcName":"intentPoll","home":"host","channels":["rpc"],"parameters":["sinceSeq","waitMs","limit"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"intent.ack","rpcName":"intentAck","home":"host","channels":["rpc"],"parameters":["seq","result"],"kind":"write","internal":true,"input":{},"output":{}},{"name":"query.tags","rpcName":"queryTags","home":"host","channels":["service","rpc","tool"],"parameters":["name","lecture","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"marks.add","rpcName":"marksAdd","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","quote","prefix","suffix","color","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"marks.update","rpcName":"marksUpdate","home":"host","channels":["service","rpc","tool"],"parameters":["id","color","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"bookmarks.upsert","rpcName":"bookmarksUpsert","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","anchor","title","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.add","rpcName":"wrongbookAdd","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","label","difficulty","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.grade","rpcName":"wrongbookGrade","home":"host","channels":["service","rpc","tool"],"parameters":["id","result"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.update","rpcName":"wrongbookUpdate","home":"host","channels":["service","rpc","tool"],"parameters":["id","mastered","note","difficulty"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.upsert","rpcName":"tagsUpsert","home":"host","channels":["service","rpc","tool"],"parameters":["name","color","note","targets","mode"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.detach","rpcName":"tagsDetach","home":"host","channels":["service","rpc","tool"],"parameters":["name","targets","all"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.rename","rpcName":"tagsRename","home":"host","channels":["service","rpc","tool"],"parameters":["name","newName","mergePolicy"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.delete","rpcName":"tagsDelete","home":"host","channels":["service","rpc","tool"],"parameters":["name","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"progress.set","rpcName":"progressSet","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","anchor","scrollRatio"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.apply","rpcName":"editApply","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","op"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.undo","rpcName":"editUndo","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","direction","steps"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.list","rpcName":"editList","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","include"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"drag.apply","rpcName":"dragApply","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","moves"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"drag.list","rpcName":"dragList","home":"host","channels":["service","rpc","tool"],"parameters":["lecture"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"export.run","rpcName":"exportRun","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","include","target","rebuildMath","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"export.print","rpcName":"exportPrint","home":"client","channels":["rpc","tool"],"parameters":["scope","lecture"],"kind":"write","internal":false,"input":{"type":"object","properties":{"scope":{"enum":["lecture","digest"],"default":"lecture"},"lecture":{"type":"string","pattern":"^l[0-9]+$"}},"required":[],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"quiz.draw","rpcName":"quizDraw","home":"host","channels":["service","rpc","tool"],"parameters":["count","source","lecture","difficulty","excludeMastered","seed"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"quiz.submit","rpcName":"quizSubmit","home":"host","channels":["service","rpc","tool"],"parameters":["sessionId","answers","autoCollect"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"quiz.history","rpcName":"quizHistory","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","since","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"stats.overview","rpcName":"statsOverview","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","chapter","include","days"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"math.get","rpcName":"mathGet","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","mathIndex"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"math.copy","rpcName":"mathCopy","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","mathIndex"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"mathIndex":{"type":"integer","minimum":0}},"required":["lecture","blockId","mathIndex"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"math.zoom","rpcName":"mathZoom","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","mathIndex","scale"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"mathIndex":{"type":"integer","minimum":0},"scale":{"type":"number","minimum":1,"maximum":4,"default":2}},"required":["lecture","blockId","mathIndex"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"ai.collect","rpcName":"aiCollect","home":"host","channels":["service","rpc","tool"],"parameters":["include","lecture","blockIds","onlyPending","limit"],"kind":"read","internal":true,"input":{},"output":{}}]',
    );

    /* 桥中央表投影（task-18）：ready.capabilities 之外，client 侧也可用这份单源判断消息面。 */
    const CLIENT_BRIDGE_CONTRACT = JSON.parse(
      '{"channel":"mlp-bridge","version":1,"messages":[{"type":"ready","dir":"to-panel","payload":["pack?","lectureNumber","title","blocks","capabilities"],"capability":null},{"type":"theme-sync","dir":"to-frame","payload":["theme"],"capability":"theme"},{"type":"pack-sync","dir":"to-frame","payload":["pack"],"capability":"pack"},{"type":"search","dir":"to-frame","payload":["query","caseSensitive?","limit?"],"capability":"search"},{"type":"mark","dir":"to-frame","payload":["action","mark?","markId?"],"capability":"mark"},{"type":"jump","dir":"to-frame","payload":["blockId?","anchor?","behavior?"],"capability":"jump"},{"type":"reply","dir":"bidirectional","payload":["ok","error?","hits?","total?","found?","blockId?","applied?","pack?"],"capability":null},{"type":"progress","dir":"to-panel","payload":["blockId","anchor","scrollRatio"],"capability":"progress"},{"type":"wrongbook-add","dir":"to-panel","payload":["blockId","label?","difficulty?"],"capability":null},{"type":"mark-add","dir":"to-panel","payload":["color?","markId?"],"capability":null},{"type":"mark-remove","dir":"to-panel","payload":["markId"],"capability":null},{"type":"pack-changed","dir":"to-panel","payload":["pack"],"capability":null},{"type":"select","dir":"to-frame","payload":["blockId","quote","prefix?","suffix?"],"capability":"select"},{"type":"viewport","dir":"to-panel","payload":["visibleBlocks","scrollRatio"],"capability":"viewport"},{"type":"host-tokens","dir":"to-frame","payload":["tokens"],"capability":"hostTokens"},{"type":"selection","dir":"to-panel","payload":["blockId","quote","prefix","suffix","anchor?"],"capability":"selection"},{"type":"frame","dir":"to-frame","payload":["action","html?","scrollRatio?"],"capability":"frame"},{"type":"digest-open","dir":"to-panel","payload":["lecture","blockId","anchor"],"capability":"digest"},{"type":"panel-event","dir":"to-panel","payload":["name"],"capability":"panelEvents"}]}',
    );

    function createPanelOperationBus({ rpc, handlers }) {
      const delegate = handlers || {};
      return createAiBus(
        MATH_LECTURE_OPERATION_SPECS.map((operation) => ({
          ...operation,
          handler: async (params, env) => {
            if (operation.home === 'client') {
              const handler = delegate[operation.name];
              if (typeof handler !== 'function') {
                throw new OperationError('client-unavailable', `panel handler is unavailable for ${operation.name}`);
              }
              return handler(params, env);
            }
            const result = await rpc(operation, params, env);
            if (result && result.v === 1 && result.ok === false) {
              throw new OperationError(result.error.reason, result.error.message, result.error.details);
            }
            return result && result.v === 1 && result.ok === true ? result.data : result;
          },
        })),
      );
    }

    function createUnsupportedClientHandlers() {
      const names = MATH_LECTURE_OPERATION_SPECS.filter((operation) => operation.home === 'client').map(
        (operation) => operation.name,
      );
      return Object.fromEntries(
        names.map((name) => [
          name,
          () => {
            throw new OperationError('capability-unsupported', `client capability is unavailable for ${name}`);
          },
        ]),
      );
    }

    let activePanelOperationBus = null;
    function setActivePanelOperationBus(bus) {
      activePanelOperationBus = bus || null;
    }
    function getActivePanelOperationBus() {
      return activePanelOperationBus;
    }

    /* RPC只有client→host方向，消费者用长轮询拉取意图，在本地bus执行后回ack。 */
    function createIntentConsumer(api, getBus, options = {}) {
      const waitMs = options.waitMs === undefined ? 25000 : options.waitMs;
      const retryMs = options.retryMs === undefined ? 1000 : options.retryMs;
      let running = false;
      let stopped = false;
      let retryTimer = null;
      let sinceSeq = 0;
      let loopTask = null;
      const delay = () =>
        new Promise((resolve) => {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            resolve();
          }, retryMs);
        });
      async function loop() {
        while (running && !stopped) {
          try {
            const page = await api.call('intentPoll', { sinceSeq, waitMs, limit: 32 });
            if (!running || stopped) break;
            sinceSeq = page && Number.isInteger(page.nextSeq) ? page.nextSeq : sinceSeq;
            for (const item of (page && page.items) || []) {
              if (!running || stopped) break;
              if (item.kind !== 'intent') continue;
              const bus = getBus();
              let result;
              if (!bus) {
                result = {
                  v: 1,
                  ok: false,
                  op: item.op,
                  data: null,
                  error: {
                    code: 'gateway/internal',
                    reason: 'client-unavailable',
                    message: 'panel is not mounted',
                    retryable: true,
                    details: { reason: 'client-unavailable' },
                  },
                  diagnostics: {},
                };
              } else {
                result = await bus.dispatch({
                  v: 1,
                  op: item.op,
                  params: item.params || {},
                  ctx: { caller: 'intent' },
                });
              }
              await api.call('intentAck', { seq: item.seq, result });
            }
          } catch {
            if (!running || stopped) break;
            await delay();
          }
        }
      }
      return {
        start() {
          if (!running && !stopped) {
            running = true;
            loopTask = loop();
          }
          return Promise.resolve(this);
        },
        stop() {
          stopped = true;
          running = false;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = null;
        },
        async settled() {
          if (loopTask) await loopTask;
        },
        stats() {
          return { running, stopped, sinceSeq, hasRetryTimer: !!retryTimer };
        },
      };
    }

    function createBridge(getFrame) {
      const listeners = {
        ready: [],
        progress: [],
        viewport: [],
        selection: [],
        packChanged: [],
        wrongbookAdd: [],
        markAdd: [],
        markRemove: [],
        digestOpen: [],
        panelEvent: [],
      };
      const pending = new Map();
      let seq = 0;
      let bound = false;

      function on(ev) {
        const frame = getFrame();
        if (!frame || !frame.contentWindow) return;
        if (ev.source !== frame.contentWindow) return;
        const d = ev.data;
        if (!d || d.channel !== CHANNEL || d.version !== VERSION) return;
        if (d.type === 'reply' && d.id && pending.has(d.id)) {
          const entry = pending.get(d.id);
          pending.delete(d.id);
          clearTimeout(entry.timer);
          entry.resolve(d.payload || {});
          return;
        }
        /* 回调里再出错也不能让异常冒到宿主窗口：message 监听里抛出的错误是未捕获错误，
         * 会把整个宿主界面带下去（面板黑屏）。这里一律吞下并留日志。 */
        try {
          if (d.type === 'ready') listeners.ready.forEach((fn) => fn(d.payload || {}));
          else if (d.type === 'progress') listeners.progress.forEach((fn) => fn(d.payload || {}));
          else if (d.type === 'viewport') listeners.viewport.forEach((fn) => fn(d.payload || {}));
          /* 正文选区由桥在本页序列化后上报；面板只记快照，不再跨 iframe 直读 document/selection */
          else if (d.type === 'selection') listeners.selection.forEach((fn) => fn(d.payload || {}));
          else if (d.type === 'pack-changed') listeners.packChanged.forEach((fn) => fn(d.payload || {}));
          /* 正文按钮发起的请求：payload 里只有 blockId/label/difficulty，回包用 reply 带同一个 id */
          else if (d.type === 'wrongbook-add') listeners.wrongbookAdd.forEach((fn) => fn(d.payload || {}, d.id || ''));
          /* 正文右键菜单：mark-add 带 color（右击选区）或 markId+color（右击已有标记改色）；
           * mark-remove 带 markId（右击已有标记删除） */
          else if (d.type === 'mark-add') listeners.markAdd.forEach((fn) => fn(d.payload || {}, d.id || ''));
          else if (d.type === 'mark-remove') listeners.markRemove.forEach((fn) => fn(d.payload || {}, d.id || ''));
          /* 汇总题目块点击与页内点击/Escape：由桥转成结构化事件 */
          else if (d.type === 'digest-open') listeners.digestOpen.forEach((fn) => fn(d.payload || {}));
          else if (d.type === 'panel-event') listeners.panelEvent.forEach((fn) => fn(d.payload || {}));
        } catch (err) {
          console.error('[mlp] 桥回调异常：', err);
        }
      }
      function send(type, payload) {
        const frame = getFrame();
        if (!frame || !frame.contentWindow) return false;
        frame.contentWindow.postMessage({ channel: CHANNEL, version: VERSION, type, payload: payload || {} }, '*');
        return true;
      }

      /* 应答 iframe 发起的请求（wrongbook-add）：type=reply，id 原样带回 */
      function replyTo(id, payload) {
        const frame = getFrame();
        if (!id || !frame || !frame.contentWindow) return false;
        frame.contentWindow.postMessage(
          { channel: CHANNEL, version: VERSION, type: 'reply', id, payload: payload || {} },
          '*',
        );
        return true;
      }

      /* 带 id 的请求：桥在回包时按 id 命中。超时返回 null，不抛错。 */
      function request(type, payload, timeoutMs) {
        const frame = getFrame();
        if (!frame || !frame.contentWindow) return Promise.resolve(null);
        seq += 1;
        const id = 'p' + seq;
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            resolve(null);
          }, timeoutMs || 3000);
          pending.set(id, { resolve, timer });
          frame.contentWindow.postMessage(
            { channel: CHANNEL, version: VERSION, type, id, payload: payload || {} },
            '*',
          );
        });
      }

      return {
        bind() {
          if (!bound) {
            window.addEventListener('message', on);
            bound = true;
          }
        },
        unbind() {
          if (bound) {
            window.removeEventListener('message', on);
            bound = false;
          }
        },
        /* 关页签/卸载时把在飞请求一并作废（清定时器、按超时口径回 null），
         * 否则关闭页签后那些 request 还要各自等到 2-5s 超时才放手 */
        dispose() {
          pending.forEach((entry) => {
            clearTimeout(entry.timer);
            entry.resolve(null);
          });
          pending.clear();
          if (bound) {
            window.removeEventListener('message', on);
            bound = false;
          }
        },
        send,
        replyTo,
        request,
        onReady(fn) {
          listeners.ready.push(fn);
        },
        onProgress(fn) {
          listeners.progress.push(fn);
        },
        onViewport(fn) {
          listeners.viewport.push(fn);
        },
        onSelection(fn) {
          listeners.selection.push(fn);
        },
        onPackChanged(fn) {
          listeners.packChanged.push(fn);
        },
        onWrongbookAdd(fn) {
          listeners.wrongbookAdd.push(fn);
        },
        onMarkAdd(fn) {
          listeners.markAdd.push(fn);
        },
        onMarkRemove(fn) {
          listeners.markRemove.push(fn);
        },
        onDigestOpen(fn) {
          listeners.digestOpen.push(fn);
        },
        onPanelEvent(fn) {
          listeners.panelEvent.push(fn);
        },
      };
    }

    /* 一个页签都没有时的空桥：所有调用都安全落空，面板代码不必处处判空 */
    const NO_BRIDGE = {
      bind() {},
      unbind() {},
      send() {
        return false;
      },
      replyTo() {
        return false;
      },
      request() {
        return Promise.resolve(null);
      },
      onReady() {},
      onProgress() {},
      onViewport() {},
      onSelection() {},
      onPackChanged() {},
      onWrongbookAdd() {},
      onDigestOpen() {},
      onPanelEvent() {},
    };

    /* ── Host 命名空间登记 ──
     * 宿主的 TypertRemoteService 只让 Gateway 认识 mathLecture/* 这些端点，
     * 浏览器侧 ctx.remote.mathLecture 由 Client 自己 $mount 一份描述符装出来。
     * 描述符只负责登记与转发，参数编解码仍由 Host 从方法签名反射（SRC JSON 通道），
     * 因此这里的 codec.create 不参与取值；方法名与参数名须与 host/index.js 逐字一致。
     *
     * TK-58（冻结口径）：下面这张表就是面板侧挂载的 RPC wire 面，共 12 个方法，改表要先过卡与
     * lead 授权。与 host markRemote 登记表的差集恰为 searchFulltext——host 实现完整、面板未挂载，
     * 处置随跨讲全文搜索那项一起走；差集由 tests/client/tk120-restore-allowed.test.mjs 门禁锁住，
     * 改表会判红。readBlock 只有描述符、createApi 里没有对应入口，面板零消费；接线或删除本体
     * 属 TK-184（6a）。 */
    // prettier-ignore
    const REMOTE_METHODS = {
      "listLectures": [],
      "readLecture": [
        "key"
      ],
      "readLectureFile": [
        "key"
      ],
      "readBlock": [
        "key",
        "blockId"
      ],
      "query": [
        "text"
      ],
      "listExamples": [
        "filter"
      ],
      "wrongbookSummary": [],
      "readSidecar": [
        "kind"
      ],
      "writeSidecar": [
        "kind",
        "data",
        "expectedRevision"
      ],
      "recognizeFolder": [
        "dir"
      ],
      "renderDigest": [
        "filter"
      ],
      "renderDigestChunk": [
        "cursor"
      ],
      "queryBlocks": [
        "lecture",
        "chapter",
        "type",
        "keyword",
        "offset",
        "limit",
        "sortBy",
        "order"
      ],
      "queryWrongbook": [
        "lecture",
        "keyword",
        "offset",
        "limit",
        "order",
        "difficulty",
        "mastered",
        "dueBefore",
        "sortBy"
      ],
      "queryMarks": [
        "lecture",
        "keyword",
        "offset",
        "limit",
        "order",
        "color",
        "sortBy"
      ],
      "queryBookmarks": [
        "lecture",
        "keyword",
        "offset",
        "limit",
        "order",
        "sortBy"
      ],
      "queryProgress": [
        "lecture",
        "minRatio",
        "maxRatio",
        "sortBy",
        "order",
        "offset",
        "limit"
      ],
      "stateCurrent": [
        "maxAgeMs"
      ],
      "stateSnapshot": [
        "include",
        "dueLimit"
      ],
      "stateReport": [
        "at",
        "activeTab",
        "openTabs",
        "viewport",
        "ui"
      ],
      "dataRemove": [
        "kind",
        "ids"
      ],
      "dataRemoveWhere": [
        "kind",
        "filter",
        "dryRun",
        "acknowledge"
      ],
      "dataUndo": [
        "kind",
        "steps"
      ],
      "dataBatch": [
        "steps",
        "stopOnError",
        "idempotencyKey",
        "acknowledge"
      ],
      "metaCatalog": [
        "domain",
        "channel",
        "includeInternal",
        "subject"
      ],
      "metaDescribe": [
        "op",
        "format"
      ],
      "metaHealth": [
        "include",
        "revealPaths"
      ],
      "adminReindex": [
        "scope",
        "force"
      ],
      "eventPoll": [
        "sinceSeq",
        "topics",
        "waitMs",
        "limit"
      ],
      "intentPoll": [
        "sinceSeq",
        "waitMs",
        "limit"
      ],
      "intentAck": [
        "seq",
        "result"
      ],
      "queryTags": [
        "name",
        "lecture",
        "offset",
        "limit"
      ],
      "marksAdd": [
        "lecture",
        "blockId",
        "quote",
        "prefix",
        "suffix",
        "color",
        "note"
      ],
      "marksUpdate": [
        "id",
        "color",
        "note"
      ],
      "bookmarksUpsert": [
        "lecture",
        "blockId",
        "anchor",
        "title",
        "note"
      ],
      "wrongbookAdd": [
        "lecture",
        "blockId",
        "label",
        "difficulty",
        "note"
      ],
      "wrongbookGrade": [
        "id",
        "result"
      ],
      "wrongbookUpdate": [
        "id",
        "mastered",
        "note",
        "difficulty"
      ],
      "tagsUpsert": [
        "name",
        "color",
        "note",
        "targets",
        "mode"
      ],
      "tagsDetach": [
        "name",
        "targets",
        "all"
      ],
      "tagsRename": [
        "name",
        "newName",
        "mergePolicy"
      ],
      "tagsDelete": [
        "name",
        "acknowledge"
      ],
      "progressSet": [
        "lecture",
        "blockId",
        "anchor",
        "scrollRatio"
      ],
      "editApply": [
        "lecture",
        "op"
      ],
      "editUndo": [
        "lecture",
        "direction",
        "steps"
      ],
      "editList": [
        "lecture",
        "include"
      ],
      "dragApply": [
        "lecture",
        "moves"
      ],
      "dragList": [
        "lecture"
      ],
      "exportRun": [
        "lecture",
        "include",
        "target",
        "rebuildMath",
        "acknowledge"
      ],
      "quizDraw": [
        "count",
        "source",
        "lecture",
        "difficulty",
        "excludeMastered",
        "seed"
      ],
      "quizSubmit": [
        "sessionId",
        "answers",
        "autoCollect"
      ],
      "quizHistory": [
        "lecture",
        "since",
        "offset",
        "limit"
      ],
      "statsOverview": [
        "lecture",
        "chapter",
        "include",
        "days"
      ],
      "mathGet": [
        "lecture",
        "blockId",
        "mathIndex"
      ],
      "aiCollect": [
        "include",
        "lecture",
        "blockIds",
        "onlyPending",
        "limit"
      ]
    };

    function remoteParameter(name) {
      return {
        name,
        wire: name,
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: '@local/math-lecture-panel#src-json',
          create: () => ({}),
        },
      };
    }

    const MATH_LECTURE_REMOTE = {
      package: '@local/math-lecture-panel',
      descriptors: Object.keys(REMOTE_METHODS).map((method) => ({
        id: '@local/math-lecture-panel#mathLecture/' + method,
        service: 'mathLecture',
        namespace: 'mathLecture',
        method,
        invocation: { kind: 'direct' },
        parameters: REMOTE_METHODS[method].map(remoteParameter),
        result: { mode: 'src-json' },
      })),
    };

    let remoteMountError = '';

    /* ── 数据访问 ── */
    function createApi(ctx) {
      function svc() {
        /* 运行时命名空间无法写进静态 inject，用 ctx.get 按服务名读取，取不到再退回 ctx.remote */
        try {
          const mounted = typeof ctx.get === 'function' ? ctx.get('remote.mathLecture') : undefined;
          if (mounted) return mounted;
        } catch {
          /* ctx.get 自身异常：走下面的后备路径（ctx.remote） */
        }
        try {
          const r = ctx.remote;
          return r && r.mathLecture ? r.mathLecture : null;
        } catch {
          /* ctx.remote 结构异常：按服务未就绪处理，调用方走 pending 分支 */
          return null;
        }
      }
      async function call(method, ...args) {
        const s = svc();
        if (!s || typeof s[method] !== 'function') throw new Error('mathLecture 服务未就绪');
        const result = await s[method](...args);
        if (result && result.ok === false) {
          /* 保留 RPC 错误码供版本冲突等分类判定（TK-19/80）；文案归一化走 errText。 */
          const rpcErr = new Error((result.error && result.error.message) || '调用失败');
          rpcErr.code = result.error && result.error.code;
          rpcErr.details = result.error && result.error.details;
          rpcErr.reason = (result.error && result.error.reason) || (rpcErr.details && rpcErr.details.reason);
          throw rpcErr;
        }
        return result && 'value' in result ? result.value : result;
      }
      /* sidecar 乐观并发：读 revision → 改 → 带 revision 写；冲突时重读再试，最多 3 次。
       * 三次都撞上说明另一处正在连着写，抛一句能懂的话：再点一次即可。 */
      async function patchSidecar(kind, mutate) {
        const attempts = 3;
        let lastError = null;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          const current = await call('readSidecar', kind);
          const draft = JSON.parse(JSON.stringify(current || {}));
          const next = mutate(draft) || draft;
          try {
            return await call('writeSidecar', kind, next, current ? current.revision : null);
          } catch (err) {
            lastError = err;
            /* 不是版本冲突（数据本身或服务出错）时重试没有意义，原样抛出；
             * 先认错误码，回落文案正则（host 侧冲突码 math-lecture/revision-conflict）。 */
            if (err.code !== REVISION_CONFLICT_CODE && !/revision|conflict/i.test(errText(err))) break;
          }
        }
        const text = errText(lastError);
        if (lastError && lastError.code !== REVISION_CONFLICT_CODE && !/revision|conflict/i.test(text)) {
          throw lastError || new Error('sidecar 写入失败');
        }
        const error = new Error(
          '保存冲突：同一份数据刚被另一处写入，已自动重试 ' + attempts + ' 次仍未成功。请再点一次。',
        );
        error.cause = lastError;
        throw error;
      }
      return {
        call,
        listLectures: () => call('listLectures'),
        readLecture: (key) => call('readLecture', key),
        readLectureFile: (key) => call('readLectureFile', key),
        query: (text) => call('query', text),
        listExamples: (filter) => call('listExamples', filter || {}),
        /* 汇总：一次回全文或首片；分片时用 nextCursor 续片，末片 html 已带文档尾 */
        renderDigest: (filter) => call('renderDigest', filter || {}),
        renderDigestChunk: (cursor) => call('renderDigestChunk', cursor),
        wrongbookSummary: () => call('wrongbookSummary'),
        recognizeFolder: (dir) => call('recognizeFolder', dir),
        readSidecar: (kind) => call('readSidecar', kind),
        patchSidecar,
      };
    }

    /* 宿主布局服务（ctx.layout）：只有 toggleSidebar，没有读取接口，所以进入/退出各切一次。
     * 取不到时面板内全屏照常工作，只是不收 DSH 侧栏。 */
    function layoutService(ctx) {
      try {
        const viaGet = typeof ctx.get === 'function' ? ctx.get('layout') : undefined;
        if (viaGet && typeof viaGet.toggleSidebar === 'function') return viaGet;
      } catch {
        /* 布局服务未加载：只做面板内全屏 */
      }
      try {
        const direct = ctx.layout;
        if (direct && typeof direct.toggleSidebar === 'function') return direct;
      } catch {
        /* ctx.layout 直取也异常：同上，只做面板内全屏 */
      }
      return null;
    }

    /* 模块级：面板卸载重建时保留「DSH 侧栏是被我们收起的」这一事实，重载页面时清零 */
    let hostSidebarCollapsed = false;

    /* ── 正文来源：Host 的 readLectureFile(key) 直接回双风格单文件全文（已鉴权，无需猜路径） ── */

    /* 正文「＋错题本」按钮在 build.mjs 里写死 disabled（产物不动），面板只在嵌入的那份 HTML
     * 末尾补一段脚本：去掉 disabled、挂 click，点击后向父窗口发 wrongbook-add
     * （schema/bridge-protocol.schema.json 新增的唯一类型），面板写 sidecar 后回
     * reply{ok,applied}，按钮据此变成「已收录」。独立打开单文件时脚本直接返回，按钮保持禁用。 */
    /* 正文文档里的悬停提示：宿主 Tooltip 是 React 组件，跨不进 iframe 文档；这里照宿主气泡
     * 复刻一份（13px / 3px 7px / radius-sm / tooltip 令牌 / 500ms 延时），由正文「＋ 错题本」
     * 与右键标记条共用。同源可读父文档的主题令牌，读不到退回深色兜底。 */

    const TIP_CSS =
      '<style data-mlp-tip-css="1">' +
      '[data-mlp-tip]{position:fixed;z-index:100000;display:inline-flex;align-items:center;width:max-content;' +
      'max-width:min(50vw,calc(100vw - 24px));padding:3px 7px;border-radius:6px;font-size:13px;line-height:20px;' +
      'white-space:pre-line;overflow-wrap:break-word;pointer-events:none;opacity:0;transition:opacity .15s ease}' +
      '[data-mlp-tip].is-on{opacity:1}' +
      '</style>';
    const TIP_SCRIPT =
      '<script data-mlp-hint="1">(function(){' +
      'if (window.parent === window) return;' +
      'if (window.__mlpTip) return;' +
      'var tipEl = null, tipTimer = 0;' +
      'function hostVar(name, fallback){' +
      'try { var cs = window.getComputedStyle(document.documentElement);' +
      'var v = cs.getPropertyValue(name); return v && v.trim() ? v.trim() : fallback; } catch (e) { return fallback; }' +
      '}' +
      'function hide(){' +
      'if (tipTimer) { clearTimeout(tipTimer); tipTimer = 0; }' +
      'if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);' +
      'tipEl = null;' +
      '}' +
      'function place(target){' +
      'var r = target.getBoundingClientRect();' +
      'var tw = tipEl.offsetWidth, th = tipEl.offsetHeight;' +
      'var vw = window.innerWidth || 99999, vh = window.innerHeight || 99999;' +
      'var left = r.left + r.width / 2 - tw / 2;' +
      'var top = r.bottom + 6;' +
      'if (top + th > vh - 6) top = r.top - th - 6;' +
      'if (left < 6) left = 6;' +
      'if (left + tw > vw - 6) left = vw - 6 - tw;' +
      'if (top < 6) top = 6;' +
      'tipEl.style.left = Math.round(left) + "px";' +
      'tipEl.style.top = Math.round(top) + "px";' +
      '}' +
      'function show(target, label){' +
      'hide();' +
      'tipTimer = setTimeout(function(){' +
      'tipTimer = 0;' +
      'tipEl = document.createElement("div");' +
      'tipEl.setAttribute("data-mlp-tip", "1");' +
      'tipEl.setAttribute("role", "tooltip");' +
      'tipEl.textContent = label;' +
      'tipEl.style.background = hostVar("--dsw-alias-tooltip-bg", "rgba(43,43,46,.96)");' +
      'tipEl.style.color = hostVar("--dsw-alias-tooltip-label", "#f2f2f2");' +
      'tipEl.style.borderRadius = hostVar("--dsw-radius-sm", "6px");' +
      'document.body.appendChild(tipEl);' +
      'place(target);' +
      'tipEl.classList.add("is-on");' +
      '}, 500);' +
      '}' +
      'function hint(el, label){' +
      'el.setAttribute("aria-label", label);' +
      'el.addEventListener("pointerenter", function(){ show(el, label); });' +
      'el.addEventListener("pointerleave", hide);' +
      'el.addEventListener("focus", function(){ show(el, label); });' +
      'el.addEventListener("blur", hide);' +
      '}' +
      'document.addEventListener("keydown", function(ev){ if (ev.key === "Escape") hide(); }, true);' +
      'window.__mlpTip = { hint: hint, hide: hide };' +
      '})();</script>';
    const HINT_INJECT = TIP_CSS + TIP_SCRIPT;

    /* 正文 iframe 加载同一桥脚本（task-18）：主题/pack/令牌、选区、错题与面板事件都经消息。 */
    const READER_BRIDGE_INJECT = '<script data-mlp-bridge="1">' + MLP_BRIDGE_SCRIPT + '</script>';

    /* 注入脚本源串。TK-64（D2-#10 / E18 子集，D79② 取字面量+占位符约定）：难度白名单在串里留
     * 占位符 __MLP_WB_DIFF__，下面的 WB_INJECT_SCRIPT 按 DIFFICULTY 镜像（本文件唯一一份白名单）
     * 展开成 JSON 数组字面量；构建期静态注入随构建步骤落地（批次4 E18 全量收口）。 */
    // prettier-ignore
    const WB_INJECT = '<script data-mlp-wb="1">(function(){'
      + 'if (window.parent === window) return;'
      + 'var seq = 0;'
      + 'function textOf(root, sel){'
      + 'var node = root && root.querySelector ? root.querySelector(sel) : null;'
      + 'return node ? String(node.textContent || "").trim() : "";'
      + '}'
      + 'function bind(){'
      + 'var list = document.querySelectorAll("button.mlp-wb-add");'
      + 'Array.prototype.forEach.call(list, function(btn){'
      + 'if (btn.getAttribute("data-mlp-wb") === "1") return;'
      + 'btn.setAttribute("data-mlp-wb", "1");'
      + 'btn.removeAttribute("disabled");'
      + 'if (window.__mlpTip) window.__mlpTip.hint(btn, "加入错题本"); else btn.title = "加入错题本";'
      + 'btn.addEventListener("click", function(){'
      + 'if (btn.getAttribute("data-mlp-state") === "done") return;'
      + 'var art = btn.closest ? btn.closest("article") : null;'
      + 'var star = art && art.querySelector ? art.querySelector(".mlp-ex-star") : null;'
      + 'var label = textOf(art, ".mlp-ex-title") || btn.getAttribute("data-block-id") || "";'
      + 'var diff = star ? (star.getAttribute("data-diff") || "") : "";'
      + 'seq += 1;'
      + 'var id = "wb" + seq + "-" + Date.now();'
      + 'function onReply(ev){'
      + 'var d = ev.data;'
      + 'if (!d || d.channel !== "' + CHANNEL + '" || d.version !== ' + VERSION
      + ' || d.type !== "reply" || d.id !== id) return;'
      + 'window.removeEventListener("message", onReply);'
      + 'var p = d.payload || {};'
      + 'if (p.ok) { btn.setAttribute("data-mlp-state", "done"); btn.textContent = "已收录"; }'
      + 'else { btn.textContent = "写入失败"; setTimeout(function(){'
      + 'if (btn.getAttribute("data-mlp-state") !== "done") btn.textContent = "＋ 错题本";'
      + '}, 2500); }'
      + '}'
      + 'window.addEventListener("message", onReply);'
      + 'var payload = { blockId: btn.getAttribute("data-block-id") || "" };'
      + 'if (label) payload.label = label;'
      + 'if (__MLP_WB_DIFF__.indexOf(diff) >= 0) payload.difficulty = diff;'
      + 'window.parent.postMessage({ channel: "' + CHANNEL + '", version: ' + VERSION
      + ', type: "wrongbook-add", id: id, payload: payload }, "*");'
      + 'btn.textContent = "收藏中…";'
      + '});'
      + '});'
      + '}'
      + 'if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);'
      + 'else bind();'
      + '})();</script>';
    /* 占位符展开：白名单与 DIFFICULTY 同源，串区内不再有第二份手写数组。
     * 注入位原样留着（未注入）或注入值不是 JSON 数组时，按镜像展开。 */
    const WB_DIFF_PLACEHOLDER = '__MLP_WB_DIFF__';
    function wbDiffWhitelist(raw) {
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (text && text !== WB_DIFF_PLACEHOLDER) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed) && parsed.length) return parsed.map(String);
        } catch {
          /* 注入值不是 JSON 数组：回落镜像 */
        }
      }
      return DIFFICULTY.slice();
    }
    /* 构建期注入位（与 BUILD_STAMP_INJECT 同口径）：静态注入落地前它保持占位符 */
    // prettier-ignore
    const WB_DIFF_INJECT = "[\"easy\",\"medium\",\"hard\"]";
    const WB_INJECT_SCRIPT = WB_INJECT.split(WB_DIFF_PLACEHOLDER).join(JSON.stringify(wbDiffWhitelist(WB_DIFF_INJECT)));

    /* 标记色与右键菜单的样式（面板注入，随正文文档一起生效）：
     * 绿与黄各一套底色，盖过风格包默认的单色底纹；菜单是深色小卡片，两个圆形色块 + 删除。
     * 色块的悬停提示在正文文档里自绘：宿主 Tooltip 是 React 组件，跨不进 iframe 文档，
     * 这里按宿主气泡的样式（13px / 3px 7px / radius-sm、tooltip 令牌）与 500ms 延时复刻。 */
    const MK_CSS =
      '<style data-mlp-mk-css="1">' +
      '[data-mlp-mk-bar]{position:absolute;z-index:99999;display:inline-flex;align-items:center;gap:8px;padding:6px 8px;border-radius:10px;' +
      'background:rgba(30,30,32,.97);border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 26px rgba(0,0,0,.42)}' +
      '[data-mlp-mk-color]{display:block;width:18px;height:18px;padding:0;border:0;border-radius:50%;cursor:pointer;' +
      'box-shadow:0 0 0 2px rgba(255,255,255,.9);transition:transform .12s ease,box-shadow .12s ease}' +
      '[data-mlp-mk-color]:hover{transform:scale(1.12);box-shadow:0 0 0 2px #fff}' +
      '[data-mlp-mk-color="green"]{background:#8fd35f}' +
      '[data-mlp-mk-color="amber"]{background:#f2c94c}' +
      '[data-mlp-mk-del]{height:18px;padding:0 7px;border:0;border-radius:9px;background:rgba(255,255,255,.14);color:#f2f2f2;' +
      'font:inherit;font-size:11px;line-height:1;cursor:pointer;transition:background-color .12s ease}' +
      '[data-mlp-mk-del]:hover{background:rgba(226,80,80,.92);color:#fff}' +
      'mark.mlp-mark[data-color="green"]{background:rgba(143,211,95,.34)!important;color:inherit}' +
      'mark.mlp-mark[data-color="amber"]{background:rgba(242,201,76,.44)!important;color:inherit}' +
      '</style>';

    /* 正文右键菜单：右击选中的文字 → 加标记（绿 / 黄）；右击已有的标记 → 改颜色或删除。
     * 选中不再自动弹条，只有右键才出。mousedown preventDefault 保住选区；
     * 点菜单外、滚动、Esc、改窗口大小都收起。 */
    // prettier-ignore
    const MK_INJECT = MK_CSS + '<script data-mlp-mk="1">(function(){'
      + 'if (window.parent === window) return;'
      + 'var bar = null;'
      + 'function send(type, payload){'
      + 'window.parent.postMessage({ channel: "' + CHANNEL + '", version: ' + VERSION
      + ', type: type, payload: payload || {} }, "*");'
      + '}'
      /* 气泡由正文里的共享 helper 提供（__mlpTip），宿主缺位时回退原生 title */
      + 'function hint(el, label){ if (window.__mlpTip) window.__mlpTip.hint(el, label); else el.title = label; }'
      + 'function hide(){ if (window.__mlpTip) window.__mlpTip.hide(); if (bar && bar.parentNode) bar.parentNode.removeChild(bar); bar = null; }'
      + 'function makeSwatch(color, label, markId){'
      + 'var b = document.createElement("button");'
      + 'b.type = "button";'
      + 'hint(b, label);'
      + 'b.setAttribute("data-mlp-mk-color", color);'
      + 'b.addEventListener("mousedown", function(ev){ ev.preventDefault(); });'
      + 'b.addEventListener("click", function(ev){'
      + 'ev.preventDefault(); ev.stopPropagation();'
      + 'if (markId) send("mark-add", { color: color, markId: markId });'
      + 'else send("mark-add", { color: color });'
      + 'hide();'
      + '});'
      + 'return b;'
      + '}'
      + 'function makeDelete(markId){'
      + 'var b = document.createElement("button");'
      + 'b.type = "button";'
      + 'b.textContent = "删除";'
      + 'hint(b, "删除这处标记");'
      + 'b.setAttribute("data-mlp-mk-del", "1");'
      + 'b.addEventListener("mousedown", function(ev){ ev.preventDefault(); });'
      + 'b.addEventListener("click", function(ev){'
      + 'ev.preventDefault(); ev.stopPropagation();'
      + 'send("mark-remove", { markId: markId });'
      + 'hide();'
      + '});'
      + 'return b;'
      + '}'
      + 'function place(x, y){'
      + 'var bw = bar.offsetWidth, bh = bar.offsetHeight;'
      + 'var vw = window.innerWidth || 99999, vh = window.innerHeight || 99999;'
      + 'var left = x + 2, top = y + 6;'
      + 'if (left + bw > vw - 6) left = Math.max(6, x - bw - 2);'
      + 'if (top + bh > vh - 6) top = Math.max(6, y - bh - 6);'
      + 'bar.style.left = Math.round(left + (window.pageXOffset || 0)) + "px";'
      + 'bar.style.top = Math.round(top + (window.pageYOffset || 0)) + "px";'
      + '}'
      + 'document.addEventListener("contextmenu", function(ev){'
      + 'var t = ev.target;'
      + 'var mark = t && t.closest ? t.closest("mark.mlp-mark") : null;'
      + 'var sel = window.getSelection ? window.getSelection() : null;'
      + 'var hasSel = !!(sel && sel.rangeCount && !sel.isCollapsed);'
      + 'if (!mark && !hasSel) return;'
      + 'ev.preventDefault();'
      + 'hide();'
      + 'var markId = mark ? (mark.getAttribute("data-mark-id") || "") : "";'
      + 'bar = document.createElement("div");'
      + 'bar.setAttribute("data-mlp-mk-bar", "1");'
      + 'bar.appendChild(makeSwatch("green", markId ? "改成绿色" : "标记为绿色", markId));'
      + 'bar.appendChild(makeSwatch("amber", markId ? "改成黄色" : "标记为黄色", markId));'
      + 'if (markId) bar.appendChild(makeDelete(markId));'
      + 'document.body.appendChild(bar);'
      + 'place(ev.clientX, ev.clientY);'
      + '}, true);'
      + 'document.addEventListener("mousedown", function(ev){'
      + 'if (bar && bar !== ev.target && !bar.contains(ev.target)) hide();'
      + '}, true);'
      + 'document.addEventListener("scroll", hide, true);'
      + 'document.addEventListener("keyup", function(ev){ if (ev.key === "Escape") hide(); });'
      + 'window.addEventListener("resize", hide);'
      + 'window.addEventListener("blur", hide);'
      + '})();</script>';

    /* 正文注入合成一遍：给 <html> 打嵌入标记、</head> 前插隐藏样式、
     * </body> 前插气泡 helper 与错题本/标记三段脚本，五件事一次拼成结果。
     * 原来分五遍整串替换（embedHtml 两遍 + 三段脚本各一遍）：单讲 2.5 MiB 时每次打开要多拷
     * 约 10 MB。这里先把注入点定位出来（<html> 在开头、</head> 在 head 末尾、</body> 在末尾），
     * 再按序切片拼接 —— 只拷一遍；印记都在时原样返回，重复调用结果逐字相同。
     * 印记判重带上 ="1"：data-mlp-embed 是 data-mlp-embedded 的前缀，裸前缀会误判。 */
    function readerDocument(html, pack, theme) {
      const src = String(html || '');
      if (!src) return src;
      const state = rootThemeState(pack, theme);
      const wantRoot = src.indexOf('data-mlp-embedded="1"') === -1;
      const wantCss = src.indexOf('data-mlp-embed="1"') === -1;
      /* 四段脚本按 helper → 错题本 → 标记 → 桥拼：前三段用 helper，桥处理主题/令牌/选区/事件 */
      const scripts =
        (src.indexOf('data-mlp-hint="1"') === -1 ? HINT_INJECT : '') +
        (src.indexOf('data-mlp-wb="1"') === -1 ? WB_INJECT_SCRIPT : '') +
        (src.indexOf('data-mlp-mk="1"') === -1 ? MK_INJECT : '') +
        (src.indexOf('data-mlp-bridge="1"') === -1 ? READER_BRIDGE_INJECT : '');
      if (!wantRoot && !wantCss && !scripts) return src;
      const pieces = [];
      let cursor = 0;
      const rootTag = wantRoot ? src.match(EMBED_ROOT_TAG) : null;
      if (rootTag) {
        pieces.push(
          src.slice(0, rootTag.index),
          '<html' +
            rootTag[1] +
            ' data-mlp-embedded="1" data-mlp-pack="' +
            state.packId +
            '" data-mlp-theme="' +
            state.themeId +
            '">',
        );
        cursor = rootTag.index + rootTag[0].length;
      }
      /* 隐藏样式落点：有 </head> 就插它前面；没有（碎片文档）退到 <body …> 之后 */
      let cssAt = -1;
      if (wantCss) {
        const headEnd = src.indexOf('</head>');
        if (headEnd !== -1) cssAt = headEnd;
        else {
          const bodyTag = src.match(EMBED_BODY_TAG);
          if (bodyTag) cssAt = bodyTag.index + bodyTag[0].length;
        }
      }
      if (cssAt >= cursor) {
        pieces.push(src.slice(cursor, cssAt), EMBED_CSS);
        cursor = cssAt;
      }
      /* 脚本落点：</body> 前面；没有 </body> 就追加到末尾 */
      const bodyEnd = src.indexOf('</body>');
      if (scripts) {
        if (bodyEnd < cursor) {
          pieces.push(src.slice(cursor), scripts);
          return pieces.join('');
        }
        pieces.push(src.slice(cursor, bodyEnd), scripts);
        cursor = bodyEnd;
      }
      pieces.push(src.slice(cursor));
      return pieces.join('');
    }

    function readerBlob(html, pack, theme) {
      return new Blob([readerDocument(html, pack, theme)], { type: 'text/html;charset=utf-8' });
    }

    /* ════════════════════════════════════════════════════════════════
     * 视图域拆分（TK-20 / D4a-#1，TK-97 / D9-#6）
     * 加载链核实：client.js 经 window.__ModuleLoader__.load 单闭包装载，factory 的
     * require 只解析宿主种子模块表，不支持相对文件路径；故子组件与自定义 hook 全部
     * 落在本闭包内，按目录 / 例题 / 错题 / 收录 / 搜索 / 主题风格 / 弹层 / 汇总 /
     * 阅读层分域归拢；子组件经 React.memo 隔离，局部状态变更不再整树 reconcile。
     * ════════════════════════════════════════════════════════════════ */

    /* 筛选下拉（例题 / 错题 / 书签 / 标记 / 汇总共用）：标签 + select + 选项映射 */
    function selectOf(label, value, options, onPick, title) {
      const select = h(
        'select',
        {
          className: 'mlp-select',
          value,
          'aria-label': label,
          onChange: (e) => onPick(e.target.value),
        },
        options.map((opt) => h('option', { key: opt.id, value: opt.id }, opt.label)),
      );
      return h(
        'div',
        { className: 'mlp-group' },
        h('span', { className: 'mlp-group-label' }, label),
        tip(title, select, 'bottom'),
      );
    }

    /* 汇总筛选 → RPC 查询体（纯函数，digestQuery 的单点） */
    function digestFilterToQuery(filter) {
      const f = {};
      if (filter.lecture) f.lecture = filter.lecture;
      if (filter.difficulty) f.difficulty = filter.difficulty;
      f.scope = filter.scope === 'wrongbook' ? 'wrongbook' : 'all';
      return f;
    }

    /* ── Toast 域：三态反馈队列（success/info 自动消除，error/sticky 保留至手动关闭） ── */

    function useToast() {
      const [toasts, setToasts] = useState([]);
      const toastSeqRef = useRef(0);
      const toastTimersRef = useRef({});
      /* 面板卸载时把自动消除的定时器一起收掉，别让 3.2s 后的 dismissToast 落到已卸载的面板上 */
      useEffect(
        () => () => {
          const timers = toastTimersRef.current;
          Object.keys(timers).forEach((id) => clearTimeout(timers[id]));
          toastTimersRef.current = {};
        },
        [],
      );
      const dismissToast = useCallback((id) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
        const timer = toastTimersRef.current[id];
        if (timer) {
          clearTimeout(timer);
          delete toastTimersRef.current[id];
        }
      }, []);
      const pushToast = useCallback(
        (text, tone, opts) => {
          const id = ++toastSeqRef.current;
          const kind = tone === 'error' || tone === 'success' || tone === 'info' ? tone : 'info';
          const sticky = !!(opts && opts.sticky) || kind === 'error';
          const action = opts && opts.action ? opts.action : null;
          setToasts((prev) => [...prev.slice(-3), { id, tone: kind, text: String(text), sticky, action }]);
          if (!sticky) {
            toastTimersRef.current[id] = setTimeout(() => dismissToast(id), 3200);
          }
          return id;
        },
        [dismissToast],
      );
      return { toasts, pushToast, dismissToast };
    }

    /* ── 布局域：侧栏开合 / 面板内全屏 / 四条工具栏折叠，全部持久化 ── */
    function useLayoutState() {
      const [sidebarOpen, setSidebarOpen] = useState(() => readLS(LS.sidebar, '1') !== '0');
      const [fullscreen, setFullscreen] = useState(() => readLS(LS.fullscreen, '0') === '1');
      const [bars, setBars] = useState(readBars);
      const toggleSidebar = useCallback(
        (next) => {
          const value = typeof next === 'boolean' ? next : !sidebarOpen;
          setSidebarOpen(value);
          writeLS(LS.sidebar, value ? '1' : '0');
        },
        [sidebarOpen],
      );
      const toggleFullscreen = useCallback(
        (next) => {
          const value = typeof next === 'boolean' ? next : !fullscreen;
          setFullscreen(value);
          writeLS(LS.fullscreen, value ? '1' : '0');
        },
        [fullscreen],
      );
      const toggleBar = useCallback(
        (name) => {
          /* 全屏时四条工具栏一律收起（isBarCollapsed 把 fullscreen 并进来），这里的展开按钮
           * 点了界面毫无变化，却把这一条写成折叠落进 mlp.panel.bars，退出全屏后那条还收着。
           * 全屏下直接返回：不叠个人折叠标记，也不写盘，退出全屏按 bars 原样恢复。 */
          if (fullscreen) return;
          setBars((prev) => {
            const obj = {};
            obj[name] = !prev[name];
            const next = Object.assign({}, prev, obj);
            writeLS(LS.bars, JSON.stringify(next));
            return next;
          });
        },
        [fullscreen],
      );
      const isBarCollapsed = (name) => !!(bars[name] || fullscreen);
      return {
        sidebarOpen,
        fullscreen,
        bars,
        toggleSidebar,
        toggleFullscreen,
        toggleBar,
        isBarCollapsed,
        setSidebarOpen,
        setFullscreen,
      };
    }

    /* ── 页签/正文/桥域（TK-32 试点）：正文页签集合与活动页签、每页签一份桥与 iframe 节点、
     * 切/关页签时的阅读位置与选区恢复。全量域拆分见批次4 TK-168，本条只抽这一域。
     * 回传对象在主函数里按同名解构，主函数其余代码（以及 tests/client 里切函数体来执行的
     * closeDoc / renderDocBody 探针）看见的标识符与抽 hook 前一致。
     * deps 是本域动作要用的跨域状态：活动讲次、讲内目录缓存与目录两态、页签所属面、篇内搜索命中。 */
    function usePanelDocs(deps) {
      const { setActiveKey, tocCacheRef, setTocItems, setTocReady, setTab, setSearchHits, setSearchIndex } = deps;
      /* 正文区页签（多窗口）：讲次页签与题目汇总页签共用一条页签栏，已经打开的再点一次只切过去，
       * 不重建正文。每条记录：
       * { id, kind:'lecture'|'digest', key, title, url, ready, blocks, caps, anchor, error, pending }。
       * 查询结果占的是侧栏的搜索视图，不落页签，所以 kind 只有这两种（readSavedTabs 也只认这两种）。
       * 每份正文的 iframe 一直挂着（隐藏而不卸载），切页签时滚动位置和阅读状态都还在。 */
      const [docTabs, setDocTabs] = useState([]);
      const [docActive, setDocActive] = useState('');
      const bridgeRef = useRef(NO_BRIDGE);
      /* 每个页签一份桥、一个 iframe 节点、一份待跳：消息按 iframe 窗口来源区分，
       * 谁的正文动就更新谁的记录，互不串台。 */
      const frameMapRef = useRef(new Map());
      const bridgesRef = useRef(new Map());
      const handlersRef = useRef({});
      const docTabsRef = useRef([]);
      const docActiveRef = useRef('');
      const docSeqRef = useRef(0);
      /* 本会话里开过页签：用来区分「刚打开、记忆还没恢复」和「用户把页签全关了」 */
      const docHadTabsRef = useRef(false);
      /* 正文选区监听注销句柄：按页签存，关页签或卸载时移除 */
      const selCleanupRef = useRef(new Map());
      /* 当前阅读块（progress 上报维护）：书签与标记按它取位置，不再是 blocks[0] */
      const posRef = useRef({ blockId: '', anchor: '', scrollRatio: 0 });
      /* 每个页签自己的阅读块：切页签时把它换回来，加书签/标记才不会落到上一讲的块上 */
      const docPosRef = useRef(new Map());
      /* 正文选区快照：点面板按钮会夺走焦点，选区在这里留一份给「标记」用 */
      const selRef = useRef(null);
      /* 活动页签的记录与派生值：就绪、块清单、当前节、能力清单都按活动页签取 */
      const activeDoc = (docTabs || []).find((item) => item.id === docActive) || null;
      const ready = !!(activeDoc && activeDoc.ready);
      const blocks = (activeDoc && activeDoc.blocks) || [];
      const activeAnchor = (activeDoc && activeDoc.anchor) || '';
      const capabilities = (activeDoc && activeDoc.caps) || [];
      docTabsRef.current = docTabs;
      docActiveRef.current = docActive;

      /* 一个页签一份桥：首次用到时建，绑定后只认自己那个 iframe 窗口的消息 */
      const bridgeFor = useCallback((id) => {
        if (!id) return NO_BRIDGE;
        const existed = bridgesRef.current.get(id);
        if (existed) return existed;
        /* 已关闭的页签不再建桥。onFrameLoad 的 120ms 与 ready 补跳的 160ms 定时器可能在
         * 关页签之后才跑到，那时再建桥会多出一份桥对象与一个 window message 监听，闭包持有面板
         * 状态直到面板卸载；反复开关时数量线性增长。 */
        if (!docTabsRef.current.some((item) => item.id === id)) return NO_BRIDGE;
        const bridge = createBridge(() => frameMapRef.current.get(id) || null);
        bridge.bind();
        bridge.onReady((payload) => handlersRef.current.ready(id, payload));
        bridge.onProgress((payload) => handlersRef.current.progress(id, payload));
        bridge.onViewport((payload) => handlersRef.current.viewport(id, payload));
        bridge.onPackChanged((payload) => handlersRef.current.packChanged(payload));
        bridge.onWrongbookAdd((payload, mid) => handlersRef.current.wrongbookAdd(id, payload, mid));
        bridge.onMarkAdd((payload, mid) => handlersRef.current.markAdd(id, payload, mid));
        bridge.onMarkRemove((payload, mid) => handlersRef.current.markRemove(id, payload, mid));
        bridgesRef.current.set(id, bridge);
        return bridge;
      }, []);
      /* 面板侧的 send/request 一律发给活动页签；一个页签都没有时落到空桥（不抛错、不等待）。
       * 只在提交后改指向，不在渲染期间建桥挂监听。 */
      useEffect(() => {
        bridgeRef.current = docActive ? bridgeFor(docActive) : NO_BRIDGE;
      }, [docActive, bridgeFor]);

      /* 活动页签的 iframe 节点；隐藏页签的节点留在 frameMapRef 里，切回来直接复用 */
      const activeFrame = useCallback(() => frameMapRef.current.get(docActiveRef.current) || null, []);

      /* ── 页签管理：新建、切换、关闭 ── */
      const patchDoc = useCallback((id, patch) => {
        if (!id) return;
        setDocTabs((prev) => prev.map((item) => (item.id === id ? Object.assign({}, item, patch) : item)));
      }, []);
      const patchActive = useCallback((patch) => patchDoc(docActiveRef.current, patch), [patchDoc]);
      /* 切页签：先改 ref，同一轮后续同步代码读到的就是新页签 */
      const activateDoc = useCallback((id) => {
        if (!id) return;
        const doc = docTabsRef.current.find((item) => item.id === id);
        if (!doc) return;
        const prevId = docActiveRef.current;
        docActiveRef.current = id;
        setDocActive(id);
        if (doc.kind === 'lecture' && doc.key) {
          setActiveKey(doc.key);
          writeLS(LS.lecture, doc.key);
          /* 讲内目录跟着页签一起换：缓存里有就直接换上，没有就等这份正文 ready 后补 */
          const cached = tocCacheRef.current.get(doc.key);
          setTocItems(cached ? cached.items || [] : []);
          setTocReady(!!cached);
        }
        /* 讲次页签承诺的是正文。页签上开着本讲题目汇总时，点页签要回到正文面
         * （与 openLecture 同口径）；汇总面只从「本讲题目汇总」按钮进。 */
        if (doc.kind === 'lecture' && doc.view !== 'reader') patchDoc(id, { view: 'reader' });
        /* 阅读块与选区快照也按页签取回：加书签、加标记要落在这一讲自己的位置上。
         * 与 closeDoc 的顺位激活同一段口径，两处都只碰 posRef/selRef/docPosRef。 */
        posRef.current = docPosRef.current.get(id) || { blockId: '', anchor: '', scrollRatio: 0 };
        selRef.current = null;
        /* 切到题目汇总页：侧栏给汇总概览；切回讲次：侧栏回到总目录 */
        setTab((prev) => {
          if (doc.kind === 'digest') return TAB_DIGEST;
          return prev === TAB_DIGEST ? 'toc' : prev;
        });
        /* 页签之间不共用命中：切过去先清空，对应的正文 ready 会补回来 */
        setSearchHits([]);
        setSearchIndex(0);
        /* 被切走的那份正文还挂着上一次搜索的高亮与导航条，而导航条只属于活动页签，
         * 用户切回来面对满屏黄色却找不到「清除」。给它补一条空词搜索，让正文自己把高亮拆掉。
         * 只在它已经有桥时发（搜过的页签必有），不为了清高亮新建一份桥。 */
        if (prevId && prevId !== id) {
          const stale = bridgesRef.current.get(prevId);
          if (stale) stale.request('search', { query: '', limit: 1 }, 2000);
        }
      }, []);
      /* 关页签：正文 Blob 与桥一起释放；关的是活动页签就顺位激活右邻（没有右邻取左邻）。
       * 顺位激活与切页签同口径：阅读位置与选区快照一起换，否则书签会取到刚关掉那一讲的块。 */
      const closeDoc = useCallback((id) => {
        const list = docTabsRef.current;
        const doc = list.find((item) => item.id === id);
        if (!doc) return;
        if (doc.url) URL.revokeObjectURL(doc.url);
        /* 关页签只把正文置 dirty——Blob 释放、重开重取，host 的 key+mtime
         * 缓存条目不动（不向 host 发淘汰请求），重取命中即无读盘。该讲的阅读位置按讲次留一份
         * 并标 dirty，重开时新页签直接接上，取位不必等 progress 上报；页签级条目随页签收掉，
         * 不留悬挂键。只用本函数已有的 ref，不引入新名字（tk003 固定桩作用域）。 */
        if (doc.kind === 'lecture' && doc.key) {
          const retained = docPosRef.current.get(id);
          if (retained) docPosRef.current.set('L:' + doc.key, Object.assign({ dirty: true }, retained));
        }
        docPosRef.current.delete(id);
        const bridge = bridgesRef.current.get(id);
        if (bridge) {
          /* 连在飞请求一起收掉（作废的 request 按超时口径回 null），别让它们各自等超时 */
          if (typeof bridge.dispose === 'function') bridge.dispose();
          else bridge.unbind();
          bridgesRef.current.delete(id);
        }
        frameMapRef.current.delete(id);
        const cleanup = selCleanupRef.current.get(id);
        if (cleanup) {
          cleanup();
          selCleanupRef.current.delete(id);
        }
        const index = list.indexOf(doc);
        const rest = list.filter((item) => item.id !== id);
        setDocTabs(rest);
        if (docActiveRef.current === id) {
          const next = rest[Math.min(index, rest.length - 1)] || null;
          docActiveRef.current = next ? next.id : '';
          setDocActive(next ? next.id : '');
          /* 一个页签都不剩时也归零：残留的阅读块不能再给下一份书签用 */
          posRef.current = docPosRef.current.get(next ? next.id : '') || { blockId: '', anchor: '', scrollRatio: 0 };
          selRef.current = null;
          if (next && next.kind === 'lecture' && next.key) {
            setActiveKey(next.key);
            writeLS(LS.lecture, next.key);
          }
        }
      }, []);

      /* 正文 iframe 常驻上限（LRU）。次序按「最近激活」排，活动页签挪到队尾；
       * 超出上限就从队首卸载最久未用的那一份——只清 url/ready/loading 并置 dirty，
       * 阅读位置（docPosRef）、锚点与块清单都留着，正文层回到封面、iframe 随之卸载。
       * 切回来时「活动页签缺正文就补取」那条 effect 重取，走 host 的 key+mtime 缓存
       * 命中即无读盘；存下的位置写进 pending，由 ready 处理器补跳，不弹续读提示。 */
      const frameOrderRef = useRef([]);
      useEffect(() => {
        const list = docTabsRef.current;
        const ids = list.filter((item) => item && item.kind === 'lecture').map((item) => item.id);
        const order = frameOrderRef.current.filter((id) => ids.indexOf(id) >= 0);
        ids.forEach((id) => {
          if (order.indexOf(id) < 0) order.push(id);
        });
        const active = docActiveRef.current;
        const at = order.indexOf(active);
        if (at >= 0) {
          order.splice(at, 1);
          order.push(active);
        }
        frameOrderRef.current = order;
        const resident = order.filter((id) => {
          const doc = list.find((item) => item.id === id);
          return !!(doc && doc.url);
        });
        if (resident.length <= DOC_FRAME_LIMIT) return;
        resident.slice(0, resident.length - DOC_FRAME_LIMIT).forEach((id) => {
          if (id === active) return;
          const doc = list.find((item) => item.id === id);
          if (!doc || !doc.url) return;
          URL.revokeObjectURL(doc.url);
          const pos = docPosRef.current.get(id);
          patchDoc(id, {
            url: '',
            ready: false,
            loading: false,
            dirty: true,
            pending:
              pos && (pos.blockId || pos.anchor) ? { blockId: pos.blockId || '', anchor: pos.anchor || '' } : null,
          });
        });
      }, [docTabs, docActive, patchDoc]);

      /* 进度写盘失败原来是一个 `.catch(() => {})`，盘满或权限出错时
       * 用户看着「已读到这里」却什么都没存下来，控制台也查不到。这里把失败置成一份状态：
       * 状态栏读 progressStatus 给一次「进度未能保存」，下一次写盘成功就清掉。 */
      const [progressSaveFailed, setProgressSaveFailed] = useState(false);
      const progressStatus = progressSaveFailed ? '进度未能保存' : '';

      return {
        docTabs,
        setDocTabs,
        docActive,
        setDocActive,
        bridgeRef,
        frameMapRef,
        bridgesRef,
        handlersRef,
        docTabsRef,
        docActiveRef,
        docSeqRef,
        docHadTabsRef,
        selCleanupRef,
        posRef,
        docPosRef,
        selRef,
        activeDoc,
        ready,
        blocks,
        activeAnchor,
        capabilities,
        bridgeFor,
        activeFrame,
        progressStatus,
        setProgressSaveFailed,
        patchDoc,
        patchActive,
        activateDoc,
        closeDoc,
      };
    }

    /* Toast 栈视图：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */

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
            const groupActive =
              group.head.anchor === activeAnchor || group.rows.some((row) => row.anchor === activeAnchor);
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
                    className: cn(
                      'mlp-toc-head',
                      headActive && 'is-active',
                      !headActive && groupActive && 'is-ancestor',
                    ),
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
                      className: cn(
                        'mlp-toc-row',
                        row.level === 4 && 'is-sub',
                        row.anchor === activeAnchor && 'is-active',
                      ),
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
      const filterBar = h(
        'div',
        { className: 'mlp-filters' },
        selectOf(
          '难度',
          filter.difficulty,
          DIGEST_DIFFICULTY,
          (value) => onFilter({ difficulty: value }),
          '按难度筛选例题',
        ),
        selectOf(
          '讲次',
          filter.lecture,
          [{ id: '', label: '全部讲次' }].concat(lectures.map((l) => ({ id: l.key, label: lectureLabelOf(l) }))),
          (value) => onFilter({ lecture: value }),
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
          h(
            'div',
            { className: 'mlp-empty' },
            filter.difficulty || filter.lecture ? lt('emptyExamples') : '没有例题记录',
          ),
        );
      }
      const total = Number(examples.total) || list.length;
      const shown = list.slice(0, exampleLimit);
      return h(
        'div',
        null,
        head,
        filterBar,
        h(
          'div',
          { className: 'mlp-chapter' },
          '例题 ' + total + ' 条 · 已显示 ' + shown.length + ' 条' + (examplesLoading ? ' · 刷新中…' : ''),
        ),
        shown.map((item, i) => {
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
            { className: 'mlp-exrow', key: (item.lecture || '') + (item.blockId || '') + i },
            tip(
              rowTip,
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-item',
                  onClick: () => onJump(item.lecture, item.blockId, item.anchor),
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
                  onClick: () => onCollect(item),
                },
                collected ? '已收录' : '＋错题',
              ),
            ),
          );
        }),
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
       * 原先 !entries.length 先吃掉「条目为空」的全部情况，后面的三元再判 entries.length，
       * 收题引导那一支永远走不到；这里按语义分开判，全局无题才显收题引导。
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
            ),
          ),
        ),
      );
      /* 区块顺序：全部讲次态保留复习队列前置（F9 意图）；窄态本讲错题在前，聚焦本讲 */
      return h(
        'div',
        null,
        head,
        filterBar,
        h('div', { className: 'mlp-chapter' }, countRow),
        scoped
          ? h(
              'div',
              { className: 'mlp-wb-sum' },
              '全部讲次 收录 ' +
                total +
                ' · 已掌握 ' +
                (wrongbook.mastered || 0) +
                ' · 待复习 ' +
                (wrongbook.pending || 0),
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
        h('div', { className: 'mlp-chapter' }, '标记 ' + list.length + ' 条' + (loading ? ' · 刷新中…' : '')),
        list.map((entry) => {
          const editing = noteEdit && noteEdit.kind === 'mark' && noteEdit.id === entry.id;
          const quote = entry.quote || '';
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
      const stateViewportRef = useRef(new Map());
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
          /* 跨讲跳转与续读：新文档就绪后再发，并校验回包 */
          const pending = doc && doc.pending;
          if (pending && (pending.blockId || pending.anchor)) {
            patchDoc(docId, { pending: null });
            later(() => {
              jumpToBlock(pending.blockId || '', pending.anchor || '', docId).then((ok) => {
                if (!ok) return;
                if (pending.anchor) patchDoc(docId, { anchor: pending.anchor });
                if (pending.resume) pushToast('已回到上次读到的位置', 'info');
              });
            }, 160);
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
          /* 计时器与待写数据按讲次分开。任何一讲的上报只重启自己那条防抖，
           * 在两讲之间快速滚动（1.5s 内各滚一次）时，两讲的进度都要能落盘。 */
          const queued = progressTimersRef.current.get(key);
          if (queued && queued.timer) clearTimeout(queued.timer);
          const payloadNext = {
            anchor: payload.anchor || '',
            blockId: payload.blockId || '',
            scrollRatio: payload.scrollRatio || 0,
          };
          const timer = setTimeout(() => {
            progressTimersRef.current.delete(key);
            api
              .patchSidecar('progress', (data) => {
                data.lectures = data.lectures || {};
                data.lectures[key] = Object.assign({}, payloadNext, { updatedAt: nowIso() });
                return data;
              })
              .then(() => setProgressSaveFailed(false))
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
          if (panel.stateReportRef && typeof panel.stateReportRef.current === 'function')
            panel.stateReportRef.current();
        },
        packChanged(payload) {
          /* task-18：iframe 的 pack-changed 只作同步通报；风格持久化与面板状态只由面板动作写入，
           * 恶意正文脚本不能借这条消息写宿主 localStorage 或改面板风格。 */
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
          panel.markBlock(payload && payload.color);
        },
        /* 右键菜单点删除：把这条标记从 sidecar 与正文里一起摘掉 */
        markRemove(docId, payload) {
          if (docId !== docActiveRef.current) return;
          panel.deleteMarkById(payload && payload.markId);
        },
        /* 正文选区快照（桥 selection 上报）：只有活动页签才覆盖面板当前选区 */
        selection(docId, payload) {
          const picked =
            payload && payload.blockId && payload.quote
              ? {
                  blockId: payload.blockId,
                  anchor: payload.anchor || '',
                  quote: payload.quote,
                  prefix: payload.prefix || '',
                  suffix: payload.suffix || '',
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

      /* 卸载：注销所有正文选区监听、解绑所有页签的桥、释放全部正文 Blob URL。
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
          docTabsRef.current.forEach((item) => {
            try {
              if (item.url) URL.revokeObjectURL(item.url);
            } catch {
              /* URL 已释放：重复释放忽略 */
            }
          });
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
          setRecognition(data && data.recognition ? data.recognition : null);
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

      /* 跳转统一走带 id 的 request；不传 docId 就发给活动页签。回包说没找到就提示。 */
      const jumpToBlock = useCallback(
        async (blockId, anchor, docId) => {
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
          const reply = await bridge.request('jump', { blockId: blockId || '', anchor: anchor || '' }, 4000);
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
      /* 每次正文就绪后按 sidecar 重放本讲标记：桥按 quote 在块内重定位句子。
       * 旧数据里把块 id 写进 quote 的条目定位必然失败，这里不提示、不阻断阅读。 */
      async function replayMarks(lectureKey, docId) {
        if (!lectureKey) return;
        let marks = null;
        try {
          marks = await api.readSidecar('marks');
        } catch {
          /* 标记读不到：这次不重放，阅读不受影响 */ return;
        }
        const entries = ((marks && marks.entries) || []).filter(
          (entry) => entry && entry.lecture === lectureKey && entry.blockId && entry.quote,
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
        const missed = replies.filter((reply) => !reply || reply.applied === false).length;
        /* 只有定位失败才提示：旧数据里把块 id 当 quote 写的条目必然落在这一类 */
        if (missed) pushToast('本讲有 ' + missed + ' 处标记没能在正文定位', 'error');
      }

      /* 取某一讲的正文并装进指定页签：单文件 → 注入嵌入样式与错题按钮脚本 → Blob → iframe。
       * 只有这一讲还没有正文时才调用（新开页签、恢复上次页签、切到还没加载过的页签）。
       * jump 有值就记成待跳；没有就按 progress 续读。 */
      const loadLectureDoc = useCallback(
        async (id, key, jump) => {
          if (!id || !key) return;
          const doc = docTabsRef.current.find((item) => item.id === id);
          if (doc && (doc.url || doc.loading)) return;
          patchDoc(id, { loading: true, error: null });
          try {
            /* 续读与取件并行：显式跳转时不必读进度 */
            const [file, progress] = await Promise.all([
              api.readLectureFile(key),
              jump ? Promise.resolve(null) : api.readSidecar('progress').catch(() => null),
            ]);
            const html = file && (file.html || file.text);
            if (!html) throw new Error('Host 没有返回单文件正文');
            /* 续读（A4）：这一讲有进度记录就跳回上次的块，位置在 ready 后消费 */
            if (!jump && progress && progress.lectures && progress.lectures[key]) {
              const resume = progress.lectures[key];
              if (resume && resume.blockId) {
                patchDoc(id, { pending: { blockId: resume.blockId, anchor: resume.anchor || '', resume: true } });
              }
            }
            /* 后台补取的页签只进目录缓存，不动面板正在显示的讲内目录 */
            applyToc(key, html, id !== docActiveRef.current);
            const state = rootThemeState(stateRef.current.pack, stateRef.current.theme);
            patchDoc(id, {
              url: URL.createObjectURL(readerBlob(html, state.packId, state.themeId)),
              loading: false,
            });
          } catch (err) {
            patchDoc(id, { error: err, loading: false });
          }
        },
        [applyToc, patchDoc],
      );

      /* 正文取件失败的重试：错误封面上的「重试」先把失败态清掉再取一次。
       * loadLectureDoc 见到 url/loading 会早退，所以这里把这两项一起清掉（失败态本身没留下 url，
       * 清一次防的是失败前那份旧 Blob）。 */
      const retryDoc = useCallback(
        (id) => {
          const doc = docTabsRef.current.find((item) => item.id === id);
          if (!doc || !doc.key) return;
          if (doc.url) URL.revokeObjectURL(doc.url);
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
            url: '',
            ready: false,
            blocks: [],
            caps: [],
            anchor: '',
            error: null,
            pending:
              jump && (jump.blockId || jump.anchor) ? { blockId: jump.blockId || '', anchor: jump.anchor || '' } : null,
          };
          /* 重开这一讲时接上关页签时留存的阅读位置（标 dirty 的那一份），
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
            if (item.kind === 'digest') return { id, kind: 'digest', title: '题目汇总页', ready: true };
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

      /* TK-204（D64 用户汇报②）：切回已经加载过的页签时正文丢位置——非活动正文层被 display:none
       * 压成 0×0 视口，Blink 在隐藏期间把子文档的滚动偏移夹回 0，切回来没有任何人补跳。
       * 这里只在页签切换那一刻（prevDocRef）把 docPosRef 里存的那一块重新定位：目标须是已就绪的
       * 讲次页签，且存过块 id 或锚点。跳转推到本帧提交之后（later(..., 0)），让阅读层先恢复可见，
       * 否则子文档还是 0×0，跳过去又被夹回 0。不沿用待办里那条续读标记——它成功后会弹
       * 「已回到上次读到的位置」，页签来回切就反复弹。 */
      const prevDocRef = useRef('');
      useEffect(() => {
        const previous = prevDocRef.current;
        prevDocRef.current = docActive;
        if (!docActive || docActive === previous) return;
        const doc = docTabsRef.current.find((item) => item.id === docActive);
        if (!doc || doc.kind !== 'lecture' || !doc.ready) return;
        const pos = docPosRef.current.get(doc.id);
        if (!pos || (!pos.blockId && !pos.anchor)) return;
        later(() => {
          jumpToBlock(pos.blockId || '', pos.anchor || '', doc.id);
        }, 0);
      }, [docActive, docTabs, jumpToBlock]);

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
      Object.assign(panel, {
        contractRef,
        capabilityListFor,
        hasCapability,
        progressTimersRef,
        stateViewportRef,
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
        prevDocRef,
        digestMode,
        digestLecture,
        onFrameLoad,
        choosePack,
        toggleTheme,
        onTocJump,
      });
    }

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

    function usePanelLearning(panel) {
      const {
        api,
        blocks,
        bookmarkDraft,
        bookmarkEntries,
        bridgeFor,
        bridgeRef,
        docActiveRef,
        docPosRef,
        docTabsRef,
        exampleFilter,
        hasCapability,
        hostPoke,
        lecturePop,
        markEntries,
        popFilter,
        posRef,
        pushToast,
        redoItem,
        selRef,
        setBookmarkDraft,
        setBookmarkEntries,
        setBookmarkError,
        setBookmarkLoading,
        setBookmarkSaving,
        setExampleLimit,
        setExamples,
        setExamplesLoading,
        setMarkEntries,
        setMarkError,
        setMarkLoading,
        setNoteEdit,
        setProgressData,
        setProgressError,
        setRedoItem,
        setWrongbook,
        setWrongbookEntries,
        setWrongbookEntriesError,
        setWrongbookIds,
        sideView,
        stateRef,
        tab,
        tocItems,
      } = panel;

      /* 例题列表取数序号守卫：旧响应晚到直接丢弃 */
      const examplesSeqRef = useRef(null);
      if (!examplesSeqRef.current) examplesSeqRef.current = createSeqGuard();
      /* 桥的 effect 依赖为空，正文按钮的写入函数从这里取最新的一份 */
      const wrongAddRef = useRef(null);
      /* 撤销条目缓存：面板层暂存（不进 edit-ops 栈） */
      const undoRef = useRef(null);
      /* 弹层焦点归还：记录触发按钮，关闭后把焦点还回去 */
      const modalTriggerRef = useRef({ bookmark: null, redo: null });
      /* 回退弹层的对话框节点（宿主 Modal 不可用时承载自绘层的焦点陷阱/Esc/归还） */
      const bookmarkDialogRef = useRef(null);
      const redoDialogRef = useRef(null);

      /* 回退弹层 a11y：宿主 Modal 不可用时，自绘层补焦点陷阱/Esc/焦点归还（宿主 Modal 自带） */
      useEffect(() => {
        const HostModal = hostComp('Modal');
        if (!bookmarkDraft || HostModal) return undefined;
        const root = bookmarkDialogRef.current;
        if (!root) return undefined;
        return attachModalA11y(root, {
          trigger: modalTriggerRef.current.bookmark,
          onClose: () => setBookmarkDraft(null),
        });
      }, [bookmarkDraft, hostPoke]);
      useEffect(() => {
        const HostModal = hostComp('Modal');
        if (!redoItem || HostModal) return undefined;
        const root = redoDialogRef.current;
        if (!root) return undefined;
        return attachModalA11y(root, { trigger: modalTriggerRef.current.redo, onClose: () => setRedoItem(null) });
      }, [redoItem, hostPoke]);

      const loadWrongbook = useCallback(async () => {
        try {
          setWrongbook(await api.wrongbookSummary());
        } catch (err) {
          setWrongbook({ error: errText(err) });
        }
      }, []);

      /* 已收录错题的 id 集合：例题列表据此显示「已收录」 */
      const refreshWrongbookIds = useCallback(async () => {
        try {
          const data = await api.readSidecar('wrongbook');
          const ids = ((data && data.entries) || []).map((entry) => entry && entry.id).filter(Boolean);
          setWrongbookIds(new Set(ids));
        } catch {
          /* 读不到就按未收录显示：点一次仍会按 id 判重 */
        }
      }, []);

      /* 例题取数：接讲次与难度筛选（控件在 task-28），一次回全量，列表按 exampleLimit 分页。 */
      const loadExamples = useCallback(async (filter) => {
        const query = filter || {};
        /* 序号守卫：连续切筛选时仅最新请求落渲染，旧响应晚到直接丢弃 */
        const seq = examplesSeqRef.current.next();
        setExamplesLoading(true);
        try {
          const data = await api.listExamples({ lecture: query.lecture || '', difficulty: query.difficulty || '' });
          if (!examplesSeqRef.current.isLatest(seq)) return;
          const list = Array.isArray(data) ? data : (data && (data.items || data.examples)) || [];
          const total = Number(data && (data.total || data.count)) || list.length;
          setExamples({ items: list, total });
          setExampleLimit(EXAMPLE_PAGE);
        } catch (err) {
          if (!examplesSeqRef.current.isLatest(seq)) return;
          setExamples({ error: errText(err) });
        } finally {
          if (examplesSeqRef.current.isLatest(seq)) setExamplesLoading(false);
        }
      }, []);

      /* 本文工具条「本讲例题」取数：页签列表按持久筛选取，本讲下拉按 popFilter 取（TK-45 两份互不写） */
      useEffect(() => {
        if (tab !== 'examples' && lecturePop !== 'examples') return;
        loadExamples(lecturePop === 'examples' ? popFilter : exampleFilter);
        refreshWrongbookIds();
      }, [tab, lecturePop, exampleFilter, popFilter, loadExamples, refreshWrongbookIds]);

      /* ── task-28：侧栏结果入口的取数（书签 / 标记 / 进度 / 错题条目） ── */
      const loadBookmarks = useCallback(async () => {
        setBookmarkLoading(true);
        setBookmarkError('');
        try {
          const data = await api.readSidecar('bookmarks');
          setBookmarkEntries(((data && data.entries) || []).slice().reverse());
        } catch (err) {
          setBookmarkEntries([]);
          setBookmarkError(errText(err));
        } finally {
          setBookmarkLoading(false);
        }
      }, []);

      const loadMarks = useCallback(async () => {
        setMarkLoading(true);
        setMarkError('');
        try {
          const data = await api.readSidecar('marks');
          setMarkEntries(((data && data.entries) || []).slice().reverse());
        } catch (err) {
          setMarkEntries([]);
          setMarkError(errText(err));
        } finally {
          setMarkLoading(false);
        }
      }, []);

      const loadProgress = useCallback(async () => {
        setProgressError('');
        try {
          const data = await api.readSidecar('progress');
          setProgressData((data && data.lectures) || {});
        } catch (err) {
          setProgressData({});
          setProgressError(errText(err));
        }
      }, []);

      const loadWrongbookEntries = useCallback(async () => {
        setWrongbookEntriesError('');
        try {
          const data = await api.readSidecar('wrongbook');
          const entries = ((data && data.entries) || []).slice().reverse();
          setWrongbookEntries(entries);
          setWrongbookIds(new Set(entries.map((entry) => entry && entry.id).filter(Boolean)));
        } catch (err) {
          setWrongbookEntries([]);
          setWrongbookEntriesError(errText(err));
        }
      }, []);

      useEffect(() => {
        if (sideView === 'bookmarks') loadBookmarks();
      }, [sideView, loadBookmarks]);
      useEffect(() => {
        if (sideView === 'marks') loadMarks();
      }, [sideView, loadMarks]);
      useEffect(() => {
        if (sideView === 'progress') loadProgress();
      }, [sideView, loadProgress]);
      /* 首屏就把两份列表取回来：书签弹层要知道当前位置是否已有书签，标记详情也在侧栏常看 */
      useEffect(() => {
        loadBookmarks();
        loadMarks();
      }, [loadBookmarks, loadMarks]);
      /* 进错题页签或打开本讲错题下拉就重新取：计数与条目都要跟着写入变 */
      useEffect(() => {
        if (tab !== 'wrongbook' && lecturePop !== 'wrongbook') return;
        loadWrongbook();
        loadWrongbookEntries();
      }, [tab, lecturePop, loadWrongbook, loadWrongbookEntries]);

      /* 行内改备注：书签与标记共用，写回带 expectedRevision（patchSidecar 负责） */
      const saveNote = useCallback(
        async (kind, id, value) => {
          const note = String(value == null ? '' : value);
          try {
            await api.patchSidecar(kind === 'mark' ? 'marks' : 'bookmarks', (data) => {
              data.entries = data.entries || [];
              const hit = data.entries.find((entry) => entry && entry.id === id);
              if (hit) hit.note = note;
              return data;
            });
            setNoteEdit(null);
            pushToast(note ? '备注已保存' : '备注已清空', 'success');
            if (kind === 'mark') loadMarks();
            else loadBookmarks();
          } catch (err) {
            pushToast('备注保存失败：' + errText(err), 'error');
          }
        },
        [loadMarks, loadBookmarks],
      );

      /* 标记的桥调用按条目所属讲次路由——活动页签可能已经换成别的讲次，发给活动页签的
       * remove/add 会落到不相关的正文上（或没有回包），侧栏与正文的高亮从此分裂。 */
      const markDocFor = useCallback(
        (lectureKey) =>
          (docTabsRef.current || []).find((doc) => doc && doc.kind === 'lecture' && doc.key === lectureKey) || null,
        [],
      );

      /* 撤销恢复标记后把高亮重放回那份正文，切回这一讲时不必再靠 ready 重放 */
      const replayMarkEntry = useCallback(
        (entry) => {
          if (!entry || !entry.lecture) return;
          const target = markDocFor(entry.lecture);
          if (!target) return;
          bridgeFor(target.id).request(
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
          );
        },
        [markDocFor, bridgeFor],
      );

      /* 撤销：把被删条目写回对应 sidecar；条目仅在面板层 undoRef 缓存，不进 edit-ops 栈 */
      const undoDeleteEntry = useCallback(
        async (kind, entryArg) => {
          try {
            /* 撤销条目以 undoRef 缓存为权威来源：闭包实参缺失/过期时回退缓存，避免捕获为空静默返回。 */
            const cached = undoRef.current;
            const kindResolved = kind || (cached && cached.kind) || 'bookmark';
            const entry = entryArg || (cached && cached.entry) || null;
            if (!entry) {
              console.error('[mlp] undo 撤销：未找到被删条目', { kind: kindResolved, cached });
              pushToast('撤销失败：未找到被删条目', 'error');
              return;
            }
            const sidecarKind = kindResolved === 'mark' ? 'marks' : 'bookmarks';
            const clean = normalizeRestoredEntry(kindResolved, entry);
            if (!clean || !clean.id) {
              console.error('[mlp] undo 撤销：条目数据不完整', { kind: kindResolved, entry });
              pushToast('撤销失败：条目数据不完整', 'error');
              return;
            }
            await api.patchSidecar(sidecarKind, (data) => {
              data.entries = data.entries || [];
              if (!data.entries.some((e) => e && e.id === clean.id)) data.entries.push(clean);
              return data;
            });
            undoRef.current = null;
            if (kindResolved === 'mark') replayMarkEntry(clean);
            pushToast('已撤销删除', 'success');
            if (kindResolved === 'mark') loadMarks();
            else loadBookmarks();
          } catch (err) {
            console.error('[mlp] undo 撤销写回失败', err);
            pushToast('撤销失败：' + errText(err), 'error');
          }
        },
        [loadMarks, loadBookmarks, pushToast, replayMarkEntry],
      );

      const deleteBookmark = useCallback(
        async (id) => {
          const entry = (bookmarkEntries || []).find((e) => e && e.id === id);
          try {
            await api.patchSidecar('bookmarks', (data) => {
              data.entries = (data.entries || []).filter((item) => item && item.id !== id);
              return data;
            });
            undoRef.current = { kind: 'bookmark', entry: entry || null };
            pushToast('书签已删除', 'info', {
              action: { label: '撤销', onAction: () => undoDeleteEntry('bookmark', entry) },
            });
            loadBookmarks();
          } catch (err) {
            pushToast('删除失败：' + errText(err), 'error');
          }
        },
        [bookmarkEntries, loadBookmarks, undoDeleteEntry, pushToast],
      );

      const deleteMark = useCallback(
        async (entry) => {
          if (!entry) return;
          try {
            await api.patchSidecar('marks', (data) => {
              data.entries = (data.entries || []).filter((item) => item && item.id !== entry.id);
              return data;
            });
            /* sidecar 删掉后让正文把这条高亮拆掉：发给这条标记所属讲次的页签，
             * 该讲没有打开的页签就跳过（切回那一讲时 ready 会按 sidecar 重放） */
            const target = markDocFor(entry.lecture);
            if (target) bridgeFor(target.id).request('mark', { action: 'remove', markId: entry.id }, 1500);
            undoRef.current = { kind: 'mark', entry };
            pushToast('标记已删除', 'info', {
              action: { label: '撤销', onAction: () => undoDeleteEntry('mark', entry) },
            });
            loadMarks();
          } catch (err) {
            pushToast('删除失败：' + errText(err), 'error');
          }
        },
        [markDocFor, bridgeFor, loadMarks, undoDeleteEntry, pushToast],
      );

      /* 右击已有标记 → 删除：侧栏列表里能对上就按条目删，对不上就按 id 删 */
      const deleteMarkById = useCallback(
        (markId) => {
          if (!markId) return;
          const entry = (markEntries || []).find((item) => item && item.id === markId) || { id: markId };
          deleteMark(entry);
        },
        [markEntries, deleteMark],
      );

      /* 右击已有标记 → 换颜色：sidecar 里改 color，正文里先拆旧高亮再按新色重放一次 */
      const recolorMark = useCallback(
        async (markId, color, docId) => {
          const next = color === 'amber' ? 'amber' : MARK_COLOR;
          if (!markId) return;
          let updated = null;
          try {
            await api.patchSidecar('marks', (data) => {
              data.entries = data.entries || [];
              const hit = data.entries.find((item) => item && item.id === markId);
              if (hit) {
                hit.color = next;
                updated = Object.assign({}, hit);
              }
              return data;
            });
          } catch (err) {
            pushToast('改颜色失败：' + errText(err), 'error');
            return;
          }
          if (!updated) {
            pushToast('这篇里已经没有这处标记了', 'error');
            loadMarks();
            return;
          }
          const bridge = docId ? bridgeFor(docId) : bridgeRef.current;
          await bridge.request('mark', { action: 'remove', markId: markId }, 1500);
          await bridge.request(
            'mark',
            {
              action: 'add',
              mark: {
                id: updated.id,
                blockId: updated.blockId,
                quote: updated.quote,
                prefix: updated.prefix || '',
                suffix: updated.suffix || '',
                color: updated.color,
              },
            },
            2000,
          );
          pushToast(next === 'amber' ? '已改成黄色' : '已改成绿色', 'success');
          loadMarks();
        },
        [bridgeFor, loadMarks, pushToast],
      );
      /* 掌握状态切换（B9） */
      const setWrongMastered = useCallback(
        async (entry, mastered) => {
          if (!entry) return;
          try {
            await api.patchSidecar('wrongbook', (data) => {
              data.entries = data.entries || [];
              const hit = data.entries.find((item) => item && item.id === entry.id);
              if (hit) hit.mastered = mastered;
              return data;
            });
            pushToast((mastered ? '已标记掌握：' : '已改回待复习：') + (entry.label || entry.blockId), 'success');
            loadWrongbook();
            loadWrongbookEntries();
          } catch (err) {
            pushToast('掌握状态保存失败：' + errText(err), 'error');
          }
        },
        [loadWrongbook, loadWrongbookEntries],
      );

      /* 重做遮罩里的判分：答对推进 stage 并拉长间隔，答错 stage 归零、lapses+1 */
      const gradeRedo = useCallback(
        async (entry, correct) => {
          if (!entry) return;
          try {
            await api.patchSidecar('wrongbook', (data) => {
              data.entries = data.entries || [];
              const hit = data.entries.find((item) => item && item.id === entry.id);
              if (hit) {
                const next = gradeEntry(hit, correct);
                hit.review = next.review;
                hit.mastered = next.mastered;
              }
              return data;
            });
            setRedoItem(null);
            pushToast(correct ? '答对：下次复习间隔拉长' : '答错：阶段归零，明天再来', correct ? 'success' : 'error');
            loadWrongbook();
            loadWrongbookEntries();
          } catch (err) {
            pushToast('排期保存失败：' + errText(err), 'error');
          }
        },
        [loadWrongbook, loadWrongbookEntries],
      );

      /* 错题写入：两条入口（面板例题列表、正文「＋错题本」按钮）共用。
       * id 固定 wb-{lecture}-{blockId}，同一例题只收录一次；排期从 +1 天开始。 */
      const addWrongEntry = useCallback(
        async (item) => {
          const lecture = item && item.lecture;
          const blockId = item && item.blockId;
          if (!lecture || !blockId) {
            pushToast('错题写入失败：缺少例题定位', 'error');
            return { ok: false, applied: false };
          }
          const id = 'wb-' + lecture + '-' + blockId;
          const label = String((item && item.label) || blockId);
          const difficulty = isDifficulty(item && item.difficulty) ? item.difficulty : '';
          let added = false;
          try {
            await api.patchSidecar('wrongbook', (data) => {
              data.entries = data.entries || [];
              if (data.entries.some((entry) => entry && entry.id === id)) return data;
              const entry = {
                id,
                lecture,
                blockId,
                label,
                addedAt: nowIso(),
                mastered: false,
                review: { stage: 0, dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), lapses: 0 },
              };
              if (difficulty) entry.difficulty = difficulty;
              data.entries.push(entry);
              added = true;
              return data;
            });
          } catch (err) {
            const reason = errText(err);
            pushToast('错题写入失败：' + reason, 'error');
            return { ok: false, applied: false, reason };
          }
          setWrongbookIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
          });
          if (added) {
            pushToast('已加入错题本：' + label, 'success');
            loadWrongbook();
          } else {
            pushToast('这道题已经在错题本里：' + label, 'info');
          }
          return { ok: true, applied: added };
        },
        [loadWrongbook],
      );
      /* 桥的 effect 依赖为空，正文按钮的写入走这个 ref 取最新的一份 */
      wrongAddRef.current = addWrongEntry;

      /* 书签落在当前阅读块（progress 上报的位置），不再是每讲第一块；
       * id 由讲次 + 真实块拼成，所以同一讲可以存多条。note 为可选备注（task-28 的输入层写入）。 */
      const addBookmark = useCallback(
        async (noteText) => {
          const key = stateRef.current.activeKey;
          if (!key) {
            pushToast('先打开一讲再加书签', 'error');
            return;
          }
          /* 取位走 bookmarkDraftOf：posRef 残留上一讲的块时按 docPosRef 换回本讲*/
          const draft = bookmarkDraftOf({
            lectureKey: key,
            pos: posRef.current,
            docPos: docPosRef.current.get(docActiveRef.current) || null,
            blocks,
            tocItems,
          });
          if (!draft) {
            pushToast('正文还没就绪，稍后再加书签', 'error');
            return;
          }
          const blockId = draft.blockId;
          const note = typeof noteText === 'string' ? noteText.trim() : '';
          const id = 'bm-' + key + '-' + blockId;
          let exists = false;
          let noted = false;
          try {
            await api.patchSidecar('bookmarks', (data) => {
              data.entries = data.entries || [];
              const hit = data.entries.find((entry) => entry && entry.id === id);
              if (hit) {
                exists = true;
                if (note && hit.note !== note) {
                  hit.note = note;
                  noted = true;
                }
                return data;
              }
              const entry = {
                id,
                lecture: key,
                blockId,
                anchor: draft.anchor,
                title: draft.title,
                createdAt: nowIso(),
              };
              if (note) entry.note = note;
              data.entries.push(entry);
              return data;
            });
            if (noted) pushToast('已更新书签备注', 'success');
            else if (exists) pushToast('该位置已有书签', 'info');
            else pushToast('已加书签：' + draft.title, 'success');
          } catch (err) {
            pushToast('书签写入失败：' + errText(err), 'error');
          }
        },
        [blocks, tocItems],
      );

      /* 点「书签」先开备注弹层（B2）：当前位置已有书签就把原备注带出来，可改可不改 */
      const openBookmarkDraft = useCallback(() => {
        modalTriggerRef.current.bookmark = (typeof document !== 'undefined' && document.activeElement) || null;
        const key = stateRef.current.activeKey;
        if (!key) {
          pushToast('先打开一讲再加书签', 'error');
          return;
        }
        /* 取位与落盘同源：弹层里看到的块就是真要写进去的块 */
        const draft = bookmarkDraftOf({
          lectureKey: key,
          pos: posRef.current,
          docPos: docPosRef.current.get(docActiveRef.current) || null,
          blocks,
          tocItems,
          bookmarkEntries,
        });
        if (!draft) {
          pushToast('正文还没就绪，稍后再加书签', 'error');
          return;
        }
        setBookmarkDraft(draft);
      }, [blocks, tocItems, bookmarkEntries]);

      /* 重做遮罩：记录触发按钮，关闭后焦点归还 */
      const openRedo = useCallback((entry) => {
        modalTriggerRef.current.redo = (typeof document !== 'undefined' && document.activeElement) || null;
        setRedoItem({ entry });
      }, []);

      const saveBookmarkDraft = useCallback(
        async (withNote) => {
          if (!bookmarkDraft) return;
          setBookmarkSaving(true);
          try {
            /* 改已有书签：只动备注，位置与标题不变 */
            if (bookmarkDraft.id) {
              if (withNote) await saveNote('bookmark', bookmarkDraft.id, bookmarkDraft.note || '');
              setBookmarkDraft(null);
              return;
            }
            await addBookmark(withNote ? bookmarkDraft.note || '' : '');
            setBookmarkDraft(null);
            loadBookmarks();
          } finally {
            setBookmarkSaving(false);
          }
        },
        [bookmarkDraft, addBookmark, loadBookmarks, saveNote],
      );

      /* 标记：选中正文文字后由正文右键菜单的绿/黄触发（mark-add 消息），颜色跟着消息走。
       * quote 取正文选区的真文本，带 prefix/suffix 各至多 32 字；不再多写 blockType（markEntry 不允许）。
       * 落盘后立刻发 mark{action:add} 让正文出现高亮，每次 ready 再按 sidecar 全量重放。 */
      const markBlock = useCallback(
        async (color) => {
          /* 正文没声明 mark 能力时不下笔（正文右键菜单这条入口也走这里），
           * 免得写进 sidecar 的标记在正文上根本没有对应的高亮实现。 */
          if (!hasCapability('mark')) {
            pushToast('标记不可用：当前正文没有声明 mark 能力', 'error');
            return;
          }
          const markColor = color === 'amber' ? 'amber' : MARK_COLOR;
          try {
            const key = stateRef.current.activeKey;
            if (!key) {
              console.error('[mlp] mark 标记：无当前讲次 activeKey');
              pushToast('标记失败：尚未打开任何一讲（activeKey 为空）', 'error');
              return;
            }
            /* 点面板按钮会夺走焦点，用桥上报的最后一份选区快照（task-18）。 */
            const picked = selRef.current;
            if (!picked) {
              pushToast('标记失败：未检测到正文选区（快照为空），先选中文字再点标记', 'error');
              return;
            }
            if (!picked.blockId) {
              pushToast('标记失败：选区定位不到所属块（blockId 为空）', 'error');
              return;
            }
            if (!picked.quote) {
              pushToast('标记失败：选区原文为空（quote 为空），换一段纯文字再标记', 'error');
              return;
            }
            /* 不再在面板跨 iframe 预检纯文本：先落 sidecar，桥 addMark 定位失败会回 applied:false 并提示。 */
            const id = 'mk-' + key + '-' + Date.now();
            let duplicate = false;
            /* 判重键带两侧上下文，同一块里两处相同句子各标一条 */
            const dedupeKey = markDedupeKey(picked);
            await api.patchSidecar('marks', (data) => {
              data.entries = data.entries || [];
              const dup = data.entries.some(
                (entry) => entry && entry.lecture === key && markDedupeKey(entry) === dedupeKey,
              );
              if (dup) {
                duplicate = true;
                return data;
              }
              data.entries.push({
                id,
                lecture: key,
                blockId: picked.blockId,
                quote: picked.quote,
                prefix: picked.prefix || '',
                suffix: picked.suffix || '',
                color: markColor,
                createdAt: nowIso(),
              });
              return data;
            });
            if (duplicate) {
              pushToast('这段文字已经标记过了', 'info');
              return;
            }
            const reply = await bridgeRef.current.request(
              'mark',
              {
                action: 'add',
                mark: {
                  id,
                  blockId: picked.blockId,
                  quote: picked.quote,
                  prefix: picked.prefix || '',
                  suffix: picked.suffix || '',
                  color: markColor,
                },
              },
              2500,
            );
            if (!reply) pushToast('标记已保存，正文没有回执', 'error');
            else if (reply.applied === false) pushToast('标记已保存，但正文里没能定位到这段文字', 'error');
            else
              pushToast(
                '已标记：' + (picked.quote.length > 20 ? picked.quote.slice(0, 20) + '…' : picked.quote),
                'success',
              );
            /* 本篇标记下拉与侧栏标记列表都要跟着更新 */
            loadMarks();
          } catch (err) {
            console.error('[mlp] mark 标记失败', err);
            pushToast('标记失败：' + errText(err), 'error');
          }
        },
        [pushToast, loadMarks, hasCapability],
      );
      Object.assign(panel, {
        examplesSeqRef,
        wrongAddRef,
        undoRef,
        modalTriggerRef,
        bookmarkDialogRef,
        redoDialogRef,
        loadWrongbook,
        refreshWrongbookIds,
        loadExamples,
        loadBookmarks,
        loadMarks,
        loadProgress,
        loadWrongbookEntries,
        saveNote,
        markDocFor,
        replayMarkEntry,
        undoDeleteEntry,
        deleteBookmark,
        deleteMark,
        deleteMarkById,
        recolorMark,
        setWrongMastered,
        gradeRedo,
        addWrongEntry,
        addBookmark,
        openBookmarkDraft,
        openRedo,
        saveBookmarkDraft,
        markBlock,
      });
    }

    function usePanelNavigation(panel) {
      const {
        activateDoc,
        activeKey,
        api,
        bridgeRef,
        digestMode,
        docActive,
        docActiveRef,
        docHadTabsRef,
        docSeqRef,
        docTabs,
        docTabsRef,
        exampleFilter,
        findText,
        folder,
        fullscreen,
        hasCapability,
        hostLayout,
        indexChapters,
        jumpToBlock,
        lecturePop,
        lectures,
        navLevel,
        openAndJump,
        panelEventRef,
        paneRef,
        patchActive,
        patchDoc,
        pushToast,
        queryOn,
        queryText,
        recognition,
        searchHits,
        searchIndex,
        setDocActive,
        setDocTabs,
        setFullscreen,
        setLecturePop,
        setNavLevel,
        setPopFilter,
        setQueryBusy,
        setQueryOn,
        setQueryResult,
        setRecogBusy,
        setRecognition,
        setSearchHits,
        setSearchIndex,
        setSideView,
        setTab,
        sideView,
        tab,
        tocItems,
        wrongbookFilter,
      } = panel;

      /* 跨讲查询取数序号守卫：与例题同口径，只让最新那次查询落渲染 */
      const querySeqRef = useRef(null);
      if (!querySeqRef.current) querySeqRef.current = createSeqGuard();
      /* 每讲目录与书面级各自的滚动位置 */
      const scrollRef = useRef({ book: 0 });

      const goLevel = useCallback((level) => {
        setNavLevel(level);
        writeLS(LS.level, level);
      }, []);

      /* 题目汇总页：正文区的一个页签，已经开着就切过去，不重复建。
       * 进来就停在汇总目录这一层（与讲次页 drill 到讲内目录同口径），
       * 从总目录档再点入口也回到汇总目录，不停在上一层。 */
      const openDigestTab = useCallback(() => {
        goLevel('lecture');
        const open = docTabsRef.current.find((item) => item.kind === 'digest');
        if (open) {
          activateDoc(open.id);
          return;
        }
        docSeqRef.current += 1;
        const id = 'doc' + docSeqRef.current;
        docTabsRef.current = docTabsRef.current.concat([
          {
            id,
            kind: 'digest',
            title: '题目汇总页',
            ready: true,
          },
        ]);
        setDocTabs(docTabsRef.current);
        docActiveRef.current = id;
        setDocActive(id);
        setTab(TAB_DIGEST);
      }, [activateDoc, goLevel]);

      /* 本讲题目汇总：不开新页签，把当前这一讲切到汇总那一面；返回就是切回正文。
       * 面叫 summary，页签 kind 才叫 digest——两个词各指一件事，读代码不必来回对照。 */
      const showLectureDigest = useCallback(() => {
        const doc = docTabsRef.current.find((item) => item.id === docActiveRef.current);
        if (!doc || doc.kind !== 'lecture') {
          pushToast('先打开一讲，再看本讲题目汇总', 'info');
          return;
        }
        patchDoc(doc.id, { view: 'summary' });
      }, [patchDoc, pushToast]);
      const backToLectureText = useCallback(() => {
        const doc = docTabsRef.current.find((item) => item.id === docActiveRef.current);
        if (doc && doc.kind === 'lecture') patchDoc(doc.id, { view: 'reader' });
      }, [patchDoc]);

      /* 页签写盘：开过哪些讲、哪个是活动页签。用户把页签全关了也照实记下来，下次不再恢复。 */
      useEffect(() => {
        if (!docTabs.length) {
          if (docHadTabsRef.current) writeLS(LS.docTabs, JSON.stringify({ active: 0, tabs: [] }));
          return;
        }
        docHadTabsRef.current = true;
        const active = docTabs.findIndex((item) => item.id === docActive);
        try {
          writeLS(
            LS.docTabs,
            JSON.stringify({
              active: active < 0 ? 0 : active,
              tabs: docTabs.map((item) => ({
                kind: item.kind === 'digest' ? 'digest' : 'lecture',
                key: item.key || '',
                view: item.view === 'summary' ? 'summary' : 'reader',
              })),
            }),
          );
        } catch {
          /* 页签落盘失败：这一轮照常用，下次开面板退回空封面 */
        }
      }, [docTabs, docActive]);

      /* 把六变量组合收成一个判别式。它是既有状态的派生值（不是新状态变量），
       * 侧栏面、导航头、页签行、例题行开关、滚动槽名都从它取。 */
      const view = useMemo(
        () =>
          resolveView({
            queryOn,
            sideView,
            tab,
            navLevel,
            digestMode,
            activeKey,
          }),
        [queryOn, sideView, tab, navLevel, digestMode, activeKey],
      );

      /* 侧栏滚动槽：槽名由判别式给出——讲内目录按讲次记，其余按 kind+页签+视图记。
       * 切到没记过的视图 scrollTop 从 0 开始，别把 200 条例题的位置带进 3 条书签。 */
      useEffect(() => {
        const el = paneRef.current;
        const slot = view.slot;
        if (el) el.scrollTop = scrollRef.current[slot] || 0;
        return () => {
          if (el) scrollRef.current[slot] = el.scrollTop;
        };
      }, [view.slot]);

      /* 全屏时 Esc 退出；按钮是主要出口，键盘作为补充 */
      useEffect(() => {
        if (!fullscreen) return undefined;
        const onKeyDown = (ev) => {
          if (ev.key === 'Escape') {
            setFullscreen(false);
            writeLS(LS.fullscreen, '0');
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [fullscreen]);

      /* 真全屏也收起 DSH 自己的侧栏：ctx.layout.toggleSidebar 只有 toggle，
       * 进入切一次、退出切回一次；面板卸载时先还原，避免用户回到对话页发现侧栏没了。 */
      useEffect(() => {
        const layout = hostLayout();
        if (!layout) return undefined;
        if (fullscreen && !hostSidebarCollapsed) {
          try {
            layout.toggleSidebar();
            hostSidebarCollapsed = true;
          } catch {
            /* 布局服务异常：只做面板内全屏 */
          }
        } else if (!fullscreen && hostSidebarCollapsed) {
          try {
            layout.toggleSidebar();
          } catch {
            /* 布局服务异常：这次没收起侧栏，无需还原 */
          }
          hostSidebarCollapsed = false;
        }
        return undefined;
      }, [fullscreen]);

      useEffect(
        () => () => {
          const layout = hostLayout();
          if (hostSidebarCollapsed && layout) {
            try {
              layout.toggleSidebar();
            } catch {
              /* 面板卸载时还原失败：侧栏状态已置回，不阻塞卸载 */
            }
            hostSidebarCollapsed = false;
          }
        },
        [],
      );

      /* 侧栏 / 全屏 / 单条工具栏：切换即写盘，重载后原样恢复（useLayoutState 内实现） */

      /* 汇总页的「返回总目录」只在页内回书面级层级。
       * 原先顺手激活最近一讲的正文页签，用户点一次就离开了汇总页；现在与讲次页的
       * 「返回总目录」同口径——只改 navLevel，侧栏换总目录，正文区与活动页签都不动。 */
      const backToCatalog = useCallback(() => {
        goLevel('book');
      }, [goLevel]);

      /* 篇内搜索：命中在 iframe 内高亮，命中块清单由正文回包（hits[].count/snippets）。
       * 关键词来自「阅读」组自己的输入框（findText），与侧栏「查询」那个跨讲检索框分开。
       * total 是命中块数，不是「处」：两样分开报。空查询要真的把正文高亮拆掉。 */
      const searchInLecture = useCallback(async () => {
        const bridge = bridgeRef.current;
        /* 正文没声明 search 能力时按钮已置灰，这里再挡一次——回车与旧的入口都走这条路，
         * 免得用户看不到按钮状态时又吃一条「没有回包」的超时错。 */
        if (!hasCapability('search')) {
          pushToast('本篇搜索不可用：当前正文没有声明 search 能力', 'error');
          return;
        }
        const text = findText.trim();
        if (!text) {
          await bridge.request('search', { query: '', limit: 1 }, 2000);
          setSearchHits([]);
          setSearchIndex(0);
          pushToast('已清除本篇搜索高亮', 'info');
          return;
        }
        const res = await bridge.request('search', { query: text, limit: 200 }, 4000);
        if (!res || res.ok === false) {
          pushToast('本篇搜索没有回包，先在左侧讲次里打开一讲', 'error');
          return;
        }
        const hits = Array.isArray(res.hits) ? res.hits : [];
        const blockCount = hits.length;
        const spotCount = hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0);
        setSearchHits(hits);
        setSearchIndex(0);
        if (!blockCount) {
          pushToast('本篇没有命中「' + text + '」', 'error');
          return;
        }
        pushToast('本篇命中 ' + blockCount + ' 块 / ' + spotCount + ' 处', 'info');
        const first = hits[0];
        if (first) {
          patchActive({ anchor: first.anchor || '' });
          jumpToBlock(first.blockId, first.anchor);
        }
      }, [findText, jumpToBlock, patchActive, hasCapability, pushToast]);

      /* 清除命中：正文拆高亮，面板两份状态一起清（B7） */
      const clearSearch = useCallback(async () => {
        await bridgeRef.current.request('search', { query: '', limit: 1 }, 2000);
        setSearchHits([]);
        setSearchIndex(0);
        pushToast('已清除本篇搜索高亮', 'info');
      }, []);

      /* 查询是临时态。视图按钮、页签按钮与「×」共用这一个退出动作，
       * 免得三条入口语义不一致（点视图/页签要真的离开查询面）。 */
      const exitQuery = useCallback(() => {
        setQueryOn(false);
        setQueryResult(null);
      }, []);

      /* 查询：结果直接铺在侧栏目录的位置上（不换页签、不占正文），导航头给「查询」+ 关闭叉。
       * 与 loadExamples 同口径的序号守卫——连续两次查询只让最新那次落渲染。
       * 用户「第3讲」回车后立刻改成「第5讲 例5.2」再回车，慢的那条旧结果晚到时直接丢弃，
       * 查询框里的文本与侧栏显示的命中不会对不上。 */
      const runQuery = useCallback(async () => {
        const text = queryText.trim();
        if (!text) {
          exitQuery();
          setQueryBusy(false);
          return;
        }
        const seq = querySeqRef.current.next();
        setQueryOn(true);
        setQueryBusy(true);
        setQueryResult(null);
        try {
          const result = await api.query(text);
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult(result || null);
        } catch (err) {
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult({ error: errText(err) });
        } finally {
          if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
        }
      }, [queryText, exitQuery]);

      /* 查询是临时态：点视图即退出（与「×」同语义）；TK-52 无命中不进搜索视图；
       * 落盘只写白名单内的值，读侧用同一个 isSideView。 */
      const switchSideView = useCallback(
        (next) => {
          if (!isSideView(next)) return;
          if (next === 'search' && !searchHits.length) return;
          setQueryOn(false);
          setQueryResult(null);
          setSideView(next);
          writeLS(LS.sideView, next);
        },
        [searchHits.length],
      );

      /* 命中只存在内存里（正文桥的回包不落盘），清空命中或重载后恢复到一个没有命中的
       * 搜索视图时，侧栏不留空视图——退回目录，用户不会对着空白猜"现在在哪个视图"。 */
      useEffect(() => {
        if (sideView === 'search' && !searchHits.length) switchSideView('toc');
      }, [sideView, searchHits, switchSideView]);

      /* 页签是临时态的另一半——查询结果占着侧栏时点页签，先退出查询再切页签。
       * 工具栏的页签组、键盘导航与键盘 Home/End 共用这一份。 */
      const pickTab = useCallback(
        (id) => {
          exitQuery();
          setTab(id);
          if (sideView !== 'toc') switchSideView('toc');
        },
        [exitQuery, sideView, switchSideView],
      );

      /* 本讲例题 / 本讲错题 / 本讲标记 三个下拉共用一套开关：同一个按钮再点一次收起。
       * 讲次锁在当前这一讲，难度/掌握沿用页签列表上次的选择，但这份筛选只进内存（popFilter），
       * 不回写 LS——下拉是浏览动作，原先它把讲次写进 example-filter/wrongbook-filter，切页签后列表只剩
       * 一讲、重载还是那一讲，用户会以为数据丢了。 */
      const toggleLecturePop = useCallback(
        (kind) => {
          if (lecturePop === kind) {
            setLecturePop(null);
            return;
          }
          if (!activeKey) {
            pushToast('先打开一讲，再看本讲的例题、错题与标记', 'info');
            return;
          }
          if (kind === 'examples') {
            setPopFilter({ lecture: activeKey, difficulty: exampleFilter.difficulty, mastered: '' });
          } else if (kind === 'wrongbook') {
            setPopFilter({
              lecture: activeKey,
              difficulty: wrongbookFilter.difficulty,
              mastered: wrongbookFilter.mastered,
            });
          } else if (kind === 'marks') {
            panel.loadMarks();
          }
          setLecturePop(kind);
        },
        [lecturePop, activeKey, exampleFilter, wrongbookFilter, panel.loadMarks, pushToast],
      );

      /* 下拉内换筛选只改内存，落盘仍是页签列表那一份*/
      const updatePopFilter = useCallback((patch) => {
        setPopFilter((prev) => Object.assign({}, prev, patch));
      }, []);

      /* 下拉里点一道题：先收起下拉再跳正文，免得浮层挡住要看的那一块 */
      const jumpFromLecturePop = useCallback(
        (lectureKey, blockId, anchor) => {
          setLecturePop(null);
          openAndJump(lectureKey, blockId, anchor);
        },
        [openAndJump],
      );

      /* 下拉的关法：再点按钮、按 Esc、点下拉外面。正文里的 pointerdown/Escape 由桥
       * panel-event 上报（task-18），这里只在弹层打开期间装回调和卸载时清掉。 */
      useEffect(() => {
        if (!lecturePop) return undefined;
        const onDown = (ev) => {
          const target = ev.target;
          if (!target || typeof target.closest !== 'function') return;
          if (target.closest('.mlp-lecp, .mlp-lecpop')) return;
          setLecturePop(null);
        };
        const onKey = (ev) => {
          if (ev.key === 'Escape') setLecturePop(null);
        };
        const onPanelEvent = (payload) => {
          const name = payload && payload.name;
          if (name === 'pointerdown' || name === 'escape') setLecturePop(null);
        };
        panel.panelEventRef = panelEventRef;
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        panelEventRef.current = onPanelEvent;
        return () => {
          panelEventRef.current = null;
          document.removeEventListener('mousedown', onDown, true);
          document.removeEventListener('keydown', onKey, true);
        };
      }, [lecturePop, panelEventRef]);

      /* 搜索命中：上一处 / 下一处 / 点列表项；导航后焦点落到当前命中行 */
      const gotoSearchHit = useCallback(
        (index) => {
          if (!searchHits.length) return;
          const next = Math.max(0, Math.min(searchHits.length - 1, index));
          setSearchIndex(next);
          const hit = searchHits[next];
          if (!hit) return;
          if (hit.anchor) patchActive({ anchor: hit.anchor });
          jumpToBlock(hit.blockId, hit.anchor);
          const row = paneRef.current && paneRef.current.querySelector('.mlp-hitrow.is-on');
          if (row && typeof row.focus === 'function') row.focus();
        },
        [searchHits, jumpToBlock, patchActive],
      );

      /* 搜索命中键盘遍历：方向键/ Home / End 在命中块间移动，焦点与落点随当前命中 */
      const searchBarKeyNav = useCallback(
        (e) => {
          if (!searchHits.length) return;
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            gotoSearchHit(searchIndex + 1);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            gotoSearchHit(searchIndex - 1);
          } else if (e.key === 'Home') {
            e.preventDefault();
            gotoSearchHit(0);
          } else if (e.key === 'End') {
            e.preventDefault();
            gotoSearchHit(searchHits.length - 1);
          }
        },
        [searchHits, searchIndex, gotoSearchHit],
      );

      /* 页签/视图组键盘导航：方向键循环、Home 首项、End 末项，选中后焦点跟随目标项 */
      const groupKeyNav = useCallback((items, activeId, onSelect, e) => {
        const ids = items.map((i) => i.id);
        const idx = ids.indexOf(activeId);
        let next = null;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = ids.length - 1;
        else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % ids.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = idx <= 0 ? ids.length - 1 : idx - 1;
        if (next == null) return;
        e.preventDefault();
        onSelect(ids[next]);
        const group = e.currentTarget;
        const target = group && group.children ? group.children[next] : null;
        if (target && typeof target.focus === 'function') target.focus();
      }, []);

      /* 识别报告：真实字段是 {dir, lectures, ignored, chapters, error?}，没有 matched；
       * 路径无效时 recognizeFolder 不抛错，只回 error:'directory-not-found'。 */
      const recognize = useCallback(async () => {
        setRecogBusy(true);
        try {
          writeLS(LS.dir, folder);
          const report = await api.recognizeFolder(folder);
          setRecognition(report || null);
          if (!report) {
            pushToast('识别失败：Host 没有返回报告', 'error');
            return;
          }
          if (report.error) {
            pushToast(
              report.error === 'directory-not-found'
                ? '识别失败：文件夹不存在或路径无效（' + (report.dir || folder) + '）'
                : '识别失败：' + report.error,
              'error',
            );
            return;
          }
          const lectureCount = (report.lectures || []).length;
          const ignoredCount = (report.ignored || []).length;
          const chapterCount = (report.chapters || []).length;
          pushToast(
            '识别完成：' +
              lectureCount +
              ' 讲 / ' +
              chapterCount +
              ' 章' +
              (ignoredCount ? ' · 忽略 ' + ignoredCount + ' 个非讲义文件' : ''),
            'success',
          );
        } catch (err) {
          pushToast('识别失败：' + errText(err), 'error');
        } finally {
          setRecogBusy(false);
        }
      }, [folder]);

      /* 章分组由索引章表驱动（缺章表时退识别报告的章表），章序与章名都取宿主值。
       * 讲次的 chapterId 为空、或落在章表之外（源目录新增章、映射没识别出来）时归「未分章」
       * 兜底组排末尾——原先按 ch1..ch5 白名单过滤，这些讲在总目录里整讲消失，
       * 而例题/查询/进度视图仍能打开它，用户看到的是「这讲丢了」。 */
      const chapters = useMemo(() => {
        const declared =
          indexChapters && indexChapters.length ? indexChapters : (recognition && recognition.chapters) || [];
        const groups = new Map();
        declared.forEach((c) => {
          if (c && c.id && !groups.has(c.id)) groups.set(c.id, { id: c.id, title: c.title || c.id, items: [] });
        });
        const rest = { id: 'ch0', title: '未分章', items: [] };
        (lectures || []).forEach((l) => {
          const hit = l && l.chapterId ? groups.get(l.chapterId) : null;
          if (hit) hit.items.push(l);
          else rest.items.push(l);
        });
        const list = Array.from(groups.values()).filter((g) => g.items.length);
        if (rest.items.length) list.push(rest);
        return list;
      }, [lectures, indexChapters, recognition]);

      /* 讲内目录分组：一级条目（节）带头，其后的子条目归入该组；组间留白、组内紧排 */
      const tocGroups = useMemo(() => {
        const groups = [];
        (tocItems || []).forEach((item) => {
          if (!groups.length || item.level === 1) {
            groups.push({ key: item.anchor, head: item, rows: [] });
          } else {
            groups[groups.length - 1].rows.push(item);
          }
        });
        return groups;
      }, [tocItems]);

      const activeEntry = (lectures || []).find((l) => l.key === activeKey) || null;
      Object.assign(panel, {
        querySeqRef,
        scrollRef,
        goLevel,
        openDigestTab,
        showLectureDigest,
        backToLectureText,
        view,
        backToCatalog,
        searchInLecture,
        clearSearch,
        exitQuery,
        runQuery,
        switchSideView,
        pickTab,
        toggleLecturePop,
        updatePopFilter,
        jumpFromLecturePop,
        gotoSearchHit,
        searchBarKeyNav,
        groupKeyNav,
        recognize,
        chapters,
        tocGroups,
        activeEntry,
      });
    }

    const PanelSidebar = memo(function PanelSidebar(props) {
      return props.children;
    });
    const PanelToolbar = memo(function PanelToolbar(props) {
      return props.children;
    });
    const PanelContent = memo(function PanelContent(props) {
      return props.children;
    });
    const PanelStatusBar = memo(function PanelStatusBar(props) {
      return props.children;
    });
    const PanelModals = memo(function PanelModals(props) {
      return h(React.Fragment, null, props.children);
    });

    function usePanelComposition(panel) {
      const {
        activateDoc,
        activeAnchor,
        activeDoc,
        activeEntry,
        activeKey,
        addWrongEntry,
        backToCatalog,
        backToLectureText,
        blocks,
        bookmarkDialogRef,
        bookmarkDraft,
        bookmarkEntries,
        bookmarkError,
        bookmarkFilter,
        bookmarkLoading,
        bookmarkSaving,
        chapters,
        choosePack,
        clearSearch,
        closeDoc,
        deleteBookmark,
        deleteMark,
        digest,
        digestBusy,
        digestError,
        digestFilter,
        digestFrameRef,
        digestMode,
        digestQuery,
        digestShownMs,
        digestSrc,
        digestTocGroups,
        dismissToast,
        docActive,
        docActiveRef,
        docTabs,
        docTabsRef,
        dueAll,
        exampleFilter,
        exampleLimit,
        examples,
        examplesLoading,
        exitQuery,
        findText,
        folder,
        frameMapRef,
        fullscreen,
        goLevel,
        gotoSearchHit,
        gradeRedo,
        groupKeyNav,
        hasCapability,
        isBarCollapsed,
        jumpFromLecturePop,
        jumpInDigest,
        katexCss,
        lecturePop,
        lectures,
        loadDigest,
        loadError,
        markEntries,
        markError,
        markFilter,
        markLoading,
        navLevel,
        noteEdit,
        onDigestLoad,
        onFrameLoad,
        onTocJump,
        openAndJump,
        openBookmarkDraft,
        openDigestTab,
        openLecture,
        openRedo,
        pack,
        paneRef,
        pickTab,
        popFilter,
        progressData,
        progressError,
        progressStatus,
        queryBusy,
        queryResult,
        queryText,
        ready,
        recogBusy,
        recognition,
        recognize,
        redoDialogRef,
        redoItem,
        retryDoc,
        runQuery,
        saveBookmarkDraft,
        saveNote,
        searchBarKeyNav,
        searchHits,
        searchInLecture,
        searchIndex,
        setBookmarkDraft,
        setBookmarkFilter,
        setDueAll,
        setExampleLimit,
        setFindText,
        setFolder,
        setMarkFilter,
        setNoteEdit,
        setQueryText,
        setRedoItem,
        setShowExamples,
        setWrongMastered,
        showExamples,
        showLectureDigest,
        sideView,
        sidebarOpen,
        switchSideView,
        tab,
        theme,
        toasts,
        tocGroups,
        tocReady,
        toggleBar,
        toggleFullscreen,
        toggleLecturePop,
        toggleSidebar,
        toggleTheme,
        updateDigestFilter,
        updateExampleFilter,
        updatePopFilter,
        updateWrongbookFilter,
        view,
        wrongbook,
        wrongbookEntries,
        wrongbookEntriesError,
        wrongbookFilter,
        wrongbookIds,
      } = panel;

      /* ── 左侧：书面级目录（15 讲）+ 第一行的题目汇总页 ── */
      function renderBookToc() {
        return h(BookTocList, {
          lectures,
          chapters,
          activeKey,
          loadError,
          onOpen: openLecture,
          onOpenDigest: openDigestTab,
          digestOn: !!(activeDoc && activeDoc.kind === 'digest'),
        });
      }

      /* ── 左侧：讲次级目录（正文单文件自带的那份，标签与公式原样搬过来） ── */
      function renderLectureToc() {
        return h(LectureTocList, {
          tocGroups,
          activeAnchor,
          activeKey,
          tocReady,
          showExamples,
          title: activeEntry ? activeEntry.title || activeEntry.outputFile || '' : '',
          onJump: onTocJump,
        });
      }

      /* 例题列表（B8）：难度分段 + 讲次筛选；行内带星标，分页「加载更多」，表头给总数。
       * withHead 为真（侧栏直接显示）时，列表顶上加一行「例题」，位置与「总目录」那行一样。
       * pop（本讲例题下拉）传入下拉自己那份筛选 { filter, onFilter }：页签列表仍用持久筛选。 */
      function renderExamples(onJumpOverride, withHead, pop) {
        return h(ExamplesList, {
          head: withHead ? h('div', { className: 'mlp-toc-title' }, '例题') : null,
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
       * dueAll / onMoreDue 控制到期队列的截断与放开；pop 同 renderExamples。 */
      function renderWrongbook(onJumpOverride, withHead, pop) {
        return h(WrongbookList, {
          head: withHead ? h('div', { className: 'mlp-toc-title' }, '错题') : null,
          wrongbook,
          entries: wrongbookEntries,
          error: wrongbookEntriesError,
          filter: pop ? pop.filter : wrongbookFilter,
          lectures,
          onFilter: pop ? pop.onFilter : updateWrongbookFilter,
          onJump: onJumpOverride || openAndJump,
          onMastered: setWrongMastered,
          onRedo: openRedo,
          lectureLabel: lectureLabelOf,
          dueAll,
          onMoreDue: () => setDueAll(true),
          onCollect: () => pickTab('examples'),
        });
      }

      /* 书签面板（B1）：讲次筛选 + 标题/备注关键字，行内改备注、删除、点击跳回 */
      function renderBookmarks() {
        return h(BookmarksList, {
          entries: bookmarkEntries,
          error: bookmarkError,
          loading: bookmarkLoading,
          filter: bookmarkFilter,
          lectures,
          noteEdit,
          onFilter: (patch) => setBookmarkFilter((prev) => Object.assign({}, prev, patch)),
          onJump: openAndJump,
          onDelete: deleteBookmark,
          onSaveNote: saveNote,
          onStartEdit: (entry) => setNoteEdit({ kind: 'bookmark', id: entry.id, value: entry.note || '' }),
          onEditValue: (entry, value) => setNoteEdit({ kind: 'bookmark', id: entry.id, value }),
          onCancelEdit: () => setNoteEdit(null),
          lectureLabel: lectureLabelOf,
        });
      }

      /* 标记面板（B3）：原文/备注/颜色 + 讲次与块定位；点击跳回并让正文高亮（重放已在 ready 做过） */
      function renderMarks() {
        return h(MarksList, {
          entries: markEntries,
          error: markError,
          loading: markLoading,
          filter: markFilter,
          lectures,
          noteEdit,
          onFilter: (patch) => setMarkFilter((prev) => Object.assign({}, prev, patch)),
          onJump: openAndJump,
          onDelete: deleteMark,
          onSaveNote: saveNote,
          onStartEdit: (entry) => setNoteEdit({ kind: 'mark', id: entry.id, value: entry.note || '' }),
          onEditValue: (entry, value) => setNoteEdit({ kind: 'mark', id: entry.id, value }),
          onCancelEdit: () => setNoteEdit(null),
          lectureLabel: lectureLabelOf,
        });
      }

      /* 进度与续读（B5）：每讲上次的块与百分比，一键「继续」 */
      function renderProgress() {
        return h(ProgressList, {
          data: progressData,
          error: progressError,
          lectures,
          onContinue: (row) => {
            openAndJump(row.key, row.blockId, row.anchor);
            switchSideView('toc');
          },
        });
      }

      /* 识别报告（B6）：讲次 / 章 / 非讲义文件清单，error 给路径提示 */
      function renderRecognition() {
        return h(RecognitionReport, { report: recognition, folder, busy: recogBusy, onRerun: recognize });
      }

      /* 篇内搜索命中列表（B7）：块 + 次数 + 片段，上一处/下一处/清除 */
      function renderSearchHits() {
        return h(SearchHitsList, {
          hits: searchHits,
          index: searchIndex,
          onGoto: gotoSearchHit,
          onClear: clearSearch,
          onKeyNav: searchBarKeyNav,
        });
      }

      /* 查询结果占侧栏目录：不看当前是哪个视图，先把结果铺上，叉掉再回原视图 */
      function renderQuery() {
        return h(QueryResultList, { result: queryResult, busy: queryBusy, onJump: openAndJump });
      }

      /* 题目汇总页的侧栏：标题「题目汇总页」+ 这份汇总的真目录，点一条滚到那道题 */
      function renderDigestPane() {
        return h(DigestTocPane, {
          groups: digestTocGroups,
          busy: digestBusy,
          error: digestError,
          onJump: jumpInDigest,
        });
      }

      /* 页签 → 渲染函数。目录按层级分派（书面级 / 讲次级）；例题与错题各带一行标题 */
      const PANES = {
        toc: () => (navLevel === 'lecture' ? renderLectureToc() : renderBookToc()),
        examples: () => renderExamples(null, true),
        digest: renderDigestPane,
        wrongbook: () => renderWrongbook(null, true),
      };
      /* 侧栏视图 → 渲染函数（task-28）；目录仍走 PANES，其余是结果入口 */
      const SIDE_PANES = {
        bookmarks: renderBookmarks,
        marks: renderMarks,
        progress: renderProgress,
        recognition: renderRecognition,
        search: renderSearchHits,
      };
      /* 侧栏面 → 渲染函数：键就是判别式给的 view.pane；目录两级各占一键，分派点不再自己判
       * navLevel。表外取值回落到总目录，与旧 paneFn 的 `|| PANES.toc` 同口径。 */
      const VIEW_PANES = Object.assign({}, PANES, SIDE_PANES, {
        query: renderQuery,
        lecture: renderLectureToc,
        booktoc: renderBookToc,
      });
      const paneFn = VIEW_PANES[view.pane] || PANES.toc;
      const pane = paneFn();
      const sideLabel = view.sideLabel;

      /* ── 阅读区 ── */
      const titleText = activeEntry ? activeEntry.title || activeEntry.outputFile : '高数讲义';
      /* 正文页签栏：讲次、题目汇总页、查询结果共用一条，一个页签一份正文。
       * 讲次页签写全名（第N讲 + 讲名）；同一个讲次再点一次只切过去；
       * × 只在两个以上页签时出现，免得只有一个时误关；单页签取件失败是例外——
       * 那时封面只有重试、没有别的出路，得让它也能关。 */
      const docTitleOf = (doc) => {
        if (doc.kind === 'digest') return '题目汇总页';
        const name = doc.title || doc.key || '';
        if (!doc.label) return name || '讲次';
        return name ? doc.label + ' ' + name : doc.label;
      };
      const docTitleText = activeDoc ? docTitleOf(activeDoc) : titleText;
      /* 正文页签与正文层的 id 一对一（页签 aria-controls ↔ 层 aria-labelledby 双向对齐）。
       * 一个面板实例只挂一份，两边都按页签 id 派生，不额外存状态。 */
      const docTabId = (id) => 'mlp-doctab-' + id;
      const docLayerId = (id) => 'mlp-doclayer-' + id;
      /* 题目汇总层与「题目汇总页」页签同样一对一。本讲汇总面没有独立页签（页签就是这一讲本身），
       * 那一面改用 aria-label 标注来源，否则读屏只听到一个没有名字的 tabpanel。 */
      const digestTabDoc = (docTabs || []).find((doc) => doc.kind === 'digest') || null;
      const digestTabId = digestTabDoc ? docTabId(digestTabDoc.id) : '';
      /* 页签栏的键盘模型复用 TK-85 的 groupKeyNav（方向键循环、Home/End），roving tabindex
       * 只让活动页签进 Tab 序列，× 用 tabIndex -1 移出（误按 Enter 不会关掉一讲）。
       * 组容器的子节点是 .mlp-doctab 容器（按钮 + ×），所以选中后按 id 把焦点落回按钮本身。 */
      const focusDocTab = (id) => {
        try {
          const node =
            typeof document !== 'undefined' && document.getElementById ? document.getElementById(docTabId(id)) : null;
          if (node && typeof node.focus === 'function') node.focus();
        } catch {
          /* 取不到节点就不动焦点：键盘切页签本身已经完成 */
        }
      };
      const docStripKeyNav = (e) => {
        groupKeyNav(
          docTabsRef.current.map((doc) => ({ id: doc.id })),
          docActiveRef.current,
          (id) => {
            exitQuery();
            activateDoc(id);
            focusDocTab(id);
          },
          e,
        );
      };
      const docStrip = h(
        'div',
        {
          className: 'mlp-docbar',
          role: 'tablist',
          'aria-label': '正文页签',
          /* 页签栏方向键在页签之间走（TAB 键只停在活动页签上） */
          onKeyDown: (e) => docStripKeyNav(e),
        },
        docTabs.length
          ? docTabs.map((doc) =>
              h(
                'div',
                {
                  key: doc.id,
                  className: cn('mlp-doctab', doc.id === docActive && 'is-on'),
                },
                tip(
                  doc.kind === 'lecture' ? doc.title || doc.key || '' : docTitleOf(doc),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      id: docTabId(doc.id),
                      className: 'mlp-doctab-btn',
                      tabIndex: doc.id === docActive ? 0 : -1,
                      'aria-selected': doc.id === docActive,
                      /* 汇总页签指向汇总层（它没有自己的正文层），其余页签指向自己那一层 */
                      'aria-controls': doc.kind === 'digest' ? 'mlp-doclayer-digest' : docLayerId(doc.id),
                      /* 查询结果占着侧栏时点页签，先退出查询态再切（两处入口同语义） */
                      onClick: () => {
                        exitQuery();
                        activateDoc(doc.id);
                      },
                    },
                    docTitleOf(doc),
                  ),
                ),
                docTabs.length > 1 || !!doc.error
                  ? tip(
                      '关闭这个页签',
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mlp-doctab-x',
                          'aria-label': '关闭页签',
                          tabIndex: -1,
                          onClick: (ev) => {
                            if (ev && ev.stopPropagation) ev.stopPropagation();
                            closeDoc(doc.id);
                          },
                        },
                        '×',
                      ),
                    )
                  : null,
              ),
            )
          : h('span', { className: 'mlp-docbar-empty' }, lt('emptyNoDocTab')),
      );
      /* 侧栏顶栏只写「第几讲」；完整标题挪到讲内目录顶部（见 LectureTocList 的 title） */
      const navLabel = activeEntry
        ? lectureLabelOf(activeEntry) || activeEntry.title || activeEntry.outputFile
        : '本讲';
      const tabLabel =
        tab === TAB_DIGEST
          ? '题目汇总页'
          : tab === 'toc'
            ? '总目录'
            : (TABS.find((item) => item.id === tab) || TABS[0]).label;
      /* 导航头的档位 → 按钮规格（判据在工厂层 navSpecOf），这里只递动作与讲次标签 */
      const navSpec = navSpecOf(view, {
        activeKey,
        lectureLabel: navLabel,
        onList: () => switchSideView('toc'),
        onDigestBack: backToCatalog,
        onDigestRestore: () => goLevel('lecture'),
        onLevelBack: () => goLevel('book'),
        onLectureBack: () => goLevel('lecture'),
      });
      /* 搜索视图按钮带命中数，无命中时置灰（「搜索 0」既说明数量也说明进不去） */
      const sideViewIdle = (item) => item.id === 'search' && !searchHits.length;
      const sideViewText = (item) => (item.id === 'search' ? item.label + ' ' + searchHits.length : item.label);
      /* 识别报告的真实字段是 lectures/ignored/chapters/error，没有 matched */
      const recognitionStatus = !recognition
        ? ''
        : recognition.error
          ? ' · 识别失败（' + (recognition.error === 'directory-not-found' ? '路径无效' : recognition.error) + '）'
          : ' · 已识别 ' + (recognition.lectures || []).length + ' 讲';
      /* 状态栏只留常驻计数（正文就绪/块数/识别态），操作反馈走 Toast 通道 */
      const lectureStatus = (ready ? '正文就绪 · ' + blocks.length + ' 块' : '正文加载中…') + recognitionStatus;
      /* 汇总页的状态条换成汇总自己的计数：题数、分片数、首屏耗时都由实测得出 */
      const digestStatus =
        '汇总 · ' +
        (digest
          ? digest.items + ' 题 · ' + digest.chunks + ' 片 / ' + (digest.totalBytes / 1048576).toFixed(1) + ' MiB'
          : digestBusy
            ? '加载中'
            : '未取数') +
        (digestShownMs ? ' · 首屏 ' + (digestShownMs / 1000).toFixed(2) + 's' : '');
      /* 状态栏跟着活动页签走：讲次报就绪块数，汇总报题数与分片；进度写盘失败时补一句提示 */
      const statusText = (digestMode ? digestStatus : lectureStatus) + (progressStatus ? ' · ' + progressStatus : '');

      /* 一个页签都没开时的封面 */
      const emptyCover = h(
        'div',
        { className: 'mlp-cover' },
        h('strong', null, lt('emptyNoDocTabs')),
        h('div', null, '在左侧总目录里点一讲，或者点第一行的题目汇总页。'),
      );

      /* 工具栏折叠后的窄条：一个虚线按钮就是展开入口，标题栏保留当前上下文。
       * 全屏时四条工具栏一律收起（isBarCollapsed 把 fullscreen 并进来），这时不给展开入口——
       * 点了界面毫无变化，却把这一条写成折叠落盘；退出全屏按 bars 原样恢复。 */
      function renderStrip(name, label, leadText) {
        return h(
          'div',
          { className: 'mlp-strip', key: name },
          leadText ? h('span', { className: 'mlp-strip-text' }, leadText) : null,
          fullscreen
            ? null
            : tip(
                '展开' + label,
                h(
                  'button',
                  {
                    className: 'mlp-strip-btn',
                    type: 'button',
                    onClick: () => toggleBar(name),
                    'aria-expanded': false,
                  },
                  h(Chevron, { dir: 'down' }),
                  h('span', null, label),
                ),
                name === 'status' ? 'top' : name === 'reader' ? 'bottom' : 'right',
              ),
        );
      }

      /* 工具栏折叠判定由 useLayoutState 的 isBarCollapsed 提供（全屏时四条工具栏一律收起） */
      const fullscreenBtn = tip(
        fullscreen ? '退出全屏（Esc）' : '收起侧栏与工具条、正文占满面板（Esc 退出）',
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            onClick: () => toggleFullscreen(),
            'aria-pressed': fullscreen,
          },
          fullscreen ? '退出全屏' : '全屏',
        ),
      );

      /* 本讲例题 / 本讲错题 / 本讲标记 三个下拉共用一层：内容分别是例题列表、错题列表、
       * 这一讲已有的标记（点一条跳过去，右侧可删）。下拉挂在按钮组下沿。 */
      const lecturePopKind =
        lecturePop === 'examples' || lecturePop === 'wrongbook' || lecturePop === 'marks' ? lecturePop : '';
      const lecturePopTitle =
        lecturePopKind === 'examples' ? '本讲例题' : lecturePopKind === 'wrongbook' ? '本讲错题' : '本讲标记';
      const lectureMarkRows = (markEntries || [])
        .filter((entry) => entry && entry.lecture === activeKey)
        .map((entry) =>
          h(
            'div',
            { className: 'mlp-listrow', key: entry.id },
            tip(
              '跳到这处标记',
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-item',
                  onClick: () => jumpFromLecturePop(entry.lecture, entry.blockId, entry.anchor),
                },
                h(
                  'span',
                  { className: 'mlp-list-main' },
                  h('span', null, (entry.quote || entry.blockId || '').slice(0, 36)),
                  h(
                    'span',
                    { className: 'mlp-meta-line' },
                    (entry.color === 'amber' ? '黄' : '绿') + (entry.note ? ' · ' + entry.note : ''),
                  ),
                ),
              ),
            ),
            h(
              'div',
              { className: 'mlp-rowacts' },
              tip(
                '删除这处标记',
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mlp-mini',
                    onClick: () => deleteMark(entry),
                  },
                  '删除',
                ),
              ),
            ),
          ),
        );
      const lectureMarksBody = !markEntries
        ? h('div', { className: 'mlp-empty' }, lt('loading'))
        : lectureMarkRows.length
          ? h('div', null, lectureMarkRows)
          : h('div', { className: 'mlp-empty' }, lt('emptyMarksDoc'));
      /* 加标记的唯一入口是正文右键菜单（MK_INJECT 只监听 contextmenu）：下拉头部把这一句写出来，
       * 免得用户在本层找不到「添加」就以为标记坏了。 */
      const lecturePopTip =
        lecturePopKind === 'marks'
          ? h('div', { className: 'mlp-lecpop-tip' }, '加标记：在正文里选中文字后点右键，选绿或黄。')
          : null;
      const lecturePopLayer = lecturePopKind
        ? h(
            'div',
            {
              className: 'mlp-lecpop',
              role: 'group',
              'aria-label': lecturePopTitle,
            },
            h(
              'div',
              { className: 'mlp-lecpop-head' },
              h('span', { className: 'mlp-lecpop-title' }, lecturePopTitle),
              h(
                'span',
                { className: 'mlp-lecpop-sub' },
                activeEntry ? activeEntry.title || activeEntry.outputFile || activeEntry.key : '未选讲次',
              ),
            ),
            lecturePopTip,
            h(
              'div',
              { className: 'mlp-lecpop-body' },
              lecturePopKind === 'examples'
                ? renderExamples(jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
                : lecturePopKind === 'wrongbook'
                  ? renderWrongbook(jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
                  : lectureMarksBody,
            ),
          )
        : null;

      /* 控件门控：正文没打开（页签全关）或讲次还没就绪时，六个依赖正文的按钮置灰，
       * 原因写进悬停提示（「先打开一讲」/「正文还没就绪」），不让用户逐个试出一条错误 Toast。
       * 与 TK-57 的能力裁剪并轨：能力清单在手且缺 search 时，「查询本篇」同样置灰并写明缺哪一项。 */
      const canUseDoc = !!activeDoc && (activeDoc.kind !== 'lecture' || ready);
      const docOffReason = canUseDoc ? '' : activeDoc ? '（正文还没就绪）' : '（先打开一讲）';
      const searchOff = !canUseDoc || !hasCapability('search');
      const searchOffReason = !searchOff ? '' : canUseDoc ? '（当前正文没有声明 search 能力）' : docOffReason;
      const readingGroup = h(
        'div',
        { className: 'mlp-group', role: 'group', 'aria-label': '阅读' },
        h('span', { className: 'mlp-group-label' }, '阅读'),
        /* 篇内搜索：输入框 + 「查询本篇」；关键词只在这一组里用，与侧栏「查询」那个跨讲检索框分开。
         * 清高亮那条路（框里留空再点一次）原先界面上没有任何提示，说明挂在要动手的那个框上；
         * 「查询本篇」按钮的悬停文案被 fe-d T-7 逐字锁定，不在这里改（置灰时只往后追加原因）。 */
        tip(
          '搜索关键词；框里留空再点「查询本篇」就是清掉本篇高亮',
          h('input', {
            className: 'mlp-input mlp-find',
            value: findText,
            placeholder: '本篇搜关键词',
            'aria-label': '本篇搜索关键词',
            onChange: (e) => setFindText(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter') searchInLecture();
            },
          }),
        ),
        tip(
          '在当前讲次内搜索关键词，命中会高亮' + searchOffReason,
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: searchInLecture,
              disabled: searchOff,
            },
            '查询本篇',
          ),
        ),
        tip(
          '为当前位置加书签（可写备注）' + docOffReason,
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: openBookmarkDraft,
              disabled: !canUseDoc,
            },
            '添加书签',
          ),
        ),
        h(
          'span',
          { className: 'mlp-lecp' },
          /* 标记不再直接下笔：先列出本篇已有的标记；加标记在正文里选中文字后点右键*/
          tip(
            '列出本篇已有的标记' + docOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: !canUseDoc,
                'aria-pressed': lecturePopKind === 'marks',
                'aria-expanded': lecturePopKind === 'marks',
                onClick: () => toggleLecturePop('marks'),
              },
              '本篇标记',
            ),
          ),
          tip(
            '下拉列出本讲的例题' + docOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: !canUseDoc,
                'aria-pressed': lecturePopKind === 'examples',
                'aria-expanded': lecturePopKind === 'examples',
                onClick: () => toggleLecturePop('examples'),
              },
              '本讲例题',
            ),
          ),
          tip(
            '下拉列出本讲的错题' + docOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: !canUseDoc,
                'aria-pressed': lecturePopKind === 'wrongbook',
                'aria-expanded': lecturePopKind === 'wrongbook',
                onClick: () => toggleLecturePop('wrongbook'),
              },
              '本讲错题',
            ),
          ),
          lecturePopLayer,
        ),
        /* 本讲题目汇总：不开新页签，把当前这一讲切到汇总那一面，返回按钮在筛选条左侧 */
        tip(
          '把本讲切成本讲题目汇总（同一页签，不开新的）' + docOffReason,
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              disabled: !canUseDoc,
              'aria-pressed': digestMode === 'lecture',
              'aria-expanded': digestMode === 'lecture',
              onClick: showLectureDigest,
            },
            '本讲题目汇总',
          ),
        ),
      );

      const packGroup = h(
        'div',
        { className: 'mlp-group', role: 'group', 'aria-label': '正文风格与明暗' },
        h('span', { className: 'mlp-group-label' }, '风格'),
        h(
          'div',
          { className: 'mlp-pill', role: 'group', 'aria-label': '正文风格' },
          PACKS.map((p) =>
            tip(
              '切换正文风格：' + p.label,
              h(
                'button',
                {
                  key: p.id,
                  type: 'button',
                  'aria-pressed': pack === p.id,
                  onClick: () => choosePack(p.id),
                },
                p.label,
              ),
            ),
          ),
        ),
        /* aria-pressed 表达当前明暗态（与风格 pill 同口径），tooltip 在「切换正文明暗」
         * 基础上补齐切换目标，屏幕阅读器与悬停都能分清当前态与将切到的态。 */
        tip(
          '切换正文明暗' + (theme === 'dark' ? '：切换为正文明亮' : '：切换为正文暗色'),
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              'aria-pressed': theme === 'dark',
              onClick: toggleTheme,
            },
            theme === 'dark' ? '暗' : '亮',
          ),
        ),
      );

      const reservedGroup = h(
        'div',
        { className: 'mlp-group', role: 'group', 'aria-label': lt('reservedGroup') },
        h('span', { className: 'mlp-group-label' }, lt('reserved')),
        h(
          'div',
          { className: 'mlp-reserved' },
          RESERVED.map((item) =>
            tip(
              lt(item.key) + '：' + lt('reservedTip'),
              h('button', { key: item.id, type: 'button', 'aria-disabled': true }, lt(item.key)),
            ),
          ),
        ),
      );

      /* 一份讲次页签的正文：iframe 用回调 ref 登记进 frameMapRef，桥按节点取窗口。
       * 页签之间不卸载，切回来滚动位置、展开的解析、标记都还在。 */
      function frameRefFor(docId) {
        return (node) => {
          if (node) frameMapRef.current.set(docId, node);
          else frameMapRef.current.delete(docId);
        };
      }

      function renderDocBody(doc) {
        if (!doc || doc.kind !== 'lecture') return null;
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
              /* 交代原因之后要给出路：失败态原先是死路，只能整块面板重开*/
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
          cover: docCover,
          frameRef: frameRefFor(doc.id),
          onLoad: () => onFrameLoad(doc.id),
        });
      }

      /* 汇总那一面：加载中显示分片进度，失败给文案与重试，空筛选给空态，
       * 有数据时是 srcdoc iframe。TK-73：这一层常驻挂载，切回不再重排版；
       * active 只决定「还没取数时给不给加载封面」，隐藏期间不给封面（层本身已 hidden）。 */
      function renderDigestLayer() {
        return h(DigestLayer, {
          digest,
          busy: digestBusy,
          error: digestError,
          src: digestSrc,
          active: !!digestMode,
          frameRef: digestFrameRef,
          onLoad: onDigestLoad,
          onRetry: () => loadDigest(digestQuery, { force: true }),
        });
      }

      /* 汇总筛选条：三项任一变化就重新取数（命中缓存则直接换文档，不发 RPC） */
      const digestMeta = digestBusy
        ? digestBusy.chunks
          ? '汇总加载中 第 ' + digestBusy.chunk + '/' + digestBusy.chunks + ' 片'
          : '汇总加载中…'
        : digestError
          ? '汇总加载失败'
          : !digest
            ? '汇总未取数'
            : digest.items +
              ' 题 · ' +
              digest.lectures +
              ' 讲 / ' +
              digest.chapters +
              ' 章 · ' +
              digest.chunks +
              ' 片 · ' +
              (digest.totalBytes / 1048576).toFixed(1) +
              ' MiB' +
              (digestShownMs ? ' · 首屏 ' + (digestShownMs / 1000).toFixed(2) + 's' : '') +
              ' · 取数 ' +
              (digest.fetchMs / 1000).toFixed(2) +
              's';

      const digestBar = h(DigestFilterBar, {
        filter: digestFilter,
        lectures,
        onFilter: updateDigestFilter,
        meta: digestMeta,
        mode: digestMode,
        onBack: backToLectureText,
        onAll: openDigestTab,
      });

      /* 篇内搜索导航（B7）：命中块数 / 处数与第几处一眼可见，上一处/下一处/清除都在这里 */
      const searchBar = h(SearchNavBar, {
        hits: searchHits,
        index: searchIndex,
        active: !digestMode,
        onPrev: (i) => gotoSearchHit(i - 1),
        onNext: (i) => gotoSearchHit(i + 1),
        onOpenList: () => switchSideView('search'),
        onClear: clearSearch,
        onKeyNav: searchBarKeyNav,
      });

      /* 书签备注弹层（B2）：宿主 Modal 可用时迁宿主 Modal（普通模态 + Input 字段）；
       * 不可用时回退自绘层，由 attachModalA11y 补 aria-modal / Esc / 焦点陷阱 / 焦点归还。 */
      const HostModal = hostComp('Modal');
      const HostInput = hostComp('Input');
      const HostSwitch = hostComp('Switch');
      const bookmarkDraftInput = bookmarkDraft
        ? HostInput
          ? h(HostInput, {
              value: bookmarkDraft.note,
              autoFocus: true,
              placeholder: '备注（可留空）',
              onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveBookmarkDraft(true);
                else if (e.key === 'Escape') setBookmarkDraft(null);
              },
            })
          : h('input', {
              className: 'mlp-input',
              value: bookmarkDraft.note,
              autoFocus: true,
              placeholder: '备注（可留空）',
              onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveBookmarkDraft(true);
                else if (e.key === 'Escape') setBookmarkDraft(null);
              },
            })
        : null;
      const bookmarkDraftFooter = bookmarkDraft
        ? h(
            'div',
            { className: 'mlp-pop-acts' },
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: bookmarkSaving,
                onClick: () => saveBookmarkDraft(true),
              },
              bookmarkDraft.id ? '保存备注' : '保存书签',
            ),
            bookmarkDraft.id
              ? null
              : h(
                  'button',
                  {
                    className: 'mlp-btn',
                    type: 'button',
                    disabled: bookmarkSaving,
                    onClick: () => saveBookmarkDraft(false),
                  },
                  '不写备注',
                ),
            h('button', { className: 'mlp-btn', type: 'button', onClick: () => setBookmarkDraft(null) }, '取消'),
          )
        : null;
      /* 宿主 Modal 抛错时回退下面这层自绘弹层（同一份 draft 状态与 a11y 挂点） */
      const bookmarkDrawn = bookmarkDraft
        ? h(
            'div',
            {
              className: 'mlp-pop',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': '书签备注',
              ref: bookmarkDialogRef,
            },
            h(
              'div',
              { className: 'mlp-pop-head' },
              h('span', { className: 'mlp-pop-title' }, bookmarkDraft.id ? '书签备注' : '加书签'),
              tip(
                '关闭',
                h(
                  'button',
                  {
                    className: 'mlp-icon-btn',
                    type: 'button',
                    'aria-label': '关闭',
                    onClick: () => setBookmarkDraft(null),
                  },
                  '×',
                ),
              ),
            ),
            h('div', { className: 'mlp-pop-sub' }, bookmarkDraft.title + ' · ' + bookmarkDraft.lecture),
            bookmarkDraftInput,
            bookmarkDraftFooter,
          )
        : null;
      const bookmarkLayer = HostModal
        ? hostSafe(
            h(HostModal, {
              open: !!bookmarkDraft,
              onClose: () => setBookmarkDraft(null),
              title: bookmarkDraft && bookmarkDraft.id ? '书签备注' : '加书签',
              description: bookmarkDraft ? bookmarkDraft.title + ' · ' + bookmarkDraft.lecture : '',
              children: bookmarkDraftInput,
              footer: bookmarkDraftFooter,
            }),
            bookmarkDrawn,
          )
        : bookmarkDrawn;

      /* 错题重做遮罩（B9）：宿主原生 Modal（非 headless）渲染遮罩/标题栏/关闭钮/description/footer；
       * 回退自绘 veil 同样补焦点陷阱/Esc/归还。
       * 判分面内嵌只读题目摘要——「重做」打开的就是这一道题的判分面，题目、讲次、难度、
       * 阶段、到期与遗忘次数都写进 description，判分前不必退回列表去认是哪一题。摘要走宿主 Modal 的
       * description（不塞 children），HOSTFIT T-7 的断言面（title/description/footer/closeLabel）保持原样。 */
      const redoEntry = redoItem && redoItem.entry;
      const redoQuestion = redoEntry ? redoEntry.label || redoEntry.blockId || '未命名题目' : '';
      const redoMeta = redoEntry
        ? '题目「' +
          redoQuestion +
          '」 · ' +
          lectureLabelOf(redoEntry.lecture) +
          (redoEntry.difficulty ? ' · ' + (DIFF_LABEL[redoEntry.difficulty] || redoEntry.difficulty) : '') +
          ' · 第 ' +
          String((redoEntry.review && redoEntry.review.stage) || 0) +
          ' 阶段' +
          (redoEntry.review && redoEntry.review.lapses ? ' · 遗忘 ' + redoEntry.review.lapses + ' 次' : '')
        : '';
      const redoDueText = redoEntry ? dueLabel(redoEntry.review && redoEntry.review.dueAt) : '';
      const redoHint = '先在正文里独立做一遍，再回到这一面判分：答对推进阶段并拉长间隔，答错阶段归零、记为一次遗忘。';
      const redoTitle = redoEntry ? '重做 · ' + redoQuestion : '重做错题';
      const redoDescription = redoEntry ? redoMeta + ' · ' + redoDueText + '。' + redoHint : '';
      const redoFooter = redoEntry
        ? h(
            'div',
            { className: 'mlp-pop-acts' },
            tip(
              '回到正文这道题',
              h(
                'button',
                {
                  className: 'mlp-btn',
                  type: 'button',
                  onClick: () => {
                    setRedoItem(null);
                    openAndJump(redoEntry.lecture, redoEntry.blockId, '');
                  },
                },
                '看原题',
              ),
            ),
            tip(
              '判为答错：阶段归零、记一次遗忘',
              h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, false) }, '答错'),
            ),
            tip(
              '判为答对：推进阶段、拉长间隔',
              h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, true) }, '答对'),
            ),
          )
        : null;
      /* 宿主 Modal 抛错时回退下面这层自绘 veil（同一份 redo 状态与 a11y 挂点） */
      const redoDrawn = redoItem
        ? h(
            'div',
            {
              className: 'mlp-veil',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': '重做错题',
              ref: redoDialogRef,
            },
            h(
              'div',
              { className: 'mlp-veil-card' },
              h(
                'div',
                { className: 'mlp-pop-head' },
                h('span', { className: 'mlp-pop-title' }, '重做 · ' + redoQuestion),
                tip(
                  '关闭',
                  h(
                    'button',
                    {
                      className: 'mlp-icon-btn',
                      type: 'button',
                      'aria-label': '关闭',
                      onClick: () => setRedoItem(null),
                    },
                    '×',
                  ),
                ),
              ),
              h('div', { className: 'mlp-pop-sub' }, redoMeta),
              h('div', { className: 'mlp-veil-hint' }, redoDueText + '。' + redoHint),
              redoFooter,
            ),
          )
        : null;
      const redoLayer = HostModal
        ? hostSafe(
            h(HostModal, {
              open: !!redoItem,
              onClose: () => setRedoItem(null),
              title: redoTitle,
              closeLabel: '关闭',
              description: redoDescription,
              footer: redoFooter,
            }),
            redoDrawn,
          )
        : redoDrawn;

      /* Toast 栈：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */
      const toastStack = h(ToastStackView, { toasts, onDismiss: dismissToast });

      return h(
        'div',
        {
          className: 'mlp-root',
          'data-sidebar': sidebarOpen ? 'open' : 'closed',
          'data-fullscreen': fullscreen ? 'true' : 'false',
        },
        /* 讲内目录里的公式用单文件自带的 KaTeX 样式渲染，卸载面板即移除 */
        katexCss ? h('style', { key: 'katex-css', dangerouslySetInnerHTML: { __html: katexCss } }) : null,
        /* 收起后的把手：30px 竖条，箭头 + 竖排「目录」 */
        h(
          'div',
          { className: 'mlp-rail' },
          tip(
            '展开目录侧栏',
            h(
              'button',
              {
                className: 'mlp-rail-btn',
                type: 'button',
                onClick: () => toggleSidebar(true),
                'aria-label': '展开目录侧栏',
                'aria-expanded': sidebarOpen,
              },
              h(Chevron, { dir: 'right' }),
              h('span', { className: 'mlp-rail-label' }, '目录'),
            ),
            'right',
          ),
        ),

        h(
          PanelSidebar,
          { panel },
          h(
            'aside',
            { className: 'mlp-book', 'aria-hidden': !sidebarOpen, 'aria-label': '讲义目录' },
            h(
              'div',
              { className: 'mlp-book-inner' },
              h(
                'div',
                { className: 'mlp-book-title' },
                h('span', { className: 'mlp-book-name' }, h(BookIcon), h('span', null, '高数讲义')),
                tip(
                  '收起目录侧栏',
                  h(
                    'button',
                    {
                      className: 'mlp-icon-btn',
                      type: 'button',
                      onClick: () => toggleSidebar(false),
                      'aria-label': '收起目录侧栏',
                      'aria-expanded': true,
                    },
                    h(Chevron, { dir: 'left' }),
                    h('span', null, '收起'),
                  ),
                  'right',
                ),
              ),

              /* 工具栏一：检索与识别 */
              isBarCollapsed('query')
                ? renderStrip('query', '检索与识别', '')
                : h(
                    'div',
                    { className: 'mlp-book-head' },
                    h(
                      'div',
                      { className: 'mlp-row' },
                      h('input', {
                        className: 'mlp-input',
                        value: queryText,
                        placeholder: '第3讲 例3.5 / 第三讲例四',
                        /* 跨讲检索框自带 aria-label */
                        'aria-label': '检索关键词',
                        onChange: (e) => setQueryText(e.target.value),
                        onKeyDown: (e) => {
                          if (e.key === 'Enter') runQuery();
                        },
                      }),
                      h(
                        'button',
                        {
                          className: 'mlp-btn',
                          type: 'button',
                          onClick: runQuery,
                          /* 查询在飞时置灰（回车仍可发下一次，那条路口由序号守卫兜住） */
                          disabled: queryBusy,
                          'aria-busy': queryBusy,
                        },
                        '查询',
                      ),
                      tip(
                        '收起检索与识别工具条',
                        h(
                          'button',
                          {
                            className: 'mlp-icon-btn',
                            type: 'button',
                            onClick: () => toggleBar('query'),
                            'aria-label': '收起检索与识别工具条',
                            'aria-expanded': true,
                          },
                          h(Chevron, { dir: 'up' }),
                        ),
                        'right',
                      ),
                    ),
                    h(
                      'div',
                      { className: 'mlp-row' },
                      /* 识别路径输入框自己有 aria-label，与悬停提示解耦——读屏念到的是
                       * 「讲义原始文件夹，编辑框」，不再只有一个「编辑框」。 */
                      tip(
                        '讲义原始文件夹',
                        h('input', {
                          className: 'mlp-input',
                          value: folder,
                          'aria-label': '讲义原始文件夹',
                          onChange: (e) => setFolder(e.target.value),
                        }),
                        'right',
                      ),
                      h(
                        'button',
                        {
                          className: 'mlp-btn',
                          type: 'button',
                          onClick: recognize,
                          disabled: recogBusy,
                        },
                        recogBusy ? '识别中…' : '识别',
                      ),
                    ),
                  ),

              /* 视图切换（B4）：目录 / 书签 / 标记 / 进度 / 识别 / 搜索平级，
               * 搜索无命中时置灰并显示 0（清除命中会自动回目录），不让人点进说不清状态的空视图。 */
              h(
                'div',
                {
                  className: 'mlp-views',
                  role: 'group',
                  'aria-label': '侧栏视图',
                  onKeyDown: (e) => groupKeyNav(SIDE_VIEWS, sideView, switchSideView, e),
                },
                SIDE_VIEWS.map((item) =>
                  tip(
                    '侧栏显示' + item.label,
                    h(
                      'button',
                      {
                        key: item.id,
                        type: 'button',
                        className: cn('mlp-view', sideView === item.id && 'is-on'),
                        'aria-pressed': sideView === item.id,
                        disabled: sideViewIdle(item),
                        onClick: () => switchSideView(item.id),
                      },
                      sideViewText(item),
                    ),
                    'right',
                  ),
                ),
              ),

              /* 目录层级头：左边「从哪里回哪里」整块按钮，右边这一层的标题；查询占侧栏时写「查询」+ 关闭叉。
               * 档位由判别式给，文案与动作在 navSpecOf 里对齐（TK-41 先判侧栏视图再判页签）。 */
              h(
                'div',
                { className: 'mlp-navhead' },
                navButtonOf(navSpec),
                /* 关闭叉紧跟「查询」两字，不留空白把叉推到右边 */
                view.navHead === 'query'
                  ? tip(
                      '关闭查询结果，回到目录',
                      h(
                        'button',
                        {
                          className: 'mlp-navicon mlp-nav-x',
                          type: 'button',
                          onClick: exitQuery,
                          'aria-label': '关闭查询结果',
                        },
                        '×',
                      ),
                    )
                  : view.kind === 'digest'
                    ? null
                    : h(
                        'span',
                        { className: 'mlp-navhead-title' },
                        view.titleFrom === 'side'
                          ? sideLabel
                          : view.titleFrom === 'lecture'
                            ? activeEntry
                              ? navLabel
                              : '讲内目录'
                            : '',
                      ),
                h('span', { className: 'mlp-grow' }),
                view.tocSwitch === 'examples'
                  ? tip(
                      showExamples ? '隐藏例题行' : '显示例题行',
                      HostSwitch
                        ? h(
                            'span',
                            { className: 'mlp-switch-wrap' },
                            h(HostSwitch, {
                              checked: showExamples,
                              onChange: (next) => {
                                const value = typeof next === 'boolean' ? next : !showExamples;
                                setShowExamples(value);
                                writeLS(LS.tocExamples, value ? '1' : '0');
                              },
                              label: '例题',
                            }),
                          )
                        : h(
                            'button',
                            {
                              className: cn('mlp-togglebtn', showExamples && 'is-on'),
                              type: 'button',
                              role: 'switch',
                              'aria-checked': showExamples,
                              onClick: () => {
                                const next = !showExamples;
                                setShowExamples(next);
                                writeLS(LS.tocExamples, next ? '1' : '0');
                              },
                            },
                            '例题',
                          ),
                      'right',
                    )
                  : view.tocSwitch === 'count'
                    ? h('span', { className: 'mlp-navhead-count' }, (lectures ? lectures.length : 0) + ' 讲')
                    : null,
              ),

              /* 工具栏二：总目录 / 例题 / 错题（只在书面级出现；讲内目录与题目汇总页不显示） */
              view.tabsRow
                ? isBarCollapsed('tabs')
                  ? renderStrip('tabs', '页签', '视图 · ' + (view.titleFrom === 'side' ? sideLabel : tabLabel))
                  : h(
                      'div',
                      { className: 'mlp-tabs', role: 'tablist', onKeyDown: (e) => groupKeyNav(TABS, tab, pickTab, e) },
                      TABS.map((item) =>
                        h(
                          'button',
                          {
                            key: item.id,
                            type: 'button',
                            className: 'mlp-tab',
                            role: 'tab',
                            'aria-selected': tab === item.id && sideView === 'toc',
                            onClick: () => pickTab(item.id),
                          },
                          item.label,
                        ),
                      ),
                    )
                : null,

              h('div', { className: 'mlp-pane', ref: paneRef }, pane),
            ),
          ),
        ),

        h(
          'section',
          { className: 'mlp-reader', 'aria-label': '正文' },
          /* 工具栏三：正文工具条（两行：页签栏 / 阅读、风格、预留） */
          h(
            PanelToolbar,
            { panel },
            isBarCollapsed('reader')
              ? h(
                  'div',
                  { className: 'mlp-strip' },
                  h('span', { className: 'mlp-strip-text' }, docTitleText),
                  tip(
                    fullscreen ? '退出全屏（Esc）' : '收起侧栏与工具条、正文占满面板（Esc 退出）',
                    h(
                      'button',
                      {
                        className: 'mlp-strip-btn',
                        type: 'button',
                        onClick: () => toggleFullscreen(),
                      },
                      fullscreen ? '退出全屏' : '全屏',
                    ),
                  ),
                  /* 全屏下不给「展开工具条」入口（点了没反应还会把折叠标记写进 bars） */
                  fullscreen
                    ? null
                    : tip(
                        '展开正文工具条',
                        h(
                          'button',
                          {
                            className: 'mlp-strip-btn',
                            type: 'button',
                            onClick: () => toggleBar('reader'),
                            'aria-expanded': false,
                          },
                          h(Chevron, { dir: 'down' }),
                          h('span', null, '工具条'),
                        ),
                      ),
                )
              : h(
                  'div',
                  { className: 'mlp-bar' },
                  h(
                    'div',
                    { className: 'mlp-bar-row' },
                    docStrip,
                    h(
                      'div',
                      { className: 'mlp-group', role: 'group', 'aria-label': '视图' },
                      fullscreenBtn,
                      tip(
                        '收起正文工具条',
                        h(
                          'button',
                          {
                            className: 'mlp-icon-btn',
                            type: 'button',
                            onClick: () => toggleBar('reader'),
                            'aria-label': '收起正文工具条',
                            'aria-expanded': true,
                          },
                          h(Chevron, { dir: 'up' }),
                        ),
                      ),
                    ),
                  ),
                  h('div', { className: 'mlp-bar-row' }, readingGroup, packGroup, reservedGroup),
                ),
          ),

          /* 汇总筛选条贴着正文上沿：本讲那一面最左是返回正文的按钮，讲次位置换成「查看所有讲次题目汇总」 */
          digestMode ? digestBar : null,
          /* 篇内搜索导航：有命中时贴在正文上方 */
          searchBar,

          h(
            PanelContent,
            { panel },
            h(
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
                },
                renderDigestLayer(),
              ),
              docTabs.length ? null : h('div', { className: 'mlp-layer' }, emptyCover),
            ),
          ),

          /* 工具栏四：底部状态条 */
          h(
            PanelStatusBar,
            { panel },
            isBarCollapsed('status')
              ? renderStrip('status', '状态栏', '')
              : h(
                  'div',
                  { className: 'mlp-status' },
                  h('span', { className: 'mlp-status-text' }, statusText),
                  tip(
                    '构建版本（真机判据）',
                    h('span', { className: 'mlp-status-stamp' }, resolveBuildStamp(BUILD_STAMP_INJECT)),
                    'top',
                  ),
                  tip(
                    '收起状态栏',
                    h(
                      'button',
                      {
                        className: 'mlp-icon-btn',
                        type: 'button',
                        onClick: () => toggleBar('status'),
                        'aria-label': '收起状态栏',
                        'aria-expanded': true,
                      },
                      h(Chevron, { dir: 'down' }),
                    ),
                    'top',
                  ),
                ),
          ),
        ),

        /* 弹层：书签备注与错题重做（挂在面板根上，全屏时也不被裁掉） */
        h(PanelModals, { panel }, toastStack, bookmarkLayer, redoLayer),
      );
    }

    function panelOperationHandlers(panelRef) {
      const panel = () => panelRef.current;
      const lectureEntry = (key) => {
        const entry = (panel().lectures || []).find((item) => item.key === key);
        if (!entry) throw new OperationError('not-found', `lecture ${key} not in index`, { lecture: key });
        return entry;
      };
      const openTabs = () =>
        panel().docTabsRef.current.map((doc) => ({
          kind: doc.kind,
          key: doc.key || '',
          view: doc.view === 'summary' ? 'digest' : 'text',
        }));
      const requireCapability = (name) => {
        if (!panel().hasCapability(name))
          throw new OperationError('capability-unsupported', `current frame lacks ${name}`, { capability: name });
      };
      return {
        'nav.tab': ({ action, target, key, view }) => {
          const p = panel();
          const before = p.docActiveRef.current;
          if (target === 'lecture') {
            const entry = lectureEntry(key);
            const existing = p.docTabsRef.current.find((doc) => doc.kind === 'lecture' && doc.key === key);
            if (action === 'close') {
              if (!existing) throw new OperationError('not-found', `lecture tab is not open: ${key}`);
              p.closeDoc(existing.id);
            } else if (action === 'activate') {
              if (!existing) throw new OperationError('not-found', `lecture tab is not open: ${key}`);
              p.activateDoc(existing.id);
            } else {
              p.openLecture(entry);
              const opened = p.docTabsRef.current.find((doc) => doc.kind === 'lecture' && doc.key === key);
              if (opened && view === 'digest') p.patchDoc(opened.id, { view: 'summary' });
            }
          } else {
            const existing = p.docTabsRef.current.find((doc) => doc.kind === 'digest');
            if (action === 'close') {
              if (!existing) throw new OperationError('not-found', 'digest tab is not open');
              p.closeDoc(existing.id);
            } else if (action === 'activate') {
              if (!existing) throw new OperationError('not-found', 'digest tab is not open');
              p.activateDoc(existing.id);
            } else p.openDigestTab();
          }
          return {
            activeKey: p.docActiveRef.current,
            openTabs: openTabs(),
            changed: before !== p.docActiveRef.current || action === 'open',
          };
        },
        'nav.jump': async ({ lecture, blockId, anchor, ratio }) => {
          const p = panel();
          const entry = lectureEntry(lecture);
          const wasOpen = p.docTabsRef.current.some((doc) => doc.kind === 'lecture' && doc.key === lecture);
          if (ratio === undefined) p.openAndJump(lecture, blockId || '', anchor || '');
          else {
            p.openLecture(entry, false);
            const target = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture);
            if (target) {
              const bridge = p.bridgeFor(target.id);
              const value = Math.max(0, Math.min(1, Number(ratio)));
              await bridge.request('frame', { action: 'scroll', scrollRatio: value }, 3000);
            }
          }
          const doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture);
          const located =
            ratio !== undefined
              ? !!(doc && doc.ready)
              : !!(doc && doc.ready && (await p.jumpToBlock(blockId || '', anchor || '', doc.id)));
          return {
            found: located,
            blockId: blockId || '',
            lecture,
            tabOpened: !wasOpen,
          };
        },
        'nav.sideView': ({ view, level, tab }) => {
          if (view === 'fulltext' || view === 'stats' || view === 'editMode') {
            throw new OperationError('capability-unsupported', `side view is not available: ${view}`, {
              capability: view,
            });
          }
          const p = panel();
          if (view === 'examples' || view === 'wrongbook') p.pickTab(view);
          else p.switchSideView(view);
          if (level) p.goLevel(level);
          if (tab) p.pickTab(tab);
          return { view, level: level || p.navLevel, tab: tab || p.tab };
        },
        'nav.find': async ({ text, lecture, caseSensitive, limit, goto }) => {
          const p = panel();
          if (lecture && lecture !== p.activeKey) p.openLecture(lectureEntry(lecture), false);
          requireCapability('search');
          const reply = await p.bridgeRef.current.request('search', { query: text, caseSensitive, limit }, 4000);
          if (!reply) throw new OperationError('bridge-timeout', 'search bridge request timed out');
          if (reply.ok === false) throw new OperationError('internal', reply.error || 'search failed');
          const hits = Array.isArray(reply.hits) ? reply.hits : [];
          p.setSearchHits(hits);
          let activeHit = 0;
          if (goto === 'next') activeHit = Math.min(hits.length - 1, p.searchIndex + 1);
          if (goto === 'prev') activeHit = Math.max(0, p.searchIndex - 1);
          p.setSearchIndex(activeHit);
          if (hits[activeHit]) p.gotoSearchHit(activeHit);
          return { hits, total: hits.length, found: hits.length > 0, activeHit };
        },
        'nav.select': async ({ lecture, blockId, quote, prefix, suffix }) => {
          const p = panel();
          if (lecture !== p.activeKey) p.openLecture(lectureEntry(lecture), false);
          requireCapability('select');
          const reply = await p.bridgeRef.current.request('select', { blockId, quote, prefix, suffix }, 4000);
          if (!reply) throw new OperationError('bridge-timeout', 'select bridge request timed out');
          if (!reply.ok || reply.applied === false)
            throw new OperationError('not-found', 'quote could not be located', { blockId, quote });
          /* 定位结果不回读 iframe DOM：前缀长度就是命中起点，quote 长度就是区间。 */
          const startOffset = Math.max(0, String(prefix || '').length);
          return { selected: true, blockId, range: { startOffset, endOffset: startOffset + String(quote).length } };
        },
        'ui.set': ({ key, value }) => {
          const p = panel();
          if (key === 'panelFocus' || key === 'editMode')
            throw new OperationError('capability-unsupported', `${key} has no verified host capability`, {
              capability: key,
            });
          if (key === 'pack') {
            if (!['lecture-paper', 'host'].includes(value)) throw new OperationError('bad-request', 'invalid pack');
            p.choosePack(value);
          } else if (key === 'theme') {
            if (!['light', 'dark'].includes(value)) throw new OperationError('bad-request', 'invalid theme');
            p.setTheme(value);
            writeLS(LS.theme, value);
            p.bridgesRef.current.forEach((bridge) => {
              bridge.send('theme-sync', { theme: value });
              syncFrameHostTokens(bridge);
            });
          } else if (key === 'fullscreen') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'fullscreen must be boolean');
            p.toggleFullscreen(value);
          } else if (key === 'sidebar') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'sidebar must be boolean');
            p.toggleSidebar(value);
          } else if (key === 'tocExamples') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'tocExamples must be boolean');
            p.setShowExamples(value);
            writeLS(LS.tocExamples, value ? '1' : '0');
          } else if (key === 'bars') {
            if (!value || typeof value !== 'object' || Array.isArray(value))
              throw new OperationError('bad-request', 'bars must be an object');
            for (const name of ['query', 'tabs', 'reader', 'status']) {
              if (typeof value[name] !== 'boolean')
                throw new OperationError('bad-request', `bars.${name} must be boolean`);
              const collapsed = p.isBarCollapsed(name);
              if (collapsed === value[name]) p.toggleBar(name);
            }
          }
          return { key, value, applied: true, syncedTabs: p.bridgesRef.current.size };
        },
        'ui.toast': ({ text, tone, sticky, action }) => {
          const p = panel();
          const toastId = p.pushToast(text, tone, {
            sticky,
            action: action ? { label: action.label, onClick: () => p.api.call('dataUndo', action.params) } : null,
          });
          return { shown: true, toastId };
        },
      };
    }

    function usePanelAiOperations(panel) {
      const panelRef = useRef(panel);
      panelRef.current = panel;
      const busRef = useRef(null);
      if (!busRef.current) {
        busRef.current = createPanelOperationBus({
          rpc: (operation, params) =>
            panelRef.current.api.call(operation.rpcName, ...operation.parameters.map((name) => params[name])),
          handlers: panelOperationHandlers(panelRef),
        });
      }
      useEffect(() => {
        const bus = busRef.current;
        setActivePanelOperationBus(bus);
        return () => {
          if (getActivePanelOperationBus() === bus) setActivePanelOperationBus(null);
        };
      }, []);

      const reportState = useCallback(async () => {
        const p = panelRef.current;
        const active = p.docTabsRef.current.find((doc) => doc.id === p.docActiveRef.current) || null;
        const viewportMap = p.stateViewportRef && p.stateViewportRef.current;
        const viewport = (active && viewportMap && viewportMap.get(active.id)) || {
          scrollRatio: p.posRef.current.scrollRatio || 0,
          visibleBlocks: [],
        };
        const picked = p.selRef.current;
        const params = {
          at: nowIso(),
          activeTab: active
            ? {
                kind: active.kind,
                key: active.key || '',
                view: active.view === 'summary' ? 'digest' : 'text',
                outputFile: active.kind === 'lecture' && p.activeEntry ? p.activeEntry.outputFile || '' : '',
                contentHash: '',
              }
            : null,
          openTabs: p.docTabsRef.current.map((doc) => ({
            kind: doc.kind,
            key: doc.key || '',
            view: doc.view === 'summary' ? 'digest' : 'text',
          })),
          viewport: {
            scrollRatio: Number(viewport.scrollRatio) || 0,
            visibleBlocks: viewport.visibleBlocks || [],
            selection: picked
              ? {
                  blockId: picked.blockId,
                  quote: picked.quote,
                  prefix: picked.prefix || '',
                  suffix: picked.suffix || '',
                }
              : null,
          },
          ui: {
            level: p.navLevel,
            sideView: p.sideView,
            tab: p.tab,
            fullscreen: p.fullscreen,
            sidebarCollapsed: !p.sidebarOpen,
            pack: p.pack,
            theme: p.theme,
            bars: p.bars || {},
            tocExamples: p.showExamples,
            editMode: false,
            shortcuts: [],
          },
        };
        try {
          await p.api.call('stateReport', params);
        } catch {
          // Host may be unavailable during unmount; the next heartbeat retries.
        }
      }, []);
      panel.stateReportRef = panel.stateReportRef || { current: null };
      panel.stateReportRef.current = reportState;
      useEffect(() => {
        reportState();
        const timer = setInterval(reportState, 30000);
        return () => clearInterval(timer);
      }, [
        reportState,
        panel.docActive,
        panel.navLevel,
        panel.sideView,
        panel.tab,
        panel.fullscreen,
        panel.sidebarOpen,
        panel.pack,
        panel.theme,
        panel.showExamples,
      ]);
      Object.assign(panel, { aiOperationBus: busRef.current, reportState });
    }

    function createPanel(ctx) {
      const api = createApi(ctx);
      /* 布局服务按使用时取：apply 阶段它可能还没提供，取不到就只做面板内全屏 */
      const hostLayout = () => layoutService(ctx);

      return function MathLecturePanel() {
        const [lectures, setLectures] = useState(null);
        /* 索引里的章表（id/title/lectures），总目录的章分组由它驱动 */
        const [indexChapters, setIndexChapters] = useState([]);
        const [recognition, setRecognition] = useState(null);
        const [loadError, setLoadError] = useState('');
        const [activeKey, setActiveKey] = useState(readLS(LS.lecture, ''));
        const [tab, setTab] = useState('toc');
        const [pack, setPack] = useState(readLS(LS.pack, 'lecture-paper'));
        /* 初始化即归一（resolveTheme），按钮标签 / toggleTheme / 汇总注入三处共用同一值，
         * 不再让空串/非法值流到下游各自回退，造成正文与汇总明暗相反。 */
        const [theme, setTheme] = useState(() => resolveTheme(readLS(LS.theme, '')));
        const [queryText, setQueryText] = useState('');
        /* 篇内搜索关键词：只在「阅读」组里用，与上面那个跨讲检索框互不影响 */
        const [findText, setFindText] = useState('');
        /* 查询结果占侧栏：开着时侧栏内容整个换成结果清单，导航头写「查询」+ 关闭叉 */
        const [queryOn, setQueryOn] = useState(false);
        const [queryResult, setQueryResult] = useState(null);
        /* 查询在飞时给忙态（按钮置灰 + 结果面写「查询中…」），旧结果不再冒充新结果 */
        const [queryBusy, setQueryBusy] = useState(false);
        const [examples, setExamples] = useState(null);
        const [wrongbook, setWrongbook] = useState(null);
        const [folder, setFolder] = useState(readLS(LS.dir, ''));
        /* 反馈通道：Toast 队列（success/info 自动消除，error 保留至手动关闭），状态栏不再混反馈文案 */
        const { toasts, pushToast, dismissToast } = useToast();
        /* 布局状态：侧栏开合、面板内全屏、四条工具栏的折叠标记，全部持久化 */
        const {
          sidebarOpen,
          fullscreen,
          bars,
          toggleSidebar,
          toggleFullscreen,
          toggleBar,
          isBarCollapsed,
          setFullscreen,
        } = useLayoutState();
        /* 侧栏目录层级：book（15 讲）/ lecture（当前讲的内容目录） */
        const [navLevel, setNavLevel] = useState(() => (readLS(LS.level, 'book') === 'lecture' ? 'lecture' : 'book'));
        /* 讲内目录取自正文单文件自带的 .mlp-sidebar：标签与正文逐字一致，公式是已渲染好的 KaTeX，
         * 不必再解析 manifest 的 title（那里是含 $…$ 的原文）。 */
        const [tocItems, setTocItems] = useState([]);
        const [tocReady, setTocReady] = useState(false);
        const [katexCss, setKatexCss] = useState('');
        const [showExamples, setShowExamples] = useState(() => readLS(LS.tocExamples, '1') !== '0');
        /* 汇总页（task-23）：筛选、拼好的文档、分片进度、失败文案与上屏耗时 */
        /* 汇总筛选的读写与例题/错题同一对函数（usePersistedFilter ↔ readJsonFilter） */
        const [digestFilter, updateDigestFilter] = usePersistedFilter(
          LS.digestFilter,
          DIGEST_FILTER_EMPTY,
          normalizeDigestFilter,
        );
        const [digest, setDigest] = useState(null);
        const [digestSrc, setDigestSrc] = useState('');
        const [digestBusy, setDigestBusy] = useState(null);
        const [digestError, setDigestError] = useState('');
        const [digestShownMs, setDigestShownMs] = useState(0);
        /* 题目汇总页的侧栏目录：按这份汇总文档的实际结构抽（讲为组、题为行），
         * 换筛选或换文档就清空重建，避免目录与正文对不上。 */
        const [digestTocGroups, setDigestTocGroups] = useState(null);
        /* 例题筛选与分页：筛选（讲次/难度）持久化，列表分页「加载更多」 */
        const [exampleFilter, updateExampleFilter] = usePersistedFilter(
          LS.exampleFilter,
          EXAMPLE_FILTER_EMPTY,
          normalizeExampleFilter,
        );
        const [examplesLoading, setExamplesLoading] = useState(false);
        const [exampleLimit, setExampleLimit] = useState(EXAMPLE_PAGE);
        /* 已收录的错题 id：例题列表里直接显示「已收录」（TK-79 命名对齐 wrongbook 体系） */
        const [wrongbookIds, setWrongbookIds] = useState(() => new Set());
        /* 篇内搜索命中：命中块清单、当前第几处 */
        const [searchHits, setSearchHits] = useState([]);
        const [searchIndex, setSearchIndex] = useState(0);
        /* 侧栏视图（task-28）：toc / bookmarks / marks / progress / recognition / search。
         * 读侧只认白名单里的 id，与写侧同一个判定函数。 */
        const [sideView, setSideView] = useState(() => {
          const saved = readLS(LS.sideView, 'toc');
          return isSideView(saved) ? saved : 'toc';
        });
        const [bookmarkEntries, setBookmarkEntries] = useState(null);
        const [bookmarkError, setBookmarkError] = useState('');
        const [bookmarkLoading, setBookmarkLoading] = useState(false);
        const [bookmarkFilter, setBookmarkFilter] = useState({ lecture: '', keyword: '' });
        const [markEntries, setMarkEntries] = useState(null);
        const [markError, setMarkError] = useState('');
        const [markLoading, setMarkLoading] = useState(false);
        const [markFilter, setMarkFilter] = useState({ lecture: '', color: '', keyword: '' });
        const [progressData, setProgressData] = useState(null);
        const [progressError, setProgressError] = useState('');
        const [recogBusy, setRecogBusy] = useState(false);
        /* 错题完整条目（列表要 mastered/note，summary 只有计数）与筛选（TK-79 命名对齐 wrongbook 体系） */
        const [wrongbookEntries, setWrongbookEntries] = useState(null);
        const [wrongbookEntriesError, setWrongbookEntriesError] = useState('');
        const [wrongbookFilter, updateWrongbookFilter] = usePersistedFilter(
          LS.wrongFilter,
          WRONGBOOK_FILTER_EMPTY,
          normalizeWrongbookFilter,
        );
        /* 书签备注弹层：{id?, lecture, blockId, anchor, title, note}；id 有值表示改已有书签 */
        const [bookmarkDraft, setBookmarkDraft] = useState(null);
        const [bookmarkSaving, setBookmarkSaving] = useState(false);
        /* 行内改备注：{kind:'bookmark'|'mark', id, value} */
        const [noteEdit, setNoteEdit] = useState(null);
        /* 错题重做遮罩：{entry} */
        const [redoItem, setRedoItem] = useState(null);
        /* 本讲例题 / 本讲错题下拉：null | 'examples' | 'wrongbook'。
         * 内容就是原来「例题」「错题」页签那套列表组件，只是打开时把讲次筛选落到当前这一讲。 */
        const [lecturePop, setLecturePop] = useState(null);
        /* 本讲下拉自己的一份筛选（开下拉时按当前这一讲重置），只活在内存里，
         * 与页签列表的持久筛选（exampleFilter / wrongbookFilter）互不写。 */
        const [popFilter, setPopFilter] = useState({ lecture: '', difficulty: '', mastered: '' });
        /* 到期队列默认铺 30 道；超过 30 道时给「还有 N 道」提示与「查看全部」入口，
         * 点开就把上限放开（这只影响这一屏的铺法，不动 host 的 dueQueue 全量返回）。 */
        const [dueAll, setDueAll] = useState(false);

        /* 讲内目录缓存：按讲 key 存已经抽好的目录 HTML，第二次进入零 RPC、零解析。
         * 声明在域 hook 调用之前：activateDoc 切页签时要按讲把目录换回来。 */
        const tocCacheRef = useRef(new Map());
        /* ── 页签/正文/桥域（TK-32 试点）：状态与动作都由 usePanelDocs 承载，这里按同名解构取回，
         * 主函数其余部分（含探针切函数体执行的 closeDoc / renderDocBody）看见的标识符不变。 */
        const {
          docTabs,
          setDocTabs,
          docActive,
          setDocActive,
          bridgeRef,
          frameMapRef,
          bridgesRef,
          handlersRef,
          docTabsRef,
          docActiveRef,
          docSeqRef,
          docHadTabsRef,
          selCleanupRef,
          posRef,
          docPosRef,
          selRef,
          activeDoc,
          ready,
          blocks,
          activeAnchor,
          capabilities,
          bridgeFor,
          activeFrame,
          progressStatus,
          setProgressSaveFailed,
          patchDoc,
          patchActive,
          activateDoc,
          closeDoc,
        } = usePanelDocs({
          setActiveKey,
          tocCacheRef,
          setTocItems,
          setTocReady,
          setTab,
          setSearchHits,
          setSearchIndex,
        });

        const panel = {
          lectures,
          setLectures,
          indexChapters,
          setIndexChapters,
          recognition,
          setRecognition,
          loadError,
          setLoadError,
          activeKey,
          setActiveKey,
          tab,
          setTab,
          pack,
          setPack,
          theme,
          setTheme,
          queryText,
          setQueryText,
          findText,
          setFindText,
          queryOn,
          setQueryOn,
          queryResult,
          setQueryResult,
          queryBusy,
          setQueryBusy,
          examples,
          setExamples,
          wrongbook,
          setWrongbook,
          folder,
          setFolder,
          toasts,
          pushToast,
          dismissToast,
          sidebarOpen,
          fullscreen,
          bars,
          toggleSidebar,
          toggleFullscreen,
          toggleBar,
          isBarCollapsed,
          setFullscreen,
          navLevel,
          setNavLevel,
          tocItems,
          setTocItems,
          tocReady,
          setTocReady,
          katexCss,
          setKatexCss,
          showExamples,
          setShowExamples,
          digestFilter,
          updateDigestFilter,
          digest,
          setDigest,
          digestSrc,
          setDigestSrc,
          digestBusy,
          setDigestBusy,
          digestError,
          setDigestError,
          digestShownMs,
          setDigestShownMs,
          digestTocGroups,
          setDigestTocGroups,
          exampleFilter,
          updateExampleFilter,
          examplesLoading,
          setExamplesLoading,
          exampleLimit,
          setExampleLimit,
          wrongbookIds,
          setWrongbookIds,
          searchHits,
          setSearchHits,
          searchIndex,
          setSearchIndex,
          sideView,
          setSideView,
          bookmarkEntries,
          setBookmarkEntries,
          bookmarkError,
          setBookmarkError,
          bookmarkLoading,
          setBookmarkLoading,
          bookmarkFilter,
          setBookmarkFilter,
          markEntries,
          setMarkEntries,
          markError,
          setMarkError,
          markLoading,
          setMarkLoading,
          markFilter,
          setMarkFilter,
          progressData,
          setProgressData,
          progressError,
          setProgressError,
          recogBusy,
          setRecogBusy,
          wrongbookEntries,
          setWrongbookEntries,
          wrongbookEntriesError,
          setWrongbookEntriesError,
          wrongbookFilter,
          updateWrongbookFilter,
          bookmarkDraft,
          setBookmarkDraft,
          bookmarkSaving,
          setBookmarkSaving,
          noteEdit,
          setNoteEdit,
          redoItem,
          setRedoItem,
          lecturePop,
          setLecturePop,
          popFilter,
          setPopFilter,
          dueAll,
          setDueAll,
          tocCacheRef,
          docTabs,
          setDocTabs,
          docActive,
          setDocActive,
          bridgeRef,
          frameMapRef,
          bridgesRef,
          handlersRef,
          docTabsRef,
          docActiveRef,
          docSeqRef,
          docHadTabsRef,
          selCleanupRef,
          posRef,
          docPosRef,
          selRef,
          activeDoc,
          ready,
          blocks,
          activeAnchor,
          capabilities,
          bridgeFor,
          activeFrame,
          progressStatus,
          setProgressSaveFailed,
          patchDoc,
          patchActive,
          activateDoc,
          closeDoc,
          api,
          hostLayout,
        };
        usePanelReader(panel);
        usePanelNavigation(panel);
        usePanelDigest(panel);
        usePanelLearning(panel);
        usePanelAiOperations(panel);
        return usePanelComposition(panel);
      };
    }

    return {
      inject: ['slots', 'locale', 'remote'],
      async apply(ctx) {
        /* 先装命名空间再注册插槽：面板首帧就可能用到 api，挂载失败也不阻止入口出现，
         * 错误文本留着给面板显示，方便区分「Host 没注册」和「Client 没挂载」。 */
        try {
          const unmount = await ctx.remote.$mount(MATH_LECTURE_REMOTE);
          if (typeof unmount === 'function') {
            ctx.effect(() => unmount, 'math-lecture-panel: remote namespace');
          }
        } catch (err) {
          remoteMountError = errText(err);
        }

        ctx.effect(() => {
          const tag = document.createElement('style');
          tag.setAttribute('data-plugin-css', 'math-lecture-panel');
          tag.textContent = CSS;
          document.head.appendChild(tag);
          return () => {
            if (tag.parentNode) tag.parentNode.removeChild(tag);
          };
        }, 'math-lecture-panel: styles');

        /* / HOSTFIT T-4 显式注册面板字典：宿主不会按 locale 目录自动注入，未 register 的 20 键是死字典。
         * 注册收进 ctx.effect —— 宿主的 LocaleRuntime.register 返回幂等注销函数，
         * 卸载（或 HMR 再物化）时靠它把整份字典退出运行时；重载先注销上一份再注册当前字典，
         * 不再让「重复注册抛 already-registered 被吞」把旧字典永久留在持久运行时里（改字典不生效）。
         * bind 独立兜底：t() miss 回退内置 zh 默认文案，不回退 raw key。 */
        let bindT = (k) => resolveLocaleText(undefined, LOCALE_DICT, k);
        let localeRegistration = null;
        if (ctx.locale) {
          ctx.effect(() => {
            const unregister = () => {
              const off = localeRegistration;
              localeRegistration = null;
              if (typeof off === 'function') {
                try {
                  off();
                } catch {
                  /* 已注销过：幂等 */
                }
              }
            };
            /* 重载先注销：上一份还有效时不让它挡住当前字典 */
            unregister();
            if (typeof ctx.locale.register === 'function') {
              try {
                const off = ctx.locale.register(NS, LOCALE_DICT);
                localeRegistration = typeof off === 'function' ? off : null;
              } catch {
                /* 运行时拒收（没有注销语义的实现）：字典缺失由 bind 兜底，不影响面板可用 */
              }
            }
            return unregister;
          }, 'math-lecture-panel: locale');
          try {
            if (typeof ctx.locale.bind === 'function') {
              const hostT = ctx.locale.bind(NS);
              bindT = (k) => resolveLocaleText(hostT, LOCALE_DICT, k);
            }
          } catch {
            bindT = (k) => resolveLocaleText(undefined, LOCALE_DICT, k);
          }
        }
        /* 面板文案出口接上宿主 bind 结果——渲染处一律经 lt() 取值，
         * 宿主切到 English 时短文案与空态跟着换；卸载后退回内置 zh 兜底，不留跨实例的串味。 */
        ctx.effect(() => {
          panelLocaleT = bindT;
          return () => {
            panelLocaleT = (key) => resolveLocaleText(undefined, LOCALE_DICT, key);
          };
        }, 'math-lecture-panel: locale text');

        const Panel = createPanel(ctx);
        const intentConsumer = createIntentConsumer(createApi(ctx), getActivePanelOperationBus);
        ctx.effect(() => {
          intentConsumer.start();
          return () => intentConsumer.stop();
        }, 'math-lecture-panel: intent consumer');
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 20,
              locale: NS,
              label: () => bindT('panel'),
            },
            BookIcon,
          ),
        );

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
            },
            Panel,
          ),
        );
      },

      /* 内部纯逻辑测试接缝（不参与宿主装配）：供 Node 测试骨架取用状态转移/缓存/序号守卫等纯函数 */
      __mlpTest: {
        REVIEW_DAYS,
        DIGEST_CACHE_BUDGET,
        resolveTheme,
        gradeEntry,
        utf8ByteLength,
        digestEntryBytes,
        evictDigestCache,
        createSeqGuard,
        readLS,
        writeLS,
        LS,
        LS_LEGACY,
        rootThemeState,
        lectureLabelOf,
        PLAINTEXT_SKIP_SELECTOR,
        DIFFICULTY,
        DIFFICULTY_LABEL,
        DIGEST_DIFFICULTY,
        isDifficulty,
        errText,
        REVISION_CONFLICT_CODE,
        PRIMITIVES_POLL_MS,
        PRIMITIVES_POLL_LIMIT,
        /* primitives 探测状态与重置（g9-inject 数 60s 窗口内的 require 次数；只增，不参与宿主装配） */
        primitivesProbe: {
          resolve: () => resolvePrimitives(),
          state: () => ({ misses: primitivesProbeMisses, unavailable: primitivesUnavailable }),
          reset: () => {
            primitives = null;
            primitivesProbeMisses = 0;
            primitivesUnavailable = false;
          },
        },
        LOCALE_DICT,
        resolveLocaleText,
        /* 构建版本戳解析（占位符未注入时回落手写基线），g9-inject 直接断言两种取值 */
        resolveBuildStamp,
        /* 宿主组件错误边界（只增，不参与宿主装配）；g9-inject 直接断言回退与 warn */
        HostBoundary,
        hostSafe,
        /* 注入串（展开后的真值，g6-probes 拿它做参照）与模板、占位符、展开函数（只增） */
        WB_INJECT: WB_INJECT_SCRIPT,
        WB_INJECT_TEMPLATE: WB_INJECT,
        WB_DIFF_PLACEHOLDER,
        wbDiffWhitelist,
        /* 面板文案出口（apply 里接宿主 bind 结果），g9-inject 直接断言切换语言后的取值 */
        panelText: (key) => lt(key),
        normalizeRestoredEntry,
        /* 书签取位纯函数（lead 裁决 D8）：只增不减，测试用例 tk003 的接缝断言直接调它 */
        bookmarkDraftOf,
        /* 汇总重建预算与注入纯函数（lead 裁决 D8）：只增不减，tk022 的接缝断言直接调 */
        digestDocument,
        digestScaleBudget,
        /* 视图判别式状态表与求值（lead 裁决 D8 同口径：只增不减）：g2-probes 直接断言
         * 五种 kind 的面 / 导航头 / 页签行 / 例题行开关 / 滚动槽；TK-143 的白名单判定同时给出。 */
        VIEW_TABLE,
        resolveView,
        /* 导航头档位 → 按钮规格，g6-probes 直接断两档文案与动作（只增不减） */
        navSpecOf,
        /* 汇总面滚动记忆的补定位（只增不减），g6-probes 直接调它断言取值口径 */
        restoreDigestScroll,
        /* task-18：选区上下文算法仍为同一实现（桥消费），g4-probes 比对桥快照口径 */
        selectionContextOf,
        SIDE_VIEWS,
        isSideView,
        createAiBus,
        MATH_LECTURE_OPERATION_SPECS,
        createPanelOperationBus,
        createUnsupportedClientHandlers,
        createIntentConsumer,
        REMOTE_METHODS,
      },
    };
  },
});

/* 源片占位：const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__'; */
/* 源片占位：const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER; */
/* RPC 源片参数：readLectureFile: ['key'] */
