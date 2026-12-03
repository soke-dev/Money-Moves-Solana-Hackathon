/**
 * Business prediction pots end to end on devnet, test money only.
 * A fresh "business owner" key funds a pot, creates two predictions (one it
 * settles itself, one Pyth settles), seeds them, customers' picks are placed,
 * both settle, winners are paid by the program, and the owner takes the rest back.
 * Also checks the guards: over-limit picks, double picks, a stranger settling,
 * the owner withdrawing customers' winnings.
 *   npx tsx src/scripts/moves-if-pot-e2e.ts
 */
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { TEST_USDC_MINT, ifConnection, ifOperator, toRaw, fromRaw } from "../lib/moves-if/config";
import { sendAsOperator } from "../lib/moves-if/tx";
import { pythFeedAccount } from "../lib/moves-if/worker";
import * as P from "../lib/moves-if/pot-program";

const BTC = "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43";
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const bal = async (owner: PublicKey) => {
  try {
    return Number((await ifConnection().getTokenAccountBalance(P.ataOf(TEST_USDC_MINT, owner))).value.uiAmount ?? 0);
  } catch {
    return 0;
  }
};
const vaultBal = async (vault: PublicKey) => Number((await ifConnection().getTokenAccountBalance(vault)).value.uiAmount ?? 0);
async function mustFail(what: string, ixs: TransactionInstruction[], signers: Keypair[] = []) {
  try {
    await sendAsOperator(ixs, signers);
    throw new Error(`GUARD BROKEN: ${what} went through`);
  } catch (e: any) {
    if (e.message.startsWith("GUARD BROKEN")) throw e;
    log(`refused as it should: ${what}`);
  }
}

