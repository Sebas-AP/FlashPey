#!/usr/bin/env tsx
/**
 * Crea el negocio demo "Tacos Don Pepe", su placa y ventas históricas de
 * ejemplo (marcadas demo: true) para que el jurado vea el dashboard lleno.
 * Requiere credenciales de AWS ya configuradas (aws configure / variables de
 * entorno) apuntando a la tabla ya desplegada.
 *
 * Uso: TABLE_NAME=FlashPay npm run seed-demo -w scripts
 */
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.TABLE_NAME ?? "FlashPay";
const MERCHANT_ID = process.env.MERCHANT_ID ?? "demo";
const MERCHANT_NAME = process.env.MERCHANT_NAME ?? "Tacos Don Pepe";
const PLATE_SLUG = process.env.PLATE_SLUG ?? "demo";
const PIN = process.env.PIN ?? "1234";

// Duplicado intencional de hashPin (services/api/src/lib/auth.ts): este script
// vive en un workspace separado y no vale la pena acoplarlo al build de la API
// por una función de 4 líneas.
function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

const client = new DynamoDBClient({});
const doc = DynamoDBDocumentClient.from(client);

async function main() {
  await doc.send(
    new PutCommand({
      TableName: TABLE_NAME,
      Item: {
        PK: `MERCHANT#${MERCHANT_ID}`,
        SK: "PROFILE",
        name: MERCHANT_NAME,
        pinHash: hashPin(PIN),
        plates: [{ slug: PLATE_SLUG, name: "Caja 1" }],
      },
    })
  );

  await doc.send(
    new PutCommand({
      TableName: TABLE_NAME,
      Item: { PK: `PLATE#${PLATE_SLUG}`, SK: "PLATE", merchantId: MERCHANT_ID, name: "Caja 1" },
    })
  );

  const today = new Date();
  const demoSales = [
    { amountCents: 4500, concept: "3 tacos de bistec" },
    { amountCents: 2200, concept: "2 tacos de pastor" },
    { amountCents: 8900, concept: "Orden familiar" },
    { amountCents: 1500, concept: "Agua de horchata" },
    { amountCents: 6000, concept: "4 tacos + refresco" },
  ];

  for (let i = 0; i < demoSales.length; i++) {
    const createdAt = new Date(today);
    createdAt.setHours(9 + i, 0, 0, 0);
    const chargeId = randomUUID();
    const isoTs = createdAt.toISOString();
    await doc.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          PK: `MERCHANT#${MERCHANT_ID}`,
          SK: `CHARGE#${isoTs}#${chargeId}`,
          chargeId,
          plateSlug: PLATE_SLUG,
          amountCents: demoSales[i].amountCents,
          concept: demoSales[i].concept,
          status: "PAID",
          method: "codi_qr",
          createdAt: isoTs,
          paidAt: isoTs,
          demo: true,
        },
      })
    );
  }

  console.log("Negocio demo listo:");
  console.log(`  merchantId: ${MERCHANT_ID}`);
  console.log(`  PIN: ${PIN}`);
  console.log(`  placa: /p/${PLATE_SLUG}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
