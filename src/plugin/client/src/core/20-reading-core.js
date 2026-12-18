/* 同名关系（TK-60）：本文件是旧回滚包的闭包源片，与 src/template/runtime/reading-core.js（628 行，
 * 讲义 iframe 内 IIFE 参考实现，另有 2 份同哈希 vendor 镜像）是**同名独立实现、互不同步**——同一批
 * 行为（阅读进度/明暗/目录跳转/答案折叠/回到顶部）的两种独立实现，代码零共享；长行零共享（改动前
 * >20 字符行 398/533，相同 0）。行为规格见 docs/motion.md；改动须 `npm run build:client`（交付包）。
 * 注意：本文件属旧回滚包，该包的 client.js 是 MERGE 回滚锚点、默认不重建；确需重建旧包产物时
 * 才用 `npm run build:client:legacy`（D-46），不能把本文件与交付包源片当成镜像互相同步。 */
/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function legacyLSKey(key) {
  for (const prop of Object.keys(LS_LEGACY)) {
    if (LS[prop] === key) return LS_LEGACY[prop];
  }
  return null;
}
function readLS(key, fallback) {
  try {
    let v = localStorage.getItem(key);
    if (v == null) {
      const old = legacyLSKey(key);
      if (old) v = localStorage.getItem(old);
    }
    return v == null ? fallback : v;
  } catch {
    /* 存储不可用（隐私模式/配额）或取值异常：按缺省值继续 */ return fallback;
  }
}
function writeLS(key, value) {
  try {
    localStorage.setItem(key, value);
    const old = legacyLSKey(key);
    if (old && localStorage.getItem(old) != null) localStorage.removeItem(old);
  } catch {
    /* 隐私模式读不到存储：按缺省值继续 */
  }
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
/* 汇总 srcdoc 的注入合成一遍整串拼接，一次做完三件事：
 * 1) <html> 上写嵌入标记与面板当前的风格、明暗（属性名见 applyDigestTheme）；
 * 2) </head> 前插隐藏样式（与 readerDocument 同一段：隐藏文档自带的侧栏与两枚浮动开关，
 *    正文行宽收回 53rem，与面板正文一致）；
 * 3) 同一位置压首帧主题封条 —— 文档自带的主题引导脚本会按 localStorage / 系统偏好改写
 *    这三个属性，所以紧跟一段同值脚本，首帧就是面板的明暗，不会先闪一下系统色。
 * 两次注入都只拷一遍整串：先把两个注入点定位出来（<html> 在文档开头，</head> 在 head 末尾，
 * 都不必扫全篇），再一次拼成结果；两枚印记都在时只改写根属性，重复调用结果逐字相同。 */
function digestDocument(html, pack, theme) {
  const src = String(html || '');
  if (!src) return src;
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

/* 汇总首屏文档：分片响应的首片自带文档头（到 <main> 开标签），tail 带 </main>
 * 与阅读脚本，两段拼起来就是一份完整文档 —— 首屏只解析这一次。 */
function digestFirstScreen(first) {
  return String((first && first.html) || '') + String((first && first.tail) || '');
}

/* 续片去掉随片的尾段：首屏文档已经带过 tail，追加时只取 section 片段，免得重复插 </main> 与脚本。 */
function digestChunkSections(piece) {
  const html = String((piece && piece.html) || '');
  const tail = String((piece && piece.tail) || '');
  if (!tail || html.length < tail.length) return html;
  return html.slice(html.length - tail.length) === tail ? html.slice(0, html.length - tail.length) : html;
}

/* 汇总续片与阅读脚本重跑都经桥到 iframe 本页执行（task-18）。
 * append 是带 id 请求：回包 ok+applied 才算落地，失败由调用方回退整篇重建。
 * refresh 保持原重跑语义：绑定节点换克隆后再换同文本脚本节点。 */
function appendDigestSections(bridge, html) {
  const text = String(html || '');
  if (!text) return Promise.resolve(true);
  if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
  return bridge
    .request('frame', { action: 'append', html: text }, 6000)
    .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
    .catch(() => false);
}

function reinitDigestReading(bridge) {
  if (!bridge || typeof bridge.request !== 'function') return Promise.resolve(false);
  return bridge
    .request('frame', { action: 'refresh' }, 6000)
    .then((reply) => !!(reply && reply.ok === true && reply.applied === true))
    .catch(() => false);
}

/* 汇总侧栏目录：不再读 iframe DOM，直接解析已收集的完整 HTML 字符串（DOMParser 在面板文档）。
 * 首屏与续片追加完各抽一次，走同一个函数，两处结构不会漂移。 */
function digestTocGroupsOf(doc) {
  if (!doc) return [];
  const sections = Array.prototype.slice.call(doc.querySelectorAll('section.mlp-digest-lecture'));
  return sections.map((section) => {
    const h2 = section.querySelector('h2');
    const title = ((h2 || section).textContent || '').replace(/\s+/g, ' ').trim();
    const items = Array.prototype.slice.call(section.querySelectorAll('article.mlp-digest-item')).map((art) => {
      const labelEl = art.querySelector('.mlp-ex-title') || art.querySelector('.ex-title');
      const label = ((labelEl && labelEl.textContent) || art.getAttribute('data-block') || '').trim();
      return { id: art.id || '', label };
    });
    return { id: section.id || '', title, items };
  });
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
   * 与本地组装 HTML 的 UTF-8 长度同口径）。原先每条都对整份 HTML 做一次 TextEncoder 编码，
   * 15.4 MiB 的汇总要为记账分配等量 Uint8Array 并整串遍历，与重建叠加在同一次交互里。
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
