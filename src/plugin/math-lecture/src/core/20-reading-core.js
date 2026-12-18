/* 同名关系（TK-60）：本文件是面板闭包源片，与 src/template/runtime/reading-core.js（628 行，讲义
 * iframe 内 IIFE 参考实现，另有 2 份同哈希 vendor 镜像）是**同名独立实现、互不同步**——同一批行为
 * （阅读进度/明暗/目录跳转/答案折叠/回到顶部）的两种独立实现，代码零共享；长行零共享（改动前
 * >20 字符行 398/533，相同 0）。行为规格见 docs/motion.md；改动须 `npm run build:client`
 * （本片在 src/plugin/math-lecture/client.parts.json 的 parts[2]）。旧包
 * src/plugin/client/src/core/20-reading-core.js（756 行）是同名旧副本，同样不随本文件同步。 */
/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function legacyLSKey(key) {
  for (const prop of Object.keys(LS_LEGACY)) {
    if (LS[prop] === key) return LS_LEGACY[prop];
  }
  return null;
}
/* ── 工作区级 localStorage 作用域（多工作区，design §5.3）─────────────────────
 * 只有内容/讲次相关键随工作区隔离：lecture、docTabs、digestFilter、exampleFilter、wrongFilter、dir。
 * 映射 mlp.panel.<short> → mlp.panel.ws.<id>.<short>（id 是安全 slug，无需编码）；全局 UI 偏好
 * （pack/theme/sidebar/fullscreen/bars/level/tocExamples/sideView）保持原键。LS 14 键表本身不动。
 * 作用域为空（旧调用路径、全部 createPanelFixture 测试）时读写与历史逐字一致。
 * default 迁移回落：仅当作用域是 default 且 scoped 键不存在时读旧的无前缀键（含更早的连字符旧键）；
 * 命中后写只写 scoped 键，不双写。其他工作区无 scoped 值时回各 readLS 的默认值，互不串。 */
const LS_WORKSPACE_KEYS = [LS.lecture, LS.docTabs, LS.digestFilter, LS.exampleFilter, LS.wrongFilter, LS.dir];
const LS_WORKSPACE_PREFIX = 'mlp.panel.';
const LS_WORKSPACE_NS = 'mlp.panel.ws.';
let lsWorkspaceScope = '';
let lsWorkspaceInheritLegacy = false;

/* 外层 WorkspaceHost 在挂载内层面板前设置当前工作区；id 非安全 slug 时作用域置空。 */
function setWorkspaceLsScope(id, options) {
  const slug = typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : '';
  lsWorkspaceScope = slug;
  const optIn =
    options && Object.prototype.hasOwnProperty.call(options, 'inheritLegacy')
      ? !!options.inheritLegacy
      : slug === 'default';
  lsWorkspaceInheritLegacy = slug === 'default' && optIn;
}

/* 非内容键或作用域为空 → 原键；内容键且作用域非空 → 加工作区命名空间。 */
function workspaceLsKeyOf(key) {
  if (!lsWorkspaceScope || LS_WORKSPACE_KEYS.indexOf(key) < 0) return key;
  return LS_WORKSPACE_NS + lsWorkspaceScope + '.' + String(key).slice(LS_WORKSPACE_PREFIX.length);
}

/* 旧读路径：无作用域时的原键 + 更早的连字符旧键回退（LS_LEGACY）。 */
function readLegacyLSValue(key) {
  let v = localStorage.getItem(key);
  if (v == null) {
    const old = legacyLSKey(key);
    if (old) v = localStorage.getItem(old);
  }
  return v;
}
function readLS(key, fallback) {
  try {
    const scoped = workspaceLsKeyOf(key);
    if (scoped === key) {
      const v = readLegacyLSValue(key);
      return v == null ? fallback : v;
    }
    let v = localStorage.getItem(scoped);
    if (v == null && lsWorkspaceScope === 'default' && lsWorkspaceInheritLegacy) v = readLegacyLSValue(key);
    return v == null ? fallback : v;
  } catch {
    /* 存储不可用（隐私模式/配额）或取值异常：按缺省值继续 */ return fallback;
  }
}
function writeLS(key, value) {
  try {
    const scoped = workspaceLsKeyOf(key);
    localStorage.setItem(scoped, value);
    if (scoped === key) {
      const old = legacyLSKey(key);
      if (old && localStorage.getItem(old) != null) localStorage.removeItem(old);
    }
  } catch {
    /* 隐私模式读不到存储：按缺省值继续 */
  }
}
/* 已识别原始讲义但当前工作区索引为空：目录、识别视图与状态栏共用同一句可操作提示（§5.5）。 */
function emptyIndexUnbuiltText(n) {
  const count = Number(n) || 0;
  return lt('emptyIndexUnbuilt').replace('{n}', String(count));
}
/* 读上次的正文页签：坏值一律当没有，回落到自动打开一讲。
 * 「没有记录」与「记录是空表」要分开——空表是用户把页签全关掉后照实写下的
 * （写盘侧见页签写盘 effect），恢复时应当停在空封面，不该自己多开一讲并取一次正文。 */
function readSavedTabs() {
  const raw = readLS(LS.docTabs, '');
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.tabs)) return null;
    const tabs = data.tabs.filter((item) => item && (item.kind === 'digest' || (item.kind === 'lecture' && item.key)));
    const active = Number(data.active);
    return { active: Number.isInteger(active) ? active : 0, tabs };
  } catch {
    /* 页签记录损坏：当作没有记录，停在空封面 */ return null;
  }
}
/* 页签落盘的取值域（§4.3 集合页签不落盘）：只认 digest 与 lecture 两类。
 * 集合页签与 AI 结果面留在内存，刷新即清；写盘若把非 digest 一律当成 lecture，
 * 集合页签一开就被记成讲次页签，刷新后按讲次恢复出一个空页签。
 * 读侧 readSavedTabs 的白名单也恰好是这两值（讲次还要带 key 才恢复得出正文）。 */
