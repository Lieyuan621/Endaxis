use super::*;
use casts::CastBinding;
use combo::Window;

#[derive(Clone)]
pub struct Cast {
    pub forced: bool,
    pub exclusive_fired: bool,
    pub ctx: Context,
    // 每帧取出施放执行回调时只移动句柄，保留动作状态的存放位置。
    pub scope: Box<Scope>,
    pub paid: bool,
    pub boundary: bool,
    pub began: i32,
    // 同一投射物的每个回调拥有独立的技能宿主。
    pub callback: Option<usize>,
}

/// 这里只保留正在推进的技能。已经结束的施法仍可从施法登记表追溯。
#[derive(Default, Clone)]
pub(super) struct ActiveSkills {
    running: Vec<Cast>,
}

impl ActiveSkills {
    pub fn iter(&self) -> std::slice::Iter<'_, Cast> {
        self.running.iter()
    }

    pub fn current(&self, owner: usize) -> Option<&Cast> {
        self.iter().find(|r| r.ctx.owner == owner)
    }

    pub fn cast_scope(&mut self, c: Context) -> Option<&mut Scope> {
        self.running
            .iter_mut()
            .find(|r| r.ctx.owner == c.owner && r.ctx.cast == c.cast)
            .map(|r| r.scope.as_mut())
    }

    pub fn semantic_host(&mut self, id: usize) -> Option<&mut Cast> {
        self.running
            .iter_mut()
            .find(|run| run.scope.semantic_host == id)
    }

    // 同一投射物可以同时执行多个回调技能，各有独立的打断与推进位置。
    fn position(&self, owner: usize, callback: Option<usize>) -> Option<usize> {
        self.iter()
            .position(|r| r.ctx.owner == owner && r.callback == callback)
    }
}

