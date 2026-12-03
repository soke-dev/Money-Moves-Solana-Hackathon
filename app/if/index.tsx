/**
 * Moves If home: your balance and what's riding on it, ways to start, the
 * calls open right now (tap a side to back it), and everything in play.
 */
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useColors } from "@/hooks/useColors";
import { useTheme } from "@/context/ThemeContext";
import { Art, Body, IfScreen, Label, MONO, Note, OddsBar, Rise } from "@/components/if/ui";
import { IfEvent, IfMine, isFinished, money, movesIf, pct, statusLabel } from "@/services/moves-if";

type Item = { key: string; href: string; title: string; people: string[]; sub: string; amount: number; status: string };

const START = [
  { kind: "call" as const, href: "/if/bet", title: "Back a call", body: "Pick a side on a match or a price, and sell it back any time before the end." },
  { kind: "friends" as const, href: "/if/bet?mode=friends", title: "Settle it with a friend", body: "Anything you two disagree on. Agree on the winner, or let a referee decide." },
  { kind: "reward" as const, href: "/if/reward", title: "Reward a goal", body: "Lock money for someone. It’s theirs the moment they pull it off." },
];

export default function MovesIfHome() {
  const colors = useColors();
  const { isDark } = useTheme();
  const router = useRouter();
  const [mine, setMine] = useState<IfMine | null>(null);
  const [events, setEvents] = useState<IfEvent[]>([]);
  const [bal, setBal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const [m, b, e] = await Promise.all([movesIf.mine(), movesIf.balance(), movesIf.events().catch(() => [] as IfEvent[])]);
      setMine(m);
      setBal(b.usd);
      setEvents(e.filter((x) => x.category !== "PEG"));
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Couldn’t load Moves If. Pull down to try again.");
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const refill = async () => {
    setBusy(true);
    setErr(null);
    try {
      setBal((await movesIf.topUp()).usd);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Couldn’t refill right now.");
    } finally {
      setBusy(false);
    }
  };

  const items: Item[] = [
    ...(mine?.bets ?? []).map((b) => ({
      key: `b-${b.id}`,
      href: `/if/detail?kind=bet&id=${b.id}`,
      title: b.condition,
      people: [b.creator, b.opponent],
      sub: b.role === "referee" ? "You’re the referee" : b.kind === "PUBLIC" ? "On a market" : "Between friends",
      amount: b.stake,
      status: b.status,
    })),
    ...(mine?.rewards ?? []).map((r) => ({
      key: `r-${r.id}`,
      href: `/if/detail?kind=reward&id=${r.id}`,
      title: r.condition,
      people: [r.sender, r.recipient],
      sub: r.role === "recipient" ? "Reward for you" : r.role === "referee" ? "You’re the referee" : "Reward",
      amount: r.amount,
      status: r.status,
    })),
  ];
  const live = items.filter((i) => !isFinished(i.status));
  const done = items.filter((i) => isFinished(i.status));
  const atStake = live.reduce((n, i) => n + i.amount, 0);
  const won = (mine?.positions ?? []).filter((p) => p.kind !== "SHIELD").reduce((n, p) => n + (p.won || 0) + (p.cashed > p.stake ? p.cashed - p.stake : 0), 0);
  const wash: readonly [string, string] = isDark ? ["#1d3110", colors.card] : ["#dff3c4", colors.card];

  return (
    <IfScreen onRefresh={load}>

      {/* Balance, and what's riding on it */}
      <Rise i={1}>
        <LinearGradient colors={wash} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <Text style={[s.heroLabel, { color: colors.mutedForeground }]}>BALANCE</Text>
          <View style={s.heroRow}>
            <Text style={[s.heroValue, { color: colors.foreground }]} numberOfLines={1} adjustsFontSizeToFit>
              {bal == null ? "…" : money(bal)}
            </Text>
            {/* Refill to $200 */}
            <Pressable
              onPress={refill}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Refill to $200"
              hitSlop={6}
              style={({ pressed }) => [s.tap, { backgroundColor: colors.foreground }, (pressed || busy) && { opacity: 0.6 }]}
            >
              <MaterialCommunityIcons name="faucet" size={22} color={colors.background} />
            </Pressable>
          </View>
          <View style={[s.stats, { borderTopColor: colors.border }]}>
            {[
              { k: "In play", v: String(live.length) },
              { k: "At stake", v: money(atStake) },
              { k: "Won", v: money(won) },
            ].map((x, i) => (
              <View key={x.k} style={[s.stat, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}>
                <Text style={[s.statV, { color: colors.foreground }]} numberOfLines={1}>
                  {x.v}
                </Text>
                <Text style={[s.statK, { color: colors.mutedForeground }]}>{x.k}</Text>
              </View>
            ))}
          </View>
        </LinearGradient>
      </Rise>

      {err ? <Note tone="error" text={err} /> : null}

      {/* Ways to start, one a row */}
      <Label>START SOMETHING</Label>
      <View style={{ gap: 10 }}>
        {START.map((c, i) => (
          <Rise i={i + 2} key={c.title}>
            <Pressable onPress={() => router.push(c.href as any)} style={({ pressed }) => [s.start, { backgroundColor: colors.card }, pressed && { opacity: 0.8 }]}>
              <Art kind={c.kind} size={44} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[s.startTitle, { color: colors.foreground }]} numberOfLines={1}>
                  {c.title}
                </Text>
                <Text style={[s.startBody, { color: colors.mutedForeground }]} numberOfLines={2}>
                  {c.body}
                </Text>
              </View>
              <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
            </Pressable>
          </Rise>
        ))}
      </View>

      {/* Calls open right now: tap a side to back it */}
      {events.length ? (
        <>
          <Label>OPEN CALLS</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail} style={s.railWrap}>
            {events.slice(0, 8).map((e) => (
              <View key={e.eventKey} style={[s.market, { backgroundColor: colors.card }]}>
                <Text style={[s.marketWhen, { color: colors.primary }]}>{new Date(e.endsAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }).toUpperCase()}</Text>
                <Text style={[s.marketTitle, { color: colors.foreground }]} numberOfLines={2}>
                  {e.title}
                </Text>
                <View style={{ gap: 12, marginTop: 12 }}>
                  {e.legs.slice(0, 3).map((l) => (
                    <Pressable key={l.marketId} onPress={() => router.push(`/if/bet?leg=${l.marketId}` as any)} style={({ pressed }) => pressed && { opacity: 0.6 }}>
                      <View style={s.legRow}>
                        <Text style={[s.legLabel, { color: colors.foreground }]} numberOfLines={1}>
                          {l.label}
                        </Text>
                        <Text style={[s.legPct, { color: colors.foreground }]}>{pct(l.yes)}</Text>
                      </View>
                      <OddsBar p={l.yes} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        </>
      ) : null}

      {/* Everything in play */}
      <Label right={live.length ? <Text style={[s.count, { color: colors.mutedForeground }]}>{live.length}</Text> : undefined}>IN PLAY</Label>
      {mine && live.length === 0 ? (
        <View style={[s.empty, { borderColor: colors.border }]}>
          <Text style={[s.emptyTitle, { color: colors.foreground }]}>Nothing riding yet</Text>
          <Body style={{ fontSize: 13, textAlign: "center" }}>Back a call or reward a goal, and it shows here with where it stands.</Body>
        </View>
      ) : null}
      <View style={{ gap: 10 }}>
        {live.map((it, i) => (
          <Rise i={i} key={it.key}>
            <PlayRow it={it} onPress={() => router.push(it.href as any)} />
          </Rise>
        ))}
      </View>

      {done.length ? (
        <>
          <Label>FINISHED</Label>
          <View style={{ gap: 10 }}>
            {done.map((it) => (
              <PlayRow key={it.key} it={it} onPress={() => router.push(it.href as any)} quiet />
            ))}
          </View>
        </>
      ) : null}
    </IfScreen>
  );
}

/** One thing in play: who's in it, what it is, the money and where it stands. */
function PlayRow({ it, onPress, quiet }: { it: Item; onPress: () => void; quiet?: boolean }) {
  const colors = useColors();
  const good = ["ACTIVE", "OPEN", "WON", "PAID", "COLLECTED"].includes(it.status);
  const warn = ["INVITED", "CLAIMED", "DISPUTED"].includes(it.status);
  const tone = good ? colors.primary : warn ? colors.warning : colors.mutedForeground;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.play, { backgroundColor: colors.card, opacity: quiet ? 0.75 : 1 }, pressed && { opacity: 0.7 }]}>
      <View style={s.faces}>
        {it.people.slice(0, 2).map((p, i) => (
          <View key={i} style={[s.face, { backgroundColor: i ? colors.muted : colors.primary, borderColor: colors.card, marginLeft: i ? -10 : 0 }]}>
            <Text style={[s.faceText, { color: i ? colors.foreground : colors.primaryForeground }]}>{p.replace("@", "").charAt(0).toUpperCase()}</Text>
          </View>
        ))}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.playTitle, { color: colors.foreground }]} numberOfLines={1}>
          {it.title}
        </Text>
        <Text style={[s.playSub, { color: colors.mutedForeground }]} numberOfLines={1}>
          {it.people.join(" · ")} · {it.sub}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={[s.playAmt, { color: colors.foreground }]}>{money(it.amount)}</Text>
        <View style={s.chip}>
          <View style={[s.chipDot, { backgroundColor: tone }]} />
          <Text style={[s.chipText, { color: tone }]}>{statusLabel(it.status)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  hero: { marginTop: 8, borderRadius: 26, padding: 20, overflow: "hidden" },
  heroArt: { position: "absolute", right: -30, top: -26 },
  heroLabel: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.8 },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 6 },
  heroValue: { flex: 1, fontSize: 44, lineHeight: 52, fontFamily: "Inter_800ExtraBold", letterSpacing: -2 },
  tap: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  stats: { flexDirection: "row", marginTop: 18, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  stat: { flex: 1, paddingHorizontal: 10 },
  statV: { fontSize: 17, fontFamily: "Inter_800ExtraBold", letterSpacing: -0.4 },
  statK: { fontSize: 12, fontFamily: "Inter_500Medium", marginTop: 2 },

  railWrap: { marginHorizontal: -16 },
  rail: { gap: 12, paddingHorizontal: 16 },
  start: { flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 14 },
  startTitle: { fontSize: 16, fontFamily: "Inter_700Bold", letterSpacing: -0.2 },
  startBody: { fontSize: 13, lineHeight: 18, fontFamily: "Inter_400Regular", marginTop: 3 },

  market: { width: 232, borderRadius: 22, padding: 16 },
  marketWhen: { fontFamily: MONO, fontSize: 10, letterSpacing: 1.2 },
  marketTitle: { fontSize: 16, lineHeight: 21, fontFamily: "Inter_700Bold", marginTop: 6, minHeight: 42 },
  legRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  legLabel: { flex: 1, fontSize: 13.5, fontFamily: "Inter_600SemiBold" },
  legPct: { fontSize: 13.5, fontFamily: "Inter_700Bold" },

  count: { fontFamily: MONO, fontSize: 10.5 },
  empty: { borderWidth: 1, borderStyle: "dashed", borderRadius: 22, padding: 22, alignItems: "center", gap: 6 },
  emptyTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },

  play: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 14 },
  faces: { flexDirection: "row", width: 52 },
  face: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  faceText: { fontSize: 12.5, fontFamily: "Inter_800ExtraBold" },
  playTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },
  playSub: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 3 },
  playAmt: { fontSize: 15, fontFamily: "Inter_800ExtraBold" },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 4 },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { fontSize: 11.5, fontFamily: "Inter_600SemiBold" },
});
