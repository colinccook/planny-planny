# 🍽️ Planny Planny

**A baby-led, healthy family meal planner my partner and I actually use —
and not a single line of it was written by hand.**

Planny Planny is a long-term hobby project and a working experiment in
**vibe coding**: every feature, database migration, test and document in
this repository was produced by AI agents under my direction. It will
never be mainstream, and it doesn't need to be — it's the little tool our
household plans meals with, and a demonstration that AI-authored software
can be shipped *confidently* when it's wrapped in serious engineering
discipline.

> ⚠️ **Still a prototype.** Personal, non-production, rough edges and
> breaking changes expected.

## ⚡ The flagship trick: realtime household collaboration

Open the plan on two phones. Change a meal, drop an idea, tick a todo,
react with a 👍 — and it appears on the other screen **instantly**. No
refresh, no polling. Every write goes through Supabase's REST API (with
row-level security deciding who may do what), Postgres broadcasts the
change over **Supabase Realtime**, and each device's TanStack Query cache
updates in place — with a little sound effect for the fun moments.

A whole household genuinely plans together on this: five access levels,
from Owner down to a read-only public share link, all enforced *in the
database* by RLS policies, not in the UI. → [docs/permissions.md](docs/permissions.md)

## ✨ Everything else it does

- **🗓️ [Perpetual calendar](docs/features/meal-calendar.md).** A mobile-first, swipeable scrolling calendar
  of meals with day themes ("Oily Fish Monday") and per-day headcounts
  (adults, children, babies and visitors). Moving a meal keeps its ingredients,
  reactions, Meal status and outcome ticks; copying starts a fresh review.
- **🥕 [Ingredient tracking](docs/features/ingredients.md).** Tag meals with ingredients, star favourites
  to encourage variety, and see usage across your whole meal history.
- **🛒 [Store Cupboard](docs/features/store-cupboard.md).** Build a shopping list from upcoming meals.
  Ingredient names and warnings stay in sync. If the list can't refresh, retry before sharing.
- **👨‍👩‍👧 [Households](docs/features/households.md).** Invite family by email; users can belong to several
  households. Each [public link](docs/features/household-sharing.md) shows just its own plan.
- **👥 [People](docs/features/people.md).** Plan for diners without inviting
  them. Add an optional birth year and month, opt into People-based headcounts,
  and set goals for the household or an individual.
- **💡 [Ideas, reactions & todos](docs/features/reactions.md).** Lightweight meal ideas per day, 👍
  reactions, and [todos](docs/features/todos.md) with meal previews even for dates outside the next fortnight.
- **🪄 [AI meal suggestions](docs/features/ai-meal-suggestions.md).** A magic-wand prompt builder, plus a
  [streamable-HTTP ChatGPT plugin](docs/features/chatgpt-plugin.md) with OAuth
  consent, RLS-protected household tools and revocable access.
- **🤝 Add to Claude.** We do
  [@ClaudeIntegration](docs/features/claude-integration.md): the same MCP
  server works as a Claude custom connector — an "Add to Claude" card in
  Settings gives copy-paste instructions and the server URL, with sign-in
  handled by OAuth and automatic client registration. Claude follows your
  active household, can list your memberships and switch households in chat;
  a sole household works without any manual selection. Ask it *"what haven't
  we eaten for a while?"* or *"what are our most-used ingredients?"* — compact
  per-dish and per-ingredient history tools let it reason over a whole year
  of meals without drowning in rows. Owner/Member connections can use recent
  goal history and add outcome ticks they explain and you can correct.
  Claude can also correct a diner's portion category or age estimate and
  create, edit, or archive goals after asking you to confirm each change.
- **🌱 [Meal status and outcomes](docs/features/meal-outcomes.md).** Mark what
  got cooked and eaten, or why it didn't. Separately, tick the personal or
  household outcomes supported by any meal or plan. Reviews are optional,
  and the success counter still measures meals that happened.

## 🤖 100% vibe coded — here's why that's safe

I haven't written a line of this app, and I can still change it with
confidence. That's the interesting part, and it comes down to guardrails,
not luck:

- **100+ BDD scenarios** across 40+ Gherkin feature files — Playwright +
  playwright-bdd drive the *real* app against a *real* local Supabase
  container (integration suite), plus a lighter component suite with no
  backend.
- **Unit tests (Vitest)** beside every piece of pure logic in `src/lib/`
  and `src/hooks/`, with test names that describe behaviour, never
  implementation — refactors don't force renames.
- **CI gates everything:** unit tests, lint, type-checking and focused
  Supabase integration smoke on PRs, including a populated database upgrade.
  The full `main` pipeline still gates deploy. → [dr-027](docs/drs/dr-027-populated-upgrade-check.md)
