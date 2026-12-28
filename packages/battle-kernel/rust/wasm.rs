//! 每块线性内存保留一条输入通道和一场战斗。地址仅对下一次可变调用之前有效。
//! 战斗规则、排程、切面内容和错误后的可用性均由原生 Battle 管理。
use super::{output::Field, Battle, BattleError, Checkpoint, SharedProgram, ABI};
use std::{
    collections::BTreeMap,
    ptr,
    sync::{LazyLock, Mutex},
};

const INVALID_RANGE: i32 = -1;
const UNKNOWN_BUFF: i32 = -2;
const UNSUPPORTED: i32 = -3;
const FAULTED: i32 = -4;
const BAD_CHECKPOINT: i32 = -5;
const BAD_PROGRAM: i32 = -6;
const NO_PROGRAM: i32 = -7;
const LIMIT: i32 = -8;
const MISSING_VALUE: i32 = -9;

#[derive(Default)]
struct Session {
    input: Vec<f64>,
    battle: Option<Battle>,
    status: Vec<f64>,
    failure: Vec<f64>,
    cuts: BTreeMap<i32, Checkpoint>,
    last_handle: i32,
}

impl Session {
    fn fail(&mut self, error: BattleError) -> i32 {
        self.failure.clear();
        match error {
            BattleError::InvalidFrame | BattleError::InvalidInput => INVALID_RANGE,
            BattleError::Faulted => FAULTED,
            BattleError::ForeignCheckpoint | BattleError::ReleasedCheckpoint => BAD_CHECKPOINT,
            BattleError::MissingValue { frame, key } => {
                self.failure.extend([frame as f64, key as f64]);
                MISSING_VALUE
            }
            BattleError::UnknownBuff { frame, id } => {
                self.failure.extend([frame as f64, id as f64]);
                UNKNOWN_BUFF
            }
            BattleError::Unsupported { frame, reason } => {
                self.message(frame, reason);
                UNSUPPORTED
            }
            BattleError::InvalidProgram(reason) => {
                self.message(0, reason);
                BAD_PROGRAM
            }
        }
    }
    fn message(&mut self, frame: i32, message: &str) {
        self.failure.extend([frame as f64, message.len() as f64]);
        self.failure.extend(message.bytes().map(f64::from));
    }
    fn load(&mut self, initial: i32, end: i32) -> i32 {
        self.cuts.clear();
        self.battle = None;
        self.status.clear();
        self.failure.clear();
        // 解码完成即释放传输缓冲；运行与恢复期间不再读取 JS 输入。
        let decoded = SharedProgram::from_words(&std::mem::take(&mut self.input));
        match decoded {
            Ok(p) if p.as_ref().initial != initial || p.as_ref().end != end => {
                self.fail(BattleError::InvalidProgram("program frame range mismatch"))
            }
            Ok(program) => {
                self.battle = Some(Battle::from_shared(program));
                0
            }
            Err(error) => self.fail(error),
        }
    }
}

// 会话属于这块线性内存，交接后继续使用其中的程序、堆和切面。
// 宿主必须跨实例串行调用，连同输入、输出缓冲的访问一起交接。
// 此处仅检查重入，单线程 wasm32 的 Mutex 不提供跨线程互斥。
fn with_session<T>(call: impl FnOnce(&mut Session) -> T) -> T {
    static SESSION: LazyLock<Mutex<Session>> = LazyLock::new(Default::default);
    call(&mut SESSION.try_lock().expect("battle session re-entry"))
}

#[no_mangle]
pub extern "C" fn abi() -> u32 {
    ABI
}

#[no_mangle]
pub extern "C" fn reserve(words: usize) -> *mut f64 {
    with_session(|s| {
        s.input.clear();
        if words == 0 || s.input.try_reserve_exact(words).is_err() {
            s.input = Vec::new();
            return ptr::null_mut();
        }
        s.input.resize(words, 0.);
        s.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn load(initial: i32, end: i32) -> i32 {
    with_session(|s| s.load(initial, end))
}

#[no_mangle]
pub extern "C" fn reset() -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        battle.reset();
        s.failure.clear();
        s.status.clear();
        0
    })
}

