/**
 * Cover: paid if a dollar stablecoin slips below its line, settled from Pyth
 * on chain. Its own tile in Finance, beside Moves If.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { useColors } from "@/hooks/useColors";
import { useTheme } from "@/context/ThemeContext";
import { TokenLogo } from "@/components/TokenLogo";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, Art, Body, Group, HelpButton, IfScreen, Label, MONO, Note, OddsBar, Rise, Stat, Steps, useIfFlow, useReveal } from "@/components/if/ui";
import { IfEvent, IfPosition, isFinished, money, movesIf, pct, statusLabel } from "@/services/moves-if";

/** The slip we show the sums for: a coin trading at 90 cents. */
const SLIP_TO = 0.9;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });

export default function Cover() {
  const flow = useIfFlow();
  const router = useRouter();
  const colors = useColors();
  const { isDark } = useTheme();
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

  // How much of the coin they hold, and the cover that would pay back a slip to $0.90 on it.
  const params = useLocalSearchParams<{ hold?: string }>();
  const [holding, setHolding] = useState(params.hold ?? "");
  const [match, setMatch] = useState<{ pay: number; gets: number; full: boolean } | null>(null);
  const holdNum = Number(holding) || 0;
  const loss = holdNum * (1 - SLIP_TO);
  useEffect(() => {
    setMatch(null);
    if (!pick || loss < 1) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        // The payout grows with what you pay but not in a straight line (each buy
        // moves the price), so search for the smallest amount that covers the loss.
        const cap = Math.max(0.5, Math.min(bal ?? 200, 200));
        let lo = 0.5;
        let hi = cap;
        let best = await movesIf.quote(pick, "yes", hi);
        if (best.winsUsd < loss) {
          if (live) setMatch({ pay: hi, gets: best.winsUsd, full: false });
          return;
        }
        for (let i = 0; i < 7; i++) {
          const mid = Math.round(((lo + hi) / 2) * 100) / 100;
          const q = await movesIf.quote(pick, "yes", mid);
          if (q.winsUsd >= loss) {
            hi = mid;
            best = q;
          } else lo = mid;
          if (hi - lo < 0.05) break;
        }
        if (live) setMatch({ pay: Math.ceil(hi * 100) / 100, gets: best.winsUsd, full: true });
      } catch {}
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [pick, loss, bal]);

  const p = Number(premium) || 0;
  useEffect(() => {
    setQuote(null);
    if (!pick || p < 0.5) return;
    const t = setTimeout(() => movesIf.quote(pick, "yes", p).then(setQuote).catch(() => setQuote(null)), 300);
    return () => clearTimeout(t);
  }, [pick, p]);

  if (flow.view) return <>{flow.view}</>;

  const coins = (events ?? []).flatMap((e) => e.legs.map((l) => ({ e, l, coin: l.label.split(" ")[0] })));
  const chosen = coins.find((x) => x.l.marketId === pick);
  const open = (held ?? []).filter((h) => !isFinished(h.status));
  const covered = open.reduce((n, h) => n + h.ifRight, 0);
  const wash: readonly [string, string] = isDark ? ["#1d3110", colors.card] : ["#dff3c4", colors.card];

  const buy = () => {
    if (!pick || p < 0.5 || !chosen) return;
    void flow.start({
      amount: p,
      to: `${chosen.coin} cover`,
      dest: { label: "Cover", icon: "key" },
      action: () => movesIf.shield(pick, p),
      headline: "You’re covered",
      sub: quote ? `${money(quote.winsUsd)} if ${chosen.coin} drops below $0.97 before ${shortDate(chosen.e.endsAt)}` : chosen.l.label,
      rows: [{ icon: "pulse-outline", label: "Settles from", value: "Pyth price on chain" }],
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
      onRefresh={loadMine}
      right={<HelpButton topic="cover" />}
      footer={<SlideToConfirm label={pick && p >= 0.5 ? `Slide to cover for ${money(p)}` : !pick ? "Pick a coin first" : "Add an amount"} onConfirm={buy} disabled={!pick || p < 0.5} resetKey={slideKey} />}
    >

      {/* What you're covered for */}
      <Rise i={1}>
        <LinearGradient colors={wash} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <View style={s.heroArt} pointerEvents="none">
            <Art kind="cover" size={104} opacity={isDark ? 0.18 : 0.24} />
          </View>
          <Text style={[s.heroLabel, { color: colors.mutedForeground }]}>COVERED</Text>
          <Text style={[s.heroValue, { color: colors.foreground }]} numberOfLines={1} adjustsFontSizeToFit>
            {money(covered)}
          </Text>
          <Text style={[s.heroSub, { color: colors.mutedForeground }]}>
            {open.length ? `Paid out if a coin slips, across ${open.length} cover${open.length === 1 ? "" : "s"}` : "Nothing covered yet"}
          </Text>
          <View style={[s.heroFoot, { borderTopColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.heroBalK, { color: colors.mutedForeground }]}>Balance</Text>
              <Text style={[s.heroBal, { color: colors.foreground }]}>{bal == null ? "…" : money(bal)}</Text>
              <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: "Inter_500Medium", color: colors.mutedForeground, marginTop: 2 }}>Practice money, for testing</Text>
            </View>
            {/* Refill to $200 */}
            <Pressable
              onPress={refill}
              disabled={refilling}
              accessibilityRole="button"
              accessibilityLabel="Refill to $200"
              hitSlop={6}
              style={({ pressed }) => [s.tap, { backgroundColor: colors.foreground }, (pressed || refilling) && { opacity: 0.6 }]}
            >
              <MaterialCommunityIcons name="faucet" size={20} color={colors.background} />
            </Pressable>
          </View>
        </LinearGradient>
      </Rise>

      {/* The coins */}
      <Label>PICK A COIN</Label>
      {events == null ? <Body>Loading…</Body> : null}
      {events && events.length === 0 ? <Body>No cover open right now.</Body> : null}
      <View style={s.coins}>
        {coins.map(({ e, l, coin }) => {
          const on = pick === l.marketId;
          return (
            <Pressable
              key={l.marketId}
              onPress={() => setPick(l.marketId)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={[s.coin, { backgroundColor: colors.card, borderColor: on ? colors.primary : "transparent" }]}
            >
              <View style={s.coinTop}>
                <TokenLogo symbol={coin} size={24} />
                <Text style={[s.coinName, { color: colors.foreground }]}>{coin}</Text>
                <View style={[s.tick, { borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primary : "transparent" }]}>
                  {on ? <Feather name="check" size={11} color={colors.primaryForeground} /> : null}
                </View>
              </View>
              <Text style={[s.coinLine, { color: colors.mutedForeground }]} numberOfLines={1}>
                <Text style={{ color: colors.foreground, fontFamily: "Inter_700Bold" }}>{pct(l.yes)}</Text> chance · by {shortDate(e.endsAt)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {chosen ? (
        <>
          <Label>{`HOW MUCH ${chosen.coin} DO YOU HOLD?`}</Label>
          <Group>
            <HoldInput coin={chosen.coin} value={holding} onChange={setHolding} />
            {loss >= 1 ? <Stat k={`If it slips to $${SLIP_TO.toFixed(2)}`} v={`you lose ${money(loss)}`} /> : null}
            {loss >= 1 ? (
              <Stat k={match?.full === false ? "Most you can cover" : "To get it back"} v={match ? `pay ${money(match.pay)}` : "Working it out…"} strong />
            ) : null}
          </Group>
          {match && loss >= 1 ? (
            <Pressable onPress={() => setPremium(match.pay.toFixed(2))} style={({ pressed }) => [s.useBtn, { borderColor: colors.primary }, pressed && { opacity: 0.7 }]}>
              <Text style={[s.useText, { color: colors.primary }]}>
                Use {money(match.pay)} · pays {money(match.gets)}
              </Text>
            </Pressable>
          ) : (
            <Body style={{ fontSize: 12.5, marginTop: 8, paddingHorizontal: 4 }}>Tell us what you hold and we’ll work out the cover that pays back a slip.</Body>
          )}
        </>
      ) : null}

      <Label>YOU PAY ONCE</Label>
      <AmountInput value={premium} onChange={setPremium} presets={[1, 3, 5, 10]} caption="USDC" />

      {chosen ? (
        <Group style={{ marginTop: 14 }}>
          <Stat k={`If ${chosen.coin} slips`} v={quote ? `You get ${money(quote.winsUsd)}` : "…"} strong />
          {quote ? <Stat k="Covers" v={`${money(quote.winsUsd / (1 - SLIP_TO))} of ${chosen.coin}`} /> : null}
          <Stat k="If it holds" v="Nothing more to pay" />
          <Stat k="Covered until" v={shortDate(chosen.e.endsAt)} />
        </Group>
      ) : null}

      {held && held.length ? (
        <>
          <Label>YOUR COVER</Label>
          <View style={{ gap: 10 }}>
            {held.map((h) => (
              <Pressable key={h.id} onPress={() => router.push(`/if/detail?kind=position&id=${h.id}` as any)} style={({ pressed }) => [s.held, { backgroundColor: colors.card }, pressed && { opacity: 0.7 }]}>
                <TokenLogo symbol={h.title.split(" ")[0]} size={30} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[s.heldTitle, { color: colors.foreground }]} numberOfLines={1}>
                    {h.title}
                  </Text>
                  <Text style={[s.heldSub, { color: colors.mutedForeground }]}>
                    {money(h.stake)} paid · until {shortDate(h.endsAt)}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[s.heldAmt, { color: colors.foreground }]}>{money(h.ifRight)}</Text>
                  <Text style={[s.heldStatus, { color: h.status === "OPEN" || h.status === "WON" ? colors.primary : colors.mutedForeground }]}>{h.status === "OPEN" ? "Covered" : statusLabel(h.status)}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

    </IfScreen>
  );
}

/** What they hold, typed in; scrolls itself above the keyboard. */
function HoldInput({ coin, value, onChange }: { coin: string; value: string; onChange: (v: string) => void }) {
  const colors = useColors();
  const reveal = useReveal();
  const ref = useRef<TextInput>(null);
  return (
    <View style={s.holdRow}>
      <Text style={[s.holdSign, { color: colors.mutedForeground }]}>$</Text>
      <TextInput
        ref={ref}
        onFocus={() => reveal(ref)}
        value={value}
        onChangeText={(t) => onChange(t.replace(/[^0-9.]/g, ""))}
        keyboardType="decimal-pad"
        placeholder="800"
        placeholderTextColor={colors.mutedForeground + "99"}
        style={[s.holdInput, { color: colors.foreground }]}
        accessibilityLabel={`How much ${coin} you hold`}
      />
      <Text style={[s.holdCoin, { color: colors.mutedForeground }]}>{coin}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  hero: { marginTop: 8, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 16, overflow: "hidden" },
  heroArt: { position: "absolute", right: -26, top: -20 },
  heroLabel: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.8 },
  heroValue: { fontSize: 34, lineHeight: 40, fontFamily: "Inter_800ExtraBold", letterSpacing: -1.4, marginTop: 4 },
  heroSub: { fontSize: 13, fontFamily: "Inter_500Medium", marginTop: 2 },
  heroFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  heroBalK: { fontSize: 12, fontFamily: "Inter_500Medium" },
  heroBal: { fontSize: 17, fontFamily: "Inter_800ExtraBold", marginTop: 2 },
  tap: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },

  coins: { flexDirection: "row", gap: 12 },
  coin: { flex: 1, minWidth: 0, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1.5 },
  coinTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  tick: { marginLeft: "auto", width: 20, height: 20, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  coinName: { fontSize: 16, fontFamily: "Inter_800ExtraBold", letterSpacing: -0.3 },
  coinLine: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 7 },
  coinOdds: { flexDirection: "row", alignItems: "baseline", gap: 5, marginTop: 14 },
  coinPct: { fontSize: 18, fontFamily: "Inter_800ExtraBold" },
  coinPctK: { fontSize: 12, fontFamily: "Inter_500Medium" },

  holdRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8 },
  holdSign: { fontSize: 22, fontFamily: "Inter_700Bold", marginRight: 4 },
  holdInput: { flex: 1, fontSize: 26, fontFamily: "Inter_800ExtraBold", paddingVertical: 6 },
  holdCoin: { fontSize: 14, fontFamily: "Inter_700Bold" },
  useBtn: { alignSelf: "flex-start", marginTop: 10, borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 16, height: 36, justifyContent: "center" },
  useText: { fontSize: 13.5, fontFamily: "Inter_700Bold" },
  held: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 14 },
  heldTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },
  heldSub: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 3 },
  heldAmt: { fontSize: 15, fontFamily: "Inter_800ExtraBold" },
  heldStatus: { fontSize: 11.5, fontFamily: "Inter_600SemiBold", marginTop: 4 },
});
