import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 创建生成器工作目录。原子替换使用目标同级目录，保证 Windows 下不会跨卷重命名；
 * 其他不参与发布的临时工作默认留在项目 tmp。
 */
export async function createCompilerTemporaryDirectory(
  prefix: string,
  parentDirectory?: string,
): Promise<string> {
  if (!/^[a-z0-9-]+$/i.test(prefix)) throw new Error(`unsafe temporary prefix ${prefix}`);
  const parent =
    parentDirectory === undefined
      ? path.resolve(import.meta.dirname, '../../../tmp/game-data-writes')
      : path.resolve(parentDirectory);
  await fs.mkdir(parent, { recursive: true });
  return fs.mkdtemp(path.join(parent, `.endaxis-${prefix}-`));
}

/**
 * Windows 索引器、杀毒软件或资源管理器可能短暂持有大型新目录句柄；仅对占用错误
 * 在约 117 秒窗口内重试同一次原子 rename。大型批次曾被本机实时扫描器占用超过半分钟；
 * 不能改成复制发布，否则失败时会暴露半份目录。
 * 调用方负责路径与覆盖策略；这里不删目标、不复制目录，也不更换发布位置。
 */
export async function renameWithRetry(source: string, destination: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(source, destination);
      return;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : undefined;
      if ((code !== 'EPERM' && code !== 'EBUSY') || attempt >= 120) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(25 * 2 ** attempt, 1_000)));
    }
  }
}

/** 仅在发布或回滚结束后清理。清理失败不能改变发布结果，也不能掩盖原始错误。 */
export async function cleanupPublicationWorkspace(workspace: string): Promise<void> {
  try {
    await fs.rm(workspace, { recursive: true, force: true });
  } catch (error) {
    console.warn(`Failed to clean up game-data publication workspace ${workspace}`, error);
  }
}

/** 先在目标所在卷写完整文件，成功后用一次重命名发布。 */
export async function writeAtomicFile(output: string, content: string | Uint8Array): Promise<void> {
  const workspace = await createCompilerTemporaryDirectory('atomic-file', path.dirname(output));
  const temporary = path.join(workspace, 'generated');
  try {
    await fs.writeFile(temporary, content, { flag: 'wx' });
    await renameWithRetry(temporary, output);
  } finally {
    await cleanupPublicationWorkspace(workspace);
  }
}

export async function writeAtomicJson(output: string, value: unknown): Promise<void> {
  await writeAtomicFile(output, `${JSON.stringify(value, null, 2)}\n`);
}

export async function runConcurrent<T>(
  values: readonly T[],
  workers: number,
  run: (value: T) => Promise<void>,
): Promise<void> {
  if (!Number.isSafeInteger(workers) || workers < 1)
    throw new RangeError('workers must be a positive integer');
  let nextIndex = 0;
  let failed = false;
  let failure: unknown;
  await Promise.all(
    Array.from({ length: Math.min(workers, values.length) }, async () => {
      while (!failed && nextIndex < values.length) {
        const value = values[nextIndex++]!;
        try {
          await run(value);
        } catch (error) {
          if (!failed) {
            failed = true;
            failure = error;
          }
        }
      }
    }),
  );
  if (failed) throw failure;
}
