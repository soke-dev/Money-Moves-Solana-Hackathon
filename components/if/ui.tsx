/**
 * The Moves If look: the app's own theme (light and dark), in the Finance
 * tab's clothes. A faint dot field behind the header, monospaced small print,
 * oversized vector art clipped by the tiles, grouped lists with hairlines
 * instead of a box around every field, and money steps through the app's own
 * payment flow (slide, the route while it goes through, the result).
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
  RefreshControl,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import Svg, { Circle, Path, Line, Rect, G } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useColors } from "@/hooks/useColors";
import { useKeyboardHeight } from "@/hooks/useKeyboardHeight";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useTheme } from "@/context/ThemeContext";
import { PaymentRoute, RouteIcon } from "@/components/flow/PaymentRoute";
import { ResultView } from "@/components/flow/ResultView";
import { movesIf, onIfStep } from "@/services/moves-if";

export const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

// ── screen ───────────────────────────────────────────────────────────────────

/** The dot field and two arcs the Finance tab has, behind the header. */
export function DotField({ height = 300 }: { height?: number }) {
  const colors = useColors();
  return (
    <View style={[st.pattern, { height }]} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 390 300" preserveAspectRatio="xMidYMin slice">
        {Array.from({ length: 8 }).map((_, r) =>
          Array.from({ length: 12 }).map((__, c) => (
            <Circle key={r + "-" + c} cx={10 + c * 34} cy={14 + r * 34} r={1.3} fill={colors.primary} opacity={0.15 - r * 0.018} />
          )),
        )}
        <Path d="M-20 240 C 80 240, 120 130, 220 110 S 360 50, 420 10" stroke={colors.primary} strokeWidth={1.1} fill="none" opacity={0.18} />
      </Svg>
    </View>
  );
}

/**
 * Scrolls a focused input into view above the keyboard. Making room for the
 * keyboard isn't enough on its own: Android doesn't always scroll the field
 * being typed in into that room, so every input here asks for it.
 */
const RevealCtx = createContext<(node: any) => void>(() => {});
export const useReveal = () => useContext(RevealCtx);

