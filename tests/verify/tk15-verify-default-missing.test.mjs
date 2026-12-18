/* TK-15（D3-#2 / be-code-26 补验证+复现）：verify 默认缺图清单与 build 产物不一致。
 * 核验卡: REVIEW-VERIFY TK-15。前置修复 TK-16（默认 missing 改指 per-lecture，或明示需先 batch）。
 * 缺陷: verify.mjs:293 默认 missing 指向全局 out/data/missing-figures.json，
 *       而单讲 build 只写 per-lecture out/data/missing-figures-l3.json（全局清单仅由 batch 聚合写出）。
 *       干净 out/ 下 build 后裸跑 verify，因全局缺图文件不存在退出 2，默认工作流在正常路径上断掉。
 * 纪律: 全部在系统临时目录的隔离项目副本内跑 build+verify，绝不触碰真实 out/、src/content、backup/。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeProjectCopy, cleanProjectCopy, seedL3Original } from './project-copy-fixture.mjs';

let copy;
let buildResult;

before(() => {
  copy = makeProjectCopy('mlp-tk15-verify-default');
  seedL3Original(copy);
  /* 等价 npm run build:dual：node src/template/build/build.mjs --dual --out out/samples */
  buildResult = spawnSync(process.execPath, ['src/template/build/build.mjs', '--dual', '--out', 'out/samples'], {
    cwd: copy,
    encoding: 'utf8',
  });
  assert.equal(buildResult.status, 0, `干净副本 build:dual 应成功；stderr=${buildResult.stderr}`);
});

after(() => {
  cleanProjectCopy(copy);
});

test('TK-15: 干净 out/ build 后只产 per-lecture 缺图清单，全局清单缺失（前置事实，应绿）', () => {
  const dataDir = path.join(copy, 'out/data');
  const perLecture = path.join(dataDir, 'missing-figures-l3.json');
  const global = path.join(dataDir, 'missing-figures.json');
  const rebuilt = path.join(copy, 'out/samples/第3讲_一元函数微分学的概念.html');
  const manifest = path.join(dataDir, 'manifest-l3.json');
  assert.ok(fs.existsSync(perLecture), 'build 应产出 per-lecture missing-figures-l3.json');
  assert.ok(fs.existsSync(rebuilt), 'build 应产出默认 rebuilt 样张');
  assert.ok(fs.existsSync(manifest), 'build 应产出 manifest-l3.json');
  assert.equal(fs.existsSync(global), false, '单讲 build 不产全局 missing-figures.json（仅 batch 聚合写出）');
  console.log('[TK-15] 干净 out/ 前置：per-lecture 存在 / 全局缺失，与 verify 默认 missing 指向不一致');
});

test('TK-15: 干净 out/ build 后裸跑 verify，默认流应通过或给明确前置提示（当前红）', () => {
  /* 等价 npm run verify：node src/template/verify/verify.mjs（不传任何参数，走默认路径） */
  const r = spawnSync(process.execPath, ['src/template/verify/verify.mjs'], { cwd: copy, encoding: 'utf8' });
  const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
  console.log(`[TK-15] 裸跑 verify exit=${r.status}`);
  console.log(`[TK-15] verify stderr=${(r.stderr || '').trim()}`);

  /* 正确行为（TK-16 二选一）：
   *   (a) 默认 missing 改指 per-lecture → 默认流通过 exit 0；
   *   (b) 明示「默认需先跑 batch / 单讲副本」等可操作前置提示。
   * 当前：exit 2 且仅报「缺图文件不存在…missing-figures.json」+ 通用用法，无 batch/per-lecture 前置指引 → 红。 */
  const explicitHint = /batch|missing-figures-l3|per-lecture|先跑|聚合|单讲/i.test(combined);
  const ok = r.status === 0 || (r.status === 2 && explicitHint);
  assert.ok(ok, `干净 out/ 默认流应通过(exit0)或给明确前置提示；实际 exit=${r.status}，输出=${combined.slice(0, 600)}`);
});