- **Continuous delivery:** every green push to `main` auto-deploys
  migrations, Edge Functions and the static frontend. → [docs/deployment.md](docs/deployment.md)
- **Flexible content, enforced boundaries:** versioned JSONB keeps optional
  content easy to evolve, while Postgres still enforces identities,
  relationships, and access. Migrations are append-only and schema types
  are generated from the database. → [dr-025](docs/drs/dr-025-document-content.md)
- **TypeScript strict mode, no `any`** — the compiler is a reviewer too.
- **Decisions are written down:** every architectural choice is an
  append-only decision record with alternatives and trade-offs, indexed in
  [#DecisionRecords](docs/drs.md), so neither humans nor agents re-litigate
  settled questions.
- **Everything is searchable:** indexed
  [@Features](docs/features.md), [#DecisionRecords](docs/drs.md), and
  [!UiComponents](docs/ui-components.md) connect documentation to the tests
  that prove each behaviour.

## 🧰 Technology stack

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React 19 + Vite + TypeScript (strict) + Tailwind v4 | Mainstream, agent-friendly, statically buildable, mobile-first → [dr-004](docs/drs/dr-004-frontend.md) |
| Server state | TanStack Query (no global store) | Server state lives in one cache; Realtime pushes patch it in place |
| Backend | Supabase (Postgres, Auth, PostgREST, Realtime, Edge Functions) | Real SQL with database-enforced security; the identical stack runs locally in Docker → [dr-002](docs/drs/dr-002-backend.md) |
| Architecture | Static SPA talking directly to Supabase | Realtime collaboration and RLS-enforced isolation with **no custom server to operate** → [dr-001](docs/drs/dr-001-high-level-architecture.md) |
| Hosting & CI/CD | GitHub Pages + GitHub Actions | Free, and already where the code lives → [dr-012](docs/drs/dr-012-hosting-platform.md) |
| Testing | Vitest + Playwright + playwright-bdd + Lighthouse | Behaviour-first pyramid → [dr-006](docs/drs/dr-006-unit-testing.md), [dr-007](docs/drs/dr-007-integration-testing.md) |

## 🚀 Running locally

**Prerequisites:** [Node.js](https://nodejs.org/) v24.21.0 LTS (see `.nvmrc`)
and [Docker](https://www.docker.com/) (the Supabase CLI uses it for the
local backend).

```bash
npm install               # install dependencies
npx supabase start        # boot the local backend (Postgres, Auth, Realtime) in Docker
cp .env.example .env      # env vars; the defaults match the local instance
npm run dev               # start the app → http://localhost:5173
```

`supabase start` applies every migration in `supabase/migrations/` on
first boot. On an existing local stack, `npx supabase migration up --local`
applies pending migrations without resetting data. The [populated upgrade
rehearsal](docs/deployment.md#document-rollout-and-rollback) requires a
disposable local stack.

Run the tests:

```bash
npm test                  # unit tests (Vitest)
npm run test:component    # component BDD (no backend needed)
npm run test:integration  # integration BDD (needs `supabase start`)
npm run test:e2e          # both BDD suites
```

## 📖 Documentation

| You want to… | Read |
| --- | --- |
| Look up product behaviour by `@Feature` | **[@Features](docs/features.md)** |
| Look up a rendered surface by `!UiComponent` | **[!UiComponents](docs/ui-components.md)** |
| Learn how the stack works (TypeScript, React, Postgres/Supabase, …) — in depth, with pointers into this codebase | **[docs/walkthrough/](docs/walkthrough/README.md)** |
| Know *why* anything is the way it is | **[#DecisionRecords](docs/drs.md)** |
| Work on the repo as an AI agent | [.github/copilot-instructions.md](.github/copilot-instructions.md) |
| Understand outcomes | [docs/outcomes.md](docs/outcomes.md) |
| Understand the five access levels | [docs/permissions.md](docs/permissions.md) |
| Audit what anonymous (public link) visitors can reach | [docs/public.md](docs/public.md) |
| Set up the ChatGPT plugin | [docs/chatgpt-plugin.md](docs/chatgpt-plugin.md) |
| Prepare the ChatGPT directory submission | [docs/chatgpt-plugin-submission.md](docs/chatgpt-plugin-submission.md) |
| Deploy your own instance | [docs/deployment.md](docs/deployment.md) |
| Test the Edge Functions locally | [docs/edge-functions-testing.md](docs/edge-functions-testing.md) |
| Add a loading state that matches the app's skeletons | [docs/skeleton-strategy.md](docs/skeleton-strategy.md) |

## 📄 License

MIT
