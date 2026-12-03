/**
 * Rewards: one-sided, held by our escrow program. Every rule is enforced
 * on-chain (programs/moves-if-reward); we only pay fees and send the
 * permissionless steps (collect after the window, refund after the deadline).
 */
import { announceReward } from "./notify";
import { randomInt } from "crypto";
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../prisma";
import { TEST_USDC_MINT, ifConnection, ifOperator, toRaw } from "./config";
import { createRewardIx, decodeReward, markIx, payRecipientIx, refundIx, rewardPda, ruleIx } from "./reward-program";
import { personByUsername, solAddress } from "./people";
import { prepareForUser, sendAsOperator } from "./tx";

export const DISPUTE_SECS = 48 * 3600;

const ataIx = (owner: PublicKey) =>
  createAssociatedTokenAccountIdempotentInstruction(ifOperator().publicKey, getAssociatedTokenAddressSync(TEST_USDC_MINT, owner), owner, TEST_USDC_MINT);

export async function createReward(userId: string, a: { recipient: string; referee?: string; condition: string; amountUsd: number; deadline: Date; disputeSecs?: number }) {
  const to = await personByUsername(a.recipient);
  if (to.id === userId) throw new Error("A reward goes to someone else.");
  const ref = a.referee ? await personByUsername(a.referee) : null;
  if (ref && (ref.id === userId || ref.id === to.id)) throw new Error("The referee has to be someone else.");
  if (a.deadline.getTime() < Date.now() + 10 * 60_000) throw new Error("Give them at least 10 minutes.");
  const sender = new PublicKey(await solAddress(userId));
  const recipient = new PublicKey(to.address);
  const referee = ref ? new PublicKey(ref.address) : null;
  const id = BigInt(randomInt(1, 2 ** 47));
  const disputeSecs = a.disputeSecs ?? DISPUTE_SECS;
  const amountRaw = toRaw(a.amountUsd);
  const pda = rewardPda(sender, id);
  const row = await prisma.ifReward.create({
    data: {
      senderId: userId,
      recipientId: to.id,
      refereeId: ref?.id,
      condition: a.condition,
      amountRaw,
      onchainId: id,
      rewardPda: pda.toBase58(),
      deadline: a.deadline,
      disputeSecs,
      status: "PENDING",
    },
  });
  const ix = createRewardIx({ payer: ifOperator().publicKey, sender, recipient, referee, id, amountRaw, deadline: Math.floor(a.deadline.getTime() / 1000), disputeSecs });
  const prep = await prepareForUser(userId, sender.toBase58(), [ataIx(sender), ataIx(recipient), ix], async () => {
      await prisma.ifReward.update({ where: { id: row.id }, data: { status: "OPEN" } });
      void announceReward(row.id, "locked");
    },
  );
  return { rewardId: row.id, ...prep };
}

async function load(rewardId: string) {
  const row = await prisma.ifReward.findUniqueOrThrow({ where: { id: rewardId } });
  const acc = await ifConnection().getAccountInfo(new PublicKey(row.rewardPda));
  if (!acc) throw new Error("That reward isn't on-chain yet.");
  return { row, st: decodeReward(acc.data) };
}

/** release (sender), claim (recipient), dispute (sender), rule (referee). */
export async function prepareRewardAction(userId: string, rewardId: string, action: "release" | "claim" | "dispute" | "rule", toRecipient?: boolean) {
  const { row, st } = await load(rewardId);
  if (st.status !== "open") throw new Error("This reward is already settled.");
  const me = new PublicKey(await solAddress(userId));
  const reward = new PublicKey(row.rewardPda);
  if (action === "release") {
    if (userId !== row.senderId) throw new Error("Only the sender can release it.");
    return prepareForUser(userId, me.toBase58(), [ataIx(st.recipient), payRecipientIx("release", { reward, sender: st.sender, recipient: st.recipient, payer: st.payer })], async () => {
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: "PAID" } });
        void announceReward(row.id, "paid");
      },
    );
  }
  if (action === "claim") {
    if (userId !== row.recipientId) throw new Error("Only they can say they did it.");
    return prepareForUser(userId, me.toBase58(), [markIx("claim", me, reward)], async () => {
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: "CLAIMED", claimedAt: new Date() } });
        void announceReward(row.id, "claimed");
      },
    );
  }
  if (action === "dispute") {
    if (userId !== row.senderId) throw new Error("Only the sender can dispute it.");
    return prepareForUser(userId, me.toBase58(), [markIx("dispute", me, reward)], async () => {
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: "DISPUTED" } });
        void announceReward(row.id, "disputed");
      },
    );
  }
  if (userId !== row.refereeId) throw new Error("Only the referee can rule.");
  return prepareForUser(
    userId,
    me.toBase58(),
    [ataIx(toRecipient ? st.recipient : st.sender), ruleIx({ referee: me, reward, toRecipient: !!toRecipient, sender: st.sender, recipient: st.recipient, payer: st.payer })],
    async () => {
      await prisma.ifReward.update({ where: { id: row.id }, data: { status: toRecipient ? "PAID" : "REFUNDED" } });
      void announceReward(row.id, toRecipient ? "paid" : "refunded");
    },
  );
}

/** Worker: pays out undisputed claims after the window, refunds after the deadline. */
export async function sweepRewards() {
  const now = Date.now();
  const rows = await prisma.ifReward.findMany({ where: { status: { in: ["OPEN", "CLAIMED", "DISPUTED"] } }, take: 50 });
  for (const row of rows) {
    try {
      const { st } = await load(row.id);
      if (st.status !== "open") {
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: st.status === "paid" ? "PAID" : "REFUNDED" } });
        void announceReward(row.id, st.status === "paid" ? "paid" : "refunded");
        continue;
      }
      const reward = new PublicKey(row.rewardPda);
      const claimedUndisputed = st.claimedAt > 0 && !st.disputed;
      if (claimedUndisputed && now / 1000 >= st.claimedAt + st.disputeSecs) {
        await sendAsOperator([ataIx(st.recipient), payRecipientIx("collect", { reward, sender: st.sender, recipient: st.recipient, payer: st.payer })]);
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: "PAID" } });
        void announceReward(row.id, "paid");
      } else if (!claimedUndisputed && now / 1000 >= st.deadline) {
        await sendAsOperator([ataIx(st.sender), refundIx({ reward, sender: st.sender, payer: st.payer })]);
        await prisma.ifReward.update({ where: { id: row.id }, data: { status: "REFUNDED" } });
        void announceReward(row.id, "refunded");
      }
    } catch (e: any) {
      console.warn("[MOVES-IF] reward sweep", row.id, e?.message);
    }
  }
}
