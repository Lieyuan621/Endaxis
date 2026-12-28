import { compileDodgeInputs, inputBindingKey } from '../../core/compiler/compileScenarioInputs';
import { compileScenarioCommands } from './compileScenarioCommands';
import type { RecordingPass } from './replayBattleInputRecording';
import {
  resolveScenarioBuildAttributes,
  type ScenarioBuildAttributes,
} from './scenarioBuildAttributes';
import type { ContinuationPlan } from '../../core/combat/inputs/combatInputs';
import { firstChangedFrame, PreviewCheckpoints } from './previewCheckpoints';
import {
  assertScenarioSimulationEndFrame,
  previewEndFrame,
  simulationSettings,
} from './scenarioSimulationInputs';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import { MAX_BATTLE_DURATION_FRAMES, type ScenarioDocument } from '../../core/project/schema';
import { encodeProjectNumber } from '../../core/project/serialization';
import {
  resolveScenarioInitialFrame,
  trackSkillCastChains,
} from '../../core/project/skillCastPlacement';
import { IndependentBattle } from '../../../packages/battle-kernel/bridge/battle.mjs';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import { diagnoseExecution } from '../../../packages/battle-kernel/bridge/diagnose.mjs';
import { prepareEditableBattle } from '../../../packages/battle-kernel/bridge/plan.mjs';
import { TimelineCompiler } from '../../../packages/battle-kernel/bridge/timeline.mjs';

interface Anchor {
  readonly id: string;
  readonly frame: number;
  readonly key: string;
}

interface SavedBattle {
  readonly token: ReturnType<IndependentBattle['save']>;
  readonly inputs: BattleInputs;
}

type BattleInputs = ReturnType<typeof describeBattle>;

/** 未开启共享内存时，主线程只复用编译结果。 */
export interface PreviewProgram {
  readonly plan: ReturnType<typeof prepareEditableBattle>['plan'];
  readonly timeline: ReturnType<TimelineCompiler['snapshot']>;
  readonly inputs: BattleInputs;
}

export interface BattlePreviewOptions {
  readonly publishBuild?: (attributes: ScenarioBuildAttributes) => void;
  /** 复用程序但从头推进，测量另一个线程没有切面时的开销。 */
  readonly fromStart?: boolean;
  readonly prepared?: PreviewProgram;
  readonly onCompiled?: (program: PreviewProgram) => void;
}

/** 共享内存保存程序和 World。消息只同步 JS 解释回执和修改排程所需的索引。 */
export interface PreviewChanges {
  readonly program?: {
    readonly plan: IndependentBattle['plan'];
    readonly timeline: PreviewProgram['timeline'];
    readonly inputs: BattleInputs;
  };
  readonly strings: readonly string[];
  readonly origins: readonly unknown[];
  readonly cuts: readonly {
    readonly cut: ReturnType<IndependentBattle['exportCheckpoint']>;
    readonly receiptCount: number;
    readonly inputs: BattleInputs;
  }[];
}

/** 构筑和程序目录决定可以执行哪些技能。帧位、声明顺序、种子与接续关系属于当次排程。 */
function describeBattle(scenario: ScenarioDocument) {
  const initialFrame = resolveScenarioInitialFrame(scenario);
  const anchors: Anchor[] = [];
  let order = 0;
  const tracks = scenario.tracks.map(track => {
    if (!track) return track;
    const bindings = new Map<string, unknown>();
    const commands = new Map<string, unknown>();
    for (const cast of track.skillCasts) {
      const position = order++;
      if (cast.presentation?.disabled) continue;
      const binding = inputBindingKey(track.id, cast);
      bindings.set(binding, cast.customDefinition);
      commands.set(cast.id, [position, cast.id, binding, cast.simulationInputs?.randomSeed]);
    }
    for (const { anchor, casts } of trackSkillCastChains(track)) {
      const members = casts.map(cast => commands.get(cast.id)).filter(Boolean);
      if (!members.length) continue;
      anchors.push({
        id: anchor.id,
        frame: anchor.placement.startFrame!,
        key: JSON.stringify([anchor.id, casts.length > 1, members]),
      });
    }
    return { ...track, skillCasts: undefined, bindings: [...bindings] };
  });
  const markers = scenario.markers.filter(
    marker => marker.kind !== 'cycleBoundary' && marker.kind !== 'dodge',
  );
  const setup = JSON.stringify(
    {
      settings: simulationSettings(scenario),
      tracks,
      initialFrame,
      duration: scenario.battle.durationFrames,
      // 物品带有独立的效果程序。首帧切人参与战斗初始化。
      markers: markers.filter(
        m => m.kind === 'consumableUse' || (m.kind === 'controlSwitch' && m.frame <= initialFrame),
      ),
    },
    encodeProjectNumber,
  );
  // 起手和极限闪避成功分别入队。只调整成功帧时，起手之后的切面仍可复用。
  const events = [...markers, ...compileDodgeInputs(scenario)].map(event => ({
    frame: event.frame,
    key: JSON.stringify(event),
  }));
  const frames = [...anchors, ...events].sort((a, b) => a.frame - b.frame);
  return { initialFrame, setup, frames, anchors, events };
}

