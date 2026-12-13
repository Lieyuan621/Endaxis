import {
  parseCollectedBuffBlackboardAction,
  type CollectedBuffBlackboardActionSource,
} from './collectedBuffBlackboard.ts';
import { parseAiMarkerActionSource } from './aiMarkerActions.ts';
import { parseRawAttributeOverrideSource } from './rawAttributeOverride.ts';
import {
  parseContinuousAnimationTimeScaleActionSource,
  parseTargetAnimationTimeScaleActionSource,
} from './animationTimingActions.ts';
import {
  parseAuraReferenceActionSource,
  parseDirectRangedAuraActionSource,
  parseGlobalPartyAuraActionSource,
  type AuraReferenceActionSource,
  type DirectRangedAuraActionSource,
  type GlobalPartyAuraActionSource,
} from './auraActions.ts';
import {
  parseAttributeSnapshotActionSource,
  parseBlackboardCalculationActionSource,
  parseBlackboardMutationActionSource,
  parseEntityPropertySnapshotActionSource,
  parseRandomBlackboardActionSource,
} from './blackboardActions.ts';
import {
  parseAdvancedBuffFinishActionSource,
  parseBuffApplicationActionSource,
  parseBuffHoldActionSource,
  parseBuffIgniteActionSource,
  parseBuffInheritanceActionSource,
  parseLegacyBuffFinishActionSource,
  parsePhysicalNoGuardStartedEventSource,
  parseTaggedBuffFinishActionSource,
  type BuffApplicationActionSource,
  DELAY_TRIGGER_INPUT_KEY,
} from './buffActions.ts';
import {
  parseBuffBlackboardReadActionSource,
  parseBuffDurationMutationActionSource,
  parseBuffLifeTimeReadActionSource,
  parseBuffStackReadActionSource,
  parseSimpleBuffStackReadActionSource,
  parseStoreBuffCountActionSource,
  parseTaggedBuffStackReadActionSource,
} from './buffQueryActions.ts';
import { parseBuffTimePauseActionSource } from './buffTimeActions.ts';

import {
  parseCurveEvaluateFloatActionSource,
  parseSaveCameraAngleActionSource,
  parseSaveMoveAxisAngleActionSource,
  parseSaveTwoDirectionAngleActionSource,
} from './calculationActions.ts';
import { parseChannelingCastingActionSource } from './castingControlActions.ts';
import {
  CHARACTER_IDENTITY_READ_KINDS,
  parseCharacterIdentityReadActionSource,
  parseSquadSlotActionSource,
  type SquadSlotActionSource,
  type CharacterIdentityReadActionSource,
} from './characterIdentityActions.ts';
import { parseComboPendingActionSource } from './comboPendingActions.ts';
import { tryParseConditionActionSource, type NativeConditionSource } from './condition.ts';
import {
  collectNativeActionNodesWithLeafSequences,
  parseNativeSequenceSource,
  type NativeActionNodeSource,
  type NativeSequenceSource,
} from './controlFlow.ts';
import { parseTriggerCustomAbilityEventSource } from './customAbilityEventActions.ts';
import { parseDamageActionSource, parseSaveDamageContextSource } from './damageActions.ts';
import { parseDispelActionSource } from './dispelActions.ts';
import {
  parseCharacterInflictionEventSource,
  parseCharacterSpellInflictionActionSource,
  parseElementalInflictionActionSource,
  parseForcedElementalStatusActionSource,
  parseForceTriggerWeaknessEventSource,
  parseSpellAbnormalLifecycleEventSource,
  parseSpellInflictionStartedEventSource,
  parseTriggerSpellBurstEventSource,
} from './elementalInflictionActions.ts';
import { parseBreakInteractiveActionSource } from './environmentActions.ts';
import {
  parseSaveAtbObtainValueActionSource,
  parseSaveHealValueActionSource,
  parseSaveShieldValueActionSource,
} from './eventPayloadActions.ts';
import {
  parseComboGlobalBuffActionSource,
  parseCreateGlobalBuffActionSource,
  parseFinishGlobalBuffActionSource,
} from './globalBuffActions.ts';
import { parseRecoverPoiseActionSource } from './recoverPoiseActions.ts';
import { parseHealActionSource } from './healActions.ts';
import {
  parseAddEntityControlTagsActionSource,
  parseAllowNextSkillActionSource,
  parseBlockMoveInterruptSkillActionSource,
  parseComboCacheActionSource,
  parseMarkCanDashActionSource,
  parseMarkCanInterruptActionSource,
  parseOverrideMultiDashLimitActionSource,
  parsePauseComboSkillTimeActionSource,
} from './inputControlActions.ts';
import { parseInterruptActionSource } from './interruptAction.ts';
import {
  parseEnhancedActionSource,
  parseShelterActionSource,
  parseSlowActionSource,
  parseSpeedupActionSource,
  parseVulnerableActionSource,
  parseWeakActionSource,
} from './keywordActions.ts';
import {
  parseBattleLevelSignalActionSource,
  parseTrainingLevelEventActionSource,
} from './levelSignalActions.ts';
import { parseFinishOwnerActionSource } from './lifecycleActions.ts';
import {
  parseRefrainUltimateEnergyRecoveryActionSource,
  parseSwitchModeActionSource,
} from './modeAndResourcePolicyActions.ts';
import { parseNormalSkillUltimateEnergyActionSource } from './normalSkillUltimateEnergy.ts';
import {
  parseAirborneActionSource,
  parseKnockDownActionSource,
  parsePhysicalInflictionActionSource,
} from './physicalInflictionActions.ts';
import {
  parseAnimatedCameraActionSource,
  parseAnimatorAimOffsetActionSource,
  parseBombClearActionSource,
  parseCameraPresentationActionSource,
  parseShowSquadTipsActionSource,
  parseRewardComboStateActionSource,
  parseRefreshHeadBarShowHideActionSource,
  parseShakeCountShieldUiActionSource,
  parseCountShieldUiActionSource,
  parseCameraRotateActionSource,
  parseDebugPrintActionSource,
  parseEffectActionSource,
  parseForceTargetInFightActionSource,
  parseHideUiActionSource,
  parseHideHeadBarActionSource,
  parseIgniteBuffTextActionSource,
  parseIgnoreModelIntervalCheckActionSource,
  parseImmuneTextActionSource,
  parseInheritedCameraControlStateActionSource,
  parseLiinoUiEventActionSource,
  parseLockCameraAimActionSource,
  parseModifyWeaponMountPointActionSource,
  parseNoopSpecificLayerChangeActionSource,
  parseNotifyCharacterPassiveUiActionSource,
  parseOverrideCameraFollowActionSource,
  parsePlayAnimationActionSource,
  parsePlayAnimationWithStepActionSource,
  parsePlayPerfectDodgeAnimActionSource,
  parsePlaySoundActionSource,
  parseSetAnimatorParameterActionSource,
  parseSetFirstDashParamActionSource,
  parseSetStrafeModeActionSource,
  parseShowHideActorActionSource,
  parseSkillTypeMutationSource,
  parseTemporaryUnlockActionSource,
  parseTryToTeleportSquadActionSource,
  parseTyphoeaHudHintActionSource,
  parseUltimateShowActionSource,
  parseVoiceInterruptActionSource,
  parseVoiceTriggerActionSource,
  parseVoicePlaybackActionSource,
  parseWeaponAnimationActionSource,
  parseWeaponVisibilityActionSource,
} from './presentationActions.ts';
import {
  nativeActionName,
  requireArray,
  requireBoolean,
  requireActionRecord,
  requireExactFields,
  requireInteger,
  requireNativeEnum,
  requireNonEmptyString,
  requireString,
  requireRecord,
} from './primitives.ts';
import { parseClearProjectileActionSource } from './projectileControlActions.ts';
import { parseRayCastTargetGroupActionSource } from './rayCastActions.ts';
import {
  parseAbilityEntityDurationMutationActionSource,
  parseAbilityEntitySpawnActionSource,
  parseAbilityEntityTargetMutationActionSource,
  parseProjectileLaunchActionSource,
  parseSkillCastActionSource,
} from './referenceActions.ts';
import {
  parseBattleDetailRecordActionSource,
  parseDashEnergyRecoveryActionSource,
  parseFinisherSpGainActionSource,
  parseGlobalCooldownApplicationSource,
  parseResourceGainActionSource,
  parseSkillCooldownMutationActionSource,
  parseTimedMarkerApplicationSource,
} from './resourceActions.ts';
import { parseScalarSource, type BlackboardLevelValues, type ScalarSource } from './scalar.ts';
import { parseSetSuperArmorActionSource } from './selfDefenseActions.ts';
import { parseSkillSettingReadActionSource } from './skillSettingActions.ts';
import { parseSkillSlotReplacementActionSource } from './skillSlotActions.ts';
import {
  parseAdditionalBattleShapeActionSource,
  parseBoneAttachActionSource,
  parseCustomRootMotionActionSource,
  parseDisableRootMotionActionSource,
  parseDynamicBattleShapeActionSource,
  parseMoveColliderActionSource,
  parseMoveToActionSource,
  parseReceiveMoveInputActionSource,
  parseSaveTargetDistanceActionSource,
  parseSelfRotateActionSource,
  parseSkillAiMoveActionSource,
  parseSnapToTargetWithRangeActionSource,
  parseTeleportActionSource,
  parseTeleportPositionSelectionActionSource,
} from './spatialActions.ts';
import {
  parseBlowOffActionSource,
  parseBlowOffEnemyActionSource,
  parseEnemyHurtAnimationActionSource,
  parseLaunchUpwardActionSource,
  parsePullActionSource,
  parsePushBackActionSource,
  parseTakeDownActionSource,
  parseTargetHitStopActionSource,
  parseBreakoutActionSource,
} from './stumpControlActions.ts';
import { parseTagQuerySource, type TagQuerySource } from './tagQuery.ts';
import { parseTargetReferenceSource, type TargetReferenceSource } from './target.ts';
import { parseTargetGroupActionSource, type TargetGroupActionSource } from './targetGroup.ts';
import {
  parseSealTimeDilationActionSource,
  parseSetIgnoreGlobalTimeScaleActionSource,
  parseTimeDilationActionSource,
  parseUltimateTimeActionSource,
} from './timeDilationActions.ts';
import {
  parseInterruptCurrentSkillActionSource,
  parseStoreCurrentSkillExecuteFrameActionSource,
} from './timelineControlActions.ts';
import { parseTyphoeaArcheryTargetSelectionActionSource } from './typhoeaArcheryActions.ts';

