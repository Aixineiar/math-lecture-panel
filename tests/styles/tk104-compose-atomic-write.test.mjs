/* TK-104（D11-#10 / BEPIPE-#17）：compose-css 先写后校改原子替换。
 * 覆盖发现: D11-#10。核验卡: REVIEW-VERIFY TK-104（临时文件 + 原子改名；核对写盘流程）。
 * 要点: writeAll 先写同目录临时文件，成功后原子改名覆盖目标；写盘/改名中途失败
 * 时清理临时文件，目标保留上一版，不留半完成产物。落盘目录 tests/.tmp/tk104/。 */
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeAll } from '../../src/template/styles/compose-css.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TMP = path.join(
  ROOT,
  'tests',
  '.tmp',
  `tk104-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
);

before(clean);
after(clean);
beforeEach(clean);

function clean() {
  fs.rmSync(TMP, { recursive: true, force: true });
}

function makeTargets() {
  return [
    { file: path.join(TMP, 'first.css'), text: 'first-body\n', label: 'first.css' },
    { file: path.join(TMP, 'second.css'), text: 'second-body\n', label: 'second.css' },
  ];
}

function leftoverTmp() {
  if (!fs.existsSync(TMP)) return [];
  return fs.readdirSync(TMP).filter((n) => n.includes('.tmp-'));
}

/* 可注入失败的 io 接缝：failOn='write' 写盘抛错；failOn='rename' 改名抛错；
 * 其余走真实 fs，便于断言失败后目标文件与临时文件的真实落盘状态。 */
function makeIo(failOn) {
  const calls = [];
  return {
    writeFileSync(file, text, enc) {
      calls.push(['write', file]);
      if (failOn === 'write' && file.includes('second.css')) throw new Error('disk full');
      fs.writeFileSync(file, text, enc);
    },
    renameSync(from, to) {
      calls.push(['rename', from, to]);
      if (failOn === 'rename' && to.includes('second.css')) throw new Error('rename denied');
      fs.renameSync(from, to);
    },
    rmSync(file, opts) {
      calls.push(['rm', file]);
      fs.rmSync(file, opts);
    },
    calls,
  };
}

test('TK-104：成功路径原子落盘，两份产物齐全且无临时文件残留', () => {
  fs.mkdirSync(TMP, { recursive: true });
  const written = writeAll(makeTargets());
  assert.deepEqual(written, ['first.css', 'second.css']);
  assert.equal(fs.readFileSync(path.join(TMP, 'first.css'), 'utf8'), 'first-body\n');
  assert.equal(fs.readFileSync(path.join(TMP, 'second.css'), 'utf8'), 'second-body\n');
  assert.deepEqual(leftoverTmp(), []);
});

test('TK-104：写盘中途失败，已落盘产物保留，失败目标未落盘，临时文件已清理', () => {
  fs.mkdirSync(TMP, { recursive: true });
  const io = makeIo('write');
  assert.throws(() => writeAll(makeTargets(), io), /disk full/);
  assert.equal(fs.existsSync(path.join(TMP, 'first.css')), true, '第一份已成功落盘');
  assert.equal(fs.readFileSync(path.join(TMP, 'first.css'), 'utf8'), 'first-body\n');
  assert.equal(fs.existsSync(path.join(TMP, 'second.css')), false, '失败目标不得落盘');
  assert.deepEqual(leftoverTmp(), [], '无临时文件残留');
});

test('TK-104：改名失败时目标保留旧版，临时文件回滚清理', () => {
  const targets = makeTargets();
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'second.css'), 'old-body\n', 'utf8');
  const io = makeIo('rename');
  assert.throws(() => writeAll(targets, io), /rename denied/);
  assert.equal(fs.existsSync(path.join(TMP, 'first.css')), true);
  assert.equal(fs.readFileSync(path.join(TMP, 'second.css'), 'utf8'), 'old-body\n', '目标保留上一版内容');
  assert.deepEqual(leftoverTmp(), [], '失败临时文件已清理');
});
