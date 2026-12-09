# Flash Pay — contexto para Claude Code

## Qué es
Flash Pay permite a negocios pequeños cobrar sin terminal: el negocio tiene una placa de plástico con un
QR y un chip NFC. El cliente escanea o acerca su teléfono, ve el monto del cobro activo y paga con CoDi
(notificación push a su app bancaria) o con un link de pago (tarjeta). Cuando pey confirma el pago por
webhook, el cobro se marca como pagado solo, sin que nadie revise la app del banco ni un comprobante.

Proyecto para Hackatón México (pey). Entrega: **15 de diciembre de 2026, 23:59 hora de CDMX**:
demo que el jurado pueda abrir + video de máximo 3 minutos con el flujo completo.

## Stack (no cambiar sin preguntar)
- Infraestructura: **AWS CDK v2 en TypeScript** (un solo stack, `infra/`).
- API: **API Gateway HTTP API + Lambda (Node.js 20, TypeScript, esbuild vía `NodejsFunction`)**.
- Base de datos: **DynamoDB**, diseño de tabla única, `PAY_PER_REQUEST`, TTL en `expiresAt`.
- Frontend: **React + Vite + TypeScript** como PWA, servido desde S3 + CloudFront (mismo stack).
- Secretos: API key y secreto del webhook de pey en **SSM Parameter Store (SecureString)**, nunca en el código.
- Pagos: **API de pey** (`https://api.pey.mx`), CoDi QR, CoDi push y links de pago.

## Estructura del repo
```
infra/            CDK (bin/, lib/flashpay-stack.ts)
services/api/     handlers Lambda (src/handlers/*.ts), src/lib/ (pey client, dynamo, webhook verify)
web/              PWA React (rutas /p/:slug para clientes, /app/* para el negocio)
scripts/          utilidades (seed de demo, prueba de webhook firmado)
docs/             PLAN.md, notas de API
```

## Reglas de la API de pey (verificar contra la spec oficial)
Fuente principal: `https://docs.pey.mx` y `https://docs.pey.mx/openapi.json`. Si algo de aquí difiere
de la spec, **manda la spec**. Antes de escribir el cliente de pey, descarga/lee la spec y ajusta tipos.

- Auth: `Authorization: Bearer <API_KEY>`. No hay sandbox: se prueba en producción con $0.01 MXN.
- `POST /codi/qr` → `{ id (IDC), qrString, qrImage }`. `amount` en pesos decimales; `expiration` 0 = no
  expira, si no, mínimo 360 s. Acepta `concept`, `numRef` (1–7 dígitos), `metadata`.
- `POST /codi/pn` (push) → `{ transactionId, codiId }`. `phoneNumber` de 10 dígitos sin +52,
  `amount` > 0 y ≤ 1,000,000, `expiration` mínimo 360.
- `POST /payment-link/create` → `{ id, url }`; `successUrl` y `backUrl` deben ser HTTPS.
- Consultas: `GET /transaction/{id}`, `GET /transaction/codi/qr/{idc}`, `GET /payment-link/{id}`.
- Webhooks (uno por API key): eventos `codi.qr.payment_received`, `codi.pn.payment_received`,
  `payment_link.status_updated`. Firmados con **Standard Webhooks**: headers `webhook-id`,
  `webhook-timestamp`, `webhook-signature` (`v1,<base64>`); HMAC-SHA256 sobre
  `{id}.{timestamp}.{rawBody}` con el secreto decodificado de base64 sin el prefijo `whsec_`;
  tolerancia de 5 minutos.

## Reglas de implementación
- **El webhook es la única fuente de verdad** para marcar un cobro como `PAID`. El frontend nunca marca
  pagos. Como respaldo, un endpoint de reconciliación puede consultar `GET /transaction/...`.
- Verificar la firma sobre el **body crudo** (ojo con `isBase64Encoded` en API Gateway) con
  comparación de tiempo constante. Rechazar con 401 si falla.
- **Idempotencia**: guardar `webhook-id` en DynamoDB con escritura condicional; si ya existe, responder
  200 sin reprocesar. Responder 2xx rápido.
- Montos: manejar en **centavos enteros** internamente; convertir a pesos decimales solo al llamar a pey.
- Toda respuesta de error de pey se registra en CloudWatch con el cuerpo, sin la API key.
- Un negocio tiene **a lo más un cobro activo** por placa a la vez (escritura condicional).
- Código y comentarios en español está bien; nombres de variables en inglés.
- Tests con Vitest para: verificación de firma, conversión de montos, transición de estados del cobro.

## Modelo de datos (tabla única `FlashPay`)
| PK | SK | Uso |
|---|---|---|
| `MERCHANT#<id>` | `PROFILE` | nombre, giro, CLABE/bankAccountId, PIN hash |
| `MERCHANT#<id>` | `CHARGE#<isoTs>#<chargeId>` | monto, concepto, estado, método, ids de pey, paidAt |
| `PLATE#<slug>` | `PLATE` | merchantId, nombre de la placa (ej. "Caja 1"), activeChargeId |
| `PEYREF#<id pey>` | `REF` | chargeId + merchantId (para resolver el webhook) |
| `WEBHOOK#<webhook-id>` | `EVT` | idempotencia, TTL 7 días |

Estados del cobro: `PENDING → PAID`, `PENDING → EXPIRED`, `PENDING → CANCELLED`.

## Comandos
- `npm run build` / `npm test` en cada paquete.
- `npx cdk deploy` desde `infra/` (pedir confirmación antes de desplegar).
- `scripts/send-test-webhook.ts` firma y envía un evento de prueba al endpoint desplegado.

## No hacer
- No commitear `.env`, API keys ni el secreto del webhook.
- No agregar Cognito, WebSockets ni microservicios extra salvo que se pida: el plazo es corto.
- No hacer pagos de prueba mayores a $1 MXN sin preguntar.
