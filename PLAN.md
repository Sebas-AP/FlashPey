# Flash Pay — plan de desarrollo con Claude Code

Hoy: miércoles 9 de diciembre de 2026. Entrega: martes 15 de diciembre, 23:59 (CDMX).
Coloca `CLAUDE.md` en la raíz del repo antes de empezar. Cada fase trae el prompt sugerido para
Claude Code y un criterio de "terminado". No avances de fase sin cumplirlo.

---

## Fase 0 — Bloqueantes externos (HOY, manual, sin código)

Estas tareas dependen de terceros y pueden tardar; hazlas antes que todo.

1. Crear cuenta en el portal de pey, generar la **API key** y vincular la cuenta que recibirá pagos.
2. **Registrar la CLABE hoy mismo.** La activación CoDi de una cuenta puede tardar hasta 5 días hábiles,
   lo que caería después de la entrega. Si no se activa a tiempo, usa la CLABE de prueba de pey
   (los pagos a ella no son reembolsables, así que solo montos de $0.01).
3. Confirmar que tu app bancaria (y la de un compañero) tiene **CoDi habilitado**, para poder recibir
   el push en la demo.
4. Probar a mano con `curl` un `POST /codi/qr` de $0.01 y pagarlo. Guarda la respuesta como ejemplo.
5. Comprar 2–3 **stickers NFC NTAG213/215** y pensar el soporte físico de la placa (impresa en
   cartulina/acrílico basta para el video).

**Terminado:** un pago de $0.01 cobrado con éxito usando tu API key.

---

## Fase 1 — Esqueleto e infraestructura (9–10 dic)

**Prompt para Claude Code:**
> Lee CLAUDE.md. Crea un monorepo con npm workspaces: `infra/` (CDK v2 TS), `services/api/`
> (Lambdas TS) y `web/` (Vite + React + TS). En CDK define: tabla DynamoDB única `FlashPay` con TTL
> en `expiresAt`, una HTTP API con CORS, parámetros SSM `/flashpay/pey/apiKey` y
> `/flashpay/pey/webhookSecret` (solo referenciados, no creados con valor), bucket S3 + CloudFront
> para `web/dist`. Agrega un handler `GET /health`. Imprime en Outputs la URL de la API y la de
> CloudFront. No despliegues todavía; muéstrame el `cdk synth`.

Luego: crear los parámetros SSM a mano (`aws ssm put-parameter --type SecureString ...`) y desplegar.

**Terminado:** `GET /health` responde 200 en la URL desplegada y CloudFront sirve la página de Vite.

---

## Fase 2 — Cobro de principio a fin por API (10–11 dic) ← lo que pide el jurado

**Prompt 2a (cliente de pey):**
> Descarga https://docs.pey.mx/openapi.json y genera en `services/api/src/lib/pey.ts` un cliente
> tipado mínimo para `POST /codi/qr`, `POST /codi/pn`, `POST /payment-link/create`,
> `GET /transaction/{id}` y `GET /transaction/codi/qr/{idc}`. Lee la API key de SSM con caché en
> memoria. Si la spec difiere de CLAUDE.md, sigue la spec y avísame qué cambió.

**Prompt 2b (webhook):**
> Implementa `POST /webhooks/pey` siguiendo CLAUDE.md: verificación Standard Webhooks sobre el body
> crudo, tolerancia de 5 min, idempotencia con `WEBHOOK#<id>`, resolución del cobro vía
> `PEYREF#<id>`, transición `PENDING → PAID` con escritura condicional, y limpieza de
> `activeChargeId` en la placa. Escribe tests en Vitest para firma válida, firma inválida,
> timestamp viejo y evento duplicado. Crea `scripts/send-test-webhook.ts` que firme un evento falso.

**Prompt 2c (crear cobro):**
> Implementa `POST /merchant/charges` `{ plateSlug, amountCents, concept }`: crea el cobro PENDING,
> llama a `POST /codi/qr` con el monto y `expiration` 600, guarda `PEYREF#<idc>`, y marca la placa
> con `activeChargeId` (falla con 409 si ya hay uno activo no expirado). Devuelve `qrString` y el id.
> Agrega `GET /charges/{id}/status` para polling.

Configura en el portal de pey la URL del webhook desplegado y guarda el secreto en SSM.

**Terminado:** con `curl` creas un cobro de $0.01, lo pagas escaneando el QR desde tu app bancaria
y `GET /charges/{id}/status` pasa a `PAID` solo, por el webhook. **Graba este momento en pantalla como
respaldo del video.**

---

## Fase 3 — Página del cliente y app del negocio (11–13 dic)

