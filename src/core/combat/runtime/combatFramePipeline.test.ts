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
      knockDown: {
        advance: () => {
          events.push(`${ownerId}:control`);
        },
      },
      buffRuntime: {
        ownerId,
        ...runtime(`${ownerId}:buff`),
        recycleFinishedBuffs: () => {
          events.push(`${ownerId}:recycle`);
        },
      },
      vitalsRuntime: runtime(`${ownerId}:vitals`),
    });
    const clock = new CombatClock();
    const simulation = new CombatFramePipeline(clock, {
      enemies: [enemy('enemy'), enemy('a'), enemy('b')],
      timeDilation: null,
      isEnemyAlive: id => id !== 'a' || phase === 'present' || phase === 'absent',
      control: runtime('input'),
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
