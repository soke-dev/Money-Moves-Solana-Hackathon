/**
 * Moves If API (Solana devnet, test money). Shut unless MOVES_IF_USERS lets
 * the person in. Every money step is prepare -> the app signs -> submit.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireActiveSession } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { PublicKey } from "@solana/web3.js";
import { fromRaw, ifConnection } from "../lib/moves-if/config";
import { ifAllowed, solAddress, testBalance, topUp, usernames } from "../lib/moves-if/people";
import { eventView, fetchMarket, marketNow, quoteBuy, quoteSell } from "../lib/moves-if/markets";
import {
  createPersonalBet,
  createPublicBet,
  joinPersonalBet,
  joinPublicBet,
  prepareCashOut,
  prepareCollect,
  prepareVaultClaim,
  tap,
  buyShares,
} from "../lib/moves-if/bets";
import { createReward, prepareRewardAction } from "../lib/moves-if/rewards";
import { submitForUser } from "../lib/moves-if/tx";
import { announceBet } from "../lib/moves-if/notify";
import { poolEvents, poolPositionView, poolQuote, prepareEnterPool } from "../lib/moves-if/open-pools";

const router = Router();
router.use(requireAuth, requireActiveSession);

const fail = (res: Response, e: any) => {
  console.warn("[MOVES-IF] refused:", res.req?.method, res.req?.originalUrl, String(e?.message).split("\n")[0]);
  res.status(400).json({ error: e?.message || "Something went wrong. Please try again." });
};

/** Gate everything below. */
router.use(async (req: Request, res, next) => {
  if (req.path === "/access") return next();
  if (!(await ifAllowed(req.user!.userId))) return res.status(403).json({ error: "Moves If isn't open to you yet." });
  next();
});

router.get("/access", async (req: Request, res) => {
  res.json({ open: await ifAllowed(req.user!.userId), network: "devnet", testMoney: true });
});

/** The person's test money, topped up to $200 on request. */
/** Checks a username as it's typed: someone real, not you, and able to take part. */
router.get("/people/:username", async (req: Request, res) => {
  const name = String(req.params.username || "").replace(/^@/, "").trim();
  if (name.length < 2) return res.status(400).json({ error: "Type their username." });
  const u = await prisma.user.findFirst({ where: { username: { equals: name, mode: "insensitive" } }, select: { id: true, username: true } });
  if (!u?.username) return res.status(404).json({ error: "We couldn’t find that username." });
  if (u.id === req.user!.userId) return res.status(400).json({ error: "That’s you. Pick someone else." });
  if (!(await ifAllowed(u.id))) return res.status(400).json({ error: `@${u.username} can’t use Moves If yet.` });
  try {
    await solAddress(u.id);
  } catch {
    return res.status(400).json({ error: `@${u.username} can’t take part yet. They need to update and open the app once.` });
  }
  res.json({ username: u.username });
});

router.get("/balance", async (req: Request, res) => {
  try {
    const addr = await solAddress(req.user!.userId);
    res.json({ address: addr, usd: await testBalance(addr) });
  } catch (e) {
    fail(res, e);
  }
});
router.post("/balance/top-up", async (req: Request, res) => {
  try {
    res.json({ usd: await topUp(await solAddress(req.user!.userId)) });
  } catch (e) {
    fail(res, e);
  }
});

/** Open events with live odds per leg. */
router.get("/events", async (_req: Request, res) => {
  try {
    const rows = await prisma.ifMarket.findMany({ where: { status: "OPEN", category: "PEG", endsAt: { gt: new Date() } }, orderBy: { endsAt: "asc" }, take: 40 });
    const prices: Record<string, number> = {};
    await Promise.all(
      rows.map(async (r) => {
        try {
          prices[r.id] = marketNow(await fetchMarket(r.marketPda)).yes;
        } catch {}
      }),
    );
    res.json({ events: [...(await poolEvents()), ...eventView(rows, prices)] });
  } catch (e) {
    fail(res, e);
  }
});

router.get("/quote", async (req: Request, res) => {
  try {
    const q = z.object({ marketId: z.string(), side: z.enum(["yes", "no"]), stake: z.coerce.number().positive() }).parse(req.query);
    const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: q.marketId } });
    if (m.category === "POOL") {
      const p = await poolQuote(m.id, q.stake);
      return res.json({ price: p.share, shares: 0, winsUsd: p.winsUsd, pot: p.pot });
    }
    res.json(await quoteBuy(m.marketPda, q.side, q.stake));
  } catch (e) {
    fail(res, e);
  }
});

