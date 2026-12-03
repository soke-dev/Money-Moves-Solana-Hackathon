/** Who can use Moves If, and their Solana address (the same key on devnet). */
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "../prisma";
import { env } from "../../config/env";
import { walletUpgraded, UPGRADE_FIRST } from "../upgraded";
import { TEST_USDC_MINT, ifConnection, ifOperator, ifReady, toRaw } from "./config";
import { sendAsOperator } from "./tx";

export async function ifAllowed(userId: string): Promise<boolean> {
  if (!ifReady()) return false;
  if (env.MOVES_IF_USERS.includes("*")) return true;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
  return !!u?.username && env.MOVES_IF_USERS.includes(u.username.toLowerCase());
}

export async function solAddress(userId: string): Promise<string> {
  if (!(await walletUpgraded(userId))) throw new Error(UPGRADE_FIRST);
  const w = await prisma.wallet.findFirst({ where: { userId, chain: "SOL", address: { not: null } }, select: { address: true } });
  if (!w?.address) throw new Error("We couldn't find your Solana wallet. Open Deposit once, then try again.");
  return w.address;
}

/** A Moves If user by @username, for an opponent, recipient or referee. */
export async function personByUsername(username: string): Promise<{ id: string; username: string; address: string }> {
  const u = await prisma.user.findFirst({
    where: { username: { equals: username.replace(/^@/, "").trim(), mode: "insensitive" } },
    select: { id: true, username: true },
  });
  if (!u?.username) throw new Error("We couldn't find that username.");
  if (!(await ifAllowed(u.id))) throw new Error(`@${u.username} can't use Moves If yet.`);
  return { id: u.id, username: u.username, address: await solAddress(u.id) };
}

export async function usernames(ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const list = [...new Set(ids.filter(Boolean) as string[])];
  const rows = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, username: true } });
  return Object.fromEntries(rows.map((r) => [r.id, r.username ? `@${r.username}` : "someone"]));
}

/** Test money balance (mock USDC on devnet). */
export async function testBalance(address: string): Promise<number> {
  try {
    const r = await ifConnection().getTokenAccountBalance(getAssociatedTokenAddressSync(TEST_USDC_MINT, new PublicKey(address)));
    return Number(r.value.uiAmount ?? 0);
  } catch {
    return 0;
  }
}

/** Tops a tester up with test money from the operator, at most to $200. */
export async function topUp(address: string): Promise<number> {
  const have = await testBalance(address);
  const want = Math.max(0, 200 - have);
  if (want < 1) return have;
  const op = ifOperator();
  if ((await testBalance(op.publicKey.toBase58())) < want + 50) throw new Error("Test money is refilling. Try again in a little while.");
  const to = new PublicKey(address);
  const toAta = getAssociatedTokenAddressSync(TEST_USDC_MINT, to);
  await sendAsOperator([
    createAssociatedTokenAccountIdempotentInstruction(op.publicKey, toAta, to, TEST_USDC_MINT),
    createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op.publicKey), toAta, op.publicKey, toRaw(want)),
  ]);
  return testBalance(address);
}
