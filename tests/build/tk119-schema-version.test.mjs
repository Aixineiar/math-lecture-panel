import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as shared from '../../src/shared/constants.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RUNTIME_SOURCES = [
  'src/plugin/math-lecture/lib/store.mjs',
  'src/template/build/build.mjs',
  'src/template/build/extract.mjs',
  'src/template/verify/scripts/batch.mjs',
];

test('TK-119：运行时 schemaVersion 全部由共享常量单源供给', () => {
  assert.equal(shared.SCHEMA_VERSION, '1.0.0');
  for (const rel of RUNTIME_SOURCES) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(source, /'1\.0\.0'/, `${rel} 仍保存 schemaVersion 字面量`);
    assert.match(source, /SCHEMA_VERSION/, `${rel} 未消费共享常量`);
  }
});

test('TK-119：契约 schema 与数据文件的版本均等于共享常量', () => {
  const schemaDir = path.join(ROOT, 'schema');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.json')) files.push(file);
    }
  };
  walk(schemaDir);
  const seen = [];
  const visit = (value, file) => {
    if (!value || typeof value !== 'object') return;
    if (value.schemaVersion === '1.0.0' || value.schemaVersion?.const) {
      const version = value.schemaVersion?.const || value.schemaVersion;
      assert.equal(version, shared.SCHEMA_VERSION, path.relative(ROOT, file));
      seen.push(file);
    }
    for (const child of Object.values(value)) visit(child, file);
  };
  for (const file of files) visit(JSON.parse(fs.readFileSync(file, 'utf8')), file);
  assert.ok(seen.length >= 10, '契约版本检查须覆盖全部现有 schema 与版本化数据文件');
});
