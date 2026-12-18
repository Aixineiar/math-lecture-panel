/* 覆盖 TK-40（D9-#13 复现测试）→ TK-26（recognizeFolder 扩展名/大小预筛、惰性读取、目录项索引化）
 * 核验卡要点: 非讲义文件被预筛不读入（零读取）；识别耗时下降；预筛用例入骨架。
 * 基线: recognizeFolder 中位 59.24ms / 读取 28.2MB（15 份 HTML 全量读）。
 * 阈值: 非讲义文件 openSync/readSync 调用次数 = 0；预筛跳过文件不计入实际读取字节（D35）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { recognizeFolder, normalizeChapterId } from '../../src/plugin/math-lecture/lib/recognition.mjs';
import { cleanFixture, uniqueFixtureRoot } from './query-fixture.mjs';

function writeFixture(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const html = (title) => `<!doctype html><html><head><title>${title}</title></head><body>x</body></html>`;
  const lectures = [
    ['第1讲-函数.html', '第1讲 函数极限'],
    ['第2讲-数列.html', '第2讲 数列极限'],
    ['第3讲-微分.html', '第3讲 微分学'],
  ];
  for (const [name, title] of lectures) fs.writeFileSync(path.join(dir, name), html(title));
  // 非讲义: 不匹配的 HTML、纯文本、文档、图片、子目录
  fs.writeFileSync(path.join(dir, 'notes.html'), html('笔记'));
  fs.writeFileSync(path.join(dir, 'readme.txt'), '纯文本说明');
  fs.writeFileSync(path.join(dir, 'backup.docx'), '二进制占位');
  fs.writeFileSync(path.join(dir, 'chart.png'), Buffer.from([137, 80, 78, 71]));
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
}

function spyFileReads() {
  const opened = [];
  const read = [];
  const pathsByFd = new Map();
  const origOpen = fs.openSync;
  const origRead = fs.readSync;
  fs.openSync = (p, ...rest) => {
    const fd = origOpen(p, ...rest);
    const name = String(p);
    opened.push(name);
    pathsByFd.set(fd, name);
    return fd;
  };
  fs.readSync = (fd, ...rest) => {
    read.push(pathsByFd.get(fd) || '<unknown>');
    return origRead(fd, ...rest);
  };
  return {
    opened,
    read,
    restore() {
      fs.openSync = origOpen;
      fs.readSync = origRead;
    },
  };
}

test('TK-40/TK-26: 非讲义文件预筛零读取，仅候选 HTML 惰性读取', () => {
  const dir = uniqueFixtureRoot('tk040-prefilter');
  cleanFixture(dir);
  writeFixture(dir);
  try {
    const spy = spyFileReads();
    let report;
    try {
      report = recognizeFolder(dir, []);
    } finally {
      spy.restore();
    }

    assert.equal(report.lectures.length, 3, '识别出 3 份讲义');
    const ignored = report.ignored;
    for (const f of ['notes.html', 'readme.txt', 'backup.docx', 'chart.png']) {
      assert.ok(ignored.includes(f), `非讲义 ${f} 进入 ignored`);
    }
    // 非讲义文件零打开零读: 打开与读取记录都只应包含 3 份匹配 HTML
    const openedNames = spy.opened.map((p) => path.basename(p));
    const readNames = spy.read.map((p) => path.basename(p));
    for (const f of ['readme.txt', 'backup.docx', 'chart.png', 'notes.html']) {
      assert.ok(!openedNames.includes(f), `非讲义 ${f} 不得被打开`);
      assert.ok(!readNames.includes(f), `非讲义 ${f} 不得被读取`);
    }
    assert.equal(spy.opened.length, 3, '仅打开 3 份候选 HTML');
    assert.equal(new Set(spy.opened).size, 3, '3 份候选各打开一次');
    assert.ok(
      openedNames.every((name) => /^第[123]讲/.test(name)),
      '打开记录全为讲义',
    );
    assert.equal(spy.read.length, 3, '每份候选只进行一次头部读取');
    assert.equal(report.readBytes > 0, true, '读取字节有记录');
    console.log(`[TK-40] 读取 ${spy.opened.length} 个文件 / ${report.readBytes} 字节；ignored ${ignored.length} 项`);
  } finally {
    cleanFixture(dir);
  }
});

test('TK-40/TK-26: 超尺寸文件预筛跳过，不读取', () => {
  const dir = uniqueFixtureRoot('tk040-oversize');
  cleanFixture(dir);
  writeFixture(dir);
  // 再放一份 >1000 字节的“讲义”HTML，小尺寸上限应在 stat 阶段跳过
  fs.writeFileSync(path.join(dir, '第9讲-big.html'), '<p>'.padEnd(1200, 'x') + '</p>');
  try {
    const spy = spyFileReads();
    let report;
    try {
      report = recognizeFolder(dir, [], { maxBytes: 1000 });
    } finally {
      spy.restore();
    }
    assert.equal(report.lectures.length, 3);
    assert.ok(report.ignored.includes('第9讲-big.html'));
    assert.ok(!spy.opened.some((p) => p.includes('第9讲-big.html')), '超大文件不得打开');
    assert.ok(!spy.read.some((p) => p.includes('第9讲-big.html')), '超大文件不得读取');
    assert.equal(spy.opened.length, 3, '超尺寸预筛后仍只打开 3 份候选');
    assert.equal(report.skipped >= 1, true, '预筛跳过计数有记录');
  } finally {
    cleanFixture(dir);
  }
});

test('TK-40/TK-26: 目录不存在仍返回 directory-not-found（既有契约不回归）', () => {
  const report = recognizeFolder(uniqueFixtureRoot('tk040-missing'), []);
  assert.equal(report.error, 'directory-not-found');
});

test('TK-91: chapterId 空白/非串归一为 null，非法空串不外抛', () => {
  assert.equal(normalizeChapterId(''), null);
  assert.equal(normalizeChapterId('   '), null);
  assert.equal(normalizeChapterId(null), null);
  assert.equal(normalizeChapterId(undefined), null);
  assert.equal(normalizeChapterId('ch1'), 'ch1');
});

test('TK-91: 未匹配章节的讲次 chapterId 为 null（未分章）', () => {
  const dir = uniqueFixtureRoot('tk091-null-chapter');
  cleanFixture(dir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, '第1讲-x.html'),
    '<!doctype html><html><head><title>第1讲 x</title></head><body>x</body></html>',
  );
  try {
    const report = recognizeFolder(dir, []);
    assert.equal(report.lectures[0].chapterId, null);
  } finally {
    cleanFixture(dir);
  }
});
