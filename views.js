// Plantillas HTML. Todo lo que viene del usuario pasa por esc().
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const initials = (n) => esc(String(n).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
const stars = (r) => (r ? '★'.repeat(r) + '☆'.repeat(5 - r) : '');
const when = (iso) => new Date(iso.replace(' ', 'T') + 'Z').toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function layout(title, body, { user, bare } = {}) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#7c3aed">
<title>${esc(title)} · Tap-Tap Tips</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/style.css"></head><body>
${bare ? '' : `<header class="top"><a class="logo" href="/"><span class="dot">●●</span> Tap-Tap Tips</a>
<nav>${user ? `<a href="/panel">Mi panel</a><form method="post" action="/logout" class="inline"><button class="link">Salir</button></form>`
    : `<a href="/login">Entrar</a><a class="btn sm" href="/registro">Crear cuenta</a>`}</nav></header>`}
<main>${body}</main>
<script src="/app.js"></script></body></html>`;
}

const flash = (msg, kind = 'err') => (msg ? `<div class="flash ${kind}">${esc(msg)}</div>` : '');

const landing = (user) => layout('Propinas digitales', `
<section class="hero">
  <h1>Propinas en dos toques.</h1>
  <p class="lead">Tu cliente acerca el móvil a tu tarjeta NFC o escanea tu QR, elige cantidad y paga con Apple Pay, Google Pay o tarjeta. Sin apps, sin efectivo, sin esperas.</p>
  <div class="row"><a class="btn" href="${user ? '/panel' : '/registro'}">${user ? 'Ir a mi panel' : 'Empieza gratis'}</a><a class="btn ghost" href="/t/demo">Ver una página de propinas</a></div>
</section>
<section class="steps">
  <div class="card"><b>1 · Tap</b><p>El cliente toca tu tarjeta NFC o escanea el QR de la mesa, la barra o tu placa.</p></div>
  <div class="card"><b>2 · Tap</b><p>Elige 2 €, 3 €, 5 € o la cantidad que quiera, deja una valoración y paga.</p></div>
  <div class="card"><b>3 · Cobras</b><p>La propina entra en tu saldo al instante. Retira a tu cuenta cuando quieras.</p></div>
</section>
<section class="steps">
  <div class="card"><b>Para cada persona</b><p>Página propia con tu nombre, tu QR y tu enlace NFC. Las propinas son tuyas.</p></div>
  <div class="card"><b>Para el local</b><p>Crea tu local, invita al equipo con un código y recibe propinas a un bote común que se reparte a partes iguales.</p></div>
  <div class="card"><b>Transparente</b><p>El cliente puede cubrir la comisión de pago para que llegue el 100 % de la propina.</p></div>
</section>`, { user });

const authForm = (mode, msg, v = {}) => layout(mode === 'login' ? 'Entrar' : 'Crear cuenta', `
<section class="narrow card">
  <h2>${mode === 'login' ? 'Entrar' : 'Crea tu página de propinas'}</h2>${flash(msg)}
  <form method="post" class="stack">
    ${mode === 'registro' ? `
    <label>Nombre<input name="name" required maxlength="60" value="${esc(v.name)}" placeholder="Lucía García"></label>
    <label>Tu enlace<div class="prefix"><span>/t/</span><input name="handle" required pattern="[a-z0-9-]{3,30}" maxlength="30" value="${esc(v.handle)}" placeholder="lucia"></div><small>Minúsculas, números y guiones.</small></label>
    <label>Puesto (opcional)<input name="title" maxlength="60" value="${esc(v.title)}" placeholder="Camarera · Bar La Plaza"></label>` : ''}
    <label>Email<input type="email" name="email" required value="${esc(v.email)}"></label>
    <label>Contraseña<input type="password" name="password" required minlength="8"></label>
    <button class="btn">${mode === 'login' ? 'Entrar' : 'Crear cuenta'}</button>
  </form>
  <p class="muted">${mode === 'login' ? '¿No tienes cuenta? <a href="/registro">Regístrate</a>' : '¿Ya tienes cuenta? <a href="/login">Entra</a>'}</p>
</section>`);

// Página pública donde el cliente deja la propina (persona o bote del local).
// Con stripePk se muestra el botón directo de Apple Pay / Google Pay; el formulario queda como alternativa (tarjeta).
function tipPage({ target, isVenue, action, presets, feeInfo, msg, demoMode, stripePk }) {
  const name = target.name;
  const slug = isVenue ? target.slug : target.handle;
  return layout(`Propina para ${name}`, `
<section class="tip">
  <div class="avatar" style="background:${esc(target.color || '#7c3aed')}">${isVenue ? '🍽️' : initials(name)}</div>
  <h1>${esc(name)}</h1>
  ${target.title ? `<p class="muted">${esc(target.title)}</p>` : ''}
  ${target.bio ? `<p>${esc(target.bio)}</p>` : ''}
  ${isVenue ? '<p class="muted">Bote común: se reparte entre todo el equipo.</p>' : ''}
  ${flash(msg)}
  <form method="post" action="${esc(action)}" class="stack" id="tipForm" data-kind="${isVenue ? 'venue' : 'user'}" data-slug="${esc(slug)}">
    <div class="amounts">
      ${presets.map((p, i) => `<label class="amt"><input type="radio" name="preset" value="${p}" ${i === 1 ? 'checked' : ''}><span>${eur(p)}</span></label>`).join('')}
      <label class="amt"><input type="radio" name="preset" value="custom"><span>Otra</span></label>
    </div>
    <label class="custom hidden" id="customWrap">Cantidad (€)<input name="custom" inputmode="decimal" placeholder="7,50"></label>
    <label class="check"><input type="checkbox" name="cover_fee" checked data-pct="${feeInfo.pct}" data-fixed="${feeInfo.fixed}" data-ppct="${feeInfo.ppct || 0}" data-pfixed="${feeInfo.pfixed || 0}"><span>Añadir los gastos de gestión (<b id="feeTxt"></b>) para que llegue el 100 %</span></label>
    ${stripePk ? `<div id="express" data-pk="${esc(stripePk)}"></div>
    <p class="flash err hidden" id="payErr"></p>` : ''}
    <button class="btn big ${stripePk ? 'ghost' : ''}" id="payBtn">${stripePk ? 'Pagar con tarjeta' : 'Dejar propina'}</button>
    <details class="extras"><summary>Añadir valoración o mensaje (opcional)</summary>
      <div class="stack">
        <div class="rating" aria-label="Valoración">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="rating" id="r${n}" value="${n}"><label for="r${n}" title="${n}">★</label>`).join('')}</div>
        <input name="payer_name" maxlength="40" placeholder="Tu nombre (opcional)">
        <textarea name="message" maxlength="200" rows="2" placeholder="Deja un mensaje (opcional)"></textarea>
      </div>
    </details>
    <p class="muted center">${demoMode ? '🧪 Modo demo: no se realiza ningún cargo real.' : '🔒 Pago seguro con Stripe · Apple Pay · Google Pay · Tarjeta'}</p>
  </form>
</section>
${stripePk ? '<script src="https://js.stripe.com/v3/"></script>' : ''}`, { bare: true });
}

