import { describe, it, expect, vi } from "vitest";

vi.mock("../src/lib/ssm", () => ({
  getSsmParameter: vi.fn(async () => "secreto-de-firma-de-tokens"),
}));

const { hashPin, verifyPin, signMerchantToken, verifyMerchantToken, InvalidTokenError } = await import("../src/lib/auth");

describe("hashPin / verifyPin", () => {
  it("un PIN correcto verifica contra su hash", () => {
    const stored = hashPin("1234");
    expect(verifyPin("1234", stored)).toBe(true);
  });

  it("un PIN incorrecto no verifica", () => {
    const stored = hashPin("1234");
    expect(verifyPin("9999", stored)).toBe(false);
  });

  it("dos hashes del mismo PIN son distintos (salt aleatorio)", () => {
    expect(hashPin("1234")).not.toBe(hashPin("1234"));
  });
});

describe("signMerchantToken / verifyMerchantToken", () => {
  it("un token recién firmado verifica y devuelve el merchantId", async () => {
    const token = await signMerchantToken("m_1");
    const payload = await verifyMerchantToken(token);
    expect(payload.merchantId).toBe("m_1");
  });

  it("rechaza un token con firma alterada", async () => {
    const token = await signMerchantToken("m_1");
    const tampered = token.slice(0, -2) + "xx";
    await expect(verifyMerchantToken(tampered)).rejects.toThrow(InvalidTokenError);
  });

  it("rechaza un token expirado", async () => {
    const token = await signMerchantToken("m_1", -1);
    await expect(verifyMerchantToken(token)).rejects.toThrow(InvalidTokenError);
  });
});
