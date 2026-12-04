/**
 * "Predict and win it back" for Money Moves Business, on Moves If (Solana
 * devnet, test money). Each business runs its own predictions from its own
 * on-chain pot: the owner tops it up, creates predictions and settles the ones
 * they run, signing with their business wallet. Price predictions settle from
 * Pyth. The chain work lives in the Money Moves app backend; this side keeps
 * the promo settings and each customer's pick, and asks for the pick once paid.
 */
import type { Payment } from "@prisma/client";
import { prisma } from "./prisma";
import { env } from "../config/env";
import { log } from "./log";

export type Promo = { active: boolean; eventKey: string | null; spendBps: number };
export type Pick = { marketId: string; label: string; address: string };
export type IfLeg = { marketId: string; label: string; yes: number | null };
export type IfEvent = { eventKey: string; title: string; category: string; endsAt: string; source: string; legs: IfLeg[]; committed?: number };

/** Set per prediction when it's made: the smallest order it shows for, and the most it may pay out in all. */
export type Limits = { minOrderUsd: number | null; maxPayoutUsd: number | null; removed?: boolean };
const LIMITS = (eventKey: string) => `movesif:limits:${eventKey}`;
export async function saveLimits(eventKey: string, l: Limits, by: string) {
  await prisma.setting.upsert({ where: { key: LIMITS(eventKey) }, create: { key: LIMITS(eventKey), value: l as any, updatedBy: by }, update: { value: l as any, updatedBy: by } });
}
/** Changes some of a prediction's settings, keeping the rest. */
export async function patchLimits(eventKey: string, l: Partial<Limits>, by: string) {
  const cur = (await limitsFor([eventKey]))[eventKey] ?? { minOrderUsd: null, maxPayoutUsd: null };
  await saveLimits(eventKey, { ...cur, ...l }, by);
}
export async function limitsFor(eventKeys: string[]): Promise<Record<string, Limits>> {
  if (!eventKeys.length) return {};
  const rows = await prisma.setting.findMany({ where: { key: { in: eventKeys.map(LIMITS) } } });
  return Object.fromEntries(rows.map((r) => [r.key.slice("movesif:limits:".length), r.value as Limits]));
}
/** What's left under a prediction's payout cap (Infinity with none). */
const headroom = (e: IfEvent, l?: Limits) => (l?.maxPayoutUsd ? l.maxPayoutUsd - (e.committed ?? 0) : Infinity);

const PROMO = (businessId: string) => `movesif:promo:${businessId}`;
const PICK = (paymentId: string) => `movesif:pick:${paymentId}`;
/** On until the business pauses it; with no prediction chosen, its next open one shows. */
const DEFAULT: Promo = { active: true, eventKey: null, spendBps: 1200 };

export function movesIfAllowed(businessId: string): boolean {
  return env.MOVES_IF_BUSINESSES.includes("*") || env.MOVES_IF_BUSINESSES.includes(businessId);
}

export async function app<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  if (!env.BUSINESS_LINK_SECRET) throw new Error("Moves If isn't connected.");
  const res = await fetch(`${env.APP_API_URL}/api/internal/moves-if${path}`, {
    method,
    headers: { "content-type": "application/json", "x-business-link-secret": env.BUSINESS_LINK_SECRET },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || `Moves If ${res.status}`);
  return data;
}

type Events = { events: IfEvent[]; maxPerOrder: number; free: number };
export const ifEvents = (businessId: string) => app<Events>("GET", `/events?businessId=${encodeURIComponent(businessId)}`);

export async function getPromo(businessId: string): Promise<Promo> {
  const row = await prisma.setting.findUnique({ where: { key: PROMO(businessId) } });
  const v = (row?.value as Partial<Promo>) ?? {};
  return { active: v.active ?? DEFAULT.active, eventKey: v.eventKey ?? DEFAULT.eventKey, spendBps: v.spendBps ?? DEFAULT.spendBps };
}
export async function setPromo(businessId: string, p: Partial<Promo>, by: string): Promise<Promo> {
  const next = { ...(await getPromo(businessId)), ...p };
  await prisma.setting.upsert({ where: { key: PROMO(businessId) }, create: { key: PROMO(businessId), value: next as any, updatedBy: by }, update: { value: next as any, updatedBy: by } });
  return next;
}

