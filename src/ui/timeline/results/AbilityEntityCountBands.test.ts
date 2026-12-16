import { createTimelineAxis } from '../timelineGeometry';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createI18n } from 'vue-i18n';
import { expect, it } from 'vitest';
import { layoutTimelineHits } from './timelineHitLayout';
import type { TimelineHitOccurrence } from './timelineHitEffects';
import Bands from './TimelineOperatorPassiveUiBands.vue';
import { imageChoices } from '../../imageResources';

it('renders the configured entity icon, translated name and count without a HUD skin', async () => {
  const icon = imageChoices()[0]!;
  const app = createSSRApp({
    render: () =>
      h(Bands, {
        operatorName: 'Owner',
        axis: createTimelineAxis(0, 2, true),
        actionTop: 100,
        segments: [
          {
            kind: 'abilityEntityCount',
            abilityEntityId: 'crystal',
            nameKey: 'entities.crystal',
            icon: icon.ref,
            operatorId: 'owner',
            startFrame: 10,
            endFrame: 50,
            lane: 0,
            entities: [
              { kind: 'abilityEntity', instanceId: 1 },
              { kind: 'abilityEntity', instanceId: 2 },
            ],
          },
        ],
      }),
  });
  app.use(
    createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { entities: { crystal: 'Configured crystal' } } },
    }),
  );
  const html = await renderToString(app);
  expect(html).toContain(icon.path);
  expect(html).toContain('Owner · Configured crystal × 2');
});

it('按实例和帧在技能、干员状态、敌方状态之间分配命中，同帧叠放只在同行累计', () => {
  const status = (operatorId: string, instanceId: number, lane: number, startFrame = 10) => ({
    kind: 'abilityEntityCount' as const,
    abilityEntityId: 'crystal',
    nameKey: 'entities.crystal',
    icon: imageChoices()[0]!.ref,
    operatorId,
    startFrame,
    endFrame: startFrame + 10,
    lane,
    entities: [{ kind: 'abilityEntity' as const, instanceId }],
  });
  const hit = (id: number, instance?: number, frame = 20): TimelineHitOccurrence => ({
    hitId: 'hit' + id,
    stepKey: 'test',
    entityInstanceId: instance,
    frame,
    triggered: true,
    stackIndex: 0,
    linkBuffed: false,
    hasOverride: id === 2,
    label: { damage: [], infliction: [] },
  });
  const { forCast, byOperator, onEnemy } = layoutTimelineHits(
    new Map([
      [
        'cast',
        [
          hit(1, 1),
          hit(2, 1),
          hit(3, 2),
          hit(4, 3),
          hit(5, 1, 21),
          hit(6, 1, 31),
          hit(7),
          hit(8, 9),
        ],
      ],
      ['stale', [hit(9, 1)]],
    ]),
    new Set(['cast']),
    new Map([
      ['A', [status('A', 1, 0), status('A', 1, 2, 20)]],
      ['B', [status('B', 2, 0)]],
    ]),
    new Map([[status('B', 3, 0), 4]]),
    {
      damageHits: [
        {
          sequence: 0,
          frame: 20,
          time: 20 / 30,
          event: 'DamageApplied',
          producedBy: { kind: 'abilityEntity', instanceId: 9 },
          data: { castId: 'cast', hitId: 'hit8' },
        },
      ],
      damageDisplayOwners: {
        0: {
          targetId: 'enemy',
          buffId: 'buff',
          instanceId: 1,
          startFrame: 0,
          endFrame: 25,
          enhanceCount: 1,
          enabled: true,
          layers: 1,
          placement: 'upper',
        },
      },
    },
    () => '命中',
  );
  expect(forCast({ id: 'stale', hitMarkers: [] })).toBeNull();
  expect(forCast({ id: 'cast', hitMarkers: [] })?.hits.map(hit => hit.hitId)).toEqual([
    'hit6',
    'hit7',
  ]);
  expect(byOperator.get('A')).toMatchObject([
    { hitId: 'hit1', lane: 0, stackIndex: 0 },
    { hitId: 'hit2', lane: 0, stackIndex: 1, hasOverride: true },
    { hitId: 'hit5', lane: 2, stackIndex: 0 },
  ]);
  expect(byOperator.get('B')).toMatchObject([{ hitId: 'hit3', lane: 0, stackIndex: 0 }]);
  expect(onEnemy).toMatchObject([{ hitId: 'hit4', lane: 4, title: '命中' }]);
});
