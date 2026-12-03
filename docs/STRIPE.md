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

## 7. Pasar a cobros reales

1. En Stripe pulsa **Activar pagos** y completa los datos del negocio y la cuenta bancaria donde Stripe te ingresará el dinero.
2. Cambia el panel a **modo real** y repite los pasos 2, 4 y 5 con las claves `pk_live_…` / `sk_live_…` (el dominio y el webhook se registran aparte en modo real).
3. Sustituye las variables en Render.

El dinero de todas las propinas llega a la cuenta bancaria del local. El reparto entre el equipo se registra con el botón **Repartir bote** del panel del local, y el local paga a cada persona como prefiera (nómina, transferencia…).
