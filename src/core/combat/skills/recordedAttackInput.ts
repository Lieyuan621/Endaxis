import type { ResolvedPlayerAttack } from '../abilities/abilitySystemRuntime';
import type { RecordedAttackRequest, RecordedAttackState } from '../state/recordedInputState';

/** 同帧边沿保持录制顺序。同一次按住可以触发多次普攻。 */
export type RecordedAttackButtonChange =
  { readonly kind: 'press'; readonly pressIndex: number } | { readonly kind: 'release' | 'reset' };

interface RecordedAttackHost {
  readonly operatorId: string | undefined;
  readonly deltaSeconds: number;
  resolve(operatorId: string): ResolvedPlayerAttack | undefined;
  cacheSeconds(operatorId: string, mappingCacheTimeSeconds: number | undefined): number;
  start(request: RecordedAttackRequest): 'started' | 'waiting' | 'unavailable' | 'handled';
}

export function advanceRecordedAttack(
  state: RecordedAttackState,
  changes: readonly RecordedAttackButtonChange[],
  host: RecordedAttackHost,
): void {
  let pressedThisFrame: number | null = null;
  for (const change of changes) {
    if (change.kind === 'press') {
      state.heldPressIndex = change.pressIndex;
      pressedThisFrame = change.pressIndex;
    } else {
      state.heldPressIndex = null;
      if (change.kind === 'reset') {
        state.pending = null;
        pressedThisFrame = null;
      }
    }
  }
  if (state.pending && state.pending.operatorId !== host.operatorId) state.pending = null;
  if (state.pending) {
    state.pending.remainingSeconds -= host.deltaSeconds;
    if (state.pending.remainingSeconds <= 1e-5) state.pending = null;
  }
  const pressIndex = state.heldPressIndex ?? pressedThisFrame;
  if (pressIndex !== null && host.operatorId !== undefined) {
    const candidate = host.resolve(host.operatorId);
    if (candidate !== undefined) {
      state.pending = {
        operatorId: host.operatorId,
        pressIndex,
        skillKey: candidate.skillKey,
        ...(candidate.mapping && { mapping: candidate.mapping }),
        remainingSeconds: host.cacheSeconds(host.operatorId, candidate.cacheTimeSeconds),
      };
    }
  }
  const request = state.pending;
  if (request === null) return;
  const result = host.start(request);
  if (result !== 'waiting') state.pending = null;
}
