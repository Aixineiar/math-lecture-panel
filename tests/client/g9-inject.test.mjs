/* G9 定向门禁（批次2/3 G9：client 包 / locale / 构建注入占位符）。
 *
 * 卡面：TK-112 locale.register 收进 ctx.effect、TK-55 i18n bindT 接线、TK-56 client 包
 * locale 入 exports/files/meta 全链、TK-94 primitives 探测轮询封顶、TK-111 宿主组件错误边界、
 * TK-64 WB_INJECT 难度白名单占位符、TK-140 BUILD_STAMP 占位符约定、TK-97 bundle 体积/启动评估。
 *
 * 装载方式：client.js 走宿主 window.__ModuleLoader__ 模块表，Node 下有桩即可拿到 factory；
 * 这里每次按需重新调用 factory 取互相隔离的模块实例（primitives 缓存、locale 注册这类模块级
 * 状态不能跨用例串味），不渲染面板、不碰 RPC/数据目录、不写盘。
 * apply() 需要一份最小 document 桩（样式 effect 会建 <style> 节点）与装配用 ctx 桩。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DIFFICULTY } from '../../src/shared/constants.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const CLIENT_PATH = path.join(REPO, 'src/plugin/math-lecture/client.js'); /* D140 F1：新包 active 产物 */
const CLIENT_PKG_PATH = path.join(REPO, 'src/plugin/math-lecture/package.json');
const CLIENT_LOCALE_DIR = path.join(REPO, 'src/plugin/math-lecture/locale');
const src = fs.readFileSync(CLIENT_PATH, 'utf8');
/* TK-136（lead D90 授权演进）：client.js 已按 .prettierrc 全量重排，折行与缩进随格式化变。源码形态断言
 * 改在「空白归一」副本上匹配——同一记号序列、同一窗口宽度，只是不再绑定某一次折行；重排语义零变化由
 * acorn AST 逐节点相等举证（evidence/flash-g7/tk136-ast-equal.txt）。 */
const flat = src.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');

/* ── 桩环境 ─────────────────────────────────────────────────────────── */

const ReactStub = {
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  createElement: () => null,
};

/* 最小 document：只够 apply 里的样式 effect 与 locale/错误边界路径跑通 */
function installDocumentStub() {
  const appended = [];
  globalThis.document = {
    head: {
      appendChild(el) {
        appended.push(el);
      },
    },
    body: {
      hasAttribute() {
        return false;
      },
    },
    activeElement: null,
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        attrs: {},
        textContent: '',
        parentNode: null,
        setAttribute(name, value) {
          this.attrs[name] = String(value);
        },
        getAttribute(name) {
          return this.attrs[name] === undefined ? null : this.attrs[name];
        },
        remove() {},
      };
    },
  };
  return appended;
}

let descriptor = null;
async function loadDescriptor() {
  if (descriptor) return descriptor;
  installDocumentStub();
  const mods = [];
  globalThis.window = {
    __ModuleLoader__: {
      load(mod) {
        mods.push(mod);
      },
    },
  };
  if (!globalThis.localStorage) {
    const memory = {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      },
      removeItem(k) {
        this._m.delete(k);
      },
    };
    globalThis.localStorage = memory;
  }
  await import(pathToFileURL(CLIENT_PATH).href);
  descriptor = mods[0];
  return descriptor;
}

/* 每次调用 factory 拿一份隔离实例；requireImpl 可换（TK-94 要数 require 次数） */
async function buildInstance(requireImpl) {
  const mod = await loadDescriptor();
  const require =
    requireImpl ||
    ((name) => {
      if (name === 'react') return ReactStub;
      throw new Error('stub missing: ' + name);
    });
  const exported = mod.factory(require);
  return { exported, helpers: exported.__mlpTest || null };
}

/* 假 LocaleRuntime：与 @deepseek-ai/dsh-client-locale 的 register/bind 语义对齐
 * ——同一 namespace 同一 locale 重复注册抛 already has locale；register 返回幂等注销函数。 */