**Prompt 3a (página pública de la placa):**
> En `web/` crea la ruta `/p/:slug`. Llama a `GET /p/{slug}` (nuevo endpoint público que devuelve
> nombre del negocio y el cobro activo: monto, concepto, estado). Si no hay cobro activo, muestra
> "Esperando a que el negocio capture el monto" y haz polling cada 2 s. Si hay cobro, muestra el monto
> grande y dos botones: "Pagar con CoDi" (pide 10 dígitos y llama a `POST /p/{slug}/codi-push`, que
> usa `POST /codi/pn`) y "Pagar con tarjeta" (llama a `POST /p/{slug}/payment-link` y redirige a
> `url`). Al detectar `PAID`, pantalla de éxito con folio, hora y monto (comprobante digital).
> Diseño mobile-first, una sola columna, botones grandes.

**Prompt 3b (app del negocio, PWA):**
> Crea `/app/cobrar`: teclado numérico grande para capturar el monto, concepto opcional y botón
> "Cobrar". Al crear el cobro, muestra el QR CoDi en pantalla (por si el cliente prefiere escanear con
> su app bancaria) y un estado "Esperando pago…" con polling. Al pasar a PAID: pantalla verde a pantalla
> completa, vibración y sonido. Botón "Cancelar cobro". Acceso con un PIN de 4 dígitos por negocio
> (hash en DynamoDB, token firmado en el header); nada de Cognito.

**Prompt 3c (ventas):**
> Crea `/app/ventas`: lista de cobros del día con estado, método y hora; totales de hoy (cobrado,
> número de ventas, ticket promedio) y un "corte de caja" exportable a CSV. Endpoint
> `GET /merchant/charges?date=YYYY-MM-DD` con Query sobre `MERCHANT#<id>` y prefijo `CHARGE#<fecha>`.

**Terminado:** desde dos teléfonos (negocio y cliente) completas el flujo placa → monto → push CoDi →
pantalla verde en el negocio, sin tocar `curl`.

---

## Fase 4 — Placa física, robustez y demo (13–14 dic)

1. **Placa:** generar el QR de `https://<cloudfront>/p/<slug>` y escribir la misma URL en el sticker NFC
   (app "NFC Tools"). Probar en Android y iPhone.
2. **Prompt de robustez:**
   > Agrega: expiración automática de cobros PENDING (marcar EXPIRED al consultarlos después de su
   > expiración), endpoint `POST /merchant/charges/{id}/reconcile` que consulta pey y corrige el estado
   > si el webhook no llegó, manejo de errores de pey con mensajes claros en la UI, y alarmas básicas de
   > CloudWatch para errores en la Lambda del webhook.
3. **Datos de demo:** `scripts/seed-demo.ts` crea el negocio "Tacos Don Pepe", su placa y ventas
   históricas (marcadas como demo) para que el dashboard no se vea vacío. Publica en el README el PIN
   de la cuenta demo para el jurado.
4. **Modo jurado:** el jurado probablemente no pagará. Asegura que puede abrir `/p/demo` y `/app`
   con el PIN y ver todo; el pago real queda demostrado en el video.

**Terminado:** demo pública estable, README con URL, PIN de demo y diagrama de arquitectura.

---

## Fase 5 — Video y entrega (14–15 dic)

Guion de máximo 3 minutos:
- 0:00–0:25 Problema: el negocio recibe transferencias y revisa capturas de pantalla o la app del banco
  para confirmar; hay comprobantes falsos y filas.
- 0:25–1:45 Demo continua: el negocio captura $0.01 (o un monto simbólico) → el cliente acerca su
  teléfono a la placa → elige CoDi → llega el push → paga → **la app del negocio se pone verde sola**.
- 1:45–2:20 Dashboard de ventas y corte de caja.
- 2:20–2:50 Arquitectura (CDK, Lambda, API Gateway, DynamoDB, webhook firmado de pey).
- 2:50–3:00 Cierre e impacto.

Entrega antes del 15 a las 20:00 para tener margen; no a las 23:50.

---

## Si el tiempo no alcanza (recortes en orden)
1. Quitar el link de pago con tarjeta (CoDi es lo que evalúan).
2. Quitar exportar CSV.
3. Quitar el PIN y dejar un solo negocio demo.
4. **Nunca recortar:** cobro CoDi + webhook + cambio de estado automático visible en pantalla.

## Extras si sobra tiempo
- Varias placas por negocio ("Mesa 3", "Caja 2") con reporte por placa.
- Propina sugerida en la página del cliente.
- Catálogo de productos frecuentes para cobrar con un toque.
- Notificación de venta por WhatsApp o correo al dueño.
