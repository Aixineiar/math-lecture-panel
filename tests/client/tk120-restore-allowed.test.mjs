/* G8 跨运行时同一份口径的门禁（派发词定的新增文件名为 tk120-restore-allowed.test.mjs）。
 * 本文件承载同族三条「同一份口径」门禁，逐条对应 REVIEW-TASKS 卡：
 *   ① TK-115：配置绝对路径单源——host `Config` 五键 ↔ `cordis.patch.yml` ↔ client 识别目录默认，
 *      三处同一口径，且都不再出现硬编码个人路径；
 *   ② TK-58：client 方法表 ↔ host `markRemote` 登记的差集门禁（§4.2 第三四步：面板 12→20→21、
 *      hostOnly/clientOnly 归零 21/21），面板侧前缀 12 个方法（含 readBlock）是冻结面；
 *   ③ TK-120：client `RESTORE_ALLOWED` ↔ host `store.mjs` 的 `_validateEntry` 允许字段逐字相等
 *      ——host 给某 kind 增删允许字段而 client 没跟，撤销恢复会被 host 校验拒绝并静默失效。
 * 只读源码，不写盘、不读 data/。
 *
 * 三条门禁的四个被读文件都留了环境变量覆盖口（MLP_G8_*_PATH），只为「把源改成错的样子、看门禁判红」
 * 的取证探针服务（evidence/flash-g8/*-red-probe.mjs）；常规跑不设变量，读的就是仓库里的真文件。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  NX_OPERATION_SPECS,
  PANEL_APPENDED_ALIASES,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function sourcePath(envName, rel) {
  const override = process.env[envName];
  return override ? path.resolve(override) : path.resolve(ROOT, rel);
}

const CLIENT_PATH = sourcePath(
  'MLP_G8_CLIENT_PATH',
  'src/plugin/math-lecture/client.js',
); /* D140 F1：新包 active 产物 */
const HOST_INDEX_PATH = sourcePath('MLP_G8_HOST_INDEX_PATH', 'src/plugin/math-lecture/index.js');
const HOST_STORE_PATH = sourcePath('MLP_G8_HOST_STORE_PATH', 'src/plugin/math-lecture/lib/store.mjs');
const CORDIS_PATH = sourcePath('MLP_G8_CORDIS_PATH', 'src/plugin/math-lecture/cordis.patch.yml');

const clientSrc = readFileSync(CLIENT_PATH, 'utf8');
const hostIndexSrc = readFileSync(HOST_INDEX_PATH, 'utf8');
const hostStoreSrc = readFileSync(HOST_STORE_PATH, 'utf8');
const cordisSrc = readFileSync(CORDIS_PATH, 'utf8');

/* ── 源码切片小工具（跳过字符串与注释，按括号配平） ── */
function balanced(text, openIdx, open = '{', close = '}') {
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
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error('括号未闭合：锚点 ' + openIdx);
}

/* 取锚点后紧跟的那个括号块（含首尾括号） */
function blockAfter(text, anchor, open = '{', close = '}') {
  const idx = text.indexOf(anchor);
  assert.ok(idx >= 0, '找不到锚点：' + anchor);
  const start = text.indexOf(open, idx + anchor.length - 1);
  assert.ok(start > idx, '锚点后没跟括号块：' + anchor);
  return text.slice(start, balanced(text, start, open, close) + 1);
}

/* 把源码里的对象/数组字面量求值成值（字面量内部只有字符串与数字，不含调用） */
function literalValue(text) {
  return new Function('"use strict"; return (' + text + ');')();
}

/* ── ① TK-115 配置绝对路径单源 ─────────────────────────────
 * 单源口径：目录默认值只由 host Config 一处决定（projectDir 按模块位置推导、lectureSourceDir 缺省留空），
 * patch yml 只写相对子目录名，client 默认留空并由 RPC 从 host 取有效目录。 */
const CONFIG_KEYS = ['projectDir', 'lectureSourceDir', 'outDir', 'contentDir', 'sidecarDir'];
/* 盘符字面量：Windows 绝对路径（含个人讲义目录）在配置面出现即违背单源 */
const DRIVE_PATH_RE = /[A-Za-z]:[\\/]/;

function configKeysOf(src) {
  /* 容忍 Prettier 把 `z.object({` 折成 `z\n  .object({` 的形态（语义不变）。 */
  const block = blockAfter(src, 'export const Config = z');
  return block
    .slice(1, -1)
    .split('\n')
    .map((line) => line.match(/^\s*([A-Za-z][\w]*): z\./))
    .filter(Boolean)
    .map((m) => m[1]);
}

