use super::*;

const EXPIRED: usize = 1;
const REMOVED: usize = 2;
const OWNER_FINISHED: usize = 3;

impl Engine<'_> {
    // 干员、敌人在 TimeDilation 推进末尾采样；能力实体由自己的生命周期阶段计时。
    pub fn advance_marker_clocks(&mut self) {
        let n = self.w.members.len();
        self.w.global_seconds += DT * self.global_scale();
        self.w.entity_seconds.resize(n + self.w.enemies.len(), 0.);
        for i in 0..self.w.entity_seconds.len() {
            let owner = if i < n { i + 1 } else { enemy_id(i - n) };
            let delta = self.delta(owner);
            self.w.entity_seconds[i] += delta;
        }
    }
    fn marker_time(&self, owner: usize, global: bool) -> f64 {
        if global {
            return self.w.global_seconds;
        }
        if let Some(o) = self.w.object(owner) {
            return o.elapsed;
        }
        let index =
            enemy_index(owner).map_or_else(|| owner.wrapping_sub(1), |i| self.w.members.len() + i);
        self.w.entity_seconds.get(index).copied().unwrap_or(0.)
    }
    fn marker_owner(&self, id: usize) -> Result {
        if enemy_index(id).is_some()
            || id <= self.w.members.len()
            || self.w.object(id).is_some_and(|o| o.def != 0)
        {
            Ok(())
        } else {
            Err(Fault::Unsupported("missing timed marker container"))
        }
    }
    fn sweep_global_cooldowns(&mut self) {
        let now = self.w.global_seconds;
        if self.w.last_cooldown_time == now {
            return;
        }
        self.w.last_cooldown_time = now;
        self.w
            .markers
            .retain(|m| !m.cooldown || m.expires - now >= -EPS);
    }
    fn finish_marker(&mut self, index: usize, reason: usize) {
        let marker = self.w.markers.remove(index);
        if self.w.object(marker.owner).is_some_and(|o| o.def != 0) {
            self.log.record(
                self.w.frame,
                Event::MarkerFinished {
                    owner: marker.owner,
                    instance: marker.instance,
                    key: marker.key,
                    reason,
                },
            );
        }
    }
    pub fn sweep_markers(&mut self, owner: usize) {
        if self.w.markers.is_empty() {
            return;
        }
        let mut i = 0;
        while i < self.w.markers.len() {
            let marker = &self.w.markers[i];
            if !marker.cooldown
                && marker.owner == owner
                && marker.expires - self.marker_time(owner, marker.global) < -EPS
            {
                self.finish_marker(i, EXPIRED);
            } else {
                i += 1
            }
        }
    }
    pub fn finish_markers(&mut self, owner: usize) {
        while let Some(i) = self
            .w
            .markers
            .iter()
            .position(|m| !m.cooldown && m.owner == owner)
        {
            self.finish_marker(i, OWNER_FINISHED);
        }
        self.w.marker_indices.retain(|p| p.0 != owner);
    }
    pub fn marker_instance(&mut self, owner: usize, key: usize) -> Result<usize> {
        self.marker_owner(owner)?;
        self.sweep_markers(owner);
        self.w
            .markers
            .iter()
            .rev()
            .find(|m| !m.cooldown && m.owner == owner && m.key == key)
            .map(|m| m.instance)
            .ok_or(Fault::Unsupported("missing marker for buff icon duration"))
    }
    pub fn check_marker(
        &mut self,
        c: Context,
        s: &Scope,
        target: &Target,
        id: &TextArg,
        absent: bool,
        cooldown: bool,
    ) -> Result<bool> {
        let Some(owner) = self
            .targets(c, s, target)?
            .into_iter()
            .find(|&id| !is_point(id))
        else {
            return Ok(false);
        };
        let key = self.text_operand(c, &s.board, id)?;
        if cooldown {
            self.sweep_global_cooldowns();
        } else {
            self.marker_owner(owner)?;
            self.sweep_markers(owner);
        }
        Ok(self
            .w
            .markers
            .iter()
            .any(|m| m.cooldown == cooldown && m.owner == owner && m.key == key)
            != absent)
    }
    pub fn create_marker(&mut self, c: Context, s: &mut Scope, pc: usize) -> Result<bool> {
        let Op::Mark {
            ref target,
            ref id,
            duration,
            global,
            cooldown,
            finish,
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let targets = self.targets(c, s, target)?;
        if targets.is_empty() {
            return Ok(cooldown);
        }
        if finish {
            // 同一动作再次执行只替换管理的句柄，旧实例继续按原到期时间计时。
            s.forget_marker(pc);
        }
        for owner in targets.into_iter().filter(|&id| !is_point(id)) {
            if !cooldown {
                self.marker_owner(owner)?;
            }
            let key = self.text_operand(c, &s.board, id)?;
            let seconds = self.read(c, &s.board, duration)?;
            if !seconds.is_finite() {
                return Err(Fault::Unsupported("invalid timed marker duration"));
            }
            let start = self.marker_time(owner, global);
            let expires = start + seconds;
            if cooldown {
                self.sweep_global_cooldowns();
                self.w
                    .markers
                    .retain(|m| !m.cooldown || m.key != key || m.owner != owner);
                self.w.markers.push(Marker {
                    owner,
                    key,
                    cooldown,
                    global,
                    expires,
                    instance: 0,
                });
                break;
            }
            let instance =
                if let Some((_, last)) = self.w.marker_indices.iter_mut().find(|p| p.0 == owner) {
                    *last += 1;
                    *last
                } else {
                    self.w.marker_indices.push((owner, 1));
                    1
                };
            self.w.markers.push(Marker {
                owner,
                key,
                cooldown,
                global,
                expires,
                instance,
            });
            if self.w.object(owner).is_some_and(|o| o.def != 0) {
                self.log.record(
                    self.w.frame,
                    Event::MarkerCreated {
                        owner,
                        instance,
                        key,
                        start,
                        expires,
                    },
                );
            }
            if finish {
                s.own_marker(pc, owner, instance);
            }
        }
        Ok(true)
    }
    pub fn remove_marker(&mut self, owner: usize, instance: usize) {
        if let Some(j) = self
            .w
            .markers
            .iter()
            .position(|m| m.owner == owner && m.instance == instance)
        {
            self.finish_marker(j, REMOVED);
        }
    }
}
