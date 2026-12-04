/**
 * Open pools end to end on devnet, test money only.
 *  A: a match, 3 outcomes, settled by the authority: winners share the pot by stake.
 *  B: nobody picked the winner: everyone's stake back.
 *  C: a price pool settled from Pyth on chain, by anyone.
 *  D: cancelled: everyone's stake back.
 * And the guards: late entry, a stranger settling, settling early, paying the
 * wrong wallet, paying twice.
 *   npx tsx src/scripts/moves-if-pool-e2e.ts
 */
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { TEST_USDC_MINT, ifConnection, ifOperator, toRaw, fromRaw } from "../lib/moves-if/config";
import { sendAsOperator } from "../lib/moves-if/tx";
import { pythFeedAccount } from "../lib/moves-if/pyth";
import * as P from "../lib/moves-if/pool-program";

const BTC = "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43";
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bal = async (owner: PublicKey) => {
  try {
    return Number((await ifConnection().getTokenAccountBalance(getAssociatedTokenAddressSync(TEST_USDC_MINT, owner))).value.uiAmount ?? 0);
  } catch {
    return 0;
  }
};
async function mustFail(what: string, ixs: TransactionInstruction[], signers: Keypair[] = []) {
  try {
    await sendAsOperator(ixs, signers);
    throw new Error(`GUARD BROKEN: ${what}`);
  } catch (e: any) {
    if (e.message.startsWith("GUARD BROKEN")) throw e;
    log(`refused as it should: ${what}`);
  }
}
const pool = async (pda: PublicKey) => P.decodePool((await ifConnection().getAccountInfo(pda))!.data);

(async () => {
  const op = ifOperator();
  const me = op.publicKey;
  const [u1, u2, u3, stranger] = [Keypair.generate(), Keypair.generate(), Keypair.generate(), Keypair.generate()];
  // Each person gets $60 of test money (and no SOL: our fee payer covers everything).
  await sendAsOperator(
    [u1, u2, u3].flatMap((u) => {
      const a = getAssociatedTokenAddressSync(TEST_USDC_MINT, u.publicKey);
      return [createAssociatedTokenAccountIdempotentInstruction(me, a, u.publicKey, TEST_USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, me), a, me, toRaw(60))];
    }),
  );
  const now = () => Math.floor(Date.now() / 1000);
  const base = BigInt(Date.now());
  const close = now() + 45;
  const settleAt = close + 5;
  const [A, B, C, D] = [0n, 1n, 2n, 3n].map((i) => P.poolPda(me, base + i));
  await sendAsOperator([
    P.createPoolIx({ authority: me, payer: me, id: base, outcomes: 3, closeTs: close, settleTs: settleAt }),
    P.createPoolIx({ authority: me, payer: me, id: base + 1n, outcomes: 2, closeTs: close, settleTs: settleAt }),
  ]);
  await sendAsOperator([
    P.createPoolIx({ authority: me, payer: me, id: base + 2n, outcomes: 2, closeTs: close, settleTs: settleAt, thresholdE8: 1000n * 100_000_000n, feedHex: BTC }),
    P.createPoolIx({ authority: me, payer: me, id: base + 3n, outcomes: 2, closeTs: close, settleTs: settleAt }),
  ]);
  log("4 pools open");

  const enter = (u: Keypair, p: PublicKey, outcome: number, usd: number) => sendAsOperator([P.enterPoolIx({ owner: u.publicKey, payer: me, pool: p, outcome, amountRaw: toRaw(usd) })], [u]);
  await enter(u1, A, 0, 10);
  await enter(u2, A, 1, 20);
  await enter(u3, A, 0, 30);
  await enter(u1, A, 0, 5); // adds to the same entry
  await enter(u1, B, 1, 5);
  await enter(u2, C, 0, 5);
  await enter(u3, C, 1, 5);
  await enter(u2, D, 0, 7);
  const a0 = await pool(A);
  log("pool A totals", a0.totals.map((t) => fromRaw(t)), "entries", a0.entries);
  await mustFail("settling before it ends", [P.settlePoolIx({ signer: me, pool: A, winner: 0 })]);

  await sleep(Math.max(0, (settleAt - now() + 3) * 1000));
  await mustFail("entering after kick-off", [P.enterPoolIx({ owner: u3.publicKey, payer: me, pool: A, outcome: 2, amountRaw: toRaw(1) })], [u3]);
  await mustFail("a stranger settling", [P.settlePoolIx({ signer: stranger.publicKey, pool: A, winner: 1 })], [stranger]);
  await sendAsOperator([P.settlePoolIx({ signer: me, pool: A, winner: 0 }), P.settlePoolIx({ signer: me, pool: B, winner: 0 }), P.cancelPoolIx({ authority: me, pool: D })]);
  await sendAsOperator([P.settlePoolIx({ signer: me, pool: C, pythAccount: pythFeedAccount(BTC) })]);
  for (const [n, p] of [["A", A], ["B", B], ["C", C], ["D", D]] as const) {
    const s = await pool(p);
    log(`pool ${n}: status ${["open", "settled", "refund"][s.status]}, winner ${s.winner}`);
  }

  // The wrong wallet can't be paid: the entry is u1's, the token account is u2's.
  const ownersTokenSwap = P.claimPoolIx({ caller: me, pool: A, owner: u1.publicKey, outcome: 0, rentTo: me });
  ownersTokenSwap.keys[3].pubkey = getAssociatedTokenAddressSync(TEST_USDC_MINT, u2.publicKey);
  await mustFail("paying someone else's wallet", [ownersTokenSwap]);

  const before = { u1: await bal(u1.publicKey), u2: await bal(u2.publicKey), u3: await bal(u3.publicKey) };
  const claim = (p: PublicKey, u: Keypair, outcome: number) => P.claimPoolIx({ caller: me, pool: p, owner: u.publicKey, outcome, rentTo: me });
  await sendAsOperator([claim(A, u1, 0), claim(A, u2, 1), claim(A, u3, 0)]);
  await sendAsOperator([claim(B, u1, 1), claim(C, u2, 0), claim(C, u3, 1), claim(D, u2, 0)]);
  const after = { u1: await bal(u1.publicKey), u2: await bal(u2.publicKey), u3: await bal(u3.publicKey) };
  log("u1 got", (after.u1 - before.u1).toFixed(6), "(A: 65 x 15/45 = 21.666666, B refund 5)");
  log("u2 got", (after.u2 - before.u2).toFixed(6), "(A lost, C: 10, D refund 7)");
  log("u3 got", (after.u3 - before.u3).toFixed(6), "(A: 65 x 30/45 = 43.333333, C lost)");
  await mustFail("paying the same entry twice", [claim(A, u1, 0)]);
  log("ALL PASSED");
  process.exit(0);
})().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.slice(-8).join("\n"));
  process.exit(1);
});