function makeLocaleRuntime(activeDicts) {
  const dicts = new Map();
  const state = { registerCalls: 0, dupAttempts: 0 };
  const api = {
    state,
    register(ns, localeOrDicts) {
      state.registerCalls += 1;
      const pairs = Object.entries(localeOrDicts);
      let per = dicts.get(ns);
      if (!per) {
        per = new Map();
        dicts.set(ns, per);
      }
      for (const [locale] of pairs) {
        if (per.has(locale)) {
          state.dupAttempts += 1;
          throw new Error('locale namespace "' + ns + '" already has locale "' + locale + '"');
        }
      }
      for (const [locale, dict] of pairs) per.set(locale, dict);
      return () => {
        for (const [locale, dict] of pairs) if (per.get(locale) === dict) per.delete(locale);
      };
    },
    has(ns, locale) {
      const per = dicts.get(ns);
      return !!(per && per.get(locale));
    },
    dictOf(ns, locale) {
      const per = dicts.get(ns);
      return per ? per.get(locale) : undefined;
    },
    /* bind：命中当前语言字典（默认 en，模拟宿主切到 English），miss 回传 raw key */
    bind(ns) {
      return (key) => {
        const per = dicts.get(ns);
        const order = activeDicts || ['en', 'zh'];
        for (const locale of order) {
          const dict = per && per.get(locale);
          if (dict && typeof dict[key] === 'string') return dict[key];
        }
        return key;
      };
    },
  };
  return api;
}

/* 装配用 ctx 桩：effect 立刻执行并收下它返回的注销函数，dispose() 时按后进先出释放
 * （对齐宿主 Cordis 的 effect 语义：注册发生在 effect 体内，注销靠它返回的函数）。 */
function makeContext(options) {
  const effects = [];
  const registrations = [];
  const ctx = {
    remote: {
      async $mount() {
        return () => {};
      },
    },
    effect(fn, label) {
      const off = fn();
      effects.push({ off: typeof off === 'function' ? off : null, label: label || '' });
    },
    slots: {
      inject(name, factory) {
        if (typeof factory === 'function') factory();
      },
      register(spec) {
        registrations.push(spec);
        return () => {};
      },
    },
    locale: options && options.locale ? options.locale : undefined,
  };
  let disposed = false;
  return {
    ctx,
    effects,
    registrations,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (let i = effects.length - 1; i >= 0; i -= 1) {
        const off = effects[i].off;
        if (typeof off === 'function') {
          try {
            off();
          } catch (err) {
            /* 注销失败不掩盖断言 */
          }
        }
      }
    },
  };
}

/* ── TK-112 locale.register 收进 ctx.effect ─────────────────────────── */

test('TK-112 locale 字典注册挂在 ctx.effect 上，卸载即注销、重载不撞 already-registered', async () => {
  const first = await buildInstance();
  const runtime = makeLocaleRuntime();
  const env = makeContext({ locale: runtime });
  await first.exported.apply(env.ctx);

  assert.equal(runtime.has('math-lecture.panel', 'zh'), true, '装载后 zh 字典进运行时');
  assert.equal(runtime.has('math-lecture.panel', 'en'), true, '装载后 en 字典进运行时');
  assert.ok(
    env.effects.some((entry) => /locale/i.test(entry.label)),
    'locale 注册必须挂在 ctx.effect 上（label 标 locale），否则卸载/重载没有注销时机',
  );

  env.dispose();
  assert.equal(runtime.has('math-lecture.panel', 'zh'), false, '卸载后 zh 字典不得残留在持久运行时');
  assert.equal(runtime.has('math-lecture.panel', 'en'), false, '卸载后 en 字典不得残留');
  assert.equal(runtime.state.dupAttempts, 0, '卸载已注销，重载不应向运行时发重复注册');

  /* 重载：同一持久运行时上再装载一次，先注销再注册，新字典必须真正生效 */
  const second = await buildInstance();
  const env2 = makeContext({ locale: runtime });
  await second.exported.apply(env2.ctx);
  assert.equal(
    runtime.state.dupAttempts,
    0,
    '二次装载不得撞 already-registered（当前实现被 try 吞掉，旧字典会一直留着）',
  );
  assert.equal(runtime.has('math-lecture.panel', 'zh'), true, '二次装载后字典重新在位');
  assert.equal(
    runtime.dictOf('math-lecture.panel', 'zh'),
    second.helpers.LOCALE_DICT.zh,
    '重载后运行时持有当前实例的字典（HMR 改字典即生效，旧字典不残留）',
  );
  env2.dispose();
  assert.equal(runtime.has('math-lecture.panel', 'zh'), false, '二次卸载同样清干净');
});

