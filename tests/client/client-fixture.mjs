/* 客户端纯逻辑测试夹具（TK-7/8/22/88 等）。
 * client.js 运行在宿主 webview 的 `window.__ModuleLoader__` 模块表里；Node 下用桩装载：
 * 捕获 loader 收到的模块描述符，再以最小 React 桩调用 factory，取回内部暴露的 __mlpTest
 * 纯逻辑接缝（不渲染面板、不碰 RPC/数据目录）。
 * 约定见 tests/README.md；本夹具不写盘、不读 data/。 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildClientSource } from '../../tools/dev/build-client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/* D140 F1：测试被测对象＝active 新包 client.js（@aixineiar/math-lecture）；旧包 client.js 为
 * MERGE 回滚锚点产物，不再被测试重建（build:client:legacy 仅显式回滚演练用）。 */
export const CLIENT_PATH = path.resolve(__dirname, '../../src/plugin/math-lecture/client.js');
const NEW_SRC_ROOT = path.resolve(__dirname, '../../src/plugin/math-lecture/src');
const NEW_PKG = '@aixineiar/math-lecture';

const ReactStub = {
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  createElement: () => null,
};

/* Node 无 localStorage：readLS 内部有 try/catch 回退，这里补一份内存桩便于主题偏好回退用例 */
const memoryStorage = {
  _m: new Map(),
  getItem(key) {
    return this._m.has(key) ? this._m.get(key) : null;
  },
  setItem(key, value) {
    this._m.set(key, String(value));
  },
  removeItem(key) {
    this._m.delete(key);
  },
};

let cached = null;

export async function loadClientModule() {
  if (cached) return cached;
  /* TK-168：夹具消费受控生成物；源片变化但未构建时立即判红，避免测试读取陈旧 client.js。 */
  const expected = buildClientSource({ srcRoot: NEW_SRC_ROOT, pkg: NEW_PKG }).source;
  const actual = readFileSync(CLIENT_PATH, 'utf8');
  if (actual !== expected)
    throw new Error('新包 client.js 与 client.parts.json 源片构建结果不一致：请运行 npm run build:client');
  const mods = [];
  globalThis.window = {
    __ModuleLoader__: {
      load(mod) {
        mods.push(mod);
      },
    },
  };
  globalThis.localStorage = memoryStorage;
  await import(pathToFileURL(CLIENT_PATH).href);
  const mod = mods[0];
  const stubRequire = (name) => {
    if (name === 'react') return ReactStub;
    /* 宿主 primitives 在 factory 内本就包 try/catch，取不到时降级为 null */
    throw new Error('stub missing: ' + name);
  };
  const factoryExport = mod.factory(stubRequire);
  cached = { mod, factoryExport, helpers: factoryExport.__mlpTest || null };
  return cached;
}

export function resetMemoryStorage() {
  memoryStorage._m.clear();
}