const REFERENCE_CLOSURE_ACTION_NAMES = new Set([
  'TyphoeaArcheryTargetSelect',
  'VulnerableAction',
  'WeakAction',
  'EnhancedAction',
  'ShelterAction',
  'SlowAction',
  'SpeedupAction',
  'ObtainUspInNormalSkill',
  'SetHpFloor',
  'CreateBuffAction',
  'DelayTriggerAction',
  'CreateBuffAttachingSkill',
  'InheritBuffAction',
  'CreateGlobalBuffAction',
  'FinishGlobalBuffAction',
  'ReadSkillSettingData',
  'AuraAction',
  'FinishBuffAction',
  'FinishBuffAdvanced',
  'FinishCurBuff',
  'LaunchProjectile',
  'SpawnAbilityEntity',
  'CastSkill',
  'ForceSpellStatusAction',
  'AirborneAction',
  'KnockDownAction',
  'LaunchUpwardAction',
  'FractureAction',
  'CrushAction',
]);

export type KnownNativeActionParseScope = 'all' | 'referenceClosure';

export interface HealthFloorActionSource {
  readonly useRatio: boolean;
  readonly floorValue: ScalarSource;
  readonly floorRatio: ScalarSource;
  readonly actionAfterSet: NativeSequenceSource<KnownNativeActionLeafSource>;
}

type NativeLeaf<F extends string, A> = { readonly family: F; readonly action: A };
type ActionReader<A> = (
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
) => A;

function read<F extends string, A>(
  family: F,
  parse: ActionReader<A>,
): ActionReader<NativeLeaf<F, A>> {
  return (value, path, inheritedBlackboard) => ({
    family,
    action: parse(value, path, inheritedBlackboard),
  });
}

