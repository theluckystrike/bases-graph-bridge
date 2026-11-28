# Bases Graph Bridge

Inspect frontmatter and Bases property links and sync clean link bridges so Graph View renders those edges.

Bases Graph Bridge reads YAML frontmatter property links and `.base` filter definitions, shows them in a dedicated side-panel inspector, and writes deterministic collapsible link bridge blocks so Obsidian Graph View and Backlinks index every edge. Your existing notes, frontmatter, and line endings stay intact.

<img src="https://raw.githubusercontent.com/theluckystrike/bases-graph-bridge/HEAD/docs/walkthrough.gif" alt="Inspecting YAML property links, generating a collapsible Base link bridge, and viewing the Pro audit report" width="720">

## Features

### Side-panel property and Base link inspector

<img src="https://raw.githubusercontent.com/theluckystrike/bases-graph-bridge/HEAD/docs/inspector.png" alt="Side-panel Property Link Inspector listing YAML frontmatter links and Base filter targets for the active file" width="720">

Open the Property Link Inspector from the ribbon icon or the command palette. When a Markdown note is active, the panel lists every wikilink, embed, and internal Markdown link stored in YAML frontmatter (scalars, inline arrays, multi-line lists, and nested maps). When a `.base` file is active, the panel parses its folder, tag, property, and `file.hasLink` filters and lists every resolved target note. Select any target to open it directly.

### One-click collapsible link bridge for a Base or note

<img src="https://raw.githubusercontent.com/theluckystrike/bases-graph-bridge/HEAD/docs/base-bridge.png" alt="A managed collapsible callout link bridge generated for a Base file with deterministic HTML comment markers" width="720">

Run "Generate link bridge for a Base file" (or right-click any `.base` file in the file explorer) to create or refresh a companion Markdown bridge note. Run "Generate frontmatter link bridge in active note" to insert or update a managed bridge block inside the active note.

- Bridge blocks use a collapsed callout (`> [!note]- Bases Graph Bridge`) or a compact inline link line so Reading View and Live Preview stay tidy while Graph View indexes every wikilink.
- Deterministic HTML markers (`<!-- bases-graph-bridge:start ... -->` and `<!-- bases-graph-bridge:end -->`) keep repeated runs idempotent.
- User notes outside the markers and existing CRLF or LF line endings are preserved on every update.

### Vault-wide sync, property filters, and link audits (Pro)

<img src="https://raw.githubusercontent.com/theluckystrike/bases-graph-bridge/HEAD/docs/audit-report.png" alt="Property and Base link audit modal showing broken property links, unbridged notes, and orphaned bridges" width="720">

With Pro, run "Sync all bases and frontmatter link bridges across vault (pro)" to update every `.base` companion bridge and every note with frontmatter property links in one pass. You can also turn on debounced auto-sync in Settings so bridge blocks stay current as notes change. Configure a custom property allowlist (for example, `parent, related, project`) to bridge only selected fields, or a blocklist (for example, `template, cover`) to skip noisy properties across the inspector, sync engine, and audit report.

Run "Audit orphan and broken property links (pro)" to scan your vault for:

- Broken property or Base links pointing to notes that do not exist.
- Notes with frontmatter property links that do not have a managed bridge block yet.
- Orphaned bridge notes whose source `.base` file was deleted, or notes with stale bridge blocks that no longer have property links.

Export the full report as a Markdown note, run one-click safe cleanup (which strips managed blocks and trashes bridge-only notes without deleting notes that contain user text), or roll back the last sync snapshot atomically.

### Clear settings and interactive Pro demos

<img src="https://raw.githubusercontent.com/theluckystrike/bases-graph-bridge/HEAD/docs/settings.png" alt="Plugin settings tab showing bridge style, bridge folder, property filters, and interactive What Pro adds demos" width="720">

Open Settings to choose the bridge block style, companion bridge folder, suffix, callout title, and property filters. The built-in "What Pro adds" section includes interactive demos running on local sample data so you can preview vault-wide sync, allowlist and blocklist filtering, and link audits without touching your vault.

## Install

Open Settings, select Community plugins, select Browse, and search for "Bases Graph Bridge". Select Install, then Enable.

To install manually, copy `main.js`, `manifest.json`, and `styles.css` from the latest release into `<vault>/.obsidian/plugins/bases-graph-bridge/`, then reload and enable the plugin. Works on desktop and mobile.

## Usage

### Quick start

