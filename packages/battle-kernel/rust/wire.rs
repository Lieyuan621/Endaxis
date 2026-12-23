//! 只在加载阶段解码。协议按 f64 字序列传输，整数与标记严格检查，缺项不补默认值。
type Decoded<T> = std::result::Result<T, &'static str>;

struct Reader<'a> {
    words: &'a [f64],
    depth: usize,
}
impl Reader<'_> {
    fn word(&mut self) -> Decoded<f64> {
        let (n, rest) = self.words.split_first().ok_or("truncated battle program")?;
        self.words = rest;
        if n.is_finite() {
            Ok(*n)
        } else {
            Err("non-finite operand")
        }
    }
}

trait Decode: Sized {
    fn read(input: &mut Reader) -> Decoded<Self>;
}
impl Decode for f64 {
    fn read(input: &mut Reader) -> Decoded<Self> {
        input.word()
    }
}
impl Decode for u32 {
    fn read(input: &mut Reader) -> Decoded<Self> {
        let n = input.word()?;
        if n as u32 as f64 != n {
            return Err("invalid unsigned word");
        }
        Ok(n as u32)
    }
}
impl Decode for usize {
    fn read(input: &mut Reader) -> Decoded<Self> {
        Ok(u32::read(input)? as usize)
    }
}
impl Decode for i32 {
    fn read(input: &mut Reader) -> Decoded<Self> {
        let n = input.word()?;
        if n as i32 as f64 != n {
            return Err("invalid signed word");
        }
        Ok(n as i32)
    }
}
impl Decode for bool {
    fn read(input: &mut Reader) -> Decoded<Self> {
        match input.word()? {
            0. => Ok(false),
            1. => Ok(true),
            _ => Err("invalid flag"),
        }
    }
}
impl<T: Decode> Decode for Box<T> {
    fn read(input: &mut Reader) -> Decoded<Self> {
        Ok(Box::new(T::read(input)?))
    }
}
impl<T: Decode> Decode for Option<T> {
    fn read(input: &mut Reader) -> Decoded<Self> {
        if bool::read(input)? {
            Ok(Some(T::read(input)?))
        } else {
            Ok(None)
        }
    }
}
impl<T: Decode> Decode for Vec<T> {
    fn read(input: &mut Reader) -> Decoded<Self> {
        let count = usize::read(input)?;
        if count > input.words.len() {
            return Err("invalid array count");
        }
        // 不按未经验证的完整长度预分配。容量在首次写入和后续扩容时均可报告失败。
        let mut items = Vec::new();
        for _ in 0..count {
            if items.len() == items.capacity() {
                items
                    .try_reserve((count - items.len()).min(1024))
                    .map_err(|_| "program array capacity exceeded")?;
            }
            items.push(T::read(input)?);
        }
        Ok(items)
    }
}

// 字段名、类型和编号顺序同时决定编码器与内核的协议号。输入、回执布局均纳入校验。
const fn abi(schema: &str) -> u32 {
    let bytes = schema.as_bytes();
    let mut id = 3_u32;
    let mut i = 0;
    while i < bytes.len() {
        id = (id ^ bytes[i] as u32).wrapping_mul(16777619);
        i += 1;
    }
    id
}

// 结构和解码只声明一次。布局按结构列出字段、按枚举列出变体，符号表从 1 编号。
macro_rules! program {
    (
        $( $(#[$rec_attr:meta])* struct $record:ident { $($field:ident: $ty:ty),* $(,)? })*
        ;
        $($(#[$attr:meta])* enum $union:ident {
            $($name:ident $( { $($arg:ident:$arg_ty:ty),* $(,)? } )? ),+ $(,)?
        })*
        $(table $table:ident {$($key:ident),+ $(,)?})*
        $(constants $group:ident {$($constant:ident:$number:literal),+ $(,)?})*
    ) => {
        $(
            #[derive(Debug)]
            $(#[$rec_attr])*
            pub struct $record {$(pub $field:$ty,)*}
            impl Decode for $record {
                fn read(input:&mut Reader)->Decoded<Self> {
                    Ok(Self{$($field:<$ty>::read(input)?,)*})
                }
            }
        )*
        $(
            #[derive(Debug)]
            $(#[$attr])*
            pub enum $union {$($name $({$($arg:$arg_ty,)*})?,)*}
            impl Decode for $union {
                fn read(input:&mut Reader)->Decoded<Self>{
                    enum Discriminant {$($name,)*}
                    if input.depth>=128{return Err("nested operand limit exceeded");}
                    input.depth+=1;
                    let value=match usize::read(input)? {
                        $(tag if tag==Discriminant::$name as usize=>Self::$name $({$($arg:<$arg_ty>::read(input)?,)*})?,)*
                        _=>return Err(concat!("unknown ",stringify!($union)," tag")),
                    };
                    input.depth-=1;
                    Ok(value)
                }
            }
        )*
        $(
            #[allow(non_snake_case, non_upper_case_globals, non_camel_case_types)]
            pub mod $table {
                enum Code {$($key,)*}
                $(pub const $key:usize=Code::$key as usize+1;)*
            }
        )*

        $(
            pub mod $group {
                $(pub const $constant: usize = $number;)*
            }
        )*

        const LAYOUT:&str=concat!(
            $("[" , "\"constants\",\"",stringify!($group),"\"",
                $(",[\"",stringify!($constant),"\",\"",stringify!($number),"\"]",)* "]\n",)*
            $("[" , "\"record\",\"",stringify!($record),"\"",
                $(",[\"",stringify!($field),"\",\"",stringify!($ty),"\"]",)* "]\n",)*
            $("[" , "\"union\",\"",stringify!($union),"\"",
                $(",[\"",stringify!($name),"\"",
                    $($(",[\"",stringify!($arg),"\",\"",stringify!($arg_ty),"\"]",)*)?
                    "]",)* "]\n",)*
            $("[" , "\"table\",\"",stringify!($table),"\"",
                $(",\"",stringify!($key),"\"",)* "]\n",)*
        );
        pub const ABI:u32=super::abi(LAYOUT) ^ super::abi(crate::receipts::LAYOUT).rotate_left(13) ^ super::abi(crate::summary::LAYOUT).rotate_left(23);

        // 构建工具读取自定义段，不占用战斗线性内存，不需要额外的导出函数。
        #[cfg(target_arch="wasm32")]
        #[used]
        #[link_section="endaxis.layout"]
        static DESCRIPTION:[u8;LAYOUT.len()]=*LAYOUT.as_bytes().first_chunk().unwrap();
    }
}

pub mod program {
    use super::{Decode, Decoded, Reader};
    include!("program.rs");
}

pub fn read(words: &[f64]) -> Decoded<program::Program> {
    decode(words)
}

#[cfg(target_arch = "wasm32")]
pub fn read_timeline(words: &[f64]) -> Decoded<program::InputTimeline> {
    decode(words)
}

fn decode<T: Decode>(words: &[f64]) -> Decoded<T> {
    let mut input = Reader { words, depth: 0 };
    let p = T::read(&mut input)?;
    if !input.words.is_empty() {
        return Err("trailing program words");
    }
    Ok(p)
}
