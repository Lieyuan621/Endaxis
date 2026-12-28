//! 原始值与八个修正槽分别保存。属性快照只捕获某一时刻的数值，
//! 不把 Buff、黑板或整个世界带入伤害包。
use super::*;

pub fn resolve_attack(base: f64, values: [f64; 4], factors: [f64; 4]) -> f64 {
    base * values
        .into_iter()
        .zip(factors)
        .fold(1., |scale, (value, factor)| scale + value * factor)
}

#[derive(Clone)]
pub struct RawOverride {
    pub token: usize,
    pub owner: usize,
    pub key: usize,
    pub value: f64,
}

#[derive(Clone, Copy)]
pub struct Attribute {
    pub raw: f64,
    pub base_add: f64,
    pub base_mul: f64,
    pub base_final_add: f64,
    pub base_final_mul: f64,
    pub add: f64,
    pub mul: f64,
    pub final_add: f64,
    pub final_mul: f64,
    pub derived: f64,
    pub minimum: f64,
    pub maximum: f64,
}

impl Attribute {
    pub fn new(raw: f64) -> Self {
        Self {
            raw,
            base_add: 0.,
            base_mul: 0.,
            base_final_add: 0.,
            base_final_mul: 1.,
            add: 0.,
            mul: 0.,
            final_add: 0.,
            final_mul: 1.,
            derived: 0.,
            minimum: f64::NEG_INFINITY,
            maximum: f64::INFINITY,
        }
    }
    pub fn modify(&mut self, slot: Slot, value: f64) {
        match slot {
            Slot::BaseAddition => self.base_add += value,
            Slot::BaseMultiplier => self.base_mul += value,
            Slot::BaseFinalAddition => self.base_final_add += value,
            Slot::BaseFinalMultiplier => self.base_final_mul *= value,
            Slot::Addition => self.add += value,
            Slot::Multiplier => self.mul += value,
            Slot::FinalAddition => self.final_add += value,
            Slot::FinalMultiplier => self.final_mul *= value,
        }
    }
    pub fn armed(self) -> f64 {
        let base = (self.raw + self.base_add + self.derived).clamp(self.minimum, self.maximum);
        ((base * (1. + self.base_mul).max(0.) + self.base_final_add) * self.base_final_mul)
            .clamp(self.minimum, self.maximum)
    }
    pub fn value(self) -> f64 {
        (((self.armed() + self.add) * (1. + self.mul).max(0.) + self.final_add) * self.final_mul)
            .clamp(self.minimum, self.maximum)
    }
}

// 静态面板只在创建一场战斗时组装。分叉共享只读数据，临时修正仍由各自的世界保存。
#[derive(Default, Clone)]
pub struct Panels(std::sync::Arc<BaseTables>);

