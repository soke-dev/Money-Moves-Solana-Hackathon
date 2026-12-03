/**
 * Checkout predictions for Money Moves Business ("Predict and win it back").
 *
 * When a checkout with an active promo is paid, the business's share of the
 * order (test money, on devnet) buys the customer's pick. Our operator holds
 * those shares; when the market settles, winning picks are paid straight to
 * the wallet the customer gave. Nothing to claim.
 */
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../prisma";
import { TEST_USDC_MINT, fromRaw, ifOperator, toRaw } from "./config";
import { operatorClient, tokenBalanceRaw } from "./markets";
import { sendAsOperator } from "./tx";

/** Buys the customer's pick with the business's budget. Idempotent per payment. */
export async function placePrediction(a: { businessId: string; paymentRef: string; marketRowId: string; address: string; budgetUsd: number }) {
  const ref = `${a.businessId}:${a.paymentRef}`;
  const existing = await prisma.ifPosition.findFirst({ where: { businessRef: ref } });
  if (existing) return existing;
  new PublicKey(a.address); // throws on a bad address
  const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: a.marketRowId } });
  if (m.status !== "OPEN" || m.endsAt.getTime() < Date.now() + 60_000) throw new Error("That match has already started.");
  const c = operatorClient();
  const op = ifOperator().publicKey;
  const pda = new PublicKey(m.marketPda);
  const yesMint = c.yesMint(pda);
  const before = await tokenBalanceRaw(yesMint, op);
  await c.send.swap(pda, "usdcToYes", toRaw(a.budgetUsd) as any, 0 as any);
  const shares = (await tokenBalanceRaw(yesMint, op)) - before;
  return prisma.ifPosition.create({
    data: { userId: null, ownerAddress: a.address, marketId: m.id, kind: "PREDICTION", side: "yes", stakeRaw: toRaw(a.budgetUsd), sharesRaw: shares, businessRef: ref },
  });
}

/** After a market settles (and the operator has claimed), pays every winning pick. */
export async function payWinningPredictions(marketRowId: string) {
  const op = ifOperator();
  const won = await prisma.ifPosition.findMany({ where: { marketId: marketRowId, kind: "PREDICTION", status: "WON" } });
  for (const p of won) {
    try {
      const to = new PublicKey(p.ownerAddress);
      const toAta = getAssociatedTokenAddressSync(TEST_USDC_MINT, to, true);
      await sendAsOperator([
        createAssociatedTokenAccountIdempotentInstruction(op.publicKey, toAta, to, TEST_USDC_MINT),
        createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op.publicKey), toAta, op.publicKey, p.sharesRaw),
      ]);
      await prisma.ifPosition.update({ where: { id: p.id }, data: { status: "COLLECTED", wonRaw: p.sharesRaw } });
    } catch (e: any) {
      console.warn("[MOVES-IF] prediction payout", p.id, e?.message);
    }
  }
}

/** A business's picks, for its results page. */
export async function businessPredictions(businessId: string) {
  const rows = await prisma.ifPosition.findMany({ where: { kind: "PREDICTION", businessRef: { startsWith: `${businessId}:` } }, orderBy: { createdAt: "desc" }, take: 200 });
  const markets = await prisma.ifMarket.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.marketId))] } } });
  const byId = Object.fromEntries(markets.map((m) => [m.id, m]));
  return rows.map((r) => ({
    paymentRef: r.businessRef!.split(":").slice(1).join(":"),
    event: byId[r.marketId]?.eventTitle ?? "",
    pick: byId[r.marketId]?.label ?? "",
    spent: fromRaw(r.stakeRaw),
    winsIfRight: fromRaw(r.sharesRaw),
    status: r.status,
    paid: fromRaw(r.wonRaw),
    address: `${r.ownerAddress.slice(0, 4)}…${r.ownerAddress.slice(-4)}`,
    at: r.createdAt,
  }));
}
