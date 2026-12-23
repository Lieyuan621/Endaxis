//! 动作选择目标，伤害包冻结参与公式的属性，生命写入随后触发同步事件。
//! 包内修正不写入实体属性表，嵌套命中不会借用外层的即时加成。
use super::*;

impl DamageEvent {
    fn targeting(mut self, target: usize, element: usize) -> Self {
        self.target = target;
        self.data.element = element;
        self
    }

    fn before_calculation(mut self) -> Self {
        self.target = NONE;
        self.cast = 0;
        self.data.category = 0;
        self
    }
}
use attributes::Attribute;
use std::sync::Arc;

// 只有单一爆发标签可以确定元素，多种标签仍然参与爆发伤害计算。
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Burst {
    None = 0,
    Fire = 1,
    Pulse = 2,
    Cryst = 3,
    Natural = 4,
    Mixed = 5,
}

// 保留原标签给事件检查。分类只在构造战斗程序的只读面板时执行一次。
impl DamageTags {
    fn skills(&self) -> [&DamageClass; 4] {
        [&self.normal, &self.skill, &self.combo, &self.ultimate]
    }
    fn bursts(&self) -> [(Burst, &DamageClass); 4] {
        [
            (Burst::Fire, &self.fire_burst),
            (Burst::Pulse, &self.electric_burst),
            (Burst::Cryst, &self.cryo_burst),
            (Burst::Natural, &self.nature_burst),
        ]
    }
    fn abnormalities(&self) -> [&DamageClass; 4] {
        [
            &self.fire_abnormal,
            &self.electric_abnormal,
            &self.cryo_abnormal,
            &self.nature_abnormal,
        ]
    }
    pub fn attributes(&self) -> impl Iterator<Item = usize> + '_ {
        self.skills()
            .into_iter()
            .chain(self.bursts().into_iter().map(|(_, group)| group))
            .chain(self.abnormalities())
            .map(|g| g.attribute)
            .chain(std::iter::once(self.broken))
    }
}
struct Inject {
    broken: bool,
    attribute: usize,
    side: usize,
    zone: usize,
}
pub struct Profile {
    attributes: Vec<Inject>,
    resistance: Option<(usize, usize)>,
    pub supports_weakness: bool,
    pub(super) burst: Burst,
    pub physical: bool,
    ignite: bool,
    finisher: bool,
}
impl Profile {
    pub fn new(keys: &PanelKeys, hit: &Hit) -> Self {
        let t = &keys.damage;
        let has = |tag| hit.tags.contains(&tag);
        let typed = keys.resistances.iter().find(|r| r.element == hit.element);
        let mut attributes = Vec::new();
        let mut add = |attribute, zone| {
            attributes.push(Inject {
                attribute,
                zone,
                broken: attribute == t.broken,
                side: if zone == Zone::vulnerable {
                    Side::defender
                } else {
                    Side::attacker
                },
            })
        };
        if let Some(r) = typed {
            add(r.normal, Zone::normal);
        }
        for group in t.skills() {
            if has(group.tag)
                || (group.tag == t.normal.tag && [t.power, t.plunge, t.dash].into_iter().any(has))
            {
                add(group.attribute, Zone::normal);
            }
        }
        let mut burst = Burst::None;
        for (kind, group) in t.bursts() {
            if has(group.tag) {
                burst = if burst == Burst::None {
                    kind
                } else {
                    Burst::Mixed
                };
                add(group.attribute, Zone::abnormalAndBurst);
            }
        }
        let mut ignite = burst != Burst::None;
        for group in t.abnormalities() {
            if has(group.tag)
                || (group.tag == t.fire_abnormal.tag && has(t.fire_initial))
                || (group.tag == t.cryo_abnormal.tag && has(t.shatter))
            {
                ignite = true;
                add(group.attribute, Zone::abnormalAndBurst);
            }
        }
        add(t.broken, Zone::normal);
        if let Some(r) = typed {
            add(r.enhanced, Zone::enhanced);
            add(r.vulnerability, Zone::vulnerable);
        }
        Self {
            attributes,
            resistance: typed.map(|r| (r.key, r.taken)),
            supports_weakness: has(t.weakness),
            burst,
            ignite,
            finisher: has(t.power),
            physical: [t.crush, t.airborne, t.knock_down, t.fracture]
                .into_iter()
                .any(has),
        }
    }
}
impl Hit {
    pub fn allows_critical(&self) -> bool {
        self.can_critical && !matches!(self.route, DamageRoute::Fixed | DamageRoute::LifeDrain)
    }
}

#[derive(Clone, Copy)]
enum Origin {
    Panel(usize),
    Skill(usize),
    Buff(usize),
    Action,
    Pending,
}

#[derive(Clone, Copy)]
struct Contribution {
    origin: Origin,
    side: usize,
    key: usize,
    slot: Slot,
    value: f64,
    zone: usize,
}

// 即时属性只属于本次命中。公式按实体读值，来源按攻击方或防御方归集。
pub(super) struct Instant {
    pub owner: usize,
    pub attribute: usize,
    pub slot: Slot,
    pub value: f64,
    side: usize,
    origin: Origin,
}

pub(super) fn identity(slot: Slot) -> f64 {
    if matches!(slot, Slot::BaseFinalMultiplier | Slot::FinalMultiplier) {
        1.
    } else {
        0.
    }
}

