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
    throw Object.assign(new Error(reason + ' ' + hint), {code:'UNCONFIRMED'});
  });
  const data = await response.json().catch(() => null);
  if (generation !== started) throw new Error('Session changed.');
  if (!data) throw Object.assign(new Error('Unexpected response. Check whether your change was saved.'),{code:'UNCONFIRMED'});
  if (data.code === 'AUTH_REQUIRED') window.dispatchEvent(new Event('sessionexpired'));
  if (!response.ok) {
    const error = new Error(data.message || data.error || `HTTP ${response.status}`);
    error.code = data.code || 'HTTP_ERROR';
    error.requestId = data.requestId || response.headers.get('X-Request-ID') || '';
    if (error.code === 'CSRF_INVALID' && method !== 'GET') {
      error.message='Your session changed in another tab. Check your edits and try again.';
      await api('/api/bootstrap').catch(() => {});
    }
    throw error;
  }
  if (typeof data.csrfToken === 'string') csrfToken = data.csrfToken;
  if (url === '/api/logout') csrfToken = '';
  if (method === 'PUT' && ['/api/admin/links','/api/admin/settings','/api/admin/credentials'].includes(url)) {
    window.dispatchEvent(new Event('dashboardchange'));
  }
  return data;
}