1. Enable Bases Graph Bridge in Settings under Community plugins.
2. Select the ribbon icon or run "Open property link inspector" to open the side panel.
3. Open a note with YAML frontmatter links (`parent: "[[Roadmap]]"`) and select "Generate note bridge", or right-click a `.base` file and select "Generate Graph View link bridge".
4. Open Graph View to verify that the bridged edges now appear.
5. With Pro, configure an allowlist or blocklist in Settings, run vault-wide sync, or run the broken-link audit.

### Free commands

- Open property link inspector: open or reveal the right-sidebar inspector view.
- Generate link bridge for a Base file: create or update the companion bridge note for the active `.base` file or a chosen `.base` file.
- Generate frontmatter link bridge in active note: insert or update the managed bridge block in the active Markdown note.

### Pro commands

- Sync all Bases and frontmatter link bridges across vault (Pro): update all `.base` bridges and frontmatter bridge blocks across the vault and save a rollback snapshot.
- Audit orphan and broken property links (Pro): open the vault audit modal with Markdown export and orphan cleanup.
- Clean up all managed graph bridges safely (Pro): strip managed blocks and trash bridge-only companion notes while preserving user text.
- Rollback last vault graph sync (Pro): restore every file touched by the latest sync or cleanup snapshot.
- What Pro adds: open the Pro overview and interactive local demos.

## Settings

### Bridge output

- Bridge block style: collapsible callout (default) or compact inline link line.
- Base bridge note folder: optional vault folder for companion Base bridge notes; leave empty to save beside each `.base` file.
- Base bridge note suffix: suffix appended to the `.base` name (default: ` Bridge`).
- Callout title: heading shown on the collapsed bridge callout.
- Show property labels: include the source frontmatter property name beside each bridged wikilink.

### Vault-wide sync, filters, and rollback (Pro)

- Auto-sync vault on changes: debounced automatic sync when Markdown notes or `.base` files change.
- Property filter mode: choose All properties, Allowlist only, or Exclude blocklist.
- Property allowlist: comma-separated property names to include in allowlist mode.
- Property blocklist: comma-separated property names to skip in blocklist mode.
- Rollback last sync: restore the previous sync snapshot in one click.

## FAQ

### Why not put bridged links inside Obsidian comments (`%% ... %%`)?

Obsidian ignores links inside `%% ... %%` comments and HTML comments when building Graph View and Backlinks. A collapsed callout wrapped in HTML comment markers keeps your note visually clean while letting Graph View index every edge natively.

### Will syncing overwrite my own notes or change my line endings?

No. Updates replace only the lines between `<!-- bases-graph-bridge:start ... -->` and `<!-- bases-graph-bridge:end -->` using atomic `vault.process` writes. Text outside the markers and existing CRLF or LF line endings stay untouched.

### Is safe cleanup destructive?

No. Safe cleanup removes only managed bridge blocks. A companion `.base` bridge note is moved to trash only if it contains no user text outside the managed markers. Every sync and cleanup also saves a session rollback snapshot.

## Payment, account and network

The core features are free. Pro features need a GitHub Sponsors sponsorship of theluckystrike: $5 a month or more, or $15 once. A total payment of $15 meets the payment requirement for Pro without further payment. Sign-in and the checks below still apply. Your notes stay readable and editable with or without Pro.

[One payment turns on Pro in every NoteMods plugin](https://notemods.com/pro/).

GitHub handles the payment. Sponsor at https://notemods.com/pro/go?p=bases-graph-bridge&s=readme. You need no account for the free features. Pro needs the GitHub account that sponsors.

Until you select "Sign in with GitHub" in the settings, Bases Graph Bridge makes no network requests. Sign in uses the GitHub device flow. Bases Graph Bridge sends its public client ID and the scope `read:user` to `https://github.com/login/device/code` and shows you a code. While you enter the code at https://github.com/login/device, it asks `https://github.com/login/oauth/access_token` every few seconds to check the sign-in status. The scope permits profile reads only. GitHub needs this access to show the sponsorship tier. It grants no repository scope and no write access.

After sign in, Bases Graph Bridge sends one query to `https://api.github.com/graphql`. It checks if the signed-in account sponsors theluckystrike. It asks for the tier and the total payment to theluckystrike. The plugin reuses a successful check for 7 days. Failed checks can retry after 6 hours. Select Refresh to request an earlier check. It sends no note content, file names or other vault data, and it has no telemetry.

After a successful check, Pro can work offline for up to 14 days. Sign out or a negative sponsorship answer turns Pro off. The plugin stores the GitHub token through the secret storage API of Obsidian. It does not put the token in its saved settings or its local sponsorship data. The local storage of this device keeps your GitHub login, the tier and the time of the last check. Sign out clears the token. You can also revoke the access in your GitHub settings, under Applications.

## Support

Report bugs or request features on the GitHub issue tracker for Bases Graph Bridge.
