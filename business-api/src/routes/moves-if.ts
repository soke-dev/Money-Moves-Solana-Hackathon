/**
 * Dashboard: "Predict and win it back" (Moves If, devnet test money).
 * The business runs its own predictions from its own on-chain pot. Moving the
 * pot's money, creating and settling predictions take the owner's signature
 * with their business wallet; we prepare the transaction and pay its fee.
 */
import { Router } from "express";
import { z } from "zod";
import { requireMember } from "../middleware/auth";
import { HttpError } from "../lib/http";
import { prisma } from "../lib/prisma";
import { app, getPromo, ifEvents, limitsFor, movesIfAllowed, saveLimits, setPromo } from "../lib/moves-if";

const router = Router({ mergeParams: true });

const walletOf = (businessId: string) => prisma.businessWallet.findUnique({ where: { businessId }, select: { solanaAddress: true, ownerUserId: true } });

router.get("/", requireMember(), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) {
    res.json({ allowed: false });
    return;
  }
  const wallet = await walletOf(businessId);
  const owner = wallet?.solanaAddress ?? null;
  const [promo, pot] = await Promise.all([
    getPromo(businessId),
    app<Record<string, unknown>>("GET", `/pot?businessId=${encodeURIComponent(businessId)}${owner ? `&owner=${owner}` : ""}`).catch((e) => ({ error: e instanceof Error ? e.message : "Couldn’t load the pot." })),
  ]);
  // Each prediction's limits, set when it was made.
  const events = Array.isArray((pot as any).events) ? ((pot as any).events as { eventKey: string }[]) : [];
  const limits = await limitsFor(events.map((e) => e.eventKey));
  const withLimits = events.map((e) => ({ ...e, minOrderUsd: limits[e.eventKey]?.minOrderUsd ?? null, maxPayoutUsd: limits[e.eventKey]?.maxPayoutUsd ?? null }));
  res.json({ allowed: true, network: "devnet", isOwner: req.member!.role === "OWNER" && wallet?.ownerUserId === req.auth!.userId, ownerWallet: owner, promo, ...pot, ...(events.length ? { events: withLimits } : {}) });
});

router.put("/promo", requireMember("OWNER", "ADMIN"), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) throw new HttpError(403, "This isn't open to your business yet.");
  const b = z
    .object({
      active: z.boolean(),
      eventKey: z.string().min(3).max(120).nullable(),
      spendBps: z.number().int().min(100).max(5000),
    })
    .parse(req.body);
  if (b.active) {
    if (!b.eventKey) throw new HttpError(400, "Pick one of your predictions first.");
    const { events } = await ifEvents(businessId);
    if (!events.some((e) => e.eventKey === b.eventKey)) throw new HttpError(400, "That prediction has closed. Pick an open one.");
  }
  res.json({ promo: await setPromo(businessId, b, req.auth!.userId) });
});

/** Only the owner, signed in as the person who holds the business wallet. */
async function ownerWallet(businessId: string, userId: string): Promise<string> {
  const w = await walletOf(businessId);
  if (!w?.solanaAddress) throw new HttpError(400, "Create your business wallet first. The pot is held by it.");
  if (w.ownerUserId !== userId) throw new HttpError(403, "Only the owner can move the pot’s money.");
  return w.solanaAddress;
}

router.post("/pot/prepare", requireMember("OWNER"), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) throw new HttpError(403, "This isn't open to your business yet.");
  const owner = await ownerWallet(businessId, req.auth!.userId);
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true } });
  try {
    const out = await app<{ prepIds: string[]; messages: string[]; eventKey?: string }>("POST", "/pot/prepare", { businessId, businessName: business.name, owner, body: req.body });
    // A new prediction's own limits: the smallest order it shows for, the most it pays out.
    if (out.eventKey && req.body?.action === "create") {
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
      await saveLimits(out.eventKey, { minOrderUsd: num(req.body.minOrderUsd), maxPayoutUsd: num(req.body.maxPayoutUsd) }, req.auth!.userId);
    }
    res.json(out);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Couldn’t prepare that.");
  }
});

router.post("/pot/submit", requireMember("OWNER"), async (req, res) => {
  const businessId = req.member!.businessId;
  const owner = await ownerWallet(businessId, req.auth!.userId);
  const b = z.object({ prepIds: z.array(z.string()).min(1).max(4), signatures: z.array(z.string()).min(1).max(4) }).parse(req.body);
  try {
    res.json(await app("POST", "/pot/submit", { businessId, owner, ...b }));
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "That didn’t go through.");
  }
});

router.post("/pot/faucet", requireMember("OWNER"), async (req, res) => {
  const businessId = req.member!.businessId;
  if (!movesIfAllowed(businessId)) throw new HttpError(403, "This isn't open to your business yet.");
  const owner = await ownerWallet(businessId, req.auth!.userId);
  try {
    res.json(await app("POST", "/pot/faucet", { owner }));
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "The test USDC tap didn’t answer.");
  }
});

export default router;
