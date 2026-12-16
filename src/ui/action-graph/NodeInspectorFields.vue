<script setup lang="ts">
import ImageReferenceField from '../field-editor/ImageReferenceField.vue';
import { spawnDefinitionResources } from '../field-editor/spawnDefinitionSchema';
import { graphSequenceBoundaries } from '../field-editor/graphSequenceContainerSchema';
import type { ActionGraphDefinition } from '../../../packages/game-data-contract/src/actionGraph';
import { globalBuffDraftContext } from '../../application/editor/globalBuffFieldContext';
import TimeScaleCurveField from '../field-editor/TimeScaleCurveField.vue';
import { useTimeScaleCurveCatalog } from '../field-editor/timeScaleCurveCatalog';
import { assertTimeScaleCurveSelection } from '../field-editor/timeScaleCurveValue';
import StructuredValueField from '../field-editor/StructuredValueField.vue';
import { validateStructuredValue, sameStructuredValue } from '../field-editor/structuredValue';
import StringCollectionField from '../field-editor/StringCollectionField.vue';
import GameplayTagField from '../field-editor/GameplayTagField.vue';
import { stringCollectionDescriptor } from '../field-editor/stringCollectionSchema';
import { validStringCollection, validCollectionEntry } from '../field-editor/stringCollection';
import { canSelectReference } from '@/application/editor/referenceResolver';
import { computed, provide, ref, shallowRef, watch } from 'vue';
import type { BlackboardFieldContext } from '@/application/editor/blackboardFieldContext';
import {
  blackboardContextForField,
  blackboardRequestForField,
  resolveBlackboardKey,
  unknownBlackboardContext,
} from '@/application/editor/blackboardFieldContext';
import { blackboardFieldContextKey } from '../field-editor/blackboardFieldContext';
import BlackboardKeyField from '../field-editor/BlackboardKeyField.vue';
import ConditionListField from '../field-editor/ConditionListField.vue';
import BlackboardMappingField from '../field-editor/BlackboardMappingField.vue';
import { resolveBlackboardMapping, validMappingDraft } from '../field-editor/blackboardMapping';
import StringOperandField from '../field-editor/StringOperandField.vue';
import { validStringOperandDraft, isStringNodeReference } from '../field-editor/stringOperandDraft';
import { useI18n } from 'vue-i18n';
import {
  EaButton,
  EaCheckbox,
  EaInput,
  EaSelect,
  EaTextarea,
  type EaSelectValue,
} from '@/design-system';
import EditorHelp from '../editor/EditorHelp.vue';
import EditorFieldLabel from '../editor/EditorFieldLabel.vue';
import ReferenceField from '../field-editor/ReferenceField.vue';
import { resolveFieldEditor } from '../field-editor/fieldEditorDispatch';
import type { ReferenceChoices } from '../definition-editor/fieldInputConfig';
import NodeLevelValues from './NodeLevelValues.vue';
import type { NodeFieldSchema } from './nodeSchema';
import { fieldName, fieldHelp, optionName } from './editorNodeText';
import {
  containsActionGraph,
  containsGraphReference,
  formatNodeField,
  parseNodeField,
  readNodeField,
  writeNodeField,
} from './nodeFieldValues';

const props = defineProps<{
  value: unknown;
  graph?: ActionGraphDefinition;
  readonly?: boolean;
  blackboardContext?: BlackboardFieldContext;
  kind: string;
  fields: readonly NodeFieldSchema[];
  choices?: Readonly<Record<string, readonly string[]>>;
  referenceChoices?: ReferenceChoices;
  applyValue: (value: unknown) => boolean;
}>();
provide(
  blackboardFieldContextKey,
  computed(() => props.blackboardContext ?? unknownBlackboardContext()),
);
const emit = defineEmits<{ pending: [value: boolean] }>();
const { t } = useI18n();
const curveCatalog = useTimeScaleCurveCatalog();
const inputs = ref<Record<string, string>>({});
const typedDrafts = shallowRef<Record<string, unknown>>({});
const hasTypedDrafts = computed(() => Object.keys(typedDrafts.value).length > 0);
function describeField(field: NodeFieldSchema) {
  const editor = resolveFieldEditor(field, { nodeKind: props.kind });
  const original = readNodeField(props.value, field.path);
  const key = field.path.join('.');
  const label = fieldName(field.path, props.kind);
  const help = fieldHelp(field.path, props.kind) || field.description;
  const staged = editor.control === 'structuredValue' || editor.control === 'timeScaleCurve';
  const committed = staged ? '' : formatNodeField(original, field);
  return { field, key, label, help, editor, staged, committed, original };
}
type FieldRow = ReturnType<typeof describeField>;
const rows = computed(() => props.fields.map(describeField));

