#!/usr/bin/env tsx
/**
 * Firma y envía un evento de prueba al webhook desplegado, simulando a pey.
 * Uso:
 *   WEBHOOK_URL=https://xxx.execute-api.../webhooks/pey \
 *   WEBHOOK_SECRET=whsec_xxxx \
 *   PEY_IDC=idc_de_un_cobro_real_pendiente \
 *   npm run send-test-webhook -w scripts
 */
import { createHmac, randomUUID } from "node:crypto";

const url = process.env.WEBHOOK_URL;
const secret = process.env.WEBHOOK_SECRET;
const idc = process.env.PEY_IDC ?? "idc_de_prueba";

if (!url || !secret) {
  console.error("Faltan WEBHOOK_URL y/o WEBHOOK_SECRET en el entorno.");
  process.exit(1);
}

// Payload plano confirmado en docs.pey.mx/docs/webhooks/codi/qr/ (sin envoltura type/data).
const body = JSON.stringify({
  codiQrId: idc,
  transactionId: `txn_${randomUUID()}`,
  amount: 0.01,
  datePaid: new Date().toISOString(),
});
const webhookId = `msg_${randomUUID()}`;
const webhookTimestamp = String(Math.floor(Date.now() / 1000));

const stripped = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
const key = Buffer.from(stripped, "base64");
const signature = `v1,${createHmac("sha256", key).update(`${webhookId}.${webhookTimestamp}.${body}`).digest("base64")}`;

const res = await fetch(url, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "webhook-id": webhookId,
    "webhook-timestamp": webhookTimestamp,
    "webhook-signature": signature,
  },
  body,
});

console.log(res.status, await res.text());
