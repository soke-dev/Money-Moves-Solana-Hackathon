/**
 * Instructions for our reward escrow (programs/moves-if-reward/src/lib.rs).
 * Kept byte-for-byte with the Rust: tag byte, then little-endian fields.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { TEST_USDC_MINT, rewardProgramId } from "./config";

export const REWARD_STATE_LEN = 204;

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

export function rewardPda(sender: PublicKey, id: bigint): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("reward"), sender.toBuffer(), u64(id)], rewardProgramId())[0];
}
export function rewardVaultPda(reward: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), reward.toBuffer()], rewardProgramId())[0];
}
const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(TEST_USDC_MINT, owner);
const meta = (pubkey: PublicKey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable });

export function createRewardIx(a: {
  payer: PublicKey;
  sender: PublicKey;
  recipient: PublicKey;
  referee: PublicKey | null;
  id: bigint;
  amountRaw: bigint;
  deadline: number;
  disputeSecs: number;
}): TransactionInstruction {
  const reward = rewardPda(a.sender, a.id);
  return new TransactionInstruction({
    programId: rewardProgramId(),
    keys: [
      meta(a.payer, true, true),
      meta(a.sender, true, false),
      meta(a.recipient),
      meta(a.referee ?? PublicKey.default),
      meta(reward, false, true),
      meta(rewardVaultPda(reward), false, true),
      meta(ata(a.sender), false, true),
      meta(TEST_USDC_MINT),
      meta(TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
    ],
    data: Buffer.concat([Buffer.from([0]), u64(a.id), u64(a.amountRaw), i64(BigInt(a.deadline)), i64(BigInt(a.disputeSecs))]),
  });
}

/** 1 release (sender signs) and 4 collect (anyone): both pay the recipient. */
export function payRecipientIx(kind: "release" | "collect", r: { reward: PublicKey; sender: PublicKey; recipient: PublicKey; payer: PublicKey }) {
  const vault = rewardVaultPda(r.reward);
  const tail = [meta(r.reward, false, true), meta(vault, false, true), meta(ata(r.recipient), false, true), meta(r.payer, false, true), meta(TOKEN_PROGRAM_ID)];
  return new TransactionInstruction({
    programId: rewardProgramId(),
    keys: kind === "release" ? [meta(r.sender, true, false), ...tail] : tail,
    data: Buffer.from([kind === "release" ? 1 : 4]),
  });
}

/** 2 claim (recipient signs) and 3 dispute (sender signs). */
export function markIx(kind: "claim" | "dispute", signer: PublicKey, reward: PublicKey) {
  return new TransactionInstruction({
    programId: rewardProgramId(),
    keys: [meta(signer, true, false), meta(reward, false, true)],
    data: Buffer.from([kind === "claim" ? 2 : 3]),
  });
}

/** 5 rule (referee signs). */
export function ruleIx(r: { referee: PublicKey; reward: PublicKey; toRecipient: boolean; sender: PublicKey; recipient: PublicKey; payer: PublicKey }) {
  const dest = r.toRecipient ? r.recipient : r.sender;
  return new TransactionInstruction({
    programId: rewardProgramId(),
    keys: [
      meta(r.referee, true, false),
      meta(r.reward, false, true),
      meta(rewardVaultPda(r.reward), false, true),
      meta(ata(dest), false, true),
      meta(r.payer, false, true),
      meta(TOKEN_PROGRAM_ID),
    ],
    data: Buffer.from([5, r.toRecipient ? 1 : 0]),
  });
}

/** 6 refund (anyone): back to the sender after the deadline. */
export function refundIx(r: { reward: PublicKey; sender: PublicKey; payer: PublicKey }) {
  return new TransactionInstruction({
    programId: rewardProgramId(),
    keys: [meta(r.reward, false, true), meta(rewardVaultPda(r.reward), false, true), meta(ata(r.sender), false, true), meta(r.payer, false, true), meta(TOKEN_PROGRAM_ID)],
    data: Buffer.from([6]),
  });
}

export type RewardState = {
  sender: PublicKey;
  recipient: PublicKey;
  referee: PublicKey | null;
  payer: PublicKey;
  amountRaw: bigint;
  deadline: number;
  disputeSecs: number;
  claimedAt: number;
  disputed: boolean;
  status: "open" | "paid" | "refunded";
};

export function decodeReward(d: Buffer): RewardState {
  const pk = (o: number) => new PublicKey(d.subarray(o, o + 32));
  const referee = pk(64);
  return {
    sender: pk(0),
    recipient: pk(32),
    referee: referee.equals(PublicKey.default) ? null : referee,
    payer: pk(96),
    amountRaw: d.readBigUInt64LE(168),
    deadline: Number(d.readBigInt64LE(176)),
    disputeSecs: Number(d.readBigInt64LE(184)),
    claimedAt: Number(d.readBigInt64LE(192)),
    disputed: d[200] === 1,
    status: d[201] === 1 ? "paid" : d[201] === 2 ? "refunded" : "open",
  };
}
