/* TK-171（D12-#2）：compose 门禁结构性断言 + 源序错位夹具判红。
 * 覆盖发现: D12-#2（生成物一致性门禁循环论证：style:check 只断言「产物==源」，
 * 源与产物一起错时恒绿）。核验卡: REVIEW-VERIFY TK-171。
 *
 * 口径: 把风格目录复制到 tests/.tmp/tk171/<tag>，对副本施加错位/漂移突变，再用
 * 副本内的 compose-css.mjs 重新生成产物（让「产物==源」重新成立），最后调 checkAll()。
 * 一致性校验此时已绿，若 checkAll 仍判红，证明是分节序/分节落位/属性集棘轮这些
 * 结构性断言在起作用，而非一致性校验——循环论证被打破。chrome 漂移夹具不重新生成
 * （writeAll 会按模板修回 chrome），直接 checkAll 验渲染比对。
 *
 * 红线: 真实源 checkAll() 必须为空；tk009 11/11 与本文件互不替代。 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAll } from '../../src/template/styles/compose-css.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STYLES = path.join(ROOT, 'src/template/styles');
const TMP = path.join(
  ROOT,
  'tests',
  '.tmp',
  `tk171-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
);

/* checkAll 读取的最小文件集（不含 qa/ 截图与 reading-core.js）。 */
const FILES = [
  'base.css',
  'compose-css.mjs',
  'chrome.template.html',
  'generated/dual.css',
  'host/pack.css',
  'host/chrome.html',
  'generated/host/style.css',
  'lecture-paper/pack.css',
  'lecture-paper/chrome.html',
  'generated/lecture-paper/style.css',
];

before(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  /* TK-169 S6：compose-css 按 subject 描述符供值（styles.packs），副本夹具须携带
   * engine/node/subject.mjs（相对路径 ../../engine/... 由 <tag>/ 上溯到 tests/.tmp/engine/）。 */
  const subjectDir = path.join(TMP, 'engine', 'node');
  fs.mkdirSync(subjectDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'src/engine/node/subject.mjs'), path.join(subjectDir, 'subject.mjs'));
});
after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

function freshCopy(tag) {
  const dir = path.join(TMP, 'cases', tag);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const rel of FILES) {
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(STYLES, rel), dest);
  }
  return dir;
}

const loadCompose = (dir) => import(pathToFileURL(path.join(dir, 'compose-css.mjs')).href);
const readPack = (dir, pack) => fs.readFileSync(path.join(dir, pack, 'pack.css'), 'utf8');
const writePack = (dir, pack, text) => fs.writeFileSync(path.join(dir, pack, 'pack.css'), text, 'utf8');

/* 把 host 的「2. 暗色令牌」分节（注释+规则）整体剪到文件末尾（打印块之后），
 * 复现 TK-10 修复前的分节序倒置。TK-169 S5：pack.css 经 prettier 重排后属性选择器
 * 引号归一为单引号，夹具锚点随源形态演进（断言语义不变）。 */
function moveDarkSectionAfterPrint(src) {
  const re =
    /\/\* ── 2\. 暗色令牌[^\n]*\n:where\(html, body\):is\(\[data-mlp-theme='dark'\], \[data-theme='dark'\], \[data-ds-dark-theme\]\) \{[\s\S]*?\n\}\n/;
  const m = src.match(re);
  assert.ok(m, '夹具应能匹配 host 暗色分节');
  return src.replace(re, '') + m[0];
}

/* 把「2. 暗色令牌」分节注释移进 @media print 块内部（规则仍留在前），
 * 复现 TK-10 修复前注释误置。 */
function moveSectionCommentInsidePrint(src) {
  const re = /\/\* ── 2\. 暗色令牌[^\n]*\n/;
  const m = src.match(re);
  assert.ok(m, '夹具应能匹配暗色分节注释');
  return src.replace(re, '').replace('@media print {\n', '@media print {\n' + m[0]);
}

test('TK-171：真实源 checkAll() 为空（结构断言就位且源序正确）', () => {
  assert.deepEqual(checkAll(), []);
});

test('TK-171： pristine 副本自洽，checkAll() 为空', async () => {
  const dir = freshCopy('pristine');
  const css = await loadCompose(dir);
  assert.deepEqual(css.checkAll(), []);
});