function canRetime(before: BattleInputs, next: BattleInputs, duration: number) {
  return (
    before.anchors.length === next.anchors.length &&
    before.events.length === next.events.length &&
    before.events.every((event, i) => event.key === next.events[i]!.key) &&
    before.anchors.every((anchor, i) => {
      const moved = next.anchors[i]!;
      return anchor.key === moved.key && (anchor.frame === moved.frame || moved.frame <= duration);
    })
  );
}

export function compileTimelineReplacement(
  compiler: TimelineCompiler,
  scenario: ScenarioDocument,
  repository: GameDataRepository,
  request?: InputRequest,
) {
  const { inputs, skillInputGroups, markers } = compileScenarioCommands(scenario, repository);
  return compiler.replacement({
    ...request,
    inputs,
    skillInputGroups,
    initialFrame: resolveScenarioInitialFrame(scenario),
    externalEvents: markers.externalEvents,
    dodgeInputs: markers.dodges,
    operatorControl: { scheduledSwitches: markers.scheduledSwitches },
    enemyTargetSwitches: markers.enemyTargetSwitches,
  });
}

type InputRequest =
  | { trial: ContinuationPlan }
  | { recording: RecordingPass & { readonly fullReceipts?: boolean } }
  | { allowedForms: ReadonlyMap<string, readonly string[]> };

