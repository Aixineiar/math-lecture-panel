/* TK-168-B MERGE：单包双半 @aixineiar/math-lecture 指纹门与镜像门。
 * 只读门禁（零写产物）：构建确定性、包名替换咬合、冻结标识保留、双半镜像字节相等、
 * locale 合并镜像（旧 client 字典全键同值 + 多工作区新增键登记）、补丁单 insert 与包声明对齐、
 * vendor 镜像25对一致。
 * 退出码：0=全绿，1=任一门红。陈旧 vendor/locale/源片在此判红。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectVendorSync, VENDOR_PAIRS } from './vendor-manifest.mjs';
import { buildClientSource } from './build-client.mjs';
import { derivePanelId, deriveNamespace } from '../../src/engine/node/subject.mjs';

import { createHash } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MERGED = path.join(ROOT, 'src/plugin/math-lecture');
const OLD_HOST = path.join(ROOT, 'src/plugin/host');
const OLD_CLIENT = path.join(ROOT, 'src/plugin/client');
const MERGED_PKG = '@aixineiar/math-lecture';
const SIZE_MIN = 100 * 1024;
/* 体积棘轮（D130 口径：>100KiB）：SIZE_MAX 上限按各轮实测上调并留余量：
 * 420→448（D130）→480（D138）→512（D154，NX-04 集合页签域净增 29.8KiB）
 * →520（D161，批次6 三卡：TK-183 清空标记入口 + TK-186 ready 字段消费 +
 * TK-193 复习逐题流，三卡净增约 4.6KiB）
 * →544（D165，8 项实测 UX 缺陷修复净增约 23.5KiB）→576（D166，11 项 UX + 5 项缺陷修复净增约 57KiB；
 * TK-97① minify/CSS 拆分仍暂缓）→580（ST-11/D-31：ai-bus 校验消息投影净增 700B）
 * →620（W7/TK-21+TK-22：1828 行 usePanelComposition 分解进五壳 + 292 键契约，净增 37,166B）
 * →640（W8/TK-14+TK-39：汇总按讲次分页净增 10,187B）；D-32 同型预授权，下界/结构门/用例数/零 skip 不动。
 * →704（W5/D-26～D-32：Toast 自绘常驻/可访问关闭、识别单一来源、标记纯文本快照与确认后落盘、
 *   progress origin 去重、nav/bars/close 契约与 a11y 等真实功能净增，实测约 682KB；lead 本轮
 *   明确授权 704KiB=720,896B，留约 38KB 余量）。 */
const SIZE_MAX = 704 * 1024;