test('TK-171：源序错位夹具——暗色块移到打印块后，再生成仍判红（分节序断言）', async () => {
  const dir = freshCopy('order-invert');
  writePack(dir, 'host', moveDarkSectionAfterPrint(readPack(dir, 'host')));
  const css = await loadCompose(dir);
  css.writeAll(); /* 让产物== mutated 源，一致性校验转绿 */
  const problems = css.checkAll();
  assert.ok(!problems.some((p) => p.includes('与来源不一致')), '再生成后一致性校验应绿：' + problems.join('\n'));
  assert.ok(
    problems.some((p) => p.includes('host/pack.css') && p.includes('暗色令牌块排在')),
    '应报 host/pack.css 分节序倒置：' + problems.join('\n'),
  );
  assert.ok(
    problems.some((p) => p.includes('dual.css（host 段）') && p.includes('暗色令牌块排在')),
    '应报 dual.css host 段分节序倒置：' + problems.join('\n'),
  );
});

test('TK-171：分节标记落位夹具——编号注释移进 @media print，再生成仍判红（落位断言）', async () => {
  const dir = freshCopy('section-stray');
  writePack(dir, 'host', moveSectionCommentInsidePrint(readPack(dir, 'host')));
  const css = await loadCompose(dir);
  css.writeAll();
  const problems = css.checkAll();
  assert.ok(!problems.some((p) => p.includes('与来源不一致')), '再生成后一致性校验应绿：' + problems.join('\n'));
  assert.ok(
    problems.some((p) => p.includes('编号分节标记落在') && p.includes('@media print')),
    '应报分节标记落在 @media print 内：' + problems.join('\n'),
  );
});

test('TK-171：属性集棘轮夹具——单侧新增基线外属性，再生成仍判红（E17 防漂移）', async () => {
  const dir = freshCopy('propset-drift');
  const src = readPack(dir, 'host');
  /* TK-169 S5：prettier 重排后多选择器规则一行一个，夹具锚点随源形态演进（注入 outline 语义不变）。 */
  const mutated = src.replace(
    '.mlp-hero,\n.hero {\n  padding: var(--mlp-sp-10)',
    '.mlp-hero,\n.hero {\n  outline: none;\n  padding: var(--mlp-sp-10)',
  );
  assert.notEqual(mutated, src, '夹具应成功注入 outline');
  writePack(dir, 'host', mutated);
  const css = await loadCompose(dir);
  css.writeAll();
  const problems = css.checkAll();
  assert.ok(
    problems.some((p) => p.includes('基线外不对齐') && p.includes('outline')),
    '应报基线外新增 outline 不对齐：' + problems.join('\n'),
  );
});

test('TK-171：属性集棘轮——存量基线内差异不判红（差缩小自然通过）', async () => {
  const dir = freshCopy('propset-shrink');
  /* 把 host .mlp-hero 的 border-bottom 删掉：基线 h:['border-bottom'] 缩小为空，应通过。
   * TK-169 S5：选择器锚点随 prettier 重排形态演进（一行一个选择器），声明体与判据不变。 */
  const src = readPack(dir, 'host');
  const mutated = src.replace(
    '.mlp-hero,\n.hero {\n  padding: var(--mlp-sp-10) var(--mlp-sp-6) var(--mlp-sp-6);\n  margin-bottom: var(--mlp-sp-6);\n  border-bottom: 0.5px solid var(--mlp-border);\n  text-align: left;\n}',
    '.mlp-hero,\n.hero {\n  padding: var(--mlp-sp-10) var(--mlp-sp-6) var(--mlp-sp-6);\n  margin-bottom: var(--mlp-sp-6);\n  text-align: left;\n}',
  );
  assert.notEqual(mutated, src, '夹具应成功删去 border-bottom');
  writePack(dir, 'host', mutated);
  const css = await loadCompose(dir);
  css.writeAll();
  const problems = css.checkAll();
  assert.ok(!problems.some((p) => p.includes('基线外不对齐')), '基线内差异缩小不应判红：' + problems.join('\n'));
});

test('TK-171：chrome 漂移夹具——手改 chrome.html 即判红（单模板渲染比对）', async () => {
  const dir = freshCopy('chrome-drift');
  const file = path.join(dir, 'host/chrome.html');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace('<title>{{TITLE}}</title>', '<title>{{TITLE}} </title>'),
    'utf8',
  );
  const css = await loadCompose(dir);
  /* 不 writeAll（否则会按模板修回）；CSS 产物仍自洽，只 chrome 漂移。 */
  const problems = css.checkAll();
  assert.ok(
    problems.some((p) => p.includes('host/chrome.html') && p.includes('渲染结果不一致')),
    '应报 chrome 与模板渲染不一致：' + problems.join('\n'),
  );
  assert.ok(!problems.some((p) => p.includes('与来源不一致')), 'CSS 一致性应仍绿：' + problems.join('\n'));
});
