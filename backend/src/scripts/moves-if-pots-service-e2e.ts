/**
 * Business predictions through the service layer, as the dashboard and
 * checkout use it: a keypair stands in for the owner's business wallet and
 * signs the same hex messages the dashboard gets. Devnet, test money.
 * Removes its rows at the end.
 *   npx tsx src/scripts/moves-if-pots-service-e2e.ts
 */
import { Keypair, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { prisma } from "../lib/prisma";
import { TEST_USDC_MINT, ifOperator, toRaw } from "../lib/moves-if/config";
import { sendAsOperator } from "../lib/moves-if/tx";
import { faucetToOwner, placePotPick, potView, preparePot, runPots, submitPot, type PotAction } from "../lib/moves-if/pots";
import { testBalance } from "../lib/moves-if/people";

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

(async () => {
  const owner = Keypair.generate();
  const ownerAddr = owner.publicKey.toBase58();
  const customer = Keypair.generate().publicKey.toBase58();
  const businessId = `e2e-svc-${Date.now()}`;
  const as = async (a: PotAction) => {
    const p = await preparePot(businessId, "Sotechy Shop", ownerAddr, a);
    const sigs = p.messages.map((m) => bs58.encode(ed25519.sign(Buffer.from(m, "hex"), owner.secretKey.slice(0, 32))));
    return submitPot(businessId, ownerAddr, p.prepIds, sigs);
  };

  // The owner's wallet gets test USDC: the tap first, our test money if it's resting.
  try {
    await faucetToOwner(ownerAddr);
    log("faucet answered");
  } catch (e: any) {
    log("faucet:", e.message, "(using our test money)");
  }
  await new Promise((r) => setTimeout(r, 4000));
  if ((await testBalance(ownerAddr)) < 60) {
    const op = ifOperator().publicKey;
    const ata = getAssociatedTokenAddressSync(TEST_USDC_MINT, owner.publicKey);
    await sendAsOperator([createAssociatedTokenAccountIdempotentInstruction(op, ata, owner.publicKey, TEST_USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op), ata, op, toRaw(60))]);
  }
  log("owner wallet:", await testBalance(ownerAddr));

  await as({ action: "deposit", amountUsd: 50 });
  await as({ action: "limit", maxPerOrderUsd: 3 });
  let v = await potView(businessId, ownerAddr);
  log("pot:", JSON.stringify(v.pot));

  const endsAt = new Date(Date.now() + 11 * 60_000).toISOString();
  await as({ action: "create", title: "Friday match", endsAt, seedUsd: 10, settle: "owner", legs: ["Home win", "Away win"] });
  await as({ action: "create", title: "Bitcoin this hour", endsAt, seedUsd: 10, settle: "price", asset: "BTC", line: 1000, above: true });
  v = await potView(businessId, ownerAddr);
  for (const e of v.events) log("event:", e.title, "|", e.source, "|", e.legs.map((l: any) => `${l.label} ${(l.yes * 100).toFixed(0)}%`).join(", "));
  const home = v.events.find((e: any) => e.title === "Friday match")!.legs.find((l: any) => l.label === "Home win")!;
  const btc = v.events.find((e: any) => e.title === "Bitcoin this hour")!.legs[0];

  const p1 = await placePotPick({ businessId, paymentRef: "MMB-S1", marketRowId: home.marketId, address: customer, budgetUsd: 6 });
  const again = await placePotPick({ businessId, paymentRef: "MMB-S1", marketRowId: home.marketId, address: customer, budgetUsd: 6 });
  const p2 = await placePotPick({ businessId, paymentRef: "MMB-S2", marketRowId: btc.marketId, address: customer, budgetUsd: 2 });
  log("picks: spent", Number(p1.stakeRaw) / 1e6, "(asked 6, limit 3), wins", Number(p1.sharesRaw) / 1e6, "| again same row:", again.id === p1.id, "| btc wins", Number(p2.sharesRaw) / 1e6);
  try {
    await as({ action: "withdraw", amountUsd: 50 });
    throw new Error("GUARD BROKEN: withdrew more than free");
  } catch (e: any) {
    if (e.message.startsWith("GUARD")) throw e;
    log("refused as it should:", e.message);
  }

  const wait = new Date(endsAt).getTime() - Date.now() + 8000;
  log("waiting", Math.round(wait / 1000), "s");
  await new Promise((r) => setTimeout(r, wait));
  await as({ action: "settle", marketId: home.marketId, yes: true });
  const away = v.events.find((e: any) => e.title === "Friday match")!.legs.find((l: any) => l.label === "Away win")!;
  await as({ action: "settle", marketId: away.marketId, yes: false });
  log("owner settled the match");
  await runPots(); // Pyth settles BTC, winners are paid
  await runPots();
  v = await potView(businessId, ownerAddr);
  log("after:", JSON.stringify(v.pot), "| customer has", await testBalance(customer));
  for (const p of v.predictions) log("pick:", p.paymentRef, p.pick, p.status, "paid", p.paid);
  const free = v.pot!.free;
  await as({ action: "withdraw", amountUsd: Math.floor(free * 100) / 100 });
  log("owner took back", free, "| wallet now", await testBalance(ownerAddr));

  await prisma.ifPosition.deleteMany({ where: { businessRef: { startsWith: `${businessId}:` } } });
  await prisma.ifMarket.deleteMany({ where: { eventKey: { startsWith: `biz:${businessId}:` } } });
  log("ALL PASSED");
  process.exit(0);
})().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