// 单一解析器能读完的动作在这里登记。来源类型直接取自解析器返回值。
const ACTION_READERS = {
  OverrideRawAttributeAction: read('rawAttributeOverride', parseRawAttributeOverrideSource),
  SimpleCalcBBAction: read('blackboardCalculation', parseBlackboardCalculationActionSource),
  ModifyDynamicBlackboard: read('blackboardMutation', parseBlackboardMutationActionSource),
  RandomAction: read('randomBlackboard', parseRandomBlackboardActionSource),
  StoreAttributeValue: read('attributeSnapshot', parseAttributeSnapshotActionSource),
  StoreEntityProperty: read('entityPropertySnapshot', parseEntityPropertySnapshotActionSource),
  RayCastEffectAction: read('rayCastTargetGroup', parseRayCastTargetGroupActionSource),
  SaveTwoDirectionAngle: read('directionAngle', parseSaveTwoDirectionAngleActionSource),
  SaveMoveAxisAngle: read('presentationCalculation', parseSaveMoveAxisAngleActionSource),
  SaveCameraAngle: read('presentationCalculation', parseSaveCameraAngleActionSource),
  SelfRotateAction: read('spatial', parseSelfRotateActionSource),
  EnableMoveColliderAction: read('spatial', parseMoveColliderActionSource),
  DisableMoveColliderAction: read('spatial', parseMoveColliderActionSource),
  CreateAdditionalBattleShape: read('spatial', parseAdditionalBattleShapeActionSource),
  CreateDynamicBattleShape: read('spatial', parseDynamicBattleShapeActionSource),
  TeleportAction: read('spatial', parseTeleportActionSource),
  DisableRootMotionAction: read('spatial', parseDisableRootMotionActionSource),
  TeleportPosSelectAction: read('spatial', parseTeleportPositionSelectionActionSource),
  ReceiveMoveInputAction: read('spatial', parseReceiveMoveInputActionSource),
  MoveToAction: read('spatial', parseMoveToActionSource),
  CustomRootMotionAction: read('spatial', parseCustomRootMotionActionSource),
  BoneAttachAction: read('spatial', parseBoneAttachActionSource),
  SnapToTargetWithRangeAction: read('spatial', parseSnapToTargetWithRangeActionSource),
  SkillAIMoveAction: read('spatial', parseSkillAiMoveActionSource),
  SaveTargetDistanceAction: read('spatialMeasurement', parseSaveTargetDistanceActionSource),
  CurveEvaluateFloat: read('curveCalculation', parseCurveEvaluateFloatActionSource),
  ObtainCostAction: read('resource', parseResourceGainActionSource),
  RecoverDashEnergy: read('dashEnergyRecovery', parseDashEnergyRecoveryActionSource),
  RecordBattleDetails: read('battleDetailRecord', parseBattleDetailRecordActionSource),
  GainBreakingAttackAtb: read('finisherSpGain', parseFinisherSpGainActionSource),
  ComboCacheAction: read('inputControl', parseComboCacheActionSource),
  AllowNextSkillAction: read('inputControl', parseAllowNextSkillActionSource),
  MarkCanInterrupt: read('inputControl', parseMarkCanInterruptActionSource),
  BlockMoveInterruptSkill: read('inputControl', parseBlockMoveInterruptSkillActionSource),
  PauseComboSkillTime: read('inputControl', parsePauseComboSkillTimeActionSource),
  AddTagAction: read('inputControl', parseAddEntityControlTagsActionSource),
  AddTagToEntities: read('inputControl', parseAddEntityControlTagsActionSource),
  OverrideMultiDashLimit: read('inputControl', parseOverrideMultiDashLimitActionSource),
  MarkCanDash: read('inputControl', parseMarkCanDashActionSource),
  TriggerComboSkillAction: read('comboPending', parseComboPendingActionSource),
  ChannelingCastingAction: read('castingControl', parseChannelingCastingActionSource),
  InterruptCurSkillAction: read('timelineControl', parseInterruptCurrentSkillActionSource),
  StoreCurSkillExecuteFrame: read('timelineRead', parseStoreCurrentSkillExecuteFrameActionSource),
  SaveDamageContext: read('eventPayload', parseSaveDamageContextSource),
  SaveAtbObtainValue: read('eventPayload', parseSaveAtbObtainValueActionSource),
  SaveHealValue: read('eventPayload', parseSaveHealValueActionSource),
  SaveShieldValueToBB: read('eventPayload', parseSaveShieldValueActionSource),
  ComboAction: read('globalBuff', parseComboGlobalBuffActionSource),
  CreateGlobalBuffAction: read('globalBuff', parseCreateGlobalBuffActionSource),
  FinishGlobalBuffAction: read('globalBuff', parseFinishGlobalBuffActionSource),
  ReadSkillSettingData: read('skillSetting', parseSkillSettingReadActionSource),
  SetSuperArmorAction: read('selfDefense', parseSetSuperArmorActionSource),
  ClearProjectileAction: read('projectileControl', parseClearProjectileActionSource),
  SetAnimTimeScaleAction: read('animationTiming', parseTargetAnimationTimeScaleActionSource),
  ContinuousSetAnimTimeScale: read(
    'animationTiming',
    parseContinuousAnimationTimeScaleActionSource,
  ),
  CreateTimedMarker: read('timedMarker', parseTimedMarkerApplicationSource),
  AddGlobalCDTimer: read('globalCooldown', parseGlobalCooldownApplicationSource),
  SetSkillCdAtOnce: read('skillCooldownMutation', parseSkillCooldownMutationActionSource),
  ChangeSkillAction: read('skillSlotReplacement', parseSkillSlotReplacementActionSource),
  TyphoeaArcheryTargetSelect: read(
    'typhoeaArcherySelection',
    parseTyphoeaArcheryTargetSelectionActionSource,
  ),
  InheritBuffAction: read('buffInheritance', parseBuffInheritanceActionSource),
  FinishBuffAction: read('buffFinish', parseLegacyBuffFinishActionSource),
  FinishBuffAdvanced: read('buffFinish', parseAdvancedBuffFinishActionSource),
  FinishBuffByTag: read('buffFinish', parseTaggedBuffFinishActionSource),
  ExtendBuffAction: read('buffHold', parseBuffHoldActionSource),
  DispelAction: read('dispel', parseDispelActionSource),
  ObtainUspInNormalSkill: read(
    'normalSkillUltimateEnergy',
    parseNormalSkillUltimateEnergyActionSource,
  ),
  SaveBuffStackNumAdvanced: read('buffQuery', parseBuffStackReadActionSource),
  SaveBuffStackNum: read('buffQuery', parseSimpleBuffStackReadActionSource),
  SaveBuffStackNumByTag: read('buffQuery', parseTaggedBuffStackReadActionSource),
  StoreBuffCount: read('buffQuery', parseStoreBuffCountActionSource),
  GetTargetBuffBBAction: read('buffBlackboardRead', parseBuffBlackboardReadActionSource),
  GetTargetBuffBBAdvanced: read('buffBlackboardRead', parseBuffBlackboardReadActionSource),
  SaveBuffLifeTime: read('buffLifeTimeRead', parseBuffLifeTimeReadActionSource),
  TriggerCharSpellInflictionEvent: read(
    'characterInflictionEvent',
    parseCharacterInflictionEventSource,
  ),
  SetBuffDurationAction: read('buffDurationMutation', parseBuffDurationMutationActionSource),
  PauseBuffTime: read('buffTimePause', parseBuffTimePauseActionSource),
  HealAction: read('heal', parseHealActionSource),
  RecoverPoiseAction: read('recoverPoise', parseRecoverPoiseActionSource),
  BreakInteractiveAction: read('environment', parseBreakInteractiveActionSource),
  SpellInfliction: read('elementalInfliction', parseElementalInflictionActionSource),
  SpellInflictionOnChar: read(
    'characterSpellInfliction',
    parseCharacterSpellInflictionActionSource,
  ),
  IgniteAction: read('buffIgnite', parseBuffIgniteActionSource),
  ForceSpellStatusAction: read('forcedElementalStatus', parseForcedElementalStatusActionSource),
  KnockDownAction: read('physicalInfliction', parseKnockDownActionSource),
  FractureAction: read('physicalInfliction', (value, path, blackboard) =>
    parsePhysicalInflictionActionSource(value, path, blackboard, 'fracture'),
  ),
  CrushAction: read('physicalInfliction', (value, path, blackboard) =>
    parsePhysicalInflictionActionSource(value, path, blackboard, 'crush'),
  ),
  AirborneAction: read('physicalInfliction', parseAirborneActionSource),
  TriggerSpellBurstEventAction: read('spellBurstEvent', parseTriggerSpellBurstEventSource),
  TriggerCustomAbilityEvent: read('customAbilityEvent', parseTriggerCustomAbilityEventSource),
  AddAIMarkerAction: read('aiMarker', parseAiMarkerActionSource),
  OnPhysicalNoGuardStart: read('levelEvent', parsePhysicalNoGuardStartedEventSource),
  SendBattleSignalToLevel: read('levelEvent', parseBattleLevelSignalActionSource),
  RaiseTrainLevelEvent: read('levelEvent', parseTrainingLevelEventActionSource),
  OnSpellAbnormalStartFinish: read('levelEvent', parseSpellAbnormalLifecycleEventSource),
  OnSpellInflictionStart: read('levelEvent', parseSpellInflictionStartedEventSource),
  ForceTriggerWeakness: read('levelEvent', parseForceTriggerWeaknessEventSource),
  VulnerableAction: read('keywordBuff', parseVulnerableActionSource),
  WeakAction: read('keywordBuff', parseWeakActionSource),
  ShelterAction: read('keywordBuff', parseShelterActionSource),
  SlowAction: read('keywordBuff', parseSlowActionSource),
  SpeedupAction: read('keywordBuff', parseSpeedupActionSource),
  EnhancedAction: read('keywordBuff', parseEnhancedActionSource),
  FinishOwnerAction: read('lifecycle', parseFinishOwnerActionSource),
  TimeDilationAction: read('timeDilation', parseTimeDilationActionSource),
  UltimateTimeAction: read('timeDilation', parseUltimateTimeActionSource),
  SetIgnoreGlobalTimeScaleAction: read('timeDilation', parseSetIgnoreGlobalTimeScaleActionSource),
  SealAction: read('timeDilation', parseSealTimeDilationActionSource),
  HideUIAction: read('uiVisibility', parseHideUiActionSource),
  DamageAction: read('damage', parseDamageActionSource),
  ShowHideActorAction: read('presentation', parseShowHideActorActionSource),
  ShowHideActorData: read('presentation', parseShowHideActorActionSource),
  PlayAnimationWithStep: read('presentation', parsePlayAnimationWithStepActionSource),
  CharWeaponVisibleAction: read('presentation', parseWeaponVisibilityActionSource),
  CharWeaponAnimationAction: read('presentation', parseWeaponAnimationActionSource),
  SetAnimatorParamAction: read('presentation', parseSetAnimatorParameterActionSource),
  ChangeSpecificLayerAction: read('presentation', parseNoopSpecificLayerChangeActionSource),
  ForceTargetInFightAction: read('presentation', parseForceTargetInFightActionSource),
  SetStrafeModeAction: read('presentation', parseSetStrafeModeActionSource),
  BombClearAction: read('presentation', parseBombClearActionSource),
  ChangeSkillType: read('presentation', parseSkillTypeMutationSource),
  NotifyCharPassiveUIAction: read('presentation', parseNotifyCharacterPassiveUiActionSource),
  AnimatorAimOffsetAction: read('presentation', parseAnimatorAimOffsetActionSource),
  TryToTeleportSquadAction: read('presentation', parseTryToTeleportSquadActionSource),
  PlayPerfectDodgeAnim: read('presentation', parsePlayPerfectDodgeAnimActionSource),
  SetFirstDashParam: read('presentation', parseSetFirstDashParamActionSource),
  IgniteBuffTextAction: read('presentation', parseIgniteBuffTextActionSource),
  ImmuneTextAction: read('presentation', parseImmuneTextActionSource),
  ModifyWeaponMountPoint: read('presentation', parseModifyWeaponMountPointActionSource),
  VoiceTriggerAction: read('presentation', parseVoiceTriggerActionSource),
  VoiceInterruptAction: read('presentation', parseVoiceInterruptActionSource),
  ShowTyphoeaHudHint: read('presentation', parseTyphoeaHudHintActionSource),
  CameraRotateAction: read('presentation', parseCameraRotateActionSource),
  CameraRotationActionData: read('presentation', parseCameraRotateActionSource),
  AnimatedCameraAction: read('presentation', parseAnimatedCameraActionSource),
  ForceHideHeadBarAction: read('presentation', parseHideHeadBarActionSource),
  UltimateShowAction: read('presentation', parseUltimateShowActionSource),
  IgnoreModelIntervalCheck: read('presentation', parseIgnoreModelIntervalCheckActionSource),
  LockCameraAimAction: read('presentation', parseLockCameraAimActionSource),
  PlaySoundAction: read('presentation', parsePlaySoundActionSource),
  ShowSquadTipsAction: read('presentation', parseShowSquadTipsActionSource),
  SetRewardComboStateAction: read('presentation', parseRewardComboStateActionSource),
  RefreshHeadBarShowHideAction: read('presentation', parseRefreshHeadBarShowHideActionSource),
  ShakeCountShieldUIAction: read('presentation', parseShakeCountShieldUiActionSource),
  CountShieldUIAction: read('presentation', parseCountShieldUiActionSource),
  DebugPrintAction: read('presentation', parseDebugPrintActionSource),
  EffectAction: read('presentation', (value, path) => parseEffectActionSource(value, path)),
  TriggerLiinoUIEvent: read('presentation', parseLiinoUiEventActionSource),
  InheritCCSAction: read('presentation', parseInheritedCameraControlStateActionSource),
  OverrideCameraFollowAction: read('presentation', parseOverrideCameraFollowActionSource),
  TemporaryUnlockAction: read('presentation', parseTemporaryUnlockActionSource),
  InterruptAction: read('interrupt', parseInterruptActionSource),
  BreakoutAction: read('stumpControl', parseBreakoutActionSource),
  EnemyHurtAnimAction: read('stumpControl', parseEnemyHurtAnimationActionSource),
  PullAction: read('stumpControl', parsePullActionSource),
  HitStopAction: read('stumpControl', parseTargetHitStopActionSource),
  TakeDownAction: read('stumpControl', parseTakeDownActionSource),
  LaunchUpwardAction: read('stumpControl', parseLaunchUpwardActionSource),
  PushBackAction: read('stumpControl', parsePushBackActionSource),
  BlowOffEnemyAction: read('stumpControl', parseBlowOffEnemyActionSource),
  BlowOffAction: read('stumpControl', parseBlowOffActionSource),
  LaunchProjectile: read('projectile', parseProjectileLaunchActionSource),
  SpawnAbilityEntity: read('abilityEntity', parseAbilityEntitySpawnActionSource),
  SetAbilityEntityDuration: read(
    'abilityEntityDuration',
    parseAbilityEntityDurationMutationActionSource,
  ),
  SetAbilityEntityTarget: read('abilityEntityTarget', parseAbilityEntityTargetMutationActionSource),
  CastSkill: read('skillCast', parseSkillCastActionSource),
  SwitchModeAction: read('modeAndResourcePolicy', parseSwitchModeActionSource),
  RefrainObtainUsp: read('modeAndResourcePolicy', parseRefrainUltimateEnergyRecoveryActionSource),
};

