# Dashboard publishing

## Local demo

Run `pnpm dev:api:mock` and `pnpm dev:web` in separate terminals. The mock command enables the loopback dashboard on port 5173. Open `/history.html` to view and restore revisions, or use the existing dashboard to edit a project mandate. The local mode checks the dashboard origin and only runs with mock execution and without an approver token.

Saving an embedded Zunno mandate atomically updates its file. The game reads the saved file on its next move. Publishing changes the API gateway's active mandate. The API keeps local history in memory when it runs without Postgres. Use Postgres to keep published revisions across API restarts.

## Shared deployment

1. Configure Postgres, set `SWARAJ_DASHBOARD_MODE=shared`, and set `SWARAJ_DASHBOARD_ORIGIN` to the exact HTTPS origin of the dashboard. Serve `apps/web/dist` and proxy `/v1` and `/health` on that origin. Serve `index.html` for direct requests to `/projects`, `/projects/*`, and `/legacy/*`. Preserve request headers, including `Origin` and cookies.
2. Configure the project registry under `SWARAJ_EXAMPLES_DIR`. Provision dashboard accounts on the API server with `SWARAJ_DASHBOARD_ACCOUNTS`. Each account uses a separate high-entropy credential and a map from **application ID** to `read` or `owner`. An owner can write and publish. A reader can inspect mandates and history. Keep API and dashboard credentials separate.
3. Sign in at `/history.html`. The server issues an eight-hour cookie and stores its digest in Postgres. Removing an account or its project access takes effect on subsequent requests. The API startup applies the numbered migration before opening the listener.

Shared drafts live in Postgres. To seed a project from a local mandate file, open the dashboard, select the project, and paste the definition into its JSON editor before saving the first draft. Shared mode closes legacy mandate mutations, including direct agent registration. Publish the mandate before starting a live client. Agents continue to use their existing API authentication for action submission.

## Revision behavior

The workspace endpoint reports the saved draft separately from the active gateway revision. Save sends the expected draft revision. Publish sends the reviewed draft revision and the expected active hash. The editor shows mandate warnings and asks for confirmation before publishing. A stale save or publish returns HTTP 409. Use **Reload latest** to review the current draft. The editor asks before discarding unsaved changes.

History includes the version, canonical hash, publication time, actor, expiry, and exact mandate JSON. Older revisions registered before actor tracking may lack an actor. Restore publishes a new version and preserves the existing draft. Pending approvals tied to the previous active mandate can become stale.

The optional Base trading views require read access to the configured Base application. The project mandate editor and history page use each project's own access settings.
