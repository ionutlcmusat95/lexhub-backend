const express = require('express');
const { body, param, validationResult } = require('express-validator');
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });
  next();
}

// GET /consultants — listă publică (activi și verificați)
router.get('/', async (req, res, next) => {
  try {
    const { domain, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let q = supabase
      .from('v_consultants_available')
      .select('*', { count: 'exact' });

    if (domain) q = q.eq('domain', domain);

    q = q.range(offset, offset + parseInt(limit) - 1);
    const { data, error, count } = await q;
    if (error) throw error;
    res.json({ data, total: count });
  } catch (err) { next(err); }
});

// GET /consultants/:id — profil public complet
router.get('/:id', param('id').isUUID(), validate, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('consultants')
      .select('*, user:user_id(full_name, avatar_url)')
      .eq('id', req.params.id)
      .eq('is_active', true)
      .eq('is_verified', true)
      .single();
    if (error || !data) return res.status(404).json({ error: 'Consultant negăsit.' });
    res.json(data);
  } catch (err) { next(err); }
});

// PATCH /consultants/:id — actualizare profil (consultantul propriu sau admin)
router.patch('/:id',
  authenticate,
  param('id').isUUID(),
  [
    body('bio').optional().isLength({ max: 2000 }),
    body('specialization').optional().isLength({ min: 3, max: 200 }),
    body('hourly_rate').optional().isFloat({ min: 0 }),
    body('years_experience').optional().isInt({ min: 0, max: 60 }),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { data: existing } = await supabase.from('consultants').select('user_id').eq('id', req.params.id).single();
      if (!existing) return res.status(404).json({ error: 'Consultant negăsit.' });
      if (req.user.role !== 'admin' && existing.user_id !== req.user.id) {
        return res.status(403).json({ error: 'Acces interzis.' });
      }
      const allowed = ['bio', 'specialization', 'hourly_rate', 'years_experience', 'badge_number'];
      const update = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
      const { data, error } = await supabase.from('consultants').update(update).eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (err) { next(err); }
  }
);

// POST /consultants/:id/verify — admin aprobă consultant
router.post('/:id/verify',
  authenticate,
  requireRole('admin'),
  param('id').isUUID(),
  validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('consultants')
        .update({ is_verified: true })
        .eq('id', req.params.id)
        .select().single();
      if (error) throw error;
      res.json(data);
    } catch (err) { next(err); }
  }
);

module.exports = router;
