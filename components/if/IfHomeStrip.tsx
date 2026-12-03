/**
 * Moves If on Home, compact: only what needs you right now (a call to answer,
 * a winner to name, a reward waiting, a claim to confirm, winnings to collect).
 * Nothing waiting, nothing shown. Only for people Moves If is open to.
 */
import React, { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { useColors } from "@/hooks/useColors";
import { IfMine, money, movesIf, useMovesIfOpen } from "@/services/moves-if";

type Need = { key: string; text: string; amount: number; href: string };

function needsYou(m: IfMine): Need[] {
  const out: Need[] = [];
  const now = Date.now();
  for (const b of m.bets) {
    const href = `/if/detail?kind=bet&id=${b.id}`;
    const them = b.role === "creator" ? b.opponent : b.creator;
    if (b.status === "INVITED" && b.role === "opponent") out.push({ key: b.id, text: `${b.creator} called you out`, amount: b.stake, href });
    else if (b.kind === "PERSONAL" && b.status === "ACTIVE") {
      const disagree = b.taps.creator && b.taps.opponent && b.taps.creator !== b.taps.opponent;
      if (b.role === "referee" && disagree && !b.taps.referee) out.push({ key: b.id, text: "Your call, referee", amount: b.stake, href });
      else if (b.role !== "referee" && !b.myTap && new Date(b.deadline).getTime() - now < 24 * 3600e3) out.push({ key: b.id, text: `Who won against ${them}?`, amount: b.stake, href });
    }
  }
  for (const r of m.rewards) {
    const href = `/if/detail?kind=reward&id=${r.id}`;
    if (r.status === "OPEN" && r.role === "recipient") out.push({ key: r.id, text: `${r.sender} has a reward for you`, amount: r.amount, href });
    else if (r.status === "CLAIMED" && r.role === "sender") out.push({ key: r.id, text: `${r.recipient} says they did it`, amount: r.amount, href });
    else if (r.status === "DISPUTED" && r.role === "referee") out.push({ key: r.id, text: "Your call, referee", amount: r.amount, href });
  }
  for (const p of m.positions) {
    if (p.status === "WON") out.push({ key: p.id, text: `You called it: ${p.title}`, amount: p.ifRight, href: `/if/detail?kind=position&id=${p.id}` });
  }
  return out;
}

export function IfHomeStrip() {
  const open = useMovesIfOpen();
  return open ? <Strip /> : null;
}

function Strip() {
  const colors = useColors();
  const router = useRouter();
  const [needs, setNeeds] = useState<Need[]>([]);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      movesIf
        .mine()
        .then((m) => live && setNeeds(needsYou(m)))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, []),
  );
  if (!needs.length) return null;
  return (
    <View style={[s.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Pressable onPress={() => router.push("/if" as any)} style={s.head} hitSlop={6}>
        <Text style={[s.title, { color: colors.foreground }]}>Moves If</Text>
        <View style={[s.badge, { backgroundColor: colors.primary }]}>
          <Text style={[s.badgeText, { color: colors.primaryForeground }]}>{needs.length}</Text>
        </View>
        <View style={{ flex: 1 }} />
        <Text style={[s.all, { color: colors.mutedForeground }]}>Open</Text>
        <Feather name="chevron-right" size={14} color={colors.mutedForeground} />
      </Pressable>
      {needs.slice(0, 3).map((n) => (
        <Pressable key={n.key} onPress={() => router.push(n.href as any)} style={({ pressed }) => [s.row, { borderTopColor: colors.border }, pressed && { opacity: 0.6 }]}>
          <View style={[s.dot, { backgroundColor: colors.primary }]} />
          <Text style={[s.text, { color: colors.foreground }]} numberOfLines={1}>
            {n.text}
          </Text>
          <Text style={[s.amount, { color: colors.foreground }]}>{money(n.amount)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginHorizontal: 16, marginTop: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10 },
  title: { fontSize: 14, fontFamily: "Inter_700Bold" },
  badge: { minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  badgeText: { fontSize: 11, fontFamily: "Inter_800ExtraBold" },
  all: { fontSize: 12.5, fontFamily: "Inter_600SemiBold" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { flex: 1, fontSize: 13.5, fontFamily: "Inter_600SemiBold" },
  amount: { fontSize: 13.5, fontFamily: "Inter_700Bold" },
});
