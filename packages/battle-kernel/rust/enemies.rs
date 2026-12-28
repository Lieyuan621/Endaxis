//! 敌人出场表使用方案帧。切出只影响索敌，死亡才会清空生命并释放附属对象。
use super::*;

#[derive(Clone, Copy, Default, PartialEq, Eq)]
#[repr(u8)]
enum Phase {
    #[default]
    Unspawned,
    Present,
    Absent,
    Dead,
}

/// 实例由出生表的下标定位，生命、黑板和控制状态与该实例一起创建和恢复。
#[derive(Clone, Default)]
pub(super) struct EnemyState {
    pub(super) vitals: Vitals,
    pub(super) board: Board,
    pub(super) last_buff: usize,
    pub(super) knock_down: knock_down::Control,
    phase: Phase,
    next_change: usize,
    dying: bool,
}

impl EnemyState {
    pub(super) fn new(def: &Enemy) -> Self {
        Self {
            vitals: Vitals::new(def.hp, def.poise),
            ..Self::default()
        }
    }

    pub(super) fn spawned(&self) -> bool {
        self.phase != Phase::Unspawned
    }
}

impl World {
    // 养成初始化与进入战斗事件先于敌人出场表绑定，此时可给已构筑的敌人注册被动。
    fn enemy_present(&self, enemy: &EnemyState) -> bool {
        !self.started || enemy.phase == Phase::Present
    }
    // 死亡清空已有 Buff 后，光环退出动作仍可通过原目标句柄施加新 Buff。
    pub fn enemy_available(&self, id: usize) -> bool {
        enemy_index(id)
            .and_then(|i| self.enemies.get(i))
            .is_some_and(|life| !self.started || life.spawned())
    }
    pub fn enemy_alive(&self, id: usize) -> bool {
        enemy_index(id)
            .and_then(|i| self.enemies.get(i))
            .is_some_and(|life| self.enemy_present(life) || life.phase == Phase::Absent)
    }

    pub fn targetable_enemies(&self, include_absent: bool) -> impl Iterator<Item = usize> + '_ {
        self.enemies
            .iter()
            .enumerate()
            .filter_map(move |(i, enemy)| {
                (self.enemy_present(enemy) || include_absent && enemy.phase == Phase::Absent)
                    .then_some(enemy_id(i))
            })
    }

    pub fn present_enemies(&self) -> impl Iterator<Item = usize> + '_ {
        self.targetable_enemies(false)
    }

    pub fn main_enemy(&self) -> usize {
        if self
            .enemies
            .get(self.preferred_enemy)
            .is_some_and(|life| self.enemy_present(life))
        {
            enemy_id(self.preferred_enemy)
        } else {
            self.present_enemies().next().unwrap_or(NONE)
        }
    }

    pub fn alive(&self, id: usize) -> bool {
        if enemy_index(id).is_some() {
            return self.enemy_alive(id);
        }
        if (1..=self.members.len()).contains(&id) {
            return true;
        }
        id == GOD
            || self
                .objects
                .get(id)
                .is_some_and(|obj| obj.def != 0 && obj.ending.is_none())
    }

    // 离场的敌人仍存活，已记录的目标可用于生命判断，但不能再被选为命中对象。
    pub fn can_hit_entity(&self, id: usize) -> bool {
        if let Some(index) = enemy_index(id) {
            return self
                .enemies
                .get(index)
                .is_some_and(|life| self.enemy_present(life));
        }
        self.alive(id)
    }
}

impl Engine<'_> {
    // 每个阶段遍历全部敌人后再进入下一阶段。跨敌人的回调可以读取尚未回收的状态。
    pub(super) fn tick_enemies(&mut self) -> Result {
        for i in 0..self.w.enemies.len() {
            self.tick_buffs(enemy_id(i))?;
        }
        for i in 0..self.w.enemies.len() {
            let who = enemy_id(i);
            if self.w.enemy_alive(who) {
                self.tick_poise(who)?;
            }
        }
        for i in 0..self.w.enemies.len() {
            self.recycle(enemy_id(i))?;
        }
        Ok(())
    }

    fn transition(&mut self, index: usize, frame: i32, phase: Phase) {
        let life = &mut self.w.enemies[index];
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
        for change in self.w.schedule.target_switches(self.timeline, frame) {
            self.w.preferred_enemy = change.index;
        }
        for (index, plan) in self.p.lifetimes.iter().enumerate() {
            if frame < plan.spawn || self.w.enemies[index].phase == Phase::Dead {
                continue;
            }
            let who = enemy_id(index);
            if !self.w.enemies[index].spawned() {
                self.spawn_enemy(index, plan.spawn)?;
            }
            if !self.w.enemy_alive(who) {
                continue;
            }
            while let Some(change) = plan.changes.get(self.w.enemies[index].next_change) {
                if change.frame > frame || plan.death.is_some_and(|death| death <= change.frame) {
                    break;
                }
                self.w.enemies[index].next_change += 1;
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
            if self.automatic_death() && self.w.enemies[index].vitals.health <= 0. {
                self.kill_enemy(index, self.w.frame)?;
            }
        }
        Ok(())
    }

    fn kill_enemy(&mut self, index: usize, frame: i32) -> Result {
        let who = enemy_id(index);
        if self.w.enemies[index].dying || !self.w.enemy_alive(who) {
            return Ok(());
        }
        self.w.enemies[index].dying = true;
        let payload = Payload {
            source: who,
            target: who,
            ..Payload::default()
        };
        if self.w.enemies[index].vitals.health != 0. {
            self.dispatch(who, Signal::beforeSetHpDirectly, payload)?;
        }
        let old = std::mem::replace(&mut self.w.enemies[index].vitals.health, 0.);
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
        self.w.enemies[index].dying = false;
        Ok(())
    }
}
