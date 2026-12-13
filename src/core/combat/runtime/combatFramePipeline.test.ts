import { expect, it } from 'vitest';
import { CombatClock } from '../time/combatClock';
import { CombatFramePipeline } from './combatFramePipeline';

it.each(['present', 'absent', 'unspawned', 'dead'])(
  '敌人 %s 时按生命周期推进生命，回收结束后才执行技能',
  phase => {
    const events: string[] = [];
    const runtime = (name: string) => ({
      advanceFrame: () => {
        events.push(name);
      },
    });
    const enemy = (ownerId: string) => ({
      ownerId,
      control: {
        advance: () => {
          events.push(`${ownerId}:control`);
        },
      },
      buffs: {
        ...runtime(`${ownerId}:buff`),
        recycleFinishedBuffs: () => {
          events.push(`${ownerId}:recycle`);
        },
      },
      vitals: runtime(`${ownerId}:vitals`),
    });
    const primary = enemy('enemy');
    const clock = new CombatClock();
    const simulation = new CombatFramePipeline(clock, {
      primaryEnemyId: primary.ownerId,
      timeDilation: null,
      isEnemyAlive: id => id !== 'a' || phase === 'present' || phase === 'absent',
      control: runtime('input'),
      enemyControl: primary.control,
      enemyBuffs: primary.buffs,
      enemyVitals: primary.vitals,
      additionalEnemies: [enemy('a'), enemy('b')],
      resources: runtime('resources'),
      globalBuffs: runtime('global'),
      abilityEntities: runtime('entities'),
      projectiles: {
        ...runtime('projectiles'),
        beginAbilityFrame: () => events.push('begin'),
        advanceAbilityFrame: () => events.push('callbacks'),
      },
      comboWindows: runtime('combo'),
      playerMultiDash: runtime('dash'),
      operatorCenters: [],
      abilities: [runtime('skill')],
      frameEndEvents: runtime('end'),
    });
    simulation.advanceFrame({
      skillInputs: () => events.push('input@' + clock.frame),
      externalEvents: () => events.push('external'),
    });
    expect(events).toEqual([
      'input',
      'enemy:control',
      'a:control',
      'b:control',
      'resources',
      'global',
      'entities',
      'projectiles',
      'begin',
      'enemy:buff',
      'a:buff',
      'b:buff',
      'enemy:vitals',
      ...(phase === 'present' || phase === 'absent' ? ['a:vitals'] : []),
      'b:vitals',
      'enemy:recycle',
      'a:recycle',
      'b:recycle',
      'combo',
      'dash',
      'input@1',
      'skill',
      'callbacks',
      'external',
      'end',
    ]);
    events.length = 0;
    simulation.advanceFrame({
      controlInputs: () => events.push('switch'),
      skillInputs: () => events.push('live@' + clock.frame),
      externalEvents: () => events.push('hit'),
    });
    expect(events[0]).toBe('switch');
    expect(events.slice(-5)).toEqual(['live@2', 'skill', 'callbacks', 'hit', 'end']);
  },
);
