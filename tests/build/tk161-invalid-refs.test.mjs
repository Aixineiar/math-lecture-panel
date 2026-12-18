import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const sources = [
  'src/shared/constants.mjs',
  'src/shared/errors.mjs',
  'src/shared/block-render.mjs',
  'src/template/verify/scripts/verify.mjs',
];
const candidates = await import('../../src/shared/source-candidates.mjs');

test('TK-161：源码不再引用不存在的 fixlog 或失效核验卡', () => {
  for (const rel of sources) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(source, /fixlog/, `${rel} 仍引用 fixlog`);
    assert.doesNotMatch(source, /REVIEW-VERIFY/, `${rel} 仍引用失效核验卡`);
  }
});

test('TK-161：候选链只保留现存目录', () => {
  const paths = candidates.originalCandidates(ROOT, 'x.html');
  for (const dir of paths.map((p) => path.dirname(p))) {
    assert.ok(fs.existsSync(dir), `候选目录不存在：${dir}`);
  }
});
