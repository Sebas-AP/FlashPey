import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { requireMerchant } from "../lib/require-auth";
import { decodeChargeId } from "../lib/charge-id";
import { getItem, updateItem, isConditionalCheckFailed } from "../lib/dynamo";
import { merchantPk } from "../lib/keys";

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const merchantId = await requireMerchant(event);
    const id = event.pathParameters?.id;
    if (!id) throw new HttpError(400, "id requerido");

    const decoded = decodeChargeId(id);
    if (decoded.merchantId !== merchantId) throw new HttpError(404, "cobro no encontrado");

    const res = await getItem({ PK: merchantPk(merchantId), SK: decoded.sk });
    const charge = res.Item as { plateSlug?: string; chargeId?: string } | undefined;
    if (!charge) throw new HttpError(404, "cobro no encontrado");

    try {
      await updateItem({
        Key: { PK: merchantPk(merchantId), SK: decoded.sk },
        UpdateExpression: "SET #status = :cancelled",
        ConditionExpression: "#status = :pending",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":cancelled": "CANCELLED", ":pending": "PENDING" },
      });
    } catch (err) {
      if (isConditionalCheckFailed(err)) throw new HttpError(409, "el cobro ya no está pendiente");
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

    return json(200, { status: "CANCELLED" });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al cancelar cobro", err);
    return json(500, { error: "error interno" });
  }
};
