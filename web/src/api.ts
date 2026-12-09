const API_URL = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, body.error ?? `error ${res.status}`);
  }
  return body as T;
}

export interface PlateCharge {
  id: string;
  amountCents: number;
  concept: string | null;
  status: string;
}
export interface PlateResponse {
  merchantName: string;
  plateName: string;
  charge: PlateCharge | null;
}
export const getPlate = (slug: string) => request<PlateResponse>(`/p/${slug}`);

export interface ChargeStatus {
  id: string;
  status: string;
  amountCents: number;
  concept: string | null;
  paidAt: string | null;
}
export const getChargeStatus = (id: string) => request<ChargeStatus>(`/charges/${id}/status`);

export const createCodiPush = (slug: string, phoneNumber: string) =>
  request<{ transactionId: string; codiId: string }>(`/p/${slug}/codi-push`, {
    method: "POST",
    body: JSON.stringify({ phoneNumber }),
  });

export const createPaymentLink = (slug: string) =>
  request<{ url: string }>(`/p/${slug}/payment-link`, { method: "POST" });

export interface LoginResponse {
  token: string;
  merchantId: string;
  name: string;
  plates: Array<{ slug: string; name: string }>;
}
export const login = (merchantId: string, pin: string) =>
  request<LoginResponse>("/merchant/auth/login", { method: "POST", body: JSON.stringify({ merchantId, pin }) });

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export const createCharge = (token: string, plateSlug: string, amountCents: number, concept?: string) =>
  request<{ id: string; chargeId: string; qrString: string; qrImage: string | null; status: string; expiresInSeconds: number }>("/merchant/charges", {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ plateSlug, amountCents, concept }),
  });

export const cancelCharge = (token: string, id: string) =>
  request<{ status: string }>(`/merchant/charges/${id}/cancel`, { method: "POST", headers: authHeaders(token) });

export const reconcileCharge = (token: string, id: string) =>
  request<{ status: string; reconciled: boolean }>(`/merchant/charges/${id}/reconcile`, {
    method: "POST",
    headers: authHeaders(token),
  });

export interface ChargeListItem {
  id: string;
  chargeId: string;
  amountCents: number;
  concept: string | null;
  status: string;
  method: string | null;
  createdAt: string;
  paidAt: string | null;
}
export const listCharges = (token: string, date: string) =>
  request<{ date: string; charges: ChargeListItem[]; totals: { totalCents: number; count: number; averageCents: number } }>(
    `/merchant/charges?date=${date}`,
    { headers: authHeaders(token) }
  );
