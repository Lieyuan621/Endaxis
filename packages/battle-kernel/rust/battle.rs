//! 原生战斗会话。程序在各场战斗之间只读共享，快照仅复制战斗中可能变化的状态。
use super::{
    wire, BattleSummary, Engine, Fault, InputTimeline, Program, ReceiptBatch, VitalState, World,
};
use std::{cell::RefCell, fmt, sync::Arc};

type Call<T> = Result<T, BattleError>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BattleError {
    InvalidProgram(&'static str),
    InvalidFrame,
    InvalidInput,
    Faulted,
    ForeignCheckpoint,
    ReleasedCheckpoint,
    UnknownBuff { frame: i32, id: usize },
    MissingValue { frame: i32, key: usize },
    Unsupported { frame: i32, reason: &'static str },
}

impl fmt::Display for BattleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidProgram(reason) => write!(f, "invalid battle program ({reason})"),
            Self::InvalidFrame => f.write_str("stop frame is outside the remaining interval"),
            Self::InvalidInput => {
                f.write_str("input has already been submitted or is out of order")
            }
            Self::Faulted => f.write_str("restore a checkpoint or reset after a battle error"),
            Self::ForeignCheckpoint => f.write_str("checkpoint belongs to a different battle"),
            Self::ReleasedCheckpoint => f.write_str("checkpoint has been released"),
            Self::MissingValue { frame, key } => {
                write!(f, "missing blackboard value {key} on frame {frame}")
            }
            Self::UnknownBuff { frame, id } => write!(f, "unknown buff {id} on frame {frame}"),
            Self::Unsupported { frame, reason } => write!(f, "frame {frame} ({reason})"),
        }
    }
}

impl std::error::Error for BattleError {}

/// 只读视图。实体排列与输入程序中干员和敌人的声明顺序一致。
#[derive(Clone, Copy)]
pub struct BattleState<'a>(&'a World);

impl BattleState<'_> {
    pub fn frame(&self) -> i32 {
        self.0.frame
    }
    pub fn started(&self) -> bool {
        self.0.started
    }
    pub fn sp(&self) -> f64 {
        self.0.sp.current()
    }
    pub fn returned_sp(&self) -> f64 {
        self.0.sp.returned()
    }
    pub fn damage(&self) -> f64 {
        self.0.damage
    }
    pub fn hits(&self) -> usize {
        self.0.hits
    }
    /// 下一项待提交的固定输入在原程序中的下标。接续组只列出锚点。
    pub fn next_input(&self) -> Option<usize> {
        self.0.schedule.next_input()
    }
    pub fn input_frames(&self) -> &[i32] {
        self.0.schedule.frames()
    }
    pub fn controlled_operator(&self) -> Option<usize> {
        self.0.main.checked_sub(1)
    }
    pub fn enemy_vitals(&self) -> impl ExactSizeIterator<Item = VitalState> + '_ {
        self.0.enemies.iter().map(|e| VitalState::from(&e.vitals))
    }
    pub fn operator_vitals(&self) -> impl ExactSizeIterator<Item = VitalState> + '_ {
        self.0.members.iter().map(|m| VitalState::from(&m.vitals))
    }
    pub fn energy(&self) -> impl ExactSizeIterator<Item = f64> + '_ {
        self.0.members.iter().map(|m| m.energy)
    }
    pub fn skill_count(&self) -> usize {
        self.0.skills.iter().len()
    }
    pub fn object_count(&self) -> usize {
        self.0.objects.iter().filter(|o| o.active()).count()
    }
    pub fn buff_count(&self) -> usize {
        self.0.buffs.iter().filter(|b| !b.dead).count()
    }
}

/// 切面可反复恢复，调用 [Battle::release] 或直接丢弃即可回收其内存。
/// 独立身份阻止同一份程序的不同战斗交换切面。
pub struct Checkpoint {
    owner: Arc<()>,
    saved: Option<Box<World>>,
}

