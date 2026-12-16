<script setup lang="ts">
import { getRarityColor } from '../../appearance/loadout';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { EaTooltip, EaMinusIcon, EaPlusIcon } from '@/design-system';
import BuildProgressionHeader from './BuildProgressionHeader.vue';
import { EaButton, EaDialogActions } from '../../../design-system/index';
import { computed } from 'vue';
import type { Modifier } from '@popperjs/core/index.d.ts';
import BuildDialogSurface from './BuildDialogSurface.vue';
import OperatorAvatar from '../../components/OperatorAvatar.vue';
import { useI18n } from 'vue-i18n';
import './armoryDialog.css';
import {
  getGameAttributeName,
  getGameClassName,
  getGameElementName,
  getGameWeaponTypeName,
  getOperatorGameName,
  getOperatorPotentialDescription,
  getOperatorPotentialName,
  getOperatorTalentDescription,
  getOperatorTalentName,
  getOperatorUiLabel,
} from '../../gameText';
import { formatOperatorSkillLevel } from '../../progression';
import { operatorProgression, type BuildLevel } from '../../../core/game-data/buildProgression';
import { GameRichTextRenderer } from '../../presentation';
import OperatorSkillTooltip from './OperatorSkillTooltip.vue';

import {
  DEFAULT_TRUST_ATTRIBUTE_BONUS,
  PLAYER_SKILL_INPUTS,
  type SkillLevelSource,
} from '../../../core/game-data/operatorDefinition';
import { skillTypeLabelKey } from '../../skillTypeLabelKey';
import type { OperatorInstanceChanges } from '../../../application/editor/trackCommands';
import type { OperatorInstanceViewModel } from './loadoutBuildViewModel';
import {
  projectMaxOperatorChanges,
  projectOperatorProgressionChange,
} from './loadoutBuildProgression';
import {
  DEFAULT_GAME_ICON_PATH,
  getAttributeIconPath,
  getOperatorAvatarPath,
  getOperatorTalentIconPath,
} from '../../gameAssetPaths';
import { elementColors } from '../../gameColors';
import type { OperatorPanelAttributes } from '../../../core/compiler/resolveOperatorPanel';
import { operatorSkillPresentation } from './operatorFormPresentation';

const { scenarioReadOnly } = useTimelineEditorAccess();

// 优先向上展开，触及视口顶部后整体下移；整屏仍放不下时才滚动。
const skillTooltipHeight: Modifier<'skillTooltipHeight', Record<string, never>> = {
  name: 'skillTooltipHeight',
  enabled: true,
  phase: 'beforeRead',
  fn: ({ state }) => {
    const viewport = window.visualViewport;
    // 上下各留 12px，另外扣除弹层的两条 1px 边框。
    const height = Math.max(0, (viewport?.height ?? window.innerHeight) - 26);
    state.elements.popper.style.setProperty('--skill-tooltip-max-height', `${height}px`);
    state.styles.popper = Object.assign(state.styles.popper ?? {}, {
      '--skill-tooltip-max-height': `${height}px`,
    });
    // 高度约束改变后，本轮定位必须使用约束后的尺寸。
    state.rects.popper.height = state.elements.popper.offsetHeight;
  },
  effect: ({ state, instance }) => {
    // Ctrl 展开和形态切换会改变内容尺寸，必须重新计算定位。
    const observer = new ResizeObserver(() => void instance.update());
    observer.observe(state.elements.popper);
    const viewport = window.visualViewport;
    const update = () => void instance.update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  },
};
const skillTooltipPopperOptions = {
  modifiers: [
    skillTooltipHeight,
    { name: 'flip', enabled: false },
    { name: 'preventOverflow', options: { padding: 12, altAxis: true, tether: false } },
  ],
};
const SKILL_ORDER = PLAYER_SKILL_INPUTS;

const props = defineProps<{
  embedded?: boolean;
  operator: OperatorInstanceViewModel;
  buildAttributes?: OperatorPanelAttributes | null;
}>();

const emit = defineEmits<{
  close: [];
  change: [changes: OperatorInstanceChanges];
}>();

