use super::*;

#[derive(Clone)]
pub struct Window {
    pub slot: usize,
    pub seq: usize,
    pub skill: usize,
    pub frames: f64,
    pub inputs: Vec<usize>,
    pub triggers: Option<Vec<usize>>,
    pub assign: Option<Board>,
}
#[derive(Clone)]
struct Candidates {
    activation: usize,
    owner: usize,
    opened: i32,
    windows: Vec<Window>,
}
#[derive(Clone)]
struct ConditionState {
    board: Board,
    groups: targets::Groups,
}

#[derive(Default, Clone)]
pub(super) struct ComboQueue {
    conditions: Vec<ConditionState>,
    pending: Vec<Candidates>,
    locks: Vec<(usize, f64)>,
    next_sequence: usize,
    rings: Vec<Ring>,
    next_ring: usize,
}

/// 诊断需要同时知道排在首位的窗口和阻塞它的锁。手动输入和录制输入共用同一次查询。
pub(super) struct Front<'a> {
    pub window: Option<(usize, &'a Window)>,
    pub locked: bool,
}

#[derive(Clone)]
struct Ring {
    sequence: usize,
    start: f64,
    early: f64,
    active: f64,
    listening: bool,
    context: Context,
    body: usize,
    board: Board,
    inputs: Vec<usize>,
    groups: targets::Groups,
    payload: Payload,
}
impl Ring {
    fn perfect(&self, remaining: f64) -> bool {
        let elapsed = self.start - remaining;
        elapsed >= self.early && elapsed <= self.early + self.active
    }
}

pub struct Selection {
    pub window: Window,
    previous: Vec<usize>,
}

impl ComboQueue {
    pub fn new(rules: &[Combo]) -> Self {
        let conditions = rules
            .iter()
            .map(|rule| {
                let mut board = Board::defaults(&rule.initial, 0);
                board.apply_text(&rule.text);
                ConditionState {
                    board,
                    groups: Vec::new(),
                }
            })
            .collect();
        Self {
            conditions,
            ..Self::default()
        }
    }

    pub fn latest(&self, owner: usize) -> Option<&Window> {
        self.pending
            .iter()
            .find(|q| q.owner == owner)?
            .windows
            .last()
    }