function savableDocTabs(tabs) {
  return (Array.isArray(tabs) ? tabs : []).filter(
    (item) => item && (item.kind === 'digest' || item.kind === 'lecture'),
  );
}
/* bars 是唯一存 JSON 的键，坏值一律当全展开 */
function readBars() {
  const raw = readLS(LS.bars, '');
  if (!raw) return Object.assign({}, BARS_OPEN);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return Object.assign({}, BARS_OPEN);
    return {
      query: !!parsed.query,
      tabs: !!parsed.tabs,
      reader: !!parsed.reader,
      status: !!parsed.status,
    };
  } catch {
    /* 折叠标记损坏：按全展开继续 */
    return Object.assign({}, BARS_OPEN);
  }
}
/* 书签取位单点：posRef 记的是面板当前阅读块（进度上报维护），docPosRef 按页签各存一份。
 * 换页签时 posRef 可能还残留上一讲的块，所以 pos 的块不属于这一讲的 blocks 时改取 docPos；
 * 两处都取不到返回 null，调用方给「正文还没就绪」提示。入参与返回契约见
 * tests/client/tk003-close-doc-bookmark.test.mjs 文件头，__mlpTest 暴露给该用例。 */
function bookmarkDraftOf(input) {
  const args = input || {};
  const lectureKey = args.lectureKey || '';
  if (!lectureKey) return null;
  const blocks = args.blocks || [];
  const tocItems = args.tocItems || [];
  const bookmarkEntries = args.bookmarkEntries || args.bmEntries || [];
  const ownBlock = (pos) => !!pos && blocks.some((item) => item && item.id === pos.blockId);
  const first = blocks[0] || {};
  const picked =
    (ownBlock(args.pos) ? args.pos : null) || (ownBlock(args.docPos) ? args.docPos : null) || (first.id ? first : null);
  if (!picked) return null;
  const blockId = picked.blockId || first.id || '';
  if (!blockId) return null;
  const known = blocks.find((item) => item && item.id === blockId) || {};
  const anchor = picked.anchor || known.anchor || first.anchor || '';
  const tocHit = tocItems.find((item) => item && item.anchor === (known.anchor || anchor)) || null;
  const existing =
    bookmarkEntries.find((entry) => entry && entry.lecture === lectureKey && entry.blockId === blockId) || null;
  return {
    id: existing ? existing.id : '',
    lecture: lectureKey,
    blockId,
    anchor: known.anchor || anchor || blockId,
    title: known.label || (tocHit && tocHit.plain) || anchor || blockId,
    note: existing && existing.note ? existing.note : '',
  };
}
function cn() {
  return Array.prototype.slice.call(arguments).filter(Boolean).join(' ');
}
function nowIso() {
  return new Date().toISOString();
}
/* 难度枚举 → 中文：client 受控镜像只此一张，既有消费名收作同一对象的别名。 */
const DIFFICULTY_LABEL = { easy: '基础', medium: '中等', hard: '较难' };
const DIFF_LABEL = DIFFICULTY_LABEL;
/* 难度白名单镜像 src/shared/constants.mjs DIFFICULTY：client bundle 经宿主种子
 * 模块表加载、不能直引共享 Node ESM，字面量与共享源一致性由 tests/client 断言兜底。 */
const DIFFICULTY = ['easy', 'medium', 'hard'];
function isDifficulty(value) {
  return DIFFICULTY.indexOf(value) >= 0;
}
/* 错误文案归一化镜像 src/shared/errors.mjs errText：Error 取 message，裸值直接
 * String，null/undefined 统一回落空串（EX-3），不再二次抛 TypeError。 */
function errText(err) {
  if (err == null) return '';
  if (err && err.message !== undefined) return String(err.message);
  return String(err);
}
/* 版本冲突错误码（与 host 侧 math-lecture/revision-conflict 对齐，TK-19/80）。 */
const REVISION_CONFLICT_CODE = 'math-lecture/revision-conflict';
/* 讲次标签单点：入参可以是讲次对象，也可以是讲次键（页签记录、筛选值、历史
 * 数据里存的是键）。对象取 number 写「第N讲」，无编号给空串；键查最近一次拿到的讲次表，
 * 查不到就原样回键（历史数据可能用别的键）。表由面板在 listLectures 回包时 updateLectureIndex
 * 更新一次，列表里的各子组件因此不必各传一份讲次表或各写一份转换。 */
let lectureIndex = [];
function updateLectureIndex(list) {
  lectureIndex = Array.isArray(list) ? list : [];
}
function lectureLabelOf(source) {
  if (typeof source === 'string') {
    const hit = lectureIndex.find((item) => item && item.key === source);
    return hit ? lectureLabelOf(hit) : String(source || '');
  }
  return source && source.number != null && source.number !== '' ? '第' + source.number + '讲' : '';
}
/* 列表里的时间：MM-DD HH:mm，够看出先后，也不占宽度 */
function shortTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 16);
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
/* 复习排期的剩余天数：今天及以前都算到期，其余写还有几天 */
function dueLabel(iso) {
  if (!iso) return '未排期';
  const ts = new Date(iso).getTime();
  if (isNaN(ts)) return '未排期';
  const days = Math.round((ts - Date.now()) / 86400000);
  return days <= 0 ? '今天到期' : days + ' 天后';
}
/* 汇总取数的耗时留痕：一片 8 MiB，慢在哪一段要能从控制台看出来 */
function logDigest(msg) {
  try {
    if (typeof console !== 'undefined' && console.info) console.info('[mlp-digest] ' + msg);
  } catch {
    /* 没有控制台：留痕静默跳过 */
  }
}

/* ── 汇总页：筛选常量与 srcdoc 注入 ── */
const DIGEST_SCOPE = [
  { id: 'all', label: '全部题目' },
  { id: 'wrongbook', label: '只看错题' },
];
const DIGEST_DIFFICULTY = [
  { id: '', label: '全部难度' },
  ...DIFFICULTY.map((id) => ({ id, label: DIFFICULTY_LABEL[id] })),
];
const DIGEST_FILTER_EMPTY = { lecture: '', difficulty: '', scope: 'all' };

/* 主题档归一：仅 dark/light 合法；空串/非法值先回退已存偏好，再回落默认 light，
 * 不把空串直接压成 light 覆盖正文引导脚本结果。
 * 已存偏好也缺失时读宿主暗色标记 body[data-ds-dark-theme]（DSH 暗色开关）作初值，
 * 暗色宿主首开面板即跟随，不必手动点一次明暗钮；无宿主文档（Node 测试）时回落 light。 */
function resolveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  const saved = readLS(LS.theme, '');
  if (saved === 'dark' || saved === 'light') return saved;
  if (
    typeof document !== 'undefined' &&
    document.body &&
    typeof document.body.hasAttribute === 'function' &&
    document.body.hasAttribute('data-ds-dark-theme')
  )
    return 'dark';
  return 'light';
}

/* 根节点风格/明暗序列化单点：包 id 与主题档归一，供 DOM 写入与 HTML 注入脚本共用 */
function rootThemeState(pack, theme) {
  const packId = pack === 'host' ? 'host' : 'lecture-paper';
  const themeId = resolveTheme(theme);
  return { packId, themeId, dark: themeId === 'dark' };
}

/* 宿主令牌清单从 reading-core 的占位镜像投影；面板在宿主文档取计算值，只通过桥发送给 iframe。 */
const HOST_TOKEN_NAMES = /*__MLP_HOST_TOKEN_NAMES__*/ [];
function readHostTokens() {
  if (typeof document === 'undefined' || !document.documentElement || typeof getComputedStyle !== 'function') return {};
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  HOST_TOKEN_NAMES.forEach((name) => {
    const v = cs && typeof cs.getPropertyValue === 'function' ? cs.getPropertyValue(name) : '';
    if (v && v.trim()) out[name] = v.trim();
  });
  return out;
}
function syncFrameHostTokens(bridge) {
  if (!bridge || typeof bridge.send !== 'function') return false;
  bridge.send('host-tokens', { tokens: readHostTokens() });
  return true;
}

/* 滚动恢复接缝仍保留同名纯函数（__mlpTest 只增不减）：入参改桥，经 frame.scroll 发送。 */
function restoreDigestScroll(bridge, ratio) {
  const value = Number(ratio);
  if (!bridge || typeof bridge.request !== 'function' || !(value > 0)) return Promise.resolve(false);
  return bridge
    .request('frame', { action: 'scroll', scrollRatio: value }, 1200)
    .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
    .catch(() => false);
}

/* 根属性明暗写入单源镜像（TK-60 / E15 子集）：与 src/shared/constants.mjs ROOT_THEME_WRITER 逐字一致。
 * client 闭包无构建注入面，留这份镜像供汇总首帧封条脚本共用（封条直接拼 writeRootTheme.toString()，
 * 两条路同一份代码），一致性由 tests/styles g5 门禁锁相等。须保持单行紧凑形状，toString() 才与共享常量逐字相等。 */
// prettier-ignore
const writeRootTheme = function(r,d){r.setAttribute("data-mlp-theme",d?"dark":"light");r.setAttribute("data-theme",d?"dark":"light");if(d){r.setAttribute("data-ds-dark-theme","");}else{r.removeAttribute("data-ds-dark-theme");}};

/* 桥脚本由构建期投影进 client，供正文与汇总容器共用。 */
const MLP_BRIDGE_SCRIPT = /*__MLP_BRIDGE_SCRIPT__*/ '';
const EMBED_ROOT_TAG = /<html\b([^>]*)>/i;
const EMBED_BODY_TAG = /<body\b([^>]*)>/i;
/* 汇总 srcdoc 的注入合成：一遍整串拼接做完三件事——<html> 上写嵌入标记与当前风格/明暗；
 * </head> 前插隐藏样式（与 readerDocument 同一段）；同位置压首帧主题封条（文档自带的主题
 * 引导脚本会改写这三个属性，紧跟一段同值脚本才不会先闪系统色）。两个注入点都不必扫全篇
 * （<html> 在开头、</head> 在 head 末尾），两枚印记都在时只改写根属性，重复调用结果逐字相同。 */
function digestDocument(html, pack, theme) {
  let src = String(html || '');
  if (!src) return src;
  /* UX9-P0：碎片（既无 <html> 也无 <body>，如分片断流后留下的首屏片段）不许直接进 iframe——
   * 片段没有文档骨架，iframe 会整页留白。先包成完整文档再做注入，保证正文区一定有骨架可挂。 */
  if (!EMBED_ROOT_TAG.test(src) && !EMBED_BODY_TAG.test(src)) {
    src = '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"></head><body>' + src + '</body></html>';
  }
  const { packId, themeId, dark } = rootThemeState(pack, theme);
  /* 两处注入都落在 head 里：印记判重只看 head 这一段（几百 KB 的切片），不扫全篇 */
  const headEnd = src.indexOf('</head>');
  const headText = headEnd === -1 ? src : src.slice(0, headEnd);
  /* 判重要带上 ="1"：data-mlp-embed 是 data-mlp-embedded 的前缀，裸前缀会误判 */
  const inject =
    (headText.indexOf('data-mlp-embed="1"') === -1 ? EMBED_CSS : '') +
    (headText.indexOf('data-mlp-digest="1"') === -1
      ? '<script data-mlp-digest="1">(function(){var r=document.documentElement;' +
        'r.setAttribute("data-mlp-pack","' +
        packId +
        '");' +
        '(' +
        writeRootTheme.toString() +
        ')(r,' +
        dark +
        ');' +
        '})();</script>'
      : '');
  /* 注入点：有 </head> 就插在它前面；没有（碎片文档）就退到 <body …> 之后，与 readerDocument 同序 */
  let injectAt = -1;
  if (inject) {
    if (headEnd !== -1) injectAt = headEnd;
    else {
      const bodyTag = src.match(EMBED_BODY_TAG);
      if (bodyTag) injectAt = bodyTag.index + bodyTag[0].length;
    }
  }
  const rootTag = src.match(EMBED_ROOT_TAG);
  const pieces = [];
  let cursor = 0;
  if (rootTag) {
    /* 根属性重写：先剥掉旧的面板风格/明暗再按当前值写一份，重复调用逐字相同 */
    const cleaned = String(rootTag[1] || '')
      .replace(/\sdata-mlp-pack\s*=\s*"[^"]*"/gi, '')
      .replace(/\sdata-mlp-theme\s*=\s*"[^"]*"/gi, '');
    const embed = cleaned.indexOf('data-mlp-embedded="1"') === -1 ? ' data-mlp-embedded="1"' : '';
    pieces.push(
      src.slice(0, rootTag.index),
      '<html' + cleaned + embed + ' data-mlp-pack="' + packId + '" data-mlp-theme="' + themeId + '">',
    );
    cursor = rootTag.index + rootTag[0].length;
  }
  if (injectAt >= cursor) {
    pieces.push(src.slice(cursor, injectAt), inject);
    cursor = injectAt;
  }
  /* 汇总也加载同一桥脚本：分片追加、题目回跳、主题/令牌与滚动恢复都经消息完成。 */
  const bridgeInject =
    src.indexOf('data-mlp-digest-bridge="1"') === -1
      ? '<script data-mlp-digest-bridge="1">window.__MLP__={lectureNumber:1,title:"题目汇总",blocks:[],digest:1};' +
        MLP_BRIDGE_SCRIPT +
        '</script>'
      : '';
  const bodyEnd = src.indexOf('</body>');
  if (bridgeInject) {
    if (bodyEnd < cursor) {
      pieces.push(src.slice(cursor), bridgeInject);
      return pieces.join('');
    }
    pieces.push(src.slice(cursor, bodyEnd), bridgeInject);
    cursor = bodyEnd;
  }
  pieces.push(src.slice(cursor));
  return pieces.join('');
}

