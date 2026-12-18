/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 壳⑤：弹层与 Toast（TK-21）──────────────────────────────────────────
 * Toast 栈 / 书签备注（宿主 Modal ↔ 自绘回退）/ 错题重做遮罩 / 已保存集合列表。
 * 弹层的外部点击收起（UX-5）要登记 document 监听，仍留在父层 usePanelComposition 的 effect 里：
 * 本壳只在渲染期读 PANEL_MODALS_PROPS 里的键，壳内不调 hook。 */

const PANEL_MODALS_PROPS = [
  'toasts',
  'dismissToast',
  'bookmarkDraft',
  'setBookmarkDraft',
  'bookmarkSaving',
  'saveBookmarkDraft',
  'bookmarkDialogRef',
  'redoItem',
  'setRedoItem',
  'redoDialogRef',
  'modalTriggerRef',
  'openAndJump',
  'gradeRedo',
  'collectionList',
  'collectionListError',
  'collectionListBusy',
  'collectionModal',
  'closeCollectionModal',
  'loadCollectionList',
  'openSavedCollection',
  'removeCollection',
];

const PanelModals = memo(function PanelModals(props) {
  const surface = pickPanelSurface(props.panel, PANEL_MODALS_PROPS);
  const {
    toasts,
    dismissToast,
    bookmarkDraft,
    setBookmarkDraft,
    bookmarkSaving,
    saveBookmarkDraft,
    bookmarkDialogRef,
    redoItem,
    setRedoItem,
    redoDialogRef,
    modalTriggerRef,
    openAndJump,
    gradeRedo,
    collectionList,
    collectionListError,
    collectionListBusy,
    collectionModal,
    closeCollectionModal,
    loadCollectionList,
    openSavedCollection,
    removeCollection,
  } = surface;

  /* D-31：宿主 Modal 的焦点归还有两个来源——原语 useModalLayer 记录打开前 activeElement，
   * 以及这里用触发按钮兜底（UIA invoke 路径不保证先把焦点移到触发钮；自绘回退另由
   * attachModalA11y 归还，两处指向同一触发钮，幂等）。 */
  const restoreTriggerFocus = (name) => {
    const target = modalTriggerRef && modalTriggerRef.current ? modalTriggerRef.current[name] : null;
    if (!target || typeof target.focus !== 'function' || typeof setTimeout !== 'function') return;
    setTimeout(() => {
      try {
        if (target.isConnected !== false) target.focus({ preventScroll: true });
      } catch {
        /* 触发节点已卸载：没有可归还的焦点 */
      }
    }, 0);
  };
  const closeBookmark = () => {
    setBookmarkDraft(null);
    restoreTriggerFocus('bookmark');
  };
  const closeRedo = () => {
    setRedoItem(null);
    restoreTriggerFocus('redo');
  };
  const closeCollection = () => {
    closeCollectionModal();
    restoreTriggerFocus('collection');
  };

  /* Toast 栈：宿主 Toast 可用时映射三 tone；回退自绘浮层，error 走 alert/assertive 播报 */
  const toastStack = h(ToastStackView, { toasts, onDismiss: dismissToast });

  /* 书签备注弹层（B2）：宿主 Modal 可用时迁宿主 Modal（普通模态 + Input 字段）；
   * 不可用时回退自绘层，由 attachModalA11y 补 aria-modal / Esc / 焦点陷阱 / 焦点归还。 */
  const HostModal = hostComp('Modal');
  const HostInput = hostComp('Input');
  const bookmarkDraftInput = bookmarkDraft
    ? HostInput
      ? h(HostInput, {
          value: bookmarkDraft.note,
          /* D-31：用宿主约定的 data-modal-autofocus，绝不能用 React autoFocus 在
           * useModalLayer 记下触发钮之前抢焦点（否则 previous 是弹窗输入框，已断开，无法归还）。 */
          'data-modal-autofocus': 'true',
          'aria-label': '书签备注',
          placeholder: '备注（可留空）',
          onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
          onKeyDown: (e) => {
            if (e.key === 'Enter') saveBookmarkDraft(true);
            else if (e.key === 'Escape') {
              setBookmarkDraft(null);
              restoreTriggerFocus('bookmark');
            }
          },
        })
      : h('input', {
          className: 'mlp-input',
          value: bookmarkDraft.note,
          autoFocus: true,
          'aria-label': '书签备注',
          placeholder: '备注（可留空）',
          onChange: (e) => setBookmarkDraft(Object.assign({}, bookmarkDraft, { note: e.target.value })),
          onKeyDown: (e) => {
            if (e.key === 'Enter') saveBookmarkDraft(true);
            else if (e.key === 'Escape') {
              setBookmarkDraft(null);
              restoreTriggerFocus('bookmark');
            }
          },
        })
    : null;
  const bookmarkDraftFooter = bookmarkDraft
    ? h(
        'div',
        { className: 'mlp-pop-acts' },
        h(
          'button',
          {
            className: 'mlp-btn',
            type: 'button',
            disabled: bookmarkSaving,
            onClick: () => saveBookmarkDraft(true),
          },
          bookmarkDraft.id ? '保存备注' : '保存书签',
        ),
        bookmarkDraft.id
          ? null
          : h(
              'button',
              {
                className: 'mlp-btn',
                type: 'button',
                disabled: bookmarkSaving,
                onClick: () => saveBookmarkDraft(false),
              },
              '不写备注',
            ),
        h('button', { className: 'mlp-btn', type: 'button', onClick: closeBookmark }, '取消'),
      )
    : null;
  /* 宿主 Modal 抛错时回退下面这层自绘弹层（同一份 draft 状态与 a11y 挂点） */
  const bookmarkDrawn = bookmarkDraft
    ? h(
        'div',
        {
          className: 'mlp-pop',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '书签备注',
          ref: bookmarkDialogRef,
        },
        h(
          'div',
          { className: 'mlp-pop-head' },
          h('span', { className: 'mlp-pop-title' }, bookmarkDraft.id ? '书签备注' : '加书签'),
          tip(
            '关闭',
            h(
              'button',
              {
                className: 'mlp-icon-btn',
                type: 'button',
                'aria-label': '关闭',
                onClick: closeBookmark,
              },
              '×',
            ),
          ),
        ),
        h('div', { className: 'mlp-pop-sub' }, bookmarkDraft.title + ' · ' + bookmarkDraft.lecture),
        bookmarkDraftInput,
        bookmarkDraftFooter,
      )
    : null;
  const bookmarkLayer = HostModal
    ? hostSafe(
        h(HostModal, {
          open: !!bookmarkDraft,
          onClose: closeBookmark,
          closeLabel: '关闭',
          title: bookmarkDraft && bookmarkDraft.id ? '书签备注' : '加书签',
          description: bookmarkDraft ? bookmarkDraft.title + ' · ' + bookmarkDraft.lecture : '',
          children: bookmarkDraftInput,
          footer: bookmarkDraftFooter,
        }),
        bookmarkDrawn,
      )
    : bookmarkDrawn;

  /* 错题重做遮罩（B9）：宿主原生 Modal（非 headless）渲染遮罩/标题栏/关闭钮/description/footer；
   * 回退自绘 veil 同样补焦点陷阱/Esc/归还。
   * 判分面内嵌只读题目摘要——「重做」打开的就是这一道题的判分面，题目、讲次、难度、
   * 阶段、到期与遗忘次数都写进 description，判分前不必退回列表去认是哪一题。摘要走宿主 Modal 的
   * description（不塞 children），HOSTFIT T-7 的断言面（title/description/footer/closeLabel）保持原样。 */
  const redoEntry = redoItem && redoItem.entry;
  const redoQuestion = redoEntry ? redoEntry.label || redoEntry.blockId || '未命名题目' : '';
  const redoMeta = redoEntry
    ? '题目「' +
      redoQuestion +
      '」 · ' +
      lectureLabelOf(redoEntry.lecture) +
      (redoEntry.difficulty ? ' · ' + (DIFF_LABEL[redoEntry.difficulty] || redoEntry.difficulty) : '') +
      ' · 第 ' +
      String((redoEntry.review && redoEntry.review.stage) || 0) +
      ' 阶段' +
      (redoEntry.review && redoEntry.review.lapses ? ' · 遗忘 ' + redoEntry.review.lapses + ' 次' : '')
    : '';
  const redoDueText = redoEntry ? dueLabel(redoEntry.review && redoEntry.review.dueAt) : '';
  const redoHint = '先在正文里独立做一遍，再回到这一面判分：答对推进阶段并拉长间隔，答错阶段归零、记为一次遗忘。';
  const redoTitle = redoEntry ? '重做 · ' + redoQuestion : '重做错题';
  const redoDescription = redoEntry ? redoMeta + ' · ' + redoDueText + '。' + redoHint : '';
  const redoFooter = redoEntry
    ? h(
        'div',
        { className: 'mlp-pop-acts' },
        tip(
          '回到正文这道题',
          h(
            'button',
            {
              className: 'mlp-btn',
              type: 'button',
              onClick: () => {
                setRedoItem(null);
                openAndJump(redoEntry.lecture, redoEntry.blockId, '');
              },
            },
            '看原题',
          ),
        ),
        tip(
          '判为答错：阶段归零、记一次遗忘',
          h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, false) }, '答错'),
        ),
        tip(
          '判为答对：推进阶段、拉长间隔',
          h('button', { className: 'mlp-btn', type: 'button', onClick: () => gradeRedo(redoEntry, true) }, '答对'),
        ),
      )
    : null;
  /* 宿主 Modal 抛错时回退下面这层自绘 veil（同一份 redo 状态与 a11y 挂点） */
  const redoDrawn = redoItem
    ? h(
        'div',
        {
          className: 'mlp-veil',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '重做错题',
          ref: redoDialogRef,
        },
        h(
          'div',
          { className: 'mlp-veil-card' },
          h(
            'div',
            { className: 'mlp-pop-head' },
            h('span', { className: 'mlp-pop-title' }, '重做 · ' + redoQuestion),
            tip(
              '关闭',
              h(
                'button',
                {
                  className: 'mlp-icon-btn',
                  type: 'button',
                  'aria-label': '关闭',
                  onClick: closeRedo,
                },
                '×',
              ),
            ),
          ),
          h('div', { className: 'mlp-pop-sub' }, redoMeta),
          h('div', { className: 'mlp-veil-hint' }, redoDueText + '。' + redoHint),
          redoFooter,
        ),
      )
    : null;
  const redoLayer = HostModal
    ? hostSafe(
        h(HostModal, {
          open: !!redoItem,
          onClose: closeRedo,
          title: redoTitle,
          closeLabel: '关闭',
          description: redoDescription,
          footer: redoFooter,
        }),
        redoDrawn,
      )
    : redoDrawn;

  /* 已保存集合列表（NX-04 ②）：打开 / 删除 / 撤销的闭环。宿主 Modal 可用时用宿主 Modal，
   * 不可用时回退自绘层（与书签备注同一套回退口径与 a11y 挂点）。
   * 行上两个动作：打开＝按已保存的选择集重开一个实例（定义只存选择集，正文现取现渲染）；
   * 删除＝删定义，打开中的实例与正文不受影响（§2.2 collection.remove），删完 Toast 给撤销。 */
  const collectionRows = (collectionList || []).map((entry) =>
    h(
      'div',
      { className: 'mlp-listrow', key: entry.id },
      tip(
        '打开这条集合（按已保存的选择集重渲染）',
        h(
          'button',
          {
            type: 'button',
            className: 'mlp-item',
            onClick: () => openSavedCollection(entry),
          },
          h(
            'span',
            { className: 'mlp-list-main' },
            h('span', null, entry.title || entry.id),
            h(
              'span',
              { className: 'mlp-meta-line' },
              (Array.isArray(entry.items) ? entry.items.length : 0) + ' 题 · ' + (entry.id || ''),
            ),
          ),
        ),
      ),
      h(
        'div',
        { className: 'mlp-rowacts' },
        tip(
          '删除这条定义（打开中的实例不受影响，可撤销）',
          h(
            'button',
            {
              type: 'button',
              className: 'mlp-mini',
              onClick: () => removeCollection(entry),
            },
            '删除',
          ),
        ),
      ),
    ),
  );
  const collectionBody = h(
    'div',
    { className: 'mlp-pop-body' },
    collectionListError ? h('div', { className: 'mlp-empty' }, '列表加载失败：' + collectionListError) : null,
    collectionListBusy && !collectionList ? h('div', { className: 'mlp-empty' }, lt('loading')) : null,
    collectionList && !collectionList.length
      ? h('div', { className: 'mlp-empty' }, '还没有保存过的集合。在集合页签的侧栏点「保存」，就会记到这里。')
      : null,
    collectionRows,
  );
  const collectionFooter = h(
    'div',
    { className: 'mlp-pop-acts' },
    h('button', { className: 'mlp-btn', type: 'button', onClick: () => loadCollectionList() }, '刷新'),
    h('button', { className: 'mlp-btn', type: 'button', onClick: closeCollection }, '关闭'),
  );
  const collectionDrawn = collectionModal
    ? h(
        'div',
        { className: 'mlp-pop', role: 'dialog', 'aria-modal': 'true', 'aria-label': '已保存的集合' },
        h(
          'div',
          { className: 'mlp-pop-head' },
          h('span', { className: 'mlp-pop-title' }, '已保存的集合'),
          tip(
            '关闭',
            h(
              'button',
              {
                className: 'mlp-icon-btn',
                type: 'button',
                'aria-label': '关闭',
                onClick: closeCollection,
              },
              '×',
            ),
          ),
        ),
        h('div', { className: 'mlp-pop-sub' }, '打开会按已保存的选择集重渲染一篇集合文档。'),
        collectionBody,
        collectionFooter,
      )
    : null;
  const collectionLayer = HostModal
    ? hostSafe(
        h(HostModal, {
          open: !!collectionModal,
          onClose: closeCollection,
          closeLabel: '关闭',
          title: '已保存的集合',
          description: '打开会按已保存的选择集重渲染一篇集合文档。',
          children: collectionBody,
          footer: collectionFooter,
        }),
        collectionDrawn,
      )
    : collectionDrawn;

  return h(React.Fragment, null, toastStack, bookmarkLayer, redoLayer, collectionLayer);
});
