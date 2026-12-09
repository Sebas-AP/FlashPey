import { describe, it, expect } from "vitest";
import { canTransition, isExpired } from "../src/lib/charge-state";

describe("canTransition", () => {
  it("permite PENDING -> PAID, EXPIRED, CANCELLED", () => {
    expect(canTransition("PENDING", "PAID")).toBe(true);
    expect(canTransition("PENDING", "EXPIRED")).toBe(true);
    expect(canTransition("PENDING", "CANCELLED")).toBe(true);
  });

  it("no permite salir de un estado final", () => {
    expect(canTransition("PAID", "PENDING")).toBe(false);
    expect(canTransition("PAID", "EXPIRED")).toBe(false);
    expect(canTransition("EXPIRED", "PAID")).toBe(false);
    expect(canTransition("CANCELLED", "PAID")).toBe(false);
  });
});

describe("isExpired", () => {
  it("false si expiresAt es 0 (no expira)", () => {
    expect(isExpired(0, 100)).toBe(false);
  });

  it("true cuando ya pasó la hora de expiración", () => {
    expect(isExpired(100, 150)).toBe(true);
    expect(isExpired(100, 100)).toBe(true);
  });

  it("false cuando aún no llega la hora de expiración", () => {
    expect(isExpired(200, 100)).toBe(false);
  });
});
