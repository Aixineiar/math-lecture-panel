/* ST-33（W14-AUD-#3 / D45）：值型 CLI 参数类型校验 + extract 原子写。
 * 缺陷：
 *   ① extract `--lecture` 单独出现时 parseArgs 得布尔 true，Number(true)=1 → 误落 l1；
 *      --lecture 负数/小数/三位数则落 l-2 / l3.5 / l1000，非数字报误导性「看不出讲次」。
 *   ② extract `--out` / build `--content|--style|--out|--manifest-dir|--name` 缺值时
 *      布尔 true 流入 path.join/path.resolve，抛裸 TypeError；build --name 更是在整轮渲染后才失败。
 *   ③ extract 写 content.json 用 writeFileSync 直写，中断会截断既有文件。
 * 修法判据：值型开关缺值/空值 → 「缺少参数值/参数值为空」明确错误且不落盘；
 *      --lecture 只收 1–99 正整数；content.json 先写同目录 .tmp 再 rename（失败保留旧文件、清理临时文件）。
 * 纪律：夹具只写 tests/.tmp/（gitignored），跑完即删；不写 src/content/**、data/** 与真实 out/**。
 * 红绿：本文件在修前红（--lecture 缺值成功落 l1、build --name 先报内容缺失），修后绿。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EXTRACT = path.join(ROOT, 'src/template/build/extract.mjs');
const BUILD = path.join(ROOT, 'src/template/build/build.mjs');
const STYLE = path.join(ROOT, 'src/template/styles/lecture-paper');
const TMP_ROOT = path.join(ROOT, 'tests', '.tmp');

let work = null;
let fixture = null;

/* 最小可抽取原件：文件名带第3讲，正文一张卡片；--lecture 缺值时旧实现会 Number(true)=1，
 * 因此「不落 l1」是本缺陷最直接的判据。 */
function writeFixture(dir, title) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '第3讲.html');
  fs.writeFileSync(
    file,
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      `<title>${title}</title></head><body><main>` +
      '<section class="card" id="c1"><h2>卡片</h2><p>正文</p></section>' +
      '</main></body></html>\n',
    'utf8',
  );
  return file;
}

function runExtract(args, env = {}, nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, EXTRACT, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, ...env },
  });
}

function runBuild(args, env = {}) {
  return spawnSync(process.execPath, [BUILD, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, ...env },
  });
}

