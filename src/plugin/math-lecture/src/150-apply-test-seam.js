/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function applyTestSeam() {
  return {
    inject: ['slots', 'locale', 'remote'],
    async apply(ctx) {
      /* 先装命名空间再注册插槽：面板首帧就可能用到 api，挂载失败也不阻止入口出现，
       * 错误文本留着给面板显示，方便区分「Host 没注册」和「Client 没挂载」。 */
      try {
        const unmount = await ctx.remote.$mount(MATH_LECTURE_REMOTE);
        if (typeof unmount === 'function') {
          ctx.effect(() => unmount, 'math-lecture-panel: remote namespace');
        }
      } catch (err) {
        remoteMountError = errText(err);
      }

      ctx.effect(() => {
        const tag = document.createElement('style');
        tag.setAttribute('data-plugin-css', 'math-lecture-panel');
        tag.textContent = CSS;
        document.head.appendChild(tag);
        return () => {
          if (tag.parentNode) tag.parentNode.removeChild(tag);
        };
      }, 'math-lecture-panel: styles');

      /* / HOSTFIT T-4 显式注册面板字典：宿主不会按 locale 目录自动注入，未 register 的 20 键是死字典。
       * 注册收进 ctx.effect —— 宿主的 LocaleRuntime.register 返回幂等注销函数，
       * 卸载（或 HMR 再物化）时靠它把整份字典退出运行时；重载先注销上一份再注册当前字典，
       * 不再让「重复注册抛 already-registered 被吞」把旧字典永久留在持久运行时里（改字典不生效）。
       * bind 独立兜底：t() miss 回退内置 zh 默认文案，不回退 raw key。 */
      let bindT = (k) => resolveLocaleText(undefined, LOCALE_DICT, k);
      let localeRegistration = null;
      if (ctx.locale) {
        ctx.effect(() => {
          const unregister = () => {
            const off = localeRegistration;
            localeRegistration = null;
            if (typeof off === 'function') {
              try {
                off();
              } catch {
                /* 已注销过：幂等 */
              }
            }
          };
          /* 重载先注销：上一份还有效时不让它挡住当前字典 */
          unregister();
          if (typeof ctx.locale.register === 'function') {
            try {
              const off = ctx.locale.register(NS, LOCALE_DICT);
              localeRegistration = typeof off === 'function' ? off : null;
            } catch {
              /* 运行时拒收（没有注销语义的实现）：字典缺失由 bind 兜底，不影响面板可用 */
            }
          }
          return unregister;
        }, 'math-lecture-panel: locale');
        try {
          if (typeof ctx.locale.bind === 'function') {
            const hostT = ctx.locale.bind(NS);
            bindT = (k) => resolveLocaleText(hostT, LOCALE_DICT, k);
          }
        } catch {
          bindT = (k) => resolveLocaleText(undefined, LOCALE_DICT, k);
        }
      }
      /* 面板文案出口接上宿主 bind 结果——渲染处一律经 lt() 取值，
       * 宿主切到 English 时短文案与空态跟着换；卸载后退回内置 zh 兜底，不留跨实例的串味。 */
      ctx.effect(() => {
        panelLocaleT = bindT;
        return () => {
          panelLocaleT = (key) => resolveLocaleText(undefined, LOCALE_DICT, key);
        };
      }, 'math-lecture-panel: locale text');

      /* 主区注册外层工作区壳（多工作区）：它内部按工作区代际创建 createApi(ctx) + createPanel(ctx, api)；
       * createPanel(ctx) 单参形态不变，侧栏入口与测试夹具不经过外层。 */
      const WorkspaceHost = createWorkspaceHost(ctx);
      const intentConsumer = createIntentConsumer(createApi(ctx), getActivePanelOperationBus);
      ctx.effect(() => {
        intentConsumer.start();
        return () => intentConsumer.stop();
      }, 'math-lecture-panel: intent consumer');
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 20,
            locale: NS,
            label: () => bindT('panel'),
          },
          BookIcon,
        ),
      );

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
          },
          WorkspaceHost,
        ),
      );
    },

    /* 内部纯逻辑测试接缝（不参与宿主装配）：供 Node 测试骨架取用状态转移/缓存/序号守卫等纯函数 */
    __mlpTest: {
      REVIEW_DAYS,
      DIGEST_CACHE_BUDGET,
      resolveTheme,
      gradeEntry,
      utf8ByteLength,
      digestEntryBytes,
      evictDigestCache,
      createSeqGuard,
      readLS,
      writeLS,
      LS,
      LS_LEGACY,
      /* 多工作区：LS 作用域切换接缝（只增；外层 WorkspaceHost 与测试共用同一实现） */
      setWorkspaceLsScope,
      rootThemeState,
      lectureLabelOf,
      PLAINTEXT_SKIP_SELECTOR,
      DIFFICULTY,
      DIFFICULTY_LABEL,
      DIGEST_DIFFICULTY,
      isDifficulty,
      errText,
      REVISION_CONFLICT_CODE,
      PRIMITIVES_POLL_MS,
      PRIMITIVES_POLL_LIMIT,
      /* primitives 探测状态与重置（g9-inject 数 60s 窗口内的 require 次数；只增，不参与宿主装配） */
      primitivesProbe: {
        resolve: () => resolvePrimitives(),
        state: () => ({ misses: primitivesProbeMisses, unavailable: primitivesUnavailable }),
        reset: () => {
          primitives = null;
          primitivesProbeMisses = 0;
          primitivesUnavailable = false;
        },
      },
      LOCALE_DICT,
      resolveLocaleText,
      /* 构建版本戳解析（占位符未注入时回落手写基线），g9-inject 直接断言两种取值 */
      resolveBuildStamp,
      /* 宿主组件错误边界（只增，不参与宿主装配）；g9-inject 直接断言回退与 warn */
      HostBoundary,
      hostSafe,
      /* 注入串（展开后的真值，g6-probes 拿它做参照）与模板、占位符、展开函数（只增） */
      WB_INJECT: WB_INJECT_SCRIPT,
      WB_INJECT_TEMPLATE: WB_INJECT,
      WB_DIFF_PLACEHOLDER,
      wbDiffWhitelist,
      /* 面板文案出口（apply 里接宿主 bind 结果），g9-inject 直接断言切换语言后的取值 */
      panelText: (key) => lt(key),
      normalizeRestoredEntry,
      /* 书签取位纯函数（lead 裁决 D8）：只增不减，测试用例 tk003 的接缝断言直接调它 */
      bookmarkDraftOf,
      /* NX-04（集合页签域）：写盘映射取值域与集合目录归一，只增。
       * savableDocTabs 是 §4.3「docTabs 写盘映射只认 digest 与 lecture」的单点实现，
       * nx04 用例直接断取值域；collectionTocGroupsOf 把 host 的 toc 归一成侧栏目录。 */
      savableDocTabs,
      collectionTocGroupsOf,
      /* NX-05（统一查询 UI）：结果面的三个纯函数与 nxRow 归组，只增。nx05 用例直接断
       * 三例（第三讲/例三/标签）的树形态、面包屑与行动作；QUERY_PAGE 是结果面每屏行数。 */
      unifiedTreeOf,
      unifiedBreadcrumbOf,
      unifiedRowActionOf,
      unifiedGroupsOfRows,
      QUERY_PAGE,
      QUERY_PAGE_MAX,
      /* UX-1：例题列表窗口化纯函数与行高/视口/overscan 常量（只增，不参与宿主装配） */
      virtualWindow,
      EXAMPLE_ROW_H,
      EXAMPLE_VIEWPORT_H,
      EXAMPLE_OVERSCAN,
      /* 汇总重建预算与注入纯函数（lead 裁决 D8）：只增不减，tk022 的接缝断言直接调 */
      digestDocument,
      digestScaleBudget,
      /* 汇总按讲次分页（TK-14）：切片计划与整篇取页纯函数，只增；tk214 分页守卫直接调 */
      digestLecturePages,
      digestPageHtml,
      /* UX9-B4：汇总目录标记串扫描纯函数（无 DOMParser），ux9 用例直接调 */
      digestTocFromMarkup,
      /* 视图判别式状态表与求值（lead 裁决 D8 同口径：只增不减）：g2-probes 直接断言
       * 五种 kind 的面 / 导航头 / 页签行 / 例题行开关 / 滚动槽；TK-143 的白名单判定同时给出。 */
      VIEW_TABLE,
      resolveView,
      /* 导航头档位 → 按钮规格，g6-probes 直接断两档文案与动作（只增不减） */
      navSpecOf,
      /* 汇总面滚动记忆的补定位（只增不减），g6-probes 直接调它断言取值口径 */
      restoreDigestScroll,
      /* task-18：选区上下文算法仍为同一实现（桥消费），g4-probes 比对桥快照口径 */
      selectionContextOf,
      SIDE_VIEWS,
      isSideView,
      createAiBus,
      MATH_LECTURE_OPERATION_SPECS,
      createPanelOperationBus,
      createUnsupportedClientHandlers,
      createIntentConsumer,
      /* NX-05：面板 bus 的登记/注销读取点（只增）。nx05 用例用它断「卸载后活动 bus 被清空」，
       * 与 composition 里 setActivePanelOperationBus 的清理是同一条模块级状态。 */
      getActivePanelOperationBus,
      setActivePanelOperationBus,
      REMOTE_METHODS,
      /* 工作区 UI 专用 RPC 表（与冻结的 REMOTE_METHODS 分开；测试核描述符合并） */
      WORKSPACE_REMOTE_METHODS,
      /* 多工作区外层壳工厂（只增）：测试可经它取 WorkspaceHost 驱动真实组件体 */
      createWorkspaceHost,
      /* UX-5（弹层外部点击收起）：统一关闭控制器与内外判定纯函数，只增。
       * ux5-outside-dismiss 用例直接拿它断言 composedPath / closest 两条判据与互斥语义。 */
      bindOutsideDismiss,
      dismissHits,
      dismissStackSize: () => DISMISS_LAYERS.length,
    },
  };
}
