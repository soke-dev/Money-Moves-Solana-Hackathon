/**
 * pm-AMM markets: public bets, Shield and checkout predictions.
 *
 * Every market is created, seeded and settled by our devnet operator. People
 * buy shares with their own wallets (they sign; we pay the fee), can sell them
 * back any time (cash out), and collect $1 a winning share after it settles.
 */
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
// The SDK's math lives on a subpath export this tsconfig can't resolve types for; Node loads it fine.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math") as {
  i80f48ToNumber: (raw: unknown) => number;
  priceFromReserves: (x: number, y: number, lEff: number) => number;
  estimateSwapOutput: (x: number, y: number, lEff: number, amountIn: number, side: "yes" | "no") => { output: number };
};
import { prisma } from "../prisma";
import { PM_AMM_PROGRAM_ID, TEST_USDC_MINT, fromRaw, ifConnection, ifOperator } from "./config";
import { prepareForUser } from "./tx";

const PROTOCOL_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
const FEE = 0.02;

let opClient: PmAmmClient | null = null;
/** The operator's signing client (creates, seeds, settles). */
export function operatorClient(): PmAmmClient {
  if (!opClient) {
    const provider = new AnchorProvider(ifConnection(), new Wallet(ifOperator()), { commitment: "confirmed" });
    opClient = PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, TEST_USDC_MINT);
  }
  return opClient;
}

type MarketAcc = NonNullable<Awaited<ReturnType<PmAmmClient["fetchMarket"]>>>;

/** Current YES price with reserves rescaled to now (the SDK's recipe). */
export function marketNow(m: MarketAcc) {
  const now = Math.floor(Date.now() / 1000);
  const end = m.endTs.toNumber();
  const lz = i80f48ToNumber(m.lZero);
  const lEff = lz * Math.sqrt(Math.max(end - now, 1));
  const lLast = lz * Math.sqrt(Math.max(end - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, yes: priceFromReserves(x, y, lEff) };
}

export async function fetchMarket(pda: string): Promise<MarketAcc> {
  const m = await operatorClient().fetchMarket(new PublicKey(pda));
  if (!m) throw new Error("That market isn't available.");
  return m;
}

/** Odds for a side, and what a stake would win (2% fee included). */
export async function quoteBuy(pda: string, side: "yes" | "no", stakeUsd: number) {
  const m = await fetchMarket(pda);
  const s = marketNow(m);
  const { output } = estimateSwapOutput(s.x, s.y, s.lEff, stakeUsd * 1e6 * (1 - FEE), side);
  const price = side === "yes" ? s.yes : 1 - s.yes;
  return { price, shares: output / 1e6, winsUsd: output / 1e6 };
}

/** What `shares` of a side would sell for right now (approximate, fee included). */
export async function quoteSell(pda: string, side: "yes" | "no", shares: number) {
  const m = await fetchMarket(pda);
  const s = marketNow(m);
  const price = side === "yes" ? s.yes : 1 - s.yes;
  return { price, usd: shares * price * (1 - FEE) };
}

/** Token accounts the person needs for a market; our operator pays for them. */
function ataIxs(owner: PublicKey, market: PublicKey, creator: PublicKey): TransactionInstruction[] {
  const op = ifOperator().publicKey;
  const c = operatorClient();
  const mints = [c.yesMint(market), c.noMint(market), TEST_USDC_MINT];
  const ixs = mints.map((mint) =>
    createAssociatedTokenAccountIdempotentInstruction(op, getAssociatedTokenAddressSync(mint, owner, true), owner, mint),
  );
  for (const o of [PROTOCOL_DAO, creator]) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(op, getAssociatedTokenAddressSync(TEST_USDC_MINT, o, true), o, TEST_USDC_MINT));
  }
  return ixs;
}

export async function tokenBalanceRaw(mint: PublicKey, owner: PublicKey): Promise<bigint> {
  try {
    const r = await ifConnection().getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner, true));
    return BigInt(r.value.amount);
  } catch {
    return 0n;
  }
}

/** A swap the person signs: buy a side, sell shares back (cash out), or claim. */
export async function prepareSwap(a: {
  userId: string;
  owner: string;
  marketPda: string;
  direction: "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";
  amountRaw: bigint;
  minOutRaw?: bigint;
  after?: (sig: string) => Promise<unknown>;
}) {
  const c = operatorClient();
  const market = new PublicKey(a.marketPda);
  const owner = new PublicKey(a.owner);
  const m = await fetchMarket(a.marketPda);
  const ix = await c.ix.swap({
    signer: owner,
    market,
    direction: a.direction,
    amountIn: a.amountRaw,
    minOutput: a.minOutRaw ?? 0n,
    creatorAuthority: m.authority,
    collateralMint: TEST_USDC_MINT,
  } as any);
  return prepareForUser(a.userId, a.owner, [...ataIxs(owner, market, m.authority), ix], a.after);
}