function displayedValue(field: NodeFieldSchema) {
  const key = field.path.join('.');
  return Object.hasOwn(typedDrafts.value, key)
    ? typedDrafts.value[key]
    : readNodeField(props.value, field.path);
}
function stageStructured(field: NodeFieldSchema, value: unknown) {
  if (props.readonly) return;
  const key = field.path.join('.');
  const drafts = { ...typedDrafts.value };
  if (sameStructuredValue(value, readNodeField(props.value, field.path))) delete drafts[key];
  else drafts[key] = value;
  typedDrafts.value = drafts;
  pending.value =
    hasTypedDrafts.value ||
    rows.value.some(({ key, committed }) => inputs.value[key] !== committed);
  emit('pending', pending.value);
}
function applyImmediate() {
  if (!hasTypedDrafts.value) apply();
}
const pending = ref(false);
const resetSerial = ref(0);
const error = ref('');
function collectionChoices(field: NodeFieldSchema) {
  const descriptor = stringCollectionDescriptor(field);
  if (
    descriptor?.referenceKind === 'abilityEntity' &&
    props.kind === 'findOwnerSpawnedAbilityEntities' &&
    readNodeField(props.value, ['parameters', 'owner', 'kind']) === 'context'
  )
    return undefined;
  return props.referenceChoices;
}
function levelText(field: NodeFieldSchema): string {
  const value = structuredValue(field);
  return value &&
    typeof value === 'object' &&
    'kind' in value &&
    value.kind === 'constant' &&
    'value' in value
    ? JSON.stringify(value.value)
    : (inputs.value[field.path.join('.')] ?? '');
}
function structuredValue(field: NodeFieldSchema): unknown {
  const text = inputs.value[field.path.join('.')] ?? '';
  try {
    return text ? parseNodeField(text, field) : undefined;
  } catch {
    return readNodeField(props.value, field.path);
  }
}
function blackboardRequest(field: NodeFieldSchema) {
  const request = blackboardRequestForField(props.kind, field.path, field.valueSchema);
  const fallbackText = inputs.value.fallback ?? '';
  return request &&
    props.kind === 'blackboard' &&
    fallbackText.trim() !== '' &&
    Number.isFinite(Number(fallbackText))
    ? { ...request, fallback: Number(fallbackText) }
    : request;
}
function fieldContext(field: NodeFieldSchema) {
  return blackboardContextForField(
    props.blackboardContext ?? unknownBlackboardContext(),
    props.kind,
    field.path,
  );
}
function discardStructured(field: NodeFieldSchema) {
  const { key, committed, original } = describeField(field);
  inputs.value[key] = committed;
  stageStructured(field, original);
  error.value = '';
}
function changeStructured(field: NodeFieldSchema, value: unknown) {
  if (hasTypedDrafts.value) return stageStructured(field, value);
  change(field.path.join('.'), formatNodeField(value, field));
  applyImmediate();
}
const controls = computed(() =>
  rows.value.map(row => {
    const { field, key, label, staged } = row;
    const structured = {
      key: `${key}:${resetSerial.value}`,
      value: displayedValue(field),
      label,
      editable: !props.readonly,
      onChange: (next: unknown) => (staged ? stageStructured : changeStructured)(field, next),
      onDiscard: () => discardStructured(field),
    };
    return { ...row, request: blackboardRequest(field), structured };
  }),
);
function reset() {
  resetSerial.value++;
  typedDrafts.value = {};
  inputs.value = Object.fromEntries(rows.value.map(({ key, committed }) => [key, committed]));
  pending.value = false;
  error.value = '';
  emit('pending', false);
}
watch(
  [
    () => props.value,
    () => props.readonly,
    () => props.kind,
    () => props.fields.map(field => field.path.join('.')).join('|'),
  ],
  reset,
  { immediate: true },
);
function change(key: string, value: string) {
  if (props.readonly) return;
  inputs.value[key] = value;
  pending.value = true;
  emit('pending', true);
}
function selectValue(key: string, value: EaSelectValue | EaSelectValue[]) {
  if (typeof value !== 'string') return;
  change(key, value);
  applyImmediate();
}
function selectedOptions(field: NodeFieldSchema): unknown[] {
  const text = inputs.value[field.path.join('.')];
  return text ? JSON.parse(text) : [];
}
function toggleOption(field: NodeFieldSchema, option: string | number | boolean, checked: boolean) {
  const values = selectedOptions(field).filter(value => value !== option);
  if (checked) values.push(option);
  change(field.path.join('.'), JSON.stringify(values));
  applyImmediate();
}
// 预览与提交使用同一份候选值。结构化字段的引用需要在所有同级修改合并后校验。
const proposal = computed(() => {
  let value = props.value;
  const edits: { row: FieldRow; parsed: unknown; typed: boolean }[] = [];
  try {
    for (const row of rows.value) {
      const { field, key, committed, label, staged } = row;
      const typed = Object.hasOwn(typedDrafts.value, key);
      const text = inputs.value[key] ?? '';
      if (!typed && (staged || text === committed)) continue;
      const parsed = typed ? typedDrafts.value[key] : parseNodeField(text, field, label);
      value = writeNodeField(value, field.path, parsed);
      edits.push({ row, parsed, typed });
    }
    return { value, edits };
  } catch (cause) {
    return { error: cause };
  }
});

