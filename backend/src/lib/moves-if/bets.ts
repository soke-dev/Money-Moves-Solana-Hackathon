/**
 * Bets between two people.
 *
 * PUBLIC (football, crypto prices): each side buys shares in one of our pm-AMM
 * markets at today's odds. Either can cash out any time; the market settles
 * from the official result (or Pyth) and winners collect $1 a share.
 *
 * PERSONAL ("logo by Friday"): both stakes go into a pm-AMM bet vault. Our
 * operator is its resolver and only acts on taps: both say the same winner, or
 * the referee both chose decides. No decision at all: the vault refunds both.
 */
import { announceBet } from "./notify";
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../prisma";
import { TEST_USDC_MINT, fromRaw, ifOperator, toRaw } from "./config";
import { operatorClient, prepareSwap, prepareClaimWinnings, tokenBalanceRaw } from "./markets";
import { personByUsername, solAddress } from "./people";
import { prepareForUser } from "./tx";

const opAta = (owner: PublicKey) =>
  createAssociatedTokenAccountIdempotentInstruction(ifOperator().publicKey, getAssociatedTokenAddressSync(TEST_USDC_MINT, owner), owner, TEST_USDC_MINT);

// ── public bets ────────────────────────────────────────────────────────────

/** The creator backs YES in a market leg; the opponent will take NO. */
export async function createPublicBet(userId: string, a: { marketRowId: string; opponent: string; stakeUsd: number }) {
  const market = await prisma.ifMarket.findUniqueOrThrow({ where: { id: a.marketRowId } });
  if (market.category === "BUSINESS") throw new Error("That market isn't available.");
  if (market.status !== "OPEN" || market.endsAt.getTime() < Date.now() + 60_000) throw new Error("That market has closed.");
  const opp = await personByUsername(a.opponent);
  if (opp.id === userId) throw new Error("Pick someone else to bet against.");
  const owner = await solAddress(userId);
  const stakeRaw = toRaw(a.stakeUsd);
  const bet = await prisma.ifBet.create({
    data: { kind: "PUBLIC", creatorId: userId, opponentId: opp.id, condition: `${market.eventTitle}: ${market.label}`, marketId: market.id, stakeRaw, deadline: market.endsAt, status: "PENDING" },
  });
  const prep = await buyShares({ userId, owner, marketRow: market, side: "yes", stakeRaw, betId: bet.id, kind: "BET", onDone: async () => {
      await prisma.ifBet.update({ where: { id: bet.id }, data: { status: "INVITED" } });
      void announceBet(bet.id, "invited");
    } });
  return { betId: bet.id, ...prep };
}

export async function joinPublicBet(userId: string, betId: string) {
  const bet = await prisma.ifBet.findUniqueOrThrow({ where: { id: betId } });
  if (bet.kind !== "PUBLIC" || bet.opponentId !== userId || bet.status !== "INVITED") throw new Error("This bet isn't open to you.");
  const market = await prisma.ifMarket.findUniqueOrThrow({ where: { id: bet.marketId! } });
  const owner = await solAddress(userId);
  return buyShares({ userId, owner, marketRow: market, side: "no", stakeRaw: bet.stakeRaw, betId, kind: "BET", onDone: async () => {
    await prisma.ifBet.update({ where: { id: betId }, data: { status: "ACTIVE" } });
    void announceBet(betId, "joined");
  } });
}

/** Buys a side; records the shares that actually landed. Shared with Shield. */
export async function buyShares(a: {
  userId: string;
  owner: string;
  marketRow: { id: string; marketPda: string };
  side: "yes" | "no";
  stakeRaw: bigint;
  betId?: string;
  kind: "BET" | "SHIELD" | "PREDICTION";
  onDone?: () => Promise<unknown>;
}) {
  const c = operatorClient();
  const market = new PublicKey(a.marketRow.marketPda);
  const mint = a.side === "yes" ? c.yesMint(market) : c.noMint(market);
  const ownerKey = new PublicKey(a.owner);
  const before = await tokenBalanceRaw(mint, ownerKey);
  return prepareSwap({
    userId: a.userId,
    owner: a.owner,
    marketPda: a.marketRow.marketPda,
    direction: a.side === "yes" ? "usdcToYes" : "usdcToNo",
    amountRaw: a.stakeRaw,
    after: async () => {
      const after = await tokenBalanceRaw(mint, ownerKey);
      await prisma.ifPosition.create({
        data: { userId: a.userId, ownerAddress: a.owner, marketId: a.marketRow.id, betId: a.betId, kind: a.kind, side: a.side, stakeRaw: a.stakeRaw, sharesRaw: after - before },
      });
      if (a.onDone) await a.onDone();
    },
  });
}

