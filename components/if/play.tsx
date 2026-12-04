/** Your calls and rewards as one list, and the row each one is drawn with. */
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { TokenLogo } from "@/components/TokenLogo";
import { useColors } from "@/hooks/useColors";
import { IfEvent, IfMine, isFinished, money, statusLabel } from "@/services/moves-if";

export type PlayItem = { key: string; id: string; href: string; title: string; people: string[]; sub: string; amount: number; status: string; topic?: string | null };

/** Newest first (ids are time-ordered). */
export function playItems(mine: IfMine | null): PlayItem[] {
  if (!mine) return [];
  return [
    ...mine.bets.map((b) => ({
      key: `b-${b.id}`,
      id: b.id,
      href: `/if/detail?kind=bet&id=${b.id}`,
      title: b.condition,
      people: [b.creator, b.opponent],
      sub: `${b.creator} vs ${b.opponent}${b.role === "referee" ? ", you referee" : ""}`,
      amount: b.stake,
      status: b.status,
    })),
    ...mine.positions
      .filter((p) => p.kind === "POOL")
      .map((p) => ({
        key: `p-${p.id}`,
        id: p.id,
        href: `/if/detail?kind=position&id=${p.id}`,
        title: p.title,
        people: [] as string[],
        topic: p.topic ?? "event",
        sub: p.status === "OPEN" ? `Pays ${money(p.ifRight)} as it stands` : p.won ? `Paid ${money(p.won)}` : "Open pool",
        amount: p.stake,
        status: p.status,
      })),
    ...mine.rewards.map((r) => ({
      key: `r-${r.id}`,
      id: r.id,
      href: `/if/detail?kind=reward&id=${r.id}`,
      title: r.condition,
      people: [r.sender, r.recipient],
      sub: r.role === "recipient" ? `From ${r.sender}` : r.role === "referee" ? `${r.sender} for ${r.recipient}, you referee` : `For ${r.recipient}`,
      amount: r.amount,
      status: r.status,
    })),
  ].sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** Waiting on someone: to join, to object, or for the referee. */
export const isWaiting = (st: string) => ["INVITED", "CLAIMED", "DISPUTED"].includes(st);
export const isLive = (st: string) => !isFinished(st) && !isWaiting(st);

/** One thing in play: who's in it, what it is, the money and where it stands. */
export function PlayRow({ it, onPress, quiet }: { it: PlayItem; onPress: () => void; quiet?: boolean }) {
  const colors = useColors();
  const good = ["ACTIVE", "OPEN", "WON", "PAID", "COLLECTED"].includes(it.status);
  const tone = good ? colors.primary : isWaiting(it.status) ? colors.warning : colors.mutedForeground;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.play, { backgroundColor: colors.card, opacity: quiet ? 0.75 : 1 }, pressed && { opacity: 0.7 }]}>
      <View style={s.faces}>
        {it.topic ? <TopicMark topic={it.topic} /> : null}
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
          {it.sub}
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

/** What a pool is about, as a mark: a football, the coin, or a pool. */
export function TopicMark({ topic, size = 30 }: { topic: string; size?: number }) {
  const colors = useColors();
  if (topic === "btc" || topic === "sol") return <TokenLogo symbol={topic.toUpperCase()} size={size} />;
  return (
    <View style={[s.mark, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.muted }]}>
      {topic === "football" ? (
        <MaterialCommunityIcons name="soccer" size={size * 0.62} color={colors.foreground} />
      ) : topic === "price" ? (
        <Feather name="trending-up" size={size * 0.5} color={colors.foreground} />
      ) : (
        <Feather name="users" size={size * 0.47} color={colors.foreground} />
      )}
    </View>
  );
}

/** An open pool to join, drawn like the rows in play: its mark, the pot, when it closes. */
export function OpenCallRow({ e, onPress }: { e: IfEvent; onPress: () => void }) {
  const colors = useColors();
  const closes = e.closesAt ? new Date(e.closesAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.play, { backgroundColor: colors.card }, pressed && { opacity: 0.7 }]}>
      <View style={s.faces}>
        <TopicMark topic={e.topic ?? "event"} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.playTitle, { color: colors.foreground }]} numberOfLines={1}>
          {e.title}
        </Text>
        <Text style={[s.playSub, { color: colors.mutedForeground }]} numberOfLines={1}>
          {e.pot != null ? `Pot ${money(e.pot)}` : "Open pool"}
          {e.people ? `, ${e.people} in` : ""}
          {closes ? `, closes ${closes}` : ""}
        </Text>
      </View>
      <View style={[s.join, { backgroundColor: colors.primary }]}>
        <Text style={[s.joinText, { color: colors.primaryForeground }]}>Join</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  mark: { alignItems: "center", justifyContent: "center" },
  join: { height: 30, paddingHorizontal: 14, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  joinText: { fontSize: 13, fontFamily: "Inter_700Bold" },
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
