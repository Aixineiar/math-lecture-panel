/* TK-92（D7-#7 / BEPIPE-#7）：缺图清单单讲覆写分支修复。
 * 覆盖发现: BEPIPE-#7（单讲构建覆写全局清单，与「全目录清单」契约语义偏差）。核验卡: REVIEW-VERIFY TK-92。
 * 要点: 单讲构建只写 per-lecture 副本 missing-figures-l{N}.json，不得创建/覆写全局 missing-figures.json；
 *       全局清单只由 batch 聚合步骤写出；per-lecture 清单 figures 内容与写入一致。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { writeArtifacts } from '../../src/template/build/build.mjs';

/* ST-14：schema 路径原按 process.cwd() 推导，从非仓库根 cwd 跑本文件会落到调用目录下的
 * schema/（ENOENT）；按本文件位置（tests/build/）上溯两层推导仓库根，任何 cwd 都指向仓库内
 * schema/。写法对齐 ST-09 已修的 query-fixture（tests/host/query-fixture.mjs:12）。 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/* ST-09：原固定名 os.tmpdir() 目录在并行双开时互删（EBUSY/ENOTEMPTY），改 mkdtempSync 唯一目录。 */
const TMP_PREFIX = path.join(os.tmpdir(), 'mlp-tk92-');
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
    htmlOut: '<html><body>第3讲讲义</body></html>',
    manifest: { schemaVersion: '1.0.0', lecture: { key: 'l3' }, blocks: [{ id: 'l3-fig-002' }] },
    missingFigures: {
      schemaVersion: '1.0.0',
      figures: [
        {
          lecture: 'l3',
          figure: '图3-2',
          blockId: 'l3-fig-002',
          context: '此处引用图3-2',
          references: 1,
        },
      ],
    },
    index: { schemaVersion: '1.0.0', lectures: [], chapters: [] },
  };
}

test('TK-92: 单讲构建只写 per-lecture 缺图副本，不覆写全局清单', () => {
  const outDir = path.join(TMP, 'out');
  const manifestDir = path.join(TMP, 'data');
  const paths = {
    outDir,
    manifestDir,
    fileName: 'lecture.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };

  writeArtifacts(paths, makeArtifacts(), {});

  // per-lecture 副本存在且内容回读一致。
  const perPath = path.join(manifestDir, 'missing-figures-l3.json');
  assert.equal(fs.existsSync(perPath), true, 'per-lecture 缺图副本应存在');
  const per = JSON.parse(fs.readFileSync(perPath, 'utf8'));
  assert.equal(per.figures.length, 1);
  assert.equal(per.figures[0].figure, '图3-2');
  assert.equal(per.figures[0].blockId, 'l3-fig-002');

  // 全局清单不得由单讲构建创建。
  assert.equal(
    fs.existsSync(path.join(manifestDir, 'missing-figures.json')),
    false,
    '单讲构建不得创建/覆写全局 missing-figures.json',
  );
});

test('TK-92: schema 表述区分全局聚合清单与 per-lecture 副本', () => {
  const schemaPath = path.join(ROOT, 'schema', 'missing-figures.schema.json');
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  assert.match(schema.title, /全局.*missing-figures\.json/);
  assert.match(schema.description, /单讲构建只写本讲副本/);
  // 条目结构不变：lecture/figure/blockId/context 必填。
  assert.deepEqual(schema.properties.figures.items.required, ['lecture', 'figure', 'blockId', 'context']);
});
