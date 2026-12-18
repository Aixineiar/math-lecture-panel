/* TK-168-A2：vendor 自动刷新工具门禁（tools/dev/sync-host-vendor.mjs ＋ 共享机械清单）。
 * 覆盖卡 A2 先红口径的常驻化：镜像漂移/多余文件/缺失文件三种 --check 均 exit1，修复后 exit0；
 * sync 永不自动删文件、源缺失不得凭空生成、--check 只读；清单单源与根 scripts/CI 接线。
 * 沙箱落系统临时目录（mkdtemp），只复制 13 对源与镜像，跑完即删；真实仓库零写入。
 * 先红取证（tmp 副本三破坏＋修复全链）另见 evidence/doubao-tk168a2/red-first-vendor.log。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VENDOR_PAIRS, inspectVendorSync } from '../../tools/dev/vendor-manifest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const TOOL = path.join(ROOT, 'tools/dev/sync-host-vendor.mjs');

function runCli(args) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: ROOT });
  return { exit: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/* 隔离沙箱：复制 13 对源文件与 host vendor 镜像树，供破坏注入；真实仓库只读。 */
function makeSandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk168a2-vendor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [src, vendored] of VENDOR_PAIRS) {
    const destSrc = path.join(dir, src);
    fs.mkdirSync(path.dirname(destSrc), { recursive: true });
    fs.copyFileSync(path.join(ROOT, src), destSrc);
    const destVendor = path.join(dir, 'src/plugin/host', vendored);
    fs.mkdirSync(path.dirname(destVendor), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'src/plugin/host', vendored), destVendor);
  }
  return dir;
}

test('vendor:check 真实仓库现态一致：13 对字节相等、无缺失无多余（exit0）', () => {
  const r = runCli(['--check']);
  assert.equal(r.exit, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`pairs=${VENDOR_PAIRS.length} ok=true`));
  const inspect = inspectVendorSync({ root: ROOT });
  assert.deepEqual(inspect.missing, []);
  assert.deepEqual(inspect.extra, []);
  assert.deepEqual(inspect.drifted, []);
});

test('镜像漂移判红：--check exit1 并指出漂移对；默认写入刷新后字节相等 exit0', (t) => {
  const dir = makeSandbox(t);
  const mirror = path.join(dir, 'src/plugin/host/vendor/shared/errors.mjs');
  fs.appendFileSync(mirror, '\n// drift-injection\n');
  const red = runCli(['--check', '--root', dir]);
  assert.equal(red.exit, 1);
  assert.match(red.stdout, /drifted vendor\/shared\/errors\.mjs/);
  const sync = runCli(['--root', dir]);
  assert.equal(sync.exit, 0, sync.stdout + sync.stderr);
  assert.ok(fs.readFileSync(mirror).equals(fs.readFileSync(path.join(dir, 'src/shared/errors.mjs'))));
  assert.equal(runCli(['--check', '--root', dir]).exit, 0);
});

test('多余文件判红：--check exit1；sync 不自动删（exit1 且文件仍在），人工删后 exit0', (t) => {
  const dir = makeSandbox(t);
  const rogue = path.join(dir, 'src/plugin/host/vendor/shared/rogue-extra.mjs');
  fs.writeFileSync(rogue, '// rogue\n');
  const red = runCli(['--check', '--root', dir]);
  assert.equal(red.exit, 1);
  assert.match(red.stdout, /extra vendor\/shared\/rogue-extra\.mjs/);
  const sync = runCli(['--root', dir]);
  assert.equal(sync.exit, 1, '多余文件未清前 sync 不得报绿');
  assert.ok(fs.existsSync(rogue), 'sync 永不自动删除文件');
  fs.unlinkSync(rogue);
  assert.equal(runCli(['--check', '--root', dir]).exit, 0);
});

