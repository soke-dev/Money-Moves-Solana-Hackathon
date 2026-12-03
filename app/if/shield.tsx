import React, { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, C, Card, Chip, Field, Notice, Rise, Row, Screen, TestMoneyTag, s } from "@/components/if/ui";
import { IfEvent, money, movesIf, pct } from "@/services/moves-if";

export default function Shield() {
  const router = useRouter();
  const [events, setEvents] = useState<IfEvent[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [premium, setPremium] = useState("3");
  const [quote, setQuote] = useState<{ price: number; winsUsd: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    movesIf
      .events()
      .then((e) => {
        const peg = e.filter((x) => x.category === "PEG");
        setEvents(peg);
        if (peg[0]?.legs[0]) setPick(peg[0].legs[0].marketId);
      })
      .catch(() => setEvents([]));
  }, []);
  const p = Number(premium) || 0;
  useEffect(() => {
    setQuote(null);
    if (!pick || p < 0.5) return;
    const t = setTimeout(() => movesIf.quote(pick, "yes", p).then(setQuote).catch(() => setQuote(null)), 300);
    return () => clearTimeout(t);
  }, [pick, p]);

  const buy = async () => {
    setErr(null);
    setBusy(true);
    try {
      await movesIf.shield(pick!, p);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace("/if" as any);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const ev = events?.find((e) => e.legs.some((l) => l.marketId === pick));
  return (
    <Screen title="Shield">
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 140, gap: 14 }}>
        <TestMoneyTag />
        <Rise>
          <Text style={s.h1}>Cover for your stablecoins</Text>
          <Text style={[s.body, { marginTop: 6 }]}>Stablecoins can lose their dollar peg. A shield pays you if yours does, settled on its own from the Pyth price feed.</Text>
        </Rise>
        {events == null ? <Text style={s.body}>Loading cover…</Text> : null}
        {events && events.length === 0 ? <Text style={s.body}>No cover open right now.</Text> : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(events ?? []).flatMap((e) => e.legs.map((l) => ({ e, l }))).map(({ e, l }) => (
            <Chip key={l.marketId} label={l.label} sub={`odds ${pct(l.yes)}`} on={pick === l.marketId} onPress={() => setPick(l.marketId)} />
          ))}
        </View>
        <Field label="You pay ($)" keyboardType="decimal-pad" value={premium} onChangeText={setPremium} />
        {pick ? (
          <Card>
            <Row k="If it happens you get" v={quote ? money(quote.winsUsd) : "…"} strong />
            <Row k="Odds now" v={pct(quote?.price ?? null)} />
            <Row k="Covered until" v={ev ? new Date(ev.endsAt).toLocaleDateString([], { day: "numeric", month: "short" }) : ""} />
            <Text style={[s.body, { fontSize: 12.5, marginTop: 8, color: C.dim }]}>Settled from: {ev?.source}</Text>
          </Card>
        ) : null}
        {err ? <Notice tone="error" text={err} /> : null}
      </ScrollView>
      <View style={{ position: "absolute", left: 18, right: 18, bottom: 28 }}>
        <Button label={busy ? "Covering…" : `Shield for ${money(p)}`} onPress={buy} busy={busy} disabled={!pick || p < 0.5} icon="shield" />
      </View>
    </Screen>
  );
}
