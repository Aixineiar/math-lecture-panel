/* TK-36（D13b 阶段3，覆盖发现 D5-#1 / D7-#4）：Host handler 读写面的显式 interface 契约。
 *
 * 核验卡 REVIEW-VERIFY TK-36：handler 只依赖按实际 service 成员划出的显式 interface（不 import
 * 具体 service 类）；`resolveView` 表驱动保留（本文件不触面板，g2-probes:207-213 逐字不动）；
 * TK-31 登记卡另验。D-63② 口径：仓内无 tsc，interface = JSDoc @typedef 显式成员声明 + 运行时
 * 成员集合契约断言。
 *
 * 契约判据与负向对照：
 *   ① HOST_SERVICE_MEMBERS / HOST_STORE_MEMBERS 与 handler 源码实际访问集逐项相等（双向）：
 *      declared ⊆ used（每个声明成员确实被 handler 访问）+ used ⊆ declared（handler 不越界访问）；
 *      负向对照：合成源码多一个 service.ghostMember 必判红；声明集抽掉一个成员必判红。
 *   ② 生产形态 service（Object.create(MathLectureService.prototype) + 与构造函数同序装配）
 *      通过 assertHostServiceShape；裸原型、抽成员、坏类型三类负向必抛 TypeError。
 *   ③ handler 模块不 import 具体 service 实现类，JSDoc 依赖显式 interface（operations.mjs）。
 *   ④ interface 面学科无关：声明块不含 sidecar kind 白名单常量与讲义/块 id 正则。
 *
 * 数据安全：夹具只写 tests/.tmp/tk36-interface-<唯一后缀>/（store-fixture 的 ST-18 唯一命名），
 * 不读不写真实 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HOST_SERVICE_MEMBERS,
  HOST_SERVICE_LAZY_MEMBERS,
  HOST_SERVICE_FUNCTION_MEMBERS,
  HOST_SERVICE_MAP_MEMBERS,
  HOST_STORE_MEMBERS,
  HOST_STORE_FUNCTION_MEMBERS,
  assertHostServiceShape,
  assertHostStoreShape,
} from '../../src/math/operations.mjs';
import {
  MathLectureService,
  DigestCache,
  LectureFileCache,
  createNxHandlers,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot, writeJson } from './store-fixture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const FIXTURE_ROOT = uniqueFixtureRoot('tk36-interface');
const NOW = '2026-12-01T00:00:00.000Z';

/* 与 MathLectureService 构造函数同序的装配（index.js:1122-1141 形态），只换掉 ctx 注册与真实 Store 位置。
 * 刻意不 new 具体类（与 TK-11 先例一致）：本用例验的是生产原型方法 + 生产 handler + 生产 bus 的组合，
 * 新增的 interface 断言也必须在这个生产形态上通过。 */
function makeProductionService() {
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    generatedAt: NOW,
    chapters: [],
    lectures: [],
  });
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: FIXTURE_ROOT,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  };
  service.store = store;
  service.logger = { error() {} };
  service.digestCache = new DigestCache();
  service.lectureFileCache = new LectureFileCache();
  service.chapters = [];
  service.intentQueue = new IntentQueue();
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  return { service, store, intentQueue: service.intentQueue };
}

/* ── handler 源码访问集扫描 ─────────────────────────────────────────────
 * 口径：phase2/phase3 handler 文件整文扫描（全部 helper 与工厂都在同一文件）；
 * index.js 只取 NX handler 相关顶层函数段——createNxHandlers 与其调用的 pushUndo /
 * unifiedContext / unifiedBranchRows / unifiedQuery。顶层函数按「列 0 的 `}`」收尾
 * （本文件 prettier 格式化一致，函数体内无列 0 闭合行）。
 * 正则只认 `service.<成员>` / `service.store.<成员>` 字面访问；字符串/模板内的同形文本不参与
 * 语义（当前树里没有这种写法）。 */
