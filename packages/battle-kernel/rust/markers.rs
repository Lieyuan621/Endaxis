use super::*;

const EXPIRED: usize = 1;
const REMOVED: usize = 2;
const OWNER_FINISHED: usize = 3;

#[derive(Clone)]
struct Marker {
    cooldown: bool,
    owner: usize,
    key: usize,
    instance: usize,
    expires: f64,
    global: bool,
}
#[derive(Default, Clone)]
pub(super) struct TimedMarkers {
    entries: Vec<Marker>,
    global_seconds: f64,
    entity_seconds: Vec<f64>,
    indices: Vec<(usize, usize)>,
    last_cooldown_time: f64,
}

impl TimedMarkers {
    // 干员、敌人在 TimeDilation 推进末尾采样；能力实体由自己的生命周期阶段计时。
    pub fn advance(&mut self, clocks: &time::Clocks, n: usize, enemies: usize) {
        self.global_seconds += clocks.global_delta();
        self.entity_seconds.resize(n + enemies, 0.);
        for i in 0..self.entity_seconds.len() {
            let owner = if i < n { i + 1 } else { enemy_id(i - n) };
            let delta = clocks.delta(owner);
            self.entity_seconds[i] += delta;
        }
    }
    fn sweep_global_cooldowns(&mut self) {
        let now = self.global_seconds;
        if self.last_cooldown_time == now {
            return;
        }
        self.last_cooldown_time = now;
        self.entries
            .retain(|m| !m.cooldown || m.expires - now >= -EPS);
    }
    fn next_id(&mut self, owner: usize) -> usize {
        if let Some((_, last)) = self.indices.iter_mut().find(|p| p.0 == owner) {
            *last += 1;
            *last
        } else {
            self.indices.push((owner, 1));
            1
        }
    }
}

impl Engine<'_> {
    fn marker_time(&self, owner: usize, global: bool) -> f64 {
        if global {
            return self.w.markers.global_seconds;
        }
        if let Some(o) = self.w.objects.get(owner) {
            return o.elapsed;
        }
        let index =
            enemy_index(owner).map_or_else(|| owner.wrapping_sub(1), |i| self.w.members.len() + i);
        self.w
            .markers
            .entity_seconds
            .get(index)
            .copied()
            .unwrap_or(0.)
    }
    fn marker_owner(&self, id: usize) -> Result {
        if enemy_index(id).is_some()
            || id <= self.w.members.len()
            || self.w.objects.get(id).is_some_and(|o| o.def != 0)
        {
            Ok(())
        } else {
            Err(Fault::Unsupported("missing timed marker container"))
        }
    }
    fn finish_marker(&mut self, index: usize, reason: usize) {
        let marker = self.w.markers.entries.remove(index);
        if self.w.objects.get(marker.owner).is_some_and(|o| o.def != 0) {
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
        if self.w.markers.entries.is_empty() {
            return;
        }
        let mut i = 0;
        while i < self.w.markers.entries.len() {
            let marker = &self.w.markers.entries[i];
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
            .entries
            .iter()
            .position(|m| !m.cooldown && m.owner == owner)
        {
            self.finish_marker(i, OWNER_FINISHED);
        }
        self.w.markers.indices.retain(|p| p.0 != owner);
    }
    pub fn marker_instance(&mut self, owner: usize, key: usize) -> Result<usize> {
        self.marker_owner(owner)?;
        self.sweep_markers(owner);
        self.w
            .markers
            .entries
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
            self.w.markers.sweep_global_cooldowns();
        } else {
            self.marker_owner(owner)?;
            self.sweep_markers(owner);
        }
        Ok(self
            .w
            .markers
            .entries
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
                self.w.markers.sweep_global_cooldowns();
                self.w
                    .markers
                    .entries
                    .retain(|m| !m.cooldown || m.key != key || m.owner != owner);
                self.w.markers.entries.push(Marker {
                    owner,
                    key,
                    cooldown,
                    global,
                    expires,
                    instance: 0,
                });
                break;
            }
            let instance = self.w.markers.next_id(owner);
            self.w.markers.entries.push(Marker {
                owner,
                key,
                cooldown,
                global,
                expires,
                instance,
            });
            if self.w.objects.get(owner).is_some_and(|o| o.def != 0) {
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
            .entries
            .iter()
            .position(|m| m.owner == owner && m.instance == instance)
        {
            self.finish_marker(j, REMOVED);
        }
    }
}
