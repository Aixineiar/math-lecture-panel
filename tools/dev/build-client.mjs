/* TK-167 E18 / TK-140 + TK-168-A1：client 单闭包构建。
 * 16 个闭包源片只由 client.parts.json 显式定序；拼接后再注入内容指纹戳、WB_DIFF 与 RPC 投影。 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DIFFICULTY } from '../../src/shared/constants.mjs';
import { MATH_SUBJECT } from '../../src/math/subject.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS, panelRemoteMethods } from '../../src/math/operations.mjs';
import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const acorn = require(path.join(ROOT, 'tools/dev/node_modules/acorn'));
const CLIENT_ROOT = path.join(ROOT, 'src/plugin/client');
export const CLIENT_DIR = path.join(CLIENT_ROOT, 'src');
export const PARTS_PATH = path.join(CLIENT_ROOT, 'client.parts.json');
export const CLIENT_PATH = path.join(CLIENT_ROOT, 'client.js');
const AI_BUS_PATH = path.join(ROOT, 'src/engine/node/ai-bus.mjs');

const LOADER_HEADER = `/* 高数讲义面板 · Client UI
 *
 * 本文件由 client.parts.json 与 src/** 受控生成，请运行 npm run build:client。
 * 结构：侧栏入口（sidebar.panellist）打开主面板（main，key=math-lecture）。
 * 数据：全部经 ctx.remote.mathLecture 取用（Host bundle 提供），面板不在运行时解析原始 HTML。
 * 正文：iframe 加载 out/ 下的自包含单文件，用 Blob URL；双向通信走 postMessage 桥，
 *       消息格式与来源校验对齐 src/template/runtime/mlp-bridge.js 与 schema/bridge-protocol.md。
 *       面板内嵌入时对单文件 HTML 做字符串注入：隐藏正文自带的目录与两枚浮动开关，
 *       目录与风格/明暗统一由面板侧栏和顶栏提供（独立打开单文件时不受影响）。
 * 控件：样式一律用宿主 --dsw-alias-* 令牌。宿主 dsh-client-ui-primitives 按包名尝试取用，
 *       取不到时退回本文件自带的小控件（primitives 随构建改名，硬绑会连带整块面板空白）。
 * 布局：侧栏两级目录（15 讲 ↔ 讲内块目录）、可收起的工具栏、面板内全屏，
 *       全屏同时收起 DSH 自己的侧栏（ctx.layout.toggleSidebar），状态写 localStorage（见 LS）。
 * 汇总：页签「汇总」把全部题目排成一页，走 Host 的 renderDigest(filter)/renderDigestChunk(cursor)，
 *       超过 8 MiB 时按讲次边界分片、逐片拼接后用 iframe.srcdoc 上屏（srcdoc 与面板同源，
 *       可直接读 contentDocument，题目块点击回跳正文）。
 */