function validateEdit(
  { field, original, editor }: FieldRow,
  parsed: unknown,
  typed: boolean,
  value: unknown,
) {
  const { control, referenceKind } = editor;
  const { valueSchema, path } = field;
  const structured = typed && control === 'structuredValue';
  if (structured) {
    validateStructuredValue(valueSchema, original, parsed, {
      actionValue: value,
      globalBuff: globalBuffDraftContext(value),
      graph: props.graph,
      choices: collectionChoices(field),
      blackboard: fieldContext(field),
      kind: props.kind,
      path,
    });
  }
  if (typed && control === 'timeScaleCurve')
    assertTimeScaleCurveSelection(original, parsed, curveCatalog.value);
  if (control === 'stringOperand' && isStringNodeReference(original))
    return 'actionGraphEditor.invalid';
  if (parsed === undefined && valueSchema.optional) return;

  const collection = stringCollectionDescriptor(field);
  if (
    collection &&
    !validStringCollection(
      parsed,
      original,
      collection.kind,
      collection.referenceKind,
      collectionChoices(field),
    )
  )
    return 'stringCollection.invalid';
  if (control === 'gameplayTag' && !validCollectionEntry(parsed, 'gameplayTag'))
    return 'stringCollection.invalidTag';
  const mapping = resolveBlackboardMapping(field);
  if (mapping && !validMappingDraft(parsed, original, mapping, fieldContext(field)))
    return 'actionGraphEditor.invalid';
  const request = blackboardRequest(field);
  if (
    request &&
    (typeof parsed !== 'string' ||
      !resolveBlackboardKey(fieldContext(field), parsed, request).valid)
  )
    return 'actionGraphEditor.invalid';
  if (
    control === 'stringOperand' &&
    !validStringOperandDraft(parsed, referenceKind, props.referenceChoices)
  )
    return 'fieldReference.invalid';
  if (
    control === 'reference' &&
    !(
      typeof parsed === 'string' &&
      canSelectReference(referenceKind ?? '', parsed, props.referenceChoices?.[referenceKind ?? ''])
    )
  )
    return 'fieldReference.invalid';

  const ownsGraph = structured && spawnDefinitionResources(valueSchema, props.kind, path);
  if (
    !ownsGraph &&
    (containsActionGraph(parsed) ||
      (containsGraphReference(parsed) &&
        !(structured && graphSequenceBoundaries(valueSchema, props.kind, path))))
  )
    return 'actionGraphEditor.invalid';
}

