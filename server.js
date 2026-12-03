// Tap-Tap Tips — servidor principal.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const { tx, q, userBalance, poolBalance } = require('./db');
const V = require('./views');

const PORT = Number(process.env.PORT || 3000);
// URL pública (la que va en QR/NFC). En Render, si no se define BASE_URL, se usa la que Render da (RENDER_EXTERNAL_URL).
const BASE_URL = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).trim().replace(/\/$/, '');
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '';      // sin clave => modo demo
const STRIPE_PK = process.env.STRIPE_PUBLISHABLE_KEY || '';  // activa el botón directo de Apple Pay / Google Pay
const FEE_PCT = Number(process.env.FEE_PCT ?? 1.5);           // comisión de pago estimada (%)
const FEE_FIXED = Number(process.env.FEE_FIXED_CENTS ?? 25);  // + fijo en céntimos
// Modelo de negocio: cuota de alta única por local + comisión de la plataforma en cada propina al bote.
// Por defecto 2 % + 0,05 € por propina: cubre lo que Stripe Connect cobra por local activo y por transferencia, y deja margen.
const PLATFORM_FEE_PCT = Number(process.env.PLATFORM_FEE_PCT ?? 2);            // % para la plataforma
const PLATFORM_FEE_FIXED = Number(process.env.PLATFORM_FEE_FIXED_CENTS ?? 5);  // + fijo en céntimos
const SETUP_FEE = Math.round(Number(process.env.SETUP_FEE_EUR ?? 150) * 100); // cuota de alta en céntimos (0 = sin cuota)
// Stripe Connect: cada local tiene su cuenta Stripe y recibe el dinero directamente; la comisión
// de la plataforma se queda automáticamente en tu cuenta. Actívalo con STRIPE_CONNECT=1.
const CONNECT = !!STRIPE_KEY && ['1', 'true', 'on'].includes(String(process.env.STRIPE_CONNECT || '').toLowerCase());
const ADMIN_EMAILS = String(process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
// Importes rápidos en euros (por defecto 2, 3 y 5 €), configurables con PRESETS="2,3,5".
const PRESETS = String(process.env.PRESETS || '2,3,5').split(',').map((x) => Math.round(parseFloat(x) * 100)).filter((x) => x > 0).slice(0, 4);
const MIN_TIP = 100, MAX_TIP = 50000, MIN_WITHDRAW = 500;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use('/api', express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use((req, res, next) => { res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); next(); });

// ---------- utilidades ----------
const rid = (n = 16) => crypto.randomBytes(n).toString('base64url');
const hash = (pw, salt = rid(12)) => `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
const verify = (pw, stored) => {
  const [salt, h] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(pw, salt, 32));
};
const parseEuros = (s) => { const n = Math.round(parseFloat(String(s || '').replace(',', '.')) * 100); return Number.isFinite(n) ? n : NaN; };
const feeFor = (cents) => Math.round(cents * FEE_PCT / 100) + FEE_FIXED;
const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'local';
const cookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1];

// ---------- sesión ----------
app.use((req, res, next) => {
  const tok = cookie(req, 'sid');
  if (tok) {
    const s = q('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?').get(tok, Date.now());
    if (s) req.user = s;
  }
  next();
});
function login(res, userId) {
  const token = rid(24);
  q('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)').run(token, userId, Date.now() + 30 * 864e5);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: BASE_URL.startsWith('https'), maxAge: 30 * 864e5 });
}
const auth = (req, res, next) => (req.user ? next() : res.redirect('/login'));
// Protección CSRF básica: los POST autenticados deben venir de nuestro origen.
app.use((req, res, next) => {
  if (req.method !== 'POST' || !req.user) return next();
  const origin = req.get('origin') || req.get('referer') || '';
  if (origin && !origin.startsWith(BASE_URL) && !origin.startsWith(`${req.protocol}://${req.get('host')}`)) return res.status(403).send('Origen no válido');
  next();
});

