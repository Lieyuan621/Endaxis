import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { createHudPackage, HudPackageIdentityError } from './hudPackage';
import type { HudPlanDraft } from './hudPlan';

afterEach(() => vi.unstubAllGlobals());

it('在打包前拒绝读取器无法接受的标识', async () => {
  const fetchImage = vi.fn();
  vi.stubGlobal('fetch', fetchImage);
  const plan: HudPlanDraft = {
    kind: 'EndaxisHudPlan',
    schemaVersion: 1,
    name: '验收排轴',
    startMs: 0,
    endMs: 0,
    tracks: [{ id: 'a'.repeat(513), slot: 1, name: '佩丽卡', avatar: '/avatar.webp' }],
    actions: [],
    resources: { ultimateEnergy: [], comboWindows: [] },
  };
  await expect(createHudPackage(plan, 'https://endaxis.example/')).rejects.toBeInstanceOf(
    HudPackageIdentityError,
  );
  expect(fetchImage).not.toHaveBeenCalled();
});

it('打包已引用的本地图标，重复引用只读取一次，缺图可使用文字', async () => {
  const webp = new TextEncoder().encode('RIFF0000WEBP');
  const fetchImage = vi.fn(
    async (url: URL) =>
      new Response(url.pathname.endsWith('avatar.webp') ? webp : 'not found', {
        status: url.pathname.endsWith('avatar.webp') ? 200 : 404,
      }),
  );
  vi.stubGlobal('fetch', fetchImage);
  const plan: HudPlanDraft = {
    kind: 'EndaxisHudPlan',
    schemaVersion: 1,
    name: '验收排轴',
    startMs: -500,
    endMs: 500,
    tracks: [{ id: 'op', slot: 3, name: '佩丽卡', avatar: '/avatar.webp' }],
    actions: [
      {
        id: 'reuse',
        trackId: 'op',
        type: 'battleSkill',
        name: '战技',
        startMs: 0,
        endMs: 500,
        icon: 'https://endaxis.example/avatar.webp#thumbnail',
        statusEffects: [
          {
            result: '冻结',
            from: '灼热附着',
            icon: '/avatar.webp',
            fromIcon: '/missing.webp',
          },
        ],
      },
      {
        id: 'missing',
        trackId: 'op',
        type: 'other',
        name: '缺图',
        startMs: 0,
        endMs: 500,
        icon: '/missing.webp',
      },
      {
        id: 'remote',
        trackId: 'op',
        type: 'other',
        name: '站外图',
        startMs: 0,
        endMs: 500,
        icon: 'https://remote.example/image.webp',
      },
      {
        id: 'invalid',
        trackId: 'op',
        type: 'other',
        name: '无效图标',
        startMs: 0,
        endMs: 500,
        icon: 'http://[',
      },
    ],
    resources: {
      ultimateEnergy: [],
      comboWindows: [],
      enemyBuffs: [
        {
          id: 'frozen:1',
          buffId: 'frozen',
          name: '冻结',
          startMs: 0,
          endMs: 500,
          layers: 1,
          icon: '/avatar.webp',
        },
      ],
    },
  };
  const { blob, missingImages } = await createHudPackage(plan, 'https://endaxis.example/');
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const manifest = JSON.parse(new TextDecoder().decode(files['plan.json']));
  expect(Object.keys(files).sort()).toEqual(['assets/1.webp', 'plan.json']);
  expect(files['assets/1.webp']).toEqual(webp);
  expect(manifest.tracks[0].avatar).toBe('assets/1.webp');
  expect(manifest.actions[0].statusEffects).toEqual([
    { result: '冻结', from: '灼热附着', icon: 'assets/1.webp' },
  ]);
  expect(manifest.resources.enemyBuffs[0].icon).toBe('assets/1.webp');
  expect(manifest.actions.map((action: { icon?: string }) => action.icon)).toEqual([
    'assets/1.webp',
    undefined,
    undefined,
    undefined,
  ]);
  expect(fetchImage).toHaveBeenCalledTimes(2);
  expect(missingImages).toBe(true);
  expect(plan.tracks[0]?.avatar).toBe('/avatar.webp');
});
