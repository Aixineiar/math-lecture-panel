/* TK-168-A2：host vendor 镜像自动刷新（D26/D37 自动化收口，替代手工字节复制）。
 * 清单单一来源：tools/dev/vendor-manifest.mjs（与 tests/host/tk27-vendor-selfcontain.test.mjs 共读）。
 * 用法：
 *   node tools/dev/sync-host-vendor.mjs            默认写入：把 13 对源字节复制进 host vendor 镜像
 *   node tools/dev/sync-host-vendor.mjs --check    只读检查：缺失/多余/漂移任一即 exit 1（CI/host pack 前用）
 *   node tools/dev/sync-host-vendor.mjs --root <dir>  指定仓库根（隔离副本取证用；默认本仓库根）
 * 纪律：写入只覆盖清单内镜像，永不删除文件（多余文件判红交人工裁决，不借自动化删对/删文件）；
 * 源缺失判红，不得凭空生成镜像。退出码：0=一致/刷新成功，1=缺失/多余/漂移/源缺/参数非法。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectVendorSync, vendorPaths, VENDOR_TARGET_PLUGINS, DEFAULT_VENDOR_PLUGIN } from './vendor-manifest.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function parseArgs(argv) {
  const args = { check: false, root: DEFAULT_ROOT, plugin: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') args.check = true;
    else if (arg === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root requires a directory value');
      args.root = path.resolve(value);
    } else if (arg === '--plugin') {
      const value = argv[++i];
      if (!VENDOR_TARGET_PLUGINS.includes(value)) {
        throw new Error(`unknown plugin target: ${value} (known: ${VENDOR_TARGET_PLUGINS.join(', ')})`);
      }
      args.plugin = value;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

/* TK-168-B：缺省对两个镜像目标包同检同刷（host 旧包 + math-lecture 单包主链）；
 * --plugin 可只对单一目标操作（隔离取证用）。 */
function targetPlugins(args) {
  return args.plugin ? [args.plugin] : VENDOR_TARGET_PLUGINS;
}

function report(tag, result) {
  console.log(`[vendor-sync] ${tag} pairs=${result.pairCount} ok=${result.ok}`);
  for (const m of result.missing) console.log(`[vendor-sync]   missing(${m.kind}) ${m.vendored} <- ${m.src}`);
  for (const e of result.extra) console.log(`[vendor-sync]   extra vendor/${e}`);
  for (const d of result.drifted) console.log(`[vendor-sync]   drifted ${d.vendored} <- ${d.src}`);
}

/* 默认写入：逐对字节复制（源→镜像），只写清单内目标；写后复查，多余/残留仍判红。 */
function syncVendor(root, plugin = DEFAULT_VENDOR_PLUGIN) {
  const { pairs } = vendorPaths(root, plugin);
  const before = inspectVendorSync({ root, plugin });
  const written = [];
  const sourceMissing = [];
  for (const p of pairs) {
    if (!fs.existsSync(p.srcAbs) || !fs.statSync(p.srcAbs).isFile()) {
      sourceMissing.push(p.src);
      continue;
    }
    const srcBytes = fs.readFileSync(p.srcAbs);
    const vendorBytes = fs.existsSync(p.vendorAbs) ? fs.readFileSync(p.vendorAbs) : null;
    if (vendorBytes && vendorBytes.equals(srcBytes)) continue;
    fs.mkdirSync(path.dirname(p.vendorAbs), { recursive: true });
    fs.writeFileSync(p.vendorAbs, srcBytes);
    written.push(p.vendored);
  }
  const after = inspectVendorSync({ root, plugin });
  return { before, after, written, sourceMissing };
}

/* TK-168-B：缺省对两个镜像目标包同检同刷（host 旧包 + math-lecture 单包主链）；
 * --plugin 可只对单一目标操作（隔离取证用）。 */
function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!fs.existsSync(args.root) || !fs.statSync(args.root).isDirectory()) {
    console.error(`[vendor-sync] root is not a directory: ${args.root}`);
    return 1;
  }
  if (args.check) {
    let ok = true;
    for (const plugin of targetPlugins(args)) {
      const result = inspectVendorSync({ root: args.root, plugin });
      report(`check ${plugin}`, result);
      if (!result.ok) ok = false;
    }
    return ok ? 0 : 1;
  }
  let ok = true;
  for (const plugin of targetPlugins(args)) {
    const { before, after, written, sourceMissing } = syncVendor(args.root, plugin);
    for (const src of sourceMissing) console.error(`[vendor-sync] source missing, cannot mirror: ${src}`);
    for (const v of written) console.log(`[vendor-sync] written ${plugin}: ${v}`);
    report(`after-sync ${plugin}`, after);
    const pluginOk = sourceMissing.length === 0 && after.ok;
    if (!pluginOk && before.ok && written.length === 0) console.error('[vendor-sync] unexpected inconsistency');
    if (!pluginOk) ok = false;
  }
  return ok ? 0 : 1;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error('[vendor-sync]', err && err.message ? err.message : err);
    process.exitCode = 1;
  }
}

export { main, parseArgs, syncVendor };
