# 🌍 Deployment

Pull request checks use local Supabase and never deploy. Merging to `main`
automatically pushes database migrations to the hosted
Supabase project, deploys the Edge Functions, and publishes the frontend
to GitHub Pages — after lint, unit, BDD and Lighthouse checks pass.
Decision records: [delivery](drs/dr-014-continuous-delivery.md) and
[populated upgrade checks](drs/dr-027-populated-upgrade-check.md).

## Document rollout and rollback

The [document migration](../supabase/migrations/20261211000001_document_content.sql)
backfills existing rows and checks parity inside the transaction. IDs,
timestamps, and relationships remain in place. The
[planning migration](../supabase/migrations/20261211000002_household_planning.sql)
adds empty private People, outcome and review storage; it doesn't infer
any of that data from existing headcounts or Meal status.

1. Rehearse the populated upgrade on an expendable local stack. The script
   resets **only the local stack for this checkout** to the pre-document
   version, applies synthetic data, upgrades, and checks old/new reads and
   writes. PR CI runs the same command:

   ```bash
   PATH="$PWD/node_modules/.bin:$PATH" \
     bash scripts/check-document-upgrade.sh --reset-disposable-local-stack
   ```

2. Before merging (which triggers deployment), verify a recoverable hosted
   backup or point-in-time restore point. Rehearse on an isolated
   production-sized fixture to assess rewrite duration and table locks.
   The content migration uses a five-second **lock wait** limit, not a
   five-second total runtime. Schedule a quiet window if needed; don't
   move hosted data into shared CI logs or artifacts.
3. Keep the existing order: database → Edge Functions → Pages. Verify
   that ordinary meals, legacy connector calls, public shares and Meal
   status still work, then smoke-test People and Outcomes. Existing app
   sessions can use ordinary features; sign in again before using the
   new private planning features.
4. On migration failure, stop before deploying the new Edge/UI and review
   the failed migration. If the migrations succeeded but the app or Edge
   deployment regresses, redeploy the previous app and Edge release
   **without reverting SQL**. The legacy columns and signatures are still
   kept in sync. Do not reset the hosted project. Use the verified backup
   only for a database incident under a separately reviewed restore plan.

## First-time setup

One-off configuration of the Supabase project, GitHub secrets/variables
and Auth URLs:

1. Create a project at [supabase.com](https://supabase.com) and a personal
   access token at
   [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens).
2. Repo → **Settings → Secrets and variables → Actions → Secrets**:
   `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`.
3. Same page → **Variables**: `SUPABASE_PROJECT_REF`,
   `VITE_SUPABASE_URL` (`https://<ref>.supabase.co`),
   `VITE_SUPABASE_ANON_KEY`. Set `PLUGIN_PUBLIC_URL` when the MCP endpoint uses
   a controlled proxy, and set `PLUGIN_AUTH_URL` only when Supabase Auth is
   exposed at a non-default public URL.
4. Repo → **Settings → Pages → Custom domain**: `www.plannyplanny.uk`
   (matches `public/CNAME`, which is copied into every deploy). At the DNS
   provider, add a `CNAME` record for `www` pointing at
   `<username>.github.io`, then tick **Enforce HTTPS** once the certificate
   is issued. See [drs/dr-021-custom-domain.md](drs/dr-021-custom-domain.md).
5. Supabase Dashboard → **Authentication → URL Configuration**: set Site
   URL to `https://www.plannyplanny.uk/` and add
   `https://www.plannyplanny.uk/**` to Redirect URLs. The MCP OAuth consent
   path (`/oauth/consent`) is relative to the Site URL, so it needs no
   separate entry.
6. Supabase Dashboard → **Authentication → OAuth Server**: enable OAuth
   2.1, set the authorization path to `/oauth/consent`, and enable dynamic
   client registration for MCP clients.
7. Supabase Dashboard → **Authentication → Signing Keys**: use an asymmetric
   ES256 or RS256 key. The authenticated MCP middleware does not accept legacy
   HS256 user tokens.
8. Push to `main` (or run the "Test & Deploy" workflow manually).

## ChatGPT plugin production domain

Public OpenAI plugin submission requires proof of control over the MCP
hostname, or an allowed parent hostname, using
`/.well-known/openai-apps-challenge`. The default
`<project-ref>.supabase.co` origin cannot prove control of the
`supabase.co` parent domain.

Before submission, configure either:

- a Supabase custom API domain plus a controlled parent website that can serve
  the verification token (`www.plannyplanny.uk` is now that parent); or
- a controlled reverse proxy/edge-worker hostname that forwards the submitted
  `/chatgpt-plugin/mcp` and `/chatgpt-plugin/mcp/oauth-protected-resource`
  paths to the deployed function and serves the root challenge itself.

Set `PLUGIN_PUBLIC_URL` to the public URL prefix immediately before
`/chatgpt-plugin`: use `https://<ref>.supabase.co/functions/v1` for direct
Supabase hosting or, for example, `https://mcp.plannyplanny.uk` for a root-level
proxy. This keeps the MCP resource identifier stable and aligned with the URL
submitted to OpenAI. OAuth discovery is intentionally advertised from
`PLUGIN_AUTH_URL`, which defaults to `https://<ref>.supabase.co/auth/v1`; the
proxy does not need to forward `/auth/v1`. See
[ChatGPT plugin](chatgpt-plugin.md) for the complete checklist.
