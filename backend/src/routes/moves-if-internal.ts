/**
 * Moves If for Money Moves Business (devnet, test money), called by the
 * Business API over the signed internal link only.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { signedByBusiness } from "./business-links";
import { eventView, fetchMarket, marketNow } from "../lib/moves-if/markets";
import { businessPredictions, placePrediction } from "../lib/moves-if/predictions";
import { ifReady } from "../lib/moves-if/config";

const router = Router();
router.use(signedByBusiness);

router.get("/events", async (_req: Request, res: Response) => {
  if (!ifReady()) return res.json({ events: [] });
  const rows = await prisma.ifMarket.findMany({ where: { status: "OPEN", category: { in: ["SPORT", "CRYPTO"] }, endsAt: { gt: new Date(Date.now() + 5 * 60_000) } }, orderBy: { endsAt: "asc" }, take: 40 });
  const prices: Record<string, number> = {};
  await Promise.all(rows.map(async (r) => { try { prices[r.id] = marketNow(await fetchMarket(r.marketPda)).yes; } catch {} }));
  res.json({ events: eventView(rows, prices) });
});

router.post("/predictions", async (req: Request, res: Response) => {
  try {
    const b = z.object({ businessId: z.string(), paymentRef: z.string(), marketId: z.string(), address: z.string().min(32).max(44), budgetUsd: z.number().min(0.1).max(500) }).parse(req.body);
    const p = await placePrediction({ businessId: b.businessId, paymentRef: b.paymentRef, marketRowId: b.marketId, address: b.address, budgetUsd: b.budgetUsd });
    res.json({ ok: true, winsIfRight: Number(p.sharesRaw) / 1e6 });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || "Couldn't place that prediction." });
  }
});

router.get("/predictions", async (req: Request, res: Response) => {
  const businessId = String(req.query.businessId || "");
  if (!businessId) return res.status(400).json({ error: "businessId needed" });
  res.json({ predictions: await businessPredictions(businessId) });
});

export default router;
