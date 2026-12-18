/* 数据文件夹自动识别：第N讲规则 + 章聚类（章表见 schema/chapters.json，识别正则以 constants.mjs 为准）。
 * 扩展名/尺寸先预筛，目录项先索引化，仅候选讲义读取头部标题（TK-26 / TK-122 / D9-#13）。
 * report.error 为软错误字段（TK-163 / D5-#7）：取值 directory-not-found / unreadable，
 * 随识别报告正常返回，不走 shared/errors 的 RPC 错误码注册表，也不抛异常；
 * 面板按该字段渲染空态与指引，取值属对外消费面，保持不变。 */
import fs from 'node:fs';
import path from 'node:path';
import { stripLecturePrefix } from './constants.mjs';
import { recognitionRulesOf } from '../engine/node/subject.mjs';

/* 数字词表（TK-169 S2⑦）：表按语言键组织，subject.recognition.numberWords 选择键；
 * 现网只用 'cn'（中文），表值与改造前 cnToNumber 内嵌表逐字一致。 */
const NUMBER_WORDS = {
  cn: { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 },
};

function numberWordsOf(name) {
  const table = NUMBER_WORDS[name];
  if (!table) throw new Error(`unknown numberWords table: ${name}`);
  return table;
}

const HTML_EXTENSIONS = new Set(['.html', '.htm']);
/* 单文件预筛尺寸上限（字节）；超大文件在 stat 阶段跳过，不读入内存。 */
const DEFAULT_MAX_FILE_BYTES = 64 * 1024 * 1024;
/* 标题只从文件头部读取；15 份候选的最大读取量为 15 × 64 KiB。 */
const TITLE_READ_BYTES = 64 * 1024;

/* 中文数字转阿拉伯数字（支持到九十九，覆盖讲次与例题序号）。
 * words 可选（TK-169 S2⑦）：省略用 'cn' 表；subject.recognition.numberWords 选择键，
 * 新学科语言表经 NUMBER_WORDS 注册后由描述符 numberWords 指向。 */
export function cnToNumber(s, words = 'cn') {
  const digits = numberWordsOf(words);
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  const m = s.match(/^(.)?十(.)?$/);
  if (m) {
    const tens = m[1] ? digits[m[1]] : 1;
    const ones = m[2] ? digits[m[2]] : 0;
    if (tens == null || ones == null) return null;
    return tens * 10 + ones;
  }
  return digits[s] ?? null;
}

/* chapterId 归一（TK-91）：空白/非串视为未分章（null），不向外抛空串占位；
 * 空串不满足 schema `^ch[1-5]$` 模式，host 侧以 null 显式兜底，未分章分组在 digest 侧回落「未分章」。 */
export function normalizeChapterId(v) {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/* 每个目录只保留当前目录 mtime 对应的结果；maxBytes 与章表也参与缓存键，避免调用参数变化后误命中。 */
const recognitionCache = new Map();

function readTitle(filePath, fileSize, titleStrip) {
  const length = Math.min(fileSize, TITLE_READ_BYTES);
  if (length === 0) return { title: '', readBytes: 0 };
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.allocUnsafe(length);
    const readBytes = fs.readSync(fd, buffer, 0, length, 0);
    const head = buffer.toString('utf8', 0, readBytes);
    const match = head.match(/<title>([^<]*)<\/title>/i);
    const raw = match ? match[1].trim() : '';
    const title = titleStrip ? raw.replace(new RegExp(titleStrip), '') : stripLecturePrefix(raw);
    return {
      title,
      readBytes,
    };
  } catch {
    return { title: '', readBytes: 0 };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* 关闭失败不改变识别结果 */
      }
    }
  }
}

export function recognizeFolder(dir, chapters, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  /* 识别规则供值（TK-169 S3 E11）：缺省按 activeSubject 描述符回落（与数学学科现值等价）；
   * host 侧显式传数学 subject 派生规则，第二学科传自己的 rules 即可，识别实现零改动。 */
  const rules = options.rules || recognitionRulesOf();
  const fileRe = new RegExp(rules.filenamePattern);
  const titleStrip = rules.titleStrip || null;
  const report = { dir, lectures: [], ignored: [], chapters: [], readBytes: 0, skipped: 0 };
  if (!dir || !fs.existsSync(dir)) {
    report.error = 'directory-not-found';
    return report;
  }

  const dirMtimeMs = fs.statSync(dir).mtimeMs;
  const cacheStamp = JSON.stringify([dirMtimeMs, maxBytes, chapters]);
  const cached = recognitionCache.get(dir);
  if (cached && cached.stamp === cacheStamp) return structuredClone(cached.report);

  /* 目录项读取分类（TK-101，D4a-#5）：文件冒充目录落 directory-not-found，权限/IO 失败落 unreadable，
   * 均为软错误字段，不再抛裸 ENOTDIR/EACCES 带绝对路径直达 client。 */
  let dirEntries;
  try {
    dirEntries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    report.error = err && (err.code === 'ENOENT' || err.code === 'ENOTDIR') ? 'directory-not-found' : 'unreadable';
    return report;
  }

  /* 第一遍：目录项索引化，按扩展名/尺寸预筛；非讲义文件零读取。 */
  const candidates = [];
  for (const ent of dirEntries) {
    if (ent.isDirectory()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!HTML_EXTENSIONS.has(ext)) {
      report.ignored.push(ent.name);
      report.skipped += 1;
      continue;
    }
    let stat;
    try {
      stat = fs.statSync(path.join(dir, ent.name));
    } catch {
      report.ignored.push(ent.name);
      continue;
    }
    if (stat.size > maxBytes) {
      report.ignored.push(ent.name);
      report.skipped += 1;
      continue;
    }
    candidates.push({ name: ent.name, size: stat.size });
  }

  /* 第二遍：候选按 subject 识别规则匹配（filenamePattern 供值），stat.size 限定头部缓冲长度，
   * readBytes 记实际读取量。 */
  const found = [];
  for (const cand of candidates) {
    const m = String(cand.name || '').match(fileRe);
    const number = m ? Number(m[1]) : NaN;
    if (Number.isNaN(number)) {
      report.ignored.push(cand.name);
      continue;
    }
    const chapter = chapters.find((c) => c.lectures.includes(number));
    const { title, readBytes } = readTitle(path.join(dir, cand.name), cand.size, titleStrip);
    report.readBytes += readBytes;
    found.push({ number, key: `l${number}`, file: cand.name, title, chapterId: chapter ? chapter.id : null });
  }
  found.sort((a, b) => a.number - b.number);
  report.lectures = found;
  report.chapters = chapters.map((c) => ({
    id: c.id,
    title: c.title,
    lectures: found.filter((l) => l.chapterId === c.id).map((l) => l.number),
  }));
  recognitionCache.set(dir, { stamp: cacheStamp, report: structuredClone(report) });
  return report;
}
