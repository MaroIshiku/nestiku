import { $ } from './js/dom.js';
import { api } from './js/api.js';
import { state } from './js/state.js';

export function feedback(scope, error) {
  if (error.code === 'AUTH_REQUIRED' || !scope?.isConnected) return;
  const message = error.message || 'Could not save. Try again.';
  let host = $('[data-error]', scope);
  if (!host) {
    host = document.createElement('div');
    host.dataset.error = '';
    host.setAttribute('role', 'alert');
    host.tabIndex = -1;
    scope.prepend(host);
  }
  host.textContent = message;
  if (error.requestId) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Request details';
    details.append(summary, error.code + ' · ' + error.requestId);
    host.append(details);
  }
  if (error.code === 'STALE_DATA') {
    const button = document.createElement('button');
    button.className = 'button tonal';
    button.type = 'button';
    button.textContent = 'Reload';
    button.onclick = () => location.reload();
    host.append(' ', button);
  }
  host.focus();
}

export function submission(handler) {
  return async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.getAttribute('aria-busy') === 'true') return;
    form.setAttribute('aria-busy', 'true');
    const button = $('[type="submit"]', form);
    if (button) button.disabled = true;
    $('[data-error]', form)?.remove();
    try {
      await handler(event);
    } catch (error) {
      feedback(form, error);
    } finally {
      if (button) button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  };
}

export async function savePreferences(settings) {
  const body = { ...settings, revision: state.settingsRevision };
  const result = await api('/api/admin/settings', { method: 'PUT', body });
  state.settings = result.settings;
  state.settingsRevision = result.revision;
  return result.settings;
}

export function accountUpdate(data) {
  const changePassword = Boolean(data.password || data.passwordConfirm);
  if (changePassword && data.password !== data.passwordConfirm) throw new Error('New passwords do not match.');
  const { currentPassword, displayName, email, username } = data;
  return {
    currentPassword,
    displayName,
    email,
    username,
    changePassword,
    ...(changePassword ? { password: data.password, passwordConfirm: data.passwordConfirm } : {}),
  };
}
