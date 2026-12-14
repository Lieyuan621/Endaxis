import type {
  CompiledActionGraph,
  CompiledActionGraphNode,
} from '../../compiler/compileActionGraph';
import type { CompiledCondition } from '../../compiler/compiledGraphData';
import type {
  CompiledSkillProgram,
  ResolvedActionSequence,
  ResolvedCombatStepParameters,
  ResolvedSkillBuffDefinition,
} from '../../compiler/combatProgram';
import { supportsLifeDrainCalculation } from '../damage/playerDamageOperationExecutor';
import type { ScheduledSkillInput } from '../state/environmentState';
import type { CombatOperatorProgram } from './combatRuntimeAssembly';

export const STANDARD_PLAYER_DAMAGE_COMPATIBILITY_CODES = [
  'unsupported-step',
  'unsupported-condition',
  'unsupported-damage-calculation',
  'unsupported-damage-field',
] as const;

/** 标准伤害预检问题的稳定分类；UI 可以凭它自行翻译。 */
export type StandardPlayerDamageCompatibilityCode =
  (typeof STANDARD_PLAYER_DAMAGE_COMPATIBILITY_CODES)[number];

/** 一项问题同时保留机器可读分类和可定位到编译产物的路径。 */
export interface StandardPlayerDamageCompatibilityIssue {
  readonly code: StandardPlayerDamageCompatibilityCode;
  readonly path: string;
  readonly detail: string;
}

/** 预检只扫描本次模拟实际可能触发的技能，同时检查全局装配缺口。 */
export interface StandardPlayerDamageCompatibilityInput {
  readonly operators: readonly CombatOperatorProgram[];
  readonly inputs?: readonly ScheduledSkillInput[];
  readonly endFrame: number;
  /** 未提供元素附着定义时，`applyElementalInfliction` 仍视为不支持步骤。 */
  readonly supportsElementalInfliction?: boolean;
  /** 仅由已装配实体控制时钟、预定义标签与显式到期策略的环境开启。 */
  readonly supportsKnockDown?: boolean;
}

/** 预检失败时一次携带全部问题，避免逐个修复后才发现下一项。 */
export class StandardPlayerDamageCompatibilityError extends Error {
  constructor(readonly issues: readonly StandardPlayerDamageCompatibilityIssue[]) {
    super(
      [
        `standard player damage profile is incompatible with ${issues.length} compiled operation(s):`,
        ...issues.map(issue => `${issue.path}: ${issue.detail}`),
      ].join('\n'),
    );
    this.name = 'StandardPlayerDamageCompatibilityError';
  }
}

/**
 * 编译器已识别动作和条件类型。这里仅检查当前宿主是否提供执行所需的环境。
 * 同一干员的多个入口可以共享节点，技能和装备的能力不同，分别检查。
 */
