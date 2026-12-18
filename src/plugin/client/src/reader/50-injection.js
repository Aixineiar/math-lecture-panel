/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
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
const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER;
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
