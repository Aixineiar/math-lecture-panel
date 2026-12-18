/* TK-45（D11-#7 复现测试）：构建失败回滚用例。
 * 覆盖发现: D11-#7 / BEPIPE-#13。核验卡: REVIEW-VERIFY TK-45（对应 TK-30）。
 * 要点: 先写临时目录成功后原子替换；中途注入失败时临时产物回滚，目标目录无半完成状态。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { writeArtifacts } from '../../src/template/build/build.mjs';

/* ST-09：原固定名 os.tmpdir() 目录在并行双开时互删（EBUSY/ENOTEMPTY），改 mkdtempSync 唯一目录。 */
const TMP_PREFIX = path.join(os.tmpdir(), 'mlp-tk45-');
let TMP = null;

function clean() {
  if (TMP) fs.rmSync(TMP, { recursive: true, force: true });
}
before(() => {
  TMP = fs.mkdtempSync(TMP_PREFIX);
});
after(clean);

function makeArtifacts() {
  return {
    htmlOut: '<html><body>重建讲义</body></html>',
    manifest: { schemaVersion: '1.0.0', lecture: { key: 'l3' }, blocks: [{ id: 'l3-note-001' }] },
    missingFigures: { schemaVersion: '1.0.0', figures: [] },
    index: { schemaVersion: '1.0.0', lectures: [], chapters: [] },
  };
}

test('TK-45: 注入中途失败后目标目录无半完成产物、临时目录已清理', () => {
  const outDir = path.join(TMP, 'out');
  const manifestDir = path.join(TMP, 'data');
  const paths = {
    outDir,
    manifestDir,
    fileName: 'lecture.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };

  assert.throws(() => writeArtifacts(paths, makeArtifacts(), { failAt: 'manifest' }));

  // 目标目录不得留下半完成文件（outFile / manifest / 缺图清单 / 索引均未落盘）。
  assert.equal(fs.existsSync(path.join(outDir, 'lecture.html')), false, '目标单文件不应存在');
  assert.equal(fs.existsSync(path.join(manifestDir, 'manifest-l3.json')), false, 'manifest 不应存在');
  assert.equal(fs.existsSync(path.join(manifestDir, 'missing-figures-l3.json')), false, '缺图清单不应存在');
  assert.equal(fs.existsSync(path.join(manifestDir, 'manifest.json')), false, '索引不应存在');

  // 临时 staging 目录不得残留。
  const leftover = [outDir, manifestDir].filter(
    (d) => fs.existsSync(d) && fs.readdirSync(d).some((n) => n.startsWith('.mlp-staging')),
  );
  assert.equal(leftover.length, 0, 'staging 临时目录应已回滚清理');
});

test('TK-45: 成功路径原子落盘，四类产物齐全', () => {
  const outDir = path.join(TMP, 'out-ok');
  const manifestDir = path.join(TMP, 'data-ok');
  const paths = {
    outDir,
    manifestDir,
    fileName: 'lecture.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };

  writeArtifacts(paths, makeArtifacts(), {});

  assert.equal(fs.existsSync(path.join(outDir, 'lecture.html')), true);
  assert.equal(fs.existsSync(path.join(manifestDir, 'manifest-l3.json')), true);
  assert.equal(fs.existsSync(path.join(manifestDir, 'missing-figures-l3.json')), true);
  assert.equal(fs.existsSync(path.join(manifestDir, 'manifest.json')), true);
});

test('TK-180: 第二次 rename 注入失败时四个旧产物全部回滚且无临时残留', () => {
  const outDir = path.join(TMP, 'out-rename');
  const manifestDir = path.join(TMP, 'data-rename');
  const paths = {
    outDir,
    manifestDir,
    fileName: 'lecture.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };
  const targets = [
    path.join(outDir, paths.fileName),
    path.join(manifestDir, paths.manifestFile),
    path.join(manifestDir, paths.missingFile),
    path.join(manifestDir, 'manifest.json'),
  ];
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(manifestDir, { recursive: true });
  for (const target of targets) fs.writeFileSync(target, 'OLD:' + path.basename(target), 'utf8');

  const originalRename = fs.renameSync;
  let injected = false;
  fs.renameSync = function (from, to) {
    if (!injected && path.resolve(to) === path.resolve(targets[1])) {
      injected = true;
      throw new Error('injected rename failure');
    }
    return originalRename.call(fs, from, to);
  };
  try {
    assert.throws(() => writeArtifacts(paths, makeArtifacts(), {}), /injected rename failure/);
  } finally {
    fs.renameSync = originalRename;
  }

  assert.equal(injected, true, '故障必须注入到第二个目标的 rename 阶段');
  for (const target of targets) {
    assert.equal(fs.readFileSync(target, 'utf8'), 'OLD:' + path.basename(target));
  }
  const residue = [outDir, manifestDir]
    .flatMap((dir) => fs.readdirSync(dir))
    .filter((name) => name.includes('.tmp') || name.includes('.rollback'));
  assert.deepEqual(residue, []);
});
