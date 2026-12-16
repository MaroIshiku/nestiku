let csrfToken = '';

let generation = 0;
export function resetApi() {
  generation++;
  csrfToken = '';
}

export async function api(url, options = {}) {
  const started = generation;
  const method = options.method || 'GET';
  const headers = options.body ? { 'Content-Type': 'application/json' } : {};
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(20000),
    credentials: 'same-origin',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  }).catch(error => {
    const reason = error.name === 'TimeoutError' ? 'Request timed out.' : 'Connection interrupted.';
    const hint = method === 'GET' ? 'Check your connection and try again.' : 'Could not confirm the change. Check your connection before retrying.';
    throw new Error(reason + ' ' + hint);
  });
  const data = await response.json().catch(() => null);
  if (generation !== started) throw new Error('Session changed.');
  if (!data) throw new Error('Unexpected response. Try again.');
  if (data.code === 'AUTH_REQUIRED') window.dispatchEvent(new Event('sessionexpired'));
  if (!response.ok) {
    const error = new Error(data.message || data.error || `HTTP ${response.status}`);
    error.code = data.code || 'HTTP_ERROR';
    error.requestId = data.requestId || response.headers.get('X-Request-ID') || '';
    throw error;
  }
  if (typeof data.csrfToken === 'string') csrfToken = data.csrfToken;
  if (url === '/api/logout') csrfToken = '';
  return data;
}
