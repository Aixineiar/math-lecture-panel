import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('TK-138：CSS 生成物与运行时脚本分居 generated/ 和 runtime/', () => {
  const expected = [
    'src/template/styles/generated/host/style.css',
    'src/template/styles/generated/lecture-paper/style.css',
    'src/template/styles/generated/dual.css',
    'src/template/runtime/reading-core.js',
    'src/template/runtime/mlp-bridge.js',
  ];
  for (const rel of expected) assert.ok(fs.existsSync(path.join(ROOT, rel)), `${rel} 缺失`);
  for (const rel of [
    'src/template/styles/host/style.css',
    'src/template/styles/lecture-paper/style.css',
    'src/template/styles/dual.css',
    'src/template/styles/reading-core.js',
    'src/template/build/assets/mlp-bridge.js',
  ])
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} 旧位置仍残留`);
});

test('TK-138：构建与自检页只读新资产位置', () => {
  const build = fs.readFileSync(path.join(ROOT, 'src/template/build/build.mjs'), 'utf8');
  assert.match(build, /src\/template\/styles\/generated/);
  assert.match(build, /src\/template\/runtime\/reading-core\.js/);
  assert.match(build, /\.\.\/runtime\/mlp-bridge\.js/);
  const preview = fs.readFileSync(path.join(ROOT, 'src/template/styles/preview.html'), 'utf8');
  assert.doesNotMatch(
    preview,
    /href="lecture-paper\/style\.css"|src="reading-core\.js"|link\.setAttribute\('href', pack \+ '\/style\.css'\)/,
  );
});
