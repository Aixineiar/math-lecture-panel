/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 工作区外层壳（多工作区，task-4 / design §5.1-5.2）────────────────────────
 * 主区注册的是本组件：它只负责列工作区、切换与代际管理，内层面板仍是 createPanel(ctx, api)。
 * createPanel(ctx) 不带第二参时行为与历史完全一致（全部 client 夹具直接调它，不能改形）。
 *
 * 切区顺序（防旧请求串区）：
 *   1) 用户选定 nextId：switching=true；
 *   2) oldApi.close()：旧代际 api 从此拒绝所有 call / patchSidecar（workspace-switched），不再发新 RPC；
 *   3) slot 置空 → React 卸载旧内层面板（清定时器 / dispose 桥 / revoke Blob URL）；
 *   4) await oldApi.drain()：等旧代际在飞的非长轮询 call 与整段 patchSidecar 完成；
 *   5) 调 bootstrap api.switchWorkspace(nextId)：成功用返回快照更新列表并重建 api + Panel；
 *      失败用旧 activeId 重建 api + Panel（旧 api 已关闭，不能复用）并显示错误；
 *   6) 旧 api 永久关闭，残余闭包即使继续执行也只会被拒绝。
 * 内层全部状态/ref 随旧 Panel 实例卸载销毁；学习数据隔离由 Host 按活动工作区路由。
 * 外层自己的四个状态（workspaces/activeId/slot/…）不写进 panel 对象，面板 292 键契约不变。 */

/* 选项文案：「名字 · 15 讲」/「名字 · 未构建」——一眼区分「识别到原件」和「可读构建」。 */
function workspaceOptionLabelOf(ws) {
  if (!ws || typeof ws !== 'object') return '';
  const name = typeof ws.name === 'string' && ws.name ? ws.name : String(ws.id || '');
  if (ws.built !== true) return name + ' · ' + lt('workspaceUnbuilt');
  const count = Number(ws.lectureCount) || 0;
  return name + ' · ' + lt('workspaceLectureCount').replace('{n}', String(count));
}

/* Host 快照归一：只认 { activeId, workspaces:[{id,...}] }；activeId 不在列表时回落第一个。 */
function normalizeWorkspaceSnapshot(snapshot) {
  const raw = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const workspaces = (Array.isArray(raw.workspaces) ? raw.workspaces : []).filter(
    (item) => item && typeof item.id === 'string' && item.id,
  );
  const wanted = typeof raw.activeId === 'string' ? raw.activeId : '';
  const activeId = workspaces.some((item) => item.id === wanted) ? wanted : workspaces.length ? workspaces[0].id : '';
  return { workspaces, activeId };
}

