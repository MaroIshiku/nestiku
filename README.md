# Nestiku - Personal Startpage

Personal startpage for private self-hosting setups.

Nestiku is a small, secure startpage with search, weather, bookmarks, first-run setup and a focused settings area. The interface follows the Pixel Soft Utility design direction: calm, consistent, touch-friendly and clear on desktop.

## Features

- protected personal startpage with clock, greeting, weather and search
- bookmarks with accent colors, text icons or cached favicons
- create and edit from the start page, undo the last change, drag to reorder or choose a position
- optional pinned bookmarks, groups and unique shortcuts, with a paginated list of up to 200 sites
- search across all pages by title, host, group or shortcut, including local hosts with ports
- preview browser HTML or JSON imports and export bookmarks to a private JSON file
- manage active device sessions individually under Profile → Sessions
- optional six-hour weather outlook on demand
- switchable bookmark view: icons or list
- settings for location, weather, search engine and account data
- appearance controls in the profile menu
- first-run setup for the first admin account
- local JSON storage under `/data`
- Docker image for amd64 and arm64

## Upgrade an existing installation

Keep the installed Compose definition, both inline environment values, the existing bind source, network, port and container user. Replace only the image reference with a tested release digest after backing up. Do not copy the example volume path over an existing host path. An empty mount shows the initial setup screen. Stop and check the mount if this happens on upgrade.

The main Compose file is intended for direct editing in ZimaOS. Provide distinct secret values directly in its environment editor. A configured SESSION_SECRET takes precedence over the generated file. Preserve the same value across upgrades. The installer does not need a .env file. The optional CLI overlay below is only for new deployments that take their secrets from environment variables.

## New CLI installation

```bash
mkdir -p /DATA/AppData/nestiku/data
cp .env.example .env
```

Set at least `ISHIKU_SETUP_SECRET` in `.env`. A custom `SESSION_SECRET` is recommended; if it is empty, Nestiku creates a persistent secret at `/data/session_secret` on first start.

```bash
docker compose -f docker-compose.yml -f docker-compose.env.yml up -d
```

Open:

```text
http://localhost:65004
```

The container listens on port `8080` internally and publishes the centrally assigned port `65004` on the host.

## Docker Compose

The Compose file is designed for self-hosting and appliance setups:

- pinned Compose image: `ghcr.io/maroishiku/nestiku:2.2.0`
- rolling image for the latest verified main build: `ghcr.io/maroishiku/nestiku:latest`
- long-syntax port mapping `65004 -> 8080`
- persistent bind mount `/DATA/AppData/nestiku/data -> /data`
- installer-compatible `SESSION_SECRET` and `ISHIKU_SETUP_SECRET` environment variables
- automatic persistent session secret at `/data/session_secret` if `SESSION_SECRET` is empty
- read-only container with `tmpfs` for `/tmp`
- `cap_drop: ALL`, `no-new-privileges`, `privileged: false`
- `cap_add: CHOWN, DAC_OVERRIDE, SETGID, SETUID` for the entrypoint permission handoff, including restrictive fresh bind directories
- healthcheck against `/readyz`
- CasaOS/ZimaOS-style `x-casaos` metadata

## GHCR

If an installer cannot pull the image, check that GitHub Packages exposes `ghcr.io/maroishiku/nestiku` publicly. The workflow under `.github/workflows/publish-image.yml` publishes a SHA tag and promotes a tested digest to `main` and `latest`. The release workflow separately promotes version tags. Verify the exact registry tag or digest before upgrading.

## First Setup

The setup screen appears automatically on first open. You need:

- setup secret from `ISHIKU_SETUP_SECRET`
- display name
- admin username
- admin password

The admin password must be at least 12 characters long and must not match the setup secret. Public registration is closed after the first admin account is created.

## Security Notes

- no default credentials
- setup secret is checked server-side
- setup secret is supplied through `ISHIKU_SETUP_SECRET`
- session secret is loaded from `SESSION_SECRET` or persisted under `/data/session_secret`
- favicon requests block local and private target addresses
- Docker Compose runs the container read-only, drops all ambient Linux capabilities, and keeps only the four startup capabilities listed below with `no-new-privileges`
- the entrypoint starts with only `CHOWN`, `DAC_OVERRIDE`, `SETUID`, and `SETGID`, repairs ownership of a fresh ZimaOS bind mount, then drops all capabilities and runs Nestiku as fixed UID/GID `10001`
- the `/data` bind mount uses private SELinux relabeling where supported
- the application only writes to `/data`
- CPU, memory and PID limits are set
- passwords are hashed with Argon2id (19 MiB, two iterations, parallelism one); legacy scrypt hashes are upgraded after a successful sign-in
- sessions are server-side, revocable, idle-limited and absolute-expiring with CSRF protection
- session cookies are `HttpOnly`, `SameSite=Lax` and secure when served behind HTTPS
- Content Security Policy blocks third-party scripts and frames
- security-relevant sign-in, credential and session events are retained in `/data/audit.json` with request IDs and without secrets
- API errors include a stable code, message and request ID while retaining the legacy `error` field for compatibility

