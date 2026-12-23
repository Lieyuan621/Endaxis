import { enums } from './schema.mjs';

const dodgeReasons = [
  'duringPresentation',
  'operatorNotControlled',
  'perfectDodgeDashBlocked',
  'repeatDashTooEarly',
  'multiDashLimitReached',
  'ultimateCannotDash',
  'inImmobilized',
  'inDisableDash',
  'hasSuperArmor',
  'playerActionDisabled',
  'movementGaitTooLow',
  'isInAir',
];

// 所有时点、技能选择、次数和成功标志均由内核写入。这里仅还原回执使用的标识和字段。
export function createSkillReceipts({ meta, host, add, input, placement, producer, sourceSkill }) {
  const action = (event, actor, data) => add({ event, sourceId: host(actor), data });
  const dodge = (event, actor, key, data = {}) => {
    const dodgeId = meta.strings[key];
    const sourceId = host(actor);
    add({
      event,
      sourceId,
      producedBy: { kind: 'action', ownerId: sourceId, actionId: 'dash:' + dodgeId },
      data: { ...data, dodgeId },
    });
  };
  return (name, r) => {
    switch (name) {
      case 'CastPlaced':
        meta.casts[r.cast] = { actor: r.actor, skill: r.skill, id: meta.origins[r.origin].key };
        break;
      case 'CastAllocated':
        meta.casts[r.cast] = {
          generated: true,
          actor: r.actor,
          skill: r.skill,
          placement: placement(r.placement),
          id: placement(r.placement),
        };
        break;
      case 'CastIdentity': {
        const source = meta.casts[r.root];
        meta.casts[r.cast] = {
          ...meta.casts[r.cast],
          placement: placement(r.cast),
          id: source.id,
          originSkill: source.originSkill ?? source.skill,
          identity: r.identity,
        };
        break;
      }
      case 'CooldownRefunded':
        input('SkillCooldownRefunded', r.cast);
        break;
      case 'CooldownOverride':
        action('TimelineComboCooldownControlled', r.owner, {
          skillId: meta.strings[r.skill],
          mode: r.ready ? 'ready' : 'cooldown',
        });
        break;
      case 'ComboLockQueued':
      case 'ComboLockExpired':
        add({ event: name, data: { lockSequence: r.sequence } });
        break;
      case 'ComboRingOpened':
        action('ComboRingQteOpened', r.owner, {
          sequence: r.sequence,
          earlyDurationFrames: r.early,
          activeDurationFrames: r.active,
        });
        break;
      case 'ComboRingPressed':
        action('ComboRingQtePressed', r.owner, {
          sequence: r.sequence,
          elapsedFrames: r.elapsed,
          succeeded: r.succeeded,
          skillCastId: r.identity,
          ...(placement(r.cast) === undefined ? {} : { sourceActionId: placement(r.cast) }),
        });
        break;
      case 'ComboRingChanged':
        action('ComboRingQteActiveChanged', r.owner, { active: r.active });
        break;
      case 'PlayerDodge':
        dodge('PlayerDodgeAccepted', r.actor, r.id, {
          pressIndex: r.press,
          direction: r.backward ? 'backward' : 'forward',
        });
        break;
      case 'DashExecuted':
        dodge('DashInputExecuted', r.owner, r.id, {
          direction: r.backward ? 'backward' : 'forward',
          timingKnown: r.known,
          ...(r.skill
            ? {
                interruptedSkillId: meta.skills[r.skill].id,
                ...(placement(r.cast) === undefined
                  ? {}
                  : { interruptedCastId: placement(r.cast) }),
                interruptedNativeSkillType: enums.Native[r.native - 1],
              }
            : {}),
        });
        break;
      case 'DashForced':
        dodge('DodgeInputForced', r.owner, r.id, {
          ...Object.fromEntries(dodgeReasons.map((key, i) => [key, !!(r.flags & (1 << i))])),
          ...(r.skill
            ? {
                interruptedSkillId: meta.skills[r.skill].id,
                interruptedTimelineFrame: r.timeline_frame,
              }
            : {}),
        });
        break;
      case 'DashPartial':
        dodge('DodgeInputPartiallySimulated', r.owner, r.id, {
          missingDashTiming: r.missing_timing,
          missingDodgeProgram: r.missing_skill,
          missingDashTagRules: r.missing_tags,
        });
        break;
      case 'DashDeclaration':
        if (r.phase === 0) dodge('PerfectDodgeDeclared', r.owner, r.id);
        else if (r.phase === 1)
          dodge('PerfectDodgeDeclarationForced', r.owner, r.id, {
            missingDodgeProgram: r.missing_skill,
            dashNotActive: r.inactive,
          });
        else if (r.phase === 4) dodge('PerfectDodgeSkillStarted', r.owner, r.id);
        else
          dodge('PerfectDodgeDeclarationRejected', r.owner, r.id, {
            reason: r.phase === 2 ? 'nativeSuccessNotTriggered' : 'nativeSkillNotStarted',
          });
        break;
      case 'DashEnergy':
      case 'DodgeSucceeded':
        add({
          event: name === 'DashEnergy' ? 'DashEnergyChanged' : 'PerfectDodgeSucceeded',
          sourceId: host(r.source),
          producedBy: producer(r.cause, r.cast, r.source, meta.origins[r.origin]?.action),
          data: {
            skillId: sourceSkill(r.cast, r.origin, r.skill),
            ...(name === 'DashEnergy'
              ? {
                  requestedValue: r.requested,
                  actualValue: r.actual,
                  previousSpent: r.previous,
                  currentSpent: r.spent,
                  capacity: r.capacity < 0 ? null : r.capacity,
                  wasInOverdraft: r.was_overdraft,
                  isInOverdraft: r.overdraft,
                }
              : {}),
          },
        });
        break;
      case 'DashBlocked':
        input('SkillInputBlockedByDashWindow', r.cast, {
          dodgeId: meta.strings[r.id],
          attackInputBlocked: r.input,
          attackTransitionBlocked: r.transition,
        });
        break;
      case 'SkillGate':
        input(r.native ? 'SkillInputBlockedByTypeTag' : 'SkillInputBlockedByCommonTag', r.cast, {
          ...(r.native
            ? {
                assessedSkillId: meta.strings[r.assessed],
                nativeSkillType: enums.Native[r.native - 1],
              }
            : {}),
          blocker: meta.strings[r.gate],
          blockingTags: Array.from(r.tags, k => meta.strings[k]).join('|'),
        });
        break;
      case 'InputUnknown':
        input('SkillInputResolutionUnknown', r.cast, {
          reason: [
            'operator has no imported player action routes',
            'skill is reachable from multiple player actions',
            r.action
              ? "skill is not reachable from player action '" + enums.Category[r.action - 1] + "'"
              : 'skill is not reachable from an imported player action route',
            'no attack available at the current airborne height or phase',
            'operator has no imported basic-attack route',
          ][r.reason],
        });
        break;
      case 'InterruptionUnknown':
        input('SkillInputInterruptionUnknown', r.cast, {
          assessedSkillId: meta.strings[r.assessed],
          reason: 'current skill has no recovered interrupt boundary',
        });
        break;
      case 'BuffCast':
        input('SkillSwitchedToBuff', r.cast, { asSkillCast: r.as_skill });
        break;
      case 'GroupBlocked':
        action('SkillInputGroupBlocked', meta.casts[r.cast].actor, {
          anchorCastId: meta.strings[r.anchor],
          castId: placement(r.cast),
          previousCastId: placement(r.previous),
          reason: r.interrupted_by ? 'interruptedByFixedInput' : 'inputRejected',
          ...(r.interrupted_by ? { interruptingCastId: placement(r.interrupted_by) } : {}),
        });
        break;
      case 'PlungeStarted':
        input('SkillInputStarted', r.cast);
        break;
      case 'PlungeInterrupted':
        action('SkillInputInterrupted', meta.casts[r.cast].actor, { castId: placement(r.cast) });
        break;
      default:
        return false;
    }
    return true;
  };
}
