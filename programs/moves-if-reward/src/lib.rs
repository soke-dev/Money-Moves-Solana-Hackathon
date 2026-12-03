//! Moves If rewards.
//!
//! A one-sided conditional payment: the sender locks tokens for a recipient,
//! who gets them only if they pull something off. Every rule lives here, so
//! nobody (Money Moves included) can decide where the money goes:
//!
//! - the sender can release it to the recipient at any time;
//! - the recipient claims ("I did it"), which opens a dispute window;
//! - if the sender doesn't dispute within the window, anyone can collect it
//!   for the recipient;
//! - if the sender disputes and a referee was named, the referee rules;
//! - after the deadline, unless the recipient has an undisputed claim, anyone
//!   can send it back to the sender.
//!
//! Rent for the state and vault accounts is paid by `payer` (our fee payer on
//! devnet) and goes back to it when the reward closes, so people never need SOL.

use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction,
    sysvar::Sysvar,
};

entrypoint!(process_instruction);

const STATE_LEN: usize = 32 * 5 + 8 * 5 + 4;
const OPEN: u8 = 0;
const PAID: u8 = 1;
const REFUNDED: u8 = 2;
const TOKEN_ACCOUNT_LEN: u64 = 165;

#[derive(Clone, Copy)]
struct Reward {
    sender: Pubkey,
    recipient: Pubkey,
    referee: Pubkey, // all zeros: no referee
    payer: Pubkey,
    mint: Pubkey,
    id: u64,
    amount: u64,
    deadline: i64,
    dispute_secs: i64,
    claimed_at: i64, // 0: not claimed
    disputed: u8,
    status: u8,
    bump: u8,
    vault_bump: u8,
}

impl Reward {
    fn read(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() < STATE_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        let pk = |o: usize| Pubkey::new_from_array(data[o..o + 32].try_into().unwrap());
        let u = |o: usize| u64::from_le_bytes(data[o..o + 8].try_into().unwrap());
        let i = |o: usize| i64::from_le_bytes(data[o..o + 8].try_into().unwrap());
        Ok(Reward {
            sender: pk(0),
            recipient: pk(32),
            referee: pk(64),
            payer: pk(96),
            mint: pk(128),
            id: u(160),
            amount: u(168),
            deadline: i(176),
            dispute_secs: i(184),
            claimed_at: i(192),
            disputed: data[200],
            status: data[201],
            bump: data[202],
            vault_bump: data[203],
        })
    }

    fn write(&self, data: &mut [u8]) {
        data[0..32].copy_from_slice(self.sender.as_ref());
        data[32..64].copy_from_slice(self.recipient.as_ref());
        data[64..96].copy_from_slice(self.referee.as_ref());
        data[96..128].copy_from_slice(self.payer.as_ref());
        data[128..160].copy_from_slice(self.mint.as_ref());
        data[160..168].copy_from_slice(&self.id.to_le_bytes());
        data[168..176].copy_from_slice(&self.amount.to_le_bytes());
        data[176..184].copy_from_slice(&self.deadline.to_le_bytes());
        data[184..192].copy_from_slice(&self.dispute_secs.to_le_bytes());
        data[192..200].copy_from_slice(&self.claimed_at.to_le_bytes());
        data[200] = self.disputed;
        data[201] = self.status;
        data[202] = self.bump;
        data[203] = self.vault_bump;
    }

    fn has_referee(&self) -> bool {
        self.referee != Pubkey::default()
    }
}

