import { copyBlackboardLayer } from './actionBlackboardExecution';
import { numberInput } from '../../../test/compiledGraphInputs';
import { describe, expect, it } from 'vitest';
import { ActionBlackboard, resolveActionValueOperand } from './actionBlackboard';

describe('ActionBlackboard', () => {
  it('preserves enhancement factors through scope and checkpoint copies, clearing overwritten values', () => {
    const board = new ActionBlackboard({ scale: 3 });
    board.setArtsIntensityFactor('scale', { multiplier: 1.5, intensity: 50 });
    board.setValueCalculation('scale', { operation: 'multiply', left: 2, right: 1.5, result: 3 });
    const fork = ActionBlackboard.bindRuntimeState(structuredClone(board.runtimeState));
    expect(fork.getArtsIntensityFactor('scale')?.multiplier).toBe(1.5);
    expect(fork.getArtsIntensityFactor('scale')?.intensity).toBe(50);
    expect(
      copyBlackboardLayer(board.runtimeState).artsIntensityFactors?.get('scale')?.multiplier,
    ).toBe(1.5);
    expect(board.createLocalScope({}, true).getArtsIntensityFactor('scale')?.multiplier).toBe(1.5);
    expect(fork.getValueCalculation('scale')).toEqual({
      operation: 'multiply',
      left: 2,
      right: 1.5,
      result: 3,
    });
    expect(board.createLocalScope({}, true).getValueCalculation('scale')).toEqual(
      fork.getValueCalculation('scale'),
    );
    board.assignDynamic('scale', 4);
    expect(board.getArtsIntensityFactor('scale')?.multiplier).toBeUndefined();
    expect(board.getValueCalculation('scale')).toBeUndefined();
    expect(fork.getArtsIntensityFactor('scale')?.multiplier).toBe(1.5);
  });
  it('派生回调共享实体板，新发射的实体保留发射时的数值和倍率来源', () => {
    const entity = new ActionBlackboard({ EntityBB_attack: 40 });
    const board = new ActionBlackboard({ local: 3, empty: null }, entity);
    const calculation = {
      operation: 'assign' as const,
      left: 0,
      right: 40,
      result: 40,
      sourceKey: 'attack',
    };
    board.setValueCalculation('EntityBB_attack', calculation);
    board.setArtsIntensityFactor('EntityBB_attack', { multiplier: 2 });
    const callback = ActionBlackboard.bindRuntimeState(copyBlackboardLayer(board.runtimeState));
    const projectile = board.forkEntityScope();
    const local = board.createLocalScope({ local: 4, extra: 1, empty: 8 }, true);
    board.assignDynamic('local', 10);
    callback.assignDynamic('EntityBB_attack', 25);
    expect(local.snapshot()).toEqual({ local: 3, extra: 1, empty: null });
    expect(board.getNumber('EntityBB_attack')).toBe(25);
    expect(local.getValueCalculation('EntityBB_attack')).toBeUndefined();
    expect(projectile.getNumber('EntityBB_attack')).toBe(40);
    expect(projectile.getValueCalculation('EntityBB_attack')).toEqual(calculation);
    expect(projectile.getArtsIntensityFactor('EntityBB_attack')?.multiplier).toBe(2);
    expect(callback.getNumber('local')).toBe(3);
    projectile.assignDynamic('EntityBB_attack', 50);
    expect(callback.getNumber('EntityBB_attack')).toBe(25);
  });

  it('applies runtime values over definition defaults with typed reads', () => {
    const blackboard = new ActionBlackboard({ count: 1, label: 'default', empty: null });
    blackboard.assign({ count: 3, label: 5 });

    expect(blackboard.getNumber('count')).toBe(3);
    expect(blackboard.getString('label')).toBeUndefined();
    expect(blackboard.getNumber('missing')).toBeUndefined();
    expect(blackboard.snapshot()).toEqual({ count: 3, label: 5, empty: null });
  });

  it('uses an explicit call-site fallback without weakening strict operands', () => {
    const blackboard = new ActionBlackboard();

    expect(
      resolveActionValueOperand(
        numberInput({ kind: 'blackboard', key: 'EntityBB_counter', fallback: 0 }),
        blackboard,
      ),
    ).toBe(0);
    expect(() =>
      resolveActionValueOperand(numberInput({ kind: 'blackboard', key: 'missing' }), blackboard),
    ).toThrow("action blackboard value 'missing' is missing");
  });

  it('supports dynamic assignment and exact snapshot restoration', () => {
    const blackboard = new ActionBlackboard({ count: 1 });
    const snapshot = blackboard.snapshot();
    expect(blackboard.assignDynamic('count', 4)).toBe(true);
    blackboard.restore(snapshot);

    expect(blackboard.snapshot()).toEqual({ count: 1 });
  });

  it('only reports a dynamic numeric assignment when it exceeds the native epsilon', () => {
    const blackboard = new ActionBlackboard({ count: 4 });

    expect(blackboard.assignDynamic('count', 4.000001)).toBe(false);
    expect(blackboard.getNumber('count')).toBe(4);
    expect(blackboard.assignDynamic('count', 4.00002)).toBe(true);
    expect(blackboard.getNumber('count')).toBe(4.00002);
    expect(blackboard.assignDynamic('missing', 0)).toBe(true);
  });

  it('shares entity values across skill blackboards without mixing skill snapshots', () => {
    const entityBlackboard = new ActionBlackboard({ EntityBB_SwordNum: 2 });
    const firstSkill = new ActionBlackboard(
      { localCount: 1, EntityBB_SwordNum: 8 },
      entityBlackboard,
    );
    const secondSkill = new ActionBlackboard(undefined, entityBlackboard);

    expect(firstSkill.getNumber('EntityBB_SwordNum')).toBe(8);
    expect(secondSkill.getNumber('EntityBB_SwordNum')).toBe(2);
    expect(firstSkill.assignDynamic('EntityBB_SwordNum', 3)).toBe(true);
    expect(secondSkill.getNumber('EntityBB_SwordNum')).toBe(3);

    firstSkill.restore({ localCount: 4 });
    expect(firstSkill.snapshot()).toEqual({ localCount: 4 });
    expect(firstSkill.getNumber('EntityBB_SwordNum')).toBe(3);
    expect(secondSkill.getNumber('localCount')).toBeUndefined();
  });

  it('creates child SkillData scopes without exposing child direct values to the parent', () => {
    const entity = new ActionBlackboard({ EntityBB_shared: 4 });
    const parent = new ActionBlackboard({ inherited: 7, local: 9 }, entity);
    const child = parent.createLocalScope({ local: 1, childOnly: 2 }, true);

    expect(child.snapshot()).toEqual({ local: 9, childOnly: 2, inherited: 7 });
    child.assignDynamic('childOnly', 5);
    child.assignDynamic('EntityBB_shared', 6);

    expect(parent.getNumber('childOnly')).toBeUndefined();
    expect(parent.getNumber('EntityBB_shared')).toBe(6);
  });

  it('creates an independent entity layer for a projectile template scope', () => {
    const operatorEntity = new ActionBlackboard({ EntityBB_shared: 4 });
    const parent = new ActionBlackboard({ inherited: 7 }, operatorEntity);
    const firstProjectile = parent.createLocalScope({ local: 1 }, true, {
      EntityBB_projectileHitCount: 0,
    });
    const secondProjectile = parent.createLocalScope({ local: 1 }, true, {
      EntityBB_projectileHitCount: 0,
    });

    firstProjectile.assignDynamic('EntityBB_projectileHitCount', 1);

    expect(firstProjectile.getNumber('EntityBB_projectileHitCount')).toBe(1);
    expect(secondProjectile.getNumber('EntityBB_projectileHitCount')).toBe(0);
    expect(parent.getNumber('EntityBB_projectileHitCount')).toBeUndefined();
    expect(firstProjectile.getNumber('EntityBB_shared')).toBeUndefined();
    expect(parent.getNumber('EntityBB_shared')).toBe(4);
  });
});
