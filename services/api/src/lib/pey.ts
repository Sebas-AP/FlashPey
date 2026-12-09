import { getSsmParameter } from "./ssm";

const BASE_URL = process.env.PEY_BASE_URL ?? "https://api.pey.mx";

export class PeyApiError extends Error {
  constructor(public status: number, public body: unknown) {
    super(`pey API error ${status}: ${JSON.stringify(body)}`);
  }
}

async function getApiKey(): Promise<string> {
  return getSsmParameter(process.env.PEY_API_KEY_PARAM!);
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const apiKey = await getApiKey();
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => undefined);
  if (!res.ok) {
    // Se registra en CloudWatch por el caller (sin incluir la API key).
    throw new PeyApiError(res.status, json);
  }
  return json as T;
}

export interface CreateCodiQrInput {
  amount: number; // pesos decimales
  expiration: number; // 0 = no expira; si no, mínimo 360s
  concept?: string;
  numRef?: string; // 1-7 dígitos
  generateImage?: boolean; // si no es true, qrImage regresa null
  metadata?: Record<string, unknown>;
}
export interface CreateCodiQrOutput {
  id: string; // IDC
  qrString: string;
  qrImage: string | null;
}
export function createCodiQr(input: CreateCodiQrInput) {
  return request<CreateCodiQrOutput>("POST", "/codi/qr", input);
}

export interface CreateCodiPushInput {
  phoneNumber: string; // 10 dígitos sin +52
  amount: number; // pesos decimales, > 0 y <= 1,000,000
  expiration: number; // mínimo 360
  concept?: string;
  metadata?: Record<string, unknown>;
}
export interface CreateCodiPushOutput {
  transactionId: string;
  codiId: string;
}
export function createCodiPush(input: CreateCodiPushInput) {
  return request<CreateCodiPushOutput>("POST", "/codi/pn", input);
}

export interface CreatePaymentLinkInput {
  amount: number; // pesos decimales
  successUrl: string; // HTTPS
  backUrl: string; // HTTPS
  clientReferenceId?: string; // la spec de pey no tiene "concept" en este endpoint
  metadata?: Record<string, unknown>;
}
export interface CreatePaymentLinkOutput {
  id: string;
  url: string;
}
export function createPaymentLink(input: CreatePaymentLinkInput) {
  return request<CreatePaymentLinkOutput>("POST", "/payment-link/create", input);
}

export interface PeyTransaction {
  id: string;
  status: "PENDING" | "PAID";
  amount: number;
  [key: string]: unknown;
}
export function getTransaction(id: string) {
  return request<PeyTransaction>("GET", `/transaction/${encodeURIComponent(id)}`);
}

// Devuelve las transacciones asociadas a un QR CoDi (puede recibir varios pagos/intentos).
export function getTransactionByCodiQr(idc: string) {
  return request<{ items: PeyTransaction[]; nextToken?: string }>("GET", `/transaction/codi/qr/${encodeURIComponent(idc)}`);
}
