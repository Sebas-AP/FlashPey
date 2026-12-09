import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, rawBody } from "../lib/http";
import { getSsmParameter } from "../lib/ssm";
import { verifyPeyWebhookSignature, WebhookVerificationError } from "../lib/webhook-verify";
import { putItem, updateItem, getItem, isConditionalCheckFailed } from "../lib/dynamo";
import { webhookPk, webhookSk, peyRefPk, peyRefSk, merchantPk } from "../lib/keys";

const WEBHOOK_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Los tres eventos de pey (codi.qr.payment_received, codi.pn.payment_received,
 * payment_link.status_updated) referencian la transacción con nombres de campo
 * distintos; se prueba cada uno hasta encontrar un id. Ajustar aquí si la spec
 * real de pey usa otro nombre (ver docs.pey.mx/openapi.json).
 */
function extractPeyRefId(data: Record<string, unknown> | undefined): string | undefined {
  if (!data) return undefined;
  const candidate = data.idc ?? data.id ?? data.codiId ?? data.transactionId;
  return typeof candidate === "string" ? candidate : undefined;
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const headers = event.headers ?? {};
  const webhookId = headers["webhook-id"] ?? headers["Webhook-Id"];
  const webhookTimestamp = headers["webhook-timestamp"] ?? headers["Webhook-Timestamp"];
  const webhookSignature = headers["webhook-signature"] ?? headers["Webhook-Signature"];
  const body = rawBody(event);

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return json(401, { error: "faltan headers de Standard Webhooks" });
  }

  const secret = await getSsmParameter(process.env.PEY_WEBHOOK_SECRET_PARAM!);
  try {
    verifyPeyWebhookSignature({ webhookId, webhookTimestamp, webhookSignature, rawBody: body, secret });
  } catch (err) {
    if (err instanceof WebhookVerificationError) {
      return json(401, { error: err.message });
    }
    throw err;
  }

  // Idempotencia: si ya procesamos este webhook-id, respondemos 200 sin reprocesar.
  try {
    await putItem({
      Item: {
        PK: webhookPk(webhookId),
        SK: webhookSk(),
        receivedAt: new Date().toISOString(),
        expiresAt: Math.floor(Date.now() / 1000) + WEBHOOK_TTL_SECONDS,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    });
  } catch (err) {
    if (isConditionalCheckFailed(err)) {
      return json(200, { ok: true, duplicate: true });
    }
    throw err;
  }

  let payload: { type?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(body);
  } catch {
    return json(200, { ok: true, ignored: "body no es JSON válido" });
  }

  const eventType = payload.type;
  const isPaidEvent =
    eventType === "codi.qr.payment_received" ||
    eventType === "codi.pn.payment_received" ||
    (eventType === "payment_link.status_updated" &&
      typeof payload.data?.status === "string" &&
      ["paid", "completed", "succeeded"].includes((payload.data.status as string).toLowerCase()));

  if (!isPaidEvent) {
    return json(200, { ok: true, ignored: eventType ?? "evento sin tipo" });
  }

  const peyRefId = extractPeyRefId(payload.data);
  if (!peyRefId) {
    console.error("webhook de pey sin id de referencia reconocible", { eventType });
    return json(200, { ok: true, ignored: "sin id de referencia" });
  }

  const ref = await getItem({ PK: peyRefPk(peyRefId), SK: peyRefSk() });
  const refItem = ref.Item as { merchantId?: string; chargeSk?: string; chargeId?: string; plateSlug?: string } | undefined;
  if (!refItem?.merchantId || !refItem.chargeSk) {
    console.error("PEYREF sin cobro asociado", { peyRefId, eventType });
    return json(200, { ok: true, ignored: "referencia de cobro no encontrada" });
  }

  let updated;
  try {
    updated = await updateItem({
      Key: { PK: merchantPk(refItem.merchantId), SK: refItem.chargeSk },
      UpdateExpression: "SET #status = :paid, paidAt = :now, peyRefId = :ref",
      ConditionExpression: "#status = :pending",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":paid": "PAID", ":pending": "PENDING", ":now": new Date().toISOString(), ":ref": peyRefId },
      ReturnValues: "ALL_NEW",
    });
  } catch (err) {
    if (isConditionalCheckFailed(err)) {
      // Ya estaba pagado/expirado/cancelado: no-op idempotente.
      return json(200, { ok: true, alreadyProcessed: true });
    }
    throw err;
  }

  const plateSlug = updated.Attributes?.plateSlug as string | undefined;
  const chargeId = updated.Attributes?.chargeId as string | undefined;
  if (plateSlug && chargeId) {
    try {
      await updateItem({
        Key: { PK: `PLATE#${plateSlug}`, SK: "PLATE" },
        UpdateExpression: "REMOVE activeChargeId",
        ConditionExpression: "activeChargeId = :chargeId",
        ExpressionAttributeValues: { ":chargeId": chargeId },
      });
    } catch (err) {
      if (!isConditionalCheckFailed(err)) throw err;
    }
  }

  return json(200, { ok: true });
};
