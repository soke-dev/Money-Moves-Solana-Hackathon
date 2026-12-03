/** Everything you've started or been invited to, by where it stands. ?tab=live|waiting|ended */
import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useColors } from "@/hooks/useColors";
import { Body, IfScreen, Note, Rise, Segment } from "@/components/if/ui";
import { PlayRow, isLive, isWaiting, playItems } from "@/components/if/play";
import { IfMine, isFinished, movesIf } from "@/services/moves-if";

type Tab = "live" | "waiting" | "ended";
const EMPTY: Record<Tab, string> = {
  live: "Nothing in play right now.",
  waiting: "Nothing waiting on anyone.",
  ended: "Nothing has ended yet.",
};

export default function MyCalls() {
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>((["live", "waiting", "ended"].includes(params.tab ?? "") ? params.tab : "live") as Tab);
  const [mine, setMine] = useState<IfMine | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setMine(await movesIf.mine());
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Couldn’t load your calls. Pull down to try again.");
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const all = playItems(mine);
  const groups: Record<Tab, typeof all> = {
    live: all.filter((i) => isLive(i.status)),
    waiting: all.filter((i) => isWaiting(i.status)),
    ended: all.filter((i) => isFinished(i.status)),
  };
  const list = groups[tab];
  const label = (t: Tab, name: string) => (groups[t].length ? `${name} ${groups[t].length}` : name);

  return (
    <IfScreen title="Your calls" onRefresh={load}>
      <Segment
        options={[
          { id: "live", label: label("live", "In play") },
          { id: "waiting", label: label("waiting", "Waiting") },
          { id: "ended", label: label("ended", "Ended") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "waiting" && list.length ? <Body style={{ marginTop: 14, fontSize: 13 }}>Waiting for someone to join, to object, or for the referee to decide.</Body> : null}
      {err ? <Note tone="error" text={err} /> : null}
      <View style={{ gap: 10, marginTop: 16 }}>
        {mine && list.length === 0 ? (
          <View style={[s.empty, { borderColor: colors.border }]}>
            <Text style={[s.emptyText, { color: colors.mutedForeground }]}>{EMPTY[tab]}</Text>
          </View>
        ) : null}
        {list.map((it, i) => (
          <Rise i={i} key={it.key}>
            <PlayRow it={it} onPress={() => router.push(it.href as any)} quiet={tab === "ended"} />
          </Rise>
        ))}
      </View>
    </IfScreen>
  );
}

const s = StyleSheet.create({
  empty: { borderWidth: 1, borderStyle: "dashed", borderRadius: 22, padding: 22, alignItems: "center" },
  emptyText: { fontSize: 13.5, fontFamily: "Inter_500Medium" },
});
