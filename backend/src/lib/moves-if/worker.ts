/**
 * The Moves If clock, once a minute:
 *  - CRYPTO / PEG markets settle themselves from Pyth after they end;
 *  - personal bet vaults launch after the joining window, settle on the taps,
 *    or are voided (everyone refunded) when nobody decided;
 *  - public bets are marked settled once their market is;
 *  - rewards are collected or refunded on time;
 *  - business price predictions settle from Pyth, and winning picks are paid.
 * SPORT markets wait for the official result, entered in the admin console.
 */
import { PublicKey } from "@solana/web3.js";
import { prisma } from "../prisma";
import { ifReady } from "./config";
import { pythPrice } from "./pyth";
import { openMarket, operatorClient, resolveMarket } from "./markets";
import { decision } from "./bets";
import { sweepRewards } from "./rewards";
import { runPots } from "./pots";
import { runOpenPools } from "./open-pools";
import { announceBet } from "./notify";

async function settleDataMarkets() {
  const due = await prisma.ifMarket.findMany({ where: { status: "OPEN", category: { in: ["CRYPTO", "PEG"] }, endsAt: { lte: new Date() } }, take: 20 });
  for (const m of due) {
    try {
      if (!m.pythFeed || m.threshold == null) continue;
      const price = await pythPrice(m.pythFeed);
      // CRYPTO: YES = at or above the line. PEG: YES = the coin broke below the line.
      const yes = m.category === "PEG" ? price < m.threshold : price >= m.threshold;
      await resolveMarket(m.id, yes ? "yes" : "no");
      console.log(`[MOVES-IF] ${m.eventTitle} / ${m.label} settled ${yes ? "YES" : "NO"} at ${price}`);
    } catch (e: any) {
      console.warn("[MOVES-IF] settle market", m.id, e?.message);
    }
  }
}

async function settlePublicBets() {
  const bets = await prisma.ifBet.findMany({ where: { kind: "PUBLIC", status: { in: ["INVITED", "ACTIVE"] } }, take: 50 });
  for (const b of bets) {
    const m = b.marketId ? await prisma.ifMarket.findUnique({ where: { id: b.marketId } }) : null;
    if (m?.status !== "RESOLVED") continue;
    await prisma.ifBet.update({ where: { id: b.id }, data: { status: "SETTLED", winner: m.winningSide === "yes" ? "creator" : "opponent" } });
    void announceBet(b.id, "settled");
  }
}

async function runVaults() {
  const c = operatorClient();
  const bets = await prisma.ifBet.findMany({ where: { kind: "PERSONAL", status: { in: ["INVITED", "ACTIVE"] } }, take: 50 });
  for (const b of bets) {
    try {
      const pda = new PublicKey(b.vaultPda!);
      const v: any = await c.fetchBetVault(pda);
      if (!v) continue;
      const now = Date.now() / 1000;
      if (!v.launched && now >= v.commitEndTs.toNumber()) {
        if (b.status === "ACTIVE") {
          await c.send.launchBetVault(pda);
        } else {
          // Nobody took it: the creator gets a 1:1 refund from the app.
          await prisma.ifBet.update({ where: { id: b.id }, data: { status: "REFUNDED" } });
          void announceBet(b.id, "settled");
        }
        continue;
      }
      if (v.launched && now >= v.marketEndTs.toNumber()) {
        const won = decision(b);
        if (won) {
          await c.send.resolveBetVault(pda, won === "creator" ? "yes" : "no");
          await c.send.settleBetVault(pda);
          await prisma.ifBet.update({ where: { id: b.id }, data: { status: "SETTLED", winner: won } });
          void announceBet(b.id, "settled");
        } else if (now >= v.marketEndTs.toNumber() + (v.voidGraceSecs?.toNumber?.() ?? 3 * 86400)) {
          await c.send.voidBetVault(pda);
          await prisma.ifBet.update({ where: { id: b.id }, data: { status: "REFUNDED" } });
          void announceBet(b.id, "settled");
        }
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] vault", b.id, e?.message);
    }
  }
}

/**
 * Cover is always open: when no stablecoin cover has more than three days
 * left, the next one opens for 28 days (USDT and USDC, each paying if it
 * trades below $0.97), settled from Pyth like every price market.
 */
const PEG_FEEDS = {
  USDT: "2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b",
  USDC: "eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a",
};
let lastCoverTry = 0;
async function keepCoverOpen() {
  if (Date.now() - lastCoverTry < 10 * 60_000) return;
  lastCoverTry = Date.now();
  const open = await prisma.ifMarket.count({ where: { category: "PEG", status: "OPEN", endsAt: { gt: new Date(Date.now() + 3 * 86400_000) } } });
  if (open > 0) return;
  const { testBalance } = await import("./people");
  const { ifOperator } = await import("./config");
  if ((await testBalance(ifOperator().publicKey.toBase58())) < 250) {
    console.warn("[MOVES-IF] cover: not enough in the operator wallet to open the next cover");
    return;
  }
  const endsAt = new Date(Date.now() + 28 * 86400_000);
  const title = `Stablecoin cover, ${endsAt.toLocaleString("en-US", { month: "long" })}`;
  const eventKey = `peg-${endsAt.toISOString().slice(0, 10)}`;
  for (const [coin, feed] of Object.entries(PEG_FEEDS)) {
    await openMarket({ eventKey, eventTitle: title, category: "PEG", label: `${coin} breaks $0.97`, endsAt, source: "Pyth price feed", initialPriceBps: coin === "USDT" ? 200 : 100, seedUsd: 100, pythFeed: feed, threshold: 0.97 });
  }
  console.log(`[MOVES-IF] opened ${title}`);
}

/** Keeps our devnet wallet stocked with mock USDC from the pm-AMM faucet (1,000 an hour). */
let lastRefill = 0;
async function refillTestMoney() {
  if (Date.now() - lastRefill < 61 * 60_000) return;
  const { testBalance } = await import("./people");
  const { ifOperator, PM_AMM_FAUCET } = await import("./config");
  const op = ifOperator().publicKey.toBase58();
  if ((await testBalance(op)) >= 500) return;
  lastRefill = Date.now();
  const r = await fetch(PM_AMM_FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: op }) });
  console.log(`[MOVES-IF] faucet refill ${r.status}`);
}

let running = false;
export function startMovesIfWorker() {
  if (!ifReady()) return;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await settleDataMarkets();
      await settlePublicBets();
      await runVaults();
      await sweepRewards();
      await keepCoverOpen().catch((e: any) => console.warn("[MOVES-IF] cover", e?.message));
      await runPots().catch((e: any) => console.warn("[MOVES-IF] pots", e?.message));
      await runOpenPools().catch((e: any) => console.warn("[MOVES-IF] open pools", e?.message));
      await refillTestMoney().catch((e: any) => console.warn("[MOVES-IF] refill", e?.message));
    } catch (e: any) {
      console.warn("[MOVES-IF] worker", e?.message);
    } finally {
      running = false;
    }
  }, 60_000);
  console.log("[MOVES-IF] worker started (devnet)");
}
