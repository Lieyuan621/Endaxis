import { expect, it } from 'vitest';
import type { CompiledSkillProgram } from '../../compiler/combatProgram';
import { CombatSkillPrograms, combatSkillProgramKey } from './combatSkillPrograms';

function skill(overrides: Partial<CompiledSkillProgram> = {}): CompiledSkillProgram {
  return {
    ...overrides,
    operatorId: overrides.operatorId ?? 'operator',
    skillGroupKey: overrides.skillGroupKey ?? 'battleSkill',
    skillId: overrides.skillId ?? 'skill',
    skillType: overrides.skillType ?? 'battleSkill',
    skillLevel: overrides.skillLevel ?? 1,
    timelineBlockFrames: overrides.timelineBlockFrames ?? 0,
    costs: overrides.costs ?? [],
    initialBlackboard: overrides.initialBlackboard ?? {},
    timelineActions: overrides.timelineActions ?? [],
  };
}

it('同一技能定义重复登记沿用原绑定', () => {
  const programs = new CombatSkillPrograms();
  const program = skill();
  const first = programs.register(program);
  const second = programs.register(program);

  expect(second).toBe(first);
  expect(programs.resolve(combatSkillProgramKey(program))).toBe(first);
});

it('新施放只绑定身份并共享固定定义', () => {
  const programs = new CombatSkillPrograms();
  const definition = skill({ timelineActions: [] });
  const first = programs.register(definition, 'first');
  const second = programs.register(definition, 'second');
  expect(first.program).toBe(definition);
  expect(second.program).toBe(definition);
  expect(first.castId).toBe('first');
  expect(second.castId).toBe('second');
  expect(second.program.timelineActions).toBe(definition.timelineActions);
  expect(programs.register(definition, 'first')).toBe(first);
  expect(() => programs.register({ ...definition }, 'first')).toThrow('another definition');
});

it('相同技能身份不能在同一目录绑定另一个程序对象', () => {
  const programs = new CombatSkillPrograms();
  programs.register(skill(), 'cast');

  expect(() => programs.register(skill(), 'cast')).toThrow(
    'is already bound to another definition',
  );
});

it('分支共享既有程序及槽位，但后续登记不会写入父目录或保存点', () => {
  const root = new CombatSkillPrograms();
  const past = skill();
  const binding = root.register(past, 'past');
  const saved = root.fork();
  const trial = saved.fork();
  expect(trial.resolve(combatSkillProgramKey(past, 'past'))).toBe(binding);
  const first = skill({ initialBlackboard: { value: 1 } });
  const second = skill({ initialBlackboard: { value: 2 } });
  trial.register(first, 'future');
  expect(saved.forCast('future')).toBeUndefined();
  expect(() => saved.resolve(combatSkillProgramKey(first, 'future'))).toThrow('does not exist');
  root.register(second, 'future');
  expect(root.resolve(combatSkillProgramKey(second, 'future')).program).toBe(second);
  expect(trial.resolve(combatSkillProgramKey(first, 'future')).program).toBe(first);
});

it('回调按发射时实际绑定的程序恢复，同 ID 的固定定义和未来候选不能顶替它', () => {
  const programs = new CombatSkillPrograms();
  const fixed = skill();
  const planned = skill({ statModifiers: { criticalRate: 0.25 } });
  const fixedKey = programs.register(fixed).key;
  programs.planCast(planned, 'next');
  expect(programs.forInput(fixed.operatorId, fixed.skillId, 'next')).toBe(planned);
  expect(programs.bindingKey(fixed, 'next')).toBe(fixedKey);
  expect(() => programs.bindingKey(planned, 'next')).toThrow('unregistered');
  const key = programs.register(planned, 'next').key;
  expect(programs.bindingKey(planned, 'next')).toBe(key);
  expect(programs.fork().resolve(key).program).toBe(planned);
});
