//! 护盾初值和分类吸收规则在创建时冻结。启用时排序，消耗时倒序遍历当次清单。
use super::*;

#[derive(Clone)]
pub struct Shield {
    pub value: f64,
    remaining_hits: i32,
    absorptions: Vec<(usize, f64, f64)>,
}
#[derive(Clone, Copy)]
pub struct ActiveShield {
    pub owner: usize,
    pub buff: usize,
    index: usize,
    priority: bool,
}

impl Shield {
    fn consumed(&self, rule: &ShieldRule) -> bool {
        self.remaining_hits == 0 || (!rule.infinite && self.value <= EPS)
    }
    fn absorb(&mut self, rule: &ShieldRule, element: usize, value: f64) -> (f64, bool) {
        if self.consumed(rule) || value <= EPS {
            return (value, false);
        }
        let (_, ratio, scale) = self
            .absorptions
            .iter()
            .rev()
            .find(|&&(key, _, _)| key == element)
            .copied()
            .unwrap_or((element, 1., 1.));
        if ratio <= EPS || scale <= EPS {
            return (value, false);
        }
        let blocked = ratio * value;
        let cost = blocked / scale;
        let mut result = if !rule.infinite && self.value + EPS < cost {
            let previous = std::mem::take(&mut self.value);
            value - scale * previous
        } else {
            if !rule.infinite {
                self.value -= cost;
            }
            value - blocked
        };
        if self.remaining_hits > 0 {
            self.remaining_hits -= 1;
        }
        let consumed = self.consumed(rule);
        if consumed && rule.absorb_all {
            result = value - blocked;
        }
        (result.max(0.), consumed && rule.remove_buff)
    }
}

impl Engine<'_> {
    pub fn create_shields(
        &self,
        c: Context,
        owner: usize,
        board: &Board,
        rules: &[ShieldRule],
    ) -> Result<Vec<Shield>> {
        rules
            .iter()
            .map(|rule| {
                let attr = if rule.attribute == 0 {
                    0.
                } else {
                    let source = if rule.source { c.source } else { owner };
                    self.read_field(
                        source,
                        rule.attribute,
                        true,
                        &self.w.active_modifiers(source),
                        &[],
                    )
                    .ok_or(Fault::Unsupported("unknown shield attribute"))?
                    .value()
                };
                let read = |value| self.modifier_value(c.source, board, value);
                let value = attr * read(rule.multiplier)? + read(rule.addition)?;
                let count = read(rule.count)?;
                if !value.is_finite() || !count.is_finite() || count != count.trunc() {
                    return Err(Fault::Unsupported("invalid shield"));
                }
                let absorptions = rule
                    .absorptions
                    .iter()
                    .map(|a| Ok((a.element, read(a.ratio)?, read(a.scale)?)))
                    .collect::<Result<Vec<_>>>()?;
                Ok(Shield {
                    value: value.max(0.),
                    remaining_hits: count as i32,
                    absorptions,
                })
            })
            .collect()
    }
    pub fn finite_shields(&self, owner: usize) -> f64 {
        self.w
            .shields
            .iter()
            .filter(|s| s.owner == owner)
            .filter_map(|s| {
                let b = self.w.buffs.iter().find(|b| b.id == s.buff)?;
                (!self.p.effects[b.def - 1].shields[s.index].infinite)
                    .then_some(b.shields[s.index].value)
            })
            // 空集合也会被写入变量。显式从正零开始，避免浮点 sum 产生 -0。
            .fold(0., |total, value| total + value)
    }
    pub fn enable_shields(&mut self, buff: usize, owner: usize, on: bool) -> Result {
        if !on {
            self.w.shields.retain(|s| s.buff != buff);
            return Ok(());
        }
        let previous = self.finite_shields(owner);
        let buffs = &self.w.buffs;
        let def = buffs.iter().find(|b| b.id == buff).unwrap().def;
        for (index, rule) in self.p.effects[def - 1].shields.iter().enumerate() {
            self.w.shields.push(ActiveShield {
                owner,
                buff,
                index,
                priority: rule.priority,
            });
        }
        let ttl = |s: &ActiveShield| {
            buffs
                .iter()
                .find(|b| b.id == s.buff)
                .map_or(f64::INFINITY, |b| {
                    if b.remaining < 0. {
                        f64::INFINITY
                    } else {
                        b.remaining
                    }
                })
        };
        self.w.shields.sort_by(|a, b| {
            a.owner.cmp(&b.owner).then_with(|| {
                if a.owner == owner {
                    a.priority
                        .cmp(&b.priority)
                        .then_with(|| ttl(a).total_cmp(&ttl(b)))
                } else {
                    std::cmp::Ordering::Equal
                }
            })
        });
        let current = self.finite_shields(owner);
        self.dispatch(
            owner,
            Signal::afterAddedShield,
            Payload {
                source: owner,
                target: owner,
                data: EventData::ShieldGain(current - previous),
                ..Payload::default()
            },
        )
    }
    pub fn absorb_damage(&mut self, owner: usize, element: usize, mut value: f64) -> Result<f64> {
        let shields: Vec<_> = self
            .w
            .shields
            .iter()
            .rev()
            .filter(|s| s.owner == owner)
            .copied()
            .collect();
        for shield in shields {
            if value <= 0. {
                break;
            }
            let Some(buff) = self.w.buffs.iter_mut().find(|b| b.id == shield.buff) else {
                continue;
            };
            let rule = &self.p.effects[buff.def - 1].shields[shield.index];
            let (remaining, finish) = buff.shields[shield.index].absorb(rule, element, value);
            value = remaining;
            if finish {
                self.finish(shield.buff, Reason::other)?;
            }
        }
        Ok(value)
    }
}