/* ctx 是宿主上下文；返回主区可直接注册的组件（WorkspaceHost），每个挂载实例各自管理代际。 */
function createWorkspaceHost(ctx) {
  function WorkspaceHost() {
    const [workspaces, setWorkspaces] = useState([]);
    const [activeId, setActiveId] = useState('');
    const [loading, setLoading] = useState(true);
    const [switching, setSwitching] = useState(false);
    const [error, setError] = useState('');
    const [slot, setSlot] = useState(null);
    const bootRef = useRef(null);
    const slotRef = useRef(null);
    const genRef = useRef(0);
    const activeIdRef = useRef('');
    const switchingRef = useRef(false);
    const mountedRef = useRef(true);
    const loadSeqRef = useRef(0);

    /* bootstrap api 只做 listWorkspaces / switchWorkspace；每个工作区代际各有自己的 createApi(ctx)。 */
    const getBootApi = useCallback(() => {
      if (!bootRef.current) bootRef.current = createApi(ctx);
      return bootRef.current;
    }, []);

    /* 新代际：新 api + 新 Panel（旧 api 关闭后绝不复用）。LS 作用域必须在内层面板渲染前设置：
     * 内层 useState 初始化就读 readLS，晚一步会把上一个工作区的 scope 用进新面板。 */
    const mountSlot = useCallback((id) => {
      const nextApi = createApi(ctx);
      genRef.current += 1;
      const nextSlot = { api: nextApi, Panel: createPanel(ctx, nextApi), gen: genRef.current };
      activeIdRef.current = id;
      slotRef.current = nextSlot;
      setWorkspaceLsScope(id, { inheritLegacy: id === 'default' });
      setSlot(nextSlot);
      return nextSlot;
    }, []);

    const loadWorkspaces = useCallback(async () => {
      const seq = (loadSeqRef.current += 1);
      setLoading(true);
      setError('');
      try {
        const snapshot = normalizeWorkspaceSnapshot(await getBootApi().listWorkspaces());
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setWorkspaces(snapshot.workspaces);
        activeIdRef.current = snapshot.activeId;
        setActiveId(snapshot.activeId);
        if (snapshot.activeId) {
          mountSlot(snapshot.activeId);
        } else {
          slotRef.current = null;
          setSlot(null);
        }
      } catch (err) {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setError(lt('workspaceLoadFailed') + errText(err));
      } finally {
        if (mountedRef.current && seq === loadSeqRef.current) setLoading(false);
      }
    }, [getBootApi, mountSlot]);

    useEffect(() => {
      mountedRef.current = true;
      loadWorkspaces();
      /* 卸载：关掉当前代际 api 与 bootstrap api，并清掉模块级 LS 作用域（别让作用域漏给下一个实例） */
      return () => {
        mountedRef.current = false;
        loadSeqRef.current += 1;
        const current = slotRef.current;
        slotRef.current = null;
        if (current && current.api && typeof current.api.close === 'function') current.api.close();
        const boot = bootRef.current;
        bootRef.current = null;
        if (boot && typeof boot.close === 'function') boot.close();
        setWorkspaceLsScope('', { inheritLegacy: false });
      };
    }, [loadWorkspaces]);

    const handleSwitch = useCallback(
      async (nextId) => {
        const id = typeof nextId === 'string' ? nextId : '';
        if (!id || switchingRef.current || id === activeIdRef.current) return;
        switchingRef.current = true;
        setSwitching(true);
        setError('');
        const previousId = activeIdRef.current;
        const oldSlot = slotRef.current;
        try {
          /* ① 断掉旧代际：close 后旧 api 的所有调用都被拒绝，不再有新 RPC 发出 */
          if (oldSlot && oldSlot.api && typeof oldSlot.api.close === 'function') oldSlot.api.close();
          /* ② 卸载旧面板，让内层 cleanup 收掉定时器 / 桥 / Blob URL */
          slotRef.current = null;
          setSlot(null);
          /* ③ 等旧代际在飞调用与整段 patchSidecar 落完（长轮询不计） */
          if (oldSlot && oldSlot.api && typeof oldSlot.api.drain === 'function') await oldSlot.api.drain();
          if (!mountedRef.current) return;
          /* ④ Host 切活动工作区（Store / 缓存 / 活动指针由 Host 一个同步段完成） */
          const snapshot = normalizeWorkspaceSnapshot(await getBootApi().switchWorkspace(id));
          if (!mountedRef.current) return;
          const settledId = snapshot.activeId || id;
          if (snapshot.workspaces.length) setWorkspaces(snapshot.workspaces);
          activeIdRef.current = settledId;
          setActiveId(settledId);
          mountSlot(settledId);
        } catch (err) {
          if (!mountedRef.current) return;
          /* 失败：旧 api 已关闭，用旧 activeId 重建全新代际并显示错误；Host 的活动区未变 */
          setError(lt('workspaceSwitchFailed') + errText(err));
          activeIdRef.current = previousId;
          setActiveId(previousId);
          if (previousId) mountSlot(previousId);
        } finally {
          switchingRef.current = false;
          if (mountedRef.current) setSwitching(false);
        }
      },
      [getBootApi, mountSlot],
    );

    /* 只有拿到至少一个工作区、不在加载/切换中时下拉可选；选项文案带可读讲数或「未构建」。 */
    const canSwitch = !loading && !switching && workspaces.length > 0;
    const placeholder = loading
      ? lt('workspaceLoading')
      : switching
        ? lt('workspaceSwitching')
        : !workspaces.length
          ? lt('workspaceNoWorkspace')
          : '';
    const showRetry = !!error && !loading;

    return h(
      'div',
      { className: 'mlp-ws-host' },
      h(
        'div',
        { className: 'mlp-ws-bar' },
        h('label', { className: 'mlp-ws-label', htmlFor: 'mlp-ws-select' }, lt('workspace')),
        h(
          'select',
          {
            id: 'mlp-ws-select',
            className: 'mlp-ws-select',
            'aria-label': lt('workspace'),
            value: activeId,
            disabled: !canSwitch,
            onChange: (event) => {
              const target = event && event.target;
              handleSwitch(target ? target.value : '');
            },
          },
          workspaces.map((ws) => h('option', { key: ws.id, value: ws.id }, workspaceOptionLabelOf(ws))),
        ),
        switching ? h('span', { className: 'mlp-ws-state', role: 'status' }, lt('workspaceSwitching')) : null,
        error
          ? h(
              'span',
              { className: 'mlp-ws-error', role: 'alert' },
              error,
              showRetry
                ? h(
                    'button',
                    {
                      className: 'mlp-btn mlp-ws-retry',
                      type: 'button',
                      onClick: () => {
                        loadWorkspaces();
                      },
                    },
                    lt('workspaceRetry'),
                  )
                : null,
            )
          : null,
      ),
      slot ? h(slot.Panel, { key: slot.gen }) : h('div', { className: 'mlp-ws-placeholder' }, placeholder),
    );
  }
  return WorkspaceHost;
}