    // 连携锁按登记顺序分隔候选。每段按开窗帧、连携优先级排列，同一干员使用最新窗口。
    pub fn front(&self, actors: &[Actor]) -> Front<'_> {
        let first = self
            .pending
            .iter()
            .filter(|q| !q.windows.is_empty())
            .min_by_key(|q| {
                let locks = self
                    .locks
                    .iter()
                    .take_while(|&&(seq, _)| seq < q.activation)
                    .count();
                (
                    locks,
                    q.opened,
                    actors[q.owner - 1].combo_order,
                    q.activation,
                )
            });
        Front {
            window: first.and_then(|q| q.windows.last().map(|w| (q.owner, w))),
            locked: self
                .locks
                .iter()
                .any(|&(seq, _)| first.is_none_or(|q| seq < q.activation)),
        }
    }

    // 开窗和加锁必须共用登记顺序，完美连携的圆环另行编号。
    fn sequence(&mut self) -> usize {
        let seq = self.next_sequence;
        self.next_sequence += 1;
        seq
    }

    fn open(&mut self, owner: usize, frame: i32, window: Window) {
        if let Some(record) = self.pending.iter_mut().find(|q| q.owner == owner) {
            if record.windows.is_empty() {
                record.activation = window.seq;
                record.opened = frame;
            }
            record.windows.push(window);
        } else {
            self.pending.push(Candidates {
                owner,
                activation: window.seq,
                opened: frame,
                windows: vec![window],
            });
        }
    }

    fn perfect_operators(&self) -> Vec<usize> {
        let mut owners = Vec::new();
        for ring in &self.rings {
            let owner = ring.context.source;
            if ring.listening && !owners.contains(&owner) {
                owners.push(owner)
            }
        }
        owners.retain(|&owner| {
            let Some(candidate) = self.latest(owner) else {
                return false;
            };
            self.rings
                .iter()
                .rev()
                .find(|r| r.listening && r.context.source == owner)
                .is_some_and(|r| r.perfect(candidate.frames))
        });
        owners
    }
}
impl Engine<'_> {
    fn perfect_changes(&mut self, previous: Vec<usize>) {
        let current = self.w.combo.perfect_operators();
        for &owner in &previous {
            if !current.contains(&owner) {
                self.log.record(
                    self.w.frame,
                    Event::ComboRingChanged {
                        owner,
                        active: false,
                    },
                )
            }
        }
        for &owner in &current {
            if !previous.contains(&owner) {
                self.log.record(
                    self.w.frame,
                    Event::ComboRingChanged {
                        owner,
                        active: true,
                    },
                )
            }
        }
    }

    pub fn unregister_ring(&mut self, id: usize) {
        let previous = self.w.combo.perfect_operators();
        self.w.combo.rings.retain(|r| r.sequence != id);
        self.perfect_changes(previous);
    }

    fn open_window(
        &mut self,
        owner: usize,
        skill: usize,
        slot: usize,
        inputs: Vec<usize>,
        triggers: Option<Vec<usize>>,
        assign: Option<Board>,
    ) {
        let previous = self.w.combo.perfect_operators();
        let frames = self.p.combo_duration;
        let seq = self.w.combo.sequence();
        self.w.combo.open(
            owner,
            self.w.frame,
            Window {
                seq,
                skill,
                slot,
                inputs,
                triggers,
                assign,
                frames,
            },
        );
        self.log.record(
            self.w.frame,
            Event::ComboOpened {
                owner,
                sequence: seq,
                skill,
                frames,
            },
        );
        self.perfect_changes(previous);
    }

    pub fn combo_event(&mut self, signal: usize, payload: Payload) -> Result {
        for (idx, sub) in self.p.combos.iter().enumerate() {
            if sub.event != signal {
                continue;
            }
            let current = self
                .current_slot(sub.owner, sub.slot)
                .ok_or(Fault::Unsupported("combo condition slot is unavailable"))?;
            if !self.skill_can_cast(sub.owner, current) {
                continue;
            }
            let input = if sub.input_source {
                payload.source
            } else {
                payload.target
            };
            let trigger = match sub.trigger {
                0 => NONE,
                1 => payload.source,
                _ => payload.target,
            };
            if input == BATTLE || trigger == BATTLE {
                continue;
            }
            let c = Context {
                input,
                origin: sub.origin,
                ..Context::actor(sub.owner)
            };
            let mut scope = Scope {
                board: self.w.combo.conditions[idx].board.clone(),
                groups: self.w.combo.conditions[idx].groups.clone(),
                inputs: vec![input],
                payload,
                ..Default::default()
            };
            if trigger != NONE {
                targets::set(&mut scope.groups, self.p.trigger_key, vec![trigger])
            }
            let call = self.trace.as_ref().map(|t| t.borrow_mut().begin_call());
            let passed = self.instant(c, &mut scope, sub.entry)?;
            if let (Some(trace), Some(call)) = (&self.trace, call) {
                trace.borrow_mut().end_call(call, passed);
            }
            self.w.combo.conditions[idx].board = scope.board;
            scope.groups.retain(|v| v.0 != self.p.trigger_key);
            self.w.combo.conditions[idx].groups = scope.groups;
            if !passed {
                continue;
            }
            let assign = sub
                .capture
                .then(|| self.w.combo.conditions[idx].board.clone());
            self.open_window(
                sub.owner,
                sub.skill,
                sub.slot,
                vec![input],
                (trigger != NONE).then(|| vec![trigger]),
                assign,
            );
        }
        Ok(())
    }

    pub fn combo_action(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        match &self.p.code[pc - 1].op {
            Op::ComboWindow {
                skill,
                owner,
                context,
                input,
                trigger,
            } => {
                let target = if let Some(selector) = owner {
                    self.first_entity(c, s, selector)?
                } else if *context != 0 {
                    self.group(s, *context)
                        .unwrap_or_default()
                        .iter()
                        .copied()
                        .find(|&v| !is_point(v))
                } else {
                    Some(c.source)
                };
                let Some(actor) = target.filter(|n| (1..=self.p.actors.len()).contains(n)) else {
                    return Ok(owner.is_none());
                };
                let current = if *skill != 0 {
                    *skill
                } else {
                    self.player_slot(actor, Category::comboSkill)
                        .ok_or(Fault::Unsupported("no current combo slot"))?
                };
                if owner.is_some() {
                    if !self.skill_can_cast(actor, current) {
                        return Ok(false);
                    }
                    let slot = self
                        .skill_slot(actor, current)
                        .ok_or(Fault::Unsupported("unknown combo slot"))?
                        .key;
                    let targets = self.targets(
                        c,
                        s,
                        input
                            .as_ref()
                            .ok_or(Fault::Unsupported("combo input targets"))?,
                    )?;
                    let triggers = trigger
                        .as_ref()
                        .map(|t| self.targets(c, s, t))
                        .transpose()?;
                    self.open_window(actor, current, slot, targets, triggers, None);
                } else {
                    self.open_window(actor, current, 0, Vec::new(), None, None);
                }
            }
            Op::ComboLock { duration } => {
                let seconds = self.read(c, &s.board, *duration)?;
                if !seconds.is_finite() {
                    return Err(Fault::Unsupported("invalid combo lock duration"));
                }
                if seconds > 0. {
                    let seq = self.w.combo.sequence();
                    self.w.combo.locks.push((seq, seconds * 30.));
                    self.log
                        .record(self.w.frame, Event::ComboLockQueued { sequence: seq });
                }
            }
            Op::ComboRing {
                early,
                active,
                body,
            } => {
                self.release_previous(s, pc)?;
                let early = self.operand(c, &s.board, *early)? as f32 as f64 * 30.;
                let active = self.operand(c, &s.board, *active)? as f32 as f64 * 30.;
                if early < 0. || active < 0. || !early.is_finite() || !active.is_finite() {
                    return Err(Fault::Unsupported("invalid combo ring duration"));
                }
                let previous = self.w.combo.perfect_operators();
                let sequence = self.w.combo.next_ring;
                self.w.combo.next_ring += 1;
                let start = self
                    .w
                    .combo
                    .latest(c.source)
                    .map_or(self.p.combo_duration, |w| w.frames);
                self.w.combo.rings.push(Ring {
                    sequence,
                    start,
                    early,
                    active,
                    listening: true,
                    context: c,
                    body: *body,
                    board: s.board.clone(),
                    inputs: s.inputs.clone(),
                    groups: self.snapshot_groups(s),
                    payload: s.payload,
                });
                s.track(pc, c.source, slots::Release::Ring(sequence));
                self.log.record(
                    self.w.frame,
                    Event::ComboRingOpened {
                        owner: c.source,
                        sequence,
                        early,
                        active,
                    },
                );
                self.perfect_changes(previous);
            }
            _ => unreachable!(),
        }
        Ok(true)
    }

    pub fn tick_windows(&mut self) {
        let frames = self.w.time.global_delta() * 30.;
        for (id, remaining) in &mut self.w.combo.locks {
            *remaining -= frames;
            if *remaining < 0. {
                self.log
                    .record(self.w.frame, Event::ComboLockExpired { sequence: *id })
            }
        }
        self.w.combo.locks.retain(|&(_, remaining)| remaining >= 0.);
        let previous = self.w.combo.perfect_operators();
        for record in &mut self.w.combo.pending {
            for window in &mut record.windows {
                window.frames -= frames;
                if window.frames < 0. {
                    self.log.record(
                        self.w.frame,
                        Event::ComboExpired {
                            owner: record.owner,
                            sequence: window.seq,
                            skill: window.skill,
                        },
                    )
                }
            }
            record.windows.retain(|v| v.frames >= 0.);
        }
        self.perfect_changes(previous);
    }

    fn ring_owner(&mut self, c: Context) -> Option<&mut Scope> {
        if let Some(id) = c.producer.buff() {
            self.w.buffs.live_mut(id).map(|b| &mut b.scope)
        } else if c.cast != 0 {
            self.w.skills.cast_scope(c)
        } else {
            None
        }
    }

    // 回调执行期间可能销毁宿主。执行前读取活跃黑板，写回前重新确认同一实例。
    fn trigger_ring(&mut self, ring: Ring) -> Result {
        let c = ring.context;
        let (sequence_owner, board, groups) = self
            .ring_owner(c)
            .map(|s| (s.sequence_owner, s.board.clone(), s.groups.clone()))
            .unwrap_or((Default::default(), ring.board, ring.groups));
        let mut s = Scope {
            sequence_owner,
            inputs: ring.inputs,
            payload: ring.payload,
            board,
            groups,
            ..Default::default()
        };
        self.instant(c, &mut s, ring.body)?;
        if let Some(host) = self.ring_owner(c) {
            host.board = s.board;
            host.groups = s.groups;
        }
        Ok(())
    }

    // 只有明确要求主控受击的条件链才归入木桩无法提供的触发来源。
    fn needs_incoming_attack(&self, actor: usize, skill: usize) -> bool {
        let trigger =
            |target: &Target| matches!(target,Target::Group{key} if *key==self.p.trigger_key);
        let controlled = |a: &Target, b: &Target| trigger(a) && matches!(b, Target::Controlled);
        self.p.combos.iter().any(|sub| {
            if sub.owner != actor || sub.skill != skill || sub.event != Signal::takeDamage {
                return false;
            }
            let mut current = sub.entry;
            let mut requires_controlled = false;
            for _ in 0..=self.p.code.len() {
                if current == 0 {
                    return requires_controlled;
                }
                let node = &self.p.code[current - 1];
                let Op::Test { condition } = &node.op else {
                    return false;
                };
                match condition {
                    Check::Same {
                        first,
                        second,
                        subset: false,
                    } if controlled(first, second) || controlled(second, first) => {
                        requires_controlled = true
                    }
                    Check::Main { target } if trigger(target) => requires_controlled = true,
                    Check::Health { target, .. } if trigger(target) => (),
                    Check::DamageTags { .. } => (),
                    Check::ObjectKind {
                        target: Target::Input,
                        actor: false,
                        enemy: true,
                        entity: false,
                        projectile: false,
                        global: false,
                    } => (),
                    _ => return false,
                }
                current = node.next;
            }
            false
        })
    }

    pub fn combo_start(&mut self, c: Context) -> Result<Option<Selection>> {
        let skill = self.p.skills[c.skill - 1].id;
        let front = self.w.combo.front(&self.p.actors);
        let (expected, key) = front.window.map_or((0, 0), |(owner, w)| (owner, w.skill));
        let reason = if front.locked {
            3
        } else if expected != 0 && expected != c.owner {
            1
        } else {
            0
        };
        let Some(candidate) = self.w.combo.latest(c.owner) else {
            let unmodeled = reason == 0 && self.needs_incoming_attack(c.owner, skill);
            self.log.record(
                self.w.frame,
                Event::ComboMissing {
                    cast: c.cast,
                    expected,
                    skill: key,
                    reason,
                    unmodeled,
                },
            );
            return Ok(None);
        };
        // 直接开窗绑定具体技能。原生条件开窗绑定槽位，允许窗口内发生技能替换。
        let matched = if candidate.slot == 0 {
            candidate.skill == skill
        } else {
            self.skill_slot(c.owner, skill)
                .is_some_and(|s| s.key == candidate.slot)
        };
        if !matched {
            self.log.record(
                self.w.frame,
                Event::ComboMissing {
                    cast: c.cast,
                    expected: c.owner,
                    skill: candidate.skill,
                    reason: 2,
                    unmodeled: false,
                },
            );
            return Ok(None);
        }
        let previous = self.w.combo.perfect_operators();
        let ids: Vec<_> = self
            .w
            .combo
            .rings
            .iter()
            .filter(|r| r.listening && r.context.source == c.owner)
            .map(|r| r.sequence)
            .collect();
        for id in ids {
            let remaining = self
                .w
                .combo
                .latest(c.owner)
                .map_or(self.p.combo_duration, |w| w.frames);
            let Some(ring) = self
                .w
                .combo
                .rings
                .iter_mut()
                .find(|r| r.sequence == id && r.listening)
            else {
                continue;
            };
            let elapsed = ring.start - remaining;
            let succeeded = ring.perfect(remaining);
            if succeeded {
                ring.listening = false
            }
            self.log.record(
                self.w.frame,
                Event::ComboRingPressed {
                    owner: c.owner,
                    sequence: id,
                    elapsed,
                    succeeded,
                    cast: c.cast,
                    identity: self.w.casts[c.cast].serial(),
                },
            );
            if succeeded {
                let item = ring.clone();
                self.trigger_ring(item)?
            }
        }
        let Some(window) = self.w.combo.latest(c.owner).cloned() else {
            self.perfect_changes(previous);
            self.log.record(
                self.w.frame,
                Event::ComboMissing {
                    cast: c.cast,
                    expected: 0,
                    skill: 0,
                    reason: 0,
                    unmodeled: self.needs_incoming_attack(c.owner, skill),
                },
            );
            return Ok(None);
        };
        if reason != 0 {
            self.log.record(
                self.w.frame,
                Event::ComboMissing {
                    cast: c.cast,
                    expected,
                    skill: key,
                    reason,
                    unmodeled: false,
                },
            );
        }
        Ok(Some(Selection { window, previous }))
    }

    pub fn combo_end(&mut self, c: Context, selection: Selection) {
        if let Some(q) = self.w.combo.pending.iter_mut().find(|q| q.owner == c.owner) {
            q.windows.clear()
        }
        self.log.record(
            self.w.frame,
            Event::ComboConsumed {
                owner: c.owner,
                sequence: selection.window.seq,
                skill: self.p.skills[c.skill - 1].id,
            },
        );
        self.perfect_changes(selection.previous);
    }
}
