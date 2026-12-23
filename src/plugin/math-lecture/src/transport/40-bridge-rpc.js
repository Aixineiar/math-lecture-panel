/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/*__MLP_AI_BUS_IMPLEMENTATION__*/
const MATH_LECTURE_OPERATION_SPECS = /*__MLP_OPERATION_SPECS__*/ [];

/* 桥中央表投影（task-18）：ready.capabilities 之外，client 侧也可用这份单源判断消息面。 */
const CLIENT_BRIDGE_CONTRACT = /*__MLP_CLIENT_BRIDGE_CONTRACT__*/ null;

function createPanelOperationBus({ rpc, handlers }) {
  const delegate = handlers || {};
  return createAiBus(
    MATH_LECTURE_OPERATION_SPECS.map((operation) => ({
      ...operation,
      handler: async (params, env) => {
        if (operation.home === 'client') {
          const handler = delegate[operation.name];
          if (typeof handler !== 'function') {
            throw new OperationError('client-unavailable', `panel handler is unavailable for ${operation.name}`);
          }
          return handler(params, env);
        }
        const result = await rpc(operation, params, env);
        if (result && result.v === 1 && result.ok === false) {
          throw new OperationError(result.error.reason, result.error.message, result.error.details);
        }
        return result && result.v === 1 && result.ok === true ? result.data : result;
      },
    })),
  );
}

function createUnsupportedClientHandlers() {
  const names = MATH_LECTURE_OPERATION_SPECS.filter((operation) => operation.home === 'client').map(
    (operation) => operation.name,
  );
  return Object.fromEntries(
    names.map((name) => [
      name,
      () => {
        throw new OperationError('capability-unsupported', `client capability is unavailable for ${name}`);
      },
    ]),
  );
}

let activePanelOperationBus = null;
function setActivePanelOperationBus(bus) {
  activePanelOperationBus = bus || null;
}
function getActivePanelOperationBus() {
  return activePanelOperationBus;
}

/* RPC只有client→host方向，消费者用长轮询拉取意图，在本地bus执行后回ack。
 * 网关按描述符 parameters 的名序校验实参个数：调用一律展开位置实参，整包对象只算一个。 */
function createIntentConsumer(api, getBus, options = {}) {
  const waitMs = options.waitMs === undefined ? 25000 : options.waitMs;
  const retryMs = options.retryMs === undefined ? 1000 : options.retryMs;
  let running = false;
  let stopped = false;
  let retryTimer = null;
  /* stop() 可能在退避期内到来：把 delay 的 resolve 挂在这里，stop 主动兑现。
   * 只 clearTimeout 不兑现 promise 的话，loop 会卡在 await 上，settled() 要等满
   * retryMs（长退避下等同永久挂起）。 */
  let pendingDelayResolve = null;
  let sinceSeq = 0;
  let loopTask = null;
  const delay = () =>
    new Promise((resolve) => {
      pendingDelayResolve = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        pendingDelayResolve = null;
        resolve();
      }, retryMs);
    });
  async function loop() {
    while (running && !stopped) {
      try {
        const page = await api.call('intentPoll', sinceSeq, waitMs, 32);
        if (!running || stopped) break;
        sinceSeq = page && Number.isInteger(page.nextSeq) ? page.nextSeq : sinceSeq;
        for (const item of (page && page.items) || []) {
          if (!running || stopped) break;
          if (item.kind !== 'intent') continue;
          const bus = getBus();
          let result;
          if (!bus) {
            result = {
              v: 1,
              ok: false,
              op: item.op,
              data: null,
              error: {
                code: 'gateway/internal',
                reason: 'client-unavailable',
                message: 'panel is not mounted',
                retryable: true,
                details: { reason: 'client-unavailable' },
              },
              diagnostics: {},
            };
          } else {
            result = await bus.dispatch({ v: 1, op: item.op, params: item.params || {}, ctx: { caller: 'intent' } });
          }
          await api.call('intentAck', item.seq, result);
        }
      } catch {
        if (!running || stopped) break;
        await delay();
        /* stop() 在退避期内兑现 promise 后在这里收口：不再进入下一轮 */
        if (!running || stopped) break;
      }
    }
  }
  return {
    start() {
      if (!running && !stopped) {
        running = true;
        loopTask = loop();
      }
      return Promise.resolve(this);
    },
    stop() {
      stopped = true;
      running = false;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      /* 兑现退避 promise：把 loop 从 await delay() 里放出来，由上面的 stopped 判断收口 */
      if (pendingDelayResolve) {
        const resolveDelay = pendingDelayResolve;
        pendingDelayResolve = null;
        resolveDelay();
      }
    },
    async settled() {
      if (loopTask) await loopTask;
    },
    stats() {
      return { running, stopped, sinceSeq, hasRetryTimer: !!retryTimer };
    },
  };
}

