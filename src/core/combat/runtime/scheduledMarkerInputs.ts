import { sameDocumentValue } from '../../sameDocumentValue';
import { validateExternalEvent } from '../events/externalCombatEventRuntime';
import type { OperatorControlConfiguration } from '../skills/operatorControlRuntime';
import type { CombatRuntimeProgram } from './combatRuntimeProgram';
import type {
  ConsumableUseInput,
  DodgeInput,
  ExternalCombatEventInput,
  ScheduledConsumableUseInput,
  ScheduledDodgeInput,
  ScheduledExternalCombatEventInput,
  ScheduledSkillInput,
} from '../state/environmentState';

interface MarkerSchedule {
  readonly scheduledSwitches?: OperatorControlConfiguration['scheduledSwitches'];
  readonly consumableUses?: readonly ScheduledConsumableUseInput[];
  readonly dodges?: readonly ScheduledDodgeInput[];
  readonly externalEvents?: readonly ScheduledExternalCombatEventInput[];
}

interface FrameInputs {
  frame: number;
  controlledOperatorId?: string | null;
  consumableUses: ConsumableUseInput[];
  dodges?: DodgeInput[];
  externalEvents: ExternalCombatEventInput[];
  skills: Omit<ScheduledSkillInput, 'frame'>[];
}

/** 整轴与分段模拟共用。按时间索引标记，各阶段只读取当前帧，同帧切人取最后一项。 */
export function indexFrameInputs(
  { scheduledSwitches, consumableUses, dodges, externalEvents }: MarkerSchedule,
  skills?: readonly ScheduledSkillInput[],
): ReadonlyMap<number, FrameInputs> {
  const frames = new Map<number, FrameInputs>();
  const at = (frame: number) => {
    if (!Number.isSafeInteger(frame)) throw new RangeError('input frame must be a safe integer');
    let input = frames.get(frame);
    if (!input) {
      input = { frame, consumableUses: [], skills: [], externalEvents: [] };
      frames.set(frame, input);
    }
    return input;
  };
  for (const { frame, ...skill } of skills ?? []) at(frame).skills.push(skill);
  for (const { frame, operatorId } of scheduledSwitches ?? [])
    at(frame).controlledOperatorId = operatorId;
  for (const { frame, ...use } of consumableUses ?? []) at(frame).consumableUses.push(use);
  let previous = -Infinity;
  for (const { frame, ...dodge } of dodges ?? []) {
    if (frame < previous) throw new Error('scheduled dodge inputs must be ordered by frame');
    if (!dodge.dodgeId || !dodge.operatorId)
      throw new TypeError('dodge inputs require stable dodge and operator identities');
    (at(frame).dodges ??= []).push(dodge);
    previous = frame;
  }
  previous = -Infinity;
  for (const { frame, ...event } of externalEvents ?? []) {
    if (frame < 0) throw new RangeError('external event frame must be a non-negative integer');
    if (frame < previous)
      throw new Error('scheduled external event inputs must be ordered by frame');
    validateExternalEvent(event);
    at(frame).externalEvents.push(event);
    previous = frame;
  }
  return frames;
}

export function hasScheduledInputs(program: CombatRuntimeProgram) {
  return !!(
    program.operatorControl?.scheduledSwitches.length ||
    program.inputs?.length ||
    program.consumableUses?.length ||
    program.dodgeInputs?.length ||
    program.externalEvents?.length ||
    program.skillInputGroups?.length ||
    program.continuationPlan
  );
}

/** 时间线中的标记按干员轨道收集，数组本身不一定按帧排序。只比较已经结算的有效输入。 */
export function checkMarkerPrefix(
  previous: ReadonlyMap<number, FrameInputs>,
  next: ReadonlyMap<number, FrameInputs>,
  boundary: number,
) {
  if (previous === next) return;
  for (const frame of new Set([...previous.keys(), ...next.keys()])) {
    if (frame >= boundary) continue;
    const before = previous.get(frame);
    const after = next.get(frame);
    if (before?.controlledOperatorId !== after?.controlledOperatorId)
      throw new Error('restored control switch prefix does not match program');
    if (!sameDocumentValue(before?.consumableUses ?? [], after?.consumableUses ?? []))
      throw new Error('restored consumable use prefix does not match program');
    if (!sameDocumentValue(before?.dodges, after?.dodges))
      throw new Error('restored dodge input prefix does not match program');
    if (!sameDocumentValue(before?.externalEvents ?? [], after?.externalEvents ?? []))
      throw new Error('restored external event prefix does not match program');
  }
}
