/* TK-87 [be-e 转派] answer box 子型残留同步。
 * 核验卡：block-types.json 注册表 answer 仅留 fold；block-manifest.schema.json 子型描述同步；
 * schema 域无 answer box 子型残留（answer-box 为 CSS 类名、fbox/map-box 为类型名，不算子型残留）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const schemaDir = path.join(ROOT, 'schema');
const types = JSON.parse(fs.readFileSync(path.join(schemaDir, 'block-types.json'), 'utf8'));
const manifestSchema = JSON.parse(fs.readFileSync(path.join(schemaDir, 'block-manifest.schema.json'), 'utf8'));

test('TK-87: answer 子型注册表仅 fold，manifest 描述与之同源', () => {
  const answer = types.types.answer;
  assert.deepEqual(Object.keys(answer.subtypes || {}), ['fold']);

  const subtypeDesc = manifestSchema.definitions.block.properties.subtype.description;
  assert.match(subtypeDesc, /answer 取 fold/);
  assert.doesNotMatch(subtypeDesc, /box/, '描述不应残留 box 子型');
});

test('TK-87: schema 域无 answer box 子型残留（fold|box 写法零命中）', () => {
  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (entry.name.endsWith('.json')) out.push(full);
    }
    return out;
  };
  for (const file of walk(schemaDir)) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /fold\|box/, `${path.relative(schemaDir, file)} 不应残留 fold|box 子型写法`);
  }
});