function inspectOperatorPrograms(
  input: StandardPlayerDamageCompatibilityInput,
  operator: CombatOperatorProgram,
  issues: StandardPlayerDamageCompatibilityIssue[],
  source: 'skill' | 'equipment',
) {
  const visited = new Set<CompiledActionGraphNode>();
  const inspectedBuffs = new Set<ResolvedSkillBuffDefinition>();

  function report(
    path: string,
    detail: string,
    code: StandardPlayerDamageCompatibilityCode = 'unsupported-step',
  ) {
    issues.push(Object.freeze({ code, path, detail }));
  }

  function condition(value: CompiledCondition, path: string, graph?: CompiledActionGraph): void {
    switch (value.kind) {
      case 'conditionNode':
        condition(value.node.expression, path, graph);
        return;
      case 'checkActionResult':
        if (graph) visit(graph, value.action.$sequence, `${path}.action`);
        else
          report(
            path,
            'checkActionResult requires an action graph invocation',
            'unsupported-condition',
          );
        return;
      case 'healthCompare':
        if (!(value.target.kind === 'fixed' && value.target.target === 'enemy') && !operator.panel)
          report(
            path,
            `healthCompare for '${value.target.kind}' requires operator vitals`,
            'unsupported-condition',
          );
        return;
      case 'not':
        condition(value.condition, `${path}.condition`, graph);
        return;
      case 'all':
      case 'any':
        value.conditions.forEach((child, index) =>
          condition(child, `${path}.conditions[${index}]`, graph),
        );
    }
  }

  function sequence(entry: ResolvedActionSequence, path: string) {
    visit(entry.graph, entry.entry, path);
  }

  function inspectBuff(definition: ResolvedSkillBuffDefinition, path: string) {
    if (inspectedBuffs.has(definition)) return;
    inspectedBuffs.add(definition);
    definition.scheduledSequences?.forEach((scheduled, index) =>
      sequence(scheduled.sequence, `${path}.scheduledSequences[${index}].sequence`),
    );
    for (const [key, sequences] of Object.entries(definition.lifecycleSequences ?? {})) {
      sequences.forEach((entry, index) =>
        sequence(entry, `${path}.lifecycleSequences.${key}[${index}]`),
      );
    }
    definition.abilityEventResponses?.forEach((response, index) =>
      sequence(response.sequence, `${path}.abilityEventResponses[${index}].sequence`),
    );
    definition.igniteEventResponses?.forEach((response, index) =>
      response.sequences.forEach((entry, part) =>
        sequence(entry, `${path}.igniteEventResponses[${index}].sequences[${part}]`),
      ),
    );
    for (const kind of ['damageModifiers', 'healModifiers', 'poiseModifiers'] as const) {
      definition[kind]?.forEach((modifier, index) => {
        if (modifier.condition) sequence(modifier.condition, `${path}.${kind}[${index}].condition`);
      });
    }
  }

  function physicalInfliction(
    parameters: ResolvedCombatStepParameters['applyPhysicalInfliction'],
    path: string,
  ) {
    if (source === 'equipment') {
      report(
        path,
        'equipment-triggered physical infliction requires a recovered source-classification path',
      );
      return;
    }
    if (parameters.type !== 'knockDown') return;
    if (!input.supportsKnockDown) {
      report(path, 'root knock-down requires audited standard-scene control-consumer bindings');
      return;
    }
    if (parameters.isExtra) report(path, 'extra knock-down requires BuffAddContext support');
    if (!operator.panel)
      report(path, 'knock-down source requires a resolved operator attribute panel');
    if (parameters.targetFilter === 'skipAll') return;
    // 击倒会隐式创建这些状态，只检查实际可能启用的定义。
    for (const id of parameters.force
      ? ['buff_physical_knockdown']
      : ['buff_physical_knockdown', 'buff_physical_no_guard']) {
      const definition = operator.buffDefinitions?.[id];
      if (definition) inspectBuff(definition, `${path}.buffDefinitions['${id}']`);
      else report(path, `knock-down requires Buff definition '${id}'`);
    }
  }

  // 沿原图检查，保留引用资源自己的图。只读检查无需创建绑定后的动作或执行状态。
  function visit(graph: CompiledActionGraph, entry: string | null, path: string) {
    let id = entry;
    let index = 0;
    while (id !== null) {
      const node = graph.nodes.get(id);
      if (!node) throw new Error(`${path}: missing compiled action '${id}'`);
      if (visited.has(node)) return;
      visited.add(node);
      inspect(node.action, graph, `${path}.steps[${index++}]`);
      id = node.next;
    }
  }

  function inspect(
    step: CompiledActionGraphNode['action'],
    graph: CompiledActionGraph,
    path: string,
  ) {
    switch (step.kind) {
      case 'callResource':
        sequence(step.entry, `${path}.resource`);
        return;
      case 'callMacro':
        visit(graph, step.entry, `${path}.macro`);
        return;
      case 'exitControlledState':
        if (!input.supportsKnockDown)
          report(path, 'controlled-state exit requires control bindings');
        return;
      case 'dealDamage':
        if (
          step.parameters.damageType === 'lifeDrain' &&
          !supportsLifeDrainCalculation(step.parameters)
        ) {
          report(
            `${path}.parameters.damageType`,
            'unsupported life-drain calculation or processors',
            'unsupported-damage-calculation',
          );
        }
        return;
      case 'heal':
        if (!operator.panel)
          report(
            path,
            `heal target '${step.parameters.target}' requires an operator vitals selection path`,
          );
        return;
      case 'applyElementalInfliction':
        if (source === 'equipment')
          report(
            path,
            'equipment-triggered infliction requires a recovered source-classification path',
          );
        else if (!input.supportsElementalInfliction)
          report(path, 'elemental infliction requires an elemental infliction document');
        return;
      case 'triggerSpellBurst':
        if (source === 'equipment' || !input.supportsElementalInfliction)
          report(path, 'spell burst requires elemental Buff definitions and SkillSetting data');
        return;
      case 'applyPhysicalInfliction':
        physicalInfliction(step.parameters, path);
        return;
      case 'storeSourceAttributeValue':
        if (!operator.panel)
          report(path, 'storeSourceAttributeValue requires a resolved operator panel');
        return;
      case 'readSkillSettingData':
        if (!operator.panel && step.parameters.items.some(item => item.enhance !== undefined))
          report(path, 'enhanced readSkillSettingData requires a resolved operator panel');
        return;
      case 'checkCondition':
        condition(step.parameters.condition, `${path}.parameters.condition`, graph);
        return;
      case 'jumpTimeline':
        condition(step.condition, `${path}.condition`, graph);
        return;
      case 'anyCondition':
        step.conditions.forEach((item, index) =>
          condition(item, `${path}.conditions[${index}]`, graph),
        );
        return;
      case 'ifElse':
      case 'conditional':
        if (step.kind === 'ifElse') condition(step.condition, `${path}.condition`, graph);
        else condition(step.parameters.condition, `${path}.parameters.condition`, graph);
        visit(graph, step.whenTrue.$sequence, `${path}.whenTrue`);
        if (step.whenFalse) visit(graph, step.whenFalse.$sequence, `${path}.whenFalse`);
        return;
      case 'switch':
        step.options.forEach((option, index) =>
          visit(graph, option.sequence.$sequence, `${path}.options[${index}].sequence`),
        );
        return;
      case 'physicsCast':
        visit(graph, step.whenHit.$sequence, `${path}.whenHit`);
        visit(graph, step.whenMiss.$sequence, `${path}.whenMiss`);
        return;
      case 'once':
      case 'repeatEachTick':
      case 'forEachContextTarget':
        visit(graph, step.body.$sequence, `${path}.body`);
        return;
      case 'setHealthFloor':
        if (step.afterSet) sequence(step.afterSet, `${path}.afterSet`);
        return;
      case 'listenForTagQuery':
        visit(graph, step.parameters.sequence.$sequence, `${path}.parameters.sequence`);
        return;
      case 'listenForCombatEvents':
        step.parameters.responses.forEach((response, index) => {
          const base = `${path}.parameters.responses[${index}]`;
          if (response.condition) condition(response.condition, `${base}.condition`, graph);
          visit(graph, response.sequence.$sequence, `${base}.sequence`);
        });
        return;
      case 'launchProjectile':
        step.callbacks.forEach((callback, index) => {
          callback.skill.timelineActions.forEach((action, actionIndex) =>
            sequence(
              action.sequence,
              `${path}.callbacks[${index}].skill.timelineActions[${actionIndex}].sequence`,
            ),
          );
        });
        return;
      case 'playAnimation':
        visit(graph, step.onEnd.$sequence, `${path}.onEnd`);
        return;
      case 'showComboRingQte':
        visit(graph, step.triggeredAction.$sequence, `${path}.triggeredAction`);
        return;
      case 'aura':
        visit(graph, step.onEnter.$sequence, `${path}.onEnter`);
        visit(graph, step.onExit.$sequence, `${path}.onExit`);
    }
  }

  return { sequence, condition };
}