impl Checkpoint {
    fn capture(identity: &Arc<()>, world: &World) -> Self {
        Self {
            owner: Arc::clone(identity),
            saved: Some(Box::new(world.clone())),
        }
    }
    fn checked(&self, identity: &Arc<()>) -> Call<&World> {
        if !Arc::ptr_eq(&self.owner, identity) {
            return Err(BattleError::ForeignCheckpoint);
        }
        self.saved.as_deref().ok_or(BattleError::ReleasedCheckpoint)
    }
    pub fn state(&self) -> Call<BattleState<'_>> {
        self.saved
            .as_deref()
            .map(BattleState)
            .ok_or(BattleError::ReleasedCheckpoint)
    }
    pub fn is_released(&self) -> bool {
        self.saved.is_none()
    }
}

/// 开场面板使用静态构筑，场景预览保留首帧的主控和敌人出场计划。
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Opening {
    Scenario,
    Loadout,
}

/// 已验证的共享程序。构造时检查跨表引用，克隆和创建新战斗只复制 Arc。
#[derive(Clone, Debug)]
pub struct SharedProgram(Arc<Program>);

impl SharedProgram {
    pub fn new(program: Program) -> Call<Self> {
        program.validate().map_err(BattleError::InvalidProgram)?;
        Ok(Self(Arc::new(program)))
    }

    pub fn from_words(words: &[f64]) -> Call<Self> {
        Self::new(wire::read(words).map_err(BattleError::InvalidProgram)?)
    }

    /// 独立读取开场属性和修正来源，不改变任何已有战斗的进度或切面。
    pub fn opening(&self) -> Call<(super::OpeningAttributes, ReceiptBatch)> {
        self.attributes(Opening::Scenario)
    }

    pub fn attributes(&self, mode: Opening) -> Call<(super::OpeningAttributes, ReceiptBatch)> {
        let mut battle = Battle::from_shared(self.clone());
        let attributes = battle.execute(None, |engine| {
            engine.initialize_environment(mode)?;
            Ok(engine.opening_attributes())
        })?;
        Ok((attributes, battle.events))
    }
}

impl AsRef<Program> for SharedProgram {
    fn as_ref(&self) -> &Program {
        &self.0
    }
}

pub struct Battle {
    program: Arc<Program>,
    identity: Arc<()>,
    world: World,
    events: ReceiptBatch,
    faulted: bool,
    #[cfg(feature = "coverage")]
    visits: Vec<u32>,
}

impl Battle {
    /// 直接接收原生 Rust 程序，并在建立可变状态前完成索引校验。
    pub fn new(program: Program) -> Call<Self> {
        Ok(Self::from_shared(SharedProgram::new(program)?))
    }

    pub fn from_shared(SharedProgram(program): SharedProgram) -> Self {
        Self {
            identity: Arc::new(()),
            world: World::new(&program),
            events: ReceiptBatch::default(),
            faulted: false,
            #[cfg(feature = "coverage")]
            visits: vec![0; program.code.len()],
            program,
        }
    }

    /// 解析静态传输程序。调用者可在本次调用返回后立即丢弃输入缓冲。
    pub fn from_words(words: &[f64]) -> Call<Self> {
        SharedProgram::from_words(words).map(Self::from_shared)
    }

    pub fn program(&self) -> &Program {
        &self.program
    }
    /// 返回当前输入声明。平移后的实际帧位由 BattleState::input_frames 提供。
    pub fn timeline(&self) -> &InputTimeline {
        self.world.schedule.timeline(&self.program.timeline)
    }
    pub fn shared_program(&self) -> SharedProgram {
        SharedProgram(Arc::clone(&self.program))
    }
    pub fn frame(&self) -> i32 {
        self.world.frame
    }
    pub fn is_faulted(&self) -> bool {
        self.faulted
    }

    fn ready(&self) -> Call<()> {
        if self.faulted {
            Err(BattleError::Faulted)
        } else {
            Ok(())
        }
    }

