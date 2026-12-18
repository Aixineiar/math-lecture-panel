/* Node 侧探针夹具（2026-12-01 审查阶段 · TK-3/7/18/30 复现测试用）。
 *
 * client.js 是宿主 webview 里的单闭包 bundle：只有 __mlpTest 里点名的纯函数能直接取到，
 * 组件体内的函数（closeDoc / openBookmarkDraft / renderDocBody）与工厂级函数（hostComp /
 * digestDocument）都在闭包深处。Node 无渲染环境，client-fixture.mjs 的 React 桩不会执行组件体，
 * 所以这里用两种只读手法把它们取出来执行同一份源码：
 *
 * 1) loadInstrumentedClient({ expose })：把 client.js 源码里 `__mlpTest: {` 之后临时补上若干
 *    工厂级函数名，再按入口形状改写成赋值表达式执行。浏览器侧行为不变（只影响本进程的内存副本），
 *    取回 factory 后仍用与 client-fixture 同款的宿主桩调用。
 *
 * 2) extractCallback / extractFunction + callWithScope：从源码里切出一个函数的参数表与函数体，
 *    再用桩作用域现场 eval。桩作用域就是该函数在闭包里看见的那些 ref / setter，逐个显式给出，
 *    所以执行的是真实逻辑（不是另写一份模型）。
 *
 * 局限：切函数体用的括号扫描只处理单双引号、模板串与注释；本文件用到的三个函数里没有带
 * ${} 插值的模板串。锚点找不到时抛错并指名字，源码结构变动会立刻暴露而不是静默。
 * 不写盘、不读 data/。 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROBE_CLIENT_PATH = path.resolve(__dirname, '../../src/plugin/math-lecture/client.js');

let sourceCache = null;

export function clientSource() {
  if (sourceCache == null) sourceCache = readFileSync(PROBE_CLIENT_PATH, 'utf8');
  return sourceCache;
}

/* 与 client-fixture.mjs 同口径的 React 桩，另补 forwardRef：宿主 primitives 里的 Input/Button
 * 是 x.forwardRef(...) 产物，typeof 为 object。 */
export const PROBE_REACT_STUB = {
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  createElement: () => null,
  memo: (fn) => fn,
  forwardRef: (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render }),
};

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

/* Node 的全局 localStorage 是懒加载 getter，读一次会打 ExperimentalWarning（未给 --localstorage-file 时还会抛）。
 * 这里只查属性描述符、不去读值；没有可用的普通属性就换成内存实现。 */
function ensureGlobalStorage() {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  if (desc && !desc.get) return;
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage(),
      configurable: true,
      writable: true,
    });
  } catch (err) {
    /* 宿主锁死该属性：readLS 内部有 try/catch，够用 */
  }
}

/* 执行插桩后的 client.js 源码，取回 factory 的导出对象。
 * opts.expose：要临时补进 __mlpTest 的工厂级函数名（hostComp / digestDocument / digestScaleBudget …）
 * opts.primitives：宿主 primitives 表（null 表示宿主没有这个包，走插件自己的回退路径） */
export function loadInstrumentedClient(opts = {}) {
  const expose = opts.expose || [];
  const react = opts.react || PROBE_REACT_STUB;
  const primitives = Object.prototype.hasOwnProperty.call(opts, 'primitives') ? opts.primitives : null;
  const src = clientSource();

  const seam = '__mlpTest: {';
  if (src.indexOf(seam) === -1) throw new Error('client.js 里找不到 __mlpTest 接缝字面量，插桩探针需要更新锚点');
  const injected = expose.length ? src.replace(seam, seam + '\n        ' + expose.join(', ') + ',') : src;

  /* 入口只有一条顶层语句：window.__ModuleLoader__.load({...})。改成赋值表达式即可在 Node 里拿到同一个对象字面量。 */
  const wrapped = injected.replace(/window\.__ModuleLoader__\.load\(/, 'globalThis.__MLP_PROBE_MODULE__ = (');
  if (wrapped === injected) throw new Error('client.js 入口形状变了：找不到 window.__ModuleLoader__.load(');

  if (!globalThis.window) globalThis.window = {};
  ensureGlobalStorage();
  new Function(wrapped)();

  const mod = globalThis.__MLP_PROBE_MODULE__;
  const requireStub = (name) => {
    if (name === 'react') return react;
    if (name === '@deepseek-ai/dsh-client-ui-primitives') {
      if (primitives) return primitives;
      throw new Error('probe: 本用例未提供 primitives 表');
    }
    throw new Error('probe stub missing: ' + name);
  };
  const factoryExport = mod.factory(requireStub);
  return { mod, factoryExport, helpers: factoryExport.__mlpTest || null };
}

/* 括号扫描：跳过字符串与注释，返回 openIdx 处 { 对应的函数体与结束位置 */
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
      if (depth === 0) return { body: text.slice(openIdx + 1, i), end: i + 1 };
    }
    i += 1;
  }
  throw new Error('大括号未闭合：起点 ' + openIdx);
}

function splitParams(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  return text
    .replace(/^\(/, '')
    .replace(/\)$/, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/* 抽 `const NAME = useCallback((args) => { ... }, [deps]);` 的函数体与参数表 */
export function extractCallback(name, source = clientSource()) {
  const head = 'const ' + name + ' = useCallback(';
  const idx = source.indexOf(head);
  if (idx < 0) throw new Error('找不到锚点「' + head + '」，client.js 结构变动后需要更新探针');
  const after = source.slice(idx + head.length);
  const arrow = after.indexOf('=>');
  if (arrow < 0) throw new Error(name + '：不是箭头函数，探针不适用');
  const params = splitParams(after.slice(0, arrow));
  const openAbs = idx + head.length + after.indexOf('{', arrow);
  return { params, body: balancedBraces(source, openAbs).body };
}

/* 抽 `function NAME(args) { ... }` 的函数体与参数表 */
export function extractFunction(name, source = clientSource()) {
  const head = 'function ' + name + '(';
  const idx = source.indexOf(head);
  if (idx < 0) throw new Error('找不到锚点「' + head + '」，client.js 结构变动后需要更新探针');
  const parenOpen = idx + head.length - 1;
  const parenClose = source.indexOf(')', parenOpen);
  const params = splitParams(source.slice(parenOpen + 1, parenClose));
  const open = source.indexOf('{', parenClose);
  return { params, body: balancedBraces(source, open).body };
}

/* 用桩作用域现场构造该函数：作用域键成为构造期的形参，函数体里的自由标识符由它们解析。
 * 作用域里没给出的标识符会抛 ReferenceError，报错直接指出缺哪一个。 */
export function makeScopedFunction(extracted, scope) {
  const keys = Object.keys(scope);
  const build = new Function(
    ...keys,
    'return function (' + extracted.params.join(', ') + ') {\n' + extracted.body + '\n};',
  );
  return build(...keys.map((k) => scope[k]));
}

export function callWithScope(extracted, scope, args = []) {
  return makeScopedFunction(extracted, scope)(...args);
}
