/**
 * The Moves If clock, once a minute:
 *  - CRYPTO / PEG markets settle themselves from Pyth after they end;
 *  - personal bet vaults launch after the joining window, settle on the taps,
 *    or are voided (everyone refunded) when nobody decided;
 *  - public bets are marked settled once their market is;
 *  - rewards are collected or refunded on time.
 * SPORT markets wait for the official result, entered in the admin console.
 */
import { PublicKey } from "@solana/web3.js";
import { prisma } from "../prisma";
import { ifReady } from "./config";
import { operatorClient, resolveMarket } from "./markets";
import { decision } from "./bets";
import { sweepRewards } from "./rewards";

const HERMES = "https://hermes.pyth.network/v2/updates/price/latest";

/** Latest Pyth price for a feed id, as a number. */
export async function pythPrice(feedId: string): Promise<number> {
  const r = await fetch(`${HERMES}?ids[]=${encodeURIComponent(feedId)}&parsed=true`);
  if (!r.ok) throw new Error(`Pyth ${r.status}`);
  const j: any = await r.json();
  const p = j?.parsed?.[0]?.price;
  if (!p) throw new Error("Pyth gave no price");
  return Number(p.price) * 10 ** Number(p.expo);
}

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
        }
        continue;
      }
      if (v.launched && now >= v.marketEndTs.toNumber()) {
        const won = decision(b);
        if (won) {
          await c.send.resolveBetVault(pda, won === "creator" ? "yes" : "no");
          await c.send.settleBetVault(pda);
          await prisma.ifBet.update({ where: { id: b.id }, data: { status: "SETTLED", winner: won } });
        } else if (now >= v.marketEndTs.toNumber() + (v.voidGraceSecs?.toNumber?.() ?? 3 * 86400)) {
          await c.send.voidBetVault(pda);
          await prisma.ifBet.update({ where: { id: b.id }, data: { status: "REFUNDED" } });
        }
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] vault", b.id, e?.message);
    }
  }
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
    } catch (e: any) {
      console.warn("[MOVES-IF] worker", e?.message);
    } finally {
      running = false;
    }
  }, 60_000);
  console.log("[MOVES-IF] worker started (devnet)");
}
