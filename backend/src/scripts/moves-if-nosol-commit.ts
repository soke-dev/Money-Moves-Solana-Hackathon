/**
 * A bet between friends from a wallet with no SOL (how every real person
 * starts): the commit opens an account the signer pays rent for, so
 * prepareForUser has to top them up in the same transaction. Devnet, test money.
 *   npx tsx src/scripts/moves-if-nosol-commit.ts
 */
import { Keypair, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ed25519 } from "@noble/curves/ed25519";
import { TEST_USDC_MINT, ifConnection, ifOperator, toRaw } from "../lib/moves-if/config";
import { operatorClient } from "../lib/moves-if/markets";
import { prepareForUser, sendAsOperator, submitForUser } from "../lib/moves-if/tx";

(async () => {
  const conn = ifConnection();
  const op = ifOperator().publicKey;
  const me = Keypair.generate();
  const friend = Keypair.generate();
  const ata = getAssociatedTokenAddressSync(TEST_USDC_MINT, me.publicKey);
  await sendAsOperator([createAssociatedTokenAccountIdempotentInstruction(op, ata, me.publicKey, TEST_USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(TEST_USDC_MINT, op), ata, op, toRaw(10))]);
  console.log("wallet SOL before:", (await conn.getBalance(me.publicKey)) / 1e9);

  const c = operatorClient();
  const vault = await c.send.createBetVault({
    name: "No SOL commit test",
    commitDurationSecs: 3600,
    marketDurationSecs: 400,
    minTotal: 10,
    resolver: op,
    allowlist: [me.publicKey, friend.publicKey],
    voidGraceSecs: 3 * 24 * 3600,
  } as any);
  const ix = await c.ix.betCommit({ signer: me.publicKey, betVault: new PublicKey(vault.betVaultPda), side: "yes", amount: toRaw(5), collateralMint: TEST_USDC_MINT } as any);
  const prep = await prepareForUser("test-user", me.publicKey.toBase58(), [ix]);
  const sig = Buffer.from(ed25519.sign(Buffer.from(prep.signingMessage, "hex"), me.secretKey.slice(0, 32))).toString("hex");
  const done = await submitForUser("test-user", prep.prepId, sig, me.publicKey.toBuffer().toString("hex"));
  console.log("committed:", done);
  console.log("wallet SOL after:", (await conn.getBalance(me.publicKey)) / 1e9);
  console.log("PASSED");
  process.exit(0);
})().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
