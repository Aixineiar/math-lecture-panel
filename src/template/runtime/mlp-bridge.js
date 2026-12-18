/* 面板 ↔ 讲义 iframe 桥（契约 schema/bridge-protocol.md）。
 * 核心消息：ready / theme-sync / search / mark / jump；扩展：progress、pack-sync、pack-changed、
 * wrongbook-add、reply。消息/能力中央表为本文件内 BRIDGE_CONTRACT（TK-14），与 schema 枚举同源。
 * 来源校验：只接受 event.source === window.parent 且 channel/version 匹配的消息。
 * 独立打开（window.parent === window）时不启用桥，增强控件保持禁用降级。
 * 阅读核心（进度条/主题切换/目录高亮/回顶/打印展开）由风格包 reading-core.js 提供，
 * 本脚本不重复绑定 #mlp-theme-toggle。 */
(function () {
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

  /* ── 桥消息/能力中央表（TK-14）──
   * 权威单一来源为 src/shared/bridge-contract.mjs（Node ESM）；本桥脚本运行在讲义 iframe，
   * 无模块加载器不能直引，构建期由 build.mjs 把中央表 JSON 注入下方占位符（生成式单源）。
   * schema 枚举/载荷、ready capabilities、client 监听侧均与该表同源；新增消息/能力先改共享模块。 */
  var BRIDGE_CONTRACT = __MLP_BRIDGE_CONTRACT_JSON__;
  var CAPABILITIES = BRIDGE_CONTRACT.messages
    .filter(function (m) {
      return m.capability;
    })
    .map(function (m) {
      return m.capability;
    });
  /* 暴露中央表供诊断与测试取用；client 监听侧不读这个挂载点，消息/能力以 ready 与构建期投影为准。 */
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

  /* ── 块顶部偏移缓存（TK-96）──
   * reportProgress 不缓存时每轮扫描全部块，对每个块沿 offsetParent 链累加，
   * 复杂度 O(块数×深度)。这里按元素引用 WeakMap 缓存累加值，缓存命中 O(1)：
   * 首轮 O(块数×深度) 建表，稳定布局下后续轮次 O(块数)。resize/load 后布局可能
   * 改变，整体失效重建。 */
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
    /* 目录跳转与偏移由阅读核心统一处理（reading-core 暴露 MLP.core.jumpTo），桥只把消息译成
     * 目标元素。阅读核心缺失时显式失败（TK-59）：桥不再自带一份滚动算式，两套口径不会漂开。 */
    var core = window.MLP && window.MLP.core;
    if (!core || typeof core.jumpTo !== 'function') return false;
    /* behavior 透传：契约 jump 消息允许 behavior?（smooth/auto）；缺省由阅读核心沿用现行行为。 */
    core.jumpTo(el, null, { behavior: behavior });
    return true;
  }

  /* ── 搜索高亮 ── */
  /* 跳过清单镜像 src/shared/constants.mjs 的 PLAINTEXT_SKIP_SELECTOR（TK-64）：
   * iframe 脚本无模块加载器不能直引共享模块，字面量与共享源一致性由 tests/bridge 断言兜底。 */
  var PLAINTEXT_SKIP_SELECTOR = '.katex, script, style, .mlp-fig-frame';
  /* UX-2：汇总页交互元素短路清单——答案折叠（summary/details）、链接、按钮、表单控件、
   * 标记条/提示条与显式免跳标记，一律不触发回跳、不拦截默认行为；只有 [data-mlp-open]
   * 显式入口才回报 digest-open，展开与跳转彻底解耦。 */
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

  /* ── 标记句子 ── */
  /* 块内定位原文（TK-37）：一道例题里同一句可能出现两次，光靠 indexOf 只能命中第一处，
   * 第二处永远标不上。这里拿选区的 prefix/suffix 当上下文，对所有出现位置打分（两侧逐字吻合的
   * 长度之和），取分最高的一处；两侧上下文都没有（老条目、跨公式选不上下文）时退回首次出现。 */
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
    // 从后往前包裹：splitText 只影响当前节点及其后，前面节点的偏移保持有效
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

  /* ── 主题 ──
   * 明暗三属性、mlp-theme 与 #mlp-theme-toggle 的 aria-pressed 都由阅读核心一处写（TK-59：
   * 桥侧那份简化实现不落 mlp-theme、也不更新按钮状态，两套看着等价其实不等价）。 */
  function applyTheme(theme) {
    var core = window.MLP && window.MLP.core;
    if (!core || typeof core.applyDark !== 'function') return false;
    core.applyDark(theme === 'dark');
    return true;
  }

  /* 嵌入态宿主令牌（TK-110 / task-18）：清单与计算值由面板经 host-tokens 下发，桥只交给
   * 阅读核心写根 style；不再读父页 getComputedStyle，也不自带令牌清单。 */
  function syncHostTokens(tokens) {
    var core = window.MLP && window.MLP.core;
    if (core && typeof core.syncHostTokens === 'function') return core.syncHostTokens(tokens);
    return false;
  }

  /* ── 风格包 ── */
  function applyPack(pack) {
    var core = window.MLP && window.MLP.core;
    if (!core || typeof core.applyPack !== 'function') return { ok: false, pack: pack };
    return { ok: core.applyPack(pack), pack: pack };
  }

  /* ── 选区上报（task-18）──
   * 面板不跨 iframe 直读 document/选区；同源边界收紧后由桥在本页监听选区，序列化
   * blockId/quote/prefix/suffix 后发 selection。按 rAF 合并，拖动期间不会逐事件整块序列化。
   *
   * D-30 / S-29：quote/prefix/suffix 与 addMark/selectQuote 的定位共用同一份「可定位纯文本」：
   * 拼 [data-block-id] 内文本节点时跳过 .katex/script/style/.mlp-fig-frame（公式在纯文本里为空）。
   * 不能再直接用 range.toString()：它包含 KaTeX 渲染文字与零宽字符，而定位侧跳过 .katex，
   * 两者永不相等。跨公式的普通文字选择得到「公式前文字 + 公式后文字」直接相连的 quote；
   * 只选中公式时 quote 为空并带 empty/reason 上报，面板明确拒绝且不写 sidecar。
   * 本函数保持对旧 DOM 桩（无 comparePoint/createTreeWalker）的回退：按 range.toString() 取 quote。 */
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
      /* selectionchange 期间只序列化 quote；mouseup/keyup 才算前后上下文（TK-95 口径保留）。 */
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
    /* 跨块选择：按起点块归属（与 select/mark 同一口径），把终点块一并上报，
     * 由面板把「标记只落在起点那一块」明说，而不是静默按半句话落一条。 */
    var endBlock = blockOfNode(range.endContainer);
    var endBlockId = endBlock ? endBlock.getAttribute('data-block-id') || '' : '';
    if (endBlockId && endBlockId !== blockId) {
      payload.endBlockId = endBlockId;
      payload.crossBlock = true;
    }
    post('selection', payload);
    return payload;
  }
  /* 右键菜单的 MK_INJECT 与桥共用这一份快照（它比 selectionchange 的 rAF 更晚，取完整上下文）。 */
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

  /* ── 汇总续片 / 滚动恢复 / 阅读脚本重跑（task-18）──
   * 面板不碰 contentDocument，这三件由桥在本页执行：
   * frame.append 解析面板传来的 section 片段并追加进 main；frame.refresh 按原 reinit 逻辑
   * 重跑阅读脚本；frame.scroll 走核心 scrollToRatio。 */
  function appendSections(html) {
    if (!main || typeof main.appendChild !== 'function' || typeof document.importNode !== 'function') return false;
    if (typeof DOMParser !== 'function' || !html) return false;
    try {
      var parsed = new DOMParser().parseFromString('<main>' + String(html) + '</main>', 'text/html');
      var source = parsed.querySelector('main');
      if (!source || !source.firstChild) return false;
      var frag = document.createDocumentFragment();
      /* 克隆后必须把原节点移出 source：只 importNode 不移除，source.firstChild 永不排空，
       * 会在这条 while 里死循环（续片永远落不了地，后续 jump 也得不到回包）。 */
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
    /* 续片落地后只重绑依赖 DOM 的索引/监听（阅读核心暴露的幂等 rebind 钩子），不再整段二次执行
     * 阅读脚本：整段重跑不可重入（窗口/节点监听重复挂、MLP.core 被覆盖），且核心脚本在 main 的
     * 兄弟节点（FOOT_EXTRA 槽），旧 main.querySelectorAll('script') 根本找不到它。 */
    var coreApi = window.MLP && window.MLP.core;
    if (coreApi && typeof coreApi.rebind === 'function') {
      coreApi.rebind();
      return true;
    }
    /* 旧核心无 rebind 钩子：回退到克隆绑定节点 + 重注入同文本脚本（兜底，不可重入）。 */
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

  /* ── 进度上报 ── */
  var progressTimer = null;
  /* D-28 / S-04：progress.origin 区分真实用户滚动（user）、跳转（jump）与启动/恢复/布局的
   * 合成上报（init）。面板只持久化 user/jump；旧烘焙桥没有 origin 字段，面板按合成处理。
   * 用户意图窗口按输入事件续期，程序性的 startPosition/恢复滚动落在窗口外 → init。 */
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
    /* 比例口径只有阅读核心那一份（TK-165 / E19）：进度条与上报同源，含不含底部留白、夹不夹取
     * 不会各算一套。阅读核心缺失时不报比例，不在这里另写一份算式。 */
    var ratio = window.MLP && window.MLP.core && window.MLP.core.scrollRatio ? window.MLP.core.scrollRatio() : 0;
    post('progress', {
      blockId: current.getAttribute('data-block-id'),
      anchor: current.id,
      scrollRatio: Math.round(ratio * 10000) / 10000,
      origin: progressOrigin,
    });
    reportViewport();
  }

  /* 目录点击跳转由阅读核心（reading-core v2 initTocJump）统一绑定，
   * 桥不再重复绑定，避免一次点击触发两套滚动。 */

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
        /* 帧内处理器抛错也必须回包：异常不能吞掉 reply，面板据此判 missing/timeout，
         * 而不是干等超时。滚动等副作用在抛错前已生效的不受影响。 */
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
    /* 真实用户滚动/跳转的来源证据：滚轮、触摸、指针按住（含滚动条拖动）与键盘滚动键。
     * 启动定位、切页恢复等程序性滚动不经过这些入口，origin 保持 init，不写用户进度。 */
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
    /* 布局改变（窗口缩放、资源加载完成）后偏移缓存整体失效，下一轮重算。 */
    window.addEventListener('resize', invalidateTopCache, { passive: true });
    window.addEventListener('load', invalidateTopCache, { passive: true });
    /* 站内切换风格时回报一次，面板据此同步选中态；桥下发时不再回环。 */
    document.addEventListener('mlp:pack', function (ev) {
      var pack = ev && ev.detail && ev.detail.pack;
      if (pack) post('pack-changed', { pack: pack });
    });
    /* 选区与页内点击/Escape 经桥上报；面板据此记选区、收弹层，不再跨 iframe 直读文档。 */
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
          /* UX-2：只认显式入口 [data-mlp-open]；答案折叠、题干文字等其余位置只展开/阅读，
           * 不回跳、不 preventDefault，展开与跳转彻底解耦。 */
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
          /* 页内目录/回到顶部属于用户发起的跳转：随后由阅读核心平滑滚动，进度按 jump 落盘。 */
          markJumpScroll();
        }
      },
      true,
    );
    /* 嵌入态令牌由面板 host-tokens 下发；独立态没有面板，保留 pack.css 字面回退。 */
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
})();
