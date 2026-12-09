import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { json, parseJsonBody, HttpError } from "../lib/http";
import { getItem } from "../lib/dynamo";
import { merchantPk, profileSk } from "../lib/keys";
import { verifyPin, signMerchantToken } from "../lib/auth";

interface LoginInput {
  merchantId?: string;
  pin?: string;
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const { merchantId, pin } = parseJsonBody<LoginInput>(event);
    if (typeof merchantId !== "string" || !merchantId) throw new HttpError(400, "merchantId requerido");
    if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) throw new HttpError(400, "pin debe ser de 4 dígitos");

    const res = await getItem({ PK: merchantPk(merchantId), SK: profileSk() });
    const profile = res.Item as { pinHash?: string; name?: string; plates?: Array<{ slug: string; name: string }> } | undefined;
    if (!profile?.pinHash || !verifyPin(pin, profile.pinHash)) {
      throw new HttpError(401, "PIN incorrecto");
    }

    const token = await signMerchantToken(merchantId);
    return json(200, { token, merchantId, name: profile.name ?? merchantId, plates: profile.plates ?? [] });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error("error en login de negocio", err);
    return json(500, { error: "error interno" });
  }
};
