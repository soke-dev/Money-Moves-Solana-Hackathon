import React, { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, C, Card, Notice, Rise, Row, Screen, TestMoneyTag, s } from "@/components/if/ui";
import { IfBet, IfMine, IfPosition, IfReward, money, movesIf, statusLabel } from "@/services/moves-if";

export default function IfDetail() {
  const { kind, id } = useLocalSearchParams<{ kind: "bet" | "reward" | "position"; id: string }>();
  const [mine, setMine] = useState<IfMine | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setMine(await movesIf.mine());
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Couldn't load this.");
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setDone(null);
    setBusy(key);
    try {
      await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDone(ok);
      await load();
    } catch (e: any) {
      setErr(e.message || e?.response?.data?.error);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(null);
    }
  };

  const bet = kind === "bet" ? mine?.bets.find((b) => b.id === id) : undefined;
  const reward = kind === "reward" ? mine?.rewards.find((r) => r.id === id) : undefined;
  const pos = kind === "position" ? mine?.positions.find((p) => p.id === id) : bet ? mine?.positions.find((p) => p.betId === bet.id) : undefined;

  return (
    <Screen title={bet ? "Bet" : reward ? "Reward" : "Shield"}>
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 60, gap: 14 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.lime} />}>
        <TestMoneyTag />
        {!mine ? <Text style={s.body}>Loading…</Text> : null}
        {bet ? <BetView bet={bet} pos={pos} busy={busy} act={act} /> : null}
        {reward ? <RewardView r={reward} busy={busy} act={act} /> : null}
        {kind === "position" && pos ? <PositionView p={pos} busy={busy} act={act} /> : null}
        {done ? <Notice text={done} /> : null}
        {err ? <Notice tone="error" text={err} /> : null}
      </ScrollView>
    </Screen>
  );
}

