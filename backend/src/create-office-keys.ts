import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Creates the key pair that lets this server connect beneficiaries to the staff web system.
//   npm run office:keys
// keys/office-signing-key.txt  -> PRIVATE. Paste into this server's Railway variable OFFICE_SIGNING_KEY, then delete the file.
// keys/office-public-key.pem   -> public. Give to the staff system's admin for its MOBILE_AUTH_PUBLIC_KEY.

const dir = resolve(fileURLToPath(new URL("../keys/", import.meta.url)));
const privatePath = resolve(dir, "office-signing-key.txt");
const publicPath = resolve(dir, "office-public-key.pem");
if (existsSync(privatePath) && !process.argv.includes("--replace")) {
  console.error(`${privatePath} already exists. Use it, or run with --replace to make a new pair (the staff system must then get the new public key).`);
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
mkdirSync(dir, { recursive: true });
// One base64 line pastes cleanly into Railway; the server also accepts the PEM text as-is.
writeFileSync(privatePath, `${Buffer.from(privateKey).toString("base64")}\n`, { mode: 0o600 });
writeFileSync(publicPath, publicKey);

console.log(`Private key (keep secret): ${privatePath}`);
console.log(`Public key (share with the staff system): ${publicPath}`);
console.log("\nFor the staff system's .env, one line:");
console.log(`MOBILE_AUTH_PUBLIC_KEY="${publicKey.trim().replaceAll("\n", "\\n")}"`);
