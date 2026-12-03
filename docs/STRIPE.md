# Activar los pagos (Stripe, Apple Pay y Google Pay)

Sin claves de Stripe la app funciona en **modo demo** (no cobra nada). Sigue estos pasos para cobrar de verdad. Tardas unos 15 minutos.

## 1. Crear la cuenta de Stripe (gratis)

1. Entra en <https://dashboard.stripe.com/register> y regístrate con tu email.
2. Confirma el email. Ya estás en **modo de prueba** (arriba aparece "Test mode" / "Entorno de prueba"): puedes probarlo todo sin cobrar dinero real.

## 2. Copiar las claves de prueba

1. En el panel de Stripe ve a **Desarrolladores → Claves de API** (<https://dashboard.stripe.com/test/apikeys>).
2. Copia la **Clave publicable** (empieza por `pk_test_`).
3. Pulsa **Mostrar** en la **Clave secreta** y cópiala (empieza por `sk_test_`). No la compartas con nadie.

## 3. Ponerlas en Render

1. Entra en <https://dashboard.render.com>, abre el servicio **taptap-tips** → **Environment**.
2. Añade estas variables y guarda (Render vuelve a desplegar solo):
   - `STRIPE_SECRET_KEY` = tu clave `sk_test_…`
   - `STRIPE_PUBLISHABLE_KEY` = tu clave `pk_test_…`
   - `BASE_URL` = la dirección de tu app, por ejemplo `https://taptap-tips.onrender.com`

## 4. Registrar tu dominio para Apple Pay y Google Pay

1. En Stripe ve a **Configuración → Pagos → Dominios de métodos de pago** (<https://dashboard.stripe.com/settings/payment_method_domains>).
2. Pulsa **Añadir un nuevo dominio** y escribe tu dominio sin `https://`, por ejemplo `taptap-tips.onrender.com`.
3. Comprueba que **Apple Pay** y **Google Pay** salen como activos para ese dominio.
4. En **Configuración → Métodos de pago** asegúrate de que Apple Pay y Google Pay están activados.

## 5. Avisos automáticos de pago (webhook, recomendado)

Sirve para que la propina se apunte aunque el cliente cierre el móvil justo después de pagar.

1. En Stripe: **Desarrolladores → Webhooks → Añadir destino**.
2. URL: `https://TU-DOMINIO/webhooks/stripe`
3. Eventos: `checkout.session.completed` y `payment_intent.succeeded`.
4. Copia el **Secreto de firma** (`whsec_…`) y añádelo en Render como `STRIPE_WEBHOOK_SECRET`.

## 6. Probar

1. Abre tu panel → **Panel del local** → usa el enlace `/b/tu-local` (o graba la etiqueta NFC).
2. En un iPhone con una tarjeta en Wallet verás el botón **Apple Pay**; en Android con Chrome y Google Wallet, **Google Pay**. En modo de prueba no se cobra nada real.
3. Para probar con tarjeta usa `4242 4242 4242 4242`, cualquier fecha futura y cualquier CVC.

> Apple Pay y Google Pay sólo aparecen en páginas `https` (Render ya lo es) y en móviles con una tarjeta guardada en el monedero.

## 7. Cobrar tu comisión automáticamente (Stripe Connect)

Con Connect cada local tiene su propia cuenta de Stripe: las propinas van directas al banco del local y **tu comisión se queda sola en tu cuenta** en cada pago. Tú no tocas el dinero de las propinas.

1. En Stripe ve a **Connect** (<https://dashboard.stripe.com/connect>) y pulsa **Empezar**. Elige que eres una **plataforma / marketplace**, que los locales usan cuentas **Express** y que **tú gestionas los precios** (cobras tu propia comisión).
2. En Render añade `STRIPE_CONNECT` = `1` y `ADMIN_EMAILS` = tu email (para ver `/admin`).
3. Webhook para cuentas conectadas: en **Desarrolladores → Webhooks → Añadir destino**, elige **Cuentas conectadas**, misma URL `https://TU-DOMINIO/webhooks/stripe` y el evento `account.updated`. Stripe te da otro secreto `whsec_…`: añádelo en Render a `STRIPE_WEBHOOK_SECRET` separado por una coma del anterior (`whsec_aaa,whsec_bbb`).
4. Cada local, desde su **Panel del local**:
   - **Paga el alta** (150 €, pago único con tarjeta / Apple Pay / Google Pay, llega a tu cuenta). Stripe le envía la factura.
   - **Conecta su cuenta de cobro**: Stripe le pide sus datos y su IBAN. Desde ese momento su etiqueta NFC empieza a funcionar.
5. Tus ingresos los ves en `/admin` y en Stripe en **Saldo → Comisiones de la aplicación**.

### Cómo se reparte cada propina (por defecto)

| | Propina de 3 € | Propina de 10 € |
|---|---|---|
| Paga el cliente (si marca "añadir gastos") | 3,41 € | 10,65 € |
| Comisión de pago con tarjeta (≈1,5 % + 0,25 €) | 0,30 € | 0,40 € |
| **Tu comisión** (2 % + 0,05 €) | **0,11 €** | **0,25 €** |
| Llega al bote del local | 3,00 € | 10,00 € |

Si el cliente no marca "añadir gastos", se descuentan de la propina (de 3 € llegan 2,59 €).

Lo que Stripe Connect te cobra a ti (precios orientativos, compruébalos en <https://stripe.com/es/connect/pricing>): unos **2 € al mes por cada local que recibe dinero ese mes** y **0,25 % + unos céntimos por cada transferencia** al banco del local (el sistema las agrupa una vez por semana, los lunes, para que sean pocas). Con unas 25 propinas al mes un local ya cubre ese coste.

Puedes cambiar los números en Render: `SETUP_FEE_EUR`, `PLATFORM_FEE_PCT`, `PLATFORM_FEE_FIXED_CENTS`.

## 8. Pasar a cobros reales

1. En Stripe pulsa **Activar pagos** y completa los datos del negocio y la cuenta bancaria donde Stripe te ingresará el dinero.
2. Cambia el panel a **modo real** y repite los pasos 2, 4, 5 y 7 con las claves `pk_live_…` / `sk_live_…` (el dominio y el webhook se registran aparte en modo real).
3. Sustituye las variables en Render.

Con Connect, el dinero de las propinas llega a la cuenta bancaria de cada local y tu comisión a la tuya. Sin Connect, todo llega a tu cuenta y tendrías que pasárselo tú a cada local. El reparto entre el equipo se registra con el botón **Repartir bote** del panel del local, y el local paga a cada persona como prefiera (nómina, transferencia…).
