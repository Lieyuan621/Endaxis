use super::*;

#[derive(Default, Clone)]
pub struct Ability {
    slots: Vec<SlotState>,
    types: Vec<(usize, usize)>,
    replacements: Vec<ReplacementState>,
    modes: Vec<(usize, usize)>,
    mode_revision: usize,
    mappings: Vec<Mapping>,
    pub inherited: Option<(usize, usize)>,
    pub request: Option<DeferredCast>,
    pub active: Option<Context>,
    pub current_frame: f64,
    pub request_serial: usize,
    pub dash_limit: Option<usize>,
    pub gait_count: usize,
    pub gait_blocks: bool,
    pub cooldowns: Vec<Option<f64>>,
    pub cooldown_reservations: Vec<(usize, usize, f64)>,
    pub cooldown_starts: Vec<(usize, i32)>,
    pub boundaries: Vec<inputs::Block>,
    pub plunge: Option<plunge::Plunge>,
    pub jump: Option<plunge::FreeJump>,
}

#[derive(Clone)]
struct SlotState {
    key: usize,
    current: usize,
    cache: Option<f64>,
}

#[derive(Clone)]
struct ReplacementState {
    id: usize,
    slot: usize,
    revert: usize,
    inherit: bool,
    remaining: Option<f32>,
}

#[derive(Clone)]
struct Mapping {
    id: usize,
    skill: usize,
    cast: Option<usize>,
    cache: Option<f64>,
    expire: bool,
}

// 缓存的按压只跟随选中时的映射。相同技能再次登记后，原按压不应复活。
#[derive(Clone, Copy)]
pub enum RouteOwner {
    Registration(usize),
    Offset(usize),
    Mode(usize),
}

#[derive(Clone, Copy)]
pub struct AttackRoute {
    pub skill: usize,
    pub binding: Option<RouteOwner>,
    pub cache: Option<f64>,
}
impl AttackRoute {
    pub fn fixed(skill: usize) -> Self {
        Self {
            skill,
            binding: None,
            cache: None,
        }
    }
}

#[derive(Clone)]
pub struct Registration {
    pub interval: usize,
    pub pc: usize,
    pub actor: usize,
    pub kind: Release,
}

#[derive(Clone)]
pub enum Release {
    RestoreSlot(usize),
    Mode {
        layer: usize,
        current: usize,
        previous: usize,
    },
    Mapping {
        id: usize,
        clear: bool,
    },
    Inherit(usize),
    Gait,
    MultiDash,
    Restriction {
        id: usize,
        ctx: Context,
        clear: bool,
    },
    Global(usize),
    Ring(usize),
    Semantic(usize),
    Affix(usize),
    TagWatch(usize),
}

impl Scope {
    pub fn track(&mut self, pc: usize, actor: usize, kind: Release) {
        self.skill_actions.push(Registration {
            interval: self.interval,
            pc,
            actor,
            kind,
        });
    }
}

pub fn fallback_type(category: usize) -> usize {
    match category {
        Category::basicAttack | Category::plungingAttack => Native::attack,
        Category::finisher => Native::breakingAttack,
        Category::battleSkill => Native::normalSkill,
        Category::comboSkill => Native::comboSkill,
        Category::dodge => Native::dodge,
        _ => Native::ultimateSkill,
    }
}

pub fn priority(native: usize) -> usize {
    match native {
        Native::attack => 1,
        Native::breakingAttack | Native::normalSkill | Native::extraActiveSkill => 2,
        Native::attachSkill => 4,
        Native::comboSkill => 5,
        Native::dodge => 6,
        Native::ultimateSkill => 7,
        _ => 0,
    }
}

impl Ability {
    pub fn new(a: &Actor) -> Self {
        Self {
            cooldowns: a
                .catalog
                .iter()
                .map(|binding| binding.base_period(a))
                .collect(),
            slots: a
                .slots
                .iter()
                .map(|slot| SlotState {
                    key: slot.key,
                    current: slot.skill,
                    cache: None,
                })
                .collect(),
            modes: a
                .modes
                .iter()
                .filter(|m| m.active)
                .map(|m| (m.layer, m.key))
                .collect(),
            types: a
                .catalog
                .iter()
                .map(|d| {
                    (
                        d.skill,
                        if d.native != 0 {
                            d.native
                        } else {
                            fallback_type(d.category)
                        },
                    )
                })
                .collect(),
            ..Self::default()
        }
    }

    fn mode(&mut self, layer: usize, key: usize) -> usize {
        let old = if let Some((_, value)) = self.modes.iter_mut().find(|(k, _)| *k == layer) {
            std::mem::replace(value, key)
        } else {
            self.modes.push((layer, key));
            0
        };
        if old != key {
            self.mode_revision += 1;
        }
        old
    }
}

