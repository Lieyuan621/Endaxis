/** 仅用于可丢弃的界面偏好。项目与干员预设必须向用户报告读写失败。 */
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readJsonPreference(key: string): unknown {
  const raw = readPreference(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function preferenceFields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 保留原来的纯文本键及结构化设置格式。存储被禁用或已满时，本次会话仍可操作。 */
export function writePreference(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    // 显示设置不阻断编辑。
  }
}