/** 只处理结束帧前可触发的时间线动作和随构筑安装的装备事件。 */
export function inspectStandardPlayerDamageCompatibility(
  input: StandardPlayerDamageCompatibilityInput,
): readonly StandardPlayerDamageCompatibilityIssue[] {
  if (!Number.isInteger(input.endFrame) || input.endFrame < 0) {
    throw new RangeError('endFrame must be a non-negative integer');
  }
  const issues: StandardPlayerDamageCompatibilityIssue[] = [];
  input.operators.forEach((operator, operatorIndex) => {
    const path = `operators[${operatorIndex}]('${operator.operatorId}')`;
    const skills = inspectOperatorPrograms(input, operator, issues, 'skill');
    const definitions = new Map<string, CompiledSkillProgram>();
    for (const program of operator.definitionSkillPrograms ?? [])
      definitions.set(program.skillId, program);
    for (const program of operator.skills) definitions.set(program.skillId, program);
    const casts = new Map<string, CompiledSkillProgram>();
    for (const binding of operator.skillCasts ?? []) casts.set(binding.castId, binding.program);
    const earliest = new Map<CompiledSkillProgram, number>();
    for (const scheduled of input.inputs ?? []) {
      if (scheduled.operatorId !== operator.operatorId || scheduled.frame > input.endFrame)
        continue;
      const program =
        (scheduled.castId === undefined ? undefined : casts.get(scheduled.castId)) ??
        definitions.get(scheduled.skillId);
      if (program && scheduled.frame < (earliest.get(program) ?? Infinity))
        earliest.set(program, scheduled.frame);
    }
    for (const [program, frame] of earliest) {
      program.timelineActions.forEach((action, index) => {
        if (frame + action.startFrame <= input.endFrame)
          skills.sequence(
            action.sequence,
            `${path}.skills['${program.skillId}'].timelineActions[${index}].sequence`,
          );
      });
    }
    const equipment = inspectOperatorPrograms(input, operator, issues, 'equipment');
    operator.equipmentContributions?.forEach((contribution, contributionIndex) => {
      contribution.eventHandlers.forEach((handler, handlerIndex) => {
        const key = `${path}.equipmentContributions[${contributionIndex}].eventHandlers[${handlerIndex}]`;
        if (handler.condition) equipment.condition(handler.condition, `${key}.condition`);
        equipment.sequence(handler.sequence, `${key}.sequence`);
      });
    });
  });
  return Object.freeze(issues);
}

/** 在任何运行时对象推进前拒绝不完整的标准伤害模拟。 */
export function assertStandardPlayerDamageCompatibility(
  input: StandardPlayerDamageCompatibilityInput,
): void {
  const issues = inspectStandardPlayerDamageCompatibility(input);
  if (issues.length > 0) throw new StandardPlayerDamageCompatibilityError(issues);
}
