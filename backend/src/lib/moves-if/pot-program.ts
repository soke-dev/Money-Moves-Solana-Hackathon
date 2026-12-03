/**
 * Instructions for business prediction pots (programs/moves-if-pot/src/lib.rs).
 * Kept byte-for-byte with the Rust: tag byte, then little-endian fields.
 *
 * A business creates its own predictions and funds its own pot; customers
 * predict at checkout and the program pays winners straight to their wallet.
 * Our operator only pays network fees and places picks within the owner's limit.
 */
import { PublicKey, SYSVAR_RENT_PUBKEY, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createHash } from "crypto";
import { env } from "../../config/env";
import { PM_AMM_PROGRAM_ID as AMM, TEST_USDC_MINT } from "./config";

export const METAPLEX = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const PM_AMM_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
export const POT_LEN = 163;
export const PRED_LEN = 125;
export const PICK_LEN = 146;

export function potProgramId(): PublicKey {
  if (!env.MOVES_IF_POT_PROGRAM_ID) throw new Error("Business predictions aren't set up yet");
  return new PublicKey(env.MOVES_IF_POT_PROGRAM_ID);
}

const u64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};
const i64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(v);
  return b;
};
const meta = (pubkey: PublicKey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable });
const pda = (seeds: Buffer[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];

/** 32 bytes standing for a business id or an order id. */
export const id32 = (s: string): Buffer => createHash("sha256").update(s).digest();

// ── addresses ───────────────────────────────────────────────────────────────
export const potPda = (business: Buffer) => pda([Buffer.from("pot"), business], potProgramId());
export const agentPda = (business: Buffer) => pda([Buffer.from("agent"), business], potProgramId());
export const potVaultPda = (pot: PublicKey) => pda([Buffer.from("vault"), pot.toBuffer()], potProgramId());
export const predPda = (market: PublicKey) => pda([Buffer.from("pred"), market.toBuffer()], potProgramId());
export const pickPda = (pot: PublicKey, order: Buffer) => pda([Buffer.from("pick"), pot.toBuffer(), order], potProgramId());

export const marketPda = (marketId: bigint) => pda([Buffer.from("market"), u64(marketId)], AMM);
export const yesMintPda = (market: PublicKey) => pda([Buffer.from("yes_mint"), market.toBuffer()], AMM);
export const noMintPda = (market: PublicKey) => pda([Buffer.from("no_mint"), market.toBuffer()], AMM);
export const marketVaultPda = (market: PublicKey) => pda([Buffer.from("vault"), market.toBuffer()], AMM);
export const lpPda = (market: PublicKey, owner: PublicKey) => pda([Buffer.from("lp"), market.toBuffer(), owner.toBuffer()], AMM);
const metadataPda = (mint: PublicKey) => pda([Buffer.from("metadata"), METAPLEX.toBuffer(), mint.toBuffer()], METAPLEX);
export const ataOf = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** Everything a business's pot uses, from its business id. */
export function potAccounts(businessId: string) {
  const business = id32(businessId);
  const pot = potPda(business);
  const agent = agentPda(business);
  return { business, pot, agent, vault: potVaultPda(pot) };
}

/** Everything one prediction (one pm-AMM market) uses. */
export function marketAccounts(market: PublicKey, agent: PublicKey) {
  const yesMint = yesMintPda(market);
  const noMint = noMintPda(market);
  return {
    market,
    yesMint,
    noMint,
    marketVault: marketVaultPda(market),
    pred: predPda(market),
    lp: lpPda(market, agent),
    agentYes: ataOf(yesMint, agent),
    agentNo: ataOf(noMint, agent),
  };
}

// ── 0 init_pot (operator signs; the owner is recorded) ─────────────────────
export function initPotIx(a: { operator: PublicKey; owner: PublicKey; businessId: string; maxPerOrderRaw: bigint }) {
  const p = potAccounts(a.businessId);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.operator, true, true),
      meta(a.owner),
      meta(p.pot, false, true),
      meta(p.agent),
      meta(p.vault, false, true),
      meta(TEST_USDC_MINT),
      meta(TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
    ],
    data: Buffer.concat([Buffer.from([0]), p.business, u64(a.maxPerOrderRaw)]),
  });
}