/* ST-57 3c（D60）：宿主写操作会发 data.* 事件，面板挂载后长轮询 event.poll 取走，
 * 按 topic 交给 onEvent 刷新对应视图。语义与 createIntentConsumer 同口径：
 * start 幂等、stop 兑现退避 promise、settled 等循环真正退出；错误退避后重试，
 * 单条事件或 onEvent 抛错都不打断循环。事件页来自 intentQueue.pollEvents，
 * 形态是 { events, nextSeq, overflow, waitedMs }，逐条 item 带 topic/payload。 */
function createEventConsumer(api, onEvent, options = {}) {
  const waitMs = options.waitMs === undefined ? 25000 : options.waitMs;
  const retryMs = options.retryMs === undefined ? 1000 : options.retryMs;
  const limit = options.limit === undefined ? 50 : options.limit;
  const topics = Array.isArray(options.topics) && options.topics.length ? options.topics.slice() : ['data.*'];
  let running = false;
  let stopped = false;
  let retryTimer = null;
  /* 与 createIntentConsumer 同一退避口径：stop() 可能在退避期内到来，这里把 delay 的
   * resolve 挂住，stop 主动兑现，否则 settled() 要等满 retryMs。 */
  let pendingDelayResolve = null;
  let sinceSeq = 0;
  let loopTask = null;
  const delay = () =>
    new Promise((resolve) => {
      pendingDelayResolve = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        pendingDelayResolve = null;
        resolve();
      }, retryMs);
    });
  async function loop() {
    while (running && !stopped) {
      try {
        /* 网关按描述符 parameters 的名序校验实参个数：event.poll 的四个参数逐个位置传。 */
        const page = await api.call('eventPoll', sinceSeq, topics, waitMs, limit);
        if (!running || stopped) break;
        if (page && Number.isInteger(page.nextSeq)) sinceSeq = page.nextSeq;
        const items = page && (Array.isArray(page.events) ? page.events : Array.isArray(page.items) ? page.items : []);
        for (const item of items) {
          if (!running || stopped) break;
          try {
            await onEvent(item);
          } catch {
            /* 单条事件处理失败（路由或 loader 抛错）不得打断循环 */
          }
          if (!running || stopped) break;
        }
      } catch {
        if (!running || stopped) break;
        await delay();
        /* stop() 在退避期内兑现 promise 后在这里收口：不再进入下一轮 */
        if (!running || stopped) break;
      }
    }
  }
  return {
    start() {
      if (!running && !stopped) {
        running = true;
        loopTask = loop();
      }
      return Promise.resolve(this);
    },
    stop() {
      stopped = true;
      running = false;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      /* 兑现退避 promise：把 loop 从 await delay() 里放出来，由上面的 stopped 判断收口 */
      if (pendingDelayResolve) {
        const resolveDelay = pendingDelayResolve;
        pendingDelayResolve = null;
        resolveDelay();
      }
    },
    async settled() {
      if (loopTask) await loopTask;
    },
    stats() {
      return { running, stopped, sinceSeq, hasRetryTimer: !!retryTimer };
    },
  };
}

