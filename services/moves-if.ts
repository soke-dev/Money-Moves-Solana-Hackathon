/**
 * Moves If: money that moves only when something happens.
 * Solana DEVNET with test money only; never a real balance.
 *
 * Every money step is prepared by the server (which pays the fee), signed here
 * with the person's own Solana key, and submitted back. `run` does all three.
 */
import { useEffect, useState } from "react";
import { api } from "./api";
import { signSolanaTransaction } from "./wallet-core";

export type IfLeg = { marketId: string; label: string; yes: number | null; winningSide: string | null; status: string };
export type IfEvent = { eventKey: string; title: string; category: "SPORT" | "CRYPTO" | "PEG"; endsAt: string; source: string; status: string; legs: IfLeg[] };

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
};
export type IfPosition = {
  id: string;
  kind: "BET" | "SHIELD" | "PREDICTION";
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
};
export type IfMine = { bets: IfBet[]; positions: IfPosition[]; rewards: IfReward[] };

type Prepared = { prepId: string; signingMessage: string };

const errorOf = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong. Please try again.";

/** Signs a prepared step with the person's Solana key and submits it. */
export async function run(prepare: () => Promise<Prepared>): Promise<string> {
  try {
    const prep = await prepare();
    const { signature, publicKey } = await signSolanaTransaction(prep.signingMessage);
    const r = await api.post("/moves-if/submit", { prepId: prep.prepId, signature, publicKey });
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
  topUp: (): Promise<{ usd: number }> => post("/balance/top-up"),
  events: async (): Promise<IfEvent[]> => (await get("/events")).events,
  quote: (marketId: string, side: "yes" | "no", stake: number): Promise<{ price: number; shares: number; winsUsd: number }> =>
    get(`/quote?marketId=${encodeURIComponent(marketId)}&side=${side}&stake=${stake}`),
  mine: (): Promise<IfMine> => get("/mine"),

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

/** Whether the If button shows at all. Shut by default. */
export function useMovesIfOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    movesIf.access().then((a) => live && setOpen(!!a.open));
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
      INVITED: "Waiting to join",
      ACTIVE: "Live",
      SETTLED: "Settled",
      REFUNDED: "Refunded",
      DECLINED: "Declined",
      OPEN: "Open",
      CLAIMED: "Claimed",
      DISPUTED: "Disputed",
      PAID: "Paid",
      WON: "Won",
      LOST: "Lost",
      CASHED: "Cashed out",
      COLLECTED: "Collected",
    } as Record<string, string>
  )[st] ?? st;
}
