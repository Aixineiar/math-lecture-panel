/* W5 / D-27（S-28·U-04）：识别目录单一来源与错误归因。
 * 红前：挂载时 listLectures 的 config 识别报告（空 config → directory-not-found）覆盖状态，
 * 而输入框仍留 LS 保存的有效路径；视图用 report.dir || folder 把有效路径报成不存在；
 * 重开回退到「识别失败（路径无效）」，用户无从知道实际检的是哪个目录。
 * 绿后：非空 LS folder 优先并实际以它识别；为空才用 config；两者皆空=未配置（不是路径无效）；
 * 非空但无效的 LS 如实报指定目录无效且不回落 config；清空后重新回退 config。
 * 全部走内存夹具，不读写真实 data。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 220 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 180 },
  { number: 3, key: 'l3', title: '一元函数微分学的概念', chapterId: 'ch2', outputFile: 'l3.html', blockCount: 200 },
];
const CHAPTERS = [
  { id: 'ch1', title: '极限与连续', lectures: [1, 2] },
  { id: 'ch2', title: '一元微分学', lectures: [3] },
];
const SUCCESS_REPORT = (dir) => ({
  dir,
  lectures: LECTURES,
  ignored: [],
  chapters: CHAPTERS,
  readBytes: 100,
  skipped: 0,
});
const CONFIG_SUCCESS = {
  dir: 'src/lectures',
  lectures: LECTURES,
  ignored: [],
  chapters: CHAPTERS,
  readBytes: 100,
  skipped: 0,
};
const CONFIG_EMPTY_ERROR = {
  dir: '',
  lectures: [],
  ignored: [],
  chapters: [],
  readBytes: 0,
  skipped: 0,
  error: 'directory-not-found',
};
const ERRS = {
  dir: '',
  lectures: [],
  ignored: [],
  chapters: [],
  readBytes: 0,
  skipped: 0,
  error: 'directory-not-found',
};

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

/* RecognitionReport 是 memo 子组件，夹具不展开；直接调用其纯渲染体取识别页文案。 */
function recognitionViewText(fx) {
  const node = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'RecognitionReport');
  if (!node) return '';
  const out = node.type(node.props || {});
  return walk(out)
    .map((n) => (n && n.text != null ? n.text : ''))
    .join('');
}

