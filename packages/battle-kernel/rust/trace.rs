//! 动作图诊断只观察一次独立重跑。记录中的回执边界指向原生事件流，
//! 由发布端在同一次展开中换算为编辑器回执序号。
use super::*;

pub const EXECUTE: usize = 0;
pub const TICK: usize = 1;
pub const RESET: usize = 2;
pub const END: usize = 3;

pub struct Capture {
    report: ExecutionReport,
    origin: usize,
    limit: usize,
    reads: usize,
    active: Option<usize>,
    next_response: usize,
    response: usize,
    next_call: usize,
    call: Option<usize>,
}

impl Capture {
    pub fn new(origin: usize, limit: usize) -> Self {
        Self {
            report: ExecutionReport::default(),
            origin,
            limit,
            reads: 0,
            active: None,
            next_response: 0,
            response: 0,
            next_call: 0,
            call: None,
        }
    }

    pub fn finish(mut self, failed: bool) -> ExecutionReport {
        if failed {
            while let Some(index) = self.active {
                let node = &mut self.report.nodes[index];
                node.failed = true;
                self.active = node.parent;
            }
            for node in &mut self.report.nodes {
                node.start = 0;
                node.end = 0;
            }
        }
        self.report
    }

    fn includes(&self, w: &World, c: Context) -> bool {
        if self.active.is_some() {
            return true;
        }
        if self.origin == 0 {
            return false;
        }
        let mut cast = c.cast;
        while cast > 0 {
            let current = &w.casts[cast - 1];
            if current.origin == self.origin {
                return true;
            }
            let root = current.root;
            if root > 0 && root != cast && w.casts[root - 1].origin == self.origin {
                return true;
            }
            cast = current.parent_placement();
        }
        c.origin == self.origin
    }

    fn observe(&mut self, read: NodeRead) {
        if let Some(index) = self.active {
            if self.report.truncated || self.reads >= self.limit.saturating_mul(10) {
                self.report.truncated = true;
                return;
            }
            self.reads += 1;
            self.report.nodes[index].reads.push(read);
        }
    }

    pub fn enter_event(&mut self) -> usize {
        self.next_response += 1;
        std::mem::replace(&mut self.response, self.next_response)
    }

    pub fn leave_event(&mut self, previous: usize) {
        self.response = previous;
    }

    pub fn begin_call(&mut self) -> (Option<usize>, usize) {
        self.next_call += 1;
        (self.call.replace(self.next_call), self.report.nodes.len())
    }

    pub fn end_call(&mut self, (previous, start): (Option<usize>, usize), passed: bool) {
        if let Some(entry) = self.report.nodes.get_mut(start) {
            entry.outcome = Some(passed);
        }
        self.call = previous;
    }
}

