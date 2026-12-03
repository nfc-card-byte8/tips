# Tap-Tap Tips

Plataforma web de propinas digitales: el cliente toca una tarjeta NFC o escanea un QR, elige cantidad y paga. Sin app, sin efectivo.

## Arrancar

```bash
npm install
npm start          # http://localhost:3000  (modo demo, sin cargos reales)
```

Prueba la página de propinas de ejemplo en `/t/demo`.

## Funcionalidades

- **Bote del local en un toque**: la etiqueta NFC apunta a `/b/<local>` y el cliente elige 2, 3, 5 € u otra cantidad y paga con **Apple Pay / Google Pay** sin salir de la página (o con tarjeta).
- **Modelo de negocio**: cuota de alta única por local (150 €) + comisión por propina (2 % + 0,05 €), cobradas automáticamente con Stripe Connect. Panel de la plataforma en `/admin`.
- **Panel del local** `/panel/locales/<id>`: bote por repartir, totales de hoy / 7 días / mes, lista de propinas, historial de repartos, exportación a Excel (CSV), QR y grabación NFC.
- **Página personal** `/t/<enlace>` optimizada para móvil: importes rápidos (2/3/5 € u otra), valoración ★, mensaje y nombre.
- **El cliente puede cubrir la comisión** de pago para que llegue el 100 % de la propina.
- **QR descargable, tarjeta imprimible y grabación NFC** desde el navegador (Web NFC en Chrome Android).
- **Panel**: saldo, hoy / 7 días, valoración media, objetivo mensual, últimas propinas con mensajes.
- **Locales y bote común**: crea un local, el equipo se une con un código, los clientes eligen persona o bote en `/v/<local>`, el responsable reparte a partes iguales.
- **Retiradas** a IBAN (mínimo 5 €) con libro de movimientos contable.
- PWA instalable, modo oscuro, protección CSRF, contraseñas con scrypt.

## Configuración (variables de entorno)

| Variable | Descripción | Por defecto |
|---|---|---|
| `PORT` | Puerto | `3000` |
| `BASE_URL` | URL pública (la que va en QR/NFC) | En Render, `RENDER_EXTERNAL_URL`; si no, `http://localhost:PORT` |
| `STRIPE_SECRET_KEY` | Activa pagos reales con Stripe (`sk_test_…` en pruebas, `sk_live_…` en real) | vacío = modo demo |
| `STRIPE_PUBLISHABLE_KEY` | Muestra el botón directo de Apple Pay / Google Pay (`pk_test_…` / `pk_live_…`) | vacío = sólo Stripe Checkout |
| `STRIPE_WEBHOOK_SECRET` | Webhook `POST /webhooks/stripe` (`checkout.session.completed`, `payment_intent.succeeded`) | — |
| `PRESETS` | Importes rápidos en euros | `2,3,5` |
| `SETUP_FEE_EUR` | Cuota de alta única por local (0 = sin cuota) | `150` |
| `PLATFORM_FEE_PCT` / `PLATFORM_FEE_FIXED_CENTS` | Comisión de la plataforma por propina al bote | `2` / `5` |
| `STRIPE_CONNECT` | `1` = cada local cobra en su propia cuenta Stripe y la comisión llega sola a la plataforma | apagado |
| `ADMIN_EMAILS` | Emails (separados por comas) que pueden ver `/admin` con comisiones y altas | — |
| `FEE_PCT` / `FEE_FIXED_CENTS` | Comisión de pago estimada | `1.5` / `25` |
| `DB_PATH` | Archivo SQLite | `./taptap.db` |

Requiere Node 22.5+ (usa `node:sqlite` integrado).

Guía paso a paso para crear la cuenta de Stripe y activar Apple Pay / Google Pay: [docs/STRIPE.md](docs/STRIPE.md).

## Pendiente para producción

- Pagos a los trabajadores: hoy las retiradas quedan "solicitadas"; para automatizarlas, usar Stripe Connect (cuentas Express) y transferir a cada persona.
- KYC / verificación de identidad (lo exige Stripe Connect), recuperación de contraseña por email, panel de administración.
