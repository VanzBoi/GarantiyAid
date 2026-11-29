import express, { type Request } from "express";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, unlink } from "node:fs/promises";
import { config } from "./config.ts";
import { prisma } from "./db.ts";
import { ApiError } from "./errors.ts";
import { createOtp, createQrToken, createSessionToken, hashSecret, secretMatches, walletNumberFor } from "./security.ts";
import { registerExtendedRoutes } from "./extended.ts";
import { registerProgramRoutes } from "./programs.ts";
import { registerAssistantRoutes } from "./assistant.ts";
import { registerStaffRoutes } from "./staff.ts";
import { autoRequestOfficeLink, registerOfficeLinkRoutes, type OfficeNotice, type SeenOfficeStatus } from "./office-link.ts";
import { checkSmsAllowance, sendOtpSms } from "./sms.ts";
import { parseOtpRequest, parseOtpVerification, parseProfileUpdate, parseRegistration, uuid } from "./validation.ts";
import { DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, documentStoragePath, parseDocumentUpload } from "./documents.ts";

const OTP_LIFETIME_MS = 5 * 60 * 1000;
const OTP_RESEND_WAIT_MS = 60 * 1000;
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export const app = express();

app.disable("x-powered-by");
// Railway (and similar hosts) sit behind one proxy; trust it so per-network SMS limits see the real address.
if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
const smallJson = express.json({ limit: "32kb" });
// Face capture sends a few compressed camera frames; they are hashed and discarded, never stored.
const faceJson = express.json({ limit: "8mb" });
// Face captures (registration, verification and face login) carry several camera photos.
const takesFacePhotos = (path: string) => path.startsWith("/beneficiaries/me/biometrics/") || path === "/auth/face-login";
app.use((req, res, next) => (takesFacePhotos(req.path) ? faceJson : smallJson)(req, res, next));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-File-Name, X-Document-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function publicBeneficiary(beneficiary: {
  beneficiaryId: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  birthDate: Date;
  sex: string;
  address: string;
  barangayId: string;
  contactNumber: string;
  email?: string | null;
  passwordHash?: string | null;
  validIdType?: string | null;
  validIdNumber?: string | null;
  isVerified: boolean;
  status: string;
}) {
  return {
    id: beneficiary.beneficiaryId,
    firstName: beneficiary.firstName,
    middleName: beneficiary.middleName,
    lastName: beneficiary.lastName,
    birthDate: beneficiary.birthDate.toISOString().slice(0, 10),
    sex: beneficiary.sex,
    address: beneficiary.address,
    barangayId: beneficiary.barangayId,
    contactNumber: beneficiary.contactNumber,
    email: beneficiary.email ?? null,
    hasPassword: !!beneficiary.passwordHash,
    validIdType: beneficiary.validIdType ?? null,
    validIdNumber: beneficiary.validIdNumber ?? null,
    isVerified: beneficiary.isVerified,
    status: beneficiary.status,
  };
}

export type OtpPurpose = "register" | "login" | "reset" | "email";

// `binding` ties a code to a value (for example the email address being verified).
const otpSecret = (code: string, binding?: string) => (binding ? `${binding}:${code}` : code);

/**
 * Creates a verification code. With SMS_PROVIDER=semaphore or smsgate the code is texted to the account's number
 * and never returned; in development it is returned so it can be shown on screen.
 */
