/**
 * Business predictions ("Predict and win it back"), on the pot program.
 *
 * Each business has its own on-chain pot. The owner, with their own business
 * wallet, tops it up, creates predictions, seeds them, settles the ones they
 * run, and takes money back out. Customers predict at checkout; our operator
 * places the pick from the pot (within the owner's limit per order) and the
 * program pays winners straight to the wallet they gave.
 *
 * Money Moves creates nothing and decides nothing here: price predictions
 * settle from Pyth's on-chain price, every other one by the owner's signature.
 * We pay network fees and rent only. Devnet, test money.
 *
 * Rows: one if_markets row per prediction leg, category BUSINESS, event key
 * "biz:<businessId>:<slug>"; one if_positions row per pick (kind PREDICTION).
 */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import bs58 from "bs58";
import { randomBytes } from "crypto";
import { prisma } from "../prisma";
import { PM_AMM_FAUCET, TEST_USDC_MINT, fromRaw, ifConnection, ifOperator, toRaw } from "./config";
import { fetchMarket, marketNow, eventView, quoteBuy } from "./markets";
import { prepareForUser, sendAsOperator, submitForUser } from "./tx";
import { pythFeedAccount } from "./pyth";
import * as P from "./pot-program";

export const PRICE_FEEDS: Record<string, string> = {
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
};
const AGENT_RENT_PER_MARKET = 30_000_000; // lamports; a market and its liquidity position cost ~0.026 SOL
const DEFAULT_MAX_PER_ORDER = 5;
const keyOf = (businessId: string) => `biz:${businessId}`;
const isMine = (businessId: string, eventKey: string) => eventKey.startsWith(`${keyOf(businessId)}:`);
const businessOf = (eventKey: string) => eventKey.split(":")[1];

async function balanceRaw(account: PublicKey): Promise<bigint> {
  try {
    return BigInt((await ifConnection().getTokenAccountBalance(account)).value.amount);
  } catch {
    return 0n;
  }
}

async function readPot(businessId: string) {
  const a = P.potAccounts(businessId);
  const info = await ifConnection().getAccountInfo(a.pot);
  if (!info) return null;
  return { ...a, ...P.decodePot(info.data), vaultRaw: await balanceRaw(a.vault) };
}

/** Opens the business's pot the first time; the owner is its business wallet. */
async function ensurePot(businessId: string, owner: string) {
  const pot = await readPot(businessId);
  if (pot) {
    if (pot.owner.toBase58() !== owner) throw new Error("This pot belongs to another wallet.");
    return pot;
  }
  await sendAsOperator([P.initPotIx({ operator: ifOperator().publicKey, owner: new PublicKey(owner), businessId, maxPerOrderRaw: toRaw(DEFAULT_MAX_PER_ORDER) })]);
  return (await readPot(businessId))!;
}

// ── what the dashboard shows ────────────────────────────────────────────────

