/**
 * Back a call as open pools (programs/moves-if-pool): one pot per match or
 * price, anyone joins an outcome until kick-off, winners share the pot by
 * stake, nobody right means everyone's stake back. Paid out automatically.
 *
 * Rows: one if_markets row per outcome, category POOL, all sharing the event
 * key; market_pda is "<pool address>:<outcome>", market_id the pool's id.
 * Each person's stake on an outcome is an if_positions row, kind POOL.
 */
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../prisma";
import { TEST_USDC_MINT, fromRaw, ifConnection, ifOperator, toRaw } from "./config";
import { prepareForUser, sendAsOperator } from "./tx";
import { pythFeedAccount } from "./pyth";
import { solAddress } from "./people";
import { sendPushOnly } from "../push";
import * as P from "./pool-program";

type Row = Awaited<ReturnType<typeof prisma.ifMarket.findFirstOrThrow>>;
const poolOf = (r: { marketPda: string }) => new PublicKey(r.marketPda.split(":")[0]);
const outcomeOf = (r: { marketPda: string }) => Number(r.marketPda.split(":")[1]);

/** What a pool is about, for its logo: a match, BTC, SOL, another price, or anything else. */
const FEED_TOPIC: Record<string, string> = {
  e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43: "btc",
  ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d: "sol",
};
export function topicOf(r: { pythFeed: string | null; eventTitle: string }): string {
  if (r.pythFeed) return FEED_TOPIC[r.pythFeed.replace(/^0x/, "")] ?? "price";
  return /\bvs\.?\b|\bv\b/i.test(r.eventTitle) ? "football" : "event";
}

async function readPool(pda: PublicKey) {
  const info = await ifConnection().getAccountInfo(pda);
  return info ? P.decodePool(info.data) : null;
}

/** Operator: opens a pool. Entries close at `closesAt` (kick-off); it can be decided from `endsAt`. */
export async function openPool(a: {
  eventKey: string;
  title: string;
  outcomes: string[];
  closesAt: Date;
  endsAt: Date;
  source: string;
  pythFeed?: string;
  threshold?: number;
  /** House money that sets the starting odds: `usd` split across outcomes by `weights`. */
  seed?: { usd: number; weights: number[] };
}) {
  if (a.outcomes.length < 2 || a.outcomes.length > 8) throw new Error("Give two to eight outcomes.");
  if (a.pythFeed && a.outcomes.length !== 2) throw new Error("A price pool has two outcomes: at or above, and below.");
  const op = ifOperator().publicKey;
  const id = BigInt(Date.now());
  const pda = P.poolPda(op, id);
  await sendAsOperator([
    P.createPoolIx({
      authority: op,
      payer: op,
      id,
      outcomes: a.outcomes.length,
      closeTs: Math.floor(a.closesAt.getTime() / 1000),
      settleTs: Math.floor(a.endsAt.getTime() / 1000),
      thresholdE8: a.threshold != null ? BigInt(Math.round(a.threshold * 1e8)) : 0n,
      feedHex: a.pythFeed,
    }),
  ]);
  const rows: Row[] = [];
  for (const [i, label] of a.outcomes.entries()) {
    rows.push(
      await prisma.ifMarket.create({
        data: {
          eventKey: a.eventKey,
          eventTitle: a.title,
          category: "POOL",
          label,
          marketPda: `${pda.toBase58()}:${i}`,
          marketId: id.toString(),
          endsAt: a.endsAt,
          source: a.source,
          pythFeed: a.pythFeed ?? null,
          threshold: a.threshold ?? null,
        },
      }),
    );
  }
  // Starting odds: our operator puts the house seed in, split by the weights. It's an
  // entry like anyone's (paid out or refunded the same way), so the pot opens at those shares.
  if (a.seed && a.seed.usd > 0) {
    const total = a.seed.weights.reduce((x, y) => x + Math.max(0, y), 0) || 1;
    const ixs = [];
    for (const [i, w] of a.seed.weights.entries()) {
      const usd = Math.floor((a.seed.usd * Math.max(0, w)) / total * 100) / 100;
      if (i >= rows.length || usd < 0.1) continue;
      ixs.push({ i, usd });
    }
    for (const { i, usd } of ixs) {
      await sendAsOperator([P.enterPoolIx({ owner: op, payer: op, pool: pda, outcome: i, amountRaw: toRaw(usd) })]);
      await prisma.ifPosition.create({ data: { userId: null, ownerAddress: op.toBase58(), marketId: rows[i].id, kind: "POOL", side: "yes", stakeRaw: toRaw(usd), sharesRaw: 0n } });
    }
  }
  return rows;
}

