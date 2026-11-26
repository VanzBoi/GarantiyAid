import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";

// This file runs in its own process: switch the API to SMSGate mode before it loads,
// and answer SMSGate calls locally so no real phone sends a text.
process.env.SMS_PROVIDER = "smsgate";
process.env.SMSGATE_USERNAME = "synthetic-user";
process.env.SMSGATE_PASSWORD = "synthetic-pass";
const gateUrl = "https://api.sms-gate.app/3rdparty/v1/messages";
const texts: { number: string; text: string }[] = [];
let phoneOffline = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url) === gateUrl) {
    if (phoneOffline) return new Response(JSON.stringify({ error: "QueueLimitExceeded" }), { status: 503 });
    const body = JSON.parse(String(init!.body));
    texts.push({ number: body.phoneNumbers[0], text: body.textMessage.text });
    return new Response(JSON.stringify({ id: String(texts.length), state: "Pending" }), { status: 202 });
  }
  return realFetch(url, init);
}) as typeof fetch;
const { app } = await import("../src/app.ts");
const { prisma } = await import("../src/db.ts");
const { resetSmsAllowanceForTests } = await import("../src/sms.ts");

const codeIn = (text: string) => /\b(\d{6})\b/.exec(text)![1];

test("with SMSGate on, codes are texted from the phone and never returned to the app", async () => {
  const barangayId = randomUUID();
  const local = `9${randomInt(100_000_000, 1_000_000_000)}`;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const call = async (path: string, input: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
    return { status: response.status, body: await response.json() };
  };
  resetSmsAllowanceForTests();
  try {
    await prisma.barangay.create({ data: { barangayId, barangayCode: `GATE-${barangayId.slice(0, 8)}`, barangayName: "SMSGate test", city: "Test", province: "Test" } });
    const registered = await call("/auth/register", {
      firstName: "Gate", lastName: "Tester", birthDate: "1990-01-01", sex: "male", address: "12 Test Street", barangayId, contactNumber: local,
    });
    assert.equal(registered.status, 201);
    assert.equal(registered.body.data.developmentOtp, undefined, "The code must not reach the app");
    assert.equal(texts.length, 1);
    assert.equal(texts[0].number, `+63${local}`);
    assert.match(texts[0].text, /^GarantiyAid: Your One-Time Password \(OTP\) is \d{6}\./);
    const verified = await call("/auth/otp/verify", { contactNumber: local, purpose: "register", code: codeIn(texts[0].text) });
    assert.equal(verified.status, 200);

    // If the phone cannot take the text, no code is saved, and the person can try again right away.
    phoneOffline = true;
    const failed = await call("/auth/password/reset/request", { contactNumber: local });
    assert.equal(failed.status, 503);
    assert.equal(failed.body.error.code, "SMS_FAILED");
    phoneOffline = false;
    const retry = await call("/auth/password/reset/request", { contactNumber: local });
    assert.equal(retry.status, 202);
    const reset = await call("/auth/password/reset", { contactNumber: local, code: codeIn(texts.at(-1)!.text), newPassword: "Texted2026x" });
    assert.equal(reset.status, 200);
  } finally {
    server.close();
    globalThis.fetch = realFetch;
    await prisma.beneficiary.deleteMany({ where: { contactNumber: `+63${local}` } });
    await prisma.barangay.deleteMany({ where: { barangayId } });
  }
});
