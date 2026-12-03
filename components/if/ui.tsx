/** Shared look for Moves If screens: dark, lime, Inter, floating cards. */
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import Animated, { FadeInDown } from "react-native-reanimated";

export const C = {
  bg: "#0a0a0a",
  card: "#141414",
  line: "#242424",
  field: "#151515",
  text: "#ffffff",
  dim: "#8a8a8a",
  soft: "#cfcfcf",
  lime: "#81FB02",
  limeBg: "#14200a",
  red: "#ef4444",
};

export function Screen({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View style={[s.screen, { paddingTop: insets.top + 6 }]}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={s.back} hitSlop={8}>
          <Feather name="chevron-left" size={24} color={C.text} />
        </Pressable>
        <Text style={s.title}>{title}</Text>
        <View style={{ flex: 1 }} />
        {right}
      </View>
      {children}
    </View>
  );
}

/** Every Moves If screen says plainly that this is test money. */
export function TestMoneyTag() {
  return (
    <View style={s.tag}>
      <View style={s.tagDot} />
      <Text style={s.tagText}>Devnet · test money</Text>
    </View>
  );
}

export function Rise({ i = 0, children, style }: { i?: number; children: React.ReactNode; style?: ViewStyle }) {
  return (
    <Animated.View entering={FadeInDown.delay(i * 70).duration(420)} style={style}>
      {children}
    </Animated.View>
  );
}

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: ViewStyle; onPress?: () => void }) {
  if (onPress)
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>
        {children}
      </Pressable>
    );
  return <View style={[s.card, style]}>{children}</View>;
}

export function Button({
  label,
  onPress,
  kind = "primary",
  busy,
  disabled,
  icon,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "ghost" | "danger";
  busy?: boolean;
  disabled?: boolean;
  icon?: keyof typeof Feather.glyphMap;
}) {
  const primary = kind === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [
        s.btn,
        primary ? s.btnPrimary : s.btnGhost,
        kind === "danger" && { borderColor: "#5a1d1d" },
        (disabled || busy) && { opacity: 0.5 },
        pressed && { transform: [{ scale: 0.98 }] },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? C.bg : C.text} />
      ) : (
        <>
          {icon ? <Feather name={icon} size={18} color={primary ? C.bg : C.text} style={{ marginRight: 8 }} /> : null}
          <Text style={[s.btnText, { color: primary ? C.bg : kind === "danger" ? "#ff8a8a" : C.text }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Field({ label, ...p }: TextInputProps & { label: string }) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput placeholderTextColor="#5a5a5a" style={s.fieldInput} {...p} />
    </View>
  );
}

export function Chip({ label, on, onPress, sub }: { label: string; on?: boolean; onPress: () => void; sub?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!on }} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.chipText, on && { color: C.text }]}>{label}</Text>
      {sub ? <Text style={[s.chipSub, on && { color: C.lime }]}>{sub}</Text> : null}
    </Pressable>
  );
}

export function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={s.rowK}>{k}</Text>
      <Text style={[s.rowV, strong && { color: C.lime, fontFamily: "Inter_700Bold" }]}>{v}</Text>
    </View>
  );
}

export function Notice({ text, tone = "info" }: { text: string; tone?: "info" | "error" }) {
  return (
    <View style={[s.notice, tone === "error" && { borderColor: "#5a1d1d" }]}>
      <Feather name={tone === "error" ? "alert-circle" : "info"} size={16} color={tone === "error" ? "#ff8a8a" : C.dim} />
      <Text style={[s.noticeText, tone === "error" && { color: "#ff8a8a" }]}>{text}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingBottom: 6 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: C.text, fontSize: 18, fontFamily: "Inter_700Bold" },
  tag: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", backgroundColor: "#1a1405", borderColor: "#3d3008", borderWidth: 1, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4, gap: 6 },
  tagDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#FFD43B" },
  tagText: { color: "#FFD43B", fontSize: 11, fontFamily: "Inter_600SemiBold", letterSpacing: 0.4 },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: 20, padding: 16 },
  btn: { height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", flexDirection: "row" },
  btnPrimary: { backgroundColor: C.lime },
  btnGhost: { backgroundColor: "#1a1a1a", borderWidth: 1, borderColor: "#2e2e2e" },
  btnText: { fontSize: 16, fontFamily: "Inter_700Bold" },
  field: { backgroundColor: C.field, borderColor: "#262626", borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8 },
  fieldLabel: { color: C.dim, fontSize: 11, fontFamily: "Inter_500Medium" },
  fieldInput: { color: C.text, fontSize: 16, fontFamily: "Inter_600SemiBold", paddingVertical: 4 },
  chip: { flex: 1, minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: "#2a2a2a", backgroundColor: C.field, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  chipOn: { borderColor: C.lime, borderWidth: 1.5, backgroundColor: C.limeBg },
  chipText: { color: C.soft, fontSize: 14, fontFamily: "Inter_600SemiBold", textAlign: "center" },
  chipSub: { color: C.dim, fontSize: 11, fontFamily: "Inter_600SemiBold", marginTop: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, borderBottomColor: "#202020", borderBottomWidth: 1, gap: 12 },
  rowK: { color: C.dim, fontSize: 14, fontFamily: "Inter_400Regular" },
  rowV: { color: C.text, fontSize: 14, fontFamily: "Inter_600SemiBold", flexShrink: 1, textAlign: "right" },
  notice: { flexDirection: "row", gap: 10, borderWidth: 1, borderColor: "#262626", borderStyle: "dashed", borderRadius: 16, padding: 12, alignItems: "flex-start" },
  noticeText: { color: C.dim, fontSize: 13, lineHeight: 19, flex: 1, fontFamily: "Inter_400Regular" },
  h1: { color: C.text, fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  label: { color: C.dim, fontSize: 11, letterSpacing: 2, fontFamily: "Inter_600SemiBold" },
  body: { color: C.dim, fontSize: 14, lineHeight: 20, fontFamily: "Inter_400Regular" },
  big: { color: C.text, fontSize: 40, fontFamily: "Inter_700Bold", letterSpacing: -1.5 },
});
