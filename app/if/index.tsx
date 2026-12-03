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
import { Art, Body, HelpButton, IfScreen, Label, MONO, Note, OddsBar, Rise } from "@/components/if/ui";
import { PlayRow, playItems } from "@/components/if/play";
import { IfEvent, IfMine, isFinished, money, movesIf, pct } from "@/services/moves-if";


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

  const items = playItems(mine);
  const live = items.filter((i) => !isFinished(i.status));
  const recent = live.slice(0, 3);
  const atStake = live.reduce((n, i) => n + i.amount, 0);
  const won = (mine?.positions ?? []).filter((p) => p.kind !== "SHIELD").reduce((n, p) => n + (p.won || 0) + (p.cashed > p.stake ? p.cashed - p.stake : 0), 0);
  const wash: readonly [string, string] = isDark ? ["#1d3110", colors.card] : ["#dff3c4", colors.card];

  return (
    <IfScreen onRefresh={load} right={<HelpButton topic="if" />}>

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

      {/* The three most recent still open; the rest on Your calls */}
      <Label
        right={
          items.length ? (
            <Pressable onPress={() => router.push("/if/mine" as any)} hitSlop={8} style={s.seeAll}>
              <Text style={[s.seeAllText, { color: colors.primary }]}>See all{live.length > 3 ? ` ${live.length}` : ""}</Text>
              <Feather name="chevron-right" size={14} color={colors.primary} />
            </Pressable>
          ) : undefined
        }
      >
        IN PLAY
      </Label>
      {mine && recent.length === 0 ? (
        <View style={[s.empty, { borderColor: colors.border }]}>
          <Text style={[s.emptyTitle, { color: colors.foreground }]}>Nothing riding yet</Text>
          <Body style={{ fontSize: 13, textAlign: "center" }}>Back a call or reward a goal, and it shows here with where it stands.</Body>
        </View>
      ) : null}
      <View style={{ gap: 10 }}>
        {recent.map((it, i) => (
          <Rise i={i} key={it.key}>
            <PlayRow it={it} onPress={() => router.push(it.href as any)} />
          </Rise>
        ))}
      </View>
    </IfScreen>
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

  empty: { borderWidth: 1, borderStyle: "dashed", borderRadius: 22, padding: 22, alignItems: "center", gap: 6 },
  emptyTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },

  seeAll: { flexDirection: "row", alignItems: "center", gap: 2 },
  seeAllText: { fontSize: 12.5, fontFamily: "Inter_700Bold" },
});