/* 汇总文档的规模预算（TK-30 / D9-#2，裁决 D9 契约）：把字节数折算成 DOM 节点数与页数，
 * 供汇总层判「要不要分页 / 虚拟滚动」。估算口径按本仓库实测校准：全量汇总 15,439,951 B
 * 对 338,480 个 DOM 节点，约 45.6 B/节点；题块另有固定骨架（article / 题号 / 难度 / 题干 /
 * 答案折叠），所以题目数给节点下限，避免「题多字少」的筛选被字节估算低估。 */
const DIGEST_BYTES_PER_NODE = 45.6;
const DIGEST_NODES_PER_ITEM = 18;
/* 单页节点预算 5 万：实测 338k 节点的直开 DCL 933–1356 ms，切页后每页约 1/7 的解析量 */
const DIGEST_NODE_BUDGET = 50000;
function digestScaleBudget(input) {
  const bytes = Math.max(0, Number(input && input.bytes) || 0);
  const items = Math.max(0, Number(input && input.items) || 0);
  const estNodes = Math.max(Math.round(bytes / DIGEST_BYTES_PER_NODE), Math.round(items * DIGEST_NODES_PER_ITEM));
  const pages = Math.max(1, Math.ceil(estNodes / DIGEST_NODE_BUDGET));
  return {
    bytes,
    estNodes,
    nodeBudget: DIGEST_NODE_BUDGET,
    overBudget: estNodes > DIGEST_NODE_BUDGET,
    pages,
  };
}

/* UX9-B4：目录/计数从标记串扫描，不再 DOMParser 整篇 HTML。
 * 先前的流程在首屏后、拼完后各用 DOMParser 解析一遍 14.7 MiB 字符串；
 * 这里只走正则取 section/article 上的元数据（id/讲次/块 id/锚点/标题），不进题干正文。
 * 纯函数、无全局依赖，Node 测试可直接调。 */
function stripMarkupText(raw) {
  return String(raw || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function digestTocFromMarkup(html) {
  const src = String(html || '');
  if (!src) return [];
  const groups = [];
  const sectionRe = /<section\b[^>]*class="[^"]*mlp-digest-lecture[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
  let sectionMatch;
  while ((sectionMatch = sectionRe.exec(src)) != null) {
    const tag = sectionMatch[0].slice(0, sectionMatch[0].length - sectionMatch[1].length - '</section>'.length);
    const body = sectionMatch[1];
    const id = (tag.match(/id="([^"]+)"/) || [])[1] || '';
    const lecture = (tag.match(/data-lecture="([^"]+)"/) || [])[1] || '';
    const h2 = body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    const title = h2 ? stripMarkupText(h2[1]) : lecture;
    const items = [];
    const articleRe = /<article\b[^>]*class="[^"]*mlp-digest-item[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
    let articleMatch;
    while ((articleMatch = articleRe.exec(body)) != null) {
      const atag = articleMatch[0].slice(0, articleMatch[0].length - articleMatch[1].length - '</article>'.length);
      const abody = articleMatch[1];
      const artId = (atag.match(/id="([^"]+)"/) || [])[1] || '';
      const blockId = (atag.match(/data-block="([^"]+)"/) || [])[1] || '';
      const anchorRaw = (atag.match(/data-anchor="([^"]+)"/) || [])[1] || '';
      const titleM = abody.match(/<span\b[^>]*class="[^"]*mlp-ex-title[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      items.push({
        id: artId,
        blockId,
        anchor: anchorRaw || '#' + blockId,
        label: titleM ? stripMarkupText(titleM[1]) : artId,
        lecture,
      });
    }
    groups.push({ id, lecture, title: title || lecture, items });
  }
  return groups;
}

/* ── 汇总按讲次分页（TK-14 / TK-39）：整篇取回后按讲次边界 + 节点预算切片，每页一个 srcdoc ──
 * 节点数按 section 内元素起标签数实测累加（不按字节估算、不写死页数）；单讲自身超预算时独占
 * 一页并计入 oversize，保证「每页节点 ≤ 预算」只在单讲不可再分时才放宽。
 * 不新增 host RPC、不做虚拟滚动、不复用 frame.append/reinitDigestReading（那条路曾致第 9~15 讲
 * 永久缺失，见上方 399 行注释与 TK-17）。目录跨页跳转由面板侧换页 + 等目标页 ready 完成。 */
const DIGEST_SECTION_RE = /<section\b[^>]*class="[^"]*mlp-digest-lecture[^"]*"[^>]*>[\s\S]*?<\/section>/gi;
const DIGEST_TAG_RE = /<[a-zA-Z][\w:-]*(?:\s[^<>]*)?\/?>/g;
function digestNodeCountOf(html) {
  const found = String(html || '').match(DIGEST_TAG_RE);
  return found ? found.length : 0;
}

/* 返回 { budget, totalNodes, lectures, head, tail, pages[], index{id→页序号}, oversize }。
 * head/tail 是首节之前与末节之后的文档骨架（head 里含统计条），每页由 head + 节区间 + tail 组成；
 * pages[i] = { index, page, lectures[], ids[], nodes, articles, from, to }，from/to 为整篇字符区间。 */
function digestLecturePages(html, budget) {
  const src = String(html || '');
  const nodeBudget = Number(budget) > 0 ? Number(budget) : DIGEST_NODE_BUDGET;
  const plan = {
    budget: nodeBudget,
    totalNodes: digestNodeCountOf(src),
    lectures: 0,
    head: '',
    tail: '',
    pages: [],
    index: {},
    oversize: 0,
  };
  const sections = [];
  DIGEST_SECTION_RE.lastIndex = 0;
  let match;
  while ((match = DIGEST_SECTION_RE.exec(src)) != null) {
    const sectionHtml = match[0];
    const lectureMatch = sectionHtml.match(/data-lecture="([^"]+)"/);
    const idMatch = sectionHtml.match(/id="([^"]+)"/);
    sections.push({
      lecture: lectureMatch ? lectureMatch[1] : '',
      id: idMatch ? idMatch[1] : '',
      start: match.index,
      end: match.index + sectionHtml.length,
      nodes: digestNodeCountOf(sectionHtml),
      articles: (sectionHtml.match(/<article\b/g) || []).length,
    });
  }
  plan.lectures = sections.length;
  if (!sections.length) {
    /* 无讲次 section 的文档（空汇总/片段）整篇一页，head 直接装全文。 */
    plan.head = src;
    plan.pages.push({
      index: 0,
      page: 1,
      lectures: [],
      ids: [],
      nodes: plan.totalNodes,
      articles: 0,
      from: src.length,
      to: src.length,
    });
    return plan;
  }
  plan.head = src.slice(0, sections[0].start);
  plan.tail = src.slice(sections[sections.length - 1].end);
  let current = null;
  for (const section of sections) {
    /* 讲次边界是不可再分的切点：当前页已有讲次且再加这讲会超预算就换页。
     * 单讲自身超预算时它会独占一页（current.lectures 为空时的首个并入），不再跨讲混排。 */
    if (!current || (current.lectures.length && current.nodes + section.nodes > nodeBudget)) {
      current = {
        index: plan.pages.length,
        page: plan.pages.length + 1,
        lectures: [],
        ids: [],
        nodes: 0,
        articles: 0,
        from: section.start,
        to: section.end,
      };
      plan.pages.push(current);
    }
    if (section.id) current.ids.push(section.id);
    current.lectures.push(section.lecture);
    current.nodes += section.nodes;
    current.articles += section.articles;
    current.to = section.end;
  }
  for (const page of plan.pages) {
    const body = src.slice(page.from, page.to);
    const idRe = /\bid="([^"]+)"/g;
    let idMatch;
    while ((idMatch = idRe.exec(body)) != null) {
      page.ids.push(idMatch[1]);
      plan.index[idMatch[1]] = page.index;
    }
    if (page.nodes > nodeBudget) plan.oversize += 1;
  }
  return plan;
}