/** Sells a position's shares back to the market: cash out. */
export async function prepareCashOut(userId: string, positionId: string) {
  const pos = await prisma.ifPosition.findUniqueOrThrow({ where: { id: positionId } });
  if (pos.userId !== userId || pos.status !== "OPEN") throw new Error("There's nothing to cash out here.");
  const market = await prisma.ifMarket.findUniqueOrThrow({ where: { id: pos.marketId } });
  const owner = new PublicKey(pos.ownerAddress);
  const before = await tokenBalanceRaw(TEST_USDC_MINT, owner);
  return prepareSwap({
    userId,
    owner: pos.ownerAddress,
    marketPda: market.marketPda,
    direction: pos.side === "yes" ? "yesToUsdc" : "noToUsdc",
    amountRaw: pos.sharesRaw,
    after: async () => {
      const got = (await tokenBalanceRaw(TEST_USDC_MINT, owner)) - before;
      await prisma.ifPosition.update({ where: { id: pos.id }, data: { status: "CASHED", cashedRaw: got } });
    },
  });
}

/** Collects $1 a winning share after the market settles. */
export async function prepareCollect(userId: string, positionId: string) {
  const pos = await prisma.ifPosition.findUniqueOrThrow({ where: { id: positionId } });
  if (pos.userId !== userId || pos.status !== "WON") throw new Error("There's nothing to collect here.");
  const market = await prisma.ifMarket.findUniqueOrThrow({ where: { id: pos.marketId } });
  const owner = new PublicKey(pos.ownerAddress);
  const before = await tokenBalanceRaw(TEST_USDC_MINT, owner);
  return prepareClaimWinnings({
    userId,
    owner: pos.ownerAddress,
    marketPda: market.marketPda,
    after: async () => {
      const got = (await tokenBalanceRaw(TEST_USDC_MINT, owner)) - before;
      await prisma.ifPosition.update({ where: { id: pos.id }, data: { status: "COLLECTED", wonRaw: got } });
    },
  });
}

// ── personal bets (bet vault) ──────────────────────────────────────────────

export async function createPersonalBet(
  userId: string,
  a: { opponent: string; referee?: string; condition: string; stakeUsd: number; deadline: Date },
) {
  const opp = await personByUsername(a.opponent);
  if (opp.id === userId) throw new Error("Pick someone else to bet against.");
  const ref = a.referee ? await personByUsername(a.referee) : null;
  if (ref && (ref.id === userId || ref.id === opp.id)) throw new Error("The referee has to be someone else.");
  const owner = await solAddress(userId);
  const secsLeft = Math.floor((a.deadline.getTime() - Date.now()) / 1000);
  if (secsLeft < 15 * 60) throw new Error("Give it at least 15 minutes.");
  // Joining window: up to a day, and always leaving the vault's market 5+ minutes.
  const commitSecs = Math.max(60, Math.min(24 * 3600, secsLeft - 400));
  const marketSecs = Math.max(330, secsLeft - commitSecs);
  const c = operatorClient();
  const vault = await c.send.createBetVault({
    name: a.condition.slice(0, 64),
    commitDurationSecs: commitSecs,
    marketDurationSecs: marketSecs,
    minTotal: fromRaw(toRaw(a.stakeUsd) * 2n),
    resolver: ifOperator().publicKey,
    allowlist: [new PublicKey(owner), new PublicKey(opp.address)],
    voidGraceSecs: 3 * 24 * 3600,
  });
  const bet = await prisma.ifBet.create({
    data: {
      kind: "PERSONAL",
      creatorId: userId,
      opponentId: opp.id,
      refereeId: ref?.id,
      condition: a.condition,
      vaultPda: vault.betVaultPda,
      stakeRaw: toRaw(a.stakeUsd),
      deadline: new Date(Date.now() + (commitSecs + marketSecs) * 1000),
      status: "PENDING",
    },
  });
  const prep = await prepareCommit(userId, owner, bet.vaultPda!, "yes", a.stakeUsd, async () => {
    await prisma.ifBet.update({ where: { id: bet.id }, data: { status: "INVITED" } });
    void announceBet(bet.id, "invited");
  });
  return { betId: bet.id, ...prep };
}

