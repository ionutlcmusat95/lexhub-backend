const axios = require('axios');
const crypto = require('crypto');
const supabase = require('../lib/supabase');
const { log } = require('../lib/audit');
const email = require('./email');

// ── NETOPIA v2 ────────────────────────────────────────────────
// Env vars necesare:
// NETOPIA_API_KEY=...
// NETOPIA_SIGNATURE=...       (cheia de semnătură din cont merchant)
// NETOPIA_SANDBOX=true/false

const NETOPIA_BASE = process.env.NETOPIA_SANDBOX === 'true'
  ? 'https://secure.sandbox.netopia-payments.com'
  : 'https://secure.mobilpay.ro';

async function createNetopiaOrder({ requestId, clientId, amount, currency = 'RON', description, returnUrl, notifyUrl }) {
  const orderId = `LXH-${requestId.split('-')[0].toUpperCase()}-${Date.now()}`;

  const payload = {
    config: {
      emailTemplate: 'confirm',
      notifyUrl,
      redirectUrl: returnUrl,
      language: 'ro',
    },
    payment: {
      options: { installments: 0, bonus: 0 },
      instrument: { type: 'card' },
      data: {
        BROWSER_USER_AGENT: 'LexHub/1.0',
        OS: 'server',
      },
    },
    order: {
      ntpID: '',
      posSignature: process.env.NETOPIA_SIGNATURE,
      dateTime: new Date().toISOString(),
      description,
      orderID: orderId,
      amount,
      currency,
      billing: { email: '', phone: '', firstName: '', lastName: '', city: '', country: 642, state: '', postalCode: '', details: '' },
      shipping: { email: '', phone: '', firstName: '', lastName: '', city: '', country: 642, state: '', postalCode: '', details: '' },
      products: [{ name: description, code: requestId, category: 'consultanta', price: amount, vat: 19 }],
      installments: { selected: 0, available: [0] },
      data: {},
    },
  };

  const { data } = await axios.post(`${NETOPIA_BASE}/payment/card/start`, payload, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: process.env.NETOPIA_API_KEY,
    },
  });

  // Salvăm plata în DB cu status 'in_asteptare'
  await supabase.from('payments').upsert({
    request_id: requestId,
    client_id: clientId,
    amount,
    currency,
    status: 'in_asteptare',
    provider: 'netopia',
    provider_ref: orderId,
  });

  return {
    paymentUrl: data.payment?.paymentURL || data.redirectUrl,
    orderId,
  };
}

// ── STRIPE ────────────────────────────────────────────────────
// Env: STRIPE_SECRET_KEY=sk_live_...
// Stripe este opțional — folosit pentru clienți internaționali

async function createStripeSession({ requestId, clientId, amount, currency = 'ron', description, successUrl, cancelUrl }) {
  const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

  const session = await stripe.checkout.sessions.create({
    payment_method_types: ['card'],
    line_items: [{
      price_data: {
        currency,
        product_data: { name: description },
        unit_amount: Math.round(amount * 100), // Stripe folosește bani (cenți)
      },
      quantity: 1,
    }],
    mode: 'payment',
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: { requestId, clientId },
  });

  await supabase.from('payments').upsert({
    request_id: requestId,
    client_id: clientId,
    amount,
    currency: currency.toUpperCase(),
    status: 'in_asteptare',
    provider: 'stripe',
    provider_ref: session.id,
  });

  return { paymentUrl: session.url, sessionId: session.id };
}

// ── WEBHOOK Netopia ───────────────────────────────────────────
async function handleNetopiaWebhook(req, res) {
  try {
    const { ntpID, orderID, amount, currency, status, errorCode, errorMessage } = req.body;

    const paid = status === 'confirmed' || status === 'paid' || errorCode === '0';
    const newStatus = paid ? 'platit' : (status === 'canceled' ? 'rambursat' : 'esuat');

    const { data: payment } = await supabase
      .from('payments')
      .update({ status: newStatus, provider_ref: ntpID || orderID, paid_at: paid ? new Date().toISOString() : null })
      .eq('provider_ref', orderID)
      .select('*, request:request_id(subject, client_id, client:client_id(email, full_name))')
      .single();

    if (payment && paid) {
      await log('payment.confirmed', { requestId: payment.request_id, payload: { amount, currency, ntpID } });
      if (payment.request?.client) {
        await email.platitaConfirmata({
          to: payment.request.client.email,
          clientName: payment.request.client.full_name,
          amount, currency,
          invoiceUrl: null,
          requestId: payment.request_id,
          subject: payment.request.subject,
        });
      }
    }

    res.status(200).send('OK');
  } catch (err) {
    console.error('[NETOPIA WEBHOOK]', err);
    res.status(500).send('ERROR');
  }
}

// ── WEBHOOK Stripe ────────────────────────────────────────────
async function handleStripeWebhook(req, res) {
  const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const { requestId } = session.metadata;

    await supabase.from('payments').update({
      status: 'platit',
      paid_at: new Date().toISOString(),
    }).eq('provider_ref', session.id);

    await log('payment.confirmed', { requestId, payload: { sessionId: session.id } });
  }

  res.json({ received: true });
}

module.exports = {
  createNetopiaOrder,
  createStripeSession,
  handleNetopiaWebhook,
  handleStripeWebhook,
};
