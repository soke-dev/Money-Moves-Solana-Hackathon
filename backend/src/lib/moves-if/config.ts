/**
 * Moves If: money that moves only when something happens.
 *
 * Everything here runs on Solana DEVNET with test money (mock USDC). Nothing
 * in this module touches a real balance or a mainnet key, and the whole
 * feature is shut to anyone not in MOVES_IF_USERS.
 *
 * Three engines:
 *  - public bets, Shield and checkout predictions: pm-AMM markets (outcome
 *    shares people can sell back any time, i.e. cash out);
 *  - personal bets: pm-AMM bet vaults (winner takes the pot; our operator is
 *    the resolver and only acts on what the players and referee tap);
 *  - rewards: our own escrow program (programs/moves-if-reward).
 *
 * The operator wallet pays every network fee and all rent, creates markets,
 * seeds their liquidity and settles them. It holds devnet SOL and mock USDC only.
 */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { env } from "../../config/env";

export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** Devnet mock USDC (mUSDC), 6 decimals. */
export const TEST_USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const TEST_USDC_DECIMALS = 6;
export const PM_AMM_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";

let conn: Connection | null = null;
export function ifConnection(): Connection {
  if (!conn) conn = new Connection(env.MOVES_IF_RPC_URL, "confirmed");
  return conn;
}

let operator: Keypair | null = null;
/** Our devnet wallet. Accepts a base58 secret or a JSON byte array. */
export function ifOperator(): Keypair {
  if (operator) return operator;
  const raw = env.MOVES_IF_OPERATOR_SECRET?.trim();
  if (!raw) throw new Error("Moves If isn't set up yet");
  const bytes = raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw);
  operator = Keypair.fromSecretKey(bytes);
  return operator;
}

export function rewardProgramId(): PublicKey {
  if (!env.MOVES_IF_REWARD_PROGRAM_ID) throw new Error("Moves If rewards aren't set up yet");
  return new PublicKey(env.MOVES_IF_REWARD_PROGRAM_ID);
}

export function ifReady(): boolean {
  return !!env.MOVES_IF_OPERATOR_SECRET;
}

/** Test USDC in raw units (6 decimals). */
export const toRaw = (usd: number): bigint => BigInt(Math.round(usd * 10 ** TEST_USDC_DECIMALS));
export const fromRaw = (raw: bigint | number | string): number => Number(raw) / 10 ** TEST_USDC_DECIMALS;
