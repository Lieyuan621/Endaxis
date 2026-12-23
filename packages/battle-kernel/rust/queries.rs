//! 运行中的技能、队伍槽位与 Buff 查询。查询指令只写明示的输出变量。
use super::*;

impl Engine<'_> {
    pub fn text_operand(&self, c: Context, board: &Board, arg: &TextArg) -> Result<usize> {
        match *arg {
            TextArg::Variable { key } => self
                .lookup_text(c, board, key)
                .ok_or(Fault::Unsupported("string operand has no value")),
            TextArg::Constant { value } => Ok(value),
        }
    }

    pub fn field_action(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        let (key, number) = match &self.p.code[pc - 1].op {
            Op::RecordCast => {
                let cast = s.payload.cast;
                let Some(pos) = c.producer.buff().and_then(|id| self.locate(id)) else {
                    return Ok(false);
                };
                if cast == 0 {
                    return Ok(false);
                }
                if !self.w.buffs[pos]
                    .recorded_casts
                    .iter()
                    .any(|&v| self.w.same_cast(v, cast))
                {
                    self.w.buffs[pos].recorded_casts.push(cast);
                }
                return Ok(true);
            }
            Op::TimelineFrame { key } => {
                let frame = if c.skill != 0 {
                    s.local_frame
                } else if let Some(m) = self
                    .w
                    .members
                    .get(c.owner.wrapping_sub(1))
                    .filter(|m| m.ability.active.is_some())
                {
                    m.ability.current_frame
                } else {
                    return Ok(false);
                };
                (*key, frame.round_ties_even())
            }
            Op::SlotElement {
                slot,
                fallback,
                key,
            } => {
                let n = self.read(c, &s.board, *slot)?.trunc();
                let code = (n >= 0.)
                    .then(|| self.p.targeting.slots.get(n as usize))
                    .flatten()
                    .and_then(|&v| self.p.actors.get(v.wrapping_sub(1)))
                    .and_then(|v| v.element_code);
                (*key, code.map_or(*fallback, |v| v as f64))
            }
            Op::StoreField { field, target, key } => {
                let Some(id) = self
                    .targets(c, s, target)?
                    .into_iter()
                    .find(|&v| v > 0 && v <= self.p.actors.len())
                else {
                    return Ok(false);
                };
                let operator = &self.p.actors[id - 1];
                let code = match field {
                    StoreField::Code => operator.element_code,
                    StoreField::Profession => operator.profession,
                    StoreField::Slot => self.p.targeting.slots.iter().position(|&v| v == id),
                    StoreField::Character => {
                        if operator.character_type == 0 {
                            return Ok(false);
                        }
                        self.dynamic_board(c, &mut s.board, *key)
                            .set_text(*key, operator.character_type);
                        return Ok(true);
                    }
                };
                let Some(code) = code else { return Ok(false) };
                (*key, code as f64)
            }
            Op::Integer { key, low, high } => {
                let bound = |v| {
                    self.read(c, &s.board, v)
                        .map(|n| (n as f32 - EPS as f32).ceil() as f64)
                };
                let (a, b) = (bound(*low)?, bound(*high)?);
                if a > b || a < i32::MIN as f64 || b > i32::MAX as f64 {
                    return Err(Fault::Unsupported("invalid random integer bounds"));
                }
                let sample = self.sample(random::Kind::Probability, c.cast, c.source);
                (*key, (a + (sample * (b - a)).trunc()) as f32 as f64)
            }
            _ => unreachable!(),
        };
        self.event_number(c, &mut s.board, key, number, false);
        Ok(true)
    }
    pub fn buff_value_check(&mut self, c: Context, s: &mut Scope, test: &Check) -> Result<bool> {
        let Check::BuffValue {
            target,
            query,
            key,
            save,
            op,
            value,
        } = test
        else {
            unreachable!()
        };
        let Some(owner) = self.first_entity(c, s, target)? else {
            return Ok(false);
        };
        let Some(instance) = self
            .w
            .buffs
            .owned_by(owner)
            .find(|v| v.registered && !v.dead && self.matches_effect(v.def, query))
        else {
            return Ok(false);
        };
        let n = instance.scope.board.lookup(*key).map_or(0., |v| v.number);
        self.event_number(c, &mut s.board, *save, n, false);
        Ok(rules::compare(n, *op, self.read(c, &s.board, *value)?))
    }
}