test('缺失镜像判红：--check exit1 报 missing(vendor)；sync 重建后 exit0', (t) => {
  const dir = makeSandbox(t);
  const mirror = path.join(dir, 'src/plugin/host/vendor/template/styles/dual.css');
  fs.unlinkSync(mirror);
  const red = runCli(['--check', '--root', dir]);
  assert.equal(red.exit, 1);
  assert.match(red.stdout, /missing\(vendor\) vendor\/template\/styles\/dual\.css/);
  const sync = runCli(['--root', dir]);
  assert.equal(sync.exit, 0, sync.stdout + sync.stderr);
  assert.ok(fs.existsSync(mirror));
  assert.ok(fs.readFileSync(mirror).equals(fs.readFileSync(path.join(dir, 'src/template/styles/generated/dual.css'))));
  assert.equal(runCli(['--check', '--root', dir]).exit, 0);
});

test('源缺失判红：--check 报 missing(source)，sync 不得凭空生成镜像', (t) => {
  const dir = makeSandbox(t);
  fs.unlinkSync(path.join(dir, 'src/shared/format.mjs'));
  const red = runCli(['--check', '--root', dir]);
  assert.equal(red.exit, 1);
  assert.match(red.stdout, /missing\(source\) vendor\/shared\/format\.mjs/);
  const sync = runCli(['--root', dir]);
  assert.equal(sync.exit, 1);
  assert.match(sync.stderr, /source missing/);
});

test('--check 只读：判红同时不改任何镜像字节', (t) => {
  const dir = makeSandbox(t);
  const mirror = path.join(dir, 'src/plugin/host/vendor/shared/constants.mjs');
  fs.appendFileSync(mirror, '\n// drift\n');
  const before = fs.readFileSync(mirror);
  const red = runCli(['--check', '--root', dir]);
  assert.equal(red.exit, 1);
  assert.ok(fs.readFileSync(mirror).equals(before), '--check 不得写镜像');
});

test('清单单源：sync 工具与 tk27 共读 vendor-manifest，检查对数与清单一致', () => {
  const toolSrc = fs.readFileSync(TOOL, 'utf8');
  assert.match(toolSrc, /from '\.\/vendor-manifest\.mjs'/, 'sync 工具须 import 共享清单模块');
  const tk27Src = fs.readFileSync(path.join(ROOT, 'tests/host/tk27-vendor-selfcontain.test.mjs'), 'utf8');
  assert.match(tk27Src, /tools\/dev\/vendor-manifest\.mjs/, 'tk27 须 import 同一共享清单模块');
  const inspect = inspectVendorSync({ root: ROOT });
  assert.equal(inspect.pairCount, VENDOR_PAIRS.length);
  /* NX-03：统一行结构 shared/nx-row.mjs 成对镜像 → 22→23（只增，见 tk27 的顺序断言）。
   * TK-197（D160）：22 组工具定义单源 math/tool-definitions.mjs 成对镜像 → 23→24（只增）。
   * W23（D62 §4.4）：export 覆盖层 math/export-overlay.mjs 成对镜像 → 24→25（只增）。 */
  assert.equal(VENDOR_PAIRS.length, 25);
});

test('非法参数受控 exit1；--root 指向不存在目录受控 exit1', () => {
  const bogus = runCli(['--bogus']);
  assert.equal(bogus.exit, 1);
  assert.match(bogus.stderr, /unknown argument/);
  const noRoot = runCli(['--check', '--root', path.join(os.tmpdir(), 'mlp-tk168a2-definitely-absent')]);
  assert.equal(noRoot.exit, 1);
  assert.match(noRoot.stderr, /root is not a directory/);
});

/* TK-85（D-#6）：CI 与本地 prepush 的步骤来自同一处脚本定义——CI 单步调 gate:full，
 * 步骤清单不在 ci.yml 里另写一份（两套定义会漂移，正是 D-#6 的根因）。因此本用例不再
 * 在 ci.yml 里找 `npm run vendor:check` / `- name: Build` 的字面位置，改为断言：
 *   ① ci.yml 的 full-build-gate 调 gate:full 单步；② gate:full 定义内 vendor:check 先于 build:dual；
 *   ③ gate:local 的每一步都在 gate:full 内（真子集），且不含 build / verify / batch；
 *   ④ 测试读取 out/default，故 gate:full 在 verify 后、test 前运行 build:all。
 * 保护意图不变：vendor 镜像门必须在任何构建之前，且 CI 与本地口径一致。 */
