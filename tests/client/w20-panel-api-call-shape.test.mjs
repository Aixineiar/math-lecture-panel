/* W20（S-23 / D-48，ST-62＋ST-63＋ST-64）面板 RPC 调用形状回归门禁与行为用例。
 *
 * 背景：网关按 `descriptor.parameters.length` 校验实参个数（dsh-api-gateway client :320-329），
 * 面板侧四处手写 `api.call('X', <对象>)` 只算 1 个实参，调用在发出前即被拒：
 *   client api: <endpoint> expected N argument(s), got 1
 * 面板的 reportState 空 catch 与意图轮询 catch 把异常吞掉，于是 state.report 恒无上报、
 * 意图队列恒无消费者。ST-62 把四处展开成位置实参；ST-64 修同处 toast 动作键
 * （内部模型读 `onAction`，基线写成 `onClick`，撤销按钮恒失效）。
 *
 * 本文件两层：
 *   ① 扫描门禁（ST-63）：扫 `src/plugin/math-lecture/src` 下全部 .js 的 `api.call(...)`，
 *      具名调用的顶层实参段数必须等于 `panelRemoteMethods()` 单源描述符的参数个数；
 *      泛型派发点（动态方法名 + 整段 spread）放行；扫描站点数与源片数设下限防空转。
 *   ② 行为链路：网关形状桩（数量不符即抛与网关同文案的错）下逐点验证四处调用，
 *      并跑一轮真实 createIntentConsumer（poll → dispatch → ack 与 sinceSeq 推进），
 *      以及 stateReport 五位置实参经真实 state.report handler 落态后 state.current 回读。
 *
 * 扫描器识别边界（ST-71，本文件头即口径说明）：
 *   - 正则字面量：`/.../flags` 整体按单段处理，内部的 `,` `(` `)` `[` `]` 不参与实参分割；
 *     是否为正则按「前一个有效 token 能否结束表达式」的启发式判断（`(`,`,`,`=`,`:`,`[`,`!`、
 *     `&`,`|`,`?`,`{`,`}`,`;`,`+`,`-`,`*`,`%`,`<`,`>`,`~`,`^` 与 return/typeof 等关键字之后
 *     可开始正则），歧义时按除号处理（宁可切段失败也不误吞实参）。
 *   - 拼接常量：方法名段不是纯字符串字面量、也不是整段 spread，但字符串字面量之外还有 `+`
 *     （`'a' + 'b'` 与模板串参与拼接同型）或模板插值 `${...}`，直接抛「无法静态判定 api.call
 *     方法名（拼接常量），请改为字面量或显式登记边界」，不再落回泛型派发分支放行。
 *
 * 数据安全：只读源码与内存夹具；不写 data/，不落盘。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { panelRemoteMethods } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { loadClientModule } from './client-fixture.mjs';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PANEL_SRC_ROOT = path.join(ROOT, 'src/plugin/math-lecture/src');

/* 描述符单源：名 → 参数名数组。门禁与桩都只读这一份，不另写表。 */
const DESCRIPTORS = new Map(panelRemoteMethods());

/* ── 源码扫描 ───────────────────────────────────────────────────────────── */

const OPEN_TO_CLOSE = { '(': ')', '[': ']', '{': '}' };

/* 正则/除号判定（ST-71）：这些 token 之后可以开始一个正则字面量。 */
const REGEX_PREFIX_CHARS = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
]);
/* 关键字之后同理（return / case / typeof 等表达式位置）；其余标识符之后按除号处理。 */
const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'case',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'do',
  'else',
  'yield',
  'await',
]);

function previousSignificant(source, index) {
  let i = index - 1;
  while (i >= 0 && /\s/u.test(source[i])) i -= 1;
  return i >= 0 ? source[i] : '';
}

/* 前一个有效 token 能否结束表达式：能结束则 `/` 是除号，否则按正则字面量开始。 */
function canStartRegex(source, index) {
  const prev = previousSignificant(source, index);
  if (!prev) return true;
  if (REGEX_PREFIX_CHARS.has(prev)) return true;
  if (/[$\w]/u.test(prev)) {
    const word = (source.slice(0, index).match(/([$A-Za-z_][$\w]*)\s*$/u) || [])[1];
    return Boolean(word && REGEX_PREFIX_KEYWORDS.has(word));
  }
  return false;
}

