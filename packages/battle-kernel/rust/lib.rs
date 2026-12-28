//! 独立战斗内核。每个 [Battle] 独占可变战斗状态，原生程序可以同时推进多场战斗。
//! Wasm 构建只在边界层保留批量输入、回执和切面句柄。
#![cfg_attr(not(target_arch = "wasm32"), forbid(unsafe_code))]

// 对外会话、程序格式与输出
mod battle;
mod output;
mod receipts;
mod summary;
mod trace;
mod validate;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod wire;

// 战斗状态与帧推进
mod engine;
mod environment;
mod model;
mod origin;
mod random;
mod time;
mod world;

// 动作执行与事件派发
mod actions;
mod conditions;
mod events;
mod queries;
mod rules;
mod semantic;
mod tags;
mod targets;
mod timeline;
mod values;

// 输入、控制与技能
mod archery;
mod casts;
mod combo;
mod control;
mod cooldowns;
mod dash;
mod inputs;
mod planning;
mod plunge;
mod recording;
mod skills;
mod slots;

// 敌人、能力实体与状态效果
mod buff_actions;
mod buff_store;
mod buffs;
mod enemies;
mod entity_skills;
mod grants;
mod id_index;
mod markers;
mod object_store;
mod objects;
mod party;
mod projectiles;

// 资源与战斗结算
mod activity;
mod attributes;
mod damage;
mod healing;
mod hit_marks;
mod infliction;
mod knock_down;
mod poise;
mod resources;
mod shields;

pub use battle::{Battle, BattleError, BattleState, Checkpoint, Opening, SharedProgram};
pub use origin::Producer;
pub use receipts::{Event, Receipt, ReceiptBatch};
pub use summary::{
    AttributeValue, BattleSummary, ExecutionReport, NodeExecution, NodeRead, OpeningAttributes,
    OpeningModifier, OpeningOperator, OperatorEnergy, VitalState,
};
pub use wire::program::{self, Program, ABI};

use buff_store::Buff;
use engine::Engine;
use events::{Amount, BuffChange, BuffEvent, DamageEvent, DamageInfo, EventData, Payload};
use grants::GrantInfo;
use model::*;
use origin::{CastOrigin, DeferredCast};
use skills::Cast;
use timeline::*;
use values::*;
use wire::program::*;
use world::World;