function hasReader(name: string): name is keyof typeof ACTION_READERS {
  return Object.hasOwn(ACTION_READERS, name);
}

type RegisteredLeaf = ReturnType<(typeof ACTION_READERS)[keyof typeof ACTION_READERS]>;
type RegisteredActions = {
  [Leaf in RegisteredLeaf as Leaf['family']]: Leaf['action'];
};
type DirectFamily = Exclude<keyof RegisteredActions, 'presentation'>;

/** 按动作族汇总载荷。含嵌套序列的动作族（包括表现动作）保留显式声明。 */
export type KnownNativeActionLeafSource =
  | { [F in DirectFamily]: NativeLeaf<F, RegisteredActions[F]> }[DirectFamily]
  | NativeLeaf<'collectedBuffBlackboard', CollectedBuffBlackboardActionSource>
  | NativeLeaf<'disabled', { readonly kind: 'disabled'; readonly nativeActionType: string }>
  | NativeLeaf<'condition', NativeConditionSource>
  | NativeLeaf<'actionEnvironmentSkill', { readonly kind: 'changeOriginSkillToEventContextSkill' }>
  | NativeLeaf<'healthFloor', HealthFloorActionSource>
  | NativeLeaf<'buffApplicationTermination', { readonly kind: 'terminateAddingBuff' }>
  | NativeLeaf<'characterIdentity', CharacterIdentityReadActionSource | SquadSlotActionSource>
  | NativeLeaf<'targetGroup', TargetGroupActionSource>
  | NativeLeaf<
      'saveTransferredSource',
      { readonly source: TargetReferenceSource; readonly contextKey: string }
    >
  | NativeLeaf<
      'comboQte',
      {
        readonly kind: 'comboQte';
        readonly earlyDuration: ScalarSource;
        readonly activeDuration: ScalarSource;
        readonly triggeredAction: NativeSequenceSource<KnownNativeActionLeafSource>;
      }
    >
  | NativeLeaf<
      'movementGait',
      {
        readonly min: 'Walk' | 'Run' | 'Sprint';
        readonly max: 'Walk' | 'Run' | 'Sprint';
      }
    >
  | NativeLeaf<'skillCastInheritance', { readonly kind: 'inheritSkillCastInfoForBasicAttack' }>
  | NativeLeaf<
      'incomingDamageDefense',
      {
        readonly kind: 'damageTagImmunity';
        readonly target: TargetReferenceSource;
        readonly query: TagQuerySource;
      }
    >
  | NativeLeaf<'buffApplication', BuffApplicationActionSource>
  | NativeLeaf<
      'aura',
      | GlobalPartyAuraActionSource<KnownNativeActionLeafSource>
      | AuraReferenceActionSource
      | DirectRangedAuraActionSource<KnownNativeActionLeafSource>
    >
  | NativeLeaf<'skillAffix', { readonly kind: 'skillAffix' }>
  | NativeLeaf<'buffModifierRefresh', { readonly kind: 'buffModifierRefresh' }>
  | {
      readonly family: 'buffConsumeEvent';
      readonly source: TargetReferenceSource;
      readonly owner: TargetReferenceSource;
      readonly buffId: string;
      readonly layers: ScalarSource;
    }
  | NativeLeaf<'damageSkillCastRecord', { readonly kind: 'saveDamageSkillCastId' }>
  | NativeLeaf<
      'presentation',
      | RegisteredActions['presentation']
      | {
          readonly kind: 'presentationInputListener';
          readonly onlyWhenOwnerIsMainCharacter: boolean;
          readonly actionOnClick: NativeSequenceSource<KnownNativeActionLeafSource>;
        }
    >
  | NativeLeaf<'comboLock', { readonly kind: 'comboLock'; readonly duration: ScalarSource }>
  | NativeLeaf<'disableNormalSkill', { readonly normalOnly: boolean }>
  | NativeLeaf<
      'tagQueryListener',
      {
        readonly kind: 'tagQueryListener';
        readonly query: { readonly predefined: string } | { readonly custom: TagQuerySource };
        readonly executeOnMatch: boolean;
        readonly sequence: NativeSequenceSource<KnownNativeActionLeafSource>;
      }
    >
  | NativeLeaf<
      'eventListener',
      {
        readonly kind: 'eventListener';
        readonly events: readonly {
          readonly abilityEvent: string | number;
          readonly actions: readonly NativeSequenceSource<KnownNativeActionLeafSource>[];
        }[];
      }
    >
  | NativeLeaf<
      'animationEventListener',
      {
        readonly kind: 'animationEventListener';
        readonly eventId: string;
        readonly eventParameterBlackboardKey: string;
        readonly actionOnEvent: NativeSequenceSource<KnownNativeActionLeafSource>;
      }
    >;

