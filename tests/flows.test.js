'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Duplex } = require('node:stream');

// Drive the actual HTTP parser, middleware and JSON stores without binding a port.
function request(server, url, { body, cookie, csrf, method = body ? 'POST' : 'GET' } = {}) {
  const payload = body ? JSON.stringify(body) : '';
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(bytes, _, done) {
        chunks.push(bytes);
        done();
      },
    });
    socket.remoteAddress = '127.0.0.1';
    socket.on('error', reject);
    socket.on('finish', () => {
      try {
        const [headers, text] = Buffer.concat(chunks).toString().split('\r\n\r\n');
        const result = JSON.parse(text);
        resolve({
          status: Number(headers.split(' ')[1]),
          data: result,
          cookie: headers.match(/set-cookie: ([^;]+)/i)?.[1],
          csrf: result.csrfToken,
        });
      } catch (error) {
        reject(error);
      }
    });
    server.emit('connection', socket);
    socket.push([
      method + ' ' + url + ' HTTP/1.1',
      'Host: localhost',
      'Connection: close',
      'Content-Type: application/json',
      'Content-Length: ' + Buffer.byteLength(payload),
      ...(cookie ? ['Cookie: ' + cookie] : []),
      ...(csrf ? ['X-CSRF-Token: ' + csrf] : []),
      '',
      payload,
    ].join('\r\n'));
  });
}

