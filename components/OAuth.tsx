import React from "react";
import { Alert, Text, View } from "react-native";
import { Image } from "expo-image";
import { useSSO } from "@clerk/expo";
import { router } from "expo-router";

import CustomButton from "./CustomButton";
import { icons } from "@/constants";
import { googleSSO } from "../lib/auth";

const OAuth = () => {
  const { startSSOFlow } = useSSO();

  // googleSSO (lib/auth.ts) activates the session and, for a first-time
  // Google sign-up, creates the app's user row — previously Google users never
  // got one.
  const handleGoogleSignIn = async () => {
    const result = await googleSSO(startSSOFlow);

    if (result.success) {
      router.replace("/(root)/(tabs)/home");
      return;
    }

    // "no_session" means the user closed the Google window: stay quiet.
    if (result.code !== "no_session") {
      Alert.alert(
        "Google Sign-In Failed",
        result.message || "Unable to sign in with Google. Please try again.",
      );
    }
  };

  return (
    <View>
      <View className="flex flex-row justify-center items-center mt-4 gap-x-3">
        <View className="flex-1 h-[1px] bg-general-100" />

        <Text className="text-lg">Or</Text>

        <View className="flex-1 h-[1px] bg-general-100" />
      </View>

      <CustomButton
        title="Log in with Google"
        className="mt-5 w-full shadow-none"
        IconLeft={() => (
          <Image
            source={icons.google}
            contentFit="contain"
            style={{
              width: 20,
              height: 20,
              marginHorizontal: 8,
            }}
          />
        )}
        bgVariant="outline"
        textVariant="primary"
        onPress={handleGoogleSignIn}
      />
    </View>
  );
};

export default OAuth;
