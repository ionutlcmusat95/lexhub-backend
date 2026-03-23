const express = require('express');
const { body, validationResult } = require('express-validator');
const { authenticate, requireRole } = require('../middleware/auth');
const supabase = require('../lib/supabase');
const payments = require('../services/payments');

const router = express.Router();
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });
  next();
}

// POST /payments/initiate — client inițiază plata pentru o cerere finalizată
router.post('/initiate',
  authenticate,
  requireRole('client', 'admin'),
  [
    body('request_id').isUUID(),
    body('amount').isFloat({ min: 1 }),
    body('provider').isIn(['netopia', 'stripe']).optional(),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { request_id, amount, provider = 'netopia' } = req.body;
      const BASE = process.env.FRONTEND_URL || 'https://lexhub.ro';

      const { data: req_ } = await supabase
        .from('requests')
        .select('id, subject, client_id')
        .eq('id', request_id)
        .single();

      if (!req_) return res.status(404).json({ error: 'Cererea nu există.' });
      if (req_.client_id !== req.user.id) return res.status(403).json({ error: 'Acces interzis.' });

      let result;
      if (provider === 'stripe') {
        result = await payments.createStripeSession({
          requestId: request_id,
          clientId: req.user.id,
          amount,
          description: req_.subject,
          successUrl: `${BASE}/dashboard?payment=success&request=${request_id}`,
          cancelUrl: `${BASE}/dashboard?payment=cancel&request=${request_id}`,
        });
      } else {
        result = await payments.createNetopiaOrder({
          requestId: request_id,
          clientId: req.user.id,
          amount,
          description: req_.subject,
          returnUrl: `${BASE}/dashboard?payment=success&request=${request_id}`,
          notifyUrl: `${process.env.API_URL || 'https://api.lexhub.ro'}/api/payments/webhook/netopia`,
        });
      }

      res.json({ paymentUrl: result.paymentUrl });
    } catch (err) { next(err); }
  }
);

// GET /payments/request/:requestId — status plată pentru o cerere
router.get('/request/:requestId', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('payments')
      .select('id, amount, currency, status, provider, paid_at, invoice_url')
      .eq('request_id', req.params.requestId)
      .single();
    if (error) return res.status(404).json({ error: 'Nicio plată găsită.' });
    res.json(data);
  } catch (err) { next(err); }
});

// POST /payments/webhook/netopia — callback Netopia (fără autentificare)
router.post('/webhook/netopia', express.urlencoded({ extended: true }), payments.handleNetopiaWebhook);

// POST /payments/webhook/stripe — callback Stripe (raw body necesar)
router.post('/webhook/stripe', express.raw({ type: 'application/json' }), payments.handleStripeWebhook);

module.exports = router;
