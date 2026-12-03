//! Moves If business predictions ("Predict and win it back").
//!
//! A business creates its own predictions and funds its own pot. Customers
//! predict at checkout and are paid in USDC if they're right. Money Moves
//! creates nothing and decides nothing; it only pays network fees.
//!
//! Accounts per business:
//! - pot   ["pot", business]   settings, reserved winnings (program data)
//! - agent ["agent", business] a plain address only this program can sign for:
//!   it owns the vault and the market shares, is the pm-AMM market authority,
//!   and signs every pm-AMM call
//! - vault ["vault", pot]      the business's USDC, owned by the agent
//! - pred  ["pred", market]    one prediction leg: how it settles
//! - pick  ["pick", pot, order] one customer's pick and where winnings go
//!
//! Rules enforced here:
//! - create, fund liquidity, withdraw, change limits: the business owner signs;
//! - settle: "owner" predictions by the owner's signature; "pyth" predictions
//!   by anyone, from Pyth's on-chain price account, after the end time;
//! - place a pick: the operator, at most the owner's limit per order, and only
//!   on this business's own predictions;
//! - pay a pick: anyone, after settlement, only to the recorded customer;
//! - the owner can never withdraw winnings reserved for customers.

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

pub const PM_AMM: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const D_INIT_MARKET: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];
const D_DEPOSIT: [u8; 8] = [245, 99, 59, 25, 151, 71, 233, 249];
const D_WITHDRAW_LP: [u8; 8] = [149, 158, 33, 185, 47, 243, 253, 31];
const D_RESOLVE: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];
const D_SWAP: [u8; 8] = [248, 198, 158, 145, 225, 117, 135, 200];
const D_CLAIM: [u8; 8] = [161, 215, 24, 59, 14, 236, 242, 221];
const MARKET_DISC: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
// pm-AMM Market account offsets.
const M_COLLATERAL: usize = 48;
const M_YES: usize = 80;
const M_NO: usize = 112;
const M_VAULT: usize = 144;
const M_END: usize = 184;
const M_RESOLVED: usize = 312;
const M_WINNER: usize = 313;
// pm-AMM LpPosition: shares (u128) after the discriminator, owner and market.
const LP_SHARES: usize = 72;

const POT_LEN: usize = 32 * 4 + 8 * 4 + 3;
const PRED_LEN: usize = 32 * 3 + 8 * 3 + 5;
const PICK_LEN: usize = 32 * 4 + 8 * 2 + 2;
const TOKEN_ACCOUNT_LEN: u64 = 165;
const MODE_OWNER: u8 = 0;
const MODE_PYTH: u8 = 1;

// ── state ──────────────────────────────────────────────────────────────────

struct Pot {
    business: [u8; 32],
    owner: Pubkey,
    operator: Pubkey,
    mint: Pubkey,
    max_per_order: u64,
    spent: u64,
    picks: u64,
    reserved: u64,
    bump: u8,
    agent_bump: u8,
    vault_bump: u8,
}
impl Pot {
    fn read(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < POT_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Pot {
            business: d[0..32].try_into().unwrap(),
            owner: pk(d, 32),
            operator: pk(d, 64),
            mint: pk(d, 96),
            max_per_order: u64_le(d, 128),
            spent: u64_le(d, 136),
            picks: u64_le(d, 144),
            reserved: u64_le(d, 152),
            bump: d[160],
            agent_bump: d[161],
            vault_bump: d[162],
        })
    }
    fn write(&self, d: &mut [u8]) {
        d[0..32].copy_from_slice(&self.business);
        d[32..64].copy_from_slice(self.owner.as_ref());
        d[64..96].copy_from_slice(self.operator.as_ref());
        d[96..128].copy_from_slice(self.mint.as_ref());
        d[128..136].copy_from_slice(&self.max_per_order.to_le_bytes());
        d[136..144].copy_from_slice(&self.spent.to_le_bytes());
        d[144..152].copy_from_slice(&self.picks.to_le_bytes());
        d[152..160].copy_from_slice(&self.reserved.to_le_bytes());
        d[160] = self.bump;
        d[161] = self.agent_bump;
        d[162] = self.vault_bump;
    }
}

