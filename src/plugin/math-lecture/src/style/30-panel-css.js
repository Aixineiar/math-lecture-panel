/* eslint-disable no-unused-vars -- 同一 factory 闭包源片，跨片引用由构建器拼接。 */
function TocBadgeIcon(props) {
  const kind = props && props.kind ? props.kind : '';
  const paths = {
    考: 'M7 4h7l3 3v13H7z M10 11h5 M10 15h5',
    导: 'M5 6h14 M5 12h9 M5 18h6',
    速: 'M13 3 6 13h5l-1 8 7-10h-5z',
    题: 'M5 19l4-1 9-9-3-3-9 9z M15 5l3 3',
  };
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 14,
      height: 14,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.5,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block' },
    },
    h('path', { d: paths[kind] || 'M5 12h14' }),
  );
}

/* ── 样式：只用宿主令牌，明暗随宿主 ── */
const CSS = `
/* 侧栏字号阶梯：这条规则定义 --mlp-fs-1..5 五档，下面的规则一律取 var(--mlp-fs-n)，字号只在
   这一处改得动。三档例外仍写字面量 px，它们与阶梯不是一回事：状态栏 stamp 10px（比五档更小，
   给计量小字用）、关闭叉 14px（比五档更大，贴着「查询」两字排）。注入正文 iframe 的气泡串
   （TIP_SCRIPT / MK_INJECT）里的字号也不在这条链上——那段 CSS 落在正文文档里，取不到本规则的令牌。
   1 标题 13/600：面板名、目录标题、顶栏标题、回到第N讲目录
   2 一级 12.5：讲内节标题 600，总目录的讲次行 400
   3 二级 12/400：目录行、页签、视图切换、工具条按钮、输入框
   4 三级 11.5/400：例题行、徽标
   5 五级 11：章标签（600 + 字距）、第N讲、计数、行内小按钮
   字重只有三档：600 标题与一级节、500 选中态、400 其余 */
.mlp-root{position:relative;display:flex;height:100%;min-height:520px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);font-size:var(--mlp-fs-1);line-height:1.55;--mlp-fs-1:13px;--mlp-fs-2:12.5px;--mlp-fs-3:12px;--mlp-fs-4:11.5px;--mlp-fs-5:11px;--mlp-fw-1:600;--mlp-fw-2:500}
.mlp-root[data-fullscreen="true"]{min-height:360px}
.mlp-book{flex:0 0 232px;width:232px;min-width:0;display:flex;flex-direction:column;overflow:hidden;border-right:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);transition:flex-basis .22s ease,width .22s ease,opacity .16s ease,visibility 0s linear}
.mlp-root[data-sidebar="closed"] .mlp-book{flex-basis:0;width:0;opacity:0;visibility:hidden;border-right-color:transparent;transition:flex-basis .22s ease,width .22s ease,opacity .16s ease,visibility 0s linear .22s}
.mlp-book-inner{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;width:232px}
.mlp-book-title{display:flex;align-items:center;gap:6px;padding:7px 8px 7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.mlp-book-name{display:inline-flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1);letter-spacing:.02em}
.mlp-rail{flex:0 0 30px;width:30px;display:flex;flex-direction:column;align-items:center;padding:8px 0;overflow:hidden;border-right:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);transition:flex-basis .22s ease,width .22s ease,opacity .18s ease,visibility 0s linear}
.mlp-root[data-sidebar="open"] .mlp-rail{flex-basis:0;width:0;opacity:0;visibility:hidden;border-right-color:transparent;transition:flex-basis .22s ease,width .22s ease,opacity .18s ease,visibility 0s linear .22s}
.mlp-rail-btn{display:flex;flex-direction:column;align-items:center;gap:5px;width:26px;padding:7px 0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;transition:background-color .18s ease,color .18s ease}
.mlp-rail-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-rail-label{writing-mode:vertical-rl;letter-spacing:.18em;line-height:1}
.mlp-book-head{display:flex;flex-direction:column;gap:6px;padding:8px 8px 8px 10px}
.mlp-row{display:flex;gap:6px;align-items:center}
.mlp-grow{flex:1 1 auto;min-width:0}
.mlp-input{flex:1 1 auto;min-width:0;height:26px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3)}
/* 「阅读」组里的篇内搜索框：定宽，不跟着工具条拉伸 */
.mlp-find{flex:0 0 128px;width:128px;height:24px}
.mlp-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.mlp-btn{height:26px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease,border-color .18s ease}
.mlp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-btn[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l4)}
.mlp-btn:disabled{opacity:.45;cursor:not-allowed}
.mlp-icon-btn{display:inline-flex;align-items:center;justify-content:center;gap:3px;height:24px;min-width:22px;padding:0 4px;border:.5px solid transparent;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-rail-btn:focus-visible,.mlp-icon-btn:focus-visible,.mlp-strip-btn:focus-visible,.mlp-btn:focus-visible,.mlp-navicon:focus-visible,.mlp-navbtn:focus-visible,.mlp-togglebtn:focus-visible,.mlp-toc-head:focus-visible,.mlp-toc-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mlp-navhead{display:flex;align-items:center;gap:6px;min-height:34px;padding:4px 10px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.mlp-navhead-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);letter-spacing:.01em}
.mlp-navhead-count{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);white-space:nowrap}
.mlp-navbtn{display:inline-flex;align-items:center;gap:3px;flex:0 0 auto;height:24px;padding:0 8px 0 6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.mlp-navbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
/* 查询结果占住侧栏时的头：左边是「查询」字样（不可点），紧跟一个关闭叉 */
.mlp-navicon{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .12s ease,color .12s ease}
.mlp-navicon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-navlabel{flex:0 0 auto;padding:0 2px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);white-space:nowrap}
/* 关闭叉贴着「查询」两个字：缩到 18px 并吃掉一半行内间距，不留空档 */
.mlp-nav-x{width:18px;height:18px;font-size:14px;line-height:1;margin-left:-5px}
.mlp-togglebtn{flex:0 0 auto;height:22px;padding:0 7px;border:.5px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;transition:background-color .12s ease,color .12s ease,border-color .12s ease}
.mlp-togglebtn.is-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l4)}
/* 宿主 Switch 不透传 ref，悬停气泡要挂在包裹层上，包裹层按原尺寸撑开不参与收缩 */
.mlp-switch-wrap{display:inline-flex;align-items:center;flex:0 0 auto}
.mlp-tabs{display:flex;gap:2px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.mlp-tab{flex:1 1 0;min-width:0;height:24px;padding:0 4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .12s ease,color .12s ease}
.mlp-tab:hover{color:var(--dsw-alias-label-secondary)}
.mlp-tab[aria-selected="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
.mlp-strip{display:flex;align-items:center;gap:6px;min-height:28px;padding:3px 8px 3px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-strip-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3)}
.mlp-strip-btn{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-4);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-strip-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-pane{flex:1 1 auto;min-height:0;overflow:auto;padding:12px 10px 20px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-pane::-webkit-scrollbar{width:6px;height:6px}
.mlp-pane::-webkit-scrollbar-track{background:transparent}
.mlp-pane::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
.mlp-pane::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-border-l4)}
.mlp-toc-title{margin:0 2px 8px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:var(--mlp-fw-1);line-height:1.5;word-break:break-word}
.mlp-toc{display:flex;flex-direction:column;gap:12px}
.mlp-toc-group{display:flex;flex-direction:column;gap:2px}
.mlp-toc-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1);line-height:1.45;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.mlp-toc-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mlp-toc-head.is-ancestor{color:var(--dsw-alias-label-primary);text-shadow:0 0 .6px currentColor}
.mlp-toc-head.is-active{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.mlp-toc-slot{flex:0 0 22px;display:inline-flex;align-items:center;justify-content:flex-end;color:var(--dsw-alias-label-tertiary)}
.mlp-toc-num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;font-size:var(--mlp-fs-4);font-weight:var(--mlp-fw-2);line-height:1}
.mlp-toc-row{display:flex;align-items:center;gap:8px;width:100%;min-height:26px;padding:3px 8px 3px 30px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);font-weight:400;line-height:1.5;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease}
/* 三级条目（例题行）：比二级再小半档、颜色更淡，层级一眼分得开；hover/选中仍回到主色 */
.mlp-toc-row.is-sub{font-size:var(--mlp-fs-4);color:var(--dsw-alias-label-tertiary)}
.mlp-toc-row:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-toc-row.is-active{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.mlp-toc-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-toc-row .mlp-toc-label{white-space:normal}
.mlp-toc .katex{font-size:1em}
.mlp-chapter{margin:8px 4px 2px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-weight:var(--mlp-fw-1);letter-spacing:.08em}
.mlp-lecture{display:flex;align-items:baseline;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-2);line-height:1.5;text-align:left;cursor:pointer}
.mlp-lecture:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-lecture[data-active="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
.mlp-lecture-no{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-variant-numeric:tabular-nums;white-space:nowrap}
.mlp-item{display:flex;align-items:baseline;gap:6px;width:100%;padding:4px 6px;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);text-align:left;cursor:pointer}
.mlp-item:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-tag{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* UX-1：例题列表窗口化——视口自带滚动，行固定高度并 contain 隔离布局；holder 占全量高度撑出滚动条 */
.mlp-ex-viewport{overflow:auto;max-height:min(58vh,520px);contain:content}
.mlp-ex-holder{position:relative;display:block}
.mlp-exrow{display:flex;align-items:center;gap:4px;height:30px;box-sizing:border-box;overflow:hidden;contain:content}
.mlp-exrow > .mlp-item{flex:1 1 auto;min-width:0}
.mlp-exadd{flex:0 0 auto;height:22px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;white-space:nowrap;transition:background-color .18s ease,color .18s ease}
.mlp-exadd:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-exadd.is-done{color:var(--dsw-alias-label-tertiary);border-style:dashed}
.mlp-more{display:block;width:100%;margin-top:6px;padding:5px 8px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-more:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-empty{padding:14px 8px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-3)}
/* 错题域专用：全局计数副行、空态三态卡片、到期队列截断提示行。
 * 全局 .mlp-empty 一个字节不动（36 处共用，改它会让另外 35 处弱提示一起变重）。
 * 只用宿主令牌与既有字号/字重阶梯，不新增 --mlp-* 变量、不写字面量颜色。 */
.mlp-wb-sum{margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);letter-spacing:0;font-weight:var(--mlp-fw-2)}
.mlp-empty-card{margin:10px 0;padding:12px 12px 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);line-height:1.6}
.mlp-empty-card-title{display:block;margin-bottom:3px;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-2);font-weight:var(--mlp-fw-1)}
.mlp-empty-card-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.mlp-due-more{display:flex;align-items:center;gap:6px;margin:4px 0 2px;padding:3px 0;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-reader{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.mlp-root[data-fullscreen="true"] .mlp-book,.mlp-root[data-fullscreen="true"] .mlp-rail{display:none}
.mlp-root[data-fullscreen="true"] .mlp-reader{position:absolute;inset:0;z-index:20;background:var(--dsw-alias-bg-base)}
.mlp-bar{display:flex;flex-direction:column;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-bar-row{display:flex;align-items:center;gap:8px;min-height:34px;padding:6px 10px}
.mlp-bar-row + .mlp-bar-row{border-top:.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap;row-gap:6px;min-height:0;padding-top:5px;padding-bottom:7px}
.mlp-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-1);font-weight:500}
/* 正文页签栏：讲次 / 题目汇总页 / 查询结果共用一条，页签多了横向滚动，不换行 */
.mlp-docbar{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.mlp-docbar::-webkit-scrollbar{height:0}
.mlp-docbar-empty{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-1);font-weight:500}
.mlp-doctab{flex:0 0 auto;display:inline-flex;align-items:center;max-width:260px;border:.5px solid transparent;border-radius:7px}
.mlp-doctab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mlp-doctab.is-on{border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2)}
.mlp-doctab-btn{min-width:0;height:24px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-1);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.mlp-doctab.is-on .mlp-doctab-btn{color:var(--dsw-alias-label-primary);font-weight:600}
.mlp-doctab-x{flex:0 0 auto;width:18px;height:18px;margin-right:3px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-1);line-height:1;cursor:pointer}
.mlp-doctab-x:hover{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.mlp-group{display:flex;align-items:center;gap:4px;min-width:0}
.mlp-group + .mlp-group{padding-left:8px;border-left:.5px solid var(--dsw-alias-border-l2)}
.mlp-group-label{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);letter-spacing:.06em;white-space:nowrap}
/* 本讲例题 / 本讲错题：按钮成组贴在「阅读」组末尾，下拉从按钮下方展开 */
.mlp-lecp{position:relative;display:inline-flex;align-items:center;gap:4px}
.mlp-lecpop{position:absolute;top:calc(100% + 6px);left:0;z-index:26;display:flex;flex-direction:column;width:min(352px,calc(100vw - 40px));max-height:min(58vh,520px);overflow:hidden;padding:7px 9px 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 20px rgba(0,0,0,.22)}
.mlp-lecpop-head{display:flex;align-items:center;gap:6px;padding-bottom:5px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.mlp-lecpop-title{flex:0 0 auto;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-3);font-weight:600;white-space:nowrap}
.mlp-lecpop-sub{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 下拉头部的操作提示：加标记只有正文右键一个入口，这一行把它写出来 */
.mlp-lecpop-tip{padding-top:5px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
/* 滚动所有者唯一（下拉弹层）：不再有中转层 .mlp-lecpop-body。
 * - mlp-pop-list：例题列表根，自身是 flex 列、不滚动；滚动由内部 .mlp-ex-viewport 承担。
 * - mlp-pop-scroll：错题/标记纯列表根，自身即唯一滚动容器。
 * 右侧留 8px 给浮层滚动条（Windows 上是覆盖式，不占内容宽，不留就和行内按钮叠在一起）。 */
.mlp-lecpop > .mlp-pop-list{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.mlp-lecpop > .mlp-pop-list .mlp-ex-viewport{flex:1 1 auto;min-height:0;max-height:none}
.mlp-lecpop > .mlp-pop-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding-right:8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar{width:6px}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar-track{background:transparent}
.mlp-lecpop > .mlp-pop-scroll::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
.mlp-pill{display:inline-flex;align-items:center;gap:2px;padding:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2)}
.mlp-pill button{height:22px;padding:0 8px;border:0;border-radius:calc(var(--dsw-radius-sm,8px) - 2px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap}
.mlp-pill button[aria-pressed="true"]{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.mlp-frame{position:relative;flex:1 1 auto;min-height:0;background:var(--dsw-alias-bg-layer-2)}
/* 正文层布局契约（FrameSurface）：讲义正文 / 总汇总 / 本讲汇总 / 集合页所有 srcdoc/url 帧
 * 一律走 .mlp-surface，禁止各面自造 wrapper。.mlp-surface 是 .mlp-layer 的唯一子项，自己撑满父层
 * 并放开 min-* 收缩；否则 iframe 作为被收缩的 flex item 拿不到可用宽度，退回 replaced element
 * 默认 300×150（实测汇总帧塌成 300px 窄条）。叠加封面在 surface 内绝对定位，不改帧尺寸。 */
.mlp-layer > .mlp-surface{position:absolute;inset:0;display:flex;flex-direction:column;min-width:0;min-height:0}
.mlp-surface > iframe{flex:1 1 auto;width:100%;height:100%;display:block;border:0;background:transparent}
/* 未取数/隐藏实例的占位：在 flex 行里同样撑满，不按内容压成窄条 */
.mlp-layer-stub{flex:1 1 auto;min-width:0;min-height:0}
.mlp-cover{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;color:var(--dsw-alias-label-tertiary);text-align:center;font-size:var(--mlp-fs-3)}
.mlp-cover strong{color:var(--dsw-alias-label-secondary);font-weight:500;font-size:var(--mlp-fs-1)}
.mlp-path{max-width:520px;word-break:break-all;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-note{margin-top:6px;color:var(--dsw-alias-state-warn-label);font-size:var(--mlp-fs-5)}
.mlp-reserved{display:flex;gap:4px;align-items:center}
.mlp-reserved button{height:22px;padding:0 7px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:not-allowed}
.mlp-status{display:flex;align-items:center;gap:8px;padding:3px 10px 6px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-status-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-status-stamp{flex:0 0 auto;font-size:10px;letter-spacing:.02em;color:var(--dsw-alias-label-disabled,var(--dsw-alias-label-tertiary));font-variant-numeric:tabular-nums;user-select:none}
/* 回退 Toast 栈：底部浮层，三 tone 配色；error 保留至手动关闭 */
.mlp-toast-stack{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);display:flex;flex-direction:column;gap:6px;z-index:60;align-items:center}
.mlp-toast{display:flex;align-items:center;gap:8px;max-width:80%;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);box-shadow:0 4px 14px rgba(0,0,0,.25)}
.mlp-toast.is-success{border-left:3px solid var(--dsw-alias-state-success,#34a853)}
.mlp-toast.is-error{border-left:3px solid var(--dsw-alias-state-danger,#ea4335)}
.mlp-toast.is-info{border-left:3px solid var(--dsw-alias-interactive,#4285f4)}
/* 正文区各层常驻：阅读页按页签各占一层、汇总页独占一层，切换只换 display，互不卸载
 * （汇总 400 题重排版太贵）。阅读页超出常驻上限时按 TK-91 的 LRU 卸载，汇总层始终常驻。 */
.mlp-layer{position:absolute;inset:0;display:flex;min-height:0}
/* UX-4（原生级页签）：隐藏层不再 display:none。display:none 会把 iframe 视口压成 0×0，
 * Blink 在隐藏期间把子文档 scrollTop 夹回 0，切回来只能靠补跳找回位置——用户看到的就是
 * 「页签切换像重新打开」。visibility:hidden 保留布局与视口尺寸：滚动位置、KaTeX 排版、
 * 已展开的解析都原样留着，切换只剩合成层的显示/隐藏。 */
.mlp-layer[data-hidden="1"]{visibility:hidden;pointer-events:none}
/* hidden 属性（读屏与 g3/g6 的断言都靠它）在 UA 样式里是 display:none，会把 iframe 视口
 * 压成 0×0——UX-3 实测：隐藏期间子文档 innerHeight=0，30% 线塌到 scrollY 本身，
 * 进度因此写脏。这里用作者样式把 display 抢回来，只保留「不可见 + 不可点 + 不朗读」，
 * 布局尺寸与滚动位置全程不变。 */
.mlp-layer[hidden]{display:flex;visibility:hidden;pointer-events:none}
.mlp-digest-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;row-gap:6px;padding:5px 10px 7px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-digest-bar .mlp-group{padding-left:0;border-left:0}
/* 本讲题目汇总那一面的返回按钮：图标与文字同一行，别让 svg 把文字顶成两行 */
.mlp-digest-back{display:inline-flex;align-items:center;gap:4px;padding-left:6px}
.mlp-digest-back svg{flex:0 0 auto}
.mlp-select{height:24px;max-width:236px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mlp-digest-meta{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-4);font-variant-numeric:tabular-nums}
/* 侧栏视图切换（task-28）：一行小按钮，选中态与页签一致 */
.mlp-views{display:flex;flex-wrap:wrap;gap:2px;padding:4px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-view{flex:1 1 auto;min-width:0;height:22px;padding:0 4px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.mlp-view:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-view.is-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:var(--mlp-fw-2)}
/* 列表通用行：左侧可点主体 + 右侧动作按钮，窄到一行放不下时动作换行 */
.mlp-filters{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:2px 0 6px}
.mlp-filters .mlp-select{flex:1 1 auto;max-width:none;min-width:0}
.mlp-filters .mlp-input{flex:1 1 100%;min-width:0}
.mlp-listrow{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:2px 0}
.mlp-listrow > .mlp-item{flex:1 1 auto;min-width:0;align-items:flex-start;flex-direction:column;gap:1px}
.mlp-list-main{display:flex;flex-direction:column;gap:1px;min-width:0;width:100%}
.mlp-note-line{color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-4);white-space:normal;word-break:break-word}
.mlp-meta-line{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-quote{color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-3);white-space:normal;word-break:break-word;border-left:2px solid var(--dsw-alias-state-success-primary,rgba(34,197,94,.7));padding-left:5px}
.mlp-rowacts{display:flex;gap:3px;flex:0 0 auto}
.mlp-mini{height:20px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:var(--mlp-fs-5);cursor:pointer;white-space:nowrap;transition:background-color .15s ease,color .15s ease,border-color .15s ease}
.mlp-mini:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mlp-mini.is-on{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.mlp-note-edit{display:flex;gap:3px;align-items:center;flex:1 1 100%;padding:2px 0 4px}
/* 搜索命中导航条（UX-7 删掉了侧栏命中列表，.mlp-hitrow 行样式一并移除） */
.mlp-searchbar{display:flex;align-items:center;gap:4px;padding:4px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mlp-searchbar-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-4);font-variant-numeric:tabular-nums}
/* 书签备注弹层：贴正文右上，不遮工具栏 */
.mlp-pop{position:absolute;top:78px;right:14px;z-index:24;display:flex;flex-direction:column;gap:6px;width:min(320px,60vw);max-height:min(62vh,540px);overflow:hidden;padding:10px 11px 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 10px 28px rgba(0,0,0,.28)}
/* 集合弹窗：列表体是唯一滚动所有者，头部/描述/底栏不随列表滚动 */
.mlp-pop > .mlp-pop-body{flex:1 1 auto;min-height:0;overflow:auto;padding-right:8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar{width:6px}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar-track{background:transparent}
.mlp-pop > .mlp-pop-body::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:6px}
.mlp-root[data-fullscreen="true"] .mlp-pop{top:52px}
.mlp-pop-head{display:flex;align-items:center;gap:6px}
.mlp-pop-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:var(--mlp-fs-2);font-weight:600}
.mlp-pop-sub{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mlp-pop-acts{display:flex;flex-wrap:wrap;gap:5px;justify-content:flex-end;width:100%;max-width:100%}
.mlp-pop-acts .mlp-btn{flex:0 1 auto}
/* 重做遮罩：盖住正文的浅遮罩 + 居中卡片 */
.mlp-veil{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38)}
.mlp-veil-card{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:min(420px,88vw);max-width:100%;min-width:0;padding:14px 16px 15px;border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 18px 44px rgba(0,0,0,.4)}
.mlp-veil-hint{color:var(--dsw-alias-label-secondary);font-size:var(--mlp-fs-3);line-height:1.6}
/* 工作区外层壳（多工作区）：顶部精简工作区栏 + 内层面板占满剩余高度 */
.mlp-ws-host{height:100%;min-height:520px;display:flex;flex-direction:column}
.mlp-ws-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);font-size:var(--mlp-fs-3);color:var(--dsw-alias-label-secondary)}
.mlp-ws-label{flex:0 0 auto;font-size:var(--mlp-fs-5);letter-spacing:.02em}
/* 工作区选择保留原生 <select>（DSH 0.3.0-rc.4 没有公开 Select；官方禁止插件直接 import 宿主 Client 包）。
   配色/边框沿 DSH 设计令牌（border-l4、bg-layer-3、label-primary、聚焦 business 主色描边、禁用 label-tertiary）；
   尺寸用面板标准控件（.mlp-input / .mlp-btn：26px 高、12px 字号、0 8px 内边距、radius-sm 8px 圆角），
   不用设置页 .input 的 34px/13px/radius-md 大控件尺寸。 */
.mlp-ws-select{box-sizing:border-box;height:26px;min-width:160px;max-width:100%;padding:0 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--mlp-fs-3);cursor:pointer}
.mlp-ws-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.mlp-ws-select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.mlp-ws-state{color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-5)}
.mlp-ws-error{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-state-danger);font-size:var(--mlp-fs-4)}
.mlp-ws-placeholder{padding:16px 12px;color:var(--dsw-alias-label-tertiary);font-size:var(--mlp-fs-3)}
.mlp-ws-host>.mlp-root{flex:1 1 auto;min-height:0;height:auto}
@media (prefers-reduced-motion: reduce){.mlp-root,.mlp-root *{transition:none !important;animation:none !important}}
`;

