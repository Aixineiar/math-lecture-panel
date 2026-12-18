/* TK-51② 长期门禁（两棵树块集一致性）单元锁：checkTreeAlignment 的红绿行为。
 * 口径：src/content/lN/content.json 块 id 集合 ↔ out/data/manifest-lN.json 块 id 集合。
 * 纪律：全部在系统临时目录内构造夹具（清单由真实 build 产出，不触碰真实 out/、src/content）。
 * 能力边界：只抓两树不同源；两树同时陈旧时集合相等、本检查不红（用例里显式钉住这一边界）。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './project-copy-fixture.mjs';
import { checkTreeAlignment } from '../../src/template/verify/scripts/verify.mjs';

let dir;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk51-tree-'));
  fs.mkdirSync(path.join(dir, 'src/content/l3'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'src/content/l3/content.json'), path.join(dir, 'src/content/l3/content.json'));

  /* 真实 build 产清单进夹具（等价 build:dual 的 manifest 侧；输出 html 只落临时目录）。 */
  const r = spawnSync(
    process.execPath,
    [
      'src/template/build/build.mjs',
      '--content',
      'src/content/l3',
      '--out',
      path.join(dir, 'out/samples'),
      '--manifest-dir',
      path.join(dir, 'out/data'),
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `夹具 build 应成功；stderr=${r.stderr}`);
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function readFixture(rel) {
  return JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
}

function writeFixture(rel, value) {
  fs.writeFileSync(path.join(dir, rel), JSON.stringify(value, null, 2), 'utf8');
}

test('TK-51②: 同源两树（build 清单 ↔ 源内容）无问题、覆盖 1/1 讲', () => {
  const tree = checkTreeAlignment({ root: dir });
  assert.deepEqual(tree.problems, []);
  assert.deepEqual(tree.compared, ['l3']);
  assert.deepEqual(tree.contentKeys, ['l3']);
  console.log(`[TK-51②] 同源夹具：compared=${tree.compared.join(',')} problems=0`);
});

test('TK-51②: 源内容多一个块 id → 门禁红（只抓两树不同源）', () => {
  const content = readFixture('src/content/l3/content.json');
  content.blocks[0].id = `${content.blocks[0].id}-drift`;
  writeFixture('src/content/l3/content.json', content);

  const tree = checkTreeAlignment({ root: dir });
  assert.equal(tree.problems.length, 1, `应报 1 条漂移，实际 ${tree.problems.join('；')}`);
  assert.match(tree.problems[0], /^l3: 块 id 集合不一致/);
  assert.match(tree.problems[0], /仅 src 有/);
  console.log(`[TK-51②] 变异红：${tree.problems[0]}`);
});

test('TK-51②: 源内容还原 → 门禁回绿', () => {
  fs.copyFileSync(path.join(REPO_ROOT, 'src/content/l3/content.json'), path.join(dir, 'src/content/l3/content.json'));
  const tree = checkTreeAlignment({ root: dir });
  assert.deepEqual(tree.problems, []);
  console.log('[TK-51②] 还原后回绿');
});

test('TK-51②: 已发布索引登记但清单缺失 → 判红（产物不完整）', () => {
  fs.rmSync(path.join(dir, 'out/data/manifest-l3.json'));
  const tree = checkTreeAlignment({ root: dir });
  assert.equal(tree.problems.length, 1);
  assert.match(tree.problems[0], /manifest-l3\.json 缺失/);
  console.log(`[TK-51②] 缺清单红：${tree.problems[0]}`);
});

test('TK-51②: 两树同时陈旧（集合仍相等）→ 不红，能力边界如实保留', () => {
  /* 恢复清单：把源内容侧再改一次并从该内容重建清单，模拟「两棵树来自同一旧源」；
   * 集合相等，本门禁无从发现陈旧——这正是文档声明的能力边界。 */
  fs.copyFileSync(path.join(REPO_ROOT, 'src/content/l3/content.json'), path.join(dir, 'src/content/l3/content.json'));
  const content = readFixture('src/content/l3/content.json');
  content.blocks[0].id = `${content.blocks[0].id}-stale`;
  writeFixture('src/content/l3/content.json', content);
  const manifest = {
    schemaVersion: '1.0.0',
    lecture: content.lecture,
    blocks: content.blocks.map((b) => ({ id: b.id, type: b.type })),
  };
  writeFixture('out/data/manifest-l3.json', manifest);

  const tree = checkTreeAlignment({ root: dir });
  assert.deepEqual(tree.problems, [], '两树同时陈旧时集合相等，本门禁不红（能力边界）');
  console.log('[TK-51②] 同旧源夹具：problems=0（能力边界：抓不到两树都陈旧）');
});
