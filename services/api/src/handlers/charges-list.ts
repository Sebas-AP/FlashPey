import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { requireMerchant } from "../lib/require-auth";
import { queryItems } from "../lib/dynamo";
import { merchantPk, chargeSkPrefix } from "../lib/keys";
import { encodeChargeId } from "../lib/charge-id";

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const merchantId = await requireMerchant(event);
    const date = event.queryStringParameters?.date;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "date debe ser YYYY-MM-DD");

    const res = await queryItems({
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": merchantPk(merchantId), ":prefix": chargeSkPrefix(date) },
    });

    const items = (res.Items ?? []) as Array<{
      SK: string;
      chargeId: string;
      amountCents: number;
      concept?: string;
      status: string;
      method?: string;
      createdAt: string;
      paidAt?: string;
    }>;

    const charges = items.map((item) => ({
      id: encodeChargeId(merchantId, item.SK),
      chargeId: item.chargeId,
      amountCents: item.amountCents,
      concept: item.concept ?? null,
      status: item.status,
      method: item.method ?? null,
      createdAt: item.createdAt,
      paidAt: item.paidAt ?? null,
    }));

    const paid = charges.filter((c) => c.status === "PAID");
    const totalCents = paid.reduce((sum, c) => sum + c.amountCents, 0);
    const totals = {
      totalCents,
      count: paid.length,
      averageCents: paid.length > 0 ? Math.round(totalCents / paid.length) : 0,
    };

    return json(200, { date, charges, totals });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al listar cobros", err);
    return json(500, { error: "error interno" });
  }
};