/* 从整篇 HTML 取第 index 页的文档：head + [from,to) 节区间 + tail。页序号越界时回退整篇，
 * 让「分页计划缺失/损坏」退化为旧行为而不是空白页。 */
function digestPageHtml(plan, html, index) {
  const src = String(html || '');
  const pages = plan && Array.isArray(plan.pages) ? plan.pages : [];
  const page = pages[index];
  if (!page) return src;
  if (!page.lectures.length) return plan.head + plan.tail;
  return plan.head + src.slice(page.from, page.to) + plan.tail;
}

/* 汇总文档的上屏方式：整篇一次写进 srcdoc（见 panel/110-digest-state.js 的 loadDigest）。
 * 分片只是取数方式，取完即拼成整篇，帧里只解析一遍；不保留「首屏片段」「续片切片/追加」
 * 这三件（它们只用于增量上屏，会形成两套真相——第 9~15 讲永久缺失就是追加路的产物）。 */
/* eslint-disable-next-line no-unused-vars -- 保留给「同源可就地改 DOM 时再重绑」的场景与测试接缝（只增不减）；
 * 整篇写 srcdoc 的上屏路径不需要它，帧自己会跑一遍阅读脚本。 */
function reinitDigestReading(bridge) {
  /* frame.refresh 仍是桥的既有能力（阅读核心暴露幂等 rebind），整篇重写 srcdoc 之后并不需要它；
   * 保留这个入口给「同源可读、就地改动 DOM」的场景，避免以后又去直读 iframe 文档。 */
  if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
  return bridge
    .request('frame', { action: 'refresh' }, 6000)
    .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
    .catch(() => false);
}

/* 汇总侧栏目录不在这里：目录由 digestTocFromMarkup 扫拼好的整篇 HTML 得到（纯字符串正则，
 * 不建 DOMParser、不解析 15 MB 文档），不直读 iframe DOM。 */

/* 集合页签的侧栏目录：host 的 renderCollection 回一份 toc（§2.4），一行一讲、组内一行一题，
 * 行 id 就是文档内锚点 digest-<lecture>-<blockId>，与正文 section/article 的 id 同源。
 * 汇总页那面要从 html 里解析出同一层结构，集合这面直接读 toc，不重复解析一遍文档。 */
function collectionTocGroupsOf(toc) {
  return (Array.isArray(toc) ? toc : [])
    .filter((group) => group && group.lecture)
    .map((group) => ({
      id: String(group.lecture),
      title:
        (group.lectureNumber != null && group.lectureNumber !== '' ? '第' + group.lectureNumber + '讲 ' : '') +
        (group.lectureTitle || group.lecture || ''),
      items: (Array.isArray(group.items) ? group.items : [])
        .filter((item) => item && item.id)
        .map((item) => ({ id: String(item.id), label: item.label || item.blockId || String(item.id) })),
    }));
}

/* 侧栏三处筛选（汇总 / 例题 / 错题）：都存一个 JSON 键，坏值一律当「全部」。
 * 三类筛选共用这一条读路径 + 下面那个写路径 hook，新增一类筛选不必再猜照哪份抄。 */
function readJsonFilter(key, fallback, normalize) {
  const raw = readLS(key, '');
  if (!raw) return Object.assign({}, fallback);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return Object.assign({}, fallback);
    return normalize(parsed);
  } catch {
    /* 存下来的筛选取值损坏：按缺省筛选继续 */
    return Object.assign({}, fallback);
  }
}

