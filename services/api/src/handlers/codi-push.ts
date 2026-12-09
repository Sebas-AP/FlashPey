import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, parseJsonBody, HttpError } from "../lib/http";
import { getItem, putItem } from "../lib/dynamo";
import { platePk, plateSk, merchantPk, peyRefPk, peyRefSk } from "../lib/keys";
import { centsToPesos } from "../lib/money";
import { isExpired } from "../lib/charge-state";
import { createCodiPush, PeyApiError } from "../lib/pey";

const MIN_EXPIRATION_SECONDS = 360;

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const slug = event.pathParameters?.slug;
    if (!slug) throw new HttpError(400, "slug requerido");
    const { phoneNumber } = parseJsonBody<{ phoneNumber?: string }>(event);
    if (typeof phoneNumber !== "string" || !/^\d{10}$/.test(phoneNumber)) {
      throw new HttpError(400, "phoneNumber debe tener 10 dígitos sin +52");
    }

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

    const remaining = (charge.chargeExpiresAt ?? 0) - Math.floor(Date.now() / 1000);
    const expiration = Math.max(remaining, MIN_EXPIRATION_SECONDS);

    let push;
    try {
      push = await createCodiPush({
        phoneNumber,
        amount: centsToPesos(charge.amountCents),
        expiration,
        concept: charge.concept,
      });
    } catch (err) {
      if (err instanceof PeyApiError) {
        console.error("error de pey al crear push CoDi", { status: err.status, body: err.body });
        throw new HttpError(502, "no se pudo enviar el push de CoDi");
      }
      throw err;
    }

    await putItem({
      // El webhook codi.pn.payment_received identifica el pago por transactionId
      // (no por codiId), según docs.pey.mx/docs/webhooks/codi/pn/.
      Item: {
        PK: peyRefPk(push.transactionId),
        SK: peyRefSk(),
        merchantId: plate.merchantId,
        chargeSk: plate.activeChargeSk,
        chargeId: plate.activeChargeId,
        plateSlug: slug,
      },
    });

    return json(201, { transactionId: push.transactionId, codiId: push.codiId });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al crear push CoDi", err);
    return json(500, { error: "error interno" });
  }
};
