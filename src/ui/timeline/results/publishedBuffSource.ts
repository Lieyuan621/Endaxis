import type { ImageRef } from '../../../../packages/game-data-contract/src/primitives';
import type { ScenarioDocument } from '../../../core/project/schema';
import { resolveImage } from '../../imageResources';
import type { PublishedOperatorMetadata } from './publishedOperatorMetadata';
export interface PublishedEquipmentIdentity {
  readonly slug: string;
  readonly assetSlug?: string;
  readonly displayName?: string;
  readonly icon?: ImageRef;
  readonly traits?: readonly {
    readonly key: string;
    readonly eventHandlers?: readonly { readonly key: string }[];
  }[];
}

/** 冻结本次发布的武器或装备显示身份与词条对应关系；后续模板编辑不能改变旧结果的来源。 */
export function capturePublishedEquipmentSources(
  items: readonly PublishedEquipmentIdentity[],
  kind: 'weapon' | 'gear' = 'weapon',
): ReadonlyMap<string, PublishedBuffSource> {
  return new Map(
    items.map(item => [
      item.slug,
      {
        kind,
        slug: item.assetSlug ?? item.slug,
        ...(item.displayName === undefined ? {} : { name: item.displayName }),
        ...(item.icon === undefined ? {} : { iconPath: resolveImage(item.icon) }),
        ...(item.traits === undefined
          ? {}
          : {
              traits: item.traits.map(trait => ({
                key: trait.key,
                handlerKeys: (trait.eventHandlers ?? []).map(handler => handler.key),
              })),
            }),
      },
    ]),
  );
}

export type PublishedBuffSource =
  | { kind: 'custom'; name: string }
  | { kind: 'skill'; slug: string | null; key: string; fallbackKey?: string }
  | {
      kind: 'weapon' | 'gear';
      slug: string;
      name?: string;
      iconPath?: string;
      traits?: readonly { readonly key: string; readonly handlerKeys: readonly string[] }[];
    }
  | { kind: 'gearSet'; slug: string }
  | { kind: 'talent' | 'potential'; slug: string; index: number };

export function capturePublishedEquipment(index: {
  getWeapons(): readonly PublishedEquipmentIdentity[];
  getGears(): readonly PublishedEquipmentIdentity[];
  getGearSets(): readonly PublishedEquipmentIdentity[];
}) {
  return {
    weapons: capturePublishedEquipmentSources(index.getWeapons()),
    gears: capturePublishedEquipmentSources(index.getGears(), 'gear'),
    gearSetIcons: new Map(index.getGearSets().map(set => [set.slug, resolveImage(set.icon)])),
  };
}

function skillSource(
  key: string,
  slug: string | null,
  metadata?: PublishedOperatorMetadata,
): PublishedBuffSource {
  const fallbackKey = metadata?.skillLevelSources?.[key];
  return {
    kind: 'skill',
    slug: metadata?.assetSlug ?? slug,
    key,
    ...(fallbackKey === undefined ? {} : { fallbackKey }),
  };
}

/** 来源按发布时的方案建索引。跨干员施加时，sourceId 可能是接收者，技能块必须按全局 ID 独立查找。 */
export function createCombatSources(
  scenario: ScenarioDocument | undefined,
  operators: ReadonlyMap<string, PublishedOperatorMetadata>,
  equipment: Partial<ReturnType<typeof capturePublishedEquipment>> = {},
) {
  const { weapons = new Map<string, PublishedBuffSource>(), gears, gearSetIcons } = equipment;
  const owners = new Map<string, PublishedOperatorMetadata>();
  const casts = new Map<string, PublishedBuffSource>();
  for (const track of scenario?.tracks ?? []) {
    if (!track) continue;
    const slug = track.operator?.operatorSlug ?? null;
    const metadata = slug === null ? undefined : operators.get(slug);
    if (metadata) owners.set(track.id, metadata);
    for (const { id, source } of track.skillCasts) {
      casts.set(
        id,
        source.kind === 'custom'
          ? { kind: 'custom', name: source.name }
          : skillSource(source.skillKey, slug, metadata),
      );
    }
  }

  function resolve({
    sourceActionId: id,
    sourceId,
  }: {
    sourceActionId?: string;
    sourceId?: string;
  }): PublishedBuffSource | undefined {
    if (id === undefined || !scenario) return;
    const cast = casts.get(id);
    if (cast) return cast;
    const trait =
      /^(?:equipment:|upgrade-initialization:)(weaponTrait|gearTrait|gearSet|weapon-trait|gear-trait|gear-set):([^:]+)/.exec(
        id,
      );
    if (trait) {
      const slug = trait[2]!;
      const type = trait[1]!;
      if (type.startsWith('weapon')) return weapons.get(slug) ?? { kind: 'weapon', slug };
      if (type === 'gearTrait' || type === 'gear-trait')
        return gears?.get(slug) ?? { kind: 'gear', slug };
      return { kind: 'gearSet', slug };
    }
    const metadata = sourceId === undefined ? undefined : owners.get(sourceId);
    if (!metadata) return;
    const initialization = /^upgrade-initialization:(talent|potential):(\d+)$/.exec(id);
    const passive = id.startsWith('passive:') ? id.slice('passive:'.length) : undefined;
    for (const kind of ['talent', 'potential'] as const) {
      const values = kind === 'talent' ? metadata.talents : metadata.potentials;
      const index = values.findIndex(
        (value, slot) =>
          (initialization?.[1] === kind && slot === Number(initialization[2])) ||
          (passive !== undefined && value.passiveKeys.includes(passive)),
      );
      if (index >= 0)
        return {
          kind,
          slug: metadata.assetSlug,
          index:
            kind === 'talent'
              ? values.slice(0, index).reduce((sum, value) => sum + value.levels, 0)
              : index,
        };
    }
    return metadata.skillKeys.includes(id)
      ? skillSource(id, metadata.assetSlug, metadata)
      : undefined;
  }

  // 状态本身只采用武器和套装的图标；装备词条图标仅用于解释触发来源。
  function buffIcon(source: PublishedBuffSource | undefined) {
    if (source?.kind === 'weapon') return source.iconPath;
    if (source?.kind === 'gearSet') return gearSetIcons?.get(source.slug);
    return undefined;
  }
  return {
    operators,
    owners,
    weapons,
    resolve,
    buffIcon,
    hasSkillCast: (id: string) => casts.has(id),
  };
}
export type CombatSources = ReturnType<typeof createCombatSources>;

/** 程序身份中的尾段在初始化时是词条键，在事件响应时是处理器键，不能混为一谈。 */
export function resolvePublishedEquipmentTrait(
  source: PublishedBuffSource,
  actionId: string,
): string | undefined {
  if (source.kind !== 'weapon' && source.kind !== 'gear') return undefined;
  const initialization = /^upgrade-initialization:(?:weapon|gear)-trait:[^:]+:(.+)$/.exec(actionId);
  const handler = /^equipment:(?:weapon|gear)Trait:[^:]+:(.+)$/.exec(actionId);
  const candidates = source.traits?.filter(trait =>
    initialization
      ? trait.key === initialization[1]
      : handler !== null && trait.handlerKeys.includes(handler[1]!),
  );
  return candidates?.length === 1 ? candidates[0]!.key : undefined;
}
