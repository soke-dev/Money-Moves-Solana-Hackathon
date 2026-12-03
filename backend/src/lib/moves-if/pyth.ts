/** Pyth prices, read from the accounts Pyth keeps on Solana. */
import { Connection, PublicKey } from "@solana/web3.js";
import { ifConnection } from "./config";

/**
 * Pyth, read on-chain: the price feed account Pyth keeps on Solana for each
 * feed id (shard 0 of its push oracle), the same address on devnet and
 * mainnet. Devnet first; a stale devnet price falls back to mainnet's. A
 * price older than an hour is never used to settle.
 */
const PYTH_PUSH = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const MAINNET = new Connection("https://api.mainnet-beta.solana.com", "confirmed");

export function pythFeedAccount(feedId: string): PublicKey {
  const shard = Buffer.alloc(2);
  shard.writeUInt16LE(0);
  return PublicKey.findProgramAddressSync([shard, Buffer.from(feedId.replace(/^0x/, ""), "hex")], PYTH_PUSH)[0];
}

/** PriceUpdateV2: discriminator, write authority, verification level, then the price message. */
function decodePyth(d: Buffer, feedId: string): { price: number; publishTime: number } {
  let o = 40;
  o += d[40] === 1 ? 1 : 2; // Full (1 byte) or Partial { num_signatures } (2 bytes)
  if (d.subarray(o, o + 32).toString("hex") !== feedId.replace(/^0x/, "")) throw new Error("Pyth account is for another feed");
  o += 32;
  const price = Number(d.readBigInt64LE(o));
  const expo = d.readInt32LE(o + 16);
  return { price: price * 10 ** expo, publishTime: Number(d.readBigInt64LE(o + 20)) };
}

export async function pythPrice(feedId: string): Promise<number> {
  const acct = pythFeedAccount(feedId);
  const now = Date.now() / 1000;
  let best: { price: number; publishTime: number } | null = null;
  for (const conn of [ifConnection(), MAINNET]) {
    try {
      const info = await conn.getAccountInfo(acct);
      if (!info) continue;
      const p = decodePyth(info.data, feedId);
      if (!best || p.publishTime > best.publishTime) best = p;
      if (now - p.publishTime < 15 * 60) break;
    } catch {}
  }
  if (!best) throw new Error("No Pyth price on-chain");
  if (now - best.publishTime > 3600) throw new Error("Pyth price is too old to settle on");
  return best.price;
}