/** Open pools for the app: each outcome's share of the pot, the pot, and when entries close. */
export async function poolEvents() {
  const rows = await prisma.ifMarket.findMany({ where: { category: "POOL", status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 120 });
  const byEvent = new Map<string, Row[]>();
  for (const r of rows) byEvent.set(r.eventKey, [...(byEvent.get(r.eventKey) ?? []), r]);
  const now = Date.now() / 1000;
  const out = [];
  for (const [eventKey, legs] of byEvent) {
    const pool = await readPool(poolOf(legs[0])).catch(() => null);
    if (!pool || pool.status !== P.POOL_OPEN || pool.closeTs <= now) continue;
    const pot = pool.totals.reduce((a, b) => a + b, 0n);
    out.push({
      eventKey,
      title: legs[0].eventTitle,
      category: "POOL" as const,
      topic: topicOf(legs[0]),
      endsAt: legs[0].endsAt,
      closesAt: new Date(pool.closeTs * 1000).toISOString(),
      source: legs[0].source,
      status: "OPEN",
      pot: fromRaw(pot),
      people: pool.entries,
      legs: legs
        .sort((x, y) => outcomeOf(x) - outcomeOf(y))
        .map((l) => {
          const t = pool.totals[outcomeOf(l)] ?? 0n;
          return { marketId: l.id, label: l.label, yes: pot > 0n ? Number(t) / Number(pot) : null, staked: fromRaw(t), winningSide: null, status: "OPEN" };
        }),
    });
  }
  return out.sort((a, b) => new Date(a.closesAt).getTime() - new Date(b.closesAt).getTime());
}

/** What joining with this much would pay if this outcome wins, as the pot stands now. */
export async function poolQuote(rowId: string, usd: number) {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: rowId } });
  const pool = await readPool(poolOf(row));
  if (!pool) throw new Error("That pool isn't available.");
  const add = toRaw(usd);
  const pot = pool.totals.reduce((a, b) => a + b, 0n) + add;
  const mine = (pool.totals[outcomeOf(row)] ?? 0n) + add;
  return { pot: fromRaw(pot), winsUsd: fromRaw((pot * add) / mine), share: Number(mine) / Number(pot) };
}

/** Puts money on an outcome; the person signs. Again on the same outcome adds to it. */
export async function prepareEnterPool(userId: string, rowId: string, amountUsd: number) {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: rowId } });
  if (row.category !== "POOL" || row.status !== "OPEN") throw new Error("That pool isn't open.");
  const pda = poolOf(row);
  const pool = await readPool(pda);
  if (!pool || pool.status !== P.POOL_OPEN || pool.closeTs <= Date.now() / 1000) throw new Error("Entries have closed for this one.");
  if (amountUsd < 1) throw new Error("Put in at least $1.");
  const owner = new PublicKey(await solAddress(userId));
  const op = ifOperator().publicKey;
  const raw = toRaw(amountUsd);
  const ata = getAssociatedTokenAddressSync(TEST_USDC_MINT, owner, true);
  return prepareForUser(
    userId,
    owner.toBase58(),
    [createAssociatedTokenAccountIdempotentInstruction(op, ata, owner, TEST_USDC_MINT), P.enterPoolIx({ owner, payer: op, pool: pda, outcome: outcomeOf(row), amountRaw: raw })],
    async () => {
      const existing = await prisma.ifPosition.findFirst({ where: { userId, marketId: row.id, kind: "POOL" } });
      if (existing) await prisma.ifPosition.update({ where: { id: existing.id }, data: { stakeRaw: existing.stakeRaw + raw } });
      else await prisma.ifPosition.create({ data: { userId, ownerAddress: owner.toBase58(), marketId: row.id, kind: "POOL", side: "yes", stakeRaw: raw, sharesRaw: 0n } });
    },
  );
}

/** Admin: the official result for a match pool (the outcome that happened). */
export async function settlePool(rowId: string) {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: rowId } });
  if (row.category !== "POOL" || row.status !== "OPEN") throw new Error("That pool isn't open.");
  if (row.pythFeed) throw new Error("A price pool settles itself from Pyth.");
  if (row.endsAt.getTime() > Date.now()) throw new Error("It hasn't ended yet.");
  await sendAsOperator([P.settlePoolIx({ signer: ifOperator().publicKey, pool: poolOf(row), winner: outcomeOf(row) })]);
  await finishPool(row.eventKey);
}

/** Admin: calls a pool off; everyone's stake comes back. */
export async function cancelPool(rowId: string) {
  const row = await prisma.ifMarket.findUniqueOrThrow({ where: { id: rowId } });
  if (row.category !== "POOL" || row.status !== "OPEN") throw new Error("That pool isn't open.");
  await sendAsOperator([P.cancelPoolIx({ authority: ifOperator().publicKey, pool: poolOf(row) })]);
  await finishPool(row.eventKey);
}

