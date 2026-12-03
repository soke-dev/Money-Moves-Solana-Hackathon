/**
 * Devnet transactions for Moves If: our operator pays the fee and signs first,
 * the person signs the message in the app (their own key, never ours), and we
 * submit. A prepared transaction lives two minutes, keyed to the person, and
 * carries a callback that records what it did once it lands.
 */
import { randomUUID } from "crypto";
import { PublicKey, Signer, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram } from "@solana/web3.js";
import { ifConnection, ifOperator } from "./config";

type Pending = {
  userId: string;
  signer: string;
  tx: Buffer;
  lastValidBlockHeight: number;
  after?: (sig: string) => Promise<unknown>;
  expiresAt: number;
};
const pending = new Map<string, Pending>();
/** SOL kept in a signer's wallet for account rent: 0.005. */
const RENT_FLOAT = 5_000_000;

/** Solana's refusals are long and technical: log them, show a plain reason. */
function plainSendError(e: any): Error {
  const logs: string[] = e?.logs ?? e?.transactionLogs ?? [];
  console.warn("[MOVES-IF] send refused:", String(e?.message).split("\n")[0], logs.slice(-6).join(" | "));
  const text = `${e?.message ?? ""} ${logs.join(" ")}`;
  if (/insufficient funds|0x1\b|insufficient lamports/i.test(text)) return new Error("Your balance is too low for this. Refill and try again.");
  if (/blockhash not found|expired/i.test(text)) return new Error("This took too long. Please try again.");
  return new Error("Solana didn’t accept it, and nothing was taken. Please try again.");
}

function sweep() {
  const now = Date.now();
  for (const [k, v] of pending) if (v.expiresAt < now) pending.delete(k);
}

/** Builds and part-signs a transaction the person must sign. */
export async function prepareForUser(
  userId: string,
  userAddress: string,
  ixs: TransactionInstruction[],
  after?: (sig: string) => Promise<unknown>,
  extraSigners: Signer[] = [],
): Promise<{ prepId: string; signingMessage: string }> {
  sweep();
  const conn = ifConnection();
  const op = ifOperator();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: op.publicKey, blockhash, lastValidBlockHeight });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }));
  // Some steps open an account the signer pays rent for (a bet commit, for
  // one). People hold no SOL here, so we top them up in the same transaction.
  const lamports = await conn.getBalance(new PublicKey(userAddress)).catch(() => 0);
  if (lamports < RENT_FLOAT / 2) tx.add(SystemProgram.transfer({ fromPubkey: op.publicKey, toPubkey: new PublicKey(userAddress), lamports: RENT_FLOAT - lamports }));
  tx.add(...ixs);
  tx.partialSign(op, ...extraSigners);
  const prepId = randomUUID();
  pending.set(prepId, {
    userId,
    signer: userAddress,
    tx: tx.serialize({ requireAllSignatures: false }),
    lastValidBlockHeight,
    after,
    expiresAt: Date.now() + 120_000,
  });
  return { prepId, signingMessage: Buffer.from(tx.serializeMessage()).toString("hex") };
}

/** Adds the person's signature, submits, confirms, then runs the callback. */
export async function submitForUser(userId: string, prepId: string, signatureHex: string, publicKeyHex: string): Promise<string> {
  const p = pending.get(prepId);
  if (!p || p.userId !== userId) throw new Error("This took too long. Please try again.");
  pending.delete(prepId);
  const pub = new PublicKey(Buffer.from(publicKeyHex, "hex"));
  if (pub.toBase58() !== p.signer) throw new Error("That wasn't signed by your wallet.");
  const tx = Transaction.from(p.tx);
  tx.addSignature(pub, Buffer.from(signatureHex, "hex"));
  if (!tx.verifySignatures()) throw new Error("The signature didn't check out. Please try again.");
  const conn = ifConnection();
  let sig: string;
  try {
    sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
  } catch (e) {
    throw plainSendError(e);
  }
  await conn.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash!, lastValidBlockHeight: p.lastValidBlockHeight }, "confirmed");
  if (p.after) await p.after(sig);
  return sig;
}

/** Operator-only transaction (settling, collecting, refunds, seeding). */
export async function sendAsOperator(ixs: TransactionInstruction[], extraSigners: Signer[] = []): Promise<string> {
  const conn = ifConnection();
  const op = ifOperator();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: op.publicKey, blockhash, lastValidBlockHeight });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
  tx.sign(op, ...extraSigners);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}
