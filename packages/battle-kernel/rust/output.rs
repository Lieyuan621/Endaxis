//! 回执和结算数据共用的数值编码。只读本内核写入的缓冲区。
pub(crate) trait Field: Sized {
    fn write(self, out: &mut Vec<f64>);
    fn read(fields: &mut &[f64]) -> Self;
}

fn take(fields: &mut &[f64]) -> f64 {
    let first = fields[0];
    *fields = &fields[1..];
    first
}

macro_rules! scalar {
    ($($ty:ty),*) => {$(
        impl Field for $ty {
            fn write(self, out: &mut Vec<f64>) {out.push(self as f64)}
            fn read(fields: &mut &[f64]) -> Self {take(fields) as Self}
        }
    )*};
}
scalar!(usize, i32, u32, u8, f32, f64);

impl Field for bool {
    fn write(self, out: &mut Vec<f64>) {
        out.push(u8::from(self) as f64)
    }
    fn read(fields: &mut &[f64]) -> Self {
        take(fields) != 0.0
    }
}

impl<const N: usize> Field for [f64; N] {
    fn write(self, out: &mut Vec<f64>) {
        out.extend_from_slice(&self)
    }
    fn read(fields: &mut &[f64]) -> Self {
        let (array, rest) = fields.split_first_chunk::<N>().unwrap();
        *fields = rest;
        *array
    }
}

impl<T: Field> Field for Vec<T> {
    fn write(self, out: &mut Vec<f64>) {
        self.len().write(out);
        for item in self {
            item.write(out)
        }
    }
    fn read(fields: &mut &[f64]) -> Self {
        let len = usize::read(fields);
        (0..len).map(|_| T::read(fields)).collect()
    }
}

impl<T: Field> Field for Option<T> {
    fn write(self, out: &mut Vec<f64>) {
        self.is_some().write(out);
        if let Some(value) = self {
            value.write(out)
        }
    }
    fn read(fields: &mut &[f64]) -> Self {
        bool::read(fields).then(|| T::read(fields))
    }
}

// 输出协议以两字表示来源类别及其编号。动作来源由对应的 actor、cast 和 origin 进一步确定。
impl Field for crate::Producer {
    fn write(self, out: &mut Vec<f64>) {
        let (tag, id) = match self {
            Self::Action => (0, 0),
            Self::Buff(id) => (1, id),
            Self::AbilityEntity(id) => (2, id),
        };
        out.extend_from_slice(&[tag as f64, id as f64]);
    }
    fn read(fields: &mut &[f64]) -> Self {
        let tag = usize::read(fields);
        let id = usize::read(fields);
        match tag {
            0 => Self::Action,
            1 => Self::Buff(id),
            2 => Self::AbilityEntity(id),
            _ => unreachable!("invalid producer in private output buffer"),
        }
    }
}