// ── 1 set_max (owner) ──────────────────────────────────────────────────────
export function setMaxIx(a: { owner: PublicKey; businessId: string; maxPerOrderRaw: bigint }) {
  const p = potAccounts(a.businessId);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [meta(a.owner, true), meta(p.pot, false, true)],
    data: Buffer.concat([Buffer.from([1]), u64(a.maxPerOrderRaw)]),
  });
}

// ── 2 withdraw (owner, to their own USDC account) ───────────────────────────
export function withdrawIx(a: { owner: PublicKey; businessId: string; amountRaw: bigint }) {
  const p = potAccounts(a.businessId);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.owner, true),
      meta(p.pot),
      meta(p.agent),
      meta(p.vault, false, true),
      meta(ataOf(TEST_USDC_MINT, a.owner), false, true),
      meta(TOKEN_PROGRAM_ID),
    ],
    data: Buffer.concat([Buffer.from([2]), u64(a.amountRaw)]),
  });
}

// ── 3 create_prediction (owner + operator sign; the agent becomes the market authority)
export const MODE_OWNER = 0;
export const MODE_PYTH = 1;
export function createPredictionIx(a: {
  owner: PublicKey;
  operator: PublicKey;
  businessId: string;
  marketId: bigint;
  endTs: number;
  initBps: number;
  mode: number;
  above: boolean;
  thresholdE8: bigint;
  feedHex: string;
  name: string;
}) {
  const p = potAccounts(a.businessId);
  const market = marketPda(a.marketId);
  const m = marketAccounts(market, p.agent);
  const name = Buffer.from(a.name.slice(0, 32), "utf8");
  const feed = a.feedHex ? Buffer.from(a.feedHex.replace(/^0x/, ""), "hex") : Buffer.alloc(32);
  const head = Buffer.alloc(2);
  head.writeUInt16LE(a.initBps);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.owner, true),
      meta(a.operator, true, true),
      meta(p.pot),
      meta(p.agent, false, true),
      meta(m.pred, false, true),
      meta(market, false, true),
      meta(TEST_USDC_MINT),
      meta(m.yesMint, false, true),
      meta(m.noMint, false, true),
      meta(m.marketVault, false, true),
      meta(metadataPda(m.yesMint), false, true),
      meta(metadataPda(m.noMint), false, true),
      meta(METAPLEX),
      meta(SystemProgram.programId),
      meta(TOKEN_PROGRAM_ID),
      meta(SYSVAR_RENT_PUBKEY),
      meta(AMM),
    ],
    data: Buffer.concat([
      Buffer.from([3]),
      u64(a.marketId),
      i64(BigInt(a.endTs)),
      head,
      Buffer.from([a.mode, a.above ? 1 : 0]),
      i64(a.thresholdE8),
      feed,
      Buffer.from([name.length]),
      name,
    ]),
  });
}

// ── 4 seed (owner): liquidity from the pot into the business's own market ──
export function seedIx(a: { owner: PublicKey; businessId: string; market: PublicKey; amountRaw: bigint }) {
  const p = potAccounts(a.businessId);
  const m = marketAccounts(a.market, p.agent);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.owner, true),
      meta(p.pot),
      meta(p.agent, false, true),
      meta(m.pred),
      meta(a.market, false, true),
      meta(TEST_USDC_MINT),
      meta(m.marketVault, false, true),
      meta(p.vault, false, true),
      meta(m.lp, false, true),
      meta(SystemProgram.programId),
      meta(TOKEN_PROGRAM_ID),
      meta(AMM),
    ],
    data: Buffer.concat([Buffer.from([4]), u64(a.amountRaw)]),
  });
}

