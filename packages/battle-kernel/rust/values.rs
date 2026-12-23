use super::*;
use std::sync::Arc;

// 切面和跨作用域赋值共享不可变计算来源，原变量后续的改写不会改变历史值。
#[derive(Default, Clone)]
pub struct Cell {
    pub number: f64,
    pub calculation: Calculation,
}

#[derive(Clone, Default)]
pub enum Calculation {
    #[default]
    None,
    Initial {
        skill: usize,
        key: usize,
        value: f64,
    },
    BuffCount {
        key: usize,
        tag: bool,
        count: usize,
    },
    Derived(Arc<Expression>),
}

#[derive(Clone, Copy)]
pub struct Factor {
    pub base: f64,
    pub multiplier: f64,
    pub extra: f64,
    pub intensity: Option<f64>,
    unit: bool,
}

#[derive(Clone)]
pub struct Expression {
    pub factor: Option<Factor>,
    depth: u8,
    source: Source,
}
#[derive(Clone)]
enum Source {
    Setting {
        column: usize,
        value: f64,
        arts: f64,
    },
    Operation {
        pc: usize,
        a: f64,
        b: f64,
        result: f64,
        left: Calculation,
        right: Calculation,
    },
}

impl Factor {
    fn multiply(mut self, other: f64) -> Self {
        if self.unit {
            self.base = other;
            self.unit = false
        } else {
            self.extra *= other
        }
        self
    }
    fn combine(
        op: MathOp,
        left: Option<Self>,
        right: Option<Self>,
        a: f64,
        b: f64,
    ) -> Option<Self> {
        match (op, left, right) {
            (MathOp::Assign, _, rhs) => rhs,
            (MathOp::Multiply, Some(f), None) => Some(f.multiply(b)),
            (MathOp::Multiply, None, Some(f)) => Some(f.multiply(a)),
            (MathOp::Divide, Some(mut f), None) if b != 0. => {
                f.extra /= b;
                Some(f)
            }
            _ => None,
        }
    }
}
impl Calculation {
    const LEVELS: u8 = 4;
    fn depth(&self) -> u8 {
        match self {
            Self::None => 0,
            Self::Derived(expr) => expr.depth,
            _ => 1,
        }
    }
    // 只保留四层命中解释。循环改写同一个键时，切面不会持有更早的表达式。
    fn limited(mut self, depth: u8) -> Self {
        if depth == 0 {
            return Self::None;
        }
        if self.depth() <= depth {
            return self;
        }
        if let Self::Derived(expr) = &mut self {
            let expr = Arc::make_mut(expr);
            if let Source::Operation { left, right, .. } = &mut expr.source {
                *left = std::mem::take(left).limited(depth - 1);
                *right = std::mem::take(right).limited(depth - 1);
                expr.depth = depth;
            }
        }
        self
    }
    pub fn result(&self) -> Option<f64> {
        match self {
            Self::None => None,
            Self::Initial { value, .. } => Some(*value),
            Self::BuffCount { count, .. } => Some(*count as f64),
            Self::Derived(expr) => Some(match &expr.source {
                Source::Setting { value, arts, .. } => value * arts,
                Source::Operation { result, .. } => *result,
            }),
        }
    }
    fn column_for_base(&self, scale: f64) -> Option<usize> {
        let Self::Derived(expr) = self else {
            return None;
        };
        match &expr.source {
            Source::Setting { column, value, .. } => same_scale(*value, scale).then_some(*column),
            Source::Operation { left, right, .. } => left
                .column_for_base(scale)
                .or_else(|| right.column_for_base(scale)),
        }
    }
    pub fn factor(&self) -> Option<Factor> {
        match self {
            Self::Derived(expr) => expr.factor,
            _ => None,
        }
    }
    pub fn setting(
        column: usize,
        value: f64,
        arts: f64,
        intensity: Option<f64>,
        unit: bool,
    ) -> Self {
        Self::Derived(Arc::new(Expression {
            depth: 1,
            factor: Some(Factor {
                base: value,
                multiplier: arts,
                extra: 1.,
                unit,
                intensity,
            }),
            source: Source::Setting {
                column,
                value,
                arts,
            },
        }))
    }
    pub fn operation(
        pc: usize,
        op: MathOp,
        a: f64,
        b: f64,
        result: f64,
        left: Self,
        right: Self,
    ) -> Self {
        let factor = Factor::combine(op, left.factor(), right.factor(), a, b);
        let left = left.limited(Self::LEVELS - 1);
        let right = right.limited(Self::LEVELS - 1);
        Self::Derived(Arc::new(Expression {
            factor,
            depth: 1 + left.depth().max(right.depth()),
            source: Source::Operation {
                pc,
                a,
                b,
                result,
                left,
                right,
            },
        }))
    }
}

