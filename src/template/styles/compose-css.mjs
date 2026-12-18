/* 风格包组装：base.css + <pack>/pack.css → <pack>/style.css，以及双风格 concat。
 *
 * 三种产物：
 *   <pack>/style.css   单风格：base 非媒体规则 → pack 规则 → base 媒体规则
 *   dual.css           双风格：两套各自「作用域前缀」后顺序拼接
 *
 * 为什么单风格要这样排序：媒体查询（响应式/打印/动效降级）在 base 里要压过
 * 包层的同名属性（例如窄屏把注释框内缩收窄，而包层声明了 margin 简写），
 * 所以 base 的媒体规则必须排在最后。
 *
 * 为什么双风格要加作用域：两套包选择器同名、令牌值不同，同文件内必须按根属性
 * 分开。做法是把每条选择器前缀成 `html[data-mlp-pack="<pack>"] …`，令牌块
 * （:root）前缀成同一个根属性。这样切换 html 上的 data-mlp-pack 即切换整套
 * 计算值，且包内相对优先级不变（前缀对所有规则等量施加）。
 *
 * 唯一的优先级例外是打印令牌覆盖（W16 ST-31 / W14-AUD-#1）：暗色令牌块在 dual
 * 里展开成 `html[P]:is(主题属性)` 与 `html[P] > body:is(主题属性)`，比普通规则多
 * 一层主题属性，特异性 (0,2,1)；而 @media print 里的 :root 只拿到包前缀
 * (0,1,1)，暗色 + 打印时暗色块反而胜出，导出 PDF 成为深底浅字。所以 scopeSelector
 * 给打印 :root 令牌覆盖追加同特异性的主题属性选择器（html 与 body 两分支），
 * 让打印覆盖与暗色块同权、再靠文档序（打印块在包规则之后）胜出。
 *
 * chrome 骨架收一份 chrome.template.html：data-mlp-pack 值与文件头标题行由
 * compose 按包注入（{{PACK}}/{{PACK_LABEL}} 两个组装期槽位），渲染出两份
 * chrome.html。其余十四处 {{…}} 是构建期槽位，compose 不动。
 *
 * 用法：
 *   node compose-css.mjs            生成两个 style.css、dual.css 与两份 chrome.html
 *   node compose-css.mjs --check    只校验：CSS 产物是否与来源一致、chrome 是否等于
 *                                   单模板的按包渲染结果、有无外部 url()/@import、
 *                                   暗色令牌块是否排在 @media print 块之前、分节标记
 *                                   是否落在顶层声明位置、两包同名选择器属性集有无
 *                                   基线外新增不对齐；不一致退出码 2。
 *
 * 也可被构建脚本 import：checkAll() 返回问题数组，build 入口据此直接拦截。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
let sharedAtomicWrite;
try {
  ({ atomicWrite: sharedAtomicWrite } = require('../../shared/atomic-write.mjs'));
} catch (err) {
  /* TK-171 的隔离夹具只复制 styles 目录；真实管线仍走 shared，副本才启用同形回退。 */
  if (err.code !== 'MODULE_NOT_FOUND') throw err;
  sharedAtomicWrite = (file, text, io = fs) => {
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      io.writeFileSync(tmp, text, 'utf8');
      io.renameSync(tmp, file);
    } catch (writeErr) {
      try {
        io.rmSync(tmp, { force: true });
      } catch {
        /* 保留原始写盘错误 */
      }
      throw writeErr;
    }
  };
}

const HERE = import.meta.dirname;
/* 风格包清单（TK-169 S6⑫）：由 subject 描述符供值（styles.packs），工装层只认描述符字段；
 * 注册表为空回落 schema 默认值（与数学学科现值等价，tests/engineering/tk169-subject.test.mjs 锁）。 */
import { activeSubject, fallbackSubject } from '../../engine/node/subject.mjs';
const PACKS = (activeSubject() || fallbackSubject()).styles.packs;
/* chrome.template.html 文件头标题行的按包中文名（{{PACK_LABEL}} 槽位）。 */
const PACK_LABELS = { 'lecture-paper': '讲义纸风', host: '宿主风' };