function readLog(logFile) {
  return fs
    .readFileSync(logFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/* 预加载钩子：记录 atomicWrite 的临时写与 rename 调用；MLP_ST33_FAIL_RENAME=1 时在
 * content.json 的 rename 点注入中断，用来验证「不留半写文件、不覆盖旧文件」。 */
const FS_HOOK = `'use strict';
const fs = require('node:fs');
const logFile = process.env.MLP_ST33_LOG;
const realWrite = fs.writeFileSync.bind(fs);
const realRename = fs.renameSync.bind(fs);
function log(rec) { realWrite(logFile, JSON.stringify(rec) + '\\n', { flag: 'a' }); }
fs.writeFileSync = function (file, data, ...rest) {
  if (typeof file === 'string' && file.endsWith('.tmp')) log({ op: 'write-tmp', file });
  return realWrite(file, data, ...rest);
};
fs.renameSync = function (from, to) {
  log({ op: 'rename', from, to });
  if (process.env.MLP_ST33_FAIL_RENAME === '1' && typeof to === 'string' && to.endsWith('content.json')) {
    throw new Error('ST-33 注入：rename 中断');
  }
  return realRename(from, to);
};
`;

before(() => {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  work = fs.mkdtempSync(path.join(TMP_ROOT, 'st33-'));
  fixture = writeFixture(path.join(work, 'fixture'), '第3讲 · 参数夹具');
  fs.writeFileSync(path.join(work, 'fs-hook.cjs'), FS_HOOK, 'utf8');
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('ST-33① --lecture 单独出现（缺值）报「缺少参数值」，不落 l1', () => {
  const outDir = path.join(work, 'missing-lecture');
  const r = runExtract(['--source', fixture, '--out', outDir, '--lecture']);
  assert.notEqual(r.status, 0, `缺值应非零退出；stdout=${r.stdout}`);
  assert.match(r.stderr, /--lecture 缺少参数值/, `stderr 应指明 --lecture 缺值；实际=${r.stderr}`);
  assert.equal(fs.existsSync(path.join(outDir, 'l1')), false, '不得回落到 Number(true)=1 写出 l1');
  assert.equal(fs.existsSync(path.join(outDir, 'l3')), false, '缺值也不得按文件名兜底落 l3');
});

test('ST-33② --lecture 非正整数/越界逐值拒绝，不落任何 lN', () => {
  for (const value of ['0', '-2', '3.5', '1000', 'abc', '01']) {
    const outDir = path.join(work, `bad-lecture-${value.replace(/[^a-z0-9]/gi, '_')}`);
    const r = runExtract(['--source', fixture, '--out', outDir, '--lecture', value]);
    assert.notEqual(r.status, 0, `--lecture ${value} 应非零退出`);
    assert.match(r.stderr, /--lecture 须为 1–99 的正整数/, `--lecture ${value} 应报范围/格式错误；实际=${r.stderr}`);
    assert.equal(fs.existsSync(outDir), false, `--lecture ${value} 不得写出目录`);
  }
});

test('ST-33③ --lecture 合法值仍正常抽取（3 → l3）', () => {
  const outDir = path.join(work, 'valid-lecture');
  const r = runExtract(['--source', fixture, '--out', outDir, '--lecture', '3']);
  assert.equal(r.status, 0, `合法 --lecture 3 应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l3', 'content.json'), 'utf8'));
  assert.equal(content.lecture.number, 3);
});

test('ST-33④ extract 值型开关缺值/空值报明确错误（--source/--out）', () => {
  const bareOut = runExtract(['--source', fixture, '--out', '--lecture', '3']);
  assert.notEqual(bareOut.status, 0);
  assert.match(bareOut.stderr, /--out 缺少参数值/, `--out 缺值应明确报错；实际=${bareOut.stderr}`);

  const bareSource = runExtract(['--source', '--out', path.join(work, 'bare-source'), '--lecture', '3']);
  assert.notEqual(bareSource.status, 0);
  assert.match(bareSource.stderr, /--source 缺少参数值/, `--source 缺值应明确报错；实际=${bareSource.stderr}`);

  const emptyOut = runExtract(['--source', fixture, '--out', '', '--lecture', '3']);
  assert.notEqual(emptyOut.status, 0);
  assert.match(emptyOut.stderr, /--out 参数值为空/, `--out 空串应明确报错；实际=${emptyOut.stderr}`);
});

test('ST-33⑤ build --name 缺值在前置校验报错，不进入加载/渲染', () => {
  const outDir = path.join(work, 'build-missing-name');
  const r = runBuild(['--content', path.join(work, 'no-such-content'), '--style', STYLE, '--out', outDir, '--name'], {
    MLP_STYLE_CHECKED: '1',
  });
  assert.notEqual(r.status, 0, '缺 --name 应非零退出');
  assert.match(r.stderr, /--name 缺少参数值/, `应在前置阶段报 --name 缺值；实际=${r.stderr}`);
  assert.doesNotMatch(r.stderr, /内容源缺失|TypeError|path\.resolve/, '不得走到加载后抛裸 TypeError');
  assert.equal(fs.existsSync(outDir), false, '前置失败不得创建产物目录');
});

test('ST-33⑥ build 各值型开关缺值均前置报「缺少参数值」', () => {
  const cases = [
    { flag: '--content', args: ['--content', '--style', STYLE, '--out', path.join(work, 'o1')] },
    { flag: '--style', args: ['--content', path.join(work, 'no-such'), '--style', '--out', path.join(work, 'o2')] },
    { flag: '--out', args: ['--content', path.join(work, 'no-such'), '--style', STYLE, '--out'] },
    {
      flag: '--manifest-dir',
      args: [
        '--content',
        path.join(work, 'no-such'),
        '--style',
        STYLE,
        '--out',
        path.join(work, 'o4'),
        '--manifest-dir',
      ],
    },
    {
      flag: '--name',
      args: ['--content', path.join(work, 'no-such'), '--style', STYLE, '--out', path.join(work, 'o5'), '--name'],
    },
    {
      flag: '--name',
      args: ['--content', path.join(work, 'no-such'), '--style', STYLE, '--out', path.join(work, 'o6'), '--name', ''],
    },
  ];
  for (const { flag, args } of cases) {
    const r = runBuild(args, { MLP_STYLE_CHECKED: '1' });
    assert.notEqual(r.status, 0, `${flag} 缺值应非零退出`);
    assert.match(r.stderr, new RegExp(`${flag} (缺少参数值|参数值为空)`), `${flag} 缺值应前置报错；实际=${r.stderr}`);
    assert.doesNotMatch(r.stderr, /TypeError|path\.(resolve|join)/, `${flag} 缺值不得抛裸 TypeError`);
  }
});

test('ST-33⑦ extract 原子写：content.json 先写同目录 .tmp 再 rename', () => {
  const outDir = path.join(work, 'atomic-ok');
  const logFile = path.join(work, 'atomic-ok.jsonl');
  const r = runExtract(
    ['--source', fixture, '--out', outDir, '--lecture', '3'],
    { MLP_ST33_LOG: logFile, MLP_ST33_FAIL_RENAME: '0' },
    ['--require', path.join(work, 'fs-hook.cjs')],
  );
  assert.equal(r.status, 0, `原子写成功路径应正常退出；stderr=${r.stderr}`);
  const records = readLog(logFile);
  const writes = records.filter((rec) => rec.op === 'write-tmp');
  assert.equal(writes.length, 1, '应恰好有一次临时文件写入');
  assert.match(writes[0].file, /content\.json\..+\.tmp$/, '临时文件须为 content.json.<pid>.<uuid>.tmp');
  const rename = records.find((rec) => rec.op === 'rename' && rec.to.endsWith('content.json'));
  assert.ok(rename, '须有一次 rename 到 content.json');
  assert.equal(rename.from, writes[0].file, 'rename 源须是刚写的临时文件');
  assert.equal(
    fs.readdirSync(path.join(outDir, 'l3')).filter((name) => name.includes('.tmp')).length,
    0,
    '成功路径不得残留临时文件',
  );
});

test('ST-33⑧ rename 中断：旧 content.json 保持完整，临时文件清理，不留半写', () => {
  const fixture2 = writeFixture(path.join(work, 'fixture-atomic'), '第3讲 · 初版');
  const outDir = path.join(work, 'atomic-fail');
  const first = runExtract(['--source', fixture2, '--out', outDir, '--lecture', '3']);
  assert.equal(first.status, 0, `初次抽取应成功；stderr=${first.stderr}`);
  const beforeRaw = fs.readFileSync(path.join(outDir, 'l3', 'content.json'), 'utf8');

  // 改标题后重抽；rename 被注入中断，atomicWrite 应保留上一版而非截断/覆盖。
  fs.writeFileSync(fixture2, fs.readFileSync(fixture2, 'utf8').replace('初版', '改版'), 'utf8');
  const logFile = path.join(work, 'atomic-fail.jsonl');
  const second = runExtract(
    ['--source', fixture2, '--out', outDir, '--lecture', '3'],
    { MLP_ST33_LOG: logFile, MLP_ST33_FAIL_RENAME: '1' },
    ['--require', path.join(work, 'fs-hook.cjs')],
  );
  assert.notEqual(second.status, 0, 'rename 中断应非零退出');
  assert.match(second.stderr, /ST-33 注入：rename 中断/, '中断错误应可见');

  const afterRaw = fs.readFileSync(path.join(outDir, 'l3', 'content.json'), 'utf8');
  assert.equal(afterRaw, beforeRaw, '中断后旧 content.json 须逐字保持');
  // extract 会剥掉「第3讲 · 」前缀，落盘的 lecture.title 是「初版」。
  assert.equal(JSON.parse(afterRaw).lecture.title, '初版', '旧标题不得被半写覆盖');
  assert.equal(JSON.parse(afterRaw).lecture.title.includes('改版'), false);
  assert.equal(
    fs.readdirSync(path.join(outDir, 'l3')).filter((name) => name.includes('.tmp')).length,
    0,
    '失败路径须清理临时文件',
  );
  const records = readLog(logFile);
  assert.ok(
    records.some((rec) => rec.op === 'rename' && rec.to.endsWith('content.json')),
    '失败路径确实走到 rename 点，证明写→rename 顺序',
  );
});
