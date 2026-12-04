/**
 * Moves If for Money Moves Business (devnet, test money), called by the
 * Business API over the signed internal link only. Each business runs its own
 * predictions from its own on-chain pot; the owner signs with their business wallet.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { signedByBusiness } from "./business-links";
import { ifReady } from "../lib/moves-if/config";
import { businessEvents, editEvent, potLimits, faucetToOwner, placePotPick, potView, preparePot, submitPot } from "../lib/moves-if/pots";

const router = Router();
router.use(signedByBusiness);

const fail = (res: Response, e: any, fallback: string) => res.status(400).json({ error: e?.issues?.[0]?.message || e?.message?.split("\n")[0] || fallback });
const address = z.string().min(32).max(44);

/** The business's open predictions, for its checkout. */
router.get("/events", async (req: Request, res: Response) => {
  const businessId = String(req.query.businessId || "");
  if (!ifReady() || !businessId) return res.json({ events: [] });
  const [events, limits] = await Promise.all([businessEvents(businessId), potLimits(businessId)]);
  res.json({ events, ...limits });
});

/** Dashboard: the pot, its predictions and its picks. */
router.get("/pot", async (req: Request, res: Response) => {
  try {
    const businessId = z.string().min(3).parse(req.query.businessId);
    const owner = req.query.owner ? address.parse(req.query.owner) : null;
    res.json(await potView(businessId, owner));
  } catch (e) {
    fail(res, e, "Couldn't load the pot.");
  }
});

const actions = [
  z.object({ action: z.literal("deposit"), amountUsd: z.number().min(1).max(5000) }),
  z.object({ action: z.literal("withdraw"), amountUsd: z.number().min(0.01).max(100_000) }),
  z.object({ action: z.literal("limit"), maxPerOrderUsd: z.number().min(0.5).max(500) }),
  z.object({ action: z.literal("create"), title: z.string().trim().min(3).max(80), endsAt: z.string(), seedUsd: z.number().min(5).max(2000), settle: z.literal("owner"), legs: z.array(z.string().trim().min(1).max(32)).min(1).max(4), chances: z.array(z.number().min(1).max(99)).max(4).optional() }),
  z.object({ action: z.literal("create"), title: z.string().trim().min(3).max(80), endsAt: z.string(), seedUsd: z.number().min(5).max(2000), settle: z.literal("price"), asset: z.enum(["BTC", "SOL"]), line: z.number().positive(), above: z.boolean(), chance: z.number().min(1).max(99).optional() }),
  z.object({ action: z.literal("settle"), marketId: z.string(), yes: z.boolean() }),
] as const;
const action = z.union(actions);

/** Builds what the owner signs. */
router.post("/pot/prepare", async (req: Request, res: Response) => {
  try {
    const b = z.object({ businessId: z.string().min(3), businessName: z.string().min(1).max(80), owner: address, body: z.unknown() }).parse(req.body);
    // Two "create" shapes share a tag: pick by "settle".
    const raw = b.body as any;
    const parsed = raw?.action === "create" ? (raw.settle === "price" ? actions[4] : actions[3]).parse(raw) : action.parse(raw);
    res.json(await preparePot(b.businessId, b.businessName, b.owner, parsed as any));
  } catch (e) {
    fail(res, e, "Couldn't prepare that.");
  }
});

router.post("/pot/submit", async (req: Request, res: Response) => {
  try {
    const b = z.object({ businessId: z.string().min(3), owner: address, prepIds: z.array(z.string()).min(1).max(4), signatures: z.array(z.string()).min(1).max(4) }).parse(req.body);
    if (b.prepIds.length !== b.signatures.length) throw new Error("Sign every step, then try again.");
    res.json({ signatures: await submitPot(b.businessId, b.owner, b.prepIds, b.signatures) });
  } catch (e) {
    fail(res, e, "That didn't go through.");
  }
});

/** Renames a prediction or its outcomes, before anyone picks. */
router.post("/pot/edit", async (req: Request, res: Response) => {
  try {
    const b = z
      .object({
        businessId: z.string().min(3),
        eventKey: z.string().min(3).max(160),
        title: z.string().trim().min(3).max(80).optional(),
        labels: z.array(z.object({ marketId: z.string().min(3), label: z.string().trim().min(1).max(32) })).min(1).max(4).optional(),
      })
      .parse(req.body);
    await editEvent(b.businessId, b.eventKey, b);
    res.json({ ok: true });
  } catch (e) {
    fail(res, e, "Couldn't change that.");
  }
});

router.post("/pot/faucet", async (req: Request, res: Response) => {
  try {
    await faucetToOwner(address.parse(req.body?.owner));
    res.json({ ok: true });
  } catch (e) {
    fail(res, e, "The test USDC tap didn't answer.");
  }
});

/** A customer's pick, once their payment is in. */
router.post("/predictions", async (req: Request, res: Response) => {
  try {
    const b = z.object({ businessId: z.string(), paymentRef: z.string(), marketId: z.string(), address, budgetUsd: z.number().min(0.1).max(500), maxWinUsd: z.number().min(0).optional() }).parse(req.body);
    const p = await placePotPick({ businessId: b.businessId, paymentRef: b.paymentRef, marketRowId: b.marketId, address: b.address, budgetUsd: b.budgetUsd, maxWinUsd: b.maxWinUsd });
    res.json({ ok: true, spent: Number(p.stakeRaw) / 1e6, winsIfRight: Number(p.sharesRaw) / 1e6 });
  } catch (e) {
    fail(res, e, "Couldn't place that prediction.");
  }
});

export default router;
