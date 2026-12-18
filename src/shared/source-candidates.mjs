/* 原件快照候选链（TK-160）：verify 按文件名探测，batch 按目录探测。 */
import path from 'node:path';

export function originalCandidates(root, basename = '') {
  return [
    path.join(root, 'backup', basename),
    path.join(root, 'backup/pre-replace-20261130-102442-867/original', basename),
  ];
}
