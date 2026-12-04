//! Moves If pools: back a call with anyone, no opponent needed.
//!
//! One pot per match or price, 2 to 8 outcomes. Anyone puts money on an
//! outcome until entries close (kick-off). When it's decided, everyone who
//! picked the winning outcome shares the whole pot in proportion to what they
//! put in: pot × stake / winning total. Nobody can take a cut or move the
//! money anywhere else; the program pays each entry only to its owner.
//!
//! - Who decides: a match by the pool's authority entering the official
//!   result; a price by Pyth's on-chain price account, which anyone can send.
//! - If nobody picked the winning outcome, everyone gets their stake back.
//!   (If everyone picked it, pot × stake / total is simply the stake back.)
//! - If it's never decided, after a grace period anyone can void it and every
//!   stake comes back. The authority can also cancel it, which refunds too.
//!
//! Rent for the pool, its vault and each entry is paid by `payer` (our fee
//! payer) and returned to it, so people never need SOL.

use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction,
    sysvar::Sysvar,
};

entrypoint!(process_instruction);

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const MAX_OUTCOMES: usize = 8;
const POOL_LEN: usize = 32 * 4 + 8 * 4 + 8 * MAX_OUTCOMES + 4 + 5;
const ENTRY_LEN: usize = 32 * 2 + 1 + 8 + 1 + 1;
const TOKEN_ACCOUNT_LEN: u64 = 165;
const OPEN: u8 = 0;
const SETTLED: u8 = 1;
const REFUND: u8 = 2;
const NO_WINNER: u8 = 255;
/// Undecided this long after it should have been, anyone can void it.
const VOID_GRACE_SECS: i64 = 7 * 24 * 3600;
/// The smallest entry: 0.10 USDC.
const MIN_ENTRY: u64 = 100_000;

struct Pool {
    authority: Pubkey,
    payer: Pubkey,
    mint: Pubkey,
    feed: [u8; 32], // all zeros: decided by the authority
    id: u64,
    close_ts: i64,
    settle_ts: i64,
    threshold_e8: i64, // price pools: outcome 0 = at or above, 1 = below
    totals: [u64; MAX_OUTCOMES],
    entries: u32,
    n: u8,
    status: u8,
    winner: u8,
    bump: u8,
    vault_bump: u8,
}

impl Pool {
    fn read(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < POOL_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        let mut totals = [0u64; MAX_OUTCOMES];
        for (i, t) in totals.iter_mut().enumerate() {
            *t = u64_le(d, 160 + i * 8);
        }
        Ok(Pool {
            authority: pk(d, 0),
            payer: pk(d, 32),
            mint: pk(d, 64),
            feed: d[96..128].try_into().unwrap(),
            id: u64_le(d, 128),
            close_ts: i64_le(d, 136),
            settle_ts: i64_le(d, 144),
            threshold_e8: i64_le(d, 152),
            totals,
            entries: u32::from_le_bytes(d[224..228].try_into().unwrap()),
            n: d[228],
            status: d[229],
            winner: d[230],
            bump: d[231],
            vault_bump: d[232],
        })
    }
    fn write(&self, d: &mut [u8]) {
        d[0..32].copy_from_slice(self.authority.as_ref());
        d[32..64].copy_from_slice(self.payer.as_ref());
        d[64..96].copy_from_slice(self.mint.as_ref());
        d[96..128].copy_from_slice(&self.feed);
        d[128..136].copy_from_slice(&self.id.to_le_bytes());
        d[136..144].copy_from_slice(&self.close_ts.to_le_bytes());
        d[144..152].copy_from_slice(&self.settle_ts.to_le_bytes());
        d[152..160].copy_from_slice(&self.threshold_e8.to_le_bytes());
        for (i, t) in self.totals.iter().enumerate() {
            d[160 + i * 8..168 + i * 8].copy_from_slice(&t.to_le_bytes());
        }
        d[224..228].copy_from_slice(&self.entries.to_le_bytes());
        d[228] = self.n;
        d[229] = self.status;
        d[230] = self.winner;
        d[231] = self.bump;
        d[232] = self.vault_bump;
    }
    fn pot(&self) -> u64 {
        self.totals.iter().sum()
    }
    fn seeds_id(&self) -> [u8; 8] {
        self.id.to_le_bytes()
    }
}

struct Entry {
    pool: Pubkey,
    owner: Pubkey,
    outcome: u8,
    stake: u64,
    paid: u8,
    bump: u8,
}

