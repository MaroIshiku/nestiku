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

## Saving and recovery in 2.4.1

A browser checks the saved list after a lost response. An old undo is invalidated when the list is refreshed from a newer revision. Account forms submit changed profile fields and their original values to detect overlapping edits. Reload existing tabs after upgrading.

The history file can contain a pending snapshot while a save is in progress. The server compares the live revision with both sides of that change on restart. A failed main write leaves the ten committed entries intact. If a history file cannot be read, readiness reports a problem and that category stays read-only. Back up the entire directory before investigating. Restore the matching files from a known good snapshot. Do not remove the live data or start a new setup on an unexpected empty mount.

The readiness check never creates missing files. Startup initializes new installations. An existing account requires its links and settings files. When correcting invalid old bookmarks, saving the validated replacement requires confirmation and preserves the original list in a separate private links-repair file under the data directory. Keep this file with your private backups.

## New in 2.5.0

- Open **Profile → Start page → Layout & preview**. Choose Phone, Desktop or Wall display, move the four sections with the arrow buttons or hide individual panels. A custom order stacks the sections. Restore opening layout reverses layout edits made since opening the panel. Color and mode overrides take priority over the shared Appearance choices.
- **Cards & groups** controls the view, address labels, favorite style, optional quick action buttons, new group behavior and compact editor. Editing still shows shared addresses and layout. With collapsible groups enabled, use Manage groups to set the order and symbols on this browser. Renaming, merging and removing a group updates bookmarks on all devices after confirmation. The group jump appears with three or more sections.
- Tap the floating search button when the field is out of sight. Escape with an empty query returns to the previous position. Choose an exact matching title first or restrict submissions to local bookmarks. Local-only mode also disables direct URL navigation and web shortcuts in the search field. In a web-enabled mode, type `!` to list providers. The last suggestion expands longer lists of bookmark results.
- Open **Quick actions → On this browser** to save an alternate address, a local icon or a monitor name. Enable alternate addresses under Cards & groups. Copy and open use the chosen destination. No network detection is performed. Local icons are resized to a 96-pixel PNG. With multiple favorites, set the position in the favorites bar here independently of the shared order. The optional recent bar remembers the last six bookmark identities on this browser. Enable Remember last filter and page to return to the last manually selected page or group filter. Local options follow unambiguous title and address edits made here. Identical title and address pairs share those options.
- **Layout backup & reset** exports only Start page layout choices, card options and color overrides. Imported files require confirmation. Bookmark addresses, photos, search providers, recent visits, group names and account details are excluded. The other Appearance settings stay on the original device. Local addresses, monitor names, images and preferences can persist after a bookmark is removed or a user signs out. Clear saved local options before sharing a browser profile.
- A visible tab checks for newer bookmark or settings revisions after a change in a sibling tab where supported and on returning to the tab. A notice offers to reload. Finish editing before reloading. The server still checks the original revision on save.
- Existing installations keep their mounted directory, ports and direct environment secrets. Browser settings are optional. Reload open pages once after updating. Follow the backup and rollback steps below before changing an existing container.

## Personalize the start page

Open **Profile → Start page** to choose what comes first (clock and weather, search or bookmarks), tile size, sort order and background. Enable a scrollable favorites bar, collapsible groups or Minimal view. Edit still uses the shared order and page controls. The default layout includes a search jump whenever search scrolls out of view. Disable it in Layout & preview.

These choices, device favorites and custom search shortcuts live in browser storage. A device pin overrides the shared setting for that bookmark title and URL. Reset device favorites to follow the shared pins again. An unambiguous rename on this browser carries the local favorite setting forward. Other devices still identify a bookmark by its title and address.

A local photo stays in this browser. Choose a JPEG, PNG or WebP up to 6 MB and 24 megapixels. The browser saves a resized JPEG. Anyone with access to the browser profile can access this data even after sign-out. Use Remove photo to erase the saved copy.

Search with `!yt music`, `!wiki Hamburg` or `!gh nestiku`. Add your own under **Search shortcuts** with a single `{q}` in a trusted search URL such as `https://example.org/search?q={q}`. The browser encodes the query and opens the destination on submit. Do not include secrets in the template.

## Optional service status

By default Nestiku makes no service status requests. To enable them, set `NESTIKU_KUMA_PAGE` in the Nestiku container environment to a reachable Uptime Kuma status page such as `http://uptime-kuma:3001/status/home`. Use a page that needs no cookies, credentials or redirects. Enable **Show service status** under **Profile → Start page** on the desired browser.

