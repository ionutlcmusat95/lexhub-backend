const express = require('express');
const { body, param, validationResult } = require('express-validator');
const supabase = require('../lib/supabase');
const { log } = require('../lib/audit');
const { authenticate, requireRole } = require('../middleware/auth');

// ── REVIEWS ──────────────────────────────────────────────────
const reviews = express.Router();
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });
  next();
}

reviews.post('/',
  authenticate,
  requireRole('client'),
  [
    body('request_id').isUUID(),
    body('rating').isInt({ min: 1, max: 5 }),
    body('comment').optional().trim().isLength({ max: 1000 }),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { request_id, rating, comment } = req.body;
      const { data: req_ } = await supabase
        .from('requests')
        .select('client_id, consultant_id, status')
        .eq('id', request_id).single();

      if (!req_) return res.status(404).json({ error: 'Cererea nu există.' });
      if (req_.client_id !== req.user.id) return res.status(403).json({ error: 'Acces interzis.' });
      if (req_.status !== 'finalizat') return res.status(422).json({ error: 'Cererea nu este finalizată.' });

      const { data, error } = await supabase.from('reviews').insert({
        request_id, rating, comment,
        client_id: req.user.id,
        consultant_id: req_.consultant_id,
      }).select().single();
      if (error) throw error;

      await log('review.added', { userId: req.user.id, requestId: request_id, payload: { rating } });
      res.status(201).json(data);
    } catch (err) { next(err); }
  }
);

reviews.get('/consultant/:consultantId',
  param('consultantId').isUUID(), validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('reviews')
        .select('rating, comment, created_at, client:client_id(full_name)')
        .eq('consultant_id', req.params.consultantId)
        .eq('is_published', true)
        .order('created_at', { ascending: false });
      if (error) throw error;
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── DOCUMENTS ─────────────────────────────────────────────────
const documents = express.Router();

documents.get('/request/:requestId',
  authenticate,
  param('requestId').isUUID(), validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('documents')
        .select('*')
        .eq('request_id', req.params.requestId)
        .order('uploaded_at', { ascending: false });
      if (error) throw error;
      res.json(data);
    } catch (err) { next(err); }
  }
);

documents.post('/',
  authenticate,
  [
    body('request_id').isUUID(),
    body('file_name').trim().notEmpty(),
    body('file_url').isURL(),
    body('file_type').notEmpty(),
    body('file_size_kb').optional().isInt({ min: 0 }),
  ],
  validate,
  async (req, res, next) => {
    try {
      const { request_id, file_name, file_url, file_type, file_size_kb, description } = req.body;
      const { data, error } = await supabase.from('documents').insert({
        request_id, file_name, file_url, file_type, file_size_kb,
        description: description || null,
        uploaded_by: req.user.id,
      }).select().single();
      if (error) throw error;
      await log('document.uploaded', { userId: req.user.id, requestId: request_id, payload: { file_name } });
      res.status(201).json(data);
    } catch (err) { next(err); }
  }
);

module.exports = { reviews, documents };
