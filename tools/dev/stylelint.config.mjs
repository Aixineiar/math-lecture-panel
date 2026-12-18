/*
 * Stylelint 配置（TK-46 / TK-127 / TK-133 / TK-83，无产物检查模式，不自动修复）。
 * 位于 tools/dev 下以便解析同目录 node_modules 中的配置包。
 * 说明: 平铺布局下 stylelint 按包名解析嵌套 extends 失败，故直接合并
 * recommended 与 standard 的规则集（recommended 基线 + standard 覆盖），不走 extends。
 * 检查范围（TK-127）：lint:css 只传三份 CSS 源（base.css、host/pack.css、
 * lecture-paper/pack.css）；生成物 style.css/dual.css 由 compose-css 产出并经
 * style:check 锁定，不纳入本门。ignoreFiles 相应收敛到该范围内真实存在的对象。
 * 多包拼接结构下 rule-empty-line-before 与 no-descending-specificity 无意义，关闭。
 *
 * TK-83 放宽项：
 * - selector-class-pattern：standard 默认只认 kebab-case，显式接受 BEM 修饰符
 *   （`.mlp-note--tip` / `--warn` / `--meth` / `--info` 共 8 处，不可自动修复）。
 * - property-no-vendor-prefix：30 条 `-webkit-*` 前缀人工保留（本机不测宿主内核，
 *   删了无法回退验证），按属性名 ignore。
 * - property-no-deprecated：`base.css` 的 `page-break-inside: avoid` 是 @media print
 *   的打印兜底，人工保留；不 ignore 会被 --fix 改写成与 `break-inside: avoid` 重复的声明。
 */
import recommended from 'stylelint-config-recommended';
import standard from 'stylelint-config-standard';

export default {
  ignoreFiles: ['**/node_modules/**', 'src/template/styles/host/style.css', 'src/template/styles/dual.css'],
  rules: {
    ...recommended.rules,
    ...standard.rules,
    'rule-empty-line-before': null,
    'no-descending-specificity': null,
    'selector-class-pattern': [
      '^[a-z][a-z0-9]*(-[a-z0-9]+)*(--[a-z0-9]+(-[a-z0-9]+)*)?$',
      {
        message: (selector) => `Expected class selector "${selector}" to be kebab-case`,
      },
    ],
    'property-no-vendor-prefix': [
      true,
      {
        ignoreProperties: [
          '-webkit-text-size-adjust',
          '-webkit-mask-image',
          '-webkit-mask-repeat',
          '-webkit-mask-position',
          '-webkit-mask-size',
        ],
      },
    ],
    'property-no-deprecated': [true, { ignoreProperties: ['page-break-inside'] }],
  },
};