test('existing Compose environment, account updates, devices and bookmark conflicts', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nestiku-flow-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  process.env.NESTIKU_DATA_DIR = dir;
  process.env.SESSION_SECRET = 'synthetic-only-runtime-session-secret';
  process.env.ISHIKU_SETUP_SECRET = 'replace-with-a-long-random-setup-secret';
  const previousFile = JSON.stringify({
    links: [{ title: 'Existing', url: 'http://nas:8080/', icon: 'EX', color: 1 }],
  });
  const linksPath = path.join(dir, 'links.json');
  await fs.writeFile(linksPath, previousFile);
  const { initialize, app } = require('../src/server');
  await initialize();
  const server = http.createServer(app);
  const call = (url, opts) => request(server, '/api/' + url, opts);
  assert.equal((await call('bootstrap')).data.setup.configured, false);
  process.env.ISHIKU_SETUP_SECRET = 'synthetic-only-installation-secret';
  const login = { username: 'demo', password: 'synthetic-old-password' };
  const registration = {
    ...login,
    passwordConfirm: login.password,
    displayName: 'Example',
    setupSecret: process.env.ISHIKU_SETUP_SECRET,
  };
  const [a, duplicate] = await Promise.all([
    call('setup/register', { body: registration }),
    call('setup/register', { body: registration }),
  ]);
  assert.deepEqual([a.status, duplicate.status].sort(), [200, 409]);
  const first = a.status === 200 ? a : duplicate;
  const second = await call('login', { body: login });
  const get = (url, client = first) => call(url, { cookie: client.cookie });
  const put = (url, body, client = first) =>
    call('admin/' + url, { method: 'PUT', body, cookie: client.cookie, csrf: client.csrf });
  const devices = (await get('admin/sessions')).data.sessions;
  assert.equal(devices.length, 2);
  assert.equal(devices.filter((d) => d.current).length, 1);
  assert.ok(devices.every((d) => !d.csrf && !d.id));
  const other = devices.find((d) => !d.current);
  assert.equal((await call('admin/sessions/' + other.key, { method: 'DELETE', cookie: first.cookie })).status, 403);
  assert.equal(
    (await call('admin/sessions/' + other.key, { method: 'DELETE', cookie: first.cookie, csrf: first.csrf })).status,
    200,
  );
  assert.equal((await get('data', second)).status, 401);
  const before = (await get('data')).data;
  assert.equal((await call('admin/links/history')).status, 401);
  assert.equal((await call('bootstrap?dashboard=1')).data.links, undefined);
  assert.equal((await get('bootstrap')).data.links, undefined);
  assert.equal((await call('bootstrap?revisions=1')).data.linksRevision, undefined);
  const known = (await get('bootstrap?revisions=1')).data;
  assert.equal(known.links, undefined);
  assert.equal(known.settings, undefined);
  assert.equal(known.linksRevision, before.linksRevision);
  assert.equal(known.settingsRevision, before.settingsRevision);
  assert.deepEqual((await get('bootstrap?dashboard=1')).data.links, before.links);
  assert.equal((await get('admin/status')).status, 404);
  const oldFetch = global.fetch;
  const requests = [];
  process.env.NESTIKU_KUMA_PAGE = 'http://kuma.test:3001/status/home';
  global.fetch = async (url, options) => {
    requests.push(url);
    assert.equal(options.redirect, 'error');
    return Response.json(
      url.includes('/heartbeat/')
        ? {
          heartbeatList: {
            1: [{ status: 0 }, { time: new Date().toISOString(), status: 1 }],
            2: [{ time: '2020-01-01 10:00:00', status: 1 }],
          },
        }
        : { publicGroupList: [{ monitorList: [{ id: 1, name: 'Storage' }, { id: 2, name: 'Old' }] }] },
    );
  };
  try {
    assert.equal((await call('admin/status')).status, 401);
    const status = (await get('admin/status?url=http://ignored.test')).data;
    assert.deepEqual(status.monitors, [['storage', 'Up'], ['old', 'Unknown']]);
    await get('admin/status');
    assert.deepEqual(requests, [
      'http://kuma.test:3001/api/status-page/home',
      'http://kuma.test:3001/api/status-page/heartbeat/home',
    ]);
  } finally {
    global.fetch = oldFetch;
    delete process.env.NESTIKU_KUMA_PAGE;
  }

  assert.equal(await fs.readFile(linksPath, 'utf8'), previousFile);
  assert.equal((await request(server, '/readyz')).status, 200);
  assert.equal((await put('links', { links: Array(201).fill(before.links[0]) })).status, 400);
  assert.equal(
    (await put('links', { links: [{ ...before.links[0], shortcut: 'ha' }, { ...before.links[0], shortcut: 'HA' }] }))
      .status,
    400,
  );
  assert.equal(await fs.readFile(linksPath, 'utf8'), previousFile);
  const legacy = { title: 'Older', url: 'http://nas:8080/', color: 1, icon: 'OL' };
  const custom = { ...legacy, title: 'Example', pinned: true, group: 'Lab', shortcut: 'lab' };
  const doc = { links: [legacy, custom], revision: before.linksRevision };
  const writes = await Promise.all([put('links', doc), put('links', doc)]);
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual((await get('data')).data.links, doc.links);
  assert.equal((await put('settings', { ...before.settings, location: { latitude: 100 } })).status, 400);
  assert.equal((await put('settings', { ...before.settings, location: { timezone: 'Invalid/Zone' } })).status, 400);
  assert.equal(
    (await put('settings', { ...before.settings, revision: before.settingsRevision, name: 'Custom' })).status,
    200,
  );
  assert.equal((await put('settings', { ...before.settings, revision: before.settingsRevision })).status, 409);
  const update = {
    currentPassword: login.password,
    displayName: 'Changed',
    changePassword: true,
    password: 'synthetic-new-password',
  };
  assert.equal((await put('credentials', update)).status, 400);
  assert.equal((await get('data')).data.settings.name, 'Custom');
  assert.equal(
    (await put('credentials', {
      currentPassword: login.password,
      displayName: 'Older',
      original: { displayName: 'Obsolete' },
    })).status,
    409,
  );
  assert.equal((await get('data')).data.user.displayName, 'Example');
  const third = await call('login', { body: login });
  const changed = await put('credentials', { ...update, passwordConfirm: update.password });
  assert.equal(changed.status, 200);
  assert.equal((await get('data', third)).status, 401);
  assert.equal((await get('data', first)).status, 401);
  assert.equal((await call('login', { body: login })).status, 401);
  const newLogin = await call('login', { body: { ...login, password: update.password } });
  assert.equal(newLogin.status, 200);
  assert.equal((await get('data', newLogin)).data.user.displayName, 'Changed');
  assert.equal((await get('data', newLogin)).data.settings.name, 'Custom');
  assert.equal((await get('bootstrap', newLogin)).data.setup.required, false);
  const restored = await fs.readFile(linksPath);
  const snapshot = await fs.mkdtemp(path.join(os.tmpdir(), 'nestiku-restore-'));
  t.after(() => fs.rm(snapshot, { recursive: true, force: true }));
  await fs.cp(dir, snapshot, { recursive: true });
  assert.equal((await put('links', { links: [] }, newLogin)).status, 200);
  await fs.cp(snapshot, dir, { recursive: true });
  await initialize();
  assert.deepEqual(await fs.readFile(linksPath), restored);
  assert.deepEqual((await get('data', newLogin)).data.links, doc.links);
  const passwordOnly = {
    currentPassword: update.password,
    changePassword: true,
    password: 'synthetic-next-password',
    passwordConfirm: 'synthetic-next-password',
  };
  assert.equal((await put('credentials', passwordOnly, newLogin)).status, 200);
  const verified = await call('login', { body: { ...login, password: passwordOnly.password } });
  assert.equal(verified.status, 200);
  assert.equal((await get('data', newLogin)).status, 401);
  const renamed = await put('credentials', { currentPassword: passwordOnly.password, username: 'renamed' }, verified);
  assert.equal(renamed.status, 200);
  assert.equal((await get('data', verified)).status, 401);
  assert.equal((await get('data', renamed)).data.user.username, 'renamed');
  const current = (await get('admin/sessions', renamed)).data.sessions;
  assert.equal(current.length, 1);
  assert.equal(current[0].current, true);
  const currentDashboard = async () => (await get('data', renamed)).data;
  for (let i = 0; i < 12; i++) {
    const current = await currentDashboard();
    assert.equal(
      (await put('links', { revision: current.linksRevision, links: [{ ...legacy, title: 'Version ' + i }] }, renamed))
        .status,
      200,
    );
  }
  const versions = (await get('admin/links/history', renamed)).data.versions;
  assert.equal(versions.length, 10);
  assert.deepEqual(Object.keys(versions[0]).sort(), ['at', 'id', 'summary']);
  const inspect = 'admin/links/history?version=' + versions[0].id;
  assert.equal((await call(inspect)).status, 401);
  assert.equal((await get('admin/links/history?version=gone', renamed)).status, 404);
  assert.deepEqual((await get(inspect, renamed)).data, { links: [{ ...legacy, title: 'Version 10' }] });
  assert.equal((await currentDashboard()).links[0].title, 'Version 11');
  const restore = { restore: versions[0].id, revision: (await currentDashboard()).linksRevision };
  assert.equal((await call('admin/links', { method: 'PUT', cookie: renamed.cookie, body: restore })).status, 403);
  assert.equal((await put('links', { restore: restore.restore }, renamed)).status, 409);
  assert.equal((await put('links', { ...restore, restore: 'missing' }, renamed)).status, 404);
  assert.equal((await put('links', restore, renamed)).status, 200);
  assert.equal((await put('links', restore, renamed)).status, 409);
  assert.equal((await currentDashboard()).links[0].title, 'Version 10');
  const settingsHistory = (await get('admin/settings/history', renamed)).data.versions;
  assert.equal(
    (await put(
      'settings',
      { restore: settingsHistory[0].id, revision: (await currentDashboard()).settingsRevision },
      renamed,
    )).status,
    200,
  );
  assert.equal((await currentDashboard()).settings.name, before.settings.name);
  assert.equal((await currentDashboard()).links[0].title, 'Version 10');
  const historyPath = path.join(dir, 'links-history.json');
  const currentVersions = async () => (await get('admin/links/history', renamed)).data.versions;
  const kept = await currentVersions();
  const rename = fs.rename;
  const proposal = { links: [legacy], revision: (await currentDashboard()).linksRevision };
  fs.rename = async (from, to) => {
    if (to === linksPath) throw new Error('Simulated commit error');
    return rename(from, to);
  };
  try {
    for (let i = 0; i < 10; i++) assert.equal((await put('links', proposal, renamed)).status, 503);
  } finally {
    fs.rename = rename;
  }
  await initialize();
  assert.deepEqual(await currentVersions(), kept);
  assert.equal((await currentDashboard()).linksRevision, proposal.revision);
  let interrupted = false;
  fs.rename = async (from, to) => {
    if (to === linksPath) interrupted = true;
    if (interrupted && to === historyPath) throw new Error('Simulated interruption after commit');
    return rename(from, to);
  };
  try {
    assert.equal((await put('links', proposal, renamed)).status, 200);
  } finally {
    fs.rename = rename;
  }
  await initialize();
  assert.deepEqual((await currentVersions()).slice(1), kept.slice(0, 9));
  assert.deepEqual((await currentDashboard()).links, [legacy]);
  const historyCopy = await fs.readFile(historyPath);
  await fs.writeFile(historyPath, '{');
  assert.equal((await request(server, '/readyz')).status, 503);
  assert.equal((await put('links', { links: [] }, renamed)).data.code, 'HISTORY_UNAVAILABLE');
  assert.deepEqual((await currentDashboard()).links, [legacy]);
  await fs.writeFile(historyPath, historyCopy);
  await fs.rename(linksPath, linksPath + '.held');
  assert.equal((await request(server, '/readyz')).status, 503);
  await assert.rejects(fs.access(linksPath), { code: 'ENOENT' });
  await fs.rename(linksPath + '.held', linksPath);
  assert.equal((await request(server, '/readyz')).status, 200);
  assert.equal(
    (await put('links', { links: [{ ...legacy, url: 'https://test.invalid/' + 'ä'.repeat(360) }] }, renamed)).status,
    400,
  );
  const oldData = await fs.readFile(linksPath);
  await fs.writeFile(linksPath, JSON.stringify({ links: [{ ...legacy, url: '' }] }));
  const repair = { links: [legacy], revision: (await currentDashboard()).linksRevision };
  assert.equal((await put('links', repair, renamed)).data.code, 'REPAIR_REQUIRED');
  assert.equal((await put('links', { ...repair, repair: true }, renamed)).status, 200);
  assert.ok((await fs.readdir(dir)).some((n) => n.startsWith('links-repair-')));
  await fs.writeFile(linksPath, oldData);
  const sessionsPath = path.join(dir, 'sessions.json');
  const sessionsDoc = JSON.parse(await fs.readFile(sessionsPath, 'utf8'));
  sessionsDoc.sessions[0].idleExpiresAt = Date.now() - 1;
  await fs.writeFile(sessionsPath, JSON.stringify(sessionsDoc));
  assert.equal((await get('data', renamed)).status, 401);
  await assert.rejects(fs.access(path.join(dir, 'session_secret')), { code: 'ENOENT' });
});
