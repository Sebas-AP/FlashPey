import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { bearerToken, verifyMerchantToken, InvalidTokenError } from "./auth";
import { HttpError } from "./http";

export async function requireMerchant(event: APIGatewayProxyEventV2): Promise<string> {
  const header = event.headers.authorization ?? event.headers.Authorization;
  const token = bearerToken(header);
  if (!token) throw new HttpError(401, "falta token de autorización");
  try {
    const { merchantId } = await verifyMerchantToken(token);
    return merchantId;
  } catch (err) {
    if (err instanceof InvalidTokenError) throw new HttpError(401, err.message);
    throw err;
  }
}