export async function potView(businessId: string, owner: string | null) {
  const pot = await readPot(businessId);
  const rows = await prisma.ifMarket.findMany({ where: { eventKey: { startsWith: `${keyOf(businessId)}:` } }, orderBy: { createdAt: "desc" }, take: 60 });
  const prices: Record<string, number> = {};
  await Promise.all(rows.filter((r) => r.status === "OPEN").map(async (r) => { try { prices[r.id] = marketNow(await fetchMarket(r.marketPda)).yes; } catch {} }));
  const held = await prisma.ifPosition.groupBy({ by: ["marketId"], where: { kind: "PREDICTION", marketId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
  const pickCount = Object.fromEntries(held.map((h) => [h.marketId, h._count._all]));
  const events = eventView(rows, prices).map((e: any) => ({
    ...e,
    settledBy: rows.find((r) => r.eventKey === e.eventKey)?.pythFeed ? "price" : "owner",
    ended: new Date(e.endsAt).getTime() <= Date.now(),
    // Customers who've picked: once there's one, its wording is fixed.
    picks: e.legs.reduce((n: number, l: any) => n + (pickCount[l.marketId] ?? 0), 0),
  }));
  const walletRaw = owner ? await balanceRaw(P.ataOf(TEST_USDC_MINT, new PublicKey(owner))) : 0n;
  return {
    program: P.potProgramId().toBase58(),
    pot: pot
      ? {
          address: pot.pot.toBase58(),
          vault: pot.vault.toBase58(),
          owner: pot.owner.toBase58(),
          balance: fromRaw(pot.vaultRaw),
          owed: fromRaw(pot.reserved),
          free: fromRaw(pot.vaultRaw > pot.reserved ? pot.vaultRaw - pot.reserved : 0n),
          maxPerOrder: fromRaw(pot.maxPerOrder),
          picks: Number(pot.picks),
          spent: fromRaw(pot.spent),
        }
      : null,
    walletBalance: fromRaw(walletRaw),
    events,
    predictions: await businessPredictions(businessId),
  };
}

/**
 * Renames a prediction or its outcomes. Only the wording we show: odds, end
 * and money are on chain and stay as made. Refused once a customer has picked,
 * so nobody's pick changes meaning under them.
 */
export async function editEvent(businessId: string, eventKey: string, a: { title?: string; labels?: { marketId: string; label: string }[] }) {
  if (!eventKey.startsWith(`${keyOf(businessId)}:`)) throw new Error("That prediction isn't yours.");
  const rows = await prisma.ifMarket.findMany({ where: { eventKey }, orderBy: { createdAt: "asc" } });
  if (!rows.length) throw new Error("That prediction wasn't found.");
  if (rows.some((r) => r.status !== "OPEN") || rows[0].endsAt.getTime() <= Date.now()) throw new Error("It has ended, so it can't be changed.");
  const picked = await prisma.ifPosition.count({ where: { kind: "PREDICTION", marketId: { in: rows.map((r) => r.id) } } });
  if (picked) throw new Error("A customer has already picked, so its wording stays as it is.");
  const named = new Map((a.labels ?? []).map((l) => [l.marketId, l.label]));
  if ([...named.keys()].some((id) => !rows.some((r) => r.id === id))) throw new Error("That outcome isn't part of this prediction.");
  await prisma.$transaction(
    rows.map((r) => prisma.ifMarket.update({ where: { id: r.id }, data: { ...(a.title ? { eventTitle: a.title } : {}), ...(named.has(r.id) ? { label: named.get(r.id) } : {}) } })),
  );
}

/** What one order can get from the pot right now. */
export async function potLimits(businessId: string) {
  const pot = await readPot(businessId);
  if (!pot) return { maxPerOrder: 0, free: 0 };
  return { maxPerOrder: fromRaw(pot.maxPerOrder), free: fromRaw(pot.vaultRaw > pot.reserved ? pot.vaultRaw - pot.reserved : 0n) };
}

/** The business's open predictions, for its checkout. */
export async function businessEvents(businessId: string) {
  const rows = await prisma.ifMarket.findMany({
    where: { eventKey: { startsWith: `${keyOf(businessId)}:` }, status: "OPEN", endsAt: { gt: new Date(Date.now() + 5 * 60_000) } },
    orderBy: { endsAt: "asc" },
    take: 40,
  });
  const prices: Record<string, number> = {};
  await Promise.all(rows.map(async (r) => { try { prices[r.id] = marketNow(await fetchMarket(r.marketPda)).yes; } catch {} }));
  // What customers' picks would be paid if they all came in: checked against each prediction's payout cap.
  const held = await prisma.ifPosition.findMany({ where: { kind: "PREDICTION", marketId: { in: rows.map((r) => r.id) } }, select: { marketId: true, sharesRaw: true } });
  return eventView(rows, prices).map((e: any) => {
    const ids = new Set(e.legs.map((l: any) => l.marketId));
    const committed = held.filter((h) => ids.has(h.marketId)).reduce((n, h) => n + h.sharesRaw, 0n);
    return { ...e, committed: fromRaw(committed) };
  });
}

export async function businessPredictions(businessId: string) {
  const rows = await prisma.ifPosition.findMany({ where: { kind: "PREDICTION", businessRef: { startsWith: `${businessId}:` } }, orderBy: { createdAt: "desc" }, take: 200 });
  const markets = await prisma.ifMarket.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.marketId))] } } });
  const byId = Object.fromEntries(markets.map((m) => [m.id, m]));
  return rows.map((r) => ({
    paymentRef: r.businessRef!.split(":").slice(1).join(":"),
    event: byId[r.marketId]?.eventTitle ?? "",
    pick: byId[r.marketId]?.label ?? "",
    spent: fromRaw(r.stakeRaw),
    winsIfRight: fromRaw(r.sharesRaw),
    status: r.status,
    paid: fromRaw(r.wonRaw),
    address: `${r.ownerAddress.slice(0, 4)}…${r.ownerAddress.slice(-4)}`,
    at: r.createdAt,
  }));
}