export function IfScreen({
  eyebrow,
  title,
  children,
  footer,
  onRefresh,
  right,
}: {
  eyebrow?: string;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onRefresh?: () => void;
  right?: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // While typing, the slide steps aside and the list shrinks above the keyboard,
  // so the field being typed in stays in view (Android lifts by measurement,
  // iOS by the scroll view's own keyboard insets).
  const kb = useKeyboardHeight();
  const [typing, setTyping] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const reveal = useCallback((node: any) => {
    const target = node?.current ?? node;
    if (!target || !contentRef.current) return;
    // After the keyboard has opened and the list has shrunk above it.
    setTimeout(
      () => {
        try {
          target.measureLayout(
            contentRef.current as any,
            (_x: number, y: number) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 140), animated: true }),
            () => {},
          );
        } catch {}
      },
      Platform.OS === "android" ? 350 : 150,
    );
  }, []);
  useEffect(() => {
    const a = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setTyping(true));
    const b = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setTyping(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  return (
    <View style={[st.root, { backgroundColor: colors.background }]}>
      <DotField height={insets.top + 260} />
      <View style={[st.head, { paddingTop: insets.top + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} hitSlop={8} style={[st.back, { backgroundColor: colors.card }]}>
          <Feather name="chevron-left" size={20} color={colors.foreground} />
        </Pressable>
        <View style={{ flex: 1 }} />
        {right}
      </View>
      <ScrollView
        ref={scrollRef}
        style={Platform.OS === "android" && kb ? { marginBottom: kb } : undefined}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: footer && !typing ? 150 + insets.bottom : 48 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        refreshControl={onRefresh ? <RefreshControl refreshing={false} onRefresh={onRefresh} tintColor={colors.primary} /> : undefined}
      >
        <RevealCtx.Provider value={reveal}>
        <View ref={contentRef} collapsable={false}>
        {eyebrow || title ? (
          <Rise>
            {eyebrow ? <Text style={[st.eyebrow, { color: colors.primary }]}>{eyebrow}</Text> : null}
            {title ? <Text style={[st.title, { color: colors.foreground }]}>{title}</Text> : null}
          </Rise>
        ) : null}
        {children}
        </View>
        </RevealCtx.Provider>
      </ScrollView>
      {footer && !typing ? (
        <View style={[st.footer, { paddingBottom: insets.bottom + 14 }]} pointerEvents="box-none">
          <LinearGradient colors={[colors.background + "00", colors.background, colors.background]} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          {footer}
        </View>
      ) : null}
    </View>
  );
}

/** The "?" in the header: how it works and questions, for this screen. */
export function HelpButton({ topic }: { topic: "if" | "cover" }) {
  const colors = useColors();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="How it works"
      onPress={() => router.push(`/if/faq?topic=${topic}` as any)}
      hitSlop={8}
      style={({ pressed }) => [st.back, { backgroundColor: colors.card }, pressed && { opacity: 0.7 }]}
    >
      <Ionicons name="help" size={20} color={colors.foreground} />
    </Pressable>
  );
}

/** The dev preview turns entrances off, so a screenshot shows every row. */
let entrances = true;
export function setEntrances(on: boolean) {
  entrances = on;
}

export function Rise({ i = 0, children, style }: { i?: number; children: React.ReactNode; style?: ViewStyle }) {
  if (!entrances) return <View style={style}>{children}</View>;
  return (
    <Animated.View entering={FadeInDown.delay(i * 60).duration(380)} style={style}>
      {children}
    </Animated.View>
  );
}

/** Practice money, said plainly on every screen. */
export function PracticeTag() {
  const colors = useColors();
  return (
    <View style={[st.tag, { borderColor: colors.warning + "55" }]}>
      <View style={[st.tagDot, { backgroundColor: colors.warning }]} />
      <Text style={[st.tagText, { color: colors.warning }]}>ON SOLANA</Text>
    </View>
  );
}

export function Label({ children, right, style }: { children: string; right?: React.ReactNode; style?: ViewStyle }) {
  const colors = useColors();
  return (
    <View style={[st.labelRow, style]}>
      <Text style={[st.label, { color: colors.mutedForeground }]}>{children}</Text>
      {right}
    </View>
  );
}

export function Body({ children, style }: { children: React.ReactNode; style?: any }) {
  const colors = useColors();
  return <Text style={[st.body, { color: colors.mutedForeground }, style]}>{children}</Text>;
}

// ── grouped lists ─────────────────────────────────────────────────────────────

/** Rows on one card, divided by hairlines. */
export function Group({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const colors = useColors();
  const flat = (nodes: React.ReactNode): React.ReactNode[] =>
    React.Children.toArray(nodes).flatMap((c: any) => (c?.type === React.Fragment ? flat(c.props.children) : [c]));
  const items = flat(children).filter(Boolean);
  return (
    <View style={[st.group, { backgroundColor: colors.card }, style]}>
      {items.map((c, i) => (
        <View key={i} style={i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border } : undefined}>
          {c}
        </View>
      ))}
    </View>
  );
}

export function ListRow({
  title,
  sub,
  right,
  rightSub,
  rightTone,
  onPress,
  selected,
  icon,
  children,
}: {
  title: string;
  sub?: string;
  right?: string;
  rightSub?: string;
  rightTone?: "good" | "muted" | "warn";
  onPress?: () => void;
  selected?: boolean;
  icon?: keyof typeof Feather.glyphMap;
  children?: React.ReactNode;
}) {
  const colors = useColors();
  const tone = rightTone === "good" ? colors.primary : rightTone === "warn" ? colors.warning : colors.mutedForeground;
  const inner = (
    <View style={st.row}>
      {selected !== undefined ? (
        <View style={[st.radio, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : "transparent" }]}>
          {selected ? <Feather name="check" size={12} color={colors.primaryForeground} /> : null}
        </View>
      ) : icon ? (
        <Feather name={icon} size={19} color={colors.primary} style={{ width: 22 }} />
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[st.rowTitle, { color: colors.foreground }]} numberOfLines={2}>
          {title}
        </Text>
        {sub ? (
          <Text style={[st.rowSub, { color: colors.mutedForeground }]} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
        {children}
      </View>
      {right || rightSub ? (
        <View style={{ alignItems: "flex-end" }}>
          {right ? <Text style={[st.rowRight, { color: colors.foreground }]}>{right}</Text> : null}
          {rightSub ? <Text style={[st.rowRightSub, { color: tone }]}>{rightSub}</Text> : null}
        </View>
      ) : onPress ? (
        <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
      ) : null}
    </View>
  );
  if (!onPress) return inner;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={selected !== undefined ? { selected } : undefined} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {inner}
    </Pressable>
  );
}

/** The chance of a side, as a thin bar. */
export function OddsBar({ p }: { p: number | null }) {
  const colors = useColors();
  return (
    <View style={[st.bar, { backgroundColor: colors.muted }]}>
      <View style={{ width: `${Math.max(3, Math.min(100, Math.round((p ?? 0) * 100)))}%`, height: "100%", borderRadius: 2, backgroundColor: colors.primary }} />
    </View>
  );
}

/** Key and value, in a group. */
export function Stat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  const colors = useColors();
  return (
    <View style={st.stat}>
      <Text style={[st.statK, { color: colors.mutedForeground }]}>{k}</Text>
      <Text style={[st.statV, { color: strong ? colors.primary : colors.foreground }, strong && { fontFamily: "Inter_800ExtraBold" }]} numberOfLines={2}>
        {v}
      </Text>
    </View>
  );
}

/**
 * Where it sits on chain, as two rows: the transaction you locked it with
 * (your oldest signed one on this account) and the account itself. Both open
 * the Solana explorer.
 */
export function OnChainRows({ address }: { address: string | null | undefined }) {
  const colors = useColors();
  const [tx, setTx] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!address) return;
    let live = true;
    movesIf
      .onchain(address)
      .then((r) => {
        const ok = r.txs.filter((t) => t.ok);
        const lock = [...ok].reverse().find((t) => t.mine) ?? null;
        if (live) setTx(lock?.sig ?? null);
      })
      .catch(() => live && setTx(null));
    return () => {
      live = false;
    };
  }, [address]);
  if (!address) return null;
  const open = (path: string) => Linking.openURL(`https://explorer.solana.com/${path}?cluster=devnet`).catch(() => {});
  const short = (x: string) => `${x.slice(0, 6)}…${x.slice(-6)}`;
  const row = (k: string, v: string, onPress?: () => void, divided?: boolean) => (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [st.stat, divided && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, pressed && { opacity: 0.6 }]}
    >
      <Text style={[st.statK, { color: colors.mutedForeground }]}>{k}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
        <Text style={[st.statV, { color: onPress ? colors.primary : colors.mutedForeground, fontFamily: MONO, fontSize: 13 }]} numberOfLines={1}>
          {v}
        </Text>
        {onPress ? <Feather name="external-link" size={13} color={colors.primary} /> : null}
      </View>
    </Pressable>
  );
  return (
    <>
      {tx === undefined ? row("Transaction", "Loading…") : tx ? row("Transaction", short(tx), () => open(`tx/${tx}`)) : null}
      {row("Held at", short(address), () => open(`address/${address}`), tx !== null)}
    </>
  );
}

