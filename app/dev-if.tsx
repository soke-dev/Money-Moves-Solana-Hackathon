import React, { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { movesIf, IfEvent, IfMine } from "@/services/moves-if";
import { setEntrances } from "@/components/if/ui";
import Hub from "./if/index";
import Bet from "./if/bet";
import Reward from "./if/reward";
import Cover from "./if/shield";
import Detail from "./if/detail";
import Faq from "./if/faq";
import Mine from "./if/mine";
import { IfHomeStrip } from "@/components/if/IfHomeStrip";
import Finance from "./(tabs)/finance";

/**
 * Development only: the Moves If screens with sample data, so the design can
 * be checked without a tester account. /dev-if?screen=hub|bet|reward|cover|detail|finance
 * (detail takes &kind=bet|reward|position&id=…). In a store build it goes Home.
 */
export default function DevIf() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Preview />;
}

const soon = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const EVENTS: IfEvent[] = [
  {
    eventKey: "ars-che",
    title: "Arsenal vs Chelsea",
    category: "POOL",
    topic: "football",
    endsAt: soon(52),
    closesAt: soon(50),
    pot: 340,
    people: 12,
    source: "the official result",
    status: "OPEN",
    legs: [
      { marketId: "m1", label: "Arsenal win", yes: 0.52, winningSide: null, status: "OPEN" },
      { marketId: "m2", label: "Draw", yes: 0.24, winningSide: null, status: "OPEN" },
      { marketId: "m3", label: "Chelsea win", yes: 0.24, winningSide: null, status: "OPEN" },
    ],
  },
  { eventKey: "btc", title: "Bitcoin on Friday", category: "POOL", topic: "btc", endsAt: soon(70), closesAt: soon(69), pot: 85, people: 4, source: "Pyth BTC/USD", status: "OPEN", legs: [{ marketId: "m4", label: "Above $100,000", yes: 0.41, winningSide: null, status: "OPEN" }] },
  {
    eventKey: "peg",
    title: "Stablecoin cover, December",
    category: "PEG",
    endsAt: soon(28 * 24),
    source: "Pyth price feed",
    status: "OPEN",
    legs: [
      { marketId: "m5", label: "USDT breaks $0.97", yes: 0.02, winningSide: null, status: "OPEN" },
      { marketId: "m6", label: "USDC breaks $0.97", yes: 0.01, winningSide: null, status: "OPEN" },
    ],
  },
];
const MINE: IfMine = {
  bets: [
    { id: "b1", kind: "PUBLIC", condition: "Arsenal beat Chelsea", stake: 20, deadline: soon(50), status: "ACTIVE", role: "creator", creator: "@soke", opponent: "@tolu", referee: null, myTap: null, taps: { creator: null, opponent: null, referee: null }, winner: null, address: "gUrhY4zBuh6AH9oDtw3dXkmrjsfGkJ4pm6i8UnNCiMi" },
    { id: "b2", kind: "PERSONAL", condition: "Tolu delivers the logo by Friday", stake: 10, deadline: soon(30), status: "ACTIVE", role: "creator", creator: "@soke", opponent: "@tolu", referee: "@ada", myTap: null, taps: { creator: null, opponent: null, referee: null }, winner: null, address: "gUrhY4zBuh6AH9oDtw3dXkmrjsfGkJ4pm6i8UnNCiMi" },
    { id: "b3", kind: "PERSONAL", condition: "Ada runs 10k under an hour", stake: 15, deadline: soon(-40), status: "SETTLED", role: "opponent", creator: "@ada", opponent: "@soke", referee: null, myTap: "opponent", taps: { creator: "opponent", opponent: "opponent", referee: null }, winner: "opponent", address: "gUrhY4zBuh6AH9oDtw3dXkmrjsfGkJ4pm6i8UnNCiMi" },
  ],
  rewards: [
    { id: "r1", condition: "Pass the exams", amount: 50, deadline: soon(20 * 24), status: "CLAIMED", claimedAt: new Date(Date.now() - 6 * 3600e3).toISOString(), disputeSecs: 48 * 3600, role: "sender", sender: "@soke", recipient: "@tolu", referee: "@ada", address: "4PvWiyP22zRYQPYw2veVYq4rVzReMsM9ZpDxbMVj7xxb" },
  ],
  positions: [
    { id: "p1", kind: "BET", betId: "b1", title: "Arsenal win", side: "yes", stake: 20, shares: 37.6, worth: 24.8, ifRight: 37.6, cashed: 0, won: 0, status: "OPEN", endsAt: soon(50), address: "CbLCWzChfBhG8EuCbNGW23HCct1ibv2XM3AJSDX6mCY3" },
    { id: "p2", kind: "SHIELD", betId: null, title: "USDT breaks $0.97", side: "yes", stake: 3, shares: 120, worth: 2.6, ifRight: 120, cashed: 0, won: 0, status: "OPEN", endsAt: soon(28 * 24), address: "CbLCWzChfBhG8EuCbNGW23HCct1ibv2XM3AJSDX6mCY3" },
  ],
};

function Preview() {
  const { screen = "hub" } = useLocalSearchParams<{ screen?: string }>();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const keep = { ...movesIf };
    Object.assign(movesIf, {
      access: async () => ({ open: true }),
      mine: async () => MINE,
      balance: async () => ({ address: "demo", usd: 176.4 }),
      topUp: async () => ({ usd: 200 }),
      onchain: async (address: string) => ({
        address,
        txs: [
          { sig: "3nJr8kQe2yVb1XqHtUe7fGm4cWzP9sLdA6oRkT5vNbYhC2xE8uMjQ1wKpS3gF7dZaB4nV9tLrX6yH2mC5eJ", at: null, ok: true, mine: false },
          { sig: "5xKa1bR7tNc2Lq9VwYfE3hGpD8sMz4UjK6oXbT1vQeWn5rC9yHmA2gF8dLpZsB3kJ7xN4tR6uV1wE9qY2iO", at: null, ok: true, mine: true },
        ],
      }),
      person: async (u: string) => {
        if (["tolu", "ada"].includes(u.toLowerCase())) return { username: u.toLowerCase() };
        throw { response: { data: { error: "We couldn’t find that username." } } };
      },
      events: async () => EVENTS,
      quote: async (_m: string, _s: string, stake: number) => ({ price: 0.52, shares: 0, winsUsd: ((340 + stake) * stake) / (176.8 + stake), pot: 340 + stake }),
    });
    if (Platform.OS === "web") setEntrances(false);
    setReady(true);
    return () => void Object.assign(movesIf, keep);
  }, []);
  if (!ready) return null;
  const body = screen === "bet" ? <Bet /> : screen === "reward" ? <Reward /> : screen === "cover" ? <Cover /> : screen === "detail" ? <Detail /> : screen === "finance" ? <Finance /> : screen === "faq" ? <Faq /> : screen === "mine" ? <Mine /> : screen === "strip" ? <View style={{ paddingTop: 40 }}><IfHomeStrip /></View> : <Hub />;
  // On the web, a phone-width frame (browsers won't always go that narrow).
  return Platform.OS === "web" ? <View style={{ width: 390, flex: 1, overflow: "hidden" }}>{body}</View> : body;
}
