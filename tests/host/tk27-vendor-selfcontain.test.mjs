/* 覆盖 TK-27（D11-#1 / D8-#1 / T-Plugin-#8，be-perf-07）：host 包自包含止血的一致性门禁。
 * 核验卡: REVIEW-VERIFY TK-27。前置 TK-26 红探针（evidence/p2-be-tests-b/tk26-run2.txt，10 处越界 import）。
 * 口径: ① vendor 副本与源字节相等（两份漂移即红）；② vendor 清单完整无多余；
 *       ③ host 包 import 图全落包内、bare import 全声明（仓库侧静态扫描，与 tk26 探针同算法）；
 *       ④ files 收录 vendor、dependencies 版本与仓库现用一致；⑤ apply 资产探测缺失抛带指引 config-invalid。
 * 异目录 pack 加载形态由按需探针 evidence/p2-be-tests-b/tk26-pack-load-probe.mjs 验收，不进常驻 runner。
 * TK-168-A2：VENDOR_PAIRS 改读共享机械清单 tools/dev/vendor-manifest.mjs（与 vendor:sync/check 共读），
 * 13 对冻结基线逐字保留为棘轮锚点，原断言逐条不变，另加只增/结构守卫两用例（D90 只增不减、零 skip）。
 *
 * TK-37（D12-#1，引擎化约束）：本文件原只验旧回滚包 src/plugin/host 一个 vendor 目标；现改为
 * **同时覆盖两个 vendor 目标**——目标集合直接读 tools/dev/vendor-manifest.mjs 的 VENDOR_TARGET_PLUGINS
 * （['src/plugin/host', 'src/plugin/math-lecture']，与 vendor:sync / vendor:check 同源），逐目标跑
 * 字节相等 / 清单完整 / import 边界 / bare 声明 / files+dependencies / STYLES_DIR 锚点 / 资产探测。
 * 旧包保留为回滚锚点（TK-20 不删旧包），因此它仍是本门禁的一半对象；交付物 src/plugin/math-lecture
 * 是另一半。断言强度不变：每个目标各自判红，失败消息带目标名。
 *
 * scanBoundary 的一处精度修正（TK-37 切换暴露）：原正则 /from\s*['"]([^'"]+)['"]/ 会把
 * client.js 里工具参数名数组中的 `"from","to"` 当成 import 说明符（数据字面量，非 import 语句），
 * 对旧 host 包无影响（包内无 client.js），对单包双半的 math-lecture 产生 2 条假阳性。
 * 现加前置负向回顾 (?<![\w$"'])：`from` 前紧跟引号/标识符字符的匹配一律不是 ESM import
 * （真实形态是 `import x from 'y'` / `} from './x'` / `export * from './x'`，前面是空白或 `}`）。
 * 只去假阳性、不放行真越界——变异验证见交付清单（临时包内植入越界相对 import 与未声明 bare import 仍判红）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  VENDOR_PAIRS,
  FROZEN_VENDOR_PAIRS_BASELINE,
  VENDOR_TARGET_PLUGINS,
  validateVendorManifest,
} from '../../tools/dev/vendor-manifest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/* TK-37：两个 vendor 目标（回滚包 + 交付物）逐个覆盖，目标集合与 vendor:sync/check 同源。 */
const PLUGIN_ROOTS = VENDOR_TARGET_PLUGINS.map((rel) => ({ rel, root: path.join(ROOT, rel) }));

/* 各目标自己的 lib/assets.mjs（资产探测按包根各自解析，PACKAGE_ROOT 由模块位置推导）。 */
const ASSET_MODULES = await Promise.all(
  PLUGIN_ROOTS.map(async ({ rel, root }) => ({
    rel,
    mod: await import(pathToFileURL(path.join(root, 'lib/assets.mjs')).href),
  })),
);

/* vendor 镜像清单：TK-27 的 5 个 shared 模块与 katex.mjs、3 份 styles 资产，
 * 加 TK-113 迁入的 shared/recognition.mjs；D102 再纳入 AIAPI 的 operations/ai-bus 两对代码镜像，
 * 保持 host 包内自包含，11→13 只增不减。
 * TK-168-A2 清单来源等价演进（卡 A2 / D90）：VENDOR_PAIRS 改读共享机械清单
 * tools/dev/vendor-manifest.mjs（vendor:sync/vendor:check 与本测试共读同一来源）；
 * 下方 FROZEN_BASELINE_PAIRS 逐字保留原 13 对字面量作只增棘轮锚点，
 * 原字节相等/恰 13 无缺失无多余/outside=[]/undeclared=[] 断言全部不变。 */
