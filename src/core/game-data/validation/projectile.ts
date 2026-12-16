import { projectileCollisionOrBlockIssue, projectileFrameIssue } from '../definitionGuards';
import { COMBAT_FACTIONS } from '../../../../packages/game-data-contract/src/primitives';
import { PROJECTILE_CALLBACK_EVENTS } from '../../../../packages/game-data-contract/src/projectileSchedule';
import { validateTargetQuery } from './combatConditions';
import {
  TAG_QUERY_TYPES_SET,
  validateActionValueOperand,
  validateGameplayTags,
} from './definitionValues';
import {
  asRecord,
  push,
  requireBoolean,
  requireEnum,
  requireFiniteNumber,
  requireString,
  type ValidationIssue,
} from '../../validationFields';

const EVENTS = new Set<string>(PROJECTILE_CALLBACK_EVENTS);
const HIT_TARGETS = new Set(['controlledOperator', 'allOperators', 'currentTarget']);
const HIT_KINDS = new Set(['collision', 'collisionOrBlock', 'arrival']);
const FACTIONS = new Set<string>(COMBAT_FACTIONS);

/** 这里只能比较已知帧。依赖变量的时点在实际发射、操作数求值后统一检查。 */
function staticFrame(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  previous?: number,
  end?: number,
): number | undefined {
  if (typeof value !== 'number') {
    validateActionValueOperand(value, path, out);
    if (
      !value ||
      typeof value !== 'object' ||
      !('kind' in value) ||
      value.kind !== 'constant' ||
      !('value' in value)
    )
      return;
    value = value.value;
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
  }
  const issue = projectileFrameIssue(value, previous, end);
  if (issue) {
    push(out, path, issue);
    return;
  }
  return value;
}

function validateSchedule(
  value: unknown,
  events: readonly (string | null)[],
  path: string,
  out: ValidationIssue[],
): void {
  const schedule = asRecord(value, path, out);
  if (!schedule) return;
  const end = staticFrame(schedule.endFrame, `${path}.endFrame`, out);
  if (!Array.isArray(schedule.callbacks)) {
    push(out, `${path}.callbacks`, 'expected an array');
    return;
  }
  // 运行时按下标绑定回调。相同数量但事件错位也会调错子技能。
  if (schedule.callbacks.length !== events.length)
    push(out, `${path}.callbacks`, 'expected one schedule per projectile callback');
  const timings = schedule.callbacks;
  timings.forEach((value, index) => {
    const entryPath = `${path}.callbacks[${index}]`;
    const timing = asRecord(value, entryPath, out);
    if (!timing) return;
    if (timing.event !== events[index])
      push(out, `${entryPath}.event`, 'must match the projectile callback at the same index');
    if (timing.hitKind !== undefined) {
      if (timing.event !== 'hit') push(out, `${entryPath}.hitKind`, 'only valid for hit callbacks');
      else requireEnum(timing, 'hitKind', HIT_KINDS, entryPath, out);
    }
    if (!Array.isArray(timing.triggerFrames)) {
      push(out, `${entryPath}.triggerFrames`, 'expected an array');
      return;
    }
    if (timing.hitKind === 'collisionOrBlock') {
      const issue = projectileCollisionOrBlockIssue(
        timing.triggerFrames,
        timings[events.indexOf('block')]?.triggerFrames,
      );
      if (issue) push(out, entryPath, issue);
    }
    let previous = -1;
    timing.triggerFrames.forEach((value, frameIndex) => {
      const framePath = `${entryPath}.triggerFrames[${frameIndex}]`;
      previous = staticFrame(value, framePath, out, previous, end) ?? previous;
    });
  });
}

export function validateProjectileAction(
  parameters: Record<string, unknown>,
  callbacks: unknown,
  path: string,
  out: ValidationIssue[],
  validateChild: (skill: unknown, path: string, out: ValidationIssue[]) => void,
): void {
  const base = `${path}.parameters`;
  requireString(parameters, 'projectileId', base, out);
  if (parameters.faction !== undefined) requireEnum(parameters, 'faction', FACTIONS, base, out);
  if (parameters.onlyHitTargets !== undefined)
    validateTargetQuery(parameters.onlyHitTargets, `${base}.onlyHitTargets`, out);
  requireBoolean(parameters, 'inheritActionBlackboard', base, out);

  for (const field of ['targets', 'emitters']) {
    if (parameters[field] === undefined) continue;
    const targetsPath = `${base}.${field}`;
    const targets = asRecord(parameters[field], targetsPath, out);
    if (targets?.kind === 'context') requireString(targets, 'contextKey', targetsPath, out);
    else if (targets) push(out, `${targetsPath}.kind`, 'expected context');
  }
  if (
    parameters.source !== undefined &&
    parameters.source !== 'actionSource' &&
    parameters.source !== 'actionOwner'
  )
    push(out, `${base}.source`, 'expected actionSource or actionOwner');
  if (parameters.syncTimeScale !== undefined)
    requireBoolean(parameters, 'syncTimeScale', base, out);
  if (parameters.recycleDelaySeconds !== undefined) {
    const delay = requireFiniteNumber(parameters, 'recycleDelaySeconds', base, out);
    if (delay !== null && delay < 0)
      push(out, `${base}.recycleDelaySeconds`, 'expected a non-negative number');
  }

  for (const field of ['entityAssignments', 'entityInitialValues'] as const) {
    if (parameters[field] === undefined) continue;
    const entryPath = `${base}.${field}`;
    const entries = asRecord(parameters[field], entryPath, out);
    if (!entries) continue;
    for (const [key, value] of Object.entries(entries)) {
      if (!key.startsWith('EntityBB_'))
        push(out, `${entryPath}.${key}`, "expected an 'EntityBB_' key");
      if (field === 'entityAssignments')
        validateActionValueOperand(value, `${entryPath}.${key}`, out);
      else requireFiniteNumber(entries, key, entryPath, out);
    }
  }
  if (parameters.hit !== undefined) {
    const hitPath = `${base}.hit`;
    const hit = asRecord(parameters.hit, hitPath, out);
    if (hit && hit.target !== undefined) requireEnum(hit, 'target', HIT_TARGETS, hitPath, out);
    if (hit?.hitTagFilter !== undefined) {
      const filterPath = `${hitPath}.hitTagFilter`;
      const filter = asRecord(hit.hitTagFilter, filterPath, out);
      if (filter) {
        requireEnum(filter, 'tagQueryType', TAG_QUERY_TYPES_SET, filterPath, out);
        validateGameplayTags(filter.tags, `${filterPath}.tags`, out, true);
      }
    }
  }
  if (!Array.isArray(callbacks)) {
    push(out, `${path}.callbacks`, 'expected an array');
    return;
  }
  const events = callbacks.map((value, index) => {
    const entryPath = `${path}.callbacks[${index}]`;
    const entry = asRecord(value, entryPath, out);
    if (!entry) return null;
    const event = requireEnum(entry, 'event', EVENTS, entryPath, out);
    const skill = asRecord(entry.skill, `${entryPath}.skill`, out);
    if (skill) {
      if ('$skill' in skill) requireString(skill, '$skill', `${entryPath}.skill`, out);
      else validateChild(skill, `${entryPath}.skill`, out);
    }
    return event;
  });
  if (parameters.schedule !== undefined)
    validateSchedule(parameters.schedule, events, `${base}.schedule`, out);
}