/* ── TK-55 i18n 接线（bindT + lt 出口） ─────────────────────────────── */

/* 本卡接线的文案清单：键 → 内置中文值（渲染处必须只剩 LOCALE_DICT 里这一份） */
const WIRED_ZH = {
  loading: '加载中…',
  emptyDigest: '这个筛选下没有题目',
  emptyTocLoading: '目录加载中…',
  emptyNoLectures: '还没有可读的讲次。先识别数据文件夹。',
  emptyPickLecture: '先回到 15 讲目录里选一讲。',
  emptyLectureTocLoading: '讲内目录加载中…',
  emptyNoLectureToc: '这一讲没有可用的目录。',
  emptyExamples: '这个筛选下没有例题，换个难度或讲次',
  emptyEntriesLoading: '条目加载中…',
  emptyBookmarks: '还没有书签，阅读时点「书签」即可收藏当前位置',
  emptyBookmarksFiltered: '这个筛选下没有书签，换个讲次或关键字',
  emptyMarks: '还没有标记：在正文里选中文字后点右键，选绿或黄',
  emptyMarksDoc: '本篇还没有标记：在正文里选中文字后点右键，选绿或黄',
  emptyMarksFiltered: '这个筛选下没有标记',
  emptyProgress: '还没有阅读记录：打开一讲读几屏就会自动记下位置',
  emptyRecognize: '还没有识别报告：点上面的「识别」或下面按钮',
  emptyIgnoredNone: '没有需要忽略的文件',
  emptyFind: '还没有命中：点「查询本篇」搜关键词',
  findHint: '输入「第3讲 例3.5」或「第三讲例四」后回车',
  emptyQuery: '没有匹配的结果',
  queryBusy: '查询中…',
  emptyNoDocTab: '还没有打开页签',
  emptyNoDocTabs: '还没有打开任何页签',
  emptyWrongNoneNote: '在例题列表点「＋错题」，或在正文里选中题目后点「＋错题」收一道',
  emptyWrongCollect: '去例题列表收题',
  emptyWrongFilterNote: '换个难度或掌握状态再看',
  clearWrongFilter: '清除难度与掌握筛选',
  seeAllLectures: '看全部讲次的错题',
  reservedGroup: '预留功能',
  reservedAiBtn: 'AI 总结',
  reservedEditBtn: '编辑',
  reservedDragBtn: '拖拽',
  reservedExportBtn: '导出固化',
  reservedTip: '预留接口，尚未实现',
};

test('TK-55 宿主切 English：短按钮与空态经 lt() 出口取英文，卸载后回落内置中文', async () => {
  const inst = await buildInstance();
  const runtime = makeLocaleRuntime(['en', 'zh']);
  const env = makeContext({ locale: runtime });
  await inst.exported.apply(env.ctx);
  const dict = inst.helpers.LOCALE_DICT;

  assert.equal(typeof inst.helpers.panelText, 'function', '面板文案出口 panelText 在接缝上（只增）');
  assert.equal(inst.helpers.panelText('reservedAiBtn'), dict.en.reservedAiBtn, '短按钮标签随宿主切英文');
  assert.equal(inst.helpers.panelText('emptyMarks'), dict.en.emptyMarks, '标记空态随宿主切英文');
  assert.equal(inst.helpers.panelText('emptyWrongCollect'), dict.en.emptyWrongCollect, '空态动作按钮随宿主切英文');
  assert.equal(inst.helpers.panelText('no-such-key'), 'no-such-key', '未登记键回落 raw key，不静默吞成空串');

  env.dispose();
  assert.equal(
    inst.helpers.panelText('reservedAiBtn'),
    dict.zh.reservedAiBtn,
    '卸载后退回内置中文，不残留上一实例绑定',
  );
});

