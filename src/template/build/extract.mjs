/* 内容抽取：原件 HTML → src/content/l{N}/content.json（风格无关）。
 * 文字与公式逐字保留（公式以 $...$ / $$...$$ 源形式存储）。
 * 块 id 在此一次性分配并持久化；行内样式归并语义类；空标签与 chrome 删除；
 * 图号引用生成 figure-placeholder 块并登记缺图信息。
 * 用法：node extract.mjs --source <原件.html> --out src/content [--lecture N]
 * 值型参数（ST-33）：--source/--out/--lecture 缺值或为空直接报错；--lecture 须为 1–99 正整数。
 * content.json 先写同目录临时文件再 rename 原子替换，中断不留半写文件。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, NodeType } from 'node-html-parser';
import { escapeText, escapeAttr } from '../../shared/format.mjs';
import { isSafeAttr, safeHref, sanitizeFragment } from './katex.mjs';
import {
  VOID_TAGS,
  parseFigRefs,
  lectureNoFromName,
  stripLecturePrefix,
  DIFFICULTY,
  DIFFICULTY_LABEL,
  SCHEMA_VERSION,
} from '../../shared/constants.mjs';
import { parseArgs } from '../../shared/args.mjs';
import { readJson } from '../../shared/read-json.mjs';
import { atomicWrite } from '../../shared/atomic-write.mjs';
import { normText } from './normalize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(__dirname, '../../..');

/* 块 id 键与 anchor 的 schema 模式（block-manifest.schema.json）：id 键只收小写字母/数字/连字符，
 * anchor 须字母开头（HTML id 供目录与桥 jump 使用）。 */
const ID_KEY_INVALID = /[^a-z0-9-]+/g;
const ANCHOR_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
/* 落盘文件名标题段上限：Windows 单分量 255 字节，中文按 3 字节计留足余量。 */
const FILE_TITLE_MAX = 80;
const FILE_NAME_INVALID = /[<>:"/\\|?*\u0000-\u001f]/g;

/* 源元素 id → 块 id 键（TK-81）：lowercase + 白名单归一，首尾连字符去掉。 */
function idKeyFromAnchor(anchor) {
  return String(anchor)
    .toLowerCase()
    .replace(ID_KEY_INVALID, '-')
    .replace(/^-+|-+$/g, '');
}

/* data-diff → 难度枚举（TK-81）：大小写不敏感，中文标签按 DIFFICULTY_LABEL 单源反查；
 * 未标注或无法识别留空串（与既有 15 讲产物一致）。 */
function normDifficulty(value) {
  const raw = String(value ?? '').trim();
  const lower = raw.toLowerCase();
  if (DIFFICULTY.includes(lower)) return lower;
  return Object.keys(DIFFICULTY_LABEL).find((k) => DIFFICULTY_LABEL[k] === raw) || '';
}

/* 标题 → 落盘文件名段（TK-85）：去路径分隔符与 Windows 非法字符、去尾部点与空白、限长。
 * 只作用于文件名，lecture.title 的显示口径逐字保留。 */
function safeFileTitle(title) {
  return title
    .replace(FILE_NAME_INVALID, '')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, FILE_TITLE_MAX);
}

/* 旧类名 → mlp 标准类名（双写，风格包三层选择器任一层都生效）。 */
const CLASS_MAP = {
  'answer-box': 'mlp-answer-box',
  analysis: 'mlp-analysis',
  goals: 'mlp-goals',
  sep: 'mlp-sep',
  'n-body': 'mlp-note-body',
  ftitle: 'mlp-ftitle',
  'ans-badge': 'mlp-ans-badge',
  'example-body': 'mlp-example-body',
};

const FIG_CAPTION_STYLE = /text-align:center/;

function styleClass(style) {
  if (!style) return [];
  const add = [];
  if (/color:var\(--indigo\)/.test(style)) add.push('mlp-note-head');
  if (/color:var\(--accent\)/.test(style)) add.push('mlp-em-accent');
  if (/font-size:13px/.test(style)) add.push('mlp-analysis-line');
  if (/margin-top:8px/.test(style)) add.push('mlp-mt-8');
  return add;
}

