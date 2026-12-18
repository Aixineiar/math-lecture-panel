/* 阶段3 W4-G4（标记/桥/选区）桥与阅读核心定向探针：TK-166 / TK-59 / TK-165 / TK-54。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；决策：lead D52（按波次棘轮）、
 * D64（TK-204 与本组 TK-165 同批，reading-core 比例口径单源）。
 *
 * 两种手法：
 * ① 源码静态断言钉住「常量单源」「回退体已删」这两类结构性要求（桥脚本无模块加载器，字面量与拼接
 *   只在源码里看得出来）；
 * ② 把桥脚本与阅读核心放进最小 window/document 桩里真跑：按桥的消息口径收发一条 message，看回执；
 *   按滚动事件看进度条与 localStorage 的实际写入与恢复。
 *
 * 红线：既有 tests/bridge、tests/styles 用例只读，本文件只增断言；不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRIDGE_PATH = path.join(ROOT, 'src/template/runtime/mlp-bridge.js');
const CORE_PATH = path.join(ROOT, 'src/template/runtime/reading-core.js');
const CLIENT_PATH = path.join(ROOT, 'src/plugin/math-lecture/client.js'); /* D140 F1：被测对象＝新包 active 产物 */

const bridgeSrc = fs.readFileSync(BRIDGE_PATH, 'utf8');
const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
const clientSrc = fs.readFileSync(CLIENT_PATH, 'utf8');

/* ── 源码小工具 ── */
function balancedBraces(text, openIdx) {
  let depth = 0;
  let quote = '';
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error('大括号未闭合：锚点 ' + openIdx);
}

/* 取 `function NAME(...) { ... }` 的函数体（含首尾大括号） */
function functionBody(src, head) {
  const idx = src.indexOf(head);
  assert.ok(idx >= 0, '找不到锚点：' + head);
  const open = src.indexOf('{', idx + head.length - 1);
  return src.slice(open, balancedBraces(src, open) + 1);
}

/* 取 `const NAME = '...'` / `var NAME = 1` 的字面量值 */
function literalOf(src, declaration) {
  const re = new RegExp(declaration + "\\s*=\\s*(?:'([^']*)'|(\\d+))");
  const hit = src.match(re);
  assert.ok(hit, '找不到常量声明：' + declaration);
  return hit[1] !== undefined ? hit[1] : Number(hit[2]);
}

/* ── 最小 iframe 侧世界：window / document / localStorage / 定时器都是真的，DOM 是最小桩 ── */
function memoryStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function element(tag, extra) {
  const node = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    children: [],
    attributes: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
      return child;
    },
    getBoundingClientRect() {
      return { top: 0, left: 0 };
    },
    scrollHeight: 0,
    offsetTop: 0,
    offsetParent: null,
  };
  return Object.assign(node, extra || {});
}

/* config: { standalone, storage, lectureKey, blocks, documentHeight, viewport, scrollY }
 * blocks: [{ id, blockId, top }]，按 top 升序 */
