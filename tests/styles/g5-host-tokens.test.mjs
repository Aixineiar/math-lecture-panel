/* 阶段3 W5-G5（主题单源与嵌入态）TK-110 嵌入态宿主令牌跟随门禁。
 * 覆盖发现 T-Plugin-#5；核验卡 REVIEW-VERIFY TK-110；卡首选＝注入（独立态保留字面回退）。
 *
 * 清单单源：reading-core HOST_TOKENS 镜像 == 两份 pack.css + base.css 的 var(--dsw-alias-*) 引用并集；
 * build.mjs loadInputs 按实际内联 CSS 注入精确集（tests/build g5）。真跑 reading-core 验嵌入态写根
 * style、独立态跳过；桥 theme-sync/boot 与面板汇总加载都委托核心 syncHostTokens。
 *
 * 红线：既有测试只读，本文件只增断言；不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const coreSrc = read('src/template/runtime/reading-core.js');
const bridgeSrc = read('src/template/runtime/mlp-bridge.js');
const clientSrc = read('src/plugin/math-lecture/client.js'); /* D140 F1：新包 active 产物 */
const STYLES = 'src/template/styles/';

function aliasRefs(src) {
  return [...new Set([...src.matchAll(/var\(\s*(--dsw-alias-[a-z0-9-]+)/gi)].map((m) => m[1]))].sort();
}
function mirrorTokens() {
  const m = coreSrc.match(/\/\*__MLP_HOST_TOKENS__\*\/(\[[^\]]*\])/);
  assert.ok(m, 'reading-core 须有 HOST_TOKENS 镜像占位');
  return [...m[1].matchAll(/'(--[^']+)'/g)].map((x) => x[1]).sort();
}

test('TK-110：HOST_TOKENS 镜像等于风格源 var(--dsw-alias-*) 引用并集（清单单源）', () => {
  const union = aliasRefs(
    read(STYLES + 'host/pack.css') + read(STYLES + 'lecture-paper/pack.css') + read(STYLES + 'base.css'),
  );
  assert.ok(union.length >= 20, '风格源应引用至少 20 个宿主调色板令牌');
  assert.deepEqual(mirrorTokens(), union, 'HOST_TOKENS 镜像须与风格源引用并集逐字一致');
});

test('TK-110/task-18：reading-core 导出 syncHostTokens(tokens)，桥与面板都经 host-tokens 委托', () => {
  const exportBlock = coreSrc.slice(coreSrc.indexOf('window.MLP.core = {'));
  assert.match(exportBlock, /syncHostTokens\s*:/, '核心暴露 syncHostTokens');
  assert.match(coreSrc, /function syncHostTokens\(tokens\)/, '核心只应用桥传入 tokens');
  assert.match(bridgeSrc, /function syncHostTokens\(tokens\)/, '桥有委托 helper');
  assert.match(bridgeSrc, /case 'host-tokens':/, 'host-tokens 有桥消费分支');
  assert.match(bridgeSrc, /core\.syncHostTokens\(tokens\)/, '桥调核心实现');
  assert.doesNotMatch(bridgeSrc, /--dsw-alias-/, '桥不自带令牌清单字面量');
  assert.match(clientSrc, /function syncFrameHostTokens\(bridge\)/, '面板令牌 helper 入参改桥');
  assert.match(clientSrc, /readHostTokens\(\)/, '面板在宿主文档读计算值');
  assert.match(clientSrc, /bridge\.send\('host-tokens', \{ tokens: readHostTokens\(\) \}\)/, '令牌经 host-tokens 下发');
  /* UX-13 多实例重构后：汇总主题 effect 的 deps 为 [pack, theme]（book / lecture:<key> 各自独立实例），
   * 旧锚点 digestSrc 已不存在；切片范围与断言主体不变。 */
  const digestEffect = clientSrc.slice(
    clientSrc.indexOf('}, [pack, theme]);') - 320,
    clientSrc.indexOf('}, [pack, theme]);'),
  );
  assert.match(digestEffect, /syncFrameHostTokens\(bridge\)/, '汇总主题 effect 经桥同步令牌');
  assert.doesNotMatch(coreSrc + clientSrc, /window\.parent\.getComputedStyle/, '父页令牌直访零残留');
});

/* ── 真跑 reading-core.syncHostTokens：嵌入态写根 style，独立态跳过 ── */
function tokenWorld(embedded, parentValues) {
  const written = {};
  const root = {
    style: {
      setProperty(n, v) {
        written[n] = v;
      },
    },
    setAttribute() {},
    getAttribute: () => null,
    hasAttribute: () => false,
    removeAttribute() {},
  };
  const document_ = {
    readyState: 'loading',
    documentElement: root,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, style: {} }),
    body: { hasAttribute: () => false },
  };
  const parent = embedded
    ? {
        getComputedStyle: () => ({ getPropertyValue: (n) => parentValues[n] || '' }),
        document: { documentElement: {} },
      }
    : null;
  const win = {
    document: document_,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    scrollY: 0,
    innerHeight: 0,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
  };
  win.parent = embedded ? parent : win;
  win.window = win;
  return { written, win, document_ };
}

function withCore(w, fn) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  globalThis.window = w.win;
  globalThis.document = w.document_;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  try {
    // eslint-disable-next-line no-new-func
    new Function(coreSrc)();
    /* 核心函数在调用时动态读 window，须在装好的全局作用域内执行后再还原 */
    return fn(w.win.MLP.core);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  }
}

test('TK-110/task-18：桥传来的宿主令牌计算值写进 iframe 根 style（跟随宿主调色板）', () => {
  const values = { '--dsw-alias-bg-base': 'rgb(18, 18, 20)', '--dsw-alias-label-primary': 'rgb(240, 240, 242)' };
  const w = tokenWorld(true, values);
  withCore(w, (core) =>
    core.syncHostTokens({
      '--dsw-alias-bg-base': ' rgb(18, 18, 20) ',
      '--dsw-alias-label-primary': 'rgb(240, 240, 242)',
      '--dsw-alias-empty': '   ',
    }),
  );
  assert.equal(w.written['--dsw-alias-bg-base'], 'rgb(18, 18, 20)', '背景令牌取桥传值并去空白');
  assert.equal(w.written['--dsw-alias-label-primary'], 'rgb(240, 240, 242)', '文字令牌取桥传值');
  assert.equal(Object.keys(w.written).length, 2, '空值令牌不写（保留 CSS 字面回退）');
});

test('TK-110/task-18：未收到 host-tokens 时保留字面回退（REQ-4 单文件自包含）', () => {
  const w = tokenWorld(true, { '--dsw-alias-bg-base': 'rgb(18, 18, 20)' });
  withCore(w, (core) => core.syncHostTokens(null));
  assert.deepEqual(w.written, {}, '核心不自行读父页，令牌未下发时不写根 style');
});