test('TK-55 接线彻底性：清单文案只存 LOCALE_DICT 一份，渲染处零硬编码中文', () => {
  const dictStart = src.indexOf('const LOCALE_DICT = {');
  assert.ok(dictStart > 0, 'LOCALE_DICT 在位');
  const dictEnd = src.indexOf('\n    };', dictStart);
  assert.ok(dictEnd > dictStart, 'LOCALE_DICT 块边界可切');
  const dictBlock = src.slice(dictStart, dictEnd);
  const outside = src.slice(0, dictStart) + src.slice(dictEnd);

  const keys = Object.keys(WIRED_ZH);
  assert.ok(keys.length >= 30, '本卡接线清单不少于 30 条，实为 ' + keys.length);
  for (const key of keys) {
    const zh = WIRED_ZH[key];
    assert.ok(dictBlock.includes(key + ": '" + zh + "'"), 'LOCALE_DICT.zh 缺键或缺原文文案：' + key);
    assert.equal(
      outside.includes("'" + zh + "'"),
      false,
      '渲染处不得再硬编码这条中文（应经 lt(键) 取值）：' + key + ' → ' + zh,
    );
  }
  /* 出口与接线在位：函数式出口 + apply 里把 bindT 装进出口 + 短按钮标签经 item.key 取 */
  assert.match(flat, /function lt\(key\) \{ return panelLocaleT\(key\); \}/, 'lt 出口函数在位');
  assert.match(flat, /panelLocaleT = bindT;/, 'apply 里把宿主 bind 结果装进文案出口');
  assert.match(flat, /RESERVED\.map\(\(item\) => tip\(lt\(item\.key\)/, '短按钮悬停提示经 lt(item.key) 取');
  assert.match(flat, /disabled: true \}, lt\(item\.key\)\)/, '短按钮可见标签经 lt(item.key) 取（原生 disabled）');
});
/* ── TK-56 client 包 locale 全链（exports / files / README 详情文档） ────── */

const CLIENT_DIR = path.dirname(CLIENT_PKG_PATH);