// ── what the owner signs ─────────────────────────────────────────────────────

export type PotAction =
  | { action: "deposit"; amountUsd: number }
  | { action: "withdraw"; amountUsd: number }
  | { action: "limit"; maxPerOrderUsd: number }
  | { action: "create"; title: string; endsAt: string; seedUsd: number; settle: "owner"; legs: string[]; chances?: number[] }
  | { action: "create"; title: string; endsAt: string; seedUsd: number; settle: "price"; asset: string; line: number; above: boolean; chance?: number }
  | { action: "settle"; marketId: string; yes: boolean };

/**
 * Builds the transactions for one owner action, part-signed by our operator
 * (fee payer). Returns one message per transaction for the owner's wallet to sign.
 */
export async function preparePot(businessId: string, businessName: string, owner: string, a: PotAction): Promise<{ prepIds: string[]; messages: string[]; eventKey?: string }> {
  const ownerKey = new PublicKey(owner);
  const op = ifOperator().publicKey;
  const signer = keyOf(businessId);
  const out: { prepIds: string[]; messages: string[]; eventKey?: string } = { prepIds: [], messages: [] };
  const add = async (ixs: TransactionInstruction[], after?: (sig: string) => Promise<unknown>) => {
    const p = await prepareForUser(signer, owner, ixs, after);
    out.prepIds.push(p.prepId);
    out.messages.push(p.signingMessage);
  };
  const pot = await ensurePot(businessId, owner);
  const free = pot.vaultRaw > pot.reserved ? pot.vaultRaw - pot.reserved : 0n;

  if (a.action === "deposit") {
    const raw = toRaw(a.amountUsd);
    if ((await balanceRaw(P.ataOf(TEST_USDC_MINT, ownerKey))) < raw) throw new Error("Your wallet doesn't have that much test USDC. Get some first.");
    await add([createTransferInstruction(P.ataOf(TEST_USDC_MINT, ownerKey), pot.vault, ownerKey, raw)]);
  } else if (a.action === "withdraw") {
    const raw = toRaw(a.amountUsd);
    if (raw > free) throw new Error(`You can take out up to $${fromRaw(free).toFixed(2)}. The rest is owed to customers or in a prediction.`);
    await add([
      createAssociatedTokenAccountIdempotentInstruction(op, P.ataOf(TEST_USDC_MINT, ownerKey), ownerKey, TEST_USDC_MINT),
      P.withdrawIx({ owner: ownerKey, businessId, amountRaw: raw }),
    ]);
  } else if (a.action === "limit") {
    await add([P.setMaxIx({ owner: ownerKey, businessId, maxPerOrderRaw: toRaw(a.maxPerOrderUsd) })]);
  } else if (a.action === "create") {
    const endsAt = new Date(a.endsAt);
    if (!(endsAt.getTime() > Date.now() + 10 * 60_000)) throw new Error("Pick an end time at least 10 minutes from now.");
    if (endsAt.getTime() > Date.now() + 29.9 * 86400_000) throw new Error("Pick an end time within 30 days.");
    const legs =
      a.settle === "owner"
        ? a.legs.map((label) => ({ label: label.trim(), mode: P.MODE_OWNER, above: true, line: 0, feed: "" })).filter((l) => l.label)
        : [{ label: `${a.asset} ${a.above ? "at or above" : "below"} $${a.line.toLocaleString("en-US")}`, mode: P.MODE_PYTH, above: a.above, line: a.line, feed: PRICE_FEEDS[a.asset] }];
    if (!legs.length || legs.length > 4) throw new Error("Give one to four outcomes.");
    if (legs.some((l) => l.mode === P.MODE_PYTH && !l.feed)) throw new Error("That price isn't available.");
    const seedRaw = toRaw(a.seedUsd);
    if (seedRaw * BigInt(legs.length) > free) throw new Error(`Each outcome needs $${a.seedUsd} from your pot. Top it up first.`);
    const agentLamports = await ifConnection().getBalance(pot.agent);
    const eventKey = `${keyOf(businessId)}:${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}-${Date.now().toString(36)}`;
    out.eventKey = eventKey;
    const source = a.settle === "owner" ? `Settled by ${businessName}` : `Settles from Pyth ${a.asset}/USD`;
    // Even split for outcomes the owner settles; price lines start at even odds.
    // The owner's own starting odds per outcome (1 to 99%); with none, an even split.
    const evenBps = a.settle === "owner" && legs.length > 1 ? Math.round(10_000 / legs.length) : 5000;
    const startBps = (i: number) => {
      const pct = a.settle === "owner" ? a.chances?.[i] : a.chance;
      return pct != null && pct >= 1 && pct <= 99 ? Math.round(pct * 100) : evenBps;
    };
    let topUp = BigInt(AGENT_RENT_PER_MARKET * legs.length) - BigInt(agentLamports) + 5_000_000n;
    const base = BigInt(Date.now()) * 1000n + BigInt(randomBytes(2).readUInt16LE() % 900);
    for (const [i, leg] of legs.entries()) {
      const marketId = base + BigInt(i);
      const m = P.marketAccounts(P.marketPda(marketId), pot.agent);
      const ixs: TransactionInstruction[] = [];
      if (topUp > 0n) {
        ixs.push(SystemProgram.transfer({ fromPubkey: op, toPubkey: pot.agent, lamports: topUp }));
        topUp = 0n;
      }
      ixs.push(
        P.createPredictionIx({
          owner: ownerKey,
          operator: op,
          businessId,
          marketId,
          endTs: Math.floor(endsAt.getTime() / 1000),
          initBps: startBps(i),
          mode: leg.mode,
          above: leg.above,
          thresholdE8: BigInt(Math.round(leg.line * 1e8)),
          feedHex: leg.feed,
          name: leg.label,
        }),
        createAssociatedTokenAccountIdempotentInstruction(op, m.agentYes, pot.agent, m.yesMint),
        createAssociatedTokenAccountIdempotentInstruction(op, m.agentNo, pot.agent, m.noMint),
        P.seedIx({ owner: ownerKey, businessId, market: m.market, amountRaw: seedRaw }),
      );
      await add(ixs, () =>
        prisma.ifMarket.create({
          data: {
            eventKey,
            eventTitle: a.title.trim(),
            category: "BUSINESS",
            label: leg.label,
            marketPda: m.market.toBase58(),
            marketId: marketId.toString(),
            endsAt,
            source,
            pythFeed: leg.feed || null,
            threshold: leg.mode === P.MODE_PYTH ? leg.line : null,
            seedRaw,
          },
        }),
      );
    }
  } else if (a.action === "settle") {
    const row = await prisma.ifMarket.findUnique({ where: { id: a.marketId } });
    if (!row || !isMine(businessId, row.eventKey)) throw new Error("That prediction isn't yours.");
    if (row.status !== "OPEN") throw new Error("That's already settled.");
    if (row.pythFeed) throw new Error("This one settles from the price on its own.");
    if (row.endsAt.getTime() > Date.now()) throw new Error("It hasn't ended yet.");
    await add([P.settleIx({ signer: ownerKey, businessId, market: new PublicKey(row.marketPda), yes: a.yes })], () => markSettled(row.id));
  }
  return out;
}

