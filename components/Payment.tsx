import { useStripe } from "@stripe/stripe-react-native";
import { router } from "expo-router";
import React, { useRef, useState } from "react";
import { Alert, Image, Text, View } from "react-native";
import { ReactNativeModal } from "react-native-modal";

import CustomButton from "@/../components/CustomButton";
import { images } from "@/constants";
import { ApiError, fetchAPI } from "@/../lib/fetch";
import { toMinorUnits } from "@/../lib/money";
import { useLocationStore } from "@/../store";
import { PaymentProps } from "@/../types/type";

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

const Payment = ({
  fullName,
  email,
  amount,
  currency,
  driverId,
  rideTime,
  disabled,
}: PaymentProps) => {
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const {
    userAddress,
    userLongitude,
    userLatitude,
    destinationLatitude,
    destinationAddress,
    destinationLongitude,
  } = useLocationStore();

  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  // Set inside confirmHandler, read after the sheet closes.
  const rideIdRef = useRef<number | null>(null);

  // What the user sees on the sheet. The server charges its own computed fare
  // and refuses (409) if it differs from this amount.
  const amountMinor = toMinorUnits(Number(amount), currency);

  const initializePaymentSheet = () =>
    initPaymentSheet({
      merchantDisplayName: "MboaExpress",
      intentConfiguration: {
        mode: { amount: amountMinor, currencyCode: currency },
        confirmHandler: async (
          _paymentMethod,
          _shouldSavePaymentMethod,
          intentCreationCallback,
        ) => {
          try {
            // 1. Create the ride (pending). The server prices it.
            const { data: ride } = await fetchAPI(
              "/(api)/ride/create",
              jsonPost({
                origin_address: userAddress,
                destination_address: destinationAddress,
                origin_latitude: userLatitude,
                origin_longitude: userLongitude,
                destination_latitude: destinationLatitude,
                destination_longitude: destinationLongitude,
                ride_time: Math.round(rideTime),
                driver_id: driverId,
                expected_amount: amountMinor,
              }),
            );
            rideIdRef.current = ride.ride_id;

            // 2. Get a PaymentIntent for that ride.
            const { paymentIntent } = await fetchAPI(
              "/(api)/(stripe)/create",
              jsonPost({
                ride_id: ride.ride_id,
                name: fullName || email.split("@")[0],
                email,
              }),
            );

            // 3. The PaymentSheet confirms it on the device (incl. 3-D Secure).
            intentCreationCallback({ clientSecret: paymentIntent.client_secret });
          } catch (error) {
            const fareChanged = error instanceof ApiError && error.status === 409;
            intentCreationCallback({
              error: {
                code: "Failed",
                message: fareChanged
                  ? "The fare has changed. Go back and choose your driver again to see the new price."
                  : messageOf(error),
              },
            });
          }
        },
      },
      returnURL: "mboaexpress://book-ride",
    });

  const openPaymentSheet = async () => {
    if (busy) return;
    setBusy(true);
    rideIdRef.current = null;

    try {
      const init = await initializePaymentSheet();
      if (init.error) {
        Alert.alert("Payment unavailable", init.error.message);
        return;
      }

      const { error } = await presentPaymentSheet();
      if (error) {
        if (String(error.code) !== "Canceled") {
          Alert.alert(`Error code: ${error.code}`, error.message);
        }
        return;
      }

      // The sheet says it worked; the server double-checks with Stripe before
      // the ride is recorded as paid.
      const rideId = rideIdRef.current;
      if (rideId === null) throw new Error("Missing ride reference.");

      const { data } = await fetchAPI(
        "/(api)/(stripe)/pay",
        jsonPost({ ride_id: rideId }),
      );

      if (data.payment_status === "paid") {
        setSuccess(true);
      } else {
        Alert.alert(
          "Payment processing",
          "Your payment is being processed. The ride will show as paid in your rides once it is confirmed.",
        );
      }
    } catch (error) {
      Alert.alert("Payment error", messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <CustomButton
        title={busy ? "Processing..." : "Confirm Ride"}
        className={`my-10 ${disabled || busy ? "opacity-50" : ""}`}
        onPress={openPaymentSheet}
        disabled={disabled || busy}
      />

      <ReactNativeModal
        isVisible={success}
        onBackdropPress={() => setSuccess(false)}
      >
        <View className="flex flex-col items-center justify-center bg-white p-7 rounded-2xl">
          <Image source={images.check} className="w-28 h-28 mt-5" />

          <Text className="text-2xl text-center font-JakartaBold mt-5">
            Booking placed successfully
          </Text>

          <Text className="text-md text-general-200 font-JakartaRegular text-center mt-3">
            Thank you for your booking. Your reservation has been successfully
            placed. Please proceed with your trip.
          </Text>

          <CustomButton
            title="Back Home"
            onPress={() => {
              setSuccess(false);
              router.push("/(root)/(tabs)/home");
            }}
            className="mt-5"
          />
        </View>
      </ReactNativeModal>
    </>
  );
};

export default Payment;
