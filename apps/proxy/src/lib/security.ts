import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hashVirtualKey(rawVirtualKey: string): string {
  return sha256Hex(rawVirtualKey);
}

export function hashUserTag(userTag: string): string {
  return sha256Hex(userTag);
}

export function verifyUserSignature(params: {
  userTag: string;
  signature: string;
  hmacSecret: string;
}): boolean {
  const expected = createHmac("sha256", params.hmacSecret).update(params.userTag).digest("hex");
  const provided = normalizeSignature(params.signature);

  if (!provided || provided.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(provided, "utf8"));
}

export function encryptProviderKey(rawKey: string, masterEncryptionKey: string): string {
  const key = parseMasterEncryptionKey(masterEncryptionKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(rawKey, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptProviderKey(encrypted: string, masterEncryptionKey: string): string {
  const key = parseMasterEncryptionKey(masterEncryptionKey);
  const [ivPart, authTagPart, cipherPart] = encrypted.split(".");

  if (!ivPart || !authTagPart || !cipherPart) {
    throw new Error("Invalid encrypted provider key format.");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(authTagPart, "base64url"));

  const plain = Buffer.concat([
    decipher.update(Buffer.from(cipherPart, "base64url")),
    decipher.final(),
  ]);

  return plain.toString("utf8");
}

export function toKeyHint(rawProviderKey: string): string {
  if (rawProviderKey.length <= 8) {
    return rawProviderKey;
  }

  return `${rawProviderKey.slice(0, 4)}...${rawProviderKey.slice(-4)}`;
}

export function generateRandomVirtualKey(): string {
  return `acg_vk_${randomBytes(24).toString("base64url")}`;
}

function normalizeSignature(signature: string): string | null {
  const trimmed = signature.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.startsWith("sha256=")) {
    return trimmed.slice("sha256=".length);
  }

  return trimmed;
}

function parseMasterEncryptionKey(value: string): Buffer {
  const trimmed = value.trim();
  const asHex = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, "hex") : null;
  if (asHex && asHex.length === 32) {
    return asHex;
  }

  const asBase64 = Buffer.from(trimmed, "base64");
  if (asBase64.length === 32) {
    return asBase64;
  }

  throw new Error("MASTER_ENCRYPTION_KEY must be 32-byte hex or base64.");
}