/* ── 图标 ── */
/* 尺寸跟宿主走——收起态 rail 与相邻宿主面板图标按 16px 排，写死 18 会一直差一号；
 * 没传 size 时默认 18。 */
function BookIcon(props) {
  const size = Number(props && props.size) > 0 ? Number(props.size) : 18;
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block' },
    },
    h('path', { d: 'M4 5.2A1.2 1.2 0 0 1 5.2 4H11v15H5.2A1.2 1.2 0 0 1 4 17.8Z' }),
    h('path', { d: 'M20 5.2A1.2 1.2 0 0 0 18.8 4H13v15h5.8A1.2 1.2 0 0 0 20 17.8Z' }),
  );
}

/* 折叠/展开与全屏共用一个箭头，方向由 dir 决定 */
function Chevron(props) {
  const dir = props && props.dir ? props.dir : 'down';
  const paths = {
    up: 'M6 14l6-6 6 6',
    down: 'M6 10l6 6 6-6',
    left: 'M14 6l-6 6 6 6',
    right: 'M10 6l6 6-6 6',
  };
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 14,
      height: 14,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.9,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      style: { display: 'block', flex: '0 0 auto' },
    },
    h('path', { d: paths[dir] || paths.down }),
  );
}

/* ── 桥：只接受来自当前 iframe 且频道/版本一致的消息 ── */