/** Adds the owner's signatures (base58, as the wallet gives them) and sends, in order. */
export async function submitPot(businessId: string, owner: string, prepIds: string[], signatures: string[]): Promise<string[]> {
  const pub = new PublicKey(owner).toBuffer().toString("hex");
  const sigs: string[] = [];
  for (let i = 0; i < prepIds.length; i++) {
    sigs.push(await submitForUser(keyOf(businessId), prepIds[i], Buffer.from(bs58.decode(signatures[i])).toString("hex"), pub));
  }
  return sigs;
}

/** Test USDC for the owner's wallet, from the pm-AMM devnet faucet (1,000 an hour). */
export async function faucetToOwner(owner: string): Promise<void> {
  new PublicKey(owner);
  const r = await fetch(PM_AMM_FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: owner }), signal: AbortSignal.timeout(30_000) });
  if (r.status === 429) throw new Error("You can get USDC once an hour. Try again later.");
  if (!r.ok) throw new Error("Couldn't get USDC right now. Try again in a minute.");
}

// ── checkout picks ───────────────────────────────────────────────────────────

/** Places a customer's pick from the business's pot. Idempotent per payment. */
export async function placePotPick(a: { businessId: string; paymentRef: string; marketRowId: string; address: string; budgetUsd: number; maxWinUsd?: number }) {
  const ref = `${a.businessId}:${a.paymentRef}`;
  const existing = await prisma.ifPosition.findFirst({ where: { businessRef: ref } });
  if (existing) return existing;
  const customer = new PublicKey(a.address);
  const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: a.marketRowId } });
  if (!isMine(a.businessId, m.eventKey)) throw new Error("That prediction isn't this business's.");
  if (m.status !== "OPEN" || m.endsAt.getTime() < Date.now() + 60_000) throw new Error("That prediction has closed.");
  const pot = await readPot(a.businessId);
  if (!pot) throw new Error("This business hasn't set up its pot.");
  let raw = [toRaw(a.budgetUsd), pot.maxPerOrder, pot.vaultRaw - pot.reserved].reduce((x, y) => (y < x ? y : x));
  if (raw < toRaw(0.1)) throw new Error("The business's pot is empty.");
  if (a.maxWinUsd != null) {
    if (a.maxWinUsd < 0.05) throw new Error("This prediction has paid out all it can.");
    const q = await quoteBuy(m.marketPda, "yes", fromRaw(raw)).catch(() => null);
    if (q && q.winsUsd > a.maxWinUsd) raw = (raw * BigInt(Math.floor(a.maxWinUsd * 1e6))) / BigInt(Math.ceil(q.winsUsd * 1e6));
    if (raw < 10_000n) throw new Error("This prediction has paid out all it can.");
  }
  const market = new PublicKey(m.marketPda);
  await sendAsOperator([P.placePickIx({ operator: ifOperator().publicKey, businessId: a.businessId, market, orderId: a.paymentRef, customer, amountRaw: raw, minOutRaw: 1n })]);
  const pick = P.decodePick((await ifConnection().getAccountInfo(P.pickPda(pot.pot, P.id32(a.paymentRef))))!.data);
  return prisma.ifPosition.create({
    data: { userId: null, ownerAddress: a.address, marketId: m.id, kind: "PREDICTION", side: "yes", stakeRaw: raw, sharesRaw: pick.shares, businessRef: ref },
  });
}