## On a phone

- Swipe across the bookmarks to change pages, or use the page buttons. In Edit, tap a bookmark and change Position to move it.
- Tap the engine abbreviation next to the search field to change the search provider for this tab.
- Tap the plus button to add a bookmark. The URL keyboard's Next action selects the suggested title. Save and Cancel stay at the bottom of the editor.
- In Profile → Appearance, enable Compact layout for smaller tiles. With adaptive columns enabled, phones from 380 to 560 CSS pixels wide show three columns in compact mode and two by default.

## Everyday use

- Use / to focus search. Typing filters the local list. Select a match with the arrow keys and press Enter to open it. Type an exact shortcut and press Enter to open its bookmark. Otherwise, with no selection, Enter opens an address or searches the web. Include the http:// prefix for unencrypted local services. The engine picker applies to the current page. Settings controls the saved default.
- Use Add bookmark to save once. Edit opens management mode. Select a tile to change its details, position or group. Drag within the unfiltered page. Positions refer to all bookmarks. Undo restores the previous list until the next change or reload.
- Find icon is optional and may contact the public site and DuckDuckGo. Initials and local symbols work offline and for private services. In Profile → Appearance, choose Compact layout or expand Customize this device. Choose Centered, Side by side or Wide desktop, hide the clock or greeting, or open bookmarks in new tabs. Adaptive columns adjust to available space without changing the saved page size. Disable them to use the configured column count. Weather sends configured coordinates to Open-Meteo when enabled. The forecast loads only when opened.
- Import and export is in Edit or the empty state. A preview skips duplicate addresses, invalid rows and conflicting shortcuts. No additions are saved above the limit. The export can include private URLs. It is not a full backup.
- The server checks revisions from current clients before overwriting bookmarks or settings. If a conflict appears, copy any unsaved fields before reloading. Older clients without revisions still support full-document writes. Reload open tabs after updating.
- Signing in on a second device retains the first session. Changing password or username revokes other sessions and rotates this browser session. Labels are approximate browser and operating system names, not device identifiers. An existing session may be labelled Browser.
- For non-local access use a trusted HTTPS proxy, preserve the original scheme and set NESTIKU_COOKIE_SECURE=true. Restrict direct access to the service port to the intended network. Keep the existing single application instance per data directory.

## Backup, restore and rollback

1. Record the deployed image digest and the actual bind source mounted at /data. Stop the service and take a private, permission-preserving snapshot of that entire directory. Store the installer configuration and runtime secrets separately in protected storage.
2. Keep the original snapshot untouched. Restore a copy to an isolated directory and check that the runtime user can read and write it. Never run two instances against the same directory.
3. Start the intended image with the same secret source on an isolated port. Check /readyz, sign in, verify link order, icons, settings and a restart. Avoid exposing a restored copy with live sessions. Revoke restored sessions before serving traffic.
4. To roll back, stop the new container, preserve a separate copy of newer data, and restore the previous image digest, configuration and matching snapshot. Changes after the snapshot must be reconciled separately. Older releases can discard new bookmark properties when saving.
5. Existing link files require no conversion at startup. Optional pinned, group and shortcut keys are stored only when used. The application still uses local JSON files.

## Health Endpoints

```text
/healthz
/readyz
```

## Data Files

Nestiku stores all mutable data below `/data`:

```text
/data/auth.json
/data/settings.json
/data/links.json
/data/sessions.json
/data/audit.json
/data/icons/
/data/session_secret
```

Upgrading from a release before 2.1.0 signs out existing browser sessions once; application data and legacy password hashes remain compatible.

On Linux hosts, you may need to grant write access to the runtime user:

```bash
sudo mkdir -p /DATA/AppData/nestiku/data
sudo chown -R 10001:10001 /DATA/AppData/nestiku/data
```

## Local Development

```bash
npm ci
export ISHIKU_SETUP_SECRET="$(openssl rand -hex 32)"
npm run dev
```

Environment variables:

```text
PORT=8080
HOST=0.0.0.0
NESTIKU_DATA_DIR=./data
SESSION_SECRET=
ISHIKU_SETUP_SECRET=
```

## Build

```bash
docker build -t nestiku:local .
```

Node.js 24 or newer is required for local development and verification.

## License

MIT

## AI Notice

This project was created and refined with help from ChatGPT Codex. Operation, review, security and publication remain the responsibility of the repository owner.