#[derive(Default)]
struct BaseTables {
    operators: Vec<Deck>,
    enemies: Vec<Deck>,
    profiles: Vec<damage::Profile>,
}
struct Field {
    key: usize,
    base: Attribute,
    resistance_from: Option<usize>,
}
#[derive(Default)]
struct Deck(Vec<Field>);
impl Deck {
    fn add(&mut self, key: usize, raw: f64) -> &mut Attribute {
        self.0.push(Field {
            key,
            base: Attribute::new(raw),
            resistance_from: None,
        });
        &mut self.0.last_mut().unwrap().base
    }
    fn limited(&mut self, key: usize, raw: f64, min: f64, max: f64) -> &mut Attribute {
        let attribute = self.add(key, raw);
        attribute.minimum = min;
        attribute.maximum = max;
        attribute
    }
    fn common(p: &Program, hp: f64, level: f64, shelter: f64) -> Deck {
        let mut d = Self::default();
        d.limited(p.max_hp_key, hp, 0., f64::INFINITY);
        d.add(p.level_key, level);
        d.add(p.weakness_key, 1.);
        d.add(p.shelter_key, shelter);
        d.add(p.panel_keys.slow, 0.);
        d.add(p.poise_taken_key, 1.);
        for key in p.panel_keys.damage.attributes() {
            d.add(key, 0.);
        }
        for typed in &p.panel_keys.resistances {
            for key in [typed.normal, typed.enhanced, typed.vulnerability] {
                d.add(key, 0.);
            }
        }
        d
    }
    fn operator(p: &Program, actor: &Actor) -> Deck {
        let raw = &actor.panel;
        let keys = &p.panel_keys;
        let mut d = Self::common(p, actor.hp, raw.level, 0.);
        let attack = d.limited(p.attack_key, raw.attack, 0., 1_000_000.);
        attack.base_mul = raw.percent;
        attack.base_final_add = raw.flat;
        d.limited(
            p.ignite_key,
            1. + (raw.level - 1.) / 196.,
            0.,
            f64::INFINITY,
        );
        d.limited(
            p.physical_key,
            1. + (raw.level - 1.) / 392.,
            0.,
            f64::INFINITY,
        );
        d.limited(p.defense_key, raw.defense, 0., 1_000_000.);
        d.limited(p.arts_key, raw.intensity, 0., f64::INFINITY);
        d.limited(p.energy_key, raw.efficiency, 0., f64::INFINITY);
        d.add(p.max_energy_key, actor.max_energy);
        d.add(p.chance_key, raw.chance);
        d.add(p.critical_key, raw.increase);
        d.add(p.poise_output_key, 1. + raw.poise);
        d.limited(keys.stagger, 0., 0., f64::INFINITY);
        d.limited(keys.speed, 1., 0.1, 1.3);
        d.add(keys.turn, 1.);
        let skills = &p.skill_rules;
        d.add(skills.combo_cost, 0.);
        d.add(skills.normal_cost, 0.);
        d.add(skills.combo_extra, 0.);
        d.add(skills.normal_extra, 0.);
        d.add(skills.combo_scale, 1.);
        d.limited(skills.combo_recovery, 1., 0., f64::INFINITY);
        let mut will = 0.;
        for stat in &actor.stats {
            d.limited(stat.id, stat.value, 0., 100_000.);
            let factor = d.add(stat.factor, 0.);
            if stat.id == actor.primary {
                factor.derived += 0.005_f32 as f64;
            }
            if stat.id == actor.secondary {
                factor.derived += 0.002_f32 as f64;
            }
            if stat.id == keys.will {
                will = stat.value.floor();
            }
        }
        for resistance in &keys.resistances {
            d.add(resistance.taken, 1.);
            d.0.push(Field {
                key: resistance.key,
                base: Attribute::new(0.),
                resistance_from: Some(resistance.stat),
            });
        }
        let (mut output, mut taken) = (0., 0.);
        for bonus in &raw.healing {
            if bonus.output {
                output += bonus.value;
            } else {
                taken += bonus.value;
            }
        }
        d.add(p.heal_output_key, output);
        d.add(p.heal_taken_key, taken).derived = will * 0.001_f32 as f64;
        // 装备在属性槽中生效一次。攻击面板已带聚合基础修正，其明细只用于回执。
        for bonus in actor
            .bonuses
            .iter()
            .filter(|b| b.deck && b.key != p.attack_key)
        {
            if let Some(field) = d.0.iter_mut().find(|v| v.key == bonus.key) {
                let slot = if bonus.addition {
                    Slot::Addition
                } else {
                    Slot::BaseAddition
                };
                field.base.modify(slot, bonus.value);
            }
        }
        d.0.sort_unstable_by_key(|field| field.key);
        d
    }
    fn enemy(p: &Program, enemy: &Enemy) -> Deck {
        let mut d = Self::common(p, enemy.hp, enemy.level, enemy.shelter);
        d.add(p.max_poise_key, enemy.poise);
        d.add(p.recovery_key, enemy.recovery_frames * DT);
        d.limited(p.recovery_scalar_key, 1., 0., f64::INFINITY);
        d.add(p.heal_output_key, 0.);
        d.add(p.heal_taken_key, 0.);
        for (resistance, raw) in p.panel_keys.resistances.iter().zip(&enemy.resistances) {
            d.add(resistance.key, raw.percent);
            d.add(resistance.taken, raw.taken);
        }
        d.0.sort_unstable_by_key(|field| field.key);
        d
    }
}

impl Panels {
    pub fn new(p: &Program) -> Self {
        Self(std::sync::Arc::new(BaseTables {
            operators: p.actors.iter().map(|a| Deck::operator(p, a)).collect(),
            enemies: p.enemies.iter().map(|e| Deck::enemy(p, e)).collect(),
            profiles: p
                .hits
                .iter()
                .map(|h| damage::Profile::new(&p.panel_keys, h))
                .collect(),
        }))
    }
    pub fn profile(&self, hit: usize) -> &damage::Profile {
        &self.0.profiles[hit - 1]
    }
    fn fields(&self, owner: usize) -> &[Field] {
        let deck = if let Some(i) = enemy_index(owner) {
            self.0.enemies.get(i)
        } else {
            self.0.operators.get(owner.wrapping_sub(1))
        };
        deck.map_or(&[], |v| v.0.as_slice())
    }
    fn find(&self, owner: usize, key: usize) -> Option<&Field> {
        let fields = self.fields(owner);
        fields
            .binary_search_by_key(&key, |v| v.key)
            .ok()
            .map(|i| &fields[i])
    }
}

