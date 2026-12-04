/**
 * Instructions for open pools (programs/moves-if-pool/src/lib.rs).
 * Kept byte-for-byte with the Rust: tag byte, then little-endian fields.
 *
 * One pot per match or price; anyone puts money on an outcome until kick-off;
 * winners share the pot in proportion to their stake; nobody right means
 * everyone's stake back. The program pays each entry only to its owner.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { env } from "../../config/env";
import { TEST_USDC_MINT } from "./config";

export const POOL_LEN = 233;
export const ENTRY_LEN = 75;
export const POOL_OPEN = 0;
export const POOL_SETTLED = 1;
export const POOL_REFUND = 2;

export function poolProgramId(): PublicKey {
  return new PublicKey(env.MOVES_IF_POOL_PROGRAM_ID);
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

export const poolPda = (authority: PublicKey, id: bigint) => PublicKey.findProgramAddressSync([Buffer.from("pool"), authority.toBuffer(), u64(id)], poolProgramId())[0];
export const poolVaultPda = (pool: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("vault"), pool.toBuffer()], poolProgramId())[0];
export const entryPda = (pool: PublicKey, owner: PublicKey, outcome: number) =>
  PublicKey.findProgramAddressSync([Buffer.from("entry"), pool.toBuffer(), owner.toBuffer(), Buffer.from([outcome])], poolProgramId())[0];
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(TEST_USDC_MINT, owner, true);

/** 0 create: `feedHex` empty = decided by the authority; else a 2-outcome price pool (0 = at or above the line). */
export function createPoolIx(a: { authority: PublicKey; payer: PublicKey; id: bigint; outcomes: number; closeTs: number; settleTs: number; thresholdE8?: bigint; feedHex?: string }) {
  const pool = poolPda(a.authority, a.id);
  const feed = a.feedHex ? Buffer.from(a.feedHex.replace(/^0x/, ""), "hex") : Buffer.alloc(32);
  return new TransactionInstruction({
    programId: poolProgramId(),
    keys: [
      meta(a.authority, true),
      meta(a.payer, true, true),
      meta(pool, false, true),
      meta(poolVaultPda(pool), false, true),
      meta(TEST_USDC_MINT),
      meta(TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
    ],
    data: Buffer.concat([Buffer.from([0]), u64(a.id), Buffer.from([a.outcomes]), i64(BigInt(a.closeTs)), i64(BigInt(a.settleTs)), i64(a.thresholdE8 ?? 0n), feed]),
  });
}

/** 1 enter: the owner signs; our fee payer pays the entry's rent. Again on the same outcome adds to it. */
export function enterPoolIx(a: { owner: PublicKey; payer: PublicKey; pool: PublicKey; outcome: number; amountRaw: bigint }) {
  return new TransactionInstruction({
    programId: poolProgramId(),
    keys: [
      meta(a.owner, true),
      meta(a.payer, true, true),
      meta(a.pool, false, true),
      meta(entryPda(a.pool, a.owner, a.outcome), false, true),
      meta(ata(a.owner), false, true),
      meta(poolVaultPda(a.pool), false, true),
      meta(TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
    ],
    data: Buffer.concat([Buffer.from([1, a.outcome]), u64(a.amountRaw)]),
  });
}

/** 2 settle: the authority names the winner, or (price pools) Pyth's account decides. */
export function settlePoolIx(a: { signer: PublicKey; pool: PublicKey; winner?: number; pythAccount?: PublicKey }) {
  return new TransactionInstruction({
    programId: poolProgramId(),
    keys: [meta(a.signer, true), meta(a.pool, false, true), meta(a.pythAccount ?? SystemProgram.programId)],
    data: Buffer.from([2, a.winner ?? 0]),
  });
}

/** 3 claim: anyone sends it; pays the entry to its owner and returns the rent to the payer. */
export function claimPoolIx(a: { caller: PublicKey; pool: PublicKey; owner: PublicKey; outcome: number; rentTo: PublicKey }) {
  return new TransactionInstruction({
    programId: poolProgramId(),
    keys: [
      meta(a.caller, true),
      meta(a.pool),
      meta(entryPda(a.pool, a.owner, a.outcome), false, true),
      meta(ata(a.owner), false, true),
      meta(poolVaultPda(a.pool), false, true),
      meta(a.rentTo, false, true),
      meta(TOKEN_PROGRAM_ID),
    ],
    data: Buffer.from([3]),
  });
}

/** 5 cancel: the authority calls it off; everyone is refunded. */
export function cancelPoolIx(a: { authority: PublicKey; pool: PublicKey }) {
  return new TransactionInstruction({ programId: poolProgramId(), keys: [meta(a.authority, true), meta(a.pool, false, true)], data: Buffer.from([5]) });
}

export function decodePool(d: Buffer) {
  const totals: bigint[] = [];
  for (let i = 0; i < 8; i++) totals.push(d.readBigUInt64LE(160 + i * 8));
  const n = d[228];
  return {
    authority: new PublicKey(d.subarray(0, 32)),
    payer: new PublicKey(d.subarray(32, 64)),
    id: d.readBigUInt64LE(128),
    closeTs: Number(d.readBigInt64LE(136)),
    settleTs: Number(d.readBigInt64LE(144)),
    totals: totals.slice(0, n),
    entries: d.readUInt32LE(224),
    n,
    status: d[229] as 0 | 1 | 2,
    winner: d[230],
  };
}

export function decodeEntry(d: Buffer) {
  return { pool: new PublicKey(d.subarray(0, 32)), owner: new PublicKey(d.subarray(32, 64)), outcome: d[64], stake: d.readBigUInt64LE(65), paid: d[73] };
}

/** What an entry pays once decided: pot × stake ÷ winning total; everyone's stake back on a refund. */
export function payoutOf(pool: { totals: bigint[]; status: number; winner: number }, outcome: number, stake: bigint): bigint {
  if (pool.status === POOL_REFUND) return stake;
  if (pool.status !== POOL_SETTLED || outcome !== pool.winner) return 0n;
  const pot = pool.totals.reduce((a, b) => a + b, 0n);
  return (pot * stake) / pool.totals[pool.winner];
}
