/* TK-167 E18/TK-140 + ADV-01：最小 client 构建注入回归。
 * 只替换既有 BUILD_STAMP_INJECT / WB_DIFF_INJECT 占位，输出到指定路径，不改视图结构。
 *
 * ADV-01（语义纠正）：旧断言「stamp == git short HEAD」表达的是缺陷本身——提交后 HEAD 前移，
 * 盘上产物的戳永远是上一提交，「产物内戳 == 自身 hash」在已提交工作树上数学上不可满足。
 * 现改为内容指纹语义：戳由 16 个源片 + 全部注入投影的确定性内容派生（sha256 前 7 位），
 * 与 git 状态解耦；下面用例锁死：无 .git 副本同戳、改一个源片字节戳变、还原戳恢复。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DIFFICULTY } from '../../src/shared/constants.mjs';
import { panelRemoteMethods } from '../../src/math/operations.mjs';
import { buildClientSource } from '../../tools/dev/build-client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, 'tools/dev/build-client.mjs');
const INPUT = path.join(ROOT, 'src/plugin/math-lecture/client.js'); /* D140 F1：新包 active 产物 */
const NEW_SRC_ROOT = path.join(ROOT, 'src/plugin/math-lecture/src');
const NEW_PARTS_PATH = path.join(ROOT, 'src/plugin/math-lecture/client.parts.json');
const NEW_PKG = '@aixineiar/math-lecture';
const STAMP_RE = /^[0-9a-f]{7}$/;

function stampOf(built) {
  const m = built.match(/const BUILD_STAMP_INJECT = "([^"]+)";/);
  assert.ok(m, '产物含 BUILD_STAMP_INJECT 注入行');
  return m[1];
}

function runBuild(out) {
  /* D140 F1：构建目标＝新包源片与包名（旧 legacy 入口不再被测试驱动）。 */
  return spawnSync(
    process.execPath,
    [SCRIPT, '--src-root', 'src/plugin/math-lecture/src', '--package', '@aixineiar/math-lecture', '--out', out],
    { cwd: ROOT, encoding: 'utf8' },
  );
}

/* ADV-01：复制最小构建闭包到 tmp（源片 + 清单 + 投影权威源），不挂 .git。
 * 裸依赖与 acorn/prettier 经目录 junction 只读解析，副本内不装依赖、不写真实 node_modules。 */
function makeClosureCopy() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk167-adv01-'));
  for (const rel of ['src/plugin/math-lecture', 'src/engine', 'src/math', 'src/shared', 'src/template']) {
    fs.cpSync(path.join(ROOT, rel), path.join(tmp, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'junction');
  fs.mkdirSync(path.join(tmp, 'tools/dev'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'tools/dev/node_modules'), path.join(tmp, 'tools/dev/node_modules'), 'junction');
  assert.ok(!fs.existsSync(path.join(tmp, '.git')), '副本不含 .git，构建不得依赖 git 状态');
  return tmp;
}

test('E18/TK-140 build-client 入口存在并可生成注入产物', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk167-build-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'client.js');
  const result = runBuild(out);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(fs.existsSync(out), '构建产物写入指定 out 路径');

  const built = fs.readFileSync(out, 'utf8');
  const source = fs.readFileSync(INPUT, 'utf8');

  /* ADV-01：戳是 7 位十六进制内容指纹，非空、非占位符；与直接调构建函数得到的戳一致。 */
  const stamp = stampOf(built);
  assert.match(stamp, STAMP_RE, '戳为 sha256 前 7 位十六进制');
  assert.notEqual(stamp, '__MLP_BUILD_STAMP__', '戳不得仍是占位符');
  const direct = buildClientSource({ srcRoot: NEW_SRC_ROOT, pkg: NEW_PKG });
  assert.equal(direct.stamp, stamp, 'CLI 产物戳与 buildClientSource 内容指纹一致');

  assert.ok(source.includes("const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__';"), '源文件保留 stamp 占位');
  assert.ok(source.includes('const WB_DIFF_INJECT = WB_DIFF_PLACEHOLDER;'), '源文件保留 WB 回退占位');

  const wb = built.match(/const WB_DIFF_INJECT = ([^\n]+);/);
  assert.deepEqual(JSON.parse(JSON.parse(wb[1])), DIFFICULTY, 'WB 注入值经 JSON 解析后等于共享白名单');

  const remoteBlock = built.match(/const REMOTE_METHODS = (\{[\s\S]*?\n    \});/);
  assert.ok(remoteBlock, '构建产物含 REMOTE_METHODS 描述符');
  const remoteMethods = JSON.parse(remoteBlock[1]);
  /* 分工：tk120 锁冻结旧12前缀（含 readBlock）与差集归零 21/21；
   * 本测试锁完整键序与 REMOTE_METHODS 的同源推导，防构建投影漂移。
   * NX-03：期望值改读注册表单源 panelRemoteMethods()（可挂载条目 + 末位追加的冻结别名），
   * 覆盖不减：仍是「产物 === 注册表投影」的逐项相等，且顺序也由同一处定义。 */
  assert.deepEqual(
    remoteMethods,
    Object.fromEntries(panelRemoteMethods()),
    '旧12描述符前缀、NX 八条与末挂 searchFulltext 均与注册表投影同源同序',
  );
  assert.equal(built.includes("const CHANNEL = 'mlp-bridge';"), true, '桥 channel 字面量不变');
  assert.equal(built.includes('const VERSION = 1;'), true, '桥 version 字面量不变');

  const check = spawnSync(process.execPath, ['--check', out], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr || check.stdout);
});