#[no_mangle]
pub extern "C" fn retime(index: usize, frame: i32) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        match battle.retime(index, frame) {
            Ok(()) => 0,
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn replace_future() -> i32 {
    with_session(|s| {
        let words = std::mem::take(&mut s.input);
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        match super::wire::read_timeline(&words)
            .map_err(BattleError::InvalidProgram)
            .and_then(|timeline| battle.replace_future(timeline))
        {
            Ok(()) => 0,
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn advance(stop: i32) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        s.failure.clear();
        match battle.advance(stop) {
            Ok(events) => i32::try_from(events.as_words().len()).unwrap_or(LIMIT),
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn diagnose(stop: i32, origin: usize, limit: usize) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        s.failure.clear();
        let mut report = super::ExecutionReport::default();
        let result = battle.diagnose(stop, origin, limit, &mut report);
        s.status.clear();
        report.write(&mut s.status);
        match result {
            Ok(()) => i32::try_from(battle.output().as_words().len()).unwrap_or(LIMIT),
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn view_len() -> usize {
    with_session(|s| s.status.len())
}

#[no_mangle]
pub extern "C" fn current_frame() -> i32 {
    with_session(|s| s.battle.as_ref().map_or(0, Battle::frame))
}

#[no_mangle]
pub extern "C" fn output() -> *const f64 {
    with_session(|s| {
        if !s.failure.is_empty() {
            return s.failure.as_ptr();
        }
        s.battle
            .as_ref()
            .and_then(|b| b.output().as_words().first())
            .map_or(ptr::null(), ptr::from_ref)
    })
}

#[no_mangle]
pub extern "C" fn opening(loadout: u32) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_ref() else {
            return NO_PROGRAM;
        };
        let mode = if loadout != 0 {
            super::Opening::Loadout
        } else {
            super::Opening::Scenario
        };
        match battle.shared_program().attributes(mode) {
            Ok((attributes, receipts)) => {
                s.status.clear();
                let events = receipts.as_words();
                s.status.push(events.len() as f64);
                s.status.extend_from_slice(events);
                attributes.write(&mut s.status);
                i32::try_from(s.status.len()).unwrap_or(LIMIT)
            }
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn status() -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_ref() else {
            return NO_PROGRAM;
        };
        match battle.summary() {
            Ok(summary) => {
                summary.write_to(&mut s.status);
                i32::try_from(s.status.len()).unwrap_or(LIMIT)
            }
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn view() -> *const f64 {
    with_session(|s| s.status.first().map_or(ptr::null(), ptr::from_ref))
}

#[no_mangle]
pub extern "C" fn save() -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_ref() else {
            return NO_PROGRAM;
        };
        let Some(handle) = s.last_handle.checked_add(1) else {
            return LIMIT;
        };
        match battle.save() {
            Ok(checkpoint) => {
                // 重载程序也不重用编号，防止已经释放的旧句柄误指向新切面。
                s.last_handle = handle;
                s.cuts.insert(handle, checkpoint);
                handle
            }
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn restore(handle: i32) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_mut() else {
            return NO_PROGRAM;
        };
        let Some(cut) = s.cuts.get(&handle) else {
            return BAD_CHECKPOINT;
        };
        match battle.restore(cut) {
            Ok(()) => {
                s.failure.clear();
                s.status.clear();
                0
            }
            Err(error) => s.fail(error),
        }
    })
}

#[no_mangle]
pub extern "C" fn release(handle: i32) -> i32 {
    with_session(|s| {
        let Some(battle) = s.battle.as_ref() else {
            return NO_PROGRAM;
        };
        let Some(cut) = s.cuts.get_mut(&handle) else {
            return BAD_CHECKPOINT;
        };
        match battle.release(cut) {
            Ok(()) => {
                s.cuts.remove(&handle);
                0
            }
            Err(error) => s.fail(error),
        }
    })
}

#[cfg(feature = "coverage")]
#[no_mangle]
pub extern "C" fn visits() -> *const u32 {
    with_session(|s| {
        s.battle
            .as_ref()
            .map_or(ptr::null(), |battle| battle.visits().as_ptr())
    })
}
