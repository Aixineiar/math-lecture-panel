/* UX-3 二轮（用户实测：页签往返一次，顶部从「例4.5」前进到「例4.6」，再来一次 4.7）：
 * 进度参考系统一后的行为级回归。
 *
 * 根因不是动画，是坐标参考系两套：
 *   采样 currentBlock()：取「视口 30% 线以上、文档序最后一块」；
 *   恢复 restoreProgress()：把该块顶边对到视口顶（anchorOffset）。
 * 同一个块先按 30% 线采样、再按顶边恢复，恢复后 30% 线自然落进下一块，下次再存就前进一块。
 * 本文件三段：
 *   A 往返 10 次，scrollTop 与「30% 线所在块」必须逐轮完全一致（旧口径必然单调前进）；
 *   B 隐藏期间（innerHeight=0）不采样不恢复，不得把压扁后的位置写进记录；
 *   C 注入到正文里的首帧定位脚本（data-mlp-start）与阅读核心同一口径：
 *     续读 line=0.3 把块顶放到 30% 线，显式跳转 line=0 把块顶放到视口顶。
 * 红线：不改 bridge 契约、不改 LS 键名，只读同一份 reading-core 源码真跑。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CORE_PATH = path.join(ROOT, 'src/template/runtime/reading-core.js');
const CLIENT_PATH = path.join(ROOT, 'src/plugin/math-lecture/client.js');
const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
const clientSrc = fs.readFileSync(CLIENT_PATH, 'utf8');

/* ── 最小 iframe 侧世界：scrollY 可变、rect 随 scrollY 变、scrollTo 会被夹到可滚范围内 ── */
function memoryStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map.entries()),
  };
}

function el(tag, extra) {
  const node = {
    tagName: String(tag).toUpperCase(),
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
    querySelector: () => null,
    querySelectorAll: () => [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
      return child;
    },
    getBoundingClientRect() {
      return { top: 0, left: 0, height: 0, width: 0 };
    },
    scrollHeight: 0,
    offsetTop: 0,
    offsetParent: null,
  };
  return Object.assign(node, extra || {});
}

/* blocks: [{ id, blockId, top, height }]，top 为文档坐标；viewport 与 docHeight 决定可滚范围 */
function createWorld(config = {}) {
  const cfg = Object.assign({ storage: null, blocks: [], docHeight: 12000, viewport: 800, scrollY: 0 }, config);
  const state = { scrollY: cfg.scrollY, innerHeight: cfg.viewport };
  const root = el('html');
  Object.defineProperty(root, 'scrollHeight', { get: () => cfg.docHeight });
  const blockEls = cfg.blocks.map((b) =>
    el('section', {
      id: b.id || '',
      attributes: { 'data-block-id': b.blockId },
      getBoundingClientRect() {
        return { top: b.top - state.scrollY, left: 0, height: b.height || 500, width: 600 };
      },
    }),
  );
  const listeners = new Map();
  const document_ = {
    readyState: 'complete',
    documentElement: root,
    documentElementStyle: root.style,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, ev) {
      for (const fn of Array.from(listeners.get(type) || [])) fn(ev || {});
    },
    getElementById: (id) => blockEls.find((node) => node.id === id) || null,
    querySelector(sel) {
      const m = String(sel || '').match(/^\[data-block-id="([^"]+)"\]$/);
      return m ? blockEls.find((node) => node.attributes['data-block-id'] === m[1]) || null : null;
    },
    querySelectorAll: (sel) => (sel === '[data-block-id]' ? blockEls : []),
    createElement: () => el('div'),
    createTextNode: (text) => ({ nodeType: 3, nodeValue: String(text) }),
    body: el('body'),
    head: el('head'),
  };
  const win = {
    get scrollY() {
      return state.scrollY;
    },
    set scrollY(value) {
      state.scrollY = Number(value) || 0;
    },
    get innerHeight() {
      return state.innerHeight;
    },
    set innerHeight(value) {
      state.innerHeight = Number(value) || 0;
    },
    document: document_,
    __MLP__: { lectureKey: 'l3' },
    MLP: undefined,
    scrollCalls: [],
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, ev) {
      for (const fn of Array.from(listeners.get(type) || [])) fn(ev || {});
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    scrollTo(arg) {
      const top = arg && typeof arg === 'object' ? arg.top : arg;
      const max = Math.max(0, cfg.docHeight - state.innerHeight);
      state.scrollY = Math.min(max, Math.max(0, Math.round(Number(top) || 0)));
      win.scrollCalls.push(state.scrollY);
    },
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
  };
  win.parent = win; /* 独立页：阅读核心的进度记忆只在 window.parent === window 时启用 */
  win.window = win;

  globalThis.window = win;
  globalThis.document = document_;
  Object.defineProperty(globalThis, 'localStorage', {
    value: cfg.storage || memoryStorage(),
    configurable: true,
    writable: true,
  });
  globalThis.getComputedStyle = () => ({ scrollMarginTop: '0px', getPropertyValue: () => '' });
  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};
  // eslint-disable-next-line no-new-func
  new Function(coreSrc)();

  return { win, document_, blockEls, cfg, state };
}