/* ── 最小 CSS 解析（只处理本仓用到的形态：规则 + @media/@keyframes 嵌套） ── */
function parse(src) {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const root = { children: [], decls: [] };
  const stack = [root];
  let buf = '';
  let quote = null;
  let paren = 0;
  const pushDecl = (text) => {
    const t = text.trim();
    if (!t) return;
    const idx = t.indexOf(':');
    stack[stack.length - 1].decls.push(
      idx < 0
        ? [t, '']
        : [
            t.slice(0, idx).trim(),
            t
              .slice(idx + 1)
              .trim()
              .replace(/\s+/g, ' '),
          ],
    );
  };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      buf += ch;
      if (ch === '\\') {
        buf += s[++i] || '';
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      paren += 1;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      paren -= 1;
      buf += ch;
      continue;
    }
    if (paren > 0) {
      buf += ch;
      continue;
    }
    if (ch === ';') {
      pushDecl(buf);
      buf = '';
      continue;
    }
    if (ch === '{') {
      const node = { head: buf.trim().replace(/\s+/g, ' '), decls: [], children: [] };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
      buf = '';
      continue;
    }
    if (ch === '}') {
      pushDecl(buf);
      buf = '';
      stack.pop();
      continue;
    }
    buf += ch;
  }
  return root.children;
}

function flatten(nodes, ctx = [], out = []) {
  for (const n of nodes) {
    if (n.head.startsWith('@')) {
      if (/^@page\b/.test(n.head)) {
        out.push({ ctx: [...ctx], head: '@page', decls: n.decls });
        continue;
      }
      flatten(n.children, [...ctx, n.head], out);
    } else {
      out.push({ ctx: [...ctx], head: n.head, decls: n.decls });
    }
  }
  return out;
}

function emit(rules) {
  const out = [];
  const stackCtx = [];
  for (const r of rules) {
    let common = 0;
    while (common < stackCtx.length && common < r.ctx.length && stackCtx[common] === r.ctx[common]) common += 1;
    while (stackCtx.length > common) {
      stackCtx.pop();
      out.push('  '.repeat(stackCtx.length) + '}');
    }
    for (let i = common; i < r.ctx.length; i += 1) {
      out.push('  '.repeat(stackCtx.length) + r.ctx[i] + ' {');
      stackCtx.push(r.ctx[i]);
    }
    const pad = '  '.repeat(stackCtx.length);
    out.push(pad + r.head + ' {');
    for (const [p, v] of r.decls) out.push(pad + '  ' + p + ': ' + v + ';');
    out.push(pad + '}');
  }
  while (stackCtx.length) {
    stackCtx.pop();
    out.push('  '.repeat(stackCtx.length) + '}');
  }
  return out.join('\n');
}

const isMedia = (r) => r.ctx.length > 0 && r.ctx[0].startsWith('@media');

/* ── 双风格作用域 ────────────────────────────────────────────────────────
 * 前缀规则：
 *   :root                                  → html[data-mlp-pack="P"]
 *   html                                   → html[data-mlp-pack="P"]
 *   body                                   → html[data-mlp-pack="P"] > body
 *   * / *::before / *::after               → html[data-mlp-pack="P"] *
 *   暗色令牌块（:where(html, body):is(…)） → 展开成 html[P]:is(…) 与 html[P] > body:is(…)
 *   打印令牌覆盖（@media print 的 :root）  → 额外追加主题属性选择器，提权到与暗色块同级（ST-31）
 *   其余                                   → html[data-mlp-pack="P"] 选择器
 * @keyframes 名字加 --P 后缀，animation 值同步改写，避免两包同名动画互相覆盖。
 */
const DARK_PREFIX = ':where(html, body):is([data-mlp-theme="dark"], [data-theme="dark"], [data-ds-dark-theme])';
const DARK_IS = ':is([data-mlp-theme="dark"], [data-theme="dark"], [data-ds-dark-theme])';
/* 三个暗色根属性各自的单条选择器形态；打印令牌覆盖用它提权（W16 ST-31），与 DARK_IS 同源。 */
const THEME_ATTRS = ['[data-mlp-theme="dark"]', '[data-theme="dark"]', '[data-ds-dark-theme]'];
const rootAttr = (pack) => `html[data-mlp-pack="${pack}"]`;

