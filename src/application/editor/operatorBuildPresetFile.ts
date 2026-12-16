import type { OperatorBuildPreset } from './operatorBuildPreset';
import { validateTrackLoadout } from '../../core/project/scenarioValidation';
import { isObject } from '../../core/project/validationHelpers';
import type { ValidationIssue } from '../../core/validationFields';

export function parseOperatorBuildPresets(data: unknown): OperatorBuildPreset[] {
  if (!Array.isArray(data)) throw new Error('Invalid preset list');
  const ids = new Set<string>();
  for (const item of data) {
    if (
      !isObject(item) ||
      typeof item.id !== 'string' ||
      ids.has(item.id) ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      !isObject(item.build)
    )
      throw new Error('Invalid preset');
    ids.add(item.id);
    // 预设必须有干员，轨道允许空槽。其余配装规则一致。
    if (!isObject(item.build.operator)) throw new Error('Invalid preset build');
    const issues: ValidationIssue[] = [];
    validateTrackLoadout(item.build, 'build', issues);
    if (issues.length)
      throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  }
  return data as OperatorBuildPreset[];
}

export function readOperatorPresetFile(text: string): OperatorBuildPreset[] {
  const data: unknown = JSON.parse(text);
  if (!isObject(data) || data.kind !== 'EndaxisPresets' || data.schemaVersion !== 1)
    throw new Error('Invalid preset file');
  return parseOperatorBuildPresets(data.presets);
}

export function serializeOperatorPresets(presets: readonly OperatorBuildPreset[]): string {
  return JSON.stringify({ kind: 'EndaxisPresets', schemaVersion: 1, presets }, null, 2);
}

export function operatorPresetFilename(date = new Date()): string {
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  return `Endaxis_Preset-${day}.json`;
}
