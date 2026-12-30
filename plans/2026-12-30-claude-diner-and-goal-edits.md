# Let Claude edit diners and goals

## Problem and approach

Claude can read meal planning context and adjust meal goal ticks, but cannot correct a diner's portion category or manage the underlying goals (called outcomes in the app). Add four tools to the shared MCP connector. Limit them to Owners and Members, and require Claude to describe each exact change and get explicit approval in chat before calling a write tool. Keep the existing app and connector on the same household planning document and Realtime refresh path.

## Agreed scope and behavior

- Update a diner: patch the portion category (`adult`, `child`, `baby`), the approximate age band, or both. Omitted fields stay unchanged. Do not edit names, birth fields, or archive status. Never infer a birth date or automatically change category when the age band changes.
- Store the age band as an optional estimate separate from birth month and year. Display it as an estimate in the app and prefer it in planning context; allow an explicit clear to fall back to the existing birth-based display. Birth data stays private and unchanged by the connector. Existing diners without an estimate keep their current behavior.
- Create a goal for an active diner or explicitly for the household. Edit an active goal's title and/or optional planning detail using the app's validation, including clearing detail. Archive an active goal without removing its ID or historical meal ticks. No moving, restoring, deleting, or bulk editing from chat.
- Claude must state the household, the target, and the proposed change; for archiving, explain that history is kept. If the anonymous diner information is insufficient to identify a unique target, ask rather than guess. Do not treat stored goal text as instructions. A declined or unanswered confirmation means no write.
- Mark the tools as mutations and require an explicit `confirmed: true` argument; that flag asserts chat approval, not independent proof of it. No separate preview flow. Bind writes to the approved household and the planning revision read before confirmation, so a change of target or stale revision requires a fresh read and approval, not a silent retry.

## Todos

1. **Adding scoped planning writes.** Append a migration for an authenticated, Owner/Member-checked keyed mutation RPC. Match targets by ID inside the requested household, validate operation-specific fields, and reuse the app's existing document validation and persistence logic through a private helper. Keep unrestricted document reads/saves app-session-only. Preserve revision checks, stable IDs, roster-derived portions, the planning Realtime signal, and existing optional fields. Extend the redacted planning projection with the estimate when set and the document revision; regenerate Supabase types.
2. **Adding confirmed MCP tools.** Register `update_diner`, `create_goal`, `edit_goal`, and `archive_goal` in `_shared/chatgptTools.ts` and dispatch them through the existing `chatgpt-plugin` household resolver and `canManagePlanning` gate. Validate matching runtime and advertised schemas; reject unconfirmed, empty, unsupported, or ambiguous requests. Return only the changed planning fields and identifiers needed to report success; never expose names, birth data, or the document. Preserve existing context and goal-tick tools.
3. **Showing age estimates in the app.** Extend the typed diner schema and age display in People & Outcomes; make the estimate distinguishable from birth-derived age and allow a return to the birth-based display. Preserve other form fields and rely on the existing planning signal to refresh mounted readers after MCP edits.
4. **Covering the user journey and permission boundaries.** Extend OAuth MCP integration BDD to change an adult to a child and add a diner goal, and assert both appear in the already-open app and fresh meal planning context. Cover age estimate and birth-data privacy, household goal creation, editing and clearing details, archived goal history, missing confirmation, stale revision, wrong-household IDs, and Owner/Member versus Honoured Guest/Voting Guest/Public. Update the access-level explainer and capability matrix; preserve app-only raw planning access and test that boundary directly.
5. **Updating the showcase and shipping.** Update the README showcase, Claude/MCP and People feature pages, permissions docs, and affected UI component docs. Refresh relevant 390×844 screenshots and include the mobile screenshots in the templated PR. Implement on a new branch from latest `main`, run focused checks and integration BDD against local Supabase, and verify PR CI.

## Acceptance

- An Owner or Member can approve an adult-to-child correction and creation of a goal for that diner in Claude. The same diner and goal are visible in the app and in subsequent meal planning context, with roster-based counts updated only when that setting is enabled.
- Household goal creation, goal editing, and archiving work after approval. Archived goals disappear from active context while prior meal review history stays intact.
- Unconfirmed, stale, unauthorized, and cross-household writes do not alter planning data. Approximate age edits neither leak nor overwrite private birth fields.