const failures = [];
function gate(name, ok, detail = '') {
  console.log(`[merge-gate] ${ok ? 'ok' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
}

function sha(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

function treeSnapshot(dir, base = dir) {
  const map = {};
  for (const f of walkFiles(dir)) {
    const rel = path.relative(base, f).split(path.sep).join('/');
    map[rel] = sha(fs.readFileSync(f));
  }
  return map;
}

function treeEqual(aDir, bDir, label) {
  const a = treeSnapshot(aDir);
  const b = treeSnapshot(bDir);
  const onlyA = Object.keys(a).filter((k) => !(k in b));
  const onlyB = Object.keys(b).filter((k) => !(k in a));
  const drift = Object.keys(a).filter((k) => k in b && a[k] !== b[k]);
  gate(
    label,
    onlyA.length === 0 && onlyB.length === 0 && drift.length === 0,
    onlyA.length || onlyB.length || drift.length
      ? `onlyOld=${onlyA.length} onlyNew=${onlyB.length} drifted=${drift.length}${drift
          .slice(0, 3)
          .map((d) => ` ${d}`)
          .join('')}`
      : `${Object.keys(a).length} files byte-equal`,
  );
}

/* ── 1. 构建确定性（同 HEAD 两次构建字节一致，且与盘上产物一致） ── */
let clientOnDisk = null;
try {
  clientOnDisk = fs.readFileSync(path.join(MERGED, 'client.js'));
} catch {
  /* below gate reports */
}
let built1 = null;
let built2 = null;
let buildError = null;
try {
  built1 = buildClientSource({ srcRoot: path.join(MERGED, 'src'), pkg: MERGED_PKG });
  built2 = buildClientSource({ srcRoot: path.join(MERGED, 'src'), pkg: MERGED_PKG });
} catch (err) {
  buildError = String((err && err.message) || err);
}
gate(
  'client build determinism (two runs)',
  built1 && built2 && built1.source === built2.source,
  buildError ? buildError : 'same bytes',
);
gate(
  'client.js matches rebuild from source pieces',
  Boolean(clientOnDisk && built1) && clientOnDisk.equals(Buffer.from(built1.source, 'utf8')),
  clientOnDisk ? `bytes=${clientOnDisk.length}` : 'client.js missing',
);

/* ── 2. 体积预算棘轮（D130 口径：>100KiB；上限由 TK-169 S7 起历次实测上调，见 SIZE_MAX 与下方理由） ── */
const bytes = clientOnDisk ? clientOnDisk.length : 0;
gate('client.js size budget', bytes > SIZE_MIN && bytes < SIZE_MAX, `bytes=${bytes} bounds=[${SIZE_MIN},${SIZE_MAX})`);

/* ── 3. 包名替换咬合与冻结标识保留 ── */
const c = clientOnDisk ? clientOnDisk.toString('utf8') : '';
const count = (needle) => c.split(needle).length - 1;
gate('old package name zero remnant', count('math-lecture-panel') === 0, `hits=${count('math-lecture-panel')}`);
gate('loader factory id = new package', count(`id: '${MERGED_PKG}',`) === 1);
gate('remote descriptor package = new package', count(`package: '${MERGED_PKG}',`) === 1);
gate(
  'typeSymbol/codec prefix = new package',
  count(`'${MERGED_PKG}#src-json'`) === 1 && count(`'${MERGED_PKG}#mathLecture/`) === 1,
);
gate('data-plugin-css tag = math-lecture', count(`'data-plugin-css', 'math-lecture'`) === 1);
gate(
  'PANEL_ID/NS frozen values via subject derivation (TK-169 D138/D140: 机制派生、实算值冻结)',
  (() => {
    /* D140 F2：不锁 placeholder 串形态——读产物实际注入的 SUBJECT JSON，用 engine 派生函数
     * 实算 PANEL_ID/NS 并断言 === 冻结现值；placeholder 残留（注入丢失）即判红。 */
    const m = c.match(/const SUBJECT = (\{[^;]*\});/);
    let parsed = null;
    try {
      // eslint-disable-next-line no-new-func
      parsed = m ? new Function(`return (${m[1]})`)() : null;
    } catch {
      parsed = null;
    }
    if (!parsed) return false;
    if (parsed.id !== 'math-lecture' || parsed.displayName.zh !== '高数讲义') return false;
    return (
      derivePanelId(parsed.id) === 'math-lecture' &&
      deriveNamespace(parsed.id) === 'math-lecture.panel' &&
      count("const PANEL_ID = SUBJECT ? SUBJECT.id : 'math-lecture';") === 1 &&
      count("const NS = PANEL_ID + '.panel';") === 1
    );
  })(),
  '产物实算 PANEL_ID=math-lecture / NS=math-lecture.panel；placeholder 残留判红',
);
gate('revision-conflict code unchanged', count('math-lecture/revision-conflict') === 3);
gate('__mlpTest seam present', count('__mlpTest') >= 1);

/* ── 4. 双半镜像字节相等（步6 复制件与旧两包逐字一致） ──
 * TK-169（D138）起合并包按 subject 收敛正向演进：涉及学科参数化的文件与旧两包（回滚锚点，
 * 已在 D136/D137 证据归档）按设计分叉。这些文件进 TK169_DIVERGENT 白名单，其余仍逐字比对；
 * 分叉文件另设值级冻结门（见下方各 gate），冻结值逐一保留。 */
const TK169_DIVERGENT = {
  /* TK-45（A-N-1）：新包 lib/query.mjs 修「有值才落键」后与旧回滚包文件按设计分叉；
   * 旧包 SOURCE 只读（D139④），新包内查询系的冻结面由 nx03/tk013 等既有用例覆盖。 */
  lib: ['digest.mjs', 'store.mjs', 'query.mjs'],
  /* D155（NX-04）：client UX 波按设计分叉的源片 3 → 10。旧两包 SOURCE 只读（D139④），
   * 新包在前向演进里必然改这批源片；白名单外仍逐字比对，分叉文件内全部冻结面仍由
   * 值级冻结门与既有测试锁（tk120 方法面 / tk14 桥 / tk43 config / fe-d LS·DIFFICULTY /
   * tk169-subject 派生值 / 96 属性集），覆盖不减。
   * NX-05（W14 统一查询 UI）：改的源片是 contract/10-panel-contract、panel/130-navigation-state、
   * panel/140-composition、views/95-search-reader、150-apply-test-seam 五项——**全部已在本表内**，
   * 白名单零扩容（D155 的 3→10 已覆盖这批分叉面）。新增项一律追加在尾部。 */
  src: [
    'contract/10-panel-contract.js',
    'panel/140-composition.js',
    'views/95-search-reader.js',
    /* NX-04（D155）追加七项 */
    'core/20-reading-core.js',
    'panel/110-digest-state.js',
    'panel/120-learning-state.js',
    'panel/130-navigation-state.js',
    'views/70-digest.js',
    'views/90-learning.js',
    '150-apply-test-seam.js',
    /* D162（批次6 TK-186）：ready 回传的讲次号/标题消费点物理落在 reader 域的 ready 处理器，
     * 该处理器就在本文件里；挪去别处等于加一层转发，收益为零。10→11，原 10 项逐字不动。
     * 该文件的冻结面由三处锁：tk14（桥 19 消息载荷逐字）、fe-d（LS 14 键与 DIFFICULTY 三值）、
     * tk184-185-187-closeout（能力门控 hasCapability 的定义与四处消费点）。 */
    'panel/100-reader-state.js',
    /* 第二轮收口：UX 波按设计分叉的四片追加在尾部（旧两包 SOURCE 只读，D139④）；
     * 白名单外仍逐字比对，分叉片冻结面由既有值级冻结门与测试锁覆盖，覆盖不减。 */
    'reader/50-injection.js' /* UX-3 主题封条/首帧定位 */,
    'runtime/00-bootstrap.js' /* UX-5 外部点击收起控制器 */,
    'state/60-shared-hooks.js' /* UX-8 选区接线 + UX-11 层级/激活视图 + UX-13 view 落盘 */,
    'style/30-panel-css.js' /* UX-1/4/7/11 CSS */,
    /* W20 ST-62（D-95）：意图消费者 intentPoll/intentAck 改按描述符展开位置实参，与只读旧回滚包
     * （D-46/D139④）按设计分叉；本片冻结面由 tk120（方法面）、tk167（remote block）、
     * tk168-browser-bus、nx05-unified-query、g2-probes 与 w20 调用形状门禁锁住，覆盖不减。 */
    'transport/40-bridge-rpc.js',
  ],
};
function treeEqualExcept(aDir, bDir, label, divergent, mergedOnly = []) {
  const a = treeSnapshot(aDir);
  const b = treeSnapshot(bDir);
  const onlyA = Object.keys(a).filter((k) => !(k in b) && !mergedOnly.includes(k));
  const onlyB = Object.keys(b).filter((k) => !(k in a));
  const drift = Object.keys(a).filter((k) => k in b && a[k] !== b[k] && !divergent.includes(k));
  const missingDivergent = divergent.filter((k) => !(k in a) || !(k in b));
  /* 「新包独有」登记项必须在 a 里、且确实不在 b 里——登记了却没有，或其实两边都有，都判红。 */
  const missingMergedOnly = mergedOnly.filter((k) => !(k in a) || k in b);
  gate(
    label,
    onlyA.length === 0 &&
      onlyB.length === 0 &&
      drift.length === 0 &&
      missingDivergent.length === 0 &&
      missingMergedOnly.length === 0,
    onlyA.length || onlyB.length || drift.length || missingDivergent.length || missingMergedOnly.length
      ? `onlyOld=${onlyA.length} onlyNew=${onlyB.length} drifted=${drift.length}${drift
          .slice(0, 3)
          .map((d) => ` ${d}`)
          .join('')} missingDivergent=${missingDivergent.length} missingMergedOnly=${missingMergedOnly.length}${
          onlyA.length ? ` onlyOld=[${onlyA.slice(0, 3).join(',')}]` : ''
        }`
      : `${Object.keys(a).length} files (divergent ${divergent.length} 白名单外逐字相等, merged-only ${mergedOnly.length} 登记)`,
  );
}
/* D161（阻断②认收）：lib 树的「新包独有」登记类别。
 * 单包 @local/math-lecture 在前向演进里会新增自己的 host 半模块，旧两包 SOURCE 只读、
 * 不可能有同名文件，用「逐字例外表」表达不了。登记进本表即视为合法新增：
 *   - 旧 lib 树仍逐字（除既有 TK169_DIVERGENT.lib 分叉）；
 *   - 登记项必须真的只在新包（两边都有、或登记了却没有，都判红）；
 *   - 未登记的新独有文件仍判红（只增登记，不许漏登记）。
 * 旧文件不可删（onlyB 判红已在门里）。 */
const MERGED_ONLY_LIB = [
  /* TK-197（D160/D161）：22 组 Agent 工具注册的 host 半实现，新包独有。
   * 22 工具定义由 tests/engineering/tk197-agent-tools.test.mjs 锁（A3.2 前 20 组逐字 +
   * PX-4=a 与 §2.8 的 action 归属 + 危险动作 + token 计数）。 */
  'tools.mjs',
  /* 多工作区（docs/workspaces-design.md §3.1）：发现/活动指针/有效配置的 host 侧纯 Node 模块，新包独有；
   * 旧 host 包为只读回滚锚点不新增。冻结面由 tests/host/tk216-workspace-*.test.mjs 锁。 */
  'workspaces.mjs',
];
treeEqualExcept(
  path.join(MERGED, 'lib'),
  path.join(OLD_HOST, 'lib'),
  'lib tree byte-equal host (TK-169 白名单外 + D161 新包独有登记)',
  TK169_DIVERGENT.lib,
  MERGED_ONLY_LIB,
);
treeEqual(path.join(MERGED, 'vendor'), path.join(OLD_HOST, 'vendor'), 'vendor tree byte-equal host');
/* D-43（W7/TK-21）：client src 树的「新包独有」登记类别（对应 lib 树的 MERGED_ONLY_LIB 先例）。
 * TK-21 把 usePanelComposition 的各域渲染体搬进五个域壳，壳与共用纯派生拆成 6 个新源片；
 * 旧两包 SOURCE 只读（D139④），不可能有同名文件。登记进本表即视为合法新增，且同一份清单
 * 同时充当 client.parts.json 追加条目的期望值（两处同一个真相源，避免名单分叉）：
 *   - 旧 src 树仍逐字（除既有 TK169_DIVERGENT.src 分叉）；
 *   - 登记项必须真的只在新包（两边都有、或登记了却没有，都判红 missingMergedOnly）；
 *   - 未登记的新独有文件仍判红 onlyOld（只增登记，不许漏登记，不许通配）；
 *   - 旧文件不可删（onlyB 判红已在门里）。
 * 顺序即 parts.json 的追加顺序（构建器按 parts 顺序拼接，顺序有语义），不得重排。 */
const MERGED_ONLY_SRC = [
  /* TK-21（D-43）：五个域壳 + 壳共用纯派生，追加在旧 16 片之后（见 client.parts.json 尾 6 项） */
  'panel/141-panel-shell-shared.js',
  'panel/142-panel-shell-sidebar.js',
  'panel/143-panel-shell-toolbar.js',
  'panel/144-panel-shell-content.js',
  'panel/145-panel-shell-status-bar.js',
  'panel/146-panel-shell-modals.js',
  /* 多工作区（docs/workspaces-design.md §5.1）：外层工作区壳（列表/切换/代际管理），追加在测试接缝前；
   * client.parts.json 的追加顺序与本表一致。冻结面由 tests/client/workspace-*.test.mjs 锁。 */
  'panel/147-workspace-host.js',
];

treeEqualExcept(
  path.join(MERGED, 'src'),
  path.join(OLD_CLIENT, 'src'),
  'client src pieces byte-equal client (TK-169 白名单外 + D-43 新包独有登记)',
  TK169_DIVERGENT.src,
  MERGED_ONLY_SRC,
);

/* ── 4a. src 面 drift 已无对象：覆盖转由「每项分叉附值级锁用例」承担（ST-65 / D-97） ──
 * TK169_DIVERGENT.src 现覆盖旧回滚包 src 的全部 16 个源片（旧包 src 总数即 16）。
 * 因此 treeEqualExcept() 的 `drift`（白名单外逐字相等）判据在 src 面已无比较对象——
 * 任何源片改动只能是白名单内分叉或 MERGED_ONLY_SRC 新包独有登记，`drift` 恒空。
 * 「白名单登记满 = 逐字门静默失效」这个形态不能留：本门把覆盖面改成显式结构约束，
 * 16 项分叉每项必须登记一条真实存在的值级锁用例（测试文件 + 锚点关键字），
 * 映射不多不少、测试文件必须存在、文本必须含锚点；缺登记 / 登记了不在白名单 /
 * 文件不存在 / 锚点找不到，都判红。`drift` 计算保留，给未来新增源片继续咬合。
 * 锚点须是该用例里真实出现、且锁住本片某个值/行为的断言片段（不是文件名本身）；
 * 逐项登记理由见各条目行尾注释。 */
const SRC_DIVERGENT_LOCK_TESTS = {
  'contract/10-panel-contract.js': {
    test: 'tests/client/ux3-reopen-after-close.test.mjs',
    anchor: 'DOC_BLOB_CACHE_LIMIT' /* DOC_FRAME_LIMIT 与 Blob 缓存上限取值同处并断言下限（ux3 直接读本片） */,
  },
  'panel/140-composition.js': {
    test: 'tests/client/tk022-panel-key-contract.test.mjs',
    anchor: 'const panel = {' /* 面板字面量 161 键逐项 parse 后与运行时 292 键集合比对 */,
  },
  'views/95-search-reader.js': {
    test: 'tests/client/nx05-unified-query.test.mjs',
    anchor: 'unifiedTreeOf' /* 统一查询树/面包屑纯函数值断言（NX-05） */,
  },
  'core/20-reading-core.js': {
    test: 'tests/client/fe-d-tk-client.test.mjs',
    anchor: 'helpers.DIFFICULTY, DIFFICULTY' /* 难度白名单镜像与共享常量逐字一致（TK-18） */,
  },
  'panel/110-digest-state.js': {
    test: 'tests/client/digest-book-overbudget.test.mjs',
    anchor: 'pagePlan' /* 汇总分页计划值（页数≥1）与超预算日志块判定（ST-35） */,
  },
  'panel/120-learning-state.js': {
    test: 'tests/engineering/tk183-mark-clear.test.mjs',
    anchor: 'const clearMarks = useCallback' /* 标记清空动作体与 sidecar 只清本篇（TK-183） */,
  },
  'panel/130-navigation-state.js': {
    test: 'tests/client/ux11-navlevel-per-tab.test.mjs',
    anchor: "docByKey(fx, 'l1').navLevel" /* 目录层级归活动页签所有，逐页签值断言（UX-11） */,
  },
  'views/70-digest.js': {
    test: 'tests/client/g6-probes.test.mjs',
    anchor: 'function buildDigestEntry(' /* 整篇以 collected.html 为准的入口值（TK-14/TK-39） */,
  },
  'views/90-learning.js': {
    test: 'tests/client/ux1-examples-window.test.mjs',
    anchor: 'virtualWindow(200, 0' /* 例题虚拟窗口区间/占位口径值断言（UX-1） */,
  },
  '150-apply-test-seam.js': {
    test: 'tests/client/fe-r-split-docs-hook.test.mjs',
    anchor: '__mlpTest: {' /* 测试接缝导出名单只增不减（≥27 项）（TK-32） */,
  },
  'panel/100-reader-state.js': {
    test: 'tests/client/tk022-panel-key-contract.test.mjs',
    anchor: 'PANEL_READER_KEYS' /* reader 域 31 键清单与运行时键集合逐项相等（TK-22） */,
  },
  'reader/50-injection.js': {
    test: 'tests/bridge/g4-bridge.test.mjs',
    anchor: 'const WB_INJECT =' /* 注入脚本文本求值后与字面量版本逐字一致（TK-166） */,
  },
  'runtime/00-bootstrap.js': {
    test: 'tests/client/g9-inject.test.mjs',
    anchor: 'PRIMITIVES_POLL_LIMIT' /* primitives 探测上限 200 次 / 间隔 300ms 值断言（TK-94） */,
  },
  'state/60-shared-hooks.js': {
    test: 'tests/client/ux8-mark-selection.test.mjs',
    anchor: 'const bridgeFor = useCallback(' /* bridgeFor 接上 onSelection 的源码级防漏接（UX-8） */,
  },
  'style/30-panel-css.js': {
    test: 'tests/client/g3-probes.test.mjs',
    anchor: 'TK-164：BookIcon 读 props.size' /* 本片定义的 BookIcon 尺寸值 16/18（TK-164） */,
  },
  'transport/40-bridge-rpc.js': {
    test: 'tests/client/w20-panel-api-call-shape.test.mjs',
    anchor: 'api.call' /* 手写 api.call 实参个数 == 描述符参数个数（ST-62/ST-63；逐字 drift 已无对象） */,
  },
};
const srcDivergentLockGate = (() => {
  const divergent = TK169_DIVERGENT.src;
  const mapped = Object.keys(SRC_DIVERGENT_LOCK_TESTS);
  const missing = divergent.filter((file) => !mapped.includes(file));
  const extra = mapped.filter((file) => !divergent.includes(file));
  /* nx06 的最小副本只复制 src/plugin 三包 + tools/dev 三脚本（无 tests/、无 package.json），
   * 此时测试树不存在、文件/锚点存在性无从核起：只降级这两项，映射完整性（16/16）仍必查。
   * 用 package.json 判据把「最小副本」与「真仓被删 tests/」区分开——真仓 tests/ 被删但
   * package.json 仍在时，本门按文件缺失全量判红，不放行。 */
  const fullRepoTree = fs.existsSync(path.join(ROOT, 'tests')) && fs.existsSync(path.join(ROOT, 'package.json'));
  const bad = [];
  for (const [file, entry] of Object.entries(SRC_DIVERGENT_LOCK_TESTS)) {
    if (!entry || typeof entry.test !== 'string' || typeof entry.anchor !== 'string' || !entry.test || !entry.anchor) {
      bad.push(`${file}: 登记项缺 test/anchor`);
      continue;
    }
    if (!fullRepoTree) continue;
    const testPath = path.join(ROOT, entry.test);
    if (!fs.existsSync(testPath)) {
      bad.push(`${file}: 测试文件不存在 ${entry.test}`);
      continue;
    }
    if (!fs.readFileSync(testPath, 'utf8').includes(entry.anchor)) {
      bad.push(`${file}: ${entry.test} 文本无锚点 ${entry.anchor}`);
    }
  }
  return {
    ok: missing.length === 0 && extra.length === 0 && bad.length === 0,
    detail:
      `mapped=${mapped.length}/${divergent.length}` +
      (fullRepoTree ? '' : ' fullTree=no(minimal copy: file/anchor checks skipped)') +
      (missing.length ? ` missing=[${missing.slice(0, 3).join(',')}]` : '') +
      (extra.length ? ` extra=[${extra.slice(0, 3).join(',')}]` : '') +
      (bad.length ? ` bad=[${bad.slice(0, 3).join(' | ')}]` : ''),
  };
})();
gate('src divergent entries all carry value-level lock tests', srcDivergentLockGate.ok, srcDivergentLockGate.detail);

gate(
  'host index.js frozen values (TK-169 白名单分叉：识别规则供值行)',
  fs.readFileSync(path.join(MERGED, 'index.js'), 'utf8').includes('rules: this.recognitionRules()') &&
    fs
      .readFileSync(path.join(OLD_HOST, 'index.js'), 'utf8')
      .includes('recognizeFolder(this.config.lectureSourceDir, this.chapters)'),
  '新包 host 显式供值，旧包回滚锚点保留原调用形态',
);
/* D-43（W7/TK-21）：client.parts.json 原口径是「整文件 sha 与旧包逐字相等」。TK-21 的 6 个新源片
 * 登记进 MERGED_ONLY_SRC 后，parts 表必然新增 6 行；整文件 sha 门会把这次合法新增判红。
 * 门改成结构断言（判据反向收紧，不是放宽）：
 *   ① 旧包 16 片条目不得删、不得改名、相对顺序不得变（按旧表逐项在新表里找，必须顺序命中）；
 *   ② 新包里「旧表没有的条目」恰等于 MERGED_ONLY_SRC（不多、不少、相互顺序一致）——
 *      未登记追加判红（MERGED_ONLY_SRC 与 src 树登记同一份清单，两处不会分叉）；
 *   ③ 条目不得重复、必须是字符串数组，JSON 坏掉判红。
 * 注：不要求「旧 16 片整段前缀相等」——150-apply-test-seam.js 是测试接缝，必须留在构建序末尾，
 * 6 个新壳源片插在它前面（见 client.parts.json 实际顺序），旧条目的相对次序仍然全部保留。
 * 旧包自身的 parts.json 与 16 源片一字不动（只读回滚锚点）。 */
const partsGate = (() => {
  try {
    const oldDoc = JSON.parse(fs.readFileSync(path.join(OLD_CLIENT, 'client.parts.json'), 'utf8'));
    const newDoc = JSON.parse(fs.readFileSync(path.join(MERGED, 'client.parts.json'), 'utf8'));
    const oldParts = oldDoc && Array.isArray(oldDoc.parts) ? oldDoc.parts : null;
    const newParts = newDoc && Array.isArray(newDoc.parts) ? newDoc.parts : null;
    if (!oldParts || !newParts) return { ok: false, detail: 'parts 不是数组' };
    if (![...oldParts, ...newParts].every((name) => typeof name === 'string'))
      return { ok: false, detail: 'parts 含非字符串条目' };
    if (new Set(newParts).size !== newParts.length) return { ok: false, detail: '新表有重复条目' };
    const oldSet = new Set(oldParts);
    /* ① 旧条目一个不能少（改名/删除都会在这里掉出来） */
    const missingOld = oldParts.filter((name) => !newParts.includes(name));
    /* ①b 旧条目在新表里的相对顺序（跳过新增项后必须与旧表逐项一致） */
    let cursor = 0;
    let order = true;
    for (const name of newParts) {
      if (!oldSet.has(name)) continue;
      if (name !== oldParts[cursor]) {
        order = false;
        break;
      }
      cursor += 1;
    }
    const orderOk = order && cursor === oldParts.length;
    /* ② 新增项恰为登记表（逐项同序；未登记追加与登记漏加都判红） */
    const added = newParts.filter((name) => !oldSet.has(name));
    const addedOk = added.length === MERGED_ONLY_SRC.length && added.every((name, i) => name === MERGED_ONLY_SRC[i]);
    return {
      ok: missingOld.length === 0 && orderOk && addedOk,
      detail:
        `old=${oldParts.length} new=${newParts.length} missingOld=${missingOld.length} ` +
        `oldOrder=${orderOk ? '保序' : '被重排'} added=${added.length}/${MERGED_ONLY_SRC.length}` +
        (addedOk ? '' : ` [${added.slice(0, 3).join(',')}]`),
    };
  } catch (err) {
    return { ok: false, detail: 'parts.json 读取/解析失败：' + String((err && err.message) || err) };
  }
})();
gate('client.parts.json 结构（旧 16 片逐字保序 + 新增恰为 MERGED_ONLY_SRC）', partsGate.ok, partsGate.detail);
gate(
  'icon = client book line icon (#30)',
  sha(fs.readFileSync(path.join(MERGED, 'icon.svg'))) === sha(fs.readFileSync(path.join(OLD_CLIENT, 'icon.svg'))),
);

/* ── 4b. TK-169 分叉文件的值级冻结门：值逐字不变，仅派生机制改写 ── */
const mergedStoreSrc = fs.readFileSync(path.join(MERGED, 'lib/store.mjs'), 'utf8');
/* NX-01（规格 §3.2／D125 N1）授权 SIDECAR_KINDS 旧六→八，只增 collections/tags 两值；
 * 本门原守卫意图不变：kind 表须由学科描述符派生（禁回退成硬编码字面量数组）。
 * 断言收敛在 SIDECAR_KINDS 声明块内，避免全文件 includes 被同名串误命中。
 * 旧六 kind 的逐字冻结由 tests/engineering/tk169-subject.test.mjs 的 slice(0,6) deepEqual 锁。 */
const sidecarKindsBlock = (() => {
  const start = mergedStoreSrc.indexOf('export const SIDECAR_KINDS');
  if (start < 0) return '';
  const end = mergedStoreSrc.indexOf(']);', start);
  return end < 0 ? mergedStoreSrc.slice(start) : mergedStoreSrc.slice(start, end + 3);
})();
gate(
  'SIDECAR_KINDS subject-derived eight kinds',
  sidecarKindsBlock.includes('...MATH_SUBJECT.sidecarKinds') &&
    sidecarKindsBlock.includes("'edit-overlay'") &&
    sidecarKindsBlock.includes("'drag-overlay'") &&
    sidecarKindsBlock.includes("'collections'") &&
    sidecarKindsBlock.includes("'tags'") &&
    !sidecarKindsBlock.includes("['wrongbook', 'bookmarks', 'marks', 'progress', 'edit-overlay', 'drag-overlay']"),
  '八 kind 冻结值由 tests/engineering/tk169-subject.test.mjs deepEqual 锁（旧六 slice(0,6) 逐字＋追加两项）',
);
const mergedDigestSrc = fs.readFileSync(path.join(MERGED, 'lib/digest.mjs'), 'utf8');
gate(
  'digest TITLE/DESCRIPTION subject template derived',
  mergedDigestSrc.includes('MATH_SUBJECT.digest.title') && mergedDigestSrc.includes('MATH_SUBJECT.digest.description'),
  '插值结果与旧字面量逐字一致由 tests/engineering/tk169-subject.test.mjs 锁',
);

/* ── 5. vendor 镜像 25 对一致（新包主链；W23/D62 §4.4 追加 export-overlay） ── */
const vendorCheck = inspectVendorSync({ root: ROOT, plugin: 'src/plugin/math-lecture' });
gate(
  'merged vendor mirror 25 pairs fresh',
  vendorCheck.ok && vendorCheck.pairCount === VENDOR_PAIRS.length,
  `pairs=${vendorCheck.pairCount} missing=${vendorCheck.missing.length} extra=${vendorCheck.extra.length} drifted=${vendorCheck.drifted.length}`,
);

/* ── 6. locale 合并镜像（旧 client 字典全键同值保序 + 已登记的新增键 + host meta） ──
 * 多工作区新增 10 个 UI 文案键（design §5.5）：新包 locale 的 panel 比只读旧 client 字典多出这些键。
 * 判据仍是结构收紧：旧 56 键不得删、不得改名、不得改值且相对顺序不变；新增键必须恰为登记表
 * （不多、不少）——未登记新增仍判红，登记了却没有也判红。 */
const MERGED_ONLY_LOCALE_KEYS = [
  'emptyIndexUnbuilt',
  'workspace',
  'workspaceLoading',
  'workspaceSwitching',
  'workspaceLoadFailed',
  'workspaceSwitchFailed',
  'workspaceRetry',
  'workspaceNoWorkspace',
  'workspaceUnbuilt',
  'workspaceLectureCount',
];
const zhClient = JSON.parse(fs.readFileSync(path.join(OLD_CLIENT, 'locale/zh.json'), 'utf8'));
const enClient = JSON.parse(fs.readFileSync(path.join(OLD_CLIENT, 'locale/en.json'), 'utf8'));
const zhHost = JSON.parse(fs.readFileSync(path.join(OLD_HOST, 'locale/zh.json'), 'utf8'));
const enHost = JSON.parse(fs.readFileSync(path.join(OLD_HOST, 'locale/en.json'), 'utf8'));
for (const [lang, clientDict, hostDict] of [
  ['zh', zhClient, zhHost],
  ['en', enClient, enHost],
]) {
  const merged = JSON.parse(fs.readFileSync(path.join(MERGED, `locale/${lang}.json`), 'utf8'));
  const { meta, ...panel } = merged;
  const oldKeys = Object.keys(clientDict);
  const panelKeys = Object.keys(panel);
  const missingOld = oldKeys.filter((key) => !(key in panel));
  const changedOld = oldKeys.filter((key) => key in panel && panel[key] !== clientDict[key]);
  const oldOrderOk = oldKeys.every((key, index) => panelKeys[index] === key);
  const addedKeys = panelKeys.filter((key) => !(key in clientDict));
  const addedOk =
    addedKeys.length === MERGED_ONLY_LOCALE_KEYS.length && MERGED_ONLY_LOCALE_KEYS.every((key) => key in panel);
  const panelEqual = missingOld.length === 0 && changedOld.length === 0 && oldOrderOk && addedOk;
  const metaOk =
    meta &&
    typeof meta.title === 'string' &&
    typeof meta.description === 'string' &&
    meta.detail === `docs/DETAIL${lang === 'zh' ? '.zh' : ''}.md`;
  const hostMetaKeys = Object.keys(hostDict.meta || {})
    .sort()
    .join(',');
  const mergedMetaKeys = Object.keys(meta || {})
    .sort()
    .join(',');
  gate(
    `locale/${lang}.json mirror`,
    panelEqual && metaOk && mergedMetaKeys === hostMetaKeys,
    `panelKeys=${panelKeys.length} old=${oldKeys.length} mergedOnly=${addedKeys.length}/${MERGED_ONLY_LOCALE_KEYS.length}` +
      ` missingOld=${missingOld.length} changedOld=${changedOld.length} oldOrder=${oldOrderOk ? '保序' : '被重排'}` +
      ` metaKeys=${mergedMetaKeys}(host:${hostMetaKeys})`,
  );
}

/* ── 7. 补丁单 insert 与包声明对齐 ── */
const patchText = fs.readFileSync(path.join(MERGED, 'cordis.patch.yml'), 'utf8');
const insertCount = count2(patchText, '- insert:');
const rowCount = (patchText.match(/^    - id: /gm) || []).length;
gate(
  'patch: single insert, single row',
  insertCount === 1 && rowCount === 1,
  `inserts=${insertCount} rows=${rowCount}`,
);
gate('patch: row name = package', patchText.includes(`name: '${MERGED_PKG}'`));
gate(
  'patch: no dir overrides (install-mode defaults stay active), no personal path',
  !/^\s{8}(?:outDir|contentDir|sidecarDir):/m.test(patchText) &&
    !/^      lectureSourceDir:/m.test(patchText) &&
    !/[A-Za-z]:\\/.test(patchText),
);

/* ── 8. 包声明（immediately/inject/exports/files/peer/engines） ── */
const pkg = JSON.parse(fs.readFileSync(path.join(MERGED, 'package.json'), 'utf8'));
gate('package name', pkg.name === MERGED_PKG);
gate(
  'dsh.client immediately:false + sidebar inject',
  pkg.dsh &&
    pkg.dsh.client &&
    pkg.dsh.client.platform === 'web' &&
    pkg.dsh.client.immediately === false &&
    JSON.stringify(pkg.dsh.client.inject) === JSON.stringify(['@deepseek-ai/dsh-client-ui-sidebar']),
);
const exportsKeys = Object.keys(pkg.exports || {})
  .sort()
  .join(',');
gate(
  'exports cover host/client/locale/icon',
  exportsKeys === '.,./client,./icon,./locale/*.json,./package.json',
  exportsKeys,
);
const filesAll = (pkg.files || []).join(',');
gate(
  'files cover index/client/lib/vendor/locale/docs/icon',
  ['index.js', 'client.js', 'lib', 'vendor', 'locale/*.json', 'docs', 'icon.svg', 'cordis.patch.yml'].every((f) =>
    filesAll.includes(f),
  ),
  filesAll,
);
gate(
  'peer/engines pinning (DSH 0.3.0 compat values)',
  pkg.peerDependencies &&
    pkg.peerDependencies['@deepseek-ai/cordis'] === '~4.2.0-alpha.4' &&
    pkg.peerDependencies['@deepseek-ai/dsh-typert-protocol'] === '0.3.0-alpha.1' &&
    pkg.peerDependencies.zod === '~4.6.6' &&
    pkg.engines &&
    pkg.engines.node === '>=22.7' &&
    pkg.engines.dsh === '>=0.3.0-alpha.1 <0.4.0-0',
);
gate(
  'dependencies katex/node-html-parser',
  pkg.dependencies && pkg.dependencies.katex === '0.19.1' && pkg.dependencies['node-html-parser'] === '6.1.13',
);
gate('license:MIT', pkg.license === 'MIT');

function count2(text, needle) {
  return text.split(needle).length - 1;
}

console.log(
  `[merge-gate] total=${failures.length === 0 ? 'PASS' : `FAIL(${failures.length}): ${failures.join(', ')}`}`,
);
process.exit(failures.length === 0 ? 0 : 1);