function splitSelectors(head) {
  const out = [];
  let buf = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < head.length; i += 1) {
    const ch = head[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      buf += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf);
  return out.map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

function scopeSelector(sel, pack, inPrint = false) {
  const root = rootAttr(pack);
  if (sel === ':root') {
    if (!inPrint) return [root];
    /* 打印令牌覆盖提权（W16 ST-31）：暗色块经上面 DARK_PREFIX 分支展开后是
     * html[P]:is(主题) / html[P] > body:is(主题)（0,2,1），而打印 :root 原本只拿到
     * html[P]（0,1,1）——暗色打印时暗色块反压打印覆盖，深底浅字。给打印 :root 追加
     * 三条根属性选择器 + 三条 body 分支，特异性与暗色块相同（html 0,2,1 / body 0,2,2），
     * 打印块在包规则与 base 媒体规则段之后，同特异性下后者胜出，暗色打印回到白底深字。
     * 只提打印面的令牌覆盖；屏幕态与单风格产物形态不变（单风格靠既有分节序即可）。 */
    return [root, ...THEME_ATTRS.map((attr) => root + attr), ...THEME_ATTRS.map((attr) => `${root} > body${attr}`)];
  }
  if (sel.startsWith(DARK_PREFIX)) {
    const rest = sel.slice(DARK_PREFIX.length);
    return [`${root}${DARK_IS}${rest}`, `${root} > body${DARK_IS}${rest}`];
  }
  if (sel === 'html') return [root];
  if (sel === 'body') return [`${root} > body`];
  if (/^\*(::(before|after))?$/.test(sel)) return [`${root} ${sel}`];
  return [`${root} ${sel}`];
}

function scopeRules(rules, pack) {
  const keyframes = new Set();
  for (const r of rules) {
    const ctx = r.ctx[0];
    if (ctx && ctx.startsWith('@keyframes ')) keyframes.add(ctx.slice('@keyframes '.length).trim());
  }
  const rename = (name) => `${name}--${pack}`;
  return rules.map((r) => {
    const ctx = r.ctx.map((h) =>
      h.startsWith('@keyframes ') ? `@keyframes ${rename(h.slice('@keyframes '.length).trim())}` : h,
    );
    /* @page 这类 at-rule 本体不可加选择器前缀，原样保留；普通规则（含 @media 内部）
       先按逗号拆成单条选择器，再逐条加作用域前缀——整串直接加前缀只会作用于第一个，
       其余选择器会漏出作用域、污染另一套包。@media print 内的 :root 令牌覆盖另走
       打印提权分支（W16 ST-31）。 */
    const inPrint = r.ctx.some((h) => /^@media print\b/.test(h));
    const head = r.head.startsWith('@')
      ? r.head
      : splitSelectors(r.head)
          .flatMap((sel) => scopeSelector(sel, pack, inPrint))
          .join(',\n');
    const decls = r.decls.map(([p, v]) => {
      if (/^animation(-name)?$/.test(p) && keyframes.size) {
        let nv = v;
        for (const name of keyframes) nv = nv.replace(new RegExp(`\\b${name}\\b`, 'g'), rename(name));
        return [p, nv];
      }
      return [p, v];
    });
    return { ctx, head, decls };
  });
}

const banner = (pack) => `/* ══════════════════════════════════════════════════════════════════════
   正文风格包 · ${pack} · style.css（生成文件，勿手改）
   ----------------------------------------------------------------------
   本文件 = ../base.css + ./pack.css，由 ../compose-css.mjs 拼接：
   base 非媒体规则 → pack 全部规则 → base 媒体规则（响应式/打印/动效降级）。
   改结构去 base.css，改本包字体/配色/字号/形态去 pack.css，
   改完跑 node compose-css.mjs（或 --check 看是否忘了重新生成）。
   ══════════════════════════════════════════════════════════════════════ */

`;

const dualBanner = `/* ══════════════════════════════════════════════════════════════════════
   正文风格 · dual.css（生成文件，勿手改）
   ----------------------------------------------------------------------
   两套风格包按「根属性作用域」拼接，每套规则前缀 html[data-mlp-pack="…"]。
   切换 html 上的 data-mlp-pack 即整套切换；包内相对优先级不受前缀影响。
   来源：../base.css + ./lecture-paper/pack.css + ./host/pack.css
   改完跑 node compose-css.mjs 重新生成。
   ══════════════════════════════════════════════════════════════════════ */

`;

/* TK-169 S5：pack.css 经 prettier 重排后属性选择器引号归一为单引号。所有内部解析
 * 在读取侧统一归一回双引号权威形态——生成物与改造前字节等价（COMPAT 不回退），
 * 暗色分节展开路径（DARK_PREFIX 逐字前缀）与棘轮基线键都不受引号形态影响。 */
function readCss(rel) {
  return fs.readFileSync(path.join(HERE, rel), 'utf8').replace(/\[([a-zA-Z_:][^\]=\s]*)='([^']*)'\]/g, '[$1="$2"]');
}