/** What one order can spend on the customer's pick: the owner's share, within the pot's limit. */
/** The least a pick spends: a small order still gets one. */
const MIN_SPEND = 0.1;
function budgetFor(p: Payment, promo: Promo, ev: Events): number {
  const want = Math.max((p.amountCents / 100) * (promo.spendBps / 10_000), MIN_SPEND);
  return Math.max(0, Math.min(want, ev.maxPerOrder, ev.free));
}

/**
 * What the checkout shows for an order of this size: the business's
 * prediction, each pick's chance and what it would win. Shared by the payment
 * (after "Pay") and the link itself (before any payment exists).
 */
export async function offerFor(businessId: string, orderUsd: number) {
  if (!movesIfAllowed(businessId)) return null;
  const promo = await getPromo(businessId);
  if (!promo.active) return null;
  const all = await ifEvents(businessId);
  const limits = await limitsFor(all.events.map((e) => e.eventKey));
  // Shown only for orders at or above its minimum, and while it has payout left under its cap.
  const fits = (e: IfEvent) => !limits[e.eventKey]?.removed && orderUsd >= (limits[e.eventKey]?.minOrderUsd ?? 0) && headroom(e, limits[e.eventKey]) >= 0.05;
  const ev = (promo.eventKey && all.events.find((e) => e.eventKey === promo.eventKey && fits(e))) || all.events.find(fits);
  if (!ev) return null;
  const left = headroom(ev, limits[ev.eventKey]);
  // Grows with the order, never past the pot's limit per order; small orders still get a small pick.
  const budget = Math.max(0, Math.min(Math.max(orderUsd * (promo.spendBps / 10_000), MIN_SPEND), all.maxPerOrder, all.free));
  if (budget < MIN_SPEND) return null;
  return {
    title: ev.title,
    endsAt: ev.endsAt,
    source: ev.source,
    spendUsd: Math.round(budget * 100) / 100,
    // A YES share pays $1; the pm-AMM keeps 2% of each buy.
    picks: ev.legs.map((l) => ({ marketId: l.marketId, label: l.label, chance: l.yes, winsBack: l.yes ? Math.round(Math.min((budget * 0.98) / l.yes, left) * 100) / 100 : null })),
  };
}

export async function checkoutOffer(p: Payment) {
  if (p.status !== "OPEN") return null;
  const offer = await offerFor(p.businessId, p.amountCents / 100);
  if (!offer) return null;
  const pick = await prisma.setting.findUnique({ where: { key: PICK(p.id) } });
  return { ...offer, chosen: (pick?.value as Pick | undefined) ?? null };
}

/** The offer for a payment link or outlet, before a payment exists. */
export async function offerForSlug(slug: string, orderUsd: number) {
  const link = await prisma.paymentLink.findUnique({ where: { slug }, select: { businessId: true } });
  const owner = link ?? (await prisma.outlet.findUnique({ where: { slug }, select: { businessId: true } }));
  return owner ? offerFor(owner.businessId, orderUsd) : null;
}

export async function savePick(p: Payment, pick: Pick) {
  await prisma.setting.upsert({ where: { key: PICK(p.id) }, create: { key: PICK(p.id), value: pick as any }, update: { value: pick as any } });
}

/** Called once a payment is paid in full: places the customer's pick, if any. */
export async function placePickIfAny(p: Payment): Promise<void> {
  if (p.status !== "PAID" || !movesIfAllowed(p.businessId)) return;
  const row = await prisma.setting.findUnique({ where: { key: PICK(p.id) } });
  const pick = row?.value as Pick | undefined;
  if (!pick) return;
  const promo = await getPromo(p.businessId);
  if (!promo.active) return;
  try {
    const all = await ifEvents(p.businessId);
    const budget = Math.floor(budgetFor(p, promo, all) * 100) / 100;
    if (budget < 0.1) return;
    const ev = all.events.find((e) => e.legs.some((l) => l.marketId === pick.marketId));
    const limits = ev ? await limitsFor([ev.eventKey]) : {};
    if (ev && p.amountCents / 100 < (limits[ev.eventKey]?.minOrderUsd ?? 0)) return;
    const left = ev ? headroom(ev, limits[ev.eventKey]) : Infinity;
    await app("POST", "/predictions", { businessId: p.businessId, paymentRef: p.ref, marketId: pick.marketId, address: pick.address, budgetUsd: budget, ...(Number.isFinite(left) ? { maxWinUsd: Math.max(0, left) } : {}) });
  } catch (e) {
    log.warn("[moves-if] pick not placed", { ref: p.ref, reason: e instanceof Error ? e.message : String(e) });
  }
}
