import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { json, parseJsonBody, HttpError } from "../lib/http";
import { requireMerchant } from "../lib/require-auth";
import { getItem, putItem, updateItem, isConditionalCheckFailed } from "../lib/dynamo";
import { merchantPk, platePk, plateSk, chargeSk, peyRefPk, peyRefSk } from "../lib/keys";
import { encodeChargeId } from "../lib/charge-id";
import { centsToPesos } from "../lib/money";
import { isExpired } from "../lib/charge-state";
import { createCodiQr, PeyApiError } from "../lib/pey";

const EXPIRATION_SECONDS = 600;

interface CreateChargeInput {
  plateSlug: string;
  amountCents: number;
  concept?: string;
}

function validate(body: Partial<CreateChargeInput>): CreateChargeInput {
  if (typeof body.plateSlug !== "string" || !body.plateSlug) throw new HttpError(400, "plateSlug requerido");
  if (!Number.isInteger(body.amountCents) || (body.amountCents as number) <= 0) {
    throw new HttpError(400, "amountCents debe ser un entero positivo");
  }
  if (body.concept !== undefined && typeof body.concept !== "string") throw new HttpError(400, "concept inválido");
  return { plateSlug: body.plateSlug, amountCents: body.amountCents as number, concept: body.concept };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const merchantId = await requireMerchant(event);
    const input = validate(parseJsonBody(event));

    const plateRes = await getItem({ PK: platePk(input.plateSlug), SK: plateSk() });
    const plate = plateRes.Item as { merchantId?: string; activeChargeId?: string; activeChargeSk?: string } | undefined;
    if (!plate || plate.merchantId !== merchantId) {
      throw new HttpError(404, "placa no encontrada");
    }

    if (plate.activeChargeId && plate.activeChargeSk) {
      const activeRes = await getItem({ PK: merchantPk(merchantId), SK: plate.activeChargeSk });
      const active = activeRes.Item as { status?: string; chargeExpiresAt?: number } | undefined;
      if (active?.status === "PENDING" && !isExpired(active.chargeExpiresAt ?? 0)) {
        throw new HttpError(409, "ya hay un cobro activo en esta placa");
      }
    }

    const chargeId = randomUUID();
    const isoTs = new Date().toISOString();
    const sk = chargeSk(isoTs, chargeId);
    const chargeExpiresAt = Math.floor(Date.now() / 1000) + EXPIRATION_SECONDS;

    let qr;
    try {
      qr = await createCodiQr({
        amount: centsToPesos(input.amountCents),
        expiration: EXPIRATION_SECONDS,
        concept: input.concept,
        generateImage: true,
      });
    } catch (err) {
      if (err instanceof PeyApiError) {
        console.error("error de pey al crear QR CoDi", { status: err.status, body: err.body });
        throw new HttpError(502, "no se pudo crear el cobro con pey");
      }
      throw err;
    }

    await putItem({
      Item: {
        PK: merchantPk(merchantId),
        SK: sk,
        chargeId,
        plateSlug: input.plateSlug,
        amountCents: input.amountCents,
        concept: input.concept ?? null,
        status: "PENDING",
        method: "codi_qr",
        peyIdc: qr.id,
        qrString: qr.qrString,
        createdAt: isoTs,
        chargeExpiresAt,
      },
    });

    await putItem({
      Item: { PK: peyRefPk(qr.id), SK: peyRefSk(), merchantId, chargeSk: sk, chargeId, plateSlug: input.plateSlug },
    });

    try {
      await updateItem({
        Key: { PK: platePk(input.plateSlug), SK: plateSk() },
        UpdateExpression: "SET activeChargeId = :chargeId, activeChargeSk = :sk",
        ConditionExpression: "attribute_not_exists(activeChargeId) OR activeChargeId = :oldChargeId",
        ExpressionAttributeValues: { ":chargeId": chargeId, ":sk": sk, ":oldChargeId": plate.activeChargeId ?? null },
      });
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new HttpError(409, "ya hay un cobro activo en esta placa (carrera concurrente)");
      }
      throw err;
    }

    return json(201, {
      id: encodeChargeId(merchantId, sk),
      chargeId,
      qrString: qr.qrString,
      qrImage: qr.qrImage,
      status: "PENDING",
      expiresInSeconds: EXPIRATION_SECONDS,
    });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error al crear cobro", err);
    return json(500, { error: "error interno" });
  }
};
