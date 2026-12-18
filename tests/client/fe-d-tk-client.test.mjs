/* fe-d 修复回归：TK-6/10/11/63/64/65/78/79/82/83/84/85/86/14。
 * 核验卡 REVIEW-VERIFY 对应条目；纯逻辑走 __mlpTest 接缝，交互/控件映射走源码静态断言。
 * 不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadClientModule, resetMemoryStorage, CLIENT_PATH } from './client-fixture.mjs';
import { DIFFICULTY, DIFFICULTY_LABEL, PLAINTEXT_SKIP_SELECTOR } from '../../src/shared/constants.mjs';
import { errText as sharedErrText, errorCode, PREFIX } from '../../src/shared/errors.mjs';

const src = readFileSync(CLIENT_PATH, 'utf8');
/* TK-136（lead D90 授权演进，D41 先例）：client.js 已按 .prettierrc（printWidth120/singleQuote）全量重排，
 * 折行位置与缩进随格式化变，逐字的源码形态断言会因此漂移。这里补一份「空白归一」副本：断言仍在同样的
 * 记号序列、同样的窗口宽度上匹配，只是不再绑定某一次折行。重排本身语义零变化，由 acorn AST 逐节点相等
 * 举证（evidence/flash-g7/tk136-ast-equal.txt），下面的断言一条未删、判据一条未松。 */
const flat = src.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');

test('TK-63 lectureLabelOf：对象 → 第N讲，无编号返回空串（标签单点）', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.lectureLabelOf({ number: 3 }), '第3讲');
  assert.equal(helpers.lectureLabelOf({ number: '' }), '');
  assert.equal(helpers.lectureLabelOf(null), '');
});

test('TK-65 rootThemeState：包 id 与主题档归一，非法主题回退 light', async () => {
  const { helpers } = await loadClientModule();
  assert.deepEqual(helpers.rootThemeState('host', 'dark'), { packId: 'host', themeId: 'dark', dark: true });
  assert.deepEqual(helpers.rootThemeState('lecture-paper', 'light'), {
    packId: 'lecture-paper',
    themeId: 'light',
    dark: false,
  });
  assert.deepEqual(helpers.rootThemeState('host', ''), { packId: 'host', themeId: 'light', dark: false });
});

test('TK-64 跳过清单单点：常量表含公式/脚本/样式/插图帧', async () => {
  const { helpers } = await loadClientModule();
  assert.match(helpers.PLAINTEXT_SKIP_SELECTOR, /katex/);
  assert.match(helpers.PLAINTEXT_SKIP_SELECTOR, /script/);
  assert.match(helpers.PLAINTEXT_SKIP_SELECTOR, /fig-frame/);
});

test('TK-78 旧键回退读 + 新键写入后清旧键，不丢已存偏好', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  /* 旧版 kebab 键里存了侧栏视图 */
  globalThis.localStorage.setItem('mlp-side-view', 'marks');
  assert.equal(helpers.readLS(helpers.LS.sideView, 'toc'), 'marks', '旧键值可回退读到');
  /* 写新键：落新键并删除旧键 */
  helpers.writeLS(helpers.LS.sideView, 'search');
  assert.equal(helpers.readLS(helpers.LS.sideView, 'toc'), 'search');
  assert.equal(globalThis.localStorage.getItem('mlp-side-view'), null, '迁移后旧键被清理');
});

test('TK-78 键名风格统一：四条旧 kebab 键仅留在迁移表，新键走 mlp.panel 命名空间', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.LS.digestFilter, 'mlp.panel.digest-filter');
  assert.equal(helpers.LS.sideView, 'mlp.panel.side-view');
  assert.equal(helpers.LS.exampleFilter, 'mlp.panel.example-filter');
  assert.equal(helpers.LS.wrongFilter, 'mlp.panel.wrongbook-filter');
  assert.equal(helpers.LS_LEGACY.sideView, 'mlp-side-view');
});

test('TK-82 面板字典接线：zh/en 键集合一致且含 panel 入口标签', async () => {
  const { helpers } = await loadClientModule();
  const zhKeys = Object.keys(helpers.LOCALE_DICT.zh);
  const enKeys = Object.keys(helpers.LOCALE_DICT.en);
  assert.deepEqual(enKeys, zhKeys);
  assert.ok(zhKeys.length >= 20, '字典覆盖 20 键');
  assert.equal(helpers.LOCALE_DICT.zh.panel, '高数讲义');
  assert.ok(helpers.LOCALE_DICT.en.panel);
});

test('TK-6 两弹层映射宿主 Modal；回退层补 aria-modal/Esc/焦点陷阱/焦点归还', () => {
  assert.match(src, /const HostModal = hostComp\('Modal'\)/);
  assert.match(src, /bookmarkLayer = HostModal/, '书签弹层走宿主 Modal');
  assert.match(src, /redoLayer = HostModal/, '重做遮罩走宿主 Modal');
  assert.match(src, /attachModalA11y/, '回退层焦点陷阱/Esc/归还挂载');
  assert.match(src, /'aria-modal': 'true'/, '回退对话框标 aria-modal');
  assert.match(src, /modalTriggerRef/, '触发按钮记录用于焦点归还');
  assert.match(src, /Escape[\s\S]{0,120}setBookmarkDraft\(null\)/, '书签层 Esc 关闭');
  assert.match(src, /redoTitle/, '重做遮罩原生标题交由宿主渲染');
});