(async () => {
  const conn = ifConnection();
  const op = ifOperator();
  const owner = Keypair.generate();
  const stranger = Keypair.generate();
  const alice = Keypair.generate(); // picks the owner-settled prediction
  const bola = Keypair.generate(); // picks the Pyth prediction
  const businessId = `e2e-pot-${Date.now()}`;
  const pa = P.potAccounts(businessId);
  log("pot", pa.pot.toBase58(), "agent", pa.agent.toBase58(), "vault", pa.vault.toBase58());

  // 1. Pot: our operator pays rent; the business's agent gets SOL for market rent.
  await sendAsOperator([
    SystemProgram.transfer({ fromPubkey: op.publicKey, toPubkey: pa.agent, lamports: 150_000_000 }),
    P.initPotIx({ operator: op.publicKey, owner: owner.publicKey, businessId, maxPerOrderRaw: toRaw(5) }),
  ]);
  // The business tops up its pot (on devnet from the faucet; here from our test money).
  await sendAsOperator([createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op.publicKey), pa.vault, op.publicKey, toRaw(60))]);
  log("pot made and topped up:", await vaultBal(pa.vault));

  // 2. Two predictions, created and signed by the owner.
  const endTs = Math.floor(Date.now() / 1000) + 330;
  const idA = BigInt(Date.now()) * 10n + 1n;
  const idB = idA + 1n;
  const mA = P.marketAccounts(P.marketPda(idA), pa.agent);
  const mB = P.marketAccounts(P.marketPda(idB), pa.agent);
  await sendAsOperator(
    [P.createPredictionIx({ owner: owner.publicKey, operator: op.publicKey, businessId, marketId: idA, endTs, initBps: 4000, mode: P.MODE_OWNER, above: true, thresholdE8: 0n, feedHex: "", name: "Super Eagles win Friday" })],
    [owner],
  );
  await sendAsOperator(
    [P.createPredictionIx({ owner: owner.publicKey, operator: op.publicKey, businessId, marketId: idB, endTs, initBps: 5000, mode: P.MODE_PYTH, above: true, thresholdE8: 1_000n * 100_000_000n, feedHex: BTC, name: "BTC above $1,000" })],
    [owner],
  );
  log("predictions made:", mA.market.toBase58(), mB.market.toBase58());
  await mustFail("a stranger creating a prediction for this business", [
    P.createPredictionIx({ owner: stranger.publicKey, operator: op.publicKey, businessId, marketId: idB + 1n, endTs, initBps: 5000, mode: P.MODE_OWNER, above: true, thresholdE8: 0n, feedHex: "", name: "x" }),
  ], [stranger]);

  // 3. The agent's share accounts, then the owner seeds both.
  await sendAsOperator(
    [mA, mB].flatMap((m) => [
      createAssociatedTokenAccountIdempotentInstruction(op.publicKey, m.agentYes, pa.agent, m.yesMint),
      createAssociatedTokenAccountIdempotentInstruction(op.publicKey, m.agentNo, pa.agent, m.noMint),
    ]),
  );
  for (const m of [mA, mB]) await sendAsOperator([P.seedIx({ owner: owner.publicKey, businessId, market: m.market, amountRaw: toRaw(20) })], [owner]);
  log("seeded; pot left:", await vaultBal(pa.vault));

  // 4. Customers' picks, placed by our operator within the owner's limit.
  await sendAsOperator([P.placePickIx({ operator: op.publicKey, businessId, market: mA.market, orderId: "MMB-A1", customer: alice.publicKey, amountRaw: toRaw(4), minOutRaw: 1n })]);
  await sendAsOperator([P.placePickIx({ operator: op.publicKey, businessId, market: mB.market, orderId: "MMB-B1", customer: bola.publicKey, amountRaw: toRaw(4), minOutRaw: 1n })]);
  const pickA = P.decodePick((await conn.getAccountInfo(P.pickPda(pa.pot, P.id32("MMB-A1"))))!.data);
  const pickB = P.decodePick((await conn.getAccountInfo(P.pickPda(pa.pot, P.id32("MMB-B1"))))!.data);
  log("picks: alice wins", fromRaw(pickA.shares), "bola wins", fromRaw(pickB.shares));
  await mustFail("a pick over the owner's $5 limit", [P.placePickIx({ operator: op.publicKey, businessId, market: mA.market, orderId: "MMB-A2", customer: alice.publicKey, amountRaw: toRaw(6), minOutRaw: 1n })]);
  await mustFail("a second pick for the same order", [P.placePickIx({ operator: op.publicKey, businessId, market: mA.market, orderId: "MMB-A1", customer: alice.publicKey, amountRaw: toRaw(1), minOutRaw: 1n })]);
  await mustFail("settling before the end time", [P.settleIx({ signer: owner.publicKey, businessId, market: mA.market, yes: true })], [owner]);

  // 5. Wait for the end, then settle.
  const wait = endTs * 1000 - Date.now() + 8000;
  log("waiting", Math.round(wait / 1000), "s for the end time");
  await new Promise((r) => setTimeout(r, Math.max(0, wait)));
  await mustFail("a stranger settling the owner's prediction", [P.settleIx({ signer: stranger.publicKey, businessId, market: mA.market, yes: true })], [stranger]);
  await sendAsOperator([P.settleIx({ signer: owner.publicKey, businessId, market: mA.market, yes: true })], [owner]);
  log("owner settled A: YES");
  await mustFail("Pyth settle with another feed's account", [P.settleIx({ signer: op.publicKey, businessId, market: mB.market, pythAccount: pythFeedAccount("2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b") })]);
  await sendAsOperator([P.settleIx({ signer: op.publicKey, businessId, market: mB.market, pythAccount: pythFeedAccount(BTC) })]);
  const predB = P.decodePred((await conn.getAccountInfo(mB.pred))!.data);
  log("Pyth settled B:", predB.resolved === 1 ? "YES" : "NO");
  const pot = P.decodePot((await conn.getAccountInfo(pa.pot))!.data);
  log("pot after settling:", await vaultBal(pa.vault), "reserved for customers:", fromRaw(pot.reserved));
  await mustFail("the owner withdrawing everything, customers' winnings included", [P.withdrawIx({ owner: owner.publicKey, businessId, amountRaw: toRaw(await vaultBal(pa.vault)) })], [owner]);

  // 6. Pay the winners (anyone can send this; the money only goes to the recorded customer).
  for (const [who, kp, order, market] of [["alice", alice, "MMB-A1", mA.market], ["bola", bola, "MMB-B1", mB.market]] as const) {
    const before = await bal(kp.publicKey);
    await sendAsOperator([
      createAssociatedTokenAccountIdempotentInstruction(op.publicKey, P.ataOf(TEST_USDC_MINT, kp.publicKey), kp.publicKey, TEST_USDC_MINT),
      P.payPickIx({ payer: op.publicKey, businessId, market, orderId: order, customer: kp.publicKey }),
    ]);
    log(`${who} was paid`, ((await bal(kp.publicKey)) - before).toFixed(4));
  }
  await mustFail("paying the same pick twice", [P.payPickIx({ payer: op.publicKey, businessId, market: mA.market, orderId: "MMB-A1", customer: alice.publicKey })]);

  // 7. The owner takes the rest back.
  const rest = toRaw(await vaultBal(pa.vault));
  await sendAsOperator(
    [
      createAssociatedTokenAccountIdempotentInstruction(op.publicKey, P.ataOf(TEST_USDC_MINT, owner.publicKey), owner.publicKey, TEST_USDC_MINT),
      P.withdrawIx({ owner: owner.publicKey, businessId, amountRaw: rest }),
    ],
    [owner],
  );
  const end = P.decodePot((await conn.getAccountInfo(pa.pot))!.data);
  log("owner withdrew", fromRaw(rest), "| pot now", await vaultBal(pa.vault), "| picks", end.picks.toString(), "| spent", fromRaw(end.spent), "| reserved", fromRaw(end.reserved));
  log("ALL PASSED");
})().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
