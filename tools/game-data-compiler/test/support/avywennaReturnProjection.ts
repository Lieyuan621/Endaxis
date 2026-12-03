import { fixtureGameplayTagRegistry } from '../gameplayTagFixtures.ts';

export const returnProjectionContext = {
  gameplayTagRegistry: fixtureGameplayTagRegistry,
  actionOwnerTarget: 'unavailable',
  actionSourceTarget: 'caster',
  actionTargetTarget: 'enemy',
} as const;
