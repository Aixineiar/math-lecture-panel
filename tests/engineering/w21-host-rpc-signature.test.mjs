/* W21 ST-74（D-100）宿主 RPC 签名门禁：Typert 网关从方法源码读形参名，rest 一律拒签。
 *
 * 背景（D-99）：host 半 64 条 RPC 里 13 条冻结别名有显式具名形参，另 51 条原由同一个
 * `async function dispatchPhase2Rpc(...args)` 承接。网关 `methodParameterNames()` 拿
 * `Function.prototype.toString.call(implementation)` 截形参段，逐段要求标识符且互不重复，
 * `...args` 直接判 `gateway/signature-invalid`，浏览器侧四个目标动作因此在业务处理前就失败。
 * ST-73 改为按注册表 `op.parameters` 用 `new Function` 生成具名形参的 async 函数。
 * ST-57 3d（D61）并入六条 host RPC 后为 70 条（13 冻结别名 ＋ 57 动态），判据不变。
 *
 * 本文件的两个判据：
 *   ① 签名面：70 条逐条走**网关同一套解析规则**，解析出的名字数组与注册表名序逐字相等；
 *   ② 行为面：`Object.create(MathLectureService.prototype)` 挂桩 bus，按位置实参调用，
 *      断言 dispatch 收到的信封 `{v, op, params, ctx}` 名序正确；`ok:false` 分支映射成
 *      RemoteError 且消息与 details 经 sanitize。
 *
 * 判别力（RESULTS 记录实测）：夹具 `async function (...args) {}` 跑同一解析器必抛；
 * 把任一条动态方法临时改回 rest，本文件必红。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MathLectureService } from '../../src/plugin/math-lecture/index.js';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOST_INDEX = path.join(ROOT, 'src/plugin/math-lecture/index.js');
const PROTO = MathLectureService.prototype;

/* host 半条目：与 index.js 登记循环、w19-ai-tools 的投影名单同一个过滤式。 */
const HOST_RPC_OPS = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
  (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
);
const LEGACY_OPS = HOST_RPC_OPS.filter((op) => op.legacy === true);
const DYNAMIC_OPS = HOST_RPC_OPS.filter((op) => op.legacy !== true);

/* ── 网关解析规则逐字复刻 ───────────────────────────────────────────────
 * 出处：@deepseek-ai/dsh-api-gateway/lib/index.js:1755-1783
 *   methodParameterNames()：
 *     source = Function.prototype.toString.call(implementation)
 *     open   = source.indexOf('(')
 *     close  = source.indexOf(')', open + 1)      ← 只找**第一个**右括号
 *     body   = source.slice(open + 1, close).trim(); body 为空回 []
 *     parts  = body.split(',').map(p => p.trim())
 *     逐段校验 /^[$A-Z_a-z][$\w]*$/u 且名字互不重复，任一不合格 → invalidSignature()
 *   invalidSignature()（:1783）抛 gateway/signature-invalid，消息为
 *     SRC method "<method>" must use unique identifier parameters without destructuring, defaults, or rest
 * srcDescriptor()（:1289-1333）把这些名字直接当 wire 名，并按同一顺序解析位置实参
 * （:1235 descriptor.parameters.map），所以形参名与顺序必须等于注册表 op.parameters。
 * 本函数不改写规则：连「只找第一个右括号」与「空形参段回空数组」都照抄。 */
const GATEWAY_PARAMETER_NAME = /^[$A-Z_a-z][$\w]*$/u;

function gatewayParameterNames(implementation, label = 'method') {
  const source = Function.prototype.toString.call(implementation);
  const open = source.indexOf('(');
  const close = source.indexOf(')', open + 1);
  if (open < 0 || close < 0) {
    throw new Error(`gateway/signature-invalid: SRC method ${JSON.stringify(label)} 源码里找不到形参括号`);
  }
  const body = source.slice(open + 1, close).trim();
  if (body.length === 0) return [];
  const names = new Set();
  for (const part of body.split(',').map((piece) => piece.trim())) {
    if (!GATEWAY_PARAMETER_NAME.test(part) || names.has(part)) {
      throw new Error(
        `gateway/signature-invalid: SRC method ${JSON.stringify(label)} must use unique identifier parameters ` +
          `without destructuring, defaults, or rest（实际形参段 ${JSON.stringify(body)}）`,
      );
    }
    names.add(part);
  }
  return [...names];
}

