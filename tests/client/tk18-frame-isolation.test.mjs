/* task-18（TK-9 主链版）：面板源片的帧隔离口径。
 *
 * 主链源根是 src/plugin/math-lecture/src（交付物），旧回滚包 src/plugin/client/src 不再是本用例对象。
 * 口径按 TK-9 收口后的现实写：
 *   - sandbox 恰好是 `allow-scripts allow-popups allow-same-origin`（承重项，去掉同源会让汇总跳转
 *     退化成「点了没反应也不报错」），再放开任何一项即判红；
 *   - contentDocument 只允许出现在 110-digest-state.js 的 tryJump / frameSectionsOf / onDigestLoad
 *     三处，其余源片为零——同源授权下这三处是面板直控帧内 DOM 的唯一入口，新增第四处即判红；
 *   - pack-changed 守卫仍须成立：这条消息不得写宿主 localStorage 或改面板风格
 *     （只防这条消息，不防同源直写）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CLIENT_SRC = path.join(ROOT, 'src/plugin/math-lecture/src');
const SANDBOX_TOKENS = 'allow-scripts allow-popups allow-same-origin';

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/* 把注释、字符串与正则字面量抹成空格（长度与偏移不变）：既能只在真代码上数关键字，
 * 又能让括号配平扫描不被字符串里的括号带偏。 */
function regexAllowed(prev) {
  return prev === '' || '([{,;:=!&|?+-*%<>~^'.includes(prev);
}
function maskCode(raw) {
  const out = raw.split('');
  const blank = (from, to) => {
    for (let i = from; i < to && i < out.length; i += 1) out[i] = ' ';
  };
  const n = raw.length;
  let i = 0;
  let prev = '';
  while (i < n) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (ch === '/' && next === '/') {
      let j = i + 2;
      while (j < n && raw[j] !== '\n') j += 1;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && next === '*') {
      const hit = raw.indexOf('*/', i + 2);
      const j = hit < 0 ? n : hit + 2;
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (raw[j] === '\\') {
          j += 2;
          continue;
        }
        if (raw[j] === ch) {
          j += 1;
          break;
        }
        if (ch !== '`' && raw[j] === '\n') break;
        j += 1;
      }
      blank(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && regexAllowed(prev)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = raw[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          j += 1;
          closed = true;
          break;
        } else if (c === '\n') break;
        j += 1;
      }
      if (closed) {
        blank(i, j);
        i = j;
        continue;
      }
    }
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return out.join('');
}

/* 从「以 ( 结尾的锚点」起做括号配平，取该函数/调用表达式的整段范围；
 * 函数声明形态（参数表后紧跟函数体块）再把花括号块一并纳入。 */