fn u64_at(d: &[u8], o: usize) -> Result<u64, ProgramError> {
    d.get(o..o + 8).map(|b| u64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn i64_at(d: &[u8], o: usize) -> Result<i64, ProgramError> {
    d.get(o..o + 8).map(|b| i64::from_le_bytes(b.try_into().unwrap())).ok_or(ProgramError::InvalidInstructionData)
}
fn now() -> Result<i64, ProgramError> {
    Ok(Clock::get()?.unix_timestamp)
}

/// Token program instruction: Transfer (3).
fn token_transfer(token_program: &Pubkey, from: &Pubkey, to: &Pubkey, authority: &Pubkey, amount: u64) -> Instruction {
    let mut data = vec![3u8];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: *token_program,
        accounts: vec![
            AccountMeta::new(*from, false),
            AccountMeta::new(*to, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    }
}

/// Token program instruction: CloseAccount (9).
fn token_close(token_program: &Pubkey, account: &Pubkey, dest: &Pubkey, owner: &Pubkey) -> Instruction {
    Instruction {
        program_id: *token_program,
        accounts: vec![
            AccountMeta::new(*account, false),
            AccountMeta::new(*dest, false),
            AccountMeta::new_readonly(*owner, true),
        ],
        data: vec![9u8],
    }
}

/// A token account's (mint, owner), read straight from its data.
fn token_account_mint_owner(acc: &AccountInfo, token_program: &Pubkey) -> Result<(Pubkey, Pubkey), ProgramError> {
    if acc.owner != token_program {
        return Err(ProgramError::IncorrectProgramId);
    }
    let d = acc.try_borrow_data()?;
    if d.len() < 64 {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok((
        Pubkey::new_from_array(d[0..32].try_into().unwrap()),
        Pubkey::new_from_array(d[32..64].try_into().unwrap()),
    ))
}

pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        0 => create(program_id, accounts, rest),
        1 => release(program_id, accounts),
        2 => claim(program_id, accounts),
        3 => dispute(program_id, accounts),
        4 => collect(program_id, accounts),
        5 => rule(program_id, accounts, rest),
        6 => refund(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

/// 0. create { id u64, amount u64, deadline i64, dispute_secs i64 }
/// accounts: payer(s,w) sender(s) recipient referee reward(w) vault(w)
///           sender_token(w) mint token_program system_program
fn create(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let payer = next_account_info(it)?;
    let sender = next_account_info(it)?;
    let recipient = next_account_info(it)?;
    let referee = next_account_info(it)?;
    let reward_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let sender_token = next_account_info(it)?;
    let mint = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system_program = next_account_info(it)?;

    if !payer.is_signer || !sender.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let id = u64_at(d, 0)?;
    let amount = u64_at(d, 8)?;
    let deadline = i64_at(d, 16)?;
    let dispute_secs = i64_at(d, 24)?;
    if amount == 0 || deadline <= now()? || dispute_secs < 60 || recipient.key == sender.key {
        return Err(ProgramError::InvalidArgument);
    }

    let (reward_key, bump) =
        Pubkey::find_program_address(&[b"reward", sender.key.as_ref(), &id.to_le_bytes()], program_id);
    let (vault_key, vault_bump) = Pubkey::find_program_address(&[b"vault", reward_key.as_ref()], program_id);
    if *reward_ai.key != reward_key || *vault.key != vault_key {
        return Err(ProgramError::InvalidSeeds);
    }
    let (smint, sowner) = token_account_mint_owner(sender_token, token_program.key)?;
    if smint != *mint.key || sowner != *sender.key {
        return Err(ProgramError::InvalidAccountData);
    }

    let rent = Rent::get()?;
    invoke_signed(
        &system_instruction::create_account(payer.key, &reward_key, rent.minimum_balance(STATE_LEN), STATE_LEN as u64, program_id),
        &[payer.clone(), reward_ai.clone(), system_program.clone()],
        &[&[b"reward", sender.key.as_ref(), &id.to_le_bytes(), &[bump]]],
    )?;
    invoke_signed(
        &system_instruction::create_account(
            payer.key,
            &vault_key,
            rent.minimum_balance(TOKEN_ACCOUNT_LEN as usize),
            TOKEN_ACCOUNT_LEN,
            token_program.key,
        ),
        &[payer.clone(), vault.clone(), system_program.clone()],
        &[&[b"vault", reward_key.as_ref(), &[vault_bump]]],
    )?;
    // InitializeAccount3 (18): the vault is owned by the reward PDA.
    let mut init = vec![18u8];
    init.extend_from_slice(reward_key.as_ref());
    invoke(
        &Instruction {
            program_id: *token_program.key,
            accounts: vec![AccountMeta::new(vault_key, false), AccountMeta::new_readonly(*mint.key, false)],
            data: init,
        },
        &[vault.clone(), mint.clone(), token_program.clone()],
    )?;
    invoke(
        &token_transfer(token_program.key, sender_token.key, &vault_key, sender.key, amount),
        &[sender_token.clone(), vault.clone(), sender.clone(), token_program.clone()],
    )?;

    let r = Reward {
        sender: *sender.key,
        recipient: *recipient.key,
        referee: *referee.key,
        payer: *payer.key,
        mint: *mint.key,
        id,
        amount,
        deadline,
        dispute_secs,
        claimed_at: 0,
        disputed: 0,
        status: OPEN,
        bump,
        vault_bump,
    };
    r.write(&mut reward_ai.try_borrow_mut_data()?);
    msg!("reward created");
    Ok(())
}

fn load(program_id: &Pubkey, reward_ai: &AccountInfo) -> Result<Reward, ProgramError> {
    if reward_ai.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    let r = Reward::read(&reward_ai.try_borrow_data()?)?;
    if r.status != OPEN {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(r)
}

/// Pays the whole vault to `dest_token` (which must belong to `dest_owner`),
/// closes the vault (rent to the payer) and marks the reward done.
#[allow(clippy::too_many_arguments)]
fn payout<'a>(
    program_id: &Pubkey,
    mut r: Reward,
    reward_ai: &AccountInfo<'a>,
    vault: &AccountInfo<'a>,
    dest_token: &AccountInfo<'a>,
    dest_owner: &Pubkey,
    payer: &AccountInfo<'a>,
    token_program: &AccountInfo<'a>,
    status: u8,
) -> ProgramResult {
    let (vault_key, _) = Pubkey::find_program_address(&[b"vault", reward_ai.key.as_ref()], program_id);
    if *vault.key != vault_key || *payer.key != r.payer {
        return Err(ProgramError::InvalidSeeds);
    }
    let (dmint, downer) = token_account_mint_owner(dest_token, token_program.key)?;
    if dmint != r.mint || downer != *dest_owner {
        return Err(ProgramError::InvalidAccountData);
    }
    let seeds: &[&[u8]] = &[b"reward", r.sender.as_ref(), &r.id.to_le_bytes(), &[r.bump]];
    invoke_signed(
        &token_transfer(token_program.key, vault.key, dest_token.key, reward_ai.key, r.amount),
        &[vault.clone(), dest_token.clone(), reward_ai.clone(), token_program.clone()],
        &[seeds],
    )?;
    invoke_signed(
        &token_close(token_program.key, vault.key, payer.key, reward_ai.key),
        &[vault.clone(), payer.clone(), reward_ai.clone(), token_program.clone()],
        &[seeds],
    )?;
    r.status = status;
    r.write(&mut reward_ai.try_borrow_mut_data()?);
    Ok(())
}

/// 1. release: the sender pays the recipient now.
/// accounts: sender(s) reward(w) vault(w) recipient_token(w) payer(w) token_program
fn release(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let sender = next_account_info(it)?;
    let reward_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let recipient_token = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let r = load(program_id, reward_ai)?;
    if !sender.is_signer || *sender.key != r.sender {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let to = r.recipient;
    payout(program_id, r, reward_ai, vault, recipient_token, &to, payer, token_program, PAID)
}

/// 2. claim: the recipient says they did it. Opens the dispute window.
/// accounts: recipient(s) reward(w)
fn claim(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let recipient = next_account_info(it)?;
    let reward_ai = next_account_info(it)?;
    let mut r = load(program_id, reward_ai)?;
    if !recipient.is_signer || *recipient.key != r.recipient {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let t = now()?;
    if r.claimed_at != 0 || t >= r.deadline {
        return Err(ProgramError::InvalidArgument);
    }
    r.claimed_at = t;
    r.write(&mut reward_ai.try_borrow_mut_data()?);
    Ok(())
}

/// 3. dispute: the sender says it isn't true, inside the window.
/// accounts: sender(s) reward(w)
fn dispute(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let sender = next_account_info(it)?;
    let reward_ai = next_account_info(it)?;
    let mut r = load(program_id, reward_ai)?;
    if !sender.is_signer || *sender.key != r.sender {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if r.claimed_at == 0 || r.disputed == 1 || now()? >= r.claimed_at + r.dispute_secs {
        return Err(ProgramError::InvalidArgument);
    }
    r.disputed = 1;
    r.write(&mut reward_ai.try_borrow_mut_data()?);
    Ok(())
}

/// 4. collect: the window passed with no dispute; pays the recipient. Anyone may send it.
/// accounts: reward(w) vault(w) recipient_token(w) payer(w) token_program
fn collect(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let reward_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let recipient_token = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let r = load(program_id, reward_ai)?;
    if r.claimed_at == 0 || r.disputed == 1 || now()? < r.claimed_at + r.dispute_secs {
        return Err(ProgramError::InvalidArgument);
    }
    let to = r.recipient;
    payout(program_id, r, reward_ai, vault, recipient_token, &to, payer, token_program, PAID)
}

/// 5. rule { to_recipient u8 }: the referee settles a dispute.
/// accounts: referee(s) reward(w) vault(w) dest_token(w) payer(w) token_program
fn rule(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let referee = next_account_info(it)?;
    let reward_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let dest_token = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let r = load(program_id, reward_ai)?;
    if !r.has_referee() || !referee.is_signer || *referee.key != r.referee {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if r.disputed != 1 {
        return Err(ProgramError::InvalidArgument);
    }
    let to_recipient = *d.first().ok_or(ProgramError::InvalidInstructionData)? == 1;
    let (owner, status) = if to_recipient { (r.recipient, PAID) } else { (r.sender, REFUNDED) };
    payout(program_id, r, reward_ai, vault, dest_token, &owner, payer, token_program, status)
}

/// 6. refund: after the deadline, back to the sender, unless the recipient
/// holds an undisputed claim (that one is collected instead). Anyone may send it.
/// accounts: reward(w) vault(w) sender_token(w) payer(w) token_program
fn refund(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let reward_ai = next_account_info(it)?;
    let vault = next_account_info(it)?;
    let sender_token = next_account_info(it)?;
    let payer = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let r = load(program_id, reward_ai)?;
    if now()? < r.deadline {
        return Err(ProgramError::InvalidArgument);
    }
    if r.claimed_at != 0 && r.disputed == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    let to = r.sender;
    payout(program_id, r, reward_ai, vault, sender_token, &to, payer, token_program, REFUNDED)
}