function createBridge(getFrame) {
  const listeners = {
    ready: [],
    progress: [],
    viewport: [],
    selection: [],
    packChanged: [],
    wrongbookAdd: [],
    markAdd: [],
    markRemove: [],
    digestOpen: [],
    panelEvent: [],
  };
  const pending = new Map();
  let seq = 0;
  let bound = false;

  function on(ev) {
    const frame = getFrame();
    if (!frame || !frame.contentWindow) return;
    if (ev.source !== frame.contentWindow) return;
    const d = ev.data;
    if (!d || d.channel !== CHANNEL || d.version !== VERSION) return;
    if (d.type === 'reply' && d.id && pending.has(d.id)) {
      const entry = pending.get(d.id);
      pending.delete(d.id);
      clearTimeout(entry.timer);
      entry.resolve(d.payload || {});
      return;
    }
    /* 回调里再出错也不能让异常冒到宿主窗口：message 监听里抛出的错误是未捕获错误，
     * 会把整个宿主界面带下去（面板黑屏）。这里一律吞下并留日志。 */
    try {
      if (d.type === 'ready') listeners.ready.forEach((fn) => fn(d.payload || {}));
      else if (d.type === 'progress') listeners.progress.forEach((fn) => fn(d.payload || {}));
      else if (d.type === 'viewport') listeners.viewport.forEach((fn) => fn(d.payload || {}));
      /* 正文选区由桥在本页序列化后上报；面板只记快照，不再跨 iframe 直读 document/selection */
      else if (d.type === 'selection') listeners.selection.forEach((fn) => fn(d.payload || {}));
      else if (d.type === 'pack-changed') listeners.packChanged.forEach((fn) => fn(d.payload || {}));
      /* 正文按钮发起的请求：payload 里只有 blockId/label/difficulty，回包用 reply 带同一个 id */
      else if (d.type === 'wrongbook-add') listeners.wrongbookAdd.forEach((fn) => fn(d.payload || {}, d.id || ''));
      /* 正文右键菜单：mark-add 带 color（右击选区）或 markId+color（右击已有标记改色）；
       * mark-remove 带 markId（右击已有标记删除） */
      else if (d.type === 'mark-add') listeners.markAdd.forEach((fn) => fn(d.payload || {}, d.id || ''));
      else if (d.type === 'mark-remove') listeners.markRemove.forEach((fn) => fn(d.payload || {}, d.id || ''));
      /* 汇总题目块点击与页内点击/Escape：由桥转成结构化事件 */
      else if (d.type === 'digest-open') listeners.digestOpen.forEach((fn) => fn(d.payload || {}));
      else if (d.type === 'panel-event') listeners.panelEvent.forEach((fn) => fn(d.payload || {}));
    } catch (err) {
      console.error('[mlp] 桥回调异常：', err);
    }
  }
  function send(type, payload) {
    const frame = getFrame();
    if (!frame || !frame.contentWindow) return false;
    frame.contentWindow.postMessage({ channel: CHANNEL, version: VERSION, type, payload: payload || {} }, '*');
    return true;
  }

  /* 应答 iframe 发起的请求（wrongbook-add）：type=reply，id 原样带回 */
  function replyTo(id, payload) {
    const frame = getFrame();
    if (!id || !frame || !frame.contentWindow) return false;
    frame.contentWindow.postMessage(
      { channel: CHANNEL, version: VERSION, type: 'reply', id, payload: payload || {} },
      '*',
    );
    return true;
  }

  /* 带 id 的请求：桥在回包时按 id 命中。超时返回 null，不抛错。 */
  function request(type, payload, timeoutMs) {
    const frame = getFrame();
    if (!frame || !frame.contentWindow) return Promise.resolve(null);
    seq += 1;
    const id = 'p' + seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, timeoutMs || 3000);
      pending.set(id, { resolve, timer });
      frame.contentWindow.postMessage({ channel: CHANNEL, version: VERSION, type, id, payload: payload || {} }, '*');
    });
  }

  return {
    bind() {
      if (!bound) {
        window.addEventListener('message', on);
        bound = true;
      }
    },
    unbind() {
      if (bound) {
        window.removeEventListener('message', on);
        bound = false;
      }
    },
    /* 关页签/卸载时把在飞请求一并作废（清定时器、按超时口径回 null），
     * 否则关闭页签后那些 request 还要各自等到 2-5s 超时才放手 */
    dispose() {
      pending.forEach((entry) => {
        clearTimeout(entry.timer);
        entry.resolve(null);
      });
      pending.clear();
      if (bound) {
        window.removeEventListener('message', on);
        bound = false;
      }
    },
    send,
    replyTo,
    request,
    onReady(fn) {
      listeners.ready.push(fn);
    },
    onProgress(fn) {
      listeners.progress.push(fn);
    },
    onViewport(fn) {
      listeners.viewport.push(fn);
    },
    onSelection(fn) {
      listeners.selection.push(fn);
    },
    onPackChanged(fn) {
      listeners.packChanged.push(fn);
    },
    onWrongbookAdd(fn) {
      listeners.wrongbookAdd.push(fn);
    },
    onMarkAdd(fn) {
      listeners.markAdd.push(fn);
    },
    onMarkRemove(fn) {
      listeners.markRemove.push(fn);
    },
    onDigestOpen(fn) {
      listeners.digestOpen.push(fn);
    },
    onPanelEvent(fn) {
      listeners.panelEvent.push(fn);
    },
  };
}

