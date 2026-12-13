import { inheritanceInputFrames } from './inheritanceInputFrames';
import type { ScenarioDocument } from '../../core/project/schema';
import type { ContinuationPlan } from '../../core/combat/runtime/combatInputRuntime';
import { encodeProjectNumber } from '../../core/project/serialization';

import {
  getSkillCastPlacementChains,
  resolveScenarioInitialFrame,
} from '../../core/project/skillCastPlacement';
import {
  markerHistory,
  resolveDodgeMarkerLastInputFrame,
} from '../../core/project/scenarioMarkers';
import { CombatInputSchedule, type CombatInputScheduleCheckpoint } from './combatInputSchedule';
import { simulationSettings } from './scenarioSimulationInputs';
import type { ScenarioSimulationService } from './scenarioSimulationService';

/** 服务实例绑定固定仓库；这里只缓存一个冻结前缀，替换或清空时释放检查点。 */
export class InheritedScenarioSimulation {
  #saved: { key: string; checkpoint: CombatInputScheduleCheckpoint } | undefined;
  resumedFromFrame: number | null = null;

  clear(): void {
    this.#saved = undefined;
    this.resumedFromFrame = null;
  }

  run(
    service: ScenarioSimulationService,
    scenario: ScenarioDocument,
    endFrame: number,
    continuationPlan?: ContinuationPlan,
  ) {
    this.resumedFromFrame = null;
    const { inheritance, inputRecording: _recording, ...base } = scenario;
    const boundary = inheritance!.frame;
    if (boundary < resolveScenarioInitialFrame(scenario))
      throw new RangeError('inheritance precedes the source simulation');
    if (!Number.isSafeInteger(boundary) || endFrame < boundary)
      throw new RangeError('inherited simulation must reach its input boundary');
    const historicalIds = new Set<string>();
    // 编译器只读输入。历史和未来各建轨道列表，不复制构筑、技能图或录制事件。
    const prefix: ScenarioDocument = {
      ...base,
      tracks: [...base.tracks],
      battle: { ...base.battle, durationFrames: Math.max(0, boundary) },
    };
    const suffix: ScenarioDocument = { ...base, tracks: [...base.tracks] };
    for (const [slot, track] of base.tracks.entries()) {
      if (track === null) continue;
      for (const chain of getSkillCastPlacementChains(track.skillCasts)) {
        if (chain.anchor.placement.startFrame! < boundary)
          for (const cast of chain.casts) historicalIds.add(cast.id);
      }
      const history = [];
      const future = [];
      for (const cast of track.skillCasts) {
        if (!historicalIds.has(cast.id)) {
          future.push(cast);
          continue;
        }
        // 历史只关心是否禁用，颜色或位置锁不影响切面。
        const { presentation, ...input } = cast;
        history.push(
          presentation?.disabled ? { ...input, presentation: { disabled: true } } : input,
        );
      }
      prefix.tracks[slot] = { ...track, skillCasts: history };
      suffix.tracks[slot] = { ...track, skillCasts: future };
    }
    // 敌方主目标切换随战斗环境注册，检查点派生的后续模拟仍使用这份完整时间表。
    prefix.markers = [
      ...markerHistory(prefix, boundary).filter(
        marker => marker.kind !== 'cycleBoundary' && marker.kind !== 'enemyTargetSwitch',
      ),
      ...prefix.markers.filter(marker => marker.kind === 'enemyTargetSwitch'),
    ];
    // 编辑范围和展示内容不参与历史运行环境，也不使前缀失效。
    delete prefix.battle.simulationRange;
    const key = JSON.stringify(
      { boundary, ...simulationSettings(prefix), tracks: prefix.tracks },
      encodeProjectNumber,
    );
    let saved = this.#saved;
    if (saved?.key === key) {
      this.resumedFromFrame = boundary - 1;
    } else {
      const plan = service.compileInputSchedule(prefix);
      const initialFrame = Math.min(0, boundary, ...plan.inputs.map(input => input.frame));
      const session = service.createInputCombatSession(prefix, initialFrame);
      const schedule = new CombatInputSchedule(
        session,
        plan.inputs,
        plan.groups,
        plan.customSkillPrograms,
      );
      if (initialFrame < boundary) schedule.advanceToFrame(boundary - 1);
      // 已中断的后缀有确定的结果。只有仍可执行的未来输入不能放入历史。
      const resolved = inheritanceInputFrames(session.runtime.readHistory().entries());
      for (const group of plan.groups)
        if (group.castIds.some(id => resolved(id, group.anchorCastId) === undefined))
          throw new Error('continuous group crosses the inheritance input boundary');
      saved = { key, checkpoint: schedule.save() };
      this.#saved = saved;
    }
    suffix.markers = suffix.markers.filter(
      m => (m.kind === 'dodge' ? resolveDodgeMarkerLastInputFrame(m) : m.frame) >= boundary,
    );
    const plan = service.compileInputSchedule(suffix);
    if (continuationPlan?.castIds.some(id => historicalIds.has(id)))
      throw new Error('continuation planning cannot change inherited history');
    const branch = saved.checkpoint.replaceFuture(
      // 一个标签可以跨过边界，但历史 Dash 不得重放，只提交仍在未来的成功事实。
      plan.inputs.filter(input => input.frame >= boundary),
      plan.groups,
      plan.customSkillPrograms,
      continuationPlan,
    );
    branch.advanceToFrame(endFrame);
    return branch.session.collectResult();
  }
}
