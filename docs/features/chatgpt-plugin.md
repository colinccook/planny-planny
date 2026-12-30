# @ChatGPTPlugin

The MCP plugin, OAuth, tools, and plugin information.

## Why it matters

This capability helps a household plan, decide, or collaborate with less friction. The value is measured by the user journey below: a person can discover the capability, complete the task, and see the result reflected in the shared meal-planning experience.

## User journey

1. Connect the MCP plugin and approve OAuth consent.
2. Use the same active household as the app, or call `list_households` to
   discover your memberships and current selection.
3. If necessary, confirm a household choice with `switch_household`. The
   selection is shared with the app and other devices; a sole membership
   works automatically without a saved choice.
4. Plan meals, manage todos, ideas and events, and record Meal status within
   that household. Existing role checks and RLS still apply.
5. Ask for inspiration from your own history: "what haven't we eaten for a
   while?", "what are our most common ingredients?" or "suggest meals based
   on what we've cooked this year". The assistant calls `get_meal_history`
   and `get_ingredient_stats`, which return one compact entry per dish or
   ingredient rather than every planned day.

## History and inspiration tools

- `get_meal_history` (read-only; defaults to the past year) returns one
  entry per dish: `times_planned`, `first_planned`, `last_planned`,
  `days_since_last_planned`, `times_as_planned`, `times_did_not_happen` and
  the `ingredients` used. Dishes are ordered longest-unplanned first.
  Titles are grouped case- and whitespace-insensitively; near-duplicate
  names are left for the assistant to merge.
- `get_ingredient_stats` (read-only; defaults to the past year) ranks
  household ingredients by `meal_count`, with `last_used`, up to three
  `example_meals`, and the `starred` / `warning` flags. Ingredients never
  used in the range appear with a count of zero.
- `list_meals` includes ingredient names and caps each page (`limit`
  defaults to 100 and cannot exceed 365). When `has_more` is true, pass
  `next_cursor` as `cursor` and keep the original date range. `next_from`
  is only available when pagination can resume on a date boundary.
- Every tool's text content contains the full JSON result, not just an item
  count, so clients that ignore `structuredContent` still see the data.

See [dr-024](../drs/dr-024-mcp-meal-continuation.md) for continuation and
history batching.

See [Claude household tools and permissions](claude-integration.md#household-tools-and-permissions)
for the shared tool contracts, role restrictions and explicit-URL override.

## Planning with outcomes

- **`get_meal_planning_context`** (Owner/Member) returns active goal wording,
  anonymous-to-the-connector diner IDs, approximate age bands, effective
  portion counts and per-goal counts/last dates. The recent window is 30
  calendar days through today (UTC), including missed meals; the next 30
  days are separate. **None applied** counts as reviewed, not as a tick.
  Blank meals aren't failures. Use `list_events` for date-specific adjustments.
- **`update_diner`** edits the portion category, the age estimate, or both.
  The estimate overrides the birth-derived age in planning context without
  editing or exposing birth fields; `null` clears it.
- **`create_goal`** takes a title, optional planning detail and an active
  diner ID, or `null` for a household goal. **`edit_goal`** changes an
  active goal's title or detail (`null` clears the detail). **`archive_goal`**
  retires a goal without deleting its past meal ticks.
- Only Owners and Members can make these edits. The assistant reads planning
  context, describes the exact change and waits for approval before calling
  each edit with `confirmed: true` and the context's `household_id` and
  `revision`. A changed household or stale revision requires new approval.
- **`add_meal_goal_ticks`** accepts a meal ID and outcome IDs with evidence.
  The assistant can do this while planning or logging a meal, or when asked
  to review meals. It should leave uncertain or contradictory goals unticked
  and tell you exactly what changed. It cannot replace a manual choice,
  infer **None applied**, or change Meal status through this tool.
- **`remove_meal_goal_ticks`** accepts a meal ID and only the outcome IDs to
  remove, e.g. “Remove the vegetarian tick from the beef stew.” The
  correction stays off during future automatic reviews. You can also
  correct it in the [meal's Outcomes tray](meal-outcomes.md).

Connected planners with an eligible role get this projection by default,
not the private roster or raw birth fields. Goal text is shared as written.
There is no background job reviewing meals. See [DR-026](../drs/dr-026-private-meal-planning.md).

## Screenshots and visual walkthrough

Capture these states at the mobile viewport (390×844) and add the resulting images under `docs/screenshots/chat-g-p-t-plugin/`:

| State | Suggested filename |
| --- | --- |
| Entry point | `01-entry.png` |
| In-progress or empty state | `02-in-progress.png` |
| Completed state | `03-complete.png` |
| Edge case or permission state | `04-edge-case.png` |

The Playwright BDD scenarios are the source of truth for the journey. A scenario can save a snapshot with `await page.screenshot({ path: 'docs/screenshots/chat-g-p-t-plugin/04-edge-case.png', fullPage: true })`; keep screenshots deterministic and refresh them when the behaviour changes.

## Tests and implementation

- [Search all `@ChatGPTPlugin` references](https://github.com/colinccook/planny-planny/search?q=@ChatGPTPlugin&type=code)
- [Search the feature directory](../features.md)

## Maintenance

Update this page, its screenshots, and the linked scenarios whenever the user journey or value proposition changes.