const { t, locale } = useI18n({ useScope: 'global' });
const definition = computed(() => props.operator.definition);
const assetSlug = computed(() => definition.value.assetSlug ?? props.operator.operatorSlug);
const trust = computed(() => definition.value.trustAttributeBonus ?? DEFAULT_TRUST_ATTRIBUTE_BONUS);
const elementColor = computed(() => elementColors[definition.value.element] ?? '#888');
const potentialColor = computed(() => getRarityColor(definition.value.rarity, 'potential'));
const progression = computed(() =>
  operatorProgression(props.operator.level, props.operator.promoted),
);

const potentialCount = computed(() =>
  (definition.value.potentials ?? []).reduce((sum, potential) => sum + potential.levels, 0),
);
const availableSkillSources = computed(() => {
  const sources = new Set(
    definition.value.skills.flatMap(skill =>
      skill.levelSource === undefined ? [] : [skill.levelSource],
    ),
  );
  return SKILL_ORDER.filter(source => sources.has(source));
});
const skillView = computed(() =>
  operatorSkillPresentation(definition.value, props.buildAttributes),
);
const trustAttributeKeys = computed(() => {
  return [
    ...new Set(
      trust.value.attributes.map(attribute => {
        if (attribute === 'main') return definition.value.mainAttribute;
        if (attribute === 'secondary') return definition.value.secondaryAttribute;
        return attribute;
      }),
    ),
  ];
});
const trustAttributeLabel = computed(() =>
  trustAttributeKeys.value
    .map(attribute => getGameAttributeName(attribute, locale.value))
    .join(String(locale.value).startsWith('zh') ? '、' : ' / '),
);

function changeProgression(level: BuildLevel, promoted: boolean) {
  emit('change', projectOperatorProgressionChange(props.operator, level, promoted));
}

function skillBorderColor(source: SkillLevelSource): string {
  // 总览按技能组首个基础技能取色，不随形态或当前养成等级变化。
  const binding = skillView.value.bindings.find(
    ({ skill, origin }) => origin === 'base' && skill.levelSource === source,
  );
  return binding ? elementColors[binding.skill.element ?? 'physical']! : '#888';
}

function setSkillLevel(source: SkillLevelSource, level: number): void {
  const operator = props.operator;
  emit('change', { skillLevels: { ...operator.skillLevels, [source]: level } });
}

function togglePotential(level: number): void {
  const operator = props.operator;
  emit('change', { potential: operator.potential === level ? level - 1 : level });
}

function setTrustLevel(level: number): void {
  const operator = props.operator;
  emit('change', { trustLevel: operator.trustLevel === level ? level - 1 : level });
}

function trustDescription(level: number): string {
  const bonus = trust.value.values[level - 1] ?? 0;
  return trustAttributeLabel.value ? `+${bonus} ${trustAttributeLabel.value}` : `+${bonus}`;
}

function setTalentState(index: number, level: number): void {
  const operator = props.operator;
  const key = String(index);
  const current = operator.talentStates[key] ?? 0;
  emit('change', {
    talentStates: { ...operator.talentStates, [key]: current === level ? level - 1 : level },
  });
}

function talentFlatIndex(groupIndex: number): number {
  return (definition.value.talents ?? [])
    .slice(0, groupIndex)
    .reduce((sum, talent) => sum + talent.levels, 0);
}

function talentName(groupIndex: number): string {
  return getOperatorTalentName(assetSlug.value, talentFlatIndex(groupIndex), 0, locale.value);
}

function talentDescription(groupIndex: number, level: number): string {
  return (
    getOperatorTalentDescription(
      assetSlug.value,
      talentFlatIndex(groupIndex),
      level - 1,
      locale.value,
    ) ?? ''
  );
}

function potentialName(level: number): string {
  return getOperatorPotentialName(assetSlug.value, level - 1, locale.value);
}

function potentialDescription(level: number): string {
  return getOperatorPotentialDescription(assetSlug.value, level - 1, locale.value) ?? '';
}

function promotionLabel(): string {
  const operator = props.operator;
  if (!progression.value.canAdvance) {
    return getOperatorUiLabel(
      operator.level >= 90 ? 'fullyPromoted' : 'promotionUnavailable',
      locale.value,
    );
  }
  return getOperatorUiLabel(operator.promoted ? 'promoted' : 'promote', locale.value);
}
</script>

