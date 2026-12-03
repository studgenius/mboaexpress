import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { parseConfirmation, verifySignature } from "../../supabase/functions/payment-webhook/verify";

const secret = "whsec_test";
const body = JSON.stringify({ reference: "MTNM-ABC123", status: "SUCCESSFUL" });
const sign = (b: string, s = secret) => createHmac("sha256", s).update(b).digest("hex");

test("accepts a correct HMAC-SHA256 signature (with or without sha256= prefix)", async () => {
  assert.equal(await verifySignature(body, sign(body), secret), true);
  assert.equal(await verifySignature(body, `sha256=${sign(body)}`, secret), true);
});

test("rejects wrong secret, tampered body, missing or malformed signature", async () => {
  assert.equal(await verifySignature(body, sign(body, "other"), secret), false);
  assert.equal(await verifySignature(body.replace("ABC123", "ABC999"), sign(body), secret), false);
  assert.equal(await verifySignature(body, null, secret), false);
  assert.equal(await verifySignature(body, "zz-not-hex", secret), false);
  assert.equal(await verifySignature(body, sign(body), ""), false);
});

test("parses only final statuses with a safe reference", () => {
  assert.deepEqual(parseConfirmation({ reference: "MTNM-ABC123", status: "SUCCESSFUL" }), { reference: "MTNM-ABC123", success: true });
  assert.deepEqual(parseConfirmation({ reference: "ORAN-XYZ789", status: "failed" }), { reference: "ORAN-XYZ789", success: false });
  assert.equal(parseConfirmation({ reference: "MTNM-ABC123", status: "PENDING" }), null);
  assert.equal(parseConfirmation({ reference: "x'; drop table", status: "paid" }), null);
  assert.equal(parseConfirmation("nope"), null);
});