impl Entry {
    fn read(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < ENTRY_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Entry { pool: pk(d, 0), owner: pk(d, 32), outcome: d[64], stake: u64_le(d, 65), paid: d[73], bump: d[74] })
    }
    fn write(&self, d: &mut [u8]) {
        d[0..32].copy_from_slice(self.pool.as_ref());
        d[32..64].copy_from_slice(self.owner.as_ref());
        d[64] = self.outcome;
        d[65..73].copy_from_slice(&self.stake.to_le_bytes());
        d[73] = self.paid;
        d[74] = self.bump;
    }
}

// ── helpers ────────────────────────────────────────────────────────────────

fn pk(d: &[u8], o: usize) -> Pubkey {
    Pubkey::new_from_array(d[o..o + 32].try_into().unwrap())
}
fn u64_le(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn i64_le(d: &[u8], o: usize) -> i64 {
    i64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn arg_u64(d: &[u8], o: usize) -> Result<u64, ProgramError> {
    d.get(o..o + 8).map(|b| u64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn arg_i64(d: &[u8], o: usize) -> Result<i64, ProgramError> {
    d.get(o..o + 8).map(|b| i64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn now() -> Result<i64, ProgramError> {
    Ok(Clock::get()?.unix_timestamp)
}
/// (mint, owner) of an SPL token account.
fn token_info(acc: &AccountInfo, token_program: &Pubkey) -> Result<(Pubkey, Pubkey), ProgramError> {
    if acc.owner != token_program {
        return Err(ProgramError::IncorrectProgramId);
    }
    let d = acc.try_borrow_data()?;
    if d.len() < 72 {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok((pk(&d, 0), pk(&d, 32)))
}
fn token_transfer(token_program: &Pubkey, from: &Pubkey, to: &Pubkey, authority: &Pubkey, amount: u64) -> Instruction {
    let mut data = vec![3u8];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: *token_program,
        accounts: vec![AccountMeta::new(*from, false), AccountMeta::new(*to, false), AccountMeta::new_readonly(*authority, true)],
        data,
    }
}
fn load_pool(program_id: &Pubkey, acc: &AccountInfo) -> Result<Pool, ProgramError> {
    if acc.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    Pool::read(&acc.try_borrow_data()?)
}
fn check_vault(program_id: &Pubkey, pool_ai: &AccountInfo, pool: &Pool, vault: &AccountInfo) -> ProgramResult {
    let key = Pubkey::create_program_address(&[b"vault", pool_ai.key.as_ref(), &[pool.vault_bump]], program_id)?;
    if *vault.key != key {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}
/// Pyth PriceUpdateV2: (feed id, price in 1e-8 units, publish time).
fn pyth_read(acc: &AccountInfo) -> Result<([u8; 32], i128, i64), ProgramError> {
    if *acc.owner != PYTH_RECEIVER {
        return Err(ProgramError::IncorrectProgramId);
    }
    let d = acc.try_borrow_data()?;
    let mut o = 40;
    o += if d[40] == 1 { 1 } else { 2 };
    let feed: [u8; 32] = d[o..o + 32].try_into().unwrap();
    o += 32;
    let price = i64::from_le_bytes(d[o..o + 8].try_into().unwrap()) as i128;
    let expo = i32::from_le_bytes(d[o + 16..o + 20].try_into().unwrap());
    let publish = i64::from_le_bytes(d[o + 20..o + 28].try_into().unwrap());
    let shift = expo + 8;
    let p8 = if shift >= 0 { price * 10i128.pow(shift as u32) } else { price / 10i128.pow((-shift) as u32) };
    Ok((feed, p8, publish))
}

pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        0 => create(program_id, accounts, rest),
        1 => enter(program_id, accounts, rest),
        2 => settle(program_id, accounts, rest),
        3 => claim(program_id, accounts),
        4 => void(program_id, accounts),
        5 => cancel(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

// ── 0. create { id u64, n u8, close_ts i64, settle_ts i64, threshold_e8 i64, feed [32] }
// authority(s) payer(s,w) pool(w) vault(w) mint token_program system_program
fn create(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let mint = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    if !authority.is_signer || !payer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let id = arg_u64(d, 0)?;
    let n = *d.get(8).ok_or(ProgramError::InvalidInstructionData)?;
    let close_ts = arg_i64(d, 9)?;
    let settle_ts = arg_i64(d, 17)?;
    let threshold_e8 = arg_i64(d, 25)?;
    let feed: [u8; 32] = d.get(33..65).ok_or(ProgramError::InvalidInstructionData)?.try_into().unwrap();
    let priced = feed != [0u8; 32];
    if !(2..=MAX_OUTCOMES as u8).contains(&n) || (priced && n != 2) || close_ts <= now()? || settle_ts < close_ts {
        msg!("bad pool shape or times");
        return Err(ProgramError::InvalidArgument);
    }
    let (pool_key, bump) = Pubkey::find_program_address(&[b"pool", authority.key.as_ref(), &id.to_le_bytes()], program_id);
    let (vault_key, vault_bump) = Pubkey::find_program_address(&[b"vault", pool_key.as_ref()], program_id);
    if *pool_ai.key != pool_key || *vault.key != vault_key {
        return Err(ProgramError::InvalidSeeds);
    }
    let rent = Rent::get()?;
    invoke_signed(
        &system_instruction::create_account(payer.key, &pool_key, rent.minimum_balance(POOL_LEN), POOL_LEN as u64, program_id),
        &[payer.clone(), pool_ai.clone(), system_program.clone()],
        &[&[b"pool", authority.key.as_ref(), &id.to_le_bytes(), &[bump]]],
    )?;
    invoke_signed(
        &system_instruction::create_account(payer.key, &vault_key, rent.minimum_balance(TOKEN_ACCOUNT_LEN as usize), TOKEN_ACCOUNT_LEN, token_program.key),
        &[payer.clone(), vault.clone(), system_program.clone()],
        &[&[b"vault", pool_key.as_ref(), &[vault_bump]]],
    )?;
    // initialize_account3: the vault's owner is the pool itself.
    let mut init = vec![18u8];
    init.extend_from_slice(pool_key.as_ref());
    invoke(
        &Instruction { program_id: *token_program.key, accounts: vec![AccountMeta::new(vault_key, false), AccountMeta::new_readonly(*mint.key, false)], data: init },
        &[vault.clone(), mint.clone(), token_program.clone()],
    )?;
    Pool {
        authority: *authority.key,
        payer: *payer.key,
        mint: *mint.key,
        feed,
        id,
        close_ts,
        settle_ts,
        threshold_e8,
        totals: [0; MAX_OUTCOMES],
        entries: 0,
        n,
        status: OPEN,
        winner: NO_WINNER,
        bump,
        vault_bump,
    }
    .write(&mut pool_ai.try_borrow_mut_data()?);
    msg!("pool open");
    Ok(())
}

// ── 1. enter { outcome u8, amount u64 }: puts money on an outcome; again adds to it.
// owner(s) payer(s,w) pool(w) entry(w) owner_token(w) vault(w) token_program system_program
fn enter(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let owner = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let entry_ai = next_account_info(it)?;
    let owner_token = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    if !owner.is_signer || !payer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let mut pool = load_pool(program_id, pool_ai)?;
    check_vault(program_id, pool_ai, &pool, vault)?;
    let outcome = *d.first().ok_or(ProgramError::InvalidInstructionData)?;
    let amount = arg_u64(d, 1)?;
    if pool.status != OPEN || now()? >= pool.close_ts {
        msg!("entries are closed");
        return Err(ProgramError::InvalidArgument);
    }
    if outcome >= pool.n || amount < MIN_ENTRY {
        return Err(ProgramError::InvalidArgument);
    }
    let (entry_key, entry_bump) = Pubkey::find_program_address(&[b"entry", pool_ai.key.as_ref(), owner.key.as_ref(), &[outcome]], program_id);
    if *entry_ai.key != entry_key {
        return Err(ProgramError::InvalidSeeds);
    }
    let fresh = entry_ai.lamports() == 0;
    if fresh {
        invoke_signed(
            &system_instruction::create_account(payer.key, &entry_key, Rent::get()?.minimum_balance(ENTRY_LEN), ENTRY_LEN as u64, program_id),
            &[payer.clone(), entry_ai.clone(), system_program.clone()],
            &[&[b"entry", pool_ai.key.as_ref(), owner.key.as_ref(), &[outcome], &[entry_bump]]],
        )?;
    } else if entry_ai.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    invoke(
        &token_transfer(token_program.key, owner_token.key, vault.key, owner.key, amount),
        &[owner_token.clone(), vault.clone(), owner.clone(), token_program.clone()],
    )?;
    let mut entry = if fresh {
        Entry { pool: *pool_ai.key, owner: *owner.key, outcome, stake: 0, paid: 0, bump: entry_bump }
    } else {
        Entry::read(&entry_ai.try_borrow_data()?)?
    };
    entry.stake = entry.stake.checked_add(amount).ok_or(ProgramError::ArithmeticOverflow)?;
    entry.write(&mut entry_ai.try_borrow_mut_data()?);
    pool.totals[outcome as usize] = pool.totals[outcome as usize].checked_add(amount).ok_or(ProgramError::ArithmeticOverflow)?;
    if fresh {
        pool.entries = pool.entries.saturating_add(1);
    }
    pool.write(&mut pool_ai.try_borrow_mut_data()?);
    msg!("entered");
    Ok(())
}

// ── 2. settle { winner u8 }: after settle_ts. Authority names it, or Pyth decides.
// signer(s) pool(w) pyth_account
fn settle(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let signer = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let pyth = next_account_info(it)?;
    let mut pool = load_pool(program_id, pool_ai)?;
    if pool.status != OPEN {
        return Err(ProgramError::InvalidArgument);
    }
    if now()? < pool.settle_ts {
        msg!("it hasn't ended yet");
        return Err(ProgramError::InvalidArgument);
    }
    let winner = if pool.feed == [0u8; 32] {
        if !signer.is_signer || *signer.key != pool.authority {
            return Err(ProgramError::MissingRequiredSignature);
        }
        let w = *d.first().ok_or(ProgramError::InvalidInstructionData)?;
        if w >= pool.n {
            return Err(ProgramError::InvalidArgument);
        }
        w
    } else {
        let (feed, p8, publish) = pyth_read(pyth)?;
        if feed != pool.feed {
            msg!("wrong price feed");
            return Err(ProgramError::InvalidAccountData);
        }
        if publish < pool.settle_ts - 3600 {
            msg!("price too old");
            return Err(ProgramError::InvalidArgument);
        }
        if p8 >= pool.threshold_e8 as i128 {
            0
        } else {
            1
        }
    };
    pool.winner = winner;
    // Nobody picked it: everyone's stake comes back.
    pool.status = if pool.totals[winner as usize] == 0 { REFUND } else { SETTLED };
    pool.write(&mut pool_ai.try_borrow_mut_data()?);
    msg!("settled");
    Ok(())
}

// ── 3. claim: pays one entry to its owner (anyone may send it); closes the entry.
// caller(s) pool pool_ai entry(w) owner_token(w) vault(w) rent_to(w) token_program
fn claim(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let _caller = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let entry_ai = next_account_info(it)?;
    let owner_token = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let rent_to = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let pool = load_pool(program_id, pool_ai)?;
    check_vault(program_id, pool_ai, &pool, vault)?;
    if pool.status == OPEN {
        msg!("not decided yet");
        return Err(ProgramError::InvalidArgument);
    }
    if entry_ai.owner != program_id || *rent_to.key != pool.payer {
        return Err(ProgramError::InvalidAccountData);
    }
    let entry = Entry::read(&entry_ai.try_borrow_data()?)?;
    if entry.pool != *pool_ai.key || entry.paid != 0 {
        return Err(ProgramError::InvalidAccountData);
    }
    let (mint, holder) = token_info(owner_token, token_program.key)?;
    if mint != pool.mint || holder != entry.owner {
        msg!("pays only the entry's owner");
        return Err(ProgramError::InvalidAccountData);
    }
    let amount: u64 = if pool.status == REFUND {
        entry.stake
    } else if entry.outcome == pool.winner {
        ((pool.pot() as u128) * (entry.stake as u128) / (pool.totals[pool.winner as usize] as u128)) as u64
    } else {
        0
    };
    if amount > 0 {
        let id = pool.seeds_id();
        invoke_signed(
            &token_transfer(token_program.key, vault.key, owner_token.key, pool_ai.key, amount),
            &[vault.clone(), owner_token.clone(), pool_ai.clone(), token_program.clone()],
            &[&[b"pool", pool.authority.as_ref(), &id, &[pool.bump]]],
        )?;
    }
    // Close the entry: its rent goes back to whoever paid it.
    let lamports = entry_ai.lamports();
    **rent_to.try_borrow_mut_lamports()? = rent_to.lamports().checked_add(lamports).ok_or(ProgramError::ArithmeticOverflow)?;
    **entry_ai.try_borrow_mut_lamports()? = 0;
    entry_ai.try_borrow_mut_data()?.fill(0);
    msg!("paid");
    Ok(())
}

// ── 4. void: undecided a week after it should have been; anyone. Everyone refunded.
// caller(s) pool(w)
fn void(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let _caller = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let mut pool = load_pool(program_id, pool_ai)?;
    if pool.status != OPEN || now()? < pool.settle_ts + VOID_GRACE_SECS {
        return Err(ProgramError::InvalidArgument);
    }
    pool.status = REFUND;
    pool.write(&mut pool_ai.try_borrow_mut_data()?);
    msg!("voided");
    Ok(())
}

// ── 5. cancel: the authority calls it off before it's decided. Everyone refunded.
// authority(s) pool(w)
fn cancel(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool_ai = next_account_info(it)?;
    let mut pool = load_pool(program_id, pool_ai)?;
    if !authority.is_signer || *authority.key != pool.authority {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if pool.status != OPEN {
        return Err(ProgramError::InvalidArgument);
    }
    pool.status = REFUND;
    pool.write(&mut pool_ai.try_borrow_mut_data()?);
    msg!("cancelled");
    Ok(())
}
