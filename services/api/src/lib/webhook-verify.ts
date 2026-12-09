import { createHmac, timingSafeEqual } from "node:crypto";

export class WebhookVerificationError extends Error {}

const TOLERANCE_SECONDS = 5 * 60;

function decodeSecret(secret: string): Buffer {
  const stripped = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  return Buffer.from(stripped, "base64");
}

/**
 * Verifica la firma Standard Webhooks de pey sobre el body crudo.
 * Lanza WebhookVerificationError si la firma o el timestamp no son válidos.
 */
export function verifyPeyWebhookSignature(params: {
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  rawBody: string;
  secret: string;
  now?: number;
}): void {
  const { webhookId, webhookTimestamp, webhookSignature, rawBody, secret } = params;
  const now = params.now ?? Math.floor(Date.now() / 1000);

  const timestamp = Number(webhookTimestamp);
  if (!webhookId || !Number.isFinite(timestamp)) {
    throw new WebhookVerificationError("webhook-id o webhook-timestamp inválido");
  }
  if (Math.abs(now - timestamp) > TOLERANCE_SECONDS) {
    throw new WebhookVerificationError("webhook-timestamp fuera de tolerancia (5 min)");
  }

  const signedContent = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const expected = createHmac("sha256", decodeSecret(secret)).update(signedContent).digest();

  const candidates = (webhookSignature ?? "").split(" ").filter(Boolean);
  const valid = candidates.some((candidate) => {
    const [version, sigB64] = candidate.split(",");
    if (version !== "v1" || !sigB64) return false;
    let sig: Buffer;
    try {
      sig = Buffer.from(sigB64, "base64");
    } catch {
      return false;
    }
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });

  if (!valid) {
    throw new WebhookVerificationError("firma inválida");
  }
}
