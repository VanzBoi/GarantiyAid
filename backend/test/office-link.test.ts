import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { ApiError } from "../src/errors.ts";
import { autoRequestOfficeLink, officeRequest, officeStatusNotice, publicLink, readOfficeLinkSettings, resetOfficeLinkForTests, signOfficeToken, suggestBarangay } from "../src/office-link.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});
const settings = readOfficeLinkSettings({ OFFICE_API_URL: "https://office.example.test/api/v1/", OFFICE_SIGNING_KEY: privateKey }, () => {})!;
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("the link stays off unless both the address and a strong RSA key are set", () => {
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  assert.equal(readOfficeLinkSettings({}, warn), null);
  assert.equal(warnings.length, 0, "Not configured at all is normal and silent.");
  assert.equal(readOfficeLinkSettings({ OFFICE_SIGNING_KEY: privateKey }, warn), null);
  assert.equal(readOfficeLinkSettings({ OFFICE_API_URL: "http://office.example.test/api/v1", OFFICE_SIGNING_KEY: privateKey }, warn), null);
  assert.equal(readOfficeLinkSettings({ OFFICE_API_URL: "https://office.example.test/api/v1", OFFICE_SIGNING_KEY: "not a key" }, warn), null);
  const small = generateKeyPairSync("rsa", { modulusLength: 1024, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  assert.equal(readOfficeLinkSettings({ OFFICE_API_URL: "https://office.example.test/api/v1", OFFICE_SIGNING_KEY: small.privateKey }, warn), null);
  assert.equal(warnings.length, 4);
  assert.ok(warnings.every((message) => !message.includes("BEGIN")), "Warnings never echo the key.");

  assert.equal(settings.apiUrl, "https://office.example.test/api/v1");
  assert.equal(settings.issuer, "garantiyaid-mobile");
  assert.equal(settings.audience, "garantiyaid-beneficiary-api");
  // Railway may hold the key as one base64 line or with \n escapes.
  assert.ok(readOfficeLinkSettings({ OFFICE_API_URL: "https://o.test", OFFICE_SIGNING_KEY: Buffer.from(privateKey).toString("base64") }, warn));
  assert.ok(readOfficeLinkSettings({ OFFICE_API_URL: "https://o.test", OFFICE_SIGNING_KEY: privateKey.replaceAll("\n", "\\n") }, warn));
  assert.ok(readOfficeLinkSettings({ OFFICE_API_URL: "http://127.0.0.1:4000/api/v1", OFFICE_SIGNING_KEY: privateKey }, warn), "Loopback HTTP is allowed for local testing.");
});

test("the assertion is RS256 with the claims the staff system checks", () => {
  const now = Date.UTC(2026, 10, 20, 8, 0, 0);
  const token = signOfficeToken(settings, "1b6f8a52-6a0e-4b8e-9d0e-0f4a5c1d2e3f", now);
  const [header, payload, signature] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  assert.deepEqual(claims, {
    iss: "garantiyaid-mobile", aud: "garantiyaid-beneficiary-api", sub: "1b6f8a52-6a0e-4b8e-9d0e-0f4a5c1d2e3f",
    type: "beneficiary", iat: now / 1000, exp: now / 1000 + 300,
  });
  assert.ok(verify("sha256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
});

test("calls carry the signed token and staff-system errors become clear messages", async () => {
  let seen: { url: string; auth: string | null; body: unknown } | undefined;
  const data = await officeRequest<{ ok: boolean }>(settings, "subject-1", "/mobile/link-request", { method: "POST", body: { a: 1 } }, async (url, init) => {
    const headers = new Headers(init!.headers);
    seen = { url: String(url), auth: headers.get("authorization"), body: JSON.parse(String(init!.body)) };
    return reply(200, { success: true, data: { ok: true } })();
  });
  assert.deepEqual(data, { ok: true });
  assert.equal(seen!.url, "https://office.example.test/api/v1/mobile/link-request");
  assert.match(seen!.auth!, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(seen!.body, { a: 1 });

  const cases: [number, unknown, string, number][] = [
    [409, { success: false, error: { code: "MOBILE_LINK_CONFLICT" } }, "OFFICE_LINK_CHANGED", 409],
    [409, { success: false, error: { code: "MOBILE_ACCOUNT_ALREADY_LINKED" } }, "OFFICE_LINK_ALREADY_LINKED", 409],
    [400, { success: false, error: { code: "INVALID_BARANGAY" } }, "VALIDATION_ERROR", 422],
    [400, { success: false, error: { code: "VALIDATION_ERROR" } }, "OFFICE_DETAILS_INVALID", 422],
    [429, { success: false, error: { code: "RATE_LIMITED" } }, "OFFICE_LINK_BUSY", 503],
    [401, { success: false, error: { code: "INVALID_MOBILE_TOKEN" } }, "OFFICE_LINK_UNAVAILABLE", 503],
    [503, { success: false, error: { code: "MOBILE_AUTH_NOT_CONFIGURED" } }, "OFFICE_LINK_UNAVAILABLE", 503],
    [200, "not the expected shape", "OFFICE_LINK_UNAVAILABLE", 503],
  ];
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const [status, body, code, appStatus] of cases) {
      await assert.rejects(officeRequest(settings, "s", "/mobile/me", {}, reply(status, body) as typeof fetch),
        (error) => error instanceof ApiError && error.code === code && error.status === appStatus, `${status} ${JSON.stringify(body)}`);
    }
    await assert.rejects(officeRequest(settings, "s", "/mobile/me", {}, (async () => { throw new TypeError("network"); }) as typeof fetch),
      (error) => error instanceof ApiError && error.code === "OFFICE_LINK_UNAVAILABLE");
  } finally {
    console.error = quiet;
  }
});

test("the app sees the status and the office's correction note, not internal IDs", () => {
  const account = {
    accountId: "a", status: "REJECTED" as const, revision: 2, firstName: "Maria", middleName: null, lastName: "Santos", birthDate: "1990-01-12",
    barangayId: "b", beneficiaryId: null, reviewNote: "Use your full middle name.", reviewedAt: "2026-11-20T00:00:00.000Z",
  };
  assert.deepEqual(publicLink({ account: null, beneficiary: null }), { available: true, status: "none", barangayId: null, reviewNote: null, reviewedAt: null, recordActive: null });
  const rejected = publicLink({ account, beneficiary: null });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.reviewNote, "Use your full middle name.");
  assert.ok(!("accountId" in rejected) && !("beneficiaryId" in rejected));
  const linked = publicLink({ account: { ...account, status: "LINKED", beneficiaryId: "x" }, beneficiary: { beneficiaryId: "x", barangayId: "b", status: "ACTIVE" } });
  assert.equal(linked.status, "linked");
  assert.equal(linked.recordActive, true);
  assert.equal(linked.reviewNote, null);
  assert.equal(publicLink({ account: { ...account, status: "LINKED" }, beneficiary: null }).recordActive, false);
});

test("the sign-up barangay is matched to the office list only when it is unambiguous", () => {
  const list = [
    { barangayId: "1", barangayName: "Lahug", city: "Cebu City", province: "Cebu" },
    { barangayId: "2", barangayName: "Poblacion", city: "Talisay City", province: "Cebu" },
    { barangayId: "3", barangayName: "Poblacion", city: "Minglanilla", province: "Cebu" },
    { barangayId: "4", barangayName: "Santo Niño", city: "Cebu City", province: "Cebu" },
  ];
  assert.equal(suggestBarangay(list, { barangayName: "LAHUG", city: "City of Cebu" }), "1");
  assert.equal(suggestBarangay(list, { barangayName: "Santo Nino", city: "Cebu City" }), "4");
  assert.equal(suggestBarangay(list, { barangayName: "Poblacion", city: "Minglanilla" }), "3");
  assert.equal(suggestBarangay(list, { barangayName: "Poblacion", city: "Carcar" }), null, "Two Poblacions and no city match: let the person choose.");
  assert.equal(suggestBarangay(list, { barangayName: "Guadalupe", city: "Cebu City" }), null);
  assert.equal(suggestBarangay(list, null), null);
});

test("a staff decision is announced once, and linked reads the same for an existing or a new record", () => {
  const base = {
    accountId: "a", revision: 2, firstName: "Maria", middleName: null, lastName: "Santos", birthDate: "1990-01-12",
    barangayId: "b", beneficiaryId: null, reviewNote: null, reviewedAt: null,
  };
  const unseen = { status: null, revision: null };
  assert.equal(officeStatusNotice(unseen, null), null);
  assert.equal(officeStatusNotice(unseen, { ...base, status: "PENDING" }), null, "Pending is the person's own request, not news.");

  const linked = officeStatusNotice({ status: "PENDING", revision: 1 }, { ...base, status: "LINKED", beneficiaryId: "x" });
  assert.equal(linked?.title, "Account linked");
  assert.equal(linked?.message, "Your mobile account is now connected to your beneficiary record.");
  assert.ok(linked?.titleBs && linked.messageBs);
  assert.equal(officeStatusNotice({ status: "LINKED", revision: 2 }, { ...base, status: "LINKED", beneficiaryId: "x" }), null, "Already announced.");

  const correction = officeStatusNotice({ status: "PENDING", revision: 1 }, { ...base, status: "REJECTED", reviewNote: "Use your full middle name." });
  assert.equal(correction?.title, "Correction needed");
  assert.ok(correction?.message.includes("Use your full middle name.") && correction.messageBs.includes("Use your full middle name."));
  // Corrected, resent and returned again: a new revision is a new decision even with the same status.
  assert.ok(officeStatusNotice({ status: "REJECTED", revision: 2 }, { ...base, status: "REJECTED", revision: 4, reviewNote: "Birth date still differs." }));
  assert.equal(officeStatusNotice({ status: "REJECTED", revision: 2 }, { ...base, status: "REJECTED" }), null);
});

test("a verified sign-up sends one request for its barangay, only when the match is clear and none exists", async () => {
  const person = { beneficiaryId: "1b6f8a52-6a0e-4b8e-9d0e-0f4a5c1d2e3f", firstName: "Maria", middleName: null, lastName: "Santos", birthDate: new Date("1990-01-12") };
  const barangays = { barangays: [{ barangayId: "11111111-1111-4111-8111-111111111111", barangayName: "Lahug", city: "Cebu City", province: "Cebu" }], pagination: { totalPages: 1 } };
  const fake = (existing: unknown) => {
    const posts: unknown[] = [];
    const send = (async (url: string | URL, init?: RequestInit) => {
      const path = String(url).replace(settings.apiUrl, "");
      const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (path.startsWith("/mobile/barangays")) return json(barangays);
      if (path === "/mobile/me") return json({ account: existing, beneficiary: null });
      if (path === "/mobile/link-request") { posts.push(JSON.parse(String(init?.body))); return json({ account: { status: "PENDING", revision: 1 } }); }
      throw new Error(`unexpected ${path}`);
    }) as typeof fetch;
    return { send, posts };
  };

  resetOfficeLinkForTests();
  const fresh = fake(null);
  const account = await autoRequestOfficeLink(settings, person, { barangayName: "Lahug", city: "Cebu City" }, fresh.send);
  assert.equal(account?.status, "PENDING");
  assert.deepEqual(fresh.posts, [{ firstName: "Maria", middleName: null, lastName: "Santos", birthDate: "1990-01-12", barangayId: "11111111-1111-4111-8111-111111111111" }]);

  resetOfficeLinkForTests();
  const unclear = fake(null);
  assert.equal(await autoRequestOfficeLink(settings, person, { barangayName: "Guadalupe", city: "Cebu City" }, unclear.send), null);
  assert.equal(unclear.posts.length, 0, "No clear barangay: the person chooses it in the app.");

  resetOfficeLinkForTests();
  const already = fake({ status: "REJECTED", revision: 3 });
  assert.equal(await autoRequestOfficeLink(settings, person, { barangayName: "Lahug", city: "Cebu City" }, already.send), null);
  assert.equal(already.posts.length, 0, "One request per account: an existing request is never replaced automatically.");
});
