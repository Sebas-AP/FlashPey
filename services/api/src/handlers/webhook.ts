import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, rawBody } from "../lib/http";
import { getSsmParameter } from "../lib/ssm";
import { verifyPeyWebhookSignature, WebhookVerificationError } from "../lib/webhook-verify";
import { putItem, updateItem, getItem, isConditionalCheckFailed } from "../lib/dynamo";
import { webhookPk, webhookSk, peyRefPk, peyRefSk, merchantPk } from "../lib/keys";

const WEBHOOK_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Payloads de pey confirmados en docs.pey.mx/docs/webhooks/* (son planos, sin
 * envoltura "type"/"data"):
 *   - codi.qr.payment_received: { codiQrId, transactionId, amount, datePaid, ... }
 *   - codi.pn.payment_received: { transactionId, amount, datePaid, ... } (sin codiQrId)
 *   - payment_link.status_updated: { paymentLinkId, status: "PROCESSING"|"PARTIAL"|"PAID", ... }
 * El tipo de evento se infiere del campo presente, no de un header o campo "type"
 * (pey no documenta ninguno).
 */
function resolvePaidEvent(payload: Record<string, unknown>): { peyRefId: string; isPaid: boolean } | undefined {
  if (typeof payload.codiQrId === "string") {
    return { peyRefId: payload.codiQrId, isPaid: true };
  }
  if (typeof payload.paymentLinkId === "string") {
    return { peyRefId: payload.paymentLinkId, isPaid: payload.status === "PAID" };
  }
  if (typeof payload.transactionId === "string") {
    return { peyRefId: payload.transactionId, isPaid: true };
  }
  return undefined;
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

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body);
  } catch {
    return json(200, { ok: true, ignored: "body no es JSON válido" });
  }

  const resolved = resolvePaidEvent(payload);
  if (!resolved) {
    console.error("webhook de pey sin id de referencia reconocible", { keys: Object.keys(payload) });
    return json(200, { ok: true, ignored: "sin id de referencia" });
  }
  if (!resolved.isPaid) {
    return json(200, { ok: true, ignored: "evento no es de pago confirmado" });
  }
  const { peyRefId } = resolved;

  const ref = await getItem({ PK: peyRefPk(peyRefId), SK: peyRefSk() });
  const refItem = ref.Item as { merchantId?: string; chargeSk?: string; chargeId?: string; plateSlug?: string } | undefined;
  if (!refItem?.merchantId || !refItem.chargeSk) {
    console.error("PEYREF sin cobro asociado", { peyRefId });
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