function loadRules(pack) {
  const baseRules = flatten(parse(readCss('base.css')));
  const packRules = flatten(parse(readCss(pack + '/pack.css')));
  return [...baseRules.filter((r) => !isMedia(r)), ...packRules, ...baseRules.filter(isMedia)];
}

function compose(pack) {
  return banner(pack) + emit(loadRules(pack)) + '\n';
}

function composeDual() {
  const parts = PACKS.map((pack) => {
    const scoped = scopeRules(loadRules(pack), pack);
    return `/* ── ${pack} ─────────────────────────────────────────────── */\n` + emit(scoped);
  });
  return dualBanner + parts.join('\n\n') + '\n';
}

const TARGETS = () => [
  ...PACKS.map((pack) => ({
    file: path.join(HERE, 'generated', pack, 'style.css'),
    text: compose(pack),
    label: 'generated/' + pack + '/style.css',
  })),
  { file: path.join(HERE, 'generated', 'dual.css'), text: composeDual(), label: 'dual.css' },
];

/* chrome 单模板（TK-63）：骨架只维护 chrome.template.html 一份，compose 把
 * {{PACK}}/{{PACK_LABEL}} 两个组装期槽位按包注入，渲染出 <pack>/chrome.html。
 * 校验改比「磁盘 chrome.html == 模板按包渲染结果」，比旧的两份互比指纹更强：
 * 任一手改 chrome.html 或模板漂移都会判红，而两份由同一模板渲染天然同构。 */
function renderChrome(pack) {
  const tpl = fs.readFileSync(path.join(HERE, 'chrome.template.html'), 'utf8');
  return tpl.split('{{PACK}}').join(pack).split('{{PACK_LABEL}}').join(PACK_LABELS[pack]);
}

function chromeTargets() {
  return PACKS.map((pack) => ({
    file: path.join(HERE, pack, 'chrome.html'),
    text: renderChrome(pack),
    label: pack + '/chrome.html',
  }));
}