function spanOf(masked, anchor, rel) {
  const start = masked.indexOf(anchor);
  assert.ok(start >= 0, `${rel} 缺少锚点 ${anchor}`);
  const open = start + anchor.length - 1;
  let depth = 0;
  let end = -1;
  for (let i = open; i < masked.length; i += 1) {
    if (masked[i] === '(') depth += 1;
    else if (masked[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > open, `${rel} 的 ${anchor} 括号未配平`);
  let cursor = end;
  while (cursor < masked.length && /\s/.test(masked[cursor])) cursor += 1;
  if (masked[cursor] === '{') {
    let braces = 0;
    for (let i = cursor; i < masked.length; i += 1) {
      if (masked[i] === '{') braces += 1;
      else if (masked[i] === '}') {
        braces -= 1;
        if (braces === 0) {
          end = i + 1;
          break;
        }
      }
    }
  }
  return { start, end };
}
function countIn(text, needle) {
  return text.split(needle).length - 1;
}

const sources = walk(CLIENT_SRC).map((full) => {
  const raw = fs.readFileSync(full, 'utf8');
  return {
    rel: path.relative(ROOT, full).split(path.sep).join('/'),
    text: raw,
    code: raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''),
    masked: maskCode(raw),
  };
});
const readerState = sources.find((s) => s.rel.endsWith('100-reader-state.js'));
const digestState = sources.find((s) => s.rel.endsWith('110-digest-state.js'));
const readerViewSrc = sources.find((s) => s.rel.endsWith('95-search-reader.js'));
const digestViewSrc = sources.find((s) => s.rel.endsWith('70-digest.js'));
const readerView = readerViewSrc.text;
const digestView = digestViewSrc.text;
const composition = sources.find((s) => s.rel.endsWith('140-composition.js'));

/* 允许直访帧文档的三处（110-digest-state.js）：锚点 + 段内必须出现的内证（防扫描跑偏）。 */
const ALLOWED_FRAMES = [
  { anchor: 'const tryJump = useCallback(', witness: "bridge.request('jump'" },
  { anchor: 'function frameSectionsOf(', witness: 'section.mlp-digest-lecture' },
  { anchor: 'const onDigestLoad = useCallback(', witness: 'data-mlp-open' },
];

test('task-18: contentDocument 只出现在 110-digest-state.js 的 tryJump / frameSectionsOf / onDigestLoad 三处', () => {
  for (const { rel, masked } of sources) {
    if (rel === digestState.rel) continue;
    assert.equal(countIn(masked, 'contentDocument'), 0, `${rel} 不得直访 iframe 文档`);
  }
  const total = countIn(digestState.masked, 'contentDocument');
  assert.equal(total, ALLOWED_FRAMES.length, `${digestState.rel} 的 contentDocument 应恰为三处，实为 ${total}`);
  const covered = [];
  for (const { anchor, witness } of ALLOWED_FRAMES) {
    const span = spanOf(digestState.masked, anchor, digestState.rel);
    const body = digestState.text.slice(span.start, span.end);
    assert.equal(
      countIn(digestState.masked.slice(span.start, span.end), 'contentDocument'),
      1,
      `${anchor} 段内应恰有一处`,
    );
    assert.ok(body.includes(witness), `${anchor} 段内应含内证 ${witness}（扫描范围跑偏即判红）`);
    covered.push(anchor);
  }
  assert.equal(new Set(covered).size, ALLOWED_FRAMES.length);
});

test('task-18: 面板源片零 contentWindow.MLP / 桥中央表直读 / 父页样式直访', () => {
  for (const { rel, code } of sources) {
    assert.doesNotMatch(code, /contentWindow\s*\.\s*MLP/, `${rel} 不得直访 iframe 的 MLP 核心`);
    assert.doesNotMatch(code, /__MLP_BRIDGE_CONTRACT__/, `${rel} 不得同源读 iframe 挂载表`);
  }
  assert.doesNotMatch(composition.code, /window\.parent\.getComputedStyle|parent\.getComputedStyle/);
});

test('task-18: FrameSurface 的 sandbox 恰为 allow-scripts allow-popups allow-same-origin（再放开任何一项即红）', () => {
  const hits = [];
  for (const { rel, masked } of sources) {
    const count = countIn(masked, 'sandbox:');
    if (count > 0) hits.push({ rel, count });
  }
  assert.deepEqual(
    hits,
    [{ rel: digestViewSrc.rel, count: 1 }],
    'sandbox 只能由 FrameSurface 一处声明（views/70-digest.js）',
  );
  const sandbox = digestView.match(/sandbox:\s*'([^']+)'/);
  assert.ok(sandbox, 'FrameSurface 须显式 sandbox');
  assert.equal(sandbox[1], SANDBOX_TOKENS);
  assert.match(digestView, /const FrameSurface = memo\(function FrameSurface/);
  assert.match(readerView, /h\(\s*FrameSurface/, '正文帧须复用 FrameSurface，不得自造 sandbox');
});

test('task-18: 选区经桥 selection 上报，标记不再直读正文 DOM/选区', () => {
  assert.match(bridgeLikeClient(), /onSelection\(fn\)/);
  assert.match(readerState.code, /selection\(docId, payload\)/);
  assert.match(readerState.code, /selRef\.current\s*=\s*picked/);
  assert.doesNotMatch(
    readerState.code,
    /function readFrameSelection|function framePlainText|function frameBlockEl|function installSelectionWatcher/,
  );
  assert.match(digestState.code, /readDigestToc = useCallback|function readDigestToc/);
  /* 主链口径：汇总目录扫面板手上拼好的整篇 HTML（digestTocFromMarkup），不解析帧文档。 */
  assert.match(digestState.code, /digestTocFromMarkup\(html\)/);
  assert.doesNotMatch(
    digestState.code,
    /appendDigestSections\(\s*frame|reinitDigestReading\(\s*frame|restoreDigestScroll|applyDigestTheme\(|syncFrameHostTokens\(\s*frame/,
  );
  assert.match(digestState.code, /request\('frame', \{ action: 'scroll'/);
  assert.match(composition.code, /request\('frame', \{ action: 'scroll'/);
});

function bridgeLikeClient() {
  return read('src/plugin/math-lecture/src/transport/40-bridge-rpc.js');
}

test('task-18: iframe 恶意 pack-changed 不能写宿主 localStorage 或改面板风格', () => {
  const start = readerState.text.indexOf('packChanged(payload)');
  assert.ok(start > 0, 'reader-state 须有 packChanged 处理器');
  const end = ['wrongbookAdd(docId', 'markAdd(docId', 'markRemove(docId']
    .map((needle) => readerState.text.indexOf(needle, start))
    .filter((index) => index > start)
    .sort((a, b) => a - b)[0];
  assert.ok(end > start, 'packChanged 之后须有下一个处理器定界');
  const block = readerState.text
    .slice(start, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(block, /writeLS|localStorage|setPack\(/);
  assert.match(bridgeLikeClient(), /listeners\.packChanged/);
});
