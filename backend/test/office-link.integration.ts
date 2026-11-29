import assert from "node:assert/strict";
import { generateKeyPairSync, randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

// A stand-in for the staff web system on loopback, so no real office record is touched.
type Account = { accountId: string; status: "PENDING" | "REJECTED" | "LINKED"; revision: number; reviewNote: string | null; barangayId: string; [key: string]: unknown };
const officeBarangayId = randomUUID();
const barangayName = `Office test ${officeBarangayId.slice(0, 8)}`;
const office = { account: null as Account | null, posts: [] as Record<string, unknown>[] };
const staff = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const reply = (data: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ success: true, data })); };
    const path = req.url ?? "";
    if (!req.headers.authorization?.startsWith("Bearer ")) { res.writeHead(401); res.end("{}"); return; }
    if (path.startsWith("/api/v1/mobile/barangays")) return reply({ barangays: [{ barangayId: officeBarangayId, barangayName, city: "Test City", province: "Test" }], pagination: { totalPages: 1 } });
    if (path === "/api/v1/mobile/me") return reply({ account: office.account, beneficiary: office.account?.status === "LINKED" ? { beneficiaryId: "b", barangayId: officeBarangayId, status: "ACTIVE" } : null });
    if (path === "/api/v1/mobile/link-request" && req.method === "POST") {
      const body = JSON.parse(raw);
      office.posts.push(body);
      const { revision: _revision, ...profile } = body;
      office.account = { accountId: "acct", reviewNote: null, ...profile, status: "PENDING", revision: (office.account?.revision ?? 0) + 1 };
      return reply({ account: office.account });
    }
    res.writeHead(404); res.end("{}");
  });
});
staff.listen(0, "127.0.0.1");
await once(staff, "listening");
const staffAddress = staff.address();
assert.ok(staffAddress && typeof staffAddress !== "string");

// This file runs in its own process: development codes, and the office link pointed at the stand-in.
process.env.SMS_PROVIDER = "development";
process.env.OFFICE_API_URL = `http://127.0.0.1:${staffAddress.port}/api/v1`;
process.env.OFFICE_SIGNING_KEY = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
const { app } = await import("../src/app.ts");
const { prisma } = await import("../src/db.ts");

test("a verified sign-up sends its registration, and each staff decision becomes one notification", async () => {
  const barangayId = randomUUID();
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const call = async (path: string, method = "GET", input?: unknown, token?: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const officeNotices = async (token: string) =>
    ((await call("/beneficiaries/me/notifications", "GET", undefined, token)).body.data as { notificationType: string; title: string; message: string }[])
      .filter((notice) => notice.notificationType === "office_link");
  try {
    await prisma.barangay.create({ data: { barangayId, barangayCode: `OL-${barangayId.slice(0, 8)}`, barangayName, city: "Test City", province: "Test" } });
    const registered = await call("/auth/register", "POST", {
      firstName: "Maria", middleName: "Cruz", lastName: "Santos", birthDate: "1990-01-12", sex: "female",
      address: "12 Test Street", barangayId, contactNumber,
    });
    assert.equal(registered.status, 201);
    assert.equal(office.posts.length, 0, "Nothing is sent before the phone number is verified.");

    const verified = await call("/auth/otp/verify", "POST", { contactNumber, purpose: "register", code: registered.body.data.developmentOtp });
    assert.equal(verified.status, 200);
    const token = verified.body.data.accessToken as string;
    assert.deepEqual(office.posts, [{ firstName: "Maria", middleName: "Cruz", lastName: "Santos", birthDate: "1990-01-12", barangayId: officeBarangayId }]);

    const pending = await call("/beneficiaries/me/office-link", "GET", undefined, token);
    assert.equal(pending.body.data.status, "pending");
    assert.deepEqual(await officeNotices(token), [], "The person's own request is not a notification.");

    // Staff send it back with a reason: one notification that carries the reason.
    office.account = { ...office.account!, status: "REJECTED", revision: 2, reviewNote: "Please use your full middle name." };
    assert.equal((await call("/beneficiaries/me/office-link", "GET", undefined, token)).body.data.status, "rejected");
    await call("/beneficiaries/me/office-link", "GET", undefined, token);
    let notices = await officeNotices(token);
    assert.equal(notices.length, 1, "Checking again does not repeat it.");
    assert.equal(notices[0].title, "Correction needed");
    assert.ok(notices[0].message.includes("Please use your full middle name."));

    // The person resends the same request; staff link it (to an existing or a newly registered record).
    assert.equal((await call("/beneficiaries/me/office-link", "POST", { barangayId: officeBarangayId }, token)).body.data.status, "pending");
    assert.equal(office.posts.at(-1)?.revision, 2, "A correction updates the same request.");
    office.account = { ...office.account!, status: "LINKED", revision: 4, reviewNote: null };
    assert.equal((await call("/beneficiaries/me/office-link", "GET", undefined, token)).body.data.status, "linked");
    await call("/beneficiaries/me/office-link", "GET", undefined, token);
    notices = await officeNotices(token);
    assert.equal(notices.length, 2);
    assert.equal(notices[0].title, "Account linked");
    assert.equal(notices[0].message, "Your mobile account is now connected to your beneficiary record.");
  } finally {
    server.close();
    staff.close();
    await prisma.beneficiary.deleteMany({ where: { contactNumber } });
    await prisma.barangay.deleteMany({ where: { barangayId } });
    await prisma.$disconnect();
  }
});
