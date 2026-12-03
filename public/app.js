// Interacciones del cliente: importes, comisión, copiar enlace y grabar NFC.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const eur = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });

  const form = $('#tipForm');
  if (form) {
    const fee = form.querySelector('[name=cover_fee]');
    const pct = Number(fee.dataset.pct), fixed = Number(fee.dataset.fixed);
    const ppct = Number(fee.dataset.ppct || 0), pfixed = Number(fee.dataset.pfixed || 0);
    // Igual que en el servidor: comisión de pago + comisión de la plataforma (sólo bote del local).
    const feeOf = (amt) => (amt ? Math.round(amt * pct / 100) + fixed + (ppct || pfixed ? Math.round(amt * ppct / 100) + pfixed : 0) : 0);
    const update = () => {
      const p = form.querySelector('[name=preset]:checked')?.value;
      $('#customWrap').classList.toggle('hidden', p !== 'custom');
      const amt = p === 'custom' ? Math.round(parseFloat(form.custom.value.replace(',', '.')) * 100) || 0 : Number(p);
      const f = feeOf(amt);
      $('#feeTxt').textContent = eur(f);
      const tot = eur(amt + (fee.checked ? f : 0));
      $('#payBtn').textContent = express ? (amt ? `Pagar ${tot} con tarjeta` : 'Pagar con tarjeta') : (amt ? `Dejar ${tot}` : 'Dejar propina');
    };
    const amountNow = () => {
      const p = form.querySelector('[name=preset]:checked')?.value;
      const amt = p === 'custom' ? Math.round(parseFloat(form.custom.value.replace(',', '.')) * 100) || 0 : Number(p);
      return { amt, total: amt ? amt + (fee.checked ? feeOf(amt) : 0) : 0 };
    };
    const express = $('#express');
    form.addEventListener('input', update);
    form.addEventListener('submit', () => { $('#payBtn').disabled = true; $('#payBtn').textContent = 'Procesando…'; });
    update();
    if (express && window.Stripe) setupExpress(form, express, amountNow);
  }

  // Apple Pay / Google Pay en un toque con Stripe Express Checkout Element.
  function setupExpress(form, box, amountNow) {
    const stripe = Stripe(box.dataset.pk, { locale: 'es' });
    const err = $('#payErr');
    const showErr = (m) => { err.textContent = m; err.classList.toggle('hidden', !m); };
    const elements = stripe.elements({ mode: 'payment', amount: Math.max(100, amountNow().total), currency: 'eur' });
    const ece = elements.create('expressCheckout', {
      buttonType: { applePay: 'tip', googlePay: 'pay' }, buttonHeight: 52,
      paymentMethods: { applePay: 'always', googlePay: 'always', link: 'never', paypal: 'never', amazonPay: 'never', klarna: 'never' },
    });
    ece.mount(box);
    ece.on('ready', ({ availablePaymentMethods }) => { if (!availablePaymentMethods) box.classList.add('hidden'); });
    form.addEventListener('input', () => { const { total } = amountNow(); if (total >= 100) elements.update({ amount: total }); });
    ece.on('click', (ev) => {
      const { amt } = amountNow();
      if (amt < 100) { showErr('Elige una cantidad de al menos 1 €.'); return; }
      showErr(''); ev.resolve();
    });
    ece.on('confirm', async (ev) => {
      const { error: submitError } = await elements.submit();
      if (submitError) return showErr(submitError.message);
      const fd = new FormData(form);
      const body = Object.fromEntries(fd.entries());
      body.cover_fee = fd.has('cover_fee'); body.kind = form.dataset.kind; body.slug = form.dataset.slug;
      const r = await fetch('/api/propina', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { ev.paymentFailed?.({ reason: 'fail' }); return showErr(j.error || 'No se pudo iniciar el pago.'); }
      const { error } = await stripe.confirmPayment({
        elements, clientSecret: j.clientSecret, redirect: 'if_required',
        confirmParams: { return_url: `${location.origin}/pago/${j.uid}/ok` },
      });
      if (error) return showErr(error.message);
      location.href = `/pago/${j.uid}/ok`;
    });
  }

  document.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) {
      const url = c.dataset.copy;
      if (navigator.share && matchMedia('(pointer:coarse)').matches) navigator.share({ title: 'Déjame propina', url }).catch(() => {});
      else { await navigator.clipboard.writeText(url); c.textContent = '¡Copiado!'; setTimeout(() => (c.textContent = 'Copiar enlace'), 1500); }
    }
    const n = e.target.closest('[data-nfc]');
    if (n) {
      const msg = $('#nfcMsg');
      if (!('NDEFReader' in window)) { msg.textContent = 'Este navegador no puede grabar NFC. Usa Chrome en Android, o NFC Tools en iPhone con tu enlace.'; return; }
      try {
        msg.textContent = 'Acerca la tarjeta NFC a la parte trasera del móvil…';
        await new NDEFReader().write({ records: [{ recordType: 'url', data: n.dataset.nfc }] });
        msg.textContent = '✅ Tarjeta grabada. ¡Ya puedes recibir propinas con un toque!';
      } catch (err) { msg.textContent = 'No se pudo grabar: ' + err.message; }
    }
  });
})();
