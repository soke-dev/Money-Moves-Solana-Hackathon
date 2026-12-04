/**
 * Back a call: a side on a match or a price (a pm-AMM market, sold back any
 * time), or a call between friends (a bet vault with a referee).
 */
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useColors } from "@/hooks/useColors";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, Body, FieldRow, Group, IfScreen, Label, ListRow, Note, OddsBar, Pills, Rise, Segment, Stat, Steps, namePasses, useIfFlow, useUserCheck, DecideBy, deadlineOf, type Deadline } from "@/components/if/ui";
import { IfEvent, money, movesIf, pct } from "@/services/moves-if";

const WHEN = [
  { id: "1h", label: "In an hour", ms: 3600e3 },
  { id: "1d", label: "Tomorrow", ms: 24 * 3600e3 },
  { id: "3d", label: "In 3 days", ms: 3 * 24 * 3600e3 },
  { id: "1w", label: "In a week", ms: 7 * 24 * 3600e3 },
];
const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** One match or price, compact: title and time, then its sides as chips with their chance. */
function MarketCard({ e, leg, onPick }: { e: IfEvent; leg: string | null; onPick: (id: string) => void }) {
  const colors = useColors();
  return (
    <View style={[cs.card, { backgroundColor: colors.card }]}>
      <View style={cs.head}>
        <Text style={[cs.title, { color: colors.foreground }]} numberOfLines={1}>
          {e.title}
        </Text>
        <Text style={[cs.when, { color: colors.mutedForeground }]}>{e.closesAt ? `Closes ${when(e.closesAt)}` : when(e.endsAt)}</Text>
      </View>
      {e.pot != null ? (
        <Text style={[cs.pot, { color: colors.mutedForeground }]}>
          Pot <Text style={{ color: colors.foreground, fontFamily: "Inter_700Bold" }}>{money(e.pot)}</Text>
          {e.people ? ` · ${e.people} in` : ""}
        </Text>
      ) : null}
      <View style={cs.chips}>
        {e.legs.map((l) => {
          const on = leg === l.marketId;
          return (
            <Pressable
              key={l.marketId}
              onPress={() => onPick(l.marketId)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={[cs.chip, { backgroundColor: on ? colors.primary : colors.background }]}
            >
              <Text style={[cs.chipLabel, { color: on ? colors.primaryForeground : colors.foreground }]} numberOfLines={1}>
                {l.label}
              </Text>
              <Text style={[cs.chipPct, { color: on ? colors.primaryForeground : colors.mutedForeground }]}>{l.yes == null ? "No one yet" : `${pct(l.yes)} of pot`}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[cs.source, { color: colors.mutedForeground }]} numberOfLines={1}>
        Settles from {e.source}
      </Text>
    </View>
  );
}

const cs = StyleSheet.create({
  card: { borderRadius: 18, padding: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 },
  title: { flex: 1, fontSize: 15, fontFamily: "Inter_700Bold" },
  when: { fontSize: 11.5, fontFamily: "Inter_500Medium" },
  pot: { fontSize: 12, fontFamily: "Inter_500Medium", marginTop: 3, paddingHorizontal: 2 },
  chips: { flexDirection: "row", gap: 6, marginTop: 10 },
  chip: { flex: 1, minWidth: 0, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 8, alignItems: "center" },
  chipLabel: { fontSize: 12.5, fontFamily: "Inter_600SemiBold" },
  chipPct: { fontSize: 12, fontFamily: "Inter_700Bold", marginTop: 2 },
  source: { fontSize: 11, fontFamily: "Inter_400Regular", marginTop: 8, paddingHorizontal: 2 },
});

export default function NewBet() {
  const colors = useColors();
  const flow = useIfFlow();
  // From Moves If home: ?leg= backs a side tapped there, ?mode=friends opens a call between friends.
  const params = useLocalSearchParams<{ leg?: string; mode?: string }>();
  const [mode, setMode] = useState<"PUBLIC" | "PERSONAL">(params.mode === "friends" ? "PERSONAL" : "PUBLIC");
  const [events, setEvents] = useState<IfEvent[] | null>(null);
  const [leg, setLeg] = useState<string | null>(params.leg ?? null);
  const [opponent, setOpponent] = useState("");
  const [referee, setReferee] = useState("");
  const [condition, setCondition] = useState("");
  const [stake, setStake] = useState("20");
  const [by, setBy] = useState<Deadline>({ id: "1d" });
  const [quote, setQuote] = useState<{ price: number; winsUsd: number; pot?: number } | null>(null);
  const [slideKey, setSlideKey] = useState(0);

  useEffect(() => {
    movesIf
      .events()
      .then((e) => setEvents(e.filter((x) => x.category === "POOL")))
      .catch(() => setEvents([]));
  }, []);

  const amt = Number(stake) || 0;
  useEffect(() => {
    setQuote(null);
    if (mode !== "PUBLIC" || !leg || amt < 1) return;
    const t = setTimeout(() => movesIf.quote(leg, "yes", amt).then(setQuote).catch(() => setQuote(null)), 300);
    return () => clearTimeout(t);
  }, [leg, amt, mode]);

  const picked = useMemo(() => {
    for (const e of events ?? []) for (const l of e.legs) if (l.marketId === leg) return { e, l };
    return null;
  }, [events, leg]);

  // Every username typed has to check out before anything can be sent.
  const oppCheck = useUserCheck(mode === "PERSONAL" ? opponent : "");
  const refCheck = useUserCheck(mode === "PERSONAL" ? referee : "");
  const namesOk = mode === "PUBLIC" || (namePasses(oppCheck) && (!referee || namePasses(refCheck)));
  const ready = amt >= 1 && namesOk && (mode === "PUBLIC" ? !!leg : condition.trim().length >= 3);
  const them = opponent ? `@${opponent}` : "Your friend";

  if (flow.view) return <>{flow.view}</>;

  const place = () => {
    if (!ready) return;
    if (mode === "PUBLIC") {
      void flow.start({
        amount: amt,
        to: `${picked?.l.label}`,
        dest: { label: "The pot", icon: "ball" },
        action: () => movesIf.enterPool(leg!, amt),
        headline: "You’re in",
        sub: `${picked?.e.title}: ${picked?.l.label}`,
        rows: [{ icon: "trending-up-outline", label: "If it happens, now", value: quote ? money(quote.winsUsd) : "Your share of the pot" }],
      });
    } else {
      const deadline = deadlineOf(by, WHEN);
      void flow.start({
        amount: amt,
        to: them,
        dest: { label: "Locked pot", icon: "key" },
        action: () => movesIf.personalBet({ opponent, referee: referee || undefined, condition: condition.trim(), stake: amt, deadline }),
        headline: "Call sent",
        sub: `${them} has until it starts to match your ${money(amt)}`,
        rows: [{ icon: "chatbubble-outline", label: "The call", value: condition.trim() }, ...(referee ? [{ icon: "shield-checkmark-outline" as const, label: "Referee", value: `@${referee}` }] : [])],
      });
    }
    setSlideKey((k) => k + 1);
  };

  return (
    <IfScreen
      eyebrow="BACK A CALL"
      title={mode === "PUBLIC" ? "Pick your side" : "Settle it with a friend"}
      footer={<SlideToConfirm label={ready ? `Slide to put in ${money(amt)}` : mode === "PUBLIC" && !leg ? "Pick a side first" : mode === "PUBLIC" ? "Add an amount" : condition.trim().length < 3 ? "Write the call first" : opponent.length < 2 ? "Who are you against?" : !namesOk ? (oppCheck.state === "checking" || refCheck.state === "checking" ? "Checking usernames…" : "Check the username") : "Add an amount"} onConfirm={place} disabled={!ready} resetKey={slideKey} />}
    >
      <Segment
        options={[
          { id: "PUBLIC", label: "Open pool" },
          { id: "PERSONAL", label: "Between friends" },
        ]}
        value={mode}
        onChange={setMode}
      />

      {mode === "PUBLIC" ? (
        <>
          <Body style={{ marginTop: 14, fontSize: 13 }}>Anyone can join. Everyone who calls it right splits the pot by what they put in.</Body>
          {events == null ? <Body style={{ marginTop: 20 }}>Finding open pools…</Body> : null}
          {events && events.length === 0 ? <Body style={{ marginTop: 20 }}>Nothing open right now. New matches and price calls land here.</Body> : null}
          {events && events.length ? <Label>PICK YOUR SIDE</Label> : null}
          <View style={{ gap: 10 }}>
            {(events ?? []).map((e, i) => (
              <Rise i={i} key={e.eventKey}>
                <MarketCard e={e} leg={leg} onPick={setLeg} />
              </Rise>
            ))}
          </View>
        </>
      ) : (
        <>
          <Label>THE CALL</Label>
          <Group>
            <FieldRow label="WHAT HAPPENS" placeholder="Tolu delivers the logo by Friday" value={condition} onChangeText={setCondition} maxLength={140} multiline />
            <FieldRow label="REFEREE, IF YOU DISAGREE (OPTIONAL)" handle placeholder="ada" value={referee} onChangeText={setReferee} check={refCheck} />
          </Group>
          <Label>DECIDED BY</Label>
          <DecideBy options={WHEN} value={by} onChange={setBy} />
        </>
      )}

      {mode === "PERSONAL" ? (
        <>
          <Label>AGAINST</Label>
          <Group>
            <FieldRow label="THEIR MONEY MOVES USERNAME" handle placeholder="tolu" value={opponent} onChangeText={setOpponent} check={oppCheck} />
          </Group>
        </>
      ) : null}

      <Label>{mode === "PUBLIC" ? "YOU PUT IN" : "EACH OF YOU PUTS IN"}</Label>
      <AmountInput value={stake} onChange={setStake} presets={[5, 10, 20, 50]} caption="USDC" />

      {mode === "PUBLIC" && picked ? (
        <Rise>
          <Group style={{ marginTop: 14 }}>
            <Stat k="Your side" v={picked.l.label} />
            <Stat k="Pot with you in" v={quote?.pot != null ? money(quote.pot) : "…"} />
            <Stat k="If it happens, as it stands" v={quote ? money(quote.winsUsd) : "…"} strong />
          </Group>
          <Note text="What you win moves as people join: more on the other sides means more for you. If nobody picks the result, everyone gets their stake back. Paid to your wallet automatically." />
        </Rise>
      ) : null}

      {mode === "PERSONAL" ? (
        <>
          <Label>HOW IT SETTLES</Label>
          <Steps
            steps={[
              { title: `${them} matches your ${money(amt)}`, sub: "Both stakes lock on chain. Nobody can touch them." },
              { title: "You both say who won", sub: "Agree, and the winner gets it all." },
              { title: referee ? `Disagree, and @${referee} decides` : "Disagree, and nobody wins it", sub: referee ? "The referee only picks a winner. They can’t move the money." : "If no one decides, you each get your stake back." },
            ]}
          />
        </>
      ) : null}
    </IfScreen>
  );
}
