import { resolveBattleSettings } from '../../../core/project/battleSettings';
import type { ScenarioEditingSession } from '../../../application/editor/scenarioEditorSession';
import { sameDocumentValue } from '../../../core/sameDocumentValue';
import {
  applyInitialUltimateEnergyPreset,
  resolveInitialUltimateEnergyPresetMode,
  setUnifiedInitialUltimateEnergy,
  updateTrackInitialUltimateEnergy,
} from '../../../application/editor/initialUltimateEnergy';
import {
  editContractInitialVariables,
  setContingencyContractTags,
} from '../../../application/editor/contractSelectionCommands';
import type { BattleDocument, ScenarioDocument, TrackIndex } from '../../../core/project/schema';
import {
  setBattlePrepFrames,
  setGlobalConfig,
  setScenarioBuffAttributes,
  updateBattleResourceRule,
} from './timelineDocumentCommands';

/** 方案设置只编辑当前提交版本。拖动预览和可撤销的配置共用界面，互不写回。 */
export function createBattleSettingsEditor(
  commit: ScenarioEditingSession['commit'],
  energyLimits: () => readonly (number | null)[],
) {
  function command<Args extends unknown[]>(
    name: string,
    edit: (current: ScenarioDocument, ...args: Args) => ScenarioDocument,
  ) {
    return (...args: Args) => commit(name, current => edit(current, ...args));
  }

  function battle<Args extends unknown[]>(
    name: string,
    patch: (current: ScenarioDocument, ...args: Args) => Partial<BattleDocument>,
  ) {
    return command(name, (current, ...args: Args) => {
      const battle = { ...current.battle, ...patch(current, ...args) };
      return sameDocumentValue(current.battle, battle) ? current : { ...current, battle };
    });
  }

  const setGlobalRandomSeed = battle('setGlobalRandomSeed', ({ battle }, globalSeed: number) => ({
    random: { ...resolveBattleSettings(battle).random, globalSeed },
  }));
  return {
    setPrepFrames: command('setBattlePrepFrames', setBattlePrepFrames),
    setResourceRule: command('updateBattleResourceRule', updateBattleResourceRule),
    setGlobalConfig: command('setGlobalConfig', setGlobalConfig),
    setModifiers: command('setScenarioBuffAttributes', setScenarioBuffAttributes),
    setContractTags: command('setContingencyContractTags', setContingencyContractTags),
    clearContractVariables: command('clearContractInitialVariables', (current, tagId: number) =>
      editContractInitialVariables(current, tagId),
    ),
    setContractVariable: command(
      'setContractInitialVariable',
      (current, tagId: number, key: string, value: number) =>
        editContractInitialVariables(current, tagId, { key, value }),
    ),
    setTrackEnergy: command(
      'updateTrackInitialUltimateEnergy',
      (current, index: TrackIndex, value: number) => {
        const maximum = energyLimits()[index];
        return maximum == null
          ? current
          : updateTrackInitialUltimateEnergy(current, index, value, maximum);
      },
    ),
    cycleEnergyMode: command('applyInitialUltimateEnergyPreset', current => {
      const modes = ['empty', 'full', 'custom'] as const;
      const index = modes.indexOf(resolveInitialUltimateEnergyPresetMode(current));
      return applyInitialUltimateEnergyPreset(
        current,
        modes[(index + 1) % modes.length]!,
        energyLimits(),
      );
    }),
    setUnifiedEnergy: command('setUnifiedInitialUltimateEnergy', (current, value: number) =>
      setUnifiedInitialUltimateEnergy(current, value, energyLimits()),
    ),
    settings: {
      toggleEnemyAutomaticDeath: battle('toggleEnemyAutomaticDeath', ({ battle }) => ({
        enemyAutomaticDeath: !battle.enemyAutomaticDeath,
      })),
      toggleComboSkillPriority: battle('toggleComboSkillPriority', ({ battle, tracks }) => ({
        comboSkillPriority: {
          enabled: !battle.comboSkillPriority?.enabled,
          operatorOrder:
            battle.comboSkillPriority?.operatorOrder ??
            tracks.flatMap(track => (track ? [track.id] : [])),
        },
      })),
      setComboSkillPriorityOrder: battle(
        'setComboSkillPriorityOrder',
        (_, order: readonly string[]) => ({
          comboSkillPriority: { enabled: true, operatorOrder: [...order] },
        }),
      ),
      toggleAutomaticPickup: battle('toggleAutomaticPickup', ({ battle }) => ({
        automaticPickup: !resolveBattleSettings(battle).automaticPickup,
      })),
      toggleAutomaticControlSwitches: battle('toggleAutomaticControlSwitches', ({ battle }) => ({
        automaticControlSwitches: !resolveBattleSettings(battle).automaticControlSwitches,
      })),
      setRandomMode: battle(
        'setScenarioRandomMode',
        ({ battle }, mode: 'expected' | 'sampled') => ({
          random: { ...resolveBattleSettings(battle).random, mode },
        }),
      ),
      setGlobalRandomSeed(value: number | undefined) {
        if (value !== undefined && Number.isInteger(value) && value >= 0 && value <= 0xffffffff)
          setGlobalRandomSeed(value);
      },
      rollGlobalRandomSeed: () =>
        setGlobalRandomSeed(globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!),
    },
  };
}

export type BattleSettingsCommands = ReturnType<typeof createBattleSettingsEditor>['settings'];