struct Pred {
    pot: Pubkey,
    market: Pubkey,
    feed: [u8; 32],
    threshold_e8: i64,
    end_ts: i64,
    pick_shares: u64,
    mode: u8,
    above: u8,
    resolved: u8, // 0 open, 1 YES, 2 NO
    claimed: u8,
    bump: u8,
}
impl Pred {
    fn read(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < PRED_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Pred {
            pot: pk(d, 0),
            market: pk(d, 32),
            feed: d[64..96].try_into().unwrap(),
            threshold_e8: i64::from_le_bytes(d[96..104].try_into().unwrap()),
            end_ts: i64::from_le_bytes(d[104..112].try_into().unwrap()),
            pick_shares: u64_le(d, 112),
            mode: d[120],
            above: d[121],
            resolved: d[122],
            claimed: d[123],
            bump: d[124],
        })
    }
    fn write(&self, d: &mut [u8]) {
        d[0..32].copy_from_slice(self.pot.as_ref());
        d[32..64].copy_from_slice(self.market.as_ref());
        d[64..96].copy_from_slice(&self.feed);
        d[96..104].copy_from_slice(&self.threshold_e8.to_le_bytes());
        d[104..112].copy_from_slice(&self.end_ts.to_le_bytes());
        d[112..120].copy_from_slice(&self.pick_shares.to_le_bytes());
        d[120] = self.mode;
        d[121] = self.above;
        d[122] = self.resolved;
        d[123] = self.claimed;
        d[124] = self.bump;
    }
}

struct Pick {
    pot: Pubkey,
    market: Pubkey,
    customer: Pubkey,
    order: [u8; 32],
    amount: u64,
    shares: u64,
    status: u8, // 0 open, 1 paid, 2 lost
    bump: u8,
}
impl Pick {
    fn read(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < PICK_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Pick {
            pot: pk(d, 0),
            market: pk(d, 32),
            customer: pk(d, 64),
            order: d[96..128].try_into().unwrap(),
            amount: u64_le(d, 128),
            shares: u64_le(d, 136),
            status: d[144],
            bump: d[145],
        })
    }
    fn write(&self, d: &mut [u8]) {
        d[0..32].copy_from_slice(self.pot.as_ref());
        d[32..64].copy_from_slice(self.market.as_ref());
        d[64..96].copy_from_slice(self.customer.as_ref());
        d[96..128].copy_from_slice(&self.order);
        d[128..136].copy_from_slice(&self.amount.to_le_bytes());
        d[136..144].copy_from_slice(&self.shares.to_le_bytes());
        d[144] = self.status;
        d[145] = self.bump;
    }
}

// ── helpers ────────────────────────────────────────────────────────────────

