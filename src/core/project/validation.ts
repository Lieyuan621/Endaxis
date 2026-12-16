import { isOperatorEntityId } from '../game-data/logicalAbilityEntity';
import { markerSupportsPreparation } from './scenarioMarkers';
import { parseBattleInputRecording } from '../input-recording/battleInputRecording';
import { templateValidators } from './templateValidation';
/**
 * 不可信 JSON 进入新版项目模型的顶层校验边界。
 * 加载、导入和迁移结果都必须先通过这里，业务代码不能直接断言外部对象是存档。
 */
import {
  MAX_BATTLE_DURATION_FRAMES,
  PROJECT_FPS,
  PROJECT_KIND,
  PROJECT_SCHEMA_VERSION,
  PROJECT_TEMPLATE_COLLECTIONS,
  type ProjectTemplateKind,
  type EndaxisProjectDocument,
  type JsonObject,
} from './schema';
import { DAMAGE_ELEMENTS, PLAYER_SKILL_INPUTS } from '../game-data/operatorDefinition';
import {
  validateBattle,
  validateEditor,
  validateEnemyInstances,
  validateTrackLoadout,
  validateGlobalConfig,
  validateMechanics,
} from './scenarioValidation';
import { validateOwnedGraphs } from '../game-data/validation/actionGraphEntries';
import { validateSkillDefinition } from '../game-data/validateSkillDefinition';
import { isObject, safeInteger, randomSeed } from './validationHelpers';
import {
  booleanValue,
  stringValue,
  uniqueString,
  listWithUniqueIds,
  fieldsByKind,
  push,
  RecordFields,
  type FieldValidator,
  oneOf,
  requireString,
  objectFields,
  finiteNumber,
  optional,
  type ValidationIssue,
} from '../validationFields';
export type { ValidationIssue } from '../validationFields';

const damageElement = oneOf(DAMAGE_ELEMENTS, 'unexpected enum value');
const playerSkillInput = oneOf(PLAYER_SKILL_INPUTS, 'unexpected enum value');
const validateInitialState = objectFields({
  ultimateEnergy: finiteNumber,
  maxUltimateEnergyOverride: optional(finiteNumber),
});

function validateProjectTemplateRecord(
  value: unknown,
  path: string,
  kind: ProjectTemplateKind,
  issues: ValidationIssue[],
): void {
  if (!isObject(value)) {
    issues.push({ path, message: 'expected an object' });
    return;
  }
  for (const [id, template] of Object.entries(value)) {
    const templatePath = `${path}[${JSON.stringify(id)}]`;
    if (!id.startsWith(`project:${kind}:`) || id.length === `project:${kind}:`.length) {
      issues.push({ path: templatePath, message: `expected project:${kind}: template id` });
    }
    if (!isObject(template)) {
      issues.push({ path: templatePath, message: 'expected an object' });
      continue;
    }
    const declaredId = requireString(template, 'id', templatePath, issues);
    if (declaredId !== null && declaredId !== id) {
      issues.push({ path: `${templatePath}.id`, message: 'template id must match record key' });
    }
    requireString(template, 'name', templatePath, issues);
    if (template.origin !== undefined) {
      if (!isObject(template.origin)) {
        issues.push({ path: `${templatePath}.origin`, message: 'expected an object' });
      } else {
        requireString(template.origin, 'templateId', `${templatePath}.origin`, issues);
      }
    }
    if (!isObject(template.definition)) {
      issues.push({ path: `${templatePath}.definition`, message: 'expected an object' });
      continue;
    }
    const definitionPath = `${templatePath}.definition`;
    const key = kind === 'globalEffect' ? 'id' : 'slug';
    if (template.definition[key] !== id) {
      issues.push({
        path: `${definitionPath}.${key}`,
        message: 'definition identity mismatch',
      });
    }
    issues.push(...templateValidators[kind](template.definition, definitionPath));
  }
}

