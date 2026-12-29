<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton, EaDialog, EaDialogActions } from '@/design-system';
import type { OperatorBuildPreset } from '../../../application/editor/operatorBuildPreset';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import { getOperatorGameName } from '../../gameText';
import type {
  GameDataBrowser,
  GameDataRepository,
} from '../../../core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../../core/project/schema';
import { resolveScenarioMarkerTrack } from '../../../core/project/scenarioMarkers';
import { initialChoice, resolveMember, reviewMember, type MemberChoice } from './teamBuild';
import { createReviewCatalog } from './reviewCatalog';
import { entries, artworkUrl, keys } from 'virtual:team-screenshot-catalog';
import { recognizeTeam, type CardReading } from './recognizeTeam';
import MemberReview from './MemberReview.vue';

const props = defineProps<{
  scenario: ScenarioDocument;
  data: GameDataRepository & GameDataBrowser;
  prepare: (tracks: readonly NonNullable<ReturnType<typeof reviewMember>>[]) => Promise<void>;
  apply: (builds: readonly (OperatorBuildPreset['build'] | null)[]) => boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useI18n();
const { scenarioReadOnly } = useTimelineEditorAccess();
const catalog = computed(() => createReviewCatalog(entries, props.data));
const unavailable = ref(false);
const applying = ref(false);
const fileInput = ref<HTMLInputElement>();
const readings = shallowRef<CardReading[]>([]);
const members = ref<MemberChoice[]>([]);
const active = ref(0);
const busy = ref(false),
  error = ref('');
let controller: AbortController | undefined;
function close() {
  controller?.abort();
  emit('close');
}
onBeforeUnmount(() => controller?.abort());
async function read(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  if (!file || applying.value) return;
  input.value = '';
  controller?.abort();
  const job = new AbortController();
  controller = job;
  readings.value = [];
  members.value = [];
  active.value = 0;
  busy.value = true;
  unavailable.value = false;
  error.value = '';
  try {
    const result = await recognizeTeam(file, catalog.value, { keys, artworkUrl }, job.signal);
    job.signal.throwIfAborted();
    if (!result.rows.length) {
      error.value = t('teamScan.badLayout');
      return;
    }
    unavailable.value = result.unavailable;
    members.value = result.rows.map((r, i) =>
      initialChoice(r, props.scenario.tracks[i] ?? null, catalog.value),
    );
    readings.value = result.rows;
  } catch {
    if (!job.signal.aborted) error.value = t('teamScan.readError');
  } finally {
    if (controller === job) busy.value = false;
  }
}
const builds = computed(() => members.value.map(m => reviewMember(m, catalog.value)));
const pending = computed(() => builds.value.filter(build => build === null).length);
const changes = computed(() =>
  members.value.flatMap((m, i) => {
    const tr = props.scenario.tracks[i];
    if (!m.operator || m.operator === tr?.operator?.operatorSlug) return [];
    const consumables = props.scenario.markers.filter(
      marker =>
        marker.kind === 'consumableUse' &&
        resolveScenarioMarkerTrack(props.scenario.tracks, marker.owner) === i,
    ).length;
    if (!tr?.operator)
      return consumables ? [t('teamScan.clearConsumables', { n: i + 1, consumables })] : [];
    const casts = new Set(tr.skillCasts.map(c => c.id));
    const links = props.scenario.connections.filter(
      c => casts.has(c.from.skillCastId) || casts.has(c.to.skillCastId),
    ).length;
    return [
      t('teamScan.replace', {
        n: i + 1,
        name: name(tr.operator.operatorSlug),
        casts: casts.size,
        links,
        consumables,
      }),
    ];
  }),
);
function name(slug: string | null) {
  const op = slug ? catalog.value.getOperator(slug) : null;
  return (
    op?.displayName ??
    (op ? getOperatorGameName(op.assetSlug ?? op.slug, locale.value) : t('teamScan.choose'))
  );
}
async function applyTeam() {
  const tracks = builds.value;
  const job = controller;
  const target = props.scenario;
  if (
    !job ||
    job.signal.aborted ||
    applying.value ||
    busy.value ||
    tracks.length !== 4 ||
    !tracks.every(m => m !== null) ||
    scenarioReadOnly.value
  )
    return;
  applying.value = true;
  error.value = '';
  try {
    await props.prepare(tracks);
    if (job.signal.aborted || scenarioReadOnly.value || target !== props.scenario) return;
    const full = members.value.map((m, i) =>
      resolveMember(m, target.tracks[i] ?? null, props.data),
    );
    if (props.apply(full)) close();
  } catch (e) {
    if (!job.signal.aborted)
      error.value = t('teamScan.applyError', {
        message: e instanceof Error ? e.message : String(e),
      });
  } finally {
    applying.value = false;
  }
}
</script>
<template>
  <InputRegionBoundary label="team-screenshot" :active="true" modal>
    <EaDialog
      :model-value="true"
      :title="t('teamScan.title')"
      size="lg"
      scroll-mode="body"
      @close="close"
    >
      <div class="scan-body">
        <p v-if="!readings.length">{{ t('teamScan.instructions') }}</p>
        <p class="privacy">{{ t('teamScan.privacy') }}</p>
        <input
          ref="fileInput"
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          @change="read"
        />
        <EaButton :disabled="applying" @click="fileInput?.click()">{{
          t('teamScan.file')
        }}</EaButton>
        <span v-if="busy" role="status">{{ t('teamScan.scanning') }}</span>
        <p v-if="error && !readings.length" role="alert">{{ error }}</p>
        <template v-if="readings.length">
          <p v-if="unavailable" class="warning" role="status">
            {{ t('teamScan.missingTemplates') }}
          </p>
          <p class="defaults">{{ t('teamScan.defaults') }}</p>
          <nav :aria-label="t('timeline.operatorTab')">
            <EaButton
              v-for="(member, i) in members"
              :key="i"
              :pressed="i === active"
              :variant="i === active ? 'primary' : 'secondary'"
              @click="active = i"
            >
              {{ i + 1 }} · {{ name(member.operator) }}
              <span v-if="!builds[i]">{{ t('teamScan.pending') }}</span></EaButton
            >
          </nav>
          <MemberReview
            :key="active"
            :inert="applying"
            :member="members[active]!"
            :track="scenario.tracks[active] ?? null"
            :reading="readings[active]!"
            :data="catalog"
          />
        </template>
      </div>
      <template #footer>
        <div v-if="error && readings.length" role="alert">{{ error }}</div>
        <div v-if="changes.length" class="impact" role="status">
          <div v-for="line in changes" :key="line">{{ line }}</div>
        </div>
        <EaDialogActions>
          <span v-if="applying" role="status" class="remaining">{{ t('teamScan.preparing') }}</span>
          <span v-else-if="pending" class="remaining">{{
            t('teamScan.remaining', { n: pending })
          }}</span>
          <EaButton @click="close">{{ t('common.cancel') }}</EaButton>
          <EaButton
            variant="primary"
            :disabled="busy || applying || members.length !== 4 || !!pending || scenarioReadOnly"
            @click="applyTeam"
            >{{ t('teamScan.apply') }}</EaButton
          >
        </EaDialogActions>
      </template>
    </EaDialog>
  </InputRegionBoundary>
</template>
<style scoped>
.scan-body p {
  margin: 0 0 var(--ea-space-3);
}
.privacy,
.defaults {
  font-size: var(--el-font-size-small);
}
.scan-body .defaults,
.scan-body .warning {
  margin-top: var(--ea-space-2);
}
.warning {
  color: var(--el-color-warning);
}
.defaults {
  color: var(--el-text-color-regular);
}
.scan-body nav {
  display: flex;
  gap: var(--ea-space-2);
  flex-wrap: wrap;
  align-items: center;
  margin: var(--ea-space-4) 0 var(--ea-space-2);
}
.scan-body nav span {
  font-size: 0.8em;
}
.remaining {
  margin-right: auto;
}
.impact {
  max-height: 15vh;
  overflow: auto;
  margin-bottom: var(--ea-space-2);
  text-align: left;
  color: var(--el-color-warning);
}
[role='alert'] {
  color: var(--el-color-danger);
}
</style>
