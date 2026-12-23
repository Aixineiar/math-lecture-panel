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
  id: '@aixineiar/math-lecture',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;
    /* memo 兜底：测试桩 React 可能未提供；宿主真实 React 必有 React.memo */
    const memo = React.memo || ((fn) => fn);

    /* 构建版本 stamp：真机状态栏小字判据，随每次返修递增后缀（base=提交短 hash，后缀 lazy1…）。 */
    const BUILD_STAMP = '6622045·lazy4';
    /* 构建期注入位：tools/dev/build-client.mjs 对「源片 + 注入投影」的确定性内容取 sha256 前 7 位，
     * 把下面这行的值替换成该内容指纹；同样的内容必得同戳，任一源片或投影字节变化戳即变化，与 git HEAD 无关。
     * 尚未构建时它保持占位符，resolveBuildStamp 退回上一行手写基线（6622045·lazy4 是历史基线，不随 HEAD 改写）。 */
    const BUILD_STAMP_PLACEHOLDER = '__MLP_BUILD_STAMP__';
    // prettier-ignore
    const BUILD_STAMP_INJECT = "4ba2b60";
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

    /* ── 弹层外部点击收起（UX-5：单点实现） ──────────────────────────────────
     * 顶部工具条那几个下拉（本讲例题 / 本讲错题 / 本篇标记）点弹层外面要能收起；每个弹层各挂
     * 一条 document.mousedown + closest(...) 会有四个各自漏判的缺口：只有 pointerdown 的输入
     * （触屏、笔）在部分宿主不补发 mousedown；宿主捕获监听可能中途 stopPropagation；被包进
     * shadow root 时 ev.target 被重定向成 shadow host、closest() 恒 null；Esc 与多弹层互斥各写各的。
     * 收敛成一条路径：window 捕获阶段收 pointerdown / mousedown（捕获链最前，中间层挡不住），
     * composedPath() 判内外（跨 shadow boundary 仍认得出内层节点），同一事件只处理一次，
     * Esc 收最上面一层，后开的弹层先把先开的收掉（多弹层互斥）。
     * 注册项只存选择器、不持 DOM 引用：面板整树重渲染后选择器仍然有效，不会变成悬空节点。 */
    const DISMISS_LAYERS = [];
    let dismissBound = false;
    let dismissSeen = null;

    /* 事件的传播路径：优先 composedPath（跨 shadow），退到 parentNode/host 链。
     * 测试夹具可直接给 ev.__mlpPath 指定路径，不必造 DOM。 */
    function dismissPathOf(ev) {
      if (!ev) return [];
      if (Array.isArray(ev.__mlpPath) && ev.__mlpPath.length) return ev.__mlpPath;
      if (typeof ev.composedPath === 'function') {
        const path = ev.composedPath();
        if (path && path.length) return path;
      }
      const out = [];
      let node = ev.target || null;
      while (node) {
        out.push(node);
        node = node.parentNode || node.host || null;
      }
      return out;
    }

    /* 路径上是否有节点命中任一选择器（内部点击判据） */
    function dismissHits(selectors, ev) {
      const list = (Array.isArray(selectors) ? selectors : [selectors]).filter(Boolean);
      if (!list.length) return false;
      for (const node of dismissPathOf(ev)) {
        if (!node || typeof node.matches !== 'function') continue;
        for (const sel of list) {
          if (node.matches(sel)) return true;
        }
      }
      /* 路径拿不到（老宿主没有 composedPath、target 是重定向后的空壳）时退回 closest */
      const target = ev && ev.target;
      if (target && typeof target.closest === 'function') {
        for (const sel of list) {
          if (target.closest(sel)) return true;
        }
      }
      return false;
    }

    function removeDismissLayer(layer) {
      const index = DISMISS_LAYERS.indexOf(layer);
      if (index >= 0) DISMISS_LAYERS.splice(index, 1);
      if (!DISMISS_LAYERS.length) unbindDismissListeners();
    }

    function closeDismissLayer(layer) {
      if (!layer || layer.closed) return;
      layer.closed = true;
      removeDismissLayer(layer);
      try {
        layer.onClose();
      } catch {
        /* 关闭回调抛错不该带崩整棵面板树；这一层已经移出栈，不会重复关 */
      }
    }

    function onDismissPointerDown(ev) {
      if (!DISMISS_LAYERS.length) return;
      if (dismissSeen === ev) return;
      dismissSeen = ev;
      DISMISS_LAYERS.slice().forEach((layer) => {
        if (dismissHits(layer.within, ev)) return;
        closeDismissLayer(layer);
      });
    }

    function onDismissKeyDown(ev) {
      if (!DISMISS_LAYERS.length || !ev || ev.key !== 'Escape') return;
      closeDismissLayer(DISMISS_LAYERS[DISMISS_LAYERS.length - 1]);
    }

    /* 窗口失焦也当「点了外面」：讲义正文是独立 iframe，点正文时 pointerdown 根本到不了面板
     * 这一侧的 window（事件被 iframe 自己吃掉），真机上就成了「点正文收不起来」。
     * 面板窗口失焦（focus 进了正文 iframe / 宿主别的区域）是这类点击唯一能收到的信号，
     * 与 pointerdown 同一套栈语义：整栈收起（此时用户已经离开这一层，不该留半层）。 */
    function onDismissWindowBlur() {
      if (!DISMISS_LAYERS.length) return;
      DISMISS_LAYERS.slice().forEach((layer) => closeDismissLayer(layer));
    }

    function bindDismissListeners() {
      if (dismissBound || typeof window === 'undefined') return;
      dismissBound = true;
      const targets = [window];
      if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        targets.push(document);
      }
      targets.forEach((target) => {
        target.addEventListener('pointerdown', onDismissPointerDown, true);
        target.addEventListener('mousedown', onDismissPointerDown, true);
        target.addEventListener('keydown', onDismissKeyDown, true);
        target.addEventListener('blur', onDismissWindowBlur);
      });
    }

    function unbindDismissListeners() {
      if (!dismissBound) return;
      dismissBound = false;
      dismissSeen = null;
      const targets = [window];
      if (typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
        targets.push(document);
      }
      targets.forEach((target) => {
        target.removeEventListener('pointerdown', onDismissPointerDown, true);
        target.removeEventListener('mousedown', onDismissPointerDown, true);
        target.removeEventListener('keydown', onDismissKeyDown, true);
        target.removeEventListener('blur', onDismissWindowBlur);
      });
    }

    /* 登记一个打开的弹层；返回注销函数（卸载或关闭时调用，不触发 onClose）。
     * stack=true 表示允许与已开弹层并存（默认互斥：后开的先关掉先开的）。 */
    function bindOutsideDismiss(options) {
      const opts = options || {};
      const within = (Array.isArray(opts.within) ? opts.within : [opts.within]).filter(Boolean);
      if (!within.length || typeof opts.onClose !== 'function') return () => {};
      if (!opts.stack) DISMISS_LAYERS.slice().forEach((prev) => closeDismissLayer(prev));
      const layer = { within, onClose: opts.onClose, closed: false };
      DISMISS_LAYERS.push(layer);
      bindDismissListeners();
      return () => {
        if (layer.closed) return;
        layer.closed = true;
        removeDismissLayer(layer);
      };
    }

    /* 学科描述符（TK-169 S2③⑩）：构建期由 build-client 从 math/subject.mjs 注入（id + displayName）。
     * PANEL_ID / NS / 字典 panel 键 / 阅读层标题全部由描述符派生，不再手写学科字面量；
     * 值冻结面：派生结果必须等于 'math-lecture' / 'math-lecture.panel'
     * （tests/engineering/tk169-subject.test.mjs 断言），改值须先过 lead。 */
    const SUBJECT = { id: 'math-lecture', displayName: { zh: '高数讲义', en: 'Math lectures' } };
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
        emptyWrongNoneNote:
          'Tap “+ Mistake” in the example list, or select an example in the reader and tap “+ Mistake”',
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

    /* 同名关系（TK-60）：本文件是面板闭包源片，与 src/template/runtime/reading-core.js（628 行，讲义
     * iframe 内 IIFE 参考实现，另有 2 份同哈希 vendor 镜像）是**同名独立实现、互不同步**——同一批行为
     * （阅读进度/明暗/目录跳转/答案折叠/回到顶部）的两种独立实现，代码零共享；长行零共享（改动前
     * >20 字符行 398/533，相同 0）。行为规格见 docs/motion.md；改动须 `npm run build:client`
     * （本片在 src/plugin/math-lecture/client.parts.json 的 parts[2]）。旧包
     * src/plugin/client/src/core/20-reading-core.js（756 行）是同名旧副本，同样不随本文件同步。 */
    /* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
    function legacyLSKey(key) {
      for (const prop of Object.keys(LS_LEGACY)) {
        if (LS[prop] === key) return LS_LEGACY[prop];
      }
      return null;
    }
    /* ── 工作区级 localStorage 作用域（多工作区，design §5.3）─────────────────────
     * 只有内容/讲次相关键随工作区隔离：lecture、docTabs、digestFilter、exampleFilter、wrongFilter、dir。
     * 映射 mlp.panel.<short> → mlp.panel.ws.<id>.<short>（id 是安全 slug，无需编码）；全局 UI 偏好
     * （pack/theme/sidebar/fullscreen/bars/level/tocExamples/sideView）保持原键。LS 14 键表本身不动。
     * 作用域为空（旧调用路径、全部 createPanelFixture 测试）时读写与历史逐字一致。
     * default 迁移回落：仅当作用域是 default 且 scoped 键不存在时读旧的无前缀键（含更早的连字符旧键）；
     * 命中后写只写 scoped 键，不双写。其他工作区无 scoped 值时回各 readLS 的默认值，互不串。 */
    const LS_WORKSPACE_KEYS = [LS.lecture, LS.docTabs, LS.digestFilter, LS.exampleFilter, LS.wrongFilter, LS.dir];
    const LS_WORKSPACE_PREFIX = 'mlp.panel.';
    const LS_WORKSPACE_NS = 'mlp.panel.ws.';
    let lsWorkspaceScope = '';
    let lsWorkspaceInheritLegacy = false;

    /* 外层 WorkspaceHost 在挂载内层面板前设置当前工作区；id 非安全 slug 时作用域置空。 */
    function setWorkspaceLsScope(id, options) {
      const slug = typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : '';
      lsWorkspaceScope = slug;
      const optIn =
        options && Object.prototype.hasOwnProperty.call(options, 'inheritLegacy')
          ? !!options.inheritLegacy
          : slug === 'default';
      lsWorkspaceInheritLegacy = slug === 'default' && optIn;
    }

    /* 非内容键或作用域为空 → 原键；内容键且作用域非空 → 加工作区命名空间。 */
    function workspaceLsKeyOf(key) {
      if (!lsWorkspaceScope || LS_WORKSPACE_KEYS.indexOf(key) < 0) return key;
      return LS_WORKSPACE_NS + lsWorkspaceScope + '.' + String(key).slice(LS_WORKSPACE_PREFIX.length);
    }

    /* 旧读路径：无作用域时的原键 + 更早的连字符旧键回退（LS_LEGACY）。 */
    function readLegacyLSValue(key) {
      let v = localStorage.getItem(key);
      if (v == null) {
        const old = legacyLSKey(key);
        if (old) v = localStorage.getItem(old);
      }
      return v;
    }
    function readLS(key, fallback) {
      try {
        const scoped = workspaceLsKeyOf(key);
        if (scoped === key) {
          const v = readLegacyLSValue(key);
          return v == null ? fallback : v;
        }
        let v = localStorage.getItem(scoped);
        if (v == null && lsWorkspaceScope === 'default' && lsWorkspaceInheritLegacy) v = readLegacyLSValue(key);
        return v == null ? fallback : v;
      } catch {
        /* 存储不可用（隐私模式/配额）或取值异常：按缺省值继续 */ return fallback;
      }
    }
    function writeLS(key, value) {
      try {
        const scoped = workspaceLsKeyOf(key);
        localStorage.setItem(scoped, value);
        if (scoped === key) {
          const old = legacyLSKey(key);
          if (old && localStorage.getItem(old) != null) localStorage.removeItem(old);
        }
      } catch {
        /* 隐私模式读不到存储：按缺省值继续 */
      }
    }
    /* 已识别原始讲义但当前工作区索引为空：目录、识别视图与状态栏共用同一句可操作提示（§5.5）。 */
    function emptyIndexUnbuiltText(n) {
      const count = Number(n) || 0;
      return lt('emptyIndexUnbuilt').replace('{n}', String(count));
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
    /* 页签落盘的取值域（§4.3 集合页签不落盘）：只认 digest 与 lecture 两类。
     * 集合页签与 AI 结果面留在内存，刷新即清；写盘若把非 digest 一律当成 lecture，
     * 集合页签一开就被记成讲次页签，刷新后按讲次恢复出一个空页签。
     * 读侧 readSavedTabs 的白名单也恰好是这两值（讲次还要带 key 才恢复得出正文）。 */
    function savableDocTabs(tabs) {
      return (Array.isArray(tabs) ? tabs : []).filter(
        (item) => item && (item.kind === 'digest' || item.kind === 'lecture'),
      );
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
var BRIDGE_CONTRACT = {"channel":"mlp-bridge","version":1,"messages":[{"type":"ready","dir":"to-panel","payload":["pack?","lectureNumber","title","blocks","capabilities"],"capability":null},{"type":"theme-sync","dir":"to-frame","payload":["theme"],"capability":"theme"},{"type":"pack-sync","dir":"to-frame","payload":["pack"],"capability":"pack"},{"type":"search","dir":"to-frame","payload":["query","caseSensitive?","limit?"],"capability":"search"},{"type":"mark","dir":"to-frame","payload":["action","mark?","markId?"],"capability":"mark"},{"type":"jump","dir":"to-frame","payload":["blockId?","anchor?","behavior?"],"capability":"jump"},{"type":"reply","dir":"bidirectional","payload":["ok","error?","hits?","total?","found?","blockId?","applied?","pack?"],"capability":null},{"type":"progress","dir":"to-panel","payload":["blockId","anchor","scrollRatio"],"capability":"progress"},{"type":"wrongbook-add","dir":"to-panel","payload":["blockId","label?","difficulty?"],"capability":null},{"type":"mark-add","dir":"to-panel","payload":["color?","markId?","selection?"],"capability":null},{"type":"mark-remove","dir":"to-panel","payload":["markId"],"capability":null},{"type":"pack-changed","dir":"to-panel","payload":["pack"],"capability":null},{"type":"select","dir":"to-frame","payload":["blockId","quote","prefix?","suffix?"],"capability":"select"},{"type":"viewport","dir":"to-panel","payload":["visibleBlocks","scrollRatio"],"capability":"viewport"},{"type":"host-tokens","dir":"to-frame","payload":["tokens"],"capability":"hostTokens"},{"type":"selection","dir":"to-panel","payload":["blockId","quote","prefix","suffix","anchor?"],"capability":"selection"},{"type":"frame","dir":"to-frame","payload":["action","html?","scrollRatio?"],"capability":"frame"},{"type":"digest-open","dir":"to-panel","payload":["lecture","blockId","anchor"],"capability":"digest"},{"type":"panel-event","dir":"to-panel","payload":["name"],"capability":"panelEvents"}]};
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
function jumpTo(target, behavior) {
var el = main.querySelector('[data-block-id="' + target + '"]') || document.getElementById(target);
if (!el) return false;
var core = window.MLP && window.MLP.core;
if (!core || typeof core.jumpTo !== 'function') return false;
core.jumpTo(el, null, { behavior: behavior });
return true;
}
var PLAINTEXT_SKIP_SELECTOR = '.katex, script, style, .mlp-fig-frame';
var INTERACTIVE_SELECTOR =
'summary, details, a, button, label, input, select, textarea, [data-mlp-mk-bar], [data-mlp-tip], [data-mlp-no-open]';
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
if (typeof window.getSelection !== 'function') return null;
var sel = window.getSelection();
if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
var range = sel.getRangeAt(0);
function blockOfNode(node) {
var el = node;
while (el) {
if (el.nodeType === 1) {
if (el.getAttribute && el.getAttribute('data-block-id')) return el;
if (typeof el.closest === 'function') {
var hit = el.closest('[data-block-id]');
if (hit) return hit;
}
}
el = el.parentNode || el.parentElement || null;
}
return null;
}
var blockEl = blockOfNode(range.startContainer);
if (!blockEl) return null;
var blockId = blockEl.getAttribute('data-block-id') || '';
if (!blockId) return null;
var doc = blockEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
var quote = '';
var prefix = '';
var suffix = '';
var canPlain = !!(doc && typeof doc.createTreeWalker === 'function' && typeof range.comparePoint === 'function');
if (canPlain) {
function skippedAncestor(node) {
var el = node && node.parentNode;
while (el && el !== blockEl) {
if (el.nodeType === 1) {
var tag = String(el.tagName || el.nodeName || '').toLowerCase();
if (tag === 'script' || tag === 'style') return true;
var cls = '';
try {
cls = String((el.getAttribute && el.getAttribute('class')) || el.className || '');
} catch {
cls = '';
}
if ((' ' + cls + ' ').indexOf(' katex ') >= 0) return true;
if ((' ' + cls + ' ').indexOf(' mlp-fig-frame ') >= 0) return true;
}
el = el.parentNode;
}
return false;
}
var modelNodes = [];
var modelOffsets = [];
var modelPlain = '';
var walker = doc.createTreeWalker(blockEl, 4, null, false);
var cursor = walker.nextNode();
while (cursor) {
if (cursor.nodeType === 3 && !skippedAncestor(cursor)) {
var val = String(cursor.nodeValue || '');
if (val) {
modelNodes.push(cursor);
modelOffsets.push(modelPlain.length);
modelPlain += val;
}
}
cursor = walker.nextNode();
}
var parts = [];
var firstOffset = -1;
var lastEndAbs = 0;
var touched = false;
for (var i = 0; i < modelNodes.length; i++) {
var tn = modelNodes[i];
var tnLen = String(tn.nodeValue || '').length;
var c0 = 0;
var c1 = 0;
try {
c0 = range.comparePoint(tn, 0);
c1 = range.comparePoint(tn, tnLen);
} catch {
continue;
}
if (c1 < 0 || c0 > 0) continue;
touched = true;
var startIn = c0 < 0 ? (range.startContainer === tn ? range.startOffset : 0) : 0;
var endIn = c1 > 0 ? (range.endContainer === tn ? range.endOffset : tnLen) : tnLen;
if (endIn <= startIn) continue;
if (startIn < 0) startIn = 0;
if (endIn > tnLen) endIn = tnLen;
var absStart = modelOffsets[i] + startIn;
var absEnd = modelOffsets[i] + endIn;
if (firstOffset < 0) firstOffset = absStart;
lastEndAbs = absEnd;
parts.push(String(tn.nodeValue || '').slice(startIn, endIn));
}
quote = parts.join('');
if (firstOffset >= 0 && full) {
prefix = modelPlain.slice(Math.max(0, firstOffset - 32), firstOffset);
suffix = modelPlain.slice(lastEndAbs, lastEndAbs + 32);
}
if (!quote || !quote.trim()) {
var emptyPayload = {
blockId: blockId,
anchor: blockEl.id || '',
quote: '',
prefix: '',
suffix: '',
empty: true,
reason: touched ? 'whitespace-only' : 'formula-only',
};
post('selection', emptyPayload);
return emptyPayload;
}
} else {
quote = String(range.toString() || '');
if (!quote.trim()) return null;
if (full && doc && typeof doc.createRange === 'function') {
try {
var before = doc.createRange();
before.selectNodeContents(blockEl);
before.setEnd(range.startContainer, range.startOffset);
prefix = String(before.toString() || '').slice(-32);
var after = doc.createRange();
after.selectNodeContents(blockEl);
after.setStart(range.endContainer, range.endOffset);
suffix = String(after.toString() || '').slice(0, 32);
} catch {
prefix = '';
suffix = '';
}
}
}
var payload = { blockId: blockId, anchor: blockEl.id || '', quote: quote, prefix: prefix, suffix: suffix };
var endBlock = blockOfNode(range.endContainer);
var endBlockId = endBlock ? endBlock.getAttribute('data-block-id') || '' : '';
if (endBlockId && endBlockId !== blockId) {
payload.endBlockId = endBlockId;
payload.crossBlock = true;
}
post('selection', payload);
return payload;
}
window.__mlpSelectionSnapshot = selectionSnapshot;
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
while (source.firstChild) {
var node = source.firstChild;
frag.appendChild(document.importNode(node, true));
source.removeChild(node);
}
main.appendChild(frag);
return true;
} catch {
return false;
}
}
function refreshReading() {
var coreApi = window.MLP && window.MLP.core;
if (coreApi && typeof coreApi.rebind === 'function') {
coreApi.rebind();
return true;
}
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
var progressOrigin = 'init';
var userScrollUntil = 0;
var jumpScrollUntil = 0;
var pointerDown = false;
function noteUserIntent(windowMs) {
userScrollUntil = Math.max(userScrollUntil, Date.now() + (windowMs || 700));
}
function markJumpScroll() {
jumpScrollUntil = Date.now() + 2500;
}
function scrollOriginNow() {
if (Date.now() <= jumpScrollUntil) return 'jump';
if (pointerDown || Date.now() <= userScrollUntil) return 'user';
return 'init';
}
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
origin: progressOrigin,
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
try {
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
var found;
if (target) markJumpScroll();
found = jumpTo(target, p.behavior);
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
var scrolled;
markJumpScroll();
scrolled = scrollToFrame(p.scrollRatio);
result = { ok: scrolled, applied: scrolled };
} else {
result = { ok: false, error: 'unknown frame action' };
}
break;
default:
result = { ok: false, error: 'unknown type ' + d.type };
}
} catch (err) {
result = { ok: false, found: false, error: 'frame-throw', detail: String((err && err.message) || err) };
}
if (d.id) reply(ev.source, d.id, result);
});
window.addEventListener(
'scroll',
function () {
progressOrigin = scrollOriginNow();
clearTimeout(progressTimer);
progressTimer = setTimeout(reportProgress, 300);
},
{ passive: true },
);
window.addEventListener(
'wheel',
function () {
noteUserIntent(800);
},
{ passive: true },
);
window.addEventListener(
'touchstart',
function () {
noteUserIntent(1500);
},
{ passive: true },
);
window.addEventListener(
'touchmove',
function () {
noteUserIntent(1500);
},
{ passive: true },
);
window.addEventListener(
'pointerdown',
function () {
pointerDown = true;
noteUserIntent(1500);
},
true,
);
window.addEventListener(
'pointerup',
function () {
pointerDown = false;
noteUserIntent(500);
},
true,
);
window.addEventListener(
'pointercancel',
function () {
pointerDown = false;
},
true,
);
document.addEventListener('keydown', function (ev) {
var k = ev && ev.key;
if (
k === 'ArrowUp' ||
k === 'ArrowDown' ||
k === 'ArrowLeft' ||
k === 'ArrowRight' ||
k === 'PageUp' ||
k === 'PageDown' ||
k === 'Home' ||
k === 'End' ||
k === ' ' ||
k === 'Spacebar'
) {
noteUserIntent(2500);
return;
}
if (k === 'Escape') post('panel-event', { name: 'escape' });
});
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
var opener = t.closest('[data-mlp-open]');
if (opener) {
var item = opener.closest('[data-lecture][data-block]');
if (item) {
ev.preventDefault();
post('digest-open', {
lecture: item.getAttribute('data-lecture') || '',
blockId: item.getAttribute('data-block') || '',
anchor: item.getAttribute('data-anchor') || '',
});
}
}
return;
}
if (!t.closest(INTERACTIVE_SELECTOR)) {
post('panel-event', { name: 'pointerdown' });
} else if (t.closest('a[href^="#"], .mlp-toc-item, #mlp-back-to-top, .mlp-toc-head, .mlp-toc-row')) {
markJumpScroll();
}
},
true,
);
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
    /* 汇总 srcdoc 的注入合成：一遍整串拼接做完三件事——<html> 上写嵌入标记与当前风格/明暗；
     * </head> 前插隐藏样式（与 readerDocument 同一段）；同位置压首帧主题封条（文档自带的主题
     * 引导脚本会改写这三个属性，紧跟一段同值脚本才不会先闪系统色）。两个注入点都不必扫全篇
     * （<html> 在开头、</head> 在 head 末尾），两枚印记都在时只改写根属性，重复调用结果逐字相同。 */
    function digestDocument(html, pack, theme) {
      let src = String(html || '');
      if (!src) return src;
      /* UX9-P0：碎片（既无 <html> 也无 <body>，如分片断流后留下的首屏片段）不许直接进 iframe——
       * 片段没有文档骨架，iframe 会整页留白。先包成完整文档再做注入，保证正文区一定有骨架可挂。 */
      if (!EMBED_ROOT_TAG.test(src) && !EMBED_BODY_TAG.test(src)) {
        src = '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"></head><body>' + src + '</body></html>';
      }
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

    /* UX9-B4：目录/计数从标记串扫描，不再 DOMParser 整篇 HTML。
     * 先前的流程在首屏后、拼完后各用 DOMParser 解析一遍 14.7 MiB 字符串；
     * 这里只走正则取 section/article 上的元数据（id/讲次/块 id/锚点/标题），不进题干正文。
     * 纯函数、无全局依赖，Node 测试可直接调。 */
    function stripMarkupText(raw) {
      return String(raw || '')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
    }

    function digestTocFromMarkup(html) {
      const src = String(html || '');
      if (!src) return [];
      const groups = [];
      const sectionRe = /<section\b[^>]*class="[^"]*mlp-digest-lecture[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
      let sectionMatch;
      while ((sectionMatch = sectionRe.exec(src)) != null) {
        const tag = sectionMatch[0].slice(0, sectionMatch[0].length - sectionMatch[1].length - '</section>'.length);
        const body = sectionMatch[1];
        const id = (tag.match(/id="([^"]+)"/) || [])[1] || '';
        const lecture = (tag.match(/data-lecture="([^"]+)"/) || [])[1] || '';
        const h2 = body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
        const title = h2 ? stripMarkupText(h2[1]) : lecture;
        const items = [];
        const articleRe = /<article\b[^>]*class="[^"]*mlp-digest-item[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
        let articleMatch;
        while ((articleMatch = articleRe.exec(body)) != null) {
          const atag = articleMatch[0].slice(0, articleMatch[0].length - articleMatch[1].length - '</article>'.length);
          const abody = articleMatch[1];
          const artId = (atag.match(/id="([^"]+)"/) || [])[1] || '';
          const blockId = (atag.match(/data-block="([^"]+)"/) || [])[1] || '';
          const anchorRaw = (atag.match(/data-anchor="([^"]+)"/) || [])[1] || '';
          const titleM = abody.match(/<span\b[^>]*class="[^"]*mlp-ex-title[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
          items.push({
            id: artId,
            blockId,
            anchor: anchorRaw || '#' + blockId,
            label: titleM ? stripMarkupText(titleM[1]) : artId,
            lecture,
          });
        }
        groups.push({ id, lecture, title: title || lecture, items });
      }
      return groups;
    }

    /* ── 汇总按讲次分页（TK-14 / TK-39）：整篇取回后按讲次边界 + 节点预算切片，每页一个 srcdoc ──
     * 节点数按 section 内元素起标签数实测累加（不按字节估算、不写死页数）；单讲自身超预算时独占
     * 一页并计入 oversize，保证「每页节点 ≤ 预算」只在单讲不可再分时才放宽。
     * 不新增 host RPC、不做虚拟滚动、不复用 frame.append/reinitDigestReading（那条路曾致第 9~15 讲
     * 永久缺失，见上方 399 行注释与 TK-17）。目录跨页跳转由面板侧换页 + 等目标页 ready 完成。 */
    const DIGEST_SECTION_RE = /<section\b[^>]*class="[^"]*mlp-digest-lecture[^"]*"[^>]*>[\s\S]*?<\/section>/gi;
    const DIGEST_TAG_RE = /<[a-zA-Z][\w:-]*(?:\s[^<>]*)?\/?>/g;
    function digestNodeCountOf(html) {
      const found = String(html || '').match(DIGEST_TAG_RE);
      return found ? found.length : 0;
    }

    /* 返回 { budget, totalNodes, lectures, head, tail, pages[], index{id→页序号}, oversize }。
     * head/tail 是首节之前与末节之后的文档骨架（head 里含统计条），每页由 head + 节区间 + tail 组成；
     * pages[i] = { index, page, lectures[], ids[], nodes, articles, from, to }，from/to 为整篇字符区间。 */
    function digestLecturePages(html, budget) {
      const src = String(html || '');
      const nodeBudget = Number(budget) > 0 ? Number(budget) : DIGEST_NODE_BUDGET;
      const plan = {
        budget: nodeBudget,
        totalNodes: digestNodeCountOf(src),
        lectures: 0,
        head: '',
        tail: '',
        pages: [],
        index: {},
        oversize: 0,
      };
      const sections = [];
      DIGEST_SECTION_RE.lastIndex = 0;
      let match;
      while ((match = DIGEST_SECTION_RE.exec(src)) != null) {
        const sectionHtml = match[0];
        const lectureMatch = sectionHtml.match(/data-lecture="([^"]+)"/);
        const idMatch = sectionHtml.match(/id="([^"]+)"/);
        sections.push({
          lecture: lectureMatch ? lectureMatch[1] : '',
          id: idMatch ? idMatch[1] : '',
          start: match.index,
          end: match.index + sectionHtml.length,
          nodes: digestNodeCountOf(sectionHtml),
          articles: (sectionHtml.match(/<article\b/g) || []).length,
        });
      }
      plan.lectures = sections.length;
      if (!sections.length) {
        /* 无讲次 section 的文档（空汇总/片段）整篇一页，head 直接装全文。 */
        plan.head = src;
        plan.pages.push({
          index: 0,
          page: 1,
          lectures: [],
          ids: [],
          nodes: plan.totalNodes,
          articles: 0,
          from: src.length,
          to: src.length,
        });
        return plan;
      }
      plan.head = src.slice(0, sections[0].start);
      plan.tail = src.slice(sections[sections.length - 1].end);
      let current = null;
      for (const section of sections) {
        /* 讲次边界是不可再分的切点：当前页已有讲次且再加这讲会超预算就换页。
         * 单讲自身超预算时它会独占一页（current.lectures 为空时的首个并入），不再跨讲混排。 */
        if (!current || (current.lectures.length && current.nodes + section.nodes > nodeBudget)) {
          current = {
            index: plan.pages.length,
            page: plan.pages.length + 1,
            lectures: [],
            ids: [],
            nodes: 0,
            articles: 0,
            from: section.start,
            to: section.end,
          };
          plan.pages.push(current);
        }
        if (section.id) current.ids.push(section.id);
        current.lectures.push(section.lecture);
        current.nodes += section.nodes;
        current.articles += section.articles;
        current.to = section.end;
      }
      for (const page of plan.pages) {
        const body = src.slice(page.from, page.to);
        const idRe = /\bid="([^"]+)"/g;
        let idMatch;
        while ((idMatch = idRe.exec(body)) != null) {
          page.ids.push(idMatch[1]);
          plan.index[idMatch[1]] = page.index;
        }
        if (page.nodes > nodeBudget) plan.oversize += 1;
      }
      return plan;
    }

    /* 从整篇 HTML 取第 index 页的文档：head + [from,to) 节区间 + tail。页序号越界时回退整篇，
     * 让「分页计划缺失/损坏」退化为旧行为而不是空白页。 */
    function digestPageHtml(plan, html, index) {
      const src = String(html || '');
      const pages = plan && Array.isArray(plan.pages) ? plan.pages : [];
      const page = pages[index];
      if (!page) return src;
      if (!page.lectures.length) return plan.head + plan.tail;
      return plan.head + src.slice(page.from, page.to) + plan.tail;
    }

    /* 汇总文档的上屏方式：整篇一次写进 srcdoc（见 panel/110-digest-state.js 的 loadDigest）。
     * 分片只是取数方式，取完即拼成整篇，帧里只解析一遍；不保留「首屏片段」「续片切片/追加」
     * 这三件（它们只用于增量上屏，会形成两套真相——第 9~15 讲永久缺失就是追加路的产物）。 */
    /* eslint-disable-next-line no-unused-vars -- 保留给「同源可就地改 DOM 时再重绑」的场景与测试接缝（只增不减）；
     * 整篇写 srcdoc 的上屏路径不需要它，帧自己会跑一遍阅读脚本。 */
    function reinitDigestReading(bridge) {
      /* frame.refresh 仍是桥的既有能力（阅读核心暴露幂等 rebind），整篇重写 srcdoc 之后并不需要它；
       * 保留这个入口给「同源可读、就地改动 DOM」的场景，避免以后又去直读 iframe 文档。 */
      if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
      return bridge
        .request('frame', { action: 'refresh' }, 6000)
        .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
        .catch(() => false);
    }

    /* 汇总侧栏目录不在这里：目录由 digestTocFromMarkup 扫拼好的整篇 HTML 得到（纯字符串正则，
     * 不建 DOMParser、不解析 15 MB 文档），不直读 iframe DOM。 */

    /* 集合页签的侧栏目录：host 的 renderCollection 回一份 toc（§2.4），一行一讲、组内一行一题，
     * 行 id 就是文档内锚点 digest-<lecture>-<blockId>，与正文 section/article 的 id 同源。
     * 汇总页那面要从 html 里解析出同一层结构，集合这面直接读 toc，不重复解析一遍文档。 */
    function collectionTocGroupsOf(toc) {
      return (Array.isArray(toc) ? toc : [])
        .filter((group) => group && group.lecture)
        .map((group) => ({
          id: String(group.lecture),
          title:
            (group.lectureNumber != null && group.lectureNumber !== '' ? '第' + group.lectureNumber + '讲 ' : '') +
            (group.lectureTitle || group.lecture || ''),
          items: (Array.isArray(group.items) ? group.items : [])
            .filter((item) => item && item.id)
            .map((item) => ({ id: String(item.id), label: item.label || item.blockId || String(item.id) })),
        }));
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

    /* ── D-27 / S-28：识别目录单一来源与归因 ─────────────────────────────────────
     * 有效来源优先级：非空 LS 覆盖值（source='ls'）→ host config 的 lectureSourceDir（'config'）
     * → 两者皆空（'none'）。面板挂载/重新识别都产出同形报告（保留 host 字段并附 source/effectiveDir），
     * 状态栏、识别视图、错误 toast 只读这一份，不再用输入框里的值替 host 的 config 报告背锅。 */
    function recognitionConfigSourceOf(report) {
      if (!report || typeof report !== 'object') return 'none';
      const hasDir = typeof report.dir === 'string' && report.dir.trim() !== '';
      const hasLectures = Array.isArray(report.lectures) && report.lectures.length > 0;
      if (hasDir || hasLectures || !report.error) return 'config';
      return 'none';
    }

    function recognitionWithSource(report, source, effectiveDir) {
      const base =
        report && typeof report === 'object'
          ? Object.assign({}, report)
          : { lectures: [], ignored: [], chapters: [], error: 'unavailable' };
      if (!Array.isArray(base.lectures)) base.lectures = [];
      if (!Array.isArray(base.ignored)) base.ignored = [];
      if (!Array.isArray(base.chapters)) base.chapters = [];
      base.source = source === 'ls' || source === 'config' ? source : 'none';
      const dir =
        typeof effectiveDir === 'string' && effectiveDir !== ''
          ? effectiveDir
          : typeof base.dir === 'string'
            ? base.dir
            : '';
      base.effectiveDir = dir;
      return base;
    }

    function recognitionErrorLabelOf(error) {
      if (error === 'directory-not-found') return '不存在或路径无效';
      if (error === 'unreadable') return '无法读取';
      return String(error || '识别失败');
    }

    function recognitionStatusOf(report) {
      if (!report) return '';
      if (!report.error) return '已识别 ' + ((report.lectures || []).length || 0) + ' 讲';
      if (report.source === 'none') return '未配置识别目录';
      const label = recognitionErrorLabelOf(report.error);
      return report.source === 'ls' ? '识别失败（指定目录' + label + '）' : '识别失败（配置目录' + label + '）';
    }

    function recognitionFailureToastOf(report, fallbackDir) {
      const r = report || {};
      if (r.source === 'none') {
        return '识别失败：尚未配置识别目录（请在上方「讲义原始文件夹」填写目录后点「识别」）';
      }
      const label = recognitionErrorLabelOf(r.error);
      const dir = r.effectiveDir || r.dir || String(fallbackDir || '');
      if (r.source === 'ls') return '识别失败：指定的目录' + label + (dir ? '（' + dir + '）' : '');
      return '识别失败：配置的识别目录' + label + (dir ? '（' + dir + '）' : '');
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
       * 与本地组装 HTML 的 UTF-8 长度同口径）。对整份 HTML 再做一次 TextEncoder 会让
       * 15.4 MiB 的汇总为记账分配等量 Uint8Array 并整串遍历，与重建叠加在同一次交互里。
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

    /* D-30 / S-29：旧标记（quote 含 KaTeX/零宽、与当前纯文本定位口径不匹配）不自动重绑、
     * 不改写 sidecar；只在当前页面会话内标为不可重放并只提示一次。用模块级 Set 而非
     * localStorage/sidecar 新字段：不扩 LS 键表、不触发 host 条目校验，重载应用后最多再提示一次。 */
    const LEGACY_UNREPLAYABLE_MARK_IDS = new Set();

    /* D-28 / S-04：进度记录等价判定（忽略 updatedAt/其它元数据）。blockId/anchor 逐字相等，
     * scrollRatio 以桥上报的四位小数为精度（差 < 0.00005 视为同值）。等价则不写盘、不 bump revision。 */
    function progressRecordEqual(a, b) {
      if (!a || !b) return false;
      if (String(a.blockId || '') !== String(b.blockId || '')) return false;
      if (String(a.anchor || '') !== String(b.anchor || '')) return false;
      return Math.abs((Number(a.scrollRatio) || 0) - (Number(b.scrollRatio) || 0)) < 0.00005;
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
/* UX-1：例题列表窗口化——视口自带滚动，行固定高度并 contain 隔离布局；holder 占全量高度撑出滚动条 */
.mlp-ex-viewport{overflow:auto;max-height:min(58vh,520px);contain:content}
.mlp-ex-holder{position:relative;display:block}
.mlp-exrow{display:flex;align-items:center;gap:4px;height:30px;box-sizing:border-box;overflow:hidden;contain:content}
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
.mlp-lecpop{position:absolute;top:calc(100% + 6px);left:0;z-index:26;display:flex;flex-direction:column;width:min(352px,calc(100vw - 40px));max-height:min(58vh,520px);overflow:hidden;padding:7px 9px 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 20px rgba(0,0,0,.22)}
.mlp-lecpop-head{display:flex;align-items:center;gap:6px;padding-bottom:5px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.mlp-lecpop-title{flex:0 0 auto;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-3);font-weight:600;white-space:nowrap}
.mlp-lecpop-sub{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 下拉头部的操作提示：加标记只有正文右键一个入口，这一行把它写出来 */
.mlp-lecpop-tip{padding-top:5px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 滚动所有者唯一（下拉弹层）：不再有中转层 .mlp-lecpop-body。
 * - mlp-pop-list：例题列表根，自身是 flex 列、不滚动；滚动由内部 .mlp-ex-viewport 承担。
 * - mlp-pop-scroll：错题/标记纯列表根，自身即唯一滚动容器。
 * 右侧留 8px 给浮层滚动条（Windows 上是覆盖式，不占内容宽，不留就和行内按钮叠在一起）。 */
.mlp-lecpop > .mlp-pop-list{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.mlp-lecpop > .mlp-pop-list .mlp-ex-viewport{flex:1 1 auto;min-height:0;max-height:none}
.mlp-lecpop > .mlp-pop-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding-right:8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar{width:6px}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar-track{background:transparent}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
.mlp-pill{display:inline-flex;align-items:center;gap:2px;padding:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2)}
.mlp-pill button{height:22px;padding:0 8px;border:0;border-radius:calc(var(--dsw-radius-sm,8px) - 2px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap}
.mlp-pill button[aria-pressed="true"]{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.mlp-frame{position:relative;flex:1 1 auto;min-height:0;background:var(--dsw-alias-bg-layer-2)}
/* 正文层布局契约（FrameSurface）：讲义正文 / 总汇总 / 本讲汇总 / 集合页所有 srcdoc/url 帧
 * 一律走 .mlp-surface，禁止各面自造 wrapper。.mlp-surface 是 .mlp-layer 的唯一子项，自己撑满父层
 * 并放开 min-* 收缩；否则 iframe 作为被收缩的 flex item 拿不到可用宽度，退回 replaced element
 * 默认 300×150（实测汇总帧塌成 300px 窄条）。叠加封面在 surface 内绝对定位，不改帧尺寸。 */
.mlp-layer > .mlp-surface{position:absolute;inset:0;display:flex;flex-direction:column;min-width:0;min-height:0}
.mlp-surface > iframe{flex:1 1 auto;width:100%;height:100%;display:block;border:0;background:transparent}
/* 未取数/隐藏实例的占位：在 flex 行里同样撑满，不按内容压成窄条 */
.mlp-layer-stub{flex:1 1 auto;min-width:0;min-height:0}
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
/* UX-4（原生级页签）：隐藏层不再 display:none。display:none 会把 iframe 视口压成 0×0，
 * Blink 在隐藏期间把子文档 scrollTop 夹回 0，切回来只能靠补跳找回位置——用户看到的就是
 * 「页签切换像重新打开」。visibility:hidden 保留布局与视口尺寸：滚动位置、KaTeX 排版、
 * 已展开的解析都原样留着，切换只剩合成层的显示/隐藏。 */
.mlp-layer[data-hidden="1"]{visibility:hidden;pointer-events:none}
/* hidden 属性（读屏与 g3/g6 的断言都靠它）在 UA 样式里是 display:none，会把 iframe 视口
 * 压成 0×0——UX-3 实测：隐藏期间子文档 innerHeight=0，30% 线塌到 scrollY 本身，
 * 进度因此写脏。这里用作者样式把 display 抢回来，只保留「不可见 + 不可点 + 不朗读」，
 * 布局尺寸与滚动位置全程不变。 */
.mlp-layer[hidden]{display:flex;visibility:hidden;pointer-events:none}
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
/* 搜索命中导航条（UX-7 删掉了侧栏命中列表，.mlp-hitrow 行样式一并移除） */
.mlp-searchbar{display:flex;align-items:center;gap:4px;padding:4px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-searchbar-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-4);font-variant-numeric:tabular-nums}
/* 书签备注弹层：贴正文右上，不遮工具栏 */
.mlp-pop{position:absolute;top:78px;right:14px;z-index:24;display:flex;flex-direction:column;gap:6px;width:min(320px,60vw);max-height:min(62vh,540px);overflow:hidden;padding:10px 11px 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 10px 28px rgba(0,0,0,.28)}
/* 集合弹窗：列表体是唯一滚动所有者，头部/描述/底栏不随列表滚动 */
.mlp-pop > .mlp-pop-body{flex:1 1 auto;min-height:0;overflow:auto;padding-right:8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar{width:6px}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar-track{background:transparent}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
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
/* 工作区外层壳（多工作区）：顶部精简工作区栏 + 内层面板占满剩余高度 */
.mlp-ws-host{height:100%;min-height:520px;display:flex;flex-direction:column}
.mlp-ws-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);font-size:var(--mlp-fs-3);color:var(--dsw-alias-label-secondary)}
.mlp-ws-label{flex:0 0 auto;font-size:var(--mlp-fs-5);letter-spacing:.02em}
/* 工作区选择保留原生 <select>（DSH 0.3.0-rc.4 没有公开 Select；官方禁止插件直接 import 宿主 Client 包）。
   配色/边框沿 DSH 设计令牌（border-l4、bg-layer-3、label-primary、聚焦 business 主色描边、禁用 label-tertiary）；
   尺寸用面板标准控件（.mlp-input / .mlp-btn：26px 高、12px 字号、0 8px 内边距、radius-sm 8px 圆角），
   不用设置页 .input 的 34px/13px/radius-md 大控件尺寸。 */
.mlp-ws-select{box-sizing:border-box;height:26px;min-width:160px;max-width:100%;padding:0 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-ws-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.mlp-ws-select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.mlp-ws-state{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-ws-error{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-state-danger);font-size:var(--mlp-fs-4)}
.mlp-ws-placeholder{padding:16px 12px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-3)}
.mlp-ws-host>.mlp-root{flex:1 1 auto;min-height:0;height:auto}
@media (prefers-reduced-motion: reduce){.mlp-root,.mlp-root *{transition:none !important;animation:none !important}}
`;

    /* ── 图标 ── */
    /* 尺寸跟宿主走——收起态 rail 与相邻宿主面板图标按 16px 排，写死 18 会一直差一号；
     * 没传 size 时默认 18。 */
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

    const CAPABILITY = new Set(['capability-unsupported']);
    const ABS_PATH_RE = /[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?<=^|[\s"'(（=：,，、])\/[^\s"'<>|]+/g;

    function operationCode(reason) {
      if (BUSINESS.has(reason)) return `${deriveErrorPrefix(subjectErrorPrefix())}/${reason}`;
      if (INTERNAL.has(reason)) return 'gateway/internal';
      if (CAPABILITY.has(reason)) return 'gateway/capability-unsupported';
      return 'gateway/bad-request';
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

        if (applyDefaults || Object.keys(properties).some((key) => out[key] !== undefined)) {
          out = { ...out };
        }
        if (applyDefaults) {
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

    function resolveInputFailureMessage(operation, issues, params) {
      const fallback = 'operation input validation failed';
      const custom = operation && operation.validationMessage;
      if (typeof custom === 'string') return custom || fallback;
      if (typeof custom !== 'function') return fallback;
      try {
        const message = custom(issues, params);
        return typeof message === 'string' && message ? message : fallback;
      } catch {
        return fallback;
      }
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
        this.writeMiddlewares = [];
      }

      use(middleware) {
        if (!middleware || typeof middleware.afterWrite !== 'function') {
          throw new TypeError('write middleware must implement afterWrite(context)');
        }
        this.writeMiddlewares.push(middleware);
        return this;
      }

      _emitWrite(context) {
        for (const middleware of this.writeMiddlewares) middleware.afterWrite(context);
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
            throw new OperationError(
              'bad-request',
              resolveInputFailureMessage(
                operation,
                checked.errors,
                envelope.params === undefined ? {} : envelope.params,
              ),
              { issues: checked.errors },
            );
          const env = {
            bus: this,
            ctx: envelope.ctx || {},
            subject: envelope.ctx && envelope.ctx.subject,

            rawParams: envelope.params && typeof envelope.params === 'object' ? envelope.params : {},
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

            replayed: env.replayed === true,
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
      '[{"name":"catalog.list","rpcName":"listLectures","home":"host","channels":["service","rpc","tool"],"parameters":[],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.read","rpcName":"readLecture","home":"host","channels":["service","rpc","tool"],"parameters":["key"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.file","rpcName":"readLectureFile","home":"host","channels":["service","rpc"],"parameters":["key"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.block","rpcName":"readBlock","home":"host","channels":["service","rpc","tool"],"parameters":["key","blockId"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.locate","rpcName":"query","home":"host","channels":["service","rpc","tool"],"parameters":["text"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.examples","rpcName":"listExamples","home":"host","channels":["service","rpc","tool"],"parameters":["filter"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.fulltext","rpcName":"searchFulltext","home":"host","channels":["service","rpc","tool"],"parameters":["text","filter"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"wrongbook.summary","rpcName":"wrongbookSummary","home":"host","channels":["service","rpc","tool"],"parameters":[],"kind":"read","internal":false,"input":{},"output":{}},{"name":"data.read","rpcName":"readSidecar","home":"host","channels":["service","rpc","tool"],"parameters":["kind"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"data.write","rpcName":"writeSidecar","home":"host","channels":["service","rpc"],"parameters":["kind","data","expectedRevision"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"admin.recognize","rpcName":"recognizeFolder","home":"host","channels":["service","rpc","tool"],"parameters":["dir"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"digest.render","rpcName":"renderDigest","home":"host","channels":["service","rpc"],"parameters":["filter"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"digest.chunk","rpcName":"renderDigestChunk","home":"host","channels":["service","rpc"],"parameters":["cursor"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"query.blocks","rpcName":"queryBlocks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","chapter","type","keyword","offset","limit","sortBy","order"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.wrongbook","rpcName":"queryWrongbook","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","difficulty","mastered","dueBefore","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.marks","rpcName":"queryMarks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","color","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.bookmarks","rpcName":"queryBookmarks","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","keyword","offset","limit","order","sortBy"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.progress","rpcName":"queryProgress","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","minRatio","maxRatio","sortBy","order","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"nav.tab","rpcName":"navTab","home":"client","channels":["rpc","tool"],"parameters":["action","target","key","view"],"kind":"write","internal":false,"input":{"type":"object","properties":{"action":{"enum":["open","activate","close"]},"target":{"enum":["lecture","digest"]},"key":{"type":"string"},"view":{"enum":["text","digest"],"default":"text"}},"required":["action","target"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.jump","rpcName":"navJump","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","anchor","ratio","behavior","highlight"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"anchor":{"type":"string"},"ratio":{"type":"number","minimum":0,"maximum":1},"behavior":{"enum":["smooth","auto"],"default":"auto"},"highlight":{"type":"boolean","default":true}},"required":["lecture"],"additionalProperties":false,"anyOf":[{"required":["blockId"]},{"required":["anchor"]},{"required":["ratio"]}]},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.sideView","rpcName":"navSideView","home":"client","channels":["rpc","tool"],"parameters":["view","level","tab"],"kind":"write","internal":false,"input":{"type":"object","properties":{"view":{"enum":["toc","bookmarks","marks","progress","recognition","examples","wrongbook"]},"level":{"enum":["book","lecture"]},"tab":{"enum":["toc","examples","wrongbook"]}},"required":["view"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.find","rpcName":"navFind","home":"client","channels":["rpc","tool"],"parameters":["text","lecture","caseSensitive","limit","goto"],"kind":"write","internal":false,"input":{"type":"object","properties":{"text":{"type":"string"},"lecture":{"type":"string","pattern":"^l[0-9]+$"},"caseSensitive":{"type":"boolean","default":false},"limit":{"type":"integer","minimum":1,"maximum":200,"default":200},"goto":{"enum":["first","next","prev"],"default":"first"}},"required":["text"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"nav.select","rpcName":"navSelect","home":"client","channels":["rpc","tool"],"parameters":["lecture","blockId","quote","prefix","suffix"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"quote":{"type":"string","minLength":1},"prefix":{"type":"string","maxLength":32,"default":""},"suffix":{"type":"string","maxLength":32,"default":""}},"required":["lecture","blockId","quote"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"state.current","rpcName":"stateCurrent","home":"host","channels":["service","rpc","tool"],"parameters":["maxAgeMs"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"state.snapshot","rpcName":"stateSnapshot","home":"host","channels":["service","rpc","tool"],"parameters":["include","dueLimit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"state.report","rpcName":"stateReport","home":"host","channels":["rpc"],"parameters":["at","activeTab","openTabs","viewport","ui"],"kind":"write","internal":true,"input":{},"output":{}},{"name":"ui.set","rpcName":"uiSet","home":"client","channels":["rpc","tool"],"parameters":["key","value"],"kind":"write","internal":false,"input":{"type":"object","properties":{"key":{"enum":["pack","theme","fullscreen","sidebar","bars","tocExamples","editMode","panelFocus"]},"value":{}},"required":["key","value"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"ui.toast","rpcName":"uiToast","home":"client","channels":["rpc","tool"],"parameters":["text","tone","sticky","action"],"kind":"write","internal":false,"input":{"type":"object","properties":{"text":{"type":"string","maxLength":200},"tone":{"enum":["success","info","error"],"default":"info"},"sticky":{"type":"boolean","default":false,"description":"true=常驻直到用户关闭；error 或带 action 同样常驻（由客户端自绘栈承接）"},"action":{"type":"object","properties":{"label":{"type":"string"},"op":{"const":"data.undo"},"params":{"type":"object","properties":{},"required":[],"additionalProperties":true}},"required":["label","op","params"],"additionalProperties":false}},"required":["text"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"data.remove","rpcName":"dataRemove","home":"host","channels":["service","rpc","tool"],"parameters":["kind","ids","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"data.removeWhere","rpcName":"dataRemoveWhere","home":"host","channels":["service","rpc","tool"],"parameters":["kind","filter","dryRun","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"data.undo","rpcName":"dataUndo","home":"host","channels":["service","rpc","tool"],"parameters":["kind","steps"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"data.batch","rpcName":"dataBatch","home":"host","channels":["service","rpc","tool"],"parameters":["steps","stopOnError","idempotencyKey","acknowledge"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"meta.catalog","rpcName":"metaCatalog","home":"host","channels":["service","rpc","tool"],"parameters":["domain","channel","includeInternal","subject"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"meta.describe","rpcName":"metaDescribe","home":"host","channels":["service","rpc","tool"],"parameters":["op","format"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"meta.health","rpcName":"metaHealth","home":"host","channels":["service","rpc","tool"],"parameters":["include","revealPaths"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"admin.reindex","rpcName":"adminReindex","home":"host","channels":["service","rpc","tool"],"parameters":["scope","force"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"event.poll","rpcName":"eventPoll","home":"host","channels":["service","rpc","tool"],"parameters":["sinceSeq","topics","waitMs","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"intent.poll","rpcName":"intentPoll","home":"host","channels":["rpc"],"parameters":["sinceSeq","waitMs","limit"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"intent.ack","rpcName":"intentAck","home":"host","channels":["rpc"],"parameters":["seq","result"],"kind":"write","internal":true,"input":{},"output":{}},{"name":"content.segment","rpcName":"contentSegment","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","fromBlock","count"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"content.example","rpcName":"contentExample","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","withAnswer"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"catalog.chapter","rpcName":"catalogChapter","home":"host","channels":["service","rpc","tool"],"parameters":["id"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"wrongbook.due","rpcName":"wrongbookDue","home":"host","channels":["service","rpc","tool"],"parameters":["within","includeMastered"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"query.tags","rpcName":"queryTags","home":"host","channels":["service","rpc","tool"],"parameters":["name","lecture","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"marks.add","rpcName":"marksAdd","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","quote","prefix","suffix","color","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"marks.update","rpcName":"marksUpdate","home":"host","channels":["service","rpc","tool"],"parameters":["id","color","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"bookmarks.upsert","rpcName":"bookmarksUpsert","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","anchor","title","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.add","rpcName":"wrongbookAdd","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","label","difficulty","note"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.grade","rpcName":"wrongbookGrade","home":"host","channels":["service","rpc","tool"],"parameters":["id","result"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.update","rpcName":"wrongbookUpdate","home":"host","channels":["service","rpc","tool"],"parameters":["id","mastered","note","difficulty"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.upsert","rpcName":"tagsUpsert","home":"host","channels":["service","rpc","tool"],"parameters":["name","color","note","targets","mode"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.detach","rpcName":"tagsDetach","home":"host","channels":["service","rpc","tool"],"parameters":["name","targets","all"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.rename","rpcName":"tagsRename","home":"host","channels":["service","rpc","tool"],"parameters":["name","newName","mergePolicy"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"tags.delete","rpcName":"tagsDelete","home":"host","channels":["service","rpc","tool"],"parameters":["name","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"progress.set","rpcName":"progressSet","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","anchor","scrollRatio"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.apply","rpcName":"editApply","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","op"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.undo","rpcName":"editUndo","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","direction","steps"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"edit.list","rpcName":"editList","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","include"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"drag.apply","rpcName":"dragApply","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","moves"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"drag.list","rpcName":"dragList","home":"host","channels":["service","rpc","tool"],"parameters":["lecture"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"export.run","rpcName":"exportRun","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","include","target","rebuildMath","acknowledge"],"kind":"danger","internal":false,"input":{},"output":{}},{"name":"export.print","rpcName":"exportPrint","home":"client","channels":["rpc","tool"],"parameters":["scope","lecture"],"kind":"write","internal":false,"input":{"type":"object","properties":{"scope":{"enum":["lecture","digest"],"default":"lecture"},"lecture":{"type":"string","pattern":"^l[0-9]+$"}},"required":[],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"quiz.draw","rpcName":"quizDraw","home":"host","channels":["service","rpc","tool"],"parameters":["count","source","lecture","difficulty","excludeMastered","seed"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"quiz.submit","rpcName":"quizSubmit","home":"host","channels":["service","rpc","tool"],"parameters":["sessionId","answers","autoCollect"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"quiz.history","rpcName":"quizHistory","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","since","offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"stats.overview","rpcName":"statsOverview","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","chapter","include","days"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"math.get","rpcName":"mathGet","home":"host","channels":["service","rpc","tool"],"parameters":["lecture","blockId","mathIndex"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"math.copy","rpcName":"mathCopy","home":"client","channels":["rpc"],"parameters":["lecture","blockId","mathIndex"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"mathIndex":{"type":"integer","minimum":0}},"required":["lecture","blockId","mathIndex"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"math.zoom","rpcName":"mathZoom","home":"client","channels":["rpc"],"parameters":["lecture","blockId","mathIndex","scale"],"kind":"write","internal":false,"input":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"},"mathIndex":{"type":"integer","minimum":0},"scale":{"type":"number","minimum":1,"maximum":4,"default":2}},"required":["lecture","blockId","mathIndex"],"additionalProperties":false},"output":{"type":"object","properties":{},"required":[],"additionalProperties":true}},{"name":"ai.collect","rpcName":"aiCollect","home":"host","channels":["service","rpc","tool"],"parameters":["include","lecture","blockIds","onlyPending","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"wrongbook.batchAdd","rpcName":"wrongbookBatchAdd","home":"host","channels":["service","rpc","tool"],"parameters":["items","expectedRevision"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"wrongbook.batchGrade","rpcName":"wrongbookBatchGrade","home":"host","channels":["service","rpc","tool"],"parameters":["items"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"timeline.query","rpcName":"timelineQuery","home":"host","channels":["service","rpc","tool"],"parameters":["kinds","ops","lecture","entryId","from","to","offset","limit","order"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"timeline.get","rpcName":"timelineGet","home":"host","channels":["service","rpc","tool"],"parameters":["id","entryId","op"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"timeline.stats","rpcName":"timelineStats","home":"host","channels":["service","rpc","tool"],"parameters":["from","to","groupBy","kinds"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"collection.save","rpcName":"collectionSave","home":"host","channels":["service","rpc","tool"],"parameters":["title","items","source"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"collection.list","rpcName":"collectionList","home":"host","channels":["service","rpc","tool"],"parameters":["offset","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"collection.remove","rpcName":"collectionRemove","home":"host","channels":["service","rpc","tool"],"parameters":["id"],"kind":"write","internal":false,"input":{},"output":{}},{"name":"collection.open","rpcName":"collectionOpen","home":"client","channels":["rpc","tool"],"parameters":["title","items","source"],"kind":"write","internal":false,"input":{"type":"object","properties":{"title":{"type":"string","minLength":1,"maxLength":40},"items":{"type":"array","items":{"type":"object","properties":{"lecture":{"type":"string","pattern":"^l[0-9]+$"},"blockId":{"type":"string","pattern":"^l[0-9]+-[a-z0-9][a-z0-9-]*$"}},"required":["lecture","blockId"],"additionalProperties":false},"minItems":1,"maxItems":200},"source":{"type":"object","properties":{},"required":[],"additionalProperties":true}},"required":["title","items"],"additionalProperties":false},"output":{"type":"object","properties":{"tabId":{"type":"string"},"title":{"type":"string"},"count":{"type":"integer","minimum":1},"savedId":{"type":["string","null"]},"activated":{"type":"boolean"}},"required":["tabId","title","count","savedId","activated"],"additionalProperties":true}},{"name":"digest.renderCollection","rpcName":"renderCollection","home":"host","channels":["service","rpc"],"parameters":["items","title"],"kind":"read","internal":true,"input":{},"output":{}},{"name":"query.unified","rpcName":"queryUnified","home":"host","channels":["service","rpc","tool"],"parameters":["text","include","limit"],"kind":"read","internal":false,"input":{},"output":{}},{"name":"ui.result","rpcName":"uiResult","home":"client","channels":["rpc","tool"],"parameters":["title","origin","rows","source"],"kind":"write","internal":false,"input":{"type":"object","properties":{"title":{"type":"string","minLength":1,"maxLength":40},"origin":{"enum":["ai","user"],"default":"ai"},"rows":{"type":"array","items":{"type":"object","properties":{},"required":[],"additionalProperties":true},"maxItems":200},"source":{"type":"object","properties":{},"required":[],"additionalProperties":true}},"required":["title","rows"],"additionalProperties":false},"output":{"type":"object","properties":{"shown":{"type":"boolean"},"count":{"type":"integer","minimum":0}},"required":["shown","count"],"additionalProperties":true}}]',
    );

    /* 桥中央表投影（task-18）：ready.capabilities 之外，client 侧也可用这份单源判断消息面。 */
    const CLIENT_BRIDGE_CONTRACT = JSON.parse(
      '{"channel":"mlp-bridge","version":1,"messages":[{"type":"ready","dir":"to-panel","payload":["pack?","lectureNumber","title","blocks","capabilities"],"capability":null},{"type":"theme-sync","dir":"to-frame","payload":["theme"],"capability":"theme"},{"type":"pack-sync","dir":"to-frame","payload":["pack"],"capability":"pack"},{"type":"search","dir":"to-frame","payload":["query","caseSensitive?","limit?"],"capability":"search"},{"type":"mark","dir":"to-frame","payload":["action","mark?","markId?"],"capability":"mark"},{"type":"jump","dir":"to-frame","payload":["blockId?","anchor?","behavior?"],"capability":"jump"},{"type":"reply","dir":"bidirectional","payload":["ok","error?","hits?","total?","found?","blockId?","applied?","pack?"],"capability":null},{"type":"progress","dir":"to-panel","payload":["blockId","anchor","scrollRatio"],"capability":"progress"},{"type":"wrongbook-add","dir":"to-panel","payload":["blockId","label?","difficulty?"],"capability":null},{"type":"mark-add","dir":"to-panel","payload":["color?","markId?","selection?"],"capability":null},{"type":"mark-remove","dir":"to-panel","payload":["markId"],"capability":null},{"type":"pack-changed","dir":"to-panel","payload":["pack"],"capability":null},{"type":"select","dir":"to-frame","payload":["blockId","quote","prefix?","suffix?"],"capability":"select"},{"type":"viewport","dir":"to-panel","payload":["visibleBlocks","scrollRatio"],"capability":"viewport"},{"type":"host-tokens","dir":"to-frame","payload":["tokens"],"capability":"hostTokens"},{"type":"selection","dir":"to-panel","payload":["blockId","quote","prefix","suffix","anchor?"],"capability":"selection"},{"type":"frame","dir":"to-frame","payload":["action","html?","scrollRatio?"],"capability":"frame"},{"type":"digest-open","dir":"to-panel","payload":["lecture","blockId","anchor"],"capability":"digest"},{"type":"panel-event","dir":"to-panel","payload":["name"],"capability":"panelEvents"}]}',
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

    /* RPC只有client→host方向，消费者用长轮询拉取意图，在本地bus执行后回ack。
     * 网关按描述符 parameters 的名序校验实参个数：调用一律展开位置实参，整包对象只算一个。 */
    function createIntentConsumer(api, getBus, options = {}) {
      const waitMs = options.waitMs === undefined ? 25000 : options.waitMs;
      const retryMs = options.retryMs === undefined ? 1000 : options.retryMs;
      let running = false;
      let stopped = false;
      let retryTimer = null;
      /* stop() 可能在退避期内到来：把 delay 的 resolve 挂在这里，stop 主动兑现。
       * 只 clearTimeout 不兑现 promise 的话，loop 会卡在 await 上，settled() 要等满
       * retryMs（长退避下等同永久挂起）。 */
      let pendingDelayResolve = null;
      let sinceSeq = 0;
      let loopTask = null;
      const delay = () =>
        new Promise((resolve) => {
          pendingDelayResolve = resolve;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            pendingDelayResolve = null;
            resolve();
          }, retryMs);
        });
      async function loop() {
        while (running && !stopped) {
          try {
            const page = await api.call('intentPoll', sinceSeq, waitMs, 32);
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
              await api.call('intentAck', item.seq, result);
            }
          } catch {
            if (!running || stopped) break;
            await delay();
            /* stop() 在退避期内兑现 promise 后在这里收口：不再进入下一轮 */
            if (!running || stopped) break;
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
          /* 兑现退避 promise：把 loop 从 await delay() 里放出来，由上面的 stopped 判断收口 */
          if (pendingDelayResolve) {
            const resolveDelay = pendingDelayResolve;
            pendingDelayResolve = null;
            resolveDelay();
          }
        },
        async settled() {
          if (loopTask) await loopTask;
        },
        stats() {
          return { running, stopped, sinceSeq, hasRetryTimer: !!retryTimer };
        },
      };
    }

    /* ST-57 3c（D60）：宿主写操作会发 data.* 事件，面板挂载后长轮询 event.poll 取走，
     * 按 topic 交给 onEvent 刷新对应视图。语义与 createIntentConsumer 同口径：
     * start 幂等、stop 兑现退避 promise、settled 等循环真正退出；错误退避后重试，
     * 单条事件或 onEvent 抛错都不打断循环。事件页来自 intentQueue.pollEvents，
     * 形态是 { events, nextSeq, overflow, waitedMs }，逐条 item 带 topic/payload。 */
    function createEventConsumer(api, onEvent, options = {}) {
      const waitMs = options.waitMs === undefined ? 25000 : options.waitMs;
      const retryMs = options.retryMs === undefined ? 1000 : options.retryMs;
      const limit = options.limit === undefined ? 50 : options.limit;
      const topics = Array.isArray(options.topics) && options.topics.length ? options.topics.slice() : ['data.*'];
      let running = false;
      let stopped = false;
      let retryTimer = null;
      /* 与 createIntentConsumer 同一退避口径：stop() 可能在退避期内到来，这里把 delay 的
       * resolve 挂住，stop 主动兑现，否则 settled() 要等满 retryMs。 */
      let pendingDelayResolve = null;
      let sinceSeq = 0;
      let loopTask = null;
      const delay = () =>
        new Promise((resolve) => {
          pendingDelayResolve = resolve;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            pendingDelayResolve = null;
            resolve();
          }, retryMs);
        });
      async function loop() {
        while (running && !stopped) {
          try {
            /* 网关按描述符 parameters 的名序校验实参个数：event.poll 的四个参数逐个位置传。 */
            const page = await api.call('eventPoll', sinceSeq, topics, waitMs, limit);
            if (!running || stopped) break;
            if (page && Number.isInteger(page.nextSeq)) sinceSeq = page.nextSeq;
            const items =
              page && (Array.isArray(page.events) ? page.events : Array.isArray(page.items) ? page.items : []);
            for (const item of items) {
              if (!running || stopped) break;
              try {
                await onEvent(item);
              } catch {
                /* 单条事件处理失败（路由或 loader 抛错）不得打断循环 */
              }
              if (!running || stopped) break;
            }
          } catch {
            if (!running || stopped) break;
            await delay();
            /* stop() 在退避期内兑现 promise 后在这里收口：不再进入下一轮 */
            if (!running || stopped) break;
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
          /* 兑现退避 promise：把 loop 从 await delay() 里放出来，由上面的 stopped 判断收口 */
          if (pendingDelayResolve) {
            const resolveDelay = pendingDelayResolve;
            pendingDelayResolve = null;
            resolveDelay();
          }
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
        "ids",
        "acknowledge"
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
      "contentSegment": [
        "lecture",
        "fromBlock",
        "count"
      ],
      "contentExample": [
        "lecture",
        "blockId",
        "withAnswer"
      ],
      "catalogChapter": [
        "id"
      ],
      "wrongbookDue": [
        "within",
        "includeMastered"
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
      ],
      "wrongbookBatchAdd": [
        "items",
        "expectedRevision"
      ],
      "wrongbookBatchGrade": [
        "items"
      ],
      "timelineQuery": [
        "kinds",
        "ops",
        "lecture",
        "entryId",
        "from",
        "to",
        "offset",
        "limit",
        "order"
      ],
      "timelineGet": [
        "id",
        "entryId",
        "op"
      ],
      "timelineStats": [
        "from",
        "to",
        "groupBy",
        "kinds"
      ],
      "collectionSave": [
        "title",
        "items",
        "source"
      ],
      "collectionList": [
        "offset",
        "limit"
      ],
      "collectionRemove": [
        "id"
      ],
      "renderCollection": [
        "items",
        "title"
      ],
      "queryUnified": [
        "text",
        "include",
        "limit"
      ],
      "searchFulltext": [
        "text",
        "filter"
      ]
    };

    /* 工作区 UI 专用 RPC（多工作区，design §3.3）：不进上面的冻结表 REMOTE_METHODS（70 条注册表投影），
     * 也不进 ALL_MATH_LECTURE_OPERATION_SPECS / AI 工具面；Host 侧由 markRemote 单独登记这两个方法。
     * 面板只经外层 WorkspaceHost 的 bootstrap api 调它们（listWorkspaces / switchWorkspace）。 */
    const WORKSPACE_REMOTE_METHODS = { listWorkspaces: [], switchWorkspace: ['id'] };
    /* 浏览器侧 $mount 的描述符 = 冻结面板表 + 工作区 UI 两条（后者追加在尾部，不改旧表键序/条数）。 */
    const PANEL_REMOTE_METHODS = Object.assign({}, REMOTE_METHODS, WORKSPACE_REMOTE_METHODS);

    function remoteParameter(name) {
      return {
        name,
        wire: name,
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: '@aixineiar/math-lecture#src-json',
          create: () => ({}),
        },
      };
    }

    const MATH_LECTURE_REMOTE = {
      package: '@aixineiar/math-lecture',
      descriptors: Object.keys(PANEL_REMOTE_METHODS).map((method) => ({
        id: '@aixineiar/math-lecture#mathLecture/' + method,
        service: 'mathLecture',
        namespace: 'mathLecture',
        method,
        invocation: { kind: 'direct' },
        parameters: PANEL_REMOTE_METHODS[method].map(remoteParameter),
        result: { mode: 'src-json' },
      })),
    };

    let remoteMountError = '';

    /* ── 数据访问 ── */
    function createApi(ctx) {
      /* 代际生命周期（多工作区，design §5.2）：WorkspaceHost 切区时先 close() 旧 api，再 drain() 等在飞调用。
       * close() 之后所有 call / patchSidecar 直接以 code='workspace-switched' 拒绝，不再触达网关；
       * drain() 计入非长轮询的普通 call 与 patchSidecar 的整段（读 revision → 改 → 写 → 冲突重试），
       * 长轮询（intentPoll / eventPoll）不计：旧消费者随面板卸载 stop，旧队列由 Host 切区时 dispose。
       * 旧面板的残余闭包（冲突重试、后续 loader、定时器）因此无法把旧工作区的写带进新工作区。 */
      let workspaceClosed = false;
      let callsInFlight = 0;
      let patchSegments = 0;
      const drainWaiters = [];
      function workspaceSwitchedError() {
        const error = new Error('工作区已切换，旧面板请求已作废');
        error.code = 'workspace-switched';
        error.reason = 'workspace-switched';
        return error;
      }
      function notifyDrain() {
        if (!workspaceClosed || callsInFlight > 0 || patchSegments > 0) return;
        const waiters = drainWaiters.splice(0, drainWaiters.length);
        waiters.forEach((resolve) => resolve());
      }
      function svc() {
        /* 运行时命名空间无法写进静态 inject，用 ctx.get 按关联服务键读取
         * （DSH 0.4.0-alpha.1 / Cordis 4.2 起为 remote:<namespace>），取不到再退回 ctx.remote。
         * ctx.remote.mathLecture 属性访问写法保持不变；旧的 remote.<namespace> 键已按升级指南迁移。 */
        try {
          const mounted = typeof ctx.get === 'function' ? ctx.get('remote:mathLecture') : undefined;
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
      /* allowClosed 只给「close 之前已经进入」的 patchSidecar 内部两步用：整段在飞期间允许把
       * 已开始的读→改→写做完（drain 等它落完才放行 switchWorkspace）；其余所有 call（包括 close 后
       * 残余闭包发起的任何调用）一律同步拒绝，不发 RPC。 */
      async function invoke(method, args, allowClosed) {
        if (workspaceClosed && !allowClosed) throw workspaceSwitchedError();
        const s = svc();
        if (!s || typeof s[method] !== 'function') throw new Error('mathLecture 服务未就绪');
        const tracked = method !== 'intentPoll' && method !== 'eventPoll';
        if (tracked) callsInFlight += 1;
        try {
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
        } finally {
          if (tracked) {
            callsInFlight -= 1;
            notifyDrain();
          }
        }
      }
      async function call(method, ...args) {
        return invoke(method, args, false);
      }
      /* sidecar 乐观并发：读 revision → 改 → 带 revision 写；冲突时重读再试，最多 3 次。
       * 三次都撞上说明另一处正在连着写，抛一句能懂的话：再点一次即可。
       * 整段计入 patchSegments：切区 drain 要等「读 → 改 → 写」全部落完，不能只等单个 RPC。
       * 入口先检查 close（close 之后新发起的 patch 一律拒绝）；入口之后 close 到来，这一段仍
       * 允许做完（invoke allowClosed），保证在飞保存不会写一半，也不会越过 switchWorkspace。 */
      async function patchSidecar(kind, mutate) {
        if (workspaceClosed) throw workspaceSwitchedError();
        patchSegments += 1;
        try {
          const attempts = 3;
          let lastError = null;
          for (let attempt = 0; attempt < attempts; attempt += 1) {
            const current = await invoke('readSidecar', [kind], true);
            const draft = JSON.parse(JSON.stringify(current || {}));
            const next = mutate(draft) || draft;
            try {
              return await invoke('writeSidecar', [kind, next, current ? current.revision : null], true);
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
        } finally {
          patchSegments -= 1;
          notifyDrain();
        }
      }
      /* 关闭旧代际：幂等；此后 call / patchSidecar 同步拒绝，残留的异步闭包也发不出任何 RPC。 */
      function close() {
        if (workspaceClosed) return;
        workspaceClosed = true;
        notifyDrain();
      }
      /* 等旧代际所有在飞的非长轮询 call 与整段 patchSidecar 结束（长轮询不计）。 */
      function drain() {
        if (!workspaceClosed) return Promise.resolve();
        if (callsInFlight === 0 && patchSegments === 0) return Promise.resolve();
        return new Promise((resolve) => {
          drainWaiters.push(resolve);
        });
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
        /* 工作区 UI 专用 RPC：只有外层 WorkspaceHost 消费（不进 REMOTE_METHODS / AI 工具面） */
        listWorkspaces: () => call('listWorkspaces'),
        switchWorkspace: (id) => call('switchWorkspace', id),
        /* 代际生命周期：切区前 close 旧 api → 卸载旧面板 → drain 在飞调用 → 换工作区 */
        close,
        drain,
        isClosed: () => workspaceClosed,
        stats: () => ({ closed: workspaceClosed, inFlight: callsInFlight, patchSegments }),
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
      'mark.mlp-mark[data-color="green"]{background:var(--mlp-green-bg,rgba(79,115,89,.22))!important;color:inherit;' +
      'box-shadow:inset 0 -1px 0 var(--mlp-green-line,rgba(79,115,89,.42))}' +
      'mark.mlp-mark[data-color="amber"]{background:var(--mlp-amber-bg,rgba(138,111,56,.26))!important;color:inherit;' +
      'box-shadow:inset 0 -1px 0 var(--mlp-amber-line,rgba(138,111,56,.46))}' +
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
      /* D-30：右键那一刻的选区序列化必须与桥的定位同一口径。快照实现只维护在
       * mlp-bridge 的 selectionSnapshot（跳过 .katex 的纯文本、跨公式普通文字、纯公式 empty/reason），
       * 这里只调它，避免两份 Range 文本口径再次分叉。 */
      + 'function snapSel(){'
      + 'try {'
      + 'if (typeof window.__mlpSelectionSnapshot === "function") return window.__mlpSelectionSnapshot(true);'
      + '} catch (e) {}'
      + 'return null;'
      + '}'
      + 'function makeSwatch(color, label, markId, snap){'
      + 'var b = document.createElement("button");'
      + 'b.type = "button";'
      + 'hint(b, label);'
      + 'b.setAttribute("data-mlp-mk-color", color);'
      + 'b.addEventListener("mousedown", function(ev){ ev.preventDefault(); });'
      + 'b.addEventListener("click", function(ev){'
      + 'ev.preventDefault(); ev.stopPropagation();'
      + 'if (markId) send("mark-add", { color: color, markId: markId });'
      + 'else if (snap) send("mark-add", { color: color, selection: snap });'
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
      + 'var snap = markId ? null : snapSel();'
      + 'bar = document.createElement("div");'
      + 'bar.setAttribute("data-mlp-mk-bar", "1");'
      + 'bar.appendChild(makeSwatch("green", markId ? "改成绿色" : "标记为绿色", markId, snap));'
      + 'bar.appendChild(makeSwatch("amber", markId ? "改成黄色" : "标记为黄色", markId, snap));'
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

    /* ── 首帧两针（UX-3）：主题封条 + 进度起点 ──────────────────────────────
     * ① 主题封条（data-mlp-seal）：正文单文件的 head 里有一段引导脚本，按 localStorage('mlp-theme')
     *    与 prefers-color-scheme 覆写 data-mlp-theme / data-theme / data-ds-dark-theme。面板的键是
     *    mlp.panel.theme，那段脚本读不到，于是首帧按系统色画、等面板 120ms 后发 theme-sync 才纠正——
     *    用户看到的就是「新文件一开先是别的明暗/风格，然后闪一下变回来」。汇总侧 digestDocument
     *    早已有同一针，这里补齐讲次侧：在 </head> 前紧跟一段同值脚本，把面板给的风格与明暗再写一遍。
     * ② 进度起点（data-mlp-start）：恢复进度/跨讲跳转不再等 ready 之后补跳（那时已经画过一帧顶端），
     *    而是在内容之后同步定位一次。关键细节：dual.css 在 html 上设了 scroll-behavior:smooth，
     *    scrollTo({behavior:'auto'}) 仍会遵循它播动画，所以这里先把 scroll-behavior 临时压成 auto，
     *    并用 behavior:'instant'，定位完再还原。图片撑高造成的漂移只在 load 后补正一次。 */
    function themeSealScript(state) {
      return (
        '<script data-mlp-seal="1">(function(){var r=document.documentElement;' +
        'r.setAttribute("data-mlp-pack","' +
        state.packId +
        '");' +
        '(' +
        writeRootTheme.toString() +
        ')(r,' +
        state.dark +
        ');' +
        '})();</script>'
      );
    }

    function startPositionScript(start) {
      const anchor = JSON.stringify(String((start && start.anchor) || ''));
      const blockId = JSON.stringify(String((start && start.blockId) || ''));
      const ratio = Number((start && start.ratio) || 0) || 0;
      /* 参考线：续读用 0.3（与正文采样、桥上报的「视口 30% 线」同一口径），
       * 显式跳转（例题/目录/跨讲）用 0（把块顶对到视口顶，用户就是要看这一块的开头）。
       * 两套语义混用正是页签往返前进一块的根因，这里必须由调用方指明。 */
      const line = Number(start && start.line != null ? start.line : 0) || 0;
      return (
        '<script data-mlp-start="1">(function(){try{' +
        'var A=' +
        anchor +
        ',B=' +
        blockId +
        ',R=' +
        ratio +
        ',L=' +
        line +
        ';' +
        'var root=document.documentElement;' +
        'var find=function(id){if(!id)return null;var e=document.getElementById(id);if(e)return e;' +
        'var all=document.querySelectorAll("[data-block-id]");' +
        'for(var i=0;i<all.length;i++){if(all[i].getAttribute("data-block-id")===id)return all[i];}return null;};' +
        'var off=function(){var v=getComputedStyle(root).getPropertyValue("--mlp-anchor-offset").trim();' +
        'if(v.slice(-3)==="rem")return parseFloat(v)*16;if(v.slice(-2)==="px")return parseFloat(v);return 24;};' +
        'var lineOff=function(){return L>0?window.innerHeight*L:off();};' +
        'var target=function(){var el=find(A)||find(B);' +
        'if(el&&el.getBoundingClientRect){var top=el.getBoundingClientRect().top+window.scrollY;' +
        'var base=Math.max(0,Math.round(top-lineOff()));' +
        /* 比例仍落在这一块里时以比例为准：块内位置不因恢复而回退，且 30% 线仍在同一块 */
        'var total=root.scrollHeight-window.innerHeight;' +
        'if(R>0&&total>0){var y=Math.max(0,Math.round(total*Math.min(1,Math.max(0,R))));' +
        'var bottom=top+(el.getBoundingClientRect().height||0)-lineOff();' +
        'if(y>=base&&y<bottom)return y;}' +
        'return base;}' +
        'var t=root.scrollHeight-window.innerHeight;return t>0?Math.round(t*Math.min(1,Math.max(0,R))):0;};' +
        'var go=function(){if(!(window.innerHeight>0))return false;var y=target();' +
        'var prev=root.style.scrollBehavior;root.style.scrollBehavior="auto";' +
        'window.scrollTo({top:y,behavior:"instant"});root.style.scrollBehavior=prev;return true;};' +
        'go();' +
        'window.addEventListener("load",function(){var y=target();if(!(window.innerHeight>0))return;' +
        'if(Math.abs(window.scrollY-y)>2)go();},{once:true});' +
        'window.addEventListener("resize",function(){var y=target();if(window.innerHeight>0&&Math.abs(window.scrollY-y)>2)go();},{once:true});' +
        '}catch(e){}})();</script>'
      );
    }

    /* 剥掉根标签上旧的面板风格/明暗属性：同一属性写两遍浏览器只认第一个，而单文件模板自带
     * data-mlp-theme="light"，不剥就等于面板给的明暗永远不生效。只处理 <html …> 里那一小段
     * 属性串（几十字节），不碰整篇正文。 */
    function stripRootThemeAttrs(attrs) {
      return String(attrs || '')
        .split(/\sdata-mlp-pack\s*=\s*"[^"]*"/i)
        .join('')
        .split(/\sdata-mlp-theme\s*=\s*"[^"]*"/i)
        .join('');
    }

    /* 正文注入合成一遍：给 <html> 打嵌入标记、</head> 前插隐藏样式与首帧主题封条、
     * </body> 前插进度起点与气泡 helper 与错题本/标记/桥四段脚本，一次拼成结果。
     * 实现是先把注入点定位出来（<html> 在开头、</head> 在 head 末尾、</body> 在末尾），
     * 再按序切片拼接 —— 只拷一遍；分五遍整串替换会让单讲 2.5 MiB 的正文每次打开多拷约 10 MB。
     * 印记都在时原样返回，重复调用结果逐字相同。
     * 印记判重带上 ="1"：data-mlp-embed 是 data-mlp-embedded 的前缀，裸前缀会误判。
     * start（可选 {blockId, anchor, ratio}）：打开那一刻的阅读位置，由 readerBlob 透传。 */
    function readerDocument(html, pack, theme, start) {
      const src = String(html || '');
      if (!src) return src;
      const state = rootThemeState(pack, theme);
      const wantRoot = src.indexOf('data-mlp-embedded="1"') === -1;
      const wantCss = src.indexOf('data-mlp-embed="1"') === -1;
      const wantSeal = src.indexOf('data-mlp-seal="1"') === -1;
      const seal = wantSeal ? themeSealScript(state) : '';
      const startScript =
        start && (start.blockId || start.anchor) && src.indexOf('data-mlp-start="1"') === -1
          ? startPositionScript(start)
          : '';
      /* 四段脚本按 helper → 错题本 → 标记 → 桥拼：前三段用 helper，桥处理主题/令牌/选区/事件。
       * 起点脚本排在最前（它只依赖正文已在位，不依赖后面几段）。 */
      const scripts =
        startScript +
        (src.indexOf('data-mlp-hint="1"') === -1 ? HINT_INJECT : '') +
        (src.indexOf('data-mlp-wb="1"') === -1 ? WB_INJECT_SCRIPT : '') +
        (src.indexOf('data-mlp-mk="1"') === -1 ? MK_INJECT : '') +
        (src.indexOf('data-mlp-bridge="1"') === -1 ? READER_BRIDGE_INJECT : '');
      if (!wantRoot && !wantCss && !scripts && !seal) return src;
      const pieces = [];
      let cursor = 0;
      const rootTag = wantRoot ? src.match(EMBED_ROOT_TAG) : null;
      /* 根标签已带 data-mlp-pack/theme 时先剥掉再写：同属性写两遍浏览器只认第一个，
       * 单文件模板自带 data-mlp-theme="light"，不剥就等于面板给的明暗永远失效。 */
      if (rootTag) {
        const attrs = stripRootThemeAttrs(rootTag[1]);
        pieces.push(
          src.slice(0, rootTag.index),
          '<html' +
            attrs +
            ' data-mlp-embedded="1" data-mlp-pack="' +
            state.packId +
            '" data-mlp-theme="' +
            state.themeId +
            '">',
        );
        cursor = rootTag.index + rootTag[0].length;
      }
      /* 隐藏样式与主题封条的落点：有 </head> 就插它前面；没有（碎片文档）退到 <body …> 之后 */
      let cssAt = -1;
      if (wantCss || seal) {
        const headEnd = src.indexOf('</head>');
        if (headEnd !== -1) cssAt = headEnd;
        else {
          const bodyTag = src.match(EMBED_BODY_TAG);
          if (bodyTag) cssAt = bodyTag.index + bodyTag[0].length;
        }
      }
      if (cssAt >= cursor) {
        pieces.push(src.slice(cursor, cssAt), (wantCss ? EMBED_CSS : '') + seal);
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

    function readerBlob(html, pack, theme, start) {
      return new Blob([readerDocument(html, pack, theme, start)], { type: 'text/html;charset=utf-8' });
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
      /* UX-6④：同文案合并窗口。每次 pushToast 都新开一条 id 会让 3.2s 内连点叠满一列、
       * 看起来「一直在弹」。这里按「语气 + 文案」认重：窗口内再见同一条只续期不新开；
       * 不同文案仍然各占一条，错误之间不会互相盖掉。 */
      const toastSeenRef = useRef({});
      const TOAST_DEDUPE_MS = 3200;
      /* 面板卸载时把自动消除的定时器一起收掉，别让 3.2s 后的 dismissToast 落到已卸载的面板上 */
      useEffect(
        () => () => {
          const timers = toastTimersRef.current;
          Object.keys(timers).forEach((id) => clearTimeout(timers[id]));
          toastTimersRef.current = {};
          toastSeenRef.current = {};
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
        const seen = toastSeenRef.current;
        Object.keys(seen).forEach((key) => {
          if (seen[key] && seen[key].id === id) delete seen[key];
        });
      }, []);
      const pushToast = useCallback(
        (text, tone, opts) => {
          const kind = tone === 'error' || tone === 'success' || tone === 'info' ? tone : 'info';
          const action = opts && opts.action ? opts.action : null;
          /* D-26：错误、显式 sticky、带 action（撤销）的 toast 一律常驻，直到用户关闭或执行 action；
           * 该标记同时决定 ToastStackView 的路由（persistent → 自绘栈，普通 success/info → 可宿主短时）。
           * sticky 与 persistent 同值保留，兼容既有读取方。 */
          const persistent = kind === 'error' || !!(opts && opts.sticky) || !!action;
          const sticky = persistent;
          const message = String(text);
          const key = kind + '\u0001' + message;
          const seen = toastSeenRef.current[key];
          if (seen && Date.now() - seen.at < TOAST_DEDUPE_MS) {
            /* 同一条还在窗口内：续期（清掉旧定时器再挂一个满窗），不追加新条目 */
            seen.at = Date.now();
            const old = toastTimersRef.current[seen.id];
            if (old) clearTimeout(old);
            delete toastTimersRef.current[seen.id];
            if (!sticky) {
              toastTimersRef.current[seen.id] = setTimeout(() => dismissToast(seen.id), TOAST_DEDUPE_MS);
            }
            return seen.id;
          }
          const id = ++toastSeqRef.current;
          toastSeenRef.current[key] = { id, at: Date.now() };
          setToasts((prev) => [...prev.slice(-3), { id, tone: kind, text: message, sticky, persistent, action }]);
          if (!sticky) {
            toastTimersRef.current[id] = setTimeout(() => dismissToast(id), TOAST_DEDUPE_MS);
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
      const {
        setActiveKey,
        tocCacheRef,
        setTocItems,
        setTocReady,
        setTab,
        setSearchHits,
        setSearchIndex,
        setNavLevel,
      } = deps;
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
        /* UX-8：选区上报这条线必须在建桥时接上（漏接则 listeners.selection 永远是空数组，正文发的
         * selection 被静默丢弃，selRef 恒为 null，每次右键标记都只弹「快照为空」）。 */
        bridge.onSelection((payload) => handlersRef.current.selection(id, payload));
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
        /* 目录层级跟着页签一起换：每个页签各存自己的 book/lecture，切回来恢复离开时那一层，
         * 不被上一个页签的全局层级污染（UX-11）。LS.level 只作「上次活动层级」兜底值。 */
        const restoredLevel = doc.navLevel === 'lecture' ? 'lecture' : 'book';
        setNavLevel(restoredLevel);
        writeLS(LS.level, restoredLevel);
        /* 面归页签所有：激活页签不再改 view——页签离开时停在正文还是本讲汇总面，切回来就恢复哪一面。
         * 只有显式动作（点讲次 / openAndJump / 汇总栏「返回」）才把 view 切回 reader；这里改 view 会把
         * 停在汇总面的页签在切走那一刻抹成正文，切回来只剩正文。 */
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
       * 顺位激活与切页签同口径：阅读位置、选区快照与讲内目录一起换，否则书签会取到刚关掉那一讲的块、
       * 侧栏会留下刚关掉那一讲的目录。 */
      const closeDoc = useCallback((id) => {
        const list = docTabsRef.current;
        const doc = list.find((item) => item.id === id);
        if (!doc) return;
        /* 关页签只把阅读位置按讲次留一份：正文 Blob 由 docBlobCacheRef 接管，页签关闭不释放 URL——缓存条目留着，
         * 重开同一讲直接复用这份 Blob，host 的 key+mtime 缓存条目也不动（不向 host 发淘汰请求）。
         * 该讲的阅读位置按讲次留一份，重开时新页签直接接上，取位不必等 progress 上报；
         * 页签级条目随页签收掉，不留悬挂键。顺位激活会写回讲内目录（tocCacheRef / setTocItems / setTocReady），
         * tk003 的固定桩作用域须同步这三个名字。 */
        if (doc.kind === 'lecture' && doc.key) {
          const retained = docPosRef.current.get(id);
          if (retained) docPosRef.current.set('L:' + doc.key, retained);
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
        /* S-42 / D-29：ref 同步更新，nav.tab close 的当次回执与后续同步读取不再看到已关闭的幽灵页签。 */
        docTabsRef.current = rest;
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
            /* 讲内目录跟着顺位激活一起换（与 activateDoc 同口径）：缓存里有就直接换上，
             * 没有就等这份正文 ready 后补，别把刚关掉那一讲的目录留在侧栏。 */
            const cachedToc = tocCacheRef.current.get(next.key);
            setTocItems(cachedToc ? cachedToc.items || [] : []);
            setTocReady(!!cachedToc);
          }
        }
      }, []);

      /* 正文 iframe 常驻上限（LRU）。次序按「最近激活」排，活动页签挪到队尾；
       * 超出上限就从队首卸载最久未用的那一份——只清 url/ready/loading，
       * 阅读位置（docPosRef）、锚点与块清单都留着，正文层回到封面、iframe 随之卸载。
       * 切回来时「活动页签缺正文就补取」那条 effect 重取，走 host 的 key+mtime 缓存
       * 命中即无读盘；存下的位置写进 pending，由 ready 处理器补跳，不弹续读提示。
       * 卸载不撤销 Blob URL：正文 Blob 由 docBlobCacheRef 接管，URL 的释放只发生在缓存按上限淘汰
       * 与面板卸载两处；这里撤销会让缓存里那份条目变成死链，重开同一讲时正文空白。 */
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
          const pos = docPosRef.current.get(id);
          patchDoc(id, {
            url: '',
            ready: false,
            loading: false,
            pending:
              pos && (pos.blockId || pos.anchor) ? { blockId: pos.blockId || '', anchor: pos.anchor || '' } : null,
          });
        });
      }, [docTabs, docActive, patchDoc]);

      /* 进度写盘失败要留痕：用 `.catch(() => {})` 吞掉时，盘满或权限出错后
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
      if (doc.error)
        return h('div', null, head, acts, h('div', { className: 'mlp-empty' }, '集合加载失败：' + doc.error));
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
          h(
            'div',
            { className: 'mlp-empty' },
            recognized > 0 ? emptyIndexUnbuiltText(recognized) : lt('emptyNoLectures'),
          ),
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
          h(
            'div',
            { className: 'mlp-empty' },
            filter.difficulty || filter.lecture ? lt('emptyExamples') : '没有例题记录',
          ),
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
          ? h(
              'button',
              { className: 'mlp-more', type: 'button', onClick: onLoadMore },
              '加载更多（' + tree.total + ' 条）',
            )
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
          if (panel.stateReportRef && typeof panel.stateReportRef.current === 'function')
            panel.stateReportRef.current();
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
            const blobKey =
              key + '|' + state.packId + '|' + state.themeId + '|' + tocFingerprint(html) + '|' + startKey;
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
                      pos && (pos.blockId || pos.anchor)
                        ? { blockId: pos.blockId || '', anchor: pos.anchor || '' }
                        : null,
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

    /* ── 汇总域：book（题目汇总页签，全书）与 lecture:<key>（讲次页签的本讲汇总面）两个独立实例 ──
     * 两个实例各自持有文档条目、srcdoc、忙/错/首屏耗时/目录组、iframe 节点与滚动位置；取数缓存
     * （mode + 筛选键）共用一份 Map，渲染实例互不覆盖。切走再切回不重取数、不重挂载，已上屏的
     * iframe 保持可见，srcdoc 只在新文档就绪后替换；任何时候都不把已上屏文档清成空 srcdoc。
     *
     * 文档真相只有一份：`entry.html`（host 逐片拼好的整篇）。分片是**取数方式**，不是上屏方式——
     * 全部取回后一次写进 srcdoc，只在帧里解析一遍。把续片经桥 append 进活文档、再整篇重写 srcdoc，
     * 等于同一份内容解析两遍，还让「目录按完整 HTML 列、正文按追加进度渲染」成了两套真相，
     * 「只到第八讲」就是那条路的产物：帧 ready 慢于取数时追加必然空转，完成判据据此判「未完成」并
     * 重取首片覆盖全文。判定完成改看**帧里实际渲染了几讲**，不再看追加记账。 */
    /* TK-22：usePanelDigest 追加的面板键清单（31 键，单点定义）+ 逐键语义与归属。
     * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
     *   digestCacheRef — 汇总取数缓存（filter 键 → 条目，字节预算淘汰）
     *   digestInstRefs — 汇总实例的 iframe 节点表（book / lecture:key）
     *   instRefs — 汇总实例的回调 ref 缓存（实例 id → fn）
     *   digestFrameRefOf — 按实例 id 取稳定回调 ref
     *   digestBook — 全书汇总条目
     *   setDigestBook — 写 digestBook
     *   digestBookSrc — 全书汇总 srcdoc
     *   setDigestBookSrc — 写 digestBookSrc
     *   digestBookBusy — 全书汇总分片进度
     *   setDigestBookBusy — 写 digestBookBusy
     *   digestBookError — 全书汇总失败文案
     *   setDigestBookError — 写 digestBookError
     *   digestBookShownMs — 全书汇总首屏耗时（ms）
     *   setDigestBookShownMs — 写 digestBookShownMs
     *   digestBookToc — 全书汇总目录组
     *   setDigestBookToc — 写 digestBookToc
     *   digestLec — 讲次级汇总实例表（key → 实例切片）
     *   setDigestLec — 写 digestLec
     *   activeInstId — 当前活动汇总实例 id
     *   digestQuery — 全书汇总的查询体（筛选归一后）
     *   lecQuery — 本讲汇总的查询体
     *   readDigestToc — 从汇总文档里抽目录组
     *   flushPendingJump — 汇总就绪后补做待办跳转
     *   digestStreamComplete — 流式分片是否收完
     *   contentGen — 汇总内容代次（旧回包按代次丢弃）
     *   contentGenRef — 内容代次的取最新值引用
     *   probeContentGen — 读内容代次（判旧回包）
     *   loadDigest — 汇总取数编排（缓存命中直接上屏）
     *   openDigestItem — 汇总题目行点击（回跳正文）
     *   onDigestLoad — 汇总 iframe load 回调
     *   jumpInDigest — 汇总目录点条目跳转 */

    const PANEL_DIGEST_KEYS = [
      'digestCacheRef',
      'digestInstRefs',
      'instRefs',
      'digestFrameRefOf',
      'digestBook',
      'setDigestBook',
      'digestBookSrc',
      'setDigestBookSrc',
      'digestBookBusy',
      'setDigestBookBusy',
      'digestBookError',
      'setDigestBookError',
      'digestBookShownMs',
      'setDigestBookShownMs',
      'digestBookToc',
      'setDigestBookToc',
      'digestLec',
      'setDigestLec',
      'activeInstId',
      'digestQuery',
      'lecQuery',
      'readDigestToc',
      'flushPendingJump',
      'digestStreamComplete',
      'contentGen',
      'contentGenRef',
      'probeContentGen',
      'loadDigest',
      'openDigestItem',
      'onDigestLoad',
      'jumpInDigest',
    ];

    function usePanelDigest(panel) {
      const {
        api,
        digestBook,
        setDigestBook,
        digestBookSrc,
        setDigestBookSrc,
        digestBookBusy,
        setDigestBookBusy,
        digestBookError,
        setDigestBookError,
        digestBookShownMs,
        setDigestBookShownMs,
        digestBookToc,
        setDigestBookToc,
        digestLec,
        setDigestLec,
        digestFilter,
        digestLecture,
        digestMode,
        later,
        openAndJump,
        pack,
        pushToast,
        setTab,
        stateRef,
        theme,
      } = panel;

      /* 取数缓存共用：键为 mode|JSON(filter)，字节预算淘汰；实例自身的文档与 srcdoc 各存各的。 */
      const digestCacheRef = useRef(new Map());
      /* 每实例一份运行时引用：帧节点、桥、滚动比、可见态、取数序号、首屏时刻、文档条目、目录缓存。
       * 实例键：book / lecture:<key>。 */
      const digestInstRefs = useRef(new Map());

      const instRefs = useCallback((instId) => {
        let refs = digestInstRefs.current.get(instId);
        if (!refs) {
          refs = {
            frameRef: { current: null },
            bridge: null,
            scroll: 0,
            visible: false,
            seqRef: { current: 0 },
            t0: 0,
            entry: null,
            entryKey: '',
            tocCache: { key: '', groups: [] },
            /* 汇总分页（TK-14）：page 是当前上屏页序号；pageReady 表示本页帧已 ready（跨页跳转的
             * 闸门条件）；pageSrc 记录已写进 srcdoc 的页文档，用来判是否真要替换、是否需要等 ready。 */
            page: 0,
            pageReady: false,
            pageSrc: '',
            /* 待落地跳转：点到尚未上屏的目录条目时，按实例登记一次待跳；帧 ready / 文档替换后
             * 自动补跳一次，超时上限内收尾。book 与 lecture:<key> 各自一份，互不串。 */
            pendingJump: null,
          };
          digestInstRefs.current.set(instId, refs);
        }
        return refs;
      }, []);

      /* ── 内容世代（改讲义自适应）──
       * 宿主每次重建都会重写 out/data/manifest.json（generatedAt 换代），讲义清单里每讲的块数/
       * 例题数也随之变。把这条世代串进汇总缓存键：世代换 → 重取并按新内容重排；世代没换 → 零 RPC。
       * 探测只调既有的 listLectures（宿主侧索引与识别报告都按 mtime 缓存，未重建时等于一次 stat），
       * 不新增 RPC 方法、不动冻结的 12 项方法表。 */
      const contentGenRef = useRef('');
      /* null = 尚未探测：此时先不取数，免得「无世代」与「有世代」两份键各取一次。 */
      const [contentGen, setContentGen] = useState(null);
      /* 首次探测不算「内容更新」，不给回执；用 ref 记，避免把 contentGen 拖进回调依赖。 */
      const contentGenProbedRef = useRef(false);

      const contentGenOf = (index) => {
        const list = index && Array.isArray(index.lectures) ? index.lectures : [];
        const parts = list.map((l) => (l ? [l.key, l.blockCount, l.exampleCount].join(':') : ''));
        return String((index && index.generatedAt) || '') + '#' + parts.join(',');
      };

      /* 探一次世代。探测失败按「空世代」放行：服务没起来时汇总照旧能加载，只是下一轮探测才自适应。 */
      const probeContentGen = useCallback(async () => {
        let gen = '';
        try {
          const data = await api.listLectures();
          gen = contentGenOf(data && data.index);
        } catch {
          /* 探不到就按空世代放行：汇总照旧能加载，下一轮探测再自适应 */
          gen = '';
        }
        const changed = contentGenRef.current !== gen;
        const first = !contentGenProbedRef.current;
        contentGenProbedRef.current = true;
        contentGenRef.current = gen;
        setContentGen((prev) => (prev === gen ? prev : gen));
        /* 已经在看的文档被内容换代顶掉时给一句回执，不让页面自己悄悄重排。 */
        if (changed && !first) pushToast('讲义内容已更新，汇总已按新内容重取', 'info');
      }, [api, pushToast]);

      /* 何时探：挂载一次；窗口重新获得焦点、页面从后台回到前台各一次；进入汇总面时再一次
       * （「改完讲义切回来看汇总」是主路径）。探测本身是 stat 级成本，重取只发生在世代真变了的时候。 */
      useEffect(() => {
        void probeContentGen();
      }, [probeContentGen]);

      useEffect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
        const onWake = () => {
          void probeContentGen();
        };
        const onVisible = () => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') onWake();
        };
        window.addEventListener('focus', onWake);
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisible);
        }
        return () => {
          window.removeEventListener('focus', onWake);
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisible);
          }
        };
      }, [probeContentGen]);

      /* 活动实例键：总汇总页签 → book；讲次页签汇总面 → lecture:<key>；非汇总面为空。 */
      const activeInstId = digestMode === 'book' ? 'book' : digestMode === 'lecture' ? 'lecture:' + digestLecture : '';

      /* 实例面板状态读写：book 用成对 useState；lecture 实例挂在 digestLec 对象里按 key 切片。
       * 普通选择器函数，不包 useCallback、不进上游回调依赖数组——它读 busy/entry 等快照，
       * 一旦进依赖会让上游回调身份随异步快照每轮变，汇总 effect 每轮重跑、渲染永不收敛。 */
      function instState(instId) {
        if (instId === 'book') {
          return {
            entry: digestBook,
            setEntry: setDigestBook,
            src: digestBookSrc,
            setSrc: setDigestBookSrc,
            busy: digestBookBusy,
            setBusy: setDigestBookBusy,
            error: digestBookError,
            setError: setDigestBookError,
            shownMs: digestBookShownMs,
            setShownMs: setDigestBookShownMs,
            toc: digestBookToc,
            setToc: setDigestBookToc,
          };
        }
        const key = instId.slice('lecture:'.length);
        const lec = digestLec[key] || {};
        const patch = (patchObj) =>
          setDigestLec((prev) => Object.assign({}, prev, { [key]: Object.assign({}, prev[key] || {}, patchObj) }));
        return {
          entry: lec.entry || null,
          setEntry: (v) => patch({ entry: v }),
          src: lec.src || '',
          setSrc: (v) => patch({ src: v }),
          busy: lec.busy || null,
          setBusy: (v) => patch({ busy: v }),
          error: lec.error || '',
          setError: (v) => patch({ error: v }),
          shownMs: lec.shownMs || 0,
          setShownMs: (v) => patch({ shownMs: v }),
          toc: lec.toc || null,
          setToc: (v) => patch({ toc: v }),
        };
      }

      /* 本讲汇总实例 LRU（TK-13）：与正文帧同口径（DOC_FRAME_LIMIT），按「最近激活」排队。
       * 每讲一份已排版 iframe 常驻，逐讲翻看会线性吃内存；超出上限就把最久未用的讲次实例淘汰：
       * 先 dispose 它的桥并删 digestInstRefs 条目，再删 digestLec 切片。活动实例（当前正在看的
       * 本讲汇总）、book 实例与正在取数的实例不淘汰——取数回来会把切片重新写回，等于白删。 */
      const digestLecOrderRef = useRef([]);
      useEffect(() => {
        const keys = Object.keys(digestLec || {});
        const order = digestLecOrderRef.current.filter((k) => keys.indexOf(k) >= 0);
        keys.forEach((k) => {
          if (order.indexOf(k) < 0) order.push(k);
        });
        const activeKey = digestMode === 'lecture' ? digestLecture : '';
        if (activeKey) {
          const at = order.indexOf(activeKey);
          if (at >= 0) {
            order.splice(at, 1);
            order.push(activeKey);
          }
        }
        digestLecOrderRef.current = order;
        if (order.length <= DOC_FRAME_LIMIT) return;
        const victims = order
          .slice(0, order.length - DOC_FRAME_LIMIT)
          .filter((k) => k !== activeKey && !(digestLec[k] && digestLec[k].busy));
        if (!victims.length) return;
        digestLecOrderRef.current = order.filter((k) => victims.indexOf(k) < 0);
        victims.forEach((k) => {
          const instId = 'lecture:' + k;
          const refs = digestInstRefs.current.get(instId);
          if (refs) {
            if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
            if (refs.bridge) refs.bridge.dispose();
            digestInstRefs.current.delete(instId);
          }
        });
        setDigestLec((prev) => {
          let next = prev;
          victims.forEach((k) => {
            if (!prev[k]) return;
            if (next === prev) next = Object.assign({}, prev);
            delete next[k];
          });
          return next;
        });
      }, [digestLec, digestMode, digestLecture]);

      /* 两种模式各自的筛选查询：book（digestQuery）走全量筛选；lecture（lecQuery）锁定当前讲次。 */
      const digestQuery = useMemo(() => digestFilterToQuery(digestFilter), [digestFilter]);
      const lecQuery = useMemo(
        () => (digestLecture ? digestFilterToQuery(Object.assign({}, digestFilter, { lecture: digestLecture })) : null),
        [digestFilter, digestLecture],
      );

      /* 待落地跳转守卫时限：首次探跳给较短回包窗口；待跳登记后总等待上限，超时按「尚未加载完成」收尾。 */
      const JUMP_PROBE_MS = 1500;
      const PENDING_JUMP_CAP_MS = 8000;

      /* 单次探跳：经既有 jump 消息找目标。reason 区分：no-bridge 无桥、timeout 超时无回包、
       * missing 回包但元素不在 DOM（流已完成时即真不存在）。不新增桥消息/动作。 */
      /* 分页计划（TK-14）：按整篇 HTML 算一次并缓存在文档条目上；节点按讲次 section 实测累加，
       * 页数由此得出，不写死。book/lecture 两种实例共用同一份条目，计划只算一次。 */
      function pagePlanOf(entry) {
        if (!entry || !entry.html) return null;
        if (!entry.pagePlan) entry.pagePlan = digestLecturePages(entry.html);
        return entry.pagePlan;
      }

      /* 换页（TK-14）：只改本实例的 page 引用与 srcdoc，不新增面板键；pageReady 复位，等本页桥
       * ready 后由 flushPendingJump 补跳——「目标页 ready」就是跨页跳转的闸门。 */
      const showDigestPage = useCallback(
        (instId, pageIndex) => {
          const refs = instRefs(instId);
          const st = instState(instId);
          const plan = pagePlanOf(refs.entry);
          if (!plan || !plan.pages.length) return false;
          const index = Math.max(0, Math.min(plan.pages.length - 1, Number(pageIndex) || 0));
          const packed = digestDocument(
            digestPageHtml(plan, refs.entry.html, index),
            stateRef.current.pack,
            stateRef.current.theme,
          );
          refs.page = index;
          if (packed === refs.pageSrc) {
            refs.pageReady = true;
            return true;
          }
          refs.pageReady = false;
          refs.pageSrc = packed;
          st.setSrc(packed);
          return true;
        },
        [instRefs],
      );

      /* 目录跳转：**先走同源直控**，桥只作兜底。
       * FrameSurface 已开 allow-same-origin，帧与面板同源，目标元素在 DOM 里就直接滚——
       * 不再经过「面板 → postMessage → 帧内桥 → MLP.core.jumpTo」这条链；那条链在不透明源下
       * 一旦帧内脚本没起来/回包被吞，就只剩"点了没反应、也不报错"，且面板侧看不见帧内状态。
       * 桥路径保留给 srcdoc 尚未同源化的场景与既有契约用例。 */
      const tryJump = useCallback(
        async (instId, id) => {
          const refs = instRefs(instId);
          /* 目标在别的页：先换页并立刻返回待跳（jumpInDigest 会登记），等目标页 ready 再补跳；
           * 不在页计划里的 id 继续走下面的直控/桥探跳，按既有口径判 missing。 */
          const plan = pagePlanOf(refs.entry);
          if (plan && plan.pages.length) {
            const target = plan.index[String(id)];
            if (target != null && target !== refs.page) {
              showDigestPage(instId, target);
              return { ok: false, reason: 'page-swap' };
            }
            /* 本页还没 ready 时不在旧 document 上探跳：换页后的新文档尚在解析，直接判 missing
             * 会让 jumpInDigest 误报「没找到」。交给待跳队列，等目标页桥 ready 再补跳。 */
            if (!refs.pageReady && refs.pageSrc) return { ok: false, reason: 'loading' };
          }
          const frame = refs.frameRef && refs.frameRef.current;
          let doc = null;
          try {
            doc = frame && frame.contentDocument;
          } catch (e) {
            doc = null;
          }
          if (doc && doc.getElementById) {
            const sel = '[data-block-id="' + String(id).split('"').join('\\"') + '"]';
            const el = doc.getElementById(id) || (doc.querySelector ? doc.querySelector(sel) : null);
            if (el && typeof el.scrollIntoView === 'function') {
              el.scrollIntoView({ block: 'start' });
              return { ok: true, reason: 'direct' };
            }
          }
          const bridge = refs.bridge;
          if (!bridge) return { ok: false, reason: 'no-bridge' };
          const reply = await bridge.request('jump', { blockId: '', anchor: id }, JUMP_PROBE_MS);
          if (reply && reply.found) return { ok: true, reason: 'found' };
          return { ok: false, reason: reply == null ? 'timeout' : 'missing' };
        },
        [instRefs, showDigestPage],
      );

      /* 帧里实际渲染了几讲：同源时（FrameSurface 恒开 allow-same-origin）以帧内 DOM 为准，读不到返回 -1。
       * 这是「目标元素在不在」的唯一依据——它反映用户真正看到的文档，而不是面板手上拼到哪一步。 */
      function frameSectionsOf(instId) {
        const refs = instRefs(instId);
        const frame = refs.frameRef && refs.frameRef.current;
        if (!frame) return -1;
        try {
          const doc = frame.contentDocument;
          if (!doc || typeof doc.querySelectorAll !== 'function') return -1;
          return doc.querySelectorAll('section.mlp-digest-lecture').length;
        } catch (e) {
          return -1;
        }
      }

      /* 整篇是否已在屏上：文档本身拼全（节数 ≥ 讲数）且帧里渲染齐本页节数。
       * 完成判据必须是事实而不是时序：按「分片有没有 append 落地」判，帧 ready 比取数慢一点
       * 就被判成「尚未加载」，随后走「重取首片覆盖全文」的回退，15 讲降级成 8 讲，
       * 队列清空后帧再 ready 也不会补。文档拼全 + 帧内节数齐，才是「该在的都在」。 */
      const digestStreamComplete = useCallback(
        (instId, data) => {
          const html = String((data && data.html) || '');
          if (!html) return false;
          const lectures = Number(data && data.lectures) || 0;
          const sections = (html.match(/<section[^>]*mlp-digest-lecture/gi) || []).length;
          if (sections < lectures) return false;
          const refs = instRefs(instId);
          const inFrame = frameSectionsOf(instId);
          /* 分页后「在屏上」是当前页的事：整篇节数齐只说明文档取全了，帧里还要有**本页**的节数。
           * 判据仍是帧内实际渲染（frameSectionsOf），不是计划表说该有几节。 */
          const plan = data && data.pagePlan;
          if (plan && plan.pages.length) {
            const page = plan.pages[Math.max(0, Math.min(plan.pages.length - 1, refs.page || 0))];
            const pageSections = page ? page.lectures.length : 0;
            if (inFrame >= 0) return inFrame >= pageSections;
            return true;
          }
          if (inFrame >= 0) return inFrame >= lectures;
          /* 读不到帧（跨源兜底）：已拼全的文档视为已上屏，不让待跳队列空等到兜底时限。 */
          return true;
        },
        [instRefs],
      );

      /* 补跳等待中的条目：仍在时限内则再探一次；已超时则清待跳并提示「尚未加载完成」，不复用「没找到」。
       * 重探仍找不到时，流此刻已全部落地（无后续 append）就按「元素不存在」立即收尾，不空等兜底时限；
       * 仍在流中则保留待跳，等下一片 append / ready 再补跳。 */
      const flushPendingJump = useCallback(
        async (instId) => {
          const refs = instRefs(instId);
          const pending = refs.pendingJump;
          if (!pending) return;
          if (Date.now() > pending.deadline) {
            refs.pendingJump = null;
            clearTimeout(pending.timer);
            pushToast('该片尚未加载完成，请稍候再点。', 'error');
            return;
          }
          /* 分页闸门（TK-14）：目标不在当前页就先换页并等它 ready；本页未 ready 一律不探跳，
           * 免得在上一页的 DOM 上探出新页目标「missing」而误判为元素不存在。 */
          const plan = pagePlanOf(refs.entry);
          if (plan && plan.pages.length) {
            const target = plan.index[String(pending.id)];
            if (target != null && target !== refs.page) {
              showDigestPage(instId, target);
              return;
            }
            if (!refs.pageReady && refs.pageSrc) return;
          }
          const res = await tryJump(instId, pending.id);
          if (res.ok) {
            refs.pendingJump = null;
            clearTimeout(pending.timer);
            return;
          }
          if (digestStreamComplete(instId, refs.entry) && res.reason === 'missing') {
            refs.pendingJump = null;
            clearTimeout(pending.timer);
            pushToast('汇总文档里没找到这一节', 'error');
          }
        },
        [instRefs, tryJump, digestStreamComplete, pushToast, showDigestPage],
      );

      /* 汇总侧栏目录：按标记串扫描（digestTocFromMarkup，无 DOMParser、无整篇 HTML 解析），结果按
       * 内容键在实例自己的缓存里留一份，二次进入不重解析。
       * 读的是实例手上那份**拼好的整篇**——与 srcdoc 同源，目录和正文不再各算一套。 */
      const readDigestToc = useCallback(
        (instIdArg) => {
          const instId = instIdArg || activeInstId || 'book';
          const refs = instRefs(instId);
          const html = String((refs.entry && refs.entry.html) || '');
          if (!html) return [];
          const cacheKey = html.length + '|' + html.slice(0, 64) + '|' + html.slice(-64);
          if (refs.tocCache.key === cacheKey) return refs.tocCache.groups;
          const groups = digestTocFromMarkup(html);
          refs.tocCache = { key: cacheKey, groups };
          return groups;
        },
        [activeInstId, instRefs],
      );

      const loadDigest = useCallback(
        async (instId, filter, opts) => {
          const refs = instRefs(instId);
          const st = instState(instId);
          refs.seqRef.current += 1;
          const seq = refs.seqRef.current;
          const modeKey = instId === 'book' ? 'book' : 'lecture';
          /* 缓存键带内容世代：讲义重建后世代换代，旧条目自然 miss，按新内容重取。 */
          const key = modeKey + '|' + contentGenRef.current + '|' + JSON.stringify(filter);
          const cache = digestCacheRef.current;
          refs.entry = null;
          if (refs.pendingJump) {
            clearTimeout(refs.pendingJump.timer);
            refs.pendingJump = null;
          }
          const hit = cache.get(key);
          if (hit && !(opts && opts.force)) {
            /* 命中刷新队尾（LRU）：热条目不被最旧淘汰。实例已持有同一条目时不再重写状态、
             * 不重解析目录、不重建 srcdoc——二次进入零 RPC、零重渲染。 */
            cache.delete(key);
            cache.set(key, hit);
            refs.entry = hit;
            const already = refs.entryKey === hit.filterKey;
            refs.entryKey = hit.filterKey;
            if (!already) {
              logDigest('缓存命中 ' + key + '（零 RPC）');
              refs.page = 0;
              refs.pageReady = false;
              refs.pageSrc = '';
              refs.t0 = Date.now();
              st.setShownMs(0);
              st.setEntry(hit);
              st.setToc(readDigestToc(instId) || []);
              st.setBusy(null);
              st.setError('');
            }
            return;
          }
          const startedAt = Date.now();
          refs.t0 = startedAt;
          st.setShownMs(0);
          st.setError('');
          st.setBusy({ chunk: 0, chunks: 0 });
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
                  ' 节点，建议分 ' +
                  scale.pages +
                  ' 页（分片按讲次边界）',
              );
            }
            /* 分片只是**取数**方式：全部取回、逐片拼成整篇后一次写进 srcdoc，帧里只解析一遍。
             * 把续片经桥 append 进活文档再整篇重写 srcdoc（同一份内容解析两遍），且以「追加有没有
             * 落地」判完成；帧 ready 慢于取数时追加必然空转，完成判据据此判未完成、重取首片覆盖
             * 全文 → 第 9~15 讲永久缺失。这里不再有那条回退：collected.html 就是全文，要么齐要么报错。 */
            const collected = await fetchDigestChunks(api, first, seq, refs.seqRef, (busy) => st.setBusy(busy));
            if (collected.stale || seq !== refs.seqRef.current) return;
            const data = buildDigestEntry(first, collected.html, filter, key, startedAt);
            /* 分页计划随条目一次算好（整篇只扫一遍）：页数按讲次节点实测累加得出，客户端只认这份
             * 计划上屏；缓存命中时计划也一起命中，不再重算。 */
            data.pagePlan = digestLecturePages(data.html);
            cache.set(key, data);
            evictDigestCache(cache, DIGEST_CACHE_BUDGET);
            logDigest(
              '拼接完成 ' +
                (collected.html.length / 1048576).toFixed(2) +
                ' M 字符 · 取数合计 ' +
                data.fetchMs +
                'ms · 缓存 ' +
                cache.size +
                ' 份 · ' +
                total +
                ' 片取全 · 分页 ' +
                data.pagePlan.pages.length +
                ' 页（讲次节点累加 ' +
                data.pagePlan.totalNodes +
                '）',
            );
            /* 全文成为实例唯一的真相：目录由它解析，srcdoc 由 effect 从 data.html 重建一次。 */
            refs.entry = data;
            refs.entryKey = data.filterKey;
            refs.page = 0;
            refs.pageReady = false;
            refs.pageSrc = '';
            st.setToc(readDigestToc(instId) || []);
            /* 交给 React 的条目与缓存条目分开引用：关掉汇总页签再打开走缓存命中、状态引用没变。 */
            st.setEntry(Object.assign({}, data));
            st.setBusy(null);
          } catch (err) {
            if (seq !== refs.seqRef.current) return;
            st.setBusy(null);
            st.setError(errText(err));
          }
        },
        [api, instRefs, readDigestToc],
      );

      /* 切到汇总那一面（总题目汇总页或本讲题目汇总）、或改筛选、或讲义内容换代：取数（命中缓存则零 RPC）。
       * 两个实例各挂一条 effect：筛选/讲次/世代不变就不重跑，闲置回来不取数、不重挂载。
       * contentGen 为 null（世代还没探到）时先不取，避免「无世代」与「有世代」两份键各取一次。 */
      useEffect(() => {
        if (contentGen === null) return;
        if (digestQuery) loadDigest('book', digestQuery);
      }, [contentGen, digestQuery, loadDigest]);

      useEffect(() => {
        if (contentGen === null) return;
        if (lecQuery && digestLecture) loadDigest('lecture:' + digestLecture, lecQuery);
      }, [contentGen, lecQuery, digestLecture, loadDigest]);

      /* 进入汇总面再探一次：改完讲义切回来看汇总是最常见的查看时机。 */
      useEffect(() => {
        if (!activeInstId) return;
        void probeContentGen();
      }, [activeInstId, probeContentGen]);

      /* srcdoc 只在实例自己的文档条目变化、或用户跨页跳转换页时重建：entry 有分页计划就只写当前页
       * （pagePlan 是整篇切片，页数由讲次节点累加得出）；已有上屏文档时新条目为空也不清空 srcdoc，
       * 避免把整屏清成空白。写进去的永远是**当前页**（首屏=第 1 页），不是整篇。 */
      const rebuildDigestSrc = (instId, entry) => {
        const st = instState(instId);
        if (!entry || !entry.html) return;
        /* 直接读实例引用表、不用 instRefs()：本 effect 会遍历整份 digestLec（含当轮刚被 LRU
         * 淘汰、但渲染快照里还在的讲次），instRefs() 会把已淘汰实例重新建回来，引用表就漏删。 */
        const refs = digestInstRefs.current.get(instId);
        if (!refs) return;
        const plan = pagePlanOf(entry);
        if (!plan.pages.length) return;
        if (!(refs.page >= 0) || refs.page >= plan.pages.length) refs.page = 0;
        const packed = digestDocument(
          digestPageHtml(plan, entry.html, refs.page),
          stateRef.current.pack,
          stateRef.current.theme,
        );
        /* 同一页文档已写过就不写状态：避免 entry/src 同一对象切片下 effect 来回触发成环。 */
        if (packed === refs.pageSrc) return;
        refs.pageReady = false;
        refs.pageSrc = packed;
        if (packed !== st.src) st.setSrc(packed);
      };

      useEffect(() => {
        rebuildDigestSrc('book', digestBook);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [digestBook]);

      useEffect(() => {
        Object.keys(digestLec).forEach((k) => rebuildDigestSrc('lecture:' + k, digestLec[k] && digestLec[k].entry));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [digestLec]);

      /* 实例桥：首次用到时建，绑定后只认自己那个 iframe 窗口的消息。 */
      const bridgeForInst = useCallback(
        (instId) => {
          const refs = instRefs(instId);
          if (refs.bridge) return refs.bridge;
          const bridge = createBridge(() => refs.frameRef.current);
          bridge.bind();
          bridge.onReady(() => onDigestReady(instId));
          bridge.onProgress((payload) => onDigestProgress(instId, payload));
          bridge.onDigestOpen((payload) => onDigestOpen(instId, payload));
          refs.bridge = bridge;
          return bridge;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [instRefs],
      );

      /* 汇总桥就绪：发首载主题/风格/令牌，补跳等待中的目录条目，抽目录，记整篇上屏耗时。 */
      const onDigestReady = useCallback(
        (instId) => {
          const refs = instRefs(instId);
          const st = instState(instId);
          refs.scroll = 0;
          /* 本页桥已 ready：跨页待跳的闸门放行（flushPendingJump 只在目标页 ready 后才探跳）。 */
          refs.pageReady = true;
          const bridge = refs.bridge;
          if (bridge) {
            bridge.send('theme-sync', { theme: resolveTheme(stateRef.current.theme) });
            bridge.send('pack-sync', { pack: stateRef.current.pack });
            syncFrameHostTokens(bridge);
          }
          if (refs.t0) {
            st.setShownMs(Date.now() - refs.t0);
            refs.t0 = 0;
          }
          /* 文档是整篇一次上屏的：ready 之后帧里就有全部讲次，等待中的目录条目在这里补跳。 */
          void flushPendingJump(instId);
          st.setToc(readDigestToc(instId) || []);
        },
        [flushPendingJump, instRefs, readDigestToc, stateRef],
      );

      const onDigestProgress = useCallback(
        (instId, payload) => {
          if (instId !== activeInstId) return;
          const refs = instRefs(instId);
          refs.scroll = Number(payload && payload.scrollRatio) || 0;
        },
        [activeInstId, instRefs],
      );

      /* 汇总里点一条题目：切回阅读页 → 打开对应讲（同讲不重建 Blob）→ 跳到该块。 */
      const openDigestItem = useCallback(
        (lectureKey, blockId, anchor) => {
          if (!lectureKey) return;
          setTab('toc');
          openAndJump(lectureKey, blockId, anchor);
        },
        [openAndJump, setTab],
      );

      const onDigestOpen = useCallback(
        (payload) => {
          openDigestItem(payload.lecture, payload.blockId, payload.anchor);
        },
        [openDigestItem],
      );

      /* 桥在首次渲染就建好并绑定：iframe ready 消息到达时监听已经就位，不靠懒注册抢时间。 */
      useEffect(() => {
        bridgeForInst('book');
        if (digestLecture) bridgeForInst('lecture:' + digestLecture);
      }, [bridgeForInst, digestLecture]);

      /* 卸载时逐个实例解绑桥，不残留 window message 监听。 */
      useEffect(
        () => () => {
          digestInstRefs.current.forEach((refs) => {
            if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
            if (refs.bridge) refs.bridge.dispose();
          });
        },
        [],
      );

      /* 切风格/明暗/取到新 srcdoc：发给每个实例自己的桥（隐藏期间也同步）。 */
      useEffect(() => {
        digestInstRefs.current.forEach((refs) => {
          const bridge = refs.bridge;
          if (!bridge) return;
          bridge.send('theme-sync', { theme: resolveTheme(theme) });
          bridge.send('pack-sync', { pack });
          syncFrameHostTokens(bridge);
        });
      }, [pack, theme]);

      /* 切回汇总面时把滚动比例经 frame.scroll 恢复（display:none 期间子文档偏移会被夹回 0）。 */
      useEffect(() => {
        if (!activeInstId) return undefined;
        const refs = instRefs(activeInstId);
        refs.visible = true;
        const ratio = refs.scroll;
        if (!(ratio > 0)) return undefined;
        const timer = later(() => {
          const bridge = refs.bridge;
          if (bridge) void bridge.request('frame', { action: 'scroll', scrollRatio: ratio }, 1200);
        }, 0);
        return () => clearTimeout(timer);
      }, [activeInstId, instRefs, later]);

      /* 汇总目录点一条：先经既有 jump 消息探跳。目标已在 DOM 即成功；尚未落地（分片待追加）则
       * 按实例登记一次待跳，等分片 append / 桥 ready 后由 flushPendingJump 补跳，超时上限内收尾。
       * 只有流已全部落地仍回 missing，才判「元素不存在」；超时/未落地不报「没找到」。 */
      const jumpInDigest = useCallback(
        async (id) => {
          const instId = activeInstId;
          if (!instId) return false;
          const refs = instRefs(instId);
          const res = await tryJump(instId, id);
          if (res.ok) return true;
          /* 文档已全部落地仍找不到：元素真不存在，走原「没找到」口径。 */
          if (digestStreamComplete(instId, refs.entry) && res.reason === 'missing') {
            pushToast('汇总文档里没找到这一节', 'error');
            return false;
          }
          /* 尚未落地：登记待跳（按实例隔离），不立即报错；兜底定时器到点按「尚未加载完成」收尾。 */
          if (refs.pendingJump) clearTimeout(refs.pendingJump.timer);
          refs.pendingJump = {
            id,
            deadline: Date.now() + PENDING_JUMP_CAP_MS,
            timer: setTimeout(() => {
              void flushPendingJump(instId);
            }, PENDING_JUMP_CAP_MS),
          };
          /* 目标页已经 ready（同页/计划外 id）时不空等：立刻补跳一次，保持旧口径的即时回执。 */
          if (refs.pageReady) void flushPendingJump(instId);
          return false;
        },
        [activeInstId, instRefs, tryJump, digestStreamComplete, flushPendingJump, pushToast],
      );

      /* iframe load：登记首屏计时之外，若帧与面板同源（FrameSurface 已开 allow-same-origin），
       * 把汇总里「看讲义」入口的点击直接接管到面板侧，并记下帧文档供跳转直控。
       * 桥仍会同样回报 digest-open；同源委托是主线，桥路径保留作兜底（两边都开也只会触发一次打开，
       * 因为 openAndJump 对同讲同块是幂等的）。 */
      const onDigestLoad = useCallback(
        (ev) => {
          const frame = ev && ev.currentTarget;
          if (!frame) return;
          let instId = '';
          digestInstRefs.current.forEach((refs, key) => {
            if (refs.frameRef && refs.frameRef.current === frame) instId = key;
          });
          if (!instId) return;
          const refs = instRefs(instId);
          let doc = null;
          try {
            doc = frame.contentDocument;
          } catch (e) {
            doc = null;
          }
          if (!doc) return;
          refs.doc = doc;
          /* 每次 srcdoc 替换都会换一个新 document，按 document 身份判重，避免重复挂监听。 */
          if (refs.docBound === doc) return;
          refs.docBound = doc;
          doc.addEventListener('click', (e) => {
            const el = e.target && e.target.closest ? e.target.closest('[data-mlp-open]') : null;
            if (!el) return;
            e.preventDefault();
            const art = el.closest('article');
            if (!art) return;
            openDigestItem(
              art.getAttribute('data-lecture'),
              art.getAttribute('data-block'),
              art.getAttribute('data-anchor'),
            );
          });
        },
        [digestInstRefs, instRefs, openDigestItem],
      );

      Object.assign(
        panel,
        panelKeys('usePanelDigest', PANEL_DIGEST_KEYS, {
          digestCacheRef,
          digestInstRefs,
          instRefs,
          digestFrameRefOf: (instId) => instRefs(instId).frameRef,
          digestBook,
          setDigestBook,
          digestBookSrc,
          setDigestBookSrc,
          digestBookBusy,
          setDigestBookBusy,
          digestBookError,
          setDigestBookError,
          digestBookShownMs,
          setDigestBookShownMs,
          digestBookToc,
          setDigestBookToc,
          digestLec,
          setDigestLec,
          activeInstId,
          digestQuery,
          lecQuery,
          readDigestToc,
          flushPendingJump,
          digestStreamComplete,
          contentGen,
          contentGenRef,
          probeContentGen,
          loadDigest,
          openDigestItem,
          onDigestLoad,
          jumpInDigest,
        }),
      );
    }

    /* ── 集合页签域（NX-04，§2.2 collection 域）──────────────────────────
     * 三种生命周期共用一条渲染管线：正文走 host 的 digest.renderCollection，与汇总同管线
     * （srcdoc 上屏），页内跳转复用既有 jump 消息，桥 19 条零新增（§4.1）。
     *   临时：collection.open 或面板入口直接开，savedId 为 null，只活在内存（§4.3 不落盘）；
     *   已保存定义：已保存列表里点开，选择集来自 sidecar collections 条目，重开重渲染；
     *   已保存实例：点保存后页签自己记着 savedId，重开同一 id 时重取一份最新内容。
     * 删定义只动 sidecar 与列表，打开中的实例与正文不受影响（§2.2 collection.remove）。 */
    /* TK-22：usePanelCollections 追加的面板键清单（19 键，单点定义）+ 逐键语义与归属。
     * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
     *   collectionList — 已保存集合的列表
     *   setCollectionList — 写 collectionList
     *   collectionListError — 集合列表失败文案
     *   collectionListBusy — 集合列表加载中
     *   collectionModal — 集合列表弹层开关
     *   setCollectionModal — 写 collectionModal
     *   collectionSeqRef — 集合开/关序号（晚到回包按序号丢弃）
     *   collectionUndoRef — 删除撤销的快照句柄
     *   openCollectionTab — 开一个集合页签（按选择集现取现渲染）
     *   loadCollectionDoc — 集合页签正文取件（renderCollection）
     *   jumpInCollection — 集合目录点条目跳转
     *   loadCollectionList — 拉集合定义列表（sidecar 读）
     *   openCollectionModal — 打开已保存集合弹层
     *   closeCollectionModal — 关闭该弹层
     *   saveCollectionTab — 保存当前集合页签的选择集
     *   removeCollection — 删除集合定义（可撤销）
     *   undoCollectionRemove — 撤销上一次删除
     *   openSavedCollection — 按已保存定义重开实例
     *   closeCollectionTab — 关集合页签（撤销 Blob URL） */

    const PANEL_COLLECTIONS_KEYS = [
      'collectionList',
      'setCollectionList',
      'collectionListError',
      'collectionListBusy',
      'collectionModal',
      'setCollectionModal',
      'collectionSeqRef',
      'collectionUndoRef',
      'openCollectionTab',
      'loadCollectionDoc',
      'jumpInCollection',
      'loadCollectionList',
      'openCollectionModal',
      'closeCollectionModal',
      'saveCollectionTab',
      'removeCollection',
      'undoCollectionRemove',
      'openSavedCollection',
      'closeCollectionTab',
    ];

    function usePanelCollections(panel) {
      const {
        api,
        bridgeFor,
        bridgesRef,
        closeDoc,
        docActiveRef,
        docSeqRef,
        docTabsRef,
        pack,
        patchDoc,
        pushToast,
        setDocActive,
        setDocTabs,
        stateRef,
        theme,
      } = panel;

      /* 已保存列表（sidecar collections）：条目只在打开列表时取一次，删/存后刷新 */
      const [collectionList, setCollectionList] = useState(null);
      const [collectionListError, setCollectionListError] = useState('');
      const [collectionListBusy, setCollectionListBusy] = useState(false);
      /* 已保存列表 Modal 的开合 */
      const [collectionModal, setCollectionModal] = useState(false);
      /* 取数序号：连点两次「保存/打开」时只让最新一次落渲染 */
      const collectionSeqRef = useRef(0);
      /* 撤销栈只认最近一次删除：条目缓存以它为准，闭包实参过期时仍能还原 */
      const collectionUndoRef = useRef(null);

      const collectionItemsOf = (doc) => (doc && Array.isArray(doc.items) ? doc.items : []);

      /* 把一份集合文档的正文取回来：renderCollection → digestDocument → srcdoc。
       * 失败只落 error 到这一条页签，不弹全局错误面，其它页签照常。 */
      const loadCollectionDoc = useCallback(
        async (docId, items, title, opts) => {
          collectionSeqRef.current += 1;
          const seq = collectionSeqRef.current;
          patchDoc(docId, { loading: true, error: '' });
          try {
            const data = await api.call('renderCollection', items, title);
            if (seq !== collectionSeqRef.current) return null;
            const html = (data && data.html) || '';
            const groups = collectionTocGroupsOf(data && data.toc);
            patchDoc(docId, {
              loading: false,
              error: '',
              html,
              src: html ? digestDocument(html, stateRef.current.pack, stateRef.current.theme) : '',
              tocGroups: groups,
              count: Number(data && data.items) || groups.reduce((sum, g) => sum + g.items.length, 0),
              warnings: (data && data.warnings) || [],
              fetchedAt: Date.now(),
            });
            if (opts && opts.force) pushToast('集合已按最新内容重取', 'info');
            return data;
          } catch (err) {
            if (seq !== collectionSeqRef.current) return null;
            patchDoc(docId, { loading: false, error: errText(err) });
            return null;
          }
        },
        [api, patchDoc, pushToast],
      );

      /* 开一个集合页签。同 title 加同选择集的临时页签已经开着就激活，不重建；
       * 同一个已保存定义（savedId 相同）再点开也是激活并重取最新内容。
       * 返回 §2.2 collection.open 的输出形态（工具通道据此回话）。 */
      const openCollectionTab = useCallback(
        async (input) => {
          const args = input || {};
          const title = String(args.title || '').trim();
          const items = (Array.isArray(args.items) ? args.items : []).map((item) => ({
            lecture: String((item && item.lecture) || ''),
            blockId: String((item && item.blockId) || ''),
          }));
          const savedId = args.savedId ? String(args.savedId) : null;
          const key = title + '|' + items.map((item) => item.lecture + ':' + item.blockId).join(',');
          const same = docTabsRef.current.find(
            (doc) =>
              doc &&
              doc.kind === 'collection' &&
              (savedId ? doc.savedId === savedId : !doc.savedId && doc.collectionKey === key),
          );
          if (same) {
            docActiveRef.current = same.id;
            setDocActive(same.id);
            /* 已保存定义再点开：按定义重取最新内容（R5 只存选择集）；
             * 临时页签只是激活，文档已经在屏上，不再发一次 renderCollection。 */
            if (savedId) await loadCollectionDoc(same.id, collectionItemsOf(same), same.title, { force: true });
            return {
              tabId: same.id,
              title: same.title,
              count: Number(same.count) || collectionItemsOf(same).length,
              savedId: same.savedId || null,
              activated: true,
            };
          }
          docSeqRef.current += 1;
          const id = 'doc' + docSeqRef.current;
          const record = {
            id,
            kind: 'collection',
            title,
            items,
            source: args.source || null,
            savedId,
            collectionKey: key,
            ready: false,
            loading: true,
            error: '',
            html: '',
            src: '',
            tocGroups: [],
            count: items.length,
            warnings: [],
          };
          docTabsRef.current = docTabsRef.current.concat([record]);
          setDocTabs(docTabsRef.current);
          docActiveRef.current = id;
          setDocActive(id);
          await loadCollectionDoc(id, items, title, { force: false });
          return {
            tabId: id,
            title,
            count: Math.max(1, items.length),
            savedId,
            activated: true,
          };
        },
        [docActiveRef, docSeqRef, docTabsRef, loadCollectionDoc, setDocActive, setDocTabs],
      );

      /* 侧栏目录点一行：经既有 jump 消息在这份集合文档里滚到那条的锚点（§4.1 结果行跳转）。
       * 页签还没取到正文时按失败处理——锚点不在文档里，滚过去也没落点。 */
      const jumpInCollection = useCallback(
        async (docId, anchor) => {
          if (!docId || !anchor) return false;
          const bridge = bridgesRef.current.get(docId) || bridgeFor(docId);
          const reply = bridge ? await bridge.request('jump', { blockId: '', anchor }, 3000) : null;
          if (!reply || reply.ok === false || reply.found === false) {
            pushToast('集合文档里没找到这一节', 'error');
            return false;
          }
          return true;
        },
        [bridgeFor, bridgesRef, pushToast],
      );

      const loadCollectionList = useCallback(async () => {
        setCollectionListBusy(true);
        setCollectionListError('');
        try {
          const data = await api.call('collectionList', 0, 64);
          setCollectionList((data && data.items) || []);
        } catch (err) {
          setCollectionListError(errText(err));
        } finally {
          setCollectionListBusy(false);
        }
      }, [api]);

      const openCollectionModal = useCallback(() => {
        /* D-31：记录触发按钮（通常是集合侧栏的「已保存列表」），宿主 Modal 关闭后归还焦点。 */
        try {
          if (typeof document !== 'undefined' && panel.modalTriggerRef && panel.modalTriggerRef.current) {
            panel.modalTriggerRef.current.collection = document.activeElement || null;
          }
        } catch {
          /* 取不到活动元素不影响打开弹层 */
        }
        setCollectionModal(true);
        void loadCollectionList();
      }, [loadCollectionList]);
      const closeCollectionModal = useCallback(() => setCollectionModal(false), []);

      /* 保存本页签：走 collection.save 操作（事件与判重都由 host 那一条写路径负责）。
       * 不碰 legacy data.write——那条路写 collections 不产事件（D150 观察③）。 */
      const saveCollectionTab = useCallback(
        async (docId) => {
          const doc = docTabsRef.current.find((item) => item.id === docId);
          if (!doc || doc.kind !== 'collection') return null;
          const items = collectionItemsOf(doc);
          if (!items.length) {
            pushToast('这个页签没有可保存的题目', 'error');
            return null;
          }
          try {
            const saved = await api.call('collectionSave', doc.title, items, doc.source || undefined);
            const entry = (saved && saved.entry) || null;
            if (entry && entry.id) patchDoc(docId, { savedId: entry.id });
            pushToast(saved && saved.created === false ? '这条集合已经保存过' : '已保存到集合列表', 'success');
            if (collectionModal) void loadCollectionList();
            return saved;
          } catch (err) {
            pushToast('保存失败：' + errText(err), 'error');
            return null;
          }
        },
        [api, collectionModal, docTabsRef, loadCollectionList, patchDoc, pushToast],
      );

      /* 撤销删除：把最近一次删掉的定义写回 sidecar（data.undo 的 collections 栈），
       * 时间线上留一条 restore 事件，与错题/书签的撤销同一条路。 */
      const undoCollectionRemove = useCallback(async () => {
        try {
          await api.call('dataUndo', 'collections', 1);
          collectionUndoRef.current = null;
          pushToast('已撤销删除', 'success');
          void loadCollectionList();
        } catch (err) {
          pushToast('撤销失败：' + errText(err), 'error');
        }
      }, [api, loadCollectionList, pushToast]);

      const removeCollection = useCallback(
        async (entry) => {
          if (!entry || !entry.id) return;
          try {
            await api.call('collectionRemove', entry.id);
            collectionUndoRef.current = entry;
            pushToast('集合已删除', 'info', {
              action: { label: '撤销', onAction: () => undoCollectionRemove() },
            });
            void loadCollectionList();
          } catch (err) {
            pushToast('删除失败：' + errText(err), 'error');
          }
        },
        [api, loadCollectionList, pushToast, undoCollectionRemove],
      );

      /* 已保存列表里点一条：按定义重开实例（定义只存选择集，正文现取现渲染） */
      const openSavedCollection = useCallback(
        async (entry) => {
          if (!entry) return null;
          setCollectionModal(false);
          return openCollectionTab({
            title: entry.title,
            items: entry.items,
            source: entry.source || { op: 'collection.list', params: { id: entry.id } },
            savedId: entry.id,
          });
        },
        [openCollectionTab],
      );

      /* 关掉集合页签：与讲次页签同一个 closeDoc（桥/Blob/选区/iframe 一并释放），
       * 这里只补一步——最后一个集合页签关掉时把取数序号作废，迟到的回包不再写回已关的页签。 */
      const closeCollectionTab = useCallback(
        (docId) => {
          collectionSeqRef.current += 1;
          closeDoc(docId);
        },
        [closeDoc],
      );

      /* 切风格/明暗：集合文档与汇总同管线，按各自的桥下发（隐藏页签也同步） */
      useEffect(() => {
        const docs = (docTabsRef.current || []).filter((doc) => doc && doc.kind === 'collection');
        docs.forEach((doc) => {
          const bridge = bridgesRef.current.get(doc.id);
          if (!bridge) return;
          bridge.send('theme-sync', { theme: resolveTheme(theme) });
          bridge.send('pack-sync', { pack });
          syncFrameHostTokens(bridge);
        });
      }, [pack, theme, bridgesRef, docTabsRef]);

      Object.assign(
        panel,
        panelKeys('usePanelCollections', PANEL_COLLECTIONS_KEYS, {
          collectionList,
          setCollectionList,
          collectionListError,
          collectionListBusy,
          collectionModal,
          setCollectionModal,
          collectionSeqRef,
          collectionUndoRef,
          openCollectionTab,
          loadCollectionDoc,
          jumpInCollection,
          loadCollectionList,
          openCollectionModal,
          closeCollectionModal,
          saveCollectionTab,
          removeCollection,
          undoCollectionRemove,
          openSavedCollection,
          closeCollectionTab,
        }),
      );
    }

    /* TK-22：usePanelLearning 追加的面板键清单（33 键，单点定义）+ 逐键语义与归属。
     * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
     *   examplesSeqRef — 例题列表请求序号（晚到回包丢弃）
     *   wrongAddRef — 收题（addWrongEntry）的并发闸门
     *   undoRef — 删除类动作的撤销句柄表
     *   modalTriggerRef — 弹层触发按钮节点（关闭后焦点归还）
     *   bookmarkDialogRef — 书签备注自绘弹层的节点（焦点陷阱挂点）
     *   redoDialogRef — 重做遮罩自绘层的节点（焦点陷阱挂点）
     *   loadWrongbook — 拉错题概览（计数与到期）
     *   refreshWrongbookIds — 刷新已收录错题的 id 集合
     *   loadExamples — 拉例题列表
     *   loadBookmarks — 拉书签列表
     *   loadMarks — 拉标记列表
     *   loadProgress — 拉进度与续读
     *   loadWrongbookEntries — 拉错题完整条目
     *   saveNote — 保存行内备注（书签/标记共用）
     *   markDocFor — 按讲次取标记清单（正文高亮用）
     *   replayMarkEntry — 重放单条标记（正文高亮）
     *   undoDeleteEntry — 撤销删除（书签/标记共用）
     *   deleteBookmark — 删除书签
     *   deleteMark — 删除标记（按条目）
     *   deleteMarkById — 按 id 删除标记
     *   recolorMark — 改标记颜色
     *   clearMarks — 清空本篇标记
     *   setWrongMastered — 切错题掌握态
     *   removeWrongbookEntry — 行内移出错题
     *   undoWrongbookRemove — 撤销移出错题
     *   gradeRedo — 重做判分（推进/归零阶段）
     *   redoNext — 取下一道重做题
     *   addWrongEntry — 例题行收题
     *   addBookmark — 加书签（不带备注）
     *   openBookmarkDraft — 打开书签备注弹层
     *   openRedo — 打开重做遮罩
     *   saveBookmarkDraft — 保存书签备注草稿
     *   markBlock — 给块打标记（右键菜单入口） */

    const PANEL_LEARNING_KEYS = [
      'examplesSeqRef',
      'wrongAddRef',
      'undoRef',
      'modalTriggerRef',
      'bookmarkDialogRef',
      'redoDialogRef',
      'loadWrongbook',
      'refreshWrongbookIds',
      'loadExamples',
      'loadBookmarks',
      'loadMarks',
      'loadProgress',
      'loadWrongbookEntries',
      'saveNote',
      'markDocFor',
      'replayMarkEntry',
      'undoDeleteEntry',
      'deleteBookmark',
      'deleteMark',
      'deleteMarkById',
      'recolorMark',
      'clearMarks',
      'setWrongMastered',
      'removeWrongbookEntry',
      'undoWrongbookRemove',
      'gradeRedo',
      'redoNext',
      'addWrongEntry',
      'addBookmark',
      'openBookmarkDraft',
      'openRedo',
      'saveBookmarkDraft',
      'markBlock',
    ];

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
        wrongbook,
      } = panel;

      /* 例题列表取数序号守卫：旧响应晚到直接丢弃 */
      const examplesSeqRef = useRef(null);
      if (!examplesSeqRef.current) examplesSeqRef.current = createSeqGuard();
      /* 桥的 effect 依赖为空，正文按钮的写入函数从这里取最新的一份 */
      const wrongAddRef = useRef(null);
      /* 撤销条目缓存：面板层暂存（不进 edit-ops 栈） */
      const undoRef = useRef(null);
      /* S-30：清空本篇标记的整批撤销单独钉一份，避免后续删书签/删标记覆盖唯一的 undoRef 后，
       * 原「已清空 N 条」toast 的撤销读到别的 kind/单条条目。toast 回调仍保持既有
       * `undoDeleteEntry('mark', undefined)` 形状，由 undoDeleteEntry 优先读这份批量缓存。 */
      const undoBatchRef = useRef(null);
      /* 弹层焦点归还：记录触发按钮，关闭后把焦点还回去 */
      const modalTriggerRef = useRef({ bookmark: null, redo: null });
      /* D-31：宿主 Modal 关闭后的触发钮焦点兜底（异步 setState 卸载后再 focus；重复调用幂等）。 */
      function restoreModalTrigger(name) {
        const target = modalTriggerRef.current ? modalTriggerRef.current[name] : null;
        if (!target || typeof target.focus !== 'function' || typeof setTimeout !== 'function') return;
        setTimeout(() => {
          try {
            if (target.isConnected !== false) target.focus({ preventScroll: true });
          } catch {
            /* 触发钮已卸载 */
          }
        }, 0);
      }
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

      /* 撤销：把被删条目写回对应 sidecar；条目仅在面板层 undoRef 缓存，不进 edit-ops 栈。
       * 缓存两种形态并存：单条删除 `{ kind, entry }`；整批清空 `{ kind, entries: [...] }`，
       * 撤销时整批写回，避免 N 条被清后只能恢复 1 条。 */
      const undoDeleteEntry = useCallback(
        async (kind, entryArg) => {
          try {
            /* 撤销条目以 undoRef 缓存为权威来源：闭包实参缺失/过期时回退缓存，避免捕获为空静默返回。 */
            const cached = undoRef.current;
            const kindResolved = kind || (cached && cached.kind) || 'bookmark';
            const batch = cached && Array.isArray(cached.entries) && cached.entries.length ? cached.entries : null;
            /* S-30：批量撤销优先读清空时钉住的整批缓存；只在调用方没带单条实参时生效，
             * 单条删除的 toast 仍用自己的 entry，不被批量缓存污染。 */
            const pinned = entryArg === undefined ? undoBatchRef.current : null;
            const pinnedBatch =
              kindResolved === 'mark' &&
              pinned &&
              pinned.kind === 'mark' &&
              Array.isArray(pinned.entries) &&
              pinned.entries.length
                ? pinned.entries
                : null;
            const activeBatch = pinnedBatch || batch;
            const entry = entryArg || (cached && cached.entry) || null;
            const sidecarKind = kindResolved === 'mark' ? 'marks' : 'bookmarks';
            if (activeBatch) {
              const cleaned = activeBatch
                .map((item) => normalizeRestoredEntry(kindResolved, item))
                .filter((item) => item && item.id);
              if (!cleaned.length) {
                console.error('[mlp] undo 撤销：批量条目数据不完整', { kind: kindResolved, cached });
                pushToast('撤销失败：条目数据不完整', 'error');
                return;
              }
              await api.patchSidecar(sidecarKind, (data) => {
                data.entries = data.entries || [];
                for (const clean of cleaned) {
                  if (!data.entries.some((e) => e && e.id === clean.id)) data.entries.push(clean);
                }
                return data;
              });
              undoRef.current = null;
              undoBatchRef.current = null;
              if (kindResolved === 'mark') {
                cleaned.forEach(replayMarkEntry);
                loadMarks();
              } else {
                loadBookmarks();
              }
              pushToast('已撤销删除', 'success');
              return;
            }
            if (!entry) {
              console.error('[mlp] undo 撤销：未找到被删条目', { kind: kindResolved, cached });
              pushToast('撤销失败：未找到被删条目', 'error');
              return;
            }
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

      /* TK-183（D160）：清空本篇标记。桥侧 mark{action:'clear'} 早已实现（clearMarks 拆掉本篇
       * 全部 mark.mlp-mark），面板从来没发过它。本入口补的就是这个发送点：先落 sidecar（本篇
       * 条目全删，撤销走既有 undoRef 栈），再给这一讲页签发 mark{clear} 拆高亮。桥 19 消息零新增
       * ——clear 是 mark 消息 action 载荷的既有取值。只清本篇；跨讲清空属 data.removeWhere。 */
      const clearMarks = useCallback(async () => {
        const key = stateRef.current.activeKey;
        const scoped = (markEntries || []).filter((entry) => entry && entry.lecture === key);
        if (!key || !scoped.length) {
          pushToast(key ? '本篇还没有标记' : '清空标记失败：尚未打开任何一讲', key ? 'info' : 'error');
          return 0;
        }
        try {
          await api.patchSidecar('marks', (data) => {
            data.entries = (data.entries || []).filter((item) => !item || item.lecture !== key);
            return data;
          });
          /* 撤销记录承载整批被清条目（NX-R2/TK-183）：撤销时整批写回，不止恢复第一条。 */
          undoRef.current = { kind: 'mark', entries: scoped.slice() };
          undoBatchRef.current = { kind: 'mark', entries: scoped.slice() };
          const doc = markDocFor(key);
          if (doc) await bridgeFor(doc.id).request('mark', { action: 'clear' }, 1500);
          pushToast('已清空本篇标记 ' + scoped.length + ' 条', 'success', {
            action: { label: '撤销', onAction: () => undoDeleteEntry('mark', undefined) },
          });
          loadMarks();
          return scoped.length;
        } catch (err) {
          pushToast('清空标记失败：' + errText(err), 'error');
          return 0;
        }
      }, [markEntries, markDocFor, bridgeFor, loadMarks, pushToast]);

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

      /* 行内移出（NX-04 ④）：走 data.remove（kind=wrongbook），host 那条写路径落一条 remove
       * 时间线事件；撤销走 data.undo 的同一张栈，落 restore 事件。这里不再手搓 patchSidecar——
       * 手写 sidecar 不产时间线事件，移出与撤销在时间线里就查不到。 */
      const undoWrongbookRemove = useCallback(async () => {
        try {
          await api.call('dataUndo', 'wrongbook', 1);
          pushToast('已撤销移出', 'success');
          loadWrongbook();
          loadWrongbookEntries();
        } catch (err) {
          pushToast('撤销失败：' + errText(err), 'error');
        }
      }, [loadWrongbook, loadWrongbookEntries, pushToast]);

      const removeWrongbookEntry = useCallback(
        async (entry) => {
          if (!entry || !entry.id) return null;
          try {
            /* D-34：data.remove 在 RPC/工具面增加 acknowledge 位（descriptor 参数序 kind, ids, acknowledge）。
             * 面板行内「移出」是用户主动点击的确认动作，显式传 true。 */
            const removed = await api.call('dataRemove', 'wrongbook', [entry.id], true);
            pushToast('已移出错题本：' + (entry.label || entry.blockId || entry.id), 'info', {
              action: { label: '撤销', onAction: () => undoWrongbookRemove() },
            });
            loadWrongbook();
            loadWrongbookEntries();
            return removed;
          } catch (err) {
            pushToast('移出失败：' + errText(err), 'error');
            return null;
          }
        },
        [loadWrongbook, loadWrongbookEntries, pushToast, undoWrongbookRemove],
      );

      /* TK-193（B7 复习闭环，fe-ux-12）：判分后自动进到期队列的下一题。
       * 一轮复习的旧路径是「进视图 → 重做 → 看原题 → 回列表找条目 → 重做 → 判分」，
       * 中间要靠记忆认出是哪一道。逐题流把它压成：判分即进下一题，队列走完才关遮罩。
       * 队列取错题汇总的 dueQueue（host 已按 dueAt 升序），判分只改排期、队列项不变，
       * 所以下一题按「当前项在队列里的位置 +1」取，走到末尾就回卷，取不到别项则收口。
       * 定义放在 gradeRedo 之前：后者在 deps 里引用它，声明在后会撞 TDZ。 */
      const redoNext = useCallback(
        (entry) => {
          if (!entry) return null;
          const summary = wrongbook;
          const queue = summary && Array.isArray(summary.dueQueue) ? summary.dueQueue : [];
          if (!queue.length) return null;
          const index = queue.findIndex((item) => item && item.id === entry.id);
          if (index < 0) return null;
          for (let step = 1; step < queue.length; step += 1) {
            const next = queue[(index + step) % queue.length];
            if (next && next.id !== entry.id) return next;
          }
          return null;
        },
        [wrongbook],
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
            /* TK-193（B7 复习闭环）：判分后直接进到期队列的下一题，不再退回列表重找。
             * 队列走完（或这一条不在队列里）才关遮罩，一轮复习到此收口。 */
            const nextDue = redoNext(entry);
            setRedoItem(nextDue ? { entry: nextDue } : null);
            if (!nextDue) restoreModalTrigger('redo');
            pushToast(correct ? '答对：下次复习间隔拉长' : '答错：阶段归零，明天再来', correct ? 'success' : 'error');
            loadWrongbook();
            loadWrongbookEntries();
          } catch (err) {
            pushToast('排期保存失败：' + errText(err), 'error');
          }
        },
        [loadWrongbook, loadWrongbookEntries, redoNext],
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
              restoreModalTrigger('bookmark');
              return;
            }
            await addBookmark(withNote ? bookmarkDraft.note || '' : '');
            setBookmarkDraft(null);
            restoreModalTrigger('bookmark');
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
        async (color, pickedIn) => {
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
            /* UX-8 + D-30：右键消息自带的当场选区优先（包括「只有公式/空白」的显式拒绝对象），
             * 只有消息完全没带 selection 时才回退面板 rAF 快照。不能因为 quote 为空就回退，
             * 否则纯公式选区会拿上一次旧选区错标。 */
            const hasPickedIn = !!(pickedIn && typeof pickedIn === 'object' && Object.keys(pickedIn).length > 0);
            const picked = hasPickedIn ? pickedIn : selRef.current;
            if (!picked) {
              pushToast('标记失败：正文里没有可用选区——先选中一段文字，再右键点绿或黄', 'error');
              return;
            }
            if (picked.empty || picked.reason === 'formula-only' || picked.reason === 'whitespace-only') {
              pushToast(
                picked.reason === 'whitespace-only'
                  ? '标记失败：所选内容没有可标记的普通文字，请重新选择'
                  : '标记失败：所选内容只有公式，暂不支持标记公式；请选择包含普通文字的片段',
                'error',
              );
              return;
            }
            if (!picked.blockId) {
              pushToast('标记失败：选区定位不到所属块（blockId 为空），试着从块内的文字开始选', 'error');
              return;
            }
            if (!picked.quote || !String(picked.quote).trim()) {
              pushToast('标记失败：选区原文为空（quote 为空）或没有可标记的普通文字，请重新选择', 'error');
              return;
            }
            /* 跨块/跨层：按起点块归属，这一条要明说，否则用户以为半句话也被标上了 */
            if (picked.crossBlock) {
              pushToast('选区跨了不止一个块：标记只落在起点所在的块（' + picked.blockId + '）', 'info');
            }
            const id = 'mk-' + key + '-' + Date.now();
            /* 判重键带两侧上下文，同一块里两处相同句子各标一条 */
            const dedupeKey = markDedupeKey(picked);
            let currentEntries = Array.isArray(markEntries) ? markEntries : [];
            try {
              const currentMarks = await api.readSidecar('marks');
              if (currentMarks && Array.isArray(currentMarks.entries)) currentEntries = currentMarks.entries;
            } catch {
              /* 读盘失败仍往下走：桥确认后 patchSidecar 会在写前重查判重 */
            }
            if (currentEntries.some((entry) => entry && entry.lecture === key && markDedupeKey(entry) === dedupeKey)) {
              pushToast('这段文字已经标记过了', 'info');
              return;
            }
            /* D-30：先让正文定位并真正包上 <mark>（桥回 applied:true），再做唯一一次 sidecar 写入。
             * 定位失败/无回执不落盘，不再出现「已保存但正文定位失败」的脏条目。 */
            const markPayload = {
              id,
              blockId: picked.blockId,
              quote: picked.quote,
              prefix: picked.prefix || '',
              suffix: picked.suffix || '',
              color: markColor,
            };
            const bridge = bridgeRef.current;
            const reply = await bridge.request('mark', { action: 'add', mark: markPayload }, 2500);
            if (!reply) {
              pushToast('标记失败：正文没有回执，未保存（请确认正文已就绪后再试）', 'error');
              return;
            }
            if (reply.applied !== true) {
              pushToast('标记失败：正文里没能定位到这段文字，未保存', 'error');
              return;
            }
            let duplicate = false;
            try {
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
            } catch (err) {
              /* 正文已高亮但落盘失败：撤销这次临时高亮，提示保存失败，不留 sidecar 脏写 */
              await bridge.request('mark', { action: 'remove', markId: id }, 1500);
              pushToast('标记保存失败：' + errText(err), 'error');
              return;
            }
            if (duplicate) {
              await bridge.request('mark', { action: 'remove', markId: id }, 1500);
              pushToast('这段文字已经标记过了', 'info');
              loadMarks();
              return;
            }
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
        [pushToast, loadMarks, hasCapability, markEntries, bridgeRef, api],
      );
      Object.assign(
        panel,
        panelKeys('usePanelLearning', PANEL_LEARNING_KEYS, {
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
          clearMarks,
          setWrongMastered,
          removeWrongbookEntry,
          undoWrongbookRemove,
          gradeRedo,
          redoNext,
          addWrongEntry,
          addBookmark,
          openBookmarkDraft,
          openRedo,
          saveBookmarkDraft,
          markBlock,
        }),
      );
    }

    /* NX-05 统一查询的每屏行数（§3.4 R11：面板结果面首屏 200 行）与 query.unified limit 上界
     * （§2.3 limit maximum 500）。「加载更多」按 limit 扩容续取，见 usePanelNavigation.loadMoreQuery。 */
    const QUERY_PAGE = 200;
    const QUERY_PAGE_MAX = 500;
    /* 结果面的导航头元信息：没有 AI 推送时为空标题 + user 来源（不挂 AI 徽章）。 */
    const EMPTY_QUERY_META = Object.freeze({ title: '', origin: 'user', source: null });
    /* TK-22：usePanelNavigation 追加的面板键清单（28 键，单点定义）+ 逐键语义与归属。
     * Object.assign 经 panelKeys() 自检：清单与实参对象的键集合必须逐项相等，漂移首帧即抛。
     *   querySeqRef — 查询请求序号（晚到回包丢弃）
     *   scrollRef — 正文滚动位置记忆（跨讲恢复）
     *   goLevel — 切侧栏目录层级（book / lecture）
     *   openDigestTab — 打开或切到题目汇总页签
     *   showLectureDigest — 把本讲切成本讲题目汇总
     *   backToLectureText — 从本讲汇总回到正文
     *   view — 视图判别式（导航头/页签行/面板面）
     *   backToCatalog — 汇总页返回总目录
     *   searchInLecture — 篇内搜索（桥 search）
     *   clearSearch — 清掉篇内命中高亮
     *   searchBusy — 篇内搜索在飞
     *   exitQuery — 退出查询结果面
     *   runQuery — 跨讲统一查询（query.unified）
     *   loadMoreQuery — 查询结果截断时的加载更多
     *   applyResultFace — 查询结果占侧栏的面切换
     *   openUnifiedRow — 查询结果行分派（跳块/开讲/展开/详情）
     *   switchSideView — 切侧栏视图
     *   pickTab — 切侧栏页签
     *   toggleLecturePop — 开合本讲下拉
     *   updatePopFilter — 更新下拉自己的筛选
     *   jumpFromLecturePop — 从下拉跳回正文
     *   gotoSearchHit — 定位第 i 处命中
     *   searchBarKeyNav — 命中条的键盘导航
     *   groupKeyNav — 组内方向键循环（页签/视图行共用）
     *   recognize — 目录识别（recognizeFolder）
     *   chapters — 索引章表（导航侧读）
     *   tocGroups — 讲内目录分组
     *   activeEntry — 活动讲次的索引条目 */

    const PANEL_NAVIGATION_KEYS = [
      'querySeqRef',
      'scrollRef',
      'goLevel',
      'openDigestTab',
      'showLectureDigest',
      'backToLectureText',
      'view',
      'backToCatalog',
      'searchInLecture',
      'clearSearch',
      'searchBusy',
      'exitQuery',
      'runQuery',
      'loadMoreQuery',
      'applyResultFace',
      'openUnifiedRow',
      'switchSideView',
      'pickTab',
      'toggleLecturePop',
      'updatePopFilter',
      'jumpFromLecturePop',
      'gotoSearchHit',
      'searchBarKeyNav',
      'groupKeyNav',
      'recognize',
      'chapters',
      'tocGroups',
      'activeEntry',
    ];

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
        openLecture,
        panelEventRef,
        paneRef,
        patchActive,
        patchDoc,
        pushToast,
        queryOn,
        queryResult,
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
        setQueryDetail,
        setQueryMeta,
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

      /* 目录层级归活动页签所有（UX-11）：写层级 = 改活动页签记录里的 navLevel + 同步活动镜像 +
       * 写 LS.level 兜底值。全局镜像不再是唯一真相源，切页签时由 activateDoc 按记录恢复。 */
      const goLevel = useCallback(
        (level) => {
          const next = level === 'lecture' ? 'lecture' : 'book';
          const activeId = docActiveRef.current;
          if (activeId) patchDoc(activeId, { navLevel: next });
          setNavLevel(next);
          writeLS(LS.level, next);
        },
        [docActiveRef, patchDoc, setNavLevel],
      );

      /* 题目汇总页：正文区的一个页签，已经开着就切过去，不重复建。
       * 进来就停在汇总目录这一层（与讲次页 drill 到讲内目录同口径），
       * 从总目录档再点入口也回到汇总目录，不停在上一层。 */
      const openDigestTab = useCallback(() => {
        const open = docTabsRef.current.find((item) => item.kind === 'digest');
        if (open) {
          /* 再点入口回到汇总目录这一层：层级记在汇总页签自己身上（UX-11），不动讲次页签 */
          patchDoc(open.id, { navLevel: 'lecture' });
          activateDoc(open.id);
          setNavLevel('lecture');
          writeLS(LS.level, 'lecture');
          return;
        }
        docSeqRef.current += 1;
        const id = 'doc' + docSeqRef.current;
        /* 汇总页签自己记层级：进来停在汇总目录这一层（与讲次页 drill 到讲内目录同口径）。
         * 入口不再先 goLevel 动上一个讲次页签的层级——层级只属于活动页签（UX-11）。 */
        docTabsRef.current = docTabsRef.current.concat([
          { id, kind: 'digest', title: '题目汇总页', ready: true, navLevel: 'lecture' },
        ]);
        setDocTabs(docTabsRef.current);
        docActiveRef.current = id;
        setDocActive(id);
        setTab(TAB_DIGEST);
        setNavLevel('lecture');
        writeLS(LS.level, 'lecture');
      }, [activateDoc, setDocTabs, docActiveRef, setDocActive, setTab, setNavLevel, patchDoc]);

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

      /* 页签写盘：开过哪些讲、哪个是活动页签。用户把页签全关了也照实记下来，下次不再恢复。
       * 映射只认 digest 与 lecture 两类（§4.3 LS 键表零新增）：集合页签留在内存，
       * 写进来就会被当成讲次页签，刷新后按讲次恢复出一个空页签。活动下标也要按过滤后的清单算，
       * 否则集合页签占着第 2 位时，讲次页签会被记成 activity=2 而恢复错位。 */
      useEffect(() => {
        const savable = savableDocTabs(docTabs);
        if (!savable.length) {
          if (docHadTabsRef.current) writeLS(LS.docTabs, JSON.stringify({ active: 0, tabs: [] }));
          return;
        }
        docHadTabsRef.current = true;
        const active = savable.findIndex((item) => item.id === docActive);
        try {
          writeLS(
            LS.docTabs,
            JSON.stringify({
              active: active < 0 ? 0 : active,
              tabs: savable.map((item) => ({
                kind: item.kind === 'digest' ? 'digest' : 'lecture',
                key: item.key || '',
                view: item.view === 'summary' ? 'summary' : 'reader',
                /* 每页签的目录层级随页签落盘：重开面板恢复多页签时各回各的层（UX-11）。
                 * 旧记录没有该字段，读侧回落 book，不新增 LS 键。 */
                level: item.navLevel === 'lecture' ? 'lecture' : 'book',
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

      /* 汇总页的「返回总目录」只在页内回书面级层级，与讲次页的「返回总目录」同口径——
       * 只改 navLevel，侧栏换总目录，正文区与活动页签都不动（不激活最近一讲的正文页签，
       * 否则用户点一次就离开了汇总页）。 */
      const backToCatalog = useCallback(() => {
        goLevel('book');
      }, [goLevel]);

      /* 篇内搜索：命中在 iframe 内高亮，命中块清单由正文回包（hits[].count/snippets）。
       * 关键词来自「阅读」组自己的输入框（findText），与侧栏「查询」那个跨讲检索框分开。
       * total 是命中块数，不是「处」：两样分开报。空查询要真的把正文高亮拆掉。
       *
       * UX-6（用户实测：连点「查询本篇」每次弹一条 Toast 停不下来；空框点击也每次弹
       * 「已清除本篇搜索高亮」；同词重复查还会把阅读位置反复拽回第一处命中）：
       *   ① 空查询只有在真有高亮/命中时才发清除并提示一次，否则静默 no-op；
       *   ② 同词且结果仍有效时整体短路——不请求、不重置序号、不重新跳、不弹；
       *   ③ 只有词变了才重查；请求在飞时再来点击直接丢弃（连点/连按回车只放一次）；
       *   ④ 按钮据此进入 disabled/busy 态（searchBusy 由 composition 消费）。 */
      const searchDoneRef = useRef({ text: '', hits: [] });
      const searchBusyRef = useRef(false);
      const [searchBusy, setSearchBusy] = useState(false);
      const searchInLecture = useCallback(async () => {
        const bridge = bridgeRef.current;
        /* 正文没声明 search 能力时按钮已置灰，这里再挡一次——回车与旧的入口都走这条路，
         * 免得用户看不到按钮状态时又吃一条「没有回包」的超时错。 */
        if (!hasCapability('search')) {
          pushToast('本篇搜索不可用：当前正文没有声明 search 能力', 'error');
          return;
        }
        if (searchBusyRef.current) return;
        const text = findText.trim();
        const done = searchDoneRef.current;
        const docId = docActiveRef.current;
        if (!text) {
          /* 没有在屏高亮就直接当没点：不发请求、不弹提示 */
          const hasHighlight = !!(searchHits && searchHits.length) || !!(done && done.hits && done.hits.length);
          if (!hasHighlight) return;
          searchBusyRef.current = true;
          setSearchBusy(true);
          try {
            await bridge.request('search', { query: '', limit: 1 }, 2000);
          } finally {
            searchBusyRef.current = false;
            setSearchBusy(false);
          }
          searchDoneRef.current = { docId: '', text: '', hits: [] };
          setSearchHits([]);
          setSearchIndex(0);
          pushToast('已清除本篇搜索高亮', 'info');
          return;
        }
        /* 同词重复点：仅当仍是同一页签、同一份命中结果还在屏上才短路（不重查、不重置 index、
         * 不把位置拽回第一处）。S-05：activateDoc 切页签会清空 searchHits 并给旧页签发清高亮，
         * 所以 done 必须绑定 docId 且命中数组仍就是当前 searchHits——否则切到别的讲或切回本讲
         * 都会被早退成静默 no-op。 */
        if (done.docId === docId && done.text === text && done.hits.length && searchHits === done.hits) return;
        searchBusyRef.current = true;
        setSearchBusy(true);
        let res = null;
        try {
          res = await bridge.request('search', { query: text, limit: 200 }, 4000);
        } finally {
          searchBusyRef.current = false;
          setSearchBusy(false);
        }
        if (!res) {
          pushToast('本篇搜索没有回包，先在左侧讲次里打开一讲', 'error');
          return;
        }
        if (res.ok === false) {
          pushToast('本篇搜索失败：' + (res.error || '正文返回 ok:false'), 'error');
          return;
        }
        const hits = Array.isArray(res.hits) ? res.hits : [];
        const blockCount = hits.length;
        const spotCount = hits.reduce((sum, hit) => sum + (Number(hit && hit.count) || 0), 0);
        searchDoneRef.current = { docId, text, hits };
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
      }, [findText, jumpToBlock, patchActive, hasCapability, pushToast, searchHits]);

      /* 清除命中：正文拆高亮，面板两份状态一起清（B7）。这是显式动作（导航条上的「清除」），
       * 所以保留一次确认提示；没有命中时同样静默。 */
      const clearSearch = useCallback(async () => {
        if (!searchHits.length && !searchDoneRef.current.hits.length) return;
        await bridgeRef.current.request('search', { query: '', limit: 1 }, 2000);
        searchDoneRef.current = { docId: '', text: '', hits: [] };
        setSearchHits([]);
        setSearchIndex(0);
        pushToast('已清除本篇搜索高亮', 'info');
      }, [searchHits]);

      /* 查询是临时态。视图按钮、页签按钮与「×」共用这一个退出动作，
       * 免得三条入口语义不一致（点视图/页签要真的离开查询面）。 */
      /* NX-05：结果面多了两块临时内容——AI 徽章/标题（queryMeta）与行详情（queryDetail：
       * 已删事件快照、标签目标列表）。它们都跟着查询态一起清，关闭叉回原视图时不留残影。 */
      const exitQuery = useCallback(() => {
        setQueryOn(false);
        setQueryResult(null);
        setQueryMeta(EMPTY_QUERY_META);
        setQueryDetail(null);
      }, []);

      /* 统一查询（§2.3）：结果铺在侧栏目录的位置（不换页签、不占正文），导航头给「查询」+ 关闭叉。
       * 与 loadExamples 同口径的序号守卫——连续两次查询只让最新那次落渲染。 */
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
        setQueryDetail(null);
        setQueryMeta({ title: '查询：' + text, origin: 'user', source: { text } });
        try {
          const result = await api.call('queryUnified', text, undefined, QUERY_PAGE);
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult(result || null);
        } catch (err) {
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult({ error: errText(err) });
        } finally {
          if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
        }
      }, [queryText, exitQuery]);

      /* 「加载更多」：query.unified 没有 offset 入参（§2.3），续取只能把 limit 放大再取一次，
       * 上限 500（§2.3 limit 上界）。回包的 nextOffset 是「已交付行数」的信息性口径，面板不按它续取
       * （D158 O2：offset 续取登记残留，加 offset 属 §2.3 契约变更）。已到上限或没截断就不再发请求。 */
      const loadMoreQuery = useCallback(async () => {
        const text = queryText.trim();
        const shown = Number(queryResult && queryResult.total) || 0;
        const limit = Math.min(QUERY_PAGE_MAX, Math.max(QUERY_PAGE, shown) + QUERY_PAGE);
        if (!text || limit <= Math.max(QUERY_PAGE, shown)) return;
        const seq = querySeqRef.current.next();
        setQueryBusy(true);
        try {
          const result = await api.call('queryUnified', text, undefined, limit);
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult(result || null);
        } catch (err) {
          if (!querySeqRef.current.isLatest(seq)) return;
          setQueryResult({ error: errText(err) });
        } finally {
          if (querySeqRef.current.isLatest(seq)) setQueryBusy(false);
        }
      }, [queryText, queryResult]);

      /* 行详情：已删条目的时间线行只读展示事件快照（timeline.get 按 entryId 取），不跳正文——
       * 那条题可能已经不在了（§5.2 NX-05 四）。 */
      const openEventDetail = useCallback(
        async (entryId) => {
          if (!entryId) return;
          try {
            const detail = await api.call('timelineGet', undefined, entryId, 'remove');
            const event = detail && detail.event ? detail.event : null;
            if (!event) {
              pushToast('这条事件的详情已经查不到了', 'error');
              return;
            }
            setQueryDetail({ kind: 'event', event });
          } catch (err) {
            pushToast('事件详情读取失败：' + errText(err), 'error');
          }
        },
        [pushToast],
      );

      /* 标签行展开：行内只有 targetCount，targets 由 query.tags 另取（§3.3）。
       * tags 的管理能力还没落地时宿主回 capability-unsupported，这里按失败提示，不编造目标。 */
      const expandTagTargets = useCallback(
        async (name) => {
          if (!name) return;
          try {
            const page = await api.call('queryTags', name, undefined, 0, QUERY_PAGE);
            const items = (page && Array.isArray(page.items) ? page.items : []).map((item) => ({
              lecture: (item && item.lecture) || '',
              blockId: (item && item.blockId) || '',
              label: (item && (item.label || item.blockId)) || '',
              breadcrumb: unifiedBreadcrumbOf(item),
            }));
            setQueryDetail({ kind: 'tag', name, items });
          } catch (err) {
            pushToast('标签目标暂不可用：' + errText(err), 'error');
          }
        },
        [pushToast],
      );

      /* 结果行点击（需求⑥的行形态表）：跳块 / 开讲次并 drill 到讲内目录 / 展开标签 / 开事件详情。 */
      const openUnifiedRow = useCallback(
        (action) => {
          if (!action) return;
          if (action.kind === 'jump') {
            setQueryDetail(null);
            openAndJump(action.lecture, action.blockId, action.anchor);
          } else if (action.kind === 'lecture') {
            const entry = (lectures || []).find((item) => item.key === action.lecture);
            if (!entry) return;
            setQueryDetail(null);
            openLecture(entry, false);
            goLevel('lecture');
          } else if (action.kind === 'event') {
            openEventDetail(action.entryId);
          } else if (action.kind === 'tag') {
            expandTagTargets(action.name);
          }
        },
        [expandTagTargets, openEventDetail, openLecture, lectures],
      );

      /* ui.result（§2.5）：AI 推一份 nxRow 列表进同一个结果面。origin:'ai' 时导航头挂 AI 徽章；
       * 关闭叉沿用 exitQuery 回原视图；结果面不落 LS（刷新即清）；rows 超 200 拒。
       * 先把在飞查询的序号推进一格：AI 结果后到时，早先发出的用户查询即使晚回也不覆盖它。 */
      const applyResultFace = useCallback((payload) => {
        const args = payload || {};
        const rows = Array.isArray(args.rows) ? args.rows : [];
        const title = typeof args.title === 'string' ? args.title.trim() : '';
        if (!title) throw new OperationError('bad-request', 'ui.result requires a title');
        if (rows.length > QUERY_PAGE)
          throw new OperationError('quota-exceeded', `ui.result rows must not exceed ${QUERY_PAGE}`, {
            rows: rows.length,
            limit: QUERY_PAGE,
          });
        const origin = args.origin === 'user' ? 'user' : 'ai';
        const groups = unifiedGroupsOfRows(rows);
        querySeqRef.current.next();
        setQueryOn(true);
        setQueryBusy(false);
        setQueryDetail(null);
        setQueryMeta({ title, origin, source: args.source || null });
        setQueryResult({
          text: title,
          groups,
          total: rows.length,
          truncated: false,
          origin,
          stats: { branches: groups.map((group) => ({ type: group.type, count: group.items.length })) },
        });
        return { shown: true, count: rows.length };
      }, []);

      /* 查询是临时态：点视图即退出（与「×」同语义）；落盘只写白名单内的值，
       * 读侧用同一个 isSideView。UX-7 删掉侧栏「搜索」视图后，isSideView 本身就能挡掉那个 id
       * （盘上旧值 'search' 在初始化时已回落 'toc'），这里不再需要按命中数单独设卫。 */
      const switchSideView = useCallback(
        (next) => {
          if (!isSideView(next)) return;
          exitQuery();
          setSideView(next);
          writeLS(LS.sideView, next);
        },
        [exitQuery],
      );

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
       * 不回写 LS——下拉是浏览动作，写进 example-filter/wrongbook-filter 会让切页签后的列表只剩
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
       * panel-event 上报（task-18），这里只在弹层打开期间装回调和卸载时清掉。
       * 外部点击走 bindOutsideDismiss 这一条统一路径（UX-5）：pointerdown 捕获、composedPath 判内外、
       * 多弹层互斥、Esc 收最上层；本处不再自己挂 mousedown，免得两套判定各关一半。 */
      useEffect(() => {
        if (!lecturePop) return undefined;
        const onPanelEvent = (payload) => {
          const name = payload && payload.name;
          if (name === 'pointerdown' || name === 'escape') setLecturePop(null);
        };
        panel.panelEventRef = panelEventRef;
        panelEventRef.current = onPanelEvent;
        const unbind = bindOutsideDismiss({
          /* 触发器所在的 .mlp-lecp 与弹层 .mlp-lecpop 都算「里面」：点触发器交给按钮自己的 toggle，
           * 免得先关后开闪一下 */
          within: ['.mlp-lecp', '.mlp-lecpop'],
          onClose: () => setLecturePop(null),
        });
        return () => {
          panelEventRef.current = null;
          unbind();
        };
      }, [lecturePop, panelEventRef]);

      /* 搜索命中：上一处 / 下一处；导航后由正文自己把视野带到命中处。
       * UX-7：侧栏命中列表删掉后，这里不再去找 .mlp-hitrow 行搬焦点（那行已不存在），
       * 命中位置只由命中条的计数（第 N 处）与正文高亮表示。 */
      const gotoSearchHit = useCallback(
        (index) => {
          if (!searchHits.length) return;
          const next = Math.max(0, Math.min(searchHits.length - 1, index));
          setSearchIndex(next);
          const hit = searchHits[next];
          if (!hit) return;
          if (hit.anchor) patchActive({ anchor: hit.anchor });
          jumpToBlock(hit.blockId, hit.anchor);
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
          /* D-27：输入框非空＝用户指定的 LS 覆盖来源；留空＝交 host 回退 config。
           * host 对空目录与 config 目录都回 directory-not-found，要按输入与 report.dir 区分
           *「未配置」与「配置目录无效」，再写进同一份带 source/effectiveDir 的报告。 */
          const override = String(folder || '').trim();
          const source = override
            ? 'ls'
            : report && report.error === 'directory-not-found' && !(report.dir && String(report.dir).trim())
              ? 'none'
              : 'config';
          const stamped = report ? recognitionWithSource(report, source, report.dir || override) : null;
          setRecognition(stamped);
          if (!report) {
            pushToast('识别失败：Host 没有返回报告', 'error');
            return;
          }
          if (report.error) {
            pushToast(recognitionFailureToastOf(stamped, folder), 'error');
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
       * 兜底组排末尾——按白名单过滤会让这些讲在总目录里整讲消失，而例题/查询/进度视图
       * 仍能打开它，用户看到的是「这讲丢了」。 */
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
      Object.assign(
        panel,
        panelKeys('usePanelNavigation', PANEL_NAVIGATION_KEYS, {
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
          searchBusy,
          exitQuery,
          runQuery,
          loadMoreQuery,
          applyResultFace,
          openUnifiedRow,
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
        }),
      );
    }

    /* ── TK-21：组合层 = 五个域壳 + 面板级接缝 ───────────────────────────────────
     * 本片只留三件事：① usePanelComposition 把面板对象分发给五个壳（壳在 panel/142-146 源片里，
     * 各自持有本域的 props 计算与渲染体）；② 面板级的两处 hook（正文帧 ref 缓存、弹层外部点击 effect）；
     * ③ 面板对象字面量与键契约文档。各域的渲染体不再回卷到本片，改一处不用读一千八百行。
     * 壳与壳之间不互读状态：每个壳只按自己的 PANEL_*_PROPS 清单从 panel 取键（见 141-panel-shell-shared.js）。 */

    /* ── 面板状态契约（TK-22）──────────────────────────────────────────
     * 运行时键集合基线 292 = 字面量 161（本片 const panel）+ 六个 hook 追加 144（各自导出的
     * PANEL_*_KEYS 清单）+ 1 处直接赋值 stateReportRef − 14 处重写（字面量与 hook 同名的 14 键）。
     * （卡片口径写 291：其「143 追加」把 digestFrameRefOf 漏算了——它在 assign 块里是
     * `digestFrameRefOf: (id) => …` 的 key: value 行，不按简写行统计；当前树实测 292，以树为准。）
     * 归属标记：〔字〕本片字面量；〔读〕usePanelReader；〔汇〕usePanelDigest；〔集〕usePanelCollections；
     *          〔学〕usePanelLearning；〔航〕usePanelNavigation；〔A〕usePanelAiOperations；〔直〕直接赋值。
     * 执行层：tests/client/tk022-panel-key-contract.test.mjs 用 Object.keys(panel).sort() 与
     * 「字面量 + 六份清单」合并总表逐项相等来挡字段错位（只比长度挡不住）；六个 hook 的
     * Object.assign(panel, panelKeys(…)) 在运行时先自检清单与实参对象键集合相等（141-panel-shell-shared.js）。
     *
     * 字面量 161 键（归属〔字〕，语义逐键写在下面；带「写」的是同名状态的 setter）：
     *   lectures            讲次索引（host listLectures 回传，含 title/outputFile/blockCount）
     *   setLectures         写 lectures
     *   indexChapters       索引里的章表（总目录章分组由它驱动）
     *   setIndexChapters    写 indexChapters
     *   recognition         目录识别报告（lectures/ignored/chapters/error）
     *   setRecognition      写 recognition
     *   loadError           讲次索引加载失败文案（总目录空态用）
     *   setLoadError        写 loadError
     *   activeKey           当前讲次键（LS 持久化）
     *   setActiveKey        写 activeKey
     *   tab                 侧栏页签：toc / examples / digest / wrongbook
     *   setTab              写 tab
     *   pack                正文风格：lecture-paper / host（LS 持久化）
     *   setPack             写 pack
     *   theme               正文明暗：light / dark（初始化即 resolveTheme 归一）
     *   setTheme            写 theme
     *   queryText           侧栏跨讲检索框的关键词
     *   setQueryText        写 queryText
     *   findText            篇内搜索框的关键词（只在「阅读」组用）
     *   setFindText         写 findText
     *   queryOn             跨讲查询结果是否占着侧栏
     *   setQueryOn          写 queryOn
     *   queryResult         query.unified 的结果面（树 + 统计）
     *   setQueryResult      写 queryResult
     *   queryBusy           查询在飞的忙态（按钮置灰 + 结果面「查询中…」）
     *   setQueryBusy        写 queryBusy
     *   queryMeta           导航头的查询标题与来源（origin:'ai' 挂 AI 徽章）
     *   setQueryMeta        写 queryMeta
     *   queryDetail         结果面的行详情（已删事件快照、标签目标）
     *   setQueryDetail      写 queryDetail
     *   examples            例题条目列表
     *   setExamples         写 examples
     *   wrongbook           错题概览（summary：计数与到期数）
     *   setWrongbook        写 wrongbook
     *   folder              讲义原始文件夹（识别入口的覆盖值，LS 持久化）
     *   setFolder           写 folder
     *   toasts              Toast 队列（success/info 自动消除，error 手动关）
     *   pushToast           入队一条 Toast
     *   dismissToast        关掉一条 Toast
     *   sidebarOpen         侧栏是否展开（LS 持久化，全屏时也要同步宿主侧栏）
     *   fullscreen          面板内全屏标记（LS 持久化）
     *   bars                四条工具栏的折叠标记（query/tabs/reader/status，LS 持久化）
     *   toggleSidebar       开合侧栏（并通知宿主 layout）
     *   toggleFullscreen    切全屏（并同步宿主侧栏）
     *   toggleBar           折叠/展开一条工具栏
     *   isBarCollapsed      某条工具栏是否收起（全屏时四条一律收起）
     *   setFullscreen       直接写全屏态（Esc 退出路径）
     *   navLevel            侧栏目录层级：book（总目录）/ lecture（讲内目录）
     *   setNavLevel         写 navLevel
     *   tocItems            讲内目录条目（正文单文件自带的 .mlp-sidebar）
     *   setTocItems         写 tocItems
     *   tocReady            讲内目录是否就绪
     *   setTocReady         写 tocReady
     *   katexCss            讲内目录公式用的 KaTeX 样式串（卸载即移除）
     *   setKatexCss         写 katexCss
     *   showExamples        讲内目录是否显示例题行（LS 持久化）
     *   setShowExamples     写 showExamples
     *   digestFilter        汇总筛选（scope/lecture/difficulty，JSON 持久化）
     *   updateDigestFilter  更新汇总筛选（持久化写入与状态同点）
     *   digestBook          全书汇总实例的文档条目
     *   setDigestBook       写 digestBook
     *   digestBookSrc       全书汇总的 srcdoc
     *   setDigestBookSrc    写 digestBookSrc
     *   digestBookBusy      全书汇总的分片进度
     *   setDigestBookBusy   写 digestBookBusy
     *   digestBookError     全书汇总的失败文案
     *   setDigestBookError  写 digestBookError
     *   digestBookShownMs   全书汇总的首屏耗时（ms）
     *   setDigestBookShownMs 写 digestBookShownMs
     *   digestBookToc       全书汇总的目录组
     *   setDigestBookToc    写 digestBookToc
     *   digestLec           讲次级汇总实例表：key → { entry, src, busy, error, shownMs, toc }
     *   setDigestLec        写 digestLec
     *   exampleFilter       例题筛选（讲次/难度，JSON 持久化）
     *   updateExampleFilter 更新例题筛选
     *   examplesLoading     例题列表加载中
     *   setExamplesLoading  写 examplesLoading
     *   exampleLimit        例题列表已铺的行数（「加载更多」往上加）
     *   setExampleLimit     写 exampleLimit
     *   wrongbookIds        已收录错题的 id 集合（例题行上标「已收录」）
     *   setWrongbookIds     写 wrongbookIds
     *   searchHits          篇内搜索命中块清单
     *   setSearchHits       写 searchHits
     *   searchIndex         篇内搜索当前第几处命中
     *   setSearchIndex      写 searchIndex
     *   sideView            侧栏视图：toc/bookmarks/marks/progress/recognition（LS 持久化，非法值回落 toc）
     *   setSideView         写 sideView
     *   bookmarkEntries     书签条目列表
     *   setBookmarkEntries  写 bookmarkEntries
     *   bookmarkError       书签列表失败文案
     *   setBookmarkError    写 bookmarkError
     *   bookmarkLoading     书签列表加载中
     *   setBookmarkLoading  写 bookmarkLoading
     *   bookmarkFilter      书签筛选（讲次 + 关键字）
     *   setBookmarkFilter   写 bookmarkFilter
     *   markEntries         标记条目列表
     *   setMarkEntries      写 markEntries
     *   markError           标记列表失败文案
     *   setMarkError        写 markError
     *   markLoading         标记列表加载中
     *   setMarkLoading      写 markLoading
     *   markFilter          标记筛选（讲次 + 颜色 + 关键字）
     *   setMarkFilter       写 markFilter
     *   progressData        进度与续读数据
     *   setProgressData     写 progressData
     *   progressError       进度读盘失败文案
     *   setProgressError    写 progressError
     *   recogBusy           目录识别在飞
     *   setRecogBusy        写 recogBusy
     *   wrongbookEntries    错题完整条目（列表要 mastered/note）
     *   setWrongbookEntries 写 wrongbookEntries
     *   wrongbookEntriesError 错题条目读盘失败文案
     *   setWrongbookEntriesError 写 wrongbookEntriesError
     *   wrongbookFilter     错题筛选（讲次/难度/掌握态，JSON 持久化）
     *   updateWrongbookFilter 更新错题筛选
     *   bookmarkDraft       书签备注弹层的草稿 { id?, lecture, blockId, anchor, title, note }
     *   setBookmarkDraft    写 bookmarkDraft（null 即关弹层）
     *   bookmarkSaving      书签保存中（按钮置灰）
     *   setBookmarkSaving   写 bookmarkSaving
     *   noteEdit            行内改备注的编辑态 { kind, id, value }
     *   setNoteEdit         写 noteEdit
     *   redoItem            错题重做遮罩的当前条目 { entry }
     *   setRedoItem         写 redoItem
     *   lecturePop          本讲下拉的打开态：null / examples / wrongbook / marks
     *   setLecturePop       写 lecturePop
     *   popFilter           本讲下拉自己的筛选（与页签列表的持久筛选互不写）
     *   setPopFilter        写 popFilter
     *   dueAll              到期队列是否放开全量（默认铺 30 道）
     *   setDueAll           写 dueAll
     *   tocCacheRef         讲内目录缓存：讲 key → 已抽好的目录（第二次进入零 RPC、零解析）
     *   docTabs             正文页签表（讲次 / 汇总 / 集合，LS 持久化）
     *   setDocTabs          写 docTabs
     *   docActive           活动页签 id
     *   setDocActive        写 docActive
     *   bridgeRef           活动正文帧的桥（jump/search/select 等消息的发送点）
     *   frameMapRef         页签 id → iframe 节点（桥按节点取窗口）
     *   bridgesRef          iframe 节点 → 桥的登记表（主题/风格同步逐桥发）
     *   handlersRef         桥收包的处理表（按消息类型分派）
     *   docTabsRef          渲染期可见的页签表引用（effect/回调读最新值）
     *   docActiveRef        渲染期可见的活动页签引用
     *   docSeqRef           页签开/关序号（晚到的取件回包按序号丢弃）
     *   docHadTabsRef       是否开过页签（首帧恢复与空态判据）
     *   selCleanupRef       选区清理句柄
     *   posRef              当前正文位置（blockId/anchor/scrollRatio）
     *   docPosRef           页签 id → 各自的位置记录（切页签往返不串）
     *   selRef              当前选区（blockId/quote/prefix/suffix）
     *   activeDoc           活动页签对象（kind/url/title/ready…）
     *   ready               活动正文是否就绪
     *   blocks              活动正文的块清单
     *   activeAnchor        活动正文当前锚点
     *   capabilities        活动正文声明的能力清单（search/select/mark…）
     *   bridgeFor           按页签 id 取桥
     *   activeFrame         活动正文帧节点
     *   progressStatus      进度写盘状态（失败时状态栏补一句）
     *   setProgressSaveFailed 记进度写盘失败
     *   patchDoc            按 id 局部改一个页签
     *   patchActive         局部改活动页签
     *   activateDoc         切活动页签（并按讲恢复目录/位置）
     *   closeDoc            关页签（撤销 Blob URL、清缓存与桥）
     *   api                 宿主 remote 投影（listLectures/readLectureFile/query…）
     *   hostLayout          宿主布局服务（取不到时只做面板内全屏）
     *   stateReportRef      面板状态上报函数（usePanelAiOperations 的 reportState 直接赋值，不经 Object.assign）
     *   以上 161 键与六个 hook 的追加键合并后正好 292（见 tests/client/tk022-panel-key-contract.test.mjs）。 */

    function usePanelComposition(panel) {
      const { fullscreen, katexCss, onFrameLoad, frameMapRef, sidebarOpen, toggleSidebar, bookmarkDraft, redoItem } =
        panel;

      /* UX-4：正文帧的 ref 与 onLoad 按 docId 缓存成稳定引用——每次渲染新建函数会让 React 把
       * 回调 ref 先当 null 卸下再挂回（frameMapRef 每帧删一次再写一次），ReaderFrame 的 memo
       * 永不命中，页签切换要把每层正文都重渲染一遍。引用稳定后切页签只剩显示/隐藏。
       * 缓存按面板实例存在（useRef），以 props 传给正文壳：壳里不调 hook，才能被测试夹具当纯函数渲染。 */
      const frameRefCacheRef = useRef(new Map());
      const frameLoadCacheRef = useRef(new Map());
      function frameRefFor(docId) {
        let fn = frameRefCacheRef.current.get(docId);
        if (!fn) {
          fn = (node) => {
            if (node) frameMapRef.current.set(docId, node);
            else frameMapRef.current.delete(docId);
          };
          frameRefCacheRef.current.set(docId, fn);
        }
        return fn;
      }
      function frameLoadFor(docId) {
        let fn = frameLoadCacheRef.current.get(docId);
        if (!fn) {
          fn = () => onFrameLoad(docId);
          frameLoadCacheRef.current.set(docId, fn);
        }
        return fn;
      }

      /* 三个模态弹层的外部点击收起（UX-5）。宿主 Modal 本来就会在点遮罩时回调 onClose，
       * 回退自绘层此前没有这条路径——「有 primitives」与「没有 primitives」两种环境的关闭行为
       * 因此不一致，用户点遮罩没反应。这里按同一口径补上，边界用弹层自己的卡片：
       * 书签与集合列表的卡片选择器是 .mlp-pop（它们本身就是卡片），重做遮罩是 .mlp-veil-card。
       * 只在自绘层真的在屏上时登记（宿主 Modal 在屏时由宿主自己处理，避免把卡内点击误判成外部）。
       * 依赖只用三个布尔的开关态：输入框每敲一个字都会换 bookmarkDraft 对象，按对象做依赖会把
       * 监听拆了又装。 */
      const drawnModalOpen = !hostComp('Modal');
      const bookmarkOpen = !!bookmarkDraft;
      const collectionOpen = !!panel.collectionModal;
      const redoOpen = !!redoItem;
      useEffect(() => {
        if (!drawnModalOpen) return undefined;
        if (bookmarkOpen)
          return bindOutsideDismiss({ within: ['.mlp-pop'], onClose: () => panel.setBookmarkDraft(null) });
        if (collectionOpen)
          return bindOutsideDismiss({ within: ['.mlp-pop'], onClose: () => panel.closeCollectionModal() });
        if (redoOpen) return bindOutsideDismiss({ within: ['.mlp-veil-card'], onClose: () => panel.setRedoItem(null) });
        return undefined;
      }, [drawnModalOpen, bookmarkOpen, collectionOpen, redoOpen]);

      return h(
        'div',
        {
          className: 'mlp-root',
          'data-sidebar': sidebarOpen ? 'open' : 'closed',
          'data-fullscreen': fullscreen ? 'true' : 'false',
        },
        /* 讲内目录里的公式用单文件自带的 KaTeX 样式渲染，卸载面板即移除 */
        katexCss ? h('style', { key: 'katex-css', dangerouslySetInnerHTML: { __html: katexCss } }) : null,
        h(PanelSidebar, { panel }),
        h(
          'section',
          { className: 'mlp-reader', 'aria-label': '正文' },
          h(PanelToolbar, { panel }),
          h(PanelContent, { panel, frameRefFor, frameLoadFor }),
          h(PanelStatusBar, { panel }),
        ),
        /* 弹层：Toast / 书签备注与错题重做与已保存集合（挂在面板根上，全屏时也不被裁掉） */
        h(PanelModals, { panel }),
      );
    }

    function panelOperationHandlers(panelRef) {
      const panel = () => panelRef.current;
      const lectureEntry = (key) => {
        const entry = (panel().lectures || []).find((item) => item.key === key);
        if (!entry) throw new OperationError('not-found', `lecture ${key} not in index`, { lecture: key });
        return entry;
      };
      const tabsViewOf = (list) =>
        (list || []).map((doc) => ({
          kind: doc.kind,
          key: doc.key || '',
          view: doc.view === 'summary' ? 'digest' : 'text',
        }));
      const openTabs = () => tabsViewOf(panel().docTabsRef.current);
      const requireCapability = (name) => {
        if (!panel().hasCapability(name))
          throw new OperationError('capability-unsupported', `current frame lacks ${name}`, { capability: name });
      };
      return {
        'nav.tab': ({ action, target, key, view }) => {
          const p = panel();
          const before = p.docActiveRef.current;
          const beforeIds = p.docTabsRef.current.map((doc) => doc.id).join('\u0000');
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
          /* D-29 / S-42：回执取「操作完成后的本地页签」，changed 同时覆盖 activeKey 与页签集合变化
           * （关闭非活动页签也算改变）。closeDoc 已同步写 docTabsRef，故此处不再读旧快照。 */
          const afterIds = p.docTabsRef.current.map((doc) => doc.id).join('\u0000');
          const changed = before !== p.docActiveRef.current || beforeIds !== afterIds;
          return {
            activeKey: p.docActiveRef.current,
            openTabs: openTabs(),
            changed,
          };
        },
        'nav.jump': async ({ lecture, blockId, anchor, ratio }) => {
          const p = panel();
          const entry = lectureEntry(lecture);
          /* D-29：多目标同时给出时按 blockId > anchor > ratio 取最高优先级，只执行一个动作。 */
          const blockTarget = typeof blockId === 'string' ? blockId : '';
          const anchorTarget = typeof anchor === 'string' ? anchor : '';
          const hasRatio = ratio !== undefined && ratio !== null;
          const mode = blockTarget ? 'block' : anchorTarget ? 'anchor' : hasRatio ? 'ratio' : '';
          const wantBlock = mode === 'block' ? blockTarget : '';
          const wantAnchor = mode === 'anchor' ? anchorTarget : '';
          if (!mode) {
            /* schema anyOf 已要求三选一；直接调 handler 时也不假报成功。 */
            return { found: false, pending: false, applied: false, blockId: '', lecture, tabOpened: false };
          }
          const value = hasRatio ? Math.max(0, Math.min(1, Number(ratio))) : 0;
          let doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture) || null;
          const wasOpen = !!doc;
          const wasActive = p.docActiveRef.current === (doc && doc.id);
          const wasReadyActive = !!(doc && doc.ready && wasActive && doc.view !== 'summary');
          if (!doc) {
            p.openLecture(
              entry,
              false,
              mode === 'ratio' ? { ratio: value } : { blockId: wantBlock, anchor: wantAnchor },
            );
            doc = p.docTabsRef.current.find((item) => item.kind === 'lecture' && item.key === lecture) || null;
          } else {
            p.activateDoc(doc.id);
            if (doc.view === 'summary') p.patchDoc(doc.id, { view: 'reader' });
          }
          const base = {
            blockId: mode === 'block' ? wantBlock : '',
            lecture,
            tabOpened: !wasOpen,
          };
          if (!wasReadyActive) {
            /* 新开/隐藏/未就绪/停在汇总面的页签：排队到 ready 且可见后由 settlePending 执行。
             * 当次明确回报 pending:true（绝不把排队当成功）。新开页签的 pending 已随 record 写入；
             * 已有页签这里补上/刷新 pending。 */
            if (wasOpen && doc) {
              const pending =
                mode === 'ratio' ? { ratio: value, mode: 'ratio' } : { blockId: wantBlock, anchor: wantAnchor };
              p.patchDoc(doc.id, { pending });
            }
            return { ...base, found: false, pending: true, applied: false };
          }
          /* 已就绪且就是活动正文页：即时执行并按桥的真实回执定 found，绝不只看 doc.ready。 */
          if (mode === 'ratio') {
            const reply = await p.bridgeFor(doc.id).request('frame', { action: 'scroll', scrollRatio: value }, 3000);
            const applied = !!(reply && reply.applied === true);
            return { ...base, found: applied, pending: false, applied };
          }
          const ok = await p.jumpToBlock(wantBlock, wantAnchor, doc.id);
          return { ...base, found: !!ok, pending: false, applied: !!ok };
        },
        'nav.sideView': ({ view, level, tab }) => {
          /* UX-7：'search' 随侧栏搜索视图一起下线——旧调用方（手写脚本/缓存里的老参数）撞上时
           * 给一条明确的能力错误，而不是静默成功却什么都不切。 */
          if (view === 'fulltext' || view === 'stats' || view === 'editMode' || view === 'search') {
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
          const unchanged = () => ({ key, value, applied: false, syncedTabs: p.bridgesRef.current.size });
          if (key === 'pack') {
            if (!['lecture-paper', 'host'].includes(value)) throw new OperationError('bad-request', 'invalid pack');
            if (p.pack === value) return unchanged();
            p.choosePack(value);
          } else if (key === 'theme') {
            if (!['light', 'dark'].includes(value)) throw new OperationError('bad-request', 'invalid theme');
            if (p.theme === value) return unchanged();
            p.setTheme(value);
            writeLS(LS.theme, value);
            p.bridgesRef.current.forEach((bridge) => {
              bridge.send('theme-sync', { theme: value });
              syncFrameHostTokens(bridge);
            });
          } else if (key === 'fullscreen') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'fullscreen must be boolean');
            if (p.fullscreen === value) return unchanged();
            p.toggleFullscreen(value);
          } else if (key === 'sidebar') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'sidebar must be boolean');
            if (p.sidebarOpen === value) return unchanged();
            p.toggleSidebar(value);
          } else if (key === 'tocExamples') {
            if (typeof value !== 'boolean') throw new OperationError('bad-request', 'tocExamples must be boolean');
            if (p.showExamples === value) return unchanged();
            p.setShowExamples(value);
            writeLS(LS.tocExamples, value ? '1' : '0');
          } else if (key === 'bars') {
            if (!value || typeof value !== 'object' || Array.isArray(value))
              throw new OperationError('bad-request', 'bars must be an object');
            const names = ['query', 'tabs', 'reader', 'status'];
            for (const name of names) {
              if (typeof value[name] !== 'boolean')
                throw new OperationError('bad-request', `bars.${name} must be boolean`);
            }
            /* D-29：value 与 state.ui.bars 同为「展开/显示」标记（true=显示）；isBarCollapsed 是折叠标记
             * （全屏时恒 true）。只对真正不同的条 toggle；全屏下无法改变（四条均隐藏）→ 不计 applied，
             * 并把被挡的键放 blocked 供调用方解释。 */
            const changed = [];
            const blocked = [];
            for (const name of names) {
              const currentOpen = !p.isBarCollapsed(name);
              if (value[name] === currentOpen) continue;
              if (p.fullscreen) {
                blocked.push(name);
                continue;
              }
              p.toggleBar(name);
              changed.push(name);
            }
            if (!changed.length) {
              return { key, value, applied: false, changed, blocked, syncedTabs: p.bridgesRef.current.size };
            }
            return { key, value, applied: true, changed, blocked, syncedTabs: p.bridgesRef.current.size };
          } else {
            throw new OperationError('bad-request', `unknown ui.set key: ${key}`);
          }
          return { key, value, applied: true, syncedTabs: p.bridgesRef.current.size };
        },
        'ui.toast': ({ text, tone, sticky, action }) => {
          const p = panel();
          const toastId = p.pushToast(text, tone, {
            sticky,
            action: action
              ? {
                  label: action.label,
                  onAction: () => p.api.call('dataUndo', action.params.kind, action.params.steps),
                }
              : null,
          });
          /* D-26：error / 显式 sticky / 带 action 的提示由自绘栈常驻至关闭或执行 action。 */
          return { shown: true, toastId, persistent: tone === 'error' || !!sticky || !!action };
        },
        /* ui.result（§2.5，home=client）：AI 把一份查询结果推进侧栏结果面。rpc / tool 两个通道
         * 都经意图队列代理到这条 handler（host 的 client-proxy 名单登记了同名的 ui.result）；
         * rows 按 §3.4 的 nxRow 形状，超 200 行按 §2.7 回 quota-exceeded。
         * 结果面不落 LS（§4.3 零新增），origin:'ai' 时由导航头挂 AI 徽章。 */
        'ui.result': ({ title, origin, rows, source }) => panel().applyResultFace({ title, origin, rows, source }),
        /* collection.open（§2.2，home=client）：rpc / tool 两个通道都经意图队列代理到面板执行，
         * 落地就是正文区开一个集合页签。输出按规格五字段回话；页签本身只活在内存（§4.3）。 */
        'collection.open': async ({ title, items, source }) => {
          const p = panel();
          const opened = await p.openCollectionTab({ title, items, source });
          if (!opened) throw new OperationError('internal', 'collection tab could not be opened');
          return opened;
        },
      };
    }

    /* TK-22：usePanelAiOperations 追加的面板键清单（2 键，单点定义）+ 逐键语义与归属。
     * 与另五份清单一起并入运行时键契约（tests/client/tk022-panel-key-contract.test.mjs）。
     *   aiOperationBus — 面板操作总线（rpc / tool 两通道的落点）
     *   reportState — 30s 状态心跳上报 */

    const PANEL_AI_OPS_KEYS = ['aiOperationBus', 'reportState'];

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
            /* D-29：state.ui.bars 与 ui.set bars 同向，true=显示/展开（内部/LS 仍存 collapsed，
             * 全屏时四条均视为隐藏→false）。不再把内部折叠标记原样镜像给调用方。 */
            bars: {
              query: !p.isBarCollapsed('query'),
              tabs: !p.isBarCollapsed('tabs'),
              reader: !p.isBarCollapsed('reader'),
              status: !p.isBarCollapsed('status'),
            },
            tocExamples: p.showExamples,
            editMode: false,
            shortcuts: [],
          },
        };
        /* 网关按描述符 parameters 的名序校验实参个数：state.report 的五个参数要逐个位置传，
         * 整包对象只算一个实参，会在发出前被 client api 直接拒掉。 */
        try {
          await p.api.call('stateReport', params.at, params.activeTab, params.openTabs, params.viewport, params.ui);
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
        panel.bars,
      ]);
      Object.assign(
        panel,
        panelKeys('usePanelAiOperations', PANEL_AI_OPS_KEYS, { aiOperationBus: busRef.current, reportState }),
      );
    }

    /* ── ST-57 3c（D60）：面板实时事件同步 ─────────────────────────────────────
     * 宿主写操作会发 data.* 事件；面板挂载后由 createEventConsumer 长轮询 event.poll，
     * 按 topic 调已有 loader 刷新对应视图，用户不必再切视图/手动刷新。路由只认本表内的
     * topic，未知 topic 静默忽略；单个 loader 抛错或回 rejected promise 都吞掉，不打断事件循环。
     * data.tags：面板没有 tags 列表 loader（标签只在结果行展开时按需 query.tags），按派发单
     * 口径忽略并记录，不强行造 loader。
     * data.collections：调已有的集合列表 loader；列表只在该弹层打开时可见，刷新是幂等的。 */
    const DATA_EVENT_LOADERS = {
      'data.marks': ['loadMarks'],
      'data.bookmarks': ['loadBookmarks'],
      'data.wrongbook': ['loadWrongbook', 'loadWrongbookEntries'],
      'data.progress': ['loadProgress'],
      'data.collections': ['loadCollectionList'],
    };

    /* loadersFor 可以是 loader 表本体、返回最新 panel 的取值函数，或返回**多份** loader 表
     * （数组）的取值函数：事件到达时再解析，避免把首帧 panel 对象的旧闭包钉死在 consumer 上。
     * 数组形态给「同一时刻存在多个面板挂载点」用：单例只保留一条轮询循环，但每个挂载点的
     * loader 都要被调到，否则后挂载的实例永远看不到事件（ST-86）。 */
    function createDataEventRouter(loadersFor) {
      const resolve = typeof loadersFor === 'function' ? loadersFor : () => loadersFor;
      return function routeDataEvent(item) {
        const topic = item && typeof item.topic === 'string' ? item.topic : '';
        const names = topic ? DATA_EVENT_LOADERS[topic] : null;
        if (!names) return false;
        const resolved = resolve();
        const sources = Array.isArray(resolved) ? resolved : [resolved];
        let called = 0;
        for (const loaders of sources) {
          if (!loaders) continue;
          for (const name of names) {
            const fn = loaders[name];
            if (typeof fn !== 'function') continue;
            try {
              const result = fn(item);
              /* loader 多为 async：失败的 promise 由这里兑现，避免未处理拒绝打断进程 */
              if (result && typeof result.then === 'function') result.then(undefined, () => {});
              called += 1;
            } catch {
              /* 单个 loader 抛错不得打断事件循环 */
            }
          }
        }
        return called > 0;
      };
    }

    /* 模块级单例 + 引用计数 + 活挂载点集合：React StrictMode 的双挂载是「effect → cleanup → effect」，
     * 第一份 cleanup 先停止旧实例，第二次 effect 再建新实例；两次挂载并存时也只有一个轮询循环。
     * ST-86：循环虽然只有一个，但**每个挂载点都要收到事件**——只把 getPanel 钉在第一个挂载点上，
     * 后挂载（或重挂载）的实例永远不刷新，表现就是「事件在跑、可见面板不动、点一下才更新」。 */
    let activePanelEventConsumer = null;
    let panelEventConsumerRefs = 0;
    const panelEventLiveGetters = new Set();

    /* 事件到达时取所有活挂载点的当前帧 panel（去重、去空），由路由逐个调 loader。 */
    function panelEventLiveLoaders() {
      const panels = [];
      for (const getPanel of panelEventLiveGetters) {
        let panel = null;
        try {
          panel = getPanel();
        } catch {
          panel = null;
        }
        if (panel && typeof panel === 'object' && panels.indexOf(panel) < 0) panels.push(panel);
      }
      return panels;
    }

    function startPanelEventConsumer(api, getPanel) {
      panelEventConsumerRefs += 1;
      if (typeof getPanel === 'function') panelEventLiveGetters.add(getPanel);
      if (activePanelEventConsumer && !activePanelEventConsumer.stats().stopped) return activePanelEventConsumer;
      const consumer = createEventConsumer(
        api,
        createDataEventRouter(() => panelEventLiveLoaders()),
      );
      activePanelEventConsumer = consumer;
      consumer.start();
      return consumer;
    }

    function releasePanelEventConsumer(getPanel) {
      if (typeof getPanel === 'function') panelEventLiveGetters.delete(getPanel);
      panelEventConsumerRefs = Math.max(0, panelEventConsumerRefs - 1);
      if (panelEventConsumerRefs > 0) return;
      panelEventLiveGetters.clear();
      if (activePanelEventConsumer) {
        activePanelEventConsumer.stop();
        activePanelEventConsumer = null;
      }
    }

    function createPanel(ctx, sharedApi) {
      /* 第二参只给外层 WorkspaceHost 传：每个工作区代际一份新 api；不传时与历史完全一致
       * （全部 createPanelFixture 测试直接调 createPanel({remote}) 拿一个可用面板）。 */
      const api = sharedApi || createApi(ctx);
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
        /* NX-05 结果面的两小块临时内容：导航头的标题/来源（AI 徽章）与行详情
         * （已删事件快照、标签目标列表）。都只活在内存里，跟着查询态一起清（§4.3 LS 零新增）。 */
        const [queryMeta, setQueryMeta] = useState({ title: '', origin: 'user', source: null });
        const [queryDetail, setQueryDetail] = useState(null);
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
        /* 汇总两个独立实例：book（题目汇总页签，全书）与 lecture:<key>（讲次页签的本讲汇总面）。
         * 各自一份文档条目、srcdoc、忙/错/首屏耗时/目录组；取数缓存按筛选键共用一份 Map。
         * 两种模式不挤进同一份全局 digest：互切时各自的 srcdoc 与 iframe 互不覆盖。 */
        const [digestBook, setDigestBook] = useState(null);
        const [digestBookSrc, setDigestBookSrc] = useState('');
        const [digestBookBusy, setDigestBookBusy] = useState(null);
        const [digestBookError, setDigestBookError] = useState('');
        const [digestBookShownMs, setDigestBookShownMs] = useState(0);
        const [digestBookToc, setDigestBookToc] = useState(null);
        const [digestLec, setDigestLec] = useState({});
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
        /* 侧栏视图（task-28）：toc / bookmarks / marks / progress / recognition。
         * 读侧只认白名单里的 id，与写侧同一个判定函数；UX-7 删掉 search 后，盘上旧值
         * 'search' 会被 isSideView 判非法并回落到 'toc'（不会出现空白侧栏或无选中按钮）。 */
        const [sideView, setSideView] = useState(() => {
          const saved = readLS(LS.sideView, 'toc');
          if (isSideView(saved)) return saved;
          /* 盘上是已删/非法视图（典型是上一版写在盘上的 'search'）：读侧回落目录，并把盘上值改回
           * 'toc'，免得每次启动都判一次非法、也让别处读同一份 LS 时看到一致的值。 */
          writeLS(LS.sideView, 'toc');
          return 'toc';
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
         * 内容复用「例题」「错题」页签那套列表组件，打开时把讲次筛选落到当前这一讲。 */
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
          setNavLevel,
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
          queryMeta,
          setQueryMeta,
          queryDetail,
          setQueryDetail,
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
          digestBook,
          setDigestBook,
          digestBookSrc,
          setDigestBookSrc,
          digestBookBusy,
          setDigestBookBusy,
          digestBookError,
          setDigestBookError,
          digestBookShownMs,
          setDigestBookShownMs,
          digestBookToc,
          setDigestBookToc,
          digestLec,
          setDigestLec,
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
        /* 集合页签域（NX-04）：与汇总共用一条渲染管线，挂在 digest 域之后 */
        usePanelCollections(panel);
        usePanelLearning(panel);
        usePanelAiOperations(panel);
        /* ST-57 3c：面板挂载即开始消费 data.* 事件；卸载 stop()。panel 每帧重建，
         * consumer 通过 ref 取当前帧的 loader，避免把首帧的旧闭包钉死在轮询循环上。 */
        const eventPanelRef = useRef(panel);
        eventPanelRef.current = panel;
        /* 取值函数每次挂载保持同一引用：release 要按引用把本挂载点从广播集合里摘掉（ST-86）。 */
        const eventGetPanelRef = useRef(null);
        if (!eventGetPanelRef.current) eventGetPanelRef.current = () => eventPanelRef.current;
        useEffect(() => {
          const getPanel = eventGetPanelRef.current;
          startPanelEventConsumer(api, getPanel);
          return () => releasePanelEventConsumer(getPanel);
        }, [api]);
        return usePanelComposition(panel);
      };
    }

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

    /* ── 壳①：左侧目录栏（TK-21）────────────────────────────────────────────
     * 目录 / 例题 / 错题 / 书签 / 标记 / 进度 / 识别 / 查询结果 / 题目汇总目录 / 集合目录
     * 十个侧栏面 + 折叠把手 + 视图行 + 导航头 + 页签行，全部搬进本壳；壳只读自己声明的 props
     * 面（PANEL_SIDEBAR_PROPS），不读 panel 的其它字段（运行时 Proxy 用例逐键证明）。
     * 面板对象经 props.panel 传入是既有接线（tests 的 panelOf 接缝靠它取面板），
     * 壳里只在声明清单范围内取值：pickPanelSurface 只拷贝清单里的键。 */

    /* 本壳的 props 面清单（单点定义；顺序无关，测试按排序后的集合比对）。
     * 含两类键：本体直接用的，以及转交给 141 共享纯函数（例题/错题列表、汇总实例切片、窄条）用的。 */
    const PANEL_SIDEBAR_PROPS = [
      'view',
      'sideView',
      'navLevel',
      'tab',
      'sidebarOpen',
      'toggleSidebar',
      'isBarCollapsed',
      'fullscreen',
      'toggleBar',
      'queryText',
      'setQueryText',
      'runQuery',
      'queryBusy',
      'folder',
      'setFolder',
      'recognize',
      'recogBusy',
      'groupKeyNav',
      'switchSideView',
      'exitQuery',
      'queryMeta',
      'showExamples',
      'setShowExamples',
      'lectures',
      'chapters',
      'activeKey',
      'loadError',
      'openLecture',
      'openDigestTab',
      'activeDoc',
      'digestMode',
      'digestLecture',
      'digestBook',
      'digestBookSrc',
      'digestBookBusy',
      'digestBookError',
      'digestBookShownMs',
      'digestBookToc',
      'digestLec',
      'tocGroups',
      'activeAnchor',
      'tocReady',
      'activeEntry',
      'onTocJump',
      'examples',
      'examplesLoading',
      'exampleFilter',
      'exampleLimit',
      'updateExampleFilter',
      'setExampleLimit',
      'addWrongEntry',
      'wrongbookIds',
      'wrongbook',
      'wrongbookEntries',
      'wrongbookEntriesError',
      'wrongbookFilter',
      'updateWrongbookFilter',
      'setWrongMastered',
      'openRedo',
      'removeWrongbookEntry',
      'dueAll',
      'setDueAll',
      'pickTab',
      'openAndJump',
      'backToCatalog',
      'goLevel',
      'bookmarkEntries',
      'bookmarkError',
      'bookmarkLoading',
      'bookmarkFilter',
      'setBookmarkFilter',
      'deleteBookmark',
      'saveNote',
      'noteEdit',
      'setNoteEdit',
      'markEntries',
      'markError',
      'markLoading',
      'markFilter',
      'setMarkFilter',
      'deleteMark',
      'clearMarks',
      'progressData',
      'progressError',
      'recognition',
      'queryResult',
      'queryDetail',
      'openUnifiedRow',
      'loadMoreQuery',
      'jumpInDigest',
      'jumpInCollection',
      'saveCollectionTab',
      'openCollectionModal',
      'paneRef',
    ];

    const PanelSidebar = memo(function PanelSidebar(props) {
      const panel = props.panel;
      /* 宿主 Switch 按包名现取（T-7 懒解析口径：不在顶层缓存），取不到就回退自绘开关 */
      const HostSwitch = hostComp('Switch');
      const surface = pickPanelSurface(panel, PANEL_SIDEBAR_PROPS);
      const {
        view,
        sideView,
        navLevel,
        tab,
        sidebarOpen,
        toggleSidebar,
        isBarCollapsed,
        toggleBar,
        queryText,
        setQueryText,
        runQuery,
        queryBusy,
        folder,
        setFolder,
        recognize,
        recogBusy,
        groupKeyNav,
        switchSideView,
        exitQuery,
        queryMeta,
        showExamples,
        setShowExamples,
        lectures,
        chapters,
        activeKey,
        loadError,
        openLecture,
        openDigestTab,
        activeDoc,
        tocGroups,
        activeAnchor,
        tocReady,
        activeEntry,
        onTocJump,
        exampleFilter,
        updateExampleFilter,
        setExampleLimit,
        addWrongEntry,
        wrongbookIds,
        wrongbookFilter,
        updateWrongbookFilter,
        setWrongMastered,
        openRedo,
        removeWrongbookEntry,
        dueAll,
        setDueAll,
        pickTab,
        openAndJump,
        backToCatalog,
        goLevel,
        bookmarkEntries,
        bookmarkError,
        bookmarkLoading,
        bookmarkFilter,
        setBookmarkFilter,
        deleteBookmark,
        saveNote,
        noteEdit,
        setNoteEdit,
        markEntries,
        markError,
        markLoading,
        markFilter,
        setMarkFilter,
        deleteMark,
        clearMarks,
        progressData,
        progressError,
        recognition,
        queryResult,
        queryDetail,
        openUnifiedRow,
        loadMoreQuery,
        jumpInDigest,
        jumpInCollection,
        saveCollectionTab,
        openCollectionModal,
        paneRef,
      } = surface;

      /* 活动页签是集合页签时，侧栏与正文都换成这份集合自己的两面（NX-04 ①③）。
       * 它是既有 activeDoc 的派生值，不是新状态变量；集合页签也不进 VIEW_TABLE 的 kind 表。 */
      const activeCollection = activeDoc && activeDoc.kind === 'collection' ? activeDoc : null;

      /* ── 左侧：书面级目录（15 讲）+ 第一行的题目汇总页 ── */
      function renderBookToc() {
        return h(BookTocList, {
          lectures,
          chapters,
          activeKey,
          loadError,
          /* 索引为空但识别有结果时，用同一份识别报告区分「没识别」与「识别了但当前工作区未构建」 */
          recognition,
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
          /* TK-183（D160）：清空本篇标记的面板入口（桥 mark{action:'clear'} 的发送点） */
          onClearMarks: clearMarks,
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

      /* 识别报告（B6）：讲次 / 章 / 非讲义文件清单，error 给路径提示。
       * readableCount 是当前工作区可读索引的讲数（未知传 null）：识别页据此区分「识别到原件」与「已构建可读」。 */
      function renderRecognition() {
        return h(RecognitionReport, {
          report: recognition,
          folder,
          busy: recogBusy,
          onRerun: recognize,
          readableCount: Array.isArray(lectures) ? lectures.length : null,
        });
      }

      /* 查询结果占侧栏目录：不看当前是哪个视图，先把结果铺上，叉掉再回原视图。
       * NX-05：结果面是一棵「总目录 → 讲次 → 行」的树，行上带 path 面包屑；点行按动作分派
       * （跳块 / 开讲次 / 展开标签 / 开已删事件详情），截断时给「加载更多」。 */
      function renderQuery() {
        return h(QueryResultList, {
          result: queryResult,
          busy: queryBusy,
          detail: queryDetail,
          onAct: openUnifiedRow,
          onLoadMore: loadMoreQuery,
        });
      }

      /* 题目汇总页的侧栏：标题「题目汇总页」+ 这份汇总的真目录，点一条滚到那道题 */
      function renderDigestPane() {
        const inst = activeDigestInstOf(surface);
        return h(DigestTocPane, {
          groups: inst.toc,
          busy: inst.busy,
          error: inst.error,
          onJump: jumpInDigest,
        });
      }

      /* 页签 → 渲染函数。目录按层级分派（书面级 / 讲次级）；例题与错题各带一行标题 */
      const PANES = {
        toc: () => (navLevel === 'lecture' ? renderLectureToc() : renderBookToc()),
        examples: () => examplesListNode(surface, null, true),
        digest: renderDigestPane,
        wrongbook: () => wrongbookListNode(surface, null, true),
      };
      /* 侧栏视图 → 渲染函数（task-28）；目录仍走 PANES，其余是结果入口。
       * UX-7：篇内命中列表那一条已随侧栏「搜索」按钮一起删掉（命中改由工具条命中条承载）。 */
      const SIDE_PANES = {
        bookmarks: renderBookmarks,
        marks: renderMarks,
        progress: renderProgress,
        recognition: renderRecognition,
      };
      /* 侧栏面 → 渲染函数：键就是判别式给的 view.pane；目录两级各占一键，分派点不再自己判
       * navLevel。表外取值回落到总目录，与旧 paneFn 的 `|| PANES.toc` 同口径。 */
      const VIEW_PANES = Object.assign({}, PANES, SIDE_PANES, {
        query: renderQuery,
        lecture: renderLectureToc,
        booktoc: renderBookToc,
      });
      const paneFn = VIEW_PANES[view.pane] || PANES.toc;
      /* 集合页签的侧栏不查表：它不是第六种视图，只是活动页签的一种（NX-04）。
       * 判别式与查表保持原样，集合面在查表结果之上单点覆盖。 */
      function renderCollectionPane() {
        return h(CollectionTocPane, {
          doc: activeCollection,
          onJump: jumpInCollection,
          onSave: saveCollectionTab,
          onList: openCollectionModal,
        });
      }
      const pane = activeCollection ? renderCollectionPane() : paneFn();
      const sideLabel = view.sideLabel;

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

      return h(
        React.Fragment,
        null,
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
          'aside',
          { className: 'mlp-book', 'aria-hidden': !sidebarOpen, 'aria-label': '讲义目录' },
          h(
            'div',
            { className: 'mlp-book-inner' },
            h(
              'div',
              { className: 'mlp-book-title' },
              h('span', { className: 'mlp-book-name' }, h(BookIcon), h('span', null, SUBJECT.displayName.zh)),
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
              ? renderBarStrip(surface, 'query', '检索与识别', '')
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

            /* 视图切换（B4）：目录 / 书签 / 标记 / 进度 / 识别平级。UX-7：篇内搜索不再占一个
             * 侧栏视图（命中条在工具条上，这里删掉「搜索 N」那颗死入口）。 */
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
                      onClick: () => switchSideView(item.id),
                    },
                    item.label,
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
              /* NX-05（§2.5）：AI 推来的结果面（ui.result origin:'ai'）在导航头挂 AI 徽章，
               * 与用户自己查询的结果面区分开；标题同时写在结果面首行。 */
              view.navHead === 'query' && queryMeta.origin === 'ai'
                ? h('span', { className: 'mlp-tag', role: 'status', 'aria-label': 'AI 查询结果' }, 'AI 查询')
                : null,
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
                ? renderBarStrip(
                    surface,
                    'tabs',
                    '页签',
                    '视图 · ' + (view.titleFrom === 'side' ? sideLabel : tabLabel),
                  )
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
      );
    });

    /* ── 壳②：正文工具条（TK-21）────────────────────────────────────────────
     * 页签栏 / 阅读组（篇内搜索、添加书签、三个本讲下拉、本讲题目汇总）/ 风格组 / 预留组 /
     * 本讲下拉层 / 汇总筛选条 / 篇内搜索命中条，全部搬进本壳；壳只读 PANEL_TOOLBAR_PROPS 里的键。 */

    const PANEL_TOOLBAR_PROPS = [
      'activeDoc',
      'activeEntry',
      'activeKey',
      'ready',
      'hasCapability',
      'isBarCollapsed',
      'fullscreen',
      'toggleFullscreen',
      'toggleBar',
      'groupKeyNav',
      'docTabs',
      'docActive',
      'docTabsRef',
      'docActiveRef',
      'activateDoc',
      'closeDoc',
      'exitQuery',
      'findText',
      'setFindText',
      'searchInLecture',
      'searchBusy',
      'openBookmarkDraft',
      'lecturePop',
      'toggleLecturePop',
      'popFilter',
      'updatePopFilter',
      'showLectureDigest',
      'digestMode',
      'pack',
      'choosePack',
      'theme',
      'toggleTheme',
      'digestFilter',
      'lectures',
      'updateDigestFilter',
      'backToLectureText',
      'openDigestTab',
      'digestLecture',
      'digestBook',
      'digestBookSrc',
      'digestBookBusy',
      'digestBookError',
      'digestBookShownMs',
      'digestBookToc',
      'digestLec',
      'searchHits',
      'searchIndex',
      'gotoSearchHit',
      'clearSearch',
      'searchBarKeyNav',
      'markEntries',
      'jumpFromLecturePop',
      'deleteMark',
      'examples',
      'examplesLoading',
      'exampleFilter',
      'exampleLimit',
      'updateExampleFilter',
      'setExampleLimit',
      'addWrongEntry',
      'wrongbookIds',
      'wrongbook',
      'wrongbookEntries',
      'wrongbookEntriesError',
      'wrongbookFilter',
      'updateWrongbookFilter',
      'setWrongMastered',
      'openRedo',
      'removeWrongbookEntry',
      'dueAll',
      'setDueAll',
      'pickTab',
      'openAndJump',
    ];

    const PanelToolbar = memo(function PanelToolbar(props) {
      const panel = props.panel;
      const surface = pickPanelSurface(panel, PANEL_TOOLBAR_PROPS);
      const {
        activeDoc,
        activeEntry,
        activeKey,
        ready,
        hasCapability,
        isBarCollapsed,
        fullscreen,
        toggleFullscreen,
        toggleBar,
        groupKeyNav,
        docTabs,
        docActive,
        docTabsRef,
        docActiveRef,
        activateDoc,
        closeDoc,
        exitQuery,
        findText,
        setFindText,
        searchInLecture,
        searchBusy,
        openBookmarkDraft,
        lecturePop,
        toggleLecturePop,
        popFilter,
        updatePopFilter,
        showLectureDigest,
        digestMode,
        pack,
        choosePack,
        theme,
        toggleTheme,
        digestFilter,
        lectures,
        updateDigestFilter,
        backToLectureText,
        openDigestTab,
        searchHits,
        searchIndex,
        gotoSearchHit,
        clearSearch,
        searchBarKeyNav,
        markEntries,
        jumpFromLecturePop,
        deleteMark,
      } = surface;

      const titleText = activeEntry ? activeEntry.title || activeEntry.outputFile : SUBJECT.displayName.zh;

      /* 正文页签栏：讲次、题目汇总页、查询结果共用一条，一个页签一份正文。
       * 讲次页签写全名（第N讲 + 讲名）；同一个讲次再点一次只切过去；
       * × 只在两个以上页签时出现，免得只有一个时误关；单页签取件失败是例外——
       * 那时封面只有重试、没有别的出路，得让它也能关。 */
      const docTitleText = activeDoc ? docTitleOf(activeDoc) : titleText;
      /* 题目汇总层与「题目汇总页」页签同样一对一。本讲汇总面没有独立页签（页签就是这一讲本身），
       * 那一面改用 aria-label 标注来源，否则读屏只听到一个没有名字的 tabpanel。 */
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
      /* D-31 / U-08：关闭页签后把焦点交给相邻页签（右邻优先，越界取左邻）；关闭动作成功后
       * 由 React commit 再聚焦目标节点，避免焦点掉到 body。 */
      const nextTabIdAfterClose = (id) => {
        const list = docTabsRef.current || [];
        const index = list.findIndex((doc) => doc.id === id);
        const rest = list.filter((doc) => doc.id !== id);
        if (!rest.length) return '';
        const at = index < 0 ? 0 : Math.min(index, rest.length - 1);
        return rest[at].id;
      };
      const closeDocAndRefocus = (id) => {
        const nextId = nextTabIdAfterClose(id);
        closeDoc(id);
        if (nextId && typeof setTimeout === 'function') {
          setTimeout(() => {
            focusDocTab(nextId);
          }, 0);
        }
      };
      const docStripKeyNav = (e) => {
        /* 活动页签上 Delete/Backspace 关闭当前页签（× 在 roving tabindex 之外，键盘唯一入口）。 */
        if (e && (e.key === 'Delete' || e.key === 'Backspace')) {
          const activeId = docActiveRef.current;
          if (!activeId) return;
          e.preventDefault();
          closeDocAndRefocus(activeId);
          return;
        }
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
                      'aria-keyshortcuts': 'Delete',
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
                      '关闭页签：' + docTitleOf(doc),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mlp-doctab-x',
                          'aria-label': '关闭页签：' + docTitleOf(doc),
                          tabIndex: -1,
                          onClick: (ev) => {
                            if (ev && ev.stopPropagation) ev.stopPropagation();
                            closeDocAndRefocus(doc.id);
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
          ? h('div', { className: 'mlp-pop-scroll' }, lectureMarkRows)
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
            /* 滚动所有者唯一：不再中转层 .mlp-lecpop-body。例题列表视口自承滚动（mlp-pop-list →
             * 内部 .mlp-ex-viewport）；错题/标记纯列表由列表根 mlp-pop-scroll 自承滚动。 */
            lecturePopKind === 'examples'
              ? examplesListNode(surface, jumpFromLecturePop, false, { filter: popFilter, onFilter: updatePopFilter })
              : lecturePopKind === 'wrongbook'
                ? wrongbookListNode(surface, jumpFromLecturePop, false, {
                    filter: popFilter,
                    onFilter: updatePopFilter,
                  })
                : lectureMarksBody,
          )
        : null;

      /* 控件门控：正文没打开（页签全关）或讲次还没就绪时，六个依赖正文的按钮置灰，
       * 原因写进悬停提示（「先打开一讲」/「正文还没就绪」），不让用户逐个试出一条错误 Toast。
       * 与 TK-57 的能力裁剪并轨：能力清单在手且缺 search 时，「查询本篇」同样置灰并写明缺哪一项。 */
      const canUseDoc = !!activeDoc && (activeDoc.kind !== 'lecture' || ready);
      const docOffReason = canUseDoc ? '' : activeDoc ? '（正文还没就绪）' : '（先打开一讲）';
      /* TK-6：汇总页签显示期间 activeKey 仍是上一个讲次（activateDoc 只在讲次页签更新它），
       * 「本篇标记 / 本讲例题 / 本讲错题」三个下拉会列出上一讲内容，故单独门控：只在
       * 「讲次页签且正文就绪」时可点。canUseDoc 口径不动——「添加书签」与「本讲题目汇总」继续用它。 */
      const lecturePopOff = !(activeDoc && activeDoc.kind === 'lecture' && ready);
      const lecturePopOffReason = !lecturePopOff
        ? ''
        : !activeDoc
          ? '（先打开一讲）'
          : activeDoc.kind !== 'lecture'
            ? '（汇总页签下不可用，回到讲次后再用）'
            : '（正文还没就绪）';
      const searchOff = !canUseDoc || !hasCapability('search');
      const searchOffReason = !searchOff ? '' : canUseDoc ? '（当前正文没有声明 search 能力）' : docOffReason;
      const readingGroup = h(
        'div',
        { className: 'mlp-group', role: 'group', 'aria-label': '阅读' },
        h('span', { className: 'mlp-group-label' }, '阅读'),
        /* 篇内搜索：输入框 + 「查询本篇」；关键词只在这一组里用，与侧栏「查询」那个跨讲检索框分开。
         * 清高亮那条路（框里留空再点一次）界面上没有任何提示，说明挂在要动手的那个框上；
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
          '在当前讲次内搜索关键词，命中会高亮' + searchOffReason + (searchBusy ? '（正在查询…）' : ''),
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: searchInLecture,
              /* UX-6：请求在飞时置灰，连点与连按回车只剩一次在飞（守卫在 state 层，按钮只是让状态可见） */
              disabled: searchOff || searchBusy,
              'aria-busy': searchBusy ? 'true' : undefined,
            },
            /* UX-10（用户要求）：按钮文案从「查询本篇」改成「查询」，与侧栏「查询」同词；
             * 悬停文案仍是 fe-d T-7 锁定的那一句，不改。 */
            '查询',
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
            '列出本篇已有的标记' + lecturePopOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: lecturePopOff,
                'aria-pressed': lecturePopKind === 'marks',
                'aria-expanded': lecturePopKind === 'marks',
                onClick: () => toggleLecturePop('marks'),
              },
              '本篇标记',
            ),
          ),
          tip(
            '下拉列出本讲的例题' + lecturePopOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: lecturePopOff,
                'aria-pressed': lecturePopKind === 'examples',
                'aria-expanded': lecturePopKind === 'examples',
                onClick: () => toggleLecturePop('examples'),
              },
              '本讲例题',
            ),
          ),
          tip(
            '下拉列出本讲的错题' + lecturePopOffReason,
            h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: lecturePopOff,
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
              h('button', { key: item.id, type: 'button', disabled: true }, lt(item.key)),
            ),
          ),
        ),
      );

      /* 汇总筛选条：三项任一变化就重新取数（命中缓存则直接换文档，不发 RPC） */
      const digestBar = h(DigestFilterBar, {
        filter: digestFilter,
        lectures,
        onFilter: updateDigestFilter,
        meta: digestMetaOf(activeDigestInstOf(surface)),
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
        onClear: clearSearch,
        onKeyNav: searchBarKeyNav,
      });

      return h(
        React.Fragment,
        null,
        /* 工具栏三：正文工具条（两行：页签栏 / 阅读、风格、预留） */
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
                        'aria-label': '展开正文工具条',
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
        /* 汇总筛选条贴着正文上沿：本讲那一面最左是返回正文的按钮，讲次位置换成「查看所有讲次题目汇总」 */
        digestMode ? digestBar : null,
        /* 篇内搜索导航：有命中时贴在正文上方 */
        searchBar,
      );
    });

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

    /* ── 壳④：底部状态条（TK-21）────────────────────────────────────────────
     * 常驻计数（正文就绪/块数/识别态或汇总题数/集合题数）+ 构建版本戳 + 折叠窄条。
     * 文案由 141 的 statusTextOf 单点派生；壳只读 PANEL_STATUS_BAR_PROPS 里的键。 */

    const PANEL_STATUS_BAR_PROPS = [
      'isBarCollapsed',
      'fullscreen',
      'toggleBar',
      'activeDoc',
      'lectures',
      'recognition',
      'ready',
      'blocks',
      'progressStatus',
      'digestMode',
      'digestLecture',
      'digestBook',
      'digestBookSrc',
      'digestBookBusy',
      'digestBookError',
      'digestBookShownMs',
      'digestBookToc',
      'digestLec',
    ];

    const PanelStatusBar = memo(function PanelStatusBar(props) {
      const surface = pickPanelSurface(props.panel, PANEL_STATUS_BAR_PROPS);
      const { isBarCollapsed } = surface;

      return isBarCollapsed('status')
        ? renderBarStrip(surface, 'status', '状态栏', '')
        : h(
            'div',
            { className: 'mlp-status' },
            h('span', { className: 'mlp-status-text' }, statusTextOf(surface)),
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
                  onClick: () => surface.toggleBar('status'),
                  'aria-label': '收起状态栏',
                  'aria-expanded': true,
                },
                h(Chevron, { dir: 'down' }),
              ),
              'top',
            ),
          );
    });

    /* ── 壳⑤：弹层与 Toast（TK-21）──────────────────────────────────────────
     * Toast 栈 / 书签备注（宿主 Modal ↔ 自绘回退）/ 错题重做遮罩 / 已保存集合列表。
     * 弹层的外部点击收起（UX-5）要登记 document 监听，仍留在父层 usePanelComposition 的 effect 里：
     * 本壳只在渲染期读 PANEL_MODALS_PROPS 里的键，壳内不调 hook。 */

    const PANEL_MODALS_PROPS = [
      'toasts',
      'dismissToast',
      'bookmarkDraft',
      'setBookmarkDraft',
      'bookmarkSaving',
      'saveBookmarkDraft',
      'bookmarkDialogRef',
      'redoItem',
      'setRedoItem',
      'redoDialogRef',
      'modalTriggerRef',
      'openAndJump',
      'gradeRedo',
      'collectionList',
      'collectionListError',
      'collectionListBusy',
      'collectionModal',
      'closeCollectionModal',
      'loadCollectionList',
      'openSavedCollection',
      'removeCollection',
    ];

    const PanelModals = memo(function PanelModals(props) {
      const surface = pickPanelSurface(props.panel, PANEL_MODALS_PROPS);
      const {
        toasts,
        dismissToast,
        bookmarkDraft,
        setBookmarkDraft,
        bookmarkSaving,
        saveBookmarkDraft,
        bookmarkDialogRef,
        redoItem,
        setRedoItem,
        redoDialogRef,
        modalTriggerRef,
        openAndJump,
        gradeRedo,
        collectionList,
        collectionListError,
        collectionListBusy,
        collectionModal,
        closeCollectionModal,
        loadCollectionList,
        openSavedCollection,
        removeCollection,
      } = surface;

      /* D-31：宿主 Modal 的焦点归还有两个来源——原语 useModalLayer 记录打开前 activeElement，
       * 以及这里用触发按钮兜底（UIA invoke 路径不保证先把焦点移到触发钮；自绘回退另由
       * attachModalA11y 归还，两处指向同一触发钮，幂等）。 */
      const restoreTriggerFocus = (name) => {
        const target = modalTriggerRef && modalTriggerRef.current ? modalTriggerRef.current[name] : null;
        if (!target || typeof target.focus !== 'function' || typeof setTimeout !== 'function') return;
        setTimeout(() => {
          try {
            if (target.isConnected !== false) target.focus({ preventScroll: true });
          } catch {
            /* 触发节点已卸载：没有可归还的焦点 */
          }
        }, 0);
      };
      const closeBookmark = () => {
        setBookmarkDraft(null);
        restoreTriggerFocus('bookmark');
      };
      const closeRedo = () => {
        setRedoItem(null);
        restoreTriggerFocus('redo');
      };
      const closeCollection = () => {
        closeCollectionModal();
        restoreTriggerFocus('collection');
      };

      /* Toast 栈：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */
      const toastStack = h(ToastStackView, { toasts, onDismiss: dismissToast });

      /* 书签备注弹层（B2）：宿主 Modal 可用时迁宿主 Modal（普通模态 + Input 字段）；
       * 不可用时回退自绘层，由 attachModalA11y 补 aria-modal / Esc / 焦点陷阱 / 焦点归还。 */
      const HostModal = hostComp('Modal');
      const HostInput = hostComp('Input');
      const bookmarkDraftInput = bookmarkDraft
        ? HostInput
          ? h(HostInput, {
              value: bookmarkDraft.note,
              /* D-31：用宿主约定的 data-modal-autofocus，绝不能用 React autoFocus 在
               * useModalLayer 记下触发钮之前抢焦点（否则 previous 是弹窗输入框，已断开，无法归还）。 */
              'data-modal-autofocus': 'true',
              'aria-label': '书签备注',
              placeholder: '备注（可留空）',
              onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveBookmarkDraft(true);
                else if (e.key === 'Escape') {
                  setBookmarkDraft(null);
                  restoreTriggerFocus('bookmark');
                }
              },
            })
          : h('input', {
              className: 'mlp-input',
              value: bookmarkDraft.note,
              autoFocus: true,
              'aria-label': '书签备注',
              placeholder: '备注（可留空）',
              onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveBookmarkDraft(true);
                else if (e.key === 'Escape') {
                  setBookmarkDraft(null);
                  restoreTriggerFocus('bookmark');
                }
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
            h('button', { className: 'mlp-btn', type: 'button', onClick: closeBookmark }, '取消'),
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
                    onClick: closeBookmark,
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
              onClose: closeBookmark,
              closeLabel: '关闭',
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
                      onClick: closeRedo,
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
              onClose: closeRedo,
              title: redoTitle,
              closeLabel: '关闭',
              description: redoDescription,
              footer: redoFooter,
            }),
            redoDrawn,
          )
        : redoDrawn;

      /* 已保存集合列表（NX-04 ②）：打开 / 删除 / 撤销的闭环。宿主 Modal 可用时用宿主 Modal，
       * 不可用时回退自绘层（与书签备注同一套回退口径与 a11y 挂点）。
       * 行上两个动作：打开＝按已保存的选择集重开一个实例（定义只存选择集，正文现取现渲染）；
       * 删除＝删定义，打开中的实例与正文不受影响（§2.2 collection.remove），删完 Toast 给撤销。 */
      const collectionRows = (collectionList || []).map((entry) =>
        h(
          'div',
          { className: 'mlp-listrow', key: entry.id },
          tip(
            '打开这条集合（按已保存的选择集重渲染）',
            h(
              'button',
              {
                type: 'button',
                className: 'mlp-item',
                onClick: () => openSavedCollection(entry),
              },
              h(
                'span',
                { className: 'mlp-list-main' },
                h('span', null, entry.title || entry.id),
                h(
                  'span',
                  { className: 'mlp-meta-line' },
                  (Array.isArray(entry.items) ? entry.items.length : 0) + ' 题 · ' + (entry.id || ''),
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'mlp-rowacts' },
            tip(
              '删除这条定义（打开中的实例不受影响，可撤销）',
              h(
                'button',
                {
                  type: 'button',
                  className: 'mlp-mini',
                  onClick: () => removeCollection(entry),
                },
                '删除',
              ),
            ),
          ),
        ),
      );
      const collectionBody = h(
        'div',
        { className: 'mlp-pop-body' },
        collectionListError ? h('div', { className: 'mlp-empty' }, '列表加载失败：' + collectionListError) : null,
        collectionListBusy && !collectionList ? h('div', { className: 'mlp-empty' }, lt('loading')) : null,
        collectionList && !collectionList.length
          ? h('div', { className: 'mlp-empty' }, '还没有保存过的集合。在集合页签的侧栏点「保存」，就会记到这里。')
          : null,
        collectionRows,
      );
      const collectionFooter = h(
        'div',
        { className: 'mlp-pop-acts' },
        h('button', { className: 'mlp-btn', type: 'button', onClick: () => loadCollectionList() }, '刷新'),
        h('button', { className: 'mlp-btn', type: 'button', onClick: closeCollection }, '关闭'),
      );
      const collectionDrawn = collectionModal
        ? h(
            'div',
            { className: 'mlp-pop', role: 'dialog', 'aria-modal': 'true', 'aria-label': '已保存的集合' },
            h(
              'div',
              { className: 'mlp-pop-head' },
              h('span', { className: 'mlp-pop-title' }, '已保存的集合'),
              tip(
                '关闭',
                h(
                  'button',
                  {
                    className: 'mlp-icon-btn',
                    type: 'button',
                    'aria-label': '关闭',
                    onClick: closeCollection,
                  },
                  '×',
                ),
              ),
            ),
            h('div', { className: 'mlp-pop-sub' }, '打开会按已保存的选择集重渲染一篇集合文档。'),
            collectionBody,
            collectionFooter,
          )
        : null;
      const collectionLayer = HostModal
        ? hostSafe(
            h(HostModal, {
              open: !!collectionModal,
              onClose: closeCollection,
              closeLabel: '关闭',
              title: '已保存的集合',
              description: '打开会按已保存的选择集重渲染一篇集合文档。',
              children: collectionBody,
              footer: collectionFooter,
            }),
            collectionDrawn,
          )
        : collectionDrawn;

      return h(React.Fragment, null, toastStack, bookmarkLayer, redoLayer, collectionLayer);
    });

    /* ── 工作区外层壳（多工作区，task-4 / design §5.1-5.2）────────────────────────
     * 主区注册的是本组件：它只负责列工作区、切换与代际管理，内层面板仍是 createPanel(ctx, api)。
     * createPanel(ctx) 不带第二参时行为与历史完全一致（全部 client 夹具直接调它，不能改形）。
     *
     * 切区顺序（防旧请求串区）：
     *   1) 用户选定 nextId：switching=true；
     *   2) oldApi.close()：旧代际 api 从此拒绝所有 call / patchSidecar（workspace-switched），不再发新 RPC；
     *   3) slot 置空 → React 卸载旧内层面板（清定时器 / dispose 桥 / revoke Blob URL）；
     *   4) await oldApi.drain()：等旧代际在飞的非长轮询 call 与整段 patchSidecar 完成；
     *   5) 调 bootstrap api.switchWorkspace(nextId)：成功用返回快照更新列表并重建 api + Panel；
     *      失败用旧 activeId 重建 api + Panel（旧 api 已关闭，不能复用）并显示错误；
     *   6) 旧 api 永久关闭，残余闭包即使继续执行也只会被拒绝。
     * 内层全部状态/ref 随旧 Panel 实例卸载销毁；学习数据隔离由 Host 按活动工作区路由。
     * 外层自己的四个状态（workspaces/activeId/slot/…）不写进 panel 对象，面板 292 键契约不变。 */

    /* 选项文案：「名字 · 15 讲」/「名字 · 未构建」——一眼区分「识别到原件」和「可读构建」。 */
    function workspaceOptionLabelOf(ws) {
      if (!ws || typeof ws !== 'object') return '';
      const name = typeof ws.name === 'string' && ws.name ? ws.name : String(ws.id || '');
      if (ws.built !== true) return name + ' · ' + lt('workspaceUnbuilt');
      const count = Number(ws.lectureCount) || 0;
      return name + ' · ' + lt('workspaceLectureCount').replace('{n}', String(count));
    }

    /* Host 快照归一：只认 { activeId, workspaces:[{id,...}] }；activeId 不在列表时回落第一个。 */
    function normalizeWorkspaceSnapshot(snapshot) {
      const raw = snapshot && typeof snapshot === 'object' ? snapshot : {};
      const workspaces = (Array.isArray(raw.workspaces) ? raw.workspaces : []).filter(
        (item) => item && typeof item.id === 'string' && item.id,
      );
      const wanted = typeof raw.activeId === 'string' ? raw.activeId : '';
      const activeId = workspaces.some((item) => item.id === wanted)
        ? wanted
        : workspaces.length
          ? workspaces[0].id
          : '';
      return { workspaces, activeId };
    }

    /* ctx 是宿主上下文；返回主区可直接注册的组件（WorkspaceHost），每个挂载实例各自管理代际。 */
    function createWorkspaceHost(ctx) {
      function WorkspaceHost() {
        const [workspaces, setWorkspaces] = useState([]);
        const [activeId, setActiveId] = useState('');
        const [loading, setLoading] = useState(true);
        const [switching, setSwitching] = useState(false);
        const [error, setError] = useState('');
        const [slot, setSlot] = useState(null);
        const bootRef = useRef(null);
        const slotRef = useRef(null);
        const genRef = useRef(0);
        const activeIdRef = useRef('');
        const switchingRef = useRef(false);
        const mountedRef = useRef(true);
        const loadSeqRef = useRef(0);

        /* bootstrap api 只做 listWorkspaces / switchWorkspace；每个工作区代际各有自己的 createApi(ctx)。 */
        const getBootApi = useCallback(() => {
          if (!bootRef.current) bootRef.current = createApi(ctx);
          return bootRef.current;
        }, []);

        /* 新代际：新 api + 新 Panel（旧 api 关闭后绝不复用）。LS 作用域必须在内层面板渲染前设置：
         * 内层 useState 初始化就读 readLS，晚一步会把上一个工作区的 scope 用进新面板。 */
        const mountSlot = useCallback((id) => {
          const nextApi = createApi(ctx);
          genRef.current += 1;
          const nextSlot = { api: nextApi, Panel: createPanel(ctx, nextApi), gen: genRef.current };
          activeIdRef.current = id;
          slotRef.current = nextSlot;
          setWorkspaceLsScope(id, { inheritLegacy: id === 'default' });
          setSlot(nextSlot);
          return nextSlot;
        }, []);

        const loadWorkspaces = useCallback(async () => {
          const seq = (loadSeqRef.current += 1);
          setLoading(true);
          setError('');
          try {
            const snapshot = normalizeWorkspaceSnapshot(await getBootApi().listWorkspaces());
            if (!mountedRef.current || seq !== loadSeqRef.current) return;
            setWorkspaces(snapshot.workspaces);
            activeIdRef.current = snapshot.activeId;
            setActiveId(snapshot.activeId);
            if (snapshot.activeId) {
              mountSlot(snapshot.activeId);
            } else {
              slotRef.current = null;
              setSlot(null);
            }
          } catch (err) {
            if (!mountedRef.current || seq !== loadSeqRef.current) return;
            setError(lt('workspaceLoadFailed') + errText(err));
          } finally {
            if (mountedRef.current && seq === loadSeqRef.current) setLoading(false);
          }
        }, [getBootApi, mountSlot]);

        useEffect(() => {
          mountedRef.current = true;
          loadWorkspaces();
          /* 卸载：关掉当前代际 api 与 bootstrap api，并清掉模块级 LS 作用域（别让作用域漏给下一个实例） */
          return () => {
            mountedRef.current = false;
            loadSeqRef.current += 1;
            const current = slotRef.current;
            slotRef.current = null;
            if (current && current.api && typeof current.api.close === 'function') current.api.close();
            const boot = bootRef.current;
            bootRef.current = null;
            if (boot && typeof boot.close === 'function') boot.close();
            setWorkspaceLsScope('', { inheritLegacy: false });
          };
        }, [loadWorkspaces]);

        const handleSwitch = useCallback(
          async (nextId) => {
            const id = typeof nextId === 'string' ? nextId : '';
            if (!id || switchingRef.current || id === activeIdRef.current) return;
            switchingRef.current = true;
            setSwitching(true);
            setError('');
            const previousId = activeIdRef.current;
            const oldSlot = slotRef.current;
            try {
              /* ① 断掉旧代际：close 后旧 api 的所有调用都被拒绝，不再有新 RPC 发出 */
              if (oldSlot && oldSlot.api && typeof oldSlot.api.close === 'function') oldSlot.api.close();
              /* ② 卸载旧面板，让内层 cleanup 收掉定时器 / 桥 / Blob URL */
              slotRef.current = null;
              setSlot(null);
              /* ③ 等旧代际在飞调用与整段 patchSidecar 落完（长轮询不计） */
              if (oldSlot && oldSlot.api && typeof oldSlot.api.drain === 'function') await oldSlot.api.drain();
              if (!mountedRef.current) return;
              /* ④ Host 切活动工作区（Store / 缓存 / 活动指针由 Host 一个同步段完成） */
              const snapshot = normalizeWorkspaceSnapshot(await getBootApi().switchWorkspace(id));
              if (!mountedRef.current) return;
              const settledId = snapshot.activeId || id;
              if (snapshot.workspaces.length) setWorkspaces(snapshot.workspaces);
              activeIdRef.current = settledId;
              setActiveId(settledId);
              mountSlot(settledId);
            } catch (err) {
              if (!mountedRef.current) return;
              /* 失败：旧 api 已关闭，用旧 activeId 重建全新代际并显示错误；Host 的活动区未变 */
              setError(lt('workspaceSwitchFailed') + errText(err));
              activeIdRef.current = previousId;
              setActiveId(previousId);
              if (previousId) mountSlot(previousId);
            } finally {
              switchingRef.current = false;
              if (mountedRef.current) setSwitching(false);
            }
          },
          [getBootApi, mountSlot],
        );

        /* 只有拿到至少一个工作区、不在加载/切换中时下拉可选；选项文案带可读讲数或「未构建」。 */
        const canSwitch = !loading && !switching && workspaces.length > 0;
        const placeholder = loading
          ? lt('workspaceLoading')
          : switching
            ? lt('workspaceSwitching')
            : !workspaces.length
              ? lt('workspaceNoWorkspace')
              : '';
        const showRetry = !!error && !loading;

        return h(
          'div',
          { className: 'mlp-ws-host' },
          h(
            'div',
            { className: 'mlp-ws-bar' },
            h('label', { className: 'mlp-ws-label', htmlFor: 'mlp-ws-select' }, lt('workspace')),
            h(
              'select',
              {
                id: 'mlp-ws-select',
                className: 'mlp-ws-select',
                'aria-label': lt('workspace'),
                value: activeId,
                disabled: !canSwitch,
                onChange: (event) => {
                  const target = event && event.target;
                  handleSwitch(target ? target.value : '');
                },
              },
              workspaces.map((ws) => h('option', { key: ws.id, value: ws.id }, workspaceOptionLabelOf(ws))),
            ),
            switching ? h('span', { className: 'mlp-ws-state', role: 'status' }, lt('workspaceSwitching')) : null,
            error
              ? h(
                  'span',
                  { className: 'mlp-ws-error', role: 'alert' },
                  error,
                  showRetry
                    ? h(
                        'button',
                        {
                          className: 'mlp-btn mlp-ws-retry',
                          type: 'button',
                          onClick: () => {
                            loadWorkspaces();
                          },
                        },
                        lt('workspaceRetry'),
                      )
                    : null,
                )
              : null,
          ),
          slot ? h(slot.Panel, { key: slot.gen }) : h('div', { className: 'mlp-ws-placeholder' }, placeholder),
        );
      }
      return WorkspaceHost;
    }

    return {
      inject: ['slots', 'locale', 'remote'],
      async apply(ctx) {
        /* 先装命名空间再注册插槽：面板首帧就可能用到 api，挂载失败也不阻止入口出现，
         * 错误文本留着给面板显示，方便区分「Host 没注册」和「Client 没挂载」。 */
        try {
          const unmount = await ctx.remote.$mount(MATH_LECTURE_REMOTE);
          if (typeof unmount === 'function') {
            ctx.effect(() => unmount, 'math-lecture: remote namespace');
          }
        } catch (err) {
          remoteMountError = errText(err);
        }

        ctx.effect(() => {
          const tag = document.createElement('style');
          tag.setAttribute('data-plugin-css', 'math-lecture');
          tag.textContent = CSS;
          document.head.appendChild(tag);
          return () => {
            if (tag.parentNode) tag.parentNode.removeChild(tag);
          };
        }, 'math-lecture: styles');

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
          }, 'math-lecture: locale');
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
        }, 'math-lecture: locale text');

        /* 主区注册外层工作区壳（多工作区）：它内部按工作区代际创建 createApi(ctx) + createPanel(ctx, api)；
         * createPanel(ctx) 单参形态不变，侧栏入口与测试夹具不经过外层。 */
        const WorkspaceHost = createWorkspaceHost(ctx);
        const intentConsumer = createIntentConsumer(createApi(ctx), getActivePanelOperationBus);
        ctx.effect(() => {
          intentConsumer.start();
          return () => intentConsumer.stop();
        }, 'math-lecture: intent consumer');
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
            WorkspaceHost,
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
        /* 多工作区：LS 作用域切换接缝（只增；外层 WorkspaceHost 与测试共用同一实现） */
        setWorkspaceLsScope,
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
        /* NX-04（集合页签域）：写盘映射取值域与集合目录归一，只增。
         * savableDocTabs 是 §4.3「docTabs 写盘映射只认 digest 与 lecture」的单点实现，
         * nx04 用例直接断取值域；collectionTocGroupsOf 把 host 的 toc 归一成侧栏目录。 */
        savableDocTabs,
        collectionTocGroupsOf,
        /* NX-05（统一查询 UI）：结果面的三个纯函数与 nxRow 归组，只增。nx05 用例直接断
         * 三例（第三讲/例三/标签）的树形态、面包屑与行动作；QUERY_PAGE 是结果面每屏行数。 */
        unifiedTreeOf,
        unifiedBreadcrumbOf,
        unifiedRowActionOf,
        unifiedGroupsOfRows,
        QUERY_PAGE,
        QUERY_PAGE_MAX,
        /* UX-1：例题列表窗口化纯函数与行高/视口/overscan 常量（只增，不参与宿主装配） */
        virtualWindow,
        EXAMPLE_ROW_H,
        EXAMPLE_VIEWPORT_H,
        EXAMPLE_OVERSCAN,
        /* 汇总重建预算与注入纯函数（lead 裁决 D8）：只增不减，tk022 的接缝断言直接调 */
        digestDocument,
        digestScaleBudget,
        /* 汇总按讲次分页（TK-14）：切片计划与整篇取页纯函数，只增；tk214 分页守卫直接调 */
        digestLecturePages,
        digestPageHtml,
        /* UX9-B4：汇总目录标记串扫描纯函数（无 DOMParser），ux9 用例直接调 */
        digestTocFromMarkup,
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
        /* NX-05：面板 bus 的登记/注销读取点（只增）。nx05 用例用它断「卸载后活动 bus 被清空」，
         * 与 composition 里 setActivePanelOperationBus 的清理是同一条模块级状态。 */
        getActivePanelOperationBus,
        setActivePanelOperationBus,
        REMOTE_METHODS,
        /* 工作区 UI 专用 RPC 表（与冻结的 REMOTE_METHODS 分开；测试核描述符合并） */
        WORKSPACE_REMOTE_METHODS,
        /* 多工作区外层壳工厂（只增）：测试可经它取 WorkspaceHost 驱动真实组件体 */
        createWorkspaceHost,
        /* UX-5（弹层外部点击收起）：统一关闭控制器与内外判定纯函数，只增。
         * ux5-outside-dismiss 用例直接拿它断言 composedPath / closest 两条判据与互斥语义。 */
        bindOutsideDismiss,
        dismissHits,
        dismissStackSize: () => DISMISS_LAYERS.length,
      },
    };
  },
});

/* 源片占位：const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__'; */
/* 源片占位：const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER; */
/* RPC 源片参数：readLectureFile: ['key'] */
