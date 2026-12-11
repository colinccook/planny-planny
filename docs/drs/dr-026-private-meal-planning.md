# DR-026: People, optional meal outcomes, and connected planners

- **Status:** Active
- **Themes:** `#HouseholdPlanning`, `#ChatGptPlugin`
- **Extends:** [DR-017](dr-017-chatgpt-plugin.md), [DR-024](dr-024-mcp-meal-continuation.md), [DR-025](dr-025-document-content.md)

## Context

A person eating the meals is not necessarily a user, and a user planning
the meals may be a paid planner rather than someone who eats them. Whether a
meal happened does not tell us whether its plan supported a household or
personal goal. These goals and children's ages must not inherit the public
visibility of shared meals.

## Decision

- Owners and Members manage private versioned roster, goal, and review
  documents. Use optional birth year and month, no day. Meal portions are
  manual until explicitly switched to active-person counts; signed-in
  collaborators can see the aggregate, and day adjustments still apply.
- Meal status retains its audience, date rules, API, and success metric.
  Separate optional reviews support blank, positive ticks, and explicit
  **None applied** when encouragement is enabled. Reviews are attached to a
  specific meal, survive moving, and don't copy. Archive definitions so
  their stable IDs stay meaningful in history.
- Private documents live outside PostgREST's exposed schema. Scoped RPCs
  check membership and use revisions to reject stale manual edits.
  Realtime sends an opaque change signal, not the document.
- Connected Owner/Member planners can read goal wording, pseudonymous
  diner references, approximate age bands, effective counts, and bounded
  tick history by default. Disclosure is part of editing goals and
  connecting. No raw roster or birth fields are available to connector
  credentials. The app-only check blocks native OAuth and post-release
  legacy issuance; it requires older app sessions to sign in again
  because old password sessions cannot reliably be distinguished.
- The MCP client can add evidence-backed ticks after planning/logging or on
  request without confirmation, but cannot infer **None applied** or modify
  Meal status through these tools. It reports exact changes. Corrections
  block automatic re-adds; no background model or automatic scanning runs.

## Alternatives

| Option | Benefit | Cost |
| --- | --- | --- |
| Reuse memberships as the roster | Fewer records | Excludes children without accounts and conflates diners with external planners |
| Embed goals or review flags in shared rows | Simple reads | Exposes private planning data through the public row and its Realtime events |
| Ask before every tick or force a review | More explicit consent per meal | Adds friction; users chose optional review and reversible automatic ticks |
| Run a background agent | Independent of which connector is used | Extra model, credentials, cost, and ambiguous consent; no evidence guarantees |

## Consequences

Keep the raw and connector projections distinct in future changes. Tests must
exercise authorization against actual app and OAuth credentials, retained
corrections, past/future history boundaries, and migration from populated
legacy data. Goal ticks are records of support, not nutritional or medical
certification and not a substitute for Meal status.