/* 筛选的写路径。patch 合并后落盘同一个键，返回 [value, update]，
 * 与 readJsonFilter 成对——读归一、写合并，三处筛选一模一样。 */
function usePersistedFilter(lsKey, fallback, normalize) {
  const [value, setValue] = useState(() => readJsonFilter(lsKey, fallback, normalize));
  const update = useCallback(
    (patch) => {
      setValue((prev) => {
        const next = Object.assign({}, prev, patch);
        writeLS(lsKey, JSON.stringify(next));
        return next;
      });
    },
    [lsKey],
  );
  return [value, update];
}

const EXAMPLE_FILTER_EMPTY = { lecture: '', difficulty: '' };
const WRONGBOOK_FILTER_EMPTY = { lecture: '', difficulty: '', mastered: '' };

function normalizeExampleFilter(parsed) {
  return {
    lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
    difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
  };
}

function normalizeWrongbookFilter(parsed) {
  return {
    lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
    difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
    mastered: ['yes', 'no'].indexOf(parsed.mastered) >= 0 ? parsed.mastered : '',
  };
}

function normalizeDigestFilter(parsed) {
  return {
    lecture: typeof parsed.lecture === 'string' ? parsed.lecture : '',
    difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : '',
    scope: parsed.scope === 'wrongbook' ? 'wrongbook' : 'all',
  };
}
/* 三类筛选的读入口就是 readJsonFilter（由 usePersistedFilter 调用），不再各留一个
 * readXxxFilterLs 包装：留着没人调用的包装属死代码，lint 门禁也会记成新增警告。 */

/* 复习排期：stage 越大间隔越长；答错回到 0 并记一次遗忘 */
function scheduleNext(review, correct) {
  const base = review && typeof review === 'object' ? review : {};
  const stage = Math.max(0, Number(base.stage) || 0);
  const lapses = Math.max(0, Number(base.lapses) || 0);
  const nextStage = correct ? Math.min(REVIEW_DAYS.length - 1, stage + 1) : 0;
  const days = REVIEW_DAYS[correct ? nextStage : 0] || 1;
  return {
    stage: nextStage,
    dueAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
    lastReviewedAt: nowIso(),
    lapses: correct ? lapses : lapses + 1,
  };
}

/* 掌握态转移：答错清零 mastered 并回退排期；答对推进 stage，到末级置位 mastered。 */
function gradeEntry(entry, correct) {
  const review = scheduleNext(entry && entry.review, correct);
  const prevMastered = !!(entry && entry.mastered);
  const mastered = correct ? (review.stage >= REVIEW_DAYS.length - 1 ? true : prevMastered) : false;
  return { review, mastered };
}

/* 撤销恢复条目白名单（与 host store.mjs `_validateEntry` 允许字段对齐）：
 * 恢复写回前剥离状态对象可能携带的额外键，避免 host 条目校验拒绝导致撤销静默失效。 */
const RESTORE_ALLOWED = {
  bookmarks: ['id', 'lecture', 'blockId', 'anchor', 'title', 'note', 'createdAt'],
  marks: ['id', 'lecture', 'blockId', 'quote', 'prefix', 'suffix', 'color', 'note', 'createdAt'],
};
function normalizeRestoredEntry(kind, entry) {
  if (!entry || typeof entry !== 'object') return null;
  const sidecarKind = kind === 'mark' ? 'marks' : 'bookmarks';
  const allowed = RESTORE_ALLOWED[sidecarKind] || [];
  const out = {};
  for (const key of allowed) if (entry[key] !== undefined) out[key] = entry[key];
  return out.id ? out : null;
}

/* ── D-27 / S-28：识别目录单一来源与归因 ─────────────────────────────────────
 * 有效来源优先级：非空 LS 覆盖值（source='ls'）→ host config 的 lectureSourceDir（'config'）
 * → 两者皆空（'none'）。面板挂载/重新识别都产出同形报告（保留 host 字段并附 source/effectiveDir），
 * 状态栏、识别视图、错误 toast 只读这一份，不再用输入框里的值替 host 的 config 报告背锅。 */
function recognitionConfigSourceOf(report) {
  if (!report || typeof report !== 'object') return 'none';
  const hasDir = typeof report.dir === 'string' && report.dir.trim() !== '';
  const hasLectures = Array.isArray(report.lectures) && report.lectures.length > 0;
  if (hasDir || hasLectures || !report.error) return 'config';
  return 'none';
}

function recognitionWithSource(report, source, effectiveDir) {
  const base =
    report && typeof report === 'object'
      ? Object.assign({}, report)
      : { lectures: [], ignored: [], chapters: [], error: 'unavailable' };
  if (!Array.isArray(base.lectures)) base.lectures = [];
  if (!Array.isArray(base.ignored)) base.ignored = [];
  if (!Array.isArray(base.chapters)) base.chapters = [];
  base.source = source === 'ls' || source === 'config' ? source : 'none';
  const dir =
    typeof effectiveDir === 'string' && effectiveDir !== ''
      ? effectiveDir
      : typeof base.dir === 'string'
        ? base.dir
        : '';
  base.effectiveDir = dir;
  return base;
}

function recognitionErrorLabelOf(error) {
  if (error === 'directory-not-found') return '不存在或路径无效';
  if (error === 'unreadable') return '无法读取';
  return String(error || '识别失败');
}

function recognitionStatusOf(report) {
  if (!report) return '';
  if (!report.error) return '已识别 ' + ((report.lectures || []).length || 0) + ' 讲';
  if (report.source === 'none') return '未配置识别目录';
  const label = recognitionErrorLabelOf(report.error);
  return report.source === 'ls' ? '识别失败（指定目录' + label + '）' : '识别失败（配置目录' + label + '）';
}

function recognitionFailureToastOf(report, fallbackDir) {
  const r = report || {};
  if (r.source === 'none') {
    return '识别失败：尚未配置识别目录（请在上方「讲义原始文件夹」填写目录后点「识别」）';
  }
  const label = recognitionErrorLabelOf(r.error);
  const dir = r.effectiveDir || r.dir || String(fallbackDir || '');
  if (r.source === 'ls') return '识别失败：指定的目录' + label + (dir ? '（' + dir + '）' : '');
  return '识别失败：配置的识别目录' + label + (dir ? '（' + dir + '）' : '');
}

