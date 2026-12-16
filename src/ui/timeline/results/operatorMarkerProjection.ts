import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';

type ControlSwitchWarning =
  'controlSwitchDuringPresentation' | 'controlSwitchOutUnavailable' | 'controlSwitchInUnavailable';

export function controlSwitchDiagnosticKey(
  trackIndex: number,
  frame: number,
  kind: 'manual' | 'automatic' | 'skill',
): string {
  return JSON.stringify([trackIndex, frame, kind]);
}

export interface ProjectedControlSwitch {
  readonly id: string;
  readonly frame: number;
  readonly kind: 'skill' | 'automatic';
}

/** 一次扫描提取模拟产生的切人、切换限制和拾取结果。拾取归属取掉落者，不取拾取时的主控。 */
export function projectOperatorMarkers(
  entries: readonly CombatReceiptEntry[],
  tracks: readonly ({ readonly id: string } | null)[],
  automaticSwitches: boolean,
) {
  const trackIndices = new Map(
    tracks.flatMap((track, index) => (track === null ? [] : [[track.id, index] as const])),
  );
  const switches = tracks.map((): ProjectedControlSwitch[] => []);
  const warnings = new Map<string, ControlSwitchWarning[]>();
  const pickups = new Set<string>();
  for (const { event, sourceId, data, frame, sequence } of entries) {
    if (event === 'PickupEntered') {
      pickups.add(JSON.stringify([frame, data?.owner, data?.group]));
      continue;
    }
    if (
      event === 'SkillControlSwitched' ||
      (event === 'AutomaticControlSwitched' && automaticSwitches)
    ) {
      const index = sourceId === undefined ? undefined : trackIndices.get(sourceId);
      if (index !== undefined)
        switches[index]!.push({
          id: `control-switch:${sequence}`,
          frame,
          kind: event === 'SkillControlSwitched' ? 'skill' : 'automatic',
        });
      continue;
    }
    let reason: ControlSwitchWarning;
    if (event === 'ControlInputBlockedByPresentation') reason = 'controlSwitchDuringPresentation';
    else if (event === 'ControlSwitchBlockedByTag') {
      const blocker = data?.blocker;
      if (blocker === 'CantMainCharSwitched') reason = 'controlSwitchOutUnavailable';
      else if (blocker === 'CantSwitchToCenter') reason = 'controlSwitchInUnavailable';
      else continue;
    } else continue;
    if (sourceId === undefined) continue;
    const trackIndex = trackIndices.get(sourceId);
    const kind = data?.switchKind;
    if (trackIndex === undefined || (kind !== 'manual' && kind !== 'automatic' && kind !== 'skill'))
      continue;
    const key = controlSwitchDiagnosticKey(trackIndex, frame, kind);
    const reasons = warnings.get(key) ?? [];
    if (!reasons.includes(reason)) reasons.push(reason);
    warnings.set(key, reasons);
  }
  return {
    switches,
    warnings,
    hasPickup: (frame: number, owner: string, group: string) =>
      pickups.has(JSON.stringify([frame, owner, group])),
  };
}
