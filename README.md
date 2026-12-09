# Flash Pay

Cobro sin terminal para negocios pequeños: una placa con QR + NFC, el cliente paga con CoDi o tarjeta,
y el webhook de pey marca el cobro como pagado solo. Ver `CLAUDE.md` y `PLAN.md` para el contexto
completo del hackatón.

## Arquitectura

```
Cliente (celular)                 Negocio (celular/tablet)
   │  escanea QR o acerca NFC         │  PIN de 4 dígitos
   ▼                                  ▼
/p/:slug  ───────────────┐      /app/cobrar, /app/ventas
                          │            │
                          ▼            ▼
                 CloudFront + S3 (web/dist, PWA Vite+React)
                          │
                          ▼
                 API Gateway HTTP API
                          │
        ┌─────────────────┼──────────────────┐
        ▼                 ▼                  ▼
  Lambdas (Node 24, TS)  Lambdas auth    Lambda webhook
  plate/charges/codi      merchant         /webhooks/pey
        │                                     ▲
        ▼                                     │ firmado (Standard Webhooks)
   DynamoDB "FlashPay"  ◄──────────────────────┘
   (tabla única, PAY_PER_REQUEST)
        │
        ▼
   SSM Parameter Store (API key y webhook secret de pey, SecureString)
```

## Estructura

```
infra/            CDK v2 TS: infra/bin/flashpay.ts, infra/lib/flashpay-stack.ts
services/api/      Lambdas (src/handlers/*.ts) + libs (src/lib/*) + tests (Vitest)
web/               PWA React + Vite + TS (rutas /p/:slug y /app/*)
scripts/           seed-demo.ts, send-test-webhook.ts
```

## Primer despliegue

1. **Instalar dependencias** (una sola vez, en la raíz): `npm install`.
2. **Construir el frontend** antes de sintetizar/desplegar (CDK empaqueta `web/dist`):
   ```
   npm run build -w web
   ```
3. **Crear los parámetros SSM a mano** (nunca en el código ni en git):
   ```
   aws ssm put-parameter --name /flashpay/pey/apiKey --type SecureString --value "sk_live_..."
   aws ssm put-parameter --name /flashpay/merchant/authSecret --type SecureString --value "$(openssl rand -base64 32)"
   # el webhook secret se obtiene del portal de pey DESPUÉS de crear el webhook (paso 5)
   ```
4. **Desplegar** (pide confirmación antes de correr esto en una sesión real):
   ```
   cd infra && npx cdk deploy
   ```
   Imprime `ApiUrl` y `CloudFrontUrl` en los Outputs.
5. **Configurar el webhook en el portal de pey** con `<ApiUrl>/webhooks/pey`, copiar el secreto que
   entrega pey y guardarlo:
   ```
   aws ssm put-parameter --name /flashpay/pey/webhookSecret --type SecureString --value "whsec_..."
   ```
6. **Sembrar el negocio demo** (ver abajo) y, si se cambió `VITE_API_URL`, reconstruir y redesplegar
   el frontend (`npm run build -w web && cd infra && npx cdk deploy`).

La API key de pey usada en desarrollo está hoy en `apis.txt` (fuera de git, en `.gitignore`); bórralo
una vez que el valor esté en SSM.

## Negocio demo

```
TABLE_NAME=FlashPay npm run seed-demo -w scripts
```

Crea "Tacos Don Pepe" (`merchantId=demo`), su placa `/p/demo` y 5 ventas de ejemplo marcadas `demo: true`
para que `/app/ventas` no se vea vacío. PIN de acceso: **1234** (cambiar `PIN=` en el comando si se
necesita otro). El jurado entra a `/app`, negocio `demo`, PIN `1234`.

## Probar el webhook sin esperar un pago real

```
WEBHOOK_URL=<ApiUrl>/webhooks/pey WEBHOOK_SECRET=<el de SSM> PEY_IDC=<idc de un cobro PENDING real> \
  npm run send-test-webhook -w scripts
```

## Placa física y NFC (pendiente de probar con hardware real)

El código ya está listo para esto; falta únicamente el paso manual con el sticker físico:

1. Genera el QR de `https://<CloudFrontUrl>/p/<slug>` (cualquier generador de QR).
2. Con la app **NFC Tools** (Android/iPhone), escribe esa misma URL como registro NDEF en el sticker
   NTAG213/215.
3. Acerca el teléfono al sticker: debe abrir `/p/<slug>` igual que el QR.

No se pudo validar en esta sesión porque requiere el sticker físico y un teléfono con NFC — probarlo
en cuanto se tenga el hardware, antes de grabar el video.

## Verificación contra la spec real de pey

Se descargó `docs.pey.mx/openapi.json` y las páginas de webhooks; el código ya refleja estas
diferencias contra lo asumido en `CLAUDE.md`:

- `POST /codi/qr` solo regresa `qrImage` si se manda `generateImage: true` (ya se manda).
- `POST /payment-link/create` **no tiene** campo `concept`; en su lugar se manda `clientReferenceId`.
- `GET /transaction/codi/qr/{idc}` regresa `{ items: [...], nextToken }` (lista paginada, no un
  objeto único) — puede haber varios intentos de pago sobre el mismo QR.
- **Los payloads de webhook son planos**, sin envoltura `{ type, data }`: el tipo de evento se
  infiere del campo presente (`codiQrId` → QR pagado, `paymentLinkId` + `status` → link de pago,
  `transactionId` solo → push de CoDi pagado). El link de pago usa `status` en mayúsculas
  (`PROCESSING` | `PARTIAL` | `PAID`); solo `PAID` cuenta como pagado.
- El formato de la firma (`webhook-id`/`webhook-timestamp`/`webhook-signature`, HMAC sobre
  `{id}.{timestamp}.{body}`, secreto base64 sin `whsec_`) **no está documentado por pey**: viene del
  estándar Standard Webhooks que ya especifica `CLAUDE.md`, y así quedó implementado.

## Robustez implementada (Fase 4)

- Expiración automática: un cobro `PENDING` se marca `EXPIRED` la próxima vez que se lee (polling del
  cliente, del negocio, o al intentar crear uno nuevo en la misma placa).
- `POST /merchant/charges/{id}/reconcile`: respaldo si el webhook no llega, consulta `GET /transaction/codi/qr/{idc}`.
- Alarma de CloudWatch sobre errores del Lambda del webhook.

## Comandos

```
npm test -w services/api        # Vitest: firma de webhook, idempotencia, montos, estados
npm run build -w services/api   # typecheck
npm run build -w web            # typecheck + build de producción
cd infra && npx cdk synth       # valida la infraestructura sin desplegar
cd infra && npx cdk deploy      # despliega (pide confirmación)
```

## Recortes si el tiempo no alcanza

Ver `PLAN.md` → "Si el tiempo no alcanza". Nunca recortar: cobro CoDi + webhook + cambio de estado
automático visible en pantalla.
