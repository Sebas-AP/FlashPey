import { describe, it, expect } from "vitest";
import { centsToPesos, pesosToCents } from "../src/lib/money";

describe("centsToPesos", () => {
  it("convierte centavos enteros a pesos decimales", () => {
    expect(centsToPesos(1)).toBe(0.01);
    expect(centsToPesos(150)).toBe(1.5);
    expect(centsToPesos(100000)).toBe(1000);
  });

  it("rechaza valores no enteros o negativos", () => {
    expect(() => centsToPesos(1.5)).toThrow();
    expect(() => centsToPesos(-1)).toThrow();
  });
});

describe("pesosToCents", () => {
  it("convierte pesos decimales a centavos enteros", () => {
    expect(pesosToCents(0.01)).toBe(1);
    expect(pesosToCents(1.5)).toBe(150);
    expect(pesosToCents(1000)).toBe(100000);
  });

  it("redondea errores de flotante (ej. 19.99)", () => {
    expect(pesosToCents(19.99)).toBe(1999);
  });

  it("rechaza negativos", () => {
    expect(() => pesosToCents(-0.01)).toThrow();
  });
});
