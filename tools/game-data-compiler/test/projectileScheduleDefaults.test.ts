import { expect, it } from 'vitest';
import {
  configuredProjectileSchedule,
  shouldOmitProjectileLaunch,
} from '../scripts/projectileScheduleDefaults.ts';
import { projectileSchedulePresets } from '../config/projectileSchedulePresets.ts';
import { projectileSchedules } from '../config/projectileSchedules.ts';
import {
  indexProjectileSchedules,
  resolveProjectileScheduleConfiguration,
} from '../src/compiler/abilities/projectileScheduleConfiguration.ts';

it('具体发射覆盖优先于预设，Buff 来源同样能使用预设', () => {
  const launch = { projectileId: 'projectile_chr_0027_tangtang_attack1', serverActionIndex: 6 };
  expect(
    configuredProjectileSchedule(launch, 'SkillData.chr_0027_tangtang_attack1.action', ['hit']),
  ).toMatchObject({
    callbacks: [{ event: 'hit', triggerFrames: [2] }],
  });
  expect(
    configuredProjectileSchedule(launch, 'BuffData.fixture.action', ['hit'])?.callbacks,
  ).toEqual([{ event: 'hit', triggerFrames: [2] }]);
  expect(() =>
    configuredProjectileSchedule(
      { ...launch, projectileId: 'unknown' },
      'BuffData.fixture.action',
      ['hit'],
    ),
  ).toThrow('missing projectile callback schedule');
});

it('同一投射物的实体起点与施放者起点使用各自的时间表', () => {
  const projectileId = 'projectile_chr_0011_seraph_combo_skill';
  const resolve = (serverActionIndex: number) =>
    configuredProjectileSchedule(
      { projectileId, serverActionIndex },
      'SkillData.chr_0011_seraph_combo_skill.action',
      ['hit'],
    );
  expect(resolve(17)?.callbacks).toEqual([{ event: 'hit', triggerFrames: [4] }]);
  expect(resolve(21)?.callbacks).toEqual([{ event: 'hit', triggerFrames: [3] }]);
});

it('落地和超时不重复触发，预设覆盖不到的新增事件明确报出', () => {
  const launch = { projectileId: 'projectile_chr_0027_tangtang_water', serverActionIndex: 0 };
  expect(
    configuredProjectileSchedule(launch, 'SkillData.fixture.action', ['block', 'finish'])
      ?.callbacks,
  ).toEqual([
    { event: 'block', triggerFrames: [18] },
    { event: 'finish', triggerFrames: [] },
  ]);
  expect(() => configuredProjectileSchedule(launch, 'SkillData.fixture.action', ['reach'])).toThrow(
    'missing configured projectile event',
  );
});

it('逐项验证资源预设和发射覆盖，拒绝晚于结束帧或无序的回调', () => {
  for (const [id, config] of [...Object.entries(projectileSchedulePresets), ...projectileSchedules])
    expect(() => resolveProjectileScheduleConfiguration(config, id), id).not.toThrow();
  for (const hit of [[3, 3], [9, 3], [-1], [0.5], [13], [Number.NaN]]) {
    expect(() =>
      resolveProjectileScheduleConfiguration({ endFrame: 12, callbacks: { hit } }, 'fixture'),
    ).toThrow('Invalid projectile trigger frame');
  }
});

it('同一发射点的两条配置不能互相覆盖', () => {
  const config = { endFrame: 12, callbacks: { hit: [2, 5], reach: [] } };
  expect(() =>
    indexProjectileSchedules([
      ['skill:17', config],
      ['skill:17', config],
    ]),
  ).toThrow('skill:17');
});

it('显式裁剪只作用于所列资源的无回调发射，不影响同资源的有效回调', () => {
  const projectileId = 'projectile_chr_0035_liino_plunging_attack';
  expect(shouldOmitProjectileLaunch({ projectileId, callbacks: [] })).toBe(true);
  expect(
    shouldOmitProjectileLaunch({
      projectileId,
      callbacks: [{ event: 'reach', enabled: true, skillId: 'landing' }],
    }),
  ).toBe(false);
  expect(shouldOmitProjectileLaunch({ projectileId: 'unknown', callbacks: [] })).toBe(false);
});

it('无回调也不能绕过配置要求，显式零帧发射回调仍然有效', () => {
  expect(() =>
    configuredProjectileSchedule(
      { projectileId: 'unconfigured', serverActionIndex: 27 },
      'SkillData.fixture.action',
      [],
    ),
  ).toThrow('unconfigured (serverActionIndex=27)');
  const projectileId = 'projectile_chr_0037_minghe_attack04_back';
  expect(
    configuredProjectileSchedule(
      { projectileId, serverActionIndex: 30 },
      'SkillData.chr_0037_minghe_attack4.action',
      ['launch'],
    ),
  ).toEqual({ endFrame: 0, callbacks: [{ event: 'launch', triggerFrames: [0] }] });
  expect(shouldOmitProjectileLaunch({ projectileId, callbacks: [] })).toBe(true);
  expect(
    shouldOmitProjectileLaunch({
      projectileId,
      callbacks: [{ event: 'launch', enabled: true, skillId: 'flysword' }],
    }),
  ).toBe(false);
});

it('明河末段命中延迟两帧，不在发射时伪造阻挡回调', () => {
  expect(
    configuredProjectileSchedule(
      { projectileId: 'projectile_chr_0037_minghe_attack04_end', serverActionIndex: 33 },
      'SkillData.chr_0037_minghe_attack4.action',
      ['block', 'hit'],
    ),
  ).toEqual({
    endFrame: 43,
    callbacks: [
      { event: 'block', triggerFrames: [] },
      { event: 'hit', triggerFrames: [2] },
    ],
  });
});

it('未命中时的阻挡回调必须存在且晚于碰撞帧', () => {
  const config = {
    endFrame: 14,
    hitKind: 'collisionOrBlock' as const,
    callbacks: { hit: [8], block: [14] },
  };
  expect(() => resolveProjectileScheduleConfiguration(config, 'test', ['hit'])).toThrow(
    'collisionOrBlock',
  );
  expect(() =>
    resolveProjectileScheduleConfiguration(
      { ...config, callbacks: { hit: [8], block: [8] } },
      'test',
    ),
  ).toThrow('collisionOrBlock');
});
