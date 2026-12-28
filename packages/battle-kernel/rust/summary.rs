//! 开场属性和战斗结算分别按需读取。活动对象、Buff、冷却和随机状态保留在 Battle 内。
use super::{output::Field, Vitals, World};

macro_rules! summary {
    ($($(#[$meta:meta])* struct $ty:ident { $($key:ident: $field:ty),+ $(,)? })*) => {
        $(
            $(#[$meta])*
            #[derive(Clone, Debug, PartialEq)]
            pub struct $ty { $(pub $key: $field,)+ }
            impl Field for $ty {
                fn write(self, out:&mut Vec<f64>) { $(self.$key.write(out);)+ }
                fn read(fields:&mut &[f64]) -> Self {
                    Self { $($key:<$field>::read(fields),)+ }
                }
            }
        )*
        pub(crate) const LAYOUT: &str = concat!(
            $("[\"", stringify!($ty), "\"",
                $(",[\"",stringify!($key),"\",\"",stringify!($field),"\"]",)+ "]\n",)*
        );
        #[cfg(target_arch="wasm32")]
        #[used]
        #[link_section="endaxis.summary"]
        static DESCRIPTION:[u8;LAYOUT.len()]=*LAYOUT.as_bytes().first_chunk().unwrap();
    }
}

summary! {
    struct NodeRead {
        variable: Option<usize>,
        number: Option<f64>,
        text: Option<usize>,
        condition: Option<usize>,
        passed: Option<bool>,
    }
    struct NodeExecution {
        pc: usize,
        frame: i32,
        parent: Option<usize>,
        phase: usize,
        cast: usize,
        origin: usize,
        owner: usize,
        skill: usize,
        buff: Option<usize>,
        entity: Option<usize>,
        listener: usize,
        signal: usize,
        response: usize,
        call: Option<usize>,
        outcome: Option<bool>,
        start: usize,
        end: usize,
        passed: Option<bool>,
        failed: bool,
        reads: Vec<NodeRead>,
    }
    #[derive(Default)]
    struct ExecutionReport {
        nodes: Vec<NodeExecution>,
        truncated: bool,
    }
    struct AttributeValue {
        key: usize,
        value: f64,
    }
    struct OpeningModifier {
        buff: usize,
        index: usize,
        key: usize,
        value: f64,
    }
    struct OpeningOperator {
        attributes: Vec<AttributeValue>,
        modifiers: Vec<OpeningModifier>,
        attack: f64,
        combo_cooldown: f64,
    }
    struct OpeningAttributes {
        operators: Vec<OpeningOperator>,
        enemies: Vec<Vec<AttributeValue>>,
    }
    struct VitalState {
        health: f64,
        max_health: f64,
        poise: f64,
        max_poise: f64,
        broken: bool,
    }
    struct OperatorEnergy {
        energy: f64,
        max_energy: f64,
        allowed_energy: Option<Vec<usize>>,
    }
    struct BattleSummary {
        frame: i32,
        damage: f64,
        hits: usize,
        critical_draws: usize,
        probability_draws: usize,
        range_draws: usize,
        sp: f64,
        returned_sp: f64,
        recovery_pause: f64,
        dash_spent: f64,
        dash_overdraft: bool,
        members: Vec<OperatorEnergy>,
        enemies: Vec<VitalState>,
    }
}

impl From<&Vitals> for VitalState {
    fn from(v: &Vitals) -> Self {
        Self {
            health: v.health,
            max_health: v.max_health,
            poise: v.poise,
            max_poise: v.max_poise,
            broken: v.broken,
        }
    }
}

impl From<&World> for BattleSummary {
    fn from(w: &World) -> Self {
        let draws = w.random.draws();
        Self {
            frame: w.frame,
            critical_draws: draws.critical,
            probability_draws: draws.probability,
            range_draws: draws.range,
            damage: w.damage,
            hits: w.hits,
            sp: w.sp.current(),
            returned_sp: w.sp.returned(),
            recovery_pause: w.sp.recovery_pause(),
            dash_spent: w.dash.spent,
            dash_overdraft: w.dash.overdraft,
            members: w
                .members
                .iter()
                .map(|m| OperatorEnergy {
                    energy: m.energy,
                    max_energy: m.max_energy,
                    allowed_energy: m.allowed_energy.clone(),
                })
                .collect(),
            enemies: w
                .enemies
                .iter()
                .map(|e| VitalState::from(&e.vitals))
                .collect(),
        }
    }
}

impl BattleSummary {
    pub fn write_to(self, out: &mut Vec<f64>) {
        out.clear();
        self.write(out);
    }
}
