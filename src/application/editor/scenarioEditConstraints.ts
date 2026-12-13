import type { ScenarioDocument, SkillCastDocument } from '../../core/project/schema';
import { getSkillCastPlacementChains } from '../../core/project/skillCastPlacement';
import { sameDocumentValue } from './sameDocumentValue';

/** 编辑约束只检查作者输入，不把模拟结果或界面状态作为可编辑文档保存。 */
export class ScenarioEditConstraintError extends Error {
  constructor(
    readonly inputId: string,
    readonly code = 'locked-input-position',
  ) {
    super(`${code}: ${inputId}`);
    this.name = 'ScenarioEditConstraintError';
  }
}

export interface ScenarioEditPolicy {
  readonly configurationLocked?: boolean;
  readonly inputBeforeFrame?: number;
  readonly lockedInputs?: readonly { readonly kind: ScenarioInputKind; readonly id: string }[];
  /** 必须来自对应文档的已确认输入位置；不能用旧模拟结果解析候选文档。 */
  readonly resolveSkillFrame?: (scenario: ScenarioDocument, castId: string) => number | undefined;
}

type ScenarioInputKind =
  | 'enemyTargetSwitch'
  | 'skill'
  | 'consumable'
  | 'controlSwitch'
  | 'pickup'
  | 'operatorHit'
  | 'comboCooldownControl'
  | 'dodge'
  | 'dodgeSuccess';
interface EditableInput {
  kind: ScenarioInputKind;
  id: string;
  frame: number | undefined;
  value: unknown;
}

function equal(left: unknown, right: unknown): boolean {
  return sameDocumentValue(left, right, Object.is);
}

function inputs(scenario: ScenarioDocument, policy: ScenarioEditPolicy): EditableInput[] {
  const result: EditableInput[] = [];
  for (const [trackIndex, track] of scenario.tracks.entries()) {
    if (track === null) continue;
    // 继承时已截断跨越边界的连续组。按组锚点区分历史和未来，比较时仍按文档顺序。
    const anchors = new Map<SkillCastDocument, number>();
    if (scenario.inheritance && !policy.resolveSkillFrame) {
      for (const { anchor, casts } of getSkillCastPlacementChains(track.skillCasts)) {
        for (const cast of casts) anchors.set(cast, anchor.placement.startFrame!);
      }
    }
    for (const cast of track.skillCasts) {
      const { presentation, ...input } = cast;
      result.push({
        kind: 'skill',
        id: cast.id,
        frame:
          cast.placement.startFrame ??
          anchors.get(cast) ??
          policy.resolveSkillFrame?.(scenario, cast.id),
        value: {
          trackIndex,
          trackId: track.id,
          ...input,
          disabled: presentation?.disabled ?? false,
        },
      });
    }
  }
  for (const marker of scenario.markers) {
    if (marker.kind === 'cycleBoundary') continue;
    const { kind, id, frame } = marker;
    if (marker.kind !== 'dodge') {
      result.push({
        kind: kind === 'consumableUse' ? 'consumable' : kind,
        id,
        frame,
        value: marker,
      });
      continue;
    }
    const { mode, ...dash } = marker;
    result.push({ kind: 'dodge', id, frame, value: dash });
    if (mode.kind === 'perfectDodge') {
      const successFrame = frame + mode.successDelayFrames;
      result.push({
        kind: 'dodgeSuccess',
        id,
        frame: successFrame,
        value: { owner: marker.owner, frame: successFrame },
      });
    }
  }
  return result;
}

function configuration(scenario: ScenarioDocument) {
  return {
    tracks: scenario.tracks.map(track => {
      if (track === null) return null;
      const { skillCasts: _skills, ...config } = track;
      return config;
    }),
    level: scenario.level,
    mechanics: scenario.mechanics,
    globalConfig: scenario.globalConfig,
    prepFrames: scenario.battle.prepFrames,
    resources: scenario.battle.resourceRules,
    random: scenario.battle.random,
    automaticPickup: scenario.battle.automaticPickup,
    automaticControlSwitches: scenario.battle.automaticControlSwitches,
    enemyAutomaticDeath: scenario.battle.enemyAutomaticDeath,
    comboSkillPriority: scenario.battle.comboSkillPriority,
  };
}

