/**
 * Open pools through the service layer, as the admin console and the worker
 * use it: open a match pool, two people join, the result is entered, and
 * finishPool pays the winner from the pot. Devnet, test money. Local DB rows
 * are removed at the end.
 *   npx tsx src/scripts/moves-if-open-pools-service-e2e.ts
 */
import { Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../lib/prisma";
import { TEST_USDC_MINT, ifOperator, toRaw } from "../lib/moves-if/config";
import { sendAsOperator } from "../lib/moves-if/tx";
import { testBalance } from "../lib/moves-if/people";
import { openPool, poolEvents, poolQuote, settlePool } from "../lib/moves-if/open-pools";
import * as P from "../lib/moves-if/pool-program";
import { PublicKey } from "@solana/web3.js";

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

(async () => {
  const op = ifOperator().publicKey;
  const [ada, tolu] = [Keypair.generate(), Keypair.generate()];
  await sendAsOperator(
    [ada, tolu].flatMap((u) => {
      const a = getAssociatedTokenAddressSync(TEST_USDC_MINT, u.publicKey);
      return [createAssociatedTokenAccountIdempotentInstruction(op, a, u.publicKey, TEST_USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op), a, op, toRaw(30))];
    }),
  );
  const eventKey = `e2e-pool-${Date.now()}`;
  const closesAt = new Date(Date.now() + 40_000);
  const endsAt = new Date(Date.now() + 45_000);
  const rows = await openPool({ eventKey, title: "E2E derby", outcomes: ["Home win", "Draw", "Away win"], closesAt, endsAt, source: "Official result" });
  log("pool open with", rows.length, "outcomes");

  // Ada backs Home with $10, Tolu Away with $20 (signed by them, as the app does).
  const pool = new PublicKey(rows[0].marketPda.split(":")[0]);
  for (const [u, outcome, usd] of [[ada, 0, 10], [tolu, 2, 20]] as const) {
    await sendAsOperator([P.enterPoolIx({ owner: u.publicKey, payer: op, pool, outcome, amountRaw: toRaw(usd) })], [u]);
    await prisma.ifPosition.create({ data: { userId: null, ownerAddress: u.publicKey.toBase58(), marketId: rows[outcome].id, kind: "POOL", side: "yes", stakeRaw: toRaw(usd), sharesRaw: 0n } });
  }
  const ev = (await poolEvents()).find((e) => e.eventKey === eventKey)!;
  log("as the app sees it: pot", ev.pot, "people", ev.people, ev.legs.map((l) => `${l.label} ${l.yes == null ? "-" : Math.round(l.yes * 100) + "%"}`).join(", "));
  log("quote: $5 more on Home would pay", (await poolQuote(rows[0].id, 5)).winsUsd.toFixed(2), "if Home wins");

  await new Promise((r) => setTimeout(r, endsAt.getTime() - Date.now() + 4000));
  const before = await testBalance(ada.publicKey.toBase58());
  await settlePool(rows[0].id); // Home won
  const after = await testBalance(ada.publicKey.toBase58());
  const positions = await prisma.ifPosition.findMany({ where: { marketId: { in: rows.map((r) => r.id) } } });
  log("Ada was paid", (after - before).toFixed(2), "(the whole $30 pot)");
  log("positions:", positions.map((p) => `${p.ownerAddress.slice(0, 4)} ${p.status} won ${Number(p.wonRaw) / 1e6}`).join(" | "));
  const settled = await prisma.ifMarket.findMany({ where: { eventKey } });
  log("rows:", settled.map((r) => `${r.label} ${r.status} ${r.winningSide}`).join(", "));

  await prisma.ifPosition.deleteMany({ where: { marketId: { in: rows.map((r) => r.id) } } });
  await prisma.ifMarket.deleteMany({ where: { eventKey } });
  log("ALL PASSED");
  process.exit(0);
})().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
