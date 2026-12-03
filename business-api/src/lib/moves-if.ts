/**
 * "Predict and win it back" for Money Moves Business, on Moves If (Solana
 * devnet, test money). The markets live in the Money Moves app backend; this
 * side keeps each business's promo settings and each customer's pick in the
 * settings table, and asks the app backend to place the pick once paid.
 */
import type { Payment } from "@prisma/client";
import { prisma } from "./prisma";
import { env } from "../config/env";
import { log } from "./log";

export type Promo = { active: boolean; eventKey: string | null; spendBps: number; capUsd: number; spentUsd: number };
export type Pick = { marketId: string; label: string; address: string };
export type IfLeg = { marketId: string; label: string; yes: number | null };
export type IfEvent = { eventKey: string; title: string; category: string; endsAt: string; source: string; legs: IfLeg[] };

const PROMO = (businessId: string) => `movesif:promo:${businessId}`;
const PICK = (paymentId: string) => `movesif:pick:${paymentId}`;
const DEFAULT: Promo = { active: false, eventKey: null, spendBps: 1200, capUsd: 200, spentUsd: 0 };

export function movesIfAllowed(businessId: string): boolean {
  return env.MOVES_IF_BUSINESSES.includes("*") || env.MOVES_IF_BUSINESSES.includes(businessId);
}

async function app<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  if (!env.BUSINESS_LINK_SECRET) throw new Error("Moves If isn't connected.");
  const res = await fetch(`${env.APP_API_URL}/api/internal/moves-if${path}`, {
    method,
    headers: { "content-type": "application/json", "x-business-link-secret": env.BUSINESS_LINK_SECRET },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || `Moves If ${res.status}`);
  return data;
}

export const ifEvents = async () => (await app<{ events: IfEvent[] }>("GET", "/events")).events;
export const ifPredictions = async (businessId: string) => (await app<{ predictions: unknown[] }>("GET", `/predictions?businessId=${encodeURIComponent(businessId)}`)).predictions;

export async function getPromo(businessId: string): Promise<Promo> {
  const row = await prisma.setting.findUnique({ where: { key: PROMO(businessId) } });
  return { ...DEFAULT, ...((row?.value as Partial<Promo>) ?? {}) };
}
export async function setPromo(businessId: string, p: Partial<Promo>, by: string): Promise<Promo> {
  const next = { ...(await getPromo(businessId)), ...p };
  await prisma.setting.upsert({ where: { key: PROMO(businessId) }, create: { key: PROMO(businessId), value: next as any, updatedBy: by }, update: { value: next as any, updatedBy: by } });
  return next;
}

/** What the checkout shows: the event, each pick's odds and what it wins back. */
export async function checkoutOffer(p: Payment) {
  if (!movesIfAllowed(p.businessId) || p.status !== "OPEN") return null;
  const promo = await getPromo(p.businessId);
  if (!promo.active || !promo.eventKey || promo.spentUsd >= promo.capUsd) return null;
  const ev = (await ifEvents()).find((e) => e.eventKey === promo.eventKey);
  if (!ev) return null;
  const budget = budgetFor(p, promo);
  const orderUsd = p.amountCents / 100;
  const pick = await prisma.setting.findUnique({ where: { key: PICK(p.id) } });
  return {
    title: ev.title,
    endsAt: ev.endsAt,
    source: ev.source,
    picks: ev.legs.map((l) => ({ marketId: l.marketId, label: l.label, chance: l.yes, winsBack: l.yes ? Math.min(orderUsd, (budget * 0.98) / l.yes) : null })),
    chosen: (pick?.value as Pick | undefined) ?? null,
  };
}

function budgetFor(p: Payment, promo: Promo): number {
  const want = (p.amountCents / 100) * (promo.spendBps / 10_000);
  return Math.max(0, Math.min(want, promo.capUsd - promo.spentUsd));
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
  const budget = Math.round(budgetFor(p, promo) * 100) / 100;
  if (budget < 0.1) return;
  try {
    await app("POST", "/predictions", { businessId: p.businessId, paymentRef: p.ref, marketId: pick.marketId, address: pick.address, budgetUsd: budget });
    await setPromo(p.businessId, { spentUsd: Math.round((promo.spentUsd + budget) * 100) / 100 }, "system");
  } catch (e) {
    log.warn("[moves-if] pick not placed", { ref: p.ref, reason: e instanceof Error ? e.message : String(e) });
  }
}