// ── bets ──
router.post("/bets", async (req: Request, res) => {
  try {
    const b = z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("PUBLIC"), marketId: z.string(), opponent: z.string().min(1), stake: z.number().min(1).max(500) }),
        z.object({
          kind: z.literal("PERSONAL"),
          opponent: z.string().min(1),
          referee: z.string().optional(),
          condition: z.string().min(3).max(140),
          stake: z.number().min(1).max(500),
          deadline: z.coerce.date(),
        }),
      ])
      .parse(req.body);
    if (b.kind === "PUBLIC") return res.json(await createPublicBet(req.user!.userId, { marketRowId: b.marketId, opponent: b.opponent, stakeUsd: b.stake }));
    res.json(await createPersonalBet(req.user!.userId, { opponent: b.opponent, referee: b.referee, condition: b.condition, stakeUsd: b.stake, deadline: b.deadline }));
  } catch (e) {
    fail(res, e);
  }
});

router.post("/bets/:id/join", async (req: Request, res) => {
  try {
    const bet = await prisma.ifBet.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    res.json(bet.kind === "PUBLIC" ? await joinPublicBet(req.user!.userId, bet.id) : await joinPersonalBet(req.user!.userId, bet.id));
  } catch (e) {
    fail(res, e);
  }
});
/** Back a call: put money on an outcome in an open pool. */
router.post("/pools/:id/enter", async (req: Request, res) => {
  try {
    const { amount } = z.object({ amount: z.number().min(1).max(10_000) }).parse(req.body);
    res.json(await prepareEnterPool(req.user!.userId, String(req.params.id), amount));
  } catch (e) {
    fail(res, e);
  }
});

router.post("/bets/:id/decline", async (req: Request, res) => {
  const bet = await prisma.ifBet.findUnique({ where: { id: String(req.params.id) } });
  if (!bet || bet.opponentId !== req.user!.userId || bet.status !== "INVITED") return res.status(400).json({ error: "This bet isn't open to you." });
  await prisma.ifBet.update({ where: { id: bet.id }, data: { status: "DECLINED" } });
  void announceBet(bet.id, "declined");
  res.json({ ok: true });
});
router.post("/bets/:id/tap", async (req: Request, res) => {
  try {
    const { winner } = z.object({ winner: z.enum(["creator", "opponent"]) }).parse(req.body);
    await tap(req.user!.userId, String(req.params.id), winner);
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});
router.post("/bets/:id/claim", async (req: Request, res) => {
  try {
    res.json(await prepareVaultClaim(req.user!.userId, String(req.params.id)));
  } catch (e) {
    fail(res, e);
  }
});

// ── positions: cash out, collect ──
router.post("/positions/:id/cash-out", async (req: Request, res) => {
  try {
    res.json(await prepareCashOut(req.user!.userId, String(req.params.id)));
  } catch (e) {
    fail(res, e);
  }
});
router.post("/positions/:id/collect", async (req: Request, res) => {
  try {
    res.json(await prepareCollect(req.user!.userId, String(req.params.id)));
  } catch (e) {
    fail(res, e);
  }
});

// ── shield: buy YES on a peg market ──
router.post("/shield", async (req: Request, res) => {
  try {
    const b = z.object({ marketId: z.string(), premium: z.number().min(0.5).max(200) }).parse(req.body);
    const m = await prisma.ifMarket.findUniqueOrThrow({ where: { id: b.marketId } });
    if (m.category !== "PEG" || m.status !== "OPEN") throw new Error("That cover isn't available.");
    const owner = await solAddress(req.user!.userId);
    res.json(await buyShares({ userId: req.user!.userId, owner, marketRow: m, side: "yes", stakeRaw: BigInt(Math.round(b.premium * 1e6)), kind: "SHIELD" }));
  } catch (e) {
    fail(res, e);
  }
});

// ── rewards ──
router.post("/rewards", async (req: Request, res) => {
  try {
    const b = z
      .object({ recipient: z.string().min(1), referee: z.string().optional(), condition: z.string().min(3).max(140), amount: z.number().min(1).max(500), deadline: z.coerce.date() })
      .parse(req.body);
    res.json(await createReward(req.user!.userId, { recipient: b.recipient, referee: b.referee, condition: b.condition, amountUsd: b.amount, deadline: b.deadline }));
  } catch (e) {
    fail(res, e);
  }
});
router.post("/rewards/:id/:action", async (req: Request, res) => {
  try {
    const action = z.enum(["release", "claim", "dispute", "rule"]).parse(req.params.action);
    const toRecipient = req.body?.toRecipient === true;
    res.json(await prepareRewardAction(req.user!.userId, String(req.params.id), action, toRecipient));
  } catch (e) {
    fail(res, e);
  }
});

/** Every prepared step comes back here with the person's signature. */
router.post("/submit", async (req: Request, res) => {
  try {
    const b = z.object({ prepId: z.string(), signature: z.string(), publicKey: z.string() }).parse(req.body);
    res.json({ signature: await submitForUser(req.user!.userId, b.prepId, b.signature, b.publicKey) });
  } catch (e) {
    fail(res, e);
  }
});

/**
 * An account's recent history on chain, newest first, each marked when the
 * person signed it: the detail screen shows their own transaction under
 * "Locked" and links the account the money sits in.
 */
router.get("/onchain/:address", async (req: Request, res) => {
  try {
    const address = new PublicKey(String(req.params.address));
    const mine = await solAddress(req.user!.userId).catch(() => null);
    const conn = ifConnection();
    const list = await conn.getSignaturesForAddress(address, { limit: 20 });
    const parsed = await conn.getParsedTransactions(
      list.map((x) => x.signature),
      { maxSupportedTransactionVersion: 0 },
    );
    res.json({
      address: address.toBase58(),
      txs: list.map((x, i) => ({
        sig: x.signature,
        at: x.blockTime ? new Date(x.blockTime * 1000).toISOString() : null,
        ok: !x.err,
        mine: !!mine && !!parsed[i]?.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === mine),
      })),
    });
  } catch (e) {
    fail(res, e);
  }
});