function createWorld(config = {}) {
  const cfg = Object.assign(
    {
      standalone: false,
      storage: null,
      lectureKey: 'l3',
      blocks: [],
      documentHeight: 0,
      viewport: 0,
      scrollY: 0,
    },
    config,
  );
  const sent = [];
  const hooks = new Map();
  const root = element('html');
  root.scrollHeight = cfg.documentHeight;
  const bar = element('div');
  const main = element('main');
  const blockEls = cfg.blocks.map((b) =>
    element('section', {
      id: b.id || '',
      attributes: { 'data-block-id': b.blockId },
      top: b.top,
      getBoundingClientRect() {
        return { top: b.top - cfg.scrollY, left: 0 };
      },
    }),
  );

  const documentListeners = new Map();
  const document_ = {
    readyState: 'complete',
    documentElement: root,
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, new Set());
      documentListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = documentListeners.get(type);
      if (set) set.delete(fn);
    },
    dispatch(type, ev) {
      for (const fn of Array.from(documentListeners.get(type) || [])) fn(ev);
    },
    getElementById(id) {
      if (id === 'mlp-main') return main;
      if (id === 'mlp-progress') return bar;
      return blockEls.find((el) => el.id === id) || null;
    },
    querySelector(sel) {
      const m = String(sel || '').match(/^\[data-block-id="([^"]+)"\]$/);
      if (m) return blockEls.find((el) => el.attributes['data-block-id'] === m[1]) || null;
      if (sel === 'main' || sel === '.mlp-main') return main;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-block-id]') return blockEls;
      return [];
    },
    createElement() {
      return element('div');
    },
    createTextNode(text) {
      return { nodeType: 3, nodeValue: String(text) };
    },
    body: element('body'),
    head: element('head'),
  };
  main.querySelector = (sel) => document_.querySelector(sel);
  main.querySelectorAll = (sel) => document_.querySelectorAll(sel);

  const parent = cfg.standalone
    ? null
    : {
        postMessage(message) {
          sent.push(message);
        },
      };
  const win = {
    scrollY: cfg.scrollY,
    innerHeight: cfg.viewport,
    parent: null,
    document: document_,
    __MLP__: { lectureKey: cfg.lectureKey, blocks: cfg.blocks.map((b) => ({ id: b.blockId, anchor: b.id })) },
    MLP: undefined,
    addEventListener(type, fn) {
      if (!hooks.has(type)) hooks.set(type, new Set());
      hooks.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = hooks.get(type);
      if (set) set.delete(fn);
    },
    dispatch(type, ev) {
      for (const fn of Array.from(hooks.get(type) || [])) fn(ev || {});
    },
    matchMedia() {
      return { matches: false, addEventListener() {} };
    },
    scrollTo(arg) {
      const top = arg && typeof arg === 'object' ? arg.top : arg;
      win.scrollY = Number(top) || 0;
      win.scrollCalls.push(win.scrollY);
    },
    scrollCalls: [],
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
  };
  win.parent = cfg.standalone ? win : parent;
  win.window = win;

  /* 执行一份 iframe 侧脚本（bridge / reading-core 都是 IIFE，加载即跑）。
   * 与 tk170 夹具同口径：window/document 等全局装好就不还原——脚本里的函数在后续事件里
   * 才真正执行，还原成前一份世界会让它们在调用时读到另一个桩。每个用例用自己新建的世界。 */
  function run(script) {
    globalThis.window = win;
    globalThis.document = document_;
    Object.defineProperty(globalThis, 'localStorage', {
      value: cfg.storage || memoryStorage(),
      configurable: true,
      writable: true,
    });
    globalThis.history = { replaceState() {} };
    globalThis.getComputedStyle = () => ({ scrollMarginTop: '0px', getPropertyValue: () => '' });
    globalThis.requestAnimationFrame = (fn) => {
      fn();
      return 1;
    };
    globalThis.cancelAnimationFrame = () => {};
    // eslint-disable-next-line no-new-func
    new Function(script)();
  }

  return {
    cfg,
    win,
    document: document_,
    root,
    bar,
    main,
    blockEls,
    sent,
    hooks,
    run,
    /* 桥脚本的构建期占位符由 build.mjs 注入中央表 JSON，这里同法注入 */
    runBridge() {
      run(bridgeSrc.replace('__MLP_BRIDGE_CONTRACT_JSON__', JSON.stringify(BRIDGE_CONTRACT)));
      return win;
    },
    runCore() {
      run(coreSrc);
      return win;
    },
    /* 按桥的消息口径发一条：source 必须是 window.parent，否则桥按来源校验丢弃 */
    post(type, payload, id) {
      win.dispatch('message', {
        source: win.parent,
        data: {
          channel: literalOf(bridgeSrc, 'var CHANNEL'),
          version: literalOf(bridgeSrc, 'var VERSION'),
          type,
          payload: payload || {},
          id,
        },
      });
    },
  };
}

/* ─────────────────────────── TK-166：通道/版本常量单源 ─────────────────────────── */
test('TK-166：桥侧通道/版本各留一份独立常量，与中央表同值', () => {
  assert.equal(literalOf(bridgeSrc, 'var CHANNEL'), BRIDGE_CONTRACT.channel, '桥的 channel 与中央表同值');
  assert.equal(literalOf(bridgeSrc, 'var VERSION'), BRIDGE_CONTRACT.version, '桥的 version 与中央表同值');
});

test('TK-166：面板侧 CHANNEL/VERSION 常量与桥侧相等（两侧相等断言）', () => {
  assert.equal(
    literalOf(clientSrc, 'const CHANNEL'),
    literalOf(bridgeSrc, 'var CHANNEL'),
    '面板注入脚本的 channel 与桥的 channel 必须相等，否则握手成功、右键菜单消息被忽略',
  );
  assert.equal(
    literalOf(clientSrc, 'const VERSION'),
    literalOf(bridgeSrc, 'var VERSION'),
    '面板注入脚本的 version 与桥的 version 必须相等',
  );
});