fn slot_index(slot: Slot) -> usize {
    match slot {
        Slot::BaseAddition => 0,
        Slot::BaseMultiplier => 1,
        Slot::BaseFinalAddition => 2,
        Slot::BaseFinalMultiplier => 3,
        Slot::Addition => 4,
        Slot::Multiplier => 5,
        Slot::FinalAddition => 6,
        Slot::FinalMultiplier => 7,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AttackDetails {
    ValueOnly,
    Live,
    Snapshot,
}

struct AttackPanel {
    attack: f64,
    base: Attribute,
    values: [f64; 4],
    factors: [f64; 4],
    sources: Vec<Contribution>,
}

pub struct AttackSnapshot {
    panel: AttackPanel,
    scale: Cell,
}

#[derive(Clone, Copy)]
struct Zones([[f64; 7]; 2]);
impl Zones {
    fn modify(&mut self, side: usize, zone: usize, amount: f64) {
        let v = &mut self.0[side - 1][zone - 1];
        if zone == Zone::product {
            *v *= 1. + amount
        } else {
            *v += amount
        }
    }
    fn combined(&self) -> [f64; 7] {
        std::array::from_fn(|i| (self.0[0][i] * self.0[1][i]).max(0.))
    }
}

#[derive(Clone, Copy)]
enum AdjustmentSource {
    Scale {
        buff: usize,
        side: usize,
        zone: usize,
        value: f64,
        consumed: bool,
    },
    Multiply {
        buff: usize,
        side: usize,
        value: f64,
    },
}

struct Packet {
    event: DamageEvent,
    skill: usize,
    instant: Vec<Instant>,
    changes: Vec<AdjustmentSource>,
    zones: Zones,
    value: f64,
}
impl Packet {
    fn new(event: DamageEvent, skill: usize) -> Self {
        Self {
            event,
            skill,
            instant: Vec::new(),
            changes: Vec::new(),
            zones: Zones([[1.; 7]; 2]),
            value: 1.,
        }
    }
    fn host(&self, side: usize) -> usize {
        if side == Side::attacker {
            self.event.source
        } else {
            self.event.target
        }
    }
    fn inject(&mut self, m: &InstantModifier, value: f64, origin: Origin) {
        self.instant.push(Instant {
            owner: self.host(m.side),
            attribute: m.attribute,
            slot: m.slot,
            value,
            origin,
            side: m.side,
        });
    }
    fn adjust(&mut self, m: &Adjustment, value: f64, buff: usize, affixed: bool) {
        self.zones.modify(m.side, m.zone, value);
        if value != 0. {
            self.changes.push(AdjustmentSource::Scale {
                buff,
                side: m.side,
                zone: m.zone,
                value,
                consumed: affixed && m.zone == Zone::combo,
            });
        }
    }
}

// 属性值按注册次序求和。来源明细则按静态来源、Buff 实例和本次动作排列。
struct Reader<'a, 'b> {
    engine: &'a Engine<'b>,
    packet: &'a Packet,
    hit: &'a Hit,
    profile: &'a Profile,
    side: usize,
    owner: usize,
    active: Vec<usize>,
}

impl Reader<'_, '_> {
    fn field(&self, key: usize) -> Option<Attribute> {
        self.engine
            .read_field(self.owner, key, true, &self.active, &self.packet.instant)
    }
    fn read(&self, key: usize) -> Result<f64> {
        self.field(key)
            .map(Attribute::value)
            .ok_or(Fault::Unsupported("damage attribute not defined"))
    }
    fn skill(&self) -> Option<&Skill> {
        if self.side != Side::attacker {
            return None;
        }
        self.engine
            .p
            .skills
            .get(self.packet.skill.wrapping_sub(1))
            .filter(|s| s.category != Category::auxiliary)
    }
    fn bonuses(&self, key: usize) -> impl Iterator<Item = &DamageBonus> {
        let category = self.skill().map_or(0, |s| s.category);
        let element = self.hit.element;
        self.engine
            .p
            .actors
            .get(self.owner.wrapping_sub(1))
            .into_iter()
            .flat_map(|a| a.bonuses.iter())
            .filter(move |v| {
                v.key == key
                    && (v.element == 0 || v.element == element)
                    && (v.categories.is_empty() || v.categories.contains(&category))
            })
    }
    fn panel_sources(&self, key: usize, zone: usize, out: &mut Vec<Contribution>) {
        let side = self.side;
        if side == Side::attacker {
            for v in self.bonuses(key).filter(|v| v.source != 0) {
                out.push(Contribution {
                    origin: Origin::Panel(v.source),
                    side,
                    key,
                    slot: Slot::Addition,
                    value: v.value,
                    zone,
                });
            }
            if let Some(skill) = self.skill() {
                let critical = key == self.engine.p.chance_key;
                let broken = self.engine.p.panel_keys.damage.broken == key;
                if critical || broken {
                    let value = if critical {
                        skill.critical
                    } else {
                        skill.staggered
                    };
                    let slot = if critical {
                        Slot::BaseAddition
                    } else {
                        Slot::Addition
                    };
                    if value != 0. {
                        out.push(Contribution {
                            origin: Origin::Skill(self.packet.skill),
                            side,
                            key,
                            slot,
                            value,
                            zone,
                        });
                    }
                }
            }
        }
    }
    fn sources(&self, key: usize, zone: usize, out: &mut Vec<Contribution>) {
        self.attribute_sources(&[key], zone, out);
    }
    fn attribute_sources(&self, keys: &[usize], zone: usize, out: &mut Vec<Contribution>) {
        let side = self.side;
        for &key in keys {
            self.panel_sources(key, zone, out);
        }
        for b in self
            .engine
            .w
            .buffs
            .owned_by(self.owner)
            .filter(|b| b.registered && b.enabled && b.modifier_order != 0 && !b.dead)
        {
            for (index, m) in self.engine.p.effects[b.def - 1]
                .modifiers
                .iter()
                .enumerate()
            {
                let Some(&value) = b.mods.get(index) else {
                    continue;
                };
                if value == identity(m.slot) {
                    continue;
                }
                for &key in keys {
                    if !self.engine.applies_to(self.owner, m, key) {
                        continue;
                    }
                    for _ in 0..b.layers {
                        out.push(Contribution {
                            origin: Origin::Buff(b.id),
                            side,
                            key,
                            slot: m.slot,
                            value,
                            zone,
                        });
                    }
                }
            }
        }
        for m in &self.packet.instant {
            if m.side == side && keys.contains(&m.attribute) && m.value != identity(m.slot) {
                out.push(Contribution {
                    origin: m.origin,
                    side,
                    key: m.attribute,
                    slot: m.slot,
                    value: m.value,
                    zone,
                });
            }
        }
    }
    fn attack(&self, details: AttackDetails) -> Result<AttackPanel> {
        let actor =
            self.engine
                .p
                .actors
                .get(self.owner.wrapping_sub(1))
                .ok_or(Fault::Unsupported(
                    "damage source has no operator attack panel",
                ))?;
        let base = self
            .field(self.engine.p.attack_key)
            .ok_or(Fault::Unsupported("missing attack base"))?;
        let mut sources = Vec::new();
        // 普通命中按公式读取顺序记录。快照一次筛出所有有效属性，
        // 保留原始面板、Buff 成员和各自修正的顺序。
        let mut snapshot_keys = Vec::new();
        let mut record = |key| match details {
            AttackDetails::Live => self.sources(key, 0, &mut sources),
            AttackDetails::Snapshot => snapshot_keys.push(key),
            AttackDetails::ValueOnly => {}
        };
        record(self.engine.p.attack_key);
        let mut factors = [0.; 4];
        let mut values = [0.; 4];
        for (i, stat) in actor.stats.iter().enumerate() {
            values[i] = self.read(stat.id)?.floor();
            factors[i] = self.read(stat.factor)?;
            if actor.has_detail {
                if factors[i] != 0. {
                    record(stat.id);
                }
                if values[i] != 0. {
                    record(stat.factor);
                }
            }
        }
        if details == AttackDetails::Snapshot {
            self.attribute_sources(&snapshot_keys, 0, &mut sources);
        }
        Ok(AttackPanel {
            attack: attributes::resolve_attack(base.value(), values, factors),
            base,
            values,
            factors,
            sources,
        })
    }
    fn scale(&self, field: &Inject) -> Result<f64> {
        let mut value = 0.;
        if self.side == Side::attacker {
            for b in self.bonuses(field.attribute).filter(|v| !v.deck) {
                value += b.value;
            }
        }
        value += self.read(field.attribute)?;
        if field.broken {
            if let Some(skill) = self.skill() {
                value += skill.staggered;
            }
        }
        Ok(value)
    }
    fn final_fields(&self, raw: bool) -> Result<FinalFields> {
        let p = self.engine.p;
        let mut fields = FinalFields {
            chance: 0.,
            increase: 0.,
            weakness: 1.,
            shelter: 0.,
            ignite: 1.,
            physical: 1.,
            defense: 0.,
            percent: 0.,
            base_percent: None,
            taken: 1.,
            sources: Vec::new(),
        };
        if self.side == Side::attacker {
            fields.increase = self.read(p.critical_key)?;
            if raw {
                return Ok(fields);
            }
            let mut chance = self
                .field(p.chance_key)
                .ok_or(Fault::Unsupported("missing critical rate"))?;
            if let Some(skill) = self.skill() {
                chance.modify(Slot::BaseAddition, skill.critical);
            }
            fields.chance = chance.value();
            fields.weakness = self.read(p.weakness_key)?;
            for key in [p.chance_key, p.critical_key, p.weakness_key] {
                self.sources(key, 0, &mut fields.sources);
            }
            if self.profile.ignite {
                fields.ignite = self.read(p.ignite_key)?;
                self.sources(p.ignite_key, 0, &mut fields.sources);
            }
            if self.profile.physical {
                fields.physical = self.read(p.physical_key)?;
                self.sources(p.physical_key, 0, &mut fields.sources);
            }
        } else {
            fields.defense = match enemy_index(self.owner) {
                Some(index) => p.enemies[index].defense,
                None => self.read(p.defense_key)?,
            };
            if raw {
                return Ok(fields);
            }
            fields.shelter = self.read(p.shelter_key)?;
            self.sources(p.shelter_key, 0, &mut fields.sources);
            if let Some((key, taken)) = self.profile.resistance {
                fields.percent = self.read(key)?;
                fields.taken = self.read(taken)?;
                if enemy_index(self.owner).is_some() {
                    fields.base_percent = self.engine.panel_base(self.owner, key);
                }
                self.sources(key, 0, &mut fields.sources);
            }
        }
        Ok(fields)
    }
}

struct FinalFields {
    chance: f64,
    increase: f64,
    weakness: f64,
    shelter: f64,
    ignite: f64,
    physical: f64,
    defense: f64,
    percent: f64,
    base_percent: Option<f64>,
    taken: f64,
    sources: Vec<Contribution>,
}

struct Formula {
    value: f64,
    normal: f64,
    critical_value: f64,
    expected: f64,
    critical: bool,
    triggers: bool,
    chance: f64,
    average: f64,
    factor: f64,
    defense: f64,
    resistance: f64,
    percent_factor: f64,
    weakness_shelter: f64,
    ignite: f64,
    physical: f64,
}
impl Formula {
    fn raw(value: f64) -> Self {
        Self {
            value,
            normal: value,
            critical_value: value,
            expected: value,
            critical: false,
            triggers: false,
            chance: 0.,
            average: 1.,
            factor: 1.,
            defense: 1.,
            resistance: 1.,
            percent_factor: 1.,
            weakness_shelter: 1.,
            ignite: 1.,
            physical: 1.,
        }
    }
}

#[derive(Clone, Copy)]
struct BurstScale {
    scale: f64,
    factor: f64,
    intensity: f64,
}
#[derive(Clone, Copy)]
enum ScaleInput {
    Action,
    Buff(f64),
    Burst(BurstScale),
}
struct Receipt {
    burst: Option<BurstScale>,
    base: f64,
    final_attack: f64,
    calculation: f64,
    direct: f64,
    scales: f64,
    finisher: f64,
    transfer: Option<f64>,
    current_attack: f64,
    attacker: FinalFields,
    defender: FinalFields,
    scale_sources: Vec<Contribution>,
    base_sources: Vec<Contribution>,
}

impl<'b> Engine<'b> {
    fn cast_program(&self, cast: usize) -> Option<usize> {
        let input = self.w.casts.get(cast.wrapping_sub(1))?;
        Some(
            self.w
                .casts
                .get(input.root.wrapping_sub(1))
                .unwrap_or(input)
                .skill,
        )
    }

    // 时间线由子技能执行，伤害、资源和附着等操作仍绑定到发起施放的技能程序。
    pub fn operation_skill(&self, c: Context) -> usize {
        if c.producer.ability_entity().is_some() {
            if let Some(shot) = self
                .w
                .object(c.owner)
                .and_then(|entity| entity.shot.as_deref())
            {
                return shot.action_skill;
            }
        }
        if c.skill == 0 && c.producer.buff().is_some() {
            // 引燃和变更施法来源会给同一实例传入新的施法快照。
            if let Some(program) = self.cast_program(c.cast) {
                return program;
            }
            if let Some(buff) = self
                .w
                .buffs
                .iter()
                .find(|b| c.producer == Producer::Buff(b.id))
            {
                return buff.operation_skill;
            }
        }
        if c.skill != 0 && self.p.skills[c.skill - 1].category != Category::auxiliary {
            return c.skill;
        }
        if c.origin != 0 || (c.skill == 0 && c.producer == Producer::Action) {
            return 0;
        }
        // 实体子技能只从干员技能库继承动作绑定。由另一段回调创建时，
        // 其来源可能只是一段投射物程序，查不到干员技能就使用子技能自身。
        self.cast_program(self.bound_action_cast(c))
            .filter(|&skill| self.p.skills[skill - 1].category != Category::auxiliary)
            .unwrap_or(c.skill)
    }
    pub fn buff_operation_skill(&self, c: Context, action_cast: Option<usize>) -> usize {
        // 新实例优先绑定当前施放。禁止继承时仍可由施加动作查到原技能。
        let cast = if c.cast == 0 {
            action_cast.unwrap_or(0)
        } else {
            c.cast
        };
        if let Some(program) = self.cast_program(cast) {
            return program;
        }
        // 不继承施法快照的增益仍可通过 sourceActionId 找到原输入的技能。
        if c.origin != 0 {
            if let Some(input) = self
                .timeline
                .inputs
                .iter()
                .find(|input| input.origin == c.origin)
            {
                return input.skill;
            }
        }
        self.operation_skill(c)
    }
    fn damage_category(&self, c: Context, def: &Hit) -> usize {
        if c.cast != 0 || def.buff_damage {
            return self.category(c.cast);
        }
        self.p
            .skills
            .get(self.operation_skill(c).wrapping_sub(1))
            .map_or(0, |s| s.category)
    }
    pub fn category(&self, cast: usize) -> usize {
        let Some(event) = self.w.casts.get(cast.wrapping_sub(1)) else {
            return 0;
        };
        let action = self
            .w
            .casts
            .get(event.root.wrapping_sub(1))
            .unwrap_or(event);
        self.p
            .skills
            .get(action.skill.wrapping_sub(1))
            .map_or(0, |s| s.category)
    }
    pub fn damage_tags(&self, event: Payload, gameplay: bool) -> Option<&[usize]> {
        let hit = match event.data {
            EventData::Damage(hit) => hit.hit,
            EventData::Poise { hit } if !gameplay || hit == NONE => hit,
            _ => return None,
        };
        if hit == NONE {
            return Some(&[]);
        }
        let def = self.p.hits.get(hit.wrapping_sub(1))?;
        Some(if gameplay {
            &def.gameplay_tags
        } else {
            &def.tags
        })
    }
    pub fn effect_operator(&self, c: Context, default_actor: usize) -> usize {
        if c.skill == 0 && c.producer.buff().is_some() && self.operation_skill(c) != 0 {
            if let Some(actor) = [c.owner, c.source]
                .into_iter()
                .find(|n| (1..=self.p.actors.len()).contains(n))
            {
                return actor;
            }
        }
        if default_actor == 0 {
            c.source
        } else {
            default_actor
        }
    }
    fn damage_skill(&self, c: Context, hit: &Hit, source: usize) -> usize {
        if hit.buff_damage || source != self.effect_operator(c, hit.default_actor) {
            return 0;
        }
        self.operation_skill(c)
    }
    fn attacker(&self, c: Context, hit: &Hit) -> usize {
        match hit.source {
            DamageSource::Owner => c.owner,
            DamageSource::Source if c.producer.ability_entity().is_some() => {
                self.w.object_source(c.owner)
            }
            DamageSource::Source => c.source,
            DamageSource::Caster => self.effect_operator(c, hit.default_actor),
        }
    }
    fn reader<'a>(&'a self, packet: &'a Packet, side: usize) -> Reader<'a, 'b> {
        let owner = packet.host(side);
        Reader {
            engine: self,
            packet,
            hit: &self.p.hits[packet.event.data.hit - 1],
            profile: self.w.panels.profile(packet.event.data.hit),
            owner,
            side,
            active: self.w.active_modifiers(owner),
        }
    }
    fn scale_operand(&self, c: Context, board: &Board, value: Value) -> Result<Cell> {
        if let Value::Variable { key, negate, .. } = value {
            if let Some(mut cell) = self.lookup(c, board, key) {
                if negate {
                    cell.number = -cell.number;
                }
                return Ok(cell);
            }
        }
        Ok(Cell {
            number: self.read(c, board, value)?,
            ..Cell::default()
        })
    }
    pub fn take_snapshot(&self, c: Context, board: &Board, hit: usize) -> Result<AttackSnapshot> {
        let def = &self.p.hits[hit - 1];
        let source = self.attacker(c, def);
        let packet = Packet::new(
            DamageEvent {
                source,
                data: DamageInfo {
                    hit,
                    ..DamageInfo::default()
                },
                ..DamageEvent::default()
            },
            self.damage_skill(c, def, source),
        );
        let panel = self
            .reader(&packet, Side::attacker)
            .attack(AttackDetails::Snapshot)?;
        let scale = self.scale_operand(c, board, def.scale)?;
        Ok(AttackSnapshot { panel, scale })
    }
    pub fn prepare_snapshots(&self, c: Context, scope: &mut Scope, hits: &[usize]) -> Result {
        for &hit in hits {
            if !scope.snapshots.iter().any(|s| s.0 == hit) {
                let saved = self.take_snapshot(c, &scope.board, hit)?;
                scope.snapshots.push((hit, Arc::new(saved)));
            }
        }
        Ok(())
    }

    fn inject_instant(
        &self,
        packet: &mut Packet,
        m: &InstantModifier,
        value: f64,
        origin: Origin,
    ) -> Result {
        if self
            .read_field(packet.host(m.side), m.attribute, true, &[], &[])
            .is_none()
        {
            return Err(Fault::Unsupported(
                "instant damage attribute not defined on target side",
            ));
        }
        packet.inject(m, value, origin);
        Ok(())
    }
    fn damage_modifiers(&mut self, packet: &mut Packet, after: bool) -> Result {
        // 条件使用本包的施法与标签。部位映射只属于事件，不传给同步条件。
        let condition = Payload {
            cast: packet.event.cast,
            data: EventData::Damage(DamageInfo {
                hit: packet.event.data.hit,
                element: packet.event.data.element,
                ..DamageInfo::default()
            }),
            ..Payload::default()
        };
        for side in [Side::attacker, Side::defender] {
            let owner = packet.host(side);
            let other = if side == Side::attacker {
                packet.event.target
            } else {
                packet.event.source
            };
            for (id, effect) in self.modifier_buffs(owner) {
                let Some(buff) = self
                    .w
                    .buffs
                    .iter()
                    .find(|b| b.id == id && b.enabled && b.combat_order != 0 && !b.dead)
                else {
                    continue;
                };
                let affixed = buff.affix != 0;
                // 启动时已经注册处理器，但发布到容器后才有可引用的来源。
                let published = buff.registered;
                for (index, rule) in self.p.effects[effect - 1]
                    .damage
                    .iter()
                    .enumerate()
                    .filter(|(_, m)| m.side == side)
                {
                    let modifier = ModifierId {
                        buff: id,
                        rule: ModifierRule::Damage(index),
                    };
                    self.run_modifier(
                        modifier,
                        other,
                        condition,
                        rule.condition,
                        |engine, source, board| {
                            for processor in &rule.processors {
                                match processor {
                                    DamageProcessor::Zone { value } if after => {
                                        let addition = engine.read(
                                            Context::actor(source),
                                            board,
                                            value.addition,
                                        )?;
                                        if published {
                                            packet.adjust(value, addition, id, affixed);
                                        } else {
                                            packet.zones.modify(value.side, value.zone, addition);
                                        }
                                    }
                                    DamageProcessor::Multiply {
                                        after: timing,
                                        normal: true,
                                        factor,
                                    } if after == *timing => {
                                        packet.value *= factor;
                                        if published && *factor != 1. {
                                            packet.changes.push(AdjustmentSource::Multiply {
                                                buff: id,
                                                side,
                                                value: *factor,
                                            });
                                        }
                                    }
                                    DamageProcessor::Instant { values } if !after => {
                                        for m in values {
                                            let origin = if published {
                                                Origin::Buff(id)
                                            } else {
                                                Origin::Pending
                                            };
                                            let value =
                                                engine.modifier_value(source, board, m.value)?;
                                            engine.inject_instant(packet, m, value, origin)?;
                                        }
                                    }
                                    _ => {}
                                }
                            }
                            Ok(())
                        },
                    )?;
                }
            }
        }
        Ok(())
    }

    fn resolve_formula(
        &mut self,
        event: DamageEvent,
        attack: f64,
        fields: &Receipt,
        critical_override: Option<bool>,
    ) -> Formula {
        let def = &self.p.hits[event.data.hit - 1];
        let transfer = fields.transfer.unwrap_or(1.);
        if matches!(def.route, DamageRoute::Fixed | DamageRoute::LifeDrain) {
            return Formula::raw(attack * transfer);
        }
        let a = &fields.attacker;
        let d = &fields.defender;
        let chance = if def.allows_critical() { a.chance } else { 0. };
        let sample = if self.p.sampled && chance > EPS {
            self.sample(random::Kind::Critical, event.cast, event.source)
        } else {
            0.
        };
        let forced = if def.allows_critical() {
            critical_override
        } else {
            Some(false)
        };
        let rolled = forced.unwrap_or(chance > EPS && chance + EPS >= sample);
        let factor = if rolled { 1. + a.increase } else { 1. };
        let defense = if matches!(def.route, DamageRoute::True) {
            1.
        } else if d.defense >= -EPS {
            1. / (1. + 0.01 * d.defense)
        } else {
            2. - 0.99_f64.powf(-d.defense)
        };
        let percent = 1. - d.percent / 100.;
        let resistance = (percent * d.taken).max(0.);
        let evaluate = |crit| {
            a.weakness
                * attack
                * crit
                * defense
                * (1. - d.shelter)
                * resistance
                * a.ignite
                * a.physical
                * transfer
        };
        let amount = evaluate(factor);
        let normal = if factor == 0. {
            evaluate(1.)
        } else {
            amount / factor
        };
        let average = 1. + chance.clamp(0., 1.) * a.increase;
        let expected = normal * average;
        let use_average = !self.p.sampled && forced.is_none();
        Formula {
            value: if use_average { expected } else { amount },
            normal,
            critical_value: normal * (1. + a.increase),
            expected,
            critical: !use_average && rolled,
            triggers: forced.unwrap_or(!self.p.sampled || rolled),
            factor: if use_average { average } else { factor },
            chance,
            average,
            defense,
            resistance,
            percent_factor: percent.max(0.),
            weakness_shelter: a.weakness * (1. - d.shelter),
            ignite: a.ignite,
            physical: a.physical,
        }
    }

    pub fn damage_action(
        &mut self,
        context: Context,
        scope: &mut Scope,
        hit: usize,
        query: &Target,
        explicit: bool,
        always: bool,
    ) -> Result<bool> {
        let def = &self.p.hits[hit - 1];
        let source = self.attacker(context, def);
        let c = Context { source, ..context };
        // 目录中的独立 Buff 动作先求出实数倍率，再提交普通伤害；不再携带黑板来源。
        let scale_input = if def.buff_damage {
            ScaleInput::Buff(self.modifier_value(c.source, &scope.board, def.scale)?)
        } else {
            ScaleInput::Action
        };
        if def.snapshot {
            self.prepare_snapshots(context, scope, &[hit])?;
        }
        // 显式查询在动作前通知之前完成。默认目标则接受该通知导致的目标切换。
        let selected = explicit
            .then(|| self.targets(context, scope, query))
            .transpose()?;
        let before = DamageEvent {
            source,
            cast: c.cast,
            target: NONE,
            transfer: self.w.action_transfer(c, scope.payload),
            data: DamageInfo {
                hit,
                category: self.damage_category(c, def),
                ..DamageInfo::default()
            },
            ..DamageEvent::default()
        };
        self.dispatch(source, Signal::beforeDamageAction, before)?;
        let targets = match selected {
            Some(ids) => ids,
            None => self.targets(context, scope, query)?,
        };
        let mut succeeded = false;
        for selected in targets {
            if selected == NONE || is_point(selected) || !self.w.exists(selected) {
                continue;
            }
            let drain = matches!(def.route, DamageRoute::LifeDrain);
            let part = if drain { None } else { self.w.soul(selected) };
            let target = part.map_or(selected, |s| s.body);
            let transfer = part.map(|s| s.damage_ratio);
            let poise_transfer = part.map(|s| s.poise_ratio);
            if self.w.vitals(target).is_none() {
                return Err(Fault::Unsupported("damage target has no health ledger"));
            }
            if matches!(def.base, DamageBase::Poise) {
                self.hit_poise(c, scope, hit, target, poise_transfer)?;
                succeeded = true;
                continue;
            }
            if def.before_poise {
                self.hit_poise(c, scope, hit, target, poise_transfer)?;
            }
            if !drain {
                scope.hit = true;
            }
            let mut event = before.targeting(target, def.element);
            if transfer.is_some() {
                event.transfer = Some(PartTransfer {
                    body: target,
                    part: selected,
                });
            }
            let preparation = event.before_calculation();
            self.dispatch(source, Signal::beforeCalculateDamage, preparation)?;
            if drain {
                self.life_drain(c, scope, event)?;
            } else {
                self.strike(c, scope, event, transfer, scale_input)?;
            }
            if !def.before_poise {
                self.hit_poise(c, scope, hit, target, poise_transfer)?;
            }
            succeeded = true;
        }
        Ok(succeeded || (explicit && always))
    }

    fn life_drain(&mut self, c: Context, scope: &mut Scope, event: DamageEvent) -> Result {
        let def = &self.p.hits[event.data.hit - 1];
        let read = |v| self.read(c, &scope.board, v);
        let value = match def.base {
            DamageBase::Definite { value, multiplier } => {
                read(value)? * multiplier.map(read).transpose()?.unwrap_or(1.) as f32 as f64
            }
            DamageBase::Standard | DamageBase::Attribute { .. } => {
                let (owner, key, addition) = if let DamageBase::Attribute {
                    key,
                    target,
                    addition,
                } = def.base
                {
                    (
                        if target { event.target } else { event.source },
                        key,
                        read(addition)?,
                    )
                } else {
                    (event.source, self.p.attack_key, 0.)
                };
                let field = self
                    .read_field(owner, key, true, &self.w.active_modifiers(owner), &[])
                    .ok_or(Fault::Unsupported("missing life-drain attribute"))?;
                field.value() * read(def.scale)? + addition
            }
            _ => return Err(Fault::Unsupported("invalid life-drain calculation")),
        };
        scope.hit = true;
        let marks = self.identify_hit(c, event);
        self.apply_damage(c, event, Formula::raw(value), marks, None)?;
        Ok(())
    }

    // 独立爆发读取施放者的实时增强属性，保留独立的倍率明细，伤害仍走普通命中路径。
    pub fn catalog_burst(
        &mut self,
        context: Context,
        element: usize,
        hit: usize,
        setting: &SettingItem,
    ) -> Result {
        let target = context.owner;
        if !self.w.enemy_alive(target) {
            return Ok(());
        }
        self.spell_burst_events(context, element)?;
        let source = context.source;
        let intensity = self
            .read_field(
                source,
                self.p.arts_key,
                true,
                &self.w.active_modifiers(source),
                &[],
            )
            .ok_or(Fault::Unsupported("missing spell burst source intensity"))?
            .value();
        let scope = Scope::default();
        let (_, scale, factor, _) = setting
            .value(scope.board.read(setting.column)?, intensity, false)
            .ok_or(Fault::Unsupported("invalid spell burst setting column"))?;
        let c = Context {
            cast: context.cast,
            input: target,
            ..Context::actor(source)
        };
        let before = DamageEvent {
            source,
            cast: c.cast,
            target: NONE,
            data: DamageInfo {
                hit,
                category: self.category(c.cast),
                ..DamageInfo::default()
            },
            ..DamageEvent::default()
        };
        self.dispatch(source, Signal::beforeDamageAction, before)?;
        if !self.w.enemy_alive(target) {
            return Ok(());
        }
        let event = before.targeting(target, self.p.hits[hit - 1].element);
        self.dispatch(
            source,
            Signal::beforeCalculateDamage,
            event.before_calculation(),
        )?;
        self.strike(
            c,
            &scope,
            event,
            None,
            ScaleInput::Burst(BurstScale {
                scale,
                factor,
                intensity,
            }),
        )
    }

    fn strike(
        &mut self,
        c: Context,
        scope: &Scope,
        event: DamageEvent,
        transfer: Option<f64>,
        input: ScaleInput,
    ) -> Result {
        let def = &self.p.hits[event.data.hit - 1];
        let raw = matches!(def.route, DamageRoute::Fixed);
        let snapshot = scope
            .snapshots
            .iter()
            .find(|(h, _)| *h == event.data.hit)
            .map(|(_, saved)| saved.as_ref());
        let mut packet = Packet::new(event, self.damage_skill(c, def, event.source));
        for m in &def.instant {
            self.inject_instant(
                &mut packet,
                m,
                self.read(c, &scope.board, m.value)?,
                Origin::Action,
            )?;
        }
        self.damage_modifiers(&mut packet, false)?;
        let (cell, burst) = match input {
            ScaleInput::Buff(number) => (
                Cell {
                    number,
                    ..Cell::default()
                },
                None,
            ),
            ScaleInput::Burst(b) => (
                Cell {
                    number: b.scale * b.factor,
                    ..Cell::default()
                },
                Some(b),
            ),
            ScaleInput::Action => (
                match snapshot {
                    Some(s) => s.scale.clone(),
                    None => self.scale_operand(c, &scope.board, def.scale)?,
                },
                None,
            ),
        };
        let use_attack = matches!(def.base, DamageBase::Standard | DamageBase::Breaking { .. });
        // 本阶段不会调度事件，同一侧的属性、分区和明细共用一份有序修正器列表。
        let offense = self.reader(&packet, Side::attacker);
        let defense = self.reader(&packet, Side::defender);
        let side_reader = |side| {
            if side == Side::attacker {
                &offense
            } else {
                &defense
            }
        };
        let active = offense.attack(if use_attack && snapshot.is_none() {
            AttackDetails::Live
        } else {
            AttackDetails::ValueOnly
        })?;
        let panel = snapshot.map_or(&active, |s| &s.panel);
        let mut base_sources = Vec::new();
        let mut finisher = 1.;
        let base = match def.base {
            DamageBase::Standard => panel.attack * cell.number,
            DamageBase::Breaking { multiplier } => {
                finisher = enemy_index(event.target).map_or(1., |i| self.p.enemies[i].breaking);
                ((cell.number as f32 * multiplier as f32) * (panel.attack * finisher) as f32) as f64
            }
            DamageBase::Attribute {
                key,
                target,
                addition,
            } => {
                let side = if target {
                    Side::defender
                } else {
                    Side::attacker
                };
                let reader = side_reader(side);
                reader.sources(key, 0, &mut base_sources);
                reader.read(key)? * cell.number + self.read(c, &scope.board, addition)?
            }
            DamageBase::Definite { value, multiplier } => {
                self.read(c, &scope.board, value)?
                    * multiplier
                        .map(|v| self.read(c, &scope.board, v))
                        .transpose()?
                        .unwrap_or(1.) as f32 as f64
            }
            DamageBase::Poise => unreachable!(),
        };
        let mut scale_sources = Vec::new();
        let mut frozen_attack = None;
        let mut frozen_defense = None;
        let mut current_attack = active.attack;
        let mut zones = packet.zones;
        if !raw {
            let broken = self.w.vitals(event.target).is_some_and(|v| v.broken);
            for field in &self.w.panels.profile(event.data.hit).attributes {
                if field.broken && !broken {
                    continue;
                }
                let reader = side_reader(field.side);
                let value = reader.scale(field)?;
                reader.sources(field.attribute, field.zone, &mut scale_sources);
                zones.modify(field.side, field.zone, value);
            }
            for side in [Side::attacker, Side::defender] {
                if packet.instant.iter().any(|v| v.side == side) {
                    let fields = side_reader(side).final_fields(false)?;
                    if side == Side::attacker {
                        frozen_attack = Some(fields);
                    } else {
                        frozen_defense = Some(fields);
                    }
                }
            }
        }
        packet.value *= base;
        packet.zones = zones;
        if !raw {
            for m in &def.adjustments {
                packet.adjust(m, self.read(c, &scope.board, m.addition)?, 0, false);
            }
            packet.instant.clear();
            self.damage_modifiers(&mut packet, true)?;
        }
        let attacker = match frozen_attack {
            Some(f) => f,
            None => {
                let reader = self.reader(&packet, Side::attacker);
                if snapshot.is_some() {
                    current_attack = reader.attack(AttackDetails::ValueOnly)?.attack;
                }
                reader.final_fields(raw)?
            }
        };
        let defender = match frozen_defense {
            Some(f) => f,
            None => self.reader(&packet, Side::defender).final_fields(raw)?,
        };
        let scales: f64 = packet.zones.combined().iter().product();
        let final_attack = packet.value * scales;
        let unscaled = base * scales;
        let calculation = if unscaled.abs() <= f64::EPSILON {
            1.
        } else {
            final_attack / unscaled
        };
        let direct =
            calculation * (attacker.weakness * (1. - defender.shelter)) * transfer.unwrap_or(1.);
        let fields = Receipt {
            burst,
            base,
            final_attack,
            calculation,
            direct,
            scales,
            finisher,
            transfer,
            current_attack,
            attacker,
            defender,
            scale_sources,
            base_sources,
        };
        let marks = self.identify_hit(c, event);
        let formula = self.resolve_formula(event, final_attack, &fields, marks.critical);
        self.record_sources(&packet, &fields, panel, snapshot.is_some());
        let result = self.apply_damage(c, event, formula, marks, Some((&fields, panel, &cell)))?;
        if let Some(source) = event
            .transfer
            .filter(|t| transfer.is_some() && self.w.vitals(t.part).is_some())
        {
            let part = DamageEvent {
                target: source.part,
                transfer: None,
                data: DamageInfo {
                    value: result.formula,
                    ..event.data
                },
                ..event
            };
            let (before, after, may_kill) = self.write_damage(part)?;
            self.finish_damage(part, before, after, may_kill)?;
        }
        if def.buff_damage {
            self.log.record(
                self.w.frame,
                Event::BuffHit {
                    source: c.source,
                    cause: c.producer,
                    hit: event.data.hit,
                    multiplier: cell.number,
                    value: result.value,
                    actual: result.actual,
                    remaining: result.remaining,
                    target: event.target,
                },
            );
        }
        if let Some(b) = burst {
            self.log.record(
                self.w.frame,
                Event::SpellBurst {
                    source: c.source,
                    target: event.target,
                    element: self.w.panels.profile(event.data.hit).burst as usize,
                    scale: b.scale,
                    factor: b.factor,
                    value: result.value,
                    actual: result.actual,
                    remaining: result.remaining,
                },
            );
        }
        Ok(())
    }

    fn record_sources(
        &mut self,
        packet: &Packet,
        fields: &Receipt,
        panel: &AttackPanel,
        snapshot: bool,
    ) {
        let action = &self.p.hits[packet.event.data.hit - 1];
        if !matches!(action.base, DamageBase::Definite { .. }) {
            let base = panel.base;
            let [strength, agility, intellect, will] = panel.values;
            let [s, a, i, w] = panel.factors;
            self.log.record(
                self.w.frame,
                Event::Panel {
                    attack: panel.attack,
                    raw: base.raw,
                    armed: base.armed(),
                    actual_base: base.value(),
                    slots: [
                        base.base_add + base.derived,
                        base.base_mul,
                        base.base_final_add,
                        base.base_final_mul,
                        base.add,
                        base.mul,
                        base.final_add,
                        base.final_mul,
                    ],
                    attributes: [strength, agility, intellect, will],
                    coefficients: [s, a, i, w],
                    has_minimum: base.minimum.is_finite(),
                    minimum: if base.minimum.is_finite() {
                        base.minimum
                    } else {
                        0.
                    },
                    has_maximum: base.maximum.is_finite(),
                    maximum: if base.maximum.is_finite() {
                        base.maximum
                    } else {
                        0.
                    },
                },
            );
        }
        if snapshot {
            self.record_attributes(&panel.sources);
        }
        for m in &packet.changes {
            match *m {
                AdjustmentSource::Scale {
                    buff,
                    side,
                    zone,
                    value,
                    consumed,
                } => self.log.record(
                    self.w.frame,
                    Event::Adjustment {
                        buff,
                        side,
                        zone,
                        addition: value,
                        consumed,
                    },
                ),
                AdjustmentSource::Multiply { buff, side, value } => self
                    .log
                    .record(self.w.frame, Event::Multiply { buff, side, value }),
            }
        }
        if !snapshot {
            self.record_attributes(&panel.sources);
        }
        self.record_attributes(&fields.base_sources);
        self.record_attributes(&fields.attacker.sources);
        self.record_attributes(&fields.defender.sources);
        self.record_attributes(&fields.scale_sources);
        let [a, d] = packet.zones.0;
        let z = packet.zones.combined();
        self.log.record(
            self.w.frame,
            Event::DamageZones {
                combined: z,
                attacker: a,
                defender: d,
            },
        );
    }

    fn record_attributes(&mut self, list: &[Contribution]) {
        for m in list {
            let (kind, id) = match m.origin {
                Origin::Panel(index) => (0, index),
                Origin::Skill(skill) => (1, skill),
                Origin::Buff(id) => (2, id),
                Origin::Action => (3, 0),
                Origin::Pending => continue,
            };
            self.log.record(
                self.w.frame,
                Event::Modifier {
                    origin: kind,
                    id,
                    side: m.side,
                    attribute: m.key,
                    slot: slot_index(m.slot),
                    value: m.value,
                    zone: m.zone,
                },
            );
        }
    }

    fn write_damage(&mut self, event: DamageEvent) -> Result<(f64, f64, bool)> {
        let target = event.target;
        let health = self
            .w
            .vitals(target)
            .ok_or(Fault::Unsupported("missing damage receiver"))?
            .health;
        let can_die = enemy_index(target).is_none() || self.automatic_death;
        let may_kill = can_die && health > 0. && event.data.value >= health;
        if may_kill {
            self.dispatch(event.source, Signal::beforeKillEntity, event)?;
        }
        let ledger = self
            .w
            .vitals_mut(target)
            .ok_or(Fault::Unsupported("damage receiver released"))?;
        let (before, after) = ledger.damage(event.data.value)?;
        Ok((before, after, may_kill))
    }
    fn finish_damage(
        &mut self,
        event: DamageEvent,
        before: f64,
        after: f64,
        may_kill: bool,
    ) -> Result {
        if before != after {
            self.health_changed(event.target)?;
        }
        if may_kill && after == 0. {
            self.dispatch(event.source, Signal::afterKillEntity, event)?;
        }
        Ok(())
    }

    fn apply_damage(
        &mut self,
        c: Context,
        mut event: DamageEvent,
        result: Formula,
        marks: hit_marks::Marks,
        detail: Option<(&Receipt, &AttackPanel, &Cell)>,
    ) -> Result<Applied> {
        let action = &self.p.hits[event.data.hit - 1];
        let (target, source) = (event.target, event.source);
        if self.w.panels.profile(event.data.hit).finisher
            && !matches!(action.route, DamageRoute::LifeDrain)
        {
            if let Some(v) = self.w.vitals_mut(target) {
                for id in std::mem::take(&mut v.breaks.finishers) {
                    self.finish(id, Reason::other)?;
                }
            }
        }
        event.data.value = result.value;
        let skill_id = self
            .p
            .skills
            .get(if action.buff_damage {
                NONE
            } else {
                self.operation_skill(c).wrapping_sub(1)
            })
            .map_or(0, |k| k.transition);
        self.dispatch(target, Signal::beforeTakeDamage, event)?;
        self.dispatch(
            source,
            Signal::beforeOutputDamage,
            DamageEvent {
                data: DamageInfo {
                    skill_id,
                    ..event.data
                },
                ..event
            },
        )?;
        let value = self.absorb_damage(target, event.data.element, result.value)?;
        event.data.value = value;
        let (before, after, may_kill) = self.write_damage(event)?;
        let actual = before - after;
        self.w.damage += value;
        self.w.hits += 1;
        // 生命观察者可以递归触发新命中。本次回执必须先记录在旧值与写入值之间。
        if let Some((fields, panel, cell)) = detail {
            let standard = matches!(action.base, DamageBase::Standard);
            let profile = self.w.panels.profile(event.data.hit);
            let level_coefficient =
                (profile.ignite || profile.physical) && !matches!(action.route, DamageRoute::Fixed);
            let parts = cell
                .calculation
                .factor()
                .filter(|_| standard && (profile.physical || profile.burst != Burst::None));
            let base_scale = fields
                .burst
                .map_or_else(|| parts.map_or(cell.number, |f| f.base), |b| b.scale);
            let separate = parts.is_some() || fields.burst.is_some();
            let base = if separate {
                panel.attack * base_scale
            } else if fields.finisher == 0. {
                fields.base
            } else {
                fields.base / fields.finisher
            };
            let matching = standard && same_scale(cell.number, base_scale);
            if standard {
                self.describe_scale(&cell.calculation, base_scale, matching, parts.is_some());
            }
            let (a, d) = (&fields.attacker, &fields.defender);
            let intensity = fields
                .burst
                .map(|b| b.intensity)
                .or_else(|| parts.and_then(|v| v.intensity));
            let factor = fields
                .burst
                .map_or_else(|| parts.map_or(1., |v| v.multiplier), |b| b.factor);
            self.log.record(
                self.w.frame,
                Event::DamageFormula {
                    base,
                    final_attack: fields.final_attack,
                    calculation: fields.calculation,
                    direct: fields.direct,
                    scales: fields.scales,
                    finisher: fields.finisher,
                    transferred: fields.transfer.is_some(),
                    transfer: fields.transfer.unwrap_or(1.),
                    current_attack: fields.current_attack,
                    can_critical: action.allows_critical(),
                    chance: result.chance,
                    increase: a.increase,
                    average: result.average,
                    defense: d.defense,
                    percent: d.percent,
                    has_base_percent: d.base_percent.is_some(),
                    base_percent: d.base_percent.unwrap_or(0.),
                    taken: d.taken,
                    weakness: a.weakness,
                    shelter: d.shelter,
                    percent_factor: result.percent_factor,
                    level_factor: result.ignite * result.physical,
                    has_level: level_coefficient,
                    scale_percent: base_scale * 100.,
                    matched: matching,
                    split: separate,
                    factor,
                    extra: parts.map_or(1., |v| v.extra),
                    has_intensity: intensity.is_some(),
                    intensity: intensity.unwrap_or(0.),
                },
            );
        }
        self.log.record(
            self.w.frame,
            Event::Strike {
                value,
                before_absorption: result.value,
                actual,
                remaining: after,
                critical: result.critical,
                multiplier: result.factor,
                defense: result.defense,
                resistance: result.resistance,
                weakness_shelter: result.weakness_shelter,
                ignite: result.ignite,
                physical: result.physical,
                normal: result.normal,
                critical_damage: result.critical_value,
                expected: result.expected,
            },
        );
        self.finish_damage(event, before, after, may_kill)?;
        self.dispatch(target, Signal::takeDamage, event)?;
        if result.triggers {
            self.dispatch(target, Signal::takeCriticalDamage, event)?;
        }
        if let Some(stagger) = marks.weakness {
            if stagger > 0. {
                self.dispatch(
                    source,
                    Signal::beforeDamageAction,
                    DamageEvent {
                        source,
                        target: NONE,
                        data: DamageInfo {
                            hit: NONE,
                            ..DamageInfo::default()
                        },
                        ..DamageEvent::default()
                    },
                )?;
                if self.w.enemy_alive(target) {
                    self.poise_damage(source, target, NONE, stagger, None)?;
                }
            }
            self.dispatch(
                source,
                Signal::afterOutputWeaknessTriggered,
                Payload {
                    source,
                    target,
                    ..Payload::default()
                },
            )?;
        }
        event.data.skill_id = skill_id;
        self.dispatch(source, Signal::outputDamage, event)?;
        if result.triggers {
            self.dispatch(source, Signal::outputCriticalDamage, event)?;
        }
        Ok(Applied {
            value,
            formula: result.value,
            actual,
            remaining: after,
        })
    }
}

struct Applied {
    value: f64,
    formula: f64,
    actual: f64,
    remaining: f64,
}