/**
 * 执行图分派入口。启用动作必须严格解析；关闭动作只保留身份，不解析不会执行的载荷。
 */
export function parseKnownNativeActionLeafSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): KnownNativeActionLeafSource {
  const action = requireRecord(value, path);
  const name = nativeActionName(requireNonEmptyString(action.$type, `${path}.$type`));
  if (action.isEnable === false)
    return { family: 'disabled', action: { kind: 'disabled', nativeActionType: name } };
  const result = readAction(name, action, path, inheritedBlackboard, 'all');
  if (result) return result;
  throw new Error(`${path}.$type: unsupported native action ${JSON.stringify(name)}`);
}

/**
 * 引用闭包等宽读取器使用的公共尝试入口。只有类型不属于已迁移集合时返回 null；
 * 已知类型的字段漂移仍由对应严格 parser 抛错，不能伪装成未跟踪动作。
 */
export function tryParseKnownNativeActionLeafSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
  scope: KnownNativeActionParseScope = 'all',
): KnownNativeActionLeafSource | null {
  const action = requireRecord(value, path);
  const typeName = requireNonEmptyString(action.$type, `${path}.$type`);
  const name = nativeActionName(typeName);
  return readAction(name, action, path, inheritedBlackboard, scope);
}

function readAction(
  name: string,
  action: Record<string, unknown>,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
  scope: KnownNativeActionParseScope,
): KnownNativeActionLeafSource | null {
  if (scope === 'referenceClosure' && !REFERENCE_CLOSURE_ACTION_NAMES.has(name)) return null;
  if (hasReader(name)) return ACTION_READERS[name](action, path, inheritedBlackboard);
  switch (name) {
    case 'MarkInheritSkillCastIdOnNormalAttack':
      requireActionRecord(action, [], path);
      return {
        family: 'skillCastInheritance',
        action: { kind: 'inheritSkillCastInfoForBasicAttack' },
      };
    case 'SetDamageTagImmuneRule':
      requireActionRecord(action, ['target', 'immuneQuery'], path);
      return {
        family: 'incomingDamageDefense',
        action: {
          kind: 'damageTagImmunity',
          target: parseTargetReferenceSource(action.target, `${path}.target`),
          query: parseTagQuerySource(action.immuneQuery, `${path}.immuneQuery`),
        },
      };
    case 'TriggerFakeBuffConsumeEvent':
      requireActionRecord(
        action,
        ['eventSource', 'buffOwner', 'buffId', 'layerCount', 'eventType'],
        path,
      );
      if (action.eventType !== 'Consume')
        throw new Error(`${path}.eventType: unsupported Buff event '${action.eventType}'`);
      return {
        family: 'buffConsumeEvent',
        source: parseTargetReferenceSource(action.eventSource, `${path}.eventSource`),
        owner: parseTargetReferenceSource(action.buffOwner, `${path}.buffOwner`),
        buffId: requireNonEmptyString(action.buffId, `${path}.buffId`),
        layers: parseScalarSource(action.layerCount, `${path}.layerCount`, inheritedBlackboard),
      };
    case 'ShowComboRingQte': {
      requireActionRecord(
        action,
        ['owner', 'earlyDuration', 'activeDuration', 'triggeredAction'],
        path,
      );
      const owner = parseTargetReferenceSource(action.owner, `${path}.owner`);
      if (!isPlainTargetReference(owner, 'Source')) {
        throw new Error(`${path}.owner: expected plain Source target`);
      }
      const triggeredAction = parseNativeSequenceSource(
        action.triggeredAction,
        `${path}.triggeredAction`,
        inheritedBlackboard,
        (leaf, leafPath) => parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
      );
      return {
        family: 'comboQte',
        action: {
          kind: 'comboQte',
          earlyDuration: parseScalarSource(
            action.earlyDuration,
            `${path}.earlyDuration`,
            inheritedBlackboard,
          ),
          activeDuration: parseScalarSource(
            action.activeDuration,
            `${path}.activeDuration`,
            inheritedBlackboard,
          ),
          triggeredAction,
        },
      };
    }
    case 'PlayAnimationAction':
      return {
        family: 'presentation',
        action: parsePlayAnimationActionSource(
          action,
          path,
          inheritedBlackboard,
          (leaf, leafPath) => parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
        ),
      };
    case 'InverseSpellInfliction':
      // 原生 InverseSpellInfliction 与 SpellInfliction 载荷相同，只交换复合状态的选表顺序。
      return {
        family: 'elementalInfliction',
        action: { ...parseElementalInflictionActionSource(action, path), inverseReaction: true },
      };
    case 'TagQueryListenerAction': {
      requireActionRecord(
        action,
        ['listenerType', 'predefinedQuery', 'customQuery', 'executeOnMatch', 'executeAction'],
        path,
      );
      const listenerType = requireString(action.listenerType, `${path}.listenerType`);
      if (listenerType !== 'PredefinedQuery' && listenerType !== 'CustomQuery')
        throw new Error(`${path}.listenerType: unsupported tag listener ${listenerType}`);
      const predefined = requireString(action.predefinedQuery, `${path}.predefinedQuery`);
      const custom = parseTagQuerySource(action.customQuery, `${path}.customQuery`);
      return {
        family: 'tagQueryListener',
        action: {
          kind: 'tagQueryListener',
          query: listenerType === 'PredefinedQuery' ? { predefined } : { custom },
          executeOnMatch: requireBoolean(action.executeOnMatch, `${path}.executeOnMatch`),
          sequence: parseKnownNativeActionSequenceSource(
            action.executeAction,
            `${path}.executeAction`,
            inheritedBlackboard,
          ),
        },
      };
    }
    case 'VoiceTriggerPauseAction':
    case 'VoiceTriggerResumeAction':
      return {
        family: 'presentation',
        action: parseVoicePlaybackActionSource(action, path, name === 'VoiceTriggerResumeAction'),
      };
    case 'ChangeOriginSkillToEventContextSkill':
      requireActionRecord(action, ['m_info'], path);
      requireString(action.m_info, `${path}.m_info`);
      return {
        family: 'actionEnvironmentSkill',
        action: { kind: 'changeOriginSkillToEventContextSkill' },
      };
    case 'ModifyCollectedBuffBbValue':
    case 'SaveCollectedBuffBbValue':
      return {
        family: 'collectedBuffBlackboard',
        action: parseCollectedBuffBlackboardAction(
          action,
          path,
          name === 'SaveCollectedBuffBbValue',
          inheritedBlackboard,
        ),
      };
    case 'TerminateAddingBuff':
      requireActionRecord(action, [], path);
      return { family: 'buffApplicationTermination', action: { kind: 'terminateAddingBuff' } };
    case 'SetHpFloor': {
      requireActionRecord(
        action,
        [
          'useRatio',
          'floorValue',
          'floorRatio',
          ...('actionAfterSet' in action ? ['actionAfterSet'] : []),
        ],
        path,
      );
      return {
        family: 'healthFloor',
        action: {
          useRatio: requireBoolean(action.useRatio, `${path}.useRatio`),
          floorValue: parseScalarSource(
            action.floorValue,
            `${path}.floorValue`,
            inheritedBlackboard,
          ),
          floorRatio: parseScalarSource(
            action.floorRatio,
            `${path}.floorRatio`,
            inheritedBlackboard,
          ),
          actionAfterSet: parseNativeSequenceSource(
            'actionAfterSet' in action
              ? action.actionAfterSet
              : {
                  actionData: [],
                  onlyExecuteWhenSourceIsMainChar: false,
                  onlyExecuteWhenSourceIsGuard: false,
                },
            `${path}.actionAfterSet`,
            inheritedBlackboard,
            (leaf, leafPath) =>
              parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
          ),
        },
      };
    }
    case 'SaveSquadSlot':
    case 'SaveProfession':
    case 'SaveCharTypeIdToInt':
    case 'SaveCharTypeId':
      return {
        family: 'characterIdentity',
        action: parseCharacterIdentityReadActionSource(
          action,
          path,
          CHARACTER_IDENTITY_READ_KINDS[name],
        ),
      };
    case 'GetNextAliveBySquadSlot':
    case 'SaveCharTypeIdToIntBySquadSlot':
    case 'GetCharBySquadSlot':
      return {
        family: 'characterIdentity',
        action: parseSquadSlotActionSource(
          action,
          path,
          name === 'SaveCharTypeIdToIntBySquadSlot'
            ? 'storeCharacterTypeBySquadSlot'
            : name === 'GetNextAliveBySquadSlot'
              ? 'findNextAliveCharacterBySquadSlot'
              : 'findCharacterBySquadSlot',
        ),
      };
    case 'FindTargetAction':
    case 'ContinuousFindTargetAction':
    case 'MergeTargetAction':
    case 'PickTargetAction':
    case 'ConvertToTargetContext': {
      const targetGroup = parseTargetGroupActionSource(action, path, inheritedBlackboard);
      if (!targetGroup) throw new Error(`${path}: failed to parse target group action ${name}`);
      return { family: 'targetGroup', action: targetGroup };
    }
    case 'SaveTransferredSource': {
      requireActionRecord(action, ['checkSource', 'contextKey'], path);
      return {
        family: 'saveTransferredSource',
        action: {
          source: parseTargetReferenceSource(action.checkSource, `${path}.checkSource`),
          contextKey: requireString(action.contextKey, `${path}.contextKey`),
        },
      };
    }
    case 'TargetPostProcessorAction': {
      const targetGroup = parseTargetGroupActionSource(action, path, inheritedBlackboard);
      if (!targetGroup) throw new Error(`${path}: failed to parse target group action ${name}`);
      return { family: 'targetGroup', action: targetGroup };
    }
    case 'ComboLockAction':
      requireActionRecord(action, ['duration'], path);
      return {
        family: 'comboLock',
        action: {
          kind: 'comboLock',
          duration: parseScalarSource(action.duration, `${path}.duration`, inheritedBlackboard),
        },
      };
    case 'DisableNormalSkillWithUI':
      requireActionRecord(action, ['autoFinishByAction', 'normalSkillSubTypeFilter'], path);
      if (
        action.autoFinishByAction !== true ||
        !['Any', 'Normal'].includes(String(action.normalSkillSubTypeFilter))
      )
        throw new Error(`${path}: unsupported normal-skill restriction lifecycle or subtype`);
      return {
        family: 'disableNormalSkill',
        action: { normalOnly: action.normalSkillSubTypeFilter === 'Normal' },
      };
    case 'RefreshBuffAttrModifierValue':
      requireActionRecord(action, [], path);
      return { family: 'buffModifierRefresh', action: { kind: 'buffModifierRefresh' } };
    case 'EventListenerAction': {
      requireActionRecord(action, ['abilityActionMap'], path);
      const events = requireArray(action.abilityActionMap, `${path}.abilityActionMap`).map(
        (rawEvent, eventIndex) => {
          const eventPath = `${path}.abilityActionMap[${eventIndex}]`;
          const event = requireRecord(rawEvent, eventPath);
          requireExactFields(event, new Set(['abilityEvent', 'actions']), eventPath);
          const abilityEvent =
            typeof event.abilityEvent === 'string'
              ? requireNonEmptyString(event.abilityEvent, `${eventPath}.abilityEvent`)
              : requireInteger(event.abilityEvent, `${eventPath}.abilityEvent`);
          return {
            abilityEvent,
            actions: requireArray(event.actions, `${eventPath}.actions`).map(
              (sequence, sequenceIndex) =>
                parseNativeSequenceSource(
                  sequence,
                  `${eventPath}.actions[${sequenceIndex}]`,
                  inheritedBlackboard,
                  (leaf, leafPath) =>
                    parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
                ),
            ),
          };
        },
      );
      return { family: 'eventListener', action: { kind: 'eventListener', events } };
    }
    case 'AnimEventReceiver': {
      requireActionRecord(action, ['eventId', 'blackboardKey', 'actionOnEvent'], path);
      return {
        family: 'animationEventListener',
        action: {
          kind: 'animationEventListener',
          eventId: requireNonEmptyString(action.eventId, `${path}.eventId`),
          eventParameterBlackboardKey: requireNonEmptyString(
            action.blackboardKey,
            `${path}.blackboardKey`,
          ),
          actionOnEvent: parseNativeSequenceSource(
            action.actionOnEvent,
            `${path}.actionOnEvent`,
            inheritedBlackboard,
            (leaf, leafPath) =>
              parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
          ),
        },
      };
    }
    case 'MoveGaitAction': {
      requireActionRecord(action, ['minGait', 'maxGait'], path);
      return {
        family: 'movementGait',
        action: {
          min: requireNativeEnum(
            action.minGait,
            new Map([
              [0, 'Walk'],
              [1, 'Run'],
              [2, 'Sprint'],
            ] as const),
            `${path}.minGait`,
          ),
          max: requireNativeEnum(
            action.maxGait,
            new Map([
              [0, 'Walk'],
              [1, 'Run'],
              [2, 'Sprint'],
            ] as const),
            `${path}.maxGait`,
          ),
        },
      };
    }
    case 'CreateBuffAction':
    case 'DelayTriggerAction':
      return {
        family: 'buffApplication',
        action: {
          ...parseBuffApplicationActionSource(action, path, inheritedBlackboard),
          ...(name === 'DelayTriggerAction'
            ? { delayedTriggerInputKey: DELAY_TRIGGER_INPUT_KEY }
            : {}),
        },
      };
    case 'CreateBuffAttachingSkill':
      return {
        family: 'buffApplication',
        action: parseBuffApplicationActionSource(
          action,
          path,
          inheritedBlackboard,
          'currentCastSkill',
        ),
      };
    case 'AuraAction':
      return {
        family: 'aura',
        action:
          scope === 'referenceClosure'
            ? parseAuraReferenceActionSource(action, path)
            : action.auraType === 'RangedAura'
              ? parseDirectRangedAuraActionSource(action, path, (sequence, sequencePath) =>
                  parseKnownNativeActionSequenceSource(sequence, sequencePath, inheritedBlackboard),
                )
              : parseGlobalPartyAuraActionSource(action, path, (sequence, sequencePath) =>
                  parseKnownNativeActionSequenceSource(sequence, sequencePath, inheritedBlackboard),
                ),
      };
    case 'SkillAffixAction':
      requireActionRecord(action, [], path);
      return { family: 'skillAffix', action: { kind: 'skillAffix' } };
    case 'FinishCurBuff':
      requireActionRecord(action, [], path);
      return { family: 'buffFinish', action: { kind: 'finishCurrentBuff' } };
    case 'SaveDamageSkillCastId':
      requireActionRecord(action, [], path);
      return { family: 'damageSkillCastRecord', action: { kind: 'saveDamageSkillCastId' } };
    case 'AttackClickListenerAction': {
      requireActionRecord(action, ['onlyWhenOwnerIsMainChar', 'actionOnClick'], path);
      return {
        family: 'presentation',
        action: {
          kind: 'presentationInputListener',
          onlyWhenOwnerIsMainCharacter: requireBoolean(
            action.onlyWhenOwnerIsMainChar,
            `${path}.onlyWhenOwnerIsMainChar`,
          ),
          actionOnClick: parseNativeSequenceSource(
            action.actionOnClick,
            `${path}.actionOnClick`,
            inheritedBlackboard,
            (leaf, leafPath) =>
              parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
          ),
        },
      };
    }
    case 'CameraImpulseAction':
      return {
        family: 'presentation',
        action: parseCameraPresentationActionSource(action, path, 'cameraImpulse'),
      };
    case 'AddCameraControlStateAction':
      return {
        family: 'presentation',
        action: parseCameraPresentationActionSource(action, path, 'cameraControlState'),
      };
    case 'AddDynamicCcsAction':
      return {
        family: 'presentation',
        action: parseCameraPresentationActionSource(action, path, 'dynamicCameraControlState'),
      };
    default: {
      const condition = tryParseConditionActionSource(name, action, path, inheritedBlackboard);
      return condition ? { family: 'condition', action: condition } : null;
    }
  }
}

