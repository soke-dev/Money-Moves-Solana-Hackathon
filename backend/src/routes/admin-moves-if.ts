/**
 * Admin for Moves If (devnet, test money): open events and enter official
 * results for sport markets. Crypto and peg markets settle themselves from Pyth.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAdmin } from "./admin";
import { openMarket, resolveMarket } from "../lib/moves-if/markets";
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
        seedUsd: z.number().min(20).max(1000).optional(),
      })
      .parse(req.body);
    const created = [];
    for (const leg of b.legs) {
      created.push(
        await openMarket({ eventKey: b.eventKey, eventTitle: b.title, category: b.category, label: leg.label, endsAt: b.endsAt, source: b.source, initialPriceBps: leg.initialPriceBps, seedUsd: b.seedUsd, pythFeed: leg.pythFeed, threshold: leg.threshold }),
      );
    }
    res.json({ markets: created.map((m) => ({ id: m.id, label: m.label, marketPda: m.marketPda })) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't open that event." });
  }
});

/** The official result for a sport leg: YES if this leg happened. */
router.post("/markets/:id/resolve", async (req: Request, res: Response) => {
  try {
    const { side } = z.object({ side: z.enum(["yes", "no"]) }).parse(req.body);
    const m = await resolveMarket(String(req.params.id), side);
    res.json({ ok: true, market: { id: m.id, status: m.status, winningSide: m.winningSide } });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't settle that market." });
  }
});

export default router;
