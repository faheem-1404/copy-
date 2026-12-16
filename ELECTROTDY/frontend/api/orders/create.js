// An authoritative stock and reservation contract is required before this route can accept writes.
export default function createOrderHandler(req, res) {
  const allowed = req.method === 'POST';
  res.statusCode = allowed ? 503 : 405;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (!allowed) res.setHeader('Allow', 'POST');
  res.end(JSON.stringify({ error: {
    code: allowed ? 'order_creation_disabled' : 'method_not_allowed',
    message: allowed ? 'Core inventory reservation is unavailable.' : 'Use POST.',
  } }));
}
