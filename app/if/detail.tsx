/** One call, reward or cover: where it stands and what you can do now. */
import React, { useCallback, useState } from "react";
import { Text, View, StyleSheet } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { useColors } from "@/hooks/useColors";
import { Body, Button, Group, IfScreen, Label, MONO, Note, OnChainRows, Rise, Stat, Steps, useIfFlow } from "@/components/if/ui";
import { IfBet, IfMine, IfPosition, IfReward, money, movesIf, statusLabel } from "@/services/moves-if";

const day = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function IfDetail() {
  const { kind, id } = useLocalSearchParams<{ kind: "bet" | "reward" | "position"; id: string }>();
  const flow = useIfFlow();
  const [mine, setMine] = useState<IfMine | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      setMine(await movesIf.mine());
    } catch (e: any) {
      setMsg({ text: e?.response?.data?.error || "Couldn’t load this. Pull down to try again.", bad: true });
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  /** Quick steps that move no money (a tap, a decline, a dispute). */
  const quick = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    setBusy(key);
    try {
      await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setMsg({ text: ok });
      await load();
    } catch (e: any) {
      setMsg({ text: e?.message || e?.response?.data?.error || "That didn’t go through.", bad: true });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(null);
    }
  };

  if (flow.view) return <>{flow.view}</>;
  // Money steps come back here when done, with everything reloaded.
  const run: Run = (spec) =>
    flow.start({
      done: () => {
        flow.reset();
        void load();
      },
      ...spec,
    });

  const bet = kind === "bet" ? mine?.bets.find((b) => b.id === id) : undefined;
  const reward = kind === "reward" ? mine?.rewards.find((r) => r.id === id) : undefined;
  const pos = kind === "position" ? mine?.positions.find((p) => p.id === id) : bet ? mine?.positions.find((p) => p.betId === bet.id) : undefined;
  const eyebrow = bet ? (bet.kind === "PUBLIC" ? "A CALL ON A MARKET" : "A CALL BETWEEN FRIENDS") : reward ? (reward.role === "recipient" ? "A REWARD FOR YOU" : "A REWARD") : pos?.kind === "POOL" ? "AN OPEN POOL" : "STABLECOIN COVER";
  const title = bet?.condition ?? reward?.condition ?? pos?.title ?? (mine ? "Not found" : "Loading…");
  const status = bet?.status ?? reward?.status ?? pos?.status;

  return (
    <IfScreen eyebrow={eyebrow} title={title} onRefresh={load}>
      {status ? <StatusLine status={status} /> : null}
      {bet ? <BetView bet={bet} pos={pos} busy={busy} quick={quick} run={run} /> : null}
      {reward ? <RewardView r={reward} busy={busy} quick={quick} run={run} /> : null}
      {kind === "position" && pos && pos.kind === "POOL" ? (
        <>
          <Label>YOUR STAKE</Label>
          <Group>
            <Stat k="You put in" v={money(pos.stake)} />
            <OnChainRows address={pos.address} />
            {pos.pot != null ? <Stat k="Pot now" v={money(pos.pot)} /> : null}
            {pos.status === "OPEN" ? <Stat k="If it happens, as it stands" v={money(pos.ifRight)} strong /> : null}
            {pos.won ? <Stat k="Paid to your wallet" v={money(pos.won)} strong /> : null}
          </Group>
          <Note text="Everyone who calls it right splits the pot by what they put in. If nobody picks the result, every stake comes back. Paid to your wallet automatically." icon="users" />
        </>
      ) : null}
      {kind === "position" && pos && pos.kind !== "POOL" ? (
        <>
          <PositionBlock p={pos} run={run} chain />
          <Note text="Settles itself from the Pyth price on chain. Nobody decides it, us included." icon="activity" />
        </>
      ) : null}
      {msg ? <Note tone={msg.bad ? "error" : "good"} text={msg.text} /> : null}
    </IfScreen>
  );
}

