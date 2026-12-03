/**
 * Cover: paid if a dollar stablecoin slips below its line, settled from Pyth
 * on chain. Its own tile in Finance, beside Moves If.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { useColors } from "@/hooks/useColors";
import { useTheme } from "@/context/ThemeContext";
import { TokenLogo } from "@/components/TokenLogo";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, Art, Body, Group, HelpButton, IfScreen, Label, MONO, Note, OddsBar, Rise, Stat, Steps, useIfFlow } from "@/components/if/ui";
import { IfEvent, IfPosition, isFinished, money, movesIf, pct, statusLabel } from "@/services/moves-if";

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
            <Art kind="cover" size={140} opacity={isDark ? 0.18 : 0.24} />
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
                <TokenLogo symbol={coin} size={36} />
                <View style={[s.tick, { borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primary : "transparent" }]}>
                  {on ? <Feather name="check" size={12} color={colors.primaryForeground} /> : null}
                </View>
              </View>
              <Text style={[s.coinName, { color: colors.foreground }]}>{coin}</Text>
              <Text style={[s.coinLine, { color: colors.mutedForeground }]}>Below $0.97 by {shortDate(e.endsAt)}</Text>
              <View style={s.coinOdds}>
                <Text style={[s.coinPct, { color: colors.foreground }]}>{pct(l.yes)}</Text>
                <Text style={[s.coinPctK, { color: colors.mutedForeground }]}>chance</Text>
              </View>
              <OddsBar p={l.yes} />
            </Pressable>
          );
        })}
      </View>

      <Label>YOU PAY ONCE</Label>
      <AmountInput value={premium} onChange={setPremium} presets={[1, 3, 5, 10]} caption="USDC" />

      {chosen ? (
        <Group style={{ marginTop: 14 }}>
          <Stat k={`If ${chosen.coin} slips`} v={quote ? `You get ${money(quote.winsUsd)}` : "…"} strong />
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

      <Label>HOW IT WORKS</Label>
      <Steps
        steps={[
          { title: "You pay once", sub: "Pick a coin and how much. That’s the most it costs you." },
          { title: "The price is watched on chain", sub: "Pyth’s price feed decides. Nobody else can, us included." },
          { title: "It slips, you’re paid", sub: "Below $0.97 before the end, and the payout is yours. If it holds, the cover just ends." },
        ]}
      />
      <Note text="You can sell your cover back any time before it ends." icon="refresh-cw" />
    </IfScreen>
  );
}

const s = StyleSheet.create({
  hero: { marginTop: 8, borderRadius: 26, padding: 20, overflow: "hidden" },
  heroArt: { position: "absolute", right: -26, top: -20 },
  heroLabel: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.8 },
  heroValue: { fontSize: 44, lineHeight: 52, fontFamily: "Inter_800ExtraBold", letterSpacing: -2, marginTop: 6 },
  heroSub: { fontSize: 13, fontFamily: "Inter_500Medium", marginTop: 2 },
  heroFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 18, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  heroBalK: { fontSize: 12, fontFamily: "Inter_500Medium" },
  heroBal: { fontSize: 17, fontFamily: "Inter_800ExtraBold", marginTop: 2 },
  tap: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },

  coins: { flexDirection: "row", gap: 12 },
  coin: { flex: 1, minWidth: 0, borderRadius: 22, padding: 16, borderWidth: 1.5 },
  coinTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  tick: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  coinName: { fontSize: 20, fontFamily: "Inter_800ExtraBold", letterSpacing: -0.5, marginTop: 12 },
  coinLine: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2 },
  coinOdds: { flexDirection: "row", alignItems: "baseline", gap: 5, marginTop: 14 },
  coinPct: { fontSize: 18, fontFamily: "Inter_800ExtraBold" },
  coinPctK: { fontSize: 12, fontFamily: "Inter_500Medium" },

  held: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 14 },
  heldTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },
  heldSub: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 3 },
  heldAmt: { fontSize: 15, fontFamily: "Inter_800ExtraBold" },
  heldStatus: { fontSize: 11.5, fontFamily: "Inter_600SemiBold", marginTop: 4 },
});