function validateProjectDefinitionLibrary(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!isObject(value)) {
    issues.push({ path, message: 'expected an object' });
    return;
  }
  for (const kind of Object.keys(PROJECT_TEMPLATE_COLLECTIONS) as ProjectTemplateKind[]) {
    const collection = PROJECT_TEMPLATE_COLLECTIONS[kind];
    if (kind === 'globalEffect' && value[collection] === undefined) continue;
    validateProjectTemplateRecord(value[collection], `${path}.${collection}`, kind, issues);
  }
}

/** 严格校验后的项目或完整问题列表；失败值不得进入领域层。 */
export type ValidationResult =
  { ok: true; value: EndaxisProjectDocument } | { ok: false; issues: ValidationIssue[] };

const castFields = {
  source: fieldsByKind(
    {
      operatorSkill: {
        skillGroupKey: stringValue,
        skillKey: stringValue,
        action: optional(playerSkillInput),
      },
      custom: {
        actionType: stringValue,
        name: stringValue,
        element: optional(damageElement),
        iconKey: optional(stringValue),
      },
    },
    'unknown skill cast source kind',
  ),
  placement(value, path, out) {
    if (!isObject(value)) return push(out, path, 'expected an object');
    if (value.afterCastId === undefined) {
      safeInteger(value.startFrame, `${path}.startFrame`, out);
      return;
    }
    requireString(value, 'afterCastId', path, out);
    if (value.startFrame !== undefined)
      push(out, path, 'startFrame and afterCastId are mutually exclusive');
  },
  presentation: optional(
    objectFields({
      locked: optional(booleanValue),
      disabled: optional(booleanValue),
      color: optional((value, path, out) => {
        if (value !== null && typeof value !== 'string')
          push(out, path, 'expected a string or null');
      }),
      customBars: optional((_, path, out) =>
        push(out, path, 'custom time bars are no longer supported'),
      ),
    }),
  ),
  simulationInputs: optional(
    objectFields({
      cameraToTargetSignedAngleDegrees: optional((_, path, out) =>
        push(out, path, 'camera-to-target angle input is no longer supported'),
      ),
      randomSeed: optional(randomSeed),
      initialBlackboard: optional((values, path, out) => {
        if (
          !isObject(values) ||
          Object.entries(values).some(([key, value]) => !key || !Number.isFinite(value))
        )
          push(out, path, 'expected named finite initial values');
      }),
    }),
  ),
} satisfies Record<string, FieldValidator>;

function validateSkillCast(
  value: unknown,
  path: string,
  castId: FieldValidator,
  issues: ValidationIssue[],
): void {
  if (!isObject(value)) {
    issues.push({ path, message: 'expected an object' });
    return;
  }

  castId(value.id, `${path}.id`, issues);
  new RecordFields(value, path, issues).validate(castFields);

  if (value.customDefinition !== undefined) {
    const defPath = `${path}.customDefinition`;
    if (!isObject(value.customDefinition)) {
      issues.push({ path: defPath, message: 'expected an object' });
    } else {
      const def = value.customDefinition;
      if (isObject(value.source) && value.source.kind === 'operatorSkill') {
        const castSkillKey = value.source.skillKey;
        if (typeof castSkillKey === 'string' && def.key !== castSkillKey) {
          issues.push({
            path: `${defPath}.key`,
            message: `custom definition key must match cast skill key '${castSkillKey}'`,
          });
        }
      }
      const isGraphDefinition =
        isObject(def.actionGraph) &&
        isObject(def.actionGraph.main) &&
        isObject(def.actionGraph.macros);
      if (!isGraphDefinition) {
        issues.push({
          path: `${defPath}.actionGraph`,
          message: 'custom skill requires its own action graph',
        });
      }
      issues.push(...validateSkillDefinition(def, defPath));
      if (isGraphDefinition) validateOwnedGraphs(def, defPath, issues);
    }
  }
}

