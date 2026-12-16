import type { ResolvedCombatStepForKind } from '../../compiler/combatProgram';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { describe, expect, it, vi } from 'vitest';

import type {
  ElementalInflictionOperation,
  ExistingElementalAttachment,
} from './elementalInfliction';
import type { CombatReceiptEntry, CombatReceiptSink } from '../receipt/combatReceipt';
import { CombatClock } from '../time/combatClock';
import { ElementalInflictionOperationExecutor } from './elementalInflictionOperationExecutor';
import { ActionBlackboard } from '../actions/actionBlackboard';

const STEP: ResolvedCombatStepForKind<'applyElementalInfliction'> = {
  kind: 'applyElementalInfliction',
  parameters: { element: 'electric', isExtra: false },
};

describe('ElementalInflictionOperationExecutor', () => {
  it('动态来源为空时不查目标；多个部位转交主体仍逐项附着并保留来源', () => {
    let sourcePresent = false;
    const applyOperation = vi.fn();
    const record = vi.fn();
    const queryTargets = vi.fn((query: { kind: string }) =>
      query.kind === 'source'
        ? sourcePresent
          ? [
              { kind: 'spatialPoint' as const, pointId: 1 },
              { kind: 'operator' as const, operatorId: 'actual-source' },
            ]
          : []
        : [
            { kind: 'abilityEntity' as const, instanceId: 1 },
            { kind: 'abilityEntity' as const, instanceId: 2 },
          ],
    );
    const executor = new ElementalInflictionOperationExecutor({
      hasEnemy: id => id === 'enemy',
      sourceOperatorId: 'definition-owner',
      targetId: 'enemy',
      skillId: 'skill',
      clock: new CombatClock(),
      receipt: { record },
      queryTargets,
      resolveInflictionTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      getExistingAttachment: () => null,
      applyOperation,
      emitSourceEvent: vi.fn(),
      emitTargetEvent: vi.fn(),
    });
    const step: ResolvedCombatStepForKind<'applyElementalInfliction'> = {
      ...STEP,
      parameters: {
        ...STEP.parameters,
        source: { kind: 'source' },
        target: { kind: 'inputTarget' },
      },
    };
    const context = { blackboard: new ActionBlackboard() };
    expect(executor.execute(step, context)).toBe(true);
    expect(queryTargets).toHaveBeenCalledTimes(1);
    expect(applyOperation).not.toHaveBeenCalled();
    sourcePresent = true;
    executor.execute(step, context);
    expect(applyOperation).toHaveBeenCalledTimes(2);
    expect(applyOperation.mock.calls.map(call => call[3])).toEqual([
      'actual-source',
      'actual-source',
    ]);
    expect(record.mock.calls.map(([entry]) => [entry.sourceId, entry.targetId])).toEqual([
      ['actual-source', 'enemy'],
      ['actual-source', 'enemy'],
    ]);
  });
  it('显式目标组中的空间位置不触发附着，仍处理敌人并拒绝其他非敌人实体', () => {
    const record = vi.fn();
    const applyOperation = vi.fn();
    const emitSourceEvent = vi.fn();
    const emitTargetEvent = vi.fn();
    const queryTargets = vi.fn((): RuntimeTargetRef[] => [
      { kind: 'spatialPoint' as const, pointId: 1 },
      { kind: 'enemy' as const, enemyId: 'enemy' },
    ]);
    const executor = new ElementalInflictionOperationExecutor({
      hasEnemy: id => id === 'enemy',
      sourceOperatorId: 'operator',
      targetId: 'enemy',
      skillId: 'skill',
      clock: new CombatClock(),
      receipt: { record },
      queryTargets,
      getExistingAttachment: () => null,
      applyOperation,
      emitSourceEvent,
      emitTargetEvent,
    });
    const step: ResolvedCombatStepForKind<'applyElementalInfliction'> = {
      ...STEP,
      parameters: { ...STEP.parameters, target: { kind: 'context', key: 'tar' } },
    };
    const context = { blackboard: new ActionBlackboard() };

    expect(executor.execute(step, context)).toBe(true);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ targetId: 'enemy' }));
    expect(record).toHaveBeenCalledTimes(1);
    const sourceEventCount = emitSourceEvent.mock.calls.length;
    const targetEventCount = emitTargetEvent.mock.calls.length;

    queryTargets.mockReturnValue([{ kind: 'spatialPoint', pointId: 2 }]);
    expect(executor.execute(step, context)).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    expect(applyOperation).toHaveBeenCalledTimes(1);
    expect(emitSourceEvent).toHaveBeenCalledTimes(sourceEventCount);
    expect(emitTargetEvent).toHaveBeenCalledTimes(targetEventCount);

    queryTargets.mockReturnValue([{ kind: 'operator', operatorId: 'other' }]);
    expect(() => executor.execute(step, context)).toThrow('not the bound enemy');
  });
  it.each([true, false])(
    'records exact conversion identities only when the output was added: %s',
    succeeds => {
      const record = vi.fn();
      const executor = new ElementalInflictionOperationExecutor({
        hasEnemy: id => id === 'enemy',
        sourceOperatorId: 'operator',
        targetId: 'enemy',
        skillId: 'skill',
        clock: new CombatClock(),
        receipt: { record },
        getExistingAttachment: () => ({ element: 'heat', layers: 2 }),
        applyOperation: operation =>
          operation.kind === 'consumeAttachment'
            ? { buffId: 'old', instanceId: 7 }
            : succeeds
              ? { buffId: 'new', instanceId: 9 }
              : undefined,
        emitSourceEvent: vi.fn(),
        emitTargetEvent: vi.fn(),
      });
      executor.execute(STEP);
      const conversions = record.mock.calls
        .map(([entry]) => entry)
        .filter(entry => entry.event === 'ElementalAttachmentConverted');
      expect(conversions).toHaveLength(succeeds ? 1 : 0);
      if (succeeds)
        expect(conversions[0]).toMatchObject({
          targetId: 'enemy',
          data: {
            consumedBuffId: 'old',
            consumedInstanceId: 7,
            outputBuffId: 'new',
            outputInstanceId: 9,
          },
        });
    },
  );
  it.each(['enemy', 'enemy:a'])('Buff 法术爆发保留目标 %s、来源与施放身份', targetId => {
    const triggerSpellBurst = vi.fn();
    const skillCastInfo = {
      skillCastId: 9,
      originSkillId: 'ultimate',
      originSkillType: 'ultimate' as const,
      nonReturnedSpCost: 0,
    };
    const executor = new ElementalInflictionOperationExecutor({
      hasEnemy: id => id === 'enemy',
      sourceOperatorId: 'operator',
      targetId: 'enemy',
      skillId: 'skill',
      clock: new CombatClock(),
      receipt: { record: vi.fn() },
      getExistingAttachment: () => null,
      applyOperation: vi.fn(),
      emitSourceEvent: vi.fn(),
      emitTargetEvent: vi.fn(),
      triggerSpellBurst,
    });

    expect(
      executor.execute(
        { kind: 'triggerSpellBurst', parameters: { burstType: 'Cryst' } },
        {
          blackboard: new ActionBlackboard(),
          buffSourceId: 'operator:buff-source',
          buffOwnerId: targetId,
          skillCastInfo,
        },
      ),
    ).toBe(true);
    expect(triggerSpellBurst).toHaveBeenCalledWith({
      targetId,
      burstType: 'Cryst',
      sourceId: 'operator:buff-source',
      skillCastInfo,
    });
  });

  it.each(['enemy', 'enemy:backup'])(
    '调整敌人排序后，附着保留非首位的 Buff 宿主 %s',
    buffOwnerId => {
      const applyOperation = vi.fn();
      const record = vi.fn();
      const getExistingAttachment = vi.fn(() => null);
      const emitTargetEvent = vi.fn();
      const executor = new ElementalInflictionOperationExecutor({
        hasEnemy: id => id === 'enemy:first' || id === buffOwnerId,
        sourceOperatorId: 'op',
        skillId: 'skill',
        targetId: 'enemy:first',
        clock: new CombatClock(),
        receipt: { record },
        getExistingAttachment,
        applyOperation,
        emitSourceEvent: vi.fn(),
        emitTargetEvent,
      });
      executor.execute(
        { ...STEP, parameters: { ...STEP.parameters, target: 'buffOwner' } },
        { blackboard: new ActionBlackboard(), buffOwnerId },
      );
      expect(getExistingAttachment).toHaveBeenCalledWith('op', buffOwnerId);
      expect(applyOperation.mock.calls[0]?.slice(-2)).toEqual(['op', buffOwnerId]);
      expect(emitTargetEvent.mock.calls.map(([, event]) => event.targetId)).toEqual([
        buffOwnerId,
        buffOwnerId,
      ]);
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ targetId: buffOwnerId }));
    },
  );

  it.each([
    undefined,
    'operator',
    'ability:1',
    'ability-entity:1',
    'enemy:',
    'enemy:  ',
    'enemy:missing',
    'enemy',
  ])('Buff 宿主 %s 必须匹配绑定敌人且在事件前校验', ownerId => {
    const applyOperation = vi.fn();
    const emitSourceEvent = vi.fn();
    const emitTargetEvent = vi.fn();
    const record = vi.fn();
    const executor = new ElementalInflictionOperationExecutor({
      hasEnemy: id => id === 'enemy',
      sourceOperatorId: 'operator',
      targetId: 'enemy',
      skillId: 'skill',
      clock: new CombatClock(),
      receipt: { record },
      getExistingAttachment: () => null,
      applyOperation,
      emitSourceEvent,
      emitTargetEvent,
    });
    const execute = () =>
      executor.execute(
        { ...STEP, parameters: { ...STEP.parameters, target: 'buffOwner' } },
        {
          blackboard: new ActionBlackboard(),
          ...(ownerId === undefined ? {} : { buffOwnerId: ownerId }),
        },
      );
    if (ownerId === 'enemy') {
      expect(execute()).toBe(true);
      expect(applyOperation).toHaveBeenCalledOnce();
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ targetId: 'enemy', sourceId: 'operator' }),
      );
    } else {
      expect(execute).toThrow(
        ownerId === undefined ? 'requires a Buff lifecycle owner' : 'not the bound enemy',
      );
      expect(applyOperation).not.toHaveBeenCalled();
      expect(emitSourceEvent).not.toHaveBeenCalled();
      expect(emitTargetEvent).not.toHaveBeenCalled();
      expect(record).not.toHaveBeenCalled();
    }
  });

  it('queries attachment after before-events and applies operations before after-events', () => {
    const order: string[] = [];
    let attachment: ExistingElementalAttachment | null = null;
    const applied: ElementalInflictionOperation[] = [];
    const skillCastInfo = {
      skillCastId: 8,
      originSkillId: 'combo',
      originSkillType: 'comboSkill' as const,
      nonReturnedSpCost: 0,
    };
    let recorded: Omit<CombatReceiptEntry, 'sequence'> | undefined;
    const receipt: CombatReceiptSink = {
      record: entry => {
        recorded = entry;
        order.push(`receipt:${entry.event}`);
      },
    };
    const executor = new ElementalInflictionOperationExecutor({
      hasEnemy: id => id === 'enemy',
      sourceOperatorId: 'operator',
      targetId: 'enemy',
      skillId: 'skill',
      clock: new CombatClock(),
      receipt,
      getExistingAttachment: () => {
        order.push('query');
        return attachment;
      },
      applyOperation: (operation, source, producedBy) => {
        expect(source).toEqual(skillCastInfo);
        expect(producedBy).toEqual({ kind: 'action', ownerId: 'operator', actionId: 'skill' });
        order.push(`apply:${operation.kind}`);
        applied.push(operation);
        if (operation.kind === 'consumeAttachment') attachment = null;
      },
      emitSourceEvent: event => order.push(`source:${event}`),
      emitTargetEvent: event => {
        order.push(`target:${event}`);
        if (event === 'beforeTakeInfliction') attachment = { element: 'heat', layers: 2 };
      },
    });

    expect(executor.execute(STEP, { blackboard: new ActionBlackboard(), skillCastInfo })).toBe(
      true,
    );
    expect(applied.map(operation => operation.kind)).toEqual([
      'consumeAttachment',
      'createCompoundStatus',
    ]);
    expect(order).toEqual([
      'source:beforeOutputInfliction',
      'target:beforeTakeInfliction',
      'query',
      'apply:consumeAttachment',
      'apply:createCompoundStatus',
      'source:afterOutputInfliction',
      'target:afterTakeInfliction',
      'query',
      'receipt:ElementalInflictionApplied',
    ]);
    expect(recorded).toMatchObject({
      event: 'ElementalInflictionApplied',
      sourceId: 'operator',
      targetId: 'enemy',
      data: {
        skillId: 'skill',
        requestedElement: 'electric',
        isExtra: false,
        previousElement: 'heat',
        previousLayers: 2,
        currentElement: null,
        currentLayers: 0,
        outcomeKind: 'compoundStatus',
        consumedElement: 'heat',
        consumedLayers: 2,
        operationKinds: 'consumeAttachment,createCompoundStatus',
      },
    });
  });
});
