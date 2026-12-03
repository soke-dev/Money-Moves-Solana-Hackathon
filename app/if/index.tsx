import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { C, Card, Rise, Screen, TestMoneyTag, s } from "@/components/if/ui";
import { IfMine, money, movesIf, statusLabel } from "@/services/moves-if";

const KINDS: { key: string; title: string; sub: string; icon: keyof typeof Feather.glyphMap; href: string }[] = [
  { key: "bet", title: "Bet", sub: "Back your side. Public bets cash out any time.", icon: "zap", href: "/if/bet" },
  { key: "reward", title: "Reward", sub: "They get it if they pull it off.", icon: "gift", href: "/if/reward" },
  { key: "shield", title: "Shield", sub: "Get paid if your stablecoin loses its peg.", icon: "shield", href: "/if/shield" },
];

export default function MovesIfHome() {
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
      setErr(e?.response?.data?.error || "Couldn't load Moves If.");
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const topUp = async () => {
    setBusy(true);
    try {
      setBal((await movesIf.topUp()).usd);
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Couldn't add test money.");
    } finally {
      setBusy(false);
    }
  };

  const items = [
    ...(mine?.bets ?? []).map((b) => ({
      key: `b-${b.id}`,
      href: `/if/detail?kind=bet&id=${b.id}`,
      tag: b.kind === "PUBLIC" ? "PUBLIC BET" : b.role === "referee" ? "YOU REFEREE" : "PERSONAL BET",
      title: b.condition,
      sub: `${b.creator} vs ${b.opponent}`,
      right: money(b.stake),
      status: b.status,
    })),
    ...(mine?.rewards ?? []).map((r) => ({
      key: `r-${r.id}`,
      href: `/if/detail?kind=reward&id=${r.id}`,
      tag: r.role === "recipient" ? "REWARD FOR YOU" : r.role === "referee" ? "YOU REFEREE" : "REWARD",
      title: r.condition,
      sub: r.role === "recipient" ? `From ${r.sender}` : `To ${r.recipient}`,
      right: money(r.amount),
      status: r.status,
    })),
    ...(mine?.positions ?? [])
      .filter((p) => p.kind === "SHIELD")
      .map((p) => ({ key: `p-${p.id}`, href: `/if/detail?kind=position&id=${p.id}`, tag: "SHIELD", title: p.title, sub: `Pays ${money(p.ifRight)} if it happens`, right: money(p.stake), status: p.status })),
  ];

  return (
    <Screen title="Moves If">
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 60, gap: 14 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.lime} />}>
        <Rise>
          <Card style={{ gap: 10 }}>
            <TestMoneyTag />
            <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
              <View>
                <Text style={s.label}>TEST BALANCE</Text>
                <Text style={[s.big, { marginTop: 4 }]}>{bal == null ? "…" : money(bal)}</Text>
              </View>
              <Pressable onPress={topUp} disabled={busy} style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: "#2e2e2e" }}>
                <Text style={{ color: C.lime, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{busy ? "Adding…" : "Top up to $200"}</Text>
              </Pressable>
            </View>
            <Text style={s.body}>Practice money on Solana devnet. It isn’t real and never touches your wallet balance.</Text>
          </Card>
        </Rise>

        {KINDS.map((k, i) => (
          <Rise i={i + 1} key={k.key}>
            <Card onPress={() => router.push(k.href as any)} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <Feather name={k.icon} size={26} color={C.lime} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontSize: 17, fontFamily: "Inter_700Bold" }}>{k.title}</Text>
                <Text style={[s.body, { marginTop: 2 }]}>{k.sub}</Text>
              </View>
              <Feather name="chevron-right" size={20} color="#6a6a6a" />
            </Card>
          </Rise>
        ))}

        {err ? <Text style={{ color: "#ff8a8a", fontFamily: "Inter_500Medium" }}>{err}</Text> : null}

        <Text style={[s.label, { marginTop: 10 }]}>YOUR IFS</Text>
        {mine && items.length === 0 ? <Text style={s.body}>Nothing yet. Start a bet, a reward or a shield above.</Text> : null}
        {items.map((it, i) => (
          <Rise i={i} key={it.key}>
            <Card onPress={() => router.push(it.href as any)}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.dim, fontSize: 11, letterSpacing: 1, fontFamily: "Inter_600SemiBold" }}>{it.tag}</Text>
                  <Text style={{ color: C.text, fontSize: 15, fontFamily: "Inter_700Bold", marginTop: 4 }} numberOfLines={2}>
                    {it.title}
                  </Text>
                  <Text style={[s.body, { fontSize: 12.5, marginTop: 2 }]}>{it.sub}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={{ color: C.text, fontSize: 15, fontFamily: "Inter_700Bold" }}>{it.right}</Text>
                  <Text style={{ color: statusColor(it.status), fontSize: 12, fontFamily: "Inter_600SemiBold", marginTop: 4 }}>{statusLabel(it.status)}</Text>
                </View>
              </View>
            </Card>
          </Rise>
        ))}
      </ScrollView>
    </Screen>
  );
}

const statusColor = (st: string) => (["ACTIVE", "OPEN", "WON", "PAID", "CLAIMED"].includes(st) ? C.lime : C.dim);