export class BattlePreview {
  readonly #checkpoints: PreviewCheckpoints<SavedBattle>;
  #battle?: IndependentBattle;
  #loaded?: { inputs: BattleInputs; compiler: TimelineCompiler };
  #previous?: BattleInputs;
  #sent?: {
    compiler: TimelineCompiler;
    strings: number;
    origins: number;
    tokens: SavedBattle['token'][];
  };

  constructor(
    private readonly repository: GameDataRepository,
    private readonly module: WebAssembly.Module,
    private readonly now: () => number,
    private readonly shared?: WebAssembly.Instance,
  ) {
    this.#checkpoints = new PreviewCheckpoints(
      now,
      () => {
        this.#battle = undefined;
        this.#loaded = undefined;
        this.#previous = undefined;
      },
      saved => this.#battle!.release(saved.token),
      !!shared,
    );
  }

  #rememberIndices() {
    const { compiler } = this.#loaded!;
    this.#sent = {
      compiler,
      strings: compiler.meta.strings.length,
      origins: compiler.meta.origins.length,
      tokens: this.#checkpoints.entries.map(entry => entry.checkpoint.token),
    };
  }

  takeChanges(): PreviewChanges | undefined {
    if (!this.shared || !this.#loaded || !this.#battle) return;
    const { compiler, inputs } = this.#loaded;
    const saved = this.#checkpoints.entries;
    const before = this.#sent?.compiler === compiler ? this.#sent : undefined;
    const { strings, origins } = compiler.meta;
    if (
      before &&
      before.strings === strings.length &&
      before.origins === origins.length &&
      before.tokens.length === saved.length &&
      saved.every((point, i) => before.tokens[i] === point.checkpoint.token)
    )
      return;
    this.#rememberIndices();
    return {
      program: before
        ? undefined
        : { plan: this.#battle.plan, timeline: compiler.snapshot(), inputs },
      strings: before ? strings.slice(before.strings) : [],
      origins: before ? origins.slice(before.origins) : [],
      cuts: saved.map(({ checkpoint, receiptCount }) => ({
        cut: this.#battle!.exportCheckpoint(checkpoint.token),
        inputs: checkpoint.inputs,
        receiptCount,
      })),
    };
  }

  adoptChanges({ program, strings, origins, cuts }: PreviewChanges) {
    if (!this.shared) throw new Error('Shared battle required');
    const battle = (this.#battle ??= new IndependentBattle(this.shared, undefined, {
      deferDetails: true,
    }));
    if (program) {
      this.#loaded = {
        inputs: program.inputs,
        compiler: TimelineCompiler.restore(program.plan.meta, program.timeline),
      };
    }
    if (!this.#loaded) throw new Error('Missing shared battle program');
    this.#loaded.compiler.appendSymbols(strings, origins);
    const tokens = battle.adoptCheckpoints(
      program?.plan ?? battle.plan,
      cuts.map(item => item.cut),
    );
    this.#checkpoints.adopt(
      cuts.map(({ cut, receiptCount, inputs }, i) => ({
        frame: cut.frame,
        receiptCount,
        checkpoint: { token: tokens[i]!, inputs },
      })),
    );
    // 最后一个切面的输入与所有保留的前缀一致，切面之后的输入总会由本次排程覆盖。
    this.#previous = cuts.at(-1)?.inputs ?? this.#loaded.inputs;
    this.#rememberIndices();
  }

  canResume(scenario: ScenarioDocument, endFrame: number, measuredFrom: number | null) {
    const inputs = describeBattle(scenario);
    if (inputs.setup !== this.#loaded?.inputs.setup) return false;
    if (measuredFrom === null) return true;
    const changed = firstChangedFrame(this.#previous, inputs);
    const cut = this.#checkpoints.resumePoint(changed, endFrame);
    return !!cut && cut.frame >= measuredFrom;
  }

  readOpeningAttributes(scenario: ScenarioDocument) {
    const { plan } = prepareEditableBattle(this.repository, scenario);
    return new IndependentBattle(this.module, plan).opening();
  }

  diagnoseExecution(scenario: ScenarioDocument, trace: ActionExecutionTrace) {
    return diagnoseExecution(
      this.module,
      this.repository,
      scenario,
      previewEndFrame(scenario),
      trace,
    );
  }

  resolveInputForms(
    scenario: ScenarioDocument,
    allowedForms: ReadonlyMap<string, readonly string[]>,
  ) {
    const { inputs, skillInputGroups } = compileScenarioCommands(scenario, this.repository);
    if (skillInputGroups.length) throw new Error('cannot resolve a chained input as a fixed skill');
    const last = inputs.reduce((latest, current) => Math.max(latest, current.frame), -Infinity);
    const chosen = new Map<string, string>();
    if (!inputs.length || !allowedForms.size) return chosen;
    // 旧项目可以在轴长之外保留技能。形态判定读到最后一次输入，不改写原轴长。
    const endFrame = Math.max(0, last);
    if (endFrame > MAX_BATTLE_DURATION_FRAMES)
      throw new RangeError('skill input exceeds maximum battle duration');
    const trial =
      endFrame > scenario.battle.durationFrames
        ? { ...scenario, battle: { ...scenario.battle, durationFrames: endFrame } }
        : scenario;
    const history = this.#simulateInputs(trial, endFrame, { allowedForms });
    for (const entry of history) {
      if (entry.event !== 'SkillInputProcessed') continue;
      const { castId, skillId } = entry.data ?? {};
      if (
        typeof castId === 'string' &&
        typeof skillId === 'string' &&
        allowedForms.get(castId)?.includes(skillId)
      ) {
        chosen.set(castId, skillId);
      }
    }
    return chosen;
  }

  clearCache() {
    this.#checkpoints.clear();
  }

  // 试排从头执行，不写入正式切面。复用现有程序时，下次预览仍会恢复到自己的排程。
  trial(scenario: ScenarioDocument, endFrame: number, plan?: ContinuationPlan) {
    if (!plan) return this.runSimulation(scenario, endFrame).result.receiptHistory;
    return this.#simulateInputs(scenario, endFrame, { trial: plan });
  }

  replay(pass: RecordingPass) {
    return this.#simulateInputs(pass.scenario, pass.endFrame, { recording: pass });
  }

  #simulateInputs(scenario: ScenarioDocument, endFrame: number, request: InputRequest) {
    assertScenarioSimulationEndFrame(scenario, endFrame);
    const loaded = this.#loaded;
    const reusable =
      this.#battle && loaded && loaded.inputs.setup === describeBattle(scenario).setup;
    let battle: IndependentBattle;
    let compiler: TimelineCompiler;
    if (reusable) {
      battle = this.#battle!;
      compiler = loaded.compiler;
      battle.reset();
    } else {
      const prepared = prepareEditableBattle(this.repository, scenario);
      battle = new IndependentBattle(this.module, prepared.plan);
      compiler = prepared.compiler;
    }
    battle.replaceFuture(compileTimelineReplacement(compiler, scenario, this.repository, request));
    battle.advance(endFrame);
    return battle.readHistory();
  }

  runSimulation(
    scenario: ScenarioDocument,
    endFrame: number,
    { publishBuild, fromStart, prepared, onCompiled }: BattlePreviewOptions = {},
  ) {
    assertScenarioSimulationEndFrame(scenario, endFrame);

    const inputs = describeBattle(scenario);
    const changed = firstChangedFrame(fromStart ? undefined : this.#previous, inputs);
    const run = this.#checkpoints.run(
      inputs.frames,
      inputs.initialFrame,
      endFrame,
      changed,
      saved => {
        const battle = (this.#battle ??= new IndependentBattle(
          this.shared ?? this.module,
          undefined,
          {
            deferDetails: true,
          },
        ));
        const importing =
          prepared &&
          this.#loaded?.inputs.setup !== inputs.setup &&
          prepared.inputs.setup === inputs.setup;
        if (importing) {
          battle.load(prepared.plan);
          this.#loaded = {
            inputs: prepared.inputs,
            compiler: TimelineCompiler.restore(prepared.plan.meta, prepared.timeline),
          };
        }
        const loaded = this.#loaded;
        let compilationMs = 0;
        const compiledProgram = !loaded || loaded.inputs.setup !== inputs.setup;
        if (compiledProgram) {
          try {
            const start = this.now();
            const { plan, compiler } = prepareEditableBattle(this.repository, scenario);
            compilationMs = this.now() - start;
            battle.load(plan);
            this.#loaded = { inputs, compiler };
            onCompiled?.({ inputs, plan, timeline: compiler.snapshot() });
          } catch (error) {
            // 轴上某个技能配置无效时，构筑面板仍能独立显示，时间轴照常报告编译错误。
            if (publishBuild) publishBuild(resolveScenarioBuildAttributes(scenario, this));
            throw error;
          }
        } else {
          if (saved) battle.restore(saved.checkpoint.token);
          else if (!importing) battle.reset();
          const restored = saved?.checkpoint.inputs ?? loaded.inputs;
          if (canRetime(restored, inputs, scenario.battle.durationFrames)) {
            // 旧切面只知道保存时的帧位，还要补齐此后的全部平移。
            for (const [index, { id, frame }] of inputs.anchors.entries()) {
              if (restored.anchors[index]!.frame !== frame) battle.retime(id, frame);
            }
          } else {
            battle.replaceFuture(
              compileTimelineReplacement(loaded.compiler, scenario, this.repository),
            );
          }
        }
        // 开场面板与时间轴共用只读程序。内核用独立状态计算面板，首帧操作仍留给正式战斗。
        if (publishBuild) publishBuild(battle.opening('loadout'));
        return {
          advance: frame => battle.advance(frame),
          save: () => ({ token: battle.save(), inputs }),
          get receiptCount() {
            return battle.receiptCount;
          },
          collectResult: () => ({
            result: battle.collectResult(),
            compiledProgram,
            compilationMs,
            resumedFromFrame: saved?.frame ?? null,
          }),
        };
      },
    );
    this.#previous = inputs;
    return run;
  }
}
