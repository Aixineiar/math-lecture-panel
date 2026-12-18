import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as normalize from '../../src/template/build/normalize.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const candidatesModule = await import('../../src/shared/source-candidates.mjs').catch(() => null);

test('TK-160：verify 与 batch 委托同一份原件候选链', () => {
  assert.ok(candidatesModule, '共享候选链模块缺失');
  const candidates = candidatesModule.originalCandidates(ROOT, '第1讲.html');
  assert.deepEqual(candidates, [
    path.join(ROOT, 'backup', '第1讲.html'),
    path.join(ROOT, 'backup/pre-replace-20261130-102442-867/original', '第1讲.html'),
  ]);
  for (const rel of ['src/template/verify/scripts/verify.mjs', 'src/template/verify/scripts/batch.mjs']) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(source, /originalCandidates\(/, `${rel} 未委托共享候选链`);
    assert.doesNotMatch(source, /function (originalCandidates|sourceDirCandidates)\(/, `${rel} 仍保留候选链副本`);
  }
});

test('TK-160：normalize 与 extract 共用 normText 核心变换', () => {
  assert.equal(normalize.normText(' 甲\n  乙 '), '甲 乙');
  const extract = fs.readFileSync(path.join(ROOT, 'src/template/build/extract.mjs'), 'utf8');
  assert.match(extract, /normText\(/);
  assert.doesNotMatch(extract, /const collapse = \(s\) => s\.normalize/);
});

test('TK-160：digest 的 scopeLabel 映射只保留一份', () => {
  const digest = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/lib/digest.mjs'), 'utf8');
  assert.match(digest, /function scopeLabel\(/);
  assert.equal(digest.match(/scope === 'examples' \? '例题'/g)?.length, 1);
});
