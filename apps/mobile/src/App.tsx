import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { KithApp, colors } from "@kith/ui";
import { platform } from "./platform";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.hearth }} edges={["top", "bottom", "left", "right"]}>
        <KithApp platform={platform} />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
