const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const supabase = require('../lib/supabase');
const { log } = require('../lib/audit');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ errors: errors.array() });
  }
  next();
}

// ── GET /requests  ── listă cereri (filtrate după rol)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { status, domain, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let q = supabase.from('v_requests_full').select('*', { count: 'exact' });

    if (req.user.role === 'client') {
      q = q.eq('client_id', req.user.id);
    } else if (req.user.role === 'consultant') {
      const { data: cons } = await supabase
        .from('consultants')
        .select('id')
        .eq('user_id', req.user.id);
      const ids = (cons || []).map(c => c.id);
      if (ids.length) q = q.in('consultant_id', ids);
      else return res.json({ data: [], total: 0 });
    }

    if (status) q = q.eq('status', status);
    if (domain) q = q.eq('domain', domain);

    q = q.order('created_at', { ascending: false }).range(offset, offset + parseInt(limit) - 1);

    const { data, error, count } = await q;
    if (error) throw error;
    res.json({ data, total: count, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { next(err); }
});

// ── GET /requests/:id ── detaliu cerere
router.get('/:id',
  authenticate,
  param('id').isUUID(),
  validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('v_requests_full')
        .select('*')
        .eq('id', req.params.id)
        .single();
      if (error || !data) return res.status(404).json({ error: 'Cererea nu există.' });

      if (req.user.role === 'client' && data.client_id !== req.user.id) {
        return res.status(403).json({ error: 'Acces interzis.' });
      }
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── POST /requests ── creare cerere nouă
router.post('/',
  authenticate,
  requireRole('client', 'admin'),
  [
    body('domain').isIn(['juridic', 'financiar', 'hr']),
    body('subject').trim().isLength({ min: 5, max: 200 }),
    body('description').trim().isLength({ min: 20, max: 5000 }),
    body('contact_method').optional().isIn(['email', 'telefon', 'videoconferinta']),
    body('requester_type').optional().isIn(['persoana_fizica','pfa','srl_sa','institutie_publica','ong']),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { domain, subject, description, contact_method, requester_type } = req.body;

      const { data, error } = await supabase.from('requests').insert({
        client_id: req.user.id,
        domain,
        subject,
        description,
        contact_method: contact_method || 'email',
        requester_type: requester_type || 'persoana_fizica',
        status: 'nou',
      }).select().single();

      if (error) throw error;

      await log('request.created', {
        userId: req.user.id,
        requestId: data.id,
        payload: { domain, subject },
        ip: req.ip,
      });

      // Declanșează matching async
      matchConsultant(data.id, domain).catch(console.error);

      res.status(201).json(data);
    } catch (err) { next(err); }
  }
);

// ── PATCH /requests/:id/status ── schimbare status
router.patch('/:id/status',
  authenticate,
  param('id').isUUID(),
  body('status').isIn(['confirmat','in_progres','finalizat','anulat','respins']),
  validate,
  async (req, res, next) => {
    try {
      const { data: existing, error: fetchErr } = await supabase
        .from('requests').select('*').eq('id', req.params.id).single();
      if (fetchErr || !existing) return res.status(404).json({ error: 'Cererea nu există.' });

      const { status } = req.body;
      const allowedTransitions = {
        client: { nou: ['anulat'], alocat: ['anulat'], confirmat: ['anulat'] },
        consultant: { alocat: ['confirmat','respins'], confirmat: ['in_progres'], in_progres: ['finalizat'] },
        admin: { nou: ['alocat','anulat'], alocat: ['confirmat','respins','anulat'], confirmat: ['in_progres','anulat'], in_progres: ['finalizat','anulat'] },
      };

      const allowed = allowedTransitions[req.user.role]?.[existing.status] || [];
      if (!allowed.includes(status)) {
        return res.status(422).json({ error: `Tranziția ${existing.status} → ${status} nu este permisă.` });
      }

      const update = { status };
      if (status === 'finalizat') update.resolved_at = new Date().toISOString();

      const { data, error } = await supabase
        .from('requests').update(update).eq('id', req.params.id).select().single();
      if (error) throw error;

      await log('status.changed', {
        userId: req.user.id,
        requestId: req.params.id,
        payload: { from: existing.status, to: status },
        ip: req.ip,
      });

      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── POST /requests/:id/assign ── alocare manuală consultant (admin)
router.post('/:id/assign',
  authenticate,
  requireRole('admin'),
  param('id').isUUID(),
  body('consultant_id').isUUID(),
  validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('requests')
        .update({ consultant_id: req.body.consultant_id, status: 'alocat' })
        .eq('id', req.params.id)
        .select().single();
      if (error) throw error;

      await log('request.assigned', {
        userId: req.user.id,
        requestId: req.params.id,
        payload: { consultant_id: req.body.consultant_id },
        ip: req.ip,
      });

      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── Matching Engine ── alocă automat consultantul cu cel mai bun rating și cele mai puține cereri active
async function matchConsultant(requestId, domain) {
  const { data: candidates } = await supabase
    .from('v_consultants_available')
    .select('id, active_requests_count, rating_avg')
    .eq('domain', domain)
    .order('active_requests_count', { ascending: true })
    .order('rating_avg', { ascending: false })
    .limit(1);

  if (!candidates?.length) return;

  const best = candidates[0];
  await supabase.from('requests').update({
    consultant_id: best.id,
    status: 'alocat',
  }).eq('id', requestId);

  await log('request.auto_assigned', {
    requestId,
    payload: { consultant_id: best.id, domain },
  });
}

module.exports = router;
