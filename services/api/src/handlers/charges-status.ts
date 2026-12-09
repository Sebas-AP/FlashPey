import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { decodeChargeId } from "../lib/charge-id";
import { getItem, updateItem, isConditionalCheckFailed } from "../lib/dynamo";
import { merchantPk } from "../lib/keys";
import { isExpired } from "../lib/charge-state";

export async function loadChargeStatus(id: string) {
  const { merchantId, sk } = decodeChargeId(id);
  const res = await getItem({ PK: merchantPk(merchantId), SK: sk });
  const charge = res.Item as
    | { status: string; amountCents: number; concept?: string; paidAt?: string; chargeExpiresAt?: number; plateSlug?: string }
    | undefined;
  if (!charge) throw new HttpError(404, "cobro no encontrado");

  if (charge.status === "PENDING" && isExpired(charge.chargeExpiresAt ?? 0)) {
    try {
      await updateItem({
        Key: { PK: merchantPk(merchantId), SK: sk },
        UpdateExpression: "SET #status = :expired",
        ConditionExpression: "#status = :pending",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":expired": "EXPIRED", ":pending": "PENDING" },
      });
      charge.status = "EXPIRED";
    } catch (err) {
      if (!isConditionalCheckFailed(err)) throw err;
    }
  }

  return { id, status: charge.status, amountCents: charge.amountCents, concept: charge.concept ?? null, paidAt: charge.paidAt ?? null };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const id = event.pathParameters?.id;
    if (!id) throw new HttpError(400, "id requerido");
    return json(200, await loadChargeStatus(id));
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al consultar estado de cobro", err);
    return json(500, { error: "error interno" });
  }
};
