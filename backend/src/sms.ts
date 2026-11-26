import type { Request } from "express";
import { ApiError } from "./errors.ts";

// Verification codes by SMS. Two senders are supported:
// - SMS_PROVIDER=semaphore: Semaphore (https://semaphore.co/docs), a paid Philippine SMS provider.
// - SMS_PROVIDER=smsgate: SMSGate (https://docs.sms-gate.app), an Android phone that texts from its own SIM.
//   Meant for testing and demos: the text comes from the phone's number, and the phone must stay online.
// Otherwise codes stay in development mode (shown on screen).
// Keys and passwords live only in the server environment (Railway variables), never in the app.

export type SmsProvider = "development" | "semaphore" | "smsgate";
export type SmsGateSettings = { url: string; username: string; password: string };
export type SmsSettings = { provider: SmsProvider; apiKey?: string; senderName?: string; smsGate?: SmsGateSettings; dailyLimit: number };

export const SMSGATE_CLOUD_URL = "https://api.sms-gate.app/3rdparty/v1/messages";

/** HTTPS anywhere; plain HTTP only to this computer or a phone on the same private network (SMSGate local server). */
function readSmsGateUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("SMSGATE_URL must be a full URL, for example http://192.168.1.20:8080/message."); }
  const host = url.hostname;
  const privateHost = ["localhost", "127.0.0.1", "[::1]"].includes(host)
    || /^10\.\d+\.\d+\.\d+$/.test(host) || /^192\.168\.\d+\.\d+$/.test(host) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && privateHost))) {
    throw new Error("SMSGATE_URL must use HTTPS, or HTTP to a phone on the local network, without a password or query in the URL.");
  }
  return url.toString();
}

export function readSmsSettings(env: NodeJS.ProcessEnv = process.env): SmsSettings {
  const provider = env.SMS_PROVIDER?.trim().toLowerCase() || "development";
  if (provider !== "semaphore" && provider !== "smsgate" && provider !== "development") throw new Error("SMS_PROVIDER must be semaphore, smsgate or development.");
  const dailyLimit = Number(env.SMS_DAILY_LIMIT ?? 300);
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1) throw new Error("SMS_DAILY_LIMIT must be a positive whole number.");

  if (provider === "smsgate") {
    const username = env.SMSGATE_USERNAME?.trim();
    const password = env.SMSGATE_PASSWORD?.trim();
    if (!username || !password) throw new Error("SMS_PROVIDER=smsgate requires SMSGATE_USERNAME and SMSGATE_PASSWORD (shown in the SMSGate app).");
    const url = readSmsGateUrl(env.SMSGATE_URL?.trim() || SMSGATE_CLOUD_URL);
    return { provider, smsGate: { url, username, password }, dailyLimit };
  }

  const apiKey = env.SEMAPHORE_API_KEY?.trim();
  if (provider === "semaphore" && !apiKey) throw new Error("SMS_PROVIDER=semaphore requires SEMAPHORE_API_KEY.");
  const senderName = env.SEMAPHORE_SENDER_NAME?.trim() || undefined;
  if (senderName && !/^[A-Za-z0-9 ]{1,11}$/.test(senderName)) throw new Error("SEMAPHORE_SENDER_NAME must be the approved sender name (up to 11 letters or numbers).");
  return { provider, apiKey, senderName, dailyLimit };
}

// One SMS (160 characters with the code), no links, and must not start with "TEST" (Semaphore drops those).
export const OTP_MESSAGE = "GarantiyAid: Your One-Time Password (OTP) is {otp}. This code is valid for 5 minutes. For your security, do not share this code with anyone, including staff.";

/** The provider's error text without secrets, phone numbers or codes, shortened for the log. */
export function providerReason(raw: string, ...secrets: (string | undefined)[]) {
  let text = raw.replace(/\s+/g, " ").trim();
  for (const secret of secrets) if (secret) text = text.split(secret).join("[key]");
  text = text.replace(/\d{4,}/g, "[number]");
  return (text || "(empty reply)").slice(0, 300);
}

/** Accounts store +639XXXXXXXXX; anything else is not a Philippine mobile number. */
function philippineMobile(contactNumber: string) {
  const match = /^\+63(9\d{9})$/.exec(contactNumber);
  if (!match) throw new ApiError(422, "INVALID_PHONE", "Enter a valid Philippine mobile number.");
  return match[1];
}

/** Semaphore takes local 09XXXXXXXXX numbers. */
export function semaphoreNumber(contactNumber: string) {
  return `0${philippineMobile(contactNumber)}`;
}

/**
 * Sends a verification code by SMS.
 * Returns the code that was actually sent, so the server stores the hash of what the person receives.
 */
