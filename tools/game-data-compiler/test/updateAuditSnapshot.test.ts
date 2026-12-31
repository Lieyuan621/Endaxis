import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { extractBase } from '../scripts/updateAudit/versions.ts';

vi.mock('node:child_process', { spy: true });

it('基准快照带上应用配置，并在自己的目录中构建旧版战斗内核', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'endaxis-base-'));
  try {
    // 只替代 Git 归档。实际执行快照里的轻量构建脚本，无需提交历史或 Rust 编译。
    const archive = zipSync({
      'tsconfig.app.json': strToU8('{}'),
      'packages/battle-kernel/bridge/build.mjs': strToU8(`
        import { copyFileSync } from 'node:fs';
        copyFileSync('tsconfig.app.json', 'packages/battle-kernel/built.json');
      `),
    });
    vi.mocked(execFileSync).mockReturnValueOnce(Buffer.from(archive));
    await extractBase('base', root);
    expect(execFileSync).toHaveBeenCalledWith(
      'git',
      expect.arrayContaining(['archive', 'base', 'packages', 'tsconfig.app.json']),
      expect.anything(),
    );
    expect(await fs.readFile(path.join(root, 'packages/battle-kernel/built.json'), 'utf8')).toBe(
      '{}',
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
