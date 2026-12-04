/**
 * Moves If: money that moves only when something happens.
 * Solana DEVNET with test money only; never a real balance.
 *
 * Every money step is prepared by the server (which pays the fee), signed here
 * with the person's own Solana key, and submitted back. `run` does all three.
 */
import { useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";
import { signSolanaTransaction } from "./wallet-core";

/** A leg: an outcome. In a pool, `yes` is its share of the pot and `staked` what's on it. */
export type IfLeg = { marketId: string; label: string; yes: number | null; winningSide: string | null; status: string; staked?: number };
/** POOL: an open pool (pot, people in, entries close at `closesAt`); PEG: stablecoin cover. */
export type IfEvent = {
  eventKey: string;
  title: string;
  category: "SPORT" | "CRYPTO" | "PEG" | "POOL";
  endsAt: string;
  closesAt?: string;
  /** What it's about, for its logo: football, btc, sol, price or event. */
  topic?: string;
  pot?: number;
  people?: number;
  source: string;
  status: string;
  legs: IfLeg[];
};

export type IfBet = {
  id: string;
  kind: "PUBLIC" | "PERSONAL";
  condition: string;
  stake: number;
  deadline: string;
  status: "INVITED" | "ACTIVE" | "SETTLED" | "REFUNDED" | "DECLINED";
  role: "creator" | "opponent" | "referee";
  creator: string;
  opponent: string;
  referee: string | null;
  myTap: "creator" | "opponent" | null;
  taps: { creator: string | null; opponent: string | null; referee: string | null };
  winner: "creator" | "opponent" | null;
  /** The account on chain that holds the money. */
  address: string | null;
};
export type IfPosition = {
  id: string;
  kind: "BET" | "SHIELD" | "PREDICTION" | "POOL";
  betId: string | null;
  title: string;
  side: "yes" | "no";
  stake: number;
  shares: number;
  worth: number | null;
  ifRight: number;
  cashed: number;
  won: number;
  status: "OPEN" | "CASHED" | "WON" | "LOST" | "COLLECTED";
  endsAt: string;
  address: string | null;
  /** Pools: the pot right now, and what it's about. */
  pot?: number | null;
  topic?: string | null;
};
export type IfReward = {
  id: string;
  condition: string;
  amount: number;
  deadline: string;
  status: "OPEN" | "CLAIMED" | "DISPUTED" | "PAID" | "REFUNDED";
  claimedAt: string | null;
  disputeSecs: number;
  role: "sender" | "recipient" | "referee";
  sender: string;
  recipient: string;
  referee: string | null;
  address: string | null;
};
export type IfMine = { bets: IfBet[]; positions: IfPosition[]; rewards: IfReward[] };

type Prepared = { prepId: string; signingMessage: string };

const errorOf = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong. Please try again.";

/**
 * Real progress for the wait screen: 0 setting up, 1 signing with your key,
 * 2 confirming on Solana, 3 done. Each fires only when that step starts.
 */
let stepListener: ((step: number) => void) | null = null;
export function onIfStep(fn: (step: number) => void): () => void {
  stepListener = fn;
  return () => {
    if (stepListener === fn) stepListener = null;
  };
}

/** Signs a prepared step with the person's Solana key and submits it. */
export async function run(prepare: () => Promise<Prepared>): Promise<string> {
  try {
    stepListener?.(0);
    const prep = await prepare();
    stepListener?.(1);
    const { signature, publicKey } = await signSolanaTransaction(prep.signingMessage);
    stepListener?.(2);
    const r = await api.post("/moves-if/submit", { prepId: prep.prepId, signature, publicKey });
    stepListener?.(3);
    return r.data.signature as string;
  } catch (e) {
    throw new Error(errorOf(e));
  }
}

const post = async (path: string, body?: unknown) => (await api.post(`/moves-if${path}`, body ?? {})).data;
const get = async (path: string) => (await api.get(`/moves-if${path}`)).data;

export const movesIf = {
  access: (): Promise<{ open: boolean }> => get("/access").catch(() => ({ open: false })),
  balance: (): Promise<{ address: string; usd: number }> => get("/balance"),
  /** Throws with the reason when the username can't take part. */
  person: (username: string): Promise<{ username: string }> => get(`/people/${encodeURIComponent(username.replace(/^@/, ""))}`),
  topUp: (): Promise<{ usd: number }> => post("/balance/top-up"),
  events: async (): Promise<IfEvent[]> => (await get("/events")).events,
  quote: (marketId: string, side: "yes" | "no", stake: number): Promise<{ price: number; shares: number; winsUsd: number }> =>
    get(`/quote?marketId=${encodeURIComponent(marketId)}&side=${side}&stake=${stake}`),
  mine: (): Promise<IfMine> => get("/mine"),
  /** An account's recent transactions, newest first; `mine` when you signed it. */
  onchain: (address: string): Promise<{ address: string; txs: { sig: string; at: string | null; ok: boolean; mine: boolean }[] }> =>
    get(`/onchain/${encodeURIComponent(address)}`),

  /** Back a call: put money on an outcome in an open pool. */
  enterPool: (outcomeId: string, amount: number) => run(() => post(`/pools/${outcomeId}/enter`, { amount })),
  publicBet: (marketId: string, opponent: string, stake: number) => run(() => post("/bets", { kind: "PUBLIC", marketId, opponent, stake })),
  personalBet: (b: { opponent: string; referee?: string; condition: string; stake: number; deadline: Date }) =>
    run(() => post("/bets", { kind: "PERSONAL", ...b, deadline: b.deadline.toISOString() })),
  join: (betId: string) => run(() => post(`/bets/${betId}/join`)),
  decline: (betId: string) => post(`/bets/${betId}/decline`),
  tap: (betId: string, winner: "creator" | "opponent") => post(`/bets/${betId}/tap`, { winner }),
  claimBet: (betId: string) => run(() => post(`/bets/${betId}/claim`)),

  cashOut: (positionId: string) => run(() => post(`/positions/${positionId}/cash-out`)),
  collect: (positionId: string) => run(() => post(`/positions/${positionId}/collect`)),
  shield: (marketId: string, premium: number) => run(() => post("/shield", { marketId, premium })),

  reward: (r: { recipient: string; referee?: string; condition: string; amount: number; deadline: Date }) =>
    run(() => post("/rewards", { ...r, deadline: r.deadline.toISOString() })),
  rewardAction: (id: string, action: "release" | "claim" | "dispute" | "rule", toRecipient?: boolean) =>
    run(() => post(`/rewards/${id}/${action}`, { toRecipient })),
};

/**
 * Whether Moves If shows at all (the Finance tiles, the Home card). Shut by
 * default. Remembered in memory and on the device, so the tiles appear with
 * everything else instead of after a round trip; the server is asked again
 * each time in the background and has the last word.
 */
const ACCESS_KEY = "movesif:open";
let knownOpen: boolean | null = null;
export function useMovesIfOpen(): boolean {
  const [open, setOpen] = useState(knownOpen ?? false);
  useEffect(() => {
    let live = true;
    if (knownOpen === null) {
      AsyncStorage.getItem(ACCESS_KEY)
        .then((v) => {
          if (live && knownOpen === null && v != null) setOpen(v === "1");
        })
        .catch(() => {});
    }
    // Only a real answer changes it: a dropped connection leaves what we knew.
    get("/access")
      .then((a: { open?: boolean }) => {
        knownOpen = !!a?.open;
        AsyncStorage.setItem(ACCESS_KEY, knownOpen ? "1" : "0").catch(() => {});
        if (live) setOpen(knownOpen);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return open;
}

export const money = (n: number) => `$${n.toFixed(2)}`;
export const pct = (p: number | null) => (p == null ? "" : `${Math.round(p * 100)}%`);

export function statusLabel(st: string): string {
  return (
    {
      INVITED: "Waiting for them",
      ACTIVE: "In play",
      SETTLED: "Settled",
      REFUNDED: "Refunded",
      DECLINED: "Turned down",
      OPEN: "In play",
      CLAIMED: "Marked done",
      DISPUTED: "With the referee",
      PAID: "Paid",
      WON: "You called it",
      LOST: "Didn’t land",
      CASHED: "Sold early",
      COLLECTED: "Collected",
    } as Record<string, string>
  )[st] ?? st;
}

/** Finished states, for splitting "In play" from "Finished". */
export const isFinished = (st: string) => ["SETTLED", "REFUNDED", "DECLINED", "PAID", "LOST", "CASHED", "COLLECTED"].includes(st);