// ---------- pagos ----------
async function stripe(method, pathname, params) {
  const r = await fetch(`https://api.stripe.com/v1/${pathname}`, {
    method, headers: { Authorization: `Bearer ${STRIPE_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(params) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'Error de Stripe');
  return j;
}

// Marca una propina como pagada y abona el neto (idempotente).
function markPaid(uid, providerRef) {
  return tx(() => {
    const t = q("SELECT * FROM tips WHERE uid=? AND status='pending'").get(uid);
    if (!t) return false;
    // Si el cliente cubre los gastos (pago + plataforma), llega el 100 %; si no, se descuentan del importe.
    const net = t.covered_fee ? t.amount_cents : Math.max(0, t.amount_cents - t.fee_cents - (t.platform_fee_cents || 0));
    q("UPDATE tips SET status='paid', paid_at=CURRENT_TIMESTAMP, provider_ref=COALESCE(?,provider_ref) WHERE id=?").run(providerRef ?? null, t.id);
    if (t.user_id) q("INSERT INTO ledger(user_id,amount_cents,kind,ref) VALUES(?,?,'tip',?)").run(t.user_id, net, t.uid);
    else q("INSERT INTO ledger(venue_id,amount_cents,kind,ref) VALUES(?,?,'pool_in',?)").run(t.venue_id, net, t.uid);
    return true;
  });
}

function tipTarget(tip) {
  if (tip.user_id) { const u = q('SELECT name,handle FROM users WHERE id=?').get(tip.user_id); return { name: u.name, back: `/t/${u.handle}` }; }
  const v = q('SELECT name,slug FROM venues WHERE id=?').get(tip.venue_id); return { name: `Equipo de ${v.name}`, back: `/v/${v.slug}` };
}

// ¿Puede el local recibir propinas? Necesita la cuota de alta pagada y, con Connect, su cuenta Stripe activa.
// En modo demo se simula también el paso de la cuenta de cobro, para ver el flujo completo.
const NEEDS_ACCOUNT = CONNECT || !STRIPE_KEY;
const venueReady = (v) => (!SETUP_FEE || !!v.setup_paid_at) && (!NEEDS_ACCOUNT || (!!v.stripe_account && !!v.charges_enabled));
const platformCut = (amount) => Math.round(amount * PLATFORM_FEE_PCT / 100) + PLATFORM_FEE_FIXED;
// Parámetros de Stripe para que el dinero vaya al local y la comisión se quede en la plataforma.
// Con cargos de destino Stripe cobra su tarifa a la plataforma, así que la plataforma retiene
// la comisión de pago estimada (fee) + su comisión (0,5 %); el local recibe el resto.
// inCheckout: en Stripe Checkout los parámetros van dentro de payment_intent_data[...].
function connectParams(tip, target, isVenue, inCheckout = false) {
  if (!CONNECT || !isVenue) return {};
  const k = (key) => (inCheckout ? `payment_intent_data[${key.includes('[') ? key.replace('[', '][') : key + ']'}` : key);
  return { [k('application_fee_amount')]: tip.fee + tip.platformFee, [k('transfer_data[destination]')]: target.stripe_account };
}

const payOpts = (isVenue) => ({ presets: PRESETS, feeInfo: { pct: FEE_PCT, fixed: FEE_FIXED, ppct: isVenue ? PLATFORM_FEE_PCT : 0, pfixed: isVenue ? PLATFORM_FEE_FIXED : 0 }, demoMode: !STRIPE_KEY, stripePk: STRIPE_KEY ? STRIPE_PK : '' });
const pageTarget = (target, isVenue) => (isVenue ? { name: `Equipo de ${target.name}`, slug: target.slug } : target);
const tipAction = (target, isVenue) => (isVenue ? `/v/${target.slug}/bote` : `/t/${target.handle}`);

// Valida los datos del formulario y guarda la propina como pendiente. Devuelve { tip } o { error }.
function insertTip(b, target, isVenue) {
  const amount = b.preset === 'custom' ? parseEuros(b.custom) : Number(b.preset);
  if (!Number.isInteger(amount) || amount < MIN_TIP || amount > MAX_TIP) return { error: `La propina debe estar entre ${V.eur(MIN_TIP)} y ${V.eur(MAX_TIP)}.` };
  const rating = Number(b.rating);
  const tip = {
    uid: rid(12), amount, fee: feeFor(amount), covered: b.cover_fee && b.cover_fee !== 'false' ? 1 : 0,
    rating: rating >= 1 && rating <= 5 ? rating : null,
  };
  tip.platformFee = isVenue ? platformCut(amount) : 0;
  tip.charge = amount + (tip.covered ? tip.fee + tip.platformFee : 0);
  q(`INSERT INTO tips(uid,user_id,venue_id,amount_cents,fee_cents,covered_fee,payer_name,message,rating,provider,platform_fee_cents)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(tip.uid, isVenue ? null : target.id, isVenue ? target.id : null, amount, tip.fee, tip.covered,
    String(b.payer_name || '').slice(0, 40), String(b.message || '').slice(0, 200), tip.rating, STRIPE_KEY ? 'stripe' : 'demo', tip.platformFee);
  return { tip };
}
const tipLabel = (target, isVenue) => `Propina para ${isVenue ? 'el equipo de ' + target.name : target.name}`;

// Formulario clásico: redirige a Stripe Checkout (tarjeta, Apple Pay, Google Pay) o a la pasarela demo.
async function createTip(req, res, target, isVenue) {
  const render = (msg) => res.status(400).send(V.tipPage({ target: pageTarget(target, isVenue), isVenue, action: tipAction(target, isVenue), msg, ...payOpts(isVenue) }));
  if (isVenue && !venueReady(target)) return res.status(403).send(V.venueInactive(target));
  const { tip, error } = insertTip(req.body, target, isVenue);
  if (error) return render(error);
  if (!STRIPE_KEY) return res.redirect(303, `/pago/${tip.uid}`);
  try {
    const s = await stripe('POST', 'checkout/sessions', {
      mode: 'payment', 'line_items[0][quantity]': 1, locale: 'es',
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': tip.charge,
      'line_items[0][price_data][product_data][name]': tipLabel(target, isVenue),
      client_reference_id: tip.uid, 'metadata[tip_uid]': tip.uid, 'payment_intent_data[metadata][tip_uid]': tip.uid,
      ...connectParams(tip, target, isVenue, true),
      success_url: `${BASE_URL}/pago/${tip.uid}/ok?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE_URL}${tipAction(target, isVenue)}`,
    });
    q('UPDATE tips SET provider_ref=? WHERE uid=?').run(s.id, tip.uid);
    res.redirect(303, s.url);
  } catch (e) { console.error(e); render('No se pudo iniciar el pago. Inténtalo de nuevo.'); }
}

// Botón directo de Apple Pay / Google Pay (Stripe Express Checkout Element):
// el navegador pide aquí el PaymentIntent justo cuando el cliente confirma en su móvil.
app.post('/api/propina', async (req, res) => {
  if (!STRIPE_KEY || !STRIPE_PK) return res.status(400).json({ error: 'Pagos no configurados.' });
  const b = req.body || {};
  const isVenue = b.kind === 'venue';
  const target = isVenue ? q('SELECT * FROM venues WHERE slug=?').get(String(b.slug || ''))
    : q('SELECT id,name,handle FROM users WHERE handle=?').get(String(b.slug || '').toLowerCase());
  if (!target) return res.status(404).json({ error: 'No encontrado.' });
  if (isVenue && !venueReady(target)) return res.status(403).json({ error: 'Este local todavía no está activo.' });
  const { tip, error } = insertTip(b, target, isVenue);
  if (error) return res.status(400).json({ error });
  try {
    const pi = await stripe('POST', 'payment_intents', {
      amount: tip.charge, currency: 'eur', 'automatic_payment_methods[enabled]': 'true',
      description: tipLabel(target, isVenue), 'metadata[tip_uid]': tip.uid,
      ...connectParams(tip, target, isVenue),
    });
    q('UPDATE tips SET provider_ref=? WHERE uid=?').run(pi.id, tip.uid);
    res.json({ uid: tip.uid, clientSecret: pi.client_secret, amount: tip.charge });
  } catch (e) { console.error(e); res.status(502).json({ error: 'No se pudo iniciar el pago. Inténtalo de nuevo.' }); }
});

// ---------- rutas públicas ----------
app.get('/', (req, res) => res.send(V.landing(req.user)));
app.get('/registro', (req, res) => res.send(V.authForm('registro')));
app.get('/login', (req, res) => res.send(V.authForm('login')));

app.post('/registro', (req, res) => {
  const { name = '', email = '', password = '', title = '' } = req.body;
  const handle = String(req.body.handle || '').toLowerCase().trim();
  const fail = (m) => res.status(400).send(V.authForm('registro', m, req.body));
  if (!/^[a-z0-9-]{3,30}$/.test(handle)) return fail('El enlace debe tener 3-30 caracteres: minúsculas, números o guiones.');
  if (['admin', 'panel', 'api', 'www'].includes(handle)) return fail('Ese enlace está reservado.');
  if (password.length < 8) return fail('La contraseña debe tener al menos 8 caracteres.');
  if (!name.trim()) return fail('Indica tu nombre.');
  if (q('SELECT 1 FROM users WHERE handle=?').get(handle)) return fail('Ese enlace ya está en uso.');
  if (q('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) return fail('Ya existe una cuenta con ese email.');
  const r = q('INSERT INTO users(email,pass,name,handle,title) VALUES(?,?,?,?,?)').run(email.toLowerCase().trim(), hash(password), name.trim().slice(0, 60), handle, title.slice(0, 60));
  login(res, r.lastInsertRowid);
  res.redirect(303, '/panel');
});

app.post('/login', (req, res) => {
  const u = q('SELECT * FROM users WHERE email=?').get(String(req.body.email || '').toLowerCase().trim());
  if (!u || !verify(String(req.body.password || ''), u.pass)) return res.status(401).send(V.authForm('login', 'Email o contraseña incorrectos.', req.body));
  login(res, u.id);
  res.redirect(303, '/panel');
});

app.post('/logout', (req, res) => {
  const tok = cookie(req, 'sid');
  if (tok) q('DELETE FROM sessions WHERE token=?').run(tok);
  res.clearCookie('sid');
  res.redirect(303, '/');
});

// Página de propina de una persona (la que abre el NFC/QR).
app.get('/t/:handle', (req, res) => {
  const u = q('SELECT id,name,handle,title,bio,color FROM users WHERE handle=?').get(req.params.handle.toLowerCase());
  if (!u) return res.status(404).send(V.notFound());
  res.send(V.tipPage({ target: u, isVenue: false, action: tipAction(u, false), ...payOpts(false) }));
});
app.post('/t/:handle', async (req, res) => {
  const u = q('SELECT id,name,handle,title,bio,color FROM users WHERE handle=?').get(req.params.handle.toLowerCase());
  if (!u) return res.status(404).send(V.notFound());
  await createTip(req, res, u, false);
});

// Local: elegir a quién dar propina o al bote común.
app.get('/v/:slug', (req, res) => {
  const v = q('SELECT * FROM venues WHERE slug=?').get(req.params.slug);
  if (!v) return res.status(404).send(V.notFound());
  const members = q('SELECT u.name,u.handle,u.title,u.color FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.venue_id=? ORDER BY u.name').all(v.id);
  res.send(V.venuePage(v, members));
});
app.get('/v/:slug/bote', (req, res) => {
  const v = q('SELECT * FROM venues WHERE slug=?').get(req.params.slug);
  if (!v) return res.status(404).send(V.notFound());
  if (!venueReady(v)) return res.status(403).send(V.venueInactive(v));
  res.send(V.tipPage({ target: pageTarget(v, true), isVenue: true, action: tipAction(v, true), ...payOpts(true) }));
});
app.post('/v/:slug/bote', async (req, res) => {
  const v = q('SELECT * FROM venues WHERE slug=?').get(req.params.slug);
  if (!v) return res.status(404).send(V.notFound());
  await createTip(req, res, v, true);
});

// Enlace corto para grabar en la etiqueta NFC del local: va directo al bote.
app.get('/b/:slug', (req, res) => res.redirect(302, `/v/${encodeURIComponent(req.params.slug)}/bote`));

// Pasarela de demostración (sólo sin STRIPE_SECRET_KEY).
app.get('/pago/:uid', (req, res) => {
  const t = q('SELECT * FROM tips WHERE uid=?').get(req.params.uid);
  if (!t) return res.status(404).send(V.notFound());
  if (t.status !== 'pending' || t.provider !== 'demo') return res.redirect(`/gracias/${t.uid}`);
  res.send(V.demoCheckout(t, tipTarget(t).name));
});
app.post('/pago/:uid/demo', (req, res) => {
  const t = q("SELECT * FROM tips WHERE uid=? AND provider='demo'").get(req.params.uid);
  if (!t || STRIPE_KEY) return res.status(404).send(V.notFound());
  markPaid(t.uid, 'demo_' + rid(6));
  res.redirect(303, `/gracias/${t.uid}`);
});
app.post('/pago/:uid/cancelar', (req, res) => {
  const t = q("SELECT * FROM tips WHERE uid=? AND status='pending'").get(req.params.uid);
  if (!t) return res.redirect('/');
  q("UPDATE tips SET status='cancelled' WHERE id=?").run(t.id);
  res.redirect(303, tipTarget(t).back);
});
// Vuelta desde Stripe Checkout: verificamos con Stripe antes de abonar.
app.get('/pago/:uid/ok', async (req, res) => {
  const t = q('SELECT * FROM tips WHERE uid=?').get(req.params.uid);
  if (!t) return res.status(404).send(V.notFound());
  if (t.status === 'pending' && STRIPE_KEY && t.provider_ref) {
    try {
      if (t.provider_ref.startsWith('pi_')) {
        const pi = await stripe('GET', `payment_intents/${encodeURIComponent(t.provider_ref)}`);
        if (pi.status === 'succeeded' && pi.metadata?.tip_uid === t.uid) markPaid(t.uid, pi.id);
      } else {
        const s = await stripe('GET', `checkout/sessions/${encodeURIComponent(t.provider_ref)}`);
        if (s.payment_status === 'paid' && s.client_reference_id === t.uid) markPaid(t.uid, s.payment_intent);
      }
    } catch (e) { console.error(e); }
  }
  res.redirect(`/gracias/${t.uid}`);
});
// Webhook de Stripe (respaldo por si el cliente cierra antes de volver).
app.post('/webhooks/stripe', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(404);
  const sig = String(req.get('stripe-signature') || '');
  const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')));
  // Admite varios secretos separados por comas (webhook de tu cuenta + webhook de cuentas conectadas).
  const valid = secret.split(',').map((x) => x.trim()).filter(Boolean).some((sec) => {
    const expected = crypto.createHmac('sha256', sec).update(`${parts.t}.${req.body}`).digest('hex');
    return parts.v1 && parts.v1.length === expected.length && crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
  });
  if (!valid || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return res.sendStatus(400);
  const ev = JSON.parse(req.body);
  if (ev.type === 'checkout.session.completed' && ev.data.object.payment_status === 'paid') {
    const o = ev.data.object;
    if (o.metadata?.kind === 'setup') markSetupPaid(Number(o.metadata.venue_id), o.id);
    else markPaid(o.client_reference_id, o.payment_intent);
  }
  // Cuentas conectadas: Stripe avisa cuando el local termina el alta o cambia su estado.
  if (ev.type === 'account.updated') {
    q('UPDATE venues SET charges_enabled=? WHERE stripe_account=?').run(ev.data.object.charges_enabled ? 1 : 0, ev.data.object.id);
  }
  if (ev.type === 'payment_intent.succeeded' && ev.data.object.metadata?.tip_uid) {
    const t = q('SELECT provider_ref FROM tips WHERE uid=?').get(ev.data.object.metadata.tip_uid);
    if (t && t.provider_ref === ev.data.object.id) markPaid(ev.data.object.metadata.tip_uid, ev.data.object.id);
  }
  res.sendStatus(200);
});
app.get('/gracias/:uid', (req, res) => {
  const t = q('SELECT * FROM tips WHERE uid=?').get(req.params.uid);
  if (!t) return res.status(404).send(V.notFound());
  const tg = tipTarget(t);
  res.send(V.thanks(t, tg.name, tg.back));
});

// ---------- panel ----------
const qrFor = (url, opts = {}) => QRCode.toDataURL(url, { margin: 1, width: 480, color: { dark: '#1e1b4b' }, ...opts });

app.get('/panel', auth, async (req, res) => {
  const u = req.user;
  const tipUrl = `${BASE_URL}/t/${u.handle}`;
  const agg = (since) => q(`SELECT COALESCE(SUM(amount_cents),0) s FROM ledger WHERE user_id=? AND kind IN ('tip','pool_share') AND created_at>=datetime('now',?)`).get(u.id, since).s;
  const r = q("SELECT AVG(rating) a, COUNT(*) c FROM tips WHERE user_id=? AND status='paid'").get(u.id);
  const tips = q(`SELECT t.*, CASE WHEN t.covered_fee THEN t.amount_cents ELSE t.amount_cents-t.fee_cents END net, NULL venue_name
                  FROM tips t WHERE t.user_id=? AND t.status='paid' ORDER BY t.paid_at DESC LIMIT 15`).all(u.id);
  const venues = q(`SELECT v.*, (SELECT COUNT(*) FROM memberships WHERE venue_id=v.id) members FROM venues v
                    JOIN memberships m ON m.venue_id=v.id WHERE m.user_id=? ORDER BY v.name`).all(u.id).map((v) => ({ ...v, pool: poolBalance(v.id) }));
  res.send(V.dashboard({
    user: u, tips, venues, tipUrl, base: BASE_URL, balance: userBalance(u.id),
    stats: { today: agg('start of day'), week: agg('-7 days'), month: agg('start of month'), rating: r.a, count: r.c },
    withdrawals: q('SELECT * FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 5').all(u.id),
    qrDataUrl: await qrFor(tipUrl), msg: req.query.e, ok: req.query.ok,
  }));
});
const back = (res, key, m) => res.redirect(303, `/panel?${key}=${encodeURIComponent(m)}`);

app.get('/panel/qr.png', auth, async (req, res) => {
  res.type('png').send(await QRCode.toBuffer(`${BASE_URL}/t/${req.user.handle}`, { margin: 2, width: 1024 }));
});
app.get('/panel/tarjeta', auth, async (req, res) => {
  const url = `${BASE_URL}/t/${req.user.handle}`;
  res.send(V.printCard(req.user, await qrFor(url), url));
});

app.post('/panel/perfil', auth, (req, res) => {
  const { name = '', title = '', bio = '', color = '#7c3aed' } = req.body;
  if (!name.trim()) return back(res, 'e', 'El nombre no puede estar vacío.');
  const goal = req.body.goal ? parseEuros(req.body.goal) : 0;
  q('UPDATE users SET name=?, title=?, bio=?, color=?, goal_cents=? WHERE id=?').run(name.trim().slice(0, 60), title.slice(0, 60), bio.slice(0, 160),
    /^#[0-9a-f]{6}$/i.test(color) ? color : '#7c3aed', Number.isInteger(goal) && goal > 0 ? goal : 0, req.user.id);
  back(res, 'ok', 'Perfil guardado.');
});

app.post('/panel/retirar', auth, (req, res) => {
  const amount = parseEuros(req.body.amount);
  const iban = String(req.body.iban || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return back(res, 'e', 'IBAN no válido.');
  if (!Number.isInteger(amount) || amount < MIN_WITHDRAW) return back(res, 'e', `La retirada mínima es ${V.eur(MIN_WITHDRAW)}.`);
  const ok = tx(() => {
    if (amount > userBalance(req.user.id)) return false;
    const w = q('INSERT INTO withdrawals(user_id,amount_cents,iban) VALUES(?,?,?)').run(req.user.id, amount, iban);
    q("INSERT INTO ledger(user_id,amount_cents,kind,ref) VALUES(?,?,'withdrawal',?)").run(req.user.id, -amount, `w${w.lastInsertRowid}`);
    return true;
  });
  ok ? back(res, 'ok', `Retirada de ${V.eur(amount)} solicitada.`) : back(res, 'e', 'Saldo insuficiente.');
});

app.post('/panel/locales', auth, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  if (!name) return back(res, 'e', 'Indica el nombre del local.');
  let slug = slugify(name);
  while (q('SELECT 1 FROM venues WHERE slug=?').get(slug)) slug = `${slugify(name)}-${rid(2).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
  tx(() => {
    const v = q('INSERT INTO venues(owner_id,name,slug,join_code) VALUES(?,?,?,?)').run(req.user.id, name, slug, crypto.randomBytes(4).toString('hex').toUpperCase());
    q('INSERT INTO memberships(venue_id,user_id) VALUES(?,?)').run(v.lastInsertRowid, req.user.id);
  });
  back(res, 'ok', `Local "${name}" creado. Comparte el código de equipo con tus compañeros.`);
});
app.post('/panel/locales/unirse', auth, (req, res) => {
  const v = q('SELECT * FROM venues WHERE join_code=?').get(String(req.body.code || '').trim().toUpperCase());
  if (!v) return back(res, 'e', 'Código no válido.');
  q('INSERT OR IGNORE INTO memberships(venue_id,user_id) VALUES(?,?)').run(v.id, req.user.id);
  back(res, 'ok', `Te has unido a ${v.name}.`);
});
// Reparto del bote a partes iguales entre el equipo; los céntimos sobrantes quedan en el bote.
app.post('/panel/locales/:id/repartir', auth, (req, res) => {
  const v = q('SELECT * FROM venues WHERE id=? AND owner_id=?').get(Number(req.params.id), req.user.id);
  if (!v) return back(res, 'e', 'Sólo el responsable del local puede repartir el bote.');
  const result = tx(() => {
    const pool = poolBalance(v.id);
    const members = q('SELECT user_id FROM memberships WHERE venue_id=?').all(v.id);
    const share = Math.floor(pool / members.length);
    if (share <= 0) return null;
    const ref = `pool${v.id}-${Date.now()}`;
    for (const m of members) q("INSERT INTO ledger(user_id,amount_cents,kind,ref) VALUES(?,?,'pool_share',?)").run(m.user_id, share, ref);
    q("INSERT INTO ledger(venue_id,amount_cents,kind,ref) VALUES(?,?,'pool_out',?)").run(v.id, -share * members.length, ref);
    return { share, n: members.length };
  });
  const m = result ? `ok=${encodeURIComponent(`Bote repartido: ${V.eur(result.share)} para cada una de las ${result.n} personas.`)}` : `e=${encodeURIComponent('No hay bote suficiente para repartir.')}`;
  res.redirect(303, req.body.from === 'local' ? `/panel/locales/${v.id}?${m}` : `/panel?${m}`);
});

// ---------- panel del local (responsable) ----------
const ownVenue = (req) => q('SELECT * FROM venues WHERE id=? AND owner_id=?').get(Number(req.params.id), req.user.id);
const boteUrl = (v) => `${BASE_URL}/b/${v.slug}`;
const venueTips = (vid, limit) => q(`SELECT t.*, CASE WHEN t.covered_fee THEN t.amount_cents ELSE t.amount_cents-t.fee_cents-t.platform_fee_cents END net
  FROM tips t WHERE t.venue_id=? AND t.status='paid' ORDER BY t.paid_at DESC ${limit ? 'LIMIT ' + Number(limit) : ''}`).all(vid);

app.get('/panel/locales/:id', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v) return back(res, 'e', 'Sólo el responsable puede ver el panel del local.');
  const sum = (since) => q(`SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) c FROM ledger WHERE venue_id=? AND kind='pool_in' AND created_at>=datetime('now',?)`).get(v.id, since);
  const members = q('SELECT u.id,u.name,u.title FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.venue_id=? ORDER BY u.name').all(v.id);
  const payouts = q(`SELECT ref, MIN(created_at) created_at, COUNT(*) n, SUM(amount_cents) total, MAX(amount_cents) share
    FROM ledger WHERE kind='pool_share' AND ref LIKE ? GROUP BY ref ORDER BY created_at DESC LIMIT 20`).all(`pool${v.id}-%`);
  res.send(V.venueAdmin({
    venue: v, user: req.user, members, payouts, tips: venueTips(v.id, 50), pool: poolBalance(v.id),
    activation: { setupFee: SETUP_FEE, setupPaid: !SETUP_FEE || !!v.setup_paid_at, connect: NEEDS_ACCOUNT, demo: !STRIPE_KEY,
      connected: !!v.stripe_account && !!v.charges_enabled, started: !!v.stripe_account, ready: venueReady(v),
      fee: { pct: PLATFORM_FEE_PCT, fixed: PLATFORM_FEE_FIXED }, stripeDash: CONNECT && !!v.stripe_account },
    stats: { today: sum('start of day'), week: sum('-7 days'), month: sum('start of month'), all: sum('-100 years') },
    boteUrl: boteUrl(v), chooseUrl: `${BASE_URL}/v/${v.slug}`, qrDataUrl: await qrFor(boteUrl(v)),
    msg: req.query.e, ok: req.query.ok,
  }));
});
app.get('/panel/locales/:id/qr.png', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v) return res.status(404).send(V.notFound());
  res.type('png').send(await QRCode.toBuffer(boteUrl(v), { margin: 2, width: 1024 }));
});
// Exportar todas las propinas del bote a CSV (abre en Excel / Google Sheets).
app.get('/panel/locales/:id/propinas.csv', auth, (req, res) => {
  const v = ownVenue(req);
  if (!v) return res.status(404).send(V.notFound());
  const cell = (x) => `"${String(x ?? '').replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
  const num = (c) => (c / 100).toFixed(2).replace('.', ',');
  const rows = venueTips(v.id).map((t) => [t.paid_at, num(t.amount_cents), num(t.net), num(t.fee_cents + t.platform_fee_cents), t.covered_fee ? 'sí' : 'no', t.payer_name, t.message, t.rating ?? '', t.provider_ref].map(cell).join(';'));
  res.set('Content-Disposition', `attachment; filename="propinas-${v.slug}.csv"`);
  res.type('text/csv; charset=utf-8').send('﻿' + ['Fecha (UTC);Propina;Neto al bote;Gastos de gestión;Cliente pagó gastos;Nombre;Mensaje;Valoración;Referencia', ...rows].join('\r\n'));
});

// ---------- activación del local: cuota de alta + cuenta Stripe (Connect) ----------
function markSetupPaid(venueId, ref) {
  const v = q('SELECT * FROM venues WHERE id=?').get(venueId);
  if (!v || v.setup_paid_at || (v.setup_ref && ref && v.setup_ref !== ref)) return false;
  q('UPDATE venues SET setup_paid_at=CURRENT_TIMESTAMP, setup_ref=?, setup_cents=? WHERE id=?').run(ref, SETUP_FEE, v.id);
  return true;
}
const toVenue = (res, v, key, m) => res.redirect(303, `/panel/locales/${v.id}?${key}=${encodeURIComponent(m)}`);

// Paso 1: pagar la cuota de alta (pago único con Stripe Checkout, a la cuenta de la plataforma).
app.post('/panel/locales/:id/activar', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v) return back(res, 'e', 'Local no encontrado.');
  if (!SETUP_FEE || v.setup_paid_at) return toVenue(res, v, 'ok', 'La cuota de alta ya está pagada.');
  if (!STRIPE_KEY) { markSetupPaid(v.id, 'demo_' + rid(6)); return toVenue(res, v, 'ok', `Alta pagada (modo demo, sin cargo real de ${V.eur(SETUP_FEE)}).`); }
  try {
    const s = await stripe('POST', 'checkout/sessions', {
      mode: 'payment', locale: 'es', 'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': SETUP_FEE,
      'line_items[0][price_data][product_data][name]': `Alta en Tap-Tap Tips · ${v.name}`,
      customer_email: req.user.email, 'invoice_creation[enabled]': 'true',
      client_reference_id: `setup-${v.id}`, 'metadata[kind]': 'setup', 'metadata[venue_id]': String(v.id),
      success_url: `${BASE_URL}/panel/locales/${v.id}/activar/ok`, cancel_url: `${BASE_URL}/panel/locales/${v.id}`,
    });
    q('UPDATE venues SET setup_ref=? WHERE id=?').run(s.id, v.id);
    res.redirect(303, s.url);
  } catch (e) { console.error(e); toVenue(res, v, 'e', 'No se pudo iniciar el pago del alta.'); }
});
app.get('/panel/locales/:id/activar/ok', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v) return back(res, 'e', 'Local no encontrado.');
  if (!v.setup_paid_at && STRIPE_KEY && v.setup_ref) {
    try {
      const s = await stripe('GET', `checkout/sessions/${encodeURIComponent(v.setup_ref)}`);
      if (s.payment_status === 'paid' && s.metadata?.venue_id === String(v.id)) markSetupPaid(v.id, s.id);
    } catch (e) { console.error(e); }
  }
  const now = q('SELECT setup_paid_at FROM venues WHERE id=?').get(v.id);
  now.setup_paid_at ? toVenue(res, v, 'ok', '¡Alta pagada! Gracias.') : toVenue(res, v, 'e', 'El pago del alta aún no está confirmado. Recarga en unos segundos.');
});

// Paso 2: el local crea (o completa) su cuenta Stripe Express para recibir el dinero en su banco.
app.post('/panel/locales/:id/stripe', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v) return back(res, 'e', 'Local no encontrado.');
  if (!STRIPE_KEY) {
    q('UPDATE venues SET stripe_account=?, charges_enabled=1 WHERE id=?').run(v.stripe_account || 'acct_demo_' + rid(6), v.id);
    return toVenue(res, v, 'ok', 'Cuenta de cobro conectada (modo demo).');
  }
  if (!CONNECT) return toVenue(res, v, 'e', 'Stripe Connect no está activado en la plataforma.');
  try {
    let acct = v.stripe_account;
    if (!acct) {
      const a = await stripe('POST', 'accounts', {
        type: 'express', country: 'ES', email: req.user.email, default_currency: 'eur',
        'capabilities[card_payments][requested]': 'true', 'capabilities[transfers][requested]': 'true',
        'business_profile[name]': v.name, 'business_profile[mcc]': '5812', 'business_profile[url]': `${BASE_URL}/v/${v.slug}`,
        'settings[payouts][schedule][interval]': 'weekly', 'settings[payouts][schedule][weekly_anchor]': 'monday',
        'metadata[venue_id]': String(v.id),
      });
      acct = a.id;
      q('UPDATE venues SET stripe_account=? WHERE id=?').run(acct, v.id);
    }
    const link = await stripe('POST', 'account_links', {
      account: acct, type: 'account_onboarding',
      refresh_url: `${BASE_URL}/panel/locales/${v.id}?e=${encodeURIComponent('El enlace caducó. Pulsa otra vez en Conectar.')}`,
      return_url: `${BASE_URL}/panel/locales/${v.id}/stripe/vuelta`,
    });
    res.redirect(303, link.url);
  } catch (e) { console.error(e); toVenue(res, v, 'e', 'No se pudo abrir el alta en Stripe: ' + e.message); }
});
app.get('/panel/locales/:id/stripe/vuelta', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v || !v.stripe_account) return back(res, 'e', 'Local no encontrado.');
  try {
    const a = await stripe('GET', `accounts/${encodeURIComponent(v.stripe_account)}`);
    q('UPDATE venues SET charges_enabled=? WHERE id=?').run(a.charges_enabled ? 1 : 0, v.id);
    a.charges_enabled ? toVenue(res, v, 'ok', '¡Cuenta de cobro conectada! El dinero de las propinas llegará a tu banco cada lunes.')
      : toVenue(res, v, 'e', 'Stripe aún necesita datos o está revisando la cuenta. Pulsa "Completar datos" si falta algo.');
  } catch (e) { console.error(e); toVenue(res, v, 'e', 'No se pudo comprobar la cuenta en Stripe.'); }
});
// Acceso del local a su panel de Stripe (ingresos, transferencias a su banco).
app.post('/panel/locales/:id/stripe/panel', auth, async (req, res) => {
  const v = ownVenue(req);
  if (!v || !v.stripe_account || !CONNECT) return back(res, 'e', 'Local sin cuenta de Stripe.');
  try { const l = await stripe('POST', `accounts/${encodeURIComponent(v.stripe_account)}/login_links`); res.redirect(303, l.url); }
  catch (e) { console.error(e); toVenue(res, v, 'e', 'No se pudo abrir el panel de Stripe.'); }
});

