/**
 * Tells the people in a call or reward when something happens that's theirs
 * to know or act on: an in-app notification plus a push to their phones, and
 * tapping the push opens that call or reward. Never throws: a notification
 * that fails must not undo the money step it follows.
 */
import { prisma } from "../prisma";
import { sendPushOnly } from "../push";
import { fromRaw } from "./config";
import { usernames } from "./people";

const usd = (raw: bigint | number) => `$${fromRaw(raw as bigint).toFixed(2)}`;
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function tell(userIds: (string | null | undefined)[], title: string, body: string, link: string) {
  for (const userId of [...new Set(userIds.filter(Boolean) as string[])]) {
    try {
      await prisma.notification.create({ data: { userId, type: "transaction", title, body } });
      await sendPushOnly({ userId, type: "transaction", title, body, link });
    } catch (e: any) {
      console.warn("[MOVES-IF] notify", userId, e?.message);
    }
  }
}

type BetEvent = "invited" | "joined" | "declined" | "tapped" | "settled";

/** A call changed: tell whoever it concerns. `by` is who acted, for taps. */
export async function announceBet(betId: string, event: BetEvent, by?: string) {
  try {
    const b = await prisma.ifBet.findUnique({ where: { id: betId } });
    if (!b) return;
    const n = await usernames([b.creatorId, b.opponentId, b.refereeId]);
    const link = `/if/detail?kind=bet&id=${b.id}`;
    const what = clip(b.condition);
    const stake = usd(b.stakeRaw);
    if (event === "invited") {
      await tell([b.opponentId], `${n[b.creatorId]} called you out`, `${what}. Match ${stake} to take the other side.`, link);
      if (b.refereeId) await tell([b.refereeId], `You’re the referee`, `${n[b.creatorId]} and ${n[b.opponentId]}: ${what}. You only pick the winner if they disagree.`, link);
    } else if (event === "joined") {
      await tell([b.creatorId], `${n[b.opponentId]} took your call`, `${what}. ${stake} each is locked in.`, link);
    } else if (event === "declined") {
      await tell([b.creatorId], `${n[b.opponentId]} passed`, `${what}. Your ${stake} comes back to you.`, link);
    } else if (event === "tapped" && by) {
      const said = (who: string | null) => (who === "creator" ? n[b.creatorId] : n[b.opponentId]);
      const others = [b.creatorId, b.opponentId].filter((id) => id !== by);
      await tell(others, `${n[by]} named a winner`, `${what}: they say ${said(by === b.creatorId ? b.creatorTap : by === b.opponentId ? b.opponentTap : b.refereeTap)} won. Open it to say yours.`, link);
      // The two players disagree: the referee decides.
      if (b.refereeId && b.creatorTap && b.opponentTap && b.creatorTap !== b.opponentTap && !b.refereeTap) {
        await tell([b.refereeId], `Your call, referee`, `${n[b.creatorId]} and ${n[b.opponentId]} disagree on: ${what}.`, link);
      }
    } else if (event === "settled") {
      if (b.status === "REFUNDED") {
        await tell([b.creatorId, b.opponentId], `Stakes back`, `${what}. Nobody was named the winner, so everyone gets their stake back.`, link);
      } else if (b.winner) {
        const winner = b.winner === "creator" ? b.creatorId : b.opponentId;
        const loser = b.winner === "creator" ? b.opponentId : b.creatorId;
        await tell([winner], `You called it`, `${what}. Open it to collect.`, link);
        await tell([loser], `Not this time`, `${what}. ${n[winner]} called it.`, link);
        if (b.refereeId) await tell([b.refereeId], `Settled`, `${what}. ${n[winner]} won.`, link);
      }
    }
  } catch (e: any) {
    console.warn("[MOVES-IF] announce bet", betId, e?.message);
  }
}

type RewardEvent = "locked" | "claimed" | "disputed" | "paid" | "refunded";

/** A reward changed: tell whoever it concerns. */
export async function announceReward(rewardId: string, event: RewardEvent) {
  try {
    const r = await prisma.ifReward.findUnique({ where: { id: rewardId } });
    if (!r) return;
    const n = await usernames([r.senderId, r.recipientId, r.refereeId]);
    const link = `/if/detail?kind=reward&id=${r.id}`;
    const goal = clip(r.condition);
    const amt = usd(r.amountRaw);
    if (event === "locked") {
      await tell([r.recipientId], `${amt} waiting for you`, `${n[r.senderId]} locked it for you if you ${goal.charAt(0).toLowerCase()}${goal.slice(1)}. Tap “I did it” when you have.`, link);
      if (r.refereeId) await tell([r.refereeId], `You’re the referee`, `${n[r.senderId]}’s reward for ${n[r.recipientId]}: ${goal}. You only decide if they disagree.`, link);
    } else if (event === "claimed") {
      await tell([r.senderId], `${n[r.recipientId]} says they did it`, `${goal}. You have 48 hours to object, or the ${amt} is theirs.`, link);
    } else if (event === "disputed") {
      await tell([r.recipientId], `${n[r.senderId]} objected`, `${goal}. ${r.refereeId ? `${n[r.refereeId]} will decide.` : "It stays locked until the deadline."}`, link);
      if (r.refereeId) await tell([r.refereeId], `Your call, referee`, `${n[r.senderId]} and ${n[r.recipientId]} disagree on: ${goal}.`, link);
    } else if (event === "paid") {
      await tell([r.recipientId], `You got ${amt}`, `From ${n[r.senderId]}, for: ${goal}.`, link);
      await tell([r.senderId], `Reward paid`, `${amt} went to ${n[r.recipientId]} for: ${goal}.`, link);
    } else if (event === "refunded") {
      await tell([r.senderId], `${amt} back to you`, `${goal} wasn’t done in time, so the reward came back.`, link);
      await tell([r.recipientId], `Reward ended`, `${goal}. The ${amt} went back to ${n[r.senderId]}.`, link);
    }
  } catch (e: any) {
    console.warn("[MOVES-IF] announce reward", rewardId, e?.message);
  }
}
