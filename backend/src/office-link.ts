import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import type { Express, Request } from "express";
import { ApiError } from "./errors.ts";

/**
 * Connects a beneficiary's mobile account to their record in the staff web system (the barangay/DSWD office backend).
 *
 * That system trusts this server as the "trusted mobile backend": for each call this server signs a short-lived RS256
 * assertion whose subject is the beneficiary's ID here. The private key stays in this server's environment; the staff
 * system only holds the matching public key (its MOBILE_AUTH_PUBLIC_KEY). The phone never sees either key or token.
 *
 * Staff then compare the request with their records and link it to the real person, so no duplicate person is created.
 */

export type OfficeLinkSettings = { apiUrl: string; key: KeyObject; issuer: string; audience: string };

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Reads OFFICE_API_URL and OFFICE_SIGNING_KEY. Returns null (feature off) unless both are set and valid. */
export function readOfficeLinkSettings(env: NodeJS.ProcessEnv = process.env, warn: (message: string) => void = console.warn): OfficeLinkSettings | null {
  const rawUrl = env.OFFICE_API_URL?.trim();
  const rawKey = env.OFFICE_SIGNING_KEY?.trim();
  if (!rawUrl && !rawKey) return null;
  const off = (reason: string) => { warn(`Office link is off: ${reason}`); return null; };
  if (!rawUrl) return off("OFFICE_API_URL is not set.");
  if (!rawKey) return off("OFFICE_SIGNING_KEY is not set.");

  let url: URL;
  try { url = new URL(rawUrl); } catch { return off("OFFICE_API_URL is not a valid URL."); }
  if (url.username || url.password || url.search || url.hash) return off("OFFICE_API_URL must not contain a password, query or fragment.");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.has(url.hostname))) return off("OFFICE_API_URL must use HTTPS.");

  // Railway variables may hold the PEM as-is, with \n escapes, or as one base64 line.
  let pem = rawKey.replaceAll("\\n", "\n");
  if (!pem.includes("-----BEGIN")) pem = Buffer.from(pem, "base64").toString("utf8");
  let key: KeyObject;
  try { key = createPrivateKey(pem); } catch { return off("OFFICE_SIGNING_KEY is not a readable private key."); }
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return off("OFFICE_SIGNING_KEY must be an RSA key of at least 2048 bits.");

  return {
    apiUrl: url.toString().replace(/\/+$/, ""),
    key,
    issuer: env.OFFICE_TOKEN_ISSUER?.trim() || "garantiyaid-mobile",
    audience: env.OFFICE_TOKEN_AUDIENCE?.trim() || "garantiyaid-beneficiary-api",
  };
}

const base64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

/** A 5-minute RS256 assertion for one beneficiary, in the format the staff system verifies. */
export function signOfficeToken(settings: OfficeLinkSettings, subject: string, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iss: settings.issuer, aud: settings.audience, sub: subject, type: "beneficiary", iat, exp: iat + 300 }));
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), settings.key);
  return `${header}.${payload}.${base64url(signature)}`;
}

const unavailable = () => new ApiError(503, "OFFICE_LINK_UNAVAILABLE", "The barangay office system cannot be reached right now. Please try again later.");

