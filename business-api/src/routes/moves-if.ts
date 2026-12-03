/** Dashboard: "Predict and win it back" (Moves If, devnet test money). */
import { Router } from "express";
import { z } from "zod";
import { requireMember } from "../middleware/auth";
import { HttpError } from "../lib/http";
import { getPromo, ifEvents, ifPredictions, movesIfAllowed, setPromo } from "../lib/moves-if";

const router = Router({ mergeParams: true });

router.get("/", requireMember(), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) {
    res.json({ allowed: false });
    return;
  }
  const [promo, events, predictions] = await Promise.all([getPromo(businessId), ifEvents().catch(() => []), ifPredictions(businessId).catch(() => [])]);
  res.json({ allowed: true, network: "devnet", promo, events, predictions });
});

router.put("/promo", requireMember("OWNER", "ADMIN"), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) throw new HttpError(403, "This isn't open to your business yet.");
  const b = z
    .object({
      active: z.boolean(),
      eventKey: z.string().min(3).max(60).nullable(),
      spendBps: z.number().int().min(100).max(5000),
      capUsd: z.number().min(5).max(5000),
    })
    .parse(req.body);
  if (b.active && !b.eventKey) throw new HttpError(400, "Pick a match or event first.");
  res.json({ promo: await setPromo(businessId, b, req.auth!.userId) });
});

export default router;
