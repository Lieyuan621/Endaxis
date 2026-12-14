import { computed, onScopeDispose, provide, shallowRef, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ProjectEditorSession } from '../../../application/editor/projectEditorSession';
import { saveProjectTemplateDefinition } from '../../../application/editor/projectTemplateCommands';
import type { ReferenceNavigationTarget } from '../../../application/editor/referenceResolver';
import type {
  GameDataBrowser,
  GameDataRepository,
} from '../../../core/game-data/gameDataRepository';
import type { ProjectDefinitionLibraryDocument } from '../../../core/project/schema';
import { contingencyContractTags } from '../../../data/contingencyContract/contingencyContractCatalog';
import {
  sharedBuffAssetId,
  type WorkspaceAssetDefinition,
} from '../../asset-workspace/workspaceAssetDefinition';
import type {
  WorkspaceAssetSave,
  WorkspaceAssetSource,
} from '../../asset-workspace/workspaceSession';
import { referenceNavigationKey } from '../../field-editor/referenceNavigation';
import { getOperatorAvatarPath } from '../../gameAssetPaths';
import {
  getConsumableGameName,
  getEnemyGameName,
  getGearPieceGameName,
  getGearSetGameName,
  getOperatorGameName,
  getWeaponGameName,
} from '../../gameText';
import { resolveImage } from '../../imageResources';
import { localizedContingencyContractTagName } from '../contingencyContractBuffPresentation';
import { resolveBuffDisplayName } from '../results/buffDisplayName';

/** 只在开发模式注册引用跳转。资产目录在首次打开后按项目当前的定义生成。 */
export function useProjectAssetWorkspace(
  repository: GameDataBrowser & GameDataRepository,
  definitions: Readonly<Ref<ProjectDefinitionLibraryDocument>>,
  project: Pick<ProjectEditorSession, 'commit'>,
  load: () => Promise<void>,
) {
  const { t, te, locale } = useI18n({ useScope: 'global' });
  const request = shallowRef<{ reference?: ReferenceNavigationTarget } | null>(null);
  const current = computed(() => {
    if (!request.value) return null;
    const { reference } = request.value;
    const library = definitions.value;
    const sharedSources = repository.getCommonDefinitionSources();
    const kinds: Record<WorkspaceAssetDefinition['kind'], string> = {
      operator: t('definitionEditor.kinds.operator'),
      weapon: t('definitionEditor.kinds.weapon'),
      gear: t('definitionEditor.kinds.gear'),
      gearSet: t('definitionEditor.kinds.gearSet'),
      consumable: t('assetWorkspace.types.consumable'),
      buff: t('assetWorkspace.types.commonBuff'),
      enemy: t('assetWorkspace.types.enemy'),
      globalEffect: t('assetWorkspace.types.globalEffect'),
      contract: t('assetWorkspace.types.contract'),
    };
    const assets: WorkspaceAssetSource[] = [];
    function add(
      edit: WorkspaceAssetDefinition,
      id: string,
      name: string,
      iconPath?: string,
      template?: Pick<WorkspaceAssetSource, 'name' | 'graphPresentations'>,
    ) {
      const { kind } = edit;
      assets.push({
        id: kind === 'buff' ? id : `${kind}:${id}`,
        kind,
        kindName: kinds[kind],
        name: template?.name ?? name,
        custom: !!template,
        iconPath,
        edit,
        graphPresentations: template?.graphPresentations,
      });
    }
    for (const definition of repository.getOperators()) {
      const slug = definition.assetSlug ?? definition.slug;
      add(
        { kind: 'operator', definition },
        definition.slug,
        definition.displayName ?? getOperatorGameName(slug, locale.value),
        getOperatorAvatarPath(slug),
        library.operators[definition.slug],
      );
    }
    for (const definition of repository.getWeapons()) {
      const { slug, assetSlug } = definition;
      add(
        { kind: 'weapon', definition },
        slug,
        definition.displayName ?? getWeaponGameName(assetSlug ?? slug, locale.value),
        resolveImage(definition.icon),
        library.weapons[slug],
      );
    }
    for (const definition of repository.getGears()) {
      const { slug } = definition;
      add(
        { kind: 'gear', definition },
        slug,
        definition.displayName ?? getGearPieceGameName(slug, locale.value),
        resolveImage(definition.icon),
        library.gears[slug],
      );
    }
    for (const definition of repository.getGearSets()) {
      const { slug } = definition;
      add(
        { kind: 'gearSet', definition },
        slug,
        definition.displayName ?? getGearSetGameName(slug, locale.value),
        resolveImage(definition.icon),
        library.gearSets[slug],
      );
    }
    for (const definition of repository.getConsumables()) {
      add(
        { kind: 'consumable', definition },
        definition.id,
        getConsumableGameName(definition.id, locale.value),
        resolveImage(definition.icon),
      );
    }
    for (const source of sharedSources) {
      for (const [id, definition] of Object.entries(source.buffDefinitions ?? {})) {
        add(
          { kind: 'buff', id, definition },
          sharedBuffAssetId(source.id, id),
          resolveBuffDisplayName(id, { t, te }),
          resolveImage(definition.presentation?.icon),
        );
      }
    }
    for (const definition of repository.getEnemies()) {
      add(
        { kind: 'enemy', definition },
        definition.id,
        getEnemyGameName(definition.id, locale.value),
        resolveImage(definition.icon),
      );
    }
    for (const definition of repository.getGlobalEffects()) {
      const { id, nameKey } = definition;
      add(
        { kind: 'globalEffect', definition },
        id,
        nameKey && te(nameKey) ? t(nameKey) : id,
        undefined,
        library.globalEffects?.[id],
      );
    }
    for (const definition of contingencyContractTags) {
      add(
        { kind: 'contract', definition },
        String(definition.tagId),
        localizedContingencyContractTagName(definition, locale.value),
        resolveImage(definition.icon),
      );
    }
    const initialAsset = reference?.assetId ?? assets[0]?.id;
    if (!initialAsset || (reference && !assets.some(a => a.id === initialAsset))) return null;
    return { assets, initialAsset, initialReference: reference, sharedSources, saveAsset };
  });

  let generation = 0;
  async function open(reference?: ReferenceNavigationTarget) {
    const id = ++generation;
    await load();
    if (id === generation) request.value = { reference };
  }
  function close() {
    ++generation;
    request.value = null;
  }
  function saveAsset(request: WorkspaceAssetSave): void {
    const { draft, sourceId, targetId, replace } = request;
    project.commit('saveDefinitionTemplate', project =>
      saveProjectTemplateDefinition(
        project,
        draft.edit,
        sourceId,
        targetId,
        draft.name,
        replace,
        draft.graphPresentations,
      ),
    );
  }
  provide(referenceNavigationKey, open);
  onScopeDispose(close);
  return { current, open, close };
}
