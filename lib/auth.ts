import * as SecureStore from "expo-secure-store";

import { fetchAPI } from "./fetch";

export const tokenCache = {
  async getToken(key: string) {
    try {
      const item = await SecureStore.getItemAsync(key);

      if (item) {
        console.log(`${key} was used 🔐`);
      } else {
        console.log("No values stored under key:", key);
      }

      return item;
    } catch (error) {
      console.error("SecureStore get item error:", error);

      await SecureStore.deleteItemAsync(key);

      return null;
    }
  },

  async saveToken(key: string, value: string) {
    try {
      await SecureStore.setItemAsync(key, value);
    } catch (error) {
      console.error("SecureStore save item error:", error);
    }
  },
};

export const googleSSO = async (startSSOFlow: any) => {
  try {
    const { createdSessionId, setActive, signUp } = await startSSOFlow({
      strategy: "oauth_google",
    });

    if (!createdSessionId) {
      return {
        success: false,
        code: "no_session",
        message: "Google sign-in did not create a session.",
      };
    }

    if (!setActive) {
      return {
        success: false,
        code: "no_set_active",
        message: "Unable to activate the Google session.",
      };
    }

    await setActive({
      session: createdSessionId,
    });

    // Create the app's user row only for a brand-new Clerk sign-up. The server
    // takes the Clerk user id from the session token (now active), so it is not
    // sent. A failure here must not undo a successful sign-in; the endpoint is
    // idempotent and can be retried later.
    if (signUp?.createdUserId) {
      const email = signUp.emailAddress ?? "";
      const name =
        `${signUp.firstName ?? ""} ${signUp.lastName ?? ""}`.trim() ||
        email.split("@")[0];

      try {
        await fetchAPI("/(api)/user", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name, email }),
        });
      } catch (userError) {
        console.warn("Could not create the app user record:", userError);
      }
    }

    return {
      success: true,
      code: "success",
      message: "You have successfully signed in with Google.",
    };
  } catch (error: any) {
    console.error("Google SSO error:", error);

    return {
      success: false,
      code: error?.code,
      message:
        error?.errors?.[0]?.longMessage ||
        error?.message ||
        "Unable to sign in with Google.",
    };
  }
};