const demoCheckout = (tip, targetName) => layout('Pago', `
<section class="narrow card">
  <p class="muted">Pasarela de pago de demostración</p>
  <h2>${eur(tip.amount_cents + (tip.covered_fee ? tip.fee_cents + (tip.platform_fee_cents || 0) : 0))}</h2>
  <p>Propina para <b>${esc(targetName)}</b></p>
  <form method="post" action="/pago/${esc(tip.uid)}/demo" class="stack">
    <label>Tarjeta<input value="4242 4242 4242 4242" readonly></label>
    <div class="row"><input value="12/30" readonly><input value="123" readonly></div>
    <button class="btn big">Pagar</button>
  </form>
  <form method="post" action="/pago/${esc(tip.uid)}/cancelar"><button class="link">Cancelar</button></form>
</section>`, { bare: true });

const thanks = (tip, targetName, backUrl) => layout('¡Gracias!', `
<section class="tip">
  <div class="big-emoji">🎉</div>
  <h1>¡Gracias!</h1>
  <p>Tu propina de <b>${eur(tip.amount_cents)}</b> para <b>${esc(targetName)}</b> ${tip.status === 'paid' ? 'ha llegado.' : 'está pendiente de confirmación.'}</p>
  <a class="btn ghost" href="${esc(backUrl)}">Volver</a>
</section>`, { bare: true });

