/**
 * 当前方案的单切面续算：优先保留最近编辑位置之前的运行状态，不保留完整结果或分支历史。
 * 战斗执行、保存和恢复仍由正式会话完成；这里仅决定什么时候复用。
 */
import type { ScenarioDocument } from '../../core/project/schema';
import { encodeProjectNumber } from '../../core/project/serialization';
import { resolveScenarioInitialFrame } from '../../core/project/skillCastPlacement';
import { CombatInputSchedule, type CombatInputScheduleCheckpoint } from './combatInputSchedule';
import type { ScenarioSimulationService } from './scenarioSimulationService';
import { assertScenarioSimulationEndFrame } from './runStandardPlayerDamageScenarioSimulation';

import { simulationSettings } from './scenarioSimulationInputs';

type InputPlan = ReturnType<ScenarioSimulationService['compileInputSchedule']>;
interface SavedPrefix {
  frame: number;
  checkpoint: CombatInputScheduleCheckpoint;
}

/** 同一接续组全部在锚点帧登记，尚未出手的成员也属于该帧的输入。 */
function describeInputs(scenario: ScenarioDocument, plan: InputPlan, initialFrame: number) {
  const setup = JSON.stringify(
    {
      ...simulationSettings(scenario),
      tracks: scenario.tracks.map(track => track && { ...track, skillCasts: undefined }),
      markers: scenario.markers.filter(
        m => m.kind === 'enemyTargetSwitch' || m.kind === 'cycleBoundary',
      ),
      initialFrame,
    },
    encodeProjectNumber,
  );
  const groups = new Map(plan.groups.map(group => [group.castIds[0]!, group]));
  const custom = new Map<string, string>();
  for (const track of scenario.tracks)
    for (const cast of track?.skillCasts ?? [])
      if (cast.customDefinition)
        custom.set(cast.id, JSON.stringify(cast.customDefinition, encodeProjectNumber));
  // 正式输入含轨道、声明顺序、技能及随机参数。另计组成员关系和不在输入里的自定义程序。
  const frames = plan.inputs.map(input => ({
    frame: input.frame,
    key: JSON.stringify([
      input,
      input.skills?.map(({ castId }) =>
        castId === undefined ? null : [groups.get(castId), custom.get(castId)],
      ),
    ]),
  }));
  return { setup, frames };
}

type InputDescription = ReturnType<typeof describeInputs>;

function firstChangedFrame(
  previous: InputDescription | undefined,
  current: InputDescription,
): number {
  if (!previous || previous.setup !== current.setup) return -Infinity;
  const a = previous.frames;
  const b = current.frames;
  let i = 0;
  while (i < a.length && i < b.length && a[i]!.key === b[i]!.key) i++;
  return Math.min(a[i]?.frame ?? Infinity, b[i]?.frame ?? Infinity);
}

export class IncrementalScenarioSimulation {
  #saved: SavedPrefix | undefined;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #previous: InputDescription | undefined;
  #preferredFrame: number | undefined;
  constructor(private readonly now: () => number = () => performance.now()) {}
  /** 最近一次复用的切面帧；null 表示本次从头执行。 */
  resumedFromFrame: number | null = null;

  clear(): void {
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#previous = undefined;
    this.#preferredFrame = undefined;
    this.#saved = undefined;
    this.resumedFromFrame = null;
  }

  run(service: ScenarioSimulationService, scenario: ScenarioDocument, endFrame: number) {
    assertScenarioSimulationEndFrame(scenario, endFrame);
    this.resumedFromFrame = null;
    const plan = service.compileInputSchedule(scenario);
    const initialFrame = resolveScenarioInitialFrame(scenario);
    const description = describeInputs(scenario, plan, initialFrame);
    const changed = firstChangedFrame(this.#previous, description);
    // 留一秒供左右拖动。保存帧也属于历史，不能覆盖变化帧。
    if (changed === -Infinity) this.#preferredFrame = undefined;
    else if (changed <= endFrame) this.#preferredFrame = Math.max(initialFrame, changed - 31);
    const target = Math.min(
      endFrame - 1,
      this.#preferredFrame ?? Math.floor((initialFrame + endFrame) / 2),
    );
    // 每次成功后，保存点及以前的输入都与 #previous 相同。
    const saved = this.#saved;
    let schedule: CombatInputSchedule;
    if (saved && saved.frame < endFrame && saved.frame < changed) {
      this.resumedFromFrame = saved.frame;
      schedule = this.#fork(saved, plan);
    } else {
      this.#saved = undefined;
      schedule = new CombatInputSchedule(
        service.createInputCombatSession(scenario, initialFrame),
        plan.inputs,
        plan.groups,
        plan.customSkillPrograms,
      );
    }
    // 只在离编辑处超过三秒时前移切面，短轴免去保存和恢复成本。
    const resumed = this.resumedFromFrame;
    const capture = resumed === null ? target > initialFrame : target > resumed + 90;
    let candidate: SavedPrefix | undefined;
    if (capture) {
      const startedAt = this.now();
      schedule.advanceToFrame(target);
      if (
        (resumed !== null || this.now() - startedAt >= 25) &&
        schedule.session.runtime.readHistory().length <= 20_000
      ) {
        candidate = { frame: target, checkpoint: schedule.save() };
      }
    }
    schedule.advanceToFrame(endFrame);
    const result = schedule.session.collectResult();
    if (candidate) this.#saved = candidate;
    this.#previous = description;
    this.#releaseWhenIdle();
    return result;
  }

  #releaseWhenIdle(): void {
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    // 只为一轮连续编辑付出额外内存，停手后不长期保留。
    this.#expiry = setTimeout(() => this.clear(), 15_000);
  }

  #fork(saved: SavedPrefix, plan: InputPlan): CombatInputSchedule {
    const inputs = plan.inputs.filter(input => input.frame > saved.frame);
    const ids = new Set(inputs.flatMap(input => (input.skills ?? []).map(skill => skill.castId)));
    return saved.checkpoint.replaceFuture(
      inputs,
      plan.groups.filter(group => group.castIds.every(id => ids.has(id))),
      plan.customSkillPrograms.filter(binding => ids.has(binding.castId)),
    );
  }
}