/** 顺序链只允许同轨的一对一前后关系；结构校验不依赖技能时长或模拟是否成功。 */
function validateTrackSkillCastPlacements(
  casts: readonly unknown[],
  path: string,
  issues: ValidationIssue[],
): void {
  const entries = new Map<string, { previous?: string; path: string }>();
  casts.forEach((cast, index) => {
    if (!isObject(cast) || typeof cast.id !== 'string' || !isObject(cast.placement)) return;
    entries.set(cast.id, {
      ...(typeof cast.placement.afterCastId === 'string'
        ? { previous: cast.placement.afterCastId }
        : {}),
      path: `${path}[${index}].placement.afterCastId`,
    });
  });
  const successors = new Set<string>();
  for (const entry of entries.values()) {
    if (entry.previous === undefined) continue;
    if (!entries.has(entry.previous))
      issues.push({ path: entry.path, message: 'predecessor must exist on the same track' });
    if (successors.has(entry.previous))
      issues.push({ path: entry.path, message: 'predecessor already has a successor' });
    successors.add(entry.previous);
  }
  const checked = new Set<string>();
  for (const id of entries.keys()) {
    const visiting = new Set<string>();
    let current: string | undefined = id;
    while (current !== undefined && entries.has(current) && !checked.has(current)) {
      if (visiting.has(current)) {
        issues.push({ path: entries.get(current)!.path, message: 'skill cast placement cycle' });
        break;
      }
      visiting.add(current);
      current = entries.get(current)!.previous;
    }
    visiting.forEach(value => checked.add(value));
  }
}

function validateConnections(castIds: ReadonlySet<string>): FieldValidator {
  const endpoint = objectFields({
    skillCastId(value, path, out) {
      const id = stringValue(value, path, out);
      if (id !== null && !castIds.has(id)) push(out, path, 'unknown skill cast reference');
    },
    kind: oneOf(['skillCast'], "expected 'skillCast'"),
  });
  return listWithUniqueIds('id', 'duplicate connection id', {
    consumption: booleanValue,
    from: endpoint,
    to: endpoint,
  });
}

