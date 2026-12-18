/* TK-168-A2：host vendor 镜像共享机械清单（构建工具与测试共读的单一来源）。
 * VENDOR_PAIRS 原为 tests/host/tk27-vendor-selfcontain.test.mjs 内联字面量，本模块把它提成
 * tools/dev/sync-host-vendor.mjs（vendor:sync / vendor:check）与 tk27 共读的机械清单。
 * 棘轮（D37/D52 口径）：13 对基线只增不减，TK-168-A3 追加4对至17对；validateVendorManifest
 * 在模块加载时自检，删对/重复/非法路径直接抛错，自动化不得借刷新删对。
 * 本模块只做清单与只读检查；写镜像的动作在 sync-host-vendor.mjs，且永不删除文件。 */
import fs from 'node:fs';
import path from 'node:path';

/* 冻结基线：TK-27 的 5 个 shared 模块与 katex.mjs、3 份 styles 资产，加 TK-113 迁入的
 * shared/recognition.mjs；D102 再纳入 AIAPI 的 operations/ai-bus 两对代码镜像，11→13。
 * 此表是只增棘轮的地板，任何后续演进不得从中删对。 */
export const FROZEN_VENDOR_PAIRS_BASELINE = [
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

/* 现行清单：TK-168-A3 起17对；TK-169 追加 subject 两对＋phase3 两对至21对（D138 预授权：
 * VENDOR_PAIRS 只增）。新增源镜像时在此追加，并同步冻结基线之后的棘轮断言。 */
export const VENDOR_PAIRS = [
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
  ['src/engine/node/subject.mjs', 'vendor/engine/node/subject.mjs'],
  ['src/math/subject.mjs', 'vendor/math/subject.mjs'],
  ['src/math/phase3-operations.mjs', 'vendor/math/phase3-operations.mjs'],
  ['src/math/phase3-handlers.mjs', 'vendor/math/phase3-handlers.mjs'],
  ['src/engine/node/timeline.mjs', 'vendor/engine/node/timeline.mjs'],
  /* NX-03：统一行结构纯函数（§3.4 四个消费点共用一份序列化）随 host 包自包含镜像。 */
  ['src/shared/nx-row.mjs', 'vendor/shared/nx-row.mjs'],
  /* TK-197（D160）：22 组 Agent 工具定义单源随 host 包自包含镜像（跨运行时无 Node 依赖）。 */
  ['src/math/tool-definitions.mjs', 'vendor/math/tool-definitions.mjs'],
  /* W23（D62 §4.4）：export 覆盖层纯函数随 host 包自包含镜像（phase3-handlers 直接 import）。 */
  ['src/math/export-overlay.mjs', 'vendor/math/export-overlay.mjs'],
];

function isRelPosix(rel) {
  return (
    typeof rel === 'string' &&
    rel.length > 0 &&
    !path.isAbsolute(rel) &&
    !rel.includes('\\') &&
    !rel.split('/').includes('..') &&
    !rel.startsWith('/')
  );
}

/* 清单结构守卫：pair 形状、相对路径、前缀、去重、冻结基线只增不减。违例抛错（先红）。 */
export function validateVendorManifest(pairs) {
  if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('vendor manifest must be a non-empty array');
  const seenSrc = new Set();
  const seenVendor = new Set();
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2)
      throw new Error(`invalid vendor pair shape: ${JSON.stringify(pair)}`);
    const [src, vendored] = pair;
    if (!isRelPosix(src) || !src.startsWith('src/')) throw new Error(`invalid vendor source path: ${src}`);
    if (!isRelPosix(vendored) || !vendored.startsWith('vendor/'))
      throw new Error(`invalid vendor target path: ${vendored}`);
    if (seenSrc.has(src)) throw new Error(`duplicate vendor source: ${src}`);
    if (seenVendor.has(vendored)) throw new Error(`duplicate vendor target: ${vendored}`);
    seenSrc.add(src);
    seenVendor.add(vendored);
  }
  for (const [src, vendored] of FROZEN_VENDOR_PAIRS_BASELINE) {
    const hit = pairs.some(([s, v]) => s === src && v === vendored);
    if (!hit) throw new Error(`vendor manifest ratchet violated: frozen pair removed (${src} -> ${vendored})`);
  }
  return { pairCount: pairs.length, baselineCount: FROZEN_VENDOR_PAIRS_BASELINE.length };
}

/* 模块加载自检：现行清单删对/重复/非法路径在 import 时即抛错。 */
validateVendorManifest(VENDOR_PAIRS);

export function vendorPaths(root, plugin = DEFAULT_VENDOR_PLUGIN) {
  const hostRoot = path.join(root, plugin);
  return {
    hostRoot,
    plugin,
    vendorRoot: path.join(hostRoot, 'vendor'),
    pairs: VENDOR_PAIRS.map(([src, vendored]) => ({
      src,
      vendored,
      srcAbs: path.join(root, src),
      vendorAbs: path.join(hostRoot, vendored),
    })),
  };
}

/* TK-168-B MERGE：镜像目标包清单。host 保持第一目标（既有测试与清单语义不变），
 * math-lecture 为单包双半新包（主链），两处镜像由同一条 17 对清单驱动、同检同刷。 */
export const DEFAULT_VENDOR_PLUGIN = 'src/plugin/host';
export const VENDOR_TARGET_PLUGINS = ['src/plugin/host', 'src/plugin/math-lecture'];

export function walkFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/* 只读检查：缺失（镜像缺或源缺）、多余（vendor 下未登记文件）、漂移（字节不等）三类判红。
 * 返回结构化清单，供 CLI 与测试共用；本函数不写任何文件。 */
export function inspectVendorSync({ root, plugin = DEFAULT_VENDOR_PLUGIN }) {
  const { vendorRoot, pairs } = vendorPaths(root, plugin);
  const missing = [];
  const drifted = [];
  for (const p of pairs) {
    const srcExists = fs.existsSync(p.srcAbs) && fs.statSync(p.srcAbs).isFile();
    const vendorExists = fs.existsSync(p.vendorAbs) && fs.statSync(p.vendorAbs).isFile();
    if (!srcExists) missing.push({ src: p.src, vendored: p.vendored, kind: 'source' });
    if (!vendorExists) missing.push({ src: p.src, vendored: p.vendored, kind: 'vendor' });
    if (srcExists && vendorExists && !fs.readFileSync(p.srcAbs).equals(fs.readFileSync(p.vendorAbs))) {
      drifted.push({ src: p.src, vendored: p.vendored });
    }
  }
  const declared = new Set(pairs.map((p) => p.vendored));
  const extra = fs.existsSync(vendorRoot)
    ? walkFiles(vendorRoot)
        .map((f) => path.relative(vendorRoot, f).split(path.sep).join('/'))
        .filter((rel) => !declared.has('vendor/' + rel))
        .sort()
    : [];
  const ok = missing.length === 0 && extra.length === 0 && drifted.length === 0;
  return { ok, pairCount: pairs.length, missing, extra, drifted };
}