const DROP_CLASSES = new Set(['wb-add', 'n-icon', 'sec-label', 'ex-star', 'wb-icon']);

/* 清洗序列化：去注释/脚本/chrome，行内样式归并语义类，公式源逐字保留。 */
function serializeClean(node) {
  if (node.nodeType === NodeType.TEXT_NODE) return escapeText(node.text);
  if (node.nodeType !== NodeType.ELEMENT_NODE) return '';
  const tag = (node.rawTagName || '').toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript') return '';
  const cls = node.classList ? node.classList.value : [];
  if (cls.some((c) => DROP_CLASSES.has(c))) return '';
  const style = node.getAttribute ? node.getAttribute('style') : null;
  const extra = styleClass(style);
  const attrs = [];
  let hasClass = false;
  for (const [k, v] of Object.entries(node.attributes)) {
    if (k === 'style') continue;
    if (k === 'class') {
      hasClass = true;
      const mapped = [...cls];
      for (const c of cls) if (CLASS_MAP[c]) mapped.push(CLASS_MAP[c]);
      for (const c of extra) mapped.push(c);
      attrs.push(` class="${escapeAttr(mapped.join(' '))}"`);
      continue;
    }
    if (!isSafeAttr(k, v)) continue; // TK-25：白名单外属性（on* / javascript: 等）删除
    attrs.push(` ${k}="${escapeAttr(v)}"`);
  }
  if (!hasClass && extra.length) attrs.push(` class="${escapeAttr(extra.join(' '))}"`);
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs.join('')}>`;
  const inner = node.childNodes.map(serializeClean).join('');
  return `<${tag}${attrs.join('')}>${inner}</${tag}>`;
}

function cleanInner(el) {
  return el.childNodes.map(serializeClean).join('');
}

/* ── 块注册 ── */
const PREFIX = {
  card: 'card',
  example: 'ex',
  answer: 'ans',
  note: 'note',
  fbox: 'fbox',
  summary: 'sum',
  'map-box': 'map',
  table: 'tbl',
  'figure-placeholder': 'fig',
  signature: 'sig',
};

class Extractor {
  constructor(lectureNo) {
    this.lectureNo = lectureNo;
    this.key = `l${lectureNo}`;
    this.blocks = [];
    this.counters = {};
    this.usedIds = new Set(); // 已分配块 id，归一后同键时加后缀去重
    this.figCovered = new Set(); // 已有图注占位的图号
    this.figInfo = new Map(); // key -> {variants:Set, references, context, caption, blockId}
  }

  newBlock(type, fields) {
    const sourceAnchor = fields.sourceAnchor || null;
    let idKey = sourceAnchor ? idKeyFromAnchor(sourceAnchor) : '';
    if (!idKey) {
      const p = PREFIX[type];
      this.counters[p] = (this.counters[p] || 0) + 1;
      idKey = `${p}-${String(this.counters[p]).padStart(3, '0')}`;
    }
    /* 归一后同键（E3-1 与 e3-1）或与计数器键相撞时加数字后缀，保证全讲唯一。 */
    let uniqueKey = idKey;
    for (let n = 2; this.usedIds.has(`${this.key}-${uniqueKey}`); n++) uniqueKey = `${idKey}-${n}`;
    const id = `${this.key}-${uniqueKey}`;
    this.usedIds.add(id);
    /* anchor 沿用源 id 以保住原件目录/jump 链接（模式允许大写）；源 id 不满足 anchor 模式时回落块 id。 */
    const anchor = sourceAnchor && ANCHOR_RE.test(sourceAnchor) ? sourceAnchor : id;
    const block = {
      id,
      type,
      parent: fields.parent ?? null,
      order: fields.order ?? 0,
      anchor,
      title: fields.title || '',
      sourceAnchor,
      content: [],
      ...fields.extra,
    };
    if (fields.subtype) block.subtype = fields.subtype;
    if (fields.label) block.label = fields.label;
    if (fields.data) block.data = fields.data;
    this.blocks.push(block);
    return block;
  }

  addChild(parent, type, fields) {
    const order = parent.content.filter((s) => s.k === 'child').length;
    const block = this.newBlock(type, { ...fields, parent: parent.id, order });
    parent.content.push({ k: 'child', id: block.id });
    return block;
  }

  figNote(key, variants, context) {
    let info = this.figInfo.get(key);
    if (!info) {
      info = { variants: new Set(), references: 0, context: context || '', caption: '', blockId: '' };
      this.figInfo.set(key, info);
    }
    info.references++;
    for (const v of variants) info.variants.add(v);
    if (!info.context && context) info.context = context;
    return info;
  }

  /* 为无图注的图号在引用处后插入占位块。 */
  insertFigPlaceholder(parent, keys) {
    const fresh = keys.filter((k) => !this.figCovered.has(k));
    if (!fresh.length) return;
    for (const k of fresh) this.figCovered.add(k);
    const block = this.addChild(parent, 'figure-placeholder', {
      title: fresh.join(' · '),
      data: { figures: fresh, caption: '' },
    });
    for (const k of fresh) this.figInfo.get(k).blockId = block.id;
    return block;
  }

  /* 对直接 cleanInner 抽取的块（note/fbox/map/table/example 题干）补跑图号扫描，
   * 与 walkContainer 的 checkRefs 一致：登记引用、对未覆盖图号插占位框。
   * 占位框挂在 placeholderParent（持有该叶子块的容器）下，紧随该块之后，
   * 叶子块本身保持 container:false 不变。已有图注的图号经 figCovered 去重，不双捕获。 */
  scanBlockRefs(text, placeholderParent) {
    const refs = parseFigRefs(text);
    if (!refs.length) return;
    const keys = [...new Set(refs.map((r) => r.key))];
    for (const r of refs) this.figNote(r.key, r.variants, normContext(text, r.index));
    const uncovered = keys.filter((k) => !this.figCovered.has(k));
    if (uncovered.length) this.insertFigPlaceholder(placeholderParent, uncovered);
  }

  /* 遍历容器子节点，产出 content 段（html 与 child 交错）。 */
  walkContainer(el, block, opts = {}) {
    let buf = [];
    const flush = () => {
      if (buf.length) {
        block.content.push({ k: 'html', html: buf.map(serializeClean).join('') });
        buf = [];
      }
    };
    const checkRefs = (text) => {
      const refs = parseFigRefs(text);
      if (!refs.length) return;
      const keys = [...new Set(refs.map((r) => r.key))];
      for (const r of refs) this.figNote(r.key, r.variants, normContext(text, r.index));
      const uncovered = keys.filter((k) => !this.figCovered.has(k));
      if (uncovered.length) {
        flush();
        this.insertFigPlaceholder(block, uncovered);
      }
    };

    for (const child of el.childNodes) {
      if (nodeType(child) === NodeType.COMMENT_NODE) continue;
      if (nodeType(child) === NodeType.TEXT_NODE) {
        buf.push(child);
        if (child.text.trim()) checkRefs(child.text);
        continue;
      }
      if (nodeType(child) !== NodeType.ELEMENT_NODE) continue;
      const tag = (child.rawTagName || '').toLowerCase();
      const cls = child.classList ? child.classList.value : [];
      const has = (c) => cls.includes(c);

      if (tag === 'script' || tag === 'style' || tag === 'noscript') continue;
      if (has('sec-label')) {
        if (opts.captureSecLabel) block.data = { ...(block.data || {}), secLabel: child.text.trim() };
        continue;
      }
      if (has('wb-add') || has('n-icon') || has('ex-star')) continue;
      if (tag === 'hr') continue; // 分隔线删除
      if (tag === 'h2' && !child.text.trim()) continue; // 空 h2 删除
      if (tag === 'h2' && opts.captureTitle && !block.title) block.title = child.text.trim();

      if (tag === 'h3' && opts.solAnchors) {
        const t = child.text.trim();
        const mm = t.match(/^(\d+)\.(\d+)$/);
        if (mm) {
          const anchor = `sol-${mm[1]}-${mm[2]}`;
          child.setAttribute('id', anchor);
          opts.solAnchors[`${mm[1]}.${mm[2]}`] = anchor;
        }
      }

      if (tag === 'div' && has('example')) {
        flush();
        this.extractExample(child, block);
        continue;
      }
      if (tag === 'details' && has('answer')) {
        flush();
        this.extractAnswer(child, block);
        continue;
      }
      if (tag === 'div' && has('note')) {
        flush();
        this.extractNote(child, block);
        continue;
      }
      if (tag === 'div' && has('fbox')) {
        flush();
        this.extractFbox(child, block);
        continue;
      }
      if (tag === 'div' && has('map-box')) {
        flush();
        this.extractMap(child, block);
        continue;
      }
      if (tag === 'table') {
        flush();
        this.extractTable(child, block);
        continue;
      }
      if (
        tag === 'p' &&
        FIG_CAPTION_STYLE.test(child.getAttribute('style') || '') &&
        /font-size:\.8rem/.test(child.getAttribute('style') || '')
      ) {
        flush();
        this.extractFigCaption(child, block);
        continue;
      }
      if (tag === 'div' && has('example-body')) {
        // 例题题干：并入父块自身内容（透明容器）
        flush();
        block.content.push({ k: 'html', html: cleanInner(child) });
        checkRefs(child.text);
        continue;
      }

      buf.push(child);
      const t = child.text;
      if (t && t.trim()) checkRefs(t);
    }
    flush();
  }

  extractExample(el, parent) {
    const head = el.querySelector('.example-head');
    const label = head?.querySelector('.ex-title')?.text.trim() || '';
    const star = head?.querySelector('.ex-star');
    const block = this.addChild(parent, 'example', {
      sourceAnchor: el.getAttribute('id'),
      title: label,
      label,
      data: {
        difficulty: normDifficulty(star?.getAttribute('data-diff')),
        stars: star?.text.trim() || '',
      },
    });
    const body = el.querySelector('.example-body');
    if (body) {
      block.bodyHtml = cleanInner(body);
      this.scanBlockRefs(body.text, block);
    }
    // example-body 之外的子节点（note / answer）
    for (const child of el.childNodes) {
      if (nodeType(child) !== NodeType.ELEMENT_NODE) continue;
      if (child.classList?.contains('example-body') || child.classList?.contains('example-head')) continue;
      this.walkContainerSingle(child, block);
    }
    return block;
  }

  walkContainerSingle(child, block) {
    const wrap = { childNodes: [child] };
    this.walkContainer(wrap, block);
  }

  extractAnswer(el, parent) {
    const block = this.addChild(parent, 'answer', {
      subtype: 'fold',
      title: '解析',
      sourceAnchor: el.getAttribute('id'),
    });
    const body = el.querySelector('.answer-body');
    if (body) this.walkContainer(body, block);
    return block;
  }

  extractNote(el, parent) {
    const cls = el.classList.value;
    const subtype = ['tip', 'warn', 'meth', 'note-blue'].find((s) => cls.includes(s)) || 'note-blue';
    const body = el.querySelector('.n-body');
    const strong = (body || el).querySelector('strong');
    const block = this.addChild(parent, 'note', {
      subtype,
      title: strong?.text.trim() || subtype,
      sourceAnchor: el.getAttribute('id'),
    });
    /* 注释框两种形态：标准 n-icon+n-body，或无 n-body 的裸文本（如 l9 line1530/1866）。
     * 无 n-body 时取 note 自身内容，避免漏捕。n-icon 由 serializeClean 丢弃。 */
    const contentEl = body || el;
    block.content.push({ k: 'html', html: cleanInner(contentEl) });
    this.scanBlockRefs(contentEl.text, parent);
    return block;
  }

  extractFbox(el, parent) {
    const ftitle = el.querySelector('.ftitle');
    const titleText = ftitle?.text.trim() || '';
    const isSummary = titleText.startsWith('总结');
    const block = this.addChild(parent, isSummary ? 'summary' : 'fbox', {
      title: titleText,
      sourceAnchor: el.getAttribute('id'),
    });
    block.content.push({ k: 'html', html: cleanInner(el) });
    this.scanBlockRefs(el.text, parent);
    return block;
  }

  extractMap(el, parent) {
    const block = this.addChild(parent, 'map-box', { title: '知识地图', sourceAnchor: el.getAttribute('id') });
    block.content.push({ k: 'html', html: cleanInner(el) });
    this.scanBlockRefs(el.text, parent);
    return block;
  }

  extractTable(el, parent) {
    const block = this.addChild(parent, 'table', {
      title: '表格',
      sourceAnchor: el.getAttribute('id'),
      data: { goals: el.classList.contains('goals') },
    });
    block.content.push({ k: 'html', html: serializeClean(el) });
    this.scanBlockRefs(el.text, parent);
    return block;
  }

  extractFigCaption(el, parent) {
    const text = el.text;
    const refs = parseFigRefs(text);
    const keys = [...new Set(refs.map((r) => r.key))];
    const captionHtml = cleanInner(el);
    const block = this.addChild(parent, 'figure-placeholder', {
      title: keys.join(' · '),
      data: { figures: keys, caption: el.text.trim() },
    });
    block.captionHtml = captionHtml;
    for (const k of keys) {
      this.figCovered.add(k);
      const info = this.figNote(k, [], normContext(text, refs.find((r) => r.key === k)?.index));
      info.caption = el.text.trim();
      info.blockId = block.id;
    }
    return block;
  }
}

function nodeType(n) {
  return n.nodeType;
}
/* 引用处上下文（TK-155 / TK-91）：以图号引用在**原文**中的 index 为中心，前后各至多 60 字。
 * 调用点直接传原文（FIG_REF_RE 自身容「图 N-M」空白），不再经扫描前收紧，index 与窗口同一基准。
 *
 * ST-04（normContext 折算口径统一）：折算与开窗必须用同一规范化基准。用
 * `normText(text.slice(0, index)).length` 折算会因 normText 末尾 trim() 吃掉前缀尾部空白——
 * 引用前只要有空白（空格/制表/换行），折算位置就比真实位置小 1、窗口左移一格；NFC 也只作用于
 * 前缀本身。这里用与 normText 同口径但不 trim 的 foldText 推进前缀，并单独扣除整体 trim 掉的
 * 前导空白：前缀尾部空白保留，折算位置恒等于引用在 normText(text) 中的真实偏移。foldText 把
 * 任意空白运行折叠为单空格，CRLF / CR / LF / 制表 / 连续空格折算结果一致，窗口与行尾形态无关。 */
function foldText(s) {
  return s.normalize('NFC').replace(/\s+/g, ' ');
}
function normContext(text, index) {
  const t = normText(text);
  let at = 0;
  if (typeof index === 'number' && typeof text === 'string') {
    const i = Math.max(0, Math.min(text.length, index));
    const lead = text.length - text.trimStart().length;
    at = i <= lead ? 0 : Math.min(t.length, foldText(text.slice(lead, i)).length);
  }
  const start = Math.max(0, at - 60);
  return t.slice(start, Math.min(t.length, at + 60));
}

/* ── 主流程 ── */
const USAGE = 'node extract.mjs --source <原件.html> --out src/content [--lecture N]';

/* 值型参数校验（ST-33）：parseArgs 对 `--flag` 后无值（或后随另一个 --flag）记布尔 true。
 * CLI 层须在此明确报「缺少参数值」，不能把 true 流入 Number() 变成 1，或流入 path.join() 抛裸 TypeError。
 * 返回 undefined（未提供）或非空字符串（提供一个值）。 */
function readValueArg(args, key) {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`--${key} 缺少参数值。用法：${USAGE}`);
  if (!value.trim()) throw new Error(`--${key} 参数值为空。用法：${USAGE}`);
  return value;
}

/* --lecture：1–99 的正整数（不接受前导零/负数/小数/非数字）。现有内容讲次 1–15；
 * tests/build 夹具占用 90–97 两位号段，故上限取两位 99，三位及以上按越界拒绝（ST-33）。 */
const LECTURE_ARG_MAX = 99;

function parseLectureArg(raw) {
  const text = String(raw).trim();
  if (!/^[1-9][0-9]?$/.test(text) || Number(text) > LECTURE_ARG_MAX) {
    throw new Error(`--lecture 须为 1–${LECTURE_ARG_MAX} 的正整数，收到 ${JSON.stringify(raw)}`);
  }
  return Number(text);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourceFile = readValueArg(args, 'source');
  if (!sourceFile) {
    throw new Error('缺少 --source。用法：' + USAGE);
  }
  const outArg = readValueArg(args, 'out');
  const lectureArg = readValueArg(args, 'lecture');
  if (!fs.existsSync(sourceFile)) throw new Error('原件不存在：' + sourceFile);
  const outDir = outArg || path.join(ROOT, 'src/content');
  const html = fs.readFileSync(sourceFile, 'utf8');
  const doc = parse(html);
  const fileName = path.basename(sourceFile);
  const lectureNo = lectureArg === undefined ? lectureNoFromName(fileName) : parseLectureArg(lectureArg);
  if (!lectureNo) throw new Error('无法从文件名识别讲次：' + fileName);

  const chapters = readJson(path.join(ROOT, 'schema/chapters.json'));
  const chapter = chapters.chapters.find((c) => c.lectures.includes(lectureNo));

  const titleRaw = doc.querySelector('title')?.text.trim() || '';
  const title = stripLecturePrefix(titleRaw);
  const description = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';

  const ex = new Extractor(lectureNo);
  const mainEl = doc.querySelector('main');
  if (!mainEl) throw new Error('原件缺少 <main> 元素，无法抽取正文：' + fileName);

  // 预扫描图注，确定已有图注的图号
  for (const p of mainEl.querySelectorAll('p[style]')) {
    const st = p.getAttribute('style') || '';
    if (FIG_CAPTION_STYLE.test(st) && /font-size:\.8rem/.test(st)) {
      for (const r of parseFigRefs(p.text)) ex.figCovered.add(r.key);
    }
  }

  const solAnchors = {};
  for (const child of mainEl.childNodes) {
    if (nodeType(child) !== NodeType.ELEMENT_NODE) continue;
    const tag = (child.rawTagName || '').toLowerCase();
    if (tag === 'section' && child.classList.contains('card')) {
      const order = ex.blocks.filter((b) => b.parent === null).length;
      const block = ex.newBlock('card', {
        sourceAnchor: child.getAttribute('id'),
        parent: null,
        order,
        data: { num: child.getAttribute('data-num') || '' },
        extra: {},
      });
      ex.walkContainer(child, block, {
        captureSecLabel: true,
        captureTitle: true,
        solAnchors: child.getAttribute('id') === 'sol' ? solAnchors : null,
      });
    } else if (
      (tag === 'p' || tag === 'div') &&
      (child.classList.contains('signature') || child.text.trim().startsWith('整理自'))
    ) {
      /* 主级签名识别（不依赖 italic）：main 直接子级中 class 含 signature，
       * 或文本以「整理自」开头的 p/div。覆盖带/不带 italic 的居中 p（l3/l4/l5）
       * 与 main 级 div.signature。末卡内的 div.signature 不是 main 直接子级，
       * 已走卡片内容捕获，此处不会重复抽取。 */
      const block = ex.newBlock('signature', {
        parent: null,
        order: ex.blocks.filter((b) => b.parent === null).length,
        title: '签名',
      });
      block.content.push({ k: 'html', html: cleanInner(child) });
    }
  }

  // 习题 → 解答锚点关联
  for (const b of ex.blocks) {
    if (b.type === 'example' && b.label) {
      const m = b.label.match(/(\d+)\.(\d+)/);
      if (m && solAnchors[`${m[1]}.${m[2]}`]) {
        b.data = { ...(b.data || {}), solutionAnchor: solAnchors[`${m[1]}.${m[2]}`] };
      }
    }
  }

  // hero 与 toc（模板 chrome 数据）
  const heroEl = doc.querySelector('.hero');
  const h1 = heroEl?.querySelector('h1');
  let heroLabel = '',
    heroTitle = '';
  if (h1) {
    heroLabel = h1.childNodes
      .filter((n) => nodeType(n) === NodeType.TEXT_NODE)
      .map((n) => n.text)
      .join('')
      .trim();
    heroTitle = h1.querySelector('.accent')?.text.trim() || '';
  }
  const hero = {
    watermark: heroEl?.querySelector('.hero-watermark')?.text.trim() || String(lectureNo).padStart(2, '0'),
    eyebrow: heroEl?.querySelector('.eyebrow')?.text.trim() || '',
    label: heroLabel || `第${lectureNo}讲`,
    title: heroTitle || title,
    subtitle: sanitizeFragment(heroEl?.querySelector('.subtitle')?.innerHTML || ''),
    meta: (heroEl?.querySelectorAll('.hero-meta span') || []).map((s) => sanitizeFragment(s.innerHTML)),
  };
  const toc = (doc.querySelectorAll('.sidebar a, .sidebar .divider') || []).map((a) => {
    if (a.classList.contains('divider')) return { divider: true };
    return {
      href: safeHref(a.getAttribute('href')),
      cls: a.getAttribute('class') || '',
      html: sanitizeFragment(a.innerHTML),
    };
  });

  // 缺图清单
  const missing = [];
  for (const [key, info] of ex.figInfo) {
    missing.push({
      lecture: ex.key,
      figure: key,
      variants: [...info.variants].sort(),
      blockId: info.blockId,
      caption: info.caption,
      context: info.context,
      references: info.references,
    });
  }
  missing.sort((a, b) => {
    const pa = a.figure.match(/图(\d+)-(\d+)/),
      pb = b.figure.match(/图(\d+)-(\d+)/);
    return Number(pa[1]) - Number(pb[1]) || Number(pa[2]) - Number(pb[2]);
  });

  const content = {
    schemaVersion: SCHEMA_VERSION,
    lecture: {
      number: lectureNo,
      key: ex.key,
      title,
      chapterId: chapter ? chapter.id : null,
      sourceFile: fileName,
      outputFile: `第${lectureNo}讲_${safeFileTitle(title)}.html`,
      description,
    },
    hero,
    toc,
    blocks: ex.blocks,
    missingFigures: missing,
  };

  const destDir = path.join(outDir, ex.key);
  fs.mkdirSync(destDir, { recursive: true });
  /* 原子写（ST-33）：先写同目录临时文件再 rename，避免中断把既有 content.json 截成半写。 */
  atomicWrite(path.join(destDir, 'content.json'), JSON.stringify(content, null, 2) + '\n');
  console.log(
    JSON.stringify(
      {
        lecture: ex.key,
        blocks: ex.blocks.length,
        byType: ex.blocks.reduce((acc, b) => {
          acc[b.type] = (acc[b.type] || 0) + 1;
          return acc;
        }, {}),
        missingFigures: missing.length,
        out: path.join(destDir, 'content.json'),
      },
      null,
      2,
    ),
  );
}

/* 直接运行才执行主流程：被 import 时不读 argv、不写盘（TK-158）。
 * CLI 失败只印可操作信息，不抛裸堆栈。 */
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
