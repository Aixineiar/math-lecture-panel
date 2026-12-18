/*
 * ESLint flat config（TK-46 / TK-133，dev 工具链·无产物检查模式，不自动修复）。
 * 检查范围：lint 脚本只传 src 下的 js 与 mjs，故排除项只写 src 内真实存在的目录：
 * node_modules 与 host vendor（字节相等镜像由 tests/host/tk27-vendor-selfcontain 锁定，
 * 源文件已在本门扫描，镜像不重复计警告，见 lead D26）。
 * 口径：代码为 host ESM 与 client 浏览器 loader（window/require/React 注入）混合形态，
 * no-undef 在混合 loader 下误报率高，故关闭；其余规则取内联最小保守集合，问题清单化输出。
 */

const IGNORE = [
  'src/**/node_modules/**',
  'src/plugin/host/vendor/**',
  /* TK-168-B：math-lecture 单包 vendor 同为字节相等镜像（vendor:check 门禁锁定），
   * 源文件已在本门扫描，镜像不重复计警告（D26 同口径）。 */
  'src/plugin/math-lecture/vendor/**',
];

const BROWSER_GLOBALS = {
  window: 'readonly',
  document: 'readonly',
  localStorage: 'readonly',
  sessionStorage: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  postMessage: 'readonly',
  parent: 'readonly',
  frames: 'readonly',
  location: 'readonly',
  navigator: 'readonly',
  React: 'readonly',
  require: 'readonly',
  module: 'readonly',
  globalThis: 'readonly',
  self: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  Blob: 'readonly',
  FileReader: 'readonly',
  fetch: 'readonly',
  process: 'readonly',
  Buffer: 'readonly',
  alert: 'readonly',
};

/* react-hooks 插件未 vendored（禁新增依赖、禁联网）：源片内联禁用指令引用的命名空间在此登记
 * 一条空规则，仅让规则 id 可解析，不启用任何 hooks deps 检查；不放宽既有规则。 */
const reactHooksShim = {
  rules: {
    'exhaustive-deps': {
      meta: { type: 'problem', docs: { description: 'react-hooks 插件占位空规则（未 vendored）' } },
      create() {
        return {};
      },
    },
  },
};

export default [
  { ignores: IGNORE },
  {
    files: ['src/**/*.js', 'src/**/*.mjs'],
    plugins: { 'react-hooks': reactHooksShim },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: BROWSER_GLOBALS,
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'react-hooks/exhaustive-deps': 'off',
    },
  },
];
