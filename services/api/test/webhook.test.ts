import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import type { APIGatewayProxyEventV2 } from "aws-lambda";

const secretB64 = "whsec_" + Buffer.from("secreto-webhook-de-prueba").toString("base64");

vi.mock("../src/lib/ssm", () => ({
  getSsmParameter: vi.fn(async () => secretB64),
}));

vi.mock("../src/lib/dynamo", () => {
  class ConditionalCheckFailedException extends Error {
    name = "ConditionalCheckFailedException";
  }
  const db = new Map<string, Record<string, unknown>>();
  const webhookIds = new Set<string>();

  return {
    __db: db,
    __webhookIds: webhookIds,
    isConditionalCheckFailed: (err: unknown) => err instanceof Error && (err as any).name === "ConditionalCheckFailedException",
    putItem: vi.fn(async ({ Item }: any) => {
      if (webhookIds.has(Item.PK)) throw new ConditionalCheckFailedException();
      webhookIds.add(Item.PK);
      return {};
    }),
    getItem: vi.fn(async ({ PK, SK }: any) => ({ Item: db.get(`${PK}#${SK}`) })),
    updateItem: vi.fn(async ({ Key, ExpressionAttributeValues }: any) => {
      const k = `${Key.PK}#${Key.SK}`;
      const item = db.get(k);
      if (Key.PK.startsWith("MERCHANT#")) {
        if (!item || item.status !== "PENDING") throw new ConditionalCheckFailedException();
        const updated = { ...item, status: "PAID" };
        db.set(k, updated);
        return { Attributes: updated };
      }
      if (Key.PK.startsWith("PLATE#")) {
        if (!item || (item as any).activeChargeId !== ExpressionAttributeValues[":chargeId"]) {
          throw new ConditionalCheckFailedException();
        }
        const updated = { ...item };
        delete (updated as any).activeChargeId;
        db.set(k, updated);
        return { Attributes: updated };
      }
      throw new Error("update inesperado en el mock");
    }),
  };
});

const { handler } = await import("../src/handlers/webhook");
const dynamoMock = (await import("../src/lib/dynamo")) as any;

function sign(id: string, timestamp: string, body: string) {
  const key = Buffer.from(secretB64.slice("whsec_".length), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return `v1,${sig}`;
}

function makeEvent(body: string, headers: Record<string, string>): APIGatewayProxyEventV2 {
  return { body, headers, isBase64Encoded: false } as unknown as APIGatewayProxyEventV2;
}

beforeEach(() => {
  dynamoMock.__db.clear();
  dynamoMock.__webhookIds.clear();
  dynamoMock.__db.set("PEYREF#idc_123#REF", { merchantId: "m_1", chargeSk: "CHARGE#2026-01-01T00:00:00.000Z#chg_1" });
  dynamoMock.__db.set("MERCHANT#m_1#CHARGE#2026-01-01T00:00:00.000Z#chg_1", {
    status: "PENDING",
    plateSlug: "caja-1",
    chargeId: "chg_1",
  });
  dynamoMock.__db.set("PLATE#caja-1#PLATE", { activeChargeId: "chg_1" });
});

describe("webhook pey handler", () => {
  it("marca el cobro como PAID y limpia activeChargeId con una firma válida", async () => {
    const body = JSON.stringify({ codiQrId: "idc_123", transactionId: "txn_123", amount: 0.01 });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign("evt_1", timestamp, body);

    const res: any = await handler(
      makeEvent(body, { "webhook-id": "evt_1", "webhook-timestamp": timestamp, "webhook-signature": signature }),
      {} as any,
      () => undefined
    );

    expect(res.statusCode).toBe(200);
    expect(dynamoMock.__db.get("MERCHANT#m_1#CHARGE#2026-01-01T00:00:00.000Z#chg_1").status).toBe("PAID");
    expect(dynamoMock.__db.get("PLATE#caja-1#PLATE").activeChargeId).toBeUndefined();
  });

  it("rechaza con 401 cuando la firma es inválida", async () => {
    const body = JSON.stringify({ codiQrId: "idc_123", transactionId: "txn_123", amount: 0.01 });
    const timestamp = String(Math.floor(Date.now() / 1000));

    const res: any = await handler(
      makeEvent(body, { "webhook-id": "evt_2", "webhook-timestamp": timestamp, "webhook-signature": "v1,aW52YWxpZGE=" }),
      {} as any,
      () => undefined
    );

    expect(res.statusCode).toBe(401);
    expect(dynamoMock.__db.get("MERCHANT#m_1#CHARGE#2026-01-01T00:00:00.000Z#chg_1").status).toBe("PENDING");
  });

  it("rechaza con 401 cuando el timestamp es viejo", async () => {
    const body = JSON.stringify({ codiQrId: "idc_123", transactionId: "txn_123", amount: 0.01 });
    const oldTimestamp = String(Math.floor(Date.now() / 1000) - 10 * 60);
    const signature = sign("evt_3", oldTimestamp, body);

    const res: any = await handler(
      makeEvent(body, { "webhook-id": "evt_3", "webhook-timestamp": oldTimestamp, "webhook-signature": signature }),
      {} as any,
      () => undefined
    );

    expect(res.statusCode).toBe(401);
  });

  it("no reprocesa un evento duplicado (mismo webhook-id)", async () => {
    const body = JSON.stringify({ codiQrId: "idc_123", transactionId: "txn_123", amount: 0.01 });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign("evt_4", timestamp, body);
    const event = makeEvent(body, { "webhook-id": "evt_4", "webhook-timestamp": timestamp, "webhook-signature": signature });

    const first: any = await handler(event, {} as any, () => undefined);
    expect(first.statusCode).toBe(200);

    // Se "repaga" el cobro a mano para distinguir reprocesamiento de no-op.
    dynamoMock.__db.set("MERCHANT#m_1#CHARGE#2026-01-01T00:00:00.000Z#chg_1", {
      status: "PENDING",
      plateSlug: "caja-1",
      chargeId: "chg_1",
    });

    const second: any = await handler(event, {} as any, () => undefined);
    expect(second.statusCode).toBe(200);
    expect(JSON.parse(second.body).duplicate).toBe(true);
    // Como no se reprocesó, el estado sigue PENDING (lo pusimos a mano arriba).
    expect(dynamoMock.__db.get("MERCHANT#m_1#CHARGE#2026-01-01T00:00:00.000Z#chg_1").status).toBe("PENDING");
  });
});
