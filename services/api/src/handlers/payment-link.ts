import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, HttpError } from "../lib/http";
import { getItem, putItem } from "../lib/dynamo";
import { platePk, plateSk, merchantPk, peyRefPk, peyRefSk } from "../lib/keys";
import { centsToPesos } from "../lib/money";
import { isExpired } from "../lib/charge-state";
import { createPaymentLink, PeyApiError } from "../lib/pey";

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const slug = event.pathParameters?.slug;
    if (!slug) throw new HttpError(400, "slug requerido");

    const plateRes = await getItem({ PK: platePk(slug), SK: plateSk() });
    const plate = plateRes.Item as { merchantId?: string; activeChargeId?: string; activeChargeSk?: string } | undefined;
    if (!plate?.activeChargeId || !plate.activeChargeSk) throw new HttpError(404, "no hay cobro activo en esta placa");

    const chargeRes = await getItem({ PK: merchantPk(plate.merchantId!), SK: plate.activeChargeSk });
    const charge = chargeRes.Item as
      | { status: string; amountCents: number; concept?: string; chargeExpiresAt?: number }
      | undefined;
    if (!charge || charge.status !== "PENDING" || isExpired(charge.chargeExpiresAt ?? 0)) {
      throw new HttpError(409, "el cobro ya no está pendiente");
    }

    const webBaseUrl = process.env.WEB_BASE_URL;
    if (!webBaseUrl) throw new HttpError(500, "WEB_BASE_URL no configurado");
    const plateUrl = `${webBaseUrl}/p/${slug}`;

    let link;
    try {
      link = await createPaymentLink({
        amount: centsToPesos(charge.amountCents),
        successUrl: plateUrl,
        backUrl: plateUrl,
        clientReferenceId: plate.activeChargeId,
      });
    } catch (err) {
      if (err instanceof PeyApiError) {
        console.error("error de pey al crear link de pago", { status: err.status, body: err.body });
        throw new HttpError(502, "no se pudo crear el link de pago");
      }
      throw err;
    }

    await putItem({
      Item: {
        PK: peyRefPk(link.id),
        SK: peyRefSk(),
        merchantId: plate.merchantId,
        chargeSk: plate.activeChargeSk,
        chargeId: plate.activeChargeId,
        plateSlug: slug,
      },
    });

    return json(201, { url: link.url });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al crear link de pago", err);
    return json(500, { error: "error interno" });
  }
};