pub(super) enum CastRequest<'a> {
    Immediate(Option<&'a Window>),
    Player(Option<&'a Window>),
    Queued { skip_cost: bool },
}

pub const DEFAULT: usize = 0;
pub const CONTROL: usize = 1;
pub const DASH: usize = 2;
pub const NEXT: usize = 3;

impl Payload {
    pub fn carries_origin_skill(&self) -> bool {
        matches!(
            self.signal,
            Signal::abilityEntitySpawned
                | Signal::abilityEntityFinished
                | Signal::abilityEntitySelfFinished
                | Signal::beforeDamageAction
                | Signal::beforeOutputDamage
                | Signal::outputDamage
                | Signal::outputCriticalDamage
                | Signal::beforeOutputBuffBeforeImmune
                | Signal::beforeAddedBuffBeforeImmune
                | Signal::beforeOutputBuff
                | Signal::beforeAddedBuff
                | Signal::addedBuff
                | Signal::outputBuff
                | Signal::collectAddedBuffBlackboard
                | Signal::collectOutputBuffBlackboard
                | Signal::finishedBuff
                | Signal::buffEndsEarly
                | Signal::buffConsumed
                | Signal::buffAbsorbed
                | Signal::buffEnhanceChanged
                | Signal::buffAbsorbedFrameEnd
                | Signal::buffConsumedFrameEnd
                | Signal::beforeTakePhysicalInfliction
                | Signal::beforeOutputPhysicalInfliction
                | Signal::afterTakePhysicalInfliction
                | Signal::afterOutputPhysicalInfliction
                | Signal::beforeOutputInfliction
                | Signal::beforeTakeInfliction
                | Signal::afterOutputInfliction
                | Signal::afterTakeInfliction
                | Signal::beforeOutputSpellBurst
        )
    }
}

impl Engine<'_> {
    fn new_cast(&mut self, actor: usize, skill: usize, placement: usize) -> usize {
        let binding = if placement == 0 {
            CastBinding::Internal
        } else {
            CastBinding::Stage(placement)
        };
        let n = self
            .w
            .casts
            .register(skill, self.p.skills[skill - 1].origin, binding);
        self.log.record(
            self.w.frame,
            Event::CastAllocated {
                cast: n,
                actor,
                skill,
                placement,
            },
        );
        n
    }

    pub fn prepare_identity(&mut self, cast: usize, inherited: usize) {
        self.w.casts.begin(cast, inherited, self.w.frame);
        self.report_identity(cast);
    }

    fn report_identity(&mut self, cast: usize) {
        let identity = &self.w.casts[cast];
        self.log.record(
            self.w.frame,
            Event::CastIdentity {
                cast,
                root: identity.root_id(),
                identity: identity.serial(),
            },
        );
    }

    pub fn prepare_operator_identity(&mut self, cast: usize, owner: usize, inherited: usize) {
        let program = self.w.casts[cast].skill;
        let shared = self.w.members[owner - 1].ability.inherited;
        if inherited == 0 && self.p.skills[program - 1].category == Category::basicAttack {
            if let Some((_, source)) = shared {
                self.w.casts.begin_basic_attack(cast, source, self.w.frame);
                self.report_identity(cast);
                return;
            }
        }
        self.prepare_identity(cast, inherited);
    }

    pub fn allocate_cast(&mut self, owner: usize, skill: usize) -> usize {
        let cast = self.new_cast(owner, skill, 0);
        self.prepare_identity(cast, 0);
        cast
    }

    pub fn allocate_stage(&mut self, owner: usize, skill: usize, placement: usize) -> usize {
        self.new_cast(owner, skill, placement)
    }

    pub fn skill_signal(&mut self, c: Context, event: usize) -> Result {
        self.send_skill_signal(c, event, 0)
    }

    fn send_skill_signal(&mut self, c: Context, event: usize, interrupt_reason: usize) -> Result {
        let k = &self.p.skills[c.skill - 1];
        let mut cast = c.cast;
        if event == Signal::beforeCastSkill && cast != 0 && c.owner <= self.p.actors.len() {
            cast = self.w.casts.before_cast_source(cast);
        }
        self.dispatch(
            c.owner,
            event,
            Payload {
                source: c.owner,
                target: c.owner,
                cast,
                data: EventData::Skill {
                    program: c.skill,
                    id: k.transition,
                    element: k.element,
                    interrupt: interrupt_reason,
                },
                ..Payload::default()
            },
        )
    }

    pub fn interrupt(&mut self, owner: usize, next: usize, by_control: bool) -> Result {
        self.interrupt_host(owner, None, next, by_control)
    }

    pub fn interrupt_host(
        &mut self,
        owner: usize,
        callback: Option<usize>,
        next: usize,
        by_control: bool,
    ) -> Result {
        if next == 0 && callback.is_none() {
            self.cancel_plunge(owner)
        }
        self.interrupt_with(
            owner,
            callback,
            next,
            if by_control {
                CONTROL
            } else if next != 0 {
                NEXT
            } else {
                DEFAULT
            },
        )
    }

    pub fn interrupt_with(
        &mut self,
        owner: usize,
        callback: Option<usize>,
        next: usize,
        reason: usize,
    ) -> Result {
        let Some(i) = self.w.skills.position(owner, callback) else {
            return Ok(());
        };
        let mut run = self.w.skills.running.remove(i);
        run.scope.successor = next;
        self.end_skill(&mut run, Some(reason), None)
    }

    fn end_skill(
        &mut self,
        run: &mut Cast,
        reason: Option<usize>,
        last_interval: Option<usize>,
    ) -> Result {
        let c = run.ctx;
        let actor = (1..=self.p.actors.len()).contains(&c.owner);
        let k = &self.p.skills[c.skill - 1];
        let actions = &k.timeline;
        self.set_jump_phase(
            run.scope.semantic_host,
            if run.scope.ended() {
                JumpPhase::Jumping
            } else {
                JumpPhase::Closing
            },
        );
        // CastEnd 同步清理正在进入的区间，但结束回执等到当前 Execute 退出后发出。
        if let Some(i) = last_interval {
            self.close_timeline_interval(c, &mut run.scope, &actions[i], i)?;
        }
        self.end_timeline(c, &mut run.scope, actions)?;
        self.finish_cooldown(c);
        if actor {
            if reason.is_some() && c.cast != 0 {
                // 一次下落攻击内部切换阶段，仍属于同一个放置块。
                let placement = |id: usize| {
                    let parent = self.w.casts[id].parent_placement();
                    if parent == 0 {
                        id
                    } else {
                        parent
                    }
                };
                let id = placement(c.cast);
                if run.scope.successor == 0 || id != placement(run.scope.successor) {
                    self.w.casts[id].interrupted = true;
                }
            }
            if reason == Some(DASH) && c.cast != 0 {
                self.w.casts[c.cast].dashed = Some(self.w.frame);
            }
            self.center_skill_ended(c.owner);
            self.w.members[c.owner - 1].ability.active = None;
        } else {
            self.end_object_cast(run, reason.is_some())?;
        }
        if let Some(why) = reason {
            self.log.record(
                self.w.frame,
                Event::Interrupt {
                    owner: c.owner,
                    cast: c.cast,
                    skill: c.skill,
                    successor: if actor { run.scope.successor } else { 0 },
                    reason: why,
                },
            );
            self.send_skill_signal(c, Signal::skillInterrupted, why + 1)?;
        } else {
            self.log.record(
                self.w.frame,
                Event::End {
                    owner: c.owner,
                    cast: c.cast,
                    skill: c.skill,
                },
            );
        }
        self.skill_signal(c, Signal::skillEnd)?;
        if let Some(i) = last_interval {
            self.log.record(
                self.w.frame,
                Event::Closed {
                    owner: c.owner,
                    cast: c.cast,
                    skill: c.skill,
                    start: actions[i].begin,
                },
            );
        }
        self.close_scope(&mut run.scope, c.owner)
    }

    pub fn can_interrupt(&self, run: &Cast) -> Option<bool> {
        if run.scope.interruptible {
            return Some(true);
        }
        let exclusive = self.p.skills[run.ctx.skill - 1].exclusive;
        (exclusive >= 0.).then_some(run.scope.local_frame > exclusive + 0.0003)
    }

    pub fn record_skill_frame(&mut self, ctx: Context, frame: f64) {
        if let Some(member) = self.w.members.get_mut(ctx.owner.wrapping_sub(1)) {
            if member.ability.active.is_some_and(|c| c.skill == ctx.skill) {
                member.ability.current_frame = frame;
            }
        }
    }

    fn tick_skill(&mut self, run: &mut Cast, delta: f64, opening: bool) -> Result<bool> {
        let c = run.ctx;
        let k = &self.p.skills[c.skill - 1];
        run.scope.local_frame += delta * 30.;
        self.record_skill_frame(c, run.scope.local_frame);
        if run.scope.semantic_host != 0 {
            self.sync_semantic(c, &mut run.scope)?;
        }
        if !run.paid && k.cost_frame >= 0. && run.scope.local_frame >= k.cost_frame {
            run.paid = true;
            self.payment(c, run.began < 0, run.forced)?;
            if run.scope.semantic_host != 0 {
                self.sync_semantic(c, &mut run.scope)?;
            }
        }
        if run.scope.interrupted || run.scope.ended() {
            let reason = run.scope.interrupted.then_some(DEFAULT);
            self.end_skill(run, reason, None)?;
            return Ok(false);
        }
        if k.category != Category::auxiliary
            && !run.exclusive_fired
            && k.active_boundary
            && self.can_interrupt(run) == Some(true)
        {
            run.exclusive_fired = true;
            let chain = &mut self.w.members[c.owner - 1].chain;
            if chain.trigger == k.transition {
                chain.countdown = true
            }
        }
        let outcome = self.tick_timeline(c, &mut run.scope, &k.timeline, delta)?;
        if let Tick::Interrupted(interval) = outcome {
            self.end_skill(run, Some(DEFAULT), interval)?;
            return Ok(false);
        }
        // 初始 OnTick(0) 执行动作。自然结束只在 AbilitySystem 推进阶段检查。
        let finished = matches!(outcome, Tick::End(_))
            || (!opening
                && if k.duration < 0. {
                    run.scope.timeline().complete()
                } else {
                    run.scope.local_frame >= k.duration
                });
        if finished {
            let last = match outcome {
                Tick::End(i) => i,
                _ => None,
            };
            self.end_skill(run, None, last)?
        }
        if k.category != Category::auxiliary && !opening {
            self.publish_boundary(run, finished);
        }
        Ok(!finished && self.object_casting(run))
    }

    pub fn jump_running_skill(&mut self, host: usize, destination: i32) -> Result<Option<f64>> {
        let Some(index) = self
            .w
            .skills
            .iter()
            .position(|run| run.scope.semantic_host == host)
        else {
            return Ok(None);
        };
        let mut run = self.w.skills.running.remove(index);
        self.request_jump(run.ctx, &mut run.scope, destination)?;
        let frame = run.scope.local_frame;
        if run.scope.ended() {
            self.end_skill(&mut run, None, None)?;
        } else {
            let running = &mut self.w.skills.running;
            running.insert(index.min(running.len()), run);
        }
        Ok(Some(frame))
    }

    fn cast_board(&self, c: Context, inherited: Option<&Board>) -> Board {
        let k = &self.p.skills[c.skill - 1];
        // 实体和投射物宿主在登记时已提供整层初值。仅施放者程序的默认值
        // 产生技能来源，子技能只沿用下方实际继承的变量来源。
        let initial_skill = if c.producer.ability_entity().is_some() {
            0
        } else {
            c.skill
        };
        let mut board = Board::defaults(&k.board, initial_skill);
        board.apply_text(&k.text);
        if let Some(parent) = inherited {
            board.extend(parent)
        }
        if c.owner <= self.p.actors.len() && c.cast != 0 {
            let placement = self.w.casts[c.cast].parent_placement();
            let index = if placement == 0 { c.cast } else { placement };
            if let Some(input) = self.cast_input(index) {
                for v in &input.board {
                    if board.lookup(v.key).is_some() {
                        board.assign(
                            v.key,
                            Cell {
                                number: v.value,
                                ..Cell::default()
                            },
                        );
                    }
                }
            }
        }
        board
    }

    pub fn begin_prepared(
        &mut self,
        ctx: Context,
        inherit: Option<&Board>,
        pending: Option<&Window>,
        callback: Option<usize>,
        skip_cost: bool,
        forced: bool,
    ) -> Result {
        let k = &self.p.skills[ctx.skill - 1];
        let actor = (1..=self.p.actors.len()).contains(&ctx.owner);
        let inputs = if actor {
            if ctx.input == NONE {
                Vec::new()
            } else {
                vec![ctx.input]
            }
        } else {
            self.object_inputs(ctx, callback)
        };
        let mut run = Cast {
            ctx,
            callback,
            forced,
            exclusive_fired: false,
            scope: Box::new(Scope {
                board: self.cast_board(ctx, inherit),
                inputs,
                timeline: Some(Box::new(Timeline::new(k.timeline.len()))),
                ..Scope::default()
            }),
            paid: skip_cost,
            boundary: false,
            began: self.w.frame,
        };
        self.reserve_cooldown(ctx, true);
        if actor {
            self.w.members[ctx.owner - 1].ability.active = Some(ctx);
            self.w.members[ctx.owner - 1].ability.current_frame = 0.;
        }
        if !skip_cost {
            self.check_cost(ctx)
        }
        self.trace_sequence_resets(
            ctx,
            &run.scope,
            k.timeline.iter().map(|interval| interval.pc),
        );
        let source = if actor && ctx.cast > 0 {
            self.w.casts[ctx.cast].source
        } else if !actor {
            self.object_cast_producer(ctx, callback)
        } else {
            CastOrigin::default()
        };
        self.log.record(
            self.w.frame,
            Event::Start {
                owner: ctx.owner,
                cast: ctx.cast,
                skill: ctx.skill,
                cause: source.producer,
                action_cast: source.cast,
                action_origin: source.origin,
            },
        );
        if let Some(Window {
            triggers: Some(triggers),
            assign,
            ..
        }) = pending
        {
            targets::set(&mut run.scope.groups, self.p.trigger_key, triggers.clone());
            if let Some(values) = assign {
                run.scope.board.extend(values)
            }
        }
        if let Some(strategy) = &k.smart {
            let targets = self.smart_targets(ctx.owner, strategy, pending);
            targets::set(&mut run.scope.groups, self.p.smart_key, targets);
        }
        self.prepare_snapshots(ctx, &mut run.scope, &k.snapshots)?;
        let active = self.tick_skill(&mut run, 0., true)?;
        if actor {
            self.center_skill_started(ctx.owner, self.native_type(ctx.owner, k.id))?;
            if self.native_type(ctx.owner, k.id) == Native::attack
                && k.category != Category::plungingAttack
            {
                let chain = &mut self.w.members[ctx.owner - 1].chain;
                chain.committed = false;
                chain.target = k.id;
                if active && k.record == 0. {
                    self.record_attack(ctx.owner, ctx.skill, 0.)
                }
            }
            self.begin_boundary(&mut run, !active);
        }
        if active {
            self.w.skills.running.push(run)
        }
        Ok(())
    }

    pub fn advance_skill(&mut self, owner: usize) -> Result {
        let time = self.w.time.frame_time(owner);
        self.advance_plunge(owner, time.entity)?;
        self.tick_buffs_with_time(owner, time)?;
        self.advance_cast(owner, None, time.entity, time.global, time.cooldown_frames)?;
        self.recycle(owner)
    }

    pub fn advance_host(&mut self, owner: usize, callback: Option<usize>) -> Result {
        self.advance_cast(owner, callback, self.object_delta(owner), 0., 0.)
    }

    fn advance_cast(
        &mut self,
        owner: usize,
        callback: Option<usize>,
        delta: f64,
        global: f64,
        elapsed: f64,
    ) -> Result {
        let actor = (1..=self.p.actors.len()).contains(&owner);
        let mut order = 0;
        if let Some(i) = self.w.skills.position(owner, callback) {
            order = self.p.skills[self.w.skills.running[i].ctx.skill - 1].order;
            if actor {
                self.advance_cooldowns(owner, elapsed, 0, order)?
            }
            let mut run = self.w.skills.running.remove(i);
            let dt = if run.began == self.w.frame { 0. } else { delta };
            if self.tick_skill(&mut run, dt, false)? {
                if actor {
                    self.record_attack(owner, run.ctx.skill, run.scope.local_frame)
                }
                self.w.skills.running.push(run)
            }
        }
        if actor {
            self.advance_cooldowns(owner, elapsed, order, usize::MAX)?;
            self.advance_boundaries(owner, delta * 30.);
            let chain = &mut self.w.members[owner - 1].chain;
            if chain.countdown {
                chain.remaining -= global * 30.;
                if chain.remaining <= 0.0003 {
                    chain.countdown = false;
                    chain.offset = 0;
                    chain.trigger = 0;
                }
            }
            self.advance_slots(owner, global)?;
            self.flush_post_skill(owner)?;
        }
        Ok(())
    }

    fn record_attack(&mut self, owner: usize, skill: usize, frame: f64) {
        let k = &self.p.skills[skill - 1];
        if self.native_type(owner, k.id) != Native::attack
            || k.category == Category::plungingAttack
            || self.w.members[owner - 1].chain.committed
            || k.record < 0.
            || frame + 0.0003 < k.record
        {
            return;
        }
        let Some(seq) = self.attack_sequence(owner) else {
            return;
        };
        let next = seq
            .iter()
            .position(|&v| v == k.id)
            .map_or(0, |pos| (pos + 1) % seq.len());
        self.w.members[owner - 1].chain = AttackChain {
            target: seq[next],
            committed: true,
            ..AttackChain::default()
        };
    }

    pub fn create_offset(&mut self, owner: usize, trigger: usize, duration: f64, countdown: bool) {
        if self.w.members[owner - 1].chain.target == 0 || duration < 0. {
            return;
        }
        let registration = self.w.next_registration();
        let chain = &mut self.w.members[owner - 1].chain;
        chain.offset = chain.target;
        chain.registration = registration;
        chain.trigger = trigger;
        chain.remaining = duration;
        chain.countdown = countdown;
    }

    fn try_buff_cast(
        &mut self,
        c: Context,
        previous: Option<(Context, Option<bool>)>,
    ) -> Result<bool> {
        let k = &self.p.skills[c.skill - 1];
        let Some(ref route) = k.buff_cast else {
            return Ok(false);
        };
        if route.categories.as_ref().is_some_and(|types| {
            previous
                .is_none_or(|(prior, _)| !types.contains(&self.p.skills[prior.skill - 1].category))
        }) || (route.locked && previous.is_none_or(|(_, interrupt)| interrupt != Some(false)))
            || (!route.cast && previous.is_none())
        {
            return Ok(false);
        }
        let mut scope = Scope {
            board: self.cast_board(c, None),
            // 旁路动作的执行快照属于当前技能，动作与条件回执仍属于输入的候选技能。
            route_cast: c.cast,
            ..Default::default()
        };
        let ctx = if route.cast {
            c
        } else {
            Context {
                cast: previous.unwrap().0.cast,
                origin: self.w.casts[c.cast].origin,
                ..c
            }
        };
        if route.condition != 0 && !self.execute(ctx, &mut scope, route.condition)? {
            self.close_scope(&mut scope, c.owner)?;
            return Ok(false);
        }
        self.reserve_cooldown(c, false);
        self.with_processing_cast(route.cast.then_some(c), |engine| {
            if route.cast {
                engine.skill_signal(c, Signal::beforeCastSkill)?;
                engine.payment(c, engine.w.frame < 0, true)?;
            }
            engine.instant(ctx, &mut scope, route.entry)?;
            engine.close_scope(&mut scope, c.owner)?;
            engine.log.record(
                engine.w.frame,
                Event::BuffCast {
                    cast: c.cast,
                    as_skill: route.cast,
                },
            );
            engine.w.casts[c.cast].switched_to_buff = true;
            if route.cast {
                engine.skill_signal(c, Signal::skillEnd)?
            }
            Ok(true)
        })
    }

    pub fn start_operator_skill(&mut self, c: Context, request: CastRequest<'_>) -> Result {
        let (pending, skip, immediate, forced) = match request {
            CastRequest::Immediate(window) => (window, false, true, true),
            CastRequest::Player(window) => (window, false, true, false),
            CastRequest::Queued { skip_cost } => (None, skip_cost, false, false),
        };
        let actor = c.owner;
        let prior = self
            .w
            .skills
            .current(actor)
            .map(|run| (run.ctx, self.can_interrupt(run)));
        if immediate && self.try_buff_cast(c, prior)? {
            return Ok(());
        }
        let k = &self.p.skills[c.skill - 1];
        if !self.is_plunge_stage(actor, c.cast) {
            self.cancel_plunge(actor);
        }
        if let Some((old, _)) = prior {
            let attack = self.native_type(actor, self.p.skills[old.skill - 1].id) == Native::attack;
            if actor == self.w.main
                && k.preserve
                && self.p.skill_rules.dash.is_some()
                && (attack || self.w.members[actor - 1].chain.offset != 0)
            {
                self.create_offset(actor, k.transition, self.p.offset_frames, false);
            }
            self.interrupt(actor, c.cast, false)?;
        }
        self.with_processing_cast(immediate.then_some(c), |engine| {
            engine.skill_signal(c, Signal::beforeCastSkill)
        })?;
        if !k.preserve
            && !matches!(
                self.native_type(actor, k.id),
                Native::attack | Native::dodge
            )
        {
            self.w.members[actor - 1].chain = AttackChain::default();
        }
        self.begin_prepared(c, None, pending, None, skip, forced)
    }

    pub fn post_skill(&mut self, c: Context, s: &Scope, pc: usize) -> Result<bool> {
        let Op::PostSkill {
            ref caster,
            ref input,
            skill,
            variable,
            inherit,
            skip,
            check,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let owner = if let Some(caster) = caster {
            let Some(id) = self
                .targets(c, s, caster)?
                .into_iter()
                .find(|&n| !is_point(n))
            else {
                return Ok(false);
            };
            id
        } else {
            c.source
        };
        let key = if variable == 0 {
            skill
        } else {
            self.lookup_text(c, &s.board, variable)
                .ok_or(Fault::Unsupported("deferred skill id is not bound"))?
        };
        let input = self.targets(c, s, input)?.first().copied().unwrap_or(NONE);
        let inherited = if inherit {
            if c.cast == 0 {
                return Err(Fault::Unsupported(
                    "deferred skill inheritance has no source",
                ));
            }
            c.cast
        } else {
            0
        };
        let entity = owner > self.p.actors.len() && self.w.objects.get(owner).is_some();
        let skill = if entity {
            self.child_program(owner, key)?
        } else {
            self.native_binding(owner, key)
                .filter(|d| d.program != 0)
                .ok_or(Fault::Unsupported("deferred skill is not uniquely bound"))?
                .program
        };
        let request = DeferredCast {
            skill,
            input,
            inherited,
            source: c.into(),
            skip_cost: skip,
            require_castable: check,
        };
        if entity {
            self.request_entity_skill(owner, request)?;
        } else {
            let ability = &mut self.w.members[owner - 1].ability;
            ability.request_serial += 1;
            ability.request = Some(request);
        }
        self.reserve_affixes(owner, inherited);
        Ok(true)
    }

    fn flush_post_skill(&mut self, owner: usize) -> Result {
        let Some(request) = self.w.members[owner - 1].ability.request.take() else {
            return Ok(());
        };
        if request.require_castable
            && self.w.skills.iter().any(|run| {
                run.ctx.owner == owner
                    && run.ctx.skill == request.skill
                    && run.ctx.cast != 0
                    && !self.w.casts[run.ctx.cast].is_player_input()
            })
        {
            self.resolve_perfect(owner);
            return Ok(());
        }
        let cast = self.new_cast(owner, request.skill, 0);
        self.prepare_operator_identity(cast, owner, request.inherited);
        let record = &mut self.w.casts[cast];
        record.source = request.source;
        let ctx = Context {
            cast,
            skill: request.skill,
            input: request.input,
            ..Context::actor(owner)
        };
        self.start_operator_skill(
            ctx,
            CastRequest::Queued {
                skip_cost: request.skip_cost,
            },
        )?;
        self.resolve_perfect(owner);
        Ok(())
    }
}

impl Engine<'_> {
    pub fn skill_matches(
        &self,
        owner: usize,
        program: usize,
        types: &[usize],
        additional: Option<bool>,
    ) -> bool {
        self.p.skills.get(program.wrapping_sub(1)).is_some_and(|k| {
            // 追加战技筛选只作用于运行时仍为 NormalSkill 的技能，替换槽位可改变该类型。
            types.contains(&k.category)
                && additional.is_none_or(|expected| {
                    let native = match self.native_type(owner, k.id) {
                        0 => k.native,
                        current => current,
                    };
                    native != Native::normalSkill || k.additional == expected
                })
        })
    }
    pub fn event_skill(&self, event: Payload) -> Option<&Skill> {
        if let Some(program) = event.skill_program() {
            return self.p.skills.get(program - 1);
        }
        let root = self.w.casts.root(event.cast)?;
        self.p.skills.get(root.skill.wrapping_sub(1))
    }
    pub fn adopt_event_skill(&mut self, c: Context, s: &mut Scope) -> bool {
        let event = s.payload;
        if event.skill_program().is_none() || event.cast == 0 {
            return false;
        }
        if let Producer::Buff(id) = c.producer {
            if let Some(buff) = self.w.buffs.live_mut(id) {
                buff.ctx.adopt_cast(event.cast);
                s.adopted_cast = Some(event.cast);
            }
        } else if c.skill != 0 && c.cast != 0 && c.cast != event.cast {
            self.w.casts.inherit(c.cast, event.cast);
            self.report_identity(c.cast);
        }
        true
    }
}
