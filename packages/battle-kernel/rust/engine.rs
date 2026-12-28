//! 一次推进或开场计算借用战斗程序和当前世界。调用栈及本帧拾取记录不进入切面。
use super::{
    actions, buff_actions, object_store::ObjectBatch, objects, receipts, trace, Context,
    InputTimeline, Opening, Program, ReceiptBatch, Result, World,
};

pub(super) struct Engine<'a> {
    pub(super) p: &'a Program,
    pub(super) timeline: &'a InputTimeline,
    pub(super) w: &'a mut World,
    pub(super) log: receipts::Recorder<'a>,
    pub(super) trace: Option<&'a std::cell::RefCell<trace::Capture>>,
    #[cfg(feature = "coverage")]
    pub(super) visits: &'a mut [u32],
    automatic_death: bool,
    processing: Option<Context>,
    // 从一次推进的入口分配，返回时一起丢弃。
    pub(super) calls: actions::CallStack,
    pub(super) buff_calls: buff_actions::BuffCalls,
    pub(super) pickups: objects::Pickups,
}

impl<'a> Engine<'a> {
    pub(super) fn new(
        program: &'a Program,
        timeline: &'a InputTimeline,
        world: &'a mut World,
        events: &'a mut ReceiptBatch,
        trace: Option<&'a std::cell::RefCell<trace::Capture>>,
        #[cfg(feature = "coverage")] visits: &'a mut [u32],
    ) -> Self {
        Self {
            p: program,
            timeline,
            w: world,
            log: receipts::Recorder::new(events, timeline),
            trace,
            #[cfg(feature = "coverage")]
            visits,
            automatic_death: program.automatic_death,
            calls: actions::CallStack::default(),
            buff_calls: buff_actions::BuffCalls::default(),
            processing: None,
            pickups: objects::Pickups::default(),
        }
    }
}

impl Engine<'_> {
    pub(super) fn automatic_death(&self) -> bool {
        self.automatic_death
    }

    pub(super) fn processing_cast(&self) -> Option<Context> {
        self.processing
    }

    // 只有立即施法能临时覆盖当前施法身份。旁路动作和出队通知沿用外层上下文。
    pub(super) fn with_processing_cast<T>(
        &mut self,
        cast: Option<Context>,
        run: impl FnOnce(&mut Self) -> Result<T>,
    ) -> Result<T> {
        let Some(cast) = cast else {
            return run(self);
        };
        let previous = self.processing.replace(cast);
        let result = run(self);
        self.processing = previous;
        result
    }

    // 构筑面板也停在这里。开场被动、敌人出生和场景效果已生效，尚未提交首帧操作。
    pub fn initialize_environment(&mut self, mode: Opening) -> Result {
        if mode == Opening::Loadout {
            self.w.frame = 0;
            self.w.main = usize::from(!self.p.actors.is_empty());
            self.automatic_death = false;
        }
        self.install_semantics();
        for a in 1..=self.p.actors.len() {
            let ctx = Context::actor(a);
            self.initialize(ctx, &self.p.actors[a - 1].initializers, 0)?;
        }
        self.enter_fight()?;
        self.w.started = true;
        match mode {
            Opening::Scenario => self.advance_enemies()?,
            Opening::Loadout => {
                for index in 0..self.p.lifetimes.len() {
                    self.spawn_enemy(index, 0)?;
                }
            }
        }
        self.initialize_scene()
    }

    pub fn advance(&mut self, stop: i32) -> Result {
        if !self.w.started {
            self.initialize_environment(Opening::Scenario)?;
            self.manual_control()?;
            self.consume_items()?;
            self.submit()?;
            self.external_events()?;
            self.flush_consumptions()?;
        }
        let mut batch = ObjectBatch::default();
        // 新建对象是否在本帧 Tick 取决于所在子系统的遍历时点。
        while self.w.frame < stop {
            if self.timeline.recording.is_some() && self.jump_probe_complete() {
                break;
            }
            self.w.frame += 1;
            self.advance_enemies()?;
            self.advance_archery()?;
            self.update_clocks();
            self.manual_control()?;
            self.advance_knock_down()?;
            self.recover()?;
            self.tick_party()?;
            self.advance_objects(&mut batch)?;
            self.move_shots(&mut batch)?;
            // 本帧后续动作发射的投射物从下一帧开始推进。
            let shot_limit = self.w.objects.last_id();
            self.tick_enemies()?;
            self.tick_windows();
            self.advance_centers();
            self.consume_items()?;
            self.submit()?;
            for owner in 1..=self.p.actors.len() {
                self.advance_skill(owner)?;
            }
            self.shot_actions(&mut batch, shot_limit)?;
            self.external_events()?;
            self.flush_consumptions()?;
        }
        Ok(())
    }
}