    pub fn state(&self) -> Call<BattleState<'_>> {
        self.ready()?;
        Ok(BattleState(&self.world))
    }

    pub fn summary(&self) -> Call<BattleSummary> {
        self.ready()?;
        Ok(BattleSummary::from(&self.world))
    }

    /// 初始帧会提交一次初始输入。后续重复推进到同帧时返回空回执。
    /// 执行失败后拒绝读取中间状态、继续推进或保存，直至成功恢复或重置。
    pub fn advance(&mut self, stop: i32) -> Call<&ReceiptBatch> {
        self.ready()?;
        if stop < self.world.frame || stop > self.program.end {
            return Err(BattleError::InvalidFrame);
        }
        self.execute(None, |engine| engine.advance(stop))?;
        Ok(&self.events)
    }

    /// 诊断从首帧整段重放。普通推进和切面都不保留节点记录或观察器。
    /// 即使推进失败也交付已执行的节点，失败场次不发布半成品回执。
    pub fn diagnose(
        &mut self,
        stop: i32,
        origin: usize,
        limit: usize,
        report: &mut super::ExecutionReport,
    ) -> Call<()> {
        report.nodes.clear();
        report.truncated = false;
        self.ready()?;
        if self.world.started || stop < self.world.frame || stop > self.program.end {
            return Err(BattleError::InvalidFrame);
        }
        let trace = RefCell::new(super::trace::Capture::new(origin, limit));
        let result = self.execute(Some(&trace), |engine| engine.advance(stop));
        *report = trace.into_inner().finish(result.is_err());
        result
    }

    fn execute<T>(
        &mut self,
        trace: Option<&RefCell<super::trace::Capture>>,
        operation: impl FnOnce(&mut Engine<'_>) -> super::Result<T>,
    ) -> Call<T> {
        self.faulted = true;
        let edited = self.world.schedule.edited_timeline();
        let timeline = edited.as_deref().unwrap_or(&self.program.timeline);
        let mut engine = Engine::new(
            &self.program,
            timeline,
            &mut self.world,
            &mut self.events,
            trace,
            #[cfg(feature = "coverage")]
            &mut self.visits,
        );
        let value = operation(&mut engine).map_err(|error| {
            self.events.clear();
            let frame = self.world.frame;
            match error {
                Fault::MissingValue(key) => BattleError::MissingValue { frame, key },
                Fault::UnknownBuff(id) => BattleError::UnknownBuff { frame, id },
                Fault::Unsupported(reason) => BattleError::Unsupported { frame, reason },
            }
        })?;
        self.faulted = false;
        Ok(value)
    }

    pub fn output(&self) -> &ReceiptBatch {
        &self.events
    }

    /// 移动未提交的固定输入或连续组首个启用的成员。输入下标从零开始。
    pub fn retime(&mut self, index: usize, frame: i32) -> Call<()> {
        self.ready()?;
        let w = &mut self.world;
        if frame < w.frame
            || (w.started && frame == w.frame)
            || frame > self.program.end
            || !w.schedule.retime(&self.program.timeline, index, frame)
        {
            return Err(BattleError::InvalidInput);
        }
        Ok(())
    }

    /// 在同一套战斗规则下替换尚未提交的排程。已完成帧和已登记的整组输入不可改写。
    pub fn replace_future(&mut self, timeline: InputTimeline) -> Call<()> {
        self.ready()?;
        self.program
            .validate_timeline(&timeline)
            .map_err(BattleError::InvalidProgram)?;
        self.world.replace_future(&self.program.timeline, timeline)
    }

    pub fn save(&self) -> Call<Checkpoint> {
        self.ready()?;
        Ok(Checkpoint::capture(&self.identity, &self.world))
    }

    pub fn restore(&mut self, checkpoint: &Checkpoint) -> Call<()> {
        let saved = checkpoint.checked(&self.identity)?;
        self.world.clone_from(saved);
        self.events.clear();
        self.faulted = false;
        Ok(())
    }

    pub fn release(&self, checkpoint: &mut Checkpoint) -> Call<()> {
        checkpoint.checked(&self.identity)?;
        checkpoint.saved = None;
        Ok(())
    }

    /// 重新应用原始排程。此战斗以前保存的切面仍可恢复。
    pub fn reset(&mut self) {
        self.world = World::new(&self.program);
        self.events.clear();
        self.faulted = false;
    }

    /// 统计本场会话内的指令访问次数，重置和切面恢复都不回退计数。
    #[cfg(feature = "coverage")]
    pub fn visits(&self) -> &[u32] {
        &self.visits
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::{
        inputs::Schedule,
        program::{ControlSwitch, EnemySwitch, Input},
    };

    fn timeline() -> InputTimeline {
        InputTimeline {
            inputs: [1, 8]
                .into_iter()
                .enumerate()
                .map(|(order, frame)| Input {
                    order,
                    frame,
                    actor: 1,
                    skill: 1,
                    action: 0,
                    automatic: false,
                    by_skill: false,
                    origin: 0,
                    seed: None,
                    seed_id: vec![],
                    allowed_forms: vec![],
                    board: vec![],
                    plunge: false,
                })
                .collect(),
            switches: vec![ControlSwitch { frame: 0, actor: 2 }],
            target_switches: vec![
                EnemySwitch { frame: 0, index: 1 },
                EnemySwitch { frame: 5, index: 0 },
            ],
            items: vec![],
            pickups: vec![],
            dashes: vec![],
            groups: vec![],
            external: vec![],
            trial: None,
            recording: None,
            origin_keys: vec![],
        }
    }

    #[test]
    fn snapshot_preserves_timing_and_checks_owner() {
        let original = timeline();
        let mut world = World::default();
        world.frame = -2;
        world.schedule = Schedule::new(&original);
        let owner = Arc::new(());
        let mut cut = Checkpoint::capture(&owner, &world);
        world.frame = 3;
        assert!(world.schedule.retime(&original, 1, 9));
        assert_eq!(world.schedule.frames(), &[1, 9]);
        assert_eq!(cut.state().unwrap().frame(), -2);
        assert_eq!(cut.state().unwrap().input_frames(), &[1, 8]);
        assert!(matches!(
            cut.checked(&Arc::new(())),
            Err(BattleError::ForeignCheckpoint)
        ));
        world.clone_from(cut.checked(&owner).unwrap());
        assert_eq!(world.frame, -2);
        assert_eq!(world.schedule.frames(), &[1, 8]);
        cut.saved = None;
        assert!(matches!(
            cut.checked(&owner),
            Err(BattleError::ReleasedCheckpoint)
        ));
    }

    #[test]
    fn replacing_future_inputs_keeps_consumed_markers_and_rejects_edited_history() {
        let original = timeline();
        let mut world = World::default();
        world.schedule = Schedule::new(&original);
        world.frame = 0;
        world.started = true;
        assert_eq!(world.schedule.control_at(&original, 0), Some(2));
        assert_eq!(world.schedule.target_switches(&original, 0).len(), 1);

        let mut changed = timeline();
        changed.inputs[1].frame = 11;
        changed.target_switches[0].index = 0;
        assert_eq!(
            world.replace_future(&original, changed),
            Err(BattleError::InvalidInput)
        );
        assert_eq!(world.schedule.frames(), &[1, 8]);

        let mut future = timeline();
        future.inputs[1].frame = 11;
        future.target_switches[1].frame = 4;
        world.replace_future(&original, future).unwrap();
        let edited = world.schedule.edited_timeline().unwrap();
        assert_eq!(world.schedule.frames(), &[1, 11]);
        assert_eq!(world.schedule.control_at(&edited, 0), None);
        assert!(world.schedule.target_switches(&edited, 3).is_empty());
        assert_eq!(
            world.schedule.target_switches(&edited, 4),
            &edited.target_switches[1..]
        );
    }

    #[test]
    fn independent_worlds_can_be_moved_to_workers() {
        fn movable<T: Send>() {}
        fn shareable<T: Send + Sync>() {}
        movable::<Battle>();
        movable::<Checkpoint>();
        shareable::<Program>();
        shareable::<SharedProgram>();
    }

    #[test]
    fn empty_program_is_rejected_before_initialization() {
        assert!(matches!(
            Battle::from_words(&[]),
            Err(BattleError::InvalidProgram(_))
        ));
    }
}
