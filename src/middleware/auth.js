const supabase = require('../lib/supabase');

async function authenticate(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token lipsă sau invalid.' });
  }
  const token = auth.split(' ')[1];
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return res.status(401).json({ error: 'Sesiune expirată. Reconectează-te.' });
  }
  const { data: profile } = await supabase
    .from('users')
    .select('id, role, full_name, email')
    .eq('id', data.user.id)
    .single();
  req.user = profile || { id: data.user.id, role: 'client' };
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ error: 'Acces interzis.' });
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
