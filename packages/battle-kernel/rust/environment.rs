use super::*;

impl Engine<'_> {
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
        while let Some(item) = self.timeline.items.get(self.w.item_cursor) {
            if item.frame > self.w.frame {
                break;
            }
            self.w.item_cursor += 1;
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
        while let Some(event) = self.timeline.external.get(self.w.external_cursor) {
            if event.frame > self.w.frame {
                break;
            }
            self.w.external_cursor += 1;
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
