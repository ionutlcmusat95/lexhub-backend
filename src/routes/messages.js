const express = require('express');
const { body, param, validationResult } = require('express-validator');
const supabase = require('../lib/supabase');
const { log } = require('../lib/audit');
const { authenticate } = require('../middleware/auth');

const router = express.Router({ mergeParams: true });

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });
  next();
}

async function canAccessRequest(userId, userRole, requestId) {
  if (userRole === 'admin') return true;
  const { data } = await supabase.from('requests').select('client_id, consultant_id').eq('id', requestId).single();
  if (!data) return false;
  if (data.client_id === userId) return true;
  const { data: cons } = await supabase.from('consultants').select('id').eq('user_id', userId);
  return (cons || []).some(c => c.id === data.consultant_id);
}

// GET /requests/:requestId/messages
router.get('/', authenticate, param('requestId').isUUID(), validate, async (req, res, next) => {
  try {
    const ok = await canAccessRequest(req.user.id, req.user.role, req.params.requestId);
    if (!ok) return res.status(403).json({ error: 'Acces interzis.' });

    const { data, error } = await supabase
      .from('messages')
      .select('*, sender:sender_id(full_name, role, avatar_url)')
      .eq('request_id', req.params.requestId)
      .order('sent_at', { ascending: true });

    if (error) throw error;

    // Marchează ca citite mesajele altor utilizatori
    await supabase.from('messages')
      .update({ is_read: true })
      .eq('request_id', req.params.requestId)
      .neq('sender_id', req.user.id)
      .eq('is_read', false);

    res.json(data);
  } catch (err) { next(err); }
});

// POST /requests/:requestId/messages
router.post('/',
  authenticate,
  param('requestId').isUUID(),
  body('content').trim().isLength({ min: 1, max: 10000 }),
  validate,
  async (req, res, next) => {
    try {
      const ok = await canAccessRequest(req.user.id, req.user.role, req.params.requestId);
      if (!ok) return res.status(403).json({ error: 'Acces interzis.' });

      const { data, error } = await supabase.from('messages').insert({
        request_id: req.params.requestId,
        sender_id: req.user.id,
        content: req.body.content,
      }).select('*, sender:sender_id(full_name, role, avatar_url)').single();

      if (error) throw error;

      await log('message.sent', {
        userId: req.user.id,
        requestId: req.params.requestId,
        ip: req.ip,
      });

      res.status(201).json(data);
    } catch (err) { next(err); }
  }
);

module.exports = router;