async function issueOtp(beneficiaryId: string, purpose: OtpPurpose, binding?: string, req?: Request) {
  const recent = await prisma.otpChallenge.findFirst({
    where: {
      beneficiaryId,
      purpose,
      consumedAt: null,
      createdAt: { gte: new Date(Date.now() - OTP_RESEND_WAIT_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (recent) throw new ApiError(429, "OTP_TOO_SOON", "Wait one minute before requesting another code.");

  let code = createOtp();
  const texting = config.sms.provider !== "development";
  if (texting) {
    // Email codes must reach the inbox being verified, not the phone; there is no email sender yet.
    if (purpose === "email") throw new ApiError(503, "EMAIL_CODES_UNAVAILABLE", "Email verification is not available yet.");
    if (req) checkSmsAllowance(req, config.sms);
    const owner = await prisma.beneficiary.findUniqueOrThrow({ where: { beneficiaryId }, select: { contactNumber: true } });
    code = await sendOtpSms(config.sms, owner.contactNumber, code);
  }
  await prisma.$transaction([
    prisma.otpChallenge.updateMany({
      where: { beneficiaryId, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    prisma.otpChallenge.create({
      data: {
        beneficiaryId,
        purpose,
        codeHash: hashSecret(otpSecret(code, binding), "otp", config.authPepper),
        expiresAt: new Date(Date.now() + OTP_LIFETIME_MS),
      },
    }),
  ]);

  if (texting) return undefined;
  if (config.nodeEnv !== "production") console.info(`[development OTP] ${code}`);
  return config.nodeEnv !== "production" ? code : undefined;
}

async function requireBeneficiary(req: Request) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw new ApiError(401, "UNAUTHORIZED", "A bearer token is required.");
  const token = header.slice(7).trim();
  if (!token) throw new ApiError(401, "UNAUTHORIZED", "A bearer token is required.");

  const session = await prisma.authSession.findUnique({
    where: { tokenHash: hashSecret(token, "session", config.authPepper) },
    include: { beneficiary: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    throw new ApiError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  }
  return { session, beneficiary: session.beneficiary };
}

/** Checks the latest unconsumed code for a purpose and consumes it on success. */
async function consumeOtp(beneficiaryId: string, purpose: OtpPurpose, code: string, binding?: string) {
  const challenge = await prisma.otpChallenge.findFirst({
    where: { beneficiaryId, purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!challenge || challenge.expiresAt <= new Date()) {
    throw new ApiError(400, "OTP_EXPIRED", "This code has expired. Request a new one.");
  }
  if (challenge.attemptsRemaining <= 0) {
    throw new ApiError(429, "OTP_ATTEMPTS_EXCEEDED", "Request a new code and try again.");
  }
  if (!secretMatches(otpSecret(code, binding), challenge.codeHash, "otp", config.authPepper)) {
    await prisma.otpChallenge.update({
      where: { challengeId: challenge.challengeId },
      data: { attemptsRemaining: { decrement: 1 } },
    });
    throw new ApiError(400, "OTP_INCORRECT", "The verification code is incorrect.");
  }
  const consumed = await prisma.otpChallenge.updateMany({
    where: { challengeId: challenge.challengeId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (!consumed.count) throw new ApiError(400, "OTP_EXPIRED", "This code has expired. Request a new one.");
}

async function createSession(beneficiaryId: string) {
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
  await prisma.authSession.create({
    data: { beneficiaryId, tokenHash: hashSecret(token, "session", config.authPepper), expiresAt },
  });
  return { accessToken: token, tokenType: "Bearer", expiresAt: expiresAt.toISOString() };
}

async function signUpBarangay(beneficiaryId: string) {
  return (await prisma.beneficiary.findUnique({
    where: { beneficiaryId }, select: { barangay: { select: { barangayName: true, city: true } } },
  }))?.barangay ?? null;
}

/** Saves the office request status this server saw; a staff decision also becomes an in-app notification. */
async function recordOfficeStatus(beneficiaryId: string, seen: SeenOfficeStatus, notice: OfficeNotice | null) {
  const save = prisma.beneficiary.update({ where: { beneficiaryId }, data: { officeLinkStatus: seen.status, officeLinkRevision: seen.revision } });
  if (!notice) { await save; return; }
  await prisma.$transaction([save, prisma.notification.create({ data: { beneficiaryId, notificationType: "office_link", ...notice } })]);
}

const AUTO_OFFICE_REQUEST_WAIT_MS = 8_000;

/**
 * After sign-up is verified, sends the registration to the barangay office. Sign-up never fails or waits long because
 * of the office: a slow call finishes in the background, and on any failure the person can still send it from the app.
 */
async function sendRegistrationToOffice(beneficiary: { beneficiaryId: string; firstName: string; middleName: string | null; lastName: string; birthDate: Date }) {
  const settings = config.officeLink;
  if (!settings) return;
  const work = (async () => {
    const account = await autoRequestOfficeLink(settings, beneficiary, await signUpBarangay(beneficiary.beneficiaryId));
    if (account) await recordOfficeStatus(beneficiary.beneficiaryId, { status: account.status, revision: account.revision }, null);
  })().catch((error) => console.warn("Automatic office request was not sent:", error instanceof ApiError ? error.code : error instanceof Error ? error.name : "unknown"));
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, AUTO_OFFICE_REQUEST_WAIT_MS).unref())]);
}

function findNextSchedule(beneficiaryId: string) {
  return prisma.schedule.findFirst({
    where: {
      beneficiaryId,
      slotEnd: { gte: new Date() },
      status: { in: ["scheduled", "rescheduled"] },
      distribution: { status: { not: "cancelled" } },
    },
    include: { distribution: { include: { program: true } } },
    orderBy: { slotStart: "asc" },
  });
}

app.get("/", (_req, res) => {
  res.json({ service: "Garantiy-Aid API", version: "0.1.0" });
});

app.get("/health", async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ status: "ok", database: "connected" });
});

app.get("/barangays", async (_req, res) => {
  const barangays = await prisma.barangay.findMany({
    where: { isActive: true },
    orderBy: [{ city: "asc" }, { barangayName: "asc" }],
    select: { barangayId: true, barangayCode: true, barangayName: true, city: true, province: true },
  });
  res.json({ data: barangays.map(({ barangayId, ...item }) => ({ id: barangayId, ...item })) });
});

app.post("/auth/register", async (req, res) => {
  const input = parseRegistration(req.body);
  const barangay = await prisma.barangay.findFirst({ where: { barangayId: input.barangayId, isActive: true } });
  if (!barangay) throw new ApiError(422, "INVALID_BARANGAY", "Select an active barangay.");

  const existing = await prisma.beneficiary.findUnique({ where: { contactNumber: input.contactNumber } });
  if (existing) throw new ApiError(409, "PHONE_ALREADY_REGISTERED", "This mobile number already has an account.");

  const beneficiary = await prisma.beneficiary.create({ data: input });
  const developmentOtp = await issueOtp(beneficiary.beneficiaryId, "register", undefined, req);
  res.status(201).json({
    data: {
      beneficiary: publicBeneficiary(beneficiary),
      verificationRequired: true,
      ...(developmentOtp ? { developmentOtp } : {}),
    },
  });
});

app.post("/auth/otp/request", async (req, res) => {
  const { contactNumber, purpose } = parseOtpRequest(req.body);
  const beneficiary = await prisma.beneficiary.findUnique({ where: { contactNumber } });
  if (!beneficiary) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "No account uses this mobile number.");
  if (purpose === "login" && !beneficiary.isVerified) {
    throw new ApiError(403, "ACCOUNT_NOT_VERIFIED", "Verify this account before signing in.");
  }
  if (purpose === "register" && beneficiary.isVerified) {
    throw new ApiError(409, "ACCOUNT_ALREADY_VERIFIED", "This account is already verified. Sign in instead.");
  }

  const developmentOtp = await issueOtp(beneficiary.beneficiaryId, purpose, undefined, req);
  res.status(202).json({ data: { expiresInSeconds: OTP_LIFETIME_MS / 1000, ...(developmentOtp ? { developmentOtp } : {}) } });
});

app.post("/auth/otp/verify", async (req, res) => {
  const { contactNumber, purpose, code } = parseOtpVerification(req.body);
  const beneficiary = await prisma.beneficiary.findUnique({ where: { contactNumber } });
  if (!beneficiary) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "No account uses this mobile number.");

  const challenge = await prisma.otpChallenge.findFirst({
    where: { beneficiaryId: beneficiary.beneficiaryId, purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!challenge || challenge.expiresAt <= new Date()) {
    throw new ApiError(400, "OTP_EXPIRED", "This code has expired. Request a new one.");
  }
  if (challenge.attemptsRemaining <= 0) {
    throw new ApiError(429, "OTP_ATTEMPTS_EXCEEDED", "Request a new code and try again.");
  }
  if (!secretMatches(code, challenge.codeHash, "otp", config.authPepper)) {
    await prisma.otpChallenge.update({
      where: { challengeId: challenge.challengeId },
      data: { attemptsRemaining: { decrement: 1 } },
    });
    throw new ApiError(400, "OTP_INCORRECT", "The verification code is incorrect.");
  }

  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
  const [, verifiedBeneficiary] = await prisma.$transaction([
    prisma.otpChallenge.update({ where: { challengeId: challenge.challengeId }, data: { consumedAt: new Date() } }),
    prisma.beneficiary.update({
      where: { beneficiaryId: beneficiary.beneficiaryId },
      data: purpose === "register" ? { isVerified: true, status: "active" } : {},
    }),
    prisma.authSession.create({
      data: {
        beneficiaryId: beneficiary.beneficiaryId,
        tokenHash: hashSecret(token, "session", config.authPepper),
        expiresAt,
      },
    }),
  ]);
  // A newly verified sign-up is sent to the barangay office as its one registration request.
  if (purpose === "register") await sendRegistrationToOffice(verifiedBeneficiary);

  res.json({
    data: {
      accessToken: token,
      tokenType: "Bearer",
      expiresAt: expiresAt.toISOString(),
      beneficiary: publicBeneficiary(verifiedBeneficiary),
    },
  });
});

app.post("/auth/logout", async (req, res) => {
  const { session } = await requireBeneficiary(req);
  await prisma.authSession.update({ where: { sessionId: session.sessionId }, data: { revokedAt: new Date() } });
  res.sendStatus(204);
});

app.get("/beneficiaries/me", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  res.json({ data: publicBeneficiary(beneficiary) });
});

app.patch("/beneficiaries/me", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const data = parseProfileUpdate(req.body);
  if (data.barangayId && data.barangayId !== beneficiary.barangayId) {
    const barangay = await prisma.barangay.findFirst({ where: { barangayId: data.barangayId, isActive: true } });
    if (!barangay) throw new ApiError(422, "INVALID_BARANGAY", "Select an active barangay.", { barangayId: "Select an active barangay." });
  }
  const updated = await prisma.beneficiary.update({
    where: { beneficiaryId: beneficiary.beneficiaryId },
    data,
  });
  res.json({ data: publicBeneficiary(updated) });
});

const documentFields = {
  documentId: true, docType: true, originalName: true, mimeType: true,
  sizeBytes: true, status: true, createdAt: true,
} as const;

app.get("/beneficiaries/me/documents", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const documents = await prisma.beneficiaryDocument.findMany({
    where: { beneficiaryId: beneficiary.beneficiaryId },
    select: documentFields,
    orderBy: [{ createdAt: "desc" }, { documentId: "desc" }],
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ data: documents.map(({ documentId, ...document }) => ({ id: documentId, ...document })) });
});

app.post("/beneficiaries/me/documents", async (req, res, next) => {
  const { beneficiary } = await requireBeneficiary(req);
  res.locals.beneficiaryId = beneficiary.beneficiaryId;
  next();
}, express.raw({ type: DOCUMENT_MIME_TYPES, limit: MAX_DOCUMENT_BYTES }), async (req, res) => {
  const upload = parseDocumentUpload(req.get("Content-Type") ?? "", req.get("X-File-Name") ?? "", req.get("X-Document-Type") ?? "", req.body);
  const beneficiaryId: string = res.locals.beneficiaryId;
  const contentHash = createHash("sha256").update(upload.bytes).digest("hex");
  const identity = { beneficiaryId_docType_contentHash: { beneficiaryId, docType: upload.docType, contentHash } };
  const existing = await prisma.beneficiaryDocument.findUnique({ where: identity, select: documentFields });
  if (existing) {
    const { documentId, ...document } = existing;
    return res.json({ data: { id: documentId, ...document } });
  }
  const documentId = randomUUID();
  // ponytail: one API instance uses private local files; shared deployments need durable storage and retention cleanup.
  const filePath = `${documentId}${upload.extension}`;
  const absolutePath = documentStoragePath(config.documentStorageDir, filePath);
  await mkdir(config.documentStorageDir, { recursive: true, mode: 0o700 });
  const handle = await open(absolutePath, "wx", 0o600);
  try {
    try { await handle.writeFile(upload.bytes); } finally { await handle.close(); }
    const { documentId: id, ...document } = await prisma.beneficiaryDocument.create({
      data: { documentId, beneficiaryId, docType: upload.docType, originalName: upload.originalName,
        filePath, mimeType: upload.mimeType, sizeBytes: upload.bytes.length, contentHash },
      select: documentFields,
    });
    res.status(201).json({ data: { id, ...document } });
  } catch (error) {
    await unlink(absolutePath).catch((cleanupError) => console.error("Document upload cleanup failed:", cleanupError));
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      const saved = await prisma.beneficiaryDocument.findUnique({ where: identity, select: documentFields });
      if (saved) {
        const { documentId: id, ...document } = saved;
        return res.json({ data: { id, ...document } });
      }
    }
    throw error;
  }
});

app.get("/beneficiaries/me/documents/:documentId/content", async (req, res, next) => {
  const { beneficiary } = await requireBeneficiary(req);
  const document = await prisma.beneficiaryDocument.findFirst({ where: {
    documentId: uuid(req.params.documentId, "documentId"), beneficiaryId: beneficiary.beneficiaryId,
  } });
  if (!document) throw new ApiError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type(document.mimeType);
  res.download(documentStoragePath(config.documentStorageDir, document.filePath), document.originalName, (error) => {
    if (error) next((error as NodeJS.ErrnoException).code === "ENOENT"
      ? new ApiError(404, "DOCUMENT_UNAVAILABLE", "The document file is unavailable.") : error);
  });
});

app.get("/beneficiaries/me/overview", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const [enrollments, nextSchedule] = await Promise.all([
    prisma.enrollment.findMany({
      where: { beneficiaryId: beneficiary.beneficiaryId },
      include: { program: true },
      orderBy: { enrollmentDate: "desc" },
    }),
    findNextSchedule(beneficiary.beneficiaryId),
  ]);

  res.json({
    data: {
      enrollments: enrollments.map(({ program, ...enrollment }) => ({
        id: enrollment.enrollmentId,
        enrollmentDate: enrollment.enrollmentDate.toISOString().slice(0, 10),
        status: enrollment.status,
        program: {
          id: program.programId,
          code: program.programCode,
          // A program typed in by the beneficiary ("Other") shows the name they entered.
          name: enrollment.requestedProgramName ?? program.programName,
          type: program.programType,
          description: program.description,
          grantAmount: program.grantAmount == null ? null : Number(program.grantAmount),
        },
        source: enrollment.source,
      })),
      nextSchedule: nextSchedule
        ? {
            id: nextSchedule.scheduleId,
            distributionId: nextSchedule.distributionId,
            title: nextSchedule.distribution.title,
            date: nextSchedule.distribution.distributionDate.toISOString().slice(0, 10),
            slotStart: nextSchedule.slotStart.toISOString(),
            slotEnd: nextSchedule.slotEnd.toISOString(),
            queueNumber: nextSchedule.queueNumber,
            location: nextSchedule.distribution.location,
            status: nextSchedule.status,
            program: {
              id: nextSchedule.distribution.program.programId,
              code: nextSchedule.distribution.program.programCode,
              name: nextSchedule.distribution.program.programName,
              grantAmount: nextSchedule.distribution.program.grantAmount == null ? null : Number(nextSchedule.distribution.program.grantAmount),
            },
          }
        : null,
    },
  });
});

app.get("/beneficiaries/me/wallet", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const [wallet, claims, nextSchedule] = await Promise.all([
    prisma.walletAccount.findUnique({
      where: { beneficiaryId: beneficiary.beneficiaryId },
      include: {
        transactions: {
          where: {
            beneficiaryId: beneficiary.beneficiaryId,
            OR: [{ claimId: null }, { claim: { beneficiaryId: beneficiary.beneficiaryId } }],
          },
          include: {
            claim: { include: { distribution: { include: { program: true } } } },
            counterpartyWallet: { select: { walletNumber: true } },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    }),
    prisma.claim.findMany({
      where: { beneficiaryId: beneficiary.beneficiaryId },
      include: { distribution: { include: { program: true } } },
      orderBy: [{ claimedAt: "desc" }, { createdAt: "desc" }],
    }),
    findNextSchedule(beneficiary.beneficiaryId),
  ]);
  const currentRecord = nextSchedule
    ? claims.find((claim) => claim.distributionId === nextSchedule.distributionId)
    : undefined;
  const transactionsByClaimId = new Map(
    wallet?.transactions.flatMap((transaction) => (transaction.claimId ? [[transaction.claimId, transaction] as const] : [])) ?? [],
  );

  res.json({
    data: {
      wallet: wallet
        ? {
            id: wallet.walletId,
            walletNumber: wallet.walletNumber,
            simulated: true,
            balance: Number(wallet.balance),
            currency: wallet.currency,
            status: wallet.accountStatus,
            lastTransactionAt: wallet.lastTransactionAt?.toISOString() ?? null,
          }
        : null,
      currentClaim: nextSchedule
        ? {
            id: currentRecord?.claimId ?? null,
            distributionId: nextSchedule.distributionId,
            scheduleId: nextSchedule.scheduleId,
            status: currentRecord?.claimStatus ?? "not_claimed",
            verificationMethod: currentRecord?.verificationMethod ?? null,
            claimedAt: currentRecord?.claimedAt?.toISOString() ?? null,
            date: nextSchedule.distribution.distributionDate.toISOString().slice(0, 10),
            queueNumber: nextSchedule.queueNumber,
            location: nextSchedule.distribution.location,
            amount: Number(
              (currentRecord && transactionsByClaimId.get(currentRecord.claimId)?.amount) ??
                nextSchedule.distribution.program.grantAmount,
            ),
            program: {
              id: nextSchedule.distribution.program.programId,
              code: nextSchedule.distribution.program.programCode,
              name: nextSchedule.distribution.program.programName,
            },
          }
        : null,
      claims: claims.map((claim) => ({
        id: claim.claimId,
        distributionId: claim.distributionId,
        scheduleId: claim.scheduleId,
        status: claim.claimStatus,
        verificationMethod: claim.verificationMethod,
        claimedAt: claim.claimedAt?.toISOString() ?? null,
        createdAt: claim.createdAt.toISOString(),
        date: claim.distribution.distributionDate.toISOString().slice(0, 10),
        amount: Number(
          transactionsByClaimId.get(claim.claimId)?.amount ?? claim.distribution.program.grantAmount,
        ),
        program: {
          id: claim.distribution.program.programId,
          code: claim.distribution.program.programCode,
          name: claim.distribution.program.programName,
        },
      })),
      transactions:
        wallet?.transactions.map((transaction) => ({
          id: transaction.transactionId,
          claimId: transaction.claimId,
          amount: Number(transaction.amount),
          type: transaction.transactionType,
          reference: transaction.referenceNo,
          status: transaction.status,
          createdAt: transaction.createdAt.toISOString(),
          claimStatus: transaction.claim?.claimStatus ?? null,
          claimedAt: transaction.claim?.claimedAt?.toISOString() ?? null,
          date: (transaction.claim?.distribution.distributionDate ?? transaction.createdAt).toISOString().slice(0, 10),
          simulated: !transaction.claimId,
          counterpartyWalletNumber: transaction.counterpartyWallet?.walletNumber ?? null,
          note: transaction.note,
          program: transaction.claim
            ? {
                id: transaction.claim.distribution.program.programId,
                code: transaction.claim.distribution.program.programCode,
                name: transaction.claim.distribution.program.programName,
              }
            : null,
        })) ?? [],
    },
  });
});

app.get("/beneficiaries/me/notifications", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const notifications = await prisma.notification.findMany({
    where: {
      beneficiaryId: beneficiary.beneficiaryId,
      channel: "in_app",
      status: "sent",
      sentAt: { lte: new Date() },
    },
    orderBy: [{ sentAt: "desc" }, { notificationId: "desc" }],
    select: {
      notificationId: true, scheduleId: true, title: true, titleBs: true,
      message: true, messageBs: true, notificationType: true, sentAt: true, readAt: true,
    },
  });
  res.json({ data: notifications.map(({ notificationId, ...notice }) => ({ id: notificationId, ...notice })) });
});

app.patch("/beneficiaries/me/notifications/:notificationId/read", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const where = {
    notificationId: uuid(req.params.notificationId, "notificationId"),
    beneficiaryId: beneficiary.beneficiaryId,
    channel: "in_app",
    status: "sent",
    sentAt: { lte: new Date() },
  };
  // Keep the first read timestamp, including concurrent or retried requests.
  await prisma.notification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } });
  const notice = await prisma.notification.findFirst({ where, select: { notificationId: true, readAt: true } });
  if (!notice) throw new ApiError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
  res.json({ data: { id: notice.notificationId, readAt: notice.readAt } });
});