// ── inputs ────────────────────────────────────────────────────────────────────

export function Segment<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  const colors = useColors();
  return (
    <View style={[st.seg, { backgroundColor: colors.card }]}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} onPress={() => onChange(o.id)} accessibilityRole="button" accessibilityState={{ selected: on }} style={[st.segItem, on && { backgroundColor: colors.foreground }]}>
            <Text style={[st.segText, { color: on ? colors.background : colors.mutedForeground }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Pills<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T | null; onChange: (t: T) => void }) {
  const colors = useColors();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={[st.pill, { backgroundColor: on ? colors.primary : colors.card }]}
          >
            <Text style={[st.pillText, { color: on ? colors.primaryForeground : colors.foreground }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** When something is decided: a quick choice, or a date picked on a calendar. */
export type Deadline = { id: string; date?: Date };
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 0);

/** The moment a Deadline stands for. */
export function deadlineOf(v: Deadline, options: { id: string; ms: number }[]): Date {
  if (v.id === "custom" && v.date) return endOfDay(v.date);
  return new Date(Date.now() + (options.find((o) => o.id === v.id)?.ms ?? 24 * 3600e3));
}

export function DecideBy({ options, value, onChange }: { options: { id: string; label: string; ms: number }[]; value: Deadline; onChange: (v: Deadline) => void }) {
  const colors = useColors();
  const { isDark } = useTheme();
  const [picking, setPicking] = useState(false);
  const min = new Date(Date.now() + 24 * 3600e3);
  const max = new Date(Date.now() + 29 * 24 * 3600e3);
  const picked = value.id === "custom" && value.date ? value.date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) : null;
  return (
    <>
      <Pills
        options={[...options.map((o) => ({ id: o.id, label: o.label })), { id: "custom", label: picked ?? "Pick a date" }]}
        value={value.id}
        onChange={(id) => {
          if (id === "custom") setPicking(true);
          else onChange({ id });
        }}
      />
      {picking ? (
        <View style={Platform.OS === "ios" ? [st.pickBox, { backgroundColor: colors.card }] : undefined}>
          <DateTimePicker
            value={value.date ?? min}
            mode="date"
            minimumDate={min}
            maximumDate={max}
            display={Platform.OS === "ios" ? "inline" : "default"}
            themeVariant={isDark ? "dark" : "light"}
            accentColor={colors.primary}
            onChange={(e, d) => {
              if (Platform.OS !== "ios") setPicking(false);
              if (e.type === "dismissed" || !d) return;
              onChange({ id: "custom", date: d });
            }}
          />
          {Platform.OS === "ios" ? (
            <Pressable onPress={() => setPicking(false)} style={st.pickDone} hitSlop={8}>
              <Text style={[st.pickDoneText, { color: colors.primary }]}>Done</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

/** The amount, large, with quick picks under it. */
export function AmountInput({ value, onChange, presets, caption }: { value: string; onChange: (v: string) => void; presets: number[]; caption?: string }) {
  const colors = useColors();
  const reveal = useReveal();
  const amountRef = useRef<TextInput>(null);
  return (
    <View style={[st.amountWrap, { backgroundColor: colors.card }]}>
      {/* The figure is plain text, so it sits centred the same on every phone;
          an invisible input over it takes the typing. */}
      <View style={st.amountRow}>
        <Text style={[st.amountSign, { color: colors.mutedForeground }]}>$</Text>
        <Text style={[st.amount, { color: value ? colors.foreground : colors.mutedForeground }]} numberOfLines={1}>
          {value || "0"}
        </Text>
        <TextInput
          ref={amountRef}
          onFocus={() => reveal(amountRef)}
          value={value}
          onChangeText={(t) => onChange(t.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
          keyboardType="decimal-pad"
          style={st.amountInput}
          caretHidden
          maxLength={7}
          accessibilityLabel="Amount in dollars"
        />
      </View>
      {caption ? <Text style={[st.amountCaption, { color: colors.mutedForeground }]}>{caption}</Text> : null}
      <View style={st.presets}>
        {presets.map((p) => {
          const on = Number(value) === p;
          return (
            <Pressable key={p} onPress={() => onChange(String(p))} style={[st.preset, { backgroundColor: on ? colors.foreground : colors.background }]}>
              <Text style={[st.presetText, { color: on ? colors.background : colors.foreground }]}>${p}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A username being checked as it's typed. */
export type UserCheck = { state: "idle" | "checking" | "ok" | "bad" | "unchecked"; msg?: string };
/** Good to send: found, or the check couldn't run (the server checks again on send). */
export const namePasses = (c: UserCheck) => c.state === "ok" || c.state === "unchecked";

/** Checks a Money Moves username after a short pause in typing. */
export function useUserCheck(name: string): UserCheck {
  const [check, setCheck] = useState<UserCheck>({ state: "idle" });
  useEffect(() => {
    const n = name.trim().replace(/^@/, "");
    if (n.length < 2) {
      setCheck({ state: "idle" });
      return;
    }
    setCheck({ state: "checking" });
    let live = true;
    const t = setTimeout(() => {
      movesIf
        .person(n)
        .then((r) => live && setCheck({ state: "ok", msg: `@${r.username}` }))
        .catch((e: any) => {
          if (!live) return;
          // A reason from the server means the name really can't take part. No reason means
          // the check itself couldn't run: don't block on that, the server checks again on send.
          const reason = e?.response?.data?.error;
          setCheck(reason ? { state: "bad", msg: reason } : { state: "unchecked" });
        });
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [name]);
  return check;
}

/** A field inside a group row: a small label over the input, "@" for usernames, and the username's check under it. */
export function FieldRow({ label, handle, check, ...p }: TextInputProps & { label: string; handle?: boolean; check?: UserCheck }) {
  const colors = useColors();
  const reveal = useReveal();
  const ref = useRef<TextInput>(null);
  const tone = check?.state === "ok" ? colors.primary : check?.state === "bad" ? colors.destructive : colors.mutedForeground;
  return (
    <View style={st.fieldRow}>
      <Text style={[st.fieldLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {handle ? <Text style={[st.fieldAt, { color: colors.mutedForeground }]}>@</Text> : null}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.mutedForeground + "99"}
          autoCapitalize={handle ? "none" : p.autoCapitalize}
          autoCorrect={!handle}
          style={[st.fieldInput, { color: colors.foreground }]}
          {...p}
          onFocus={(e) => {
            reveal(ref);
            p.onFocus?.(e);
          }}
          value={handle ? String(p.value ?? "").replace(/^@/, "") : p.value}
          onChangeText={(t) => p.onChangeText?.(handle ? t.replace(/^@/, "").trim() : t)}
        />
        {check && check.state !== "idle" && check.state !== "unchecked" ? (
          check.state === "checking" ? (
            <ActivityIndicator size="small" color={colors.mutedForeground} />
          ) : (
            <Feather name={check.state === "ok" ? "check-circle" : "x-circle"} size={18} color={tone} />
          )
        ) : null}
      </View>
      {check?.state === "bad" ? <Text style={[st.checkMsg, { color: tone }]}>{check.msg}</Text> : null}
      {check?.state === "ok" ? <Text style={[st.checkMsg, { color: tone }]}>Found {check.msg}</Text> : null}
    </View>
  );
}

// ── buttons and notes ─────────────────────────────────────────────────────────

export function Button({ label, onPress, kind = "primary", busy, disabled, icon }: { label: string; onPress: () => void; kind?: "primary" | "quiet" | "danger"; busy?: boolean; disabled?: boolean; icon?: keyof typeof Feather.glyphMap }) {
  const colors = useColors();
  const bg = kind === "primary" ? colors.primary : colors.card;
  const fg = kind === "primary" ? colors.primaryForeground : kind === "danger" ? colors.destructive : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [st.btn, { backgroundColor: bg }, (disabled || busy) && { opacity: 0.45 }, pressed && { transform: [{ scale: 0.985 }] }]}
    >
      {icon ? <Feather name={icon} size={17} color={fg} /> : null}
      <Text style={[st.btnText, { color: fg }]}>{busy ? "One moment…" : label}</Text>
    </Pressable>
  );
}

export function Note({ text, tone = "info", icon }: { text: string; tone?: "info" | "error" | "good"; icon?: keyof typeof Feather.glyphMap }) {
  const colors = useColors();
  const c = tone === "error" ? colors.destructive : tone === "good" ? colors.primary : colors.mutedForeground;
  return (
    <View style={st.note}>
      <Feather name={icon ?? (tone === "error" ? "alert-circle" : tone === "good" ? "check-circle" : "info")} size={15} color={c} style={{ marginTop: 2 }} />
      <Text style={[st.noteText, { color: tone === "info" ? colors.mutedForeground : c }]}>{text}</Text>
    </View>
  );
}

/** How something plays out, as numbered steps on a line. */
export function Steps({ steps, current }: { steps: { title: string; sub?: string }[]; current?: number }) {
  const colors = useColors();
  const state = (i: number) => (current === undefined ? "plain" : i < current ? "done" : i === current ? "now" : "next");
  return (
    <View style={{ paddingHorizontal: 4 }}>
      {steps.map((s, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 14 }}>
          <View style={{ alignItems: "center", width: 22 }}>
            {state(i) === "done" ? (
              <View style={[st.stepDot, { borderColor: colors.primary, backgroundColor: colors.primary }]}>
                <Feather name="check" size={12} color={colors.primaryForeground} />
              </View>
            ) : (
              <View style={[st.stepDot, { borderColor: state(i) === "next" ? colors.border : colors.primary }]}>
                <Text style={[st.stepNum, { color: state(i) === "next" ? colors.mutedForeground : colors.primary }]}>{i + 1}</Text>
              </View>
            )}
            {i < steps.length - 1 ? <View style={[st.stepLine, { backgroundColor: colors.border }]} /> : null}
          </View>
          <View style={{ flex: 1, paddingBottom: i < steps.length - 1 ? 16 : 0 }}>
            <Text style={[st.stepTitle, { color: state(i) === "next" ? colors.mutedForeground : colors.foreground }]}>{s.title}</Text>
            {s.sub ? <Text style={[st.stepSub, { color: colors.mutedForeground }]}>{s.sub}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

// ── art ───────────────────────────────────────────────────────────────────────

/**
 * Line art for each kind, drawn in the theme's green: two sides of a call, a
 * flag at the top of a climb, a shield over a price that dips toward a line.
 * Sized large and clipped by its tile, so it reads as texture.
 */
export function Art({ kind, size = 120, opacity = 1 }: { kind: "call" | "friends" | "reward" | "cover" | "if"; size?: number; opacity?: number }) {
  const colors = useColors();
  const c = colors.primary;
  // Moves If and Cover have their own marks, tinted to the theme.
  if (kind === "if" || kind === "cover") {
    return (
      <Image
        source={kind === "if" ? require("@/assets/images/forecasts.png") : require("@/assets/images/protection.png")}
        style={{ width: size * 0.86, height: size * 0.86, margin: size * 0.07, tintColor: c, opacity, resizeMode: "contain" }}
      />
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" opacity={opacity}>
      {kind === "call" ? (
        <G stroke={c} strokeWidth={3} fill="none" strokeLinecap="round">
          <Circle cx={46} cy={60} r={30} />
          <Circle cx={74} cy={60} r={30} />
          <Path d="M60 34 A30 30 0 0 1 60 86 A30 30 0 0 1 60 34" fill={c} fillOpacity={0.35} stroke="none" />
          <Path d="M28 100 L92 100" strokeDasharray="2 6" />
        </G>
      ) : kind === "friends" ? (
        <G stroke={c} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Circle cx={38} cy={40} r={14} />
          <Circle cx={82} cy={40} r={14} fill={c} fillOpacity={0.35} />
          <Path d="M14 96 C 14 76, 26 66, 38 66 S 58 72, 60 82" />
          <Path d="M106 96 C 106 76, 94 66, 82 66 S 62 72, 60 82" />
          <Path d="M50 104 L60 94 L70 104" />
        </G>
      ) : kind === "reward" ? (
        <G stroke={c} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Path d="M10 100 C 34 96, 44 70, 66 64 S 96 40, 110 30" />
          <Line x1={86} y1={46} x2={86} y2={12} />
          <Path d="M86 12 L108 19 L86 26 Z" fill={c} fillOpacity={0.4} />
          <Circle cx={36} cy={80} r={9} />
          <Path d="M36 75 L36 85 M33 77.5 Q36 75 39 77.5" />
        </G>
      ) : kind === "cover" ? (
        <G stroke={c} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Path d="M60 12 L98 26 L98 58 C 98 82, 80 98, 60 108 C 40 98, 22 82, 22 58 L22 26 Z" />
          <Path d="M34 56 L46 52 L56 60 L66 50 L74 66 L86 70" />
          <Line x1={30} y1={78} x2={90} y2={78} strokeDasharray="3 5" />
        </G>
      ) : (
        <G stroke={c} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Rect x={18} y={30} width={84} height={60} rx={14} />
          <Path d="M38 74 L52 58 L64 66 L84 44" />
          <Circle cx={84} cy={44} r={5} fill={c} />
        </G>
      )}
    </Svg>
  );
}

/** A tile in the Finance tab's style: status in small print, a big title, art clipped at the corner. */
export function Tile({ kind, status, title, sub, onPress, lit, height = 148 }: { kind: "call" | "reward" | "cover" | "if"; status: string; title: string; sub: string; onPress: () => void; lit?: boolean; height?: number }) {
  const colors = useColors();
  const { isDark } = useTheme();
  const wash: readonly [string, string, string] = isDark ? ["#22380FCC", "#131F0BE6", colors.card] : ["#D9F2B0", "#EAF8D6", colors.card];
  const body = (
    <>
      <View style={st.tileArt} pointerEvents="none">
        <Art kind={kind} size={112} opacity={isDark ? 0.22 : 0.3} />
      </View>
      <Text style={[st.tileStatus, { color: lit ? colors.primary : colors.mutedForeground }]} numberOfLines={1}>
        {status}
      </Text>
      <View>
        <View style={st.tileTitleRow}>
          <Text style={[st.tileTitle, { color: colors.foreground }]} numberOfLines={1}>
            {title}
          </Text>
          <Feather name="arrow-up-right" size={18} color={colors.foreground} />
        </View>
        <Text style={[st.tileSub, { color: colors.mutedForeground }]} numberOfLines={2}>
          {sub}
        </Text>
      </View>
    </>
  );
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => [{ flex: 1, minWidth: 0 }, pressed && { opacity: 0.85 }]}>
      {lit ? (
        <LinearGradient colors={wash} locations={[0, 0.55, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={[st.tile, { height }]}>
          {body}
        </LinearGradient>
      ) : (
        <View style={[st.tile, { height, backgroundColor: colors.card }]}>{body}</View>
      )}
    </Pressable>
  );
}

// ── the money flow ────────────────────────────────────────────────────────────

export type FlowSpec = {
  amount: number;
  to: string;
  dest: { label: string; icon: RouteIcon };
  action: () => Promise<unknown>;
  headline: string;
  sub?: string;
  rows?: { label: string; value: string; icon?: keyof typeof Ionicons.glyphMap }[];
  /** Where Done goes; the Moves If hub by default. */
  done?: () => void;
};

/**
 * Runs a money step the way every payment in the app runs: the route while it
 * goes through (each stop ticks only when that step has really finished),
 * then the result. Render `view` instead of the screen while it's set.
 */
export function useIfFlow() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const [spec, setSpec] = useState<FlowSpec | null>(null);
  const [step, setStep] = useState(0);
  const [result, setResult] = useState<{ ok: boolean; error?: string; sig?: string } | null>(null);
  // Set on every mount, not just the first: React can mount, unmount and mount
  // again, and a flag left false would swallow the result and spin for ever.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const start = async (s: FlowSpec) => {
    setSpec(s);
    setStep(0);
    setResult(null);
    const off = onIfStep((n) => live.current && setStep(n));
    try {
      const out = await s.action();
      // Money steps return their Solana signature: shown on the result, linked to the explorer.
      const sig = typeof out === "string" && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(out) ? out : undefined;
      if (live.current) setResult({ ok: true, sig });
    } catch (e: any) {
      if (live.current) setResult({ ok: false, error: e?.message || "It didn’t go through." });
    } finally {
      off();
    }
  };

  let view: React.ReactNode = null;
  if (spec && !result) {
    view = (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
        <ScrollView contentContainerStyle={st.waitBody} showsVerticalScrollIndicator={false}>
          <PaymentRoute
            amount={spec.amount.toFixed(2)}
            unit="USDC"
            coin="USDC"
            to={spec.to}
            step={Math.min(step, 2)}
            stops={[{ label: "Your wallet", icon: "wallet" }, { label: "Solana", icon: "chain" }, spec.dest]}
            steps={[
              { label: "Set up", detail: step > 0 ? "Fees covered by Money Moves" : undefined },
              { label: "Signed with your key", detail: step > 1 ? "Your key never leaves your phone" : undefined },
              { label: "Confirmed on Solana", detail: step > 2 ? "Final" : undefined },
            ]}
          />
          <Text style={[st.waitNote, { color: colors.mutedForeground }]}>Keep this screen open while it goes through.</Text>
        </ScrollView>
      </View>
    );
  } else if (spec && result) {
    view = (
      <ResultView
        tone={result.ok ? "ok" : "failed"}
        headline={result.ok ? spec.headline : "Didn’t go"}
        value={spec.amount}
        unit="USDC"
        sub={result.ok ? spec.sub : result.error}
        rows={[
          ...(spec.rows ?? []),
          ...(result.sig
            ? [
                {
                  icon: "open-outline" as const,
                  label: "Transaction",
                  value: `${result.sig.slice(0, 6)}…${result.sig.slice(-6)}`,
                  mono: true,
                  onPress: () => Linking.openURL(`https://explorer.solana.com/tx/${result.sig}?cluster=devnet`).catch(() => {}),
                },
              ]
            : []),
          { icon: "time-outline", label: "Date", value: new Date().toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) },
        ]}
        primary={
          result.ok
            ? { label: "Done", icon: "checkmark", onPress: () => (spec.done ? spec.done() : router.replace("/if" as any)) }
            : { label: "Try again", icon: "refresh", onPress: () => setSpec(null) }
        }
        secondary={result.ok ? undefined : { label: "Go back", icon: "arrow-back", onPress: () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/finance" as any)) }}
        topPad={insets.top}
        bottomPad={insets.bottom}
      />
    );
  }
  return { start, view, reset: () => setSpec(null) };
}

// ── styles ────────────────────────────────────────────────────────────────────

const st = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  pattern: { position: "absolute", top: 0, left: 0, right: 0 },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 2, marginBottom: 8 },
  title: { fontSize: 30, lineHeight: 36, fontFamily: "Inter_800ExtraBold", letterSpacing: -1 },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 28 },

  tag: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, gap: 7 },
  tagDot: { width: 6, height: 6, borderRadius: 3 },
  tagText: { fontFamily: MONO, fontSize: 9.5, letterSpacing: 1.2 },

  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 26, marginBottom: 10, paddingHorizontal: 4 },
  label: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.8 },
  body: { fontSize: 14, lineHeight: 20, fontFamily: "Inter_400Regular" },

  group: { borderRadius: 22, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  rowTitle: { fontSize: 15, lineHeight: 20, fontFamily: "Inter_600SemiBold" },
  rowSub: { fontSize: 12.5, lineHeight: 17, fontFamily: "Inter_400Regular", marginTop: 2 },
  rowRight: { fontSize: 15, fontFamily: "Inter_700Bold" },
  rowRightSub: { fontSize: 11.5, fontFamily: "Inter_600SemiBold", marginTop: 3 },
  bar: { height: 4, borderRadius: 2, marginTop: 9, overflow: "hidden" },

  stat: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 16, paddingHorizontal: 16, paddingVertical: 13 },
  statK: { fontSize: 14, fontFamily: "Inter_400Regular" },
  statV: { fontSize: 14.5, fontFamily: "Inter_600SemiBold", flexShrink: 1, textAlign: "right" },

  seg: { flexDirection: "row", borderRadius: 999, padding: 4, marginTop: 20 },
  segItem: { flex: 1, height: 38, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  segText: { fontSize: 13.5, fontFamily: "Inter_600SemiBold" },

  pill: { height: 38, paddingHorizontal: 16, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  pillText: { fontSize: 13.5, fontFamily: "Inter_600SemiBold" },

  amountWrap: { borderRadius: 22, paddingTop: 18, paddingBottom: 14, paddingHorizontal: 16, alignItems: "center" },
  amountRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "center" },
  amountSign: { fontSize: 26, fontFamily: "Inter_700Bold", marginTop: 8, marginRight: 2 },
  amount: { fontSize: 50, lineHeight: 60, fontFamily: "Inter_800ExtraBold", letterSpacing: -2 },
  amountInput: { ...StyleSheet.absoluteFillObject, opacity: 0.011, color: "transparent", fontSize: 50 },
  amountCaption: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1, marginTop: 2 },
  presets: { flexDirection: "row", gap: 8, marginTop: 14, alignSelf: "stretch" },
  preset: { flex: 1, height: 36, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  presetText: { fontSize: 13.5, fontFamily: "Inter_700Bold" },

  fieldRow: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 },
  fieldLabel: { fontFamily: MONO, fontSize: 10, letterSpacing: 1.4 },
  fieldAt: { fontSize: 16, fontFamily: "Inter_600SemiBold", marginRight: 1 },
  fieldInput: { flex: 1, fontSize: 16, fontFamily: "Inter_600SemiBold", paddingVertical: 6 },
  pickBox: { borderRadius: 22, marginTop: 10, padding: 8 },
  pickDone: { alignSelf: "flex-end", paddingHorizontal: 12, paddingVertical: 8 },
  pickDoneText: { fontSize: 15, fontFamily: "Inter_700Bold" },
  checkMsg: { fontSize: 12, fontFamily: "Inter_500Medium", marginTop: 2 },

  btn: { height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8 },
  btnText: { fontSize: 15.5, fontFamily: "Inter_700Bold" },

  note: { flexDirection: "row", gap: 9, paddingHorizontal: 4, marginTop: 14 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 19, fontFamily: "Inter_400Regular" },

  stepDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  stepNum: { fontSize: 11, fontFamily: "Inter_700Bold" },
  stepLine: { width: 1.5, flex: 1, marginVertical: 3 },
  stepTitle: { fontSize: 14.5, fontFamily: "Inter_600SemiBold", lineHeight: 22 },
  stepSub: { fontSize: 12.5, lineHeight: 18, fontFamily: "Inter_400Regular", marginTop: 1 },

  tile: { borderRadius: 22, padding: 16, justifyContent: "space-between", overflow: "hidden" },
  tileArt: { position: "absolute", right: -18, top: -16 },
  tileStatus: { fontFamily: MONO, fontSize: 9.5, letterSpacing: 1.4 },
  tileTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  tileTitle: { fontSize: 22, lineHeight: 28, fontFamily: "Inter_800ExtraBold", letterSpacing: -0.8, flexShrink: 1 },
  tileSub: { fontFamily: MONO, fontSize: 11, lineHeight: 15, marginTop: 4 },

  waitBody: { alignItems: "center", paddingHorizontal: 20, paddingTop: 44, paddingBottom: 24 },
  waitNote: { fontSize: 12.5, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 16, paddingHorizontal: 12 },
});