const FROZEN_BASELINE_PAIRS = [
  ['src/shared/read-json.mjs', 'vendor/shared/read-json.mjs'],
  ['src/shared/errors.mjs', 'vendor/shared/errors.mjs'],
  ['src/shared/constants.mjs', 'vendor/shared/constants.mjs'],
  ['src/shared/recognition.mjs', 'vendor/shared/recognition.mjs'],
  ['src/shared/format.mjs', 'vendor/shared/format.mjs'],
  ['src/shared/block-render.mjs', 'vendor/shared/block-render.mjs'],
  ['src/shared/atomic-write.mjs', 'vendor/shared/atomic-write.mjs'],
  ['src/math/operations.mjs', 'vendor/math/operations.mjs'],
  ['src/engine/node/ai-bus.mjs', 'vendor/engine/node/ai-bus.mjs'],
  ['src/engine/node/intent-queue.mjs', 'vendor/engine/node/intent-queue.mjs'],
  ['src/math/phase2-operations.mjs', 'vendor/math/phase2-operations.mjs'],
  ['src/math/phase2-handlers.mjs', 'vendor/math/phase2-handlers.mjs'],
  ['src/shared/bridge-contract.mjs', 'vendor/shared/bridge-contract.mjs'],
  ['src/template/build/katex.mjs', 'vendor/template/build/katex.mjs'],
  ['src/template/styles/generated/dual.css', 'vendor/template/styles/dual.css'],
  ['src/template/runtime/reading-core.js', 'vendor/template/styles/reading-core.js'],
  ['src/template/styles/lecture-paper/chrome.html', 'vendor/template/styles/lecture-paper/chrome.html'],
];

function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/* 与 tk26-pack-load-probe.mjs 的 scanBoundary 同算法：相对 import 不得越出包根，
 * bare import 须在 dependencies/peerDependencies 声明（node: 内置除外）。
 * TK-37：`from` 前紧跟引号/标识符字符的匹配不是 import 语句（数据字面量），加负向回顾去假阳性。 */
function scanBoundary(pkgRoot) {
  const files = walkFiles(pkgRoot).filter((f) => /\.(mjs|js)$/.test(f));
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
  const allowed = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.peerDependencies || {})]);
  const outside = [];
  const undeclared = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const specs = new Set([
      ...[...src.matchAll(/(?<![\w$"'])from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
      ...[...src.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
    ]);
    for (const spec of specs) {
      const rel = path.relative(pkgRoot, f);
      if (spec.startsWith('.')) {
        const resolved = path.resolve(path.dirname(f), spec);
        if (!resolved.startsWith(pkgRoot + path.sep)) outside.push({ file: rel, spec });
      } else if (!spec.startsWith('node:')) {
        const base = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        if (!allowed.has(base)) undeclared.push({ file: rel, spec, base });
      }
    }
  }
  return { outside, undeclared, scannedFiles: files.length };
}

test('两个 vendor 目标都在门禁内（TK-37 引擎化：VENDOR_TARGET_PLUGINS 含回滚包与交付物）', () => {
  for (const required of ['src/plugin/host', 'src/plugin/math-lecture']) {
    assert.ok(
      VENDOR_TARGET_PLUGINS.includes(required),
      `目标集合须含 ${required}（与 vendor:sync/check 同源；缺失即漏检）`,
    );
  }
  for (const { rel, root } of PLUGIN_ROOTS) {
    assert.ok(fs.existsSync(path.join(root, 'package.json')), `目标包在位：${rel}`);
    assert.ok(fs.existsSync(path.join(root, 'vendor')), `目标 vendor 目录在位：${rel}`);
  }
});

test('vendor 21 文件与源字节相等（漂移门禁，D102/TK-169 新增 operations/ai-bus/subject/phase3 八对）', () => {
  for (const { rel, root } of PLUGIN_ROOTS) {
    for (const [src, vendored] of VENDOR_PAIRS) {
      const a = fs.readFileSync(path.join(ROOT, src));
      const b = fs.readFileSync(path.join(root, vendored));
      assert.ok(a.equals(b), `[${rel}] ${vendored} 与源 ${src} 字节不一致，须重新复制刷新 vendor`);
    }
  }
});

test('vendor 清单恰为 21 文件，无缺失无多余', () => {
  for (const { rel, root } of PLUGIN_ROOTS) {
    const actual = walkFiles(path.join(root, 'vendor'))
      .map((f) => path.relative(root, f).split(path.sep).join('/'))
      .sort();
    const expected = VENDOR_PAIRS.map(([, v]) => v).sort();
    assert.deepEqual(actual, expected, `[${rel}] vendor 目录与清单不一致`);
  }
});

test('host 包 import 图无越界相对 import', () => {
  for (const { rel, root } of PLUGIN_ROOTS) {
    const { outside } = scanBoundary(root);
    assert.deepEqual(outside, [], `[${rel}] 相对 import 越出包根：` + JSON.stringify(outside));
  }
});

test('host 包 bare import 全部在 dependencies/peerDependencies 声明', () => {
  for (const { rel, root } of PLUGIN_ROOTS) {
    const { undeclared } = scanBoundary(root);
    assert.deepEqual(undeclared, [], `[${rel}] 未声明 bare 依赖：` + JSON.stringify(undeclared));
  }
});

test('files 收录 vendor，katex/node-html-parser 声明为包依赖且版本与仓库现用一致', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const { rel, root } of PLUGIN_ROOTS) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.ok(pkg.files.includes('vendor'), `[${rel}] files 须收录 vendor`);
    assert.equal(pkg.dependencies.katex, rootPkg.dependencies.katex, `[${rel}] katex 版本与仓库一致`);
    assert.equal(
      pkg.dependencies['node-html-parser'],
      rootPkg.dependencies['node-html-parser'],
      `[${rel}] node-html-parser 版本与仓库一致`,
    );
  }
});