/** Everything the person is part of: bets, positions, rewards. */
router.get("/mine", async (req: Request, res) => {
  try {
    const uid = req.user!.userId;
    const [bets, positions, rewards] = await Promise.all([
      prisma.ifBet.findMany({ where: { OR: [{ creatorId: uid }, { opponentId: uid }, { refereeId: uid }], NOT: { status: "PENDING" } }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.ifPosition.findMany({ where: { userId: uid }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.ifReward.findMany({ where: { OR: [{ senderId: uid }, { recipientId: uid }, { refereeId: uid }], NOT: { status: "PENDING" } }, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    const names = await usernames([...bets.flatMap((b) => [b.creatorId, b.opponentId, b.refereeId]), ...rewards.flatMap((r) => [r.senderId, r.recipientId, r.refereeId])]);
    const marketIds = [...new Set(positions.map((p) => p.marketId).concat(bets.map((b) => b.marketId!).filter(Boolean)))];
    const markets = await prisma.ifMarket.findMany({ where: { id: { in: marketIds } } });
    const mById = Object.fromEntries(markets.map((m) => [m.id, m]));
    const posView = await Promise.all(
      positions.map(async (p) => {
        const m = mById[p.marketId];
        if (p.kind === "POOL") {
          const v = await poolPositionView(p).catch(() => null);
          return {
            id: p.id,
            kind: p.kind,
            betId: null,
            title: v?.title ?? "",
            side: p.side,
            stake: fromRaw(p.stakeRaw),
            shares: 0,
            worth: null,
            ifRight: v?.ifRight ?? 0,
            cashed: 0,
            won: fromRaw(p.wonRaw),
            status: p.status,
            endsAt: v?.endsAt ?? m?.endsAt,
            address: v?.address ?? null,
            pot: v?.pot ?? null,
            topic: v?.topic ?? null,
          };
        }
        let worth: number | null = null;
        if (p.status === "OPEN" && m?.status === "OPEN") {
          try {
            worth = (await quoteSell(m.marketPda, p.side as any, fromRaw(p.sharesRaw))).usd;
          } catch {}
        }
        return {
          id: p.id,
          kind: p.kind,
          betId: p.betId,
          title: m ? `${m.eventTitle}: ${m.label}` : "",
          side: p.side,
          stake: fromRaw(p.stakeRaw),
          shares: fromRaw(p.sharesRaw),
          worth,
          ifRight: fromRaw(p.sharesRaw),
          cashed: fromRaw(p.cashedRaw),
          won: fromRaw(p.wonRaw),
          status: p.status,
          endsAt: m?.endsAt,
          address: m?.marketPda ?? null,
        };
      }),
    );
    res.json({
      bets: bets.map((b) => ({
        id: b.id,
        kind: b.kind,
        condition: b.condition,
        stake: fromRaw(b.stakeRaw),
        deadline: b.deadline,
        status: b.status,
        role: b.creatorId === uid ? "creator" : b.opponentId === uid ? "opponent" : "referee",
        creator: names[b.creatorId],
        opponent: names[b.opponentId],
        referee: b.refereeId ? names[b.refereeId] : null,
        myTap: b.creatorId === uid ? b.creatorTap : b.opponentId === uid ? b.opponentTap : b.refereeTap,
        taps: { creator: b.creatorTap, opponent: b.opponentTap, referee: b.refereeTap },
        winner: b.winner,
        // Where the money sits on chain: the bet's vault, or the market for a public bet.
        address: b.vaultPda ?? (b.marketId ? mById[b.marketId]?.marketPda : null) ?? null,
      })),
      positions: posView,
      rewards: rewards.map((r) => ({
        id: r.id,
        condition: r.condition,
        amount: fromRaw(r.amountRaw),
        deadline: r.deadline,
        status: r.status,
        claimedAt: r.claimedAt,
        disputeSecs: r.disputeSecs,
        role: r.senderId === uid ? "sender" : r.recipientId === uid ? "recipient" : "referee",
        sender: names[r.senderId],
        recipient: names[r.recipientId],
        referee: r.refereeId ? names[r.refereeId] : null,
        address: r.rewardPda,
      })),
    });
  } catch (e) {
    fail(res, e);
  }
});

export default router;
