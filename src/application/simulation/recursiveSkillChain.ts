import { skillInputIssues } from '../../core/combat/skills/combatInputExecution';
import type { ScenarioDocument } from '../../core/project/schema';
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import type { ContinuationPlan } from '../../core/combat/runtime/combatInputRuntime';

/** 编辑建议使用预留的文档身份；不进入存档，不改技能定义。 */
export interface RecursiveSkillChain {
  readonly allowedSkillKeys: readonly string[];
  readonly terminalSkillKey: string;
  /** 由技能组 maxSegments 预留的追加身份；耗尽即停止，不另设私有段数上限。 */
  readonly reservedCastIds: readonly string[];
}

export function planRecursiveSkillChain(input: {
  readonly scenario: ScenarioDocument;
  readonly seedCastId: string;
  readonly extension: RecursiveSkillChain;
  readonly endFrame: number;
  readonly run: (
    scenario: ScenarioDocument,
    endFrame: number,
    plan?: ContinuationPlan,
  ) => CombatReceiptView;
}) {
  const scenario = structuredClone(input.scenario);
  const track = scenario.tracks.find(track =>
    track?.skillCasts.some(cast => cast.id === input.seedCastId),
  );
  const seed = track?.skillCasts.find(cast => cast.id === input.seedCastId);
  if (!track || !seed || seed.source.kind !== 'operatorSkill')
    throw new Error('missing recursive chain seed');
  const seedFrame = seed.placement.startFrame;
  if (seedFrame === undefined) throw new Error('recursive placement requires an absolute seed');
  const castIds = [seed.id];
  const occupiedIds = new Set(
    scenario.tracks.flatMap(track => track?.skillCasts.map(cast => cast.id) ?? []),
  );
  const reserved = input.extension.reservedCastIds;
  if (new Set(reserved).size !== reserved.length || reserved.some(id => occupiedIds.has(id))) {
    throw new Error('recursive chain requires unique reserved cast IDs');
  }
  const stopFrame = Math.min(
    input.endFrame,
    ...track.skillCasts.flatMap(cast =>
      cast.id !== seed.id &&
      cast.placement.startFrame !== undefined &&
      cast.placement.startFrame >= seedFrame
        ? [cast.placement.startFrame - 1]
        : [],
    ),
  );
  const finish = (complete: boolean) => ({ scenario, skillCastIds: castIds, complete });
  if (seedFrame > stopFrame || seed.presentation?.disabled) return finish(false);
  const { terminalSkillKey, allowedSkillKeys } = input.extension;
  const planIds = [seed.id, ...reserved];
  const run = input.run(
    scenario,
    Math.max(0, stopFrame),
    reserved.length === 0
      ? undefined
      : {
          mode: 'recursive',
          castIds: planIds,
          allowedSkillKeys,
          terminalSkillKey,
        },
  );
  // 只写回真实受理且没有输入诊断的连续前缀，失败也保留原来的首段。
  let next = 0;
  for (const entry of run.entries()) {
    const id = planIds[next];
    if (id === undefined || entry.data?.castId !== id) continue;
    // 预备阶段仍要模拟至第 0 帧，不能把停止点之后的输入写回。
    if (entry.frame > stopFrame || skillInputIssues.has(entry.event)) return finish(false);
    if (entry.event !== 'SkillInputProcessed') continue;
    const key = entry.data.skillId;
    if (entry.data.accepted !== true || typeof key !== 'string') return finish(false);
    if (next > 0) {
      track.skillCasts.push({
        id,
        source: { ...seed.source, skillKey: key },
        placement: { startFrame: entry.frame },
      });
      castIds.push(id);
    }
    if (key === terminalSkillKey) return finish(true);
    if (++next === planIds.length) break;
  }
  return finish(false);
}
