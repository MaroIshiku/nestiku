'use strict';

const crypto = require('crypto');
const dns = require('dns').promises;
const fs = require('fs').promises;
const net = require('net');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const packageInfo = require('../package.json');

const JsonStore = require('./storage');
const {
  SESSION_IDLE_AGE_MS,
  SESSION_MAX_AGE_MS,
  createSessionToken,
  hashSessionToken,
  hashPassword,
  needsPasswordRehash,
  setSessionSecret,
  timingSafeEqualString,
  verifyPassword,
} = require('./auth');

const APP = {
  id: 'nestiku',
  name: 'Nestiku',
  subtitle: 'Personal Startpage',
  description: 'Private startpage with search, weather, bookmarks and settings.',
  version: packageInfo.version,
  buildDate: process.env.NESTIKU_BUILD_DATE || 'development',
  gitSha: process.env.NESTIKU_GIT_SHA || 'development',
};

const SEARCH_ENGINES = {
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/', param: 'q', label: 'DDG' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search', param: 'query', label: 'SP' },
  brave: { name: 'Brave', url: 'https://search.brave.com/search', param: 'q', label: 'BRV' },
  kagi: { name: 'Kagi', url: 'https://kagi.com/search', param: 'q', label: 'KAGI' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search', param: 'q', label: 'ECO' },
  google: { name: 'Google', url: 'https://www.google.com/search', param: 'q', label: 'GGL' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search', param: 'q', label: 'BING' },
};

const DEFAULT_SETTINGS = {
  name: '',
  location: {
    latitude: 53.55073,
    longitude: 9.99302,
    name: 'Hamburg, Germany',
    timezone: 'Europe/Berlin',
  },
  weather: { enabled: true, unit: 'celsius', refreshMinutes: 30 },
  display: {
    linksPerPage: 6,
    gridPreset: '3x2',
    listPerPage: 6,
    linkView: 'grid',
    searchEngine: 'duckduckgo',
    theme: 'lavender',
    mode: 'system',
  },
};

const DEFAULT_LINKS = { links: [] };
const DEFAULT_AUTH = {
  username: '',
  displayName: '',
  email: '',
  passwordHash: null,
  setupCompleted: false,
  createdAt: null,
};
const THEMES = ['lavender', 'mint', 'sky', 'amber', 'rose', 'graphite'];
const MODES = ['system', 'light', 'dark'];
const PLACEHOLDER_PASSWORDS = new Set([
  'admin',
  'password',
  'passwort',
  'changeme',
  'change-me',
  '123456',
  '123456789',
  'ishiku',
  'nestiku',
]);

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = resolveListenHost(
  process.env.NESTIKU_BIND_ADDRESS || process.env.LISTEN_HOST || process.env.BIND_ADDRESS || process.env.HOST ||
    '0.0.0.0',
);
const DATA_DIR = process.env.NESTIKU_DATA_DIR || process.env.ISHIKU_DATA_DIR || process.env.DATA_DIR ||
  path.join(__dirname, '..', 'data');
const ICON_DIR = path.join(DATA_DIR, 'icons');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const COOKIE_NAME = 'nestiku_session';
const IS_PROD = process.env.NODE_ENV === 'production';
const FETCH_TIMEOUT_MS = parseInt(process.env.EXTERNAL_FETCH_TIMEOUT_MS || '5000', 10);
const ICON_MAX_BYTES = 1024 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;

const authStore = new JsonStore(path.join(DATA_DIR, 'auth.json'), DEFAULT_AUTH);
const linksStore = new JsonStore(path.join(DATA_DIR, 'links.json'), DEFAULT_LINKS);
const settingsStore = new JsonStore(path.join(DATA_DIR, 'settings.json'), DEFAULT_SETTINGS);
const sessionsStore = new JsonStore(path.join(DATA_DIR, 'sessions.json'), { sessions: [] });
const auditStore = new JsonStore(path.join(DATA_DIR, 'audit.json'), { events: [] });
const loginAttempts = new Map();

// Serialize full read-modify-write cycles, including checks against earlier revisions.
function serial() {
  let tail = Promise.resolve();
  return (work) => {
    const next = tail.then(work);
    tail = next.catch(() => {});
    return next;
  };
}

function revision(doc) {
  return crypto.createHash('sha256').update(JSON.stringify(doc)).digest('hex');
}

const accountChange = serial();
const sessionChange = serial();
const linkChange = serial();
const auditChange = serial();
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
app.use((req, res, next) => {
  req.requestId = clean(req.get('X-Request-ID'), 100) || crypto.randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
});
app.use(express.json({ limit: '512kb' }));
app.use(cookieParser());
app.use(securityHeaders);

app.get('/healthz', (_req, res) => res.json({ ok: true, app: APP.id }));
const checkHistories = [];
const recoverHistories = [];
app.get('/readyz', async (_req, res) => {
  try {
    await Promise.all([
      authStore.read(),
      linksStore.read().then((doc) => validateLinks(doc.links)),
      settingsStore.read().then((doc) => validatePreferences(doc)),
      ...checkHistories.map((check) => check()),
      sessionsStore.read(),
      fs.access(DATA_DIR, fs.constants.W_OK),
    ]);
    res.json({ ok: true, app: APP.id, data: 'ready' });
  } catch {
    res.status(503).json({ ok: false, data: 'not-ready' });
  }
});

app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), { maxAge: IS_PROD ? '1d' : 0 }));
app.use('/user-icons', requireAuth, express.static(ICON_DIR, { maxAge: '30d', etag: true }));
app.use('/user-icons', (_req, res) => res.sendStatus(404));
app.use(express.static(PUBLIC_DIR, {
  extensions: ['html'],
  maxAge: IS_PROD ? '1h' : 0,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
    if (/\.(js|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function dashboardData(settings, linksDoc) {
  const links = linksDoc.links || [];
  return {
    settings,
    links,
    linksRevision: revision(links),
    settingsRevision: revision(settings),
    statusAvailable: Boolean(process.env.NESTIKU_KUMA_PAGE),
  };
}

app.get(
  '/api/bootstrap',
  asyncRoute(async (req, res) => {
    const [auth, settings] = await Promise.all([ensureAuthState(), settingsStore.read()]);
    const session = await getSession(req);
    const authenticated = !!session && session.user === auth.username && hasAdmin(auth);
    const setup = await getSetupState(auth);
    const revisions = authenticated && req.query.revisions === '1'
      ? {
        linksRevision: revision((await linksStore.read()).links || []),
        settingsRevision: revision(settings),
      }
      : {};
    res.json({
      app: APP,
      ...revisions,
      setup,
      authenticated,
      ...(authenticated && req.query.dashboard === '1' ? dashboardData(settings, await linksStore.read()) : {}),
      user: authenticated ? publicUser(auth, settings) : null,
      csrfToken: authenticated ? session.csrf : null,
      searchEngines: SEARCH_ENGINES,
      themes: THEMES,
      modes: MODES,
    });
  }),
);

app.post(
  '/api/setup/register',
  asyncRoute((req, res) =>
    accountChange(async () => {
      try {
        const auth = await ensureAuthState();
        if (!isSetupRequired(auth)) return sendError(req, res, 409, 'SETUP_COMPLETE', 'Setup is already complete.');
        const rateKey = `setup:${req.ip || req.socket.remoteAddress || '-'}`;
        if (isLoginRateLimited(rateKey)) {
          await audit(req, 'setup_register', clean(req.body && req.body.username, 64) || 'admin', 'blocked');
          return sendError(req, res, 429, 'SETUP_RATE_LIMITED', 'Setup is temporarily unavailable. Try again later.');
        }

        const setupSecret = await readSetupSecret();
        if (!setupSecret.configured) return sendError(req, res, 503, 'SETUP_NOT_CONFIGURED', setupSecret.error);

        const body = req.body || {};
        if (!timingSafeEqualString(body.setupSecret, setupSecret.value)) {
          recordFailedLogin(rateKey);
          await audit(req, 'setup_register', clean(body.username, 64) || 'admin', 'failure');
          await delay(350);
          return sendError(req, res, 401, 'SETUP_AUTH_FAILED', 'Setup secret is incorrect.');
        }

        const username = clean(body.username, 64);
        const displayName = clean(body.displayName, 80);
        const email = clean(body.email, 160);
        const password = String(body.password || '');
        const passwordConfirm = String(body.passwordConfirm || '');

        if (!username) throw new Error('Admin username is required.');
        if (!displayName) throw new Error('Display name is required.');
        validatePassword({ password, passwordConfirm, username, setupSecret: setupSecret.value });

        const nextAuth = {
          username,
          displayName,
          email,
          passwordHash: await hashPassword(password),
          setupCompleted: true,
          createdAt: new Date().toISOString(),
        };
        await authStore.write(nextAuth);
        const settings = await settingsStore.read();
        settings.name = displayName;
        await settingsStore.write(validateSettings(settings));
        loginAttempts.delete(rateKey);
        const session = await setSessionCookie(req, res, username);
        await audit(req, 'setup_register', username, 'success', username);
        res.json({ ok: true, csrfToken: session.csrf });
      } catch (error) {
        await audit(req, 'setup_register', clean(req.body && req.body.username, 64) || 'admin', 'failure');
        sendError(req, res, 400, 'SETUP_INVALID', error.message);
      }
    })
  ),
);

app.post(
  '/api/login',
  asyncRoute((req, res) =>
    accountChange(async () => {
      const auth = await ensureAuthState();
      if (isSetupRequired(auth)) return sendError(req, res, 428, 'SETUP_REQUIRED', 'Setup required.');
      const { username, password } = req.body || {};
      const rateKey = loginRateKey(req, username);
      if (isLoginRateLimited(rateKey)) {
        await audit(req, 'sign_in', clean(username, 160) || 'unknown', 'blocked');
        return sendError(req, res, 429, 'AUTH_RATE_LIMITED', 'Sign-in is temporarily unavailable. Try again later.');
      }
      if (typeof username !== 'string' || typeof password !== 'string') {
        recordFailedLogin(rateKey);
        await audit(req, 'sign_in', clean(username, 160) || 'unknown', 'failure');
        await delay(350);
        return sendError(req, res, 401, 'AUTH_INVALID', 'Invalid username or password.');
      }
      const ok = adminLoginNameMatches(auth, username) && await verifyPassword(password, auth.passwordHash);
      if (!ok) {
        recordFailedLogin(rateKey);
        await audit(req, 'sign_in', clean(username, 160) || 'unknown', 'failure');
        await delay(350);
        return sendError(req, res, 401, 'AUTH_INVALID', 'Invalid username or password.');
      }
      loginAttempts.delete(rateKey);
      if (needsPasswordRehash(auth.passwordHash)) {
        auth.passwordHash = await hashPassword(password);
        await authStore.write(auth);
      }
      const session = await setSessionCookie(req, res, auth.username);
      await audit(req, 'sign_in', auth.username, 'success', auth.username);
      res.json({ ok: true, csrfToken: session.csrf });
    })
  ),
);

app.post(
  '/api/logout',
  requireAuth,
  requireCsrf,
  asyncRoute(async (req, res) => {
    await revokeSession(req);
    await audit(req, 'session_revoke', req.authUser || 'admin', 'success', req.authUser || 'admin');
    res.clearCookie(COOKIE_NAME, cookieOptions(req));
    res.json({ ok: true });
  }),
);

app.get(
  '/api/data',
  requireAuth,
  asyncRoute(async (_req, res) => {
    const [auth, settings, linksDoc] = await Promise.all([authStore.read(), settingsStore.read(), linksStore.read()]);
    res.json({
      app: APP,
      user: publicUser(auth, settings),
      ...dashboardData(settings, linksDoc),
      searchEngines: SEARCH_ENGINES,
      themes: THEMES,
      modes: MODES,
    });
  }),
);

app.use('/api/admin', requireAuth, requireCsrf);

function sessionKey(session) {
  return crypto.createHash('sha256').update('device:' + session.id).digest('hex').slice(0, 32);
}

app.get(
  '/api/admin/sessions',
  asyncRoute(async (req, res) => {
    const { sessions } = await sessionsStore.read();
    const now = Date.now();
    res.json({
      sessions: sessions.filter((s) => s.user === req.authUser && s.expiresAt > now && s.idleExpiresAt > now)
        .map((s) => ({
          key: sessionKey(s),
          current: s.id === req.sessionId,
          device: s.device || 'Browser',
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          expiresAt: Math.min(s.expiresAt, s.idleExpiresAt),
        })),
    });
  }),
);

app.delete(
  '/api/admin/sessions/:key',
  asyncRoute((req, res) =>
    sessionChange(async () => {
      const { sessions } = await sessionsStore.read();
      const now = Date.now();
      const active = (s) => s.user === req.authUser && s.idleExpiresAt > now && s.expiresAt > now;
      if (!sessions.some((s) => active(s) && s.id === req.sessionId)) {
        return sendError(req, res, 401, 'AUTH_REQUIRED', 'Sign in again.');
      }
      const target = sessions.find((s) => active(s) && sessionKey(s) === req.params.key);
      if (!target || target.id === req.sessionId) {
        return sendError(req, res, 404, 'SESSION_NOT_FOUND', 'Session unavailable.');
      }
      await sessionsStore.write({
        sessions: sessions.filter((s) => s !== target),
      });
      await audit(req, 'session_revoke', req.authUser, 'success', 'other device');
      res.json({ ok: true });
    })
  ),
);

// Keep only reversible dashboard data. Account records and sessions never enter these files.
function updateDocument(endpoint, queue, store, isLinks) {
  const history = new JsonStore(path.join(DATA_DIR, endpoint + '-history.json'), { versions: [] });
  const sanitize = (value) => isLinks ? validateLinks(value) : validateSettings(value);
  // A prepared snapshot counts only once the destination matches the proposed revision.
  // Never evict the tenth valid entry before the main file is committed.
  async function versionsFor(current) {
    const doc = await history.read('optional');
    const { pending, versions } = doc;
    if (!Array.isArray(versions) || versions.length > 10) throw new Error('Invalid history');
    for (const entry of pending ? [pending.entry, ...versions] : versions) {
      if (
        !entry || typeof entry.id !== 'string' || !Number.isFinite(entry.at) ||
        (isLinks ? !Array.isArray(entry.value) : !entry.value?.display)
      ) throw new Error('Invalid version');
    }
    if (!pending) return versions;
    if (current === undefined) {
      const live = await store.read();
      current = isLinks ? live.links : live;
    }
    const key = revision(current);
    if (key === pending.before) return versions;
    if (key !== pending.after) throw new Error('History and data disagree');
    return [pending.entry, ...versions.slice(0, 9)];
  }
  async function prepareSnapshot(current, value, versions, snapshot) {
    const entry = { id: crypto.randomUUID(), at: Date.now(), value: snapshot };
    await history.write({ versions, pending: { entry, before: revision(current), after: revision(value) } });
    // A failed compaction leaves a recoverable journal next to the committed document.
    return () =>
      history.write({ versions: [entry, ...versions.slice(0, 9)] }).catch(() =>
        console.warn('History compaction deferred for ' + endpoint)
      );
  }
  recoverHistories.push(async () => {
    try {
      const historyDoc = await history.read('optional');
      if (historyDoc.pending) await history.write({ versions: await versionsFor() });
    } catch {
      console.warn('History needs attention for ' + endpoint);
    }
  });
  checkHistories.push(() => queue(() => versionsFor()));
  const unavailable = (req, res) =>
    sendError(
      req,
      res,
      503,
      'HISTORY_UNAVAILABLE',
      'Version history unavailable. Your current data is unchanged. Check the data volume and backups.',
    );
  app.get(
    '/api/admin/' + endpoint + '/history',
    asyncRoute((req, res) =>
      queue(async () => {
        let versions;
        try {
          versions = await versionsFor();
        } catch {
          return unavailable(req, res);
        }
        if (isLinks && Object.hasOwn(req.query, 'version')) {
          const saved = versions.find((v) => v.id === req.query.version);
          if (!saved) return sendError(req, res, 404, 'VERSION_MISSING', 'This version is no longer available.');
          try {
            return res.json({ links: validateLinks(saved.value) });
          } catch {
            return unavailable(req, res);
          }
        }
        res.json({
          versions: versions.map(({ id, at, value }) => ({
            id,
            at,
            summary: isLinks ? value.length + ' bookmarks' : value.display.theme + ' · ' + value.display.searchEngine,
          })),
        });
      })
    ),
  );

  app.put(
    '/api/admin/' + endpoint,
    asyncRoute((req, res) =>
      queue(async () => {
        const input = req.body || {};
        const active = await getSession(req, false);
        if (!active || active.id !== req.sessionId) return sendError(req, res, 401, 'AUTH_REQUIRED', 'Sign in again.');
        const previous = await store.read();
        const current = isLinks ? previous.links : previous;
        if (input.revision !== undefined && input.revision !== revision(current)) {
          return sendError(
            req,
            res,
            409,
            'STALE_DATA',
            'Changes were saved elsewhere. Copy your edits before reloading.',
          );
        }
        let value;
        let versions;
        try {
          versions = await versionsFor(current);
        } catch {
          return unavailable(req, res);
        }
        if (input.restore !== undefined) {
          if (!input.revision) return sendError(req, res, 409, 'STALE_DATA', 'Reload before restoring.');
          const saved = versions.find((entry) => entry.id === input.restore);
          if (!saved) return sendError(req, res, 404, 'VERSION_MISSING', 'This version is no longer available.');
          value = saved.value;
        } else {
          value = isLinks ? input.links : input;
        }
        try {
          if (!isLinks) validatePreferences(value);
          value = sanitize(value);
        } catch (error) {
          return sendError(req, res, 400, endpoint.toUpperCase() + '_INVALID', error.message);
        }
        if (revision(current) !== revision(value)) {
          let snapshot;
          try {
            snapshot = sanitize(current);
          } catch {
            if (!isLinks || !input.revision || input.repair !== true) {
              return sendError(
                req,
                res,
                409,
                'REPAIR_REQUIRED',
                'The old list contains invalid entries. Save a separate copy before replacing it with the corrected list?',
              );
            }
            await fs.copyFile(
              store.filePath,
              path.join(DATA_DIR, 'links-repair-' + crypto.randomUUID() + '.json'),
              fs.constants.COPYFILE_EXCL,
            );
          }
          let compact;
          try {
            if (snapshot) {
              compact = await prepareSnapshot(current, value, versions, snapshot);
            }
            await store.write(isLinks ? { links: value } : value);
          } catch {
            return sendError(
              req,
              res,
              503,
              'SAVE_FAILED',
              'Save failed. Your previous version is unchanged. Check available storage and try again.',
            );
          }
          await compact?.();
        }
        res.json({
          ok: true,
          [endpoint]: value,
          revision: revision(value),
          ...(isLinks ? { count: value.length } : {}),
        });
      })
    ),
  );
  return async (current, value) => prepareSnapshot(current, value, await versionsFor(current), sanitize(current));
}
const prepareSettingsSnapshot = updateDocument('settings', accountChange, settingsStore, false);
updateDocument('links', linkChange, linksStore, true);

app.get(
  '/api/admin/credentials',
  asyncRoute(async (_req, res) => {
    const auth = await authStore.read();
    res.json({ username: auth.username, displayName: auth.displayName || '', email: auth.email || '' });
  }),
);

app.put(
  '/api/admin/credentials',
  asyncRoute((req, res) =>
    accountChange(async () => {
      try {
        const active = await getSession(req, false);
        if (!active || active.id !== req.sessionId) return sendError(req, res, 401, 'AUTH_REQUIRED', 'Sign in again.');
        const auth = await authStore.read();
        const body = req.body || {};
        if (!await verifyPassword(String(body.currentPassword || ''), auth.passwordHash)) {
          await delay(350);
          await audit(req, 'credentials_change', auth.username, 'failure', auth.username);
          return sendError(req, res, 401, 'REAUTH_FAILED', 'Current password is incorrect.');
        }
        if (body.original) {
          for (const field of ['username', 'displayName', 'email']) {
            if (Object.hasOwn(body, field) && body.original[field] !== (auth[field] || '')) {
              return sendError(
                req,
                res,
                409,
                'STALE_DATA',
                'This profile field changed on another device. Reload before editing it again.',
              );
            }
          }
        }
        const previousUsername = auth.username;
        const previousName = auth.displayName;
        let changed = false;
        const username = clean(body.username, 64);
        const displayName = clean(body.displayName, 80);
        const email = clean(body.email, 160);
        const password = String(body.password || '');
        const passwordConfirm = String(body.passwordConfirm || '');

        if (username && username !== auth.username) {
          auth.username = username;
          changed = true;
        }
        if (displayName && displayName !== auth.displayName) {
          auth.displayName = displayName;
          changed = true;
        }
        if (typeof body.email === 'string' && email !== (auth.email || '')) {
          auth.email = email;
          changed = true;
        }
        const wantsPasswordChange = body.changePassword === true || body.changePassword === 'true' ||
          body.changePassword === '1';
        if (
          !wantsPasswordChange && (password || passwordConfirm) && body.changePassword !== false &&
          body.changePassword !== 'false'
        ) {
          throw new Error('Reload the account form before changing your password.');
        }
        if (wantsPasswordChange) {
          if (!password || !passwordConfirm) throw new Error('New password and confirmation are required.');
          validatePassword({ password, passwordConfirm, username: auth.username, setupSecret: '' });
          auth.passwordHash = await hashPassword(password);
          changed = true;
        }
        if (!changed) return sendError(req, res, 400, 'NO_CHANGE', 'No change was detected.');
        const previous = await settingsStore.read();
        const followName = previousName !== auth.displayName && previous.name === previousName;
        const updatedSettings = followName ? { ...previous, name: auth.displayName } : null;
        let compact;
        if (followName) {
          try {
            compact = await prepareSettingsSnapshot(previous, updatedSettings);
          } catch {
            return sendError(
              req,
              res,
              503,
              'HISTORY_UNAVAILABLE',
              'Settings history unavailable. Check storage before changing your name.',
            );
          }
        }
        const invalidate = wantsPasswordChange || previousUsername !== auth.username;
        // Revoke first. A failed session write must never leave older sessions valid after a credential change.
        if (invalidate) {
          await sessionChange(async () => {
            const doc = await sessionsStore.read();
            if (!doc.sessions.some((s) => s.id === req.sessionId)) throw new Error('Sign in again.');
            await sessionsStore.write({
              sessions: doc.sessions.filter((s) => s.id === req.sessionId || s.user !== previousUsername),
            });
          });
        }
        if (followName) await settingsStore.write(updatedSettings);
        try {
          await authStore.write(auth);
        } catch (error) {
          if (followName) await settingsStore.write(previous);
          throw error;
        }
        await compact?.();
        const session = await setSessionCookie(req, res, auth.username, invalidate ? previousUsername : null);
        await audit(
          req,
          wantsPasswordChange ? 'password_change' : 'credentials_change',
          auth.username,
          'success',
          auth.username,
        );
        res.json({ ok: true, username: auth.username, csrfToken: session.csrf });
      } catch (error) {
        await audit(req, 'credentials_change', req.authUser || 'admin', 'failure', req.authUser || 'admin');
        sendError(req, res, 400, 'CREDENTIALS_INVALID', error.message);
      }
    })
  ),
);

app.get('/api/admin/geocode', async (req, res) => {
  const q = clean(req.query.q, 80);
  if (!q) return sendError(req, res, 400, 'SEARCH_REQUIRED', 'Search term is required.');
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${
      encodeURIComponent(q)
    }&count=6&language=en&format=json`;
    const response = await fetchWithTimeout(url, { headers: { 'User-Agent': `nestiku/${APP.version}` } });
    if (!response.ok) throw new Error(`Geocoding HTTP ${response.status}`);
    const data = await response.json();
    res.json({
      results: (data.results || []).map((item) => ({
        name: item.name,
        country: item.country,
        admin1: item.admin1,
        latitude: item.latitude,
        longitude: item.longitude,
        timezone: item.timezone,
        label: [item.name, item.admin1, item.country].filter(Boolean).join(', '),
      })),
    });
  } catch {
    sendError(req, res, 502, 'GEOCODE_FAILED', 'Location lookup failed.');
  }
});

// The deployment owner supplies one fixed status page. Clients cannot supply a URL or monitor ID.
let kumaCache;
async function readKuma(page) {
  const url = new URL(page);
  const match = url.pathname.match(/^\/status\/([a-z0-9_-]+)\/?$/i);
  if (!match || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid status page.');
  }
  const signal = AbortSignal.timeout(4500);
  async function load(prefix) {
    const response = await fetch(url.origin + '/api/status-page/' + prefix + match[1], { redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Status unavailable.');
    }
    return JSON.parse((await boundedBody(response, 2 * 1024 * 1024)).toString('utf8'));
  }
  const [{ publicGroupList }, { heartbeatList }] = await Promise.all([load(''), load('heartbeat/')]);
  const monitors = new Map();
  for (const group of publicGroupList) {
    for (const monitor of group.monitorList) {
      const name = clean(monitor.name, 100).toLowerCase();
      const last = heartbeatList[monitor.id]?.at(-1);
      const code = last?.status;
      const at = Date.parse(String(last?.time || '').replace(' ', 'T').replace(/^(\d{4}-\d\d-\d\dT[\d:.]+)$/, '$1Z'));
      const recent = Number.isFinite(at) && Math.abs(Date.now() - at) <= 900000;
      const status = recent && Number.isInteger(code) ? ['Down', 'Up', 'Pending', 'Maintenance'][code] : null;
      if (name) monitors.set(name, monitors.has(name) ? 'Unknown' : status || 'Unknown');
    }
  }
  return { monitors: [...monitors], checkedAt: Date.now() };
}

app.get(
  '/api/admin/status',
  asyncRoute(async (req, res) => {
    const page = process.env.NESTIKU_KUMA_PAGE;
    if (!page) return sendError(req, res, 404, 'STATUS_DISABLED', 'Status page not configured.');
    if (!kumaCache || kumaCache.page !== page || kumaCache.until <= Date.now()) {
      kumaCache = { page, until: Date.now() + 60000, data: readKuma(page).catch(() => null) };
    }
    const status = await kumaCache.data;
    if (!status) return sendError(req, res, 502, 'STATUS_FAILED', 'Status page unavailable.');
    res.json(status);
  }),
);

app.get('/api/admin/favicon', async (req, res) => {
  try {
    const result = await cacheFavicon(clean(req.query.url, 2048));
    if (!result.icon) return sendError(req, res, 404, 'FAVICON_NOT_FOUND', 'No favicon was found.');
    res.json(result);
  } catch (error) {
    sendError(req, res, 400, 'FAVICON_INVALID', error.message);
  }
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return sendError(req, res, 404, 'ENDPOINT_NOT_FOUND', 'Endpoint not found.');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') {
    return sendError(req, res, 413, 'TOO_LARGE', 'Too much data. Choose fewer entries or shorten addresses.');
  }
  if (error.type === 'entity.parse.failed') return sendError(req, res, 400, 'INVALID_JSON', 'Invalid JSON.');
  console.error(`[${req.requestId}]`, error.message);
  return sendError(req, res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
});

async function initialize() {
  await ensureSessionSecret();
  // Only initial setup creates missing dashboard files. Routine reads never initialize data.
  const auth = await authStore.read('create');
  const mode = hasAdmin(auth) ? undefined : 'create';
  await Promise.all([
    ensureAuthState(),
    linksStore.read(mode),
    settingsStore.read(mode),
    sessionsStore.read('create'),
    auditStore.read('create'),
  ]);
  await Promise.all(recoverHistories.map((recover) => recover()));
}
module.exports = { app, initialize };

if (require.main === module) {
  initialize().then(() => {
    const server = app.listen(PORT, HOST, () => console.log(`Nestiku listening on http://${HOST}:${PORT}`));
    const stop = () =>
      server.close(async () => {
        await Promise.all([accountChange, linkChange, sessionChange, auditChange].map((queue) => queue(() => {})));
      });
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

async function ensureSessionSecret() {
  const envSecret = clean(process.env.SESSION_SECRET, 500);
  if (envSecret === 'replace-with-a-long-random-session-secret') {
    throw new Error('Replace the example SESSION_SECRET or leave it empty for a persistent generated secret.');
  }
  if (envSecret) {
    setSessionSecret(envSecret);
    return;
  }

  const filePath = path.join(DATA_DIR, 'session_secret');
  try {
    const value = (await fs.readFile(filePath, 'utf8')).trim();
    if (value.length >= 32) {
      setSessionSecret(value);
      return;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  const value = crypto.randomBytes(48).toString('base64url');
  try {
    await fs.writeFile(filePath, `${value}\n`, { mode: 0o600, flag: 'wx' });
    setSessionSecret(value);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = (await fs.readFile(filePath, 'utf8')).trim();
    if (existing.length < 32) throw new Error('Persistent session secret is invalid.');
    setSessionSecret(existing);
  }
  if (IS_PROD) {
    console.warn(
      'SESSION_SECRET is missing; Nestiku is using an automatically generated persistent secret from /data/session_secret.',
    );
  }
}

function securityHeaders(req, res, next) {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: https:",
      "connect-src 'self' https://api.open-meteo.com",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

async function ensureAuthState() {
  const auth = await authStore.read();
  if (hasAdmin(auth) && auth.setupCompleted !== true) {
    auth.setupCompleted = true;
    auth.displayName = auth.displayName || auth.username;
    auth.email = auth.email || '';
    auth.createdAt = auth.createdAt || new Date().toISOString();
    await authStore.write(auth);
  }
  return auth;
}

function hasAdmin(auth) {
  return !!(auth && auth.username && auth.passwordHash);
}

function adminLoginNameMatches(auth, value) {
  const login = clean(value, 160).toLowerCase();
  if (!login) return false;
  return [auth.username, auth.displayName, auth.email]
    .filter(Boolean)
    .some((candidate) => clean(candidate, 160).toLowerCase() === login);
}

function isSetupRequired(auth) {
  return !hasAdmin(auth) || auth.setupCompleted !== true;
}

async function getSetupState(auth) {
  if (!isSetupRequired(auth)) return { required: false, configured: false, error: '' };
  const setupSecret = await readSetupSecret();
  return { required: true, configured: setupSecret.configured, error: setupSecret.configured ? '' : setupSecret.error };
}

async function readSetupSecret() {
  const explicitFile = clean(process.env.ISHIKU_SETUP_SECRET_FILE, 260);
  const defaultFile = '/run/secrets/ishiku_setup_secret';
  const filePath = explicitFile || defaultFile;
  try {
    const value = (await fs.readFile(filePath, 'utf8')).trim();
    if (value && value !== 'replace-with-a-long-random-setup-secret') return { configured: true, value };
    if (value) return { configured: false, error: 'Replace the example setup secret before first use.' };
    return { configured: false, error: 'Setup secret file is empty.' };
  } catch (error) {
    if (explicitFile) return { configured: false, error: 'Setup secret file is not readable.' };
    if (error.code !== 'ENOENT') return { configured: false, error: 'Setup secret file is not readable.' };
  }
  const envSecret = clean(process.env.ISHIKU_SETUP_SECRET, 500);
  if (envSecret === 'replace-with-a-long-random-setup-secret') {
    return { configured: false, error: 'Replace the example setup secret before first use.' };
  }
  if (envSecret) return { configured: true, value: envSecret };
  return { configured: false, error: 'ISHIKU_SETUP_SECRET_FILE or ISHIKU_SETUP_SECRET is missing.' };
}

async function requireAuth(req, res, next) {
  try {
    const auth = await ensureAuthState();
    if (isSetupRequired(auth)) return sendError(req, res, 428, 'SETUP_REQUIRED', 'Setup required.');
    const session = await getSession(req);
    if (session && session.user === auth.username) {
      req.authUser = auth.username;
      req.sessionId = session.id;
      return next();
    }
    return sendError(req, res, 401, 'AUTH_REQUIRED', 'Authentication required.');
  } catch (error) {
    return next(error);
  }
}

async function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  try {
    const session = await getSession(req, false);
    const token = req.get('X-CSRF-Token');
    if (session && timingSafeEqualString(token, session.csrf)) return next();
    return sendError(req, res, 403, 'CSRF_INVALID', 'Request verification failed.');
  } catch (error) {
    return next(error);
  }
}

function getSession(req, touch = true) {
  return sessionChange(async () => {
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (!token || typeof token !== 'string') return null;
    const id = hashSessionToken(token);
    const now = Date.now();
    const doc = await sessionsStore.read();
    const sessions = Array.isArray(doc.sessions) ? doc.sessions : [];
    const active = sessions.filter((item) => item && item.expiresAt > now && item.idleExpiresAt > now);
    const session = active.find((item) => item.id === id) || null;
    let changed = active.length !== sessions.length;
    if (session && touch && now - session.lastSeenAt >= SESSION_TOUCH_INTERVAL_MS) {
      session.lastSeenAt = now;
      session.idleExpiresAt = Math.min(session.expiresAt, now + SESSION_IDLE_AGE_MS);
      changed = true;
    }
    if (changed) await sessionsStore.write({ sessions: active });
    return session;
  });
}

function revokeSession(req) {
  return sessionChange(async () => {
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (!token || typeof token !== 'string') return;
    const id = hashSessionToken(token);
    const doc = await sessionsStore.read();
    const sessions = (Array.isArray(doc.sessions) ? doc.sessions : []).filter((item) => item.id !== id);
    await sessionsStore.write({ sessions });
  });
}

function setSessionCookie(req, res, username, resetUser = null) {
  return sessionChange(async () => {
    const previous = req.cookies?.[COOKIE_NAME];
    const previousId = previous ? hashSessionToken(previous) : null;
    const agent = req.get('user-agent') || '';
    const browser = /Firefox/i.test(agent)
      ? 'Firefox'
      : /Edg/i.test(agent)
      ? 'Edge'
      : /Chrome/i.test(agent)
      ? 'Chrome'
      : /Safari/i.test(agent)
      ? 'Safari'
      : 'Browser';
    const os = ['Android', 'iPhone', 'iPad', 'Windows', 'Macintosh', 'Linux'].find((name) => agent.includes(name));
    const token = createSessionToken();
    const now = Date.now();
    const session = {
      id: hashSessionToken(token),
      user: username,
      device: os ? browser + ' · ' + os : browser,
      csrf: createSessionToken(),
      createdAt: now,
      lastSeenAt: now,
      idleExpiresAt: now + SESSION_IDLE_AGE_MS,
      expiresAt: now + SESSION_MAX_AGE_MS,
    };
    const doc = await sessionsStore.read();
    const sessions = (Array.isArray(doc.sessions) ? doc.sessions : [])
      .filter((item) =>
        item && item.expiresAt > now && item.idleExpiresAt > now && item.id !== previousId &&
        (!resetUser || (item.user !== resetUser && item.user !== username))
      );
    sessions.push(session);
    await sessionsStore.write({ sessions });
    res.cookie(COOKIE_NAME, token, {
      ...cookieOptions(req),
      maxAge: SESSION_MAX_AGE_MS,
    });
    return session;
  });
}

function cookieOptions(req) {
  const sameSite = normalizeSameSite(process.env.NESTIKU_COOKIE_SAMESITE || process.env.COOKIE_SAMESITE || 'lax');
  const secure = req.secure || sameSite === 'none' ||
    parseBoolean(process.env.NESTIKU_COOKIE_SECURE || process.env.COOKIE_SECURE);
  return { httpOnly: true, sameSite, secure, path: '/' };
}

function normalizeSameSite(value) {
  const normalized = clean(value, 16).toLowerCase();
  if (['strict', 'lax', 'none'].includes(normalized)) return normalized;
  return 'lax';
}

function parseBoolean(value) {
  const normalized = clean(value, 16).toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function loginRateKey(req, username) {
  const account = clean(username, 160).toLowerCase() || '-';
  return `${req.ip || req.socket.remoteAddress || '-'}:${account}`;
}

function isLoginRateLimited(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.startedAt >= LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_ATTEMPTS;
}

function recordFailedLogin(key) {
  const now = Date.now();
  const current = loginAttempts.get(key);
  const entry = !current || now - current.startedAt >= LOGIN_WINDOW_MS ? { count: 0, startedAt: now } : current;
  entry.count += 1;
  loginAttempts.set(key, entry);
}

function sendError(req, res, status, code, message, fieldErrors) {
  const payload = { code, message, requestId: req.requestId, error: message };
  if (fieldErrors) payload.fieldErrors = fieldErrors;
  return res.status(status).json(payload);
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function audit(req, action, actor, result, target = 'nestiku') {
  return auditChange(async () => {
    try {
      const doc = await auditStore.read();
      const events = Array.isArray(doc.events) ? doc.events : [];
      events.push({
        time: new Date().toISOString(),
        requestId: req.requestId,
        action,
        actor: clean(actor, 160) || 'unknown',
        target: clean(target, 160) || 'nestiku',
        result,
      });
      await auditStore.write({ events: events.slice(-2000) });
    } catch (error) {
      console.error(`[${req.requestId}] Failed to write security audit event:`, error.message);
    }
  });
}

function publicUser(auth, settings) {
  return {
    username: auth.username,
    displayName: auth.displayName || settings.name || auth.username,
    email: auth.email || '',
  };
}

function validatePassword({ password, passwordConfirm, username, setupSecret }) {
  if (password.length < 12) throw new Error('Password must be at least 12 characters long.');
  if (password.length > 200) throw new Error('Password is too long.');
  if (password !== passwordConfirm) throw new Error('Password and confirmation do not match.');
  const normalized = password.trim().toLowerCase();
  if (setupSecret && password === setupSecret) throw new Error('Password must not match the setup secret.');
  if (PLACEHOLDER_PASSWORDS.has(normalized)) throw new Error('Please do not use a placeholder password.');
  if ([username, APP.id, APP.name].some((value) => normalized === String(value || '').toLowerCase())) {
    throw new Error('Password must not match the username, app id or app name.');
  }
}

function validateSettings(input) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (typeof input.name === 'string') out.name = input.name.trim().slice(0, 80);
  if (input.location && typeof input.location === 'object') {
    const lat = Number(input.location.latitude);
    const lon = Number(input.location.longitude);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90) out.location.latitude = lat;
    if (Number.isFinite(lon) && lon >= -180 && lon <= 180) out.location.longitude = lon;
    if (typeof input.location.name === 'string') out.location.name = input.location.name.trim().slice(0, 120);
    if (typeof input.location.timezone === 'string') {
      out.location.timezone = input.location.timezone.trim().slice(0, 80);
    }
  }
  if (input.weather && typeof input.weather === 'object') {
    out.weather.enabled = !!input.weather.enabled;
    if (['celsius', 'fahrenheit'].includes(input.weather.unit)) out.weather.unit = input.weather.unit;
    const refresh = Number(input.weather.refreshMinutes);
    if (Number.isInteger(refresh) && refresh >= 5 && refresh <= 720) out.weather.refreshMinutes = refresh;
  }
  if (input.display && typeof input.display === 'object') {
    const perPage = parseInt(input.display.linksPerPage, 10);
    if ([4, 6, 8, 9, 12].includes(perPage)) out.display.linksPerPage = perPage;
    if (['2x2', '3x2', '4x2', '3x3', '3x4'].includes(input.display.gridPreset)) {
      out.display.gridPreset = input.display.gridPreset;
    } else if (perPage === 8) out.display.gridPreset = '4x2';
    const listPerPage = parseInt(input.display.listPerPage, 10);
    if (Number.isInteger(listPerPage) && listPerPage >= 1 && listPerPage <= 15) out.display.listPerPage = listPerPage;
    if (['grid', 'list'].includes(input.display.linkView)) out.display.linkView = input.display.linkView;
    if (SEARCH_ENGINES[input.display.searchEngine]) out.display.searchEngine = input.display.searchEngine;
    if (THEMES.includes(input.display.theme)) out.display.theme = input.display.theme;
    if (MODES.includes(input.display.mode)) out.display.mode = input.display.mode;
  }
  return out;
}

function validateLinks(input) {
  if (!Array.isArray(input)) throw new Error('Links must be an array.');
  if (input.length > 200) throw new Error('A maximum of 200 links is allowed.');
  const shortcuts = new Set();
  return input.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Link ${index + 1}: invalid item.`);
    const title = clean(item.title, 100);
    const url = parseHttpUrl(item.url, `Link ${index + 1}: URL`).toString();
    if (!title) throw new Error(`Link ${index + 1}: title is required.`);
    const color = Number.isInteger(item.color) && item.color >= 0 && item.color <= 9
      ? item.color
      : domainColorIndex(url);
    const icon = clean(item.icon, 260) || initials(title);
    const result = { title, url, icon, color };
    const group = clean(item.group, 48);
    const shortcut = clean(item.shortcut, 21).toLowerCase();
    if (item.pinned === true) result.pinned = true;
    if (group) result.group = group;
    if (shortcut) {
      if (!/^[a-z0-9_-]{1,20}$/.test(shortcut) || shortcuts.has(shortcut)) {
        throw new Error(
          `Link ${index + 1}: choose a unique shortcut of up to 20 letters, digits, underscores or hyphens.`,
        );
      }
      shortcuts.add(shortcut);
      result.shortcut = shortcut;
    }
    return result;
  });
}

function clean(value, max = 100) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function resolveListenHost(value) {
  const host = clean(value, 120) || '0.0.0.0';
  if (net.isIPv4(host) && host !== '0.0.0.0' && host !== '127.0.0.1') {
    console.warn(`Ignoring non-container bind address ${host}; listening on 0.0.0.0 instead.`);
    return '0.0.0.0';
  }
  return host;
}

function parseHttpUrl(raw, label = 'URL') {
  let value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length > 2048) throw new Error('Address exceeds 2,048 characters.');
  if (!value) throw new Error(`${label} is required.`);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && /^[^\s.]+\.[^\s]+/.test(value)) value = `https://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is invalid.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${label} must use http or https.`);
  if (url.href.length > 2048) throw new Error('Encoded address exceeds 2,048 characters.');
  return url;
}

function domainColorIndex(value) {
  const host = parseHttpUrl(value).hostname.replace(/^www\./, '').toLowerCase();
  let hash = 0;
  for (let i = 0; i < host.length; i += 1) hash = ((hash << 5) - hash + host.charCodeAt(i)) | 0;
  return Math.abs(hash) % 10;
}

function initials(value) {
  const parts = clean(value, 80).split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'N').slice(0, 2).toUpperCase();
}

function fetchWithTimeout(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

async function fetchPublicWithTimeout(rawUrl, options = {}, redirects = 3) {
  const url = rawUrl instanceof URL ? rawUrl : parseHttpUrl(rawUrl);
  await assertPublicHostname(url.hostname);
  const response = await fetch(url, {
    ...options,
    redirect: 'manual',
    signal: options.signal || AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if ([301, 302, 303, 307, 308].includes(response.status) && redirects > 0) {
    const location = response.headers.get('location');
    if (!location) return response;
    await response.body?.cancel();
    return fetchPublicWithTimeout(new URL(location, url).toString(), options, redirects - 1);
  }
  return response;
}

async function cacheFavicon(rawUrl) {
  const pageUrl = parseHttpUrl(rawUrl);
  await assertPublicHostname(pageUrl.hostname);
  const host = pageUrl.hostname.replace(/^www\./, '').toLowerCase();
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const candidates = await faviconCandidates(pageUrl, signal);
  for (let index = 0; index < candidates.length; index += 1) {
    if (signal.aborted) break;
    const candidate = candidates[index];
    try {
      const response = await fetchPublicWithTimeout(candidate, {
        signal,
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/jpeg,image/x-icon,*/*;q=0.5',
          'User-Agent': `nestiku/${APP.version}`,
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        continue;
      }
      const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const ext = iconExt(type, candidate);
      if (!ext) {
        await response.body?.cancel();
        continue;
      }
      const buffer = await boundedBody(response, ICON_MAX_BYTES);
      await fs.mkdir(ICON_DIR, { recursive: true });
      const file = crypto.createHash('sha256').update(buffer).digest('hex') + '.' + ext;
      const dest = path.join(ICON_DIR, file);
      const existing = await fs.stat(dest).catch(() => null);
      if (existing?.size !== buffer.length) {
        const tmp = path.join(ICON_DIR, '.' + crypto.randomUUID());
        try {
          await fs.writeFile(tmp, buffer, { flag: 'wx' });
          await fs.rename(tmp, dest);
        } finally {
          await fs.rm(tmp, { force: true }).catch(() => {});
        }
      }
      return { icon: `/user-icons/${file}`, color: domainColorIndex(pageUrl.toString()), domain: host };
    } catch { /* Continue with the remaining icon candidates. */ }
  }
  return { icon: '', color: domainColorIndex(pageUrl.toString()), domain: host };
}

async function faviconCandidates(pageUrl, signal) {
  const seen = new Set();
  const candidates = [];
  const add = (value) => {
    try {
      const url = new URL(value, pageUrl);
      if (!['http:', 'https:'].includes(url.protocol)) return;
      const key = url.toString();
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push(url);
      }
    } catch { /* Continue with the remaining icon candidates. */ }
  };

  const manifestUrls = [];
  try {
    const response = await fetchPublicWithTimeout(pageUrl, {
      signal,
      headers: { Accept: 'text/html,*/*;q=0.2', 'User-Agent': `nestiku/${APP.version}` },
    });
    const type = (response.headers.get('content-type') || '').toLowerCase();
    if (!response.ok || !type.includes('text/html')) await response.body?.cancel();
    else {
      const html = (await boundedBody(response, 256 * 1024)).toString('utf8');
      for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = match[0];
        const rel = attrValue(tag, 'rel').toLowerCase();
        const href = attrValue(tag, 'href');
        if (href && /\b(apple-touch-icon|icon|shortcut icon|mask-icon)\b/.test(rel)) add(href);
        if (href && /\bmanifest\b/.test(rel)) manifestUrls.push(new URL(href, pageUrl));
      }
    }
  } catch { /* Continue with the remaining icon candidates. */ }

  for (const manifestUrl of manifestUrls.slice(0, 3)) {
    if (signal.aborted) break;
    try {
      const response = await fetchPublicWithTimeout(manifestUrl, {
        signal,
        headers: {
          Accept: 'application/manifest+json,application/json,*/*;q=0.2',
          'User-Agent': `nestiku/${APP.version}`,
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        continue;
      }
      const manifest = JSON.parse((await boundedBody(response, 128 * 1024)).toString('utf8'));
      for (const item of (Array.isArray(manifest.icons) ? manifest.icons : [])) {
        if (item && item.src) add(new URL(item.src, manifestUrl).toString());
      }
    } catch { /* Continue with the remaining icon candidates. */ }
  }

  add('/apple-touch-icon.png');
  add('/apple-touch-icon-precomposed.png');
  add('/favicon.svg');
  add('/favicon.png');
  add('/favicon.ico');
  add(`https://icons.duckduckgo.com/ip3/${pageUrl.hostname}.ico`);
  return candidates.slice(0, 20);
}

function attrValue(tag, name) {
  const pattern = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(pattern);
  return match ? (match[1] || match[2] || match[3] || '') : '';
}

async function assertPublicHostname(hostname) {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!normalized || normalized === 'localhost' || normalized.endsWith('.localhost')) {
    throw new Error('Local addresses are not allowed for favicons.');
  }
  const addresses = net.isIP(normalized)
    ? [{ address: normalized }]
    : await dns.lookup(normalized, { all: true, verbatim: false });
  if (!addresses.length) throw new Error('Host could not be resolved.');
  if (addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error('Private or local addresses are not allowed for favicons.');
  }
}

function isPrivateAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const parts = address.split('.').map(Number);
    return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) ||
      parts[0] >= 224;
  }
  if (version === 6) {
    const value = address.toLowerCase();
    if (
      value === '::1' || value === '::' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:')
    ) return true;
    if (value.startsWith('::ffff:')) return isPrivateAddress(value.replace('::ffff:', ''));
  }
  return false;
}

function iconExt(type, url) {
  if (type === 'image/png') return 'png';
  if (type === 'image/svg+xml') return 'svg';
  if (type === 'image/jpeg' || type === 'image/jpg') return 'jpg';
  if (type === 'image/webp') return 'webp';
  if (type === 'image/x-icon' || type === 'image/vnd.microsoft.icon') return 'ico';
  const ext = path.extname(url.pathname).replace('.', '').toLowerCase();
  return ['png', 'svg', 'jpg', 'jpeg', 'webp', 'ico'].includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : '';
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validatePreferences({ location, weather, name }) {
  if (typeof name === 'string' && name.trim().length > 80) {
    throw new Error('Use up to 80 characters for your greeting name.');
  }
  for (const [field, limit] of [['latitude', 90], ['longitude', 180]]) {
    const value = location?.[field];
    if (
      value !== undefined && (!['number', 'string'].includes(typeof value) || !String(value).trim() ||
        !Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)
    ) {
      throw new Error('Enter a valid ' + field + ' between ' + -limit + ' and ' + limit + '.');
    }
  }
  if (location?.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: String(location.timezone).trim() });
    } catch {
      throw new Error('Select a valid time zone.');
    }
  }
  if (weather?.refreshMinutes !== undefined) {
    const n = Number(weather.refreshMinutes);
    if (!Number.isInteger(n) || n < 5 || n > 720) throw new Error('Refresh minutes must be between 5 and 720.');
  }
}

async function boundedBody(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Response too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > limit) throw new Error('Response too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