/* 一个页签都没有时的空桥：所有调用都安全落空，面板代码不必处处判空 */
const NO_BRIDGE = {
  bind() {},
  unbind() {},
  send() {
    return false;
  },
  replyTo() {
    return false;
  },
  request() {
    return Promise.resolve(null);
  },
  onReady() {},
  onProgress() {},
  onViewport() {},
  onSelection() {},
  onPackChanged() {},
  onWrongbookAdd() {},
  onDigestOpen() {},
  onPanelEvent() {},
};

/* ── Host 命名空间登记 ──
 * 宿主的 TypertRemoteService 只让 Gateway 认识 mathLecture/* 这些端点，
 * 浏览器侧 ctx.remote.mathLecture 由 Client 自己 $mount 一份描述符装出来。
 * 描述符只负责登记与转发，参数编解码仍由 Host 从方法签名反射（SRC JSON 通道），
 * 因此这里的 codec.create 不参与取值；方法名与参数名须与 host/index.js 逐字一致。
 *
 * TK-58（冻结口径）：下面这张表就是面板侧挂载的 RPC wire 面，共 12 个方法，改表要先过卡与
 * lead 授权。与 host markRemote 登记表的差集恰为 searchFulltext——host 实现完整、面板未挂载，
 * 处置随跨讲全文搜索那项一起走；差集由 tests/client/tk120-restore-allowed.test.mjs 门禁锁住，
 * 改表会判红。readBlock 只有描述符、createApi 里没有对应入口，面板零消费；接线或删除本体
 * 属 TK-184（6a）。 */
// prettier-ignore
const REMOTE_METHODS = {
  listLectures: [],
  readLecture: ['key'],
  readLectureFile: ['key'],
  readBlock: ['key', 'blockId'],
  query: ['text'],
  listExamples: ['filter'],
  wrongbookSummary: [],
  readSidecar: ['kind'],
  writeSidecar: ['kind', 'data', 'expectedRevision'],
  recognizeFolder: ['dir'],
  renderDigest: ['filter'],
  renderDigestChunk: ['cursor'],
};

/* 工作区 UI 专用 RPC（多工作区，design §3.3）：不进上面的冻结表 REMOTE_METHODS（70 条注册表投影），
 * 也不进 ALL_MATH_LECTURE_OPERATION_SPECS / AI 工具面；Host 侧由 markRemote 单独登记这两个方法。
 * 面板只经外层 WorkspaceHost 的 bootstrap api 调它们（listWorkspaces / switchWorkspace）。 */
const WORKSPACE_REMOTE_METHODS = { listWorkspaces: [], switchWorkspace: ['id'] };
/* 浏览器侧 $mount 的描述符 = 冻结面板表 + 工作区 UI 两条（后者追加在尾部，不改旧表键序/条数）。 */
const PANEL_REMOTE_METHODS = Object.assign({}, REMOTE_METHODS, WORKSPACE_REMOTE_METHODS);

function remoteParameter(name) {
  return {
    name,
    wire: name,
    source: 'json',
    codec: {
      mode: 'strict',
      typeSymbol: '@local/math-lecture-panel#src-json',
      create: () => ({}),
    },
  };
}

const MATH_LECTURE_REMOTE = {
  package: '@local/math-lecture-panel',
  descriptors: Object.keys(PANEL_REMOTE_METHODS).map((method) => ({
    id: '@local/math-lecture-panel#mathLecture/' + method,
    service: 'mathLecture',
    namespace: 'mathLecture',
    method,
    invocation: { kind: 'direct' },
    parameters: PANEL_REMOTE_METHODS[method].map(remoteParameter),
    result: { mode: 'src-json' },
  })),
};

let remoteMountError = '';

