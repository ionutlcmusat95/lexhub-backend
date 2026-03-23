const supabase = require('../lib/supabase');

async function log(action, { userId, requestId, payload, ip, userAgent } = {}) {
  await supabase.from('audit_log').insert({
    user_id: userId || null,
    request_id: requestId || null,
    action,
    payload: payload || null,
    ip_address: ip || null,
    user_agent: userAgent || null,
  });
}

module.exports = { log };