test('TK-11 Toast 三态；状态栏只留常驻计数，反馈走 Toast 通道', () => {
  assert.match(src, /pushToast\([^\n]*'success'/);
  assert.match(src, /pushToast\([^\n]*'error'/);
  assert.match(src, /pushToast\([^\n]*'info'/);
  assert.match(src, /toastStack/, 'Toast 栈上屏');
  assert.match(src, /role: t\.tone === 'error' \? 'alert' : 'status'/, '失败 alert 播报/成功信息 status');
  assert.doesNotMatch(src, /const lectureStatus =[\s\S]*notice/, '状态栏不再混 notice 反馈文案');
  assert.doesNotMatch(src, /setNotice\(/, '旧 notice 状态写入零残留');
});

test('HOSTFIT T-1 宿主 Toast 动作条目读 onClick（非 onAction），回退路径保留内部 onAction 模型', () => {
  assert.match(
    src,
    /actions: t\.action \? \[\{ label: t\.action\.label, onClick: t\.action\.onAction \}\]/,
    '宿主 Toast 动作条目回调键为 onClick',
  );
  assert.doesNotMatch(src, /onAction: t\.action\.onAction/, '宿主路径不再传 onAction 键');
  assert.match(src, /action: \{ label: '撤销', onAction:/, '撤销动作内部模型仍用 onAction 供回退浮层消费');
});

test('HOSTFIT T-2 宿主 Toast 不传 anchor 字符串，走宿主默认定位', () => {
  assert.doesNotMatch(src, /anchor: 'bottom'/, '无位置字符串 anchor');
  const hostToastBlock = src.match(/h\(HostToast, \{[\s\S]*?\}\)/);
  assert.ok(hostToastBlock, '宿主 Toast 渲染块在位');
  assert.doesNotMatch(hostToastBlock[0], /anchor:/, '宿主 Toast 不传 anchor（期望 Element/null）');
});

test('HOSTFIT T-7 重做遮罩走宿主原生 Modal：title/description/footer 原生渲染，无 headless 自绘回退', () => {
  const redoBlock = src.match(/const redoLayer = HostModal[\s\S]*?\n\s*\}\)/);
  assert.ok(redoBlock, '重做遮罩宿主 Modal 块在位');
  const block = redoBlock[0];
  assert.match(block, /title: redoTitle/, '原生标题交宿主渲染');
  assert.match(block, /description: redoDescription/, '判分提示交宿主 description');
  assert.match(block, /footer: redoFooter/, '三按钮行进宿主 footer');
  assert.match(block, /closeLabel: '关闭'/, '原生关闭钮 aria-label');
  assert.doesNotMatch(block, /headless:/, '非 headless：遮罩/标题栏由宿主原生渲染');
  assert.doesNotMatch(block, /backdropBlur:/, '不再覆写 backdropBlur');
  assert.doesNotMatch(block, /mlp-veil-card/, '宿主路径不再包自绘 veil-card');
  assert.doesNotMatch(block, /children:/, '宿主路径不再把内容塞进 children');
  assert.match(src, /'看原题'/, '看原题按钮仍在');
  assert.match(src, /'答错'/, '答错按钮仍在');
  assert.match(src, /'答对'/, '答对按钮仍在');
});

test('HOSTFIT T-4 locale miss 回退内置 zh 默认，不回退 raw key；重复注册被容忍', async () => {
  const { helpers } = await loadClientModule();
  const dict = helpers.LOCALE_DICT;
  const hostHit = () => '宿主文案';
  const hostMiss = (k) => k;
  const hostThrow = () => {
    throw new Error('boom');
  };
  assert.equal(helpers.resolveLocaleText(hostHit, dict, 'panel'), '宿主文案', '宿主命中时用宿主值');
  assert.equal(helpers.resolveLocaleText(hostMiss, dict, 'panel'), dict.zh.panel, '宿主 miss（回传 raw key）→ 内置 zh');
  assert.equal(helpers.resolveLocaleText(hostThrow, dict, 'panel'), dict.zh.panel, '宿主 t() 抛错 → 内置 zh');
  assert.equal(helpers.resolveLocaleText(undefined, dict, 'panel'), dict.zh.panel, '无宿主 bindT → 内置 zh');
  assert.equal(helpers.resolveLocaleText(hostMiss, dict, 'missing-key'), 'missing-key', '两语都缺 → raw key');
});

test('HOSTFIT T-4 接线：注册独立 try 容忍重复，bindT 经 resolveLocaleText 兜底，无 raw-key 恒等回退', () => {
  assert.match(src, /ctx\.locale\.register\(NS, LOCALE_DICT\)/, '字典仍显式注册');
  assert.match(src, /resolveLocaleText\(hostT, LOCALE_DICT, k\)/, 'bindT 经兜底 helper');
  assert.match(src, /resolveLocaleText\(undefined, LOCALE_DICT, k\)/, '缺宿主能力时回退内置字典');
  assert.doesNotMatch(src, /let bindT = \(k\) => k/, '不再以 raw-key 恒等函数兜底');
  assert.match(src, /label: \(\) => bindT\('panel'\)/, '侧栏标签仍走 bindT');
});

test('HOSTFIT T-5 遮罩按钮不横向溢出：卡片 border-box 收敛，按钮行可换行、按钮可收缩', () => {
  assert.match(
    src,
    /\.mlp-veil-card\{box-sizing:border-box;[\s\S]*?max-width:100%;min-width:0/,
    '卡片 border-box 且 max-width:100%/min-width:0',
  );
  assert.match(
    src,
    /\.mlp-pop-acts\{display:flex;flex-wrap:wrap;[\s\S]*?width:100%;max-width:100%/,
    '按钮行宽 100% 且可换行',
  );
  assert.match(src, /\.mlp-pop-acts \.mlp-btn\{flex:0 1 auto\}/, '按钮可收缩、换行到下一行');
  assert.match(src, /redoFooter/, '三按钮行仍在 children 内复用');
});

test('TK-10 删除走 Toast 撤销：条目缓存面板层，撤销不进 edit-ops 栈', () => {
  assert.match(src, /undoRef\.current/, '被删条目面板层缓存');
  assert.match(src, /undoDeleteEntry/, '撤销写回对应 sidecar');
  assert.match(src, /label: '撤销'/, '撤销动作按钮');
  assert.match(src, /action: \{ label: '撤销'/, 'Toast 携带撤销动作');
});

test('TK-83 备注编辑 Esc 取消（书签/标记两处输入框）', () => {
  const esc = src.match(/onKeyDown:[\s\S]{0,200}Escape[\s\S]{0,60}setNoteEdit\(null\)/g) || [];
  assert.equal(esc.length, 2, '书签与标记两处备注输入均接 Esc 取消');
});

test('TK-84 布尔态换 Switch/标准控件，localStorage 持久化保留', () => {
  assert.match(src, /const HostSwitch = hostComp\('Switch'\)/);
  assert.match(src, /HostSwitch[\s\S]{0,200}checked: showExamples/, '宿主 Switch 绑定当前态');
  assert.match(src, /role: 'switch'/, '回退控件 role=switch + aria-checked');
  assert.match(src, /LS\.tocExamples/, '例题行偏好仍持久化');
  assert.doesNotMatch(src, /aria-pressed: showExamples/, '例题开关不再用 aria-pressed 弱语义');
});

test('TK-85 页签/视图组方向键 + Home/End 键盘导航', () => {
  assert.match(src, /const groupKeyNav = useCallback/, '组内键盘导航helper');
  assert.match(src, /e\.key === 'Home'/, 'Home 首项');
  assert.match(src, /e\.key === 'End'/, 'End 末项');
  assert.match(src, /ArrowRight|ArrowDown/, '方向键循环');
  /* 组与 onKeyDown 的邻接关系在空白归一副本上断：窗口仍是 80 字符（实测 28 / 49），判据不变 */
  assert.match(flat, /mlp-tabs'[\s\S]{0,80}onKeyDown: \(e\) => groupKeyNav\(TABS/, '页签组接键盘导航');
  assert.match(flat, /mlp-views'[\s\S]{0,80}onKeyDown: \(e\) => groupKeyNav\(SIDE_VIEWS/, '视图组接键盘导航');
});

test('TK-86 搜索命中键盘遍历（焦点不再搬去侧栏命中行）', () => {
  assert.match(src, /searchBarKeyNav/, '搜索遍历键盘helper');
  assert.match(src, /ArrowLeft|ArrowUp/, '上一处方向键');
  /* UX-7 删掉侧栏命中列表后，.mlp-hitrow 行不存在了，焦点搬迁那两行与行样式一并删除；
   * 判据只盯「查询它的焦点代码」和「它的样式规则」，注释里提到历史不算残留。 */
  assert.doesNotMatch(src, /querySelector\('\.mlp-hitrow/, '不再去侧栏命中行搬焦点');
  assert.doesNotMatch(src, /\.mlp-hitrow\.is-on\{/, '命中行样式规则已删');
});

test('TK-79 错题命名对齐 wrongbook 体系：旧状态符号零残留', () => {
  assert.doesNotMatch(src, /\bsetWrongEntries\b/);
  assert.doesNotMatch(src, /\bsetWrongEntriesError\b/);
  assert.doesNotMatch(src, /\bsetWrongFilter\b/);
  assert.doesNotMatch(src, /\bsetWrongIds\b/);
  assert.doesNotMatch(src, /\bloadWrongEntries\b/);
  assert.match(src, /wrongbookEntries/, '条目集合改名 wrongbookEntries');
  assert.match(src, /wrongbookFilter/, '筛选改名 wrongbookFilter');
  assert.match(src, /wrongbookIds/, '已收录 id 集合改名 wrongbookIds');
});

test('TK-14 客户端读取中央表/能力清单，载荷键与契约对齐', () => {
  assert.match(src, /__MLP_BRIDGE_CONTRACT__/, '同源读取 iframe 挂载的契约中央表');
  assert.match(src, /payload\.capabilities/, 'ready 能力清单入状态');
  /* TK-172（D12-#3）：原来这一条只 match /hasCapability/ 这个符号——符号在定义处就命中，
   * 判定被谁消费完全测不到，把三个入口的判定删掉照样全绿（D12 记的覆盖谎言）。
   * 改成断言真实消费点：每个依赖正文能力的入口各有一处判定，少一处就意味着该能力越界时没人挡。 */
  assert.match(src, /const hasCapability = useCallback\(/, '能力门控 helper 在位，三条入口共用这一份判定');
  for (const [anchor, cap, where] of [
    ['const jumpToBlock = useCallback(', 'jump', '跳转'],
    ['const searchInLecture = useCallback(', 'search', '篇内搜索'],
    ['const markBlock = useCallback(', 'mark', '标记'],
  ]) {
    const body = blockFrom(src, anchor);
    assert.match(
      body,
      new RegExp("if \\(!hasCapability\\('" + cap + "'"),
      where + '入口要真的判能力：正文没声明 ' + cap + ' 时该动作当场拦下，不发请求、不写 sidecar',
    );
  }
  /* 清单来源三级回退真实消费：正文自报 → 活动页签 → 桥契约中央表（缺清单时不裁剪，保留既有行为） */
  assert.match(
    src,
    /const capabilityListFor = useCallback\(/,
    '能力清单取值有单独一份实现（按页签取，避免跨页签误用）',
  );
  assert.match(
    src,
    /contractRef\.current && contractRef\.current\.capabilities/,
    '正文没带清单时回退到中央表登记的能力标志',
  );
  assert.match(src, /send\('pack-sync', \{ pack:/, 'pack-sync 载荷键 pack');
  assert.match(src, /'pack-changed'/, 'pack-changed 监听分支在登记类型内');
});

/* TK-18 / TK-19 跨运行时镜像一致性：client bundle 经宿主种子模块表加载、不能直引共享 Node
 * ESM，内部字面量/归一化函数为镜像；以下断言兜底镜像与共享源不漂移。 */
test('TK-18 难度白名单镜像与共享常量逐字一致，isDifficulty 判定同步', async () => {
  const { helpers } = await loadClientModule();
  assert.deepEqual(helpers.DIFFICULTY, DIFFICULTY);
  for (const d of DIFFICULTY) assert.equal(helpers.isDifficulty(d), true, `${d} 应入白名单`);
  assert.equal(helpers.isDifficulty('unknown'), false);
  assert.equal(helpers.isDifficulty(''), false);
});

/* TK-18 / TK-64（lead 裁决 D80 授权演进，D22/D24/D35/D36 先例）：原断言锁「源码里 if ( 后紧跟字面量
 * 数组」的形态；TK-64 把注入串难度白名单改成占位符 __MLP_WB_DIFF__，组装时按 DIFFICULTY 镜像展开，
 * 于是把源码形态断言换成运行时值断言——求值 WB_INJECT 后串内白名单与共享 DIFFICULTY 逐字一致，比源码
 * 文本更贴近真正注入正文的值。行为断言（命中才写 difficulty）与反副本断言（WB_INJECT 串区内不再有第二份
 * 手写数组）同批补上，覆盖只增不减。 */
test('TK-18 注入脚本难度白名单与共享白名单一致（运行时组装值；桥 iframe 脚本无闭包委托通道）', async () => {
  const { helpers } = await loadClientModule();
  const inject = helpers.WB_INJECT;
  assert.equal(typeof inject, 'string', '接缝上能取到组装后的注入串');
  const m = inject.match(/if \((\[[^\]]+\])\.indexOf\(diff\)/);
  assert.ok(m, '注入串里难度白名单判定在位（数组字面量已按镜像展开）');
  assert.deepEqual(JSON.parse(m[1]), DIFFICULTY, '注入串内白名单与共享 DIFFICULTY 逐字一致');
  /* 行为保留：白名单命中才写 payload.difficulty（非白名单值不落库） */
  assert.match(
    inject,
    /if \(\[[^\]]+\]\.indexOf\(diff\) >= 0\) payload\.difficulty = diff;/,
    '白名单命中才写 difficulty',
  );
  /* 反副本（E18 子集）：WB_INJECT 串区内不得再有第二份手写难度数组；DIFFICULTY 单源镜像在串区外。
   * 串区边界按空白归一副本切（重排前是「const WB_INJECT = 」带尾空格，重排后等号后直接换行）。 */
  const start = flat.indexOf('const WB_INJECT = ');
  const end = flat.indexOf('/* 标记色与右键菜单的样式', start);
  assert.ok(start > 0 && end > start, 'WB_INJECT 串区边界可切');
  assert.match(flat.slice(start, end), /__MLP_WB_DIFF__/, '串区里白名单只留占位符');
  const region = flat.slice(start, end);
  assert.doesNotMatch(region, /["']easy["']|["']medium["']|["']hard["']/, 'WB_INJECT 串区内零手写难度数组');
});

test('TK-64 注入占位符：未注入按镜像展开，注入合法白名单用注入值，非法注入回落镜像', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.WB_DIFF_PLACEHOLDER, '__MLP_WB_DIFF__', '占位符 token 约定');
  assert.deepEqual(helpers.wbDiffWhitelist(helpers.WB_DIFF_PLACEHOLDER), DIFFICULTY, '占位符未替换 → 按镜像展开');
  assert.deepEqual(helpers.wbDiffWhitelist('["easy","hard"]'), ['easy', 'hard'], '合法注入值直接采用');
  assert.deepEqual(helpers.wbDiffWhitelist('not-json'), DIFFICULTY, '非 JSON 注入值回落镜像');
  assert.deepEqual(helpers.wbDiffWhitelist(''), DIFFICULTY, '空注入值回落镜像');
});

test('TK-19 errText 镜像与共享归一化口径一致（Error 取 message / 裸值 String / 空值回空串）', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.errText(new Error('boom')), sharedErrText(new Error('boom')));
  assert.equal(helpers.errText('plain'), sharedErrText('plain'));
  assert.equal(helpers.errText(undefined), sharedErrText(undefined));
  /* EX-3：null / undefined 统一归一为 ''，Error 与裸字符串口径不变 */
  assert.equal(sharedErrText(null), '');
  assert.equal(sharedErrText(undefined), '');
  assert.equal(helpers.errText(null), '');
  assert.equal(helpers.errText(undefined), '');
  assert.equal(sharedErrText(new Error('boom')), 'boom');
  assert.equal(helpers.errText(new Error('boom')), 'boom');
});

test('TK-19/80 版本冲突码与共享业务前缀登记一致', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.REVISION_CONFLICT_CODE, errorCode(PREFIX.BUSINESS, 'revision-conflict'));
});

/* HOSTFIT T-6：书签/标记删除撤销不写盘。恢复条目按 host 白名单归一化，剥离状态对象额外键，
 * 避免 host `_validateEntry` 以额外属性拒绝；撤销条目以 undoRef 缓存为权威来源，缺失时显式报错而非静默返回。 */
test('T-6 撤销恢复：书签条目保留白名单字段、剥离额外键', async () => {
  const { helpers } = await loadClientModule();
  const dirty = {
    id: 'bm-l3-l3-ans-004',
    lecture: 'l3',
    blockId: 'l3-ans-004',
    anchor: 'l3-ans-004',
    title: 'l3-ans-004',
    createdAt: '2026-11-30T18:36:27.173Z',
    note: '备注',
    staleFlag: '不应带回',
    review: { stage: 1 },
  };
  const clean = helpers.normalizeRestoredEntry('bookmark', dirty);
  assert.deepEqual(clean, {
    id: 'bm-l3-l3-ans-004',
    lecture: 'l3',
    blockId: 'l3-ans-004',
    anchor: 'l3-ans-004',
    title: 'l3-ans-004',
    createdAt: '2026-11-30T18:36:27.173Z',
    note: '备注',
  });
});

test('T-6 撤销恢复：标记条目保留 marks 白名单字段、剥离额外键', async () => {
  const { helpers } = await loadClientModule();
  const dirty = {
    id: 'mk-l3-quote-1',
    lecture: 'l3',
    blockId: 'l3-ans-004',
    quote: '原文',
    prefix: '前',
    suffix: '后',
    color: '#4285f4',
    createdAt: '2026-11-30T18:36:27.173Z',
    extra: 'x',
    mastered: false,
  };
  const clean = helpers.normalizeRestoredEntry('mark', dirty);
  assert.deepEqual(clean, {
    id: 'mk-l3-quote-1',
    lecture: 'l3',
    blockId: 'l3-ans-004',
    quote: '原文',
    prefix: '前',
    suffix: '后',
    color: '#4285f4',
    createdAt: '2026-11-30T18:36:27.173Z',
  });
});

test('T-6 撤销恢复：空/非对象或缺 id 归一化为 null，不写回非法条目', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.normalizeRestoredEntry('bookmark', null), null);
  assert.equal(helpers.normalizeRestoredEntry('bookmark', undefined), null);
  assert.equal(helpers.normalizeRestoredEntry('bookmark', 'str'), null);
  assert.equal(helpers.normalizeRestoredEntry('bookmark', { lecture: 'l3' }), null);
  assert.equal(helpers.normalizeRestoredEntry('mark', { id: 'mk-1' }).blockId, undefined);
});

test('T-6 撤销链路：undoRef 为权威来源、缺失显式报错、经 patchSidecar 写回，mark→marks', () => {
  assert.match(src, /const cached = undoRef\.current/, '撤销先读 undoRef 缓存');
  assert.match(src, /const entry = entryArg \|\| \(cached && cached\.entry\) \|\| null/, '闭包实参缺失回退缓存');
  assert.match(src, /未找到被删条目/, '条目缺失时显式报错，不再静默 return');
  assert.match(src, /normalizeRestoredEntry\(kindResolved, entry\)/, '恢复条目先归一化到 host 白名单');
  assert.match(src, /api\.patchSidecar\(sidecarKind, \(data\)/, '撤销经 patchSidecar 走 sidecar put');
  assert.match(src, /kindResolved === 'mark' \? 'marks' : 'bookmarks'/, 'mark 撤销映射 marks 容器');
  assert.match(src, /undoRef\.current = null/, '撤销成功后清缓存');
  /* 宿主 Toast 动作回调键仍对齐 onClick（T-1 回归），内部模型保留 onAction */
  assert.match(
    src,
    /actions: t\.action \? \[\{ label: t\.action\.label, onClick: t\.action\.onAction \}\]/,
    '宿主路径动作键 onClick',
  );
});

/* T-6 撤销写回回归：patchSidecar 恢复条目（缺失才追加）、清 undoRef；全链路 catch + console.error
 * + 失败 Toast 作为永久诊断保留。revision 递增由 host store 乐观并发承载，client 只提交 data。 */
test('T-6 撤销写回：patchSidecar 恢复条目、清缓存，catch 内 console.error + 失败 Toast', () => {
  assert.match(src, /api\.patchSidecar\(sidecarKind, \(data\)/, '撤销经 patchSidecar 走 sidecar put');
  assert.match(src, /data\.entries\.push\(clean\)/, '恢复条目缺失才追加，不重复');
  assert.match(src, /undoRef\.current = null/, '撤销成功后清缓存');
  assert.match(src, /pushToast\('已撤销删除', 'success'\)/, '撤销成功 Toast');
  assert.match(src, /console\.error\('\[mlp\] undo 撤销写回失败', err\)/, 'catch 内 console.error 记录');
  assert.match(src, /pushToast\('撤销失败：' \+ errText\(err\), 'error'\)/, 'catch 推失败 error Toast');
  assert.match(src, /console\.error\('\[mlp\] undo 撤销：未找到被删条目'/, '缺失条目分支 console.error');
  assert.match(src, /console\.error\('\[mlp\] undo 撤销：条目数据不完整'/, '不完整条目分支 console.error');
});

/* HOSTFIT T-7 悬停提示：宿主 Tooltip 可用时包原生气泡并剥离原生 title；缺失环境把 label 落回原生 title。 */
test('T-7 悬停 Tooltip：解析宿主 Tooltip、tip helper 剥离 title、回退落回原生 title', () => {
  assert.match(src, /const HostTooltip = hostComp\('Tooltip'\)/, '解析宿主 Tooltip 组件');
  assert.match(src, /function tip\(label, vnode, side\)/, 'tip 包覆 helper 在位（第三参定气泡方位）');
  assert.match(src, /delete props\.title/, '宿主 Tooltip 可用时剥离原生 title，避免双气泡');
  assert.match(src, /if \(!HostTooltip\) \{[\s\S]{0,160}title: label/, '宿主缺失时 label 落回原生 title');
  assert.match(src, /const TIP_DELAY_MS = 500/, '悬停延时 500ms，与宿主 Tooltip 同口径');
  assert.match(
    flat,
    /label, portal: true, delayMs: TIP_DELAY_MS, side: side \|\| 'bottom'/,
    '气泡挂 body，延时与方位齐宿主',
  );
  assert.match(src, /key: vnode\.key == null/, '列表 map 的 key 随包覆层搬移');
  assert.doesNotMatch(src, /openOnClick/, '已移除点击钉住探针，恢复纯 hover 原生行为');
  assert.doesNotMatch(src, /__mlpTipResolved|tipProbed/, '已移除 resolved 解析探针与全局标志');
  /* 高频悬停面已包覆：阅读组三钮、风格胶囊、明暗、全屏、侧栏视图、重做 footer 三钮 */
  assert.match(flat, /tip\('在当前讲次内搜索关键词，命中会高亮'/, '本篇钮包宿主 Tooltip');
  assert.match(flat, /tip\('为当前位置加书签（可写备注）'/, '书签钮包宿主 Tooltip');
  assert.match(flat, /tip\('列出本篇已有的标记'/, '标记钮包宿主 Tooltip');
  assert.match(flat, /tip\('切换正文明暗'/, '明暗钮包宿主 Tooltip');
  assert.match(flat, /tip\('回到正文这道题'/, '重做 footer 看原题钮包宿主 Tooltip');
  /* 方位：侧栏朝右、状态栏朝上、内容区缺省朝下。窗口沿用重排前的 400 / 260（空白归一后距离只减不增） */
  /* 竖条把手的气泡方位：这次 tip 调用的第三个实参（方位）必须就是 'right'。
   * 只看实参本身，所以 h(Chevron, { dir: 'right' }) 里的方向、把箭头改成 'left'，都不会冒充方位；
   * 方位实参一旦改成 'left' 立刻判红（G7 独立验收拿这条做过定向破坏复现，见
   * evidence/flash-g7/probes/tk85-rail-mutation.mjs）。 */
  const railTipArgs = callArgsAround(src, "'展开目录侧栏'");
  assert.equal(railTipArgs.length, 3, '竖条把手 tip 三个实参：标签 / 按钮 / 方位，实得 ' + railTipArgs.length);
  assert.equal(railTipArgs[2], "'right'", '竖条把手气泡朝右（侧栏导航口径），实得 ' + railTipArgs[2]);
  /* 重排会给参数补尾逗号（`'right',)`），收尾的 `\)` 改成不断言；窗口与起点不变，判据仍是「同一句 tip 的侧向」 */
  assert.match(flat, /tip\('侧栏显示' \+ item\.label,[\s\S]{0,400}'right'/, '侧栏视图钮气泡朝右');
  assert.match(flat, /tip\('收起状态栏',[\s\S]{0,260}'top'/, '状态栏钮气泡朝上');
  /* 原 34 处原生 title 提示已改由宿主 Tooltip 承接（原 title 属性已删除） */
  assert.match(flat, /tip\('跳回正文该块'/, '书签行提示已迁移');
  assert.match(flat, /tip\('删除这条标记（同时拆掉正文高亮）'/, '标记删除提示已迁移');
  assert.match(flat, /tip\('继续上次读到的地方'/, '进度继续提示已迁移');
  assert.match(flat, /tip\('重新取一次汇总'/, '汇总重试提示已迁移');
  /* 筛选下拉（汇总顶栏与各清单筛选条共用 selectOf）同样走宿主气泡 */
  assert.match(flat, /tip\(title, select, 'bottom'\)/, '筛选下拉的提示走宿主 Tooltip');
  assert.doesNotMatch(src, /className: 'mlp-select',\s*\n\s*value,\s*\n\s*title,/, '下拉不再挂原生 title');
  assert.doesNotMatch(src, /title: '跳回正文该块'/, '书签行不再留原生 title');
  assert.doesNotMatch(src, /title: '重新取一次汇总'/, '汇总重试不再留原生 title');
});

/* 正文 iframe 里的悬停气泡：宿主 Tooltip 跨不进文档，共用一份按宿主气泡复刻的 helper。 */
test('正文注入：＋错题本与标记色块共用 __mlpTip 气泡，不再挂原生 title', () => {
  assert.match(flat, /const TIP_SCRIPT = '<script data-mlp-hint="1">/, '共享气泡脚本在位');
  assert.match(src, /window\.__mlpTip = \{ hint: hint, hide: hide \}/, 'helper 暴露 hint/hide');
  assert.match(src, /window\.__mlpTip\.hint\(btn, "加入错题本"\)/, '＋错题本按钮走共享气泡');
  assert.match(src, /window\.__mlpTip\.hint\(el, label\)/, '标记色块走共享气泡');
  assert.match(src, /data-mlp-tip/, '气泡元素标记与样式在位');
  assert.match(src, /--dsw-alias-tooltip-bg/, '气泡读宿主 tooltip 令牌');
  assert.match(src, /\}, 500\);/, '气泡延时 500ms，与宿主同节奏');
  assert.match(flat, /data-mlp-hint="1"[\s\S]{0,200}HINT_INJECT/, 'helper 先于其它注入脚本落位');
  assert.doesNotMatch(src, /b\.title = label/, '色块不再挂原生 title');
  assert.doesNotMatch(src, /tipEl\.setAttribute\("data-mlp-mk-tip"/, '旧的内联气泡实现已收敛到 helper');
});

/* T-7 复发返修：宿主 primitives 晚到注入时不把「取不到」永久缓存为 null，渲染期懒解析 + 轮询重渲染。 */
test('T-7 懒解析：resolvePrimitives/hostComp 每次重取，无一次性顶层缓存，注入后轮询重渲染', () => {
  assert.match(src, /function resolvePrimitives\(\)/, '懒解析 getter 在位');
  assert.match(src, /function hostComp\(name\)/, 'hostComp 按名取宿主组件');
  assert.match(src, /const p = resolvePrimitives\(\)/, 'hostComp 每次经 resolvePrimitives 重取，不缓存 null');
  assert.match(src, /if \(primitives\) return primitives;/, 'resolvePrimitives 仅取到后才缓存，取不到下次再试');
  /* 各消费点在渲染/effect 内局部解析，不再依赖顶层常量 */
  assert.match(src, /const \[hostPoke, setHostPoke\] = useState\(0\)/, 'hostPoke 触发重渲染');
  assert.match(src, /setInterval\(/, 'primitives 晚到时轮询取到后 bump 重渲染');
  /* 各消费点在渲染/effect 内局部解析，不再依赖顶层常量 */
  ['Modal', 'Toast', 'Switch', 'Input', 'Tooltip'].forEach((name) => {
    assert.match(src, new RegExp(`const Host\\w+ = hostComp\\('${name}'\\)`), `${name} 在消费点局部懒解析`);
  });
});

/* 构建版本 stamp：状态栏小字判据，真机据此判定运行代码版本。 */
test('构建版本 stamp：BUILD_STAMP 常量在位并渲染到状态栏', () => {
  assert.match(src, /const BUILD_STAMP = '6622045·lazy4'/, 'stamp 常量在位（6622045·lazy4，正文气泡批次）');
  assert.match(src, /mlp-status-stamp/, 'stamp 渲染到状态栏');
  assert.match(src, /BUILD_STAMP/, 'stamp 文本接到底部状态栏');
});

/* T-8 标记链路：task-18 后选区来自桥快照；失败分支可视化与 marks 白名单不变。 */
test('T-8 标记链路：catch/失败 Toast、桥选区快照、写回白名单条目、临时探针已移除', () => {
  assert.match(src, /console\.error\('\[mlp\] mark 标记失败', err\)/, 'catch 内 console.error 记录');
  assert.match(src, /pushToast\('标记失败：' \+ errText\(err\), 'error'\)/, 'catch 推失败 error Toast');
  assert.match(src, /selRef\.current/, '标记仍以桥上报的选区快照为回退来源（UX-8 起 mark-add 自带选区优先）');
  assert.match(
    src,
    /hasPickedIn \? pickedIn : selRef\.current/,
    'mark-add 携带的当场选区（含纯公式拒绝对象）优先，仅消息未带选区才回退快照',
  );
  /* UX-8：空选区的文案从「快照为空」改成指向真实动作（选中文字再右键），判据同步换词 */
  assert.match(src, /正文里没有可用选区/, '空选区分支推 error Toast');
  assert.doesNotMatch(
    src.slice(
      src.indexOf('const markBlock = useCallback'),
      src.indexOf('Object.assign(panel,', src.indexOf('const markBlock = useCallback')),
    ),
    /contentDocument|readFrameSelection|framePlainText|frameBlockEl/,
    '标记链路不跨 iframe 直读文档/选区',
  );
  assert.match(src, /正文定位不到该块|选区定位不到所属块/, '块定位失败分支推 error Toast');
  assert.match(src, /blockId 为空/, '缺块 id 守卫推 error Toast');
  assert.match(src, /quote 为空/, '缺原文守卫推 error Toast');
  /* 写回归：mutate 向 marks 容器推入白名单条目（id/lecture/blockId/quote/prefix/suffix/color/createdAt） */
  assert.match(src, /await api\.patchSidecar\('marks'/, '标记经 patchSidecar 写回 marks');
  assert.match(src, /lecture: key,/, '条目带讲次键');
  assert.match(src, /blockId: picked\.blockId,/, '条目带块 id');
  assert.match(src, /quote: picked\.quote,/, '条目带选区原文');
  assert.match(src, /color: markColor,/, '条目带标记色（正文浮出的颜色条传入）');
  assert.match(src, /createdAt: nowIso\(\)/, '条目带创建时间');
  /* 临时分段探针与入口探针已移除 */
  assert.doesNotMatch(src, /const seg = \(name/, '分段探针 helper 已移除');
  assert.doesNotMatch(src, /标记触发/, '入口探针 Toast 已移除');
});

/* ═══════ 2026-12-01 审查阶段新增（TK-5 / TK-11）═══════
 * 两份核验卡的核验方法都指向本文件：
 *   TK-5（fe-ux-01 补验证+复现测试，覆盖 D3-#1，P1，未运行验证项）
 *   TK-11（be-code-12 补验证+复现测试，覆盖 D2-#2 / D2-#1 / D2-#4，P1）
 * 断言的都是正确行为：文案指向真实的唯一入口；难度标签四处副本逐字一致。 */

/* 从源码里取一个对象字面量并求值（内容只有字符串键值，安全） */
function objectLiteralAfter(source, needle) {
  const idx = source.indexOf(needle);
  assert.ok(idx >= 0, '找不到锚点：' + needle);
  const start = source.indexOf('{', idx);
  let depth = 0;
  for (let p = start; p < source.length; p += 1) {
    if (source[p] === '{') depth += 1;
    else if (source[p] === '}') {
      depth -= 1;
      if (depth === 0) return new Function('return (' + source.slice(start, p + 1) + ');')();
    }
  }
  throw new Error('对象字面量未闭合：' + needle);
}

/* 取数组字面量并求值（同理，只有字符串/对象键值） */
function arrayLiteralAfter(source, needle) {
  const idx = source.indexOf(needle);
  assert.ok(idx >= 0, '找不到锚点：' + needle);
  const start = source.indexOf('[', idx);
  let depth = 0;
  for (let p = start; p < source.length; p += 1) {
    if (source[p] === '[') depth += 1;
    else if (source[p] === ']') {
      depth -= 1;
      if (depth === 0) return new Function('return (' + source.slice(start, p + 1) + ');')();
    }
  }
  throw new Error('数组字面量未闭合：' + needle);
}

/* 取锚点后紧跟的那个大括号块（含首尾括号），用于「某函数体内有没有某处判定」这类消费点断言。
 * 跳过字符串与注释，按括号配平；TK-172 用它切三个能力门控入口的函数体。 */
function blockFrom(source, anchor) {
  const idx = source.indexOf(anchor);
  assert.ok(idx >= 0, '找不到锚点：' + anchor);
  const start = source.indexOf('{', idx + anchor.length - 1);
  assert.ok(start > idx, '锚点后没跟函数体：' + anchor);
  let depth = 0;
  let quote = '';
  for (let p = start; p < source.length; p += 1) {
    const ch = source[p];
    if (quote) {
      if (ch === '\\') {
        p += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && source[p + 1] === '/') {
      const nl = source.indexOf('\n', p);
      p = nl < 0 ? source.length : nl;
      continue;
    }
    if (ch === '/' && source[p + 1] === '*') {
      const end = source.indexOf('*/', p + 2);
      p = end < 0 ? source.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, p + 1);
    }
  }
  throw new Error('函数体未闭合：' + anchor);
}

/* 取「包含 needle 的那次调用的实参列表」：从 needle 往回找到最近的 `(`，按括号配平取到右括号，
 * 再按顶层逗号切分。字符串与注释跳过、嵌套调用按深度跳过，所以折行怎么变都切得对。
 * 用来断言「某处调用的第 N 个实参是什么字面量」：换折行、改嵌套里的方向都不影响，
 * 只有真的改了那个实参才判红——比「label 之后 N 个字符内出现某个词」的窗口写法咬得住。 */
function callArgsAround(source, needle) {
  const hit = source.indexOf(needle);
  assert.ok(hit >= 0, '找不到 needle：' + needle);
  const open = source.lastIndexOf('(', hit);
  assert.ok(open > 0, 'needle 前没有实参括号：' + needle);

  let depth = 0;
  let quote = '';
  let end = -1;
  for (let p = open; p < source.length; p += 1) {
    const ch = source[p];
    if (quote) {
      if (ch === '\\') {
        p += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && source[p + 1] === '/') {
      const nl = source.indexOf('\n', p);
      p = nl < 0 ? source.length : nl;
      continue;
    }
    if (ch === '/' && source[p + 1] === '*') {
      const close = source.indexOf('*/', p + 2);
      p = close < 0 ? source.length : close + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        end = p;
        break;
      }
    }
  }
  assert.ok(end > open, '实参括号没配平：' + needle);

  const inner = source.slice(open + 1, end);
  const args = [];
  let buf = '';
  let level = 0;
  quote = '';
  for (let p = 0; p < inner.length; p += 1) {
    const ch = inner[p];
    if (quote) {
      buf += ch;
      if (ch === '\\') {
        buf += inner[p + 1] || '';
        p += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') level += 1;
    if (ch === ')' || ch === ']' || ch === '}') level -= 1;
    if (ch === ',' && level === 0) {
      args.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) args.push(buf.trim());
  return args;
}

test('TK-5 标记空态文案：两条空态都指「右键」，不再写「浮出」', () => {
  /* 侧栏「标记」视图空态（client.js:1891） */
  const sidebar = src.match(/'还没有标记：([^']*)'/);
  assert.ok(sidebar, '侧栏标记空态文案在位');
  /* 工具条「本讲标记」下拉空态（client.js:4046） */
  const pop = src.match(/'本篇还没有标记：([^']*)'/);
  assert.ok(pop, '工具条标记下拉空态文案在位');

  const cases = [
    ['侧栏标记视图', sidebar[1]],
    ['工具条本讲标记下拉', pop[1]],
  ];
  for (const [where, text] of cases) {
    assert.match(
      text,
      /右键/,
      where + '空态要说清真实入口是「右键」（MK_INJECT 只在 contextmenu 上建条），实得「' + text + '」',
    );
    assert.doesNotMatch(
      text,
      /浮出/,
      where + '空态不许再写「浮出」：正文选中不再自动浮出颜色条，照此操作什么都不会出现',
    );
  }
});

test('TK-5 唯一建条入口：MK_INJECT 的 contextmenu 分支（右键 + 非折叠选区或已标记）', () => {
  const start = src.indexOf('const MK_INJECT');
  assert.ok(start >= 0, 'MK_INJECT 注入脚本在位');
  const end = src.indexOf("})();</script>';", start);
  assert.ok(end > start, 'MK_INJECT 拼接块可切出');
  const mk = src.slice(start, end);

  assert.match(mk, /document\.addEventListener\("contextmenu"/, '右键菜单是建条入口');
  assert.match(mk, /send\("mark-add"/, '右键选中文字后发 mark-add 建条');
  assert.match(mk, /if \(!mark && !hasSel\) return;/, '既没标记也没选区时不出条');
  assert.match(mk, /data-mlp-mk-bar/, '菜单元素带标记选择器');
  assert.doesNotMatch(mk, /selectionchange/, '正文不监听选区变化：选中不会自动浮出颜色条');
  /* 文案与实现对齐：脚本里的两条气泡文案都写「标记为…」，说明入口是右键选色 */
  assert.match(mk, /标记为绿色/, '色块气泡写「标记为绿色」');
});

test('TK-11 难度标签三处消费逐字一致（client 消费值 ↔ host vendor 镜像）', async () => {
  const vendorConstants = await import('../../src/plugin/math-lecture/vendor/shared/constants.mjs');
  const hostLabel = vendorConstants.DIFFICULTY_LABEL;

  /* client：例题/错题消费 DIFF_LABEL 别名，难度下拉与错题元信息行都从同一镜像派生 */
  const { helpers } = await loadClientModule();
  const clientLabel = helpers.DIFFICULTY_LABEL;
  const clientDigest = helpers.DIGEST_DIFFICULTY;
  /* 错题元信息行按难度分档计数：档位标签取 DIFFICULTY_LABEL，字面量' · 较难 '与 '(byDiff.hard' 相邻 */
  const metaOk =
    src.includes('DIFFICULTY_LABEL.easy') &&
    src.includes('DIFFICULTY_LABEL.medium') &&
    src.includes('DIFFICULTY_LABEL.hard') &&
    src.includes('byDiff.hard');
  assert.ok(metaOk, '错题元信息行按难度分档计数的消费在位');

  assert.deepEqual(Object.keys(clientLabel), Object.keys(hostLabel), '三档枚举键集合一致');
  assert.deepEqual(
    Object.values(clientLabel),
    Object.values(hostLabel),
    'client DIFF_LABEL 与 host DIFFICULTY_LABEL 必须逐字相等：同一道 hard 例题不能在一处叫「较难」、另一处叫「困难」',
  );

  const digestLabels = clientDigest.filter((item) => item.id).map((item) => item.label);
  assert.deepEqual(digestLabels, Object.values(hostLabel), '汇总页难度下拉的标签与 host 逐字一致');

  assert.equal(hostLabel.hard, '较难', '错题元信息行的 hard 档文案与 host 逐字一致');
});

/* ═══════ 批次5a 测试健康卡（TK-173 / TK-176，覆盖 D12-#4 / D12-#7）═══════
 * 两卡都是「断言太松」：TK-173 的镜像断言只比枚举、标签文案不在断言面；TK-176 的跳过清单只做子串
 * match、增删一项也放得过。这里补成逐字相等 + 完整清单，并留一处判红自检，证明比较函数真能报差异。 */

/* 数一个源码里某串出现几次（反副本断言用） */
function countOf(source, needle) {
  return source.split(needle).length - 1;
}

/* 一张标签表与另一张的差异（判红自检用；两边键集合可能不同） */
function labelTableDiff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => a[k] !== b[k]);
}

test('TK-173 难度标签镜像面补全：共享表 ↔ client 消费值 ↔ host vendor 镜像逐字相等，改一侧即判红', async () => {
  const vendorConstants = await import('../../src/plugin/math-lecture/vendor/shared/constants.mjs');
  const hostLabel = vendorConstants.DIFFICULTY_LABEL;
  const { helpers } = await loadClientModule();
  const clientLabel = helpers.DIFFICULTY_LABEL;
  const clientDigest = helpers.DIGEST_DIFFICULTY;
  const shared = DIFFICULTY_LABEL;

  /* ① 键集合覆盖：标签表要把 DIFFICULTY 的每一档都写上，不多也不少，
   *    这样「新增一档难度只改了枚举、标签表没跟」也会红。 */
  assert.deepEqual(Object.keys(shared).sort(), [...DIFFICULTY].sort(), '共享标签表的键集合等于难度枚举');
  assert.deepEqual(Object.keys(clientLabel).sort(), [...DIFFICULTY].sort(), 'client 标签表的键集合等于难度枚举');
  assert.deepEqual(Object.keys(hostLabel).sort(), [...DIFFICULTY].sort(), 'host 标签表的键集合等于难度枚举');
  /* ② 逐字相等：镜像与消费值都等于共享表。改 host 一处而 client 不同步，这里就红。 */
  assert.deepEqual(clientLabel, shared, 'client DIFF_LABEL 与共享标签表逐字相等');
  assert.deepEqual(hostLabel, shared, 'host DIFFICULTY_LABEL 与共享标签表逐字相等');

  /* ③ 汇总页难度下拉：id 按枚举顺序，标签按共享表取值 */
  const withId = clientDigest.filter((item) => item.id);
  assert.deepEqual(
    withId.map((item) => item.id),
    [...DIFFICULTY],
    '汇总下拉的 id 顺序与难度枚举一致',
  );
  assert.deepEqual(
    withId.map((item) => item.label),
    DIFFICULTY.map((d) => shared[d]),
    '汇总下拉每档标签取共享表的值',
  );

  /* ④ 反副本：client 标签镜像只一份定义；host digest 不再保留独立字面量，消费包内 vendor */
  const hostSrc = readFileSync(new URL('../../src/plugin/math-lecture/lib/digest.mjs', import.meta.url), 'utf8');
  assert.equal(countOf(src, 'const DIFFICULTY_LABEL = '), 1, 'client 标签镜像只此一份定义');
  assert.equal(countOf(src, 'const DIFF_LABEL = {'), 0, 'client 不再另写 DIFF_LABEL 字面量');
  assert.equal(countOf(hostSrc, 'const DIFFICULTY_LABEL = '), 0, 'host digest 不再自带标签字面量');

  /* ⑤ 判红自检：只改 host 的 hard 档，比较函数必须报出这一档（否则这条门禁是空转） */
  assert.deepEqual(
    labelTableDiff({ ...hostLabel, hard: '困难' }, shared),
    ['hard'],
    '改 host 一档不同步，比较结果报该档',
  );
  assert.deepEqual(labelTableDiff(hostLabel, shared), [], '未改动的取值不应报差异');
});

test('TK-167/E1 难度标签结构收口：host 委托包内 vendor，client 单镜像派生全部消费', async () => {
  const hostSrc = readFileSync(new URL('../../src/plugin/math-lecture/lib/digest.mjs', import.meta.url), 'utf8');
  assert.match(
    hostSrc,
    /import \{ NOTE_VARIANT, DIFFICULTY_LABEL \} from '\.\.\/vendor\/shared\/constants\.mjs';/,
    'host digest 必须消费包内 vendor 的 DIFFICULTY_LABEL',
  );
  assert.doesNotMatch(hostSrc, /const DIFFICULTY_LABEL = \{/, 'host 不再保留独立标签字面量');
  assert.doesNotMatch(hostSrc, /src\/shared\/constants/, '打包后的 host 不得反指仓库 shared 源');

  assert.match(
    src,
    /const DIFFICULTY_LABEL = \{ easy: '基础', medium: '中等', hard: '较难' \};/,
    'client 只留一张受控标签镜像',
  );
  assert.match(src, /const DIFF_LABEL = DIFFICULTY_LABEL;/, '既有 DIFF_LABEL 消费名收作镜像别名');
  assert.match(
    src,
    /DIFFICULTY\.map\(\(id\) => \(\{ id, label: DIFFICULTY_LABEL\[id\] \}\)\)/,
    '难度下拉从同一镜像派生',
  );
  assert.match(
    src,
    /DIFFICULTY_LABEL\.easy[\s\S]*DIFFICULTY_LABEL\.medium[\s\S]*DIFFICULTY_LABEL\.hard/,
    '错题计数元信息行从同一镜像派生',
  );
  assert.doesNotMatch(src, /const DIFF_LABEL = \{/, '原 DIFF_LABEL 不再另写一份标签表');
  assert.doesNotMatch(src, /\{ id: 'easy', label: '基础' \}/, '难度下拉不再另写标签字面量');

  const { helpers } = await loadClientModule();
  assert.deepEqual(helpers.DIFFICULTY_LABEL, DIFFICULTY_LABEL, '运行时镜像与 shared 权威表逐字一致');
  assert.deepEqual(
    helpers.DIGEST_DIFFICULTY,
    [{ id: '', label: '全部难度' }, ...DIFFICULTY.map((id) => ({ id, label: DIFFICULTY_LABEL[id] }))],
    '下拉运行时值仍含全部项且顺序不变',
  );
});

test('TK-176 纯文本跳过清单补全：完整清单 deepEqual + 每个 token 在正文里有对应物', async () => {
  const { helpers } = await loadClientModule();

  /* ① 镜像与共享单源逐字相等（client 是浏览器 bundle，不能直引共享 ESM，靠这条门禁兜住） */
  assert.equal(
    helpers.PLAINTEXT_SKIP_SELECTOR,
    PLAINTEXT_SKIP_SELECTOR,
    'client 的跳过清单与 src/shared/constants.mjs 的同名常量逐字相等',
  );

  /* ② 拆成 token 后整表 deepEqual：增一项、删一项都改变数组，原先的 /katex|script|fig-frame/
   *    子串 match 都放得过（例如删掉 style 仍然全绿）。 */
  const tokens = helpers.PLAINTEXT_SKIP_SELECTOR.split(',').map((t) => t.trim());
  assert.deepEqual(
    tokens,
    ['.katex', 'script', 'style', '.mlp-fig-frame'],
    '跳过清单是这四项且顺序固定：公式 / 脚本 / 样式 / 插图帧',
  );

  /* ③ 反向断言：清单里写的选择器在正文结构里真有其物，删掉正文那一类时清单会空转 */
  const blockMap = readFileSync(new URL('../../src/template/styles/block-map.json', import.meta.url), 'utf8');
  const chrome = readFileSync(new URL('../../src/template/styles/chrome.template.html', import.meta.url), 'utf8');
  const classTokens = tokens.filter((t) => t.startsWith('.'));
  const tagTokens = tokens.filter((t) => !t.startsWith('.'));
  assert.deepEqual(classTokens, ['.katex', '.mlp-fig-frame'], '类名 token 就是公式与插图帧两类');
  for (const token of classTokens) {
    assert.ok(blockMap.includes(token), '正文样式登记里应能找到 ' + token + '（类名改了清单要跟）');
  }
  for (const tag of tagTokens) {
    assert.ok(chrome.includes('<' + tag), '正文模板里应能找到 <' + tag + '>（标签换了清单要跟）');
  }
});