export function assertScenarioPolicy(
  before: ScenarioDocument,
  after: ScenarioDocument,
  policy: ScenarioEditPolicy,
) {
  if (before === after) return;
  // 继承只是固定策略的一个调用方；禁止通过编辑元数据卸掉固有约束。
  if (before.inheritance !== undefined) {
    if (!equal(before.inheritance, after.inheritance))
      throw new ScenarioEditConstraintError(before.id, 'fixed-inheritance-boundary');
    if (after.battle.simulationRange?.startFrame !== before.battle.simulationRange?.startFrame)
      throw new ScenarioEditConstraintError(before.id, 'fixed-inheritance-boundary');
    policy = {
      ...policy,
      configurationLocked: true,
      inputBeforeFrame: Math.max(
        before.inheritance.frame,
        policy.inputBeforeFrame ?? before.inheritance.frame,
      ),
    };
  }
  if (policy.configurationLocked && !equal(configuration(before), configuration(after)))
    throw new ScenarioEditConstraintError(before.id, 'locked-configuration');
  if (policy.inputBeforeFrame === undefined && !policy.lockedInputs?.length) return;
  const previous = inputs(before, policy),
    next = inputs(after, policy);
  for (const ref of policy.lockedInputs ?? []) {
    const a = previous.find(input => input.kind === ref.kind && input.id === ref.id);
    const b = next.find(input => input.kind === ref.kind && input.id === ref.id);
    if (a?.frame === undefined || b?.frame === undefined)
      throw new ScenarioEditConstraintError(ref.id, 'unresolved-input-position');
    if (a === undefined || b === undefined || !equal(a, b))
      throw new ScenarioEditConstraintError(ref.id, 'locked-input');
  }
  const boundary = policy.inputBeforeFrame;
  if (boundary === undefined) return;
  if (!Number.isSafeInteger(boundary)) throw new RangeError('input boundary must be an integer');
  for (const input of [...previous, ...next]) {
    if (input.frame === undefined || !Number.isSafeInteger(input.frame))
      throw new ScenarioEditConstraintError(input.id, 'unresolved-input-position');
  }
  // 比较完整有序历史，既保护对象，也保护空白和同帧声明顺序。
  if (
    !equal(
      previous.filter(input => input.frame! < boundary),
      next.filter(input => input.frame! < boundary),
    )
  )
    throw new ScenarioEditConstraintError(before.id, 'frozen-input-history');
  if (
    after.battle.durationFrames < boundary ||
    (after.battle.simulationRange?.endFrame ?? boundary) < boundary
  )
    throw new ScenarioEditConstraintError(before.id, 'end-before-input-boundary');
}

/**
 * 现有 locked 表示位置锁。检查旧文档的锁，避免“解锁并移动”在一笔事务中绕过保护。
 * 连续成员的位置依赖前驱，必须同时保护前驱链；不锁定定义计算出的展示宽度。
 */
export function assertScenarioEditAllowed(
  before: ScenarioDocument,
  after: ScenarioDocument,
  policy: ScenarioEditPolicy = {},
): void {
  if (before === after) return;
  assertScenarioPolicy(before, after, policy);
  if (before.tracks === after.tracks) return;
  const locked = before.tracks.flatMap(track =>
    (track?.skillCasts ?? []).filter(cast => cast.presentation?.locked),
  );
  if (locked.length === 0) return;
  const index = (scenario: ScenarioDocument) => {
    const entries = new Map<string, { trackId: string; cast: SkillCastDocument }>();
    for (const track of scenario.tracks) {
      if (track === null) continue;
      for (const cast of track.skillCasts) {
        if (entries.has(cast.id)) throw new Error(`Duplicate skill input '${cast.id}'`);
        entries.set(cast.id, { trackId: track.id, cast });
      }
    }
    return entries;
  };
  const oldInputs = index(before);
  const newInputs = index(after);
  // 同一连续组的多个锁块共用前驱。只有本轮回到已检查的成员才是环。
  const checkedBy = new Map<string, string>();
  for (const lockedCast of locked) {
    let id: string | undefined = lockedCast.id;
    while (id !== undefined) {
      const checked = checkedBy.get(id);
      if (checked === lockedCast.id) throw new ScenarioEditConstraintError(lockedCast.id);
      if (checked !== undefined) break;
      checkedBy.set(id, lockedCast.id);
      const oldInput = oldInputs.get(id);
      const newInput = newInputs.get(id);
      if (
        oldInput === undefined ||
        newInput === undefined ||
        oldInput.trackId !== newInput.trackId ||
        oldInput.cast.placement.startFrame !== newInput.cast.placement.startFrame ||
        oldInput.cast.placement.afterCastId !== newInput.cast.placement.afterCastId
      )
        throw new ScenarioEditConstraintError(lockedCast.id);
      id = oldInput.cast.placement.afterCastId;
    }
  }
}
