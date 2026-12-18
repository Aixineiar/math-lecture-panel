/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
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
const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__';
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
  return h(HostBoundary, { key: key == null ? undefined : key, fallback: fallback == null ? null : fallback }, element);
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
