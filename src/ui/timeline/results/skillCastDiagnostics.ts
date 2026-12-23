import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { timelineReceiptGroups } from './timelineReceiptGroups';
import type { ScenarioDocument } from '../../../core/project/schema';
import type { TimelineSimulationRun } from '../../../application/simulation/timelinePreview';
import type {
  SkillAvailabilityDiagnosticReason,
  SkillExecutionDiagnosticReason,
  ComboWindowDiagnosticReason,
} from '../../../core/projection/skillDiagnostics';
import {
  getSkillCastPlacementChains,
  type SkillCastPlacementChain,
} from '../../../core/project/skillCastPlacement';

export type TimelineSkillDiagnosticReason =
  | SkillAvailabilityDiagnosticReason
  | SkillExecutionDiagnosticReason
  | ComboWindowDiagnosticReason
  | 'skillGroupInputRejected'
  | 'skillGroupInterrupted'
  | `skillInputMismatch: expected '${string}', actual '${string}'`
  | `skillInputUnknown: ${string}`
  | `skillCommonTagUnavailable: ${string}`
  | `skillTypeTagUnavailable: ${string}`
  | `skillInterruptUnavailable: cast '${string}'`
  | `skillInterruptUnknown: ${string}`;

function availabilityReasons(
  diagnostic: TimelineSimulationRun['availabilityDiagnostics'][number],
): readonly TimelineSkillDiagnosticReason[] {
  return diagnostic.reasons.map(reason => {
    if (reason === 'skillCommonTagUnavailable' || reason === 'skillTypeTagUnavailable') {
      const tags = diagnostic.tagBlockers?.[reason];
      if (tags?.length) return `${reason}: ${tags.join('|')}` as const;
    }
    if (reason === 'skillInputMismatch' && diagnostic.actualSkillId !== undefined)
      return `skillInputMismatch: expected '${diagnostic.skillId}', actual '${diagnostic.actualSkillId}'` as const;
    if (reason === 'skillInputUnknown' && diagnostic.inputResolutionDetail !== undefined)
      return `skillInputUnknown: ${diagnostic.inputResolutionDetail}` as const;
    if (reason === 'skillInterruptUnavailable' && diagnostic.currentCastId !== undefined)
      return `skillInterruptUnavailable: cast '${diagnostic.currentCastId}'` as const;
    if (reason === 'skillInterruptUnknown' && diagnostic.interruptionDetail !== undefined)
      return `skillInterruptUnknown: ${diagnostic.interruptionDetail}` as const;
    return reason;
  });
}

/** 以实际释放身份定位技能块。没有释放 ID 的回执才按轨道、技能与输入帧匹配。 */
export function projectSkillCastDiagnostics(
  scenario: ScenarioDocument,
  run: TimelineSimulationRun,
): ReadonlyMap<string, readonly TimelineSkillDiagnosticReason[]> {
  const byCastId = new Map<string, TimelineSkillDiagnosticReason[]>();
  function add(castId: string, reasons: readonly TimelineSkillDiagnosticReason[]) {
    const current = byCastId.get(castId);
    if (!current) byCastId.set(castId, [...new Set(reasons)]);
    else for (const reason of reasons) if (!current.includes(reason)) current.push(reason);
  }
  const inputFrames = new Map<string, number>();
  const blocked: CombatReceiptEntry[] = [];
  for (const entry of timelineReceiptGroups(run.receiptHistory).actions) {
    if (entry.event === 'SkillInputProcessed' && typeof entry.data?.castId === 'string')
      inputFrames.set(entry.data.castId, entry.frame);
    else if (entry.event === 'SkillInputGroupBlocked') blocked.push(entry);
  }
  const diagnostics = [
    ...run.availabilityDiagnostics.map(diagnostic => ({
      ...diagnostic,
      reasons: availabilityReasons(diagnostic),
    })),
    ...run.executionDiagnostics,
    ...run.comboWindowDiagnostics,
  ];
  for (const diagnostic of diagnostics) {
    let matched = false;
    for (const sequence of diagnostic.receiptSequences) {
      const castId = run.receiptHistory.get(sequence)?.data?.castId;
      if (typeof castId !== 'string') continue;
      add(castId, diagnostic.reasons);
      matched = true;
    }
    if (matched) continue;
    const track = scenario.tracks.find(track => track?.id === diagnostic.sourceId);
    for (const cast of track?.skillCasts ?? []) {
      if (
        cast.source.kind === 'operatorSkill' &&
        cast.source.skillKey === diagnostic.skillId &&
        (inputFrames.get(cast.id) ?? cast.placement.startFrame) === diagnostic.frame
      )
        add(cast.id, diagnostic.reasons);
    }
  }

  if (blocked.length) {
    const chains = new Map<string, { trackId: string; chain: SkillCastPlacementChain }>();
    for (const track of scenario.tracks) {
      if (!track) continue;
      for (const chain of getSkillCastPlacementChains(track.skillCasts))
        chains.set(chain.anchor.id, { trackId: track.id, chain });
    }
    for (const entry of blocked) {
      const anchor = entry.data?.anchorCastId;
      if (typeof anchor !== 'string') continue;
      const match = chains.get(anchor);
      if (!match || match.trackId !== entry.sourceId) continue;
      const { chain } = match;
      const start = chain.casts.findIndex(cast => cast.id === entry.data?.castId);
      if (start < 0) continue;
      const reason =
        entry.data?.reason === 'inputRejected'
          ? 'skillGroupInputRejected'
          : 'skillGroupInterrupted';
      for (const cast of chain.casts.slice(start)) {
        if (!cast.presentation?.disabled) add(cast.id, [reason]);
      }
    }
  }
  return byCastId;
}
