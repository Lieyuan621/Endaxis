import type {
  NumericPassiveUiDefinition,
  LiinoPassiveUiDefinition,
  TyphoeaPassiveUiDefinition,
  AbilityEntityCountPassiveUiDefinition,
} from '../../../packages/game-data-contract/src/operators';
import { projectAbilityEntityCountStatus } from './abilityEntityCountStatus';
import type { AbilityEntityTargetRef } from '../game-data/logicalAbilityEntity';
import type { OperatorPassiveUiDefinition } from '../game-data/operatorDefinition';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { numberData, stringData } from './receiptFields';

export interface OperatorPassiveUiSource {
  readonly operatorId: string;
  readonly definition: OperatorPassiveUiDefinition;
  readonly groupedEntityIds?: readonly string[];
}

interface NumericState {
  readonly kind: 'numeric';
  readonly appearance: NumericPassiveUiDefinition['appearance'];
  readonly value: number;
  readonly maximum: number;
  readonly active: boolean;
  readonly points?: number;
}
interface ProgressState {
  readonly kind: 'buffProgress';
  readonly appearance: LiinoPassiveUiDefinition['appearance'];
  readonly mode: 'normal' | 'ultimate';
  readonly buffId: string;
  readonly instanceId: number;
}
interface ArrowState {
  readonly kind: 'buffCounters';
  readonly appearance: TyphoeaPassiveUiDefinition['appearance'];
  readonly battleArrows: number;
  readonly points: number;
  readonly maximumArrows: number;
  readonly maximumPoints: number;
}
type EntityState = AbilityEntityCountPassiveUiDefinition & {
  readonly entities: readonly AbilityEntityTargetRef[];
};

export type OperatorPassiveUiDisplay = NumericState | ProgressState | ArrowState | EntityState;
export type CombatHudPassiveUiSnapshot =
  NumericState | ProgressState | (ArrowState & { readonly reserveArrows: number }) | EntityState;

type DisplayChange = (frame: number, state: OperatorPassiveUiDisplay | null) => void;

function normalizedNumericValue(value: number, maximum: number): number {
  return Math.min(maximum, Math.max(0, Math.round(value)));
}

function counterLayers(entry: CombatReceiptEntry, initial?: number) {
  if (entry.event === 'BuffFinished' || entry.event === 'BuffReleased') return 0;
  if (entry.event === 'BuffApplied') return numberData(entry.data, 'layers') ?? initial;
  if (entry.event === 'BuffStackChanged') return numberData(entry.data, 'layers');
  return undefined;
}

/** 同帧回执按发布顺序生效。HUD 读取处理后的值，时间轴只订阅会改变可见段的变化。 */
export function projectOperatorPassiveUi(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  { operatorId, definition, groupedEntityIds }: OperatorPassiveUiSource,
  onChange?: DisplayChange,
): CombatHudPassiveUiSnapshot | null {
  switch (definition.kind) {
    case 'abilityEntityCount': {
      const entities = projectAbilityEntityCountStatus(
        entries,
        endFrame,
        operatorId,
        groupedEntityIds ?? definition.abilityEntityId,
        onChange &&
          ((frame, active) =>
            onChange(frame, active.length ? { ...definition, entities: active } : null)),
      );
      return { ...definition, entities };
    }
    case 'numeric': {
      const { appearance, maximum, activeAt, secondaryBuffId } = definition;
      let value = 0;
      let points = 0;
      const snapshot = (): NumericState => ({
        kind: 'numeric',
        appearance,
        value,
        ...(secondaryBuffId ? { points } : {}),
        maximum,
        active: activeAt !== undefined && value >= activeAt,
      });
      for (const entry of entries) {
        if (entry.frame > endFrame || entry.targetId !== operatorId) continue;
        if (entry.event === 'CharacterPassiveUiValueChanged') {
          const next = normalizedNumericValue(numberData(entry.data, 'value') ?? value, maximum);
          if (next === value) continue;
          value = next;
        } else if (secondaryBuffId && entry.data?.buffId === secondaryBuffId) {
          const next = counterLayers(entry);
          if (next === undefined || next === points) continue;
          points = next;
        } else continue;
        onChange?.(entry.frame, value !== 0 || points !== 0 ? snapshot() : null);
      }
      return snapshot();
    }
    case 'buffProgress': {
      let active: ProgressState | null = null;
      for (const entry of entries) {
        if (entry.frame > endFrame || entry.targetId !== operatorId) continue;
        const buffId = stringData(entry.data, 'buffId');
        const instanceId = numberData(entry.data, 'instanceId');
        if (buffId === undefined || instanceId === undefined) continue;
        if (entry.event === 'BuffApplied') {
          const mode =
            buffId === definition.normalBuffId
              ? 'normal'
              : buffId === definition.ultimateBuffId
                ? 'ultimate'
                : null;
          if (mode === null) continue;
          active = {
            kind: 'buffProgress',
            appearance: definition.appearance,
            mode,
            buffId,
            instanceId,
          };
        } else if (
          (entry.event === 'BuffFinished' || entry.event === 'BuffReleased') &&
          active?.buffId === buffId &&
          active.instanceId === instanceId
        ) {
          active = null;
        } else continue;
        onChange?.(entry.frame, active);
      }
      return active;
    }
    case 'buffCounters': {
      const { appearance, maximumArrows, maximumPoints } = definition;
      const counters = { reserveArrows: 0, battleArrows: 0, points: 0 };
      const snapshot = (): ArrowState => ({
        kind: 'buffCounters',
        appearance,
        battleArrows: counters.battleArrows,
        points: counters.points,
        maximumArrows,
        maximumPoints,
      });
      for (const entry of entries) {
        if (entry.frame > endFrame || entry.targetId !== operatorId) continue;
        const buffId = entry.data?.buffId;
        const field =
          buffId === definition.reserveArrowBuffId
            ? 'reserveArrows'
            : buffId === definition.battleArrowBuffId
              ? 'battleArrows'
              : buffId === definition.pointBuffId
                ? 'points'
                : null;
        if (!field) continue;
        const layers = counterLayers(entry, 1);
        if (layers === undefined) continue;
        const next = normalizedNumericValue(
          layers,
          field === 'points' ? maximumPoints : maximumArrows,
        );
        if (counters[field] === next) continue;
        counters[field] = next;
        // 备用箭只影响 HUD，不切断时间轴上的猎矢段。
        if (field !== 'reserveArrows')
          onChange?.(entry.frame, counters.battleArrows || counters.points ? snapshot() : null);
      }
      return { ...snapshot(), reserveArrows: counters.reserveArrows };
    }
  }
}
