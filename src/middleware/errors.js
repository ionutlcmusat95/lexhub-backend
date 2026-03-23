function errorHandler(err, req, res, next) {
  console.error(`[${new Date().toISOString()}] ERROR:`, err);
  const status = err.status || 500;
  res.status(status).json({
    error: err.message || 'Eroare internă de server.',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
}

function notFound(req, res) {
  res.status(404).json({ error: `Ruta ${req.method} ${req.path} nu există.` });
}

module.exports = { errorHandler, notFound };