window.__ModuleLoader__.load({
  id: '@local/math-lecture-panel',
  factory(require) {
`;

function walkJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function portable(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

export function validateClientParts({ sourceRoot = CLIENT_DIR, manifestPath = PARTS_PATH } = {}) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest || !Array.isArray(manifest.parts)) throw new Error('client parts manifest must contain a parts array');
  const seen = new Set();
  for (const rel of manifest.parts) {
    if (
      typeof rel !== 'string' ||
      !rel ||
      path.isAbsolute(rel) ||
      rel.includes('\\') ||
      portable(sourceRoot, path.resolve(sourceRoot, rel)) !== rel ||
      rel.split('/').includes('..')
    ) {
      throw new Error(`invalid client part path: ${rel}`);
    }
    if (seen.has(rel)) throw new Error(`duplicate client part: ${rel}`);
    seen.add(rel);
    const full = path.join(sourceRoot, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error(`missing client part: ${rel}`);
    const text = fs.readFileSync(full, 'utf8');
    if (!text.trim()) throw new Error(`empty client part: ${rel}`);
    if (/window\.__ModuleLoader__\.load\s*\(/.test(text)) throw new Error(`multiple loader shells: ${rel}`);
    if (/^\s*(?:import|export)\s/m.test(text))
      throw new Error(`runtime import/export is forbidden in client part: ${rel}`);
  }
  const actual = walkJs(sourceRoot).map((file) => portable(sourceRoot, file));
  for (const rel of actual) {
    if (!seen.has(rel)) throw new Error(`unlisted client part: ${rel}`);
  }
  return { parts: [...manifest.parts], actual };
}

function indentPart(text) {
  const ast = acorn.parse(text, { ecmaVersion: 'latest', locations: true, allowReturnOutsideFunction: true });
  const rawLines = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'TemplateElement') {
      for (let line = node.loc.start.line + 1; line <= node.loc.end.line; line += 1) rawLines.add(line);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(ast);
  return text
    .split('\n')
    .map((line, index) => (line && !rawLines.has(index + 1) ? '    ' + line : line))
    .join('\n');
}

export function assembleClient(options = {}) {
  const { sourceRoot = CLIENT_DIR, manifestPath = PARTS_PATH } = options;
  const { parts } = validateClientParts({ sourceRoot, manifestPath });
  const body = parts
    .map((rel) => {
      const text = fs
        .readFileSync(path.join(sourceRoot, rel), 'utf8')
        .replace(/^\/\* eslint-disable no-unused-vars[^\n]*\n/, '')
        .trimEnd();
      if (rel !== '150-apply-test-seam.js') return text;
      const prefix = 'function applyTestSeam() {';
      const wrapperStart = text.indexOf(prefix);
      if (wrapperStart < 0 || !text.endsWith('}')) throw new Error('apply/test seam wrapper is invalid');
      return text
        .slice(wrapperStart + prefix.length, -1)
        .split('\n')
        .map((line) => (line.startsWith('  ') ? line.slice(2) : line))
        .join('\n')
        .trim();
    })
    .map((text) => indentPart(text))
    .join('\n\n');
  const source = LOADER_HEADER + body + '\n  },\n});\n';
  const loaders = source.match(/window\.__ModuleLoader__\.load\s*\(/g) || [];
  const factories = source.match(/\bfactory\(require\) \{/g) || [];
  if (loaders.length !== 1 || factories.length !== 1)
    throw new Error('client assembly must contain exactly one loader and factory');
  return source;
}

function parseArgs(argv) {
  const args = { input: CLIENT_PATH, out: null, srcRoot: CLIENT_DIR, pkg: '@local/math-lecture-panel' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    /* --input 保留给 TK-167 调用兼容；受控输入始终是源片清单。 */
    if (arg === '--input') args.input = path.resolve(ROOT, argv[++i]);
    else if (arg === '--out') args.out = path.resolve(ROOT, argv[++i]);
    /* TK-168-B MERGE：--src-root/--package 指向单包双半 @local/math-lecture 的源片与包名；
     * 缺省值保持旧 client 包行为不变（identity 替换，产物字节不变）。 */
    else if (arg === '--src-root') args.srcRoot = path.resolve(ROOT, argv[++i]);
    else if (arg === '--package') args.pkg = argv[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!args.out) args.out = args.pkg === '@local/math-lecture-panel' ? CLIENT_PATH : null;
  if (!args.out) throw new Error('--out is required when --package is given');
  return args;
}

function replaceOnce(source, needle, replacement, label) {
  const index = source.indexOf(needle);
  if (index < 0) throw new Error(`${label} placeholder not found`);
  if (source.indexOf(needle, index + needle.length) >= 0) throw new Error(`${label} placeholder is not unique`);
  return source.slice(0, index) + replacement + source.slice(index + needle.length);
}

export function projectBrowserOperationSpecs() {
  return ALL_MATH_LECTURE_OPERATION_SPECS.map((op) => ({
    name: op.name,
    rpcName: op.rpcName,
    home: op.home,
    channels: op.channels,
    parameters: op.parameters,
    kind: op.kind,
    internal: op.internal,
    input: op.home === 'client' ? op.input : {},
    output: op.home === 'client' ? op.output : {},
  }));
}

/* task-18：桥脚本、宿主令牌清单与桥中央表由权威源投影进 client 单闭包。 */
export function projectBridgeScript() {
  const raw = fs
    .readFileSync(path.join(ROOT, 'src/template/runtime/mlp-bridge.js'), 'utf8')
    .replace('__MLP_BRIDGE_CONTRACT_JSON__', JSON.stringify(BRIDGE_CONTRACT));
  /* 投影串去注释并收拢行首空白：运行时语义由 acorn/测试验证，体积不因隔离加固膨胀出预算。 */
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}
export function projectHostTokenNames() {
  const text = fs.readFileSync(path.join(ROOT, 'src/template/runtime/reading-core.js'), 'utf8');
  const match = text.match(/\/\*__MLP_HOST_TOKENS__\*\/(\[[^\]]*\])/);
  if (!match) throw new Error('HOST_TOKENS placeholder not found');
  /* 占位是 JS 数组字面量（单引号），不是 JSON；在构建进程内求值后再投影。 */
  // eslint-disable-next-line no-new-func
  return new Function(`return ${match[1]}`)();
}

export function projectClientSource(source, stamp, subject = MATH_SUBJECT) {
  /* TK-169 S2③⑩：学科描述符（id + displayName）由 math/subject.mjs 注入 client 单闭包，
   * PANEL_ID/NS/字典 panel 键/阅读层标题改由描述符派生，值冻结由测试断言锁住。
   * 旧 client 包源片（回滚保留，只读）无此占位符，缺占位时跳过注入保持旧产物形态。
   * D140 F2 返修：BUILD_STAMP_INJECT 须基于已注入 SUBJECT 的 projected 继续替换
   * （先前误用 source 导致 SUBJECT 注入被丢弃，产物恒走字面量回落）。
   * subject 参数供 S8 英语夹具客户端生效证明使用（默认数学实例）。 */
  const subjectNeedle = 'const SUBJECT = /*__MLP_SUBJECT__*/ null;';
  let projected = source.includes(subjectNeedle)
    ? replaceOnce(
        source,
        subjectNeedle,
        `const SUBJECT = ${JSON.stringify({ id: subject.id, displayName: { ...subject.displayName } })};`,
        'SUBJECT',
      )
    : source;
  projected = replaceOnce(
    projected,
    "const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__';",
    `const BUILD_STAMP_INJECT = ${JSON.stringify(stamp)};`,
    'BUILD_STAMP_INJECT',
  );
  projected = replaceOnce(
    projected,
    'const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER;',
    `const WB_DIFF_INJECT = ${JSON.stringify(JSON.stringify(DIFFICULTY))};`,
    'WB_DIFF_INJECT',
  );
  /* task-18：iframe 桥脚本、宿主令牌清单、桥中央表由权威源投影。 */
  /* 桥源无反引号/模板插值，用模板字面量投影避免 \\n 转义触发盘符路径门禁误报。 */
  projected = replaceOnce(
    projected,
    "const MLP_BRIDGE_SCRIPT = /*__MLP_BRIDGE_SCRIPT__*/ '';",
    'const MLP_BRIDGE_SCRIPT = `' + projectBridgeScript() + '`;',
    'MLP_BRIDGE_SCRIPT',
  );
  projected = replaceOnce(
    projected,
    'const HOST_TOKEN_NAMES = /*__MLP_HOST_TOKEN_NAMES__*/ [];',
    `const HOST_TOKEN_NAMES = ${JSON.stringify(projectHostTokenNames())};`,
    'HOST_TOKEN_NAMES',
  );
  projected = replaceOnce(
    projected,
    'const CLIENT_BRIDGE_CONTRACT = /*__MLP_CLIENT_BRIDGE_CONTRACT__*/ null;',
    `const CLIENT_BRIDGE_CONTRACT = JSON.parse(${JSON.stringify(JSON.stringify(BRIDGE_CONTRACT))});`,
    'CLIENT_BRIDGE_CONTRACT',
  );
  /* AIAPI：总线实现与注册表均由权威源投影，host-home进RPC，client-home留浏览器本地。 */
  /* TK-169 S2⑨：ai-bus 的错误前缀派生在浏览器投影里改由注入的 SUBJECT 供值
   * （subjectErrorPrefix/deriveErrorPrefix 以本地小函数替代，闭包内 SUBJECT 已先声明）。 */
  const aiBusMirror = fs
    .readFileSync(AI_BUS_PATH, 'utf8')
    .replace(
      /^import \{ deriveErrorPrefix, subjectErrorPrefix \} from '\.\/subject\.mjs';\s*$/m,
      [
        "const SUBJECT_ERROR_PREFIX = typeof SUBJECT !== 'undefined' && SUBJECT ? SUBJECT.id : 'math-lecture';",
        'const deriveErrorPrefix = (id) => id;',
        'const subjectErrorPrefix = () => SUBJECT_ERROR_PREFIX;',
      ].join('\n'),
    )
    .replace(/^export\s+/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\nfunction operationError\([\s\S]*?\n}\n/, '\n');
  projected = replaceOnce(projected, '/*__MLP_AI_BUS_IMPLEMENTATION__*/', aiBusMirror, 'AI_BUS_IMPLEMENTATION');
  const registryMirror = `JSON.parse(${JSON.stringify(JSON.stringify(projectBrowserOperationSpecs()))})`;
  projected = replaceOnce(projected, '/*__MLP_OPERATION_SPECS__*/ []', registryMirror, 'OPERATION_SPECS');
  /* NX-03 §4.2 第三四步：面板描述符顺序由注册表单源供值（可挂载 host 条目按注册表序，
   * 末尾追加冻结别名 searchFulltext）。顺序只在 panelRemoteMethods 里定义一次。 */
  const remoteMethods = Object.fromEntries(panelRemoteMethods());
  const remoteStart = projected.indexOf('const REMOTE_METHODS = {');
  if (remoteStart < 0) throw new Error('REMOTE_METHODS placeholder not found');
  const remoteEnd = projected.indexOf('\n    };', remoteStart);
  if (remoteEnd < 0) throw new Error('REMOTE_METHODS block is not closed');
  const projectedRemote =
    projected.slice(0, remoteStart) +
    `const REMOTE_METHODS = ${JSON.stringify(remoteMethods, null, 2).replace(/\n/g, '\n    ')};` +
    projected.slice(remoteEnd + '\n    };'.length);
  return (
    projectedRemote +
    "\n/* 源片占位：const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__'; */\n" +
    '/* 源片占位：const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER; */\n' +
    "/* RPC 源片参数：readLectureFile: ['key'] */\n"
  );
}

/* ADV-01：构建戳与 git 状态完全解耦。
 * 用 `git rev-parse --short HEAD` 会在提交后失真（HEAD 前移，盘上产物里的戳永远是「上一个提交」，
 * 「产物内戳 == 自身 hash」在已提交工作树上数学上不可满足，merge:check 重建门必然判红）。
 * 这里改为内容指纹：对「16 个源片 + 全部注入投影（学科描述符、桥脚本、宿主令牌表、桥中央表、
 * 操作注册表、ai-bus 镜像、REMOTE_METHODS、难度白名单、包名）」的确定性投影内容取 sha256，
 * 截前 7 位十六进制。同样的源片与投影必然得到同一戳；任一源片字节或任一投影字节变化，
 * 戳随之变化；构建进程不再 spawnSync git。哨兵值仅用于先投影出「不含真实戳」的内容做指纹。 */
const STAMP_SENTINEL = '__MLP_BUILD_STAMP__';
const STAMP_HEX_LENGTH = 7;

function computeContentStamp(projectedSource) {
  return createHash('sha256').update(projectedSource, 'utf8').digest('hex').slice(0, STAMP_HEX_LENGTH);
}

export function buildClientSource(options = {}) {
  const {
    srcRoot = CLIENT_DIR,
    partsPath = path.join(path.dirname(srcRoot), 'client.parts.json'),
    pkg = '@local/math-lecture-panel',
    /* TK-169 S8（D140）：客户端学科注入可覆盖（默认数学实例），供英语夹具 bundle 生效证明。 */
    subject = MATH_SUBJECT,
  } = options;
  const assembled = assembleClient({ sourceRoot: srcRoot, manifestPath: partsPath });
  /* TK-168-B：单包双半包名统一替换（loader id、remote package、descriptor/codec 前缀、
   * data-plugin-css tag 与 effect 名）。pkg 为缺省旧值时两次替换均为 identity，产物不变。 */
  const renamed =
    pkg === '@local/math-lecture-panel'
      ? assembled
      : assembled.split('@local/math-lecture-panel').join(pkg).split('math-lecture-panel').join('math-lecture');
  /* 先用哨兵投影出完整确定性内容，对其取内容指纹；哨兵本身是常量，不参与指纹差异。 */
  const sentinelProjected = projectClientSource(renamed, STAMP_SENTINEL, subject);
  const stamp = computeContentStamp(sentinelProjected);
  const projected = projectClientSource(renamed, stamp, subject);
  const prettier = path.join(ROOT, 'tools/dev/node_modules/prettier/bin/prettier.cjs');
  const formatted = spawnSync(process.execPath, [prettier, '--parser', 'babel'], {
    cwd: ROOT,
    input: projected,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (formatted.status !== 0) throw new Error(formatted.stderr || 'prettier failed for client assembly');
  return { source: formatted.stdout, stamp };
}

export function buildClient({ input, out, srcRoot, pkg } = {}) {
  const args = parseArgs([]);
  const outPath = out || args.out;
  const { source, stamp } = buildClientSource({ srcRoot, pkg });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, source, 'utf8');
  return { input: PARTS_PATH, requestedInput: input || args.input, out: outPath, stamp, difficulty: [...DIFFICULTY] };
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = buildClient({ out: args.out, srcRoot: args.srcRoot, pkg: args.pkg });
    console.log(`[build-client] ${result.out} stamp=${result.stamp} difficulty=${result.difficulty.join(',')}`);
  } catch (err) {
    console.error('[build-client]', err && err.message ? err.message : err);
    process.exit(1);
  }
}
