//! 敌人出场表使用方案帧。切出只影响索敌，死亡才会清空生命并释放附属对象。
use super::*;

#[derive(Clone, Copy, Default, PartialEq, Eq)]
#[repr(u8)]
pub enum Phase {
    #[default]
    Unspawned,
    Present,
    Absent,
    Dead,
}

#[derive(Clone, Copy, Default)]
pub struct Life {
    pub phase: Phase,
    next_change: usize,
    dying: bool,
}

impl World {
    // 养成初始化与进入战斗事件先于敌人出场表绑定，此时可给已构筑的敌人注册被动。
    pub fn enemy_present(&self, life: &Life) -> bool {
        !self.started || life.phase == Phase::Present
    }
    // 死亡清空已有 Buff 后，光环退出动作仍可通过原目标句柄施加新 Buff。
    pub fn enemy_available(&self, id: usize) -> bool {
        enemy_index(id)
            .and_then(|i| self.lives.get(i))
            .is_some_and(|life| !self.started || life.phase != Phase::Unspawned)
    }
    pub fn enemy_alive(&self, id: usize) -> bool {
        enemy_index(id)
            .and_then(|i| self.lives.get(i))
            .is_some_and(|life| self.enemy_present(life) || life.phase == Phase::Absent)
    }

    pub fn present_enemies(&self) -> impl Iterator<Item = usize> + '_ {
        self.lives
            .iter()
            .enumerate()
            .filter_map(|(i, life)| self.enemy_present(life).then_some(enemy_id(i)))
    }

    pub fn main_enemy(&self) -> usize {
        if self
            .lives
            .get(self.preferred)
            .is_some_and(|life| self.enemy_present(life))
        {
            enemy_id(self.preferred)
        } else {
            self.present_enemies().next().unwrap_or(NONE)
        }
    }
}

impl Engine<'_> {
    pub fn alive(&self, id: usize) -> bool {
        if enemy_index(id).is_some() {
            return self.w.enemy_alive(id);
        }
        if (1..=self.w.members.len()).contains(&id) {
            return true;
        }
        id == GOD
            || self
                .w
                .object(id)
                .is_some_and(|obj| obj.def != 0 && obj.ending.is_none())
    }

    // 离场的敌人仍存活，已记录的目标可用于生命判断，但不能再被选为命中对象。
    pub fn can_hit_entity(&self, id: usize) -> bool {
        if let Some(index) = enemy_index(id) {
            return self
                .w
                .lives
                .get(index)
                .is_some_and(|life| self.w.enemy_present(life));
        }
        self.alive(id)
    }

    fn transition(&mut self, index: usize, frame: i32, phase: Phase) {
        let life = &mut self.w.lives[index];
        let previous = std::mem::replace(&mut life.phase, phase);
        if previous != phase {
            self.log.record(
                self.w.frame,
                Event::EnemyLife {
                    enemy: enemy_id(index),
                    previous: previous as u8,
                    phase: phase as u8,
                    tick: frame,
                },
            );
        }
    }

    pub fn spawn_enemy(&mut self, index: usize, frame: i32) -> Result {
        let who = enemy_id(index);
        self.transition(index, frame, Phase::Present);
        for effect in &self.p.lifetimes[index].birth {
            self.apply_configured(who, effect)?;
        }
        self.dispatch(
            who,
            Signal::enemyEnterFight,
            Payload {
                source: who,
                ..Payload::default()
            },
        )?;
        self.enemy_health_changed(who)
    }

    pub fn advance_enemies(&mut self) -> Result {
        let frame = self.w.frame;
        while let Some(change) = self.timeline.target_switches.get(self.w.switch_cursor) {
            if change.frame > frame {
                break;
            }
            self.w.preferred = change.index;
            self.w.switch_cursor += 1;
        }
        for (index, plan) in self.p.lifetimes.iter().enumerate() {
            if frame < plan.spawn || self.w.lives[index].phase == Phase::Dead {
                continue;
            }
            let who = enemy_id(index);
            if self.w.lives[index].phase == Phase::Unspawned {
                self.spawn_enemy(index, plan.spawn)?;
            }
            if !self.w.enemy_alive(who) {
                continue;
            }
            while let Some(change) = plan.changes.get(self.w.lives[index].next_change) {
                if change.frame > frame || plan.death.is_some_and(|death| death <= change.frame) {
                    break;
                }
                self.w.lives[index].next_change += 1;
                self.transition(
                    index,
                    change.frame,
                    if change.present {
                        Phase::Present
                    } else {
                        Phase::Absent
                    },
                );
            }
            if let Some(death) = plan.death.filter(|&at| at <= frame) {
                self.kill_enemy(index, death)?;
            }
        }
        Ok(())
    }

    pub fn enemy_health_changed(&mut self, who: usize) -> Result {
        if let Some(index) = enemy_index(who) {
            if self.automatic_death && self.w.enemies[index].health <= 0. {
                self.kill_enemy(index, self.w.frame)?;
            }
        }
        Ok(())
    }

    fn kill_enemy(&mut self, index: usize, frame: i32) -> Result {
        let who = enemy_id(index);
        if self.w.lives[index].dying || !self.w.enemy_alive(who) {
            return Ok(());
        }
        self.w.lives[index].dying = true;
        let payload = Payload {
            source: who,
            target: who,
            ..Payload::default()
        };
        if self.w.enemies[index].health != 0. {
            self.dispatch(who, Signal::beforeSetHpDirectly, payload)?;
        }
        let old = std::mem::replace(&mut self.w.enemies[index].health, 0.);
        if old != 0. {
            self.dispatch(who, Signal::hpChanged, payload)?;
            self.log
                .record(self.w.frame, Event::ClearHealth { owner: who, old });
        }
        // HP 归零的监听仍应看到宿主存活。死亡回调才看到 Dead。
        self.dispatch(who, Signal::ownerHpZero, payload)?;
        self.transition(index, frame, Phase::Dead);
        self.dispatch(who, Signal::ownerDead, payload)?;
        self.notify_object_death(who)?;
        self.release_buffs(who)?;
        self.w.lives[index].dying = false;
        Ok(())
    }
}
