//! 带类型的战斗回执。回执按实际字段长度紧凑存储，多个批次可以直接拼接。
//! 原生调用者按需迭代 Event，Wasm 调用者只需要复制一次整批数据。

use super::{output::Field, InputTimeline, Producer};

/// 预览输出完整事实。试排和回放只需要把判定结果及其施放身份交给编辑器。
#[derive(Clone, Copy)]
enum Output {
    Full,
    Trial,
    Recording,
}

impl Output {
    fn accepts(self, event: &Event) -> bool {
        use Event::*;
        match self {
            Self::Full => true,
            Self::Trial => matches!(
                event,
                CastPlaced { .. }
                    | CastAllocated { .. }
                    | CastIdentity { .. }
                    | Input { .. }
                    | DashBlocked { .. }
                    | BlockedPresentation { .. }
                    | SkillGate { .. }
                    | Mismatch { .. }
                    | InputUnknown { .. }
                    | Blocked { .. }
                    | InterruptionUnknown { .. }
            ),
            Self::Recording => matches!(
                event,
                CastPlaced { .. }
                    | Input { .. }
                    | PlayerCast { .. }
                    | PlayerSkill { .. }
                    | PlayerJump { .. }
                    | PlayerSwitch { .. }
                    | PlayerDodge { .. }
            ),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Receipt {
    pub frame: i32,
    pub event: Event,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ReceiptBatch {
    words: Vec<f64>,
    count: usize,
}

pub(crate) struct Recorder<'a> {
    batch: &'a mut ReceiptBatch,
    output: Output,
}

impl<'a> Recorder<'a> {
    pub(crate) fn len(&self) -> usize {
        self.batch.len()
    }

    pub(crate) fn new(batch: &'a mut ReceiptBatch, timeline: &InputTimeline) -> Self {
        batch.clear();
        let output = if timeline
            .recording
            .as_ref()
            .is_some_and(|input| !input.full_receipts)
        {
            Output::Recording
        } else if timeline.trial.is_some() {
            Output::Trial
        } else {
            Output::Full
        };
        Self { batch, output }
    }

    pub(crate) fn record(&mut self, frame: i32, event: Event) {
        if self.output.accepts(&event) {
            self.batch.record(frame, event);
        }
    }
}

impl ReceiptBatch {
    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    pub fn as_words(&self) -> &[f64] {
        &self.words
    }

    pub(crate) fn clear(&mut self) {
        self.words.clear();
        self.count = 0;
    }

    pub fn iter(&self) -> impl Iterator<Item = Receipt> + '_ {
        let mut words = self.as_words();
        std::iter::from_fn(move || {
            let tag = *words.first()? as usize;
            let frame = words[1] as i32;
            let (fields, rest) = words[3..].split_at(words[2] as usize);
            words = rest;
            Some(Receipt {
                frame,
                event: Event::from_fields(tag, fields),
            })
        })
    }
}

impl FromIterator<Receipt> for ReceiptBatch {
    fn from_iter<T: IntoIterator<Item = Receipt>>(iter: T) -> Self {
        let mut batch = Self::default();
        for claim in iter {
            batch.record(claim.frame, claim.event);
        }
        batch
    }
}

macro_rules! events {
    ($($name:ident { $($field:ident:$ty:ty),+ $(,)? })*) => {
        #[derive(Clone, Debug, PartialEq)]
        pub enum Event { $($name { $($field: $ty,)+ },)* }
        enum Code { $($name,)* }

        impl ReceiptBatch {
            fn record(&mut self, frame:i32, event:Event) {
                let out = &mut self.words;
                let start = out.len();
                match event {
                    $(Event::$name { $($field,)+ } => {
                        out.extend_from_slice(&[(Code::$name as usize + 1) as f64, frame as f64, 0.0]);
                        $($field.write(out);)+
                    })*
                }
                out[start + 2] = (out.len() - start - 3) as f64;
                self.count += 1;
            }
        }

        impl Event {
            fn from_fields(tag:usize, mut fields:&[f64]) -> Self {
                let event = match tag {
                    $(key if key == Code::$name as usize + 1 => Self::$name {
                        $($field: <$ty>::read(&mut fields),)+
                    },)*
                    _ => unreachable!("private receipt batch"),
                };
                debug_assert!(fields.is_empty());
                event
            }
        }

        pub(crate) const LAYOUT:&str=concat!(
            $("[\"",stringify!($name),"\"",
              $(",[\"",stringify!($field),"\",\"",stringify!($ty),"\"]",)+ "]\n",)*
        );
        #[cfg(target_arch="wasm32")]
        #[used]
        #[link_section="endaxis.events"]
        static DESCRIPTION:[u8;LAYOUT.len()]=*LAYOUT.as_bytes().first_chunk().unwrap();
    }
}

events! {
    PlayerCast { cast: usize, origin: usize, actor: usize, press: usize, skill: usize, action: usize }
    PlayerSkill { cast: usize, skill: usize, jump: i32 }
    PlayerJump { actor: usize, press: usize }
    PlayerSwitch { actor: usize, press: usize }
    PlayerDodge { actor: usize, id: usize, press: usize, backward: bool }
    ItemUsed { actor: usize, id: usize, item: usize }
    EnemyLife { enemy: usize, previous: u8, phase: u8, tick: i32 }
    ClearHealth { owner: usize, old: f64 }
    SpGain {
        cast: usize,
        source: usize,
        cause: Producer,
        base: f64,
        previous: f64,
        current: f64,
        origin_kind: usize,
        method: usize,
        requested: f64,
        origin: usize,
        skill: usize,
    }
    SpRecovery { base: f64, previous: f64, current: f64 }
    SpCost { cast: usize, base: f64, previous: f64, current: f64 }
    Energy {
        cast: usize,
        source: usize,
        target: usize,
        cause: Producer,
        base: f64,
        requested: f64,
        previous: f64,
        current: f64,
        applied: bool,
        payment: bool,
        origin: usize,
        skill: usize,
        clamped: bool,
    }
    Start {
        owner: usize,
        cast: usize,
        skill: usize,
        cause: Producer,
        action_cast: usize,
        action_origin: usize,
    }
    End { owner: usize, cast: usize, skill: usize }
    Interrupt { owner: usize, cast: usize, skill: usize, successor: usize, reason: usize }
    Boundary { cast: usize, duration: f64 }
    Opened { owner: usize, cast: usize, skill: usize, start: f64 }
    Closed { owner: usize, cast: usize, skill: usize, start: f64 }
    Jumped { owner: usize, cast: usize, skill: usize, destination: i32 }
    Mismatch { cast: usize, skill: usize }
    Blocked { cast: usize, current_cast: usize, timeline_frame: f64, assessed: usize }
    Control { cast: usize, by_skill: bool }
    ControlBlocked { actor: usize }
    ControlTag { actor: usize, blocked_actor: usize, cast: usize, by_skill: bool }
    Cost { owner: usize, cast: usize, skill: usize, paid: f64, sp: f64, energy: f64 }
    CostMissing {
        cast: usize,
        payment: bool,
        rejected: bool,
        missing_sp: bool,
        sp_cost: f64,
        sp: f64,
        missing_energy: bool,
        energy_cost: f64,
        energy: f64,
    }
    Input { cast: usize, accepted: bool, scheduled: i32 }
    BlockedPresentation { cast: usize }
    Test { owner: usize, cast: usize, skill: usize, pc: usize, passed: bool, index: usize }
    Step { owner: usize, cast: usize, skill: usize, pc: usize }
    Launch {
        cast: usize,
        id: usize,
        pc: usize,
        cause: Producer,
        source: usize,
        owner: usize,
    }
    Spawn {
        id: usize,
        actor: usize,
        cast: usize,
        cause: Producer,
        definition: usize,
        skill: usize,
        life: f64,
        source: usize,
        action_cast: usize,
        origin: usize,
        owner: usize,
    }
    Child { owner: usize, source: usize, definition: usize, skill: usize }
    Dispose { id: usize, actor: usize, definition: usize, reason: usize }
    Initializer { owner: usize, origin: usize, definition: usize }
    Buff {
        from_infliction: bool,
        id: usize,
        owner: usize,
        serial: usize,
        definition: usize,
        source: usize,
        cast: usize,
        origin: usize,
        cause: Producer,
        physical: usize,
        global: usize,
        action_owner: usize,
        skill: usize,
        action_cast: usize,
        independent: bool,
    }
    Enable { id: usize, enabled: bool }
    Apply {
        id: usize,
        layers: usize,
        enabled: bool,
        finite: bool,
        source: usize,
        cast: usize,
        cause: Producer,
        icon: usize,
        physical: usize,
        global: usize,
        origin: usize,
        display: f64,
        marker: usize,
        from_infliction: bool,
        action_owner: usize,
        action_cast: usize,
        independent: bool,
    }
    Remove { id: usize, layers: usize, reason: usize, released: bool }
    Layer {
        id: usize,
        layers: usize,
        previous: usize,
        source: usize,
        cast: usize,
        cause: Producer,
        origin: usize,
        action_owner: usize,
        action_cast: usize,
        global: usize,
        independent: bool,
    }
    Attempt { id: usize, layers: usize, increment: usize, cast: usize }
    Effect { id: usize, index: usize, value: f64, attribute: usize }
    Inflict {
        source: usize,
        cast: usize,
        target: usize,
        element: usize,
        extra: bool,
        previous: usize,
        layers: usize,
        current: usize,
        count: usize,
        skill: usize,
        origin: usize,
    }
    Clock {
        phase: u8,
        id: usize,
        target: usize,
        actor: usize,
        cast: usize,
        cause: Producer,
        curve: usize,
        scale: f64,
        duration: f64,
        origin: usize,
        owner: usize,
        skill: usize,
        action_cast: usize,
    }
    ObjectCooldown { owner: usize, skill: usize, phase: usize, remaining: f64 }
    MarkerCreated { owner: usize, instance: usize, key: usize, start: f64, expires: f64 }
    MarkerFinished { owner: usize, instance: usize, key: usize, reason: usize }
    Pickup { source: usize, owner: usize, group: usize, phase: u8, visitor: usize }
    Modifier {
        origin: usize,
        id: usize,
        side: usize,
        attribute: usize,
        slot: usize,
        value: f64,
        zone: usize,
    }
    Strike {
        value: f64,
        before_absorption: f64,
        actual: f64,
        remaining: f64,
        critical: bool,
        multiplier: f64,
        defense: f64,
        resistance: f64,
        weakness_shelter: f64,
        ignite: f64,
        physical: f64,
        normal: f64,
        critical_damage: f64,
        expected: f64,
    }
    Poise {
        source: usize,
        base: f64,
        previous: f64,
        current: f64,
        amount: f64,
        broke: bool,
        recovering: bool,
        target: usize,
        change: f64,
        delta: f64,
        ignore_immune: bool,
        broken: bool,
    }
    Presentation { source: usize, cast: usize, active: bool, skill: usize, origin: usize }
    Cooldown { cast: usize, frames: f64, deferred: bool }
    Ready { owner: usize, skill: usize }
    DamageEffect { id: usize, modifier: usize, processor: usize, value: f64, visible: bool }
    Adjustment { buff: usize, side: usize, zone: usize, addition: f64, consumed: bool }
    ComboOpened { owner: usize, sequence: usize, skill: usize, frames: f64 }
    ComboExpired { owner: usize, sequence: usize, skill: usize }
    ComboConsumed { owner: usize, sequence: usize, skill: usize }
    ComboMissing { cast: usize, expected: usize, skill: usize, reason: usize, unmodeled: bool }
    Consumed {
        buff: usize,
        source: usize,
        cast: usize,
        layers: usize,
        target: usize,
        definition: usize,
        absorbed: bool,
    }
    Panel {
        attack: f64,
        raw: f64,
        armed: f64,
        actual_base: f64,
        slots: [f64; 8],
        attributes: [f64; 4],
        coefficients: [f64; 4],
        has_minimum: bool,
        minimum: f64,
        has_maximum: bool,
        maximum: f64,
    }
    Changed { id: usize, layers: usize }
    KnockDown { source: usize, target: usize, kind: usize, active: bool }
    GlobalBuff {
        id: usize,
        key: usize,
        source: usize,
        cast: usize,
        cause: Producer,
        origin: usize,
        actor: usize,
    }
    Knot { source: usize, previous: usize, current: usize, target: usize }
    Recovered { poise: f64, target: usize, broken: bool }
    PassiveUi { source: usize, target: usize, value: f64 }
    SlotChanged {
        owner: usize,
        key: usize,
        target: usize,
        previous: usize,
        inherit: bool,
        progress: f64,
    }
    InitialValue { skill: usize, key: usize, value: f64 }
    BuffCountValue { key: usize, by_tag: bool, count: usize }
    TableValue { column: usize, scale: f64, arts: f64, result: f64 }
    Computed { pc: usize, left: f64, right: f64, result: f64, has_left: bool, has_right: bool }
    BeginHit {
        source: usize,
        target: usize,
        id: usize,
        owner: usize,
        origin: usize,
        cast: usize,
        cause: Producer,
        part: usize,
        forced: i32,
        eligible: bool,
        breaks: bool,
        stagger: f64,
        burst: usize,
        physical: bool,
        category: usize,
        execution: usize,
    }
    DamageZones { combined: [f64; 7], attacker: [f64; 7], defender: [f64; 7] }
    DamageFormula {
        base: f64,
        final_attack: f64,
        calculation: f64,
        direct: f64,
        scales: f64,
        finisher: f64,
        transferred: bool,
        transfer: f64,
        current_attack: f64,
        can_critical: bool,
        chance: f64,
        increase: f64,
        average: f64,
        defense: f64,
        percent: f64,
        has_base_percent: bool,
        base_percent: f64,
        taken: f64,
        weakness: f64,
        shelter: f64,
        percent_factor: f64,
        level_factor: f64,
        has_level: bool,
        scale_percent: f64,
        matched: bool,
        split: bool,
        factor: f64,
        extra: f64,
        has_intensity: bool,
        intensity: f64,
    }
    Multiply { buff: usize, side: usize, value: f64 }
    Converted {
        source: usize,
        cast: usize,
        target: usize,
        element: usize,
        consumed: usize,
        granted: usize,
        layers: usize,
        cause: Producer,
        owner: usize,
        origin: usize,
    }
    BuffHit {
        source: usize,
        cause: Producer,
        hit: usize,
        multiplier: f64,
        value: f64,
        actual: f64,
        remaining: f64,
        target: usize,
    }
    CooldownSet {
        owner: usize,
        skill: usize,
        reduce: bool,
        ratio: bool,
        value: f64,
        frames: f64,
        ready: bool,
    }
    PriorEffect { id: usize, index: usize, value: f64, attribute: usize }
    CastPlaced { cast: usize, actor: usize, skill: usize, origin: usize }
    CastAllocated { cast: usize, actor: usize, skill: usize, placement: usize }
    CastIdentity { cast: usize, root: usize, identity: usize }
    CooldownRefunded { cast: usize }
    CooldownOverride { owner: usize, skill: usize, ready: bool }
    ComboLockQueued { sequence: usize }
    ComboLockExpired { sequence: usize }
    ComboRingOpened { owner: usize, sequence: usize, early: f64, active: f64 }
    ComboRingPressed {
        owner: usize,
        sequence: usize,
        elapsed: f64,
        succeeded: bool,
        cast: usize,
        identity: usize,
    }
    ComboRingChanged { owner: usize, active: bool }
    DashExecuted {
        owner: usize,
        id: usize,
        backward: bool,
        known: bool,
        skill: usize,
        cast: usize,
        native: usize,
    }
    DashForced { owner: usize, id: usize, flags: u32, skill: usize, timeline_frame: f64 }
    DashPartial {
        owner: usize,
        id: usize,
        missing_timing: bool,
        missing_skill: bool,
        missing_tags: bool,
    }
    DashDeclaration { owner: usize, id: usize, phase: usize, missing_skill: bool, inactive: bool }
    DashEnergy {
        source: usize,
        cast: usize,
        cause: Producer,
        origin: usize,
        skill: usize,
        requested: f64,
        actual: f32,
        previous: f64,
        spent: f64,
        capacity: f64,
        was_overdraft: bool,
        overdraft: bool,
    }
    DodgeSucceeded { source: usize, cast: usize, cause: Producer, origin: usize, skill: usize }
    DashBlocked { cast: usize, id: usize, input: bool, transition: bool }
    SkillGate { cast: usize, assessed: usize, native: usize, gate: usize, tags: Vec<usize> }
    InputUnknown { cast: usize, reason: usize, action: usize }
    InterruptionUnknown { cast: usize, assessed: usize }
    BuffCast { cast: usize, as_skill: bool }
    GroupBlocked { anchor: usize, cast: usize, previous: usize, interrupted_by: usize }
    PlungeStarted { cast: usize }
    PlungeInterrupted { cast: usize }
    Heal {
        source: usize,
        target: usize,
        pc: usize,
        attribute: f64,
        multiplier: f64,
        addition: f64,
        requested: f64,
        actual: f64,
        excess: f64,
        before: f64,
        remaining: f64,
    }
    MaxHealth { owner: usize, previous: f64, before: f64, current: f64, maximum: f64 }
    MaxPoise { owner: usize, previous: f64, before: f64, current: f64, maximum: f64 }
    ShieldUi { owner: usize, maximum: f64, current: f64 }
    SpellBurst {
        source: usize,
        target: usize,
        element: usize,
        scale: f64,
        factor: f64,
        value: f64,
        actual: f64,
        remaining: f64,
    }
}