// ---------- panel de la plataforma (sólo ADMIN_EMAILS) ----------
app.get('/admin', auth, (req, res) => {
  if (!ADMIN_EMAILS.includes(req.user.email)) return res.status(404).send(V.notFound());
  const venues = q(`SELECT v.*, u.email owner_email,
      (SELECT COALESCE(SUM(amount_cents),0) FROM tips WHERE venue_id=v.id AND status='paid') volume,
      (SELECT COUNT(*) FROM tips WHERE venue_id=v.id AND status='paid') n,
      (SELECT COALESCE(SUM(platform_fee_cents),0) FROM tips WHERE venue_id=v.id AND status='paid') fees
    FROM venues v JOIN users u ON u.id=v.owner_id ORDER BY v.created_at DESC`).all();
  const sum = (since) => q(`SELECT COALESCE(SUM(platform_fee_cents),0) f, COALESCE(SUM(amount_cents),0) vol, COUNT(*) n FROM tips
    WHERE status='paid' AND venue_id IS NOT NULL AND paid_at>=datetime('now',?)`).get(since);
  res.send(V.platformAdmin({
    user: req.user, venues, month: sum('start of month'), all: sum('-100 years'),
    setup: q('SELECT COALESCE(SUM(setup_cents),0) s, COUNT(*) c FROM venues WHERE setup_paid_at IS NOT NULL').get(),
    config: { pct: PLATFORM_FEE_PCT, fixed: PLATFORM_FEE_FIXED, setup: SETUP_FEE, connect: CONNECT, live: STRIPE_KEY.startsWith('sk_live'), demo: !STRIPE_KEY },
  }));
});

app.use((req, res) => res.status(404).send(V.notFound()));
app.use((err, req, res, next) => { console.error(err); res.status(500).send('Error interno'); });

// Usuario de demostración para /t/demo.
if (!q("SELECT 1 FROM users WHERE handle='demo'").get()) {
  q('INSERT INTO users(email,pass,name,handle,title,bio) VALUES(?,?,?,?,?,?)').run('demo@taptap.local', hash(rid()), 'Lucía García', 'demo', 'Camarera · Bar La Plaza', '¡Gracias por venir! Cada propina cuenta 💜');
}

app.listen(PORT, () => console.log(`Tap-Tap Tips en ${BASE_URL} (${STRIPE_KEY ? 'Stripe' + (STRIPE_PK ? ' + Apple Pay / Google Pay directo' : '') : 'modo demo'})`));