function isPlainTargetReference(
  target: TargetReferenceSource,
  source: 'Owner' | 'Source',
): boolean {
  return (
    target.targetSource === source &&
    target.targetGroupKey === '' &&
    target.finderType === null &&
    target.validatorTypes.length === 0 &&
    target.postProcessorTypes.length === 0 &&
    target.priorityFilters.length === 0 &&
    target.shuffleTargets.length === 0 &&
    target.distanceValidators.length === 0 &&
    target.finderSpawnedObjectType === null &&
    target.validatorTagQueries.length === 0
  );
}

export function parseKnownNativeActionSequenceSource(
  value: unknown,
  path: string,
  inheritedBlackboard: BlackboardLevelValues,
): NativeSequenceSource<KnownNativeActionLeafSource> {
  return parseNativeSequenceSource(value, path, inheritedBlackboard, (leaf, leafPath) =>
    parseKnownNativeActionLeafSource(leaf, leafPath, inheritedBlackboard),
  );
}

/** 控制子序列和事件响应共用遍历；每个原生调用只枚举一次。 */
export function collectKnownNativeActionNodes(
  sequence: NativeSequenceSource<KnownNativeActionLeafSource>,
): readonly NativeActionNodeSource<KnownNativeActionLeafSource>[] {
  return collectNativeActionNodesWithLeafSequences(sequence, leafActionSequences);
}