test('根 package.json 接线 vendor:sync/vendor:check，CI full-build-gate 经 gate:full 在 Build 前接 vendor check', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['vendor:sync'], 'node tools/dev/sync-host-vendor.mjs');
  assert.equal(pkg.scripts['vendor:check'], 'node tools/dev/sync-host-vendor.mjs --check');

  const full = pkg.scripts['gate:full'];
  const local = pkg.scripts['gate:local'];
  assert.ok(full, '须有 gate:full（CI 口径的单一脚本定义）');
  assert.ok(local, '须有 gate:local（本地 prepush 口径）');

  const stepsOf = (script) =>
    script
      .split('&&')
      .map((s) => s.trim())
      .filter(Boolean);
  const fullSteps = stepsOf(full);
  const vendorStep = fullSteps.indexOf('npm run vendor:check');
  const buildStep = fullSteps.indexOf('npm run build:dual');
  assert.ok(vendorStep >= 0, 'gate:full 须接 vendor check');
  assert.ok(buildStep > vendorStep, 'vendor check 须在 Build（host pack 前置）之前');
  /* 多工作区后 build:all 只写 out/default，不再为旧验证链产出根 out/data；gate:full 必须先由
   * build:dual 生成 out/samples，再由 batch 发布 out/data（不动 samples、不依赖顶层 verify），
   * 然后运行默认读 out/samples + out/data 的 verify；最后 build:all 备齐测试读取的 out/default。 */
  const batchStep = fullSteps.indexOf('npm run batch');
  const verifyStep = fullSteps.indexOf('npm run verify');
  const testStep = fullSteps.indexOf('npm test');
  assert.ok(batchStep > buildStep, 'build:dual 须先于 batch（样张先落盘，batch 不动 out/samples）');
  assert.ok(verifyStep > batchStep, 'batch 须先于 verify（verify 默认读 out/samples + 根 out/data）');
  const buildAllStep = fullSteps.indexOf('npm run build:all');
  assert.ok(buildAllStep > verifyStep, 'verify 后须用 build:all 生成默认工作区夹具');
  assert.ok(testStep > buildAllStep, 'build:all 须先于 test（测试读取 out/default）');

  const localSteps = stepsOf(local);
  assert.ok(localSteps.length > 0 && localSteps.length < fullSteps.length, 'gate:local 须是 gate:full 的真子集');
  for (const step of localSteps) {
    assert.ok(fullSteps.includes(step), `gate:local 的步骤须来自 gate:full：${step}`);
  }
  for (const step of localSteps) {
    assert.doesNotMatch(step, /npm run (build|build:dual|verify|batch)$/, `本地钩子不得含构建/核验：${step}`);
  }

  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const staticJob = ci.slice(ci.indexOf('static-checks:'), ci.indexOf('full-build-gate:'));
  assert.match(staticJob, /run: npm run format:check/, 'CI 静态检查须全量执行 format:check');
  assert.doesNotMatch(staticJob, /git diff --name-only/, 'Prettier 不得退回只检查变更文件');
  assert.match(pkg.scripts['format:check'], /tests\/\*\*\/\*\.\{js,mjs\}/, 'format:check 须覆盖 tests');
  assert.match(pkg.scripts['format:check'], /tools\/dev\/\*\*\/\*\.\{js,mjs\}/, 'format:check 须覆盖 tools/dev');
  const gateJob = ci.slice(ci.indexOf('full-build-gate:'));
  assert.match(gateJob, /run: npm run gate:full/, 'CI full-build-gate 须单步调 gate:full');
  assert.doesNotMatch(
    gateJob,
    /run: npm run (audit:local|vendor:check|merge:check|build|build:dual|verify|batch|test)\s*$/m,
    'CI 不得逐条另写步骤定义（须只经 gate:full）',
  );
});