#[derive(Clone, Default)]
pub struct InheritedAttributes {
    pub max_health: Option<f64>,
    fields: Vec<(usize, Attribute, Attribute)>,
}

impl Program {
    // 属性读取、修正注册与来源明细共用同一选择规则，遍历时直接借用干员的四维属性。
    pub fn attribute_keys(
        &self,
        owner: usize,
        selector: &Selector,
    ) -> impl Iterator<Item = usize> + '_ {
        let actor = self.actors.get(owner.wrapping_sub(1));
        let (one, stats): (_, &[Stat]) = match (selector, actor) {
            (Selector::Specific { key }, _) => (Some(*key), &[]),
            (Selector::Main, Some(a)) => (Some(a.primary), &[]),
            (Selector::Secondary, Some(a)) => (Some(a.secondary), &[]),
            (Selector::All, Some(a)) => (None, &a.stats),
            (_, None) => (None, &[]),
        };
        one.into_iter().chain(stats.iter().map(|s| s.id))
    }
}

impl Engine<'_> {
    pub fn opening_attributes(&self) -> OpeningAttributes {
        let capture = |owner, active: &[usize]| {
            // 失衡结算时临时补出的两项倍率不属于实体面板。
            self.w
                .panels
                .fields(owner)
                .iter()
                .filter(|field| {
                    field.key != self.p.poise_output_key && field.key != self.p.poise_taken_key
                })
                .map(|field| AttributeValue {
                    key: field.key,
                    value: self
                        .read_field(owner, field.key, true, active, &[])
                        .unwrap()
                        .value(),
                })
                .collect()
        };
        let operators = self
            .p
            .actors
            .iter()
            .enumerate()
            .map(|(i, actor)| {
                let owner = i + 1;
                let active = self.w.buffs.active_modifiers(owner);
                let attributes: Vec<AttributeValue> = capture(owner, &active);
                let get = |key| attributes.iter().find(|a| a.key == key).unwrap().value;
                let mut values = [0.; 4];
                let mut factors = [0.; 4];
                for (index, stat) in actor.stats.iter().enumerate() {
                    values[index] = get(stat.id).floor();
                    factors[index] = get(stat.factor);
                }
                // 数值按登记顺序计算，分解明细按 Buff 的成员顺序展示。
                let mut modifiers = Vec::new();
                for pos in self.w.buffs.positions(owner) {
                    if !active.contains(pos) {
                        continue;
                    }
                    let buff = &self.w.buffs[*pos];
                    let definition = &self.p.effects[buff.def - 1];
                    for (index, modifier) in definition.modifiers.iter().enumerate() {
                        let value = buff.mods[index];
                        if value == damage::identity(modifier.slot) {
                            continue;
                        }
                        for key in self.p.attribute_keys(owner, &modifier.selector) {
                            for _ in 0..buff.layers {
                                modifiers.push(OpeningModifier {
                                    buff: buff.id,
                                    index,
                                    key,
                                    value,
                                });
                            }
                        }
                    }
                }
                OpeningOperator {
                    attack: resolve_attack(get(self.p.attack_key), values, factors),
                    combo_cooldown: actor.cooldown_factor(Category::comboSkill)
                        * get(self.p.skill_rules.combo_scale),
                    attributes,
                    modifiers,
                }
            })
            .collect();
        let enemies = (0..self.w.enemies.len())
            .map(|i| {
                let owner = enemy_id(i);
                capture(owner, &self.w.buffs.active_modifiers(owner))
            })
            .collect();
        OpeningAttributes { operators, enemies }
    }

    pub fn inherit_attributes(&self, body: usize) -> InheritedAttributes {
        let mods = self.w.buffs.active_modifiers(body);
        let fields = self
            .w
            .panels
            .fields(body)
            .iter()
            .map(|field| {
                let read = |converted| {
                    self.read_field(body, field.key, converted, &mods, &[])
                        .unwrap()
                };
                (field.key, read(true), read(false))
            })
            .collect();
        InheritedAttributes {
            max_health: None,
            fields,
        }
    }
    pub fn panel_base(&self, owner: usize, key: usize) -> Option<f64> {
        self.w.panels.find(owner, key).map(|field| field.base.raw)
    }
    pub fn applies_to(&self, owner: usize, modifier: &BuffAttribute, key: usize) -> bool {
        self.p
            .attribute_keys(owner, &modifier.selector)
            .any(|k| k == key)
    }
    pub fn read_field(
        &self,
        owner: usize,
        key: usize,
        converted: bool,
        modifiers: &[usize],
        instant: &[damage::Instant],
    ) -> Option<Attribute> {
        let mut field = if let Some(d) = self.w.panels.find(owner, key) {
            let mut attr = d.base;
            if let Some(source) = d.resistance_from {
                let stat = self
                    .read_field(owner, source, true, modifiers, instant)?
                    .value()
                    .floor();
                attr.derived = (1. - 1. / (stat * 0.001_f32 as f64 + 1.)) * 100.;
            }
            attr
        } else if let Some(soul) = self.w.objects.get(owner).and_then(|o| o.soul.as_ref()) {
            let (_, with, without) = soul.attributes.fields.iter().find(|(k, _, _)| *k == key)?;
            let mut attr = if converted { *with } else { *without };
            if key == self.p.max_hp_key {
                attr.raw = soul.attributes.max_health.unwrap_or(attr.raw);
            }
            attr
        } else {
            return None;
        };
        if let Some(v) = self
            .w
            .attribute_overrides
            .iter()
            .rev()
            .find(|r| r.owner == owner && r.key == key)
        {
            field.raw = v.value;
        }
        for &index in modifiers {
            let buff = &self.w.buffs[index];
            for (i, m) in self.p.effects[buff.def - 1].modifiers.iter().enumerate() {
                if (!converted && m.converted) || !self.applies_to(owner, m, key) {
                    continue;
                }
                for _ in 0..buff.layers {
                    field.modify(m.slot, buff.mods[i]);
                }
            }
        }
        for m in instant
            .iter()
            .filter(|m| m.owner == owner && m.attribute == key)
        {
            field.modify(m.slot, m.value);
        }
        Some(field)
    }
    pub fn attribute(&self, owner: usize, key: usize, armed: bool) -> f64 {
        self.read_field(owner, key, true, &self.w.buffs.active_modifiers(owner), &[])
            .map_or(0., |v| if armed { v.armed() } else { v.value() })
    }
    pub fn source_attribute(&self, owner: usize, selector: &Selector, armed: bool) -> Result<f64> {
        let owner = self.w.objects.source(owner);
        let mut keys = self.p.attribute_keys(owner, selector).peekable();
        if keys.peek().is_none() {
            return Err(Fault::Unsupported("attribute selector without operator"));
        }
        let mods = self.w.buffs.active_modifiers(owner);
        let mut sum = 0.;
        for k in keys {
            let field = self
                .read_field(owner, k, false, &mods, &[])
                .ok_or(Fault::Unsupported("unknown source attribute"))?;
            sum += if armed { field.armed() } else { field.value() };
        }
        Ok(sum)
    }
    pub fn store_attribute(
        &mut self,
        c: Context,
        s: &mut Scope,
        op: &AttributeRead,
    ) -> Result<bool> {
        let Some(owner) = self
            .targets(c, s, &op.target)?
            .into_iter()
            .find(|&i| !is_point(i))
        else {
            return Ok(false);
        };
        let mut number = match &op.field {
            ReadField::Attribute {
                selector, armed, ..
            } => self.source_attribute(owner, selector, *armed)?,
            ReadField::CurrentPoise => self
                .w
                .poise_vitals(owner)
                .map(|v| v.poise)
                .ok_or(Fault::Unsupported("current poise without ledger"))?,
            ReadField::CurrentHealth => self
                .w
                .vitals(owner)
                .map(|v| v.health)
                .ok_or(Fault::Unsupported("current health without ledger"))?,
            ReadField::MaxHealth => self
                .w
                .vitals(owner)
                .map(|v| v.max_health)
                .ok_or(Fault::Unsupported("max health without ledger"))?,
        };
        if op.floor {
            number = (number / self.read(c, &s.board, op.divisor)?).floor();
        }
        number =
            self.read(c, &s.board, op.base)? + number * self.read(c, &s.board, op.multiplier)?;
        if matches!(op.field, ReadField::Attribute { catalog: false, .. }) {
            number = number as f32 as f64;
        }
        self.write(
            c,
            &mut s.board,
            op.key,
            Cell {
                number,
                ..Cell::default()
            },
        )?;
        Ok(true)
    }
}
