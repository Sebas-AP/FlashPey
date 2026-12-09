import type { APIGatewayProxyEventV2 } from "aws-lambda";

export function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function rawBody(event: APIGatewayProxyEventV2): string {
  if (!event.body) return "";
  return event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
}

export function parseJsonBody<T>(event: APIGatewayProxyEventV2): T {
  const raw = rawBody(event);
  return (raw ? JSON.parse(raw) : {}) as T;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
