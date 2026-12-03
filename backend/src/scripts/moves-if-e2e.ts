/**
 * Moves If end-to-end on devnet through the real backend code, with two test
 * keypairs standing in for people (they sign exactly as the app would).
 *   npx tsx src/scripts/moves-if-e2e.ts <walletA.json> <walletB.json>
 * Needs MOVES_IF_OPERATOR_SECRET in the environment. Test money only.
 * Leaves its rows tagged with userId "e2e-…" and removes them at the end.
 */
import fs from "fs";
import nacl from "tweetnacl";
import { Keypair } from "@solana/web3.js";
import { prisma } from "../lib/prisma";
import { openMarket, quoteBuy, resolveMarket } from "../lib/moves-if/markets";
import { buyShares, prepareCashOut, prepareCollect } from "../lib/moves-if/bets";
import { submitForUser } from "../lib/moves-if/tx";
import { testBalance } from "../lib/moves-if/people";

const key = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

async function signAndSubmit(userId: string, kp: Keypair, prep: { prepId: string; signingMessage: string }) {
  const sig = nacl.sign.detached(Buffer.from(prep.signingMessage, "hex"), kp.secretKey);
  return submitForUser(userId, prep.prepId, Buffer.from(sig).toString("hex"), Buffer.from(kp.publicKey.toBytes()).toString("hex"));
}

(async () => {
  const [fa, fb] = process.argv.slice(2);
  const A = key(fa), B = key(fb);
  const ua = "e2e-a", ub = "e2e-b";
  log("A", await testBalance(A.publicKey.toBase58()), "B", await testBalance(B.publicKey.toBase58()));

  const market = await openMarket({
    eventKey: `e2e-${Date.now()}`,
    eventTitle: "E2E Arsenal v Chelsea",
    category: "SPORT",
    label: "Arsenal win",
    endsAt: new Date(Date.now() + 340_000),
    source: "Official result",
    seedUsd: 100,
  });
  log("market", market.marketPda);
  log("quote $20 YES", await quoteBuy(market.marketPda, "yes", 20));

  await signAndSubmit(ua, A, await buyShares({ userId: ua, owner: A.publicKey.toBase58(), marketRow: market, side: "yes", stakeRaw: 20_000_000n, kind: "BET" }));
  await signAndSubmit(ub, B, await buyShares({ userId: ub, owner: B.publicKey.toBase58(), marketRow: market, side: "no", stakeRaw: 20_000_000n, kind: "BET" }));
  const [pa, pb] = await Promise.all([prisma.ifPosition.findFirstOrThrow({ where: { userId: ua, marketId: market.id } }), prisma.ifPosition.findFirstOrThrow({ where: { userId: ub, marketId: market.id } })]);
  log("A shares", Number(pa.sharesRaw) / 1e6, "B shares", Number(pb.sharesRaw) / 1e6);

  await signAndSubmit(ub, B, await prepareCashOut(ub, pb.id));
  const pb2 = await prisma.ifPosition.findUniqueOrThrow({ where: { id: pb.id } });
  log("B cashed out for", Number(pb2.cashedRaw) / 1e6, "status", pb2.status);

  const wait = market.endsAt.getTime() - Date.now() + 5000;
  log("waiting", Math.round(wait / 1000), "s for the market to end");
  await new Promise((r) => setTimeout(r, Math.max(0, wait)));
  await resolveMarket(market.id, "yes");
  log("resolved YES");

  await signAndSubmit(ua, A, await prepareCollect(ua, pa.id));
  const pa2 = await prisma.ifPosition.findUniqueOrThrow({ where: { id: pa.id } });
  log("A collected", Number(pa2.wonRaw) / 1e6, "status", pa2.status);
  log("A", await testBalance(A.publicKey.toBase58()), "B", await testBalance(B.publicKey.toBase58()));

  await prisma.ifPosition.deleteMany({ where: { userId: { in: [ua, ub] } } });
  await prisma.ifMarket.delete({ where: { id: market.id } });
  log("DONE (test rows removed)");
  process.exit(0);
})().catch((e) => {
  console.error("FAILED", e?.message || e, e?.logs ? e.logs.slice(-6) : "");
  process.exit(1);
});