function apply(): boolean {
  if (props.readonly || !pending.value) return true;
  try {
    const candidate = proposal.value;
    if ('error' in candidate) throw candidate.error;
    const { value, edits } = candidate;
    for (const { row, parsed, typed } of edits) {
      const problem = validateEdit(row, parsed, typed, value);
      if (problem) {
        error.value = t(problem);
        return false;
      }
    }
    // 改动创建参数也会影响未修改的内层黑板读取。
    if (props.kind === 'createGlobalBuff') {
      const definition = props.fields.find(
        field => field.path.join('.') === 'parameters.definition',
      );
      if (definition?.valueSchema)
        validateStructuredValue(
          definition.valueSchema,
          readNodeField(props.value, definition.path),
          readNodeField(value, definition.path),
          {
            kind: props.kind,
            path: definition.path,
            choices: props.referenceChoices,
            blackboard: props.blackboardContext,
            globalBuff: globalBuffDraftContext(value),
            graph: props.graph,
          },
        );
    }
    if (!props.applyValue(value)) {
      error.value = t('actionGraphEditor.invalid');
      return false;
    }
    reset();
    return true;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
    return false;
  }
}
defineExpose({ apply });
</script>

<template>
  <form @submit.prevent="apply" @keydown.esc.prevent.stop="reset">
    <div
      v-for="{ field, key, label, help, editor, request, structured } in controls"
      :key="key"
      class="node-field"
      :data-field-semantic="editor.semantic"
      :data-field-control="editor.control"
      :data-field-fallback="editor.fallback"
    >
      <span>
        <EditorFieldLabel class="field-name" :label="label" :help="help" />
        <EditorHelp v-if="editor.fallback" :text="t(`fieldFallback.${editor.fallback}`)" />
        <small v-if="field.valueSchema.optional">{{ t('actionGraphEditor.optional') }}</small>
      </span>
      <TimeScaleCurveField v-if="editor.control === 'timeScaleCurve'" staged v-bind="structured" />
      <StructuredValueField
        v-else-if="editor.control === 'structuredValue'"
        :schema="field.valueSchema"
        :action-value="proposal.value"
        :graph="graph"
        :kind="kind"
        :path="field.path"
        :reference-choices="collectionChoices(field)"
        v-bind="structured"
      />
      <StringCollectionField
        v-else-if="editor.control === 'stringCollection'"
        :required="!field.valueSchema.optional"
        :kind="stringCollectionDescriptor(field)!.kind"
        :reference-kind="stringCollectionDescriptor(field)!.referenceKind"
        :reference-choices="collectionChoices(field)"
        v-bind="structured"
      />
      <ImageReferenceField
        v-else-if="editor.control === 'image'"
        :value="structured.value"
        :readonly="readonly"
        :optional="field.valueSchema.optional"
        :label="label"
        @change="structured.onChange"
      />
      <GameplayTagField
        v-else-if="editor.control === 'gameplayTag'"
        :key="structured.key"
        :allow-unset="field.valueSchema.optional"
        :value="inputs[key]"
        :disabled="readonly"
        :label="label"
        @change="selectValue(key, $event)"
      />
      <ConditionListField v-else-if="editor.control === 'conditionList'" v-bind="structured" />
      <BlackboardMappingField
        v-else-if="editor.control === 'blackboardMapping'"
        :descriptor="resolveBlackboardMapping(field)!"
        :required="!field.valueSchema.optional"
        v-bind="structured"
      />
      <BlackboardKeyField
        v-else-if="request"
        :value="inputs[key] ?? ''"
        :label="label"
        :editable="!readonly"
        :context="fieldContext(field)"
        :mode="request.mode"
        :value-type="request.valueType"
        :fallback="request.fallback"
        @draft-change="change(key, $event)"
        @change="selectValue(key, $event)"
      />
      <StringOperandField
        v-else-if="editor.control === 'stringOperand'"
        :required="!field.valueSchema.optional"
        :reference-kind="editor.referenceKind"
        :reference-choices="referenceChoices"
        v-bind="structured"
      />
      <fieldset
        v-else-if="editor.control === 'levelValues'"
        :disabled="readonly"
        class="node-field__group"
      >
        <NodeLevelValues
          :text="levelText(field)"
          :readonly="readonly"
          :required="!field.valueSchema.optional"
          :label="label"
          @change="
            change(key, $event);
            applyImmediate();
          "
        />
      </fieldset>
      <div v-else-if="editor.control === 'multiselect'" class="field-options">
        <EaCheckbox
          :disabled="readonly"
          v-for="option in field.options"
          :key="String(option)"
          class="field-options__checkbox"
          :model-value="selectedOptions(field).includes(option)"
          @change="toggleOption(field, option, $event)"
        >
          {{ optionName(option, field.optionLabels) }}
        </EaCheckbox>
        <EaButton
          :disabled="readonly"
          v-if="field.valueSchema.optional && inputs[key]"
          size="sm"
          @click="
            change(key, '');
            applyImmediate();
          "
          >{{ t('actionGraphEditor.unset') }}</EaButton
        >
      </div>
      <ReferenceField
        :disabled="readonly"
        v-else-if="editor.control === 'reference'"
        :value="inputs[key]"
        :label="label"
        :reference-kind="editor.referenceKind!"
        :choices="referenceChoices?.[editor.referenceKind ?? '']"
        :allow-unset="field.valueSchema.optional"
        @change="selectValue(key, $event)"
      />
      <EaSelect
        :disabled="readonly"
        v-else-if="choices?.[key]"
        class="node-field__control"
        :aria-label="label"
        size="sm"
        :model-value="inputs[key]"
        :options="(choices?.[key] ?? []).map(value => ({ value, label: value }))"
        @change="selectValue(key, $event)"
      />
      <EaSelect
        :disabled="readonly"
        v-else-if="editor.control === 'select' || editor.control === 'boolean'"
        class="node-field__control"
        :aria-label="label"
        size="sm"
        :model-value="inputs[key]"
        :options="[
          ...(field.valueSchema.optional
            ? [{ value: '', label: t('actionGraphEditor.unset') }]
            : []),
          ...(editor.control === 'boolean' ? [true, false] : (field.options ?? [])).map(option => ({
            value: JSON.stringify(option),
            label: optionName(option, field.optionLabels),
          })),
        ]"
        @change="selectValue(key, $event)"
      />
      <EaInput
        :disabled="readonly"
        v-else-if="editor.control === 'number' || editor.control === 'string'"
        class="node-field__control"
        :aria-label="label"
        size="sm"
        :type="editor.control === 'number' ? 'number' : 'text'"
        step="any"
        :model-value="inputs[key]"
        @input="change(key, $event)"
        @blur="applyImmediate"
      />
      <EaTextarea
        :disabled="readonly"
        v-else
        class="node-field__control node-field__textarea"
        :aria-label="label"
        size="sm"
        variant="code"
        spellcheck="false"
        :rows="Math.min(8, Math.max(2, (inputs[key] ?? '').split('\n').length))"
        :model-value="inputs[key]"
        @input="change(key, $event)"
        @blur="applyImmediate"
        @keydown.ctrl.enter.prevent="apply"
        @keydown.meta.enter.prevent="apply"
      />
    </div>
    <pre v-if="error" class="field-error" role="alert">{{ error }}</pre>
    <small v-if="hasTypedDrafts" role="status">{{ t('structuredValue.staged') }}</small>
    <div v-if="pending" class="actions">
      <EaButton type="submit" size="sm" variant="primary">{{
        t('actionGraphEditor.apply')
      }}</EaButton>
      <EaButton size="sm" @click="reset">{{ t('actionGraphEditor.discard') }}</EaButton>
    </div>
  </form>
</template>

<style scoped>
.node-field__group {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.node-field__control {
  width: 100%;
  min-width: 0;
}
.node-field__textarea :deep(textarea) {
  font-family: Consolas, monospace;
}
.field-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.field-options__checkbox {
  font-size: 12px;
}
</style>
