import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getSsmParameter } from "./ssm";

/** Hash de PIN de negocio: scrypt con salt aleatorio, formato "salt:hash" en hex. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

interface TokenPayload {
  merchantId: string;
  exp: number; // epoch seconds
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

async function getAuthSecret(): Promise<string> {
  return getSsmParameter(process.env.AUTH_SECRET_PARAM!);
}

/** Token firmado simple (HMAC-SHA256), sin dependencias externas de JWT. */
export async function signMerchantToken(merchantId: string, ttlSeconds = 12 * 60 * 60): Promise<string> {
  const payload: TokenPayload = { merchantId, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const payloadB64 = base64url(JSON.stringify(payload));
  const secret = await getAuthSecret();
  const sig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}

export class InvalidTokenError extends Error {}

export async function verifyMerchantToken(token: string): Promise<TokenPayload> {
  const [payloadB64, sig] = (token ?? "").split(".");
  if (!payloadB64 || !sig) throw new InvalidTokenError("token mal formado");

  const secret = await getAuthSecret();
  const expectedSig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  const sigBuf = Buffer.from(sig, "base64url");
  const expectedBuf = Buffer.from(expectedSig, "base64url");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    throw new InvalidTokenError("firma de token inválida");
  }

  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as TokenPayload;
  if (payload.exp < Math.floor(Date.now() / 1000)) {
    throw new InvalidTokenError("token expirado");
  }
  return payload;
}

export function bearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader?.startsWith("Bearer ")) return undefined;
  return authHeader.slice("Bearer ".length);
}