function dashboard({ user, stats, tips, balance, venues, withdrawals, tipUrl, qrDataUrl, msg, ok, base }) {
  return layout('Mi panel', `
${flash(msg)}${flash(ok, 'ok')}
<section class="grid4">
  <div class="card stat"><small>Saldo disponible</small><b>${eur(balance)}</b></div>
  <div class="card stat"><small>Hoy</small><b>${eur(stats.today)}</b></div>
  <div class="card stat"><small>Últimos 7 días</small><b>${eur(stats.week)}</b></div>
  <div class="card stat"><small>Valoración media</small><b>${stats.rating ? stats.rating.toFixed(1) + ' ★' : '—'}</b><small>${stats.count} propinas</small></div>
</section>
${user.goal_cents ? `<section class="card"><small>Objetivo del mes: ${eur(stats.month)} de ${eur(user.goal_cents)}</small><div class="bar"><span style="width:${Math.min(100, (stats.month / user.goal_cents) * 100).toFixed(0)}%"></span></div></section>` : ''}
<section class="grid2">
  <div class="card center">
    <h3>Tu QR y enlace NFC</h3>
    <img class="qr" src="${qrDataUrl}" alt="Código QR">
    <p><code id="tipUrl">${esc(tipUrl)}</code></p>
    <div class="row wrap center">
      <button class="btn sm" data-copy="${esc(tipUrl)}">Copiar enlace</button>
      <button class="btn sm" data-nfc="${esc(tipUrl)}">Grabar en tarjeta NFC</button>
      <a class="btn sm ghost" href="/panel/tarjeta" target="_blank">Imprimir tarjeta</a>
      <a class="btn sm ghost" href="/panel/qr.png" download="taptap-${esc(user.handle)}.png">Descargar QR</a>
    </div>
    <p class="muted" id="nfcMsg">La grabación NFC funciona en Chrome para Android. En iPhone usa una app como NFC Tools con este enlace.</p>
  </div>
  <div class="card">
    <h3>Últimas propinas</h3>
    ${tips.length ? `<ul class="feed">${tips.map((t) => `<li><div><b>${eur(t.net)}</b> ${t.venue_name ? `<span class="tag">bote ${esc(t.venue_name)}</span>` : ''}<small>${when(t.paid_at)}${t.payer_name ? ' · ' + esc(t.payer_name) : ''}</small></div>
      <div class="r">${stars(t.rating)}</div>${t.message ? `<p class="msg">“${esc(t.message)}”</p>` : ''}</li>`).join('')}</ul>`
      : '<p class="muted">Aún no hay propinas. ¡Comparte tu QR!</p>'}
  </div>
</section>
<section class="grid2">
  <div class="card">
    <h3>Retirar saldo</h3>
    <form method="post" action="/panel/retirar" class="stack">
      <label>Cantidad (€)<input name="amount" inputmode="decimal" required placeholder="${(balance / 100).toFixed(2).replace('.', ',')}"></label>
      <label>IBAN<input name="iban" required placeholder="ES00 0000 0000 0000 0000 0000"></label>
      <button class="btn" ${balance < 500 ? 'disabled' : ''}>Solicitar retirada</button>
      <small class="muted">Mínimo 5,00 €.</small>
    </form>
    ${withdrawals.length ? `<ul class="feed">${withdrawals.map((w) => `<li><div><b>${eur(w.amount_cents)}</b><small>${when(w.created_at)} · ${esc(w.iban.slice(-4).padStart(8, '•'))}</small></div><span class="tag">${esc(w.status)}</span></li>`).join('')}</ul>` : ''}
  </div>
  <div class="card">
    <h3>Mi perfil</h3>
    <form method="post" action="/panel/perfil" class="stack">
      <label>Nombre<input name="name" maxlength="60" required value="${esc(user.name)}"></label>
      <label>Puesto<input name="title" maxlength="60" value="${esc(user.title)}"></label>
      <label>Mensaje para tus clientes<textarea name="bio" maxlength="160" rows="2">${esc(user.bio)}</textarea></label>
      <div class="row"><label>Color<input type="color" name="color" value="${esc(user.color)}"></label>
      <label>Objetivo mensual (€)<input name="goal" inputmode="decimal" value="${user.goal_cents ? (user.goal_cents / 100).toString().replace('.', ',') : ''}"></label></div>
      <button class="btn">Guardar</button>
    </form>
  </div>
</section>
<section class="card">
  <h3>Mis locales y botes</h3>
  ${venues.map((v) => `<div class="venue">
    <div><b>${esc(v.name)}</b> ${v.owner_id === user.id ? '<span class="tag">responsable</span>' : ''}
    <small class="muted">${v.members} personas · Bote: <b>${eur(v.pool)}</b> · Enlace NFC del bote: <a href="/b/${esc(v.slug)}" target="_blank">${esc(base)}/b/${esc(v.slug)}</a></small></div>
    ${v.owner_id === user.id ? `<div class="row wrap"><a class="btn sm" href="/panel/locales/${v.id}">Panel del local</a><span class="tag">Código de equipo: <b>${esc(v.join_code)}</b></span>
      <form method="post" action="/panel/locales/${v.id}/repartir" class="inline"><button class="btn sm" ${v.pool <= 0 ? 'disabled' : ''}>Repartir bote</button></form></div>` : ''}
  </div>`).join('') || '<p class="muted">No perteneces a ningún local.</p>'}
  <div class="grid2">
    <form method="post" action="/panel/locales" class="row"><input name="name" required maxlength="60" placeholder="Nombre del local"><button class="btn sm">Crear local</button></form>
    <form method="post" action="/panel/locales/unirse" class="row"><input name="code" required maxlength="12" placeholder="Código de equipo"><button class="btn sm ghost">Unirme</button></form>
  </div>
</section>`, { user });
}

