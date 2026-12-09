export type ChargeStatus = "PENDING" | "PAID" | "EXPIRED" | "CANCELLED";

const ALLOWED_TRANSITIONS: Record<ChargeStatus, ChargeStatus[]> = {
  PENDING: ["PAID", "EXPIRED", "CANCELLED"],
  PAID: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function canTransition(from: ChargeStatus, to: ChargeStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function isExpired(expiresAtEpochSeconds: number, nowEpochSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  return expiresAtEpochSeconds > 0 && nowEpochSeconds >= expiresAtEpochSeconds;
}
