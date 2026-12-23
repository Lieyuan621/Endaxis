//! 动作的直接来源。Buff 或能力实体触发技能时，直接来源与被继承的施法身份各自独立。
use crate::model::Context;

#[derive(Debug, Default, Copy, Clone, PartialEq, Eq)]
pub enum Producer {
    #[default]
    Action,
    Buff(usize),
    AbilityEntity(usize),
}

impl Producer {
    pub fn buff(self) -> Option<usize> {
        match self {
            Self::Buff(id) => Some(id),
            _ => None,
        }
    }
    pub fn ability_entity(self) -> Option<usize> {
        match self {
            Self::AbilityEntity(id) => Some(id),
            _ => None,
        }
    }
}

#[derive(Default, Copy, Clone)]
pub struct CastOrigin {
    pub producer: Producer,
    pub cast: usize,
    pub origin: usize,
}
impl From<Context> for CastOrigin {
    fn from(c: Context) -> Self {
        Self {
            producer: c.producer,
            cast: c.cast,
            origin: c.origin,
        }
    }
}

#[derive(Clone, Copy)]
pub struct DeferredCast {
    pub skill: usize,
    pub input: usize,
    pub inherited: usize,
    pub source: CastOrigin,
    pub skip_cost: bool,
    pub require_castable: bool,
}