test('TK-56 包资产：locale 字典进 exports 与 files，README 详情文档随包发布', () => {
  const pkg = JSON.parse(fs.readFileSync(CLIENT_PKG_PATH, 'utf8'));
  const localeFiles = fs
    .readdirSync(CLIENT_LOCALE_DIR)
    .filter((n) => n.endsWith('.json'))
    .sort();
  assert.deepEqual(localeFiles, ['en.json', 'zh.json'], '两份字典在位');

  /* exports：按 ./locale/*.json 模式暴露，逐个模式实例可解析到真实文件 */
  const pattern = pkg.exports['./locale/*.json'];
  assert.ok(pattern, 'exports 暴露 ./locale/*.json');
  for (const name of localeFiles) {
    const target = pattern.replace('*', name.replace(/\.json$/, ''));
    assert.equal(target, './locale/' + name, '导出模式解析到 ' + name);
    const abs = path.join(CLIENT_DIR, target);
    assert.ok(fs.existsSync(abs), '导出目标文件存在：' + target);
  }

  /* files：字典与 README 都随包发布（README 是插件详情页的文档来源） */
  assert.ok(pkg.files.includes('locale/*.json'), 'files 收录 locale 字典');
  assert.ok(pkg.files.includes('README.md'), 'files 收录 README.md（详情页文档）');
  assert.ok(pkg.files.includes('docs'), 'files 收录 docs 实现说明');

  /* meta.detail 可达：README 在包根、非空壳，且把 locale 与 entry 写清 */
  const readmePath = path.join(CLIENT_DIR, 'README.md');
  assert.ok(fs.existsSync(readmePath), '包根 README.md 在位（插件详情页按 README 名取文档）');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.ok(readme.length > 600, 'README 不是空壳，实为 ' + readme.length + ' 字符');
  assert.match(readme, /locale\/zh\.json/, 'README 说明 locale 字典位置');
  assert.match(readme, /sidebar\.panellist/, 'README 说明侧栏入口');
  /* TK-37（D12-#1）：断言对象切到交付物 src/plugin/math-lecture。旧回滚包 README 用
   * `readLectureFile` 点名取件方法；单包双半的新 README 改用「同包 Host 半供数 + 正文按讲次取件后
   * iframe 上屏」的表述（方法名在 docs/DETAIL.zh.md 的 Remote 方法表里），故预期随之适配——
   * 锁的仍是「README 交代正文取件链路」这一条，不是某个方法名。 */
  assert.match(readme, /Host 半/, 'README 说明面板数据来自同包 Host 半');
  assert.match(readme, /正文按讲次取件后用 iframe 上屏/, 'README 说明正文取件走上屏');

  /* 详情文档与实现说明互为指针：DETAIL.md 记 locale 与 stamp 两节 */
  const detail = fs.readFileSync(path.join(CLIENT_DIR, 'docs/DETAIL.md'), 'utf8');
  assert.match(detail, /## Locale/, 'DETAIL.md 有 Locale 一节');
  assert.match(detail, /## Build stamp/, 'DETAIL.md 有 Build stamp 一节');
});

test('TK-56/55 字典同源：locale/*.json 面板字典与 client.js LOCALE_DICT 键序与取值逐字相等（meta 属插件元数据，不进面板字典）', async () => {
  const inst = await buildInstance();
  const dict = inst.helpers.LOCALE_DICT;
  const zhRaw = JSON.parse(fs.readFileSync(path.join(CLIENT_LOCALE_DIR, 'zh.json'), 'utf8'));
  const enRaw = JSON.parse(fs.readFileSync(path.join(CLIENT_LOCALE_DIR, 'en.json'), 'utf8'));
  /* TK-37（D12-#1）：断言对象切到交付物后，locale/*.json 比旧 client 包多一个 `meta` 键
   * （单包同时承载插件 meta：title/description/detail，见 TK-67）。`meta` 不是面板字典键，
   * client.js 的 LOCALE_DICT 里没有它；面板字典同源比对因此只取 meta 之外的键，meta 自身
   * 仍逐字锁住（两份都在、detail 指向随包发布的实现说明）。 */
  const { meta: zhMeta, ...zh } = zhRaw;
  const { meta: enMeta, ...en } = enRaw;
  assert.equal(typeof zhMeta.description, 'string', 'zh.json 带插件 meta.description');
  assert.equal(typeof enMeta.description, 'string', 'en.json 带插件 meta.description');
  assert.equal(zhMeta.detail, 'docs/DETAIL.zh.md', 'zh meta.detail 指向随包文档');
  assert.equal(enMeta.detail, 'docs/DETAIL.md', 'en meta.detail 指向随包文档');
  assert.deepEqual(Object.keys(zh), Object.keys(dict.zh), 'zh.json 面板键与顺序和 LOCALE_DICT.zh 一致');
  assert.deepEqual(zh, dict.zh, 'zh.json 面板取值与 LOCALE_DICT.zh 逐字相等');
  assert.deepEqual(Object.keys(en), Object.keys(zh), 'en.json 键集合与 zh.json 一致');
  assert.deepEqual(en, dict.en, 'en.json 面板取值与 LOCALE_DICT.en 逐字相等');
});

/* ── TK-140 BUILD_STAMP 占位符约定 ─────────────────────────────────── */

test('TK-140 构建版本戳：占位符未注入回落手写基线，注入 git 短 hash 即显示该 hash', async () => {
  const inst = await buildInstance();
  const helpers = inst.helpers;
  assert.equal(typeof helpers.resolveBuildStamp, 'function', 'resolveBuildStamp 在接缝上（只增）');
  assert.equal(helpers.resolveBuildStamp('__MLP_BUILD_STAMP__'), '6622045·lazy4', '占位符原样留着时显示手写基线');
  assert.equal(helpers.resolveBuildStamp(''), '6622045·lazy4', '空串回落基线');
  assert.equal(helpers.resolveBuildStamp(undefined), '6622045·lazy4', '缺参回落基线');
  assert.equal(helpers.resolveBuildStamp('8eb4544'), '8eb4544', '注入 git short HEAD 后显示注入值');
  assert.equal(helpers.resolveBuildStamp('  8eb4544  '), '8eb4544', '注入值两端空白裁掉');

  assert.match(src, /const BUILD_STAMP = '6622045·lazy4'/, '手写基线在位（fe-d:357 同口径）');
  assert.match(src, /const BUILD_STAMP_INJECT = '__MLP_BUILD_STAMP__'/, '构建期注入位以占位符形态存在');
  assert.match(
    src,
    /mlp-status-stamp' \}, resolveBuildStamp\(BUILD_STAMP_INJECT\)\)/,
    '状态栏经 resolveBuildStamp 取值',
  );
  assert.match('6622045·lazy4', /^[0-9a-f]{7}·lazy\d+$/, 'stamp base=提交短 hash（7 位）+ 返修后缀');
});

/* ── TK-97 bundle 体积与启动路径评估结论 ───────────────────────────── */

test('TK-97 client bundle：面板随应用批加载（不占启动期注册屏障），体积仍在预算内', () => {
  const pkg = JSON.parse(fs.readFileSync(CLIENT_PKG_PATH, 'utf8'));
  assert.equal(pkg.dsh.client.platform, 'web', '平台声明不变');
  assert.equal(
    pkg.dsh.client.immediately,
    false,
    'TK-97 评估结论（D79①）：面板移出 phase-one 注册屏障，随共享应用批加载',
  );
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-sidebar'], '侧栏依赖不变');

  const bytes = fs.statSync(CLIENT_PATH).size;
  assert.ok(bytes > 100 * 1024, '单文件体积形如真实面板 bundle，实为 ' + bytes + ' B');
  /* D161：批次6 三卡（TK-183 清空标记入口 / TK-186 ready 字段消费 / TK-193 复习逐题流）
   * 净增约 4.6KiB，512KiB 只剩 399B 装不下 → lead 复核重定 520KiB
   * （D130 420→448、D139 448→480、D154 480→512 同型先例）。
   * D165：本轮 8 项实测 UX 缺陷修复净增约 23.5KiB（例题弹层窗口化 / 统一外部点击收起 /
   * 首帧主题封条 + 起始定位 / 页签 iframe 复用缓存 / 本篇搜索短路 / 选区接线等），
   * 520KiB 装不下 → 复核重定 544KiB。
   * D166：本轮 11 项 UX 修复 + 5 项缺陷修复源码净增约 57KiB → 棘轮由 544 提到 576KiB；
   * TK-97① minify/CSS 拆分仍暂缓。下界与结构不动，棘轮仍咬。
   * ST-11（D-31 步骤①）：ai-bus 自定义校验消息机制经 build-client 投影进 client 单闭包，
   * 实测 589,676 → 590,376 B（+700 B），576KiB 仅余 148 B 装不下 → 同步重定 580KiB
   * （check-merged-package.mjs:28 SIZE_MAX 同改，D-32 同型预授权先例）。
   * W7（TK-21+TK-22）：1828 行组合层分解进五壳 + 292 键契约文档（逐键语义与键清单常量），
   * 592,241 → 629,407 B（+37,166 B），580KiB 装不下 → 同步重定 620KiB（5KiB 余量）。
   * W8（TK-14+TK-39）：汇总按讲次分页（分页计划/取页纯函数 + 换页与目标页 ready 闸门），
   * 630,237 → 640,311 B（+10,074 B），620KiB 634,880 B 装不下 → 同步重定 640KiB（约 14.7KiB 余量）。
   * W5（D-26～D-32）：Toast 自绘常驻/可访问关闭、识别来源、标记纯文本快照与确认后落盘、进度去重、
   * nav/bars/close 契约与 a11y 等真实功能增长约 30KB（实测 682,xxx B）；640KiB 装不下，lead 本轮
   * 明确授权同步重定 704KiB（720,896B，余量约 38KB，check-merged-package.mjs SIZE_MAX 同改）。 */
  assert.ok(bytes < 704 * 1024, '面板单文件体积仍在 704 KiB 预算内，实为 ' + bytes + ' B');
  assert.equal(src.includes('sourceMappingURL'), false, '源码不带 sourcemap 尾注（构建期拆分留批次4）');
});
/* ── TK-94 primitives 探测轮询封顶 ─────────────────────────────────── */

test('TK-94 primitives 探测：60s 窗口内 require 次数封顶，定论不可用后不再重试', async () => {
  let primitivesRequires = 0;
  const countingRequire = (name) => {
    if (name === 'react') return ReactStub;
    primitivesRequires += 1;
    throw new Error('stub missing: ' + name);
  };
  const inst = await buildInstance(countingRequire);
  const probe = inst.helpers.primitivesProbe;
  assert.ok(probe && typeof probe.resolve === 'function', 'primitivesProbe 接缝在位（只增）');

  const limit = inst.helpers.PRIMITIVES_POLL_LIMIT;
  const intervalMs = inst.helpers.PRIMITIVES_POLL_MS;
  assert.equal(limit, 200, '探测上限 200 次');
  assert.equal(intervalMs, 300, '轮询间隔 300ms');
  assert.equal(limit * intervalMs, 60000, '60s 窗口内 require 次数≤上限');

  for (let i = 0; i < limit; i += 1) probe.resolve();
  assert.equal(primitivesRequires, limit, '上限内每次探测各试一次 require');
  assert.deepEqual(probe.state(), { misses: limit, unavailable: true }, '累计到上限即定论不可用');

  for (let i = 0; i < 50; i += 1) probe.resolve();
  assert.equal(primitivesRequires, limit, '定论之后不再 require（60s 窗口内计数卡在上限）');

  probe.reset();
  assert.deepEqual(probe.state(), { misses: 0, unavailable: false }, 'reset 只给测试用，恢复初始探测态');
});
/* ── TK-111 宿主组件错误边界 ───────────────────────────────────────── */

test('TK-111 宿主组件错误边界：渲染抛错回退自绘版本并 warn，槽位不整块崩', async () => {
  const inst = await buildInstance();
  const helpers = inst.helpers;
  assert.equal(typeof helpers.hostSafe, 'function', 'hostSafe 接缝在位（只增）');
  const Boundary = helpers.HostBoundary;
  assert.equal(typeof Boundary, 'function', 'HostBoundary 是可实例化的组件类');

  const boundary = new Boundary({ fallback: '自绘回退', children: '宿主组件' });
  assert.equal(boundary.render(), '宿主组件', '正常渲染宿主组件（不改变既有外观）');
  assert.deepEqual(
    Boundary.getDerivedStateFromError(new Error('props drift')),
    { failed: true },
    '错误态标记走派生状态',
  );

  boundary.setState({ failed: true });
  assert.equal(boundary.render(), '自绘回退', '宿主组件抛错后回退调用方给的自绘版本');

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    boundary.componentDidCatch(new Error('props drift: expected children'));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1, 'componentDidCatch 只 warn 一次，不刷屏');
  assert.match(warnings[0], /宿主组件渲染失败/, 'warn 文案可定位（含回退说明）');
  assert.match(warnings[0], /props drift/, 'warn 带原始错误文本');

  const bare = new Boundary({ children: '宿主组件' });
  bare.setState({ failed: true });
  assert.equal(bare.render(), null, '没给自绘回退时渲染 null，不把错误态当正常内容输出');

  /* 接线：四处宿主组件消费点都经边界（Tooltip / Toast / 书签 Modal / 重做 Modal）。
   * 重排会把 `hostSafe(h(X, {` 折成多行，断言改在空白归一副本上断，消费点与边界函数的对应关系不变。 */
  assert.match(flat, /hostSafe\(h\(HostTooltip, \{/, '悬停提示经边界');
  assert.match(flat, /hostSafe\(toasts\.map\(\(t\) => h\(HostToast, \{/, 'Toast 通道经边界');
  assert.match(flat, /hostSafe\(h\(HostModal, \{ open: !!bookmarkDraft/, '书签弹层经边界');
  assert.match(flat, /hostSafe\(h\(HostModal, \{ open: !!redoItem/, '重做遮罩经边界');
  /* 回退目标就在同一处：自绘浮层/原生 title 版本仍在源码里 */
  assert.match(flat, /const bookmarkDrawn = bookmarkDraft \? h\('div', \{/, '书签弹层保留自绘回退');
  assert.match(flat, /const redoDrawn = redoItem \? h\('div', \{/, '重做遮罩保留自绘回退');
  assert.match(flat, /const drawnStack = h\('div', \{ className: 'mlp-toast-stack'/, 'Toast 保留自绘回退');
});
/* ── TK-64 WB_INJECT 难度白名单占位符（D79② / D80 授权口径） ─────────── */

test('TK-64 注入串白名单只留占位符：组装值等于共享 DIFFICULTY，串区内零手写副本', async () => {
  const inst = await buildInstance();
  const helpers = inst.helpers;
  assert.equal(helpers.WB_DIFF_PLACEHOLDER, '__MLP_WB_DIFF__', '占位符 token 与构建期约定一致');
  assert.equal(typeof helpers.WB_INJECT, 'string', '组装后的注入串可从接缝取到（只增）');
  const m = helpers.WB_INJECT.match(/if \((\[[^\]]+\])\.indexOf\(diff\)/);
  assert.ok(m, '注入串里难度白名单判定在位');
  assert.deepEqual(JSON.parse(m[1]), DIFFICULTY, '组装后白名单与共享 DIFFICULTY 逐字一致（镜像子集）');

  /* 串区（模板 + 展开）内白名单只留占位符，不得再出现手写难度数组；DIFFICULTY 单源镜像在串区外。
   * 边界在空白归一副本上切（重排前是「const WB_INJECT = 」带尾空格，重排后等号后直接换行）。 */
  const start = flat.indexOf('const WB_INJECT = ');
  const end = flat.indexOf('/* 标记色与右键菜单的样式', start);
  assert.ok(start > 0 && end > start, 'WB_INJECT 串区边界可切');
  const region = flat.slice(start, end);
  assert.match(region, /__MLP_WB_DIFF__/, '串区里难度白名单以占位符形态存在');
  assert.doesNotMatch(region, /["']easy["']|["']medium["']|["']hard["']/, '串区内零手写难度数组');

  /* 占位符展开的两种取值：未注入按镜像、非法注入回落镜像 */
  assert.deepEqual(helpers.wbDiffWhitelist(helpers.WB_DIFF_PLACEHOLDER), DIFFICULTY, '占位符未替换 → 镜像展开');
  assert.deepEqual(helpers.wbDiffWhitelist('["hard"]'), ['hard'], '构建期注入值优先');
  assert.deepEqual(helpers.wbDiffWhitelist('{oops}'), DIFFICULTY, '非法注入值回落镜像');
});

test('TK-167/EX-4 内部标识符展开：bm/mk/pg 状态名改为 bookmark/mark/progress', () => {
  for (const name of [
    'bookmarkEntries',
    'setBookmarkEntries',
    'bookmarkError',
    'setBookmarkError',
    'bookmarkLoading',
    'setBookmarkLoading',
    'bookmarkFilter',
    'setBookmarkFilter',
    'bookmarkDraft',
    'setBookmarkDraft',
    'bookmarkSaving',
    'setBookmarkSaving',
    'markEntries',
    'setMarkEntries',
    'markError',
    'setMarkError',
    'markLoading',
    'setMarkLoading',
    'markFilter',
    'setMarkFilter',
    'progressData',
    'setProgressData',
    'progressError',
    'setProgressError',
  ]) {
    assert.ok(new RegExp('\\b' + name + '\\b').test(src), '新内部名在位：' + name);
  }
  for (const old of [
    'bmDraft',
    'bmError',
    'bmLoading',
    'bmFilter',
    'bmSaving',
    'mkEntries',
    'mkError',
    'mkLoading',
    'mkFilter',
    'pgData',
    'pgError',
  ]) {
    assert.doesNotMatch(src, new RegExp('\\b' + old + '\\b'), '旧缩写不再作为内部标识符：' + old);
  }
  assert.match(src, /args\.bmEntries/, 'bookmarkDraftOf 仍读取旧 bmEntries 兼容别名');
  assert.match(src, /args\.bookmarkEntries/, 'bookmarkDraftOf 同时支持描述性 bookmarkEntries');
});