/* ── 数据访问 ── */
function createApi(ctx) {
  /* 代际生命周期（多工作区，design §5.2）：WorkspaceHost 切区时先 close() 旧 api，再 drain() 等在飞调用。
   * close() 之后所有 call / patchSidecar 直接以 code='workspace-switched' 拒绝，不再触达网关；
   * drain() 计入非长轮询的普通 call 与 patchSidecar 的整段（读 revision → 改 → 写 → 冲突重试），
   * 长轮询（intentPoll / eventPoll）不计：旧消费者随面板卸载 stop，旧队列由 Host 切区时 dispose。
   * 旧面板的残余闭包（冲突重试、后续 loader、定时器）因此无法把旧工作区的写带进新工作区。 */
  let workspaceClosed = false;
  let callsInFlight = 0;
  let patchSegments = 0;
  const drainWaiters = [];
  function workspaceSwitchedError() {
    const error = new Error('工作区已切换，旧面板请求已作废');
    error.code = 'workspace-switched';
    error.reason = 'workspace-switched';
    return error;
  }
  function notifyDrain() {
    if (!workspaceClosed || callsInFlight > 0 || patchSegments > 0) return;
    const waiters = drainWaiters.splice(0, drainWaiters.length);
    waiters.forEach((resolve) => resolve());
  }
  function svc() {
    /* 运行时命名空间无法写进静态 inject，用 ctx.get 按关联服务键读取
     * （DSH 0.4.0-alpha.1 / Cordis 4.2 起为 remote:<namespace>），取不到再退回 ctx.remote。
     * ctx.remote.mathLecture 属性访问写法保持不变；旧的 remote.<namespace> 键已按升级指南迁移。 */
    try {
      const mounted = typeof ctx.get === 'function' ? ctx.get('remote:mathLecture') : undefined;
      if (mounted) return mounted;
    } catch {
      /* ctx.get 自身异常：走下面的后备路径（ctx.remote） */
    }
    try {
      const r = ctx.remote;
      return r && r.mathLecture ? r.mathLecture : null;
    } catch {
      /* ctx.remote 结构异常：按服务未就绪处理，调用方走 pending 分支 */
      return null;
    }
  }
  /* allowClosed 只给「close 之前已经进入」的 patchSidecar 内部两步用：整段在飞期间允许把
   * 已开始的读→改→写做完（drain 等它落完才放行 switchWorkspace）；其余所有 call（包括 close 后
   * 残余闭包发起的任何调用）一律同步拒绝，不发 RPC。 */
  async function invoke(method, args, allowClosed) {
    if (workspaceClosed && !allowClosed) throw workspaceSwitchedError();
    const s = svc();
    if (!s || typeof s[method] !== 'function') throw new Error('mathLecture 服务未就绪');
    const tracked = method !== 'intentPoll' && method !== 'eventPoll';
    if (tracked) callsInFlight += 1;
    try {
      const result = await s[method](...args);
      if (result && result.ok === false) {
        /* 保留 RPC 错误码供版本冲突等分类判定（TK-19/80）；文案归一化走 errText。 */
        const rpcErr = new Error((result.error && result.error.message) || '调用失败');
        rpcErr.code = result.error && result.error.code;
        rpcErr.details = result.error && result.error.details;
        rpcErr.reason = (result.error && result.error.reason) || (rpcErr.details && rpcErr.details.reason);
        throw rpcErr;
      }
      return result && 'value' in result ? result.value : result;
    } finally {
      if (tracked) {
        callsInFlight -= 1;
        notifyDrain();
      }
    }
  }
  async function call(method, ...args) {
    return invoke(method, args, false);
  }
  /* sidecar 乐观并发：读 revision → 改 → 带 revision 写；冲突时重读再试，最多 3 次。
   * 三次都撞上说明另一处正在连着写，抛一句能懂的话：再点一次即可。
   * 整段计入 patchSegments：切区 drain 要等「读 → 改 → 写」全部落完，不能只等单个 RPC。
   * 入口先检查 close（close 之后新发起的 patch 一律拒绝）；入口之后 close 到来，这一段仍
   * 允许做完（invoke allowClosed），保证在飞保存不会写一半，也不会越过 switchWorkspace。 */
  async function patchSidecar(kind, mutate) {
    if (workspaceClosed) throw workspaceSwitchedError();
    patchSegments += 1;
    try {
      const attempts = 3;
      let lastError = null;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const current = await invoke('readSidecar', [kind], true);
        const draft = JSON.parse(JSON.stringify(current || {}));
        const next = mutate(draft) || draft;
        try {
          return await invoke('writeSidecar', [kind, next, current ? current.revision : null], true);
        } catch (err) {
          lastError = err;
          /* 不是版本冲突（数据本身或服务出错）时重试没有意义，原样抛出；
           * 先认错误码，回落文案正则（host 侧冲突码 math-lecture/revision-conflict）。 */
          if (err.code !== REVISION_CONFLICT_CODE && !/revision|conflict/i.test(errText(err))) break;
        }
      }
      const text = errText(lastError);
      if (lastError && lastError.code !== REVISION_CONFLICT_CODE && !/revision|conflict/i.test(text)) {
        throw lastError || new Error('sidecar 写入失败');
      }
      const error = new Error(
        '保存冲突：同一份数据刚被另一处写入，已自动重试 ' + attempts + ' 次仍未成功。请再点一次。',
      );
      error.cause = lastError;
      throw error;
    } finally {
      patchSegments -= 1;
      notifyDrain();
    }
  }
  /* 关闭旧代际：幂等；此后 call / patchSidecar 同步拒绝，残留的异步闭包也发不出任何 RPC。 */
  function close() {
    if (workspaceClosed) return;
    workspaceClosed = true;
    notifyDrain();
  }
  /* 等旧代际所有在飞的非长轮询 call 与整段 patchSidecar 结束（长轮询不计）。 */
  function drain() {
    if (!workspaceClosed) return Promise.resolve();
    if (callsInFlight === 0 && patchSegments === 0) return Promise.resolve();
    return new Promise((resolve) => {
      drainWaiters.push(resolve);
    });
  }
  return {
    call,
    listLectures: () => call('listLectures'),
    readLecture: (key) => call('readLecture', key),
    readLectureFile: (key) => call('readLectureFile', key),
    query: (text) => call('query', text),
    listExamples: (filter) => call('listExamples', filter || {}),
    /* 汇总：一次回全文或首片；分片时用 nextCursor 续片，末片 html 已带文档尾 */
    renderDigest: (filter) => call('renderDigest', filter || {}),
    renderDigestChunk: (cursor) => call('renderDigestChunk', cursor),
    wrongbookSummary: () => call('wrongbookSummary'),
    recognizeFolder: (dir) => call('recognizeFolder', dir),
    readSidecar: (kind) => call('readSidecar', kind),
    patchSidecar,
    /* 工作区 UI 专用 RPC：只有外层 WorkspaceHost 消费（不进 REMOTE_METHODS / AI 工具面） */
    listWorkspaces: () => call('listWorkspaces'),
    switchWorkspace: (id) => call('switchWorkspace', id),
    /* 代际生命周期：切区前 close 旧 api → 卸载旧面板 → drain 在飞调用 → 换工作区 */
    close,
    drain,
    isClosed: () => workspaceClosed,
    stats: () => ({ closed: workspaceClosed, inFlight: callsInFlight, patchSegments }),
  };
}