impl Engine<'_> {
    pub fn lookup(&self, c: Context, board: &Board, key: usize) -> Option<Cell> {
        let cell = self.w.lookup(c, board, key);
        if self.trace.is_some() {
            self.observe_read(key, cell.as_ref().map(|cell| cell.number), None);
        }
        cell
    }

    pub fn lookup_text(&self, c: Context, board: &Board, key: usize) -> Option<usize> {
        let text = self.w.lookup_text(c, board, key);
        self.observe_read(key, None, text);
        text
    }

    pub fn operand(&self, c: Context, board: &Board, value: Value) -> Result<f64> {
        let number = self.read(c, board, value)?;
        self.observe_operand(number);
        Ok(number)
    }
    pub fn read(&self, c: Context, b: &Board, v: Value) -> Result<f64> {
        v.resolve(|key| self.lookup(c, b, key))
    }
}

impl World {
    pub fn calculation(&self, c: Context, board: &Board, operand: Value) -> Calculation {
        match operand {
            Value::Variable { key, .. } => self
                .lookup(c, board, key)
                .map_or(Calculation::None, |cell| cell.calculation),
            _ => Calculation::None,
        }
    }
}

pub fn same_scale(value: f64, base: f64) -> bool {
    (value - base).abs() <= EPS * base.abs().max(1.)
}

impl Engine<'_> {
    pub fn describe_scale(
        &mut self,
        calculation: &Calculation,
        scale: f64,
        matching: bool,
        separate: bool,
    ) {
        if matching && calculation.result().is_some_and(|v| same_scale(v, scale)) {
            self.describe(calculation);
        } else if separate {
            // 技艺强度单列时，回执中的技能倍率只引用未强化的表格单元。
            if let Some(column) = calculation.column_for_base(scale) {
                self.log.record(
                    self.w.frame,
                    Event::TableValue {
                        column,
                        scale,
                        arts: 1.,
                        result: scale,
                    },
                );
            }
        }
    }
    // 只输出本次命中有关的计算来源。深度在写入黑板时已经固定。
    fn describe(&mut self, calculation: &Calculation) {
        match calculation {
            Calculation::None => {}
            Calculation::BuffCount { key, tag, count } => self.log.record(
                self.w.frame,
                Event::BuffCountValue {
                    key: *key,
                    by_tag: *tag,
                    count: *count,
                },
            ),
            Calculation::Initial { skill, key, value } => self.log.record(
                self.w.frame,
                Event::InitialValue {
                    skill: *skill,
                    key: *key,
                    value: *value,
                },
            ),
            Calculation::Derived(expr) => match &expr.source {
                Source::Setting {
                    column,
                    value,
                    arts,
                } => {
                    self.log.record(
                        self.w.frame,
                        Event::TableValue {
                            column: *column,
                            scale: *value,
                            arts: *arts,
                            result: value * arts,
                        },
                    );
                }
                Source::Operation {
                    pc,
                    a,
                    b,
                    result,
                    left,
                    right,
                } => {
                    self.describe(left);
                    self.describe(right);
                    self.log.record(
                        self.w.frame,
                        Event::Computed {
                            pc: *pc,
                            left: *a,
                            right: *b,
                            result: *result,
                            has_left: !matches!(left, Calculation::None),
                            has_right: !matches!(right, Calculation::None),
                        },
                    );
                }
            },
        }
    }
}
