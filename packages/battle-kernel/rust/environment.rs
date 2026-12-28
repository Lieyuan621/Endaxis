use super::*;

impl Engine<'_> {
    fn execute_enable(&mut self, c: Context, scope: &mut Scope, pc: usize) -> Result {
        if !self.execute(c, scope, pc)? {
            return Err(Fault::Unsupported("ability enable sequence rejected"));
        }
        Ok(())
    }

    pub fn initialize(&mut self, ctx: Context, list: &[Initializer], definition: usize) -> Result {
        for (index, init) in list.iter().enumerate() {
            let mut scope = Scope {
                board: Board::defaults(&init.board, 0),
                ..Scope::default()
            };
            scope.board.apply_text(&init.text);
            let c = Context {
                origin: init.origin,
                skill: 0,
                ..ctx
            };
            match &init.action {
                Activation::Sequence { entry } => {
                    self.instant(c, &mut scope, *entry)?;
                }
                Activation::Passive { enable } => {
                    self.execute_enable(c, &mut scope, *enable)?;
                    self.keep_passive(c, scope);
                }
                Activation::Equipment {
                    enable,
                    entry,
                    handlers,
                } => {
                    if !handlers.is_empty() {
                        self.bind_equipment(ctx.owner, index + 1, &mut scope)?;
                    }
                    self.execute_enable(c, &mut scope, *enable)?;
                    if !handlers.is_empty() {
                        self.enable_equipment(scope.semantic_host)?;
                    }
                    self.instant(c, &mut scope, *entry)?;
                }
            }
            // 只有监听器的装备没有需要报告的开场动作。
            if init.origin != 0 {
                self.log.record(
                    self.w.frame,
                    Event::Initializer {
                        owner: c.owner,
                        origin: init.origin,
                        definition,
                    },
                );
            }
        }
        Ok(())
    }

    pub fn initialize_scene(&mut self) -> Result {
        for start in &self.p.scene {
            let mut board = Board::defaults(&start.board, 0);
            board.apply_text(&start.text);
            let mut scope = Scope {
                board,
                ..Scope::default()
            };
            let c = Context {
                origin: start.origin,
                ..Context::actor(ENEMY)
            };
            self.instant(c, &mut scope, start.entry)?;
        }
        Ok(())
    }

    pub fn apply_configured(&mut self, owner: usize, effect: &BirthEffect) -> Result {
        let d = &self.p.effects[effect.effect - 1];
        let mut board = Board::defaults(&d.initial, 0);
        board.apply_text(&d.text);
        board.extend(&Board::defaults(&effect.board, 0));
        board.apply_text(&effect.text);
        let c = Context {
            input: owner,
            origin: effect.origin,
            ..Context::actor(owner)
        };
        self.grant(c, owner, effect.effect, board, GrantInfo::default())?;
        Ok(())
    }

    pub fn consume_items(&mut self) -> Result {
        for item in self.w.schedule.items(self.timeline, self.w.frame) {
            let buffs: Vec<_> = self
                .w
                .buffs
                .owned_by(item.actor)
                .filter(|b| {
                    !b.dead && b.registered && item.replace.contains(&self.p.effects[b.def - 1].id)
                })
                .map(|b| b.id)
                .collect();
            for id in buffs {
                self.finish(id, Reason::other)?;
            }
            for effect in &item.buffs {
                self.apply_configured(item.actor, effect)?;
            }
            self.log.record(
                self.w.frame,
                Event::ItemUsed {
                    actor: item.actor,
                    id: item.id,
                    item: item.item,
                },
            );
        }
        Ok(())
    }

    // 外部受击和极限闪避都只通知受击前监听器，不扣生命。空标签仍需参与排除匹配，
    // 所以用 NONE 表示没有伤害定义的受击，区别于不携带伤害信息的普通事件。
    pub fn receive_hit(&mut self, owner: usize) -> Result {
        let source = self.w.main_enemy();
        if source == NONE {
            return Ok(());
        }
        self.dispatch(
            owner,
            Signal::beforeTakeDamage,
            DamageEvent {
                target: owner,
                source,
                data: DamageInfo {
                    hit: NONE,
                    ..DamageInfo::default()
                },
                ..DamageEvent::default()
            },
        )
    }

    pub fn external_events(&mut self) -> Result {
        for event in self.w.schedule.external(self.timeline, self.w.frame) {
            match event.operation {
                ExternalOperation::Hit => self.receive_hit(event.actor)?,
                ExternalOperation::Cooldown { ready } => {
                    self.override_combo_cooldown(event.actor, ready)
                }
            }
        }
        Ok(())
    }
}
