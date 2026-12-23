import { describe, expect, it } from 'vitest';
import { parseKnownNativeActionSequenceSource } from '../src/source/actionLeaf.ts';
import { compileEventCondition } from '../src/compiler/conditions/combatConditionProjection.ts';
import { withProjectionGraph } from './support/projectionContext.ts';

function compile(types: string[], methods: string[], checkType = true, checkMethod = true) {
  const sequence = parseKnownNativeActionSequenceSource(
    {
      onlyExecuteWhenSourceIsMainChar: false,
      onlyExecuteWhenSourceIsGuard: false,
      actionData: [
        {
          $type:
            'Beyond.Gameplay.Core.Abilities.Condition.CheckObtainAtbType+Data, Gameplay.Beyond',
          isEnable: true,
          priorityLevel: 'Default',
          priorityOffset: 0,
          serverActionIndex: 0,
          checkObtainType: checkType,
          obtainTypeList: types,
          checkObtainMethod: checkMethod,
          obtainMethodList: methods,
        },
      ],
    },
    'fixture.spFilter',
    {},
  );
  const result = compileEventCondition(
    sequence.actions[0]!,
    withProjectionGraph({
      actionOwnerTarget: 'caster',
      actionSourceTarget: 'caster',
      actionTargetTarget: 'eventTarget',
    }),
  );
  if (result?.kind !== 'eventSpGainMatch') throw new Error('expected SP condition');
  return result;
}

describe('技力事件公共条件的转换', () => {
  it('完整来源与方式写入公共协议，空集合与禁用筛选分开表示', () => {
    const all = compile(['Default', 'NormalAttack', 'PowerAttack', 'Skill'], ['Gain', 'Return']);
    expect(all.sources).toEqual(['default', 'normalAttack', 'powerAttack', 'skill']);
    expect(all.gainKinds).toEqual(['gain', 'refund']);
    const selected = compile(['NormalAttack', 'PowerAttack'], ['Return']);
    expect(selected).toMatchObject({
      sources: ['normalAttack', 'powerAttack'],
      gainKinds: ['refund'],
    });
    expect(compile([], [])).toMatchObject({ sources: [], gainKinds: [] });
    expect(compile(['unused'], ['unused'], false, false)).toEqual({ kind: 'eventSpGainMatch' });
  });
  it('启用的未知枚举失败，不能被当作默认来源或无筛选', () => {
    expect(() => compile(['Unknown'], ['Gain'])).toThrow('unsupported GainAtbType');
    expect(() => compile(['Skill'], ['Unknown'])).toThrow('unsupported GainAtbMethod');
  });
});