/* 取数序号守卫：自增序号，仅最新序号的响应允许落渲染。 */
function createSeqGuard() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    isLatest(seq) {
      return seq === current;
    },
  };
}

/* 汇总缓存字节预算：默认 32 MiB，与 host 侧 TK-25 口径统一（CONVENTIONS §5）。 */
const DIGEST_CACHE_BUDGET = 32 * 1024 * 1024;

/* UTF-8 字节长度：浏览器有 TextEncoder 直接用；否则按码点区间回退估算。 */
function utf8ByteLength(str) {
  const text = String(str == null ? '' : str);
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  return bytes;
}

function digestEntryBytes(entry) {
  /* 驻留记账直用 host 声明的 totalBytes（host 侧按 Buffer.byteLength 逐段累加，
   * 与本地组装 HTML 的 UTF-8 长度同口径）。对整份 HTML 再做一次 TextEncoder 会让
   * 15.4 MiB 的汇总为记账分配等量 Uint8Array 并整串遍历，与重建叠加在同一次交互里。
   * totalBytes 缺失（旧条目/桩回包）才回退本地编码，html 也没有才用声明 bytes。 */
  const total = Number(entry && entry.totalBytes);
  if (total > 0) return total;
  if (entry && entry.html) return utf8ByteLength(entry.html);
  return Number(entry && entry.bytes) > 0 ? Number(entry.bytes) : 0;
}

/* 超预算淘汰：按 FIFO 从最旧条目开始踢出，直到驻留总体积回到预算内；
 * 命中刷新由调用方 delete+set 把条目挪到队尾（LRU）。 */
function evictDigestCache(cache, budget) {
  let total = 0;
  const sizes = new Map();
  for (const [key, entry] of cache) {
    const size = digestEntryBytes(entry);
    sizes.set(key, size);
    total += size;
  }
  while (total > budget && cache.size > 0) {
    const oldest = cache.keys().next().value;
    total -= sizes.get(oldest) || 0;
    cache.delete(oldest);
    sizes.delete(oldest);
  }
  return total;
}

/* 汇总筛选（三类筛选之一）不再单独走一条读路径：读经 readJsonFilter、写经 usePersistedFilter，
 * 归一逻辑见上面的 normalizeDigestFilter。 */

/* 内容指纹：长度 + 首尾片段，用于判断缓存条目是否对应同一份正文，
 * 正文未变就不重复 DOMParser 全量重抽。TK-92 起也用来给 KaTeX 样式做共用键。 */
function tocFingerprint(html) {
  const text = String(html || '');
  return text.length + ':' + text.slice(0, 64) + ':' + text.slice(-64);
}

/* 面板目录只用到 KaTeX 的字形度量与少量符号，字体由正文 iframe 自己解码。
 * 面板注入的这一份把 @font-face 整块剔除（woff2 data URI 占该样式约九成体积），
 * 15 讲再按指纹共用同一份字符串，不再各存一份、也不让面板文档多解析一份字体。
 * @font-face 块内无嵌套大括号，[^}]* 即可整块匹配。 */
function katexPanelCss(css) {
  return String(css || '').replace(/@font-face\s*\{[^}]*\}/g, '');
}

/* 讲内目录的稳定结构标记：chrome 模板固定输出 <aside class="mlp-sidebar" aria-label="目录">，
 * 归一化前的旧模板用 <nav class="sidebar">。按开标签定位、同名标签配平找闭标签，切出的片段只有
 * 目录那几千字符（l1 实测 5549 / 3,927,982 字符，占 0.141%），正文再大也不进解析器。 */
