import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { requireMerchant } from "../lib/require-auth";
import { decodeChargeId } from "../lib/charge-id";
import { getItem, updateItem, isConditionalCheckFailed } from "../lib/dynamo";
import { merchantPk } from "../lib/keys";
import { getTransactionByCodiQr, PeyApiError } from "../lib/pey";

const PAID_STATUSES = ["paid", "completed", "succeeded"];

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const merchantId = await requireMerchant(event);
    const id = event.pathParameters?.id;
    if (!id) throw new HttpError(400, "id requerido");

    const decoded = decodeChargeId(id);
    if (decoded.merchantId !== merchantId) throw new HttpError(404, "cobro no encontrado");

    const res = await getItem({ PK: merchantPk(merchantId), SK: decoded.sk });
    const charge = res.Item as { status?: string; peyIdc?: string; plateSlug?: string; chargeId?: string } | undefined;
    if (!charge) throw new HttpError(404, "cobro no encontrado");

    if (charge.status !== "PENDING") {
      return json(200, { status: charge.status, reconciled: false });
    }
    if (!charge.peyIdc) throw new HttpError(409, "el cobro no tiene referencia de pey para reconciliar");

    let txn: Record<string, unknown>;
    try {
      txn = await getTransactionByCodiQr(charge.peyIdc);
    } catch (err) {
      if (err instanceof PeyApiError) {
        console.error("error de pey al reconciliar", { status: err.status, body: err.body });
        throw new HttpError(502, "no se pudo consultar la transacción en pey");
      }
      throw err;
    }

    const peyStatus = typeof txn.status === "string" ? txn.status.toLowerCase() : "";
    if (!PAID_STATUSES.includes(peyStatus)) {
      return json(200, { status: "PENDING", reconciled: false, peyStatus });
    }

    try {
      await updateItem({
        Key: { PK: merchantPk(merchantId), SK: decoded.sk },
        UpdateExpression: "SET #status = :paid, paidAt = :now",
        ConditionExpression: "#status = :pending",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":paid": "PAID", ":pending": "PENDING", ":now": new Date().toISOString() },
      });
    } catch (err) {
      if (isConditionalCheckFailed(err)) return json(200, { status: "PAID", reconciled: false });
      throw err;
    }

    if (charge.plateSlug && charge.chargeId) {
      try {
        await updateItem({
          Key: { PK: `PLATE#${charge.plateSlug}`, SK: "PLATE" },
          UpdateExpression: "REMOVE activeChargeId",
          ConditionExpression: "activeChargeId = :chargeId",
          ExpressionAttributeValues: { ":chargeId": charge.chargeId },
        });
      } catch (err) {
        if (!isConditionalCheckFailed(err)) throw err;
      }
    }

    return json(200, { status: "PAID", reconciled: true });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al reconciliar cobro", err);
    return json(500, { error: "error interno" });
  }
};