fn pk(d: &[u8], o: usize) -> Pubkey {
    Pubkey::new_from_array(d[o..o + 32].try_into().unwrap())
}
fn u64_le(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn a_u64(d: &[u8], o: usize) -> Result<u64, ProgramError> {
    d.get(o..o + 8).map(|b| u64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn a_i64(d: &[u8], o: usize) -> Result<i64, ProgramError> {
    d.get(o..o + 8).map(|b| i64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn a_32(d: &[u8], o: usize) -> Result<[u8; 32], ProgramError> {
    d.get(o..o + 32).map(|b| b.try_into().unwrap()).ok_or(ProgramError::InvalidInstructionData)
}
fn now() -> Result<i64, ProgramError> {
    Ok(Clock::get()?.unix_timestamp)
}

fn token_info(acc: &AccountInfo, token_program: &Pubkey) -> Result<(Pubkey, Pubkey, u64), ProgramError> {
    if acc.owner != token_program {
        return Err(ProgramError::IncorrectProgramId);
    }
    let d = acc.try_borrow_data()?;
    if d.len() < 72 {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok((pk(&d, 0), pk(&d, 32), u64_le(&d, 64)))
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

fn load_pot(program_id: &Pubkey, pot_ai: &AccountInfo) -> Result<Pot, ProgramError> {
    if pot_ai.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    Pot::read(&pot_ai.try_borrow_data()?)
}
fn check_agent(program_id: &Pubkey, pot: &Pot, agent: &AccountInfo) -> ProgramResult {
    let key = Pubkey::create_program_address(&[b"agent", &pot.business, &[pot.agent_bump]], program_id)?;
    if *agent.key != key {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}
fn check_vault(program_id: &Pubkey, pot_ai: &AccountInfo, vault: &AccountInfo) -> ProgramResult {
    let (key, _) = Pubkey::find_program_address(&[b"vault", pot_ai.key.as_ref()], program_id);
    if *vault.key != key {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}
fn check_held_by(acc: &AccountInfo, mint: &Pubkey, owner: &Pubkey, token_program: &Pubkey) -> ProgramResult {
    let (m, o, _) = token_info(acc, token_program)?;
    if m != *mint || o != *owner {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}
fn market_data(market: &AccountInfo) -> Result<Vec<u8>, ProgramError> {
    if *market.owner != PM_AMM {
        return Err(ProgramError::IncorrectProgramId);
    }
    let d = market.try_borrow_data()?;
    if d.len() < M_WINNER + 1 || d[0..8] != MARKET_DISC {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(d.to_vec())
}
fn load_pred(program_id: &Pubkey, pred_ai: &AccountInfo, pot_ai: &AccountInfo, market: &AccountInfo) -> Result<Pred, ProgramError> {
    if pred_ai.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    let p = Pred::read(&pred_ai.try_borrow_data()?)?;
    if p.pot != *pot_ai.key || p.market != *market.key {
        msg!("not this business's prediction");
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(p)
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
        0 => init_pot(program_id, accounts, rest),
        1 => set_max(program_id, accounts, rest),
        2 => withdraw(program_id, accounts, rest),
        3 => create_prediction(program_id, accounts, rest),
        4 => seed(program_id, accounts, rest),
        5 => place_pick(program_id, accounts, rest),
        6 => settle(program_id, accounts, rest),
        7 => pay_pick(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

// ── 0. init_pot { business [32], max_per_order u64 } ─────────────────────────
// operator(s,w) owner pot(w) agent vault(w) mint token_program system_program
fn init_pot(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let operator = next_account_info(it)?;
    let owner = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let mint = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    if !operator.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let business = a_32(d, 0)?;
    let max_per_order = a_u64(d, 32)?;
    let (pot_key, bump) = Pubkey::find_program_address(&[b"pot", &business], program_id);
    let (agent_key, agent_bump) = Pubkey::find_program_address(&[b"agent", &business], program_id);
    let (vault_key, vault_bump) = Pubkey::find_program_address(&[b"vault", pot_key.as_ref()], program_id);
    if *pot_ai.key != pot_key || *agent.key != agent_key || *vault.key != vault_key {
        return Err(ProgramError::InvalidSeeds);
    }
    let rent = Rent::get()?;
    invoke_signed(
        &system_instruction::create_account(operator.key, &pot_key, rent.minimum_balance(POT_LEN), POT_LEN as u64, program_id),
        &[operator.clone(), pot_ai.clone(), system_program.clone()],
        &[&[b"pot", &business, &[bump]]],
    )?;
    invoke_signed(
        &system_instruction::create_account(operator.key, &vault_key, rent.minimum_balance(TOKEN_ACCOUNT_LEN as usize), TOKEN_ACCOUNT_LEN, token_program.key),
        &[operator.clone(), vault.clone(), system_program.clone()],
        &[&[b"vault", pot_key.as_ref(), &[vault_bump]]],
    )?;
    let mut init = vec![18u8];
    init.extend_from_slice(agent_key.as_ref());
    invoke(
        &Instruction { program_id: *token_program.key, accounts: vec![AccountMeta::new(vault_key, false), AccountMeta::new_readonly(*mint.key, false)], data: init },
        &[vault.clone(), mint.clone(), token_program.clone()],
    )?;
    Pot { business, owner: *owner.key, operator: *operator.key, mint: *mint.key, max_per_order, spent: 0, picks: 0, reserved: 0, bump, agent_bump, vault_bump }
        .write(&mut pot_ai.try_borrow_mut_data()?);
    msg!("pot created");
    Ok(())
}

// ── 1. set_max { max_per_order u64 }   owner(s) pot(w) ──────────────────────
fn set_max(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let owner = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let mut pot = load_pot(program_id, pot_ai)?;
    if !owner.is_signer || *owner.key != pot.owner {
        return Err(ProgramError::MissingRequiredSignature);
    }
    pot.max_per_order = a_u64(d, 0)?;
    pot.write(&mut pot_ai.try_borrow_mut_data()?);
    Ok(())
}

// ── 2. withdraw { amount u64 }   owner(s) pot agent vault(w) dest(w) token ─────
fn withdraw(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let owner = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let dest = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let pot = load_pot(program_id, pot_ai)?;
    if !owner.is_signer || *owner.key != pot.owner {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_agent(program_id, &pot, agent)?;
    check_vault(program_id, pot_ai, vault)?;
    check_held_by(dest, &pot.mint, &pot.owner, token_program.key)?;
    let amount = a_u64(d, 0)?;
    let balance = token_info(vault, token_program.key)?.2;
    if amount > balance.saturating_sub(pot.reserved) {
        msg!("that would touch money owed to customers");
        return Err(ProgramError::InsufficientFunds);
    }
    invoke_signed(
        &token_transfer(token_program.key, vault.key, dest.key, agent.key, amount),
        &[vault.clone(), dest.clone(), agent.clone(), token_program.clone()],
        &[&[b"agent", &pot.business, &[pot.agent_bump]]],
    )
}

// ── 3. create_prediction { market_id u64, end_ts i64, init_bps u16, mode u8,
//        above u8, threshold_e8 i64, feed [32], name_len u8, name } ────────────
// owner(s) operator(s,w) pot agent(w) pred(w) market(w) collateral yes_mint(w)
// no_mint(w) market_vault(w) yes_meta(w) no_meta(w) meta_program system token rent amm
fn create_prediction(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let owner = next_account_info(it)?;
    let operator = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let pred_ai = next_account_info(it)?;
    let market = next_account_info(it)?;
    let collateral = next_account_info(it)?;
    let yes_mint = next_account_info(it)?;
    let no_mint = next_account_info(it)?;
    let market_vault = next_account_info(it)?;
    let yes_meta = next_account_info(it)?;
    let no_meta = next_account_info(it)?;
    let meta_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let rent_sysvar = next_account_info(it)?;
    let amm = next_account_info(it)?;

    let pot = load_pot(program_id, pot_ai)?;
    if !owner.is_signer || *owner.key != pot.owner || !operator.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *amm.key != PM_AMM || *collateral.key != pot.mint {
        return Err(ProgramError::InvalidArgument);
    }
    check_agent(program_id, &pot, agent)?;
    let market_id = a_u64(d, 0)?;
    let end_ts = a_i64(d, 8)?;
    let init_bps = u16::from_le_bytes(d.get(16..18).ok_or(ProgramError::InvalidInstructionData)?.try_into().unwrap());
    let mode = *d.get(18).ok_or(ProgramError::InvalidInstructionData)?;
    let above = *d.get(19).ok_or(ProgramError::InvalidInstructionData)?;
    let threshold_e8 = a_i64(d, 20)?;
    let feed = a_32(d, 28)?;
    let name_len = *d.get(60).ok_or(ProgramError::InvalidInstructionData)? as usize;
    let name = d.get(61..61 + name_len).ok_or(ProgramError::InvalidInstructionData)?;
    if mode > MODE_PYTH || end_ts < now()? + 300 {
        return Err(ProgramError::InvalidArgument);
    }

    let (pred_key, pred_bump) = Pubkey::find_program_address(&[b"pred", market.key.as_ref()], program_id);
    if *pred_ai.key != pred_key {
        return Err(ProgramError::InvalidSeeds);
    }
    invoke_signed(
        &system_instruction::create_account(operator.key, &pred_key, Rent::get()?.minimum_balance(PRED_LEN), PRED_LEN as u64, program_id),
        &[operator.clone(), pred_ai.clone(), system_program.clone()],
        &[&[b"pred", market.key.as_ref(), &[pred_bump]]],
    )?;

    let mut data = D_INIT_MARKET.to_vec();
    data.extend_from_slice(&market_id.to_le_bytes());
    data.extend_from_slice(&end_ts.to_le_bytes());
    data.extend_from_slice(&(name_len as u32).to_le_bytes());
    data.extend_from_slice(name);
    data.extend_from_slice(&init_bps.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM,
        accounts: vec![
            AccountMeta::new(*agent.key, true),
            AccountMeta::new(*market.key, false),
            AccountMeta::new_readonly(*collateral.key, false),
            AccountMeta::new(*yes_mint.key, false),
            AccountMeta::new(*no_mint.key, false),
            AccountMeta::new(*market_vault.key, false),
            AccountMeta::new(*yes_meta.key, false),
            AccountMeta::new(*no_meta.key, false),
            AccountMeta::new_readonly(*meta_program.key, false),
            AccountMeta::new_readonly(*system_program.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
            AccountMeta::new_readonly(*rent_sysvar.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            agent.clone(), market.clone(), collateral.clone(), yes_mint.clone(), no_mint.clone(), market_vault.clone(), yes_meta.clone(),
            no_meta.clone(), meta_program.clone(), system_program.clone(), token_program.clone(), rent_sysvar.clone(), amm.clone(),
        ],
        &[&[b"agent", &pot.business, &[pot.agent_bump]]],
    )?;
    Pred { pot: *pot_ai.key, market: *market.key, feed, threshold_e8, end_ts, pick_shares: 0, mode, above, resolved: 0, claimed: 0, bump: pred_bump }
        .write(&mut pred_ai.try_borrow_mut_data()?);
    msg!("prediction created");
    Ok(())
}

// ── 4. seed { amount u64 }: liquidity from the pot into the business's own market.
// owner(s) pot agent(w) pred market(w) collateral market_vault(w) vault(w) lp(w) system token amm
fn seed(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let owner = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let pred_ai = next_account_info(it)?;
    let market = next_account_info(it)?;
    let collateral = next_account_info(it)?;
    let market_vault = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let lp = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let amm = next_account_info(it)?;
    let pot = load_pot(program_id, pot_ai)?;
    if !owner.is_signer || *owner.key != pot.owner {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *amm.key != PM_AMM {
        return Err(ProgramError::IncorrectProgramId);
    }
    check_agent(program_id, &pot, agent)?;
    check_vault(program_id, pot_ai, vault)?;
    load_pred(program_id, pred_ai, pot_ai, market)?;
    let amount = a_u64(d, 0)?;
    let balance = token_info(vault, token_program.key)?.2;
    if amount > balance.saturating_sub(pot.reserved) {
        return Err(ProgramError::InsufficientFunds);
    }
    let mut data = D_DEPOSIT.to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM,
        accounts: vec![
            AccountMeta::new(*agent.key, true),
            AccountMeta::new(*market.key, false),
            AccountMeta::new_readonly(*collateral.key, false),
            AccountMeta::new(*market_vault.key, false),
            AccountMeta::new(*vault.key, false),
            AccountMeta::new(*lp.key, false),
            AccountMeta::new_readonly(*system_program.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[agent.clone(), market.clone(), collateral.clone(), market_vault.clone(), vault.clone(), lp.clone(), system_program.clone(), token_program.clone(), amm.clone()],
        &[&[b"agent", &pot.business, &[pot.agent_bump]]],
    )
}

// ── 5. place_pick { order [32], amount u64, min_out u64 } ───────────────────
// operator(s,w) pot(w) agent(w) pred(w) pick(w) customer vault(w) agent_yes(w) agent_no(w)
// market(w) collateral yes_mint(w) no_mint(w) market_vault(w) dao(w) creator(w) token system amm
fn place_pick(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let operator = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let pred_ai = next_account_info(it)?;
    let pick_ai = next_account_info(it)?;
    let customer = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let agent_yes = next_account_info(it)?;
    let agent_no = next_account_info(it)?;
    let market = next_account_info(it)?;
    let collateral = next_account_info(it)?;
    let yes_mint = next_account_info(it)?;
    let no_mint = next_account_info(it)?;
    let market_vault = next_account_info(it)?;
    let dao = next_account_info(it)?;
    let creator = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;
    let amm = next_account_info(it)?;

    let mut pot = load_pot(program_id, pot_ai)?;
    if !operator.is_signer || *operator.key != pot.operator {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *amm.key != PM_AMM {
        return Err(ProgramError::IncorrectProgramId);
    }
    check_agent(program_id, &pot, agent)?;
    check_vault(program_id, pot_ai, vault)?;
    let mut pred = load_pred(program_id, pred_ai, pot_ai, market)?;
    let order = a_32(d, 0)?;
    let amount = a_u64(d, 32)?;
    let min_out = a_u64(d, 40)?;
    if amount == 0 || amount > pot.max_per_order {
        msg!("over the owner's limit per order");
        return Err(ProgramError::InvalidArgument);
    }
    if amount > token_info(vault, token_program.key)?.2.saturating_sub(pot.reserved) {
        return Err(ProgramError::InsufficientFunds);
    }
    let m = market_data(market)?;
    if m[M_RESOLVED] != 0 || pk(&m, M_COLLATERAL) != pot.mint || pk(&m, M_YES) != *yes_mint.key || pk(&m, M_NO) != *no_mint.key || pk(&m, M_VAULT) != *market_vault.key {
        return Err(ProgramError::InvalidAccountData);
    }
    check_held_by(agent_yes, yes_mint.key, agent.key, token_program.key)?;
    check_held_by(agent_no, no_mint.key, agent.key, token_program.key)?;
    let (pick_key, pick_bump) = Pubkey::find_program_address(&[b"pick", pot_ai.key.as_ref(), &order], program_id);
    if *pick_ai.key != pick_key {
        return Err(ProgramError::InvalidSeeds);
    }
    // One pick per order: this fails if the account already exists.
    invoke_signed(
        &system_instruction::create_account(operator.key, &pick_key, Rent::get()?.minimum_balance(PICK_LEN), PICK_LEN as u64, program_id),
        &[operator.clone(), pick_ai.clone(), system_program.clone()],
        &[&[b"pick", pot_ai.key.as_ref(), &order, &[pick_bump]]],
    )?;
    let before = token_info(agent_yes, token_program.key)?.2;
    let mut data = D_SWAP.to_vec();
    data.push(0); // UsdcToYes
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&min_out.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM,
        accounts: vec![
            AccountMeta::new(*agent.key, true),
            AccountMeta::new(*market.key, false),
            AccountMeta::new_readonly(*collateral.key, false),
            AccountMeta::new(*yes_mint.key, false),
            AccountMeta::new(*no_mint.key, false),
            AccountMeta::new(*market_vault.key, false),
            AccountMeta::new(*vault.key, false),
            AccountMeta::new(*agent_yes.key, false),
            AccountMeta::new(*agent_no.key, false),
            AccountMeta::new(*dao.key, false),
            if *creator.key == PM_AMM { AccountMeta::new_readonly(PM_AMM, false) } else { AccountMeta::new(*creator.key, false) },
            AccountMeta::new_readonly(*token_program.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            agent.clone(), market.clone(), collateral.clone(), yes_mint.clone(), no_mint.clone(), market_vault.clone(), vault.clone(),
            agent_yes.clone(), agent_no.clone(), dao.clone(), creator.clone(), token_program.clone(), amm.clone(),
        ],
        &[&[b"agent", &pot.business, &[pot.agent_bump]]],
    )?;
    let shares = token_info(agent_yes, token_program.key)?.2.checked_sub(before).ok_or(ProgramError::ArithmeticOverflow)?;
    Pick { pot: *pot_ai.key, market: *market.key, customer: *customer.key, order, amount, shares, status: 0, bump: pick_bump }.write(&mut pick_ai.try_borrow_mut_data()?);
    pred.pick_shares = pred.pick_shares.saturating_add(shares);
    pred.write(&mut pred_ai.try_borrow_mut_data()?);
    pot.spent = pot.spent.saturating_add(amount);
    pot.picks = pot.picks.saturating_add(1);
    pot.write(&mut pot_ai.try_borrow_mut_data()?);
    msg!("pick placed");
    Ok(())
}

// ── 6. settle { side u8 }: owner mode, the owner signs and picks the side;
//        Pyth mode, anyone sends it and the price decides. After the end time.
// Then the agent's winning tokens are redeemed into the vault, and what the
// customers are owed is reserved there.
// signer(s) pot(w) agent(w) pred(w) market(w) collateral yes_mint(w) no_mint(w) lp(w)
// agent_yes(w) agent_no(w) market_vault(w) vault(w) token amm pyth_account
fn settle(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let signer = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let pred_ai = next_account_info(it)?;
    let market = next_account_info(it)?;
    let collateral = next_account_info(it)?;
    let yes_mint = next_account_info(it)?;
    let no_mint = next_account_info(it)?;
    let lp = next_account_info(it)?;
    let agent_yes = next_account_info(it)?;
    let agent_no = next_account_info(it)?;
    let market_vault = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let amm = next_account_info(it)?;
    let pyth = next_account_info(it)?;

    let mut pot = load_pot(program_id, pot_ai)?;
    check_agent(program_id, &pot, agent)?;
    check_vault(program_id, pot_ai, vault)?;
    check_held_by(agent_yes, yes_mint.key, agent.key, token_program.key)?;
    check_held_by(agent_no, no_mint.key, agent.key, token_program.key)?;
    let mut pred = load_pred(program_id, pred_ai, pot_ai, market)?;
    if pred.resolved != 0 {
        return Err(ProgramError::InvalidArgument);
    }
    if *amm.key != PM_AMM {
        return Err(ProgramError::IncorrectProgramId);
    }
    let m = market_data(market)?;
    let end = i64::from_le_bytes(m[M_END..M_END + 8].try_into().unwrap());
    if now()? < end {
        msg!("it hasn't ended yet");
        return Err(ProgramError::InvalidArgument);
    }
    let yes = if pred.mode == MODE_OWNER {
        if !signer.is_signer || *signer.key != pot.owner {
            return Err(ProgramError::MissingRequiredSignature);
        }
        *d.first().ok_or(ProgramError::InvalidInstructionData)? == 1
    } else {
        let (feed, p8, publish) = pyth_read(pyth)?;
        if feed != pred.feed {
            msg!("wrong price feed");
            return Err(ProgramError::InvalidAccountData);
        }
        if publish < end - 3600 {
            msg!("price too old");
            return Err(ProgramError::InvalidArgument);
        }
        if pred.above == 1 { p8 >= pred.threshold_e8 as i128 } else { p8 < pred.threshold_e8 as i128 }
    };
    let seeds: &[&[u8]] = &[b"agent", &pot.business, &[pot.agent_bump]];
    // The business's liquidity comes out first: the pm-AMM refuses it after.
    if lp.owner == &PM_AMM {
        let shares = {
            let ld = lp.try_borrow_data()?;
            if ld.len() >= LP_SHARES + 16 { u128::from_le_bytes(ld[LP_SHARES..LP_SHARES + 16].try_into().unwrap()) } else { 0 }
        };
        if shares > 0 {
            let mut data = D_WITHDRAW_LP.to_vec();
            data.extend_from_slice(&shares.to_le_bytes());
            let ix = Instruction {
                program_id: PM_AMM,
                accounts: vec![
                    AccountMeta::new(*agent.key, true),
                    AccountMeta::new(*market.key, false),
                    AccountMeta::new_readonly(*collateral.key, false),
                    AccountMeta::new(*yes_mint.key, false),
                    AccountMeta::new(*no_mint.key, false),
                    AccountMeta::new(*lp.key, false),
                    AccountMeta::new(*agent_yes.key, false),
                    AccountMeta::new(*agent_no.key, false),
                    AccountMeta::new_readonly(*token_program.key, false),
                ],
                data,
            };
            invoke_signed(
                &ix,
                &[agent.clone(), market.clone(), collateral.clone(), yes_mint.clone(), no_mint.clone(), lp.clone(), agent_yes.clone(), agent_no.clone(), token_program.clone(), amm.clone()],
                &[seeds],
            )?;
        }
    }
    let mut data = D_RESOLVE.to_vec();
    data.push(if yes { 0 } else { 1 }); // Side::Yes / Side::No
    let ix = Instruction { program_id: PM_AMM, accounts: vec![AccountMeta::new_readonly(*agent.key, true), AccountMeta::new(*market.key, false)], data };
    invoke_signed(&ix, &[agent.clone(), market.clone(), amm.clone()], &[seeds])?;
    // Redeem every winning token the agent holds: the customers' picks and the
    // business's own liquidity come back to the vault as USDC.
    let held = token_info(if yes { agent_yes } else { agent_no }, token_program.key)?.2;
    let before = token_info(vault, token_program.key)?.2;
    if held > 0 {
        let mut data = D_CLAIM.to_vec();
        data.extend_from_slice(&held.to_le_bytes());
        let ix = Instruction {
            program_id: PM_AMM,
            accounts: vec![
                AccountMeta::new(*agent.key, true),
                AccountMeta::new_readonly(*market.key, false),
                AccountMeta::new_readonly(*collateral.key, false),
                AccountMeta::new(*yes_mint.key, false),
                AccountMeta::new(*no_mint.key, false),
                AccountMeta::new(*market_vault.key, false),
                AccountMeta::new(*agent_yes.key, false),
                AccountMeta::new(*agent_no.key, false),
                AccountMeta::new(*vault.key, false),
                AccountMeta::new_readonly(*token_program.key, false),
            ],
            data,
        };
        invoke_signed(
            &ix,
            &[agent.clone(), market.clone(), collateral.clone(), yes_mint.clone(), no_mint.clone(), market_vault.clone(), agent_yes.clone(), agent_no.clone(), vault.clone(), token_program.clone(), amm.clone()],
            &[seeds],
        )?;
    }
    let got = token_info(vault, token_program.key)?.2.saturating_sub(before);
    // Picks are always YES: reserve what the customers are owed, the rest is the business's again.
    if yes {
        pot.reserved = pot.reserved.saturating_add(got.min(pred.pick_shares));
        pot.write(&mut pot_ai.try_borrow_mut_data()?);
    }
    pred.resolved = if yes { 1 } else { 2 };
    pred.claimed = 1;
    pred.write(&mut pred_ai.try_borrow_mut_data()?);
    if yes {
        msg!("settled YES");
    } else {
        msg!("settled NO");
    }
    Ok(())
}

// ── 7. pay_pick: anyone, after settlement; only to the recorded customer. ──
// payer(s) pot(w) pred pick(w) market agent vault(w) customer_token(w) token
fn pay_pick(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let _payer = next_account_info(it)?;
    let pot_ai = next_account_info(it)?;
    let pred_ai = next_account_info(it)?;
    let pick_ai = next_account_info(it)?;
    let market = next_account_info(it)?;
    let agent = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let customer_token = next_account_info(it)?;
    let token_program = next_account_info(it)?;

    let mut pot = load_pot(program_id, pot_ai)?;
    check_agent(program_id, &pot, agent)?;
    check_vault(program_id, pot_ai, vault)?;
    let pred = load_pred(program_id, pred_ai, pot_ai, market)?;
    if pick_ai.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    let mut pick = Pick::read(&pick_ai.try_borrow_data()?)?;
    if pick.status != 0 || pick.pot != *pot_ai.key || pick.market != *market.key {
        return Err(ProgramError::InvalidAccountData);
    }
    if pred.claimed == 0 {
        msg!("not settled yet");
        return Err(ProgramError::InvalidArgument);
    }
    if pred.resolved == 2 {
        pick.status = 2;
        pick.write(&mut pick_ai.try_borrow_mut_data()?);
        msg!("pick lost");
        return Ok(());
    }
    check_held_by(customer_token, &pot.mint, &pick.customer, token_program.key)?;
    let pay = pick.shares.min(pot.reserved);
    invoke_signed(
        &token_transfer(token_program.key, vault.key, customer_token.key, agent.key, pay),
        &[vault.clone(), customer_token.clone(), agent.clone(), token_program.clone()],
        &[&[b"agent", &pot.business, &[pot.agent_bump]]],
    )?;
    pot.reserved -= pay;
    pot.write(&mut pot_ai.try_borrow_mut_data()?);
    pick.status = 1;
    pick.write(&mut pick_ai.try_borrow_mut_data()?);
    msg!("pick paid");
    Ok(())
}
