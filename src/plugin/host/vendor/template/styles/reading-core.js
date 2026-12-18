/* ════════════════════════════════════════════════════════════════════════
   阅读核心脚本（参考实现，可整套替换）
   ------------------------------------------------------------------------
   职责：阅读进度、明暗切换、目录跳转与当前项、答案折叠动画、回到顶部、
        打印前展开。风格无关，只读写 block-map.json 里登记的属性与类名。

   同名关系（TK-60）：本文件是讲义 iframe 内 IIFE 参考实现，另有 2 份 vendor 镜像
   （src/plugin/host/vendor/template/styles/reading-core.js 与
   src/plugin/math-lecture/vendor/template/styles/reading-core.js，与本文件同哈希），
   改动须 `npm run vendor:sync`；面板闭包源片 core/20-reading-core.js 与旧包同名片是
   同名独立实现、互不同步（同一批行为的两种独立实现，代码零共享）。

   行为规格见 docs/motion.md：
   · 目录跳转把目标块顶边停在 --mlp-anchor-offset 之下，缓动由浏览器
     scroll-behavior 与 CSS 变量共同决定；
   · 目录本身 sticky，跳转时不动，只做当前项高亮；
   · 答案展开与收起按内容实际高度做位移动画，动画期间加 data-anim。
   ════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var root = document.documentElement;
  var PACKS = ['lecture-paper', 'host'];
  var PACK_LABEL = { 'lecture-paper': '讲义', host: '宿主' };
  var PACK_TITLE = { 'lecture-paper': '讲义纸风', host: '宿主风' };
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function preferredReduced() {
    return reduced.matches;
  }

  /* 续片 append 后幂等重绑：已绑过的节点不重复挂监听。WeakSet 按节点身份去重，
   * refresh/续片触发的 rebind 可反复调用，同类监听只增一份。 */
  var boundNodes = new WeakSet();
  function bindOnce(node) {
    if (!node || boundNodes.has(node)) return false;
    boundNodes.add(node);
    return true;
  }

  /* ── 明暗 ── */
  function readDark() {
    return root.getAttribute('data-mlp-theme') === 'dark' || root.hasAttribute('data-ds-dark-theme');
  }

  /* 根属性明暗写入单源（TK-60 / E15 子集）：与 src/shared/constants.mjs ROOT_THEME_WRITER 逐字一致。
   * build.mjs loadInputs 构建期把这份镜像替换成共享常量（生成式单源）；汇总文档与预览页直读 raw
   * 文件、不经 build，用这份镜像，一致性由 tests/styles g5 门禁锁相等。镜像须保持单行便于注入替换。 */
  // prettier-ignore
  var writeRootTheme = /*__MLP_ROOT_THEME_WRITER__*/function(r,d){r.setAttribute("data-mlp-theme",d?"dark":"light");r.setAttribute("data-theme",d?"dark":"light");if(d){r.setAttribute("data-ds-dark-theme","");}else{r.removeAttribute("data-ds-dark-theme");}};

  function applyDark(dark) {
    writeRootTheme(root, dark);
    /* task-18：正文不再写 localStorage 主题。嵌入态由面板经桥下发，独立态本页内切换生效。 */
    var toggle = document.getElementById('mlp-theme-toggle');
    if (toggle) toggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }

  function initThemeToggle() {
    var toggle = document.getElementById('mlp-theme-toggle');
    if (toggle) {
      toggle.setAttribute('aria-pressed', readDark() ? 'true' : 'false');
      toggle.addEventListener('click', function () {
        applyDark(!readDark());
      });
    }
    reduced.addEventListener('change', function () {
      if (reduced.matches) root.setAttribute('data-mlp-motion', 'reduced');
      else root.removeAttribute('data-mlp-motion');
    });
  }

  /* ── 嵌入态宿主令牌跟随（TK-110 / task-18）──
   * 宿主令牌不读父页 getComputedStyle：面板在宿主文档读取 --dsw-alias-* 计算值后经桥
   * host-tokens 下发，本函数只把收到的映射写进本文档根 style。DSH 升级或 overrideTokens
   * 自定义主题后正文跟随宿主 chrome，未收到时保留 pack.css 的字面回退快照；独立态
   * （window.parent === window）没有面板，同样保留字面回退（REQ-4 单文件自包含）。
   * 清单镜像两份 pack.css 的 var(--dsw-alias-*) 引用，build.mjs loadInputs 按实际内联 CSS
   * 注入精确集；汇总直读 raw 用镜像，tests/styles g5 锁相等。 */
  // prettier-ignore
  var HOST_TOKENS = /*__MLP_HOST_TOKENS__*/['--dsw-alias-bg-base','--dsw-alias-bg-layer-1','--dsw-alias-bg-layer-2','--dsw-alias-border-l1','--dsw-alias-border-l2','--dsw-alias-border-l3','--dsw-alias-brand-primary','--dsw-alias-interactive-bg-active','--dsw-alias-interactive-bg-hover','--dsw-alias-label-caption','--dsw-alias-label-primary','--dsw-alias-label-secondary','--dsw-alias-label-tertiary','--dsw-alias-link','--dsw-alias-markdown-code-block','--dsw-alias-state-business-primary','--dsw-alias-state-error-primary','--dsw-alias-state-success-primary','--dsw-alias-state-warn-primary','--dsw-alias-state-warn-secondary'];

  /* task-18：宿主令牌由面板经桥下发。这里只把收到的 tokens 写进根 style，
   * 不再读父页 getComputedStyle；未收到时令牌保持 pack.css 字面回退。 */
  function syncHostTokens(tokens) {
    if (!tokens || typeof tokens !== 'object') return false;
    var style = root.style;
    if (!style || typeof style.setProperty !== 'function') return false;
    for (var name in tokens) {
      if (!Object.prototype.hasOwnProperty.call(tokens, name)) continue;
      var v = tokens[name];
      if (v && v.trim()) style.setProperty(name, v.trim());
    }
    return true;
  }

  /* ── 风格包（与明暗正交：一个管版式与配色体系，一个管明暗） ── */
  function readPack() {
    var p = root.getAttribute('data-mlp-pack');
    return PACKS.indexOf(p) >= 0 ? p : 'lecture-paper';
  }

  function applyPack(pack) {
    if (PACKS.indexOf(pack) < 0) return false;
    root.setAttribute('data-mlp-pack', pack);
    /* task-18：风格包持久化只留在面板；正文只应用收到的 pack，不写 localStorage。 */
    var btn = document.getElementById('mlp-pack-toggle');
    if (btn) {
      btn.textContent = PACK_LABEL[pack];
      btn.setAttribute('aria-pressed', pack === 'host' ? 'true' : 'false');
      btn.setAttribute('title', '当前：' + PACK_TITLE[pack] + '，点击切换');
    }
    try {
      document.dispatchEvent(new CustomEvent('mlp:pack', { detail: { pack: pack } }));
    } catch {}
    return true;
  }

  function initPackToggle() {
    var btn = document.getElementById('mlp-pack-toggle');
    if (!btn) return;
    /* 单风格文件没有声明双包，按钮无意义，直接移除 */
    if (!root.hasAttribute('data-mlp-packs')) {
      if (btn.parentNode) btn.parentNode.removeChild(btn);
      return;
    }
    applyPack(readPack(), { persist: false });
    btn.addEventListener('click', function () {
      applyPack(readPack() === 'lecture-paper' ? 'host' : 'lecture-paper');
    });
  }

  /* ── 阅读进度 ── */
  /* 进度比例单源（TK-165 / E19）：进度条、桥的 progress 上报、独立页记忆都读这一条口径。
   * 可滚距离为 0（内容比视口短）时算 0，负数与越界都夹回 0..1。 */
  function scrollRatio() {
    var total = document.documentElement.scrollHeight - window.innerHeight;
    if (!(total > 0)) return 0;
    return Math.min(1, Math.max(0, window.scrollY / total));
  }

  /* 按比例定位（与 scrollRatio 成对的口径）：独立页恢复与面板 nav.jump ratio 共用。
   * 显式 'instant' 覆盖样式表的 scroll-behavior:smooth，让调用方拿到确定的落点；
   * 导出到 window.MLP.core 之前这里只服务 restoreProgress，桥侧的 scrollToFrame 取不到它。 */
  function scrollToRatio(ratio) {
    var total = document.documentElement.scrollHeight - window.innerHeight;
    if (!(total > 0)) return false;
    var value = Number(ratio);
    if (!isFinite(value)) return false;
    var root = document.documentElement;
    var prev = root && root.style ? root.style.scrollBehavior : '';
    try {
      if (root && root.style) root.style.scrollBehavior = 'auto';
    } catch {
      /* 样式表只读：仍按 instant 落位 */
    }
    window.scrollTo({ top: Math.round(total * Math.min(1, Math.max(0, value))), behavior: 'instant' });
    try {
      if (root && root.style) root.style.scrollBehavior = prev || '';
    } catch {
      /* 还原失败不影响已完成的滚动 */
    }
    return true;
  }

  /* ── 进度锚线的单一口径（UX-3 二轮：坐标参考系必须唯一）──────────────────
   * 采样（currentBlock / 桥的 reportProgress）用「视口 30% 线以上、文档序最后一块」，
   * 恢复也必须把同一个块放回 30% 线，而不是把它的顶边对到视口顶。
   * 两边口径不一致时，恢复后 30% 线落进的恰好是下一块——每往返一次前进一块，
   * 就是用户看到的 4.5→4.6→4.7 单调漂移。
   * 唯一参考线写在这里，采样与恢复都读它；改口径只改这个常量。 */
  var PROGRESS_LINE = 0.3;

  function lineOffset() {
    var h = window.innerHeight;
    return (h > 0 ? h : 0) * PROGRESS_LINE;
  }

  /* 文档坐标里某块的顶边（rect 与 scrollY 相加，与采样同法） */
  function docTopOf(el) {
    var rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    return (rect ? rect.top : 0) + window.scrollY;
  }

  /* 让某一块的顶边正好落在 30% 线上的滚动位置 */
  function scrollTopForLine(el) {
    return Math.max(0, Math.round(docTopOf(el) - lineOffset()));
  }

  /* 视口还没量出来（隐藏 / display:none / 尺寸为 0）时不能采样也不能恢复：
   * innerHeight 为 0 时 30% 线塌到 scrollY 本身，采到的块是错的，
   * 恢复出来的位置也会被浏览器夹回 0——这一来一回就是「隐藏期间写脏进度」。 */
  function measurable() {
    return (window.innerHeight || 0) > 0;
  }

  function initProgress() {
    var bar = document.getElementById('mlp-progress');
    if (!bar) return;
    var ticking = false;

    function update() {
      var ratio = scrollRatio();
      bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      ticking = false;
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    update();
  }

  /* ── 独立页的阅读进度记忆（TK-54）──
   * 单文件被独立打开（window.parent === window）时没有面板可写 sidecar，进度只能落 localStorage，
   * 键为 mlp-progress:<讲次 key>（契约 schema/bridge-protocol.md「进度上报」一节）。滚动停 300ms
   * 写一次，加载后读一次并按锚点回到同一块；嵌入态由面板自己记，这里整条不启用。 */
  var PROGRESS_PREFIX = 'mlp-progress:';
  var PROGRESS_DELAY = 300;

  function standalonePage() {
    return window.parent === window;
  }

  function progressKey() {
    var meta = window.__MLP__ || {};
    var key = String(meta.lectureKey || meta.lectureNumber || '').trim();
    if (!key) key = String((window.location && window.location.pathname) || 'lecture');
    return PROGRESS_PREFIX + key;
  }

  function blockElements() {
    try {
      return document.querySelectorAll('[data-block-id]') || [];
    } catch {
      return [];
    }
  }

  /* 视口 30% 线以上、文档序最后的那一块：与桥 reportProgress 的当前块口径一致 */
  function currentBlock() {
    var blocks = blockElements();
    if (!blocks.length) return null;
    if (!measurable()) return null;
    var line = window.scrollY + lineOffset();
    var current = blocks[0];
    for (var i = 0; i < blocks.length; i += 1) {
      var top = docTopOf(blocks[i]);
      if (top <= line) current = blocks[i];
      else break;
    }
    return current;
  }

  function findBlock(record) {
    var el = null;
    if (record.anchor) {
      try {
        el = document.getElementById(record.anchor);
      } catch {
        el = null;
      }
    }
    if (!el && record.blockId) {
      try {
        el = document.querySelector('[data-block-id="' + record.blockId + '"]');
      } catch {
        el = null;
      }
    }
    return el || null;
  }

  function saveProgress() {
    if (!standalonePage()) return false;
    if (!measurable()) return false;
    var record = { scrollRatio: Math.round(scrollRatio() * 10000) / 10000 };
    var block = currentBlock();
    if (block) {
      record.blockId = (block.getAttribute && block.getAttribute('data-block-id')) || '';
      record.anchor = block.id || '';
      /* 块内偏移：同一次布局里恢复时按它回落，块高变化（图片撑开）时仍以 30% 线兜底 */
      record.offset = Math.round(window.scrollY - docTopOf(block));
    }
    try {
      localStorage.setItem(progressKey(), JSON.stringify(record));
    } catch {
      return false;
    }
    return true;
  }

  /* 恢复：块与采样同一条 30% 线。块内偏移一致时按 offset 精确回落，
   * 块高变了就退回「块顶对 30% 线」，再不行才用整篇比例。
   * 关键：恢复出来的位置，其 30% 线必须仍落在同一块里——
   * 否则下次采样就前进一块，往返几次就单调漂移。 */
  function restoreProgress() {
    if (!standalonePage()) return false;
    if (!measurable()) return false;
    var raw = null;
    try {
      raw = localStorage.getItem(progressKey());
    } catch {
      return false;
    }
    if (!raw) return false;
    var record = null;
    try {
      record = JSON.parse(raw);
    } catch {
      record = null;
    }
    if (!record || typeof record !== 'object') return false;
    var block = findBlock(record);
    if (block) {
      var base = scrollTopForLine(block);
      var offset = Number(record.offset);
      var target = base;
      if (isFinite(offset)) {
        var height = block.getBoundingClientRect ? block.getBoundingClientRect().height || 0 : 0;
        /* 只在块内偏移仍然合法（没有越过块的下沿）时采用它 */
        if (offset >= 0 && (!height || offset < height)) target = Math.max(0, Math.round(docTopOf(block) + offset));
      }
      window.scrollTo({ top: target, behavior: 'auto' });
      return true;
    }
    return scrollToRatio(record.scrollRatio);
  }

  function initProgressMemory() {
    if (!standalonePage()) return;
    var timer = null;
    window.addEventListener(
      'scroll',
      function () {
        /* 隐藏期间不采样：这一条与 currentBlock 的 measurable() 是两道闸，
         * 滚动事件可能比尺寸变化先到（display:none 后还有一次残余 scroll） */
        if (!measurable()) return;
        clearTimeout(timer);
        timer = window.setTimeout(saveProgress, PROGRESS_DELAY);
      },
      { passive: true },
    );
    restoreProgress();
    /* 首帧时视口还没量出来（面板先建 iframe 再显示）就在这里补一次恢复，
     * 不把「顶端」当成用户的新位置存下来 */
    if (!measurable()) {
      window.addEventListener('resize', function once() {
        window.removeEventListener('resize', once);
        restoreProgress();
      });
    }
  }

  /* ── 回到顶部 ── */
  function initBackToTop() {
    var btn = document.getElementById('mlp-back-to-top');
    if (!btn) return;
    var ticking = false;

    function update() {
      btn.classList.toggle('is-shown', window.scrollY > 600);
      ticking = false;
    }

    window.addEventListener(
      'scroll',
      function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
      },
      { passive: true },
    );

    btn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: preferredReduced() ? 'auto' : 'smooth' });
    });

    update();
  }

  /* ── 目录跳转：把目标块停在固定偏移之下，目录自身不动 ── */
  function anchorOffset(el) {
    var raw = getComputedStyle(el).scrollMarginTop;
    var px = parseFloat(raw);
    if (!isNaN(px) && px > 0) return px;
    var v = getComputedStyle(root).getPropertyValue('--mlp-anchor-offset').trim();
    if (v.slice(-3) === 'rem') return parseFloat(v) * 16;
    if (v.slice(-2) === 'px') return parseFloat(v);
    return 24;
  }

  /* 定位到目标块：默认按 CSS 的 scroll-behavior 平滑过去（目录点击的手感）。
   * opts.behavior 由桥透传（bridge-contract 的 jump.payload 里早有 behavior? 字段，schema 枚举
   * 是 smooth / instant）：传 'instant' 表示「恢复进度、页签切换」这类用户没有主动移动的场景，
   * 必须零动画一次到位（'auto' 是旧叫法，一并认，免得老载荷漏判）。注意
   * scrollTo({behavior:'auto'}) 仍会遵循 html 上的 scroll-behavior:smooth，
   * 所以这里临时把 scroll-behavior 压成 auto 并用 'instant'，
   * 定位完再还原——否则「即时」在双风格样式下照样会播一段动画（UX-3）。 */
  function jumpTo(el, link, opts) {
    var top = el.getBoundingClientRect().top + window.scrollY - anchorOffset(el);
    var want = opts && opts.behavior;
    if (want === 'instant' || want === 'auto') {
      var root = document.documentElement;
      var prev = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'instant' });
      root.style.scrollBehavior = prev;
    } else {
      window.scrollTo({
        top: Math.max(0, Math.round(top)),
        behavior: preferredReduced() ? 'auto' : 'smooth',
      });
    }
    if (link) {
      var nav = link.closest('.mlp-sidebar, .sidebar');
      if (nav) {
        Array.prototype.forEach.call(nav.querySelectorAll('.is-active, .active'), function (n) {
          n.classList.remove('is-active');
          n.classList.remove('active');
        });
      }
      link.classList.add('is-active');
    }
    if (el.classList) {
      el.classList.remove('mlp-target-flash');
      /* 强制重排后再加，确保动画可重复触发 */
      void el.offsetWidth;
      el.classList.add('mlp-target-flash');
      window.setTimeout(function () {
        el.classList.remove('mlp-target-flash');
      }, 600);
    }
    if (history.replaceState && el.id) {
      /* 嵌入态（srcdoc/null 源）改历史可能被浏览器拒，这一步只是 URL 哈希同步，抛错不影响定位，
       * 不能让异常冒泡到桥消息监听把回包吞掉。 */
      try {
        history.replaceState(null, '', '#' + el.id);
      } catch {
        /* 忽略：历史不可写时保持现状 */
      }
    }
  }

  function initTocJump() {
    var links = Array.prototype.slice.call(
      document.querySelectorAll('.mlp-toc-item[href^="#"], .sidebar a[href^="#"]'),
    );
    links.forEach(function (link) {
      if (!bindOnce(link)) return;
      link.addEventListener('click', function (event) {
        var id = link.getAttribute('href').slice(1);
        if (!id) return;
        var target = document.getElementById(id);
        if (!target) return;
        event.preventDefault();
        jumpTo(target, link);
      });
    });
  }

  /* ── 目录当前项：IntersectionObserver 按块位置高亮，样式过渡交给 CSS ──
   * 不逐帧 getBoundingClientRect 读布局：观察顶部 30% 视口高度的带状区域
   * （rootMargin 负边距裁出该带），块进入/离开带状区域时回调切换高亮。
   * 当前项取带状区域内文档序最靠后的块，无命中时回退首块。
   * observer / 链接 / 已观察节点留闭包级：续片 append 后 rebind 只补观察新目标，
   * 不重复建 observer、不重复挂条目。 */
  var observer = null;
  var byId = {};
  var visible = {};
  var current = null;
  var observed = {};

  function initTocHighlight() {
    var links = Array.prototype.slice.call(document.querySelectorAll('.mlp-toc-item[href^="#"]'));
    links.forEach(function (link) {
      var id = link.getAttribute('href').slice(1);
      if (id) byId[id] = link;
    });

    var targets = Object.keys(byId)
      .map(function (id) {
        return document.getElementById(id);
      })
      .filter(Boolean);
    if (!targets.length) return;

    function applyActive(active) {
      if (active === current) return;
      if (current && byId[current.id]) byId[current.id].classList.remove('is-active');
      current = active;
      if (active && byId[active.id]) byId[active.id].classList.add('is-active');
    }

    function refresh() {
      var active = null;
      for (var i = 0; i < targets.length; i += 1) {
        if (visible[targets[i].id]) active = targets[i];
      }
      if (!active) active = targets[0];
      applyActive(active);
    }

    if (!observer && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) visible[entry.target.id] = entry.target;
            else delete visible[entry.target.id];
          });
          refresh();
        },
        { rootMargin: '-30% 0px -70% 0px', threshold: 0 },
      );
    }
    targets.forEach(function (el) {
      if (observer && !observed[el.id]) {
        observer.observe(el);
        observed[el.id] = el;
      }
    });
    refresh();
  }

  /* ── 答案折叠：按实际高度做展开与收起动画 ── */
  function initAnswerMotion() {
    var list = document.querySelectorAll('details.mlp-answer, details.answer');
    Array.prototype.forEach.call(list, function (item) {
      if (!bindOnce(item)) return;
      var summary = item.querySelector('summary');
      var body = item.querySelector('.mlp-answer-body, .answer-body');
      if (!summary || !body) return;

      summary.addEventListener('click', function (event) {
        if (preferredReduced() || typeof body.animate !== 'function') return;
        event.preventDefault();
        if (item.dataset.anim === 'open' || item.dataset.anim === 'close') return;

        if (!item.open) {
          item.open = true;
          item.dataset.anim = 'open';
          var height = body.scrollHeight;
          var opening = body.animate(
            [
              { height: '0px', opacity: 0.4 },
              { height: height + 'px', opacity: 1 },
            ],
            { duration: 240, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' },
          );
          opening.onfinish = function () {
            delete item.dataset.anim;
            body.style.height = '';
          };
        } else {
          item.dataset.anim = 'close';
          var closing = body.animate(
            [
              { height: body.scrollHeight + 'px', opacity: 1 },
              { height: '0px', opacity: 0.4 },
            ],
            { duration: 200, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
          );
          closing.onfinish = function () {
            item.open = false;
            delete item.dataset.anim;
            body.style.height = '';
          };
        }
      });
    });
  }

  /* ── 打印前展开全部解析，打印后还原 ── */
  function initPrintExpand() {
    var restores = [];
    window.addEventListener('beforeprint', function () {
      restores = [];
      var list = document.querySelectorAll('details.mlp-answer, details.answer');
      Array.prototype.forEach.call(list, function (item) {
        if (!item.open) {
          item.open = true;
          restores.push(item);
        }
      });
    });
    window.addEventListener('afterprint', function () {
      restores.forEach(function (item) {
        item.open = false;
      });
      restores = [];
    });
  }

  function boot() {
    if (preferredReduced()) root.setAttribute('data-mlp-motion', 'reduced');
    initPackToggle();
    initThemeToggle();
    initProgress();
    initProgressMemory();
    initBackToTop();
    initTocJump();
    initTocHighlight();
    initAnswerMotion();
    initPrintExpand();
  }

  /* 续片 append 后的幂等重绑：只补挂新进入 DOM 的目录/折叠/高亮目标，不重跑整段脚本、
   * 不重复挂窗口级监听。桥 frame.refresh 调这个钩子；可反复调用（refresh ×3 仍可跳）。 */
  function rebind() {
    initTocJump();
    initTocHighlight();
    initAnswerMotion();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.MLP = window.MLP || {};
  window.MLP.core = {
    applyDark: applyDark,
    readDark: readDark,
    applyPack: applyPack,
    readPack: readPack,
    jumpTo: jumpTo,
    /* 续片 append 后幂等重绑 DOM 依赖项（目录跳转/当前项高亮/答案折叠），桥 frame.refresh 调用。 */
    rebind: rebind,
    /* UX-3 二轮：进度存取与参考线的唯一口径对外可见——面板续读、独立页恢复、测试都读这一份，
     * 不许任何一处自己再写一套 30% 线的算式（往返漂移的根因就是两套算式）。 */
    saveProgress: saveProgress,
    restoreProgress: restoreProgress,
    progressLine: PROGRESS_LINE,
    /* TK-165 / E19：进度比例单源，桥的 progress 上报与进度条共用 */
    scrollRatio: scrollRatio,
    /* D-29 / S-33：比例定位供桥 frame.scroll 与 nav.jump ratio 使用（此前只在内部调用，
     * 桥判 typeof core.scrollToRatio 恒为 undefined，ratio 分支从未真正滚动）。 */
    scrollToRatio: scrollToRatio,
    /* TK-110：嵌入态宿主令牌跟随，桥 theme-sync 与面板汇总加载后复用 */
    syncHostTokens: syncHostTokens,
    /* task-18：清单仍由 build 注入，供诊断/测试取用；运行时不读父页。 */
    hostTokens: HOST_TOKENS,
  };
})();
