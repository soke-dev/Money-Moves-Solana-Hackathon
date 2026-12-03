/**
 * Devnet transactions for Moves If: our operator pays the fee and signs first,
 * the person signs the message in the app (their own key, never ours), and we
 * submit. A prepared transaction lives two minutes, keyed to the person, and
 * carries a callback that records what it did once it lands.
 */
import { randomUUID } from "crypto";
import { PublicKey, Signer, Transaction, TransactionInstruction, ComputeBudgetProgram } from "@solana/web3.js";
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
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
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
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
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
