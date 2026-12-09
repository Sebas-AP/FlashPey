import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { getItem, updateItem, isConditionalCheckFailed } from "../lib/dynamo";
import { platePk, plateSk, merchantPk, profileSk } from "../lib/keys";
import { encodeChargeId } from "../lib/charge-id";
import { isExpired } from "../lib/charge-state";

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const slug = event.pathParameters?.slug;
    if (!slug) throw new HttpError(400, "slug requerido");

    const plateRes = await getItem({ PK: platePk(slug), SK: plateSk() });
    const plate = plateRes.Item as
      | { merchantId: string; name?: string; activeChargeId?: string; activeChargeSk?: string }
      | undefined;
    if (!plate) throw new HttpError(404, "placa no encontrada");

    const profileRes = await getItem({ PK: merchantPk(plate.merchantId), SK: profileSk() });
    const merchantName = (profileRes.Item?.name as string | undefined) ?? "Negocio";

    let charge: { id: string; amountCents: number; concept: string | null; status: string } | null = null;

    if (plate.activeChargeId && plate.activeChargeSk) {
      const chargeRes = await getItem({ PK: merchantPk(plate.merchantId), SK: plate.activeChargeSk });
      const item = chargeRes.Item as
        | { status: string; amountCents: number; concept?: string; chargeExpiresAt?: number }
        | undefined;

      if (item) {
        let status = item.status;
        if (status === "PENDING" && isExpired(item.chargeExpiresAt ?? 0)) {
          try {
            await updateItem({
              Key: { PK: merchantPk(plate.merchantId), SK: plate.activeChargeSk },
              UpdateExpression: "SET #status = :expired",
              ConditionExpression: "#status = :pending",
              ExpressionAttributeNames: { "#status": "status" },
              ExpressionAttributeValues: { ":expired": "EXPIRED", ":pending": "PENDING" },
            });
            status = "EXPIRED";
          } catch (err) {
            if (!isConditionalCheckFailed(err)) throw err;
          }
        }

        if (status === "PENDING") {
          charge = {
            id: encodeChargeId(plate.merchantId, plate.activeChargeSk),
            amountCents: item.amountCents,
            concept: item.concept ?? null,
            status,
          };
        }
      }
    }

    return json(200, { merchantName, plateName: plate.name ?? slug, charge });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al consultar placa pública", err);
    return json(500, { error: "error interno" });
  }
};
