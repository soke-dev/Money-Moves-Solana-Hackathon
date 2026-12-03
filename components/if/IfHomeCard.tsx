/** Home entry to Moves If. Hidden unless the server lets this person in. */
import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { useMovesIfOpen } from "@/services/moves-if";

export function IfHomeCard() {
  const open = useMovesIfOpen();
  const router = useRouter();
  if (!open) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Moves If"
      onPress={() => router.push("/if" as any)}
      style={({ pressed }) => ({
        marginHorizontal: 20,
        marginTop: 14,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        backgroundColor: "#141414",
        borderColor: "#242424",
        borderWidth: 1,
        borderRadius: 20,
        padding: 14,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ width: 46, height: 46, borderRadius: 23, borderWidth: 1.5, borderColor: "#81FB02", alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: "#81FB02", fontFamily: "Inter_700Bold", fontSize: 17 }}>If</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: 15 }}>Moves If</Text>
        <Text style={{ color: "#8a8a8a", fontFamily: "Inter_400Regular", fontSize: 12.5, marginTop: 2 }}>Bets, rewards and shields. Test money on devnet.</Text>
      </View>
      <Feather name="chevron-right" size={20} color="#6a6a6a" />
    </Pressable>
  );
}