export async function joinPersonalBet(userId: string, betId: string) {
  const bet = await prisma.ifBet.findUniqueOrThrow({ where: { id: betId } });
  if (bet.kind !== "PERSONAL" || bet.opponentId !== userId || bet.status !== "INVITED") throw new Error("This bet isn't open to you.");
  const owner = await solAddress(userId);
  return prepareCommit(userId, owner, bet.vaultPda!, "no", fromRaw(bet.stakeRaw), async () => {
    await prisma.ifBet.update({ where: { id: betId }, data: { status: "ACTIVE" } });
    void announceBet(betId, "joined");
  });
}

async function prepareCommit(userId: string, owner: string, vaultPda: string, side: "yes" | "no", amountUsd: number, after: () => Promise<unknown>) {
  const c = operatorClient();
  const ix = await c.ix.betCommit({ signer: new PublicKey(owner), betVault: new PublicKey(vaultPda), side, amount: toRaw(amountUsd), collateralMint: TEST_USDC_MINT } as any);
  return prepareForUser(userId, owner, [opAta(new PublicKey(owner)), ix], after);
}

/** "I won" / "they won" / the referee's call. Settling happens in the worker. */
export async function tap(userId: string, betId: string, winner: "creator" | "opponent") {
  const bet = await prisma.ifBet.findUniqueOrThrow({ where: { id: betId } });
  if (bet.kind !== "PERSONAL" || bet.status !== "ACTIVE") throw new Error("This bet can't be settled now.");
  const data =
    userId === bet.creatorId ? { creatorTap: winner } : userId === bet.opponentId ? { opponentTap: winner } : userId === bet.refereeId ? { refereeTap: winner } : null;
  if (!data) throw new Error("This isn't your bet.");
  const updated = await prisma.ifBet.update({ where: { id: betId }, data });
  void announceBet(betId, "tapped", userId);
  return updated;
}

/** Both agree, or the referee decided. Null: no decision yet. */
export function decision(bet: { creatorTap: string | null; opponentTap: string | null; refereeTap: string | null }): "creator" | "opponent" | null {
  if (bet.creatorTap && bet.creatorTap === bet.opponentTap) return bet.creatorTap as any;
  if (bet.refereeTap) return bet.refereeTap as any;
  return null;
}

/** The person's share of a settled (or voided) vault, or a 1:1 refund if it never launched. */
export async function prepareVaultClaim(userId: string, betId: string) {
  const bet = await prisma.ifBet.findUniqueOrThrow({ where: { id: betId } });
  if (bet.creatorId !== userId && bet.opponentId !== userId) throw new Error("This isn't your bet.");
  const owner = await solAddress(userId);
  const c = operatorClient();
  const v = await c.fetchBetVault(new PublicKey(bet.vaultPda!));
  if (!v) throw new Error("That bet isn't available.");
  const betVault = new PublicKey(bet.vaultPda!);
  const ix = v.launched
    ? await c.ix.claimBet({ signer: new PublicKey(owner), betVault, collateralMint: TEST_USDC_MINT } as any)
    : await c.ix.refundBet({ signer: new PublicKey(owner), betVault, collateralMint: TEST_USDC_MINT } as any);
  return prepareForUser(userId, owner, [opAta(new PublicKey(owner)), ix]);
}