<template>
  <BuildDialogSurface
    :embedded="embedded"
    width="760px"
    panel-class="armory-dialog next-armory-dialog operator-build-dialog"
    @close="emit('close')"
  >
    <div class="layout armory-build-layout">
      <BuildProgressionHeader
        :name="operator.definition.displayName ?? getOperatorGameName(assetSlug, locale)"
        :rarity="definition.rarity"
        :level="operator.level"
        :advanced="operator.promoted"
        :advance-label="promotionLabel()"
        @change="changeProgression"
      >
        <template #portrait
          ><OperatorAvatar :src="getOperatorAvatarPath(assetSlug)" class="portrait"
        /></template>
        <template #tags
          ><span class="tag" :style="{ color: elementColor, borderColor: elementColor }">{{
            getGameElementName(definition.element, locale)
          }}</span>
          <span class="tag">{{ getGameClassName(definition.role, locale) }}</span>
          <span class="tag">{{
            getGameWeaponTypeName(definition.weaponType, locale)
          }}</span></template
        >
        <template v-if="potentialCount > 0" #potential>
          <EaTooltip
            v-for="level in potentialCount"
            :key="level"
            effect="dark"
            placement="top"
            :show-after="120"
            popper-class="operator-edit-tooltip-popper"
          >
            <template #content>
              <div class="operator-edit-tooltip">
                <div class="operator-edit-tooltip-title">{{ potentialName(level) }}</div>
                <GameRichTextRenderer
                  v-if="potentialDescription(level)"
                  class="operator-edit-tooltip-desc"
                  :text="potentialDescription(level)"
                  :locale="locale"
                />
              </div>
            </template>
            <EaButton
              type="button"
              class="diamond"
              :style="operator.potential >= level ? { background: potentialColor } : {}"
              :disabled="scenarioReadOnly"
              @click="togglePotential(level)"
              :pressed="operator.potential >= level"
          /></EaTooltip>
        </template>
      </BuildProgressionHeader>

      <div class="section operator-skills-section">
        <div class="section-title">{{ t('armory.common.skills') }}</div>
        <div class="skills-row">
          <div v-for="source in availableSkillSources" :key="source" class="operator-skill-card">
            <EaTooltip
              placement="top"
              effect="dark"
              :show-after="120"
              :enterable="true"
              :popper-options="skillTooltipPopperOptions"
              popper-class="operator-edit-tooltip-popper"
            >
              <template #content>
                <OperatorSkillTooltip
                  :operator="definition"
                  :operator-slug="assetSlug"
                  :skill-key="source"
                  :skill-level="operator.skillLevels[source] ?? 1"
                  :skill-type-name="t(skillTypeLabelKey(source))"
                  :active-form-key="skillView.formKey"
                  :talent-states="operator.talentStates"
                />
              </template>
              <div class="skill-icon-frame" :style="{ borderColor: skillBorderColor(source) }">
                <img
                  :src="skillView.icon(source) ?? DEFAULT_GAME_ICON_PATH"
                  alt=""
                  class="skill-icon"
                />
              </div>
            </EaTooltip>
            <div class="skill-name">{{ t(skillTypeLabelKey(source)) }}</div>
            <div class="skill-controls">
              <EaButton
                size="sm"
                type="button"
                :disabled="scenarioReadOnly || (operator.skillLevels[source] ?? 1) <= 1"
                icon-only
                :title="t('common.decrease')"
                :aria-label="t('common.decrease')"
                @click="setSkillLevel(source, (operator.skillLevels[source] ?? 1) - 1)"
              >
                <EaMinusIcon />
              </EaButton>
              <span class="skill-rank">{{
                formatOperatorSkillLevel(operator.skillLevels[source] ?? 1)
              }}</span>
              <EaButton
                size="sm"
                type="button"
                :disabled="
                  scenarioReadOnly || (operator.skillLevels[source] ?? 1) >= progression.maxSkill
                "
                icon-only
                :title="t('common.increase')"
                :aria-label="t('common.increase')"
                @click="setSkillLevel(source, (operator.skillLevels[source] ?? 1) + 1)"
              >
                <EaPlusIcon />
              </EaButton>
            </div>
          </div>
        </div>
      </div>

      <div class="section operator-talents-section">
        <div class="section-title">{{ t('armory.common.talents') }}</div>
        <div class="talent-row">
          <div class="talent-info">
            <span class="talent-name">{{ t('armory.common.trust') }}</span>
            <span v-if="trustAttributeLabel" class="talent-sub">{{ trustAttributeLabel }}</span>
          </div>
          <div class="talent-nodes">
            <template v-for="level in 4" :key="level">
              <div
                v-if="level > 1"
                class="talent-chain"
                :class="{ active: operator.trustLevel >= level }"
              />
              <EaTooltip
                effect="dark"
                placement="top"
                :show-after="120"
                popper-class="operator-edit-tooltip-popper"
              >
                <template #content>
                  <div class="operator-edit-tooltip">
                    <div class="operator-edit-tooltip-desc">{{ trustDescription(level) }}</div>
                  </div>
                </template>
                <span class="talent-node-tooltip-anchor">
                  <EaButton
                    type="button"
                    class="talent-node"
                    :class="{
                      disabled: level > progression.maxTrust,
                      'is-multi-attr': trustAttributeKeys.length > 1,
                    }"
                    :style="operator.trustLevel >= level ? { borderColor: elementColor } : {}"
                    :disabled="scenarioReadOnly || level > progression.maxTrust"
                    @click="setTrustLevel(level)"
                    :pressed="operator.trustLevel >= level"
                  >
                    <img
                      v-for="attribute in trustAttributeKeys"
                      :key="attribute"
                      :src="getAttributeIconPath(attribute)"
                      alt=""
                      class="talent-icon"
                    />
                  </EaButton>
                </span>
              </EaTooltip>
            </template>
          </div>
        </div>

        <div
          v-for="(talent, groupIndex) in definition.talents"
          :key="groupIndex"
          class="talent-row"
        >
          <div class="talent-info">
            <span class="talent-name">{{ talentName(groupIndex) }}</span>
          </div>
          <div class="talent-nodes">
            <template v-for="level in talent.levels" :key="level">
              <div
                v-if="level > 1"
                class="talent-chain"
                :class="{ active: (operator.talentStates[String(groupIndex)] ?? 0) >= level }"
              />
              <EaTooltip
                effect="dark"
                placement="top"
                :show-after="120"
                :disabled="!talentDescription(groupIndex, level)"
                popper-class="operator-edit-tooltip-popper"
              >
                <template #content>
                  <div class="operator-edit-tooltip">
                    <GameRichTextRenderer
                      class="operator-edit-tooltip-desc"
                      :text="talentDescription(groupIndex, level)"
                      :locale="locale"
                    />
                  </div>
                </template>
                <span class="talent-node-tooltip-anchor">
                  <EaButton
                    type="button"
                    class="talent-node"
                    :style="
                      (operator.talentStates[String(groupIndex)] ?? 0) >= level
                        ? { borderColor: elementColor }
                        : {}
                    "
                    :disabled="scenarioReadOnly"
                    @click="setTalentState(groupIndex, level)"
                    :pressed="(operator.talentStates[String(groupIndex)] ?? 0) >= level"
                  >
                    <img
                      :src="getOperatorTalentIconPath(assetSlug, groupIndex + 1)"
                      alt=""
                      class="talent-icon"
                    />
                  </EaButton>
                </span>
              </EaTooltip>
            </template>
          </div>
        </div>
      </div>
    </div>
    <template #footer>
      <EaDialogActions>
        <EaButton
          variant="primary"
          size="sm"
          type="button"
          :disabled="scenarioReadOnly"
          @click="emit('change', projectMaxOperatorChanges(operator))"
        >
          {{ t('common.max') }}
        </EaButton>
      </EaDialogActions>
    </template>
  </BuildDialogSurface>
