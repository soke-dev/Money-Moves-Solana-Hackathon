/**
 * Moves If: money that moves when something happens.
 * The practice balance, the three things you can do, and everything in play.
 */
import React, { useCallback, useState } from "react";
import { Pressable, Text, View, StyleSheet } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useColors } from "@/hooks/useColors";
import { Art, Body, Group, IfScreen, Label, ListRow, MONO, Note, PracticeTag, Rise, Tile } from "@/components/if/ui";
import { IfMine, isFinished, money, movesIf, statusLabel } from "@/services/moves-if";

type Item = { key: string; href: string; icon: "zap" | "users" | "flag" | "shield"; title: string; sub: string; right: string; status: string };

export default function MovesIfHome() {
  const colors = useColors();
  const router = useRouter();
  const [mine, setMine] = useState<IfMine | null>(null);
  const [bal, setBal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const [m, b] = await Promise.all([movesIf.mine(), movesIf.balance()]);
      setMine(m);
      setBal(b.usd);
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
      icon: (b.kind === "PUBLIC" ? "zap" : "users") as Item["icon"],
      title: b.condition,
      sub: b.role === "referee" ? `You’re the referee · ${b.creator} and ${b.opponent}` : `${b.creator} and ${b.opponent}`,
      right: money(b.stake),
      status: b.status,
    })),
    ...(mine?.rewards ?? []).map((r) => ({
      key: `r-${r.id}`,
      href: `/if/detail?kind=reward&id=${r.id}`,
      icon: "flag" as const,
      title: r.condition,
      sub: r.role === "recipient" ? `Reward from ${r.sender}` : r.role === "referee" ? `You’re the referee · for ${r.recipient}` : `Reward for ${r.recipient}`,
      right: money(r.amount),
      status: r.status,
    })),
    ...(mine?.positions ?? [])
      .filter((p) => p.kind === "SHIELD")
      .map((p) => ({ key: `p-${p.id}`, href: `/if/detail?kind=position&id=${p.id}`, icon: "shield" as const, title: p.title, sub: `Pays ${money(p.ifRight)} if it happens`, right: money(p.stake), status: p.status })),
  ];
  const live = items.filter((i) => !isFinished(i.status));
  const done = items.filter((i) => isFinished(i.status));
  const tone = (st: string) => (["ACTIVE", "OPEN", "WON", "PAID", "COLLECTED"].includes(st) ? "good" : ["INVITED", "CLAIMED", "DISPUTED"].includes(st) ? "warn" : "muted") as "good" | "warn" | "muted";

  return (
    <IfScreen eyebrow="MONEY THAT MOVES WHEN SOMETHING HAPPENS" title="Moves If" onRefresh={load}>
      <Rise i={1}>
        <View style={s.balance}>
          <Text style={[s.balLabel, { color: colors.mutedForeground }]}>PRACTICE BALANCE</Text>
          <View style={s.balRow}>
            <Text style={[s.balValue, { color: colors.foreground }]} numberOfLines={1} adjustsFontSizeToFit>
              {bal == null ? "…" : money(bal)}
            </Text>
            <Pressable onPress={refill} disabled={busy} style={({ pressed }) => [s.refill, { backgroundColor: colors.card }, pressed && { opacity: 0.7 }]}>
              <Text style={[s.refillText, { color: colors.foreground }]}>{busy ? "Refilling…" : "Refill to $200"}</Text>
            </Pressable>
          </View>
          <View style={{ marginTop: 10 }}>
            <PracticeTag />
          </View>
        </View>
      </Rise>

      <Rise i={2} style={{ marginTop: 22, gap: 12 }}>
        <View style={{ flexDirection: "row" }}>
          <Tile kind="call" lit status="SPORT · PRICES · FRIENDS" title="Back a call" sub="Take a side. Sell early if you change your mind." onPress={() => router.push("/if/bet" as any)} height={140} />
        </View>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Tile kind="reward" status="FOR SOMEONE" title="Reward" sub="Theirs when they hit a goal" onPress={() => router.push("/if/reward" as any)} />
          <Tile kind="cover" status="STABLECOINS" title="Cover" sub="Paid if a dollar coin slips" onPress={() => router.push("/if/shield" as any)} />
        </View>
      </Rise>

      {err ? <Note tone="error" text={err} /> : null}

      <Label right={live.length ? <Text style={[s.count, { color: colors.mutedForeground }]}>{live.length}</Text> : undefined}>IN PLAY</Label>
      {mine && live.length === 0 ? (
        <Rise i={3}>
          <View style={[s.empty, { backgroundColor: colors.card }]}>
            <Art kind="if" size={64} opacity={0.8} />
            <View style={{ flex: 1 }}>
              <Text style={[s.emptyTitle, { color: colors.foreground }]}>Nothing in play yet</Text>
              <Body style={{ fontSize: 13 }}>Back a call, reward a goal or cover your dollars. It all shows here.</Body>
            </View>
          </View>
        </Rise>
      ) : null}
      {live.length ? (
        <Rise i={3}>
          <Group>
            {live.map((it) => (
              <ListRow key={it.key} icon={it.icon} title={it.title} sub={it.sub} right={it.right} rightSub={statusLabel(it.status)} rightTone={tone(it.status)} onPress={() => router.push(it.href as any)} />
            ))}
          </Group>
        </Rise>
      ) : null}

      {done.length ? (
        <>
          <Label>FINISHED</Label>
          <Group>
            {done.map((it) => (
              <ListRow key={it.key} icon={it.icon} title={it.title} sub={it.sub} right={it.right} rightSub={statusLabel(it.status)} rightTone={tone(it.status)} onPress={() => router.push(it.href as any)} />
            ))}
          </Group>
        </>
      ) : null}

      <Note text="Practice money on Solana devnet, kept apart from your real balance. Every step is signed by your own key and settled on chain." icon="lock" />
    </IfScreen>
  );
}

const s = StyleSheet.create({
  balance: { marginTop: 22 },
  balLabel: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.8 },
  balValue: { flex: 1, fontSize: 46, lineHeight: 54, fontFamily: "Inter_800ExtraBold", letterSpacing: -2 },
  balRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginTop: 6 },
  refill: { height: 34, paddingHorizontal: 14, borderRadius: 999, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  refillText: { fontSize: 13, fontFamily: "Inter_700Bold" },
  count: { fontFamily: MONO, fontSize: 10.5 },
  empty: { flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 22, padding: 16 },
  emptyTitle: { fontSize: 15, fontFamily: "Inter_700Bold", marginBottom: 3 },
});