impl Engine<'_> {
    /// 区间和被动监听在绑定时取得初始状态。只记录已绑定的节点，不执行条件或按目标延迟创建的分支。
    pub fn trace_sequence_resets(
        &self,
        c: Context,
        s: &Scope,
        entries: impl Iterator<Item = usize>,
    ) {
        let Some(trace) = self.trace else { return };
        if !trace.borrow().includes(self.w, c) {
            return;
        }
        for pc in entries {
            self.trace_reset(c, s, pc, 0);
        }
    }

    fn trace_reset(&self, c: Context, s: &Scope, mut pc: usize, depth: usize) {
        let mut remaining = self.p.code.len();
        while pc != 0 {
            if depth >= 80 || remaining == 0 {
                self.trace.unwrap().borrow_mut().report.truncated = true;
                return;
            }
            remaining -= 1;
            let node = &self.p.code[pc - 1];
            let child = |entry| self.trace_reset(c, s, entry, depth + 1);
            if let Op::Call { body, inline: true } = node.op {
                child(body);
            } else {
                let Some(index) = self.begin_node(c, s, pc, RESET) else {
                    return;
                };
                let condition = |check: &Check| {
                    if let Check::Action { entry } = check {
                        child(*entry);
                    }
                };
                match &node.op {
                    Op::Call { body, .. }
                    | Op::ComboRing { body, .. }
                    | Op::Animation { body, .. }
                    | Op::Channel { body, .. }
                    | Op::Once { body, .. } => child(*body),
                    Op::Switch { choices, .. } => {
                        for choice in choices {
                            child(choice.entry);
                        }
                    }
                    Op::Branch {
                        condition: check,
                        yes,
                        no,
                        ..
                    } => {
                        condition(check);
                        child(*yes);
                        child(*no);
                    }
                    Op::Ground { hit, miss, .. } => {
                        child(*hit);
                        child(*miss);
                    }
                    Op::Test { condition: check }
                    | Op::Guard {
                        condition: check, ..
                    }
                    | Op::Jump {
                        condition: check, ..
                    } => condition(check),
                    Op::Any { conditions } => conditions.iter().for_each(condition),
                    _ => {}
                }
                self.end_node(Some(index), None, false);
                if let Op::Guard { body, .. } = node.op {
                    child(body);
                }
            }
            pc = node.next;
        }
    }

    pub fn begin_node(&self, c: Context, scope: &Scope, pc: usize, phase: usize) -> Option<usize> {
        let mut trace = self.trace.as_ref()?.borrow_mut();
        if !trace.includes(self.w, c) {
            return None;
        }
        if phase == END
            && trace.active.is_some_and(|i| {
                let parent = &trace.report.nodes[i];
                parent.phase == END && parent.pc == pc && parent.cast == c.cast
            })
        {
            return None;
        }
        let index = trace.report.nodes.len();
        if index >= trace.limit {
            trace.report.truncated = true;
            return None;
        }
        let start = self.log.len();
        let record = NodeExecution {
            pc,
            frame: self.w.frame,
            parent: trace.active,
            phase,
            cast: c.cast,
            origin: c.origin,
            owner: c.owner,
            skill: c.skill,
            buff: c.producer.buff(),
            entity: c.producer.ability_entity(),
            listener: scope.semantic_response,
            signal: scope.payload.signal,
            response: trace.response,
            call: trace.call,
            outcome: None,
            start,
            end: start,
            passed: None,
            failed: false,
            reads: Vec::new(),
        };
        trace.report.nodes.push(record);
        trace.active = Some(index);
        Some(index)
    }

    pub fn end_node(&self, index: Option<usize>, result: Option<bool>, failed: bool) {
        let Some(index) = index else { return };
        let mut capture = self.trace.as_ref().unwrap().borrow_mut();
        let count = capture.report.nodes.len();
        let node = &mut capture.report.nodes[index];
        node.passed = result;
        node.end = self.log.len();
        node.failed = failed;
        let idle = node.phase == TICK
            && !failed
            && node.start == node.end
            && node.reads.is_empty()
            && count == index + 1;
        capture.active = node.parent;
        if idle {
            capture.report.nodes.pop();
        }
    }

    pub fn observe_read(&self, variable: usize, number: Option<f64>, text: Option<usize>) {
        if let Some(trace) = &self.trace {
            trace.borrow_mut().observe(NodeRead {
                variable: Some(variable),
                number,
                text,
                condition: None,
                passed: None,
            });
        }
    }

    pub fn observe_condition(&self, index: usize, passed: bool) {
        if let Some(trace) = &self.trace {
            trace.borrow_mut().observe(NodeRead {
                variable: None,
                number: None,
                text: None,
                condition: Some(index),
                passed: Some(passed),
            });
        }
    }

    pub fn observe_operand(&self, value: f64) {
        if let Some(trace) = &self.trace {
            trace.borrow_mut().observe(NodeRead {
                variable: None,
                number: Some(value),
                text: None,
                condition: None,
                passed: None,
            });
        }
    }
}
