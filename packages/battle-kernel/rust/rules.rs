//! 数值比较、标签判断和时间曲线的基础运算。
use crate::program::{Compare, Match, MathOp};

impl MathOp {
    /// 修改变量与独立的二元计算共用单精度运算。只有修改变量的除法有近零保护。
    pub fn evaluate(self, a: f32, b: f32, calculate: bool) -> f64 {
        const EPS: f64 = 1e-5;
        let value = f64::from(b);
        let integer = match self {
            Self::Assign => return value,
            Self::Multiply => return f64::from(a * b),
            Self::Divide if !calculate && value.abs() <= EPS => return 0.,
            Self::Divide => return f64::from(a / b),
            Self::Add => return f64::from(a + b),
            Self::Floor => (value + EPS).floor(),
            Self::Ceil => (value - EPS).ceil(),
            Self::RoundToInt => value.round_ties_even(),
        };
        if (i32::MIN as f64..=i32::MAX as f64).contains(&integer) {
            integer as i32 as f64
        } else {
            i32::MIN as f64
        }
    }
}

// double 模式的容差也是单精度常量，只有操作数和中间结果使用双精度。
const TOLERANCE: f32 = 1e-5;
pub fn compare(lhs: f64, op: Compare, rhs: f64) -> bool {
    compare_typed(lhs as f32, op, rhs as f32, TOLERANCE)
}
pub fn compare_double(lhs: f64, op: Compare, rhs: f64) -> bool {
    compare_typed(lhs, op, rhs, TOLERANCE as f64)
}
fn compare_typed<T: Copy + PartialOrd + std::ops::Add<Output = T> + std::ops::Sub<Output = T>>(
    l: T,
    op: Compare,
    r: T,
    e: T,
) -> bool {
    let difference = if l >= r { l - r } else { r - l };
    match op {
        Compare::Less => l < r - e,
        Compare::LessOrEqual => l <= r + e,
        Compare::Greater => l > r + e,
        Compare::GreaterOrEqual => l >= r - e,
        Compare::Equal => difference <= e,
        Compare::NotEqual => difference > e,
    }
}

pub fn matches<T>(
    mut tags: impl Iterator<Item = T>,
    mode: Match,
    has: impl FnMut(T) -> bool,
) -> bool {
    match mode {
        Match::HasAny => tags.any(has),
        Match::HasAll => tags.all(has),
        Match::ExceptAny => !tags.any(has),
        Match::ExceptAll => !tags.all(has),
    }
}

pub fn bezier(a: f64, b: f64, c: f64, d: f64, t: f64) -> f64 {
    let u = 1. - t;
    u * u * u * a + 3. * u * u * t * b + 3. * u * t * t * c + t * t * t * d
}

// 与 timeScaleCurve.ts 保持相同的二分次数和运算次序。
pub fn bezier_parameter(x0: f64, x1: f64, x2: f64, x3: f64, time: f64) -> f64 {
    let mut low = 0.;
    let mut high = 1.;
    for _ in 0..32 {
        let mid = (low + high) * 0.5;
        if bezier(x0, x1, x2, x3, mid) < time {
            low = mid
        } else {
            high = mid
        }
    }
    (low + high) * 0.5
}
