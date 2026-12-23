import type { EditorSimulation } from '../simulation/editorSimulation';
import type {
  EndaxisProjectDocument,
  SkillCastDocument,
  DefinitionActionSource,
} from '../../core/project/schema';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import { resolveScenarioBuilds } from '../../core/compiler/resolveScenarioBuilds';
import { listSkillGroupDefinitionBindings } from '../../core/game-data/operatorSkillDefinitions';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';

export function resolveLegacyRuntimeReplacementSource(
  operator: OperatorDefinition,
  skillGroupKey: string,
  expectedSkillKey: string,
  actualSkillKey: string,
): { readonly skillGroupKey: string; readonly skillKey: string } | null {
  const group = operator.skillGroups.find(candidate => candidate.key === skillGroupKey);
  const slot = operator.skillSlots?.find(candidate => candidate.baseSkillKey === expectedSkillKey);
  if (
    group === undefined ||
    !listSkillGroupDefinitionBindings(group, operator).some(
      binding => binding.skill.key === expectedSkillKey,
    ) ||
    slot === undefined ||
    expectedSkillKey !== slot.baseSkillKey ||
    !slot.replacementSkillKeys.includes(actualSkillKey)
  ) {
    return null;
  }
  const targets = operator.skillGroups.filter(candidate =>
    listSkillGroupDefinitionBindings(candidate, operator).some(
      binding => binding.skill.key === actualSkillKey,
    ),
  );
  return targets.length === 1 ? { skillGroupKey: targets[0]!.key, skillKey: actualSkillKey } : null;
}

export interface LegacySkillFormAdjustment {
  readonly scenarioId: string;
  readonly castId: string;
  readonly trackIndex: number;
  readonly sourceSkillKey: string;
  readonly resolvedSkillKey: string;
}

// 导入器只允许原技能槽中有唯一归属的替代形态。实际按键命中哪个形态由战斗内核决定。
export function resolveLegacySkillForms(
  project: EndaxisProjectDocument,
  simulation: Pick<EditorSimulation, 'resolveInputForms'>,
  repository: GameDataRepository,
): LegacySkillFormAdjustment[] {
  const adjustments: LegacySkillFormAdjustment[] = [];
  for (const scenario of project.scenarios) {
    const allowed = new Map<string, string[]>();
    const casts = new Map<
      string,
      {
        trackIndex: number;
        cast: SkillCastDocument;
        source: DefinitionActionSource;
        groups: Map<string, string>;
      }
    >();
    for (const { track, trackIndex, operator } of resolveScenarioBuilds(scenario, repository)) {
      for (const cast of track.skillCasts) {
        if (cast.presentation?.disabled || cast.source.kind !== 'operatorSkill') continue;
        const source = cast.source;
        const slot = operator.skillSlots?.find(slot => slot.baseSkillKey === source.skillKey);
        if (!slot) continue;
        const groups = new Map<string, string>();
        for (const key of slot.replacementSkillKeys) {
          const replacement = resolveLegacyRuntimeReplacementSource(
            operator,
            source.skillGroupKey,
            source.skillKey,
            key,
          );
          if (replacement && key !== source.skillKey) groups.set(key, replacement.skillGroupKey);
        }
        if (!groups.size) continue;
        allowed.set(cast.id, [...groups.keys()]);
        casts.set(cast.id, { trackIndex, cast, source, groups });
      }
    }
    if (!allowed.size) continue;
    for (const [castId, resolvedSkillKey] of simulation.resolveInputForms(scenario, allowed)) {
      const { trackIndex, cast, source, groups } = casts.get(castId)!;
      const skillGroupKey = groups.get(resolvedSkillKey);
      if (skillGroupKey === undefined) throw new Error('unexpected resolved skill form');
      adjustments.push({
        scenarioId: scenario.id,
        castId,
        trackIndex,
        sourceSkillKey: source.skillKey,
        resolvedSkillKey,
      });
      cast.source = { ...source, skillGroupKey, skillKey: resolvedSkillKey };
    }
  }
  return adjustments;
}