const TOC_ASIDE_OPEN = /<(aside|nav|div|section)\b[^>]*\bclass\s*=\s*"[^"]*\b(?:mlp-sidebar|sidebar)\b[^"]*"[^>]*>/i;

function tocFragment(html) {
  const open = TOC_ASIDE_OPEN.exec(html);
  if (!open) return '';
  const start = open.index;
  const walk = new RegExp('<(/?)' + open[1].toLowerCase() + '\\b', 'gi');
  walk.lastIndex = start + open[0].length;
  let depth = 1;
  let hit;
  while ((hit = walk.exec(html))) {
    depth += hit[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, html.indexOf('>', hit.index) + 1);
  }
  /* 缺闭标签时交给解析器在文档末尾自己补闭合，与整篇解析时的落点一致 */
  return html.slice(start);
}

/* KaTeX 样式块在 head 里、目录片段之外：按原文定位取回，不为此解析整篇文档。
 * <style> 是原始文本元素，切片与 DOM 的 textContent 逐字相同。 */
function katexStyleText(html) {
  const walk = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let css = '';
  let hit;
  while ((hit = walk.exec(html))) {
    const text = hit[1];
    /* KaTeX 那一块自带 @font-face；风格包那一块没有，跳过可以少注入一百多 KB */
    if (text.indexOf('.katex') !== -1 && text.indexOf('@font-face') !== -1) css += text + '\n';
  }
  return css;
}

/* 从单文件 HTML 里抽讲内目录：.mlp-sidebar 的条目 + 一份 KaTeX 样式。
 * 面板内嵌后正文自己的目录被隐藏，这一份搬进侧栏，标签与没被隐藏时逐字一致
 * （公式已是构建期预渲染好的 KaTeX HTML，不必自己解析 $…$）。
 * 解析只吃切出来的目录片段，条目构造与净化落点与整篇解析时同一套。 */
function extractToc(html) {
  const empty = { items: [], katexCss: '' };
  try {
    const src = String(html || '');
    const fragment = tocFragment(src);
    if (!fragment) return empty;
    const doc = new DOMParser().parseFromString(fragment, 'text/html');
    const aside = doc.querySelector('.mlp-sidebar, .sidebar');
    if (!aside) return empty;
    const items = [];
    aside.querySelectorAll('a[href^="#"]').forEach((a) => {
      const anchor = (a.getAttribute('href') || '').replace(/^#/, '');
      if (!anchor) return;
      const cls = a.getAttribute('class') || '';
      const clone = a.cloneNode(true);
      const badgeNode = clone.querySelector('.mlp-ch-no');
      const badge = badgeNode ? String(badgeNode.textContent || '').trim() : '';
      if (badgeNode) badgeNode.parentNode.removeChild(badgeNode);
      /* 目录不排自动序号：数字徽标（0/1/2…）与行首的「1. 」「2、」一并拆掉，
       * 只留 考/导/引/精/例 这类图标徽标；「例 1.1」的题号不是序号，不动 */
      const stripNo = (text) =>
        String(text || '')
          .replace(/^\s*\d{1,2}[.、．](?!\d)\s*/, '')
          .trim();
      items.push({
        anchor,
        level: /\bmlp-toc-l4\b/.test(cls) ? 4 : /\bmlp-toc-l2\b/.test(cls) ? 2 : 1,
        badge: /^\d+$/.test(badge) ? '' : badge,
        labelHtml: stripNo(sanitizeTocLabel(clone)),
        plain: stripNo(clone.textContent),
      });
    });
    return { items, katexCss: katexStyleText(src) };
  } catch (err) {
    /* 目录抽取失败会表现成一个空目录，用户看不出原因：留一条 warn 便于定位 */
    console.warn('[mlp] 讲内目录抽取失败：' + errText(err));
    return empty;
  }
}

/* ── 讲内目录标签白名单净化──
 * extractToc 从正文 HTML 克隆目录项后取 innerHTML 存进 labelHtml，渲染侧经
 * dangerouslySetInnerHTML 放进面板文档：带内联事件属性的标记（img onerror / svg onload）会以
 * DSH 页面为作用域执行，能读写宿主 localStorage、改面板 DOM。这里在抽取时按白名单重建一次：
 * 只留行内排版标签与 class/style（style 里 url()、expression()、javascript: 一律丢掉），
 * 危险标签连子树一起丢，其余未知标签拆壳只留文字。 */
const TOC_LABEL_TAGS = ['span', 'b', 'i', 'em', 'strong', 'sup', 'sub', 'br', 'small', 'code'];
const TOC_LABEL_DROP = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'template',
  'noscript',
  'img',
  'svg',
  'math',
  'video',
  'audio',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'canvas',
];

function tocLabelAttrs(node) {
  const out = [];
  const list = node && node.attributes;
  if (!list) return out;
  const length = typeof list.length === 'number' ? list.length : 0;
  for (let i = 0; i < length; i += 1) {
    const item = list[i] || (typeof list.item === 'function' ? list.item(i) : null);
    if (item && item.name) {
      out.push({ name: String(item.name).toLowerCase(), value: String(item.value == null ? '' : item.value) });
    }
  }
  return out;
}

function tocLabelSafeStyle(value) {
  const text = String(value || '');
  if (/url\s*\(|expression\s*\(|javascript:|@import/i.test(text)) return '';
  return text.replace(/["<>]/g, '');
}

function escapeTocText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeTocAttr(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

function sanitizeTocLabel(node) {
  if (!node) return '';
  if (node.nodeType === 3) return escapeTocText(node.nodeValue);
  const kids = Array.prototype.map.call(node.childNodes || [], sanitizeTocLabel).join('');
  if (node.nodeType !== 1) return kids;
  const tag = String(node.tagName || '').toLowerCase();
  if (TOC_LABEL_DROP.indexOf(tag) >= 0) return '';
  if (TOC_LABEL_TAGS.indexOf(tag) < 0) return kids;
  const attrs = tocLabelAttrs(node)
    .map((attr) => {
      if (attr.name === 'class') return ' class="' + escapeTocAttr(attr.value) + '"';
      if (attr.name === 'style') {
        const style = tocLabelSafeStyle(attr.value);
        return style ? ' style="' + escapeTocAttr(style) + '"' : '';
      }
      return '';
    })
    .join('');
  if (tag === 'br') return '<br' + attrs + '>';
  return '<' + tag + attrs + '>' + kids + '</' + tag + '>';
}

/* 标记判重键 = 块 + 原文 + 两侧上下文。同一块里两处相同句子各有自己的 prefix/suffix，
 * 只按原文判重会把第二处判成重复，点第二次就提示「这段文字已经标记过了」。 */
function markDedupeKey(entry) {
  const row = entry || {};
  return [row.blockId || '', row.quote || '', row.prefix || '', row.suffix || ''].join('\u0001');
}

/* D-30 / S-29：旧标记（quote 含 KaTeX/零宽、与当前纯文本定位口径不匹配）不自动重绑、
 * 不改写 sidecar；只在当前页面会话内标为不可重放并只提示一次。用模块级 Set 而非
 * localStorage/sidecar 新字段：不扩 LS 键表、不触发 host 条目校验，重载应用后最多再提示一次。 */
const LEGACY_UNREPLAYABLE_MARK_IDS = new Set();

/* D-28 / S-04：进度记录等价判定（忽略 updatedAt/其它元数据）。blockId/anchor 逐字相等，
 * scrollRatio 以桥上报的四位小数为精度（差 < 0.00005 视为同值）。等价则不写盘、不 bump revision。 */
function progressRecordEqual(a, b) {
  if (!a || !b) return false;
  if (String(a.blockId || '') !== String(b.blockId || '')) return false;
  if (String(a.anchor || '') !== String(b.anchor || '')) return false;
  return Math.abs((Number(a.scrollRatio) || 0) - (Number(b.scrollRatio) || 0)) < 0.00005;
}

/* 选区上下文（prefix/suffix）只此一份算法，读选区时算或加标记时补算都走它。
 * task-18 后该算法由 iframe 桥使用；接缝仍暴露同一实现给测试比对。 */
function selectionContextOf(range, blockEl) {
  const context = { prefix: '', suffix: '' };
  if (!range || !blockEl) return context;
  const doc = blockEl.ownerDocument;
  if (!doc || typeof doc.createRange !== 'function') return context;
  try {
    const before = doc.createRange();
    before.selectNodeContents(blockEl);
    before.setEnd(range.startContainer, range.startOffset);
    context.prefix = String(before.toString() || '').slice(-32);
    const after = doc.createRange();
    after.selectNodeContents(blockEl);
    after.setStart(range.endContainer, range.endOffset);
    context.suffix = String(after.toString() || '').slice(0, 32);
  } catch {
    /* 选区上下文算不出来：前后缀留空，标记仍按 quote 定位 */
    context.prefix = '';
    context.suffix = '';
  }
  return context;
}

/* 无编号的节（考/导/速/题）统一换成同一槽位里的 14px 线图标 */