/* 当前 30% 线所在块（与 reading-core 的 currentBlock 同一判据，测试侧独立实现一份） */
function blockAtLine(world) {
  const line = world.win.scrollY + world.win.innerHeight * 0.3;
  let current = null;
  for (const b of world.cfg.blocks) {
    if (b.top <= line) current = b;
    else break;
  }
  return current;
}

test('UX-3 A：页签往返 10 次，scrollTop 与 30% 线所在块必须逐轮完全一致', () => {
  /* 真实讲义的块（例题/小节）大多比「视口 30% 线」（800×0.3 = 240px）矮：
   * 块高小于这条线时，把块顶对到视口顶的恢复方式必然让 30% 线跨进后面的块。 */
  const blocks = [
    { id: 'l3-1', blockId: 'b1', top: 0, height: 150 },
    { id: 'l3-2', blockId: 'b2', top: 150, height: 130 },
    { id: 'l3-3', blockId: 'b3', top: 280, height: 170 },
    { id: 'l3-4', blockId: 'b4', top: 450, height: 140 },
    { id: 'l3-5', blockId: 'b5', top: 590, height: 120 },
    { id: 'l3-6', blockId: 'b6', top: 710, height: 160 },
    { id: 'l3-7', blockId: 'b7', top: 870, height: 130 },
    { id: 'l3-8', blockId: 'b8', top: 1000, height: 180 },
    { id: 'l3-9', blockId: 'b9', top: 1180, height: 140 },
    { id: 'l3-10', blockId: 'b10', top: 1320, height: 150 },
    { id: 'l3-11', blockId: 'b11', top: 1470, height: 130 },
    { id: 'l3-12', blockId: 'b12', top: 1600, height: 170 },
    { id: 'l3-13', blockId: 'b13', top: 1770, height: 140 },
    { id: 'l3-14', blockId: 'b14', top: 1910, height: 160 },
    { id: 'l3-15', blockId: 'b15', top: 2070, height: 150 },
    { id: 'l3-16', blockId: 'b16', top: 2220, height: 170 },
  ];
  const storage = memoryStorage();
  const world = createWorld({ blocks, storage, docHeight: 9000, viewport: 800, scrollY: 1700 });
  const core = world.win.MLP.core;

  assert.ok(core.saveProgress, '接缝暴露 saveProgress（只增）');
  assert.ok(core.restoreProgress, '接缝暴露 restoreProgress（只增）');
  assert.equal(core.progressLine, 0.3, '参考线唯一常量 0.3，采样与恢复共用');

  /* 用户读到的那一屏：30% 线 = 1700 + 240 = 1940，落在 b14（1910..2070） */
  const firstBlock = blockAtLine(world);
  assert.equal(firstBlock.blockId, 'b14', '前置：起点在 b14');
  assert.equal(core.saveProgress(), true, '首次采样成功');

  const seen = [];
  for (let round = 1; round <= 10; round += 1) {
    /* 切走：离开这一讲，滚到别处（模拟用户在第 2 讲看到的位置） */
    world.win.scrollY = 5400;
    /* 切回来：按记录恢复到同一位置 */
    assert.equal(core.restoreProgress(), true, `第 ${round} 次恢复成功`);
    const restoredTop = world.win.scrollY;
    const restoredBlock = blockAtLine(world).blockId;
    seen.push({ round, restoredTop, restoredBlock });
    /* 恢复后立刻再采样一次，作为下一轮的记录（真机上就是切走后正文自己上报的那一步） */
    core.saveProgress();
  }

  const tops = seen.map((item) => item.restoredTop);
  const ids = seen.map((item) => item.restoredBlock);
  assert.deepEqual(new Set(tops).size, 1, '10 次往返 scrollTop 必须完全一致，实得 ' + JSON.stringify(tops));
  assert.deepEqual(new Set(ids).size, 1, '10 次往返 30% 线所在块必须完全一致，实得 ' + JSON.stringify(ids));
  assert.equal(ids[0], firstBlock.blockId, '恢复后仍停在采样时的那一块（不前进也不后退）');
  assert.equal(tops[0], 1670, '恢复位置把 b14 的顶边放到 30% 线（1910 − 240 = 1670），实得 ' + tops[0]);
  /* 恢复出的位置，其 30% 线必须仍落在 b14 里：1910 <= top+240 < 2070 */
  const line = tops[0] + 240;
  assert.ok(line >= 1910 && line < 2070, '30% 线仍在 b14 内（1910..2070），实得 ' + line);
});