// ── 5 place_pick (operator): buys YES for the customer, within the owner's limit
export function placePickIx(a: { operator: PublicKey; businessId: string; market: PublicKey; orderId: string; customer: PublicKey; amountRaw: bigint; minOutRaw: bigint }) {
  const p = potAccounts(a.businessId);
  const m = marketAccounts(a.market, p.agent);
  const order = id32(a.orderId);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.operator, true, true),
      meta(p.pot, false, true),
      meta(p.agent, false, true),
      meta(m.pred, false, true),
      meta(pickPda(p.pot, order), false, true),
      meta(a.customer),
      meta(p.vault, false, true),
      meta(m.agentYes, false, true),
      meta(m.agentNo, false, true),
      meta(a.market, false, true),
      meta(TEST_USDC_MINT),
      meta(m.yesMint, false, true),
      meta(m.noMint, false, true),
      meta(m.marketVault, false, true),
      meta(ataOf(TEST_USDC_MINT, PM_AMM_DAO), false, true),
      meta(AMM), // creator fee slot: none, the business's agent is the creator
      meta(TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
      meta(AMM),
    ],
    data: Buffer.concat([Buffer.from([5]), order, u64(a.amountRaw), u64(a.minOutRaw)]),
  });
}

// ── 6 settle: owner mode, the owner signs and picks; Pyth mode, anyone, the price decides
export function settleIx(a: { signer: PublicKey; businessId: string; market: PublicKey; yes?: boolean; pythAccount?: PublicKey }) {
  const p = potAccounts(a.businessId);
  const m = marketAccounts(a.market, p.agent);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.signer, true),
      meta(p.pot, false, true),
      meta(p.agent, false, true),
      meta(m.pred, false, true),
      meta(a.market, false, true),
      meta(TEST_USDC_MINT),
      meta(m.yesMint, false, true),
      meta(m.noMint, false, true),
      meta(m.lp, false, true),
      meta(m.agentYes, false, true),
      meta(m.agentNo, false, true),
      meta(m.marketVault, false, true),
      meta(p.vault, false, true),
      meta(TOKEN_PROGRAM_ID),
      meta(AMM),
      meta(a.pythAccount ?? SystemProgram.programId),
    ],
    data: Buffer.from([6, a.yes ? 1 : 0]),
  });
}

// ── 7 pay_pick: anyone; pays only the recorded customer ─────────────────────
export function payPickIx(a: { payer: PublicKey; businessId: string; market: PublicKey; orderId: string; customer: PublicKey }) {
  const p = potAccounts(a.businessId);
  return new TransactionInstruction({
    programId: potProgramId(),
    keys: [
      meta(a.payer, true),
      meta(p.pot, false, true),
      meta(predPda(a.market)),
      meta(pickPda(p.pot, id32(a.orderId)), false, true),
      meta(a.market),
      meta(p.agent),
      meta(p.vault, false, true),
      meta(ataOf(TEST_USDC_MINT, a.customer), false, true),
      meta(TOKEN_PROGRAM_ID),
    ],
    data: Buffer.from([7]),
  });
}

// ── decoders ────────────────────────────────────────────────────────────────
export function decodePot(d: Buffer) {
  return {
    owner: new PublicKey(d.subarray(32, 64)),
    operator: new PublicKey(d.subarray(64, 96)),
    maxPerOrder: d.readBigUInt64LE(128),
    spent: d.readBigUInt64LE(136),
    picks: d.readBigUInt64LE(144),
    reserved: d.readBigUInt64LE(152),
  };
}
export function decodePred(d: Buffer) {
  return {
    pot: new PublicKey(d.subarray(0, 32)),
    market: new PublicKey(d.subarray(32, 64)),
    feedHex: d.subarray(64, 96).toString("hex"),
    thresholdE8: d.readBigInt64LE(96),
    endTs: Number(d.readBigInt64LE(104)),
    pickShares: d.readBigUInt64LE(112),
    mode: d[120],
    above: d[121] === 1,
    resolved: d[122] as 0 | 1 | 2,
    claimed: d[123] === 1,
  };
}
export function decodePick(d: Buffer) {
  return {
    pot: new PublicKey(d.subarray(0, 32)),
    market: new PublicKey(d.subarray(32, 64)),
    customer: new PublicKey(d.subarray(64, 96)),
    amount: d.readBigUInt64LE(128),
    shares: d.readBigUInt64LE(136),
    status: d[144] as 0 | 1 | 2,
  };
}