test('digest STYLES_DIR 锚定包内 vendor，不再上溯仓库布局', () => {
  for (const { rel, root } of PLUGIN_ROOTS) {
    const src = fs.readFileSync(path.join(root, 'lib/digest.mjs'), 'utf8');
    assert.match(src, /const STYLES_DIR = path\.join\(PACKAGE_ROOT, 'vendor\/template\/styles'\)/, `[${rel}]`);
    assert.doesNotMatch(src, /path\.resolve\(__dirname, '\.\.\/\.\.\/\.\.\/\.\.'\)/, `[${rel}]`);
  }
});

test('资产齐全时 apply 探测通过', () => {
  for (const { rel, mod } of ASSET_MODULES) {
    assert.deepEqual(mod.missingDigestAssets(), [], `[${rel}] 包内资产应齐全`);
    assert.doesNotThrow(() => mod.assertDigestAssets(), `[${rel}] 资产齐全不得抛`);
  }
});

test('资产全缺时抛 config-invalid 附指引（TK-26 卡②）', (t) => {
  for (const { rel, mod } of ASSET_MODULES) {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk27-assets-'));
    t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
    assert.throws(
      () => mod.assertDigestAssets(empty),
      (err) => {
        assert.equal(err.code, 'math-lecture/config-invalid', `[${rel}]`);
        assert.match(err.message, /vendor/, `[${rel}] 指引须指向 vendor 资产`);
        assert.match(err.message, /dual\.css/, `[${rel}] 须列出缺失文件`);
        assert.deepEqual(err.details.missing, mod.DIGEST_ASSET_FILES, `[${rel}]`);
        return true;
      },
    );
  }
});

test('部分缺失时只报实际缺失文件', (t) => {
  for (const { rel, mod } of ASSET_MODULES) {
    const partial = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk27-assets-'));
    t.after(() => fs.rmSync(partial, { recursive: true, force: true }));
    fs.writeFileSync(path.join(partial, 'dual.css'), '/* fixture */');
    const missing = mod.missingDigestAssets(partial);
    assert.deepEqual(missing, [path.join('lecture-paper', 'chrome.html'), 'reading-core.js'], `[${rel}]`);
    assert.throws(
      () => mod.assertDigestAssets(partial),
      (err) => err.code === 'math-lecture/config-invalid' && err.details.missing.length === 2,
      `[${rel}]`,
    );
  }
});

