/**
 * Cover: paid if a dollar stablecoin slips below its line, settled from Pyth
 * on chain. Its own tile in Finance, beside Moves If; what you hold shows here.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View, StyleSheet } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useColors } from "@/hooks/useColors";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, Art, Body, Group, IfScreen, Label, ListRow, MONO, Note, OddsBar, PracticeTag, Rise, Stat, useIfFlow } from "@/components/if/ui";
import { IfEvent, IfPosition, isFinished, money, movesIf, pct, statusLabel } from "@/services/moves-if";

export default function Cover() {
  const flow = useIfFlow();
  const router = useRouter();
  const colors = useColors();
  const [held, setHeld] = useState<IfPosition[] | null>(null);
  const [bal, setBal] = useState<number | null>(null);
  const [refilling, setRefilling] = useState(false);
  const [events, setEvents] = useState<IfEvent[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [premium, setPremium] = useState("3");
  const [quote, setQuote] = useState<{ price: number; winsUsd: number } | null>(null);
  const [slideKey, setSlideKey] = useState(0);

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
  const loadMine = useCallback(async () => {
    try {
      const [m, b] = await Promise.all([movesIf.mine(), movesIf.balance()]);
      setHeld(m.positions.filter((x) => x.kind === "SHIELD"));
      setBal(b.usd);
    } catch {}
  }, []);
  useFocusEffect(
    useCallback(() => {
      void loadMine();
    }, [loadMine]),
  );
  const refill = async () => {
    setRefilling(true);
    try {
      setBal((await movesIf.topUp()).usd);
    } catch {
    } finally {
      setRefilling(false);
    }
  };

  const p = Number(premium) || 0;
  useEffect(() => {
    setQuote(null);
    if (!pick || p < 0.5) return;
    const t = setTimeout(() => movesIf.quote(pick, "yes", p).then(setQuote).catch(() => setQuote(null)), 300);
    return () => clearTimeout(t);
  }, [pick, p]);

  if (flow.view) return <>{flow.view}</>;

  const legs = (events ?? []).flatMap((e) => e.legs.map((l) => ({ e, l })));
  const chosen = legs.find((x) => x.l.marketId === pick);
  const until = chosen ? new Date(chosen.e.endsAt).toLocaleDateString([], { day: "numeric", month: "short" }) : "";
  const coin = chosen?.l.label.split(" ")[0] ?? "";

  const buy = () => {
    if (!pick || p < 0.5) return;
    void flow.start({
      amount: p,
      to: `${coin} cover`,
      dest: { label: "Cover", icon: "key" },
      action: () => movesIf.shield(pick, p),
      headline: "You’re covered",
      sub: quote ? `${money(quote.winsUsd)} if ${chosen?.l.label.toLowerCase()} before ${until}` : chosen?.l.label,
      rows: [{ icon: "pulse-outline", label: "Settles from", value: chosen?.e.source ?? "Pyth price" }],
      // Back to this screen, where the new cover now shows.
      done: () => {
        flow.reset();
        void loadMine();
      },
    });
    setSlideKey((k) => k + 1);
  };

  return (
    <IfScreen
      eyebrow="STABLECOIN COVER"
      title="Cover your dollars"
      footer={<SlideToConfirm label={pick && p >= 0.5 ? `Slide to cover for ${money(p)}` : !pick ? "Pick a coin first" : "Add an amount"} onConfirm={buy} disabled={!pick || p < 0.5} resetKey={slideKey} />}
    >
      <Rise i={1}>
        <View style={s.bal}>
          <Text style={[s.balText, { color: colors.mutedForeground }]}>
            PRACTICE BALANCE <Text style={{ color: colors.foreground }}>{bal == null ? "…" : money(bal)}</Text>
          </Text>
          <Pressable onPress={refill} disabled={refilling} hitSlop={8}>
            <Text style={[s.refill, { color: colors.primary }]}>{refilling ? "Refilling…" : "Refill to $200"}</Text>
          </Pressable>
        </View>
        <View style={{ marginTop: 10 }}>
          <PracticeTag />
        </View>
        <View style={s.hero}>
          <Body style={{ flex: 1 }}>A dollar coin can slip off its peg. Cover pays you if yours drops below $0.97, settled on its own from the price on chain.</Body>
          <Art kind="cover" size={84} opacity={0.9} />
        </View>
      </Rise>

      {held && held.length ? (
        <>
          <Label>YOUR COVER</Label>
          <Group>
            {held.map((h) => (
              <ListRow
                key={h.id}
                icon="shield"
                title={h.title}
                sub={isFinished(h.status) ? statusLabel(h.status) : `Pays ${money(h.ifRight)} if it happens`}
                right={money(h.stake)}
                rightSub={statusLabel(h.status)}
                rightTone={h.status === "OPEN" || h.status === "WON" ? "good" : "muted"}
                onPress={() => router.push(`/if/detail?kind=position&id=${h.id}` as any)}
              />
            ))}
          </Group>
        </>
      ) : null}

      <Label>NEW COVER</Label>
      {events == null ? <Body>Finding cover…</Body> : null}
      {events && events.length === 0 ? <Body>No cover open right now.</Body> : null}
      {legs.length ? (
        <Group>
          {legs.map(({ e, l }) => (
            <ListRow key={l.marketId} title={l.label} sub={`Until ${new Date(e.endsAt).toLocaleDateString([], { day: "numeric", month: "short" })}`} selected={pick === l.marketId} onPress={() => setPick(l.marketId)} right={pct(l.yes)} rightSub="chance">
              <OddsBar p={l.yes} />
            </ListRow>
          ))}
        </Group>
      ) : null}

      <Label>YOU PAY</Label>
      <AmountInput value={premium} onChange={setPremium} presets={[1, 3, 5, 10]} caption="TEST USDC, ONCE" />

      {chosen ? (
        <Group style={{ marginTop: 14 }}>
          <Stat k={`If ${coin} slips`} v={quote ? `You get ${money(quote.winsUsd)}` : "…"} strong />
          <Stat k="If it holds" v="Nothing more to pay" />
          <Stat k="Covered until" v={until} />
        </Group>
      ) : null}
      <Note text="Settles itself from the Pyth price on chain. Nobody decides it, us included. You can sell your cover early." icon="activity" />
    </IfScreen>
  );
}

const s = StyleSheet.create({
  hero: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16 },
  bal: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 14 },
  balText: { fontFamily: MONO, fontSize: 11, letterSpacing: 1.2 },
  refill: { fontSize: 13, fontFamily: "Inter_700Bold" },
});