async function waitFor(fx, pred, label) {
  for (let i = 0; i < 80; i += 1) {
    if (pred()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
    fx.render();
  }
  assert.fail('waitFor 超时：' + label);
}

function makeFx(t, options) {
  const calls = [];
  const fx = createPanelFixture({
    storage: options.storage || {},
    api: {
      async listLectures() {
        calls.push(['listLectures']);
        return { index: { lectures: LECTURES, chapters: CHAPTERS }, recognition: options.hostRecognition };
      },
      async recognizeFolder(dir) {
        calls.push(['recognizeFolder', dir]);
        return options.recognize ? options.recognize(dir) : SUCCESS_REPORT(dir);
      },
    },
  });
  t.after(() => fx.dispose());
  return { fx, calls };
}

test('W5 D-27：LS folder 非空且有效时优先——挂载实际识别 LS 目录，不显示 config 的失败', async (t) => {
  const { fx, calls } = makeFx(t, {
    storage: { 'mlp.panel.dir': 'D:/notes/valid' },
    hostRecognition: CONFIG_EMPTY_ERROR,
    recognize: (dir) => (dir === 'D:/notes/valid' ? SUCCESS_REPORT(dir) : Object.assign({}, ERRS, { dir })),
  });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  await waitFor(fx, () => !!panelOf(fx).recognition && panelOf(fx).recognition.source === 'ls', 'LS 识别完成');
  assert.ok(
    calls.some((c) => c[0] === 'recognizeFolder' && c[1] === 'D:/notes/valid'),
    '挂载即用 LS 覆盖值调用 recognizeFolder',
  );
  const rec = panelOf(fx).recognition;
  assert.equal(rec.source, 'ls', '来源标为 LS 覆盖');
  assert.equal(rec.error, undefined, '有效 LS 路径不报错');
  assert.equal(rec.lectures.length, 3, '识别结果使用 LS 目录报告');
  assert.match(fx.text(), /已识别 3 讲/, '状态栏显示 LS 识别成功，而不是 config 的失败');
  assert.equal(/识别失败/.test(fx.text()), false, '不出现 config 空目录导致的识别失败');
  panelOf(fx).switchSideView('recognition');
  fx.render();
  const viewText = recognitionViewText(fx);
  assert.match(viewText, /来源：面板保存的识别目录/);
  assert.equal(/文件夹不存在或路径无效/.test(viewText), false, '不再把有效路径报成不存在');
});

test('W5 D-27：LS 非空但无效时如实报指定目录无效，不静默回落有效 config', async (t) => {
  const { fx, calls } = makeFx(t, {
    storage: { 'mlp.panel.dir': 'D:/notes/missing' },
    hostRecognition: CONFIG_SUCCESS,
    recognize: (dir) => Object.assign({}, ERRS, { dir }),
  });
  fx.render();
  await fx.settle();
  await waitFor(fx, () => !!panelOf(fx).recognition && panelOf(fx).recognition.source === 'ls', 'LS 失败报告回填');
  assert.deepEqual(
    calls.filter((c) => c[0] === 'recognizeFolder').map((c) => c[1]),
    ['D:/notes/missing'],
    '只检测 LS 路径，不悄悄改用 config 目录',
  );
  const rec = panelOf(fx).recognition;
  assert.equal(rec.source, 'ls');
  assert.equal(rec.error, 'directory-not-found');
  assert.match(fx.text(), /识别失败（指定目录不存在或路径无效）/);
  assert.equal(/已识别 \d+ 讲/.test(fx.text()), false, '不显示 config 的成功计数');
  panelOf(fx).switchSideView('recognition');
  fx.render();
  const viewText = recognitionViewText(fx);
  assert.match(viewText, /指定的识别目录不存在或路径无效：D:\/notes\/missing/);
  assert.equal(/配置的识别目录/.test(viewText), false, '错误归因指向指定目录');
});

test('W5 D-27：无 LS 覆盖时用 config；清空覆盖后回退 config', async (t) => {
  const { fx, calls } = makeFx(t, {
    hostRecognition: CONFIG_SUCCESS,
    recognize: (dir) => {
      if (!dir) return SUCCESS_REPORT('src/lectures');
      return Object.assign({}, ERRS, { dir });
    },
  });
  fx.render();
  await fx.settle();
  await waitFor(fx, () => !!panelOf(fx).recognition, 'config 识别报告就位');
  let rec = panelOf(fx).recognition;
  assert.equal(rec.source, 'config');
  assert.equal(rec.error, undefined);
  assert.match(fx.text(), /已识别 3 讲/);
  /* ST-55 后 listLectures 的 recognition 只是不含 lectures 的脱敏元信息；无 LS 覆盖时挂载要无参
   * 调一次 recognizeFolder()（走 Host 活动工作区默认目录）才能拿到完整报告（识别讲数/未构建提示）。 */
  assert.deepEqual(
    calls.filter((c) => c[0] === 'recognizeFolder'),
    [['recognizeFolder', undefined]],
    '无 LS 覆盖时挂载向 Host 默认目录取一次完整识别报告；不再依赖 listLectures 的脱敏元信息当完整报告',
  );

  /* 用户输入无效覆盖并识别 → LS 来源错误，不回退 config */
  let panel = panelOf(fx);
  panel.setFolder('D:/notes/bad');
  fx.render();
  /* 本轮 render 后的 recognize 闭包已捕获 folder='D:/notes/bad'，直接调用真实回调。 */
  panel = panelOf(fx);
  await panel.recognize();
  fx.render();
  await fx.settle();
  rec = panelOf(fx).recognition;
  assert.equal(rec.source, 'ls', '输入非空并识别后成为 LS 覆盖');
  assert.equal(rec.error, 'directory-not-found');
  assert.match(fx.text(), /识别失败（指定目录不存在或路径无效）/);
  assert.equal(fx.storage.getItem('mlp.panel.dir'), 'D:/notes/bad', 'LS 保存用户指定的覆盖值');

  /* 清空输入并识别 → LS 覆盖清空，回退 config 成功 */
  panel = panelOf(fx);
  panel.setFolder('');
  fx.render();
  panel = panelOf(fx);
  await panel.recognize();
  fx.render();
  await fx.settle();
  rec = panelOf(fx).recognition;
  assert.equal(rec.source, 'config', '清空 LS 后回退 config 来源');
  assert.equal(rec.error, undefined);
  assert.match(fx.text(), /已识别 3 讲/);
  assert.equal(fx.storage.getItem('mlp.panel.dir'), '', '空输入清空 LS 覆盖值');
  assert.equal(calls.filter((c) => c[0] === 'recognizeFolder').length, 3, '挂载默认目录 1 次 + 两次主动识别各 1 次');
});

test('W5 D-27：LS 与 config 皆空=未配置，不报「路径无效」，文案/状态/重识别 toast 一致', async (t) => {
  const { fx } = makeFx(t, {
    hostRecognition: CONFIG_EMPTY_ERROR,
    recognize: () => Object.assign({}, CONFIG_EMPTY_ERROR),
  });
  fx.render();
  await fx.settle();
  await waitFor(fx, () => !!panelOf(fx).recognition, '未配置报告就位');
  const panel = panelOf(fx);
  assert.equal(panel.recognition.source, 'none');
  assert.match(fx.text(), /未配置识别目录/);
  assert.equal(/识别失败（路径无效）/.test(fx.text()), false, '不再笼统显示路径无效');
  panel.switchSideView('recognition');
  fx.render();
  const viewText = recognitionViewText(fx);
  assert.match(viewText, /尚未配置识别目录：请在上方「讲义原始文件夹」填写目录/);
  assert.equal(/不存在或路径无效/.test(viewText), false, '未配置不当成路径不存在');

  await panelOf(fx).recognize();
  fx.render();
  await fx.settle();
  assert.equal(panelOf(fx).recognition.source, 'none');
  const toasts = panelOf(fx).toasts.map((item) => String(item.text));
  assert.ok(
    toasts.some((text) => /识别失败：尚未配置识别目录/.test(text)),
    '未配置时 re-recognize 的 toast 是明确未配置：' + toasts.join(' | '),
  );
});
