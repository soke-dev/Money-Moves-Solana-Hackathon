/** Reward a goal: money locked on chain, theirs when they pull it off. */
import React, { useState } from "react";
import { SlideToConfirm } from "@/components/flow/SlideToConfirm";
import { AmountInput, FieldRow, Group, IfScreen, Label, Pills, Steps, namePasses, useIfFlow, useUserCheck, DecideBy, deadlineOf, type Deadline } from "@/components/if/ui";
import { money, movesIf } from "@/services/moves-if";

const WHEN = [
  { id: "1d", label: "Tomorrow", ms: 24 * 3600e3 },
  { id: "1w", label: "In a week", ms: 7 * 24 * 3600e3 },
  { id: "2w", label: "In 2 weeks", ms: 14 * 24 * 3600e3 },
  { id: "1m", label: "In a month", ms: 30 * 24 * 3600e3 },
];
const IDEAS = [
  { id: "Pass the exams", label: "Pass the exams" },
  { id: "Hit the gym 12 times this month", label: "Hit the gym 12 times" },
  { id: "Ship the project on time", label: "Ship the project" },
  { id: "Read 4 books this month", label: "Read 4 books" },
];

export default function NewReward() {
  const flow = useIfFlow();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("20");
  const [condition, setCondition] = useState("");
  const [referee, setReferee] = useState("");
  const [by, setBy] = useState<Deadline>({ id: "1w" });
  const [slideKey, setSlideKey] = useState(0);
  const amt = Number(amount) || 0;
  const toCheck = useUserCheck(to);
  const refCheck = useUserCheck(referee);
  const namesOk = namePasses(toCheck) && (!referee || namePasses(refCheck));
  const ready = namesOk && amt >= 1 && condition.trim().length >= 3;
  const them = to ? `@${to}` : "They";

  if (flow.view) return <>{flow.view}</>;

  const lock = () => {
    if (!ready) return;
    const deadline = deadlineOf(by, WHEN);
    void flow.start({
      amount: amt,
      to: `@${to}`,
      dest: { label: "Locked reward", icon: "key" },
      action: () => movesIf.reward({ recipient: to, referee: referee || undefined, condition: condition.trim(), amount: amt, deadline }),
      headline: "Reward locked",
      sub: `${them} gets it if they ${condition.trim().charAt(0).toLowerCase() + condition.trim().slice(1)}`,
      rows: [
        { icon: "calendar-outline", label: "Decide by", value: deadline.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) },
        ...(referee ? [{ icon: "shield-checkmark-outline" as const, label: "Referee", value: `@${referee}` }] : []),
      ],
    });
    setSlideKey((k) => k + 1);
  };

  return (
    <IfScreen
      eyebrow="REWARD A GOAL"
      title="Back someone’s goal"
      footer={<SlideToConfirm label={ready ? `Slide to lock ${money(amt)}` : to.length < 2 ? "Who is it for?" : !namesOk ? (toCheck.state === "checking" || refCheck.state === "checking" ? "Checking usernames…" : "Check the username") : condition.trim().length < 3 ? "Add the goal" : "Add an amount"} onConfirm={lock} disabled={!ready} resetKey={slideKey} />}
    >
      <Label>FOR</Label>
      <Group>
        <FieldRow label="THEIR MONEY MOVES USERNAME" handle placeholder="tolu" value={to} onChangeText={setTo} check={toCheck} />
      </Group>

      <Label>THEY GET</Label>
      <AmountInput value={amount} onChange={setAmount} presets={[10, 20, 50, 100]} caption="USDC" />

      <Label>IF THEY</Label>
      <Pills options={IDEAS} value={IDEAS.some((i) => i.id === condition) ? condition : null} onChange={setCondition} />
      <Group style={{ marginTop: 10 }}>
        <FieldRow label="OR IN YOUR OWN WORDS" placeholder="finish the logo by Friday" value={condition} onChangeText={setCondition} maxLength={140} multiline />
        <FieldRow label="REFEREE, IF YOU DISAGREE (OPTIONAL)" handle placeholder="ada" value={referee} onChangeText={setReferee} check={refCheck} />
      </Group>

      <Label>DECIDE BY</Label>
      <DecideBy options={WHEN} value={by} onChange={setBy} />

      <Label>HOW IT PAYS</Label>
      <Steps
        steps={[
          { title: to ? `${them} taps “I did it”` : "They tap “I did it”", sub: "Any time before the deadline." },
          { title: "You have 48 hours to say otherwise", sub: "Confirm, or say nothing, and it’s paid to them." },
          { title: referee ? `Disagree, and @${referee} decides` : "Disagree, and it stays locked", sub: referee ? "The referee only picks who gets it. They can’t move the money." : "Then it comes back to you at the deadline." },
          { title: "Not done in time?", sub: `The ${money(amt)} comes back to you.` },
        ]}
      />
    </IfScreen>
  );
}