test('TK-166：注入脚本（错题本 / 右键菜单）不再出现通道与版本字面量，改由常量拼接', () => {
  const wbIdx = clientSrc.indexOf('const WB_INJECT =');
  const mkIdx = clientSrc.indexOf('const MK_INJECT =');
  assert.ok(wbIdx > 0 && mkIdx > wbIdx, '两段注入脚本锚点在位');
  const blocks = {
    WB_INJECT: clientSrc.slice(wbIdx, clientSrc.indexOf('/* 标记色与右键菜单的样式', wbIdx)),
    MK_INJECT: clientSrc.slice(mkIdx, mkIdx + 9000),
  };
  for (const [name, block] of Object.entries(blocks)) {
    assert.doesNotMatch(block, /"mlp-bridge"/, name + ' 里不该再有通道字面量');
    assert.doesNotMatch(block, /version:\s*1\b/, name + ' 里不该再有版本字面量');
    assert.doesNotMatch(block, /\.version !== 1\b/, name + ' 里不该再有版本比较字面量');
    assert.match(block, /' \+ CHANNEL/, name + ' 的通道由 CHANNEL 常量拼接');
    assert.match(block, /' \+ VERSION/, name + ' 的版本由 VERSION 常量拼接');
  }
});

test('TK-166：常量拼接产出的注入脚本与字面量版本逐字一致（消息名/载荷不动）', () => {
  /* 按引号跳读取到语句结尾的分号，把注入脚本表达式求值：得到的就是真正派发给正文的脚本文本 */
  function injectedScript(name, extras) {
    const head = 'const ' + name + ' = ';
    const idx = clientSrc.indexOf(head);
    assert.ok(idx >= 0, '找不到注入脚本 ' + name);
    let quote = '';
    let i = idx + head.length;
    for (; i < clientSrc.length; i += 1) {
      const ch = clientSrc[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === ';') break;
    }
    const expr = clientSrc.slice(idx + head.length, i);
    const keys = Object.keys(extras || {});
    // eslint-disable-next-line no-new-func
    const build = new Function('CHANNEL', 'VERSION', ...keys, 'return ' + expr);
    return build(
      literalOf(clientSrc, 'const CHANNEL'),
      literalOf(clientSrc, 'const VERSION'),
      ...keys.map((k) => extras[k]),
    );
  }

  const wb = injectedScript('WB_INJECT');
  assert.match(
    wb,
    /d\.channel !== "mlp-bridge" \|\| d\.version !== 1 \|\| d\.type !== "reply"/,
    '错题本回执校验仍是同一段握手判定',
  );
  assert.match(
    wb,
    /\{ channel: "mlp-bridge", version: 1, type: "wrongbook-add", id: id, payload: payload \}/,
    '错题本上报的通道/版本/消息名/载荷逐字不变',
  );

  const mk = injectedScript('MK_INJECT', { MK_CSS: '' });
  assert.match(
    mk,
    /window\.parent\.postMessage\(\{ channel: "mlp-bridge", version: 1, type: type,/,
    '右键菜单上报的通道/版本/消息名逐字不变',
  );
  assert.equal(
    mk.includes('channel: "mlp-bridge", version: 1, type: type, payload: payload || {}'),
    true,
    '右键菜单上报的载荷逐字不变',
  );
});

/* ─────────────────────── TK-59：三处 MLP.core 回退体删除 + 显式失败 ─────────────────────── */
test('TK-59：三处回退体已删除，缺阅读核心时显式失败', () => {
  const theme = functionBody(bridgeSrc, 'function applyTheme(theme)');
  assert.doesNotMatch(theme, /data-mlp-theme/, 'applyTheme 不再自带一份明暗写入');
  assert.doesNotMatch(theme, /setAttribute\('data-theme'/, 'applyTheme 不再自带一份 data-theme 写入');
  assert.match(theme, /window\.MLP && window\.MLP\.core/, '仍按阅读核心判定');
  assert.match(theme, /return false/, '缺阅读核心时显式失败');

  const pack = functionBody(bridgeSrc, 'function applyPack(pack)');
  assert.doesNotMatch(pack, /lecture-paper'/, 'applyPack 不再自带风格包白名单副本');
  assert.match(pack, /ok: false, pack: pack/, '缺阅读核心时显式失败并回带请求的 pack');

  const jump = functionBody(bridgeSrc, 'function jumpTo(target, behavior)');
  assert.doesNotMatch(jump, /layoutTop\(el\)/, 'jumpTo 不再自带一份滚动定位算式');
  assert.doesNotMatch(jump, /window\.scrollTo/, 'jumpTo 不再自己滚');
  assert.match(jump, /window\.MLP && window\.MLP\.core/, 'jumpTo 仍按阅读核心判定');
  assert.match(jump, /return false/, '缺阅读核心时显式失败');
});

test('TK-59：缺阅读核心时 theme-sync / pack-sync / jump 三条消息都回显式失败', () => {
  const world = createWorld({ blocks: [{ id: 'a1', blockId: 'b1', top: 0 }] });
  world.runBridge();
  assert.ok(
    world.sent.some((m) => m.type === 'ready'),
    '前置：桥启动后发过 ready',
  );
  world.post('theme-sync', { theme: 'dark' }, 'r1');
  world.post('pack-sync', { pack: 'host' }, 'r2');
  world.post('jump', { blockId: 'b1' }, 'r3');
  const reply = (id) => world.sent.filter((m) => m.type === 'reply' && m.id === id).pop();
  assert.equal(reply('r1').payload.ok, false, 'theme-sync 缺阅读核心时回 ok:false，不再偷偷写一份属性');
  assert.equal(reply('r2').payload.ok, false, 'pack-sync 缺阅读核心时回 ok:false');
  assert.equal(reply('r2').payload.pack, 'host', '回带请求的 pack，面板据此可提示');
  assert.equal(reply('r3').payload.ok, false, 'jump 缺阅读核心时回 ok:false');
  assert.equal(world.root.attributes['data-mlp-theme'], undefined, '正文根节点没有被写第二份明暗属性');
  assert.deepEqual(world.win.scrollCalls, [], '桥没有自己滚（定位只走阅读核心）');
});

test('TK-59：阅读核心在位时三条消息都走核心实现', () => {
  const world = createWorld({ blocks: [{ id: 'a1', blockId: 'b1', top: 0 }] });
  world.runBridge();
  world.runCore();
  const calls = { dark: [], pack: [], jump: [] };
  world.win.MLP = {
    core: {
      applyDark: (dark) => calls.dark.push(dark),
      applyPack: (pack) => {
        calls.pack.push(pack);
        return true;
      },
      readPack: () => 'lecture-paper',
      jumpTo: (el) => calls.jump.push(el && el.attributes && el.attributes['data-block-id']),
    },
  };
  world.post('theme-sync', { theme: 'dark' }, 'r1');
  world.post('pack-sync', { pack: 'host' }, 'r2');
  world.post('jump', { blockId: 'b1' }, 'r3');
  const reply = (id) => world.sent.filter((m) => m.type === 'reply' && m.id === id).pop();
  assert.deepEqual(calls.dark, [true], '明暗交给阅读核心（mlp-theme 与按钮 aria-pressed 一并处理）');
  assert.deepEqual(calls.pack, ['host'], '风格包交给阅读核心');
  assert.deepEqual(calls.jump, ['b1'], '定位交给阅读核心');
  assert.equal(reply('r2').payload.ok, true, 'pack-sync 回核心的执行结果');
  assert.equal(reply('r3').payload.ok, true, 'jump 回命中');
});

/* ────────────────────── TK-165：进度比例 scrollRatio 单源（E19） ────────────────────── */
test('TK-165：阅读核心导出 scrollRatio，比例算式只有这一份', () => {
  const exportsBlock = coreSrc.slice(coreSrc.indexOf('window.MLP.core = {'));
  assert.match(exportsBlock, /scrollRatio\s*:/, 'window.MLP.core 暴露 scrollRatio');
  const progressBody = functionBody(coreSrc, 'function initProgress()');
  assert.match(progressBody, /scrollRatio\(\)/, '进度条读同一份 scrollRatio');
  assert.doesNotMatch(progressBody, /scrollY \/ total/, '进度条不再自带算式');
  const reportBody = functionBody(bridgeSrc, 'function reportProgress()');
  assert.match(reportBody, /window\.MLP\.core\.scrollRatio\(\)/, '桥的 progress 上报读同一份 scrollRatio');
  assert.doesNotMatch(reportBody, /scrollY \/ total/, '桥不再自带算式');
});

test('TK-165：scrollRatio 的取值口径（夹到 0..1、没有可滚距离时为 0）', () => {
  const world = createWorld({ documentHeight: 3000, viewport: 1000, scrollY: 1000 });
  world.runCore();
  const ratio = world.win.MLP.core.scrollRatio;
  assert.equal(typeof ratio, 'function', 'scrollRatio 可调用');
  assert.equal(ratio(), 0.5, '滚到一半 → 0.5（可滚距离 3000-1000=2000）');
  world.win.scrollY = 0;
  assert.equal(ratio(), 0, '页首 → 0');
  world.win.scrollY = 9999;
  assert.equal(ratio(), 1, '越过底部 → 夹到 1');
  world.win.scrollY = -50;
  assert.equal(ratio(), 0, '负偏移 → 夹到 0');
  world.document.documentElement.scrollHeight = 500;
  world.win.scrollY = 100;
  assert.equal(ratio(), 0, '内容比视口还短（无可滚距离）→ 0');
});

test('TK-165：进度条与 scrollRatio 同口径（同一位置算出的比例一致）', () => {
  const world = createWorld({ documentHeight: 4000, viewport: 1000, scrollY: 1500 });
  world.runCore();
  const bar = world.document.getElementById('mlp-progress');
  assert.ok(bar, '进度条在位');
  world.win.dispatch('scroll', {});
  const expected = world.win.MLP.core.scrollRatio();
  assert.equal(
    bar.style.transform,
    'scaleX(' + expected.toFixed(4) + ')',
    '进度条宽度按 scrollRatio 画（0.5 → scaleX(0.5000)），实得 ' + bar.style.transform,
  );
  assert.equal(bar.style.transform, 'scaleX(0.5000)', '1500/(4000-1000) = 0.5');
});

/* ───────────────────── TK-54：独立页阅读进度记忆（reading-core 位置存取） ───────────────────── */
test('TK-54：独立页滚动停下 300ms 后写 mlp-progress:<讲次 key>', async () => {
  const storage = memoryStorage();
  const world = createWorld({
    standalone: true,
    storage,
    lectureKey: 'l3',
    blocks: [
      { id: 'l3-1', blockId: 'b1', top: 1200 },
      { id: 'l3-2', blockId: 'b2', top: 2600 },
    ],
    documentHeight: 4000,
    viewport: 1000,
    scrollY: 1300,
  });
  world.runCore();
  world.win.dispatch('scroll', {});
  await new Promise((resolve) => {
    setTimeout(resolve, 380);
  });
  const raw = storage.getItem('mlp-progress:l3');
  assert.ok(raw, '独立页要写进度键（契约 schema/bridge-protocol.md「进展上报」一节）');
  const saved = JSON.parse(raw);
  assert.equal(saved.blockId, 'b1', '记下当前块 id');
  assert.equal(saved.anchor, 'l3-1', '记下当前块锚点');
  assert.equal(
    saved.scrollRatio,
    Math.round(world.win.MLP.core.scrollRatio() * 10000) / 10000,
    '比例与 scrollRatio 同口径（落盘按四位小数，和 progress 上报同精度）',
  );
});

test('TK-54：重新打开独立页回到同一块（读到位置即定位）', () => {
  const seed = { 'mlp-progress:l3': JSON.stringify({ blockId: 'b2', anchor: 'l3-2', scrollRatio: 0.8 }) };
  const world = createWorld({
    standalone: true,
    storage: memoryStorage(seed),
    lectureKey: 'l3',
    blocks: [
      { id: 'l3-1', blockId: 'b1', top: 1200 },
      { id: 'l3-2', blockId: 'b2', top: 2600 },
    ],
    documentHeight: 4000,
    viewport: 1000,
    scrollY: 0,
  });
  world.runCore();
  assert.ok(world.win.scrollCalls.length > 0, '打开时按记忆定位一次，实得 ' + world.win.scrollCalls.length);
  const top = world.win.scrollCalls[world.win.scrollCalls.length - 1];
  /* UX-3 二轮（坐标参考系统一）：采样用「视口 30% 线」，恢复也必须把同一块放回 30% 线，
   * 即 scrollTop = 块顶 2600 − 1000×0.3 = 2300。旧口径（把块顶对到视口顶 → 2600）会让恢复后的
   * 30% 线落进下一块，之后每往返一次前进一块（4.5→4.6→4.7 的来源）。 */
  assert.equal(top, 2300, '块顶落在 30% 线（2600 − 300），实得 ' + top);
  assert.equal(top + 300 <= 2600 && top + 300 > 1200, true, '恢复后 30% 线仍落在同一块 b2 里');
});

test('TK-54：面板内嵌时（有父窗口）不写独立页进度键', async () => {
  const storage = memoryStorage();
  const world = createWorld({
    standalone: false,
    storage,
    lectureKey: 'l3',
    blocks: [{ id: 'l3-1', blockId: 'b1', top: 1200 }],
    documentHeight: 4000,
    viewport: 1000,
    scrollY: 1300,
  });
  world.runCore();
  world.win.dispatch('scroll', {});
  await new Promise((resolve) => {
    setTimeout(resolve, 380);
  });
  assert.equal(storage.getItem('mlp-progress:l3'), null, '嵌入态的进度由面板写 sidecar，阅读核心不再另写一份');
});
