/** Cover: paid if a dollar stablecoin slips below its line, settled from Pyth on chain. */
import React, { useEffect, useState } from "react";
import { View, StyleSheet } from "react-native";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, Art, Body, Group, IfScreen, Label, ListRow, Note, OddsBar, Rise, Stat, useIfFlow } from "@/components/if/ui";
import { IfEvent, money, movesIf, pct } from "@/services/moves-if";

export default function Cover() {
  const flow = useIfFlow();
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
        <View style={s.hero}>
          <Body style={{ flex: 1 }}>A dollar coin can slip off its peg. Cover pays you if yours drops below $0.97, settled on its own from the price on chain.</Body>
          <Art kind="cover" size={84} opacity={0.9} />
        </View>
      </Rise>

      <Label>COVER</Label>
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
  hero: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 14 },
});
