//! 每个随机流独立推进，切面保存流状态。技能块种子仅接管继承该块施放身份的取样。
use super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Critical,
    Probability,
    Range,
}

#[derive(Clone, Default)]
pub(super) struct Sampler {
    streams: Vec<Stream>,
    draws: Draws,
}

#[derive(Clone, Copy, Default)]
pub(super) struct Draws {
    pub critical: usize,
    pub probability: usize,
    pub range: usize,
}

#[derive(Clone)]
struct Stream {
    kind: Kind,
    owner: Owner,
    samples: Samples,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Owner {
    Global,
    Cast(usize),
    Source(usize),
}

#[derive(Clone)]
enum Samples {
    Random(u32),
    Even { index: u64, shift: u32 },
}

impl Samples {
    fn next(&mut self) -> f64 {
        match self {
            Self::Random(state) => sample_random(state),
            Self::Even { index, shift } => {
                *index = index.wrapping_add(1);
                let sample = index.reverse_bits() as f64 / (1_u128 << 64) as f64;
                (sample + *shift as f64 / 4294967296.).fract()
            }
        }
    }
}

fn seed(kind: Kind, global: u32, cast: Option<&Input>) -> u32 {
    let prefix = match kind {
        Kind::Critical => "critical:",
        Kind::Probability => "probability:",
        Kind::Range => "range:",
    };
    let role = if cast.is_some() { "cast:" } else { "global" };
    let units = cast.map_or(&[][..], |c| c.seed_id.as_slice());
    let stream = prefix
        .bytes()
        .chain(role.bytes())
        .map(u32::from)
        .chain(units.iter().copied());
    stream.fold(cast.and_then(|c| c.seed).unwrap_or(global), |n, ch| {
        (n ^ ch).wrapping_mul(0x01000193)
    })
}
fn sample_random(state: &mut u32) -> f64 {
    *state = state.wrapping_add(0x6d2b79f5);
    let mut x = *state;
    x = (x ^ (x >> 15)).wrapping_mul(x | 1);
    x ^= x.wrapping_add((x ^ (x >> 7)).wrapping_mul(x | 61));
    ((x ^ (x >> 14)) as f64) / 4294967296.
}

impl Engine<'_> {
    pub fn sample(&mut self, kind: Kind, cast: usize, source: usize) -> f64 {
        if !self.p.sampled && kind == Kind::Range {
            return 0.5;
        }
        let root = self.w.casts.get(cast).map_or(0, |id| id.root_id());
        let input = self.cast_input(root).filter(|i| i.seed.is_some());
        let owner = if input.is_some() {
            Owner::Cast(root)
        } else if self.p.sampled {
            Owner::Global
        } else {
            Owner::Source(source)
        };
        self.w.random.draw(kind, owner, self.p, input)
    }
}

impl Sampler {
    pub fn draws(&self) -> Draws {
        self.draws
    }

    fn draw(&mut self, kind: Kind, owner: Owner, program: &Program, input: Option<&Input>) -> f64 {
        let index = self
            .streams
            .iter()
            .position(|v| v.kind == kind && v.owner == owner)
            .unwrap_or_else(|| {
                let i = self.streams.len();
                let samples = if program.sampled {
                    Samples::Random(seed(kind, program.seed, input))
                } else {
                    Samples::Even {
                        index: 0,
                        shift: input.map_or(0, |cast| seed(kind, program.seed, Some(cast))),
                    }
                };
                self.streams.push(Stream {
                    kind,
                    owner,
                    samples,
                });
                i
            });
        // 数据验收要区分结果相同、取样次数不同的两次执行。常量期望值不计作取样。
        match kind {
            Kind::Critical => self.draws.critical += 1,
            Kind::Probability => self.draws.probability += 1,
            Kind::Range => self.draws.range += 1,
        }
        self.streams[index].samples.next()
    }
}