function scanExternal(label, text) {
  const problems = [];
  for (const m of text.matchAll(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/g)) {
    if (!m[2].startsWith('data:')) problems.push(label + ' 存在外部 url()：' + m[2]);
  }
  if (/@import\b/.test(text)) problems.push(label + ' 含 @import');
  if (/https?:\/\//.test(text.replace(/url\(\s*(['"]?)data:[^)]*\)/g, ''))) problems.push(label + ' 含 http(s) 外链');
  return problems;
}

/* ── 分节序校验：暗色令牌块必须早于任何 @media print 块 ───────────────────
 * 亮色 :root、暗色令牌块、@media print 里的 :root 三处声明作用于同一元素，特异性同为
 * (0,1,0)（:where() 计 0，:is() 取参数里的属性选择器），打印且暗色时按文档序靠后者胜出。
 * 暗色块落在打印块之后，打印出的正文会取到暗色的浅色值、底色取白，成为浅字白纸（D4a-#2）。
 * 两份 pack.css 与 dual.css 各断言一次，把分节序倒置挡在 style:check 里。 */
function darkTokenIndex(rules, pack) {
  /* TK-169 S5：pack.css 经 prettier 重排后属性选择器引号归一为单引号，暗色形态比对按
   * 引号归一（'→"）后进行，分节序断言对两种引号形态都咬得住（TK-171 夹具同口径）。 */
  const norm = (s) => s.replace(/'/g, '"');
  const shapes = pack ? [rootAttr(pack) + DARK_IS, rootAttr(pack) + ' > body' + DARK_IS] : [DARK_PREFIX];
  return rules.findIndex(
    (r) =>
      r.ctx.length === 0 &&
      splitSelectors(r.head).some((s) => shapes.includes(norm(s))) &&
      r.decls.some(([p]) => p.startsWith('--mlp-')),
  );
}

/* 本包落在 @media print 块内的第一条规则；pack 为空时不区分包（pack.css 与单风格产物）。 */
function firstPrintIndex(rules, pack) {
  const scope = pack ? rootAttr(pack) : '';
  return rules.findIndex(
    (r) =>
      r.ctx.length > 0 &&
      /^@media print\b/.test(r.ctx[0]) &&
      (!scope || splitSelectors(r.head).some((s) => s.startsWith(scope))),
  );
}

function orderProblems(label, rules, pack = null) {
  const print = firstPrintIndex(rules, pack);
  const dark = darkTokenIndex(rules, pack);
  /* 缺打印块则没有打印覆盖，缺暗色块则没有暗色令牌覆盖，两种情形都谈不上分节序。 */
  if (print < 0 || dark < 0 || dark < print) return [];
  return [
    `${label} 的暗色令牌块排在第 ${dark + 1} 条规则，晚于第 ${print + 1} 条规则起的 @media print 块：` +
      '打印且暗色时暗色令牌压过打印深浅色，正文成为浅字白纸；暗色分节要紧跟 :root，排在打印块之前',
  ];
}

/* ── 两包同名选择器属性集棘轮（TK-62，D2-#7 的 E17 子集）─────────────────────
 * 两套 pack.css 是同一骨架的平行副本，存量有 96 处同名选择器属性名集合不对齐
 * （仅一侧声明某属性）。E17 令牌化与属性集全量对齐属批次4 TK-169，D28 明令本组
 * 只加断言、不令牌化、不改 pack 取值。所以断言做成棘轮：把探针实测的当前差异
 * 冻结成基线，只放行基线内的差异，基线外选择器须零差；新增不对齐或既有差扩大
 * 判红，差缩小自然通过。TK-169 对齐一处即从基线删一处，最终缩至空表。
 * 纪律：基线扩容（往本表加选择器或加属性名）须先报 lead 裁决，不得自行放宽。
 * 键 = "媒体上下文 @@ 原子选择器"，p = 仅 lecture-paper 声明，h = 仅 host 声明。
 * 快照由 tmp/tk062-baseline-emit.mjs 实测生成，归档 evidence/p3-g17/。 */
const PROP_SET_BASELINE = {
  ' @@ #back-to-top': { p: ['box-shadow'], h: [] },
  ' @@ #back-to-top:hover': { p: ['border-color'], h: ['background'] },
  ' @@ #mlp-back-to-top': { p: ['box-shadow'], h: [] },
  ' @@ #mlp-back-to-top:hover': { p: ['border-color'], h: ['background'] },
  ' @@ #mlp-pack-toggle': { p: ['box-shadow'], h: [] },
  ' @@ #mlp-pack-toggle:hover': { p: ['border-color'], h: ['background'] },
  ' @@ #mlp-theme-toggle': { p: ['box-shadow'], h: [] },
  ' @@ #mlp-theme-toggle:hover': { p: ['border-color'], h: ['background'] },
  ' @@ #theme-toggle': { p: ['box-shadow'], h: [] },
  ' @@ #theme-toggle:hover': { p: ['border-color'], h: ['background'] },
  ' @@ .card': { p: ['box-shadow', 'overflow'], h: [] },
  ' @@ .card .sec-label': { p: ['text-transform'], h: [] },
  ' @@ .card h2': { p: ['position'], h: [] },
  ' @@ .card h3': { p: ['padding-left', 'position'], h: [] },
  ' @@ .card h4': { p: ['font-family'], h: [] },
  ' @@ .card table': { p: [], h: ['border-radius', 'border-spacing', 'overflow'] },
  ' @@ .card thead th': { p: ['border-bottom', 'letter-spacing'], h: [] },
  ' @@ .card::before': { p: ['line-height', 'opacity', 'user-select'], h: ['letter-spacing'] },
  ' @@ .example-head .ex-star': { p: ['font-family'], h: [] },
  ' @@ .goals': { p: [], h: ['border-radius', 'border-spacing', 'overflow'] },
  ' @@ .goals td': { p: ['border'], h: ['border-bottom'] },
  ' @@ .goals th': { p: ['border', 'letter-spacing'], h: ['border-bottom'] },
  ' @@ .hero': { p: [], h: ['border-bottom'] },
  ' @@ .hero .eyebrow': { p: ['text-transform'], h: [] },
  ' @@ .hero h1': { p: ['letter-spacing'], h: [] },
  ' @@ .hero-inner': { p: ['margin'], h: [] },
  ' @@ .hero-meta': { p: ['justify-content', 'letter-spacing'], h: [] },
  ' @@ .hero-meta span::before': {
    p: ['color', 'opacity'],
    h: ['background', 'border-radius', 'display', 'height', 'vertical-align', 'width'],
  },
  ' @@ .hero-rule': { p: ['background', 'bottom', 'height', 'left', 'position', 'right'], h: ['display'] },
  ' @@ .hero-watermark': { p: ['left'], h: ['right'] },
  ' @@ .mlp-answer > summary': { p: ['letter-spacing'], h: [] },
  ' @@ .mlp-answer > summary:hover': { p: ['border-color'], h: [] },
  ' @@ .mlp-card': { p: ['box-shadow', 'overflow'], h: [] },
  ' @@ .mlp-card h2': { p: ['position'], h: [] },
  ' @@ .mlp-card h3': { p: ['padding-left', 'position'], h: [] },
  ' @@ .mlp-card h4': { p: ['font-family'], h: [] },
  ' @@ .mlp-card::before': { p: ['line-height', 'opacity', 'user-select'], h: ['letter-spacing'] },
  ' @@ .mlp-ch-no': { p: ['border'], h: ['background'] },
  ' @@ .mlp-def-name': { p: ['letter-spacing'], h: [] },
  ' @@ .mlp-ex-star': { p: ['font-family'], h: [] },
  ' @@ .mlp-eyebrow': { p: ['text-transform'], h: [] },
  ' @@ .mlp-goals': { p: [], h: ['border-radius', 'border-spacing', 'overflow'] },
  ' @@ .mlp-goals td': { p: ['border'], h: ['border-bottom'] },
  ' @@ .mlp-goals th': { p: ['border', 'letter-spacing'], h: ['border-bottom'] },
  ' @@ .mlp-hero': { p: [], h: ['border-bottom'] },
  ' @@ .mlp-hero h1': { p: ['letter-spacing'], h: [] },
  ' @@ .mlp-hero-inner': { p: ['margin'], h: [] },
  ' @@ .mlp-hero-meta': { p: ['justify-content', 'letter-spacing'], h: [] },
  ' @@ .mlp-hero-meta span::before': {
    p: ['color', 'opacity'],
    h: ['background', 'border-radius', 'display', 'height', 'vertical-align', 'width'],
  },
  ' @@ .mlp-hero-rule': { p: ['background', 'bottom', 'height', 'left', 'position', 'right'], h: ['display'] },
  ' @@ .mlp-hero-watermark': { p: ['left'], h: ['right'] },
  ' @@ .mlp-note-body strong': { p: ['letter-spacing', 'text-transform'], h: [] },
  ' @@ .mlp-note-head': { p: ['letter-spacing', 'text-transform'], h: [] },
  ' @@ .mlp-sec-label': { p: ['text-transform'], h: [] },
  ' @@ .mlp-sidebar-label': { p: ['border-bottom', 'text-transform'], h: [] },
  ' @@ .mlp-signature': { p: ['font-style'], h: [] },
  ' @@ .mlp-summary-title': { p: ['text-transform'], h: [] },
  ' @@ .mlp-table': { p: [], h: ['border-radius', 'border-spacing', 'overflow'] },
  ' @@ .mlp-table thead th': { p: ['border-bottom', 'letter-spacing'], h: [] },
  ' @@ .mlp-theorem': { p: ['letter-spacing'], h: [] },
  ' @@ .mlp-toc-item': { p: ['border-left'], h: ['border-radius'] },
  ' @@ .mlp-toc-item.active': { p: ['border-left-color'], h: [] },
  ' @@ .mlp-toc-item.active .mlp-ch-no': { p: ['border-color'], h: [] },
  ' @@ .mlp-toc-item.is-active': { p: ['border-left-color'], h: [] },
  ' @@ .mlp-toc-item.is-active .mlp-ch-no': { p: ['border-color'], h: [] },
  ' @@ .mlp-wb-add': { p: ['letter-spacing'], h: [] },
  ' @@ .mlp-wb-add:hover': { p: ['border-color'], h: [] },
  ' @@ .note .n-body strong': { p: ['letter-spacing', 'text-transform'], h: [] },
  ' @@ .sidebar .ch-no': { p: ['border'], h: ['background'] },
  ' @@ .sidebar a': { p: ['border-left'], h: ['border-radius'] },
  ' @@ .sidebar a.active': { p: ['border-left-color'], h: [] },
  ' @@ .sidebar a.active .ch-no': { p: ['border-color'], h: [] },
  ' @@ .sidebar-label': { p: ['border-bottom', 'text-transform'], h: [] },
  ' @@ .signature': { p: ['font-style'], h: [] },
  ' @@ .wb-add': { p: ['letter-spacing'], h: [] },
  ' @@ .wb-add:hover': { p: ['border-color'], h: [] },
  ' @@ :root': { p: [], h: ['--mlp-brand', '--mlp-hover', '--mlp-hover-strong'] },
  ' @@ :where(html, body):is([data-mlp-theme="dark"], [data-theme="dark"], [data-ds-dark-theme])': {
    p: ['--mlp-green', '--mlp-shadow', '--mlp-shadow-lift'],
    h: ['--mlp-brand', '--mlp-hover', '--mlp-hover-strong'],
  },
  ' @@ [data-block-type="answer"] > summary': { p: ['letter-spacing'], h: [] },
  ' @@ [data-block-type="answer"] > summary:hover': { p: ['border-color'], h: [] },
  ' @@ [data-block-type="card"]': { p: ['box-shadow', 'overflow'], h: [] },
  ' @@ [data-block-type="card"] .mlp-sec-label': { p: ['text-transform'], h: [] },
  ' @@ [data-block-type="card"] h2': { p: ['position'], h: [] },
  ' @@ [data-block-type="card"] h3': { p: ['padding-left', 'position'], h: [] },
  ' @@ [data-block-type="card"] h4': { p: ['font-family'], h: [] },
  ' @@ [data-block-type="card"]::before': { p: ['line-height', 'opacity', 'user-select'], h: ['letter-spacing'] },
  ' @@ [data-block-type="signature"]': { p: ['font-style'], h: [] },
  ' @@ [data-block-type="summary"] .mlp-ftitle': { p: ['text-transform'], h: [] },
  ' @@ [data-block-type="table"]': { p: [], h: ['border-radius', 'border-spacing', 'overflow'] },
  ' @@ [data-block-type="table"] thead th': { p: ['border-bottom', 'letter-spacing'], h: [] },
  ' @@ details.answer > summary': { p: ['letter-spacing'], h: [] },
  ' @@ details.answer > summary:hover': { p: ['border-color'], h: [] },
  '@media (width <= 640px) @@ .hero-watermark': { p: ['opacity'], h: [] },
  '@media (width <= 640px) @@ .mlp-hero-watermark': { p: ['opacity'], h: [] },
  '@media (width <= 640px) @@ :root': { p: ['--mlp-lh'], h: ['--mlp-fs-small'] },
  '@media print @@ :root': { p: ['--mlp-shadow', '--mlp-shadow-lift'], h: ['--mlp-surface-raise'] },
};

/* 按 (媒体上下文, 原子选择器) 聚合一个包声明的属性名集合。 */
function propMap(pack) {
  const rules = flatten(parse(readCss(pack + '/pack.css')));
  const map = new Map();
  for (const r of rules) {
    const ctxKey = r.ctx.join(' | ');
    for (const sel of splitSelectors(r.head)) {
      const key = ctxKey + ' @@ ' + sel;
      if (!map.has(key)) map.set(key, new Set());
      for (const [p] of r.decls) map.get(key).add(p);
    }
  }
  return map;
}

function propSetProblems() {
  const paper = propMap('lecture-paper');
  const host = propMap('host');
  const problems = [];
  for (const key of [...paper.keys()].filter((k) => host.has(k))) {
    const a = paper.get(key);
    const b = host.get(key);
    const paperOnly = [...a].filter((p) => !b.has(p));
    const hostOnly = [...b].filter((p) => !a.has(p));
    if (!paperOnly.length && !hostOnly.length) continue;
    const base = PROP_SET_BASELINE[key] || { p: [], h: [] };
    const newP = paperOnly.filter((p) => !base.p.includes(p));
    const newH = hostOnly.filter((p) => !base.h.includes(p));
    if (newP.length || newH.length) {
      problems.push(
        '两包同名选择器属性集出现基线外不对齐（E17 棘轮）：' +
          key +
          (newP.length ? '；仅 lecture-paper 新增 ' + newP.join(', ') : '') +
          (newH.length ? '；仅 host 新增 ' + newH.join(', ') : '') +
          '。两包须同步增删属性；存量基线扩容须先报 lead 裁决',
      );
    }
  }
  return problems;
}

/* ── 分节标记落位（TK-171，D12-#2）──────────────────────────────────────────
 * 编号分节注释（形如「── N. …」的块注释）是顶层组织标记，须落在它声明的分节位置，
 * 不得掉进任何 at 块（@media/@keyframes/@page）内部。TK-10 的缺陷正是 host 的
 * 「2. 暗色令牌」注释误置进 @media print 块；分节序断言管规则先后，本断言管
 * 注释落位，两者一起把「源与生成物一起错」的循环论证挡在门禁外。 */
function sectionMarkerProblems(label, src) {
  const comments = [];
  for (const m of src.matchAll(/\/\*[\s\S]*?\*\//g)) comments.push({ start: m.index, text: m[0] });
  /* 注释屏蔽成等长空格，偏移量仍对回原文；再按花括号配平扫出 at 块范围。 */
  const masked = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const atRanges = [];
  const stack = [];
  let buf = '';
  let quote = null;
  let paren = 0;
  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    if (quote) {
      buf += ch;
      if (ch === '\\') {
        buf += masked[++i] || '';
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      paren += 1;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      paren -= 1;
      buf += ch;
      continue;
    }
    if (paren > 0) {
      buf += ch;
      continue;
    }
    if (ch === ';') {
      buf = '';
      continue;
    }
    if (ch === '{') {
      const head = buf.trim().replace(/\s+/g, ' ');
      stack.push(head.startsWith('@') ? { head, start: i, end: -1 } : null);
      buf = '';
      continue;
    }
    if (ch === '}') {
      const node = stack.pop();
      if (node) {
        node.end = i;
        atRanges.push(node);
      }
      buf = '';
      continue;
    }
    buf += ch;
  }
  const problems = [];
  for (const c of comments) {
    if (!/\/\*\s*──\s*\d+\./.test(c.text)) continue;
    const inside = atRanges.find((r) => c.start > r.start && c.start < r.end);
    if (inside) {
      const line = src.slice(0, c.start).split('\n').length;
      problems.push(
        label + ' 第 ' + line + ' 行的编号分节标记落在 ' + inside.head + ' 块内：分节注释须落在顶层声明位置',
      );
    }
  }
  return problems;
}

/* 校验：CSS 产物与来源同步、chrome 等于单模板渲染、无外链、分节序正确、分节标记
 * 落位、两包属性集无基线外不对齐。返回问题数组（空数组=通过）。 */
export function checkAll(targets = TARGETS(), chromes = chromeTargets()) {
  const problems = [];
  for (const target of chromes) {
    const disk = fs.existsSync(target.file) ? fs.readFileSync(target.file, 'utf8') : '';
    if (disk !== target.text) {
      problems.push(
        target.label + ' 与 chrome.template.html 的按包渲染结果不一致：骨架须由单模板注入，请跑 node compose-css.mjs',
      );
    }
  }
  for (const t of targets) {
    problems.push(...scanExternal(t.label, t.text));
    const old = fs.existsSync(t.file) ? fs.readFileSync(t.file, 'utf8') : '';
    if (old !== t.text) problems.push(t.label + ' 与来源不一致，请跑 node compose-css.mjs');
  }
  const dual = targets.find((t) => t.label === 'dual.css').text;
  for (const pack of PACKS) {
    if (!dual.includes(`html[data-mlp-pack="${pack}"]`)) problems.push('dual.css 缺少 ' + pack + ' 作用域');
  }
  const dualRules = flatten(parse(dual));
  for (const pack of PACKS) {
    const packSrc = fs.readFileSync(path.join(HERE, pack, 'pack.css'), 'utf8');
    const packRules = flatten(parse(packSrc));
    problems.push(
      ...orderProblems(pack + '/pack.css', packRules),
      ...orderProblems('dual.css（' + pack + ' 段）', dualRules, pack),
      ...sectionMarkerProblems(pack + '/pack.css', packSrc),
    );
  }
  problems.push(...propSetProblems());
  return problems;
}

export function writeAll(targets = [...TARGETS(), ...chromeTargets()], io = fs) {
  const written = [];
  for (const t of targets) {
    sharedAtomicWrite(t.file, t.text, io);
    written.push(t.label);
  }
  return written;
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const checkOnly = process.argv.includes('--check');
  if (checkOnly) {
    const problems = checkAll();
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(2);
    }
    console.log(
      'compose-css: 三份 CSS 产物与源一致，chrome 等于单模板按包渲染，无外部 url()/@import，分节序正确（暗色块早于打印块），分节标记落位，两包属性集无基线外不对齐',
    );
  } else {
    const targets = [...TARGETS(), ...chromeTargets()];
    const written = writeAll(targets);
    const problems = checkAll(
      targets,
      targets.filter((t) => t.label.endsWith('/chrome.html')),
    );
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(2);
    }
    console.log('compose-css: 已生成 ' + written.join('、'));
  }
}