impl Engine<'_> {
    pub fn next_registration(&mut self) -> usize {
        self.w.next_registration += 1;
        self.w.next_registration
    }

    pub fn skill_binding(&self, owner: usize, key: usize) -> Option<&SkillBinding> {
        self.p
            .actors
            .get(owner.checked_sub(1)?)?
            .catalog
            .iter()
            .find(|def| def.skill == key)
    }

    pub fn native_type(&self, owner: usize, key: usize) -> usize {
        self.w
            .members
            .get(owner.wrapping_sub(1))
            .and_then(|m| m.ability.types.iter().find(|t| t.0 == key))
            .map_or(0, |t| t.1)
    }

    pub fn native_binding(&self, owner: usize, transition: usize) -> Option<&SkillBinding> {
        let mut found = self
            .p
            .actors
            .get(owner.checked_sub(1)?)?
            .catalog
            .iter()
            .filter(|def| def.transition == transition);
        let first = found.next()?;
        found.next().is_none().then_some(first)
    }

    pub fn change_type(&mut self, owner: usize, skill: usize, native: usize) -> Result {
        let def = self
            .w
            .members
            .get_mut(owner.wrapping_sub(1))
            .and_then(|m| m.ability.types.iter_mut().find(|v| v.0 == skill))
            .ok_or(Fault::Unsupported("native skill type target"))?;
        def.1 = native;
        Ok(())
    }

    pub fn skill_slot(&self, owner: usize, key: usize) -> Option<&SkillSlot> {
        self.p
            .actors
            .get(owner.checked_sub(1)?)?
            .slots
            .iter()
            .find(|slot| slot.stable.contains(&key) || slot.variants.contains(&key))
    }

    pub fn current_slot(&self, owner: usize, slot: usize) -> Option<usize> {
        self.w
            .members
            .get(owner.checked_sub(1)?)?
            .ability
            .slots
            .iter()
            .find(|s| s.key == slot)
            .map(|s| s.current)
    }

    pub fn player_slot(&self, owner: usize, category: usize) -> Option<usize> {
        self.player_slot_state(owner, category).map(|(key, _)| key)
    }

    pub fn player_slot_state(&self, owner: usize, category: usize) -> Option<(usize, Option<f64>)> {
        let slot = self
            .p
            .actors
            .get(owner.checked_sub(1)?)?
            .slots
            .iter()
            .find(|s| s.routed && s.category == category)?;
        let state = self.w.members[owner - 1]
            .ability
            .slots
            .iter()
            .find(|s| s.key == slot.key)?;
        Some((state.current, state.cache))
    }

    pub fn change_slot(
        &mut self,
        owner: usize,
        key: usize,
        target: usize,
        inherit: bool,
        cache: Option<f64>,
        reverting: bool,
    ) -> Result {
        let def = self
            .skill_slot(owner, target)
            .filter(|s| s.key == key)
            .ok_or(Fault::Unsupported("skill is not a member of this slot"))?;
        let category = def.category;
        let previous = self
            .current_slot(owner, key)
            .ok_or(Fault::Unsupported("unregistered skill slot"))?;
        let progress = if inherit && previous != target {
            self.inherit_cooldown(owner, previous, target)?
        } else {
            -1.
        };
        if !reverting && category != Category::basicAttack {
            self.change_type(owner, target, fallback_type(category))?;
        }
        let slot = self.w.members[owner - 1]
            .ability
            .slots
            .iter_mut()
            .find(|s| s.key == key)
            .unwrap();
        slot.current = target;
        slot.cache = cache;
        self.log.record(
            self.w.frame,
            Event::SlotChanged {
                owner,
                key,
                target,
                previous,
                inherit,
                progress,
            },
        );
        Ok(())
    }

    // 到期和动作结束都可能撤销同一替换。按登记号查找，避免已失效的动作覆盖新槽位。
    fn finish_slot(&mut self, owner: usize, handle: usize) -> Result {
        let replacements = &mut self.w.members[owner - 1].ability.replacements;
        if let Some(i) = replacements.iter().position(|v| v.id == handle) {
            let r = replacements.remove(i);
            self.change_slot(owner, r.slot, r.revert, r.inherit, None, true)?;
        }
        Ok(())
    }

    pub fn advance_slots(&mut self, owner: usize, dt: f64) -> Result {
        let items = &mut self.w.members[owner - 1].ability.replacements;
        let mut ended = Vec::new();
        for r in items.iter_mut().rev() {
            if let Some(seconds) = r.remaining.as_mut() {
                if *seconds > 1e-5 {
                    *seconds -= dt as f32;
                    if *seconds <= 1e-5 {
                        ended.push(r.id)
                    }
                }
            }
        }
        for id in ended {
            self.finish_slot(owner, id)?
        }
        Ok(())
    }

    fn release_skill_action(&mut self, a: Registration) -> Result {
        let actor = a.actor;
        match a.kind {
            Release::RestoreSlot(id) => self.finish_slot(actor, id)?,
            Release::Mode {
                layer,
                current,
                previous,
            } => {
                let m = &mut self.w.members[actor - 1];
                if m.ability.modes.contains(&(layer, current)) && previous != current {
                    m.ability.mode(layer, previous);
                    m.chain = AttackChain::default();
                }
            }
            Release::Mapping { id, clear } => {
                let m = &mut self.w.members[actor - 1];
                m.ability.mappings.retain(|item| item.id != id);
                if clear {
                    m.chain.target = 0
                }
            }
            Release::Inherit(id) => {
                let active = &mut self.w.members[actor - 1].ability.inherited;
                if active.is_some_and(|(token, _)| token == id) {
                    *active = None
                }
            }
            Release::Gait => {
                let d = &mut self.w.members[actor - 1].ability;
                d.gait_count = d.gait_count.saturating_sub(1);
                if d.gait_count == 0 {
                    d.gait_blocks = false
                }
            }
            Release::MultiDash => self.w.members[actor - 1].ability.dash_limit = None,
            Release::Restriction { id, ctx, clear } => self.end_restriction(actor, id, ctx, clear),
            Release::Global(id) => self.end_party(id)?,
            Release::Ring(id) => self.unregister_ring(id),
            Release::Semantic(id) => self.unregister_semantic(id),
            Release::Affix(id) => self.w.affixes.retain(|binding| binding.order != id),
            Release::TagWatch(id) => self.unwatch(id),
        }
        Ok(())
    }

    pub fn close_skill_actions(&mut self, scope: &mut Scope, interval: usize) -> Result {
        let mut i = 0;
        while i < scope.skill_actions.len() {
            if interval == 0 || scope.skill_actions[i].interval == interval {
                self.release_skill_action(scope.skill_actions.remove(i))?;
            } else {
                i += 1
            }
        }
        Ok(())
    }

    pub fn release_previous(&mut self, scope: &mut Scope, pc: usize) -> Result {
        while let Some(i) = scope
            .skill_actions
            .iter()
            .position(|a| a.interval == scope.interval && a.pc == pc)
        {
            self.release_skill_action(scope.skill_actions.remove(i))?;
        }
        Ok(())
    }

    pub fn slot_action(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result {
        let owner = if (1..=self.p.actors.len()).contains(&c.owner) {
            c.owner
        } else {
            c.source
        };
        if !(1..=self.p.actors.len()).contains(&owner) {
            return Err(Fault::Unsupported("skill action requires an operator"));
        }
        match &self.p.code[pc - 1].op {
            Op::ChangeSlot {
                change,
                scoped,
                linked,
                duration,
            } => {
                let key = change.slot;
                if !*scoped {
                    return self.change_slot(
                        owner,
                        key,
                        change.target,
                        change.inherit,
                        change.cache,
                        false,
                    );
                }
                let remaining = duration
                    .map(|v| self.read(c, &s.board, v))
                    .transpose()?
                    .map(|n| n as f32);
                // 同槽后来的替换先撤销旧登记，再读取本次操作的还原目标。
                if let Some(active) = self.w.members[owner - 1]
                    .ability
                    .replacements
                    .iter()
                    .find(|r| r.slot == key)
                {
                    self.finish_slot(owner, active.id)?;
                }
                let revert = if change.revert != 0 {
                    change.revert
                } else {
                    self.current_slot(owner, key)
                        .ok_or(Fault::Unsupported("skill slot missing"))?
                };
                self.change_slot(owner, key, change.target, change.inherit, None, false)?;
                let id = self.next_registration();
                self.w.members[owner - 1]
                    .ability
                    .replacements
                    .push(ReplacementState {
                        id,
                        slot: key,
                        revert,
                        inherit: change.inherit,
                        remaining,
                    });
                if *linked {
                    s.track(pc, owner, Release::RestoreSlot(id))
                }
            }
            Op::ActionMode { mode } => {
                self.release_previous(s, pc)?;
                let layer = self.p.actors[owner - 1]
                    .modes
                    .iter()
                    .find(|m| m.key == *mode)
                    .ok_or(Fault::Unsupported("unknown player mode"))?
                    .layer;
                let m = &mut self.w.members[owner - 1];
                let previous = m.ability.mode(layer, *mode);
                if previous != *mode {
                    m.chain = AttackChain::default()
                }
                s.track(
                    pc,
                    owner,
                    Release::Mode {
                        layer,
                        current: *mode,
                        previous,
                    },
                );
            }
            Op::SkillType { skill, category } => self.change_type(owner, *skill, *category)?,
            Op::Basic {
                skills,
                local,
                clear,
                cache,
                expire,
            } => {
                self.release_previous(s, pc)?;
                let cache = cache.map(|v| self.read(c, &s.board, v)).transpose()?;
                for &skill in skills {
                    let id = self.next_registration();
                    self.w.members[owner - 1].ability.mappings.push(Mapping {
                        id,
                        skill,
                        cast: local.then_some(c.cast),
                        cache,
                        expire: *expire,
                    });
                    s.track(pc, owner, Release::Mapping { id, clear: *clear });
                }
            }
            Op::MultiDash { count } => {
                let n = self.read(c, &s.board, *count)?.trunc();
                self.w.members[owner - 1].ability.dash_limit = Some(if n < 0. {
                    i32::MAX as usize
                } else {
                    n as usize
                });
                s.track(pc, owner, Release::MultiDash);
            }
            Op::Gait { sprint } => {
                let state = &mut self.w.members[owner - 1].ability;
                state.gait_count += 1;
                state.gait_blocks = !sprint;
                s.track(pc, owner, Release::Gait);
            }
            Op::InheritAttack => {
                if c.cast == 0 {
                    return Err(Fault::Unsupported("attack inheritance origin"));
                }
                if !s
                    .skill_actions
                    .iter()
                    .any(|a| a.pc == pc && a.interval == s.interval)
                {
                    let id = self.next_registration();
                    self.w.members[owner - 1]
                        .ability
                        .inherited
                        .get_or_insert((id, c.cast));
                    s.track(pc, owner, Release::Inherit(id));
                }
            }
            _ => unreachable!(),
        }
        Ok(())
    }

    // 普攻映射按 Buff、当前技能、接续偏移、模式、默认值依次选择。同级取最先登记的一项。
    pub fn basic_route(&self, owner: usize, current_cast: Option<usize>) -> AttackRoute {
        let m = &self.w.members[owner - 1];
        let a = &self.p.actors[owner - 1];
        let mappings = &m.ability.mappings;
        let mapping = mappings
            .iter()
            .find(|v| v.cast.is_none())
            .or_else(|| mappings.iter().find(|v| v.cast == current_cast));
        if let Some(mapping) = mapping {
            return AttackRoute {
                skill: self
                    .native_binding(owner, mapping.skill)
                    .map_or(0, |b| b.skill),
                binding: mapping
                    .expire
                    .then_some(RouteOwner::Registration(mapping.id)),
                cache: mapping.cache,
            };
        }
        if m.chain.offset != 0 {
            return AttackRoute {
                skill: m.chain.offset,
                binding: Some(RouteOwner::Offset(m.chain.registration)),
                cache: None,
            };
        }
        for &(_, key) in &m.ability.modes {
            if let Some(mode) = a.modes.iter().find(|v| v.key == key && v.attack != 0) {
                return AttackRoute {
                    skill: self
                        .native_binding(owner, mode.attack)
                        .map_or(0, |b| b.skill),
                    binding: mode
                        .expire
                        .then_some(RouteOwner::Mode(m.ability.mode_revision)),
                    cache: mode.cache,
                };
            }
        }
        AttackRoute::fixed(a.basic)
    }

    pub fn valid_attack_route(&self, owner: usize, route: AttackRoute) -> bool {
        let m = &self.w.members[owner - 1];
        match route.binding {
            Some(RouteOwner::Registration(id)) => m.ability.mappings.iter().any(|r| r.id == id),
            Some(RouteOwner::Offset(id)) => m.chain.offset != 0 && m.chain.registration == id,
            Some(RouteOwner::Mode(revision)) => m.ability.mode_revision == revision,
            None => true,
        }
    }

    pub fn attack_sequence(&self, owner: usize) -> Option<&[usize]> {
        let a = &self.p.actors[owner - 1];
        let mut sequences = self.w.members[owner - 1]
            .ability
            .modes
            .iter()
            .filter_map(|&(_, key)| a.modes.iter().find(|v| v.key == key)?.chain.as_deref());
        let first = sequences.next().unwrap_or(&a.chain);
        (!first.is_empty() && sequences.all(|s| s == first)).then_some(first)
    }
}