Nestiku reads the configured page and its heartbeats on demand, caches results for a minute and matches monitor names to bookmark titles ignoring case. Duplicate names and readings over 15 minutes old show as Unknown. The status caption reports the last check or an unavailable page. Unmatched bookmarks have no badge. A browser-specific monitor name takes precedence over the bookmark title. Nestiku never probes the saved bookmark addresses for these checks.

## On a phone

- Long-press a bookmark or favorite to edit, move, pin or copy its address. Use Shift+F10 with a focused bookmark for the same menu.
- On browsers supporting CloseWatcher, system Back dismisses a sheet or returns to its parent. The bookmark editor asks before dismissing unsaved edits with Back or Escape.
- Choose Edit → Select multiple to group, move, pin or delete several bookmarks. Use the filter to select matches. The total includes selections hidden by a later filter. Undo reverses the action.
- Swipe across the bookmarks to change pages, or use the page buttons. In Edit, tap a bookmark and change Position to move it.
- Tap the engine abbreviation next to the search field to change the search provider for this tab.
- Tap the plus button to add a bookmark. The URL keyboard's Next action selects the suggested title. Save and Cancel stay at the bottom of the editor.
- In Profile → Appearance, enable Compact layout for smaller tiles. With adaptive columns enabled, phones from 380 to 560 CSS pixels wide show three columns in compact mode and two by default.

## Everyday use

- Use / to focus search. Typing filters the local list. Select a match with the arrow keys and press Enter to open it. Type an exact shortcut and press Enter to open its bookmark. In default mode, with no selection, Enter opens an address or searches the web. Include the http:// prefix for unencrypted local services. The engine picker applies to the current page. Settings controls the saved default.
- Use Add bookmark to save once. Edit opens management mode. Select a tile to change its details, position or group. Drag within the unfiltered page. Positions refer to all bookmarks. Undo restores the previous list until the next change or reload.
- Find icon is optional and may contact the public site and DuckDuckGo. Initials and local service icons work without external lookups. Reuse saved icons lists unique cached icons referenced by existing bookmarks. In Profile → Appearance, choose Compact layout or expand Customize this device. Choose Centered, Side by side or Wide desktop, hide the clock or greeting, or open bookmarks in new tabs. Adaptive columns adjust to available space without changing the saved page size. Disable them to use the configured column count. Weather sends configured coordinates to Open-Meteo when enabled. The forecast loads when opened and refreshes every 15 minutes while open and visible.
- Import and export is in Edit or the empty state. Filter the preview by title, address, group or shortcut conflict. Select individual rows. Selection buttons act on the entire file. It skips duplicate addresses and invalid rows. Select a shortcut conflict explicitly to import the bookmark without that shortcut. No additions are saved above the limit. The export can include private URLs. It is not a full backup.
- The server checks revisions from current clients before overwriting bookmarks or settings. If a conflict appears, copy any unsaved fields before reloading. Older clients without revisions still support full-document writes. Reload open tabs after updating.
- Signing in on a second device retains the first session. Changing password or username revokes other sessions and rotates this browser session. Labels are approximate browser and operating system names, not device identifiers. An existing session may be labelled Browser.
- For non-local access use a trusted HTTPS proxy, preserve the original scheme and set NESTIKU_COOKIE_SECURE=true. Restrict direct access to the service port to the intended network. Keep the existing single application instance per data directory.

## Backup, restore and rollback

**Profile → Restore** offers up to ten previous versions each of bookmarks and dashboard settings. A changed save or restore records the prior version on the same volume. Select one category and confirm to replace it. A stale browser must reload before restoring. Old URLs, titles and location settings can remain in these files after edits or deletion. Protect them like the original data.

Choose **Bookmarks → Choose bookmarks** to inspect an earlier list. Only missing addresses are offered for addition. Restore selected appends them in snapshot order. A conflicting shortcut is shown in advance and omitted. Existing entries are kept. A greeting that follows the profile name now also gets a settings snapshot when renamed.

This history excludes account records, passwords, sessions, browser preferences, photos and icon files. It cannot recover a lost volume. For a full backup or rollback follow these steps.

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
/data/links-history.json
/data/settings-history.json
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

Use `npm run check` with Playwright Chromium installed. To run the separate mobile WebKit checks on a supported test host, install the matching browser with `node node_modules/@playwright/test/cli.js install webkit` and run `npm run test:webkit`. Touch injection via the Chrome DevTools Protocol stays in the Chromium suite.

## Build

```bash
docker build -t nestiku:local .
```

Node.js 24 or newer is required for local development and verification.

## License

MIT

## AI Notice

This project was created and refined with help from ChatGPT Codex. Operation, review, security and publication remain the responsibility of the repository owner.
