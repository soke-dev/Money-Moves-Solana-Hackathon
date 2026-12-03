import React, { useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, C, Card, Chip, Field, Notice, Rise, Row, Screen, TestMoneyTag, s } from "@/components/if/ui";
import { IfEvent, money, movesIf, pct } from "@/services/moves-if";

const WHEN = [
  { k: "1h", label: "1 hour", ms: 3600e3 },
  { k: "1d", label: "Tomorrow", ms: 24 * 3600e3 },
  { k: "3d", label: "3 days", ms: 3 * 24 * 3600e3 },
  { k: "1w", label: "1 week", ms: 7 * 24 * 3600e3 },
];

export default function NewBet() {
  const router = useRouter();
  const [mode, setMode] = useState<"PUBLIC" | "PERSONAL">("PUBLIC");
  const [events, setEvents] = useState<IfEvent[] | null>(null);
  const [leg, setLeg] = useState<string | null>(null);
  const [opponent, setOpponent] = useState("");
  const [referee, setReferee] = useState("");
  const [condition, setCondition] = useState("");
  const [stake, setStake] = useState("20");
  const [when, setWhen] = useState("1d");
  const [quote, setQuote] = useState<{ price: number; winsUsd: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    movesIf.events().then(setEvents).catch(() => setEvents([]));
  }, []);

  const stakeNum = Number(stake) || 0;
  useEffect(() => {
    setQuote(null);
    if (mode !== "PUBLIC" || !leg || stakeNum < 1) return;
    const t = setTimeout(() => movesIf.quote(leg, "yes", stakeNum).then(setQuote).catch(() => setQuote(null)), 300);
    return () => clearTimeout(t);
  }, [leg, stakeNum, mode]);

  const legInfo = useMemo(() => {
    for (const e of events ?? []) for (const l of e.legs) if (l.marketId === leg) return { e, l };
    return null;
  }, [events, leg]);

  const ready =
    stakeNum >= 1 && opponent.trim().length > 1 && (mode === "PUBLIC" ? !!leg : condition.trim().length >= 3);

  const place = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (mode === "PUBLIC") await movesIf.publicBet(leg!, opponent.trim(), stakeNum);
      else {
        const ms = WHEN.find((w) => w.k === when)!.ms;
        await movesIf.personalBet({ opponent: opponent.trim(), referee: referee.trim() || undefined, condition: condition.trim(), stake: stakeNum, deadline: new Date(Date.now() + ms) });
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace("/if" as any);
    } catch (e: any) {
      setErr(e.message);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Bet">
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 140, gap: 14 }} keyboardShouldPersistTaps="handled">
        <TestMoneyTag />
        <Rise>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Chip label="Match or price" sub="cash out any time" on={mode === "PUBLIC"} onPress={() => setMode("PUBLIC")} />
            <Chip label="Anything else" sub="with a referee" on={mode === "PERSONAL"} onPress={() => setMode("PERSONAL")} />
          </View>
        </Rise>

        {mode === "PUBLIC" ? (
          <>
            <Text style={s.label}>PICK YOUR SIDE</Text>
            {events == null ? <Text style={s.body}>Loading markets…</Text> : null}
            {events && events.length === 0 ? <Text style={s.body}>No open markets right now.</Text> : null}
            {(events ?? []).filter((e) => e.category !== "PEG").map((e, i) => (
              <Rise i={i} key={e.eventKey}>
                <Card style={{ gap: 10 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ color: C.text, fontSize: 15, fontFamily: "Inter_700Bold", flex: 1 }}>{e.title}</Text>
                    <Text style={[s.body, { fontSize: 12 }]}>{new Date(e.endsAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                    {e.legs.map((l) => (
                      <View key={l.marketId} style={{ flexBasis: "30%", flexGrow: 1 }}>
                        <Chip label={l.label} sub={pct(l.yes)} on={leg === l.marketId} onPress={() => setLeg(l.marketId)} />
                      </View>
                    ))}
                  </View>
                  <Text style={[s.body, { fontSize: 12 }]}>Settled from: {e.source}</Text>
                </Card>
              </Rise>
            ))}
          </>
        ) : (
          <>
            <Field label="What's the bet?" placeholder="Tolu delivers the logo by Friday" value={condition} onChangeText={setCondition} maxLength={140} />
            <Text style={s.label}>DECIDE BY</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {WHEN.map((w) => (
                <Chip key={w.k} label={w.label} on={when === w.k} onPress={() => setWhen(w.k)} />
              ))}
            </View>
            <Field label="Referee (optional)" placeholder="@ada" autoCapitalize="none" value={referee} onChangeText={setReferee} />
          </>
        )}

        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1.3 }}>
            <Field label="Against" placeholder="@tolu" autoCapitalize="none" value={opponent} onChangeText={setOpponent} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label={mode === "PUBLIC" ? "You put in ($)" : "Each puts in ($)"} keyboardType="decimal-pad" value={stake} onChangeText={setStake} />
          </View>
        </View>

        {mode === "PUBLIC" && legInfo ? (
          <Card>
            <Row k="Your side" v={legInfo.l.label} />
            <Row k="Odds now" v={pct(quote?.price ?? legInfo.l.yes)} />
            <Row k="If you're right" v={quote ? money(quote.winsUsd) : "…"} strong />
            <Text style={[s.body, { fontSize: 12.5, marginTop: 8 }]}>
              {opponent.trim() || "They"} takes the other side at today’s odds. Either of you can cash out before it ends.
            </Text>
          </Card>
        ) : null}
        {mode === "PERSONAL" ? (
          <Notice text="You both agree on the winner, or your referee decides. If nobody decides, you both get your money back." />
        ) : null}
        {err ? <Notice tone="error" text={err} /> : null}
      </ScrollView>
      <View style={{ position: "absolute", left: 18, right: 18, bottom: 28 }}>
        <Button label={busy ? "Placing…" : `Bet ${money(stakeNum)}`} onPress={place} busy={busy} disabled={!ready} icon="zap" />
      </View>
    </Screen>
  );
}