export async function sendOtpSms(settings: SmsSettings, contactNumber: string, code: string, send: typeof fetch = fetch): Promise<string> {
  if (settings.provider === "semaphore" && settings.apiKey) return sendThroughSemaphore(settings.apiKey, settings.senderName, contactNumber, code, send);
  if (settings.provider === "smsgate" && settings.smsGate) return sendThroughSmsGate(settings.smsGate, contactNumber, code, send);
  throw new Error("SMS_NOT_CONFIGURED");
}

/** Runs one provider request with a 15-second limit; any failure becomes one safe message for the app. */
async function providerRequest<T>(name: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "SMS_REJECTED") console.error(`${name} request failed:`, error instanceof Error ? error.name : "unknown");
    throw new ApiError(503, "SMS_FAILED", "We could not send the text message. Please try again in a minute.");
  } finally {
    clearTimeout(timer);
  }
}

/** Semaphore's OTP route (priority delivery, 2 credits per SMS). Semaphore may replace the code; its reply says which one it sent. */
function sendThroughSemaphore(apiKey: string, senderName: string | undefined, contactNumber: string, code: string, send: typeof fetch) {
  const body = new URLSearchParams({ apikey: apiKey, number: semaphoreNumber(contactNumber), message: OTP_MESSAGE, code });
  if (senderName) body.set("sendername", senderName);
  return providerRequest("Semaphore", async (signal) => {
    const response = await send("https://api.semaphore.co/api/v4/otp", {
      method: "POST", body, signal, redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const raw = await response.text().catch(() => "");
    let data: unknown = null;
    try { data = JSON.parse(raw); } catch { /* Not JSON; logged below. */ }
    const first = Array.isArray(data) ? data[0] as Record<string, unknown> | undefined : undefined;
    const status = typeof first?.status === "string" ? first.status.toLowerCase() : "";
    if (!response.ok || !first || status === "failed" || status === "refunded") {
      // Log Semaphore's reason so the account setup can be fixed, with the key, numbers and codes removed.
      console.error(`Semaphore did not accept the SMS (HTTP ${response.status}${status ? `, ${status}` : ""}): ${providerReason(raw, apiKey)}`);
      throw new Error("SMS_REJECTED");
    }
    const sent = String(first.code ?? code);
    if (!/^\d{6}$/.test(sent)) {
      console.error("Semaphore returned an unexpected code format.");
      throw new Error("SMS_REJECTED");
    }
    return sent;
  });
}

/**
 * SMSGate: the phone queues the text and sends it from its SIM. A 2xx reply means the message was queued,
 * not delivered. The text expires after 5 minutes (like the code) so a phone that comes back online late
 * does not send an old code.
 */
function sendThroughSmsGate(gate: SmsGateSettings, contactNumber: string, code: string, send: typeof fetch) {
  const body = JSON.stringify({
    textMessage: { text: OTP_MESSAGE.replace("{otp}", code) },
    phoneNumbers: [`+63${philippineMobile(contactNumber)}`],
    ttl: 300,
    priority: 100,
  });
  return providerRequest("SMSGate", async (signal) => {
    const response = await send(gate.url, {
      method: "POST", body, signal, redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${gate.username}:${gate.password}`).toString("base64")}`,
      },
    });
    const raw = await response.text().catch(() => "");
    let data: Record<string, unknown> | null = null;
    try { data = JSON.parse(raw); } catch { /* Not JSON; logged below. */ }
    const state = typeof data?.state === "string" ? data.state.toLowerCase() : "";
    if (!response.ok || state === "failed") {
      console.error(`SMSGate did not accept the SMS (HTTP ${response.status}${state ? `, ${state}` : ""}): ${providerReason(raw, gate.username, gate.password)}`);
      throw new Error("SMS_REJECTED");
    }
    return code;
  });
}

// Limits so nobody can drain the SMS credits (or the phone's load) by requesting codes for many numbers.
const PER_IP = { max: 5, windowMs: 10 * 60 * 1000 };
const byIp = new Map<string, number[]>();
let today = "";
let sentToday = 0;

export function checkSmsAllowance(req: Request, settings: SmsSettings, now = Date.now()) {
  if (settings.provider === "development") return;
  const ip = req.ip || "unknown";
  const recent = (byIp.get(ip) ?? []).filter((at) => now - at < PER_IP.windowMs);
  if (recent.length >= PER_IP.max) {
    throw new ApiError(429, "TOO_MANY_CODES", "Too many codes were requested from this network. Wait 10 minutes and try again.");
  }
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(now);
  if (day !== today) { today = day; sentToday = 0; }
  if (sentToday >= settings.dailyLimit) {
    console.error(`SMS daily limit of ${settings.dailyLimit} reached; codes are paused until tomorrow.`);
    throw new ApiError(503, "SMS_DAILY_LIMIT", "Text messages are paused for today. Please try again tomorrow or contact staff.");
  }
  recent.push(now);
  byIp.set(ip, recent);
  sentToday++;
}

export function resetSmsAllowanceForTests() { byIp.clear(); today = ""; sentToday = 0; }