app.post("/beneficiaries/me/claim-pass", async (req, res) => {
  const { beneficiary } = await requireBeneficiary(req);
  const schedule = await findNextSchedule(beneficiary.beneficiaryId);
  if (!schedule) {
    throw new ApiError(404, "CLAIM_PASS_UNAVAILABLE", "No upcoming distribution is assigned to your account.");
  }

  const claimCode = createQrToken();
  const [, pass] = await prisma.$transaction([
    prisma.qrToken.updateMany({
      where: {
        beneficiaryId: beneficiary.beneficiaryId,
        distributionId: schedule.distributionId,
        qrStatus: "active",
      },
      data: { qrStatus: "revoked" },
    }),
    prisma.qrToken.create({
      data: {
        beneficiaryId: beneficiary.beneficiaryId,
        distributionId: schedule.distributionId,
        tokenHash: hashSecret(claimCode, "qr", config.authPepper),
        expiresAt: schedule.slotEnd,
      },
    }),
  ]);

  res.status(201).json({
    data: {
      id: pass.qrTokenId,
      claimCode,
      status: pass.qrStatus,
      issuedAt: pass.createdAt.toISOString(),
      expiresAt: pass.expiresAt.toISOString(),
      schedule: {
        id: schedule.scheduleId,
        distributionId: schedule.distributionId,
        date: schedule.distribution.distributionDate.toISOString().slice(0, 10),
        slotStart: schedule.slotStart.toISOString(),
        slotEnd: schedule.slotEnd.toISOString(),
        queueNumber: schedule.queueNumber,
        location: schedule.distribution.location,
        program: {
          id: schedule.distribution.program.programId,
          code: schedule.distribution.program.programCode,
          name: schedule.distribution.program.programName,
        },
      },
    },
  });
});

registerExtendedRoutes(app, { requireBeneficiary, issueOtp, consumeOtp, createSession, publicBeneficiary, walletNumberFor });
registerProgramRoutes(app, { requireBeneficiary });
registerAssistantRoutes(app, { requireBeneficiary });
registerStaffRoutes(app);
registerOfficeLinkRoutes(app, {
  requireBeneficiary,
  settings: config.officeLink,
  myBarangay: signUpBarangay,
  recordStatus: recordOfficeStatus,
  seenStatus: async (beneficiaryId) => {
    const row = await prisma.beneficiary.findUniqueOrThrow({ where: { beneficiaryId }, select: { officeLinkStatus: true, officeLinkRevision: true } });
    return { status: row.officeLinkStatus, revision: row.officeLinkRevision };
  },
});

app.use((_req, _res, next) => next(new ApiError(404, "NOT_FOUND", "Endpoint not found.")));

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message, fields: error.fields } });
  }
  if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
    return res.status(409).json({ error: { code: "DUPLICATE_VALUE", message: "That value is already in use." } });
  }
  if (typeof error === "object" && error && "type" in error && error.type === "entity.too.large") {
    return res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "The request is too large. Document uploads must be at most 5 MB." } });
  }
  console.error(error);
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong." } });
});