test('ADV-01：无 .git 副本构建仍成功并得到同一戳（与 git 状态解耦）', () => {
  const tmp = makeClosureCopy();
  try {
    const real = buildClientSource({ srcRoot: NEW_SRC_ROOT, pkg: NEW_PKG });
    const copied = buildClientSource({ srcRoot: path.join(tmp, 'src/plugin/math-lecture/src'), pkg: NEW_PKG });
    assert.match(copied.stamp, STAMP_RE, '副本戳为 7 位十六进制内容指纹');
    assert.equal(copied.stamp, real.stamp, '无 .git 副本与真实树内容指纹一致');
    assert.equal(copied.source, real.source, '副本重建产物字节与真实树一致');
  } finally {
    for (const rel of ['node_modules', 'tools/dev/node_modules']) {
      const link = path.join(tmp, rel);
      if (fs.existsSync(link) && fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ADV-01：改一个源片字节 → 戳变化；还原 → 戳恢复', () => {
  const tmp = makeClosureCopy();
  try {
    const probe = path.join(tmp, 'src/plugin/math-lecture/src/runtime/00-bootstrap.js');
    const original = fs.readFileSync(probe, 'utf8');
    const baseline = buildClientSource({ srcRoot: path.join(tmp, 'src/plugin/math-lecture/src'), pkg: NEW_PKG });
    assert.match(baseline.stamp, STAMP_RE);

    /* 追加一条纯注释字节：不改运行时语义，但源片内容已变，指纹必须随之变化。 */
    fs.writeFileSync(probe, original + '\n/* ADV-01 变异探针：不影响运行时语义 */\n', 'utf8');
    const mutated = buildClientSource({ srcRoot: path.join(tmp, 'src/plugin/math-lecture/src'), pkg: NEW_PKG });
    assert.notEqual(mutated.stamp, baseline.stamp, '源片字节变化后内容指纹变化');

    /* 还原原字节后，指纹必须恢复到基线。 */
    fs.writeFileSync(probe, original, 'utf8');
    const restored = buildClientSource({ srcRoot: path.join(tmp, 'src/plugin/math-lecture/src'), pkg: NEW_PKG });
    assert.equal(restored.stamp, baseline.stamp, '还原源片字节后内容指纹恢复');
  } finally {
    for (const rel of ['node_modules', 'tools/dev/node_modules']) {
      const link = path.join(tmp, rel);
      if (fs.existsSync(link) && fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