test('UX-3 A 对照：按块顶恢复（参考线不一致）必然单调前进——旧口径的红线', () => {
  /* 独立复刻旧口径：采样 30% 线、恢复把块顶对到视口顶。
   * 块高＜30% 线时，每次往返都会跨过一块甚至几块——这就是 4.5→4.6→4.7 的成因。
   * 本用例是「根因存在」的活证据，与上一条形成前后对照；实现里不能再出现这种组合。 */
  const blocks = [];
  let top = 0;
  for (let i = 1; i <= 20; i += 1) {
    const height = 120 + ((i * 37) % 60); /* 120..180 之间，均小于 240 的 30% 线 */
    blocks.push({ id: 'k' + i, blockId: 'b' + i, top, height });
    top += height;
  }
  const viewport = 800;
  let scrollY = 1700;
  const walk = [];
  for (let round = 0; round < 10; round += 1) {
    const line = scrollY + viewport * 0.3;
    let current = blocks[0];
    for (const b of blocks) if (b.top <= line) current = b;
    walk.push(current.blockId);
    scrollY = current.top; /* 旧口径：块顶对到视口顶 */
  }
  const order = (id) => Number(String(id).slice(1));
  const nonDecreasing = walk.every((id, i) => i === 0 || order(id) >= order(walk[i - 1]));
  assert.equal(order(walk[9]) > order(walk[0]), true, '旧口径 10 次往返后明显前进，实得 ' + walk.join('→'));
  assert.equal(nonDecreasing, true, '旧口径逐轮不回头（到末块后饱和），实得 ' + walk.join('→'));
});

test('UX-3 B：隐藏期间（innerHeight=0）不采样不恢复，记录不被写脏', () => {
  const blocks = [
    { id: 'l3-1', blockId: 'b1', top: 0, height: 900 },
    { id: 'l3-2', blockId: 'b2', top: 900, height: 1100 },
    { id: 'l3-3', blockId: 'b3', top: 2000, height: 1200 },
  ];
  const storage = memoryStorage();
  const world = createWorld({ blocks, storage, docHeight: 6000, viewport: 800, scrollY: 1200 });
  const core = world.win.MLP.core;
  core.saveProgress();
  const before = storage.getItem('mlp-progress:l3');
  assert.ok(before, '正常态写出了记录');
  assert.equal(JSON.parse(before).blockId, 'b2', '正常态记的是 b2');

  /* 面板把承载层 display:none：视口塌成 0，滚动位置被浏览器夹回（这里直接模拟两个症状） */
  world.win.innerHeight = 0;
  world.win.scrollY = 0;
  assert.equal(core.saveProgress(), false, 'innerHeight=0 时拒绝采样');
  assert.equal(storage.getItem('mlp-progress:l3'), before, '记录一个字节都没变');
  assert.equal(core.restoreProgress(), false, '视口没量出来时不恢复（否则会按错误口径滚一次）');

  /* 视口回来：记录仍在，恢复照旧 */
  world.win.innerHeight = 800;
  assert.equal(core.restoreProgress(), true, '视口回来后恢复成功');
  assert.equal(blockAtLine(world).blockId, 'b2', '恢复的仍是 b2，没被隐藏期间写脏');
});

test('UX-3 C：首帧定位脚本与阅读核心同一口径（续读 30% 线 / 显式跳转块顶）', () => {
  /* 从入库产物里取真正会用到的 startPositionScript 输出，而不是另抄一份 */
  assert.match(clientSrc, /function startPositionScript\(start\)/, 'startPositionScript 在位');
  assert.match(clientSrc, /L>0\?window\.innerHeight\*L:off\(\)/, '参考线由 line 参数决定（0.3 或视口顶）');
  assert.match(clientSrc, /data-mlp-start/, '首帧定位脚本带 data-mlp-start 标记');
  assert.match(clientSrc, /window\.scrollTo\(\{top:y,behavior:"instant"\}\)/, '定位走即时，不播动画');
  assert.match(coreSrc, /var PROGRESS_LINE = 0\.3/, '阅读核心的参考线是同一个 0.3');
  assert.match(coreSrc, /function lineOffset\(\)/, '采样线由 lineOffset 单点计算');
  assert.match(coreSrc, /function scrollTopForLine\(/, '恢复线由 scrollTopForLine 单点计算');
  /* 恢复不得再出现「块顶 − anchorOffset」这种另一条参考线 */
  const restore = coreSrc.slice(coreSrc.indexOf('function restoreProgress()'));
  const restoreBody = restore.slice(0, restore.indexOf('function initProgressMemory'));
  assert.doesNotMatch(restoreBody, /anchorOffset/, '恢复路径里不许再出现 anchorOffset（那是块顶口径）');
  assert.match(restoreBody, /scrollTopForLine/, '恢复按 30% 线换算');
});
