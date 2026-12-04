/**
 * Admin for Moves If (devnet, test money): open events and enter official
 * results for sport markets. Crypto and peg markets settle themselves from Pyth.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAdmin } from "./admin";
import { openMarket, operatorClient, resolveMarket } from "../lib/moves-if/markets";
import { PublicKey } from "@solana/web3.js";
import { ifOperator } from "../lib/moves-if/config";
import { cancelPool, openPool, settlePool } from "../lib/moves-if/open-pools";
import { ifReady } from "../lib/moves-if/config";

const router = Router();
router.use(requireAdmin);

router.get("/", async (_req: Request, res: Response) => {
  const [markets, bets, rewards, positions] = await Promise.all([
    prisma.ifMarket.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.ifBet.count(),
    prisma.ifReward.count(),
    prisma.ifPosition.count(),
  ]);
  res.json({ ready: ifReady(), markets: markets.map((m) => ({ ...m, seedRaw: String(m.seedRaw) })), counts: { bets, rewards, positions } });
});

/** One event = one market per leg ("Arsenal win", "Draw", "Chelsea win"). */
router.post("/events", async (req: Request, res: Response) => {
  try {
    const b = z
      .object({
        eventKey: z.string().min(3).max(60),
        title: z.string().min(3).max(60),
        category: z.enum(["SPORT", "CRYPTO", "PEG"]),
        endsAt: z.coerce.date(),
        source: z.string().min(2).max(80),
        legs: z.array(z.object({ label: z.string().min(1).max(40), initialPriceBps: z.number().int().min(100).max(9900).optional(), threshold: z.number().optional(), pythFeed: z.string().optional() })).min(1).max(6),
        seedUsd: z.number().min(0).max(1000).optional(),
        /** Kick-off: entries close. Matches and prices are open pools now. */
        closesAt: z.coerce.date().optional(),
      })
      .parse(req.body);
    if (b.category !== "PEG") {
      const closesAt = b.closesAt ?? new Date(b.endsAt.getTime() - (b.category === "CRYPTO" ? 10 * 60_000 : 0));
      const endsAt = b.category === "SPORT" && !b.closesAt ? new Date(b.endsAt.getTime() + 2 * 3600_000) : b.endsAt;
      // Starting odds: each outcome's initialPriceBps, made real by a house seed (seedUsd).
      const weights = b.category === "CRYPTO" ? [b.legs[0].initialPriceBps ?? 5000, 10_000 - (b.legs[0].initialPriceBps ?? 5000)] : b.legs.map((l) => l.initialPriceBps ?? 0);
      const seed = b.seedUsd && weights.some((w) => w > 0) ? { usd: b.seedUsd, weights } : undefined;
      const rows =
        b.category === "CRYPTO"
          ? await openPool({ eventKey: b.eventKey, title: b.title, outcomes: [b.legs[0].label, `Below that`], closesAt, endsAt, source: b.source, pythFeed: b.legs[0].pythFeed, threshold: b.legs[0].threshold, seed })
          : await openPool({ eventKey: b.eventKey, title: b.title, outcomes: b.legs.map((l) => l.label), closesAt, endsAt, source: b.source, seed });
      return res.json({ markets: rows.map((m) => ({ id: m.id, label: m.label, marketPda: m.marketPda })) });
    }
    const created = [];
    for (const leg of b.legs) {
      created.push(
        await openMarket({ eventKey: b.eventKey, eventTitle: b.title, category: b.category, label: leg.label, endsAt: b.endsAt, source: b.source, initialPriceBps: leg.initialPriceBps, seedUsd: b.seedUsd && b.seedUsd >= 20 ? b.seedUsd : undefined, pythFeed: leg.pythFeed, threshold: leg.threshold }),
      );
    }
    res.json({ markets: created.map((m) => ({ id: m.id, label: m.label, marketPda: m.marketPda })) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't open that event." });
  }
});

/**
 * Closes a market nobody has money in: hidden from the app at once, and our
 * seed liquidity comes back. A market can't be deleted on chain; it just
 * expires. With anyone's money in it, it stays open and settles at its end.
 */
router.post("/markets/:id/close", async (req: Request, res: Response) => {
  try {
    const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    if (m.status !== "OPEN") throw new Error("That market is already closed or settled.");
    // A pool: called off, and everyone in it gets their stake back.
    if (m.category === "POOL") {
      await cancelPool(m.id);
      return res.json({ ok: true, recovered: 0 });
    }
    if (m.category === "BUSINESS") throw new Error("A business's own prediction is theirs to settle.");
    const [held, bets] = await Promise.all([
      prisma.ifPosition.count({ where: { marketId: m.id, status: { in: ["OPEN", "WON"] } } }),
      prisma.ifBet.count({ where: { marketId: m.id, status: { in: ["PENDING", "INVITED", "ACTIVE"] } } }),
    ]);
    if (held || bets) throw new Error("People have money in this market. It stays open and settles when it ends.");
    let recovered = 0;
    try {
      const c = operatorClient();
      const pda = new PublicKey(m.marketPda);
      const lp = await c.fetchLpPosition(pda, ifOperator().publicKey);
      if (lp && lp.shares && !lp.shares.isZero()) {
        await c.send.withdrawLiquidity(pda, lp.shares);
        recovered = Number(m.seedRaw) / 1e6;
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] close: seed withdraw", m.id, e?.message?.split("\n")[0]);
    }
    await prisma.ifMarket.update({ where: { id: m.id }, data: { status: "CLOSED", resolvedAt: new Date() } });
    res.json({ ok: true, recovered });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't close that market." });
  }
});

/** The official result for a sport leg: YES if this leg happened. */
router.post("/markets/:id/resolve", async (req: Request, res: Response) => {
  try {
    const { side } = z.object({ side: z.enum(["yes", "no"]) }).parse(req.body);
    const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    // A pool: this outcome happened; winners are paid straight away.
    if (row.category === "POOL") {
      await settlePool(row.id);
      return res.json({ ok: true, market: { id: row.id, status: "RESOLVED", winningSide: "yes" } });
    }
    const m = await resolveMarket(String(req.params.id), side);
    res.json({ ok: true, market: { id: m.id, status: m.status, winningSide: m.winningSide } });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't settle that market." });
  }
});

export default router;
