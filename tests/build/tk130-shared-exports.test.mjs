import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('TK-130：shared 不再导出无外部消费者的符号', () => {
  const dead = {
    'src/shared/bridge-contract.mjs': ['BRIDGE_CHANNEL', 'BRIDGE_VERSION', 'contractMessage'],
    'src/shared/constants.mjs': ['FIG_REF_RE'],
    'src/shared/errors.mjs': ['BUSINESS_CODES', 'PROTOCOL_CODES', 'INTERNAL_PREFIXES'],
    'src/shared/read-json.mjs': ['readJsonOr'],
  };
  for (const [rel, names] of Object.entries(dead)) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const name of names) {
      assert.doesNotMatch(source, new RegExp(`export (?:const|function) ${name}\\b`), `${rel} 仍导出 ${name}`);
    }
  }
});
