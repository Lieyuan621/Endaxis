use super::*;

/// 最新注册决定选取条件，最后一个注册释放时才结束瞄准。
#[derive(Default, Clone)]
pub struct Selection {
    pub targets: Vec<usize>,
    marks: Vec<(usize, usize)>,
    count: usize,
    registrations: Vec<usize>,
    config: Option<(Context, usize)>,
}
impl Engine<'_> {
    pub fn register_aim(&mut self, c: Context, s: &mut Scope, pc: usize, count: Value) -> Result {
        let amount = self.read(c, &s.board, count)?;
        if amount < 0. || amount.fract() != 0. {
            return Err(Fault::Unsupported("archery target count"));
        }
        self.w.next_registration += 1;
        let id = self.w.next_registration;
        let a = &mut self.w.archery;
        a.count = amount as usize;
        a.registrations.push(id);
        a.config = Some((c, pc));
        s.own_aim(id);
        Ok(())
    }

    pub fn unregister_aim(&mut self, id: usize) -> Result {
        let a = &mut self.w.archery;
        a.registrations.retain(|&v| v != id);
        if a.registrations.is_empty() {
            a.targets.clear();
            a.config = None;
            for (_, buff) in std::mem::take(&mut a.marks) {
                self.finish(buff, Reason::other)?;
            }
        }
        Ok(())
    }

    pub fn advance_archery(&mut self) -> Result {
        let Some((ctx, pc)) = self.w.archery.config else {
            return Ok(());
        };
        let Op::Archery {
            effect,
            ref priority,
            ..
        } = self.p.code[pc - 1].op
        else {
            unreachable!()
        };
        let mut candidates: Vec<_> = self.w.present_enemies().collect();
        candidates.sort_by_key(|&n| {
            !conditions::matches(&priority.tags, priority.mode, |tag| self.tagged(n, tag))
        });
        let a = &mut self.w.archery;
        a.targets.retain(|v| candidates.contains(v));
        for id in candidates {
            if a.targets.len() >= a.count {
                break;
            }
            if !a.targets.contains(&id) {
                a.targets.push(id);
            }
        }
        let targets = a.targets.clone();
        let mut index = 0;
        while index < self.w.archery.marks.len() {
            if targets.contains(&self.w.archery.marks[index].0) {
                index += 1;
                continue;
            }
            let (_, buff) = self.w.archery.marks.remove(index);
            self.finish(buff, Reason::other)?;
        }
        let d = &self.p.effects[effect - 1];
        for target in targets {
            if self.w.archery.marks.iter().any(|&(who, _)| who == target) {
                continue;
            }
            let mut board = Board::defaults(&d.initial, 0);
            board.apply_text(&d.text);
            let id = self.grant(
                ctx,
                target,
                effect,
                board,
                GrantInfo {
                    independent: true,
                    ..GrantInfo::default()
                },
            )?;
            if id != 0 {
                self.w.archery.marks.push((target, id));
            }
        }
        Ok(())
    }
}