// ── the clock ────────────────────────────────────────────────────────────────

async function markSettled(rowId: string) {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: rowId } });
  const info = await ifConnection().getAccountInfo(P.predPda(new PublicKey(row.marketPda)));
  const pred = info ? P.decodePred(info.data) : null;
  if (!pred?.resolved) return;
  const side = pred.resolved === 1 ? "yes" : "no";
  await prisma.ifMarket.update({ where: { id: row.id }, data: { status: "RESOLVED", winningSide: side, resolvedAt: new Date() } });
  await prisma.ifPosition.updateMany({ where: { marketId: row.id, status: "OPEN", side }, data: { status: "WON" } });
  await prisma.ifPosition.updateMany({ where: { marketId: row.id, status: "OPEN", NOT: { side } }, data: { status: "LOST" } });
}

/** Price predictions settle from Pyth once they end; winning picks are paid by the program. */
export async function runPots() {
  const op = ifOperator().publicKey;
  const due = await prisma.ifMarket.findMany({ where: { category: "BUSINESS", status: "OPEN", pythFeed: { not: null }, endsAt: { lte: new Date() } }, take: 20 });
  for (const m of due) {
    try {
      await sendAsOperator([P.settleIx({ signer: op, businessId: businessOf(m.eventKey), market: new PublicKey(m.marketPda), pythAccount: pythFeedAccount(m.pythFeed!) })]);
      await markSettled(m.id);
      console.log(`[MOVES-IF] ${m.eventTitle} / ${m.label} settled from Pyth`);
    } catch (e: any) {
      console.warn("[MOVES-IF] pot settle", m.id, e?.message?.split("\n")[0]);
    }
  }
  const won = await prisma.ifPosition.findMany({ where: { kind: "PREDICTION", status: "WON" }, take: 40 });
  for (const p of won) {
    try {
      const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: p.marketId } });
      if (m.category !== "BUSINESS") continue;
      const businessId = p.businessRef!.split(":")[0];
      const orderId = p.businessRef!.split(":").slice(1).join(":");
      const customer = new PublicKey(p.ownerAddress);
      await sendAsOperator([
        createAssociatedTokenAccountIdempotentInstruction(op, P.ataOf(TEST_USDC_MINT, customer), customer, TEST_USDC_MINT),
        P.payPickIx({ payer: op, businessId, market: new PublicKey(m.marketPda), orderId, customer }),
      ]);
      await prisma.ifPosition.update({ where: { id: p.id }, data: { status: "COLLECTED", wonRaw: p.sharesRaw } });
    } catch (e: any) {
      console.warn("[MOVES-IF] pot payout", p.id, e?.message?.split("\n")[0]);
    }
  }
  // Losing picks are marked on-chain too, so the pick account tells the whole story.
  const lost = await prisma.ifPosition.findMany({ where: { kind: "PREDICTION", status: "LOST", updatedAt: { gt: new Date(Date.now() - 6 * 3600_000) } }, take: 40 });
  for (const p of lost) {
    try {
      const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: p.marketId } });
      if (m.category !== "BUSINESS") continue;
      const businessId = p.businessRef!.split(":")[0];
      const orderId = p.businessRef!.split(":").slice(1).join(":");
      const pick = await ifConnection().getAccountInfo(P.pickPda(P.potAccounts(businessId).pot, P.id32(orderId)));
      if (pick && P.decodePick(pick.data).status === 0) {
        await sendAsOperator([P.payPickIx({ payer: op, businessId, market: new PublicKey(m.marketPda), orderId, customer: new PublicKey(p.ownerAddress) })]);
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] pot close", p.id, e?.message?.split("\n")[0]);
    }
  }
}
