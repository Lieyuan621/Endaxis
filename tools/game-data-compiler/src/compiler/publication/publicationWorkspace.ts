import fs from 'node:fs/promises';

/** 仅在发布或回滚结束后清理。清理失败不能改变发布结果，也不能掩盖原始错误。 */
export async function cleanupPublicationWorkspace(workspace: string): Promise<void> {
  try {
    await fs.rm(workspace, { recursive: true, force: true });
  } catch (error) {
    console.warn(`Failed to clean up game-data publication workspace ${workspace}`, error);
  }
}