/* ST-75（W22 / D55）：签名例外表已收紧为空。
 * 历史（W21，D-103）：writeSidecar 曾是唯一一处「原型形参比 wire 参数多一个尾部可选参」的条目
 * （`async writeSidecar(kind, data, expectedRevision, context)`），靠网关 assertExactArguments
 * 对 src-json 形参的缺键宽容（dsh-api-gateway/lib/index.js:1790 的 acceptsMissing）成立。
 * ST-55/ST-75 把对外签名收紧为严格三参（kind, data, expectedRevision），时间线 context 改由
 * 方法体 `arguments[3]` 读取、不进签名；注册表 data.write 本就是三参，因此 70 条全部严格
 * 等于 op.parameters。例外表保留常量只为断言 size===0（防「表悄悄长回去」），不再打印例外。
 * 判别力：下面「尾部追加 context」的夹具会被解析成 4 个名，与严格三参名序 deepEqual 必判红。 */
const TRAILING_OPTIONAL_PARAMETERS = new Map();

function prototypeMethod(name) {
  const descriptor = Object.getOwnPropertyDescriptor(PROTO, name);
  return descriptor && typeof descriptor.value === 'function' ? descriptor.value : undefined;
}

/* ── ① 防空转：条数、分层、具名形参形态 ─────────────────────────────── */
test('ST-74 防空转：host RPC 恰 70 条＝legacy 13＋动态 57，动态方法一律具名形参', () => {
  assert.equal(HOST_RPC_OPS.length, 70, 'host 半 RPC 条目 70 条（13 冻结别名 ＋ 57 动态；ST-57 3d 六条入列）');
  assert.equal(LEGACY_OPS.length, 13, '冻结别名 13 条（实现在类上，形参本就具名）');
  assert.equal(DYNAMIC_OPS.length, 57, '动态条目 57 条（走按注册表生成的挂载函数）');
  assert.equal(LEGACY_OPS.length + DYNAMIC_OPS.length, 70, '两层相加等于总数，防止过滤式漂移后空转');
  assert.equal(TRAILING_OPTIONAL_PARAMETERS.size, 0, 'ST-75：签名例外表收紧为空（70 条全部严格等于注册表 parameters）');
  assert.deepEqual([...TRAILING_OPTIONAL_PARAMETERS.keys()], [], '例外表不得有任何条目（含 writeSidecar 的 context）');
  const writeSidecarOp = HOST_RPC_OPS.find((op) => op.rpcName === 'writeSidecar');
  assert.ok(writeSidecarOp, '例外表点名的条目必须真在 70 条里，防止例外表失效后悄悄空转');
  assert.deepEqual(
    writeSidecarOp.parameters,
    ['kind', 'data', 'expectedRevision'],
    'data.write 的冻结 wire 参数仍是三参（例外值只许追加在这三者之后）',
  );

  for (const op of DYNAMIC_OPS) {
    const method = prototypeMethod(op.rpcName);
    assert.ok(method, `原型上必须有 ${op.rpcName} 的自有函数`);
    const source = Function.prototype.toString.call(method);
    assert.match(source, /^async function dispatchPhase2Rpc\(/, `${op.rpcName} 沿用 dispatchPhase2Rpc 函数名`);
    const signature = source.slice(0, source.indexOf(')') + 1);
    assert.doesNotMatch(signature, /\.\.\./, `${op.rpcName} 的形参段不得出现 rest`);
  }
});

/* ── ② 签名面：70 条逐条与注册表名序相等 ───────────────────────────── */
test('ST-74 签名面：70 条原型方法的网关解析结果等于注册表 parameters 名序', async (t) => {
  for (const op of HOST_RPC_OPS) {
    await t.test(op.rpcName, () => {
      const descriptor = Object.getOwnPropertyDescriptor(PROTO, op.rpcName);
      assert.ok(descriptor, `MathLectureService.prototype 上必须有 ${op.rpcName} 的自有属性`);
      assert.equal(typeof descriptor.value, 'function', `${op.rpcName} 必须是函数`);
      const names = gatewayParameterNames(descriptor.value, op.rpcName);
      assert.deepEqual(names, op.parameters, `${op.rpcName} 的形参名序必须严格等于注册表 parameters`);
    });
  }
});

/* ── ③ 源形态：wrapper 不再是 rest 包装，登记循环与 markRemote 逐字保留 ── */
test('ST-74 源形态：index.js 不再有 rest 包装，登记循环与 markRemote 保持原样', () => {
  const source = fs.readFileSync(HOST_INDEX, 'utf8');
  /* 用 boolean 断言而非 doesNotMatch：失败时只回一句话，不把 1400 行源码整段灌进日志。 */
  assert.equal(
    /async function dispatchPhase2Rpc\(\s*\.\.\./.test(source),
    false,
    'index.js 不得再出现 rest 形参的 dispatchPhase2Rpc 包装',
  );
  assert.equal(
    /Object\.fromEntries\(op\.parameters\.map/.test(source),
    false,
    '参数对象改由生成的形参直接组装，不再按位置拼 fromEntries',
  );
  assert.match(source, /for \(const op of \w+\.list\(\)\)/, '登记循环保持 for (const op of <bus>.list())');
  assert.match(
    source,
    /markRemote\(MathLectureService\.prototype, op\.rpcName, op\.rpcName\)/,
    'markRemote 调用形态逐字保留',
  );
  assert.match(source, /new Function\(/, '具名形参函数由 new Function 按注册表 parameters 生成');
});

/* ── ④ 判别力：夹具反例必判红 ───────────────────────────────────────── */
test('ST-74 判别力：rest、解构、默认值、重名夹具都被同一解析器拒掉', () => {
  const build = (source) => new Function(source)();
  const rest = build('return async function fixture(...args) { return args; }');
  assert.throws(() => gatewayParameterNames(rest, 'fixture'), /gateway\/signature-invalid/, 'rest 必判红');
  const destructured = build('return async function fixture({ a, b }) { return a; }');
  assert.throws(() => gatewayParameterNames(destructured, 'fixture'), /gateway\/signature-invalid/, '解构必判红');
  const defaulted = build('return async function fixture(a = 1) { return a; }');
  assert.throws(() => gatewayParameterNames(defaulted, 'fixture'), /gateway\/signature-invalid/, '默认值必判红');
  const duplicated = build('return async function fixture(a, a) { return a; }');
  assert.throws(() => gatewayParameterNames(duplicated, 'fixture'), /gateway\/signature-invalid/, '重名必判红');
  const named = build('return async function fixture(a, b) { return [a, b]; }');
  assert.deepEqual(gatewayParameterNames(named, 'fixture'), ['a', 'b'], '具名形参照常解析');
  const braces = build('return async function fixture() { return []; }');
  assert.deepEqual(gatewayParameterNames(braces, 'fixture'), [], '空形参照网关口径回空数组');
  /* ST-75：writeSidecar 旧形态（尾部多一个 context）在收紧后的严格断言下必判红。 */
  const writeSidecarWire = ['kind', 'data', 'expectedRevision'];
  const trailing = build('return async function fixture(kind, data, expectedRevision, context) { return context; }');
  assert.deepEqual(
    gatewayParameterNames(trailing, 'fixture'),
    [...writeSidecarWire, 'context'],
    '尾部追加 context 的旧形态会被解析成 4 个名（证明严格三参断言会咬）',
  );
  assert.notDeepEqual(gatewayParameterNames(trailing, 'fixture'), writeSidecarWire, '4 个名不等三参名序');
});

/* ── ⑤ 行为面：位置实参 → 信封名序 ─────────────────────────────────── */
function stubService(dispatch) {
  const service = Object.create(PROTO);
  const seen = [];
  service.operationBus = {
    async dispatch(envelope) {
      seen.push(envelope);
      return dispatch(envelope);
    },
  };
  return { service, seen };
}

test('ST-74 行为面：stateReport/intentPoll 的具名形参按名序组装 dispatch 信封', async () => {
  const { service, seen } = stubService(() => ({ ok: true, data: { accepted: true } }));
  const at = '2026-12-10T00:00:00.000Z';
  const activeTab = { kind: 'lecture', key: 'l1' };
  const openTabs = [{ kind: 'lecture', key: 'l1' }];
  const viewport = { scrollRatio: 0.2, visibleBlocks: [], selection: null };
  const ui = { theme: 'dark' };

  assert.deepEqual(await service.stateReport(at, activeTab, openTabs, viewport, ui), { accepted: true });
  assert.deepEqual(seen[0], {
    v: 1,
    op: 'state.report',
    params: { at, activeTab, openTabs, viewport, ui },
    ctx: { caller: 'rpc' },
  });
  assert.deepEqual(
    Object.keys(seen[0].params),
    ['at', 'activeTab', 'openTabs', 'viewport', 'ui'],
    'params 的键序必须与注册表 parameters 一致',
  );

  assert.deepEqual(await service.intentPoll(7, 25, 32), { accepted: true });
  assert.deepEqual(seen[1], {
    v: 1,
    op: 'intent.poll',
    params: { sinceSeq: 7, waitMs: 25, limit: 32 },
    ctx: { caller: 'rpc' },
  });

  assert.deepEqual(await service.dragList('l2'), { accepted: true });
  assert.deepEqual(seen[2], { v: 1, op: 'drag.list', params: { lecture: 'l2' }, ctx: { caller: 'rpc' } });
});

/* W2 回补（task-15 / D-43）：data.remove 因 D-34 确认门把 acknowledge 纳入注册表 parameters；
 * RPC/service 方法签名与 envelope 确认通道必须同步（vendor 镜像未刷新前走 envelope，刷新后等价）。 */
test('ST-74/W2 行为面：dataRemove 形参含 acknowledge，经 envelope 原样送确认门', async () => {
  const { service, seen } = stubService(() => ({ ok: true, data: { removed: 1, revision: 2 } }));
  assert.deepEqual(gatewayParameterNames(PROTO.dataRemove, 'dataRemove'), ['kind', 'ids', 'acknowledge']);

  const acknowledged = await service.dataRemove('marks', ['m1'], true);
  assert.deepEqual(acknowledged, { removed: 1, revision: 2 });
  assert.deepEqual(seen[0], {
    v: 1,
    op: 'data.remove',
    params: { kind: 'marks', ids: ['m1'] },
    ctx: { caller: 'rpc' },
    acknowledge: true,
  });
  assert.equal(
    Object.keys(seen[0].params).includes('acknowledge'),
    false,
    'ack 走 envelope，params 只含注册表业务实参',
  );

  /* 未给/非 true：不得代填确认；信封 acknowledge=false，handler 收到 env.acknowledge=false 后回 confirmation-required。 */
  await service.dataRemove('marks', ['m1']);
  assert.equal(seen[1].acknowledge, false);
  assert.deepEqual(seen[1].params, { kind: 'marks', ids: ['m1'] });
});

/* ── ⑥ 行为面：错误分支映射与脱敏 ─────────────────────────────────── */
test('ST-74 行为面：ok:false 映射成 RemoteError，消息与 details 都过 sanitize', async () => {
  const { service, seen } = stubService(() => ({
    ok: false,
    error: {
      code: 'math-lecture/not-found',
      message: 'sidecar missing at D:\\secret\\sidecar\\marks.json',
      details: { file: 'D:\\secret\\sidecar\\marks.json', lecture: 'l3', count: 2 },
    },
  }));

  await assert.rejects(
    () => service.dragList('l3'),
    (err) => {
      assert.equal(err.isDSHRemoteError, true, '抛出的必须是 RemoteError（跨 realm 认标记）');
      assert.equal(err.code, 'math-lecture/not-found', '错误码原样透传');
      assert.equal(err.message.includes('D:\\secret'), false, '消息里的本机绝对路径必须脱敏');
      assert.match(err.message, /<redacted-path>/);
      assert.equal(err.details.file.includes('D:\\secret'), false, 'details 里的路径同样脱敏');
      assert.equal(err.details.file, '<redacted-path>');
      assert.equal(err.details.lecture, 'l3', '非路径字段原样保留');
      assert.equal(err.details.count, 2);
      return true;
    },
  );
  assert.deepEqual(seen[0], { v: 1, op: 'drag.list', params: { lecture: 'l3' }, ctx: { caller: 'rpc' } });
});

/* ── ⑦ ST-75 行为面：writeSidecar 严格三参 + arguments[3] 透传 context ── */
test('ST-75 行为面：writeSidecar 签名三参，arguments[3] 的 context 仍传给 store', async () => {
  const service = Object.create(PROTO);
  const seen = [];
  service.store = {
    writeSidecar(...args) {
      seen.push(args);
      return { revision: 7 };
    },
  };
  service.logger = { error() {} };
  const context = { operation: { name: 't' } };

  const next = await service.writeSidecar('wrongbook', {}, 0, context);

  assert.deepEqual(next, { revision: 7 }, 'store 的返回值原样透传');
  assert.equal(seen.length, 1, 'store.writeSidecar 恰好被调用一次');
  const args = seen[0];
  assert.equal(args.length, 4, 'store 收到 4 个实参（context 经 arguments[3] 透传）');
  assert.equal(args[0], 'wrongbook', '第 1 实参是 kind');
  assert.equal(typeof args[1], 'function', '第 2 实参仍是 () => data 取数函数');
  assert.deepEqual(args[1](), {}, '取数函数回原 data');
  assert.equal(args[2], 0, '第 3 实参是 expectedRevision');
  assert.equal(args[3], context, '第 4 实参是 arguments[3] 读到的 context（同一对象引用）');
  assert.deepEqual(
    gatewayParameterNames(MathLectureService.prototype.writeSidecar, 'writeSidecar'),
    ['kind', 'data', 'expectedRevision'],
    '源码形参段严格三参（第四参不进签名）',
  );
  /* 只发三参的 RPC 调用（网关按注册表位置解析）context 为 undefined，不伪造时间线口径；
   * store 侧调用形态固定四实参，默认参数 `context = {}` 收口。 */
  seen.length = 0;
  await service.writeSidecar('wrongbook', {}, 1);
  assert.equal(seen[0].length, 4, 'store 调用形态固定四实参');
  assert.equal(seen[0][3], undefined, '三参 RPC 调用时 arguments[3] 缺省为 undefined');
});