</template>

<style scoped>
.layout {
  --portrait-size: 160px;
}
.layout :deep(.portrait-frame) {
  border-radius: 8px;
}
.skill-controls,
.talent-nodes {
  display: flex;
  align-items: center;
}
.talent-sub {
  color: var(--ea-dialog-hint, #888);
  font-size: 11px;
}
.section {
  border-radius: 6px;
}
.skills-row {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 16px;
}
.operator-skill-card {
  display: flex;
  min-width: 120px;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.skill-icon-frame {
  display: flex;
  width: 64px;
  height: 64px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 2px solid var(--ea-border-strong, #555);
  border-radius: 50%;
  background: var(--ea-fill-muted, #222228);
  cursor: pointer;
}
.skill-icon {
  width: 48px;
  height: 48px;
  object-fit: contain;
}
.skill-name {
  display: flex;
  min-height: 2.6em;
  align-items: center;
  color: var(--ea-fg-secondary, #ccc);
  font-size: 12px;
  text-align: center;
}
.skill-controls {
  gap: 6px;
}
.skill-rank {
  min-width: 28px;
  color: var(--ea-fg, #f0f0f0);
  font-family: 'Roboto Mono', monospace;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
}
.talent-row {
  display: flex;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid var(--ea-border-soft, rgba(255, 255, 255, 0.04));
}
.talent-row:last-child {
  border-bottom: none;
}
.talent-info {
  display: flex;
  min-width: 0;
  flex-direction: column;
}
.talent-name {
  color: var(--ea-fg, #e0e0e0);
  font-size: 13px;
  font-weight: 600;
}
.talent-nodes {
  margin-left: auto;
  flex-shrink: 0;
}
.talent-chain {
  width: 24px;
  height: 2px;
  background: var(--ea-border, #444);
}
.talent-chain.active {
  background: var(--ea-border-strong, #777);
}
.talent-node {
  display: flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
  border: 2px solid var(--ea-border-strong, #555);
  border-radius: 50%;
  background: var(--ea-panel-elevated, #2a2a2e);
  cursor: pointer;
}
.talent-node[aria-pressed='true'] {
  background: var(--ea-panel-elevated, #2a2a2e);
  box-shadow: none;
}
.talent-node:not([aria-pressed='true']) {
  opacity: 0.35;
  filter: grayscale(1);
}
.talent-node.disabled {
  cursor: not-allowed;
  opacity: 0.2;
}
.talent-icon {
  width: 28px;
  height: 28px;
  object-fit: contain;
}
.talent-node.is-multi-attr {
  gap: 1px;
  padding: 0 3px;
}
.talent-node.is-multi-attr .talent-icon {
  width: 16px;
  height: 16px;
}
.talent-node-tooltip-anchor {
  display: inline-flex;
  flex-shrink: 0;
}
:global(.operator-edit-tooltip-popper) {
  max-width: min(440px, calc(100vw - 48px));
}
:global(.operator-edit-tooltip-popper.el-popper.is-dark) {
  padding: 0 !important;
}
:global(html[data-theme='light'] .operator-edit-tooltip) {
  --ea-operator-tip-fg: var(--ea-fg);
  --ea-operator-tip-title: var(--ea-dialog-title);
  --ea-operator-tip-body: var(--ea-dialog-body);
}
:global(.operator-edit-tooltip) {
  box-sizing: border-box;
  min-width: 200px;
  max-width: 320px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px 10px;
  color: var(--ea-operator-tip-fg, #f1f1f1);
}
:global(.operator-edit-tooltip-title) {
  color: var(--ea-operator-tip-title, #fff);
  font-size: 13px;
  font-weight: 800;
  line-height: 1.25;
}
:global(.operator-edit-tooltip-desc) {
  color: var(--ea-operator-tip-body, rgba(255, 255, 255, 0.82));
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  white-space: pre-wrap;
}

@media (max-width: 768px) {
  .layout {
    --portrait-size: 92px;
  }
  .talent-nodes {
    overflow-x: auto;
  }
  .skills-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 8px;
  }

  .operator-skill-card {
    min-width: 0;
  }

  .talent-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }

  .talent-nodes {
    max-width: 100%;
    margin-left: 0;
  }
}
@media (hover: hover) and (pointer: fine) {
  .talent-node[aria-pressed='true']:hover:not(:disabled) {
    background: var(--ea-panel-elevated, #2a2a2e);
    box-shadow: none;
  }
}
</style>
