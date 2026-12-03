import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, Chip, Field, Notice, Rise, Screen, TestMoneyTag, s } from "@/components/if/ui";
import { money, movesIf } from "@/services/moves-if";

const WHEN = [
  { k: "1d", label: "Tomorrow", ms: 24 * 3600e3 },
  { k: "1w", label: "1 week", ms: 7 * 24 * 3600e3 },
  { k: "2w", label: "2 weeks", ms: 14 * 24 * 3600e3 },
  { k: "1m", label: "1 month", ms: 30 * 24 * 3600e3 },
];
const IDEAS = ["Passes the exams", "Hits the gym 12 times", "Finishes the project"];

export default function NewReward() {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("20");
  const [condition, setCondition] = useState("");
  const [referee, setReferee] = useState("");
  const [when, setWhen] = useState("1w");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amt = Number(amount) || 0;
  const ready = to.trim().length > 1 && amt >= 1 && condition.trim().length >= 3;

  const send = async () => {
    setErr(null);
    setBusy(true);
    try {
      const ms = WHEN.find((w) => w.k === when)!.ms;
      await movesIf.reward({ recipient: to.trim(), referee: referee.trim() || undefined, condition: condition.trim(), amount: amt, deadline: new Date(Date.now() + ms) });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace("/if" as any);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Reward">
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 140, gap: 14 }} keyboardShouldPersistTaps="handled">
        <TestMoneyTag />
        <Rise>
          <Text style={s.h1}>Back someone’s goal</Text>
          <Text style={[s.body, { marginTop: 6 }]}>They get the money only if they pull it off.</Text>
        </Rise>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1.3 }}>
            <Field label="To" placeholder="@tolu" autoCapitalize="none" value={to} onChangeText={setTo} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Amount ($)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
          </View>
        </View>
        <Text style={s.label}>IF THEY…</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {IDEAS.map((i) => (
            <Chip key={i} label={i} on={condition === i} onPress={() => setCondition(i)} />
          ))}
        </View>
        <Field label="Or write your own" placeholder="Finishes the logo by Friday" value={condition} onChangeText={setCondition} maxLength={140} />
        <Text style={s.label}>DECIDE BY</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {WHEN.map((w) => (
            <Chip key={w.k} label={w.label} on={when === w.k} onPress={() => setWhen(w.k)} />
          ))}
        </View>
        <Field label="Referee, in case you disagree (optional)" placeholder="@ada" autoCapitalize="none" value={referee} onChangeText={setReferee} />
        <Notice text="They tap “I did it”. You confirm, or say nothing for 48 hours, and it’s theirs. Say it isn’t true and your referee decides. Not done by the deadline? It comes back to you." />
        {err ? <Notice tone="error" text={err} /> : null}
      </ScrollView>
      <View style={{ position: "absolute", left: 18, right: 18, bottom: 28 }}>
        <Button label={busy ? "Locking…" : `Lock ${money(amt)}`} onPress={send} busy={busy} disabled={!ready} icon="gift" />
      </View>
    </Screen>
  );
}
