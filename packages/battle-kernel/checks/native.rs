//! 由 native.mjs 传入与 Wasm 相同的程序和切面参数。只把原始回执与状态写回标准输出。
use endaxis_battle::{Battle, BattleError, ABI};
use std::io::{self, Read, Write};

fn block(out: &mut impl Write, words: &[f64]) -> io::Result<()> {
    out.write_all(&u32::try_from(words.len()).unwrap().to_le_bytes())?;
    for word in words {
        out.write_all(&word.to_le_bytes())?;
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let abi = args.next().ok_or("missing ABI")?.parse::<u32>()?;
    assert_eq!(ABI, abi);
    let split = args.next().ok_or("missing split frame")?.parse::<i32>()?;
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes)?;
    assert_eq!(bytes.len() % 8, 0);
    let input: Vec<_> = bytes
        .chunks_exact(8)
        .map(|word| f64::from_le_bytes(word.try_into().unwrap()))
        .collect();
    let mut battle = Battle::from_words(&input)?;
    let end = battle.program().end;
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut state = Vec::new();
    block(&mut out, battle.advance(split)?.as_words())?;
    battle.summary()?.write_to(&mut state);
    block(&mut out, &state)?;
    let mut cut = battle.save()?;
    let mut other = Battle::from_shared(battle.shared_program());
    assert_eq!(other.restore(&cut), Err(BattleError::ForeignCheckpoint));
    assert!(battle.advance(split)?.is_empty());
    let suffix = battle.advance(end)?.clone();
    block(&mut out, suffix.as_words())?;
    battle.summary()?.write_to(&mut state);
    block(&mut out, &state)?;
    assert_eq!(battle.output().iter().count(), suffix.len());
    assert_eq!(
        battle
            .output()
            .iter()
            .collect::<endaxis_battle::ReceiptBatch>(),
        suffix
    );
    battle.restore(&cut)?;
    assert_eq!(battle.advance(end)?, &suffix);
    if let Some(index) = args.next() {
        let index = index.parse()?;
        let frame = args.next().ok_or("missing input frame")?.parse()?;
        battle.restore(&cut)?;
        assert_eq!(battle.retime(index, split), Err(BattleError::InvalidInput));
        battle.retime(index, frame)?;
        assert_eq!(battle.state()?.input_frames()[index], frame);
        assert_ne!(cut.state()?.input_frames()[index], frame);
        block(&mut out, battle.advance(end)?.as_words())?;
        battle.summary()?.write_to(&mut state);
        block(&mut out, &state)?;
    }
    battle.release(&mut cut)?;
    assert_eq!(battle.restore(&cut), Err(BattleError::ReleasedCheckpoint));
    assert_eq!(
        battle.release(&mut cut),
        Err(BattleError::ReleasedCheckpoint)
    );
    battle.reset();
    assert_eq!(battle.advance(end)?, other.advance(end)?);
    out.flush()?;
    Ok(())
}
