/* 阶段3 W5-G5（主题单源与嵌入态）TK-60 结构单源门禁：明暗三属性写入收敛 ROOT_THEME_WRITER。
 * 覆盖发现 D2-#5；核验卡 REVIEW-VERIFY TK-60；决策 lead D28（client 无构建注入面走字面量+镜像断言）。
 *
 * 五处消费共用一份属性集写入：reading-core.applyDark（build 期注入）、chrome 引导脚本（镜像）、
 * client.applyDigestTheme 与汇总首帧封条（镜像 + toString 拼接）、preview（删自绘回退走 MLP.core）。
 * 本门禁锁三处镜像与 shared/constants.mjs ROOT_THEME_WRITER 逐字相等，并真跑 reading-core 验写入。
 *
 * 红线：既有测试只读，本文件只增断言；不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_THEME_WRITER } from '../../src/shared/constants.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const coreSrc = read('src/template/runtime/reading-core.js');
const chromeSrc = read('src/template/styles/chrome.template.html');
const clientSrc = read('src/plugin/math-lecture/client.js'); /* D140 F1：新包 active 产物 */
const previewSrc = read('src/template/styles/preview.html');

/* 取紧凑写入函数源码：从 function(r,d){ 起，到第一处 }}（函数体与函数两层闭合）止。 */
function extractWriter(src, label) {
  const idx = src.indexOf('function(r,d){r.setAttribute("data-mlp-theme"');
  assert.ok(idx >= 0, label + ' 里找不到明暗写入函数镜像');
  const end = src.indexOf('}}', idx);
  assert.ok(end > idx, label + ' 写入函数未闭合');
  return src.slice(idx, end + 2);
}

test('TK-60：ROOT_THEME_WRITER 恰写三属性，属性集就是明暗唯一开关', () => {
  assert.match(ROOT_THEME_WRITER, /^function\(r,d\)\{/);
  for (const attr of ['data-mlp-theme', 'data-theme', 'data-ds-dark-theme']) {
    assert.ok(ROOT_THEME_WRITER.includes('"' + attr + '"'), '写入器须覆盖 ' + attr);
  }
  assert.match(ROOT_THEME_WRITER, /removeAttribute\("data-ds-dark-theme"\)/, '亮色须移除宿主暗色标记');
  /* 属性集收敛：写入器里不再出现第四种根属性 */
  const attrs = [...ROOT_THEME_WRITER.matchAll(/setAttribute\("([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(attrs)].sort(), ['data-ds-dark-theme', 'data-mlp-theme', 'data-theme']);
});

test('TK-60：reading-core / chrome 模板 / client 三处镜像与共享常量逐字相等', () => {
  assert.equal(extractWriter(coreSrc, 'reading-core.js'), ROOT_THEME_WRITER, 'reading-core 镜像漂移');
  assert.equal(extractWriter(chromeSrc, 'chrome.template.html'), ROOT_THEME_WRITER, 'chrome 模板镜像漂移');
  assert.equal(extractWriter(clientSrc, 'client.js'), ROOT_THEME_WRITER, 'client 镜像漂移');
});

test('TK-60/task-18：reading-core.applyDark 与 client 汇总封条仍同一份写入器，主题经桥下发', () => {
  const applyDark = coreSrc.slice(
    coreSrc.indexOf('function applyDark(dark)'),
    coreSrc.indexOf('function initThemeToggle()'),
  );
  assert.match(applyDark, /writeRootTheme\(root, dark\)/, 'applyDark 调单源写入器');
  assert.doesNotMatch(applyDark, /setAttribute\('data-mlp-theme'/, 'applyDark 不再自带一份属性写入');
  assert.doesNotMatch(applyDark, /localStorage\./, '正文不再写 localStorage 主题');
  const digestInject = clientSrc.slice(
    clientSrc.indexOf('function digestDocument('),
    clientSrc.indexOf('function digestScaleBudget('),
  );
  assert.match(digestInject, /writeRootTheme\.toString\(\)/, '汇总首帧封条拼同一份写入器源码');
  assert.match(clientSrc, /bridge\.send\('theme-sync', \{ theme/, '面板明暗经桥 theme-sync 下发');
  assert.match(clientSrc, /\('\s*\+\s*writeRootTheme\.toString\(\)\s*\+\s*'\)\(r,'/, '汇总首帧封条拼同一份写入器源码');
});

test('TK-60：preview 删自绘回退，明暗只走 MLP.core.applyDark', () => {
  assert.doesNotMatch(previewSrc, /toggleAttribute\('data-ds-dark-theme'/, 'preview 自绘回退已删');
  const pvTheme = previewSrc.slice(previewSrc.indexOf("getElementById('pv-theme')"));
  assert.match(pvTheme, /window\.MLP\.core\.applyDark\(!dark\)/, 'preview 直接要求阅读核心');
  assert.doesNotMatch(pvTheme, /else\s*\{/, 'preview 不再留回退分支');
});

/* ── 真跑 reading-core：applyDark 经单源写入器落三属性 + 落盘 + 按钮 aria ── */
function coreWorld() {
  const attrs = {};
  const store = new Map();
  const toggle = {
    attributes: {},
    setAttribute(n, v) {
      this.attributes[n] = String(v);
    },
  };
  const root = {
    setAttribute(n, v) {
      attrs[n] = String(v);
    },
    getAttribute(n) {
      return Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null;
    },
    hasAttribute(n) {
      return Object.prototype.hasOwnProperty.call(attrs, n);
    },
    removeAttribute(n) {
      delete attrs[n];
    },
  };
  const document_ = {
    readyState: 'loading',
    documentElement: root,
    getElementById: (id) => (id === 'mlp-theme-toggle' ? toggle : null),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, style: {} }),
    body: { hasAttribute: () => false },
  };
  const win = {
    document: document_,
    parent: null,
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
  win.parent = win; /* 独立态：不触发嵌入态令牌跟随 */
  win.window = win;
  return { attrs, store, toggle, root, win, document_ };
}

test('TK-60/task-18：reading-core.applyDark 真跑——三属性同写、按钮 aria 一致，不落正文存储', () => {
  const w = coreWorld();
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  globalThis.window = w.win;
  globalThis.document = w.document_;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (w.store.has(k) ? w.store.get(k) : null),
      setItem: (k, v) => w.store.set(k, String(v)),
      removeItem: (k) => w.store.delete(k),
    },
  });
  try {
    // eslint-disable-next-line no-new-func
    new Function(coreSrc)();
    const core = w.win.MLP.core;
    core.applyDark(true);
    assert.equal(w.attrs['data-mlp-theme'], 'dark');
    assert.equal(w.attrs['data-theme'], 'dark');
    assert.equal(w.attrs['data-ds-dark-theme'], '');
    assert.equal(w.store.size, 0, '正文不写 mlp-theme 主题存储');
    assert.equal(w.toggle.attributes['aria-pressed'], 'true');
    core.applyDark(false);
    assert.equal(w.attrs['data-mlp-theme'], 'light');
    assert.equal(w.attrs['data-theme'], 'light');
    assert.equal(w.root.hasAttribute('data-ds-dark-theme'), false);
    assert.equal(w.toggle.attributes['aria-pressed'], 'false');
    assert.equal(w.store.size, 0, '亮色路径同样不写正文存储');
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  }
});