/* 从正则起始 `/` 扫到收尾 `/flags`；未闭合（含换行）返回 -1，按除号处理。 */
function scanRegexLiteral(source, startIndex) {
  let i = startIndex + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n') return -1;
    if (ch === '[') {
      inClass = true;
      i += 1;
      continue;
    }
    if (ch === ']' && inClass) {
      inClass = false;
      i += 1;
      continue;
    }
    if (ch === '/' && !inClass) {
      i += 1;
      while (i < source.length && /[A-Za-z]/u.test(source[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return -1;
}

/* 从 `api.call(` 的左括号起，按顶层逗号切实参段。跳过字符串/模板串/注释/正则字面量与
 * 嵌套括号，模板串的 `${}` 按一层嵌套处理。返回段文本（trim 后去空段）与右括号位置。 */
function splitCallArguments(source, openIndex, where) {
  const segments = [];
  const stack = [];
  let state = 'code';
  let segStart = openIndex + 1;
  let i = openIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'line') {
      if (ch === '\n') state = 'code';
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (state === 'single' || state === 'double' || state === 'template') {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (state === 'template' && ch === '$' && next === '{') {
        stack.push({ ch: '${', template: true });
        state = 'code';
        i += 2;
        continue;
      }
      if (
        (state === 'single' && ch === "'") ||
        (state === 'double' && ch === '"') ||
        (state === 'template' && ch === '`')
      ) {
        state = 'code';
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      state = 'single';
      i += 1;
      continue;
    }
    if (ch === '"') {
      state = 'double';
      i += 1;
      continue;
    }
    if (ch === '`') {
      state = 'template';
      i += 1;
      continue;
    }
    if (ch === '/') {
      if (next === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (next === '*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (canStartRegex(source, i)) {
        const regexEnd = scanRegexLiteral(source, i);
        if (regexEnd > i) {
          /* 正则字面量整体跳过：内部的 `,` `(` `)` `[` `]` 不参与实参分割 */
          i = regexEnd;
          continue;
        }
      }
      i += 1;
      continue;
    }
    if (OPEN_TO_CLOSE[ch]) {
      stack.push({ ch, template: false });
      i += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const top = stack[stack.length - 1];
      if (!top) {
        if (ch !== ')') throw new Error(`${where}: 括号不配对（多出 ${ch}）`);
        segments.push(source.slice(segStart, i).trim());
        return { segments: segments.filter(Boolean), closeIndex: i };
      }
      if (OPEN_TO_CLOSE[top.ch] !== ch) {
        throw new Error(`${where}: 括号不配对（期待 ${OPEN_TO_CLOSE[top.ch]}，实得 ${ch}）`);
      }
      stack.pop();
      if (top.template) state = 'template';
      i += 1;
      continue;
    }
    if (ch === ',' && stack.length === 0) {
      segments.push(source.slice(segStart, i).trim());
      segStart = i + 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  throw new Error(`${where}: api.call( 未闭合`);
}

function listJsFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJsFiles(abs));
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(abs);
  }
  return files.sort();
}

/* 字符串字面量段 → 值；不是纯字面量则回 null（泛型派发点）。
 * 无反引号转义/插值的模板串同样静态可判定，按字面量处理。 */
function stringLiteralValue(segment) {
  const text = String(segment || '').trim();
  const match = /^(['"])([^'"]*)\1$/.exec(text);
  if (match) return match[2];
  const template = /^`([^`\\$]*)`$/.exec(text);
  return template ? template[1] : null;
}

const isSpread = (segment) =>
  String(segment || '')
    .trim()
    .startsWith('...');

/* 把段内的字符串/模板字面量内容抹成空格，只留字面量之外的代码；用于判定 `+` 是否在拼接位置。 */
function codeOutsideLiterals(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      out += ' ';
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < text.length && text[i] !== '`') {
        if (text[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/* 拼接常量边界（ST-71）：方法名段不是纯字面量、也不是整段 spread，但字面量之外有 `+`
 * 或模板插值 `${`，静态门禁无法判定方法名——直接抛边界错误，不再落回泛型派发放行。 */
function concatenatedNameProblem(segment) {
  const text = String(segment || '').trim();
  if (!text || stringLiteralValue(text) !== null || isSpread(text)) return null;
  if (!/['"`]/u.test(text)) return null;
  const hasPlus = codeOutsideLiterals(text).includes('+');
  const hasTemplateInterpolation = text.includes('`') && text.includes('${');
  if (!hasPlus && !hasTemplateInterpolation) return null;
  return '无法静态判定 api.call 方法名（拼接常量），请改为字面量或显式登记边界';
}

/* 扫一段源码里的全部 api.call 站点；真实源树与夹具自检共用同一实现。 */
function scanSource(source, rel) {
  const sites = [];
  const re = /\bapi\.call\s*\(/g;
  let match;
  while ((match = re.exec(source))) {
    const openIndex = match.index + match[0].length - 1;
    const line = source.slice(0, match.index).split('\n').length;
    const where = `${rel}:${line}`;
    const { segments, closeIndex } = splitCallArguments(source, openIndex, where);
    sites.push({ file: rel, line, where, segments, text: source.slice(match.index, closeIndex + 1) });
    /* 跳到本次调用末尾，避免把实参里偶然出现的同名文本重复计为站点 */
    re.lastIndex = closeIndex + 1;
  }
  return sites;
}

function scanPanelSources() {
  const files = listJsFiles(PANEL_SRC_ROOT);
  const sites = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    sites.push(...scanSource(fs.readFileSync(file, 'utf8'), rel));
  }
  return { files, sites };
}

/* 逐站点核对：具名调用必须全为位置实参且个数等于描述符长度；动态方法名只允许整段 spread；
 * 拼接常量方法名（ST-71）直接抛边界错误，不进入泛型派发分支。 */
function auditCallSites(sites) {
  const problems = [];
  const literalSites = [];
  const dynamicSites = [];
  for (const site of sites) {
    const first = site.segments[0] || '';
    const name = stringLiteralValue(first);
    if (name === null) {
      const concatProblem = concatenatedNameProblem(first);
      if (concatProblem) throw new Error(`${site.where}: ${concatProblem}`);
      const rest = site.segments.slice(1);
      if (!rest.length || !rest.every(isSpread)) {
        problems.push(`${site.where} 动态方法名调用只允许整段 spread 实参`);
      } else {
        dynamicSites.push(site);
      }
      continue;
    }
    const params = DESCRIPTORS.get(name);
    if (!params) {
      problems.push(`${site.where} api.call('${name}') 方法名不在 panelRemoteMethods() 描述符表内`);
      continue;
    }
    const rest = site.segments.slice(1);
    if (rest.some(isSpread)) {
      problems.push(`${site.where} api.call('${name}') 用 spread 传参，具名调用无法核对实参个数`);
      continue;
    }
    if (rest.length !== params.length) {
      problems.push(
        `${site.where} api.call('${name}') 实参 ${rest.length} 个，描述符 ${params.length} 个（${params.join(', ') || '无参数'}）`,
      );
    }
    literalSites.push({ name, site, params });
  }
  return { problems, literalSites, dynamicSites };
}

const SCAN = scanPanelSources();
const AUDIT = auditCallSites(SCAN.sites);

/* ── 网关形状桩：数量不符即抛与网关同文案的错，并记录拒绝原因 ───────────── */

function makeGateway(handlers, endpoints) {
  const calls = [];
  const errors = [];
  const api = {};
  for (const [endpoint, opName] of Object.entries(endpoints)) {
    const params = DESCRIPTORS.get(endpoint);
    assert.ok(params, `描述符表缺 ${endpoint}`);
    api[endpoint] = async (...args) => {
      calls.push({ endpoint, args });
      if (args.length !== params.length) {
        const message = `client api: ${endpoint} expected ${params.length} argument(s), got ${args.length}`;
        if (!errors.includes(message)) errors.push(message);
        throw new Error(message);
      }
      const paramsObject = Object.fromEntries(params.map((param, index) => [param, args[index]]));
      const handler = handlers[opName];
      assert.equal(typeof handler, 'function', `handler 表缺 ${opName}`);
      return handler(paramsObject, { ctx: { caller: 'client' } });
    };
  }
  return { api, calls, errors };
}

/* 面板对象取法：组合层把这一帧的 panel 对象挂在节点 props 上（与 nx05/ux3 同口径）。 */
function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}

async function waitUntil(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/* ─────────── ① ST-63 扫描门禁 ─────────── */

test('ST-63 门禁：面板手写 api.call 顶层实参个数 == panelRemoteMethods() 描述符参数个数', () => {
  assert.deepEqual(AUDIT.problems, [], '调用形状与描述符不一致（网关会按个数拒发）：\n' + AUDIT.problems.join('\n'));
  assert.equal(AUDIT.literalSites.length + AUDIT.dynamicSites.length, SCAN.sites.length, '站点分类不丢漏');
});

test('ST-63 防空转：扫描覆盖全部面板源片、站点数 ≥ 12、四个修复点在扫描内、泛型派发点按 spread 放行', () => {
  assert.ok(SCAN.files.length >= 20, `扫描源片数 ${SCAN.files.length} 少于 20，扫描路径可能失效`);
  assert.ok(SCAN.sites.length >= 12, `扫描站点数 ${SCAN.sites.length} 少于 12，门禁可能空转`);
  assert.ok(AUDIT.literalSites.length >= 12, `具名调用站点数 ${AUDIT.literalSites.length} 少于 12，门禁可能空转`);
  assert.equal(DESCRIPTORS.size, 70, '描述符单源 70 条（冻结口径 + ST-57 3d 六条，64→70）');
  for (const name of ['stateReport', 'intentPoll', 'intentAck', 'dataUndo']) {
    assert.ok(
      AUDIT.literalSites.some((entry) => entry.name === name),
      `扫描必须覆盖 ${name} 调用点`,
    );
  }
  assert.equal(AUDIT.dynamicSites.length, 1, '泛型派发点恰好 1 处（140-composition 的 operation.rpcName 派发）');
  assert.ok(AUDIT.dynamicSites[0].segments.slice(1).every(isSpread), '泛型派发点的实参必须整段是 spread');
});

/* ─────────── ①b ST-71 扫描器识别边界自检 ─────────── */

test('ST-71 扫描器：正则字面量实参整体成段，内部逗号/括号/字符类不参与分割', () => {
  const source = ["const a = api.call('query', /a,(b)[,]+/gi, 1);", "const b = api.call('query', total / 2);"].join(
    '\n',
  );
  const sites = scanSource(source, 'fixture/regex.js');
  assert.equal(sites.length, 2, '两个夹具站点都要扫到');
  assert.deepEqual(sites[0].segments, ["'query'", '/a,(b)[,]+/gi', '1'], '正则字面量按单段，内部逗号/括号不切段');
  assert.deepEqual(sites[1].segments, ["'query'", 'total / 2'], '除号不被误判成正则（前 token 是标识符）');
});

test('ST-71 扫描器：拼接常量方法名抛边界错误，不再落回泛型派发放行', () => {
  const source = "api.call('intent' + 'Poll', 0, 0, 32);\n";
  const sites = scanSource(source, 'fixture/concat.js');
  assert.equal(sites.length, 1, '拼接常量夹具被扫到');
  assert.deepEqual(sites[0].segments, ["'intent' + 'Poll'", '0', '0', '32'], '`+` 不参与实参分割');
  assert.throws(
    () => auditCallSites(sites),
    /fixture\/concat\.js:1: 无法静态判定 api\.call 方法名（拼接常量），请改为字面量或显式登记边界/,
    '拼接常量必须抛边界错误',
  );
});

test('ST-71 负向变异：真实站点改成拼接方法名即红（扫描器不是空转）', () => {
  const rel = 'src/plugin/math-lecture/src/transport/40-bridge-rpc.js';
  const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const mutated = source.replace("api.call('intentPoll'", "api.call('intent' + 'Poll'");
  assert.notEqual(mutated, source, "变异锚点必须命中真实站点（api.call('intentPoll'）");
  assert.throws(
    () => auditCallSites(scanSource(mutated, rel)),
    /无法静态判定 api\.call 方法名（拼接常量）/,
    '把真实调用改成拼接名必须判红',
  );
  assert.ok(SCAN.sites.length >= 16, `真实站点扫描数 ${SCAN.sites.length} 少于 16（不得降）`);
  assert.deepEqual(AUDIT.problems, [], '真实源树审计仍全绿');
});

/* ─────────── ② ST-62a stateReport 五位置实参 → state.current 回读 ─────────── */

test('ST-62a stateReport 五个位置实参经网关落 state.report，state.current 读回 activeTab/viewport', async (t) => {
  const queue = new IntentQueue();
  t.after(() => queue.dispose());
  const service = { phase2StateSnapshot: null, phase2StateSeq: 0 };
  const handlers = createPhase2Handlers(service, { intentQueue: queue });
  const gateway = makeGateway(handlers, { stateReport: 'state.report', stateCurrent: 'state.current' });
  const fx = createPanelFixture({ api: gateway.api });
  t.after(() => fx.dispose());

  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  const entry = panel.lectures.find((item) => item.key === 'l1');
  assert.ok(entry, '夹具讲次表里没有 l1');
  panel.openLecture(entry);
  await fx.settle();

  const reports = gateway.calls.filter((call) => call.endpoint === 'stateReport');
  assert.ok(reports.length >= 1, '状态心跳必须发出过 stateReport');
  const last = reports[reports.length - 1];
  assert.equal(
    last.args.length,
    5,
    `state.report 需 5 个位置实参（at, activeTab, openTabs, viewport, ui），实得 ${last.args.length} 个`,
  );
  assert.deepEqual(gateway.errors, [], '网关拒绝记录必须为空：' + gateway.errors.join('; '));

  const current = await gateway.api.stateCurrent(60000);
  assert.equal(current.activeTab && current.activeTab.kind, 'lecture', 'state.current 回读活动页签类型');
  assert.equal(current.activeTab.key, 'l1', 'state.current 回读活动页签 key');
  assert.equal(typeof current.viewport.scrollRatio, 'number', 'state.current 回读视口滚动比例');
  assert.ok(Array.isArray(current.viewport.visibleBlocks), 'state.current 回读视口可见块');
});

/* ─────────── ③ ST-62b/c 意图消费者 poll/ack 位置实参 ─────────── */

test('ST-62b/c 意图消费者按位置实参 poll/ack：poll → dispatch → ack 顺序且 sinceSeq 推进', async () => {
  const { helpers } = await loadClientModule();
  const descriptors = new Map(panelRemoteMethods());
  const order = [];
  const acks = [];
  const pollSeqs = [];
  const gatewayErrors = [];
  let pollCount = 0;
  let releasePoll = null;
  const intent = { seq: 7, kind: 'intent', op: 'ui.result', params: { title: 'w20 意图', rows: [] } };

  const reject = (endpoint, got) => {
    const expected = descriptors.get(endpoint).length;
    const message = `client api: ${endpoint} expected ${expected} argument(s), got ${got}`;
    if (!gatewayErrors.includes(message)) gatewayErrors.push(message);
    return Promise.reject(new Error(message));
  };

  const endpoints = {
    intentPoll(...args) {
      if (args.length !== descriptors.get('intentPoll').length) return reject('intentPoll', args.length);
      const [sinceSeq, waitMs, limit] = args;
      if (!Number.isInteger(sinceSeq) || !Number.isInteger(waitMs) || !Number.isInteger(limit)) {
        return Promise.reject(new Error('intentPoll 位置实参类型不对'));
      }
      order.push(`poll:${sinceSeq}:${waitMs}:${limit}`);
      pollSeqs.push(sinceSeq);
      pollCount += 1;
      if (pollCount === 1) return Promise.resolve({ items: [intent], nextSeq: intent.seq });
      return new Promise((resolve) => {
        releasePoll = () => resolve({ items: [], nextSeq: intent.seq });
      });
    },
    intentAck(...args) {
      if (args.length !== descriptors.get('intentAck').length) return reject('intentAck', args.length);
      const [seq, result] = args;
      order.push(`ack:${seq}`);
      acks.push({ seq, result });
      return Promise.resolve({ accepted: true });
    },
  };
  /* createIntentConsumer 收的是 createApi(ctx) 的门面（call(method, ...args)），
   * 这里补同一层门面，好让「端点 + 位置实参」的形状与生产一致。 */
  const api = {
    call(endpoint, ...args) {
      const handler = endpoints[endpoint];
      if (!handler) return Promise.reject(new Error('未知端点：' + endpoint));
      return handler(...args);
    },
  };
  const bus = {
    dispatch(envelope) {
      order.push(`dispatch:${envelope.op}`);
      return Promise.resolve({ v: 1, ok: true, op: envelope.op, data: { count: 0 } });
    },
  };

  const consumer = helpers.createIntentConsumer(api, () => bus, { waitMs: 0, retryMs: 1 });
  consumer.start();
  await waitUntil(() => acks.length > 0 || gatewayErrors.length > 0);
  consumer.stop();
  if (releasePoll) releasePoll();
  /* stop() 会清掉重试定时器而不兑现其 promise（生产上的既有停止语义）；修前链路正卡在重试里，
   * 等 settled 会永久挂起。这里只给一拍让已兑现的分支收尾，不把停止语义当成断言对象。 */
  await Promise.race([consumer.settled(), new Promise((resolve) => setTimeout(resolve, 50))]);

  assert.deepEqual(gatewayErrors, [], '网关拒绝记录必须为空：' + gatewayErrors.join('; '));
  assert.equal(acks.length, 1, '恰好回执一条意图');
  assert.equal(acks[0].seq, 7, 'ack 的位置实参 seq 取意图序号');
  assert.equal(acks[0].result.ok, true, 'ack 的第二个位置实参是结果信封');
  assert.deepEqual(order.slice(0, 3), ['poll:0:0:32', 'dispatch:ui.result', 'ack:7'], 'poll → dispatch → ack 顺序');
  assert.ok(pollSeqs.length >= 2, 'ack 之后继续轮询');
  assert.equal(pollSeqs[1], 7, 'sinceSeq 按 nextSeq 推进到 7（不再从头取）');
});

/* ─────────── ④ ST-62d dataUndo 两位置实参 ─────────── */

test('ST-62d ui.toast 的撤销动作经 api.call 发 dataUndo 时按 kind/steps 两个位置实参', async (t) => {
  const descriptors = new Map(panelRemoteMethods());
  const calls = [];
  const errors = [];
  const fx = createPanelFixture({
    api: {
      async dataUndo(...args) {
        calls.push(args);
        const expected = descriptors.get('dataUndo').length;
        if (args.length !== expected) {
          const message = `client api: dataUndo expected ${expected} argument(s), got ${args.length}`;
          errors.push(message);
          throw new Error(message);
        }
        return { undone: true };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const panel = panelOf(fx);
  let captured = null;
  const originalPush = panel.pushToast;
  panel.pushToast = (text, tone, opts) => {
    if (opts && opts.action) captured = opts;
    return originalPush(text, tone, opts);
  };
  const reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.toast',
    params: {
      text: '撤销探测',
      tone: 'info',
      action: { label: '撤销', op: 'data.undo', params: { kind: 'wrongbook', steps: 1 } },
    },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.ok, true, 'ui.toast 动作入队：' + JSON.stringify(reply.error));
  assert.ok(captured && captured.action, 'toast 动作对象已交给 pushToast');

  /* 取回调时兼容修前的 onClick 键：本用例只盯 dataUndo 的实参形状（键名由 ST-64 单独锁） */
  const invoke = captured.action.onAction || captured.action.onClick;
  assert.equal(typeof invoke, 'function', 'toast 动作必须带可调用回调');
  await invoke();

  assert.equal(calls.length, 1, '撤销回调真的走到 api.call');
  assert.deepEqual(calls[0], ['wrongbook', 1], 'data.undo 按描述符名序取 kind、steps 两个位置实参');
  assert.deepEqual(errors, [], '网关拒绝记录必须为空：' + errors.join('; '));
});

/* ─────────── ⑤ ST-64 toast 动作键（内部模型 onAction） ─────────── */

test('ST-64 ui.toast 撤销动作写内部模型的 onAction 键，渲染层才拿得到回调', async (t) => {
  const calls = [];
  const fx = createPanelFixture({
    api: {
      async dataUndo(kind, steps) {
        calls.push([kind, steps]);
        return { undone: true };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const panel = panelOf(fx);
  let captured = null;
  const originalPush = panel.pushToast;
  panel.pushToast = (text, tone, opts) => {
    if (opts && opts.action) captured = opts;
    return originalPush(text, tone, opts);
  };
  const reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'ui.toast',
    params: {
      text: '撤销探测',
      tone: 'info',
      action: { label: '撤销', op: 'data.undo', params: { kind: 'wrongbook', steps: 1 } },
    },
    ctx: { caller: 'client' },
  });
  assert.equal(reply.ok, true, 'ui.toast 动作入队：' + JSON.stringify(reply.error));
  assert.ok(captured && captured.action, 'toast 动作对象已交给 pushToast');
  assert.equal(
    typeof captured.action.onAction,
    'function',
    'toast 内部模型的动作键必须是 onAction（渲染层与宿主 Toast 适配层都读它）',
  );
  assert.equal(captured.action.onClick, undefined, '旧的 onClick 键不得保留：渲染层没有消费方');

  await captured.action.onAction();
  assert.deepEqual(calls, [['wrongbook', 1]], 'onAction 回调走到 dataUndo 且实参形状正确');
});
