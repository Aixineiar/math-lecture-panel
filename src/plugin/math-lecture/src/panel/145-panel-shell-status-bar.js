/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
/* ── 壳④：底部状态条（TK-21）────────────────────────────────────────────
 * 常驻计数（正文就绪/块数/识别态或汇总题数/集合题数）+ 构建版本戳 + 折叠窄条。
 * 文案由 141 的 statusTextOf 单点派生；壳只读 PANEL_STATUS_BAR_PROPS 里的键。 */

const PANEL_STATUS_BAR_PROPS = [
  'isBarCollapsed',
  'fullscreen',
  'toggleBar',
  'activeDoc',
  'lectures',
  'recognition',
  'ready',
  'blocks',
  'progressStatus',
  'digestMode',
  'digestLecture',
  'digestBook',
  'digestBookSrc',
  'digestBookBusy',
  'digestBookError',
  'digestBookShownMs',
  'digestBookToc',
  'digestLec',
];

const PanelStatusBar = memo(function PanelStatusBar(props) {
  const surface = pickPanelSurface(props.panel, PANEL_STATUS_BAR_PROPS);
  const { isBarCollapsed } = surface;

  return isBarCollapsed('status')
    ? renderBarStrip(surface, 'status', '状态栏', '')
    : h(
        'div',
        { className: 'mlp-status' },
        h('span', { className: 'mlp-status-text' }, statusTextOf(surface)),
        tip(
          '构建版本（真机判据）',
          h('span', { className: 'mlp-status-stamp' }, resolveBuildStamp(BUILD_STAMP_INJECT)),
          'top',
        ),
        tip(
          '收起状态栏',
          h(
            'button',
            {
              className: 'mlp-icon-btn',
              type: 'button',
              onClick: () => surface.toggleBar('status'),
              'aria-label': '收起状态栏',
              'aria-expanded': true,
            },
            h(Chevron, { dir: 'down' }),
          ),
          'top',
        ),
      );
});
