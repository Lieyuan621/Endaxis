//! 独立战斗内核。每个 [Battle] 独占可变战斗状态，原生程序可以同时推进多场战斗。
//! Wasm 构建只在边界层保留批量输入、回执和切面句柄。
#![cfg_attr(not(target_arch = "wasm32"), forbid(unsafe_code))]

mod battle;
mod origin;
pub use origin::Producer;
use origin::{CastOrigin, DeferredCast};
mod output;
mod receipts;
mod summary;
pub use receipts::{Event, Receipt, ReceiptBatch};
pub use summary::{
    AttributeValue, BattleSummary, OpeningAttributes, OpeningModifier, OpeningOperator,
    OperatorEnergy, VitalState,
};
pub use summary::{ExecutionReport, NodeExecution, NodeRead};
mod rules;
mod validate;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod wire;
pub use battle::{Battle, BattleError, BattleState, Checkpoint, Opening, SharedProgram};
use wire::program::*;
pub use wire::program::{self, Program, ABI};
mod model;
use model::*;

mod values;
use values::*;
mod actions;
mod activity;
mod archery;
mod attributes;
mod buff_actions;
mod buff_store;
mod buffs;
mod combo;
mod conditions;
mod control;
mod cooldowns;
mod damage;
mod enemies;
mod entity_skills;
mod environment;
mod grants;
mod healing;
mod hit_marks;
mod infliction;
mod knock_down;
mod objects;
mod party;
mod poise;
mod projectiles;
mod queries;
mod random;
mod shields;
mod timeline;
use timeline::*;
mod dash;
mod events;
use events::{Amount, BuffChange, BuffEvent, DamageEvent, DamageInfo, EventData, Payload};
mod inputs;
mod markers;
mod planning;
mod plunge;
mod recording;
mod resources;
mod semantic;
mod skills;
mod slots;
mod tags;
mod targets;
mod time;
mod trace;
mod world;

struct Engine<'a> {
    p: &'a Program,
    timeline: &'a InputTimeline,
    automatic_death: bool,
    w: &'a mut World,
    log: receipts::Recorder<'a>,
    trace: Option<&'a std::cell::RefCell<trace::Capture>>,
    #[cfg(feature = "coverage")]
    visits: &'a mut [u32],
    active: Vec<(usize, actions::ReentryHost)>,
    pending: Vec<buff_actions::Pending>,
    processing: Option<Context>,
    depth: u32,
}