function cordisConfigKeys(src) {
  const keys = [];
  for (const line of src.split('\n')) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s{8}([A-Za-z][\w]*):\s*\S/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

test('TK-115 配置绝对路径单源：host Config 五键 ↔ cordis.patch.yml ↔ client 识别目录默认（禁硬编码个人路径）', () => {
  /* ① host Config：五键冻结、顺序固定 */
  assert.deepEqual(configKeysOf(hostIndexSrc), CONFIG_KEYS, 'host Config 的键集合与顺序是本卡冻结面，零增删');

  /* ② host Config 块内没有盘符字面量：projectDir 按模块位置推导、lectureSourceDir 缺省留空 */
  const configBlock = blockAfter(hostIndexSrc, 'export const Config = z');
  assert.doesNotMatch(
    configBlock,
    DRIVE_PATH_RE,
    'Config 默认值不得写盘符绝对路径（搬迁或换数据目录时会与另两处分裂）',
  );

  /* ③ cordis.patch.yml：只写 host Config 认得的键，且不含盘符路径；
   * 目录键不在 patch 写死，交给 host Config 按源码/npm 安装态选择默认值。 */
  const patchKeys = cordisConfigKeys(cordisSrc);
  assert.ok(patchKeys.length === 0, 'patch yml 不应写死目录键（会压掉安装态默认值），实为 ' + patchKeys.join(','));
  for (const key of patchKeys) {
    assert.ok(CONFIG_KEYS.includes(key), 'patch yml 写了 Config 不认的键：' + key);
  }
  assert.doesNotMatch(cordisSrc, DRIVE_PATH_RE, 'patch yml 不得写盘符绝对路径（个人路径归 profile 层配置）');

  /* ④ client：识别目录默认留空，有效目录由 host 单源解析并经 RPC 回传 */
  assert.doesNotMatch(
    clientSrc,
    DRIVE_PATH_RE,
    'client 不得再写盘符绝对路径默认值；讲义原件目录的有效值由 host 配置单源给出',
  );
  assert.match(
    clientSrc,
    /useState\(readLS\(LS\.dir, ''\)\)/,
    '识别目录的本地默认值取空串（留空即用 host 配置的 lectureSourceDir）',
  );
  assert.match(
    clientSrc,
    /await api\.recognizeFolder\(folder\)/,
    '识别请求把输入框的值原样交给 host，空串由 host 回落到 lectureSourceDir',
  );
  assert.match(
    clientSrc,
    /report\.dir \|\| folder/,
    '识别报告显示 host 回传的有效目录，用户才看得清这次用的是哪个目录',
  );
});

/* ── ② TK-58 方法面差集门禁 ───────────────────────────────
 * 面板侧挂载的 12 个方法（含 readBlock）是冻结的 RPC wire 面：删一个客户端就挂不上对应端点。
 * host 的 markRemote 登记是另一端。差集按 21-nx-ops-spec §4.2 的四步冻结演进：
 *   现状 → hostOnly=['searchFulltext']；NX-02 收口 → host 追加 8 条、hostOnly 9 项；
 *   NX-03 收口 → 面板追 8 条、hostOnly 回到 ['searchFulltext']；NX-03 末（本文件现口径，末挂全文）
 *   → 两侧都为空＝差集归零 21/21。searchFulltext 的挂载走 PANEL_APPENDED_ALIASES（PX-1=a），
 *   别名条目自身的 client:false 不动（13 别名逐字冻结）。 */
const FROZEN_CLIENT_METHODS = [
  'listLectures',
  'readLecture',
  'readLectureFile',
  'readBlock',
  'query',
  'listExamples',
  'wrongbookSummary',
  'readSidecar',
  'writeSidecar',
  'recognizeFolder',
  'renderDigest',
  'renderDigestChunk',
];

/* client 侧：REMOTE_METHODS 的字面量（方法名 → 参数名数组） */
function clientMethodsOf(src) {
  return literalValue(blockAfter(src, 'const REMOTE_METHODS = {'));
}

/* host 侧：D102 起 markRemote 由 ai-bus.list() 驱动，取权威 operations 的 rpcName；
 * 旧字面量循环仅在历史夹具中回退解析，现仓库只走 bus 同源。 */
function hostMethodsOf(src) {
  if (/for \(const op of \w+\.list\(\)\)/.test(src)) {
    return ALL_MATH_LECTURE_OPERATION_SPECS.filter(
      (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
    ).map((op) => op.rpcName);
  }
  return literalValue(blockAfter(src, 'for (const m of [', '[', ']'));
}

function methodFaceDiff(clientKeys, hostKeys) {
  return {
    hostOnly: hostKeys.filter((m) => !clientKeys.includes(m)).sort(),
    clientOnly: clientKeys.filter((m) => !hostKeys.includes(m)).sort(),
  };
}

test('TK-58 方法面差集门禁（NX-03 第三四步）：面板 12→20→21，hostOnly 与 clientOnly 归零', () => {
  const clientMethods = clientMethodsOf(clientSrc);
  const panelMethods = Object.keys(clientMethods);
  const hostMethods = hostMethodsOf(hostIndexSrc);

  /* 冻结面：方法名与顺序都锁住；增删任何一个都要走卡与 lead 授权（readBlock 处置见 TK-184） */
  assert.deepEqual(
    panelMethods.slice(0, FROZEN_CLIENT_METHODS.length),
    FROZEN_CLIENT_METHODS,
    '面板挂载的 RPC 方法面前缀是冻结的 12 项（含 readBlock），新增项只能追加',
  );

  /* readBlock 的参数表与 host 方法签名逐字一致，描述符本身没有写错 */
  assert.deepEqual(clientMethods.readBlock, ['key', 'blockId'], 'readBlock 描述符的参数名与 host 签名逐字一致');

  /* §4.2 子面口径：冻结别名 13 条 + NX host 8 条 = host 21 项；面板侧 12 →（加 8）→ 20 →（末挂全文）→ 21。 */
  const frozenAliasNames = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.legacy).map((op) => op.rpcName);
  const nxHostNames = NX_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.rpcName);
  assert.equal(frozenAliasNames.length, 13, '冻结别名 13 条（§4.2 表逐字）');
  assert.equal(nxHostNames.length, 8, 'NX host 半八条（timeline 3 + collection 3 + renderCollection + queryUnified）');
  assert.equal(frozenAliasNames.length + nxHostNames.length, 21, 'host 子面 13 → 21（§4.2 第三四步）');
  assert.equal(
    panelMethods.slice(0, 12).length + nxHostNames.length + PANEL_APPENDED_ALIASES.length,
    21,
    '面板子面 12→20→21',
  );

  /* 第三步末态（面板追加 NX 八条、暂不挂全文）：hostOnly 回到 ['searchFulltext']。
   * 用「去掉末挂全文的面板表」复算，两步各自可判定，不是只看终点。 */
  const withoutAppended = panelMethods.filter((method) => !PANEL_APPENDED_ALIASES.includes(method));
  const step3 = methodFaceDiff(withoutAppended, hostMethods);
  assert.deepEqual(step3.hostOnly, ['searchFulltext'], '第三步末态：host 只差 searchFulltext 未挂');
  assert.deepEqual(step3.clientOnly, [], '第三步末态：clientOnly 仍为空');

  /* 第四步（末挂全文，PX-1=a）：searchFulltext 追加到面板表尾 ⇒ 差集归零 21/21。 */
  assert.deepEqual(
    panelMethods.slice(-PANEL_APPENDED_ALIASES.length),
    [...PANEL_APPENDED_ALIASES],
    '末挂全文落在面板描述符表最后一位',
  );
  const diff = methodFaceDiff(panelMethods, hostMethods);
  assert.deepEqual(diff.hostOnly, [], '差集归零：host 登记的方法面板全挂');
  assert.deepEqual(diff.clientOnly, [], '差集归零：面板没有 host 不认的方法');
  assert.equal(
    frozenAliasNames.filter((name) => panelMethods.includes(name)).length,
    13,
    '13 条冻结别名在面板侧全部挂载（含末挂的 searchFulltext）',
  );

  /* 面板表顺序由注册表投影单源给出：12 冻结前缀 + phase2/3 + NX 八条 + 末挂全文。 */
  assert.deepEqual(
    panelMethods,
    panelRemoteMethods().map(([name]) => name),
    '面板描述符序列与 panelRemoteMethods 投影逐项一致（顺序只在注册表定义一次）',
  );
  assert.deepEqual(
    panelMethods.slice(-(nxHostNames.length + PANEL_APPENDED_ALIASES.length)),
    [...nxHostNames, ...PANEL_APPENDED_ALIASES],
    'NX 八条按注册表顺序追加在尾部，末挂全文在最后',
  );
  for (const name of [...nxHostNames, ...PANEL_APPENDED_ALIASES]) {
    assert.ok(hostMethods.includes(name), `${name} 在 host 方法面登记`);
  }
  assert.equal(hostMethods.length, panelMethods.length, 'host 与面板方法面等量（差集归零的等长表述）');

  /* 判红能力自检：两个方向的漂移都必须被差集报出，这条门禁不是空转。 */
  assert.deepEqual(methodFaceDiff(['listLectures'], ['listLectures', 'timelineQuery']).hostOnly, ['timelineQuery']);
  assert.deepEqual(
    methodFaceDiff([...panelMethods, 'ghostMethod'], hostMethods).clientOnly,
    ['ghostMethod'],
    '面板多出一条 host 不认的方法必须报出',
  );

  /* TK-168-A3：新操作按 home/channels 计算差集；client-home 只进浏览器半 bus，不生成 host 方法。 */
  const clientHome = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.home === 'client').map((op) => op.rpcName);
  assert.deepEqual(
    panelMethods.filter((method) => clientHome.includes(method)),
    [],
    'client-home 操作不产生 host Service/RPC 描述符',
  );
  assert.deepEqual(
    hostMethods.filter((method) => clientHome.includes(method)),
    [],
    'host 差集源同样按 home 排除浏览器半操作',
  );

  /* readBlock 只有描述符、createApi 没有对应入口：面板零消费，接线或删除本体属 TK-184（6a） */
  const api = blockAfter(clientSrc, 'function createApi(ctx)');
  assert.doesNotMatch(
    api,
    /readBlock/,
    'createApi 里不该有 readBlock 入口：本波只保留冻结的 wire 描述符，接线/删除归 TK-184',
  );
  assert.match(clientSrc, /TK-58/, 'client 方法表处留着 TK-58 的冻结口径说明，后手改表能看到边界');
  assert.match(clientSrc, /TK-184/, 'readBlock 的处置归属写在方法表注释里（TK-184 / 6a）');
});