function topLevelFunctionText(file, name) {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^(export )?function ${name}\\(`).test(line));
  assert.notEqual(start, -1, `${file} 未找到顶层函数 ${name}`);
  const end = lines.findIndex((line, index) => index > start && line === '}');
  assert.notEqual(end, -1, `${file} 未找到 ${name} 的顶层闭合行`);
  return lines.slice(start, end + 1).join('\n');
}

function handlerSources() {
  return [
    fs.readFileSync(path.join(ROOT, 'src/math/phase2-handlers.mjs'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'src/math/phase3-handlers.mjs'), 'utf8'),
    ...['createNxHandlers', 'pushUndo', 'unifiedContext', 'unifiedBranchRows', 'unifiedQuery'].map((name) =>
      topLevelFunctionText('src/plugin/math-lecture/index.js', name),
    ),
  ].join('\n');
}

function collectServiceAccesses(source) {
  const names = new Set();
  for (const match of source.matchAll(/\bservice\.([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  return [...names].sort();
}

function collectStoreAccesses(source) {
  const names = new Set();
  for (const match of source.matchAll(/\bservice\.store\.([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  return [...names].sort();
}

/* 双向集合相等断言：declared ⊇ used 与 used ⊇ declared 分别报出差集，便于定位越界/漏声明。 */
function assertInterfaceMatchesUsage(declared, used, label) {
  const declaredSet = new Set(declared);
  const usedSet = new Set(used);
  const missingInDeclaration = used.filter((name) => !declaredSet.has(name));
  const unusedInHandlers = declared.filter((name) => !usedSet.has(name));
  assert.deepEqual(
    missingInDeclaration,
    [],
    `${label}: handler 访问了 interface 未声明的成员：${missingInDeclaration.join(', ')}`,
  );
  assert.deepEqual(
    unusedInHandlers,
    [],
    `${label}: interface 声明了 handler 未访问的成员：${unusedInHandlers.join(', ')}`,
  );
}
/* 上面两行相等即集合相等：missingInDeclaration=used−declared，unusedInHandlers=declared−used。 */

test('TK-36① interface 成员集 == handler 实际访问集（逐项相等，含 store 子面）', () => {
  const source = handlerSources();
  const usedService = collectServiceAccesses(source);
  const usedStore = collectStoreAccesses(source);

  assert.equal(
    HOST_SERVICE_MEMBERS.length,
    15,
    '顶层成员实测 15（基线卡面 16：TK-4 把 read* 三读点收敛到 store 后差 1，见 RESULTS 成员枚举表）',
  );
  assertInterfaceMatchesUsage(HOST_SERVICE_MEMBERS, usedService, 'service 读写面');
  assertInterfaceMatchesUsage(HOST_STORE_MEMBERS, usedStore, 'service.store 子面');

  /* 惰性槽与函数成员必须是顶层成员的子集，避免两张清单互相漂移。 */
  for (const name of HOST_SERVICE_LAZY_MEMBERS) assert.ok(HOST_SERVICE_MEMBERS.includes(name), name);
  for (const name of HOST_SERVICE_FUNCTION_MEMBERS) assert.ok(HOST_SERVICE_MEMBERS.includes(name), name);
  for (const name of HOST_SERVICE_MAP_MEMBERS) assert.ok(HOST_SERVICE_LAZY_MEMBERS.includes(name), name);
  for (const name of HOST_STORE_FUNCTION_MEMBERS) assert.ok(HOST_STORE_MEMBERS.includes(name), name);
  assert.equal(HOST_SERVICE_MEMBERS.length, new Set(HOST_SERVICE_MEMBERS).size, '成员清单不得重复');
  assert.equal(HOST_STORE_MEMBERS.length, new Set(HOST_STORE_MEMBERS).size, 'store 清单不得重复');
  assert.ok(Object.isFrozen(HOST_SERVICE_MEMBERS) && Object.isFrozen(HOST_STORE_MEMBERS), '两张清单须冻结');
});

test('TK-36① 负向对照：合成源码多一个成员 / 声明集少一个成员，双向判据都必红', () => {
  const synthetic = `${handlerSources()}\nfunction ghost(service) { return service.ghostMember(); }\n`;
  const usedWithGhost = collectServiceAccesses(synthetic);
  assert.deepEqual(
    usedWithGhost.filter((name) => !HOST_SERVICE_MEMBERS.includes(name)),
    ['ghostMember'],
    '扫描器须能识别越界访问',
  );
  assert.throws(
    () => assertInterfaceMatchesUsage(HOST_SERVICE_MEMBERS, usedWithGhost, 'service 读写面'),
    /ghostMember/,
    'handler 越界访问必须判红',
  );

  const declaredMinusOne = HOST_SERVICE_MEMBERS.filter((name) => name !== 'digestCache');
  const realUsed = collectServiceAccesses(handlerSources());
  assert.throws(
    () => assertInterfaceMatchesUsage(declaredMinusOne, realUsed, 'service 读写面'),
    /digestCache/,
    '声明集抽掉被访问成员必须判红',
  );

  const declaredPlusOne = [...HOST_SERVICE_MEMBERS, 'ghostMember'];
  assert.throws(
    () => assertInterfaceMatchesUsage(declaredPlusOne, realUsed, 'service 读写面'),
    /ghostMember/,
    '声明集多一个 handler 不访问的成员必须判红',
  );
});

test('TK-36② 生产形态 service 通过运行时成员集合断言；裸原型/抽成员/坏类型三类必抛', () => {
  const { service, store, intentQueue } = makeProductionService();

  assert.equal(assertHostServiceShape(service), true, '生产形态 service 必须通过 interface 断言');
  assert.equal(assertHostStoreShape(store), true, '生产 Store 必须通过 store 子面断言');

  /* 负向①：裸原型（只有 prototype 方法，没有实例成员）——断言不得恒真。 */
  const bare = Object.create(MathLectureService.prototype);
  assert.throws(() => assertHostServiceShape(bare), /bus is missing/, '裸原型必须判红（防断言空转）');

  /* 负向②：抽掉已声明成员。 */
  const savedDigestCache = service.digestCache;
  delete service.digestCache;
  assert.throws(() => assertHostServiceShape(service), /digestCache is missing/, '抽掉 digestCache 必须判红');
  service.digestCache = savedDigestCache;

  /* 负向③：类型不符（函数成员被换成字符串；惰性槽出现时类型错）。 */
  const savedListExamples = service.listExamples;
  service.listExamples = 'not-a-function';
  assert.throws(() => assertHostServiceShape(service), /listExamples must be a function/, '函数成员类型不符必须判红');
  service.listExamples = savedListExamples;

  service.phase2StateSeq = 'not-a-number';
  assert.throws(
    () => assertHostServiceShape(service),
    /phase2StateSeq must be a number when present/,
    '惰性槽已出现但类型错必须判红',
  );
  delete service.phase2StateSeq;

  /* 惰性槽缺失合法：构造后、首次使用前就是 undefined。 */
  assert.equal(service.phase2StateSnapshot, undefined, '惰性槽构造后未创建');
  assert.equal(assertHostServiceShape(service), true, '惰性槽缺失不判红');

  /* 负向④：store 子面缺读点（prototype 方法用自有属性遮蔽成 undefined，再删遮蔽恢复）。 */
  store.readManifest = undefined;
  assert.throws(() => assertHostStoreShape(store), /store\.readManifest is missing/, 'store 缺 readManifest 必须判红');
  assert.throws(
    () => assertHostServiceShape(service),
    /store\.readManifest is missing/,
    'service 断言必须把 store 子面问题一并报出',
  );
  delete store.readManifest;
  assert.equal(assertHostStoreShape(store), true, '删除遮蔽后 store 子面恢复通过');

  /* 负向⑤：一次报全部问题（不静默只报第一条）。 */
  delete service.config;
  delete service.bus;
  assert.throws(
    () => assertHostServiceShape(service),
    /bus is missing.*config is missing|config is missing.*bus is missing/,
    '缺失问题须一次列全',
  );

  intentQueue.dispose();
});

test('TK-36③ handler 模块不 import 具体 service 实现类，JSDoc 依赖 operations.mjs 的 HostService', () => {
  for (const file of ['src/math/phase2-handlers.mjs', 'src/math/phase3-handlers.mjs']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /MathLectureService/, `${file} 不得引用具体 service 类`);
    assert.doesNotMatch(source, /plugin\/math-lecture\/index\.js/, `${file} 不得 import 具体类所在文件`);
    assert.match(
      source,
      /import\('\.\/operations\.mjs'\)\.HostService/,
      `${file} 的 handler 工厂须以 HostService interface 标注 service 参数`,
    );
  }

  const indexSource = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/index.js'), 'utf8');
  assert.match(
    indexSource,
    /assertHostServiceShape\(this\)/,
    '生产装配点（MathLectureService 构造函数）必须实跑 interface 断言',
  );
  assert.match(
    indexSource,
    /import\('\.\/vendor\/math\/operations\.mjs'\)\.HostService/,
    'createNxHandlers 须以 HostService interface 标注 service 参数',
  );
});

test('TK-36④ interface 面学科无关：声明块不含 sidecar kind 白名单常量与讲义/块 id 正则', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/math/operations.mjs'), 'utf8');
  const start = source.indexOf('TK-36（D13b 阶段3）interface start');
  const end = source.indexOf('TK-36 interface end');
  assert.ok(start !== -1 && end > start, 'interface 声明块标记须在位（start/end）');
  const block = source.slice(start, end);
  assert.doesNotMatch(block, /SIDECAR_KINDS/, 'interface 不得复制 sidecar kind 白名单常量');
  assert.doesNotMatch(block, /BLOCK_ID_PATTERN/, 'interface 不得复制块 id 正则');
  assert.doesNotMatch(block, /\^l\[0-9\]/, 'interface 不得复制讲义 id 正则');
  assert.doesNotMatch(block, /sidecarKinds/, 'interface 不得直读学科描述符的 sidecarKinds 字段');
});