type Quick = (key: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;
type Run = ReturnType<typeof useIfFlow>["start"];

function StatusLine({ status }: { status: string }) {
  const colors = useColors();
  const good = ["ACTIVE", "OPEN", "WON", "PAID", "COLLECTED"].includes(status);
  const warn = ["INVITED", "CLAIMED", "DISPUTED"].includes(status);
  const c = good ? colors.primary : warn ? colors.warning : colors.mutedForeground;
  return (
    <Rise i={1}>
      <View style={s.status}>
        <View style={[s.dot, { backgroundColor: c }]} />
        <Text style={[s.statusText, { color: c }]}>{statusLabel(status).toUpperCase()}</Text>
      </View>
    </Rise>
  );
}

function PositionBlock({ p, run, chain }: { p: IfPosition; run: Run; chain?: boolean }) {
  return (
    <>
      <Label>YOUR SIDE</Label>
      <Group>
        <Stat k="You put in" v={money(p.stake)} />
        {chain ? <OnChainRows address={p.address} /> : null}
        {p.status === "OPEN" && p.worth != null ? <Stat k="Worth if you sell now" v={money(p.worth)} strong /> : null}
        <Stat k="If you’re right" v={money(p.ifRight)} />
        {p.cashed ? <Stat k="Sold for" v={money(p.cashed)} strong /> : null}
        {p.won ? <Stat k="Collected" v={money(p.won)} strong /> : null}
      </Group>
      <View style={{ gap: 10, marginTop: 14 }}>
        {p.status === "OPEN" && p.worth != null ? (
          <Button
            label={`Sell now for ${money(p.worth)}`}
            icon="trending-down"
            kind="quiet"
            onPress={() =>
              run({ amount: p.worth!, to: "Your balance", dest: { label: "Your balance", icon: "wallet" }, action: () => movesIf.cashOut(p.id), headline: "Sold early", sub: `You put in ${money(p.stake)}` })
            }
          />
        ) : null}
        {p.status === "WON" ? (
          <Button
            label={`Collect ${money(p.ifRight)}`}
            icon="award"
            onPress={() => run({ amount: p.ifRight, to: "Your balance", dest: { label: "Your balance", icon: "wallet" }, action: () => movesIf.collect(p.id), headline: "You called it", sub: `On ${money(p.stake)} put in` })}
          />
        ) : null}
      </View>
    </>
  );
}

function BetView({ bet, pos, busy, quick, run }: { bet: IfBet; pos?: IfPosition; busy: string | null; quick: Quick; run: Run }) {
  const colors = useColors();
  const me = bet.role;
  const won = bet.winner && bet.winner === me;
  const name = (who: "creator" | "opponent") => (who === "creator" ? bet.creator : bet.opponent);
  return (
    <>
      <Label>THE CALL</Label>
      <Group>
        <Stat k={bet.creator} v={bet.kind === "PUBLIC" ? "Backs it" : "Says it happens"} />
        <Stat k={bet.opponent} v={bet.kind === "PUBLIC" ? "Against it" : "Says it won’t"} />
        {bet.referee ? <Stat k="Referee" v={bet.referee} /> : null}
        <Stat k="Each puts in" v={money(bet.stake)} />
        <OnChainRows address={bet.address} />
        <Stat k="Settles" v={day(bet.deadline)} />
        {bet.winner ? <Stat k="Winner" v={name(bet.winner)} strong /> : null}
      </Group>

      {bet.status === "INVITED" && me === "opponent" ? (
        <View style={{ gap: 10, marginTop: 18 }}>
          <Body>{bet.creator} called it. Match their {money(bet.stake)} to take the other side.</Body>
          <Button
            label={`Match ${money(bet.stake)}`}
            icon="zap"
            onPress={() =>
              run({ amount: bet.stake, to: `Against ${bet.creator}`, dest: { label: "Locked pot", icon: "key" }, action: () => movesIf.join(bet.id), headline: "You’re in", sub: bet.condition })
            }
          />
          <Button label="Not this time" kind="quiet" busy={busy === "decline"} onPress={() => quick("decline", () => movesIf.decline(bet.id), "Turned down. Nothing was taken.")} />
        </View>
      ) : null}

      {bet.kind === "PUBLIC" && pos ? <PositionBlock p={pos} run={run} /> : null}

      {bet.kind === "PERSONAL" && bet.status === "ACTIVE" ? (
        <>
          <Label>{me === "referee" ? "YOUR CALL, REFEREE" : "WHO WON?"}</Label>
          <Body>
            {me === "referee" ? "You only pick the winner. You can’t take or move any of the money." : "Say the same as each other and it settles when it ends. If you don’t agree, the referee decides."}
          </Body>
          {bet.myTap ? <Text style={[s.said, { color: colors.primary }]}>You said {name(bet.myTap)} won</Text> : null}
          <View style={{ gap: 10, marginTop: 14 }}>
            <Button label={me === "creator" ? "I won" : `${bet.creator} won`} busy={busy === "t1"} onPress={() => quick("t1", () => movesIf.tap(bet.id, "creator"), "Got it.")} />
            <Button label={me === "opponent" ? "I won" : `${bet.opponent} won`} kind="quiet" busy={busy === "t2"} onPress={() => quick("t2", () => movesIf.tap(bet.id, "opponent"), "Got it.")} />
          </View>
        </>
      ) : null}

      {bet.kind === "PERSONAL" && (bet.status === "SETTLED" || bet.status === "REFUNDED") && me !== "referee" ? (
        <View style={{ marginTop: 18 }}>
          <Button
            label={bet.status === "REFUNDED" ? "Get my stake back" : won ? `Collect ${money(bet.stake * 2)}` : "Close it"}
            icon={won ? "award" : "corner-down-left"}
            onPress={() =>
              run({
                amount: bet.status === "REFUNDED" ? bet.stake : won ? bet.stake * 2 : 0,
                to: "Your balance",
                dest: { label: "Your balance", icon: "wallet" },
                action: () => movesIf.claimBet(bet.id),
                headline: bet.status === "REFUNDED" ? "Stake back" : won ? "You won it" : "All closed",
                sub: bet.condition,
              })
            }
          />
        </View>
      ) : null}
    </>
  );
}

function RewardView({ r, busy, quick, run }: { r: IfReward; busy: string | null; quick: Quick; run: Run }) {
  const windowEnds = r.claimedAt ? new Date(new Date(r.claimedAt).getTime() + r.disputeSecs * 1000) : null;
  const stage = r.status === "OPEN" ? 0 : r.status === "CLAIMED" || r.status === "DISPUTED" ? 1 : 3;
  return (
    <>
      <Label>THE REWARD</Label>
      <Group>
        <Stat k="From" v={r.sender} />
        <Stat k="For" v={r.recipient} />
        {r.referee ? <Stat k="Referee" v={r.referee} /> : null}
        <Stat k="Locked" v={money(r.amount)} strong />
        <OnChainRows address={r.address} />
        <Stat k="Decide by" v={new Date(r.deadline).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} />
        {windowEnds && r.status === "CLAIMED" ? <Stat k="Paid automatically" v={day(windowEnds.toISOString())} /> : null}
      </Group>

      <Label>WHERE IT STANDS</Label>
      <Steps
        current={stage}
        steps={[
          { title: stage > 0 ? `${r.recipient} said it’s done` : `Waiting for ${r.recipient}`, sub: stage > 0 ? undefined : "They tap “I did it” when they’ve done it." },
          { title: r.status === "DISPUTED" ? `With ${r.referee ?? "nobody"} to decide` : "48 hours to object", sub: r.status === "DISPUTED" ? undefined : `${r.sender} can confirm now, or let it pay itself.` },
          { title: r.status === "REFUNDED" ? `Back to ${r.sender}` : r.status === "PAID" ? `Paid to ${r.recipient}` : "Paid", sub: r.status === "PAID" || r.status === "REFUNDED" ? undefined : "Or back to the sender if the deadline passes." },
        ]}
      />

      <View style={{ gap: 10, marginTop: 18 }}>
        {r.status === "OPEN" && r.role === "recipient" ? (
          <Button label="I did it" icon="check" busy={busy === "claim"} onPress={() => quick("claim", () => movesIf.rewardAction(r.id, "claim"), `${r.sender} has 48 hours to object. If they don’t, it’s yours.`)} />
        ) : null}
        {(r.status === "OPEN" || r.status === "CLAIMED") && r.role === "sender" ? (
          <Button
            label={r.status === "CLAIMED" ? "Confirm and pay now" : "Pay it now"}
            icon="send"
            onPress={() =>
              run({ amount: r.amount, to: r.recipient, dest: { label: r.recipient, icon: "user" }, action: () => movesIf.rewardAction(r.id, "release"), headline: "Reward paid", sub: r.condition })
            }
          />
        ) : null}
        {r.status === "CLAIMED" && r.role === "sender" ? (
          <Button label="That’s not true" kind="danger" busy={busy === "disp"} onPress={() => quick("disp", () => movesIf.rewardAction(r.id, "dispute"), r.referee ? `${r.referee} will decide.` : "It stays locked and comes back to you at the deadline.")} />
        ) : null}
        {r.status === "DISPUTED" && r.role === "referee" ? (
          <>
            <Body>You only choose who gets it. You can’t take or move any of it.</Body>
            <Button label={`${r.recipient} did it`} busy={busy === "r1"} onPress={() => quick("r1", () => movesIf.rewardAction(r.id, "rule", true), `Paid to ${r.recipient}.`)} />
            <Button label={`Back to ${r.sender}`} kind="quiet" busy={busy === "r2"} onPress={() => quick("r2", () => movesIf.rewardAction(r.id, "rule", false), `Sent back to ${r.sender}.`)} />
          </>
        ) : null}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  status: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontFamily: MONO, fontSize: 11, letterSpacing: 1.6 },
  said: { fontSize: 13.5, fontFamily: "Inter_600SemiBold", marginTop: 10 },
});