/* 宿主布局服务（ctx.layout）：只有 toggleSidebar，没有读取接口，所以进入/退出各切一次。
 * 取不到时面板内全屏照常工作，只是不收 DSH 侧栏。 */
function layoutService(ctx) {
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get('layout') : undefined;
    if (viaGet && typeof viaGet.toggleSidebar === 'function') return viaGet;
  } catch {
    /* 布局服务未加载：只做面板内全屏 */
  }
  try {
    const direct = ctx.layout;
    if (direct && typeof direct.toggleSidebar === 'function') return direct;
  } catch {
    /* ctx.layout 直取也异常：同上，只做面板内全屏 */
  }
  return null;
}

/* 模块级：面板卸载重建时保留「DSH 侧栏是被我们收起的」这一事实，重载页面时清零 */
let hostSidebarCollapsed = false;

/* ── 正文来源：Host 的 readLectureFile(key) 直接回双风格单文件全文（已鉴权，无需猜路径） ── */

/* 正文「＋错题本」按钮在 build.mjs 里写死 disabled（产物不动），面板只在嵌入的那份 HTML
 * 末尾补一段脚本：去掉 disabled、挂 click，点击后向父窗口发 wrongbook-add
 * （schema/bridge-protocol.schema.json 新增的唯一类型），面板写 sidecar 后回
 * reply{ok,applied}，按钮据此变成「已收录」。独立打开单文件时脚本直接返回，按钮保持禁用。 */
/* 正文文档里的悬停提示：宿主 Tooltip 是 React 组件，跨不进 iframe 文档；这里照宿主气泡
 * 复刻一份（13px / 3px 7px / radius-sm / tooltip 令牌 / 500ms 延时），由正文「＋ 错题本」
 * 与右键标记条共用。同源可读父文档的主题令牌，读不到退回深色兜底。 */
