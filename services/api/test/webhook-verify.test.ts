import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { verifyPeyWebhookSignature, WebhookVerificationError } from "../src/lib/webhook-verify";

const secretB64 = "whsec_" + Buffer.from("un-secreto-de-prueba").toString("base64");

function sign(id: string, timestamp: string, body: string, secret: string) {
  const stripped = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  const key = Buffer.from(stripped, "base64");
  const sig = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return `v1,${sig}`;
}

describe("verifyPeyWebhookSignature", () => {
  it("acepta una firma válida", () => {
    const id = "msg_1";
    const now = Math.floor(Date.now() / 1000);
    const timestamp = String(now);
    const body = JSON.stringify({ event: "codi.qr.payment_received" });
    const signature = sign(id, timestamp, body, secretB64);

    expect(() =>
      verifyPeyWebhookSignature({ webhookId: id, webhookTimestamp: timestamp, webhookSignature: signature, rawBody: body, secret: secretB64, now })
    ).not.toThrow();
  });

  it("rechaza una firma inválida", () => {
    const id = "msg_2";
    const now = Math.floor(Date.now() / 1000);
    const timestamp = String(now);
    const body = JSON.stringify({ event: "codi.qr.payment_received" });

    expect(() =>
      verifyPeyWebhookSignature({
        webhookId: id,
        webhookTimestamp: timestamp,
        webhookSignature: "v1,ZmlybWFfaW52YWxpZGE=",
        rawBody: body,
        secret: secretB64,
        now,
      })
    ).toThrow(WebhookVerificationError);
  });

  it("rechaza un timestamp viejo (fuera de tolerancia de 5 min)", () => {
    const id = "msg_3";
    const now = Math.floor(Date.now() / 1000);
    const oldTimestamp = String(now - 10 * 60);
    const body = JSON.stringify({ event: "codi.qr.payment_received" });
    const signature = sign(id, oldTimestamp, body, secretB64);

    expect(() =>
      verifyPeyWebhookSignature({ webhookId: id, webhookTimestamp: oldTimestamp, webhookSignature: signature, rawBody: body, secret: secretB64, now })
    ).toThrow(WebhookVerificationError);
  });

  it("rechaza si el body fue alterado (firma no coincide)", () => {
    const id = "msg_4";
    const now = Math.floor(Date.now() / 1000);
    const timestamp = String(now);
    const originalBody = JSON.stringify({ amount: 0.01 });
    const signature = sign(id, timestamp, originalBody, secretB64);
    const tamperedBody = JSON.stringify({ amount: 1000 });

    expect(() =>
      verifyPeyWebhookSignature({ webhookId: id, webhookTimestamp: timestamp, webhookSignature: signature, rawBody: tamperedBody, secret: secretB64, now })
    ).toThrow(WebhookVerificationError);
  });
});