/** Once decided on chain: record it, pay every entry to its owner, tell them. */
export async function finishPool(eventKey: string) {
  const rows = await prisma.ifMarket.findMany({ where: { eventKey, category: "POOL" } });
  if (!rows.length) return;
  const pda = poolOf(rows[0]);
  const pool = await readPool(pda);
  if (!pool || pool.status === P.POOL_OPEN) return;
  const refund = pool.status === P.POOL_REFUND;
  for (const r of rows) {
    if (r.status === "OPEN") {
      await prisma.ifMarket.update({ where: { id: r.id }, data: { status: refund ? "CLOSED" : "RESOLVED", winningSide: refund ? null : outcomeOf(r) === pool.winner ? "yes" : "no", resolvedAt: new Date() } });
    }
  }
  const op = ifOperator().publicKey;
  const positions = await prisma.ifPosition.findMany({ where: { kind: "POOL", status: "OPEN", marketId: { in: rows.map((r) => r.id) } } });
  for (const p of positions) {
    try {
      const row = rows.find((r) => r.id === p.marketId)!;
      const outcome = outcomeOf(row);
      const owner = new PublicKey(p.ownerAddress);
      const entry = await ifConnection().getAccountInfo(P.entryPda(pda, owner, outcome));
      const pays = P.payoutOf(pool, outcome, p.stakeRaw);
      if (entry) {
        const ata = getAssociatedTokenAddressSync(TEST_USDC_MINT, owner, true);
        await sendAsOperator([
          createAssociatedTokenAccountIdempotentInstruction(op, ata, owner, TEST_USDC_MINT),
          P.claimPoolIx({ caller: op, pool: pda, owner, outcome, rentTo: op }),
        ]);
      }
      const status = refund ? "COLLECTED" : pays > 0n ? "COLLECTED" : "LOST";
      await prisma.ifPosition.update({ where: { id: p.id }, data: { status, wonRaw: pays } });
      if (p.userId) {
        const title = refund ? "Stake back" : pays > 0n ? `You called it: ${fromRaw(pays).toFixed(2)} USDC` : "Not this time";
        const body = refund
          ? `${row.eventTitle}: nobody picked the result, so your ${fromRaw(p.stakeRaw).toFixed(2)} came back.`
          : pays > 0n
            ? `${row.eventTitle}: ${row.label}. Your share of the pot is in your wallet.`
            : `${row.eventTitle}: ${rows.find((r) => outcomeOf(r) === pool.winner)?.label ?? "another outcome"} won.`;
        const link = `/if/detail?kind=position&id=${p.id}`;
        await prisma.notification.create({ data: { userId: p.userId, type: "transaction", title, body } }).catch(() => {});
        await sendPushOnly({ userId: p.userId, type: "transaction", title, body, link }).catch(() => {});
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] pool payout", p.id, e?.message?.split("\n")[0]);
    }
  }
}

/** Worker: price pools settle from Pyth once they end; decided pools are paid out. */
export async function runOpenPools() {
  const due = await prisma.ifMarket.findMany({ where: { category: "POOL", status: "OPEN", endsAt: { lte: new Date() } }, take: 60 });
  const events = [...new Map(due.map((r) => [r.eventKey, r])).values()];
  for (const r of events) {
    try {
      const pool = await readPool(poolOf(r));
      if (pool?.status === P.POOL_OPEN && r.pythFeed) {
        await sendAsOperator([P.settlePoolIx({ signer: ifOperator().publicKey, pool: poolOf(r), pythAccount: pythFeedAccount(r.pythFeed) })]);
      }
      await finishPool(r.eventKey);
    } catch (e: any) {
      console.warn("[MOVES-IF] pool", r.eventKey, e?.message?.split("\n")[0]);
    }
  }
}

/** For "Your calls" and the detail screen: the pool and what this entry pays now or paid. */
export async function poolPositionView(p: { marketId: string; stakeRaw: bigint; wonRaw: bigint; status: string }) {
  const row = await prisma.ifMarket.findUnique({ where: { id: p.marketId } });
  if (!row) return null;
  const pool = await readPool(poolOf(row)).catch(() => null);
  const pot = pool ? pool.totals.reduce((a, b) => a + b, 0n) : 0n;
  const mine = pool ? (pool.totals[outcomeOf(row)] ?? 0n) : 0n;
  const ifRight = p.status === "OPEN" && mine > 0n ? (pot * p.stakeRaw) / mine : p.wonRaw;
  return { title: `${row.eventTitle}: ${row.label}`, pot: fromRaw(pot), ifRight: fromRaw(ifRight), endsAt: row.endsAt, address: poolOf(row).toBase58(), topic: topicOf(row) };
}