test('vendor 清单只增棘轮：共享机械清单逐字包含冻结 13 对基线（TK-168-A2）', () => {
  assert.deepEqual(FROZEN_VENDOR_PAIRS_BASELINE, FROZEN_BASELINE_PAIRS, '模块冻结地板须与测试锚点逐字一致');
  assert.ok(VENDOR_PAIRS.length >= FROZEN_BASELINE_PAIRS.length, '清单对数只能随新增源镜像增加');
  for (const pair of FROZEN_BASELINE_PAIRS) {
    assert.ok(
      VENDOR_PAIRS.some(([s, v]) => s === pair[0] && v === pair[1]),
      `冻结基线对不得从清单删除：${pair[0]} -> ${pair[1]}`,
    );
  }
  assert.equal(new Set(VENDOR_PAIRS.map(([s]) => s)).size, VENDOR_PAIRS.length, '源路径不得重复');
  assert.equal(new Set(VENDOR_PAIRS.map(([, v]) => v)).size, VENDOR_PAIRS.length, '镜像路径不得重复');
});

test('清单结构守卫：删对/重复/非法路径被 validateVendorManifest 拒绝（TK-168-A2）', () => {
  assert.throws(() => validateVendorManifest(VENDOR_PAIRS.slice(1)), /ratchet violated/, '删冻结对须抛错');
  assert.throws(() => validateVendorManifest([...VENDOR_PAIRS, VENDOR_PAIRS[0]]), /duplicate/, '重复对须抛错');
  assert.throws(
    () => validateVendorManifest([...VENDOR_PAIRS, ['src/shared/x.mjs', '../outside.mjs']]),
    /invalid vendor target path/,
    '越界镜像路径须抛错',
  );
  assert.throws(() => validateVendorManifest([]), /non-empty/, '空清单须抛错');
  const grown = validateVendorManifest([
    ...VENDOR_PAIRS,
    ['src/shared/new-module.mjs', 'vendor/shared/new-module.mjs'],
  ]);
  assert.equal(grown.pairCount, VENDOR_PAIRS.length + 1, '新增源镜像对只增放行');
});

test('TK-169 D138＋NX-01/03＋TK-197＋W23：subject＋phase3 四对追加至21、timeline 至22、nx-row 至23、tool-definitions 至24、export-overlay 至25，原17对顺序逐字保留', () => {
  /* NX-03：统一行结构 shared/nx-row.mjs 成对镜像 → 22→23（只增，原 22 对顺序逐字）。
   * TK-197（D160）：22 组 Agent 工具定义单源 math/tool-definitions.mjs 成对镜像 → 23→24
   * （只增，原 23 对顺序逐字；工具定义跨运行时无 Node 依赖，随 host 包自包含）。
   * W23（D62 §4.4）：export 覆盖层纯函数 math/export-overlay.mjs 成对镜像 → 24→25（只增）。 */
  assert.equal(VENDOR_PAIRS.length, 25);
  const original = FROZEN_BASELINE_PAIRS.slice(0, 17);
  let cursor = 0;
  for (const pair of VENDOR_PAIRS) {
    if (cursor < original.length && pair[0] === original[cursor][0] && pair[1] === original[cursor][1]) cursor += 1;
  }
  assert.equal(cursor, 17);
  /* 追加项一律落清单末尾：NX-01 的 timeline 退到倒数第四位，NX-03 的 nx-row 倒数第三，
   * TK-197 的 tool-definitions 倒数第二，W23 的 export-overlay 在末位；前 24 对顺序逐字不动。 */
  assert.deepEqual(VENDOR_PAIRS.at(-1), ['src/math/export-overlay.mjs', 'vendor/math/export-overlay.mjs']);
  assert.deepEqual(VENDOR_PAIRS.at(-2), ['src/math/tool-definitions.mjs', 'vendor/math/tool-definitions.mjs']);
  assert.deepEqual(VENDOR_PAIRS.at(-3), ['src/shared/nx-row.mjs', 'vendor/shared/nx-row.mjs']);
  assert.deepEqual(VENDOR_PAIRS.slice(0, 24), [
    ...FROZEN_BASELINE_PAIRS,
    ['src/engine/node/subject.mjs', 'vendor/engine/node/subject.mjs'],
    ['src/math/subject.mjs', 'vendor/math/subject.mjs'],
    ['src/math/phase3-operations.mjs', 'vendor/math/phase3-operations.mjs'],
    ['src/math/phase3-handlers.mjs', 'vendor/math/phase3-handlers.mjs'],
    ['src/engine/node/timeline.mjs', 'vendor/engine/node/timeline.mjs'],
    ['src/shared/nx-row.mjs', 'vendor/shared/nx-row.mjs'],
    ['src/math/tool-definitions.mjs', 'vendor/math/tool-definitions.mjs'],
  ]);
});