// Panel del responsable del local: bote, totales, enlace NFC, movimientos y repartos.
function venueAdmin({ venue, user, members, payouts, tips, pool, stats, boteUrl, chooseUrl, qrDataUrl, msg, ok, activation: a }) {
  const st = (label, x) => `<div class="card stat"><small>${label}</small><b>${eur(x.s)}</b><small>${x.c} propinas</small></div>`;
  const share = members.length ? Math.floor(pool / members.length) : 0;
  return layout(venue.name, `
${flash(msg)}${flash(ok, 'ok')}
<p><a href="/panel">← Mi panel</a></p>
<h1>${esc(venue.name)}</h1>
${a.ready ? '' : `<section class="card activate">
  <h3>Activa tu local para empezar a recibir propinas</h3>
  <ol class="steps-list">
    ${a.setupFee ? `<li class="${a.setupPaid ? 'done' : ''}"><div><b>Cuota de alta: ${eur(a.setupFee)}</b> <small>Pago único. Incluye la página del bote, el panel y las etiquetas NFC/QR.</small></div>
      ${a.setupPaid ? '<span class="tag">✓ Pagada</span>' : `<form method="post" action="/panel/locales/${venue.id}/activar"><button class="btn sm">Pagar alta${a.demo ? ' (demo)' : ''}</button></form>`}</li>` : ''}
    ${a.connect ? `<li class="${a.connected ? 'done' : ''}"><div><b>Cuenta de cobro</b> <small>Conecta la cuenta bancaria del local con Stripe. Las propinas llegarán a tu banco cada lunes.</small></div>
      ${a.connected ? '<span class="tag">✓ Conectada</span>' : `<form method="post" action="/panel/locales/${venue.id}/stripe"><button class="btn sm" ${a.setupPaid ? '' : 'disabled'}>${a.started ? 'Completar datos' : 'Conectar'}${a.demo ? ' (demo)' : ''}</button></form>`}</li>` : ''}
  </ol>
  <small>Hasta que el local esté activo, el enlace NFC muestra "local no activo".</small>
</section>`}
<section class="grid4">
  <div class="card stat hl"><small>Bote por repartir</small><b>${eur(pool)}</b><small>${members.length} personas · ${eur(share)} cada una</small></div>
  ${st('Hoy', stats.today)}${st('Últimos 7 días', stats.week)}${st('Este mes', stats.month)}
</section>
<section class="grid2">
  <div class="card center">
    <h3>Etiqueta NFC / QR del bote</h3>
    <img class="qr" src="${qrDataUrl}" alt="Código QR del bote">
    <p><code>${esc(boteUrl)}</code></p>
    <div class="row wrap center">
      <button class="btn sm" data-nfc="${esc(boteUrl)}">Grabar en etiqueta NFC</button>
      <button class="btn sm ghost" data-copy="${esc(boteUrl)}">Copiar enlace</button>
      <a class="btn sm ghost" href="/panel/locales/${venue.id}/qr.png" download="bote-${esc(venue.slug)}.png">Descargar QR</a>
    </div>
    <p class="muted" id="nfcMsg">Este enlace lleva directo a elegir 2, 3, 5 € u otra cantidad. La grabación NFC funciona en Chrome para Android; en iPhone usa la app NFC Tools con este enlace.</p>
    <small>Si prefieres que el cliente pueda elegir a una persona concreta: <a href="${esc(chooseUrl)}" target="_blank">${esc(chooseUrl)}</a></small>
  </div>
  <div class="card">
    <h3>Repartir el bote</h3>
    <p>Reparte ${eur(pool)} a partes iguales entre las ${members.length} personas del equipo (${eur(share)} cada una). Los céntimos sobrantes se quedan en el bote.</p>
    <form method="post" action="/panel/locales/${venue.id}/repartir"><input type="hidden" name="from" value="local"><button class="btn" ${share <= 0 ? 'disabled' : ''}>Repartir ahora</button></form>
    <h4>Equipo</h4>
    <ul class="feed">${members.map((m) => `<li><div><b>${esc(m.name)}</b><small>${esc(m.title)}</small></div></li>`).join('')}</ul>
    <small>Para añadir a alguien, que cree su cuenta y se una con el código <b>${esc(venue.join_code)}</b>.</small>
    ${payouts.length ? `<h4>Repartos anteriores</h4><ul class="feed">${payouts.map((p) => `<li><div><b>${eur(p.total)}</b><small>${when(p.created_at)} · ${p.n} personas · ${eur(p.share)} cada una</small></div></li>`).join('')}</ul>` : ''}
  </div>
</section>
<section class="card">
  <small>Gastos de gestión por propina: pago con tarjeta (≈${'1,5 % + 0,25 €'}) + plataforma ${String(a.fee.pct).replace('.', ',')} % + ${eur(a.fee.fixed)}. Si el cliente marca "añadir gastos", al equipo le llega el 100 %.${a.stripeDash ? ` <form method="post" action="/panel/locales/${venue.id}/stripe/panel" class="inline"><button class="link">Ver mis ingresos en Stripe</button></form>` : ''}</small>
  <div class="row"><h3>Propinas recibidas</h3><a class="btn sm ghost" style="flex:0 0 auto" href="/panel/locales/${venue.id}/propinas.csv">Descargar Excel (CSV)</a></div>
  <small>Total histórico: <b>${eur(stats.all.s)}</b> en ${stats.all.c} propinas. Importes netos que entran al bote.</small>
  ${tips.length ? `<ul class="feed">${tips.map((t) => `<li><div><b>${eur(t.net)}</b><small>${when(t.paid_at)}${t.payer_name ? ' · ' + esc(t.payer_name) : ''}</small></div>
    <div class="r">${stars(t.rating)}</div>${t.message ? `<p class="msg">“${esc(t.message)}”</p>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted">Aún no hay propinas en el bote. Graba la etiqueta NFC y ponla en la barra o en las mesas.</p>'}
</section>`, { user });
}

const venueInactive = (v) => layout(v.name, `
<section class="tip">
  <div class="avatar">🍽️</div>
  <h1>${esc(v.name)}</h1>
  <p>Este local todavía no está activo para recibir propinas.</p>
  <p class="muted">Gracias por querer dejar propina. Vuelve a intentarlo en unos días.</p>
</section>`, { bare: true });

// Panel de la plataforma: cuotas de alta y comisiones cobradas.
function platformAdmin({ user, venues, month, all, setup, config }) {
  return layout('Plataforma', `
<h1>Plataforma</h1>
<p class="muted">${config.demo ? '🧪 Modo demo' : config.live ? '🟢 Stripe en modo real' : '🧪 Stripe en modo prueba'} · Comisión ${String(config.pct).replace('.', ',')} % + ${eur(config.fixed)} por propina · Alta ${eur(config.setup)} · Stripe Connect ${config.connect ? 'activado' : 'desactivado'}</p>
<section class="grid4">
  <div class="card stat hl"><small>Comisiones este mes</small><b>${eur(month.f)}</b><small>${month.n} propinas · ${eur(month.vol)}</small></div>
  <div class="card stat"><small>Comisiones totales</small><b>${eur(all.f)}</b><small>${all.n} propinas · ${eur(all.vol)}</small></div>
  <div class="card stat"><small>Cuotas de alta cobradas</small><b>${eur(setup.s)}</b><small>${setup.c} locales</small></div>
  <div class="card stat"><small>Ingresos totales</small><b>${eur(all.f + setup.s)}</b><small>Antes de costes de Stripe</small></div>
</section>
<section class="card">
  <h3>Locales</h3>
  <ul class="feed">${venues.map((v) => `<li><div><b>${esc(v.name)}</b><small>${esc(v.owner_email)} · ${v.n} propinas · ${eur(v.volume)} · comisión ${eur(v.fees)}</small></div>
    <div class="row wrap">${v.setup_paid_at ? '<span class="tag">alta ✓</span>' : '<span class="tag">alta pendiente</span>'}${v.charges_enabled ? '<span class="tag">cobro ✓</span>' : '<span class="tag">sin cuenta</span>'}</div></li>`).join('') || '<p class="muted">Aún no hay locales.</p>'}</ul>
</section>`, { user });
}

const venuePage = (venue, members) => layout(venue.name, `
<section class="tip">
  <div class="avatar">🍽️</div>
  <h1>${esc(venue.name)}</h1>
  <p class="muted">¿A quién quieres dejar propina?</p>
  <a class="btn big" href="/v/${esc(venue.slug)}/bote">Bote común del equipo</a>
  <div class="people">${members.map((m) => `<a class="person" href="/t/${esc(m.handle)}"><span class="avatar sm" style="background:${esc(m.color)}">${initials(m.name)}</span><span><b>${esc(m.name)}</b><small>${esc(m.title)}</small></span></a>`).join('')}</div>
</section>`, { bare: true });

const printCard = (user, qrDataUrl, tipUrl) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Tarjeta</title><link rel="stylesheet" href="/style.css"></head>
<body class="print"><div class="pcard"><div class="logo"><span class="dot">●●</span> Tap-Tap Tips</div>
<img src="${qrDataUrl}" alt="QR"><h2>${esc(user.name)}</h2><p>${esc(user.title)}</p>
<p class="muted">Escanea o acerca tu móvil para dejar propina</p><small>${esc(tipUrl)}</small></div>
<script>window.onload=()=>window.print()</script></body></html>`;

const notFound = () => layout('No encontrado', '<section class="narrow card center"><h2>No encontrado</h2><p>Este enlace no existe.</p><a class="btn" href="/">Inicio</a></section>');

module.exports = { landing, authForm, tipPage, demoCheckout, thanks, dashboard, venueAdmin, venueInactive, platformAdmin, venuePage, printCard, notFound, eur };
