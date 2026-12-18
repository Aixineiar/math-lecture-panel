/* NX-06（D165 订正④）：merge:check 的 lib 树「新包独有」判据（missingMergedOnly）补破坏性覆盖。
 *
 * 背景：D165 复核确认 onlyOld 有破坏复证，missingMergedOnly 没有——判据存在但没被证明会咬。
 * 本测试在系统临时目录复制一份最小仓库（三个 plugin 包 + tools/dev 三个门禁脚本 + src 依赖闭包），
 * 跑真实门禁，然后两种破坏各打一次：
 *   A 删掉新包 lib/tools.mjs      → 登记项“登记了却没有” → missingMergedOnly=1，门红；
 *   B 把 lib/tools.mjs 复制进旧 host lib → 登记项“其实两边都有” → missingMergedOnly=1，门红。
 * 每次破坏后还原并复跑，确认恢复绿。真实仓库在测试里只读（复制源、不写回）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const COPY_DIRS = [
  'src/plugin/math-lecture',
  'src/plugin/host',
  'src/plugin/client',
  'src/engine',
  'src/math',
  'src/shared',
  'src/template',
];
const COPY_FILES = [
  'tools/dev/check-merged-package.mjs',
  'tools/dev/build-client.mjs',
  'tools/dev/vendor-manifest.mjs',
  /* 构建末尾用 prettier 格式化产物，缺 .prettierrc 会按默认双引号重排而误判“产物与源片不一致”。 */
  '.prettierrc',
];

function makeMergeRoot() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx06-merge-gate-'));
  for (const rel of COPY_DIRS) {
    fs.cpSync(path.join(ROOT, rel), path.join(tmp, rel), { recursive: true });
  }
  for (const rel of COPY_FILES) {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(tmp, rel));
  }
  /* 裸依赖（zod 等）经目录 junction 只读解析，副本不装依赖、不写真实 node_modules。 */
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'junction');
  /* build-client 经 createRequire 读 tools/dev/node_modules/acorn，同法只读挂载。 */
  fs.symlinkSync(path.join(ROOT, 'tools/dev/node_modules'), path.join(tmp, 'tools/dev/node_modules'), 'junction');
  /* ADV-01 后构建戳已是内容指纹（build-client.mjs 不再 spawnSync git），.git 挂载只是惰性
   * 符号链接，不参与构建；保留它以验证门禁在有/无 git 元数据时行为一致，副本内不做任何 git 写。 */
  fs.symlinkSync(path.join(ROOT, '.git'), path.join(tmp, '.git'), 'junction');
  return tmp;
}

function runGate(tmp) {
  const r = spawnSync(process.execPath, ['tools/dev/check-merged-package.mjs'], {
    cwd: tmp,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status, out: (r.stdout || '') + (r.stderr ? '\n[stderr]\n' + r.stderr : '') };
}

test('NX-06 merge lib 门 missingMergedOnly 判据咬合（tmp 副本，两破坏＋还原）', () => {
  const tmp = makeMergeRoot();
  const mergedTools = path.join(tmp, 'src/plugin/math-lecture/lib/tools.mjs');
  const oldTools = path.join(tmp, 'src/plugin/host/lib/tools.mjs');
  try {
    const baseline = runGate(tmp);
    assert.equal(baseline.status, 0, '副本基线应全绿：\n' + baseline.out.slice(-2000));
    assert.match(baseline.out, /total=PASS/);

    /* 破坏 A：新包独有登记项缺失。 */
    fs.rmSync(mergedTools);
    const brokenA = runGate(tmp);
    assert.equal(brokenA.status, 1, '删掉登记项应判红');
    assert.match(brokenA.out, /missingMergedOnly=1/, '红因应为 missingMergedOnly=1');
    fs.copyFileSync(path.join(ROOT, 'src/plugin/math-lecture/lib/tools.mjs'), mergedTools);
    assert.equal(runGate(tmp).status, 0, '还原后应复绿');

    /* 破坏 B：登记项两边都有。 */
    fs.copyFileSync(mergedTools, oldTools);
    const brokenB = runGate(tmp);
    assert.equal(brokenB.status, 1, '登记项两边都有应判红');
    assert.match(brokenB.out, /missingMergedOnly=1/, '红因应为 missingMergedOnly=1');
    fs.rmSync(oldTools);
    const restored = runGate(tmp);
    assert.equal(restored.status, 0, '还原后应复绿：\n' + restored.out.slice(-2000));
    assert.match(restored.out, /total=PASS/);
  } finally {
    /* 先摘 junction（unlink 只删链接本身），再递归删副本，避免沿链接删真实 node_modules。 */
    for (const rel of ['node_modules', 'tools/dev/node_modules', '.git']) {
      try {
        const link = path.join(tmp, rel);
        if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
      } catch {
        /* 链接已不存在 */
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