/* ── ③ TK-120 RESTORE_ALLOWED ↔ store 白名单 ─────────────────
 * 撤销删除把条目写回 sidecar 前，client 按这张表剥掉状态对象多出来的键；host 写路径按
 * `_validateEntry` 的 allowed 列表拒额外属性。两张表一旦不同步，恢复条目会被 host 拒掉，
 * 用户看到的是「撤销点了没反应」。 */
function restoreAllowedOf(src) {
  return literalValue(blockAfter(src, 'const RESTORE_ALLOWED = {'));
}

/* 从 host store.mjs 的 _validateEntry 里按 kind 抽出 allowed 数组字面量 */
function storeAllowedOf(src, kind) {
  const branchAnchor = "if (kind === '" + kind + "') {";
  const branch = blockAfter(src, branchAnchor);
  return literalValue(blockAfter(branch, 'const allowed = [', '[', ']'));
}

function allowListDiff(clientAllowed, storeAllowed) {
  const missingInClient = storeAllowed.filter((f) => !clientAllowed.includes(f));
  const extraInClient = clientAllowed.filter((f) => !storeAllowed.includes(f));
  return { missingInClient, extraInClient };
}

test('TK-120 撤销恢复白名单与 host store 校验逐字一致：host 增删字段而 client 没跟即判红', () => {
  const clientAllowed = restoreAllowedOf(clientSrc);
  /* 只有可删除的两类条目走撤销恢复；多出别的 kind 说明表结构变了，得回来看新 kind 的写回路径 */
  assert.deepEqual(
    Object.keys(clientAllowed),
    ['bookmarks', 'marks'],
    'RESTORE_ALLOWED 的 kind 集合是 bookmarks / marks 两类（撤销恢复只覆盖这两类条目）',
  );

  for (const kind of Object.keys(clientAllowed)) {
    const storeAllowed = storeAllowedOf(hostStoreSrc, kind);
    assert.deepEqual(
      clientAllowed[kind],
      storeAllowed,
      kind +
        ' 白名单必须与 host store._validateEntry 的 allowed 逐字相等（含顺序）：' +
        'host 给某字段放行而 client 剥掉它，恢复条目会缺字段；client 多留一个 host 不认的字段，写回被拒',
    );
  }

  /* 判红能力自检：改一侧而不改另一侧，比较函数必须报出差异（否则这条门禁是空转） */
  const drifted = allowListDiff(clientAllowed.bookmarks, [...storeAllowedOf(hostStoreSrc, 'bookmarks'), 'chapter']);
  assert.deepEqual(drifted.missingInClient, ['chapter'], 'host 新增字段而 client 没跟，比较结果须报缺项');
  assert.deepEqual(drifted.extraInClient, [], '一侧多是空时不应误报另一侧有多余项');
  assert.deepEqual(allowListDiff(['id'], ['id', 'anchor']).missingInClient, ['anchor'], '顺序无关的逐字比对口径');

  /* 消费点在位：撤销恢复写回时按这张表剥键 */
  assert.match(
    clientSrc,
    /const allowed = RESTORE_ALLOWED\[sidecarKind\] \|\| \[\];/,
    'normalizeRestoredEntry 按 sidecarKind 取白名单，表被替换或改名都会断掉撤销链路',
  );
});
