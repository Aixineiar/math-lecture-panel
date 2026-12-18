/* apply 资产探测（TK-27 / D11-#1，短期止血）：digest 的风格资产在渲染期才读，
 * import 图兜不住缺失。资产 vendor 入包后由 apply() 经本模块探测存在性，
 * 缺失即抛带下一步指引的 config-invalid，宿主不带残缺资产启动。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { PREFIX, errorCode } from '../vendor/shared/errors.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/* vendor 为扁平部署镜像，布局独立于源 generated/+runtime/。 */
const VENDOR_STYLES_DIR = path.resolve(__dirname, '../vendor/template/styles');
/* finalizeDigestDocument 渲染期读取的三份资产（见 lib/digest.mjs）。 */
export const DIGEST_ASSET_FILES = ['dual.css', path.join('lecture-paper', 'chrome.html'), 'reading-core.js'];

export function missingDigestAssets(stylesDir = VENDOR_STYLES_DIR) {
  return DIGEST_ASSET_FILES.filter((rel) => {
    try {
      return !fs.statSync(path.join(stylesDir, rel)).isFile();
    } catch {
      return true;
    }
  });
}

export function assertDigestAssets(stylesDir = VENDOR_STYLES_DIR) {
  const missing = missingDigestAssets(stylesDir);
  if (missing.length > 0) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      `digest assets missing from host package: ${missing.join(', ')} (expected under ${stylesDir}). 请重新安装完整的 @aixineiar/math-lecture 包（npm pack 的 files 须包含 vendor/），或恢复 vendor/template/styles 下缺失文件后重启插件。`,
      { missing, stylesDir },
    );
  }
}
