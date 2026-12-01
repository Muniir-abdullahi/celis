import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_OTP_MESSAGE, otpMessageSchema, renderOtpMessage } from "../app/lib/otp-message";
import { sendOtp, type DeliveryConfig } from "../app/lib/whatsapp-otp";
test("OTP templates require exactly one supported placeholder", () => {
  assert.equal(otpMessageSchema.parse("  Celis code: {{otp}}  "), "Celis code: {{otp}}");
  for (const value of ["Your code is 123456", "{{otp}} {{otp}}", "Code {{otp}} {{phone}}", "x".repeat(1001) + "{{otp}}", null]) {
    assert.equal(otpMessageSchema.safeParse(value).success, false);
  }
});
test("rendering uses custom text and safely falls back for absent or malformed settings", () => {
  assert.equal(renderOtpMessage("Celis code: {{otp}}", "654321"), "Celis code: 654321");
  for (const value of [undefined, "", {}, "No code"]) assert.equal(renderOtpMessage(value, "654321"), DEFAULT_OTP_MESSAGE.replace("{{otp}}", "654321"));
  assert.throws(() => renderOtpMessage(DEFAULT_OTP_MESSAGE, "arbitrary text"));
});
test("WAHA delivery actually sends the selected admin template", async () => {
  const config = { baseUrl: "https://waha.example.test", apiKey: "fixture", session: "default" } as DeliveryConfig;
  let text = "";
  await sendOtp(config, { user: { phone: "+252610000000" }, sms: { otp: "654321" } }, async (_url, init) => {
    text = JSON.parse(String(init?.body)).text;
    return new Response("{}");
  }, 1000, "Your Celis code: {{otp}}. Keep it private.");
  assert.equal(text, "Your Celis code: 654321. Keep it private.");
});
