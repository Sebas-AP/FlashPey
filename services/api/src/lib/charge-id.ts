/** Id opaco de cobro expuesto en la URL de status: empaqueta PK/SK de la tabla única. */
export function encodeChargeId(merchantId: string, sk: string): string {
  return Buffer.from(JSON.stringify({ m: merchantId, sk })).toString("base64url");
}

export function decodeChargeId(id: string): { merchantId: string; sk: string } {
  try {
    const { m, sk } = JSON.parse(Buffer.from(id, "base64url").toString("utf8"));
    if (!m || !sk) throw new Error("formato inválido");
    return { merchantId: m, sk };
  } catch {
    throw new Error("id de cobro inválido");
  }
}