/** 用途分析只遍历启用的调用；关闭的控制动作及其全部子序列都不可执行。 */
export function collectEnabledNativeActionNodes(
  sequence: NativeSequenceSource<KnownNativeActionLeafSource>,
): readonly NativeActionNodeSource<KnownNativeActionLeafSource>[] {
  return collectNativeActionNodesWithLeafSequences(sequence, leafActionSequences, true);
}

/** 不穿越事件/延后回调；同步子调用保留当前Owner/Source/InputTarget身份。 */
export function collectImmediateNativeActionNodes(
  sequence: NativeSequenceSource<KnownNativeActionLeafSource>,
): readonly NativeActionNodeSource<KnownNativeActionLeafSource>[] {
  return collectNativeActionNodesWithLeafSequences(sequence, leaf =>
    leaf.family === 'healthFloor' ? [leaf.action.actionAfterSet] : [],
  );
}

function leafActionSequences(leaf: KnownNativeActionLeafSource) {
  switch (leaf.family) {
    case 'healthFloor':
      return [leaf.action.actionAfterSet];
    case 'tagQueryListener':
      return [leaf.action.sequence];
    case 'eventListener':
      return leaf.action.events.flatMap(event => event.actions);
    case 'animationEventListener':
      return [leaf.action.actionOnEvent];
    case 'comboQte':
      return [leaf.action.triggeredAction];
    case 'presentation':
      return leaf.action.kind === 'playAnimation' && leaf.action.onEnd ? [leaf.action.onEnd] : [];
    default:
      return [];
  }
}