type Act = (key: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;

function Head({ tag, title, status }: { tag: string; title: string; status: string }) {
  return (
    <Rise>
      <Text style={s.label}>{tag}</Text>
      <Text style={[s.h1, { marginTop: 6 }]}>{title}</Text>
      <Text style={{ color: ["ACTIVE", "OPEN", "WON", "PAID"].includes(status) ? C.lime : C.dim, fontFamily: "Inter_600SemiBold", marginTop: 6 }}>{statusLabel(status)}</Text>
    </Rise>
  );
}

function PositionCard({ p, busy, act }: { p: IfPosition; busy: string | null; act: Act }) {
  return (
    <Card>
      <Row k="You put in" v={money(p.stake)} />
      {p.status === "OPEN" && p.worth != null ? <Row k="Worth now" v={money(p.worth)} strong /> : null}
      <Row k="If you're right" v={money(p.ifRight)} />
      {p.cashed ? <Row k="Cashed out" v={money(p.cashed)} strong /> : null}
      {p.won ? <Row k="Collected" v={money(p.won)} strong /> : null}
      <View style={{ gap: 10, marginTop: 14 }}>
        {p.status === "OPEN" && p.worth != null ? (
          <Button label={`Cash out ${money(p.worth)}`} icon="dollar-sign" busy={busy === "cash"} onPress={() => act("cash", () => movesIf.cashOut(p.id), "Cashed out. It’s in your test balance.")} />
        ) : null}
        {p.status === "WON" ? (
          <Button label={`Collect ${money(p.ifRight)}`} icon="award" busy={busy === "collect"} onPress={() => act("collect", () => movesIf.collect(p.id), "Collected. It’s in your test balance.")} />
        ) : null}
      </View>
    </Card>
  );
}

function BetView({ bet, pos, busy, act }: { bet: IfBet; pos?: IfPosition; busy: string | null; act: Act }) {
  const me = bet.role;
  const won = bet.winner && bet.winner === me;
  return (
    <>
      <Head tag={bet.kind === "PUBLIC" ? "PUBLIC BET" : "PERSONAL BET"} title={bet.condition} status={bet.status} />
      <Card>
        <Row k={bet.creator} v={bet.kind === "PUBLIC" ? "Backs it" : "Says it happens"} />
        <Row k={bet.opponent} v={bet.kind === "PUBLIC" ? "Against it" : "Says it won’t"} />
        {bet.referee ? <Row k="Referee" v={bet.referee} /> : null}
        <Row k={bet.kind === "PUBLIC" ? "Each put in" : "Each puts in"} v={money(bet.stake)} />
        <Row k="Settles" v={new Date(bet.deadline).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} />
        {bet.winner ? <Row k="Winner" v={bet.winner === "creator" ? bet.creator : bet.opponent} strong /> : null}
      </Card>

      {bet.status === "INVITED" && me === "opponent" ? (
        <View style={{ gap: 10 }}>
          <Button label={`Join for ${money(bet.stake)}`} icon="zap" busy={busy === "join"} onPress={() => act("join", () => movesIf.join(bet.id), "You’re in.")} />
          <Button label="Not this time" kind="ghost" busy={busy === "decline"} onPress={() => act("decline", () => movesIf.decline(bet.id), "Declined.")} />
        </View>
      ) : null}

      {bet.kind === "PUBLIC" && pos ? <PositionCard p={pos} busy={busy} act={act} /> : null}

      {bet.kind === "PERSONAL" && bet.status === "ACTIVE" ? (
        <Card style={{ gap: 10 }}>
          <Text style={{ color: C.text, fontFamily: "Inter_700Bold", fontSize: 15 }}>{me === "referee" ? "Your call, referee" : "Who won?"}</Text>
          <Text style={s.body}>
            {me === "referee"
              ? "You only choose the winner. You can’t take or move any of the money."
              : "If you both say the same, it settles at the deadline. If not, the referee decides."}
          </Text>
          {bet.myTap ? <Text style={{ color: C.lime, fontFamily: "Inter_600SemiBold" }}>You said: {bet.myTap === "creator" ? bet.creator : bet.opponent}</Text> : null}
          <Button label={me === "referee" ? `${bet.creator} won` : me === "creator" ? "I won" : `${bet.creator} won`} busy={busy === "t1"} onPress={() => act("t1", () => movesIf.tap(bet.id, "creator"), "Got it.")} />
          <Button label={me === "referee" ? `${bet.opponent} won` : me === "opponent" ? "I won" : `${bet.opponent} won`} kind="ghost" busy={busy === "t2"} onPress={() => act("t2", () => movesIf.tap(bet.id, "opponent"), "Got it.")} />
        </Card>
      ) : null}

      {bet.kind === "PERSONAL" && (bet.status === "SETTLED" || bet.status === "REFUNDED") && me !== "referee" ? (
        <Button
          label={bet.status === "REFUNDED" ? "Get my money back" : won ? "Collect winnings" : "Check my share"}
          icon="award"
          busy={busy === "claim"}
          onPress={() => act("claim", () => movesIf.claimBet(bet.id), "Done. It’s in your test balance.")}
        />
      ) : null}
    </>
  );
}

function RewardView({ r, busy, act }: { r: IfReward; busy: string | null; act: Act }) {
  const windowEnds = r.claimedAt ? new Date(new Date(r.claimedAt).getTime() + r.disputeSecs * 1000) : null;
  return (
    <>
      <Head tag={r.role === "recipient" ? "REWARD FOR YOU" : r.role === "referee" ? "YOU REFEREE" : "REWARD"} title={r.condition} status={r.status} />
      <Card>
        <Row k="From" v={r.sender} />
        <Row k="To" v={r.recipient} />
        {r.referee ? <Row k="Referee" v={r.referee} /> : null}
        <Row k="Amount" v={money(r.amount)} strong />
        <Row k="Decide by" v={new Date(r.deadline).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} />
        {windowEnds && r.status === "CLAIMED" ? <Row k="Paid automatically" v={windowEnds.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} /> : null}
      </Card>
      <View style={{ gap: 10 }}>
        {r.status === "OPEN" && r.role === "recipient" ? (
          <Button label="I did it" icon="check" busy={busy === "claim"} onPress={() => act("claim", () => movesIf.rewardAction(r.id, "claim"), `${r.sender} has 48 hours to object. Silence means it’s yours.`)} />
        ) : null}
        {(r.status === "OPEN" || r.status === "CLAIMED") && r.role === "sender" ? (
          <Button label={r.status === "CLAIMED" ? "Confirm and pay now" : "Pay it now"} icon="send" busy={busy === "rel"} onPress={() => act("rel", () => movesIf.rewardAction(r.id, "release"), "Paid.")} />
        ) : null}
        {r.status === "CLAIMED" && r.role === "sender" ? (
          <Button label="That’s not true" kind="danger" busy={busy === "disp"} onPress={() => act("disp", () => movesIf.rewardAction(r.id, "dispute"), r.referee ? `${r.referee} will decide.` : "It stays locked, and comes back to you at the deadline.")} />
        ) : null}
        {r.status === "DISPUTED" && r.role === "referee" ? (
          <>
            <Notice text="You only choose who gets it. You can’t take or move any of it." />
            <Button label={`${r.recipient} did it`} busy={busy === "r1"} onPress={() => act("r1", () => movesIf.rewardAction(r.id, "rule", true), "Paid to them.")} />
            <Button label={`Back to ${r.sender}`} kind="ghost" busy={busy === "r2"} onPress={() => act("r2", () => movesIf.rewardAction(r.id, "rule", false), "Sent back.")} />
          </>
        ) : null}
      </View>
    </>
  );
}

function PositionView({ p, busy, act }: { p: IfPosition; busy: string | null; act: Act }) {
  return (
    <>
      <Head tag="SHIELD" title={p.title} status={p.status} />
      <PositionCard p={p} busy={busy} act={act} />
      <Notice text="Settles on its own from the Pyth price feed. Nobody decides, not even us." />
    </>
  );
}