export async function prepareClaimWinnings(a: { userId: string; owner: string; marketPda: string; after?: (sig: string) => Promise<unknown> }) {
  const c = operatorClient();
  const market = new PublicKey(a.marketPda);
  const owner = new PublicKey(a.owner);
  const m = await fetchMarket(a.marketPda);
  const ix = await c.ix.claimWinnings({ signer: owner, market, collateralMint: TEST_USDC_MINT } as any);
  return prepareForUser(a.userId, a.owner, [...ataIxs(owner, market, m.authority), ix], a.after);
}

/** Operator: opens a market with liquidity and records it. */
export async function openMarket(a: {
  eventKey: string;
  eventTitle: string;
  category: "SPORT" | "CRYPTO" | "PEG";
  label: string;
  endsAt: Date;
  source: string;
  initialPriceBps?: number;
  seedUsd?: number;
  pythFeed?: string;
  threshold?: number;
}) {
  const durationSecs = Math.max(330, Math.floor((a.endsAt.getTime() - Date.now()) / 1000));
  const seedUsd = a.seedUsd ?? 200;
  const name = `${a.eventTitle}: ${a.label}`.slice(0, 64);
  const r = await operatorClient().send.createMarket({ name, durationSecs, initialPriceBps: a.initialPriceBps ?? 5000, depositUsdc: seedUsd });
  return prisma.ifMarket.create({
    data: {
      eventKey: a.eventKey,
      eventTitle: a.eventTitle,
      category: a.category,
      label: a.label,
      marketPda: r.marketPda,
      marketId: String(r.marketId),
      endsAt: new Date(Date.now() + durationSecs * 1000),
      source: a.source,
      pythFeed: a.pythFeed,
      threshold: a.threshold,
      seedRaw: BigInt(Math.round(seedUsd * 1e6)),
    },
  });
}

/** Operator: settles a market after it ends. */
export async function resolveMarket(marketRowId: string, side: "yes" | "no") {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: marketRowId } });
  if (row.status === "RESOLVED") return row;
  if (row.endsAt.getTime() > Date.now()) throw new Error("This market hasn't ended yet.");
  const c = operatorClient();
  const pda = new PublicKey(row.marketPda);
  // Our seed liquidity has to come out before the market is resolved (it
  // refuses withdrawals after); what's left over is claimed after.
  try {
    const lp = await c.fetchLpPosition(pda, ifOperator().publicKey);
    if (lp && lp.shares && !lp.shares.isZero()) await c.send.withdrawLiquidity(pda, lp.shares);
  } catch (e: any) {
    console.warn("[MOVES-IF] seed withdraw before resolve:", e?.message);
  }
  await c.send.resolveMarket(pda, side);
  const updated = await prisma.ifMarket.update({ where: { id: row.id }, data: { status: "RESOLVED", winningSide: side, resolvedAt: new Date() } });
  // Mark every position won or lost; collecting is done by each holder.
  await prisma.ifPosition.updateMany({ where: { marketId: row.id, status: "OPEN", side }, data: { status: "WON" } });
  await prisma.ifPosition.updateMany({ where: { marketId: row.id, status: "OPEN", NOT: { side } }, data: { status: "LOST" } });
  for (const step of [() => c.send.claimLpResiduals(pda), () => c.send.claimWinnings(pda)]) {
    await step().catch((e: any) => console.warn("[MOVES-IF] operator claim after resolve:", e?.message?.split("\n")[0]));
  }
  // Checkout predictions are held by the operator: winners are paid now.
  const { payWinningPredictions } = await import("./predictions");
  await payWinningPredictions(row.id);
  return updated;
}

export function eventView(rows: Awaited<ReturnType<typeof prisma.ifMarket.findMany>>, prices: Record<string, number>) {
  const byEvent = new Map<string, { eventKey: string; title: string; category: string; endsAt: Date; source: string; status: string; legs: any[] }>();
  for (const r of rows) {
    const e = byEvent.get(r.eventKey) ?? { eventKey: r.eventKey, title: r.eventTitle, category: r.category, endsAt: r.endsAt, source: r.source, status: r.status, legs: [] };
    e.legs.push({ marketId: r.id, label: r.label, yes: prices[r.id] ?? null, winningSide: r.winningSide, status: r.status });
    byEvent.set(r.eventKey, e);
  }
  return [...byEvent.values()];
}

export const usd = fromRaw;
