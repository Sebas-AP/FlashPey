/**
 * Internamente todo monto se maneja en centavos enteros (MXN).
 * Solo se convierte a pesos decimales al llamar a la API de pey.
 */

export function centsToPesos(cents: number): number {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error(`monto inválido en centavos: ${cents}`);
  }
  return Math.round(cents) / 100;
}

export function pesosToCents(pesos: number): number {
  if (typeof pesos !== "number" || !Number.isFinite(pesos) || pesos < 0) {
    throw new Error(`monto inválido en pesos: ${pesos}`);
  }
  return Math.round(pesos * 100);
}