/** Calls the staff system as this beneficiary and turns its errors into messages the app can show. */
export async function officeRequest<T>(settings: OfficeLinkSettings, subject: string, path: string, init: { method?: string; body?: unknown } = {}, send: typeof fetch = fetch): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let response: Response;
  let body = null as { data?: T; error?: { code?: string } } | null;
  try {
    response = await send(`${settings.apiUrl}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${signOfficeToken(settings, subject)}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
      redirect: "error",
    });
    try { body = await response.json() as typeof body; } catch { body = null; }
  } catch (error) {
    console.error("Office link request failed:", error instanceof Error ? error.name : "unknown");
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
  if (response.ok && body && typeof body === "object" && "data" in body) return body.data as T;

  const code = typeof body?.error?.code === "string" ? body.error.code : "";
  if (code === "MOBILE_LINK_CONFLICT") throw new ApiError(409, "OFFICE_LINK_CHANGED", "Your request was updated by the office. Refresh and try again.");
  if (code === "MOBILE_ACCOUNT_ALREADY_LINKED") throw new ApiError(409, "OFFICE_LINK_ALREADY_LINKED", "Your account is already connected. Contact the barangay office to correct your record.");
  if (code === "INVALID_BARANGAY") throw new ApiError(422, "VALIDATION_ERROR", "Please correct the highlighted fields.", { barangayId: "Choose a barangay from the list." });
  if (response.status === 400 && code === "VALIDATION_ERROR") {
    throw new ApiError(422, "OFFICE_DETAILS_INVALID", "The office system did not accept your name or birth date. Check your personal information and try again.");
  }
  if (response.status === 429) throw new ApiError(503, "OFFICE_LINK_BUSY", "The barangay office system is busy. Please try again in a few minutes.");
  // 401/503 here mean the two servers' keys or settings do not match: a setup problem for staff, not the beneficiary.
  console.error(`Office link: the staff system answered HTTP ${response.status}${code ? ` (${code})` : ""} for ${path.split("?")[0]}.`);
  throw unavailable();
}

type OfficeAccount = {
  accountId: string; status: "PENDING" | "REJECTED" | "LINKED"; revision: number; firstName: string; middleName: string | null;
  lastName: string; birthDate: string; barangayId: string; beneficiaryId: string | null; reviewNote: string | null; reviewedAt: string | null;
};
type OfficeMe = { account: OfficeAccount | null; beneficiary: { beneficiaryId: string; barangayId: string; status: string } | null };
type OfficeBarangay = { barangayId: string; barangayName: string; city: string; province: string };
export type OfficeLinkStatus = "none" | "pending" | "rejected" | "linked";

/** What the app is shown: the request status and the office's note, never the staff system's internal IDs. */
export function publicLink(me: OfficeMe) {
  const account = me.account;
  return {
    available: true,
    status: (account ? account.status.toLowerCase() : "none") as OfficeLinkStatus,
    barangayId: account?.barangayId ?? null,
    reviewNote: account?.status === "REJECTED" ? account.reviewNote : null,
    reviewedAt: account?.reviewedAt ?? null,
    // A linked record that staff later set to inactive or suspended stops showing as active.
    recordActive: account?.status === "LINKED" ? !!me.beneficiary : null,
  };
}

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b(city of|city|municipality of)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** The staff system's barangay that matches the one the person chose at sign-up, when exactly one does. */
export function suggestBarangay(barangays: OfficeBarangay[], mine: { barangayName: string; city: string } | null) {
  if (!mine) return null;
  const sameName = barangays.filter((item) => fold(item.barangayName) === fold(mine.barangayName));
  const sameCity = sameName.filter((item) => fold(item.city) === fold(mine.city));
  const pick = sameCity.length === 1 ? sameCity : sameName.length === 1 ? sameName : [];
  return pick[0]?.barangayId ?? null;
}

// The barangay list is public reference data, so one copy serves everyone for a while.
let barangayCache: { at: number; list: OfficeBarangay[] } | null = null;
const BARANGAY_CACHE_MS = 30 * 60 * 1000;

async function officeBarangays(settings: OfficeLinkSettings, subject: string, send?: typeof fetch) {
  if (barangayCache && Date.now() - barangayCache.at < BARANGAY_CACHE_MS) return barangayCache.list;
  const list: OfficeBarangay[] = [];
  for (let page = 1; page <= 40; page++) {
    const data = await officeRequest<{ barangays: OfficeBarangay[]; pagination: { totalPages: number } }>(settings, subject, `/mobile/barangays?page=${page}&pageSize=50`, {}, send);
    list.push(...data.barangays);
    if (page >= data.pagination.totalPages) break;
  }
  barangayCache = { at: Date.now(), list };
  return list;
}

// Each person may call the staff system a limited number of times, so one account cannot use up its shared limit.
const calls = new Map<string, number[]>();
function allowCall(beneficiaryId: string, now = Date.now()) {
  const recent = (calls.get(beneficiaryId) ?? []).filter((at) => now - at < 10 * 60 * 1000);
  if (recent.length >= 20) throw new ApiError(429, "TOO_MANY_REQUESTS", "Please wait a few minutes and try again.");
  recent.push(now);
  calls.set(beneficiaryId, recent);
}

export function resetOfficeLinkForTests() { barangayCache = null; calls.clear(); }

type Beneficiary = { beneficiaryId: string; firstName: string; middleName: string | null; lastName: string; birthDate: Date };
/** What this server last saw of the request, stored on the beneficiary. */
export type SeenOfficeStatus = { status: string | null; revision: number | null };
export type OfficeNotice = { title: string; titleBs: string; message: string; messageBs: string };
type Helpers = {
  requireBeneficiary: (req: Request) => Promise<{ beneficiary: Beneficiary }>;
  settings: OfficeLinkSettings | null;
  myBarangay: (beneficiaryId: string) => Promise<{ barangayName: string; city: string } | null>;
  /** Saves the status this server saw and, when `notice` is given, adds it to the person's in-app notifications. */
  recordStatus?: (beneficiaryId: string, seen: SeenOfficeStatus, notice: OfficeNotice | null) => Promise<void>;
  /** The status saved by recordStatus, to tell whether staff decided something since. */
  seenStatus?: (beneficiaryId: string) => Promise<SeenOfficeStatus>;
  send?: typeof fetch;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The in-app notification for a staff decision this server has not announced yet, or null.
 * Linked reads the same whether staff matched an existing record or registered a new one.
 */
export function officeStatusNotice(seen: SeenOfficeStatus, account: OfficeAccount | null): OfficeNotice | null {
  if (!account || (account.status !== "LINKED" && account.status !== "REJECTED")) return null;
  if (seen.status === account.status && seen.revision === account.revision) return null;
  if (account.status === "LINKED") {
    return {
      title: "Account linked", titleBs: "Konektado na ang account",
      message: "Your mobile account is now connected to your beneficiary record.",
      messageBs: "Konektado na ang imong mobile account sa imong rekord isip benepisyaryo.",
    };
  }
  const note = account.reviewNote?.trim();
  return {
    title: "Correction needed", titleBs: "Kinahanglan og pagtul-id",
    message: `Your barangay office asked you to correct your registration${note ? `: ${note}` : "."} Open Registration status to fix it and send it again.`,
    messageBs: `Gihangyo sa imong barangay office nga tul-iron ang imong rehistro${note ? `: ${note}` : "."} Ablihi ang Status sa rehistro aron tul-iron ug ipadala pag-usab.`,
  };
}

/** Sends the account's name and birth date with the chosen barangay; corrects the same request when one exists. */
async function submitLinkRequest(settings: OfficeLinkSettings, beneficiary: Beneficiary, barangayId: string, send?: typeof fetch) {
  const subject = beneficiary.beneficiaryId;
  const current = await officeRequest<OfficeMe>(settings, subject, "/mobile/me", {}, send);
  if (current.account?.status === "LINKED") {
    throw new ApiError(409, "OFFICE_LINK_ALREADY_LINKED", "Your account is already connected. Contact the barangay office to correct your record.");
  }
  const { account } = await officeRequest<{ account: OfficeAccount }>(settings, subject, "/mobile/link-request", {
    method: "POST",
    body: {
      firstName: beneficiary.firstName,
      middleName: beneficiary.middleName || null,
      lastName: beneficiary.lastName,
      birthDate: beneficiary.birthDate.toISOString().slice(0, 10),
      barangayId,
      ...(current.account ? { revision: current.account.revision } : {}),
    },
  }, send);
  return account;
}

/**
 * Right after sign-up is verified: sends the registration to the barangay office when the sign-up barangay matches
 * exactly one office barangay. Returns the saved request, or null when the person must choose the barangay themselves
 * or a request already exists. One request per account: an existing one is never replaced here.
 */
export async function autoRequestOfficeLink(
  settings: OfficeLinkSettings, beneficiary: Beneficiary, mine: { barangayName: string; city: string } | null, send?: typeof fetch,
) {
  const barangayId = suggestBarangay(await officeBarangays(settings, beneficiary.beneficiaryId, send), mine);
  if (!barangayId) return null;
  const current = await officeRequest<OfficeMe>(settings, beneficiary.beneficiaryId, "/mobile/me", {}, send);
  if (current.account) return null;
  return submitLinkRequest(settings, beneficiary, barangayId, send);
}

export function registerOfficeLinkRoutes(app: Express, { requireBeneficiary, settings, myBarangay, recordStatus, seenStatus, send }: Helpers) {
  // Whether this account is connected to the office record; { available: false } when the connection is not set up.
  // Checking is also how a staff decision reaches the app: a new decision becomes one in-app notification.
  app.get("/beneficiaries/me/office-link", async (req, res) => {
    const { beneficiary } = await requireBeneficiary(req);
    res.set("Cache-Control", "no-store");
    if (!settings) return res.json({ data: { available: false } });
    allowCall(beneficiary.beneficiaryId);
    const me = await officeRequest<OfficeMe>(settings, beneficiary.beneficiaryId, "/mobile/me", {}, send);
    if (recordStatus && seenStatus && me.account) {
      const seen = await seenStatus(beneficiary.beneficiaryId);
      if (seen.status !== me.account.status || seen.revision !== me.account.revision) {
        await recordStatus(beneficiary.beneficiaryId, { status: me.account.status, revision: me.account.revision }, officeStatusNotice(seen, me.account));
      }
    }
    res.json({ data: publicLink(me) });
  });

  // The barangays the office serves, with the one matching the person's sign-up address picked out.
  app.get("/beneficiaries/me/office-link/barangays", async (req, res) => {
    const { beneficiary } = await requireBeneficiary(req);
    if (!settings) throw new ApiError(503, "OFFICE_LINK_NOT_CONFIGURED", "Connecting to the barangay office is not set up yet.");
    allowCall(beneficiary.beneficiaryId);
    const list = await officeBarangays(settings, beneficiary.beneficiaryId, send);
    res.json({
      data: {
        barangays: list.map((item) => ({ id: item.barangayId, barangayCode: "", barangayName: item.barangayName, city: item.city, province: item.province })),
        suggestedId: suggestBarangay(list, await myBarangay(beneficiary.beneficiaryId)),
      },
    });
  });

  // Sends (or corrects) the connection request. The name and birth date come from this account, not from the phone.
  app.post("/beneficiaries/me/office-link", async (req, res) => {
    const { beneficiary } = await requireBeneficiary(req);
    if (!settings) throw new ApiError(503, "OFFICE_LINK_NOT_CONFIGURED", "Connecting to the barangay office is not set up yet.");
    const barangayId = typeof req.body?.barangayId === "string" ? req.body.barangayId.trim() : "";
    if (!UUID.test(barangayId)) throw new ApiError(422, "VALIDATION_ERROR", "Please correct the highlighted fields.", { barangayId: "Choose a barangay from the list." });
    allowCall(beneficiary.beneficiaryId);
    const account = await submitLinkRequest(settings, beneficiary, barangayId, send);
    // The person sent this themselves, so it is saved without a notification.
    await recordStatus?.(beneficiary.beneficiaryId, { status: account.status, revision: account.revision }, null);
    res.json({ data: publicLink({ account, beneficiary: null }) });
  });
}
