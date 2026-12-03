/** How Moves If and Cover work: questions that open to their answers. ?topic=if|cover */
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { useColors } from "@/hooks/useColors";
import { Body, IfScreen, Label, Steps } from "@/components/if/ui";

type QA = { q: string; a: string };

const IF_STEPS = [
  { title: "You choose what has to happen", sub: "A result, a price, a goal, or anything you and a friend agree on." },
  { title: "The money is locked on chain", sub: "Held by a Solana program, not by us and not by the other person." },
  { title: "It settles", sub: "From the official result, the price on chain, or the people in it." },
  { title: "It moves to whoever it’s owed", sub: "Straight to their wallet. Nobody has to send it by hand." },
];
const IF_FAQ: QA[] = [
  { q: "What is Moves If?", a: "Money that moves only when something happens. Back a call on a match or a price, settle a bet with a friend, or lock a reward for someone that’s theirs when they hit a goal." },
  { q: "Where is my money while it waits?", a: "Locked in a program on Solana. Neither Money Moves nor the other person can take it. It only moves by the program’s rules: to the winner, or back to you." },
  { q: "How does backing a call work?", a: "Each side of a match or price has a chance, shown as a percentage. You buy your side at that chance, so a less likely side pays more if it happens. If you’re right, each share pays $1." },
  { q: "Can I get out early?", a: "Yes. On a match or a price you can sell your side back any time before it ends, for what it’s worth at that moment. That can be more or less than you put in." },
  { q: "Who decides the result?", a: "Matches settle from the official result. Prices settle themselves from Pyth’s price feed on chain. Calls between friends settle when you both say the same winner; if you disagree, your referee decides." },
  { q: "What does a referee do?", a: "Only picks the winner when you two disagree. A referee can’t take or move any of the money." },
  { q: "What if nobody decides?", a: "On a call between friends, if no winner is agreed and there’s no referee decision in time, everyone gets their own stake back." },
  { q: "How do rewards work?", a: "You lock an amount for someone with a goal and a deadline. They tap “I did it”, and you have 48 hours to say otherwise. Confirm or stay quiet and it’s theirs. Disagree and your referee decides. Not done by the deadline? It comes back to you." },
  { q: "Are there fees?", a: "Network fees are covered by Money Moves. On a match or price, the market keeps 2% of each buy." },
  { q: "What does the tap button do?", a: "It tops your balance back up to $200 so you can keep trying things." },
];

const COVER_STEPS = [
  { title: "Pick a coin and pay once", sub: "USDT or USDC. What you pay is the most it can cost you." },
  { title: "The price is watched on chain", sub: "Pyth publishes the coin’s price on Solana. Nobody else decides, us included." },
  { title: "It slips, you’re paid", sub: "If it trades below $0.97 before the end, your payout is yours to collect." },
  { title: "It holds, the cover ends", sub: "Nothing more to pay. A new month of cover opens on its own." },
];
const COVER_FAQ: QA[] = [
  { q: "What is cover?", a: "Protection for your dollar coins. Stablecoins are meant to stay at $1, but they can slip. Cover pays you if the one you pick drops below $0.97 before it ends." },
  { q: "How much cover do I need?", a: "Tell Cover how much of the coin you hold. It shows what a slip to $0.90 would cost you, and the amount to pay so the payout makes that back. One tap fills it in." },
  { q: "How much do I get if it slips?", a: "It depends on the chance the market gives it. The less likely a slip looks, the more each dollar you pay brings back. The screen shows exactly what you’d get before you slide." },
  { q: "Who decides if it slipped?", a: "Nobody. It settles itself from Pyth’s price feed on Solana when the cover ends. If the price was below $0.97, cover pays." },
  { q: "What if the coin holds?", a: "The cover simply ends and you don’t pay anything more. What you paid was the cost of being covered." },
  { q: "Can I sell my cover early?", a: "Yes, any time before it ends, for what it’s worth at that moment. If a slip starts to look more likely, your cover is worth more." },
  { q: "How long does cover last?", a: "Each cover runs for about four weeks. When one is close to ending, the next one opens on its own." },
  { q: "Where is my money?", a: "Held by a program on Solana until it settles. Money Moves can’t take it." },
];

export default function Faq() {
  const { topic } = useLocalSearchParams<{ topic?: string }>();
  const cover = topic === "cover";
  return (
    <IfScreen eyebrow={cover ? "COVER" : "MOVES IF"} title="How it works">
      <Body style={{ marginTop: 6 }}>{cover ? "Get paid if a dollar coin slips below $0.97." : "Money that moves only when something happens."}</Body>
      <Label>IN FOUR STEPS</Label>
      <Steps steps={cover ? COVER_STEPS : IF_STEPS} />
      <Label>QUESTIONS</Label>
      <View style={{ gap: 8 }}>
        {(cover ? COVER_FAQ : IF_FAQ).map((x) => (
          <Item key={x.q} qa={x} />
        ))}
      </View>
    </IfScreen>
  );
}

function Item({ qa }: { qa: QA }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={[s.item, { backgroundColor: colors.card }]}>
      <View style={s.q}>
        <Text style={[s.qText, { color: colors.foreground }]}>{qa.q}</Text>
        <Feather name={open ? "minus" : "plus"} size={18} color={colors.mutedForeground} />
      </View>
      {open ? <Text style={[s.a, { color: colors.mutedForeground }]}>{qa.a}</Text> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  item: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14 },
  q: { flexDirection: "row", alignItems: "center", gap: 12 },
  qText: { flex: 1, fontSize: 15, lineHeight: 20, fontFamily: "Inter_600SemiBold" },
  a: { fontSize: 13.5, lineHeight: 20, fontFamily: "Inter_400Regular", marginTop: 8 },
});
