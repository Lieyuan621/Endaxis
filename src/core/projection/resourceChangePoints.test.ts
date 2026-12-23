import { expect, it } from 'vitest';
import { isResourceChangePoint } from './resourceChangePoints';

const base = { sequence: 13, frame: 4, time: 4 / 30 };
const values = {
  baseValue: 1,
  requestedValue: 1,
  actualValue: 1,
  previousValue: 100,
  currentValue: 101,
};

it('资源回执缺损时报告原始序号和字段', () => {
  const sp = { ...base, event: 'SpChanged' };
  const energy = { ...base, event: 'UltimateEnergyChanged' };
  expect(() => isResourceChangePoint({ ...sp, data: { recipient: 'team' } })).toThrow(
    "receipt 13 'SpChanged' has no finite baseValue",
  );
  expect(() =>
    isResourceChangePoint({
      ...sp,
      data: { ...values, recipient: 'team', source: 'unknown' },
    }),
  ).toThrow("receipt 13 'SpChanged' has invalid source");
  expect(() =>
    isResourceChangePoint({
      ...energy,
      data: { ...values, recipient: 'operator', applied: true },
    }),
  ).toThrow("receipt 13 'UltimateEnergyChanged' has no targetId");
  expect(() =>
    isResourceChangePoint({
      ...energy,
      targetId: 'ability-entity:17',
      data: { ...values, recipient: 'abilityEntity', applied: true },
    }),
  ).toThrow("receipt 13 'UltimateEnergyChanged' has invalid recipient");
});
