const express = require('express');
const { query, param, body, validationResult } = require('express-validator');
const supabase = require('../lib/supabase');
const { log } = require('../lib/audit');
const { authenticate, requireRole } = require('../middleware/auth');
const emailSvc = require('../services/email');

const router = express.Router();
router.use(authenticate, requireRole('admin'));

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });
  next();
}

// ── GET /admin/stats — statistici globale pentru dashboard admin
router.get('/stats', async (req, res, next) => {
  try {
    const [
      { count: totalRequests },
      { count: openRequests },
      { count: totalUsers },
      { count: totalConsultants },
      { count: totalPayments },
      { data: byDomain },
      { data: byStatus },
      { data: recentRequests },
    ] = await Promise.all([
      supabase.from('requests').select('*', { count: 'exact', head: true }),
      supabase.from('requests').select('*', { count: 'exact', head: true }).in('status', ['nou','alocat','confirmat','in_progres']),
      supabase.from('users').select('*', { count: 'exact', head: true }),
      supabase.from('consultants').select('*', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('payments').select('*', { count: 'exact', head: true }).eq('status', 'platit'),
      // Grupare pe domeniu - PostgreSQL RPC
      supabase.rpc('count_by_domain').catch(() => ({ data: [] })),
      supabase.rpc('count_by_status').catch(() => ({ data: [] })),
      supabase.from('v_requests_full')
        .select('id,subject,domain,status,client_name,consultant_name,created_at')
        .order('created_at', { ascending: false })
        .limit(10),
    ]);

    res.json({
      totals: { requests: totalRequests, openRequests, users: totalUsers, consultants: totalConsultants, payments: totalPayments },
      byDomain: byDomain || [],
      byStatus: byStatus || [],
      recentRequests: recentRequests || [],
    });
  } catch (err) { next(err); }
});

// ── GET /admin/requests — toate cererile cu filtrare avansată
router.get('/requests', [
  query('status').optional(),
  query('domain').optional(),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('search').optional().isLength({ max: 200 }),
], validate, async (req, res, next) => {
  try {
    const { status, domain, page = 1, limit = 30, search } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let q = supabase.from('v_requests_full').select('*', { count: 'exact' });
    if (status) q = q.eq('status', status);
    if (domain) q = q.eq('domain', domain);
    if (search) q = q.or(`subject.ilike.%${search}%,client_name.ilike.%${search}%,consultant_name.ilike.%${search}%`);
    q = q.order('created_at', { ascending: false }).range(offset, offset + parseInt(limit) - 1);

    const { data, error, count } = await q;
    if (error) throw error;
    res.json({ data, total: count, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { next(err); }
});

// ── GET /admin/users — toți utilizatorii
router.get('/users', async (req, res, next) => {
  try {
    const { role, page = 1, limit = 30 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    let q = supabase.from('users').select('*', { count: 'exact' });
    if (role) q = q.eq('role', role);
    q = q.order('created_at', { ascending: false }).range(offset, offset + parseInt(limit) - 1);
    const { data, error, count } = await q;
    if (error) throw error;
    res.json({ data, total: count });
  } catch (err) { next(err); }
});

// ── PATCH /admin/users/:id/role — schimbare rol
router.patch('/users/:id/role',
  param('id').isUUID(),
  body('role').isIn(['client', 'consultant', 'admin']),
  validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('users').update({ role: req.body.role }).eq('id', req.params.id).select().single();
      if (error) throw error;
      await log('admin.role_changed', { userId: req.user.id, payload: { target: req.params.id, role: req.body.role }, ip: req.ip });
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── PATCH /admin/users/:id/deactivate — dezactivare cont
router.patch('/users/:id/deactivate',
  param('id').isUUID(), validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('users').update({ is_active: false }).eq('id', req.params.id).select().single();
      if (error) throw error;
      await log('admin.user_deactivated', { userId: req.user.id, payload: { target: req.params.id }, ip: req.ip });
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── GET /admin/consultants/pending — consultanți neaprobați
router.get('/consultants/pending', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('consultants')
      .select('*, user:user_id(full_name, email, phone, created_at)')
      .eq('is_verified', false)
      .eq('is_active', true)
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json(data);
  } catch (err) { next(err); }
});

// ── POST /admin/consultants/:id/verify — aprobare consultant
router.post('/consultants/:id/verify',
  param('id').isUUID(), validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('consultants')
        .update({ is_verified: true })
        .eq('id', req.params.id)
        .select('*, user:user_id(full_name, email)')
        .single();
      if (error) throw error;

      if (data?.user?.email) {
        await emailSvc.contAprobat({ to: data.user.email, consultantName: data.user.full_name });
      }
      await log('admin.consultant_verified', { userId: req.user.id, payload: { consultantId: req.params.id }, ip: req.ip });
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── POST /admin/requests/:id/assign — alocare manuală consultant
router.post('/requests/:id/assign',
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
      await log('admin.manual_assign', {
        userId: req.user.id,
        requestId: req.params.id,
        payload: { consultant_id: req.body.consultant_id },
        ip: req.ip,
      });
      res.json(data);
    } catch (err) { next(err); }
  }
);

// ── GET /admin/audit — ultimele 200 acțiuni din log
router.get('/audit', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('audit_log')
      .select('*, user:user_id(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    res.json(data);
  } catch (err) { next(err); }
});

// ── GET /admin/reviews — toate recenziile (include ascunse)
router.get('/reviews', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('reviews')
      .select('*, client:client_id(full_name), consultant:consultant_id(user_id(full_name))')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (err) { next(err); }
});

// ── PATCH /admin/reviews/:id/hide — ascunde recenzie
router.patch('/reviews/:id/hide',
  param('id').isUUID(), validate,
  async (req, res, next) => {
    try {
      const { data, error } = await supabase
        .from('reviews').update({ is_published: false }).eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (err) { next(err); }
  }
);

module.exports = router;