export function validateProjectDocument(value: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  if (!isObject(value)) {
    return { ok: false, issues: [{ path: '$', message: 'expected an object' }] };
  }

  if (value.kind !== PROJECT_KIND) {
    issues.push({ path: '$.kind', message: `expected '${PROJECT_KIND}'` });
  }
  if (value.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    issues.push({
      path: '$.schemaVersion',
      message: `expected schema version ${PROJECT_SCHEMA_VERSION}`,
    });
  }
  if (value.fps !== PROJECT_FPS) issues.push({ path: '$.fps', message: `expected ${PROJECT_FPS}` });

  const activeScenarioId = requireString(value, 'activeScenarioId', '$', issues);
  requireString(value, 'createdWith', '$', issues);
  const createdAt = requireString(value, 'createdAt', '$', issues);
  if (
    createdAt !== null &&
    (Number.isNaN(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt)
  )
    issues.push({ path: '$.createdAt', message: 'expected an ISO 8601 UTC timestamp' });
  if (value.definitionLibrary !== undefined) {
    validateProjectDefinitionLibrary(value.definitionLibrary, '$.definitionLibrary', issues);
  }

  if (!Array.isArray(value.scenarios) || value.scenarios.length === 0) {
    issues.push({ path: '$.scenarios', message: 'expected at least one scenario' });
  } else {
    const scenarioIds = new Set<string>();
    value.scenarios.forEach((scenario, scenarioIndex) => {
      const path = `$.scenarios[${scenarioIndex}]`;
      if (!isObject(scenario)) {
        issues.push({ path, message: 'expected an object' });
        return;
      }
      const scenarioId = requireString(scenario, 'id', path, issues);
      requireString(scenario, 'name', path, issues);
      if (scenario.inputRecording !== undefined) {
        const source = scenario.inputRecording;
        const sourcePath = `${path}.inputRecording`;
        if (!isObject(source)) {
          issues.push({ path: sourcePath, message: 'expected an object' });
        } else {
          const frame = source.startFrame;
          if (
            typeof frame !== 'number' ||
            !Number.isInteger(frame) ||
            Math.abs(frame) > MAX_BATTLE_DURATION_FRAMES
          ) {
            issues.push({
              path: `${sourcePath}.startFrame`,
              message: 'invalid recording start frame',
            });
          }
          try {
            if (!isObject(source.recording)) throw new Error('expected a recording object');
            parseBattleInputRecording(source.recording);
          } catch (error) {
            issues.push({ path: `${sourcePath}.recording`, message: String(error) });
          }
        }
      }
      if (scenarioId !== null) {
        if (scenarioIds.has(scenarioId))
          issues.push({ path: `${path}.id`, message: 'duplicate scenario id' });
        scenarioIds.add(scenarioId);
      }

      if (!Array.isArray(scenario.tracks) || scenario.tracks.length !== 4) {
        issues.push({ path: `${path}.tracks`, message: 'expected exactly four track slots' });
        return;
      }

      const skillCastIds = new Set<string>();
      const trackId = uniqueString(new Set(), 'duplicate track identity');
      const castId = uniqueString(skillCastIds, 'duplicate skill cast id');
      scenario.tracks.forEach((track, trackIndex) => {
        if (track === null) return;
        const trackPath = `${path}.tracks[${trackIndex}]`;
        if (!isObject(track)) {
          issues.push({ path: trackPath, message: 'expected an object or null' });
          return;
        }
        trackId(track.id, `${trackPath}.id`, issues);
        if (typeof track.id === 'string' && !isOperatorEntityId(track.id)) {
          issues.push({
            path: `${trackPath}.id`,
            message: 'track identity is reserved for another combat entity',
          });
        }
        validateTrackLoadout(track, trackPath, issues);
        validateInitialState(track.initialState, `${trackPath}.initialState`, issues);
        if (!Array.isArray(track.skillCasts)) {
          issues.push({ path: `${trackPath}.skillCasts`, message: 'expected an array' });
          return;
        }
        track.skillCasts.forEach((skillCast, skillCastIndex) =>
          validateSkillCast(
            skillCast,
            `${trackPath}.skillCasts[${skillCastIndex}]`,
            castId,
            issues,
          ),
        );
        validateTrackSkillCastPlacements(track.skillCasts, `${trackPath}.skillCasts`, issues);
      });

      validateConnections(skillCastIds)(scenario.connections, `${path}.connections`, issues);
      const level = scenario.level;
      let instances: unknown[] = [];
      if (!isObject(level))
        issues.push({ path: `${path}.level`, message: 'expected level object' });
      else if (level.kind === 'singleEnemy') instances = [level.enemy];
      else if (
        level.kind === 'multiEnemies' &&
        Array.isArray(level.enemies) &&
        level.enemies.length > 0
      )
        instances = level.enemies;
      else
        issues.push({
          path: `${path}.level`,
          message: 'expected singleEnemy or nonempty multiEnemies level',
        });
      validateEnemyInstances(
        instances,
        index =>
          isObject(level) && level.kind === 'singleEnemy'
            ? `${path}.level.enemy`
            : `${path}.level.enemies[${index}]`,
        issues,
      );
      validateBattle(scenario.battle, `${path}.battle`, issues);
      const enemyIds = new Set(instances.filter(isObject).map(enemy => enemy.id));
      validateScenarioMarkers(scenario, enemyIds, path, issues);
      const prepFrames =
        isObject(scenario.battle) &&
        typeof scenario.battle.prepFrames === 'number' &&
        Number.isInteger(scenario.battle.prepFrames) &&
        scenario.battle.prepFrames >= 0
          ? scenario.battle.prepFrames
          : null;
      if (prepFrames !== null) {
        scenario.tracks.forEach((track, trackIndex) => {
          if (!isObject(track) || !Array.isArray(track.skillCasts)) return;
          track.skillCasts.forEach((cast, castIndex) => {
            if (!isObject(cast) || !isObject(cast.placement)) return;
            const startFrame = cast.placement.startFrame;
            if (typeof startFrame === 'number' && startFrame < -prepFrames) {
              issues.push({
                path: `${path}.tracks[${trackIndex}].skillCasts[${castIndex}].placement.startFrame`,
                message: 'must not precede the preparation range',
              });
            }
          });
        });
      }
      validateMechanics(scenario.mechanics, `${path}.mechanics`, issues);
      validateGlobalConfig(scenario.globalConfig, `${path}.globalConfig`, issues);
      validateEditor(scenario.editor, `${path}.editor`, issues);
    });

    if (activeScenarioId !== null && !scenarioIds.has(activeScenarioId)) {
      issues.push({ path: '$.activeScenarioId', message: 'unknown active scenario' });
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as EndaxisProjectDocument };
}

function validateScenarioMarkers(
  scenario: JsonObject,
  enemyIds: Set<unknown>,
  path: string,
  issues: ValidationIssue[],
) {
  if (!Array.isArray(scenario.markers)) {
    issues.push({ path: path + '.markers', message: 'expected marker array' });
    return;
  }
  const tracks = Array.isArray(scenario.tracks) ? scenario.tracks : [];
  const ids = new Set<string>();
  const targetFrames = new Set<number>();
  scenario.markers.forEach((marker, index) => {
    const at = path + '.markers[' + index + ']';
    const issue = (message: string) => issues.push({ path: at, message });
    if (!isObject(marker)) {
      issue('expected marker');
      return;
    }
    const id = requireString(marker, 'id', at, issues);
    if (id !== null) {
      const key = JSON.stringify([marker.kind, id]);
      if (ids.has(key)) issue('duplicate marker id');
      ids.add(key);
    }
    const minimum =
      markerSupportsPreparation(marker.kind) &&
      isObject(scenario.battle) &&
      typeof scenario.battle.prepFrames === 'number'
        ? -scenario.battle.prepFrames
        : 0;
    if (
      typeof marker.frame !== 'number' ||
      !Number.isSafeInteger(marker.frame) ||
      marker.frame < minimum
    )
      issue('invalid marker frame');
    if (marker.kind === 'cycleBoundary') return;
    if (marker.kind === 'enemyTargetSwitch') {
      if (!enemyIds.has(marker.enemyId)) issue('unknown enemy target');
      if (typeof marker.frame === 'number') {
        if (targetFrames.has(marker.frame)) issue('duplicate target frame');
        targetFrames.add(marker.frame);
      }
      return;
    }
    const owner = marker.owner;
    if (marker.kind === 'comboCooldownControl') {
      if (
        !isObject(owner) ||
        owner.scope !== 'team' ||
        (marker.mode !== 'cooldown' && marker.mode !== 'ready')
      )
        issue('invalid team cooldown control');
      return;
    }
    if (
      !isObject(owner) ||
      !(
        (owner.scope === 'operator' &&
          typeof owner.trackId === 'string' &&
          tracks.some(t => isObject(t) && t.id === owner.trackId)) ||
        (owner.scope === 'emptySlot' &&
          marker.kind !== 'consumableUse' &&
          typeof owner.trackIndex === 'number' &&
          Number.isInteger(owner.trackIndex) &&
          tracks[owner.trackIndex] === null)
      )
    )
      issue('unknown marker owner');
    switch (marker.kind) {
      case 'controlSwitch':
        break;
      case 'consumableUse':
        requireString(marker, 'consumableId', at, issues);
        break;
      case 'operatorHit':
        break;
      case 'pickup':
        if (typeof marker.group !== 'string' || !marker.group.trim()) issue('invalid pickup group');
        break;
      case 'dodge':
        if (marker.direction !== 'forward' && marker.direction !== 'backward')
          issue('invalid dodge direction');
        if (
          !isObject(marker.mode) ||
          !(
            marker.mode.kind === 'dodge' ||
            (marker.mode.kind === 'perfectDodge' &&
              typeof marker.mode.successDelayFrames === 'number' &&
              Number.isSafeInteger(marker.mode.successDelayFrames) &&
              marker.mode.successDelayFrames >= 0)
          )
        )
          issue('invalid dodge mode');
        break;
      default:
        issue('unknown marker kind');
    }
  });
}
